import { courtShapes } from './court-schema.mjs'
import {
  clearance,
  clamp,
  corridor,
  dist,
  extent,
  located,
  meter,
  nearest,
  one,
  other,
  seconds,
  signal,
  spot,
  team
} from './court-math.mjs'

const rules = courtShapes.basketball
const [length, width] = rules.size
export const endSign = (side, attack) => (side === 'A' ? attack : side === 'B' ? -attack : 0)
export const basket = (sign) => ({ x: sign > 0 ? length - rules.ring : rules.ring, y: width / 2 })
export const paint = (p, sign) =>
  !!sign && located(p) && (sign > 0 ? p.x >= 22.2 : p.x <= 5.8) && Math.abs(p.y - 7.5) <= 2.45
export const outside = (p, sign) => !!sign && (dist(p, basket(sign)) > rules.arc || p.y < 0.9 || p.y > 14.1)

export function hoopShape(players, side, attack) {
  const roster = team(players, side),
    rivals = team(players, other(side))
  const sign = endSign(side, attack)
  const enough = roster.length >= 3
  const width = enough ? extent(roster, 'y') : null
  const depth = enough ? extent(roster, 'x') : null
  const front = sign && enough ? roster.filter((p) => (p.x - 14) * sign > 0).length : null
  const inner = sign && enough ? roster.filter((p) => paint(p, sign)).length : null
  const minSpace = enough ? Math.min(...roster.map((p) => nearest(p, roster, p.id).distance)) : null
  let matched = null
  if (roster.length >= 4 && rivals.length >= 4) {
    const nearestMen = roster.map((p) => nearest(p, rivals)).filter((q) => q.distance < 2.35)
    matched = { engaged: nearestMen.length, unique: new Set(nearestMen.map((p) => p.id)).size }
  }
  return { width, depth, front, inner, minSpace, matched, players: roster.length, defenders: rivals.length }
}

export function basketOptions(players, id, attack) {
  const from = players.find((p) => p.id === id)
  if (!located(from) || from.side === '?') return []
  const friends = team(players, from.side)
  const foes = team(players, other(from.side))
  if (friends.length < 3 || foes.length < 3) return []
  const sign = endSign(from.side, attack)
  return friends
    .filter((p) => p.id !== id)
    .map((p) => {
      const close = nearest(p, foes)
      const lane = corridor(from, p, foes)
      const span = dist(from, p)
      const gain = sign ? dist(from, basket(sign)) - dist(p, basket(sign)) : null
      const rank =
        Math.min(close.distance, 4) +
        0.9 * Math.min(lane?.distance ?? 2.4, 2.4) +
        clamp((gain ?? 0) * 0.16, -0.9, 0.9) -
        Math.max(0, span - 8) * 0.14
      return {
        id: p.id,
        to: spot(p),
        from: spot(from),
        lane: lane?.distance ?? null,
        blocker: lane?.id ?? null,
        foot: lane?.shadow ?? null,
        defender: spot(close),
        pressure: close.distance,
        marker: close.id,
        span,
        gain,
        rank
      }
    })
    .sort((a, b) => b.rank - a.rank)
}
export function optionReason(o) {
  return (
    '동료와 수비 ' +
    meter(o.pressure) +
    ' · ' +
    (o.lane == null ? '경로 안 수비 미관측' : '패스 경로 여유 ' + meter(o.lane))
  )
}

// Keep the decision at the last measured control. At first reception a
// different defender can be closest, so the change is a gap, not his speed.
function passDetail(a, b, choice) {
  const player = b.p
  const opponents = team(b.f.players, other(player.side))
  const defender = opponents.length >= 3 ? nearest(player, opponents) : null
  const initialSpace = choice?.pressure ?? null
  const arrivalSpace = defender?.distance ?? null
  const run = choice ? dist(choice.to, player) : null
  return {
    release: a.i,
    received: b.i,
    from: a.p.id,
    to: player.id,
    initialSpace,
    arrivalSpace,
    initialMark: choice?.marker ?? null,
    finalMark: defender?.id ?? null,
    closing: initialSpace != null && arrivalSpace != null ? initialSpace - arrivalSpace : null,
    moved: run != null && run < 0.55 + 10.8 * (b.i - a.i) ? run : null,
    arrival: spot(player)
  }
}

