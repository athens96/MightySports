// Observations for the coaching board. Every row is evaluated at its own
// decision time. Only the reception itself may use data after the kick.
import { checkCoaching, opposite, time } from './match.mjs'
import { periodDirection } from './orientation.mjs'
import { observationBuffer, observedMoment, observedDirection, passCoverage, tacticSequences } from './tactics.mjs'

const norm = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const diff = (a, b) => [a[0] - b[0], a[1] - b[1]]
const project = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const depth = (xy, sign) => (sign === 1 ? xy[0] : 105 - xy[0])
const mean = (numbers) => numbers.reduce((a, b) => a + b, 0) / numbers.length
const sideAt = (s, side) => [...s.people.values()].filter((p) => p.side === side)
const outfield = (row, side) => sideAt(row, side).filter((p) => !p.keeper)
const bounded = (p) => p && p[0] >= 0 && p[0] <= 105 && p[1] >= 0 && p[1] <= 68
const measured = (row) => {
  const b = row.frame.b
  return b.length === 6 && !['air', 'flow', 'manual'].includes(b[3]) && bounded(b.slice(4))
}
const validSign = (d) => d === 1 || d === -1
const channelNames = ['위쪽 측면', '위쪽 하프스페이스', '중앙', '아래쪽 하프스페이스', '아래쪽 측면']
const channel = (y) => channelNames[clamp(Math.floor(y / 13.6), 0, 4)]
const track = (row, id) => row?.people.get(id)?.label || 'T' + id
const zone = (xy, dir) =>
  (dir ? ['수비 지역', '중원', '공격 지역'][Math.min(2, Math.floor(depth(xy, dir) / 35))] + ' · ' : '') +
  channel(xy[1])

export function setDirection(ed, settings, frame, team, direction) {
  const period = frame.period || ''
  const directions = (ed.directions || []).filter(
    (d) => d.scene !== frame.scene || d.period !== period || d.side !== team
  )
  if (direction !== 0) directions.push({ scene: frame.scene, period, side: team, at: frame.t, direction })
  checkCoaching({ ...ed, directions }, settings)
  ed.directions = directions
}
export function savedDirection(ed, team, frame) {
  if (!frame) return 0
  return (
    ed?.directions?.find((d) => d.scene === frame.scene && d.period === (frame.period || '') && d.side === team)
      ?.direction || periodDirection(ed, team, frame)
  )
}
export function markDecision(ed, settings, row, review, note = '') {
  const tacticalReviews = (ed.tacticalReviews || []).filter((v) => v.id !== row.id)
  if (review !== 'auto') {
    const { id, scene, from, to, start, known: at, team: side } = row
    tacticalReviews.push({ id, scene, from, to, start, at, side, review, note })
  }
  checkCoaching({ ...ed, tacticalReviews }, settings)
  ed.tacticalReviews = tacticalReviews
}

export function continuous(rows, p) {
  let before
  for (const row of rows) {
    const q = row.people.get(p.id)
    if (q?.side !== p.side || q.keeper !== p.keeper) return false
    if (before && norm(before.xy, q.xy) > 1.25 + 12 * (row.t - before.t)) return false
    before = { xy: q.xy, t: row.t }
  }
  return true
}

// Signed projection along a straight ground lane, with a perpendicular
// distance. A defender behind the sender cannot close the middle of a lane.
function corridor(start, target, at) {
  const [vx, vy] = diff(target, start),
    [dx, dy] = diff(at, start)
  const length = Math.hypot(vx, vy)
  const u = (vx * dx + vy * dy) / length
  return { along: u, lateral: Math.abs(vx * dy - vy * dx) / length, point: project(start, target, u / length) }
}

function closingRival(rows, p, a, b, hit) {
  if (rows.length < 3 || !continuous(rows, p)) return null
  const dt = rows.at(-1).t - rows[0].t
  if (dt < 0.26) return null
  const first = rows[0].people.get(p.id).xy
  const then = corridor(a, b, first)
  const gain = then.lateral - hit.lateral
  if (gain < 0.65 || norm(first, p.xy) > 10.5 * dt || gain / dt < 1.5) return null
  const t = Math.min(0.85, hit.along / 14)
  // Short extrapolation for the diagram, never a projected pass outcome.
  const reach = Math.min(gain / dt, 7.5) * t
  if (hit.lateral - reach > 1.6) return null
  return { id: p.id, label: p.label, xy: p.xy, point: hit.point, metres: hit.lateral, gain, dt }
}

