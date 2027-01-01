import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { empty, sample } from '../web/match.mjs'
import { drawPitch, watchPitch } from '../web/pitch.mjs'

const row = (id, x, y, role = 'player') => [id, 'H', role, 10 * id, 0, 10 * id + 8, 26, x, y]
function record(...extra) {
  return {
    fps: 10,
    info: { sampleWidth: 854, sampleHeight: 480 },
    settings: { start: 0, end: 2, skip: [] },
    frames: Array.from({ length: 20 }, (_, i) => ({
      t: i / 10, scene: 1, map: true, state: 'play', owner: null, b: [],
      p: [row(1, 90, 32), ...structuredClone(extra)]
    }))
  }
}

function ids(r, opts = {}, ed = empty(), t = 1) {
  return drawPitch(createCanvas(600, 390), r, ed, t, sample(r, ed, t), {
    viewport: { width: 600, height: 390, ratio: 1 }, tilt: true, ...opts
  }).map(p => p.idx).sort((a, b) => a - b)
}

test('장외 고립 인물만 제외하고 선택, 관측, 골문과 부심, 스로인을 보존한다', () => {
  const r = record(row(2, 108, 39.5), row(3, 94, -3), row(4, 108, -1, 'ref'),
    row(5, 107, 34), row(6, 40, -2, 'ref'), row(7, -2, 28, 'keeper'),
    row(8, 52, 70), row(9, 106.5, 21), row(10, 25, -2))
  for (const f of r.frames) {
    f.b = [300, 20, 0.8, 'expert', 52, 68]
    f.owner = 10
  }
  const before = structuredClone(r)
  for (const smooth of [true, false]) {
    assert.deepEqual(ids(r, { smooth }), [1, 5, 6, 7, 8, 9, 10])
    assert.ok(ids(r, { smooth, selected: 2 }).includes(2))
    assert.ok(ids(r, { smooth, pointed: 3 }).includes(3))
    assert.ok(ids(r, { smooth, tilt: false }).includes(3))
  }
  assert.deepEqual(r, before)
})

test('일시 이탈 전후의 같은 이동만 인정하고 컷, 제외 구간과 번호 재사용을 넘지 않는다', () => {
  for (const i of [7, 13]) {
    const r = record(row(2, 40, -2))
    const f = r.frames[i]
    f.p[1][8] = 0
    assert.deepEqual(ids(r, { smooth: true }), [1, 2])
    const ed = empty()
    ed.skip = i < 10 ? [[0.75, 0.77]] : [[1.24, 1.26]]
    assert.deepEqual(ids(r, {}, ed), [1])
    f.scene++
    assert.deepEqual(ids(r), [1])
    f.scene--
    f.p[1][7] = 80
    assert.deepEqual(ids(r), [1])
  }
})

test('공이 보이지 않아도 터치라인을 따라 뛰는 선수와 장외 정지 인물을 구분한다', () => {
  const r = record(row(2, 40, -2), row(3, 60, -2))
  for (const f of r.frames) f.p[1][7] += 5 * f.t
  assert.deepEqual(ids(r, { smooth: true }), [1, 2])
})

test('관전 3D와 리얼 3D에서 장외 오검출 유무가 화면과 카메라에 영향을 주지 않는다', () => {
  function render(r, mode, smooth) {
    const canvas = createCanvas(684, 444)
    const ed = empty()
    const images = []
    for (const t of [0.8, 0.9, 1, 0.5]) {
      assert.ok(watchPitch(canvas, r, ed, mode, { t, smooth, cue: { scene: 1 } }))
      images.push(Buffer.from(canvas.data()))
    }
    return images
  }
  for (const mode of ['tilt', 'real']) for (const smooth of [true, false]) {
    const clean = render(record(), mode, smooth)
    const noisy = render(record(row(2, 108, 39.5), row(3, 92, -3)), mode, smooth)
    assert.ok(clean.every((image, i) => image.equals(noisy[i])), mode + ' smooth=' + smooth)
  }
})
