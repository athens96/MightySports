import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { makeJerseyReader, jerseyReadings, jerseySize } from '../engine/jersey.mjs'
import { checkJersey, jerseyLabel } from '../public/jersey-check.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { validateVision } from '../public/observations.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { reportPage } from '../public/report-page.mjs'
import { gameData } from './game-fixture.mjs'
import { loadTool } from './dom-fixture.mjs'

const joints = () => [440, 180, 480, 180, ...Array(8).fill(-1), 445, 244, 475, 244, ...Array(8).fill(-1)]
function uniform(no = '17') {
  const d = gameData(),
    action = d.analysis.vision.events[1]
  action.shotStart = 3700
  action.player = [3900, 4000, 4100].map((ms) => ({ ms, x: 460, y: 214, joints: joints() }))
  action.jerseys = [
    { no, points: action.player.map(({ ms }, i) => ({ ms, x: 462, y: 206, weight: [930, 200, 510][i] })) }
  ]
  return d
}

test('several affine projections are still one physical frame, requiring adjacent digits in the right order', async () => {
  let input,
    reads = 0,
    releases = 0
  const log = new Float32Array(jerseySize[0] * 15 * 9 * 13)
  const paint = (pos, k, side, offset = 0) => {
    for (let view = 0; view < jerseySize[0]; view++) {
      const key = view * 15 * 117 + (3 + offset) * 13 + pos
      log[key + k * 117] = 14
      log[key + (11 + side) * 117] = 16
    }
  }
  const read = makeJerseyReader(
    async (values) => {
      input = values
      reads++
      return {
        data: log,
        dispose() {
          releases++
        }
      }
    },
    960,
    540
  )
  const data = new Uint8ClampedArray(960 * 540 * 4)
  for (let i = 0; i < data.length; i += 4) data[i + 1] = ((i >> 2) % 960) % 83
  const q = joints()
  assert.equal(await read(data, Array(24).fill(-1)), undefined)
  assert.equal(reads, 0)
  paint(4, 0, 0)
  assert.equal(await read(data, q), undefined)
  paint(7, 0, 1)
  const r = await read(data, q)
  assert.equal(r.matches.length, 1)
  assert.equal(r.matches[0].no, '00')
  assert.equal(r.matches[0].weight, 1990)
  assert.equal(
    input.some((n) => n !== 0),
    false
  )
  assert.equal(releases, 2)
  const frames = new Map([[3900, { ...r, joints: q }]])
  const event = uniform().analysis.vision.events[1]
  assert.deepEqual(jerseyReadings(event, frames), [])
  event.player[0].joints = q
  const raw = jerseyReadings(event, frames)
  assert.equal(raw[0].points.length, 1)
  event.shotStart = 3901
  assert.deepEqual(jerseyReadings(event, frames), [])
  log.fill(0)
  paint(4, 4, 0)
  paint(7, 2, 1, 2)
  assert.equal(await read(data, q), undefined)
  log.fill(0)
  paint(4, 4, 1)
  paint(7, 2, 0)
  assert.equal(await read(data, q), undefined)
})

