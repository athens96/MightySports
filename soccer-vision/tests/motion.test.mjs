import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { aggregate, empty, sample } from '../web/match.mjs'
import { fieldMotion } from '../web/motion.mjs'
import { drawPitch, interpolate } from '../web/pitch.mjs'
import { tacticSequences } from '../web/tactics.mjs'
import { playerLabel, stadiumCamera } from '../web/stadium.mjs'

function fixture() {
  return {
    fps: 10,
    info: { sampleWidth: 1280, sampleHeight: 720 },
    settings: { start: 0, end: 2, skip: [] },
    frames: Array.from({ length: 20 }, (_, i) => ({
      t: i / 10,
      state: 'play',
      map: true,
      scene: 1,
      p: [[7, 'A', 'player', 54 + i, 10, 78 + i, 86, 40 + 0.5 * i, 32]],
      b: [110 + i * 3, 41, 0.8, 'expert', 41 + i, 34],
      owner: null
    }))
  }
}
const kit = (file) => JSON.parse(readFileSync(new URL('../web/' + file + '.json', import.meta.url)))
const at = (r, t, e = empty()) => fieldMotion(r, e, t)
const avatar = (r, t, e) => at(r, t, e)?.bodies.get(7)

test('짧은 누락은 같은 번호의 양쪽 관측으로만 이어지고 기록은 바뀌지 않는다', () => {
  const r = fixture()
  for (const i of [7, 8]) {
    r.frames[i].p = []
    r.frames[i].b = []
  }
  const before = structuredClone(r)
  const t = 0.75
  const draw = at(r, t)
  assert.ok(draw.bodies.get(7).bridged)
  assert.ok(Math.abs(draw.bodies.get(7).x - 43.75) < 1e-5)
  assert.ok(draw.ball.bridged)
  assert.ok(Math.abs(draw.ball.point[0] - 48.5) < 1e-5)
  assert.deepEqual(sample(r, empty(), t).p, [])
  assert.deepEqual(interpolate(r, empty(), t).b, [])
  assert.deepEqual(r, before)
  const canvas = createCanvas(320, 180)
  const opts = { viewport: { width: 320, height: 180, ratio: 1 }, tilt: true, ball: true, smooth: true }
  assert.deepEqual(
    drawPitch(canvas, r, empty(), t, sample(r, empty(), t), opts).map((q) => q.idx),
    [7]
  )
  assert.equal(drawPitch(canvas, r, empty(), t, sample(r, empty(), t), { ...opts, smooth: false }).length, 0)
})

test('한 번 튄 발 위치를 버리고 일정한 속도의 이동과 보폭을 재생 시각에서 복원한다', () => {
  const r = fixture()
  r.frames[8].p[0][7] += 8
  const a = avatar(r, 0.8)
  assert.ok(Math.abs(a.x - 44) < 0.001 && Math.abs(a.speed - 5) < 0.01 && a.stride > 0.4)
  assert.ok(avatar(r, 0.845).x > a.x)
  at(r, 1.6)
  assert.deepEqual(avatar(r, 0.8), a)
  const stationary = fixture()
  for (const f of stationary.frames) f.p[0][7] = 32
  assert.equal(avatar(stationary, 0.8).stride, 0)
  assert.ok(Math.abs(avatar(stationary, 0.8).y - 32) < 1e-7)
})

test('발을 딛는 주기는 속도에 맞게 바뀌고 누락과 가속 구간을 되감아도 동작이 같다', () => {
  const r = fixture()
  for (const [i, f] of r.frames.entries()) f.p[0][7] = 40 + 0.18 * Math.min(i, 9) + 0.75 * Math.max(i - 9, 0)
  r.frames[11].p = []
  const first = avatar(r, 1.59)
  assert.deepEqual(first, avatar(structuredClone(r), 1.59))
  const slow = avatar(r, 0.84).phase - avatar(r, 0.74).phase
  const fast = avatar(r, 1.74).phase - avatar(r, 1.64).phase
  assert.ok(fast > 1.5 * slow)
  let last = avatar(r, 0.6).phase
  for (let i = 1; i < 70; i++) {
    const now = avatar(r, 0.6 + i / 60).phase
    assert.ok(now > last && now - last < 0.24)
    last = now
  }
  assert.deepEqual(first, avatar(r, 1.59))
})

test('짧은 제외 시간 양쪽에서 원본 영상 위의 선과 경기장 이동을 모두 끊는다', () => {
  for (const settings of [true, false]) {
    const r = fixture(),
      e = empty()
    ;(settings ? r.settings : e).skip = [[0.83, 0.86]]
    assert.equal(interpolate(r, e, 0.815).p[0][7], r.frames[8].p[0][7])
    assert.equal(interpolate(r, e, 0.835).state, 'skip')
    assert.equal(interpolate(r, e, 0.875).state, 'skip')
    assert.equal(at(r, 0.875, e), null)
    assert.equal(interpolate(r, e, 0.9).state, 'play')
    assert.deepEqual(at(r, 0.9, e).ball.trace, [])
  }
})

