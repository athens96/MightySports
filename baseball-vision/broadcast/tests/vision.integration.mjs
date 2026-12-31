import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'

test(
  'local model finds actions in real recordings without a scoreboard, target or network',
  { timeout: 150000 },
  async (t) => {
    const { get, click, watch, saved, clock, seek } = await loadTool(t, { motion: true })
    assert.match(get('source').textContent, /투구 예시/)
    assert.match(get('parkState').textContent, /가상 예시/)
    await click('parkPlay')
    assert.equal(get('parkPlay').textContent, '일시정지')
    const stadium = get('parkField')
    const parkFrame = () => stadium.getContext('2d').canvas.toBuffer('image/png')
    const before = parkFrame()
    stadium.setPointerCapture = () => {}
    stadium.onpointerdown({ pointerId: 1, isPrimary: true, button: 0, clientX: 80, clientY: 30 })
    stadium.onpointermove({ pointerId: 1, clientX: 150, clientY: 65 })
    stadium.onpointerup({ pointerId: 1 })
    assert.notDeepEqual(parkFrame(), before)
    get('livePark').querySelector('[data-viewpoint=all]').click()
    assert.deepEqual(parkFrame(), before)
    assert.equal(get('pitchTotal').textContent, '0')
    assert.equal(get('video').paused, true)
    await click('parkPlay')
    assert.equal(get('parkPlay').textContent, '계속')
    assert.equal(get('start').textContent, '동작 분석 시작')
    let insetPlayers = 0,
      insetBall = 0
    const sample = await watch('pitching', {
      onFrame: async (n) => {
        assert.ok(get('parkPlay').hidden)
        const label = get('parkField').getAttribute('aria-label')
        if (/선수 [1-9]/.test(label)) insetPlayers++
        if (label.includes('공 표시')) insetBall++
        if (n === 160) {
          await click('start')
          assert.ok(get('video').paused)
          await click('start')
          assert.ok(!get('video').paused)
        }
      }
    })
    assert.ok(sample.visible > 70)
    assert.ok(insetPlayers > 40)
    assert.ok(insetBall > 2)
    assert.equal(get('parkPlay').textContent, '장면 재생')
    assert.match(get('parkState').textContent, /최근 장면/)
    t.diagnostic(JSON.stringify({ insetPlayers, insetBall }))
    assert.equal(get('pitchTotal').textContent, '1')
    assert.equal(get('ballTotal').textContent, '1')
    assert.equal(get('trackedPitches').textContent, '투구 1건 중 1건에서 공 추적')
    assert.match(get('actionFeed').textContent, /공 \d+점/)
    assert.match(get('actionFeed').textContent, /반복 장면/)
    assert.equal(get('recentBall').hidden, false)
    assert.equal(get('awayScore').textContent, '–')
    await click('allActions')
    assert.match(get('playTitle').textContent, /투구/)
    await click('excludeAction')
    assert.equal(get('pitchTotal').textContent, '0')
    assert.equal(get('trackedPitches').hidden, true)
    assert.equal(get('recentBall').hidden, true)
    await click('resetAction')
    await click('confirmAction')
    assert.equal(get('pitchTotal').textContent, '1')
    await click('replayAction')
    assert.equal(get('video').playbackRate, 0.5)
    assert.equal(get('parkState').textContent, '구간 다시보기')
    await click('stopClip')
    assert.match(get('parkState').textContent, /최근 장면/)
    assert.equal(get('video').playbackRate, 1)
    await click('showTrack')
    assert.ok(get('trace').querySelectorAll('circle').length >= 4)
    await click('download')
    const report = await saved()
    assert.equal(report.events.length, 0)
    assert.equal(report.analysis.plays.length, 0)
    assert.ok(report.sourceMs > 13000)
    assert.equal(report.activeMs, 0)
    const { stats, events } = report.analysis.vision
    assert.equal(stats.frames, sample.frames)
    assert.equal(stats.dropped, 0)
    assert.ok(stats.poseFrames > 70)
    assert.equal(events[0].kind, 'pitch')
    assert.equal(events[0].review, 'accept')
    assert.ok(events[0].ms > 2600 && events[0].ms < 4100)
    assert.ok(events[0].ball.length >= 4)
    assert.ok(events[0].player.length >= 4)
    assert.equal(events[0].player[0].joints.length, 24)
    assert.equal(events.filter((e) => e.kind === 'repeat').length, 1)
    await seek(events[0].ball.at(-1).ms)
    assert.match(stadium.getAttribute('aria-label'), /공 표시/)
    await seek(0)
    assert.match(stadium.getAttribute('aria-label'), /공 미확인/)
    assert.equal(get('pitchTotal').textContent, '1')
    t.diagnostic(JSON.stringify({ sample, events: events.map((e) => [e.kind, e.ms, e.ball.length]) }))

    await click('batting')
    assert.equal(get('pitchTotal').textContent, '0')
    const night = await watch('batting')
    assert.ok(night.visible > 120)
    assert.equal(get('pitchTotal').textContent, '1')
    assert.equal(get('swingTotal').textContent, '1')
    assert.doesNotMatch(get('tacticName').textContent, /가상 예시/)
    const phase = Array.from(get('tacticSteps').children).find((b) => b.textContent.startsWith('스윙'))
    assert.ok(phase, '실측 스윙 단계')
    phase.click()
    assert.ok(clock() >= 4080 && clock() <= 4320)
    assert.equal(get('video').paused, true)
    assert.match(get('tacticDetail').textContent, /상체/)
    await click('tacticPatterns')
    assert.ok(get('tacticCompare').open)
    assert.equal(get('patternReview').hidden, false)
    assert.ok(get('patternKinds').children.length >= 2)
    const step = Array.from(get('patternSteps').children).find((b) => b.textContent.includes('스윙'))
    assert.match(step.textContent, /스윙 \+/)
    step.click()
    await click('patternJump')
    assert.ok(clock() >= 4080 && clock() <= 4320)
    assert.equal(get('tacticCompare').open, false)
    await click('compareTactic')
    assert.ok(get('tacticCompare').open)
    assert.ok(get('phaseGallery').querySelectorAll('canvas').length >= 3)
    await click('closeTacticCompare')
    await click('playTactic')
    assert.equal(get('video').playbackRate, 0.5)
    assert.equal(get('parkState').textContent, '구간 다시보기')
    await click('stopClip')
    await click('allActions')
    assert.ok(get('sequenceList').children.length >= 3)
    await click('replaySequence')
    assert.equal(get('video').playbackRate, 1)
    await click('stopClip')
    get('sequenceList').children[1].click()
    assert.match(get('playTitle').textContent, /스윙/)
    await click('recordAction')
    assert.equal(get('playForm').hidden, false)
    assert.ok(clock() >= 4080 && clock() <= 4320)
    await click('cancelPlay')
    await click('saveAnalysis')
    const archive = (await saved()).analysis.vision
    assert.equal(archive.stats.frames, night.frames)
    const [pitch, swing] = archive.events
    // White patches on a moving cap and umpire must not count as two more balls.
    assert.deepEqual(
      archive.events.filter((e) => e.ball.length).map((e) => e.kind),
      ['pitch']
    )
    assert.ok(!pitch.review)
    assert.equal(swing.related, pitch.id)
    assert.ok(swing.ms > pitch.ms && swing.ms >= 4080 && swing.ms <= 4320)
    assert.ok(swing.confirmed >= swing.ms)
    assert.ok(archive.events.some((e) => e.kind === 'inplay' && e.related === pitch.id))
    assert.ok(archive.events.some((e) => e.kind === 'run'))
    t.diagnostic(JSON.stringify({ night, events: archive.events.map((e) => [e.kind, e.ms, e.ball.length]) }))

    await click('pitching')
    await watch('pitching', { skip: true, fps: 8 })
    assert.ok(get('parkPlay').hidden)
    assert.match(get('parkField').getAttribute('aria-label'), /선수 0명 · 공 미확인/)
    await click('download')
    const blocked = (await saved()).analysis.vision
    assert.equal(blocked.events.length, 0)
    assert.ok(blocked.stats.blocked >= 100)
    assert.ok(blocked.stats.poseFrames <= 1)
    assert.equal(get('pitchTotal').textContent, '0')
    for (const fps of [15, 24, 25]) {
      await click('batting')
      await watch('batting', { fps })
      await click('download')
      const observations = (await saved()).analysis.vision.events
      const pitches = observations.filter((e) => e.kind === 'pitch')
      const swings = observations.filter((e) => e.kind === 'swing')
      assert.equal(pitches.length, 1)
      assert.ok(pitches[0].signals.includes('sparseBall'))
      assert.equal(pitches[0].ball.length, fps === 15 ? 2 : 3)
      assert.equal(swings.length, 1)
      assert.ok(swings[0].ms >= 4080 && swings[0].ms <= 4320)
      t.diagnostic(
        JSON.stringify({ fps, pitch: pitches[0].ms, swing: swings[0].ms, points: pitches[0].ball.length })
      )
    }
  }
)

