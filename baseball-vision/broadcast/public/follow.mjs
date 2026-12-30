import { boxCrossing, crossedBox } from './box-path.mjs'
import { matchZoneMark } from './zone-marks.mjs'

// Keep a small sampling window, never the images. Distinguish a camera
// holding on the plate from an actual switch to fielding after the pitch.
// This evidence has its own clock. It cannot postpone the first pitch alert.
const horizon = 3250
const begin = 650
const span = horizon - begin
const gap = 275

// Locate a stable foot and the hip center in real pose samples. Boxes
// repeated for display between model passes do not count as observations.
export function batterFoot(frame) {
  if (!frame.poseSample || frame.view !== 'plate') return
  const actor = frame.people?.find((p) => p.role === 'batter')
  if (!actor?.id || !actor.joints) return
  const ankles = [actor.joints[15], actor.joints[16]].filter((q) => q?.c >= 0.25)
  const hips = [actor.joints[11], actor.joints[12]].filter((q) => q?.c >= 0.25)
  if (!ankles.length || !hips.length) return
  const avg = (k) => Math.round(hips.reduce((s, p) => s + p[k], 0) / hips.length)
  return { id: actor.id, x: avg('x'), y: avg('y'), ankles }
}

function stableBox(points, p, cut) {
  if (
    !Array.isArray(points) ||
    points.length < 5 ||
    points.length > 19 ||
    !cut ||
    cut - p.ms < 1140 ||
    cut - p.ms > 2010
  )
    return false
  const first = points[0],
    last = points.at(-1)
  if (!points.every((q) => Array.isArray(q) && q.length === 5 && q.every(Number.isSafeInteger))) return false
  const [at, ax, ay, hx, hy] = first,
    leg = ay - hy
  if (
    at < p.ms - 180 ||
    at > p.ms + 230 ||
    leg < 24 ||
    leg > 155 ||
    last[0] < p.ms + 1020 ||
    last[0] >= cut ||
    cut - last[0] > 185
  )
    return false
  if (points.filter((q) => q[0] >= p.ms + 600).length < 4) return false
  return points.every(([ms, x, y, u, v], i) => {
    if (x < 0 || y < 0 || u < 0 || v < 0 || x >= 960 || y >= 540 || u >= 960 || v >= 540) return false
    if (i && (ms - points[i - 1][0] < 56 || ms - points[i - 1][0] > 230)) return false
    return (
      Math.abs(x - ax) < 0.53 * leg &&
      Math.abs(y - ay) < 0.34 * leg &&
      Math.abs(u - hx) < 0.69 * leg &&
      Math.abs(v - hy) < 0.48 * leg &&
      y - v > 0.48 * leg &&
      y - v < leg * 1.46
    )
  })
}

export function boxHold(frames, p, cut) {
  if (!cut || cut - p.ms < 1140 || cut - p.ms > 2010) return
  const marked = frames.filter((f) => f.ms >= p.ms - 180 && f.ms < cut && f.foot)
  const actor = marked.find((f) => f.ms >= p.ms)
  if (!actor || actor.ms - p.ms > 230) return
  const points = []
  for (const f of marked) {
    if (f.start !== actor.start) continue
    const { id, x, y, ankles } = f.foot
    if (id !== actor.foot.id) return
    if (points.length && f.ms - points.at(-1)[0] < 56) continue
    const target = points[0]?.[1] ?? actor.foot.x
    const q = ankles.reduce((a, b) => (Math.abs(a.x - target) < Math.abs(b.x - target) ? a : b))
    points.push([f.ms, Math.round(q.x), Math.round(q.y), x, y])
  }
  return stableBox(points, p, cut) ? points : undefined
}

