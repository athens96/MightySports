import { feetSlide } from './slide-pose.mjs'
import { base, bases as bags, fieldPoint, firstApproach, firstExit, secondDepth } from './park-scene.mjs'
import { considered } from './observations.mjs'
import { occupied } from './lineup.mjs'
import { indexReport, range } from './time-index.mjs'
import { sideAt } from './uniform-evidence.mjs'

const name = (i) => ['홈', '1루', '2루', '3루'][i]
const distance = (p, [x, z]) => Math.hypot(p.x - x, p.z - z)

// Only consider a continuous, calibrated portion of a single track. A
// camera-relative trajectory, interpolated 3D point or broken fit cannot
// establish a base direction.
function segment(samples, running) {
  let best = [],
    track = []
  for (const sample of samples) {
    // During an occlusion the camera estimate remains useful to the
    // renderer but cannot establish a base direction.
    if (sample.diamond?.[12]) continue
    if (!sample.diamond || (running && sample.foot == null)) {
      track = []
      continue
    }
    const p = fieldPoint(sample),
      prev = track.at(-1)
    if (p.z <= -5 || p.z > 47 || Math.abs(p.x) > 28) {
      track = []
      continue
    }
    if (prev && (p.ms - prev.ms > 200 || Math.hypot(prev.x - p.x, prev.z - p.z) > (running ? 4.8 : 12)))
      track = []
    track.push(p)
    if (track.length > best.length) best = track
  }
  if (best.length < (running ? 6 : 4) || best.at(-1).ms - best[0].ms < (running ? 240 : 100)) return null
  return running && samples.some((p) => p.diamond?.length >= 9) ? secondDepth(best) : best
}

// A shoulder or a trailing leg can pass the bag several frames after a
// visible step. Only refine a route already supported by continuous motion.
// Use the actual ankle measurement, never an interpolated footfall.
function nearestStep(points, pass) {
  let best
  for (const p of points) {
    if (
      !p.joints ||
      !p.diamond ||
      p.foot == null ||
      p.ms < pass.from ||
      p.ms > pass.until ||
      Math.abs(p.ms - pass.ms) > 300 ||
      distance(fieldPoint(p), bags[1]) > 1
    )
      continue
    for (const i of [20, 22]) {
      const x = p.joints[i],
        foot = p.joints[i + 1]
      if (!(x > 0 && foot > 0) || Math.abs(foot - p.foot) > 20) continue
      const d = distance(fieldPoint({ x, foot, diamond: p.diamond }), bags[1])
      if (d <= 0.25 && (!best || d < best.d)) best = { ms: p.ms, d }
    }
  }
  return best?.ms ?? pass.ms
}

// The shallow view over home magnifies vertical ankle jitter. With a
// continuously measured second-base ridge, also check closing distance
// from the first-base side. A translating umpire or an infielder already
// standing by the bag should not generate a route.
function zoomApproach(event, track) {
  const dive = event.signals.includes('headSlide')
  const start = track[0]
  const distanceToBag = (p) => distance(p, bags[2])
  if (track.length < 9 || start.x < (dive ? 3.5 : 5) || start.z > 2 * base + 0.4 || start.z < 2 * base - 13)
    return
  let back = 0
  for (let i = 1; i < track.length; i++) {
    const end = track[i],
      dt = end.ms - start.ms,
      gain = start.x - end.x
    back += Math.max(0, end.x - track[i - 1].x - 0.17)
    if (
      i < 8 ||
      dt < 330 ||
      gain < (dive ? 2.65 : 4) ||
      gain < dt * 0.002 ||
      gain > dt * 0.012 ||
      back > 0.18 * gain
    )
      continue
    if (
      Math.abs(end.x) > 1.75 ||
      distanceToBag(end) > 2.2 ||
      distanceToBag(start) - distanceToBag(end) < gain * 0.79
    )
      continue
    if (
      track
        .slice(0, i + 1)
        .filter((p) => p.x < -0.25 || p.z > base * 2 + 1 || Math.abs(p.x + p.z - 2 * base) > 5.5).length >
      i * 0.2
    )
      continue
    return { from: 1, to: 2, eventId: event.id, ms: end.ms }
  }
}

