import { clamp, dist, located, meter, movement, one, seconds, signal, spot, team } from './court-math.mjs'
import { courtShapes, isTennisDetection } from './court-schema.mjs'

const [length, width] = courtShapes.tennis.size
const net = length / 2,
  center = width / 2
const toNet = (p) => Math.abs(p.x - net)
const left = (p) => p.x < net
const deep = (p) => Math.min(Math.abs(p.x), Math.abs(length - p.x))

export function tennisShape(players, side, match = 'singles') {
  const pair = team(players, side)
  const shape = {
    players: pair.length,
    label: '위치 확인 중',
    distance: null,
    baseline: null,
    spread: null,
    center: null
  }
  if (!pair.length) return shape
  if (match === 'doubles') {
    if (pair.length !== 2) return { ...shape, label: '파트너 확인 중' }
    const up = pair.filter((p) => toNet(p) <= 5.5).length
    return {
      ...shape,
      label: ['두 명 후위', '전위·후위', '두 명 네트'][up],
      distance: (toNet(pair[0]) + toNet(pair[1])) / 2,
      spread: Math.abs(pair[0].y - pair[1].y),
      up
    }
  }
  const p = pair[0],
    distance = toNet(p)
  return {
    ...shape,
    label: distance < 4.5 ? '네트 근처' : distance < 8.4 ? '전진 구간' : '베이스라인 부근',
    distance,
    baseline: deep(p),
    center: Math.abs(p.y - center)
  }
}

// Bisect the two plausible angles to the baseline corners at the player's depth.
// This is an optional recovery reference, not a perfect location for every shot.
export function recoveryTarget(opponent, player, doubles = false) {
  const x = left(player) ? 0 : length,
    y = doubles ? 0 : 1.37
  const dx = x - opponent.x
  if (Math.abs(dx) < 0.5) return { x: player.x, y: center }
  const a = Math.atan((y - opponent.y) / dx),
    b = Math.atan((width - y - opponent.y) / dx)
  return { x: player.x, y: clamp(opponent.y + (player.x - opponent.x) * Math.tan((a + b) / 2), y, width - y) }
}

// Five or six observations per second never fit the high-rate turn window.
// Require all five consecutive samples and support on both sides of contact.
// A gap in an ordinary stream is not a licence to make this inference.
function sparseTurn(rows, fps) {
  if (rows.length < 5) return
  const span = rows.slice(-5)
  const [a, b, at, d, e] = span
  const id = at.contact?.id
  const p = one(at, id)
  if (at.stroke || !(at.contact?.q >= .4) || !located(p) || p.side === '?' ||
      !(p.h > 0 && p.w > 0) || !at.ball?.w) return
  const height = (p.v - at.ball.v) / p.h
  if (!(height >= .09 && height <= 1.38) ||
      !(Math.abs(at.ball.u - p.u) <= Math.max(2.65 * p.w, .53 * p.h))) return
  let hits = 0
  for (const [i, row] of span.entries()) {
    const actor = one(row, id), ball = row.ball
    if (!located(actor) || actor.side !== p.side || left(p) !== left(actor) ||
        !(actor.h >= p.h * .72 && actor.h <= p.h * 1.4) ||
        !located(ball) || !(ball.w > 0 && ball.q >= .1)) return
    if (isTennisDetection(ball)) hits++
    if (i === 0) continue
    const prev = span[i - 1], dt = row.t - prev.t
    if (dt * fps < .8 || dt * fps > 1.2 || dt > .23 ||
        dist(prev.ball, ball) > 1.35 + 66 * dt ||
        dist(one(prev,id),actor) > .6 + dt * 10.5) return
  }
  const model = f => isTennisDetection(f.ball)
  if (hits < 3 || !(model(a) || model(b)) || !(model(d) || model(e))) return
  const sign = left(p) ? 1 : -1
  const advance = f => sign * (f.ball.x - at.ball.x)
  const separation = f => Math.hypot(f.ball.u - at.ball.u, f.ball.v - at.ball.v)
  for (const [near, far] of [[b, a], [d, e]]) {
    if (!(advance(near) >= .45 && advance(far) >= 3 && advance(far) - advance(near) >= .5 &&
          separation(far) >= Math.max(.1 * p.h, 2 * at.ball.w))) return
  }
  return at
}

