import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { sampleMotion } from '../public/motion.mjs'

function scene(kind = 'ball') {
  const ctx = createCanvas(640, 360).getContext('2d')
  return (ms) => {
    ctx.fillStyle = '#2e7450'
    ctx.fillRect(0, 0, 640, 360)
    const x = 80 + ms * 0.18,
      y = 120 + ms * 0.12
    if (kind === 'ball') {
      ctx.fillStyle = 'white'
      ctx.beginPath()
      ctx.arc(x, y, 4, 0, Math.PI * 2)
      ctx.fill()
    } else {
      ctx.fillStyle = '#19328b'
      ctx.fillRect(x - 6, y - 6, 12, 12)
      ctx.fillStyle = '#f4f4ed'
      ctx.fillRect(x - 5, y + 6, 14, 24)
    }
    return ctx
  }
}

const base = { kind: 'ball', x: 80, y: 120, startMs: 0, fps: 30, seconds: 0.4, durationMs: 1000 }

test('a small uniform disappears into the grass without producing a made-up trajectory', async () => {
  const ctx = createCanvas(640, 360).getContext('2d')
  const frameAt = (ms) => {
    ctx.fillStyle = '#2e7450'
    ctx.fillRect(0, 0, 640, 360)
    if (ms < 100) {
      ctx.fillStyle = '#102214'
      ctx.fillRect(76 + ms * 0.18, 116 + ms * 0.12, 8, 8)
    }
    return ctx
  }
  const result = await sampleMotion({ ...base, kind: 'player', frameAt })
  assert.equal(result.points.length, 3)
  assert.match(result.stopReason, /구분 불가/)
})

test('follows an actual bright ball and a player patch and measures image coordinates', async () => {
  for (const kind of ['ball', 'player']) {
    const result = await sampleMotion({ ...base, kind, frameAt: scene(kind) })
    assert.equal(result.points.length, 13)
    for (const p of result.points) {
      assert(Math.abs(p.x - (80 + p.ms * 0.18)) < 3)
      assert(Math.abs(p.y - (120 + p.ms * 0.12)) < 3)
    }
  }
})

test('ads, loss of contrast, a scene cut and end of video stop a run without extrapolation', async () => {
  const frame = scene()
  const ad = await sampleMotion({ ...base, frameAt: frame, blocked: (_ctx, ms) => (ms >= 100 ? '광고' : null) })
  assert.deepEqual(
    ad.points.map((p) => p.ms),
    [0, 33, 67]
  )
  assert.equal(ad.stopReason, '광고')
  const cut = await sampleMotion({
    ...base,
    frameAt: (ms) => (ms >= 100 ? createCanvas(640, 360).getContext('2d') : frame(ms))
  })
  assert.equal(cut.points.length, 3)
  const end = await sampleMotion({ ...base, frameAt: frame, durationMs: 70 })
  assert.equal(end.points.length, 3)
  await assert.rejects(() => sampleMotion({ ...base, frameAt: frame, blocked: () => '광고' }), /광고/)
  await assert.rejects(() => sampleMotion({ ...base, frameAt: frame, x: 252 }), /공/)
  await assert.rejects(() => sampleMotion({ ...base, frameAt: frame, kind: 'player', x: 252 }), /선수/)
})
