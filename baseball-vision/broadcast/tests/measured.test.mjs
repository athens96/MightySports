import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { checkTime } from './check-time.mjs'
import { checkNews, newsTotals } from './check-news.mjs'
import { mayReference } from './may-reference.mjs'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { replayScene } from '../public/park-scene.mjs'
import { checkClipSwings } from './swing-checks.mjs'
import { checkRoles } from './role-checks.mjs'
import { unseenReference } from './check-unseen.mjs'

test('measured segments retain every marked pitch and the two independent approaches, without game results', () => {
  for (const [i, clip] of recordedClips.slice(0, 2).entries()) {
    const d = parseArchive(JSON.stringify(clip))
    const count = i === 0 ? 8 : 11
    const { comparison } = d.scorecard.quality
    assert.equal(comparison.reviewed.expected, count)
    assert.equal(comparison.reviewed.found, count)
    assert.equal(comparison.reviewed.withBall, count)
    assert.equal(comparison.reviewed.extra, 0)
    assert.equal(comparison.reviewed.duplicated, 0)
    const roles = checkRoles('MBC' + (i + 1), d.analysis.vision.events, comparison)
    assert.deepEqual(roles.swapped, [])
    assert.equal(roles.correct, count)
    const xy = comparison.centers
    assert.equal(xy.expected, i === 0 ? 26 : 32)
    assert.ok(xy.aligned >= (i === 0 ? 25 : 31))
    assert.equal(xy.aligned, xy.measured)
    for (const row of comparison.rows.filter((r) => r.status === 'found')) {
      const e = d.analysis.vision.events.find((a) => a.id === row.pitchId)
      for (const p of e.ball) {
        const scene = replayScene([e], p.ms)
        assert.deepEqual(scene.people.map((a) => a.role).sort(), ['batter', 'catcher', 'pitcher'])
        assert.equal(scene.ball.at(-1).ms, p.ms)
      }
    }
    assert.equal(d.scorecard.final.status, 'unknown')
    assert.equal(d.scorecard.provisional.pa, 0)
    const towardBase = d.scorecard.field.find((s) => s.routes.length)
    assert.equal(towardBase.routes[0].to, i)
    assert.equal(towardBase.arrivals[0].to, i)
    if (i === 0) {
      const nearEdit = d.analysis.vision.events.filter((e) => e.ms > 50000 && e.ms <= 52000)
      assert.deepEqual(
        nearEdit.map((e) => e.kind),
        ['pitch', 'swing']
      )
      assert.equal(nearEdit[1].related, nearEdit[0].id)
      assert.ok(nearEdit[0].signals.includes('plateReturn'))
      assert.ok(nearEdit[0].startMs >= 50533)
      assert.equal(nearEdit[0].ball.length, 13)
      assert.deepEqual(
        nearEdit[0].ball.slice(0, 3).map((p) => p.ms),
        [51400, 51433, 51467]
      )
    } else {
      // The small white ball is visible against the blue sign on frame 1075.
      const pitch = d.analysis.vision.events.find((e) => e.kind === 'pitch' && e.ms === 35700)
      const point = pitch.ball.find((p) => p.ms === 35833)
      assert.ok(point && Math.hypot(point.x - 462, point.y - 244) <= 3)
      assert.deepEqual(
        d.analysis.vision.events
          .filter((e) => e.signals.includes('plateReturn'))
          .map((e) => [e.ms, e.ball.length]),
        [
          [34200, 6],
          [35700, 12]
        ]
      )
    }
  }
})
test('a running link plays the measured first-base shot, filters related field views and opens their collection time', async (t) => {
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=2&view=running' })
  assert.equal(get('simulation').hidden, false)
  assert.equal(get('simTime').min, '42367')
  assert.equal(get('simRows').children.length, 6)
  const cues = get('simCues')
  assert.equal(cues.hidden, false)
  assert.equal(cues.children.length, 2)
  assert.match(cues.children[0].textContent, /1루 방향 공/)
  assert.match(cues.children[1].textContent, /1루 접근 추정/)
  const park = get('simPark'),
    layout = park.querySelector('[data-layout]')
  cues.children[0].click()
  assert.equal(get('simTime').value, '43233')
  assert.match(layout.textContent, /1루 확대/)
  assert.match(get('simParkField').getAttribute('aria-label'), /선수.*공 표시.*주루선 접근 추정/)
  for (const v of ['infield', 'all', 'real', 'follow']) {
    park.querySelector('[data-viewpoint="' + v + '"]').click()
    assert.equal(layout.textContent.includes('1루 확대'), v === 'follow')
    if (v === 'real') {
      assert.match(get('simParkField').getAttribute('aria-label'), /^리얼 3D.*공 표시.*주루선 접근 추정/)
      assert.equal(get('simTime').value, '43233')
    }
  }
  cues.children[1].click()
  // Frame 1315 (43.833s at 30 fps) is where the lead foot overlaps
  // the bag. The cue must use a real pose within one pose interval.
  const recording = parseArchive(JSON.stringify(recordedClips[1]))
  const play = recording.scorecard.field.find((f) => f.shot === 42367)
  assert.equal(play.besideFirst, true)
  const still = recording.analysis.vision.events.find(
    (e) => e.shotStart === play.shot && e.signals.includes('besideThrow')
  )
  assert.equal(still.kind, 'stance')
  assert.ok(still.player.length >= 10)
  assert.ok(still.player.some((q) => Math.abs(q.ms - 43233) < 80))
  assert.ok(still.player.some((q) => Math.abs(q.ms - 43833) < 80))
  assert.equal(still.uniform, undefined)
  const route = play.routes.find((r) => r.to === 1)
  assert.equal(get('simTime').value, String(route.ms))
  assert.ok(Math.abs(route.ms - Math.round((1315 * 1000) / 30)) <= 100)
  const actor = recording.analysis.vision.events.find((e) => e.id === route.eventId)
  assert.ok(actor.player.some((p) => p.ms === route.ms && p.joints && p.diamond))
  await click('simulationClose')
  assert.equal(cues.children.length, 0)
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  const filter = get('fieldFilter')
  for (const value of ['paired', 'base', 'first']) {
    filter.value = value
    filter.onchange()
    assert.match(get('fieldList').textContent, /1루 방향 공/)
  }
  assert.equal(get('fieldList').querySelectorAll('tbody tr').length, 1)
  get('fieldList').querySelector('td:last-child button').click()
  assert.equal(get('captureView').hidden, false)
  assert.match(get('collectEvent').textContent, /1루 방향/)
  get('collectScope').value = 'field'
  get('collectScope').onchange()
  assert.equal(get('collectScope').value, 'field')
  await click('measuredRunning')
  assert.equal(get('simulation').hidden, false)
})

