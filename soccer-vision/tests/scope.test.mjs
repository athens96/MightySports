import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import * as match from '../web/match.mjs'

const demo = match.validate(JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url))))

function fixture() {
  const ed = match.empty()
  ed.plans = [
    {
      at: 8,
      side: 'H',
      kind: 'press',
      note: '=왼쪽 압박 시작',
      limit: 2,
      radius: 3,
      targets: [{ id: 12, x: 30, y: 21 }]
    },
    { at: 15, side: 'H', kind: 'press', note: '다음 계획', limit: 3, radius: 4, targets: [] }
  ]
  ed.reviews = [{ at: 13.2, side: 'H', tag: 'adjust', text: '후속 리뷰' }]
  ed.final = [4, 0]
  return ed
}

test('리포트 범위는 득점 근거, 검토, 종료 확인, 이행 기록을 수집 시각으로 제한한다', () => {
  const ed = fixture()
  const clone = structuredClone(ed)
  const until = 12.9
  const page = match.resultHTML(demo, ed, { until })
  assert.doesNotMatch(page, /KELLY|후속 리뷰|다음 계획|직접 종료 확인|CLAUDIA|에버턴 승리/)
  assert.match(page, /왼쪽 압박 시작/)
  assert.match(page, /00:12\.9/)
  assert.match(match.resultHTML(demo, ed, { until: 13.167 }), /KELLY/)
  assert.match(match.resultHTML(demo, ed), /직접 종료 확인/)
  assert.doesNotMatch(match.reportFile(demo, ed, until), /KELLY|후속 리뷰|다음 계획|직접 종료 확인|<button/)
  assert.doesNotMatch(match.resultHTML(demo, ed, { until: 0 }), /NaN|Infinity|KELLY|왼쪽 압박 시작|후속 리뷰/)
  assert.deepEqual(ed, clone)
})

test('리포트 범위에 맞춰 시간표와 선수 및 계획 CSV에서 이후 근거를 가리고 수식은 문자열로 쓴다', () => {
  const ed = fixture()
  assert.doesNotMatch(match.csv(demo, ed, 12.9), /KELLY|CLAUDIA/)
  assert.match(match.csv(demo, ed, 13.167), /KELLY/)
  assert.doesNotMatch(match.playerCSV(demo, ed, 12.9), /KELLY|CLAUDIA/)
  assert.match(match.playerCSV(demo, ed, 13.167), /KELLY/)
  assert.match(match.playerCSV(demo, ed), /CLAUDIA/)
  const plans = match.planCSV(demo, ed, 12.9)
  assert.match(plans, /'=왼쪽 압박 시작/)
  assert.match(plans, /T12.*30.*21/)
  assert.doesNotMatch(plans, /다음 계획|후속 리뷰/)
  assert.match(match.planCSV(demo, ed), /다음 계획/)
  assert.match(match.planCSV(demo, ed), /후속 리뷰/)
})

test('리포트 범위 전에 도착한 정정이어도 미래 장면을 공개하지 않고 현재의 관측을 유지한다', () => {
  const ed = fixture()
  const shot = demo.events[0]
  ed.patches.push({ ...shot, t: 23, known: 11, reviewed: true, note: '정정된 장면' })
  const now = match.csv(demo, ed, 12)
  assert.doesNotMatch(now, /정정된 장면/)
  assert.match(now, /8\.3333/)
  assert.match(match.csv(demo, ed, 23), /정정된 장면/)
  assert.doesNotMatch(match.resultHTML(demo, ed, { until: 12 }), /정정된 장면/)
})
