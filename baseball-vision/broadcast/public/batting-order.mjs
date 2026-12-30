import { latest, range } from './time-index.mjs'

// A discontinuity in a nine-slot batting order is an audit signal. The
// order can wrap more than once. It cannot identify any unobserved player,
// play, pitch or scorer. The comparison scorebook is deliberately absent.
export function orderGaps(d, idx, turns, candidates) {
  const rows = [...turns, ...candidates].sort((a, b) => a.start - b.start)
  const last = new Map(),
    result = []
  for (const current of rows) {
    const prev = last.get(current.side)
    last.set(current.side, current)
    if (
      !prev ||
      !current.slot ||
      !prev.slot ||
      !current.first ||
      current.inning < prev.inning ||
      current.inning > prev.inning + 1 ||
      !prev.pitchIds.length ||
      prev.slot === current.slot ||
      current.start <= (prev.known ?? prev.start)
    )
      continue
    const skip = (current.slot - prev.slot + 8) % 9
    if (!skip) continue
    const lower = Math.max(prev.known ?? 0, prev.end ?? prev.ms ?? prev.start)
    const until = current.start
    const breaks = range(idx.stops, 'start', lower - 1, until)
    const pause = breaks
      .filter(
        (x) =>
          ['frozen', 'gap', 'manual', 'black', 'channelBreak', 'advert'].includes(x.kind) && x.end <= until
      )
      .sort((a, b) => b.end - b.start - (a.end - a.start))[0]
    if (!pause || pause.end - pause.start < 30000) continue
    const from = latest(d.events, 'confirmed', pause.start - 1)
    const after = latest(d.events, 'confirmed', until)
    if (
      !from ||
      !after ||
      after.type !== 'resync' ||
      after.confirmed < pause.end ||
      after.inning !== current.inning ||
      !current.first.score?.every((v, j) => v === [after.away, after.home][j]) ||
      after.away < from.away ||
      after.home < from.home
    )
      continue
    if (
      range(d.graphics, 'confirmed', lower, until).some(
        (g) =>
          g.field === 'batter' &&
          idx.at(g.confirmed)?.side === current.side &&
          g.value !== prev.batter &&
          g.value !== current.batter
      )
    )
      continue
    const first = prev.pitchIds.at(-1)
    result.push({
      side: current.side,
      inning: current.inning,
      known: current.start,
      at: pause.start,
      end: pause.end,
      kind: pause.kind,
      before: {
        slot: prev.slot,
        batter: prev.batter,
        inning: prev.inning,
        at: prev.start,
        ...(first ? { pitchId: first } : {}),
        ...(prev.numberId ? { jersey: true } : {}),
        ...(prev.known ? { known: prev.known } : {})
      },
      after: { slot: current.slot, batter: current.batter },
      slots: Array.from({ length: skip }, (_, j) => 1 + ((prev.slot + j) % 9)),
      scores: [
        [from.away, from.home],
        [after.away, after.home]
      ],
      readAt: after.confirmed
    })
  }
  return result
}
export function orderGapText(g) {
  const reason = {
    frozen: '화면 정지',
    gap: '입력 공백',
    manual: '수집 일시정지',
    black: '검은 화면',
    channelBreak: '중계 중단',
    advert: '광고'
  }[g.kind]
  return (
    g.inning +
    (g.side === 'away' ? '회초' : '회말') +
    ' 복귀 · ' +
    g.before.slot +
    '번 ' +
    g.before.batter +
    (g.before.jersey ? ' (등번호 후보)' : '') +
    ' → ' +
    g.after.slot +
    '번 ' +
    g.after.batter +
    ' · ' +
    g.slots.join('·') +
    '번 타순 미관측 · ' +
    reason +
    ' ' +
    Math.round((g.end - g.at) / 1000) +
    '초 · 점수 ' +
    g.scores.map((s) => s.join('–')).join(' → ')
  )
}
