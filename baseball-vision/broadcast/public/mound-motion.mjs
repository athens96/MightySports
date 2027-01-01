// Capture and loading both check the same geometry and ordered pose evidence.
// A handedness swap by the pose model must not reverse the observed stride.
export function moundMotion(path) {
  const first = path[0],
    last = path.at(-1)
  if (
    path.length < 7 ||
    path.length > 24 ||
    first.diamond?.length !== 7 ||
    last.ms - first.ms < 550 ||
    last.ms - first.ms > 1400
  )
    return false
  const [home, hy, ax, ay, bx, by, w] = first.diamond
  const x = home + ax + bx,
    y = hy + ay + by
  const dir = Math.sign(home - x)
  if (
    w < 80 ||
    w > 155 ||
    home < 100 ||
    home > 860 ||
    hy < 286 ||
    hy > 454 ||
    ax <= 0 ||
    bx >= 0 ||
    ay >= 0 ||
    by >= 0 ||
    Math.abs(home - x) < w - 2 ||
    Math.abs(home - x) > 2.2 * w + 2 ||
    hy - y < 0.42 * w - 2 ||
    hy - y > 0.9 * w + 2
  )
    return false
  // Neither a pan nor an unavailable joint counts as a change of stance.
  const shoulders = (p) => (p.joints[1] + p.joints[3]) / 2
  const ankles = (p) => p.joints[20] >= 0 && p.joints[22] >= 0
  const span = (p) => Math.abs(p.joints[20] - p.joints[22])
  const pan = (p, k) => p.pan?.[k] ?? 0
  for (const [i, p] of path.entries()) {
    const prev = path[i - 1]
    if (
      !p.joints ||
      p.joints[1] < 0 ||
      p.joints[3] < 0 ||
      !ankles(p) ||
      p.diamond?.length !== 7 ||
      p.diamond.some((n, j) => n !== first.diamond[j]) ||
      p.foot == null ||
      Math.hypot(pan(p, 0) - pan(first, 0), pan(p, 1) - pan(first, 1)) > w * 0.04 ||
      Math.abs(p.foot - y) > w * 0.14 ||
      Math.abs(p.x - x) > w * 0.26 ||
      p.foot - p.y < w * 0.1 ||
      p.foot - p.y > w * 0.25 ||
      Math.abs(shoulders(p) - p.y) > w * 0.19 ||
      (prev && (p.ms - prev.ms > 145 || Math.hypot(p.x - prev.x, p.y - prev.y) > w * 0.14))
    )
      return false
  }
  // Two upright samples, a separated lead ankle over multiple frames,
  // then a raised wrist and shoulder drop in the direction of home.
  const set = path.filter(
    (p) => last.ms - p.ms >= 380 && span(p) < w * 0.09 && p.foot - shoulders(p) > w * 0.24
  )
  if (set.length < 2) return false
  const start = set[0]
  const plant = (start.joints[20] + start.joints[22]) / 2
  const strides = path.filter(
    (p) =>
      p.ms > set[1].ms &&
      last.ms - p.ms <= 520 &&
      span(p) >= w * 0.08 &&
      Math.max(dir * (p.joints[20] - plant), dir * (p.joints[22] - plant)) >= w * 0.09 &&
      Math.min(Math.abs(p.joints[20] - plant), Math.abs(p.joints[22] - plant)) < w * 0.07
  )
  if (strides.length < 2 || !strides.some((p) => span(p) >= w * 0.12) || last.ms <= strides[1].ms)
    return false
  const raised = path.some(
    (p) =>
      p.ms >= strides[0].ms && [9, 11].some((i) => p.joints[i] >= 0 && p.joints[i] < shoulders(p) - w * 0.025)
  )
  return raised && (last.x - start.x) * dir > w * 0.1 && shoulders(last) - shoulders(start) > w * 0.12
}
