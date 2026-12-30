import { outcomes, ongoing } from './scoring.mjs'
import { opposite, teams } from './lineup.mjs'
import { firstReview } from './field-plays.mjs'

const hit = (code) => ['1B', '2B', '3B', 'HR'].includes(code)
const key = (slot, name, no) => JSON.stringify([slot, name, no ?? ''])
const half = ({ inning, side }) => 2 * inning + Number(side === 'home')

// A cursor into the evidence is not a scoring play. In particular neither
// the following batter's pitch nor the scoring runner belongs in this row.
export function turnReviews(d, game, box) {
  const byStart = new Map()
  for (const r of game.departures ?? [])
    byStart.set(r.turnStart, {
      type: 'departure',
      known: r.known,
      at: r.jersey.ms,
      actionId: r.jersey.actionId,
      label: '등번호 대조',
      detail: '#' + r.no + ' 이동 후보와 다음 타자 유니폼 대조 · 직전 투구 미관측'
    })
  for (const r of game.freeBases ?? [])
    byStart.set(r.turnStart, {
      type: 'freeBase',
      known: r.known,
      at: r.ms,
      actionId: r.runId,
      label: '1루 점유 변화',
      detail: '선수 이동과 1루 점유 추가 · 투구 미관측 · 이동 선수와 출루 사유 확인'
    })
  for (const r of game.runPaths)
    if (r.source === 'walkOff' && r.ballId)
      byStart.set(r.turnStart, {
        type: 'walkOff',
        known: r.known,
        at: r.ms,
        actionId: r.ballId,
        label: '끝내기 장면',
        detail: '야수 화면의 공과 선수 이동 · 종료 이닝표 대조 · 안타와 타점 미확인'
      })
  const groups = new Map(game.groups.map((g) => [g.last.id, g]))
  const reviews = []
  for (const [i, row] of box.rows.entries()) {
    const t = game.turns[i]
    if (
      row.basis !== 'unknown' ||
      !t.slot ||
      !t.batter ||
      t.replaced ||
      t.recap?.conflict ||
      t.seasonMismatch
    )
      continue
    const { side, inning, slot, batter, no, start } = row
    const id = { side, inning, slot, batter, no, start }
    const other = byStart.get(start)
    if (other) {
      reviews.push({ ...id, ...other })
      continue
    }
    const later = t.links?.findLast((a) => a.ms > (t.lastPitchMs ?? -1))
    const group = groups.get(later?.pitchId ?? t.pitchIds.at(-1))
    if (!group || group.held) continue
    const p = group.last,
      who = p.linked ?? p.identity,
      e = p.actions[0]
    if (
      e.hold ||
      p.conflicts.length ||
      p.continued ||
      who.ambiguous ||
      who.batter !== batter ||
      who.side !== side ||
      (who.slot && who.slot !== slot) ||
      (no && who.no && no !== who.no) ||
      e.ball.length < 3 ||
      !e.player.length
    )
      continue
    const swing = p.actions.find((a) => a.kind === 'swing' && !a.hold && a.player.length)
    const first = firstReview(d, t, p, game.field, swing)
    if (first) {
      reviews.push({ ...id, ...first })
      continue
    }
    reviews.push({
      ...id,
      type: 'pitch',
      at: p.ms,
      actionId: p.id,
      ...(swing ? { swingId: swing.id } : {}),
      known: Math.max(t.start, p.known, e.confirmed, p.linked?.known ?? 0, swing?.confirmed ?? 0),
      label: swing ? '투구와 스윙' : '투구 장면',
      detail: '투구 궤적 ' + e.ball.length + '점' + (swing ? ' · 스윙 포착' : '') + ' · 타석 결과 확인 필요'
    })
  }
  return reviews
}