// Check all three players across one observation window. A defender who
// was behind either endpoint or visible for only one frame is not a screen.
export function guardedLane(samples, option, at) {
  if (option.status !== 'blocked' || !option.blocker || option.length < 6 || option.length > 25) return
  const rows = samples.filter(s => s.t <= at + .00001 && at - s.t <= .44)
  if (rows.length < 2 || at - rows[0].t < .29 || at - rows.at(-1).t > .06) return
  const ids = [option.from, option.to, option.blocker.id]
  const [a, b, d] = ids.map(id => rows.at(-1).people.get(id))
  if (!a || !b || !d || a.side !== b.side || a.side !== opposite(d.side) ||
      [a,b,d].some(p => p.keeper || !continuous(rows,p))) return
  for (const row of rows) {
    const [from,to,rival] = ids.map(id => row.people.get(id).xy)
    const hit = corridor(from,to,rival)
    if (!(hit.along >= 1.8 && hit.along <= norm(from,to) - 1.8 && hit.lateral <= 1.85)) return
  }
  return {from:a, to:b, rival:d, start:rows[0].t, key:'guard/'+ids.join('/')}
}

export function laneOptions(samples, team, direction) {
  const row = samples.at(-1)
  const owner = row?.owner
  if (!owner || owner.side !== team) return []
  const rows = samples.filter((s) => row.t - s.t <= 0.55)
  const recent = rows.filter((s) => row.t - s.t <= 0.4)
  if (
    recent.length < 2 ||
    recent.filter((s) => s.owner?.id === owner.id && s.owner.side === team).length < 2 ||
    recent.some((s) => s.owner && s.owner.side !== team)
  )
    return []
  const defenders = sideAt(row, opposite(team))
  const credible =
    defenders.length >= 5 && defenders.length <= 11 && defenders.filter((p) => continuous(recent, p)).length >= 4
  const options = []
  for (const p of sideAt(row, team)) {
    const length = norm(p.xy, owner.xy)
    if (p.id === owner.id || length < 3 || length > 36 || !continuous(recent, p)) continue
    const a = owner.xy,
      b = p.xy
    let blocker = null,
      marker = null,
      closer = null
    for (const rival of defenders) {
      const endGap = norm(b, rival.xy)
      if (!marker || endGap < marker.metres)
        marker = { id: rival.id, label: rival.label, xy: rival.xy, metres: endGap }
      const hit = corridor(a, b, rival.xy)
      if (hit.along < 1 || hit.along > length - 1.5) continue
      if (!blocker || hit.lateral < blocker.metres)
        blocker = { id: rival.id, label: rival.label, xy: rival.xy, point: hit.point, metres: hit.lateral }
      if (hit.lateral > 1.6 && hit.lateral <= 7) {
        const moving = closingRival(rows, rival, a, b, hit)
        if (moving && (!closer || closer.metres > moving.metres)) closer = moving
      }
    }
    const status =
      blocker?.metres <= 1.6
        ? 'blocked'
        : marker?.metres <= 2.5
          ? 'tight'
          : closer
            ? 'closing'
            : credible
              ? 'space'
              : 'unknown'
    const progress = direction ? direction * (b[0] - a[0]) : null
    options.push({
      from: owner.id,
      to: p.id,
      sender: owner.label,
      receiver: p.label,
      a,
      b,
      length,
      status,
      blocker,
      marker,
      closer,
      progress,
      zone: zone(b, direction)
    })
  }
  const ranks = { space: 0, closing: 1, tight: 2, blocked: 3, unknown: 4 }
  return options.sort(
    (a, b) =>
      ranks[a.status] - ranks[b.status] ||
      (direction ? b.progress - a.progress : a.length - b.length) ||
      a.to - b.to
  )
}