test('night and split-light telecasts keep the original reference window, pitch roles and measured centers', async (t) => {
  assert.equal(recordedClips.length, 14)
  for (const [number, count, centers] of [
    [3, 14, 40],
    [4, 12, 42]
  ]) {
    const d = parseArchive(JSON.stringify(recordedClips[number - 1]))
    const c = d.scorecard.quality.comparison
    const { recording, roles } = unseenReference(number)
    assert.equal(checkRoles(recording, d.analysis.vision.events, c, [...roles.values()]).correct, count)
    assert.equal(c.original.found, count)
    assert.equal(c.original.withBall, count)
    assert.equal(c.original.extra + c.original.duplicated, 0)
    assert.equal(c.centers.expected, centers)
    assert.ok(c.centers.aligned >= 36)
    assert.equal(c.centers.aligned, c.centers.measured)
    assert.equal(d.scorecard.final.status, 'unknown')
  }
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=4' })
  assert.match(get('analysisOrigin').textContent, /그늘진 타석/)
  assert.match(get('pitchCheckSummary').textContent, /12\/12구/)
  await click('measuredReplay')
  assert.equal(get('simulation').hidden, false)
  await click('simulationClose')
  const menu = get('measuredClip')
  menu.value = '4'
  await menu.onchange()
  assert.match(get('analysisOrigin').textContent, /야간 경기/)
  assert.match(get('pitchCheckSummary').textContent, /14\/14구/)
})