// This is an independent reading of the broadcast. A recap may identify an
// outcome even when no delivery is visible. Do not invent a pitcher in that case.
function read(t, last) {
  const id = { side: t.side, inning: t.inning, slot: t.slot, batter: t.batter, no: t.no, start: t.start }
  const missing = { ...id, basis: 'unknown', label: '미확인' }
  if (t.recap?.conflict || !t.slot || !t.batter) return missing
  const later = t.links?.findLast((a) => a.ms > (t.lastPitchMs ?? -1))
  const g = last.get(later?.pitchId ?? t.pitchIds.at(-1))
  const p = g?.last
  const who = p?.linked ?? p?.identity
  const matched =
    p &&
    !g.held &&
    !p.actions[0].hold &&
    !p.conflicts.length &&
    !p.continued &&
    who.batter === t.batter &&
    who.side === t.side &&
    !who.ambiguous &&
    (!who.no || !t.no || who.no === t.no) &&
    (!who.slot || who.slot === t.slot)
  const a = g?.automatic
  if (a && t.recap && a.code !== t.recap.code) return missing
  const caption =
    matched &&
    a &&
    a.batter === t.batter &&
    !ongoing(a.code) &&
    a.side === t.side &&
    a.inning === t.inning &&
    a.slot === t.slot
  const estimate = matched && t.estimate?.pitchId === p.id && t.estimate
  const basis = caption ? 'caption' : t.recap ? 'recap' : estimate ? 'motion' : 'unknown'
  if (basis === 'unknown') return missing
  const code = caption ? a.code : (t.recap?.code ?? estimate.code)
  const known = caption
    ? Math.max(g.recap?.known ?? p.known, p.linked?.known ?? 0)
    : (t.recap?.known ?? estimate.known)
  const label = basis === 'motion' ? estimate.label : outcomes[code]
  const r = { ...id, basis, known, code, label }
  if (basis !== 'recap') {
    r.ms = p.ms
    r.pitchId = p.id
    if (who.pitcher && !who.pitcherAmbiguous && !who.pitcherFromNumber) {
      r.pitcher = who.pitcher
      r.pitcherNo = who.pitcherNo
    }
  }
  if (basis === 'motion') {
    r.state = estimate.playState
    r.reason = estimate.reason
  }
  return r
}

// Does the number of still-unexplained hits exactly fit the observed
// no-out reaches in a complete, error-free half? This is a hypothesis for
// review. A runner could still have been put out advancing on somebody
// else's hit. Never derive the value of a hit from the last occupied base.
function matchHits(rows, intervals) {
  const byHalf = new Map()
  for (const r of rows) {
    const h = half(r)
    if (!byHalf.has(h)) byHalf.set(h, [])
    byHalf.get(h).push(r)
  }
  const checks = []
  for (const interval of intervals) {
    if (interval.errors !== 0 || !interval.remaining) continue
    const group = byHalf.get(half(interval)) ?? []
    if (
      group.length < 3 ||
      group.some((r, i) => r.basis === 'unknown' || !r.slot || (i && r.slot !== 1 + (group[i - 1].slot % 9)))
    )
      continue
    let hits = 0,
      outs = 0,
      complete = true
    const candidates = []
    for (const r of group) {
      const code = r.code
      const q = r.state
      if (outs >= 3) {
        complete = false
        break
      }
      if (hit(code)) hits++
      if (q) {
        outs += q.outs
        if (
          q.view === 'field' &&
          q.outs === 0 &&
          q.to &&
          q.from != null &&
          !q.end &&
          (code === 'REACH' || (!code && q.from === 0 && (q.to === 2 || q.to === 4)))
        )
          candidates.push(r)
        else if (!code && q.outs === 0) complete = false
      } else if (['K', 'GO', 'FO', 'LO', 'PO', 'SH', 'SF', 'OUT'].includes(code)) outs++
      else if (code === 'DP') outs += 2
      else if (!hit(code) && !['BB', 'IBB', 'HBP'].includes(code)) complete = false
    }
    if (!complete || outs !== 3 || !candidates.length || hits + candidates.length !== interval.hits) continue
    const known = Math.max(interval.known, ...group.map((r) => r.known))
    for (const r of candidates) {
      const check = {
        side: r.side,
        inning: r.inning,
        slot: r.slot,
        batter: r.batter,
        no: r.no,
        pitchId: r.pitchId,
        ms: r.ms,
        known,
        at: interval.at,
        hits: interval.hits,
        explained: hits,
        reaches: candidates.length,
        base: r.state.to & 1 ? 1 : r.state.to & 2 ? 2 : 3
      }
      checks.push(check)
      r.hitCheck = check
    }
  }
  return checks
}

export function hitCandidateText(r) {
  return (
    r.batter +
    ' · ' +
    r.base +
    '루 출루 · 안타 후보 · 교대 표 ' +
    r.hits +
    '안타 중 ' +
    r.explained +
    '개 설명, 나머지 ' +
    r.reaches +
    '개와 아웃 없는 출루 수 일치 · 실책 0'
  )
}

