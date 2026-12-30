// Luminance changes on the inside of the batter, then over the back
// shoulder. Zones are relative to a standing batter, in either box.
// The field sampler holds the two source planes. Retain only scalar scores.
import { width } from './field.mjs'

// Favor a visibly crouched catcher over a taller merged umpire box.
// Use the batter's previous poses in camera-stabilized coordinates,
// keeping the reference independent of the motion being tested.
function reference(poses, f) {
  let who,
    value = 0
  const list = poses.filter((p) => p.ms > f.ms - 1000 && p.ms <= f.ms - 110 && !p.close)
  for (const q of list) {
    if (q.role !== 'batter' || q.h < 84 || q.h > 270) continue
    const c = list.find((p) => p.ms === q.ms && p.role === 'catcher' && p.id !== q.id)
    if (!c || Math.abs(c.u - q.u) < Math.max(18, 0.14 * q.h)) continue
    const score = Math.min(1.6, q.h / c.h) + 0.00014 * (q.ms - f.ms)
    if (score > value) {
      value = score
      who = { b: q, c }
    }
  }
  if (!who) return null
  const { b, c } = who
  const candidates = list.filter(
    (p) => p.id === b.id && p.role === 'batter' && Math.abs(p.u - b.u) < 0.39 * b.h
  )
  if (candidates.length < 2 || f.ms - candidates.at(-1).ms > 780) return null
  const m = (f) => {
    const v = candidates.map(f).sort((a, b) => a - b)
    return v[Math.floor((v.length - 1) * 0.4)]
  }
  const h = m((p) => p.h),
    x = m((p) => p.u),
    y = m((p) => p.v)
  const sign = Math.sign(c.u - x)
  if (!sign || Math.abs(c.u - x) < 0.14 * h || h < 84 || h > 270) return null
  return { x: x + f.shift.x, y: y + f.shift.y, h, s: sign, id: b.id }
}

