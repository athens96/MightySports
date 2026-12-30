import {
  actionLabel,
  considered,
  fieldSequence,
  pitchSequences,
  previewChildren,
  timeParents,
  visibleThrow,
  measuredPoints
} from './observations.mjs'
import { latest } from './time-index.mjs'
import { eventNames, states } from './record.mjs'
import { graphicFields, occupied, recapCodes, opposite } from './lineup.mjs'
import { jerseyLabel } from './jersey-check.mjs'
import { orderGapText } from './batting-order.mjs'
import { gapDescription } from './batter-jersey.mjs'
import { traceText } from './run-trace.mjs'
import { projectBox, hitCandidateText, rbiCandidateText, turnReviews } from './video-box.mjs'
import { countDescription, reversalDescription } from './pitch-counts.mjs'
import {
  changeText,
  finalState,
  deriveGame,
  indexReport,
  isAppearance,
  playerFilter,
  connectionText,
  hitEvidenceText
} from './game.mjs'
import { outcomes, playerStats, hitCount, stealText, stealAttempt } from './scoring.mjs'
import { fieldText } from './field-plays.mjs'
import { viewText } from './follow.mjs'
import { advanceText } from './advances.mjs'
import { pitchNames, speedText } from './pitch-caption.mjs'
import { pitchSpeedText } from './pitch-speeds.mjs'
import { finishText, recoveryTally } from './finish-checks.mjs'
import { departureText } from './departure-checks.mjs'
import { freeBaseText } from './free-base.mjs'
import { zoneCaption, callText } from './zone-call.mjs'
import { tallyText, followTallyText } from './pitch-tally.mjs'
import { lossText } from './frame-intake.mjs'
import { parseSeason, seasonText, seasonChangeText } from './season-card.mjs'
import { boardScanText } from './auto-board.mjs'

function caption(g) {
  switch (g.field) {
    case 'side':
      return g.value === 'away' ? '초' : '말'
    case 'bases':
      return occupied(g.value)
    case 'call':
      return '결과 자막 · ' + outcomes[g.value]
    case 'recap':
      return (
        '이전 타석 요약 · ' +
        recapCodes(g.value)
          .map((c) => outcomes[c])
          .join(' / ')
      )
    case 'mph':
    case 'kmh':
      return '구속 자막 · ' + speedText({ value: g.value, unit: g.field })
    case 'pitchType':
      return '구종 자막 · ' + pitchNames[g.value]
    case 'pitchTally':
      return '투구 수 자막 · ' + g.value + '구'
    case 'season':
      return '시즌 누적 · ' + seasonText(parseSeason(g.value))
    case 'rhe': {
      const [away, home] = g.value.split(',')
      return '득점 / 안타 / 실책 · 원정 ' + away + ' · 홈 ' + home
    }
    case 'linescore': {
      const [away, home] = g.value.split(',').map((row) => row.split('/')[9])
      return '종료 이닝표 · 원정 ' + away + ' · 홈 ' + home + ' · 9회 합계 일치'
    }
    case 'final':
      return '종료 자막 감지'
    case 'slot':
      return g.value + '번 타자'
    default:
      return graphicFields[g.field] + ' ' + g.value
  }
}
const result = (p) =>
  stealText(p) ? p.batter + ' 타석 · ' + stealText(p) : p.batter + ' ' + outcomes[p.code]
const key = (p) => JSON.stringify(p)
const replaces = (a, p) => isAppearance(p) && p.ms >= (a.from ?? a.at) && p.ms < a.until

// Revision order matters even when a paused reviewer edits a play twice at
// the same source time. Resolve by step, not by timestamp alone. The corrected
// view may update an existing plate appearance, never introduce a later one.
export function collectionStats(d, frames) {
  const edits = []
  for (const [step, frame] of frames.entries())
    for (const item of frame.items) if (item.automatic || item.revision) edits.push({ step, item })
  function at(index, corrected = false) {
    const saved = new Map(),
      captions = []
    const known = frames[index]?.known
    let amendedAt
    for (const { step, item } of edits) {
      const later = step > index
      if (later && !corrected) break
      if (item.automatic) {
        if (!later) captions.push(item)
        continue
      }
      const { previous, play } = item.revision
      const replacesSaved = previous && saved.delete(key(previous))
      if (later) {
        const replacesCaption = play && play.ms <= known && captions.some((c) => replaces(c, play))
        if (!replacesSaved && !replacesCaption) continue
        amendedAt = item.known
      }
      if (play && play.ms <= known) saved.set(key(play), play)
    }
    const direct = [...saved.values()]
    const auto = captions.filter((c) => !direct.some((p) => replaces(c, p))).map((c) => c.automatic)
    const plays = [...direct, ...auto].sort((a, b) => a.ms - b.ms)
    const rows = []
    for (const side of ['away', 'home']) {
      const team = d.teams?.[side] || (side === 'away' ? '원정' : '홈')
      const stats = playerStats(plays, side, d.analysis?.lineup)
      const label = (p) => p.name + (p.no ? ' #' + p.no : '')
      for (const b of stats.batters) {
        const tokens = [
          b.pa && b.pa + '타석 ' + b.ab + '타수 ' + (b.pendingHits ? '안타 ' + hitCount(b) : b.hits + '안타'),
          b.doubles && '2루타 ' + b.doubles,
          b.triples && '3루타 ' + b.triples,
          b.hr && '홈런 ' + b.hr,
          b.bbh && '4사구 ' + b.bbh,
          b.so && '삼진 ' + b.so,
          b.reachedOnError && '실책 출루 ' + b.reachedOnError,
          b.runs && b.runs + '득점',
          b.stolenBases && b.stolenBases + '도루',
          b.caughtStealing && '도루 실패 ' + b.caughtStealing + '회',
          b.rbi != null && b.rbi + '타점'
        ]
        rows.push([
          team,
          b.slot ? b.slot + '번 타자' : b.role || '타자',
          label(b),
          tokens.filter(Boolean).join(' · ')
        ])
      }
      for (const p of stats.pitchers)
        rows.push([
          team,
          '투수',
          label(p),
          [
            p.bf + '타자',
            p.pendingHits ? '피안타 ' + hitCount(p) : p.hits + '피안타',
            p.so + '탈삼진',
            p.bbh && '4사구 ' + p.bbh,
            p.wp && '폭투 ' + p.wp
          ]
            .filter(Boolean)
            .join(' · ')
        ])
    }
    return { rows, checked: direct.filter(isAppearance).length, auto: auto.length, amendedAt }
  }
  return { available: !!edits.length, canCorrect: edits.some((x) => x.item.revision), at }
}