// Pick one *visible* option to talk about. The coaching board still shows
// all options. Rewards below only rank paths, they aren't probabilities.
export function spectatorOutlet(samples, options, direction = 0) {
  const lanes = options.filter(o => o.status === 'space' && o.length <= 27)
  if (!lanes.length) return
  const last = samples.at(-1)
  const owner = last?.owner
  if (!owner || !measured(last)) return
  const ball = last.frame.b.slice(4)
  const prev = samples.at(-2)
  const ballDist = norm(owner.xy, ball)
  if (ballDist > 2.25 || (prev && measured(prev) && last.t > prev.t &&
      norm(ball, prev.frame.b.slice(4)) > 9 * (last.t-prev.t) + .1)) return
  const recent = samples.filter(row => last.t-row.t<=.46)
  const first = recent[0]
  const dt = last.t-first.t
  const motion = player => {
    if (dt < .25 || recent.length<3 || !continuous(recent,player)) return
    const v = diff(player.xy, first.people.get(player.id).xy)
    const metres = Math.hypot(...v)
    if (metres/dt > 10.5) return
    let path = 0
    for(let i=1;i<recent.length;i++) {
      path+=norm(recent[i-1].people.get(player.id).xy,recent[i].people.get(player.id).xy)
    }
    if (metres < .2 || metres < .74*path) return
    return {v,metres}
  }
  const drive = motion(owner)
  const offset = diff(ball,owner.xy)
  const defenders = sideAt(last,opposite(owner.side))
  const sign = direction === null ? 0 : direction || (defenders.length===11 ? observedDirection(recent, owner.side) : 0)
  // Don't invite a run beyond the defensive line based on an incomplete
  // view. Only discard a player for being ahead when every defender is seen.
  const limit = sign && defenders.length===11 && defenders.every(p=>continuous(recent,p))
    ? Math.max(52.5,depth(ball,sign), defenders.map(p=>depth(p.xy,sign)).sort((a,b)=>b-a)[1])+.5
    : Infinity
  let best, quality=-Infinity
  for (const option of lanes) {
    const {a,b,length,blocker,marker,to}=option
    if (option.from!==owner.id || !marker || depth(b,sign)>limit) continue
    const target=last.people.get(to)
    if (!target || target.side!==owner.side)continue
    const toward=diff(b,a)
    const alignment=([x,y],atLeast)=>(x*toward[0]+y*toward[1])/(Math.max(atLeast,Math.hypot(x,y))*length)
    const along = drive ? alignment(drive.v,.7) : 0
    const lead = ballDist<=1.3 ? alignment(offset,.45) : 0
    const moving = motion(target)
    const support = moving ? Math.min(5,moving.metres/dt) : 0
    const room=Math.min(6,marker.metres)+Math.min(5,blocker?.metres??5)
    const score=9*along + 3*lead + support + .6*room - length
    if (score>quality) {
      quality=score
      best={option,aligned:along>=.66 && drive.metres>=.7,run:drive?.metres,dt}
    }
  }
  return best
}

// Keep only the last uninterrupted stretch of observed control up to
// release. The shared viewer will trim this to when it asked the question.
export function releasePath(samples, pass, since) {
  const path=[]
  for(let i=samples.length-1;i>=0;i--) {
    const row=samples[i]
    if(row.t>pass.start+.0001)continue
    if(row.t<since || !measured(row) || row.frame.ballReviewed || row.frame.state!=='play' ||
        row.owner?.id!==pass.from || row.owner.side!==pass.team ||
        row.frame.kitDoubts?.includes(pass.from) || norm(row.owner.xy,row.frame.b.slice(4))>2.25)break
    const next=path.at(-1)
    if(!next ? Math.abs(row.t-pass.start)>.0001 :
        next.t-row.t>.22 || next.t<=row.t || norm(row.owner.xy,next.xy)>1.25+12*(next.t-row.t))break
    path.push({t:row.t,xy:row.owner.xy})
  }
  return path.length>=3?path.reverse():undefined
}

// Look for a short detour around one observed defender. All three legs
// are evaluated at the same instant, not at a later reception. The second
// leg is an option on the diagram, never a simulated possession.
function clearLeg(rows, from, to, direction) {
  let clear = Infinity
  const last = rows.at(-1)
  for (const row of rows) {
    const a = row.people.get(from.id).xy, b = row.people.get(to.id).xy
    const length = norm(a,b)
    if (length < 4 || length > 19) return
    const defenders = sideAt(row,opposite(from.side))
    if (defenders.length < 5 || defenders.length > 11) return
    // In an incomplete view require positive evidence of cover beyond
    // an advanced receiver. If direction is unknown check both ends.
    for (const sign of validSign(direction) ? [direction] : [1,-1]) {
      const end = depth(b,sign)
      if (end>52.5 && end>depth(a,sign) &&
          defenders.filter(p=>depth(p.xy,sign)>end+.5).length<2) return
    }
    for (const p of row.people.values()) {
      if (p.side===from.side) continue
      const hit = corridor(a,b,p.xy)
      const room = norm(b,p.xy)
      if (room<3.2) return
      clear = Math.min(clear,room)
      if (hit.along<0 || hit.along>length) continue
      if (hit.lateral<2.35 || (row===last && hit.lateral<7 && closingRival(rows,p,a,b,hit))) return
      clear = Math.min(clear,hit.lateral)
    }
  }
  return clear
}

