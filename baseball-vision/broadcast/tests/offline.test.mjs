import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { demo, answerSheet } from '../public/demo.mjs'
import { loadTool } from './dom-fixture.mjs'
import { measuredAt } from '../public/live.mjs'

test('a home play can be opened from the runner or the ball without a preceding pitch', async (t) => {
  const { get, click } = await loadTool(t)
  const raw = readFileSync(new URL('../../docs/broadcast/mbc-running.json', import.meta.url))
  await get('analysisFile').onchange({ target: { files: [new Blob([raw])] } })
  await setImmediate()
  get('playFilter').value = 'action'
  get('playFilter').onchange()
  const { events, stats } = JSON.parse(raw).analysis.vision
  assert.ok(stats.runningFrames > 0)
  assert.equal(events.length, 2)
  assert.ok(events[0].player.every((p) => !p.joints))
  for (const title of ['주루·수비 이동', '공 이동']) {
    assert.ok(get('playTitle').textContent.includes(title))
    assert.equal(get('sequenceList').children.length, 2)
    assert.match(get('sequenceTitle').textContent, /같은 화면/)
    assert.equal(get('replaySequence').hidden, true)
    await click('simulateAction')
    const rows = get('simRows').children
    assert.equal(rows.length, 2)
    assert.match(rows[0].textContent, /주루·수비 이동/)
    assert.match(rows[1].textContent, /공 이동/)
    const slider = get('simTime')
    slider.value = 31031
    slider.oninput()
    const frame = measuredAt(events, Number(slider.value))
    assert.equal(frame.paths.length, 1)
    assert.equal(frame.ball.length, 6)
    assert.ok(frame.paths[0].points.every((p) => p.ms <= 31031))
    const stadium = get('simParkField')
    const snapshot = () => stadium.getContext('2d').canvas.toBuffer('image/png')
    const controls = get('simPark').querySelectorAll('[data-viewpoint]')
    assert.match(stadium.getAttribute('aria-label'), /선수 1명 · 공 표시/)
    assert.equal(get('simPark').querySelector('[data-layout]').textContent, '홈 확대 · 구장 맞춤')
    const original = snapshot()
    controls[1].click()
    assert.equal(controls[1].getAttribute('aria-pressed'), 'true')
    assert.notDeepEqual(snapshot(), original)
    const zoom = snapshot()
    const w = stadium.ownerDocument.defaultView
    stadium.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight' }))
    assert.notDeepEqual(snapshot(), zoom)
    stadium.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }))
    assert.deepEqual(snapshot(), zoom)
    controls[0].click()
    assert.notDeepEqual(snapshot(), original)
    assert.notDeepEqual(snapshot(), zoom)
    controls[2].click()
    assert.deepEqual(snapshot(), original)
    assert.equal(Number(slider.value), 31031)
    slider.value = 30363
    slider.oninput()
    assert.match(stadium.getAttribute('aria-label'), /선수 1명 · 공 미확인/)
    slider.value = 31031
    slider.oninput()
    assert.deepEqual(snapshot(), original)
    assert.equal(measuredAt(events, 30363).ball.length, 0)
    assert.equal(measuredAt(events, Number(slider.max)).paths[0].points.length, 21)
    await click('simulationClose')
    if (title === '주루·수비 이동') await click('playNext')
  }
})

test('a zoom replay shows the ball and only the measured upper body after the cut', async (t) => {
  const { get, click } = await loadTool(t)
  const raw = readFileSync(new URL('../../docs/broadcast/mbc-closeup.json', import.meta.url))
  await get('analysisFile').onchange({ target: { files: [new Blob([raw])] } })
  await setImmediate()
  get('playFilter').value = 'action'
  get('playFilter').onchange()
  assert.match(get('playDetail').textContent, /타자 확대/)
  assert.match(get('playDetail').textContent, /공 35점 · 선수 3점/)
  await click('simulateAction')
  const slider = get('simTime')
  const { events, stats } = JSON.parse(raw).analysis.vision
  assert.equal(stats.pitcherCloseFrames, 49)
  assert.deepEqual(measuredAt(events, 78412).paths, [])
  slider.value = slider.max
  slider.oninput()
  const end = measuredAt(events, Number(slider.value))
  assert.equal(end.ball.length, 35)
  assert.equal(end.paths.length, 1)
  assert.equal(end.paths[0].points.length, 3)
  assert.match(get('simRows').textContent, /공 이동 · 타자 확대/)
  assert.match(get('simRows').textContent, /인식 완료/)
  await click('simulationClose')
})

