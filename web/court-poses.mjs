// Poses are local to the player rig. They never move a track or create a ball.
// Read only the contiguous, already observed part of the current scene.
import { motionInfo } from './sport-motion.mjs'
import { drillOffset } from './court-demos.mjs'
import { tennisDisplay } from './court-tennis-display.mjs'
import { clamp, connected, dist, located, one } from './court-math.mjs'

// Display cues for the three authored drills in court-demos. Times and
// headings are stage directions, never inferred from subsequent samples.
// No receiver is animated until their own recorded contact arrives.
const passes = [
  // scene, release, arrival, direction (radians)
  [1, 4.35, 4.85, 2.15],
  [2, 9.35, 9.9, 1.22],
  [2, 10.55, 11.1, -1.18],
  [2, 12.3, 12.95, 1.96],
  [2, 13.52, 14.3, -1.33],
  [2, 14.85, 15.45, 1.47],
  [3, 20.35, 20.85, -2.82],
  [3, 22.1, 22.55, 1.07]
]
const ease = (x) => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}
const blend = (a, b, u) => a + (b - a) * u
const release = 6.15
const shotAngle = -0.77
const dribblePress = (t, still) => (still ? 0.5 : 0.5 - 0.47 * Math.cos(t * Math.PI * 4))

export const basketballScale = (mini) => (mini ? 1.24 : 1.05)
const shotJump = (u, still) => (still ? 0 : 0.34 * Math.sin(Math.PI * u))

// Only the authored A3 jump shot. Time is relative to the wrist release.
// Delay takeoff while the knees load, matching the existing release height.
function shootingForm(t) {
  const load = ease((t + 0.2) / 0.065) * (1 - ease((t + 0.135) / 0.1))
  const land = ease((t - 0.24) / 0.08) * (1 - ease((t - 0.32) / 0.1))
  return {
    aim: shotAngle,
    jump: shotJump(0.2 / 0.51, false) * ease(1 + t / 0.14) * (1 - ease(t / 0.26)),
    bend: 0.19 * load + 0.16 * land,
    extend: ease(1 + t / 0.2) * (1 - ease((t - 0.14) / 0.27)),
    flick: ease(t / 0.085) * (1 - ease((t - 0.14) / 0.18)),
    gather: ease((t + 0.2) / 0.1) * (1 - ease((t - 0.055) / 0.23))
  }
}

