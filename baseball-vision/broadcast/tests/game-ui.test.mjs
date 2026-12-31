import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'
import { gameData, estimateData } from './game-fixture.mjs'
import { parseArchive, manualPlay, revisePlay } from '../public/analysis.mjs'
import { collection, collectionStats } from '../public/collection.mjs'
import { deriveGame, scorecard } from '../public/game.mjs'

test('pending video estimates link the exact pitch, evidence time and editable result', async (t) => {
  const { get, click } = await loadTool(t)
  const d = estimateData()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const tab = (name) =>
    get('analysisTabs')
      .querySelector('[data-view=' + name + ']')
      .click()
  const filter = (id) => {
    get(id).value = 'estimate'
    get(id).onchange()
  }
  tab('report')
  const row = get('reportSheets').querySelector('.videoBasis').closest('tr')
  assert.match(row.textContent, /한이준 #00김도윤 #17/)
  assert.match(row.textContent, /삼진 가능/)
  row.querySelectorAll('button')[1].click()
  assert.match(get('collectTime').textContent, /06.500/)
  assert.match(get('collectParkTime').textContent, /근거 투구 · .*02\.100/)
  assert.equal(get('collect3D').hidden, false)
  const label = get('collectParkField').getAttribute('aria-label')
  assert.match(label, /투수 김도윤 #17/)
  assert.match(label, /4번 한이준 #00/)
  assert.doesNotMatch(label, /박건우/)
  assert.match(get('collectTotals').textContent, /누적 투구 1/)
  assert.doesNotMatch(get('collectPlayers').textContent, /삼진/)
  tab('atBats')
  get('turnReview').open = true
  get('turnReview').ontoggle()
  filter('turnFilter')
  assert.equal(get('turnList').querySelectorAll('tbody tr').length, 1)
  get('turnList').querySelector('tbody tr td:nth-child(7) button').click()
  assert.match(get('collectTime').textContent, /06.500/)
  tab('atBats')
  filter('paFilter')
  assert.match(get('paOutcome').textContent, /영상 추정 · 삼진 가능/)
  await click('paMark')
  assert.match(get('playHint').textContent, /다음 타자 박건우/)
  assert.equal(get('playForm').elements.namedItem('code').value, 'K')
  get('playForm').elements.namedItem('code').value = 'FO'
  get('playForm').requestSubmit()
  tab('report')
  assert.equal(get('reportSheets').querySelector('.videoBasis'), null)
  assert.match(get('reportSheets').textContent, /뜬공 아웃/)
})

test('collection filters skip to the next pitch, score and inning without losing the preceding statistics', async (t) => {
  const { get, click } = await loadTool(t)
  const d = gameData()
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=capture]').click()
  const filter = (name) => {
    get('collectScope').value = name
    get('collectScope').onchange()
  }
  filter('pitches')
  assert.equal(get('collectCursor').max, '2')
  await click('collectNext')
  assert.match(get('collectTime').textContent, /04.200/)
  assert.equal(get('collectInning').hidden, false)
  const option = get('collectInning').options[1]
  assert.match(option.textContent, /9회말/)
  get('collectInning').value = option.value
  get('collectInning').onchange({ target: get('collectInning') })
  assert.match(get('collectTime').textContent, /01.200/)
  assert.doesNotMatch(get('collectPlayers').textContent, /삼진/)
  filter('scores')
  assert.match(get('collectScore').textContent, /2 – 4/)
  assert.match(get('collectTotals').textContent, /누적 투구 3/)
  assert.match(get('collectPlayers').textContent, /삼진 1/)
  const time = get('collectTime').textContent
  await click('collectAll')
  assert.equal(get('collectTime').textContent, time)
  assert.equal(get('collectScope').value, 'all')
})

test('the caption comparison opens the measured delivery or a time-stamped manual form when the delivery is missing', async (t) => {
  const { get } = await loadTool(t)
  const d = gameData()
  d.analysis.vision.events = d.analysis.vision.events.filter((e) => e.ms < 5000)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  assert.equal(get('turnReview').hidden, false)
  assert.match(get('turnSummary').textContent, /2구간 · 투구 미확인 1/)
  get('turnReview').open = true
  get('turnReview').ontoggle()
  assert.equal(get('turnList').querySelectorAll('tbody tr').length, 2)
  get('turnList').querySelector('tbody tr td:nth-child(5) button').click()
  assert.match(get('paTitle').textContent, /한이준/)
  get('turnFilter').value = 'empty'
  get('turnFilter').onchange()
  assert.equal(get('turnList').querySelectorAll('tbody tr').length, 1)
  const row = get('turnList').querySelector('tbody tr')
  assert.match(row.textContent, /박건우/)
  assert.ok(row.querySelector('td:nth-child(5) button').disabled)
  row.querySelector('td:nth-child(6) button').click()
  assert.equal(get('playForm').hidden, false)
  assert.equal(get('playForm').elements.namedItem('batter').value, '박건우')
  assert.match(get('playHint').textContent, /연결되지 않은 타자 자막/)
})

test('link a local recording explicitly, replay and review its saved tracks without changing current analysis', async (t) => {
  const { get, click, clock, saved } = await loadTool(t)
  const load = async (d) =>
    get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const openFile = (name) => get('videoFile').onchange({ target: { files: [{ name }] } })
  const d = { ...gameData(), sourceType: 'file', recording: { width: 960, height: 540, durationMs: 24000 } }
  await openFile('test-original.mp4')
  await load({ ...d, recording: { durationMs: 17000 } })
  assert.equal(get('recordingConsent').hidden, true)
  await load({ ...d, recording: { durationMs: 24000, width: 1920, height: 1080 } })
  assert.equal(get('recordingConsent').hidden, true)
  await load({ ...d, sourceType: 'screen' })
  assert.equal(get('recordingLink').hidden, true)
  await load(d)
  assert.equal(get('recordingConsent').hidden, false)
  assert.equal(get('seekPlay').hidden, true)
  assert.equal(get('sameRecording').checked, false)
  await click('sameRecording')
  assert.equal(get('seekPlay').hidden, false)
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  await click('paSeek')
  assert.equal(clock(), 4000)
  assert.equal(get('recognition').hidden, true)
  await click('overlayOn')
  assert.equal(get('recognition').hidden, false)
  await click('paAction')
  assert.equal(get('replaySequence').hidden, false)
  await click('replaySequence')
  assert.equal(clock(), 3520)
  await click('stopClip')
  await click('excludeAction')
  await click('saveAnalysis')
  const edited = await saved()
  assert.equal(edited.analysis.vision.events[1].review, 'reject')
  assert.equal(edited.scorecard.provisional.pa, 1)
  assert.equal(edited.recording.durationMs, 24000)
  assert.ok(!JSON.stringify(edited).includes('test-original'))
  await click('resetAction')
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.provisional.pa, 2)
  get('analysisSources').querySelector('[data-source=current]').click()
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.provisional.pa, 0)
  get('analysisSources').querySelector('[data-source=import]').click()
  assert.equal(get('sameRecording').checked, false)
  await click('sameRecording')
  await load(d)
  assert.equal(get('sameRecording').checked, false)
  await click('sameRecording')
  await openFile('another.mp4')
  get('analysisSources').querySelector('[data-source=import]').click()
  assert.equal(get('sameRecording').checked, false)
  assert.equal(get('seekPlay').hidden, true)
})