test('measured deep link starts on pitch discrepancies, opens real 3D coordinates, and keeps practice and reviews separate', async (t) => {
  const { get, click, saved } = await loadTool(t, { query: '?input=measured&clip=2' })
  assert.equal(get('analysisPanel').hidden, false)
  assert.equal(get('measuredInfo').hidden, false)
  assert.match(get('analysisOrigin').textContent, /MBC 보도 2/)
  assert.match(get('pitchCheckSummary').textContent, /11\/11구/)
  assert.match(get('ballSummary').textContent, /5px 이내 \d+\/32점/)
  get('ballCheck').open = true
  get('ballCheckList').querySelector('tbody button').click()
  assert.equal(get('simulation').hidden, false)
  assert.equal(get('simTime').value, String(Math.round(548000 / 30)))
  assert.match(get('simField').getAttribute('aria-label'), /기준 .507, 248. · 측정/)
  assert.equal(get('simPlay').textContent, '좌표 재생')
  await click('simulationClose')
  get('analysisTabs').querySelector('[data-view=match]').click()
  await click('measuredReplay')
  assert.equal(get('simulation').hidden, false)
  assert.match(get('playLabel').textContent, /34.200/)
  assert.match(get('playDetail').textContent, /공 6점/)
  assert.match(get('playDetail').textContent, /타자 .*포수/)
  get('simTime').value = 34250
  get('simTime').oninput()
  assert.match(get('simParkField').getAttribute('aria-label'), /선수 3명 · 공 표시/)
  const park = get('simPark')
  assert.equal(park.querySelector('[data-layout]').textContent, '투구 확대')
  park.querySelector('[data-viewpoint=all]').click()
  assert.equal(park.querySelector('[data-layout]').textContent, '')
  park.querySelector('[data-viewpoint=follow]').click()
  assert.equal(park.querySelector('[data-layout]').textContent, '투구 확대')
  await click('simulationClose')
  await click('excludeAction')
  await click('saveAnalysis')
  const d = await saved()
  assert.equal(d.scorecard.quality.comparison.original.found, 11)
  assert.equal(d.scorecard.quality.comparison.reviewed.missed, 1)
  get('measuredClip').selectedIndex = 0
  get('measuredClip').onchange()
  assert.match(get('pitchCheckSummary').textContent, /8\/8구/)
  await click('measuredReplay')
  assert.match(get('playLabel').textContent, /51.500/)
  assert.match(get('playDetail').textContent, /공 13점/)
  await click('simulationClose')
  get('analysisSources').querySelector('[data-source=current]').click()
  assert.equal(get('measuredInfo').hidden, true)
  await click('saveAnalysis')
  const untouched = await saved()
  assert.equal(untouched.sourceType, 'practice')
  assert.equal(untouched.analysis.pitchChecks, undefined)
  assert.equal(untouched.scorecard.quality.detected, 0)
})

test('a swing belongs to the right pitch even across short edits and highly shaded views', () => {
  const bins = recordedClips.slice(0, 6).map((c) => checkClipSwings(parseArchive(JSON.stringify(c))))
  const sum = (key, field) => bins.reduce((n, b) => n + b[key][field], 0)
  assert.equal(sum('swing', 'marked'), 54)
  assert.equal(sum('swing', 'detected'), 54)
  assert.equal(sum('take', 'marked'), 7)
  assert.equal(sum('take', 'detected'), 0)
  assert.equal(sum('partial', 'marked'), 1)
  assert.equal(sum('bunt', 'marked'), 1)
  for (const b of bins) {
    assert.deepEqual(b.duplicate, [])
    assert.deepEqual(b.unmatched, [])
    for (const k of ['swing', 'take', 'partial', 'bunt']) assert.equal(b[k].noPitch, 0)
  }
})

