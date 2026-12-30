import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { loadTool } from './dom-fixture.mjs'
import { practice } from '../public/demo.mjs'
import { practicePath } from '../verify.mjs'
import { formatLineup } from '../public/lineup.mjs'

test(
  'a file opened without a profile detects the board, keeps user names and saves a reloadable profile',
  { timeout: 100000 },
  async (t) => {
    const recording = { path: practicePath, duration: 16 }
    const { get, watch, click, saved, downloaded, openRecording } = await loadTool(t, {
      motion: true,
      recording
    })
    get('videoFile').onchange({ target: { files: [{ name: 'recording.mp4' }] } })
    await setImmediate()
    assert.equal(get('autoBoardControl').hidden, false)
    for (const side of ['away', 'home']) get(side + 'Lineup').value = formatLineup(practice.lineup, side)
    await click('useLineup')
    await watch('practice')
    assert.match(get('boardSearch').textContent, /우측 상단/)
    await click('download')
    const d = await saved()
    assert.equal(d.analysis.boardScan.layout, 'exercise')
    assert.equal(d.scorecard.final.winner, 'home')
    assert.equal(d.scorecard.provisional.home.batters[0].hr, 1)
    assert.ok(d.analysis.vision.events.some((e) => e.ball.length > 1))
    await click('saveProfile')
    const profile = JSON.parse(await downloaded())
    assert.equal(profile.layout, 'exercise')
    assert.equal(profile.referenceMs, d.analysis.boardScan.at)
    assert.deepEqual(profile.boxes, practice.boxes)
    recording.profile = { ...profile, nameSamples: [{ ...practice.lineup[1], at: 3500 }] }
    await openRecording()
    assert.equal(get('autoBoardControl').hidden, true)
    assert.match(get('nameHint').textContent, /1명/)
    await click('saveProfile')
    assert.equal(JSON.parse(await downloaded()).nameSamples[0].name, '한이준')
  }
)

test(
  'screen input can locate a live scoreboard inside margins and keep the readings after detachment',
  { timeout: 80000 },
  async (t) => {
    const { get, watch, click, saved } = await loadTool(t, { motion: true, screen: true })
    await click('screenStart')
    await watch('practice', {
      inset: [80, 45, 800, 450],
      maxFrames: 115,
      onFrame: (i) => {
        if (i === 103) assert.match(get('boardSearch').textContent, /우측 상단/)
      }
    })
    await click('download')
    const d = await saved()
    assert.equal(d.sourceType, 'screen')
    assert.equal(d.analysis.boardScan.layout, 'exercise')
    assert.equal(d.events[0].inning, 9)
    assert.ok(d.analysis.boardScan.at <= d.events[0].at)
    assert.equal(d.analysis.lineup, undefined)
    assert.equal(get('video').srcObject, null)
  }
)
