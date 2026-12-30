import test from 'node:test'
import assert from 'node:assert/strict'
import { soccerReader } from '../web/commentary.mjs'
import { empty } from '../web/match.mjs'
import { transitionDemo } from '../web/transition-demo.mjs'

function play(change=()=>{},hz=10){
  const r=transitionDemo()
  r.events=[]
  r.fps=hz
  r.projection.method='tripod'
  r.frames=Array.from({length:hz*3},(_,i)=>{
    const t=+(i/hz).toFixed(4)
    const points=[[30,13],[38,20],[18,5],[10,41],[18,53],[58,14],[67,20],[60,28],[72,48],[82,54],[63,65]]
    const f={t,state:'play',map:true,scene:1,owner:1}
    const kits=points.map((_,n)=>n<5?'H':'A')
    change({f,points,kits,t,i})
    f.p=points.map(([x,y],n)=>[n+1,kits[n],'player',x*10-5,y*10-14,x*10+5,y*10,x,y])
    f.b=[points[0][0]*10,points[0][1]*10,.9,'expert',...points[0]]
    return f
  })
  return r
}
const at=(r,t=.7,ed=empty())=>soccerReader()(r,ed,t,'H')

test('추천하는 두 선수 중 한 명이라도 팀을 판별할 수 없었던 직후면 그 둘을 연결하지 않는다',()=>{
  for(const hz of [6,10]){
    assert.equal(at(play(undefined,hz),1).watchFor.key,'lane/1/2')
    for(const id of [1,2]){
      for(const kind of ['doubt','side','missing','merge']){
        const r=play(({f,t,kits})=>{
          if(kind==='doubt'&&t>=.6 && t<.94)f.kitDoubts=[id]
          if((kind==='side'||kind==='missing')&&t>.65&&t<.8)kits[id-1]=kind==='side'?'A':'?'
        },hz)
        if(kind==='merge'){
          const frame=r.frames[hz-1]
          frame.p.push([44,'A',...frame.p[id-1].slice(2)])
        }
        const c=at(r,1)
        const msg=[hz,id,kind].join(' ')
        assert.notEqual(c.watchFor?.key,'lane/1/2',msg)
        assert.ok(!c.board?.pins.some(p=>p.kind==='option'&&p.id===2),msg)
        if(id===1){
          assert.ok(!c.duel && !c.board?.owner && !c.proposal && !c.good && !c.caution,msg)
        }
        assert.equal(at(r,1.7).watchFor?.key,'lane/1/2',msg)
      }
    }
  }
})

test('다른 선수의 유니폼 의심이나 아직 보지 않은 장면은 패스 후보에 영향을 주지 않는다',()=>{
  const r=play(({f,t})=>{f.kitDoubts=t>.7?[1,2]:[5]})
  assert.equal(at(r).watchFor.key,'lane/1/2')
  assert.ok(!at(r,1).watchFor)
  const ed=empty()
  ed.players={1:{side:'H'},2:{side:'H'}}
  assert.equal(at(r,1,ed).watchFor?.key,'lane/1/2')
})

test('화면으로 추정한 팀 구분은 최소 세 번 이어진 뒤에만 패스를 추천한다',()=>{
  for(const hz of [6,10]){
    const r=play(undefined,hz)
    assert.ok(!at(r,r.frames[1].t).watchFor?.key.startsWith('lane/'))
    assert.equal(at(r,.5).watchFor?.key,'lane/1/2')
  }
})

test('골키퍼와 필드 선수 분류가 섞이거나 넘어져 발 위치가 모호했던 직후에는 내줄 동료를 지목하지 않는다',()=>{
  for(const kind of ['role','flat']){
    const r=play()
    for(const f of r.frames){
      if(f.t>.5)continue
      if(kind==='role')f.p[0][2]='keeper'
      if(kind==='flat')f.p[0][5]=f.p[0][3]+16
    }
    assert.ok(!at(r,1).watchFor?.key.startsWith('lane/'),kind)
    assert.equal(at(r,1.9).watchFor?.key,'lane/1/2',kind)
  }
})

