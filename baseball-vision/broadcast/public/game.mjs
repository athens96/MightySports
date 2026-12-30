import { attachBanners } from './call-banner.mjs'
import { upper, range, indexReport } from './time-index.mjs'
export { indexReport } from './time-index.mjs'
import { considered, pitchSequences, sequenceTitle } from './observations.mjs'
import { identify, occupied, teams, opposite, recapCodes, parseTotals } from './lineup.mjs'
import { manualPlay, outcomes, playerStats, ongoing, teamTotals, scoringPlays } from './scoring.mjs'
import { states } from './record.mjs'
import { alignPlates, compareBook } from './links.mjs'
import { fieldPlays } from './field-plays.mjs'
import { fieldReading } from './field-number.mjs'
import { checkJersey, jerseyLabel } from './jersey-check.mjs'
import { battingNumbers, gapDescription, crossedStrikeouts } from './batter-jersey.mjs'
import { pitchQuality } from './pitch-checks.mjs'
import { suggestOutcomes } from './outcome-hints.mjs'
import { observeAdvances, trackedOut } from './advances.mjs'
import { traceScoring } from './run-trace.mjs'
import { observePitchCounts, countDescription, reversalDescription } from './pitch-counts.mjs'
import { plateLog } from './plate-log.mjs'
import { additionalNames } from './name-evidence.mjs'
import { projectBox, turnReviews } from './video-box.mjs'
import { walkOffEvidence } from './closing.mjs'
import { attachSeason, compareSeasons } from './season-card.mjs'
import { pitchSpeeds } from './pitch-speeds.mjs'
import { attachZoneMarks, attachPlateWindows } from './zone-marks.mjs'
import { zoneCalls } from './zone-call.mjs'
import { pitchTallies, tallyText, compareCountSteps } from './pitch-tally.mjs'
import { finishChecks } from './finish-checks.mjs'
import { departureChecks } from './departure-checks.mjs'
import { orderGaps } from './batting-order.mjs'
import { freeBaseChecks } from './free-base.mjs'

export const isAppearance = (p) => !ongoing(p.code)
export const playerFilter = (side, player, pitcher) =>
  pitcher
    ? JSON.stringify(['pitcher', side, player.name, player.no ?? ''])
    : JSON.stringify(['batter', side, player.name, player.no])
const nextSlot = (n) => (n % 9) + 1
const same = (a, b) => a?.every((v, i) => v === b?.[i]) ?? false
const maxFollowMs = 12000
const maxBetweenPitches = 55000
const playFields = new Set(['batter', 'batterNo', 'bases', 'side', 'slot', 'call'])

export function boardSnapshot(d, ms) {
  return indexReport(d).at(ms)
}

function lampText(counts) {
  return counts ? counts[0] + '볼 ' + counts[1] + '스트라이크 ' + counts[2] + '아웃' : '카운트 미확인'
}
export function situationText(s) {
  return [s.score?.join('–'), lampText(s.counts), s.bases != null && occupied(s.bases)]
    .filter(Boolean)
    .join(' · ')
}

function countChange(before, after) {
  if (!before || !after || same(before, after)) return ''
  const [b, s, o] = after.map((n, i) => n - before[i])
  if (!o && b === 1 && !s) return 'ball'
  if (!o && !b && s === 1) return 'strike'
  if (o > 0 && o <= 2 && !after[0] && !after[1]) return 'out'
  if (!o && (b < 0 || s < 0) && !after[0] && !after[1]) return 'reset'
  if (o === 1 && !b && !s) return 'runnerOut'
  return 'unclear'
}
const changes = {
  ball: '볼 증가',
  strike: '스트라이크 증가',
  out: '아웃 증가',
  runnerOut: '주자 아웃 가능',
  reset: '카운트 초기화',
  unclear: '카운트 변동 검토'
}
function actionAt(e) {
  return { ms: e.confirmed, at: e.ms, text: sequenceTitle([e]), actionId: e.id }
}

// Do not carry a score, a batter or a new label through an unreadable board.
// The motion sequence may still be useful when a graphic goes away.
function inspectPitch(d, idx, seq, next, field) {
  const pitch = seq[0],
    ms = pitch.ms
  const prior = idx.at(ms)
  const interruption = idx.breaks[upper(idx.breaks, 'start', ms)]
  const stop = idx.stops[upper(idx.stops, 'start', ms)]
  const until = Math.min(ms + maxFollowMs + 1, next?.ms ?? Infinity)
  const motionLimit = Math.min(until, stop?.start ?? Infinity)
  const limit = prior.score ? Math.min(until, interruption?.start ?? Infinity) : ms
  const movement = seq.filter(
    (e) => e === pitch || (e.ms < motionLimit && e.endMs < motionLimit && !idx.blocked(e))
  )
  const facts = movement.map(actionAt)
  // A throw from home has separate evidence. Never let it change a count,
  // batter identity or swing decision on the incoming pitch.
  const returnFlight = movement.find((e) => e.kind === 'return')
  const baseCall = movement.find(
    (e) => e.kind === 'baseSignal' && movement.some((a) => a.id === e.approachId)
  )
  const actions = movement.filter((e) => e.kind !== 'return' && e.kind !== 'baseSignal')
  const flags = new Set(actions.map((a) => a.kind))
  const ballInPlay = flags.has('contact') || (flags.has('swing') && flags.has('inplay'))
  const after = {}
  const conflicts = []
  const scores = range(d.events, 'confirmed', ms, limit)
  for (const e of scores) {
    if (e.at < ms || e.type !== 'score' || e.inning !== prior.inning || after.score) {
      conflicts.push('점수나 이닝 변화의 연결을 확인하세요.')
      break
    }
    after.score = [e.away, e.home]
    facts.push({ ms: e.confirmed, at: e.at, text: '점수 ' + after.score.join('–') })
  }
  const identity = identify(d.analysis?.lineup ?? [], prior)
  const lamps = range(d.counts, 'confirmed', ms, limit)
  let change = ''
  for (const c of lamps) {
    if (c.at < ms || d.events[c.event]?.inning !== prior.inning || same(c.values, prior.counts)) continue
    const delivery = trackedOut(
      d,
      idx,
      { id: pitch.id, ms, prior, actions, identity, known: pitch.confirmed },
      limit,
      field,
      c.values
    )
    if (delivery && (!after.counts || same(after.counts, delivery))) {
      after.counts = c.values
      change = countChange(prior.counts, delivery)
      facts.push({
        ms: c.confirmed,
        at: c.at,
        text: changes[change] + ' · 아웃 증가 · ' + lampText(c.values)
      })
      continue
    }
    if (after.counts && !same(after.counts, c.values)) {
      // Some graphics increment the outs first and reset B-S a few seconds
      // later. Require a new named hitter on that reset and unchanged outs.
      const board = idx.at(c.confirmed)
      if (
        change === 'runnerOut' &&
        after.counts[2] === c.values[2] &&
        countChange(prior.counts, c.values) === 'out' &&
        board.batter &&
        prior.batter &&
        board.batter !== prior.batter &&
        board.side === prior.side &&
        board.inning === prior.inning &&
        (!prior.slot || !board.slot || board.slot === nextSlot(prior.slot))
      ) {
        change = 'out'
        after.counts = c.values
        facts.push({ ms: c.confirmed, at: c.at, text: '다음 타자 · ' + lampText(c.values) })
        continue
      }
      conflicts.push('다음 투구 전에 카운트가 여러 번 바뀌었습니다.')
      break
    }
    if (after.counts) continue
    after.counts = c.values
    change = countChange(prior.counts, c.values)
    facts.push({
      ms: c.confirmed,
      at: c.at,
      text: [changes[change], lampText(c.values)].filter(Boolean).join(' · ')
    })
  }
  for (const g of range(d.graphics ?? [], 'confirmed', ms, limit)) {
    const k = g.field
    // Pitch speed, pitch type and cumulative count have separate clocks.
    // They cannot stand in for a new batter or delay a plate decision.
    if (g.at <= ms || prior[k] === g.value || !playFields.has(k)) continue
    if (after[k] != null) {
      if (after[k] !== g.value) conflicts.push('서로 다른 자막을 확인하세요.')
      continue
    }
    after[k] = g.value
    const text =
      k === 'bases'
        ? occupied(g.value)
        : k === 'call'
          ? '결과 자막 · ' + outcomes[g.value]
          : k === 'side'
            ? '공수 전환'
            : k === 'slot'
              ? '타순 ' + g.value + '번'
              : k === 'batterNo'
                ? '타자 등번호 #' + g.value
                : '타자 ' + g.value
    facts.push({ ms: g.confirmed, at: g.at, text })
  }
  const outDiff = after.counts && prior.counts ? after.counts[2] - prior.counts[2] : null
  const delta = after.score?.map((v, i) => v - prior.score[i])
  const runs = delta ? delta[0] + delta[1] : null
  const side = prior.side
  const advanced = prior.slot && after.slot === nextSlot(prior.slot)
  const newBatter = Boolean(
    (prior.batter && after.batter && prior.batter !== after.batter) ||
    (prior.batterNo && after.batterNo && prior.batterNo !== after.batterNo)
  )
  const ballOrStrike = change === 'ball' || change === 'strike'
  const reset = change === 'reset' || change === 'out'
  const code = after.call
  if (after.side && prior.side) conflicts.push('공수 전환 시점입니다.')
  if (after.slot && prior.slot && !advanced) conflicts.push('타순이 한 자리 이상 건너뜁니다.')
  if (delta && (delta.some((n) => n < 0) || runs > 4 || (side && delta[side === 'away' ? 1 : 0] > 0)))
    conflicts.push('공격 팀과 점수 변화를 확인하세요.')
  if (change === 'unclear') conflicts.push('카운트 변화가 한 투구와 맞지 않습니다.')
  if (ballOrStrike && (advanced || code)) conflicts.push('카운트가 이어져 타석 종료를 확인해야 합니다.')
  const onBase = prior.bases == null ? null : [1, 2, 4].filter((bit) => bit & prior.bases).length
  if (
    (code === 'K' && (ballInPlay || prior.counts?.[1] !== 2 || (outDiff != null && outDiff !== 1))) ||
    (code === 'BB' &&
      (flags.has('swing') || ballInPlay || prior.counts?.[0] !== 3 || (outDiff != null && outDiff !== 0))) ||
    (code === 'HR' && (!runs || outDiff > 0 || after.bases > 0 || (onBase != null && runs !== onBase + 1))) ||
    (code === 'SF' && (!runs || onBase === 0)) ||
    (['GO', 'FO', 'SH', 'SF'].includes(code) && outDiff != null && outDiff < 1)
  )
    conflicts.push('결과 자막과 동작 또는 점수판이 맞지 않습니다.')
  const beforeBases = prior.bases,
    afterBases = after.bases
  const baseChanged = afterBases != null && beforeBases != null
  if (identity.ambiguous) conflicts.push('타자 이름·타순·등번호에 일치하는 선수가 없거나 여러 명입니다.')
  if (identity.pitcherAmbiguous) conflicts.push('투수 이름과 등번호를 확인하세요.')
  const continued = ballOrStrike && !advanced && !newBatter && !code && !conflicts.length
  const boundary = Boolean(code || reset || advanced || newBatter)
  let title = '결과 미확인',
    suggestion = null
  if (code) {
    title = '결과 자막 · ' + outcomes[code]
    suggestion = code
  } else if (continued) title = changes[change] + ' · 타석 계속'
  else if (change === 'out' && outDiff === 1 && prior.counts[1] === 2 && flags.has('swing') && !ballInPlay) {
    title = '삼진 가능'
    suggestion = 'K'
  } else if (
    change === 'reset' &&
    prior.counts[0] === 3 &&
    !flags.has('swing') &&
    !ballInPlay &&
    (advanced || (baseChanged && afterBases & 1))
  ) {
    title = '볼넷 가능'
    suggestion = 'BB'
  } else if (change === 'out' && outDiff === 2 && ballInPlay && onBase > 0) {
    title = '병살 가능 · 아웃 경위 확인'
  } else if (change === 'out') title = outDiff + '아웃 증가 · 결과 검토'
  else if (ballInPlay && baseChanged && afterBases & 1 && boundary)
    title = '1루 출루 가능 · 안타·실책 등 확인'
  else if (ballInPlay) title = '타구·수비 장면 · 결과 검토'
  else if (boundary) title = '타석 변경 가능'
  else if (flags.has('swing')) title = '스윙 · 결과 미확인'
  else if (flags.has('bunt')) title = '번트 자세 · 결과 미확인'
  else if (change) title = changes[change]
  if (runs > 0) title += ' · ' + runs + '득점 관찰'
  if (!prior.score) title += ' · 점수판 미확인'
  // Only a NEW explicit caption, a matched lineup name, a second change on
  // the board and compatible physical evidence can contribute to the preview.
  const supported =
    code === 'K'
      ? change === 'out'
      : code === 'BB'
        ? change === 'reset'
        : ['GO', 'FO', 'SH', 'SF'].includes(code)
          ? ballInPlay && change === 'out'
          : code === 'HBP'
            ? advanced && !ballInPlay
            : ballInPlay && (advanced || reset || (code === 'HR' && runs > 0))
  const eligible = Boolean(
    code &&
    supported &&
    !conflicts.length &&
    prior.side &&
    prior.inning &&
    prior.batter &&
    identity.slot &&
    !identity.fromSlot &&
    !identity.pitcherFromNumber &&
    !identity.ambiguous
  )
  const separated = interruption && interruption.start < until
  if (separated && !boundary && !continued)
    facts.push({ ms: interruption.start, text: states[interruption.kind] + ' · 이후 판독 분리' })
  facts.sort((a, b) => a.ms - b.ms)
  // Later running/fielding tracks expand the replay, but must not postpone
  // a verdict that was already supported at an earlier source time.
  const evidenceIds = new Set(
    actions.filter((a) => ['pitch', 'swing', 'bunt', 'contact', 'inplay'].includes(a.kind)).map((a) => a.id)
  )
  const known = facts.findLast((f) => f.actionId == null || evidenceIds.has(f.actionId)).ms
  return {
    id: pitch.id,
    ms,
    actions,
    ...(returnFlight ? { returnFlight } : {}),
    ...(baseCall ? { baseCall } : {}),
    prior,
    after,
    identity,
    change,
    title,
    conflicts,
    facts,
    suggestion: conflicts.length ? null : suggestion,
    eligible,
    boundary,
    continued,
    until: motionLimit,
    known
  }
}