// Measured directions stay in court coordinates as a camera rotates. A
// left/right reversal is informative from the sideline. Behind a baseline
// the same turn can be ordinary lateral movement, so abstain there.
function bearingTurn(recent){
  const end=recent.at(-1)
  if(!end.ball?.ray || end.ball.q<.1)return null
  const hits=recent.filter(f=>f.ball?.ray && f.ball.q>=.1)
  for(let i=hits.length-3;i>=2;i--){
    const at=hits[i],ray=at.ball.ray
    if(end.t-at.t>.28)break
    if(at.stroke || !(at.contact?.q>=.4) || end.t-at.t<.064)continue
    const p=one(at,at.contact.id)
    if(!located(p) || p.side==='?' || !p.h || !p.w || !at.ball.w || toNet(p)<.12)continue
    const relative=(p.v-at.ball.v)/p.h
    if(!(relative>=.09 && relative<=1.35 && Math.abs(p.u-at.ball.u)<=Math.max(.5*p.h,2.1*p.w)))continue
    const [x,y]=ray, range=Math.hypot(p.x-x,p.y-y)
    if((y>-1 && y<width+1) || Math.abs(y-p.y)<.27*range || range<2)continue
    const bearing=(u,v)=>Math.atan2(ray[3]*v-ray[4]*u,ray[3]*u+ray[4]*v)
    if(Math.abs(bearing(p.x-x,p.y-y))*range>2)continue
    const sign=(left(p)?1:-1)*Math.sign(y-center)
    function leg(step){
      let prev=at, last=0, count=0, direct=false
      for(let j=i+step;j>=0 && j<hits.length;j+=step){
        const row=hits[j],a=row.ball.ray
        const dt=Math.abs(row.t-prev.t)
        // A fast stroke can be blurred for four intermediate 30 fps frames.
        // Keep both legs mandatory. Allow for 0.1 ms source timestamp rounding.
        if(Math.abs(at.t-row.t)>.3001 || dt>.169 ||
           Math.hypot(a[0]-x,a[1]-y,a[2]-ray[2])>.15)break
        const away=sign*bearing(a[3],a[4])
        if(away<last-.012 || away>last+.026+dt*4.2)break
        if(isTennisDetection(row.ball))direct=true
        if(away>last+.003)count++
        if(count>=2 && direct && away*range>1.18 && away>.035)return true
        last=away
        prev=row
      }
      return false
    }
    if(leg(-1) && leg(1))return at
  }
  return null
}

function cameraTurn(recent) {
  if(recent.some(f=>f.ball?.ray))return bearingTurn(recent)
  const end = recent.at(-1)
  if (!located(end.ball) || end.ball.q < 0.1) return null
  const samples = recent.filter((f) => located(f.ball) && f.ball.q >= 0.1)
  // The position of an airborne ball projected onto the floor can be metres
  // behind a baseline. Use the projection to test a turn and verify reach in pixels.
  for (let i = samples.length - 3; i >= 2; i--) {
    const c = samples[i]
    if (end.t - c.t > 0.34) break
    if (!c.contact || c.stroke || c.contact.q < 0.4 || !c.ball.w || end.t - c.t < 0.066) continue
    const p = one(c, c.contact.id)
    if (!located(p) || p.side === '?' || !p.h || !p.w || toNet(p) < 0.08) continue
    const lateral = Math.abs(c.ball.u - p.u)
    const height = (p.v - c.ball.v) / p.h
    if (lateral > Math.max(2.65 * p.w, 0.53 * p.h) || height < 0.09 || height > 1.38) continue
    const dir = left(p) ? 1 : -1
    const z = (f) => dir * (f.ball.x - c.ball.x)
    const prev = samples.slice(0, i).filter((f) => c.t - f.t <= 0.37)
    const next = samples.slice(i + 1)
    if (prev.length < 2 || next.length < 2) continue
    if (z(end) < 1.08 || z(next.at(-2)) < -0.05 || z(next.at(-2)) > z(end) + 0.14) continue
    if (z(next[0]) < -0.2 || z(samples[i - 1]) < -0.25 || Math.max(...prev.map(z)) < 0.86) continue
    const around = [...prev.slice(-3), c, ...next]
    if (
      around.some(
        (r, j) =>
          j > 0 &&
          (r.t - around[j - 1].t > 0.145 || dist(r.ball, around[j - 1].ball) > 1.35 + (r.t - around[j - 1].t) * 66)
      )
    )
      continue
    if (around.every((f) => f.ball.source === 'motion')) continue
    if (around.slice(-3).every((a) => a.ball.source === 'motion' && a.ball.q < 0.27)) continue
    if (next.length > 2 && z(next[0]) > 0.3 && z(next[1]) < z(next[0]) - 0.3) continue
    return c
  }
  return null
}