export function decisionTime(e, mode = true) {
  if (e.gap) return mode === 'arrival' ? e.gap.after : e.gap.before
  return (
    (mode === 'arrival' ? (e.pass?.received ?? e.exchange?.received) : (e.pass?.release ?? e.exchange?.sent)) ??
    e.t
  )
}
function alternative(list, id) {
  const actual = list.find((o) => o.id === id)
  const other = list.find((o) => o.id !== id)
  if (!actual || !other) return { options: list, advice: '화면 밖 수비와 패스 타이밍을 원본에서 확인하세요.' }
  const note =
    other.rank - actual.rank > 0.5
      ? other.id + ' 쪽도 비교해 보세요. ' + optionReason(other)
      : '수비가 위치를 바꾸기 전에 연결할 수 있었는지 확인하세요.'
  return { options: list, advice: note }
}

function entry(frame, who) {
  return { i: frame.t, f: frame, p: who, signal: frame.contact }
}

// Measure displacement in apparent ball diameters. Normalized x and y have
// different scales, especially in the wide camera. Do not treat the point
// under an airborne ball as its true location on the court.
function jump(a, b, limit = 142) {
  const x = a.ball,
    y = b.ball
  if (!x?.w || !y?.w || !x.h || !y.h) return false
  const horizontal = (x.u - y.u) / Math.max(x.w, y.w)
  const vertical = (x.v - y.v) / Math.max(x.h, y.h)
  return Math.hypot(horizontal, vertical) > 2 + limit * (b.t - a.t)
}
function continuity(rows) {
  let gap = null
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i]
    if (jump(a, b)) return { broken: true }
    if (b.t - a.t <= 0.54) continue
    if (gap || b.t - a.t > 0.9) return { broken: true }
    gap = { before: a.t, after: b.t }
  }
  return { gap }
}
function retainedContact(f, frames) {
  const { ball, contact } = f
  if (!ball?.w || !ball?.h || ball.q < 0.255 || !contact) return false
  const recent = frames.filter((v) => f.t - v.t <= 0.42 && v.ball)
  const anchor = recent.findLastIndex(
    (v) => v !== f && v.contact?.id === contact.id && v.contact.q >= 0.5 && v.ball.q >= 0.45
  )
  if (anchor < 0 || recent.length - anchor < 3) return false
  const path = recent.slice(anchor)
  return path.every(
    (p, i) =>
      !i ||
      (p.t - path[i - 1].t <= 0.31 && (!p.contact || p.contact.id === contact.id) && !jump(path[i - 1], p, 45))
  )
}
function supportedTouch(f, frames) {
  const { ball, contact } = f
  if (contact?.evidence === 'manual') return true
  if (!ball || !contact) return false
  if (contact.evidence === 'wrist') return true
  if (contact.evidence === 'proximity') return ball.source==='overhead' && ball.q>=.35
  if (ball.source === 'appearance') {
    // A small amber patch near a torso can persist across several frames.
    // Handling pose provides additional evidence independent of that colour.
    if (ball.q >= 0.45 || (contact.evidence === 'action' && ball.q >= 0.32)) return true
    return retainedContact(f, frames)
  }
  return ball.source !== 'motion' || ball.q >= 0.26
}

// Two kinds of evidence for one pass. The contact rule follows whom the ball
// touches. The release score sees somebody let go of it. A change of contact
// without any release is a dribble past another player. A clear release counts
// even when the ball was not seen in the hand.
export const releaseLevels = { agree: 0.25, alone: 0.55, around: 0.25, apart: 0.5, keep: 0.3, wait: 3.2 }