function drillBall(view, mini, still, offset) {
  const scale = basketballScale(mini)
  const high = mini ? 2.49 : 2.25
  const f = view.frame
  const t = view.time - offset
  if (![1, 2, 3].includes(f.scene)) return
  const b = f.ball
  const actor = one(f, f.contact?.id)
  const held =
    located(actor) &&
    !actor.estimated &&
    !actor.outside &&
    !actor.corrected &&
    f.contact?.evidence === 'wrist' &&
    (!f.control || f.control === actor.id) &&
    dist(actor, b) < 0.65
  if (f.contact && !held) return
  const place = (angle, reach, z, grip) => ({
    x: b.x + scale * reach * Math.cos(angle),
    y: b.y + scale * reach * Math.sin(angle),
    z,
    staged: true,
    grip: grip && held ? { ...grip, angle, id: actor.id } : undefined
  })
  if (
    f.scene === 1 &&
    t >= release &&
    f.t <= 7.1 &&
    (held ? actor.action === 'shot' : !f.contact && !f.control && f.rims?.length)
  ) {
    const u = (Math.min(t, 7.1) - release) / 0.97
    const start = scale * (high + shotJump(0.2 / 0.51, still))
    // Fade the hand offset along the supplied track. End at the rim
    // plane, with no make/miss or continuation beyond the last sample.
    const flight = place(shotAngle, 0.55 * (1 - u) ** 3, blend(start, 3.05, u) + 4.61 * u * (1 - u))
    // Keep the wrist on the authored release, never on the outgoing ball.
    if (!mini && held && u === 0) flight.grip = { angle: shotAngle, id: actor.id, gather: 1 }
    flight.trailStart = release
    if (!still) flight.spin = -Math.PI * 2 * u
    return flight
  }
  const pass = passes.find(([scene, a, end]) => scene === f.scene && t >= a - 0.24 && t <= end + 0.26)
  if (pass) {
    const [, a, end, angle] = pass
    const u = clamp((t - a) / (end - a), 0, 1)
    if (t >= a && t < end && (!f.control || held)) {
      const z = scale * 1.39 + 1.8 * u * (1 - u)
      // A chest pass starts in a neutral stance. Only turn the offset
      // toward the receiving hands once the ball is in flight.
      const point = place(0, 0.6 * (1 - u), z, { gather: 1 })
      point.trailStart = a + offset
      point.x -= 0.69 * scale * Math.cos(angle) * u
      point.y -= 0.69 * scale * Math.sin(angle) * u
      return point
    }
  }
  if (!held) return
  const phase = (t * 2) % 1
  const drop = still ? 0 : (2 * Math.min(phase, 1 - phase)) ** 2
  let angle = 0.62,
    reach = 0.66,
    height = blend(1.1 * scale, 0.17, drop)
  const grip = { press: dribblePress(t, still) }
  if (pass) {
    const [, a, end, heading] = pass
    const sending = t < a
    const gather = sending ? ease((t - a + 0.24) / 0.24) : 1 - ease((t - end) / 0.26)
    const target = sending ? 0 : heading + Math.PI
    angle += Math.atan2(Math.sin(target - angle), Math.cos(target - angle)) * gather
    reach = blend(reach, (sending ? 0.6 : 0.69) - 0.24 * Math.sin(gather * Math.PI), gather)
    height = blend(height, 1.39 * scale, gather)
    grip.gather = gather
  } else if (f.scene === 1 && actor.action === 'shot' && t >= 5.95 && t < release) {
    const lift = ease((t - 5.95) / 0.2)
    angle = blend(angle, shotAngle, lift)
    reach = blend(reach, 0.55, lift)
    const jump = shotJump((t - 5.95) / 0.51, still)
    height = scale * (blend(1.07, high, lift) + jump)
    grip.gather = 1
  }
  return place(angle, reach, height, grip)
}

// validation/make_watch_scenes keeps the supplier's raw feet. Use the
// same upper bound as court-basket-flight's metre-based reconstruction.
// Undefined means no usable observation, distinct from a measured zero.
export function basketballCoordinateHeight(ball) {
  if (ball?.source !== 'coordinates' || ball.aerial || ball.estimated || ball.corrected || ball.unstable) return
  if (!Number.isFinite(ball.z) || ball.z < 0) return
  const metres = ball.z * 0.3048
  if (metres <= 6.9) return metres
}

export function basketballDisplay(history, view, mini, still) {
  const f = view.frame,
    b = f.ball
  if (view.decision || f.status !== 'play' || !located(b)) return
  // Fitted rays are already in metres and take precedence over the feed.
  if (b.aerial && Number.isFinite(b.z)) return { x: b.x, y: b.y, z: Math.max(0, b.z) }
  if (history.record.source === 'coordinates') {
    const z = basketballCoordinateHeight(b)
    if (z !== undefined) return { x: b.x, y: b.y, z }
    return
  }
  if (b.estimated || b.corrected || b.unstable) return
  if (history.record.source === 'demo' && b.source === 'synthetic' && !f.untouched && b.z == null)
    return drillBall(view, mini, still, drillOffset(history.record, f.scene))
}

function recent(frames, index, time, player) {
  const rows = []
  for (let i = index; i >= 0; i--) {
    const f = frames[i]
    if (f.t > time || time - f.t > 0.75 || (i < index && !connected(f, frames[i + 1]))) break
    const p = one(f, player.id)
    if (!p && i < index && rows.at(-1).f.t - f.t < 0.12 && !f.untouched && !f.contact && !f.control) continue
    if (!observed(p) || p.side !== player.side) break
    if (rows.length && rows.at(-1).f.t - f.t > 0.24) break
    rows.push({ f, p })
  }
  return rows
}

