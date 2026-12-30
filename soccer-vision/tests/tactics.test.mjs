import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { empty, sample, validate } from '../web/match.mjs'
import { drawPitch, drawPatternMap } from '../web/pitch.mjs'
import { stadiumCamera } from '../web/stadium.mjs'
import {
  groundPath,
  liveWall,
  localShape,
  teamPatterns,
  passagePattern,
  nearbyTactic,
  tacticalLayer,
  tacticalTimeline,
  tacticSequences,
  tacticText
} from '../web/tactics.mjs'

const data = (name) => validate(JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url))))
const demo = data('demo'),
  kick = data('kick')
const firstPair = (r, e = empty()) => tacticSequences(r, e).find((c) => c.kind === 'oneTwo')

test('실측한 원투패스는 두 전달과 첫 선수의 위치 변화를 따로 설명한다', () => {
  const c = firstPair(demo)
  assert.deepEqual(c.people, [91, 77])
  assert.deepEqual(c.eventIds, ['v1', 'v2'])
  assert.deepEqual(
    c.steps.map((s) => s.t),
    [17.5, 18.8333, 19.5]
  )
  assert.match(c.why, /2.0초.*8.9m/)
  assert.match(c.insight, /T77 약 1.6m → T91 약 4.1m/)
  assert.match(tacticText([c]), /00:19\.5 리턴/)
  assert.equal(nearbyTactic([c], c.end + 1), null)
  assert.equal(nearbyTactic([c], c.start), c)
  const layer = (t) => tacticalLayer(demo, empty(), t, sample(demo, empty(), t), c)
  assert.equal(layer(17.5).routes.length, 0)
  assert.equal(layer(19).routes.length, 1)
  assert.equal(layer(19.5).routes.length, 2)
  assert.deepEqual(layer(19.5).runs[0].at(-1), [47.91, 59.94])
  assert.equal(layer(19.5).pressure.id, 91)
  assert.equal(layer(19.5).pressure.rivals.length, 1)
  assert.equal(layer(19.5).pressure.support.length, 1)
})
test('화면 전환·광고·표본 공백·소유자 불일치·검토 제외 시 원투패스를 합치지 않는다', () => {
  for (const [key, value] of [
    ['state', 'ad'],
    ['map', false],
    ['scene', 55],
    ['owner', 777]
  ]) {
    const r = structuredClone(demo)
    r.frames.find((f) => f.t === 19)[key] = value
    assert.equal(firstPair(r), undefined, key)
  }
  const r = { ...demo, frames: demo.frames.filter((f) => f.t !== 18) }
  assert.equal(firstPair(r), undefined)
  assert.equal(firstPair(demo, { ...empty(), skip: [[18.77, 18.79]] }), undefined)
  assert.equal(firstPair(demo, { ...empty(), hidden: ['v1'] }), undefined)
  assert.equal(firstPair(demo, { ...empty(), transferChecks: { v2: '팀 불일치' } }), undefined)
  assert.equal(firstPair(demo, { ...empty(), players: { 77: { side: 'H' } } }), undefined)
  assert.equal(firstPair(demo, { ...empty(), swap: true }).team, 'H')
  const e = empty()
  e.patches.push({ ...demo.events.find((e) => e.id === 'v2'), other: 22, reviewed: true })
  assert.equal(firstPair(demo, e), undefined)
})
test('선수 경로가 끊기거나 순간이동하면 해당 경로를 지운다', () => {
  const r = structuredClone(demo)
  assert.ok(groundPath(r, empty(), 91, 17.5, 19.5, 2).length >= 11)
  const f = r.frames.find((f) => f.t === 18)
  f.p.find((p) => p[0] === 91)[7] = 88
  assert.deepEqual(groundPath(r, empty(), 91, 17.5, 19.5, 2), [])
  assert.equal(firstPair(r), undefined)
  f.p = f.p.filter((p) => p[0] !== 91)
  assert.equal(firstPair(r), undefined)
  assert.deepEqual(groundPath(r, empty(), 91, 17.5, 19.5, 2), [])
  assert.deepEqual(groundPath(demo, empty(), 91, 17.5, 19.5, 3), [])
  const at = sample(demo, empty(), 19.5)
  assert.equal(localShape({ ...at, b: [] }, empty()), null)
  assert.equal(localShape({ ...at, map: false }, empty()), null)
  assert.equal(tacticalLayer(demo, empty(), 19.5, { ...at, state: 'skip' }, firstPair(demo)), null)
})
test('시각별 재생은 판독 전 리턴과 등번호를 감추고 되감기도 처리한다', () => {
  const e = { ...empty(), players: { 91: { no: '16', numberAt: 19.75 } } }
  const playAt = tacticalTimeline(demo, e)
  assert.equal(playAt(18.8), null)
  assert.equal(playAt(19.5).title, '패스 연결')
  assert.equal(playAt(19.6667).kind, 'oneTwo')
  assert.doesNotMatch(playAt(19.7).why, /#16/)
  assert.match(playAt(19.75).why, /#16/)
  assert.equal(playAt(19.55).flows.length, 1)
  assert.equal(playAt(17.5), null)
  const shot = playAt(9)
  assert.ok(!shot.steps.some((s) => s.label === '점수 반영'))
  assert.ok(playAt(13.167).steps.some((s) => s.label === '점수 반영'))
})
test('프리킥 예시에서 움직이기 전 수비 배치와 나중에 판독한 슈팅을 구분한다', () => {
  const live = tacticalTimeline(kick, empty())
  assert.equal(live(2), null)
  for (const t of [2.9, 3.1, 3.6]) {
    const c = live(t)
    assert.equal(c.wall.members.length, 3)
    assert.doesNotMatch(tacticText([c]), /슈팅|득점|벽 부근/)
    assert.equal(c.shotPath.length, 0)
  }
  const c = live(3.7)
  assert.equal(c.kind, 'wall')
  assert.deepEqual(
    c.steps.map((s) => s.t),
    [2.1, 2.9, 3.1, 3.7]
  )
  assert.ok(c.steps.every((s) => s.t <= 3.7))
  assert.ok(c.shotPath.length > 6)
  assert.equal(live(3.1).eventIds.length, 0)
  assert.equal(liveWall(kick, { ...empty(), skip: [[2.76, 2.85]] }, 3.1), null)
  const r = structuredClone(kick)
  for (const f of r.frames) f.p = f.p.filter((p) => !c.wall.members.includes(p[0]))
  assert.equal(tacticSequences(r, empty())[0].kind, 'shot')
  assert.equal(liveWall(r, empty(), 2.9), null)
})
test('회전·높이 조절 후에도 장면 지점이 들어오며 선수 선택 좌표가 함께 이동한다', () => {
  const c = firstPair(demo),
    e = empty(),
    f = sample(demo, e, 19.5)
  for (const [w, h] of [
    [300, 170],
    [720, 405],
    [1400, 790]
  ]) {
    for (const yaw of [-180, -110, -30, 0, 60, 90, 140, 180]) {
      for (const elevation of [18, 36, 65]) {
        const P = stadiumCamera(w, h, c.highlights, yaw, elevation)
        for (const point of c.highlights) {
          const [x, y, k] = P(...point)
          assert.ok(x >= 0 && x <= w && y >= 0 && y <= h && k > 0, JSON.stringify({ x, y, w, h, yaw, elevation }))
        }
      }
    }
  }
  const canvas = createCanvas(1, 1)
  const opts = {
    people: true,
    ball: true,
    tilt: true,
    viewport: { width: 580, height: 326, ratio: 1 },
    tactic: tacticalLayer(demo, e, 19.5, f, c)
  }
  const pos = (yaw) => {
    const targets = drawPitch(canvas, demo, e, 19.5, f, { ...opts, yaw })
    assert.ok(targets.every((p) => p.x >= 0 && p.x < canvas.width && p.y >= 0 && p.y < canvas.height))
    const selected = targets.find((q) => q.idx === 91)
    assert.ok(selected)
    return selected
  }
  assert.notDeepEqual(pos(0), pos(90))
  const picture = canvas.toBuffer('image/png')
  drawPitch(canvas, demo, e, 19.5, f, { ...opts, yaw: 90, tactic: { highlights: c.highlights } })
  assert.ok(!picture.equals(canvas.toBuffer('image/png')))
})

test('같은 두 상대가 반복해서 근접한 경우에만 압박 단계를 추가한다', () => {
  const p = (id, side, x, y) => [id, side, 'player', 5, 7, 13, 21, x, y]
  const frames = Array.from({ length: 16 }, (_, i) => ({
    t: i / 10,
    map: true,
    scene: 1,
    state: 'play',
    b: [9, 12, 0.86, 'expert', 20 + Math.max(0, Math.min(9, i - 5)), 42],
    owner: i <= 5 ? 1 : i >= 14 ? 4 : null,
    p: [p(1, 'H', 20, 42), p(2, 'A', 21.3, 42), p(3, 'A', 20.6, 45), p(4, 'H', 29, 42), p(5, 'A', 29, 47)]
  }))
  const r = {
    ...demo,
    frames,
    settings: { ...demo.settings, start: 0, end: 1.6 },
    fps: 10,
    events: [
      {
        id: 'a1',
        type: 'pass',
        t: 1.4,
        from: 0.5,
        known: 1.5,
        side: 'H',
        track: 1,
        other: 4,
        scene: 1,
        source: 'motion'
      }
    ]
  }
  const ed = empty()
  const [card] = tacticSequences(r, ed)
  assert.deepEqual(card.press.opponents, [2, 3])
  assert.equal(card.press.count, 6)
  assert.equal(card.start, 0)
  assert.equal(card.title, '압박 속 패스')
  assert.match(card.insight, /1.3m.*5.0m/)
  assert.equal(tacticalTimeline(r, ed)(1.4), null)
  assert.equal(tacticSequences(r, { ...ed, skip: [[0.16, 0.22]] })[0].press, null)
  frames[3].p[2][0] = 55
  assert.equal(tacticSequences(r, ed)[0].press, null)
  frames[3].p[2][0] = 3
  frames[2].scene = 0
  assert.equal(tacticSequences(r, ed)[0].press, null)
})

test('전개의 첫 송신과 마지막 수신을 한 번씩 세고 팀별로 나눠 그린다', () => {
  const cards = tacticSequences(demo, empty())
  const teams = teamPatterns(cards)
  assert.equal(teams.length, 3)
  assert.equal(
    teams.reduce((n, t) => n + t.cards.length, 0),
    cards.length
  )
  const one = cards.find((c) => c.kind === 'oneTwo')
  assert.deepEqual(teams.find((t) => t.key === 'A').groups, [['같은 측면', [one]]])
  const labelled = (a, b) => passagePattern({ flows: [{ pass: true, a: [10, a], b: [38, b] }] })
  assert.equal(labelled(2, 35), '측면 → 중앙')
  assert.equal(labelled(60, 35), '측면 → 중앙')
  assert.equal(labelled(35, 3), '중앙 → 측면')
  assert.equal(labelled(35, 30), '중앙 → 중앙')
  assert.equal(labelled(8, 60), '반대 측면')
  assert.match(tacticText(cards), /옥스퍼드.*패스 포함 1\n같은 측면 1회/)
  assert.ok(!teamPatterns(tacticSequences(demo, empty(), 17.4)).some((t) => t.key === 'A'))
  const canvas = createCanvas(1, 1)
  drawPatternMap(canvas, cards, one)
  const snapshot = canvas.toBuffer('image/png')
  drawPatternMap(
    canvas,
    cards,
    cards.find((c) => c.shotOrigin)
  )
  assert.ok(!snapshot.equals(canvas.toBuffer('image/png')))
})

test('정정 이전에 관측한 원투패스를 그 판독 이후에만 바꾼다', () => {
  const ed = empty()
  ed.patches.push({ ...demo.events.find((p) => p.id === 'v2'), known: 21, other: 22, reviewed: true })
  const at = (t) => tacticSequences(demo, ed, t).some((c) => c.kind === 'oneTwo' && c.eventIds.includes('v2'))
  assert.equal(at(19.8), true)
  assert.equal(at(21), false)
  assert.equal(at(19.8), true)
})