// Show the incoming ball before the separate outgoing path, provided the
// pitch is already present in this step's time-limited group.
export function clipStart(group, selected) {
  const at = selected.bat?.[0]?.ms ?? selected.ball[0]?.ms ?? selected.player[0]?.ms ?? selected.startMs
  if (selected.kind === 'baseSignal') {
    const lane = group.find((e) => e.id === selected.approachId && e.shotStart === selected.shotStart)
    return lane ? Math.min(at, Math.max(lane.startMs, selected.endMs - 2200)) : at
  }
  if (selected.kind !== 'contact' && selected.kind !== 'bunt') return at
  const pitch = group.find((e) => e.kind === 'pitch' && e.id === selected.related)
  const first = pitch?.ball[0]?.ms
  if (first == null || first > at || at - first > 1450 || first < selected.shotStart) return at
  return first
}

// An action may have been observed earlier but confirmed only after several
// frames. Never reveal the rest of a pitch by following its ID into the future.
export function collectionMotions(d, frames) {
  const events = frames
    .flatMap((frame) => frame.items.map((item) => item.action).filter(Boolean))
    .filter(considered)
    .sort((a, b) => a.ms - b.ms || a.id - b.id)
  const groups = pitchSequences({ events })
  const { stops, blocked } = indexReport(d)
  const walks = new Map()
  for (const frame of frames)
    for (const item of frame.items) if (item.walkPitch) walks.set(item.walkPitch.id, frame)
  const late = new Map()
  for (const frame of frames)
    for (const item of frame.items) if (item.tailPitch) late.set(item.tailPitch.id, frame)
  const confirmed = new Map()
  for (const frame of frames)
    for (const { action: e } of frame.items)
      if (
        e &&
        [
          'pitch',
          'swing',
          'bunt',
          'contact',
          'flight',
          'run',
          'stance',
          'baseSignal',
          'walk',
          'throw',
          'return',
          'finish'
        ].includes(e.kind) &&
        considered(e) &&
        (e.ball.length || e.player.length)
      )
        confirmed.set(e.id, frame)
  // Several players may finish on the same camera cut. Keep their
  // shared replay anchored to the route selected for this review.
  function reviewAction(frame) {
    const review = frame.items.find((i) => i.turnReview)?.turnReview
    return review && frame.items.find((i) => i.action?.id === review.actionId)
  }
  function choices(frame) {
    const options = new Map()
    const walking = frame.items.find((i) => i.walkPitch)?.walkPitch
    const extension = frame.items.findLast((i) => i.tailPitch)?.tailPitch
    if (walking)
      options.set(frame, {
        id: -walking.id,
        ms: walking.batterWalk[0].ms,
        source: frame,
        label: '타석을 가로지르는 이동'
      })
    else if (extension)
      options.set(frame, { id: extension.id, source: frame, ms: extension.ms, label: '투구 후 자세' })
    const focus = reviewAction(frame)
    const current = focus ?? frame.items.findLast((i) => i.action)
    if (current && !extension && !walking)
      options.set(frame, {
        id: current.action.id,
        source: frame,
        ms: current.action.ms,
        label: focus
          ? frame.items.find((i) => i.turnReview).turnReview.label
          : frame.items.some((i) => i.departure?.pitchId === current.action.id)
            ? '다음 타자 · 유니폼 대조'
            : frame.items.some((i) => i.countEvidence?.nextId === current.action.id)
              ? '확인에 쓴 다음 투구'
              : '현재 동작'
      })
    function include(id, label) {
      const after = late.get(id)
      const source =
        after &&
        after.known <= frame.known &&
        frame.items.some((i) => i.jersey?.followThrough && i.evidenceId === id)
          ? after
          : confirmed.get(id)
      if (!source || source.known >= frame.known || options.has(source)) return
      const item =
        source === after
          ? { action: after.items.find((i) => i.tailPitch?.id === id).tailPitch }
          : source.items.find((i) => i.action?.id === id)
      if (!item) return
      options.set(source, {
        id,
        source,
        ms: item.action.ms,
        label:
          item.action.kind === 'finish'
            ? '전환 뒤 세 선수의 자세'
            : (label ?? item.participants?.batter ?? '근거 투구')
      })
    }
    for (const item of frame.items) {
      if (item.action?.kind === 'baseSignal' && considered(item.action)) {
        include(item.action.approachId, '앞선 1루 접근')
        include(item.action.related, '연결된 투구')
      }
      if (item.baseMove) {
        const { route, candidate } = item.baseMove
        include(route.replayId, route.to + '루 접근과 주변 선수')
        if (route.replayId !== route.movementId) include(route.movementId, route.to + '루 접근')
        else include(route.otherId, route.to + '루 곁 선수')
        if (candidate) include(candidate.pitchId, candidate.batter + ' 출루 후보')
      }
      if (item.preview) include(item.preview.early, '정정 전 예고 투구')
      if (item.departure) {
        include(item.departure.jersey.actionId, '이동 선수 #' + item.departure.no)
        include(item.departure.pitchId, '다음 타자 · 유니폼 대조')
      }
      if (item.freeBase) include(item.freeBase.runId, '1루 점유 변화 때 선수 이동')
      if (item.turnReview?.swingId) {
        const r = item.turnReview
        include(r.actionId, r.label)
        include(r.pitchId, '앞선 투구')
        include(r.swingId, '스윙 동작')
      }
      const walkId = item.gapTurn?.previousReturn?.pitchId ?? item.crossingId
      const cross = walks.get(walkId)
      if (cross && cross.known < frame.known && !options.has(cross))
        options.set(cross, {
          id: -walkId,
          ms: cross.items.find((i) => i.walkPitch).walkPitch.batterWalk[0].ms,
          source: cross,
          label: '직전 타자 · 타석을 가로지르는 이동'
        })
      const previous = item.gapTurn?.previousReturn
      if (previous) {
        include(previous.pitchId, '직전 타자 · 2스트라이크 투구')
        if (previous.swingId) include(previous.swingId, '직전 타자 · 스윙')
        include(previous.id, '직전 타자 · 홈 송구 후보')
      }
      if (item.walkOff) {
        include(item.walkOff.play.ball, '마지막 야수 화면 · 공')
        include(item.walkOff.play.run, '마지막 야수 화면 · 선수 이동')
        if (item.walkOff.play.pitch) include(item.walkOff.play.pitch, '마지막 투구')
      }
      const row = item.runPath
      if (row?.jersey) include(row.jersey.actionId, '이동 선수 #' + row.jersey.no + ' · 재방송 가능')
      if (row)
        include(
          row.pitchId,
          row.inning + (row.side === 'home' ? '회말 ' : '회초 ') + row.batter + ' 타석 득점'
        )
    }
    for (let i = frame.items.length - 1; i >= 0; i--) {
      const item = frame.items[i]
      include(
        item.evidenceId,
        item.countEvidence
          ? item.countEvidence.foul
            ? '파울 후보 투구'
            : '카운트에 연결한 투구'
          : item.tally
            ? '투구 수 대조 · ' + item.tally.pitcher
            : item.hitCandidate
              ? item.hitCandidate.batter + ' 안타 후보'
              : (item.automatic?.batter ?? item.participants?.batter)
      )
      if (item.countEvidence?.nextId) include(item.countEvidence.nextId, '확인에 쓴 다음 투구')
    }
    for (const item of frame.items)
      for (const scorer of item.runPath?.scored ?? [])
        if (scorer?.pitchId) include(scorer.pitchId, scorer.batter + ' 출루')
    // Swing verification and an outgoing ball can finish on separate frames.
    // Offer the exact observation used by the count, after both deliveries.
    for (const { countEvidence: r } of frame.items) {
      if (!r || !['swing', 'contact'].includes(r.evidence)) continue
      for (const e of groups.get(r.pitchId) ?? []) {
        if (e.kind === 'contact' && r.evidence === 'contact')
          include(e.id, '타구 후보 · 공 ' + e.ball.length + '점')
      }
      for (const e of groups.get(r.pitchId) ?? []) if (e.kind === 'swing') include(e.id, '스윙 동작')
    }
    return [...options.values()]
  }
  return {
    available:
      events.some((e) => e.ball.length || e.player.length) ||
      frames.some((f) => f.items.some((i) => i.action && visibleThrow(i.action))),
    choices,
    // A later caption can point back to the frame at which a pitch was
    // confirmed. Never append movement to a later batter or across a break.
    source(frame, id) {
      const list = choices(frame)
      return (list.find((o) => o.id === id) ?? list[0])?.source ?? frame
    },
    at({ items, known }) {
      const extension =
        items.find((i) => i.walkPitch)?.walkPitch ?? items.findLast((i) => i.tailPitch)?.tailPitch
      const e =
        extension ??
        reviewAction({ items })?.action ??
        items.findLast(
          (item) =>
            item.action &&
            (considered(item.action) || visibleThrow(item.action)) &&
            (item.action.ball.length || item.action.player.length)
        )?.action
      if (!e) return []
      const stop = latest(stops, 'start', known)
      const stopped = (a) => stop && stop.end > a.startMs && (stop.start > a.endMs || blocked(a))
      if (stopped(e)) return []
      if (visibleThrow(e) && !considered(e)) return e.confirmed <= known ? [e] : []
      const pitch = groups.get(e.kind === 'pitch' ? e.id : e.related)
      const group = pitch ?? fieldSequence(e, events)
      return (group.length ? group : [e])
        .filter((a) => a.confirmed <= known && !stopped(a))
        .map((a) => (extension && a.id === extension.id ? extension : a))
    }
  }
}

