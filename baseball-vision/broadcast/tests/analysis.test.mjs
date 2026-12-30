import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { RecordBook } from '../public/record.mjs'
import { buildReport, display } from '../public/report.mjs'
import {
  alignScores,
  blockedAt,
  manualPlay,
  parseArchive,
  playerStats,
  referenceFlow,
  referenceTracks,
  videoFlow
} from '../public/analysis.mjs'
import { ks5 } from '../public/ks5.mjs'
import { createAnalysis } from '../public/analysis-ui.mjs'

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
const game = JSON.parse(
  readFileSync(new URL('../../docs/broadcast/2026-11-08-ks5.html', import.meta.url), 'utf8').match(
    /<script type="application\/json" id="data">([\s\S]*?)<\/script>/
  )[1]
)

function setup(t) {
  const env = new JSDOM(html)
  env.window.HTMLCanvasElement.prototype.getContext = () => null
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  return (id) => document.getElementById(id)
}

function score(book, at, away, home, inning) {
  for (const ms of [at, at + 250, at + 500]) book.feed(ms, { kind: 'score', away, home, inning })
}

test('the verifier opens the game tool inside the page without loading a second document', (t) => {
  const get = setup(t)
  assert.ok(get('analysisToggle'), '검증기 안에 경기 분석 도구 진입점이 필요합니다.')
  assert.ok(get('analysisPanel'))
  assert.equal(document.querySelector('iframe'), null)
})

test('saved video evidence keeps manual plays and paths separate from scoreboard events', (t) => {
  setup(t)
  const book = new RecordBook()
  score(book, 0, 1, 6, 5)
  book.feed(750, { kind: 'advert' })
  const evidence = { plays: [], tracks: [] }
  const saved = buildReport(book, 'file', evidence)
  assert.deepEqual(saved.analysis, evidence)
  assert.equal(saved.events.length, 1)
  assert.equal(saved.endConfirmedByUser, false)
})

test('reference round trip preserves 76 PA, one wild pitch, 11 scores and the independent MBC clock', () => {
  assert.deepEqual(ks5, game)
  const parsed = parseArchive(JSON.stringify(game)),
    flow = referenceFlow(parsed)
  assert.equal(flow.length, 77)
  assert.equal(flow.filter((e) => e.scored).length, 11)
  assert.equal(flow.filter((e) => e.mbc).length, 8)
  assert.equal(flow[47].mbc.start, 54)
  assert.equal(flow[47].ms, undefined)
  assert.match(flow[47].detail, /1타점/)
  assert.match(flow[49].detail, /0타점/)
  assert.match(flow[49].title, /폭투/)
  assert.deepEqual(
    referenceTracks(parsed).map((t) => t.points.length),
    [12, 8]
  )
  assert.equal(parsed.events.filter((e) => e.completedPA).length, 76)
  assert.deepEqual(flow.at(-1).score, [1, 12])
})

test('observed score changes are checked in order, never used to backfill plays across ads', () => {
  const observed = [
    { away: 1, home: 6, inning: 5, confirmed: 3000, type: 'initial' },
    { away: 1, home: 8, inning: 5, confirmed: 6000, type: 'score' },
    { away: 1, home: 10, inning: 5, confirmed: 12000, type: 'resync' },
    { away: 1, home: 11, inning: null, confirmed: 14000, type: 'score' },
    { away: 1, home: 12, inning: 7, confirmed: 18000, type: 'score' }
  ]
  const result = alignScores(observed, game)
  assert.equal(result.filter((e) => e.result === 'missing').length, 7)
  assert.deepEqual(
    result.slice(-4).map((e) => e.result),
    ['match', 'gap', 'scoreOnly', 'mismatch']
  )
  assert.equal(result.at(-4).time, 6000)
  assert.equal(result.at(-4).expected, 48)
  const wrong = [...observed, { ...observed[1], confirmed: 20000 }]
  assert.equal(alignScores(wrong, game).at(-1).result, 'unmatched')
})

test('timeline uses confirmation time, labels gaps as unknown and round trips command line data', () => {
  const book = new RecordBook()
  score(book, 0, 1, 6, 5)
  book.feed(750, { kind: 'advert' })
  score(book, 1500, 1, 8, 5)
  const data = parseArchive(JSON.stringify(book.report()))
  const flow = videoFlow(data)
  assert.deepEqual(
    flow.map((e) => e.ms),
    [500, 750, 2000]
  )
  assert.equal(flow[1].score, undefined)
  assert.match(flow[1].title, /광고/)
  assert.match(flow[2].title, /공백/)
  assert.equal(blockedAt(data.spans, 500), null)
  assert.match(blockedAt(data.spans, 900), /광고/)
  assert.equal(blockedAt(data.spans, 2200), null)
  assert.equal(data.teams.away, '원정팀')
})

