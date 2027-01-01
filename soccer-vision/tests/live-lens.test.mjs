import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { broadcastCamera } from '../web/real.mjs'
import { watchPitch } from '../web/pitch.mjs'
import { empty } from '../web/match.mjs'

const aim = (prior, ball, liveFeed, dt = 1 / 60, route) =>
  broadcastCamera(342, 222, { players: [], ball, liveFeed }, prior?.framing, dt, route)
const movement = (a, b) => Math.hypot(a.framing.x - b.framing.x, a.framing.y - b.framing.y)

test('먼 공의 재관측과 연속된 확인에서도 이동 한도를 지키며 결국 새 지점을 담는다', () => {
  for (const gap of [true, false]) {
    const feed = { growing: true }
    const ball = Object.freeze([74, 51])
    let camera = aim(null, [32, 22], feed)
    if (gap) camera = aim(camera, null, feed)
    for (let i = 0; i < 190; i++) {
      const next = aim(camera, ball, feed)
      assert.ok(movement(next, camera) <= (camera.framing.span * 0.85) / 60 + 1e-8)
      assert.ok(movement(aim(next, ball, feed, 0), next) < 1e-8)
      camera = next
    }
    const [x, y] = camera(...ball)
    assert.ok(x > 12 && x < 330 && y > 12 && y < 210)
  }
})

test('빠른 연속 패스와 먼 전술 지점은 기존 구도와 같다', () => {
  const feed = { growing: true }
  let live, saved
  for (let i = 0; i < 115; i++) {
    const ball = [15 + i * 0.6, 35]
    const route = [
      [15, 35],
      [27, 35]
    ]
    live = aim(live, ball, feed, 1 / 60, route)
    saved = aim(saved, ball, undefined, 1 / 60, route)
    assert.deepEqual(live(...ball), saved(...ball))
    const [x, y] = live(...ball)
    assert.ok(x >= 12 && x <= 330 && y >= 12 && y <= 210)
  }
})

test('리얼 관전에서 새 프레임을 받는 동안만 보정하고 저장 기록·복기·탐색·컷은 즉시 맞춘다', () => {
  for (const mode of ['live', 'batch', 'unverified', 'partial', 'complete', 'replay', 'seek', 'cut', 'reduced', 'paused']) {
    const row = (i) => ({
      t: i / 6,
      state: 'play',
      map: true,
      scene: mode === 'cut' && i >= 6 ? 2 : 1,
      period: 1,
      p: [[7, 'A', 'player', 40, 20, 60, 70, 32, 30]],
      owner: 7,
      b: i >= 6 ? [110, 40, 0.9, 'expert', 80, 52] : []
    })
    const record = {
      complete: mode === 'complete',
      fps: 6,
      settings: { start: 0, end: 4, skip: [] },
      info: { source: 'screen', sampleWidth: 1280, sampleHeight: 720 },
      frames: Array.from({ length: mode === 'partial' ? 8 : 6 }, (_, i) => row(i))
    }
    const canvas = createCanvas(684, 444),
      edits = empty()
    const paint = (t) => {
      let lens
      watchPitch(canvas, record, edits, 'real', {
        t,
        receivedAt: record.frames.at(-1).t,
        verified: mode === 'batch',
        smooth: !['reduced', 'paused'].includes(mode),
        playing: mode !== 'paused',
        reduced: mode === 'reduced',
        replay: mode === 'replay',
        drawTactics(ctx, projection) {
          lens = projection
        }
      })
      return lens
    }
    const before = paint(mode === 'seek' ? 0.6 : 5 / 6)
    if (mode !== 'partial') record.frames.push(row(6), row(7))
    if (mode === 'batch' || mode === 'unverified') record.frames.push(row(8), row(9))
    const copy = structuredClone(record)
    const after = paint(1)
    assert.deepEqual(record, copy)
    if (mode === 'live' || mode === 'batch') assert.ok(movement(before, after) <= before.framing.span * 0.85 / 6 + 1e-8)
    else {
      const [x, y] = after(80, 52)
      assert.ok(x > 12 && x < 330 && y > 12 && y < 210, mode)
    }
  }
})