function direction(event) {
  if (event.signals?.includes('fieldRise') || event.signals?.includes('coverSecond')) return
  const legs = event.signals?.some((s) => s === 'legs' || s === 'legDrive')
  if (event.signals?.includes('firstLane') || legs) {
    const pass = firstApproach(event.player, true)
    if (pass) return { from: 0, to: 1, eventId: event.id, ms: nearestStep(event.player, pass) }
    const exit = legs ? firstExit(event.player) : undefined
    if (exit != null) return { to: 1, eventId: event.id, ms: exit, exit: true }
  }
  const track = segment(event.player, true)
  if (!track) return null
  if (event.signals?.includes('zoomSecond')) return zoomApproach(event, track)
  for (let i = 0; i < bags.length; i++) {
    if (event.signals?.includes('zoomThird') && i !== 2) continue
    const j = (i + 1) % 4
    const [x, z] = bags[i],
      [bx, bz] = bags[j]
    const along = (bx - x) / Math.SQRT2 / base,
      across = (bz - z) / Math.SQRT2 / base
    // Use the approach up to the nearest measurement. A runner can turn
    // back or a fielder can cross their track after the approach.
    let nearest = 0
    for (let k = 1; k < track.length; k++)
      if (distance(track[k], bags[j]) < distance(track[nearest], bags[j])) nearest = k
    const approach = track.slice(0, nearest + 1)
    if (approach.length < 6 || approach.at(-1).ms - approach[0].ms < 240) continue
    const projections = approach.map((p) => (p.x - x) * along + (p.z - z) * across)
    const gain = projections.at(-1) - projections[0]
    if (gain < 3.6 || Math.max(...projections) > base * Math.SQRT2 + 3 || Math.min(...projections) < -3)
      continue
    const lane = approach.filter((p) => Math.abs((p.x - x) * across - (p.z - z) * along) <= 2.6)
    if (lane.length < approach.length * 0.8 || distance(approach.at(-1), bags[j]) > 8.5) continue
    let back = 0
    for (let k = 1; k < approach.length; k++) back += Math.max(0, projections[k - 1] - projections[k] - 0.4)
    if (back > gain * 0.38) continue
    return { from: i, to: j, eventId: event.id, ms: approach.at(-1).ms }
  }
  return null
}

function incoming(event) {
  const track = segment(event.ball, false)
  if (!track) return null
  for (const [to, bag] of bags.entries()) {
    const first = distance(track[0], bag),
      end = distance(track.at(-1), bag)
    if (end < 7 && first - end > 4.5) return { to, eventId: event.id, ms: track.at(-1).ms }
  }
  return null
}

// A second person must be visible independently of the runner for a
// sustained interval at the same base. This cannot establish a catch.
function atFirst(route, scene, events) {
  const track = events.get(route.eventId)
  if (route.from !== 0 || route.to !== 1 || !track?.signals?.includes('firstLane')) return
  const usable = (p) => p.joints && p.foot != null && p.diamond && Math.abs(p.ms - route.ms) <= 1000
  const runner = track.player.filter(usable).map(fieldPoint)
  const matches = []
  for (const id of scene.actions) {
    const e = events.get(id)
    if (e === track || !['run', 'stance'].includes(e?.kind) || scene.routes.some((r) => r.eventId === id))
      continue
    let chain = []
    for (const point of e.player) {
      if (!usable(point)) continue
      const p = fieldPoint(point)
      const d = distance(p, bags[1])
      if (d > 2.8) {
        chain = []
        continue
      }
      if (chain.length && p.ms - chain.at(-1).ms > 210) chain = []
      const q = runner.find((q) => Math.abs(q.ms - p.ms) <= 35)
      const apart = q && Math.hypot(q.x - p.x, q.z - p.z) > 1.1
      chain.push({ ms: p.ms, d, apart })
      if (chain.length < 5 || p.ms - chain[0].ms < 350) continue
      const nearest = chain.findLast((o) => Math.abs(o.ms - route.ms) <= 450 && o.d <= 1.8)
      if (nearest && chain.filter((s) => s.apart).length >= 3) {
        matches.push({ eventId: e.id, ms: nearest.ms })
        break
      }
    }
  }
  if (matches.length === 1) return matches[0]
}

