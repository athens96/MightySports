// The clock starts when the other side controls the ball. All figures
// describe the observations available at the current playhead.
import { atPlayhead, checkCoaching, frameIndex, opposite, time } from './match.mjs'
import { observationBuffer, observedDirection, tacticSequences } from './tactics.mjs'
import { savedDirection, laneOptions, csvCell } from './progression.mjs'
import { controlWindows } from './control-review.mjs'

export const defaultGoal = Object.freeze({ press: 2, win: 5, metres: 10 })
const EPS = 1e-5
const norm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const inField = ([x, y]) => x >= 0 && x <= 105 && y >= 0 && y <= 68
const measured = ({ frame: { b } }) =>
  b.length === 6 && !['air', 'flow', 'manual'].includes(b[3]) && inField(b.slice(4))
const depth = (a, d) => (d === 1 ? a[0] : 105 - a[0])
const own = (row, side) => [...row.people.values()].filter((p) => p.side === side && !p.keeper)
const ref = (p) => ({ id: p.id, label: p.label, xy: p.xy })
const contains = (a, b, r, ed) =>
  [r.settings.skip, ed.skip].some((list) => list?.some(([start, end]) => start <= b && end > a))
const at = (row, tag) => row.people.get(tag)?.label ?? 'T' + tag

export function goalAt(ed, side, t) {
  let selected
  for (const p of ed.transitionGoals ?? []) {
    if (p.side !== side || p.at > t || (selected && selected.at >= p.at)) continue
    selected = p
  }
  if (!selected) return { ...defaultGoal }
  const { press, win, metres } = selected
  return { press, win, metres }
}

export function changeGoal(ed, settings, side, at, goal) {
  const transitionGoals = (ed.transitionGoals ?? []).filter((g) => g.side !== side || g.at !== at)
  if (goal) {
    const { press, win, metres } = goal
    transitionGoals.push({ side, at, press, win, metres })
  }
  checkCoaching({ ...ed, transitionGoals }, settings)
  ed.transitionGoals = transitionGoals.sort((a, b) => a.at - b.at)
}

// How much of the block could actually be seen at the loss? Keep the
// observed sample alongside each count. Missing defenders are never zeros.
function shape(row, side, sign, ball) {
  const players = own(row, side)
  const n = players.length
  const ready = sign && n >= 8 && n <= 10
  const behind = ready ? players.filter((p) => sign * (ball[0] - p.xy[0]) >= 1.5) : null
  return {
    field: n,
    goalside: behind?.length ?? null,
    centre: behind?.filter((p) => Math.abs(p.xy[1] - 34) <= 11.3).length ?? null,
    nearby: players.filter((p) => norm(ball, p.xy) <= 6).length,
    positions: [...row.people.values()]
      .filter((p) => p.side === 'H' || p.side === 'A')
      .map((p) => ({ ...ref(p), side: p.side, keeper: p.keeper }))
  }
}

// A coaching alternative is an editable point, never another observation.
// Do not move a player away from a close mark or out of the goalmouth.
function proposal(rows, side, lane) {
  const { a, b, length, at } = lane
  const target = a.map((x, i) => x + (2.8 * (b[i] - x)) / length)
  const row = rows.at(-1)
  const rivals = own(row, opposite(side)).filter((p) => p.id !== lane.from)
  const options = []
  for (const p of own(row, side)) {
    if (!rows.every((r) => r.people.get(p.id)?.side === side)) continue
    if ((p.xy[0] < 6 || p.xy[0] > 99) && Math.abs(p.xy[1] - 34) < 10) continue
    if (rivals.some((v) => norm(v.xy, p.xy) <= 2.5)) continue
    const distance = norm(p.xy, target)
    if (distance < 1 || distance > 8.5) continue
    options.push({ ...ref(p), target, at, scene: row.frame.scene, distance })
  }
  return options.sort((a, b) => a.distance - b.distance || a.id - b.id)[0] ?? null
}

