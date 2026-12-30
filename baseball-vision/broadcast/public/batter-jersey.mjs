import { nextView } from './follow.mjs'
import { range, upper } from './time-index.mjs'

// Rank the entire vocabulary before consulting either a name or a batting
// order. In profile a fold can look like a second digit. Require two clear
// observations of the complete pair on the same track, with a distinct
// runner-up margin both overall and on the second independent reading.
export function readBatterNumber(e, idx) {
  if (e.kind !== 'pitch' || e.hold || e.view !== 'plate' || !e.batterJerseys?.length) return
  const readings = e.batterJerseys
    .map(({ no, points }) => {
      const hits = points.filter(
        (p) => p.weight >= 350 && !idx.blocked({ startMs: p.ms, endMs: p.ms, ms: p.ms })
      )
      const ranked = [...hits].sort((a, b) => b.weight - a.weight)
      const first = ranked[0]
      const support = ranked.find((p) => Math.abs(p.ms - first.ms) >= 70)
      const score = hits.reduce((n, p) => n + p.weight ** 2, 0)
      return { no, hits, first, second: support?.weight ?? 0, score }
    })
    .sort((a, b) => b.score - a.score)
  const [best, ...others] = readings
  if (
    best.second < 700 ||
    best.first.weight < 1000 ||
    best.score < 1.3 * (others[0]?.score ?? 0) ||
    others.some((r) => best.second < r.second + 150)
  )
    return
  const points = best.hits.filter((p) => p.weight >= 700).map(({ ms, x, y }) => ({ ms, x, y }))
  return {
    role: 'batter',
    no: best.no,
    ms: e.ms,
    pitchId: e.id,
    best: best.first.ms,
    known: Math.max(e.confirmed, points.at(-1).ms),
    frames: points.length,
    points
  }
}

function matchingBatter(lineup, side, no) {
  const choices = lineup.filter((p) => p.side === side && p.slot !== 'P' && p.no === no)
  if (choices.length === 1) return choices[0]
}

function namedReading(p, r, lineup) {
  const who = p.linked ?? p.identity
  if (!who?.side || who.ambiguous || who.fromSlot || who.fromNumber || !who.batter || !who.no) return
  const hitter = matchingBatter(lineup, who.side, r.no)
  if (!hitter) return
  return {
    ...r,
    known: Math.max(r.known, p.linked?.known ?? 0),
    side: who.side,
    name: hitter.name,
    slot: hitter.slot,
    caption: who.batter,
    captionNo: who.no,
    status: hitter.name === who.batter && who.no === r.no ? 'agree' : 'conflict'
  }
}

const measured = (p) =>
  p &&
  !p.conflicts.length &&
  !p.actions[0].hold &&
  p.actions[0].view === 'plate' &&
  p.actions[0].ball.length >= 5 &&
  p.actions[0].player.length >= 5 &&
  p.actions[0].platePlayers?.batter?.length >= 2
const atPlate = (p, follow) =>
  nextView(follow.get(p.id)) === 'plate' && p.actions.every((a) => a.kind === 'pitch' || a.kind === 'swing')

// A lateral throw from home after two strikes is useful for a reviewer
// when the next batter appears without the scoreboard. It cannot tell us
// the call or distinguish a foul from a strikeout by itself.
function previousThrow(d, t, prev, watch, next) {
  const e = prev.returnFlight
  const who = prev.linked ?? prev.identity
  if (
    !e ||
    watch?.cut !== null ||
    !e.signals.includes('acrossInfield') ||
    e.confirmed > watch.known ||
    watch.known >= next.ms ||
    prev.prior.batter !== t.batter ||
    who.batter !== t.batter ||
    who.ambiguous ||
    who.fromSlot ||
    who.fromNumber ||
    who.side !== t.side ||
    prev.actions.some((a) => a.confirmed >= e.ms) ||
    d.analysis.plays?.some((r) => r.ms >= prev.ms && r.ms < next.ms)
  )
    return
  const swing = prev.actions.find((a) => a.kind === 'swing')
  return {
    id: e.id,
    ms: e.ms,
    known: e.confirmed,
    samples: e.ball.length,
    pitchId: prev.id,
    ...(swing ? { swingId: swing.id } : {})
  }
}

