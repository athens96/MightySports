// When the reader itself has not decided what a scene is, the viewer gets one
// short line and nothing else. That holds while playing, while paused, in the
// full window and on the desk below the picture.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { bb, foot, web, read, moduleAt } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'
import { waitingLine } from '../web/watch-lines.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { courtDemo } from '../web/court-demos.mjs'

const json = (dir, file) => JSON.parse(read(dir, file))
const { soccerReader } = await moduleAt(foot, 'commentary.mjs')
const { empty } = await moduleAt(foot, 'match.mjs')
const { setDirection } = await moduleAt(foot, 'progression.mjs')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')

function mounted(t, sport) {
  const dom = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  dom.window.HTMLCanvasElement.prototype.getContext = () => null
  const doc = dom.window.document
  const watch = createWatch({
    doc,
    sport,
    player: doc.querySelector('article'),
    stage: doc.querySelector('section'),
    seek: () => {}
  })
  t.after(() => dom.window.close())
  return { watch, window: dom.window, $: (id) => doc.getElementById(id) }
}
function visible(node) {
  if (node.nodeType === 3) return node.textContent
  if (node.hidden || ['SCRIPT', 'STYLE', 'SELECT', 'BUTTON', 'LABEL'].includes(node.tagName)) return ''
  return [...node.childNodes].map(visible).join(' ')
}
const tidy = (node) => visible(node).replace(/\s+/g, ' ').trim()

// A pass whose ball bent on the way, so the two contacts cannot be joined.
function bentPass() {
  const player = (id, x, y) => [id, id < 50 ? 'H' : 'A', 'player', x * 9, y * 9 - 16, x * 9 + 7, y * 9 + 4, x, y]
  const record = {
    fps: 10,
    info: { duration: 5 },
    settings: { start: 0, end: 5, home: 'H', away: 'A', skip: [] },
    projection: { method: 'tripod' },
    events: [{ type: 'pass', source: 'motion', side: 'H', id: 'v0', scene: 1, track: 1, other: 2, from: 1, t: 2.5, known: 2.6 }],
    frames: []
  }
  for (let i = 0; i <= 50; i++) {
    const t = i / 10
    const travel = Math.max(0, Math.min(1, (t - 1) / 1.5))
    const x = 28 + 28 * travel
    const y = 34 + (t > 1 && t < 2.5 ? 8 * Math.sin(((t - 1) * Math.PI) / 1.5) : 0)
    record.frames.push({
      scene: 1,
      period: '전반',
      map: true,
      state: 'play',
      owner: i <= 10 ? 1 : i >= 25 ? 2 : null,
      t,
      p: [
        player(1, 28, 34), player(2, 56, 34), player(3, 64 + Math.min(4, t) * 2.5, 40), player(4, 38, 48),
        player(5, 35, 14), player(6, 17, 24), player(7, 23, 47), player(8, 52, 64),
        player(51, 41, 24), player(52, 43, 40), player(53, 42, 53), player(54, 67, 28),
        player(55, 68, 47), player(56, 15, 14), player(57, 15, 48), player(58, 79, 19)
      ],
      b: [x * 9, y * 9, 0.7, 'expert', x, y]
    })
  }
  const edits = empty()
  setDirection(edits, record.settings, record.frames[0], 'H', 1)
  const reader = soccerReader()
  return (time, focus) => reader(record, edits, time, focus || 'H')
}

test('축구에서 패스 경로를 확인하지 못한 장면은 기다리는 문구만 보인다', (t) => {
  const full = bentPass()
  // How the teams stand can still be read without the ball. Leave that out to
  // see what is said when there is nothing else to go on.
  const reader = (time, focus) => ({ ...full(time, focus), playStory: undefined, layout: undefined })
  const unsure = reader(2.6)
  assert.ok(unsure.inconclusive && !unsure.passive && unsure.next, '판독기가 이 장면을 보류해야 합니다.')
  for (const playing of [true, false]) {
    const { $, watch } = mounted(t, 'soccer')
    watch.update(2.6, reader, { playing })
    assert.equal(tidy($('watchDeskScene')), '', '기본 모드의 해설 카드')
    assert.equal(tidy($('watchDeskWait')), waitingLine)
    watch.enter(false)
    for (const at of [2.7, 2.9, 3.1]) {
      assert.ok(reader(at).inconclusive, String(at))
      watch.update(at, reader, { playing, discontinuity: !playing })
      const when = (playing ? '재생 ' : '정지 ') + at
      assert.ok($('watchSpeech').hidden, when + ': ' + tidy($('watchSpeech')))
      assert.equal(tidy($('watchBrief')), waitingLine, when)
      assert.equal(tidy($('watchPulse')), '', when)
      assert.ok($('watchNow').disabled, when + ' 고정할 전술이 없습니다.')
    }
  }
})

