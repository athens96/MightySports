import { dist, height, width } from './field.mjs'

// Sample the torso, away from the ground and the colour of the trousers.
function shirt(p, pixels) {
  const middle = (i) =>
    p.joints[i].c > 0.18 && p.joints[i + 1].c > 0.18
      ? { x: (p.joints[i].x + p.joints[i + 1].x) / 2, y: (p.joints[i].y + p.joints[i + 1].y) / 2 }
      : null
  const neck = middle(5),
    hip = middle(11)
  if (!neck || !hip || p.h < 28) return
  const step = Math.min(p.w * 0.15, p.h * 0.072)
  const colors = [[], [], []]
  for (let i = 1; i < 7; i++) {
    const a = i / 8
    for (let j = -2; j <= 2; j++) {
      const x = Math.round(neck.x * (1 - a) + hip.x * a + (step * j) / 2),
        y = Math.round(neck.y * (1 - a) + hip.y * a)
      if (x < 0 || x >= width || y < 0 || y >= height) continue
      const k = (y * width + x) * 4
      for (let c = 0; c < 3; c++) colors[c].push(pixels[k + c])
    }
  }
  if (colors[0].length >= 18) return colors.map((a) => a.sort((v, w) => v - w)[a.length >> 1])
}
function colourCost(a, b) {
  if (!a || !b) return 0
  const l = a.map((x, i) => x - b[i])
  const d = Math.hypot(...l) + Math.max(...l) - Math.min(...l)
  return Math.min(1.25, Math.max(0, (d - 55) / 130))
}

export function center(p) {
  return { x: p.x + p.w / 2, y: p.y + p.h / 2 }
}

// A lowering hitter and a rising catcher may briefly trade height ranks.
// Only restore their roles on the same measured tracks, close to a
// repeated standing/crouching pair, and only in ambiguous current poses.
export function steadyPair(next, frame, poses) {
  const hitter = next.catcher,
    receiver = next.batter
  if (
    next.view !== 'plate' ||
    !hitter ||
    !receiver ||
    frame.cut ||
    frame.gap ||
    receiver.h > hitter.h * 1.18 ||
    hitter.id === receiver.id ||
    receiver.w < receiver.h * 0.48
  )
    return false
  const a = center(hitter),
    b = center(receiver)
  if (Math.abs(a.x - b.x) < hitter.h * 0.2) return false
  let hits = 0,
    latest
  for (let k = poses.length - 1; k >= 0; k--) {
    const p = poses[k]
    if (frame.ms - p.ms > 680) break
    if (p.id !== hitter.id || p.role !== 'batter') continue
    const q = poses.findLast((r) => r.ms === p.ms && r.id === receiver.id && r.role === 'catcher')
    if (
      !q ||
      p.h < 1.1 * q.h ||
      p.w > 0.52 * p.h ||
      q.w < 0.52 * q.h ||
      (p.u - q.u) * (a.x - b.x) <= 0 ||
      Math.abs(p.u - q.u) < 0.22 * p.h ||
      Math.hypot(a.x - frame.shift.x - p.u, a.y - frame.shift.y - p.v) > 0.23 * p.h ||
      Math.hypot(b.x - frame.shift.x - q.u, b.y - frame.shift.y - q.v) > 0.25 * q.h
    )
      continue
    latest ??= p.ms
    if (frame.ms - latest > 300) return false
    if (++hits < 3 || latest - p.ms < 155) continue
    next.batter = hitter
    next.catcher = receiver
    hitter.role = 'batter'
    receiver.role = 'catcher'
    return true
  }
  return false
}
export function bottom(p) {
  return p.y + p.h
}
export function joint(p, index, min = 0.14) {
  const point = p.joints?.[index]
  return point?.c >= min ? point : null
}
function midpoint(p, i, j) {
  const a = joint(p, i),
    b = joint(p, j)
  if (!a || !b) return a || b
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}
function difference(a, b, axis) {
  return !a || !b ? 0 : Math.abs(a[axis] - b[axis])
}
const byHeight = (a, b) => b.h - a.h

// A batter often stands closer to the middle of the image than the catcher.
// Compare stances on the same baseline before using the horizontal position.
function crouch(p) {
  const pelvis = midpoint(p, 11, 12)
  const knee = midpoint(p, 13, 14)
  if (!pelvis || !knee) return 0
  return Math.max(-1, Math.min(1, (0.105 - (knee.y - pelvis.y) / p.h) * 9))
}