test('missing name review opens the first delivery without both captions even in a named plate appearance', async (t) => {
  const { get } = await loadTool(t)
  const d = gameData()
  const arm = d.graphics.find((g) => g.field === 'pitcher')
  arm.at = 1500
  arm.confirmed = 2000
  d.graphics.sort((a, b) => a.confirmed - b.confirmed)
  assert.deepEqual(scorecard(d).quality.matchups, { direct: 2, linked: 0, missing: 1 })
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  get('paFilter').value = 'noNames'
  get('paFilter').onchange()
  assert.equal(get('paProgress').textContent, '1 / 1')
  assert.match(get('paPitches').querySelector('[aria-pressed=true]').textContent, /1구/)
  get('analysisTabs').querySelector('[data-view=report]').click()
  assert.match(get('reportSheets').textContent, /한쪽 이상 미확인 1구/)
})

test('missing-ball review opens the unmatched delivery even when the next pitch has a ball and a result', async (t) => {
  const { get, click, saved } = await loadTool(t)
  const d = gameData()
  d.analysis.vision.events[0].ball = []
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const select = (value) =>
    get('analysisSources')
      .querySelector('[data-source=' + value + ']')
      .click()
  get('analysisTabs').querySelector('[data-view=atBats]').click()
  get('paFilter').value = 'noBall'
  get('paFilter').onchange()
  assert.equal(get('paProgress').textContent, '1 / 1')
  const selected = () => get('paPitches').querySelector('[aria-pressed=true]').textContent
  assert.match(selected(), /1구.*공 미확인/)
  assert.match(get('paSituation').textContent, /투구 동작만/)
  get('paPitches').lastElementChild.click()
  assert.match(selected(), /2구/)
  assert.doesNotMatch(get('paSituation').textContent, /투구 동작만/)
  await click('paMark')
  select('ks5')
  get('playForm').requestSubmit()
  assert.equal(get('playForm').hidden, false)
  select('import')
  await click('saveAnalysis')
  assert.equal((await saved()).analysis.plays.length, 0)
})

