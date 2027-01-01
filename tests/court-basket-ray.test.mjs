import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { observedBall, renderCourt, trail, viewAt } from '../web/court-render.mjs'
import { resultNote, visibleResult } from '../web/court-result.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const demo = chronicle(courtDemo('basketball'))
const rim = { u: 0.6, v: 0.23, w: 0.04, h: 0.02, q: 0.8 }
const ball = { u: 0.66, v: 0.29, w: 0.02, h: 0.03, q: 0.6, source: 'hoop', projection: 'floor-ray', x: 37, y: -12 }
const frame = {
  t: 0, scene: 1, status: 'play', reason: 'auto-right', align: 0.6, ball, rims: [rim],
  players: [21, 23, 26].map((x, i) => ({
    id: 'P' + i, side: 'A', x, y: 8, u: 0.6 + (x - 26) / 12, v: 0.62, q: 0.9, w: 0.08, h: 0.3
  }))
}
function history(f = frame) {
  return { ...demo, frames: [f], record: { ...demo.record, source: 'file', notes: [] } }
}

test('MS-100 · 일반과 관전은 림 기준 영상 오프셋만 표시하며 좌우 반전과 확정 결과를 유지한다', () => {
  const canvas = createCanvas(684, 444)
  for (const sign of [1, -1]) {
    const h = history(sign === 1 ? frame : {
      ...frame, reason: 'auto-left',
      players: frame.players.map(p => ({ ...p, x: 28 - p.x })),
      ball: { ...ball, x: 28 - ball.x }
    })
    const saved = structuredClone(h.frames)
    for (const camera of ['real', 'tilt', 'follow']) {
      for (const playback of [false, true]) {
        const opts = { camera, playback, playing: playback, trails: true }
        const view = renderCourt(canvas, h, 0, opts)
        const c = view.chart
        const p = c.project({ x: sign === 1 ? 26.425 : 1.575, y: 7.5 }, 3.05)
        assert.ok(c.ballUncertain && !c.ballEdge && c.rimPoint)
        assert.ok((c.rimPoint.x - p.x) * sign > 0 && c.rimPoint.y > p.y)
        assert.ok(Math.hypot(c.rimPoint.x - p.x, c.rimPoint.y - p.y) < p.k)
        if (camera !== 'tilt') assert.equal(c.framing, 1)
        assert.equal(view.frame.ball.x, null)
        assert.equal(view.frame.ball.z, undefined)
        assert.deepEqual(view.track, [])
        assert.equal(visibleResult(h, view), undefined)
        assert.equal(observedBall(view, { t: 0 }).rimCue, undefined)
      }
    }
    assert.deepEqual(h.frames, saved)
    h.record.notes.push(resultNote('basketball', 'A', 0, 'made'))
    assert.equal(visibleResult(h, viewAt(h, 0)).tag, 'court:made')
  }
})

test('MS-100 · 불명확한 투영은 카메라와 다음 궤적에서 제외하고 컷 뒤에 남기지 않는다', () => {
  for (const change of [
    { rims: [] }, { rims: [rim, rim] }, { reason: 'auto-full' }, { players: [] },
    { align: 0 }, { ball: { ...ball, v: 0.8 } }, { ball: { ...ball, q: 0.1 } }
  ]) {
    const h = history({ ...frame, ...change })
    const v = renderCourt(createCanvas(342, 222), h, 0, { camera: 'real', playback: true })
    assert.equal(v.chart.rimPoint, undefined)
    assert.equal(v.chart.ballEdge, null)
    assert.equal(v.frame.ball.x, null)
    assert.deepEqual(v.track, [])
  }
  const h = history()
  h.frames.push({ t: 0.1, scene: 2, status: 'cut', players: [], ball: null })
  assert.equal(viewAt(h, 0.1).rimCue, undefined)
  const frames = [30, 27].map((x, i) => ({ ...frame, t: i / 10, ball: { ...ball, x, y: 7 } }))
  assert.deepEqual(trail(frames, 1, 'ball', 1, 'basketball'), [{ x: 27, y: 7, t: 0.1 }])
})

test('MS-100 · 실제 라인 밖, 보정값, 높이, 좌표 입력에는 바닥 제한을 적용하지 않는다', () => {
  for (const change of [
    { x: 28.95, y: 8 }, { corrected: true }, { outside: true }, { z: 2.5, aerial: true },
    { source: 'coordinates' }, { projection: 'measured' }
  ]) {
    const sample = { ...ball, ...change }
    assert.deepEqual(viewAt(history({ ...frame, ball: sample }), 0).frame.ball, sample)
  }
})