// These are seek points in a finished replay. A measured approach does not
// establish possession of the ball, the identity of a runner or a putout.
export function baseCues(events, spans = []) {
  const cues = []
  const { blocked } = indexReport({ spans: spans ?? [] })
  for (const e of events) {
    if (!considered(e) || blocked(e)) continue
    if (e.kind === 'run') {
      const route = direction(e)
      if (route)
        cues.push({
          ...route,
          role: 'runner',
          label:
            (sideAt(e.uniform, route.ms) === 'defense' ? '민트 · ' : '주황 · ') +
            (route.exit ? '1루 옆에서 계속 달림' : name(route.to) + ' 접근 추정')
        })
    }
    if (e.kind === 'throw' || (e.kind === 'flight' && ['field', 'running'].includes(e.view))) {
      const path = incoming(e)
      if (path) cues.push({ ...path, role: 'ball', label: '노랑 · ' + name(path.to) + ' 방향 공' })
    }
  }
  return cues.sort((a, b) => a.ms - b.ms)
}

// A moving-camera measurement is useful even without a calibrated base.
// Keep it out of baseCues, which is used to evaluate real approaches.
export function replayCues(events, spans = []) {
  const cues = baseCues(events, spans)
  const { blocked } = indexReport({ spans: spans ?? [] })
  for (const e of events) {
    if (!considered(e) || blocked(e)) continue
    if (e.kind === 'return') {
      const back = e.ball.find((p, i) => i && p.ms - e.ball[i - 1].ms > 140)
      cues.push({ eventId: e.id, ms: e.ms, role: 'return', label: '홈 송구 후보' })
      if (back) cues.push({ eventId: e.id, ms: back.ms, role: 'return', label: '화면 재진입' })
    }
    if (e.uniform) {
      const span = e.uniform.spans.reduce((a, b) => (a.hits >= b.hits ? a : b))
      const label = e.uniform.role === 'attack' ? '주황 · 공격 추정' : '민트 · 수비 추정'
      cues.push({ eventId: e.id, ms: span.first, role: 'uniform', label })
    }
    if (!e.signals?.includes('trackingPan') || !e.ball.length) continue
    cues.push({ eventId: e.id, ms: e.ball[0].ms, role: 'pan', label: '노랑 · 화면 이동 중 공' })
  }
  return cues.sort((a, b) => a.ms - b.ms)
}

// Only include the pitch when its own uninterrupted evidence contains the
// whole shot. A delayed confirmation on a later shot must stay out as well.
export function fromPitch(scene, pitch) {
  if (!pitch || scene.parent !== pitch.id) return []
  const ids = pitch.actions.filter((a) => a.confirmed <= scene.known && a.ms <= scene.end).map((a) => a.id)
  return ids[0] === pitch.id && scene.actions.every((id) => ids.includes(id)) ? ids : []
}