test('manual plays preserve jersey zeroes, scores and RBI, without charging a wild pitch as another PA', () => {
  const mark = { inning: '5', slot: '9', side: 'home', batter: '타자', no: '00', pitcher: '투수', runners: '가,나' }
  const p = manualPlay({ ...mark, code: 'FC', rbi: '1' }, 100)
  const wp = manualPlay({ ...mark, code: 'WP', runners: '다' }, 200)
  assert.equal(p.no, '00')
  const plays = [p, wp]
  const { batters } = playerStats(plays, 'home')
  assert.deepEqual([batters[0].pa, batters[0].ab, batters[0].rbi, batters[0].hits], [1, 1, 1, 0])
  assert.equal(batters.filter((b) => b.runs === 1).length, 3)
  assert.deepEqual(playerStats(plays, 'away').pitchers[0], { name: '투수', bf: 1, wp: 1, hits: 0, so: 0, bbh: 0 })
  assert.throws(() => manualPlay({ ...mark, code: 'WP', rbi: '1' }, 200))
  assert.throws(() => manualPlay({ ...mark, code: 'K', slot: '10' }, 200))
  const book = new RecordBook()
  const data = parseArchive(JSON.stringify({ ...book.report(), analysis: { plays, tracks: [] } }))
  assert.deepEqual(data.analysis.plays, plays)
  assert.equal(data.events.length, 0)
})

test('rejects malformed inputs, out-of-bounds coordinates and tampered scores', () => {
  assert.throws(() => parseArchive('{}'))
  const bad = structuredClone(game)
  bad.events[47].after.score[1]++
  assert.throws(() => parseArchive(JSON.stringify(bad)))
  for (const patch of [{ innings: [[0], [1]] }, { winner: 'KT' }]) {
    assert.throws(() => parseArchive(JSON.stringify({ ...game, game: { ...game.game, ...patch } })))
  }
  const broken = structuredClone(game)
  broken.samples.pitch.points[1][1] = 0
  assert.throws(() => parseArchive(JSON.stringify(broken)))
  const d = new RecordBook().report()
  assert.throws(() =>
    parseArchive(
      JSON.stringify({
        ...d,
        analysis: {
          tracks: [
            {
              kind: 'player',
              width: 60,
              height: 80,
              points: [
                { ms: 0, x: 1, y: 1 },
                { ms: 1, x: 100, y: 10 }
              ]
            }
          ]
        }
      })
    )
  )
})

test('a saved score comparison can be reviewed without linking or jumping to the current video', async (t) => {
  const { get, book, ui, pick, click, saved } = toolsFor(t)
  score(book, 0, 1, 6, 5)
  score(book, 750, 1, 8, 5)
  ui.refresh()
  pick('view', 'match')
  click('linkGame')
  click('saveAnalysis')
  const json = JSON.stringify(saved())
  ui.resetSource()
  await get('analysisFile').onchange({ target: { files: [{ size: json.length, text: async () => json }] } })
  pick('view', 'match')
  assert.match(get('analysisOrigin').textContent, /저장된 검증 결과/)
  assert.match(get('matchHint').textContent, /점수·회 일치 1 \/ 11/)
  assert.match(get('matchList').textContent, /강민호/)
  assert.equal(get('matchList').querySelector('button'), null)
  assert.equal(get('linkGame').checked, false)
  assert.equal(get('matchControls').hidden, true)
})

function toolsFor(t, source = 'file', markBlock) {
  const get = setup(t)
  const book = new RecordBook()
  const status = {
    source,
    book,
    ready: true,
    canMark: true,
    canTrack: true,
    canSeek: true,
    ms: 1000,
    teams: { away: '나루', home: '해솔' }
  }
  let saved, sought
  display(book, { ready: true })
  const ui = createAnalysis({
    inspect: () => status,
    start: () => {},
    track: () => {},
    jump: (ms) => {
      sought = ms
    },
    pauseVideo: () => {},
    markBlock,
    save: (name, data) => {
      saved = data
    }
  })
  const click = (id) => get(id).click()
  const pick = (attr, value) => document.querySelector('[data-' + attr + '="' + value + '"]').click()
  const select = (id, value) => {
    get(id).value = value
    get(id).dispatchEvent(new document.defaultView.Event('change'))
  }
  ui.refresh()
  click('analysisToggle')
  return { get, book, ui, status, click, pick, select, saved: () => saved, seek: () => sought }
}