// At the end of a half, a replay of the previous hitter may be the last
// close-up. Accept only a back measured during a NEW delivery. The prior
// lineup sighting and the R/H/E table confirmed by the opposite half are
// independent checks. This never creates a caption, a result or a pitcher.
function closingBatter(d, idx, table, turns, anchors, byId, readings, follow, lineup) {
  const i = upper(turns, 'start', table.at) - 1
  const t = turns[i]
  if (
    !t ||
    t.inning !== table.inning ||
    t.side !== table.side ||
    !t.lastPitchMs ||
    !t.slot ||
    t.links?.some((a) => a.ms > t.lastPitchMs)
  )
    return
  const prev = byId.get(t.pitchIds.at(-1))
  if (
    !measured(prev) ||
    !atPlate(prev, follow) ||
    prev.continued ||
    prev.prior.bases !== 0 ||
    prev.prior.counts?.[1] !== 2 ||
    prev.prior.counts[2] !== 1 ||
    t.last.bases !== 0 ||
    !prev.prior.counts.every((v, k) => v === t.last.counts?.[k]) ||
    !prev.prior.score?.every((v, k) => v === table.totals[k][0])
  )
    return
  const tail = range(anchors, 'ms', prev.ms, table.at + 1).map((e) => byId.get(e.id))
  if (
    !tail.length ||
    tail.length > 3 ||
    tail.some(
      (p, k) =>
        !measured(p) ||
        p.linked ||
        p.prior.score ||
        p.prior.batter ||
        p.prior.pitcher ||
        p.ms < t.end ||
        p.ms - (tail[k - 1] ?? prev).ms < 5000 ||
        p.ms - (tail[k - 1] ?? prev).ms > 40000 ||
        (k !== tail.length - 1 && !atPlate(p, follow))
    )
  )
    return
  const end = tail.at(-1)
  if (
    table.at - end.ms > 30000 ||
    nextView(follow.get(end.id)) !== 'field' ||
    !end.actions.some((e) => e.kind === 'inplay') ||
    !end.actions.some((e) => e.kind === 'swing') ||
    !end.actions.some(
      (e) => (e.kind === 'run' && e.player.length >= 6) || (e.kind === 'flight' && e.ball.length >= 6)
    ) ||
    tail.some((p) => follow.get(p.id).known >= table.at || p.actions.some((a) => a.confirmed >= table.at)) ||
    range(idx.stops, 'start', prev.ms, table.at + 1).length ||
    range(d.events, 'confirmed', prev.ms, table.at + 1).length ||
    range(d.counts, 'confirmed', prev.ms, table.at + 1).length ||
    range(d.graphics, 'confirmed', prev.ms, table.at).some((g) =>
      ['batter', 'slot', 'side', 'batterNo', 'bases', 'call', 'final'].includes(g.field)
    )
  )
    return
  const reads = tail.map((p) => readings.get(p.id)).filter(Boolean)
  if (!reads.length || reads.some((r) => r.no !== reads[0].no || r.known >= table.at)) return
  const hitter = matchingBatter(lineup, t.side, reads[0].no)
  const slot = 1 + (t.slot % 9)
  if (!hitter || hitter.slot !== slot || hitter.name === t.batter) return
  const earlier = turns.slice(0, i).findLast((u) => u.side === t.side && u.slot === slot)
  if (!earlier || earlier.no !== hitter.no || earlier.batter !== hitter.name) return
  const { side, inning } = t
  const { name: batter, no } = hitter
  const known = table.known
  const jerseys = reads.map((r) => ({ ...r, known, side, inning, slot, name: batter, status: 'candidate' }))
  const previousReturn = previousThrow(d, t, prev, follow.get(prev.id), tail[0])
  return {
    side,
    inning,
    slot,
    batter,
    no,
    known,
    start: tail[0].ms,
    ms: end.ms,
    pitchId: end.id,
    pitchIds: tail.map((p) => p.id),
    numberId: reads[0].pitchId,
    earlier: earlier.start,
    previous: prev.ms,
    previousBatter: t.batter,
    ...(previousReturn ? { previousReturn } : {}),
    table: table.at,
    jerseys
  }
}

export function battingNumbers(d, idx, turns, groups, anchors, tables) {
  const lineup = d.analysis?.lineup ?? []
  const byId = new Map(),
    readings = new Map()
  const batterJerseys = [],
    gapTurns = []
  for (const group of groups)
    for (const p of group.pitches) {
      byId.set(p.id, p)
      const read = readBatterNumber(p.actions[0], idx)
      if (!read) continue
      readings.set(p.id, read)
      const named = namedReading(p, read, lineup)
      if (named) batterJerseys.push(named)
    }
  if (readings.size) {
    const follow = new Map((d.analysis?.vision?.follow ?? []).map((f) => [f.pitchId, f]))
    for (const table of tables) {
      const result = closingBatter(d, idx, table, turns, anchors, byId, readings, follow, lineup)
      if (!result) continue
      const { jerseys, ...gap } = result
      gapTurns.push(gap)
      batterJerseys.push(...jerseys)
    }
  }
  return { batterJerseys: batterJerseys.sort((a, b) => a.ms - b.ms), gapTurns }
}

