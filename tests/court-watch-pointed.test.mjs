import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { pointColor, tacticInk } from '../web/watch-map.mjs'
import { observedTactic } from '../web/watch-plays.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const moving = { playback: true, playing: true, smooth: true, trails: true }
const paper = (width) => createCanvas(width, Math.round((width * 444) / 684))
const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data

function pink(canvas, width, at) {
  const small = paper(width)
  const ctx = small.getContext('2d')
  ctx.imageSmoothingQuality = 'medium'
  ctx.drawImage(canvas, 0, 0, width, small.height)
  const data = pixels(small)
  let count = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2]
    if (r < 201 || g >= 134 || b < 128 || b < g + 39) continue
    const x = (i / 4) % width,
      y = Math.floor(i / 4 / width)
    if (at)
      assert.ok(
        Math.hypot(x - (at.x * width) / canvas.width, y - (at.y * small.height) / canvas.height) < width * 0.13
      )
    count++
  }
  return count
}

test('MS-66 · 밀집한 선수와 공은 고리에 가려지지 않고 세 시점 모두 발밑에만 분홍색이 남는다', async () => {
  for (const [scene, t, id] of [
    ['roll', 7.5, 'B3'],
    ['closeout', 3.8, 'A2'],
    ['doubles', 10.8, 'A1']
  ]) {
    const history = chronicle(
      scene === 'doubles' ? courtDemo('tennis', scene) : await openScene('basketball', scene)
    )
    const drawTactics = tacticInk(observedTactic(courtWatch(history, t, '')), 1, undefined, true)
    assert.ok(drawTactics)
    for (const camera of ['tilt', 'follow', 'real']) {
      const opts = courtMiniOptions(history, t, viewAt(history, t, moving), { ...moving, camera })
      for (const width of [108, 245, 684]) {
        const canvas = paper(width)
        const ctx = canvas.getContext('2d')
        const note = [scene, camera, width].join(' ')
        // Pixels identical over black and white floors are opaque foreground,
        // including faces, shoes, rackets, labels and the ball.
        const foreground = (color) => {
          renderCourt(canvas, history, t, {
            ...opts,
            drawTactics(c) {
              c.fillStyle = color
              c.fillRect(0, 0, width, canvas.height)
            }
          })
          return pixels(canvas)
        }
        const black = foreground('#000'),
          white = foreground('#fff')
        let rings = 0
        const stroke = ctx.stroke.bind(ctx)
        ctx.stroke = (...args) => {
          if (ctx.strokeStyle === pointColor) rings++
          stroke(...args)
        }
        const { chart, frame } = renderCourt(canvas, history, t, {
          ...opts,
          pointed: { id },
          drawTactics(...args) {
            assert.equal(rings, 0, note)
            drawTactics(...args)
          }
        })
        assert.equal(rings, 1, note)
        const at = chart.place(frame.players.find((p) => p.id === id))
        for (const size of width === 684 ? [684, 245, 108] : [width]) assert.ok(pink(canvas, size, at) > 0, note)
        const marked = pixels(canvas)
        let covered = 0
        for (let i = 0; i < marked.length; i += 4) {
          if (black[i] !== white[i] || black[i + 1] !== white[i + 1] || black[i + 2] !== white[i + 2]) continue
          for (let j = i; j < i + 3; j++) if (Math.abs(marked[j] - black[j]) > 2) covered++
        }
        assert.equal(covered, 0, note)
        if (width === 684) {
          renderCourt(canvas, history, t, { ...opts, pointed: { id } })
          assert.ok(
            pixels(canvas).some((value, i) => Math.abs(value - marked[i]) > 32),
            note
          )
        }
      }
    }
  }
})

test('MS-66 · 같은 시각에 정지·재생과 동작 줄이기에서도 지목한 선수만 표시한다', async () => {
  const history = chronicle(await openScene('basketball', 'roll'))
  const t = 7.5
  const visual = viewAt(history, t, moving)
  const canvas = paper(245)
  function show(opts, id) {
    const { chart, frame } = renderCourt(canvas, history, t, { ...opts, pointed: id && { id } })
    if (id) assert.ok(pink(canvas, 245, chart.place(frame.players.find((p) => p.id === id))) > 0)
    else assert.equal(pink(canvas, 245), 0)
    return pixels(canvas)
  }
  for (const smooth of [true, false]) {
    for (const playing of [true, false]) {
      const opts = courtMiniOptions(history, t, visual, { ...moving, camera: 'follow', smooth, playing })
      const first = show(opts, 'B3')
      show(opts, 'B5')
      show(opts)
      assert.deepEqual(show(opts, 'B3'), first)
    }
  }
})

test('MS-66 · 복기와 분석, 불확실한 위치와 미래 표본에는 지면 표시가 없다', async () => {
  const history = chronicle(await openScene('basketball', 'closeout'))
  const t = 3.8
  const view = viewAt(history, t, moving)
  const canvas = paper(245)
  canvas.ownerDocument = { createElement: () => paper(245) }
  const opts = { ...moving, camera: 'real', view }
  function absent(change) {
    renderCourt(canvas, history, t, { ...opts, ...change })
    const plain = pixels(canvas)
    renderCourt(canvas, history, t, { ...opts, ...change, pointed: { id: 'A2' } })
    assert.deepEqual(pixels(canvas), plain)
  }
  absent({ replay: true })
  absent({ compare: false })
  absent({ playback: false })
  absent({ camera: 'flat' })
  absent({ view: { ...view, time: t - 0.01 } })
  const frame = view.frame
  for (const change of [
    { id: 'missing' },
    { estimated: true },
    { outside: true },
    { unstable: true },
    { corrected: true },
    { occluded: true },
    { obscured: true },
    { x: NaN },
    { x: -50 }
  ]) {
    const players = frame.players.map((p) => (p.id === 'A2' ? { ...p, ...change } : p))
    absent({ view: { ...view, frame: { ...frame, players } } })
  }
})