test('consecutive broadcasts preserve motion, roles and measured points across the caption and replay edits', async (t) => {
  for (const number of [5, 6]) {
    const d = parseArchive(JSON.stringify(recordedClips[number - 1]))
    const { total, samples, pitches, recording, repeats } = mayReference(number)
    const c = d.scorecard.quality.comparison,
      events = d.analysis.vision.events
    assert.equal(c.original.found, total)
    assert.equal(c.original.withBall, total)
    assert.equal(c.original.extra + c.original.wrong + c.original.duplicated, 0)
    assert.equal(c.rows.filter((r) => r.kind === 'repeat' && r.status === 'clear').length, repeats)
    assert.equal(c.centers.expected, samples)
    assert.equal(c.centers.measured, c.centers.aligned)
    assert.ok(c.centers.aligned >= samples - (number === 5 ? 1 : 0))
    for (const p of c.centers.rows.filter((p) => p.status !== 'aligned')) {
      assert.equal(number, 5)
      assert.equal(Math.round((p.ms * 30) / 1000), 2718)
    }
    assert.equal(checkRoles(recording, events, c, pitches).correct, total)
    assert.equal(checkClipSwings(d).swing.detected, total)
    assert.equal(d.scorecard.final.status, 'unknown')
    if (number === 5) {
      const repeat = events.find((e) => e.kind === 'repeat' && Math.abs(e.ms - 93967) < 500)
      assert.ok(
        events.some((e) => e.kind === 'pitch' && e.id === repeat.related && Math.abs(e.ms - 90300) < 500)
      )
      const cluster = events.filter((e) => e.kind === 'pitch' && e.ms >= 46000 && e.ms <= 49000)
      assert.equal(cluster.length, 3)
      for (const e of cluster) {
        assert.ok(events.some((a) => a.kind === 'swing' && a.related === e.id))
        assert.ok(e.ball.every((p) => p.ms >= e.shotStart))
      }
    }
  }
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=5' })
  assert.match(get('analysisOrigin').textContent, /연속 삼진/)
  assert.match(get('pitchCheckSummary').textContent, /13\/13구/)
  const marks = parseArchive(JSON.stringify(recordedClips[4])).scorecard.quality.comparison.centers
  assert.ok(get('ballSummary').textContent.includes(marks.aligned + '/39점'))
  assert.match(get('analysisFoot').querySelector('a').href, /6819603/)
  await click('measuredReplay')
  assert.equal(get('simulation').hidden, false)
  await click('simulationClose')
  const menu = get('measuredClip')
  menu.value = '7'
  await menu.onchange()
  assert.match(get('analysisOrigin').textContent, /야간 홈런/)
  assert.match(get('pitchCheckSummary').textContent, /5\/5구/)
  assert.match(get('analysisFoot').querySelector('a').href, /6819468/)
})