function fromReversal(recent) {
  if (recent.length !== 5) return null
  const [a, b, c, d, e] = recent
  if (!c.contact || c.stroke || c.contact.q < 0.4) return null
  const player = one(c, c.contact.id)
  if (!located(player) || player.side === '?' || recent.some((f) => !located(f.ball))) return null
  const sign = left(player) ? 1 : -1
  const [u, v, w, x, y] = recent.map((f) => f.ball.x * sign)
  if (
    Math.abs(c.ball.x - player.x) > 4.35 ||
    u - w < 0.64 ||
    y - w < 0.8 ||
    v - w < 0.14 ||
    x - w < 0.14 ||
    u - v < -0.17 ||
    y - x < -0.17
  )
    return null
  for (let j = 1; j < recent.length; j++) {
    const r = recent[j - 1],
      s = recent[j],
      dt = s.t - r.t
    if (dt > 0.24 || dist(r.ball, s.ball) > 1 + 54 * dt) return null
  }
  if (c.t - a.t > 0.42 || e.t - c.t > 0.42) return null
  if (recent.every((f) => f.ball.source === 'motion') && recent.filter((f) => f.ball.q >= 0.26).length < 3)
    return null
  return c
}

// Two kinds of evidence for one stroke. The ball rule sees the ball turn round
// beside a player. The swing score sees the player strike, ball or no ball. A
// turn without any swing is a bounce or a stray detection. A clear swing
// counts even while the ball is hidden. When the score reacts to nothing, not
// even to bounces, the picture is too hard to read and the ball rule decides.
// The same holds for a moment that fell into a gap between the scores.
export const swingLevels = { agree: 0.2, alone: 0.55, awake: 0.05, around: 0.2, apart: 0.4 }

class Swings {
  constructor() {
    this.scores = []
    this.turns = []
  }
  // Moments that became certain with this picture, oldest first.
  step(f, turn, last) {
    const after = (t, gap) => last == null || t - last > gap
    if (turn && after(turn.t, 0.31) && !this.turns.some((x) => Math.abs(x.t - turn.t) <= 0.31))
      this.turns.push(turn)
    const found = [],
      fresh = f.swing && !(f.swing.t <= this.scores.at(-1)?.t)
    if (fresh) this.scores.push(f.swing)
    while (f.t - this.scores[0]?.t > 2) this.scores.shift()
    const until = this.scores.at(-1)?.t
    this.turns = this.turns.filter((at) => {
      const p = one(at, at.contact?.id)
      const end = located(p) && left(p) ? 'left' : 'right'
      const near = this.scores.filter((s) => Math.abs(s.t - at.t) <= swingLevels.around + 1e-6)
      // The scores can stop when the court is lost. The ball rule then
      // decides alone, as it does for every other view.
      const alone = f.t - at.t > 0.8
      const read =
        near.some((s) => Math.abs(s.t - at.t) <= 0.1) &&
        this.scores.some(
          (s) => Math.abs(s.t - at.t) <= 0.5 && Math.max(s.left, s.right, s.bounce) >= swingLevels.awake
        )
      const agreed = near.some((s) => s[end] >= swingLevels.agree)
      const over = until - at.t >= swingLevels.around - 1e-6
      const kept = agreed || alone || (over && !read)
      if (kept) found.push({ t: at.t, at })
      return !kept && !over
    })
    const [a, b, c] = this.scores.slice(-3)
    if (fresh && c)
      for (const end of ['left', 'right'])
        if (b[end] >= swingLevels.alone && b[end] >= a[end] && b[end] > c[end] && after(b.t, swingLevels.apart) &&
            !found.some((x) => Math.abs(x.t - b.t) < swingLevels.apart))
          found.push({ t: b.t, peak: { t: b.t, end, q: b[end] } })
    return found.sort((x, y) => x.t - y.t)
  }
}

