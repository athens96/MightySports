// A cut can hide the whole release. Retain the visible recovery as pose
// evidence, separate from every pitch, flight, swing and result.
export function finishPose(poses, z, start, now) {
  if (!z || now - start < 600 || now - start > 870) return
  const visible = poses.filter((p) => p.ms >= start && p.ms <= now)
  function actor(role, min) {
    const first = visible.find((p) => p.role === role)
    if (!first || first.ms - start > 103) return
    const track = visible.filter((p) => p.role === role && p.id === first.id)
    if (track.length >= min && track.at(-1).ms - first.ms >= 270) return track
  }
  const pitch = actor('pitcher', 5),
    batter = actor('batter', 4),
    catcher = actor('catcher', 3)
  if (!pitch || !batter || !catcher) return
  const a = pitch[0],
    b = batter[0],
    c = catcher[0]
  if (
    new Set([a.id, b.id, c.id]).size !== 3 ||
    Math.abs(a.x - z.x) < z.h * 1.34 ||
    Math.abs(a.x - z.x) > z.h * 3.9 ||
    Math.abs(c.x - z.x) > 0.75 * z.h ||
    Math.abs(c.y - z.y) > 0.8 * z.h ||
    Math.abs(b.x - c.x) < 0.72 * z.w ||
    Math.abs(b.x - z.x) > z.h * 2 ||
    Math.abs(b.y + b.h / 2 - c.y - c.h / 2) > 0.39 * z.h ||
    pitch.at(-1).ms - start < 480 ||
    a.reach > 0.22 ||
    // A trailing leg still in the air spreads the feet as well.
    (a.stride > 0.2 && a.lift < 0.3) ||
    !pitch.some((p) => p.ms - start >= 280 && p.lean < 0.08 && p.w < 0.57 * p.h)
  )
    return
  const leg =
    a.lean >= 0.16 &&
    a.w > 0.72 * a.h &&
    a.lift >= 0.07 &&
    pitch.some(
      (p) =>
        p.ms - start >= 260 &&
        a.w > 1.46 * p.w &&
        Math.abs(p.x - a.x) > 0.43 * z.h &&
        a.head - p.head > 0.18 * z.h
    )
  if (leg) return { pitch, batter, catcher, signal: 'legRecovery' }
  const hand =
    a.lean >= 0.09 &&
    a.w >= 0.4 * a.h &&
    pitch.some(
      (p) => p.ms - start <= 255 && p.h > a.h * 0.97 && a.w > p.w * 1.31 && Math.abs(p.x - a.x) > 0.21 * z.h
    ) &&
    [8, 10].some(
      (j) =>
        b.joints?.[j] > 0 &&
        b.joints[j + 1] < z.y - 0.63 * z.h &&
        batter.some(
          (p) => p.ms - start <= 300 && p.joints?.[j] > 0 && p.joints[j + 1] - b.joints[j + 1] > 0.48 * z.h
        ) &&
        batter.some((p) => p.ms - start >= 350 && Math.abs(p.x - z.x) < Math.abs(b.x - z.x) - 0.34 * z.h)
    )
  if (hand) return { pitch, batter, catcher, signal: 'handRecovery' }
}
