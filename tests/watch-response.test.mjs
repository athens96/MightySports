import test from 'node:test'
import assert from 'node:assert/strict'
import { commentaryClock } from '../web/watch.mjs'

const sides=[{id:'H',name:'민트'},{id:'A',name:'화이트'}]
function shape(t,kind='shift',other=3) {
  const elapsed=t-12
  const players=[]
  for(let i=0;i<4;i++){
    const x=36+3*elapsed
    const dy=kind==='width'?(i-1.5)*-1.6*elapsed:0
    players.push({id:i,side:'H',label:'T'+i,xy:[x,18+i*8+dy]})
    players.push({id:i+4,side:'A',label:'T'+(i+4),xy:[47+other*elapsed,17+i*8]})
  }
  const board={time:t,size:[105,68],players,pins:[],moves:[],passes:[]}
  const common={t,at:t,start:10,sides,side:'H',scene:4,sport:'soccer',period:'전반',board}
  if(elapsed>0)return {...common,wait:'대형 관측 중',soft:true,key:'loose'}
  return {...common,key:'shape/'+kind,priority:0,phase:kind==='shift'?'동반 이동':'폭 확대',
    next:kind==='shift'?'함께 전진하네요. 상대도 따라갈까요?':'좌우로 벌어지고 있어요.',
    group:{kind,axis:kind==='shift'?0:1,sign:1,ids:kind==='shift'?[0,1,2,3]:[0,3]}}
}
function play(opt={}) {
  const advance=commentaryClock()
  const log=[],speech=[]
  let last
  for(let i=0;i<51;i++){
    const c=shape(12+i/10,opt.kind,opt.other)
    opt.change?.(c,i)
    const {view,cue}=advance(c,true,opt.level??'all',true)
    log.push(cue)
    if(view && view!==last)speech.push(view)
    last=view
  }
  return {speech,log}
}

test('실제로 본 동반 이동에만 답한다. 공을 잃어도 같은 선수를 따라 두 팀의 상대적인 간격을 비교한다',()=>{
  const {speech}=play()
  assert.equal(speech.length,2)
  const {cue,shown}=speech[1]
  assert.ok(shown>=15.6 && cue.at>=13 && cue.at<shown)
  assert.match(cue.reply.line,/따라갈까요/)
  assert.ok(cue.reply.result)
  assert.equal(cue.reply.before.board.time,12)
  assert.equal(cue.reply.before.board.pins.length,2)
  assert.equal(cue.board.time,cue.at)
  assert.ok(cue.delayed)
  assert.match(cue.next,/상대 4명.*간격/)
  assert.ok(cue.facts.some(x=>/11\.0m.*11\.0m/.test(x)))
  assert.deepEqual(cue.board.pins.map(p=>p.id),cue.reply.before.board.pins.map(p=>p.id))
  assert.equal(cue.board.moves.length,2)
  assert.deepEqual(cue.groupMeasure.teams,[[0,1,2,3],[4,5,6,7]])
  assert.equal(cue.groupMeasure.from,12)
  assert.equal(cue.groupMeasure.until,cue.at)
  assert.equal(cue.groupMeasure.after,11)
  assert.deepEqual(cue.reply.before.board.measure,{axis:0,ends:[36,47]})
  assert.ok(cue.board.measure.ends[0]>36)
  assert.ok(Math.abs(cue.board.measure.ends[1]-cue.board.measure.ends[0]-11)<.001)
  assert.match(cue.guide,/중심/)
  assert.ok(!cue.good && !cue.caution && !cue.board.option)
  assert.equal(play({level:'key'}).speech.length,0)
})

test('앞뒤로 거의 움직이지 않은 상대와 따라 나선 상대를 구분한다',()=>{
  const last=play({other:.1}).speech.at(-1).cue
  assert.match(last.next,/상대 4명.*앞뒤.*좁/)
  assert.match(last.facts.join(' '),/중심/)
})

test('많이 벌어졌던 두 선수의 폭이 다시 좁혀져도 공을 소유했다거나 상대가 공간을 내줬다고 추측하지 않는다',()=>{
  const {speech}=play({kind:'width'})
  assert.equal(speech.length,2)
  const c=speech.at(-1).cue
  assert.match(c.next,/두 선수.*다시.*좁/)
  assert.ok(c.facts.some(x=>x.includes('24.0m')))
  assert.deepEqual(c.groupMeasure.teams,[[0],[3]])
  assert.equal(c.groupMeasure.before,24)
  assert.match(c.next,/24m/)
  assert.deepEqual(c.reply.before.board.measure,{axis:1,ends:[18,42]})
  assert.doesNotMatch(c.next,/공격|소유|패스/)
  assert.deepEqual(c.board.pins.map(p=>p.id),[0,3])
})

