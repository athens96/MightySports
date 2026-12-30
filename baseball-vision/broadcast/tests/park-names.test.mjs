import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import {
  actorNames,
  namesForRecording,
  parkForRecording,
  parkReading,
  parkTimeline,
  roleNames
} from '../public/park-names.mjs'
import { camera, paintPlay, paintOccupancy } from '../public/park-renderer.mjs'
import { bases, replayScene } from '../public/park-scene.mjs'
import { estimateData, lineup, board } from './game-fixture.mjs'

test('the displayed name must be in the active caption and match just one roster entry and one tracked role', () => {
  const d = estimateData()
  const at = namesForRecording(d)
  const labels = { pitcher: '투수 김도윤 #17', batter: '4번 한이준 #00' }
  assert.equal(at(400), undefined)
  assert.deepEqual(at(2000), labels)
  assert.equal(at(6500).batter, '5번 박건우 #7')
  assert.equal(at(10500), undefined)
  assert.equal(roleNames(lineup, { side: 'home', slot: 4 }), undefined)
  assert.equal(roleNames(lineup, { batter: '한이준', slot: 4 }), undefined)
  assert.equal(
    roleNames([...lineup, { ...lineup.find((p) => p.name === '한이준'), no: '21' }], board.graphics).batter,
    undefined
  )
  assert.equal(roleNames(lineup, { ...board.graphics, batterNo: '98' }).batter, undefined)
  const scene = replayScene(d.analysis.vision.events, 2000)
  assert.deepEqual(actorNames(scene, at), labels)
  scene.people.push({ role: 'batter' })
  assert.deepEqual(actorNames(scene, at), { pitcher: labels.pitcher })
  scene.people = [{ role: 'moving', fromBatter: true }, { role: 'catcher' }]
  assert.equal(actorNames(scene, at), undefined)
})
test('the same base and count labels are available in the park without a roster, and clear on a stop', () => {
  const d = estimateData()
  d.analysis.lineup = []
  const visible = parkForRecording(d)
  assert.equal(visible(499), undefined)
  assert.equal(visible(500).bases, 0)
  assert.equal(visible(2000).names, undefined)
  assert.match(visible(2000).text, /9회말.*2–2.*B1 S2 O0.*주자 없음/)
  assert.equal(visible(10500), undefined)
  assert.match(parkReading([], { score: [1, 0] }).text, /주자 미확인/)
  assert.match(parkReading([], { score: [1, 0], bases: 7 }).text, /만루/)
  assert.match(parkReading([], { score: [1, 0], bases: 5 }).text, /1·3루 주자/)
  const rows = parkTimeline(d)(475, 11000)
  for (let at = 475; at <= 11000; at++) {
    const last = rows.findLast(([t]) => t <= at - 475)
    const current = visible(at)
    assert.equal(last[1], current?.text ?? '', String(at))
    assert.equal(last[2], current?.bases ?? null)
  }
  assert.equal(parkTimeline(d)(0, 499), undefined)
})

test('a lamp projects to its own bag across yaw, never to home plate or to player data', () => {
  const canvas = createCanvas(440, 300)
  const ctx = canvas.getContext('2d')
  const lit = (u, v) => {
    const data = ctx.getImageData(Math.round(u) - 4, Math.round(v) - 4, 9, 9).data
    return data.some((value, i) => i % 4 === 3 && value > 0)
  }
  for (const yaw of [-45, 0, 45])
    for (const mask of [0, 1, 2, 4, 5, 7, null]) {
      ctx.clearRect(0, 0, 440, 300)
      const pr = camera({ yaw })
      paintOccupancy(ctx, pr, mask)
      for (const [i, [x, z]] of bases.entries())
        assert.equal(lit(...pr(x, 0.42, z)), i > 0 && !!(mask & (1 << (i - 1))))
    }
})

test('a centre-field zoom still labels hitters on either side without hiding the tracked ball', () => {
  const ctx = createCanvas(440, 300).getContext('2d')
  const project = camera({ pitch: true })
  const tags = []
  ctx.fillText = (label, x, y, w) => tags.push({ label, x, y, w })
  const names = { pitcher: '투수 Diego Martinez #46', batter: '1번 Francisco Torres #13' }
  for (const side of [1, -1]) {
    tags.length = 0
    const scene = {
      ms: 860,
      people: [
        { role: 'pitcher', x: 0, z: 18, direction: Math.PI },
        { role: 'batter', x: side * 3.2, z: 0.5, direction: -side * 1.3 },
        { role: 'catcher', x: 0, z: -2, direction: 0 }
      ].map((p) => ({ ...p, ms: 860, path: [] })),
      ball: [{ ms: 860, x: 0, y: 0.95, z: 0, guide: true }]
    }
    paintPlay(ctx, project, scene, names)
    assert.deepEqual(
      tags.map((t) => t.label),
      Object.values(names)
    )
    const [x, y] = project(0, 0.95, 0)
    for (const tag of tags) {
      assert.ok(tag.x > 16 && tag.x + tag.w <= 440 && tag.y >= 12 && tag.y <= 288)
      assert.ok(tag.x - 22 > x || tag.x + tag.w + 12 < x || Math.abs(tag.y - y) > 18)
    }
  }
})

test('rotated views keep tags within the field, with no claim about unnamed players', () => {
  const canvas = createCanvas(880, 600)
  const ctx = canvas.getContext('2d')
  const d = estimateData(),
    scene = replayScene(d.analysis.vision.events, 2000)
  const names = actorNames(scene, namesForRecording(d))
  const text = []
  ctx.fillText = (label, x, y, w) => text.push({ label, x, y, w })
  for (const yaw of [-45, 0, 45])
    for (const tilt of [25, 46, 73]) {
      text.length = 0
      paintPlay(ctx, camera({ yaw, tilt, plate: true }), scene, names)
      assert.ok(text.length > 0)
      for (const { label, x, y, w } of text) {
        assert.ok(Object.values(names).includes(label))
        assert.ok(x > 0 && x + w < 440 && y > 0 && y < 300)
      }
    }
})
