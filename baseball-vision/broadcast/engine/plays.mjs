import { BoxWalk } from './box-walk.mjs'
import { FirstCall } from './first-call.mjs'
import { firstArea } from '../public/base-signal.mjs'
import { Dive } from './slide.mjs'
import { SecondBase } from './second.mjs'
import { WideMound, repeatedMound } from './wide-mound.mjs'
import { Backstop } from './backstop.mjs'
import { BallTracks } from './ball-net.mjs'
import { RoleVotes } from './role-net.mjs'
import { umpirePose, timeSignal } from './umpire.mjs'
import { tailHorizon } from '../public/pitcher-tail.mjs'
import { ballLimit, fieldBallLimit } from '../public/flight-limit.mjs'
import { afterCameraCut, validWindow } from '../public/plate-window.mjs'
import { StrikeView, wideStride } from './strike.mjs'
import { ZonePanel, zoneLayout } from './zone-panel.mjs'
import { CallBanner } from './call-banner.mjs'
import { PlateStamp } from './plate-stamp.mjs'
import { frontalTail } from './plate-arrival.mjs'
import { BatterMotion } from './swing.mjs'
import { heldBat } from './bunt.mjs'
import { jerseyReadings, continuePitcher } from './jersey.mjs'
import { FieldNumbers } from './field-number.mjs'
import { UniformTracker } from './uniform.mjs'
import { PanBall } from './pan-ball.mjs'
import { sideExtension, deliveryCenters } from './release.mjs'
import {
  ActorTracks,
  joint,
  bottom,
  center,
  distantPair,
  atGroundLevel,
  foregroundPlate,
  lowCatcher,
  layout,
  measure,
  uprightPair,
  hiddenCatcher,
  crouchingBetween,
  recoverCatcher,
  steadyPair
} from './actors.mjs'
import { FrameSampler, width, height, dist, inspectField } from './field.mjs'
import { Flights, attachedTexture, followsBand } from './flights.mjs'
import { ReturnFlight } from './return-flight.mjs'
import { PlateFlights, steepPitch, deliveryArc } from './plate.mjs'
import { PlatePixels, platePixelTop } from './plate-pixels.mjs'
import { editedArc } from './edited-arc.mjs'
import { CameraFlights } from './camera-flights.mjs'
import { CloseUps } from './closeups.mjs'
import {
  FieldPlayers,
  firstStance,
  besideFirstThrow,
  extendStance,
  trackingStride,
  initialRun,
  compactRun,
  neighbourPair,
  besideFlight,
  riseWindow
} from './field-players.mjs'
import { continueField, FieldBall } from './field-ball.mjs'
import { finishPose } from './finish.mjs'
import { ZoomBases } from './zoom-bag.mjs'
import { DiamondTracker, firstPixel } from './diamond.mjs'

const peak = (values, fn) => Math.max(0, ...values.map(fn))
// A close pass over first can merge the fielder and runner into a
// single pose. Concentrate a second pass on that measured part of the
// diamond and retain the wide-frame detections outside it.
function firstCrop(fit) {
  const [x, y] = firstPixel(fit)
  const scale = fit[6] > 480 ? 0.56 : 0.44
  const left = Math.max(
    0,
    Math.min(Math.floor(width - 1 - width * scale), Math.round(x - width * scale * 0.59))
  )
  const top = Math.max(
    0,
    Math.min(Math.floor(height - 1 - height * scale), Math.round(y - height * scale * 0.69))
  )
  return { scale, left, top }
}

// Keep the original pixel for the video overlay. The separate pan lets a
// replay put the player and ball in the same shot-relative frame of reference.
function point({ ms, x, y, u, v, foot, pan, diamond }) {
  const p = { ms, x: Math.round(x), y: Math.round(y) }
  if (foot != null) p.foot = foot
  if (pan) p.pan = pan
  if (diamond) p.diamond = diamond
  if (Number.isFinite(u) && Number.isFinite(v)) {
    const dx = p.x - Math.round(u),
      dy = p.y - Math.round(v)
    if (dx || dy) p.pan = [dx, dy]
  }
  return p
}
const posePoint = (p) => ({ ...point(p), joints: p.joints })

// These are supporting observations, never additional swings or pitches.
// Follow a single associated person per role within this shot. A brief
// occlusion must not splice the umpire or another player onto that track.
function plateGroup(e, poses, history, pitcherId) {
  const found = new Map()
  for (const p of poses) {
    if (p.ms < e.shotStart || p.ms > e.endMs || p.ms < e.ms - 1700 || p.ms > e.ms + 650) continue
    if (!['pitcher', 'batter', 'catcher'].includes(p.role)) continue
    if (p.role === 'pitcher' && pitcherId != null && p.id !== pitcherId) continue
    const key = p.role + ':' + p.id
    if (!found.has(key)) found.set(key, [])
    found.get(key).push(p)
  }
  const group = {}
  const ids = new Set(pitcherId == null ? [] : [pitcherId])
  // Before the catcher crouches, a merged catcher/umpire can be taller
  // than the hitter. Prefer an unmistakable pair on the same baseline
  // at release over earlier ambiguous labels on those very same IDs.
  const clear = new Set()
  for (const c of poses) {
    if (c.role !== 'catcher' || c.ms < e.shotStart || c.ms > e.endMs || Math.abs(c.ms - e.ms) > 140) continue
    const b = poses.find((p) => p.ms === c.ms && p.role === 'batter' && p.id !== c.id)
    if (b && b.h >= 1.34 * c.h && Math.abs(b.y + b.h / 2 - c.y - c.h / 2) < 33 && Math.abs(b.x - c.x) > 40) {
      clear.add('catcher:' + c.id)
      clear.add('batter:' + b.id)
    }
  }
  const atRelease = (seen) =>
    seen.filter((p) => Math.abs(p.ms - e.ms) <= 320).length +
    (clear.has(seen[0].role + ':' + seen[0].id) ? 4 : 0)
  // Assign players who are visible at release before considering an
  // older catcher pose. Its ID may now belong to the upright hitter.
  const candidates = [...found.values()].sort((a, b) => atRelease(b) - atRelease(a) || b.length - a.length)
  for (const seen of candidates) {
    const { role, id } = seen[0]
    // A crouching catcher can disappear behind the batter at release.
    // Allow one extra pose interval only for a repeatedly observed ID.
    const span = seen.at(-1).ms - seen[0].ms
    const repeatedCrouch =
      role === 'catcher' &&
      span >= 90 &&
      seen.length >= 2 &&
      seen.slice(-2).every((p) => p.h < height * 0.26 && p.w > p.h * 0.52)
    const obscured = (role === 'catcher' || e.ball.length >= 5) && seen.length >= 3 && span >= 200
    // A tight shot can hide the crouch when the pitcher crosses the box.
    // Keep only a repeated track in this same shot and its real sample times.
    const behind = repeatedCrouch && e.signals.includes('zoneArc') && e.ball.length >= 7
    const nearRelease = behind ? 560 : obscured || repeatedCrouch ? 410 : 320
    if (seen.length < 2 || !seen.some((p) => Math.abs(p.ms - e.ms) <= nearRelease)) continue
    // A role may briefly be unknown when the players overlap. Only keep
    // actual joint detections near a previously identified pose on this ID.
    const extra =
      history
        .get(id)
        ?.filter(
          (p) =>
            p.role === 'player' &&
            !p.close &&
            p.ms >= e.shotStart &&
            p.ms <= e.endMs &&
            seen.some(
              (s) =>
                Math.abs(s.ms - p.ms) <= 320 &&
                Math.abs(s.h - p.h) <= s.h * 0.35 &&
                Math.hypot(s.u - p.u, s.v - p.v) <= s.h * 0.45
            )
        ) ?? []
    const path = [...seen, ...extra].sort((a, b) => a.ms - b.ms)
    if (role === 'pitcher') {
      if (pitcherId == null && (e.player.length || ids.has(id))) continue
      const byTime = new Map(e.player.map((p) => [p.ms, p]))
      for (const p of path) if (!byTime.has(p.ms)) byTime.set(p.ms, posePoint(p))
      e.player = [...byTime.values()].sort((a, b) => a.ms - b.ms).slice(-36)
    } else {
      if (ids.has(id) || group[role]) continue
      group[role] = path.slice(-36).map(posePoint)
    }
    e.startMs = Math.min(e.startMs, path[0].ms)
    ids.add(id)
  }
  if (group.batter || group.catcher) e.platePlayers = group
}
function nearPerson(p, people) {
  return people.some(
    (o) =>
      Math.hypot(
        Math.max(0, Math.abs(center(o).x - p.x) - o.w * 0.5),
        Math.max(0, Math.abs(center(o).y - p.y) - o.h * 0.5)
      ) < Math.max(45, o.h * 0.7)
  )
}

// Do not require a particular TV camera angle to report a measured path.
// Unassigned tracks need strong evidence, and do not count as pitches.
function clearFlight(f, people) {
  const ps = f.points,
    n = ps.length
  if (!people.length || n < 5 || f.distance < 26 || ps.at(-1).ms - ps[0].ms > 650) return false
  // During a fast pan, parallax can turn a stationary sign into a short
  // path. Require motion independent of the pan for unassigned flights.
  let pan = 0
  for (let i = 1; i < n; i++) {
    const a = ps[i - 1],
      b = ps[i]
    pan += Math.hypot(b.x - b.u - (a.x - a.u), b.y - b.v - (a.y - a.v))
  }
  if (pan > Math.max(14, 0.45 * f.distance)) return false
  const areas = ps.map((p) => p.area)
  if (Math.min(...areas) < 4 || Math.max(...areas) > 260 || Math.max(...areas) > Math.min(...areas) * 2.8)
    return false
  if (!nearPerson(ps[0], people) && !nearPerson(ps.at(-1), people)) return false
  if (ps.filter((p) => p.clear).length < n * 0.68 || ps.filter((p) => !p.inside).length < 2) return false
  if (ps.some((p) => p.w > 4 * p.h || p.h > 3 * p.w || p.quality < 0.55)) return false
  return (
    ps.reduce((sum, p) => sum + p.quality, 0) / n > 0.78 && f.distance > 3 * Math.sqrt(Math.min(...areas))
  )
}
function sharedPoints(a, b) {
  return a?.some((p) => b.some((q) => q.ms === p.ms && Math.abs(q.x - p.x) < 2 && Math.abs(q.y - p.y) < 2))
}

// A highlight editor can cut from a finished swing to another wind-up
// on the same camera. A changing ad behind home must not split the shot.
// Measure a simultaneous jump around both of the last observed bodies.
export function plateEdit(f, prior, deltas, pitcher, home, sampler) {
  if (
    !prior ||
    prior.view !== 'plate' ||
    !f.field ||
    !f.plateSetup ||
    !pitcher ||
    !home ||
    f.ms - prior.ms < 980 ||
    f.ms - prior.ms > 3200 ||
    f.ms - pitcher.ms > 500 ||
    f.ms - home.ms > 500 ||
    Math.abs(pitcher.x - home.x) < 138 ||
    Math.abs(f.dx) + Math.abs(f.dy) > 2 ||
    f.delta < 11.5 ||
    f.moving < 0.142 ||
    deltas.length < 5 ||
    deltas.slice(-4).some((d) => d > 10 || d * 2.05 >= f.delta)
  )
    return false
  const changed = (p, span) => {
    let n = 0,
      shift = 0,
      bright = 0,
      dark = 0
    const x0 = Math.max(4, Math.round(p.x) - span),
      x1 = Math.min(width - 4, x0 + span * 2)
    const y0 = Math.max(130, Math.round(p.y) - 86),
      y1 = Math.min(433, y0 + 167)
    for (let y = y0; y < y1; y += 4)
      for (let x = x0; x < x1; x += 4) {
        const k = y * width + x,
          d = sampler.previous[k] - sampler.gray[k]
        ++n
        if (d > 40) ++bright
        if (d < -40) ++dark
        shift += Math.abs(d)
      }
    return shift > 17 * n && Math.min(bright, dark) > n * 0.033 && bright + dark > n * 0.123
  }
  return changed(pitcher, 86) && changed(home, 115)
}

// After a cut, a news edit can return directly to the same center-field
// camera. Require the full depth arrangement before ending the field hold.
// A lone thrower, a runner or a distant infield group is insufficient.
function returnsToPlate({ view, pitcher, catcher, batter, compressed }, frame) {
  if (view !== 'plate' || !pitcher || !catcher || !batter || frame.grass + frame.clay > 0.65) return false
  const home = center(catcher),
    arm = center(pitcher)
  return (
    pitcher.h > height * 0.27 &&
    batter.h > height * 0.24 &&
    catcher.h > height * 0.14 &&
    Math.abs(home.x - width / 2) < width * (batter.h > catcher.h * 1.32 ? 0.225 : 0.17) &&
    Math.abs(arm.x - home.x) < width * ((frame.plateSetup ?? frame.plateBands) ? 0.39 : 0.31) &&
    Math.abs(arm.x - home.x) > width * 0.055 &&
    Math.abs(center(batter).x - home.x) < width * 0.19 &&
    Math.abs(bottom(batter) - bottom(catcher)) < height * 0.077 &&
    bottom(pitcher) - Math.max(bottom(catcher), bottom(batter)) > height * (compressed ? 0.05 : 0.13)
  )
}

// Two upright silhouettes on a wide, darkened plate view may be all
// that the normal zoom can segment. Inspect a tighter crop independently.
// Add only one distinct, shorter body on the hitter's baseline.
export async function recoverReceiver(zoom, frame, detail) {
  if (zoom.length < 2 || zoom.length > 4 || !frame.plateSetup || frame.plateBands) return
  const front = zoom.filter((p) => bottom(p) > height * 0.8 && p.h > height * 0.28)
  if (front.length !== 1) return
  const pitcher = front[0],
    arm = center(pitcher).x
  const rear = zoom.filter(
    (p) =>
      p !== pitcher &&
      p.h >= height * 0.355 &&
      bottom(p) > height * 0.56 &&
      bottom(p) < height * 0.76 &&
      bottom(pitcher) - bottom(p) > 68 &&
      Math.abs(arm - center(p).x) > width * 0.25
  )
  const hitter = rear.sort((a, b) => b.h - a.h)[0]
  if (!hitter) return
  const x = center(hitter).x,
    sign = Math.sign(x - arm),
    scale = 0.42
  const left = Math.max(
    8,
    Math.min(width - 8 - Math.ceil(scale * width), Math.round(x - scale * width * 0.5 - sign * 65))
  )
  const top = Math.max(
    8,
    Math.min(height - 8 - Math.ceil(scale * height), Math.round(bottom(hitter) - scale * height + 13))
  )
  for (const crop of [
    { scale, left, top },
    {
      scale: 0.36,
      left: Math.max(8, Math.min(602, Math.round(x - 173 - sign * 93))),
      top: Math.max(8, Math.min(329, Math.round(bottom(hitter) - 187)))
    }
  ]) {
    const close = await detail(crop)
    const targets = close.filter((p) => {
      const gap = sign * (x - center(p).x)
      return (
        gap > 68 &&
        gap < 171 &&
        p.h < hitter.h * 0.835 &&
        p.h > hitter.h * 0.415 &&
        p.w > 0.435 * p.h &&
        Math.abs(bottom(p) - bottom(hitter)) < 29 &&
        Math.abs(center(p).x - arm) > width * 0.18 &&
        joint(p, 5) &&
        joint(p, 6) &&
        !zoom.some((q) => Math.abs(center(p).x - center(q).x) < 40)
      )
    })
    if (targets.length > 1) return
    if (!targets.length) continue
    const group = [pitcher, hitter, targets[0]]
    const trio = layout(
      group.map((p) => ({ ...p })),
      frame
    )
    if (returnsToPlate(trio, frame) && trio.catcher?.x === targets[0].x) return group
  }
}

// A very short replay may not contain enough pose samples to compare the
// wind-up. A second rendering of the same measured path is not a new pitch.
function repeatsFlight(points, previous) {
  if (!points || !previous || Math.min(points.length, previous.length) < 5) return false
  for (let start = 0; start <= previous.length - 5; start++) {
    let total = 0
    for (let i = 0; i < 5; i++) total += dist(points[i], previous[i + start])
    if (total <= 9) return true
  }
  return false
}

// Use the wrist at the start of the flight, not whoever happens to be
// standing near the ball when a later frame confirms the track.
function leavesHand(points, history) {
  const first = points[0],
    end = points.at(-1)
  return history.some((h) => {
    if (Math.abs(h.ms - first.ms) > 85) return false
    for (const j of [8, 10]) {
      if (h.joints[j] < 0) continue
      const u = h.joints[j] + h.u - h.x,
        v = h.joints[j + 1] + h.v - h.y
      const start = Math.hypot(first.u - u, first.v - v)
      if (start < Math.max(13, Math.min(46, h.h * 0.34)) && Math.hypot(end.u - u, end.v - v) > start + 64)
        return true
    }
    return false
  })
}

function isThrow(camera, paths, histories) {
  if (camera.points.length < 5) return false
  const corroborated = paths.find(
    ({ points: ps }) =>
      ps.filter((p) => p.clear && camera.points.some((q) => q.ms === p.ms && dist(p, q) < 5)).length >= 2
  )
  if (!corroborated || Math.max(camera.distance, corroborated.distance) < 95) return false
  const lead = camera.points[0].ms - corroborated.points[0].ms
  for (const history of histories.values()) {
    if (leavesHand(camera.points, history)) return true
    if (lead > 0 && lead < 95 && leavesHand(corroborated.points, history)) return true
  }
  return false
}

// A white cap logo or belt buckle can move smoothly against a dark stand.
// Match the head and torso at actual pose timestamps, not stale player boxes.
// During a wind-up the ball travels a long way inside the hand.
export function heldBall(points, histories) {
  let near = 0,
    seen = 0
  for (const p of points) {
    let gap = Infinity
    for (const history of histories.values())
      for (const h of history) {
        if (Math.abs(h.ms - p.ms) > 50) continue
        for (const j of [8, 10])
          if (h.joints[j] >= 0)
            gap = Math.min(gap, Math.hypot(p.x - h.joints[j], p.y - h.joints[j + 1]) / Math.max(60, h.h))
      }
    if (gap === Infinity) continue
    seen++
    if (gap < 0.16) near++
  }
  return seen > 0 && near >= seen * 0.6
}
function followsPlayer(points, histories) {
  const from = points[0].ms,
    to = points.at(-1).ms
  for (const history of histories.values()) {
    let head, body
    const shoulders = []
    function movesTogether(prior, p, dx, dy) {
      if (!prior || prior.p.ms - p.ms < 75) return false
      const travel = dist(p, prior.p)
      return travel > 14 && Math.hypot(dx - prior.dx, dy - prior.dy) < travel * 0.48
    }
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i]
      if (h.ms < from) break
      if (h.ms > to) continue
      const p = points.find((a) => a.ms === h.ms)
      if (!p) continue
      // A patch on a sleeve can move much farther than the torso center
      // during a zoom. Check its displacement relative to each shoulder.
      for (const j of [0, 2]) {
        if (!h.joints || h.joints[j] < 0) continue
        const dx = p.x - h.joints[j],
          dy = p.y - h.joints[j + 1]
        if (Math.hypot(dx, dy) > Math.min(55, h.h * 0.12)) continue
        if (movesTogether(shoulders[j], p, dx, dy)) return true
        shoulders[j] ??= { p, dx, dy }
      }
      const dx = p.x - h.headX,
        dy = p.y - h.head
      const radius = Math.max(12, Math.min(36, h.h * 0.145))
      if (Math.hypot(dx, dy) <= radius) {
        if (movesTogether(head, p, dx, dy)) return true
        head ??= { dx, dy, p }
      }
      const x = p.x - h.x,
        y = p.y - h.y
      if (Math.abs(x) < h.w * 0.5 + 5 && Math.abs(y) < h.h * 0.5 + 5) {
        if (movesTogether(body, p, x, y)) return true
        body ??= { dx: x, dy: y, p }
      }
    }
  }
  return false
}