test('공 경로를 몰라도 읽을 수 있는 선수 배치는 확인 안내 없이 전술로만 말한다', (t) => {
  const reader = bentPass()
  for (const playing of [true, false]) {
    const { $, watch } = mounted(t, 'soccer')
    watch.update(2.6, reader, { playing })
    watch.enter(false)
    watch.update(2.9, reader, { playing, discontinuity: !playing })
    const card = tidy($('watchBrief'))
    assert.match(card, /지금 전술.*패스 길 견제.*다음에 볼 곳/)
    assert.ok($('watchSpeech').hidden)
    assert.doesNotMatch(card + tidy($('watchPulse')) + tidy($('watchDesk')), /공 이동 확인|판단 보류|직접 패스/)
  }
})

// One readable play per sport, and the same scene once the reader holds back.
const holdBack = {
  soccer: [{ phase: '패스 연결', good: '옆 동료가 각도를 열어 줬어요.' }, { phase: '공 이동 확인', inconclusive: true, next: '공이 휘어 왔어요. 경로를 더 볼게요.' }],
  baseball: [{ phase: '투구와 스윙', good: '타자가 배트를 휘둘렀어요.' }, { phase: '타구 확인 중', next: '타구를 더 볼게요.' }],
  basketball: [{ phase: '픽앤롤', good: '막아 준 선수가 골밑으로 들어가요.' }, { phase: '공을 잡은 선수 확인 중', inconclusive: true, next: '공을 더 볼게요.' }],
  tennis: [{ phase: '크로스코트', good: '대각선으로 길게 보냈어요.' }, { phase: '타구 방향 미확인', inconclusive: true, next: '타구를 더 볼게요.' }]
}
const scene = (sport, time, extra) => ({
  t: time, at: time, start: time - 1, sport, scene: 1, side: 'H', priority: 1, facts: [],
  sides: [{ id: 'H', name: '블루' }, { id: 'A', name: '옐로' }],
  ...extra
})
// Both teams crowded into one half of the floor, seen from the side.
const crowded = (cue) => {
  const all = cue.sport === 'basketball' && (cue.board?.players || []).filter((p) => !p.estimated && !p.outside)
  const high = all && all.filter((p) => p.xy[1] > cue.board.size[1] / 2).length
  return all && all.length >= 8 && Math.max(high, all.length - high) / all.length >= 0.75
}
const cards = ($) =>
  ['watchSpeech', 'watchBrief', 'watchPulse'].map((id) => tidy($(id))).filter(Boolean).join(' / ')

for (const [sport, [play, unsure]] of Object.entries(holdBack))
  for (const playing of [true, false])
    test(`${sport}: 읽던 해설도 판단이 보류되면 바로 걷고 기다리는 문구만 남긴다 · ${playing ? '재생' : '정지'}`, (t) => {
      const { $, watch } = mounted(t, sport)
      watch.update(2, (time) => scene(sport, time, play), { playing: true })
      watch.enter(false)
      assert.ok(cards($).includes(play.good))
      for (let at = 2.1; at < 4; at += 0.1) {
        watch.update(at, (time) => scene(sport, time, { ...unsure, priority: 0 }), { playing })
        assert.equal(cards($), waitingLine, at.toFixed(1))
      }
      watch.leave()
      watch.update(4.1, (time) => scene(sport, time, { ...unsure, priority: 0 }), { playing })
      assert.equal(tidy($('watchDeskWait')), waitingLine)
      assert.ok($('watchDeskScene').hidden)
    })