// One approach toward an occupied destination or two routes in the same
// shot are ambiguous. A separate body beside the bag must be seen over
// several measured frames, without joining identities through a cut.
export function pairedApproach(p, field) {
  if (
    !p.prior.bases ||
    !p.actions.some((e) => e.kind === 'inplay') ||
    p.actions.some((e) => e.kind === 'contact' || e.signals?.includes('batterRun'))
  )
    return
  const choices = field.filter((s) => s.parent === p.id && s.routes.length)
  if (choices.length !== 1) return
  const scene = choices[0]
  if (
    scene.routes.length !== 1 ||
    scene.people < 2 ||
    scene.known - p.ms > 6500 ||
    !fromPitch(scene, p).length
  )
    return
  const route = scene.routes[0]
  if (
    ![1, 2].includes(route.from) ||
    route.to !== route.from + 1 ||
    route.ms - p.ms < 900 ||
    route.ms - p.ms > 4700 ||
    !(p.prior.bases & (1 << (route.from - 1))) ||
    p.prior.bases & (1 << (route.to - 1))
  )
    return
  const bodies = p.actions.filter((e) => scene.actions.includes(e.id) && ['run', 'stance'].includes(e.kind))
  const runner = bodies.find((e) => e.id === route.eventId)
  if (!runner || runner.uniform?.role === 'defense') return
  const wide = runner.signals.includes('towardSecond'),
    head = runner.signals.includes('headSlide')
  if (!wide && !head && !feetSlide(runner.player).size) return
  const candidates = bodies.filter((e) => {
    if (e.id === runner.id || e.uniform?.role === 'attack') return false
    if ((wide && !e.signals.includes('coverSecond')) || (head && !e.signals.includes('besideSlide')))
      return false
    const nearby = e.player.filter(
      (q) =>
        q.foot != null &&
        q.diamond?.length >= 9 &&
        !q.diamond[12] &&
        Math.abs(q.ms - route.ms) <= 650 &&
        distance(fieldPoint(q), bags[route.to]) < 3.1
    )
    return nearby.length >= 4 && nearby.at(-1).ms - nearby[0].ms >= 145
  })
  if (candidates.length !== 1) return
  return {
    from: route.from,
    to: route.to,
    ms: route.ms,
    known: scene.known,
    movementId: runner.id,
    otherId: candidates[0].id,
    replayId: candidates[0].confirmed > runner.confirmed ? candidates[0].id : runner.id,
    posture: wide ? 'approach' : head ? 'head' : 'feet'
  }
}

// A visual checkpoint for a delivery with no result. Losing the score
// strip during a pan can be bridged only by matching both visible ends.
// Never infer a putout from the next half or attach the runner's identity.
export function firstReview(d, t, p, field, swing) {
  const e = p.actions[0],
    link = p.linked
  if (
    !swing?.signals.includes('swingArc') ||
    swing.player.length < 5 ||
    e.view !== 'plate' ||
    e.ball.length < 8 ||
    e.player.length < 5 ||
    !(e.platePlayers?.batter?.length >= 5) ||
    p.actions.some((a) => a.hold || a.kind === 'bunt')
  )
    return
  const cut = p.actions.find(
    (a) => a.kind === 'inplay' && a.signals.includes('cutToField') && a.shotStart > swing.ms
  )
  const f = d.analysis?.vision?.follow?.find((r) => r.pitchId === p.id)
  if (!cut || !f || f.fieldMs < 900 || f.cut !== cut.shotStart || f.cut - p.ms > 2600) return
  const scenes = field.filter((s) => s.parent === p.id && s.routes.length)
  const scene = scenes[0]
  if (scenes.length !== 1 || scene.routes.length !== 1 || scene.shot !== f.cut || !fromPitch(scene, p).length)
    return
  const route = scene.routes[0]
  const run = p.actions.find((a) => a.id === route.eventId)
  if (
    route.from !== 0 ||
    route.to !== 1 ||
    route.ms - p.ms < 2200 ||
    route.ms - p.ms > 8000 ||
    run?.kind !== 'run' ||
    run.shotStart !== scene.shot ||
    !run.signals.includes('firstLane') ||
    run.uniform?.role === 'defense' ||
    !firstApproach(run.player, true)
  )
    return
  const steps = run.player.filter((q) => q.joints && q.diamond?.length === 7 && q.foot != null)
  if (steps.length < 6) return
  const idx = indexReport(d)
  const from = link?.from ?? p.ms,
    after = link?.readAt ?? p.ms
  const a = idx.at(from),
    b = idx.at(after)
  if (
    from < t.start ||
    from > p.ms ||
    p.ms - from > 18000 ||
    after < p.ms ||
    after > route.ms ||
    after - p.ms > 3000 ||
    !a.pitcher ||
    a.pitcher !== b.pitcher ||
    a.batter !== t.batter ||
    b.batter !== t.batter ||
    a.side !== t.side ||
    b.side !== t.side ||
    a.inning !== t.inning ||
    b.inning !== t.inning ||
    a.bases !== 0 ||
    b.bases !== 0 ||
    !a.counts ||
    !a.score ||
    a.counts.some((n, i) => n !== b.counts?.[i]) ||
    a.score.some((n, i) => n !== b.score?.[i]) ||
    (link &&
      (!Number.isInteger(a.pitchTally) ||
        a.pitchTally !== b.pitchTally ||
        link.pitcher !== a.pitcher ||
        link.known > route.ms ||
        link.ms !== p.ms))
  )
    return
  const known = Math.max(
    scene.known,
    f.known,
    link?.known ?? 0,
    p.known,
    cut.confirmed,
    swing.confirmed,
    e.confirmed
  )
  if (
    idx.stops.some((s) => s.start <= known && s.end > from) ||
    d.analysis.vision.losses?.some((s) => s.ms >= from && s.start <= known) ||
    range(d.analysis.vision.events, 'ms', from - 1, known + 1).some(
      (q) => q.id !== p.id && ['pitch', 'repeat'].includes(q.kind)
    )
  )
    return
  return {
    type: 'firstApproach',
    at: route.ms,
    known,
    actionId: run.id,
    pitchId: p.id,
    swingId: swing.id,
    steps: steps.length,
    label: '스윙 후 1루 접근',
    detail:
      a.counts[2] +
      '아웃 주자 없음 · ' +
      (link ? '앞뒤 타자·투수·카운트 일치 · ' : '') +
      '스윙 후 1루 방향 이동 ' +
      steps.length +
      '프레임 · 포구와 판정 미확인'
  }
}

