import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { JSDOM } from 'jsdom'
import { foot } from '../tools/sources.mjs'
import { drawWatchMap, motionBoard, tweenWatchMap, watchRadar, comparisonArea, playerTracks } from '../web/watch-map.mjs'

const { createCanvas } = createRequire(new URL('../package.json',foot))('@napi-rs/canvas')

function snapshot() {
  return {
    sides:[{id:'A',name:'블루',color:'#1432fa'}],
    sport:'soccer',
    board:{
      size:[105,68],
      players:[
        {id:0, label:'T04',xy:[0,0], side:'A'},
        {id:1, label:'T10',xy:[1,1], side:'A'},
        {id:2, label:'T13',xy:[105,68], side:'A'},
        {id:3, label:'T22',xy:[100,67], side:'A'},
        {id:4, xy:[NaN,5], side:'A'}
      ],
      owner:0, ball:[0,0], trail:[[24,8],[0,0]],
      pins:[
        {id:4,title:'관측 불가'}, {id:6,title:'누락'},
        {id:0,title:'받은 선수'}, {id:0,title:'중복'},
        {id:1,title:'보낸 선수'}, {id:2,title:'패스 후보',kind:'option'},
        {id:3,title:'추가 추적'}
      ],
      passes:[[[8,12],[0,0]]], moves:[[[5,15],[8,14],[0,0]]], option:[[0,0],[105,68]]
    }
  }
}
test('정지 전술판은 실제 보이는 최대 세 선수만 번호로 구분하고 모서리·공을 피한다',()=>{
  const still=createCanvas(456,296)
  const cue=snapshot()
  const before=structuredClone(cue)
  const keys=drawWatchMap(still,cue,{annotate:true})
  assert.deepEqual(keys.map(k=>[k.number,k.name]),[[1,'T04'],[2,'T10'],[3,'T13']])
  assert.equal(keys[2].kind,'option')
  assert.equal(keys[1].title,'보낸 선수')
  for (const {x,y} of keys) {
    assert.ok(x>=14 && y>=14 && x<=442 && y<=282)
    assert.ok(Math.hypot(x-21,y-14)>21)
    assert.equal(keys.filter(k=>Math.hypot(x-k.x,y-k.y)<29).length,1)
  }
  const frozen=still.toBuffer('image/png')
  assert.deepEqual(drawWatchMap(still,cue),[])
  assert.notDeepEqual(frozen,still.toBuffer('image/png'))
  assert.deepEqual(cue,before)
})

test('복기 재생은 미래 위치를 제외하고, 닫는 즉시 예약한 그리기도 중지한다',()=>{
  const {window:w}=new JSDOM('<canvas id=Still></canvas><div id=PinKey></div><button id=MotionPlay></button><input type=range id=MotionAt min=0><time id=MotionTime></time><div id=Motion></div><p id=StillLabel></p>')
  const $=id=>w.document.getElementById(id), ctx=createCanvas(456,296).getContext('2d')
  $('Still').getContext=()=>ctx
  const calls=new Map()
  let serial=0
  w.requestAnimationFrame=f=>{calls.set(++serial,f);return serial}
  w.cancelAnimationFrame=i=>calls.delete(i)
  const board=motionBoard(w,$,String,()=>{})
  const cue={...snapshot(),captured:22,t:24}
  board.show(cue,[20,21,22,23,24].map(t=>({t,board:cue.board})))
  assert.equal($('MotionAt').max,'2')
  assert.equal($('MotionTime').textContent,'22')
  $('MotionPlay').click()
  assert.ok(board.reviewing)
  assert.equal($('MotionTime').textContent,'20')
  const advance=calls.get(serial)
  calls.delete(serial)
  advance(w.performance.now()+1700)
  assert.equal($('MotionTime').textContent,'21')
  assert.equal(calls.size,1)
  board.show(null)
  assert.ok($('Motion').hidden)
  assert.equal(calls.size,0)
  w.close()
})