test('manual recording rejects an ad even before a verification run and protects the open form', (t) => {
  let reason = '광고 표식 감지'
  const { get, click, pick } = toolsFor(t, 'file', () => reason)
  click('addPlay')
  assert.equal(get('playForm').hidden, true)
  assert.match(get('tip').textContent, /광고/)
  reason = null
  click('addPlay')
  assert.equal(get('playForm').hidden, false)
  assert.equal(get('trackOpen').disabled, true)
  pick('view', 'motion')
  assert.equal(get('startTrack').disabled, true)
  click('cancelPlay')
  assert.equal(get('trackOpen').disabled, false)
  assert.equal(get('startTrack').disabled, false)
})

test('open spans in an ongoing verification also protect excluded timestamps', () => {
  const book = new RecordBook()
  score(book, 0, 0, 0, 1)
  book.feed(750, { kind: 'black' })
  assert.equal(blockedAt(book.spans, 500), null)
  assert.match(blockedAt(book.spans, 750), /검은/)
})

test('a tracked section belongs to the timeline, with no borrowed score in a gap', (t) => {
  const { book, get, ui, pick, select, click, seek } = toolsFor(t)
  score(book, 0, 0, 0, 2)
  book.feed(1000, { kind: 'advert' })
  ui.keepTrack({
    kind: 'player',
    label: '주자 2번',
    width: 60,
    height: 80,
    points: [
      { ms: 500, x: 10, y: 10 },
      { ms: 625, x: 15, y: 12 }
    ]
  })
  ui.keepTrack({
    kind: 'ball',
    width: 60,
    height: 80,
    points: [
      { ms: 630, x: 20, y: 30 },
      { ms: 855, x: 30, y: 40 }
    ]
  })
  pick('view', 'timeline')
  select('playFilter', 'motion')
  assert.equal(get('playProgress').textContent, '1 / 2')
  assert.match(get('playTitle').textContent, /선수.*주자 2번/)
  assert.match(get('playScore').textContent, /원정 0/)
  click('seekPlay')
  assert.equal(seek(), 500)
  click('showTrack')
  assert.equal(get('motionView').hidden, false)
  assert.equal(get('trackList').value, '0')
  assert.match(get('coordinates').textContent, /00:00:00.625/)
  const d = ui.captureReport()
  d.analysis.plays = [manualPlay({ inning: 2, side: 'home', batter: '타자', code: 'K' }, 1000)]
  assert.equal(videoFlow(d).at(-1).score, undefined)
})

test('analysis panel replays reference natively and changing sources never overwrites the running book', (t) => {
  const { get, book, ui, click, pick, select, saved, seek } = toolsFor(t)
  assert.equal(get('analysisPanel').hidden, false)
  score(book, 0, 1, 6, 5)
  ui.refresh()
  pick('source', 'ks5')
  assert.match(get('analysisTitle').textContent, /KT 1 – 12 삼성/)
  assert.equal(get('jumpInning').options.length, 18)
  assert.match(get('playProgress').textContent, /1 \/ 77/)
  select('playFilter', 'scored')
  assert.match(get('playProgress').textContent, /1 \/ 11/)
  select('playFilter', 'clip')
  assert.match(get('playProgress').textContent, /1 \/ 8/)
  click('markKey')
  assert.match(get('playTitle').textContent, /강민호/)
  assert.match(get('playDetail').textContent, /1타점/)
  assert.equal(get('seekPlay').hidden, true)
  click('playNext')
  assert.match(get('playTitle').textContent, /김지찬/)
  select('jumpInning', '9회초')
  assert.match(get('playTitle').textContent, /힐리어드/)
  pick('view', 'players')
  pick('team', 'home')
  assert.match(get('playerTables').textContent, /김영웅/)
  pick('view', 'motion')
  assert.equal(get('trackList').options.length, 2)
  assert.equal(get('pointList').querySelectorAll('tbody tr').length, 12)
  select('trackList', '1')
  assert.equal(get('pointList').querySelectorAll('tbody tr').length, 8)
  assert.equal(get('seekPoint').hidden, true)
  click('saveAnalysis')
  assert.equal(saved().game.winner, '삼성')
  pick('source', 'current')
  click('saveAnalysis')
  assert.equal(saved().game, undefined)
  assert.equal(saved().events.length, 1)
  assert.equal(saved().events[0].home, 6)
  assert.equal(saved().analysis.plays.length, 0)
  assert.equal(saved().analysis.comparison, undefined)
  click('seekPlay')
  assert.equal(seek(), 500)
})

