import { base, fieldPoint, firstExit } from './park-scene.mjs'

// The first steps can be obscured. A continuous short crossing can locate
// the shot for a gesture but cannot by itself establish a route or a touch.
export function firstArea(event) {
  if (event.kind !== 'run') return false
  if (event.signals.includes('firstLane')) return true
  if (!event.signals.some((s) => s === 'legs' || s === 'legDrive')) return false
  if (firstExit(event.player) != null) return true
  let samples = []
  for (const p of event.player) {
    if (p.diamond?.length !== 7 || !p.joints || p.foot == null) {
      samples = []
      continue
    }
    const { x, z } = fieldPoint(p)
    const along = (x + z - 2 * base) / Math.SQRT2
    const side = (x - z) / Math.SQRT2
    if (Math.abs(side) > 0.7 || Math.abs(along) > 3.5) {
      samples = []
      continue
    }
    const prev = samples.at(-1)
    if (prev && (p.ms - prev.ms > 200 || along - prev.along > 2.2 || along - prev.along < -0.45)) samples = []
    samples.push({ ms: p.ms, along })
    while (p.ms - samples[0].ms > 900) samples.shift()
    if (samples.length < 6 || p.ms - samples[0].ms < 420 || along < 1.5) continue
    const gain = along - samples[0].along
    if (
      samples[1].along < -0.3 &&
      samples[0].along < -0.3 &&
      gain >= 2.3 &&
      gain < (p.ms - samples[0].ms) * 0.012 &&
      samples.at(-3).along > 0.25
    )
      return true
  }
  return false
}

// A signal describes a motion, never the ruling on the play. Keep the
// projected pose and two brightness samples per frame so a saved clip can
// be checked by the same test as a live observation.
function pose(p) {
  const j = p.joints
  const h = 2 * (p.foot - p.y)
  if (!j || !(h >= 66 && h <= 305) || j.slice(0, 12).some((n) => n < 0)) return
  // The network can swap the two sides behind a net. Work in image
  // order, but require a front-facing anchor earlier on this same track.
  const front = j[0] - j[2] > 0.08 * h
  const [lx, ly, rx, ry, le, , re, ey, left, top, right, y] = j[0] >= j[2] ? j : j.map((_, i) => j[i ^ 2])
  if (Math.abs(ly - ry) > 0.11 * h || lx - rx < 0.03 * h) return
  return {
    ms: p.ms,
    front,
    span: (left - right) / h,
    wrist: (y - ry) / h,
    other: (top - ly) / h,
    elbow: (ey - ry) / h,
    out: (rx - re) / h,
    wide: le > lx && re < rx && left > le && right < re,
    bent: right < rx + h * 0.07 && right > rx - h * 0.18 && left > rx + h * 0.07
  }
}

const dark = ([shirt, pants]) => shirt <= 54 && pants <= 64
const open = (p) => p.wide && p.span >= 0.48 && Math.abs(p.other) < 0.15 && Math.abs(p.wrist) < 0.15
const up = (p) => p.bent && p.other - p.wrist >= 0.045 && p.wrist < 0.13 && p.elbow < 0.125 && p.out > 0.035

export function baseSignal(path, tones) {
  if (
    path.length < 4 ||
    path.length > 24 ||
    !Array.isArray(tones) ||
    tones.length !== path.length ||
    tones.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        pair.some((t) => !Number.isInteger(t) || t < 0 || t > 255)
    ) ||
    tones.filter(dark).length < Math.max(3, path.length * 0.49) ||
    path.at(-1).ms - path[0].ms > 1000 ||
    path.some((p, i) => !Number.isInteger(p.foot) || p.foot <= p.y || (i && p.ms - path[i - 1].ms > 235))
  )
    return
  const series = path
    .map(pose)
    .map((p, i) => p && { ...p, dark: dark(tones[i]) })
    .filter(Boolean)
  if (series.length < 4) return
  for (const p of series) {
    if (!p.dark) continue
    const before = series.filter((q) => q.ms <= p.ms - 65 && q.ms >= p.ms - 700)
    const beside = series.filter((q) => q.ms !== p.ms && Math.abs(q.ms - p.ms) <= 170)
    if (!before.some((q) => q.dark && q.front)) continue
    if (
      open(p) &&
      p.span >= 0.54 &&
      before.some((q) => q.span < 0.26) &&
      beside.some((q) => q.dark && open(q)) &&
      series.at(-1).ms >= p.ms + 65
    )
      return { ms: p.ms, signal: 'spreadCall' }
    if (
      up(p) &&
      p.other >= 0.12 &&
      p.wrist <= 0.102 &&
      p.out > 0.073 &&
      p.elbow <= 0.11 &&
      before.some((q) => q.wrist >= p.wrist + 0.055 && q.wrist >= 0.13 && q.elbow >= 0.1) &&
      beside.some((q) => q.dark && up(q)) &&
      series.some(
        (q) =>
          q.ms >= p.ms + 75 &&
          (q.wrist >= p.wrist + 0.06 ||
            (q.ms >= p.ms + 185 && q.wrist <= 0.12 && q.out > 0.07 && q.other - q.wrist > 0.045))
      )
    )
      return { ms: p.ms, signal: 'raisedCall' }
  }
}