// In a one-player shot there is no batter or plate to disambiguate a
// bend. Require an observed upper body and reject a hand reaching a foot
// as the shoulders drop below the hips. Keep measured flights independent.
export function groundReach(track) {
  const end = track.at(-1)
  if (!end || end.role !== 'mound') return false
  const prior = track.filter((q) => end.ms - q.ms <= 770)
  if (prior.length < 4) return false
  const cropped = prior.filter(
    ({ joints: j, h, y }) =>
      j &&
      y - h / 2 < 0.055 * h &&
      j[13] > 0 &&
      j[15] > 0 &&
      Math.max(j[13], j[15]) < h * 0.285 &&
      (Math.max(j[1], j[3]) < h * 0.06 || Math.min(j[1], j[3]) > Math.max(j[13], j[15]))
  )
  if (cropped.length >= prior.length * 0.65) return true
  for (const p of prior) {
    const j = p.joints
    if (!j || [0, 2, 12, 14].some((i) => j[i] < 0) || j[1] + j[3] - j[13] - j[15] < 0.045 * p.h) continue
    for (const arm of [8, 10])
      for (const foot of [20, 22]) {
        if (j[arm] < 0 || j[foot] < 0 || j[arm + 1] < Math.max(j[13], j[15]) + 0.27 * p.h) continue
        if (Math.hypot(j[arm] - j[foot], j[arm + 1] - j[foot + 1]) < p.h * 0.21) return true
      }
  }
  return false
}
export function pitchMotion(track) {
  if (track.length < 4 || track.at(-1).ms - track[0].ms < 315) return
  const p = track.at(-1)
  const set = track.filter((a) => p.ms - a.ms >= 220 && a.w / a.h < 0.64 && a.lean < 0.12)
  if (!set.length) return
  const stance = set.reduce((a, b) => (a.h > b.h ? a : b))
  // A cropped walk past the camera and a fielder bending to pick up the
  // ball both look like a head drop. A lone thrower also needs a release.
  if (
    p.role === 'mound' &&
    (stance.y - stance.h / 2 < 3 ||
      !track.slice(-7).some((a) => a.hands && a.hands.y < -a.h * 0.065) ||
      (Math.abs(p.x - p.u - stance.x + stance.u) > p.h * 0.5 && p.h < stance.h * 0.78))
  )
    return
  // Both hands reaching the foot together is a pickup, not a follow-through.
  if (
    p.both &&
    p.hands?.y > p.h * 0.22 &&
    p.reach < 0.25 &&
    track.slice(-4).filter((a) => a.both && a.hands?.y > a.h * 0.15 && a.reach < 0.25).length >= 2
  )
    return
  const drop = (p.head - stance.head) / stance.h
  // Walking away from home plate or bending over with both hands down
  // also lowers the head and spreads the feet. Require at least one
  // possible throwing arm if every wrist was visible through the drop.
  const recent = track.filter((a) => p.ms - a.ms <= 590)
  if (
    recent.length >= 4 &&
    p.ms - recent[0].ms >= 350 &&
    recent.every(
      (a) =>
        a.both &&
        a.joints[9] > a.neck + a.h * 0.1 &&
        a.joints[11] > a.neck + a.h * 0.1 &&
        a.lift < 0.27 &&
        a.stride < 0.45
    )
  )
    return
  // A deep bend with feet planted can expand the body box as much
  // as a stride. Only reject when both ankles stayed in view.
  if (
    recent.length >= 4 &&
    p.ms - recent[0].ms >= 280 &&
    recent.every((a) => a.joints[20] >= 0 && a.joints[22] >= 0 && a.stride < 0.23 && a.lift < 0.11) &&
    recent.some((a) => a.lean > 0.26)
  )
    return
  if (
    p.role === 'mound' &&
    recent.length >= 4 &&
    p.ms - recent[0].ms >= 350 &&
    recent.every((a) => a.joints[9] >= a.neck + a.h * 0.055 && a.joints[11] >= a.neck + a.h * 0.055)
  )
    return
  // A pitcher leaving through the lower edge shrinks without bending, and
  // grows again when the camera comes back.
  if (track.some((a) => p.ms - a.ms <= 1200 && a.y + a.h / 2 > height - 4 && a.h < stance.h * 0.55)) return
  const lift = peak(set, (a) => a.lift) > 0.125
  const arm = peak(track.slice(-7), (a) => a.reach) > 0.34
  const stride =
    peak(track.slice(-7), (a) => a.stride) > 0.48 || peak(track.slice(-5), (a) => a.w / a.h) > 0.84
  const finish = drop > 0.255 || (drop > 0.16 && (p.lean > 0.085 || (stride && p.h < stance.h * 0.83)))
  if (!finish || !((lift && arm) || (stride && (arm || lift || p.lean > 0.12))) || groundReach(track)) return
  return [lift && 'legLift', arm && 'arms', stride && 'stride', 'followThrough'].filter(Boolean)
}

// A practice waggle can generate an oblique white track at the plate while
// the pitcher is still set. Only veto it with several clear, steady poses.
function pitcherStill(track, flight, compressed) {
  const first = flight.points[0],
    end = flight.points.at(-1),
    firstMs = first.ms
  const set = track.filter((a) => a.ms >= firstMs - 600 && a.ms <= firstMs + 450)
  if (
    set.length &&
    set.length <= 3 &&
    set.every((a) => a.reach < 0.38 && a.stride < 0.33 && a.lift < 0.14 && a.lean < 0.13) &&
    dist(first, end) < 36 &&
    end.ms - firstMs >= 120
  )
    return true
  // An edge-of-frame fielder and a long level relay can briefly line up
  // with the plate. Neither is evidence of a pitch from the mound.
  if (
    set.length &&
    set.length <= 3 &&
    Math.abs(first.x - end.x) > width * 0.26 &&
    Math.abs(first.y - end.y) < height * 0.05 &&
    set.every((a) => Math.abs(a.x - width / 2) > width * 0.19 && a.lean < 0.1 && a.reach < 0.32)
  )
    return true
  if (
    set.length >= 4 &&
    set.at(-1).ms - set[0].ms >= 280 &&
    set.at(-1).ms >= firstMs &&
    set.every((a) => a.joints[1] >= 0 || a.joints[3] >= 0)
  ) {
    const h = Math.max(...set.map((p) => p.h))
    const travel = (f) => Math.max(...set.map(f)) - Math.min(...set.map(f))
    // A walking pitcher may move sideways while the catcher returns the
    // ball. Check for a shoulder drop or extension, not simply translation.
    if (
      travel((a) => a.neck + a.v - a.y) < h * 0.078 &&
      travel((a) => a.head + a.v - a.y) < h * 0.15 &&
      set.every((a) => a.lean < 0.115 && a.stride < 0.4 && a.lift < 0.14) &&
      (set.every((a) => a.reach < 0.55) || travel((a) => a.neck + a.v - a.y) < h * 0.048)
    )
      return true
  }
  // An upright runner walking across the foreground occasionally becomes
  // the nearest person to the catcher. Demand a change of throwing pose
  // when the entire crossing has little lean or stride extension.
  if (
    set.length >= 6 &&
    Math.abs(set.at(-1).u - set[0].u) > 0.5 * set[0].h &&
    set.every((p) => p.w < 0.56 * p.h && p.lean < 0.07 && p.stride < 0.26 && p.lift < 0.18)
  )
    return true
  const crossing = track.filter((p) => p.ms >= firstMs - 1050 && p.ms <= firstMs + 320)
  if (
    crossing.length >= 7 &&
    crossing.every((p) => p.lean < 0.08 && p.h > height * 0.4) &&
    Math.abs(crossing.at(-1).u - crossing[0].u) > crossing[0].h * 0.51
  )
    return true
  if (first.y > height * 0.72 && end.y > height * 0.72 && Math.abs(end.y - first.y) < 0.025 * height)
    return true
  if (!compressed) return false
  const poses = track.filter(
    (a) =>
      a.ms >= firstMs - 400 &&
      a.ms <= firstMs + 400 &&
      a.joints[1] >= 0 &&
      a.joints[3] >= 0 &&
      a.joints[13] >= 0 &&
      a.joints[15] >= 0
  )
  if (poses.length < 4 || poses.at(-1).ms - poses[0].ms < 280 || poses.at(-1).ms < firstMs) return false
  const h = poses[0].h
  const range = (field) => Math.max(...poses.map(field)) - Math.min(...poses.map(field))
  return (
    range((a) => a.neck + a.v - a.y) < h * 0.065 &&
    range((a) => a.u) < h * 0.1 &&
    range((a) => a.h) < h * 0.095 &&
    poses.every((a) => a.reach < 0.4 && a.lean < 0.18 && a.stride < 0.32)
  )
}

// Without a throwing motion the path itself has to begin at the mound. A ball
// from far behind the pitcher is a relay; one from halfway home is a return
// throw or a passing object. These signals have a check of their own, most of
// them because they only claim the end of the path.
const seenLate = new Set(['zoneArc', 'lateArrival', 'cutArrival', 'fallingBall', 'learnedBall', 'awayFromHand'])
export function awayFromMound(track, points, checked = false) {
  const [first, end] = [points[0], points.at(-1)]
  const poses = track.filter((p) => Math.abs(p.ms - first.ms) <= 300 && p.h)
  if (!poses.length) return false
  const p = poses.reduce((a, b) => (Math.abs(b.ms - first.ms) < Math.abs(a.ms - first.ms) ? b : a))
  const h = Math.max(...poses.map((p) => p.h))
  const dx = end.x - first.x
  // A path straight away from the camera has no side to be behind.
  const gap = Math.abs(dx) < 20 ? Math.abs(first.x - p.x) : (first.x - p.x) * Math.sign(dx)
  // A few points say little about a flight. Unless its shape was checked
  // already, they have to start closer to the hand.
  return gap < -0.3 * h || gap > (points.length < 7 && !checked ? 0.8 : 0.95) * h
}

export const motionOnly = ({ ball, signals }) =>
  !ball.length && signals.includes('followThrough') && !signals.includes('legLift') && !signals.includes('backstop')

// Without a throwing motion, the path itself has to look like a delivery.
export function notDelivered(track, points, { ground, pitcher, batter, catcher, people = [] }, low = ground) {
  const start = points[0],
    end = points.at(-1)
  // Three steps can line up by chance among the crowd behind a low camera.
  if (low && points.length < 5) return true
  // Nor does a pitch start far above the pitcher's cap.
  if (low && pitcher && start.y < pitcher.y - 0.35 * pitcher.h) return true
  // From field level a pitch leaves the hand at shoulder height. A ball that
  // first shows beside the legs is being returned or rolled.
  if (ground && batter && start.y > center(batter).y + 0.05 * batter.h) return true
  // A pitch covers the way to the catcher in about half a second. A lobbed ball
  // needs far longer, unrelated points jump across at once, and a speck first
  // seen beside the catcher never came from the mound.
  if (ground && pitcher && catcher && end.ms > start.ms) {
    const from = center(pitcher).x
    const lane = center(catcher).x - from
    const seconds = (end.ms - start.ms) / 1000
    const pace = Math.abs((end.x - start.x) / lane) / seconds
    if (pace > 5 || (pace < 0.7 && seconds > 0.5) || (start.x - from) / lane > 0.7) return true
  }
  // Two people twice the pitcher's size stand in front of an infield scene.
  const h = Math.max(...track.map((p) => p.h))
  return h > 0 && people.filter((p) => !p.official && p.h > h * 2).length >= 2
}

// From field level an empty batter's box is plain to see: warm-up throws,
// throws between innings and a talk on the mound are not pitches. `seen` holds
// the recent times of that view, `trio` the last time a batter stood in it.
export function practiceThrow(seen, trio, now) {
  return seen.length >= 8 && seen.at(-1) - seen[0] > 1000 && now - trio > 2600
}

// An umpire can step out for warm-up throws while the live score graphic
// stays up. Require a sustained view of the catcher and open space on both
// sides. A brief pose dropout or a close-up must not cancel a delivery.
function emptyBox(roles, bodies, now) {
  const { pitcher, catcher, batter, view } = roles
  if (
    view !== 'plate' ||
    batter ||
    !catcher ||
    !pitcher ||
    catcher.h > height * 0.26 ||
    catcher.w < catcher.h * 0.58 ||
    Math.abs(center(catcher).x - width / 2) > width * 0.25 ||
    Math.abs(center(catcher).x - center(pitcher).x) < width * 0.135
  )
    return false
  const seen = (bodies.get(catcher.id) ?? []).filter((p) => p.ms >= now - 670)
  if (seen.length < 4 || seen.at(-1).ms - seen[0].ms < 350 || seen.some((p) => p.role === 'batter'))
    return false
  for (const [id, track] of bodies) {
    if (id === catcher.id || id === pitcher.id) continue
    for (const p of track) {
      if (p.ms < now - 670) continue
      if (p.role === 'batter') return false
      const c = seen.find((q) => q.ms === p.ms)
      if (
        c &&
        Math.abs(p.u - c.u) < Math.max(165, 1.6 * c.h) &&
        Math.abs(p.v + p.h / 2 - (c.v + c.h / 2)) < height * 0.115 &&
        p.h > 0.8 * c.h
      )
        return false
    }
  }
  return true
}

function wristSweep(track, home) {
  const now = track.at(-1)
  if (!now?.hands || !home || !now.both || track.length < 3) return false
  const direction = Math.sign(home.x - now.x)
  return track.some((p) => {
    if (!p.hands || !p.both || now.ms - p.ms < 135 || now.ms - p.ms > 550) return false
    const h = Math.max(p.h, now.h)
    const forward = (direction * (now.hands.x - p.hands.x)) / h
    return (
      forward > 0.125 &&
      now.hands.y - p.hands.y > 0.09 * h &&
      dist(now.hands, p.hands) > 0.21 * h &&
      p.hands.y < -0.21 * p.h &&
      now.w / now.h > 0.5
    )
  })
}

function swung(track) {
  const now = track.at(-1)
  if (!now || track.length < 3) return false
  const start = track.filter((a) => a.ms < now.ms - 170 && a.hands)
  if (!start.length) return false
  const span = peak(track, (a) => a.w / a.h) - Math.min(...start.map((a) => a.w / a.h))
  const reach = now.hands ? peak(start, (a) => dist(now.hands, a.hands) / Math.max(a.h, now.h)) : 0
  return (reach > 0.19 && span > 0.16 && now.w / now.h > 0.61) || (reach > 0.37 && span > 0.13)
}

// Low-resolution luminance of the common camera view. Used only in memory to
// compare phases across an immediate cut or a slow repeat, never exported.
function signature(pixels) {
  const v = []
  for (let y = 56; y < 480; y += 32)
    for (let x = 100; x < width - 100; x += 32) {
      let lum = 0
      for (let dy = -10; dy <= 10; dy += 5)
        for (let dx = -10; dx <= 10; dx += 5) {
          const k = ((y + dy) * width + x + dx) * 4
          lum += (pixels[k] + 2 * pixels[k + 1] + pixels[k + 2]) / 4
        }
      v.push(lum / 25)
    }
  const mean = v.reduce((sum, k) => sum + k, 0) / v.length
  return v.map((l) => l - mean)
}
function similarity(a, b) {
  let dot = 0,
    x = 0,
    y = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    x += a[i] ** 2
    y += b[i] ** 2
  }
  return dot / Math.sqrt(x * y + 1)
}

// On a center-field shot, most pixels belong to stationary signs or turf.
// Compare what *changed* between matching phases, even for the same arm slot.
function repeatedMovement(phases) {
  let matches = 0,
    sum = 0
  for (let i = 1; i < phases.length; i++) {
    const delta = (key) => phases[i][key].map((v, k) => v - phases[i - 1][key][k])
    const a = delta('current'),
      b = delta('previous')
    const energy = (v) => v.reduce((n, k) => n + k * k, 0) / v.length
    if (Math.min(energy(a), energy(b)) < 2.25) continue
    const s = similarity(a, b)
    if (s > 0.8) matches++
    sum += s
  }
  return matches >= 3 && sum / (phases.length - 1) > 0.86
}
// A slow replay can start several poses later, and even show a different
// lower third. Compare the changes from an aligned starting frame over
// five ordered phases, allowing common speed changes. A matching stadium,
// a frozen screen or one isolated flash must never be enough.
export function sameDelivery(now, prior) {
  if (!prior || prior.length < 8 || now.length < 13) return false
  const samples = now.slice(-13)
  const delta = (a, b) => a.map((value, k) => value - b[k])
  const energy = (a) => a.reduce((s, x) => s + x * x, 0) / a.length
  const moving = [12, 10, 8, 6, 4].map((n) => delta(samples[n], samples[0]))
  if (moving.some((a) => energy(a) < 12) || energy(delta(samples[12], samples[4])) < 22) return false
  for (let end = prior.length - 1; end >= 7; end--) {
    if (similarity(samples[12], prior[end]) < 0.9) continue
    for (const span of [12, 10, 9, 8, 7]) {
      if (end < span || similarity(samples[0], prior[end - span]) < 0.9) continue
      let sum = 0
      for (let i = 0; i < moving.length; i++) {
        const phase = prior[end - Math.round((span * i) / 6)]
        const before = delta(phase, prior[end - span])
        if (energy(before) < 12) break
        const match = similarity(moving[i], before)
        if (match < 0.8) break
        sum += match
      }
      if (sum > 4.52) return true
    }
  }
  return false
}
// A replay after an inning break can remove the lower third, shift the
// picture slightly, and change cadence. First require overlapping observed
// ball paths. Then compare both short and long changes on the field, keeping
// the phase order. Similar grass, a uniform or the same arm slot alone
// cannot establish that it is the previous delivery.
export function samePlateReplay(now, prior, points, ball) {
  if (
    !now ||
    now.length < 25 ||
    !prior ||
    prior.length < 14 ||
    !points ||
    points.length < 7 ||
    !ball ||
    ball.length < 7
  )
    return false
  // signature() samples 24 columns × 14 rows at the working resolution.
  if (now[0]?.length !== 336 || prior[0]?.length !== 336) return false
  const seed = points[0]
  if (!points.some((p) => dist(seed, p) >= 9) || !ball.some((p) => dist(ball[0], p) >= 9)) return false
  if (points.filter((p) => ball.some((q) => dist(p, q) <= 12)).length < Math.ceil(0.8 * points.length))
    return false
  const tip = points.reduce((a, b) => (dist(seed, b) > dist(seed, a) ? b : a))
  const span2 = dist(tip, seed) ** 2
  let start = Infinity,
    forward = false
  for (const pos of ball) {
    const step = (pos.x - seed.x) * (tip.x - seed.x) + (pos.y - seed.y) * (tip.y - seed.y)
    if (dist(pos, tip) <= 12 && step - start > span2 * 0.5) forward = true
    if (dist(pos, seed) <= 12) start = Math.min(start, step)
  }
  if (!forward) return false
  const crop = (v) => v.filter((_, i) => i % 24 >= 6 && i % 24 < 17 && i >= 72 && i < 240)
  const a = now.slice(-25).map(crop)
  const b = prior.slice(-38).map(crop)
  const difference = (p, q) => p.map((x, j) => x - q[j])
  const phases = a.filter((_, j) => j % 4 === 0)
  const changes = (list, n) => list.slice(n).map((v, i) => difference(v, list[i]))
  const short = changes(phases, 1),
    long = changes(phases, 2)
  if (short.some((v) => v.reduce((energy, x) => energy + x * x, 0) < v.length * 14)) return false
  const match = (source, target, bound) => {
    let sum = 0
    for (let i = 0; i < source.length; i++) {
      const c = similarity(source[i], target[i])
      if (c < 0.69) return false
      sum += c
    }
    return sum >= source.length * bound
  }
  for (let end = b.length - 1; end >= 13; end--) {
    if (similarity(phases[6], b[end]) < 0.9) continue
    // At equal speed the same pitcher can execute nearly identical motions.
    // Only accept a clear slow-down here. Immediate edits have their own
    // sameDelivery / repeatsFlight checks with a much shorter time horizon.
    for (let span = 13; span <= Math.min(end, 20); span++) {
      if (similarity(phases[0], b[end - span]) < 0.9) continue
      const candidate = phases.map((_, j) => b[end - Math.round((span * (6 - j)) / 6)])
      if (!match(short, changes(candidate, 1), 0.83) || !match(long, changes(candidate, 2), 0.86)) continue
      // Compare intermediate frames too. A periodic movement in reverse
      // can otherwise match every fourth sample of a forward movement.
      const halves = a.filter((_, j) => j % 2 === 0)
      const movement = changes(halves, 3)
      for (const align of [Math.floor, Math.ceil]) {
        const order = halves.map((_, j) => b[end - span + align((span * j) / 12)])
        if (match(movement, changes(order, 3), 0.81)) return true
      }
    }
  }
  return false
}
function isRepeat(now, prior) {
  // A measured ball can outlast its pitcher after a cut or an occlusion.
  if (!prior || now.length < 4 || prior.length < 4 || now.at(-1).ms - prior.at(-1).ms > 30000) return false
  if (now.some((p) => !p.scene) || prior.some((p) => !p.scene)) return false
  const duration = (ps) => ps.at(-1).ms - (ps.find((p) => p.lift > 0.125)?.ms ?? ps[0].ms)
  // Compare the same ordered motion phases. A static camera or uniform alone is insufficient.
  const sampled = [0.0, 0.35, 0.62, 0.82, 1].map((v) => {
    const a = now[Math.round(v * (now.length - 1))]
    const b = prior[Math.round(v * (prior.length - 1))]
    return {
      current: a.scene,
      previous: b.scene,
      score: similarity(a.scene, b.scene),
      pose: Math.abs(a.lean - b.lean) + Math.abs(a.w / a.h - b.w / b.h)
    }
  })
  const visual = sampled.reduce((v, s) => v + s.score, 0) / sampled.length
  const posture = sampled.reduce((v, s) => v + s.pose, 0) / sampled.length
  const ratio = duration(now) / Math.max(1, duration(prior))
  const repeatedFrames = now.at(-1).held
  const closeInTime = now.at(-1).ms - prior.at(-1).ms < 12000
  if (now.at(-1).role === 'pitcher' && !repeatedMovement(sampled)) return false
  if (visual > 0.981 && posture < 0.105) return true
  // With a fixed center-field camera the grass and signs match on different
  // pitches. A longer wind-up alone does not establish a slow-motion repeat.
  if (now.at(-1).role === 'pitcher' && repeatedFrames < 0.06 && visual < 0.88) return false
  if (!closeInTime || posture > 0.31 || (ratio <= 1.4 && repeatedFrames < 0.06)) return false
  // A slow repeat may be cut at a different point in the wind-up.
  let previousIndex = 0,
    matched = 0
  for (const p of now) {
    let best = 0,
      index = previousIndex
    for (let k = previousIndex; k < prior.length; k++) {
      const value = similarity(p.scene, prior[k].scene)
      if (value > best) {
        best = value
        index = k
      }
    }
    if (best > 0.585) {
      previousIndex = index
      matched++
    }
  }
  return matched / now.length > 0.6
}

