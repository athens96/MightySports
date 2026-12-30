import assert from 'node:assert/strict'
import {test} from 'node:test'
import {choiceAudit} from './watch_choices.mjs'
import {commentaryClock} from '../web/watch.mjs'
import {CourtHistory} from '../web/court-analysis.mjs'
import {courtWatch} from '../web/court-watch.mjs'
import {openScene} from '../web/court-scenes.mjs'

async function run(start,until,speed=1) {
  const history=new CourtHistory(await openScene('basketball','openman'))
  const audit=choiceAudit(),talk=commentaryClock()
  for(let i=0;i<=until;i++) {
    const c=courtWatch(history,start+i*.08)
    audit.update(c,talk(c,i>0),i*.08/speed)
  }
  return audit.result()
}

test('예상 대조는 즉시 누른 경우와 생각한 뒤 누른 경우를 나누고 영상이 끝난 예상은 성공으로 처리하지 않는다',async()=>{
  const early=await run(6,2)
  assert.equal(early.instant.pass.picked,1)
  assert.equal(early.instant.pass.pending,1)
  assert.equal(early.instant.pass.decided,0)
  assert.deepEqual(early.after400ms,{})
  const both=await run(6,48)
  assert.equal(both.instant.pass.decided,1)
  assert.equal(both.instant.pass.pending,0)
  assert.equal(both.instant.pass.held,0)
  assert.equal(both.instant.pass.second,1)
  const fast=await run(6,48,20)
  assert.equal(fast.instant.pass.decided,1)
  assert.deepEqual(fast.after400ms,{})
  const slow=await run(6,48,.1)
  assert.equal(slow.after400ms.pass.decided,1)
})

test('관측 시간이 거꾸로 가면 같은 시청으로 계산할 수 없다',()=>{
  const audit=choiceAudit()
  audit.update({t:1},{},3)
  assert.throws(()=>audit.update({t:1.2},{},2),/clock/)
})