test('confirm and retract the final score for an imported game independently from the current one', async (t) => {
  const { get, click, saved } = await loadTool(t)
  const load = async (d) =>
    get('analysisFile').onchange({
      target: { files: [new Blob([JSON.stringify(d)])] }
    })
  const tab = (name) =>
    get('analysisTabs')
      .querySelector('[data-view=' + name + ']')
      .click()
  const select = (value) =>
    get('analysisSources')
      .querySelector('[data-source=' + value + ']')
      .click()
  const d = gameData()
  await load(d)
  tab('report')
  assert.equal(get('archiveReview').hidden, false)
  assert.match(get('archiveFinal').textContent, /2 대 4/)
  assert.equal(get('archiveOfficial').checked, false)
  await click('archiveOfficial')
  assert.match(get('analysisOutcome').textContent, /해솔 승리 · 직접 확인/)
  const name = get('archiveHome')
  name.value = '한빛'
  name.onchange({ target: name })
  assert.equal(get('archiveOfficial').checked, false)
  assert.match(get('analysisOutcome').textContent, /한빛 승리 추정/)
  await click('archiveOfficial')
  await click('saveAnalysis')
  const archive = await saved()
  assert.equal(archive.teams.home, '한빛')
  assert.equal(archive.outcome, '한빛 승리 · 직접 확인')
  assert.equal(archive.endConfirmedByUser, true)
  assert.equal(archive.scorecard.final.status, 'confirmed')
  assert.deepEqual(archive.events, d.events)
  const frames = collection(archive)
  assert.match(frames.at(-1).items[0].text, /최종 점수 직접 확인/)
  assert.deepEqual(frames.at(-1).board.score, [2, 4])
  await load(archive)
  tab('report')
  assert.equal(get('archiveOfficial').checked, true)
  await click('archiveOfficial')
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.final.status, 'caption')
  select('current')
  tab('report')
  assert.equal(get('archiveReview').hidden, true)
  assert.equal(get('official').checked, false)
  await load({ sourceMs: 0, activeMs: 0, events: [], spans: [], counts: [] })
  tab('report')
  assert.equal(get('archiveOfficial').disabled, true)
  assert.throws(() => parseArchive(JSON.stringify({ ...d, endConfirmedByUser: 'yes' })))
})

