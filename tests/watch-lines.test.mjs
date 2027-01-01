// Every sport answers the same two questions beside the mini pitch: what is
// being played now, and where to look next. These run the saved matches that
// ship with the app, so a change in any reader that breaks the pair shows here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { bb, foot, web, read, moduleAt } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'
import { broadcastWait, defenceShift, publicWait, rowNames, steadyRead, tacticRead, waitingLine } from '../web/watch-lines.mjs'
import { moments } from '../web/moments.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { courtDemo } from '../web/court-demos.mjs'

const json = (dir, file) => JSON.parse(read(dir, file))
const { soccerReader } = await moduleAt(foot, 'commentary.mjs')
const { empty } = await moduleAt(foot, 'match.mjs')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')

// Anything that describes the analyser instead of the match.
const detection = /\d명|인식|감지|추적|미확인|확인 중|관측|좌표|신뢰도|공 후보|공 위치 추정|모델/

const court = (record) => {
  const history = new CourtHistory(record)
  return { sport: record.sport, end: record.duration, read: (t) => courtWatch(history, t, '') }
}
const saved = {
  soccer() {
    const record = json(foot, 'demo.json')
    const reader = soccerReader()
    const edits = empty()
    return { sport: 'soccer', end: record.info.duration, read: (t) => reader(record, edits, t, '') }
  },
  baseball() {
    const record = json(bb, '../../docs/broadcast/practice.json')
    const reader = diamondWatch({ ...record, practice: true, actions: record.analysis.vision.events })
    return { sport: 'baseball', end: record.sourceMs / 1000, read: (t) => reader(t, '') }
  },
  basketball: () => court(readCourt(json(web, 'court-teamtrack.json'))),
  tennis: () => court(readCourt(json(web, 'court-davis.json')))
}

function readings(match, from = 0, to = match.end) {
  const out = []
  let held = null
  for (let t = from; t < to; t += 0.1) {
    const cue = match.read(t)
    held = steadyRead(cue, match.sport, held, true)
    out.push({ t, cue, read: held?.read ?? null })
  }
  return out
}

test('네 종목의 저장된 경기는 모두 지금 전술과 다음에 볼 곳을 함께 말한다', () => {
  assert.deepEqual(rowNames, { now: '지금 전술', next: '다음에 볼 곳' })
  const subject = {
    soccer: [/압박|수비/, /패스 길|패스|공을 준 선수/],
    baseball: [/타자/, /송구|던지|첫발/],
    basketball: [/쏠렸|몰리면/, /반대편에 혼자 남은 동료|수비가 늦는 자리/],
    tennis: [/타구|대각선|옆줄/, /돌아오/]
  }
  for (const [sport, open] of Object.entries(saved)) {
    const shown = readings(open()).filter((x) => x.read)
    assert.ok(shown.length > 20, sport + '의 해설이 너무 적습니다: ' + shown.length)
    for (const { t, read } of shown) {
      assert.ok(read.title && read.now, sport + ' ' + t.toFixed(1))
      if (read.title !== '경기 종료') assert.ok(read.next, sport + ' ' + read.title)
      assert.doesNotMatch([read.title, read.now, read.next].join(' '), detection, sport + ' ' + t.toFixed(1))
    }
    const [now, next] = subject[sport]
    assert.ok(shown.some((x) => now.test(x.read.now)), sport + '의 지금 전술')
    assert.ok(shown.some((x) => next.test(x.read.next)), sport + '의 다음에 볼 곳')
  }
})

