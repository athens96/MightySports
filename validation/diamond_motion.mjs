// This is a pose-only adapter for the project's unmodified pitch cue.
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

const root = process.argv[2]
const load = (f) => import(pathToFileURL(path.join(root, f)))
const { measure } = await load('actors.mjs')
const { pitchMotion, roleTrack } = await load('plays.mjs')
const { width, height } = await load('field.mjs')
if (width !== 960 || height !== 540) throw Error('coordinate system changed')

const setups = [
  ...'60,30,15,10,5'.split(',').map((k) => ['main', Number(k)]),
  ...['mound', 'tight', 'wide', 'confidence', 'reverse', 'still'].map((name) => [name, 10])
]

function point(values, mode, index) {
  const x = values[index] * 0.75,
    y = values[index + 1] * 0.75
  const visible = x >= 0 && x < width && y >= 0 && y < height
  if (![x, y, values[index + 2]].every(Number.isFinite)) throw Error('non-numeric joint')
  return { x, y, c: visible ? (mode === 'confidence' ? values[index + 2] : 1) : 0 }
}
function pose(values, mode, i) {
  if (values.length !== 51) throw Error('pose columns')
  const joints = Array.from({ length: 17 }, (_, j) => point(values, mode, 3 * j))
  const valid = joints.filter(({ x, y }) => x >= 0 && y >= 0 && x < width && y < height)
  if (valid.length < 2) return null
  const xs = valid.map((p) => p.x),
    ys = valid.map((p) => p.y)
  const extra = (Math.max(...ys) - Math.min(...ys)) * (mode === 'tight' ? 0 : mode === 'wide' ? 0.12 : 0.06)
  const x = Math.max(0, Math.min(...xs) - extra),
    y = Math.max(0, Math.min(...ys) - extra)
  const w = Math.min(width, Math.max(...xs) + extra) - x,
    h = Math.min(height, Math.max(...ys) + extra) - y
  if (!(w > 0 && h > 0)) return null
  const person = { x, y, w, h, joints, role: mode === 'mound' ? 'mound' : 'pitcher', id: 1 }
  return measure(person, { ms: Math.round((i * 1000) / 60), shift: { x: 0, y: 0 } })
}
function signal(history, step, start) {
  let track = []
  for (let i = start; i < history.length; i += step) {
    const m = history[i]
    if (!m) continue
    if (track.length && m.ms - track.at(-1).ms > 500) track = []
    track = roleTrack(track, undefined, m)
    track.push(m)
    const signals = pitchMotion(track)
    if (signals) return [i - 20, ...signals]
  }
  return null
}
function replay(frames) {
  if (frames.length !== 141) throw Error('missing frame')
  const modes = {}
  return setups.map(([mode, fps]) => {
    const history = (modes[mode] ??= frames.map((r, i) =>
      pose(mode === 'reverse' ? frames[140 - i] : mode === 'still' ? frames[0] : r, mode, i)
    ))
    const step = 60 / fps
    return {
      mode,
      fps,
      missing: history.filter((x) => !x).length,
      first: Array.from({ length: step }, (_, start) => signal(history, step, start))
    }
  })
}
for await (const raw of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { id, frames } = JSON.parse(raw)
  process.stdout.write(JSON.stringify({ id, out: replay(frames) }) + '\n')
}