// In a center-field shot two similar upright boxes behind the pitcher
// often describe the batter and the umpire. The catcher can be occluded
// within the umpire box. A zoomed detection can recover that third pose.
function heldBat(b, u) {
  if (![b, u].every((p) => p && [5, 6, 9, 10].every((k) => joint(p, k, 0.14)))) return false
  const shoulders = (p) => Math.abs(p.joints[5].x - p.joints[6].x) / p.h
  const hands = (p) => ((p.joints[9].y + p.joints[10].y) / 2 - p.y) / p.h
  return (
    shoulders(b) < 0.173 &&
    shoulders(u) > 0.194 &&
    hands(b) < 0.34 &&
    hands(u) > 0.39 &&
    hands(u) - hands(b) > 0.135 &&
    Math.abs(b.joints[9].x - b.joints[10].x) < 0.21 * b.h
  )
}
export function hiddenCatcher(view) {
  const { batter: b, catcher: c } = view
  if (
    !b ||
    !c ||
    view.view !== 'plate' ||
    view.compressed ||
    Math.min(b.h, c.h) < height * 0.29 ||
    Math.max(b.h, c.h) > height * 0.53 ||
    Math.min(b.h, c.h) < Math.max(b.h, c.h) * 0.8 ||
    Math.abs(bottom(b) - bottom(c)) > 30 ||
    Math.abs(center(b).x - center(c).x) > width * 0.175 ||
    Math.abs(center(b).x - center(c).x) < width * 0.095
  )
    return
  const hitter = heldBat(b, c) ? b : heldBat(c, b) ? c : null
  if (!hitter) return
  const ump = hitter === b ? c : b
  const target = (center(hitter).x + center(ump).x) / 2
  const scale = Math.min(0.38, Math.max(0.29, (hitter.h * 0.81) / height))
  const left = Math.round(Math.max(1, Math.min(width * (1 - scale) - 1, target - width * scale * 0.5)))
  const top = Math.round(Math.max(1, Math.min(height * (1 - scale) - 1, bottom(hitter) - hitter.h * 0.685)))
  return { hitter, ump, crop: { left, top, scale } }
}

export function crouchingBetween({ hitter, ump }, people) {
  const x = center(hitter).x
  const gap = center(ump).x - x
  const low = people.filter((p) => {
    const fraction = (center(p).x - x) / gap
    return (
      fraction > 0.28 &&
      fraction < 0.82 &&
      p.h >= hitter.h * 0.38 &&
      p.h < hitter.h * 0.82 &&
      p.w >= p.h * 0.54 &&
      Math.abs(bottom(p) - bottom(hitter)) <= 26 &&
      p.y >= hitter.y + hitter.h * 0.16 &&
      joint(p, 5) &&
      joint(p, 6) &&
      Math.abs(p.joints[5].x - p.joints[6].x) > 0.105 * p.h
    )
  })
  if (low.length === 1) return low[0]
}
export function uprightPair(view) {
  if (view.view !== 'plate' || !view.pitcher || !view.batter || !view.catcher || view.compressed) return false
  const { batter, catcher } = view
  return (
    Math.min(batter.h, catcher.h) >= 0.27 * height &&
    Math.min(batter.h, catcher.h) >= Math.max(batter.h, catcher.h) * 0.8 &&
    Math.max(crouch(catcher), crouch(batter)) < 0.18 &&
    Math.abs(bottom(catcher) - bottom(batter)) < 32 &&
    Math.abs(center(catcher).x - center(batter).x) < width * 0.14
  )
}

export function recoverCatcher(view, detail) {
  const { batter: b, catcher: c } = view
  const low = detail.filter(
    (p) =>
      p.h >= 62 &&
      p.h <= Math.max(b.h, c.h) * 0.79 &&
      Math.abs(bottom(p) - 0.5 * (bottom(b) + bottom(c))) <= 24 &&
      Math.abs(center(p).x - width / 2) <= width * 0.185 &&
      p.w >= p.h * 0.54 &&
      [b, c].some((a) => Math.abs(center(p).x - center(a).x) <= a.w * 0.85 && p.y > a.y + a.h * 0.19)
  )
  if (low.length === 1) return low[0]
}

// Three detected bodies can be the catcher, the umpire behind them,
// and a batter in profile. Only break a tie for a clearly shorter
// catcher when the two standing figures have different arm positions.
function sideOn(p) {
  if (![5, 6, 9, 10].every((k) => joint(p, k))) return 0
  const spread = (i) => Math.abs(p.joints[i].x - p.joints[i + 1].x) / p.h
  const across = spread(5),
    grip = spread(9)
  if (across < 0.17 && grip < 0.2) return 1
  if (across > 0.21 && grip > 0.25) return -1
  return 0
}
function battingStance(b, c, back) {
  if (back.length < 3 || b.h < 1.24 * c.h) return 0
  const value = sideOn(b)
  if (!value) return 0
  const x = center(c).x
  const other = back.find(
    (q) =>
      q !== c &&
      q !== b &&
      q.h >= 1.24 * c.h &&
      Math.abs(bottom(q) - bottom(c)) < q.h * 0.19 &&
      Math.abs(center(q).x - x) < q.h &&
      (center(q).x - x) * (center(b).x - x) > 0 &&
      sideOn(q) === -value
  )
  return other ? value * 0.4 : 0
}

function platePair(back) {
  let best
  for (const c of back) {
    const cx = center(c).x
    if (c.h < 59 || Math.abs(cx - width / 2) > width * 0.235) continue
    for (const b of back) {
      const gap = Math.abs(center(b).x - cx)
      const level = Math.abs(bottom(b) - bottom(c))
      if (
        b === c ||
        b.h < 105 ||
        level > Math.max(29, b.h * 0.25) ||
        gap < 35 ||
        gap > Math.min(202, b.h * 1.06)
      )
        continue
      const posture = crouch(c) - crouch(b)
      const heightRatio = b.h / c.h
      // A tight crop can put the catcher just outside the central strip.
      // Keep the wider gate only for a clearly lower, adjacent crouch.
      if (Math.abs(cx - width / 2) > width * 0.195 && (heightRatio < 1.3 || level > 32)) continue
      if (heightRatio < 0.95 || (heightRatio < 1.1 && posture < 0.45)) continue
      const score =
        battingStance(b, c, back) +
        2 * Math.min(heightRatio, 1.7) +
        posture * 0.6 +
        Math.min(1, c.w / c.h) -
        level / b.h -
        Math.abs(cx - width / 2) / width
      if (!best || score > best.score) best = { catcher: c, batter: b, score }
    }
  }
  return best
}

