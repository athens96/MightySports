/** Long-session component test. No browser, media decoder or local server.
 * Use --pace 1 to follow wall time, --pace 0 for an unpaced check.
 * Incremental soccer and court modes append evidence frame by frame.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { JSDOM, VirtualConsole } from 'jsdom'
import { bb, foot } from '../tools/sources.mjs'
import { sessionAt } from './watch_timeline.mjs'
import { createWatch } from '../web/watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtWatch, courtMotion } from '../web/court-watch.mjs'

const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const { empty } = await import(new URL('match.mjs', foot))
const { soccerReader, soccerMotion } = await import(new URL('commentary.mjs', foot))
const { diamondWatch } = await import(new URL('diamond-watch.mjs', bb))
const { parseArchive } = await import(new URL('analysis.mjs', bb))
const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    pace: { type: 'string', default: '1' },
    limit: { type: 'string', default: 'Infinity' },
    incremental: { type: 'boolean' },
    part: { type: 'string', default: '0' }
  }
})
const [input, output] = positionals
const pace = Number(opts.pace),
  limit = Number(opts.limit)
if (!input || !output || !Number.isFinite(pace) || pace < 0 || !(limit > 0))
  throw Error(
    'node --expose-gc validation/watch_duration.mjs [--pace 1] [--incremental] input.json[.gz] output.json'
  )

function adapter(raw) {
  const data = Array.isArray(raw) ? raw[Number(opts.part)] : raw
  if (data?.settings && data?.frames) {
    const follow = opts.incremental
    const known = (e) => e.known ?? e.t
    const events = (data.events || []).slice().sort((a, b) => known(a) - known(b))
    let n = 0
    const stream = follow ? { ...data, events: [], frames: [] } : data
    const ed = follow ? empty() : data.edits || empty()
    const reader = soccerReader()
    return {
      sport: 'soccer',
      frames: data.frames,
      append(f) {
        if (!follow) return
        stream.frames.push(f)
        while (n < events.length && known(events[n]) <= f.t) stream.events.push(events[n++])
      },
      read: (t, s) => reader(stream, ed, t, s),
      motion: (c) => soccerMotion(stream, ed, c)
    }
  }
  if (['basketball', 'tennis'].includes(data.sport)) {
    const follow=opts.incremental
    const history = new CourtHistory(follow?{...data,frames:[],duration:0}:data)
    return {
      sport: data.sport,
      frames: follow?data.frames:history.frames,
      append(f) {
        if(!follow)return
        // ACB trajectory records contain inferred contact without the video model's margin.
        // They feed the event engine directly, as in watch_hoops. Vision records use push.
        if(data.sport==='tennis')history.push(f)
        else{
          history.record.frames.push(f)
          history.record.duration=f.t
          history.add(f)
        }
      },
      read: (t, s) => courtWatch(history, t, s),
      motion: (c) => courtMotion(history, c)
    }
  }
  if (opts.incremental) throw Error('incremental mode requires a soccer, basketball or tennis tracking record')
  const archive = parseArchive(JSON.stringify(data))
  if (!Number.isFinite(archive.sourceMs)) throw Error('missing video duration')
  const read = diamondWatch({ ...archive, actions: archive.analysis?.vision?.events || [] })
  const frames = Array.from({ length: Math.floor(archive.sourceMs / 100) + 1 }, (_, i) => ({ t: i / 10 }))
  return { sport: 'baseball', frames, read, motion: read.motion }
}

function load() {
  const file = readFileSync(input)
  const doc = JSON.parse(input.endsWith('.gz') ? gunzipSync(file) : file)
  return { ...adapter(doc), digest: createHash('sha256').update(file).digest('hex') }
}
const run = load()
if (!run.frames.length) throw Error('no observations')
const stats = {
  sport: run.sport,
  sha256: run.digest,
  pace,
  incremental: !!opts.incremental,
  inputs: 0,
  analyses: 0,
  errors: 0,
  samples: [],
  memory: [],
  interactions: {},
  mapDraws: 0,
  sentences: 0,
  duels: 0,
  slow: 0,
  lagged: 0,
  peakNodes: 0
}
const first = run.frames[0].t
writeFileSync(output, JSON.stringify(stats), { flag: 'wx' })
const fail = (t, reason) => {
  if (stats.samples.length < 8) stats.samples.push({ t, reason })
  stats.errors++
}
const record = (k) => (stats.interactions[k] = (stats.interactions[k] || 0) + 1)
let now = first,
  cinema = false
const messages = new VirtualConsole()
messages.on('jsdomError', (e) => fail(now, e.message))
const dom = new JSDOM('<header></header><main><section><div></div></section><article></article></main>', {
  pretendToBeVisual: true,
  virtualConsole: messages
})
const win = dom.window,
  doc = win.document
const canvases = new WeakMap()
win.HTMLCanvasElement.prototype.getContext = function () {
  if (!canvases.has(this)) canvases.set(this, createCanvas(this.width, this.height).getContext('2d'))
  stats.mapDraws++
  return canvases.get(this)
}
const $ = (id) => doc.getElementById('watch' + id)
const stage = doc.querySelector('section div')
const player = stage.parentElement,
  neighbor = doc.querySelector('article')
const watch = createWatch({
  doc,
  stage,
  player,
  sport: run.sport,
  motion: (c) => {
    const movie = run.motion(c) || []
    if (movie.some((v) => v.t > now + 0.0001)) fail(now, 'future clip')
    return movie
  }
})
stage.getBoundingClientRect = $('Broadcast').getBoundingClientRect = () => ({
  top: 0,
  left: 0,
  width: 1440,
  height: 810,
  right: 1440,
  bottom: 810
})
function read(t, s) {
  const c = run.read(t, s)
  stats.analyses++
  if (
    c.at > t + 0.00001 ||
    c.start > t + 0.00001 ||
    c.t > t + 0.00001 ||
    c.board?.time > t + 0.00001 ||
    c.start < 0 ||
    (c.wait && !c.soft && (c.board || c.duel))
  )
    fail(t, 'evidence')
  return c
}
function sample(t) {
  global.gc?.()
  const m = process.memoryUsage()
  stats.memory.push({
    t,
    heapMB: Math.round(m.heapUsed / 1048576),
    rssMB: Math.round(m.rss / 1048576),
    nodes: doc.querySelectorAll('*').length
  })
}
function choose(id, value) {
  const element = $(id)
  if (!Array.from(element.options).some((o) => o.value === value)) return
  element.value = value
  element.dispatchEvent(new win.Event('change'))
  record(id)
}
const click = (id) => {
  $(id).click()
  record(id)
}
function percentile(values) {
  if (!values.length) return []
  values.sort((a, b) => a - b)
  return [0.5, 0.95, 0.99, 1].map((p) => +values[Math.floor((values.length - 1) * p)].toFixed(3))
}

let previous = -1,
  nextSample = 0,
  priorLine = '',
  nextProof = 4,
  nextLog = 40,
  closeAt = 0,
  lastT = -1
const times = [],
  late = []
const began = performance.now(),
  live = !!opts.incremental
const save = () => {
  stats.elapsed = (performance.now() - began) / 1000
  stats.latest = now
  writeFileSync(output, JSON.stringify(stats))
}
for (const f of run.frames) {
  now = f.t
  const seconds = now - first
  if (seconds > limit) break
  if (now <= lastT) throw Error('input time did not advance')
  lastT = now
  const target = pace ? began + (seconds * 1000) / pace : 0
  if (target > performance.now()) await delay(target - performance.now())
  const start = performance.now()
  if (pace) {
    late.push(start - target)
    if (start - target > 150) stats.lagged++
  }
  run.append?.(f)
  watch.update(now, read, { playing: true, live, seekable: false })
  const whole = Math.floor(seconds + 0.00001)
  if (previous !== whole) {
    previous = whole
    const state = sessionAt(whole)
    const wanted = state.cinema
    if (cinema !== wanted) {
      if (wanted) await watch.enter(false)
      else await watch.leave()
      cinema = wanted
      record(wanted ? 'watch' : 'desk')
    }
    if (whole % 10 === 0) stats.peakNodes = Math.max(stats.peakNodes, doc.querySelectorAll('*').length)
    const prefix = cinema ? '' : 'Desk'
    if ($('Team').selectedIndex !== state.team) choose(prefix+'Team', $('Team').options[state.team]?.value)
    if ($('Level').value !== state.level) choose(prefix+'Level', state.level)
    if (cinema) {
      if ($('Clean').getAttribute('aria-pressed') !== String(state.clean)) click('Clean')
      if ($('MapToggle').getAttribute('aria-pressed') !== String(state.map)) click('MapToggle')
    } else if ($('DeskWhy').getAttribute('aria-expanded') !== String(state.explain)
      && !$('DeskScene').hidden && !$('DeskWhy').hidden) click('DeskWhy')
    if ($('Level').value!==state.level || cinema && $('Clean').getAttribute('aria-pressed')!==String(state.clean))
      fail(now,'scenario')
  }
  if (cinema && !$('Facts').hidden && now >= closeAt) click('ProofClose')
  if (
    cinema &&
    $('Facts').hidden &&
    $('Log').hidden &&
    !$('Speech').hidden &&
    !$('Why').hidden &&
    seconds >= nextProof
  ) {
    click('Why')
    if (!$('Motion').hidden) click('MotionPlay')
    closeAt = now + 3.5
    nextProof = seconds + 60
  }
  if (cinema && $('Facts').hidden && !$('History').hidden && seconds >= nextLog) {
    click('History')
    const item = $('Log').querySelector('button')
    if (item) {
      item.click()
      record('archive')
      closeAt = now + 4
    }
    if (!$('Log').hidden) click('History')
    nextLog = seconds + 90
  }
  const text = $('Comment').textContent
  if (text && text !== priorLine) {
    stats.sentences++
    if (!$('Duel').hidden) stats.duels++
  }
  priorLine = text
  if (
    watch.active !== cinema ||
    $('Broadcast').hidden === cinema ||
    $('Desk').hidden !== cinema ||
    neighbor.hasAttribute('inert') !== cinema ||
    $('Level').value !== $('DeskLevel').value ||
    $('Team').value !== $('DeskTeam').value ||
    $('Team').value !== watch.focus
  )
    fail(now, 'presentation')
  if (/undefined|NaN|Infinity/.test(text + $('Duel').textContent + $('DeskDuel').textContent)) fail(now, 'content')
  if ($('Level').value === 'off' && (!$('Speech').hidden || !$('DeskDuel').hidden)) fail(now, 'silent')
  if ($('Clean').getAttribute('aria-pressed') === 'true' && (!$('Map').hidden || !$('Speech').hidden))
    fail(now, 'bare')
  const elapsed = performance.now() - start
  times.push(elapsed)
  if (elapsed > 16.67) stats.slow++
  stats.inputs++
  if (seconds >= nextSample) {
    nextSample = seconds + 300
    sample(now)
    save()
    console.log(stats.sport, now, stats.inputs, stats.sentences, stats.errors, stats.memory.at(-1).heapMB)
  }
}
await watch.leave()
watch.dispose()
stats.complete = stats.inputs === run.frames.length
stats.restored = !neighbor.hasAttribute('inert') && !doc.documentElement.classList.contains('sv-in-watch')
if (!stats.restored) fail(now, 'restore')
stats.ms = percentile(times)
stats.driftMs = percentile(late)
sample(lastT)
now = lastT
save()
console.log(JSON.stringify({ ...stats, memory: [stats.memory[0], stats.memory.at(-1)] }))
win.close()
if (stats.errors) process.exitCode = 1
