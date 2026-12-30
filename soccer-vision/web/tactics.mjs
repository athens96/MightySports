// Reviewable patterns, never additions to the official event or assist totals.
// All distances here use estimated positions on the pitch, not screen pixels.
import {
  atPlayhead,
  events,
  frameIndex,
  goalTrace,
  nextEvidence,
  planAt,
  planKinds,
  passPlans,
  formations,
  states,
  playerOf,
  sideOf,
  teamName,
  time
} from './match.mjs'
import { reviewedFrame } from './ball.mjs'

const norm = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])
const metres = (d) => d.toFixed(1) + 'm'
const validSide = (s) => s === 'H' || s === 'A'
const known = (e) => e.known ?? e.t
const foot = (p) => (p?.length === 9 && p[2] !== 'ref' ? p.slice(7) : null)
const who = (f, id) => f?.p.find((p) => p[0] === id)
const side = (e, p) => p && sideOf(e, p[1], p[0])
const ground = (f) => (f?.map && f.b.length === 6 && f.b[3] !== 'air' ? f.b.slice(4) : null)
const admitted = (e) => !e.hidden && !e.skipped && !e.transferIssue && !e.correctedBall
const origin = (e) => Math.min(e.from ?? e.t, e.t, e.contactAt ?? e.t)
const idOf = (e, track) => {
  const p = playerOf(e, track)
  return p.no ? '#' + p.no : p.name || (Number.isInteger(track) ? 'T' + track : '')
}

function overlap(r, ed, from, to) {
  return [r.settings.skip, ed.skip].some((ranges) => ranges?.some(([a, b]) => a <= to && b > from))
}

// Never interpolate a run or join two actions through cuts or missing samples.
function sequence(r, ed, from, to, scene) {
  if (to < from || overlap(r, ed, from, to)) return null
  const start = frameIndex(r.frames, from),
    end = frameIndex(r.frames, to)
  const dt = 1.55 / r.fps
  if (start < 0 || to - r.frames[end].t > dt || from - r.frames[start].t > dt) return null
  const frames = []
  let period
  for (let i = start; i <= end; i++) {
    const f = r.frames[i]
    if (
      f.state !== 'play' ||
      f.scene !== scene ||
      (period && f.period && period !== f.period) ||
      (i > start && f.t - r.frames[i - 1].t > dt)
    )
      return null
    period ||= f.period
    frames.push(reviewedFrame(f, ed))
  }
  return frames
}

function at(r, ed, t) {
  const i = frameIndex(r.frames, t)
  if (i < 0 || t - r.frames[i].t > 1.3 / r.fps || overlap(r, ed, r.frames[i].t, t)) return null
  return reviewedFrame(r.frames[i], ed)
}

// A restart is only a hypothesis. Require a stationary ball and the same
// cluster of opponents between that ball and the goal in multiple observations.
export function wallAt(r, ed, t, taker) {
  const f = at(r, ed, t),
    ball = ground(f)
  if (!ball || f.state !== 'play' || !Number.isInteger(taker)) return
  const kicker = who(f, taker),
    team = side(ed, kicker)
  if (!validSide(team) || !foot(kicker) || norm(foot(kicker), ball) > 3.5) return
  const goal = [ball[0] < 52.5 ? 0 : 105, 34]
  const d = norm(goal, ball)
  if (d < 12 || d > 42) return
  const approach = sequence(r, ed, Math.max(r.settings.start, t - 0.8), t, f.scene)
  if (!approach || t - approach[0].t < 0.55) return
  const still = approach.map(ground).filter(Boolean)
  if (still.length < Math.max(3, 0.72 * approach.length) || still.some((p) => norm(p, ball) > 1.6)) return
  const vx = (goal[0] - ball[0]) / d,
    vy = (goal[1] - ball[1]) / d
  const rivals = []
  for (const p of f.p) {
    const point = foot(p)
    if (!point || side(ed, p) === team || !validSide(side(ed, p)) || p[2] === 'keeper') continue
    const dx = point[0] - ball[0],
      dy = point[1] - ball[1]
    const along = vx * dx + vy * dy,
      cross = vy * dx - vx * dy
    if (along < 5 || along > Math.min(19, d - 4) || Math.abs(cross) > 5.4) continue
    const steady = approach.filter((frame) => {
      const q = who(frame, p[0]),
        prev = foot(q)
      return frame.map && prev && side(ed, q) === side(ed, p) && norm(point, prev) <= 2
    })
    if (steady.length >= approach.length * 0.65) rivals.push({ id: p[0], point, cross })
  }
  // Projected foot points in a broadcast can be several metres apart. Require
  // a narrow connected row that intersects the corridor to the goal.
  let group = []
  for (const seed of rivals) {
    const candidates = rivals
      .filter((v) => Math.abs(v.point[0] - seed.point[0]) <= 2.1)
      .sort((a, b) => a.point[1] - b.point[1])
    let row = []
    for (const p of candidates) {
      if (row.length && norm(p.point, row.at(-1).point) > 4.9) row = []
      row.push(p)
      if (row.length > group.length && row.some((v) => Math.abs(v.cross) <= 2.6)) group = row.slice()
    }
  }
  if (group.length < 3) return
  return {
    scene: f.scene,
    ball,
    goal,
    team,
    taker,
    members: group.map((v) => v.id),
    points: group.map((v) => v.point),
    at: t,
    start: approach[0].t,
    samples: still.length
  }
}

// Only use a player's own continuous observations. A changed tracker identity
// or an implausible displacement must not be drawn as a sprint.
export function groundPath(r, ed, id, from, to, scene) {
  if (!Number.isInteger(id) || to - from > 12) return []
  const frames = sequence(r, ed, from, to, scene)
  if (!frames) return []
  const path = []
  let previous
  for (const f of frames) {
    const point = f.map && foot(who(f, id))
    if (!point || (previous && norm(point, previous.point) > 1.25 + 12 * (f.t - previous.t))) return []
    path.push((previous = { t: f.t, point }))
  }
  return path
}
function step(t, label, why) {
  return { t, label, why }
}
function nearbyOpponent(r, ed, t, id) {
  const f = at(r, ed, t)
  if (f?.owner !== id) return
  return localShape(f, ed)?.nearest
}

// Using the same two opponents in repeated samples avoids declaring a press
// from a crowd in a single image or from an identity switch during a pan.
export function pressureLead(r, ed, route) {
  const { start, from, scene } = route
  const i = frameIndex(r.frames, start)
  let rivals,
    first,
    previous,
    count = 0
  for (let k = i; k >= 0 && start - r.frames[k].t < 0.9; k--) {
    const f = reviewedFrame(r.frames[k], ed)
    if (
      f.scene !== scene ||
      f.owner !== from ||
      (first?.t ?? start) - f.t > 1.55 / r.fps ||
      overlap(r, ed, f.t, start)
    )
      break
    const around = localShape(f, ed)
    if (!around || around.rivals.length < 2 || around.nearest > 2.75) break
    if (previous && norm(previous.point, around.point) > 1.25 + 12 * (first.t - f.t)) break
    const same = rivals
      ? rivals.filter((id) => around.rivals.some((p) => p.id === id))
      : around.rivals.map((p) => p.id)
    if (same.length < 2) break
    first = f
    rivals = same
    previous = around
    count++
  }
  if (count < 3 || start - first.t < 0.38) return null
  return { start: first.t, end: start, owner: from, opponents: rivals, count }
}
// An isolated nearest-foot label often occurs as a pass travels past a
// defender. Two measured touches by another track contradict a direct pass.
function interruptedExchange(frames, ed, from, to, end) {
  let preceding
  for (const f of frames) {
    if (f.t >= end) break
    if (!f.map) return true
    const id = f.owner
    const p = id != null && id !== from && id !== to && f.b[3] !== 'flow' && localShape(f, ed)
    if (p && preceding?.id === id && preceding.team === p.team && f.t - preceding.t <= 0.44) return true
    preceding = p ? { id, t: f.t, team: p.team } : null
  }
  return false
}

function handoff(r, ed, e) {
  const pass = e.type === 'pass'
  const from = pass ? e.track : e.other,
    to = pass ? e.other : e.track
  const start = e.from ?? e.contactAt ?? e.t
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from === to ||
    start > e.t ||
    e.t - start > 5 ||
    known(e) - start > 6
  )
    return null
  // In a corrected pass the timestamp can refer to the initial delivery.
  // Use a later reception only if the receiving track is actually observed.
  const frames = sequence(r, ed, start, Math.max(e.t, known(e)), e.scene)
  if (!frames) return null
  const last =
    frames.find((f) => f.t >= e.t - 0.001 && f.owner === to) ??
    (e.reviewed
      ? frames.find((f) => f.t >= e.t - 0.001 && f.contact?.state === 'touch' && f.contact.track === to)
      : null)
  if (!last || (!e.reviewed && frames[0].owner !== from)) return null
  const reception = last
  if (!e.reviewed && interruptedExchange(frames, ed, from, to, reception.t)) return null
  const sender = who(frames[0], from),
    receiver = who(reception, to)
  const a = frames[0].map && foot(sender),
    b = reception?.map && foot(receiver)
  if (!a || !b || !validSide(e.side) || (side(ed, receiver) !== e.side && !e.reviewed)) return null
  if (!e.reviewed && (!localShape(frames[0], ed) || !localShape(reception, ed))) return null
  if (ed.players[from]?.side && validSide(side(ed, sender)) && (side(ed, sender) === e.side) !== pass) return null
  if (ed.players[to]?.side && validSide(side(ed, receiver)) && side(ed, receiver) !== e.side) return null
  if (!e.reviewed && (!validSide(side(ed, sender)) || (side(ed, sender) === e.side) !== pass)) return null
  const length = norm(a, b)
  const tackle = !pass && r.projection?.method === 'coordinates'
  if (length < (tackle ? 0.65 : 1.5) || length > 58 || reception.t <= start) return null
  return {
    id: e.id,
    from,
    to,
    a,
    b,
    length,
    start,
    end: reception.t,
    known: known(e),
    team: e.side,
    scene: e.scene,
    pass,
    before: nearbyOpponent(r, ed, start, from),
    after: nearbyOpponent(r, ed, reception.t, to)
  }
}

function build(r, ed, group, goal, until) {
  const first = group[0],
    last = group.at(-1)
  const shot = last.type === 'shot' ? last : null
  const flows = group.filter((e) => e.route).map((e) => e.route)
  const press = flows.length ? pressureLead(r, ed, flows[0]) : null
  const passes = flows.filter((p) => p.pass)
  const turnover = first.type === 'turnover'
  const returned =
    passes.length >= 2 &&
    passes[0].from === passes[1].to &&
    passes[0].to === passes[1].from &&
    passes[1].start >= passes[0].end - 0.001 &&
    passes[1].start - passes[0].end <= 1.8 &&
    passes[1].end - passes[0].start <= 5
  const run = returned ? groundPath(r, ed, passes[0].from, passes[0].start, passes[1].end, passes[0].scene) : []
  const displacement = run.length > 1 ? norm(run[0].point, run.at(-1).point) : 0
  const giveGo = returned && displacement >= 2
  const wide = passes.find((p) => Math.min(p.a[1], p.b[1]) < 23 && Math.max(p.a[1], p.b[1]) > 45)
  const actor = first.track
  const startT = origin(first),
    team = first.side
  const wall = shot && !flows.length ? wallAt(r, ed, shot.contactAt ?? shot.t, shot.track) : undefined
  const steps = [],
    tags = [],
    highlights = []
  const name = (n) => idOf(ed, n)
  const touch = shot?.contactAt != null ? at(r, ed, shot.contactAt)?.contact : null
  const headline = validSide(team) ? teamName(r, team) : '팀 미확인'
  let title,
    why,
    insight = ''
  if (wall) {
    title = '세트피스 · 수비벽'
    why = wallExplanation(wall, name(actor))
    steps.push(step(wall.start, '대기', '공이 같은 지점에 머문 동안 수비진이 골문 앞에 모였습니다.'))
    highlights.push(wall.goal, wall.ball, ...wall.points)
    insight = `벽 양 끝 선수의 간격은 약 ${metres(norm(wall.points[0], wall.points.at(-1)))}입니다. 노란 영역은 공에서 양쪽 골대로 향하는 범위입니다.`
  } else if (giveGo) {
    const one = passes[0],
      two = passes[1]
    title = '원투패스'
    why = `${name(one.from)} → ${name(one.to)} → ${name(one.from)}. ${(two.end - one.start).toFixed(1)}초 만에 공이 처음 패스한 선수에게 돌아오는 흐름입니다.`
    why += ` 보내고 다시 받은 두 위치는 약 ${metres(displacement)} 떨어져 있습니다.`
    if (one.after != null && two.after != null)
      insight = `공을 받은 순간 가장 가까운 상대까지의 거리 · ${name(one.to)} 약 ${metres(one.after)} → ${name(two.to)} 약 ${metres(two.after)}`
  } else if (turnover) {
    title = shot ? '공 탈취 후 슈팅' : passes.length ? '공 탈취 후 연결' : '소유권 전환'
    why = `${name(first.other)} 쪽에서 ${name(actor)} 쪽으로 공의 소유가 바뀐 것으로 보입니다.`
    if (group.length > 1)
      why += ` ${(last.t - first.t).toFixed(1)}초 뒤 ${shot ? '슈팅' : '패스'} 동작이 이어졌습니다.`
  } else if (wide) {
    title = '측면 전환'
    why = `${name(wide.from)}에서 ${name(wide.to)} 쪽으로 경기장 폭을 약 ${metres(Math.abs(wide.a[1] - wide.b[1]))} 가로질러 반대 측면으로 전개했습니다.`
  } else if (passes.length) {
    const p = passes.at(-1)
    title = shot ? '패스 후 슈팅' : passes.length > 1 ? '연속 패스' : p.length >= 25 ? '긴 패스' : '패스 연결'
    why = shot
      ? `${name(p.from)} → ${name(p.to)} 패스 뒤에 슈팅이 이어집니다. 도움 여부는 별도 확인이 필요합니다.`
      : `${name(p.from)} → ${name(p.to)}. 두 선수의 전달 지점은 약 ${metres(p.length)} 떨어져 있습니다.`
  } else {
    title = '골문 방향 슈팅'
    why =
      (name(actor) ? name(actor) + '의 ' : '') +
      '슈팅으로 분류된 장면입니다. 공의 이동과 골키퍼 위치를 원본에서 비교하세요.'
  }
  if (!insight && passes.length) {
    const first = passes[0],
      end = passes.at(-1)
    if (first.before != null && end.after != null)
      insight = `패스 전후 가장 가까운 상대까지의 거리 · ${name(first.from)} 약 ${metres(first.before)} → ${name(end.to)} 약 ${metres(end.after)}`
  }
  if (press) {
    const info = `${name(press.owner)} 주위 약 6m 안에서 같은 상대 ${press.opponents.length}명을 ${press.count}개 화면에 걸쳐 확인했습니다. 가장 가까운 상대는 약 ${metres(flows[0].before)} 거리였습니다.`
    steps.push(step(press.start, '근접 압박', info))
    tags.push('압박 후보')
    if (!insight) insight = info
    else insight = '상대 ' + press.opponents.length + '명 근접 · ' + insight
    if (!giveGo && !wide && !shot) title = turnover ? '압박 중 소유권 전환' : '압박 속 패스'
  }
  if (wall) tags.push('수비 ' + wall.members.length + '명')
  for (const route of flows) {
    const { from, to, start, end, a, b, length, pass } = route
    highlights.push(a, b)
    if (route === flows[0])
      steps.push(
        step(start, pass ? '패스 시작' : '전환 직전', `${name(from)} 부근의 공과 주변 수비 위치를 확인하세요.`)
      )
    steps.push(
      step(
        end,
        pass ? (giveGo && route === passes[1] ? '리턴' : '받기') : '소유 변화',
        `${name(from)} → ${name(to)} · 두 지점 사이 약 ${metres(length)} · ${(end - start).toFixed(1)}초` +
          (route.after != null ? ` · 상대와 약 ${metres(route.after)}` : '')
      )
    )
    if (pass) tags.push(metres(length))
  }
  const shotPath = []
  let shotOrigin = null
  if (shot) {
    const when = shot.contactAt ?? shot.t
    const f = at(r, ed, when)
    const anchor = foot(who(f, shot.track)) || ground(f)
    if (f?.map && anchor) {
      shotOrigin = anchor
      highlights.push(anchor)
    }
    if (touch)
      steps.push(
        step(
          when,
          '발·공 근접',
          `${name(shot.track)}의 ${touch.foot === 'R' ? '오른발' : '왼발'}과 공이 가까웠습니다. 접촉 여부는 원본을 확인하세요.`
        )
      )
    else
      steps.push(
        step(
          shot.t,
          '슈팅 지점',
          shot.reviewed
            ? '검토한 슈팅 장면입니다.'
            : '골문 방향 움직임이 시작됐습니다. 크로스 가능성도 확인하세요.'
        )
      )
    const flight =
      known(shot) - when <= 8 ? sequence(r, ed, Math.min(shot.t, when), known(shot), shot.scene) || [] : []
    for (const frame of flight) {
      const point = ground(frame)
      if (!point) continue
      highlights.push(point)
      shotPath.push({ point, t: frame.t })
    }
    const count = flight.filter((q) => q.b.length).length
    if (wall) {
      const near = shotPath.find((q) => q.t > when && wall.points.some((p) => norm(q.point, p) <= 2))
      if (near && near.t < known(shot))
        steps.push(
          step(
            near.t,
            '벽 부근',
            '화면에서 공이 수비벽 쪽으로 접근했습니다. 공이 벽을 넘었는지, 맞았는지는 영상에서 확인하세요.'
          )
        )
    }
    if (known(shot) > when)
      steps.push(
        step(
          known(shot),
          '슈팅 판독',
          count
            ? `공을 ${count}개 화면에서 관측했습니다. 공중에 뜬 공의 높이와 착지는 확인할 수 없습니다.`
            : '원본에서 공이 떠난 방향을 확인하세요.'
        )
      )
    tags.push(shot.reviewed ? '슈팅 검토' : '슈팅 후보')
  }
  if (goal) {
    steps.push(
      step(
        known(goal),
        goal.source === 'caption' ? '점수 반영' : '득점 기록',
        `${teamName(r, goal.side)} 득점 · ${goal.score?.join(' : ') || '득점 기록'} · 직전 슈팅과의 연결은 추정입니다.`
      )
    )
    tags.push('득점 기록')
  }
  const start = wall?.start ?? press?.start ?? startT
  const lastKnown = Math.max(...group.map(known))
  const end = Math.min(r.settings.end, Math.max(goal ? known(goal) : lastKnown, lastKnown) + 0.55)
  const manual = group.every((e) => e.reviewed || e.source === 'manual')
  return {
    id: first.id,
    scene: first.scene,
    kind: wall
      ? 'wall'
      : giveGo
        ? 'oneTwo'
        : turnover
          ? 'turnover'
          : wide
            ? 'switch'
            : passes.length
              ? shot
                ? 'delivery'
                : 'pass'
              : 'shot',
    title,
    why,
    insight,
    headline,
    team,
    start,
    end,
    known: lastKnown,
    lastAction: lastKnown,
    goal: !!goal,
    shot: !!shot,
    press,
    badge: wall ? '배치 추정' : manual ? '검토한 동작' : '동작 후보',
    tags,
    wall,
    flows,
    shotOrigin,
    shotPath,
    highlights,
    people: [...new Set([...flows.flatMap((p) => [p.from, p.to]), shot?.track].filter(Number.isInteger))],
    steps: steps.filter((s) => s.t <= until + 0.0001).sort((a, b) => a.t - b.t),
    eventIds: group.map((e) => e.id)
  }
}
function wallExplanation(wall, name) {
  return `정지한 공과 골문 사이에 상대 ${wall.members.length}명이 모여 수비벽을 만든 것으로 보입니다. ${name}의 접근과 수비 간격을 비교하세요.`
}