function extendsAtBat(prev, cur, idx) {
  if (!prev || prev.record || prev.boundary || prev.conflicts.length || cur.ms - prev.ms > maxBetweenPitches)
    return false
  if (range(idx.breaks, 'start', prev.ms, cur.ms + 1).length) return false
  const a = prev.prior,
    b = cur.prior
  if (
    !a.score ||
    !b.score ||
    a.inning !== b.inning ||
    a.side !== b.side ||
    a.slot !== b.slot ||
    a.batter !== b.batter ||
    a.batterNo !== b.batterNo ||
    a.pitcherNo !== b.pitcherNo ||
    a.pitcher !== b.pitcher
  )
    return false
  if (!same(prev.after.score ?? a.score, b.score) || !same(prev.after.counts ?? a.counts, b.counts))
    return false
  // Unchanged counts alone do not prove a foul. Require an unchanged hitter.
  return prev.continued || Boolean((a.batter || (a.side && a.slot)) && !prev.after.score)
}

// A two-strike contact can only be reviewed as a possible foul once another
// delivery to the same hitter confirms that the count really stayed put.
function checkFoul(d, prev, cur) {
  const a = prev.prior
  if (
    !a.batter ||
    !a.side ||
    !a.inning ||
    a.counts?.[1] !== 2 ||
    prev.continued ||
    prev.change ||
    prev.after.bases != null ||
    a.bases !== cur.prior.bases ||
    !prev.actions.some((e) => e.kind === 'contact') ||
    range(d.counts, 'confirmed', prev.ms, cur.ms + 1).some((c) => !same(c.values, a.counts)) ||
    range(d.graphics ?? [], 'confirmed', prev.ms, cur.ms + 1).some(
      (g) => g.field === 'call' || g.field === 'final' || a[g.field] !== g.value
    )
  )
    return
  prev.continued = true
  prev.possibleFoul = true
  prev.title = '파울 가능 · 타석 계속'
  prev.known = Math.max(prev.known, cur.actions[0].confirmed)
  prev.facts.push({
    ms: prev.known,
    at: cur.ms,
    text: '타구 뒤 같은 타자가 2스트라이크에서 다시 투구를 받음 · 파울 가능'
  })
}

function draftFor(pitch) {
  const { identity, prior, suggestion } = pitch
  return {
    inning: prior.inning ?? null,
    side: identity.side,
    slot: identity.slot,
    batter: identity.batter,
    no: identity.no,
    pitcher: identity.pitcher,
    pitcherNo: identity.pitcherNo,
    code: suggestion
  }
}

function addRecords(pitch, plays, end) {
  const nearby = range(plays, 'ms', pitch.ms - 1, end).filter(isAppearance)
  if (!nearby.length) return
  pitch.eligible = false
  const p = nearby[0]
  const { side, batter } = pitch.identity
  if (
    nearby.length === 1 &&
    (p.ms === pitch.ms ||
      ((!side || p.side === side) &&
        (!batter || p.batter === batter) &&
        (!pitch.prior.inning || p.inning === pitch.prior.inning)))
  )
    pitch.record = p
  else pitch.conflicts.push('근처에 직접 입력한 타석이 있습니다.')
}

const runnersOn = (bits) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1)
const forced = (bits) => (bits | (bits + 1)) & 7