// Tracking says who stood on the end that struck the ball. A player hidden at
// that instant is taken from a neighbouring picture. Two candidates on one end
// are separated by the ball or left alone.
function striker(recent, { t, end, q }, doubles) {
  const near = recent.filter((f) => Math.abs(f.t - t) <= 0.21)
  near.sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))
  const at = near[0]
  if (!at || near.some((f) => f.stroke || (f.untouched && Math.abs(f.t - t) <= 0.1))) return null
  for (const row of near) {
    const group = row.players.filter((p) => located(p) && p.side !== '?' && left(p) === (end === 'left'))
    if (!group.length) continue
    const reach = (p) =>
      row.ball ? Math.hypot(((row.ball.u - p.u) * 16) / 9, row.ball.v - p.v + p.h / 2) / p.h : Infinity
    const close = group.filter((p) => reach(p) < 1.2)
    if (doubles && group.length > 1 && !close.length) continue
    const player = (close.length ? close : group).reduce((a, b) =>
      (close.length ? reach(b) < reach(a) : b.q > a.q) ? b : a
    )
    return { ...at, players: row.players, contact: { id: player.id, q, evidence: 'swing' } }
  }
  return null
}

export const phasesTennis = { serve: '서브', return: '리턴', plusOne: '서버의 다음 타구', rally: '랠리' }

function follow(rows, player) {
  let first, last, at
  for (const row of rows) {
    const here = one(row, player.id)
    if (!located(here) || here.side !== player.side || left(here) !== left(player)) continue
    if (last && (row.t - at > 0.36 || movement(last, here, row.t - at) == null)) return null
    if (!first && row !== rows[0]) return null
    first ??= here
    last = here
    at = row.t
  }
  if (!last || at !== rows.at(-1).t) return null
  return { first, last }
}

function compareExchange(rows, previous, recipient, chain, doubles, kind) {
  const at = rows[0],
    end = rows.at(-1)
  const hitter = previous.player
  let count = 0,
    last = at.t,
    gap = 0
  for (const row of rows) {
    if (!located(row.ball) || row.ball.q < 0.1) continue
    gap = Math.max(gap, row.t - last)
    last = row.t
    count++
  }
  gap = Math.max(gap, end.t - last)
  const coverage = count / rows.length
  const observed = coverage >= 0.5 && gap <= 0.35 && count >= 3
  const bothMarked = !!(at.stroke && end.stroke)
  const usable = observed || bothMarked
  const receive = follow(rows, recipient)
  const recover = follow(rows, hitter)
  const target = recover && !doubles && usable ? recoveryTarget(recipient, recover.last) : null
  const firstServe = chain[0].at.serve
  const phase = !firstServe
    ? 'rally'
    : chain.length === 2
      ? 'serve'
      : chain.length === 3
        ? 'return'
        : chain.length === 4 && chain[0].player.id === hitter.id
          ? 'plusOne'
          : 'rally'
  const incoming = previous.incoming
  const prior = usable && incoming?.usable && incoming.phase !== 'serve' ? incoming.kind : null
  return {
    phase,
    kind,
    from: hitter.id,
    to: recipient.id,
    side: hitter.side,
    scene: at.scene,
    sent: at.t,
    received: end.t,
    seconds: end.t - at.t,
    coverage,
    gap,
    observed,
    bothMarked,
    usable,
    previous: prior,
    changed: prior && prior !== 'middle' && kind !== 'middle' ? prior !== kind : null,
    receiverStart: usable && receive ? spot(receive.first) : null,
    receiverMove: usable && receive ? Math.abs(receive.first.y - receive.last.y) : null,
    miss: target ? Math.abs(recover.last.y - target.y) : null,
    initialMiss: target ? Math.abs(recover.first.y - target.y) : null,
    target,
    actual: target ? spot(recover.last) : null
  }
}

