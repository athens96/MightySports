// Pose coordinates are in the original frame, even after field calibration.
// Use the measured camera scale to compare knees and hips during a zoom.
// We need travel toward the same bag before an extended leg is meaningful.
function posture(p) {
  const { joints: j, diamond: d, foot } = p
  if (p.outline || !j || foot == null || !(d?.length >= 13)) return
  const h = (0.2 * d[6] * d[11]) / 1000
  const pair = (k) => (j[k] < 0 ? j[k + 2] : j[k + 2] < 0 ? j[k] : (j[k] + j[k + 2]) / 2)
  const hip = pair(13),
    shoulder = pair(1)
  if (hip < 0 || shoulder < 0 || h < 16) return
  const gap = (p.x - d[9]) / h,
    clearance = (foot - hip) / h,
    torso = (hip - shoulder) / h
  const back = (pair(0) - pair(12)) / h
  const low = clearance > 0.08 && clearance < 0.42 && torso > 0.17 && torso < 0.55 && back > -0.08
  let knees = 0,
    footForward = false
  for (const k of [12, 14]) {
    if (j[k] < 0 || j[k + 4] < 0) continue
    const away = (j[k] - j[k + 4]) / h,
      down = (j[k + 5] - j[k + 1]) / h
    if (away > 0.145 && away < 0.55 && down > -0.1 && down < 0.23) {
      knees++
      if (j[k + 8] > 0 && (j[k] - j[k + 8]) / h > 0.205) footForward = true
    }
  }
  return {
    ms: p.ms,
    bag: d.length === 14 ? 3 : 2,
    gap,
    low,
    clearance,
    extended: low && knees > 0,
    strong: low && (knees === 2 || footForward),
    visible: !d[12]
  }
}

// Return display-only blend amounts. No new athlete, footfall, steal or
// safe/out decision is introduced and missing samples never extend a pose.
export function feetSlide(points) {
  const poses = new Map()
  let previous,
    approach = [],
    bent = [],
    start = null,
    last
  for (const p of points) {
    const q = posture(p)
    if (!q) continue
    if (previous && (q.bag !== previous.bag || q.ms - previous.ms > 185 || q.ms <= previous.ms)) {
      approach = []
      bent = []
      start = null
    }
    previous = q
    approach = approach.filter((r) => q.ms - r.ms <= 965)
    if (q.visible) approach.push(q)
    if (start == null) {
      bent = bent.filter((r) => q.ms - r.ms <= 222)
      if (q.extended && q.gap >= 0.18 && q.gap <= 2.4) bent.push(q)
      if (
        bent.length < 2 ||
        !bent.some((r) => r.strong) ||
        !bent.some((r) => r.visible) ||
        approach.length < 5
      )
        continue
      const from = approach[0]
      if (q.ms - from.ms < 155 || from.gap < 2.4 || from.gap - q.gap < 0.93) continue
      start = bent[0].ms
      last = q.ms
      for (const r of bent) poses.set(r.ms, 0.36)
    }
    if (q.extended) last = q.ms
    if (q.ms - last > 180 || q.clearance > 0.49 || q.gap < -0.34 || q.gap > 2.65) {
      start = null
      approach = []
      bent = []
      continue
    }
    const down = Math.min(1, 0.36 + (q.ms - start) / 240)
    const up = q.low ? 1 : Math.max(0, 1 - (q.ms - last) / 170)
    poses.set(q.ms, down * up)
  }
  return poses
}
