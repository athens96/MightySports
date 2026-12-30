import { ongoing, outcomes } from './scoring.mjs'
import { fromPitch } from './field-plays.mjs'
import { actionLabel } from './observations.mjs'

// A named turn can contain multiple interrupted runs of deliveries. Keep
// their actual observations in source order, including a recovered name only
// once. No delivery count or result comes from the comparison scorebook.
export function plateLog(d, game) {
  const groups = new Map(),
    pitches = new Map(),
    observations = new Map()
  const records = new Map(),
    changes = new Map(),
    attached = new Set()
  const after = new Map()
  for (const s of game.field) {
    if (!s.parent || !(s.routes.length || s.arrivals.length || s.trackingPan || s.attack || s.defense))
      continue
    const scenes = after.get(s.parent) ?? []
    scenes.push(s)
    after.set(s.parent, scenes)
  }
  for (const g of game.groups) {
    for (const p of g.pitches) {
      groups.set(p.id, g)
      pitches.set(p.id, p)
      if (p.record) observations.set(p.record, p)
    }
    if (g.automatic) observations.set(g.automatic, g.last)
  }
  for (const p of game.plays) if (!ongoing(p.code)) records.set(p.ms, p)
  const edits =
    d.analysis?.revisions ??
    d.analysis?.plays?.map((play) => ({ play, known: Math.max(d.sourceMs, play.ms) })) ??
    []
  for (const [revision, { play, known }] of edits.entries())
    if (play && !ongoing(play.code)) changes.set(play.ms, { known, revision })

  function delivery(p) {
    const first = p.actions[0]
    const who = p.linked ?? p.identity
    const swing = p.actions.find((a) => a.kind === 'swing')
    const bunt = p.actions.find((a) => a.kind === 'bunt')
    const thrown = p.returnFlight
    const contact = p.actions.find((a) => a.kind === 'contact' && a.ball.length)
    const field = after
      .get(p.id)
      ?.filter((s) => fromPitch(s, p).length)
      .map((s) => ({
        known: s.known,
        runners: s.routes.filter((r) => !r.exit).map((r) => r.to),
        ...(s.routes.some((r) => r.exit) ? { firstExit: true } : {}),
        ...(s.routes.some((r) => r.nearby) ? { nearby: true } : {}),
        throws: s.arrivals.map((r) => r.to),
        ...(s.attack ? { attack: true } : {}),
        ...(s.defense ? { defense: true } : {}),
        ...(s.trackingPan ? { pan: true } : {})
      }))
    return {
      pitchId: p.id,
      ms: p.ms,
      known: first.confirmed,
      samples: first.ball.length,
      ...(p.prior.counts ? { counts: p.prior.counts } : {}),
      ...(p.countEvidence ? { countEvidence: p.countEvidence } : {}),
      ...(who.pitcher && !who.pitcherAmbiguous && !who.pitcherFromNumber
        ? { pitcher: who.pitcher, pitcherNo: who.pitcherNo }
        : {}),
      ...(p.linked ? { linked: p.linked.known } : {}),
      ...(swing ? { swing: { ms: swing.ms, known: swing.confirmed } } : {}),
      ...(p.banner ? { banner: p.banner } : {}),
      ...(p.baseCall
        ? {
            baseCall: {
              id: p.baseCall.id,
              ms: p.baseCall.ms,
              known: p.baseCall.confirmed,
              label: actionLabel(p.baseCall)
            }
          }
        : {}),
      ...(bunt ? { bunt: { ms: bunt.ms, known: bunt.confirmed, samples: bunt.bat.length } } : {}),
      ...(thrown
        ? {
            returnFlight: {
              id: thrown.id,
              ms: thrown.ms,
              known: thrown.confirmed,
              samples: thrown.ball.length,
              gap: thrown.signals.includes('aboveFrame')
            }
          }
        : {}),
      ...(contact
        ? {
            contact: true,
            exit: { ms: contact.ms, known: contact.confirmed, samples: contact.ball.length }
          }
        : {}),
      ...(field?.length ? { field } : {}),
      ...(p.conflicts.length ? { conflict: true } : {})
    }
  }
  const same = (t, p) =>
    t &&
    p &&
    t.inning === p.inning &&
    t.side === p.side &&
    t.batter === p.batter &&
    (!t.no || !p.no || t.no === p.no) &&
    (!t.slot || !p.slot || t.slot === p.slot)
  function result(t, p, direct, automatic) {
    if (direct) {
      attached.add(direct)
      return { basis: 'review', code: direct.code, ms: direct.ms, ...changes.get(direct.ms) }
    }
    const group = p && groups.get(p.id)
    if (automatic) {
      attached.add(automatic)
      return {
        basis: group.recap ? 'recap' : 'caption',
        code: automatic.code,
        ms: p.ms,
        known: group.recap?.known ?? p.known
      }
    }
    if (group?.held && group.last === p) return { basis: 'hold' }
    if (t.recap?.conflict || p?.conflicts.length) return { basis: 'conflict' }
    if (t.recap) return { basis: 'summary', code: t.recap.code, known: t.recap.known }
    if (group?.estimate && group.estimate.pitchId === p.id) {
      const { label, known, reason, code } = group.estimate
      return { basis: 'estimate', label, known, reason, code }
    }
    return { basis: 'open' }
  }
  const rows = []
  for (const t of game.turns) {
    const ids = new Set([...t.pitchIds, ...(t.links ?? []).map((l) => l.pitchId)])
    const actual = [...ids]
      .map((id) => pitches.get(id))
      .filter(Boolean)
      .sort((a, b) => a.ms - b.ms)
    const last = actual.at(-1)
    const g = last && groups.get(last.id)
    const direct = records.get(t.recordMs)
    const tentative = g?.last === last && same(t, g?.automatic) ? g.automatic : undefined
    const outcome = result(t, last, direct, tentative)
    rows.push({
      side: t.side,
      inning: t.inning,
      slot: t.slot,
      no: t.no,
      batter: t.batter,
      start: t.start,
      pitchers: t.pitchers,
      ...(t.beforeRelief ? { beforeRelief: t.beforeRelief } : {}),
      pitches: actual.map(delivery),
      outcome
    })
  }
  // The shirt and batting order are weaker evidence than a name. Make
  // the pitches available under that player's review section only.
  // A manual entry for a different hitter always takes precedence.
  for (const t of game.gapTurns ?? []) {
    const actual = t.pitchIds.map((id) => pitches.get(id))
    if (!actual.every(Boolean)) continue
    const decisions = game.combined.filter((r) => !ongoing(r.code) && r.ms >= t.start && r.ms <= t.table)
    const direct = records.get(t.ms)
    if (decisions.length && (decisions.length !== 1 || !direct || attached.has(direct) || !same(t, direct)))
      continue
    if (rows.some((r) => r.pitches.some((p) => t.pitchIds.includes(p.pitchId)))) continue
    const pitchers = direct?.pitcher
      ? [[direct.pitcher, direct.pitcherNo && '#' + direct.pitcherNo].filter(Boolean).join(' ')]
      : []
    rows.push({
      side: t.side,
      inning: t.inning,
      slot: t.slot,
      no: t.no,
      batter: t.batter,
      start: t.start,
      pitchers,
      jerseyEvidence: { pitchId: t.numberId, known: t.known, earlier: t.earlier },
      pitches: actual.map(delivery),
      outcome: direct ? result(t, actual.at(-1), direct) : { basis: 'candidate', known: t.known, ms: t.ms }
    })
  }
  // Video-only files may have reviews without a readable batter caption.
  // A new name on a correction must not inherit somebody else's movements.
  for (const record of game.combined) {
    if (attached.has(record) || ongoing(record.code)) continue
    const p = observations.get(record)
    const identity = p?.linked ?? p?.identity
    const belongs =
      p &&
      !identity.ambiguous &&
      (!identity.batter || same({ ...identity, inning: p.prior.inning ?? record.inning }, record))
    const name = [record.pitcher, record.pitcherNo && '#' + record.pitcherNo].filter(Boolean).join(' ')
    const { side, inning, slot, batter, no, ms } = record
    const direct = records.get(ms) === record
    rows.push({
      side,
      inning,
      slot,
      batter,
      no,
      start: ms,
      pitchers: name ? [name] : [],
      pitches: belongs ? [delivery(p)] : [],
      outcome: result(null, p, direct ? record : null, direct ? null : record)
    })
  }
  return rows.sort((a, b) => a.start - b.start)
}

export function plateResult(r) {
  const name = outcomes[r.code]
  switch (r.basis) {
    case 'candidate':
      return '등번호·타순 후보 · 성적 제외'
    case 'review':
      return '직접 기록 · ' + name
    case 'recap':
      return '요약 잠정 · ' + name
    case 'caption':
      return '자막 잠정 · ' + name
    case 'estimate':
      return '영상 추정 · ' + r.label
    case 'summary':
      return '요약만 확인 · ' + name
    case 'conflict':
      return '판독 충돌'
    case 'hold':
      return '집계 보류'
    default:
      return '결과 미확인'
  }
}
