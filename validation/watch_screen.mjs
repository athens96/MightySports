/**
 * Pixel-level playback check for the in-memory spectator buffer. Decode an
 * authorised local recording and simulate batches from the detector. This
 * does not open a browser or request screen sharing. Only metrics are saved.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { foot } from '../tools/sources.mjs'

const { ScreenFilm } = await import(new URL('screen.mjs', foot))
const { createCanvas, ImageData } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const {
  values,
  positionals: [file, out]
} = parseArgs({
  allowPositionals: true,
  options: {
    deliveries: { type:'string' },
    pause: { type:'string', multiple:true },
    start: { type: 'string', default: '0' },
    seconds: { type: 'string', default: '90' },
    pace: { type: 'string', default: '0' },
    lag: { type: 'string', default: '0.25' },
    hz: { type: 'string', default: '6' }
  }
})
const { start, seconds, pace, lag, hz } = Object.fromEntries(
  Object.entries(values).map(([k, s]) => [k, Number(s)])
)
if (
  !file ||
  !out ||
  ![start, seconds, pace, lag, hz].every((n) => Number.isFinite(n) && n >= 0) ||
  seconds <= 0 ||
  seconds > 28800 ||
  lag > 2.4 ||
  ![4, 6, 10].includes(hz)
)
  throw Error('node --expose-gc validation/watch_screen.mjs [--pace 1] [--seconds 90] video.mp4 results.json')
const paused=(values.pause||[]).map(v=>v.split(',').map(Number))
if((values.deliveries && paused.length) || paused.some(([a,b,...extra],i)=>
  extra.length || !(a>=2 && b-a>=.1 && b+4<=seconds) || (i && a<paused[i-1][1]+4)))
  throw Error('Use disjoint --pause start,end ranges with room before the next pause')
let received, traceHash, clears=0, first, startAt=0
let previewFrames=0,unsealed
const resumeTimes=[]
if(values.deliveries) {
  const json=name=>JSON.parse(readFileSync(resolve(values.deliveries,name),'utf8'))
  const {fps,start:from,end}=json('inputs.json')
  const run=json('run.json')
  const raw=readFileSync(resolve(values.deliveries,'delivery.ndjson'))
  traceHash=createHash('sha256').update(raw).digest('hex')
  received=raw.toString('utf8').trim().split('\n').map(s=>JSON.parse(s))
  if(!run.stableFrames || !run.complete || fps!==hz || start!==from || seconds>end-from+.0001 ||
      received.length!==run.deliveries || received.at(-1).size!==run.frames ||
      received.some(({size,wall,at},i)=>!Number.isInteger(size) || size<1 ||
        !Number.isFinite(wall)||!Number.isFinite(at)||at>wall+.0001||Math.abs((size-1)/hz-at)>.0001 ||
        (i && (size<received[i-1].size || wall<received[i-1].wall))))throw Error('inconsistent delivery history')
  startAt=received[0].wall
}
const width = 854,
  height = 480,
  rate = 30,
  left = received?0:24,
  top = received?0:12,
  w = width - 2 * left,
  h = height - 2 * top
const video = createCanvas(width, height),
  screen = createCanvas(1, 1)
Object.assign(video, {
  videoWidth: width,
  videoHeight: height,
  readyState: 3,
  ownerDocument: { createElement: () => createCanvas(1, 1) }
})
const ctx = video.getContext('2d')
const film = new ScreenFilm(
  { video, track: { muted: false }, alive: true, rect: [left / width, top / height, w / width, h / height] },
  screen
)
const pixels = [
  [5, 5],
  [w - 10, 9],
  [w >> 1, h >> 1],
  [5, h - 5],
  [w - 9, h - 4]
]
const frames = new Map()
const ms = [],
  ages = [],
  intervals = [],
  memory = [],
  between = [],
  real = []
let shownAt,
  realAt,
  pauseCount = 0,
  head = 0,
  poll = 0,
  floor = 0,
  n = 0,
  shown = 0,
  old = -1,
  wrong = 0,
  future = 0,
  stalls = 0,
  regions = 0
const now = () => performance.now()
function quantiles(a) {
  if (!a.length) return []
  a.sort((a, b) => a - b)
  return [0.5, 0.95, 0.99, 1].map((q) => +a[Math.floor(q * (a.length - 1))].toFixed(3))
}
function sampleMemory(t) {
  global.gc?.()
  const { rss, heapUsed } = process.memoryUsage()
  const info = {
    t,
    frames: film.frames.length,
    rssMB: Math.round(rss / 1048576),
    heapMB: Math.round(heapUsed / 1048576)
  }
  memory.push(info)
  console.log('capture', t, 'frames', n, 'shown', shown, 'errors', future + wrong, 'rss', info.rssMB)
}

function verifyPixels(time) {
  const refs = frames.get(time)
  const output = screen.getContext('2d')
  if (!refs || screen.width !== w || screen.height !== h) throw Error('missing or resized observation')
  for (const [index, [x, y]] of pixels.entries()) {
    const p = output.getImageData(x, y, 1, 1).data
    if (Buffer.from(p).readUInt32LE(0) !== refs[index]) wrong++
    regions++
  }
}

function inspect(t, data) {
  const raw = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
  ctx.putImageData(new ImageData(raw, width, height), 0, 0)
  frames.set(
    t,
    pixels.map(([x, y]) => data.readUInt32LE(((top + y) * width + left + x) * 4))
  )
  if (frames.size > 128) frames.delete(frames.keys().next().value)
  const pause=paused.find(([a,b])=>t>=a && t<b)
  if(pause) {
    film.source.paused=true
    film.preview(t)
    if(film.frames.length || film.time!=null || !film.previewing)throw Error('buffered pause')
    verifyPixels(t)
    previewFrames++
    n++
    return
  }
  if(film.source.paused) {
    // A pause should never be counted as a delivery stall. The first
    // returned picture must be drawn from a newly analysed sample.
    unsealed=t
    old=-1
    floor=poll=t
    realAt=shownAt=undefined
    film.source.paused=false
  }
  if(received && t<startAt) { n++; return }
  if(received) {
    while(received[poll]?.wall<=t){
      head=received[poll++].at
      if(film.time==null && (!film.frames.length || head-floor>1.1))floor=head
    }
  } else if (t >= poll) {
    head = Math.max(head, Math.floor((t - lag) * hz) / hz)
    if (film.time == null && (!film.frames.length || head - floor > 1.1)) floor = head
    poll += 0.32
  }
  const begin = now()
  const moving=film.time!=null
  const time = film.step(t, head, floor)
  if(moving && film.time==null)clears++
  ms.push(now() - begin)
  if (time != null) {
    first??=t
    if (!(time <= head && time > old && time >= floor)) future++
    if(paused.some(([a,b])=>time>=a && time<b))throw Error('replayed a discarded frame')
    if(unsealed!=null){resumeTimes.push(+((t-unsealed).toFixed(4)));unsealed=null}
    verifyPixels(time)
    if (old >= 0) {
      intervals.push(time - old)
      if (time - old > 0.15) stalls++
    }
    const wall = now()
    if (shownAt != null) {
      between.push(t - shownAt)
      if (t - shownAt > 0.15) pauseCount++
      if (pace > 0) real.push(((wall - realAt) * pace) / 1000)
    }
    realAt = wall
    shownAt = t
    ages.push(t - time)
    floor = old = time
    shown++
  }
  n++
}
const path = isAbsolute(file) ? file : resolve(file)
const child = spawn(
  'ffmpeg',
  [
    '-v',
    'error',
    '-nostdin',
    '-ss',
    String(start),
    '-i',
    path,
    '-an',
    '-sn',
    '-t',
    String(seconds),
    '-vf',
    'fps=30,scale=854:480',
    '-pix_fmt',
    'rgba',
    '-f',
    'rawvideo',
    '-'
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] }
)
const exit = once(child, 'close')
const begin = now()
const picture = Buffer.alloc(width * height * 4)
let written = 0
try {
  for await (const chunk of child.stdout) {
    let from = 0
    while (from < chunk.length) {
      const size = Math.min(chunk.length - from, picture.length - written)
      chunk.copy(picture, written, from, from + size)
      from += size
      written += size
      if (written !== picture.length) continue
      const t = n / rate
      if (pace > 0) {
        const ahead = begin + (1000 * t) / pace - now()
        if (ahead > 0) await delay(ahead)
      }
      if (n % (rate * 60) === 0) sampleMemory(t)
      inspect(t, picture)
      written = 0
    }
  }
  const [code] = await exit
  if (code || written || n < 1) throw Error('incomplete decode')
} finally {
  if (child.exitCode == null) child.kill()
  film.stop()
}
sampleMemory(n / rate)
const summary = {
  fileFrames: n,
  inputFps: rate,
  start,
  seconds,
  pace,
  lag:received?null:lag,
  first, startAt, clears, traceHash, hz,
  displayed: shown,
  ...(paused.length?{paused,previewFrames,resumeTimes}:{}),
  points: regions,
  wrongPixels: wrong,
  future,
  stalls,
  pauseCount,
  wallSeconds: quantiles(real),
  inputSeconds: quantiles(between),
  stepMs: quantiles(ms),
  gapSeconds: quantiles(intervals),
  ageSeconds: quantiles(ages),
  bounded:
    film.frames.length === 0 &&
    (screen.width === 0 || screen.getContext('2d').getImageData(5, 5, 1, 1).data[3] === 0),
  memory,
  elapsed: (now() - begin) / 1000,
  code: createHash('sha256')
    .update(readFileSync(new URL('screen.mjs', foot)))
    .digest('hex')
}
writeFileSync(out, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ ...summary, memory: memory.length }))
if (wrong || future || !shown || shown < (n-previewFrames) * 0.35 ||
    !summary.bounded || resumeTimes.length!==paused.length) process.exitCode = 1