function observe(rows, lead, side, carrier) {
  if (rows.length < 3 || !carrier) return []
  const first = rows[0],
    last = rows.at(-1)
  const start = first.people.get(carrier.id)
  if (!start || start.side !== carrier.side || last.t - first.t < 0.24 - EPS) return []
  const possible = []
  for (const p of own(last, side)) {
    const gap = norm(p.xy, carrier.xy)
    if (gap > 6) continue
    const begin = first.people.get(p.id)
    if (!begin || begin.keeper || begin.side !== side) continue
    // A stationary defender is not the initiator, even when the carrier
    // dribbles right at them. Demand movement by the defender themselves.
    const closer = norm(begin.xy, carrier.xy) - gap
    const gain = norm(begin.xy, start.xy) - gap
    if (Math.min(closer, gain) < 1 - EPS) continue
    let prior
    const path = []
    for (const row of rows) {
      const here = row.people.get(p.id)
      const rival = row.people.get(carrier.id)
      if (!here || here.keeper || here.side !== side || rival?.side !== carrier.side) break
      if (row.owner && measured(row) && row.owner.id !== carrier.id) break
      if (prior) {
        const limit = 1 + 11.5 * (row.t - prior.t)
        if (norm(here.xy, prior.point) > limit || norm(rival.xy, prior.rival) > limit) break
      }
      prior = { t: row.t, point: here.xy, rival: rival.xy }
      path.push(here.xy)
    }
    if (path.length !== rows.length || norm(begin.xy, p.xy) > 11 * (last.t - first.t) + 0.25) continue
    possible.push({
      ...ref(p),
      gain,
      closer,
      gap,
      path,
      at: last.t,
      seconds: last.t - lead,
      carrier: ref(carrier)
    })
  }
  return possible.sort((a, b) => a.gap - b.gap || b.closer - a.closer || a.id - b.id)
}

function trackApproach(q, window, row) {
  if (q.support) return
  const nearest = observe(window, q.loss, q.team, row.owner)
  if (!q.first && nearest[0]?.gap <= 3.5) q.first = nearest[0]
  if (!q.first || q.first.carrier.id !== row.owner.id) return
  const p = row.people.get(q.first.id)
  if (!p || p.side !== q.team || norm(p.xy, row.owner.xy) > 6) return
  q.support = nearest.find((u) => u.id !== p.id) ?? null
}

function finish(q, status, reason = '') {
  q.status = status
  q.reason = reason
  const resolved = status === 'regained' || status === 'retained'
  const clear =
    resolved &&
    q.visible >= 0.75 * q.samples &&
    q.control >= Math.min(3, q.samples) &&
    q.elapsed >= q.goal.press - EPS
  q.marks = {
    arrival: q.first ? q.first.seconds <= q.goal.press + EPS : clear ? false : null,
    support: q.support ? q.support.seconds <= q.goal.press + EPS : clear ? false : null,
    depth: q.breach ? false : resolved && q.direction && q.control >= 2 ? true : null,
    recovery: resolved ? status === 'regained' : null
  }
  return q
}

// Keep the observed path separate from the alternatives that existed
// at the last controlled touch. A defender receiving a ball does not
// establish who the passer intended to find, or why possession changed.
function travelToOpponent(rows, flow) {
  if (
    rows.length < 3 ||
    !rows.every(measured) ||
    rows[0].owner?.id !== flow.from ||
    rows.at(-1).owner?.id !== flow.to
  )
    return null
  const path = []
  let length = 0,
    opponent = false
  for (const row of rows) {
    const ball = row.frame.b.slice(4)
    const id = row.frame.owner
    if ((id != null && id !== flow.from && id !== flow.to) || (id === flow.from && opponent)) return null
    opponent ||= id === flow.to
    if (path.length) {
      const last = path.at(-1)
      const step = norm(ball, last.xy)
      if (step > 1.2 + 40 * (row.t - last.t)) return null
      length += step
    }
    path.push({ t: row.t, xy: ball })
  }
  const metres = norm(path[0].xy, path.at(-1).xy)
  const seconds = flow.end - flow.start
  if (!seconds || metres < 0.65 || metres < 0.78 * length || metres / seconds > 40) return null
  const mode =
    metres >= 6 && metres / seconds >= 5 ? 'travel' : metres <= 3.5 && seconds <= 0.8 ? 'close' : 'other'
  return { mode, path, metres, seconds }
}