// What each reader reports when it is missing the ball, a player or a link.
const missing = {
  soccer: ['패스 확인 중 · 중간 관측 부족', '대형 관측 중', '팀 구분 확인 중', '경기장 기준점 부족'],
  baseball: ['동작 확인 중'],
  basketball: ['공을 잡은 선수 확인 중', '선수 위치 확인 중'],
  tennis: ['선수 위치 확인 중']
}
for (const [sport, waits] of Object.entries(missing))
  for (const wait of waits)
    test(`${sport}: 근거를 놓친 그 순간부터 기다리는 문구만 보이고 지난 문장을 되살리지 않는다 · ${wait}`, (t) => {
      const [play] = holdBack[sport]
      const { $, watch } = mounted(t, sport)
      const step = (at, extra) => watch.update(at, (time) => scene(sport, time, extra), { playing: true })
      step(2, play)
      watch.enter(false)
      assert.ok(cards($).includes(play.good))
      for (const at of [2.1, 2.2, 2.4, 2.9]) {
        step(at, { wait, soft: true })
        assert.equal(cards($), waitingLine, String(at))
      }
      step(3, play)
      assert.ok(!cards($).includes(play.good))
      watch.leave()
      step(8, play)
      assert.ok(!$('watchDeskScene').hidden)
      step(8.1, { wait, soft: true })
      assert.equal(tidy($('watchDeskWait')), waitingLine)
      assert.ok($('watchDeskScene').hidden)
    })

test('두 줄도 근거를 놓친 순간 걷고 곧바로 다시 켜서 깜빡이지 않는다', (t) => {
  const { $, watch } = mounted(t, 'basketball')
  const calm = { phase: '하프코트 공격', priority: 0, passive: true }
  const step = (at, extra) => watch.update(at, (time) => scene('basketball', time, extra), { playing: true })
  step(1, calm)
  watch.enter(false)
  step(1.1, calm)
  assert.match(tidy($('watchBrief')), /지금 전술.*하프코트 공격/)
  step(1.2, { wait: '공을 잡은 선수 확인 중', soft: true })
  assert.equal(cards($), waitingLine)
  step(1.3, calm)
  assert.equal(tidy($('watchBrief')), waitingLine)
  step(2.6, calm)
  assert.match(tidy($('watchBrief')), /지금 전술.*하프코트 공격/)
  // A new major play is news, not a flicker.
  step(2.7, { wait: '공을 잡은 선수 확인 중', soft: true })
  assert.equal(cards($), waitingLine)
  step(2.8, { ...holdBack.basketball[0], priority: 2 })
  assert.match(cards($), /픽앤롤/)
  assert.doesNotMatch(cards($), new RegExp(waitingLine))
})

test('카드가 기다리는 동안 위쪽 표시만 따로 전술 이름을 말하지 않는다', (t) => {
  const { $, watch } = mounted(t, 'soccer')
  const play = { phase: '원투패스', priority: 2, good: '주고 다시 뛰었죠!' }
  const step = (at, extra) => watch.update(at, (time) => scene('soccer', time, extra), { playing: true })
  step(2, play)
  watch.enter(false)
  step(2.1, { wait: '팀 구분 확인 중', soft: true })
  step(2.2, play)
  assert.equal(cards($), waitingLine)
  assert.doesNotMatch(tidy($('watchStatus')), /원투패스/)
})

test('홈의 원투패스 예시에서 해설과 기다리는 문구가 짧게 번갈아 나오지 않는다', (t) => {
  const record = json(foot, 'demo.json')
  const reader = soccerReader()
  const edits = empty()
  const read = (time, focus) => reader(record, edits, time, focus)
  const { $, watch } = mounted(t, 'soccer')
  watch.update(19, read, { playing: true })
  watch.enter(false)
  const shown = []
  for (let i = 191; i < 226; i++) {
    watch.update(i / 10, read, { playing: true })
    const now = cards($)
    if (now === waitingLine) shown.at(-1)?.waiting ? shown.at(-1).ticks++ : shown.push({ waiting: true, ticks: 1 })
    else if (!shown.length || shown.at(-1).waiting) shown.push({ waiting: false, ticks: 1 })
    else shown.at(-1).ticks++
  }
  assert.ok(shown[0].ticks >= 15, '원투패스 해설')
  for (const { waiting, ticks } of shown.slice(1, -1)) assert.ok(ticks >= 8, (waiting ? '기다림 ' : '해설 ') + ticks / 10 + '초')
})

