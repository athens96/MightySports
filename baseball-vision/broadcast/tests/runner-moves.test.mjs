import test from 'node:test'
import assert from 'node:assert/strict'
import { RecordBook } from '../public/record.mjs'
import { action, feed, dataFor, estimateData } from './game-fixture.mjs'
import { deriveGame } from '../public/game.mjs'
import { manualPlay, parseArchive, revisePlay } from '../public/analysis.mjs'
import { collection, collectionMenu, collectionMotions, collectionStats } from '../public/collection.mjs'
import { validateVision } from '../public/observations.mjs'
import { boxHold, batterFoot } from '../public/follow.mjs'
import { loadTool } from './dom-fixture.mjs'
const frames = () =>
  Array.from({ length: 15 }, (_, i) => {
    const ms = 1900 + i * 100
    const joints = Array(17).fill(null)
    joints[11] = { c: 0.8, x: 514, y: 247 }
    joints[15] = { c: 0.8, x: 514 + (i % 3), y: 296 }
    const foot = batterFoot({
      ms,
      view: 'plate',
      poseSample: true,
      people: [{ id: 10, role: 'batter', joints }]
    })
    return { start: 1400, ms, foot }
  })
function routeGame(type = 'joint', options = {}) {
  const book = new RecordBook()
  const from = type === 'pair' ? 5 : 1,
    joint = type === 'joint',
    out = type === 'out'
  const before = { counts: [1, joint ? 2 : 1, 1], graphics: { bases: from, pitchTally: 20 } }
  feed(book, 0, 5000, before)
  if (!joint && !options.once)
    feed(book, 5000, 7000, { counts: [2, 1, 1], graphics: { bases: from, pitchTally: 21 } })
  else feed(book, 5000, 7000, before)
  if (options.stop) book.feed(7000, { kind: options.stop })
  feed(book, options.stop ? 7250 : 7000, 12800, {
    counts: joint ? [0, 0, 2] : [2, 1, out ? 2 : 1],
    graphics: {
      bases: options.to ?? (out ? 0 : from + 1),
      pitchTally: options.tally ?? 21,
      pitcher: options.pitcher ?? '김도윤',
      ...(joint ? { batter: '박건우', slot: 5 } : {})
    }
  })
  const { vision } = estimateData({ field: true }).analysis
  const pitch = vision.events[0]
  pitch.shotStart = 1400
  pitch.ball = Array.from({ length: 8 }, (_, i) => ({ ms: 1900 + i * 25, x: 421 + i * 8, y: 222 + i }))
  const swing = {
    ...action(2, 2500, 'swing', 1),
    signals: ['batter', 'swingArc'],
    startMs: 2300,
    endMs: 2800,
    confirmed: 2900,
    shotStart: 1400
  }
  swing.player = Array.from({ length: 8 }, (_, i) => ({
    ms: 2300 + i * 60,
    x: 514 + i * 2,
    y: 246,
    joints: Array(24).fill(-1)
  }))
  if (joint) vision.events.push(swing)
  const cut = 3400
  vision.events.push({ ...action(3, 3500, 'inplay', 1), shotStart: cut, view: 'field' })
  const f = vision.follow[0]
  Object.assign(f, { plateMs: 740, fieldMs: 1650, cut, box: boxHold(frames(), pitch, cut) })
  for (let k = 0; k < 2; k++) {
    const e = {
      ...action(4 + k, 3600, 'run', 1),
      shotStart: cut,
      startMs: 3600,
      endMs: 4560,
      confirmed: 4560 + (k ? (options.delay ?? 0) : 0),
      view: 'running',
      signals: ['bodyTravel', 'silhouette', k ? 'coverSecond' : 'towardSecond']
    }
    for (let i = 0; i <= 16; i++) {
      const x = k ? 501 - i : 580 - i * 6,
        foot = k ? 284 : 299 - i
      e.player.push({
        ms: 3600 + 60 * i,
        x,
        y: foot - 12,
        foot,
        diamond: [486, 433, 183, -49, -183, -45, 122, 479, 282]
      })
    }
    vision.events.push(e)
  }
  return dataFor(book, vision)
}

