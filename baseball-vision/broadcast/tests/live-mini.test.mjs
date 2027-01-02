import test from 'node:test'
import assert from 'node:assert/strict'
import { LiveScene, miniField, watchPlayers, watchReference } from '../public/park-scene.mjs'

const plate = (ms, patch = {}) => ({
  ms, field: true, view: 'plate', poseSample: true, camera: { start: 0 },
  people: [{ id: 16, role: 'pitcher', x: 337, y: 220, w: 70, h: 178 }],
  ball: [], events: [], ...patch
})
const miss = ms => plate(ms, { people: [], view: 'field' })

test('BS018 타석에서 100ms 자세 한 번 누락 후 같은 투수만 연결하고 공과 판정을 만들지 않는다', () => {
  const mini = watchPlayers()
  const live = new LiveScene({ smooth: true })
  const rows = [plate(0), plate(100), miss(200), plate(240, { view: 'field', people: [], poseSample: false }),
    plate(300), plate(400), plate(500)]
  const copy = structuredClone(rows)
  for (const row of rows) {
    mini.observe(row)
    const scene = live.update(row)
    if (row.ms === 240) assert.equal(mini.at(200, scene), null)
    if (row.ms === 500) {
      assert.equal(scene.people.length, 0)
      const recovered = mini.at(200, scene)
      assert.deepEqual(recovered.people.map(p => [p.id, p.role]), [[16, 'pitcher']])
      assert.deepEqual(recovered.ball, [])
      assert.equal(recovered.ms, 200)
      assert.equal(watchReference(recovered).key, watchReference(scene).key)
    }
  }
  assert.deepEqual(rows, copy)
})

test('컷·시간 역행·장시간 누락·미확인 자세 또는 달라진 투수는 연결하지 않는다', () => {
  for (const row of [
    plate(300, { camera: { start: 300 } }), plate(180), plate(401),
    plate(300, { poseSample: false }), plate(300, { field: false }),
    ...[{ id: 8 }, { role: 'batter' }, { x: 512 }, { h: 52 }, { estimated: true },
      { corrected: true }, { unstable: true }].map(p => plate(300, { people: [{ ...plate(0).people[0], ...p }] }))
  ]) {
    const mini = watchPlayers()
    for (const f of [plate(100), miss(200), row]) mini.observe(f)
    assert.equal(mini.at(220)?.people.length ?? 0, 0, JSON.stringify(row))
  }
})

test('BS004 잔디 앞 근접 인물과 BS007 인터뷰 역할 추정은 보간 설정과 무관하게 즉시 숨긴다', () => {
  for (const smooth of [true, false]) {
    for (const view of ['field', 'playerClose', 'batterClose', 'pitcherClose', 'other', 'blocked']) {
      const mini = watchPlayers()
      const original = plate(300)
      mini.observe(plate(0), smooth)
      assert.equal(mini.at(300, original), original)
      mini.observe(plate(600, { view, people: [{ role: 'player', h: 356 }] }), smooth)
      assert.equal(mini.at(300, original), null)
      mini.observe(plate(700), smooth)
      assert.equal(mini.at(400, original), null)
      assert.equal(mini.at(700, original), original)
    }
  }
})

test('관전 종료나 정지 뒤에는 이전 타석 관측을 재사용하지 않는다', () => {
  const mini = watchPlayers()
  for (const row of [plate(100), miss(200), plate(300)]) mini.observe(row)
  assert.equal(mini.at(200).people.length, 1)
  mini.reset()
  mini.observe(plate(310))
  assert.equal(mini.at(200, plate(200)), null)
})

test('빈 검출에서 중복 식별자와 앞뒤의 공은 복사하지 않는다', () => {
  const mini = watchPlayers()
  const first = plate(100)
  const last = plate(300)
  last.people.push({ ...last.people[0] })
  for (const row of [first, miss(200), last]) mini.observe(row)
  assert.equal(mini.at(200, plate(200)), null)
  mini.reset()
  for (const row of [first, miss(200), plate(300)]) mini.observe(row)
  assert.deepEqual(mini.at(200, { ball: [{ ms: 190 }], people: [] }).ball, [])
})