export function gapDescription(g) {
  return (
    g.inning +
    '회' +
    (g.side === 'home' ? '말' : '초') +
    ' · ' +
    g.slot +
    '번 ' +
    g.batter +
    ' #' +
    g.no +
    ' 후보 · ' +
    g.previousBatter +
    ' 다음 타순 · 투구 ' +
    g.pitchIds.length +
    '구 · 타격 후 공수 교대 · 이름 자막 없음' +
    (g.pitcherNumbers?.length
      ? ' · ' +
        g.pitcherNumbers
          .map((r) => g.pitchIds.indexOf(r.pitchId) + 1 + '구 투수 #' + r.no + ' ' + r.name + ' 후보')
          .join(' / ')
      : '') +
    (g.previousReturn
      ? ' · 직전 ' +
        g.previousBatter +
        ' 타석은 2스트라이크에서 ' +
        (g.previousReturn.swingId ? '스윙 포착' : '스윙 미관측') +
        ' · 홈에서 옆으로 송구 후보 · 삼진 여부 확인'
      : '')
  )
}

// The throw alone might follow a foul ball. Require the original hitter
// walking through the box, then a different number on the first delivery,
// verified against an earlier appearance, and the half-inning table. Treat
// it as a suggestion only, without fabricating an intermediate out lamp.
export function crossedStrikeouts(d, turns, groups, gaps, estimates) {
  const byId = new Map(groups.map((g) => [g.last.id, g]))
  const watch = new Map((d.analysis?.vision?.follow ?? []).map((f) => [f.pitchId, f]))
  for (const gap of gaps) {
    const r = gap.previousReturn
    if (!r || gap.numberId !== gap.pitchIds[0]) continue
    const f = watch.get(r.pitchId),
      group = byId.get(r.pitchId),
      p = group?.last
    const t = turns.find(
      (t) =>
        t.lastPitchMs === gap.previous &&
        t.batter === gap.previousBatter &&
        t.side === gap.side &&
        t.inning === gap.inning
    )
    if (
      !f?.cross ||
      !p ||
      !t ||
      t.estimate ||
      t.recap ||
      t.recordMs != null ||
      group.record ||
      group.held ||
      group.automatic ||
      p.prior.pitchTally == null ||
      !p.prior.pitcher ||
      p.identity.pitcherAmbiguous ||
      p.identity.pitcherFromNumber ||
      p.identity.slot !== t.slot ||
      p.identity.side !== t.side ||
      p.after.call ||
      p.actions[0].ball.length < 8 ||
      p.actions[0].signals.includes('timeSignal') ||
      p.actions[0].review === 'reject' ||
      !p.returnFlight ||
      p.returnFlight.ball.length < 6 ||
      p.returnFlight.shotStart !== p.actions[0].shotStart ||
      Math.abs(f.cross.at(-1)[0] - r.ms) > 2100 ||
      d.analysis.vision.losses?.some((b) => b.start <= gap.table && b.ms >= p.ms)
    )
      continue
    const swinging = !!r.swingId
    if (
      swinging &&
      !p.actions.some((a) => a.id === r.swingId && a.player.length >= 6 && a.signals.includes('swingArc'))
    )
      continue
    const label = '삼진 가능'
    const reason = [
      '2스트라이크 · 주자 없음',
      swinging ? '스윙 포착' : '스윙 미관측',
      '타자 상의가 홈을 가로지르는 이동 ' + f.cross.length + '점',
      '포수 쪽에서 옆으로 송구 ' + r.samples + '점',
      '다음 타순 #' + gap.no + ' ' + gap.batter + ' 후보와 공수 교대 대조',
      '아웃 표시·판정 자막 미확인'
    ].join(' · ')
    const hint = {
      pitchId: p.id,
      ms: p.ms,
      known: gap.known,
      code: 'K',
      label,
      reason,
      crossing: { returnId: r.id, nextId: gap.numberId, seen: f.known, points: f.cross.length }
    }
    group.estimate = t.estimate = hint
    const { slot, batter, no, side, inning } = t
    const { pitcher, pitcherNo } = p.identity
    estimates.push({ ...hint, slot, batter, no, side, inning, pitcher, pitcherNo })
  }
  estimates.sort((a, b) => a.ms - b.ms)
}