function moving(t,x) {
  const y=x+1
  return {t,sport:'soccer',scene:3,sides:[],board:{
    size:[105,68],ball:[x*2,4],trail:[[2,4],[4,4],[x*2,4]],
    players:[
      {id:0,side:'H',xy:[x,y]}, {id:2,side:'A',xy:[x+4,y]},
      {id:3,side:'A',xy:[x*14,y]}
    ]
  }}
}

test('미니 전술판은 실제로 이어진 두 관측 사이에서 동일한 선수와 공만 부드럽게 움직인다',()=>{
  const a=moving(2,2), b=moving(2.1,3)
  const before=structuredClone([a,b])
  const half=tweenWatchMap(a,b,.5)
  assert.deepEqual(half.players.map(q=>q.xy),[[2.5,3.5],[6.5,3.5],[42,4]])
  assert.deepEqual(half.ball,[5,4])
  assert.deepEqual(half.trail,[[2,4],[4,4],[5,4]])
  assert.deepEqual([a,b],before)
  assert.equal(tweenWatchMap(a,b,1),b.board)
  for (const patch of [{scene:4},{sport:'basketball'},{t:2.28},{t:1.4},{t:2}]) {
    assert.equal(tweenWatchMap(a,{...b,...patch},.5),b.board)
  }
  for(const patch of [{size:[80,60]},{screen:true},{segment:7},{period:2},{relative:true}]) {
    const changed={...b,board:{...b.board,...patch}}
    assert.equal(tweenWatchMap(a,changed,.5),changed.board)
  }
  b.board.players[0].side='A'
  b.board.players.splice(1,1)
  b.board.trail=[[2,4],b.board.ball]
  const fresh=tweenWatchMap(a,b,.5)
  assert.deepEqual(fresh.players,b.board.players)
  assert.deepEqual(fresh.ball,b.board.ball)
  b.board.trail=[[4,4],[5,3],[6,4]]
  assert.deepEqual(tweenWatchMap(a,b,.5).ball,[5,3])
  b.board.trail=[[4,4],[35,3],[6,4]]
  assert.deepEqual(tweenWatchMap(a,b,.5).ball,[6,4])
})
test('재생이 멈추거나 미니 전술판이 닫히면 마지막 관측 위치에서 보간을 중단한다',()=>{
  const calls=new Map()
  let serial=0,ms=0,reduced=false
  const win={
    performance:{now:()=>ms},
    requestAnimationFrame:f=>{calls.set(++serial,f);return serial},
    cancelAnimationFrame:i=>calls.delete(i),
    matchMedia:()=>({matches:reduced})
  }
  const canvas=createCanvas(456,296)
  const paint=watchRadar(win,canvas)
  const a=moving(2,2), b=moving(2.1,3), c=moving(2.2,4)
  paint(a,true)
  assert.equal(calls.size,0)
  ms+=100
  paint(b,true)
  paint(b,true)
  assert.equal(calls.size,1)
  const pending=calls.get(serial)
  calls.delete(serial)
  pending(ms+50)
  assert.equal(calls.size,1)
  const mid=canvas.toBuffer('image/png')
  paint(b,false)
  assert.equal(calls.size,0)
  const exact=createCanvas(456,296)
  drawWatchMap(exact,b)
  assert.deepEqual(canvas.toBuffer('image/png'),exact.toBuffer('image/png'))
  assert.notDeepEqual(mid,exact.toBuffer('image/png'))
  ms+=100
  paint(c,true)
  assert.equal(calls.size,1)
  paint(null,false)
  assert.equal(calls.size,0)
  paint(a,true)
  ms+=100
  reduced=true
  paint(b,true)
  assert.equal(calls.size,0)
})