test('끊긴 선수 추적을 뒤에 보인 같은 번호로 이어 붙이지 않는다',()=>{
  for(const change of [
    c=>c.scene++,c=>c.period='후반',c=>c.board=null,c=>c.obscured=true,
    c=>c.soft=false,c=>c.approximate=true,c=>c.board.screen=true,
    c=>{for(const p of c.board.players)p.side='A'},
    c=>{for(const p of c.board.players)p.unstable=true},
    c=>{for(const p of c.board.players)p.xy[0]+=5},
    c=>{c.board.players.length=2},
    c=>{for(const p of c.board.players)p.label='다른 사람'}
  ]){
    const {speech}=play({change:(c,i)=>{if(i===5)change(c)}})
    assert.equal(speech.length,1,String(change))
  }
  assert.equal(play({change:(c,i)=>{if(!i)c.approximate=true}}).speech.length,1)
  assert.equal(play({kind:'width',change:(c,i)=>{if(i===6)c.board.players.shift()}}).speech.length,1)
})

test('강한 장면이 먼저 나타나면 대형 이야기를 마저 하느라 늦추지 않는다',()=>{
  const {speech}=play({change:(c,i)=>{
    if(i===30)Object.assign(c,{wait:'',priority:3,phase:'득점 장면',key:'goal/A',good:'득점했어요.'})
  }})
  assert.equal(speech.length,2)
  assert.equal(speech[1].shown,15)
  assert.match(speech[1].cue.good,/득점/)
})

function through({change,mirror=false,ball=false,focus='H',first=0}={}){
  const next=commentaryClock(),seen=[]
  const x=a=>mirror?105-a:a
  const actor=(id,side,u,v)=>({id,label:'T'+id,side,xy:[x(u),v]})
  const topic='두 수비 사이'
  for(let i=first;i<=45;i++){
    const k=i/10,t=k+12,run=70+5.1*k
    const players=[actor(1,'H',49,32),actor(2,'H',run,34),
      actor(51,'A',71+4.6*k,38.5-Math.min(2,2*k)),actor(52,'A',71,29)]
    const arrived=ball && i>=21
    const point=arrived ? [x(run+.5),34] : [x(Math.min(run,49+k*15)),32]
    const board={time:t,size:[105,68],players,pins:[],moves:[],passes:[],owner:!i?1:arrived?2:null,ball:point,measured:true}
    const base={sport:'soccer',sides,side:focus,t,at:t,scene:3,period:'전반',board}
    const c=!i?{...base,start:10.8,phase:'두 수비 사이로 침투',key:'channel/1/2',priority:2,
      channel:{runner:2,side:'H',owner:1,direction:mirror?-1:1,defenders:[51,52]},
      good:'저 선수를 보세요.',watchFor:{key:'channel/1/2',replySide:'H',tone:'good',topic}}:
      arrived?{...base,phase:'공 이동 확인',key:'exchange/bend',priority:0,inconclusive:true,next:'경로 확인 중이에요.'}:
      {...base,wait:'대형 관측 중',soft:true,key:'loose'}
    change?.(c,i)
    const {view}=next(c)
    if(view && seen.at(-1)!==view)seen.push(view)
  }
  return seen
}

test('먼저 짚은 두 수비 중 침투 선수를 따라간 상대와 실제 이동만 되짚는다',()=>{
  for(const mirror of [false,true])for(const focus of ['H','A']){
    const speech=through({mirror,focus})
    assert.equal(speech.length,2)
    const v=speech[1],{cue:c}=v
    assert.ok(v.shown>=15.6 && c.at<v.shown)
    assert.equal(c.channelMeasure.kind,'mark')
    assert.equal(c.channelMeasure.guard,51)
    assert.equal(c.reply.before.board.time,12)
    assert.equal(c.board.moves.length,2)
    assert.match(c[v.tone],/따라/)
    assert.doesNotMatch(c[v.tone],/패스|받았/)
  }
})

test('패스가 불확실해도 같은 침투 선수 발 앞에 공이 여러 장 확인되면 그 사실까지만 짚는다',()=>{
  const v=through({ball:true})[1],c=v.cue
  assert.equal(c.channelMeasure.kind,'near')
  assert.equal(c.board.owner,2)
  assert.ok(c.at>=14.3)
  assert.match(c[v.tone],/공/)
  assert.doesNotMatch(c[v.tone],/패스|받았|연결됐/)
  const lost=through({ball:true,change:(q,i)=>{if(i!==22)q.board.ball=null}})
  assert.ok(!lost.some(x=>x.cue.channelMeasure?.kind==='near'))
})