// A partial view at a live playhead can expose a wall before a shot exists.
function observedWall(r, ed, t) {
  const f = at(r, ed, t)
  if (!f || f.state !== 'play' || !f.map) return null
  const contact = f.contact?.state === 'touch' ? f.contact : null
  const who = contact?.track ?? f.owner
  const wall = wallAt(r, ed, f.t, who)
  if (!wall) return null
  return {
    id: 'wall-' + f.scene,
    kind: 'wall',
    title: '정지된 공 · 수비벽',
    badge: '배치 추정',
    headline: teamName(r, wall.team),
    why: wallExplanation(wall, idOf(ed, who)),
    scene: f.scene,
    team: wall.team,
    tags: ['수비 ' + wall.members.length + '명', '공 관측 ' + wall.samples + '장'],
    wall,
    start: wall.start,
    end: Math.min(r.settings.end, t + 2),
    lastAction: t,
    known: t,
    people: [who],
    flows: [],
    eventIds: [],
    highlights: [wall.goal, wall.ball, ...wall.points],
    shotPath: [],
    steps: [
      step(wall.start, '대기', '공이 멈춰 있고 수비진이 모여 있습니다.'),
      step(
        f.t,
        contact ? '발·공 근접' : '접근',
        contact
          ? '발목과 공이 가까웠습니다. 이후 전개는 재생하면 확인할 수 있습니다.'
          : '공 가까이 선 선수를 관측했습니다.'
      )
    ]
  }
}

export function liveWall(r, ed, t) {
  const now = at(r, ed, t)
  if (!now?.map || now.state !== 'play') return null
  // Keep the last observed setup in frame while the shot classification is
  // pending. Search only backwards. A cut, a hold or a correction breaks it.
  const start = frameIndex(r.frames, t)
  for (let i = start; i >= 0 && t - r.frames[i].t <= 1.15; i--) {
    const f = r.frames[i]
    if (
      f.scene !== now.scene ||
      !f.map ||
      f.state !== 'play' ||
      (i < start && r.frames[i + 1].t - f.t > 1.55 / r.fps)
    )
      break
    if (f.owner == null && !f.contact) continue
    const card = observedWall(r, ed, f.t)
    if (card && !overlap(r, ed, card.start, t)) return card
  }
  return null
}

function canJoin(r, ed, group, next) {
  const last = group.at(-1)
  if (
    !last.route ||
    next.type === 'turnover' ||
    next.scene !== last.scene ||
    last.side !== next.side ||
    next.track !== last.route.to ||
    known(last) > next.t + 0.0001 ||
    next.t - last.t > 5 ||
    next.t - origin(group[0]) > 10 ||
    group.length >= 4
  )
    return false
  const frames = sequence(r, ed, last.route.end, next.t, last.scene)
  if (!frames) return false
  // A single nearest-player label can flicker. Repeated possession by a
  // third player is enough to reject an uninterrupted combination.
  let other
  for (const f of frames) {
    if (f.owner === next.track || f.owner == null) {
      other = null
      continue
    }
    if (f.owner === other) return false
    other = f.owner
  }
  return true
}

// Seek back to a guaranteed break. Starting on the first recent pass would
// change its group of four and could turn a continuation into a new play.
function sequenceStart(rows, since) {
  if (!Number.isFinite(since)) return 0
  let next = null
  for (let i = rows.length - 1; i >= 0; i--) {
    const e = rows[i]
    if (['score', 'note', 'check'].includes(e.type)) continue
    if (e.t < since) {
      if (!next || next.t - e.t > 5 || next.side !== e.side || !admitted(e)) return i + 1
      if (e.type === 'turnover') return i
      if (e.type !== 'pass') return i + 1
    }
    next = e
  }
  return 0
}

export function tacticSequences(r, edits, until = Infinity, { includeHeld = false, since = -Infinity } = {}) {
  const ed = atPlayhead(edits, until)
  const reviews = new Map((ed.tacticalReviews || []).map((v) => [v.id, v]))
  const rows = events(r, ed, { includeHidden: true, until })
  const goals = new Map(
    goalTrace(r, ed, rows.filter(admitted))
      .filter((g) => g.shot)
      .map((g) => [g.shot.id, g.goal])
  )
  const result = []
  let group = []
  function flush() {
    if (!group.length) return
    if (group.at(-1).t < since) {
      group = []
      return
    }
    const goal = goals.get(group.at(-1).id)
    result.push(build(r, ed, group, goal, until))
    group = []
  }
  for (let i = sequenceStart(rows, since); i < rows.length; i++) {
    const e = rows[i]
    if (['score', 'note', 'check'].includes(e.type)) continue
    if (
      !admitted(e) ||
      !['turnover', 'pass', 'shot'].includes(e.type) ||
      overlap(r, ed, origin(e), known(e)) ||
      e.t > until + 0.0001 ||
      known(e) < e.t
    ) {
      flush()
      continue
    }
    const frame = at(r, ed, e.t)
    if (!frame || frame.state !== 'play' || (e.scene != null && frame.scene !== e.scene)) {
      flush()
      continue
    }
    const play = { ...e, scene: frame.scene }
    if (play.type !== 'shot') {
      play.route = handoff(r, ed, play)
      if (!play.route) {
        flush()
        continue
      }
      const check = reviews.get(e.id)
      if (
        play.route.pass &&
        check &&
        check.at === play.route.known &&
        check.start === play.route.start &&
        check.side === play.route.team &&
        check.scene === play.route.scene &&
        check.from === play.route.from &&
        check.to === play.route.to
      ) {
        play.route.review = check.review
        play.route.note = check.note
        if (check.review === 'hold') {
          flush()
          if (includeHeld && play.t >= since) result.push(build(r, ed, [play], null, until))
          continue
        }
      }
    }
    if (group.length && !canJoin(r, ed, group, play)) {
      // Cards are limited to four actions for playback. Preserve a real
      // continuation across that presentation boundary for style analysis.
      const last = group.at(-1)
      if (group.length >= 4 && play.route?.pass && canJoin(r, ed, [last], play))
        play.route.follows = last.route.known
      flush()
    }
    group.push(play)
    if (play.type === 'shot') flush()
  }
  flush()
  return result
}

// Instantaneous pressure is a distance check, not proof of a pressing system.
export function localShape(frame, ed) {
  if (!frame?.map || frame.state !== 'play' || frame.b?.[3] === 'flow') return null
  const carrier = who(frame, frame.owner),
    point = foot(carrier),
    team = side(ed, carrier)
  if (!point || !validSide(team) || !ground(frame) || norm(point, ground(frame)) > 3.3) return null
  const close = []
  for (const p of frame.p) {
    const location = foot(p),
      club = side(ed, p)
    if (p === carrier || !location || !validSide(club)) continue
    const d = norm(point, location)
    if (d <= (team === club ? 16 : 6)) close.push({ id: p[0], point: location, d, teammate: club === team })
  }
  const rivals = close.filter((p) => !p.teammate).sort((a, b) => a.d - b.d)
  const support = close.filter((p) => p.teammate).sort((a, b) => a.d - b.d)
  return {
    point,
    id: carrier[0],
    team,
    rivals,
    support,
    nearest: rivals[0]?.d,
    text: `${idOf(ed, carrier[0])} 주위 6m 안 상대 ${rivals.length}명 · 16m 안 동료 ${support.length}명`
  }
}

export function nearbyTactic(cards, t) {
  const active = cards.filter((card) => t >= card.start - 1.0 && t <= card.end + 0.35)
  return active.findLast((card) => t >= card.start - 0.001) ?? active[0] ?? null
}

// Camera framing is stable over a play. Only draw completed passes, runs up
// to the playhead and defenders we can still locate in this camera.
export function tacticalLayer(r, ed, t, frame, card) {
  if (!frame?.map || frame.state !== 'play') return null
  const pressure = localShape(frame, ed)
  if (
    !card ||
    card.scene !== frame.scene ||
    t < card.start - 1 ||
    t > card.end + 0.35 ||
    t > card.lastAction + 1.5
  )
    return pressure ? { pressure, people: [pressure.id] } : null
  const routes = card.flows.filter((p) => p.end <= t + 0.0001)
  const runs = []
  for (const id of card.people.slice(0, 3)) {
    const points = groundPath(r, ed, id, Math.max(t - 3.5, card.start), Math.min(t, card.lastAction), frame.scene)
    if (points.length > 1 && norm(points[0].point, points.at(-1).point) >= 1.25)
      runs.push(points.map((q) => q.point))
  }
  const defenders = []
  const nearest = pressure?.rivals[0]?.id
  const marking = card.press && t <= card.press.end + 0.6 ? card.press.opponents : nearest != null ? [nearest] : []
  for (const id of marking.slice(0, 2)) {
    if (card.people.includes(id)) continue
    const path = groundPath(r, ed, id, Math.max(card.start, t - 1.7), t, frame.scene)
    if (path.length > 2 && norm(path[0].point, path.at(-1).point) >= 1.5) defenders.push(path.map((q) => q.point))
  }
  let wall
  if (card.wall && t >= card.wall.start && t <= card.wall.at + 1.1) {
    const points = card.wall.members.map((id) => foot(who(frame, id)))
    if (points.every((p, i) => p && norm(p, card.wall.points[i]) <= 2.5)) wall = { ...card.wall, points }
  }
  return {
    wall,
    press: card.press && t <= card.press.end + 0.6 ? card.press : null,
    pressure: wall ? null : pressure,
    people: card.people,
    routes,
    runs,
    defenders: wall ? [] : defenders,
    highlights: card.highlights
  }
}

// Fixed records in the chronological simulator and movie exporter. A seek
// backwards must discard all later evidence, even in the same camera.
export function tacticalTimeline(r, ed) {
  let next = -Infinity,
    prev = Infinity,
    cards = []
  return (t) => {
    if (t < prev || t + 0.0001 >= next) {
      cards = tacticSequences(r, ed, t)
      next = nextEvidence(r, ed, t, { includeShirts: false })
    }
    prev = t
    return nearbyTactic(cards, t) || liveWall(r, atPlayhead(ed, t), t)
  }
}

// Group each continuous passage once, regardless of how many passes it
// contains. Width is invariant to switching ends and to mirroring the pitch.
export function passagePattern(card) {
  if (card.kind === 'returnPath') return '왕복 경로 · 확인 필요'
  const passes = card.flows.filter((p) => p.pass)
  if (!passes.length) return card.wall ? '수비벽 앞 세트피스' : card.kind === 'turnover' ? '소유권 전환' : '슈팅'
  const lane = ([, y]) => (y < 68 / 3 ? -1 : y > (68 * 2) / 3 ? 1 : 0)
  const a = lane(passes[0].a)
  const b = lane(passes.at(-1).b)
  if (!a) return b ? '중앙 → 측면' : '중앙 → 중앙'
  return b === a ? '같은 측면' : !b ? '측면 → 중앙' : '반대 측면'
}

export function teamPatterns(cards) {
  const teams = new Map()
  for (const c of cards) {
    const key = validSide(c.team) ? c.team : '?'
    if (!teams.has(key)) teams.set(key, { key, name: c.headline, cards: [], groups: new Map() })
    const row = teams.get(key)
    row.cards.push(c)
    const label = passagePattern(c)
    if (!row.groups.has(label)) row.groups.set(label, [])
    row.groups.get(label).push(c)
  }
  return [...teams.values()].map(({ key, name, cards, groups }) => {
    const ordered = [...groups].sort((a, b) => b[1].length - a[1].length)
    const passes = cards.filter((c) => c.flows.some((p) => p.pass))
    const summary = [
      '장면 ' + cards.length + '개',
      passes.length && '패스 포함 ' + passes.length,
      cards.some((c) => c.shot) && '슈팅 포함 ' + cards.filter((c) => c.shot).length,
      passes.some((c) => c.shot) && '패스 후 슈팅 ' + passes.filter((c) => c.shot).length
    ]
      .filter(Boolean)
      .join(' · ')
    return { key, name, cards, groups: ordered, summary }
  })
}

export function tacticText(cards) {
  const summary = teamPatterns(cards).map(
    ({ name, summary, groups }) =>
      name +
      ' · ' +
      summary +
      '\n' +
      groups.map(([pattern, list]) => pattern + ' ' + list.length + '회').join(' / ')
  )
  const details = cards
    .map((c) =>
      [
        time(c.start, true),
        c.headline,
        c.title,
        c.badge,
        c.why,
        ...(c.insight ? [c.insight] : []),
        ...c.steps.map((s) => time(s.t, true) + ' ' + s.label + ' · ' + s.why)
      ].join('\n')
    )
    .join('\n\n')
  return cards.length > 1 ? '팀별 전개 · 관측한 구간\n' + summary.join('\n') + '\n\n' + details : details
}