test('camera-only events open without a pitch and play their measured coordinates', async (t) => {
  const { get, click } = await loadTool(t)
  const raw = readFileSync(new URL('../../docs/broadcast/mbc-camera.json', import.meta.url))
  await get('analysisFile').onchange({ target: { files: [new Blob([raw])] } })
  await setImmediate()
  get('playFilter').value = 'action'
  get('playFilter').onchange()
  for (const [name, time, count] of [
    ['공 이동', '26.660', 11],
    ['공 이동', '27.828', 6],
    ['공 이동', '28.028', 4],
    ['송구', '57.891', 9],
    ['공 이동', '58.592', 8],
    ['공 이동', '59.159', 25]
  ]) {
    assert.ok(get('playTitle').textContent.includes(name))
    assert.ok(get('playLabel').textContent.includes('00:00:' + time))
    assert.ok(get('playDetail').textContent.includes('공 ' + count + '점'))
    assert.equal(get('simulateAction').hidden, false)
    await click('simulateAction')
    const rows = get('simRows').children
    assert.equal(rows.length, 1)
    const slider = get('simTime')
    slider.value = slider.max
    slider.oninput()
    assert.match(rows[0].textContent, /인식 완료/)
    await click('simulationClose')
    if (!get('playNext').disabled) await click('playNext')
  }
  assert.equal(get('playNext').disabled, true)
})

test('both center-field examples open with ten measured ball positions and a linked swing', async (t) => {
  const { get, click } = await loadTool(t)
  const raw = readFileSync(new URL('../../docs/broadcast/mbc-plate.json', import.meta.url))
  await get('analysisFile').onchange({ target: { files: [new Blob([raw])] } })
  await setImmediate()
  get('playFilter').value = 'pitch'
  get('playFilter').onchange()
  for (const start of ['00:00:23.023', '00:00:32.599']) {
    assert.ok(get('playLabel').textContent.includes(start))
    assert.match(get('playDetail').textContent, /공 10점/)
    assert.equal(get('replayAction').hidden, true)
    await click('simulateAction')
    const rows = get('simRows').children
    assert.equal(rows.length, 2)
    assert.match(rows[0].textContent, /투구/)
    assert.match(rows[1].textContent, /스윙/)
    await click('simulationClose')
    if (!get('playNext').disabled) await click('playNext')
  }
})

test('a saved broadcast sequence replays measured positions, with separate event and detection clocks', async (t) => {
  const { get, click, clock } = await loadTool(t)
  const raw = readFileSync(new URL('../../docs/broadcast/mbc-motion.json', import.meta.url))
  await get('analysisFile').onchange({ target: { files: [new Blob([raw])] } })
  await setImmediate()
  assert.match(get('analysisOrigin').textContent, /MBC 보도 발췌/)
  get('playFilter').value = 'pitch'
  get('playFilter').onchange()
  assert.equal(get('sequenceList').children.length, 6)
  assert.equal(get('replayAction').hidden, true)
  assert.equal(get('recordAction').hidden, true)
  await click('simulateAction')
  assert.equal(get('simulation').hidden, false)
  const rows = get('simRows').children
  assert.equal(rows.length, 6)
  rows[1].click()
  assert.equal(get('simClock').textContent, '00:00:55.055')
  assert.match(rows[1].textContent, /동작 관찰 중/)
  assert.match(rows[1].textContent, /인식 00:00:55.522/)
  assert.match(rows[0].textContent, /인식 완료/)
  assert.match(rows[2].textContent, /대기/)
  const slider = get('simTime')
  slider.value = slider.max
  slider.oninput()
  assert.match(rows[5].textContent, /인식 완료/)
  await click('simPlay')
  await click('simulationClose')
  assert.equal(get('simulation').hidden, true)
  await click('playNext')
  assert.equal(get('sequence').hidden, true)
  assert.equal(clock(), 3500)
})