test('공이 방향을 바꿀 때 접점 밖으로 밀리지 않고 수동 수정과 뜬공은 연결하지 않는다', () => {
  const r = fixture()
  for (const [i, f] of r.frames.entries()) f.b[4] = 50 - Math.abs(i - 9)
  assert.equal(at(r, 0.9).ball.point[0], 50)
  for (let i = 0; i <= 20; i++) assert.ok(at(r, 0.8 + i / 100).ball.point[0] <= 50)
  const e = { ...empty(), balls: { 0.9: [] } }
  assert.equal(at(r, 0.93, e).ball, null)
  assert.ok(!at(r, 1.02, e).ball.trace.some((x) => x.inferred))
  const air = fixture()
  air.frames[9].b[3] = 'air'
  assert.equal(at(air, 0.93).ball, null)
  assert.ok(!at(air, 1.02).ball.trace.some((x) => x.inferred))
})

test('화면 전환·광고·수동 제외·긴 누락·다른 추적 번호를 연결하지 않는다', () => {
  for (const change of [(f) => f.scene++, (f) => (f.state = 'break'), (f) => (f.map = false)]) {
    const r = fixture()
    change(r.frames[8])
    r.frames[9].p = []
    r.frames[9].b = []
    assert.equal(avatar(r, 0.93), undefined)
    assert.equal(at(r, 0.93).ball, null)
  }
  const r = fixture()
  for (let i = 6; i <= 14; i++) {
    r.frames[i].p = []
    r.frames[i].b = []
  }
  assert.equal(avatar(r, 1), undefined)
  assert.equal(at(r, 1).ball, null)
  const e = { ...empty(), skip: [[0.81, 0.84]] }
  const u = fixture()
  u.frames[9].p = []
  u.frames[9].b = []
  assert.equal(at(u, 0.83, e), null)
  assert.equal(avatar(u, 0.95, e), undefined)
  assert.equal(at(u, 0.95, e).ball, null)
  for (let i = 10; i < u.frames.length; i++) u.frames[i].p[0][0] = 9
  assert.equal(at(u, 0.97).bodies.has(9), false)
  assert.ok(!at(u, 0.97).bodies.get(7)?.bridged || at(u, 0.97).bodies.get(7).held)
})

test('같은 추적 번호의 첫 관측과 일회성 소유 후보는 강조를 번쩍이지 않는다', () => {
  const r = fixture()
  r.frames[8].owner = 7
  r.frames[8].p[0][1] = '?'
  r.frames[8].p[0][2] = 'ref'
  const p = avatar(r, 0.84)
  assert.equal(p.ownerWeight, 0)
  assert.equal(p.alpha, 1)
  assert.ok(p.kits.some((k) => k.role === 'player') && p.kits.some((k) => k.role === 'ref'))
  const repeated = structuredClone(r)
  repeated.frames[7].owner = 7
  assert.ok(avatar(repeated, 0.84).ownerWeight > 0.5)
})

test('실제 원투패스와 프리킥에서 사라지고 다시 나타나는 횟수를 줄인다', () => {
  function missing(r, a, b, smooth) {
    const previous = new Map()
    let holes = 0,
      visible = 0
    for (let i = 0; i <= Math.round(60 * (b - a)); i++) {
      const t = a + i / 60
      const ids = smooth
        ? [...at(r, t).bodies].filter(([, q]) => !q.brief && q.alpha >= 0.42).map(([id]) => id)
        : sample(r, empty(), t)
            .p.filter((p) => p.length === 9)
            .map((p) => p[0])
      for (const id of ids) {
        const gap = i - previous.get(id) - 1
        if (gap > 0 && gap <= 24) holes++
        previous.set(id, i)
        visible++
      }
    }
    return { holes, visible }
  }
  for (const [file, a, b] of [
    ['demo', 17.5, 20.2],
    ['kick', 2.1, 3.7]
  ]) {
    const r = kit(file)
    const before = missing(r, a, b, false),
      after = missing(r, a, b, true)
    assert.ok(before.holes >= 5 && after.holes === 0)
    assert.ok(after.visible > before.visible * 0.95 && after.visible < before.visible * 1.1)
  }
})

test('시점 변경이 한 프레임 만에 점프하지 않고 탐색 시 이전 카메라를 지운다', () => {
  const r = kit('demo'),
    ed = empty(),
    canvas = createCanvas(600, 320)
  const card = tacticSequences(r, ed).find((c) => c.kind === 'oneTwo')
  function pos(t, fit, animated = true) {
    const f = interpolate(r, ed, t)
    return drawPitch(canvas, r, ed, t, f, {
      tilt: true,
      ball: true,
      smooth: true,
      animate: animated,
      tactic: fit ? { highlights: card.highlights } : null,
      viewport: { width: 600, height: 320, ratio: 1 }
    }).find((q) => q.idx === 91)
  }
  const a = pos(18.2, false),
    b = pos(18.2167, true),
    instant = pos(18.2167, true, false)
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 6)
  assert.ok(Math.hypot(instant.x - b.x, instant.y - b.y) > 10)
  pos(19.2, false)
  assert.deepEqual(pos(18.2167, true), instant)
})

