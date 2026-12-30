import { windowPosition, laterWindow } from './plate-window.mjs'

// The ball and the strike outline here are captured on the same picture.
// Retain native pixel centres. The other source (a broadcast inset) uses
// pixel indices inside a 40 × 48 graphic and must never be averaged in.
export function attachPlateWindows(idx, byId) {
  const rows = []
  for (const p of byId.values()) {
    const e = p.actions[0],
      z = e.plateWindow
    if (!z || e.hold || e.review === 'reject' || idx.blocked(e) || !windowPosition(z, e.ball)) continue
    const { x, y, ms } = e.ball.at(-1)
    const r = {
      pitchId: e.id,
      ms: e.ms,
      at: ms,
      known: e.confirmed,
      source: 'track',
      x,
      y,
      left: z.x - z.w / 2,
      top: z.y - z.h / 2,
      width: z.w,
      height: z.h
    }
    p.lastBall = r
    p.facts.push({
      ms: r.known,
      at: r.at,
      text: '화면 속 존과 마지막 공 위치 · ' + zoneDescription(r),
      lastBall: r
    })
    p.facts.sort((a, b) => a.ms - b.ms)
    rows.push(r)
  }
  return rows
}

// Each panel flashes independently of the detector. Match only to a
// measured delivery in this camera shot, never to a preceding replay.
const eligible = (e) => e?.kind === 'pitch' && e.view === 'plate' && e.ball?.length >= 3
function during(m, event) {
  const dt = m.at - event.ms
  if (m.source !== 'plate') return m.source == null && dt >= 200 && dt <= 1120
  if (m.laterWindow !== undefined && (!laterWindow(event, m.laterWindow) || m.laterWindow.at > m.at))
    return false
  const z = event.plateWindow ?? m.laterWindow
  return Boolean(
    z &&
    dt >= 500 &&
    m.confirmed - event.ms <= 2350 &&
    m.confirmed - m.at >= 90 &&
    m.confirmed - m.at <= 420 &&
    ['dot', 'ring'].includes(m.style) &&
    m.dark === undefined &&
    m.width === z.w &&
    m.height === z.h &&
    m.left === z.x - z.w / 2 &&
    m.top === z.y - z.h / 2 &&
    Math.abs(m.x - z.x) <= Math.ceil(2.35 * z.w) &&
    Math.abs(m.y - z.y) <= Math.ceil(1.85 * z.h)
  )
}

export function matchZoneMark(vision, frames, event) {
  const list = vision.zoneMarks
  const old = list?.findIndex((r) => r.pitchId === event.id) ?? -1
  let mark
  if (eligible(event)) {
    const source = frames.find((f) => f.ms === event.ms)
    if (source) {
      for (const f of frames) {
        if (!f.zoneMark || f.start !== source.start || !during(f.zoneMark, event)) continue
        if (mark) {
          mark = null
          break
        }
        mark = f.zoneMark
      }
    }
  }
  if (old >= 0) {
    if (mark && list[old].ms === event.ms && mark.at === list[old].at) return false
    list.splice(old, 1)
  }
  if (mark && !list?.some((r) => r.at === mark.at)) {
    vision.zoneMarks ??= []
    vision.zoneMarks.push({ pitchId: event.id, ms: event.ms, ...mark })
    vision.zoneMarks.sort((a, b) => a.at - b.at)
    return true
  }
  return old >= 0
}

export function validZoneMarks(vision) {
  const list = vision.zoneMarks
  if (list == null) return true
  if (!Array.isArray(list) || list.length > vision.events.length) return false
  const ids = new Map(vision.events.map((e) => [e.id, e]))
  let last = -1
  for (const m of list) {
    const e = ids.get(m?.pitchId)
    if (
      !eligible(e) ||
      e.ms !== m.ms ||
      m.last !== undefined ||
      !during(m, e) ||
      ![m.at, m.confirmed, m.x, m.y].every(Number.isSafeInteger) ||
      m.at <= last ||
      m.confirmed <= m.at
    )
      return false
    if (
      m.source !== 'plate' &&
      (![m.left, m.top].every(Number.isSafeInteger) ||
        typeof m.dark !== 'boolean' ||
        m.confirmed - m.at > 110 ||
        m.left < 802 ||
        m.left > 846 ||
        m.top < 353 ||
        m.top > 391 ||
        m.width !== 40 ||
        m.height !== 48 ||
        m.x < m.left - 35 ||
        m.x > m.left + 75 ||
        m.y < m.top - 35 ||
        m.y > m.top + 79)
    )
      return false
    last = m.at
    ids.delete(e.id)
  }
  return true
}

export function zoneDescription({ x, y, left, top, width, height, source }) {
  const offset = source === 'track' || source === 'plate' ? 0 : 0.5
  const u = (x - left + offset) / width,
    v = (y - top + offset) / height
  const horizontal =
    u < 0 ? '왼쪽 밖' : u < 1 / 3 ? '왼쪽' : u < 2 / 3 ? '가운데' : u < 1 ? '오른쪽' : '오른쪽 밖'
  const vertical =
    v < 0 ? '위쪽 밖' : v < 1 / 3 ? '높은 쪽' : v < 2 / 3 ? '중간 높이' : v < 1 ? '낮은 쪽' : '아래쪽 밖'
  return horizontal + ' · ' + vertical
}

export function attachZoneMarks(d, idx, byId, anchors) {
  const rows = []
  for (const r of d.analysis?.vision?.zoneMarks ?? []) {
    const p = byId.get(r.pitchId)
    if (!p || p.actions[0].hold || p.actions[0].review === 'reject' || p.ms !== r.ms) continue
    const known = Math.max(p.actions[0].confirmed, r.confirmed)
    if (
      idx.stops.some((s) => s.start <= known && s.end > r.ms) ||
      anchors.some((a) => a.ms > r.ms && a.ms <= known)
    )
      continue
    const row = { ...r, known }
    if (r.source === 'plate' && p.lastBall && p.lastBall.known <= known) {
      const { x, y, at } = p.lastBall
      row.last = { x, y, at }
    }
    p.zoneMark = row
    p.facts.push({ ms: known, at: r.at, text: '중계 투구 위치 · ' + zoneDescription(r), zoneMark: row })
    p.facts.sort((a, b) => a.ms - b.ms)
    rows.push(row)
  }
  return rows
}