test('one offline document runs the sample, follows the decoded ball, and jumps to a selected point', async (t) => {
  const { get, click, seek, run, clock } = await loadTool(t)
  await click('videoOptions')
  for (const [ms, reason] of [
    [0, /점수판 없음/],
    [11500, /검은 화면/]
  ]) {
    await seek(ms)
    await click('addPlay')
    assert.ok(get('playForm').hidden)
    assert.match(get('tip').textContent, reason)
  }
  await seek(3500)
  await click('trackOpen')
  await click('seedDemo')
  assert.equal(clock(), 4250)
  await click('stepNext')
  assert.equal(clock(), 4375)
  assert.ok(get('trackRun').disabled)
  await click('stepBack')
  assert.equal(clock(), 4250)
  const canvas = get('targetFrame')
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 480, height: 270 })
  const { MouseEvent } = canvas.ownerDocument.defaultView
  canvas.dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientX: 249.5, clientY: 196 }))
  await setImmediate()
  get('trackLabel').value = '투구 연습'
  await click('trackRun')
  assert.match(get('trackHint').textContent, /9개 위치/)
  await click('trackKeep')
  assert.equal(clock(), 3500)
  assert.equal(get('analysisPanel').hidden, false)
  assert.equal(get('motionView').hidden, false)
  assert.equal(get('pointList').querySelectorAll('tbody tr').length, 9)
  assert.match(get('trackList').textContent, /투구 연습/)
  assert.equal(get('trace').querySelectorAll('circle').length, 9)
  assert.match(get('coordinates').textContent, /00:00:05\.250/)
  assert.match(get('coordinates').textContent, /\(478[.\d]*, 40[67]/)
  get('pointList').querySelector('tbody button').click()
  await click('seekPoint')
  assert.equal(clock(), 4250)
  assert.equal(get('download').disabled, false)
  get('analysisTabs').querySelector('[data-view="timeline"]').click()
  await click('startAnalysis')
  await run()
  assert.equal(get('checkSummary').textContent, '일치 5 · 불일치 0 · 미확인 0')
  assert.equal(get('analysisTitle').textContent, '나루 3 – 4 해솔')
  assert.match(get('analysisOutcome').textContent, /경기 종료 미확인/)
  await click('official')
  assert.match(get('analysisOutcome').textContent, /해솔 승리/)
  await seek(0)
  assert.ok(get('addPlay').disabled)
  await seek(3500)
  await click('addPlay')
  assert.equal(get('playForm').elements.namedItem('inning').value, '7')
  await click('cancelPlay')
  get('analysisTabs').querySelector('[data-view="motion"]').click()
  assert.equal(get('trackList').options.length, 1)
  get('analysisSources').querySelector('[data-source="ks5"]').click()
  await click('markKey')
  assert.match(get('playTitle').textContent, /강민호/)
  assert.equal(get('awayScore').textContent, '3')
  assert.equal(get('homeScore').textContent, '4')
})

