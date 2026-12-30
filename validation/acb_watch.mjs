// Observe the stock engine, without feeding the provider's assignments or event times to it.
import { createInterface } from 'node:readline'
import { CourtHistory } from '../web/court-analysis.mjs'
import { nearest, dist, one, team, other } from '../web/court-math.mjs'

const tick = (t) => Math.round(t * 25)

function observe(input) {
  const history = new CourtHistory({ ...input, frames: [], duration: 0 })
  const engine = history.engine
  const screen = engine.screen.bind(engine)
  const step = engine.step.bind(engine)
  const calls = []
  const tries = []
  const watch = new WeakMap()
  let atScreen
  engine.screen = function (f, p, sign) {
    const t = f.t
    const old = this.pair
    atScreen = old
    const nearestDefender = nearest(p, team(f.players, other(p.side)))
    const near = nearestDefender && nearestDefender.distance <= 1.75
    const past = this.frames.find((v) => t - v.t >= 0.26 && t - v.t <= 0.44)
    const line = [tick(t), Number(p.id), Number(!!near)]
    if (near) {
      for (const q of team(f.players, p.side)) {
        if (p.id === q.id || dist(p, q) < 0.5 || dist(p, q) > 2.05) continue
        let stage = 3
        if (dist(q, nearestDefender) <= 1.45) {
          stage++
          const earlier = past && one(past, q.id)
          if (earlier && dist(earlier, q) <= 0.52) stage++
        }
        line.push(Number(q.id), stage)
      }
    }
    calls.push(line)
    const result = screen(f, p, sign)
    const cur = this.pair
    if (cur && cur !== old) {
      const r = {
        t: tick(cur.at),
        period: f.scene,
        side: p.side,
        id: cur.who.id,
        to: cur.partner.id,
        guard: cur.guard.id,
        end: 'cut',
        last: tick(cur.at)
      }
      tries.push(r)
      watch.set(cur, r)
    }
    if (cur && cur === old) {
      const r = watch.get(cur)
      r.last = tick(t)
      if (cur.passed && !r.fired) {
        r.fired = tick(cur.passed)
        r.end = 'fired'
      }
      if (cur.switched && !r.changed) {
        r.changed = tick(t)
        r.replacement = cur.switchId
        r.firstNearby = tick(cur.switchAt)
      }
    }
    return result
  }
  engine.step = function (f) {
    const old = this.pair
    atScreen = undefined
    const value = step(f)
    if (old && this.pair !== old && !old.passed) {
      const r = watch.get(old)
      r.last = tick(f.t)
      if (old !== atScreen) r.end = f.control ? 'newControl' : 'expired'
      else {
        const b = one(f, old.partner.id),
          d = one(f, old.guard.id)
        if (!b || !d || old.who.id !== f.control) r.end = 'missing'
        else if (f.t - old.at > 2.7) r.end = 'expired'
        else if (dist(old.partner, b) > 1.12) r.end = 'moved'
        else if (f.t - old.at > 1.44) r.end = 'window'
        else r.end = 'other'
      }
    }
    return value
  }
  for (const f of input.frames) history.push(f)
  const actions = history.events.map(({ kind, side, id, to, t, received, known, scene, verdict, exchange }) => ({
    kind,
    side,
    id,
    to,
    t,
    received,
    known,
    scene,
    verdict,
    exchange
  }))
  const control = history.frames.map((f) => f.control ?? null)
  return { name: input.name, control, actions, calls, tries }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  process.stdout.write(JSON.stringify(observe(JSON.parse(line))) + '\n')
}
