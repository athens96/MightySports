import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { soccerMotion, soccerReader } from '../web/commentary.mjs'
import { empty } from '../web/match.mjs'
import { transitionDemo, wingDemo } from '../web/transition-demo.mjs'
import { currentSelection } from '../../web/watch.mjs'
import { liveBrief } from '../../web/watch-mini.mjs'

const demo = JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url), 'utf8'))
const view = (r, t, side = '', ed = empty()) => soccerReader()(r, ed, t, side)
const line = (c, level = 'all', end = '') => {
  const text = {}
  liveBrief(
    () => ({}),
    (id, s) => (text[id] = s),
    true,
    c,
    'soccer',
    level,
    end
  )
  return [text.BriefTitle, text.BriefDetail, text.BriefLine].filter(Boolean).join(' ')
}

function shape(image = false) {
  const r = transitionDemo()
  r.events = []
  r.frames = r.frames.slice(0, 35)
  r.settings = { ...r.settings, start: 0, end: 3.5, home: '청팀', away: '백팀', skip: [] }
  Object.assign(r.info, { source: 'screen', sampleWidth: 960, sampleHeight: 540 })
  if (image) delete r.projection
  const player = (id, s, x, y) => {
    const u = 12 * x - 120,
      v = y * 5 + 112
    const box = [id, s, 'player', u - 9, v - 48, u + 9, v]
    return image ? box : [...box, x, y]
  }
  for (const f of r.frames) {
    f.map = !image
    f.state = 'play'
    f.owner = null
    f.b = []
    f.p = [
      player(1, 'H', 38, 31),
      player(2, 'H', 44, 26),
      player(3, 'H', 50, 33),
      player(4, 'A', 41, 34),
      player(5, 'A', 48, 29),
      player(6, 'A', 74, 32)
    ]
  }
  return r
}

const technical = /대형 관측 중|기준점|측정|보정|위치만|오차|선수 위치 확인|추적 번호/
test('공이 사라져도 양 팀의 반복된 배치에서 실제 선택지와 위험을 함께 짚는다', () => {
  const r = shape()
  const cue = view(r, 1.2, 'H')
  assert.ok(cue.playStory)
  assert.ok(cue.playStory.good && cue.playStory.caution)
  assert.match(line(cue), /수비|견제|중앙|측면|간격|지원|통로/)
  assert.doesNotMatch(line(cue), technical)
  assert.doesNotMatch(line(cue), /공을 빼앗|패스 성공|점유하고|골을/)
  assert.ok(!cue.board?.owner)
  assert.deepEqual(r.events, [])
})

test('경기장 좌표가 없어도 화면 안의 선수 관계를 해설하고 실제 거리와 성공은 단정하지 않는다', () => {
  const r = shape(true)
  const c = view(r, 1.2)
  assert.ok(c.playStory?.lead)
  assert.equal(c.playStory.screen, true)
  assert.match(line(c), /간격|삼각|지원|길|사이|동료|견제/)
  assert.doesNotMatch(line(c), technical)
  assert.doesNotMatch(line(c), /\d+\s*m|성공했|소유했|포메이션|공을 뺏/)
  assert.equal(c.board?.owner, undefined)
  assert.match(line(c, 'key'), /핵심만/)
  assert.doesNotMatch(line(c, 'all', '경기 끝'), /삼각|패스 길/)
})

test('제외, 끊김, 장면 전환과 한 장의 배치만으로 작전을 단정하지 않는다', () => {
  for (const image of [true, false]) {
    for (const mutate of [
      (r) => {
        r.frames[12].state = 'off'
      },
      (r) => {
        r.frames[12].scene = 9
      },
      (r) => {
        r.frames[11].state = 'gap'
      },
      (r) => {
        r.frames[12].p = []
      },
      (r) => {
        r.settings.skip = [[1.03, 1.25]]
      }
    ]) {
      const r = shape(image)
      mutate(r)
      assert.ok(!view(r, 1.2).playStory)
    }
    assert.ok(!view(shape(image), 0).playStory)
  }
})

test('원투패스와 오버래핑 해설은 장비 상태보다 전개의 장단점을 우선한다', () => {
  const cue = view(demo, 19.8)
  assert.match(line(cue), /원투패스/)
  assert.match(line(cue), /주고|돌려|뛰/)
  assert.doesNotMatch(line(cue), technical)
  const run = view(wingDemo(), 2.2)
  assert.match(line(run), /오버래핑/)
  assert.match(line(run), /옆|밖|바깥/)
})

