// The classification worker sees only clock, pixels and configured modes.
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { once } from 'node:events'

const project = process.argv[2]
const get = (name) => import(pathToFileURL(path.join(project, name)))
const { PlayDetector } = await get('engine/plays.mjs')
const { fileDetector } = await get('engine/players-node.mjs')
const { considered } = await get('public/observations.mjs')
const { markPreviews } = await get('public/preview.mjs')
const { playerWeights, localAssets, ballWeights, roleWeights } = await get('prepare-vision.mjs')
const strong = await fileDetector(
  await playerWeights(),
  await localAssets(),
  await ballWeights(),
  2,
  await roleWeights()
)
const basic = Object.assign((...a) => strong(...a), strong)
delete basic.ball
if (!strong.ball || basic.ball || !strong.roles || !basic.roles || !basic.detail) throw Error('model settings')
const frameSize = 960 * 540 * 4
const input = process.stdin[Symbol.asyncIterator]()
let chunk = Buffer.alloc(0),
  at = 0
async function exact(size) {
  const buf = new Uint8ClampedArray(size)
  for (let i = 0; i < size;) {
    if (at === chunk.length) {
      const { done, value } = await input.next()
      if (done) throw Error('incomplete pixel data')
      chunk = value
      at = 0
    }
    const n = Math.min(size - i, chunk.length - at)
    buf.set(chunk.subarray(at, at + n), i)
    at += n
    i += n
  }
  return buf
}
function summary(e) {
  return {
    id: e.id,
    kind: e.kind,
    ms: e.ms,
    confirmed: e.confirmed,
    points: e.ball.length,
    view: e.view,
    signals: e.signals,
    used: considered(e),
    length: e.ball.length ? e.ball.at(-1).ms - e.ball[0].ms : 0
  }
}
for (;;) {
  const req = new DataView((await exact(16)).buffer)
  const n = req.getUint32(0)
  if (n === 0) break
  const code = req.getUint32(4),
    start = req.getUint32(8),
    step = req.getUint32(12)
  if (n > 200 || code > 1 || ![1, 2, 5].includes(step) || start >= step) throw Error('stream header')
  const app = new PlayDetector({ detect: code === 1 ? strong : basic })
  const reports = new Map()
  const records = []
  let stats
  for (let i = 0; i < n; i++) {
    const ms = 40 * (start + step * i)
    const pixels = await exact(frameSize)
    const out = await app.scan(ms, pixels)
    if (out.ms !== ms) throw Error('clock')
    stats = out.stats
    const first = []
    for (const e of out.events) {
      if (e.confirmed > ms || e.ms > ms) throw Error('future event')
      reports.set(e.id, e)
      first.push(summary(e))
    }
    const actual = out.poseSample ? new Set(out.people.map((p) => p.role)) : new Set()
    const trio = ['pitcher', 'batter', 'catcher'].every((v) => actual.has(v))
    records.push([ms, out.view, +!!out.poseSample, +trio, out.people.length, out.ball.length, first])
  }
  const events = [...reports.values()].sort((a, b) => a.ms - b.ms || a.id - b.id)
  markPreviews(events)
  if (stats.frames !== n) throw Error('dropped frames')
  const data = { n, code, start, step, records, events: events.map(summary), stats }
  if (!process.stdout.write('CLIP ' + JSON.stringify(data) + '\n')) await once(process.stdout, 'drain')
}