test('a local recording and the saved scoreboard profile use the same embedded workflow', async (t) => {
  const { get, click, run, seek, saved } = await loadTool(t)
  const choose = async (id, file) => {
    await get(id).onchange({ target: { files: [file] } })
    await setImmediate()
  }
  const json = (obj) => new Blob([JSON.stringify(obj)], { type: 'application/json' })
  await choose('videoFile', { name: 'local.mp4' })
  assert.equal(get('start').disabled, true)
  assert.equal(get('source').textContent, 'local.mp4')
  assert.equal(get('videoTools').nextElementSibling, get('livePark'))
  const rate = get('fileRate')
  rate.value = '2'
  await click('hideSettings')
  assert.ok(get('videoTools').hidden)
  assert.equal(get('watchBelowField').getAttribute('aria-pressed'), 'true')
  await click('videoOptions')
  assert.equal(get('videoTools').hidden, false)
  assert.equal(get('fileRate').value, '2')
  await choose('profileFile', json({ referenceMs: 3500, boxes: demo }))
  assert.equal(get('start').disabled, false, get('error').textContent)
  get('checks').value = answerSheet
  get('awayInput').value = '원정 A'
  get('homeInput').value = '홈 B'
  get('fileRate').value = '4'
  await click('start')
  assert.equal(get('video').playbackRate, 4)
  assert.equal(get('videoTools').previousElementSibling, get('videoPlayback'))
  assert.equal(get('fileRate'), rate)
  await run()
  assert.equal(get('video').playbackRate, 1)
  await seek(3500)
  await click('addPlay')
  const form = get('playForm')
  for (const [key, val] of Object.entries({
    side: 'away',
    slot: '2',
    batter: '시험 타자',
    no: '08',
    code: '2B',
    rbi: '0'
  })) {
    form.elements.namedItem(key).value = val
  }
  form.requestSubmit()
  assert.match(get('playTitle').textContent, /시험 타자 #08/)
  await click('download')
  const result = await saved()
  assert.equal(result.events.length, 5)
  assert.equal(result.counts.length, 7)
  assert.equal(result.analysis.plays[0].ms, 3500)
  assert.equal(result.analysis.plays[0].no, '08')
  assert.equal(result.analysis.comparison, undefined)
  assert.equal(result.example, false)
  assert.equal(result.sourceType, 'file')
  assert.ok(!JSON.stringify(result).includes('local.mp4'))
  assert.deepEqual(result.teams, { away: '원정 A', home: '홈 B' })
  await choose('analysisFile', json(result))
  assert.match(get('analysisOrigin').textContent, /저장된 검증 결과/)
  assert.equal(get('seekPlay').hidden, true)
  get('analysisTabs').querySelector('[data-view="players"]').click()
  assert.match(get('playerTables').textContent, /시험 타자/)
})

test('야구 다시보기 조작은 검증 재생과 분리되며 종료 후 영상 시각을 복구한다', async t => {
  const { get, click, clock } = await loadTool(t)
  const movie = get('video')
  assert.equal(movie.controls, false)
  assert.equal(get('videoPlayback').hidden, false)
  assert.equal(get('videoTools').hidden, true)
  assert.match(get('replayClock').textContent, /00:03\.5 \/ 00:24\.0/)
  await click('replayPlay')
  assert.equal(movie.paused, false)
  await click('replayNext')
  assert.equal(movie.paused, true)
  assert.equal(clock(), 3600)
  await click('replayPrev')
  assert.equal(clock(), 3500)
  const scrub = get('replayTime')
  scrub.value = 8.75
  scrub.dispatchEvent(new movie.ownerDocument.defaultView.Event('input'))
  assert.equal(clock(), 8750)
  assert.equal(get('replayClock').textContent, '00:08.8 / 00:24.0')
  const rate = get('replayRate')
  rate.value = '.5'
  rate.dispatchEvent(new movie.ownerDocument.defaultView.Event('change'))
  assert.equal(movie.playbackRate, .5)
  assert.equal(get('fileRate').value, '1')
  await click('videoOptions')
  await click('start')
  assert.equal(movie.playbackRate, 1)
  assert.equal(get('videoPlayback').hidden, true)
  assert.equal(get('videoTools').hidden, false)
  const before = clock()
  get('replayNext').click()
  assert.equal(clock(), before)
  await click('finish')
  assert.equal(get('videoPlayback').hidden, false)
  assert.equal(rate.value, '1')
})