// Coaching uses measured samples only. A window cannot cross a replay,
// manual exclusion, missing observation or a different camera.
const laneOf = (y) => (y < 68 / 3 ? -1 : y > 136 / 3 ? 1 : 0)
const pointOnPitch = (q) => q && q[0] >= 0 && q[0] <= 105 && q[1] >= 0 && q[1] <= 68
// A one-touch layoff may have only one sampled frame of control. This is a
// separate geometric cue for review. It never produces a pass or a reception.
function ballLeg(rows) {
  if (rows.length < 3) return false
  const start = ground(rows[0]),
    end = ground(rows.at(-1))
  const distance = norm(start, end)
  if (distance < 4 || distance > 32) return false
  let length = 0
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i]
    const step = norm(ground(a), ground(b))
    if (step > 1.25 + 32 * (b.t - a.t)) return false
    length += step
  }
  return length <= 1.35 * distance
}
function returnCue(r, ed, a, b, c, confirmation, blocks) {
  const { team, id, scene, t: start } = a
  if (
    b.team !== team ||
    b.id === id ||
    c.id !== id ||
    c.team !== team ||
    b.t - start > 2.6 ||
    c.t - b.t > 2.6 ||
    c.t - start > 5
  )
    return
  // Respect both rejected and accepted transfer evidence. Reconstructing a
  // discarded machine action as a suggestion would undo the reviewer's edit.
  if (blocks.some((e) => known(e) <= confirmation.t && e.t >= start && origin(e) <= confirmation.t)) return
  const rows = sequence(r, ed, start, confirmation.t, scene)
  if (!rows || rows.some((f) => !f.map || f.ballReviewed || f.b[3] === 'air' || f.b[3] === 'flow')) return
  const i = rows.findIndex((f) => f.t === b.t),
    j = rows.findIndex((f) => f.t === c.t)
  if (i < 2 || j - i < 2) return
  const movement = rows.slice(0, j + 1)
  if (movement.some((f) => !pointOnPitch(ground(f)))) return
  const pivot = rows[i],
    other = foot(who(pivot, id))
  if (!other || norm(other, b.xy) < 4) return
  const out = ground(pivot),
    first = ground(rows[0]),
    last = ground(rows[j])
  const dot = (out[0] - first[0]) * (last[0] - out[0]) + (out[1] - first[1]) * (last[1] - out[1])
  if (dot > -0.25 * norm(out, first) * norm(last, out)) return
  if (!ballLeg(movement.slice(0, i + 1)) || !ballLeg(movement.slice(i))) return
  const run = groundPath(r, ed, id, start, c.t, scene)
  if (!run.length || movement.some((f) => side(ed, who(f, id)) !== team)) return
  const moved = norm(a.xy, c.xy)
  if (moved < 2) return
  // A single proximity to a third player is ambiguous. A second such
  // observation, or a verified touch by another player, vetoes the cue.
  const involved = [id, b.id]
  if (
    movement.filter((f) => f.owner != null && !involved.includes(f.owner)).length > 1 ||
    movement.some((f) => f.contact?.state === 'touch' && !involved.includes(f.contact.track))
  )
    return
  const at = confirmation.t
  const chain = 'T' + id + ' → T' + b.id + ' → T' + id
  return {
    id: 'movement-' + scene + '-' + start + '-' + id,
    scene,
    team,
    people: involved,
    kind: 'returnPath',
    title: '원투 움직임 후보',
    badge: '소유 확인 필요',
    headline: teamName(r, team),
    why:
      chain +
      ' 부근을 지나며 공의 방향이 바뀌었습니다. ' +
      (c.t - start).toFixed(1) +
      '초 동안 T' +
      id +
      '의 위치 차이는 ' +
      metres(moved) +
      '입니다. 연속 소유 근거가 부족해 패스 집계에서 제외합니다.',
    start,
    known: at,
    end: Math.min(at + 0.55, r.settings.end),
    flows: [],
    eventIds: [],
    shot: false,
    movement: { path: movement.map(ground), moved, elapsed: c.t - start },
    steps: [
      step(start, '출발', 'T' + id + ' 부근에서 공 이동'),
      step(b.t, '방향 전환', 'T' + b.id + ' 부근의 궤적 확인'),
      step(c.t, '복귀', 'T' + id + ' 부근으로 공이 돌아옴')
    ]
  }
}

export function movementReturns(r, edits, until = Infinity, from = r.settings.start) {
  const ed = atPlayhead(edits, until)
  const blocks = [...r.events, ...ed.patches].filter(
    (e) => ['pass', 'turnover', 'shot'].includes(e.type) && e.t >= from - 5.6
  )
  const anchors = [],
    result = []
  const first = Math.max(0, frameIndex(r.frames, from - 5.9)),
    endIndex = frameIndex(r.frames, until)
  for (let i = first; i <= endIndex; i++) {
    const raw = r.frames[i]
    if (raw.owner == null || !raw.map || raw.state !== 'play' || raw.t > until) continue
    const f = reviewedFrame(raw, ed)
    const p = who(f, f.owner),
      xy = foot(p),
      team = side(ed, p),
      ball = ground(f)
    if (!pointOnPitch(xy) || !pointOnPitch(ball) || norm(xy, ball) > 1.8 || f.b[3] === 'flow' || !validSide(team))
      continue
    const c = { id: f.owner, t: f.t, scene: f.scene, xy, team }
    while (anchors.length && (c.t - anchors[0].t > 5.5 || anchors[0].scene !== f.scene)) anchors.shift()
    const prev = anchors.at(-1)
    if (prev?.id === c.id && prev.team === c.team && c.t - prev.t <= 0.42) {
      c.repeated = !!sequence(r, ed, prev.t, c.t, c.scene)
      anchors[anchors.length - 1] = c
      continue
    }
    const a = anchors.findLast((q) => q.id === c.id)
    if (a?.repeated && c.t - a.t <= 5 && c.t >= from - 0.42) {
      let confirmation
      for (let j = i + 1; j <= endIndex && r.frames[j].t <= until && r.frames[j].t - c.t <= 0.42; j++) {
        const next = reviewedFrame(r.frames[j], ed)
        if (next.state !== 'play' || next.scene !== c.scene || (next.owner != null && next.owner !== c.id)) break
        if (!ground(next)) continue
        const near = foot(who(next, c.id))
        if (near && norm(near, ground(next)) <= 2.5) confirmation = next
        break
      }
      if (confirmation && confirmation.t >= from) {
        for (const b of anchors) {
          if (b.t <= a.t || b.id === a.id || b.team !== c.team) continue
          const cue = returnCue(r, ed, a, b, c, confirmation, blocks)
          if (cue) {
            result.push(cue)
            break
          }
        }
      }
    }
    anchors.push(c)
  }
  return result
}

// Geometric cues are private to the coaching desk. Match counters, the
// original tactical sequences and the official log keep their own meaning.
export function coachingSequences(r, ed, until = Infinity, from = r.settings.start) {
  return [...tacticSequences(r, ed, until), ...movementReturns(r, ed, until, from)].sort(
    (a, b) => a.known - b.known
  )
}
const roleTitle = (p) => (p[2] === 'keeper' ? '골키퍼' : '필드 선수')
const trackTitle = (ed, id) => {
  const p = playerOf(ed, id)
  return [p.no && '#' + p.no, p.name].filter(Boolean).join(' ') || 'T' + id
}
function present(f, ed) {
  const seen = new Map()
  if (!f?.map || f.state !== 'play') return seen
  for (const p of f.p) {
    const xy = foot(p)
    if (!pointOnPitch(xy)) continue
    const id = p[0]
    seen.set(id, {
      id,
      xy,
      side: side(ed, p),
      role: roleTitle(p),
      keeper: p[2] === 'keeper',
      label: trackTitle(ed, id)
    })
  }
  return seen
}
function ownerOf(f, people) {
  const ball = ground(f),
    p = people.get(f.owner)
  if (!p || !validSide(p.side) || !pointOnPitch(ball) || f.b[3] === 'flow' || norm(p.xy, ball) > 3.3) return null
  return p
}
function measuredRow(item, ed) {
  const frame = reviewedFrame(item, ed)
  const people = present(frame, ed)
  return { t: frame.t, frame, people, owner: ownerOf(frame, people) }
}
// Reuse the overlapping part of consecutive 8-second windows. The buffer is
// scoped to one review, bounded even for a full match, and invalidated when
// corrections or the visible shirt/name assignments change.
export function observationBuffer(fps) {
  const size = Math.min(1024, Math.ceil(fps * 8) + 2)
  const cells = []
  return (item, ed, i) => {
    const slot = i % size
    let cell = cells[slot]
    if (!cell || cell.item !== item || cell.ed !== ed)
      cell = cells[slot] = { item, ed, value: measuredRow(item, ed) }
    return cell.value
  }
}
function measuredWindow(r, ed, t, seconds = 8, read = measuredRow) {
  const i = frameIndex(r.frames, t),
    f = r.frames[i]
  if (overlap(r, ed, Math.max(f?.t ?? t, t - 1.3 / r.fps), t)) return { reason: '직접 제외한 구간', samples: [] }
  if (!f || t - f.t > 1.3 / r.fps) return { reason: '새 경기 화면 대기', samples: [] }
  if (f.state !== 'play') return { reason: states[f.state] || '경기 외 화면', samples: [] }
  if (!f.map) return { reason: '경기장 기준점 부족', samples: [] }
  const samples = []
  let previous = t
  let period = f.period
  for (let j = i; j >= 0; j--) {
    const item = r.frames[j]
    if (
      t - item.t > seconds ||
      !item.map ||
      item.state !== 'play' ||
      item.scene !== f.scene ||
      (period && item.period && period !== item.period) ||
      previous - item.t > 1.55 / r.fps ||
      overlap(r, ed, item.t, previous)
    )
      break
    samples.push(read(item, ed, j))
    period ||= item.period
    previous = item.t
  }
  return { reason: samples[0]?.people.size ? '' : '선수 위치 미확인', samples: samples.reverse() }
}
const spread = (players, axis) => {
  if (players.length < 2) return null
  const coords = players.map((p) => p.xy[axis])
  return Math.max(...coords) - Math.min(...coords)
}
const byDistance = (players, origin) =>
  players
    .filter((p) => p.id !== origin.id)
    .map((p) => ({ ...p, d: norm(origin.xy, p.xy) }))
    .sort((a, b) => a.d - b.d)
const onSide = (row, team) => [...row.people.values()].filter((p) => p.side === team)
function measurements(row, team) {
  const own = onSide(row, team),
    out = own.filter((p) => !p.keeper)
  const opponents = onSide(row, team === 'H' ? 'A' : 'H')
  const owner = row.owner
  const attack = owner?.side === team
  const defense = !!owner && !attack
  const near = owner ? byDistance(own, owner) : []
  const support = attack ? near.filter((p) => p.d <= 16) : []
  const pressing = defense ? near.filter((p) => p.d <= 6) : []
  return {
    own,
    opponents,
    out,
    owner,
    attack,
    defense,
    near,
    support,
    pressing,
    width: spread(out, 1),
    depth: spread(out, 0),
    wide: !!owner && laneOf(owner.xy[1]) !== 0
  }
}
// Use the same field players throughout the interval. Someone just entering
// the broadcast crop must not be interpreted as the team opening its shape.
function shapeTrend(samples, shape, fixedCamera) {
  const last = samples.at(-1)
  if (!last || shape.out.length < 4) return null
  const window = samples.filter((s) => last.t - s.t <= 1.6)
  const start = window[0].t,
    seconds = last.t - start
  if (seconds < 1 || window.length < 4) return null
  // Both teams can move together when the full field was independently registered in every sample.
  fixedCamera ||= window.every((s) => s.frame.overhead === true)
  function paths(players) {
    const rows = []
    for (const p of players) {
      if (p.keeper) continue
      const points = []
      for (const s of window) {
        const q = s.people.get(p.id)
        const prev = points.at(-1)
        if (!q || q.side !== p.side || q.keeper || (prev && norm(prev.xy, q.xy) > 1.25 + 12 * (s.t - prev.at)))
          break
        points.push({ at: s.t, xy: q.xy })
      }
      if (points.length !== window.length) continue
      const first = points[0].xy
      const delta = p.xy.map((v, i) => v - first[i])
      if (norm(p.xy, first) > seconds * 12 + 1) continue
      rows.push({ id: p.id, first, xy: p.xy, delta, points })
    }
    return rows
  }
  const tracks = paths(shape.out)
  if (tracks.length < 4 || tracks.length > 10) return null
  const rivals = paths(shape.opponents)
  const change = (rows, axis) =>
    spread(rows, axis) -
    spread(
      rows.map((q) => ({ xy: q.first })),
      axis
    )
  const middle = (rows, axis) => {
    const values = rows.map((p) => p.delta[axis]).sort((a, b) => a - b)
    return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
  }
  const length = change(tracks, 0),
    width = change(tracks, 1)
  const movement = [middle(tracks, 0), middle(tracks, 1)]
  const axis = Math.abs(movement[0]) > Math.abs(movement[1]) ? 0 : 1
  const shift = movement[axis]
  const count = tracks.filter((q) => q.delta[axis] * Math.sign(shift) >= 1.5).length
  const signed = (v) => (v >= 0.05 ? '+' : '') + (Math.abs(v) < 0.05 ? '0.0' : v.toFixed(1)) + 'm'
  const base =
    '최근 ' +
    seconds.toFixed(1) +
    '초 · 연속 관측 ' +
    tracks.length +
    '명 · 좌우 폭 ' +
    signed(width) +
    ' · 전후 길이 ' +
    signed(length)
  // A similar translation of the other team can equally be a camera pan.
  const distinct = fixedCamera || (rivals.length >= 3 && Math.abs(shift - middle(rivals, axis)) > 1.5)
  let title = '',
    kind = '',
    detail = base
  if (distinct && Math.abs(shift) >= 2.5 && count >= Math.ceil(tracks.length * 0.7)) {
    const direction = axis === 0 ? (shift > 0 ? '오른쪽' : '왼쪽') : shift > 0 ? '아래쪽 측면' : '위쪽 측면'
    kind = 'shift'
    title = direction + '으로 동반 이동'
    detail += ' · ' + count + '명이 ' + direction + '으로 이동'
  } else if (
    Math.abs(width) >= 5 &&
    (fixedCamera || (rivals.length >= 3 && Math.abs(width - change(rivals, 1)) > 2.5))
  ) {
    kind = 'width'
    title = width > 0 ? '좌우 폭 확대' : '좌우 폭 축소'
  } else if (
    Math.abs(length) >= 5 &&
    (fixedCamera || (rivals.length >= 3 && Math.abs(length - change(rivals, 0)) > 2.5))
  ) {
    kind = 'depth'
    title = length > 0 ? '전후 간격 확대' : '전후 간격 축소'
  }
  return { start, tracks, rivals, title, detail, length, width, kind, axis, shift }
}
function phaseOf(ctx) {
  const { reason, last, shape, card, wall } = ctx
  if (reason)
    return { title: '판단 보류', label: '관측 대기', detail: reason + ' · 위치가 확인되면 자동으로 이어집니다.' }
  const { owner, attack, defense, width, depth, support, pressing, wide, out } = shape
  const label = attack ? '공격' : defense ? '수비' : '소유 미확인'
  if (wall)
    return {
      title: wall.team === ctx.team ? '프리킥 준비' : '수비벽 형성',
      label: '배치 추정',
      detail: '정지된 공 앞에서 수비벽 ' + wall.wall.members.length + '명 관측'
    }
  if (card && (!defense || card.kind === 'turnover'))
    return { title: card.title, label: '최근 전개', detail: card.why }
  if (defense) {
    if (pressing.length >= 2 && ctx.pressure)
      return {
        label,
        title: '협력 압박 후보',
        detail: owner.label + ' 주위 6m 안에 수비수 ' + pressing.length + '명이 연속으로 접근했습니다.'
      }
    if (pressing.length)
      return {
        label,
        title: '볼 소유자 견제',
        detail: owner.label + '에 가장 가까운 ' + pressing[0].label + '까지 ' + metres(pressing[0].d)
      }
    if (out.length >= 5 && depth <= 30)
      return {
        label,
        title: '전후 간격을 좁힌 수비',
        detail: '관측한 필드 선수 ' + out.length + '명의 전후 길이 ' + metres(depth)
      }
    return {
      label,
      title: '수비 위치 확인',
      detail: owner.label + '의 볼 소유 추정 · 수비수 ' + out.length + '명 관측'
    }
  }
  if (attack)
    return {
      label,
      title: wide ? '측면 전개' : support.length >= 2 ? '중앙 짧은 패스 지원' : '중앙 전개',
      detail:
        owner.label +
        ' 주변 16m 안에 동료 ' +
        support.length +
        '명' +
        (out.length >= 4 ? ' · 관측 폭 ' + metres(width) : '')
    }
  return {
    label,
    title: last.frame.b[3] === 'air' ? '공중볼 추적' : ctx.trend?.title || '대형 관측 중',
    detail: '볼 소유를 확인할 수 없어 공격·수비 판단을 보류합니다.'
  }
}
// Distances to a finite passing lane. A suggestion is a comparison of visible
// options, never a claim that the pass would succeed or be onside.
function passingOption(shape, kind) {
  const { owner, near, opponents, attack } = shape
  if (!attack || opponents.length < 2) return null
  const [x, y] = owner.xy
  const options = []
  for (const p of near) {
    if (p.d < 3 || p.d > (kind === 'switch' ? 52 : 27) || p.keeper) continue
    const dx = p.xy[0] - x,
      dy = p.xy[1] - y
    let clearance = Infinity
    for (const rival of opponents) {
      const [a, b] = rival.xy
      const u = Math.max(0, Math.min(1, ((a - x) * dx + (b - y) * dy) / (p.d * p.d)))
      if (u < 0.06) continue
      clearance = Math.min(clearance, norm([x + u * dx, y + u * dy], rival.xy))
    }
    const gap = Math.min(...opponents.map((q) => norm(q.xy, p.xy)))
    if (clearance < 1.6 || gap < 2.4) continue
    const flank = laneOf(p.xy[1])
    const match = kind === 'switch' ? flank * laneOf(y) === -1 : kind === 'wide' ? flank !== 0 : p.d <= 16
    const score = Math.min(gap, 10) + Math.min(clearance, 5) - p.d / 6 + (match ? 5 : 0)
    options.push({ to: p, from: owner, gap, score, clearance })
  }
  return options.sort((a, b) => b.score - a.score || a.to.id - b.to.id)[0] ?? null
}
function response(ctx, plan, checks) {
  if (ctx.reason) return { title: '경기 화면 대기', detail: ctx.reason + ' 구간은 비교에서 제외합니다.' }
  const { owner, attack, defense, near, pressing, support } = ctx.shape
  const missed = checks.find((c) => c.target && c.pass === false)
  if (missed)
    return {
      title: missed.label + ' 조정',
      detail: missed.fact + ' · 노란 원까지의 이동과 주변 수비 위치를 비교하세요.'
    }
  if (ctx.wall)
    return {
      title: '수비벽 옆 공간 확인',
      detail: '공과 양쪽 골대를 잇는 범위에서 벽 바깥쪽으로 열린 각도를 비교하세요.'
    }
  if (defense && near.length) {
    if (pressing.length < 2 && near[1])
      return {
        title: '두 번째 수비수 지원',
        detail:
          near[1].label +
          '와 ' +
          owner.label +
          ' 사이 ' +
          metres(near[1].d) +
          ' · 동료가 접근할 동안 안쪽 패스 길을 막는 선택을 검토하세요.'
      }
    return {
      title: '압박 뒤 공간 확인',
      detail: near[0].label + '가 접근할 때 뒤쪽 동료가 커버할 수 있는지 확인하세요.'
    }
  }
  if (attack) {
    const option = passingOption(ctx.shape, plan?.kind)
    if (option)
      return {
        title: '패스 선택지 · ' + owner.label + ' → ' + option.to.label,
        detail:
          '연결 거리 ' +
          metres(option.to.d) +
          ' · 받을 선수와 화면에 보이는 가장 가까운 상대 간격 ' +
          metres(option.gap),
        option
      }
    if (support.length < 2)
      return {
        title: '짧은 패스 지원 확보',
        detail:
          '보이는 동료 중 16m 안에 ' +
          support.length +
          '명입니다. 볼 소유자 양옆으로 받으러 오는 움직임을 비교하세요.'
      }
    return {
      title: '다음 패스 각도 확인',
      detail: '현재 보이는 수비 위치만으로 열린 패스 길을 고르기 어렵습니다.'
    }
  }
  return {
    title: '볼 소유 확인 대기',
    detail: '소유자와 주변 선수의 위치를 함께 관측하면 다음 선택지를 제시합니다.'
  }
}