export function fieldText(play) {
  const sides = [play.attack && '공격', play.defense && '수비'].filter(Boolean).join('·')
  return [
    play.batterRun ? '타자의 주루 추정' : '',
    play.stances ? '1루 주변 수비 자세' : '',
    play.besideFirst ? '1루 곁 선수 · 포구 미확인' : '',
    play.zoomSecond ? '2루 기준 확대 보정' : '',
    play.zoomThird ? '3루 기준 확대 보정' : '',
    play.feet ? '발부터 슬라이딩 추정 · 접촉·판정 미확인' : '',
    play.slide
      ? '헤드퍼스트 슬라이딩 추정 · ' + (play.zoomSecond ? '접촉·판정 미확인' : '베이스와 판정 미확인')
      : '',
    sides ? '유니폼으로 ' + sides + ' 추정' : '',
    ...play.routes.map((r) =>
      r.exit
        ? '1루 옆에서 계속 달림 · 접근 전 미확인'
        : name(r.from) + ' 쪽에서 ' + name(r.to) + ' 방향 이동 추정'
    ),
    play.routes.some((r) => r.nearby) ? '1루 부근에서 다른 선수도 포착' : '',
    ...play.arrivals.map((r) => name(r.to) + ' 방향 공 이동 추정'),
    play.trackingPan ? '화면 이동을 보정한 공 경로' : '',
    ...(!play.routes.length && !play.arrivals.length
      ? [
          play.people > (play.batterRun ? 1 : 0) + (play.stances || 0) ? '선수 이동' : '',
          play.balls && !play.trackingPan ? '공 이동' : ''
        ]
      : [])
  ]
    .filter(Boolean)
    .join(' · ')
}

