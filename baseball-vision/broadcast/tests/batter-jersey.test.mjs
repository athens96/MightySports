import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { replayScene } from '../public/park-scene.mjs'
import { FollowWindow } from '../public/follow.mjs'
import { BoxWalk } from '../engine/box-walk.mjs'
import { JSDOM } from 'jsdom'
import { jerseyReadings } from '../engine/jersey.mjs'
import { readBatterNumber } from '../public/batter-jersey.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { collection, collectionMenu, collectionMotions } from '../public/collection.mjs'
import { sampleMoments } from '../public/sim-source.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { emptyVision, validateVision } from '../public/observations.mjs'
import { RecordBook } from '../public/record.mjs'
import { reportPage } from '../public/report-page.mjs'
import { action, feed, dataFor, lineup } from './game-fixture.mjs'
import { loadTool } from './dom-fixture.mjs'

const people = [...lineup, { side: 'home', slot: 3, name: '윤서진', no: '20' }]
function pitch(id, ms, no) {
  const e = action(id, ms)
  e.shotStart = ms - 900
  e.ball = Array.from({ length: 5 }, (_, i) => ({ ms: ms - 100 + 50 * i, x: 420 + 23 * i, y: 235 - i }))
  const track = (x) =>
    e.ball.map((p) => ({
      ms: p.ms,
      x,
      y: 211,
      joints: [x - 10, 176, x + 12, 178, ...Array(8).fill(-1), x + 5, 230, x + 20, 232, ...Array(8).fill(-1)]
    }))
  e.player = track(420)
  e.platePlayers = { batter: track(595) }
  if (no)
    e.batterJerseys = [
      {
        no,
        points: [
          { ms: ms - 100, x: 610, y: 194, weight: 1580 },
          { ms, x: 606, y: 194, weight: 1380 }
        ]
      }
    ]
  return e
}

function scenario({ stop, skip, no = '00', prior = true, tally } = {}) {
  const b = new RecordBook()
  const patch = { inning: 4, counts: [1, 2, 1], graphics: { bases: 0 } }
  feed(b, 0, 4000, prior ? patch : { ...patch, graphics: { slot: 5, batter: '박건우', bases: 0 } })
  feed(b, 4000, 11000, {
    ...patch,
    graphics: { slot: 3, batter: '윤서진', bases: 0, ...(tally ? { pitchTally: tally } : {}) }
  })
  for (let ms = 11000; ms < 34500; ms += 250)
    b.feed(ms, {
      kind: ms === 14000 && stop ? stop : 'absent',
      rhe: !skip && ms >= 31000 ? '2/4/0,2/4/1' : undefined
    })
  for (let ms = 34500; ms < 40000; ms += 250) b.feed(ms, { kind: 'intermission' })
  feed(b, 40000, 44600, {
    inning: 5,
    counts: [0, 0, 0],
    graphics: { side: 'away', slot: 1, batter: '이정수', pitcher: undefined, bases: 0 }
  })
  const first = pitch(1, 6400, '20')
  first.jerseys = [
    {
      no: '17',
      points: [
        { ms: 6300, x: 430, y: 198, weight: 1150 },
        { ms: 6400, x: 432, y: 202, weight: 1070 }
      ]
    }
  ]
  const v = {
    version: 1,
    space: [960, 540],
    stats: { ...emptyVision().stats, frames: 1300 },
    events: [
      first,
      pitch(2, 17400, no),
      pitch(3, 25100),
      action(4, 25400, 'swing', 3),
      { ...action(5, 26300, 'inplay', 3), view: 'field' },
      {
        ...action(6, 27000, 'run', 3),
        view: 'running',
        player: Array.from({ length: 6 }, (_, i) => ({
          ms: 26900 + i * 40,
          x: 400 + i * 12,
          y: 220,
          foot: 311,
          joints: Array(24).fill(-1)
        }))
      }
    ],
    follow: [6400, 17400, 25100].map((ms, i) => ({
      pitchId: i + 1,
      ms,
      known: ms + 3267,
      cut: i === 2 ? ms + 900 : null,
      plateMs: i === 2 ? 169 : 2400,
      fieldMs: i === 2 ? 1750 : 0,
      samples: 75
    }))
  }
  return dataFor(b, v, people)
}