test('collection never discloses a result before the supporting evidence; replay preserves successive edits', () => {
  const d = gameData()
  const previous = manualPlay({ ...deriveGame(d).groups[1].draft, code: '2B', rbi: 1 }, 6750)
  const amended = { ...previous, code: 'E', rbi: 0 }
  revisePlay(d.analysis, null, previous, 10000)
  revisePlay(d.analysis, previous, amended, 11200)
  revisePlay(d.analysis, amended, null, 12000)
  const parsed = parseArchive(JSON.stringify(d))
  const frames = collection(parsed)
  const at = (ms) => frames.findLast((f) => f.known <= ms)
  assert.equal(at(1010).counts.pitches, 0)
  assert.equal(at(1200).counts.pitches, 1)
  assert.equal(at(5000).counts.auto, 0)
  assert.equal(at(5250).counts.auto, 1)
  assert.equal(at(9499).counts.auto, 1)
  assert.equal(at(9500).counts.auto, 2)
  assert.equal(at(10000).counts.checked, 1)
  assert.equal(at(10000).counts.auto, 1)
  assert.equal(at(11200).counts.checked, 1)
  assert.match(
    at(11200)
      .items.map((i) => i.text)
      .join(),
    /2루타.*실책 출루/
  )
  assert.equal(at(12000).counts.auto, 2)
  assert.equal(at(12000).counts.checked, 0)
  d.analysis.revisions[1].previous = { ...previous, no: '91' }
  assert.throws(() => parseArchive(JSON.stringify(d)), /이력/)
})