// Who holds the ball in each picture, or null while it flies. A ball crossing
// in front of a player is close for a moment but does not move with that player.
// The cheapest explanation of the whole stretch decides, not one picture.
function holders(frames) {
  const seen = frames.flatMap((f) => f.players.filter((p) => located(p) && p.side !== '?'))
  const ids = [...new Set(seen.map((p) => p.id))],
    loose = ids.length,
    at = (f, id) => f.players.find((p) => p.id === id)
  const across = 16 / 9
  let total = null
  const steps = frames.map((f, i) => {
    const before = frames[i - 1],
      after = frames[i + 1]
    const weight = clamp(f.t - (before?.t ?? f.t - 0.1), 0.02, 0.2) * 24
    const cost = ids.map((id) => {
      const p = at(f, id)
      if (!f.ball || !Number.isFinite(f.ball.u) || !(p?.h > 0)) return 9
      const beside = (Math.max(0, Math.abs(f.ball.u - p.u) - p.w / 2) * across) / p.h
      const level = (f.ball.v - p.v) / p.h + 1
      const reach =
        Math.hypot(beside, Math.max(0, -0.1 - level, level - 1.02)) + 0.1 * Math.abs(level - 0.45)
      const [a, b] = [before ?? f, after ?? f],
        [q, r] = [at(a, id), at(b, id)]
      let apart = 1.5
      if (b.t > a.t && a.ball && b.ball && q && r)
        apart =
          Math.hypot(
            (b.ball.u - a.ball.u - r.u + q.u) * across,
            b.ball.v - a.ball.v - r.v + q.v + (r.h - q.h) / 2
          ) /
          (b.t - a.t) /
          p.h
      return Math.min(9, reach * 6 + Math.min(apart, 8) * 0.16)
    })
    cost.push(f.ball ? 1.15 : 0.4)
    const from = []
    const next = cost.map((c, to) => {
      let best = Infinity
      for (let k = 0; k <= loose; k++) {
        const change = k === to ? 0 : k === loose || to === loose ? 1.5 : 3.4
        const sum = (total?.[k] ?? 0) + (total ? change : 0)
        if (sum < best) {
          best = sum
          from[to] = k
        }
      }
      return best + c * weight
    })
    total = next
    return from
  })
  let state = total ? total.indexOf(Math.min(...total)) : loose
  const path = []
  for (let i = steps.length - 1; i >= 0; i--) {
    path[i] = state === loose ? null : ids[state]
    state = steps[i][state]
  }
  return path
}

class Releases {
  constructor() {
    this.scores = []
    this.frames = []
    this.clear = []
    this.held = []
    this.told = []
  }
  get until() {
    return this.scores.at(-1)?.t ?? -Infinity
  }
  add(f, drive) {
    this.frames.push(f)
    while (f.t - this.frames[0].t > 4.2) this.frames.shift()
    if (!f.release || f.release.t <= this.until) return
    this.scores.push(f.release)
    while (f.t - this.scores[0].t > 3.2) this.scores.shift()
    const [a, b, c] = this.scores.slice(-3)
    if (c && b.q >= releaseLevels.alone && b.q >= a.q && b.q > c.q) this.clear.push({ ...b, drive })
  }
  // A change of contact waits for the scores of that moment while they come.
  hold(row, now) {
    if (now - this.until > 0.9) return false
    this.held.push(row)
    return true
  }
  // The moment was read and nobody let go of the ball.
  denies(t) {
    const near = this.scores.filter((s) => Math.abs(s.t - t) <= releaseLevels.around + 1e-6)
    return near.some((s) => Math.abs(s.t - t) <= 0.1) && near.every((s) => s.q < releaseLevels.agree)
  }
  tell(t) {
    this.told.push(t)
    if (this.told.length > 20) this.told.shift()
  }
  repeated(t) {
    return this.told.some((x) => Math.abs(x - t) <= releaseLevels.apart)
  }
  // Passes that became certain with this picture. A clear release also names
  // the two players. The contact rule names them only when that fails.
  resolve(now) {
    const found = []
    this.held = this.held.filter((row) => {
      const t = row.a.i,
        stopped = now - this.until > 0.9
      if (!stopped && this.until < t + releaseLevels.around + 0.15) return true
      if (this.repeated(t) || this.denies(t)) return false
      const same = this.clear.find((s) => Math.abs(s.t - t) <= releaseLevels.apart)
      if (same) same.contact ??= row
      else found.push(row)
      return false
    })
    this.clear = this.clear.filter((s) => {
      if (this.repeated(s.t)) return false
      const pair = this.pair(s, now)
      if (!pair && now - s.t <= releaseLevels.wait) return true
      if (pair) found.push(pair)
      else if (s.contact) found.push(s.contact)
      return false
    })
    for (const row of found) this.tell(row.a.i)
    return found
  }
  // Who had the ball at a clear release, and who gets it next. The second
  // player has to keep it for a moment.
  pair(s, now) {
    const frames = this.frames.filter((f) => f.t >= s.t - 0.8)
    const path = holders(frames)
    const i = frames.findLastIndex((f, k) => f.t <= s.t + releaseLevels.around && path[k])
    const k = i < 0 ? -1 : path.findIndex((x, k) => k > i && x && x !== path[i])
    if (k < 0) return null
    const left = path.findIndex((x, n) => n > k && x !== path[k])
    if ((left < 0 ? now : frames[left].t) - frames[k].t < releaseLevels.keep) return null
    const from = frames.slice(0, i + 1).findLast((f) => located(one(f, path[i])))
    const to = frames.slice(k).find((f) => located(one(f, path[k])))
    if (!from || !to) return null
    const signal = { q: s.q, evidence: 'release' }
    return {
      a: { i: s.t, f: from, p: one(from, path[i]), signal },
      b: { i: to.t, f: to, p: one(to, path[k]), signal },
      q: s.q,
      drive: s.drive,
      evidence: ['공이 손을 떠나는 동작 확인', '받은 선수까지 ' + seconds(to.t - s.t)]
    }
  }
}