// Compare the last observed delivery with a fresh 0-0 count for the next
// batter. A changing runner lamp alone cannot distinguish a hit from an error.
// Hints stay out of both scorebooks until an explicit review.
function turnChange(d, idx, turn, next, pitch, opening, anchors) {
  if (
    !pitch ||
    !opening ||
    next.inning !== turn.inning ||
    next.side !== turn.side ||
    next.slot !== nextSlot(turn.slot) ||
    next.batter === turn.batter
  )
    return
  const { ms, prior, actions } = pitch
  const { at, snapshot: after } = opening
  if (
    at - ms > 70000 ||
    next.start <= ms ||
    prior.bases == null ||
    !prior.counts ||
    actions[0].hold ||
    pitch.continued ||
    pitch.after.call ||
    pitch.conflicts.length ||
    actions[0].view !== 'plate' ||
    anchors[upper(anchors, 'ms', ms)]?.ms <= at ||
    idx.stops[upper(idx.stops, 'start', ms)]?.start <= at
  )
    return
  const [balls, strikes, beforeOuts] = prior.counts
  const outs = after.counts[2] - beforeOuts
  const offense = turn.side === 'away' ? 0 : 1
  const runs = after.score[offense] - prior.score[offense]
  const from = prior.bases,
    to = after.bases
  if (
    outs < 0 ||
    outs > 2 ||
    runs < 0 ||
    runs > 4 ||
    after.score[1 - offense] !== prior.score[1 - offense] ||
    runnersOn(from) + 1 !== runnersOn(to) + outs + runs
  )
    return
  if (range(d.events, 'confirmed', ms, at + 1).some((e) => e.type !== 'score' || e.inning !== turn.inning))
    return
  // Reject a late transition that also includes another count, even if the
  // next delivery was missed while a broadcast graphic obscured the mound.
  for (const c of range(d.counts, 'confirmed', ms, at + 1)) {
    const [b, s, o] = c.values
    if (o < beforeOuts || o > after.counts[2] || ((b || s) && (b !== balls || s !== strikes))) return
  }
  const flags = new Set(actions.map((e) => e.kind))
  const swing = flags.has('swing')
  const tracked = actions[0].ball.length >= 2
  const field = flags.has('contact') || (flags.has('inplay') && (tracked || swing))
  if (!field && (!tracked || flags.has('inplay'))) return
  let code = null,
    title
  if (field && outs === 0 && to === 0 && runs === runnersOn(from) + 1) {
    code = 'HR'
    title = '홈런 가능'
  } else if (field && outs === 2) {
    code = 'DP'
    title = '병살 가능'
  } else if (field && outs === 1) {
    title = runs ? '타구 후 아웃·득점' : '타구 후 아웃'
  } else if (field && outs === 0 && to) {
    // The lowest occupied base bounds the batter's advance. Never credit a
    // hit here: a throw to another base or an error can look identical.
    const base = to & 1 ? 1 : to & 2 ? 2 : 3
    title = '타구 후 ' + base + '루 출루 가능'
  } else if (
    !field &&
    !swing &&
    balls === 3 &&
    outs === 0 &&
    to === forced(from) &&
    runs === (from === 7 ? 1 : 0)
  ) {
    code = 'BB'
    title = '볼넷 가능'
  } else if (!field && strikes === 2 && outs === 1 && !runs && from === to) {
    code = swing ? 'K' : null
    title = swing ? '헛스윙 삼진 가능' : '2스트라이크 뒤 아웃'
  } else return
  const motion = flags.has('contact')
    ? '타구 이동'
    : field
      ? '수비 화면 전환'
      : swing
        ? '스윙과 투구 궤적'
        : '투구 궤적'
  return {
    pitchId: pitch.id,
    ms,
    known: Math.max(at, ...actions.map((a) => a.confirmed)),
    code,
    title,
    motion,
    field,
    before: prior,
    after,
    outs,
    runs,
    reason: motion + ' · ' + situationText(prior) + ' → ' + next.batter + ' ' + situationText(after)
  }
}

// The strip replaces the batter caption for a few seconds. Bind it only
// after the same unambiguous batter and inning reappear. The strip refers
// to previous trips to the plate, never the one currently on screen.
function attachStrips(d, idx, turns, labels, sightings) {
  const history = new Map()
  const previous = new Map()
  for (const t of turns) {
    const key = JSON.stringify([t.side, t.slot, t.batter, t.no])
    const before = history.get(key) ?? []
    previous.set(t, before)
    history.set(key, [...before.slice(-5), t])
  }
  for (const g of d.graphics) {
    if (g.field !== 'recap' && g.field !== 'season') continue
    const left = labels[upper(labels, 'end', g.at) - 1]
    const right = labels[upper(labels, 'confirmed', g.end - 1)]
    const prior = sightings.get(left),
      after = sightings.get(right)
    // Season panels also carry the player's uniform number. Permit
    // a longer introduction inside the same short, uninterrupted gap
    // only when the roster and that independent identifier agree.
    const edge =
      g.field === 'season' && after?.turn.no && g.value.startsWith(after.turn.no + '|') ? 12000 : 4000
    if (
      !prior ||
      !after ||
      !previous.has(after.turn) ||
      prior.turn !== after.turn ||
      right.at < g.end ||
      after.ms - left.end > 18000 ||
      g.at - left.end > edge ||
      after.ms - g.end > edge ||
      idx.stops[upper(idx.stops, 'start', left.end - 1)]?.start <= after.ms
    )
      continue
    if (g.field === 'season') {
      attachSeason(after.turn, g, after.ms)
      continue
    }
    const codes = recapCodes(g.value)
    if (!codes) continue
    const earlier = previous.get(after.turn)
    if (earlier.length !== codes.length) continue
    for (const [i, t] of earlier.entries()) {
      const evidence = { code: codes[i], at: g.at, known: after.ms }
      if (!t.recap) t.recap = evidence
      else if (t.recap.code !== codes[i]) t.recap.conflict ??= evidence
    }
  }
}

// The broadcast may put the score overlay on air only after the first
// delivery. A lone 0-0 tells us nothing. Require a confirmed first ball or
// strike with the same new name and no competing delivery or field action.
function firstPitchCount(d, idx, p, after, readAt, anchors, sameContext) {
  const { ms, actions } = p
  if (p.prior.batter || actions[0].ball.length < 6) return
  // After a swing the batter can step away before a late score overlay.
  // Accept such movement only within the same shot, on a subsequent
  // verified 0–0 to 0–1 transition. Do not turn the step into a result.
  const swing = actions.find((a) => a.kind === 'swing')
  // Squaring to bunt is not itself contact. An uninterrupted view can
  // show a take and the first ball before the batter steps back in.
  const bunt = actions.find((a) => a.kind === 'bunt')
  if (
    bunt &&
    (actions.length !== 2 ||
      bunt.related !== p.id ||
      actions[0].shotStart == null ||
      bunt.shotStart !== actions[0].shotStart ||
      bunt.confirmed > readAt ||
      !bunt.bat ||
      bunt.bat.length < 4 ||
      !bunt.signals.includes('heldBat'))
  )
    return
  const moves = actions.filter((a) => !['pitch', 'swing', 'bunt'].includes(a.kind))
  if (
    moves.length &&
    (!swing ||
      actions[0].shotStart == null ||
      moves.some(
        (a) => a.kind !== 'run' || a.shotStart !== actions[0].shotStart || a.ms < swing.ms || a.endMs > readAt
      ))
  )
    return
  const first = range(d.counts, 'confirmed', ms, ms + 15001)
  let zero
  for (const c of first) {
    const state = idx.at(Math.max(c.confirmed, readAt))
    if (
      c.at < ms ||
      !same(state.counts, c.values) ||
      !sameContext(state, after) ||
      state.batter !== after.batter ||
      state.inning !== after.inning ||
      state.side !== after.side
    )
      return
    const [balls, strikes, outs] = c.values
    if (!balls && !strikes && !zero) {
      if (c.at - ms > 4000) return
      zero = c
      continue
    }
    if (balls + strikes !== 1 || (zero && zero.values[2] !== outs)) return
    if (
      (bunt || moves.length) &&
      (!zero ||
        (bunt ? balls !== 1 : strikes !== 1) ||
        after.bases == null ||
        after.bases !== state.bases ||
        !same(after.score, state.score))
    )
      return
    const known = Math.max(c.confirmed, readAt)
    const stop = idx.stops[upper(idx.stops, 'start', known) - 1]
    if (stop && stop.end > ms) return
    if (range(anchors, 'ms', ms - 1, known + 1).some((a) => a.id !== p.id)) return
    if (
      range(d.events, 'confirmed', ms, known + 1).some(
        (a) => !['initial', 'inning', 'resync'].includes(a.type) || a.at > c.at || a.confirmed > readAt
      )
    )
      return
    return { known, count: c.values }
  }
}