function twoMoments() {
  const before=moving(1,2)
  before.board.pins=[{id:0}]
  before.board.option=[[2,3],[9,16]]
  before.board.time=1
  const c=moving(3,5)
  c.board.pins=[{id:2}]
  c.board.time=3
  c.reply={before}
  return c
}
test('좁은 공간은 두 시점의 선수와 공을 모두 담아 같은 크기로 비교한다',()=>{
  const c=twoMoments()
  const copy=structuredClone(c)
  const area=comparisonArea(c)
  assert.equal(area.scale,2.5)
  assert.ok(area.left>=0 && area.left<=2)
  assert.ok(area.top>=0 && area.top<=3)
  for(const item of [c,c.reply.before]){
    const canvas=createCanvas(456,296)
    const keys=drawWatchMap(canvas,item,{annotate:true,area})
    assert.equal(keys.length,1)
    assert.ok(keys[0].x>=14&&keys[0].x<=442)
  }
  assert.deepEqual(c,copy)
  c.board.moves=[[[3,2],[55,5]]]
  assert.ok(comparisonArea(c).scale<area.scale)
  c.board.passes=[[[10,3],[99,30]]]
  assert.equal(comparisonArea(c),null)
})
test('전체 대형이 필요하거나 좌표계가 바뀌면 확대 영역을 만들지 않는다',()=>{
  for(const mutate of [
    c=>{delete c.reply},c=>c.scene++,c=>c.t--,c=>c.period=2,c=>c.sport='tennis',
    c=>c.board.size=[54,32],c=>c.board.screen=true,c=>c.board.time=1,
    c=>c.board.segment=3,c=>c.board.ball=[109,3],c=>c.board.trail=[[4,3],[NaN,2]],
    c=>c.reply.before.board.lines=[[[0,0],[94,2]]],c=>c.board.option=[[1,6],[2,65]]
  ]){
    const c=twoMoments()
    mutate(c)
    assert.equal(comparisonArea(c),null)
  }
})

function measuredPlays(sport='soccer') {
 const size=sport==='soccer'?[105,68]:sport==='tennis'?[23.77,10.97]:[28,15]
 const frames=Array.from({length:21},(_,i)=>({t:i/10,scene:1,sport,board:{
  size,period:'전반',segment:3,time:i/10,
  players:[{id:0,xy:[6+.3*i,6],side:'H',label:'T6'},{id:1,xy:[13+.05*i,6],side:'A',label:'T9'}],
  pins:[{id:0,title:'공 근처'},{id:1,title:'가까운 상대'},{id:0,title:'중복'}],owner:0
 }}))
 const cue={...frames.at(-1),direction:{home:1},sides:[{id:'H',name:'홈'},{id:'A',name:'원정'}]}
 return {cue,frames}
}
test('선수별 보기에는 당시 잡힌 위치와 방향, 같은 상대와의 거리 변화만 담는다',()=>{
 const {cue,frames}=measuredPlays()
 frames.push({t:2.2,board:{...frames[0].board,time:2.2}})
 const before=JSON.stringify({cue,frames})
 const rows=playerTracks({...cue,captured:2,t:4.3},frames)
 assert.deepEqual(rows.map(p=>p.id),[0,1])
 assert.deepEqual(rows[0].points.map(f=>f.xy[0]),frames.slice(0,21).map(f=>f.board.players[0].xy[0]))
 assert.match(rows[0].text,/공격.*6\.0m/)
 assert.match(rows[0].detail,/T9.*7\.0.*2\.0m/)
 assert.equal(JSON.stringify({cue,frames}),before)
 const reverse=playerTracks({...cue,direction:{home:-1}},frames)
 assert.match(reverse[0].text,/자기 골문/)
 const unknown=playerTracks({...cue,direction:undefined},frames)
 assert.doesNotMatch(unknown[0].text,/공격|골문/)
 frames[17].board.players[1].unstable=true
 assert.doesNotMatch(playerTracks(cue,frames)[0].detail,/T9/)
})
test('선수별 보기는 가림·교차·같은 번호 재사용·투영 전환에서 연결을 끊는다',()=>{
 for(const cut of [
  f=>f.board.players.shift(), f=>f.board.players[0].side='A', f=>f.board.players[0].unstable=true,
  f=>f.board.players.push({...f.board.players[0]}),f=>f.board.players[0].label='T80',
  f=>f.board.players[0].xy[0]+=10, f=>f.scene++, f=>f.board.segment++, f=>f.board.period='후반',
  f=>f.board.screen=true, f=>f.board.size=[100,60], f=>f.board.players[0].xy[0]=NaN
 ]){
  const {cue,frames}=measuredPlays()
  cut(frames[5])
  assert.equal(playerTracks(cue,frames).find(q=>q.id===0).points[0].t,.6)
  cut(frames[17])
  assert.ok(!playerTracks(cue,frames).some(q=>q.id===0))
 }
 for(const patch of [{screen:true},{relative:true},{time:2.2},{time:1}]){
   const {cue,frames}=measuredPlays()
   assert.deepEqual(playerTracks({...cue,board:{...cue.board,...patch}},frames),[])
 }
})
test('선수별 보기에서 농구의 간격과 테니스의 네트 거리를 분리하고 화면 좌표는 쓰지 않는다',()=>{
 for(const sport of ['basketball','tennis']){
   const {cue,frames}=measuredPlays(sport)
   const [row]=playerTracks(cue,frames)
   assert.equal(row.id,0)
   if (sport==='basketball')assert.match(row.detail,/T9.*7\.0.*2\.0m/)
   else assert.match(row.detail,/네트/)
   assert.doesNotMatch(row.text,/공격 방향|골문/)
 }
})