// Association is limited to the current shot. A number here never identifies a roster member.
export class ActorTracks {
  constructor() {
    this.next = 1
    this.reset()
  }
  reset() {
    this.tracks = []
  }
  update(people, frame, afterSwing = false, jerseyPixels) {
    const uniforms = jerseyPixels ? new Map(people.map((p) => [p, shirt(p, jerseyPixels)])) : null
    const { ms, shift } = frame
    this.tracks = this.tracks.filter((t) => ms - t.ms < 480)
    const pairs = []
    const shoulders = new Map()
    for (const p of people) {
      const c = center(p)
      const neck = afterSwing && joint(p, 5, 0.26) && joint(p, 6, 0.26) ? midpoint(p, 5, 6) : null
      const upper = neck && neck.y < p.y + 0.43 * p.h ? neck : null
      if (upper) shoulders.set(p, { x: upper.x - shift.x, y: upper.y - shift.y })
      for (const t of this.tracks) {
        if (frame.strikeRoles && p.role && t.plateRole && t.plateRole !== p.role) continue
        const dt = (ms - t.ms) / 100
        const estimate = { x: t.x + shift.x + t.dx * dt, y: t.y + shift.y + t.dy * dt }
        const scale = Math.abs(Math.log(t.h / p.h))
        let position = dist(c, estimate)
        if (afterSwing && scale > 0.48 && dt <= 2.5) continue
        // Stride and the bat change the silhouette abruptly as a runner
        // crosses the catcher. Follow the upper body through that overlap.
        if (upper && t.shoulders && dt <= 2.5) {
          const torso = {
            x: t.shoulders.x + t.shoulders.dx * dt,
            y: t.shoulders.y + t.shoulders.dy * dt
          }
          const now = shoulders.get(p)
          position = 0.2 * position + 0.8 * dist(now, torso)
          const velocity = Math.hypot(t.shoulders.dx, t.shoulders.dy)
          const advance = (now.x - t.shoulders.x) * t.shoulders.dx + (now.y - t.shoulders.y) * t.shoulders.dy
          if (velocity > t.h * 0.07 && advance < -velocity * t.h * 0.04)
            position += Math.min(t.h * 0.25, velocity * dt)
        }
        // An occluded catcher must not claim the batter simply because
        // their old box now lies closest to the runner's center.
        const stale = afterSwing ? Math.max(0, dt - 1.4) * 0.13 : 0
        const tone = colourCost(uniforms?.get(p), t.shirt)
        // A rapid optical zoom can make the camera estimator jump toward
        // the foreground umpire while a runner is hidden behind him.
        // Require a nearby second body, the same jersey and a short gap
        // before accepting the more stable, unshifted centre.
        if (
          frame.infieldBurst &&
          t.raw &&
          dt >= 0.7 &&
          dt <= 1.85 &&
          scale < 0.48 &&
          p.h > 52 &&
          t.shirt &&
          uniforms?.get(p) &&
          tone < 0.42 &&
          Math.hypot(t.raw.shift.x - shift.x, t.raw.shift.y - shift.y) > 0.4 * p.h &&
          dist(c, t.raw) < 0.34 * p.h &&
          people.some(
            (other) =>
              other !== p &&
              other.h > 0.67 * p.h &&
              Math.abs(center(other).x - c.x) < (other.w + p.w) / 2 &&
              Math.abs(center(other).y - c.y) < (other.h + p.h) / 2
          )
        )
          position = Math.min(position, dist(c, t.raw) + 0.06 * p.h)
        const cost = tone + position / Math.max(56, p.h) + scale * 0.55 + stale
        if (cost < 0.78 + 0.14 * dt && scale < 0.76) pairs.push({ cost, p, t })
      }
    }
    for (const { p, t } of pairs.sort((a, b) => a.cost - b.cost)) {
      if (p.id || t.matched === ms) continue
      p.id = t.id
      t.matched = ms
    }
    for (const p of people) {
      const t = this.tracks.find((t) => t.id === p.id)
      const x = p.x + p.w / 2 - shift.x,
        y = p.y + p.h / 2 - shift.y
      const upper = shoulders.get(p)
      if (upper) {
        const prior = t?.shoulders
        const dt = prior && Math.max(0.5, (ms - t.ms) / 100)
        upper.dx = prior ? 0.3 * prior.dx + (0.7 * (upper.x - prior.x)) / dt : (t?.dx ?? 0)
        upper.dy = prior ? 0.3 * prior.dy + (0.7 * (upper.y - prior.y)) / dt : (t?.dy ?? 0)
      }
      const color = uniforms?.get(p)
      if (!t) {
        p.id = this.next++
        this.tracks.push({ id: p.id, x, y, ms, shirt: color, h: p.h, dx: 0, dy: 0, shoulders: upper })
      } else {
        const dt = Math.max(0.5, (ms - t.ms) / 100)
        t.dx = 0.46 * t.dx + (0.54 * (x - t.x)) / dt
        t.dy = 0.46 * t.dy + (0.54 * (y - t.y)) / dt
        if (color) t.shirt = t.shirt ? t.shirt.map((x, i) => x * 0.6 + color[i] * 0.4) : color
        Object.assign(t, { x, y, ms, h: p.h, shoulders: upper })
      }
      // One picture can hide the trousers behind a caption. Decide from
      // the whole track; a picture without a measurement changes nothing.
      const track = t ?? this.tracks.at(-1)
      if (p.official !== undefined)
        track.official = (track.official ?? +p.official) * 0.75 + (p.official ? 0.25 : 0)
      if (track.official > 0.4 && p.official !== false) p.official = true
      else delete p.official
      if (frame.infieldBurst) {
        const tracked = t ?? this.tracks.at(-1)
        tracked.raw = { ...center(p), shift }
      } else if (t) t.raw = undefined
      if (frame.strikeRoles && p.role) {
        const assigned = this.tracks.find((o) => o.id === p.id)
        if (assigned) assigned.plateRole = p.role
      }
      p.role = 'player'
    }
    return people
  }
}

