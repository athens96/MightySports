// Poses are local to the player rig. They never move a track or create a ball.
// Read only the contiguous, already observed part of the current scene.
import { clamp, connected, dist, located, one } from './court-math.mjs'

function recent(frames, index, time, player) {
  const rows = []
  for (let i = index; i >= 0; i--) {
    const f = frames[i]
    if (f.t > time || time - f.t > 0.75 || (i < index && !connected(f, frames[i + 1]))) break
    const p = one(f, player.id)
    if (!located(p) || p.estimated || p.side !== player.side) break
    rows.push({ f, p })
  }
  return rows
}

function basketball(rows, time, move, still) {
  const { f, p } = rows[0]
  let start
  for (const row of rows) {
    const { f, p } = row
    if (start === undefined && time - f.t > 0.44) break
    if (f.untouched || (f.control && f.control !== p.id) || (f.contact && f.contact.id !== p.id)) break
    const shot = ['shot', 'layup'].includes(p.action) && (f.control === p.id || f.contact?.id === p.id)
    if (shot) start = f.t
    else if (start !== undefined) break
  }
  if (start !== undefined) {
    const u = still ? 0.45 : clamp((time - start) / 0.51, 0, 1)
    const extend = Math.min(1, 0.32 + u * 2.8, (1 - u) * 2.4)
    return { jump: still ? 0 : 0.34 * Math.sin(Math.PI * u), extend }
  }
  const holding = !f.untouched && f.control === p.id && (!f.contact || f.contact.id === p.id)
  const dribble =
    holding &&
    (p.action === 'handle' || (move > 0.1 && f.contact?.id === p.id && located(f.ball) && dist(f.ball, p) < 1.25))
  if (!dribble) return {}
  return { press: still ? 0.5 : 0.5 - 0.5 * Math.cos(time * Math.PI * 4.2) }
}

function tennis(rows, events, time, still) {
  const { f, p } = rows[0]
  // A nearby ball, a bounce, or an unattributed swing score cannot identify
  // a hitter in doubles. Wait for the analysis to name the player.
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.known > time) continue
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
    const phase = still ? 0.42 : (time - e.known) / 0.39
    return { swing: Math.sin(Math.PI * phase), sweep: Math.sin(2 * Math.PI * phase), serve: e.kind === 'serve' }
  }
  return {}
}

export function courtPose(history, view, player, move, still) {
  if (player.outside || player.estimated || view.frame.status !== 'play' || view.decision) return {}
  const rows = recent(history.frames, view.index, view.time, player)
  if (!rows.length || rows[0].f.scene !== view.frame.scene) return {}
  return history.record.sport === 'tennis'
    ? tennis(rows, history.events, view.time, still)
    : basketball(rows, view.time, move, still)
}

// Coordinates are lateral, forward and up, in the player's local frame.
export function tennisArm(pos, sign, lean, bounce, pose) {
  const { swing = 0, sweep = 0, serve } = pose
  if (sign < 0)
    return {
      elbow: pos(-0.33, lean + 0.17 - swing * 0.27, 1.21 + bounce),
      hand: pos(-0.12 - swing * 0.38, lean + 0.38 - swing * 0.48, 1.29 + bounce)
    }
  const high = serve ? swing * 0.75 : swing * 0.12
  const reach = 0.42 + (serve ? -0.22 : 0.22) * swing - 0.2 * sweep
  const across = 0.18 + (serve ? 0.18 : 0.44) * sweep
  // Sweep a rigid racket from ready position through contact and recovery.
  const yaw = 0.52 + 1.15 * sweep - 0.25 * swing
  const pitch = 0.86 + (serve ? 0.62 : -0.96) * swing
  const racket = (length) =>
    pos(
      across + length * Math.sin(yaw) * Math.cos(pitch),
      lean + reach + length * Math.cos(yaw) * Math.cos(pitch),
      1.27 + bounce + high + length * Math.sin(pitch)
    )
  return {
    elbow: pos(0.32 + 0.15 * sweep, lean + 0.16 + 0.16 * swing, 1.18 + bounce + high * 0.8),
    hand: pos(across, lean + reach, 1.27 + bounce + high),
    shaft: racket(0.28),
    tip: racket(0.79)
  }
}

export function basketballArm(pos, sign, lean, bounce, pose, mini) {
  if (pose.extend) {
    const lift = pose.extend * (sign > 0 ? 1 : 0.9)
    return {
      elbow: pos(sign * 0.29, lean + 0.24, 1.18 + bounce + (mini ? 0.76 : 0.6) * lift),
      hand: pos(sign * 0.19, lean + 0.43, 1.42 + bounce + (mini ? 0.96 : 0.72) * lift)
    }
  }
  if (sign > 0 && pose.press !== undefined)
    return {
      elbow: pos(0.36, lean + 0.06, 1.29 + bounce - 0.14 * pose.press),
      hand: pos(0.42, lean + 0.41 - 0.18 * pose.press, 1.25 + bounce - 0.44 * pose.press)
    }
}