test('장면 맞춤 도중 목표가 바뀌어도 이전 목표로 순간 이동하지 않고 같은 시각에는 같은 각도가 유지된다', () => {
  const focus = (x, prev, dt = 1 / 60) => stadiumCamera(720, 406, [[x, 36]], 0, 36, 1, prev?.framing, dt)
  let cam = focus(42)
  for (let k = 0; k < 5; k++) cam = focus(55, cam)
  const before = cam(48, 34)
  const frozen = focus(30, cam, 0)
  assert.ok(Math.abs(before[0] - frozen(48, 34)[0]) < 1e-6)
  cam = focus(30, cam)
  assert.ok(Math.abs(before[0] - cam(48, 34)[0]) < 25)
  for (let k = 0; k < 80; k++) cam = focus(30, cam)
  assert.equal(cam.key, focus(30).key)
  assert.deepEqual(cam(48, 34), focus(30)(48, 34))
})

test('등번호 위치는 공을 가릴 때만 옮기고 다음 화면에서도 그 자리를 유지한다', () => {
  const ctx = createCanvas(420, 240).getContext('2d')
  const label = { idx: 7, cx: 214, cy: 140, top: 120, text: '#7', color: '#ffff00' }
  const draw = (other, previous) => {
    const current = new Map()
    playerLabel(ctx, 420, 240, label, other, { previous, current })
    return { current, box: other.at(-1) }
  }
  const start = draw([])
  const moved = draw([start.box], start.current)
  assert.notDeepEqual(moved.box, start.box)
  const next = draw([], moved.current)
  assert.deepEqual(next.box, moved.box)
  assert.deepEqual(draw([next.box], next.current).box, start.box)
})

test('서로 다른 시각에 확인한 등번호 두 개는 판독 이후에만 첫 등장부터의 관측 시간을 반영한다', () => {
  const r = kit('demo'),
    ed = empty(),
    progress = {}
  ed.players[91] = { name: '', side: 'A', no: '7', numberAt: 18.9, numberSource: 'jersey' }
  ed.players[77] = { name: '', side: 'A', no: '23', numberAt: 19.6, numberSource: 'jersey' }
  for (const t of [5, 17.2, 17.55, 18.89, 18.9, 19.59, 19.6, 19.8, 23, 18.55, 19.7, 32]) {
    const partial = aggregate(r, ed, t, progress)
    assert.deepEqual(partial, aggregate(r, ed, t))
    for (const p of Object.values(ed.players)) {
      const player = partial.players.find((q) => q.no === p.no && q.side === p.side)
      if (t < p.numberAt) assert.equal(player, undefined)
      else assert.ok(player.visible > 1)
    }
  }
})

test('이전 통계와 이어서 계산한 결과가 되감기와 선수 정정 뒤에도 전체 계산과 일치한다', () => {
  const r = kit('demo'),
    ed = empty(),
    progress = {}
  for (const t of [0, 4, 10, 11, 14, 17.6, 18.8, 19.67, 20.3, 32, 11.2, 19.66, 20.6, 30]) {
    if (t === 18.8) ed.players[91] = { name: '테스트', side: 'A', no: 7, numberAt: 19 }
    if (t === 19.66) ed.skip = [[5, 7]]
    if (t === 20.6) ed.swap = true
    assert.deepEqual(aggregate(r, ed, t, progress), aggregate(r, ed, t))
  }
})

const flatCamera = () => {
  const r = fixture()
  for (const f of r.frames) {
    f.map = false
    f.b.length = 4
    f.p[0].length = 7
  }
  return r
}

test('경기장 좌표 없이도 오른쪽 전술판은 영상과 같은 방향으로 움직인다', () => {
  const r = flatCamera(),
    canvas = createCanvas(1, 1)
  const opts = {
    people: true,
    ball: true,
    smooth: true,
    animate: true,
    viewport: { width: 640, height: 360, ratio: 1 }
  }
  const draw = (t) => drawPitch(canvas, r, empty(), t, interpolate(r, empty(), t), opts)
  const a = draw(0.4),
    b = draw(0.7)
  assert.equal(a.length, 1, '화면에서 관측한 선수까지 사라졌어요')
  assert.equal(a[0].idx, 7)
  assert.equal(a[0].screen, true)
  assert.ok(b[0].x > a[0].x)
  r.frames[7].state = 'break'
  assert.deepEqual(draw(0.71), [])
  opts.people = false
  assert.deepEqual(draw(0.9), [])
})

test('화면 추적은 가려진 같은 선수와 공만 잇고 확인용 표본은 그대로 둔다', async () => {
  const { pictureMotion } = await import('../web/motion.mjs')
  const r = flatCamera()
  r.frames[7].b = []
  r.frames[7].p = []
  r.frames[8].p = []
  const before = structuredClone(r)
  const get = (t, edits = empty()) => pictureMotion(r, edits, t, interpolate(r, edits, t))
  const m = get(0.75)
  assert.deepEqual(
    m.p.map((p) => p[0]),
    [7]
  )
  assert.ok(Math.abs(m.p[0][3] - 61.5) < 0.01)
  assert.ok(m.fading.get(7) < 1)
  assert.ok(m.b[0] > 131 && m.b[0] < 134)
  assert.ok(m.ballAlpha < 1)
  assert.deepEqual(get(0.75, { ...empty(), balls: { 0.7: [] } }).b, [])
  assert.deepEqual(r, before)
  r.frames[9].p[0][0] = 19
  assert.deepEqual(get(0.86).p, [])
  r.frames[9].p[0][0] = 7
  r.frames[8].scene++
  assert.deepEqual(get(0.85).p, [])
  assert.deepEqual(get(0.72, { ...empty(), skip: [[0.61, 0.66]] }).p, [])
})