function beforeLoss(earlier, side, flow, manual) {
  const before = earlier.filter((p) => p.t <= flow.start + EPS)
  const release = before.at(-1)
  if (
    !release ||
    Math.abs(release.t - flow.start) > EPS ||
    !measured(release) ||
    release.owner?.id !== flow.from ||
    release.owner.side !== side ||
    norm(release.owner.xy, release.frame.b.slice(4)) > 2.1
  )
    return null
  const recent = before.filter((p) => p.t >= release.t - 0.4 - EPS)
  if (recent.some((row) => row.frame.owner != null && row.frame.owner !== flow.from)) return null
  const anchors = recent.filter(
    (p) =>
      p.owner?.id === flow.from &&
      p.owner.side === side &&
      measured(p) &&
      norm(p.owner.xy, p.frame.b.slice(4)) <= 2.1
  )
  if (anchors.length < 2 || release.t - anchors[0].t < 0.075 - EPS) return null
  const direction = manual || observedDirection(before, side)
  const options = laneOptions(before, side, direction)
  const shapeAtRelease = shape(release, side, direction, release.owner.xy)
  const defenders = shapeAtRelease.positions.filter((p) => p.side === opposite(side))
  const rivalCount = defenders.length
  const marks = defenders
    .map((p) => ({ ...p, metres: norm(p.xy, release.owner.xy) }))
    .sort((a, b) => a.metres - b.metres)
  const stable = (p) => recent.every((s) => s.people.get(p.id)?.side === p.side)
  const enough =
    rivalCount >= 5 &&
    rivalCount <= 11 &&
    defenders.filter(stable).length >= 4 &&
    options.length &&
    options.every((p) => p.status !== 'unknown')
  const path = earlier.filter((p) => p.t >= flow.start - EPS)
  return {
    at: release.t,
    from: flow.from,
    direction,
    positions: shapeAtRelease.positions,
    origin: release.owner.xy,
    rivals: rivalCount,
    nearest: marks[0] ?? null,
    within: marks.filter((q) => q.metres <= 2.5).length,
    anchors: anchors.length,
    options,
    space: enough ? options.filter((p) => p.status === 'space').length : null,
    passage: travelToOpponent(path, flow)
  }
}