test('the October first pass keeps the missed, extra and post-bunt detections separate from retests', () => {
  const read = (file) => readFileSync(new URL('../../docs/broadcast/' + file, import.meta.url))
  for (const [name, sha] of [
    ['mbc-october.csv', '4752de071ca5c9d904b10fea39d557eab452686f58d1a802e73cb50654a18564'],
    ['mbc-october-zone.csv', '5193db072624e26fb39a63f14a9525cae3d9bcb2cd49b9c06971b4b8a4a7b015']
  ]) {
    assert.equal(createHash('sha256').update(read(name)).digest('hex'), sha)
  }
  const rows = read('mbc-october-first.csv')
    .toString()
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((s) => s.split(','))
  const hit = rows.filter((r) => r[3] === 'found')
  assert.equal(hit.length, 20)
  assert.equal(rows.filter((r) => r[3] === 'miss').length, 9)
  assert.equal(rows.filter((r) => r[3] === 'extra').length, 3)
  assert.equal(rows.filter((r) => r[3] === 'clear').length, 1)
  assert.equal(hit.filter((r) => Number(r[8]) > 0).length, 19)
  assert.equal(
    rows.reduce((a, r) => a + Number(r[8]), 0),
    47
  )
  assert.equal(
    rows.reduce((a, r) => a + Number(r[7]), 0),
    83
  )
  assert.equal(hit.filter((r) => r[9] === 'swing' && r[10] === '1').length, 17)
  assert.equal(hit.filter((r) => r[9] === 'take' && r[10] === '1').length, 1)
})
test('October clips require an actual incoming center on every pitch, no repeated deliveries or phantom swings', () => {
  const rows = recordedClips.slice(0, 9).map(checkNews)
  const all = newsTotals(rows),
    oct = newsTotals(rows.slice(6))
  assert.deepEqual([all.expected, all.found, all.withBall, all.withCenter], [92, 92, 92, 92])
  assert.equal(all.centers, 276)
  assert.deepEqual(
    [oct.expected, oct.roles, oct.centers, oct.swings, oct.swingFound, oct.bunts, oct.takes],
    [29, 29, 83, 26, 25, 2, 1]
  )
  // Keep the missed original swing and its extra bunt explicit. The
  // post-run label review is scored separately on the same pitch IDs.
  assert.deepEqual([all.swings, all.swingFound, all.bunts, all.buntFound, all.falseBunts], [80, 79, 3, 3, 1])
  assert.deepEqual(
    [all.reviewedSwings, all.reviewedSwingFound, all.reviewedBunts, all.reviewedBuntFound],
    [79, 79, 4, 4]
  )
  assert.ok(oct.aligned >= 80)
  assert.equal(oct.zoneFound, 10)
  for (const field of [
    'offset',
    'duplicateSwings',
    'duplicateBunts',
    'unlinkedBunts',
    'buntSwings',
    'reviewedFalseBunts',
    'unlinkedSwings',
    'falseSwings',
    'swapped',
    'zoneExtra',
    'zoneOffset',
    'extra',
    'duplicated',
    'wrong'
  ])
    assert.equal(all[field], 0, field)
  assert.equal(oct.buntSwings, 0)
  const d = parseArchive(JSON.stringify(recordedClips[8]))
  const c = d.scorecard.quality.comparison
  const r = c.rows.find((r) => Math.round(r.ms * 0.03) === 1055)
  const events = d.analysis.vision.events
  const incoming = events.find((e) => e.id === r.pitchId)
  const outgoing = events.find((e) => e.kind === 'contact' && e.related === r.pitchId)
  assert.ok(incoming.ball.at(-1).ms < outgoing.ball[0].ms)
  assert.ok(outgoing.ball.at(-1).y < outgoing.ball[0].y - 65)
  assert.ok(outgoing.signals.includes('risingBall'))
  assert.equal(d.scorecard.final.status, 'unknown')
  assert.equal(d.scorecard.provisional.pa, 0)
})
test('direct links open each October story and its measured replay', async (t) => {
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=9' })
  const menu = get('measuredClip')
  assert.equal(menu.selectedOptions[0].dataset.news, '9')
  for (const [number, article, total] of [
    [9, 6858054, 10],
    [7, 6857386, 9],
    [8, 6859436, 10]
  ]) {
    menu.value = String(number + 3)
    await menu.onchange()
    assert.ok(get('analysisOrigin').textContent.includes('MBC 보도 ' + number))
    assert.ok(get('pitchCheckSummary').textContent.includes(total + '/' + total + '구'))
    assert.ok(get('analysisFoot').querySelector('a').href.includes(String(article)))
    await click('measuredReplay')
    assert.equal(get('simulation').hidden, false)
    await click('simulationClose')
  }
})

test('the eight filmed throws retain their centers even though only seven were pitches', () => {
  const read = (name) => readFileSync(new URL('../../docs/broadcast/' + name, import.meta.url))
  for (const [file, sha] of [
    ['mbc-time.csv', '63589b227cec7e571d196b42e740e26ac856fbd91d4b4594ea08e013722f5c91'],
    ['mbc-time-centers.csv', '44e58349cb6b865fac47201037253a9fb242bd001aa4b42bfe068f897876d9f7'],
    ['mbc-time-first.csv', '163dd1f279d271d4b2258b0a5685bc377e82c71959371ac6f437c5b2e4905538']
  ])
    assert.equal(createHash('sha256').update(read(file)).digest('hex'), sha)
  const d = parseArchive(JSON.stringify(recordedClips[13]))
  const c = d.scorecard.quality.comparison,
    r = checkTime(d)
  assert.equal(d.sourceType, 'mbcTime')
  assert.equal(d.scorecard.final.status, 'unknown')
  assert.deepEqual(
    [r.physical, r.points, r.aligned, r.offset, r.live, r.time, r.extraCounted, r.swings, r.wrong],
    [8, 24, 21, 0, 7, false, 0, 3, 0]
  )
  assert.ok(r.samples.every((s) => s.pitcher >= 2 && s.batter >= 2 && s.catcher >= 2))
  assert.deepEqual([c.original.wrong, c.reviewed.wrong, c.reviewed.found, c.centers.aligned], [1, 0, 7, 21])
  const held = r.samples.find((s) => s.status === 'time')
  assert.ok(held.signals.includes('timeSignal'))
  assert.equal(held.swing, false)
  assert.deepEqual(
    d.scorecard.banners.map(({ code, ms, at, known, readings, batter, slot, side, no }) => [
      code,
      ms,
      at,
      known,
      readings,
      batter,
      slot,
      side,
      no
    ]),
    [['BB', 249633, 250300, 250433, 3, '에레디아', 3, 'home', '27']]
  )
})

