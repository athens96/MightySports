import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { foot } from '../tools/sources.mjs'
import { chronicle } from '../web/court-analysis.mjs'
import { courtMiniOptions } from '../web/court-app.mjs'
import { arenaPlay } from '../web/court-arena.mjs'
import { perspective } from '../web/court-camera.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { dist, one } from '../web/court-math.mjs'
import { basketballScale } from '../web/court-poses.mjs'
import { playerTrail, renderCourt, viewAt } from '../web/court-render.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { tennisScale } from '../web/court-tennis-display.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]

// Capture ankle/toe pairs before projection, while actually drawing the player.
// These stretches are clear of jumps, strikes and split steps.
function sample(history, camera, id) {
  const ctx = createCanvas(245, 159).getContext('2d')
  const sport = history.record.sport
  const scale = (sport === 'tennis' ? tennisScale : basketballScale)(camera !== 'real')
  return (tick) => {
    const t = tick / 60
    const options = { camera, playback: true, playing: true, smooth: true, side: 'A' }
    const { view } = courtMiniOptions(history, t, viewAt(history, t, options), options)
    const chart = perspective(sport, 245, 159, view, options)
    const p = one(view.frame, id)
    const path = playerTrail(history.frames, view.index, view.time, p, 1.05, sport)
    const joints = []
    const project = (q, z) => {
      if (z / scale > 0.06 && z / scale < 0.41 && dist(q, p) < 1.5) joints.push({ ...q, z: z / scale })
      return chart.project(q, z)
    }
    const solo = { ...view, frame: { ...view.frame, players: [p] } }
    arenaPlay(ctx, { ...chart, project }, solo, new Map([[id, path]]), history, null, false)
    assert.equal(joints.length, 4, id + ' ' + tick)
    const [left, leftToe, right, rightToe] = joints
    assert.ok(dist(left, right) > 0.17, id + ' ' + tick)
    return { p, feet: [left, right], toes: [leftToe, rightToe] }
  }
}

function alongTrack(prev, now, leg) {
  const dx = now.p.x - prev.p.x,
    dy = now.p.y - prev.p.y
  const a = prev.feet[leg],
    b = now.feet[leg]
  return ((b.x - a.x) * dx + (b.y - a.y) * dy) / (dx * dx + dy * dy)
}

for (const [scene, sport, id, start, end] of [
  ['fastbreak', 'basketball', 'A2', 310, 390],
  ['roll', 'basketball', 'B4', 525, 585],
  ['tennis', 'tennis', 'A1', 374, 401],
  ['doubles', 'tennis', 'A2', 572, 640],
  ['cross', 'tennis', 'P01', 139, 160]
]) {
  test('MS-65 · ' + scene + '에서 디딘 발은 몸을 지지하고 반대 발은 진행 방향으로 회복한다', async () => {
    const recording =
      scene === 'tennis' || scene === 'doubles'
        ? courtDemo('tennis', scene === 'doubles' ? 'doubles' : 'singles')
        : await openScene(sport, scene)
    const history = chronicle(recording)
    for (const camera of ['tilt', 'follow', 'real']) {
      const at = sample(history, camera, id)
      const planted = [],
        raised = []
      const first = at(start)
      let prev = first
      for (let tick = start + 1; tick <= end; tick++) {
        const now = at(tick)
        for (const [i, ankle] of now.feet.entries()) {
          const old = prev.feet[i]
          assert.ok(dist(old, ankle) < 0.3, camera + ' ' + tick)
          const along = alongTrack(prev, now, i)
          if (Math.max(ankle.z, old.z) <= 0.107) {
            planted.push(along)
            assert.ok(now.toes[i].z < 0.1)
          }
          if (Math.min(ankle.z, old.z) > 0.138) raised.push(along)
        }
        prev = now
      }
      assert.ok(planted.length >= (end - start) * 0.85, camera)
      assert.ok(raised.length >= (end - start) * 0.35, camera)
      assert.ok(Math.abs(median(planted)) < 0.7, camera)
      assert.ok(planted.filter((v) => v > 1.25).length < planted.length * 0.1, camera)
      assert.ok(median(raised) > 1.3, camera)
      assert.deepEqual(at(start), first)
    }
  })
}

test('MS-65 · 복식 회복 중 멈춤과 축소 동작은 탐색 뒤에도 같은 프레임을 그린다', () => {
  const history = chronicle(courtDemo('tennis', 'doubles'))
  const before = structuredClone(history.frames)
  const draw = (t, camera, playing, smooth) => {
    const canvas = createCanvas(108, 70)
    const opts = { camera, playing, smooth, playback: true, side: 'A' }
    const setup = courtMiniOptions(history, t, viewAt(history, t, opts), opts)
    renderCourt(canvas, history, t, setup)
    return canvas.toBuffer('image/png')
  }
  for (const mode of ['tilt', 'follow', 'real']) {
    const paused = draw(10.01, mode, false, true)
    const reduced = draw(10.01, mode, true, false)
    draw(3.1, 'follow', true, true)
    draw(0.65, 'real', true, true)
    assert.ok(paused.equals(draw(10.01, mode, false, true)))
    assert.ok(reduced.equals(draw(10.03, mode, true, false)))
  }
  assert.deepEqual(history.frames, before)
})

test('MS-65 · 시선 전환과 수비 회전 중에 지지하는 발이 몸과 함께 휘둘리지 않는다', async () => {
  const singles = chronicle(await openScene('tennis', 'cross'))
  const hoops = chronicle(courtDemo('basketball'))
  for (const camera of ['tilt', 'follow', 'real']) {
    for (const [at, leg, first, last] of [
      [sample(singles, camera, 'P02'), 0, 663, 671],
      [sample(hoops, camera, 'B2'), 1, 232, 238]
    ]) {
      let prev = at(first - 1)
      for (let tick = first; tick <= last; tick++) {
        const now = at(tick)
        const a = prev.feet[leg],
          b = now.feet[leg]
        const along = alongTrack(prev, now, leg)
        const label = [camera, tick, along].join(' ')
        assert.ok(Math.max(a.z, b.z) <= 0.107, label)
        assert.ok(along >= -0.75 && along <= 1.25, label)
        prev = now
      }
    }
  }
})
