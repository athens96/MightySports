import assert from 'node:assert/strict'
import test from 'node:test'
import { ks5 } from '../public/ks5.mjs'
import { plateTargets, linkedDraft, alignPlates } from '../public/links.mjs'
import { manualPlay, playerStats, parseArchive } from '../public/analysis.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { feed, action, dataFor } from './game-fixture.mjs'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createAnalysis } from '../public/analysis-ui.mjs'
import { display } from '../public/report.mjs'

const targets = plateTargets(ks5)
const mask = (bases) => bases.reduce((bits, p, i) => bits + (p ? 2 ** i : 0), 0)

export function referenceRecording() {
  const book = new RecordBook()
  const vision = emptyVision()
  const fixture = []
  let id = 1,
    at = 0
  for (const e of targets) {
    if (!e.completedPA || e.code === 'IBB') continue
    const { before, after } = e
    const state = {
      inning: e.inning,
      away: before.score[0],
      home: before.score[1],
      graphics: {
        side: e.half === '초' ? 'away' : 'home',
        slot: e.slot,
        batter: e.batter,
        pitcher: e.pitcher,
        bases: mask(before.bases)
      }
    }
    const counts = [e.code === 'BB' ? 3 : 1, e.code === 'K' ? 2 : 1, before.outs]
    feed(book, at, at + 2000, { ...state, counts })
    const pitch = action(id++, at + 1000)
    vision.events.push(pitch)
    if (e.code !== 'BB') {
      vision.events.push(action(id++, at + 1250, 'swing', pitch.id))
      if (e.code !== 'K') vision.events.push(action(id++, at + 1550, 'inplay', pitch.id))
    }
    if (after.outs < 3)
      feed(book, at + 2000, at + 3000, {
        ...state,
        away: after.score[0],
        home: after.score[1],
        counts: [0, 0, after.outs],
        graphics: { ...state.graphics, slot: (e.slot % 9) + 1, bases: mask(after.bases), batter: null }
      })
    else feed(book, at + 2000, at + 3000, { kind: 'advert' })
    feed(book, at + 3000, at + 3500, { kind: 'advert' })
    fixture.push(e)
    at += 3500
  }
  vision.stats.frames = at / 50
  const players = [...ks5.batters, ...ks5.pitchers.map((p) => ({ ...p, slot: 'P' }))].map(
    ({ team, slot, name, no }) => ({ side: team === 'KT' ? 'away' : 'home', slot, name, no })
  )
  const d = dataFor(book, vision, players)
  d.teams = { away: 'KT', home: '삼성' }
  return { d, fixture, book, vision, players }
}

test('rebuild 76 PA and a wild pitch independently from the reference; every batter and pitcher total agrees', () => {
  const plays = targets.map((e) => manualPlay(linkedDraft(e), e.seq * 1000))
  for (const side of ['away', 'home']) {
    const stats = playerStats(plays, side)
    assert.equal(
      stats.batters.reduce((n, b) => n + (b.pa ?? 0), 0),
      side === 'away' ? 33 : 43
    )
    for (const b of ks5.batters.filter((p) => p.team === ks5.game[side])) {
      const actual = stats.batters.find((p) => p.name === b.name)
      for (const k of ['ab', 'hits', 'runs', 'rbi', 'hr', 'bbh', 'so'])
        assert.equal(actual?.[k] ?? 0, b[k], b.name + ' ' + k)
    }
    for (const pitcher of ks5.pitchers.filter((p) => p.team === ks5.game[side])) {
      const actual = stats.pitchers.find((p) => p.name === pitcher.name)
      for (const k of ['bf', 'hits', 'so', 'bbh'])
        assert.equal(actual?.[k] ?? 0, pitcher[k], pitcher.name + ' ' + k)
    }
  }
  assert.equal(plays.find((p) => p.code === 'WP').rbi, 0)
})

