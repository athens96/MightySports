import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { playerRig, playerLabel, ballMarker } from '../web/stadium.mjs'
import { drawPitch, interpolate } from '../web/pitch.mjs'
import { empty } from '../web/match.mjs'

const run = { vx: 6, vy: 0, speed: 6, moving: 1, phase: 0, stride: 0.53, pose: [] }
const still = { ...run, vx: 0, speed: 0, moving: 0, stride: 0 }
function render(body, { unit = 48, role = 'player', color = '#e61936', pose = true } = {}) {
  const canvas = createCanvas(180, 160),
    c = canvas.getContext('2d')
  const project = (x, y, z = 0) => [90 + (x - 40) * unit, 125 + (0.6 * (y - 32) - 0.8 * z) * unit, unit]
  const p = [7, 'A', role, 0, 0, 40, 100, 40, 32]
  const rig = playerRig(c, project, p, null, color, null, body, pose)
  assert.deepEqual(rig.base, project(40, 32))
  const pixels = (x = 0, y = 0, w = 180, h = 160) => Buffer.from(c.getImageData(x, y, w, h).data)
  return { rig, c, pixels }
}

test('정지와 탐색은 재생 순서와 무관하고 달리기의 상체와 지지발은 반 주기마다 교대한다', () => {
  const a = render(run)
  const b = render({ ...run, phase: Math.PI })
  assert.ok(Math.abs(a.rig.mid[1] - b.rig.mid[1]) > 1)
  assert.ok(!a.pixels(40, 98, 100, 45).equals(b.pixels(40, 98, 100, 45)))
  assert.ok(!a.pixels(40, 58, 100, 37).equals(b.pixels(40, 58, 100, 37)))
  assert.ok(render({ ...run, phase: Math.PI / 2 }).rig.mid[1] < a.rig.mid[1])
  assert.ok(render({ ...run, vx: -6 }).rig.mid[0] < 90 && a.rig.mid[0] > 90)
  assert.ok(render({ ...run, vx: 0, vy: 6 }).rig.mid[1] > render({ ...run, vx: 0, vy: -6 }).rig.mid[1])
  assert.ok(a.pixels().equals(render(run).pixels()))
  assert.ok(
    render(still)
      .pixels()
      .equals(render({ ...still, phase: 1.45 }).pixels())
  )
})

test('확인된 손목 위치만 반영하며 자세를 끄면 달리기 기본 동작으로 돌아온다', () => {
  const body = { ...run, pose: [] }
  body.pose[4] = [-0.82, 1.83, 1]
  const original = render(run).pixels()
  assert.ok(!render(body).pixels().equals(original))
  assert.ok(render(body, { pose: false }).pixels().equals(original))
  body.pose[4][2] = 0
  assert.ok(render(body).pixels().equals(original))
})

function count(buffer, matches) {
  let n = 0
  for (let i = 0; i < buffer.length; i += 4)
    if (buffer[i + 3] > 150 && matches(buffer[i], buffer[i + 1], buffer[i + 2])) n++
  return n
}

test('작은 화면에서도 두 팀 유니폼과 골키퍼 장갑, 심판 띠가 보인다', () => {
  const small = (role, color) => render(still, { unit: 3, role, color }).pixels(81, 109, 18, 16)
  const red = small('player'),
    blue = small('player', '#153fec')
  assert.ok(count(red, (r, g, b) => r > b * 2 && g < 90) > 5)
  assert.ok(count(blue, (r, g, b) => b > r * 2 && b > 150) > 5)
  const white = (r, g, b) => r > 210 && g > 210 && b > 165
  assert.ok(count(small('keeper'), white) > count(red, white))
  const yellow = (r, g, b) => r > 170 && g > 150 && b < 140
  assert.ok(count(small('ref', '#283034'), yellow) > count(red, yellow))
})

test('라벨은 머리와 이웃 선수를 피해 배치되고 추정 공 표시는 관측 공과 구분된다', () => {
  const { rig, c, pixels } = render(still, { unit: 30 })
  const [cx, cy] = rig.mid
  const occupied = [
    { x: cx - 20, y: rig.top - 18, w: 40, h: 14 },
    { x: cx - rig.radius, y: rig.top, w: 2 * rig.radius, h: 125 - rig.top }
  ]
  playerLabel(c, 180, 160, { cx, cy, top: rig.top, text: 'T7', idx: 7, color: '#e61936' }, occupied)
  assert.equal(occupied.length, 3)
  const label = occupied.at(-1)
  assert.ok(label.y + label.h < occupied[0].y)
  const ball = (estimated) => {
    c.clearRect(0, 0, 180, 160)
    ballMarker(c, rig.base, 30, estimated)
    assert.deepEqual(c.getLineDash(), [])
    return pixels(80, 115, 20, 20)
  }
  assert.ok(!ball(true).equals(ball(false)))
})

test('실제 장면의 관전·근접·대형 화면에서 지목은 선수 좌표를 바꾸지 않고 정지 화면은 재현된다', () => {
  for (const [name, t] of [
    ['demo', 18.2],
    ['kick', 2.5]
  ]) {
    const record = JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url)))
    const ed = empty(),
      frame = interpolate(record, ed, t)
    for (const [width, height, follow] of [
      [342, 222, false],
      [342, 222, true],
      [1160, 625, true]
    ]) {
      const draw = (pointed) => {
        const c = createCanvas(1, 1)
        const targets = drawPitch(c, record, ed, t, frame, {
          tilt: true,
          follow,
          smooth: true,
          animate: false,
          ball: true,
          pointed,
          viewport: { width, height, ratio: 1 }
        })
        return { targets, pixels: c.data() }
      }
      const a = draw()
      assert.ok(a.targets.length >= 2)
      const target = a.targets.find((q) => q.x > 16 && q.x < width - 16 && q.y > 16 && q.y < height - 40)
      assert.ok(target)
      const b = draw(target.idx)
      assert.deepEqual(b.targets, a.targets)
      assert.ok(!a.pixels.equals(b.pixels))
      assert.ok(draw().pixels.equals(a.pixels))
    }
  }
})
