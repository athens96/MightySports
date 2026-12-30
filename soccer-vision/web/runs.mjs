// Wide support runs, measured independently from the subsequent choice of pass.
import { atPlayhead, checkCoaching, frameIndex, opposite } from './match.mjs'
import { observationBuffer, observedDirection } from './tactics.mjs'
import { laneOptions, savedDirection, csvCell } from './progression.mjs'

const EPS = 1e-6
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const field = (p) => p && p.xy[0] >= 0 && p.xy[0] <= 105 && p.xy[1] >= 0 && p.xy[1] <= 68
const ref = (p) => ({ id: p.id, label: p.label, xy: p.xy, side: p.side })
const records = (row) => [...row.people.values()].filter((p) => p.side === 'H' || p.side === 'A')
const wide = (p) => field(p) && !p.keeper && Math.abs(p.xy[1] - 34) >= 12.5
const role = (p, side) => field(p) && !p.keeper && p.side === side
const between = (a, b, x) => a + (b - a) * x
const measured = (row) => {
  const f = row.frame,
    p = row.owner
  return (
    !!p &&
    f.b.length === 6 &&
    f.b[2] >= 0.1 &&
    !['flow', 'air', 'manual'].includes(f.b[3]) &&
    !f.ballReviewed &&
    dist(p.xy, f.b.slice(4)) <= 2.35
  )
}
const gap = (o, c, s) => s * (o.xy[0] - c.xy[0])
const movement = (a, b, dt) => dist(a.xy, b.xy) < 0.92 + 11.3 * dt
const near = (p, rivals) =>
  rivals.map((q) => ({ ...ref(q), metres: dist(p.xy, q.xy) })).sort((a, b) => a.metres - b.metres)[0]
export const runTitles = { overlap: '오버래핑', underlap: '언더래핑' }

function spacing(entries, side) {
  const a = entries[0],
    b = entries.at(-1)
  const rivals = (r) => records(r.row).filter((p) => p.side === opposite(side))
  const before = rivals(a),
    after = rivals(b)
  if (Math.min(before.length, after.length) < 5 || Math.max(before.length, after.length) > 11) return null
  const stable = new Set()
  for (const p of before) {
    let prev = a
    if (
      entries.every((q) => {
        const target = q.row.people.get(p.id)
        const valid =
          field(target) &&
          target.side === p.side &&
          movement(prev.row.people.get(p.id), target, q.row.t - prev.row.t)
        prev = q
        return valid
      })
    )
      stable.add(p.id)
  }
  if (stable.size < 4) return null
  const start = near(a.c, before),
    end = near(b.c, after),
    runner = near(b.o, after)
  if (![start, end, runner].every((p) => stable.has(p.id))) return null
  const guard = b.row.people.get(start.id)
  return {
    start,
    end,
    runner,
    guard: ref(guard),
    separation: dist(b.c.xy, guard.xy) - start.metres,
    toRunner: dist(b.o.xy, guard.xy),
    carrierDelta: end.metres - start.metres
  }
}

function snapshot(d) {
  const { row, c, o } = d
  return { at: row.t, carrier: ref(c), runner: ref(o), people: records(row).map(ref) }
}