test('첫 예시는 핵심 움직임 직전에 열리고 그 장면의 전술을 두 줄로 짚는다', async () => {
  assert.deepEqual(
    moments.map((m) => [m.sport, m.play]),
    [
      ['soccer', '원투패스'],
      ['baseball', '타격 후 1루 출발'],
      ['basketball', '픽앤롤'],
      ['tennis', '직선 타구 뒤 복귀']
    ]
  )
  const expected = {
    soccer: [/원투/, /./],
    baseball: [/타자 출발/, /베이스로 던지는지/],
    basketball: [/픽앤롤/, /골밑|반대편/],
    tennis: [/다운더라인/, /가운데로 돌아/]
  }
  for (const moment of moments) {
    const { sport, t, key } = moment
    const match = moment.view === 'scene' ? court(readCourt(await openScene(sport, moment.id))) : saved[sport]()
    assert.ok(key - t >= 1 && key - t <= 3, sport + ' 예시는 핵심 직전부터 재생해야 합니다.')
    assert.ok(key < match.end)
    const before = readings(match, t, key - 0.3).filter((x) => x.read)
    const [title, next] = expected[sport]
    const around = readings(match, t, key + 0.8).filter((x) => x.t >= key - 0.3 && x.read)
    const hit = around.find((x) => title.test(x.read.title))
    assert.ok(hit, sport + ': ' + around.map((x) => x.read.title).join(', '))
    assert.match(hit.read.next, next, sport)
    assert.ok(!before.slice(0, 5).some((x) => title.test(x.read.title)), sport + '는 전술이 이미 끝난 뒤에 열립니다.')
  }
})

test('농구는 공 쪽 수비 쏠림과 반대편 빈자리를, 테니스는 친 선수의 복귀 위치를 잰다', () => {
  const player = (id, side, x, y) => ({ id, side, xy: [x, y] })
  const board = {
    size: [28.65, 15.24],
    owner: 'a1',
    ball: [8, 3],
    players: [
      player('a1', 'A', 8, 3),
      player('a2', 'A', 7, 13),
      player('b1', 'B', 7, 4),
      player('b2', 'B', 6, 5),
      player('b3', 'B', 5, 6),
      player('b4', 'B', 4, 5)
    ]
  }
  assert.deepEqual(defenceShift({ board }), { shifted: true, open: 'a2' })
  const cue = { t: 3, scene: 1, side: 'A', phase: '반대편 전개', board }
  assert.match(tacticRead(cue, 'basketball').now, /공 쪽으로 쏠렸/)
  assert.match(tacticRead(cue, 'basketball').next, /반대편에 혼자 남은 동료/)
  // A camera picture has no measured distances, so the general line stays.
  assert.equal(defenceShift({ board: { ...board, screen: true } }), undefined)
  const balanced = { ...board, players: board.players.map((p) => (p.side === 'B' && p.id > 'b2' ? { ...p, xy: [6, 12] } : p)) }
  assert.equal(defenceShift({ board: balanced }).shifted, false)

  const tennis = (y) => ({
    t: 3,
    scene: 1,
    side: 'A',
    phase: '다운더라인 전개',
    board: { size: [23.77, 10.97], contact: { side: 'A' }, players: [player('A1', 'A', 1, y), player('B1', 'B', 22, 5)] }
  })
  assert.match(tacticRead(tennis(9.8), 'tennis').next, /아직 옆줄 쪽/)
  assert.match(tacticRead(tennis(5.6), 'tennis').next, /가운데로 돌아왔어요/)
})

test('판단할 근거가 없으면 이유 대신 기다리는 문구만 쓴다', () => {
  for (const sport of ['soccer', 'baseball', 'basketball', 'tennis']) {
    assert.equal(tacticRead(null, sport), null)
    assert.equal(tacticRead({ t: 1, phase: '패스', wait: '선수 위치 확인 중' }, sport), null)
    assert.equal(tacticRead({ t: 1, phase: '공 위치 확인 중' }, sport), null)
  }
  assert.equal(waitingLine, '다음 장면 기다리는 중')
  for (const wait of ['선수 위치 확인 중', '공 추적 대기', '코트 기준점 확인']) {
    assert.equal(broadcastWait(wait), '')
    assert.equal(publicWait(wait), waitingLine)
  }
  // The viewer can see these for themselves, so naming them is not a report.
  for (const wait of ['광고 화면', '이닝 사이', '경기 종료', '리플레이 화면']) assert.equal(publicWait(wait), wait)
})

