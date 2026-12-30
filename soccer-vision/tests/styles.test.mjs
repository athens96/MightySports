import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validate, empty, formations, formationGuide, planKinds } from '../web/match.mjs'
import {
  tacticalStyles,
  tacticalSources,
  nearestFormations,
  coachingMoment,
  coachingSequences,
  tacticalComparison,
  teamStyleReview
} from '../web/tactics.mjs'

const load = (name) => validate(JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url))))
const demo = load('demo'),
  kick = load('kick')
const compare = (r, t, team = 'H', direction = 0, ed = empty()) => {
  const cards = coachingSequences(r, ed, t)
  const ctx = coachingMoment(r, ed, t, team, cards)
  return tacticalComparison(ctx, cards, { direction })
}
const profile = (result, id) => result.profiles.find((q) => q.id === id)
const ranked = (result, id) => result.ranked.some((p) => p.id === id)
function matches(result, id, expected = true) {
  assert.equal(
    ranked(result, id),
    expected,
    id + ' ' + (result.reason || '') + ' ' + JSON.stringify(profile(result, id)?.criteria)
  )
}
const person = (id, x, y, role = 'player') => [id, id < 50 ? 'H' : 'A', role, 1, 2, 4, 6, x, y]
const out = (coords) => coords.map(([x, y], i) => person(i + 1, x, y))
const keeper = (x = 5) => person(40, x, 34, 'keeper')
const route = (track, other, from, t, turnover = false, known = t) => ({
  id: 'v' + t,
  scene: 0,
  track,
  other,
  type: turnover ? 'turnover' : 'pass',
  from,
  t,
  known,
  side: track < 50 ? 'H' : 'A',
  source: 'motion'
})
function film(players, owner, events = [], duration = 3) {
  const r = { fps: 10, settings: { start: 0, end: duration, home: 'H', away: 'A', skip: [] }, events }
  r.frames = Array.from({ length: duration * 10 + 1 }, (_, i) => {
    const t = i / 10
    const p = typeof players === 'function' ? players(t) : players
    const who = typeof owner === 'function' ? owner(t) : owner
    const carrier = p.find((a) => a[0] === who)
    return {
      t,
      scene: 0,
      state: 'play',
      map: true,
      p,
      owner: who,
      b: carrier ? [1, 2, 0.93, 'expert', ...carrier.slice(7)] : []
    }
  })
  return r
}
const delivery = (actors, from = 1, to = 2) =>
  film(actors, (t) => (t >= 1 ? to : from), [route(from, to, 0.4, 1, false, 1.2)])
const mirror = (r) => {
  const copy = structuredClone(r)
  copy.frames = r.frames.map((f) => ({
    ...f,
    b: f.b.length ? [...f.b.slice(0, 4), 105 - f.b[4], f.b[5]] : [],
    p: f.p.map((p) => [...p.slice(0, 7), 105 - p[7], p[8]])
  }))
  return copy
}

test('실제 리턴이 확인된 뒤 한 번의 원투와 반복 점유를 구분하고 대안도 근거와 함께 제시한다', () => {
  const result = compare(demo, 19.8, 'A')
  assert.equal(result.ranked[0].id, 'giveGo')
  assert.equal(result.ranked[0].matched, 4)
  assert.match(result.ranked[0].criteria[0].fact, /T91 → T77 → T91/)
  assert.match(result.ranked[0].criteria[1].fact, /8\.9m/)
  assert.ok(result.ranked.length >= 2)
  assert.deepEqual(
    profile(result, 'tiki').criteria.map((c) => c.pass),
    [false, false, true, true]
  )
  matches(result, 'tiki', false)
  matches(compare(demo, 19.5, 'A'), 'giveGo', false)
  matches(compare(demo, 19.8, 'H'), 'giveGo', false)
  assert.equal(result.direction, 0)
  assert.equal(result.formation.choices.length, formations.length)
  assert.equal(result.formation.weak, true)
  const altered = {
    ...empty(),
    plans: [{ side: 'A', at: 17, kind: 'formation', formation: '4-4-2', direction: 1, limit: 10, targets: [] }]
  }
  assert.deepEqual(compare(demo, 19.8, 'A', 0, altered), result)
  const future = { ...empty(), players: { 91: { no: '9', name: '미래 이름', numberAt: 32 } } }
  assert.deepEqual(compare(demo, 19.8, 'A', 0, future), result)
})