test('two revisions on the same paused frame update the hitting and pitching rows together without leaking later appearances', async (t) => {
  const d = gameData()
  const first = manualPlay(
    { ...deriveGame(d).groups[1].draft, code: '2B', rbi: 1, runners: '대주자 #12' },
    6750
  )
  const second = { ...first, code: 'E', rbi: 0 }
  revisePlay(d.analysis, null, first, 11200)
  revisePlay(d.analysis, first, second, 11200)
  const frames = collection(d),
    stats = collectionStats(d, frames)
  const begin = frames.findIndex((f) => f.known === 9500)
  const edit = frames.findIndex((f) => f.items[0].revision)
  assert.equal(frames[edit].known, frames[edit + 1].known)
  assert.ok(!JSON.stringify(stats.at(begin - 1, true)).includes('박건우'))
  assert.match(JSON.stringify(stats.at(begin)), /홈런/)
  assert.match(JSON.stringify(stats.at(edit)), /2루타/)
  assert.match(JSON.stringify(stats.at(edit + 1)), /실책 출루/)
  assert.equal(stats.at(begin, true).amendedAt, 11200)
  const { get, click } = await loadTool(t)
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  get('analysisTabs').querySelector('[data-view=capture]').click()
  function seek(i) {
    get('collectCursor').value = i
    get('collectCursor').oninput()
  }
  seek(begin)
  const lines = () => get('collectPlayers').textContent
  assert.match(lines(), /홈런 1/)
  await click('collectLatest')
  assert.match(lines(), /실책 출루 1/)
  assert.match(lines(), /0피안타/)
  assert.match(lines(), /대주자 #12/)
  assert.match(get('collectVersion').textContent, /11\.200/)
  assert.match(get('collectScore').textContent, /2 – 4/)
  seek(begin - 1)
  assert.doesNotMatch(lines(), /대주자|박건우/)
  seek(edit)
  await click('collectThen')
  assert.match(lines(), /1피안타/)
  assert.match(lines(), /2루타 1/)
  assert.doesNotMatch(lines(), /실책 출루/)
  await click('collectNext')
  assert.match(lines(), /0피안타/)
  assert.match(lines(), /실책 출루 1/)
})

test('dismissing a result retains all the measured paths and player counts', () => {
  const d = gameData()
  d.analysis.vision.events[3].hold = true
  const summary = scorecard(d)
  assert.equal(summary.captions.length, 1)
  assert.equal(summary.appearances[1].status, '집계 보류')
  assert.deepEqual(
    summary.movements.home.map((p) => [p.name, p.pitches, p.swings, p.balls]),
    [
      ['한이준', 2, 1, 2],
      ['박건우', 1, 1, 1]
    ]
  )
  assert.equal(summary.movements.away[0].no, '17')
  assert.equal(summary.movements.away[0].pitches, 3)
  assert.equal(d.analysis.vision.events[3].ball.length, 3)
  d.analysis.vision.events[4].hold = true
  assert.throws(() => parseArchive(JSON.stringify(d)))
})

test('review of an imported recording remains independent of current video, survives edits, reload, and undo', async (t) => {
  const { get, click, saved } = await loadTool(t)
  const pick = (key) =>
    get('analysisTabs')
      .querySelector('[data-view="' + key + '"]')
      .click()
  const load = async (d) =>
    get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  await click('analysisToggle')
  await load(gameData())
  pick('atBats')
  assert.match(get('paState').textContent, /잠정/)
  assert.equal(get('paPitches').children.length, 2)
  get('paPitches').children[0].click()
  assert.match(get('paEvidence').textContent, /스트라이크 증가/)
  assert.equal(get('paSeek').hidden, true)
  await click('paHold')
  assert.match(get('paState').textContent, /집계 보류/)
  await click('saveAnalysis')
  assert.equal((await saved()).scorecard.provisional.pa, 1)
  await click('paHold')
  await click('paNext')
  await click('paMark')
  assert.match(get('playAt').textContent, /불러온 기록/)
  const field = (name) => get('playForm').elements.namedItem(name)
  assert.equal(field('pitcherNo').value, '17')
  assert.deepEqual(
    Array.from(get('batterNames').children, (n) => n.value),
    ['한이준', '박건우']
  )
  field('slot').value = '4'
  field('slot').onchange()
  assert.equal(field('batter').value, '한이준')
  assert.equal(field('no').value, '00')
  field('batter').value = '박건우'
  field('batter').onchange()
  assert.equal(field('slot').value, '5')
  assert.equal(field('no').value, '7')
  field('pitcher').value = '교체투수'
  field('pitcher').onchange()
  assert.equal(field('pitcherNo').value, '')
  field('pitcher').value = '김도윤'
  field('pitcher').onchange()
  assert.equal(field('pitcherNo').value, '17')
  assert.equal(get('playForm').elements.namedItem('code').value, 'HR')
  get('playForm').requestSubmit()
  assert.equal(get('paState').textContent, '직접 기록')
  await click('paMark')
  get('playForm').elements.namedItem('code').value = '2B'
  get('playForm').requestSubmit()
  await click('saveAnalysis')
  const archive = await saved()
  assert.equal(archive.analysis.plays[0].code, '2B')
  assert.equal(archive.analysis.plays[0].pitcherNo, '17')
  assert.equal(archive.analysis.revisions.length, 2)
  assert.equal(archive.scorecard.provisional.pa, 2)
  assert.equal(archive.scorecard.provisional.home.batters[1].hr, 0)
  await load(archive)
  pick('report')
  assert.match(get('reportSheets').textContent, /정정 이력/)
  assert.match(get('reportSheets').textContent, /2루타/)
  pick('atBats')
  await click('paNext')
  await click('paRemove')
  assert.equal(get('paState').textContent, '자막 잠정')
  get('analysisSources').querySelector('[data-source=current]').click()
  await click('saveAnalysis')
  const original = await saved()
  assert.equal(original.analysis.plays.length, 0)
  assert.equal(original.analysis.revisions, undefined)
  assert.equal(original.graphics, undefined)
  assert.equal(original.scorecard.appearances.length, 0)
  get('analysisSources').querySelector('[data-source=ks5]').click()
  assert.equal(get('analysisTabs').querySelector('[data-view=atBats]').hidden, true)
  assert.equal(get('analysisTabs').querySelector('[data-view=capture]').hidden, true)
})
