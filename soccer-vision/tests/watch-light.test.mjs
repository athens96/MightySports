import { test } from 'node:test'
import assert from 'node:assert/strict'
import { empty } from '../web/match.mjs'
import { soccerLight } from '../web/commentary.mjs'

function source(hz=6){
  const frames=Array.from({length:14},(_,i)=>({
    t:Math.round(i/hz*1e4)/1e4,scene:1,period:'전반',state:'play',
    b:[534+i*6,280-i,.52,'expert',41+i,29]
  }))
  return {frames,fps:hz,info:{sampleWidth:1280,sampleHeight:720}}
}

test('공 위치는 연속해서 직접 본 마지막 영상 좌표에만 놓인다',()=>{
  const r=source()
  for(const t of [.001,.16])assert.equal(soccerLight(r,empty(),t,true),null)
  const at=1.08
  const spot=soccerLight(r,empty(),at,true)
  assert.equal(spot.time,1)
  assert.deepEqual(spot.point,[570/1280,274/720])
  const cropped={...r,frames:r.frames.slice(0,7)}
  assert.deepEqual(spot,soccerLight(cropped,empty(),at,true))
  assert.equal(soccerLight(cropped,empty(),1.17,true),null)
  r.frames[7].b=[802,255,.59,'expert']
  assert.deepEqual(soccerLight(r,empty(),1.166699,true),spot)
  assert.equal(soccerLight(r,empty(),1.1667,true),null)
})

test('측정 공백과 다른 카메라를 이어 붙이지 않고 보류와 사용자 수정을 지킨다',()=>{
  for(const update of [
    q=>q.frames[5].scene++, q=>q.frames[5].b=[], q=>q.frames[5].state='gap',
    q=>q.frames[6].period='후반',q=>q.frames[6].b[2]=.09,q=>q.frames[6].b[0]=-1,
    q=>q.frames[6].b[1]=800,q=>q.frames[6].b[3]='flow',q=>q.frames[6].b[3]='air',
    q=>q.frames[6].b[3]='joint',q=>q.frames[6].b[3]='manual',q=>q.frames[6].state='repeat',
    q=>q.frames[6].ballReviewed=true,q=>q.frames[6].b[2]=NaN
  ]){
    const r=source()
    update(r)
    assert.equal(soccerLight(r,empty(),1.1,true),null)
  }
  const ed=empty(),r=source()
  ed.balls={1:[]}
  assert.equal(soccerLight(r,ed,1.07,true),null)
  assert.equal(soccerLight(r,{...empty(),skip:[[.83,.9]]},1.07,true),null)
  assert.equal(soccerLight(r,{...empty(),skip:[[1.01,1.12]]},1.07,true),null)
})

test('멈춘 장면의 단일 표시는 시점이 가깝고 점수가 높을 때로 제한한다',()=>{
  const r=source()
  r.frames[0].b[2]=.72
  assert.ok(soccerLight(r,empty(),.023,false))
  assert.equal(soccerLight(r,empty(),.125,false),null)
  r.frames[0].b[2]=.31
  assert.equal(soccerLight(r,empty(),.02,false),null)
})

test('터치라인 너머 예비구는 제외하고 경기장 투영이 끊기면 가까운 같은 선수를 함께 확인한다',()=>{
  const r=source(),ed=empty()
  r.frames[6].b[5]=-2.3
  assert.equal(soccerLight(r,ed,1.1,true),null)
  r.frames[6].b[5]=21
  r.frames[6].b[4]=-.7
  assert.equal(soccerLight(r,ed,1.1,true),null)
  for(const f of r.frames) {
    f.b=f.b.slice(0,4)
    f.p=[]
  }
  assert.equal(soccerLight(r,ed,1.1,true),null)
  for(const f of r.frames) {
    const [x,y]=f.b
    f.p=[[3,'H','player',x-4,y-43,x+12,y-6]]
  }
  assert.ok(soccerLight(r,ed,1.1,true))
  r.frames[5].p[0][0]=11
  assert.equal(soccerLight(r,ed,1.1,true),null)
  r.frames[5].p[0][0]=3
  for(const q of r.frames)q.p[0][1]='?'
  assert.equal(soccerLight(r,ed,1.1,true),null)
})

test('공 위치는 연결된 영상의 실제 재생 시각과 발췌 구간 기준이 맞을 때만 켠다',()=>{
  const r=source(),ed=empty(),v={currentTime:.58,seeking:false,readyState:3}
  const spot=()=>soccerLight(r,ed,1.08,true,v,.50)
  assert.ok(spot())
  v.seeking=true
  assert.equal(spot(),null)
  v.seeking=false
  v.readyState=1
  assert.equal(spot(),null)
  v.readyState=3
  v.currentTime=.45
  assert.equal(spot(),null)
})