// In the center-field shot the catcher is behind the pitcher in image depth,
// beside a taller batter. A side view can contain only the person on the mound.
// Only re-examine a stationary shot with two well-separated players at
// slightly different depths. The tighter view must then resolve all three.
export function distantPair(people, frame) {
  if (
    !frame.field ||
    frame.grass < 0.05 ||
    frame.clay < 0.03 ||
    frame.grass + frame.clay > 0.52 ||
    Math.abs(frame.dx) + Math.abs(frame.dy) > 4
  )
    return false
  return people.some(
    (p) =>
      p.h > height * 0.2 &&
      p.h < height * 0.445 &&
      bottom(p) > height * 0.66 &&
      bottom(p) < height * 0.84 &&
      Math.abs(center(p).x - width / 2) < width * 0.21 &&
      people.some(
        (q) =>
          q !== p &&
          q.h >= height * 0.195 &&
          q.h < height * 0.42 &&
          Math.abs(center(q).x - width / 2) < width * 0.27 &&
          Math.abs(center(p).x - center(q).x) > width * 0.08 &&
          Math.abs(center(p).x - center(q).x) < width * 0.37 &&
          bottom(p) - bottom(q) >= 15 &&
          bottom(p) - bottom(q) < 81
      )
  )
}

// From center field the second-base umpire may be the closest visible
// person. A lower foreground figure cannot displace an established pair
// on distinct mound and plate baselines when the catcher disappears.
export function foregroundPlate(people, frame) {
  if (people.length !== 3 || !distantPair(people, frame)) return
  const [near, pitcher, batter] = [...people].sort((a, b) => bottom(b) - bottom(a))
  if (
    bottom(near) < 0.85 * height ||
    bottom(near) - bottom(pitcher) < 0.14 * height ||
    bottom(pitcher) < height * 0.64 ||
    bottom(pitcher) > 0.8 * height ||
    bottom(pitcher) - bottom(batter) < 19 ||
    bottom(pitcher) - bottom(batter) > 78 ||
    Math.abs(center(pitcher).x - center(batter).x) < width * 0.15 ||
    batter.h < 122 ||
    batter.h > 230 ||
    pitcher.h < 110 ||
    pitcher.h > 254 ||
    Math.abs(center(batter).x - width / 2) > 0.25 * width
  )
    return
  const x = center(batter).x
  const left = Math.round(
    Math.max(2, Math.min(width * 0.6 - 2, x + Math.sign(center(pitcher).x - x) * 0.08 * width - 0.2 * width))
  )
  const top = Math.round(Math.min(height * 0.6 - 2, Math.max(2, bottom(batter) - 202)))
  return { pitcher, batter, crop: { scale: 0.4, left, top } }
}
export function lowCatcher(pair, detail) {
  const { pitcher, batter } = pair
  const x = center(batter).x,
    sign = Math.sign(center(pitcher).x - x)
  const options = detail.filter((p) => {
    const gap = (center(p).x - x) * sign
    return (
      p.h >= 58 &&
      p.h < 0.82 * batter.h &&
      p.w >= 0.48 * p.h &&
      p.w < 1.55 * p.h &&
      Math.abs(bottom(p) - bottom(batter)) < 26 &&
      gap > 26 &&
      gap < Math.min(144, Math.abs(center(pitcher).x - x) - 57)
    )
  })
  if (options.length === 1) return options[0]
}
// The network names the battery. Only its size and the depth of the picture are
// still checked here. The votes remember this shot; a trial view has none.
function learned(people, frame, votes, shot) {
  let got = frame.roleNet(people)
  if (!got) return
  if (votes) got = votes.vote(got, frame.ms, shot)
  const [p, b, c] = got
  // A real delivery is never filmed this close; a replay often is.
  if (!b.who || b.p < 0.5 || b.who.h > height * 0.6) return
  const pitcher = p.who !== b.who && p.p >= 0.5 ? p.who : null
  const catcher = c.who !== p.who && c.who !== b.who && c.p >= 0.5 ? c.who : null
  // Without a pitcher this is still home plate if he was here a moment ago.
  if (!pitcher && !(catcher && votes && frame.ms - votes.pitched < 450)) return
  const view = { view: 'plate', people, batter: b.who, ...(pitcher && { pitcher }), ...(catcher && { catcher }) }
  for (const q of people) q.role = 'player'
  for (const k of ['pitcher', 'batter', 'catcher'])
    if (view[k]) {
      view[k].role = k
      view[k].official = false
    }
  if (!pitcher) return view
  if (votes) votes.pitched = frame.ms
  const step = bottom(pitcher) - bottom(b.who)
  // How deep the picture looks belongs to the camera, not to one pose.
  if (catcher && step < height * 0.16) {
    view.compressed = true
    if (votes) votes.flat = frame.ms
  } else if (votes && frame.ms - votes.flat < 700 && step < height * 0.2) view.compressed = true
  const gap = Math.abs(center(pitcher).x - center(b.who).x)
  if (catcher && step < b.who.h * 0.29 && (frame.sunlit || gap > width * 0.4)) view.ground = true
  return view
}
export function layout(people, frame, preferField = false, votes = null, shot = null) {
  if (!frame.roleNet || preferField || !frame.field) return byRule(people, frame, preferField)
  const view = learned(people, frame, votes, shot)
  if (view) return view
  const found = byRule(people, frame, preferField)
  if (found.view !== 'plate') return found
  for (const p of people) p.role = 'player'
  return { view: 'field', people }
}
// An umpire standing near the camera must not take the place of a player.
function byRule(people, frame, preferField) {
  let players = people.filter((p) => !p.official)
  let found = arrange(players, frame, preferField)
  // From behind, a motionless pitcher in a plain dark jersey can pass for an
  // umpire. The complete battery at field level settles who he is.
  if (frame.sunlit && !preferField && !found.ground) {
    for (const p of people.filter((p) => p.official)) {
      const all = [...players, p]
      const trio = groundPlate([...all].sort(byHeight), frame)
      if (trio?.pitcher !== p) continue
      p.official = false
      for (const q of all) q.role = 'player'
      players = all
      found = arrange(all, frame, false)
      break
    }
  }
  if (!preferField && !found.ground) {
    const trio = behindFielder(people, frame)
    if (trio) {
      for (const p of people) p.role = 'player'
      trio.batter.official = trio.pitcher.official = false
      trio.pitcher.role = 'pitcher'
      trio.batter.role = 'batter'
      trio.catcher.role = 'catcher'
      return { view: 'plate', people: people.filter((p) => !p.official), ...trio, compressed: true, ground: true }
    }
  }
  // Real pitches had at most four more people half a batter's size in view.
  // A celebration or a mound visit offers any three as pitcher and batter.
  const { view, pitcher, batter, catcher } = found
  // Three people far larger than the pitcher stand in front of an infield view.
  if (view === 'plate' && pitcher && players.filter((p) => p.h > pitcher.h * 1.6).length >= 3) {
    for (const p of players) p.role = 'player'
    found = { people: players, view: 'field' }
  } else if (view === 'plate' && (batter || catcher) && !found.ground) {
    const size = batter?.h ?? catcher.h * 1.2
    const others = players.filter((p) => ![pitcher, batter, catcher].includes(p) && p.h > size * 0.5)
    if (others.length >= 6) {
      for (const p of players) p.role = 'player'
      found = { people: players, view: 'field' }
    }
  }
  return players.length === people.length ? found : { ...found, people }
}
// A camera at field level behind second base puts the pitcher and the batter on
// nearly the same line, with the crowd behind the netting just above their
// feet. Spectators outnumber the players there, so only size and level count.
// From just behind the mound the pitcher is larger and stands lower. The step
// from his feet to the batter's then stays a fixed share of the batter's height.
function groundPlate(bySize, frame) {
  const far = frame.clay >= 0.05 && frame.clay <= 0.2 && frame.grass >= 0.09 && frame.grass <= 0.32
  const near = frame.sunlit || (frame.clay >= 0.03 && frame.clay <= 0.2 && frame.grass >= 0.05 && frame.grass <= 0.4)
  // Bleached turf in low strips already proves the camera height. An amateur
  // game may have nobody behind the netting. Elsewhere a batter with the umpire
  // beside him looks like a pitcher and a batter, only far too close together.
  return (
    (far && groundTrio(bySize, false, 4, 0.08)) ||
    (near && groundTrio(bySize, true, frame.sunlit ? 0 : 3, frame.sunlit ? 0.06 : 0.15)) ||
    undefined
  )
}

