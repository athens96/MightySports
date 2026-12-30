// Separate contexts for whole periods and for each independent five-minute window.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const moduleAt = (name) => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const { empty } = await moduleAt('match')
const { trackIndex, playerFeatures, tacticSequences } = await moduleAt('tactics')
const { transitionLedger } = await moduleAt('transitions')
const r = JSON.parse(fs.readFileSync(0, 'utf8'))
const edits = empty()
const scene = r.frames[0].scene
const windowSize = r.fps * 300
const round = (x) => Math.round(x * 1e6) / 1e6
const dist = (p, q) => Math.hypot(p[7] - q[7], p[8] - q[8])

// Independent accounting of metres kept out by each rule. Verify against the
// actual feature in every half, time window and input condition.
function reconcile(data, id, frames) {
  let raw = 0,
    halfSecond = 0,
    slow = 0,
    tracked = 0,
    fastGaps = 0,
    outside = 0,
    visible = 0
  let prev, anchor, previousTick
  for (const i of frames) {
    const f = data.frames[i],
      p = f.p.find((p) => p[0] === id)
    const current = { i, t: f.t, p }
    if (previousTick && previousTick.i === i - 1) raw += dist(previousTick.p, p)
    previousTick = current
    if (p.length !== 9 || p[7] < 0 || p[7] > 105 || p[8] < 0 || p[8] > 68) {
      outside++
      continue
    }
    visible++
    const elapsed = f.t - (prev?.t ?? 0)
    if (!prev || i !== prev.i + 1 || elapsed > 1.55 / data.fps || dist(prev.p, p) > 1.25 + 12 * elapsed)
      anchor = current
    const dt = f.t - anchor.t
    if (dt >= 0.45) {
      const d = dist(anchor.p, p)
      if (d <= 12 * dt + 1) {
        tracked += dt
        halfSecond += d
        if (d < 0.65) slow += d
      } else fastGaps++
      anchor = current
    }
    prev = current
  }
  return { raw, halfSecond, slow, tracked, fastGaps, outside, visible }
}

function profiles(frames, slot) {
  const t = frames.at(-1).t
  const data = { ...r, frames, events: [], settings: { ...r.settings, start: frames[0].t, end: t + 1 / r.fps } }
  const ix = trackIndex()
  const people = []
  for (const [id, list] of ix(data, t)) {
    const team = frames[list[0]].p.find((p) => p[0] === id)[1]
    const obj = playerFeatures({ r: data, t, team, ed: edits, samples: [], last: null }, id, [], ix, scene)
    const parts = reconcile(data, id, list)
    if (!obj) {
      if (parts.visible !== 0) throw Error('unaccounted player')
      continue
    }
    if (
      obj.visible !== parts.visible ||
      Math.abs(obj.tracked - parts.tracked) > 1e-7 ||
      obj.tracked >= 1 !== (obj.distance != null) ||
      (obj.distance != null && Math.abs(obj.distance - parts.halfSecond + parts.slow) > 1e-6)
    ) {
      throw Error('distance check failed, player ' + id + ' in slot ' + slot)
    }
    const { raw, halfSecond, slow, fastGaps, outside } = parts
    const { visible, held, marked, flank, zones } = obj
    people.push({
      id,
      team,
      visible,
      held,
      marked,
      flank,
      zones,
      distance: obj.distance == null ? null : round(obj.distance),
      tracked: round(obj.tracked),
      raw: round(raw),
      longer: round(halfSecond),
      suppressed: round(slow),
      fastGaps,
      outside
    })
  }
  return { slot, start: frames[0].t, end: t, ticks: frames.length, people }
}
const entire = profiles(r.frames, -1),
  slices = []
for (let k = 0; k < r.frames.length; k += windowSize) {
  slices.push(profiles(r.frames.slice(k, k + windowSize), k / windowSize))
}
const changes = []
if (!r.onlyDistance) {
  const plays = tacticSequences(r, edits)
  for (const side of ['H', 'A']) {
    for (const q of transitionLedger(r, edits, side, () => (side === 'H' ? 1 : -1))(Infinity, plays)) {
      changes.push({
        id: q.id,
        scene: q.scene,
        side,
        t: q.loss,
        known: q.known,
        track: q.lostBy,
        other: q.carrier,
        status: q.status,
        recovery: q.regain?.at ?? null,
        first: q.first?.id ?? null,
        goal: q.goal.win,
        zone: q.zone
      })
    }
  }
  changes.sort((a, b) => a.t - b.t)
}
process.stdout.write(JSON.stringify({ entire, slices, changes }))