test('선수 초점은 선택한 궤적을 그리며 되돌린 시각 뒤의 점은 먼저 그리지 않는다',async()=>{
 const {cue,frames}=measuredPlays()
 const {playerTracks}=await import('../web/watch-map.mjs')
 const track=playerTracks(cue,frames)[0]
 const pixels=(at,entry)=>{
   const canvas=createCanvas(456,296)
   drawWatchMap(canvas,{...cue,board:frames[at].board},{annotate:true,track:entry})
   return canvas.toBuffer('image/png').toString('base64')
 }
 assert.notEqual(pixels(20),pixels(20,track))
 assert.equal(pixels(10,track),pixels(10,{...track,points:track.points.slice(0,11)}))
 assert.equal(pixels(1),pixels(1,{...track,points:track.points.slice(9)}))
})

test('중계 화면에서 몸통이 겹치면 그 이전 이동은 더하지 않고 큰 화면과 작은 화면의 기준을 맞춘다',()=>{
 for(const width of [854,1280,1920]){
   const {cue,frames}=measuredPlays()
   const b=frames[9].board
   const height=width*9/16
   const [a,z]=b.players
   b.aspect=width/height
   const set=(p,x,y,h)=>Object.assign(p,{spot:[x/width,y/height],spotHeight:h/height})
   set(a,547,315,72)
   set(z,531,318,44)
   assert.equal(playerTracks(cue,frames)[0].points[0].t,1)
   set(z,515,318,44)
   assert.equal(playerTracks(cue,frames)[0].points[0].t,0)
   set(z,554,333,56)
   assert.equal(playerTracks(cue,frames)[0].points[0].t,1)
   delete b.aspect
   assert.equal(playerTracks(cue,frames)[0].points[0].t,0)
 }
})

test('전술판 구역 강조는 판독에 쓴 통로에만 남고 다음 일반 장면에는 묻지 않는다',()=>{
  const canvas=createCanvas(456,296)
  const c=moving(2,4)
  const ctx=canvas.getContext('2d'),pixel=y=>[...ctx.getImageData(130,y,1,1).data]
  drawWatchMap(canvas,c)
  const middle=pixel(152),upper=pixel(60)
  const board={...c.board,band:{index:1,players:[0]}}
  drawWatchMap(canvas,{...c,board},{annotate:true})
  assert.notDeepEqual(pixel(152),middle)
  assert.deepEqual(pixel(60),upper)
  drawWatchMap(canvas,c)
  assert.deepEqual(pixel(152),middle)
})