test('선 보정이 불안정한 자동 투영에서는 실제 위치 대신 영상 속 상대 간격만 쓴다', () => {
  const r = shape()
  delete r.projection
  for (const f of r.frames) {
    delete f.calibrated
    delete f.fieldLines
    delete f.overhead
  }
  const c = view(r, 1.2)
  assert.equal(c.playStory?.screen, true)
  assert.doesNotMatch(line(c), /중앙|골문|실제|기준점|[0-9]m/)
  for (const f of r.frames) for (const p of f.p) p.splice(7, 2, 104 - p[7], 60 - p[8])
  assert.equal(view(r, 1.2).playStory.lead, c.playStory.lead)
})

test('좁혀 오는 상대와 지원을 짚되, 카메라 이동만으로 압박을 만들지 않는다', () => {
  const r = shape()
  for (const f of r.frames) {
    f.p = f.p.filter((p) => [1, 3, 4, 6].includes(p[0]))
    const a = f.p[2]
    a[7] = 46 - 5 * f.t
    a[8] = 31.6
    f.p[1][1] = f.t % 0.2 > 0.05 ? 'H' : 'A'
    f.p[3][8] = 60
  }
  const c = view(r, 1.2, 'H')
  assert.match(c.playStory?.title || '', /좁|압박|견제/)
  assert.match(c.playStory?.lead || '', /좁|붙|가까/)
  const picture = shape(true)
  for (const f of picture.frames)
    for (const p of f.p) {
      p[3] += 15 * f.t
      p[5] += 15 * f.t
    }
  assert.doesNotMatch(view(picture, 1.2).playStory?.lead || '', /좁아|빠르게|따라붙|다가/)
})

test('확인한 쪽에서만 슈팅을 설명하고 득점 자막을 미리 누설하지 않는다', () => {
  const shot = view(demo, 9.1)
  assert.match(line(shot), /중앙.*슈팅 후보/)
  assert.doesNotMatch(line(shot), /득점|KELLY|선제골/)
  const goal = view(demo, 13.2)
  assert.match(line(goal), /중앙.*득점 확인.*KELLY/)
  assert.match(goal.playStory.good, /양쪽/)
  const unknown = view(demo, 38.3)
  assert.match(unknown.good, /WALKER.*골문/)
  assert.doesNotMatch(unknown.good, /직접|크로스|패스|공을 찼|원투|돌파/)
  assert.equal(unknown.playStory.neutral, true)
  assert.equal(view(demo, 55.6).playStory.steps.join(' '), '득점 확인')
  assert.match(view(demo, 67.4).playStory.steps.join(' '), /멈춘 공.*슈팅 후보/)
})

function screenReplay() {
  const r = structuredClone(demo)
  delete r.projection
  r.info.source = 'screen'
  for (const f of r.frames) {
    f.map = false
    f.p = f.p.map((p) => p.slice(0, 7))
    f.b = f.b.slice(0, 4)
    delete f.calibrated
    delete f.fieldLines
  }
  return r
}

test('경기장 좌표 없이도 실제 골대와 공을 함께 따라가 슈팅 후보와 나중에 뜬 득점을 나눈다', () => {
  const r = screenReplay()
  assert.ok(!view(r, 34.9).playStory?.attempt)
  const attempt = view(r, 35.1)
  assert.ok(attempt.playStory?.attempt)
  assert.equal(attempt.playStory.screen, true)
  assert.match(line(attempt), /골문|골대/)
  assert.doesNotMatch(line(attempt), /득점|골인|WALKER|[0-9]m/)
  const result = view(r, 38.3)
  assert.match(line(result), /골문.*득점 확인.*WALKER/)
  assert.equal(result.playStory.neutral, true)
  assert.ok(!result.leadIn)
  for (const change of [
    (f) => {
      delete f.posts
    },
    (f) => {
      f.b[3] = 'flow'
    },
    (f) => {
      f.b[0] = f.posts[0] + 0.45 * (f.posts[2] - f.posts[0])
    }
  ]) {
    const broken = screenReplay()
    for (const f of broken.frames) if (f.t >= 34 && f.t <= 35 && f.b.length) change(f)
    assert.ok(!view(broken, 35.1).playStory?.attempt)
    assert.equal(view(broken, 38.3).playStory.steps.join(' '), '득점 확인')
  }
})