test(
  'screen capture crops the player, skips pregame and keeps measured paths on disconnect',
  { timeout: 95000 },
  async (t) => {
    const { get, click, watch, saved } = await loadTool(t, { motion: true, screen: true })
    assert.equal(get('screenIntro').hidden, false)
    assert.equal(get('video').srcObject, null)
    assert.ok(get('start').disabled)
    await click('screenStart')
    assert.equal(get('screenIntro').hidden, true)
    assert.equal(get('parkPlay').hidden, true)
    assert.match(get('parkState').textContent, /분석 대기/)
    assert.match(get('source').textContent, /연결한 중계 창/)
    const info = await watch('batting', {
      inset: [100, 60, 640, 360],
      // Successive callbacks only 8 or 9 ms apart must keep both source frames.
      callbackDelay: (i) => (i % 4 === 1 ? 25 : 0),
      onFrame: async (i) => {
        if (i === 0 || i === 61) await click('skip')
        if (i === 20) {
          assert.equal(get('parkState').textContent, '분석 보류')
          assert.match(get('parkField').getAttribute('aria-label'), /선수 0명 · 공 미확인/)
        }
        if (i === 135) {
          get('overlayOn').checked = false
          get('overlayOn').onchange()
        }
        if (i === 140) {
          assert.ok(get('recognition').hidden)
          assert.match(get('parkField').getAttribute('aria-label'), /선수 [1-9].*공 표시/)
          get('overlayOn').checked = true
          get('overlayOn').onchange()
        }
        if (i === 136) {
          assert.match(get('areaReadout').textContent, /640 × 360/)
          assert.equal(get('inputHealth').hidden, false)
          assert.match(get('inputDetails').textContent, /타석 구도 [1-9]\d*장/)
          assert.ok(get('areaSet').disabled)
          const picture = get('picture')
          assert.ok(picture.classList.contains('cropped'))
          assert.ok(Math.abs(parseFloat(picture.style.getPropertyValue('--width')) - 150) < 1)
          assert.ok(Math.abs(parseFloat(picture.style.getPropertyValue('--left')) + 15.625) < 1)
          assert.match(get('frameStatus').textContent, /초당 30장/)
          assert.equal(get('recentBall').hidden, false)
          assert.match(get('flightTitle').textContent, /최근 공 경로 · [2-9]점/)
          assert.match(get('flightTime').textContent, /ms/)
        }
        if (i === 258) {
          await click('start')
          assert.ok(!get('video').paused)
          const mode = get('areaMode')
          mode.value = 'full'
          mode.onchange()
          assert.match(get('areaReadout').textContent, /960 × 540/)
          await click('areaSet')
          const crop = get('crop')
          crop.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 540 })
          crop.setPointerCapture = () => {}
          const point = (name, x, y) => {
            const event = new crop.ownerDocument.defaultView.MouseEvent(name, { clientX: x, clientY: y })
            Object.defineProperty(event, 'isPrimary', { value: true })
            crop.dispatchEvent(event)
          }
          point('pointerdown', 100, 60)
          point('pointerup', 180, 160)
          assert.equal(get('apply').disabled, true)
          point('pointerdown', 740, 420)
          point('pointerup', 100, 60)
          await click('apply')
          assert.equal(mode.value, 'manual')
          assert.match(get('areaReadout').textContent, /640 × 360/)
          assert.equal(get('recognition').hidden, true)
          assert.ok(get('picture').classList.contains('cropped'))
          await click('start')
        }
      }
    })
    assert.match(get('source').textContent, /중계 창 연결 종료/)
    assert.equal(get('screenArea').hidden, true)
    await click('download')
    const { sourceType, analysis, spans } = await saved()
    const v = analysis.vision
    t.diagnostic(
      JSON.stringify({ info, stats: v.stats, actions: v.events.map((e) => [e.kind, e.ms, e.ball.length]) })
    )
    assert.equal(sourceType, 'screen')
    assert.equal(get('inputHealth').hidden, false)
    assert.match(get('inputDetails').textContent, /직접 지정 · 640 × 360 px/)
    assert.deepEqual(v.screen, { width: 640, height: 360, mode: 'manual', fps: 30, reader: 'preview' })
    assert.ok(v.stats.plateFrames > 0 && v.stats.spotFrames > 0)
    assert.equal(v.stats.frames, info.frames)
    assert.equal(v.stats.dropped, 0)
    assert.ok(v.events.some((e) => e.kind === 'swing'))
    assert.deepEqual(
      v.events.filter((e) => e.ball.length).map((e) => e.kind),
      ['pitch']
    )
    assert.ok(spans.some((s) => s.kind === 'manual'))
    assert.ok(!v.events.some((e) => e.ms < 2100))
    await click('recentBall')
    assert.match(get('playTitle').textContent, /투구/)
    assert.equal(get('replayAction').hidden, true)
  }
)

