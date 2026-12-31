import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { bb, foot, moduleAt, read, web } from './fixtures.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { courtMotion, courtWatch } from '../web/court-watch.mjs'
import { perspective } from '../web/court-camera.mjs'
import { observedTactic } from '../web/watch-plays.mjs'
import { drawWatchMap, tacticInk } from '../web/watch-map.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
const { watchExamples } = await moduleAt(bb, 'watch-examples.mjs')
const { camera } = await moduleAt(bb, 'park-renderer.mjs')
const { replayScene } = await moduleAt(bb, 'park-scene.mjs')
const demo = (sport, match) => new CourtHistory(courtDemo(sport, match))
const court = (history, t) => observedTactic(courtWatch(history, t))
const xy = (p) => [p.x, p.y]

test('농구는 스크린과 픽앤롤의 두 선수, 킥아웃의 돌파와 패스를 각각 구분한다', () => {
  const h = demo('basketball')
  assert.equal(court(h, 2.699), undefined)
  const pick = court(h, 2.7)
  assert.equal(pick.title, '스크린 추정')
  assert.deepEqual(pick.passes, [])
  assert.equal(pick.moves.length, 1)
  assert.equal(pick.at, 2.7)
  assert.doesNotMatch(court(h, 3.999)?.title || '', /픽앤롤/)
  const roll = court(h, 4)
  assert.equal(roll.title, '픽앤롤 추정')
  assert.deepEqual(roll.passes, [])
  assert.equal(roll.moves.length, 2)
  const rows = h.frames.filter((f) => f.t >= 1.35 && f.t <= 4)
  for (const [i, id] of ['A1', 'A2'].entries()) {
    const measured = rows.map((f) => xy(f.players.find((p) => p.id === id)))
    for (const p of roll.moves[i]) assert.ok(measured.some(([x, y]) => x === p[0] && y === p[1]))
    assert.deepEqual(roll.moves[i].at(-1), measured.at(-1))
  }
  assert.doesNotMatch(court(h, 4.949)?.title || '', /킥아웃/)
  const cue = courtWatch(h, 4.95)
  assert.equal(cue.observation, undefined)
  const before = courtMotion(h, cue)
  cue.board.option = [
    [1, 1],
    [6, 6]
  ]
  const kick = observedTactic(cue)
  assert.equal(kick.title, '킥아웃 추정')
  assert.deepEqual(kick.passTimes, [[4.35, 4.85]])
  assert.deepEqual(kick.passes, cue.board.passes)
  assert.deepEqual(kick.moves[0].at(-1), kick.passes[0][0])
  assert.deepEqual(courtMotion(h, cue), before)
  assert.equal(court(h, 7), undefined)
  assert.deepEqual(court(h, 2.7), pick)
})

test('확인 모드는 확인한 패스만 노출하고 기각·누락·가림은 경로로 쓰지 않는다', () => {
  const h = demo('basketball')
  const e = h.events.find((e) => e.kind === 'pass' && e.known === 10)
  assert.equal(observedTactic(courtWatch(h, 10, 'A', true)), undefined)
  e.verdict = 'keep'
  const pass = observedTactic(courtWatch(h, 10, 'A', true))
  assert.equal(pass.title, '패스 연결')
  assert.deepEqual(pass.passes, [e.path.map(xy)])
  e.verdict = 'reject'
  assert.equal(court(h, 10), undefined)
  h.events.find((e) => e.kind === 'pass' && e.known === 4.95).verdict = 'reject'
  assert.equal(court(h, 4.95), undefined)
  h.frames.find((f) => f.t === 2).players.find((p) => p.id === 'A2').obscured = true
  assert.equal(court(h, 2.7), undefined)
  assert.equal(court(h, 4), undefined)
})