export class Hoops {
  constructor(emit) {
    this.emit = emit
    this.reset()
  }
  reset() {
    this.current = null
    this.trial = null
    this.before = null
    this.penetration = null
    this.lastPass = null
    this.pair = null
    this.pickAt = -Infinity
    this.attempt = null
    this.recovery = null
    this.frames = []
    this.releases = new Releases()
  }
  step(f) {
    const t = f.t
    this.frames = this.frames.filter((a) => t - a.t <= 2.1)
    this.frames.push(f)
    this.releases.add(f, this.penetration)
    this.follow(f)
    for (const row of this.releases.resolve(t)) {
      const shot = this.attempt?.reached && Math.abs(this.attempt.t - row.a.i) < 0.7
      if (!shot && dist(row.a.p, row.b.p) >= 1.12) this.report(row, t)
    }
  }
  follow(f) {
    const t = f.t
    if (this.current && t - this.current.last.i > 1.62) {
      this.current = null
      this.lastPass = null
      this.pair = null
      this.penetration = null
    }
    this.shot(f)
    const contact = f.contact
    const p = contact && one(f, contact.id)
    if (!located(p) || p.side === '?' || contact.q < 0.4 || !supportedTouch(f, this.frames)) {
      if (this.trial && t - this.trial.last.i > 0.42) this.trial = null
      return
    }
    const seen = entry(f, p)
    const previous = this.current
    if (previous?.last.p.id === p.id && previous.last.p.side === p.side && t - previous.last.i <= 0.42) {
      previous.last = seen
      previous.count++
      this.trial = null
      this.attack(f, p)
      this.shotStart(f, p)
      f.control = p.id
      return
    }
    if (
      this.trial?.first.p.id !== p.id ||
      this.trial.first.p.side !== p.side ||
      (t - this.trial.last.i > 0.28 && (this.trial.count < 2 || !retainedContact(f, this.frames)))
    ) {
      this.trial = { first: seen, last: seen, count: 1 }
    } else {
      this.trial.last = seen
      this.trial.count++
    }
    const next = this.trial
    const manual = contact.evidence === 'manual'
    const contested = previous && previous.last.p.side !== p.side
    if(contact.evidence==='proximity' && (next.count<3 || t-next.first.i<.127))return
    if (!manual && (next.count < 2 || t - next.first.i < 0.082 || (contested && t - next.first.i < 0.18))) return
    this.current = next
    this.trial = null
    this.pair = null
    let linked = false
    if (previous && previous.last.p.id !== p.id) linked = this.transfer(previous, next, t)
    if (!linked) this.lastPass = null
    this.penetration = null
    this.attack(f, p)
    this.shotStart(f, p)
    f.control = p.id
  }
  transfer(prev, next, known) {
    const a = prev.last,
      b = next.first
    const dt = b.i - a.i
    const from = a.p,
      to = b.p
    const span = dist(from, to)
    if (dt < 0.04 || dt > 1.38 || span < 1.12 || span > 3.35 + dt * 31) return false
    const interval = this.frames.filter((f) => f.t > a.i && f.t < b.i)
    const ball = interval.filter((f) => f.ball)
    const explicit = a.signal.evidence === 'manual' || b.signal.evidence === 'manual'
    const confirmed = a.signal.evidence === 'manual' && b.signal.evidence === 'manual'
    const { gap, broken } = confirmed ? {} : continuity([a.f, ...ball, b.f])
    if (broken) return false
    // At a short handoff it is easy to exchange two same-colour track
    // numbers. A single dribble through overlapping feet is not a pass.
    if (!explicit && from.side===to.side && span<3.1 && dt<=.72 &&
        [a,b].some(r=>['hoop','yolox','overhead'].includes(r.f.ball?.source))) {
      for (const {f} of [a,b]){
        const x=one(f,from.id),y=one(f,to.id)
        if (located(x) && located(y) && dist(x,y)<.86) return false
      }
    }
    if (
      !confirmed &&
      from.side === to.side &&
      !this.frames.some((f) => {
        const sender = one(f, from.id),
          receiver = one(f, to.id)
        return (
          located(sender) &&
          located(receiver) &&
          sender.side === from.side &&
          receiver.side === to.side &&
          dist(sender, receiver) > 0.8
        )
      })
    )
      return false
    if (
      !confirmed &&
      ((dt > 0.48 && !ball.length) ||
        (dt > 0.86 && ball.length < 2) ||
        new Set(interval.map((f) => f.contact?.id).filter((k) => k && k !== from.id && k !== to.id)).size >= 2 ||
        interval.some((f) => f.contact?.q > 0.72 && ![from.id, to.id].includes(f.contact.id)))
    )
      return false
    // A ball last seen approaching the rim is insufficient evidence for a pass.
    if (this.attempt && this.attempt.id === from.id && this.attempt.t >= a.i - 0.28 && this.attempt.reached)
      return false
    const same = from.side === to.side
    const side = from.side
    const q = signal([a.signal, b.signal, from, to, next.last.signal])
    if (gap) {
      if (
        !this.releases.denies(a.i) &&
        same &&
        ball.length >= 2 &&
        prev.count >= 2 &&
        next.count >= 2 &&
        a.signal.q >= 0.5 &&
        b.signal.q >= 0.5 &&
        a.f.ball &&
        b.f.ball &&
        one(a.f, to.id)?.side === side &&
        one(b.f, from.id)?.side === side
      ) {
        this.emit({
          kind: 'gap',
          gap,
          id: from.id,
          to: to.id,
          side,
          t: a.i,
          received: b.i,
          known,
          evidence: [
            from.id + ' → ' + to.id,
            '공 관측 공백 ' + seconds(gap.after - gap.before),
            '앞뒤 제어 ' + prev.count + '회 · ' + next.count + '회 · 구간 내 공 ' + ball.length + '회'
          ],
          advice:
            '가림 전후를 재생해 같은 팀의 두 선수가 실제로 공을 주고받았는지 확인하세요. 승인해도 패스 출발과 수신 시각은 추정하지 않습니다.'
        })
      }
      return false
    }
    const row = {
      a,
      b,
      q,
      drive: this.penetration,
      manual: explicit,
      evidence: [
        '연결 ' + meter(span) + ' · ' + seconds(dt),
        '앞뒤 제어 ' + prev.count + '회 · ' + next.count + '회 · 사이의 공 ' + ball.length + '회'
      ]
    }
    if (!explicit && this.releases.hold(row, known)) return true
    this.releases.tell(a.i)
    return this.report(row, known)
  }
  // One pass or one change of possession, with the plays it completes.
  report({ a, b, q, drive, evidence, manual = false }, known) {
    const from = a.p,
      to = b.p,
      side = from.side,
      same = side === to.side,
      sign = endSign(side, a.f.attack)
    const base = {
      kind: same ? 'pass' : 'change',
      id: from.id,
      side,
      to: to.id,
      t: a.i,
      known,
      received: b.i,
      path: [spot(from), spot(to)],
      q,
      manual,
      span: dist(from, to),
      evidence: [from.id + ' → ' + to.id, ...evidence],
      advice: '공 소유가 바뀐 경위가 수비 개입인지, 슛 이후 상황인지 영상을 확인하세요.'
    }
    if (!same) {
      if (this.emit(base)) this.recovery = { t: b.i, p: to, scene: b.f.scene }
      return false
    }
    const options = basketOptions(a.f.players, from.id, a.f.attack)
    Object.assign(base, alternative(options, to.id))
    const selected = options.find((o) => o.id === to.id)
    base.pass = passDetail(a, b, selected)
    if (selected) base.evidence.push(optionReason(selected))
    if (!this.emit(base)) return false
    const extra = (kind, evidence, advice, patch = {}) => this.emit({ ...base, kind, evidence, advice, ...patch })
    if (sign && drive?.id === from.id && a.i - drive.known <= 1.9 && outside(to, sign)) {
      extra(
        'kickout',
        [
          '페인트존 진입 후 ' + seconds(b.i - drive.known) + ' 만에 외곽 수신',
          '수신자와 골대 ' + meter(dist(to, basket(sign))),
          ...(selected ? [optionReason(selected)] : [])
        ],
        '드라이브를 막으러 들어온 수비의 바깥쪽이 열렸는지 확인하세요.',
        { t: drive.t, path: [drive.path[0], spot(from), spot(to)] }
      )
    }
    const last = this.lastPass
    if (last && last.to === from.id && last.side === side && a.i - last.received < 2.1) {
      const moved = dist(last.path[0], to)
      const gain = sign ? dist(last.path[0], basket(sign)) - dist(to, basket(sign)) : 0
      if (last.id === to.id && moved > 2 && gain > 1.65) {
        extra(
          'givego',
          [last.id + ' 패스 후 ' + meter(moved) + ' 이동', '골대 쪽으로 ' + meter(gain) + ' 접근 뒤 재수신'],
          '첫 패스 직후 수비가 공을 보는 순간에 움직였는지 확인하세요.',
          { t: last.t, id: last.id, to: from.id, path: [last.path[0], spot(from), spot(to)] }
        )
      } else if (last.id !== to.id && a.i - last.received < 0.85 && !(Math.abs(from.y - to.y) > 8.6)) {
        extra(
          'extra',
          [
            '첫 수신 후 ' + seconds(a.i - last.received) + ' 만에 한 번 더 연결',
            last.id + ' → ' + from.id + ' → ' + to.id
          ],
          '첫 수신자가 수비를 끌어낸 뒤 더 여유 있는 위치로 연결했는지 살펴보세요.',
          { t: last.t, path: [last.path[0], spot(from), spot(to)] }
        )
      }
    }
    if (Math.abs(from.y - to.y) >= 8.6) {
      extra(
        'reversal',
        ['세로 폭 ' + meter(Math.abs(from.y - to.y)) + ' 전환', from.id + ' → ' + to.id],
        '반대편 수비가 따라오는 시간과 코너 공간을 비교하세요.'
      )
    }
    this.lastPass = base
    return true
  }
  attack(f, p) {
    const sign = endSign(p.side, f.attack)
    if (!sign) return
    const root = this.current.first
    const gain = dist(root.p, basket(sign)) - dist(p, basket(sign))
    const dt = f.t - root.i
    if (!this.penetration && !paint(root.p, sign) && paint(p, sign) && gain > 1.94 && dt > 0.25 && dt < 4.1) {
      const action = {
        kind: 'drive',
        id: p.id,
        side: p.side,
        t: root.i,
        known: f.t,
        q: signal([root.signal, f.contact]),
        evidence: ['페인트존 밖에서 안으로 진입', '골대 접근 ' + meter(gain) + ' · ' + seconds(dt)],
        advice: '안으로 모이는 도움 수비와 코너 동료의 간격을 비교하세요.',
        path: [spot(root.p), spot(p)]
      }
      if (this.emit(action)) this.penetration = action
    }
    const r = this.recovery
    if (r && r.p.side === p.side && f.t - r.t <= 5 && sign * (p.x - r.p.x) > 8.5 && sign * (p.x - 14) > 0) {
      this.emit({
        kind: 'break',
        id: r.p.id,
        side: p.side,
        to: p.id,
        t: r.t,
        known: f.t,
        q: f.contact.q,
        evidence: ['소유 변화 이후 ' + seconds(f.t - r.t), '전진 ' + meter(sign * (p.x - r.p.x))],
        advice: '볼 운반자보다 앞선 동료와 복귀 수비의 수를 비교하세요.',
        path: [spot(r.p), spot(p)]
      })
      this.recovery = null
    }
    this.screen(f, p, sign)
  }