// Coordinates in units of one standing hitter, relative to the batter's
// position before the extension, positive horizontal toward home.
const regions = [
  ['inside', 0.08, 0.29, -0.34, 0.01],
  ['back', -0.39, -0.14, -0.49, -0.05],
  ['tip', -0.53, -0.25, -0.59, -0.1],
  ['body', -0.15, 0.15, -0.41, 0.03],
  ['high', -0.47, -0.16, -0.61, -0.3],
  ['chest', -0.12, 0.13, -0.34, -0.13],
  ['down', 0.08, 0.32, -0.13, 0.1],
  ['over', -0.32, 0.03, -0.7, -0.42],
  ['arms', 0.09, 0.35, -0.27, -0.04]
]
function measure(gray, prev, f, ref) {
  const { x: cx, y: cy, h, s } = ref,
    { dx, dy } = f
  const result = {}
  for (const [name, left, right, up, low] of regions) {
    const x1 = Math.round(cx + s * left * h),
      x2 = Math.round(cx + s * right * h)
    const t = Math.round(cy + up * h),
      b = Math.round(cy + low * h)
    const l = Math.max(Math.min(x1, x2), 0, dx),
      r = Math.min(Math.max(x1, x2), width, width + dx)
    let total = 0,
      sum = 0
    const step = 2
    for (
      let y = Math.max(0, t, dy);
      y < b && y < prev.length / width && y - dy < prev.length / width;
      y += step
    ) {
      let k = y * width + l,
        last = k - dx - dy * width
      for (let x = l; x < r; x += step, k += step, last += step) {
        const d = Math.abs(gray[k] - prev[last])
        if (d > 24) sum += Math.min(d - 24, 36)
        total++
      }
    }
    // Motion strength in thousandths of the region, above an intensity
    // noise floor. A change greater than 60 levels has full weight.
    result[name] = total ? Math.round((sum * 1000) / (36 * total)) : 0
  }
  result.rod = result.inside >= 8 || result.body >= 35 ? ridge(gray, prev, f, ref) : 0
  return result
}
// A flash across the plate must also form a moving line. Count support
// along twelve samples. Each must contrast with both sides of the line and
// with the registered previous frame. This rejects a fixed sign, a uniform
// edge and a single moving dot. This is evidence of a swing, not contact.
function ridge(gray, prev, f, ref) {
  const { x: cx, y: cy, h, s } = ref,
    { dx, dy } = f
  const radius = Math.round(Math.max(3, h * 0.028))
  const baseX = Math.round(cx + s * 0.18 * h),
    endX = Math.round(cx + s * 0.5 * h)
  const yRef = Math.round(cy)
  const d = Math.round(h * 0.26)
  const start = -Math.round(0.29 * h),
    low = Math.round(0.055 * h)
  if (
    Math.min(baseX, endX) < Math.max(0, dx) ||
    Math.max(baseX, endX) >= Math.min(width, width + dx) ||
    yRef + start - d < radius + Math.abs(dy) ||
    yRef + low + d + radius >= gray.length / width - Math.abs(dy)
  )
    return 0
  const delta = dx + dy * width,
    t = radius * width
  let best = 0
  const rise = Math.round(0.225 * h)
  const N = 12,
    D = N - 1
  for (let y = start; y <= low; y += 2) {
    for (let fall = -rise; fall <= d; fall += 2) {
      let bright = 0,
        dark = 0
      let b = 0,
        k = 0
      for (let j = 0; j < N; j++) {
        const p =
          baseX + Math.round(((endX - baseX) * j) / D) + (yRef + y + Math.round((fall * j) / D)) * width
        const a = gray[p],
          u = gray[p - t],
          v = gray[p + t]
        const diff = a - prev[p - delta]
        const hi = Math.min(diff, a - u, a - v, 64),
          lo = Math.min(-diff, u - a, v - a, 64)
        if (hi >= 10) {
          bright += hi
          b++
        }
        if (lo >= 10) {
          dark += lo
          k++
        }
      }
      if (b >= 7) best = Math.max(best, bright * b)
      if (k >= 7) best = Math.max(best, dark * k)
    }
  }
  return Math.round((best / (N * N)) * 10)
}
function median(a) {
  return a.sort((a, b) => a - b)[a.length >> 1]
}
function posture(poses, ref, ms, t) {
  const same = poses.filter(
    (p) => p.id === ref.id && p.ms >= ms - 300 && p.h > ref.h * 0.7 && p.h < ref.h * 1.31
  )
  const pre = same.filter((p) => p.ms < ms + 155)
  const tail = same.filter((p) => p.ms >= t + 45 && p.ms <= t + 345)
  if (!pre.length || !tail.length) return null
  const base = median(pre.map((p) => p.u))
  const h = median(pre.map((p) => p.h))
  const lead = Math.round((100 / h) * Math.min(...tail.map((p) => ref.s * (p.hands?.x ?? 0))))
  const head = Math.round((100 / h) * ref.s * (median(tail.map((p) => p.headX - p.x + p.u)) - base))
  // Signed widths of the shoulder, hip and knee axes. Use only pairs
  // seen together. Their order changes when a batter turns through a pitch.
  function angle(index) {
    const values = tail
      .filter((p) => p.joints[index] >= 0 && p.joints[index + 2] >= 0)
      .map((p) => Math.round((100 * (p.joints[index] - p.joints[index + 2])) / p.h))
    return values.length ? Math.round(values.reduce((a, b) => a + b) / values.length) : 0
  }
  return { lead, head, front: angle(0) + angle(12) + angle(16) }
}
// A single flashing graphic should not supply a whole phase. Normalize
// every window by three, even when there are fewer valid differences.
function burst(rows, key) {
  return (
    rows
      .map((e) => e[key])
      .sort((a, b) => b - a)
      .slice(0, 3)
      .reduce((a, b) => a + b, 0) / 3
  )
}