test(
  'direct screen frames preserve timestamps when preview callbacks do not fire',
  { timeout: 95000 },
  async (t) => {
    const { get, click, watch, saved } = await loadTool(t, { motion: true, screen: 'track' })
    await click('screenStart')
    const info = await watch('batting', {
      inset: [100, 60, 640, 360],
      callbackDelay: (i) => (i % 3 === 2 ? 25 : 0),
      onFrame: async (i) => {
        if (i === 270) {
          await click('start')
          assert.equal(get('video').paused, false)
          await click('start')
        }
      }
    })
    await click('download')
    const { analysis } = await saved()
    const v = analysis.vision
    assert.equal(v.stats.frames, info.frames)
    assert.equal(v.screen.mode, 'auto')
    assert.equal(v.screen.reader, 'track')
    assert.equal(v.stats.dropped, 0)
    assert.equal(v.screen.width, 640)
    assert.equal(v.screen.height, 360)
    const paths = v.events.filter((e) => e.ball.length)
    assert.deepEqual(
      paths.map((e) => e.kind),
      ['pitch']
    )
    assert.deepEqual(
      paths[0].ball.map((p) => p.ms),
      [4033, 4067, 4100, 4133]
    )
    assert.ok(v.events.some((e) => e.kind === 'swing'))
    t.diagnostic(
      JSON.stringify({ info, stats: v.stats, actions: v.events.map((e) => [e.kind, e.ms, e.ball.length]) })
    )
  }
)