export const collectionScopes = {
  all: '모든 단계',
  pitches: '투구',
  swings: '스윙',
  bunts: '번트 자세',
  contacts: '타구 후보',
  returns: '투구 뒤 홈 송구 후보',
  crossings: '타석을 가로지르는 이동',
  timeSignals: '주심 타임 신호 의심',
  baseSignals: '1루심 추정 동작',
  countLinks: '투구별 볼·스트라이크',
  fouls: '파울 후보',
  jerseys: '투수 등번호',
  batterJerseys: '타자 등번호',
  fieldJerseys: '이동 선수 등번호',
  departures: '중계 복귀 뒤 바뀐 타자',
  freeBases: '투구 미관측 · 1루 점유 추가',
  turnReviews: '결과 미확인 타석 · 영상 근거',
  gapTurns: '이름 자막이 없는 타석 후보',
  orderGaps: '타순 공백',
  previews: '예고 중복 정정',
  banners: '판정 자막',
  zones: '중계 투구 위치',
  lastBalls: '존과 마지막 공 위치',
  zoneChecks: '존 위치와 볼·스트라이크 대조',
  speeds: '투구별 구속·구종',
  finishes: '마무리 자세 · 투구 미집계',
  tallies: '투수별 투구 수 대조',
  tallyChecks: '투구 수 차이·카운트 대조',
  scoring: '득점자 후보',
  drives: '타점 후보',
  hits: '안타 후보 대조',
  paths: '공 경로',
  field: '주루·수비',
  movement: '베이스 접근·이동 중 공·유니폼',
  baseMoves: '주루 동작과 주자 표시 대조',
  turns: '타석 전후 비교',
  plays: '기록·정정',
  steals: '도루·도루 실패',
  scores: '점수 변화',
  drops: '프레임 누락'
}