// Look back from the first sustained lead. A depth crossing on its own is
// ambiguous: the carrier could have backed up, or the camera could have cut.
function assess(samples, probe, team, sign, fps) {
  const { crossing, carrier, runner, outer } = probe
  const items = []
  let next
  for (let i = samples.length - 1; i >= 0; i--) {
    const row = samples[i]
    if (crossing - row.t > 2.25) break
    const c = row.people.get(carrier),
      o = row.people.get(runner)
    if (!role(c, team) || !role(o, team) || !wide(c) || Math.sign(c.xy[1] - 34) !== Math.sign(o.xy[1] - 34)) break
    if (row.owner && row.owner.id !== carrier) break
    if (row.frame.b[3] === 'air' || row.frame.ballReviewed) break
    if (next) {
      const dt = next.row.t - row.t
      if (!movement(c, next.c, dt) || !movement(o, next.o, dt)) break
    }
    const lateral = (o.xy[1] - c.xy[1]) * outer
    if (Math.abs(row.t - crossing) <= 0.38 && lateral * (probe.kind === 'overlap' ? 1 : -1) < 1.15) break
    const entry = { row, c, o, lateral, depth: gap(o, c, sign), index: i }
    items.push(entry)
    next = entry
  }
  items.reverse()
  if (items.length < 4) return null
  const b = items.at(-1)
  if (b.depth < 1.5 - EPS || b.row.t < crossing + 0.115 - EPS || Math.abs(b.lateral) > 13) return null
  const candidates = items.filter((q) => q.row.t < crossing - 0.25 && q.depth <= -1.8 && b.row.t - q.row.t >= 0.64)
  const a = candidates.find((q) => {
    const metres = sign * (b.o.xy[0] - q.o.xy[0])
    const seconds = b.row.t - q.row.t
    return (
      metres >= 5 - EPS &&
      metres >= 2.65 * seconds &&
      metres <= 11 * seconds + 0.6 &&
      sign * (b.c.xy[0] - q.c.xy[0]) >= -2.5
    )
  })
  if (!a) return null
  const series = items.slice(items.indexOf(a))
  const anchors = series.filter((q) => measured(q.row) && q.row.owner.id === carrier)
  const decision = anchors.at(-1)
  if (!decision || anchors.length < 2 || decision.row.t - anchors[0].row.t < 0.09 - EPS) return null
  const nearCross = anchors.filter((q) => Math.abs(q.row.t - crossing) <= 0.49)
  if (
    !nearCross.length ||
    decision.row.t < crossing - 0.34 ||
    b.row.t - decision.row.t > Math.max(0.55, 1.55 / fps)
  )
    return null
  const first = series.find((q) => q.row.t >= crossing - EPS)
  if (!first) return null
  const lane = laneOptions(samples.slice(0, decision.index + 1), team, sign).find((p) => p.to === runner)
  const scene = b.row.frame.scene
  const id = ['w', scene, team, carrier, runner, probe.kind, b.row.t].join('/')
  const side = outer * sign === -1 ? 'left' : 'right'
  return {
    id,
    scene,
    team,
    sign,
    kind: probe.kind,
    flank: side,
    start: a.row.t,
    known: b.row.t,
    crossing,
    carrier: ref(b.c),
    runner: ref(b.o),
    advance: sign * (b.o.xy[0] - a.o.xy[0]),
    width: probe.width,
    before: a.depth,
    after: b.depth,
    seconds: b.row.t - a.row.t,
    decision: snapshot(decision),
    path: series.map((p) => ({ t: p.row.t, runner: p.o.xy, carrier: p.c.xy })),
    opening: snapshot(a),
    cross: snapshot(first),
    finish: snapshot(b),
    corridor: lane ?? null,
    anchors: anchors.length,
    defense: spacing(series, team)
  }
}

function crossing(a, b, c, o, sign) {
  const cp = a.people.get(c.id),
    op = a.people.get(o.id)
  if (!role(cp, c.side) || !role(op, c.side)) return null
  const first = gap(op, cp, sign),
    last = gap(o, c, sign)
  if (first >= 0 || last < 0) return null
  const ratio = -first / (last - first)
  const outer = Math.sign(c.xy[1] - 34)
  const lateral = between(op.xy[1] - cp.xy[1], o.xy[1] - c.xy[1], ratio) * outer
  if (Math.abs(lateral) < 1.7 || Math.abs(lateral) > 11.5) return null
  return {
    carrier: c.id,
    runner: o.id,
    outer,
    sign,
    kind: lateral > 0 ? 'overlap' : 'underlap',
    width: Math.abs(lateral),
    crossing: between(a.t, b.t, ratio)
  }
}

export function markRun(ed, settings, q, review, note = '') {
  const wingReviews = (ed.wingReviews || []).filter((e) => e.id !== q.id)
  if (review !== 'auto')
    wingReviews.push({
      id: q.id,
      start: q.start,
      at: q.known,
      from: q.carrier.id,
      to: q.runner.id,
      scene: q.scene,
      side: q.team,
      review,
      note
    })
  checkCoaching({ ...ed, wingReviews }, settings)
  ed.wingReviews = wingReviews
}