export function triangleRoute(samples, options, first, direction) {
  if (!first || first.status!=='space' || first.length>19 || first.length<4) return
  const last = samples.at(-1), start = last.t
  const middle = last.people.get(first.to)
  if (!middle || middle.keeper || last.owner?.id!==first.from) return
  const direct = options.filter(q=>q.status==='blocked' && q.from===first.from &&
    q.length>=8 && q.length<=25 && q.marker?.metres>=3.2 &&
    (q.progress==null || q.progress>=-2))
  if (!direct.length) return
  const rows = samples.filter(row=>start-row.t<=.44)
  if (rows.length<3 || start-rows[0].t<.29 || !continuous(rows,last.owner) || !continuous(rows,middle)) return
  for (let i=0;i<rows.length;i++) {
    const row=rows[i]
    if (row.frame.state!=='play' || !row.frame.map || row.frame.scene!==last.frame.scene ||
        row.frame.period!==last.frame.period || row.frame.ballReviewed ||
        (i && row.t-rows[i-1].t>.22) ||
        (row.owner && (row.owner.id!==first.from || row.owner.side!==middle.side))) return
  }
  const recent = rows.slice(-2)
  if (recent.some(row=>!measured(row) || row.owner?.id!==first.from ||
      norm(row.owner.xy,row.frame.b.slice(4))>2.25)) return
  const one = clearLeg(rows,last.owner,middle,direction)
  if (!one) return
  for (const option of direct) {
    const lane = guardedLane(rows,option,start)
    if (!lane || lane.to.id===middle.id || lane.from.side!==middle.side) continue
    const {from,to,rival}=lane
    if (rows.some(row=>row.frame.kitDoubts?.some(id=>
        id===from.id || id===middle.id || id===to.id || id===rival.id))) continue
    const second = norm(middle.xy,to.xy)
    if (first.length+second>1.7*option.length) continue
    const edge = corridor(from.xy,to.xy,middle.xy)
    if (edge.lateral<3.5 || edge.along<0 || edge.along>option.length) continue
    const two = clearLeg(rows,middle,to,direction)
    if (!two) continue
    return {from,middle,to,rival,start:rows[0].t,one,two,second,
      direct:option.blocker.metres, first:first.length}
  }
}

// Group nearby depths over the whole width at kick time. A unit must
// still have at least two of the same outfield players at reception.
function units(players, sign) {
  const sorted = players.slice().sort((a, b) => depth(a.xy, sign) - depth(b.xy, sign) || a.id - b.id)
  const groups = []
  for (const p of sorted) {
    const last = groups.at(-1)
    if (!last || depth(p.xy, sign) - depth(last[0].xy, sign) > 6) groups.push([p])
    else last.push(p)
  }
  return groups.filter((group) => group.length >= 2)
}
function inferBreaks(rows, team, sign, route) {
  if (!sign) return { bypassed: null, breaks: null, opponents: 0, issue: '공격 방향 미확인' }
  const first = rows[0],
    last = rows.at(-1)
  const players = outfield(first, opposite(team))
  const same = players.filter((p) => continuous(rows, p))
  const opponents = same.length
  if (opponents < 6 || players.length > 10 || outfield(last, opposite(team)).length > 10)
    return { bypassed: null, breaks: null, opponents, issue: '상대 필드 선수 6명 연속 관측 필요' }
  const x0 = depth(route.a, sign),
    x1 = depth(route.b, sign)
  const skipped = same.filter(
    (p) => depth(p.xy, sign) > x0 + 1.5 && depth(last.people.get(p.id).xy, sign) < x1 - 1.5
  )
  const bypassed = x1 - x0 >= 5 ? skipped.map((p) => p.id).sort((a, b) => a - b) : []
  const breaks = []
  let missing = false
  for (const unit of units(same, sign)) {
    const anchors = unit.filter((p) => bypassed.includes(p.id))
    if (anchors.length < 2) continue
    const members = anchors.map((p) => p.id).sort((a, b) => a - b)
    let prev = null
    for (const row of rows) {
      if (!measured(row)) continue
      const points = anchors.map((p) => row.people.get(p.id).xy)
      const ball = row.frame.b.slice(4)
      const gap = depth(ball, sign) - mean(points.map((p) => depth(p, sign)))
      if (prev && prev.gap < 0 && gap >= 0) {
        if (row.t - prev.t > 0.3 + 1e-6) {
          missing = true
          break
        }
        const f = -prev.gap / (gap - prev.gap)
        const line = points.map((xy, i) => project(prev.points[i], xy, f)).sort((a, b) => a[1] - b[1])
        const point = project(prev.ball, ball, f)
        const xs = line.map((p) => p[0])
        if (Math.max(...xs) - Math.min(...xs) > 7.5 || line.at(-1)[1] - line[0][1] < 6) break
        const above = line.findLast((p) => p[1] <= point[1]),
          below = line.find((p) => p[1] > point[1])
        const through = above && below && below[1] - above[1] <= 23
        const around =
          (!above || !below) && Math.min(Math.abs(point[1] - line[0][1]), Math.abs(point[1] - line.at(-1)[1])) <= 8
        if (through || around)
          breaks.push({
            members,
            type: through ? 'through' : 'around',
            point,
            line,
            at: prev.t + f * (row.t - prev.t)
          })
        break
      }
      prev = { t: row.t, gap, ball, points }
    }
  }
  return {
    bypassed,
    breaks: missing && !breaks.length ? null : breaks,
    opponents,
    issue: missing ? '수비열 통과 때 공 관측 부족' : ''
  }
}