test('간격 띠는 복기할 때 실제 두 기준점 사이에만 표시하고 전후 장면을 같은 배율로 잡는다',()=>{
 const c=moving(3,3)
 c.board.players=[]
 c.board.time=3
 const canvas=createCanvas(456,296)
 const pixel=(x,y)=>{
   const k=268/68
   return [...canvas.getContext('2d').getImageData(Math.floor(228+k*(x-52.5)),Math.floor(148+k*(y-34)),1,1).data]
 }
 for(const axis of [0,1]){
   c.board.measure={axis,ends:[29,14]}
   drawWatchMap(canvas,c)
   const untouched=canvas.toBuffer('image/png')
   assert.equal(pixel(23,23)[3],0)
   drawWatchMap(canvas,c,{annotate:true})
   const [,green,blue,alpha]=pixel(23,23)
   assert.ok(alpha>12 && alpha<100 && blue>green)
   assert.equal(pixel(...(axis?[23,43]:[43,23]))[3],0)
   c.board.measure.ends[0]=NaN
   drawWatchMap(canvas,c,{annotate:true})
   assert.deepEqual(untouched,canvas.toBuffer('image/png'))
 }
 const q=twoMoments()
 q.board.measure={axis:0,ends:[1,101]}
 assert.equal(comparisonArea(q),null)
})

test('삼각 패스 후보는 점선 양쪽에 다음 선수 쪽으로 각각 화살표를 그린다',()=>{
  const canvas=createCanvas(448,300), ctx=canvas.getContext('2d')
  const angles=[],rotate=ctx.rotate.bind(ctx)
  ctx.rotate=angle=>{angles.push(angle);rotate(angle)}
  const cue=snapshot()
  cue.board={size:[105,68],players:[],option:[[30,20],[42,20],[42,35]]}
  drawWatchMap(canvas,cue,{annotate:true})
  assert.deepEqual(angles,[0,Math.PI/2])
  angles.length=0
  drawWatchMap(canvas,cue)
  assert.deepEqual(angles,[])
  angles.length=0
  cue.board.option[2]=[NaN,4]
  drawWatchMap(canvas,cue,{annotate:true})
  assert.deepEqual(angles,[])
})

test('겹쳐 보기에는 제안한 시점의 경로와 확인한 패스만 남긴다', async()=>{
  const {routeOverlay}=await import('../web/watch-map.mjs')
  const situation=()=>{
    const base={period:1,sport:'soccer',side:'H',scene:9,sides:[]}
    const b={size:[105,68],measured:true,
      players:[{id:1,side:'H',xy:[30,35],label:'T1'},{id:2,side:'H',xy:[35,12],label:'T2'},
        {id:3,side:'H',xy:[49,24],label:'T3'}]}
    const before={...base,t:10,board:{...b,time:10,owner:1,option:[[30,35],[35,12],[49,24]],
      pins:[{id:2,kind:'option'},{id:3,kind:'option'}]}}
    const after={...b,time:13.2,owner:3,pins:[{id:1},{id:3}],
      moves:[[[30,35],[32,34],[34,32]]],
      passes:[[[5,5],[6,8]],[[34,32],[49,25]]],trail:[[35,30],[49,25]]}
    return {...base,t:13.2,at:13.2,board:after,
      reply:{before,at:10,topic:'삼각 패스',delivery:{side:'H',owner:1,to:3,step:1,direct:true,carried:5,
        contact:11.2,received:13}}}
  }
  const c=situation(), snap=structuredClone(c)
  const mixed=routeOverlay(c)
  assert.deepEqual(c,snap)
  assert.equal(mixed.board.passes.length,1)
  assert.deepEqual(mixed.board.passes[0],c.board.passes[1])
  assert.deepEqual(mixed.board.option,snap.reply.before.board.option)
  assert.deepEqual(mixed.board.moves,c.board.moves)
  assert.ok(!mixed.board.trail?.length && !mixed.board.ball && !mixed.board.players.length)
  assert.match(mixed.mapLabel,/점선.*T1.*T2.*T3.*실선.*T1.*T3.*초록/)
  const many=situation()
  Object.assign(many.reply.delivery,{matched:true,direct:false,step:2,owner:2,carried:null})
  assert.equal(routeOverlay(many).board.passes.length,2)
  assert.deepEqual(routeOverlay(many).board.moves,[])
  const straight=situation()
  straight.reply.topic='패스 후보'
  straight.reply.before.board.option.splice(1,1)
  straight.reply.before.board.pins.shift()
  Object.assign(straight.reply.delivery,{matched:true,direct:false,carried:null})
  assert.ok(routeOverlay(straight))
  for(const damage of [
    c=>c.t=12.9, c=>c.scene=10,c=>c.board.screen=true,c=>c.board.size=[98,66],
    c=>c.board.option=[[33,32],[20,42]],c=>c.reply.before.board.option[1]=[33,-10],
    c=>c.reply.before.board.pins[1].id=2,c=>c.reply.delivery.owner=8,
    c=>c.reply.delivery.received=14,c=>c.reply.delivery.contact=9,c=>c.reply.delivery.side='A',
    c=>c.reply.delivery=null,c=>c.board.passes=[],c=>c.board.passes.at(-1)[0]=[100,NaN],
    c=>c.reply.before.board.time=16,c=>c.reply.before.board.screen=true
  ]){
    const test=situation()
    damage(test)
    assert.ok(!routeOverlay(test),String(damage))
  }
})