test('광고, 누락, 전후반, 카메라 전환, 건너뛴 프레임을 넘어 패스를 연결하지 않는다', () => {
  for (const [key, value] of [
    ['state', 'ad'],
    ['state', 'other'],
    ['map', false],
    ['scene', 99],
    ['period', '전반']
  ]) {
    const r = structuredClone(demo)
    r.frames.find((f) => f.t === 19)[key] = value
    if (key === 'period') for (const f of r.frames.filter((q) => q.t > 19)) f.period = '후반'
    matches(compare(r, 19.8, 'A'), 'giveGo', false)
    if (key === 'state' || key === 'map') assert.deepEqual(compare(r, 19, 'A').ranked, [])
  }
  const missing = { ...demo, frames: demo.frames.filter((f) => f.t !== 19) }
  matches(compare(missing, 19.8, 'A'), 'giveGo', false)
  for (const change of [
    { skip: [[18.41, 18.43]] },
    { hidden: ['v1'] },
    { transferChecks: { v2: '팀 불일치' } },
    { players: { 77: { side: 'H' } } }
  ]) {
    matches(compare(demo, 19.8, 'A', 0, { ...empty(), ...change }), 'giveGo', false)
  }
  const context = compare(kick, 2.9, 'A')
  assert.match(context.reason, /세트피스/)
  assert.equal(context.ranked.length, 0)
})

test('시야가 잘린 대형과 공격 방향이 불확실한 경우를 구분하고 WM과 피라미드는 별도 배치로 비교한다', () => {
  const wm = out([
    [15, 14],
    [15, 34],
    [15, 54],
    [35, 23.5],
    [35, 44.5],
    [55, 23.5],
    [55, 44.5],
    [75, 14],
    [75, 34],
    [75, 54]
  ])
  const pyramid = out([
    [15, 23.5],
    [15, 44.5],
    [50, 14],
    [50, 34],
    [50, 54],
    [85, 9],
    [85, 21.5],
    [85, 34],
    [85, 46.5],
    [85, 59]
  ])
  for (const [actors, shape] of [
    [wm, '3-2-2-3'],
    [pyramid, '2-3-5']
  ]) {
    const r = film(actors, null)
    const c = compare(r, 2)
    if (shape === '2-3-5') {
      assert.deepEqual(
        new Set([c.formation.choices[0].formation, c.formation.mirror]),
        new Set(['2-3-5', '5-3-2'])
      )
      assert.equal(compare(r, 2, 'H', -1).formation.choices[0].formation, '5-3-2')
    }
    assert.equal(compare(r, 2, 'H', 1).formation.choices[0].formation, shape)
    assert.ok(c.formation.choices[0].mean < 0.05)
    assert.equal(c.direction, 0)
    assert.equal(c.ranked.length, 0)
    const reversed = compare(mirror(r), 2, 'H', -1)
    assert.equal(reversed.formation.choices[0].formation, shape)
    assert.equal(reversed.ranked.length, 0)
    assert.match(compare(film(actors.slice(1), null), 2).formation.reason, /10명/)
  }
  assert.ok(nearestFormations([]).reason)
  assert.equal(Object.keys(formationGuide).length, 12)
})

test('상대와 자기 골키퍼로만 방향을 추정하고 혼선이 있으면 장면별 지정을 기다린다', () => {
  const players = out([
    [28, 30],
    [66, 31],
    [75, 26]
  ])
  const a = delivery([...players, keeper()])
  const b = delivery([...players, person(60, 101, 37, 'keeper')])
  const no = delivery(players)
  for (const r of [a, b]) {
    const c = compare(r, 1.4)
    assert.equal(c.direction, 1)
    assert.equal(compare(r, 1.4, 'A').direction, -1)
    assert.equal(compare(mirror(r), 1.4).direction, -1)
    matches(c, 'direct')
    matches(compare(mirror(r), 1.4), 'direct')
  }
  const both = delivery([...players, keeper(7), person(60, 8, 37, 'keeper')])
  assert.equal(compare(both, 1.4).direction, 0)
  matches(compare(no, 1.4), 'direct', false)
  matches(compare(no, 1.4, 'H', 1), 'direct')
  matches(compare(no, 1.4, 'H', -1), 'direct', false)
  matches(compare(a, 1.19), 'direct', false)
})