test('추적 불연속, 다른 선수, 움직이지 않은 수비, 보지 못한 질문에는 후속 설명을 붙이지 않는다',()=>{
  assert.ok(!through({first:1}).some(v=>v.cue.reply))
  for(const change of [
    (q,i)=>{if(i===6)q.board.players[1].unstable=true},
    (q,i)=>{if(i===4)q.board.players[2].label='T81'},
    (q,i)=>{if(i===4)q.board.players[1].xy[0]+=16},
    q=>{q.board.players[2].xy[0]=70},
    (q,i)=>{if(i===6)q.scene=7},
    (q,i)=>{if(i===4)q.approximate=true},
    (q,i)=>{if(i===4)q.board.screen=true}
  ])assert.equal(through({change}).length,1)
})

function crossView(options={}) {
  const advance=commentaryClock(), answers=[]
  const now=options.time??8
  const receipt=(at,name,y,gap,dir=1)=>{
    const board={time:at,size:[105,68],owner:2,measured:true,players:[],pins:[],passes:[],option:null}
    return {id:'v'+at,board,name,y,gap,since:0,dir,known:at+.2,contact:at-.8}
  }
  for(let i=0;i<=now*10+5;i++) {
    const t=20+i/10
    const c={t,at:t,sport:'soccer',scene:2,sides,side:'H',period:'전반',key:String(i),priority:1,
      phase:'패스 연결',board:{time:t,size:[105,68],players:[],pins:[]}}
    if(!i) {
      c.flank=receipt(19.2,'왼쪽',12,2)
      c.next='반대편도 볼까요?'
      c.watchFor={key:'flank/v1',flank:true,topic:'반대편 전개',tone:'next',line:c.next}
      if(options.other)c.good='수비를 끌었죠.'
    }else if(i===now*10) {
      c.flank={...receipt(t-.3,'오른쪽',51,6.5),...options.touch}
      c.key='later'
      c.good='잘 보냈어요.'
      c.facts=[]
      c.proposal={line:'저기는 어떨까요?',basis:[]}
      c.next=c.proposal.line
      c.side=options.team||'H'
      if(options.goal)c.priority=3
    }
    if(options.ad && i===24)Object.assign(c,{wait:'광고',obscured:true})
    const {view}=advance(c,true,options.level??'all',!(options.hidden&&i===33))
    if(view?.cue.reply && view!==answers.at(-1))answers.push(view)
  }
  return answers
}
test('실제로 말한 질문에만 답하고 양쪽에서 받은 그때의 수비 간격과 위치만 비교한다',()=>{
  for(const [gap,tone] of [[6.5,'good'],[3.5,'next'],[2.1,'caution']]) {
    const [view,...rest]=crossView({touch:{gap}})
    assert.ok(view)
    assert.equal(rest.length,0)
    const c=view.cue
    assert.equal(c.reply.at,20)
    assert.equal(c.reply.topic,'반대편 전개')
    assert.equal(view.tone,tone)
    assert.match(c[tone],/반대편 오른쪽/)
    assert.match(c[tone],new RegExp(gap.toFixed(1)+'m'))
    assert.equal(c.at,27.9)
    assert.equal(c.reply.before.board.time,19.2)
    assert.equal(c.board.time,27.7)
    assert.match(c.facts.join(' '),/왼쪽 2\.0m.*오른쪽/)
    assert.ok(!c.proposal)
    assert.deepEqual(c.board.passes,[])
    assert.equal(c.board.option,null)
  }
})
test('수신 간격 비교는 같은 방향과 팀에서 이어진 두 측면 관측에만 한정한다',()=>{
  for(const options of [{other:true},{time:11},{level:'key'},{team:'A'},{hidden:true},{goal:true},{ad:true},
      ...[{since:19.5},{dir:-1},{contact:19.8},{name:'왼쪽'},{gap:NaN},{known:28.5}].map(touch=>({touch}))])
    assert.equal(crossView(options).length,0,JSON.stringify(options))
})