test('한 장면의 문장은 읽을 만큼 유지하고 장면이 바뀌면 바로 비운다', () => {
  const cue = (t, phase, more = {}) => ({ t, scene: 1, side: 'A', phase, ...more })
  const first = steadyRead(cue(1, '픽앤롤'), 'basketball', null, true)
  let held = steadyRead(cue(1.6, '패스 전개'), 'basketball', first, true)
  assert.equal(held.read.title, '픽앤롤')
  held = steadyRead(cue(2.2, '', { wait: '선수 위치 확인 중' }), 'basketball', held, true)
  assert.equal(held.read, null, '볼 수 없게 된 장면의 문장은 남기지 않습니다.')
  assert.equal(steadyRead(cue(2.3, '', { wait: '광고 화면' }), 'basketball', held, true), null)
  assert.equal(steadyRead(cue(2.3, '', { wait: '선수 위치 확인 중', scene: 2 }), 'basketball', held, true), null)
  held = steadyRead(cue(3.6, '패스 전개'), 'basketball', held, true)
  assert.equal(held.read.title, '패스 전개')
})

function mounted(t, sport, options = {}) {
  const dom = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const doc = dom.window.document
  // The pitch drawing has its own tests. Only the words matter here.
  dom.window.HTMLCanvasElement.prototype.getContext = () => null
  const watch = createWatch({
    doc,
    sport,
    player: doc.querySelector('article'),
    stage: doc.querySelector('section'),
    seek: () => {},
    ...options
  })
  t.after(() => dom.window.close())
  return { doc, watch, window: dom.window, $: (id) => doc.getElementById(id) }
}
// Text the viewer can see: hidden branches do not count.
function visible(node) {
  if (node.nodeType === 3) return node.textContent
  if (node.hidden || ['SCRIPT', 'STYLE', 'OPTION'].includes(node.tagName)) return ''
  return [...node.childNodes].map(visible).join(' ')
}

test('네 종목의 관전 화면은 같은 자리에 같은 이름의 두 줄을 보여준다', (t) => {
  const layouts = []
  for (const [sport, open] of Object.entries(saved)) {
    const match = open()
    const { $, watch } = mounted(t, sport)
    watch.update(0, match.read, { playing: true })
    watch.enter(false)
    assert.ok(watch.active)
    let brief = 0
    let speech = 0
    const check = (at, read, options) => {
      watch.update(at, read, { playing: true, ...options })
      for (const [id, name, title, now, next] of [
        ['watchBrief', 'watchBriefNowName', 'watchBriefTitle', 'watchBriefLine', 'watchBriefAngle'],
        ['watchSpeech', null, 'watchPhase', null, null]
      ]) {
        const card = $(id)
        if (card.hidden) continue
        const text = visible(card)
        assert.doesNotMatch(text, /선수 \d+명|공 위치 추정|영상 속 공 후보|공 미확인/, sport + ' ' + at.toFixed(1))
        if (id === 'watchSpeech') {
          speech++
          assert.match(text, /지금 전술/, sport)
          assert.ok($(title).textContent, sport)
          continue
        }
        brief++
        if ($(now).textContent === waitingLine) {
          assert.ok($(name).hidden && $('watchBriefNext').hidden, sport + '는 기다릴 때 한 줄만 보여야 합니다.')
          assert.equal(text.replace(/\s+/g, ' ').trim(), waitingLine, sport)
        } else if (!$(name).hidden) {
          assert.equal($(name).textContent, rowNames.now)
          assert.match(visible($('watchBriefNext')), /다음에 볼 곳/, sport)
          assert.ok($(next).textContent, sport)
        }
      }
    }
    for (let at = 0.2; at < match.end; at += 0.2) check(at, match.read)
    assert.ok(speech, sport + '의 말하는 해설')
    // The same card rests between comments, and says so when nothing is known.
    const rested = brief
    const nothing = (t) => ({ ...match.read(t), scene: 99, board: null, courtMapped: true, phase: '', key: 'wait', wait: '선수 위치 확인 중', soft: false, playStory: null })
    for (let at = match.end; at < match.end + 1; at += 0.2) check(at, nothing, { discontinuity: true })
    assert.ok(brief > rested, sport + '의 쉬는 해설')
    assert.equal($('watchBriefLine').textContent, waitingLine, sport)
    layouts.push([...$('watchBroadcast').querySelectorAll('.sv-read')].map((row) => row.parentElement.id + ':' + row.dataset.read))
  }
  for (const layout of layouts) assert.deepEqual(layout, layouts[0])
  assert.ok(layouts[0].includes('watchBrief:now') && layouts[0].includes('watchSpeech:next'))
})