// Compare a proposed formation with the 10 visible outfield players. Model
// the team's translation and scale independently of the formation. Each
// observed player can occupy at most one slot. No shirt or role is assumed.
export function formationFit(out, plan) {
  if (plan?.kind !== 'formation') return null
  if (out.length !== 10) return { reason: '필드 선수 10명 필요 · 현재 ' + out.length + '명', slots: [] }
  const positions = out.slice().sort((a, b) => a.id - b.id)
  const length = spread(out, 0),
    width = spread(out, 1)
  if (length < 12 || width < 15) return { reason: '배치가 좁아 선을 구분하기 어렵습니다.', slots: [] }
  const left = Math.min(...out.map((p) => p.xy[0]))
  const top = Math.min(...out.map((p) => p.xy[1]))
  const slots = formationSlots(plan.formation, plan.direction, left, top, length, width)
  return assignPlayers(positions, slots)
}

export function formationSlots(formation, direction, left = 19, top = 9, length = 67, width = 50) {
  const rows = formation.split('-').map(Number)
  // A three-player line is the widest line in a WM. Keep the full
  // measured span for it, just as for a four-player line in a 4-4-2.
  const lineWidth = (n) => (n === 1 ? 0 : n === 2 ? 0.42 : n === 3 ? 0.8 : 1)
  const widest = lineWidth(Math.max(...rows))
  return rows.flatMap((n, line) => {
    const depth = line / (rows.length - 1)
    const x = left + (direction === 1 ? depth : 1 - depth) * length
    const span = lineWidth(n) / widest
    return Array.from({ length: n }, (_, i) => ({
      xy: [x, top + width * (0.5 + span * (i / Math.max(1, n - 1) - 0.5))],
      line
    }))
  })
}
function assignPlayers(positions, slots) {
  // Minimum total distance over the 2^10 sets of occupied slots.
  const total = 1 << slots.length,
    distances = positions.map((p) => slots.map((s) => norm(p.xy, s.xy)))
  const cost = new Float64Array(total).fill(Infinity),
    count = new Uint8Array(total),
    last = new Uint8Array(total)
  cost[0] = 0
  for (let mask = 1; mask < total; mask++) {
    count[mask] = count[mask >> 1] + (mask & 1)
    const d = distances[count[mask] - 1]
    for (let remaining = mask; remaining; remaining &= remaining - 1) {
      const bit = remaining & -remaining,
        i = 31 - Math.clz32(bit)
      const candidate = cost[mask ^ bit] + d[i]
      if (candidate < cost[mask]) {
        cost[mask] = candidate
        last[mask] = i
      }
    }
  }
  for (let mask = total - 1; mask;) {
    const i = last[mask],
      k = count[mask] - 1
    slots[i].p = positions[k]
    slots[i].d = distances[k][i]
    mask ^= 1 << i
  }
  const farthest = slots.reduce((a, b) => (a.d >= b.d ? a : b))
  return { slots, mean: cost[total - 1] / 10, farthest }
}

function evaluatePlan(ctx, plan, formation) {
  if (!plan) return []
  const checks = []
  const { limit, kind, at } = plan
  const { samples, shape: s, reason, card, last, wall } = ctx
  function add(label, pass, fact, target = false) {
    checks.push({ label, pass: reason ? null : pass, fact: reason || fact, target })
  }
  const wait = '해당 팀의 볼 소유 대기'
  const defending = '상대 볼 소유 대기'
  const insufficient = '보이는 필드 선수 부족'
  if (kind === 'formation') {
    const { reason, mean, farthest } = formation
    add(
      plan.formation + (plan.direction === 1 ? ' →' : ' ←') + ' · 평균 ' + limit + 'm 이내',
      reason ? null : mean <= limit,
      reason || '평균 ' + metres(mean) + ' · 최대 ' + farthest.p.label + ' ' + metres(farthest.d)
    )
  }
  if (kind === 'support') {
    const n = s.support.length
    const enough = n >= limit || s.out.length >= Math.max(4, limit + 1)
    add(
      '16m 안 동료 ' + limit + '명 이상',
      s.attack && enough ? n >= limit : null,
      !s.attack
        ? wait
        : enough
          ? n + '명 · ' + (s.support.map((p) => p.label).join(', ') || '지원 미관측')
          : insufficient
    )
  }
  if (kind === 'wide') {
    add(
      '좌우 폭 ' + limit + 'm 이상',
      s.attack && s.out.length >= 4 ? s.width >= limit : null,
      !s.attack ? wait : s.out.length < 4 ? insufficient : metres(s.width) + ' · ' + s.out.length + '명 기준'
    )
    add('바깥 1/3에서 소유', s.attack ? s.wide : null, !s.attack ? wait : s.wide ? '측면' : '중앙')
  }
  if (kind === 'compact') {
    add(
      '전후 길이 ' + limit + 'm 이하',
      s.defense && s.out.length >= 5 ? s.depth <= limit : null,
      !s.defense ? defending : s.out.length < 5 ? insufficient : metres(s.depth) + ' · ' + s.out.length + '명 기준'
    )
  }
  if (kind === 'press') {
    const enough = s.out.length >= 3 || s.pressing.length >= 2
    add(
      '첫 수비수 ' + limit + 'm 이내',
      s.defense && enough ? s.near[0].d <= limit : null,
      !s.defense ? defending : enough ? s.near[0].label + ' · ' + metres(s.near[0].d) : insufficient
    )
    add(
      '6m 안 수비수 2명 이상',
      s.defense && enough ? s.pressing.length >= 2 : null,
      !s.defense ? defending : enough ? s.pressing.length + '명' : insufficient
    )
  }
  if (kind === 'oneTwo' || kind === 'switch') {
    const passes =
      card?.flows.filter((f) => f.pass && f.start >= at && f.start >= samples[0].t && f.end <= ctx.t) || []
    const a = passes[0],
      b = passes[1]
    if (kind === 'oneTwo' && card?.movement && card.start >= at) {
      add('첫 패스 연결', null, '공 경로만 관측 · 소유 확인 필요')
      add(
        limit + '초 안에 같은 선수에게 리턴',
        null,
        '왕복 ' + card.movement.elapsed.toFixed(1) + '초 · 패스 판독 보류'
      )
      add('첫 선수 2m 이상 이동', card.movement.moved >= 2, metres(card.movement.moved))
    } else if (kind === 'oneTwo') {
      add(
        '첫 패스 연결',
        a ? true : null,
        a ? 'T' + a.from + ' → T' + a.to + ' · ' + metres(a.length) : '패스 판독 대기'
      )
      const returned = b && b.from === a.to && b.to === a.from && b.start >= a.end - 0.001
      add(
        limit + '초 안에 같은 선수에게 리턴',
        b ? returned && b.end - a.start <= limit : null,
        !b ? '두 번째 패스 대기' : returned ? (b.end - a.start).toFixed(1) + '초' : '다른 선수에게 연결'
      )
      const run = returned ? groundPath(ctx.r, ctx.ed, a.from, a.start, b.end, a.scene) : []
      const moved = run.length > 1 ? norm(run[0].point, run.at(-1).point) : null
      add(
        '패스 후 2m 이상 이동',
        moved != null ? moved >= 2 : null,
        moved == null ? '리턴 전후 연속 위치 필요' : metres(moved)
      )
    } else {
      const crossed = passes.find(
        (p) => laneOf(p.a[1]) * laneOf(p.b[1]) === -1 && Math.abs(p.b[1] - p.a[1]) >= limit
      )
      const test = crossed || passes.at(-1)
      add(
        '반대 측면까지 연결',
        test ? laneOf(test.a[1]) * laneOf(test.b[1]) === -1 : null,
        test ? passagePattern({ flows: [test] }) : '패스 판독 대기'
      )
      const width = test ? Math.abs(test.b[1] - test.a[1]) : null
      add('한 번에 폭 ' + limit + 'm 이상', test ? width >= limit : null, test ? metres(width) : '패스 판독 대기')
    }
  }
  if (kind === 'restart') {
    const kick = card?.wall ? card : wall?.team === ctx.team ? wall : null
    const ready = kick && kick.start >= at && kick.start >= samples[0].t
    add(
      '정지한 공과 수비벽',
      ready ? true : null,
      ready ? '수비벽 ' + kick.wall.members.length + '명' : '계획 적용 이후 준비 장면 대기'
    )
    const duration = ready && kick.shot ? kick.wall.at - kick.start : null
    add(
      limit + '초 안에 슈팅',
      duration !== null ? duration <= limit : null,
      duration !== null ? duration.toFixed(1) + '초 · 슈팅 후보' : '슈팅 판독 대기'
    )
  }
  if (plan.route) {
    const { scene, from, to } = plan.route
    const same = scene === last?.frame.scene
    const actual =
      same &&
      card?.flows.find(
        (p) =>
          p.pass &&
          p.scene === scene &&
          p.team === ctx.team &&
          p.start >= at &&
          p.start >= samples[0].t &&
          p.from === from &&
          p.end <= ctx.t
      )
    add(
      '지시한 패스 T' + from + ' → T' + to,
      actual ? actual.to === to : null,
      !same
        ? '같은 장면에서만 비교'
        : actual
          ? '관측 T' + from + ' → T' + actual.to
          : 'T' + from + '의 패스 판독 대기'
    )
  }
  for (const target of plan.targets) {
    const p = target.scene === last?.frame.scene && last.people.get(target.id)
    const dist = p && p.side === ctx.team ? norm(p.xy, [target.x, target.y]) : null
    add(
      (p?.label || 'T' + target.id) + ' 목표 위치',
      dist == null ? null : dist <= plan.radius,
      dist == null ? '같은 장면의 선수 위치 필요' : '차이 ' + metres(dist) + ' · 허용 ' + plan.radius + 'm',
      true
    )
  }
  return checks
}

export function comparePlan(ctx, plan) {
  const formation = formationFit(ctx.shape.out, plan)
  const checks = evaluatePlan(ctx, plan, formation)
  const passed = checks.filter((c) => c.pass === true).length
  const failed = checks.filter((c) => c.pass === false).length
  const pending = checks.length - passed - failed
  const status = !plan ? 'none' : failed ? 'adjust' : pending ? (passed ? 'partial' : 'wait') : 'met'
  const title = {
    none: '계획 미설정',
    met: '기준 충족',
    adjust: '조정 필요',
    partial: '일부 확인',
    wait: '판단 보류'
  }[status]
  return { checks, passed, failed, pending, status, title, formation }
}

export function observedMoment(r, edits, t, team, knownCards, read) {
  const ed = atPlayhead(edits, t)
  const { samples, reason } = measuredWindow(r, ed, t, 8, read)
  const last = samples.at(-1)
  const shape = measurements(last || { people: new Map(), owner: null }, team)
  const cards = knownCards ?? coachingSequences(r, ed, t, t - 2.5)
  const card = reason
    ? null
    : (cards.findLast(
        (c) =>
          c.team === team &&
          c.scene === last.frame.scene &&
          c.known <= t &&
          c.start >= samples[0].t &&
          t - c.known <= 2.5 &&
          c.start <= t
      ) ?? null)
  const wall = !reason && !card && last.frame.b.length ? liveWall(r, ed, t) : null
  const plan = planAt(ed, team, t)
  const pressure =
    shape.defense &&
    shape.pressing.length >= 2 &&
    pressureLead(r, ed, { start: last.t, from: shape.owner.id, scene: last.frame.scene })
  return { r, ed, t, team, samples, last, shape, reason, card, wall, pressure, plan }
}

export function coachingMoment(r, edits, t, team, knownCards, read) {
  const ctx = observedMoment(r, edits, t, team, knownCards, read)
  const { samples, last, shape, card, wall, plan } = ctx
  ctx.trend = shapeTrend(samples, shape, r.projection?.method === 'tripod' || last?.frame.calibrated)
  const phase = phaseOf(ctx)
  const comparison = comparePlan(ctx, plan)
  const advice = coachingAdvice(ctx, plan, comparison)
  const suggested =
    card?.kind === 'oneTwo' || card?.movement
      ? 'oneTwo'
      : card?.kind === 'switch'
        ? 'switch'
        : card?.wall || wall?.team === team
          ? 'restart'
          : shape.defense
            ? shape.pressing.length
              ? 'press'
              : 'compact'
            : shape.wide
              ? 'wide'
              : 'support'
  return { ...ctx, phase, comparison, advice, suggested }
}

export function planDraft(moment, kind = moment.plan?.kind ?? moment.suggested) {
  const old = moment.plan
  const { team, t } = moment
  return {
    side: team,
    at: t,
    kind,
    limit: old?.kind === kind ? old.limit : planKinds[kind].initial,
    ...(passPlans.includes(kind) && old?.route && old.route.scene === moment.last?.frame.scene
      ? { route: { ...old.route } }
      : {}),
    ...(kind === 'formation'
      ? { formation: old?.formation ?? formations[0], direction: old?.direction ?? 1 }
      : {}),
    radius: old?.radius ?? 4,
    note: old?.note || '',
    targets: (old?.targets || []).filter((q) => q.scene === moment.last?.frame.scene).map((q) => ({ ...q }))
  }
}

export function coachingAdvice(ctx, plan, comparison) {
  const { shape: s } = ctx
  const missed = comparison.checks.some((c) => c.target && c.pass === false)
  if (comparison.failed && !missed && !ctx.reason) {
    if (plan.kind === 'compact' && s.defense && s.depth > plan.limit) {
      const ordered = s.out.slice().sort((a, b) => a.xy[0] - b.xy[0])
      return {
        title: '앞뒤 간격 ' + metres(s.depth - plan.limit) + ' 줄여 보기',
        detail:
          ordered[0].label +
          '와 ' +
          ordered.at(-1).label +
          '의 전후 거리가 ' +
          metres(s.depth) +
          '입니다. 두 선수 중 누가 안으로 좁혀야 할지 주변 커버와 함께 확인하세요.'
      }
    }
    if (plan.kind === 'wide' && s.attack && s.out.length >= 4 && s.width < plan.limit)
      return {
        title: '좌우 폭 ' + metres(plan.limit - s.width) + ' 더 확보하기',
        detail: '볼 반대쪽 동료가 터치라인 쪽으로 벌어질 수 있는지 확인하세요.'
      }
    if (plan.kind === 'support' && s.attack && s.support.length < plan.limit) {
      const helper = s.near.find((p) => !p.keeper && p.d > 16)
      if (helper)
        return {
          title: helper.label + '의 지원 거리 좁히기',
          detail:
            '소유자까지 ' +
            metres(helper.d) +
            '입니다. 약 ' +
            metres(helper.d - 16) +
            ' 더 접근하면 16m 범위에 들어옵니다.'
        }
    }
    if (plan.kind === 'press' && s.defense && s.near[0]?.d > plan.limit)
      return {
        title: s.near[0].label + '의 압박 시작 위치 검토',
        detail:
          '현재 첫 수비수의 거리는 ' +
          metres(s.near[0].d) +
          '입니다. 목표까지 ' +
          metres(s.near[0].d - plan.limit) +
          '를 줄이면서 뒤쪽 지원이 가능한지 보세요.'
      }
  }
  const slot = comparison.formation?.farthest
  if (slot && !ctx.reason && !missed) {
    return {
      title: slot.p.label + '의 간격 검토',
      detail:
        '선택한 대형에서 가장 가까운 배치로 짝지었을 때 ' +
        slot.p.label +
        '의 차이가 ' +
        metres(slot.d) +
        '로 가장 큽니다. 빈자리로 이동하면 주변 간격이 어떻게 바뀌는지 확인하세요.'
    }
  }
  return response(ctx, plan, comparison.checks)
}