// Stable text needs three readings. A pitch can precede confirmation, or
// take place while an inset briefly covers a name. Keep this later join
// separate from the actual board at release. Never carry counts or bases
// through an interruption, nor use the expected delivery list here.
function connectNames(d, idx, anchors, turns, groups) {
  const fields = ['batter', 'pitcher']
  const captions = new Map(fields.map((field) => [field, d.graphics.filter((g) => g.field === field)]))
  const lineup = d.analysis?.lineup ?? []
  const sameContext = (a, b) =>
    ['inning', 'side', 'slot', 'batter', 'batterNo', 'pitcher', 'pitcherNo'].every(
      (k) => a[k] == null || b[k] == null || a[k] === b[k]
    )
  function match(p) {
    const {
      prior,
      ms,
      actions: [e]
    } = p
    if (e.view !== 'plate' || e.ball.length < 4 || e.hold || p.conflicts.length) return
    const missing = fields.filter((k) => !prior[k])
    if (!missing.length) return
    let readAt = ms,
      duringFlight = false,
      delayed = false
    const earlier = []
    for (const field of missing) {
      const list = captions.get(field)
      const i = upper(list, 'confirmed', ms)
      const next = list[i],
        prev = list[i - 1]
      if (!next || next.confirmed - ms > 15000) return
      readAt = Math.max(readAt, next.confirmed)
      if (next.at <= ms) continue
      if (next.at <= Math.min(ms + 250, e.ball.at(-1).ms)) {
        if (prev && prev.end > ms - 1000 && prev.value !== next.value) return
        duringFlight = true
        continue
      }
      if (!prev || next.confirmed - prev.end > 18000) {
        delayed = true
        continue
      }
      if (prev.value !== next.value) return
      earlier.push(prev.end - 1)
    }
    const from = Math.min(ms, ...earlier)
    const stop = idx.stops[upper(idx.stops, 'start', readAt) - 1]
    if (stop && stop.end > from) return
    // No second delivery or reset of the scorebook may intervene.
    if (range(anchors, 'ms', from - 1, readAt + 1).some((a) => a.id !== e.id)) return
    if (
      !delayed &&
      range(d.events, 'confirmed', from, readAt + 1).some(
        (a) => a.type !== 'score' && a.at > ms && !(duringFlight && a.type === 'initial')
      )
    )
      return
    const after = idx.at(readAt)
    if (!after.batter || !after.pitcher || !after.side || !after.inning || !sameContext(prior, after)) return
    for (const at of earlier) {
      const before = idx.at(at)
      if (before.side !== after.side || before.inning !== after.inning || !sameContext(before, after)) return
    }
    const id = identify(lineup, after)
    if (!id.slot || id.ambiguous || id.pitcherAmbiguous) return
    const first = delayed && firstPitchCount(d, idx, p, after, readAt, anchors, sameContext)
    if (delayed && !first) return
    const turn = turns[upper(turns, 'start', readAt) - 1]
    if (
      !turn ||
      turn.end <= (first?.known ?? readAt) ||
      (first && turn.start < ms) ||
      turn.batter !== id.batter ||
      turn.side !== id.side ||
      turn.slot !== id.slot ||
      turn.inning !== after.inning ||
      turn.no !== id.no
    )
      return
    const link = {
      pitchId: p.id,
      ms,
      known: Math.max(first?.known ?? readAt, e.confirmed),
      ...(first ? { firstCount: first.count } : duringFlight ? { duringFlight: true } : {}),
      from,
      readAt,
      missing,
      inning: after.inning,
      side: id.side,
      slot: id.slot,
      no: id.no,
      batter: id.batter,
      pitcher: id.pitcher,
      pitcherNo: id.pitcherNo
    }
    attach(p, turn, link)
  }
  function attach(p, turn, link) {
    p.linked = link
    p.known = Math.max(p.known, link.known)
    p.facts.push({ ms: link.known, at: p.ms, text: connectionText(link) })
    p.facts.sort((a, b) => a.ms - b.ms)
    turn.links ??= []
    turn.links.push(link)
    turn.links.sort((a, b) => a.ms - b.ms)
  }
  for (const g of groups) for (const pitch of g.pitches) match(pitch)
  for (const { pitch, turn, link } of additionalNames(d, idx, anchors, turns, groups))
    attach(pitch, turn, link)
  for (const g of groups) {
    if (g.last.linked) {
      const { inning, side, slot, no, batter, pitcher, pitcherNo } = g.last.linked
      g.draft = { ...g.draft, inning, side, slot, no, batter, pitcher, pitcherNo }
    }
  }
}

export function connectionText(link) {
  const who = ' · ' + link.slot + '번 ' + link.batter + ' 상대 ' + link.pitcher
  if (link.returnTally)
    return (
      '자막 복귀 후 연속 구속과 볼카운트 ' +
      link.countStep.map(lampText).join(' → ') +
      ' · 투구 수 ' +
      link.returnTally.join(' → ') +
      who
    )
  if (link.coveredBySpeed)
    return '연속 두 투구와 구속 자막 뒤 같은 투수 확인 · 투구 수 ' + link.coveredBySpeed.join(' → ') + who
  if (link.resyncTally)
    return (
      '점수판 복귀 뒤 두 투구 · 투구 수 ' +
      link.resyncTally.join(' → ') +
      ' · ' +
      lampText(link.firstCount) +
      ' → ' +
      lampText(link.secondCount) +
      ' 확인' +
      who
    )
  if (link.tallyStep)
    return (
      (link.paired ? '두 투구 전후 이름 일치 · 투구 수 ' : '같은 타석에서 투구 수 ') +
      link.tallyStep.join(' → ') +
      ' · ' +
      link.countStep.map(lampText).join(' → ') +
      ' 확인' +
      who
    )
  if (link.armReturn)
    return (
      (link.firstCount
        ? '첫 투구 후 ' + lampText(link.firstCount) + '와 투수 자막 확인'
        : '같은 타석에서 투구 전후 투수 자막 일치') + who
    )
  if (link.afterCaption) return '타자 자막 직후 투구·타구와 이후 안타 요약 확인' + who
  if (link.secondCount)
    return '첫 두 투구 뒤 ' + lampText(link.firstCount) + ' → ' + lampText(link.secondCount) + ' 확인' + who
  const reason = link.firstCount
    ? '첫 투구 뒤 자막과 ' + lampText(link.firstCount) + ' 확인'
    : link.duringFlight
      ? '공이 날아가는 중에 나온 자막 확인'
      : link.from < link.ms
        ? '앞뒤 같은 이름 확인'
        : '투구 때 보인 자막 확정'
  return reason + who
}
export function turnPitches(t) {
  const recovered = t.links?.filter((p) => p.missing.includes('batter')) ?? []
  const last = recovered.at(-1)
  const moreRecent = last && last.ms > (t.lastPitchMs ?? -1)
  return {
    total: t.pitchIds.length + recovered.length,
    balls: t.ballTracks + recovered.length,
    lastId: moreRecent ? last.pitchId : t.pitchIds.at(-1),
    lastMs: moreRecent ? last.ms : t.lastPitchMs
  }
}

function applyRecaps(turns, groups, anchors) {
  const byLast = new Map(groups.map((g) => [g.last.id, g]))
  for (const t of turns) {
    const recap = t.recap
    if (!recap || t.recordMs != null || recap.conflict) continue
    const group = byLast.get(turnPitches(t).lastId)
    if (!group || group.record || group.held) continue
    const p = group.last
    if (p.linked && (p.linked.known > recap.known || p.linked.firstCount)) continue
    if (group.automatic) {
      if (group.automatic.code !== recap.code) {
        p.conflicts.push('직후 결과와 이후 타석 요약의 판정이 다릅니다.')
        delete group.automatic
      }
      continue
    }
    // A later release can be missing its name during a graphic change.
    // Do not credit the preceding pitch with the outcome of a whole turn.
    const following = anchors[upper(anchors, 'ms', p.ms)]
    if (
      following?.ms < t.end ||
      p.conflicts.length ||
      p.continued ||
      p.after.call ||
      p.identity.pitcherAmbiguous ||
      p.actions[0].view !== 'plate' ||
      !p.actions[0].ball.length ||
      t.end - p.ms > 60000
    )
      continue
    group.recap = { ...recap, from: Math.min(t.start, p.ms), until: p.linked?.afterCaption ? p.until : t.end }
    group.draft = { ...group.draft, code: recap.code }
    group.automatic = manualPlay(group.draft, p.ms)
    recap.pitchId = p.id
  }
}

// A very short old name can flash while a pinch hitter is being announced.
// Preserve the change for the timeline, but do not count a second visit
// without an intervening pitch, result, or change in the game state.
function staleName(t, next, idx, anchors, plays) {
  if (
    !next ||
    t.inning !== next.inning ||
    t.side !== next.side ||
    !t.slot ||
    t.slot !== next.slot ||
    t.batter === next.batter ||
    t.marks !== 1 ||
    t.end - t.start > 3000 ||
    next.start - t.end > 1000 ||
    next.end - next.start < 4000 ||
    !same(t.first.score, next.first.score) ||
    !same(t.last.score, next.first.score) ||
    !next.first.counts ||
    next.first.counts[0] ||
    next.first.counts[1]
  )
    return false
  if (
    [t.first, t.last].some(
      (s) =>
        s.call ||
        (s.counts && !same(s.counts, next.first.counts)) ||
        (s.bases != null && next.first.bases != null && next.first.bases !== s.bases)
    )
  )
    return false
  if (idx.stops[upper(idx.stops, 'start', t.start - 1)]?.start <= next.start) return false
  return (
    !range(anchors, 'ms', t.start - 1501, next.start + 1).length &&
    !plays.some((p) => p.ms >= t.start - 1500 && p.ms <= next.start)
  )
}

// Treat the first, empty name display as preparation when the same
// lineup entry is announced again against a fresh pitcher. Keep the two
// time intervals separate. Never bridge a ball track or box-score event
// through a break, or move a pitch from one pitcher to another.
function beforeRelief(d, idx, t, next, anchors, plays) {
  const a = t.last,
    b = next.first
  if (
    !t.slot ||
    t.slot !== next.slot ||
    !t.no ||
    t.no !== next.no ||
    t.batter !== next.batter ||
    t.inning !== next.inning ||
    t.side !== next.side ||
    next.start - t.end > 300000 ||
    t.end - t.start > 90000 ||
    t.pitchers.length !== 1 ||
    !next.pitchers.length ||
    !a.pitcher ||
    !b.pitcher ||
    a.pitcher === b.pitcher ||
    !(a.pitchTally > 0) ||
    b.pitchTally !== 0 ||
    !b.counts ||
    b.counts[0] ||
    b.counts[1] ||
    b.bases == null ||
    [t.first, a].some(
      (s) =>
        s.pitcher !== a.pitcher ||
        s.pitchTally !== a.pitchTally ||
        s.bases !== b.bases ||
        !same(s.score, b.score) ||
        !same(s.counts, b.counts) ||
        s.call
    )
  )
    return
  const from = t.start - 1,
    until = next.start + 1
  const stops = range(idx.stops, 'start', from, until)
  if (
    !stops.some((s) => ['advert', 'channelBreak', 'intermission'].includes(s.kind)) ||
    stops.some((s) => ['manual', 'gap', 'review'].includes(s.kind)) ||
    range(anchors, 'ms', from - 1500, until).length ||
    plays.some((p) => p.ms > from - 1500 && p.ms < until) ||
    range(d.events, 'confirmed', t.start, until).length ||
    range(d.counts, 'confirmed', from, until).some((c) => !same(c.values, b.counts)) ||
    range(d.graphics, 'confirmed', from, until).some(
      (g) =>
        ['call', 'recap', 'mph', 'pitchType'].includes(g.field) ||
        (['side', 'batter', 'bases'].includes(g.field) && g.value !== b[g.field]) ||
        (g.field === 'pitcher' && g.value !== a.pitcher && g.value !== b.pitcher) ||
        (g.field === 'pitchTally' && g.value !== a.pitchTally && g.value !== 0)
    )
  )
    return
  return { at: t.start, end: t.end, known: next.start, from: t.pitchers[0], to: next.pitchers[0] }
}

