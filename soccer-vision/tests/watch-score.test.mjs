import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {soccerReader} from '../web/commentary.mjs'
import {transitionDemo} from '../web/transition-demo.mjs'
import {empty} from '../web/match.mjs'
import {selectComment,commentaryClock} from '../../web/watch.mjs'

const ed=empty()
function setup(score,match=JSON.parse(readFileSync(new URL('../web/demo.json',import.meta.url))),at=.5){
  match.events.unshift({id:'sc',type:'score',side:'?',source:'caption',score,t:.1,known:at})
  for(const f of match.frames)Object.assign(f,{clockAt:f.t,clock:'25:19',period:'전반'})
  return match
}

test('the same pressure presents different choices at one goal up or one down',()=>{
  const read=score=>soccerReader()(setup(score),ed,8)
  const up=read([2,1]),down=read([0,1])
  assert.equal(up.key,'pressure')
  assert.equal(up.stakes.margin,1)
  assert.match(up.stakes.line,/한 골 앞/)
  assert.match(down.stakes.line,/한 골 뒤/)
  assert.match(down.stakes.line,/짧게.*멀리/)
  assert.notEqual(up.stakes.detail,down.stakes.detail)
  assert.ok(down.facts.some(q=>q.includes('0 : 1')))
  assert.ok(!read([0,0]).stakes && !read([3,0]).stakes)
})

test('no match stakes from a provisional count, hidden score, late OCR, missing clock or pending correction',()=>{
  for(const variant of ['late','clock','hide','earlier','conflict','manual','new hidden']){
    const r=setup([0,1])
    const updates={...ed}
    if(variant==='late')r.events[0].known=8.01
    if(variant==='clock')for(const f of r.frames)delete f.clock
    if(variant==='hide')updates.hidden=['sc']
    if(variant==='earlier')r.events[0].known=9
    if(variant==='manual')r.events[0].source='manual'
    if(variant==='new hidden'||variant==='conflict'){
      r.events.push({...r.events[0],id:'amend',t:6,known:7,score:[0,0],type:variant==='conflict'?'check':'score'})
      if(variant==='new hidden')updates.hidden=['amend']
    }
    const read=soccerReader()
    read(r,updates,10)
    assert.equal(read(r,updates,8).stakes,undefined,variant)
  }
})

test('the wording changes sparingly and preserves the original question and its outcome',()=>{
  const r=setup([0,1],transitionDemo()),read=soccerReader()
  const q=read(r,ed,2.9,'H'),clock=commentaryClock()
  const first=clock(q,false,'all').view
  assert.equal(first.tone,'good')
  assert.match(first.cue.good,/한 골 뒤/)
  assert.equal(first.cue.watchFor.line,first.cue.good)
  assert.notEqual(first.cue.good,q.good)
  const replay=selectComment({...q,t:102.9},null,true,'all',[first])
  assert.equal(replay.cue.good,q.good)
  let reply
  for(let i=30;i<=75;i++){
    const c=clock(read(r,ed,i/10,'H'),true,'all').view?.cue
    if(c?.reply)reply=c
  }
  assert.ok(reply)
  assert.equal(reply.reply.line,first.cue.good)
  assert.match(reply.good,/되찾았어요/)
  assert.equal(reply.stakes,undefined)
})

test('a shirt cluster alone cannot tell which team is ahead',()=>{
  const r=setup([0,1])
  delete r.settings.colors
  assert.equal(soccerReader()(r,ed,8).stakes,undefined)
  assert.equal(soccerReader()(r,{...ed,kitConfirmed:true},8).stakes.margin,-1)
  assert.equal(soccerReader()(r,{...ed,swap:true},8).stakes.margin,1)
})