test('야구에서 확인한 투구가 끝나고 다음 투구를 기다리는 동안에는 읽던 문장을 끝까지 둔다', (t) => {
  const { $, watch } = mounted(t, 'baseball')
  const [play] = holdBack.baseball
  const step = (at, extra) => watch.update(at, (time) => scene('baseball', time, { plate: 'A', ...extra }), { playing: true })
  step(2, play)
  watch.enter(false)
  for (const at of [2.5, 3.4, 4.3, 5.2]) {
    step(at, { wait: '다음 동작 대기', soft: true })
    assert.match(cards($), /배트를 휘둘렀어요.*직전 장면/, String(at))
  }
  step(8.7, { wait: '다음 동작 대기', soft: true })
  assert.equal(cards($), waitingLine)
})

test('선수 배치 해설도 그 배치를 더 볼 수 없으면 기다리는 문구로 바꾼다', (t) => {
  const story = {
    shape: true, side: 'A', title: '삼각 지원', lead: '노란 팀 세 명이 삼각형으로 섰어요.',
    good: '왼쪽으로도 내줄 수 있어요.', caution: '둘이 붙으면 길이 줄어요.', ids: [3, 6, 7], from: 9.6
  }
  const lost = { wait: '대형 관측 중', soft: true, board: { players: [], size: [105, 68] } }
  const { $, watch } = mounted(t, 'soccer')
  for (let at = 10; at < 10.95; at += 0.1) watch.update(at, (time) => scene('soccer', time, { ...lost, playStory: story }), { playing: true })
  watch.enter(false)
  assert.match(cards($), /삼각형/)
  for (let at = 11; at < 14; at += 0.1) {
    watch.update(at, (time) => scene('soccer', time, lost), { playing: true })
    assert.equal(cards($), waitingLine, at.toFixed(1))
  }
  watch.update(15, (time) => scene('soccer', time, { ...lost, playStory: story }), { playing: true })
  assert.match(cards($), /삼각형/)
  watch.update(15.1, (time) => scene('soccer', time, { phase: '공 움직임 확인 중', inconclusive: true }), { playing: true })
  assert.equal(cards($), waitingLine)
})

test('판단 보류가 한순간이어도 두 줄과 기다리는 문구가 번갈아 깜빡이지 않는다', (t) => {
  const { $, watch } = mounted(t, 'basketball')
  const calm = { phase: '하프코트 공격', priority: 0, passive: true }
  const seen = []
  watch.update(1, (time) => scene('basketball', time, calm), { playing: true })
  watch.enter(false)
  for (let i = 0; i < 40; i++) {
    const cue = i % 5 === 4 ? holdBack.basketball[1] : calm
    watch.update(1.1 + i / 10, (time) => scene('basketball', time, cue), { playing: true })
    const now = tidy($('watchBrief'))
    if (now !== seen.at(-1)) seen.push(now)
  }
  assert.match(seen[0], /지금 전술/)
  assert.ok(seen.length <= 2, seen.join(' → '))
})

test('농구에서 공을 누가 잡았는지 모르면 실제로 한쪽에 몰린 배치만 말하고 아니면 기다린다', (t) => {
  const { $, watch } = mounted(t, 'basketball')
  const loose = (rows) => ({
    phase: '제어 확인 중', wait: '공을 잡은 선수 확인 중', soft: true,
    board: { size: [28, 15], players: rows.map((y, i) => ({ id: i, side: i % 2 ? 'A' : 'H', xy: [3 + i, y] })) }
  })
  const show = (time, rows) => {
    watch.update(time, (at) => scene('basketball', at, loose(rows)), { playing: false, discontinuity: true })
    return cards($)
  }
  watch.update(1, (at) => scene('basketball', at, loose([2, 13, 4, 11, 6, 9, 3, 12])), { playing: false })
  watch.enter(false)
  assert.equal(show(2, [2, 13, 4, 11, 6, 9, 3, 12]), waitingLine)
  assert.match(show(3, [2, 3, 4, 5, 3, 2, 4, 12]), /지금 전술.*한쪽에 몰려.*다음에 볼 곳.*반대편/)
  assert.equal(show(4, [2, 3, 4]), waitingLine)
})