test('실측 픽앤롤과 속공에서 두 선수 사이의 긴 전진을 한 패스로 그리지 않는다', async () => {
  const roll = new CourtHistory(await openScene('basketball', 'roll'))
  assert.equal(court(roll, 4.52).title, '스크린 추정')
  assert.equal(court(roll, 5.4).moves.length, 2)
  assert.equal(court(roll, 8.28).title, '패스 연결 추정')
  const fast = new CourtHistory(await openScene('basketball', 'fastbreak'))
  const play = court(fast, 5.2)
  assert.equal(play.title, '속공 패스 추정')
  assert.deepEqual(play.passTimes, [[4.64, 5.08]])
  assert.deepEqual(play.passes, [fast.events.find((e) => e.kind === 'pass').path.map(xy)])
  assert.equal(court(fast, 7.6).title, '킥아웃 추정')
  fast.frames.find((f) => f.t === 4.8).ball = null
  assert.equal(court(fast, 5.2), undefined)
})

test('서브 리턴과 직선·크로스는 두 타점만 잇고 복식 포치는 이동선만 쓴다', () => {
  const h = demo('tennis')
  assert.equal(court(h, 1.899), undefined)
  const serve = court(h, 1.9)
  assert.equal(serve.title, '서브 리턴 추정')
  assert.deepEqual(serve.passTimes, [[0.65, 1.8]])
  assert.ok(serve.passes[0][0][0] < 0 && serve.passes[0][1][0] > 23.77)
  assert.equal(court(h, 3.199).at, 1.9)
  assert.equal(court(h, 3.2).title, '직선 타구 추정')
  assert.equal(court(h, 4.5).title, '크로스 추정')
  const pairs = demo('tennis', 'doubles')
  const poach = court(pairs, 3.2)
  assert.equal(poach.title, '복식 포치 추정')
  assert.deepEqual(poach.passes, [])
  const e = pairs.events.find((e) => e.kind === 'poach')
  assert.deepEqual([poach.moves[0][0], poach.moves[0].at(-1)], e.path.map(xy))
  pairs.frames.find((f) => f.t === 2.5).players = []
  assert.equal(court(pairs, 3.2), undefined)
})

test('실측 타점은 방향이 확인된 교환만 쓰며 복식에서 사라진 선수의 동선을 채우지 않는다', async () => {
  const cross = new CourtHistory(await openScene('tennis', 'cross'))
  assert.equal(court(cross, 14.5667).title, '직선 타구 추정')
  assert.equal(court(cross, 15.5333).title, '크로스 추정')
  const davis = new CourtHistory(readCourt(JSON.parse(read(web, 'court-davis.json'))))
  assert.equal(court(davis, 7), undefined)
  for (const at of [8.2333, 12.1667]) {
    const play = court(davis, at)
    assert.equal(play.at, at)
    assert.equal(play.title, '크로스 추정')
    assert.deepEqual(play.moves, [])
    assert.deepEqual(play.passes, [davis.events.find((e) => e.exchange && e.known === at).path.map(xy)])
  }
  assert.equal(court(davis, 13.4), undefined)
  assert.equal(court(davis, 14.8667), undefined)
})

test('야구는 투구 도식과 스윙을 구분하고 출발한 타자의 관측 위치만 잇는다', () => {
  const read = diamondWatch(watchExamples.batting)
  assert.equal(observedTactic(read(4.299)).title, '투구 추정')
  const swing = read(4.3)
  const play = observedTactic(swing)
  assert.equal(play.title, '투구·스윙 추정')
  assert.deepEqual(play.passes, [swing.board.trail])
  assert.deepEqual(play.passTimes, [[3.733, 4.133]])
  assert.equal(observedTactic(read(6.099)), undefined)
  const cue = read(6.1)
  const before = read.motion(cue)
  const run = observedTactic(cue)
  assert.equal(run.title, '타자 출발 추정')
  assert.deepEqual(run.passes, [])
  const scene = replayScene(
    watchExamples.batting.actions.filter((e) => cue.tracked.includes(e.id)),
    6100
  )
  const r = cue.board.size[0] / 2
  assert.equal(cue.board.moves.length, 2)
  assert.deepEqual(run.moves, [scene.people.find((p) => p.fromBatter).path.map((p) => [r + p.x, r - p.z])])
  assert.deepEqual(read.motion(cue), before)
  assert.deepEqual(observedTactic(read(4.3)), play)
  const pitcher = diamondWatch(watchExamples.pitching)
  assert.equal(observedTactic(pitcher(3.432)), undefined)
  const pitch = observedTactic(pitcher(3.5))
  assert.equal(pitch.title, '투구 추정')
  assert.equal(pitch.at, 3.433)
  assert.deepEqual(pitch.passTimes, [[3.3, 3.433]])
})