// A batter caption can survive a pitching change or disappear during a cut.
// Group sightings in batting order, without inventing a delivery during a gap.
export function namedTurns(d, groups, plays, idx = indexReport(d)) {
  const labels = d.graphics?.filter((g) => g.field === 'batter') ?? []
  if (!labels.length) return []
  const turns = []
  const openings = new Map()
  const sightings = new Map()
  let lastLabel
  const sameHitter = (a, b) =>
    a &&
    a.inning === b.inning &&
    a.side === b.side &&
    a.batter === b.batter &&
    (!a.no || !b.no || a.no === b.no) &&
    (!a.slot || !b.slot || a.slot === b.slot)
  const lineup = d.analysis?.lineup ?? []
  const ticks = new Set(d.spans.filter((s) => s.kind === 'active').map((s) => s.start))
  for (const g of d.graphics) ticks.add(g.confirmed)
  const addPitcher = (t, p) => {
    if (!p.pitcher || p.pitcherAmbiguous || p.pitcherFromNumber) return
    const label = p.pitcher + (p.pitcherNo ? ' #' + p.pitcherNo : '')
    if (t.pitchers.at(-1) !== label) t.pitchers.push(label)
  }
  for (const ms of [...ticks].sort((a, b) => a - b)) {
    const snapshot = idx.at(ms)
    if (!snapshot.batter || !snapshot.side || !snapshot.inning) continue
    const p = identify(lineup, snapshot)
    if (!p.slot || p.ambiguous || p.fromSlot || p.fromNumber) continue
    const label = labels[upper(labels, 'confirmed', ms) - 1]
    const data = { inning: snapshot.inning, side: p.side, batter: p.batter, slot: p.slot, no: p.no }
    let t = turns.at(-1)
    // A black transition may precede an ad or an input gap. Check the
    // whole interval even if the first interruption is only a frame.
    const separated =
      t &&
      ms > t.end &&
      range(idx.stops, 'start', t.end - 1, ms).some((s) =>
        ['manual', 'advert', 'panel', 'intermission', 'channelBreak', 'gap', 'review'].includes(s.kind)
      )
    if (!sameHitter(t, data) || ms - t.end > 300000 || separated) {
      t = {
        ...data,
        start: ms,
        end: ms,
        marks: 0,
        first: snapshot,
        last: snapshot,
        pitchers: [],
        pitchIds: [],
        ballTracks: 0,
        recordMs: null
      }
      turns.push(t)
    }
    if (label !== lastLabel || !t.marks) t.marks++
    if (!sightings.has(label)) sightings.set(label, { turn: t, ms })
    lastLabel = label
    if (
      !openings.has(t) &&
      ms <= t.start + 5000 &&
      snapshot.bases != null &&
      snapshot.counts?.[0] === 0 &&
      snapshot.counts[1] === 0
    )
      openings.set(t, { at: ms, snapshot })
    t.end = Math.max(t.end, Math.min(label.end, idx.spanAt(ms).end + 1))
    t.last = snapshot
    t.seen = ms
    addPitcher(t, p)
  }
  const anchors = (d.analysis?.vision?.events ?? []).filter((e) => e.kind === 'pitch' || e.kind === 'repeat')
  for (let i = turns.length - 2; i >= 0; i--) {
    const t = turns[i],
      next = turns[i + 1]
    if (!staleName(t, next, idx, anchors, plays)) continue
    next.replaced = { batter: t.batter, no: t.no, at: t.start, known: next.start + 4000 }
    turns.splice(i, 1)
  }
  // Remove an empty pre-change introduction before counting past
  // appearances on a recap strip. Raw pitch and review times guard it.
  for (let i = turns.length - 2; i >= 0; i--) {
    const next = turns[i + 1]
    const change = beforeRelief(d, idx, turns[i], next, anchors, plays)
    if (!change || next.beforeRelief) continue
    next.beforeRelief = change
    if (openings.has(turns[i])) openings.set(next, openings.get(turns[i]))
    turns.splice(i, 1)
  }
  if (d.graphics.some((g) => g.field === 'recap' || g.field === 'season'))
    attachStrips(d, idx, turns, labels, sightings)
  const find = (ms) => turns[upper(turns, 'start', ms) - 1]
  const lastPitch = new Map()
  for (const g of groups)
    for (const pitch of g.pitches) {
      const t = find(pitch.ms)
      if (
        !t ||
        pitch.ms >= t.end ||
        !pitch.prior.batter ||
        !sameHitter(t, { ...pitch.identity, inning: pitch.prior.inning }) ||
        pitch.identity.ambiguous
      )
        continue
      t.pitchIds.push(pitch.id)
      if (pitch.actions[0].ball.length) t.ballTracks++
      t.lastPitchMs = pitch.ms
      lastPitch.set(t, pitch)
    }
  connectNames(d, idx, anchors, turns, groups)
  compareSeasons(turns, idx, turnPitches)
  const byLinkedTime = new Map(turns.flatMap((t) => (t.links ?? []).map((a) => [a.ms, t])))
  for (let i = 1; i < turns.length; i++) {
    const t = turns[i - 1],
      next = turns[i]
    const change = turnChange(d, idx, t, next, lastPitch.get(t), openings.get(next), anchors)
    if (change) t.transition = change
  }
  for (const play of plays) {
    if (!isAppearance(play)) continue
    const t = byLinkedTime.get(play.ms) ?? find(play.ms)
    if (!sameHitter(t, play) || t.recordMs != null) continue
    // A reviewer can identify a batter even if the lower third went away
    // before contact. Only bridge a short cut with a fully matching entry.
    if (play.ms >= t.end) {
      if (
        !t.no ||
        t.no !== play.no ||
        t.slot !== play.slot ||
        play.ms - t.end > 15000 ||
        idx.stops[upper(idx.stops, 'start', t.end - 1)]?.start <= play.ms ||
        range(labels, 'confirmed', t.end - 1, play.ms + 1).some((g) => g.value !== t.batter)
      )
        continue
      t.recordAfterCaption = true
    }
    t.recordMs = play.ms
    if (play.ms >= t.end) t.recordAfterCaption = true
    t.code = play.code
  }
  return turns
}

// Audit a continuous one-lamp increase independently of pitch annotations.
// A delayed graphic, a timer violation or a missed release can all explain
// an unmatched step. Never create a pitch or charge a player from it.
function countSteps(d, idx, groups) {
  const pitches = groups.flatMap((g) => g.pitches)
  const steps = []
  for (let i = 1; i < d.counts.length; i++) {
    const c = d.counts[i],
      prev = d.counts[i - 1]
    const change = countChange(prev.values, c.values)
    if ((change !== 'ball' && change !== 'strike') || prev.event !== c.event || c.at <= prev.confirmed)
      continue
    const before = idx.at(c.at - 1),
      after = idx.at(c.confirmed)
    if (
      !same(prev.values, before.counts) ||
      !same(c.values, after.counts) ||
      ['inning', 'side', 'batter', 'pitcher', 'slot'].some(
        (key) => before[key] != null && after[key] != null && before[key] !== after[key]
      )
    )
      continue
    const from = Math.max(prev.confirmed, c.confirmed - maxFollowMs)
    const gap = idx.breaks[upper(idx.breaks, 'start', c.confirmed) - 1]
    if (gap && gap.end > from) continue
    // Ignore resets and conflicting labels anywhere in this review window.
    const labels = range(d.graphics ?? [], 'confirmed', from - 1, c.confirmed + 1)
    if (
      labels.some(
        (g) =>
          ['side', 'batter', 'pitcher', 'slot'].includes(g.field) &&
          after[g.field] != null &&
          after[g.field] !== g.value
      )
    )
      continue
    const pitch = pitches[upper(pitches, 'ms', c.at) - 1]
    const match =
      pitch &&
      pitch.ms >= from &&
      pitch.change === change &&
      same(pitch.prior.counts, prev.values) &&
      pitch.facts.some((f) => f.at === c.at && f.ms === c.confirmed)
    steps.push({
      from,
      at: c.at,
      known: c.confirmed,
      change,
      before: prev.values,
      after: c.values,
      ...(before.batter && before.batter === after.batter ? { batter: before.batter } : {}),
      ...(match ? { pitchId: pitch.id, ms: pitch.ms } : {})
    })
  }
  return steps
}