// Each view is a set of indices in the complete collection. Stats and 3D
// evidence are still resolved at the original step, including same-time edits.
export function collectionStops(frames) {
  const all = [],
    pitches = [],
    countLinks = [],
    fouls = [],
    swings = [],
    bunts = [],
    contacts = [],
    returns = [],
    crossings = [],
    timeSignals = [],
    baseSignals = [],
    jerseys = [],
    batterJerseys = [],
    fieldJerseys = [],
    departures = [],
    freeBases = [],
    turnReviews = [],
    gapTurns = [],
    orderGaps = [],
    previews = [],
    banners = [],
    zones = [],
    lastBalls = [],
    zoneChecks = [],
    speeds = [],
    finishes = [],
    tallies = [],
    tallyChecks = [],
    scoring = [],
    drives = [],
    hits = [],
    paths = [],
    field = [],
    movement = [],
    baseMoves = [],
    plays = [],
    steals = [],
    drops = [],
    scores = [],
    turns = []
  let score
  for (const [i, frame] of frames.entries()) {
    all.push(i)
    const items = frame.items
    if (items.some(({ action: a }) => a?.kind === 'pitch' && considered(a))) pitches.push(i)
    if (items.some(({ action: a }) => a?.kind === 'swing' && considered(a))) swings.push(i)
    if (items.some(({ action: a }) => a?.kind === 'bunt' && considered(a))) bunts.push(i)
    if (items.some(({ action: a }) => a?.kind === 'contact' && considered(a))) contacts.push(i)
    if (items.some(({ action: a }) => a?.kind === 'return' && considered(a))) returns.push(i)
    if (items.some((i) => i.walkPitch)) crossings.push(i)
    if (items.some(({ action }) => action && visibleThrow(action))) timeSignals.push(i)
    if (items.some(({ action }) => action?.kind === 'baseSignal' && considered(action))) baseSignals.push(i)
    if (items.some((i) => i.countEvidence)) countLinks.push(i)
    if (items.some((i) => i.frameLoss)) drops.push(i)
    if (items.some((i) => i.countEvidence?.foul)) fouls.push(i)
    if (items.some((item) => item.jersey && !item.jersey.role)) jerseys.push(i)
    if (items.some((item) => item.jersey?.role === 'batter')) batterJerseys.push(i)
    if (items.some((item) => item.jersey?.role === 'field')) fieldJerseys.push(i)
    if (items.some((item) => item.departure)) departures.push(i)
    if (items.some((item) => item.freeBase)) freeBases.push(i)
    if (items.some((item) => item.turnReview)) turnReviews.push(i)
    if (items.some((item) => item.gapTurn)) gapTurns.push(i)
    if (items.some((item) => item.orderGap)) orderGaps.push(i)
    if (items.some((item) => item.preview)) previews.push(i)
    if (items.some((item) => item.banner)) banners.push(i)
    if (items.some((item) => item.zoneMark)) zones.push(i)
    if (items.some((item) => item.lastBall)) lastBalls.push(i)
    if (items.some((item) => item.zoneCall)) zoneChecks.push(i)
    if (items.some((item) => item.speed)) speeds.push(i)
    if (
      items.some(
        (item) =>
          item.finishId || (item.action?.kind === 'finish' && !item.action.related && considered(item.action))
      )
    )
      finishes.push(i)
    if (items.some((item) => item.tally)) tallies.push(i)
    if (
      items.some((item) => item.followTally || ['check', 'uncertain', 'revised'].includes(item.tally?.status))
    )
      tallyChecks.push(i)
    if (items.some((item) => item.runPath)) scoring.push(i)
    if (items.some((item) => item.rbiCandidate)) drives.push(i)
    if (items.some((item) => item.hitCandidate)) hits.push(i)
    if (items.some(({ action: a }) => a?.ball.length && considered(a))) paths.push(i)
    if (
      items.some(
        ({ action: a, scene, kind }) =>
          scene ||
          kind === '주자 변화' ||
          (a &&
            considered(a) &&
            (['run', 'stance', 'throw', 'baseSignal'].includes(a.kind) ||
              (a.kind === 'flight' && ['running', 'field'].includes(a.view))))
      )
    )
      field.push(i)
    if (items.some((item) => item.scene)) movement.push(i)
    if (items.some((item) => item.baseMove)) baseMoves.push(i)
    if (items.some((x) => x.automatic || x.revision)) plays.push(i)
    if (
      items.some(({ revision, automatic }) =>
        [revision?.play, revision?.previous, automatic].some((p) => stealAttempt(p?.code))
      )
    )
      steals.push(i)
    if (
      items.some(
        (x) =>
          x.kind === '자막 연결' ||
          x.kind === '영상 추정' ||
          x.kind === '타석 비교' ||
          x.kind === '안타 대조' ||
          x.kind === '시즌 대조' ||
          x.kind === '타자명 정정' ||
          x.kind === '이전 타석' ||
          (x.from != null && x.automatic)
      )
    )
      turns.push(i)
    const board = frame.board.score
    if (board) {
      if (score && (score[0] !== board[0] || score[1] !== board[1])) scores.push(i)
      score = board
    }
  }
  return {
    all,
    pitches,
    swings,
    bunts,
    contacts,
    returns,
    crossings,
    timeSignals,
    baseSignals,
    countLinks,
    fouls,
    jerseys,
    batterJerseys,
    fieldJerseys,
    departures,
    freeBases,
    turnReviews,
    gapTurns,
    orderGaps,
    previews,
    banners,
    zones,
    lastBalls,
    zoneChecks,
    speeds,
    finishes,
    tallies,
    tallyChecks,
    scoring,
    drives,
    hits,
    paths,
    field,
    movement,
    baseMoves,
    plays,
    steals,
    drops,
    scores,
    turns
  }
}