test('야구 기각·미리보기·관측 손실·송출 공백은 투구로 쓰지 않는다', () => {
  for (const change of [
    (r) => (r.actions[0].review = 'reject'),
    (r) => (r.actions[0].preview = true),
    (r) => (r.actions[0].ball = []),
    (r) => (r.actions[0].ball.at(-1).ms = 3700),
    (r) => (r.spans = [{ start: 3200, end: 3600, kind: 'gap' }])
  ]) {
    const r = structuredClone(watchExamples.pitching)
    change(r)
    assert.equal(observedTactic(diamondWatch(r)(3.5)), undefined)
  }
  for (const i of [0, 1, 2]) {
    const r = structuredClone(watchExamples.batting)
    r.actions[i].review = 'reject'
    assert.equal(observedTactic(diamondWatch(r)(6.1)), undefined)
  }
})

test('실측 코트에서 매 시각까지 읽은 경로와 전체 자료에서 되감아 본 경로가 같다', async () => {
  for (const id of ['roll', 'fastbreak', 'closeout', 'carrypass', 'openman', 'cross', 'again', 'davis']) {
    const record =
      id === 'davis'
        ? readCourt(JSON.parse(read(web, 'court-davis.json')))
        : await openScene(['cross', 'again'].includes(id) ? 'tennis' : 'basketball', id)
    const full = new CourtHistory(record)
    const live = new CourtHistory({ ...record, frames: [] })
    const seen = []
    for (const f of record.frames) {
      live.add(f)
      seen.push(court(live, f.t))
    }
    for (let i = record.frames.length - 1; i >= 0; i--) {
      const t = record.frames[i].t
      assert.deepEqual(court(full, t), seen[i], id + ' ' + t)
    }
  }
})

test('다른 장면·미래·상대 위치·잘못된 경로와 제안만 있는 판은 제외한다', () => {
  for (const cue of [
    courtWatch(demo('tennis'), 3.2),
    courtWatch(demo('basketball'), 4.95),
    diamondWatch(watchExamples.pitching)(3.5)
  ]) {
    const { board, playEvidence, at, t } = cue
    assert.ok(observedTactic(cue))
    for (const patch of [
      { scene: null },
      { scene: 'other' },
      { key: 'other' },
      { sport: 'soccer' },
      { inconclusive: true },
      { gapped: true },
      { delayed: true },
      { obscured: true },
      { wait: '대기' },
      { reviewPeriod: true },
      { leadIn: true },
      { t: at - 0.01 },
      { at: t + 1 },
      { at: at - 0.1 },
      { t: t + 3 },
      { board: { ...board, relative: true } },
      { board: { ...board, screen: true } },
      { board: { ...board, time: t + 0.01 } },
      { board: { ...board, players: [] } },
      { playEvidence: undefined, board: { ...board, option: playEvidence.pass } },
      { playEvidence: { ...playEvidence, times: [0, at + 1] } },
      {
        playEvidence: {
          ...playEvidence,
          pass: [
            [NaN, 1],
            [3, 4]
          ]
        }
      },
      {
        playEvidence: {
          ...playEvidence,
          pass: [
            [0, 0],
            [960, 540]
          ]
        }
      }
    ])
      assert.equal(observedTactic({ ...cue, ...patch }), undefined)
  }
})