// The live card and full report must build the same pitch groups. Keep
// the immutable observations as the only input to either calculation.
function assemblePlates(d) {
  const vision = d.analysis?.vision,
    plays = [...(d.analysis?.plays ?? [])].sort((a, b) => a.ms - b.ms)
  const idx = indexReport(d),
    sequences = pitchSequences(vision)
  const anchors = (vision?.events ?? []).filter((e) => e.kind === 'pitch' || e.kind === 'repeat')
  const field = fieldPlays(d, idx)
  const groups = []
  let previous = null
  for (const [i, e] of anchors.entries()) {
    if (!considered(e) || idx.blocked(e)) {
      previous = null
      continue
    }
    const pitch = inspectPitch(d, idx, sequences.get(e.id), anchors[i + 1], field)
    addRecords(pitch, plays, pitch.until)
    const group = extendsAtBat(previous, pitch, idx) ? groups.at(-1) : { start: e.ms, pitches: [] }
    if (!group.pitches.length) groups.push(group)
    else checkFoul(d, previous, pitch)
    group.pitches.push(pitch)
    group.ms = e.ms
    group.last = pitch
    group.draft = draftFor(pitch)
    group.record = pitch.record
    group.held = !!e.hold && !group.record
    if (pitch.eligible && !group.held) {
      group.automatic = manualPlay(group.draft, e.ms)
    }
    previous = pitch
  }
  const turns = namedTurns(d, groups, plays, idx)
  applyRecaps(turns, groups, anchors)
  const auto = groups.filter((g) => g.automatic).map((g) => g.automatic)
  const combined = [...plays, ...auto].sort((a, b) => a.ms - b.ms)
  const tables = inningTables(d, turns, combined)
  const speedAnchors = (vision?.events ?? []).filter(
    (e) => e.kind === 'pitch' || e.kind === 'repeat' || (e.kind === 'finish' && !e.related)
  )
  const speeds = pitchSpeeds(d, idx, groups, speedAnchors)
  const final = finalState(d)
  const estimates = suggestOutcomes(d, idx, turns, groups, anchors, tables, final, field, speeds)
  return {
    vision,
    plays,
    idx,
    anchors,
    field,
    groups,
    turns,
    auto,
    combined,
    tables,
    speeds,
    final,
    estimates
  }
}

// The latest group cannot be a prior plate appearance rediscovered
// through the NEXT pitch. A correction to its own count can still occur.
export function latestPlates(d) {
  if (!d.analysis?.vision?.events?.some((e) => e.kind === 'pitch')) return { groups: [] }
  const { groups, idx, anchors } = assemblePlates(d)
  const group = groups.at(-1)
  if (group) {
    const last = group.last
    const counts = observePitchCounts(d, idx, [group], anchors)
    if (counts.some((r) => r.pitchId === last.id && r.reverted)) last.title = '카운트 정정 · 결과 검토'
  }
  return { groups }
}

export function deriveGame(d) {
  const {
    vision,
    plays,
    idx,
    anchors,
    field,
    groups,
    turns,
    auto,
    combined,
    tables,
    speeds,
    final,
    estimates
  } = assemblePlates(d)
  const targets = d.analysis?.comparison?.plateTargets
  const matches = targets ? alignPlates(groups, targets) : []
  if (targets)
    for (const [i, g] of groups.entries()) {
      const row = matches[i]
      g.link = { ...row, expectedPlay: targets[row.expected - 1] }
    }
  const fieldJerseys = (vision?.events ?? [])
    .filter((e) => e.fieldNumber && considered(e) && !idx.blocked(e))
    .map(fieldReading)
  const jerseys = []
  for (const group of groups)
    for (const pitch of group.pitches) {
      const r = checkJersey(pitch, d.analysis?.lineup, idx)
      if (!r) continue
      jerseys.push(r)
      pitch.jersey = r
      pitch.facts.push({ ms: r.known, at: r.best, text: jerseyLabel(r), jersey: r })
      pitch.facts.sort((a, b) => a.ms - b.ms)
    }
  const { batterJerseys, gapTurns } = battingNumbers(d, idx, turns, groups, anchors, tables)
  crossedStrikeouts(d, turns, groups, gapTurns, estimates)
  const battingEvidence = reconcileBatting(
    turns,
    tables,
    d.events.some((e) => e.type === 'corrected')
  )
  const advances = observeAdvances(d, idx, groups, anchors, plays, field, turns)
  const runPaths = traceScoring(d, idx, turns, groups, advances, final)
  const observed = observePitchCounts(d, idx, groups, anchors)
  const pitchCounts = observed.filter((r) => !r.reverted)
  const countCorrections = observed.filter((r) => r.reverted)
  const byId = new Map(groups.flatMap((g) => g.pitches.map((p) => [p.id, p])))
  for (const r of batterJerseys) {
    const p = byId.get(r.pitchId)
    p.batterJersey = r
    p.facts.push({ ms: r.known, at: r.best, text: jerseyLabel(r), jersey: r })
    p.facts.sort((a, b) => a.ms - b.ms)
  }
  for (const gap of gapTurns) {
    const p = byId.get(gap.pitchId)
    // The side is known only after a half-inning card has been checked.
    // Numbers cannot grant pitcher credit or extend to unmeasured pitches.
    for (const id of gap.pitchIds) {
      const step = byId.get(id)
      if (!step || step.jersey) continue
      const r = checkJersey(step, d.analysis?.lineup, idx, gap)
      if (!r) continue
      step.jersey = r
      jerseys.push(r)
      step.facts.push({ ms: r.known, at: r.best, text: jerseyLabel(r), jersey: r })
      step.facts.sort((a, b) => a.ms - b.ms)
      gap.pitcherNumbers ??= []
      gap.pitcherNumbers.push({
        pitchId: id,
        no: r.no,
        name: r.name,
        frames: r.frames,
        best: r.best,
        known: r.known
      })
    }
    const group = groups.find((g) => g.last === p)
    if (group) group.gapTurn = gap
    p.facts.push({ ms: gap.known, at: gap.ms, text: gapDescription(gap) })
    p.facts.sort((a, b) => a.ms - b.ms)
  }
  jerseys.sort((a, b) => a.ms - b.ms)
  const lastBalls = attachPlateWindows(idx, byId)
  const zoneMarks = attachZoneMarks(d, idx, byId, anchors)
  const banners = attachBanners(d, idx, byId, anchors)
  const tallies = pitchTallies(d, idx, groups)
  const finishes = finishChecks(d, idx, anchors, tallies)
  const departures = departureChecks(d, idx, turns)
  const freeBases = freeBaseChecks(d, idx, turns)
  for (const row of tallies)
    for (const id of row.pitchIds ?? []) {
      const p = byId.get(id)
      p.facts.push({ ms: row.known, at: row.at, text: tallyText(row), tally: row })
      p.facts.sort((a, b) => a.ms - b.ms)
    }
  for (const r of observed) {
    const p = byId.get(r.pitchId)
    p.countEvidence = r
    if (r.nextId || r.reverted) {
      if (r.reverted) {
        p.title = '카운트 정정 · 결과 검토'
        p.facts.push({
          ms: r.reverted.known,
          at: r.reverted.at,
          text: reversalDescription(r),
          countEvidence: r
        })
      } else {
        if (r.original) p.title = '카운트 정정 · ' + changes[r.change] + ' · 타석 계속'
        p.facts.push({ ms: r.known, at: r.at, text: countDescription(r), countEvidence: r })
      }
      p.facts.sort((a, b) => a.ms - b.ms)
    }
  }
  const calls = zoneCalls(byId)
  const steps = countSteps(d, idx, groups)
  compareCountSteps(d, idx, steps, byId, anchors, tallies)
  return {
    groups,
    auto,
    combined,
    plays,
    matches,
    turns,
    tables,
    battingEvidence,
    estimates,
    jerseys,
    batterJerseys,
    fieldJerseys,
    departures,
    freeBases,
    gapTurns,
    orderGaps: orderGaps(d, idx, turns, gapTurns),
    finishes,
    speeds,
    zoneMarks,
    zoneCalls: calls,
    banners,
    lastBalls,
    tallies,
    advances,
    pitchCounts,
    countCorrections,
    runPaths,
    countSteps: steps,
    field,
    personnel: playerChanges(groups, plays)
  }
}

// Observe changes at a pitch or a reviewed play. An intervening break can
// hide a substitution, so this is the next sighting, never an entry time.
function playerChanges(groups, plays) {
  const sightings = []
  for (const group of groups)
    for (const p of group.pitches) {
      const id = p.identity
      if (!p.prior.side || p.record) continue
      const hitter = id.slot && !id.fromSlot && !id.fromNumber && !id.ambiguous
      const pitcher = !id.pitcherFromNumber && !id.pitcherAmbiguous
      sightings.push({
        ms: p.ms,
        known: p.actions[0].confirmed,
        source: 'caption',
        side: p.prior.side,
        slot: id.slot,
        batter: hitter ? id.batter : '',
        no: id.no,
        pitcher: pitcher ? id.pitcher : '',
        pitcherNo: id.pitcherNo
      })
    }
  for (const p of plays) sightings.push({ ...p, source: 'record' })
  const last = new Map(),
    changes = []
  function add(p, side, slot, name, no = '') {
    if (!slot || !name) return
    const key = side + '/' + slot
    const prev = last.get(key)
    const changed = prev && (prev.name !== name || (no && prev.no && no !== prev.no))
    if (changed)
      changes.push({
        ms: p.ms,
        side,
        slot,
        from: { name: prev.name, no: prev.no },
        to: { name, no },
        source: p.source,
        ...(prev.source === 'caption' && p.source === 'caption'
          ? { known: Math.max(p.known, prev.known) }
          : {})
      })
    last.set(key, { name, no: no || (!changed && prev?.no) || '', source: p.source, known: p.known })
  }
  for (const p of sightings.sort((a, b) => a.ms - b.ms)) {
    add(p, p.side, p.slot, p.batter, p.no)
    add(p, opposite(p.side), 'P', p.pitcher, p.pitcherNo)
  }
  return changes
}

export function changeText(item) {
  const label = (p) => p.name + (p.no ? ' #' + p.no : '')
  return (
    (item.slot === 'P' ? '투수' : item.slot + '번 타자') + '  ' + label(item.from) + ' → ' + label(item.to)
  )
}