test('follow stores only sampled feet and hips from a single stationary batter across the swing', () => {
  const pitch = { ms: 2000 }
  const cut = 3400
  const rows = frames()
  const pose = boxHold(rows, pitch, cut)
  assert.equal(pose.length, 15)
  assert.equal(batterFoot({ view: 'plate', people: [] }), undefined)
  for (const change of [
    (f) => f.splice(5, 3),
    (f) => f[5].foot.id++,
    (f) => (f[13].foot.ankles[0].x += 86),
    (f) => (f[14].foot.y += 60),
    (f) => f.splice(11)
  ]) {
    const copy = frames()
    change(copy)
    assert.equal(boxHold(copy, pitch, cut), undefined)
  }
  const { vision } = routeGame().analysis
  assert.ok(validateVision(vision))
  for (const q of [
    [3230, 514, 296, 514, 247],
    [3400, 514, 296, 514, 247],
    [3300, 210, 292, 514, 247],
    [3300, 514, 300, 514, 460],
    undefined
  ]) {
    vision.follow[0].box[14] = q
    assert.equal(validateVision(vision), false)
  }
})
test('one swing can suggest a K and an independent 1→2 runner review only when the next batter is seen', () => {
  for (const delay of [0, 150]) {
    const d = parseArchive(JSON.stringify(routeGame('joint', { delay })))
    const g = deriveGame(d)
    const [r] = g.advances
    assert.equal(g.estimates[0].code, 'K')
    assert.deepEqual([r.from, r.to, r.joint, r.known, r.ms], [1, 2, true, 7500, 2000])
    assert.equal(r.candidate, undefined)
    assert.equal(r.code, undefined)
    for (const h of [d.scorecard.confirmed, d.scorecard.provisional]) assert.equal(h.pa, 0)
    const f = collection(d),
      menu = collectionMenu(d, f),
      m = collectionMotions(d, f)
    const [k] = menu.stops.baseMoves
    assert.equal(f[k].known, r.known)
    assert.ok(!f.slice(0, k).some((h) => h.items.some((i) => i.baseMove)))
    const choices = m.choices(f[k])
    assert.ok(choices.some((c) => c.id === r.pitchId))
    const clip = m.source(f[k], r.route.replayId)
    assert.equal(clip.known, 4560 + delay)
    assert.deepEqual(
      m
        .at(clip)
        .filter((x) => x.kind === 'run')
        .map((x) => x.id),
      [4, 5]
    )
    if (delay) assert.ok(!m.at(m.source(f[k], 4)).some((x) => x.id === 5))
    assert.deepEqual(collectionStats(d, f).at(k).rows, [])
  }
})
test('keep a second runner on third and separate a runner out from the batter on simultaneous or delayed lights', () => {
  for (const once of [true, false]) {
    const d = routeGame('out', { once })
    const g = deriveGame(d),
      [h] = g.advances
    assert.equal(h.runnerOut, true)
    assert.deepEqual(h.after, [2, 1, 2])
    assert.equal(g.groups[0].last.continued, true)
    assert.deepEqual(g.groups[0].last.conflicts, [])
    assert.deepEqual(g.estimates, [])
    assert.equal(h.code, undefined)
    assert.equal(h.afterBases, 0)
  }
  const [p] = deriveGame(routeGame('pair', { tally: 22 })).advances
  assert.deepEqual([p.from, p.to, p.beforeBases, p.afterBases, p.tallyGap], [1, 2, 5, 6, true])
  assert.equal(p.code, undefined)
})
test('no route verdict without a distinct other player, through cuts in collection or with incompatible lamps', () => {
  for (const k of ['joint', 'out', 'pair']) {
    for (const options of [
      { pitcher: '정현수' },
      ...['gap', 'review', 'manual', 'advert', 'frozen'].map((stop) => ({ stop })),
      { to: k === 'out' ? 4 : 3 },
      ...(k === 'pair' ? [] : [{ tally: 22 }])
    ]) {
      const g = deriveGame(routeGame(k, options))
      assert.deepEqual(g.advances, [], JSON.stringify({ k, options }))
      assert.ok(!g.estimates.some((t) => t.parallel))
    }
    for (const change of [
      (v) => v.events.pop(),
      (v) => (v.events.at(-2).review = 'reject'),
      (v) => (v.events[0].hold = true),
      (v) => v.events.push(action(6, 3750, 'contact', 1))
    ]) {
      const d = routeGame(k)
      change(d.analysis.vision)
      assert.deepEqual(deriveGame(d).advances, [])
    }
  }
  for (const change of [
    (v) => delete v.follow[0].box,
    (v) => (v.events[1].signals = ['wristTurn']),
    (v) => v.events[0].ball.splice(4)
  ]) {
    const d = routeGame()
    change(d.analysis.vision)
    assert.ok(!deriveGame(d).advances.length)
    assert.ok(!deriveGame(d).estimates.some((x) => x.code === 'K'))
  }
})
test('save and edit the runner independently of a strikeout at the same millisecond', async (t) => {
  const d = routeGame()
  const [r] = deriveGame(d).advances
  for (const code of ['K', 'SB'])
    revisePlay(d.analysis, null, manualPlay({ ...r, code, targetBase: 2, runner: '김진수 #4' }, r.ms), 9800)
  const s = parseArchive(JSON.stringify(d)).scorecard
  assert.equal(s.confirmed.pa, 1)
  assert.equal(s.confirmed.home.batters.find((b) => b.name === '김진수').stolenBases, 1)
  assert.equal(s.confirmed.home.batters.find((b) => b.name === '한이준').so, 1)
  assert.equal(s.advances[0].code, 'SB')
  const { get } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  const review = get('advanceReview')
  assert.match(review.textContent, /동시 진루 가능/)
  assert.ok(review.querySelector('button[title="주루 장면 3D 재생"]'))
  review.querySelector('tbody tr td:last-child button').click()
  const form = get('playForm'),
    item = (key) => form.elements.namedItem(key)
  assert.equal(item('code').value, 'SB')
  assert.equal(item('targetBase').value, '2')
  assert.equal(item('runner').value, '김진수 #4')
  item('code').value = 'K'
  form.requestSubmit()
  assert.equal(form.hidden, false)
  item('code').value = 'ADV'
  form.requestSubmit()
  assert.equal(form.hidden, true)
  assert.match(review.textContent, /주자 진루/)
})
