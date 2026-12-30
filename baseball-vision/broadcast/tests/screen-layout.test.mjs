import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { loadTool } from './dom-fixture.mjs'
import { demo, practice } from '../public/demo.mjs'
import { placeBoxes, saveLayout, layoutType } from '../public/screen-layout.mjs'

const fileOf = (p) => ({ target: { files: [new Blob([JSON.stringify(p)])] } })

test('a roster-only profile can be previewed, applied and saved without a reference frame or any prior game results', async (t) => {
  const { get, click, clock, downloaded } = await loadTool(t, { screen: true })
  await click('screenStart')
  const initial = clock()
  get('autoBoard').checked = false
  const p = { autoBoard: true, teams: practice.teams, lineup: practice.lineup }
  await get('profileFile').onchange(fileOf({ ...p, events: [{ home: 5, away: 3 }] }))
  assert.equal(get('editor').hidden, true)
  assert.equal(get('lineupBox').open, true)
  assert.equal(get('awayInput').value, '원정팀')
  assert.equal(get('autoBoard').checked, false)
  assert.match(get('homeLineup').value, /박민수/)
  assert.match(get('lineupHint').textContent, /미리보기/)
  assert.equal(get('saveLineup').disabled, true)
  await click('useLineup')
  assert.equal(get('awayInput').value, '나루')
  assert.equal(get('autoBoard').checked, true)
  await click('saveLineup')
  assert.deepEqual(JSON.parse(await downloaded()), p)
  await get('profileFile').onchange(fileOf({ ...p, teams: { away: '원정', home: '새 홈' } }))
  assert.equal(get('saveLineup').disabled, true)
  get('awayInput').value = '직접 수정'
  get('awayInput').oninput()
  await click('useLineup')
  assert.equal(get('awayInput').value, '직접 수정')
  assert.equal(get('homeInput').value, '새 홈')
  assert.equal(clock(), initial)
  assert.equal(get('video').paused, false)
  await click('detach')
})
function markAd(get) {
  const crop = get('crop')
  crop.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 })
  crop.setPointerCapture = () => {}
  for (const [type, clientX, clientY] of [
    ['pointerdown', 38, 38],
    ['pointerup', 146, 120]
  ]) {
    const event = new crop.ownerDocument.defaultView.MouseEvent(type, { clientX, clientY })
    Object.defineProperty(event, 'isPrimary', { value: true })
    crop.dispatchEvent(event)
  }
  assert.equal(get('apply').disabled, false, get('trial').textContent)
}

test('registering a live ad keeps the frozen preview separate and resumes on three fresh scoreboard reads', async (t) => {
  const { get, click, seek, sample, saved } = await loadTool(t, { screen: true })
  await click('screenStart')
  await seek(3500)
  get('areaMode').value = 'full'
  get('areaMode').onchange()
  await get('profileFile').onchange(fileOf({ boxes: demo }))
  await click('apply')
  await click('start')
  for (const ms of [4250, 4500, 4750]) {
    await seek(ms)
    sample()
  }
  await seek(9000)
  await click('markAd')
  assert.equal(get('video').paused, false)
  sample()
  markAd(get)
  await click('apply')
  for (const ms of [9250, 9500]) {
    await seek(ms)
    sample()
  }
  assert.match(get('tip').textContent, /광고 표식/)
  for (const ms of [13000, 13250]) {
    await seek(ms)
    sample()
  }
  assert.match(get('tip').textContent, /3회/)
  await seek(13500)
  sample()
  await click('finish')
  await click('download')
  const result = await saved()
  assert.ok(result.spans.some((s) => s.kind === 'manual'))
  assert.ok(result.spans.some((s) => s.kind === 'advert'))
  assert.deepEqual(
    result.events.map((e) => [e.away, e.home]),
    [
      [2, 2],
      [3, 2]
    ]
  )
  assert.equal(result.events.at(-1).type, 'resync')
})
test('registering mid-file pauses at the current frame without rewinding the book', async (t) => {
  const { get, click, clock, sample, seek } = await loadTool(t)
  await click('videoOptions')
  await click('start')
  await seek(9000)
  await click('markAd')
  assert.equal(get('video').paused, true)
  markAd(get)
  await click('apply')
  assert.equal(clock(), 9000)
  assert.equal(get('start').textContent, '계속')
  await click('start')
  await seek(9250)
  sample()
  assert.match(get('tip').textContent, /광고 표식/)
  await click('finish')
})
test('layout coordinates round-trip across a letterbox and stay inside the selected game', () => {
  const frame = [0.16, 0.04, 0.64, 0.66]
  const visible = placeBoxes(practice.boxes, frame)
  assert.ok(visible.away[0] > 0.16 && visible.away[0] + visible.away[2] < 0.8)
  const layout = saveLayout(visible, frame, practice.teams, practice.lineup)
  for (const [name, box] of Object.entries(layout.boxes))
    box.forEach((v, i) => assert.ok(Math.abs(v - practice.boxes[name][i]) < 1e-10))
  assert.deepEqual(Object.keys(layout), ['type', 'boxes', 'teams', 'lineup'])
  assert.throws(() => placeBoxes({ ...demo, unknown: demo.home }, frame))
  assert.throws(() => placeBoxes({ ...demo, inning: [1, 1, 1, 1] }, frame))
  assert.throws(() => placeBoxes({ ...demo, away: null }, frame))
  assert.throws(() => saveLayout(demo, frame, {}, []), /영상 영역/)
})
test('live layout preview never seeks, imports a score or an ad, or silently changes the teams', async (t) => {
  const { get, click, seek, clock, downloaded } = await loadTool(t, { screen: true })
  await click('screenStart')
  await seek(3500)
  const mode = get('areaMode')
  mode.value = 'full'
  mode.onchange()
  assert.equal(get('layoutActions').hidden, false)
  const draft = {
    boxes: demo,
    referenceMs: 600000,
    exclusion: { at: 999999, box: demo.home },
    ending: { at: 888888 },
    nameSamples: [{ at: 777777 }],
    teams: practice.teams,
    lineup: practice.lineup
  }
  const preview = () => get('profileFile').onchange(fileOf(draft))
  await preview()
  assert.equal(get('editor').hidden, false)
  assert.equal(get('layoutInclude').checked, false)
  assert.match(get('trial').textContent, /원정 2점.*홈 2점/)
  assert.equal(get('apply').disabled, false)
  await click('layoutInclude')
  await click('cancel')
  assert.equal(get('awayInput').value, '원정팀')
  assert.equal(get('saveProfile').disabled, true)
  assert.equal(get('noAd').hidden, true)
  await preview()
  await click('apply')
  assert.equal(get('awayInput').value, '원정팀')
  assert.equal(get('homeLineup').value, '')
  await preview()
  await click('layoutInclude')
  await click('apply')
  assert.equal(get('start').textContent, '검증 시작')
  assert.equal(get('awayInput').value, practice.teams.away)
  assert.match(get('homeLineup').value, /한이준/)
  assert.equal(get('noAd').hidden, true)
  assert.equal(get('noEnding').hidden, true)
  assert.equal(get('video').paused, false)
  assert.equal(clock(), 3500)
  await click('saveProfile')
  const saved = JSON.parse(await downloaded())
  assert.equal(saved.type, layoutType)
  assert.deepEqual(saved.boxes, demo)
  assert.equal(saved.lineup.length, 3)
  assert.deepEqual(Object.keys(saved), ['type', 'boxes', 'teams', 'lineup'])
  await get('profileFile').onchange(fileOf({ ...draft, boxes: { ...demo, away: [0, 0, -1, 1] } }))
  assert.match(get('error').textContent, /영역 설정/)
  assert.equal(get('editor').hidden, true)
  assert.equal(get('start').textContent, '검증 시작')
  await click('detach')
  assert.equal(get('layoutActions').hidden, true)
})
test('screen layout on a recording uses its current frame, then stores a seekable file profile', async (t) => {
  const { get, click, clock, downloaded } = await loadTool(t)
  await click('videoOptions')
  await get('profileFile').onchange(fileOf(saveLayout(demo, null, practice.teams, [])))
  assert.equal(get('apply').disabled, false)
  assert.equal(get('layoutPreview').hidden, false)
  await click('apply')
  await click('saveProfile')
  const profile = JSON.parse(await downloaded())
  assert.equal(profile.referenceMs, 3500)
  assert.equal(clock(), 3500)
  assert.equal(profile.type, undefined)
  assert.deepEqual(profile.boxes, demo)
})