// Sample from the match clock, including delayed confirmations. Never rewind a
// player to contact when the analysis becomes available during follow-through.
function motion(key, delta, weight) {
  const seconds = motionInfo(key).contact + delta
  return { key, seconds: Math.round(seconds * 1e9) / 1e9, weight }
}

function observed(p) {
  return located(p) && !p.estimated && !p.corrected && !p.unstable && !p.outside && !p.occluded && !p.obscured
}

function basketball(rows, time, move, still, demo) {
  const { f, p } = rows[0]
  let start, action
  for (const row of rows) {
    const { f, p } = row
    if (start === undefined && time - f.t > (demo ? 0.44 : 0.51)) break
    if (f.untouched || (f.control && f.control !== p.id) || (f.contact && f.contact.id !== p.id)) break
    const shot = ['shot', 'layup'].includes(p.action) && (f.control === p.id || f.contact?.id === p.id)
    if (shot) {
      start = f.t
      action = p.action
    } else if (start !== undefined && (start - f.t > 0.12 || f.contact || f.control || p.action)) break
  }
  if (start !== undefined) {
    const u = still ? 0.45 : clamp((time - start) / 0.51, 0, 1)
    const extend = Math.min(1, 0.32 + u * 2.8, (1 - u) * 2.4)
    const pose = { jump: shotJump(u, still), extend, flick: still ? 0 : ease((u - 0.39) / 0.16) * extend }
    if (!still && (!demo || action === 'layup') && u < 1) {
      const delta = time - start
      const weight = (0.45 + 0.55 * ease(delta / 0.085)) * (1 - ease((delta - 0.24) / 0.27))
      pose.motion = motion(action === 'layup' ? 'korbleger' : 'basketball', delta, weight)
    }
    return pose
  }
  if (demo && !f.untouched && !f.control && !f.contact && f.ball?.source === 'synthetic' && !still) {
    const last = rows.find(({ f }) => f.contact || f.untouched || !located(f.ball))?.f
    if (last?.contact?.id === p.id && last.contact.evidence === 'wrist' && time - last.t < 0.24)
      return { pass: 1 - ease((time - last.t) / 0.24) }
  }
  const holding = !f.untouched && f.control === p.id && (!f.contact || f.contact.id === p.id)
  const dribble =
    holding &&
    (p.action === 'handle' || (move > 0.1 && f.contact?.id === p.id && located(f.ball) && dist(f.ball, p) < 1.25))
  if (!dribble) return {}
  return { press: demo ? dribblePress(time, still) : 0.5 }
}