function analyse(r, ed, side, t, flow, next, passes, read, manual, goal) {
  const frames = r.frames
  const i = frameIndex(frames, flow.end)
  const origin = read(frames[i], ed, i)
  const sideAtLoss = opposite(side)
  const scene = flow.scene
  let period = origin.frame.period
  const start = frameIndex(frames, flow.start)
  const earlier = []
  for (let k = i; k >= 0 && frames[k].t >= Math.min(flow.start - 0.6, flow.end - 1.25) - EPS; k--) {
    const f = frames[k]
    if (
      !f.map ||
      f.state !== 'play' ||
      f.scene !== scene ||
      (period && f.period && period !== f.period) ||
      (k < i && (frames[k + 1].t - f.t > 1.55 / r.fps || contains(f.t, frames[k + 1].t, r, ed)))
    )
      break
    period ||= f.period
    earlier.push(read(f, ed, k))
  }
  earlier.reverse()
  const dir = manual || observedDirection(earlier, side)
  const q = {
    id: flow.id,
    team: side,
    scene,
    period: period || '',
    start: flow.start,
    loss: flow.end,
    known: flow.known,
    manualLoss: !!flow.bracket,
    label: at(read(frames[start], ed, start), flow.from),
    lostBy: flow.from,
    carrier: flow.to,
    opponent: at(origin, flow.to),
    a: flow.a,
    point: flow.b,
    goal,
    direction: dir,
    zone: dir
      ? ['수비 지역', '중원', '공격 지역'][Math.min(2, Math.floor(depth(flow.b, dir) / 35))]
      : '방향 미확인',
    cover: shape(origin, side, dir, flow.b),
    prior: beforeLoss(earlier, side, flow, manual),
    first: null,
    support: null,
    regain: null,
    breach: null,
    peak: dir ? { metres: 0, at: flow.end, xy: flow.b } : null,
    samples: 0,
    balls: 0,
    control: 0,
    visible: 0,
    elapsed: 0,
    last: flow.end,
    outlet: null,
    passes: [],
    lane: null,
    receivers: [],
    proposal: null,
    marks: null
  }
  const path = earlier.filter((row) => row.t >= flow.start - EPS)
  const min = r.projection?.method === 'coordinates' ? 2 : 3
  const seen = path.filter(measured).length
  if (
    !path.length ||
    path[0].t > flow.start + EPS ||
    (!flow.bracket && (seen < min || seen < 0.6 * path.length)) ||
    !measured(path[0]) ||
    !measured(origin) ||
    origin.owner?.id !== flow.to ||
    path[0].owner?.side !== side ||
    origin.owner?.side !== sideAtLoss
  )
    return finish(q, 'held', '소유 전환 전후의 공과 선수 위치 부족')
  const end = q.loss + goal.win
  const changed = next && next.end <= end + EPS && next.known <= t + EPS
  const terminal = Math.min(t, end, changed ? next.end : Infinity)
  const last = frameIndex(frames, terminal)
  let previous = null,
    lastBall = origin.t,
    lastField = origin.t,
    lastOther = origin.t,
    unproven = null
  let recent = []
  const receivers = new Map(passes.map((p) => [p.end, p]))
  const hasShift = changed && next.team === side && next.scene === scene && next.start >= q.loss - EPS
  for (let k = i; k <= last; k++) {
    const f = frames[k]
    if (
      f.state !== 'play' ||
      f.scene !== scene ||
      !f.map ||
      (period && f.period && period !== f.period) ||
      (previous && f.t - previous.t > 1.55 / r.fps) ||
      contains(previous?.t ?? f.t, f.t, r, ed)
    )
      return finish(q, 'held', '장면·전후반 변경 또는 제외 구간')
    period ||= f.period
    const row = read(f, ed, k)
    q.last = row.t
    q.elapsed = row.t - q.loss
    q.samples++
    const field = own(row, side).length
    const valid = measured(row)
    if (valid) {
      q.balls++
      lastBall = row.t
    }
    if (field >= 5 && field <= 10) {
      q.visible++
      lastField = row.t
    }
    if (row.t - lastBall > Math.max(0.46, 1.2 / r.fps) || row.t - lastField > Math.max(0.6, 1.2 / r.fps))
      return finish(q, 'held', '공 또는 수비 선수 관측 중단')
    if (changed && row.t >= next.end - EPS) {
      if (
        !hasShift ||
        !valid ||
        row.owner?.id !== next.to ||
        row.owner?.side !== side ||
        q.balls < 0.65 * q.samples
      )
        return finish(q, 'held', '회수 장면의 소유와 관측 연속성 재검토')
      q.regain = { ...ref(row.owner), at: row.t, known: next.known, seconds: q.elapsed, manual: !!next.bracket }
      return finish(q, 'regained')
    }
    recent.push(row)
    while (recent.length && row.t - recent[0].t > 1 + EPS) recent.shift()
    const owner = valid ? row.owner : null
    const prior = previous && measured(previous) ? previous.owner : null
    previous = row
    if (owner?.side === side && prior?.side === side) {
      unproven ??= row.t
      if (row.t - unproven > 0.48) return finish(q, 'held', '우리 팀 소유 후보의 회수 시점 미확인')
    }
    if (!owner || owner.side !== sideAtLoss) continue
    const pass = receivers.get(row.t)
    const linked = pass?.to === owner.id
    if (k !== i && !linked && prior?.id !== owner.id) continue
    lastOther = row.t
    q.control++
    if (linked)
      q.passes.push({
        id: owner.id,
        label: owner.label,
        from: pass.from,
        at: pass.end,
        known: pass.known,
        a: pass.a,
        b: pass.b
      })
    if (dir) {
      const metres = dir * (flow.b[0] - owner.xy[0])
      if (metres > q.peak.metres) {
        q.peak = { ...ref(owner), at: row.t, metres }
        if (!q.breach && metres >= goal.metres - EPS) q.breach = q.peak
      }
      // Snapshot the first visible forward outlet without consulting the
      // eventual path of the pass. Keep the frame for a coaching diagram.
      if (q.elapsed <= 0.65 && !q.lane && q.control >= 2) {
        const options = laneOptions(recent, sideAtLoss, -dir)
        const lane = options.find((o) => o.status === 'space' && o.progress >= 5 && o.length <= 25)
        if (lane) {
          q.lane = { ...lane, at: row.t }
          q.receivers = shape(row, side, dir, owner.xy).positions
          q.proposal = proposal(recent, side, q.lane)
        }
      }
    }
    if (q.lane && linked && pass.start >= q.lane.at - EPS && pass.from === q.lane.from && pass.to === q.lane.to)
      q.outlet = { id: pass.to, at: pass.end }
    if (q.elapsed <= Math.min(3.5, goal.win)) trackApproach(q, recent, row)
  }
  if (t < end - EPS) return finish(q, 'pending')
  if (
    unproven != null ||
    end - lastOther > Math.max(0.25, 1.15 / r.fps) ||
    q.balls < 0.65 * q.samples ||
    q.control < 2
  )
    return finish(q, 'held', '목표 시간 끝의 소유팀 미확인')
  return finish(q, 'retained')
}