test('소유가 보이지 않아도 공이 실제로 바꾼 통로와 양 팀의 대응을 설명한다', () => {
  for (const [y0, y1, expect] of [
    [12, 32, /측면에서 중앙/],
    [36, 14, /중앙에서 측면/],
    [17, 48, /반대편/]
  ]) {
    const r = shape()
    for (const f of r.frames) {
      const y = y0 + (y1 - y0) * Math.min(1, f.t / 1.2)
      f.b = [440, y * 5 + 112, 0.8, 'expert', 66, y]
    }
    const c = view(r, 1.2)
    assert.ok(!c.board?.owner)
    assert.match(c.playStory.title, expect)
    assert.ok(c.playStory.good && c.playStory.caution)
    assert.equal(c.playStory.side, undefined)
    assert.doesNotMatch(line(c), /성공|패스했|소유했|동점골|점유|청팀|백팀/)
    for (const f of r.frames) f.b[3] = 'flow'
    assert.doesNotMatch(line(view(r, 1.2)), expect)
  }
})

test('같은 구역에 모여 있어도 팀을 정하지 않은 일대일 장면은 한 팀의 전술로 부르지 않는다', () => {
  const r = shape()
  for (const f of r.frames) {
    f.p = f.p.filter((p) => [1, 3, 4, 6].includes(p[0]))
    f.p[1][7] = 7
    f.p[1][8] = 20
    f.p[3][7] = 82
    f.p[3][8] = 24
  }
  const neutral = view(r, 1.2)
  assert.match(neutral.playStory?.title || '', /간격|견제/)
  assert.equal(neutral.playStory.side, undefined)
  assert.equal(view(r, 1.2, 'A').playStory.side, 'A')
})

test('지금 전술에서 설명에 사용한 선수만 연결하고 공·소유·이벤트는 바꾸지 않는다', () => {
  for (const image of [false, true]) {
    const r = shape(image),
      c = view(r, 1.2, 'H')
    const raw = structuredClone(c.board),
      active = currentSelection(c)
    assert.ok(active.passive)
    assert.deepEqual(
      active.board.pins.map((p) => p.id),
      c.playStory.ids
    )
    assert.ok(active.board.lines.length)
    assert.ok(active.facts.some((f) => f.includes('패스') && f.includes('선')))
    assert.ok(!active.board.owner)
    assert.deepEqual(c.board, raw)
    assert.deepEqual(r.events, [])
    assert.equal(!!active.board.screen, image)
    if (image) assert.deepEqual(soccerMotion(r, empty(), active).at(-1).board.lines, active.board.lines)
  }
  const r = shape()
  delete r.projection
  for (const f of r.frames) {
    delete f.fieldLines
    delete f.calibrated
    delete f.overhead
  }
  const active = currentSelection(view(r, 1.2))
  assert.ok(active.board.screen)
  const frames = soccerMotion(r, empty(), active)
  assert.equal(frames.at(-1)?.board.lines.length, 1)
  assert.ok(active.board.lines.length)
  assert.doesNotMatch(active.facts.join(' '), /\dm|진행 방향/)
})

test('오버래핑, 동반 압박, 폭 축소의 이점과 위험은 서로 다른 장면에 맞춰 설명한다', () => {
  const wide = view(wingDemo(), 2.2)
  assert.match(wide.playStory.good, /바깥/)
  assert.match(wide.playStory.caution || '', /뒤|공간/)
  assert.match(wide.playStory.style || '', /포지셔널 플레이/)
  assert.match(line(wide), /포지셔널 플레이/)
  const back = view(wingDemo(), 10.2)
  assert.match(back.playStory.caution || '', /안쪽|중앙/)
  const push = view(transitionDemo(), 2.8)
  assert.match(push.playStory.good, /둘|좁혀/)
  assert.match(push.playStory.caution || '', /압박|뒤/)
  const narrow = view(demo, 2.3)
  assert.match(narrow.playStory.good || '', /중앙|안쪽/)
  assert.match(narrow.playStory.caution || '', /측면|바깥/)
  assert.doesNotMatch(narrow.playStory.caution, /내줬어요|실패했어요/)
  assert.doesNotMatch(line(narrow), technical)
})

test('추적 번호가 계속 바뀌어도 양 팀이 함께 몰린 구역은 중립적으로 읽는다', () => {
  for (const image of [true, false]) {
    const r = shape(image)
    for (const [i, f] of r.frames.entries()) for (const p of f.p) p[0] += i * 10
    const c = view(r, 1.2)
    assert.equal(c.playStory?.collective, true)
    assert.equal(c.playStory.side, undefined)
    assert.match(c.playStory.lead, /모여|몰려|밀집/)
    assert.match(c.playStory.good, /바깥|돌리|옆으로/)
    assert.ok(c.playStory.caution)
    assert.doesNotMatch(line(c), /우세|차단했|공을 빼앗|성공|인식|확인 중|소유|T\d/)
    assert.ok(!c.playStory.links)
    assert.equal(c.playStory.screen, image)
    for (const p of r.frames[11].p) p[1] = 'H'
    assert.ok(!view(r, 1.2).playStory?.collective)
  }
})