// CourtHistory emits in observation order, even when contact times differ.
function lastKnown(events, time) {
  let lo = 0
  let hi = events.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (events[mid].known <= time) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

function rejectedContact(events, last, candidate) {
  const interval = 0.31 + 1e-9 // Tennis.step contact interval plus timestamp rounding.
  for (let i = last; i >= 0; i--) {
    const e = events[i]
    // A rejection may outlive its pose, but cannot be known before contact.
    if (e.known < candidate.t - interval) break
    if (
      e.verdict === 'reject' &&
      e.scene === candidate.scene &&
      e.id === candidate.id &&
      (e.kind === 'serve' || e.kind === 'stroke') &&
      Math.abs(e.t - candidate.t) <= interval
    )
      return true
  }
  return false
}

function tennis(rows, events, time, still) {
  const { f, p } = rows[0]
  // A nearby ball, a bounce, or an unattributed swing score cannot identify
  // a hitter in doubles. Wait for the analysis to name the player.
  const last = lastKnown(events, time)
  for (let i = last; i >= 0; i--) {
    const e = events[i]
    if (!Number.isFinite(e.known) || e.known > time) continue
    if (time - e.known > 0.39) break
    if (
      e.id !== p.id ||
      e.scene !== f.scene ||
      e.verdict === 'reject' ||
      e.t < rows.at(-1).f.t ||
      e.t > time ||
      !['serve', 'stroke'].includes(e.kind)
    )
      continue
    const automatic = !e.manual && e.verdict !== 'keep'
    if (automatic && rejectedContact(events, last, e)) continue
    const phase = (time - e.known) / 0.39
    if (rows.some(({ f }) => f.t >= e.t && f.untouched)) return {}
    const at = rows.find((row) => row.f.t === e.t)
    if (!at || (at.f.contact && at.f.contact.id !== p.id)) return {}
    const serve = e.kind === 'serve'
    const volley = !serve && Math.abs(at.p.x - 11.885) < 4
    const key = serve ? 'tennis' : volley ? 'te_volley' : 'te_return'
    // A candidate settles into a ready stance without performing the strike.
    if (automatic) {
      if (still) return {}
      const ready = Math.sin(Math.PI * phase)
      return { swing: 0.1 * ready, ready: true, motion: motion(key, -0.35, 0.32 * ready) }
    }
    const ball = at.f.ball
    const reliable = observed(ball) && dist(at.p, ball) < 1.6
    const side = reliable && (at.p.y - ball.y) * (at.p.x < 11.885 ? 1 : -1) < 0 ? -1 : 1
    const delta = time - e.t
    const swing = still ? 1 : 1 - ease((phase - 0.42) / 0.58)
    return {
      swing,
      motion: still ? undefined : motion(key, delta, swing * (0.55 + 0.45 * ease(delta / 0.075))),
      strike: 1,
      finish: still ? 0 : ease(delta / (volley ? 0.14 : 0.22)),
      side,
      serve,
      volley
    }
  }
  return {}
}

export function courtPose(history, view, player, move, still, display, mini = false) {
  if (!observed(player) || view.frame.status !== 'play' || view.decision) return {}
  const demo = history.record.source === 'demo'
  // An accumulated drill clock can fall one floating-point step short of
  // the selected frame. Keep the pose on that frame through the rounding.
  const rounding = demo ? Number.EPSILON * Math.max(1, view.time) : 0
  const rows = recent(history.frames, view.index, view.time + rounding, player)
  if (!rows.length || rows[0].f.scene !== view.frame.scene || view.time - rows[0].f.t > 0.35) return {}
  if (history.record.sport !== 'tennis') {
    const pose = basketball(rows, view.time, move, still, demo)
    if (
      pose.motion &&
      history.events?.some(
        (e) =>
          e.kind === 'shot' &&
          e.verdict === 'reject' &&
          e.scene === view.frame.scene &&
          e.id === player.id &&
          e.known <= view.time &&
          view.time - e.t <= 0.51
      )
    )
      return {}
    if (
      demo &&
      !still &&
      pose.extend !== undefined &&
      view.frame.scene === 1 &&
      player.id === 'A3' &&
      view.time >= 5.95 &&
      view.time < release + 0.42 &&
      (display ?? basketballDisplay(history, view, mini, still))?.staged
    ) {
      const delta = view.time - release
      const form = mini ? shootingForm(delta) : { ...pose, aim: shotAngle }
      if (!mini && delta >= 0) form.follow = 1 - ease(delta / 0.18)
      form.motion = motion('basketball', delta, ease(1 + delta / 0.2) * (1 - ease((delta - 0.09) / 0.22)))
      return form
    }
    return pose
  }
  if (history.record.source !== 'demo') return tennis(rows, history.events, view.time, still)
  const drill = display ?? tennisDisplay(history, view, false, still)
  if (drill?.actor === player.id) {
    if (drill.impact <= view.time && !rows.some(({ f }) => f.t === drill.impact && f.contact?.id === player.id))
      return {}
    const pose = { ...drill.pose }
    if (!still) {
      const key = pose.serve ? 'tennis' : pose.volley ? 'te_volley' : 'te_return'
      pose.motion = motion(key, view.time - drill.impact, pose.swing)
    }
    return pose
  }
  if (drill?.split && drill.receiving === player.side) return { split: drill.split, jump: drill.split * 0.082 }
  return {}
}

// Coordinates are lateral, forward and up, in the player's local frame.
export function tennisArm(pos, sign, lean, bounce, pose) {
  const { strike = 0, finish = 0, side, serve, volley, toss = 0, slide = 0, drive = 0 } = pose
  const swing = side ? pose.swing : 0
  const lift = bounce + (pose.split || 0) * 0.06
  const ready = 1.22 + lift + (side ? 0 : pose.swing || 0)
  const arc = (start, load, contact, end) => blend(start, blend(blend(load, contact, strike), end, finish), swing)
  const direction = side || 1
  const high = serve ? 1.96 : volley ? 1.3 : 1.13
  const yaw =
    arc(
      0.94 + slide * 0.31,
      serve ? 2.5 : direction * (volley ? 1.2 : 2.35),
      serve ? 0.48 : direction * (volley ? 0.75 : 1.07),
      serve ? -0.84 : direction * (volley ? 0.28 : -1.27)
    ) +
    direction * drive * (volley ? -0.29 : serve ? 0.21 : -0.26)
  const pitch =
    arc(
      0.43 - Math.abs(slide) * 0.2,
      serve ? -0.92 : 0.49,
      serve ? 1.35 : volley ? 0.31 : -0.095,
      serve ? -0.46 : volley ? 0.14 : 0.75
    ) +
    drive * (volley ? 0.19 : serve ? -0.12 : 0.22)
  const ax = Math.sin(yaw) * Math.cos(pitch),
    ay = Math.cos(yaw) * Math.cos(pitch),
    az = Math.sin(pitch)
  // At an authored strike solve the grip backwards from the string bed.
  // The feet and arm adjust around the track. The ball is never pulled to it.
  const { target } = pose
  const grip = (key, axis, initial, load, hit, end) => {
    const value = arc(initial, load, hit, end)
    return target ? blend(value, target[key] - axis * 0.535, target.weight) : value
  }
  const x = grip(
    'x',
    ax,
    0.23 + slide * 0.19,
    serve ? 0.49 : direction * 0.54,
    serve ? 0.33 : direction * 0.42,
    volley ? direction * 0.38 : -0.25 * direction
  )
  const y = grip(
    'y',
    ay,
    lean + 0.41,
    serve ? -0.16 : volley ? 0.32 : -0.09,
    serve ? 0.22 : 0.55,
    volley ? 0.76 : 0.48
  )
  const z = grip('z', az, ready, serve ? 1.68 : 1.19, high, serve ? 1.04 : volley ? 1.27 : 1.64)
  if (sign < 0) {
    const assist = side < 0 && !volley ? swing : 0
    const guide = (key, free, grip) =>
      pose.palm ? blend(free, pose.palm[key], pose.hold) : blend(free, grip, assist)
    return {
      elbow: pos(-0.36, lean + 0.14 - swing * 0.26 + toss * 0.34, 1.17 + lift + toss * 0.52),
      hand: pos(
        guide('x', -0.056 + slide * 0.17 - swing * 0.46 + toss * 0.4, x - 0.05),
        guide('y', lean + 0.44 - swing * 0.49 + toss * 0.39, y + 0.06),
        guide('z', ready + 0.04 + toss * 0.86 - swing * 0.14, z + 0.04)
      )
    }
  }
  const racket = (length) => pos(x + length * ax, y + length * ay, z + length * az)
  return {
    elbow: pos(
      0.27 + x * 0.38,
      (lean + y) * 0.5 - 0.13 + drive * 0.12,
      (1.46 + lift + z) * 0.5 - 0.19 + (serve ? swing * 0.15 : 0) + drive * (serve ? 0.14 : 0.055)
    ),
    hand: racket(0),
    shaft: racket(0.255),
    centre: racket(0.535),
    tip: racket(0.815)
  }
}

export function basketballArm(pos, sign, lean, bounce, pose, mini) {
  if (pose.follow && !pose.grip) {
    const u = pose.follow
    return {
      elbow: pos(sign * 0.32, lean + 0.15, 1.21 + bounce + 0.55 * u),
      hand: pos(sign * 0.17, lean + 0.49, 1.12 + 1.04 * u),
      fingers: sign > 0 ? pos(0, lean + 0.55, 1.12 + 1.13 * u) : undefined
    }
  }
  if (pose.gather !== undefined) {
    const guide = sign < 0
    const lift = guide || pose.grip ? pose.gather : pose.extend
    const snap = guide ? 0 : pose.flick
    const reach = pose.grip?.reach ?? 0.55
    const high = (pose.grip?.z ?? 2.49) - 0.12
    const dribble = guide && pose.grip
    const press = dribble ? pose.grip.press * (1 - lift) : 0
    const x = sign * blend(dribble ? 0 : 0.313, guide ? 0.18 : 0.09, lift)
    const y = blend(dribble ? reach : lean + 0.23, reach - 0.09, lift) + 0.17 * snap
    const z = blend((dribble ? 1.27 - 0.44 * pose.grip.press : 1.092) + bounce, high, lift) - 0.09 * snap
    return {
      elbow: pos(
        sign * (0.333 + lift * 0.06),
        lean + blend(dribble ? 0.15 : -0.062, 0.258, lift),
        1.2 + bounce + 0.69 * pose.extend * lift - press * 0.17
      ),
      hand: pos(x, y, z),
      fingers: guide
        ? undefined
        : pos(x - 0.09 * lift, y + 0.09 * lift + 0.12 * snap, z + 0.12 * lift - 0.29 * snap)
    }
  }
  if (pose.pass)
    return {
      elbow: pos(sign * 0.28, lean + 0.28 * pose.pass, 1.2 + bounce + 0.13 * pose.pass),
      hand: pos(sign * 0.23, lean + 0.24 + 0.42 * pose.pass, 1.1 + bounce + 0.29 * pose.pass)
    }
  if (pose.guard)
    return {
      elbow: pos(sign * (0.33 + 0.13 * pose.guard), lean + 0.08, 1.21 + bounce),
      hand: pos(sign * (0.33 + 0.32 * pose.guard), lean + 0.32, 1.1 + bounce + (0.21 + 0.1 * sign) * pose.guard)
    }
  if (pose.reach && pose.reach.side === sign) {
    const { across, forward, up } = pose.reach
    return {
      elbow: pos(0.29 * sign + across * 0.23, lean + 0.32 * forward, 1.18 + bounce + 0.48 * (up - 1.1)),
      hand: pos(across, forward, up)
    }
  }
  if (pose.grip) {
    const { reach, z, gather = 0, press = 0 } = pose.grip
    if (sign < 0 || gather > 0) {
      const lift = Math.max(0, z - 1.44)
      return {
        elbow: pos(sign * 0.32, lean + 0.15, 1.21 + bounce + 0.68 * lift - 0.17 * press * (1 - gather)),
        fingers: !mini && sign > 0 && gather && pose.extend ? pos(0, reach, z) : undefined,
        hand: pos(
          sign * (sign < 0 ? 0.17 * gather : 0.35 - 0.18 * gather),
          blend(sign < 0 ? reach : 0.26, reach - 0.06, gather),
          blend(sign < 0 ? 1.27 + bounce - 0.44 * press : 1.12, z - 0.09, gather)
        )
      }
    }
    return
  }
  if (pose.extend) {
    const lift = pose.extend * (sign > 0 ? 1 : 0.9)
    return {
      elbow: pos(sign * 0.29, lean + 0.24, 1.18 + bounce + (mini ? 0.76 : 0.6) * lift),
      hand: pos(sign * 0.19, lean + 0.43 + 0.14 * pose.extend, 1.42 + bounce + (mini ? 0.96 : 0.72) * lift),
      fingers:
        sign > 0 && pose.flick
          ? pos(
              0.19,
              lean + 0.58 + 0.13 * pose.flick,
              1.42 + bounce + (mini ? 0.96 : 0.72) * lift - 0.13 * pose.flick
            )
          : undefined
    }
  }
  if (sign > 0 && pose.press !== undefined)
    return {
      elbow: pos(0.36, lean + 0.06, 1.29 + bounce - 0.14 * pose.press),
      hand: pos(0.42, lean + 0.41 - 0.18 * pose.press, 1.25 + bounce - 0.44 * pose.press)
    }
}