test('광고·새 ID·급격한 위치 변화·다른 선수와 겹칠 때는 사라진 상자를 만들지 않는다', async () => {
  const { pictureMotion } = await import('../web/motion.mjs')
  for (const change of [
    (f) => {
      f.p[0][1] = 'H'
    },
    (f) => {
      f.p[0][0] = 9
    },
    (f) => {
      f.p[0][3] += 450
      f.p[0][5] += 450
    },
    (f) => {
      f.state = 'break'
    }
  ]) {
    const r = flatCamera()
    r.frames[7].p = []
    change(r.frames[8])
    const m = pictureMotion(r, empty(), 0.75, interpolate(r, empty(), 0.75))
    assert.deepEqual(m.p, [])
  }
  const r = flatCamera()
  r.frames[7].p[0][0] = 14
  assert.deepEqual(
    pictureMotion(r, empty(), 0.75, interpolate(r, empty(), 0.75)).p.map((p) => p[0]),
    [14]
  )
})

test('아직 다음 관측이 없는 화면 공유는 짧게 감속하고 화면을 벗어나면 멈춘다', async () => {
  const { pictureMotion } = await import('../web/motion.mjs')
  const r = flatCamera()
  r.frames.length = 8
  r.frames[7].p = []
  const m = pictureMotion(r, empty(), 0.72, interpolate(r, empty(), 0.72))
  assert.ok(m.fading.get(7) > 0.3)
  assert.ok(m.p[0][3] > 60 && m.p[0][3] < 62)
  r.frames[5].p[0].splice(3, 4, 1190, 16, 1215, 90)
  r.frames[6].p[0].splice(3, 4, 1265, 16, 1290, 90)
  assert.deepEqual(pictureMotion(r, empty(), 0.72, interpolate(r, empty(), 0.72)).p, [])
})

test('실제 화면 위의 보정 상자는 재생 중에만 보이고 선택하거나 기록할 수 없다', async () => {
  const { drawVideo } = await import('../web/pitch.mjs')
  const r = flatCamera(),
    ed = empty(),
    t = 0.75
  r.frames[7].p = []
  const frame = interpolate(r, ed, t)
  const canvas = createCanvas(1, 1)
  const opts = {
    people: true,
    ball: false,
    smooth: true,
    animate: true,
    viewport: { width: 640, height: 360, ratio: 1 }
  }
  const draw = (extra) => {
    const selectable = drawVideo(canvas, r, ed, t, frame, { ...opts, ...extra })
    assert.deepEqual(selectable, [])
    const { data } = canvas.getContext('2d').getImageData(24, 2, 26, 48)
    return data.some((v) => v)
  }
  assert.ok(draw({}))
  assert.equal(draw({ animate: false }), false)
  assert.equal(draw({ smooth: false }), false)
  assert.deepEqual(frame.p, [])
})

test('한두 표본의 보정 실패는 화면 전체를 바꾸지 않고 중계와 전술을 구분한다', async () => {
  const { pitchView } = await import('../web/motion.mjs')
  const r = fixture(),
    ed = empty()
  for (let i = 5; i <= 9; i++) r.frames[i].map = false
  const view = (t) => pitchView(r, ed, t, sample(r, ed, t), true)
  assert.equal(view(0.43).mode, 'field')
  assert.equal(view(0.52).mode, 'recent')
  assert.equal(view(0.52).frame.t, 0.4)
  assert.equal(view(0.85).mode, 'screen')
  assert.equal(view(1.01).mode, 'screen')
  assert.equal(view(1.41).mode, 'field')
  assert.equal(pitchView(r, ed, 0.52, sample(r, ed, 0.52), false).mode, 'screen')
  r.frames[5].scene = 9
  assert.equal(view(0.52).mode, 'screen')
  r.frames[5].state = 'break'
  assert.equal(view(0.52).mode, 'off')
})

test('한 표본만 멀리 튀는 축구공은 주위의 두 궤적으로 묶되 원래 판정은 그대로 둔다', () => {
  const r = fixture()
  const bad = r.frames[8]
  bad.b = [310, 319, 0.36, 'expert', 26, 13]
  bad.owner = 7
  const before = structuredClone(r)
  const b = at(r, 0.8).ball
  assert.ok(b && b.bridged)
  assert.ok(Math.hypot(b.point[0] - 49, b.point[1] - 34) < 0.08)
  assert.ok(!b.trace.some((part) => part.path.some(([x, y]) => x < 39 || y < 32)))
  assert.deepEqual(r, before)
  assert.deepEqual(sample(r, empty(), 0.8).b, bad.b)
  assert.equal(at(r, 0.8, { ...empty(), balls: { 0.8: [] } }).ball, null)
})