// Index once per open match. A streaming record appends to the very same
// frame array. No positions or inferred identities are copied into storage.
export function trackIndex() {
  let source,
    through = 0
  const byPlayer = new Map()
  return (r, until) => {
    if (source !== r.frames || through > r.frames.length) {
      byPlayer.clear()
      through = 0
      source = r.frames
    }
    while (through < source.length && source[through].t <= until) {
      const f = source[through]
      if (f.state === 'play')
        for (const p of f.p) {
          if (p[2] === 'ref') continue
          if (!byPlayer.has(p[0])) byPlayer.set(p[0], [])
          byPlayer.get(p[0]).push(through)
        }
      through++
    }
    return byPlayer
  }
}

function samePlayer(ed, id, team) {
  const linked = playerOf(ed, id)
  const ids = new Set([id])
  if (linked.side !== team || !linked.no) return ids
  for (const [n, other] of Object.entries(ed.players)) {
    if (other.no !== linked.no || other.side !== team) continue
    if (other.name && linked.name && other.name.trim() !== linked.name.trim()) continue
    ids.add(Number(n))
  }
  return ids
}
function lastAppearance(ctx, id, scene, tracks) {
  const { r, ed, t, team } = ctx
  const indices = tracks.get(id)
  if (!indices) return null
  let lo = 0,
    hi = indices.length
  while (lo < hi) {
    const i = (hi + lo) >> 1
    if (r.frames[indices[i]].t <= t) lo = i + 1
    else hi = i
  }
  for (let i = lo - 1; i >= 0; i--) {
    const f = r.frames[indices[i]]
    if (!f.map || (scene != null && f.scene !== scene) || overlap(r, ed, f.t, f.t)) continue
    const p = who(f, id)
    if (!pointOnPitch(foot(p)) || side(ed, p) !== team) continue
    return { id, scene: f.scene, at: f.t, label: trackTitle(ed, id), role: roleTitle(p), xy: foot(p), side: team }
  }
  return null
}

// A broadcast cut can remove a player before the analyst opens the player
// tab. Keep earlier participants selectable without extrapolating positions.
export function pastParticipants(ctx, cards, index = trackIndex()) {
  const { r, ed, t, team } = ctx
  const tracks = index(r, t)
  const included = new Set(ctx.shape.own.map((p) => p.id))
  const rows = []
  const add = (id, scene) => {
    if (id == null || included.has(id)) return
    const p = lastAppearance(ctx, id, scene, tracks)
    if (!p) return
    included.add(id)
    rows.push(p)
  }
  for (const n of ed.reviews || []) if (n.side === team && n.at <= t) add(n.track, n.scene)
  for (const [id, p] of Object.entries(ed.players)) if (p.side === team) add(+id)
  const plays = new Map([...r.events, ...ed.patches].map((p) => [p.id, p]))
  for (let i = cards.length - 1; i >= 0; i--) {
    const card = cards[i]
    if (card.known > t) continue
    if (card.movement && card.team === team) for (const id of card.people) add(id, card.scene)
    for (const flow of card.flows) {
      add(flow.from, flow.scene)
      add(flow.to, flow.scene)
    }
    if (card.shot && card.team === team) add(plays.get(card.eventIds.at(-1))?.track, card.scene)
  }
  return rows.sort((a, b) => b.at - a.at || a.id - b.id)
}
export function playerFeatures(ctx, id, cards, index = trackIndex(), scene = ctx.last?.frame.scene) {
  const { r, ed, t, team, last } = ctx
  if (id == null) return null
  const tracks = index(r, t)
  const onPitch = scene === last?.frame.scene && last?.people.get(id)?.side === team
  const subject = onPitch ? { ...last.people.get(id), scene, at: last.t } : lastAppearance(ctx, id, scene, tracks)
  if (!subject || subject.side !== team) return null
  const ids = samePlayer(ed, id, team)
  const rows = []
  const zones = [0, 0, 0]
  let visible = 0,
    held = 0,
    marked = 0,
    flank = 0,
    distance = 0,
    tracked = 0,
    defending = 0,
    contest = 0
  const linked = new Set()
  const within = (track, scene) => ids.has(track) && (ids.size > 1 || subject.scene === scene)
  const used = new Set()
  for (const track of ids) {
    let previous, anchor
    for (const i of tracks.get(track) || []) {
      const raw = r.frames[i]
      if (raw.t > t) break
      if (!within(track, raw.scene) || used.has(i) || overlap(r, ed, raw.t, raw.t)) continue
      const f = reviewedFrame(raw, ed)
      const p = who(f, track),
        xy = foot(p)
      if (!f.map || !pointOnPitch(xy) || side(ed, p) !== team) continue
      used.add(i)
      linked.add(track)
      const touch = f.owner === track && ground(f) && f.b[3] !== 'flow' && norm(xy, ground(f)) <= 3.3
      const shape = f.owner != null && f.b[3] !== 'flow' ? localShape(f, ed) : null
      if (touch) {
        held++
        if (shape?.rivals.length && shape.nearest <= 3) marked++
      }
      if (shape && shape.team !== team) {
        defending++
        if (shape.rivals.some((v) => v.id === track)) contest++
      }
      visible++
      zones[1 + laneOf(xy[1])]++
      if (laneOf(xy[1])) flank++
      const dt = previous ? f.t - previous.t : Infinity
      const contiguous =
        previous &&
        i === previous.i + 1 &&
        f.scene === previous.scene &&
        dt <= 1.55 / r.fps &&
        !overlap(r, ed, previous.t, f.t) &&
        norm(previous.xy, xy) <= 1.25 + 12 * dt
      const current = { i, scene: f.scene, t: f.t, xy }
      if (!contiguous) anchor = current
      if (f.t - anchor.t >= 0.45) {
        const d = norm(anchor.xy, xy)
        if (d <= 12 * (f.t - anchor.t) + 1) {
          tracked += f.t - anchor.t
          if (d >= 0.65) distance += d
        }
        anchor = current
      }
      previous = current
    }
  }
  let passes = 0,
    received = 0,
    shots = 0,
    short = 0,
    recoveries = 0,
    losses = 0
  for (const c of cards ?? coachingSequences(r, ed, t)) {
    if (c.known > t) continue
    if (c.movement && c.team === team && c.people.some((track) => within(track, c.scene))) {
      rows.push({ t: c.start, known: c.known, label: c.title, detail: '공의 왕복 경로 · 소유 확인 필요' })
    }
    for (const flow of c.flows) {
      if (flow.end > t) continue
      if (flow.pass && flow.team === team) {
        if (within(flow.from, flow.scene)) {
          passes++
          if (flow.length <= 16) short++
          rows.push({ t: flow.start, known: flow.known, label: '패스 → T' + flow.to, detail: metres(flow.length) })
        }
        if (within(flow.to, flow.scene)) {
          received++
          rows.push({
            t: flow.end,
            known: flow.known,
            label: 'T' + flow.from + '에게서 받기',
            detail: metres(flow.length)
          })
        }
      } else if (!flow.pass) {
        if (flow.team === team && within(flow.to, flow.scene)) {
          recoveries++
          rows.push({ t: flow.end, known: flow.known, label: '소유 회복 후보', detail: 'T' + flow.to })
        } else if (flow.team !== team && within(flow.from, flow.scene)) {
          losses++
          rows.push({ t: flow.start, known: flow.known, label: '소유 상실 후보', detail: 'T' + flow.from })
        }
      }
    }
    if (c.shot && c.team === team) {
      const lastId = c.eventIds.at(-1)
      const shot = ed.patches.find((e) => e.id === lastId) || r.events.find((e) => e.id === lastId)
      if (shot?.type === 'shot' && within(shot.track, c.scene)) {
        shots++
        rows.push({ t: shot.t, known: known(shot), label: '슈팅 후보', detail: 'T' + shot.track })
      }
    }
  }
  const details = []
  if (visible >= r.fps) {
    const pct = Math.round((flank * 100) / visible)
    details.push('위치가 보인 ' + visible + '장 중 ' + pct + '%가 측면, ' + (100 - pct) + '%가 중앙입니다.')
  }
  if (passes) details.push('전달 ' + passes + '회 중 16m 이하 패스가 ' + short + '회입니다.')
  if (held >= 3) details.push('소유 추정 ' + held + '장 중 ' + marked + '장에서 3m 안에 상대가 보였습니다.')
  if (defending >= 3)
    details.push('상대 소유자 위치가 확인된 ' + defending + '장 중 ' + contest + '장에서 6m 안으로 접근했습니다.')
  if (!details.length) details.push('위치·소유 관측이 더 모이면 움직임의 특징이 나타납니다.')
  // A short trace is drawn only through uninterrupted, physically plausible samples.
  const trace = []
  for (let i = ctx.samples.length - 1; onPitch && i >= 0; i--) {
    const f = ctx.samples[i],
      q = f.people.get(id),
      next = trace[0]
    if (!q || q.side !== team || (next && norm(q.xy, next.xy) > 1.25 + 12 * (next.t - f.t))) break
    trace.unshift({ t: f.t, xy: q.xy })
  }
  return {
    subject,
    onPitch,
    zones,
    tracks: [...linked],
    visible,
    held,
    marked,
    flank,
    passes,
    received,
    short,
    shots,
    recoveries,
    losses,
    details,
    trace,
    distance: tracked >= 1 ? distance : null,
    tracked,
    rows: rows.sort((a, b) => b.t - a.t)
  }
}

// Re-evaluate with the evidence available at every checkpoint. In particular,
// a return pass learned at 19.67 s must not be backfilled at the 19.5 s sample.
export function planHistory(r, ed, team, t, start, step = 1) {
  const rows = []
  for (let n = 0; n < 30; n++) {
    const at = t - n * step
    if (at < Math.max(start, r.settings.start) || !(step > 0)) break
    const plan = planAt(ed, team, at)
    if (!plan) break
    const point = coachingMoment(r, ed, at, team)
    rows.push({
      at,
      status: point.comparison.status,
      title: point.comparison.title,
      kind: plan.kind,
      phase: point.phase.title,
      detail: point.comparison.checks.map((c) => c.label + ' · ' + c.fact).join(' / ')
    })
  }
  return rows.reverse()
}

// The audit has two clocks. Shape is sampled at regular intervals, while
// passing and restart criteria are evaluated when a play becomes knowable.
// A clock tick without evidence is never a failed action.
export function planAudit(r, ed, plan, until = Infinity) {
  const { side, at, kind } = plan
  const next =
    ed.plans?.filter((p) => p.side === side && p.at > at).reduce((end, p) => Math.min(end, p.at), Infinity) ??
    Infinity
  const end = Math.min(next, until, r.settings.end, r.complete === false ? (r.frames.at(-1)?.t ?? at) : Infinity)
  const action = ['oneTwo', 'switch', 'restart'].includes(kind)
  const step = action ? null : Math.max(1, Math.ceil((end - at) / 240))
  const unit = action
    ? kind === 'restart'
      ? '슈팅 판독 시점'
      : '연결 판독 시점'
    : step + '초 간격 표본' + (plan.route ? '과 패스 판독 시점' : '')
  const times = new Set()
  const rows = []
  const allowed = (time) => at <= time && time <= end && time < next
  if (action || plan.route) {
    const type = kind === 'restart' ? 'shot' : 'pass'
    for (const e of events(r, atPlayhead(ed, end), { includeHidden: true, until: end })) {
      if (e.type === type && admitted(e) && e.side === side && origin(e) >= at && allowed(known(e)))
        times.add(known(e))
    }
    if (kind === 'oneTwo') {
      for (const c of movementReturns(r, ed, end, at)) {
        if (c.team === side && c.start >= at && allowed(c.known)) times.add(c.known)
      }
    }
  }
  if (!action) {
    for (let i = 0; i <= 240 && allowed(at + i * step); i++) times.add(at + i * step)
  }
  for (const time of [...times].sort((a, b) => a - b)) {
    // For shape plans the spatial checks have no dependence on event labels.
    const point = coachingMoment(r, ed, time, side, action || plan.route ? undefined : [])
    const result = point.comparison
    const checks = result.checks
    const focus = checks.filter((c) =>
      result.failed ? c.pass === false : result.pending ? c.pass === null : true
    )
    const detail = [...new Set(focus.map((c) => c.label + ' · ' + c.fact))].join(' / ')
    rows.push({ at: time, status: result.status, title: result.title, detail })
  }
  const met = rows.filter((p) => p.status === 'met').length
  const adjust = rows.filter((p) => p.status === 'adjust').length
  const pending = rows.length - met - adjust
  const summary = '충족 ' + met + ' · 조정 ' + adjust + ' · 미판정 ' + pending
  return { plan, end, rows, unit, met, adjust, pending, summary }
}

// Sample at two instants per second. Keep individual observations so a
// rewind cannot expose the end of a run which hasn't happened yet.
export function teamMovementReview(r, edits, team) {
  let through = 0,
    bucket = -1
  const observed = []
  return (until = Infinity) => {
    while (through < r.frames.length && r.frames[through].t <= until) {
      const f = r.frames[through++]
      const tick = Math.floor((f.t - r.settings.start) * 2 + 0.00001)
      if (tick === bucket) continue
      bucket = tick
      if (f.state !== 'play' || !f.map) continue
      const ed = atPlayhead(edits, f.t)
      const { samples, reason } = measuredWindow(r, ed, f.t, 1.6)
      if (reason) continue
      const shape = measurements(samples.at(-1), team)
      const press =
        shape.defense &&
        shape.pressing.length >= 2 &&
        pressureLead(r, ed, { start: f.t, from: shape.owner.id, scene: f.scene })
      const trend = press ? null : shapeTrend(samples, shape, r.projection?.method === 'tripod' || f.calibrated)
      if (!press && !trend?.title) continue
      observed.push({
        scene: f.scene,
        team,
        tick,
        known: f.t,
        start: press ? press.start : trend.start,
        title: press ? '협력 압박 후보' : trend.title,
        press: !!press,
        ids: press ? press.opponents : trend.tracks.map((q) => q.id),
        badge: press ? 'T' + press.owner + ' 주위 ' + press.opponents.length + '명 · 6m 이내' : trend.detail
      })
    }
    const groups = []
    for (const q of observed) {
      if (q.known > until) break
      const prev = groups.at(-1)
      if (
        prev &&
        q.title === prev.title &&
        q.scene === prev.scene &&
        q.tick === prev.tick + 1 &&
        q.start <= prev.end &&
        q.ids.filter((id) => prev.ids.includes(id)).length >= (q.press ? 2 : 3)
      ) {
        Object.assign(prev, {
          tick: q.tick,
          ids: q.ids,
          known: q.known,
          end: q.known,
          badge: q.badge,
          count: prev.count + 1
        })
      } else groups.push({ ...q, id: 'team-' + team + '-' + q.tick, count: 1, end: q.known })
    }
    return groups.filter((g) => g.press || g.count >= 2)
  }
}