test('BS005 큰 타자와 베이스의 선수는 넓은 땅과 실제 발목이 함께 보이면 유지한다', () => {
  const joints = []
  joints[15] = { c: 0.95, y: 449 }
  const player = { id: 1, x: 356, y: 63, h: 427, w: 212, role: 'player', joints }
  for (const view of ['field', 'mound', 'running', 'playerClose', 'pitcherClose']) {
    for (const surface of [0.85, 0.89]) {
      const mini = watchPlayers()
      for (const ms of [0, 100, 200, 300, 400]) {
        const frame = plate(ms, { view, people: [player], surface })
        mini.observe(frame, false)
        assert.equal(mini.at(ms, frame), frame)
      }
    }
  }
})

test('BS004 인터뷰 뒤 한 번의 마운드 분류나 발목이 안 보이는 BS007 근접 화면은 표시하지 않는다', () => {
  for (const smooth of [true, false]) {
    const mini = watchPlayers()
    const p = { role: 'player', h: 371, y: 110, joints: [] }
    p.joints[16] = { c: 0.99, y: 450 }
    const interview = (ms, view) => plate(ms, { view, surface: 0.36, people: [p] })
    for (let ms = 0; ms <= 1000; ms += 100) {
      mini.observe(interview(ms, ms >= 500 && ms <= 800 ? 'mound' : 'field'), smooth)
      assert.equal(mini.at(ms - 300, plate(ms - 300)), null)
    }
    const close = plate(1200, { view: 'batterClose', surface: 0.7, people: [{ ...p, joints: [] }] })
    mini.observe(close, smooth)
    assert.equal(mini.at(1200, close), null)
  }
})

test('BS018 같은 카메라의 필드에서 주루가 확인돼도 지연 화면을 다시 비우지 않는다', () => {
  const people = [18, 17].map((id, i) => ({ id, role: 'player', x: 200 + i * 240, y: 150, h: 166, w: 60 }))
  const field = ms => plate(ms, { view: 'field', people })
  const run = plate(5133, { view: 'running', people: [...people, { ...people[0], id: 19, role: 'moving' }] })
  for (const [row, keep] of [
    [run, true],
    [{ ...run, people: [people[0]] }, false],
    [{ ...run, camera: { start: 5133 } }, false],
    [{ ...run, ms: 5500 }, false],
    [{ ...run, people: people.map(p => ({ ...p, x: p.x + 300 })) }, false]
  ]) {
    const mini = watchPlayers()
    for (const ms of [4700, 4800, 4900, 5000, 5087]) mini.observe(field(ms))
    mini.observe(row)
    const original = field(4833)
    assert.equal(mini.at(4833, original), keep ? original : null)
  }
})

function handCandidate() {
  const joints = Array.from({ length: 17 }, () => ({ c: 0.01 }))
  joints[9].c = 0.45
  joints[14].c = 0.25
  return { id: 1, role: 'player', x: 100, y: 50, w: 230, h: 100, score: 0.37, joints }
}

test('손목만 뚜렷한 가로로 긴 단독 검출은 입력 처리에 남기고 관전에서만 숨긴다', () => {
  for (const smooth of [true, false]) {
    const mini = watchPlayers()
    const frame = plate(100, { view: 'field', surface: 0.25, people: [handCandidate()] })
    const copy = structuredClone(frame)
    assert.equal(miniField(frame), true)
    mini.observe(frame, smooth)
    assert.equal(mini.at(100, frame), null)
    assert.deepEqual(frame, copy)
  }
})

