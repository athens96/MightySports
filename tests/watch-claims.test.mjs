// The commentary speaks about the game, not about what was detected. Baseball calls
// somebody a runner only when the picture says so: the uniform belongs to the
// side at bat, or the person has just left the batter's box. The league game
// here is a whole recorded broadcast, so these are plays that really occur.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { bb, game, read, moduleAt } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'
import { tacticRead, undecided, waitingLine } from '../web/watch-lines.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'

const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
const { watchExamples } = await moduleAt(bb, 'watch-examples.mjs')
const league = await game('league')
const actions = league.analysis.vision.events
const byId = new Map(actions.map((e) => [e.id, e]))
const whole = diamondWatch({ ...league, actions })
const saved = JSON.parse(read(bb, '../../docs/broadcast/practice.json'))
const example = { ...saved, practice: true, actions: saved.analysis.vision.events }

function mounted(t, sport = 'baseball') {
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
  return { watch, $: (id) => doc.getElementById(id) }
}
function visible(node) {
  if (node.nodeType === 3) return node.textContent
  if (node.hidden || ['SCRIPT', 'STYLE', 'SELECT', 'BUTTON', 'LABEL'].includes(node.tagName)) return ''
  return [...node.childNodes].map(visible).join(' ')
}
const tidy = (node) => visible(node).replace(/\s+/g, ' ').trim()

// What a viewer reads without asking for anything more.
function card(t, reader, at, playing) {
  const { $, watch } = mounted(t)
  watch.update(at, reader, { playing })
  watch.enter(false)
  watch.update(at + 0.05, reader, { playing, discontinuity: !playing })
  return { speech: tidy($('watchSpeech')), brief: tidy($('watchBrief')), pulse: tidy($('watchPulse')) }
}
const running = (cue) => (cue.tracked || []).map((id) => byId.get(id)).filter((e) => e?.kind === 'run')
const isRunner = (e) => e.signals.includes('batterRun') || e.uniform?.role === 'attack'
const said = (cue) => {
  const rows = undecided(cue) ? null : tacticRead(cue, 'baseball')
  const spoken = cue.wait || undecided(cue) ? [] : [cue.good, cue.caution, cue.next]
  return { rows, words: [rows?.title, rows?.now, rows?.next, ...spoken].filter(Boolean).join(' ') }
}

test('야구의 기본 해설은 공이나 선수를 찾았다는 말을 하지 않는다', (t) => {
  const detection = /잡혔|포착|관측|감지|인식|후보|미확인|미집계|더 봐야|역할을 가릴|구분은 확인/
  const throwing = card(t, diamondWatch(watchExamples.pitching), 3.6, true)
  assert.match(throwing.speech, /투구/)
  assert.doesNotMatch(throwing.speech, detection)

  for (const [name, record] of Object.entries({ ...watchExamples, saved: example })) {
    const { $, watch } = mounted(t)
    const reader = diamondWatch(record)
    watch.update(0, reader, { playing: true })
    watch.enter(false)
    for (let at = 0.2; at < record.sourceMs / 1000; at += 0.2) {
      watch.update(at, reader, { playing: true })
      for (const id of ['watchSpeech', 'watchBrief', 'watchPulse'])
        assert.doesNotMatch(tidy($(id)), detection, [name, at.toFixed(1), id].join(' '))
    }
  }
  for (let at = 0; at < league.sourceMs / 1000; at += 0.5)
    assert.doesNotMatch(said(whole(at)).words, detection, '실제 경기 ' + at)
})

test('농구 슛 해설은 판독이 덜 끝났다는 말 없이 다음에 볼 곳을 말한다', () => {
  const history = new CourtHistory(courtDemo('basketball', 'roll'))
  const shots = []
  for (let at = 0; at < history.record.duration; at += 0.25) {
    const cue = courtWatch(history, at, '')
    if (/슛/.test(cue.phase || '') && cue.next) shots.push(cue.next)
  }
  assert.ok(shots.length)
  for (const line of shots) {
    assert.match(line, /리바운드/)
    assert.doesNotMatch(line, /더 봐야|확인/)
  }
})

test('분석 설정에서 쓰는 장면 이름은 말로 하는 해설과 상태 줄에도 나오지 않는다', (t) => {
  const scene = (time) => ({
    t: time, at: time, start: time, sport: 'basketball', scene: 1, side: 'A', facts: [], tags: [], priority: 2,
    phase: '공격 방향 미설정', key: 'open', next: '공 반대편 동료가 비는지 보세요.',
    sides: [{ id: 'A', name: '블루' }, { id: 'B', name: '옐로' }]
  })
  const { $, watch } = mounted(t, 'basketball')
  watch.update(3, scene, { playing: true })
  watch.enter(false)
  const seen = []
  for (let at = 3.1; at < 14; at += 0.4) {
    watch.update(at, scene, { playing: true })
    seen.push(['watchSpeech', 'watchBrief', 'watchPulse', 'watchDeskWait'].map((id) => tidy($(id))).join(' '))
  }
  assert.ok(seen.some((words) => /지금 전술.*공격 전개.*반대편 동료/.test(words)), seen[0])
  assert.ok(seen.some((words) => /지금 · 블루 · /.test(words)), '상태 줄')
  for (const words of seen) assert.doesNotMatch(words, /미설정/)
})