// Playing principles and shape are independent. An attacking 3-2-5 can
// resemble a historic shape without sharing the same defensive assignments.
// The sources describe the principles. The thresholds below are our own
// conservative screening rules for short excerpts, not published metrics.
export const tacticalSources = {
  wing: {
    url: 'https://www.fifatrainingcentre.com/en/game/game-insights/using-wide-areas.php',
    label: 'FIFA · 측면 활용'
  },
  escape: {
    url: 'https://www.fifatrainingcentre.com/en/game/game-analysis/transition-to-attacking/passing-the-press.php',
    label: 'FIFA · 패스로 압박 벗어나기'
  },
  formations: {
    label: 'Frontiers · 축구 포메이션 연구 종합',
    url: 'https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2024.1512386/full'
  },
  combo: {
    label: 'FIFA · 좁은 공간의 원투패스',
    url: 'https://www.fifatrainingcentre.com/en/practice/talent-coach-programme/create-and-finish/1v1plus-2-small-sided-game-wall-passes-in-tight-spaces.php'
  },
  sweep: {
    label: 'UEFA · 에레라의 인테르',
    url: 'https://www.uefa.com/uefachampionsleague/news/0231-0e94dd0ff999-827e03392bff-1000--in-profile-helenio-herrera/'
  },
  total: {
    label: 'FIFA · 미헬스의 네덜란드',
    url: 'https://inside.fifa.com/news/the-watchmaker-behind-the-clockwork-oranje'
  },
  switch: {
    label: 'FIFA · 공격 방향 전환',
    url: 'https://www.fifatrainingcentre.com/en/game/game-analysis/in-possession/switch-of-play.php'
  },
  direct: {
    label: 'FIFA · 수비 뒤로 보내는 패스',
    url: 'https://www.fifatrainingcentre.com/en/game/game-insights/balls-in-behind-the-defence.php'
  },
  counter: {
    label: 'FIFA · 역습',
    url: 'https://www.fifatrainingcentre.com/en/game/game-analysis/transition-to-attacking/the-counter-attack.php'
  },
  low: {
    label: 'Coaches’ Voice · 로 블록',
    url: 'https://learning.coachesvoice.com/cv/low-block-football-tactics-explained-simeone-dyche-mourinho/'
  },
  mid: {
    label: 'Coaches’ Voice · 미들 블록',
    url: 'https://learning.coachesvoice.com/cv/mid-block-football-tactics-explained/'
  },
  tiki: {
    label: 'UEFA · 2008–12 바르셀로나',
    url: 'https://www.uefa.com/uefachampionsleague/news/0253-0d7ff5460779-90f1672a7e36-1000--the-greatest-teams-of-all-time-barcelona-2008-12/'
  },
  positional: {
    label: 'Coaches’ Voice · 포지셔널 플레이',
    url: 'https://learning.coachesvoice.com/cv/positional-play-football-tactics-explained-guardiola-cruyff-manchester-city/'
  },
  lanes: {
    label: 'Coaches’ Voice · 하프스페이스',
    url: 'https://learning.coachesvoice.com/cv/half-spaces-football-tactics-explained/'
  },
  high: {
    label: 'FIFA · 전방 압박',
    url: 'https://www.fifatrainingcentre.com/en/game/game-analysis/out-of-possession/high-press.php'
  },
  overload: {
    label: 'UEFA · 2025/26 챔피언스리그 측면 수적 우위',
    url: 'https://www.uefa.com/uefachampionsleague/news/02a3-20311ad74512-782f513c90a8-1000--/'
  },
  world: {
    label: 'FIFA · 2026 월드컵 재압박과 골키퍼의 배급',
    url: 'https://www.fifatrainingcentre.com/en/fifa-world-cup-2026/group-stage-review.php'
  },
  three: {
    label: 'FIFA · 2026 월드컵 후방 3인 전개',
    url: 'https://www.fifatrainingcentre.com/en/fifa-world-cup-2026/building-up-in-a-back-three-and-exploiting-inside-channels.php'
  }
}
function profile(era, title, example, description, source, plan) {
  return { era, title, example, description, source, plan }
}
export const tacticalStyles = {
  wing: profile(
    '고전',
    '측면 연계',
    '같은 측면에서 연결',
    '같은 측면에서 패스를 주고받은 뒤 다른 동료가 연결을 지원합니다. 한 차례의 측면 연계로 경기 전체의 공격 성향을 판단하기는 어렵습니다.',
    'wing',
    'wide'
  ),
  giveGo: profile(
    '고전',
    '패스 앤 무브',
    '원투 연계',
    '패스를 준 선수가 곧바로 새 공간으로 움직여 공을 돌려받습니다. 한 번의 연계로도 확인할 수 있습니다.',
    'combo',
    'oneTwo'
  ),
  catenaccio: profile(
    '고전',
    '카테나초',
    '1960년대 인테르',
    '수비수가 상대를 따라갈 때 한 명이 뒤에 남아 뒷공간을 지킵니다. 영상으로는 밀착 이동을 볼 수 있지만 전담 마크 지시까지 확인하기는 어렵습니다.',
    'sweep',
    'compact'
  ),
  total: profile(
    '고전',
    '토털 풋볼',
    '1974년 네덜란드',
    '한 선수가 자리를 비우면 동료가 그 공간을 메웁니다. 두 선수의 위치 교환은 이 원리의 한 단서입니다.',
    'total'
  ),
  counter: profile(
    '고전',
    '빠른 역습',
    '공을 되찾은 직후',
    '공을 빼앗은 지점부터 상대가 다시 정렬하기 전에 골문 쪽으로 빠르게 전진하는지 봅니다.',
    'counter'
  ),
  direct: profile(
    '고전',
    '직선적인 롱패스',
    '직접 전개',
    '긴 전진 패스 한 번으로 거리를 좁힙니다. 공의 높이나 수비선 돌파 성공까지는 판정하지 않습니다.',
    'direct'
  ),
  switch: profile(
    '고전',
    '반대 측면 전환',
    '측면에서 반대편으로',
    '한쪽으로 쏠린 수비를 피해 반대쪽 공간을 쓰는 전개입니다. 양쪽 측면을 잇는 패스와 받는 쪽의 여유를 봅니다.',
    'switch',
    'switch'
  ),
  low: profile(
    '고전',
    '로 블록',
    '낮은 지역 수비',
    '자기 골문 근처에서 여러 선수가 전후 간격을 줄이고 공 뒤에 모입니다. 수비 인원과 위치가 함께 보여야 합니다.',
    'low',
    'compact'
  ),
  mid: profile(
    '현대',
    '미들 블록',
    '중앙 지역 수비',
    '중앙 지역에 수비 대형을 갖추고 상대의 전진을 기다립니다. 낮게 물러선 수비와는 대형의 높이로 구별합니다.',
    'mid',
    'compact'
  ),
  escape: profile(
    '현대',
    '패스로 압박 탈출',
    '공 주위 압박 완화',
    '상대가 붙었을 때 더 여유로운 동료에게 연결합니다. 보내고 받은 순간 주변에서 관측된 가장 가까운 상대와의 거리를 비교합니다.',
    'escape',
    'support'
  ),
  tiki: profile(
    '현대',
    '티키타카',
    '2008–12 바르셀로나',
    '여러 명이 짧고 빠른 패스를 연속으로 주고받으며 점유를 이어갑니다. 반복 횟수와 참여 인원을 함께 봅니다.',
    'tiki',
    'support'
  ),
  positional: profile(
    '현대',
    '포지셔널 플레이',
    '다섯 통로 점유',
    '양 측면, 두 안쪽 통로와 중앙에 폭과 깊이를 확보해 패스 길을 만듭니다. 이 비교는 공간 점유와 지원만 다룹니다.',
    'positional',
    'wide'
  ),
  high: profile(
    '현대',
    '전방 압박',
    '상대 진영에서 방해',
    '상대 골문에 가까운 곳에서 여럿이 공을 압박하고 뒤쪽 라인도 따라 올라갑니다. 압박 위치를 확인해야 합니다.',
    'high',
    'press'
  ),
  counterpress: profile(
    '최근',
    '게겐프레싱',
    '2026 월드컵 · 즉시 재압박',
    '공을 잃자마자 여러 선수가 새 볼 소유자와의 거리를 좁힙니다. 수비 지역에 관계없이 공을 잃은 시점이 핵심입니다.',
    'world',
    'press'
  ),
  overload: profile(
    '최근',
    '측면 수적 우위',
    '2025/26 챔피언스리그',
    '공이 있는 측면에 동료들이 모여 상대보다 많은 패스 선택지를 만듭니다. 화면 밖의 수비수는 셀 수 없습니다.',
    'overload',
    'support'
  ),
  backThree: profile(
    '최근',
    '후방 3인 빌드업',
    '2026 월드컵 · 첫 전개',
    '자기 진영에서 세 선수가 첫 줄에 폭을 갖추고 공을 전개합니다. 경기 시작 때의 수비수 수는 알 수 없습니다.',
    'three'
  ),
  keeper: profile(
    '최근',
    '골키퍼 참여 빌드업',
    '2026 월드컵 · 후방 연결',
    '골키퍼가 후방 패스에 참여해 동료에게 연결하는지 봅니다. 짧은 선택지와 반대편 공간을 비교해 보세요.',
    'world',
    'support'
  ),
  rest: profile(
    '최근',
    '3+2 잔류 수비',
    '2026 월드컵 · 역습 대비',
    '공격하는 동안 공 뒤에 세 명과 그 앞 두 명을 두어 상대의 역습에 대비합니다. 두 줄과 공의 상대 위치를 함께 봅니다.',
    'world'
  )
}

export function nearestFormations(out, direction = 0) {
  if (out.length !== 10)
    return { reason: '필드 선수 10명이 필요합니다. 현재 ' + out.length + '명 관측', choices: [] }
  const choices = []
  for (const formation of formations) {
    const symmetric = formation.split('-').reverse().join('-') === formation
    let best
    for (const d of direction ? [direction] : symmetric ? [1] : [1, -1]) {
      const fit = formationFit(out, { kind: 'formation', formation, direction: d })
      if (fit.reason) return { reason: fit.reason, choices: [] }
      if (!best || fit.mean < best.mean) best = { formation, direction: d, mean: fit.mean }
    }
    choices.push(best)
  }
  choices.sort((a, b) => a.mean - b.mean)
  const weak = choices[0].mean > 8
  // When the attacking direction is not known, a 2-3-5 and a 5-3-2
  // describe the same ten coordinates. Do not decide by catalogue order.
  const mirror =
    !direction &&
    choices.find(
      (choice, i) =>
        i > 0 &&
        choice.formation.split('-').reverse().join('-') === choices[0].formation &&
        Math.abs(choice.mean - choices[0].mean) < 1e-6
    )
  return {
    choices,
    weak,
    mirror: mirror?.formation,
    close: choices[1].mean - choices[0].mean < 0.6,
    reason: weak ? '가장 가까운 배치도 평균 오차가 8m를 넘습니다.' : ''
  }
}

// Require repeated, consistent keeper locations. The sign is never inferred
// from the proposed plan, the kit colour, or the direction of a single pass.
export function observedDirection(samples, team) {
  const votes = new Map()
  for (const row of samples) {
    for (const p of row.people.values()) {
      if (!p.keeper || !validSide(p.side)) continue
      const [x, y] = p.xy
      // Keep a trip to the opposite touchline out of the direction vote.
      // Only use a keeper close to the centre of one of the two goals.
      if ((x > 24 && x < 81) || Math.abs(y - 34) > 12) continue
      const d = (x <= 24 ? 1 : -1) * (team === p.side ? 1 : -1)
      const k = [p.side, p.id, d].join('/')
      const v = votes.get(k) || { d, start: row.t, count: 0 }
      v.count++
      v.end = row.t
      votes.set(k, v)
    }
  }
  const signs = new Set([...votes.values()].filter((v) => v.count >= 3 && v.end - v.start >= 0.38).map((v) => v.d))
  return signs.size === 1 ? [...signs][0] : 0
}

// A handoff from two endpoints is worth reviewing, but too weak to
// establish a playing style. An unreliable leg breaks a chain.
export function passCoverage(samples, pass) {
  const rows = samples.filter((s) => s.t >= pass.start - 0.0001 && s.t <= pass.end + 0.0001)
  const observed = rows.filter((s) => s.frame.b[3] !== 'flow' && pointOnPitch(ground(s.frame)))
  const supported =
    pass.end - pass.start >= 0.18 &&
    observed.length >= 3 &&
    observed.length >= 0.6 * rows.length &&
    observed[0] === rows[0] &&
    observed.at(-1) === rows.at(-1) &&
    observed.every((s, i) => !i || s.t - observed[i - 1].t <= 0.5)
  return supported
    ? ''
    : '패스 근거 보류 · ' +
        (pass.end - pass.start).toFixed(1) +
        '초 동안 공 위치 ' +
        observed.length +
        '/' +
        rows.length +
        '장'
}

// Only confirmed handoffs are allowed here. A returnPath is a useful cue
// for the reviewer but does not establish who played either pass.
function observedPlay(ctx, cards) {
  const { samples, team, t, last, shape } = ctx
  const start = samples[0].t
  let recent = []
  for (const c of cards) {
    if (c.movement || c.scene !== last.frame.scene) continue
    const flows = c.flows.filter(
      (p) => p.start >= start && p.end <= t && p.known <= t && pointOnPitch(p.a) && pointOnPitch(p.b)
    )
    if (flows.length && (!recent.length || flows.at(-1).end >= recent.at(-1).end)) {
      recent = flows[0].follows != null && flows[0].follows === recent.at(-1)?.known ? recent.concat(flows) : flows
    }
  }
  const latest = recent.at(-1)
  if (!latest || t - latest.end > 4) return { passes: [] }
  // Drop a stale combination as soon as possession changes, even if
  // a turnover event has not yet been classified.
  if (
    (shape.owner && shape.owner.side !== latest.team) ||
    samples.some((s) => s.t > latest.end && s.owner && s.owner.side !== latest.team)
  )
    return { passes: [] }
  let note = ''
  for (let i = recent.length - 1; i >= 0; i--) {
    if (!recent[i].pass) continue
    note = passCoverage(samples, recent[i])
    if (note) {
      recent = recent.slice(i + 1)
      break
    }
  }
  if (!recent.length) return { passes: [], note: team === latest.team ? note : '' }
  const change = recent[0].pass ? null : recent[0]
  const regain = change?.team === team && t - change.end <= 4 ? change : null
  const loss = change && change.team !== team && t - change.end <= 3 ? change : null
  const passes = latest.team === team && latest.pass && t - latest.known <= 2.5 ? recent.filter((p) => p.pass) : []
  return { passes, regain, loss, note }
}

function oneTwoRun(ctx, passes) {
  if (passes.length < 2) return null
  const [a, b] = passes.slice(-2)
  if (
    a.from !== b.to ||
    a.to !== b.from ||
    b.start < a.end - 0.001 ||
    b.start - a.end > 1.8 ||
    b.end - a.start > 5
  )
    return { returned: false }
  const path = groundPath(ctx.r, ctx.ed, a.from, a.start, b.end, a.scene)
  return {
    returned: true,
    duration: b.end - a.start,
    ids: [a.from, a.to, b.to],
    run: path.length > 1 ? norm(path[0].point, path.at(-1).point) : null
  }
}

// Require full tracks during an exchange. Opposite runs and mutual arrival
// distinguish a swap from two players simply moving along with the camera.
function rotation(ctx) {
  const rows = ctx.samples.filter((s) => ctx.last.t - s.t <= 4)
  if (!ctx.shape.attack || ctx.shape.out.length < 6 || rows.length < 5 || ctx.last.t - rows[0].t < 1.5) return null
  for (let i = 0; i < rows.length && ctx.last.t - rows[i].t >= 1.5; i++) {
    const first = rows[i]
    for (const a of ctx.shape.out) {
      const x = first.people.get(a.id)
      if (!x || x.side !== ctx.team || norm(x.xy, a.xy) < 5) continue
      for (const b of ctx.shape.out) {
        if (a.id >= b.id) continue
        const y = first.people.get(b.id)
        if (
          !y ||
          y.side !== ctx.team ||
          norm(y.xy, b.xy) < 5 ||
          norm(x.xy, y.xy) < 7 ||
          norm(x.xy, b.xy) > 3 ||
          norm(y.xy, a.xy) > 3
        )
          continue
        if (
          [x, y].every((p) => groundPath(ctx.r, ctx.ed, p.id, first.t, ctx.last.t, ctx.last.frame.scene).length)
        ) {
          const common = ctx.shape.out.filter((p) =>
            rows.slice(i).every((s) => s.people.get(p.id)?.side === ctx.team)
          )
          const previous = common.map((p) => first.people.get(p.id))
          const difference = (axis) => Math.abs(spread(common, axis) - spread(previous, axis))
          return {
            pair: [a.label, b.label],
            start: first.t,
            same: common.length,
            change: common.length >= 6 ? Math.max(difference(0), difference(1)) : null
          }
        }
      }
    }
  }
  return { pair: [] }
}

function markers(ctx, cover) {
  const rows = ctx.samples.filter((s) => ctx.last.t - s.t <= 1.6)
  if (!ctx.shape.defense || rows.length < 4 || ctx.last.t - rows[0].t < 1 || ctx.shape.opponents.length < 3)
    return null
  const used = new Set()
  for (const p of ctx.shape.out) {
    if (p.id === cover?.id) continue
    for (const q of byDistance(ctx.shape.opponents, p)) {
      if (q.d > 3.5 || q.keeper || used.has(q.id)) continue
      const first = rows[0].people.get(q.id)
      if (!first || norm(q.xy, first.xy) < 2) continue
      const defender = rows[0].people.get(p.id)
      if (!defender) continue
      const along =
        (q.xy[0] - first.xy[0]) * (p.xy[0] - defender.xy[0]) + (q.xy[1] - first.xy[1]) * (p.xy[1] - defender.xy[1])
      if (along / norm(q.xy, first.xy) < 1) continue
      if (
        !rows.every((s) => {
          const a = s.people.get(p.id),
            b = s.people.get(q.id)
          return a?.side === p.side && b?.side === q.side && norm(a.xy, b.xy) <= 3.5
        })
      )
        continue
      const valid = [p, q].every(
        (a) => groundPath(ctx.r, ctx.ed, a.id, rows[0].t, ctx.last.t, ctx.last.frame.scene).length
      )
      if (valid) {
        used.add(q.id)
        break
      }
    }
  }
  return used.size
}

const thirds = (p) => (p < 35 ? 0 : p < 70 ? 1 : 2)
const laneCount = (out) => new Set(out.map((p) => Math.min(4, Math.floor((p.xy[1] * 5) / 68)))).size
function lineFacts(out, dir) {
  const sorted = out.map((p) => ({ ...p, x: dir === 1 ? p.xy[0] : 105 - p.xy[0] })).sort((a, b) => a.x - b.x)
  const gap = (i) => sorted[i].x - sorted[i - 1].x
  const three = sorted[2].x - sorted[0].x <= 8 && gap(3) >= 4
  const two = gap(4) <= 7 && gap(5) >= 4 && gap(3) <= 20
  return {
    sorted,
    three,
    two,
    first: sorted[0],
    gap: gap(1),
    width: spread(sorted.slice(0, 3), 1),
    center: (sorted[Math.floor((sorted.length - 1) / 2)].x + sorted[Math.floor(sorted.length / 2)].x) / 2
  }
}