function sampleRadar() {
  // Observe the actual drawing calls, including opacity at the point a
  // player is painted. Pitch markings have a different radius.
  const scene=createCanvas(448,300)
  const ctx=scene.getContext('2d'), arcs=[]
  const raw=ctx.arc.bind(ctx)
  ctx.arc=(x,y,r,...rest)=>{
    if(Math.abs(r-2)<.00001)arcs.push([x,y,ctx.globalAlpha])
    raw(x,y,r,...rest)
  }
  let ms=0,serial=0
  const waiting=new Map()
  const win={
    performance:{now:()=>ms},
    requestAnimationFrame:f=>{waiting.set(++serial,f);return serial},
    cancelAnimationFrame:i=>waiting.delete(i),
    matchMedia:()=>({matches:false})
  }
  const draw=watchRadar(win,scene)
  const paint=(at,frame,playing=true)=>{
    arcs.length=0
    ms=at
    if(frame!==undefined)draw(frame,playing)
    else for(const [i,fn] of [...waiting]){waiting.delete(i);fn(ms)}
    return arcs.map(p=>[...p])
  }
  return {paint,waiting}
}

test('미니 전술판에서 잠깐 가린 선수가 원래 흐름을 이어 가고 마지막 확인 화면은 손대지 않는다',()=>{
  const {paint}=sampleRadar()
  const a=moving(2,2),b=moving(2.1,2.5),c=moving(2.2,3),d=moving(2.3,3.5)
  c.board.players.shift()
  const input=structuredClone([a,b,c,d])
  assert.equal(paint(0,a).length,3)
  paint(100,b)
  paint(195)
  paint(200,c)
  const lost=paint(280).find(([x])=>x<4)
  assert.ok(lost,'한 선수만 놓쳐도 미니 전술판이 깜빡입니다')
  assert.ok(lost[0]>2.5 && lost[0]<3.25 && lost[2]<1)
  paint(300,d)
  const back=paint(335).find(([x])=>x<4)
  assert.ok(back[0]>lost[0] && back[0]<3.5)
  assert.deepEqual([a,b,c,d],input)
  assert.equal(paint(345,c,false).length,2)
})