function invalidFlight(rows, observations, flow) {
  if (flow.review === 'hold') return flow.note || '검토에서 보류한 패스'
  if (!rows.length || Math.abs(rows[0].t - flow.start) > 0.001 || Math.abs(rows.at(-1).t - flow.end) > 0.001)
    return '출발과 수신 사이의 연속 관측 필요'
  if (rows.some((q) => q.frame.ballReviewed)) return '직접 바꾼 공 위치가 있어 재검토 필요'
  if (rows.some((q) => q.frame.b[3] === 'air')) return '공중 구간의 지면 위치 보류'
  if (!bounded(flow.a) || !bounded(flow.b)) return '선수 발 위치가 필드 경계 밖'
  const missing = passCoverage(rows, flow)
  if (missing) return missing
  for (let i = 1; i < observations.length; i++) {
    const prev = observations[i - 1],
      row = observations[i]
    if (norm(prev.frame.b.slice(4), row.frame.b.slice(4)) > 3 + 40 * (row.t - prev.t))
      return '공의 추정 위치가 불연속'
  }
  return ''
}

function nearestMarker(people, xy) {
  let found = null
  for (const p of people) {
    const metres = norm(p.xy, xy)
    if (!found || metres < found.metres) found = { id: p.id, xy: p.xy, label: p.label, metres }
  }
  return found
}

// Use the receiving frame, since confirmation can arrive several frames
// later. A distant marker can only be described as the closest visible one.
export function receiptSpace(row, pass) {
  const p=row?.owner
  if (!p || p.id!==pass.to || p.side!==pass.team || row.frame.scene!==pass.scene ||
      Math.abs(row.t-pass.end)>.0001 || pass.known+.0001<row.t || !row.frame.map ||
      row.frame.state!=='play' || row.frame.ballReviewed || row.frame.kitDoubts?.length ||
      !measured(row) || norm(p.xy,row.frame.b.slice(4))>2.25) return
  const rivals=sideAt(row,opposite(p.side))
  if (rivals.length<5 || rivals.length>11) return
  const marker=nearestMarker(rivals,p.xy)
  return {at:row.t,gap:marker.metres,marker:marker.id,label:marker.label,seen:rivals.length}
}

// The receiver can enter the camera after release. This final observation
// is useful even when no continuous run can be measured. Keep it separate
// from the running and space-gained statistics.
function receiptSnapshot(rows, flow) {
  const last = rows.at(-1)
  const receiver = last.people.get(flow.to)
  if (receiver?.side !== flow.team || last.owner?.id !== flow.to || !measured(last)) return null
  const seen = (s) => s.people.get(flow.to)?.side === flow.team
  const rivals = sideAt(last, opposite(flow.team))
  const closest = rivals.length <= 11 ? nearestMarker(rivals, receiver.xy) : null
  return {
    atStart: seen(rows[0]),
    seen: rows.filter(seen).length,
    nearest: closest && flow.after != null && Math.abs(closest.metres - flow.after) < 0.001 ? closest : null
  }
}

// Hold defenders at their measured reception positions when comparing the
// old and new receiving points. This is a geometric reference, not a
// simulation of how the defenders would have reacted to another run.
function receivingMove(rows, flow, sign) {
  const first = rows[0],
    last = rows.at(-1)
  const runner = first.people.get(flow.to)
  if (!runner || runner.side !== flow.team || !continuous(rows, runner)) return null
  const path = rows.map((s) => s.people.get(runner.id).xy)
  if (!path.every(bounded)) return null
  const start = path[0],
    end = path.at(-1)
  const displacement = norm(start, end)
  if (displacement > 1.25 + 11 * (last.t - first.t)) return null
  const opposition = opposite(flow.team)
  const before = sideAt(first, opposition),
    after = sideAt(last, opposition)
  const move = {
    start,
    end,
    path,
    displacement,
    progress: sign ? (end[0] - start[0]) * sign : null,
    pressure: null
  }
  if (Math.min(before.length, after.length) < 5 || Math.max(before.length, after.length) > 11) return move
  const stable = new Set(before.filter((p) => continuous(rows, p)).map((p) => p.id))
  if (stable.size < 4) return move
  const initial = nearestMarker(before, start)
  const arrival = nearestMarker(after, end)
  const fixed = nearestMarker(after, start)
  if ([initial, arrival, fixed].some((p) => !stable.has(p.id))) return move
  move.pressure = { initial, arrival, fixed, gain: arrival.metres - fixed.metres }
  return move
}