export function fieldPlays(d, idx) {
  const events = d.analysis?.vision?.events ?? []
  const scenes = []
  const valid = new Map(
    events.filter((e) => e.kind === 'pitch' && considered(e) && !idx.blocked(e)).map((e) => [e.id, e.ms])
  )
  const bats = new Set(
    events
      .filter((e) => ['swing', 'bunt'].includes(e.kind) && considered(e) && !idx.blocked(e))
      .map((e) => e.related)
  )
  let scene
  for (const e of events) {
    if (e.kind === 'pitch' || e.kind === 'repeat') {
      if (scene) scene.next = e.ms
      scene = null
      continue
    }
    if (
      !considered(e) ||
      (e.related && !valid.has(e.related)) ||
      (!['run', 'stance', 'throw'].includes(e.kind) &&
        !(e.kind === 'flight' && ['field', 'running'].includes(e.view)))
    )
      continue
    if (idx.blocked(e) || (e.related && range(idx.stops, 'start', valid.get(e.related), e.ms + 1).length))
      continue
    if (
      !scene ||
      (scene.shot == null && !e.related) ||
      scene.shot !== e.shotStart ||
      scene.parent !== e.related ||
      e.ms - scene.end > 320 ||
      range(idx.stops, 'start', scene.ms, e.ms + 1).length
    ) {
      if (scene) scene.next = e.ms
      scene = {
        ms: e.ms,
        end: e.endMs,
        known: e.confirmed,
        actions: [],
        shot: e.shotStart,
        parent: e.related,
        people: 0,
        balls: 0,
        routes: [],
        arrivals: [],
        changes: []
      }
      scenes.push(scene)
    }
    scene.actions.push(e.id)
    scene.end = Math.max(scene.end, e.endMs)
    scene.known = Math.max(scene.known, e.confirmed)
    if (e.kind === 'run' || e.kind === 'stance') {
      scene.people++
      if (e.signals.includes('headSlide')) scene.slide = true
      if (e.signals.includes('zoomSecond')) scene.zoomSecond = true
      if (e.signals.includes('zoomThird')) scene.zoomThird = true
      if (e.signals.includes('besideThrow')) scene.besideFirst = true
      if (e.signals.includes('basePose')) scene.stances = (scene.stances ?? 0) + 1
      if (e.uniform?.role === 'attack') scene.attack = true
      if (e.uniform?.role === 'defense') scene.defense = true
      if (bats.has(e.related) && e.signals?.includes('batterRun')) scene.batterRun = e.id
      const route = e.kind === 'run' && direction(e)
      if (route) {
        scene.routes.push(route)
        if (feetSlide(e.player).size) scene.feet = true
      }
    }
    if (e.ball.length) {
      scene.balls++
      if (e.signals?.includes('trackingPan')) scene.trackingPan = true
      const path = incoming(e)
      if (path) scene.arrivals.push(path)
    }
  }
  const byId = new Map(events.filter((e) => e.kind === 'run' || e.kind === 'stance').map((e) => [e.id, e]))
  for (const s of scenes) {
    for (const route of s.routes) {
      const nearby = atFirst(route, s, byId)
      if (nearby) route.nearby = nearby
    }
    const b = idx.at(s.ms)
    if (!b.score) continue
    const until = Math.min(s.next ?? Infinity, s.end + 6500)
    const stop = range(idx.breaks, 'start', s.ms, until)[0]
    let limit = stop?.start ?? until
    const changes = range(d.graphics ?? [], 'confirmed', s.ms, limit)
    const half = changes.find((g) => g.field === 'side' && b.side && g.value !== b.side)
    if (half) limit = half.at
    const bases = changes.find(
      (g) => g.field === 'bases' && g.at >= s.ms && g.confirmed < limit && g.value !== b.bases
    )
    if (bases && b.bases != null)
      s.changes.push({ known: bases.confirmed, text: occupied(b.bases) + ' → ' + occupied(bases.value) })
    const outs = range(d.counts, 'confirmed', s.ms, limit).find(
      (c) => c.at >= s.ms && c.values[2] > b.counts?.[2] && d.events[c.event]?.inning === b.inning
    )
    if (outs) s.changes.push({ known: outs.confirmed, text: '아웃 ' + b.counts[2] + ' → ' + outs.values[2] })
    const score = range(d.events, 'confirmed', s.ms, limit).find(
      (e) => e.at >= s.ms && e.type === 'score' && e.inning === b.inning
    )
    if (score)
      s.changes.push({
        known: score.confirmed,
        text: '점수 ' + b.score.join('–') + ' → ' + score.away + '–' + score.home
      })
    s.changes.sort((a, b) => a.known - b.known)
  }
  for (const scene of scenes) delete scene.next
  return scenes.filter((s) => s.people || s.balls)
}
