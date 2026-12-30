import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readCases,matchWindows} from './watch_possession.mjs'

const advice=(t,side='H',key='pressure')=>({t,side,key,board:{owner:5}})

test('보류 지점에 조금 늦게 뜨거나 팀이 뒤집힌 패스 조언까지 센다. 벽과 확정 사건은 별개다',()=>{
  const cases=[{t:10,check:'wait',side:'H'}]
  const [z]=matchWindows(cases,[advice(10,'H','wall'),advice(10.3,'H','v8/pass/10.1'),advice(11.6,'A')])
  assert.equal(z.first.t,11.6)
  assert.ok(!z.same)
  assert.ok(!matchWindows(cases,[advice(11.9)])[0].first)
})
test('열린 경기에선 다른 팀이나 다음 국면으로 이동한 조언을 유지로 세지 않는다',()=>{
  const cases=[{t:20,check:'play',side:'H'}]
  assert.ok(!matchWindows(cases,[advice(20,'A'),advice(20.7)])[0].same)
  assert.equal(matchWindows(cases,[advice(20.6)])[0].same.t,20.6)
  assert.ok(!matchWindows(cases,[{...advice(20),reply:{}}])[0].first)
  const [duel]=matchWindows(cases,[{...advice(20.4,'H','contest'),board:{}}])
  assert.ok(!duel.first && duel.contest && duel.hasContest)
})
test('표본 시각이 유일하고 보류·진행 장면이 모두 있다',()=>{
  const samples=readCases()
  assert.equal(new Set(samples.map(s=>s.t)).size,112)
  for(const tag of ['play','wait'])assert.ok(samples.some(s=>s.check===tag && s.note))
})
