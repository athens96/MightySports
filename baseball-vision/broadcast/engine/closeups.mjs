import { center, bottom, joint } from './actors.mjs'
import { width, height, dist } from './field.mjs'

// A close-up can crop the legs, but an isolated face is insufficient.
// A tall batter in a side view can also have knees still in view.
function portrait(p, tracked = false) {
  if (p.h < height * 0.55 || p.w < width * 0.19 || bottom(p) < height * 0.815) return false
  // During the swing a side-on batter can hide the far shoulder. A nearby
  // measurement of the same torso can sustain a track, never start one.
  if (tracked && bottom(p) > height * 0.91 && p.h > height * 0.74 && p.w > width * 0.26) {
    const arms = p.joints.slice(5, 11)
    if (
      p.y < height * 0.05 &&
      joint(p, 5, 0.32) &&
      joint(p, 6, 0.32) &&
      arms.filter((j) => j.c >= 0.18).length >= 4
    )
      return true
    if ((joint(p, 5, 0.32) || joint(p, 6, 0.32)) && p.joints.slice(0, 5).filter((j) => j.c >= 0.16).length >= 4)
      return true
  }
  const shoulderMin = p.w >= width * 0.4 ? 0.11 : 0.14
  if (
    !joint(p, 5, shoulderMin) ||
    !joint(p, 6, shoulderMin) ||
    p.joints.slice(0, 5).filter((j) => j.c >= 0.16).length < 2
  )
    return false
  const legs = [13, 14, 15, 16].filter((k) => joint(p, k, 0.22) && p.joints[k].y < height - 16)
  return legs.length < 3 || p.w > width * 0.53 || (p.h > height * 0.82 && bottom(p) > height * 0.96)
}

// Color support above the eyes and down to the ear is a cue for a batting
// helmet. Use it only with pose and framing; do not use a team's colors or
// retain a face or an appearance signature between camera shots.
function headgear(p, pixels) {
  const eyes = [joint(p, 1), joint(p, 2)].filter(Boolean)
  const nose = joint(p, 0) ?? eyes[0]
  const ears = [joint(p, 3), joint(p, 4)].filter(Boolean)
  if (!nose || !eyes.length || !ears.length) return {}
  const eyeY = eyes.reduce((s, j) => s + j.y, 0) / eyes.length
  const x = ears.reduce((s, j) => s + j.x, 0) / ears.length
  const xs = [...eyes, ...ears, nose].map((j) => j.x)
  const size = Math.min(
    p.h * 0.46,
    Math.max(p.h * 0.105, Math.max(...xs) - Math.min(...xs), Math.abs(nose.y - eyeY) * 2.9)
  )
  const cx = (nose.x + 2 * x) / 3
  const ear = ears.sort((a, b) => Math.abs(b.x - nose.x) - Math.abs(a.x - nose.x))[0]
  function colors(x0, x1, y0, y1) {
    const votes = [0, 0, 0]
    let n = 0
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(height, y1); y += 3)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(width, x1); x += 3) {
        const k = (y * width + x) * 4
        const r = pixels[k],
          g = pixels[k + 1],
          b = pixels[k + 2]
        n++
        if (b - r > 24 && b > 1.12 * g) votes[0]++
        else if (r - g > 38 && r > 1.64 * g && b > g * 0.89 && r > 1.3 * b) votes[1]++
        else if (Math.max(r, g, b) < 99) votes[2]++
      }
    return votes.map((v) => v / Math.max(n, 1))
  }
  const crown = colors(cx - size * 0.44, cx + size * 0.44, eyeY - size * 0.62, eyeY - size * 0.12)
  const side = colors(ear.x - size * 0.15, ear.x + size * 0.15, eyeY + 0.07 * size, eyeY + 0.49 * size)
  const vivid = Math.max(crown[0], crown[1])
  const helmet = [0, 1].some((k) => crown[k] > 0.55 && side[k] > 0.54)
  return { cap: vivid > 0.42 || crown[2] > 0.61, vivid: vivid > 0.4, helmet }
}

function grip(p, field, single) {
  const left = joint(p, 9),
    right = joint(p, 10)
  if (!left || !right || dist(left, right) > p.h * 0.22 || (!joint(p, 7) && !joint(p, 8))) return false
  const shoulderX = (p.joints[5].x + p.joints[6].x) / 2
  const shoulderY = (p.joints[5].y + p.joints[6].y) / 2
  const reach = Math.abs((left.x + right.x) / 2 - shoulderX)
  const drop = (left.y + right.y) / 2 - shoulderY
  const tight = !field && dist(left, right) < p.h * 0.095
  // When the face is cropped at the top, the wrists can overlap the
  // shoulders at the start of the swing. Look for a second person at home.
  const raised = !field && !single && p.y < height * 0.05 && Math.max(left.y, right.y) < height * 0.22
  // Touching the face or adjusting a cap also brings the wrists together.
  const head = joint(p, 0)
  if (!raised && head && Math.hypot(head.x - (left.x + right.x) / 2, head.y - (left.y + right.y) / 2) < p.h * 0.19)
    return false
  return reach > p.h * (raised ? 0.075 : 0.105) && drop > -p.h * 0.29 && drop < p.h * (tight ? 0.25 : 0.185)
}

