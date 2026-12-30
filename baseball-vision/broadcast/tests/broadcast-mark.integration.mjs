import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyGame, verify, practicePath } from '../verify.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { practice } from '../public/demo.mjs'
import { loadTool } from './dom-fixture.mjs'

// A made-up channel mark over a changing background. Two identical copies
// of a real pitch follow. Only the second has the independent broadcast mark.
// Neither copy has a scoreboard. End on a visible game caption.
function fixture() {
  const path = join(mkdtempSync(join(tmpdir(), 'bb-channel-')), 'test.mp4')
  const batting = fileURLToPath(new URL('../public/batting.mp4', import.meta.url))
  const backdrop = ['292929', '737373', 'c0c0c0', 'fdfdfd', '484848', '929292']
    .map((c, i) => 'drawbox=x=0:y=0:w=280:h=110:c=0x' + c + ":t=fill:enable='eq(mod(floor(t),6)," + i + ")'")
    .join(',')
  const mark = [
    [40, 28, 106, 34, 'black'],
    [48, 32, 18, 26, 'white'],
    [72, 32, 6, 22, 'white'],
    [80, 42, 23, 12, 'white'],
    [110, 32, 28, 26, 'white'],
    [118, 38, 12, 14, 'black']
  ]
    .map(
      ([x, y, w, h, c]) =>
        'drawbox=x=' +
        x +
        ':y=' +
        y +
        ':w=' +
        w +
        ':h=' +
        h +
        ':c=' +
        c +
        ":t=fill:enable='lt(t,16)+gte(t,22)'"
    )
    .join(',')
  const filter = [
    '[0:v]fps=30,setsar=1,split=2[start][final]',
    '[final]trim=start=14,setpts=PTS-STARTPTS[end]',
    '[1:v]fps=30,setsar=1,trim=duration=6,setpts=PTS-STARTPTS,split=2[commercial][game]',
    '[start][commercial][game][end]concat=n=4:v=1:a=0,' + backdrop + ',' + mark + '[out]'
  ].join(';')
  execFileSync('ffmpeg', [
    '-nostdin',
    '-loglevel',
    'error',
    '-i',
    practicePath,
    '-i',
    batting,
    '-filter_complex',
    filter,
    '-map',
    '[out]',
    '-c:v',
    'libx264',
    '-crf',
    '17',
    '-an',
    path
  ])
  return path
}

function check(d, tolerance) {
  const stops = d.spans.filter((s) => s.kind === 'channelBreak')
  assert.equal(stops.length, 1)
  const [s] = stops
  assert.ok(Math.abs(s.start - 16500) <= tolerance && Math.abs(s.end - 22000) <= tolerance, JSON.stringify(s))
  assert.ok(!d.events.some((e) => e.at > 16000 && e.at < 28000))
  const { events, stats } = d.analysis.vision
  assert.ok(stats.blocked >= 145)
  assert.ok(!events.some((e) => e.startMs < s.end && e.endMs >= s.start))
  assert.ok(events.some((e) => e.kind === 'pitch' && e.ms > 25000 && e.ms < 27300 && e.ball.length >= 3))
  assert.equal(d.spans.at(-1).kind, 'active')
  assert.equal(d.scorecard.final.winner, 'home')
  assert.equal(parseArchive(JSON.stringify(d)).spans.find((x) => x.kind === 'channelBreak').start, s.start)
}
test(
  'recording and packaged analysis stop on a mock insert with real pitching and resume on the mark alone',
  { timeout: 210000 },
  async (t) => {
    const path = fixture()
    const auto = { autoBoard: true, lineup: practice.lineup, teams: practice.teams }
    const d = await verifyGame(path, auto)
    check(d, 0)
    assert.equal(
      (await verify(path, { ...auto, skipChannel: false })).spans.some((s) => s.kind === 'channelBreak'),
      false
    )
    const tool = await loadTool(t, { motion: true, recording: { path, duration: 30, profile: auto } })
    await tool.openRecording()
    await tool.watch(null)
    await tool.click('download')
    check(await tool.saved(), 350)
  }
)