test('공·경기장·주루 근거가 있거나 몸이 보이거나 관절 정보가 부족하면 관전을 유지한다', () => {
  const player = handCandidate()
  const diamond = [300, 400, 200, -100, -200, -100, 150]
  const patches = [
    { ball: [{ ms: 100 }] }, { camera: { start: 0, diamond } }, { surface: 0.65 },
    { view: 'running' }, { people: [player, { ...player, id: 2 }] },
    ...[{ runId: 0 }, { slide: 'headSlide' }, { role: 'moving' }, { diamond },
      { score: 0.8 }, { w: 24, h: 50 }, { joints: undefined }, { joints: [] },
      { joints: player.joints.slice(0, 11) }].map(p => ({ people: [{ ...player, ...p }] }))
  ]
  for (const i of [0, 5, 6, 11, 12, 15]) {
    const prone = handCandidate()
    prone.joints[i].c = 0.6
    patches.push({ people: [prone] })
  }
  for (const patch of patches) {
    const mini = watchPlayers()
    const frame = plate(100, { view: 'field', surface: 0.25, people: [player], ...patch })
    mini.observe(frame)
    assert.equal(mini.at(100, frame), frame)
  }
})

const field = (ms, people = [], patch = {}) => plate(ms, { view: 'field', surface: 0.25, people, ...patch })

test('BS008 지연 화면에서 빈 관측 뒤 제외한 손의 잔상만 가리고 원본은 보존한다', () => {
  for (const mixed of [false, true]) {
    const live = new LiveScene({ smooth: true })
    const mini = watchPlayers()
    const runner = { id: 2, role: 'moving', x: 620, y: 210, w: 40, h: 120, runId: 1 }
    const ball = [2910, 2955, 2988].map(ms => ({ ms, x: 400 + (ms - 2910) / 5, y: 250 }))
    const rows = [
      field(2789, [handCandidate()]), field(2838, [handCandidate()]),
      ...[2910, 2955, 2988, 3090, 3189, 3222, 3289].map(ms => mixed
        ? field(ms, [{ ...runner }], { ballKind: 'flight', ball: ball.filter(p => p.ms <= ms) })
        : field(ms))
    ]
    const copy = structuredClone(rows)
    for (const row of rows) {
      const scene = live.update(row)
      mini.observe(row, live.smooth)
      const ms = row.ms - 300
      if (ms < 2910) continue
      for (const original of [scene, live.at(ms)]) {
        assert.ok(original.people.some(p => p.id === 1 && p.fading))
        const shown = mini.at(ms, original)
        assert.deepEqual(shown.people.map(p => p.id), mixed ? [2] : [])
        assert.equal(shown.ball, original.ball)
        if (mixed) assert.ok(shown.ball.length)
        assert.equal(watchReference(shown), watchReference(original))
        assert.ok(original.people.some(p => p.id === 1 && p.fading))
      }
    }
    assert.deepEqual(rows, copy)
  }
})

test('같은 ID의 정상 복귀와 이후 짧은 누락은 원래 지연 화면을 유지한다', () => {
  const live = new LiveScene({ smooth: true })
  const mini = watchPlayers()
  const player = { ...handCandidate(), score: 0.92, w: 45, h: 145 }
  for (const row of [field(0, [handCandidate()]), field(50, [handCandidate()]), field(100),
    field(150, [player]), field(200, [{ ...player }]), field(250), field(350), field(450), field(550)]) {
    live.update(row)
    mini.observe(row, live.smooth)
    const ms = row.ms - 300
    if (ms < 150) continue
    const original = live.at(ms)
    assert.equal(original.people[0].id, 1)
    assert.equal(!!original.people[0].fading, ms === 250)
    assert.equal(mini.at(ms, original), original)
  }
})

test('카메라 전환·시각 역행·리셋 뒤에는 같은 시각과 ID의 정상 잔상을 가리지 않는다', () => {
  for (const change of ['camera', 'rewind', 'reset']) {
    const mini = watchPlayers()
    mini.observe(field(100, [handCandidate()]))
    if (change === 'reset') mini.reset()
    if (change === 'rewind') mini.observe(field(50))
    mini.observe(field(150, [], { camera: { start: change === 'camera' ? 50 : 0 } }))
    const original = field(150, [{ id: 1, ms: 100, role: 'player', fading: true }])
    assert.equal(mini.at(150, original), original)
  }
})
