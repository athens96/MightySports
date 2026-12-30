import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { foot } from '../tools/sources.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { chart, mapClick, nearestDot, renderCourt, viewAt } from '../web/court-render.mjs'
import { record, frame, person, ball } from './court-helpers.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
function board(w = 960, h = 540) {
  const node = createCanvas(w, h)
  node.ownerDocument = { createElement: () => createCanvas(1, 1) }
  return node
}
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`)
const inside = (c, p) => p.x >= 0 && p.x < c.width && p.y >= 0 && p.y < c.height

for (const sport of ['basketball', 'tennis']) {
  test(sport + ' · 3D maps the full playable area, height, player picks and floor corrections under orbit', () => {
    const node = board(),
      history = chronicle(courtDemo(sport))
    const raw = JSON.stringify(history.record)
    for (const bearing of [0, -65, 90, 178]) {
      const { chart: c, frame: at } = renderCourt(node, history, 4.1, { camera: 'tilt', bearing })
      assert.equal(c.mode, 'tilt')
      const p = { x: c.w * 0.5, y: c.h * 0.5 }
      assert.ok(c.project(p, 2).y < c.place(p).y - 12)
      for (const x of [0, c.w * 0.3, c.w])
        for (const y of [0, c.h * 0.8, c.h]) {
          const uv = c.place({ x, y })
          assert.ok(inside(c, uv))
          const xy = mapClick(c, uv)
          approx(xy.x, x)
          approx(xy.y, y)
        }
      const q = at.players[0]
      assert.equal(nearestDot(c, c.project(q, 1.32), [q])?.id, q.id)
      assert.equal(nearestDot(c, c.place(q), [{ ...q, estimated: true }]), null)
    }
    const flat = renderCourt(node, history, 4.1, { camera: 'flat' })
    assert.deepEqual(flat.chart.place({ x: 2, y: 3 }), chart(sport, node.width, node.height).place({ x: 2, y: 3 }))
    assert.equal(JSON.stringify(history.record), raw)
  })
  test(
    sport +
      ' · close camera follows the chosen player before the ball, does not alter the evidence or inherit a pan across a cut',
    () => {
      const left = person('A1', 2, 5),
        right = person('B1', 22, 5)
      const h = chronicle(
        record(
          [
            frame(0, [left, right], null, ball(22, 5)),
            frame(0.1, [left, right], null, ball(2, 5)),
            frame(0.2, [left, right], null, ball(2, 5), { scene: 2 })
          ],
          sport
        )
      )
      const node = board()
      const show = (t, extra = {}) => renderCourt(node, h, t, { camera: 'follow', ...extra })
      const a = show(0, { focus: 'A1' }),
        b = show(0)
      assert.equal(a.chart.mode, 'follow')
      const centre = (c) => mapClick(c, { x: c.width / 2, y: c.height / 2 })
      assert.ok(centre(a.chart).x < 7)
      assert.ok(centre(b.chart).x > 17)
      assert.ok(inside(a.chart, a.chart.place(left)))
      assert.ok(inside(b.chart, b.chart.place(right)))
      assert.ok(a.chart.scale > 1.35 * renderCourt(node, h, 0, { camera: 'tilt' }).chart.scale)
      const mid = show(0.1, { playing: true, priorCamera: b.chart })
      assert.ok(centre(mid.chart).x > centre(a.chart).x + 2)
      assert.ok(centre(mid.chart).x < centre(b.chart).x)
      const cut = show(0.2, { playing: true, priorCamera: mid.chart })
      assert.deepEqual(centre(cut.chart), centre(show(0.2).chart))
      assert.deepEqual(a.frame, viewAt(h, 0).frame)
      assert.deepEqual(a.frame, b.frame)
    }
  )
  test(
    sport + ' · one video clock drives 2D, 3D and close, including interpolated ball flight and camera gaps',
    () => {
      const id = sport === 'basketball' ? 'teamtrack' : 'davis'
      const d = JSON.parse(readFileSync(new URL('../web/court-' + id + '.json', import.meta.url)))
      const h = chronicle(d),
        node = board(786, 442)
      const moving = { playing: true, playback: true, smooth: true, guide: true, heat: true }
      const t = h.frames.find((r) => viewAt(h, r.t, moving)?.frame.ball?.aerial)?.t
      assert.ok(t >= 0)
      const ref = viewAt(h, t, moving)
      const renders = []
      for (const camera of ['flat', 'tilt', 'follow']) {
        const s = renderCourt(node, h, t, { camera, ...moving })
        assert.deepEqual(s.frame, ref.frame)
        assert.equal(s.index, ref.index)
        assert.equal(s.time, t)
        assert.ok(inside(s.chart, s.chart.place(s.frame.ball)))
        renders.push(node.toBuffer('image/png'))
      }
      assert.ok(!renders[0].equals(renders[1]))
      assert.ok(!renders[2].equals(renders[1]))
      const off = renderCourt(node, chronicle(record([frame(0, [], null, null, { status: 'off' })], sport)), 0, {
        camera: 'follow'
      })
      assert.equal(off.frame.status, 'off')
      assert.equal(off.frame.players.length, 0)
    }
  )
}

test('a plan is visible on the same coordinates in all cameras without moving any player or editing the record', () => {
  const history = chronicle(courtDemo('basketball'))
  const out = board()
  const d = JSON.stringify(history.record)
  for (const camera of ['flat', 'tilt', 'follow']) {
    const settings = { camera, focus: 'A1' }
    const before = renderCourt(out, history, 3, settings)
    const first = out.toBuffer('image/png')
    const actor = before.frame.players.find((p) => p.id === 'A1')
    const design = { radius: 1.25, targets: [{ id: 'A1', x: actor.x - 3, y: actor.y - 0.5 }] }
    const after = renderCourt(out, history, 3, { ...settings, design })
    assert.ok(!first.equals(out.toBuffer('image/png')))
    assert.deepEqual(after.frame, before.frame)
    assert.equal(JSON.stringify(history.record), d)
  }
})

test('follow holds briefly through lost detections and opens the view when a distant ball reappears', async () => {
  const { perspective } = await import('../web/court-camera.mjs')
  const athletes = [person('A1', 7, 6), person('B1', 12, 10)]
  const see = (time, p, last, scene = 0) =>
    perspective(
      'basketball',
      1450,
      815,
      {
        time,
        frame: frame(time, athletes, null, p, { scene })
      },
      { camera: 'follow', playing: true, smooth: true, priorCamera: last }
    )
  const tracked = see(0, ball(23, 5))
  const missing = see(0.09, null, tracked)
  assert.deepEqual(missing.at, tracked.at, 'a missed sample should not redirect the camera')
  const reacquired = see(0.12, ball(2, 2), missing)
  assert.ok(inside(reacquired, reacquired.project({ x: 2, y: 2 }, 1.5)))
  assert.ok(Math.hypot(reacquired.at.x - tracked.at.x, reacquired.at.y - tracked.at.y) < 0.7)
  let b = reacquired
  for (let i = 1; i <= 180; i++) b = see(0.12 + i / 60, ball(2, 2), b)
  assert.ok(b.scale > tracked.scale * 0.96)
  assert.ok(b.at.x < 4.1)
  assert.deepEqual(see(3.17, ball(21, 8), b, 1).at, see(3.17, ball(21, 8), null, 1).at)
})

for (const id of ['teamtrack', 'overview', 'davis'])
  test(id + ' · close playback retains each projectable ball without sudden pans through gaps', async () => {
    const { perspective } = await import('../web/court-camera.mjs')
    const { located } = await import('../web/court-math.mjs')
    const data = JSON.parse(readFileSync(new URL('../web/court-' + id + '.json', import.meta.url)))
    const h = chronicle(data),
      rate = 30
    const opts = { camera: 'follow', playing: true, smooth: true, playback: true }
    let priorCamera,
      ballCount = 0,
      missing = 0,
      speed = 0
    for (let i = 0; i / rate < data.duration; i++) {
      const v = viewAt(h, i / rate, opts)
      const b = perspective(data.sport, 1050, 591, v, { ...opts, priorCamera })
      const p = v.frame.ball
      if (located(p)) {
        ballCount++
        if (!inside(b, b.project(p, p.z || 0))) missing++
      }
      if (priorCamera?.play && b.play && b.scene === priorCamera.scene) {
        speed = Math.max(speed, Math.hypot(b.at.x - priorCamera.at.x, b.at.y - priorCamera.at.y) * rate)
      }
      priorCamera = b
    }
    assert.ok(ballCount > 300)
    assert.equal(missing, 0, 'projected ball left the frame')
    assert.ok(speed <= (data.sport === 'basketball' ? 18.1 : 36.1), 'pan velocity ' + speed)
  })