test('the umpire example opens the held throw separately from the seven counted deliveries', async (t) => {
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=14' })
  assert.equal(get('measuredClip').selectedOptions[0].dataset.news, '14')
  assert.match(get('analysisOrigin').textContent, /주심의 타임 신호/)
  assert.match(get('pitchCheckSummary').textContent, /7\/7구/)
  assert.equal(get('measuredTime').hidden, false)
  await click('measuredTime')
  assert.equal(get('simulation').hidden, false)
  assert.match(get('playDetail').textContent, /공 15점/)
  assert.match(get('playDetail').textContent, /주심 후보 5점/)
  await click('simulationClose')
  await click('measuredCollection')
  const scope = get('collectScope')
  assert.equal(scope.value, 'pitches')
  assert.match(scope.selectedOptions[0].textContent, /투구 7/)
  scope.value = 'timeSignals'
  scope.onchange()
  assert.match(scope.selectedOptions[0].textContent, /타임 신호 의심 1/)
  const next = get('measuredClip')
  next.value = '0'
  await next.onchange()
  assert.equal(get('measuredTime').hidden, true)
})

test('field checks show available observations, frame distances and action-backed 3D playback', async (t) => {
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=13' })
  assert.equal(get('fieldPositionReview').hidden, false)
  assert.match(get('fieldCheckSummary').textContent, /주자 \d+\/31점 · 수비수 \d+\/13점 · 공 \d+\/31점/)
  assert.equal(get('fieldWindow').options.length, 13)
  assert.match(get('analysisOrigin').textContent, /홈 송구와 슬라이딩/)
  const pick = (k) => {
    const select = get('fieldWindow')
    select.value = k
    select.onchange()
  }
  pick('finish/runner')
  assert.equal(get('fieldCheckPoints').querySelectorAll('tbody tr').length, 7)
  assert.match(get('fieldCheckHint').textContent, /한 경로 7\/7점/)
  await click('replayFieldWindow')
  assert.equal(get('simulation').hidden, false)
  assert.match(get('simRows').textContent, /주루·수비/)
  await click('simulationClose')
  get('analysisTabs').querySelector('[data-view=match]').click()
  assert.equal(get('fieldWindow').value, 'finish/runner')
  pick('second/ball')
  const first = get('fieldCheckPoints').querySelector('tbody button')
  assert.ok(first)
  first.click()
  assert.equal(get('simTime').value, String(Math.round(1044 / 0.03)))
  assert.match(get('simField').getAttribute('aria-label'), /기준 \(404, 252\) · 측정/)
  await click('simulationClose')
  const select = get('measuredClip')
  select.value = '15'
  await select.onchange()
  assert.equal(get('fieldWindow').options.length, 10)
  assert.match(get('fieldCheckSummary').textContent, /주자 \d+\/6점 · 수비수 \d+\/31점 · 공 \d+\/24점/)
  select.value = '14'
  await select.onchange()
  assert.equal(get('fieldPositionReview').hidden, true)
  assert.equal(get('pitchCheckSummary').hidden, false)
  for (const clip of recordedClips.slice(11)) {
    assert.equal(parseArchive(JSON.stringify(clip)).scorecard.final.status, 'unknown')
  }
})