test('티키타카는 여러 선수의 짧은 패스 반복이 필요하고 왕복 추정과 긴 패스는 제외한다', () => {
  const seq = [1, 2, 3, 1, 2]
  const actions = seq.slice(1).map((to, i) => route(seq[i], to, i + 0.2, i + 0.9, false, i + 1))
  const r = film(
    out([
      [30, 30],
      [39, 32],
      [34, 41]
    ]),
    (t) => seq[Math.min(4, Math.floor(t + 0.1001))],
    actions,
    5
  )
  matches(compare(r, 3.9), 'tiki', false)
  matches(compare(r, 4.1), 'tiki')
  assert.equal(profile(compare(r, 4.1), 'tiki').matched, 4)
  matches(compare({ ...r, events: [] }, 4.1), 'tiki', false)
  const long = film(
    out([
      [30, 30],
      [60, 31],
      [34, 41]
    ]),
    (t) => seq[Math.min(4, Math.floor(t + 0.1001))],
    actions,
    5
  )
  matches(compare(long, 4.1), 'tiki', false)
  const unconfirmed = { ...demo, events: demo.events.filter((p) => p.type !== 'pass') }
  matches(compare(unconfirmed, 19.8, 'A'), 'giveGo', false)
})

test('측면 연계, 반대 측면 전환, 패스로 압박 탈출은 각각 다른 공간과 수신 조건을 요구한다', () => {
  const cross = delivery(
    out([
      [30, 9],
      [41, 55],
      [44, 51]
    ])
  )
  matches(compare(cross, 1.4), 'switch')
  matches(compare(cross, 1.4), 'wing', false)
  const wide = delivery([
    ...out([
      [30, 9],
      [42, 7],
      [45, 12]
    ]),
    person(60, 31, 9),
    person(61, 42, 12)
  ])
  const s = compare(wide, 1.4)
  matches(s, 'wing')
  matches(s, 'escape')
  matches(s, 'switch', false)
  assert.equal(profile(s, 'wing').matched, 4)
  assert.equal(profile(s, 'escape').matched, 4)
  const partial = delivery(
    out([
      [30, 9],
      [42, 7]
    ])
  )
  matches(compare(partial, 1.4), 'wing', false)
  matches(compare(partial, 1.4), 'escape', false)
})

test('공격 중 3+2가 공 뒤에 남아야 하며 중앙 점유만으로 후방 빌드업을 주장하지 않는다', () => {
  const setup = [
    [30, 11],
    [28, 33],
    [29, 55],
    [41, 23],
    [42, 39],
    [63, 7],
    [60, 17],
    [72, 31],
    [68, 48],
    [65, 63]
  ]
  const r = film([...out(setup), keeper()], 8)
  const c = compare(r, 2)
  matches(c, 'rest')
  matches(c, 'positional')
  matches(c, 'backThree', false)
  matches(compare(mirror(r), 2), 'rest')
  matches(compare(film(out(setup), 8), 2), 'rest', false)
  matches(compare(film(out(setup), 8), 2, 'H', 1), 'rest')
  matches(compare(film([...out(setup), keeper()], 2), 2), 'rest', false)
  matches(
    compare(
      film([...out(setup), keeper()], (t) => (t > 1.8 ? 8 : 2)),
      2
    ),
    'rest',
    false
  )
  matches(compare(film([...out(setup.slice(0, 7)), keeper()], 6), 2), 'rest', false)
  const narrow = out(setup.map(([x, y]) => [x, y * 0.7 + 7]))
  matches(compare(film(narrow, 8), 2), 'positional', false)
})