test('저장된 경기를 통째로 돌려도 근거가 사라진 뒤에 지난 해설이 남지 않는다', (t) => {
  const court = (record) => {
    const history = new CourtHistory(record)
    return [record.sport, (time, focus) => courtWatch(history, time, focus), record.duration]
  }
  const record = json(foot, 'demo.json')
  const reader = soccerReader()
  const edits = empty()
  const matches = {
    축구: ['soccer', (time, focus) => reader(record, edits, time, focus), record.info.duration],
    농구: court(readCourt(json(web, 'court-teamtrack.json'))),
    테니스: court(readCourt(json(web, 'court-davis.json')))
  }
  for (const [name, [sport, read, end]] of Object.entries(matches)) {
    const { $, watch } = mounted(t, sport)
    watch.update(0, read, { playing: true })
    watch.enter(false)
    let checked = 0
    let answers = 0
    for (let i = 1; i < end * 10; i++) {
      const at = i / 10
      const cue = read(at, '')
      const held = cue.inconclusive || /확인 중|미확인|보류/.test(cue.phase || '')
      watch.update(at, read, { playing: true })
      if (cue.playStory?.shape || (!cue.wait && !held)) continue
      // The confirmed answer to an earlier question is not a guess. It carries
      // the time of the question and the time it was confirmed.
      if (!$('watchSpeech').hidden && /\d+:[\d.]+ → \d+:[\d.]+/.test($('watchBasis').textContent)) {
        answers++
        continue
      }
      if (crowded(cue)) continue
      checked++
      assert.equal(cards($), waitingLine, `${name} ${at.toFixed(1)}초`)
    }
    if (name !== '테니스') assert.ok(checked > 10, name)
    assert.equal(answers > 0, name === '축구', name)
    // Stopping on any of those moments says no more than playing through it.
    const still = mounted(t, sport)
    still.watch.update(0, read, { playing: false })
    still.watch.enter(false)
    for (let at = 0.2; at < end; at += 0.4) {
      const cue = read(at, '')
      still.watch.update(at, read, { playing: false, discontinuity: true })
      if (cue.playStory?.shape || !(cue.wait || cue.inconclusive || /확인 중|미확인|보류/.test(cue.phase || ''))) continue
      if (crowded(cue)) continue
      assert.equal(cards(still.$), waitingLine, `${name} 정지 ${at.toFixed(1)}초`)
    }
  }
})

test('네 종목의 저장된 경기에서 재생 중에도 멈춘 화면에도 확인 중이라는 말이 나오지 않는다', (t) => {
  const court = (record) => {
    const history = new CourtHistory(record)
    return [record.sport, (time, focus) => courtWatch(history, time, focus), record.duration]
  }
  const soccer = (file) => {
    const record = json(foot, file)
    const reader = soccerReader()
    const edits = empty()
    return ['soccer', (time, focus) => reader(record, edits, time, focus), record.info.duration]
  }
  const practice = json(bb, '../../docs/broadcast/practice.json')
  const matches = {
    '축구 예시': soccer('demo.json'),
    '축구 프리킥': soccer('kick.json'),
    '야구 타석': ['baseball', diamondWatch({ ...practice, practice: true, actions: practice.analysis.vision.events }), practice.sourceMs / 1000],
    '농구 경기': court(readCourt(json(web, 'court-teamtrack.json'))),
    '테니스 복식 경기': court(readCourt(json(web, 'court-davis.json'))),
    '테니스 단식': court(courtDemo('tennis', 'singles'))
  }
  const unsure = /확인 중|미확인|확인하고 있|판단 보류|더 볼게요|공 이동 확인/
  for (const [name, [sport, reader, end]] of Object.entries(matches))
    for (const playing of [true, false]) {
      const { $, watch } = mounted(t, sport)
      watch.update(0, reader, { playing })
      watch.enter(false)
      for (let at = 0.3; at < end; at += 0.3) {
        watch.update(at, reader, { playing, discontinuity: !playing })
        for (const id of ['watchSpeech', 'watchBrief', 'watchPulse', 'watchStatus', 'watchMini'])
          assert.doesNotMatch(tidy($(id)), unsure, [name, playing ? '재생' : '정지', at.toFixed(1), id].join(' '))
      }
      // The same card in the normal layout, below the picture.
      watch.leave()
      for (let at = 0.3; at < end; at += 0.7) {
        watch.update(at, reader, { playing: false, discontinuity: true })
        for (const id of ['watchDeskScene', 'watchDeskWait'])
          assert.doesNotMatch(tidy($(id)), unsure, [name, '기본 모드', at.toFixed(1), id].join(' '))
      }
    }
})