// Recheck shape on the same players in preceding samples; a crop opening
// up, a single flickering label or a newly visible runner is insufficient.
function stableShape(ctx, predicate, count = 8) {
  const rows = ctx.samples.filter((s) => ctx.last.t - s.t <= 1)
  if (rows.length < 3 || ctx.last.t - rows[0].t < 0.58) return null
  const common = ctx.shape.out.filter((p) =>
    rows.every((s, i) => {
      const q = s.people.get(p.id)
      if (q?.side !== ctx.team || q.keeper) return false
      return !i || norm(q.xy, rows[i - 1].people.get(p.id).xy) <= 1.25 + 12 * (s.t - rows[i - 1].t)
    })
  )
  if (common.length < count) return null
  let matched = 0,
    measured = 0
  for (const r of rows) {
    const out = common.map((p) => r.people.get(p.id))
    const match = predicate(out, r)
    if (match) matched++
    if (match != null) measured++
    if (!match && (r === rows[0] || r === rows.at(-1))) return match
  }
  return measured < rows.length * 0.8 ? null : matched >= rows.length * 0.8
}

// Retain short flights between the two touches. A change of side or a
// long gap should not let a static shape acquire an attacking label.
function sustainedControl(ctx, side) {
  const rows = ctx.samples.filter((s) => ctx.last.t - s.t <= 1 && s.owner)
  if (rows.length < 3 || ctx.last.t - rows[0].t < 0.38) return null
  if (rows.some((s) => s.owner.side !== side)) return false
  return rows.every((s, i) => !i || s.t - rows[i - 1].t <= 0.6) ? true : null
}

function closingPress(ctx, press) {
  if (!press) return null
  const rows = ctx.samples.filter((s) => ctx.last.t - s.t <= 1.5)
  const carrier = ctx.shape.owner
  let measured = 0,
    closing = 0
  for (const defender of ctx.shape.pressing) {
    if (!press.opponents.includes(defender.id)) continue
    let seconds = 0,
      advance = 0
    for (let i = rows.length - 2; i >= 0; i--) {
      const row = rows[i],
        before = row.people.get(defender.id),
        target = row.people.get(carrier.id)
      const next = rows[i + 1].people.get(defender.id)
      if (
        before?.side !== ctx.team ||
        target?.side !== carrier.side ||
        norm(next.xy, before.xy) > 1.25 + 12 * (rows[i + 1].t - row.t)
      )
        break
      seconds = ctx.last.t - row.t
      if (seconds < 0.38) continue
      advance = Math.max(
        advance,
        Math.min(norm(before.xy, target.xy) - defender.d, norm(before.xy, carrier.xy) - defender.d)
      )
    }
    if (seconds >= 0.38) measured++
    if (advance >= 1) closing++
  }
  return measured < 2 ? null : closing
}

function closesAfterLoss(ctx, loss) {
  if (!loss || !ctx.pressure || ctx.pressure.start < loss.end - 0.001 || ctx.pressure.start - loss.end > 2)
    return null
  const row = ctx.samples.find((s) => s.t >= loss.end - 0.001)
  if (!row || ctx.pressure.owner !== loss.to) return null
  const distances = ctx.shape.pressing
    .filter((p) => ctx.pressure.opponents.includes(p.id))
    .map((p) => {
      const then = row.people.get(p.id)
      if (then?.side !== ctx.team || !groundPath(ctx.r, ctx.ed, p.id, row.t, ctx.last.t, loss.scene).length)
        return null
      // The defender must travel towards the carrier too. A dribble
      // towards a stationary defender can shrink the gap just as much.
      return Math.min(norm(then.xy, loss.b) - p.d, norm(then.xy, ctx.shape.owner.xy) - p.d)
    })
    .filter((d) => d != null)
  return distances.length >= 2 ? distances.filter((d) => d >= 1).length : null
}

// Four independently readable checks per principle. The first two are
// required. Missing observations never earn points by reducing a denominator.
function styleChecks(ctx, play, direction) {
  const { shape: s, team, last, ed, t } = ctx
  const { passes, regain, loss } = play
  const n = passes.length,
    p = passes.at(-1)
  const names = (ids) => ids.map((id) => trackTitle(ed, id)).join(' → ')
  const run = oneTwoRun(ctx, passes)
  const shortRun = passes.slice(passes.findLastIndex((p) => p.length > 18) + 1)
  const participants = new Set(shortRun.flatMap((p) => [p.from, p.to])).size
  const shorts = shortRun.length
  const tempo = shorts ? (p.end - shortRun[0].start) / shorts : 0
  const route = p ? names([p.from, p.to]) + ' · ' + metres(p.length) : ''
  const crossing = passes.findLast((p) => laneOf(p.a[1]) * laneOf(p.b[1]) === -1)
  const dy = crossing ? Math.abs(crossing.a[1] - crossing.b[1]) : null
  const dir = direction === 1 || direction === -1
  const advance = (a, b) => direction * (b[0] - a[0])
  const x = (xy) => (direction === 1 ? xy[0] : 105 - xy[0])
  const carry =
    regain &&
    s.attack &&
    s.owner.id === (p || regain).to &&
    groundPath(ctx.r, ed, s.owner.id, (p || regain).end, last.t, last.frame.scene).length > 0
  const now = carry ? s.owner.xy : p?.b
  const gained = regain && now && dir ? advance(regain.b, now) : null
  const seconds = gained != null ? (carry ? last.t : p.end) - regain.end : 0
  const check = (label, value, fact, missing = '관측 부족', ifMissed = '') => ({
    label,
    pass: value == null ? null : !!value,
    fact: value == null ? missing : fact,
    ...(value === false && ifMissed ? { ifMissed } : {})
  })
  const attack = s.attack ? true : s.defense ? false : null
  const ball = s.owner ? (s.attack ? '우리 팀' : '상대 팀') + ' · ' + s.owner.label : '볼 소유 미확인'
  const directionNeed = dir ? '공과 선수 위치 필요' : '공격 방향 필요'
  const passNeed = play.note || '확인된 패스 필요'
  const withBall = check('우리 팀 소유', attack, ball, '볼 소유 미확인')
  const checks = {}
  const flank = p && laneOf(p.a[1]) * laneOf(p.b[1]) === 1
  const options = s.attack && p && s.owner.id === p.to ? s.support.filter((q) => q.id !== p.from).length : null
  checks.wing = [
    check('같은 측면 바깥 ⅓ 사이 패스', p ? flank : null, route, passNeed),
    check(
      '두 선수 외에 지원 1명 이상',
      options != null ? options >= 1 : null,
      '16m 이내 ' + options + '명',
      '받은 선수 주변 추적 필요'
    ),
    check('패스 길이 5~20m', p ? p.length >= 5 && p.length <= 20 : null, p ? metres(p.length) : '', passNeed),
    check(
      '터치라인에서 12m 이내 수신',
      p ? Math.min(p.b[1], 68 - p.b[1]) <= 12 : null,
      p ? metres(Math.min(p.b[1], 68 - p.b[1])) : '',
      passNeed
    )
  ]
  checks.escape = [
    check(
      '패스할 때 상대가 2.5m 안',
      p?.before != null ? p.before <= 2.5 : null,
      p?.before != null ? metres(p.before) : '',
      '패스 시 수비 위치 필요'
    ),
    check(
      '수신 때 상대와 간격 2m 이상 증가',
      p?.before != null && p?.after != null ? p.after - p.before >= 2 : null,
      p?.before != null && p?.after != null ? metres(p.before) + ' → ' + metres(p.after) : '',
      '양쪽의 수비 위치 필요'
    ),
    check(
      '받을 때 상대와 4m 이상',
      p?.after != null ? p.after >= 4 : null,
      p?.after != null ? metres(p.after) : '',
      '수신 시 수비 위치 필요'
    ),
    check(
      '주고받은 두 명 외에 추가 지원',
      options != null ? options >= 1 : null,
      '보낸 선수 제외 · 16m 이내 ' + options + '명',
      '받은 뒤 동료 위치 필요',
      '둘이 잘 빠져나왔는데 다음 길이 아쉽네요. 옆에 한 명만 더 와 주면 삼각형을 만들 수 있겠어요.'
    )
  ]
  checks.giveGo = [
    check(
      '첫 패서에게 리턴',
      run?.returned,
      run?.returned ? names(run.ids) : '마지막 두 패스의 경로가 다름',
      ctx.card?.movement ? '왕복 궤적 관측 · 전달자 확인 필요' : n + '회 연결 · 2회 필요'
    ),
    check(
      '첫 패서가 2m 이상 이동',
      run?.run != null ? run.run >= 2 : null,
      run?.run != null ? metres(run.run) + ' 이동' : '',
      '리턴까지 연속 추적 필요'
    ),
    check(
      '3초 안에 원투 완료',
      run?.returned ? run.duration <= 3 : null,
      run?.duration?.toFixed(1) + '초',
      '리턴 필요'
    ),
    check(
      '두 패스 모두 18m 이내',
      n >= 2 ? passes.slice(-2).every((p) => p.length <= 18) : null,
      passes
        .slice(-2)
        .map((p) => metres(p.length))
        .join(' · '),
      '두 번의 패스 필요'
    )
  ]
  checks.tiki = [
    check('18m 이내 연속 패스 4회 이상', n ? shorts >= 4 : null, shorts + '회 연결 · 전체 ' + n + '회', passNeed),
    check('3명 이상 참여', shorts ? participants >= 3 : null, participants + '명 참여', '짧은 패스 필요'),
    check(
      '패스한 선수가 다시 수신',
      shorts ? shorts + 1 > participants : null,
      shorts ? names([shortRun[0].from, ...shortRun.map((p) => p.to)]) : '',
      '짧은 패스 필요'
    ),
    check('한 번에 평균 2초 이내', shorts ? tempo <= 2 : null, tempo.toFixed(1) + '초', '짧은 패스 필요')
  ]
  checks.direct = [
    check('마지막 패스 25m 이상', p ? p.length >= 25 : null, route, passNeed),
    check(
      '골문 쪽으로 20m 이상',
      p && dir ? advance(p.a, p.b) >= 20 : null,
      p ? metres(advance(p.a, p.b)) + ' 전진' : '',
      p ? directionNeed : passNeed
    ),
    check(
      '3초 이내 도달',
      p ? p.end - p.start <= 3 : null,
      p ? (p.end - p.start).toFixed(1) + '초' : '',
      passNeed
    ),
    check(
      '상대 진영에서 받기',
      p && dir ? x(p.b) > 52.5 : null,
      p ? '우리 골라인에서 ' + metres(x(p.b)) : '',
      directionNeed
    )
  ]
  checks.switch = [
    check(
      '양쪽 바깥 ⅓ 연결',
      n ? !!crossing : null,
      crossing ? names([crossing.from, crossing.to]) : '반대편에 도달하지 않음',
      passNeed
    ),
    check('가로 28m 이상 이동', dy != null ? dy >= 28 : null, dy != null ? metres(dy) : '', '측면 간 연결 필요'),
    check(
      '수신 시 상대와 4m 이상',
      crossing?.after != null ? crossing.after >= 4 : null,
      crossing?.after != null ? metres(crossing.after) : '',
      '주변 수비 위치 필요',
      '반대편까지 보냈는데 거기도 수비가 가까워요. 안쪽에 바로 받아 줄 동료가 필요하겠어요.'
    ),
    check(
      '3초 이내 반대편 도달',
      crossing ? crossing.end - crossing.start <= 3 : null,
      crossing ? (crossing.end - crossing.start).toFixed(1) + '초' : '',
      '측면 간 연결 필요'
    )
  ]
  checks.counter = [
    check(
      '4초 이내의 탈취',
      regain ? true : null,
      regain ? time(regain.end, true) + ' 소유 전환' : '',
      '탈취 시점 미확인'
    ),
    check(
      '탈취 후 12m 이상 전진',
      gained != null ? gained >= 12 : null,
      gained != null ? metres(gained) + ' 전진' : '',
      directionNeed
    ),
    check(
      '초당 5m 이상 전진',
      gained != null && seconds > 0 ? gained / seconds >= 5 : null,
      seconds > 0 ? (gained / seconds).toFixed(1) + 'm/s' : '',
      directionNeed
    ),
    check('탈취 후 패스 연결', regain && n ? true : null, route, '탈취 뒤 패스 미확인')
  ]
  const swap = rotation(ctx)
  checks.total = [
    check(
      '두 선수의 위치 교환',
      swap ? !!swap.pair.length : null,
      swap?.pair.length ? swap.pair.join(' ↔ ') : '서로의 자리 도달 미관측',
      '공격 중 6명 이상 추적 필요'
    ),
    check(
      '교환 전후 폭·길이 변화 6m 이내',
      swap?.change != null ? swap.change <= 6 : null,
      swap?.change != null ? '최대 ' + metres(swap.change) : '',
      '같은 6명 이상 추적 필요'
    ),
    withBall,
    check(
      '교환 중 8명 이상 연속 추적',
      swap?.same != null ? swap.same >= 8 : null,
      swap?.same + '명 · ' + time(swap?.start, true) + '부터',
      '교환 전후 비교 필요'
    )
  ]

  const covered = s.out.length >= 8 && s.out.length <= 10
  const coverage = '필드 ' + s.out.length + '명 · 8~10명 필요'
  const line = covered && dir ? lineFacts(s.out, direction) : null
  const positionNeed = dir ? coverage : directionNeed
  const ballX = dir && s.owner ? x(s.owner.xy) : null
  const inFront = line && ballX != null ? line.sorted.filter((p) => p.x <= ballX).length : null
  const backBlock = line && s.defense ? line.center : null
  const compact = check(
    '전후 간격 32m 이내',
    covered ? s.depth <= 32 : null,
    covered ? metres(s.depth) : '',
    coverage,
      '뒤로 모이긴 했는데 앞뒤가 벌어져 있어요. 그 사이에서 공을 받을 선수를 조심해야겠어요.'
  )
  const goalside = check(
    '공 뒤에 6명 이상',
    s.defense && inFront != null ? inFront >= 6 : null,
    inFront + '명',
    dir ? '상대 소유와 수비 위치 필요' : directionNeed
  )
  const sustained = (condition, label = '간격을 약 1초 유지') => {
    const test = covered ? stableShape(ctx, condition) : null
    return check(label, test, test ? '관측의 80% 이상 유지' : '도중에 대형 변화', '같은 8명 연속 관측 필요')
  }
  const against = backBlock == null ? null : sustainedControl(ctx, s.owner.side)
  const controlledBlock = check(
    '상대 연속 소유 중 공 뒤에 6명 이상',
    against === true ? goalside.pass : against,
    against === false ? '직전 소유 전환' : goalside.fact,
    dir ? '상대의 연속 소유와 수비 위치 필요' : directionNeed
  )
  const compactHeld =
    dir && covered ? sustained((out) => spread(out, 0) <= 32) : check('간격을 약 1초 유지', null, '', positionNeed)
  for (const [key, area, label] of [
    ['low', 0, '우리 진영 ⅓'],
    ['mid', 1, '가운데 ⅓']
  ]) {
    const centred =
      backBlock == null
        ? null
        : thirds(backBlock) === area &&
          stableShape(ctx, (out) => thirds(lineFacts(out, direction).center) === area)
    checks[key] = [
      check(
        '수비 중심이 ' + label + '에 유지',
        centred,
        backBlock != null ? '골라인에서 ' + metres(backBlock) + (centred ? ' · 유지' : ' · 유지 미확인') : '',
        backBlock != null ? '동일한 필드 선수 8명 연속 관측 필요' : line ? '상대 소유 미확인' : positionNeed
      ),
      controlledBlock,
      compact,
      compactHeld
    ]
  }
  const cover = line?.first
  const free = cover && s.opponents.length >= 3 ? byDistance(s.opponents, cover)[0]?.d : null
  const marked = line && s.defense ? markers(ctx, cover) : null
  checks.catenaccio = [
    check(
      '최후방 1명이 4m 이상 뒤',
      line && s.defense ? line.gap >= 4 && line.gap <= 15 : null,
      cover ? cover.label + ' · ' + metres(line.gap) : '',
      line ? '상대 소유 미확인' : positionNeed
    ),
    check(
      '움직이는 상대 2명 이상 밀착',
      marked != null ? marked >= 2 : null,
      marked + '쌍이 3.5m 이내 추적',
      '연속 대인 추적 필요'
    ),
    check(
      '최후방과 상대 간격 5m 이상',
      free != null ? free >= 5 : null,
      free != null ? metres(free) : '',
      '주변 상대 위치 필요'
    ),
    goalside
  ]
  const press =
    ctx.pressure &&
    ctx.pressure.start >= ctx.samples[0].t &&
    ctx.samples.every((row) => row.t < ctx.pressure.start || row.owner?.id === ctx.pressure.owner)
      ? ctx.pressure
      : null
  const closing = press ? closesAfterLoss(ctx, loss) : null
  const crowded = check(
    '두 명 이상 협력 압박',
    press ? true : s.defense && s.own.length >= 2 ? false : null,
    press ? press.opponents.length + '명 · ' + (press.end - press.start).toFixed(1) + '초' : '지속 압박 미관측',
    '상대 소유와 수비 위치 필요'
  )
  checks.counterpress = [
    check(
      '3초 이내의 소유 상실',
      loss ? true : null,
      loss ? time(loss.end, true) + ' 소유 전환' : '',
      '공을 잃은 시점 미확인'
    ),
    check(
      '2초 안에 압박 시작 후 접근',
      closing != null ? closing >= 1 : null,
      closing + '명이 1m 이상 접근',
      '새 소유자에게 접근하는 과정 필요'
    ),
    crowded,
    check(
      '두 명 모두 1m 이상 접근',
      closing != null ? closing >= 2 : null,
      closing + '명',
      '공을 잃기 전후의 위치 필요',
      '둘이 붙었지만 한 명만 거리를 좁혔어요. 다른 한 명이 패스 길을 막아 주는지 보세요.'
    )
  ]
  const advancing = closingPress(ctx, press)
  checks.high = [
    check(
      '두 명의 압박 중 직접 접근',
      press ? (advancing == null ? null : advancing >= 1) : crowded.pass,
      press ? advancing + '명이 1m 이상 접근' : crowded.fact,
      '상대 소유와 수비수 2명의 이동 필요'
    ),
    check(
      '상대 진영 마지막 ⅓에서 압박',
      s.defense && ballX != null ? ballX >= 70 : null,
      ballX != null ? '상대 골라인에서 ' + metres(105 - ballX) : '',
      directionNeed
    ),
    check(
      '최종 수비선 38m 이상 전진',
      line ? cover.x >= 38 : null,
      cover ? '우리 골라인에서 ' + metres(cover.x) : '',
      positionNeed,
      '앞은 바짝 붙었는데 뒤에 남은 수비와 거리가 멀어요. 가운데서 상대가 돌아서면 위험하겠어요.'
    ),
    check(
      '상대 진영에 5명 이상',
      line ? line.sorted.filter((p) => p.x >= 52.5).length >= 5 : null,
      line ? line.sorted.filter((p) => p.x >= 52.5).length + '명' : '',
      positionNeed
    )
  ]
  const lanes = covered ? laneCount(s.out) : null
  const control = s.attack && covered ? sustainedControl(ctx, team) : null
  const five = control && stableShape(ctx, (out) => laneCount(out) === 5)
  checks.positional = [
    check(
      '공격 중 다섯 통로 모두 점유',
      s.attack && covered ? lanes === 5 : null,
      lanes + '개 통로',
      covered ? '우리 팀 소유 미확인' : coverage
    ),
    check(
      '공격 중 통로 점유 약 1초 유지',
      five,
      five ? '관측의 80% 이상 유지' : control === false ? '볼 소유 전환' : '일부 통로가 비어 있음',
      '우리 팀 소유와 같은 8명 연속 관측 필요'
    ),
    check(
      '패스 연결과 근거리 지원 2명',
      s.attack && n ? s.support.length >= 2 : null,
      n + '회 연결 · ' + s.support.length + '명 지원',
      '패스와 소유자 확인 필요'
    ),
    check(
      '폭 45m · 깊이 25m 이상',
      covered ? s.width >= 45 && s.depth >= 25 : null,
      covered ? metres(s.width) + ' × ' + metres(s.depth) : '',
      coverage
    )
  ]
  const wide = s.attack && s.wide
  const nearby = wide ? s.support.filter((p) => p.d <= 12).length + 1 : 0
  const rivals = wide ? byDistance(s.opponents, s.owner).filter((p) => p.d <= 12).length : 0
  const hasRivals = rivals > 0 && s.opponents.length >= 5 && s.opponents.length <= 11
  const repeated = []
  if (wide && hasRivals) {
    let same
    for (let i = ctx.samples.length - 1; i >= 0; i--) {
      const row = ctx.samples[i]
      if (
        last.t - row.t > 1 ||
        row.owner?.id !== s.owner.id ||
        row.owner.side !== team ||
        laneOf(row.owner.xy[1]) !== laneOf(s.owner.xy[1])
      )
        break
      const near = onSide(row, team).filter((q) => norm(q.xy, row.owner.xy) <= 12)
      const others = onSide(row, team === 'A' ? 'H' : 'A')
      const defenders = others.filter((q) => norm(q.xy, row.owner.xy) <= 12)
      same = near.filter((p) => !same || same.some((q) => q.id === p.id))
      if (
        same.length < 3 ||
        near.length <= defenders.length ||
        !defenders.length ||
        others.length < 5 ||
        others.length > 11
      )
        break
      repeated.push(row)
    }
  }
  const maintained = repeated.length >= 3 && last.t - repeated.at(-1).t >= 0.38
  checks.overload = [
    check(
      '측면 12m 안에 우리 팀 3명 이상',
      s.attack ? wide && nearby >= 3 : null,
      wide ? '소유자 포함 ' + nearby + '명' : '중앙에서 소유',
      '우리 팀 소유 미확인'
    ),
    check(
      '12m 안에서 수적 우위 유지',
      hasRivals ? nearby > rivals && maintained : null,
      nearby + ' 대 ' + rivals + ' · ' + repeated.length + '회 관측',
      '주변 수비와 상대 5명 이상 필요'
    ),
    check('바깥 ⅓에서 패스 수신', p ? laneOf(p.b[1]) !== 0 && s.owner?.id === p.to : null, route, passNeed),
    check(
      '가까운 동료 2명 이상',
      wide ? s.support.filter((p) => p.d <= 9).length >= 2 : null,
      '9m 안 ' + s.support.filter((p) => p.d <= 9).length + '명',
      '측면 소유 미확인',
      '이쪽에 우리 선수가 더 많아도 거리가 있네요. 한 발 더 다가가야 짧게 주고받기 쉽겠어요.'
    )
  ]

  const fromBack = line && p && line.sorted.slice(0, 3).some((a) => a.id === p.from || a.id === p.to)
  const firstLine = check(
    '후방 세 명이 같은 줄',
    line ? line.three : null,
    line ? '세 명 사이 전후 차이 ' + metres(line.sorted[2].x - cover.x) : '',
    positionNeed
  )
  const rearWidth = check(
    '첫 줄 폭 24m 이상',
    line ? line.width >= 24 : null,
    line ? metres(line.width) : '',
    positionNeed
  )
  checks.backThree = [
    firstLine,
    check(
      '우리 진영에서 후방 3인 중 패스 참여',
      line && p ? fromBack && x(p.a) < 52.5 && x(p.b) < 52.5 : null,
      route,
      p ? positionNeed : passNeed
    ),
    rearWidth,
    line
      ? sustained((out) => lineFacts(out, direction).three, '후방 세 명 유지')
      : check('후방 세 명 유지', null, '', positionNeed)
  ]
  const distribution = passes.findLast((pass) => {
    const sender = ctx.samples.find((s) => Math.abs(pass.start - s.t) < 0.002)?.people.get(pass.from)
    return sender?.side === team && sender.keeper
  })
  const receiver = distribution
    ? ctx.samples.find((s) => Math.abs(distribution.end - s.t) < 0.002)?.people.get(distribution.to)
    : null
  checks.keeper = [
    check(
      '골키퍼가 패스',
      p ? !!distribution : null,
      distribution ? names([distribution.from, distribution.to]) : '필드 선수의 패스',
      passNeed
    ),
    check(
      '우리 진영에서 동료가 받음',
      distribution && dir && receiver
        ? receiver.side === team && x(distribution.b) <= 52.5 && x(distribution.a) < 35
        : null,
      distribution ? '골라인에서 ' + metres(x(distribution.b)) : '',
      distribution ? directionNeed : '골키퍼 패스 필요'
    ),
    check(
      '25m 이내 짧은 배급',
      distribution ? distribution.length <= 25 : null,
      distribution ? metres(distribution.length) : '',
      '골키퍼 패스 필요'
    ),
    check(
      '받은 선수의 추가 연결',
      distribution && n >= 2 ? distribution !== p : null,
      n + '회 연속 패스',
      '다음 패스 미확인'
    )
  ]
  const behind = line && s.attack && ballX > 52.5 ? line.sorted.filter((p) => p.x < ballX - 2).length : null
  checks.rest = [
    check(
      '공격 중 공 뒤에 3명과 2명',
      behind != null ? line.three && line.two && behind >= 5 : null,
      line ? (line.three && line.two ? '3+2 배열' : '두 줄 불일치') + ' · 뒤에 ' + behind + '명' : '',
      line ? '상대 진영에서 소유 필요' : positionNeed
    ),
    line && behind != null
      ? sustained((out, row) => {
          const l = lineFacts(out, direction)
          if (!row.owner) return null
          return (
            row.owner.side === team &&
            x(row.owner.xy) > 52.5 &&
            l.three &&
            l.two &&
            l.sorted[4].x < x(row.owner.xy) - 2
          )
        }, '3+2 형태 유지')
      : check('3+2 형태 유지', null, '', line ? '공격 중 대형 필요' : positionNeed),
    rearWidth,
    check(
      '두 번째 줄이 중앙 보호',
      line ? line.sorted.slice(3, 5).every((p) => Math.abs(p.xy[1] - 34) <= 18) : null,
      line
        ? '가운데 폭 36m 안 ' + line.sorted.slice(3, 5).filter((p) => Math.abs(p.xy[1] - 34) <= 18).length + '명'
        : '',
      positionNeed,
      '뒤에 다섯 명을 둬도 가운데가 벌어지면 불안해요. 공을 놓쳤을 때 중앙을 누가 막을까요?'
    )
  ]
  return checks
}