test('the printable report lists both teams, separates scoring from RBI, and withholds unconfirmed winners', (t) => {
  const { get, pick, book, ui } = toolsFor(t)
  pick('source', 'ks5')
  pick('view', 'report')
  const summary = get('reportSheets')
  assert.equal(summary.querySelector('table[aria-label="득점 플레이"] tbody').rows.length, 11)
  assert.match(summary.textContent, /강민호/)
  assert.match(summary.textContent, /폭투/)
  assert.match(summary.textContent, /KT 타자/)
  assert.match(summary.textContent, /삼성 투수/)
  assert.equal(summary.querySelectorAll('table[aria-label="이닝별 득점"]').length, 1)
  pick('source', 'current')
  score(book, 0, 0, 0, 1)
  book.feed(750, { kind: 'advert' })
  score(book, 1500, 2, 0, 1)
  ui.refresh()
  pick('view', 'report')
  assert.match(summary.textContent, /공백 후 확인/)
  assert.match(summary.textContent, /미확인/)
  assert.doesNotMatch(summary.textContent, /강민호|삼성|승리/)
  assert.match(get('analysisOutcome').textContent, /경기 종료 미확인/)
})

test('marks and tracks survive saving and restoring, isolated from reference and ads', (t) => {
  const { get, book, ui, status, click, pick, saved } = toolsFor(t)
  score(book, 0, 1, 6, 5)
  book.feed(750, { kind: 'advert' })
  status.ms = 750
  ui.refresh()
  assert(get('addPlay').disabled)
  score(book, 1500, 1, 8, 5)
  status.ms = 2000
  ui.refresh()
  click('addPlay')
  const form = get('playForm')
  assert.equal(form.elements.namedItem('inning').value, '5')
  for (const [name, value] of Object.entries({
    side: 'home',
    slot: 9,
    batter: '수비',
    pitcher: '투수',
    no: '00',
    code: 'FC',
    rbi: 1,
    runners: '가, 나'
  })) {
    form.elements.namedItem(name).value = value
  }
  form.requestSubmit()
  assert.match(get('playTitle').textContent, /수비 #00/)
  pick('view', 'players')
  pick('team', 'home')
  assert.match(get('playerTables').textContent, /수비/)
  assert(!get('playerTables').textContent.includes('삼성'))
  ui.keepTrack({
    kind: 'ball',
    width: 100,
    height: 100,
    points: [
      { ms: 1, x: 0, y: 10 },
      { ms: 20, x: 30, y: 50 }
    ]
  })
  click('saveAnalysis')
  const payload = parseArchive(JSON.stringify(saved()))
  assert.equal(payload.analysis.tracks.length, 1)
  assert.equal(payload.analysis.plays[0].rbi, 1)
  assert.equal(payload.events.length, 2)
  pick('view', 'match')
  click('linkGame')
  assert.match(get('matchList').textContent, /공백/)
  click('saveAnalysis')
  assert.equal(saved().analysis.comparison.rows.length, 11)
  ui.resetSource()
  click('saveAnalysis')
  assert.equal(saved().analysis.plays.length, 0)
  assert.equal(saved().analysis.tracks.length, 0)
  assert.equal(saved().analysis.comparison, undefined)
})

test('a saved report is read as inert data, cannot control the video, and bad input preserves selection', async (t) => {
  const { get, ui, status, click, pick } = toolsFor(t, 'example')
  pick('view', 'match')
  assert(get('linkGame').disabled)
  const report = ui.captureReport()
  report.teams.away = '<img src=x onerror=alert(1)>'
  const load = (data) =>
    get('analysisFile').onchange({ target: { files: [{ size: 125, text: async () => data }] } })
  await load(JSON.stringify(report))
  assert.equal(get('analysisTitle').querySelector('img'), null)
  assert.match(get('analysisTitle').textContent, /onerror/)
  assert.equal(get('seekPlay').hidden, true)
  await load('not-json')
  assert.equal(get('analysisError').hidden, false)
  assert.match(get('analysisTitle').textContent, /onerror/)
  assert.equal(status.teams.away, '나루')
  click('closeAnalysis')
  assert(get('analysisPanel').hidden)
})