export function routeInsight(ctx, flow, direction = 0, withOptions = true) {
  if (!flow?.pass || flow.team !== ctx.team || flow.known > ctx.t || flow.end > ctx.t) return null
  const rows = ctx.samples.filter((s) => s.t >= flow.start - 0.0001 && s.t <= flow.end + 0.0001)
  const observed = rows.filter(measured)
  const reason = invalidFlight(rows, observed, flow)
  const first = rows[0],
    last = rows.at(-1)
  const sign = direction === null ? 0 : validSign(direction) ? direction : observedDirection(ctx.samples, ctx.team)
  const progress = !reason && sign ? (flow.b[0] - flow.a[0]) * sign : null
  const lines = !reason
    ? inferBreaks(rows, ctx.team, sign, flow)
    : { bypassed: null, breaks: null, opponents: null, issue: reason }
  const before = flow.before ?? null,
    after = flow.after ?? null
  const space = before != null && after != null ? after - before : null
  const options =
    !reason && withOptions
      ? laneOptions(
          ctx.samples.filter((s) => s.t <= flow.start),
          ctx.team,
          sign
        )
      : []
  const flight = flow.end - flow.start
  return {
    ...flow,
    review: flow.review || 'auto',
    note: flow.note || '',
    direction: sign,
    progress,
    enteredThird: progress == null ? null : depth(flow.a, sign) < 70 && depth(flow.b, sign) >= 70,
    source: track(first, flow.from),
    target: track(last, flow.to),
    receipt: reason ? null : receiptSnapshot(rows, flow),
    reception: reason ? null : receivingMove(rows, flow, sign),
    supported: !reason,
    reason,
    origin: zone(flow.a, sign),
    destination: zone(flow.b, sign),
    flight,
    speed: !reason && flight > 0 ? flow.length / flight : null,
    observed: observed.length,
    samples: rows.length,
    before,
    after,
    space,
    options,
    thirdMan: null,
    ...lines
  }
}

// Three distinct players, a linked short layoff, and a run by the eventual
// receiver before the final delivery. Two passes alone don't establish a run.
export function supportRun(rows, first, second) {
  if (
    !first?.supported ||
    !second?.supported ||
    !second.direction ||
    first.direction !== second.direction ||
    first.to !== second.from ||
    first.from === second.to ||
    first.team !== second.team ||
    first.scene !== second.scene ||
    second.start < first.end ||
    second.start - first.end > 1.8 ||
    second.end - first.start > 5 ||
    second.progress < 4 ||
    first.length > 30
  )
    return null
  const samples = rows.filter((q) => q.t >= first.start - 0.0001 && q.t <= second.end + 0.0001)
  const p = samples[0]?.people.get(second.to)
  if (
    !p ||
    p.side !== second.team ||
    p.keeper ||
    Math.abs(samples[0].t - first.start) > 0.001 ||
    !continuous(samples, p)
  )
    return null
  const release = samples.find((q) => Math.abs(q.t - second.start) < 0.001)
  if (!release) return null
  const sign = second.direction
  const start = p.xy,
    end = samples.at(-1).people.get(p.id).xy
  const advance = (end[0] - start[0]) * sign
  const early = (release.people.get(p.id).xy[0] - start[0]) * sign
  if (early < 1.5 || advance < 3) return null
  return {
    ids: [first.from, first.to, second.to],
    advance,
    early,
    duration: second.end - first.start,
    start,
    end,
    names: [first.source, first.target, second.target],
    path: samples.map((q) => q.people.get(p.id).xy)
  }
}

function defensiveContext(ctx, dir) {
  const { shape, samples, team, last } = ctx
  if (!last || !shape.defense) return null
  const recent = samples.filter((s) => last.t - s.t <= 1)
  const defenders = shape.out.filter((p) => continuous(recent, p))
  const marker = shape.near[0]
  let approach = null
  if (
    marker &&
    recent.length >= 3 &&
    last.t - recent[0].t >= 0.5 &&
    continuous(recent, marker) &&
    continuous(recent, shape.owner)
  ) {
    const earlier = recent[0].people.get(marker.id).xy
    const ball = recent[0].people.get(shape.owner.id).xy
    const gap = norm(earlier, ball) - marker.d
    const toward = norm(earlier, shape.owner.xy) - marker.d
    approach = { gap, toward, elapsed: last.t - recent[0].t, active: gap >= 1 && toward >= 1 }
  }
  const crowded = !!ctx.pressure
  const lines =
    dir && defenders.length >= 8 && shape.out.length <= 10
      ? units(defenders, dir).map((group) => {
          const points = group.map((p) => p.xy).sort((a, b) => a[1] - b[1])
          return { ids: group.map((p) => p.id), points, x: mean(points.map((p) => depth(p, dir))) }
        })
      : []
  const largest =
    lines
      .slice(1)
      .map((b, i) => ({ a: lines[i], b, gap: b.x - lines[i].x }))
      .sort((a, b) => b.gap - a.gap)[0] ?? null
  return { team, marker, approach, crowded, lines, largest, defenders: defenders.length }
}