// The fallback category includes both central strokes and shots close to
// a classification boundary. Describe the observed endpoints separately.
export function contactPosition([a,b]){
  const first=Math.abs(a.y-center), last=Math.abs(b.y-center)
  const fact='코트 중앙선과 좌우 거리 · 처음 '+meter(first)+' → 다음 '+meter(last)
  if(first<=1.2 && last<=1.2)
    return {title:'중앙 부근',line:'두 타점 모두 중앙 부근이에요.',fact}
  if(last<=1.2)
    return {title:'중앙 쪽 수신',line:'이번 공은 중앙 가까이에서 받았어요.',fact}
  if(first<=1.2 && last>=2)
    return {title:'중앙에서 바깥으로',line:'중앙에서 쳤고 상대는 바깥쪽에서 받았어요.',fact}
  if(first<=1.2)
    return {title:'중앙 부근 출발',line:'중앙 부근에서 쳤고, 다음 타점은 중앙선에서 '+meter(last)+' 옆이에요.',fact}
  return {title:'두 타점 위치',line:'두 타점은 좌우로 '+meter(Math.abs(a.y-b.y))+' 차이가 나요.',fact}
}

function direction(a, b) {
  if (Math.abs(b.y - a.y) > 2.5 && (a.y - center) * (b.y - center) < -0.65) return 'cross'
  if (Math.abs(b.y - a.y) <= 2.2 && Math.abs(a.y - center) > 1.2 && Math.abs(b.y - center) > 0.9) return 'line'
  return 'middle'
}

export function tennisContext(frame, side, match) {
  const shape = tennisShape(frame.players, side, match)
  const group = team(frame.players, side)
  const foe = frame.players.find((p) => p.side !== '?' && p.side !== side && located(p))
  const self = group[0]
  const recovery = foe && self && match !== 'doubles' ? recoveryTarget(foe, self) : null
  const why =
    shape.players === 0
      ? '기준점과 선수 위치가 필요합니다.'
      : match === 'doubles'
        ? shape.spread != null
          ? '두 선수 좌우 간격 ' + meter(shape.spread)
          : '두 선수 위치가 필요합니다.'
        : '네트까지 ' + meter(shape.distance) + ' · 중앙에서 ' + meter(shape.center)
  return { label: shape.label, shape, why, recovery, owner: self, options: [] }
}