test('패스 제안은 공과 같은 선수가 연속 관측된 시점에만 한다',()=>{
  for(const bad of ['low','previous','missing','air','flow','someone']){
    const r=play()
    const p=r.frames[6]
    if(bad==='low')r.frames[7].b[2]=.09
    if(bad==='previous')p.b[2]=.09
    if(bad==='missing')p.b=[]
    if(bad==='air'||bad==='flow')p.b[3]=bad
    if(bad==='someone')p.owner=3
    const c=at(r)
    assert.ok(!c.watchFor?.key.startsWith('lane/'),bad)
    assert.ok(!c.board?.option,bad)
    assert.equal(at(r,1).watchFor?.key,'lane/1/2',bad)
  }
})

function placement(y,flip=false,adjust=()=>{}){
  const r=play(args=>{
    args.points[1][1]=y
    adjust(args)
    if(flip)for(const p of args.points)p[1]=68-p[1]
  })
  delete r.projection
  return r
}

test('패스할 동료의 실제 위치를 따라 안쪽, 바깥쪽, 같은 측면을 구분한다',()=>{
 for(const flip of [true,false]){
   for(const [y,kind,word] of [[20,'inside',/안쪽/],[6,'outside',/바깥/],[13,'parallel',/터치라인/]]){
     const c=at(placement(y,flip))
     assert.equal(c.supportMove?.kind,kind)
     assert.equal(c.supportMove.to,2)
     assert.match(c.good,word)
     assert.match(c.phase,word)
     assert.equal(c.watchFor.key,'lane/1/2')
     assert.equal(c.reaction.key,c.watchFor.key)
     assert.equal(c.reaction.tone,'good')
     assert.equal(c.reaction.line,c.good)
     assert.ok(c.proposal.basis.some(s=>s.includes('T2')&&word.test(s)))
     assert.ok(c.board.pins.some(p=>p.id===2&&word.test(p.title)))
     assert.doesNotMatch(c.good,/T[0-9]|[0-9]m/)
   }
 }
})

test('애매한 각도와 한 순간의 움직임으로 패스 방향을 단정하지 않는다',()=>{
 for(const r of [
   placement(16),placement(17,false,({points,t})=>{if(t<.7)points[1][1]=16}),
   placement(17,false,({points,t})=>{if(t<.7)points[1][1]=t<.6?14:15.5})
 ]){
   const c=at(r)
   assert.equal(c.watchFor?.key,'lane/1/2')
   assert.ok(!c.supportMove)
   assert.doesNotMatch(c.good||'',/안으로|안쪽|바깥|접을|터치라인/)
 }
})

test('멀리 있는 패스 후보를 짧게 받을 동료라고 소개하지 않는다',()=>{
  const r=placement(20,false,({points,kits})=>{
    points[1]=[49,20]
    points[2]=[23,13]
    points[3]=[30,4]
    points[5]=[23,14]
    points[6]=[30,5]
  })
  const c=at(r)
  assert.equal(c.watchFor?.key,'lane/1/2')
  assert.doesNotMatch(c.good||'',/짧게|가까운/)
})

function footage(start,edit,hz=10) {
  const r=play(undefined,hz)
  delete r.exercise
  r.info.codec='h264'
  for(let i=0;i<r.frames.length;i++){
    const f=r.frames[i]
    const delta=start+f.t*3
    // Pan right. Both player and ball move on the image even if the
    // projected location stays fixed.
    for(const p of f.p){p[3]+=i*2;p[5]+=i*2}
    f.p[0][7]+=delta
    f.b[0]+=i*2
    f.b[4]+=delta
    f.b[2]=.67
    edit?.(f,i)
  }
  return r
}
test('공이 화면 안에서 흘러도 잔디의 한 지점에 머물면 패스나 압박을 권하지 않는다',()=>{
  for(const hz of [6,10]){
    const r=footage(0,(f,i)=>{
      f.p[0][7]=30
      f.b[4]=30+.07*Math.sin(i)
    },hz)
    for(const side of ['H','A']){
      const c=soccerReader()(r,empty(),1,side)
      assert.ok(c.inconclusive)
      assert.ok(!c.board.owner && !c.board.option && !c.board.pins.length)
      assert.ok(!c.watchFor && !c.duel && !c.tactics && !c.good && !c.caution)
      assert.match(c.phase,/공.*확인/)
    }
    assert.ok(at(footage(0,null,hz),1).board.owner===1)
  }
})