test('주자인지 수비인지 모르는 선수가 뛰는 장면은 기다리는 문구만 보인다', (t) => {
  const follow = diamondWatch(watchExamples.batting)
  assert.match(follow(8.2).phase, /주루/)
  assert.ok(follow(8.2).board.players.length && follow(8.2).board.players.every((p) => p.label === '역할 미확인'))
  const scenes = [
    ['타격 예시의 이어진 달리기', follow, 8.2],
    ['실제 경기의 달리는 선수', whole, 343.5],
    ['수비 유니폼만 보이는 1루 쪽', whole, 4225.5]
  ]
  for (const [name, reader, at] of scenes)
    for (const playing of [true, false]) {
      const when = name + (playing ? ' 재생' : ' 정지')
      const seen = card(t, reader, at, playing)
      assert.equal(seen.speech, '', when)
      assert.equal(seen.brief, waitingLine, when)
      // The count and the bases come from the scoreboard, so they may stay.
      assert.doesNotMatch(seen.pulse, /주루|이동|움직임/, when)
      assert.ok(seen.pulse.startsWith(reader(at).situation || ''), when)
    }
})

test('공만 움직이는 화면을 투수와 타자가 준비하는 장면이라고 하지 않는다', (t) => {
  const ball = whole(250)
  assert.ok(ball.tracked.every((id) => byId.get(id).kind === 'flight'))
  for (const playing of [true, false]) {
    const seen = card(t, whole, 250, playing)
    assert.equal(seen.speech, '')
    assert.equal(seen.brief, waitingLine)
  }
})

test('유니폼으로 공격 팀이 확인되면 주자라고 말하고, 그 근거를 빼면 기다린다', (t) => {
  const at = 1750
  assert.ok(running(whole(at)).some((e) => e.uniform?.role === 'attack'))
  assert.match(card(t, whole, at, true).speech, /주자/)
  const plain = actions.map((e) => (e.uniform ? { ...e, uniform: undefined } : e))
  const unknown = diamondWatch({ ...league, actions: plain })
  const seen = card(t, unknown, at, true)
  assert.equal(seen.speech, '')
  assert.equal(seen.brief, waitingLine)
})

test('한 경기 내내 주자가 뛴다는 말에는 확인된 주자가 있다', () => {
  const claims = /주자가 (다음 베이스|1루 쪽|2루)|주자가 베이스로 몸|주자와 송구가 겨루/
  let runs = 0
  for (let at = 0; at < league.sourceMs / 1000; at += 0.5) {
    const cue = whole(at)
    const { rows, words } = said(cue)
    if (!rows || !claims.test(words)) continue
    runs++
    assert.ok(running(cue).some(isRunner), at + ' ' + words)
  }
  assert.ok(runs > 20, '확인된 주루 장면은 계속 해설해야 합니다: ' + runs)
})

test('투수에게 돌려준 공일 수 있으면 베이스로 던졌다고 하지 않고 볼카운트로 돌아간다', () => {
  let counted = 0
  for (let at = 0; at < league.sourceMs / 1000; at += 0.5) {
    const cue = whole(at)
    const { rows, words } = said(cue)
    const back = (cue.tracked || []).some((id) => byId.get(id)?.kind === 'return')
    if (rows && back) assert.doesNotMatch(words, /베이스로 던지는 장면|주자의 발과 베이스/, String(at))
    const late = actions.findLast((e) => e.kind === 'return' && Math.max(e.ms, e.confirmed ?? 0, e.endMs ?? 0) <= at * 1000)
    if (late && at * 1000 - late.endMs < 2000 && rows && /스트라이크|병살|두 아웃|볼|풀카운트/.test(rows.title)) counted++
  }
  assert.ok(counted > 40, '돌려준 공 뒤에도 자막으로 읽을 수 있는 승부는 이어 말합니다: ' + counted)
})

test('베이스가 비었거나 주자를 읽지 못했으면 있지도 않은 주자를 보라고 하지 않는다', () => {
  let empty = 0
  for (let at = 0; at < league.sourceMs / 1000; at += 0.5) {
    const cue = whole(at)
    const { rows } = said(cue)
    if (!rows || cue.diamondState?.bases || running(cue).some(isRunner)) continue
    empty++
    assert.doesNotMatch(rows.now + ' ' + rows.next, /남은 주자|출발하는 주자|주자의 (발|첫발)/, at + ' ' + rows.title)
  }
  assert.ok(empty > 1000)
  const scored = whole(4550.5)
  assert.match(said(scored).rows.title, /추가/)
})
