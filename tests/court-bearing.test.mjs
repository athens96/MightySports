import { test } from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {chronicle} from '../web/court-analysis.mjs'
import {frame,person,record} from './court-helpers.mjs'

function swing(reverse=true) {
  const frames=Array.from({length:11},(_,i)=>{
    const t=i/30
    const x=(i-5)*(reverse&&i>5?-.92:.75)
    const p={...person('B2',23,6),u:.5+.016*i,v:.78,w:.08,h:.2}
    const eye=[14,24,6],r=[9+x,-18,-4.4]
    const d=Math.hypot(...r)
    // The camera follows the ball. Its screen x never changes direction.
    const ball={u:.5+i*.014,v:.66,w:.01,h:.016,x:null,y:null,source:'tennis',q:.88,projection:null,ray:[...eye,...r.map(v=>v/d)]}
    const f=frame(t,[p],i===5?'B2':null,ball)
    if(f.contact)f.contact.evidence='reach'
    return f
  })
  const d=record(frames,'tennis')
  Object.assign(d.config,{match:'doubles',camera:'pan',fps:30})
  return d
}
const strokes=d=>chronicle(d).events.filter(e=>e.kind==='stroke')
test('회전 카메라에서 픽셀은 한쪽으로 가도 라켓 근처의 실제 시선 방향 전환을 잡는다',()=>{
  const d=swing()
  const rows=strokes(d)
  assert.equal(rows.length,1)
  assert.equal(rows[0].t,5/30)
  assert.ok(rows[0].known>=7/30)
  assert.match(rows[0].evidence.join(' '),/회전 보정/)
  assert.ok(!rows[0].manual)
  assert.equal(strokes(swing(false)).length,0)
})
test('위치 변경과 경기 단절, 먼 거리, 영상 근거가 약한 움직임에서는 타구를 만들지 않는다',()=>{
  for (const patch of [
    d=>{for(const f of d.frames)if(f.t>.17)f.scene=3},
    d=>{for(const f of d.frames)if(f.t>.17)f.ball.ray[0]+=2},
    d=>{d.frames[5].players[0].u=.13},
    d=>{for(const f of d.frames)f.ball.source='motion'},
    d=>{for(const f of d.frames)if(f.t>.17)f.ball=null},
    d=>{d.frames[5].contact=null}
  ]){
    const d=swing()
    patch(d)
    assert.equal(strokes(d).length,0)
  }
})
test('데이비스컵 후위 타구 세 장면을 검출하고 네트 앞을 지나가는 공을 타구로 세지 않는다',()=>{
  const d=JSON.parse(readFileSync(new URL('../web/court-davis.json',import.meta.url)))
  const rows=strokes(d)
  for(const target of [5.36,8.1,13.3]){
    const group=rows.filter(e=>Math.abs(e.t-target)<.13)
    assert.equal(group.length,1,String(target))
    assert.equal(group[0].side,'A')
  }
  assert.ok(!rows.some(e=>['P02','P03'].includes(e.id)))
})

test('앞선 영상 두 장을 함께 쓴 공 검출도 타구 판단의 직접 관측으로 인정한다',()=>{
  const d=swing()
  for(const f of d.frames)f.ball.source='racket'
  assert.equal(strokes(d).length,1)
})

test('빠른 포핸드 직후 네 프레임이 비어도 양쪽에 연속 관측이 있으면 한 번만 센다',()=>{
  const d=swing()
  const far={...d.frames.at(-1),t:11/30}
  const a=[9-6*.92,-18,-4.4]
  d.frames.push({...far,ball:{...far.ball,ray:[14,24,6,...a.map(x=>x/Math.hypot(...a))]}})
  for(const i of [6,7,8,9])d.frames[i].ball=null
  assert.equal(strokes(d).length,1)
  d.frames[10].ball=null
  assert.equal(strokes(d).length,0)
})