test('한쪽으로 패스가 반복되면 앞말을 마치고 같은 전개 안에서만 반대편 결과를 기다린다',()=>{
  const run=(overrides={})=>{
    const clock=commentaryClock(),seen=[]
    const flank=(known,name,gap,id,y)=>({
      board:{time:known-.1,measured:true,size:[105,68],passes:[],players:[],pins:[]},
      dir:1,name,y,gap,known,contact:known-.8,since:0,id
    })
    for(let i=0;i<=121;i++){
      const t=19+i/10
      const common={sport:'soccer',side:'H',scene:6,period:'전반',sides,at:t,t,priority:2,
        key:'start',phase:'공 탈취 후 연결',board:{time:t,size:[105,68],pins:[],players:[]}}
      const question={key:'p1',at:22.4,phase:'원투패스',good:'패스 후 바로 뛰었어요.',
        flow:{title:'왼쪽 집중',start:11,at:22.4,ids:[1,2,3,4,5],matches:[true,true,true,true,true],
          samples:[],space:{kind:'room',covered:5}},
        passIds:[4,5],flank:flank(22.4,'왼쪽',4,5,10),
        watchFor:{key:'lane/3/4',topic:'패스 후보',tone:'next',line:'옆으로 줄까요?'},
        proposal:{line:'옆으로 줄까요?',basis:[]},next:'옆으로 줄까요?',facts:[],...overrides}
      const now=i===0?{good:'공이 바깥으로 갔어요.'}:
        i>=34&&i<=38?question:i===116?{key:'end',phase:'패스 연결',passIds:[7],
          flank:flank(t,'오른쪽',7,7,56),priority:1}:{}
      const {view}=clock({...common,...now},true)
      if(view&&view!==seen.at(-1))seen.push(view)
    }
    return seen
  }
  const [a,b,c]=run()
  assert.equal(a.shown,19)
  assert.equal(b.shown,22.6)
  assert.match(b.cue[b.tone],/원투패스.*왼쪽.*5.*반대편/)
  assert.ok(!b.cue.proposal)
  assert.equal(c?.cue.reply?.at,b.shown)
  assert.equal(c.cue.reply.before.board.time,22.4-.1)
  assert.match(c.cue[c.tone],/반대편 오른쪽/)
  const ask=gap=>run({flank:{...b.cue.flank,gap}})[1].cue.next
  assert.match(ask(1.9),/수비.*1\.9m.*반대편/)
  assert.match(ask(9.2),/9\.2m.*반대편/)
  assert.notEqual(ask(5.4),ask(3))
  assert.match(run({flank:{...b.cue.flank,gap:10}})[2].cue.next,/왼쪽.*여유/)
  for(const special of [{priority:3},{flow:null},{channel:{}},{caution:'먼저 경고할 장면'},
       {plan:'압박'},{phase:'슈팅'},{reply:{topic:'방금 패스'}},{approximate:true}]) {
    assert.ok(!run(special).some(v=>v.cue.reply?.topic==='반대편 전개'),JSON.stringify(special))
  }
})

function filmed(t,kind='inside') {
  const c=shape(12+t)
  const b=c.board
  b.fieldSince=10
  b.ball=[36+5*Math.min(t,1),14+Math.min(t,1)*9]
  b.measured=true
  c.approximate=true
  if(t>0)return c
  Object.assign(b,{owner:1,pins:[{id:2,kind:'option',title:'안쪽 후보'}],option:[[36,14],[40,23]]})
  b.players[2].xy=[36,14]
  b.players[4].xy=b.option[1]
  const key='lane/1/2',line='안쪽 동료에게 내줄까요?'
  return {...c,key:'support',priority:1,phase:'안쪽 패스 지원',group:undefined,good:line,
    supportMove:{kind,from:1,to:2,start:11.7},
    watchFor:{key,topic:'패스 후보',tone:'next',line:c.next},
    reaction:{key,topic:'패스 후보',tone:'good',line}}
}

function answerFrames(adjust=()=>{}) {
  const say=commentaryClock()
  const results=[]
  for(let i=0;i<=53;i++){
    const c=filmed(i/10)
    adjust(c,i)
    const e=say(c,true)
    if(e.view?.cue.reply && results.at(-1)!==e.view)results.push(e.view)
  }
  return results
}

test('구체적 패스 후보를 봤지만 결과가 미확정이면 공이 다시 잡힌 위치만 비교한다',()=>{
  for(const [how,word]of [['inside',/안쪽/],['outside',/바깥/],['along',/측면/]]){
    const result=answerFrames(({board:b},i)=>{
      if(how==='outside')b.ball[1]=14-9*Math.min(1,i/10)
      if(how==='along')b.ball=[36+12*Math.min(1,i/10),14]
    })
    assert.equal(result.length,1,how)
    const [{cue:c,shown,tone}]=result
    assert.equal(c.reply.topic,'제안 뒤 공 위치')
    assert.equal(c.reply.before.board.owner,1)
    assert.ok(c.reply.result && !c.reply.delivery && c.gapped && c.delayed)
    assert.equal(c.ballCompare.kind,how)
    assert.match(c[tone],word)
    assert.doesNotMatch(c[tone],/받았|줬|성공|실패|연결|선택|발밑|[0-9]m/)
    assert.ok(c.at<shown && shown>=15.6 && c.at===c.board.time)
    assert.ok(!c.board.owner && !c.board.option && !c.board.trail?.length)
    assert.deepEqual(c.board.pins,[])
    assert.ok(c.facts.some(f=>f.includes('패스')))
  }
})

