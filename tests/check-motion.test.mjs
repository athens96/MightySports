import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { record, frame, person, ball } from './court-helpers.mjs'
import { courtMotionReport } from '../tools/check-motion.mjs'

test('분석을 건너뛴 구간, 카메라 전환과 정정은 연결 품질에 포함하지 않는다', () => {
  const view = (t, extra = {}) => frame(t, [person('A2', 3 + t, 7)], null, ball(5 + t, 7), extra)
  const doc = record([view(0), frame(0.1), view(0.2), frame(0.3, [], null, null, { status: 'cut' }), view(0.4)])
  const saved = structuredClone(doc)
  const report = courtMotionReport(doc)
  assert.equal(report.hz, 60)
  assert.equal(report.observed.players, 3)
  assert.equal(report.observed.balls, 3)
  assert.equal(report.raw.players.brief, 1)
  assert.equal(report.raw.ball.brief, 1)
  assert.equal(report.raw.ball.peak, 1)
  assert.equal(report.smooth.players.brief, 0)
  assert.ok(report.smooth.players.estimated > 0)
  assert.equal(report.raw.players.estimated, 0)
  assert.deepEqual(doc, saved)
})

for (const name of ['teamtrack', 'overview', 'davis']) {
  test(name + ' 실경기 전술판 60Hz 전 구간에서 선수 급이동을 줄이고 근거가 있는 빈자리를 보정한다', () => {
    const d = JSON.parse(readFileSync(new URL('../web/court-' + name + '.json', import.meta.url)))
    const original = structuredClone(d)
    const r = courtMotionReport(d)
    assert.equal(r.samples, d.frames.length)
    assert.ok(r.raw.players.jumps > 0)
    assert.equal(r.smooth.players.jumps, 0)
    assert.ok(r.smooth.ball.brief < r.raw.ball.brief)
    assert.ok(r.smooth.players.brief < r.raw.players.brief)
    assert.ok(r.smooth.players.shown >= r.raw.players.shown)
    assert.ok(r.smooth.ball.shown >= r.raw.ball.shown * 0.95)
    assert.ok(r.smooth.screenBall.shown >= r.raw.screenBall.shown)
    assert.ok(r.smooth.players.peak <= (name === 'davis' ? 4 : 10))
    if (name === 'davis') {
      assert.ok(r.smooth.players.outside > 0)
      assert.ok(r.smooth.players.gaps >= 1)
      assert.ok(r.smooth.players.gaps < r.raw.players.gaps)
    } else assert.equal(r.smooth.players.outside, 0)
    assert.deepEqual(d, original)
  })
}