// The low strips of a field-level view with a pitcher in front and somebody on
// home plate's level. Without a batter there, throws are warm-up or practice.
export function atGroundLevel(people, frame) {
  if (!frame.sunlit) return false
  return people.some(
    (p) =>
      p.h > height * 0.3 &&
      p.h < height * 0.6 &&
      bottom(p) > height * 0.57 &&
      bottom(p) < height * 0.985 &&
      people.some(
        (q) =>
          q.h > p.h * 0.3 &&
          q.h < p.h * 0.8 &&
          bottom(q) < bottom(p) - 1 &&
          bottom(q) > bottom(p) - height * 0.1 &&
          Math.abs(center(q).x - center(p).x) > width * 0.08
      )
  )
}

// From field level an infielder close to the camera, cut off by the lower edge,
// is the largest person. The battery stands behind him on one flat line.
function behindFielder(people, frame) {
  if (frame.clay < 0.26 || frame.grass > 0.15) return
  const cut = (p) => bottom(p) > height * 0.985
  if (!people.some((p) => cut(p) && p.h > height * 0.35 && p.h < height * 0.7)) return
  const line = people.filter((p) => !cut(p) && bottom(p) > height * 0.7 && bottom(p) < height * 0.9).sort(byHeight)
  for (const pitcher of line) {
    if (pitcher.h < height * 0.21 || pitcher.h > height * 0.45) continue
    const px = center(pitcher).x
    if (Math.abs(px - width / 2) > width * 0.34) continue
    for (const batter of line) {
      const gap = Math.abs(center(batter).x - px)
      if (batter === pitcher || batter.h < height * 0.21 || gap < width * 0.15 || gap > width * 0.45) continue
      if (Math.abs(bottom(batter) - bottom(pitcher)) > height * 0.045) continue
      if (pitcher.h < batter.h * 0.85 || pitcher.h > batter.h * 1.4) continue
      const catcher = line.find((p) => {
        const dx = Math.abs(center(p).x - center(batter).x)
        return (
          p.h > batter.h * 0.5 &&
          p.h < batter.h * 0.85 &&
          Math.abs(bottom(p) - bottom(batter)) <= height * 0.026 &&
          dx > batter.h * 0.2 &&
          dx < batter.h * 0.85 &&
          crouch(p) > 0.2
        )
      })
      if (catcher) return { pitcher, batter, catcher }
    }
  }
}