test('jersey numbers are compared after the caption is resolved and never change a line or the score', () => {
  const d = uniform()
  assert.ok(validateVision(d.analysis.vision))
  const out = deriveGame(parseArchive(JSON.stringify(d)))
  const [r] = out.jerseys
  assert.deepEqual(
    [r.pitchId, r.side, r.name, r.no, r.status, r.best, r.known, r.frames],
    [2, 'away', '김도윤', '17', 'agree', 3900, 4200, 3]
  )
  const s = scorecard(d),
    baseline = scorecard(gameData())
  assert.deepEqual(s.provisional, baseline.provisional)
  assert.deepEqual(s.confirmed, baseline.confirmed)
  assert.deepEqual(s.jerseys, [r])
  const frames = collection(d)
  const indices = collectionStops(frames).jerseys
  assert.deepEqual(
    indices.map((i) => frames[i].known),
    [4200]
  )
  const item = frames[indices[0]].items.find((i) => i.jersey)
  assert.equal(item.at, 3900)
  assert.match(item.text, /등번호 #17.*자막과 일치/)
  assert.equal(item.evidenceId, 2)
  const pitch = out.groups[0].pitches.find((p) => p.id === 2)
  assert.deepEqual(pitch.facts.find((f) => f.jersey).jersey, r)
  d.analysis.vision.events[1].review = 'reject'
  assert.deepEqual(deriveGame(d).jerseys, [])
  assert.deepEqual(collectionStops(collection(d)).jerseys, [])
})

test('disagreements, unknown captions, mistaken teams, duplicate numbers and thin evidence never assign a pitcher', () => {
  const d = uniform('00')
  d.analysis.lineup.push({ side: 'away', slot: 'P', name: '강진우', no: '00' })
  const [r] = deriveGame(d).jerseys
  assert.deepEqual(
    [r.status, r.name, r.no, r.caption, r.captionNo],
    ['conflict', '강진우', '00', '김도윤', '17']
  )
  assert.match(jerseyLabel(r), /불일치/)
  assert.deepEqual(scorecard(d).provisional, scorecard(gameData()).provisional)
  const candidate = deriveGame(d).groups[0].pitches.find((p) => p.id === 2)
  candidate.identity = { pitcher: '강진우', pitcherNo: '00', pitcherFromNumber: true }
  const read = (blocked = () => false) => checkJersey(candidate, d.analysis.lineup, { blocked })
  assert.equal(read().status, 'candidate')
  assert.equal(
    read((s) => s.ms === 3900),
    undefined
  )
  const e = candidate.actions[0],
    votes = e.jerseys[0]
  e.hold = true
  assert.equal(read(), undefined)
  delete e.hold
  d.analysis.lineup.push({ side: 'away', slot: 'P', name: '문세진', no: '00' })
  assert.equal(read(), undefined)
  d.analysis.lineup.pop()
  e.jerseys.push({ ...votes, no: '17' })
  assert.equal(read(), undefined)
  e.jerseys.pop()
  const [a, b, c] = votes.points
  votes.points = [a, { ...b, ms: a.ms + 33, weight: 800 }]
  assert.equal(read(), undefined)
  votes.points = [
    { ...a, weight: 1980 },
    { ...c, weight: 50 }
  ]
  assert.equal(read(), undefined)
  votes.points = [a, c]
  assert.equal(read().no, '00')
  d.analysis.lineup.pop()
  assert.equal(read(), undefined)
})

test('separate digit votes require two complete readings, never a constructed or roster-forced number', () => {
  const d = uniform()
  d.analysis.lineup.push({ side: 'away', slot: 'P', name: '문세진', no: '47' })
  const pitch = deriveGame(d).groups[0].pitches.find((p) => p.id === 2)
  const e = pitch.actions[0]
  const [a, b, c] = e.jerseys[0].points
  const read = (blocked = () => false) => checkJersey(pitch, d.analysis.lineup, { blocked })
  const option = (no, values) => ({ no, points: values.map(([q, weight]) => ({ ...q, weight })) })
  // The strongest complete roster pair is 47. Independent frames favour 1
  // in the first position, even though 18 isn't worn by a roster pitcher.
  e.jerseys = [
    option('47', [
      [a, 810],
      [b, 580]
    ]),
    option('17', [
      [a, 300],
      [c, 443]
    ]),
    option('18', [
      [b, 920],
      [c, 1180]
    ]),
    option('07', [[{ ...b, ms: 4050 }, 700], [c, 1020]])
  ]
  assert.equal(read().no, '17')
  assert.equal(read().frames, 2)
  assert.equal(read((s) => s.ms === 4100).no, '47')
  const [other, pair, left, right] = e.jerseys
  e.jerseys = [left, right]
  assert.equal(read(), undefined)
  e.jerseys = [other, left, right]
  assert.equal(read().no, '47')
  // Multiple numbers on the same image must not amplify one weak observation.
  e.jerseys = [
    other,
    pair,
    ...['12', '13', '14', '15'].map((n) =>
      option(n, [
        [a, 490],
        [b, 310]
      ])
    )
  ]
  assert.equal(read().no, '47')
})

test('untrusted jersey evidence must have corresponding joints, a unique pair and a consistent camera clock', () => {
  for (const edit of [
    (e, q, r) => r.points.reverse(),
    (e, q, r) => r.points.push(r.points[0]),
    (e, q, r) => r.points[1].ms++,
    (e, q, r) => (r.points[1].weight = 1991),
    (e, q, r) => (r.points[1].x = 222),
    (e, q, r) => (r.no = 'x'),
    (e, q, r) => e.jerseys.push(r),
    (e, q) => (q.joints = Array(24).fill(-1)),
    (e) => delete e.shotStart,
    (e) => (e.jerseys = [null])
  ]) {
    const d = uniform(),
      v = d.analysis.vision,
      e = v.events[1]
    edit(e, e.player[0], e.jerseys[0])
    assert.equal(validateVision(v), false)
    assert.throws(() => parseArchive(JSON.stringify(d)))
  }
})

test('the player sheet, game report, at-bat evidence and collection link the measured shirt time to the correct player', async (t) => {
  const { get, click } = await loadTool(t)
  const d = uniform()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const view = (name) =>
    get('analysisTabs')
      .querySelector('[data-view=' + name + ']')
      .click()
  view('players')
  get('teamChoice').querySelector('[data-team=home]').click()
  assert.equal(get('playerTables').querySelector('.jerseyEvidence'), null)
  get('teamChoice').querySelector('[data-team=away]').click()
  const panel = get('playerTables').querySelector('.jerseyEvidence')
  assert.match(panel.textContent, /김도윤 #17/)
  panel.querySelector('button').click()
  assert.match(get('collectTime').textContent, /04\.200/)
  assert.match(get('collectEvent').textContent, /03\.900/)
  get('collectScope').value = 'jerseys'
  get('collectScope').onchange()
  assert.equal(get('collectCursor').max, '0')
  assert.equal(get('collectJersey').hidden, false)
  await click('collectJersey')
  assert.equal(get('simKind').value, 'jersey')
  assert.equal(get('simTime').value, '3900')
  assert.match(get('simReading').textContent, /#17.*462, 206/)
  assert.equal(get('simPrev').disabled, true)
  await click('simNext')
  assert.equal(get('simTime').value, '4000')
  await click('simNext')
  assert.equal(get('simNext').disabled, true)
  await click('simulationClose')
  view('report')
  get('reportSheets').querySelector('.jerseyEvidence button').click()
  assert.match(get('collectTime').textContent, /04\.200/)
  view('atBats')
  get('paPitches').querySelectorAll('button')[1].click()
  get('paEvidence').querySelector('button').click()
  assert.equal(get('simTime').value, '3900')
  assert.equal(get('simKind').value, 'jersey')
  await click('simulationClose')
  view('atBats')
  await click('pa3D')
  assert.equal(get('simKind').value, 'ball')
  assert.ok(get('simKind').querySelector('[value=jersey]').disabled)
})

test('the offline document opens the confirmation step, preserves the measurement time and omits model inputs', (t) => {
  const dom = new JSDOM('<!doctype html>')
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    delete globalThis.document
  })
  const page = reportPage(uniform())
  assert.doesNotMatch(page, /"joints"|"weight"|data:video|\.onnx/)
  const report = new JSDOM(page, { runScripts: 'dangerously', url: 'file:///match.html' })
  t.after(() => report.window.close())
  const doc = report.window.document,
    link = doc.querySelector('.jerseyEvidence button[data-evidence]')
  assert.match(link.textContent, /03\.900/)
  link.click()
  assert.match(doc.getElementById('time').textContent, /04\.200/)
  assert.match(doc.getElementById('title').textContent, /등번호 #17/)
  const scope = doc.getElementById('scope')
  scope.value = 'jerseys'
  scope.onchange()
  assert.equal(scope.value, 'jerseys')
  assert.match(doc.getElementById('title').textContent, /등번호 #17/)
})