// An early check can leave a very clear bat-shaped streak on the
// plate side. Follow the hands for a few frames. A full turn or a bat
// wrapping behind the shoulder releases the hold immediately. With an
// occluded hitter we have no evidence for withholding the line.
function staysInFront(sequence, poses, pitch, ref) {
  const recent = poses.filter(
    (p) =>
      p.id === ref.id &&
      p.role === 'batter' &&
      p.ms >= pitch.ms + 330 &&
      p.ms <= pitch.ms + 710 &&
      p.both &&
      p.hands
  )
  if (
    recent.length < 2 ||
    recent.at(-1).ms - recent[0].ms < 75 ||
    recent.some((p) => p.hands.x * ref.s < p.h * 0.085) ||
    recent.filter((p) => p.hands.y > -p.h * 0.165).length < 2
  )
    return false
  const rear = sequence.filter(
    (f) => f.ref.id === ref.id && f.ref.s === ref.s && f.ms >= pitch.ms + 380 && f.ms <= pitch.ms + 720
  )
  return rear.length >= 3 && rear.every((f) => Math.max(f.back, f.tip, f.high) < 12)
}
function assess(sequence, poses, pitch, ms) {
  // The first and last ball points may be mid-flight. Bound the window
  // for the batter's movement. These times are never written as contact.
  const end = pitch.ball.at(-1)?.ms
  const arrival = pitch.ms + (end == null ? 400 : Math.max(290, Math.min(480, end - pitch.ms)))
  const focus = sequence.filter(
    (f) => f.ms >= arrival - 170 && f.ms <= Math.max(arrival + 140, pitch.ms + 505)
  )
  if (focus.length < 3) return null
  // The box may disappear as the catcher's glove passes the hitter.
  // Use one consistent identity, preferring the more active group.
  const groups = new Map()
  for (const f of focus) {
    const key = f.ref.id + ':' + f.ref.s
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(f)
  }
  const power = (list) => burst(list, 'body') + burst(list, 'inside')
  const around = [...groups.values()].sort((a, b) => power(b) - power(a))[0]
  const ref = around[0].ref
  if (around.length < 3) return null
  // The peak favors the hands traveling into the plate-side region.
  let top = -1,
    t,
    bar = 0,
    at
  for (const f of around) {
    const v = Math.min(210, f.inside) * 1.6 + Math.min(250, f.body) + 0.45 * Math.min(175, f.arms)
    if (v > top) {
      top = v
      t = f.ms
    }
    if (f.rod > bar && f.ms <= arrival + 140) {
      bar = f.rod
      at = f.ms
    }
  }
  const early = sequence.filter((f) => f.ms >= arrival - 430 && f.ms < arrival - 175 && f.ref.id === ref.id)
  const through = sequence.filter(
    (f) =>
      f.ref.id === ref.id && f.ref.s === ref.s && f.ms >= Math.max(t - 65, arrival - 170) && f.ms <= t + 135
  )
  const body = burst(through, 'body')
  const inside = burst(through, 'inside')
  if (body < 60) return false
  const turn = inside - burst(early, 'inside')
  if (
    inside >= 20 &&
    bar >= 135 &&
    (turn >= 22 || (turn >= 8 && Math.abs(t - at) <= 95) || around.filter((f) => f.rod >= 135).length >= 2)
  )
    return staysInFront(sequence, poses, pitch, ref) ? false : { ref, ms: at, signal: 'batLine' }
  // A blurred bat may leave no clear line. In that case wait for the
  // follow-through beyond the initial burst, and for the body to turn.
  if (ms < arrival + 145) return false
  const late = sequence.filter(
    (f) =>
      f.ref.id === ref.id &&
      f.ref.s === ref.s &&
      f.ms >= t + 68 &&
      f.ms <= t + 302 &&
      f.ms <= Math.max(arrival + 340, t + 242)
  )
  const postureNow = posture(poses, ref, pitch.ms, t)
  const withdrawal = inside - burst(late, 'inside')
  const tip = burst(late, 'tip'),
    high = burst(late, 'high'),
    back = burst(late, 'back')
  const down = burst(through, 'down'),
    above = burst(through, 'over')
  // A hitter can snap their head and bat away from a high pitch. If the
  // dominant motion is over the helmet, wait for a visible body turn
  // instead of committing just before the next pose sample arrives.
  if (!postureNow && above > 0.75 * body && high >= 115 && back >= 165) return false
  // When a low swing hides the wrists or breaks the skeleton, require
  // a sustained low sweep followed by movement on the opposite side.
  if (
    down >= 90 &&
    above < 20 &&
    inside >= 55 &&
    body >= 100 &&
    turn >= 40 &&
    late.length >= 3 &&
    tip >= 18 &&
    back >= 30 &&
    high >= 10 &&
    burst(through, 'tip') < tip
  )
    return { ref, ms: t, signal: 'swingArc' }
  // A high follow-through can peak before the strongest motion inside,
  // especially against a dark jersey. Require the hands to finish behind
  // the torso and the stance to have turned toward the camera.
  if (
    postureNow?.front >= 30 &&
    postureNow.lead <= -5 &&
    postureNow.head >= -10 &&
    above < 20 &&
    turn >= 25 &&
    inside >= 40 &&
    withdrawal >= 20 &&
    late.length >= 3 &&
    burst(around, 'tip') >= 20 &&
    burst(around, 'high') >= 40 &&
    burst(around, 'back') >= 30
  )
    return { ref, ms: t, signal: 'swingArc' }
  // Rapid camera cuts can hide both wrists. Demand a strong opposing
  // movement at the outer shoulder if there are too few later joints.
  if (
    !postureNow &&
    turn >= 95 &&
    withdrawal >= 90 &&
    body >= 170 &&
    late.length >= 2 &&
    tip >= 28 &&
    high >= 24
  )
    return { ref, ms: t, signal: 'swingArc' }
  // On short, closely spaced deliveries the setup pose can already be
  // side-on. The leading arm and the sweep over the back shoulder are
  // more informative than the change in the width of the stance.
  if (pitch.signals?.includes('fastArc')) {
    if (
      postureNow?.lead <= -6 &&
      bar >= 100 &&
      turn >= 100 &&
      down >= 200 &&
      body >= 200 &&
      withdrawal >= 35 &&
      late.length >= 4 &&
      tip >= 30 &&
      high >= 55 &&
      back >= 55
    )
      return { ref, ms: t, signal: 'swingArc' }
    // A checked bat stops at the plate. A hitter ducking away from
    // a high inside pitch also rotates but the bat never comes through.
    if (tip < 6 && high < 20 && back < 50) return false
    if (postureNow?.lead > 10 && bar < 65 && turn < 32) return false
  }
  if (!postureNow || postureNow.front < 6 || back < 18) return false
  const { head, lead } = postureNow
  const chest = burst(through, 'chest')
  // Pulling the head away with more motion over the helmet than
  // through the body can imitate a wrap around the shoulder.
  if (head < -6 && above >= 70 && above * 1.6 > chest) return false
  // A check with almost no penetration or return is inconclusive.
  if (inside < 32 && withdrawal < 15 && down < 15 && tip < 20) return false
  // A low stroke may finish entirely below shoulder height. Require
  // rotation of the joints, strong chest and downward movement and a
  // later return on the far side without the head recoiling.
  if (
    postureNow.front >= 36 &&
    head >= 0 &&
    lead <= 2 &&
    chest >= 190 &&
    body >= 162 &&
    down >= 115 &&
    above < 41 &&
    inside >= 75 &&
    turn >= 31 &&
    late.length >= 5 &&
    back >= 52 &&
    tip >= 21 &&
    high < 24
  )
    return { ref, ms: t, signal: 'swingArc' }
  // A low, level swing can finish below the helmet. Look for an open
  // stance after a sharp forward sweep, followed by withdrawal through
  // the same zone, without a recoil of the head.
  if (
    postureNow.front >= 33 &&
    head >= -6 &&
    lead <= 4 &&
    turn >= 100 &&
    withdrawal >= 50 &&
    body >= 155 &&
    chest >= 158 &&
    back >= 50 &&
    late.length >= 4
  )
    return { ref, ms: t, signal: 'swingArc' }
  const fullyTurned = postureNow.front >= 22 && body >= 145 && chest >= 135 && tip >= 70 && back >= 110
  if (fullyTurned) return { ref, ms: t, signal: 'swingArc' }
  if (inside < 20) return false
  // A batter recoiling from an inside pitch can also turn. Require
  // unusual movement above the rear shoulder in that case.
  if (head < -10 && !(high > 80 && chest > 200)) return false
  const base = body - burst(early, 'body')
  if (chest < 185 && !(turn >= 12 && base >= 10)) return false
  if (
    ms < arrival + 315 &&
    !(
      late.length >= 4 &&
      chest >= 180 &&
      postureNow.front >= 18 &&
      lead <= 0 &&
      withdrawal > 25 &&
      high >= 25 &&
      tip >= 35
    )
  )
    return false
  const wrap =
    (tip >= 12 && (high >= 22 || (withdrawal >= 28 && head >= -6))) ||
    (high >= 40 && withdrawal >= 60 && turn >= 60)
  const rotated =
    (lead <= 0 || (postureNow.front >= 25 && lead <= 4 && head >= 0 && chest >= 270)) &&
    ((high >= 30 && withdrawal > 15 && chest >= 180) || (chest > 300 && withdrawal >= 20))
  return wrap || rotated ? { ref, ms: t, signal: 'swingArc' } : false
}
function alignedReference(poses, f, z, early = false) {
  const list = poses.filter(
    (p) =>
      p.role === 'batter' &&
      p.ms <= f.ms - (early ? 0 : 230) &&
      p.ms >= f.ms - 1150 &&
      p.h <= 3.8 * z.h &&
      p.h >= 1.9 * z.h &&
      Math.abs(p.x - z.x) >= 0.67 * z.h &&
      Math.abs(p.x - z.x) <= 2 * z.h &&
      p.y + p.h / 2 - z.y >= z.h * 0.56 &&
      p.y + p.h / 2 - z.y < 1.68 * z.h
  )
  if (early) {
    const b = list[0]
    if (
      !b ||
      !poses.some(
        (p) =>
          p.role === 'catcher' &&
          p.id !== b.id &&
          p.ms === b.ms &&
          Math.abs(p.x - b.x) > 0.62 * z.w &&
          Math.abs(p.y + p.h / 2 - b.y - b.h / 2) < z.h * 0.34
      )
    )
      return
  } else if (list.length < 2) return
  const x = median(list.map((p) => p.u)) + f.shift.x
  const s = Math.sign(z.x - x)
  const nearest = list.findLast((p) => Math.abs(p.u + f.shift.x - x) < 0.44 * z.h)
  if (!nearest || f.ms - nearest.ms > 900 || Math.abs(z.x - x) < 0.67 * z.h) return
  return { x: Math.round(x), y: z.y - 0.33 * z.h, h: 2.85 * z.h, s, id: nearest.id }
}
// When the ball disappears in front of the bat, the last visible
// centre can precede the turn by several frames. A narrow hitter also
// occupies less of the body window. Require the line through the zone,
// then a separate, sustained finish on that same shoulder. Do not
// extrapolate the ball, move its endpoint or infer contact here.
function fullTurn(near, after, poses, pitch, ms, side, end) {
  if (
    !pitch.signals.includes('platePixels') ||
    pitch.signals.includes('lateArrival') ||
    pitch.ball.length < 7
  )
    return false
  const line = near.find(
    (q) => q.ms >= end - 60 && q.ms <= ms - 130 && q.rod >= 116 && q.arms >= 96 && q.down >= 130
  )
  if (!line) return false
  const wrap = after.filter(
    (q) =>
      q.ms >= line.ms + 85 &&
      q.ms <= ms &&
      q.ref.id === line.ref.id &&
      q.ref.s === side &&
      q.back >= 29 &&
      q.tip >= 18
  )
  if (wrap.length < 3 || wrap.at(-1).ms - wrap[0].ms < 60) return false
  const matched = poses.filter(
    (p) => p.role === 'batter' && p.id === line.ref.id && p.ms >= end - 460 && p.ms <= ms
  )
  return matched.some((p) => p.ms <= end - 65) && matched.some((p) => p.ms >= line.ms + 100)
}