test('전후반 경계와 다른 선수의 겹친 자리로 잔상을 옮기지 않는다', () => {
  const r = fixture()
  for (let i = 0; i < r.frames.length; i++) r.frames[i].period = i < 8 ? '1H' : '2H'
  r.frames[8].p = []
  r.frames[8].b = []
  assert.equal(avatar(r, 0.81), undefined)
  assert.equal(at(r, 0.81).ball, null)
  const k = fixture()
  k.frames[8].p[0][0] = 16
  const bodies = at(k, 0.8).bodies
  assert.ok(!(bodies.has(16) && bodies.has(7)), '같은 자리에 추정 선수와 관측 선수를 중복 표시')
})

test('짧게 관측이 끝나는 생방송 선수는 순간 정지하지 않고 감속하다가 사라진다', () => {
  const r = fixture()
  r.frames = r.frames.slice(0, 9)
  const a = avatar(r, 0.8),
    b = avatar(r, 0.85),
    c = avatar(r, 0.89)
  assert.ok(a.x + 0.1 < b.x && b.x < c.x)
  assert.ok((c.x - b.x) / 0.04 < (b.x - a.x) / 0.05)
  assert.ok(b.alpha < a.alpha && b.held)
  assert.equal(avatar(r, 1.6), undefined)
})

test('확인된 두 선수가 서로 지나갈 때 가린 선수가 없어지지 않는다', () => {
  const r = fixture()
  for (const [i, f] of r.frames.entries()) {
    const p = [8, 'A', 'player', 94 - i * 4, 10, 118 - i * 4, 86, 48 - 0.5 * i, 32]
    f.p.push(p)
    if (i === 8) f.p.shift()
  }
  assert.ok(avatar(r, 0.8)?.bridged)
  assert.equal(at(r, 0.8).bodies.size, 2)
})

test('화면 속 같은 선수를 새 번호로 인식해도 직전 번호의 잔상은 바로 사라진다', () => {
  const r = fixture()
  for (const f of r.frames.slice(8)) f.p[0][0] = 18
  assert.ok(!at(r, 0.82).bodies.has(7))
  assert.ok(at(r, 0.95).bodies.has(18))
})

test('두 유효한 축구공 경로가 단절되면 순간 이동 경로를 그리지 않는다', () => {
  const r = fixture()
  for (let i = 8; i < 20; i++) r.frames[i].b[4] += 16
  const initial = at(r, 0.75).ball
  assert.ok(!initial || initial.point[0] <= 49)
  const next = at(r, 0.8).ball
  assert.ok(!next || next.alpha < 0.25)
  const resumed = at(r, 1.02).ball
  assert.ok(resumed?.alpha > 0.87)
  assert.ok(resumed.trace.every((p) => p.path.every(([x]) => x >= 65)))
})

test('공이 잠시 가려진 긴 패스는 중간에만 비현실적으로 가속하지 않는다', () => {
  const r = fixture()
  for (const [i, f] of r.frames.entries()) {
    f.b[4] = i <= 7 ? 45 : 56
    if (i === 8 || i === 9) f.b = []
  }
  const path = Array.from({ length: 19 }, (_, i) => at(r, 0.7 + i / 60).ball?.point[0])
  assert.equal(path[0], 45)
  assert.equal(path.at(-1), 56)
  for (let i = 1; i < path.length; i++) assert.ok((path[i] - path[i - 1]) * 60 < 46)
})

test('박스 높이가 세 프레임 연달아 흔들려도 선수의 달리기와 가려진 직후 위치가 튀지 않는다', () => {
  const r = fixture()
  r.frames = r.frames.slice(0, 11)
  for (let i = 0; i < r.frames.length; i++) {
    const a = r.frames[i].p[0]
    a[7] = 47
    if (i > 7) a[8] -= (i - 7) * 2.25
  }
  const path = Array.from({ length: 36 }, (_, i) => avatar(r, 0.5 + i / 60).y)
  for (let i = 1; i < path.length; i++) assert.ok(Math.abs(path[i] - path[i - 1]) * 60 < 12.5)
})

test('세 번 가려진 선수의 추정 위치가 새로운 관측 창에서 순간적으로 튀지 않는다', () => {
  // Belmont 2109.5s. A jittering foot localisation after a 400ms occlusion.
  const r = fixture()
  const coords = [
    [24.01, 54.11],
    [24.96, 55.33],
    [24.65, 54.93],
    [25.14, 55.53],
    [25.03, 55.34],
    [25.47, 55.88],
    [26.04, 56.75],
    null,
    null,
    null,
    [21.98, 51.72],
    [23.79, 54.08],
    [23.67, 54.04],
    [23.36, 54.03],
    [23.17, 53.84]
  ]
  r.frames.length = coords.length
  for (const [i, xy] of coords.entries()) {
    if (!xy) r.frames[i].p = []
    else r.frames[i].p[0].splice(7, 2, ...xy)
  }
  const path = Array.from({ length: 48 }, (_, i) => avatar(r, 0.4 + i / 60))
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i]
    assert.ok(Math.hypot(b.x - a.x, b.y - a.y) * 60 < 12.1)
  }
})