  screen(f, p, sign) {
    const t = f.t
    const players = team(f.players, p.side),
      rivals = team(f.players, other(p.side))
    if (this.pair) {
      const pair = this.pair
      const b = one(f, pair.partner.id),
        d = one(f, pair.guard.id)
      if (!located(b) || !located(d) || pair.who.id !== p.id || t - pair.at > 2.7) {
        this.pair = null
        return
      }
      if (!pair.passed) {
        const approach = dist(p, b)
        pair.near = Math.min(pair.near, approach)
        const opened = dist(p, d) - pair.pressure
        if (dist(pair.partner, b) > 1.12 || t - pair.at > 1.44) {
          this.pair = null
          return
        }
        if (pair.near < 1.4 && dist(pair.who, p) > 1.45 && opened > 0.54 && t - pair.at > 0.25) {
          const evidence = ['동료와 최근접 ' + meter(pair.near), '원래 수비와 간격 ' + meter(opened) + ' 증가']
          const base = {
            kind: 'screen',
            t: pair.at,
            known: t,
            id: p.id,
            to: b.id,
            side: p.side,
            evidence,
            advice: '동료가 멈춰 선 시점과 볼 운반자가 빠져나간 쪽을 확인하세요.',
            path: [spot(pair.who), spot(pair.partner), spot(p)],
            q: signal([p, b, d, f.contact])
          }
          if (!this.emit(base)) {
            this.pair = null
            this.pickAt = t
            return
          }
          pair.passed = t
          pair.base = base
          this.pickAt = t
        }
      } else {
        const gain = dist(pair.partner, basket(sign)) - dist(b, basket(sign))
        const replacement = nearest(p, rivals)
        const counter = nearest(b, rivals)
        if (
          replacement &&
          counter &&
          replacement.id !== d.id &&
          counter.id === d.id &&
          replacement.distance <= 2.4 &&
          counter.distance <= 2.4
        ) {
          if (replacement.id !== pair.switchId) {
            pair.switchId = replacement.id
            pair.switchAt = t
          }
          if (t - pair.switchAt >= 0.26 && !pair.switched) {
            this.emit({
              ...pair.base,
              kind: 'switch',
              known: t,
              evidence: [
                d.id + ' 수비 대상 ' + p.id + ' → ' + b.id,
                replacement.id + '이 ' + p.id + '와 ' + meter(replacement.distance) + ' 거리'
              ],
              advice: '스크린 이후 수비가 실제로 대상을 바꿨는지, 다시 원래 매치업으로 돌아가는지 확인하세요.'
            })
            pair.switched = true
          }
        } else pair.switchId = null
        if (!pair.finish && Math.abs(gain) > 1.66 && t - pair.passed > 0.17) {
          const inward = gain > 0
          this.emit({
            ...pair.base,
            kind: inward ? 'roll' : 'pop',
            known: t,
            evidence: [
              '스크린 이후 ' + seconds(t - pair.passed),
              b.id + '의 골대 방향 변화 ' + (inward ? '접근 ' : '이탈 ') + meter(Math.abs(gain))
            ],
            advice: inward
              ? '스크리너의 골밑 진입과 약한 쪽 도움 수비의 위치를 비교하세요.'
              : '스크리너가 바깥으로 빠질 때 패스 각도가 열렸는지 살펴보세요.',
            path: [spot(pair.who), spot(pair.partner), spot(b)]
          })
          pair.finish = true
        }
      }
      return
    }
    if (t - this.pickAt < 1.45 || !rivals.length) return
    const guard = nearest(p, rivals)
    if (guard.distance > 1.75) return
    const past = this.frames.find((q) => t - q.t >= 0.26 && t - q.t <= 0.44)
    if (!past) return
    for (const partner of players) {
      if (partner.id === p.id || dist(partner, p) > 2.05 || dist(partner, p) < 0.5 || dist(partner, guard) > 1.45)
        continue
      const earlier = one(past, partner.id)
      if (!located(earlier) || dist(earlier, partner) > 0.52) continue
      this.pair = { at: t, who: p, partner, guard, pressure: guard.distance, near: dist(p, partner), passed: null }
      return
    }
  }
  shotStart(f, p) {
    if (!['shot', 'layup'].includes(p.action) || (this.attempt && f.t - this.attempt.t < 1.55)) return
    this.attempt = { t: f.t, who: p, id: p.id, side: p.side, count: 0, best: Infinity, reached: false }
  }
  shot(f) {
    const a = this.attempt
    if (!a || a.reached || f.t - a.t > 1.56 || !f.ball || !f.rims?.length || !Number.isFinite(f.ball.u)) return
    const range = Math.min(...f.rims.map((r) => Math.hypot(f.ball.u - r.u, f.ball.v - r.v) / Math.max(0.005, r.w)))
    if (range < a.best - 0.12) {
      a.best = range
      a.count++
    }
    if (a.count >= 3 && range <= 1.15 && f.t - a.t > 0.22) {
      a.reached = true
      this.releases.tell(a.t)
      const sign = endSign(a.side, f.attack)
      this.emit({
        kind: 'shot',
        id: a.id,
        side: a.side,
        t: a.t,
        known: f.t,
        q: signal([a.who, f.ball]),
        evidence: [
          a.who.action === 'layup' ? '레이업 동작 후보' : '슈팅 동작 후보',
          '공이 림에 접근한 표본 ' + a.count + '개 · 림 폭 대비 ' + range.toFixed(2) + '배'
        ],
        advice: '슈팅 동작과 림 접근까지 관측했습니다. 성공 여부와 점수는 원본에서 확인하세요.',
        path: sign ? [spot(a.who), basket(sign)] : [spot(a.who)]
      })
    }
  }
}