test('selecting a matching reference fills the review form but only an explicit save changes statistics', (t) => {
  const { book, vision, players, d } = referenceRecording()
  const env = new JSDOM(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'))
  env.window.HTMLCanvasElement.prototype.getContext = () => null
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const get = (id) => document.getElementById(id)
  get('awayInput').value = 'KT'
  get('homeInput').value = '삼성'
  display(book, { complete: true })
  const tool = createAnalysis({
    inspect: () => ({ book, vision, lineup: players, teams: d.teams, source: 'file', ms: book.lastMs }),
    pauseVideo: () => {}
  })
  get('analysisToggle').click()
  get('analysisTabs').querySelector('[data-view=match]').click()
  assert.equal(get('plateComparison').hidden, true)
  get('linkGame').click()
  assert.match(get('paMatchHint').textContent, /58 \/ 75/)
  get('paMatchList').querySelector('button').click()
  assert.equal(get('paFromLink').hidden, false)
  get('paFromLink').click()
  const f = (name) => get('playForm').elements.namedItem(name)
  assert.equal(f('batter').value, '최원준')
  assert.equal(f('no').value, targets[0].no)
  assert.equal(f('pitcher').value, '원태인')
  assert.equal(f('pitcherNo').value, targets[0].pitcherNo)
  assert.ok(f('pitcherNo').value)
  assert.equal(tool.captureReport().scorecard.provisional.pa, 0)
  get('playForm').requestSubmit()
  assert.equal(get('paState').textContent, '직접 기록')
  const archive = parseArchive(JSON.stringify(tool.captureReport()))
  assert.equal(archive.scorecard.confirmed.away.batters[0].so, 1)
  assert.equal(archive.scorecard.confirmed.home.pitchers[0].no, targets[0].pitcherNo)
  assert.equal(archive.analysis.plays[0].note, '참고 기록 #1 · 삼진')
  get('linkGame').click()
  assert.equal(tool.captureReport().analysis.comparison, undefined)
  assert.equal(tool.captureReport().scorecard.confirmed.pa, 1)
})

test('simulated board transitions from a whole game match unique records and stop at unobserved inning ends', (t) => {
  const { d, fixture } = referenceRecording()
  assert.equal(d.analysis.vision.events.filter((e) => e.kind === 'pitch').length, 75)
  assert.equal(deriveGame(d).matches.length, 0)
  d.analysis.comparison = {
    basis: 'score_changes',
    game: ks5.game,
    targets: targets.filter((e) => e.scorers.length),
    plateTargets: targets
  }
  const game = deriveGame(d)
  assert.equal(game.matches.length, 75)
  assert.equal(game.combined.length, 0)
  for (const [i, r] of game.matches.entries()) {
    assert.equal(r.expected, fixture[i].seq, JSON.stringify([i, r, game.groups[i].last.conflicts]))
    assert.equal(r.result, fixture[i].after.outs === 3 ? 'partial' : 'match', String(r.expected))
  }
  assert.equal(game.matches.filter((r) => r.result === 'match').length, 58)
  assert.equal(game.matches.filter((r) => r.result === 'partial').length, 17)
  const saved = parseArchive(JSON.stringify({ ...d, scorecard: { confirmed: { pa: 99 } } }))
  assert.equal(saved.scorecard.confirmed.pa, 0)
  assert.deepEqual(saved.scorecard.matches, game.matches)
  assert.deepEqual(scorecard(d).final.score, [1, 12])
  t.diagnostic(
    'Simulated, using only pre/post transitions. 58 unique matches, 17 no post-state, one intentional walk omitted.'
  )
})

test('never accepts duplicate, reversed, ambiguous or inconsistent alignments or shifts after one missing event', () => {
  const { d } = referenceRecording()
  const groups = deriveGame(d).groups.filter((g) => g.last.after.counts)
  const [a, b, c] = groups
  assert.deepEqual(
    alignPlates([a, a, c], targets).map((r) => r.result),
    ['repeat', 'repeat', 'match']
  )
  assert.deepEqual(
    alignPlates([b, a, c], targets).map((r) => r.result),
    ['order', 'order', 'match']
  )
  assert.equal(alignPlates([a], [targets[0], targets[0]])[0].result, 'ambiguous')
  const wrong = structuredClone(a)
  wrong.last.prior.pitcher = '다른 투수'
  assert.equal(alignPlates([wrong], targets)[0].result, 'conflict')
  wrong.last.prior.counts = undefined
  assert.equal(alignPlates([wrong], targets)[0].result, 'unknown')
})
