// Optional end-to-end benchmark on the original VTV recording. Feed the
// verifier in real time. The application, unlike CLI verification, may drop
// inference frames when behind. A file clock is used, not a live network.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTool } from './dom-fixture.mjs'
import { deriveGame } from '../public/game.mjs'
import { pitchQuality } from '../public/pitch-checks.mjs'
import { whole } from './build-league.mjs'

const [input, seconds, output, mode = '1', config = 'profile'] = process.argv.slice(2)
const duration = 10353.908
if (
  !input ||
  !['1', 'auto'].includes(mode) ||
  !['profile', 'roster'].includes(config) ||
  (seconds != null && !(Number.isFinite(+seconds) && +seconds > 0))
)
  throw Error('node tests/pace-recording.mjs VTV.webm [초] [저장.json] [1|auto] [profile|roster]')
const maxFrames = seconds ? Math.round(+seconds * 30) : Infinity
const manual = JSON.parse(readFileSync(new URL('../../docs/broadcast/lmbp-profile.json', import.meta.url)))
const profile = config === 'roster' ? { autoBoard: true, lineup: manual.lineup, teams: manual.teams } : manual
test(
  'VTV recording at ' + mode + ' through the packaged worker, ' + config + ' UI and export',
  { timeout: (duration * (mode === 'auto' ? 4 : 1) + 600) * 1000 },
  async (t) => {
    const tool = await loadTool(t, {
      motion: true,
      size: { width: 1280, height: 720 },
      recording: { path: resolve(input), profile, duration }
    })
    await tool.openRecording()
    assert.equal(tool.get('fileRate').value, 'auto')
    tool.get('fileRate').value = mode
    const count = () => tool.get('frameStatus').textContent
    const playback = await tool.watch(null, {
      paced: true,
      maxFrames,
      onFrame(i) {
        if (i > 0 && i % 1800 === 0)
          console.log(
            i / 1800 +
              '분 · ' +
              count() +
              ' · RSS ' +
              Math.round(process.memoryUsage().rss / 1048576) +
              ' MiB'
          )
      }
    })
    await tool.click('openAtBats')
    await tool.click('saveAnalysis')
    if (output) writeFileSync(output, await tool.downloaded(), { flag: 'wx' })
    const d = await tool.saved()
    const { frames, dropped } = d.analysis.vision.stats
    const { scorecard: s } = d
    const { comparison } = pitchQuality(
      { ...d, analysis: { ...d.analysis, pitchChecks: whole } },
      deriveGame(d)
    )
    const { rows, ...centers } = comparison.centers
    console.log(
      JSON.stringify({
        playback,
        frames,
        dropped,
        elapsed: s.quality.elapsed,
        board: d.analysis.boardScan,
        matchups: s.quality.matchups,
        losses: s.quality.losses && {
          queued: s.quality.losses.queue,
          delivery: s.quality.losses.delivery,
          nearPitch: s.quality.losses.affected
        },
        alignment: comparison.reviewed,
        withLinks: comparison.withLinks,
        centers,
        turns: s.turns.length,
        pa: s.provisional.pa,
        final: s.final
      })
    )
    assert.equal(frames + dropped, playback.frames)
    assert.equal(d.analysis.plays.length, 0)
    if (config === 'roster' && playback.frames >= 9000) {
      assert.ok(d.analysis.boardScan?.layout)
      assert.ok(s.quality.matchups.direct > 0)
    }
    if (!seconds || +seconds >= duration) {
      assert.equal(playback.frames, 310616)
      assert.deepEqual(s.final.score, [2, 5])
      assert.equal(s.final.status, 'caption')
      assert.equal(s.final.winner, 'home')
    }
  }
)
