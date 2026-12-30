import { outcomes, ongoing, integer, text } from './scoring.mjs'

export const linkLabels = {
  match: '전후 상태 일치',
  partial: '투구 전만 일치',
  conflict: '상태 불일치',
  repeat: '중복 검토',
  ambiguous: '복수 후보',
  order: '순서 충돌',
  unknown: '단서 부족'
}
// Written by scripts/kbo_convert.py when the public rows allow several scorers.
const unknownScorer = '득점자 미확인'
const battedOuts = ['GO', 'FO', 'PO', 'LO']
// Public pitch data says only that a ball in play was an out, and files a
// force at another base under a fielder's choice.
const sameCall = (expected, call) =>
  expected.code === call ||
  (expected.code === 'OUT' && battedOuts.includes(call)) ||
  (expected.code === 'FC' && call === 'GO' && expected.after.outs > expected.before.outs)
const validNumber = (no) => typeof no === 'string' && /^\d{1,3}$/.test(no)
const equal = (a, b) => a[0] === b[0] && a[1] === b[1]
const occupancy = (state) => state.bases.reduce((n, b, i) => (b ? n | (1 << i) : n), 0)
const key = (inning, side, score) => [inning, side, ...score].join('/')
const sideOf = (e) => (e.half === '초' ? 'away' : 'home')

export function plateTargets(ref) {
  const numbers = new Map()
  for (const b of ref.batters ?? []) {
    const id = JSON.stringify([b.team, b.slot, b.name])
    numbers.set(id, !numbers.has(id) && validNumber(b.no) ? b.no : '')
  }
  const arms = new Map()
  for (const p of ref.pitchers ?? []) {
    const id = JSON.stringify([p.team, p.name])
    arms.set(id, !arms.has(id) && validNumber(p.no) ? p.no : '')
  }
  return ref.events.map((e) => ({
    seq: e.seq,
    pa: e.pa,
    inning: e.inning,
    half: e.half,
    team: e.team,
    batter: e.batter,
    no: numbers.get(JSON.stringify([e.team, e.slot, e.batter])) ?? '',
    slot: e.slot,
    pitcher: e.pitcher,
    pitcherNo: arms.get(JSON.stringify([e.half === '초' ? ref.game.home : ref.game.away, e.pitcher])) ?? '',
    completedPA: e.completedPA,
    code: typeof e.code === 'string' && Object.hasOwn(outcomes, e.code) ? e.code : '',
    outcome: e.outcome,
    scorers: e.scorers,
    rbi: e.rbi,
    before: e.before,
    after: e.after
  }))
}

function beforePlay(e, p) {
  return (
    (!p.slot || e.slot === p.slot) &&
    (!p.batter || e.batter === p.batter) &&
    (!p.batterNo || !e.no || e.no === p.batterNo) &&
    (!p.pitcher || e.pitcher === p.pitcher) &&
    (!p.pitcherNo || !e.pitcherNo || e.pitcherNo === p.pitcherNo) &&
    p.counts[2] === e.before.outs &&
    (p.bases == null || p.bases === occupancy(e.before))
  )
}

function comparePlay(p, e) {
  const { after, prior } = p
  if (p.conflicts.length || (after.call && e.code && !sameCall(e, after.call))) return 'conflict'
  if (after.score && !equal(e.after.score, after.score)) return 'conflict'
  if (after.counts && after.counts[2] !== e.after.outs) return 'conflict'
  if (after.bases != null && after.bases !== occupancy(e.after)) return 'conflict'
  if (!e.completedPA || !e.code || e.code === 'IBB' || !p.boundary || p.continued) return 'partial'
  const kinds = new Set(p.actions.map((a) => a.kind))
  const field = kinds.has('contact') || (kinds.has('swing') && kinds.has('inplay'))
  if (
    (e.code === 'BB' && (prior.counts[0] !== 3 || kinds.has('swing'))) ||
    (e.code === 'K' && (prior.counts[1] !== 2 || field))
  )
    return 'conflict'
  if (!field && !['K', 'BB', 'HBP'].includes(e.code) && !after.call) return 'partial'
  // A new batter alone cannot validate a plate result. Check a transition
  // independently observed in the broadcast and every change in score.
  const scored = !equal(e.before.score, e.after.score)
  if (scored && !after.score) return 'partial'
  const outs = after.counts && after.counts[2] !== prior.counts[2]
  const bases = prior.bases != null && after.bases != null && after.bases !== prior.bases
  if (!outs && !bases && !after.score && !after.call) return 'partial'
  return 'match'
}

