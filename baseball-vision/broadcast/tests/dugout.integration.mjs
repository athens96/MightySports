import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'

test(
  'the planning desk follows the live vision frames between events, detaches on seek and clears on exclusion',
  { timeout: 120000 },
  async (t) => {
    const { get, click, watch } = await loadTool(t, { motion: true })
    const reading = (id) =>
      get(id)
        .getAttribute('aria-label')
        .match(/(?:선수|인물) \d+명 · 공 (?:미확인|표시)/)?.[0]
    let matched = 0,
      players = 0,
      balls = 0,
      missing = 0
    await watch('pitching', {
      maxFrames: 154,
      onFrame: async (i) => {
        if (i === 21) {
          await click('coachToggle')
          assert.equal(get('coachLive').disabled, true)
        }
        if (i > 23 && i < 130) {
          const expected = reading('parkField')
          const shown = reading('coachMap')
          assert.ok(expected)
          if (expected === shown) matched++
          else missing++
          if (/선수 [1-9]/.test(shown)) players++
          if (shown?.includes('공 표시')) balls++
        }
        if (i === 130) {
          const seek = get('coachSeek')
          seek.value = 0
          seek.dispatchEvent(new seek.ownerDocument.defaultView.Event('input'))
          assert.equal(get('coachLive').disabled, false)
        }
        if (i === 135) {
          assert.equal(+get('coachSeek').value, 0)
          await click('coachLive')
          assert.equal(get('coachLive').disabled, true)
          await click('skip')
        }
        if (i === 148) {
          assert.equal(reading('coachMap'), '선수 0명 · 공 미확인')
          await click('coachToggle')
        }
      }
    })
    t.diagnostic(JSON.stringify({ matched, missing, players, balls }))
    assert.equal(missing, 0)
    assert.ok(players > 30)
    assert.ok(balls > 2)
  }
)