test('작은 캔버스에서 관측 시점 전에는 그리지 않고 정지 화면과 원근 카메라에 같은 좌표를 전달한다', () => {
  const hoops = demo('basketball'),
    tennis = demo('tennis'),
    pairs = demo('tennis', 'doubles')
  const batting = diamondWatch(watchExamples.batting)
  for (const cue of [
    courtWatch(hoops, 2.7),
    courtWatch(hoops, 4),
    courtWatch(hoops, 4.95),
    courtWatch(tennis, 1.9),
    courtWatch(tennis, 3.2),
    courtWatch(pairs, 3.2),
    batting(4.3),
    batting(6.1),
    diamondWatch(watchExamples.pitching)(3.5)
  ]) {
    const play = observedTactic(cue)
    assert.ok(play.title.length >= 3 && play.title.length <= 8)
    assert.ok(play.note.length <= 18)
    assert.doesNotMatch(play.title + play.note, /득점|판정|도루|안타|스트라이크/)
    const ink = tacticInk(play)
    const flat = createCanvas(220, 150)
    const anchors = []
    drawWatchMap(flat, {
      ...cue,
      drawTactics: (ctx, project, t) =>
        ink(
          ctx,
          (x, y) => {
            anchors.push([x, y])
            return project(x, y)
          },
          t
        )
    })
    assert.deepEqual(anchors, [...play.lines, ...play.moves, ...play.passes].flat())
    const canvas = createCanvas(220, 150),
      ctx = canvas.getContext('2d')
    const painted = () => ctx.getImageData(0, 0, 220, 150).data.some((v) => v > 0)
    let project
    if (cue.sport === 'baseball') {
      const park = camera({ plate: true }),
        r = cue.board.size[0] / 2
      project = (x, y) =>
        park(x - r, 0, r - y)
          .slice(0, 2)
          .map((n) => n / 2)
    } else {
      const frame = { players: cue.board.players.map((p) => ({ x: p.xy[0], y: p.xy[1] })) }
      const chart = perspective(cue.sport, 220, 150, { frame, time: cue.t }, { camera: 'tilt' })
      project = (x, y) => {
        const p = chart.project({ x, y })
        return [p.x, p.y]
      }
    }
    ink(ctx, project, play.at - 0.001)
    assert.equal(painted(), false)
    const spatial = []
    ink(
      ctx,
      (x, y) => {
        spatial.push([x, y])
        const [u, v] = project(x, y)
        assert.ok(u >= 0 && u < 220 && v >= 0 && v < 150)
        return [u, v]
      },
      play.at
    )
    assert.deepEqual(spatial, anchors)
    assert.ok(painted())
  }
})

test('전술 화살촉이 나타나도 세로·사선·굴절·역방향 경로의 원래 픽셀을 유지한다', () => {
  const paths = [
    [[30, 15], [30, 135]],
    [[35, 95], [164, 77]],
    [[62, 25], [87, 66], [100, 52], [135, 124]],
    [[188, 132], [53, 22]]
  ]
  for (const path of paths) {
    const play = { at: 2, passes: [path], moves: [], lines: [] }
    for (const progress of [0.59, 0.6, 1]) {
      const canvas = createCanvas(220, 150)
      const ctx = canvas.getContext('2d')
      const draw = tacticInk(play, progress)
      const project = (x, y) => [x, y]
      const hit = ([x, y]) => ctx.getImageData(Math.round(x) - 1, Math.round(y) - 1, 3, 3).data
        .some((value, i) => i % 4 === 3 && value > 90)
      draw(ctx, project, 1.999)
      assert.ok(!hit(path[0]))
      draw(ctx, project, 2)
      const end = (path.length - 1) * progress
      const index = Math.floor(end)
      for (const p of path.slice(0, index + 1)) assert.ok(hit(p), p + ' 진행률 ' + progress)
      if (progress < 1) {
        const tip = path[index].map((v, i) => v + (path[index + 1][i] - v) * (end - index))
        assert.ok(hit(tip))
        assert.ok(!hit(path.at(-1)))
      }
      // The right wing of the vertical arrow is outside the original stroke.
      if (path === paths[0]) assert.equal(ctx.getImageData(32, 78, 1, 1).data[3] > 90, progress >= 0.6)
    }
  }
})

test('야구 관측 배열이 누락되거나 일부만 들어오면 해당 경로를 만들지 않는다', () => {
  for (const [index, field, t] of [[0, 'ball', 4.3], [1, 'player', 4.3], [2, 'player', 6.1]]) {
    const points = watchExamples.batting.actions[index][field]
    for (const partial of [undefined, null, [], [null], [{}], [points[0]], [points[0], null, points.at(-1)]]) {
      const record = structuredClone(watchExamples.batting)
      record.actions[index][field] = partial
      const read = diamondWatch(record)
      const cue = read(t)
      assert.equal(observedTactic(cue), undefined)
      assert.doesNotThrow(() => read.motion(cue))
      assert.doesNotThrow(() => read.frame(t))
    }
  }
})
