// Stage directions for court-demos.mjs only. No positions, inferred bounces,
// event lookup or sampling ahead. The display height never enters the record.
import { drillOffset } from './court-demos.mjs'
import { clamp, located } from './court-math.mjs'

const drills = [
  [0.65, 1.8, 3.1, 4.4, 5.65, 7.05, 8.25, 9.2, 10.2],
  [12.75, 13.8, 15.1, 16.3, 17.5, 18.8, 20.2, 21.4, 22.55]
]
// Forehand / backhand are choreography, not a handedness classification.
const hands = [
  [1, 1, -1, -1, 1, 1, -1, -1, 1],
  [1, 1, 1, -1, -1, 1, 1, -1, -1]
]
const ease = (x) => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}
export const tennisScale = (mini) => (mini ? 1.39 : 1)

export function tennisDisplay(history, view, mini, still) {
  const { frame, time } = view
  const { ball, scene } = frame
  const offset = drillOffset(history.record, scene)
  const times = offset ? drills[scene - 1]?.map(t => t + offset) : drills[scene - 1]
  if (
    history.record.source !== 'demo' ||
    history.record.sport !== 'tennis' ||
    view.decision ||
    frame.status !== 'play' ||
    frame.untouched ||
    !times ||
    !located(ball) ||
    ball.source !== 'synthetic' ||
    ball.aerial ||
    ball.z != null ||
    ball.estimated ||
    ball.corrected ||
    ball.unstable ||
    time < (scene - 1) * 12 + offset ||
    time >= scene * 12 + offset ||
    frame.t > time + 1e-7 ||
    time - frame.t > 0.055
  )
    return
  const doubles = history.record.config.match === 'doubles'
  const server = scene === 1 ? 'A' : 'B'
  const other = scene === 1 ? 'B' : 'A'
  const poach = (i) => doubles && i === 2
  const volley = (i) => poach(i) || (scene === 1 ? i === 6 || i === 8 : i === 8)
  const height = (i) => (i === 0 ? 2.5 + (still ? 0 : 0.21) : volley(i) ? 1.46 : 1.08)
  const i = times.findLastIndex((t) => t <= time)
  const elapsed = i < 0 ? 0 : time - times[i]
  const remaining = (times[i + 1] ?? Infinity) - time
  let z
  if (i < 0) {
    const toss = ease((time - times[0] + 0.59) / 0.46)
    z = still
      ? height(0)
      : 1.09 + (height(0) - 1.09) * toss + 0.24 * Math.sin(Math.PI * ease((0.31 - remaining) / 0.31))
  } else if (i === times.length - 1) {
    z = height(i) + 0.35 * Math.sin(Math.PI * clamp(elapsed / 0.7, 0, 1))
  } else if (!volley(i + 1)) {
    // The scripted serve lands in the service box. A deeper groundstroke
    // bounces later. Keep the supplied x/y and arrive at racket height.
    const duration = times[i + 1] - times[i]
    const down = duration * (i === 0 ? 0.68 : 0.74)
    const rising = elapsed >= down
    const span = rising ? duration - down : down
    const u = (rising ? elapsed - down : elapsed) / span
    const start = rising ? 0.04 : height(i)
    const end = rising ? height(i + 1) : 0.04
    z = start + (end - start) * u + 4.905 * span * span * u * (1 - u)
  } else {
    const u = elapsed / (times[i + 1] - times[i])
    z = height(i) * (1 - u) + height(i + 1) * u + (volley(i) ? 0.36 : 0.67) * 4 * u * (1 - u)
  }

  const index = i < 0 || remaining < 0.41 ? i + 1 : i
  const delta = time - times[index]
  const id = (index % 2 ? other : server) + (poach(index) ? '2' : '1')
  const serve = index === 0
  const side = hands[scene - 1][index]
  const display = { x: ball.x, y: ball.y, z: z * tennisScale(mini), trailStart: times[i] }
  // The receiving player gets a small split step only after the release.
  if (!still && i >= 0 && elapsed < 0.24) {
    display.split = Math.sin((Math.PI * elapsed) / 0.24)
    display.receiving = i % 2 ? server : other
  }
  if (delta > 0.53 || (still && ((!serve && delta < 0) || delta > 0.16))) return display
  if (
    serve &&
    !history.record.edits?.some((e) => e.type === 'stroke' && e.serve && e.id === id && e.t === times[0])
  )
    return display
  if (frame.t === times[index] && frame.contact?.id !== id) return display
  const load = still ? 1 : ease(1 + delta / (serve ? 0.62 : 0.41))
  const recover = still ? 0 : ease((delta - 0.18) / 0.35)
  const swing = load * (1 - recover)
  const strike = still ? Number(delta >= 0) : ease(1 + delta / (serve ? 0.21 : 0.16))
  const finish = still ? 0 : ease(delta / (volley(index) ? 0.14 : 0.22))
  const jump = serve && !still ? 0.21 * ease(1 + delta / 0.18) * (1 - ease(delta / 0.21)) : 0
  display.actor = id
  display.impact = times[index]
  display.pose = {
    swing,
    serve,
    side,
    volley: volley(index),
    poach: poach(index),
    strike,
    finish,
    jump,
    toss: serve ? (still ? 1 : ease((delta + 0.6) / 0.31)) * (1 - strike) : 0,
    hold: serve ? (still ? 1 - strike : 1 - ease((delta + 0.42) / 0.29)) : 0,
    contact: delta >= 0 && delta < 0.05 && frame.contact?.id === id
  }
  if (mini && !still) {
    // Load on the outside leg, then plant through contact. A volley blocks
    // briefly at the net while a groundstroke turns through the finish.
    const plant = ease(1 + delta / (volley(index) ? 0.12 : 0.19))
    const drive = plant * (1 - ease((delta - 0.025) / (volley(index) ? 0.16 : 0.29)))
    const loadBend = swing * (1 - plant) * (serve ? 0.16 : 0.115)
    const landing = serve ? ease((delta - 0.17) / 0.095) * (1 - ease((delta - 0.265) / 0.18)) : 0
    display.pose.drive = drive
    display.pose.bend = loadBend + 0.17 * landing + (poach(index) ? 0.11 * drive : 0)
  }
  // Both lenses let the ball separate before the next 20 Hz observation.
  if (!still) display.pose.release = 1 - ease((delta - 0.012) / 0.038)
  return display
}