test('골키퍼 참여와 후방 세 명이 만드는 첫 패스를 역할과 방향으로 나눈다', () => {
  const back = [
    ...out([
      [18, 11],
      [16, 33],
      [19, 56],
      [35, 23],
      [34, 41],
      [52, 8],
      [61, 23],
      [70, 38],
      [57, 50],
      [62, 61]
    ]),
    keeper()
  ]
  const c = compare(delivery(back, 40, 2), 1.4)
  matches(c, 'keeper')
  matches(c, 'backThree')
  matches(c, 'rest', false)
  const open = compare(delivery(back, 1, 4), 1.4)
  matches(open, 'backThree')
  matches(open, 'keeper', false)
  const punt = compare(delivery(back, 40, 6), 1.4)
  assert.equal(profile(punt, 'keeper').matched, 2)
  matches(punt, 'keeper', false)
  matches(compare(delivery(back, 40, 7), 1.4), 'keeper', false)
})

test('낮은 수비, 미들 블록, 리베로와 대인 추적을 서로 구별한다', () => {
  function defence(t, level, follow) {
    const line = [
      [11, 34],
      [20, 10 + 3 * t],
      [21, 55 - 3 * t],
      [22, 24],
      [23, 41],
      [25, 32],
      [26, 19],
      [27, 44],
      [29, 38],
      [32, 13]
    ]
    return [
      ...out(line.map(([x, y]) => [x + level, y])),
      keeper(),
      person(51, 21 + level, 11 + (follow ? 3 * t : 0)),
      person(52, 22 + level, 56 - (follow ? 3 * t : 0)),
      person(53, 34 + level, 35)
    ]
  }
  const low = compare(
    film((t) => defence(t, 0, false), 53),
    2
  )
  matches(low, 'low')
  matches(low, 'mid', false)
  matches(low, 'catenaccio', false)
  const cat = compare(
    film((t) => defence(t, 0, true), 53),
    2
  )
  matches(cat, 'catenaccio')
  const still = film(
    (t) =>
      defence(t, 0, true).map((p) => {
        if (p[0] === 2) p[8] = 14
        if (p[0] === 3) p[8] = 52
        return p
      }),
    53
  )
  matches(compare(still, 2), 'catenaccio', false)
  const mid = compare(
    film((t) => defence(t, 25, false), 53),
    2
  )
  matches(mid, 'mid')
  matches(mid, 'low', false)
  const crop = compare(
    film((t) => defence(t, 0, true).slice(4), 53),
    2
  )
  for (const id of ['mid', 'low', 'catenaccio']) matches(crop, id, false)
})

test('토털 풋볼의 단서는 실제 위치 교환과 팀 간격 유지가 함께 나타날 때 남는다', () => {
  const movement = (t, second, stretch = 0) =>
    out([
      [29 + 6 * t, 21],
      [41 - second * t, 23],
      [19, 13],
      [23, 39],
      [33, 47],
      [37, 29],
      [40, 33],
      [49 + t * stretch, 14]
    ])
  const swap = compare(
    film((t) => movement(t, 6), 5),
    2
  )
  matches(swap, 'total')
  matches(
    compare(
      film((t) => movement(t, 0), 5),
      2
    ),
    'total',
    false
  )
  matches(
    compare(
      film((t) => movement(t, 6, 8), 5),
      2
    ),
    'total',
    false
  )
  const loss = film((t) => movement(t, 6), 5)
  loss.frames[10].p = loss.frames[10].p.slice(1)
  matches(compare(loss, 2), 'total', false)
})