// Where the catcher and umpire merge on the optical axis, compare the
// shoulder follow-through with the swing through the hitting area. Require
// both phases around a measured flight and a real track for the hitter.
function alignedArc(sequence, poses, pitch, ms) {
  const end = pitch.ball.at(-1)?.ms
  if (!end || ms - end < 302 || ms - pitch.ms < 472 || ms - pitch.ms > 1200) return false
  const around = sequence.filter((f) => f.aligned && f.ms >= end - 176 && f.ms <= end + 136)
  if (around.length < 4) return false
  const side = median(around.map((f) => f.ref.s))
  const near = around.filter((f) => f.ref.s === side)
  const after = sequence.filter((f) => f.aligned && f.ref.s === side && f.ms >= end + 60 && f.ms <= end + 416)
  if (after.length < 3 || near.length < 4) return false
  const body = burst(near, 'body'),
    inside = burst(near, 'inside'),
    down = burst(near, 'down')
  const tip = burst(after, 'tip'),
    back = burst(after, 'back'),
    over = burst(after, 'over')
  // A switch during the downswing can lose the initial shoulder turn.
  // Require a sustained turn behind the shoulder in the new shot instead.
  const lateTurn =
    pitch.signals?.includes('lateArrival') &&
    inside >= 78 &&
    down >= 115 &&
    tip >= 35 &&
    back >= 65 &&
    burst(after, 'chest') >= 112 &&
    burst(after, 'high') >= 40
  const strongLine =
    body >= 110 &&
    body < 140 &&
    inside >= 100 &&
    down >= 140 &&
    burst(near, 'chest') >= 114 &&
    burst(after, 'arms') >= 88 &&
    fullTurn(near, after, poses, pitch, ms, side, end)
  if (
    (body < 140 && !strongLine) ||
    (!lateTurn && burst(near, 'chest') < 105) ||
    inside < 52 ||
    down < 66 ||
    burst(after, 'body') < 99
  )
    return false
  const rod = Math.max(...near.map((f) => f.rod))
  // A bunt can give a strong bat line without a turn behind the shoulder.
  // A helmet crossing the high region alone is not a follow-through.
  const wrap = tip >= 18 && (back >= 29 || over >= 16)
  const arms = burst(after, 'arms')
  const line = rod >= 116 || (rod >= 90 && burst(after, 'high') >= 28 && tip >= 8 && arms >= 49)
  const sweep = line && arms >= 24 && inside >= 75 && down >= 102 && tip + over + back >= 24
  const force = arms >= 121 && body >= 198 && down >= 149 && (back >= 48 || over >= 36)
  if (!wrap && !sweep && !force) return false
  const power = (f) => Math.min(f.inside, 200) + f.body + 0.55 * f.down
  const peak = near.filter((f) => f.ms >= pitch.ms).sort((a, b) => power(b) - power(a))[0]
  if (!peak) return false
  const track = poses.filter((p) => p.id === peak.ref.id && p.role === 'batter' && p.ms >= pitch.ms - 1050)
  if (track.length < 2 || track.at(-1).ms < peak.ms - 600) return false
  // A batter can twist away from an inside pitch. Without a pose
  // through arrival, movement in the silhouette (including the ball)
  // cannot establish a swing. Require two late points at chest height.
  const last = track.at(-1)
  if (
    last.ms < end - 150 &&
    pitch.ball
      .slice(-3)
      .filter(
        (p) =>
          p.ms >= end - 100 &&
          Math.abs(p.x - last.x) <= peak.ref.h * 0.13 &&
          p.y < last.y &&
          p.y > last.y - peak.ref.h * 0.39
      ).length >= 2
  )
    return false
  // Reject jumping out of the box and ducking down on an inside pitch.
  const start = track.find((p) => p.ms >= end - 440 && p.ms <= end + 120)
  const finish = track.findLast((p) => p.ms >= end - 21 && p.ms <= end + 416)
  if (start && finish && start.ms < finish.ms) {
    const dy = (finish.v - start.v) / peak.ref.h
    if (dy < -0.15 && (finish.u - start.u) * side < 0) return false
    if (dy > 0.068 && down > 1.78 * body && !sweep) return false
  }
  return { track, signal: 'swingArc', ms: peak.ms }
}
export class BatterMotion {
  constructor() {
    this.sequence = []
    this.entry = []
    this.poses = []
  }
  sample(f, sampler, history, zone) {
    const { ms } = f
    if (f.cut || f.gap) {
      this.sequence.length = 0
      this.entry.length = 0
      this.entered = ms
      this.poses.length = 0
    }
    if (history.size) {
      for (const h of history.values()) {
        const p = h.at(-1)
        if (
          p?.ms === ms &&
          !p.close &&
          (p.role === 'batter' ||
            p.role === 'catcher' ||
            this.poses.some((a) => a.id === p.id && a.role === 'batter'))
        )
          this.poses.push(p)
      }
    }
    while (this.poses.length && this.poses[0].ms < ms - 1850) this.poses.shift()
    while (this.sequence.length && this.sequence[0].ms < ms - 1500) this.sequence.shift()
    // Keep the new camera's measured poses. Adjacent pixels still belong
    // to different shots and cannot provide evidence of movement.
    if (f.cut || f.gap) return
    const aligned = zone && alignedReference(this.poses, f, zone)
    // The camera can cut in during the swing. Keep these early measurements
    // separate until the matching pitch, batter and receiver have all been
    // observed in this new shot.
    if (!aligned && zone && ms - this.entered <= 780) {
      const ref = alignedReference(this.poses, f, zone, true)
      if (ref) this.entry.push({ ms, ref, aligned: true, ...measure(sampler.previous, sampler.gray, f, ref) })
    }
    const ref = aligned || reference(this.poses, f)
    if (!ref) return
    const m = measure(sampler.previous, sampler.gray, f, ref)
    this.sequence.push({ ms, ref, aligned: !!aligned, ...m })
  }
  // null allows a wrist-only fallback when the plate was obscured or a
  // low-rate source supplied too few usable samples. false withholds a call.
  decide(pitch, ms) {
    if (pitch?.signals?.includes('lateArrival')) {
      const aligned = this.sequence.filter((x) => x.aligned)
      const until = aligned[0]?.ms ?? Infinity
      const before = this.entry.filter((f) => f.ms < until && f.ms >= pitch.ms)
      return alignedArc([...before, ...aligned], this.poses, pitch, ms)
    }
    if (pitch?.signals?.includes('zoneArc')) return alignedArc(this.sequence, this.poses, pitch, ms)
    if (pitch?.kind !== 'pitch' || pitch.view !== 'plate' || !this.sequence.length) return null
    const age = ms - pitch.ms
    if (age > 1200 || age < 0) return null
    if (age < 500) return false
    const evidence = this.sequence.filter((f) => f.ms >= pitch.ms - 80 && f.ms <= pitch.ms + 480)
    const hit = assess(this.sequence, this.poses, pitch, ms)
    if (!hit && (evidence.length < 8 || evidence.at(-1).ms - evidence[0].ms < 200)) return null
    if (!hit) return hit
    const track = this.poses.filter(
      (p) => p.id === hit.ref.id && p.role === 'batter' && p.ms >= pitch.ms - 1050
    )
    if (track.length < 2 || track.at(-1).ms < hit.ms - 550) return false
    return { track, signal: hit.signal, ms: hit.ms }
  }
}
