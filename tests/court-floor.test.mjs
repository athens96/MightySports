import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { arenaFloor } from '../web/court-arena.mjs'
import { perspective } from '../web/court-camera.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { viewAt } from '../web/court-render.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playing: true, playback: true, smooth: true }
const history = {
  basketball: chronicle(courtDemo('basketball')),
  tennis: chronicle(courtDemo('tennis'))
}

function board(sport, camera, t, width, extra = {}) {
  const view = viewAt(history[sport], t, moving)
  return perspective(sport, width, Math.round((width * 444) / 684), view, { ...moving, camera, ...extra })
}

function pixels(canvas, b) {
  if (canvas.width !== b.width) canvas.width = b.width
  if (canvas.height !== b.height) canvas.height = b.height
  const ctx = canvas.getContext('2d')
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  arenaFloor(canvas, b, ctx)
  assert.equal(ctx.lineCap, 'round')
  return Buffer.from(ctx.getImageData(0, 0, b.width, b.height).data)
}

test('관전 배경은 정지 시 재사용하고 이동·배율·종목 변경 및 반복 재생 시 현재 투영과 일치한다', () => {
  const cached = createCanvas(1, 1)
  let created = 0
  cached.ownerDocument = {
    createElement() {
      created++
      return createCanvas(1, 1)
    }
  }
  const start = board('basketball', 'follow', 1.65, 228)
  const first = pixels(cached, start)
  assert.ok(pixels(cached, { ...start, project: () => assert.fail('정지 화면 재투영') }).equals(first))
  const shifted = board('basketball', 'follow', 1.65, 228, { bearing: -11.99 })
  assert.ok(!pixels(cached, shifted).equals(first))
  for (const b of [
    shifted,
    board('basketball', 'follow', 4.6, 228),
    board('basketball', 'real', 6.4, 228),
    board('tennis', 'real', 0.65, 228),
    board('tennis', 'follow', 1.91, 108),
    board('tennis', 'tilt', 1.91, 684, { smooth: false }),
    board('basketball', 'real', 1.65, 684, { smooth: false }),
    start
  ]) {
    assert.ok(pixels(cached, b).equals(pixels(createCanvas(1, 1), b)), b.sport + ' ' + b.mode)
  }
  assert.ok(pixels(cached, start).equals(first))
  assert.equal(created, 1)
})

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · 관전 코트 외곽선과 내부 선은 회전 및 축소 후에도 미터 좌표와 일치한다', () => {
    for (const width of [108, 228, 684]) {
      for (const bearing of [-147, -12, 0, 90]) {
        const b = board(sport, 'tilt', 1.65, width, { bearing })
        const data = pixels(createCanvas(1, 1), b)
        const lines =
          sport === 'tennis'
            ? [
                [5.485, 3],
                [b.w - 5.485, 7],
                [8, b.h / 2]
              ]
            : [
                [5.8, 6],
                [b.w - 5.8, 9],
                [b.w / 2, 3]
              ]
        for (const [x, y] of [[0, 0], [b.w, 0], [0, b.h], [b.w, b.h], ...lines]) {
          const p = b.project({ x, y })
          let white = 0
          for (let j = Math.floor(p.y) - 1; j <= Math.floor(p.y) + 1; j++) {
            for (let i = Math.floor(p.x) - 1; i <= Math.floor(p.x) + 1; i++) {
              const offset = (j * width + i) * 4
              white = Math.max(white, Math.min(data[offset], data[offset + 1], data[offset + 2]))
            }
          }
          assert.ok(white > 140, JSON.stringify({ width, bearing, x, y, white }))
        }
      }
    }
  })
}

test('108px 테니스 추적 화면에서 축소 후에도 양쪽 단식 라인이 이어진다', () => {
  const source = createCanvas(684, 444)
  const ctx = createCanvas(108, 70).getContext('2d')
  const stride = 108 * 4
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  for (const t of [0.65, 1.27, 1.91, 2.08]) {
    const b = board('tennis', 'follow', t, source.width)
    arenaFloor(source, b, source.getContext('2d'))
    ctx.drawImage(source, 0, 0, 108, 70)
    const data = ctx.getImageData(0, 0, 108, 70).data
    for (const y of [1.37, b.h - 1.37]) {
      let visible = 0,
        samples = 0
      for (let x = 0.5; x < b.w - 0.5; x += 0.2) {
        if (Math.abs(x - b.w / 2) < 0.6) continue
        const p = b.project({ x, y })
        const i = Math.floor((p.x * 108) / b.width)
        const j = Math.floor((p.y * 70) / b.height)
        if (i < 1 || i >= 107 || j < 1 || j >= 69) continue
        const offset = (j * 108 + i) * 4
        // The blue playing surface stays below 60 red. Look for white paint
        // within one pixel of the projected centre of each sloping line.
        if (Math.max(data[offset - stride], data[offset], data[offset + stride]) >= 85) visible++
        samples++
      }
      assert.ok(visible > samples * 0.8, JSON.stringify({ t, y, visible, samples }))
    }
  }
})
