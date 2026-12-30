import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import {
  baseballTactics,
  baseballNotes,
  examplePlay,
  baseballTimeline,
  baseballPatterns
} from '../public/tactics.mjs'
import { previewScene, previewLength } from '../public/park-scene.mjs'
import { camera, paintPlay } from '../public/park-renderer.mjs'

function action(id, kind, ms, signals = [], extra = {}) {
  const item = {
    id,
    kind,
    ms,
    startMs: ms - 120,
    endMs: ms + 100,
    confirmed: ms + 125,
    view: 'plate',
    player: [{ ms }],
    ball: [],
    signals,
    ...extra
  }
  return item
}
const linked = [
  action(1, 'pitch', 1500, ['legLift'], { startMs: 850, ball: [{ ms: 1500 }] }),
  action(2, 'swing', 1960, ['swingArc'], { related: 1 }),
  action(3, 'run', 2330, ['batterRun'], { related: 1, shotStart: 0 }),
  action(4, 'inplay', 3250, ['cutToField'], { related: 1, player: [] }),
  action(5, 'throw', 3810, ['awayFromPlayer'], { related: 1, shotStart: 3250, ball: [{ ms: 3810 }] }),
  action(6, 'stance', 3840, ['besideThrow'], { related: 1, shotStart: 3250 })
]
test('한 투구를 따라가되 판정, 타격, 포구를 임의로 확정하지 않는다', () => {
  const before = structuredClone(linked)
  const [card] = baseballTactics(linked)
  assert.equal(card.title, '1루 주변 움직임과 송구')
  assert.deepEqual(
    card.steps.map((s) => s.ms),
    [850, 1500, 1960, 2330, 3250, 3810, 3840]
  )
  assert.match(card.steps[3].why, /0.37초/)
  assert.equal(card.badge, '동작 후보')
  const partial = baseballTactics(linked, [], 2490)
  assert.equal(partial[0].title, '스윙 후 타자 출발')
  assert.match(partial[0].insight, /확인되지 않았/)
  assert.doesNotMatch(baseballNotes(partial), /송구|1루 주변|수비 화면 ·/)
  const early = baseballTactics(linked, [], 2070)
  assert.equal(early[0].title, '투구 동작')
  assert.deepEqual(linked, before)
})
test('비슷한 동작을 모아 먼저 관측한 동작에서의 시간 차이를 비교하고 예시는 집계하지 않는다', () => {
  const list = baseballTactics([...linked, action(10, 'pitch', 6100), action(11, 'pitch', 8800)])
  assert.deepEqual(
    baseballPatterns([...list, examplePlay(previewLength)]).map(([t, c]) => [t, c.length]),
    [
      ['투구 동작', 2],
      ['1루 주변 움직임과 송구', 1]
    ]
  )
  assert.match(baseballNotes(list), /준비.*−0.65초/)
  assert.match(baseballNotes(list), /스윙.*\+0.46초/)
  assert.match(baseballNotes(list), /투구 동작 2회/)
})
test('투구와 명시적으로 연결되어도 광고, 제외 구간, 반복 화면을 가로지르지 않는다', () => {
  for (const kind of ['manual', 'advert', 'black', 'gap', 'intermission', 'review', 'frozen']) {
    const parts = baseballTactics(linked, [{ start: 2600, end: 3010, kind }])
    assert.equal(parts.length, 2, kind)
    assert.ok(parts.every((c) => c.end < 2600 || c.start >= 3010))
  }
  const removed = linked.map((e) => (e.id === 1 ? { ...e, review: 'reject' } : e))
  assert.deepEqual(baseballTactics(removed), [])
  assert.deepEqual(baseballTactics([{ ...linked[0], preview: true }, ...linked.slice(1)]), [])
  assert.deepEqual(baseballTactics([{ ...linked[0], signals: ['timeSignal'] }, ...linked.slice(1)]), [])
  assert.deepEqual(baseballTactics([action(9, 'repeat', 1540)]), [])
  assert.deepEqual(baseballTactics(linked, [{ start: 0, end: 5000, kind: 'advert' }]), [])
})
test('번트는 자세로만 설명하고 끊어진 장면의 선수를 2루 커버로 묶지 않는다', () => {
  const bunt = [linked[0], action(2, 'bunt', 1880, ['heldBat'], { related: 1 }), linked[2]]
  assert.equal(baseballTactics(bunt)[0].title, '번트 자세 후 타자 출발')
  assert.match(baseballNotes(baseballTactics(bunt)), /판단할 수 없/)
  const pair = [
    action(3, 'run', 2000, ['towardSecond'], { shotStart: 10 }),
    action(4, 'run', 2040, ['coverSecond'], { shotStart: 10 })
  ]
  assert.equal(baseballTactics(pair)[0].title, '2루 접근과 커버 움직임')
  pair[1].shotStart = 1600
  assert.equal(baseballTactics(pair).length, 2)
  pair[1] = action(4, 'run', 2600, ['coverSecond'], { shotStart: 10 })
  assert.equal(baseballTactics(pair).length, 2)
})
test('예시에서는 공과 주자의 도착 시차를 확인하고 선 표시만 감출 수 있다', () => {
  const preview = examplePlay(previewLength)
  assert.ok(preview.example)
  assert.equal(preview.steps.at(-1).ms - preview.steps.at(-2).ms, 890)
  const scene = previewScene(4540),
    frame = createCanvas(880, 600),
    ctx = frame.getContext('2d'),
    project = camera({ infield: true })
  const render = (lines) => {
    ctx.clearRect(0, 0, 880, 600)
    paintPlay(ctx, project, scene, null, { lines })
    return frame.toBuffer('image/png')
  }
  assert.ok(!render(true).equals(render(false)))
  assert.equal(scene.people.at(-1).squad, 'attack')
  assert.equal(scene.people[6].squad, 'defense')
  assert.equal(scene.ball.at(-1).ms, 4540)
})
test('수집 시간이 지난 동작만 공개하고 되감거나 광고가 시작되면 이전 전개를 숨긴다', () => {
  const at = baseballTimeline(linked)
  assert.equal(at(1499), null)
  assert.equal(at(1624), null)
  assert.equal(at(1625).title, '투구 동작')
  assert.equal(at(2085).title, '투구와 스윙')
  assert.equal(at(2460).title, '스윙 후 타자 출발')
  assert.equal(at(4020).title, '1루 주변 움직임과 송구')
  assert.equal(at(1900).title, '투구 동작')
  assert.equal(at(7000), null)
  const held = baseballTimeline(linked, [{ start: 2600, end: 3120, kind: 'advert' }])
  assert.equal(held(2790), null)
  assert.equal(held(3200), null)
})