function quality(ctx) {
  const { last, samples, shape, r } = ctx
  const methods = { tripod: '고정 카메라 보정', coordinates: '좌표 데이터' }
  const mode = methods[r.projection?.method] || (last?.frame.calibrated ? '기준점 보정' : '영상 자동 투영')
  return {
    seconds: last ? last.t - samples[0].t : 0,
    observed: samples.filter(measured).length,
    samples: samples.length,
    owners: samples.filter((q) => q.owner).length,
    own: shape.out.length,
    rivals: shape.opponents.filter((p) => !p.keeper).length,
    mode,
    unknown: last ? [...last.people.values()].filter((p) => p.side === '?').length : 0
  }
}

export function gameLens(ctx, cards, manual = 0) {
  const { t, last, wall, shape, team, samples } = ctx
  const direction = manual === null ? 0 : validSign(manual) ? manual : observedDirection(samples, team)
  let reason = ctx.reason
  if (wall) reason = '세트피스 중에는 일반 전개 분석을 보류합니다.'
  if (shape.out.length > 10 || shape.opponents.length > 11) reason = '팀 구분과 중복 추적 번호를 확인하세요.'
  const out = {
    direction,
    manual: validSign(manual),
    quality: quality(ctx),
    latest: null,
    legs: [],
    thirdMan: null,
    options: [],
    defense: null,
    reason
  }
  if (!last || reason) return out
  out.defense = defensiveContext(ctx, direction)
  const optionsFor = shape.attack ? team : opposite(team)
  out.options = laneOptions(samples, optionsFor, shape.attack ? direction : -direction)
  const recent = cards.findLast(
    (c) =>
      !c.movement &&
      !c.wall &&
      c.scene === last.frame.scene &&
      c.team === team &&
      c.flows.some((p) => p.pass && p.start >= samples[0].t && p.known <= t && t - p.known <= 6)
  )
  if (!recent) return out
  for (const flow of recent.flows) {
    if (!flow.pass || flow.start < samples[0].t || flow.known > t) continue
    // Even if another event arrived later, evaluate the option set only
    // with the original samples through this link's confirmation.
    const at = samples.filter((s) => s.t <= flow.known)
    const leg = routeInsight({ ...ctx, t: flow.known, samples: at }, flow, manual)
    if (!leg) continue
    leg.thirdMan = supportRun(at, out.legs.at(-1), leg)
    out.legs.push(leg)
  }
  out.latest = out.legs.at(-1) ?? null
  out.thirdMan = out.latest?.thirdMan ?? null
  return out
}

// Index confirmed deliveries, not every video tick. A new event may replace
// a historical event during a live batch. Throw away only changed insights.
export function matchLedger(r, ed, team, directionFor = (f) => savedDirection(ed, team, f)) {
  const read = observationBuffer(r.fps)
  let cache = new Map()
  return function through(t = Infinity, sequence) {
    const stop = Math.min(t, r.frames.at(-1)?.t ?? r.settings.start)
    const cards = sequence ?? tacticSequences(r, ed, stop, { includeHeld: true })
    const rows = []
    const next = new Map()
    for (const c of cards) {
      if (c.team !== team || c.wall || c.movement) continue
      let previous = null
      for (const flow of c.flows) {
        if (!flow.pass || flow.known > stop) continue
        const context = () => observedMoment(r, ed, flow.known, team, [], read)
        const key = JSON.stringify([
          flow,
          previous?.id,
          previous?.start,
          previous?.end,
          previous?.direction,
          previous?.supported
        ])
        let item = cache.get(key)
        if (item && directionFor(item.frame) !== item.manual) item = null
        if (!item) {
          const ctx = context()
          if (!ctx.last || ctx.reason) continue
          const manual = directionFor(ctx.last.frame)
          const row = routeInsight(ctx, flow, manual, false)
          row.thirdMan = supportRun(ctx.samples, previous, row)
          item = { row, manual, frame: ctx.last.frame }
        }
        next.set(key, item)
        rows.push(item.row)
        previous = item.row
      }
    }
    cache = next
    return rows.sort((a, b) => a.known - b.known || a.start - b.start)
  }
}