export class CloseUps {
  constructor() {
    this.reset()
  }
  reset() {
    this.known = new Map()
    this.focus = null
  }
  update(ordinary, frame, recentField, pixels) {
    const { people } = ordinary,
      { ms, field } = frame
    for (const [id, entry] of this.known) if (ms - entry.ms > 560) this.known.delete(id)
    if (this.focus && ms - this.focus.ms > 380) this.focus = null
    // Do not let a foreground TV presenter replace a visible plate layout.
    const plate =
      ordinary.view === 'plate' &&
      ordinary.catcher?.h < height * 0.6 &&
      (!ordinary.pitcher || ordinary.pitcher.h < height * 0.78)
    const options = []
    if (!plate)
      for (const p of people) {
        const prior = this.known.get(p.id)
        const same = p.id === this.focus?.id
        if (!portrait(p, prior || (same && this.focus.role !== 'player'))) continue
        const cx = center(p).x
        const centered = Math.abs(cx - width / 2) < width * 0.235
        const centrality = 1 - Math.abs(cx - width / 2) / (width / 2)
        const cutOff = bottom(p) > height * 0.905 && !joint(p, 15, 0.27) && !joint(p, 16, 0.27)
        const nearby = people.filter((q) => p !== q && q.h > p.h * 0.55 && q.w > width * 0.17)
        const single = !nearby.some((q) => q.h > p.h * 0.77)
        const hands = grip(p, field, single)
        const { cap, vivid, helmet } = headgear(p, pixels)
        const bent = p.joints[0].y >= (p.joints[5].y + p.joints[6].y) / 2 && p.w > width * 0.38
        // A pan following a runner can bring dirt into the background.
        // Framing alone is weak evidence once a neutral track is established.
        const established = same && this.focus.role === 'player' && ms - this.focus.since > 380
        const mound =
          field &&
          !established &&
          centered &&
          frame.grass + frame.clay > 0.35 &&
          (frame.grass > 0.08 || frame.clay > 0.45 || p.w > width * 0.52) &&
          (frame.clay > 0.16 || p.w > width * 0.42) &&
          single &&
          cutOff &&
          p.w > width * 0.24 &&
          p.h > height * 0.68 &&
          (bent || p.joints[0].y < p.y + p.h * 0.48) &&
          !hands &&
          !helmet &&
          cap
        const batter =
          nearby.length < 3 &&
          ((hands && cap) ||
            (helmet &&
              frame.grass < 0.5 &&
              !bent &&
              p.h > height * 0.62 &&
              (centered || recentField || p.h > height * 0.85)))
        const player = centered && (field || recentField) && p.w > width * 0.245 && (cutOff || p.h > height * 0.79)
        if (!batter && !mound && !prior && !same && !player && !(centered && vivid && cutOff)) continue
        const held = same && this.focus.role !== 'player' ? this.focus.role : null
        const role = held ?? prior?.role ?? (batter ? 'batter' : mound ? 'pitcher' : 'player')
        const weight =
          (p.w * p.h) / (width * height) +
          p.score * 0.5 +
          centrality * 0.25 +
          (role !== 'player' ? 0.75 : 0) +
          (same ? 0.32 : 0)
        options.push({ person: p, role, weight, grip: hands && cap })
      }
    const best = options.sort((a, b) => b.weight - a.weight)[0]
    if (!best) {
      for (const name of ['pitcher', 'batter', 'catcher']) {
        const actor = ordinary[name]
        if (actor && (plate || (name === 'pitcher' && !portrait(actor) && joint(actor, 15) && joint(actor, 16))))
          this.known.set(actor.id, { ms, role: name })
      }
      return !field ? { view: 'other', people: [] } : ordinary
    }
    const { person, role } = best
    const gripAt = best.grip ? ms : person.id === this.focus?.id ? this.focus.gripAt : -Infinity
    const since = person.id === this.focus?.id ? this.focus.since : ms
    this.focus = { ms, id: person.id, role, gripAt, since }
    person.role = role
    const view = role === 'pitcher' ? 'pitcherClose' : role === 'batter' ? 'batterClose' : 'playerClose'
    // No game-state anchors: a close-up alone cannot start a pitch or swing.
    return { people: [person], view, focus: person, grip: ms - gripAt <= 550 && role === 'batter' }
  }
}
