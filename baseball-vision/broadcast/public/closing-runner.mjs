import { validFieldNumber, fieldReading } from './field-number.mjs'
import { considered } from './observations.mjs'
import { range } from './time-index.mjs'

// The lamp goes dark before the scoring play and the compact board never
// increments. Keep this chain separate from the verdict in closing.mjs.
// Replays can corroborate a visible number, never a continuous base path.
export function closingRunner(d, idx, turns, pitches, final) {
  const close = final?.walkOff
  if (!close || turns.length < 2) return
  const { play, known } = close,
    prior = turns.at(-2),
    last = turns.at(-1)
  const proof = prior.estimate,
    state = proof?.playState
  const first = last.first,
    after = idx.at(play.at)
  if (
    play.bases !== 4 ||
    !play.pitcher ||
    play.batter !== last.batter ||
    last.slot !== (prior.slot % 9) + 1 ||
    last.batter === prior.batter ||
    !prior.no ||
    prior.side !== 'home' ||
    last.side !== 'home' ||
    prior.inning !== 9 ||
    last.inning !== 9 ||
    prior.replaced ||
    last.replaced ||
    prior.recap?.conflict ||
    last.recap?.conflict ||
    !state ||
    state.view !== 'field' ||
    state.from !== 0 ||
    state.to !== 4 ||
    state.outs !== 0 ||
    state.runs !== 0 ||
    state.at > play.ballMs ||
    proof.known > play.ballMs ||
    !prior.last ||
    prior.last.bases !== 4 ||
    !first ||
    !after ||
    !Number.isInteger(first.pitchTally) ||
    first.pitchTally !== prior.last.pitchTally ||
    after.pitchTally !== first.pitchTally + 1 ||
    last.start >= play.ballMs ||
    play.ballMs - last.start > 85000
  )
    return
  const unchanged = (b) =>
    b.batter === last.batter &&
    b.pitcher === play.pitcher &&
    b.side === 'home' &&
    b.inning === 9 &&
    b.counts?.[0] === 0 &&
    b.counts[1] === 0 &&
    b.bases === 4 &&
    b.score?.[0] === final.score[0] &&
    b.score[1] + 1 === final.score[1]
  if (
    !unchanged(first) ||
    !unchanged(after) ||
    after.counts[2] !== first.counts[2] ||
    prior.last.pitcher !== play.pitcher ||
    prior.last.counts?.[2] !== first.counts[2]
  )
    return
  const p = pitches.get(proof.pitchId)
  if (
    !p ||
    p.conflicts.length ||
    p.continued ||
    p.actions[0].hold ||
    p.actions[0].view !== 'plate' ||
    p.actions[0].ball.length < 3 ||
    !p.actions.some((e) => e.kind === 'inplay' || e.kind === 'contact') ||
    p.ms >= last.start ||
    play.ballMs - p.ms > 135000 ||
    idx.stops.some((s) => s.end > p.ms && s.start <= play.ballMs) ||
    d.analysis.plays?.some((row) => row.ms >= p.ms - 200) ||
    d.analysis.vision.losses?.some((s) => s.ms >= p.ms && s.start <= play.ballMs)
  )
    return
  const roster = (d.analysis.lineup ?? []).filter((person) => person.no === prior.no)
  if (
    roster.length !== 1 ||
    roster[0].side !== 'home' ||
    roster[0].slot !== prior.slot ||
    roster[0].name !== prior.batter
  )
    return
  for (const g of range(d.graphics ?? [], 'confirmed', last.start - 1, play.at + 1)) {
    if (g.field === 'pitchTally' && [first.pitchTally, after.pitchTally].includes(g.value)) continue
    if (['bases', 'batter', 'pitcher', 'side', 'pitchTally'].includes(g.field) && g.value !== first[g.field])
      return
  }
  const events = range(d.analysis.vision.events, 'ms', p.ms, play.ballMs)
  if (
    events.some((e) => e.kind === 'pitch' && e.id !== play.pitch) ||
    events.some((e) => e.kind === 'finish' && play.ballMs - e.ms > 3000)
  )
    return
  const reads = events.filter(
    (e) =>
      e.kind === 'run' &&
      e.ms >= last.start &&
      e.confirmed < play.ballMs &&
      e.fieldNumber &&
      considered(e) &&
      !idx.blocked(e) &&
      e.uniform?.role !== 'defense' &&
      validFieldNumber(e)
  )
  if (!reads.length || reads.some((e) => e.fieldNumber.no !== prior.no)) return
  const jersey = fieldReading(reads.at(-1))
  return {
    side: 'home',
    slot: last.slot,
    batter: last.batter,
    no: last.no,
    turnStart: last.start,
    inning: 9,
    ms: play.start,
    at: known,
    known,
    from: first.score,
    score: final.score,
    source: 'walkOff',
    code: null,
    interrupted: true,
    ...(play.pitch != null ? { pitchId: play.pitch } : {}),
    ballId: play.ball,
    jersey,
    scored: [
      {
        side: 'home',
        slot: prior.slot,
        batter: prior.batter,
        no: prior.no,
        origin: p.ms,
        pitchId: p.id,
        known,
        cut: true,
        bases: [
          { to: 3, at: state.at },
          { to: 4, at: known }
        ]
      }
    ]
  }
}