test('the 3D preview can pause, finish and hand off to screen input without creating a record', async (t) => {
  const { get, click } = await loadTool(t, { motion: true, screen: true })
  const w = get('livePark').ownerDocument.defaultView
  let now = 5000,
    next = null,
    n = 0
  w.performance.now = () => now
  w.requestAnimationFrame = (fn) => {
    next = fn
    return ++n
  }
  w.cancelAnimationFrame = () => {
    next = null
  }
  const advance = (delta) => {
    now += delta
    const f = next
    next = null
    f()
  }
  const button = get('parkPlay'),
    canvas = get('parkField')
  const label = () => canvas.getAttribute('aria-label')
  const image = () => canvas.getContext('2d').canvas.toBuffer('image/png')
  assert.equal(button.textContent, '예시 재생')
  assert.match(label(), /선수 10명 · 공 표시/)
  assert.equal(get('tacticBadge').textContent, '가상 예시')
  assert.ok(get('tacticNotes').disabled)
  const currentPicture = image()
  await click('tacticLines')
  assert.notDeepEqual(image(), currentPicture)
  await click('tacticLines')
  assert.deepEqual(image(), currentPicture)
  await click('enlargeField')
  assert.equal(get('enlargeField').getAttribute('aria-pressed'), 'true')
  await click('tacticPatterns')
  assert.match(get('compareWhy').textContent, /원본 영상이나 경기 기록과 연결되지 않습니다/)
  assert.equal(get('patternSteps').children.length, 7)
  get('patternSteps').children[6].click()
  assert.match(get('patternDetail').textContent, /0.89초/)
  await click('closeTacticCompare')
  await click('compareTactic')
  assert.equal(get('phaseGallery').children.length, 7)
  get('phaseGallery').children[5].click()
  assert.match(get('tacticDetail').textContent, /공이 1루에 도달/)
  assert.equal(get('tacticTime').value, '5030')
  await click('playTactic')
  assert.match(label(), /공 미확인/)
  advance(1530)
  assert.match(label(), /공 표시/)
  const current = image()
  await click('parkPlay')
  assert.equal(button.textContent, '계속')
  assert.equal(next, null)
  now += 53000
  await click('parkPlay')
  assert.deepEqual(image(), current)
  advance(4160)
  assert.match(label(), /공 표시/)
  assert.notDeepEqual(image(), current)
  advance(4000)
  assert.equal(next, null)
  assert.equal(button.textContent, '예시 재생')
  assert.ok(get('download').disabled)
  await click('parkPlay')
  await click('screenStart')
  assert.equal(next, null)
  assert.ok(button.hidden)
  assert.match(label(), /선수 0명 · 공 미확인/)
})