function groundTrio(bySize, near, crowdMin, gapMin) {
  for (const pitcher of bySize) {
    const foot = bottom(pitcher)
    const px = center(pitcher).x
    if (pitcher.h < height * 0.21 || pitcher.h > height * 0.56) continue
    if (foot < height * 0.57 || foot > height * (near ? 0.985 : 0.79)) continue
    if (Math.abs(px - width / 2) > width * (near ? 0.34 : 0.31)) continue
    const level = bySize.filter(
      (p) => p !== pitcher && bottom(p) < foot - 1 && bottom(p) > foot - height * (near ? 0.1 : 0.075)
    )
    // The next hitter or a coach may wait there too and be the taller one.
    for (const batter of near ? level.slice(0, 4) : level.slice(0, 1)) {
      if (batter.h < height * (near ? 0.19 : 0.24)) continue
      const step = foot - bottom(batter)
      if (near ? step < batter.h * 0.1 || step > batter.h * 0.29 : step > height * 0.05) continue
      if (pitcher.h < batter.h * 0.85 || pitcher.h > batter.h * (near ? 1.8 : 1.6)) continue
      const gap = Math.abs(center(batter).x - px)
      if (gap < width * gapMin || gap > width * (near ? 0.62 : 0.36)) continue
      const catcher = level
        .filter((p) => {
          const dx = Math.abs(center(p).x - center(batter).x)
          return (
            p !== batter &&
            p.h > batter.h * 0.5 &&
            p.h < batter.h * 0.85 &&
            Math.abs(bottom(p) - bottom(batter)) <= height * 0.026 &&
            dx > batter.h * 0.2 &&
            dx < batter.h * 0.85 &&
            Math.abs(center(p).x - px) > width * 0.08
          )
        })
        .sort((a, b) => crouch(b) - crouch(a))[0]
      if (!catcher) continue
      const crowd = bySize.filter(
        (p) => ![pitcher, batter, catcher].includes(p) && p.h < batter.h && bottom(p) < bottom(batter)
      )
      // Without a crowd a squatting catcher will do, but only for a wide lane.
      // A normal broadcast from an empty park also shows him, much closer.
      if (crowd.length >= crowdMin || (near && gap >= width * 0.4 && crouch(catcher) > 0.2)) return { pitcher, batter, catcher }
    }
  }
}