export function finalState(d) {
  const last = d.events.at(-1)
  if (!last) return { score: null, status: 'unknown', winner: null }
  const score = [last.away, last.home]
  // Repeated FINAL overlays do not delay the first reliable verdict.
  const label = d.graphics?.find(
    (g) =>
      g.field === 'final' &&
      g.confirmed >= last.confirmed &&
      g.at >= last.at &&
      !d.analysis?.vision?.events.some((e) => e.kind === 'pitch' && considered(e) && e.ms > g.at) &&
      d.spans.some(
        (s) =>
          s.kind === 'active' &&
          s.event === d.events.length - 1 &&
          s.start <= g.confirmed &&
          s.end >= g.confirmed
      )
  )
  const walkOff = !label && walkOffEvidence(d)
  if (walkOff)
    return {
      score: walkOff.rows.map((row) => row[9]),
      winner: 'home',
      status: d.endConfirmedByUser === true ? 'confirmed' : 'caption',
      captionMs: walkOff.known,
      walkOff
    }
  const status = d.endConfirmedByUser === true ? 'confirmed' : label ? 'caption' : 'open'
  const winner = status === 'open' || last.away === last.home ? null : last.away > last.home ? 'away' : 'home'
  return { score, status, winner, ...(label ? { captionMs: label.confirmed } : {}) }
}

// The intermission card can name the NEXT half. Establish which half
// ended using the player captions and the score on both sides. Compare
// hits with today's ledger without awarding any to an individual batter.
function inningTables(d, turns, plays) {
  const rows = new Map()
  for (const g of d.graphics ?? []) {
    if (g.field !== 'rhe') continue
    const totals = parseTotals(g.value)
    const i = upper(turns, 'start', g.at)
    const prev = turns[i - 1],
      next = turns[i]
    if (
      !totals ||
      !prev ||
      !next ||
      prev.end > g.at ||
      g.at - prev.end > 120000 ||
      next.start < g.end ||
      next.start - g.end > 240000 ||
      next.side !== opposite(prev.side) ||
      next.inning !== prev.inning + Number(prev.side === 'home')
    )
      continue
    const score = totals.map((r) => r[0])
    if (!same(prev.last.score, score) || !same(next.first.score, score)) continue
    const key = prev.inning * 2 + Number(prev.side === 'home')
    const prior = rows.get(key)
    if (prior) {
      if (!prior.totals.every((row, j) => same(row, totals[j]))) prior.conflict = true
      continue
    }
    const before = plays.filter((p) => p.ms < g.at)
    const ledgers = teams.map((side) => teamTotals(before, side))
    rows.set(key, {
      at: g.at,
      known: next.start,
      inning: prev.inning,
      side: prev.side,
      totals,
      attributed: ledgers.map((x) => x.hits ?? x.knownHits),
      pending: ledgers.map((x) => x.pendingHits ?? 0)
    })
  }
  return [...rows.values()]
}

// Read the broadcast totals independently of the edited scorebook. This
// counts what the recap and H column can explain, not official at-bats.
// In particular, a zero remainder says nothing about a walk versus an out.
export function reconcileBatting(turns, tables, corrected = false) {
  // Review can remove an inning card or invalidate a previous comparison.
  for (const t of turns) delete t.hitCheck
  const isHit = (code) => ['1B', '2B', '3B', 'HR'].includes(code)
  const intervals = []
  const byHalf = new Map(tables.map((r) => [2 * r.inning + Number(r.side === 'home'), r]))
  for (const row of tables) {
    if (corrected || row.conflict) continue
    const { side, inning } = row
    const j = Number(side === 'home')
    const k = 2 * inning + j
    const prior = byHalf.get(k - 1) ?? byHalf.get(k - 2)
    if (prior?.conflict || (!prior && inning !== 1)) continue
    const group = turns.filter((t) => t.side === side && t.inning === inning)
    if (
      group.length < 3 ||
      group.some(
        (t, i) =>
          !t.slot ||
          t.recap?.conflict ||
          (i > 0 && t.slot !== nextSlot(group[i - 1].slot)) ||
          t.end > row.at ||
          (prior && t.start < prior.at)
      )
    )
      continue
    const before = prior?.totals[j]?.[1] ?? 0
    const hits = row.totals[j][1] - before
    const errors = row.totals[1 - j][2] - (prior?.totals[1 - j]?.[2] ?? 0)
    const named = group.filter((t) => isHit(t.recap?.code))
    const unknown = group.filter((t) => !t.recap)
    const remaining = hits - named.length
    if (remaining < 0 || remaining > unknown.length || errors < 0) continue
    const candidates = unknown.filter(
      (t) =>
        t.transition?.outs === 0 &&
        t.transition.field &&
        (t.transition.after.bases || t.transition.code === 'HR')
    )
    const known = Math.max(
      row.known,
      ...group.map((t) => t.recap?.known ?? 0),
      ...candidates.map((t) => t.transition.known)
    )
    const match = {
      side,
      inning,
      at: row.at,
      known,
      hits,
      errors,
      captionHits: named.length,
      remaining,
      candidates: candidates.map((t) => ({ batter: t.batter, no: t.no, slot: t.slot, ms: t.transition.ms }))
    }
    intervals.push(match)
    for (const t of unknown) {
      if (!remaining) t.hitCheck = { at: row.at, known, hit: 0 }
      else if (candidates.includes(t)) {
        // A candidate is never awarded a single, extra bases or an RBI.
        // Keep all positive remainders at team level for review.
        t.hitCheck = { at: row.at, known, hit: null, remaining, errors }
      }
    }
  }
  const players = { away: new Map(), home: new Map() }
  for (const t of turns) {
    const key = JSON.stringify([t.slot, t.batter, t.no])
    const p = players[t.side].get(key) ?? {
      slot: t.slot,
      name: t.batter,
      no: t.no,
      turns: 0,
      recaps: 0,
      hits: 0,
      doubles: 0,
      triples: 0,
      hr: 0,
      walks: 0,
      so: 0,
      noFurtherHit: 0,
      unknown: 0
    }
    p.turns++
    if (t.recap && !t.recap.conflict) {
      const code = t.recap.code
      p.recaps++
      if (isHit(code)) p.hits++
      const field = { '2B': 'doubles', '3B': 'triples', HR: 'hr', BB: 'walks', K: 'so' }[code]
      if (field) p[field]++
    } else if (t.hitCheck?.hit === 0) p.noFurtherHit++
    else p.unknown++
    players[t.side].set(key, p)
  }
  return {
    intervals,
    ...Object.fromEntries(
      teams.map((side) => [side, [...players[side].values()].sort((a, b) => a.slot - b.slot)])
    )
  }
}

export function hitEvidenceText(row) {
  const title =
    row.inning +
    (row.side === 'home' ? '회말' : '회초') +
    ' · 교대 표 안타 ' +
    row.hits +
    '개 · 요약 자막 ' +
    row.captionHits +
    '개'
  if (!row.remaining) return title + ' · 추가 안타 없음'
  return (
    title +
    ' · 미배정 ' +
    row.remaining +
    '개' +
    (row.candidates.length
      ? ' · 타구 후 출루 후보 ' + row.candidates.map((t) => t.slot + '번 ' + t.batter).join(', ')
      : '')
  )
}

// Keep the continuous observations even when later evidence explains
// missing runs. Neither a time of scoring nor an individual RBI is inferred.
export function runSummary(d, tables) {
  const scores = { away: {}, home: {} }
  const last = d.events.at(-1)
  const gaps = []
  let reset = 0
  for (const [i, e] of d.events.entries()) {
    const prev = d.events[i - 1]
    if (e.type === 'corrected' && prev && (e.away < prev.away || e.home < prev.home)) {
      // A downward correction invalidates the earlier distribution.
      scores.away = {}
      scores.home = {}
      reset = i
    }
    if (i === reset || !prev) continue
    const changes = teams.filter((side) => e[side] !== prev[side])
    if (!changes.length) continue
    if (e.type !== 'score' || e.inning == null || e.inning !== prev.inning || changes.length !== 1) {
      gaps.push(e.confirmed)
      continue
    }
    const side = changes[0]
    const diff = e[side] - prev[side]
    if (diff < 1 || diff > 4) continue
    scores[side][e.inning] = (scores[side][e.inning] ?? 0) + diff
  }
  const remaining = {}
  for (const side of teams)
    remaining[side] = last ? last[side] - Object.values(scores[side]).reduce((a, b) => a + b, 0) : null
  const result = { scores, remaining, gaps }
  if (!last || d.events.some((e) => e.type === 'corrected')) return result
  const walkOff = walkOffEvidence(d)
  if (walkOff) {
    const recovered = [],
      byHalf = { away: {}, home: {} }
    for (const [j, side] of teams.entries()) {
      for (const [i, runs] of walkOff.rows[j].slice(0, 9).entries()) {
        byHalf[side][i + 1] = runs
        const add = runs - (scores[side][i + 1] ?? 0)
        if (add > 0) recovered.push({ side, inning: i + 1, runs: add })
      }
    }
    result.reconciled = {
      scores: byHalf,
      remaining: { away: 0, home: 0 },
      recovered,
      closingMs: walkOff.known
    }
    return result
  }
  tables ??= d.graphics?.some((g) => g.field === 'rhe') ? deriveGame(d).tables : []
  if (!tables.length) return result
  const recovered = []
  const initial = d.events[0]
  const byHalf = { away: { ...scores.away }, home: { ...scores.home } }
  const left = { ...remaining }
  for (const [j, side] of teams.entries()) {
    const cumulative = new Map()
    if (initial.inning === 1 && initial[side] === 0) cumulative.set(0, 0)
    for (const row of tables) {
      if (row.conflict) continue
      const inning = row.inning - Number(side === 'home' && row.side === 'away')
      const end = row.totals[j][0]
      if (cumulative.has(inning) && cumulative.get(inning) !== end) cumulative.set(inning, null)
      else cumulative.set(inning, end)
    }
    for (const [inning, now] of cumulative) {
      const before = cumulative.get(inning - 1)
      if (now == null || before == null || now < before || now > last[side]) continue
      const runs = now - before
      const add = runs - (scores[side][inning] ?? 0)
      if (add < 0 || add > left[side]) continue
      if (add > 0) recovered.push({ side, inning, runs: add })
      byHalf[side][inning] = runs
      left[side] -= add
    }
  }
  result.reconciled = { scores: byHalf, remaining: left, recovered }
  return result
}