test('재생 속도가 느려져도 미니 전술판은 도중에 멈추지 않고 같은 시각의 재전송도 움직임을 건드리지 않는다',()=>{
  const {paint,waiting}=sampleRadar()
  const a=moving(2,2),b=moving(2.1,2.5),c=moving(2.2,3)
  for(const r of [a,b,c])r.board.time=r.t
  paint(0,a)
  paint(380,b)
  paint(550)
  const mid=paint(690)[0]
  assert.ok(mid && mid[0]<2.5 && mid[0]>2,'느린 재생 중 표시가 먼저 도착했습니다')
  paint(710,{...b,t:2.13})
  assert.equal(waiting.size,1)
  paint(760,c)
  assert.ok(paint(868)[0][0]<2.98)
  assert.equal(paint(900,c,false)[0][0],3)
  assert.equal(waiting.size,0)
})

test('다른 선수로 양쪽이 찬 코트에는 공유 전술판도 가려진 번호를 더하지 않는다',async()=>{
  const {radarStep}=await import('../web/watch-map.mjs')
  const left={id:'A',side:'A',xy:[3,5]},right={id:'B',side:'B',xy:[21,7]}
  const returned={id:'C',side:'A',xy:[10,5]}
  const from={t:.1,scene:5,sport:'tennis',board:{size:[23.77,10.97],players:[left,right],limit:1,time:.1}}
  const to={...from,t:.2,board:{...from.board,players:[returned,right],time:.2}}
  const rows=[{time:0,players:from.board.players},{time:.1,players:from.board.players},{time:.2,players:to.board.players}]
  const incoming=radarStep(rows,from,to)(.5)
  assert.deepEqual(incoming.players.map(p=>p.id),['C','B'])
})

test('관전 복기에서 미리 계산한 연속 경로는 재생 중에 보이고 멈추면 해당 관측으로 돌아간다',()=>{
  const {window:w}=new JSDOM('<canvas id=Still></canvas><div id=PinKey></div><button id=MotionPlay></button><input type=range id=MotionAt min=0><time id=MotionTime></time><div id=Motion></div><p id=StillLabel></p>')
  const $=id=>w.document.getElementById(id), ctx=createCanvas(456,296).getContext('2d')
  $('Still').getContext=()=>ctx
  w.requestAnimationFrame=()=>1
  w.cancelAnimationFrame=()=>{}
  const board=motionBoard(w,$,String,()=>{})
  const cue=moving(2.4,5)
  const frames=[2,2.1,2.2,2.3,2.4].map(t=>({t,board:moving(t,2).board,preview:moving(t,4).board}))
  const pic=()=>ctx.canvas.toBuffer('image/png')
  board.show(cue,frames)
  $('MotionAt').value='0'
  $('MotionAt').dispatchEvent(new w.Event('input'))
  const raw=pic()
  $('MotionPlay').click()
  assert.notDeepEqual(pic(),raw)
  $('MotionPlay').click()
  assert.deepEqual(pic(),raw)
  w.matchMedia=()=>({matches:true})
  $('MotionPlay').click()
  assert.deepEqual(pic(),raw)
  board.show(null)
  w.close()
})

test('근접 모드는 보정 전에도 화면의 공을 확대하며 화면 끝에서 공과 선수 위치를 잘라내지 않는다', () => {
  const canvas = createCanvas(456, 296)
  const win = { performance: { now: () => 0 } }
  const radar = watchRadar(win, canvas, () => true)
  for (const ball of [
    [12, 6],
    [0, 0],
    [16, 9],
    [8, 4]
  ]) {
    const cue = snapshot()
    cue.board = { screen: true, size: [16, 9], ball, players: [{ id: 2, side: 'A', xy: [7, 4] }] }
    drawWatchMap(canvas, cue)
    const wide = canvas.toBuffer('image/png')
    radar(cue, false)
    assert.ok(!wide.equals(canvas.toBuffer('image/png')))
    const ctx = canvas.getContext('2d')
    const x = ball[0] === 0 ? 14 : ball[0] === 16 ? 442 : 228
    const y = ball[1] === 0 ? 28 : ball[1] === 9 ? 268 : 148
    assert.ok(
      ctx.getImageData(x - 2, y - 2, 4, 4).data.some((c, i) => i % 4 === 3 && c > 200),
      'the ball remains visible'
    )
  }
})