export class FollowWindow {
  constructor(readName) {
    this.readName = readName
  }
  frames = []
  pending = new Map()
  reset() {
    this.frames.length = 0
    this.pending.clear()
  }
  observe(vision, frame) {
    const { ms, view, camera, events } = frame
    if (!camera || view === 'blocked') {
      this.reset()
      return false
    }
    const previous = this.frames.at(-1)
    if (previous && (ms <= previous.ms || ms - previous.ms > gap)) this.reset()
    this.frames.push({
      ms,
      view,
      start: camera.start,
      zoneMark: frame.zoneMark,
      foot: batterFoot(frame),
      shirt: frame.shirt
    })
    while (this.frames[0].ms < ms - horizon - 2 * gap) this.frames.shift()
    let changed = false
    if (frame.banner) {
      vision.banners ??= []
      const { outlines, ...text } = frame.banner
      if (outlines && text.code === 'BB') {
        const batter = this.readName?.(outlines)
        if (batter) text.batter = batter
      }
      vision.banners.push(text)
      changed = true
    }
    if (frame.zoneMark)
      for (const { event } of this.pending.values())
        if (matchZoneMark(vision, this.frames, event)) changed = true
    for (const e of events) {
      if (e.kind !== 'pitch' && e.kind !== 'repeat') continue
      if (
        (vision.zoneMarks?.length || this.frames.some((f) => f.zoneMark)) &&
        matchZoneMark(vision, this.frames, e)
      )
        changed = true
      // Edited highlights can start another play before the first window closes.
      for (const [id, p] of this.pending) if (id !== e.id && e.ms > p.ms) this.pending.delete(id)
      if (e.kind === 'repeat' || e.view !== 'plate') continue
      const old = vision.follow?.findIndex((p) => p.pitchId === e.id)
      if (old >= 0) {
        if (vision.follow[old].ms === e.ms) continue
        vision.follow.splice(old, 1)
        changed = true
      }
      this.pending.set(e.id, { pitchId: e.id, ms: e.ms, event: e })
    }
    for (const [id, { pitchId, ms: time, event }] of this.pending) {
      const p = { pitchId, ms: time }
      if (ms < p.ms + horizon) continue
      this.pending.delete(id)
      const result = summarize(this.frames, p, event)
      if (!result) continue
      if (!vision.follow) vision.follow = []
      vision.follow.push(result)
      changed = true
    }
    return changed
  }
}
function summarize(frames, p, event) {
  const start = p.ms,
    end = start + horizon
  const first = frames.findIndex((f) => f.ms >= start)
  if (first < 0 || frames[first].ms !== start || frames.at(-1).ms > end + gap) return
  const initial = frames[first].start
  let cut = null,
    plateMs = 0,
    fieldMs = 0,
    samples = 0
  for (let i = first; i < frames.length - 1; i++) {
    const a = frames[i],
      b = frames[i + 1]
    if (a.start !== initial && cut == null) cut = a.ms
    const dt = Math.min(b.ms, end) - Math.max(a.ms, start + begin)
    if (dt <= 0) continue
    samples++
    if (cut === null && a.view === 'plate') plateMs += dt
    if (cut !== null && (a.view === 'field' || a.view === 'running')) fieldMs += dt
  }
  if (samples < 6) return
  const box = fieldMs >= 320 ? boxHold(frames, p, cut) : null
  const cross = cut === null && plateMs >= 740 ? boxCrossing(frames, { ...p, event }) : undefined
  return {
    ...p,
    known: frames.at(-1).ms,
    cut,
    plateMs,
    fieldMs,
    samples,
    ...(box ? { box } : {}),
    ...(cross ? { cross } : {})
  }
}

export function validateFollow(vision) {
  if (vision.follow == null) return true
  if (!Array.isArray(vision.follow) || vision.follow.length > vision.events.length) return false
  const byId = new Map(vision.events.map((e) => [e.id, e]))
  let previous = -1
  for (const f of vision.follow) {
    const pitch = byId.get(f?.pitchId)
    if (
      !pitch ||
      pitch.kind !== 'pitch' ||
      pitch.view !== 'plate' ||
      f.ms !== pitch.ms ||
      ![f.known, f.plateMs, f.fieldMs, f.samples].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      f.known < previous ||
      f.known < f.ms + horizon ||
      f.known > f.ms + horizon + gap ||
      (f.cross !== undefined &&
        (f.cut !== null || f.plateMs < 740 || !crossedBox(f.cross, pitch, f.known))) ||
      (f.box !== undefined && (!stableBox(f.box, pitch, f.cut) || f.fieldMs < 320)) ||
      f.samples < 6 ||
      f.samples > span + 1 ||
      f.plateMs + f.fieldMs > span ||
      (f.cut == null
        ? f.fieldMs !== 0
        : !Number.isSafeInteger(f.cut) ||
          f.cut <= f.ms ||
          f.cut >= f.ms + horizon ||
          f.plateMs > Math.max(0, f.cut - f.ms - begin) ||
          f.fieldMs > Math.min(span, f.ms + horizon - f.cut))
    )
      return false
    previous = f.known
    byId.delete(f.pitchId)
  }
  return true
}

export function nextView(f) {
  if (!f) return
  if ((f.cut == null || f.cut - f.ms >= 2050) && f.fieldMs === 0 && f.plateMs >= 740) return 'plate'
  if (f.cut != null && f.cut - f.ms >= 260 && f.fieldMs >= 320) return 'field'
}
export function viewText(f) {
  if (nextView(f) === 'plate' && f.cross)
    return '타석 화면 유지 · 타자 상의가 홈을 가로지르는 이동 추정 ' + f.cross.length + '점'
  if (nextView(f) === 'plate') return '투구 후 2초간 타석 화면 유지'
  if (f.cut != null)
    return (
      '투구 ' +
      ((f.cut - f.ms) / 1000).toFixed(2) +
      '초 뒤 ' +
      (nextView(f) === 'field' ? '수비 화면으로 전환' : '화면 전환') +
      (f.box ? ' · 전환 직전까지 타석에 남은 자세 ' + f.box.length + '점' : '')
    )
  return '투구 후 약 3초간 같은 화면'
}
