import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit } from '../tools/audit.mjs'
const record = JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url)))
const feed = record.events.map((event) => JSON.stringify({ op: 'add', at: event.known, event })).join('\n')

test('audit rebuilds the streamed match and checks late event updates against the completed record', () => {
  const result = audit(record, feed)
  assert.equal(result.counts.frames, 422)
  assert.equal(result.goals.length, 4)
  const [first] = record.events
  const draft = { ...first, track: null, side: '?' }
  const updated =
    JSON.stringify({ op: 'add', at: first.t, event: { ...draft, known: first.t } }) +
    '\n' +
    feed.replace('"add"', '"update"')
  assert.equal(audit(record, updated).streamChecked, true)
  assert.throws(() => audit(record, feed.split('\n').slice(1).join('\n')), /최종 기록/)
  assert.throws(() => audit(record, feed.replace('"add"', '"update"')), /수정 순서/)
  assert.throws(() => audit(record, feed.replace(/"at":[\d.]+/, '"at":0')), /판독 시각/)
  assert.throws(
    () => audit(record, feed + '\n' + JSON.stringify({ op: 'endHint', at: 70, value: { score: [4, 0], t: 70 } })),
    /종료 판독/
  )
})

test('audit rejects phantom players, duplicate tracks, disjoint motions and mismatched totals', () => {
  for (const [change, pattern] of [
    [(r) => (r.frames[0].state = 'off'), /경기 외/],
    [(r) => r.frames[0].p.push(r.frames[0].p[0]), /추적 번호/],
    [(r) => (r.frames[0].owner = 9988283), /소유 선수/],
    [(r) => (r.frames.find((f) => f.t >= r.events[0].t).scene += 10), /전환/],
    [(r) => (r.frames[0].t = 0.05), /표본 시각/],
    [(r) => r.summary.ball++, /합계/]
  ]) {
    const r = structuredClone(record)
    change(r)
    assert.throws(() => audit(r), pattern)
  }
})
