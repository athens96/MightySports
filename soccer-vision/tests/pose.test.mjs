import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { validate, empty, events, contactCSV, sample, reportFile, goalTrace } from '../web/match.mjs'
import { poseCounts, modelName, touchLabel, lens } from '../web/pose.mjs'
import { audit } from '../tools/audit.mjs'
import { createCanvas } from '@napi-rs/canvas'

const kick = () => JSON.parse(readFileSync(new URL('../web/kick.json', import.meta.url)))

test('득점 수집 순서에는 유효한 접촉 관측과 같은 장면에서 확인한 전달만 들어간다', () => {
  const r = kick()
  const shot = r.events[0]
  const pass = {
    id: 'a1',
    type: 'pass',
    side: shot.side,
    track: 1,
    other: shot.track,
    scene: shot.scene,
    t: 2.5,
    known: 2.7,
    source: 'motion',
    reviewed: true
  }
  const goal = { id: 'g1', type: 'goal', side: shot.side, t: 4, known: 4.2, source: 'caption', score: [0, 1] }
  r.events.push(goal)
  const labels = (p, more = {}) => goalTrace(r, { ...empty(), patches: [p], ...more })[0].steps.map((s) => s.label)
  assert.deepEqual(labels(pass), [
    '확인한 패스',
    '슈팅 후보',
    '슈팅 발·공 근접',
    '동작 수집',
    '첫 점수 자막',
    '점수 반영'
  ])
  for (const change of [{ reviewed: false }, { other: 1337 }, { scene: 999 }, { side: '?' }, { known: 3 }])
    assert.ok(!labels({ ...pass, ...change }).includes('확인한 패스'))
  assert.ok(!labels(pass, { skip: [[2.45, 2.6]] }).includes('확인한 패스'))
  assert.ok(!labels(pass, { skip: [[2.85, 2.95]] }).includes('슈팅 발·공 근접'))
})
test('프리킥 접촉 후보는 발목 두 번을 관측한 뒤에만 보이고 슈팅은 더 늦게 보인다', () => {
  const r = validate(kick())
  const ed = empty()
  const first = poseCounts(r, ed, 2.8)
  assert.equal(first.touch, 0)
  assert.equal(first.second, 1)
  assert.equal(events(r, ed, { until: 2.9 }).length, 0)
  const stats = poseCounts(r, ed, 2.9)
  assert.equal(stats.touch, 1)
  assert.equal(stats.items[1].contact.prior, 2.8)
  assert.equal(modelName(stats.items[0].pose), 'RTMO-s')
  assert.match(touchLabel(stats.items[1]), /T2 · 오른발 접촉 후보/)
  assert.equal(events(r, ed, { until: 3.7 })[0].contactAt, 2.9)
  assert.ok(!contactCSV(r, ed, 2.8).includes('접촉 후보'))
  assert.match(contactCSV(r, ed), /2\.9.*2\.8.*RTMO-s.*오른쪽.*오른발 접촉 후보/)
  assert.match(reportFile(r, ed), /자세와 공의 근접 관측/)
  const ctx = createCanvas(300, 186).getContext('2d')
  assert.ok(lens(ctx, createCanvas(960, 540), stats.items[1], r.info))
  assert.ok(!lens(ctx, null, stats.items[1], r.info))
})

test('공 위치 수정과 제외 구간이 발목 근거를 무효화하고 원래 분석은 보존한다', () => {
  const r = kick()
  const original = structuredClone(r)
  for (const patch of [{ balls: { 2.8: [210, 225] } }, { balls: { 2.9: [] } }, { skip: [[2.76, 2.84]] }]) {
    const ed = { ...empty(), ...patch }
    assert.equal(poseCounts(r, ed).touch, 0)
    assert.ok(!sample(r, ed, 2.9).contact)
    assert.ok(!contactCSV(r, ed).includes('접촉 후보'))
    for (const shot of events(r, ed, { includeHidden: true })) {
      assert.ok(!shot.note.includes('근접 반복'))
      assert.equal(shot.contactAt, undefined)
    }
  }
  assert.deepEqual(r, original)
  assert.equal(poseCounts(r, empty()).touch, 1)
})

test('판독 근거 검증 · 다른 장면, 유령 선수, 중복, 시점과 합계 조작', () => {
  const raw = kick()
  const result = audit(raw)
  assert.equal(result.pose.linked, 1)
  for (const change of [
    (f) => (f.joints[0][0] = 777777),
    (f) => f.joints.push(f.joints[0]),
    (f) => (f.joints[0][2] = -4),
    (f) => (f.joints[0][3] = 101),
    (f) => (f.b = []),
    (f) => (f.b[3] = 'air'),
    (f) => (f.b[3] = 'flow'),
    (f) => (f.pose = 'other'),
    (f) => (f.contact.track = 765432),
    (f) => (f.contact.prior = f.t + 1),
    (f) => (f.joints.find((j) => j[0] === 2)[36] = 0),
    (f) => (f.contact.prior = 2.75),
    (f) => f.scene++,
    (f, r) => r.models.pose.contacts++,
    (f, r) => (r.events[0].contactAt = 2.8)
  ]) {
    const r = kick()
    change(
      r.frames.find((f) => f.contact?.state === 'touch'),
      r
    )
    assert.throws(() => audit(r))
  }
})
