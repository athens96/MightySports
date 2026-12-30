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

test('읽던 해설은 공 경로가 잠깐 불확실해도 끝까지 두고, 새 문장으로 바꾸지 않는다', (t) => {
  const { $, watch } = mounted(t, 'soccer')
  const cue = (time, extra) => ({
    t: time, at: time, start: time - 1, sport: 'soccer', scene: 1, side: 'H', priority: 1, facts: [],
    sides: [{ id: 'H', name: '블루' }, { id: 'A', name: '옐로' }],
    ...extra
  })
  const pass = { key: 'pass', phase: '패스 연결', good: '옆 동료가 각도를 열어 줬어요.' }
  const unsure = { key: 'exchange/bend', phase: '공 이동 확인', priority: 0, inconclusive: true, source: '판단 보류', next: '공이 휘어 왔어요. 경로를 더 볼게요.' }
  watch.update(2, (time) => cue(time, pass), { playing: true })
  watch.enter(false)
  assert.match($('watchComment').textContent, /각도를 열어/)
  for (let at = 2.2; at < 14; at += 0.2) {
    watch.update(at, (time) => cue(time, unsure), { playing: true })
    assert.doesNotMatch(tidy($('watchSpeech')) + tidy($('watchBrief')) + tidy($('watchPulse')), /휘어|공 이동 확인|판단 보류/)
    if (at < 4) assert.ok(!$('watchSpeech').hidden, '읽던 문장을 끊지 않습니다.')
  }
  assert.ok($('watchSpeech').hidden)
  assert.equal(tidy($('watchBrief')), waitingLine)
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
