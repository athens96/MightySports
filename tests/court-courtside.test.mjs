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
const source = createCanvas(684, 444)
source.ownerDocument = { createElement: () => createCanvas(1, 1) }
const ctx = source.getContext('2d')
const small = createCanvas(108, 70).getContext('2d')
small.imageSmoothingQuality = 'high'

for (const sport of ['tennis', 'basketball']) {
  const tennis = sport === 'tennis'
  const history = chronicle(courtDemo(sport))
  function floor(t, camera, extra = {}) {
    const opts = { camera, playing: true, playback: true, smooth: true, ...extra }
    const b = perspective(sport, source.width, source.height, viewAt(history, t, opts), opts)
    arenaFloor(source, b, ctx)
    return b
  }

  test(sport + ' · 108px에서 중앙 설비와 양쪽 벤치가 이동 후에도 실제 투영 위치에 보인다', () => {
    // Sample the awning or tabletop and both seats, allowing for camera cropping.
    const points = tennis
      ? [
          [0, -3.8, 2.8],
          [-3.9, -3.8, 0.5],
          [3.9, -3.8, 0.5]
        ]
      : [
          [1, -1.8, 0.98],
          [-8, -2.14, 0.45],
          [8, -2.14, 0.45]
        ]
    for (const camera of ['tilt', 'follow', 'real']) {
      for (const t of [1.65, 4.6]) {
        const b = floor(t, camera)
        small.drawImage(source, 0, 0, 108, 70)
        let seen = 0
        for (const [u, y, z] of points) {
          const p = b.project({ x: b.w / 2 + u, y }, z)
          const i = Math.floor((p.x * 108) / b.width)
          const j = Math.floor((p.y * 70) / b.height)
          if (i < 1 || i >= 107 || j < 1 || j >= 69) continue
          const [r, g, blue] = ctx.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data
          assert.ok(r > 100 && r < 200 && (tennis ? g > blue : blue > g), JSON.stringify({ camera, t, u }))
          const data = small.getImageData(i - 1, j - 1, 3, 3).data
          assert.ok(data.some((v, k) => k % 4 === 0 && v > 100 && v < 200))
          seen++
        }
        assert.ok(seen >= (camera === 'follow' ? 1 : 3))
      }
    }
  })

  test(sport + ' · 회전과 동작 축소 시 코트 옆 이동 공간에 소품과 그림자가 들어오지 않는다', () => {
    for (const bearing of [-180, -104, -95, -90, -12, 0, 90, 95, 104, 180]) {
      const b = floor(1.65, 'tilt', { bearing, smooth: false, altitude: 25 })
      const pixels = new Uint32Array(ctx.getImageData(0, 0, b.width, b.height).data.buffer)
      const pixel = (x, y) => {
        const p = b.project({ x, y })
        return pixels[Math.floor(p.y) * b.width + Math.floor(p.x)]
      }
      const y = tennis ? -2 : -0.95
      const base = pixel(2, y)
      for (let x = 1; x < b.w - 1; x += 0.25) assert.equal(pixel(x, y), base, JSON.stringify({ bearing, x, y }))
    }
  })
}
