import {
  fieldTorso,
  strongFieldReading,
  consecutiveNumbers,
  enoughNumbers,
  walkingBack
} from '../public/field-number.mjs'

async function vote(body, torso, pixels, read) {
  const reading = await read(pixels, body.joints, false)
  const [a, b] = reading?.matches.slice().sort((a, b) => b.weight - a.weight) ?? []
  if (!a) return
  const { no, x, y, weight } = a
  const point = { ms: body.ms, x, y, weight, next: b?.weight ?? 0 }
  if (strongFieldReading(point, torso)) return { no, point, body }
}

function consensus(votes) {
  let best, current
  for (const { no, point } of votes) {
    if (!current || current.no !== no || !consecutiveNumbers(current.points.at(-1), point))
      current = { no, points: [] }
    current.points.push(point)
    if (!enoughNumbers(current.points)) continue
    if (best && best.no !== no) return
    if (!best || best.points.length < current.points.length) best = current
  }
  return best
}

// Reuse the plate digit model only on a newly measured back. A weak
// alternative from another projection is not another frame of support.
export class FieldNumbers {
  readings = new WeakMap()
  async update(events, ms, pixels, read) {
    const runs = events.filter((e) => e.kind === 'run' && e.view === 'running')
    let count = 0
    for (const e of new Set(runs)) {
      const last = e.player.at(-1)
      const torso = last?.ms === ms && fieldTorso(last.joints)
      const retained = this.readings.get(e) ?? []
      const votes = retained.filter((v) => e.player.includes(v.body))
      if (read && torso && count < 2 && !votes.some((v) => v.body === last)) {
        count++
        const sample = await vote(last, torso, pixels, read)
        if (sample) votes.push(sample)
      }
      if (!retained.length && !votes.length) continue
      this.readings.set(e, votes)
      const result = consensus(votes)
      if (result) e.fieldNumber = result
      else delete e.fieldNumber
    }
  }
  // One short, self-contained observation per track. Do not change a
  // field track's running state, pitch links, side or player identity.
  async walk(tracks, ms, pixels, read, posePoint) {
    for (const track of tracks) {
      const { points, actor } = track
      const last = points.at(-1)
      if (
        !actor ||
        track.crossing ||
        track.event ||
        track.running ||
        last?.ms !== ms ||
        last.id !== actor ||
        last.h < 210 ||
        last.h > 488 ||
        last.w > last.h * 0.68 ||
        last.foot >= 539
      )
        continue
      const torso = fieldTorso(last.joints)
      if (!torso || torso.size < 59) continue
      const recent = (this.readings.get(track) ?? []).filter((v) => points.includes(v.body))
      if (recent.at(-1)?.body === last) continue
      const sample = await vote(last, torso, pixels, read)
      if (!sample) return
      recent.push(sample)
      this.readings.set(track, recent)
      const result = consensus(recent)
      if (!result || result.points.at(-1).ms !== ms || points.some((p) => p.id !== actor)) return
      const path = points.map(posePoint)
      if (!walkingBack(path)) return
      track.crossing = true
      return { track, number: result }
    }
  }
}