function partialGoal(rising = false, mirror = false) {
  const r = shape(true)
  const k = r.frames[10]
  const end = rising ? 1.4 : 1.5
  r.events = [
    { type: 'score', source: 'caption', score: [0, 0], t: 0.1, known: 0.3, id: 'first', side: '?' },
    { type: 'shot', source: 'motion', side: '?', t: 1, known: end, id: 'air', scene: k.scene },
    { type: 'goal', source: 'caption', side: 'A', score: [0, 1], t: 2.3, known: 2.5, id: 'goal' }
  ]
  const flip = (x) => (mirror ? 960 - x : x)
  for (const f of r.frames) {
    f.scene = k.scene
    f.period = '전반'
    const i = Math.round((f.t - 1) * 10)
    if (i < 0 || f.t > end) continue
    const shift = 3 * i,
      side = mirror ? 105 : 0
    if (rising) {
      f.posts = [flip((mirror ? 390 : 210) + shift), 160, flip((mirror ? 210 : 390) + shift), 160, 72, side]
      f.b = [flip(120 + shift + i * 38), 180 - i * 19, i < 3 ? 0.45 : 0.13, i < 3 ? 'expert' : 'air']
    } else {
      f.corner = [flip(215 + shift), 34, 134, side]
      f.b = [flip(425 + shift - 50 * i), 150 - i * 5, 0.41, 'expert']
    }
  }
  return r
}
test('기둥 하나만 보이는 장면과 골문 쪽으로 뜨는 공은 카메라 이동을 빼고 설명한다', () => {
  for (const rising of [false, true])
    for (const mirror of [false, true]) {
      const r = partialGoal(rising, mirror)
      const t = r.events[1].known
      const action = view(r, t)
      assert.ok(action.playStory?.attempt)
      assert.equal(action.playStory.side, undefined)
      assert.match(action.playStory.lead, rising ? /떠오|올라|높게/ : /기둥/)
      assert.doesNotMatch(line(action), /득점|골인|청팀|백팀|몇 미터|[0-9]m/)
      assert.ok(!view(r, t - 0.01).playStory?.attempt)
      const goal = view(r, 2.5)
      assert.match(goal.playStory.steps.join(' '), /슈팅 후보.*득점 확인/)
      assert.equal(goal.playStory.neutral, true)
      assert.doesNotMatch(goal.good, /결승골|어시스트|헤더|직접 넣|골라인을 넘/)
      for (const mutate of [
        (f) => {
          f.b[0] = rising ? f.posts[0] - 70 : f.corner[0] + 60
        },
        (f) => {
          f.b[3] = 'air'
        },
        (f) => {
          f.b[3] = 'flow'
        },
        (f) => {
          if (f.t === 1.2) f.scene = 22
        },
        (f) => {
          if (f.t === 1.2) f.ballReviewed = true
        },
        (f) => {
          if (f.t === 1.2) (f.posts || f.corner)[rising ? 5 : 3] = mirror ? 0 : 105
        }
      ]) {
        const broken = structuredClone(r)
        for (const f of broken.frames) if (f.b.length) mutate(f)
        assert.ok(!view(broken, t).playStory?.attempt, String(mutate))
        assert.deepEqual(view(broken, 2.5).playStory?.steps, ['득점 확인'])
      }
    }
})
test('보정된 장면에서도 누가 찼는지 모르는 공의 방향은 득점보다 먼저 중립적으로 보여 준다', () => {
  const c = view(demo, 35.1)
  assert.ok(c.playStory?.attempt)
  assert.ok(c.playStory.neutral)
  assert.equal(c.side, undefined)
  assert.match(c.playStory.lead, /골문/)
  assert.doesNotMatch(line(c), /득점|WALKER|골인/)
  assert.ok(!view(demo, 34.9).playStory?.attempt)
  assert.ok(!view(demo, 52.3).playStory?.attempt)
})

test('선수와 골대가 모두 불분명한 자동 좌표만으로 공의 골문 방향을 단정하지 않는다', () => {
  const r = structuredClone(demo)
  for (const f of r.frames) {
    delete f.posts
    delete f.corner
    delete f.fieldLines
    delete f.calibrated
  }
  assert.ok(!view(r, 35.1).playStory?.attempt)
  assert.deepEqual(view(r, 38.3).playStory.steps, ['득점 확인'])
  r.projection = { method: 'tripod' }
  assert.ok(view(r, 35.1).playStory?.attempt)
  r.frames.find((f) => f.t === 35.5).state = 'off'
  assert.ok(!view(r, 35.9).playStory?.attempt)
  assert.deepEqual(view(r, 38.3).playStory.steps, ['득점 확인'])
})