// Keep the observed scoring runner separate from the hitter who may
// have driven him in. A run during a PA has no such implication.
function drivingPlays(rows, paths) {
  const byPitch = new Map(rows.filter((r) => r.pitchId != null).map((r) => [r.pitchId, r]))
  const result = []
  for (const path of paths) {
    const r = byPitch.get(path.pitchId)
    if (
      !r ||
      r.rbiCheck ||
      path.mid ||
      path.outsAdded !== 0 ||
      path.source === 'walkOff' ||
      !r.code ||
      path.code !== r.code ||
      path.batter !== r.batter ||
      path.inning !== r.inning ||
      path.slot !== r.slot ||
      path.side !== r.side ||
      path.no !== r.no ||
      path.scored.some((s) => !s || s.side !== r.side)
    )
      continue
    const i = Number(r.side === 'home')
    const runs = path.score[i] - path.from[i]
    if (runs < 1 || runs > 4 || runs !== path.scored.length || path.from[1 - i] !== path.score[1 - i])
      continue
    let basis
    if (r.code === 'HR' && path.basesAfter === 0 && path.scored.at(-1).pitchId === r.pitchId) basis = '홈런'
    else if (['BB', 'HBP'].includes(r.code) && path.basesBefore === 7 && path.basesAfter === 7 && runs === 1)
      basis = '밀어내기'
    else if (['1B', '2B', '3B'].includes(r.code) && r.basis === 'caption') basis = '안타 자막'
    else if (r.code === 'REACH' && r.hitCheck && r.state?.runs === runs) basis = '교대 표 안타 후보'
    if (!basis) continue
    const check = {
      side: r.side,
      inning: r.inning,
      slot: r.slot,
      batter: r.batter,
      no: r.no,
      pitchId: r.pitchId,
      ms: r.ms,
      known: Math.max(r.known, path.known, r.hitCheck?.known ?? 0),
      at: path.at,
      runs,
      basis,
      scorers: path.scored.map((s) => s.batter)
    }
    result.push(check)
    r.rbiCheck = check
  }
  return result
}

export function rbiCandidateText(r) {
  return (
    r.batter +
    ' · ' +
    r.runs +
    '타점 후보 · ' +
    r.basis +
    ' · 득점 후보 ' +
    r.scorers.join(', ') +
    ' · 공식 기록 확인 필요'
  )
}

function summary(rows, side, runPaths, pitching = false) {
  const players = new Map()
  for (const [i, r] of rows.entries()) {
    if ((pitching ? opposite(r.side) : r.side) !== side) continue
    const name = pitching ? r.pitcher : r.batter,
      no = pitching ? r.pitcherNo : r.no,
      slot = pitching ? null : r.slot
    if (!name) continue
    const k = key(slot, name, no)
    const s = players.get(k) ?? {
      name,
      no,
      slot,
      turns: [],
      captions: 0,
      estimates: 0,
      unknown: 0,
      hits: 0,
      hitCandidates: 0,
      hr: 0,
      walks: 0,
      so: 0,
      pending: 0
    }
    players.set(k, s)
    s.turns.push(i)
    if (r.basis === 'motion') s.estimates++
    else if (r.basis === 'unknown') s.unknown++
    else s.captions++
    if (hit(r.code)) s.hits++
    else if (r.hitCheck) s.hitCandidates++
    else if (!r.code || r.code === 'REACH') s.pending++
    if (!pitching && r.rbiCheck) s.rbiCandidates = (s.rbiCandidates ?? 0) + r.rbiCheck.runs
    if (r.code === 'HR') s.hr++
    if (r.code === 'BB' || r.code === 'IBB') s.walks++
    if (r.code === 'K') s.so++
  }
  if (!pitching) {
    for (const path of runPaths)
      for (const runner of path.scored) {
        if (runner?.side !== side) continue
        const p = players.get(key(runner.slot, runner.batter, runner.no))
        if (p)
          (p.scoring ??= []).push({
            inning: path.inning,
            at: path.at,
            known: path.known,
            pitchId: path.pitchId
          })
      }
  }
  const values = [...players.values()]
  return pitching ? values : values.sort((a, b) => (a.slot ?? 10) - (b.slot ?? 10))
}

export function projectBox(game) {
  const last = new Map(game.groups.map((g) => [g.last.id, g]))
  const rows = game.turns.map((t) => read(t, last))
  const checks = matchHits(rows, game.battingEvidence.intervals)
  const drives = drivingPlays(rows, game.runPaths)
  const result = { rows, checks, drives }
  for (const side of teams)
    result[side] = {
      batters: summary(rows, side, game.runPaths),
      pitchers: summary(rows, side, game.runPaths, true)
    }
  return result
}