test('the first score on rapid cuts and the out-of-order bunt stays frozen independently of the new detector', () => {
  const read = (name) => readFileSync(new URL('../../docs/broadcast/' + name, import.meta.url))
  assert.equal(
    createHash('sha256').update(read('mbc-extra-banners.csv')).digest('hex'),
    '7591690caa72367d089b70086eeca9b0ad51039222b2b51ba17d09e852a1f3c4'
  )
  for (const [name, sha] of [
    ['mbc-extra.csv', '856b72a1dc34026af47dd13fdc2e33687b29fc93c43e8c26f3b6e88ecd8c4e53'],
    ['mbc-extra-zone.csv', '2992a835f7abb25255a64bf2d668298ce33b89060c69208f2769b250d43583dd'],
    ['mbc-extra-first.csv', 'b9ed522402a83f27d057c43b98d4477d31c2becabc92dc78847e8741b78943ea']
  ])
    assert.equal(createHash('sha256').update(read(name)).digest('hex'), sha)
  const rows = read('mbc-extra-first.csv')
    .toString()
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((s) => s.split(','))
  const count = (status) => rows.filter((r) => r[3] === status).length
  const sum = (col) => rows.reduce((total, r) => total + Number(r[col]), 0)
  assert.deepEqual(['found', 'miss', 'extra', 'clear', 'false'].map(count), [21, 10, 1, 5, 1])
  assert.deepEqual([sum(7), sum(8), sum(10)], [92, 38, 14])
  assert.equal(rows.filter((r) => r[3] === 'found' && Number(r[8]) > 0).length, 17)
})
test('the adjusted rapid edits retain exact frame centers, including a head-on arrival, and a separate preview correction', () => {
  const [ten, eleven] = recordedClips.slice(9)
  const sum = newsTotals([ten, eleven].map(checkNews))
  assert.deepEqual([sum.expected, sum.found, sum.roles, sum.withCenter], [31, 31, 31, 31])
  assert.deepEqual([sum.centers, sum.aligned, sum.offset, sum.missing], [92, 92, 0, 0])
  assert.deepEqual(
    [sum.swings, sum.swingFound, sum.falseSwings, sum.buntFound, sum.falseBunts],
    [21, 21, 0, 1, 0]
  )
  assert.deepEqual(
    [sum.previews, sum.wrong, sum.afterContextWrong, sum.duplicated, sum.extra],
    [1, 1, 0, 0, 0]
  )
  assert.deepEqual([sum.zones, sum.zoneFound, sum.zoneExtra, sum.zoneOffset], [31, 31, 0, 0])
  assert.deepEqual([sum.banners, sum.bannerTargets, sum.bannerFound, sum.bannerUnexpected], [19, 19, 19, 0])
  assert.equal(recordedClips.slice(0, 9).filter((item) => item.analysis.vision.banners?.length).length, 0)
  assert.equal(ten.analysis.vision.events.filter((e) => e.kind === 'contact').length, 0)
  const events = eleven.analysis.vision.events
  assert.equal(events.filter((e) => e.signals.includes('fadeArc') && e.ball.length >= 7).length, 1)
  const early = events.find((e) => e.preview)
  const full = events.find((e) => e.id === early.preview.pitchId)
  assert.equal(full.confirmed, early.preview.known)
  assert.equal(events.find((e) => e.kind === 'bunt').related, full.id)
})
test('a two-digit measured clip opens its own marked motion and prior labels without deciding a game', async (t) => {
  const { get, click } = await loadTool(t, { query: '?input=measured&clip=11' })
  const menu = get('measuredClip')
  assert.equal(menu.selectedOptions[0].dataset.news, '11')
  for (const [n, article, total] of [
    [11, 6719291, 9],
    [10, 6759433, 22]
  ]) {
    menu.value = String(n + 3)
    await menu.onchange()
    assert.ok(get('analysisOrigin').textContent.includes('MBC 보도 ' + n))
    assert.match(get('measuredAbout').textContent, /엠빅뉴스/)
    assert.ok(get('analysisFoot').querySelector('a').href.includes(String(article)))
    assert.equal(checkNews(recordedClips[n - 1]).expected, total)
    assert.equal(parseArchive(JSON.stringify(recordedClips[n - 1])).scorecard.final.status, 'unknown')
    await click('measuredReplay')
    assert.equal(get('simulation').hidden, false)
    await click('simulationClose')
  }
})