test('a batter number must be backed by two distinct frames on the batting track, not pitcher joints or ambiguous pairs', () => {
  const e = pitch(1, 3000, '42'),
    idx = { blocked: () => false }
  const seen = readBatterNumber(e, idx)
  assert.equal(seen.no, '42')
  assert.equal(readBatterNumber(e, { blocked: (p) => p.ms === 3000 }), undefined)
  const joint = e.platePlayers.batter[0].joints
  const frame = new Map([
    [2900, { matches: [{ no: '42', x: 610, y: 194, weight: 1580 }], joints: joint, turn: -0.6 }]
  ])
  assert.deepEqual(jerseyReadings(e, frame), [])
  assert.equal(jerseyReadings(e, frame, true)[0].no, '42')
  assert.deepEqual(
    sampleMoments([e], [], seen).jersey.map((z) => z.ms),
    [2900, 3000]
  )
  e.player = e.player.slice(1)
  assert.equal(sampleMoments([e], [], seen).jersey.length, 2)
  e.batterJerseys.push({ ...e.batterJerseys[0], no: '24' })
  assert.equal(readBatterNumber(e, idx), undefined)
  e.batterJerseys.pop()
  e.batterJerseys[0].points[1].ms = 2950
  assert.equal(readBatterNumber(e, idx), undefined)
  e.batterJerseys[0].points[1].ms = 3000
  e.hold = true
  assert.equal(readBatterNumber(e, idx), undefined)
})

test('imported batter readings require a measured, correctly timed shoulder and hip track', () => {
  for (const alter of [
    (e) => delete e.platePlayers.batter,
    (e) => e.batterJerseys[0].points[0].ms++,
    (e) => (e.batterJerseys[0].points[0].x = 124),
    (e) => (e.batterJerseys[0].points[0].weight = 1991),
    (e) => (e.batterJerseys[0].no = '4'),
    (e) => e.batterJerseys.push(e.batterJerseys[0]),
    (e) => e.platePlayers.batter[0].joints.fill(-1)
  ]) {
    const d = scenario()
    assert.ok(validateVision(d.analysis.vision))
    alter(d.analysis.vision.events[1])
    assert.equal(validateVision(d.analysis.vision), false)
    assert.throws(() => parseArchive(JSON.stringify(d)))
  }
})
test('after the side changes, show a candidate with separate links for the shirt and final delivery, never credit a result or pitcher', () => {
  const d = parseArchive(JSON.stringify(scenario()))
  const g = deriveGame(d),
    s = scorecard(d, g)
  assert.equal(g.jerseys.length, 1)
  assert.deepEqual(
    g.batterJerseys.map((r) => [r.known, r.no, r.status]),
    [
      [6600, '20', 'agree'],
      [40500, '00', 'candidate']
    ]
  )
  assert.equal(s.gapTurns.length, 1)
  const [t] = s.gapTurns
  assert.deepEqual(
    [t.slot, t.batter, t.no, t.pitcher, t.known, t.ms, t.numberId, t.pitchId],
    [4, '한이준', '00', undefined, 40500, 25100, 2, 3]
  )
  assert.deepEqual(t.pitchIds, [2, 3])
  const candidate = s.plateLog.filter((r) => r.outcome.basis === 'candidate')
  assert.equal(candidate.length, 1)
  assert.deepEqual(
    candidate[0].pitches.map((p) => p.pitchId),
    [2, 3]
  )
  assert.equal(candidate[0].jerseyEvidence.pitchId, 2)
  assert.equal(candidate[0].outcome.known, 40500)
  assert.deepEqual(candidate[0].pitchers, [])
  assert.equal(g.groups.filter((g) => g.gapTurn).length, 1)
  assert.equal(g.groups.at(-1).last.linked, undefined)
  assert.equal(g.groups.at(-1).draft.batter, '')
  assert.equal(s.provisional.pa, 0)
  assert.equal(s.confirmed.pa, 0)
  assert.equal(g.turns.length, 3)
  const frames = collection(d),
    { stops } = collectionMenu(d, frames)
  assert.deepEqual(
    stops.jerseys.map((i) => frames[i].known),
    [6600]
  )
  assert.deepEqual(
    stops.batterJerseys.map((i) => frames[i].known),
    [6600, 40500]
  )
  assert.deepEqual(
    stops.gapTurns.map((i) => frames[i].known),
    [40500]
  )
  assert.ok(
    !frames
      .filter((f) => f.known > 11000 && f.known < 40500)
      .some((f) => f.items.some((i) => i.text.includes('한이준')))
  )
})