// Also embedded in offline reports. Never advance to a later event, even
// when a filter is active. A tie includes every revision known by that time.
export function seekCollection(text, frames, end, parse, move) {
  const ms = parse(text.trim())
  if (ms == null) return '초 또는 시:분:초 형식으로 입력하세요. 소수점 셋째 자리까지 사용할 수 있습니다.'
  if (ms > end) return '기록 범위를 벗어난 시각입니다.'
  const i = frames.findLastIndex((f) => f.known <= ms)
  if (i < 0) return '이 시각까지 선택한 조건에 해당하는 단계가 없습니다.'
  move(i)
  return ''
}

// An identity belongs to the step on which it was known. A later name
// caption adds its own step, without naming earlier unidentified frames.
export function collectionMenu(d, frames) {
  const stops = collectionStops(frames)
  const players = new Map()
  function add(i, side, role, name, no, slot) {
    if (!name || !['away', 'home'].includes(side)) return
    const id = playerFilter(side, { name, no }, role === 'pitcher')
    if (!players.has(id)) players.set(id, { id, side, role, name, no, slot, indices: [] })
    const { indices } = players.get(id)
    if (indices.at(-1) !== i) indices.push(i)
  }
  function record(i, p) {
    if (!p?.side) return
    if (!p.ambiguous && !p.fromSlot && !p.fromNumber) add(i, p.side, 'batter', p.batter, p.no, p.slot)
    if (!p.pitcherAmbiguous && !p.pitcherFromNumber)
      add(i, opposite(p.side), 'pitcher', p.pitcher, p.pitcherNo)
  }
  for (const [i, f] of frames.entries()) {
    for (const item of f.items) {
      for (const runner of item.runPath?.scored ?? []) record(i, runner)
      record(i, item.baseMove?.candidate)
      record(i, item.participants)
      record(i, item.automatic)
      record(i, item.revision?.previous)
      record(i, item.revision?.play)
    }
  }
  const labels = { ...collectionScopes }
  const roster = [...players.values()].sort(
    (a, b) =>
      a.side.localeCompare(b.side) ||
      a.role.localeCompare(b.role) ||
      (a.slot ?? 10) - (b.slot ?? 10) ||
      a.name.localeCompare(b.name)
  )
  for (const p of roster) {
    stops[p.id] = p.indices
    const team = d.teams?.[p.side] || (p.side === 'away' ? '원정' : '홈')
    const role = p.role === 'pitcher' ? '등판' : p.slot ? p.slot + '번 타석' : '타석'
    labels[p.id] = [team, role, p.name, p.no && '#' + p.no].filter(Boolean).join(' · ')
  }
  return { labels, stops }
}