test('떨어진 두 관측이나 엉뚱한 곳에서 튄 점으로 소유를 확인하지 않고 다시 움직이면 따라간다',()=>{
  for(const reason of ['cut','distant','air','weak']){
    const r=footage(0,(f,i)=>{
      if(i===9){
        if(reason==='cut')f.b=[]
        if(reason==='distant')f.b[4]=80
        if(reason==='air')f.b[3]='air'
        if(reason==='weak')f.b[2]=.04
      }
      if((i===9 || i===10)&&f.b.length)f.b[2]=reason==='weak'?.04:.45
    })
    assert.ok(at(r,1).inconclusive,reason)
    assert.equal(at(r,1.5).board.owner,1,reason)
  }
})
test('터치라인 쪽에서 수직으로 내려오는 공에 압박을 선언하지 않는다',()=>{
  const r=footage(0,(f,i)=>{
    f.p[0][6]=269
    f.p[0][4]=223
    f.p[0][8]=65.7
    f.b=[554,269-15*(10-i),.58,'expert',82.1,65.8-2.4*(10-i)]
    f.p[0][7]=82.1
    f.p[0][3]=556
    f.p[0][5]=587
    if(i<9)f.owner=null
  })
  assert.ok(at(r,1).inconclusive)
})

test('소유를 검토할 때 앞으로 공이 움직인다는 사실을 미리 쓰지 않는다',()=>{
  const r=footage(0,(f,i)=>{
    if(i<=10){ f.b[4]=f.p[0][7]=30 }
    else {f.b[4]=f.p[0][7]=30+(i-10)*.4}
  })
  const reader=soccerReader(),ed=empty()
  const s={...r,frames:r.frames.slice(0,11)}
  assert.ok(at(r,1).inconclusive)
  assert.deepEqual(reader(s,ed,1),soccerReader()(r,ed,1))
  s.frames.push(...r.frames.slice(11,16))
  assert.equal(reader(s,ed,1.5).board.owner,1)
})

test('멈춘 선수들 앞에서 한 명이 달려오거나 공만 천천히 굴러오면 제안에 앞서 첫발을 기다린다',()=>{
  for(const mode of ['run-up','receiving','far']){
    const r=footage(0,(f,i)=>{
      if(mode==='run-up'){
        f.p[0][7]=32.5-f.t*2.5
        f.b[4]=i===4?30.65:30
      }
      if(mode==='receiving'){
        f.p[0][7]=30
        f.b[4]=28.4+f.t*1.6
      }
      if(mode==='far')f.b[4]+=3
    })
    const c=at(r,1)
    assert.ok(c.inconclusive,mode)
    assert.ok(!c.board.owner && !c.board.pins.length && !c.watchFor)
  }
})

test('정지한 선수가 빠른 패스를 받거나 공을 잡고 치고 나오면 관측이 이어진 뒤 설명을 시작한다',()=>{
  const r=footage(0,(f,i)=>{
    const after=Math.max(f.t-1,0)
    f.p[0][7]=30+after*2
    f.b[4]=i<=10 ? 30+(f.t-1)*8 : 30+after*2
    if(i<9)f.owner=null
  })
  for(const t of [1,1.7])assert.equal(at(r,t).board.owner,1)
})