test('a break, an earlier hitter, a missing table, weak motion or a conflicting number vetoes a new turn', () => {
  for (const patch of [
    { skip: true },
    { prior: false },
    { no: '20' },
    { stop: 'advert' },
    { stop: 'black' },
    { stop: 'frozen' },
    { stop: 'manual' }
  ]) {
    assert.deepEqual(deriveGame(scenario(patch)).gapTurns, [], JSON.stringify(patch))
  }
  for (const change of [
    (d) => d.analysis.vision.events[2].ball.pop(),
    (d) => (d.analysis.vision.events[2].hold = true),
    (d) => d.analysis.vision.events[5].player.pop(),
    (d) => (d.analysis.vision.events[1].batterJerseys = undefined),
    (d) => (d.analysis.vision.events[2].batterJerseys = pitch(3, 25100, '20').batterJerseys),
    (d) => d.analysis.vision.follow.pop(),
    (d) => d.analysis.lineup.push({ side: 'home', slot: 6, name: '대타', no: '00' })
  ]) {
    const d = scenario()
    change(d)
    assert.deepEqual(deriveGame(d).gapTurns, [])
  }
})
test('a shirt that disagrees with the caption cannot replace it or grant a plate appearance', () => {
  const d = scenario()
  d.analysis.vision.events[0].batterJerseys[0].no = '00'
  const g = deriveGame(d)
  assert.equal(g.batterJerseys[0].status, 'conflict')
  assert.equal(g.groups[0].last.identity.batter, '윤서진')
  assert.equal(g.auto.length, 0)
})