export function outcomeText(d, final = finalState(d)) {
  if (final.status === 'unknown') return '점수 미확인'
  if (final.status === 'open') return '마지막 확인 점수 · 경기 종료 미확인'
  const team = final.winner && d.teams?.[final.winner]
  const message = final.winner
    ? (team || (final.winner === 'away' ? '원정팀' : '홈팀')) + ' 승리'
    : '동점 종료'
  if (final.walkOff)
    return (
      message +
      (final.status === 'confirmed' ? ' · 직접 확인' : ' 추정') +
      ' · 9회말 끝내기 장면과 종료 이닝표 대조'
    )
  return message + (final.status === 'confirmed' ? ' · 직접 확인' : ' 추정 · 중계 종료 자막 기준')
}

export function groupStatus(group) {
  return group.record
    ? '직접 기록'
    : group.held
      ? '집계 보류'
      : group.automatic
        ? '자막 잠정'
        : group.last.conflicts.length
          ? '충돌 검토'
          : group.last.continued
            ? '타석 계속'
            : '검토 필요'
}

export function observedPlayers(game, side) {
  const rows = new Map()
  function count(pitch, role, name, no, slot) {
    if (!name) return
    const key = JSON.stringify([role, name, no])
    const row = rows.get(key) ?? {
      role,
      name,
      no,
      slot,
      pitches: 0,
      balls: 0,
      swings: 0,
      bunts: 0,
      contact: 0
    }
    row.pitches++
    if (pitch.linked?.missing.includes(role)) row.linked = (row.linked ?? 0) + 1
    if (pitch.actions[0].ball.length) row.balls++
    const swung = pitch.actions.some((e) => e.kind === 'swing')
    const bunt = pitch.actions.some((e) => e.kind === 'bunt')
    if (swung) row.swings++
    if (bunt) row.bunts++
    if (pitch.actions.some((e) => e.kind === 'contact')) row.contact++
    if (role === 'batter')
      row.departures =
        (row.departures ?? 0) +
        Number(
          (swung || bunt) && pitch.actions.some((e) => e.kind === 'run' && e.signals.includes('batterRun'))
        )
    rows.set(key, row)
  }
  for (const group of game.groups)
    for (const p of group.pitches) {
      const id = p.linked ?? p.identity
      if (!p.linked && (!p.prior.side || p.prior.side !== id.side)) continue
      if (id.side === side) {
        if (!id.ambiguous && !id.fromSlot && !id.fromNumber) count(p, 'batter', id.batter, id.no, id.slot)
      } else if (id.pitcher && !id.pitcherAmbiguous && !id.pitcherFromNumber)
        count(p, 'pitcher', id.pitcher, id.pitcherNo, null)
    }
  return [...rows.values()]
}

// The linked scorebook stays outside the video totals. A player with no
// credited turn has no line on the video side, even if pitches were seen.
export function playerCheck(d, game, side) {
  const comparison = d.analysis?.comparison
  const box = comparison?.box
  if (!box) return
  const observed = observedPlayers(game, side)
  const stats = playerStats(game.combined, side, d.analysis.lineup)
  const team = comparison.game[side]
  const same = (p, q) => p.name === q.name && p.no === q.no
  const rows = (which, role, columns) =>
    box[which]
      .filter((p) => p.team === team)
      .map((book) => {
        const matches = stats[which].filter((row) => same(row, book))
        const recorded = matches.length === 1 ? matches[0] : null
        const movement = observed.find((m) => m.role === role && same(book, m))
        const different = recorded ? columns.filter((key) => book[key] !== recorded[key]) : []
        const tally =
          role === 'pitcher' &&
          game.tallies?.findLast((r) => r.side === side && r.pitcher === book.name && r.pitcherNo === book.no)
        return {
          book,
          recorded,
          observed: movement?.pitches ?? 0,
          different,
          ...(tally ? { lastTally: tally.value, tallyKnown: tally.known } : {})
        }
      })
  return {
    batters: rows('batters', 'batter', ['ab', 'hits', 'hr', 'rbi', 'bbh', 'so']),
    pitchers: rows('pitchers', 'pitcher', ['bf', 'hits', 'bbh', 'so'])
  }
}

// A compact, reproducible summary for non-UI consumers. Coordinates remain
// in the original vision events, referenced by ID, and are never duplicated.
// Manual plays can suppress an automatic group or replace the name of a
// player. Rebuild the broadcast-only view on an unedited ledger in that case.
export function broadcastProjection(d, game = deriveGame(d)) {
  if (!game.turns.length) return {}
  const raw = game.plays.length
    ? deriveGame({ ...d, analysis: { ...d.analysis, plays: [], revisions: [], comparison: undefined } })
    : game
  const box = projectBox(raw)
  return { box, reviews: turnReviews(d, raw, box) }
}

export function videoBox(d, game = deriveGame(d)) {
  return broadcastProjection(d, game).box
}

export function scorecard(d, game = deriveGame(d)) {
  const final = finalState(d)
  const { box, reviews } = broadcastProjection(d, game)
  const totals = (plays) => ({
    pa: plays.filter(isAppearance).length,
    scoring: scoringPlays(plays),
    away: playerStats(plays, 'away', d.analysis?.lineup),
    home: playerStats(plays, 'home', d.analysis?.lineup),
    teams: { away: teamTotals(plays, 'away'), home: teamTotals(plays, 'home') }
  })
  return {
    version: 1,
    final,
    quality: pitchQuality(d, game),
    description: outcomeText(d, final),
    runs: runSummary(d, game.tables),
    ...(game.tables?.length ? { tables: game.tables } : {}),
    confirmed: totals(game.plays),
    provisional: totals(game.combined),
    captions: game.auto,
    ...(game.jerseys?.length ? { jerseys: game.jerseys } : {}),
    ...(game.batterJerseys?.length ? { batterJerseys: game.batterJerseys } : {}),
    ...(game.fieldJerseys?.length ? { fieldJerseys: game.fieldJerseys } : {}),
    ...(game.departures?.length ? { departures: game.departures } : {}),
    ...(game.freeBases?.length ? { freeBases: game.freeBases } : {}),
    ...(game.orderGaps?.length ? { orderGaps: game.orderGaps } : {}),
    ...(game.gapTurns?.length ? { gapTurns: game.gapTurns } : {}),
    ...(game.finishes?.length ? { finishes: game.finishes } : {}),
    ...(game.speeds?.length ? { speeds: game.speeds } : {}),
    ...(game.banners?.length ? { banners: game.banners } : {}),
    ...(game.zoneMarks?.length ? { zoneMarks: game.zoneMarks } : {}),
    ...(game.lastBalls?.length ? { lastBalls: game.lastBalls } : {}),
    ...(game.zoneCalls?.length ? { zoneCalls: game.zoneCalls } : {}),
    ...(game.tallies?.length ? { tallies: game.tallies } : {}),
    ...(game.estimates?.length ? { estimates: game.estimates } : {}),
    ...(game.advances?.length ? { advances: game.advances } : {}),
    ...(game.pitchCounts?.length ? { pitchCounts: game.pitchCounts } : {}),
    ...(game.countCorrections?.length ? { countCorrections: game.countCorrections } : {}),
    ...(game.runPaths?.length ? { runPaths: game.runPaths } : {}),
    ...(game.turns.length ? { battingEvidence: game.battingEvidence } : {}),
    ...(box ? { videoBox: box } : {}),
    ...(reviews?.length ? { turnReviews: reviews } : {}),
    turns: game.turns,
    plateLog: plateLog(d, game),
    field: game.field,
    personnel: game.personnel,
    movements: { away: observedPlayers(game, 'away'), home: observedPlayers(game, 'home') },
    ...(game.matches.length ? { matches: game.matches } : {}),
    ...(d.analysis?.comparison?.plateTargets ? { bookCheck: compareBook(d.analysis.comparison, game) } : {}),
    ...(d.analysis?.comparison?.box
      ? {
          playerCheck: {
            away: playerCheck(d, game, 'away'),
            home: playerCheck(d, game, 'home')
          }
        }
      : {}),
    appearances: game.groups.map((g) => ({
      start: g.start,
      ms: g.ms,
      status: groupStatus(g),
      ...(g.recap ? { recap: g.recap } : {}),
      recordMs: g.record?.ms ?? null,
      draft: g.draft,
      pitches: g.pitches.map((p) => ({
        pitchId: p.id,
        ms: p.ms,
        known: p.known,
        actions: p.actions.map((e) => e.id),
        before: p.prior,
        after: p.after,
        ...(p.linked ? { linked: p.linked } : {}),
        title: p.title,
        conflicts: p.conflicts
      }))
    }))
  }
}

export function withScorecard(d) {
  if (!d.game) {
    for (const e of d.analysis?.vision?.events ?? []) d.sourceMs = Math.max(d.sourceMs, e.confirmed)
    d.sourceMs = Math.max(d.sourceMs, d.analysis?.vision?.losses?.at(-1)?.ms ?? 0)
    d.scorecard = scorecard(d)
  }
  return d
}
