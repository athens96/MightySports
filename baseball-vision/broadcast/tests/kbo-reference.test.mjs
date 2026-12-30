import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { parseArchive, referenceFlow } from '../public/analysis.mjs'
import { createAnalysis } from '../public/analysis-ui.mjs'
import { alignPlates, compareBook, linkedDraft, plateTargets } from '../public/links.mjs'
import { normalizeLineup, referenceRoster } from '../public/lineup.mjs'
import { RecordBook } from '../public/record.mjs'
import { reportPage } from '../public/report-page.mjs'
import { createKboFinder, gameLabel } from '../public/kbo-finder.mjs'

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
// Written by scripts/kbo_games.py. tests/test_kbo.py checks it against the source rows.
const json = readFileSync(new URL('../../docs/broadcast/kbo-example.json', import.meta.url), 'utf8')
const copy = () => JSON.parse(json)

function page(t) {
  const env = new JSDOM(html)
  env.window.HTMLCanvasElement.prototype.getContext = () => null
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  return (id) => document.getElementById(id)
}

function tools(t) {
  const get = page(t)
  const book = new RecordBook()
  const ui = createAnalysis({
    inspect: () => ({ book, teams: { away: '원정', home: '홈' }, source: 'file', ms: 0, lineup: [] }),
    start() {},
    jump() {},
    track() {},
    pauseVideo() {},
    save() {}
  })
  return { get, ui }
}

test('a collected KBO game opens with its pitches and leaves unknown RBI and scorers unknown', () => {
  const d = parseArchive(json)
  assert.deepEqual([d.game.away, d.game.home, ...d.game.score], ['KIA', 'SSG', 6, 7])
  const flow = referenceFlow(d)
  assert.equal(flow.length, 83)
  assert.match(flow[0].detail, /투구 8개 · .*km\/h 볼 → /)
  assert.match(flow[3].detail, /득점 김호령 \/ 타점 미확인/)
  assert.match(flow[56].detail, /득점 득점자 미확인 \/ 타점 미확인/)
  assert.ok(flow.every((e) => !/null|undefined/.test(e.detail + e.title)))
})

test('malformed pitches, RBI and non-HTTPS sources are rejected', () => {
  const broken = [
    (d) => (d.events[0].pitches[0].balls = 4),
    (d) => (d.events[0].pitches = {}),
    (d) => (d.events[3].rbi = 2),
    (d) => (d.source.url = 'javascript:alert(1)'),
    (d) => delete d.source.license
  ]
  for (const change of broken) {
    const d = copy()
    change(d)
    assert.throws(() => parseArchive(JSON.stringify(d)), /참고 기록/)
  }
})