test('the two number buttons select different players; a gap jump selects the last pitch and pre-fills only the candidate', async (t) => {
  const { get, click, saved } = await loadTool(t)
  const d = scenario()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const view = (name) =>
    get('analysisTabs')
      .querySelector('[data-view=' + name + ']')
      .click()
  view('players')
  get('teamChoice').querySelector('[data-team=home]').click()
  const panel = get('playerTables').querySelector('[data-role="batter"].jerseyEvidence')
  assert.match(panel.textContent, /한이준 #00/)
  panel.querySelector('button').click()
  assert.equal(get('collectBatterJersey').hidden, false)
  assert.equal(get('collectJersey').hidden, false)
  await click('collectBatterJersey')
  assert.equal(get('simKind').value, 'jersey')
  assert.match(get('simReading').textContent, /타자 등번호 #20.*610, 194/)
  await click('simulationClose')
  view('report')
  const links = get('reportSheets').querySelectorAll('.gapEvidence button')
  assert.equal(links.length, 5)
  links[1].click()
  assert.match(get('collectTime').textContent, /40\.500/)
  assert.equal(get('collectBatterJersey').hidden, false)
  await click('collectBatterJersey')
  assert.equal(get('simTime').value, '17300')
  assert.match(get('simReading').textContent, /타자 등번호 #00/)
  await click('simulationClose')
  view('report')
  get('reportSheets').querySelectorAll('.gapEvidence button')[4].click()
  assert.match(get('paTitle').textContent, /한이준.*후보/)
  assert.match(get('paWarning').textContent, /타격 후 공수 교대/)
  await click('paMark')
  assert.match(get('playAt').textContent, /25\.100/)
  const field = (key) => get('playForm').querySelector('[name="' + key + '"]').value
  assert.deepEqual(['slot', 'batter', 'no', 'pitcher', 'code'].map(field), ['4', '한이준', '00', '', ''])
  get('playForm').elements.namedItem('code').value = 'FO'
  get('playForm').requestSubmit()
  assert.equal(get('playForm').hidden, true)
  await click('saveAnalysis')
  const revised = await saved()
  assert.equal(revised.scorecard.confirmed.pa, 1)
  assert.equal(revised.scorecard.provisional.pa, 1)
  assert.equal(revised.analysis.plays[0].ms, 25100)
  const ledger = revised.scorecard.plateLog.filter((r) => r.pitches.some((p) => p.pitchId === 3))
  assert.equal(ledger.length, 1)
  assert.deepEqual(
    ledger[0].pitches.map((p) => p.pitchId),
    [2, 3]
  )
  assert.equal(ledger[0].outcome.basis, 'review')
  const reloaded = deriveGame(parseArchive(JSON.stringify(revised)))
  assert.equal(reloaded.groups.at(-1).record.code, 'FO')
  assert.equal(reloaded.auto.length, 0)
  await click('paRemove')
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.confirmed.pa, 0)
})
test('portable report keeps the source links to both pitches and a late candidate filter', (t) => {
  const dom = new JSDOM('<!doctype html>')
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    delete globalThis.document
  })
  const page = reportPage(scenario())
  const report = new JSDOM(page, { runScripts: 'dangerously', url: 'file:///match.html' })
  t.after(() => report.window.close())
  const doc = report.window.document
  const links = doc.querySelectorAll('.gapEvidence button[data-evidence]')
  assert.equal(links.length, 4)
  assert.equal(links[1].dataset.pitch, '2')
  assert.equal(links[2].dataset.pitch, '3')
  links[1].click()
  assert.match(doc.getElementById('time').textContent, /40\.500/)
  const scope = doc.getElementById('scope')
  scope.value = 'gapTurns'
  scope.onchange()
  assert.equal(scope.value, 'gapTurns')
  assert.match(doc.getElementById('title').textContent, /한이준 #00 후보/)
})

function withThrow(swing = false, tally) {
  const d = scenario({ tally })
  const v = d.analysis.vision
  const [first] = v.events
  first.platePlayers.catcher = first.platePlayers.batter.map((p) => ({ ...p, x: 518, y: 232 }))
  for (const p of first.platePlayers.batter) p.joints.splice(20, 4, 580, 292, 601, 294)
  const ball = Array.from({ length: 6 }, (_, i) => ({ ms: 8390 + 34 * i, x: 513 + 23 * i, y: 142 - 17 * i }))
  const flight = {
    id: 7,
    kind: 'return',
    ms: 8390,
    startMs: 8390,
    endMs: 8560,
    confirmed: 8560,
    view: 'plate',
    shotStart: first.shotStart,
    related: first.id,
    signals: ['fromPlate', 'acrossInfield'],
    player: [],
    ball
  }
  v.events.splice(1, 0, flight)
  if (swing) v.events.splice(1, 0, action(8, 6800, 'swing', 1))
  return d
}

test('a preceding lateral return belongs to the previous hitter, available in the later comparison only', () => {
  for (const swing of [true, false]) {
    const d = parseArchive(JSON.stringify(withThrow(swing)))
    const s = scorecard(d),
      [g] = s.gapTurns
    const r = g.previousReturn
    assert.equal(g.previousBatter, '윤서진')
    assert.equal(g.batter, '한이준')
    assert.deepEqual(
      [r.id, r.pitchId, r.samples, r.ms, r.known, r.swingId],
      [7, 1, 6, 8390, 8560, swing ? 8 : undefined]
    )
    assert.deepEqual([s.confirmed.pa, s.provisional.pa], [0, 0])
    const f = collection(d)
    const marks = collectionMenu(d, f).stops
    const comparison = f[marks.gapTurns[0]]
    assert.equal(comparison.known, 40500)
    assert.ok(
      !f.some((frame) => frame.known < 40500 && frame.items.some((r) => r.text.includes('삼진 여부 확인')))
    )
    const t = comparison.items.find((q) => q.gapTurn).text
    assert.match(t, /윤서진.*2스트라이크.*홈에서 옆으로 송구 후보.*삼진 여부 확인/)
    assert.match(t, swing ? /스윙 포착/ : /스윙 미관측/)
    assert.equal(f[marks.returns[0]].known, 8560)
    const motion = collectionMotions(d, f)
    assert.equal(motion.source(comparison, 7).known, 8560)
    assert.deepEqual(
      motion.at(motion.source(comparison, 7)).map((a) => a.id),
      swing ? [1, 8, 7] : [1, 7]
    )
    assert.deepEqual(
      motion.at(motion.source(comparison, 1)).map((a) => a.id),
      [1]
    )
    d.analysis.vision.events.find((e) => e.kind === 'return').review = 'reject'
    assert.equal(deriveGame(d).gapTurns[0].previousReturn, undefined)
  }
})
test('a lob or a missing next name check offers no strikeout review shortcut', () => {
  const d = withThrow()
  const e = d.analysis.vision.events[1]
  e.ball = Array.from({ length: 11 }, (_, k) => ({
    ms: 8390 + 34 * k,
    x: 513 - 3 * k,
    y: 155 - 11 * k + Math.round(0.5 * k * k)
  }))
  e.endMs = e.confirmed = e.ball.at(-1).ms
  e.signals = ['fromPlate']
  assert.ok(validateVision(d.analysis.vision))
  assert.equal(deriveGame(d).gapTurns[0].previousReturn, undefined)
  const d2 = withThrow()
  delete d2.analysis.vision.events[2].batterJerseys
  assert.deepEqual(deriveGame(d2).gapTurns, [])
  assert.ok(!collection(d2).some((f) => f.items.some((i) => i.text.includes('삼진 여부 확인'))))
})
test('a reviewer can inspect the home return without changing the missing name or recording a strikeout', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  const d = withThrow(true)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const show = () => get('analysisTabs').querySelector('[data-view=report]').click()
  show()
  const find = (text) =>
    [...get('reportSheets').querySelectorAll('.gapEvidence button')].find((b) => b.textContent.includes(text))
  find('홈 송구 후보').click()
  assert.match(get('collectTime').textContent, /40\.500/)
  assert.match(get('collectParkField').getAttribute('aria-label'), /홈 송구 후보/)
  show()
  find('윤서진 타석 검토').click()
  assert.match(get('paTitle').textContent, /윤서진/)
  show()
  await click('saveReport')
  const dom = new JSDOM(await downloaded(), { runScripts: 'dangerously' })
  t.after(() => dom.window.close())
  const doc = dom.window.document
  const btn = doc.querySelector('.gapEvidence button[data-pitch="7"]')
  btn.click()
  assert.match(doc.getElementById('time').textContent, /40\.500/)
  assert.match(doc.getElementById('clipTime').textContent, /홈 송구 후보.*08\.560/)
})