test('같은 선수의 손목이 무릎 아래에서 공과 겹치면 자세가 펴져도 조금 더 확인한다',()=>{
  for(const cause of ['bend','uncertain','another','upright']){
    const r=footage(0,(f,i)=>{
      if(i!==4&&i!==5)return
      const joint=Array(37).fill(0)
      joint[0]=cause==='another'?2:1
      joint.splice(13,3,f.b[0],f.b[1]-1,cause==='uncertain'?24:89)
      joint.splice(25,3,f.b[0],cause==='upright'?f.b[1]+3:f.b[1]-4,91)
      f.joints=[joint]
    })
    if(cause==='bend'){
      assert.ok(at(r,.5).inconclusive)
      assert.ok(at(r,1.3).inconclusive)
    }else assert.equal(at(r,1.3).board.owner,1,cause)
    assert.equal(at(r,2).board.owner,1)
  }
})

function shortCarry(hz,change='play') {
  const r=footage(0,(f,i)=>{
    const pace=5
    for(const p of f.p){
      const moving=p[0]===1 || change!=='lone'
      if(moving)p[7]+=(p[0]===1?pace-3:change==='pan'?pace:p[0]%2===0?3:-3)*f.t
    }
    if(i<hz-1){f.b=[];f.owner=null;return}
    const lift=change==='high'?6:1
    const j=Array(37).fill(0)
    j[0]=1
    j.splice(31,3,f.b[0]-1,f.b[1]-lift,change==='weak'?25:88)
    f.joints=[j]
    f.b[2]=i===hz?.23:.32
    f.b[4]=35+(change==='stationary'?0:(i-hz)*.32)
    if(change==='far')f.b[5]+=2.4
  },hz)
  return r
}

test('빠르게 달리는 중 발목 옆에서 두 번 잡힌 공과 주변 움직임으로 짧은 터치를 복원한다',()=>{
  for(const hz of [6,10]){
    const r=shortCarry(hz)
    assert.equal(at(r,1).board.owner,1)
    for(const cause of ['lone','pan','weak','high','stationary','far']){
      const c=at(shortCarry(hz,cause),1)
      assert.ok(!c.board.owner && !c.watchFor,cause)
    }
    assert.ok(!at(r,1-1/hz).board?.owner)
  }
})

test('공을 발밑에서 돌릴 때 상대와 간격이 줄어도 점유와 패스 타깃은 확정하지 않는다',()=>{
  for(const cause of ['turn','still','far','same','doubt','missing','away']){
    const r=footage(0,(f,i)=>{
      const t=i/10
      const p=f.p[0], rival=f.p[5]
      p[7]=30
      f.b[4]=30+(cause==='still'?0:.8)*(t-1)
      rival[7]=31.2+(1-t)*(cause==='away'?-6:6)
      rival[8]=p[8]
      rival[6]=p[6]
      rival[4]=p[4]
      rival[3]=p[3]+(cause==='far'?35:10)
      rival[5]=rival[3]+8
      if(cause==='same')rival[1]='H'
      if(cause==='doubt')f.kitDoubts=[6]
      if(cause==='missing' && i===9)f.b=[]
    })
    const c=at(r,1)
    if(cause==='turn'){
      assert.equal(c.key,'contest')
      assert.ok(!c.watchFor && !c.board.owner && !c.tactics && !c.board.option)
      assert.match(c.phase,/경합/)
      assert.deepEqual(c.board.pins.map(p=>p.id),[1,6])
      assert.match(c.facts.join(' '),/1.8m.*1.2m/)
      const earlier=c.closeContest.start
      assert.equal(earlier.board.time,.9)
      assert.ok(!earlier.board.owner && earlier.board.pins.length===2)
      assert.equal(earlier.board.players.find(p=>p.id===6).xy[0],31.8)
    }else assert.notEqual(c.key,'contest',cause)
  }
})

test('한 관측이 비면 가까운 두 점이 보여도 이전 경로로 틈을 메우지 않는다',()=>{
  const r=footage(0,(f,i)=>{
    f.b[4]=30+f.t*2
    f.p[0][7]=30+f.t*2
    if(i===8)f.b=[]
  })
  const c=at(r,1)
  assert.ok(!c.board.owner && !c.watchFor && !c.board.trail.length)
  assert.equal(at(r,1.5).board.owner,1)
})