function arrange(people, frame, preferField) {
  const bySize = [...people].sort(byHeight)
  const empty = { people, view: 'other' }
  if (!frame.field) return empty
  if (preferField) return { view: 'field', people }
  // A side or a wide shot can include a near umpire. Pair the two people
  // at home plate first, then find the pitcher on the same baseline.
  if (frame.clay > 0.26 && frame.grass < 0.15) {
    const catcher = bySize.find(
      (p) =>
        p.h < height * 0.29 &&
        p.h > 65 &&
        bottom(p) > height * 0.58 &&
        bottom(p) < height * 0.84 &&
        Math.abs(center(p).x - width / 2) < width * 0.27
    )
    const batter =
      catcher &&
      bySize.find(
        (p) =>
          p.h > catcher.h * 1.24 &&
          p.h > 132 &&
          Math.abs(bottom(p) - bottom(catcher)) < 46 &&
          Math.abs(center(p).x - center(catcher).x) < 156 &&
          Math.abs(center(p).x - center(catcher).x) > 39
      )
    if (catcher && batter) {
      const pitcher = bySize.find(
        (p) =>
          p.h > 120 &&
          Math.abs(bottom(p) - bottom(catcher)) < 73 &&
          Math.abs(center(p).x - center(catcher).x) > width * 0.28
      )
      if (pitcher) pitcher.role = 'pitcher'
      catcher.role = 'catcher'
      batter.role = 'batter'
      return { view: 'plate', people, pitcher, batter, catcher }
    }
  }
  const ground = groundPlate(bySize, frame)
  if (ground) {
    ground.pitcher.role = 'pitcher'
    ground.batter.role = 'batter'
    ground.catcher.role = 'catcher'
    return { view: 'plate', people, ...ground, compressed: true, ground: true }
  }
  // Test the complete group before considering a lone near player. In
  // stretch position the pitcher often sits higher and a runner leading off
  // second can be the largest person on screen.
  // Long lenses compress the distance from the mound to home. A shallower
  // baseline is safe only with a separate, shorter person beside the hitter,
  // a clear throwing lane and a visible strip of both turf and dirt.
  if (frame.clay > 0.03 && frame.grass > 0.04 && frame.clay + frame.grass < 0.55) {
    for (const pitcher of bySize) {
      if (pitcher.h <= 115 || bottom(pitcher) < height * 0.64 || bottom(pitcher) > height * 0.84) continue
      const px = center(pitcher).x
      if (Math.abs(px - width / 2) > width * 0.23 || pitcher.h > height * 0.52) continue
      const rear = bySize.filter((p) => {
        const depth = bottom(pitcher) - bottom(p)
        return (
          p !== pitcher &&
          depth >= height * 0.036 &&
          depth <= height * 0.16 &&
          bottom(p) > height * 0.52 &&
          bottom(p) < height * 0.8 &&
          Math.abs(center(p).x - width / 2) < width * 0.29
        )
      })
      const pair = platePair(rear)
      if (!pair) continue
      const { catcher, batter } = pair
      const lane = center(catcher).x - px
      const gap = center(batter).x - px
      if (
        Math.abs(lane) < width * 0.079 ||
        Math.abs(lane) > width * 0.315 ||
        Math.abs(gap) < width * 0.075 ||
        lane * gap <= 0 ||
        batter.h < height * 0.22 ||
        pitcher.h < batter.h * 0.68 ||
        pitcher.h > batter.h * 1.79 ||
        Math.abs(bottom(batter) - bottom(catcher)) > height * 0.044 ||
        (catcher.h > batter.h * 0.92 && crouch(catcher) < 0.2)
      )
        continue
      pitcher.role = 'pitcher'
      batter.role = 'batter'
      catcher.role = 'catcher'
      return { view: 'plate', people, pitcher, batter, catcher, compressed: true }
    }
  }
  // A camera placed high in the stand shows the mound just below the middle
  // and home plate above it. The usual baselines would call that a field shot.
  // Every size and spacing is therefore checked against the batter instead.
  if (frame.clay > 0.03 && frame.grass > 0.14 && frame.clay + frame.grass < 0.8) {
    for (const pitcher of bySize) {
      const foot = bottom(pitcher)
      if (pitcher.h <= 115 || pitcher.h > height * 0.45 || foot < height * 0.58 || foot > height * 0.76)
        continue
      if (Math.abs(center(pitcher).x - width / 2) > width * 0.27) continue
      const pair = platePair(
        bySize.filter(
          (p) =>
            p !== pitcher &&
            bottom(p) > height * 0.36 &&
            bottom(p) <= height * 0.48 &&
            foot - bottom(p) > height * 0.16 &&
            foot - bottom(p) < height * 0.34
        )
      )
      if (!pair) continue
      const { catcher, batter } = pair
      const lane = center(catcher).x - center(pitcher).x
      const gap = center(batter).x - center(pitcher).x
      if (
        lane * gap <= 0 ||
        Math.abs(lane) < width * 0.079 ||
        Math.abs(lane) > width * 0.35 ||
        Math.abs(gap) < width * 0.075 ||
        catcher.h > batter.h * 0.86 ||
        pitcher.h < batter.h ||
        pitcher.h > batter.h * 1.79
      )
        continue
      pitcher.role = 'pitcher'
      batter.role = 'batter'
      catcher.role = 'catcher'
      return { view: 'plate', people, pitcher, batter, catcher }
    }
  }
  const near = bySize.filter(
    (p) => bottom(p) > height * 0.71 && p.h > 115 && center(p).x > width * 0.11 && center(p).x < width * 0.89
  )
  for (const pitcher of near) {
    // A runner close to the lens can enter from the edge of the frame
    // while the actual pitcher and hitter remain in the central corridor.
    if (Math.abs(center(pitcher).x - width / 2) > width * 0.31 && distantPair(people, frame)) continue
    // A runner or a coach cut off by the lower edge is closer than the mound.
    // With a taller person standing between them and home, that is the pitcher.
    if (
      bottom(pitcher) >= height - 3 &&
      bySize.some(
        (p) =>
          p.h > pitcher.h &&
          bottom(p) > height * 0.71 &&
          bottom(p) < height * 0.88 &&
          Math.abs(center(p).x - width / 2) < width * 0.31
      )
    )
      continue
    const back = bySize.filter(
      (p) =>
        p !== pitcher &&
        bottom(p) < bottom(pitcher) - 0.105 * height &&
        bottom(p) > 0.45 * height &&
        bottom(p) < 0.82 * height &&
        Math.abs(center(p).x - width / 2) < width * 0.3
    )
    const pair = platePair(back)
    const catcher =
      pair?.catcher ??
      back
        .filter((p) => p.h > 69 && Math.abs(center(p).x - width / 2) < width * 0.125)
        .sort((a, b) => Math.abs(center(a).x - width / 2) - Math.abs(center(b).x - width / 2))[0]
    const batter =
      pair?.batter ??
      back.find(
        (p) => p !== catcher && p.h >= 126 && (!catcher || Math.abs(center(p).x - center(catcher).x) > 47)
      )
    // Home plate has one level. Someone twice the catcher's size standing far
    // below is on another part of the field.
    if (
      !pair &&
      catcher &&
      batter &&
      batter.h > catcher.h * 2 &&
      Math.abs(bottom(batter) - bottom(catcher)) > batter.h * 0.35
    )
      continue
    // A catcher crouches. The tallest of three upright people is not one.
    if (
      !pair &&
      catcher &&
      batter &&
      catcher.h >= Math.max(batter.h, pitcher.h) &&
      crouch(catcher) < 0.2
    )
      continue
    // The pitcher is closer to the camera than the catcher. Someone who looks
    // much smaller is a passer-by below two people in a close shot.
    if (catcher && pitcher.h < catcher.h * 0.7) continue
    // A side view may include a runner and a first baseman on a distant
    // baseline, both standing. Do not put them in the batter's box.
    if (
      !pair &&
      catcher &&
      batter &&
      frame.grass + frame.clay > 0.66 &&
      Math.abs(center(catcher).x - center(batter).x) > width * 0.24 &&
      bottom(pitcher) - Math.max(bottom(batter), bottom(catcher)) > height * 0.27
    ) {
      pitcher.role = 'mound'
      return { view: 'mound', people, pitcher }
    }
    // A second-base umpire or a lead-off runner can cover the bottom of
    // the image. The other two upright players are the actual pitcher and
    // hitter, too far apart to be the usual catcher/hitter pair. Passing
    // this layout to detail detection recovers a partially hidden catcher.
    if (
      !pair &&
      catcher &&
      batter &&
      bottom(pitcher) > height * 0.855 &&
      Math.abs(center(catcher).x - center(batter).x) > width * 0.205 &&
      distantPair(people, frame)
    )
      continue
    if (
      (catcher && batter) ||
      (catcher && pitcher.h > 164 && pitcher.h > catcher.h * 1.48 && !preferField && frame.grass < 0.48)
    ) {
      pitcher.role = 'pitcher'
      if (batter) batter.role = 'batter'
      if (catcher) catcher.role = 'catcher'
      return { view: 'plate', people, pitcher, batter, catcher }
    }
  }
  const main = bySize.find(
    (p) => center(p).x > width * 0.17 && center(p).x < width * 0.83 && bottom(p) > height * 0.54
  )
  if (
    !preferField &&
    main &&
    main.h >= height * 0.21 &&
    frame.clay > 0.02 &&
    frame.grass > 0.14 &&
    // A wide infield with several distant defenders can put a thrower at
    // the bottom of the picture, in the usual position of a lone pitcher.
    (main.h > height * 0.4 || bySize.filter((p) => p.h > main.h * 0.45).length <= 2) &&
    !bySize.some((p) => p !== main && p.h > main.h * 0.68 && bottom(p) > height * 0.48)
  ) {
    main.role = 'mound'
    return { view: 'mound', people, pitcher: main }
  }
  return { view: 'field', people }
}