// Group observations confirmed at the same time so there is no fictitious order
// between the labels, lamps and score of one video frame.
export function collection(d) {
  const items = []
  const add = (known, at, kind, text, extra = {}) => items.push({ known, at, kind, text, ...extra })
  const idx = indexReport(d)
  const scan = d.analysis?.boardScan
  if (scan?.layout) add(scan.at, scan.at, '점수판', boardScanText(scan))
  for (const e of d.events) add(e.confirmed, e.at, '점수판', eventNames[e.type] + ' ' + e.away + '–' + e.home)
  for (const c of d.counts) add(c.confirmed, c.at ?? c.confirmed, '카운트', 'B·S·O ' + c.values.join('·'))
  for (const r of d.analysis?.vision?.losses ?? [])
    add(r.ms, r.start, '프레임 누락', lossText(r), { frameLoss: r })
  for (const s of d.spans) {
    if (!['active', 'pending', 'visual'].includes(s.kind)) add(s.start, s.start, '판독 중단', states[s.kind])
    if (
      s.kind === 'active' &&
      d.events[s.event]?.confirmed < s.start &&
      d.counts[s.countIndex]?.confirmed !== s.start
    ) {
      add(s.start, s.start, '판독', s.countIndex == null ? '점수 확인 · 카운트 대기' : '점수판 다시 확인')
    }
  }
  const final = finalState(d)
  for (const g of d.graphics ?? []) {
    if (g.field === 'final' && !final.walkOff && g.confirmed === final.captionMs) {
      const team = d.teams?.[final.winner] || (final.winner === 'home' ? '홈팀' : '원정팀')
      const result = final.winner ? team + ' 승리 추정' : '동점 종료 추정'
      add(g.confirmed, g.at, '자막', caption(g) + ' · ' + final.score.join('–') + ' · ' + result)
    } else if (g.field === 'rhe') {
      const last = latest(d.events, 'confirmed', g.confirmed)
      const [away, home] = g.value.split(',').map((row) => Number(row.split('/')[0]))
      const mismatch = last && (away < last.away || home < last.home)
      add(g.confirmed, g.at, '자막', mismatch ? '교대 표 득점이 이전 점수보다 낮아 판독 보류' : caption(g))
    } else add(g.confirmed, g.at, '자막', caption(g))
    if (g.end <= d.sourceMs && idx.spanAt(g.end)?.kind === 'active')
      add(g.end, g.end, '자막', graphicFields[g.field] + ' 판독 종료')
  }
  // Preserve the independent observations when replaying an edited book.
  const raw = deriveGame({ ...d, analysis: { ...d.analysis, plays: [] } })
  const identities = new Map(),
    linked = new Map()
  const participantAt = (id, time) => (linked.get(id)?.known <= time ? linked.get(id) : identities.get(id))
  for (const group of raw.groups)
    for (const p of group.pitches) {
      if (p.linked) linked.set(p.id, p.linked)
      for (const action of [...p.actions, p.returnFlight, p.baseCall].filter(Boolean)) {
        if (action.confirmed < p.actions[0].confirmed && action.kind !== 'pitch') continue
        const label = p.linked?.known <= action.confirmed ? p.linked : p.identity
        if (p.prior.side === label.side || label === p.linked) identities.set(action.id, label)
      }
    }
  const actions = d.analysis?.vision?.events ?? []
  const time = timeParents(actions)
  const linkedPreviews = previewChildren(actions)
  const replayed = new Map()
  for (const e of actions)
    if (linkedPreviews.has(e.id)) {
      const { preview, ...p } = e
      const confirmed = idx.blocked(e) || !considered(p) ? 0 : preview.known
      for (const a of linkedPreviews.get(e.id)) replayed.set(a.id, confirmed)
    }
  for (const original of actions) {
    const { pitcherTail, tailJerseys, ...before } = original
    const e = pitcherTail ? before : original
    if (idx.blocked(e) || replayed.get(e.id) < e.confirmed || (time.has(e.related) && !e.review)) continue
    if (e.kind === 'pitch' && e.initial && e.initial.confirmed < e.confirmed) {
      add(
        e.initial.confirmed,
        e.initial.ms,
        '첫 감지',
        e.initial.withBall ? '투구 후보 · 공 경로 추적 중' : '투구 후보 · 선수 동작 감지, 공 경로 확인 중'
      )
    }
    if (e.preview && !e.review) {
      const { preview, ...early } = e
      if (considered(early)) {
        const linked = (linkedPreviews.get(e.id) ?? []).filter(
          (a) => a.confirmed <= preview.known && !idx.blocked(a)
        )
        add(e.confirmed, e.ms, '동작', '투구 후보 · ' + measuredPoints(e), { action: early })
        add(
          preview.known,
          e.ms,
          '예고 중복 정정',
          '공 ' +
            preview.points +
            '점과 선수 자세 ' +
            preview.poses +
            '개 일치 · 앞선 예고 1구 제외' +
            (linked.length ? ' · 연결 동작 ' + linked.map(actionLabel).join(', ') + ' 제외' : ''),
          {
            preview: {
              ...preview,
              early: e.id,
              swings: linked.filter((a) => a.kind === 'swing').length,
              bunts: linked.filter((a) => a.kind === 'bunt').length,
              flights: linked.filter((a) => a.ball.length).length
            },
            evidenceId: preview.pitchId
          }
        )
        continue
      }
    }
    const title = [
      actionLabel(e),
      measuredPoints(e),
      e.kind === 'baseSignal' && '판정 미확정 · 성적 합산 제외'
    ]
      .filter(Boolean)
      .join(' · ')
    if (pitcherTail && considered(e)) {
      const end = pitcherTail.at(-1).ms
      if (!idx.blocked({ startMs: e.endMs, endMs: end }))
        add(Math.max(e.confirmed, end), end, '투구 후 자세', '투수 동작 ' + pitcherTail.length + '점 추가', {
          tailPitch: original,
          participants: participantAt(e.id, Math.max(e.confirmed, end))
        })
    }
    add(e.confirmed, e.ms, '동작', title + (considered(e) ? '' : ' · 집계 제외'), {
      action: e,
      ...(considered(e) && identities.has(e.id) ? { participants: identities.get(e.id) } : {})
    })
  }
  for (const step of raw.countSteps) {
    const r = step.followTally
    if (r)
      add(
        r.known,
        step.at,
        '카운트 대조',
        step.batter +
          ' · ' +
          (step.change === 'strike' ? '스트라이크' : '볼') +
          ' 증가 · ' +
          followTallyText(r),
        {
          followTally: r,
          evidenceId: r.pitchId,
          participants: participantAt(r.pitchId, r.known)
        }
      )
  }
  for (const r of raw.tallies) {
    add(r.known, r.at, '투구 수 대조', tallyText(r), {
      tally: r,
      ...(r.pitchIds?.length === 1 ? { evidenceId: r.pitchIds[0] } : {}),
      participants: { side: opposite(r.side), pitcher: r.pitcher, pitcherNo: r.pitcherNo }
    })
  }
  for (const r of raw.lastBalls) {
    add(r.known, r.at, '마지막 공 위치', '영상 속 존 기준 · ' + zoneCaption(r) + ' · 마지막 관측점', {
      lastBall: r,
      evidenceId: r.pitchId,
      participants: participantAt(r.pitchId, r.known)
    })
  }
  for (const r of raw.banners) {
    add(r.known, r.at, '판정 자막', r.text + ' · ' + r.readings + '회 판독 · 성적 합산 제외', {
      banner: r,
      evidenceId: r.pitchId,
      participants: participantAt(r.pitchId, r.known)
    })
  }
  for (const r of raw.zoneMarks) {
    add(r.known, r.at, '투구 위치', '중계 투구 위치 · ' + zoneCaption(r), {
      zoneMark: r,
      evidenceId: r.pitchId,
      participants: participantAt(r.pitchId, r.known)
    })
  }
  for (const r of raw.zoneCalls) {
    if (!r.call) continue
    add(r.callKnown, r.ms, '존 위치와 카운트', callText(r), {
      zoneCall: r,
      evidenceId: r.pitchId,
      participants: participantAt(r.pitchId, r.callKnown)
    })
  }
  for (const r of raw.finishes) {
    const link = { finishId: r.id, evidenceId: r.id }
    add(r.known, r.at, '전환 뒤 구속', finishText(r), link)
    if (r.tally) add(r.tally.known, r.tally.at, '전환 뒤 투구 수', recoveryTally(r.tally), link)
  }
  for (const r of raw.speeds)
    add(r.known, r.ms, '투구와 구속', pitchSpeedText(r), {
      speed: r,
      evidenceId: r.pitchId,
      participants: participantAt(r.pitchId, r.known)
    })
  for (const r of [...raw.jerseys, ...raw.batterJerseys])
    add(r.known, r.best, '등번호 대조', jerseyLabel(r), {
      jersey: r,
      evidenceId: r.pitchId,
      participants: participantAt(r.pitchId, r.known)
    })
  for (const r of raw.fieldJerseys)
    add(r.known, r.best, '등번호 관찰', jerseyLabel(r), { jersey: r, evidenceId: r.actionId })
  for (const r of raw.departures)
    add(r.known, r.at, '교대 대조', departureText(r), {
      departure: r,
      evidenceId: r.jersey.actionId,
      participants: { side: r.side, slot: r.slot, no: r.no, batter: r.batter }
    })
  for (const r of raw.freeBases)
    add(r.known, r.at, '투구 미관측 · 1루 점유 추가', freeBaseText(r), {
      freeBase: r,
      evidenceId: r.runId,
      participants: { side: r.side, slot: r.slot, no: r.no, batter: r.batter }
    })
  for (const r of raw.orderGaps) add(r.known, r.at, '타순 공백', orderGapText(r), { orderGap: r })
  for (const gap of raw.gapTurns)
    add(gap.known, gap.ms, '타석 후보', gapDescription(gap), {
      gapTurn: gap,
      evidenceId: gap.pitchId
    })
  const motionByPitch = new Map(
    actions.filter((e) => e.kind === 'pitch' && considered(e)).map((e) => [e.id, e])
  )
  for (const f of d.analysis?.vision?.follow ?? []) {
    const participants = participantAt(f.pitchId, f.known)
    if (!participants) continue
    const e = motionByPitch.get(f.pitchId)
    if (
      f.cross &&
      e &&
      e.confirmed <= f.known &&
      !idx.blocked({ ms: e.ms, startMs: e.ms, endMs: f.known }) &&
      !(e.pitcherTail?.at(-1).ms > f.known)
    ) {
      const batterWalk = f.cross.map(([ms, x, y]) => ({ ms, x, y }))
      add(f.known, batterWalk[0].ms, '투구 후 화면', viewText(f), {
        participants,
        walkPitch: { ...e, batterWalk },
        evidenceId: e.id
      })
    } else if (!f.cross) add(f.known, f.ms, '투구 후 화면', viewText(f), { participants })
  }
  for (const correction of raw.countCorrections) {
    const { reverted, ...first } = correction
    add(first.known, first.ms, '투구와 카운트', countDescription(first), {
      participants: participantAt(first.pitchId, first.known),
      evidenceId: first.pitchId,
      countEvidence: first
    })
    add(reverted.known, reverted.at, '카운트 정정', reversalDescription(correction), {
      participants: participantAt(first.pitchId, reverted.known),
      evidenceId: first.pitchId,
      countEvidence: correction
    })
  }
  for (const r of raw.pitchCounts) {
    if (r.original) {
      const first = { ...r.original, pitchId: r.pitchId, ms: r.ms, before: r.before, evidence: r.evidence }
      add(first.known, first.ms, '투구와 카운트', countDescription(first), {
        participants: participantAt(first.pitchId, first.known),
        evidenceId: first.pitchId,
        countEvidence: first
      })
    }
    add(r.known, r.ms, r.foul ? '파울 후보' : '투구와 카운트', countDescription(r), {
      participants: participantAt(r.pitchId, r.known),
      evidenceId: r.pitchId,
      countEvidence: r
    })
  }
  // Replay the immutable observations separately from the reviewer's revisions.
  for (const row of raw.battingEvidence.intervals) add(row.known, row.at, '안타 대조', hitEvidenceText(row))
  const video = projectBox(raw)
  const reviews = turnReviews(d, raw, video)
  const addReview = (r) =>
    add(
      r.known,
      r.at,
      '타석 검토',
      r.inning + (r.side === 'home' ? '회말 ' : '회초 ') + r.slot + '번 ' + r.batter + ' · ' + r.detail,
      {
        turnReview: r,
        participants: r,
        evidenceId: r.actionId
      }
    )
  for (const r of reviews) if (r.type !== 'walkOff') addReview(r)
  for (const r of video.drives)
    add(r.known, r.ms, '타점 후보', rbiCandidateText(r), {
      rbiCandidate: r,
      participants: participantAt(r.pitchId, r.known) ?? r,
      evidenceId: r.pitchId
    })
  for (const hit of video.checks)
    add(hit.known, hit.ms, '안타 후보', hitCandidateText(hit), {
      hitCandidate: hit,
      participants: participantAt(hit.pitchId, hit.known) ?? hit,
      evidenceId: hit.pitchId
    })
  const trace = (row) =>
    add(row.known, row.at, '득점 후보', traceText(row), {
      runPath: row,
      participants: identities.get(row.pitchId) ?? row,
      ...(row.pitchId ? { evidenceId: row.pitchId } : {})
    })
  for (const row of raw.runPaths) if (row.source !== 'walkOff') trace(row)
  for (const t of raw.turns) {
    const participants = { side: t.side, slot: t.slot, batter: t.batter, no: t.no }
    const replaced = t.replaced
    const relief = t.beforeRelief
    if (relief)
      add(
        relief.known,
        relief.at,
        '투수 교체',
        t.batter + ' · ' + relief.from + ' → ' + relief.to + ' · 교체 전 투구 미관측, 같은 타석 추정',
        { participants }
      )
    if (replaced)
      add(
        replaced.known,
        replaced.at,
        '타자명 정정',
        replaced.batter + ' → ' + t.batter + ' · 투구 전 같은 타순의 자막 변경',
        { participants }
      )
    const s = t.season
    if (s) {
      add(s.known, s.at, '시즌 대조', t.batter + ' · ' + seasonText(s) + ' · 당일 합산 제외', {
        participants
      })
      if (s.conflict)
        add(s.conflict.known, s.conflict.at, '시즌 대조', t.batter + ' · 같은 타석의 누적 기록 불일치', {
          participants
        })
    }
    if (t.seasonMismatch)
      add(
        t.seasonMismatch.known,
        t.seasonMismatch.at,
        '시즌 대조',
        t.batter + ' · 명단 #' + t.no + ' / 자막 #' + t.seasonMismatch.no + ' · 연결 보류',
        { participants }
      )
    const delta = t.seasonChange
    if (delta)
      add(
        delta.known,
        delta.ms,
        '시즌 대조',
        t.batter + ' · 다음 등장까지 ' + seasonChangeText(delta) + ' · 당일 합산 제외',
        { participants, evidenceId: delta.pitchId }
      )
    for (const link of t.links ?? [])
      add(link.known, link.ms, '자막 연결', connectionText(link), {
        participants: link,
        evidenceId: link.pitchId
      })
    const h = t.transition
    if (h)
      add(h.known, h.ms, '타석 비교', t.batter + ' · ' + h.title + ' · ' + h.reason, {
        participants,
        evidenceId: h.pitchId
      })
    const estimate = t.estimate
    if (estimate)
      add(estimate.known, estimate.ms, '영상 추정', [t.batter, estimate.label, estimate.reason].join(' · '), {
        participants: identities.get(estimate.pitchId) ?? participants,
        evidenceId: estimate.pitchId,
        ...(estimate.crossing ? { crossingId: estimate.pitchId } : {})
      })
    if (t.recap && !t.recap.pitchId) {
      const r = t.recap
      add(r.known, t.start, '이전 타석', t.batter + ' · ' + outcomes[r.code] + ' · 누적 자막 대조', {
        participants
      })
      if (r.conflict)
        add(r.conflict.known, t.start, '이전 타석', t.batter + ' · 서로 다른 자막 판정 · 확인 필요', {
          participants
        })
    }
  }
  for (const change of raw.personnel)
    if (change.known !== undefined)
      add(
        change.known,
        change.ms,
        '선수 변경',
        (d.teams?.[change.side] || (change.side === 'away' ? '원정' : '홈')) + ' · ' + changeText(change)
      )
  for (const scene of raw.field) {
    if (scene.routes.length || scene.arrivals.length || scene.trackingPan || scene.attack || scene.defense)
      add(scene.known, scene.ms, '이동 추정', fieldText(scene), { scene })
  }
  for (const x of raw.advances)
    add(x.known, x.delayed ? x.at : x.ms, '주자 변화', x.batter + ' 타석 · ' + advanceText(x), {
      participants: participantAt(x.pitchId, x.known),
      ...(x.route ? { baseMove: { route: x.route, candidate: x.candidate } } : {}),
      ...(!x.delayed ? { evidenceId: x.pitchId } : {})
    })
  for (const g of raw.groups) {
    for (const p of g.pitches)
      if (p.possibleFoul && !p.countEvidence?.foul)
        add(p.known, p.ms, '타석 계속', p.title, {
          participants: participantAt(p.id, p.known),
          evidenceId: p.id
        })
    if (g.automatic)
      add(
        g.recap?.known ?? g.last.known,
        g.ms,
        '자막 잠정',
        result(g.automatic) + (g.recap ? ' · 이후 타석 요약' : ''),
        {
          automatic: g.automatic,
          evidenceId: g.last.id,
          ...(g.recap ? { from: g.recap.from } : {}),
          until: g.recap?.until ?? g.last.until
        }
      )
  }
  const revisions =
    d.analysis?.revisions ??
    (d.analysis?.plays ?? []).map((play) => ({ play, known: Math.max(play.ms, d.sourceMs) }))
  for (const [revisionIndex, r] of revisions.entries()) {
    const title = r.previous
      ? result(r.previous) + (r.play ? ' → ' + result(r.play) : ' 취소')
      : result(r.play)
    add(r.known, (r.play ?? r.previous).ms, r.previous ? '정정' : '직접 기록', title, {
      revision: r,
      revisionIndex
    })
  }
  const finalScore = d.events.at(-1)
  if (final.walkOff) {
    const { play, known } = final.walkOff
    add(
      known,
      play.start,
      '종료 추정',
      '종료 추정 · 9회말 ' +
        (play.batter ? play.batter + ' 타석' : '타자 미확인') +
        (play.radar ? ' · 투구 수와 구속·구종 자막' : '') +
        ' · 공과 선수 이동, 종료 이닝표 2회 대조 · ' +
        final.score.join('–'),
      { walkOff: final.walkOff, finalScore: final.score }
    )
    for (const row of raw.runPaths) if (row.source === 'walkOff') trace(row)
    for (const r of reviews) if (r.type === 'walkOff') addReview(r)
  }
  if (d.endConfirmedByUser === true && finalScore) {
    const score = final.score
    add(
      Math.max(d.sourceMs, revisions.at(-1)?.known ?? 0),
      final.walkOff?.second ?? finalScore.at,
      '종료 확인',
      '최종 점수 직접 확인 · ' + score.join('–'),
      { finalScore: score }
    )
  }
  items.sort((a, b) => a.known - b.known)
  const frames = []
  for (const item of items) {
    if (item.revision || item.finalScore || frames.at(-1)?.known !== item.known)
      frames.push({ known: item.known, items: [] })
    frames.at(-1).items.push(item)
  }
  const saved = new Map(),
    auto = []
  let pitches = 0,
    swings = 0,
    bunts = 0,
    ball = 0,
    checked = 0,
    provisional = 0
  for (const frame of frames) {
    let changed = false
    for (const item of frame.items) {
      if (item.preview) {
        pitches--
        ball -= 1 + item.preview.flights
        swings -= item.preview.swings
        bunts -= item.preview.bunts
      }
      if (item.action && considered(item.action)) {
        if (item.action.kind === 'pitch') pitches++
        if (item.action.kind === 'swing') swings++
        if (item.action.kind === 'bunt') bunts++
        if (item.action.ball.length) ball++
      }
      if (item.automatic) {
        auto.push(item)
        changed = true
      }
      if (item.revision) {
        changed = true
        const { previous, play } = item.revision
        if (previous) saved.delete(key(previous))
        if (play) saved.set(key(play), play)
      }
    }
    if (changed) {
      const plays = [...saved.values()].filter(isAppearance)
      checked = plays.length
      provisional = auto.filter((a) => !plays.some((p) => replaces(a, p))).length
    }
    frame.counts = { pitches, swings, bunts, ball, checked, auto: provisional }
    frame.board = idx.at(frame.known)
    if (frame.items[0].finalScore) frame.board.score = frame.items[0].finalScore
    frame.kind = idx.spanAt(frame.known)?.kind
  }
  return frames
}