export function transitionLedger(r, ed, side, directionFor = (f) => savedDirection(ed, side, f)) {
  const read = observationBuffer(r.fps)
  const inspect = controlWindows(r, ed)
  let cache = new Map()
  return function through(until = Infinity, cards, review) {
    const t = Math.min(until, r.frames.at(-1)?.t ?? r.settings.start)
    const edit = atPlayhead(ed, t)
    const plays = cards ?? tacticSequences(r, ed, t)
    const visible = plays
      .filter((c) => !c.wall && !c.movement)
      .flatMap((c) => c.flows)
      .concat((review ?? (ed.controlReviews?.length ? inspect(t) : [])).filter((q) => q.decision === 'include'))
      .filter((p) => p.known <= t && p.end <= t && p.review !== 'hold')
      .sort((a, b) => a.end - b.end || a.known - b.known)
    const memo = new Map()
    const result = []
    for (let i = 0; i < visible.length; i++) {
      const first = visible[i]
      if (first.pass || first.team !== opposite(side)) continue
      const goal = goalAt(edit, side, first.end)
      const manual = directionFor(r.frames[frameIndex(r.frames, first.end)])
      const passes = []
      let following = null
      for (let j = i + 1; j < visible.length; j++) {
        const leg = visible[j]
        if (leg.end > first.end + goal.win + EPS || leg.scene !== first.scene) break
        if (!leg.pass) {
          following = leg
          break
        }
        if (leg.team === first.team && leg.start >= first.end - EPS) passes.push(leg)
      }
      const key = JSON.stringify([first, goal, manual, following, passes])
      let row = cache.get(key)
      if (!row || row.status === 'pending' || row.last > t + EPS) {
        row = analyse(r, edit, side, t, first, following, passes, read, manual, goal)
      }
      if (t + EPS >= first.end + goal.win || following) memo.set(key, row)
      result.push(row)
    }
    cache = memo
    return result
  }
}