// No greedy offset correction: missing pitches, pinch hitters and commercials
// must not shift the rest of a game. Require a unique, monotone correspondence.
export function alignPlates(groups, targets) {
  const buckets = new Map()
  for (const e of targets) {
    const k = key(e.inning, sideOf(e), e.before.score)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k).push(e)
  }
  const rows = groups.map((g) => {
    const p = g.last,
      b = p.prior,
      row = { ms: p.ms }
    if (!b.inning || !b.side || !b.counts || !b.score || !(b.batter || b.slot))
      return { ...row, result: 'unknown' }
    const candidates = (buckets.get(key(b.inning, b.side, b.score)) ?? [])
      .filter((e) => beforePlay(e, b))
      .map((e) => ({ expected: e.seq, result: comparePlay(p, e) }))
    const supported = candidates.filter((c) => c.result === 'match')
    const viable = supported.length ? supported : candidates.filter((c) => c.result === 'partial')
    return viable.length === 1
      ? { ...row, ...viable[0] }
      : { ...row, result: viable.length ? 'ambiguous' : 'conflict' }
  })
  const counts = new Map()
  for (const row of rows)
    if (row.result === 'match') counts.set(row.expected, (counts.get(row.expected) ?? 0) + 1)
  let max = -1
  for (const row of rows) {
    if (row.result !== 'match') continue
    if (counts.get(row.expected) > 1) row.result = 'repeat'
    else if (row.expected < max) row.result = 'order'
    else max = row.expected
  }
  let min = Infinity
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    if (row.result !== 'match' && row.result !== 'order') continue
    if (row.expected > min) row.result = 'order'
    min = Math.min(min, row.expected)
  }
  return rows
}

export function linkedDraft(e) {
  return {
    inning: e.inning,
    side: sideOf(e),
    batter: e.batter,
    no: validNumber(e.no) ? e.no : '',
    slot: e.slot,
    pitcher: e.pitcher,
    ...(validNumber(e.pitcherNo) ? { pitcherNo: e.pitcherNo } : {}),
    code: e.code,
    rbi: e.rbi,
    runners: e.scorers.filter((name) => name !== unknownScorer).join(', '),
    note: '참고 기록 #' + e.seq + ' · ' + e.outcome
  }
}

// The reference is a separate scorebook. Only this comparison code reads
// its totals. No reference label becomes a vision event or a credited PA.
export function referenceBox({ game, batters, pitchers }) {
  const clean = (list, arm, fields) => {
    if (!Array.isArray(list) || !list.length || list.length > 500) return
    const rows = []
    for (const p of list) {
      if (
        !p ||
        ![game.away, game.home].includes(p.team) ||
        !text(p.name, 32) ||
        !validNumber(p.no) ||
        (!arm && !integer(p.slot, 1, 9)) ||
        !fields.every((k) => integer(p[k], 0, 5000))
      )
        return
      const row = { team: p.team, name: p.name, no: p.no }
      if (!arm) row.slot = p.slot
      for (const key of fields) row[key] = p[key]
      if (arm && ['승', '패', '세'].includes(p.result)) row.result = p.result
      if (p.bookName != null && text(p.bookName, 32)) row.bookName = p.bookName
      if (validNumber(p.bookNo)) row.bookNo = p.bookNo
      rows.push(row)
    }
    return rows
  }
  const bats = clean(batters, false, ['ab', 'hits', 'runs', 'rbi', 'bbh', 'so', 'hr'])
  const arms = clean(pitchers, true, ['outs', 'pitches', 'bf', 'hits', 'runs', 'er', 'bbh', 'so'])
  if (!bats || !arms) return
  for (const [i, team] of [game.away, game.home].entries()) {
    const lineup = bats.filter((b) => b.team === team)
    if (
      !lineup.length ||
      !arms.some((p) => p.team === team) ||
      lineup.some((b) => b.hits > b.ab || b.hr > b.hits) ||
      lineup.reduce((n, b) => n + b.runs, 0) !== game.score[i]
    )
      return
  }
  if (arms.some((p) => p.er > p.runs)) return
  return { batters: bats, pitchers: arms }
}