test('두 줄은 서로 다른 말을 한다. 같은 문장을 지금 전술과 다음에 볼 곳에 겹쳐 쓰지 않는다', (t) => {
  const soccer = (file) => {
    const record = json(foot, file)
    const reader = soccerReader()
    const edits = empty()
    return ['soccer', (time, focus) => reader(record, edits, time, focus), record.info.duration]
  }
  const practice = json(bb, '../../docs/broadcast/practice.json')
  const history = new CourtHistory(readCourt(json(web, 'court-teamtrack.json')))
  const matches = {
    '축구 예시': soccer('demo.json'),
    '축구 프리킥': soccer('kick.json'),
    '야구 타석': ['baseball', diamondWatch({ ...practice, practice: true, actions: practice.analysis.vision.events }), practice.sourceMs / 1000],
    '농구 경기': ['basketball', (time, focus) => courtWatch(history, time, focus), history.record.duration]
  }
  const sentences = (text) => text.split(/(?<=[.?!])\s+/).map((s) => s.trim()).filter((s) => s.length > 8)
  for (const [name, [sport, reader, end]] of Object.entries(matches))
    for (const playing of [true, false]) {
      const { $, watch } = mounted(t, sport)
      watch.update(0, reader, { playing })
      watch.enter(false)
      for (let at = 0.3; at < end; at += 0.3) {
        watch.update(at, reader, { playing, discontinuity: !playing })
        for (const ids of [['watchNowLine', 'watchComment', 'watchAngle', 'watchNextLine'], ['watchBriefLine', 'watchBriefAngle']]) {
          const seen = new Set()
          for (const line of ids.filter((id) => !$(id).closest('[hidden]')).flatMap((id) => sentences($(id).textContent.replace(/^(좋은 점|주의할 점) · /, '')))) {
            assert.ok(!seen.has(line), [name, playing ? '재생' : '정지', at.toFixed(1), line].join(' '))
            seen.add(line)
          }
        }
      }
    }
})