test('중계의 공 위치 비교는 보이는 영상을 넘어 추정하지 않는다',()=>{
  for(const change of [
    (c,i)=>{if(i===2)c.scene=12},
    c=>{delete c.board.fieldSince},
    c=>{c.approximate=false},
    (c,i)=>{if(i===3)c.obscured=true},
    (c,i)=>{if(i>0)c.board.fieldSince=12.1},
    (c,i)=>{if(i>0)c.board.measured=false},
    (c,i)=>{if(i%3===1)c.board.measured=false},
    (c,i)=>{if(i>0)c.board.ball=[36,15]},
    (c,i)=>{if(i>0)c.board.ball=[36,50]},
    (c,i)=>{if(i===4){c.priority=2;c.wait=undefined;c.phase='소유권 전환'}},
    (c,i)=>{if(!i){c.caution='압박이 와요.';c.prefer='caution'}},
    (c,i)=>{if(!i)delete c.reaction},
    (c,i)=>{if(!i)c.supportMove.to=9}
  ])assert.deepEqual(answerFrames(change),[],String(change))
})

test('팀 대형을 다른 쪽에서 읽어도 공 위치는 비교하고 확인된 상대 점유에서 멈춘다',()=>{
  for(const changeOwner of [true,false]){
    const v=answerFrames((c,i)=>{
      if(!i)return
      c.side='A'
      c.wait=undefined
      c.phase='좌우 폭 확대'
      c.key='shape/width'
      c.priority=0
      if(changeOwner)c.board.owner=6
    })
    assert.equal(v.length,changeOwner?0:1)
    if(!changeOwner)assert.equal(v[0].cue.side,'H')
  }
})

test('방향은 같아도 처음 짚은 자리와 가까워진 경우와 멀어진 경우를 구별한다',()=>{
  for(const kind of ['closer','farther','unclear']){
    const [{cue}]=answerFrames(({board:b},i)=>{
      if(!i){
        const p=kind==='closer'?[39,24]:kind==='farther'?[27,21]:[33,22]
        b.option[1]=p
        b.players[4].xy=p
      }else if(kind==='farther'){
        b.ball[0]=36+13*Math.min(1,i/10)
      }
    })
    assert.equal(cue.ballCompare.relative,kind)
    assert.match(cue.next,/안쪽/)
    if(kind==='closer')assert.match(cue.next,/짚은 자리.*가까/)
    else if(kind==='farther')assert.match(cue.next,/짚은 자리.*멀/)
    else assert.doesNotMatch(cue.next,/가까|멀어/)
    assert.doesNotMatch(cue.next,/선수|동료|까지 갔|줬|받았|성공/)
  }
})

test('고정점이 있는 중계의 두 장면을 같은 보정에서만 비교한다',()=>{
  for(const mode of ['tripod','calibrated','coordinates','changed']){
    const v=answerFrames((c,i)=>{
      c.approximate=false
      c.board.registration=mode==='changed'?(i<7?'tripod':'calibrated'):mode
    })
    assert.equal(v.length,['tripod','calibrated'].includes(mode)?1:0,mode)
    if(v.length)assert.ok(v[0].cue.facts.some(f=>f.includes('보정')))
  }
})

test('같은 답변이 반복을 피하려 잠시 숨더라도 그 자리에 다른 조언을 답변으로 붙이지 않는다',async()=>{
  const {selectComment}=await import('../web/watch.mjs')
  const c={sport:'soccer',scene:2,side:'H',priority:2,key:'pass/1',t:10,at:10,
    prefer:'good',good:'바로 내줬네요.',next:'다음에 누구를 볼까요?',caution:'공이 길었어요.',
    reply:{line:'이쪽으로 줄까요?',at:8,topic:'패스 후보'}}
  const first=selectComment(c,null,true,'all')
  const again=selectComment({...c,key:'pass/2',at:19,t:19},null,true,'all',[first])
  assert.equal(first.tone,'good')
  assert.equal(again,null)
  assert.equal(selectComment({...c,key:'pass/3',at:40,t:40},null,true,'all',[first]).tone,'good')
})