// A moving navy top and a stationary dark top cross in a fixed shot.
// Only the measured colour centres, never the swatches, belong in the file.
function leaving({
  same = false,
  pan = false,
  cut = false,
  pause = false,
  tally = 42,
  slow = false,
  swing = false
} = {}) {
  const d = withThrow(swing, tally),
    v = d.analysis.vision
  const p = v.events[0]
  p.ball = Array.from({ length: 9 }, (_, i) => ({ ms: 6300 + i * 25, x: 420 + 11 * i, y: 234 - i }))
  if (swing) {
    const a = v.events.find((e) => e.kind === 'swing')
    a.signals.push('swingArc')
    a.player = Array.from({ length: 7 }, (_, i) => ({ ms: a.ms - 100 + i * 32, x: 604, y: 205 }))
  }
  const ctx = createCanvas(960, 540).getContext('2d')
  const motion = new BoxWalk(),
    fw = new FollowWindow(),
    vision = { events: v.events }
  const swatches = {
    samples: (path) => path.map(({ ms }) => ({ ms, v: same ? [20, 20, 21] : [15, 20, 62] }))
  }
  for (let i = 0; i <= 33; i++) {
    const ms = p.ms + i * 100
    const shift = { x: pan ? i * 2 : 0, y: 0 }
    ctx.fillStyle = '#dcaf90'
    ctx.fillRect(0, 0, 960, 540)
    ctx.fillStyle = '#131516'
    ctx.fillRect(516, 140, 36, 95)
    ctx.fillStyle = '#0f143e'
    if (!pause || i < 16 || i > 20) ctx.fillRect(579 - Math.max(0, i - 13) * (slow ? 2 : 9), 173, 33, 53)
    const shirt = motion.observe(p, ms, shift, ctx.getImageData(0, 0, 960, 540).data, swatches)
    fw.observe(vision, {
      ms,
      view: 'plate',
      camera: { start: cut && i > 17 ? 8000 : 5400, ...shift },
      events: i === 2 ? [p] : [],
      shirt
    })
  }
  v.follow[0] = vision.follow[0]
  return d
}
test('a moving uniform crosses the fixed box, becomes visible in 3D on its own clock and can be revisited at the later table', () => {
  for (const swing of [false, true]) {
    const data = leaving({ swing })
    assert.ok(validateVision(data.analysis.vision))
    const d = parseArchive(JSON.stringify(data)),
      s = d.scorecard
    const p = d.analysis.vision.follow[0]
    assert.ok(p.cross.length > 20)
    const [k] = s.estimates
    assert.deepEqual([k.code, k.pitchId, k.known, k.crossing.nextId], ['K', 1, 40500, 2])
    assert.match(k.reason, swing ? /스윙 포착/ : /스윙 미관측/)
    assert.ok(!k.playState)
    assert.deepEqual([s.confirmed.pa, s.provisional.pa], [0, 0])
    const f = collection(d),
      stops = collectionMenu(d, f).stops,
      motion = collectionMotions(d, f)
    const walk = f[stops.crossings[0]],
      later = f[stops.gapTurns[0]]
    assert.equal(walk.known, p.known)
    assert.ok(!f.slice(0, stops.gapTurns[0]).some((r) => r.items.some((i) => i.crossingId)))
    assert.equal(motion.source(later, -1), walk)
    const seq = motion.at(walk),
      out = seq[0].batterWalk
    const early = motion.at(motion.source(later, 1))
    assert.equal(early[0].batterWalk, undefined)
    const x = (ms) =>
      replayScene(seq, ms)
        .people.filter((q) => q.id === 'batter')
        .map((q) => q.x)
    assert.ok(x(out[0].ms)[0] < 0)
    assert.ok(x(out.at(-1).ms)[0] > 0)
    assert.equal(x(out.at(-1).ms).length, 1)
    assert.equal(motion.at(motion.source(later, 7))[0].batterWalk, undefined)
  }
})
test('an ambiguous top, slow shift, stationary camera failure, gap or cut cannot establish an exit', () => {
  for (const opt of [{ same: true }, { pan: true }, { slow: true }, { pause: true }, { cut: true }]) {
    const d = leaving(opt)
    assert.equal(d.analysis.vision.follow[0]?.cross, undefined)
    assert.ok(!deriveGame(d).estimates.some((e) => e.crossing))
  }
  const d = leaving()
  const follow = d.analysis.vision.follow[0]
  for (const edit of [
    (f) => (f.cross[2][0] = f.cross[1][0]),
    (f) => f.cross[3].splice(1, 1, -1),
    (f) => (f.cross[6][3] = 1),
    (f) => (f.cross[4][2] = 2550),
    (f) => f.cross.splice(5, 6),
    (f) => (f.cut = f.ms + 3000)
  ]) {
    const p = structuredClone(d)
    edit(p.analysis.vision.follow[0])
    assert.ok(!validateVision(p.analysis.vision))
  }
  assert.ok(follow.cross)
  for (const remove of [
    (v) => v.events.splice(1, 1),
    (v) => delete v.events[2].batterJerseys,
    (v) => delete v.follow[0].cross,
    (v) => v.events[0].ball.splice(6)
  ]) {
    const x = structuredClone(d)
    remove(x.analysis.vision)
    assert.ok(!deriveGame(x).estimates.some((e) => e.crossing))
  }
})