// After contact, the batter leaves the box and the catcher stands up.
// The last few poses can already be labelled as fielders while the
// broadcast is still on the fixed plate camera. A sudden full-frame
// change in that short window still ends the shot, even at a park where
// both cameras have almost identical colour histograms.
export function fieldCutAfterPitch(f, pitch, deltas, prior) {
  // A stadium wall and the stands can be equally bright. A sudden
  // expansion of the turf with no camera translation is separate
  // evidence of a change from the fixed plate view to a wide field.
  const wider =
    prior?.field &&
    !f.dx &&
    !f.dy &&
    f.grass > 0.35 &&
    f.grass - prior.grass > 0.17 &&
    f.grass + f.clay - prior.grass - prior.clay > 0.12 &&
    f.delta > 19 &&
    f.moving > 0.43
  return Boolean(
    pitch?.kind === 'pitch' &&
    pitch.view === 'plate' &&
    pitch.ball?.length >= 4 &&
    pitch.platePlayers?.batter?.length &&
    f.ms - pitch.ms > 600 &&
    f.ms - pitch.ms < 2550 &&
    !f.gap &&
    f.field &&
    !f.moundLayout &&
    f.grass + f.clay > 0.36 &&
    (wider || (f.delta > 26 && f.moving > 0.54)) &&
    Math.abs(f.dx) + Math.abs(f.dy) <= 4 &&
    deltas.length >= 4 &&
    deltas.slice(-4).every((d) => d < 9)
  )
}

// A league logo with a throwing figure can fly through the picture between
// two shots. No player shrinks or grows by a third within a tenth of a second.
export function zoomingFigure(track) {
  return track.some((p, i) => {
    const q = track[i - 1]
    if (!q || p.ms - q.ms > 160 || track.at(-1).ms - p.ms > 800) return false
    return Math.min(p.h, q.h) < Math.max(p.h, q.h) * 0.7 && Math.max(p.h, q.h) > height * 0.55
  })
}

// Without a throwing motion a learned path must itself begin at the pitcher's
// raised hand. Fouls, relays and a passing shirt start somewhere else. A low
// arm slot does too, so the other rules and the motion are not limited by it.
const armSignals = new Set(['legLift', 'arms', 'followThrough'])
export function fromHand(track, start) {
  const p = track.reduce((a, b) => (a && Math.abs(a.ms - start.ms) <= Math.abs(b.ms - start.ms) ? a : b), null)
  if (!p || Math.abs(p.ms - start.ms) > 500) return false
  const h = Math.max(60, p.h)
  return p.y - start.y > h * 0.35 && dist(p, start) < h * 1.1
}

// When a turning camera makes most of a ball's sideways travel, the ball itself
// went nowhere near the plate: someone in the background tossed it up. The
// pitch camera stands still at release.
export function cameraCarried(points) {
  const [a, b] = [points[0], points.at(-1)].map((p) => ({ x: p.x, pan: point(p).pan?.[0] ?? 0 }))
  const turned = b.pan - a.pan
  return Math.abs(turned) > 24 && Math.abs(b.x - a.x - turned) < Math.abs(turned) / 2
}

// The poses a player's next pose continues. A player keeps one history per role,
// and one pose with the roles mixed up must not erase the wind-up before it.
export function roleTrack(prior, setAside, m) {
  const same = (track) => track.filter((a) => m.ms - a.ms < 2600 && a.role === m.role)
  const track = same(prior)
  const kept = track.length ? [] : same(setAside ?? [])
  return kept.length && m.ms - kept.at(-1).ms <= 250 ? kept : track
}