test('가상 땅볼의 포구부터 송구까지 공 위치가 끊기지 않고 선수의 가감속이 이어진다', () => {
  let velocity
  let previous
  for (let i = 0; i <= 366; i++) {
    const ms = (i * 1000) / 60,
      s = previewScene(ms)
    if (ms >= 1080) assert.equal(s.ball.at(-1).ms, ms)
    if (previous) {
      const speeds = s.people.map(
        (p, n) => 60 * Math.hypot(p.x - previous.people[n].x, p.z - previous.people[n].z)
      )
      if (velocity) assert.ok(speeds.every((v, n) => Math.abs(v - velocity[n]) < 1))
      velocity = speeds
      if (previous.ball.length) {
        const a = previous.ball.at(-1),
          b = s.ball.at(-1)
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z, a.y - b.y) < 0.71)
      }
    }
    previous = s
  }
  assert.equal(previewScene(5030).ball.at(-1).x, previewScene(5920).people.at(-1).x)
})

test('야구 실시간 화면은 같은 선수만 보간하고 버퍼 안의 중간 시각도 그린다', async () => {
  const { LiveScene } = await import('../public/park-scene.mjs')
  const feed = new LiveScene()
  const f = (ms, id) => ({
    ms,
    camera: { start: 0, x: 0, y: 0 },
    view: 'running',
    people: id ? [{ id, role: 'moving', x: 220 + ms * 0.1, y: 190, w: 17, h: 36 }] : [],
    ball: []
  })
  for (const ms of [0, 50, 100, 150, 200, 250, 300, 350, 400]) feed.update(f(ms, ms === 100 ? null : 7))
  assert.equal(feed.at(100).people.length, 1)
  const a = feed.at(85).people[0],
    b = feed.at(115).people[0]
  assert.ok(a.x < b.x && a.ms === 85 && b.ms === 115)
  feed.reset()
  for (const ms of [0, 50, 100, 150, 200, 250, 300, 350, 400])
    feed.update(f(ms, ms === 100 ? null : ms < 100 ? 7 : 8))
  assert.equal(feed.at(100).people.length, 0)
  feed.update({ ms: 450, view: 'blocked' })
  assert.equal(feed.at(100).people.length, 0)
})