function linkFor(q, passes, r, t, ed) {
  const leg = passes.find(
    (p) =>
      p.team === q.team &&
      p.scene === q.scene &&
      p.known <= t &&
      p.start >= q.crossing - 0.5 &&
      p.start <= q.known + 2.1
  )
  if (!leg?.supported || leg.from !== q.carrier.id || leg.start < q.decision.at - EPS) return null
  const fromIndex = frameIndex(r.frames, q.decision.at)
  const start = r.frames[fromIndex]
  if (!start) return null
  const until = frameIndex(r.frames, leg.start)
  let last = start.t,
    lastOwned = start.t
  for (let i = fromIndex; i <= until; i++) {
    const f = r.frames[i]
    if (
      !f.map ||
      f.state !== 'play' ||
      f.scene !== q.scene ||
      (start.period && f.period && start.period !== f.period) ||
      f.t - last > 1.55 / r.fps ||
      (f.owner != null && f.owner !== q.carrier.id) ||
      [...(ed.skip || []), ...(r.settings.skip || [])].some(([a, b]) => a <= f.t && b > last)
    )
      return null
    if (f.owner === q.carrier.id) lastOwned = f.t
    if (f.t - lastOwned > 0.55) return null
    last = f.t
  }
  return {
    kind: leg.to === q.runner.id ? 'served' : 'other',
    at: leg.end,
    known: leg.known,
    release: leg.start,
    to: leg.to,
    target: leg.target,
    point: leg.b,
    progress: leg.progress,
    id: leg.id
  }
}

export function runSummary(runs) {
  const valid = runs.filter((q) => q.review !== 'hold')
  const overlaps = valid.filter((q) => q.kind === 'overlap').length
  const links = valid.filter((q) => q.link)
  return {
    total: valid.length,
    overlaps,
    underlaps: valid.length - overlaps,
    observedLinks: links.length,
    served: links.filter((q) => q.link.kind === 'served').length,
    held: runs.length - valid.length
  }
}
export function runCSV(runs) {
  const head = [
    '팀',
    '장면',
    '종류',
    '측면',
    '시작 초',
    '추월 초',
    '판독 초',
    '보유자 ID',
    '보유자',
    '침투자 ID',
    '침투자',
    '침투 전진 m',
    '추월 간격 m',
    '경로 비교 시각 초',
    '보유자 수비 간격 차이 m',
    '패스 수신자 ID',
    '수신 초',
    '패스 판독 초',
    '검토',
    '메모'
  ]
  const rows = runs.map((q) => [
    q.team,
    q.scene,
    runTitles[q.kind],
    q.flank === 'left' ? '왼쪽' : '오른쪽',
    q.start,
    q.crossing,
    q.known,
    q.carrier.id,
    q.carrier.label,
    q.runner.id,
    q.runner.label,
    q.advance,
    q.width,
    q.decision.at,
    q.defense?.carrierDelta,
    q.link?.to,
    q.link?.at,
    q.link?.known,
    { auto: '후보', keep: '직접 확인', hold: '보류' }[q.review],
    q.note
  ])
  return '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')
}