test('the analysis panel shows a collected game, credits the source and never prints a made-up value', (t) => {
  const { get, ui } = tools(t)
  assert.equal(ui.importedGame(), null)
  ui.openArchive(json)
  assert.equal(ui.importedGame().game.home, 'SSG')
  assert.match(get('analysisTitle').textContent, /KIA 6 – 7 SSG/)
  assert.doesNotMatch(get('flowHint').textContent, /MBC/)
  const links = [...get('analysisFoot').querySelectorAll('a')].map((a) => a.href)
  assert.equal(links.length, 2)
  assert.match(links[0], /huggingface\.co/)
  assert.match(links[1], /creativecommons\.org\/licenses\/by\/4\.0/)
  const pick = (view) => document.querySelector('[data-view="' + view + '"]').click()
  pick('players')
  const pitchers = get('playerTables').querySelector('table[aria-label="KIA 투수"]')
  assert.match(pitchers.textContent, /네일/)
  assert.doesNotMatch(get('playerTables').textContent, /#|null|undefined/)
  pick('report')
  assert.match(get('reportSheets').textContent, /공식 기록지가 아닙니다/)
  assert.match(get('reportSheets').textContent, /CC BY 4\.0/)
  assert.doesNotMatch(get('reportSheets').textContent, /null|undefined/)
  assert.match(reportPage(ui.importedGame()), /CC BY 4\.0/)
})

test('a collected game fills the lineup form, merging namesakes that have no number', () => {
  const d = copy()
  const rows = normalizeLineup(referenceRoster(d))
  assert.deepEqual(rows[0], { side: 'away', slot: 1, name: '김호령', no: '' })
  assert.ok(rows.some((p) => p.side === 'home' && p.slot === 'P' && p.name === '화이트'))
  assert.equal(rows.length, d.batters.filter((b) => b.slot).length + d.pitchers.length)
  d.pitchers.push({ ...d.pitchers[0] })
  assert.equal(normalizeLineup(referenceRoster(d)).length, rows.length)
})

test('an unclassified out agrees with a caption, and a missing jersey number is not a conflict', () => {
  const targets = plateTargets(copy())
  const out = targets.find((e) => e.code === 'OUT' && !e.scorers.length)
  const group = (call, batter = out.batter) => ({
    last: {
      ms: 1000,
      conflicts: [],
      boundary: true,
      actions: [{ kind: 'swing' }, { kind: 'inplay' }],
      prior: {
        inning: out.inning,
        side: out.half === '초' ? 'away' : 'home',
        score: out.before.score,
        counts: [0, 0, out.before.outs],
        slot: out.slot,
        batter,
        batterNo: '27'
      },
      after: { call, counts: [0, 0, out.after.outs] }
    }
  })
  assert.equal(alignPlates([group('GO')], targets)[0].result, 'match')
  assert.equal(alignPlates([group('GO')], targets)[0].expected, out.seq)
  assert.equal(alignPlates([group('1B')], targets)[0].result, 'conflict')
  assert.equal(alignPlates([group('GO', '다른선수')], targets)[0].result, 'conflict')

  const play = (code) => ({
    side: out.half === '초' ? 'away' : 'home',
    inning: out.inning,
    slot: out.slot,
    batter: out.batter,
    pitcher: out.pitcher,
    code,
    rbi: 0
  })
  const verdict = (code) =>
    compareBook({ plateTargets: targets }, { combined: [play(code)], auto: [], turns: [] }).rows[out.seq - 1]
      .result
  assert.equal(verdict('FO'), 'family')
  assert.equal(verdict('HR'), 'different')
})

test('an unknown scorer is never offered as a player, and unknown RBI is not a difference', () => {
  const targets = plateTargets(copy())
  assert.equal(linkedDraft(targets[56]).runners, '')
  assert.equal(linkedDraft(targets[3]).runners, '김호령')
  const e = targets[3]
  const play = { side: 'away', inning: 1, slot: 4, batter: e.batter, pitcher: e.pitcher, code: '1B', rbi: 1 }
  const row = compareBook({ plateTargets: targets }, { combined: [play], auto: [], turns: [] }).rows[3]
  assert.equal(row.result, 'same')
  assert.equal(row.rbi, undefined)
})

const games = [
  { id: '20250501KTOB12025', date: '2025-05-01', away: 'KT', home: '두산', score: [3, 3] },
  { id: '20260328HTSK02026', date: '2026-03-28', away: 'KIA', home: 'SSG', score: [6, 7] },
  { id: '20260328KTLG02026', date: '2026-03-28', away: 'KT', home: 'LG', score: [11, 7] }
]

test('the finder filters collected games by season and team and opens the chosen one', async (t) => {
  const get = page(t)
  const opened = [],
    paths = []
  const finder = createKboFinder({
    served: true,
    open: (text) => opened.push(text),
    load: async (path) => {
      paths.push(path)
      return path.endsWith('index.json') ? Response.json({ games }) : new Response(json)
    }
  })
  await finder.refresh()
  const labels = () => [...get('kboGame').options].map((o) => o.textContent)
  assert.deepEqual(labels(), ['03.28 KIA 6–7 SSG', '03.28 KT 11–7 LG'])
  get('kboTeam').value = 'SSG'
  get('kboTeam').onchange()
  assert.deepEqual(labels(), ['03.28 KIA 6–7 SSG'])
  await get('kboOpen').onclick()
  assert.deepEqual(opened, [json])
  assert.equal(paths.at(-1), '/kbo/games/20260328HTSK02026.json')
  get('kboSeason').value = '2025'
  get('kboSeason').onchange()
  assert.deepEqual(labels(), ['05.01 KT 3–3 두산 · DH1'])
  assert.equal(gameLabel(games[0]), '05.01 KT 3–3 두산 · DH1')
})

test('the finder explains an empty collection, a failed request and the standalone file', async (t) => {
  const get = page(t)
  const hint = async (options) => {
    await createKboFinder({ open() {}, ...options }).refresh()
    assert.equal(get('kboOpen').disabled, true)
    return get('kboHint').textContent
  }
  const reject = (error) => async () => {
    throw error
  }
  assert.match(
    await hint({ served: true, load: reject(Object.assign(Error(), { status: 404 })) }),
    /kbo_games\.py fetch/
  )
  assert.match(await hint({ served: true, load: reject(TypeError('offline')) }), /서버가 켜져/)
  assert.match(await hint({ served: false, load: reject(Error('must not load')) }), /기록 열기/)
})