// A stationary ball near the boundary with two players over it and opponents
// standing off may be a restart. Withhold the style, without awarding a kick.
function waitingAtLine({ last, samples }) {
  const ball = ground(last.frame)
  if (!last.owner || !ball || Math.min(ball[0], 105 - ball[0], ball[1], 68 - ball[1]) > 2.6) return false
  let close = 0,
    rivals = 0
  for (const person of last.people.values()) {
    if (!validSide(person.side)) continue
    const d = norm(ball, person.xy)
    if (person.side !== last.owner.side) {
      if (d <= 5.5) return false
      rivals++
    } else if (d <= 3.2) close++
  }
  if (!close || rivals < 4) return false
  let count = 0,
    prev = last.t
  for (let i = samples.length - 1; i >= 0; i--) {
    const { frame, t } = samples[i]
    if (last.t - t > 1.5 || prev - t > 0.51) break
    const xy = ground(frame)
    if (!xy || ['manual', 'flow'].includes(frame.b[3])) continue
    if (norm(xy, ball) > 1.05) break
    if (close < 2 && last.t - t <= 0.5) {
      close = [...samples[i].people.values()].filter(
        (p) => p.side === last.owner.side && norm(xy, p.xy) <= 3.2
      ).length
    }
    prev = t
    count++
    if (last.t - t >= 0.55 && count >= 4) return close >= 2
  }
  return false
}
export function tacticalComparison(ctx, cards, { direction = 0, includeFormation = true } = {}) {
  const { samples, reason, shape, team, t } = ctx
  const manual = direction === 1 || direction === -1
  // A spectator can explicitly withhold a conflicting direction (null).
  // The editing desk's ordinary automatic setting (0) still uses keeper evidence.
  const sign = direction === null ? 0 : manual ? direction : observedDirection(samples, team)
  const result = {
    start: samples[0]?.t ?? t,
    end: ctx.last?.t ?? t,
    direction: sign,
    manual,
    team,
    formation: includeFormation && !reason ? nearestFormations(shape.out, sign) : null,
    profiles: [],
    ranked: [],
    reason
  }
  if (reason || !ctx.last) return result
  if (waitingAtLine(ctx)) return { ...result, reason: '경계선 부근 정지 공 · 재개 전후를 확인하세요.' }
  if (!cards) cards = coachingSequences(ctx.r, ctx.ed, t, t - 8)
  const setPlay =
    ctx.wall ||
    cards.some(
      (c) =>
        c.wall && c.scene === ctx.last.frame.scene && c.start >= result.start && c.known <= t && t - c.known <= 2.5
    )
  const unavailable = setPlay
    ? '세트피스 · 일반 전개 비교 대기'
    : samples.length < 3 || result.end - result.start < 0.38
      ? '같은 장면의 움직임을 수집 중입니다.'
      : !shape.own.length
        ? '선택한 팀의 선수 위치가 필요합니다.'
        : shape.out.length > 10
          ? '필드 선수가 10명을 넘습니다. 팀 구분을 확인하세요.'
          : ''
  if (unavailable) return { ...result, reason: unavailable }
  const play = observedPlay(ctx, cards)
  const checks = styleChecks(ctx, play, sign)
  const profiles = Object.keys(tacticalStyles).map((id) => {
    const criteria = checks[id]
    const matched = criteria.filter((c) => c.pass === true).length
    const qualified = matched >= 3 && criteria[0].pass && criteria[1].pass
    const unknown = criteria.filter((c) => c.pass == null).length
    const summary = !qualified
      ? ''
      : id === 'escape'
        ? '패스 전후 상대 간격 ' + criteria[1].fact
        : criteria[0].fact + ' · ' + criteria[1].fact
    return { id, ...tacticalStyles[id], criteria, matched, unknown, summary, qualified: !!qualified }
  })
  const ranked = profiles.filter((p) => p.qualified).sort((a, b) => b.matched - a.matched)
  const why = ranked.length
    ? ''
    : !shape.owner
      ? '공 소유와 패스 경로를 더 확인해야 합니다.'
      : !sign
        ? '핵심 단서가 부족합니다. 공격 방향을 지정하면 지역 전술도 비교합니다.'
        : '핵심 단서 두 가지와 추가 단서가 함께 관측되지 않았습니다.'
  const cue = ctx.card?.movement ? '공이 돌아온 궤적은 있지만 두 번의 패스가 확인되지 않았습니다.' : ''
  return { ...result, profiles, ranked, reason: ranked.length ? '' : play.note || cue || why }
}

// Build a causal index on demand, without re-evaluating past plans or
// forming links from a later summary of the match. Keep raw observations
// immutable so rewinding can never reveal the end of a future run.
export function teamStyleReview(r, edits, team, directionFor = () => 0) {
  const read = observationBuffer(r.fps)
  let through = 0,
    next = -Infinity,
    cards = [],
    previous = -Infinity,
    stream = 0
  let eventList = null,
    version = [],
    patchCount = 0
  const observations = []
  return (until = Infinity) => {
    // A live batch can carry a newly classified pass for an already
    // received frame. Rebuild on historical revisions, not on every batch.
    if (eventList !== r.events || version.length !== r.events.length || patchCount !== edits.patches.length) {
      const at = r.frames[through - 1]?.t ?? -Infinity
      const current = r.events.map((e) => ({ at: known(e), key: JSON.stringify(e) }))
      const revised =
        patchCount !== edits.patches.length ||
        [current, version].some((list, k) =>
          list.some((e, i) => e.at <= at && e.key !== (k ? current : version)[i]?.key)
        )
      if (revised) {
        through = stream = observations.length = 0
        previous = -Infinity
      }
      next = through ? nextEvidence(r, edits, at, { includeShirts: false }) : -Infinity
      eventList = r.events
      version = current
      patchCount = edits.patches.length
    }
    while (through < r.frames.length && r.frames[through].t <= until) {
      const f = r.frames[through++]
      if (f.state !== 'play' || !f.map || overlap(r, edits, f.t, f.t)) {
        stream++
        continue
      }
      const changed = f.t >= next
      if (changed) {
        cards = tacticSequences(r, edits, f.t, { since: f.t - 8.01 })
        next = nextEvidence(r, edits, f.t, { includeShirts: false })
      }
      // A possession sample or newly confirmed pass can change the result.
      // Bound the work on high-FPS recordings, but keep all event times.
      if (!changed && (f.owner == null || f.t - previous < 0.24)) continue
      previous = f.t
      const ctx = observedMoment(r, edits, f.t, team, cards, read)
      const result = tacticalComparison(ctx, cards, { direction: directionFor(f), includeFormation: false })
      const best = result.ranked[0]
      if (!best) {
        stream++
        continue
      }
      const tied = result.ranked.filter((p) => p.matched === best.matched)
      const title = tied.map((p) => p.title).join(' · ')
      const detail = tied.length > 1 ? '공동 1순위 · ' + tied.length + '개 전술' : best.summary
      const start = Math.max(result.start, Math.min(f.t - 2, ctx.card?.start ?? ctx.pressure?.start ?? f.t))
      const anchor =
        ctx.card &&
        !ctx.card.movement &&
        ['giveGo', 'wing', 'escape', 'tiki', 'direct', 'counter', 'switch', 'keeper', 'backThree'].includes(
          best.id
        )
          ? ctx.card.flows.at(-1)?.known
          : undefined
      observations.push({
        stream,
        anchor,
        scene: f.scene,
        team,
        known: f.t,
        start,
        end: f.t,
        title,
        score: best.matched,
        badge: best.matched + '/4 · ' + detail,
        style: best.id,
        choices: tied.map(({ id, criteria }) => ({ id, criteria })),
        manual: result.manual
      })
    }
    const groups = []
    for (const q of observations) {
      if (q.known > until) break
      const last = groups.at(-1)
      const samePlay = q.anchor != null && last?.anchor === q.anchor
      if (
        last &&
        last.scene === q.scene &&
        last.title === q.title &&
        (samePlay || (last.stream === q.stream && q.known - last.end <= 0.8)) &&
        q.start <= last.end
      ) {
        last.end = q.known
        if (q.score > last.score) {
          last.known = q.known
          last.badge = q.badge
          last.score = q.score
          last.choices = q.choices
          last.manual = q.manual
        }
      } else groups.push({ ...q, id: 'style-' + team + '-' + q.known })
    }
    return groups
  }
}
