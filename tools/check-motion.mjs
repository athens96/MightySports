// Replay the *same* saved observations twice. These are rendering diagnostics,
// not ground truth, a measure of player speed or additional detections.
import { readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { CourtHistory } from '../web/court-analysis.mjs'
import { connected, dist, located } from '../web/court-math.mjs'
import { viewAt } from '../web/court-render.mjs'
import { readCourt } from '../web/court-schema.mjs'

const hz = 60
const shortFrames = Math.floor(0.35 * hz)
const maxPlayerStep = 15 / hz
const imagePoint = (p) => Number.isFinite(p?.u) && Number.isFinite(p?.v)

function stats() {
  return { shown: 0, estimated: 0, peak: 0, gaps: 0, brief: 0, briefFrames: 0 }
}

function replay(history, smooth) {
  const players = { ...stats(), outside: 0, jumps: 0 }
  const ball = stats(),
    screenBall = stats()
  const statsById = new Map()
  const onCourt = Symbol('ball'),
    onScreen = Symbol('image')
  const opts = { playing: true, playback: true, smooth, guide: false }
  const start = history.frames[0].t
  const frames = Math.floor((history.record.duration - start) * hz)
  let last = -1
  function show(s, key, item, n, estimate) {
    s.shown++
    if (s !== players) s.peak = 1
    if (estimate) s.estimated++
    const prev = statsById.get(key)
    if (prev) {
      const skipped = n - prev.n - 1
      if (skipped > 0) {
        s.gaps++
        if (skipped <= shortFrames) {
          s.brief++
          s.briefFrames += skipped
        }
      } else if (s === players && prev.item.side === item.side && dist(prev.item, item) > maxPlayerStep) s.jumps++
    }
    statsById.set(key, { item, n })
  }
  for (let n = 0; n < frames; n++) {
    const { index, frame } = viewAt(history, start + n / hz, opts)
    if (
      frame.status !== 'play' ||
      (last !== index && (last !== index - 1 || !connected(history.frames[last], history.frames[index])))
    ) {
      statsById.clear()
    }
    last = index
    if (frame.status !== 'play') continue
    let count = 0
    for (const p of frame.players) {
      if (!located(p)) continue
      count++
      if (p.outside) players.outside++
      show(players, p.id, p, n, p.estimated)
    }
    players.peak = Math.max(players.peak, count)
    const b = frame.ball
    if (located(b)) show(ball, onCourt, b, n, b.estimated)
    if (imagePoint(b)) show(screenBall, onScreen, b, n, b.imageEstimated ?? b.estimated)
  }
  return { frames, players, ball, screenBall }
}

export function courtMotionReport(input) {
  const doc = readCourt(input)
  const history = new CourtHistory(doc)
  const observed = { players: 0, balls: 0 }
  for (const f of doc.frames) {
    observed.players += f.players.length
    if (f.ball) observed.balls++
  }
  return {
    sport: doc.sport,
    hz,
    samples: doc.frames.length,
    observed,
    raw: replay(history, false),
    smooth: replay(history, true)
  }
}

if (
  import.meta.main ??
  (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
) {
  const paths = process.argv.slice(2)
  const which = paths.length
    ? paths
    : ['teamtrack', 'overview', 'davis'].map((key) => new URL('../web/court-' + key + '.json', import.meta.url))
  for (const file of which) {
    const report = courtMotionReport(readFileSync(file, 'utf8'))
    console.log(JSON.stringify({ file: file instanceof URL ? file.pathname.split('/').pop() : file, ...report }))
  }
}