test('서로 가까운 두 오검출로 잠깐 옆 선수로 튀어도 관측된 패스 궤적은 이어진다', () => {
  const r = fixture()
  for (const i of [8, 9]) r.frames[i].b.splice(2, 4, 0.18, 'flow', 63 + 0.25 * i, 19)
  const before = structuredClone(r)
  for (const t of [0.8, 0.859, 0.9, 0.95]) {
    const q = at(r, t).ball
    assert.ok(q?.bridged && Math.abs(q.point[0] - 41 - t * 10) < 0.1)
  }
  assert.deepEqual(r, before)
  // A reviewed location, airborne transition or actual touch is a boundary.
  for (const change of [(f) => (f.b[3] = 'air'), (f) => (f.contact = { state: 'touch' })]) {
    const u = structuredClone(r)
    change(u.frames[8])
    assert.ok(!at(u, 0.81).ball?.bridged)
  }
  assert.equal(at(r, 0.9, { ...empty(), balls: { 0.9: [13, 55] } }).ball, null)
})

test('가려진 반 초의 양쪽에서 진행 방향과 이동량을 확인한 경우에만 공을 잇는다', () => {
  const r = fixture()
  for (let i = 8; i < 12; i++) r.frames[i].b = []
  assert.ok(at(r, 0.96).ball?.bridged)
  assert.ok(Math.abs(at(r, 0.96).ball.point[0] - 50.6) < 0.1)
  for (const change of [
    (f) => (f.b = []),
    (f) => (f.b[4] += 8),
    (f) => (f.b[3] = 'air'),
    (f) => (f.b[3] = 'flow')
  ]) {
    const u = structuredClone(r)
    change(u.frames[13])
    assert.ok(!at(u, 0.96).ball?.bridged)
  }
  assert.equal(at(r, 0.96, { ...empty(), balls: { 0.9: [] } }).ball, null)
})

test('가림 직전 영상과 선수가 중간 시각부터 이어지고 전후반에는 끊긴다', async () => {
  const { pictureMotion } = await import('../web/motion.mjs')
  const r = flatCamera(),
    ed = empty()
  r.frames[7].p = []
  r.frames[7].b = []
  const show = (t) => pictureMotion(r, ed, t, interpolate(r, ed, t))
  for (const t of [0.6, 0.64, 0.675, 0.699, 0.7, 0.733, 0.78, 0.8]) {
    const q = show(t)
    assert.ok(Math.abs(q.p[0][3] - 54 - t * 10) < 0.01)
    assert.ok(Math.abs(q.b[0] - 110 - t * 30) < 0.01)
  }
  const k = fixture()
  for (const f of k.frames) f.period = f.t < 0.7 ? '1H' : '2H'
  const stop = interpolate(k, ed, 0.68)
  assert.deepEqual(stop.p, k.frames[6].p)
  assert.deepEqual(stop.b, k.frames[6].b)
})

test('화면 공유와 전체창의 축구장 미니맵은 같은 시각의 선수와 공만 옮긴다', async () => {
  const { liveSoccerMap } = await import('../web/pitch.mjs')
  const r = fixture(),
    ed = empty()
  r.frames[7].p = []
  r.frames[7].b = []
  const cue = {
    sport: 'soccer',
    scene: 1,
    t: 0.71,
    board: { time: 0.7, size: [105, 68], players: [], ball: null, trail: [], pins: [] }
  }
  const before = structuredClone(cue)
  const v = liveSoccerMap(r, ed, 0.735, cue)
  assert.ok(v && v.ballEstimated && v.players[0].estimated)
  assert.equal(v.players[0].id, 7)
  assert.equal(v.players[0].side, 'A')
  assert.deepEqual(v.players[0].xy, at(r, 0.735).bodies.get(7).point.slice(7))
  assert.deepEqual(v.ball, at(r, 0.735).ball.point)
  assert.equal(v.owner, undefined)
  assert.deepEqual(cue, before)
  assert.equal(liveSoccerMap(r, ed, 0.69, cue), null)
  assert.equal(liveSoccerMap(r, ed, 0.95, cue), null)
  assert.equal(liveSoccerMap(r, ed, 0.73, { ...cue, scene: 8 }), null)
  assert.equal(liveSoccerMap(r, ed, 0.73, { ...cue, period: '후반' }), null)
  assert.equal(liveSoccerMap(r, { ...ed, skip: [[0.7, 0.71]] }, 0.73, cue), null)
  assert.equal(liveSoccerMap(r, { ...ed, balls: { 0.7: [] } }, 0.73, cue).ball, null)
  assert.equal(liveSoccerMap(r, { ...ed, swap: true }, 0.73, cue).players[0].side, 'H')
})

