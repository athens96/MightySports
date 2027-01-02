// Each outstanding image is a 960x540 RGBA buffer owned by the worker.
// Absorb short bursts on a file. Limit both the number and the age of
// pending images so a slow worker cannot form an unbounded live delay.
export class FrameIntake {
  sent = []
  field = null
  skipped = 0
  losses = []
  get pending() {
    return this.sent.length
  }
  full(live, now = performance.now(), ms) {
    const count = this.pending
    // At 40–60 ms per picture a backlog of seven can repeatedly hit
    // the age limit, starving the sampler long enough to force a cut.
    // Keep up to three (~180 ms) only on a recently confirmed field.
    const field = this.field
    if (live && count >= 3 && field?.stable &&
        ms > field.ms && ms - field.ms <= 280) return true
    return count >= (live ? 7 : 12) || (count > 0 && now - this.sent[0] >= (live ? 235 : 400))
  }
  push(now = performance.now()) {
    this.sent.push(now)
  }
  done(observation) {
    this.sent.shift()
    const shot = observation?.camera?.start
    if (!observation?.field || !Number.isFinite(shot)) {
      this.field = null
      return
    }
    const { ms } = observation
    const prior = this.field
    const same = prior?.shot === shot && ms > prior.ms && ms - prior.ms <= 280
    this.field = { shot, ms, stable: same }
  }
  miss(reason, start, ms, count = 1) {
    if (!Number.isSafeInteger(count) || count <= 0 || ms < 0 || !Number.isSafeInteger(ms)) return
    this.skipped += count
    const prior = this.losses.at(-1)
    if (prior?.reason === reason && ms >= prior.ms && ms - prior.ms <= 180) {
      prior.ms = ms
      prior.count += count
    } else this.losses.push({ reason, start: Math.max(0, start), ms, count })
  }
}

// Only the local file player can slow its source. React before the hard
// queue limit, then demand sustained headroom before increasing the rate.
// These wall-clock decisions never change any media timestamp.
const rates = [1, 0.75, 0.5, 0.25]
export class FilePace {
  level = 0
  clearAt = null
  changed = -Infinity
  get rate() {
    return rates[this.level]
  }
  adjust(queue, skipped = false, now = performance.now()) {
    const n = queue.pending,
      age = n ? now - queue.sent[0] : 0
    // Three queued pictures are roughly 100 ms at 30 Hz. Slow early
    // enough to let the outstanding work drain inside the 400 ms limit.
    if (skipped || n >= 3 || age >= 100) {
      const needed = n >= 5 || age >= 145 ? 3 : n >= 4 || age >= 120 ? 2 : 1
      this.clearAt = null
      if (this.level < needed || now - this.changed >= 350) {
        this.level = Math.min(rates.length - 1, Math.max(this.level + 1, needed))
        this.changed = now
      }
    } else if (n > 1 || age > 90) this.clearAt = null
    else if (this.level) {
      this.clearAt ??= now
      if (now - this.clearAt >= 2200) {
        this.level--
        this.changed = now
        this.clearAt = null
      }
    }
    return this.rate
  }
}
export function validLosses(vision) {
  const rows = vision.losses
  if (rows === undefined) return true
  if (!Array.isArray(rows)) return false
  let ms = -1,
    total = 0
  for (const row of rows) {
    if (
      !row ||
      !['delivery', 'queue'].includes(row.reason) ||
      !Number.isSafeInteger(row.start) ||
      row.start < 0 ||
      !Number.isSafeInteger(row.ms) ||
      row.ms < ms ||
      row.ms < row.start ||
      !Number.isSafeInteger(row.count) ||
      row.count < 1
    )
      return false
    ms = row.ms
    total += row.count
  }
  return total === vision.stats.dropped
}
export function lossText(r) {
  return (r.reason === 'queue' ? '분석 대기 초과' : '영상 전달 중 건너뜀') + ' · ' + r.count + '프레임'
}
// A nearby omission is a reason to inspect, not proof of a missed pitch.
// No velocities or playable positions are inferred across an omission.
export function lossSummary(losses, pitches) {
  const touched = new Set()
  let delivery = 0,
    queue = 0,
    first = 0
  const nearby = []
  for (const [i, loss] of losses.entries()) {
    if (loss.reason === 'queue') queue += loss.count
    else delivery += loss.count
    while (first < pitches.length && pitches[first].ms + 500 < loss.start) first++
    for (let j = first; j < pitches.length && pitches[j].ms <= loss.ms + 250; j++) {
      const p = pitches[j]
      if (p.ms + 500 < loss.start) continue
      touched.add(p.id)
      nearby.push({ index: i, pitchId: p.id, pitchMs: p.ms, known: Math.max(p.confirmed, loss.ms) })
    }
  }
  return { delivery, queue, intervals: losses.length, affected: touched.size, nearby }
}