export function basketContext(frame, side) {
  const shape = hoopShape(frame.players, side, frame.attack)
  const owner = one(frame, frame.control)
  const sign = endSign(side, frame.attack)
  const pressure = located(owner) ? clearance(owner, team(frame.players, other(owner.side))) : null
  const options = owner?.side === side ? basketOptions(frame.players, owner.id, frame.attack) : []
  let label = '제어 확인 중',
    why = '공과 손이 함께 보이는 장면이 필요합니다.'
  if (owner?.side === side && sign) {
    label = paint(owner, sign) ? '페인트존 공격' : (owner.x - 14) * sign < 0 ? '백코트 전개' : '하프코트 공격'
    why =
      shape.minSpace != null
        ? '동료 최소 간격 ' + meter(shape.minSpace) + ' · 공격 폭 ' + meter(shape.width)
        : '동료 3명 이상이 보이면 공격 폭을 계산합니다.'
  } else if (owner?.side === other(side)) {
    label = pressure == null ? '수비 전환' : pressure < 1.45 ? '볼 압박' : '수비 간격 확인'
    why = pressure == null ? '수비 위치가 필요합니다.' : '볼 운반자와 가장 가까운 수비 ' + meter(pressure)
  } else if (owner && !sign) {
    label = '공격 방향 미설정'
    why = 'A팀의 공격 방향을 지정하면 골대 기준 전술을 판별합니다.'
  }
  return { label, why, shape, owner, pressure, options }
}