export class PlayDetector {
  constructor({ detect, poseInterval = 94 } = {}) {
    this.detect = detect
    this.poseInterval = poseInterval
    this.sampler = new FrameSampler()
    this.outline = new StrikeView()
    this.zonePanel = new ZonePanel()
    this.callBanner = new CallBanner()
    this.plateStamp = new PlateStamp()
    this.flights = new Flights()
    this.returns = new ReturnFlight()
    this.plateFlights = new PlateFlights()
    this.platePixels = new PlatePixels()
    this.cameraFlights = new CameraFlights()
    this.closeUps = new CloseUps()
    this.fieldPlayers = new FieldPlayers()
    this.fieldBall = new FieldBall()
    this.panBall = new PanBall()
    this.diamond = new DiamondTracker()
    this.firstCall = new FirstCall()
    this.actors = new ActorTracks()
    this.uniforms = new UniformTracker()
    this.reset()
  }
  reset() {
    this.stats = {
      frames: 0,
      poseFrames: 0,
      offFieldPoses: 0,
      closeFrames: 0,
      runningFrames: 0,
      pitcherCloseFrames: 0,
      batterCloseFrames: 0,
      fieldFrames: 0,
      plateFrames: 0,
      stillFrames: 0,
      spotFrames: 0,
      cuts: 0,
      gaps: 0,
      blocked: 0
    }
    this.ballTracks = null
    this.ballShift = null
    this.detect?.ball?.reset()
    this.lastPitch = null
    this.pending = null
    this.previous = null
    this.fieldSeen = -Infinity
    this.recent = new Map()
    this.seq = 0
    this.roleVotes = new RoleVotes()
    this.breakShot()
  }
  breakShot(keepFrame = false) {
    this.uniforms.cut(keepFrame)
    this.platePixels.reset()
    this.heldCheck = null
    this.exitChecked = null
    if (!keepFrame) this.sampler.reset()
    this.flights.reset()
    this.returns.reset()
    this.plateFlights.reset()
    this.cameraFlights.reset()
    this.closeUps.reset()
    this.fieldPlayers.reset()
    this.fieldBall.reset()
    this.panBall.reset()
    this.diamond.reset()
    this.firstCall.reset()
    this.shotStart = this.ms
    this.cameraEvent = null
    this.pairCrop = null
    this.cameraSubject = null
    this.recent.delete('flight')
    this.recent.delete('throw')
    this.recent.delete('return')
    this.actors.reset()
    this.outline.reset()
    this.zonePanel.reset()
    this.callBanner.reset()
    this.plateStamp.reset()
    this.lastPose = -Infinity
    this.detailUntil = -Infinity
    this.retryCatcher = -Infinity
    this.catcherBurst = -Infinity
    this.catcherZoom = -Infinity
    this.retryPlate = this.zoomPlate = -Infinity
    this.seen = -Infinity
    this.roles = { people: [], view: 'other' }
    this.groundSeen = []
    this.groundTrio = -Infinity
    this.histories = new Map()
    this.setAside = new Map()
    this.heldPitch = null
    this.platePoses = []
    this.plateSeen = -Infinity
    this.jerseyFrames = new Map()
    this.fieldNumbers = new FieldNumbers()
    this.batterFrames = new Map()
    this.bodyHistory = new Map()
    this.lastFlight = null
    this.looseFlight = null
    this.shotPitch = null
    this.heldPitch = null
    this.finishChecked = false
    this.backstop = new Backstop()
    this.wideMound = new WideMound()
    this.dive = new Dive()
    this.secondBase = new SecondBase()
    this.bagZoom = new ZoomBases()
    this.boxWalk = new BoxWalk()
    this.infieldBurst = -Infinity
    this.wideDelivery = null
    this.arcCheck = -Infinity
    this.streakCheck = -Infinity
    this.fadeStart = null
    this.deliveryPhases = []
    this.practiceUntil = -Infinity
    this.hitterAtSwing = null
    this.plateReturn = false
    this.fieldParent = null
    this.plateAnchor = null
    this.pitcherAnchor = null
    this.approach = null
    this.plateActivity = []
    this.batterMotion = new BatterMotion()
    this.delivery = null
    this.deliveryCheck = null
    this.fromSide = false
    this.fieldUntil = 0
    this.deltas = []
    this.notField = 0
    this.layouts = []
  }
  block(ms, reason, frame = true) {
    if (frame) this.stats.blocked++
    this.fieldSeen = -Infinity
    this.breakShot()
    this.pending = null
    this.lastPitch = null
    this.recent.clear()
    this.changed = []
    return { ms, view: 'blocked', reason, people: [], ball: [], events: [], stats: { ...this.stats } }
  }
  // Only at a real interruption. These counters survive block(), while all
  // paths, poses and links to a prior play are deliberately discarded.
  saveBreak() {
    return { stats: { ...this.stats }, previous: this.previous, nextActor: this.actors.next, seq: this.seq }
  }
  restoreBreak({ stats, previous, nextActor, seq }) {
    this.reset()
    this.stats = { ...stats }
    this.previous = previous
    this.actors.next = nextActor
    this.seq = seq
  }
  event(kind, ms, signals, actor = [], flight = null, link = null) {
    // Multiple players can begin moving on the same frame. Their tracks
    // carry event identities independently of the per-action cooldown.
    const old = ['run', 'stance', 'walk'].includes(kind) ? null : this.recent.get(kind)
    const wait = kind === 'pitch' || kind === 'repeat' ? 3200 : kind === 'throw' ? 1080 : 1600
    const newParent =
      link && old?.related !== link.id && ['swing', 'bunt', 'contact', 'inplay'].includes(kind)
    if (old && !newParent && ms - old.ms < wait) {
      if (
        flight &&
        Math.abs(ms - old.ms) < 850 &&
        this.platePixels.longer(old.ball, flight.points) &&
        (!old.signals.includes('plateFlight') || sharedPoints(old.ball, flight.points)) &&
        !(
          kind === 'pitch' &&
          !old.ball.length &&
          [...this.recent.values()].some((e) => e.related === old.id && e.ms < ms)
        ) &&
        (kind !== 'pitch' ||
          ms - old.ms < 640 ||
          (!old.ball.length &&
            signals.includes('plateFlight') &&
            old.signals.includes('followThrough') &&
            flight.points.length >= 5))
      ) {
        // A wind-up can trigger the pose detector several frames before
        // release. Use the first incoming observation once it is available,
        // keeping the original start, identity and any downstream ordering.
        const replacesEarlyPath =
          old.ball.length &&
          old.signals.includes('towardPlate') &&
          old.ball.at(-1).ms < ms &&
          flight.points.length >= old.ball.length + 3
        const release =
          kind === 'pitch' &&
          old.view === 'plate' &&
          ((!old.ball.length && old.signals.includes('followThrough')) || replacesEarlyPath) &&
          ![...this.recent.values()].some((e) => e.related === old.id && e.ms < ms) &&
          flight.points.length >= 4 &&
          (signals.includes('plateFlight') || signals.includes('towardPlate'))
        old.ball = flight.points.map(point)
        old.startMs = Math.min(old.startMs, old.ball[0].ms)
        if (kind === 'pitch') old.ms = release ? ms : Math.min(old.ms, ms)
        old.endMs = Math.max(old.endMs, this.ms)
        old.signals = [...new Set([...old.signals, ...signals])]
        old.confirmed = this.ms
        if (!this.changed.includes(old)) this.changed.push(old)
      }
      return old
    }
    // Pose inference runs less often than pixel tracking. If the matching
    // delivery arrives later, keep the already displayed event's identity.
    const streak = this.cameraEvent
    const promote =
      (kind === 'pitch' || kind === 'repeat') &&
      this.roles.view === 'mound' &&
      streak?.signals.includes('pitchStreak') &&
      Math.abs(streak.ms - ms) <= 440 &&
      (!flight || sharedPoints(streak.ball, flight.points))
    if (promote) {
      ms = Math.min(streak.ms, ms)
      signals = [...signals, 'pitchStreak']
      flight ??= { points: streak.ball }
      this.recent.delete('flight')
      this.cameraEvent = null
    }
    const ball = flight?.points.map(point) ?? []
    const player = actor.slice(kind === 'run' ? -36 : -24).map(posePoint)
    const event = {
      id: promote ? streak.id : ++this.seq,
      kind,
      ms,
      startMs: Math.min(ms, player[0]?.ms ?? ms, ball[0]?.ms ?? ms),
      endMs: this.ms,
      confirmed: this.ms,
      view: signals.includes('plateFlight') ? 'plate' : this.roles.view,
      signals: [...new Set(signals)],
      ball,
      player
    }
    if (link) event.related = link.id
    if (kind === 'inplay') event.shotStart = this.shotStart
    this.recent.set(kind, event)
    this.changed.push(event)
    return event
  }
  holdPitch(track, signals, flight) {
    const h = this.heldPitch
    this.heldPitch = {
      ms: h?.ms ?? flight?.points[0].ms ?? this.ms,
      track: h?.track ?? [...track],
      signals: [...new Set([...(h?.signals ?? []), ...signals])],
      flight: flight ?? h?.flight
    }
  }
  settlePitch(ms, closing) {
    const h = this.heldPitch
    if (!h || (!closing && ms - h.ms < 1200)) return
    this.heldPitch = null
    const last = this.lastPitch?.event
    if (this.roles.view !== 'plate' || ms - h.ms > 2400 || (last && h.ms - last.ms < 3200)) return
    this.pitch(h.track, h.signals, h.flight, h.ms)
    if (this.shotPitch) this.markReplay(this.shotPitch)
  }
  // A pitch arrives in about half a second. One known only from a ball that
  // flies longer is a slow-motion replay.
  markReplay(e) {
    if (e.kind !== 'pitch' || !(e.ball.at(-1)?.ms - e.ball[0]?.ms > 800) || e.signals.some((s) => armSignals.has(s)))
      return
    e.kind = 'repeat'
    e.signals = [...e.signals, 'slowMotion']
    if (this.recent.get('pitch') === e) this.recent.delete('pitch')
    this.recent.set('repeat', e)
  }
  // A running infielder or somebody picking up the ball also swings the arms
  // and spreads the feet. Without a raised leg a pitch needs a ball in view.
  // It stays in the record for review, but out of the pitch count.
  holdMotion(ms) {
    const e = this.lastPitch?.event
    if (e?.kind !== 'pitch' || ms - e.ms < 1200 || !motionOnly(e)) return
    e.signals = [...e.signals, 'noBall']
    if (this.recent.get('pitch') === e) this.recent.delete('pitch')
    if (this.shotPitch === e) this.shotPitch = null
    this.lastPitch = null
    if (!this.changed.includes(e)) this.changed.push(e)
  }
  pitch(track, signals, flight, settled = null) {
    // A drawn zone lines its own search up with the box, and that path places
    // the ball in the zone. Keep any other delivery back until it had its turn.
    if (this.outline.ready && !settled && !signals.includes('zoneArc') && !signals.includes('lateArrival')) {
      const full = ['legLift', 'arms', 'followThrough'].every((s) => signals.includes(s))
      if (full || signals.includes('learnedBall')) this.holdPitch(track, signals, flight)
      return
    }
    if (signals.includes('mound') && zoomingFigure(track)) return
    if (flight && signals.includes('plateFlight') && !signals.some((s) => armSignals.has(s))) {
      const start = flight.points[0]
      if (signals.includes('learnedBall') && !fromHand(track, start)) return
      const p = track.findLast((p) => Math.abs(p.ms - start.ms) <= 200 && p.h)
      if (p && dist(p, start) > Math.max(60, p.h) * 2) return
    }
    if (
      flight &&
      !signals.some((s) => armSignals.has(s) || seenLate.has(s)) &&
      awayFromMound(track, flight.points, signals.includes('plateFlight'))
    )
      return
    if (
      flight &&
      !signals.some((s) => armSignals.has(s)) &&
      notDelivered(track, flight.points, this.roles, this.ms - this.groundTrio < 2600)
    )
      return
    if (practiceThrow(this.groundSeen, this.groundTrio, this.ms)) return
    const at = flight?.points[0].ms ?? settled ?? this.ms
    const last = this.lastPitch
    if (
      flight &&
      signals.includes('towardPlate') &&
      !signals.some((s) => armSignals.has(s)) &&
      (!last || at - last.event.ms > 3200) &&
      cameraCarried(flight.points)
    ) {
      this.event('flight', at, ['consistentBall', 'relativeMotion'], [], flight)
      return
    }
    if (
      this.ms < this.practiceUntil ||
      ((!last || at - last.event.ms > 3200) && emptyBox(this.roles, this.bodyHistory, this.ms))
    ) {
      if (this.ms >= this.practiceUntil) this.practiceUntil = this.ms + 950
      if (flight) this.event('throw', at, ['emptyBox', 'towardPlate'], track, flight)
      return
    }
    if (
      flight &&
      this.roles.view === 'plate' &&
      (!last || at - last.event.ms > 3200) &&
      pitcherStill(track, flight, this.roles.compressed)
    )
      return
    // Rapid edits may omit the wind-up. In that case require a separate
    // camera shot, all three roles and a new, sustained incoming flight.
    const afterEdit =
      last &&
      this.plateReturn &&
      this.shotStart > last.event.endMs &&
      flight?.points.length >= 5 &&
      flight.points.at(-1).ms - at >= 115 &&
      at >= this.shotStart
    const distinct =
      last &&
      flight &&
      (signals.includes('plateFlight') ||
        (afterEdit &&
          signals.includes('towardPlate') &&
          dist(flight.points[0], flight.points.at(-1)) >= 52)) &&
      (at - last.event.ms > 1200 ||
        (afterEdit &&
          at - last.event.ms > 780 &&
          this.lastBat()?.related === last.event.id &&
          last.event.ball.length >= 5 &&
          dist(flight.points[0], flight.points.at(-1)) > 75)) &&
      (afterEdit || (this.delivery?.ms > last.event.ms + 950 && at - this.delivery.ms < 800))
    if (last && !distinct && at - last.event.ms < 3200) {
      // An edit may occur between the release and arrival. A point from
      // the new camera must not be backfilled into the old shot's path.
      if (this.shotStart > last.event.endMs) {
        if (
          afterEdit &&
          last.event.kind === 'pitch' &&
          at - last.event.ms <= 1000 &&
          signals.includes('plateFlight')
        ) {
          const e = this.event('flight', at, ['plateReturn', 'plateFlight'], [], flight, last.event)
          if (e.ms === at) e.shotStart = this.shotStart
        }
        return
      }
      if (flight) this.event(last.event.kind, at, signals, track, flight)
      return
    }
    const repeated =
      last &&
      ((this.roles.view === 'plate' &&
        this.shotStart > last.event.endMs &&
        at - last.event.ms < 12000 &&
        sameDelivery(this.deliveryPhases, last.phases)) ||
        (this.roles.view === 'plate' &&
          last.event.kind === 'pitch' &&
          last.event.view === 'plate' &&
          this.shotStart > last.event.endMs &&
          at - last.event.ms <= 45000 &&
          signals.includes('plateFlight') &&
          samePlateReplay(this.deliveryPhases, last.phases, flight?.points, last.event.ball)) ||
        ((this.shotStart > last.event.ms || this.roles.view !== 'plate') && isRepeat(track, last.track)) ||
        (afterEdit && at - last.event.ms < 3200 && repeatsFlight(flight.points, last.event.ball)))
    if (afterEdit) signals = [...signals, 'plateReturn']
    if (distinct) this.recent.delete(repeated ? 'repeat' : 'pitch')
    const e = this.event(
      repeated ? 'repeat' : 'pitch',
      at,
      repeated ? [...signals, 'repeated'] : signals,
      track,
      flight,
      repeated ? last.event : null
    )
    this.lastPitch = { event: e, track: [...track], phases: this.deliveryPhases }
    this.shotPitch = e
  }
  poseStep(people, frame, pixels) {
    this.lastPose = frame.ms
    this.poseShift = frame.shift
    this.stats.poseFrames++
    if (!frame.field) this.stats.offFieldPoses++
    const actors = this.actors.update(
      people,
      frame,
      !!this.postSwing(frame.ms),
      (this.diamond.lane && this.diamond.fit) || frame.fieldFocus || frame.infieldBurst ? pixels : null
    )
    const running =
      frame.field &&
      actors.some(
        (p) =>
          this.fieldPlayers.isRunning(p.id, frame.ms) ||
          (!frame.strikeRoles && !this.shotPitch && p.h >= 195 && trackingStride(this.bodyHistory.get(p.id)))
      )
    const canReturn =
      !running &&
      frame.ms < this.fieldUntil &&
      !this.fieldParent &&
      frame.ms - this.shotStart < 950 &&
      this.lastPitch?.event.view === 'plate'
    if (frame.strikeRoles) {
      for (const role of ['pitcher', 'batter', 'catcher'])
        if (frame.strikeRoles[role]) frame.strikeRoles[role].role = role
    }
    let layoutNow = frame.strikeRoles
      ? { ...frame.strikeRoles, people: actors }
      : layout(
          actors,
          frame,
          running || (this.diamond.lane && !!this.diamond.fit) || (!canReturn && frame.ms < this.fieldUntil),
          this.roleVotes,
          this.shotStart
        )
    if (layoutNow.view === 'mound' && frame.clay > 0.085 && frame.grass > 0.14) {
      const coords = this.diamond.update(frame, pixels)
      if (coords && this.diamond.lane) {
        for (const p of actors) p.role = 'player'
        layoutNow = layout(actors, frame, true)
      }
    }
    if (
      !canReturn &&
      !this.plateReturn &&
      this.lastPitch?.event.view === 'plate' &&
      this.shotStart > this.lastPitch.event.endMs &&
      this.shotStart - this.lastPitch.event.ms < 3200 &&
      ((frame.plateSetup ?? frame.plateBands) ||
        (frame.grass > 0.065 &&
          frame.clay > 0.065 &&
          this.platePoses.filter((p) => p.role === 'pitcher' && p.id === layoutNow.pitcher?.id).length >=
            2)) &&
      frame.ms - this.shotStart < 600 &&
      returnsToPlate(layoutNow, frame)
    )
      this.plateReturn = true
    if (canReturn) {
      if (returnsToPlate(layoutNow, frame)) {
        this.fieldUntil = 0
        this.pending = null
        this.plateReturn = true
        this.layouts = []
        this.fieldPlayers.reset()
        this.fieldBall.reset()
      } else {
        for (const p of actors) p.role = 'player'
        layoutNow = layout(actors, frame, true)
      }
    }
    const next = running
      ? layoutNow
      : this.closeUps.update(layoutNow, frame, frame.ms - this.fieldSeen <= 6000, pixels)
    if (next.focus && !this.roles.focus) {
      this.plateFlights.reset()
      this.histories.clear()
      this.setAside.clear()
      this.platePoses.length = 0
      this.jerseyFrames.clear()
      this.batterFrames.clear()
      this.plateAnchor = null
      this.pitcherAnchor = null
      this.delivery = null
      this.deliveryCheck = null
      this.plateActivity = []
      this.batterMotion = new BatterMotion()
    }
    if (
      next.view === 'mound' &&
      this.roles.view === 'plate' &&
      this.roles.compressed &&
      next.pitcher?.id != null &&
      next.pitcher.id === this.roles.batter?.id &&
      actors.some((p) => p.id === this.roles.catcher?.id) &&
      this.plateAnchor &&
      frame.ms - this.plateAnchor.ms < 220
    ) {
      // The follow-through can shrink a pitcher's box below the height
      // used to establish this shot. The taller hitter is still the same
      // tracked person beside the catcher, not a new player on the mound.
      next.pitcher.role = 'player'
      delete next.pitcher
      next.view = 'field'
    }
    // Once the ball is on its way, the hitter can lean toward the
    // camera and become the tallest person, especially if the pitcher
    // drops below an overlay. Keep a repeatedly observed hitter on the
    // same track; do not promote the umpire behind them to batter.
    if (
      next.view === 'plate' &&
      next.pitcher &&
      next.batter &&
      next.catcher &&
      next.pitcher.id === this.roles.batter?.id &&
      this.shotPitch?.view === 'plate' &&
      frame.ms - this.shotPitch.ms <= 900 &&
      this.shotPitch.ball.length >= 4 &&
      this.platePoses.filter((p) => p.role === 'batter' && p.id === next.pitcher.id && frame.ms - p.ms < 540)
        .length >= 2
    ) {
      const pitcher = actors.find(
        (p) =>
          p.id === this.pitcherAnchor?.id &&
          p !== next.catcher &&
          p !== next.pitcher &&
          bottom(p) > height * 0.67
      )
      next.batter.role = 'player'
      next.batter = next.pitcher
      next.batter.role = 'batter'
      next.pitcher = pitcher
      if (pitcher) pitcher.role = 'pitcher'
    }
    if (next.view === 'field' && this.roles.view === 'plate' && this.layouts.slice(-3).includes('plate')) {
      // During the swing two boxes can merge briefly. Keep an associated role,
      // never a guessed location, until the next distinct shot.
      for (const role of ['pitcher', 'batter', 'catcher']) {
        const prior = this.roles[role]
        const missing = role === 'pitcher' && this.roles.occludedPitcher
        const p = actors.find(
          (p) =>
            p.id === prior?.id ||
            (missing &&
              p.id === missing.id &&
              frame.ms - missing.ms <= 260 &&
              Math.abs(center(p).x - missing.x) < width * 0.12)
        )
        if (p) {
          p.role = role
          next[role] = p
        }
      }
      if ((next.catcher && (next.batter || next.pitcher)) || (next.pitcher && next.batter)) {
        next.view = 'plate'
        if (this.roles.compressed) next.compressed = true
        if (this.roles.ground) next.ground = true
      }
    }
    // A near umpire directly below the catcher can become the largest
    // detection when the camera loses the delivery for one pose interval.
    // Retain the prior lane, but emit no body sample until that ID returns.
    const anchor = this.pitcherAnchor
    const home = this.plateAnchor
    if (
      next.view === 'plate' &&
      next.pitcher &&
      next.batter &&
      home &&
      anchor &&
      frame.ms - anchor.ms < 360 &&
      frame.ms - home.ms < 600 &&
      anchor.id !== next.pitcher.id &&
      Math.abs(home.x - anchor.x) > width * 0.13 &&
      Math.abs(center(next.pitcher).x - home.x) < width * 0.09 &&
      bottom(next.pitcher) > height * 0.848 &&
      next.batter.id === this.roles.batter?.id &&
      this.platePoses.filter((m) => m.id === anchor.id && m.role === 'pitcher' && frame.ms - m.ms <= 680)
        .length >= 3
    ) {
      next.pitcher.role = 'player'
      const same = actors.find(
        (p) =>
          p.id === anchor.id &&
          p !== next.batter &&
          p !== next.catcher &&
          Math.abs(center(p).x - anchor.x) < width * 0.12
      )
      next.pitcher = same
      if (!same) next.occludedPitcher = anchor
      if (same) same.role = 'pitcher'
    }
    if (!next.strike) steadyPair(next, frame, this.platePoses)
    umpirePose(next, frame.ms, this.platePoses)
    if (next.strike) this.plateAnchor = { x: next.orient.x, y: next.orient.y, ms: frame.ms }
    else if (next.catcher) this.plateAnchor = { ...center(next.catcher), ms: frame.ms }
    if (next.view === 'plate' && next.pitcher)
      this.pitcherAnchor = { ...center(next.pitcher), id: next.pitcher.id, ms: frame.ms }
    this.layouts.push(next.view)
    if (next.view === 'plate') this.plateSeen = frame.ms
    if (this.layouts.length > 5) this.layouts.shift()
    if (actors.length) this.seen = frame.ms
    this.roles = next
    if (layoutNow.ground) this.groundTrio = frame.ms
    if (atGroundLevel(people, frame)) this.groundSeen.push(frame.ms)
    while (this.groundSeen.length && frame.ms - this.groundSeen[0] > 2600) this.groundSeen.shift()
    for (const [id, hist] of this.histories) if (frame.ms - hist.at(-1).ms > 500) this.histories.delete(id)
    for (const [id, hist] of this.setAside) if (frame.ms - hist.at(-1).ms > 2600) this.setAside.delete(id)
    for (const [id, hist] of this.bodyHistory)
      if (frame.ms - hist.at(-1).ms > 720) this.bodyHistory.delete(id)
    for (const p of actors) {
      const m = measure(p, frame)
      if (next.focus === p) {
        m.close = true
        m.joints.fill(-1, 16)
      }
      // Role labels may change as the camera pans. Preserve the short
      // association with the same person across those role changes.
      const body = this.bodyHistory.get(m.id) ?? []
      body.push(m)
      while (body[0].ms < m.ms - 720) body.shift()
      this.bodyHistory.set(m.id, body)
      // Retain shoulder positions for rejecting attached emblems. Changes
      // in crop and zoom are not wind-ups, strides or running movements.
      if (next.focus || !frame.field) continue
      if (next.view === 'plate' || next.view === 'mound') this.uniforms.note(pixels, m.joints)
      if (next.view === 'plate' && (p === next.pitcher || p === next.batter || p === next.catcher)) {
        this.platePoses.push(m)
        while (this.platePoses.length > 96 || this.platePoses[0].ms < m.ms - 2450) this.platePoses.shift()
      }
      if (p === next.pitcher) {
        m.scene = signature(pixels)
        m.held = this.deltas.filter((d) => d < 0.65).length / Math.max(1, this.deltas.length)
      }
      const prior = this.histories.get(p.id) ?? []
      const track = roleTrack(prior, this.setAside.get(m.id), m)
      if (prior.length && prior.at(-1).role !== m.role) this.setAside.set(m.id, prior)
      track.push(m)
      this.histories.set(m.id, track)
      if (p === next.pitcher) {
        const signals = pitchMotion(track)
        if (signals && this.layouts.filter((v) => v === next.view).length >= 3) {
          this.pitch(track, signals)
          this.rememberDelivery(track)
        }
        // An edit can start after leg lift. Look for an extended arm,
        // then a sharply lower and leaning follow-through on the same
        // body. The cue alone cannot create a pitch. Require a separate
        // sustained incoming ball in these exact frames.
        if (
          (frame.plateSetup ?? frame.plateBands) &&
          next.view === 'plate' &&
          next.batter &&
          next.catcher &&
          !this.deliveryCheck &&
          !this.shotPitch &&
          !this.plateReturn &&
          frame.ms >= this.practiceUntil &&
          frame.ms - this.shotStart < 900 &&
          track.length >= 4 &&
          m.lean > 0.18 &&
          m.w / m.h > 0.63 &&
          track.some(
            (a) =>
              m.ms - a.ms >= 85 &&
              m.ms - a.ms <= 360 &&
              a.h > m.h * 1.17 &&
              a.reach > 0.48 &&
              a.lean < m.lean - 0.06
          )
        ) {
          this.deliveryCheck = {
            at: m.ms,
            next: m.ms + 510,
            obscured: true,
            pitcher: this.pitcherAnchor,
            home: this.plateAnchor,
            track: [...track]
          }
        }
        // In a side view a foreground umpire often hides the pitcher's legs.
        // A head drop by itself is insufficient evidence to log a pitch.
        if (
          next.view === 'plate' &&
          track.length >= 4 &&
          track.some(
            (a) => m.ms - a.ms > 260 && m.ms - a.ms < 1200 && a.h > m.h && m.head - a.head > 0.18 * a.h
          )
        ) {
          this.delivery = { ms: m.ms, id: p.id, track }
        }
      }
    }
  }
  // With a busy sign behind the release and a catcher's sleeve at the
  // other end, only the middle of the flight can have a plain background.
  // Keep this exception local to an established plate view, never use it
  // for arbitrary field lights, camera pans or a ball between two players.
  plateEntry() {
    const home = this.plateAnchor,
      pc = this.pitcherAnchor
    if (
      this.roles.view !== 'plate' ||
      !this.roles.batter ||
      !home ||
      !pc ||
      this.ms - home.ms > 200 ||
      this.ms - pc.ms > 700 ||
      this.ms - this.seen > 240 ||
      this.layouts.filter((v) => v === 'plate').length < 3 ||
      Math.abs(home.x - pc.x) < 120 ||
      (this.shotPitch &&
        (this.ms - this.shotPitch.ms > 700 ||
          this.shotPitch.ball.length >= 4 ||
          this.shotPitch.kind === 'repeat'))
    )
      return
    const sign = Math.sign(home.x - pc.x)
    for (const path of this.flights.tracks) {
      const ps = path.points
      if (ps.length !== 4) continue
      const [a, middle, next, b] = ps
      if (
        b.ms !== this.ms ||
        a.clear ||
        b.clear ||
        !middle.clear ||
        !next.clear ||
        a.inside ||
        middle.inside ||
        next.inside ||
        !b.inside
      )
        continue
      const span = b.ms - a.ms,
        distance = dist(a, b)
      if (
        span < 65 ||
        span > 215 ||
        distance < 48 ||
        distance / span < 0.28 ||
        distance / span > 1.8 ||
        (b.x - a.x) * sign < 35 ||
        (a.x - pc.x) * sign < 20 ||
        (home.x - b.x) * sign < -8 ||
        dist(b, home) > 94 ||
        dist(a, home) - dist(b, home) < 0.82 * distance ||
        Math.hypot(b.x - b.u - a.x + a.u, b.y - b.v - a.y + a.v) > 12
      )
        continue
      const sizes = ps.map((p) => p.area)
      if (
        Math.max(...sizes) > Math.min(...sizes) * 1.55 ||
        ps.some(
          (p) =>
            p.y < height * 0.26 ||
            p.y > height * 0.72 ||
            p.quality < 0.86 ||
            p.area < 8 ||
            p.area > 195 ||
            p.lift < 66 ||
            p.w > 2.35 * p.h ||
            p.h > 2.35 * p.w
        ) ||
        followsPlayer(ps, this.bodyHistory)
      )
        continue
      const followsLine = (p) => {
        const t = (p.ms - a.ms) / span
        return (
          Math.hypot(p.u - a.u - t * (b.u - a.u), p.v - a.v - t * (b.v - a.v)) <=
          Math.max(3.5, distance * 0.06)
        )
      }
      if (!followsLine(middle) || !followsLine(next)) continue
      path.distance = Math.round(distance)
      this.pitch(this.histories.get(pc.id) ?? [], ['plate', 'towardPlate', 'plateEntry'], path)
      return path
    }
  }
  // A center-field shot can reduce a complete pitch to 2–3 bright spots at
  // low capture rates. Two spots require an independently observed delivery.
  // A longer sequence must also match the pitcher's movement in the same shot.
  shortDelivery() {
    const pc = this.pitcherAnchor,
      home = this.plateAnchor
    if (
      !pc ||
      !home ||
      this.roles.view !== 'plate' ||
      this.ms - home.ms > 220 ||
      this.ms - pc.ms > 330 ||
      this.layouts.filter((v) => v === 'plate').length < 2 ||
      Math.abs(home.x - pc.x) < 60 ||
      this.shotPitch?.kind === 'repeat' ||
      this.shotPitch?.ball.length >= 3
    )
      return
    const pitch = this.shotPitch
    if (pitch && this.ms - pitch.ms > 680) return
    const track = this.histories.get(pc.id) ?? []
    const sign = Math.sign(home.x - pc.x)
    const now = track.at(-1)
    const striding =
      now &&
      track.some(
        (a) =>
          now.ms - a.ms >= 140 &&
          now.ms - a.ms < 650 &&
          (now.u - a.u) * sign > now.h * 0.16 &&
          now.w > now.h * 0.55 &&
          (now.w > a.w * 1.32 || now.stride > 0.32)
      )
    if (!pitch && !striding) return
    for (const path of this.flights.tracks) {
      const ps = path.points,
        n = ps.length
      if (n < 2 || n > 3 || (n === 2 && !pitch) || (pitch && n <= pitch.ball.length)) continue
      const first = ps[0],
        end = ps.at(-1)
      const duration = end.ms - first.ms
      if (end.ms !== this.ms || duration < 72 * (n - 1) || duration > 165 * (n - 1)) continue
      if (pitch && Math.abs(first.ms - pitch.ms) > 375) continue
      const progress = (end.x - first.x) * sign
      const lateral = (home.x - end.x) * sign
      const distance = dist(first, end)
      if (
        progress < (n === 2 ? 11 : 16) ||
        lateral < -12 ||
        lateral > 84 ||
        (first.x - pc.x) * sign < 12 ||
        dist(end, home) > 106 ||
        Math.abs(end.y - home.y) > 90 ||
        first.y < height * 0.25 ||
        first.y > height * 0.68 ||
        distance < 18 ||
        distance / duration < 0.128 ||
        distance / duration > 0.48
      )
        continue
      const sizes = ps.map((p) => p.area)
      if (
        Math.min(...sizes) < 9 ||
        Math.max(...sizes) > 210 ||
        Math.max(...sizes) > Math.min(...sizes) * 1.6 ||
        ps.some(
          (p) => p.quality < 0.85 || p.spread > 34 || p.lift < 65 || p.w > p.h * 2.5 || p.h > p.w * 2.5
        ) ||
        !ps.some((p) => p.clear) ||
        !ps.some((p) => !p.inside) ||
        (n === 2 && ps.some((p) => !p.clear)) ||
        followsPlayer(ps, this.bodyHistory)
      )
        continue
      if (ps.some((p, i) => i > 0 && (p.x - ps[i - 1].x) * sign < 3)) continue
      if (Math.hypot(end.x - end.u - first.x + first.u, end.y - end.v - first.y + first.v) > 9) continue
      this.pitch(track, ['plate', 'towardPlate', 'shortDelivery'], path)
      return path
    }
  }
  highDelivery() {
    const pitch = this.shotPitch
    const pc = this.pitcherAnchor,
      home = this.plateAnchor
    // The catcher may be occluded by the umpire or drop below the model's
    // threshold. Anchors are cleared at a cut. Only bridge a short dropout
    // of the same view after the delivery has already been observed.
    const recentPlate =
      this.roles.view === 'plate' ||
      (pitch?.view === 'plate' &&
        this.roles.view === 'field' &&
        this.ms - pc?.ms <= 220 &&
        this.ms - home?.ms <= 220)
    if (
      !pc ||
      !home ||
      Math.abs(pc.x - home.x) < 95 ||
      this.ms - home.ms > (pitch ? 680 : 480) ||
      this.ms - pc.ms > 480 ||
      !recentPlate ||
      !this.layouts.slice(-3).includes('plate')
    )
      return
    const track = this.histories.get(pc.id) ?? []
    if (pitch) {
      if (
        pitch.kind !== 'pitch' ||
        this.ms - pitch.ms > 1110 ||
        !pitch.signals.includes('followThrough') ||
        (pitch.ball.length && !pitch.signals.includes('deliveryArc'))
      )
        return
    } else {
      const recent = track.filter((p) => this.ms - p.ms <= 1280)
      // A high miss need not produce the usual downward follow-through.
      // Check an actual leg lift, arm extension, then a lean on that same ID.
      const raised = recent.findLast(
        (p) =>
          p.reach > 0.54 &&
          ((p.joints[9] > 0 && p.joints[9] < p.neck) || (p.joints[11] > 0 && p.joints[11] < p.neck))
      )
      if (
        !raised ||
        this.ms - raised.ms > 640 ||
        !recent.some((p) => p.ms < raised.ms && p.lift > 0.18) ||
        !recent.some((p) => p.ms > raised.ms && p.lean > 0.12)
      )
        return
    }
    let best
    for (const tracks of [this.flights.tracks, this.plateFlights.tracks]) {
      for (const t of tracks) {
        let ps = t.points
        if (
          ps.at(-1).ms !== this.ms ||
          ps.length <= (best?.points.length ?? pitch?.ball.length ?? 4) ||
          (pitch && Math.abs(ps[0].ms - pitch.ms) > 640) ||
          (pitch?.ball.length && !sharedPoints(pitch.ball, ps))
        )
          continue
        // Where the throwing hand breaks into two highlights, keep only
        // the uninterrupted portion visibly travelling away from it.
        if (!deliveryArc(ps, pc, home)) {
          if (!pitch || ps.length < 9 || ps.length - 2 <= (best?.points.length ?? pitch.ball.length)) continue
          ps = ps.slice(2)
          if (!deliveryArc(ps, pc, home) || ps[0].ms - pitch.ms > 630) continue
        }
        if (followsPlayer(ps, this.bodyHistory) || followsBand(ps)) continue
        best = { points: ps, distance: dist(ps[0], ps.at(-1)) }
      }
    }
    if (!best) return
    this.pitch(track, ['plate', 'plateFlight', 'deliveryArc'], best)
    if (sharedPoints(this.shotPitch?.ball, best.points)) return best
  }
  lastBat() {
    const swing = this.recent.get('swing')
    const bunt = this.recent.get('bunt')
    return !swing || (bunt && bunt.id > swing.id) ? bunt : swing
  }
  // A held bat can also produce a short wrist sweep. Decide from the
  // measured shaft before evaluating the less specific swing evidence.
  checkBunt(pitch) {
    if (
      this.heldCheck === pitch.ball ||
      this.ms - pitch.ms < 500 ||
      pitch.ball.length < 3 ||
      !pitch.platePlayers?.batter
    )
      return
    this.heldCheck = pitch.ball
    const hit = heldBat(pitch, this.platePixels.frames, platePixelTop)
    if (!hit) return
    const who = this.platePoses.findLast(
      (p) => p.role === 'batter' && hit.track.some((q) => p.ms === q.ms && p.joints === q.joints)
    )
    if (who) {
      const latest = this.platePoses.findLast((p) => p.role === 'batter' && p.id === who.id)
      this.hitterAtSwing = { actor: who.id, parent: pitch.id, latest }
    }
    const e = this.event('bunt', hit.ms, ['batter', 'heldBat'], hit.track, null, pitch)
    e.bat = hit.bat
    e.view = 'plate'
    e.startMs = Math.min(e.startMs, e.bat[0].ms)
    e.shotStart = this.shotStart
    return e
  }
  batStep(frame, short) {
    const actual = this.shotPitch
    this.batterMotion.sample(
      frame,
      this.sampler,
      this.bodyHistory,
      (this.outline.active && this.outline.zone) || (this.roles.strike && this.outline.seed)
    )
    const available =
      actual?.kind === 'pitch' && this.ms - actual.ms <= 1200 && this.lastBat()?.related !== actual.id
    if (available && this.checkBunt(actual)) return
    const arc = available ? this.batterMotion.decide(actual, this.ms) : null
    if (arc) {
      const latest = arc.track.at(-1)
      this.hitterAtSwing = { actor: latest.id, parent: actual.id, latest }
      const e = this.event('swing', arc.ms, ['batter', arc.signal], arc.track, null, actual)
      e.view = 'plate'
    }
    const { view, batter, catcher } = this.roles
    if (view !== 'plate' || !batter || !this.plateAnchor || this.ms - this.plateAnchor.ms > 210) return
    const a = this.sampler.plateMotion(batter, this.plateAnchor, frame)
    if (a) this.plateActivity.push(a)
    this.plateActivity = this.plateActivity.filter((p) => this.ms - p.ms <= 1250)
    const track = this.histories.get(batter.id) ?? []
    const latest = track.at(-1)
    if (!latest) return
    const home = this.plateAnchor
    const pc = this.pitcherAnchor
    const delivery = this.delivery
    const sweep = wristSweep(track, home)
    if (
      pc &&
      delivery &&
      pc.id === delivery.id &&
      this.ms - delivery.ms < 970 &&
      catcher &&
      this.layouts.filter((v) => v === 'plate').length >= 3
    ) {
      for (const path of short) {
        const first = path.points[0],
          end = path.points.at(-1)
        if (
          dist(end, home) > 116 ||
          dist(first, home) - dist(end, home) < 32 ||
          dist(pc, end) - dist(pc, first) < 30 ||
          (end.x - first.x) * (home.x - pc.x) <= 0 ||
          Math.abs(home.x - pc.x) < 155 ||
          end.y < height * 0.29 ||
          end.y > height * 0.73
        )
          continue
        this.approach = { path, delivery, batter: batter.id }
        break
      }
      const candidate = this.approach
      if (sweep && candidate?.batter === batter.id && this.ms - candidate.path.points.at(-1).ms < 220) {
        this.pitch(
          candidate.delivery.track,
          ['plate', 'followThrough', 'towardPlate', 'sparseBall'],
          candidate.path
        )
        this.lastFlight = candidate.path
        this.approach = null
      }
    }
    const pitch = this.shotPitch
    if (pitch?.kind !== 'pitch' || this.ms - pitch.ms > 1200 || this.lastBat()?.related === pitch.id) return
    if (pitch !== actual || arc !== null) return
    const arrival = pitch.ball.at(-1)?.ms
    if (arrival != null && this.ms - arrival < 65) return
    const turn = swung(track.filter((p) => latest.ms - p.ms < 750))
    if (!(sweep || turn)) return
    const base = arrival ?? pitch.ms
    const window = this.plateActivity.filter(
      (p) =>
        p.id === batter.id &&
        p.ms >= pitch.ms &&
        p.ms >= base - 70 &&
        p.ms <= base + (arrival == null ? 650 : 205)
    )
    const peak = window.sort((a, b) => b.value - a.value)[0]
    const zone = peak?.value > 0.055
    if (!zone && !turn) return
    this.hitterAtSwing = { actor: batter.id, parent: pitch.id, latest }
    this.event(
      'swing',
      zone ? peak.ms : latest.ms,
      ['batter', sweep ? 'wristSweep' : 'wristTurn', zone && 'swingZone'].filter(Boolean),
      track,
      null,
      pitch
    )
  }
  postSwing(ms) {
    const swing = this.lastBat()
    return this.shotPitch?.kind === 'pitch' &&
      swing?.related === this.shotPitch.id &&
      ms - swing.ms >= 220 &&
      ms - swing.ms <= 2600
      ? swing
      : null
  }
  async baseGesture(f, pixels, pending) {
    const parent = this.fieldLink(f.ms)
    if (parent?.kind !== 'pitch' || this.firstCall.seen) return
    // The bag can leave the picture before the umpire moves. Anchor the
    // late gesture to a measured approach in the same uninterrupted shot.
    for (const e of this.changed) {
      if (e.kind === 'run' && e.related === parent.id && e.shotStart === this.shotStart && firstArea(e))
        this.firstCall.lane ??= e
    }
    const lane = this.firstCall.lane
    if (
      !lane ||
      lane.related !== parent.id ||
      f.ms - lane.ms > 4500 ||
      this.lastPose !== f.ms ||
      !['field', 'mound'].includes(this.roles.view)
    )
      return
    const people =
      pending < 2 && this.detect?.detail
        ? await this.firstCall.focus(this.roles.people, pixels, this.detect.detail)
        : this.roles.people
    const found = this.firstCall.update(f, pixels, people)
    if (!found || found.ms <= lane.ms || found.track[0].ms < lane.ms) return
    const e = this.event('baseSignal', found.ms, [found.signal], found.track, null, parent)
    e.shotStart = this.shotStart
    e.view = 'field'
    e.signalTones = found.tones
    e.approachId = lane.id
  }
  baseStances(f) {
    if (!f.firstLane || this.lastPose !== f.ms || !this.fieldLink(f.ms)) return
    for (const t of this.fieldPlayers.tracks) {
      if (t.running || (t.event && t.event.kind !== 'stance')) continue
      const path = firstStance(t.points, f.ms)
      if (!path) continue
      const parent = this.fieldLink(path[0].ms)
      if (!parent) continue
      const probe = { related: parent.id, ms: path[0].ms, player: path, signals: [] }
      this.uniforms.update(probe)
      if (probe.uniform?.role === 'attack') continue
      const extraPath = extendStance(t, path)
      if (!extraPath && (!t.event || t.event.endMs < path[0].ms)) {
        const defense = probe.uniform?.role === 'defense'
        if (!defense && !besideFirstThrow(path, this.recent.get('throw'), parent, this.shotStart)) continue
        t.event = this.event('stance', path[0].ms, [defense ? 'basePose' : 'besideThrow'], path, null, parent)
        t.event.view = 'running'
        t.event.shotStart = this.shotStart
      } else {
        const e = t.event
        if (!extraPath && probe.uniform?.role !== 'defense') continue
        const extra = extraPath ?? path.filter((p) => p.ms > e.endMs)
        e.player.push(...extra.map(posePoint))
        while (e.player.length > 36) e.player = e.player.filter((_, i) => i % 2 === (e.player.length - 1) % 2)
        e.endMs = e.confirmed = f.ms
        this.changed.push(e)
      }
    }
  }
  runningStep(f, pixels, swing = null) {
    const { people, movers } = this.fieldPlayers.update(
      f,
      pixels,
      this.roles.people,
      this.lastPose === this.ms,
      this.uniforms
    )
    for (const t of movers) {
      const points = initialRun(t, f.ms),
        running = t.running,
        first = points[0],
        last = points.at(-1)
      // A player can stop at a base and start another run without a cut.
      // Do not draw across a stop longer than the entire measurement window.
      if (!t.event || t.event.endMs < first.ms) {
        const parent = this.fieldLink(first.ms) ?? (swing && first.ms >= swing.ms ? this.shotPitch : null)
        const signals = ['bodyTravel', running]
        const hit = this.hitterAtSwing
        if (
          swing &&
          hit &&
          parent?.id === hit.parent &&
          t.actor === hit.actor &&
          first.ms >= hit.latest.ms &&
          first.ms - hit.latest.ms <= 350 &&
          Math.hypot(first.u - hit.latest.u, first.v - hit.latest.v) <= hit.latest.h * 0.48 &&
          points.length >= 4 &&
          points.every((p, i) => p.id === hit.actor && (!i || p.ms - points[i - 1].ms <= 230))
        ) {
          signals.push('batterRun')
          this.hitterAtSwing = null
        }
        t.event = this.event('run', first.ms, signals, points, null, parent)
        t.event.view = 'running'
        t.event.shotStart = this.shotStart
      } else {
        const e = t.event
        if (last.ms - e.player.at(-1).ms < 60) continue
        if (e.kind === 'stance') {
          e.kind = 'run'
          e.signals = ['bodyTravel', running]
          this.recent.set('run', e)
        }
        if (running === 'firstLane' && !e.signals.includes(running)) e.signals.push(running)
        if (e.player.length >= 36) e.player = compactRun(e.player)
        e.player.push({ ...point(last), joints: last.joints })
        e.endMs = e.confirmed = last.ms
        this.changed.push(e)
      }
    }
    this.baseStances(f)
    for (const person of people) {
      if (person.role !== 'moving') {
        const t = this.fieldPlayers.tracks.find((t) => t.id === person.id && t.event?.kind === 'stance')
        if (t) person.runId = t.event.id
        if (swing && this.roles.view === 'plate') {
          const found = this.roles.people.find((q) => q.id === person.id)
          if (found) person.role = found.role
        }
        continue
      }
      const track = this.fieldPlayers.tracks.find((t) => t.id === person.id)
      if (!track) continue
      person.trail = track.points.filter((p) => this.ms - p.ms <= 520).map(point)
      if (track.event) person.runId = track.event.id
      if (track.event?.signals.includes('batterRun')) person.batterStart = track.event.player[0]
    }
    return people
  }
  slideStep(f, pixels, people) {
    const parent = this.fieldLink(f.ms)
    if (!parent || !f.infieldBurst || this.lastPose !== f.ms || f.firstLane || this.secondBase.pair)
      return people
    const track = this.dive.update(f, pixels, people)
    if (!track || track.blocked) return people
    if (!track.events) {
      const duplicate = this.fieldPlayers.tracks.some(
        (t) =>
          t.event &&
          (t.id === track.id ||
            t.event.player.some((p) =>
              track.low.some((q) => q.ms === p.ms && Math.hypot(p.x - q.x, p.y - q.y) < q.w * 0.31)
            ))
      )
      if (duplicate) {
        track.blocked = true
        return people
      }
      const ms = track.low[0].ms
      const moving = this.event('run', ms, ['bodyTravel', 'headSlide'], [], null, parent)
      const still = this.event('stance', ms, ['besideSlide'], [], null, parent)
      track.events = [moving, still]
    }
    const [moving, still] = track.events
    let start = 0
    if (track.low.length > 36) start = track.low.length - 36
    // Keep the first observed approach on long slides, decimating the
    // middle rather than shifting the beginning on each update.
    const included = (_, k) =>
      !start || k === 0 || k === track.low.length - 1 || k % Math.ceil(track.low.length / 34) === 0
    moving.player = track.low.filter(included).map((q) => ({ ...point(q), outline: [q.w, q.h] }))
    still.player = track.standing.filter(included).map(posePoint)
    for (const e of track.events) {
      e.view = 'running'
      e.shotStart = this.shotStart
      e.endMs = e.confirmed = f.ms
      if (!this.changed.includes(e)) this.changed.push(e)
    }
    const a = track.low.at(-1),
      b = track.standing.at(-1)
    const others = people.filter(
      (p) => p.id === track.id || Math.hypot(p.x + p.w / 2 - a.x, p.y + p.h / 2 - a.y) > a.w * 0.4
    )
    const near = others.find((p) => p.id === track.id)
    if (near) {
      near.trackPan = point(b).pan ?? [0, 0]
      near.slide = 'besideSlide'
    }
    others.push({
      id: 'slide',
      x: a.x - a.w / 2,
      y: a.y - a.h / 2,
      w: a.w,
      h: a.h,
      role: 'moving',
      foot: a.foot,
      slide: 'headSlide',
      trackPan: point(a).pan ?? [0, 0],
      runId: moving.id,
      trail: moving.player.slice(-16)
    })
    return others
  }
  secondStep(f, pixels, people) {
    const parent = this.fieldLink(f.ms)
    if (!parent && !this.pending) return people
    if (f.grass < 0.14 || f.clay < 0.04 || f.ms - (parent ?? this.pending).ms > 4900) return people
    const pair = this.secondBase.update(pixels, f.ms, f.shift)
    if (!pair || !parent) return people
    const sample = ({ x, y, ms, foot, diamond }) => ({ x, y, ms, foot, diamond })
    // A close crop can already be tracking one of the two people.
    // Never start a second event on the same observed body.
    for (const t of pair) {
      if (t.event) continue
      if (
        this.fieldPlayers.tracks.some(
          (r) =>
            r.event &&
            r.points.some((q) => t.points.some((p) => p.ms === q.ms && Math.hypot(p.x - q.x, p.y - q.y) < 8))
        )
      )
        return people
    }
    for (const [i, t] of pair.entries()) {
      const last = t.points.at(-1)
      if (f.ms - last.ms > 125) continue
      const signal = i ? 'coverSecond' : 'towardSecond'
      if (!t.event) {
        const steps = t.points.slice(-36).map(sample)
        t.event = this.event('run', steps[0].ms, ['bodyTravel', 'silhouette', signal], steps, null, parent)
        Object.assign(t.event, { view: 'running', shotStart: this.shotStart, endMs: last.ms })
        t.event.player = steps
      } else if (last.ms - t.event.endMs >= 60) {
        const e = t.event
        if (e.player.length === 36) e.player = e.player.filter((_, k) => k % 2 === 0)
        e.player.push(sample(last))
        e.endMs = e.confirmed = last.ms
        this.changed.push(e)
      }
      const id = 'second-' + i
      people = people.filter(
        (q) =>
          q.second ||
          Math.hypot(q.x + q.w / 2 - last.x, q.y + q.h / 2 - last.y) > Math.min(13, 0.5 * Math.max(q.w, q.h))
      )
      people.push({
        id,
        role: 'moving',
        second: signal,
        x: last.x - last.w / 2,
        y: last.y - last.h / 2,
        w: last.w,
        h: last.h,
        foot: last.foot,
        diamond: last.diamond,
        trail: t.points.filter((p) => p.ms >= f.ms - 520).map(sample),
        runId: t.event.id
      })
    }
    return people
  }
  finishAfterCut(ms) {
    if (
      this.finishChecked ||
      this.shotPitch ||
      ms - this.shotStart < 650 ||
      ms - this.shotStart > 870 ||
      !this.outline.ready ||
      this.roles.view !== 'plate' ||
      this.platePixels.frames[0]?.ms !== this.shotStart ||
      ms - this.lastPitch?.event.ms < 3600
    )
      return
    const seen = finishPose(this.platePoses, this.outline.zone ?? this.outline.seed, this.shotStart, ms)
    if (!seen) return
    this.finishChecked = true
    this.recent.delete('finish')
    // Only an immediate reverse angle with the trailing leg still aloft
    // can corroborate a delivery in the wide shot. Never join the two
    // pose paths or invent any ball points between them.
    const shot = this.wideDelivery
    let parent
    if (
      shot &&
      seen.signal === 'legRecovery' &&
      (shot.batter.at(-1).x - shot.home) * (seen.batter[0].x - seen.catcher[0].x) < 0 &&
      (!this.recent.has('pitch') || shot.at - this.recent.get('pitch').ms > 3200)
    ) {
      parent = this.event('pitch', shot.at, ['plate', 'backstop', 'arms', 'followThrough'], shot.pitch)
      parent.shotStart = shot.shotStart
      parent.startMs = Math.min(parent.startMs, shot.batter[0].ms)
      parent.endMs = shot.end
      parent.backstopHome = shot.home
      parent.platePlayers = { batter: shot.batter.map(posePoint) }
      this.lastPitch = { event: parent, track: shot.pitch, phases: [] }
    }
    const e = this.event('finish', this.shotStart, ['plateReturn', seen.signal], seen.pitch, null, parent)
    e.shotStart = this.shotStart
    e.platePlayers = {
      batter: seen.batter.slice(-24).map(posePoint),
      catcher: seen.catcher.slice(-24).map(posePoint)
    }
  }
  fieldLink(ms) {
    const pitch = this.fieldParent
    return pitch && ms >= pitch.ms && ms - pitch.ms <= 9500 ? pitch : null
  }
  observeFlight(paths, classified) {
    if (classified) {
      this.looseFlight = null
      this.lastFlight = classified
      return
    }
    const candidate = paths.find(
      (p) =>
        clearFlight(p, this.roles.people) &&
        !attachedTexture(p, this.sampler.previous) &&
        // The hand can be bright throughout the wind-up behind the pitcher.
        !(
          this.roles.view === 'plate' &&
          this.pitcherAnchor &&
          this.plateAnchor &&
          p.points.every(
            (q) => (q.x - this.pitcherAnchor.x) * (this.plateAnchor.x - this.pitcherAnchor.x) < 0
          )
        ) &&
        !this.roles.people.some((person) => {
          const head = person.joints?.[0]
          return head?.c >= 0.14 && dist(p.points.at(-1), head) < Math.max(12, Math.min(32, person.h * 0.13))
        })
    )
    if (candidate) {
      this.lastFlight = candidate
      this.looseFlight = candidate
    }
    const points = this.looseFlight?.points
    if (!points || this.ms - points.at(-1).ms < 90) return
    const pending = this.looseFlight
    this.looseFlight = null
    // Give the pose detector time to attach a pitch or a throw. A single
    // trajectory must not get counted again when that classification arrives.
    if ([...this.recent.values()].some((e) => sharedPoints(e.ball, points))) return
    const pitch = this.shotPitch
    if (pitch?.kind === 'repeat' && this.ms - pitch.ms < 1800) return
    if (steepPitch(points, this.deliveryCheck, pitch)) {
      this.pitch(this.deliveryCheck.track, ['plate', 'plateFlight', 'fallingBall'], pending)
      if (sharedPoints(pitch.ball, points)) return
    }
    this.event('flight', points[0].ms, ['consistentBall', 'relativeMotion'], [], pending)
  }
  observeCamera(path, paths = []) {
    const { signal, points } = path
    const view =
      signal === 'openField' || signal === 'infieldBall'
        ? 'field'
        : signal === 'pitchStreak'
          ? 'mound'
          : 'detail'
    const pitch = this.shotPitch
    if (signal === 'pitchStreak' && pitch?.view === 'mound' && Math.abs(points[0].ms - pitch.ms) <= 440) {
      if (!pitch.ball.length) this.event(pitch.kind, points[0].ms, [signal], [], path)
      this.lastFlight = { points: pitch.ball, view }
      this.looseFlight = null
      return
    }
    const thrown = view === 'field' && this.roles.view === 'field' && isThrow(path, paths, this.bodyHistory)
    let e = this.cameraEvent
    // Only join segments sharing a measured location at the same instant.
    // A bounce can share a pivot, a new shot or a nearby return throw cannot.
    const continuing = sharedPoints(e?.ball, points)
    if (signal === 'infieldBall' && !continuing && e?.ball.at(-1)?.ms >= points[0].ms) return
    const limit = view === 'field' ? fieldBallLimit : ballLimit
    if (!continuing || e.ball.length >= limit) {
      const segment = continuing ? points.filter((p) => p.ms >= e.ball.at(-1).ms) : points
      if (segment.length < 2) return
      const kind = thrown ? 'throw' : 'flight'
      this.recent.delete(kind)
      e = this.event(kind, segment[0].ms, [signal], [], { points: segment }, this.fieldLink(segment[0].ms))
      e.view = view
      if (view === 'field') e.shotStart = this.shotStart
      this.cameraEvent = e
      this.cameraSubject = null
    } else {
      const last = e.ball.at(-1).ms
      // A larger ball may become identifiable a few frames later. Keep
      // measured positions inside the previous gap as well as the new tip.
      const overlap = (signal === 'openField' || path.groundTrack) && e.signals.includes('infieldBall')
      const added = points
        .filter((p) => p.ms > last || (overlap && p.ms >= e.ball[0].ms && !e.ball.some((q) => q.ms === p.ms)))
        .slice(0, limit - e.ball.length)
      e.ball.push(...added.map(point))
      if (overlap) e.ball.sort((a, b) => a.ms - b.ms)
      e.endMs = e.confirmed = this.ms
      this.changed.push(e)
    }
    if (path.panning && e.view === 'field' && !e.signals.includes('trackingPan'))
      e.signals.push('trackingPan')
    if (view === 'detail' && this.roles.focus) this.attachCloseUp(e)
    if (view === 'field' && !e.player.length && e.shotStart === this.shotStart) {
      const body = besideFlight(e.ball, this.fieldPlayers.tracks, this.shotStart)
      if (body) {
        e.player = body.map(posePoint)
        e.startMs = Math.min(e.startMs, body[0].ms)
        e.signals.push('besideFlight')
      }
    }
    if (thrown && !e.signals.includes('awayFromPlayer')) {
      if (this.recent.get('flight') === e) this.recent.delete('flight')
      e.kind = 'throw'
      e.signals.push('field', 'awayFromPlayer')
      this.recent.set('throw', e)
    }
    this.looseFlight = null
    this.lastFlight = { points: e.ball, view: e.view }
  }
  // Keep measured arms from the same shot alongside a ball in the simulator.
  // The batter and the catcher can alternate as the largest box in the frame.
  attachCloseUp(event) {
    const { focus, view } = this.roles
    if (view !== 'batterClose' && view !== 'pitcherClose') return
    if (this.cameraSubject != null && (this.cameraSubject !== focus.id || event.view !== view)) return
    for (const m of this.bodyHistory.get(focus.id) ?? []) {
      if (
        !m.close ||
        m.role !== focus.role ||
        m.ms < event.ms - 240 ||
        m.ms <= (event.player.at(-1)?.ms ?? -Infinity)
      )
        continue
      if (event.player.length >= 36) break
      if (!m.joints.some((x) => x >= 0)) continue
      this.cameraSubject = focus.id
      event.view = view
      event.startMs = Math.min(event.startMs, m.ms)
      event.player.push({ ...point(m), joints: m.joints })
    }
  }
  // A single outfielder winding up on grass can have the same silhouette
  // as a pitcher. An ascending throw towards the top of this camera has
  // no plate or mound. Link across a cut only after a related swing and
  // a ball off the bat or a switch to the field, never on time alone.
  fieldReturn(f, track, frame) {
    const a = f.points[0],
      b = f.points.at(-1)
    if (
      !frame?.field ||
      frame.moundLayout ||
      this.shotPitch ||
      frame.grass < 0.4 ||
      frame.clay > 0.085 ||
      b.y > height * 0.24 ||
      a.v - b.v < height * 0.13 ||
      Math.abs(b.u - a.u) > (a.v - b.v) * 0.72 ||
      b.ms - a.ms > 475 ||
      f.points.length < 5 ||
      f.points.some((p, i) => i && p.v > f.points[i - 1].v + 2)
    )
      return false
    const prior = this.lastPitch?.event
    const link =
      prior?.kind === 'pitch' &&
      prior.view === 'plate' &&
      this.shotStart > prior.endMs &&
      this.lastBat()?.related === prior.id &&
      ['contact', 'inplay'].some((k) => this.recent.get(k)?.related === prior.id) &&
      a.ms - prior.ms >= 1800 &&
      a.ms - prior.ms <= 9500
        ? prior
        : null
    const old = this.recent.get('throw')
    if (old && !sharedPoints(old.ball, f.points)) this.recent.delete('throw')
    const e = this.event('throw', a.ms, ['field', 'awayFromPlayer', 'highReturn'], track, f, link)
    e.view = 'field'
    e.shotStart = this.shotStart
    this.cameraEvent = e
    return true
  }
  // A return is separate from the incoming pitch and any departing bat
  // contact. Retain one identity while the same measured arc grows.
  plateThrow(frame) {
    const pitch = this.shotPitch
    if (
      !pitch ||
      pitch.kind !== 'pitch' ||
      pitch.view !== 'plate' ||
      pitch.shotStart !== this.shotStart ||
      frame.ms - pitch.ms < 900 ||
      frame.ms - pitch.ms > 4600 ||
      !frame.field ||
      this.fieldParent ||
      ['contact', 'inplay'].some((k) => this.recent.get(k)?.related === pitch.id)
    )
      return
    const path = this.returns.update(pitch, frame, this.sampler.previous)
    if (!path) return
    const points = path.points
    let e = this.recent.get('return')
    if (e && (e.related !== pitch.id || points[0].ms !== e.ms)) return
    if (!e) {
      const flight = this.recent.get('flight')
      if (flight && sharedPoints(flight.ball, points)) {
        this.recent.delete('flight')
        if (this.cameraEvent === flight) this.cameraEvent = null
        e = flight
        e.kind = 'return'
        e.startMs = e.ms = points[0].ms
        e.player = []
        e.related = pitch.id
        this.recent.set('return', e)
      } else e = this.event('return', points[0].ms, ['fromPlate'], [], null, pitch)
      e.shotStart = pitch.shotStart
      e.view = 'plate'
    }
    e.signals = [
      'fromPlate',
      ...(path.shape.side ? ['acrossInfield'] : []),
      ...(path.shape.gap ? ['aboveFrame'] : [])
    ]
    e.ball = points.map(point)
    e.confirmed = e.endMs = frame.ms
    if (!this.changed.includes(e)) this.changed.push(e)
    this.lastFlight = { points: e.ball, view: e.view }
    this.looseFlight = null
  }
  ballStep(paths, frame) {
    const { view, pitcher, batter, people } = this.roles
    const pitch = this.shotPitch
    if (!people.length || this.seen < this.ms - 380) return
    for (const f of paths) {
      const first = f.points[0],
        end = f.points.at(-1)
      const downward = end.y - first.y
      const dx = end.x - first.x
      const player = (p) => this.histories.get(p?.id) ?? []
      if (
        view === 'plate' &&
        this.pitcherAnchor &&
        this.ms - this.pitcherAnchor.ms < 950 &&
        this.plateAnchor &&
        this.ms - this.plateAnchor.ms <= 240
      ) {
        const home = this.plateAnchor,
          pc = this.pitcherAnchor
        const approach = Math.abs(home.x - first.x) - Math.abs(home.x - end.x)
        const rising =
          downward < -65 &&
          -downward > 2.2 * Math.abs(dx) &&
          dist(home, first) < 140 &&
          f.points.length >= 4 &&
          end.ms - first.ms < 205
        if (rising) {
          const track = player(pitcher || pc)
          if (!pitch && batter && track.length >= 5 && track.some((p) => p.lean > 0.16)) {
            const points = this.platePixels.beforeRise(pc, first)
            if (points) this.pitch(track, ['plate', 'plateFlight', 'platePixels'], { points })
          }
          const incoming = this.shotPitch
          const last = incoming?.ball.at(-1)
          if (
            incoming?.kind === 'pitch' &&
            last &&
            incoming.ball.length >= 5 &&
            first.ms - incoming.ms >= 190 &&
            first.ms - incoming.ms <= 610 &&
            last.ms < first.ms &&
            first.ms - last.ms <= 185 &&
            dist(last, first) < 90
          ) {
            this.event('contact', first.ms, ['plate', 'outgoing', 'risingBall'], player(batter), f, incoming)
            return f
          }
          continue
        }
        // A shoe below a crouched catcher can travel toward the plate
        // while the ball is still in the glove or the pitcher is walking.
        const lowStep =
          first.y > home.y + 36 &&
          end.y > home.y + 34 &&
          (Math.abs(downward) < 14 || downward > Math.abs(dx) * 0.8)
        if (
          !lowStep &&
          (approach > 18 ||
            (Math.abs(home.x - pc.x) < 100 &&
              dist(home, first) - dist(home, end) > 31 &&
              dist(end, pc) > dist(first, pc) + 18 &&
              f.points.length >= 5)) &&
          dist(home, end) < 157 &&
          Math.abs(first.x - pc.x) < Math.max(236, 0.94 * Math.abs(home.x - pc.x)) &&
          end.y > height * 0.28 &&
          end.y < height * 0.7 &&
          ((home.x - pc.x) * dx > 0 || (Math.abs(home.x - pc.x) < 100 && Math.abs(dx) < 24)) &&
          this.layouts.filter((s) => s === 'plate').length >= 2
        ) {
          const track = player(pitcher || pc)
          const runner = this.recent.get('run')
          if (
            !batter &&
            runner &&
            runner.shotStart === this.shotStart &&
            first.ms >= runner.ms &&
            first.ms - runner.endMs < 1100 &&
            Math.abs(dx) > width * 0.24 &&
            Math.abs(downward) < height * 0.1 &&
            Math.abs(dx) > end.ms - first.ms &&
            !this.shotPitch
          ) {
            // In a pan a defender and runner can briefly line up like the
            // pitcher and catcher. Retain a cross-field ball without
            // starting a new at-bat or joining different sides of a cut.
            const ball = this.event(
              'flight',
              first.ms,
              ['consistentBall', 'relativeMotion'],
              [],
              f,
              this.fieldLink(first.ms)
            )
            if (ball.ms === first.ms) {
              ball.view = 'running'
              ball.shotStart = this.shotStart
            }
            return f
          }
          this.pitch(track.length ? track : (this.delivery?.track ?? []), ['plate', 'towardPlate'], f)
          return f
        }
        if (
          pitch?.kind === 'pitch' &&
          first.ms >= pitch.ms + (pitch.ball.length ? 0 : 155) &&
          first.ms >= (pitch.ball.at(-1)?.ms ?? pitch.ms) - 65 &&
          this.ms - pitch.ms < 1050 &&
          batter &&
          f.distance >= 80 &&
          dist(first, home) < 180 &&
          approach < -55 &&
          downward < 70
        ) {
          this.event('contact', first.ms, ['plate', 'outgoing'], player(batter), f, pitch)
          return f
        }
      } else if (view === 'mound' && pitcher) {
        const c = center(pitcher),
          track = player(pitcher)
        if (
          f.distance > 85 &&
          (pitchMotion(track) || (end.ms - first.ms < 440 && leavesHand(f.points, track))) &&
          dist(end, c) > dist(first, c) + 60 &&
          dist(first, c) < pitcher.h * 0.95 &&
          first.y < c.y + pitcher.h * 0.15 &&
          track.length >= 3 &&
          peak(track, (p) => p.reach) > 0.21
        ) {
          if (this.fieldReturn(f, track, frame)) return { ...f, view: 'field' }
          this.pitch(track, ['mound', 'awayFromHand'], f)
          return f
        }
      }
    }
  }
  async findPeople(pixels, frame, pending) {
    if (
      !this.detect.detail ||
      !frame.field ||
      pending >= 2 ||
      (this.fieldUntil > frame.ms &&
        !((frame.plateSetup ?? frame.plateBands) && frame.ms - this.shotStart < 950 && !this.fieldParent)) ||
      this.postSwing(frame.ms) ||
      Math.abs(frame.dx) + Math.abs(frame.dy) > 4
    )
      return this.detect(pixels)
    const confirmed = (people, detail = false) => {
      const view = layout(
        people.map((p) => ({ ...p })),
        frame
      )
      if (view.view !== 'plate' || !view.pitcher || !view.batter || !view.catcher) return false
      if (!detail) return true
      // When enlarged, even spectators behind home may become visible to
      // the pose model. Only accept the pair at the playable baseline.
      return (
        bottom(view.pitcher) >= height * 0.66 &&
        Math.min(bottom(view.batter), bottom(view.catcher)) >= height * 0.54 &&
        bottom(view.pitcher) - Math.min(bottom(view.batter), bottom(view.catcher)) < height * 0.19 &&
        (!this.plateAnchor ||
          frame.ms - this.plateAnchor.ms > 480 ||
          dist(this.plateAnchor, center(view.catcher)) < height * 0.14)
      )
    }
    if (frame.ms < this.zoomPlate && !frame.cut) {
      const zoom = await this.detect.detail(pixels)
      if (confirmed(zoom)) return zoom
      const expanded = await recoverReceiver(zoom, frame, (crop) => this.detect.detail(pixels, crop))
      if (expanded) return expanded
      this.zoomPlate = -Infinity
      return this.detect(pixels)
    }
    if (frame.ms < this.detailUntil && !frame.cut) {
      const detail = await this.detect.detail(pixels)
      if (confirmed(detail, true)) return detail
      this.detailUntil = -Infinity
      return this.detect(pixels)
    }
    const people = await this.detect(pixels)
    const aligned = await this.outline.complete(people, frame, pixels, this.detect, pending)
    if (aligned) return aligned
    const rear = foregroundPlate(people, frame)
    if (rear) {
      const third = lowCatcher(rear, await this.detect.detail(pixels, rear.crop))
      // Preserve every full-frame person. Only add a unique crouching
      // pose from the strip previously occluded by the batter.
      if (third) return [...people, third]
    }
    if (people.length === 3 && (frame.cut || frame.ms >= this.retryCatcher)) {
      const view = layout(
        people.map((p) => ({ ...p })),
        frame
      )
      const occluded = (frame.plateSetup ?? frame.plateBands) && hiddenCatcher(view)
      if ((occluded || uprightPair(view)) && frame.ms >= this.catcherZoom) {
        this.catcherZoom = frame.ms + 86
        const detail = await this.detect.detail(pixels)
        const extra =
          recoverCatcher(view, detail) ||
          (occluded &&
            (crouchingBetween(occluded, detail) ||
              crouchingBetween(occluded, await this.detect.detail(pixels, occluded.crop))))
        if (extra) {
          this.retryCatcher = frame.ms
          return [...people, extra]
        }
        // When the plate umpire and catcher overlap, the lower pose can
        // emerge for one frame at a time. One bounded burst per shot.
        if (occluded && this.catcherBurst === -Infinity) this.catcherBurst = frame.ms + 510
        // One missed detection in an established shot is common during
        // the delivery. Back off only when the crop has not been useful.
        if (frame.ms - this.retryCatcher > 250) this.retryCatcher = frame.ms + 400
      }
    }
    // Score graphics, news captions and a foreground runner can hide one
    // or both people at the plate in the full 320-pixel pose input. Probe
    // the original central pixels only if the ground has two turf strips
    // with dirt in between and no complete group was found.
    if (
      (frame.plateSetup ?? frame.plateBands) &&
      frame.grass + frame.clay < 0.47 &&
      !confirmed(people) &&
      (frame.cut || frame.ms - this.shotStart < 650 || frame.ms >= this.retryPlate) &&
      !people.some((p) => p.h > height * 0.67)
    ) {
      this.retryPlate = frame.ms + 380
      const zoom = await this.detect.detail(pixels)
      const trio = layout(
        zoom.map((p) => ({ ...p })),
        frame
      )
      if (
        returnsToPlate(trio, frame) &&
        Math.abs(center(trio.pitcher).x - center(trio.catcher).x) > width * 0.19
      ) {
        this.zoomPlate = frame.ms + 550
        return zoom
      }
      const expanded = await recoverReceiver(zoom, frame, (crop) => this.detect.detail(pixels, crop))
      if (expanded) {
        this.zoomPlate = frame.ms + 550
        return expanded
      }
      if (trio.pitcher && trio.catcher && !trio.batter && frame.ms - this.shotStart < 450) {
        const box = await this.detect.detail(pixels, {
          scale: 0.5,
          left: center(trio.catcher).x >= width / 2 ? 332 : 148,
          top: 103
        })
        const extra = box.filter(
          (p) =>
            p.h > trio.catcher.h * 1.24 &&
            Math.abs(bottom(p) - bottom(trio.catcher)) < 35 &&
            Math.abs(center(p).x - center(trio.catcher).x) > 54
        )
        if (extra.length === 1) {
          const group = [...zoom, extra[0]]
          if (
            returnsToPlate(
              layout(
                group.map((p) => ({ ...p })),
                frame
              ),
              frame
            )
          )
            return group
        }
      }
    }
    if (!distantPair(people, frame) || confirmed(people)) return people
    if (
      this.roles.compressed &&
      this.plateAnchor &&
      frame.ms - this.plateAnchor.ms < 200 &&
      this.roles.pitcher &&
      this.roles.batter &&
      this.roles.catcher
    )
      return people
    const detail = await this.detect.detail(pixels)
    if (!confirmed(detail, true)) return people
    // Re-check the complete view regularly, even without an edit.
    this.detailUntil = frame.ms + 750
    return detail
  }
  // A catcher leaning out of view can make the camera appear to switch
  // to field play in the middle of a pitch. Reuse a recent complete trio
  // only within the same shot. A new pitch still needs an incoming path.
  obscuredDelivery(ms) {
    if (
      this.shotPitch ||
      this.deliveryCheck ||
      this.roles.view !== 'field' ||
      !this.pitcherAnchor ||
      !this.plateAnchor ||
      ms - this.plateAnchor.ms > 210 ||
      ms - this.pitcherAnchor.ms > 210 ||
      !this.layouts.includes('plate') ||
      ms < this.practiceUntil ||
      (this.lastPitch && ms - this.lastPitch.event.ms < 3200)
    )
      return
    const track = this.histories.get(this.pitcherAnchor.id)
    const recent = track?.filter((p) => p.ms >= ms - 1150)
    if (
      !recent ||
      recent.length < 5 ||
      !recent.some((p) => p.lift > 0.22) ||
      !recent.some((p) => p.ms >= ms - 500 && p.reach > 0.4) ||
      !this.platePoses.some((p) => p.role === 'batter' && ms - p.ms <= 240)
    )
      return
    this.deliveryCheck = {
      at: ms,
      next: ms + 650,
      obscured: true,
      pitcher: this.pitcherAnchor,
      home: this.plateAnchor,
      track: [...track]
    }
  }
  rememberDelivery(track) {
    // A compressed highlight may cut directly to the next pitcher. The
    // ordinary cooldown remains in force unless a separate arc is measured.
    const afterEdit =
      !this.shotPitch &&
      this.plateReturn &&
      this.lastPitch?.event.kind === 'pitch' &&
      this.shotStart > this.lastPitch.event.endMs &&
      this.ms - this.lastPitch.event.ms > 1200
    if (
      this.roles.view !== 'plate' ||
      !this.roles.batter ||
      !this.roles.catcher ||
      !this.pitcherAnchor ||
      !this.plateAnchor ||
      this.ms < this.practiceUntil ||
      (!afterEdit && (this.shotPitch?.kind !== 'pitch' || this.shotPitch.ball.length))
    )
      return
    this.deliveryCheck ??= { at: this.ms, next: this.ms + 610, afterEdit }
    const c = this.deliveryCheck
    if (this.ms - c.at > 510) return
    c.pitcher = this.pitcherAnchor
    c.home = this.plateAnchor
    c.track = track
  }
  recoverDelivery(ms, closing) {
    const c = this.deliveryCheck
    if (!c) return
    if (this.shotPitch?.ball.length || this.shotPitch?.kind === 'repeat' || ms - c.at > 1160) {
      this.deliveryCheck = null
      return
    }
    if (!closing && ms < c.next) return
    c.next = ms + 230
    const points = this.platePixels.findDelivery(c)
    if (!points) return
    if (
      c.obscured &&
      (points.length < 7 ||
        points[0].ms < c.at - 245 ||
        dist(points[0], points.at(-1)) < 78 ||
        points.at(-1).ms - points[0].ms < 170)
    )
      return
    this.deliveryCheck = null
    const flight = { points, view: 'plate' }
    this.pitch(c.track, ['plate', 'plateFlight', 'platePixels'], flight)
    if (!closing && sharedPoints(this.shotPitch?.ball, points)) this.lastFlight = flight
  }
  checkArrival(ms) {
    if (!this.fromSide || this.shotPitch || this.roles.view !== 'plate' || ms - this.shotStart > 570) return
    const { pitcher, batter, catcher } = this.roles
    const frames = this.platePixels.frames
    if (frames.length < 9 || frames[0].ms !== this.shotStart) return
    this.fromSide = false
    if (!pitcher || !batter || !catcher || this.plateReturn) return
    const track = this.histories.get(pitcher.id)
    if (
      !track ||
      track.length < 2 ||
      !track.some((p) => p.ms - this.shotStart <= 150 && (p.lean > 0.14 || p.lift > 0.13))
    )
      return
    const points = this.platePixels.findArrival(this.pitcherAnchor, this.plateAnchor)
    if (!points) return
    const flight = { points, view: 'plate' }
    this.pitch(track, ['plate', 'plateFlight', 'cutArrival'], flight)
    if (this.shotPitch?.signals.includes('cutArrival')) this.shotPitch.shotStart = this.shotStart
    if (sharedPoints(this.shotPitch?.ball, points)) this.lastFlight = flight
  }
  checkStreak(ms, closing) {
    // Test short-exposure differences too. A fast transverse pitch can
    // smear across the backdrop and be too wide for the round-ball test.
    // Require a mound and a plate group on the same fixed shot.
    const pitch = this.shotPitch
    if (
      (!closing && ms < this.streakCheck) ||
      this.outline.ready ||
      this.platePixels.frames.length < 11 ||
      this.zonePanel.frames.length < 2 ||
      !this.pitcherAnchor ||
      !this.plateAnchor ||
      this.roles.focus ||
      ms - this.plateAnchor.ms > 370 ||
      ms - this.pitcherAnchor.ms > 370 ||
      Math.abs(this.pitcherAnchor.x - this.plateAnchor.x) < 175 ||
      (pitch && (pitch.kind !== 'pitch' || pitch.view !== 'plate' || ms - pitch.ms > 860)) ||
      this.fieldParent ||
      this.ms < this.practiceUntil
    )
      return
    const poses = this.platePoses.filter((p) => ms - p.ms < 1000)
    const track = poses.filter((p) => p.id === this.pitcherAnchor.id && p.role === 'pitcher')
    if (
      track.length < 3 ||
      !track.some((p) => p.reach > 0.3 || p.stride > 0.4 || p.lean > 0.22) ||
      poses.filter((p) => p.role === 'batter').length < 2 ||
      poses.filter((p) => p.role === 'catcher').length < 2
    )
      return
    this.streakCheck = ms + 174
    const home = { ...this.plateAnchor }
    const points = deliveryCenters(
      this.platePixels.frames,
      platePixelTop,
      this.pitcherAnchor,
      home,
      ms - 550,
      true,
      true
    )
    if (
      !points ||
      Math.abs(points[0].x - this.pitcherAnchor.x) > 205 ||
      !track.some((p) => Math.abs(p.ms - points[0].ms) < 338)
    )
      return
    if (pitch?.ball.length) {
      // A swinging bat can cross near home. Only extend the measured
      // path for the same delivery with at least two spatial matches.
      const fresh = points.filter((p) => !pitch.ball.some((q) => q.ms === p.ms))
      let shared = 0,
        inside = 0
      for (const q of pitch.ball) {
        const k = points.findIndex((p) => p.ms >= q.ms)
        if (k < 0) continue
        const b = points[k],
          a = points[k - 1]
        if (q.ms === b.ms) {
          if (dist(b, q) < 6) shared++
        } else if (a && b.ms - a.ms <= 105) {
          const s = (q.ms - a.ms) / (b.ms - a.ms)
          if (Math.hypot(q.x - a.x - (b.x - a.x) * s, q.y - a.y - (b.y - a.y) * s) < 5) inside++
        }
      }
      if (
        !fresh.length ||
        !shared ||
        shared + inside < 2 ||
        points.some((p) => pitch.ball.some((q) => q.ms === p.ms && dist(p, q) > 9)) ||
        this.recent.get('contact')?.related === pitch.id
      )
        return
      pitch.ball = [...pitch.ball, ...fresh.map(point)].sort((p, q) => p.ms - q.ms)
      pitch.startMs = Math.min(pitch.startMs, pitch.ball[0].ms)
      pitch.ms = Math.min(pitch.ms, pitch.ball[0].ms)
      pitch.endMs = pitch.confirmed = ms
      if (!pitch.signals.includes('fastArc')) pitch.signals.push('fastArc')
      if (!this.changed.includes(pitch)) this.changed.push(pitch)
    } else {
      this.pitch(track, ['plate', 'plateFlight', 'fastArc'], { points })
    }
    if (!closing && this.shotPitch?.ball.length && sharedPoints(this.shotPitch.ball, points))
      this.lastFlight = { view: 'plate', points: this.shotPitch.ball }
  }
  finishPlateFlight(ms, closing = false) {
    if (
      this.fadeStart != null &&
      !this.shotPitch &&
      !this.outline.ready &&
      this.roles.view === 'plate' &&
      ms - this.fadeStart <= 720 &&
      this.platePixels.frames[0]?.ms === this.fadeStart &&
      this.zonePanel.frames.length >= 3
    ) {
      const arc = frontalTail(this.platePixels.frames, this.platePoses)
      if (arc) {
        this.pitch(arc.track, ['plate', 'plateFlight', 'cutArrival', 'fadeArc'], { points: arc.points })
        if (this.shotPitch?.signals.includes('fadeArc')) this.shotPitch.shotStart = this.fadeStart
      }
    }
    if (this.outline.side && !this.shotPitch && this.outline.zone) {
      const arc = this.outline.cutArc(this.platePixels.frames, this.platePoses, ms)
      if (arc) {
        this.pitch(arc.track, ['plate', 'plateFlight', 'zoneArc', 'cutArrival'], { points: arc.points })
        if (this.shotPitch) this.shotPitch.shotStart = this.shotStart
      }
    }
    if (
      this.outline.ready &&
      (!this.shotPitch || ms - this.shotPitch.ms < 1020 || ms - this.shotPitch.ms > 3600)
    ) {
      const arc = this.outline.arc(this.platePixels.frames, this.platePoses, ms, closing)
      if (arc) {
        this.pitch(arc.track, ['plate', 'plateFlight', 'zoneArc'], { points: arc.points })
        if (!closing && sharedPoints(this.shotPitch?.ball, arc.points))
          this.lastFlight = { view: 'plate', points: arc.points }
      }
    }
    if (!closing) this.checkArrival(ms)
    if (!this.shotPitch && this.roles.view === 'plate' && ms - this.shotStart <= 930 && !this.plateReturn) {
      const arc = this.outline.lateArrival(this.platePixels.frames, this.platePoses, this.shotStart)
      if (arc) {
        const signals = ['plate', 'plateFlight', 'lateArrival']
        if (arc.fade) signals.push('dissolve')
        if (arc.deflection) signals.push('deflection')
        if (arc.panel) signals.push('movingPanel')
        this.pitch(arc.track, signals, { points: arc.points })
        if (this.shotPitch?.signals.includes('lateArrival')) this.shotPitch.shotStart = this.shotStart
      }
    }
    this.recoverDelivery(ms, closing)
    this.checkStreak(ms, closing)
    if (
      !this.outline.ready &&
      this.roles.view === 'plate' &&
      ms - this.shotStart >= 550 &&
      ms - this.shotStart <= 1230 &&
      (closing || ms >= this.arcCheck) &&
      (!this.shotPitch ||
        (this.shotPitch.kind === 'pitch' &&
          (!this.shotPitch.ball.length || this.shotPitch.signals.includes('editedArc'))))
    ) {
      this.arcCheck = ms + 98
      const arc = editedArc(
        this.platePixels.frames,
        platePixelTop,
        this.platePoses,
        this.pitcherAnchor?.id,
        ms
      )
      if (arc) {
        this.pitch(arc.track, ['plate', 'plateFlight', 'editedArc'], { points: arc.points })
        if (!closing && sharedPoints(this.shotPitch?.ball, arc.points))
          this.lastFlight = { view: 'plate', points: arc.points }
      }
    }
    this.settlePitch(ms, closing)
    this.holdMotion(ms)
    const extraPoints = this.platePixels.measure(this.shotPitch, ms, closing)
    if (extraPoints) {
      const e = this.shotPitch
      const show = sharedPoints(e.ball, this.lastFlight?.points ?? [])
      e.ball = extraPoints
      e.startMs = Math.min(e.startMs, extraPoints[0].ms)
      e.endMs = Math.max(e.endMs, extraPoints.at(-1).ms)
      e.confirmed = ms
      if (!e.signals.includes('platePixels')) e.signals.push('platePixels')
      if (!this.changed.includes(e)) this.changed.push(e)
      if (show && !closing) this.lastFlight = { points: e.ball, view: e.view }
    }
    const p = this.shotPitch,
      swing = this.lastBat()
    if (
      p?.kind !== 'pitch' ||
      p.view !== 'plate' ||
      p.ball.length < 4 ||
      swing?.related !== p.id ||
      this.recent.get('contact')?.related === p.id ||
      this.exitChecked === p.ball ||
      p.ms < this.shotStart ||
      ms - p.ms > 1450
    )
      return
    const wait = ms - p.ball.at(-1).ms
    if (wait < (closing ? 210 : 585)) return
    this.exitChecked = p.ball
    const points = this.platePixels.afterSwing(p, swing)
    if (!points) return
    const e = this.event('contact', points[0].ms, ['plate', 'outgoing', 'exitTrack'], [], { points }, p)
    e.view = 'plate'
    if (!closing) this.lastFlight = { points: e.ball, view: 'plate' }
  }
  async scan(ms, pixels, blocked = null, pending = 0) {
    this.ms = ms
    this.changed = []
    this.stats.frames++
    if (blocked) return this.block(ms, blocked)
    const info = inspectField(pixels)
    if (info.black) return this.block(ms, 'black')
    const priorField = this.sampler.lastField
    const f = this.sampler.sample(pixels, ms, info)
    f.roleNet = this.detect?.roles
    const fade =
      !f.cut &&
      !this.shotPitch &&
      !this.plateAnchor &&
      info.field &&
      f.plateBands &&
      f.delta > 8 &&
      f.moving > 0.158 &&
      f.moving < 0.55 &&
      priorField?.grass < 0.1 &&
      f.grass > priorField.grass + 0.025 &&
      Math.abs(f.dx) + Math.abs(f.dy) < 3 &&
      !!zoneLayout(this.sampler.previous)
    if (fade) f.cut = true
    this.outline.enter(f, pixels)
    // Turf bands may be obscured by a lower-third gradient. The empty
    // rectangle only opens a pose search. No marks enter motion tracking.
    f.plateSetup =
      f.plateBands ||
      !!(
        info.field &&
        info.grass > 0.06 &&
        info.clay > 0.05 &&
        info.grass + info.clay < 0.46 &&
        zoneLayout(this.sampler.previous)
      )
    if (
      !f.cut &&
      plateEdit(f, this.shotPitch, this.deltas, this.pitcherAnchor, this.plateAnchor, this.sampler)
    )
      f.cut = true
    const toField = !this.fieldParent && fieldCutAfterPitch(f, this.shotPitch, this.deltas, priorField)
    if (toField) f.cut = true
    // Consecutive deliveries from one fixed camera can have very similar
    // color histograms. A single large step after a stable view still marks
    // an edit. Suppress this test during pans and the original ball flight.
    if (
      !f.cut &&
      this.shotPitch?.view === 'plate' &&
      ms - this.shotPitch.ms > 600 &&
      this.layouts.includes('plate') &&
      ((f.delta > 24 && f.moving > 0.33) ||
        (f.plateBands &&
          f.delta > 18 &&
          f.moving > 0.25 &&
          this.lastBat()?.related === this.shotPitch.id &&
          this.deltas.slice(-4).every((v) => v * 3.5 < f.delta))) &&
      Math.abs(f.dx) + Math.abs(f.dy) <= 4 &&
      this.deltas.length >= 4 &&
      this.deltas.slice(-4).every((d) => d < 12)
    )
      f.cut = true
    if (f.cut) {
      if (f.shift.x || f.shift.y) f.shift = this.sampler.shift = { x: 0, y: 0 }
      const prior = this.shotPitch
      // A hitter leaving home can remove the usual three-person layout
      // just before the cut. Keep this short transition tied to a delivery
      // only when a moving player was observed immediately after it.
      const leaving = this.recent.get('run')
      const fromPlate =
        toField ||
        this.layouts.includes('plate') ||
        (prior?.view === 'plate' &&
          prior.platePlayers?.batter &&
          prior.ball.length >= 4 &&
          !this.fieldParent &&
          ms - this.plateSeen <= 750 &&
          leaving?.shotStart === this.shotStart &&
          leaving.ms >= prior.ms &&
          ms - leaving.endMs <= 265)
      if (!f.gap) this.stats.cuts++
      if (f.gap && this.previous != null) this.stats.gaps++
      if (f.gap) {
        this.fieldSeen = -Infinity
        this.lastPitch = null
        this.recent.clear()
        this.heldPitch = null
      }
      // Only images still in the previous shot can complete its flight.
      if (!f.gap) this.finishPlateFlight(ms, true)
      const fromSide =
        !f.gap &&
        !prior &&
        info.field &&
        !this.fieldParent &&
        (!this.lastPitch || ms - this.lastPitch.event.ms > 3200) &&
        sideExtension(this.bodyHistory, ms)
      const wideSide =
        !fromSide &&
        !prior &&
        !f.gap &&
        info.field &&
        !this.fieldParent &&
        (!this.lastPitch || ms - this.lastPitch.event.ms > 3200) &&
        wideStride(this.bodyHistory, ms)
      const wideDelivery =
        !f.gap &&
        !prior &&
        !this.fieldParent &&
        info.field &&
        !fade &&
        (!this.lastPitch || ms - this.lastPitch.event.ms > 4600)
          ? this.backstop.beforeCut(ms, this.shotStart)
          : null
      // Keep the current image as the starting frame of the new shot.
      this.breakShot(true)
      this.wideDelivery = wideDelivery
      if (fade) this.fadeStart = ms
      this.fromSide = fromSide
      if (wideSide) this.outline.cutMs = ms
      if (f.gap) this.uniforms.cut(false)
      this.pending =
        !f.gap && info.field && fromPlate && prior?.kind === 'pitch' && ms - prior.ms < 2550 ? prior : null
      if (this.pending) this.fieldUntil = ms + 7000
    }
    this.previous = ms
    this.outline.observe(f, this.sampler.previous)
    if (
      info.field &&
      (this.roles.view === 'plate' || f.plateSetup || f.cut) &&
      (!this.shotPitch || ms - this.shotPitch.ms <= 440)
    ) {
      this.deliveryPhases.push(signature(pixels))
      if (this.deliveryPhases.length > 64) this.deliveryPhases.shift()
    }
    if (!f.cut) {
      this.deltas.push(f.delta)
      if (this.deltas.length > 45) this.deltas.shift()
    }
    // A wall or crowd can occupy the entire background of a tight shot.
    // Probe those scenes at reduced cadence until an athlete comes into view.
    const active = info.field || !this.notField || this.roles.focus || ms - this.seen <= 220
    let interval = active ? this.poseInterval : Math.max(180, this.poseInterval)
    const afterPlate = this.pending || this.fieldLink(ms)
    if (info.field && pending < 2 && afterPlate && !this.diamond.lane && !this.secondBase.pair)
      this.bagZoom.update(pixels, ms)
    if (
      info.field &&
      pending < 2 &&
      afterPlate &&
      ms - afterPlate.ms < 3600 &&
      ms - this.shotStart < 1100 &&
      f.grass + f.clay > 0.43 &&
      f.clay > 0.13 &&
      f.moving > 0.095 &&
      f.delta > 7 &&
      f.delta < 22
    ) {
      this.infieldBurst = ms + 208
    }
    if (info.field && pending < 2 && afterPlate && ms <= this.infieldBurst) {
      f.infieldBurst = true
      interval = Math.min(interval, 31)
    }
    if (info.field && pending < 2 && ms <= this.catcherBurst) interval = Math.min(30, interval)
    // A short arm sweep can fit between two regular pose samples. Limit
    // the burst to a tracked dark uniform after an observed first-base run.
    if (info.field && pending < 2 && !this.firstCall.seen && ms <= this.firstCall.burstUntil)
      interval = Math.min(30, interval)
    // Under load, preserve the frame cadence for small balls and uniforms.
    // A cut, close-up or a return to the plate still gets a full pose pass.
    if (pending >= 2 && info.field && this.roles.view === 'field' && info.grass + info.clay > 0.42) {
      const distant = !this.roles.people.some((p) => p.h > height * 0.32)
      interval = Math.max(interval, distant ? 240 : 128)
    }
    if (!this.detect && this.roles.view === 'other' && info.field) this.roles.view = 'field'
    if (this.detect && ((info.field && this.notField > 0) || ms - this.lastPose >= interval)) {
      let people = await this.findPeople(pixels, f, pending)
      const rising =
        this.roles.view === 'field' &&
        !f.strikeRoles &&
        this.fieldLink(ms) &&
        riseWindow(this.fieldPlayers.tracks, f)
      if (
        pending < 2 &&
        !f.cut &&
        info.field &&
        this.detect.detail &&
        this.diamond.fit &&
        this.diamond.lane &&
        ['field', 'mound'].includes(this.roles.view)
      ) {
        const crop = firstCrop(this.diamond.fit)
        const detail = await this.detect.detail(pixels, crop)
        const { left, top, scale } = crop
        const inside = (p) =>
          p.x > left + 5 &&
          p.y > top + 5 &&
          p.x + p.w < left + width * scale - 5 &&
          p.y + p.h < top + height * scale - 5
        const focus = detail.filter(inside)
        if (focus.length)
          people = [
            ...focus,
            ...people.filter(
              (p) => !focus.some((q) => dist(center(p), center(q)) < Math.max(p.h, q.h) * 0.43)
            )
          ]
      }
      if (pending < 2 && rising && this.detect.detail) {
        const { left, top, scale } = rising
        const detail = (await this.detect.detail(pixels, rising)).filter(
          (p) =>
            p.x >= left + 2 &&
            p.y >= top + 2 &&
            p.x + p.w < left + scale * width - 2 &&
            p.y + p.h < top + scale * height - 2 &&
            p.h >= 26
        )
        if (detail.length) {
          f.fieldFocus = true
          for (const p of detail) p.fieldFocus = true
          people = [
            ...detail,
            ...people.filter(
              (p) => !detail.some((q) => dist(center(p), center(q)) < Math.max(p.w, p.h, q.w, q.h) * 0.5)
            )
          ]
        }
      }
      // An in-play wide shot often contains players only 30–60 pixels
      // tall. Read the centre of the original frame, where the camera is
      // following the play. Preserve independent people outside the crop.
      else if (
        pending < 2 &&
        !f.cut &&
        info.field &&
        this.detect.detail &&
        !f.strikeRoles &&
        this.roles.view === 'field' &&
        !(this.diamond.fit && this.diamond.lane) &&
        (this.fieldLink(ms) || this.pending) &&
        f.grass + f.clay > (f.infieldBurst ? 0.43 : 0.49) &&
        !this.roles.people.some((p) => p.h > 155) &&
        !people.some((p) => p.h > 136)
      ) {
        const crop = f.infieldBurst
          ? { scale: 0.45, left: 264, top: 205 }
          : { scale: 0.54, left: 220, top: 170 }
        const focus = (await this.detect.detail(pixels, crop)).filter(
          (p) =>
            p.h >= 24 &&
            p.h < 144 &&
            p.y > crop.top + 4 &&
            p.x > crop.left + 4 &&
            p.x + p.w < crop.left + width * crop.scale - 4 &&
            p.y + p.h < crop.top + height * crop.scale - 4
        )
        if (focus.length) {
          f.fieldFocus = true
          for (const p of focus) p.fieldFocus = true
          people = [
            ...focus,
            ...people.filter(
              (p) => !focus.some((q) => dist(center(p), center(q)) < Math.max(p.h, q.h) * 0.46)
            )
          ]
        }
      } else if (
        pending < 2 &&
        info.field &&
        this.roles.view === 'field' &&
        !(this.diamond.fit && this.diamond.lane) &&
        !f.strikeRoles &&
        this.detect.detail &&
        !people.some((p) => p.h > 170)
      ) {
        this.pairCrop = neighbourPair(people, f, this.pairCrop)
        if (this.pairCrop) {
          f.fieldFocus = true
          const { crop } = this.pairCrop
          const { left, top, scale } = crop
          const focus = (await this.detect.detail(pixels, crop)).filter(
            (p) =>
              p.x >= left + 2 &&
              p.x + p.w <= left + width * scale - 2 &&
              p.y >= top + 2 &&
              p.y + p.h <= top + height * scale - 2 &&
              p.h >= 50 &&
              p.h < 150
          )
          if (focus.length) {
            for (const p of focus) p.fieldFocus = true
            people = [
              ...focus,
              ...people.filter(
                (p) => !focus.some((q) => dist(center(p), center(q)) < Math.max(p.h, q.h) * 0.45)
              )
            ]
          }
        }
      }
      this.poseStep(people, f, pixels)
      // Preserve the pitch and ball cadence under load. Only use the pose
      // measured on this image, never a location held across a dropout.
      const recovery = this.pitcherAfterThrow(ms)
      if (pending < 2 && this.detect.jersey && (this.roles.view === 'plate' || recovery)) {
        for (const batter of [false, true]) {
          if (batter && this.roles.view !== 'plate') continue
          const actor = batter ? this.roles.batter : this.roles.pitcher
          const pose = (!batter && recovery) || (actor && this.bodyHistory.get(actor.id)?.at(-1))
          if (pose?.ms !== ms) continue
          const frames = batter ? this.batterFrames : this.jerseyFrames
          const reading = await this.detect.jersey(pixels, pose.joints, batter)
          if (reading) frames.set(ms, { ...reading, joints: pose.joints })
          for (const at of frames.keys()) {
            if (ms - at < 4200 && frames.size <= 96) break
            frames.delete(at)
          }
        }
      }
    }
    if (
      pending < 2 &&
      this.detect?.detail &&
      !this.shotPitch &&
      !this.fieldParent &&
      f.field &&
      f.grass > 0.14 &&
      f.clay > 0.05 &&
      !f.plateSetup &&
      !this.diamond.lane &&
      (this.roles.view === 'field' || this.roles.view === 'mound') &&
      (ms - this.backstop.fitted <= 350 || !this.roles.people.some((a) => a.h > 117))
    ) {
      await this.backstop.observe(f, pixels, this.lastPose === ms, this.detect.detail)
    }
    // A plate classification can come from overlapping figures at the
    // edge of a wide field. Keep this observation outside all role tracks.
    const priorMound = this.recent.get('moundMotion')
    if (
      pending < 2 &&
      this.lastPose === ms &&
      this.detect?.detail &&
      f.field &&
      !f.cut &&
      !f.gap &&
      f.grass > 0.24 &&
      f.clay > 0.025 &&
      !this.shotPitch &&
      !this.fieldParent &&
      !this.roles.focus &&
      !this.roles.people.some((p) => p.h > 130) &&
      (!priorMound || ms - priorMound.ms > 3200)
    ) {
      const track = await this.wideMound.observe(f, pixels, this.detect.detail)
      if (track && !repeatedMound(track, priorMound)) {
        const event = this.event('moundMotion', ms, ['obliqueMound'], track)
        event.view = 'mound'
        event.shotStart = this.shotStart
      }
    }
    if (this.roles.focus) {
      this.stats.closeFrames++
      if (this.roles.view === 'batterClose') this.stats.batterCloseFrames++
      if (this.roles.view === 'pitcherClose') this.stats.pitcherCloseFrames++
    }
    // A diving pitcher or an overlapping batter may hide a pose for a few
    // frames. Keep only the same shot while the delivery is still unresolved.
    if (info.field && !f.cut && this.roles.view === 'field') this.obscuredDelivery(ms)
    // A pitcher briefly occluding the plate can remove all rear poses.
    // Keep the same shot's short pixel buffer, never its missing bodies.
    const nearPlate =
      this.roles.view === 'mound' &&
      this.shotPitch?.view === 'plate' &&
      ms - this.plateSeen <= 230 &&
      ms - this.shotPitch.ms <= 660 &&
      this.platePixels.frames.length >= 6 &&
      !this.diamond.lane &&
      f.delta < 13 &&
      Math.abs(f.dx) + Math.abs(f.dy) <= 2
    const fadeEntry = this.fadeStart != null && ms - this.fadeStart < 720
    const keepDelivery =
      info.field &&
      !f.cut &&
      (fadeEntry ||
        nearPlate ||
        (this.roles.view === 'mound' &&
          !this.shotPitch &&
          f.plateSetup &&
          this.zonePanel.frames.length >= 3 &&
          ms - this.plateAnchor?.ms <= 520 &&
          ms - this.pitcherAnchor?.ms <= 370 &&
          this.platePixels.frames.length >= 6 &&
          !this.diamond.lane &&
          f.delta < 13 &&
          Math.abs(f.dx) + Math.abs(f.dy) <= 2) ||
        (this.roles.view === 'field' &&
          ((this.deliveryCheck &&
            ms - this.plateAnchor?.ms <= (this.deliveryCheck.obscured ? 830 : 430) &&
            ms - this.deliveryCheck.at <= 1160) ||
            (f.plateSetup &&
              ms - this.plateAnchor?.ms <= 600 &&
              ms - this.pitcherAnchor?.ms <= 600 &&
              !this.diamond.lane &&
              this.platePixels.frames.length > 0))))
    if (
      (!info.field || (this.roles.view !== 'plate' && !keepDelivery && !this.outline.buffering)) &&
      this.platePixels.frames.length
    ) {
      this.finishPlateFlight(ms, true)
      this.platePixels.reset()
    }
    if (!info.field) {
      this.notField++
      if (this.notField === 1) this.diamond.reset()
      this.fieldBall.reset()
      this.panBall.reset()
      this.fieldPlayers.reset()
      this.looseFlight = null
      if (this.lastFlight?.view !== 'detail') this.lastFlight = null
      this.flights.reset()
      this.plateFlights.reset()
      if (this.notField === 3) {
        this.histories.clear()
        this.setAside.clear()
        this.layouts = []
        this.pending = null
      }
      // A replay may start on the backstop. Without a recent field image
      // require a visible batting stance and grip before tracking the ball.
      if (ms - this.fieldSeen <= 3300 || this.roles.grip) {
        const camera = this.cameraFlights.update(f, this.sampler, pixels)
        if (camera && !followsPlayer(camera.points, this.bodyHistory)) {
          this.stats.spotFrames++
          this.observeCamera(camera)
        }
      } else this.cameraFlights.reset()
      const ball = this.liveBall()
      return this.observed(
        f,
        this.roles.focus ? this.roles.view : ball.length ? 'detail' : 'other',
        this.roles.focus ? this.roles.people : [],
        ball
      )
    }
    this.fieldSeen = ms
    this.notField = 0
    this.stats.fieldFrames++
    if (this.roles.view === 'plate' || keepDelivery || this.outline.buffering || fadeEntry) {
      if (this.roles.view === 'plate') this.stats.plateFrames++
      this.platePixels.add(f, this.sampler.previous, pixels)
    }
    if (!f.cut && f.delta < 0.7) this.stats.stillFrames++
    // A handheld camera may follow a hit continuously instead of cutting to a
    // new shot. Require a swing, a sustained pan and a stable field view.
    if (
      !this.pending &&
      !this.fieldParent &&
      this.shotPitch?.kind === 'pitch' &&
      this.lastBat()?.related === this.shotPitch.id &&
      ms - this.shotPitch.ms < 3500 &&
      Math.abs(f.shift.x - this.pitchShift) > width * 0.26 &&
      this.layouts.slice(-2).filter((v) => v === 'field').length === 2
    ) {
      this.fieldParent = this.shotPitch
      this.event('inplay', ms, ['plate', 'panToField'], [], null, this.shotPitch)
    }
    if (this.pending) {
      if (ms - this.pending.ms > 3500) this.pending = null
      else if (this.layouts.filter((v) => v === 'field').length >= 2 && info.grass + info.clay > 0.5) {
        const prior = this.pending
        this.pending = null
        this.fieldParent = prior
        this.event('inplay', ms, ['plate', 'cutToField'], [], null, prior)
      }
    }
    if (this.roles.view === 'field' || this.roles.view === 'mound') {
      f.diamond = this.diamond.update(f, pixels)
      f.firstLane = Boolean(f.diamond && this.diamond.lane)
      f.smallBag = f.firstLane && this.diamond.small
    }
    // The batter and nearby fielders can already be running while the
    // camera still shows home plate. Keep tracking their measured motion
    // without treating the swing or the run as evidence of a fair ball.
    const leavingPlate = this.postSwing(ms)
    let display =
      this.roles.view === 'field' || (leavingPlate && this.roles.view === 'plate')
        ? this.runningStep(f, pixels, leavingPlate)
        : this.roles.people
    if (this.roles.view === 'field' && pending < 2) display = this.secondStep(f, pixels, display)
    if (this.roles.view === 'field' && pending < 2) display = this.slideStep(f, pixels, display)
    const moving = display.some((p) => p.role === 'moving')
    if (moving) this.stats.runningFrames++
    const { paths: measured, short } = this.flights.update(
      f,
      this.roles.people,
      this.roles.view === 'plate' ? this.sampler.previous : null
    )
    const paths = measured.filter((path) => {
      if (!followsPlayer(path.points, this.bodyHistory)) return true
      if (sharedPoints(this.looseFlight?.points, path.points)) this.looseFlight = null
      if (sharedPoints(this.lastFlight?.points, path.points)) this.lastFlight = null
      return false
    })
    const id = this.pitcherAnchor?.id
    const body = this.bodyHistory.get(id)
    const finish = body?.at(-1)
    const atPlate = this.plateFlights.update(f, this.sampler, this.roles, {
      release:
        this.shotPitch?.kind === 'pitch' &&
        !this.shotPitch.ball.length &&
        this.shotPitch.signals.includes('followThrough') &&
        ms - this.shotPitch.ms <= 900
          ? this.shotPitch.ms
          : null,
      pitch: this.shotPitch && ms - this.shotPitch.ms < (this.shotPitch.ball.length ? 750 : 980),
      motion: this.delivery && ms - this.delivery.ms < 520 && id === this.delivery.id,
      extension:
        finish?.lean > 0.08 &&
        ms - finish.ms < 240 &&
        body.some((p) => ms - p.ms < 720 && finish.ms - p.ms >= 120 && p.reach > 0.33 && p.stride > 0.28)
    })
    let camera
    const { view, pitcher } = this.roles
    const wideField =
      view === 'field' && (f.clay > 0.035 || !this.roles.people.some((p) => p.h > height * 0.4))
    if (!wideField && view !== 'mound') this.panBall.reset()
    if (!wideField) this.fieldBall.reset()
    if (view === 'plate') this.cameraFlights.reset()
    else {
      const extending =
        view === 'mound' &&
        this.histories.get(pitcher?.id)?.some((p) => ms - p.ms < 570 && p.stride > 0.38 && p.reach > 0.4)
      camera = this.cameraFlights.update(f, this.sampler, pixels, extending ? pitcher : null)
      if (wideField) {
        const distant = this.fieldBall.update(
          f,
          this.sampler,
          pixels,
          display,
          this.cameraEvent,
          !!this.fieldLink(ms)
        )
        camera ??= distant
        camera ??= continueField(this.cameraEvent, paths, f, this.shotStart)
      }
      if (wideField || view === 'mound') {
        const soft = this.panBall.update(f, this.sampler.previous, pixels, display)
        camera ??= soft
      }
      if (camera && followsPlayer(camera.points, this.bodyHistory)) camera = null
    }
    if (
      camera ||
      this.plateFlights.recent.at(-1)?.ms === ms ||
      f.candidates.some((p) => p.clear && p.quality > 0.72)
    )
      this.stats.spotFrames++
    let flight = this.ballStep(paths, f) ?? this.plateEntry() ?? this.shortDelivery()
    const pitch = this.shotPitch
    if (
      atPlate &&
      (!pitch?.ball.length ||
        atPlate.points[0].ms - pitch.ms > 1200 ||
        (this.platePixels.longer(pitch.ball, atPlate.points) && sharedPoints(pitch.ball, atPlate.points)))
    ) {
      const track = this.histories.get(this.plateFlights.zone.pitcher)
      const history = track?.at(-1)?.scene ? track : (this.delivery?.track ?? [])
      this.pitch(
        history,
        atPlate.falling ? ['plate', 'plateFlight', 'fallingBall'] : ['plate', 'plateFlight'],
        atPlate
      )
      if (sharedPoints(this.shotPitch?.ball, atPlate.points)) flight = atPlate
    }
    if (!flight && !atPlate) flight = this.highDelivery()
    if (camera && !flight) this.observeCamera(camera, paths)
    else this.observeFlight(view === 'plate' ? paths : [], flight)
    this.batStep(f, short)
    this.finishPlateFlight(ms)
    this.finishAfterCut(ms)
    this.plateThrow(f)
    if (afterPlate) await this.baseGesture(f, pixels, pending)
    if (this.shotPitch && this.changed.includes(this.shotPitch)) this.pitchShift = f.shift.x
    if (this.changed.some((e) => e.kind === 'run'))
      await this.fieldNumbers.update(
        this.changed,
        ms,
        pixels,
        pending < 2 && this.lastPose === ms && this.detect.jersey
      )
    else if (
      view === 'field' &&
      pending < 2 &&
      this.lastPose === ms &&
      this.detect.jersey &&
      !moving &&
      !this.shotPitch
    ) {
      const found = await this.fieldNumbers.walk(
        this.fieldPlayers.tracks,
        ms,
        pixels,
        this.detect.jersey,
        posePoint
      )
      if (found) {
        const { track, number } = found
        const e = this.event('walk', track.points[0].ms, ['walkingBack'], track.points)
        e.shotStart = this.shotStart
        e.fieldNumber = number
        this.uniforms.rememberWalk(e)
        const person = display.find((p) => p.id === track.id)
        if (person) person.fieldNumber = number
      }
    }
    await this.seeBall(pixels, f)
    const ball = this.liveBall()
    return this.observed(
      f,
      moving ? 'running' : ball.length && !this.roles.focus ? (this.lastFlight.view ?? view) : view,
      display,
      ball,
      pixels
    )
  }
  pitcherAfterThrow(ms) {
    const e = this.shotPitch
    if (
      !e ||
      e.kind !== 'pitch' ||
      e.view !== 'plate' ||
      e.shotStart !== this.shotStart ||
      this.lastPitch?.event !== e ||
      ms <= e.endMs ||
      ms > e.ms + tailHorizon ||
      this.lastPose !== ms
    )
      return
    const id = this.lastPitch.track.at(-1)?.id
    if (id == null || (this.roles.pitcher && this.roles.pitcher.id !== id)) return
    const p = this.bodyHistory.get(id)?.at(-1)
    if (p?.ms === ms && !p.close && ['pitcher', 'mound', 'player'].includes(p.role)) return p
  }
  observed(frame, view, people, ball, pixels) {
    const action = ball.length && [...this.recent.values()].find((e) => sharedPoints(e.ball, ball))
    if (action?.signals?.includes('highReturn'))
      people = people.map((p) => (p.role === 'pitcher' ? { ...p, role: 'player' } : p))
    for (const e of this.changed) {
      // Subsequent observations may refine the path or the release time.
      // Remember the first notification without backdating the new evidence.
      if (e.kind === 'pitch') e.initial ??= { ms: e.ms, confirmed: e.confirmed, withBall: e.ball.length > 0 }
      if (e === this.shotPitch && e.kind === 'pitch' && e.view === 'plate' && e.startMs >= this.shotStart) {
        e.shotStart = this.shotStart
        const windows = this.outline.windows
        const box =
          windows.findLast((z) => z.at <= e.ms && validWindow(e, z)) ??
          windows.find((z) => z.at > e.ms && validWindow(e, z))
        if (box) e.plateWindow = { ...box }
        else delete e.plateWindow
        const priorSignal = e.platePlayers?.umpire
        plateGroup(e, this.platePoses, this.bodyHistory, this.lastPitch.track.at(-1)?.id)
        const raised = timeSignal(e, this.bodyHistory)?.map(posePoint) ?? priorSignal
        if (
          raised &&
          e.platePlayers?.batter &&
          e.platePlayers.catcher &&
          e.ball.length >= 3 &&
          raised[0].ms >= Math.max(e.shotStart, e.ms - 480) &&
          raised[0].ms <= e.ms - 45 &&
          raised.at(-1).ms >= e.ms &&
          raised.at(-1).ms <= Math.min(e.endMs, e.ms + 310)
        ) {
          e.platePlayers.umpire = raised
          e.startMs = Math.min(e.startMs, raised[0].ms)
          if (!e.signals.includes('timeSignal')) e.signals.push('timeSignal')
        } else if (priorSignal) {
          delete e.platePlayers.umpire
          e.signals = e.signals.filter((s) => s !== 'timeSignal')
        }
        this.uniforms.learn(e)
        for (const batter of [false, true]) {
          const frames = batter ? this.batterFrames : this.jerseyFrames
          const key = batter ? 'batterJerseys' : 'jerseys'
          if (!frames.size && !e[key]) continue
          const readings = jerseyReadings(e, frames, batter)
          if (readings.length) e[key] = readings
          else delete e[key]
        }
      }
    }
    for (const e of this.changed) if (e.kind === 'run' || e.kind === 'stance') this.uniforms.update(e)
    for (const p of people) {
      if (!p.runId) continue
      const event = this.fieldPlayers.tracks.find((t) => t.event?.id === p.runId)?.event
      if (event?.uniform) p.uniform = event.uniform
      if (event?.fieldNumber) p.fieldNumber = event.fieldNumber
    }
    if (this.diamond.history.size) {
      this.diamond.attach(ball)
      for (const e of this.changed) {
        if (
          !e.signals.includes('headSlide') &&
          !e.signals.includes('besideSlide') &&
          (e.kind === 'run' || e.kind === 'stance' || e.signals.includes('besideFlight'))
        )
          this.diamond.attach(e.player)
        if (e.view === 'field') this.diamond.attach(e.ball)
      }
    }
    if (this.bagZoom.enlarged && !this.secondBase.pair && !frame.firstLane) {
      for (const e of this.changed) if (e.shotStart === this.shotStart) this.bagZoom.attach(e)
      const axes = this.bagZoom.history.get(frame.ms)
      if (axes && (view === 'field' || view === 'running'))
        people = people.map((p) =>
          (p.role === 'player' || p.role === 'moving') && !p.second ? { ...p, diamond: axes } : p
        )
    }
    const e = this.shotPitch
    if (e && this.changed.includes(e) && e.pitcherTail) {
      // A revised pitch may already include the newer poses.
      delete e.pitcherTail
      delete e.tailJerseys
    }
    if (frame.field && !frame.cut && !frame.gap) {
      const p = this.pitcherAfterThrow(frame.ms)
      if (p && continuePitcher(e, p, this.jerseyFrames) && !this.changed.includes(e)) this.changed.push(e)
    }
    const panel = frame.field ? this.zonePanel.read(frame.ms, this.sampler.previous) : this.zonePanel.reset()
    const stamp =
      frame.field &&
      this.plateStamp.read(frame.ms, this.platePixels.frames, this.shotPitch, this.outline.windows)
    return {
      ms: frame.ms,
      view,
      field: frame.field,
      surface: frame.grass + frame.clay,
      camera: { start: this.shotStart, ...frame.shift, diamond: frame.diamond },
      poseSample: this.lastPose === frame.ms,
      shirt:
        (frame.field && e && this.boxWalk.observe(e, frame.ms, frame.shift, pixels, this.uniforms)) ||
        undefined,
      banner: this.callBanner.read(frame.ms, pixels, this.shotPitch, this.shotStart),
      zoneMark: panel && stamp ? undefined : panel || stamp || undefined,
      ballKind: action?.kind,
      ...(afterCameraCut(action) ? { afterCut: true } : {}),
      ...(action?.plateWindow ? { plateWindow: action.plateWindow } : {}),
      trackingPan: action?.signals?.includes('trackingPan'),
      people: this.carry(
        frame.field && (view === 'field' || view === 'mound')
          ? this.backstop.display(frame.ms, people)
          : people,
        frame
      ),
      ball,
      events: this.changed,
      stats: { ...this.stats }
    }
  }
  // The learned detector works without assumptions about the broadcast. It
  // completes a pitch the other rules saw without a ball, and reports one
  // they missed. Longer measured paths from those rules are left alone.
  async seeBall(pixels, f) {
    const { ball } = this.detect ?? {}
    if (!ball) return
    this.ballTracks ??= new BallTracks()
    if (f.cut || f.gap || !f.field) {
      this.ballTracks.reset()
      ball.reset()
      this.ballShift = null
    }
    if (!f.field) return
    const seen = await ball(pixels, f.ms)
    const shift = this.ballShift
    this.ballShift = f.shift
    if (!seen || !shift) return
    const { live } = this.ballTracks.update(seen.ms, seen.spots, shift)
    for (const t of live) if (!followsPlayer(t.points, this.bodyHistory)) t.pitch ??= this.learnedPitch(t.points)
    for (const t of live) if (t.pitch) this.extendPitch(t.pitch, t.points)
    const best = live.reduce((a, t) => (t.points.length > (a?.points.length ?? 0) ? t : a), null)
    if (best && !(this.lastFlight && this.ms - this.lastFlight.points.at(-1)?.ms < 100))
      this.lastFlight = { points: best.points, view: this.roles.view }
  }
  learnedPitch(points) {
    const a = points[0],
      b = points.at(-1),
      e = this.shotPitch
    // No delivery stays in the air this long. It is a toss or a moving sign.
    if (points.length > ballLimit) return
    const fits = e && a.ms >= e.ms - 250 && a.ms <= e.ms + 900 && a.ms >= this.shotStart
    const steps = (b.ms - a.ms) / 33.4
    const pc = this.pitcherAnchor,
      home = this.plateAnchor
    if (this.roles.view === 'plate') {
      if (!pc || !home || this.ms - pc.ms > 1200 || this.ms - home.ms > 1200) return
      const lane = (home.x - pc.x) ** 2 + (home.y - pc.y) ** 2
      const along = (p) => ((p.x - pc.x) * (home.x - pc.x) + (p.y - pc.y) * (home.y - pc.y)) / lane
      const progress = along(b) - along(a)
      const track = this.histories.get(pc.id) ?? []
      if (fits && !e.ball.length && points.length >= 6 && progress > 0 && fromHand(track, a)) return e
      if (progress < 0.35 || along(a) > 0.75 || along(b) > 1.4) return
      if (fits) return e
      if (e && a.ms - e.ms < 3200) return
      if (points.length < 6 || progress < 0.5) return
      // Pop-ups and high throws climb. A pitch hardly does.
      if (a.y - b.y > dist(a, b) * 0.35) return
      this.pitch(track, ['plate', 'plateFlight', 'learnedBall'], { points })
    } else {
      // A tight picture shows relays and signs as well. In two full games
      // no path alone was a real pitch here. Only complete a known one.
      return fits && this.roles.view === 'mound' && e.view === 'mound' ? e : undefined
    }
    if (this.shotPitch !== e) return this.shotPitch
  }
  extendPitch(e, points) {
    if (points.length > ballLimit) return
    const known = e.ball.length
    const same = sharedPoints(e.ball, points) || points.some((p) => e.ball.some((q) => q.ms === p.ms && dist(p, q) < 6))
    if (points.length <= known || (known >= 4 && !(same && points.length >= known + 2))) return
    e.ball = points.map(point)
    e.startMs = Math.min(e.startMs, e.ball[0].ms)
    e.endMs = Math.max(e.endMs, e.ball.at(-1).ms)
    e.confirmed = Math.max(e.confirmed, this.ms)
    if (!e.signals.includes('learnedBall')) e.signals = [...e.signals, 'learnedBall']
    this.markReplay(e)
    if (!this.changed.includes(e)) this.changed.push(e)
  }
  // Between two pose samples the camera and the players keep moving. Carry
  // the drawn boxes along; no moved position enters tracking or the events.
  carry(people, frame) {
    const from = this.poseShift
    const age = (frame.ms - this.lastPose) / 100
    if (!from || frame.cut || age <= 0 || age > 3) return people
    return people.map((p) => {
      const t = this.actors.tracks.find((t) => t.id === p.id)
      const limit = p.h * 0.2
      const step = (v) => Math.max(-limit, Math.min(limit, (v ?? 0) * age))
      const x = Math.round(frame.shift.x - from.x + step(t?.dx)),
        y = Math.round(frame.shift.y - from.y + step(t?.dy))
      if (!x && !y) return p
      const move = (q) => ({ ...q, x: q.x + x, y: q.y + y })
      return { ...move(p), ...(p.joints ? { joints: p.joints.map(move) } : {}) }
    })
  }
  liveBall() {
    const points = this.lastFlight?.points
    return points && this.ms - points.at(-1).ms < 400 ? points.map(point) : []
  }
}