// Each frame is visited once during live playback. Rewind by filtering the
// first-known timestamps. Camera and period boundaries end every open probe.
export function wingIndex(r, ed, team, directionFor = (f) => savedDirection(ed, team, f)) {
  let found = [],
    samples = [],
    pending = [],
    lastWide = null,
    prev = null,
    period = null,
    scene = null,
    next = 0,
    ri = 0
  let source = r.frames,
    revision = '',
    read = observationBuffer(r.fps),
    ranges = []
  const seen = []
  function covered(row, sign) {
    const first = frameIndex(samples, row.t - 0.6)
    const p = row.owner
    const paired =
      first >= 0 &&
      records(row).some(
        (q) =>
          q.id !== p.id &&
          role(q, team) &&
          Math.abs(q.xy[0] - p.xy[0]) <= 14 &&
          Math.abs(q.xy[1] - p.xy[1]) <= 12 &&
          samples.slice(first).every((s) => role(s.people.get(p.id), team) && role(s.people.get(q.id), team))
      )
    const last = seen.at(-1)
    seen.push({
      t: row.t,
      directed: (last?.directed || 0) + Number(!!sign),
      paired: (last?.paired || 0) + Number(paired)
    })
  }
  const clear = () => {
    pending = []
    samples = []
    lastWide = null
    period = scene = null
  }
  function reset() {
    clear()
    found = []
    next = ri = 0
    prev = null
    seen.length = 0
    read = observationBuffer(r.fps)
    ranges = [...(r.settings.skip || []), ...(ed.skip || [])].sort((a, b) => a[0] - b[0])
    source = r.frames
  }
  function visit(i, visible) {
    const raw = r.frames[i],
      t = raw.t
    while (ri < ranges.length && ranges[ri][1] <= (prev?.t ?? t)) ri++
    const bad = raw.state !== 'play' || !raw.map || ranges[ri]?.[0] <= t
    if (
      bad ||
      raw.scene !== scene ||
      (period && raw.period && raw.period !== period) ||
      (prev && (t - prev.t > 1.55 / r.fps || t <= prev.t))
    )
      clear()
    prev = raw
    if (bad) return
    scene = raw.scene
    period ||= raw.period
    const row = read(raw, visible, i)
    const a = samples.at(-1)
    samples.push(row)
    while (samples.length && t - samples[0].t > 3.9) samples.shift()
    if (row.owner) {
      if (row.owner.id !== lastWide?.owner.id) pending = []
      lastWide = row.owner.side === team && wide(row.owner) && measured(row) ? row : null
    }
    if (!lastWide || t - lastWide.t > 0.6) return
    const c = row.people.get(lastWide.owner.id)
    if (!wide(c) || c.side !== team) return
    const sign = directionFor(raw) || observedDirection(samples, team)
    if (lastWide === row) covered(row, sign)
    if (!a) return
    if (!sign) {
      pending = []
      return
    }
    for (const p of row.people.values()) {
      if (p.id === c.id || !role(p, team) || Math.abs(p.xy[0] - c.xy[0]) > 6) continue
      const run = crossing(a, row, c, p, sign)
      if (run) pending.push(run)
    }
    pending = pending.filter((probe) => {
      if (t - probe.crossing > 1.5 || sign !== probe.sign || c.id !== probe.carrier) return false
      const p = row.people.get(probe.runner)
      if (!role(p, team) || gap(p, c, sign) < -0.4) return false
      if (gap(p, c, sign) < 1.5 - EPS) return true
      const accepted = assess(samples, probe, team, sign, r.fps)
      if (!accepted) return true
      if (
        !found.some((q) => q.scene === scene && t - q.known < 3.7 && q.runner.id === p.id && q.carrier.id === c.id)
      )
        found.push(accepted)
      return false
    })
  }
  function through(until = Infinity, passes = []) {
    const visible = atPlayhead(ed, until)
    const key = JSON.stringify([visible.players, ed.skip, ed.directions, ed.periodDirections, r.settings.skip])
    if (source !== r.frames || revision !== key || next > source.length || (next && source[next - 1] !== prev))
      reset()
    revision = key
    const end = frameIndex(r.frames, until)
    while (next <= end) visit(next++, visible)
    const marks = new Map((ed.wingReviews || []).map((q) => [q.id, q]))
    const list = []
    for (const q of found) {
      if (q.known > until) break
      const m = marks.get(q.id)
      const current =
        m?.at === q.known &&
        m.start === q.start &&
        m.scene === q.scene &&
        m.side === team &&
        m.from === q.carrier.id &&
        m.to === q.runner.id
      list.push({
        ...q,
        review: current ? m.review : 'auto',
        note: current ? m.note : '',
        link: linkFor(q, passes, r, until, ed)
      })
    }
    return list
  }
  through.coverage = (t = Infinity, from = -Infinity) => {
    const end = frameIndex(seen, t),
      begin = frameIndex(seen, from - 0.0001)
    if (end < 0 || begin >= end) return { wide: 0, directed: 0, paired: 0, latest: null }
    return {
      wide: end - begin,
      directed: seen[end].directed - (seen[begin]?.directed || 0),
      paired: seen[end].paired - (seen[begin]?.paired || 0),
      latest: seen[end].t
    }
  }
  return through
}