export function transitionStats(rows) {
  const players = new Map(),
    zones = new Map()
  const resolved = rows.filter((q) => q.status === 'regained' || q.status === 'retained')
  const regained = resolved.filter((q) => q.regain)
  const pending = rows.filter((q) => q.status === 'pending').length
  const count = (k) => {
    const included = resolved.filter((q) => q.marks[k] != null)
    return { met: included.filter((q) => q.marks[k]).length, eligible: included.length }
  }
  for (const q of resolved) {
    const zone = zones.get(q.zone) ?? { zone: q.zone, decided: 0, regained: 0, breached: 0, classified: 0 }
    zone.decided++
    if (q.regain) zone.regained++
    if (q.breach) zone.breached++
    if (q.marks.depth != null) zone.classified++
    zones.set(q.zone, zone)
    for (const [role, p] of [
      ['first', q.first],
      ['support', q.support],
      ['regained', q.regain]
    ]) {
      if (!p) continue
      const key = q.scene + '/' + p.id
      const s = players.get(key) ?? {
        scene: q.scene,
        id: p.id,
        label: p.label,
        first: 0,
        support: 0,
        regained: 0,
        seconds: 0
      }
      s[role]++
      if (role === 'first') s.seconds += p.seconds
      players.set(key, s)
    }
  }
  return {
    rows,
    decided: resolved.length,
    regained: regained.length,
    pending,
    held: rows.length - resolved.length - pending,
    first: count('arrival'),
    support: count('support'),
    depth: count('depth'),
    zones: [...zones.values()],
    players: [...players.values()].sort(
      (a, b) => b.first - a.first || b.support - a.support || b.regained - a.regained || a.id - b.id
    )
  }
}

export const outcome = { regained: '공 회수', retained: '상대 소유', held: '판단 보류', pending: '관측 중' }
export function transitionCSV(rows) {
  const list = [
    [
      '팀',
      '장면',
      '소유 상실 초',
      '영상 시각',
      '판독 초',
      '상실 지역',
      '마지막 소유자',
      '상대 소유자',
      '방향',
      '접근 목표 초',
      '회수 목표 초',
      '전진 기준 m',
      '결과',
      '판단 보류 사유',
      '첫 접근',
      '첫 접근 초',
      '접근 거리 감소 m',
      '지원',
      '지원 초',
      '회수',
      '회수 초',
      '회수 판독 초',
      '상대 최대 전진 m',
      '전진 기준 도달 초',
      '수비 관측 인원',
      '공보다 뒤',
      '중앙 커버',
      '패스 길 후보',
      '해당 선수 수신 초',
      '공 관측',
      '전체 표본',
      '상실 판독 방식',
      '회수 판독 방식',
      '수비 위치 제안',
      '대안 거리 m'
    ]
  ]
  for (const q of rows)
    list.push([
      q.team,
      q.scene,
      q.loss,
      time(q.loss, true),
      q.known,
      q.zone,
      q.label,
      q.opponent,
      q.direction || null,
      q.goal.press,
      q.goal.win,
      q.goal.metres,
      outcome[q.status],
      q.reason,
      q.first?.label,
      q.first?.seconds,
      q.first?.closer,
      q.support?.label,
      q.support?.seconds,
      q.regain?.label,
      q.regain?.seconds,
      q.regain?.known,
      q.peak?.metres,
      q.breach?.at,
      q.cover.field,
      q.cover.goalside,
      q.cover.centre,
      q.lane?.receiver,
      q.outlet?.at,
      q.balls,
      q.samples,
      q.manualLoss ? '직접 확인' : '자동',
      q.regain ? (q.regain.manual ? '직접 확인' : '자동') : null,
      q.proposal?.label,
      q.proposal?.distance
    ])
  list[0].push(
    '마지막 우리 소유 초',
    '직전 상대 관측',
    '가장 가까운 상대',
    '가장 가까운 상대 m',
    '상실 직전 여유 경로',
    '직전 경로 관측',
    '공 양 끝 거리 m',
    '공 이동 초',
    '여유 경로 수신자'
  )
  rows.forEach(({ prior: p }, i) =>
    list[i + 1].push(
      p?.at,
      p?.rivals,
      p?.nearest?.label,
      p?.nearest?.metres,
      p?.space,
      p?.options.length,
      p?.passage?.metres,
      p?.passage?.seconds,
      p?.options
        .filter((q) => q.status === 'space')
        .map((q) => q.receiver)
        .join(' · ')
    )
  )
  return '\uFEFF' + list.map((row) => row.map(csvCell).join(',')).join('\r\n')
}
