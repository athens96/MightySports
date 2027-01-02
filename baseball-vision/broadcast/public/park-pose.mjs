import { joint as index, motionInfo, sampleMotion } from '../../../web/sport-motion.mjs'
import { afterCameraCut } from './plate-window.mjs'
import { actorPath } from './pitcher-tail.mjs'

// Coordinates are local to the figure, in units of standing height. None
// of these joints are observations, field positions or play decisions.
const unit = (v) => Math.max(0, Math.min(1, v))
const blend = (a, b, f) => a + (b - a) * f
const smooth = (x, a, b) => {
  const t = unit((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const offset = ([x, h, z], dx, dh, dz) => [x + dx, h + dh, z + dz]
const joint = (center, side, radius, turn) =>
  offset(center, side * radius * Math.cos(turn), 0, -side * radius * Math.sin(turn))

// Bend toward a preferred elbow or knee position on the plane bisecting
// the two anchors. Fade the bend near a straight limb or ambiguous pole.
function bend(a, b, pole, length) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2]
  const x = (a[0] + b[0]) / 2,
    y = (a[1] + b[1]) / 2,
    z = (a[2] + b[2]) / 2
  const d2 = dx * dx + dy * dy + dz * dz
  const along = ((pole[0] - x) * dx + (pole[1] - y) * dy + (pole[2] - z) * dz) / Math.max(0.0001, d2)
  const u = pole[0] - x - along * dx,
    v = pole[1] - y - along * dy,
    w = pole[2] - z - along * dz
  const factor = Math.sqrt(Math.max(0, length * length - d2 * 0.25) / (u * u + v * v + w * w + 0.0016))
  return [x + u * factor, y + v * factor, z + w * factor]
}

function batter(p, height) {
  const box = p.x > 0 ? 1 : -1
  const hand = box * (p.hand ?? 0)
  const wrist = p.wristY ?? 0
  const lift = smooth(p.lift ?? 0, 0.04, 0.55)
  const lean = box * (p.lean ?? 0)
  // A grip far from the torso can be a stationary ready position. Only
  // combine travel with a lowering wrist or visible shoulder crossover.
  const travel = p.bunt ? 0 : unit(((p.gripTravel ?? 0) - 0.11) / 0.55)
  const cross = smooth(box * (p.shoulderSpan ?? 0), -0.27, 0.62)
  const drop = unit((0.5 - wrist) / 1.2)
  const finish = smooth(travel, 0.35, 0.86) * cross
  const swing = unit(travel * (0.45 + 0.55 * drop) + 0.55 * finish)
  const load = p.bunt ? 0 : lift * (1 - swing)
  const shift = 0.1 * lean + 0.085 * swing - 0.07 * load
  const belt = [box * shift, height - 0.035 - 0.035 * swing, 0]
  const chest = offset(belt, box * (0.12 * lean - 0.04 * finish), 0.28, p.bunt ? 0.17 : 0.065 + 0.05 * swing)
  const twist = box * (0.17 * hand - 0.45 * load + swing * 0.92 + finish * 0.68)
  const hips = box * (shift * 2 - 0.31 * load + 0.52 * swing)
  const head = offset(chest, box * 0.03, 0.135, 0.02)
  const grip = p.bunt
    ? offset(chest, box * 0.06, -0.05, 0.2)
    : offset(
        chest,
        box * (-0.2 + 0.16 * hand + 0.29 * swing),
        0.012 + 0.15 * wrist - 0.105 * swing + 0.095 * finish,
        0.16 + 0.13 * swing - 0.18 * finish
      )
  // A single unit axis keeps both hands, knob and barrel on one rigid bat.
  const elevation = p.bunt ? p.bunt.tilt : 0.84 + 0.1 * wrist - 0.94 * swing + 0.88 * finish
  const yaw = p.bunt ? 0.04 : -1.76 + 0.26 * hand + 2.78 * swing + 1.17 * finish
  const shaft = (t) =>
    offset(
      grip,
      box * t * Math.cos(elevation) * Math.sin(yaw),
      t * Math.sin(elevation),
      t * Math.cos(elevation) * Math.cos(yaw)
    )
  const limb = (side) => {
    const front = side === box
    const foot = front ? 0.19 - 0.085 * load + 0.06 * swing : 0.18
    const raised = front ? 0.14 * load : 0.055 * swing
    const ankle = [side * foot, 0.052 + raised, -0.05 * swing]
    const shoulder = joint(chest, side, 0.13, twist)
    const hand = shaft(front ? (p.bunt ? 0.21 : 0.075) : 0)
    const elbow = [
      blend(shoulder[0], hand[0], 0.48) + side * (0.12 - 0.08 * swing),
      blend(shoulder[1], hand[1], 0.5) - (front ? 0.13 : 0.07) + 0.05 * finish,
      blend(shoulder[2], hand[2], 0.4) + (front ? 0.07 : -0.09)
    ]
    return {
      hip: joint(belt, side, 0.075, hips),
      knee: [side * (front ? 0.15 : 0.12 - 0.11 * swing), height * 0.51 + raised, 0.07 + raised],
      ankle,
      toe: offset(ankle, box * (front ? 0.055 : 0.08 * swing), -0.01 - (front ? 0 : raised), 0.075),
      shoulder,
      elbow,
      hand
    }
  }
  return { belt, chest, head, twist, limb, shaft }
}

function pitcher(p, height) {
  const spread = unit(p.arms ?? 0)
  const raised = smooth(p.lift ?? 0, 0.06, 0.96) * (1 - spread)
  const lean = p.lean ?? 0
  const reach = unit(p.armSpread ?? spread)
  const high = smooth(p.wristY ?? -0.2, -0.23, 0.74)
  // A disappearing hand cannot launch a throw by itself. After the arms
  // spread, combine the measured wrist rise with the forward torso bend.
  const closing = smooth(reach - spread, 0.12, 0.7)
  const transfer =
    smooth(reach, 0.3, 0.78) * Math.max(high, smooth(-lean, 0, 0.24), 0.62 * closing * smooth(-lean, 0, 0.12))
  const stride = (p.moundStep ?? reach) * (1 - raised)
  const twist = 0.79 * raised + 0.91 * stride - 1.95 * transfer
  const belt = [0.085 * raised, height - 0.07 * stride, 0.1 * stride - 0.08 * raised]
  const bend = p.moundBend ?? transfer
  const chest = offset(belt, 0.1 * lean - 0.07 * bend, 0.28 - 0.11 * bend, 0.04 + 0.22 * bend)
  const head = offset(chest, 0, 0.13 - 0.03 * transfer, 0.025 + 0.055 * transfer)
  const limb = (side) => {
    const lead = side < 0
    const step = lead ? 0.405 * stride + 0.13 * raised : -0.18 * stride
    const heel = lead ? raised * 0.275 : transfer * 0.18
    const ankle = [side * (0.095 + 0.04 * stride), 0.052 + heel, step]
    const shoulder = joint(chest, side, 0.135, twist)
    const ready = 0.14 * (p.hand ?? 0)
    const hand = lead
      ? offset(
          chest,
          -0.085 - 0.17 * spread + ready,
          -0.045 - 0.12 * transfer,
          0.19 + 0.24 * spread - 0.31 * transfer
        )
      : offset(
          chest,
          blend(0.055 + 0.34 * spread + ready, -0.15, transfer),
          blend(-0.05 + spread * 0.16, 0.14 * high - 0.16 * (1 - high), transfer) +
            0.27 * Math.sin(transfer * Math.PI),
          blend(0.19 - 0.44 * spread, 0.51, transfer)
        )
    const elbow = lead
      ? offset(shoulder, -0.09, -0.15 + 0.09 * spread, 0.04 + 0.15 * spread - 0.15 * transfer)
      : offset(
          shoulder,
          0.1 + 0.095 * spread - 0.2 * transfer,
          -0.15 + 0.19 * spread + 0.12 * transfer,
          -0.06 - 0.07 * spread + 0.23 * transfer
        )
    return {
      hip: joint(belt, side, 0.075, twist * 0.54 - 0.26 * stride),
      knee: [
        side * 0.12,
        height / 2 + (lead ? 0.31 * raised : 0.08 * transfer),
        step * 0.66 + 0.07 + (lead ? 0.18 * raised : 0)
      ],
      ankle,
      toe: offset(ankle, side * 0.04, -0.009 - heel * 0.27, 0.08),
      shoulder,
      elbow,
      hand
    }
  }
  return { belt, chest, head, twist, limb }
}

// The pitch timestamp is a release cue only for an observed delivery.
// In particular, plate-only flights may start several hundred ms late.
// Determine the lead leg before crossover, when pose labels can swap.
export function pitchCue(event, ms) {
  if (
    event.kind !== 'pitch' ||
    event.preview ||
    event.review === 'reject' ||
    !['plate', 'mound'].includes(event.view) ||
    !event.signals?.includes('arms') ||
    !event.signals.includes('followThrough') ||
    afterCameraCut(event)
  )
    return
  const clip = motionInfo('baseball')
  if (!clip) return
  const elapsed = (ms - event.ms) / 1000
  const end = clip.duration - clip.contact
  if (!(elapsed > -clip.contact && elapsed < end)) return
  const since = Math.max(event.startMs, event.shotStart ?? 0, event.ms - clip.contact * 1000)
  let start,
    last,
    direction,
    opened,
    minReach = Infinity,
    peak = 0,
    minLift = Infinity
  for (const q of actorPath(event)) {
    if (q.ms > ms) break
    if (q.ms < since) continue
    if (q.cut || q.ms - last > 250) {
      start = direction = opened = undefined
      peak = 0
      minLift = minReach = Infinity
    }
    last = q.ms
    if (q.ms > event.ms) continue
    const j = q.joints
    if (!j || !(j[1] >= 0 && j[13] > j[1])) continue
    const torso = Math.max(12, j[13] - j[1])
    const lift = j[17] >= 0 && j[19] >= 0 ? (j[19] - j[17]) / torso : null
    const reach = j[8] >= 0 && j[10] >= 0 ? (j[8] - j[10]) / torso : null
    if (reach != null) minReach = Math.min(minReach, Math.abs(reach))
    if (lift != null) {
      minLift = Math.min(minLift, Math.abs(lift))
      peak = Math.max(peak, Math.abs(lift) * smooth(ms - q.ms, 0, 90))
    }
    // Use changes in torso units, so a static stance or an isolated
    // missing wrist cannot supply the stride and opening.
    const raised = lift != null && Math.abs(lift) - minLift > 0.24
    if (q.ms >= event.ms - 600 && Math.abs(reach) > 0.85 && Math.abs(reach) - minReach > 0.45) opened ??= q.ms
    if (start == null && (raised || opened != null)) {
      start = q.ms
      direction = Math.sign(raised ? lift : reach)
    }
  }
  if (start == null || ms - last > 250) return
  // Without a measured arm opening, fade a lifted knee back to the
  // measured rig before the clip can accelerate the throwing arm.
  const arms = opened == null ? 0 : smooth(ms - opened, 0, 100)
  const weight =
    smooth(ms - start, 0, 175) *
    (1 - (1 - arms) * smooth(elapsed, -0.38, -0.16)) *
    (1 - smooth(elapsed, 0.75, end))
  if (weight > 0) return { elapsed, direction, weight, lift: unit(peak) }
}

// Keep the rig's side convention (+1 throws, -1 wears the mitt). The
// mirrored clip supplies the opposite anatomical joints for a lefty.
function delivery(p, height, base) {
  const clip = motionInfo('baseball')
  const { elapsed, direction, weight, lift } = p.pitchCue
  // The filmed windup is longer than the clip's. Stretch the load while
  // preserving the original 60 Hz arm acceleration and follow-through.
  const time = clip.contact + elapsed + 0.18 * smooth(-elapsed, 0.12, 0.78)
  const frame = sampleMotion(clip.key, time, { mirror: direction < 0 })
  if (!frame) return base
  const plant = smooth(time, 1.05, clip.contact)
  const stride = plant - smooth(time, 1.85, 2.55)
  const forward = 0.135 * stride - 0.07 * smooth(time, 0.35, 0.8) * (1 - plant)
  const scale = height / 0.92
  const pelvis = frame[1]
  const point = (name) => {
    const i = index[name] * 3
    // Clip +X is anatomical left. Shorten only the mini's legs.
    const y = frame[i + 1]
    return [
      -frame[i] * 0.56,
      y * scale + Math.max(0, y - pelvis) * (0.59 - scale),
      forward + frame[i + 2] * 0.59
    ]
  }
  const mix = (a, b) => a.map((x, i) => blend(x, b[i], weight))
  const left = point('LeftArm'),
    right = point('RightArm')
  const chest = left.map((x, i) => (x + right[i]) / 2)
  const twist = Math.atan2(direction * (left[2] - right[2]), right[0] - left[0])
  const limb = (side) => {
    const anatomical = side * direction
    const prefix = anatomical > 0 ? 'Right' : 'Left'
    const parts = base.limb(anatomical)
    const ankle = point(prefix + 'Foot')
    const toe = point(prefix + 'ToeBase')
    const knee = point(prefix + 'Leg')
    if (side < 0) {
      // A slide step must not inherit the clip's chest-high kick.
      const load = smooth(time, 0.38, 0.8) * (1 - smooth(time, 1.05, 1.4))
      const amount = load * (1 - lift)
      for (const part of [ankle, toe, knee]) {
        part[0] = blend(part[0], -0.08 * direction, amount)
        part[1] = blend(part[1], part === knee ? height / 2 : 0.05, amount)
      }
    }
    toe[1] = Math.max(0.036, toe[1])
    return {
      hip: mix(parts.hip, point(prefix + 'UpLeg')),
      knee: mix(parts.knee, knee),
      ankle: mix(parts.ankle, ankle),
      toe: mix(parts.toe, toe),
      shoulder: mix(parts.shoulder, anatomical > 0 ? right : left),
      elbow: mix(parts.elbow, point(prefix + 'ForeArm')),
      hand: mix(parts.hand, point(prefix + 'Hand'))
    }
  }
  return {
    belt: mix(base.belt, point('Hips')),
    chest: mix(base.chest, chest),
    head: mix(base.head, point('Head')),
    twist: blend(base.twist * direction, twist, weight),
    direction,
    limb
  }
}

function catcher(p, height) {
  const reach = p.reach ?? -0.3
  const glove = p.glove ?? -0.4
  const belt = [0.045 * reach, height - 0.225, 0]
  const chest = offset(belt, 0.075 * reach - 0.03 * (p.lean ?? 0), 0.28 + 0.045 * glove, 0.14)
  const head = offset(chest, 0, 0.14, 0.035)
  const twist = 0.31 * reach
  const limb = (side) => {
    const shoulder = joint(chest, side, 0.125, twist)
    const mitt = side < 0
    const hand = mitt
      ? offset(chest, 0.38 * reach, 0.07 + 0.32 * glove, 0.39 - 0.13 * Math.abs(reach))
      : offset(chest, 0.19, -0.22, -0.04)
    return {
      hip: joint(belt, side, 0.08, 0),
      knee: [side * 0.2, height / 2, 0.18],
      ankle: [side * 0.175, 0.052, 0],
      toe: [side * 0.2, 0.045, 0.08],
      shoulder,
      elbow: offset(shoulder, mitt ? reach * 0.12 : 0.07, -0.13, mitt ? 0.14 : -0.06),
      hand
    }
  }
  return { belt, chest, head, twist, limb }
}

export function platePose(p, height) {
  const pose =
    p.role === 'batter'
      ? batter(p, height)
      : p.role === 'pitcher'
        ? pitcher(p, height)
        : p.role === 'catcher'
          ? catcher(p, height)
          : null
  if (!pose) return
  const raw = pose.limb
  pose.limb = (side) => {
    const parts = raw(side)
    parts.elbow = bend(parts.shoulder, parts.hand, parts.elbow, 0.211)
    parts.knee = bend(parts.hip, parts.ankle, parts.knee, height * 0.475)
    return parts
  }
  return p.role === 'pitcher' && p.pitchCue ? delivery(p, height, pose) : pose
}
