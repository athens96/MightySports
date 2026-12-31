import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'

test(
  '투구 영상의 실시간 분석 중 전체 화면에서 시점을 바꾸고 제외한 장면은 비운다',
  { timeout: 120000 },
  async (t) => {
    const { get, click, watch } = await loadTool(t, { motion: true })
    const seen = new Set()
    let matched = 0
    let frames = 0,
      tracked = 0,
      balls = 0
    await watch('pitching', {
      maxFrames: 154,
      async onFrame(i) {
        if (i === 20) await click('watchExpand')
        if (i < 20) return
        const mode = { 20: 'flat', 45: 'tilt', 70: 'follow', 95: 'real' }[i]
        if (mode) {
          const before = get('video').currentTime
          get('watchViews')
            .querySelector('[data-watch-view="' + mode + '"]')
            .click()
          assert.equal(get('video').currentTime, before)
        }
        if (i === 135) {
          await click('watchLeave')
          await click('skip')
          await click('watchExpand')
        }
        assert.equal(get('watchBroadcast').hidden, false)
        assert.equal(get('watchMini').hidden, false)
        assert.ok(!get('watchSpeech').hidden || !get('watchBrief').hidden)
        frames++
        if (i < 135 && !get('watchMap').hidden) {
          assert.equal(get('watchScene').hidden, false)
          seen.add(get('watchMini').dataset.rendering)
          tracked++
          const shown = get('watchMapCaption').textContent
          const expected = get('parkField')
            .getAttribute('aria-label')
            .match(/(?:선수|인물) \d+명 · 공 (?:미확인|표시)/)?.[0]
          assert.ok(expected)
          assert.ok(shown.endsWith(expected.slice(3)), expected + ' / ' + shown)
          matched++
          if (shown.includes('공 표시')) balls++
        }
        if (i >= 145) {
          assert.equal(get('watchMap').hidden, true)
          assert.equal(get('watchMini').dataset.camera, 'real')
          assert.match(get('watchMiniState').textContent, /제외/)
        }
      }
    })
    t.diagnostic(JSON.stringify({ frames, tracked, matched, balls, modes: [...seen] }))
    assert.deepEqual([...seen], ['flat', 'tilt', 'follow', 'real'])
    assert.ok(tracked > 30)
    assert.ok(balls > 2)
  }
)
