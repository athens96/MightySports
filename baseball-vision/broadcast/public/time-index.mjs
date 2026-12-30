// The live UI, saved report and replay all use source times, never wall time.
// For browser latency keep a short, separate monotonic clock by input frame.
// Only elapsed durations are stored on the events. A missing frame, pause or
// discontinuity cannot be reconstructed from a playback speed.
export class InputTimes {
  frames = new Map()
  reset() {
    this.frames.clear()
  }
  add(ms, wall = performance.now()) {
    this.frames.set(ms, wall)
    while (this.frames.size > 1024 || this.frames.keys().next().value < ms - 15000)
      this.frames.delete(this.frames.keys().next().value)
  }
  elapsed(ms, wall = performance.now()) {
    const start = this.frames.get(ms)
    return start != null && wall >= start ? Math.round(wall - start) : undefined
  }
}

export function upper(list, key, ms) {
  let a = 0,
    b = list.length
  while (a < b) {
    const i = (a + b) >>> 1
    if (list[i][key] <= ms) a = i + 1
    else b = i
  }
  return a
}
export const latest = (list, key, ms) => list[upper(list, key, ms) - 1]
export function range(list, key, start, until) {
  return list.slice(upper(list, key, start), upper(list, key, until - 1))
}

export const hardStops = new Set([
  'manual',
  'advert',
  'channelBreak',
  'panel',
  'intermission',
  'black',
  'frozen',
  'gap',
  'review'
])
const readable = new Set(['active', 'pending'])

export function indexReport(d) {
  const captions = new Map()
  for (const g of d.graphics ?? []) {
    if (!captions.has(g.field)) captions.set(g.field, [])
    captions.get(g.field).push(g)
  }
  const breaks = d.spans.filter((s) => !readable.has(s.kind) && s.kind !== 'visual')
  const stops = breaks.filter((s) => hardStops.has(s.kind))
  function spanAt(ms) {
    const span = latest(d.spans, 'start', ms)
    return span && ms <= span.end ? span : null
  }
  function at(ms) {
    const span = spanAt(ms)
    if (span?.kind !== 'active') return {}
    const e = d.events[span.event]
    if (!e || e.confirmed > ms) return {}
    const result = { score: [e.away, e.home], inning: e.inning }
    const lamps = d.counts[span.countIndex]
    if (lamps && lamps.event === span.event && lamps.confirmed <= ms) result.counts = lamps.values
    for (const [key, items] of captions) {
      const g = latest(items, 'confirmed', ms)
      if (g && ms < g.end) result[key] = g.value
    }
    return result
  }
  function blocked(event) {
    const stop = latest(stops, 'start', event.endMs)
    if (!stop || (stop.end <= event.startMs && stop.start < event.startMs)) return false
    // A black/frozen board sample lasts until the next 4 Hz read. The faster
    // frame guard may already have seen a new shot. Only the lead-in pose
    // may overlap its tail, never a ball, a release or a pre-break track.
    const resumed =
      ['black', 'frozen', 'intermission'].includes(stop.kind) &&
      event.kind === 'pitch' &&
      event.view === 'plate' &&
      event.startMs > stop.start &&
      stop.end - event.startMs <= 250 &&
      event.player?.[0]?.ms === event.startMs &&
      event.player.at(-1).ms >= stop.end &&
      event.ms >= stop.end &&
      event.ball?.length >= 3 &&
      event.ball[0].ms >= stop.end
    return !resumed
  }
  return { at, spanAt, breaks, stops, blocked }
}