test('코트나 경기장 선을 못 잡은 장면에서도 무엇을 찾았는지 대신 기다리는 문구를 쓴다', (t) => {
  // The same matches as a camera that never shows enough lines to place them.
  const unmapped = (record, [width, height]) => {
    const on = (p) => p && { ...p, u: p.x / width, v: p.y / height }
    const frames = record.frames.map((f) => ({ ...f, status: 'unmapped', players: f.players.map(on), ball: on(f.ball) }))
    const history = new CourtHistory({ ...record, frames })
    return [record.sport, (time, focus) => courtWatch(history, time, focus)]
  }
  const demo = json(foot, 'demo.json')
  const flat = {
    ...demo,
    frames: demo.frames.map((f) => ({ ...f, map: false, p: f.p.map((p) => p.slice(0, 7)), b: f.b?.slice(0, 4) }))
  }
  const reader = soccerReader()
  const edits = empty()
  const matches = {
    농구: unmapped(readCourt(json(web, 'court-teamtrack.json')), [28.65, 15.24]),
    '테니스 복식': unmapped(readCourt(json(web, 'court-davis.json')), [23.77, 10.97]),
    축구: ['soccer', (time, focus) => reader(flat, edits, time, focus)]
  }
  const detection = /선수 \d+명|공의 움직임을|화면 기준으로|위치만 보여요|경기장 선이|탐색|기준점|· 공$/
  for (const [name, [sport, read]] of Object.entries(matches)) {
    const { $, watch, window } = mounted(t, sport)
    let waited = 0
    for (const active of [false, true]) {
      watch.update(0.1, read, { playing: true, discontinuity: true })
      if (active) watch.enter(false)
      for (let at = 0.3; at < 16; at += 0.3) {
        watch.update(at, read, { playing: true })
        for (const id of active ? ['watchSpeech', 'watchBrief', 'watchPulse', 'watchStatus', 'watchMapCaption'] : ['watchDeskScene', 'watchDeskWait'])
          if (!$(id).closest('[hidden]')) assert.doesNotMatch(tidy($(id)), detection, [name, at.toFixed(1), id].join(' '))
        if (!active && !$('watchDeskWait').hidden) {
          waited++
          assert.equal(tidy($('watchDeskWait')), waitingLine, name + ' ' + at.toFixed(1))
        }
      }
    }
    assert.ok(waited, name + ' 기다리는 장면')
    // The reason is still there for the viewer who asks for it.
    watch.leave()
    $('watchLayoutStatus').checked = true
    $('watchLayoutStatus').dispatchEvent(new window.Event('change', { bubbles: true }))
    let reason = ''
    for (let at = 0.3; at < 16 && !reason; at += 0.3) {
      watch.update(at, read, { playing: true })
      reason = tidy($('watchDeskReason'))
    }
    assert.ok(reason, name + ' 인식 상태')
  }
})

test('복식에서 파트너가 화면 밖이면 보이는 선수의 자리를 말하고, 뒤에 선 선수를 네트 앞이라고 하지 않는다', (t) => {
  const history = new CourtHistory(readCourt(json(web, 'court-davis.json')))
  let back = 0
  for (let i = 0; i <= 160; i++) {
    const now = i / 10
    const frame = history.frames.filter((f) => f.t <= now + 0.001).at(-1)
    const cue = courtWatch(history, now, '')
    const pair = frame.players.filter((p) => p.side === cue.side && Number.isFinite(p.x))
    if (!cue.passive || pair.length !== 1) continue
    assert.doesNotMatch(cue.phase, /확인 중/, `${now}초`)
    if (Math.abs(pair[0].x - 23.77 / 2) < 5) continue
    back++
    assert.doesNotMatch(cue.phase + ' ' + cue.next, /네트 앞|네트 근처/, `${now}초`)
  }
  assert.ok(back > 5)

  // The home example opens here, paused.
  const { watch, $ } = mounted(t, 'tennis')
  const reader = (time, focus) => courtWatch(history, time, focus)
  watch.update(0, reader, { playing: false })
  watch.enter(false)
  watch.update(0, reader, { playing: false, discontinuity: true })
  assert.match($('watchPhase').textContent, /베이스라인/)
  assert.match(tidy($('watchBroadcast')), /지금 전술.*베이스라인.*다음에 볼 곳.*발이 먼저/)
  assert.doesNotMatch(tidy($('watchBroadcast')), /확인 중|네트 앞/)
})

test('미니 전술판 아래 글에는 위치를 잰 방법 대신 추정이라는 사실만 남긴다', (t) => {
  const record = json(foot, 'demo.json')
  const reader = soccerReader()
  const edits = empty()
  const read = (time, focus) => reader(record, edits, time, focus)
  const { $, watch, window } = mounted(t, 'soccer')
  const captions = () => {
    const seen = new Set()
    for (let at = 0.5; at < record.info.duration; at += 0.5) {
      watch.update(at, read, { playing: false, discontinuity: true })
      seen.add(tidy($('watchMapCaption')))
    }
    return [...seen].join('\n')
  }
  watch.update(0.1, read, { playing: false })
  watch.enter(false)
  const plain = captions()
  assert.doesNotMatch(plain, /투영|보정/)
  assert.match(plain, /^위치 추정$/m)
  assert.match(plain, /^위치 추정 · 점선은 후보$/m)
  $('watchLayoutStatus').checked = true
  $('watchLayoutStatus').dispatchEvent(new window.Event('change', { bubbles: true }))
  assert.match(captions(), /자동 투영|경기장 선 보정/)
})