test('미니맵 관측자의 라벨과 전술선은 고정하고 가려진 선수가 팀 정원을 늘리지 않는다', async () => {
  const { liveSoccerMap } = await import('../web/pitch.mjs')
  const r = fixture(),
    ed = empty()
  for (const f of r.frames) {
    if (f.t === 0.7) f.p = []
    for (let j = 1; j <= 11; j++)
      f.p.push([j + 10, 'A', 'player', 140 + j * 60, 10, 164 + j * 60, 86, 50 + j + 2 * f.t, 52])
  }
  const players = r.frames[7].p.map((p) => ({ id: p[0], label: '#' + p[0], side: 'A', xy: p.slice(7) }))
  const cue = {
    sport: 'soccer',
    scene: 1,
    t: 0.71,
    board: { time: 0.7, size: [105, 68], players, ball: [48, 34], owner: 11, pins: [{ id: 11, title: '공 옆' }] }
  }
  const before = structuredClone(cue)
  const v = liveSoccerMap(r, ed, 0.76, cue)
  assert.equal(v.players.length, 11)
  assert.equal(v.players[0].label, '#11')
  assert.equal(v.owner, 11)
  assert.ok(Math.abs(v.players[0].xy[0] - 52.52) < 0.001)
  assert.deepEqual(v.pins, cue.board.pins)
  assert.deepEqual(cue, before)
})

test('화면 기준 미니맵은 영상 비율로만 움직이고 측정되지 않은 거리는 만들지 않는다', async () => {
  const { liveSoccerMap } = await import('../web/pitch.mjs')
  const r = flatCamera(),
    ed = empty()
  r.frames[7].p = []
  r.frames[7].b = []
  const cue = {
    sport: 'soccer',
    scene: 1,
    t: 0.71,
    board: { time: 0.7, screen: true, size: [16, 9], players: [], ball: null }
  }
  const v = liveSoccerMap(r, ed, 0.74, cue)
  assert.equal(v.players.length, 1)
  assert.equal(v.players[0].estimated, true)
  assert.ok(Math.abs(v.players[0].xy[0] - (16 * (54 + 7.4 + 12)) / 1280) < 0.0001)
  assert.ok(Math.abs(v.players[0].xy[1] - (16 * 86) / 1280) < 0.0001)
  assert.ok(Math.abs(v.ball[0] - (16 * (110 + 22.2)) / 1280) < 0.001)
  assert.equal(v.ballEstimated, true)
  assert.equal(liveSoccerMap(r, ed, 0.74, { ...cue, board: { ...cue.board, screen: false } }), null)
})

test('축구장 정지 화면에는 짧게 가려진 선수를 관측값으로 내보내지 않는다', () => {
  const r = fixture(),
    ed = empty()
  r.frames[7].p = []
  const c = createCanvas(1, 1),
    t = 0.75
  const opts = { smooth: true, animate: false, viewport: { width: 600, height: 360, ratio: 1 } }
  assert.deepEqual(drawPitch(c, r, ed, t, sample(r, ed, t), opts), [])
})

test('반 초 동안 가려진 달리기는 양쪽에서 같은 움직임이 보일 때만 보폭과 발 위치를 잇는다', () => {
  for (const last of [12, 13]) {
    const r = fixture()
    for (let k = 8; k < last; k++) r.frames[k].p = []
    const copy = structuredClone(r)
    let prev
    for (let i = 42; i < last * 6 + 3; i++) {
      const t = i / 60
      const p = avatar(r, t)
      assert.ok(p && !p.brief && !p.held && p.alpha > 0.55, '표시 누락 ' + t)
      assert.ok(Math.abs(p.x - (40 + 5 * t)) < 1e-4)
      if (i >= 48 && i < last * 6) assert.ok(p.bridged)
      if (prev)
        assert.ok(Math.abs(Math.atan2(Math.sin(p.phase - prev.phase), Math.cos(p.phase - prev.phase))) < 0.24)
      prev = p
    }
    assert.deepEqual(r, copy)
    assert.equal(sample(r, empty(), 1).p.length, 0)
    for (const change of [
      (f) => {
        f[5].p = f[6].p = []
      },
      (f) => {
        f[last + 1].p = f[last + 2].p = []
      },
      (f) => {
        f[5].p[0][7] += 3
        f[6].p[0][7] += 3
      },
      (f) => {
        f[last].p[0][1] = 'H'
      },
      (f) => {
        f[last].p[0][1] = '?'
      },
      (f) => {
        f[last].p[0][2] = 'keeper'
      },
      (f) => {
        f[last + 1].p[0][8] -= 3
        f[last + 2].p[0][8] -= 3
      },
      (f) => {
        f[last].p[0][6] += 91
      },
      (f) => {
        f[10].map = false
      },
      (f) => {
        f[10].scene++
      },
      (f) => {
        f[10].state = 'break'
      }
    ]) {
      const broken = structuredClone(r)
      change(broken.frames)
      assert.equal(avatar(broken, 1.01), undefined, String(change))
    }
    const isolated = structuredClone(r)
    isolated.frames[6].p[0][7] += 3
    assert.ok(avatar(isolated, 1.01)?.bridged)
    const live = structuredClone(r)
    live.frames = live.frames.slice(0, last)
    assert.equal(avatar(live, 1.01), undefined)
  }
})