test('선수와 공 인식 상태는 설정에서 켠 사람에게만 보이고 껐다 켜도 남는다', (t) => {
  const { $, watch, window } = mounted(t, 'basketball')
  const cue = (time) => ({
    t: time,
    at: time,
    start: time,
    sport: 'basketball',
    scene: 1,
    sides: [{ id: 'A', name: '청' }, { id: 'B', name: '홍' }],
    side: 'A',
    key: 'wait',
    phase: '',
    courtMapped: true,
    wait: '선수 위치 확인 중',
    mapLabel: '선수 5명 · 공 미확인',
    board: { size: [28.65, 15.24], ball: [4, 4], players: [{ id: 'a', side: 'A', xy: [4, 4] }, { id: 'b', side: 'B', xy: [6, 4] }] },
    facts: []
  })
  watch.update(2, cue, { playing: true })
  watch.enter(false)
  assert.equal($('watchBriefLine').textContent, waitingLine)
  assert.doesNotMatch(visible($('watchBroadcast')), /선수 \d+명|공 미확인|위치 확인 중/)
  assert.ok($('watchMini').hidden)
  const mapped = time => ({ ...cue(time), wait: null })
  // An estimated position is not a count. Dropping that word would mislead.
  watch.update(2.1, (time) => ({ ...mapped(time), mapLabel: '상대 위치 추정 1명 · 공 미확인' }), { playing: true })
  assert.equal(visible($('watchMapCaption')).trim(), '상대 위치 추정')
  assert.equal($('watchMapCaption').textContent, '상대 위치 추정 1명 · 공 미확인')
  const box = $('watchLayoutStatus')
  assert.equal(box.checked, false)
  box.checked = true
  box.dispatchEvent(new window.Event('change', { bubbles: true }))
  watch.update(2.3, cue, { playing: true })
  assert.match(visible($('watchBrief')), /선수 위치 확인 중/)
  assert.ok($('watchMini').hidden)
  watch.update(2.5, mapped, { playing: true })
  assert.match(visible($('watchMini')), /공 미확인/)
  assert.equal(JSON.parse(window.localStorage.getItem('sports-vision.watch-layout.v1')).status, true)
})

test('예시는 핵심이 나올 때까지 말을 아끼고 핵심 장면을 먼저 말한다', (t) => {
  const open = (lead) => {
    const { $, watch } = mounted(t, 'basketball')
    const cue = (time, phase, more) => {
      watch.update(
        time,
        () => ({
          t: time,
          at: time,
          start: time - 1,
          sport: 'basketball',
          scene: 1,
          sides: [{ id: 'A', name: '청' }, { id: 'B', name: '홍' }],
          side: 'A',
          key: phase,
          phase,
          priority: 1,
          good: phase + ' 좋아요',
          caution: '',
          next: '반대편을 보세요',
          facts: [],
          ...more
        }),
        { playing: true }
      )
      return $('watchSpeech').hidden ? '' : $('watchComment').textContent
    }
    cue(3.7, '', { wait: '선수 위치 확인 중' })
    watch.enter(false)
    if (lead) watch.leadIn(lead)
    return cue
  }
  const plain = open(null)
  assert.match(plain(4.6, '패스 전개'), /패스 전개/)
  assert.match(plain(5.5, '픽앤롤'), /패스 전개/, '앞 문장이 자리를 차지하면 핵심이 밀립니다.')
  const led = open(5.5)
  assert.equal(led(3.8, '패스 전개'), '')
  assert.equal(led(4.8, '패스 전개'), '')
  assert.match(led(5.5, '픽앤롤'), /픽앤롤/)
  // Jumping back is the viewer's own choice, so nothing stays held.
  const jumped = open(5.5)
  jumped(4, '패스 전개')
  jumped(2, '스크린')
  assert.match(jumped(2.2, '스크린'), /스크린/)
})

test('장면을 고정하는 버튼은 해설 줄과 다른 이름을 쓴다', (t) => {
  const { $ } = mounted(t, 'tennis')
  assert.equal($('watchNow').textContent.trim(), '장면 고정')
})