test('전방 압박, 공을 잃은 직후의 재압박, 정지 수비수에게 접근한 드리블을 구분한다', () => {
  const lost = route(51, 1, 0.1, 0.5, true, 0.7)
  const action = (event = true, stay = false, zone = 0) =>
    film(
      (t) => {
        const d = Math.min(6, Math.max(0, (t - 0.5) * 6))
        return [
          ...out([
            [64 + zone + (stay ? 0 : d), 35],
            [63 + zone + (stay ? 0 : d), 31],
            [52, 13],
            [56, 27],
            [53, 43],
            [57, 60],
            [62, 12],
            [65, 53]
          ]),
          keeper(),
          person(51, 72 + zone - (stay ? d : 0), 34)
        ]
      },
      (t) => (t < 0.5 ? 1 : 51),
      event ? [lost] : []
    )
  const high = compare(action(false), 1.95)
  matches(high, 'high')
  matches(high, 'counterpress', false)
  const after = compare(action(), 1.95)
  matches(after, 'counterpress')
  matches(after, 'high')
  matches(compare(action(), 0.65), 'counterpress', false)
  matches(compare(action(true, true), 1.95), 'counterpress', false)
  const middle = compare(action(true, false, -21), 1.95)
  matches(middle, 'counterpress')
  matches(middle, 'high', false)
})

test('역습은 공을 되찾은 뒤 확인한 방향과 속도를 사용하고 이전 팀의 역습으로 세지 않는다', () => {
  const video = (velocity, visible = true) =>
    film(
      (t) => [person(1, 42 + velocity * Math.max(0, t - 0.5), 31), person(51, 40, 32), keeper()],
      (t) => (t < 0.5 ? 51 : 1),
      visible ? [route(1, 51, 0.1, 0.5, true, 0.8)] : []
    )
  const run = video(9)
  matches(compare(run, 2), 'counter')
  matches(compare(mirror(run), 2), 'counter')
  matches(compare(run, 2, 'A'), 'counter', false)
  matches(compare(video(-9), 2), 'counter', false)
  matches(compare(video(9, false), 2), 'counter', false)
  matches(compare(video(9), 0.6), 'counter', false)
  const jumped = video(9)
  jumped.frames[10].p = jumped.frames[10].p.slice(1)
  matches(compare(jumped, 2), 'counter', false)
})

test('측면 수적 우위는 반복 관측과 주변 상대가 필요하다', () => {
  const h = out([
    [63, 9],
    [60, 10],
    [62, 16],
    [46, 33]
  ])
  const a = [
    [67, 12],
    [64, 8],
    [51, 38],
    [56, 54],
    [83, 36]
  ].map(([x, y], i) => person(51 + i, x, y))
  const yes = film([...h, ...a], 1)
  matches(compare(yes, 1), 'overload')
  const fleeting = film([...h, ...a], (t) => (t < 1 ? null : 1))
  matches(compare(fleeting, 1), 'overload', false)
  matches(compare(film([...h, ...a.slice(0, 2)], 1), 1), 'overload', false)
  matches(compare(film([...h, ...a, person(65, 69, 12)], 1), 1), 'overload', false)
})

test('리뷰 목록은 한 번의 리턴을 묶고 되감기와 실시간 분할 수집에서도 같은 시점으로 재현된다', () => {
  const history = teamStyleReview(demo, empty(), 'A')
  const all = history()
  const first = all.filter((p) => p.style === 'giveGo')
  assert.equal(first.length, 1)
  assert.equal(first[0].known, 19.6667)
  assert.equal(first[0].start, 17.5)
  assert.ok(!history(19.5).some((q) => q.style === 'giveGo'))
  const snapshot = history(19.8)
  assert.equal(snapshot.find((q) => q.style === 'giveGo').end, 19.6667)
  assert.deepEqual(history(), all)
  for (const span of [1, 7, 29]) {
    const r = { ...demo, events: [], frames: [] }
    const partial = teamStyleReview(r, empty(), 'A')
    for (let i = 0; i < demo.frames.length; i += span) {
      r.frames.push(...demo.frames.slice(i, i + span))
      const end = r.frames.at(-1).t
      r.events = demo.events.filter((q) => (q.known ?? q.t) <= end)
      const rows = partial(end)
      assert.ok(rows.every((q) => q.end <= end && q.known <= q.end && q.start <= q.known))
    }
    assert.deepEqual(partial(), all)
    assert.deepEqual(partial(19.8), snapshot)
  }
  const r = { ...demo, events: demo.events.filter((e) => e.id !== 'v2') }
  const late = teamStyleReview(r, empty(), 'A')
  assert.equal(
    late(20).some((q) => q.style === 'giveGo'),
    false
  )
  r.events = demo.events
  assert.deepEqual(late(20), history(20))
})