export const decisionLabels = {
  same: '결과 일치',
  family: '세부 분류 차이',
  pending: '판정 보류',
  different: '결과 차이',
  identity: '선수 정보 차이',
  missing: '직접·잠정 기록 없음',
  ambiguous: '후보 중복',
  unsupported: '기준 판정 없음'
}
export const estimateLabels = {
  same: '추정 일치',
  pending: '세부 판정 보류',
  partial: '상태 변화만 확인',
  different: '추정 차이',
  identity: '선수 차이',
  unsupported: '비교할 판정 없음'
}
const keyFor = (side, inning, slot, batter, complete) =>
  JSON.stringify([side, inning, slot, batter, complete])
function byTurn(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const id = key(row)
    if (!map.has(id)) map.set(id, [])
    map.get(id).push(row)
  }
  return map
}

function compareDecision(expected, actual) {
  if (!expected.code) return 'unsupported'
  if (
    (expected.no && actual.no && expected.no !== actual.no) ||
    (expected.pitcher && actual.pitcher && expected.pitcher !== actual.pitcher) ||
    (expected.pitcherNo && actual.pitcherNo && expected.pitcherNo !== actual.pitcherNo)
  )
    return 'identity'
  if (actual.code === expected.code) return 'same'
  if (sameCall(expected, actual.code)) return 'family'
  if (['PO', 'FO'].includes(actual.code) && ['PO', 'FO'].includes(expected.code)) return 'family'
  if (
    (actual.code === 'REACH' && ['E', '1B'].includes(expected.code)) ||
    (actual.code === 'OUT' && ['GO', 'FO', 'PO', 'LO'].includes(expected.code)) ||
    (actual.code === 'ADV' && ['WP', 'SB'].includes(expected.code))
  )
    return 'pending'
  return 'different'
}

// Compare credited results by half, batting position and name, independently
// of the score-state test above. Tied keys never shift the remaining lineup.
export function compareBook(comparison, game) {
  const targets = comparison?.plateTargets
  if (!targets?.length) return
  const targetKey = (t) => keyFor(sideOf(t), t.inning, t.slot, t.batter, t.completedPA)
  const byKey = byTurn(targets, targetKey)
  const observations = byTurn(game.combined, (p) =>
    keyFor(p.side, p.inning, p.slot, p.batter, !ongoing(p.code))
  )
  const turns = byTurn(game.turns, (t) => keyFor(t.side, t.inning, t.slot, t.batter, true))
  // Only compare advisory rows to a single missing plate appearance.
  // The reference never disambiguates two names or completes an estimate.
  const advisory = byTurn(game.estimates ?? [], (t) => keyFor(t.side, t.inning, t.slot, t.batter, true))
  const hints = {}
  const tentative = new Set(game.auto)
  const paired = new Set()
  const rows = targets.map((t) => {
    const key = targetKey(t)
    const found = observations.get(key) ?? []
    const captions = turns.get(key)
    const multiple = byKey.get(key).length !== 1 || found.length > 1
    const play = multiple ? undefined : found[0]
    if (play) paired.add(play)
    const row = {
      seq: t.seq,
      pa: t.pa,
      complete: t.completedPA,
      result: multiple ? 'ambiguous' : play ? compareDecision(t, play) : 'missing'
    }
    if (play) {
      row.code = play.code
      row.ms = play.ms
      row.source = tentative.has(play) ? 'caption' : 'review'
      if (play.rbi != null && t.rbi != null && play.rbi !== t.rbi) row.rbi = play.rbi
    } else if (!multiple && captions?.length === 1) {
      row.turnStart = captions[0].start
      const candidates = advisory.get(key)
      if (candidates?.length === 1) {
        const h = candidates[0]
        const result = compareDecision(t, h)
        const verdict = h.code == null && result === 'different' ? 'partial' : result
        row.estimate = { ms: h.ms, known: h.known, label: h.label, result: verdict }
        hints[verdict] = (hints[verdict] ?? 0) + 1
      }
    }
    return row
  })
  const complete = rows.filter((r) => r.complete)
  const totals = {}
  for (const row of complete) totals[row.result] = (totals[row.result] ?? 0) + 1
  const extra = game.combined.filter((p) => !paired.has(p)).map((p) => p.ms)
  return {
    expected: complete.length,
    compared: complete.filter((r) => r.source).length,
    reviewed: complete.filter((r) => r.source === 'review').length,
    other: rows.length - complete.length,
    totals,
    ...(Object.keys(hints).length ? { hints } : {}),
    extra,
    rows
  }
}