export function measure(p, frame) {
  const head = joint(p, 0) || { x: center(p).x, y: p.y + p.h * 0.12 }
  const wrists = midpoint(p, 9, 10)
  const shoulder = midpoint(p, 5, 6)
  const hip = midpoint(p, 11, 12)
  const left = joint(p, 9),
    right = joint(p, 10)
  const legs = difference(joint(p, 13), joint(p, 14), 'y')
  const ankles = difference(joint(p, 15), joint(p, 16), 'y')
  const stride = difference(joint(p, 15), joint(p, 16), 'x')
  const lean = hip && shoulder ? Math.abs(hip.x - shoulder.x) / p.h : 0
  const c = center(p)
  return {
    ms: frame.ms,
    id: p.id,
    role: p.role,
    x: Math.round(c.x),
    y: Math.round(c.y),
    u: c.x - frame.shift.x,
    v: c.y - frame.shift.y,
    joints: p.joints
      .slice(5)
      .flatMap((q) => (q.c >= 0.22 ? [Math.min(width - 1, q.x), Math.min(height - 1, q.y)] : [-1, -1])),
    w: p.w,
    h: p.h,
    head: head.y,
    headX: head.x,
    neck: shoulder?.y ?? p.y + p.h * 0.22,
    hands: wrists && { x: wrists.x - c.x, y: wrists.y - c.y },
    both: !!(left && right),
    lift: Math.max(legs, ankles) / p.h,
    stride: stride / p.h,
    lean,
    reach: left && right ? dist(left, right) / p.h : 0
  }
}