test('18가지 원리에는 개별 출처와 4개 조건이 있고 결과는 시점까지의 관측에만 의존한다', () => {
  assert.equal(Object.keys(tacticalStyles).length, 18)
  const eras = new Set()
  for (const p of Object.values(tacticalStyles)) {
    assert.match(tacticalSources[p.source].url, /^https:\/\//)
    if (p.plan) assert.ok(planKinds[p.plan])
    eras.add(p.era)
  }
  assert.deepEqual(eras, new Set(['고전', '현대', '최근']))
  for (const team of ['H', 'A']) {
    for (const t of [8.4, 17, 17.5, 18.9, 19.5, 19.8, 20, 21.2, 25.1, 52.7]) {
      const result = compare(demo, t, team)
      const partial = {
        ...demo,
        frames: demo.frames.filter((f) => f.t <= t),
        events: demo.events.filter((e) => (e.known ?? e.t) <= t)
      }
      assert.deepEqual(compare(partial, t, team), result)
      for (const p of result.profiles) {
        assert.equal(p.criteria.length, 4)
        assert.ok(p.criteria.every((c) => [true, false, null].includes(c.pass)))
        assert.doesNotMatch(JSON.stringify(p.criteria), /NaN|undefined|"null|Infinity/)
        if (p.qualified) {
          assert.ok(p.matched >= 3)
          assert.ok(p.criteria[0].pass && p.criteria[1].pass)
        }
      }
    }
  }
})

test('전달 중 두 지점만 잡힌 공, 긴 공백과 보간 위치는 원 기록을 유지하면서 비교 근거에서 뺀다', () => {
  const r = delivery(
    out([
      [30, 9],
      [42, 7],
      [45, 12]
    ])
  )
  matches(compare(r, 1.4), 'wing')
  const brief = film(
    out([
      [30, 9],
      [34, 7],
      [45, 12]
    ]),
    (t) => (t >= 1 ? 2 : 1),
    [route(1, 2, 0.9, 1, false, 1.1)]
  )
  assert.match(compare(brief, 1.4).reason, /패스 근거 보류/)
  for (const kind of ['flow', 'air', 'none']) {
    const sparse = structuredClone(r)
    for (const row of sparse.frames.filter((f) => f.t > 0.4 && f.t < 1)) {
      if (kind === 'none') row.b = []
      else row.b[3] = kind
    }
    const original = structuredClone(sparse.events)
    const result = compare(sparse, 1.4)
    assert.match(result.reason, /공 위치 2\/7장/)
    matches(result, 'wing', false)
    assert.deepEqual(sparse.events, original)
  }
})

test('리플레이 카드의 4개 동작 제한을 넘어도 끊기지 않은 패스만 이어서 비교한다', () => {
  const seq = [1, 2, 3, 1, 2, 3, 1]
  const actions = seq.slice(1).map((to, i) => route(seq[i], to, i + 0.2, i + 0.9, false, i + 1))
  const r = film(
    out([
      [30, 30],
      [39, 32],
      [34, 41]
    ]),
    (t) => seq[Math.min(6, Math.floor(t + 0.1001))],
    actions,
    8
  )
  for (const t of [4.2, 5.2, 6.2]) matches(compare(r, t), 'tiki')
  assert.equal(profile(compare(r, 6.2), 'tiki').criteria[0].fact, '6회 연결 · 전체 6회')
  matches(compare(r, 6.2, 'H', 0, { ...empty(), hidden: [actions[3].id] }), 'tiki', false)
  matches(compare(r, 6.2, 'H', 0, { ...empty(), skip: [[4.05, 4.08]] }), 'tiki', false)
})

test('패스 사이 딱 한 번의 근접은 허용하되 도중 제3자의 연속 통제는 연결을 끊는다', () => {
  const interrupted = structuredClone(demo)
  assert.equal(interrupted.frames.find((f) => f.t === 18).owner, 75)
  const other = interrupted.frames.find((f) => f.t === 18.1667)
  other.owner = 75
  matches(compare(demo, 19.8, 'A'), 'giveGo')
  matches(compare(interrupted, 19.8, 'A'), 'giveGo', false)
  assert.equal(
    coachingSequences(interrupted, empty(), 19.8).some((q) => q.flows.some((f) => f.from === 91 && f.to === 77)),
    false
  )
  other.b[3] = 'flow'
  matches(compare(interrupted, 19.8, 'A'), 'giveGo')
})

test('같은 카메라에서도 전후반·좌표 관측 경계를 넘어서는 패스는 전개 카드에 넣지 않는다', () => {
  for (const issue of ['period', 'map']) {
    const r = structuredClone(demo)
    if (issue === 'map') r.frames.find((f) => f.t === 18).map = false
    else for (const f of r.frames) f.period = f.t < 18 ? '전반' : '후반'
    const rows = coachingSequences(r, empty(), 19.8)
    assert.equal(
      rows.some((q) => q.flows.some((p) => p.start < 18 && p.end > 18)),
      false,
      issue
    )
  }
})

test('한 번의 소유 관측과 중간에 무너진 통로를 지속적인 포지셔널 플레이로 세지 않는다', () => {
  const setup = [
    [30, 11],
    [28, 33],
    [29, 55],
    [41, 23],
    [42, 39],
    [63, 7],
    [60, 17],
    [72, 31],
    [68, 48],
    [65, 63]
  ]
  const actors = out(setup)
  matches(compare(film(actors, 8), 2), 'positional')
  matches(
    compare(
      film(actors, (t) => (t === 2 ? 8 : null)),
      2
    ),
    'positional',
    false
  )
  matches(
    compare(
      film([...actors, person(55, 48, 32)], (t) => (t >= 1.8 ? 8 : 55)),
      2
    ),
    'positional',
    false
  )
  matches(
    compare(
      film((t) => (t >= 1.1 && t < 1.5 ? out(setup.map(([x, y]) => [x, Math.max(15, y)])) : actors), 8),
      2
    ),
    'positional',
    false
  )
})

test('서로 떨어진 관측과 소유가 넘어간 구간을 합쳐 측면 수적 우위로 세지 않는다', () => {
  const players = [
    ...out([
      [55, 6],
      [60, 6],
      [57, 12]
    ]),
    person(51, 57, 10),
    person(52, 31, 30),
    person(53, 45, 30),
    person(54, 55, 43),
    person(55, 71, 32)
  ]
  matches(compare(film(players, 1), 2), 'overload')
  for (const missing of [null, 51]) {
    const r = film(players, (t) => (t === 2 || t <= 1.3 ? 1 : missing))
    matches(compare(r, 2), 'overload', false)
  }
})

test('볼 근처에 서 있기만 하는 두 명과 실제로 좁혀 오는 전방 압박을 구분한다', () => {
  const base = [
    ...out([
      [73, 34],
      [74, 31],
      [48, 12],
      [57, 34],
      [63, 29],
      [65, 11],
      [55, 55],
      [64, 48]
    ]),
    person(55, 75, 34)
  ]
  const r = film(base, 55)
  matches(compare(r, 2, 'H', 1), 'high', false)
  const dribble = film((t) => [...base.slice(0, -1), person(55, 80 - 2.5 * t, 34)], 55)
  matches(compare(dribble, 2, 'H', 1), 'high', false)
})

test('수비 블록은 덜 보인 대형이나 한 장의 상대 소유만으로 붙지 않는다', () => {
  for (const [area, offset] of [
    ['low', 0],
    ['mid', 25]
  ]) {
    const lineup = [
      ...out(
        [
          [11, 34],
          [20, 10],
          [21, 55],
          [22, 24],
          [23, 41],
          [25, 32],
          [26, 19],
          [27, 44],
          [29, 38],
          [32, 13]
        ].map(([x, y]) => [x + offset, y])
      ),
      keeper(),
      person(51, 34 + offset, 35),
      person(52, 35 + offset, 40),
      person(53, 34 + offset, 45)
    ]
    matches(compare(film(lineup, 51), 1), area)
    matches(
      compare(
        film(lineup, (t) => (t === 1 ? 51 : null)),
        1
      ),
      area,
      false
    )
    matches(
      compare(
        film(lineup, (t) => (t < 0.85 ? 3 : 51)),
        1
      ),
      area,
      false
    )
    matches(
      compare(
        film((t) => (t < 0.8 ? lineup.slice(5) : lineup), 51),
        1
      ),
      area,
      false
    )
    matches(
      compare(
        film(
          (t) => (t < 0.8 ? lineup.map((p) => (p[1] === 'H' ? [...p.slice(0, 7), p[7] + 20, p[8]] : p)) : lineup),
          51
        ),
        1
      ),
      area,
      false
    )
  }
})

test('터치라인에서 두 상대가 정지 공을 두고 재개를 준비하면 오픈 플레이 수비로 세지 않는다', () => {
  const home = out([
    [20, 13],
    [19, 19],
    [18, 25],
    [16, 31],
    [15, 37],
    [17, 43],
    [17, 49],
    [19, 52],
    [24, 32],
    [26, 27]
  ])
  const players = [...home, keeper(), person(51, 21, 66.5), person(52, 22.7, 66.7), person(53, 36, 29)]
  const r = film(players, 51)
  for (const [i, f] of r.frames.entries()) {
    f.b[4] -= Math.sin(i) * 0.2
    f.b[5] -= 0.25 * Math.cos(i)
    if ([14, 16, 17].includes(i)) {
      f.b = []
      f.owner = null
    }
  }
  const paused = compare(r, 2)
  matches(paused, 'low', false)
  assert.match(paused.reason, /정지 공|재개/)
  assert.equal(
    teamStyleReview(r, empty(), 'H')().some((q) => q.style === 'low'),
    false
  )
  const merged = film((t) => players.filter((p) => t <= 1.6 || p[0] !== 52), 51)
  matches(compare(merged, 2), 'low', false)
  matches(compare(merged, 2.9), 'low')
  const moving = film(
    (t) => [...home, keeper(), person(51, 21 + t * 2.5, 66.5), person(52, 22.7 + t * 2.5, 66.7)],
    51
  )
  matches(compare(moving, 2), 'low')
  const pressure = film([...players, person(12, 21, 64)], 51)
  pressure.frames.forEach((f) => (f.p = f.p.filter((p) => p[0] !== 10)))
  matches(compare(pressure, 2), 'low')
})

test('최근 비교는 앞선 전개를 건너뛰어도 경계에 걸친 패스 연계와 늦은 판독을 유지한다', async () => {
  const { tacticSequences } = await import('../web/tactics.mjs')
  const people = [
    ...out([
      [25, 16],
      [33, 24],
      [38, 29]
    ]),
    person(51, 40, 43)
  ]
  const es = [],
    times = [0.2, 1.1, 2.5, 3.6, 4.2, 5.3, 6.4, 7.2, 7.8, 8.4]
  for (let i = 0; i < times.length; i++) {
    const a = times[i] + 0.5
    es.push(route(i % 2 ? 2 : 1, i % 2 ? 1 : 2, times[i], a, false, a + 0.1))
  }
  es[1].known = 8.65
  es.push({ type: 'shot', side: 'H', t: 9.3, known: 9.45, scene: 0, id: 'shot', track: 1 })
  const r = film(people, (t) => (times.filter((u) => t >= u + 0.5).length % 2 ? 2 : 1), es, 10)
  const full = tacticSequences(r, empty(), 10)
  assert.ok(full.length >= 2)
  assert.deepEqual(tacticSequences(r, empty(), 10, { since: 9.8 }), [])
  for (const [record, limit] of [
    [r, 10],
    [demo, 68],
    [kick, 53]
  ]) {
    for (let t = 0.7; t <= limit; t += 1.7) {
      const since = t - 3.3
      const expected = tacticSequences(record, empty(), t)
      const bounded = tacticSequences(record, empty(), t, { since })
      const recent = (cards) => cards.filter((c) => c.flows.some((q) => q.end >= since) || c.start >= since)
      assert.deepEqual(recent(bounded), recent(expected))
    }
  }
})
