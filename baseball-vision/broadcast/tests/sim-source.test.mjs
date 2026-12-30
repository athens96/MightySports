import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadTool } from './dom-fixture.mjs'
import { action, gameData } from './game-fixture.mjs'
import { sampleMoments, atSample } from '../public/sim-source.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'

test('sample navigation preserves the source clock, groups simultaneous poses and excludes ad frames', () => {
  const p = action(1, 1000),
    blocked = action(2, 2000)
  p.player = [{ ms: 900, x: 488, y: 180 }]
  p.platePlayers = { batter: [{ ms: 900, x: 511, y: 233 }], catcher: [{ ms: 990, x: 464, y: 250 }] }
  const samples = sampleMoments([p, blocked], [{ start: 1800, end: 2500, kind: 'advert' }])
  assert.deepEqual(
    samples.ball.map((p) => p.ms),
    [900, 1000, 1100]
  )
  assert.deepEqual(
    samples.player.map((p) => p.ms),
    [900, 990]
  )
  const x = atSample(samples.ball, 1000, 'ball')
  assert.equal(x.prev, 900)
  assert.equal(x.next, 1100)
  assert.match(x.reading, /462, 229/)
  const between = atSample(samples.ball, 1001, 'ball')
  assert.equal(between.prev, 1000)
  assert.equal(between.next, 1100)
  assert.match(between.reading, /새 측정점 없음/)
  assert.equal(atSample(samples.player, 900, 'player').prev, undefined)
  assert.match(atSample(samples.player, 900, 'player').reading, /2개 위치/)
  assert.equal(atSample(samples.player, 990, 'player').next, undefined)
})

const change = async (get, name, value) => {
  const el = get(name)
  el.value = value
  el.onchange()
  await setImmediate()
}

test('original plus overlay decodes only a linked local file and stepping leaves the main player unchanged', async (t) => {
  const { get, click, clock, reviewDecoder, downloaded } = await loadTool(t)
  const d = { ...gameData(), sourceType: 'file', recording: { width: 960, height: 540, durationMs: 24000 } }
  await get('videoFile').onchange({ target: { files: [{ name: 'own-recording.mp4' }] } })
  await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(d)])] } })
  const atBat = async () => {
    get('analysisTabs').querySelector('[data-view=atBats]').click()
    await click('pa3D')
  }
  await atBat()
  assert.ok(get('simBackground').hidden)
  assert.equal(reviewDecoder(), undefined)
  await click('sameRecording')
  await atBat()
  const original = clock()
  assert.equal(get('simBackground').hidden, false)
  assert.equal(get('simKind').value, 'ball')
  assert.ok(get('simPrev').disabled)
  await click('simNext')
  assert.equal(get('simTime').value, '4000')
  assert.match(get('simReading').textContent, /462, 229/)
  assert.equal(get('simPlay').textContent, '좌표 재생')
  await change(get, 'simBackground', 'overlay')
  const decoder = reviewDecoder()
  assert.ok(decoder.muted)
  assert.match(decoder.getAttribute('src'), /^blob:/)
  assert.equal(decoder.currentTime, 4)
  await click('simNext')
  assert.equal(decoder.currentTime, 4.1)
  assert.equal(get('simNext').disabled, true)
  await change(get, 'simBackground', 'video')
  await click('simPrev')
  assert.equal(decoder.currentTime, 4)
  await change(get, 'simSpeed', '0.25')
  await click('simPlay')
  assert.equal(decoder.playbackRate, 0.25)
  assert.equal(clock(), original)
  await click('simPlay')
  await click('saveAnalysis')
  assert.doesNotMatch(await downloaded(), /own-recording|blob:/)
  await click('sameRecording')
  assert.equal(decoder.getAttribute('src'), null)
  assert.ok(get('simulation').hidden)
  assert.equal(clock(), original)
})

test('a selected broadcast needs a matching file and fresh consent, and a decoder failure falls back to coordinates', async (t) => {
  const { get, click, reviewDecoder } = await loadTool(t, {
    recording: { duration: recordedClips[0].sourceMs / 1000 }
  })
  await get('videoFile').onchange({ target: { files: [{ name: 'local-news.mp4' }] } })
  await click('analysisToggle')
  get('analysisSources').querySelector('[data-source=measured]').click()
  assert.equal(get('recordingConsent').hidden, false)
  assert.ok(!get('sameRecording').checked)
  await click('sameRecording')
  await click('measuredReplay')
  assert.equal(get('simBackground').hidden, false)
  await change(get, 'simBackground', 'overlay')
  const media = reviewDecoder()
  media.dispatchEvent(new media.ownerDocument.defaultView.Event('error'))
  assert.ok(!get('simWarning').hidden)
  assert.equal(get('simBackground').value, 'grid')
  assert.equal(media.getAttribute('src'), null)
  await click('simNext')
  assert.ok(get('simReading').textContent)
  get('measuredClip').selectedIndex = 1
  await get('measuredClip').onchange()
  assert.ok(!get('sameRecording').checked)
  assert.ok(get('simulation').hidden)
})