function metrics(rows, start, end) {
  const valid = rows.filter((p) => p.supported)
  const signed = valid.filter((p) => p.progress != null)
  const lines = valid.filter((p) => p.breaks != null)
  const players = new Map()
  for (const p of valid) {
    for (const [id, label] of [
      [p.from, p.source],
      [p.to, p.target]
    ]) {
      const key = p.scene + '/' + id
      const v = players.get(key) || {
        id,
        scene: p.scene,
        label,
        passes: 0,
        received: 0,
        progress: 0,
        measured: 0,
        lineBreaks: 0,
        lines: 0,
        arrivals: 0,
        pressureEscapes: 0,
        receivingSamples: 0,
        receivingDistance: 0,
        pressureSamples: 0,
        gainedSpace: 0,
        at: p.known
      }
      v.label = label
      if (id === p.from) {
        v.passes++
        if (p.progress != null) {
          v.measured++
          v.progress += Math.max(0, p.progress)
        }
        if (p.breaks != null) {
          v.lines++
          v.lineBreaks += p.breaks.length
        }
        if (p.before != null && p.before < 2.5 && p.after != null && p.after >= 4) v.pressureEscapes++
      } else {
        v.received++
        if (p.thirdMan) v.arrivals++
        if (p.reception) {
          v.receivingSamples++
          v.receivingDistance += p.reception.displacement
          if (p.reception.pressure) {
            v.pressureSamples++
            if (p.reception.pressure.gain >= 1.5) v.gainedSpace++
          }
        }
      }
      players.set(key, v)
    }
  }
  return {
    rows,
    start,
    end,
    count: valid.length,
    held: rows.length - valid.length,
    signed: signed.length,
    progress: signed.length ? signed.reduce((n, q) => n + Math.max(0, q.progress), 0) : null,
    entries: signed.length ? signed.filter((q) => q.enteredThird).length : null,
    lineBreaks: lines.length ? lines.reduce((n, q) => n + q.breaks.length, 0) : null,
    measured: lines.length,
    thirdMan: signed.length ? signed.filter((q) => q.thirdMan).length : null,
    players: [...players.values()].sort((a, b) => b.passes - a.passes || b.received - a.received || a.id - b.id)
  }
}

export function segmentComparison(rows, start, t, duration = 120) {
  const from = Math.max(start, t - duration),
    before = Math.max(start, from - duration)
  const cut = (q) => q.known <= t + 1e-6 && q.known >= start
  const available = rows.filter(cut)
  return {
    now: metrics(
      available.filter((q) => q.known > from + 1e-6 || from === start),
      from,
      t
    ),
    before: metrics(
      available.filter(
        (q) => from > start && q.known <= from + 1e-6 && (q.known > before + 1e-6 || before === start)
      ),
      before,
      from
    )
  }
}

export const csvCell = (value) => {
  let s = typeof value === 'number' ? String(+value.toFixed(4)) : String(value ?? '')
  if (typeof value === 'string' && /^\s*[=+@-]/.test(s)) s = "'" + s
  return '"' + s.replaceAll('"', '""').replace(/[\r\n]+/g, ' ') + '"'
}

export function ledgerCSV(rows) {
  const lines = [
    [
      '판독 초',
      '영상 시각',
      '출발 초',
      '수신 초',
      '팀',
      '장면',
      '패서',
      '패서 ID',
      '수신자',
      '수신자 ID',
      '집계',
      '검토',
      '메모',
      '보류 이유',
      '방향',
      '출발 지점',
      '도착 지점',
      '패스 거리 m',
      '전진 m',
      '공격 지역 진입',
      '공 관측',
      '구간 표본',
      '연속 관측 상대',
      '통과한 상대 ID',
      '수비열 통과',
      '수비열 통과 시각 초',
      '3인 연계',
      '출발 시 패스한 선수와 상대 간격 m',
      '수신 시 받은 선수와 상대 간격 m',
      '수신자 변위 m',
      '수신자 전진 m',
      '출발 시 받을 선수와 상대 간격 m',
      '출발 때 받을 선수의 최근접 상대 ID',
      '수신 때 받은 선수의 최근접 상대 ID',
      '제자리 가정 간격 m',
      '제자리 대비 간격 차이 m',
      '수신자 관측 표본',
      '출발 때 수신자 관측'
    ]
  ]
  for (const q of rows) {
    lines.push([
      q.known,
      time(q.known, true),
      q.start,
      q.end,
      q.team,
      q.scene,
      q.source,
      q.from,
      q.target,
      q.to,
      q.supported ? '포함' : '보류',
      { auto: '자동', keep: '직접 확인', hold: '직접 보류' }[q.review],
      q.note,
      q.reason || q.issue,
      q.direction === 1 ? '오른쪽' : q.direction === -1 ? '왼쪽' : null,
      q.origin,
      q.destination,
      q.length,
      q.progress,
      q.enteredThird == null ? null : +q.enteredThird,
      q.observed,
      q.samples,
      q.opponents,
      q.bypassed?.join(' '),
      q.breaks?.length,
      q.breaks?.map((b) => b.at.toFixed(2)).join(' '),
      q.thirdMan?.ids.join(' → '),
      q.before,
      q.after,
      q.reception?.displacement,
      q.reception?.progress,
      q.reception?.pressure?.initial.metres,
      q.reception?.pressure?.initial.id,
      q.reception?.pressure?.arrival.id ?? q.receipt?.nearest?.id,
      q.reception?.pressure?.fixed.metres,
      q.reception?.pressure?.gain,
      q.receipt?.seen,
      q.receipt ? (q.receipt.atStart ? '예' : '아니요') : null
    ])
  }
  return '\uFEFF' + lines.map((r) => r.map(csvCell).join(',')).join('\r\n')
}