test('a paused shared tab asks for playback and becomes ready when it moves', async (t) => {
  const { get } = await loadTool(t, { screen: true, still: true })
  assert.equal(get('screenStart').textContent, '공유할 화면 선택')
  assert.ok(!get('screenIntro').hidden && !get('setupHeading').hidden)
  assert.equal(get('videoTools').nextElementSibling, get('livePark'))
  assert.ok(!get('video').srcObject && get('start').disabled)
  get('screenStart').click()
  await setImmediate()
  assert.match(get('tip').textContent, /공유한 탭에서 경기를 재생/)
  assert.ok(get('setup').disabled)
  get('video').dispatchEvent(new (get('video').ownerDocument.defaultView.Event)('loadeddata'))
  await setImmediate()
  assert.equal(get('setup').disabled, false)
  assert.equal(get('error').textContent, '')
})

test('ending the share before the first picture is explained and can be retried', async (t) => {
  const { get } = await loadTool(t, { screen: true, still: true })
  const { Event } = get('video').ownerDocument.defaultView
  get('screenStart').click()
  await setImmediate()
  const track = get('video').srcObject.getVideoTracks()[0]
  track.dispatchEvent(new Event('ended'))
  await setImmediate()
  assert.match(get('error').textContent, /공유가 중지/)
  assert.ok(track.stopped)
  assert.equal(get('share').disabled, false)
})

for(const auto of [false,true]) test((auto?'첫 분석 · ':'')+'야구 관전석 공유 제어는 탭을 유지하며 분석만 멈추고 종료 후 기록을 보존한다',async t=>{
  const {get,click,seek}=await loadTool(t,{screen:true})
  await click('screenStart')
  const track=get('video').srcObject.getVideoTracks()[0]
  await seek(3500)
  get('areaMode').value='full'
  get('areaMode').onchange()
  await get('profileFile').onchange(fileOf({boxes:demo}))
  await click('apply')
  assert.equal(get('watchAtStart').checked,false)
  if(auto)get('watchAtStart').checked=true
  assert.ok(get('watchBroadcast').hidden)
  await click('start')
  assert.equal(!get('watchBroadcast').hidden,auto)
  if(!auto)await click('watchEnter')
  assert.equal(get('watchShare').hidden,false)
  assert.equal(get('watchRun').hidden,true)
  await click('watchShare')
  await click('watchSharePause')
  assert.match(get('watchShare').textContent,/멈춤/)
  assert.ok(!track.stopped)
  await click('watchShare')
  await click('watchSharePause')
  assert.match(get('watchShare').textContent,/공유 중/)
  await click('watchShare')
  await click('watchShareStop')
  assert.ok(track.stopped)
  assert.equal(get('watchBroadcast').hidden,true)
  assert.match(get('source').textContent,/기록 보존/)
})