export class Tennis {
  constructor(emit, match, fps) {
    this.fps = fps
    this.emit = emit
    this.doubles = match === 'doubles'
    this.reset()
  }
  reset() {
    this.recent = []
    this.flight = []
    this.last = null
    this.chain = []
    this.advanced = new Set()
    this.swings = null
  }
  step(f) {
    this.recent.push(f)
    this.flight.push(f)
    while (f.t - this.flight[0].t > 3.2) this.flight.shift()
    while (this.recent.length > 5 && f.t - this.recent[0].t > 0.77) this.recent.shift()
    const camera = this.recent.some((a) => a.ball?.w)
    if (f.swing !== undefined) this.swings ??= new Swings()
    const sparse = !f.stroke && !this.swings && camera && this.fps >= 5 && this.fps <= 6
    const at = sparse ? sparseTurn(this.recent, this.fps) :
      f.stroke ? f : camera ? cameraTurn(this.recent) : fromReversal(this.recent.slice(-5))
    if (this.swings && !f.stroke) {
      for (const { at: turn, peak } of this.swings.step(f, at, this.last?.at.t)) {
        const hit = turn ?? striker(this.recent, peak, this.doubles)
        if (hit) this.strike(hit, f)
      }
    } else if (at) {
      if (!this.last || at.t - this.last.at.t > 0.31 || at.serve) this.strike(at, f, sparse)
    }
    if (!this.last) return
    if (f.t - this.last.at.t > 2.75) {
      this.last = null
      this.chain = []
      return
    }
    if (f.landing && !this.last.landing && f.t >= this.last.at.t) {
      const p = this.last.player
      const a = f.landing
      const depth = left(p) ? length - a.x : a.x
      this.last.landing = a
      this.emit({
        kind: 'landing',
        t: this.last.at.t,
        known: f.t,
        id: p.id,
        side: p.side,
        q: 1,
        manual: true,
        depth,
        path: [spot(p), spot(a)],
        evidence: ['사용자가 기록한 착지', '상대 베이스라인 기준 ' + meter(depth)],
        advice: '라켓과 공의 접촉 시점, 착지점, 상대의 이동을 함께 검토하세요.'
      })
    }
    const start = this.last.player,
      target = one(f, start.id),
      elapsed = f.t - this.last.at.t
    if (
      located(target) &&
      !this.advanced.has(this.last.key) &&
      toNet(start) >= 7.35 &&
      toNet(start) - toNet(target) > 3.1 &&
      toNet(target) < 5.55 &&
      elapsed > 0.32 &&
      elapsed < 2.25 &&
      follow(
        this.flight.filter((r) => r.t >= this.last.at.t),
        start
      )
    ) {
      this.emit({
        kind: 'approach',
        t: this.last.at.t,
        known: f.t,
        id: start.id,
        side: start.side,
        q: signal([start, target]),
        path: [spot(start), spot(target)],
        evidence: [
          '전진 ' + meter(toNet(start) - toNet(target)) + ' · ' + seconds(elapsed),
          '네트까지 ' + meter(toNet(target))
        ],
        advice: '상대가 치는 순간에 멈춰 방향을 바꿀 준비가 됐는지 보세요.'
      })
      this.advanced.add(this.last.key)
    }
  }
  strike(at, now, sparse) {
    const p = one(at, at.contact?.id)
    if (!located(p) || p.side === '?') return
    const previous = this.last
    const dt = previous ? at.t - previous.at.t : 0
    const linked =
      previous &&
      !at.serve &&
      previous.player.side !== p.side &&
      left(previous.player) !== left(p) &&
      dt > 0.31 &&
      dt <= 2.65
    if (!linked) this.chain = []
    const count = this.chain.length + 1
    const manual = at.stroke
    const seen = at.contact.evidence === 'swing'
    const where = toNet(p) <= 4.5 ? '네트 근처' : '후위'
    const base = {
      kind: at.serve ? 'serve' : 'stroke',
      ...(sparse ? {sparse:true} : {}),
      id: p.id,
      side: p.side,
      t: at.t,
      known: now.t,
      rally: count,
      path: [spot(p)],
      q: manual ? 1 : seen ? at.contact.q : signal([at.contact, at.ball, now.ball, p]),
      manual,
      evidence: [
        manual
          ? '사용자 타점 지정'
          : seen ? '영상 속 타구 동작 확인 · 공은 잠시 가려짐'
          : sparse ? '저속 표본 · 선수 근접과 앞뒤 두 장씩 비교'
          : at.ball?.ray ? '회전 보정 · 선수 근처에서 공 진행 방향 반전'
          : at.ball?.w
            ? '화면상 타점 근접 · 접근과 이탈 연속 관측'
            : '선수 근처 공 방향 전환 · 앞뒤 5개 표본',
        where + ' · 네트까지 ' + meter(toNet(p))
      ],
      advice: '타점은 선수가 서 있던 위치를 기준으로 봅니다. 실제 라켓 접촉과 공 높이는 영상에서 확인하세요.'
    }
    if (!this.emit(base)) {
      this.last = null
      this.chain = []
      return
    }
    now.control = p.id
    const fresh = { player: p, at, event: base, key: p.id + '-' + at.t }
    this.last = fresh
    this.chain.push(fresh)
    if (!linked) return
    const old = previous.player
    const kind = direction(old, p)
    const frames = this.flight.filter((q) => q.t >= previous.at.t && q.t <= at.t)
    const exchange = compareExchange(frames, previous, p, this.chain, this.doubles, kind)
    const guide = {
      cross: '대각선으로 상대를 움직인 뒤 반대편 공간이 열렸는지 확인하세요.',
      line: '직선 코스를 선택한 뒤 비기 쉬운 반대편을 누가 커버했는지 확인하세요.',
      middle: '처음과 다음 타점이 중앙선에서 각각 얼마나 떨어져 있는지 확인하세요.'
    }
    const route = {
      kind,
      id: old.id,
      to: p.id,
      side: old.side,
      t: previous.at.t,
      known: now.t,
      q: Math.min(base.q, previous.event.q),
      rally: count,
      path: [spot(old), spot(p)],
      evidence: [
        '연속 두 타점 위치 기준 · 착지 추정 제외',
        '좌우 차이 ' + meter(Math.abs(old.y - p.y)) + ' · 간격 ' + seconds(dt)
      ],
      advice: guide[kind]
    }
    if (sparse || previous.event.sparse) route.evidence.push('저속 표본 · 실제 접촉 시각은 두 표본 사이일 수 있어요.')
    if (!exchange.usable) {
      route.advice = '타점 사이 공이 충분히 보이지 않습니다. 두 타점과 그 사이의 영상을 확인하세요.'
      route.evidence.push('교환 판독 보류 · 최대 공백 ' + seconds(exchange.gap))
    }
    if (exchange.changed) route.evidence.push('직선과 대각선 사이의 코스 변화')
    if (!this.emit({ ...route, exchange })) return
    fresh.incoming = exchange
    if (!exchange.usable) return
    if (previous.at.serve)
      this.emit({
        ...route,
        kind: 'return',
        id: p.id,
        to: old.id,
        side: p.side,
        t: at.t,
        evidence: ['수동으로 확인한 서브 뒤 첫 상대 타점', '리턴 위치에서 네트까지 ' + meter(toNet(p))],
        advice: '리턴 위치와 서버가 다음 공을 칠 수 있는 방향을 비교하세요.'
      })
    if (count === 3 && previous.incoming?.usable && this.chain[0].at.serve && this.chain[0].player.id === p.id) {
      this.emit({
        ...route,
        kind: 'plusOne',
        id: p.id,
        to: old.id,
        side: p.side,
        t: this.chain[0].at.t,
        path: this.chain.map((h) => spot(h.player)),
        evidence: ['서브 → 리턴 → 서버의 다음 타구', '서브 이후 ' + seconds(at.t - this.chain[0].at.t)],
        advice: '리턴이 짧았는지와 서버의 첫 공격 위치를 살펴보세요.'
      })
    }
    if (count === 4 && this.chain.slice(1).every((h) => h.incoming?.usable))
      this.emit({
        ...route,
        kind: 'rally',
        t: this.chain[0].at.t,
        path: this.chain.map((h) => spot(h.player)),
        evidence: ['양쪽 선수가 번갈아 타구 4회 관측', '첫 타점부터 ' + seconds(at.t - this.chain[0].at.t)],
        advice: '타구마다 복귀 위치가 어떻게 달라졌는지 비교하세요.'
      })
    if (count >= 3 && previous.incoming?.usable) {
      const first = this.chain.at(-3).player
      if (
        first.id === p.id &&
        Math.abs(first.y - p.y) > 4.25 &&
        this.flight[0].t <= this.chain.at(-3).at.t &&
        follow(
          this.flight.filter((r) => r.t >= this.chain.at(-3).at.t && r.t <= at.t),
          p
        )
      )
        this.emit({
          ...route,
          kind: 'wing',
          evidence: [
            p.id + ' 연속 타구 사이 횡이동 ' + meter(Math.abs(first.y - p.y)),
            '중간에 ' + old.id + ' 타구'
          ],
          advice: '상대를 옆으로 움직인 뒤 다음 공을 보낼 수 있는 열린 쪽을 보세요.'
        })
    }
    const recovered = one(at, old.id)
    if (located(recovered) && exchange.target) {
      const aim = recoveryTarget(p, recovered)
      const reduction = Math.abs(old.y - aim.y) - Math.abs(recovered.y - aim.y)
      if (reduction >= 1.12 && Math.abs(recovered.y - aim.y) < 2.2) {
        this.emit({
          ...route,
          kind: 'recovery',
          path: [spot(old), spot(recovered), aim],
          evidence: [
            '좌우 각도 기준점에 ' + meter(reduction) + ' 접근',
            '상대 타점 순간 남은 차이 ' + meter(Math.abs(recovered.y - aim.y))
          ],
          advice: '상대가 칠 때 양쪽 코너로 향하는 각도 사이에 있었는지 확인하세요.'
        })
      }
    }
    if (this.doubles) {
      const initial = one(previous.at, p.id)
      if (
        located(initial) &&
        exchange.receiverMove != null &&
        toNet(p) < 4.2 &&
        Math.abs(initial.y - p.y) > 2.1 &&
        (initial.y - center) * (p.y - center) < 0
      )
        this.emit({
          ...route,
          kind: 'poach',
          side: p.side,
          id: p.id,
          to: old.id,
          path: [spot(initial), spot(p)],
          evidence: ['전위 선수가 중앙선을 넘어 타구', '좌우 이동 ' + meter(Math.abs(initial.y - p.y))],
          advice: '파트너가 비워 둔 쪽을 커버했는지 확인하세요.'
        })
    }
  }
}