test('화면 기준에서도 반 초 가림 전후의 유니폼과 영상 속 속도를 확인한다', async () => {
  const { pictureMotion } = await import('../web/motion.mjs')
  const at = (r, t, ed = empty()) => pictureMotion(r, ed, t, interpolate(r, ed, t))
  for (const k of [12, 13]) {
    const r = flatCamera()
    for (let j = 8; j < k; j++) r.frames[j].p = []
    const copy = structuredClone(r)
    for (let step = 43; step < k * 6; step++) {
      const t = step / 60,
        v = at(r, t)
      assert.equal(v.p.length, 1, String(t))
      assert.equal(v.p[0].length, 7)
      assert.ok(Math.abs(v.p[0][3] - (54 + 10 * t)) < 1e-5)
      if (step >= 48) assert.ok(v.fading.has(7))
    }
    assert.deepEqual(r, copy)
    assert.deepEqual(at(r, 1.01, { ...empty(), skip: [[0.72, 0.79]] }).p, [])
    for (const change of [
      (f) => {
        f[6].p = []
      },
      (f) => {
        f[k + 1].p = []
      },
      (f) => {
        f[k + 1].scene++
      },
      (f) => {
        f[k + 1].p[0][5] += 66
        f[k + 1].p[0][3] += 66
      },
      (f) => {
        f[10].p = [[123, 'A', 'player', 64, 10, 88, 86]]
      },
      (f) => {
        f[k].p[0][1] = '?'
      },
      (f) => {
        f[k].p[0][2] = 'keeper'
      },
      (f) => {
        f[8].period = 2
      }
    ]) {
      const bad = structuredClone(r)
      change(bad.frames)
      assert.equal(
        at(bad, 1.01).p.some((p) => p[0] === 7),
        false,
        String(change)
      )
    }
  }
})

function followFixture() {
  const r = fixture(),
    ed = empty()
  for (const f of r.frames) {
    f.p[0].splice(7, 2, 9, 31)
    f.b.splice(4, 2, 8, 32)
  }
  const canvas = createCanvas(640, 360)
  const options = {
    viewport: { width: 640, height: 360, ratio: 1 },
    tilt: true,
    ball: true,
    follow: true,
    smooth: true,
    animate: true
  }
  const camera = (t, opts = {}) =>
    drawPitch(canvas, r, ed, t, interpolate(r, ed, t), { ...options, ...opts }).find((q) => q.idx === 7)
  return { r, camera }
}
test('근접에서 전체로 돌아가던 중 공을 다시 찾아도 직전 화면에서 이어진다', () => {
  const { r, camera } = followFixture()
  for (let i = 3; i <= 9; i++) r.frames[i].b = []
  let prior
  for (let i = 0; i < 100; i++) {
    const p = camera(i / 60)
    assert.ok(p)
    if (prior)
      assert.ok(Math.hypot(p.x - prior.x, p.y - prior.y) < 20, '근접 위치 ' + i + ' ' + prior.x + ' → ' + p.x)
    prior = p
  }
  const end = camera(1.7)
  assert.ok(end.x > 300 && end.x < 380)
  assert.deepEqual(camera(0.81), camera(0.81, { animate: false }))
})
test('한 번 멀리 잘못 찍힌 공이 근접 카메라를 끌고 가지 않는다', () => {
  const { r, camera } = followFixture()
  for (let i = 5; i <= 10; i++) {
    if (i === 7) r.frames[i].b.splice(4, 2, 78, 21)
    else r.frames[i].b = []
  }
  const center = camera(0.3)
  for (let i = 19; i < 90; i++) {
    const p = camera(i / 60)
    assert.ok(p && Math.abs(p.x - center.x) < 25, '한 표본이 화면을 옮긴 시각 ' + i / 60)
  }
})
test('근접에서 멀리 떨어진 두 공 궤적을 차례로 좇아도 한 프레임에 큰 폭으로 돌지 않는다', () => {
  const { r, camera } = followFixture()
  for (const f of r.frames.slice(8)) f.b[4] += 35
  let prior = camera(0.7)
  for (let i = 43; i < 67; i++) {
    const p = camera(i / 60)
    assert.ok(p && Math.abs(p.x - prior.x) < 17)
    prior = p
  }
})

test('기준선을 놓쳤다가 되찾아도 영상 시계가 되감기지 않고 직전 근접 시점을 지킨다', () => {
  for (const start of [1, 8]) {
    const { r, camera } = followFixture()
    if (start === 1) {
      r.frames[0].b = []
    }
    for (let i = start; i < start + 2; i++) {
      const f = r.frames[i]
      f.map = false
      f.b = f.b.slice(0, 4)
      f.p[0].length = 7
    }
    let last
    for (let i = 0; i < 90; i++) {
      const p = camera(i / 60)
      if (i >= start * 6 && i < (start + 2) * 6) {
        assert.equal(p, undefined)
        continue
      }
      assert.ok(p)
      if (last)
        assert.ok(
          Math.hypot(p.x - last.x, p.y - last.y) < 22,
          '복귀 ' + start + ' / ' + i + ' ' + last.x + ' → ' + p.x
        )
      last = p
    }
  }
})
