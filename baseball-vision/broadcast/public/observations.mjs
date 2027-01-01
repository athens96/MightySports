import { moundMotion } from './mound-motion.mjs'
import { tailSamples, tailHorizon } from './pitcher-tail.mjs'
import { ballLimit, fieldBallLimit } from './flight-limit.mjs'
import { timeLabel } from './record.mjs'
import { validLosses } from './frame-intake.mjs'
import { validateFollow } from './follow.mjs'
import { returnDelay, returnOrigin, returnShape } from './return-path.mjs'
import { afterCameraCut, validWindow } from './plate-window.mjs'
import { validBanners } from './call-banner.mjs'
import { validPreviews } from './preview.mjs'
import { validZoneMarks } from './zone-marks.mjs'
import { uniformText, validUniform, validWalkMatch } from './uniform-evidence.mjs'
import { validFieldNumber, walkingBack } from './field-number.mjs'
import { hardStops, range, latest, upper } from './time-index.mjs'
import { baseSignal, firstArea } from './base-signal.mjs'

export const actionNames = {
  pitch: '투구',
  moundMotion: '마운드 동작 · 투구 미집계',
  finish: '전환 뒤 마무리 자세 · 투구 미집계',
  swing: '스윙',
  bunt: '번트 자세',
  contact: '타구 후보',
  inplay: '타석 밖 화면 전환',
  run: '주루·수비 이동',
  walk: '걸어가는 선수 · 주루 미집계',
  stance: '1루 주변 수비 자세',
  baseSignal: '1루심 추정 동작',
  throw: '송구',
  return: '홈에서 나온 송구 후보',
  flight: '공 이동',
  repeat: '반복 장면 의심'
}
export const actionViews = {
  plate: '투수·타자 구도',
  mound: '마운드',
  field: '내·외야',
  running: '주루·수비 추적',
  detail: '공 추적 화면',
  pitcherClose: '투수 확대',
  batterClose: '타자 확대',
  playerClose: '선수 확대',
  other: '경기 장면 대기',
  blocked: '분석 보류'
}
export const isCloseUp = (view) => ['batterClose', 'pitcherClose', 'playerClose'].includes(view)
export function closeSummary({ closeFrames = 0, pitcherCloseFrames = 0, batterCloseFrames = 0 }) {
  return (
    '선수 확대 ' +
    closeFrames +
    '장 · 타자 후보 ' +
    batterCloseFrames +
    '장 · 투수 후보 ' +
    pitcherCloseFrames +
    '장'
  )
}
export const signals = {
  obliqueMound: '사선 원경에서 마운드 위 선수의 홈 방향 내딛기와 상체 낮춤 확인 · 공 미확인',
  legLift: '한쪽 다리 들기',
  arms: '양팔 벌림',
  stride: '보폭 확대',
  followThrough: '상체 숙임',
  plate: '투수·타자·포수 배치',
  plateReturn: '화면 전환 뒤 투수·타자·포수를 다시 확인',
  backstop: '홈 뒤 전경에서 마운드의 투구 동작과 전환 뒤 세 선수 자세 대조 · 공 미확인',
  legRecovery: '투수의 뒷다리가 내려가고 몸이 일어남 · 공과 투구 시작 시각 미확인',
  handRecovery: '투수가 일어서며 타자의 손과 몸이 홈 쪽으로 이동 · 공과 스윙 시작 시각 미확인',
  plateFlight: '선수와 배경에서 분리된 공이 포수 쪽으로 이동',
  zoneArc: '정면 투구 화면에서 투수 동작과 공 경로 대조',
  cutArrival: '측면 투구 동작 뒤 홈 화면에서 포수 쪽 공을 확인',
  lateArrival: '화면 전환 직후 포수 쪽으로 들어오는 공과 투수의 마무리 동작 대조',
  dissolve: '겹쳐 바뀐 화면에서 투수 근처와 포수 앞의 서로 다른 공 위치를 확인',
  deflection: '포수 앞에서 내려온 공과 타자 손의 이동, 직후 위쪽 잔상 대조',
  movingPanel: '포수 뒤 광고판의 글자 이동을 보정한 뒤 공 경로 확인',
  deliveryArc: '투수 동작과 공 경로의 방향·곡률 대조',
  editedArc: '화면 전환 직후 투수 자세와 공의 밝기 변화·곡률 대조',
  fastArc: '빠르게 이동한 공의 잔상과 앞뒤 프레임의 밝기 변화',
  fadeArc: '겹쳐 바뀐 화면에서 포수 앞 공의 이동과 높낮이 변화를 확인',
  risingBall: '투구 뒤 홈 앞에서 분리돼 위로 튄 공 · 접촉 여부 확인 필요',
  fallingBall: '투구 동작 뒤 아래로 이동하는 공의 경로',
  platePixels: '앞뒤 프레임의 밝기 변화로 공 중심 추가 확인',
  plateEntry: '포수 앞에서 연속된 네 위치의 크기와 진행 방향 확인',
  batterRun: '스윙 후 같은 선수의 위치와 보폭 변화',
  walkingBack: '보폭과 몸 이동을 대조한 등번호 · 타격 결과와 주루 여부 미확인',
  mound: '마운드 구도',
  towardPlate: '공이 포수 쪽으로 이동',
  emptyBox: '포수 옆에 타자 미확인 · 연습 투구 가능',
  noBall: '다리 들기와 공이 모두 보이지 않은 동작',
  isolated: '점수판과 타석을 함께 확인하기 어려운 동작 · 연습·송구 가능',
  lateral: '점수판 없이 선수가 옆으로 이동 · 투구 궤적 불확실',
  inningCard: '이닝 집계 자막이 나온 중계 장면 · 다시보기 가능',
  interruption: '분할 화면 또는 이닝 사이에 관찰된 동작',
  timeSignal: '공을 놓기 전부터 주심으로 보이는 인물이 양팔을 듦',
  outgoing: '투구 뒤 공이 타석에서 멀어짐',
  exitTrack: '스윙 뒤 타석에서 벗어나는 별도 공 경로',
  batter: '타자 위치',
  wristTurn: '손목 이동과 상체 폭 변화',
  cutToField: '타석에서 수비 화면으로 전환',
  panToField: '스윙 후 카메라가 내·외야를 따라 이동',
  field: '내야·외야 구도',
  awayFromHand: '투수에게서 멀어지는 공',
  highReturn: '잔디 위에서 손을 떠나 화면 위로 올라가는 송구',
  fromPlate: '투구가 끝난 뒤 포수 쪽에서 다시 올라가는 공',
  acrossInfield: '화면 옆으로 빠르게 이동 · 받는 선수 미확인',
  aboveFrame: '화면 위로 사라진 구간은 위치 미확인',
  besideFlight: '공 경로 시작 지점 옆의 선수 · 접촉 여부 미확인',
  fieldRise: '엎드린 자세에서 일어서는 동작',
  awayFromPlayer: '선수에게서 멀어지는 공',
  bodyTravel: '배경 대비 선수 이동',
  zoomThird: '홈·마운드·3루를 확인한 뒤 파울선과 흙길로 확대를 보정한 상대 위치',
  zoomSecond: '홈·마운드·2루를 확인한 뒤 베이스와 흙길 폭으로 확대를 보정한 상대 위치',
  towardSecond: '홈·마운드·2루를 확인한 전경에서 1루 쪽부터 2루로 이동',
  coverSecond: '같은 전경에서 2루에 가까운 선수의 별도 이동 · 소속 미확인',
  firstLane: '1루 베이스와 주루선 기준 발 위치 이동',
  raisedCall: '1루 접근 뒤 어두운 복장의 인물이 한 팔을 올림 · 아웃 신호 후보',
  spreadCall: '1루 접근 뒤 어두운 복장의 인물이 양팔을 펼침 · 세이프 신호 후보',
  headSlide: '서 있는 선수의 키와 비교해 가까워지는 상체·하체 윤곽 · 헤드퍼스트 추정',
  besideSlide: '슬라이딩 곁에서 계속 관측한 별도 선수',
  besideThrow: '1루 방향 송구 후보가 보인 장면에서 발 위치를 연속 관측 · 팀과 포구 여부 미확인',
  basePose: '1루 주변에서 같은 선수의 발 위치와 수비 유니폼을 연속 대조',
  legs: '두 발 간격 변화',
  legDrive: '무릎·발 높이 변화와 양팔 간격 확인',
  silhouette: '작은 선수의 윤곽과 움직임 연속 확인',
  repeated: '앞선 투구와 비슷한 동작과 화면의 반복',
  slowMotion: '공이 실제 투구보다 오래 날아가는 느린 다시보기',
  sparseBall: '공이 짧게 보여 투수·타자 움직임을 함께 확인',
  shortDelivery: '투수 움직임과 타석 방향이 일치하는 짧은 공 경로',
  wristSweep: '타석 쪽으로 양손 이동',
  batLine: '타석을 가로지르는 선 모양의 움직임과 타자 회전',
  swingArc: '타자 상체에서 뻗어 나간 뒤 뒤쪽 어깨로 이어진 움직임',
  heldBat: '홈 쪽으로 내민 배트가 연속해서 보임',
  swingZone: '타자와 포수 사이의 급격한 화면 변화',
  learnedBall: '학습한 공 모델이 연속한 화면에서 같은 공을 확인',
  consistentBall: '비슷한 크기와 밝기의 공 후보 연속 확인',
  openField: '잔디·흙 위에서 배경과 따로 움직이는 공 후보',
  trackingPan: '빠른 화면 이동을 보정해 작은 공의 밝기와 궤적 확인',
  infieldBall: '잔디·흙 위의 작은 공 후보를 이동 방향과 속도로 연결',
  plainFlight: '단색 배경 위에서 연속으로 확인한 공 후보',
  closeFlight: '확대 화면에서 빠르게 이동한 공 후보',
  roundFlight: '확대 화면에서 확인한 둥근 공이 배경과 따로 이동',
  pitchStreak: '투수의 팔과 보폭 변화 뒤 두 잔상의 방향과 이동이 일치',
  relativeMotion: '카메라 이동을 보정한 경로 · 투구·타구 구분 보류'
}
export const sampleNames = {
  pitching: '투구 예시',
  batting: '타격 예시',
  practice: '타석 실습 · 실제 동작과 가상 자막',
  example: '합성 예시',
  mbcHome: 'MBC 보도 1 · 투구와 홈 송구 실측',
  mbcFirst: 'MBC 보도 2 · 연속 투구와 1루 송구 실측',
  mbcNight: 'MBC 보도 3 · 야간 경기와 빠른 편집',
  mbcShade: 'MBC 보도 4 · 그늘진 타석과 낮은 투구',
  mbcMay: 'MBC 보도 5 · 연속 삼진과 반복 화면',
  mbcPark: 'MBC 보도 6 · 낮 경기와 야간 홈런',
  mbcFinalDay: 'MBC 보도 7 · 최종전 번트와 확대 반복',
  mbcPlayoffs: 'MBC 보도 8 · 준플레이오프와 낮은 릴리스',
  mbcWildCard: 'MBC 보도 9 · 와일드카드와 폭투 후 송구',
  mbcStrikeouts: 'MBC 보도 10 · 연속 탈삼진과 판정 자막',
  mbcPreview: 'MBC 보도 11 · 예고에 나온 마지막 타석',
  mbcRunning: 'MBC 보도 12 · 1루를 도는 주자와 외야 수비',
  mbcSliding: 'MBC 보도 13 · 홈 송구와 슬라이딩',
  mbcTime: 'MBC 보도 14 · 주심의 타임 신호와 투구',
  lmbpAuto: 'VTV 5월 3일 전체 경기 · 자동 분석',
  lmbpReviewed: 'VTV 5월 3일 전체 경기 · 영상 대조본',
  marinerosAuto: 'VTV 5월 24일 전체 경기 · 자동 분석',
  marinerosReviewed: 'VTV 5월 24일 전체 경기 · 영상 대조본',
  mbcExcerpt: 'MBC 보도 발췌 · 동작 자동 분석'
}
export const isDemo = (source) => Object.hasOwn(sampleNames, source)
const contextFlags = new Set(['isolated', 'inningCard', 'lateral', 'interruption'])
export const contextHeld = (e) =>
  e?.kind === 'pitch' &&
  !e.review &&
  (!!e.preview ||
    e.signals?.includes('timeSignal') ||
    (e.signals?.includes('noBall') && !e.ball?.length) ||
    e.signals?.some((s) => contextFlags.has(s)))
export const considered = (e) => e.review !== 'reject' && e.kind !== 'repeat' && !contextHeld(e)

// Running across a base or joining a group can mimic the pitcher's stride.
// The detector uses a fixed 960x540 frame. Retain a reviewable candidate
// when that long lateral track is paired only with a short level streak.
function crossing(e) {
  const { player: p, ball: b } = e
  if (e.view !== 'plate' || p?.length < 6 || !p || !b) return false
  const width = Math.abs(p.at(-1).x - p[0].x)
  const rise = (points) => Math.max(...points.map((a) => a.y)) - Math.min(...points.map((a) => a.y))
  if (width < 110 || rise(p) > width * 0.35) return false
  const path = p.reduce((l, v, i) => l + (i ? Math.abs(v.x - p[i - 1].x) : 0), 0)
  if (path > width * 1.25) return false
  if (!b.length) return true
  const dx = b.at(-1).x - b[0].x
  return (
    Math.sign(dx) === Math.sign(p.at(-1).x - p[0].x) &&
    Math.abs(dx) < width / 2 &&
    rise(b) <= Math.abs(dx) * 0.22
  )
}

// A motion-only recording has 'visual' spans. A missing calibrated bug
// by itself is never a reason to discard an otherwise supported delivery.
export function contextualPitch(e, spans, graphics = []) {
  if (e.kind !== 'pitch') return e
  const span = latest(spans, 'start', e.ms)
  let flag
  if (['panel', 'intermission', 'channelBreak'].includes(span?.kind) && (span.end == null || e.ms < span.end))
    flag = 'interruption'
  if (span?.kind === 'absent' && (span.end == null || e.ms < span.end)) {
    const card = graphics.some(
      (g) => g.field === 'rhe' && g.confirmed <= e.ms && (g.end == null || e.ms < g.end)
    )
    const lone =
      e.view === 'mound' ||
      (e.view === 'plate' && !e.platePlayers?.batter && !e.ball.length && !e.signals.includes('legLift'))
    if (card) flag = 'inningCard'
    else if (crossing(e)) flag = 'lateral'
    else if (lone && e.ms - span.start >= 2000) flag = 'isolated'
  }
  const signals = e.signals.filter((s) => !contextFlags.has(s))
  if (flag) signals.push(flag)
  return { ...e, signals }
}

// A replay can seek straight into an interruption. Clear both the measured
// marker and its projected trail, including their brief display hold.
export function visibleEvents(events, spans, ms) {
  const stop = spans?.findLast((s) => s.start <= ms && hardStops.has(s.kind))
  if (!stop) return events
  if (ms < stop.end) return []
  return events.filter((e) => e.endMs >= stop.end)
}
export const statusOf = (e) =>
  e.review === 'reject'
    ? '제외'
    : e.review === 'accept'
      ? '직접 확인'
      : e.kind === 'repeat'
        ? '중복 검토'
        : e.preview
          ? '예고 중복 후보'
          : contextHeld(e)
            ? '투구 집계 보류'
            : '자동 후보'
export const actionSummary = (e) =>
  (isCloseUp(e.view) ? actionViews[e.view] + ' · ' : '') +
  e.signals.map((s) => signals[s]).join(' → ') +
  (afterCameraCut(e) ? ' · 공이 처음 보인 시각 기준, 손을 떠난 시각은 미확인' : '')
export function pitchSequences(vision) {
  const groups = new Map()
  for (const e of vision?.events ?? []) {
    if (!considered(e)) continue
    if (e.kind === 'pitch') groups.set(e.id, [e])
    else if (e.related) groups.get(e.related)?.push(e)
  }
  return groups
}
export function actionLabel(e) {
  if (e.kind === 'baseSignal')
    return '1루심 추정 · ' + (e.signals.includes('spreadCall') ? '양팔 펼침' : '한 팔 올림')
  if (e.kind === 'finish' && e.related) return '전환 뒤 마무리 자세 · 앞 투구와 연결'
  if (e.kind === 'pitch' && e.signals?.includes('backstop')) return '홈 뒤 전경 투구 · 동작으로 추정'
  if (e.kind === 'pitch' && e.signals?.includes('timeSignal')) return '투구 동작 · 타임 신호 의심'
  if (e.kind === 'run' && e.signals?.includes('towardSecond')) return '2루 접근 동작'
  if (e.kind === 'run' && e.signals?.includes('coverSecond')) return '2루 곁 선수 이동'
  if (e.kind === 'run' && e.signals?.includes('headSlide')) return '헤드퍼스트 슬라이딩 추정'
  if (e.kind === 'stance' && e.signals?.includes('besideThrow')) return '1루 곁 선수'
  if (e.kind === 'stance' && e.signals?.includes('besideSlide')) return '슬라이딩 곁 선수'
  if (e.kind === 'run' && e.signals?.includes('fieldRise')) return '일어서는 선수'
  if (e.kind === 'run' && e.signals?.includes('batterRun')) return '타자 주루 추정'
  return actionNames[e.kind] + (afterCameraCut(e) ? ' (전환 후 공 첫 관측)' : '')
}
export const sequenceTitle = (seq) => seq.map(actionLabel).join(' → ')
export function measuredPoints(e) {
  return [
    e.ball.length && '공 ' + e.ball.length + '점',
    e.bat?.length && '배트 ' + e.bat.length + '프레임',
    e.player.length &&
      (e.platePlayers ? '투수 ' : e.kind === 'baseSignal' ? '1루심 후보 ' : '선수 ') +
        (e.player.length + (e.pitcherTail?.length ?? 0)) +
        '점',
    e.platePlayers?.batter && '타자 ' + e.platePlayers.batter.length + '점',
    e.platePlayers?.catcher && '포수 ' + e.platePlayers.catcher.length + '점',
    e.platePlayers?.umpire && '주심 후보 ' + e.platePlayers.umpire.length + '점'
  ]
    .filter(Boolean)
    .join(' · ')
}

// A replay can begin in the middle of a play, with no identifiable pitch.
// Only group actual measurements from the same uninterrupted shot.
export function fieldSequence(event, events) {
  if (event?.shotStart == null || !considered(event)) return []
  const field = (e) => ['run', 'stance', 'flight', 'throw'].includes(e.kind)
  if (!field(event)) return []
  const end = (e) => Math.max(e.ball.at(-1)?.ms ?? 0, e.player.at(-1)?.ms ?? 0)
  const matches = events.filter(
    (e) =>
      field(e) &&
      considered(e) &&
      e.shotStart === event.shotStart &&
      e.related === event.related &&
      e.startMs <= end(event) &&
      end(e) >= event.startMs
  )
  return matches.some((e) => e.kind === 'run' || e.kind === 'stance') ? matches : []
}
// A teaser correction refers only to actions actually linked to the
// duplicate pitch. Unrelated shots and individually reviewed actions
// keep their own status. Recompute this after a user changes a review.
export function previewChildren(events) {
  const parent = new Map()
  for (const e of events) if (e.kind === 'pitch' && e.preview && !e.review) parent.set(e.id, [])
  if (parent.size)
    for (const e of events)
      if (e.kind !== 'pitch' && !e.review && considered(e)) parent.get(e.related)?.push(e)
  return parent
}
// A visible path is useful even if the throw never entered play. Keep its
// linked, unreviewed actions out of the totals until the parent is accepted.
export const visibleThrow = (e) =>
  e.kind === 'pitch' &&
  e.signals?.includes('timeSignal') &&
  !e.signals.includes('interruption') &&
  e.review !== 'reject' &&
  !e.preview
export function timeParents(events) {
  return new Set(
    events
      .filter((e) => e.kind === 'pitch' && e.signals?.includes('timeSignal') && e.review !== 'accept')
      .map((e) => e.id)
  )
}
export function includedEvents(events, showThrows = false) {
  const parents = previewChildren(events)
  const time = timeParents(events)
  return events.filter(
    (e) =>
      (considered(e) || (showThrows && visibleThrow(e))) &&
      (e.review || (!parents.has(e.related) && !time.has(e.related)))
  )
}
export function countsFor(events) {
  const valid = includedEvents(events)
  return {
    pitch: valid.filter((e) => e.kind === 'pitch').length,
    swing: valid.filter((e) => e.kind === 'swing').length,
    bunt: valid.filter((e) => e.kind === 'bunt').length,
    field: valid.filter((e) => ['run', 'stance', 'throw', 'inplay', 'baseSignal'].includes(e.kind)).length,
    ball: valid.filter((e) => e.ball.length).length,
    checked: valid.filter((e) => e.review === 'accept').length,
    total: valid.length
  }
}

export function emptyVision() {
  return {
    version: 1,
    space: [960, 540],
    events: [],
    stats: { frames: 0, poseFrames: 0, fieldFrames: 0, cuts: 0, gaps: 0, blocked: 0, dropped: 0 }
  }
}

// A later lamp or score observation is corroboration only. Never fill in an
// unknown play across a commercial, replay or another pitch.
export function afterPitch(event, report) {
  if (event.kind !== 'pitch' || !considered(event)) return ''
  const { counts, events, spans, analysis } = report
  const at = event.ms
  const next = range(analysis?.vision?.events ?? [], 'ms', at, at + 6500).find((e) =>
    ['pitch', 'repeat'].includes(e.kind)
  )
  const limit = Math.min(at + 6500, next?.ms ?? Infinity)
  const before = latest(counts, 'confirmed', at)
  const after = range(counts, 'confirmed', at, limit).find((c) => c.at >= at)
  const score = range(events, 'confirmed', at, limit).find((e) => e.type === 'score' && e.at >= at)
  const cutoff = Math.min(after?.confirmed ?? Infinity, score?.confirmed ?? Infinity)
  if (!Number.isFinite(cutoff)) return ''
  const readable = (from, until) => {
    for (
      let i = Math.max(0, upper(spans, 'start', from) - 1);
      i < spans.length && spans[i].start <= until;
      i++
    ) {
      if (spans[i].end > from && !['active', 'pending'].includes(spans[i].kind)) return false
    }
    return true
  }
  if (!readable(at, cutoff)) return ''
  const observations = []
  if (before && after && before.event === after.event && readable(before.confirmed, after.confirmed)) {
    const delta = after.values.map((n, i) => n - before.values[i])
    if (delta[2] === 1) observations.push('아웃 증가')
    else if (delta[0] === 1 && !delta[1] && !delta[2]) observations.push('볼 증가')
    else if (delta[1] === 1 && !delta[0] && !delta[2]) observations.push('스트라이크 증가')
  }
  if (score && readable(at, score.confirmed)) observations.push('점수 ' + score.away + '–' + score.home)
  return observations.length ? '이후 점수판 · ' + observations.join(' · ') : ''
}

export function actionTracks(vision) {
  return includedEvents(vision?.events ?? []).flatMap((e) =>
    ['ball', 'player'].flatMap((kind) => {
      if (e[kind].length < 2) return []
      return [
        {
          kind,
          label: actionLabel(e) + ' · ' + statusOf(e),
          width: 960,
          height: 540,
          points: e[kind],
          auto: true,
          actionId: e.id
        }
      ]
    })
  )
}

export function describeAction(e, report, actionIndex) {
  const byId = report.analysis.vision.events
  const related =
    e.related && (actionIndex ? actionIndex.get(e.related) : byId.find((a) => a.id === e.related))
  return {
    kind: 'action',
    ms: e.ms,
    action: e,
    label: statusOf(e),
    title: actionLabel(e),
    detail: [
      actionSummary(e),
      uniformText(e.uniform),
      e.fieldNumber && '등번호 #' + e.fieldNumber.no + ' · ' + e.fieldNumber.points.length + '프레임',
      measuredPoints(e),
      afterPitch(e, report)
    ]
      .filter(Boolean)
      .join('\n'),
    note: [
      related && timeLabel(related.ms) + ' ' + actionNames[related.kind] + ' 장면과 연결',
      e.kind === 'bunt' && '번트 자세만 관측했습니다. 배트에 맞았는지, 희생번트인지는 따로 확인하세요.',
      e.kind === 'return' && '홈 쪽에서 나온 별도 공 경로입니다. 포구 여부와 타석 결과는 직접 확인하세요.',
      e.kind === 'baseSignal' &&
        '심판과 판정은 추정입니다. 이 동작을 확인해도 아웃 수와 선수 성적은 바뀌지 않습니다.',
      e.preview
        ? timeLabel(e.preview.ms) +
          ' 본편과 공 위치 ' +
          e.preview.points +
          '점, 선수 자세 ' +
          e.preview.poses +
          '개가 일치합니다. ' +
          timeLabel(e.preview.known) +
          '에 비교했습니다.'
        : e.kind === 'repeat'
          ? '반복 의심 장면은 투구 집계에서 제외합니다.'
          : contextHeld(e)
            ? '투구 수에서 보류했습니다. 영상에서 경기 중 투구를 확인한 뒤 동작 확인을 누르면 집계합니다.'
            : '영상 동작으로 추정했습니다. 타석 결과와 공식 성적은 별도로 확인하세요.'
    ]
      .filter(Boolean)
      .join('\n')
  }
}

function validJerseys(e, batter = false, tail = false) {
  const track = tail ? e.pitcherTail : batter ? e.platePlayers?.batter : e.player
  const readings = tail ? e.tailJerseys : batter ? e.batterJerseys : e.jerseys
  if (
    e.kind !== 'pitch' ||
    e.view !== 'plate' ||
    e.shotStart == null ||
    !track?.length ||
    !Array.isArray(readings) ||
    !readings.length ||
    readings.length > 10
  )
    return false
  const seen = new Set()
  for (const r of readings) {
    if (
      typeof r?.no !== 'string' ||
      !/^\d{2}$/.test(r.no) ||
      seen.has(r.no) ||
      !Array.isArray(r.points) ||
      !r.points.length ||
      r.points.length > track.length
    )
      return false
    seen.add(r.no)
    let last = -1
    for (const p of r.points) {
      const q = track.find((x) => x.ms === p?.ms)?.joints
      if (
        !q ||
        p.ms <= last ||
        p.ms < e.shotStart ||
        p.ms > e.ms + (tail ? tailHorizon : batter ? 350 : 700) ||
        !Number.isSafeInteger(p.weight) ||
        p.weight < 1 ||
        p.weight > 1990 ||
        !Number.isSafeInteger(p.x) ||
        p.x < 0 ||
        p.x >= 960 ||
        !Number.isSafeInteger(p.y) ||
        p.y < 0 ||
        p.y >= 540 ||
        [0, 1, 2, 3, 12, 13, 14, 15].some((i) => q[i] <= 0) ||
        Math.hypot(p.x - (q[0] + q[2]) / 2, p.y - (q[1] + q[3]) / 2) > 145
      )
        return false
      last = p.ms
    }
  }
  return true
}

function validBunt(e, pitch, valid) {
  const a = e.bat
  if (
    !Array.isArray(a) ||
    a.length < 6 ||
    a.length > 20 ||
    e.view !== 'plate' ||
    pitch?.view !== 'plate' ||
    pitch.shotStart == null ||
    e.shotStart !== pitch.shotStart ||
    e.ms < pitch.ms ||
    pitch.ball.length < 3 ||
    !pitch.platePlayers?.batter ||
    !pitch.platePlayers.catcher ||
    e.ball.length ||
    e.player.length < 2 ||
    !e.player.every((p) => p.joints) ||
    !e.signals.includes('batter') ||
    e.signals.length !== 2
  )
    return false
  const ok = a.every((q, i) => {
    if (
      !valid(q?.ms) ||
      q.ms < e.startMs ||
      q.ms > e.endMs ||
      q.ms < pitch.ms - 82 ||
      q.ms > pitch.ms + 516 ||
      (i && (q.ms <= a[i - 1].ms || q.ms - a[i - 1].ms > 106)) ||
      ![q.x, q.y, q.x2, q.y2].every(valid) ||
      Math.max(q.x, q.x2) >= 960 ||
      Math.max(q.y, q.y2) >= 540
    )
      return false
    const dx = q.x2 - q.x
    return (
      Math.abs(dx) >= 16 &&
      Math.abs(dx) <= 84 &&
      Math.abs(q.y2 - q.y) <= Math.abs(dx) * 0.7 &&
      dx * (a[0].x2 - a[0].x) > 0
    )
  })
  return ok && a.at(-1).ms - a[0].ms >= 164 && a.some((q) => q.ms === e.ms)
}

export function validateVision(data) {
  const valid = (n) => Number.isSafeInteger(n) && n >= 0
  const seq = Array.isArray(data?.events) && data.events
  const ids = new Map()
  const anchors = new Map()
  const bats = new Map()
  const walks = new Map()
  const returns = new Set()
  const lanes = new Map()
  const calls = new Set()
  const beforeCut = new Set()
  if (
    data?.version !== 1 ||
    !Array.isArray(data.space) ||
    data.space.length !== 2 ||
    data.space[0] !== 960 ||
    data.space[1] !== 540 ||
    !seq ||
    !data.stats ||
    !validLosses(data) ||
    !Object.keys(emptyVision().stats).every((k) => valid(data.stats[k])) ||
    !valid(data.stats.offFieldPoses ?? 0) ||
    (data.stats.offFieldPoses ?? 0) > data.stats.frames - data.stats.fieldFrames ||
    (data.stats.offFieldPoses ?? 0) > data.stats.poseFrames ||
    data.stats.poseFrames - (data.stats.offFieldPoses ?? 0) > data.stats.fieldFrames ||
    data.stats.fieldFrames > data.stats.frames
  )
    return false
  const { closeFrames = 0, pitcherCloseFrames = 0, batterCloseFrames = 0 } = data.stats
  if (
    ![closeFrames, pitcherCloseFrames, batterCloseFrames].every(valid) ||
    closeFrames > data.stats.frames ||
    pitcherCloseFrames + batterCloseFrames > closeFrames
  )
    return false
  for (const key of ['plateFrames', 'stillFrames', 'spotFrames', 'runningFrames']) {
    // A close-up may show a moving ball with no visible playing surface.
    const limit = key === 'spotFrames' ? data.stats.frames : data.stats.fieldFrames
    if (data.stats[key] != null && (!valid(data.stats[key]) || data.stats[key] > limit)) return false
  }
  if (data.screen != null) {
    if (data.screen.reader != null && !['track', 'preview'].includes(data.screen.reader)) return false
    const { width, height, fps, mode } = data.screen
    if (
      ![width, height].every((n) => valid(n) && n > 0 && n <= 65536) ||
      !valid(fps) ||
      fps > 1000 ||
      !['auto', 'full', 'manual'].includes(mode)
    )
      return false
  }
  let previous = -1
  for (const e of seq) {
    if (
      !valid(e?.id) ||
      !e.id ||
      ids.has(e.id) ||
      typeof e.kind !== 'string' ||
      typeof e.view !== 'string' ||
      !Object.hasOwn(actionNames, e.kind) ||
      !Object.hasOwn(actionViews, e.view) ||
      e.ms < previous ||
      ![e.ms, e.startMs, e.endMs, e.confirmed].every(valid) ||
      (e.elapsedMs != null && (e.kind !== 'pitch' || !valid(e.elapsedMs))) ||
      (e.initial != null &&
        (e.kind !== 'pitch' ||
          !valid(e.initial.ms) ||
          !valid(e.initial.confirmed) ||
          e.initial.ms < e.startMs ||
          e.initial.ms > e.initial.confirmed ||
          e.initial.confirmed > e.confirmed ||
          typeof e.initial.withBall !== 'boolean' ||
          (e.initial.elapsedMs != null && !valid(e.initial.elapsedMs)))) ||
      e.startMs > e.ms ||
      (e.shotStart != null && (!valid(e.shotStart) || e.shotStart > e.startMs)) ||
      e.ms > e.endMs ||
      e.endMs > e.confirmed ||
      !Array.isArray(e.signals) ||
      !e.signals.length ||
      !e.signals.every((key) => typeof key === 'string' && Object.hasOwn(signals, key)) ||
      (e.kind !== 'pitch' && e.signals.some((s) => contextFlags.has(s))) ||
      (e.signals.includes('batterRun') && (e.kind !== 'run' || ids.get(e.related) !== 'pitch')) ||
      (e.signals.some((key) => key === 'batLine' || key === 'swingArc') &&
        (e.kind !== 'swing' ||
          e.view !== 'plate' ||
          ids.get(e.related) !== 'pitch' ||
          !Array.isArray(e.player) ||
          e.player.length < 2)) ||
      (e.signals.includes('firstLane') && e.kind !== 'run') ||
      (e.signals.includes('fieldRise') &&
        (e.kind !== 'run' || e.view !== 'running' || e.player?.length < 6)) ||
      (e.signals.includes('besideFlight') &&
        (!['flight', 'throw'].includes(e.kind) ||
          e.view !== 'field' ||
          e.shotStart == null ||
          e.ball?.length < 7 ||
          e.player?.length < 8 ||
          !Array.isArray(e.player) ||
          !e.player.some((p) => p?.ms === e.ball?.[0]?.ms))) ||
      (e.signals.includes('highReturn') &&
        (e.kind !== 'throw' ||
          e.view !== 'field' ||
          e.shotStart == null ||
          !e.signals.includes('awayFromPlayer') ||
          e.ball?.length < 5 ||
          e.player?.length < 3)) ||
      (e.signals.includes('basePose') ||
        e.signals.includes('besideSlide') ||
        e.signals.includes('besideThrow')) !==
        (e.kind === 'stance') ||
      (e.signals.includes('besideThrow') &&
        (e.signals.length !== 1 ||
          e.shotStart == null ||
          !Array.isArray(e.player) ||
          e.player.some((p) => p?.diamond?.length !== 7) ||
          e.endMs - e.ms < 220)) ||
      e.signals.includes('walkingBack') !== (e.kind === 'walk') ||
      (e.signals.includes('trackingPan') && (!['flight', 'throw'].includes(e.kind) || e.view !== 'field')) ||
      (e.review != null && !['accept', 'reject'].includes(e.review)) ||
      (e.hold != null && (e.kind !== 'pitch' || e.hold !== true)) ||
      (e.related != null && !['pitch', 'repeat'].includes(ids.get(e.related)))
    )
      return false
    ids.set(e.id, e.kind)
    previous = e.ms
    if (
      e.platePlayers !== undefined &&
      (e.view !== 'plate' ||
        !['pitch', 'finish'].includes(e.kind) ||
        !e.platePlayers ||
        typeof e.platePlayers !== 'object' ||
        Array.isArray(e.platePlayers) ||
        !Object.keys(e.platePlayers).length ||
        Object.entries(e.platePlayers).some(
          ([role, points]) =>
            !['batter', 'catcher', 'umpire'].includes(role) ||
            !Array.isArray(points) ||
            points.length < 2 ||
            points.length > 36 ||
            points.some((p) => !Array.isArray(p?.joints))
        ))
    )
      return false
    if (
      e.signals.includes('timeSignal') !== (e.platePlayers?.umpire !== undefined) ||
      (e.platePlayers?.umpire &&
        (e.kind !== 'pitch' ||
          e.shotStart == null ||
          !e.platePlayers.batter ||
          !e.platePlayers.catcher ||
          !Array.isArray(e.ball) ||
          e.ball.length < 3 ||
          e.platePlayers.umpire.length < 3 ||
          e.platePlayers.umpire[0].ms < e.ms - 480 ||
          e.platePlayers.umpire[0].ms > e.ms - 45 ||
          e.platePlayers.umpire.at(-1).ms > e.ms + 310 ||
          e.platePlayers.umpire.at(-1).ms < e.ms ||
          e.platePlayers.umpire.at(-1).ms - e.platePlayers.umpire[0].ms < 150 ||
          e.platePlayers.umpire.some((p, i, a) => i && p.ms - a[i - 1].ms > 180)))
    )
      return false
    if (
      e.pitcherTail !== undefined &&
      (!Array.isArray(e.pitcherTail) ||
        !e.pitcherTail.length ||
        e.pitcherTail.length > tailSamples ||
        e.kind !== 'pitch' ||
        e.view !== 'plate' ||
        e.shotStart == null ||
        !e.player?.length ||
        e.ball?.length < 4 ||
        e.pitcherTail.some(
          (p, i) =>
            !p?.joints ||
            p.ms <= e.endMs ||
            p.ms - (i ? e.pitcherTail[i - 1] : e.player[e.player.length - 1])?.ms > 310
        ))
    )
      return false
    for (const path of [
      e.ball,
      e.player,
      ...Object.values(e.platePlayers ?? {}),
      ...(e.pitcherTail ? [e.pitcherTail] : [])
    ]) {
      if (
        !Array.isArray(path) ||
        path.length >
          (path === e.ball && e.view === 'field' && ['flight', 'throw'].includes(e.kind)
            ? fieldBallLimit
            : ballLimit) ||
        !path.every(
          (p, i) =>
            valid(p?.ms) &&
            p.ms >= e.startMs &&
            p.ms <= (path === e.pitcherTail ? e.ms + tailHorizon : e.endMs) &&
            (!i || p.ms > path[i - 1].ms) &&
            valid(p.x) &&
            p.x < 960 &&
            valid(p.y) &&
            p.y < 540 &&
            (p.outline == null || (path === e.player && e.signals.includes('headSlide'))) &&
            (p.foot == null || (valid(p.foot) && p.foot < 540)) &&
            (p.diamond == null ||
              (Array.isArray(p.diamond) &&
                (p.diamond.length === 7 ||
                  (path === e.player &&
                    p.diamond.length === 9 &&
                    (e.signals.includes('towardSecond') || e.signals.includes('coverSecond')) &&
                    validSecond(p.diamond)) ||
                  (path === e.player &&
                    p.foot != null &&
                    ((e.signals.includes('zoomSecond') &&
                      p.diamond.length === 13 &&
                      validSecond(p.diamond)) ||
                      (e.signals.includes('zoomThird') &&
                        p.diamond.length === 14 &&
                        validThird(p.diamond) &&
                        p.diamond[13] >= 190 &&
                        p.diamond[13] <= 480)) &&
                    p.diamond[9] >= 0 &&
                    p.diamond[9] < 960 &&
                    p.diamond[10] >= 0 &&
                    p.diamond[10] < 540 &&
                    p.diamond[11] >= 735 &&
                    p.diamond[11] <= 9400 &&
                    [0, 1].includes(p.diamond[12]))) &&
                p.diamond.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 10000) &&
                p.diamond[6] > 0 &&
                p.diamond[2] * p.diamond[5] - p.diamond[3] * p.diamond[4] < -1)) &&
            (p.pan == null ||
              (Array.isArray(p.pan) &&
                p.pan.length === 2 &&
                p.pan.every((n) => Number.isSafeInteger(n) && Math.abs(n) <= 1e6))) &&
            (p.joints == null ||
              (Array.isArray(p.joints) &&
                p.joints.length === 24 &&
                p.joints.every(
                  (n, j) =>
                    Number.isInteger(n) &&
                    n >= -1 &&
                    n < (j % 2 ? 540 : 960) &&
                    (n === -1) === (p.joints[j ^ 1] === -1)
                )))
        )
      )
        return false
    }
    if (e.signals.includes('obliqueMound') !== (e.kind === 'moundMotion')) return false
    if (
      e.kind === 'moundMotion' &&
      (e.view !== 'mound' ||
        e.signals.length !== 1 ||
        e.shotStart == null ||
        e.related != null ||
        e.ball.length ||
        e.startMs !== e.player[0]?.ms ||
        e.ms !== e.endMs ||
        e.endMs !== e.confirmed ||
        e.endMs !== e.player.at(-1)?.ms ||
        !moundMotion(e.player))
    )
      return false
    if (e.kind === 'run') lanes.set(e.id, e)
    if (e.kind === 'baseSignal') {
      const lane = lanes.get(e.approachId)
      const pitch = anchors.get(e.related)
      const found = baseSignal(e.player, e.signalTones)
      if (
        !pitch ||
        !lane ||
        !firstArea(lane) ||
        !found ||
        calls.has(e.related) ||
        e.shotStart == null ||
        e.shotStart !== lane.shotStart ||
        lane.related !== e.related ||
        e.view !== 'field' ||
        e.ball.length ||
        e.signals.length !== 1 ||
        e.signals[0] !== found.signal ||
        e.ms !== found.ms ||
        e.startMs !== e.player[0].ms ||
        lane.ms < pitch.ms ||
        e.startMs < lane.ms ||
        e.ms <= lane.ms ||
        e.endMs !== e.player.at(-1).ms ||
        e.endMs !== e.confirmed ||
        e.confirmed - pitch.ms > 9500 ||
        e.confirmed - lane.ms > 4500
      )
        return false
      calls.add(e.related)
    } else if (
      e.signals.includes('raisedCall') ||
      e.signals.includes('spreadCall') ||
      e.signalTones !== undefined ||
      e.approachId !== undefined
    )
      return false
    if (e.kind === 'return') {
      const p = anchors.get(e.related)
      const path = returnShape(returnOrigin(p), e.ball)
      if (
        !path ||
        returns.has(e.related) ||
        e.view !== 'plate' ||
        e.shotStart !== p.shotStart ||
        e.player.length ||
        e.ms !== e.startMs ||
        e.ms !== e.ball[0].ms ||
        e.ms < p.ms + returnDelay ||
        e.ms <= p.ball.at(-1).ms ||
        e.confirmed > p.ms + 4600 ||
        e.endMs !== e.confirmed ||
        e.endMs !== e.ball.at(-1).ms ||
        e.signals.length !== 1 + Number(path.gap) + Number(path.side) ||
        !e.signals.includes('fromPlate') ||
        e.signals.includes('aboveFrame') !== path.gap ||
        e.signals.includes('acrossInfield') !== path.side
      )
        return false
      returns.add(e.related)
    } else if (e.signals.some((k) => ['fromPlate', 'aboveFrame', 'acrossInfield'].includes(k))) return false
    if (e.kind === 'bunt') {
      if (
        !e.signals.includes('heldBat') ||
        !validBunt(e, anchors.get(e.related), valid) ||
        bats.has(e.related)
      )
        return false
      bats.set(e.related, e)
    } else {
      if (e.bat !== undefined || e.signals.includes('heldBat')) return false
      if (e.kind === 'swing' && e.related) {
        if (bats.get(e.related)?.kind === 'bunt') return false
        bats.set(e.related, e)
      }
    }
    if (e.jerseys !== undefined && !validJerseys(e)) return false
    if (e.tailJerseys !== undefined && !validJerseys(e, false, true)) return false
    if (e.fieldNumber !== undefined && !validFieldNumber(e)) return false
    if (
      e.kind === 'walk' &&
      (!e.fieldNumber ||
        e.related != null ||
        e.ball.length ||
        e.signals.length !== 1 ||
        e.ms !== e.startMs ||
        e.ms !== e.player[0]?.ms ||
        e.confirmed !== e.endMs ||
        e.player.at(-1)?.ms !== e.endMs ||
        e.fieldNumber.points.at(-1).ms !== e.endMs ||
        !walkingBack(e.player))
    )
      return false
    if (e.signals.includes('zoomSecond') || e.signals.includes('zoomThird')) {
      const frames = e.player.map((p) => p.diamond).filter((a) => a?.length >= 13)
      if (
        e.signals.includes('zoomSecond') === e.signals.includes('zoomThird') ||
        (e.signals.includes('zoomThird') &&
          e.signals.some((s) => s === 'headSlide' || s === 'besideSlide')) ||
        !['run', 'stance'].includes(e.kind) ||
        e.view !== 'running' ||
        e.shotStart == null ||
        ids.get(e.related) !== 'pitch' ||
        e.signals.some((s) =>
          ['firstLane', 'basePose', 'towardSecond', 'coverSecond', 'batterRun'].includes(s)
        ) ||
        frames.filter((a) => a[11] > 1270 && !a[12]).length < 3 ||
        frames.some((a) => a.slice(0, 9).some((v, i) => v !== frames[0][i]))
      )
        return false
    }
    if (e.signals.includes('headSlide') || e.signals.includes('besideSlide')) {
      const low = e.signals.includes('headSlide')
      if (
        low === e.signals.includes('besideSlide') ||
        e.kind !== (low ? 'run' : 'stance') ||
        e.view !== 'running' ||
        e.shotStart == null ||
        ids.get(e.related) !== 'pitch' ||
        e.signals.includes('basePose') ||
        e.ball.length ||
        e.player.length < 7 ||
        e.endMs - e.ms < 240 ||
        e.player.some(
          (p) =>
            p.foot == null ||
            (p.diamond && p.diamond.length !== 13) ||
            (low
              ? !Array.isArray(p.outline) ||
                p.outline.length !== 2 ||
                !p.outline.every((n) => valid(n) && n > 0 && n <= 350)
              : !p.joints)
        )
      )
        return false
    }
    if (e.signals.includes('towardSecond') || e.signals.includes('coverSecond')) {
      if (
        e.kind !== 'run' ||
        e.view !== 'running' ||
        e.related == null ||
        e.shotStart == null ||
        e.ball.length ||
        e.signals.includes('towardSecond') === e.signals.includes('coverSecond') ||
        e.player.length < 6 ||
        e.player.some((p) => p.foot == null || p.diamond?.length !== 9)
      )
        return false
    }
    if (e.signals.includes('backstop') || e.backstopHome !== undefined) {
      if (
        e.kind !== 'pitch' ||
        e.view !== 'plate' ||
        e.shotStart == null ||
        !valid(e.backstopHome) ||
        e.backstopHome >= 960 ||
        !e.signals.includes('backstop') ||
        !e.signals.includes('arms') ||
        !e.signals.includes('plate') ||
        !e.signals.includes('followThrough') ||
        e.ball.length ||
        e.player.length < 7 ||
        !e.platePlayers?.batter ||
        e.platePlayers.batter.length < 3 ||
        e.platePlayers.batter.some(
          (p, _, a) => !p.joints || (p.x - e.backstopHome) * (a[0].x - e.backstopHome) <= 0
        ) ||
        !e.platePlayers.batter.some((p) => Math.abs(p.ms - e.ms) <= 240) ||
        !e.player.some((p) => Math.abs(p.ms - e.ms) <= 138) ||
        e.player.some((p) => !p.joints) ||
        e.endMs - e.ms < 110 ||
        e.endMs - e.ms > 700
      )
        return false
      beforeCut.add(e.id)
    }
    const recovery = e.signals.filter((s) => s === 'legRecovery' || s === 'handRecovery')
    if (e.kind === 'finish' || recovery.length) {
      const wide = anchors.get(e.related)
      if (
        e.kind !== 'finish' ||
        e.view !== 'plate' ||
        e.ms !== e.shotStart ||
        e.startMs !== e.ms ||
        e.ball.length ||
        (e.related != null &&
          (!wide ||
            !beforeCut.delete(e.related) ||
            !e.signals.includes('legRecovery') ||
            e.ms <= wide.endMs ||
            e.ms - wide.endMs > 94 ||
            e.ms - wide.ms < 210 ||
            e.ms - wide.ms > 700 ||
            e.confirmed !== wide.confirmed)) ||
        e.player.length < 5 ||
        !e.platePlayers?.batter ||
        !e.platePlayers.catcher ||
        e.platePlayers.batter.length < 4 ||
        e.platePlayers.catcher.length < 3 ||
        (e.related != null &&
          (wide.platePlayers.batter.at(-1).x - wide.backstopHome) *
            (e.platePlayers.batter[0].x - e.platePlayers.catcher[0].x) >=
            0) ||
        e.confirmed !== e.endMs ||
        e.endMs - e.ms < 600 ||
        e.endMs - e.ms > 870 ||
        !e.signals.includes('plateReturn') ||
        e.signals.length !== 2 ||
        recovery.length !== 1 ||
        [e.player, ...Object.values(e.platePlayers)].some(
          (path) =>
            path[0].ms - e.ms > 103 || path.at(-1).ms - path[0].ms < 270 || path.some((p) => !p.joints)
        )
      )
        return false
    }
    if (e.batterJerseys !== undefined && !validJerseys(e, true)) return false
    if (e.signals.includes('risingBall')) {
      const pitch = anchors.get(e.related)
      if (
        e.kind !== 'contact' ||
        e.view !== 'plate' ||
        pitch?.view !== 'plate' ||
        !e.signals.includes('outgoing') ||
        pitch.ball.length < 5 ||
        e.ball.length < 4 ||
        e.ms !== e.ball[0].ms ||
        e.ms <= pitch.ms ||
        !e.ball.some((p) => e.ball[0].y - p.y > 65)
      )
        return false
    }
    if (e.signals.includes('exitTrack')) {
      const pitch = anchors.get(e.related)
      if (
        e.kind !== 'contact' ||
        e.view !== 'plate' ||
        pitch?.view !== 'plate' ||
        pitch.ball.length < 4 ||
        e.ball.length < 4 ||
        e.ms !== e.ball[0].ms ||
        e.ms <= pitch.ms ||
        !e.signals.includes('outgoing') ||
        !seq.some(
          (s) =>
            (s?.kind === 'swing' || s?.kind === 'bunt') &&
            s.related === e.related &&
            s.confirmed <= e.confirmed
        )
      )
        return false
    }
    if (e.plateWindow !== undefined && !validWindow(e)) return false
    if (
      e.signals.includes('fastArc') &&
      (!['pitch', 'repeat'].includes(e.kind) ||
        e.view !== 'plate' ||
        !e.signals.includes('plate') ||
        e.ball.length < 6 ||
        e.ball.at(-1).ms - e.ball[0].ms < 158 ||
        e.player.length < 3)
    )
      return false
    if (
      e.signals.includes('fadeArc') &&
      (!e.signals.includes('cutArrival') ||
        e.ball.length < 7 ||
        e.ball[0].ms < e.shotStart ||
        e.ball[0].ms > e.shotStart + 150 ||
        e.ball.at(-1).ms - e.ball[0].ms < 180 ||
        e.player.length < 3)
    )
      return false
    if (
      e.signals.includes('editedArc') &&
      (!['pitch', 'repeat'].includes(e.kind) ||
        e.view !== 'plate' ||
        !e.signals.includes('plateFlight') ||
        e.ball.length < 7 ||
        e.player.length < 5 ||
        e.ball.at(-1).ms - e.ball[0].ms < 200)
    )
      return false
    if (
      e.signals.includes('zoneArc') &&
      (!['pitch', 'repeat'].includes(e.kind) ||
        e.view !== 'plate' ||
        !e.signals.includes('plateFlight') ||
        e.ball.length < 6 ||
        e.player.length < 3 ||
        e.ball.at(-1).ms - e.ball[0].ms < 140)
    )
      return false
    const dissolve = e.signals.includes('dissolve')
    const deflection = e.signals.includes('deflection')
    if (
      e.signals.includes('movingPanel') &&
      (dissolve ||
        deflection ||
        !e.signals.includes('lateArrival') ||
        e.ball.length < 5 ||
        e.ball.at(-1).ms - e.ball[0].ms < 218 ||
        new Set(e.ball.map((p) => p.x + '/' + p.y)).size < 5)
    )
      return false
    if (
      (dissolve || deflection) &&
      ((dissolve && deflection) ||
        !e.signals.includes('lateArrival') ||
        e.ball.length < 4 ||
        e.ball[0].ms < e.shotStart ||
        e.ball[0].ms > e.shotStart + (deflection ? 145 : 143) ||
        new Set(e.ball.map((p) => p.x + '/' + p.y)).size < (deflection ? 3 : 4))
    )
      return false
    if (
      e.signals.includes('lateArrival') &&
      (!['pitch', 'repeat'].includes(e.kind) ||
        e.view !== 'plate' ||
        e.shotStart == null ||
        !e.signals.includes('plateFlight') ||
        e.ball.length < 4 ||
        (!dissolve && !deflection && e.ball[0].ms !== e.shotStart) ||
        e.ball.at(-1).ms - e.ball[0].ms < 90 ||
        e.player.length < 3)
    )
      return false
    if (
      e.signals.includes('cutArrival') &&
      (!['pitch', 'repeat'].includes(e.kind) ||
        e.view !== 'plate' ||
        e.shotStart == null ||
        e.ball.length < 5 ||
        !e.signals.includes('plateFlight'))
    )
      return false
    if (
      e.kind === 'stance' &&
      !e.signals.includes('besideSlide') &&
      (ids.get(e.related) !== 'pitch' ||
        e.view !== 'running' ||
        e.ball.length ||
        e.player.length < 4 ||
        e.player.some((p) => !p.diamond || p.foot == null || !p.joints) ||
        (e.uniform && e.uniform.role !== 'defense'))
    )
      return false
    if (e.uniform !== undefined && !validUniform(e, anchors.get(e.related))) return false
    if (e.kind === 'walk') walks.set(e.id, e)
    if (e.walkMatch !== undefined && !validWalkMatch(e, walks.get(e.walkMatch?.id))) return false
    if (e.kind === 'pitch') anchors.set(e.id, e)
  }
  return (
    !beforeCut.size &&
    validateFollow(data) &&
    validZoneMarks(data) &&
    validBanners(data) &&
    validPreviews(seq)
  )
}

export function validThird([hx, hy, ux, uy, vx, vy, w, x, y]) {
  if (
    w < 90 ||
    w > 179 ||
    ux < 0.97 * w ||
    vx > -0.97 * w ||
    uy >= 0 ||
    vy >= 0 ||
    hx < 290 ||
    hx > 780 ||
    hy < 273 ||
    hy > 494 ||
    x < 60 ||
    x > 540 ||
    y < 100 ||
    y > 452
  )
    return false
  const k = (2 * 19.4) / 18.45,
    r = (k * (3.85 * w - uy - vy)) / (3.85 * w - k * vy)
  return Math.hypot(x - hx - r * vx, y - hy - r * vy) < 0.24 * w
}

export function validSecond([hx, hy, ux, uy, vx, vy, w, bx, by]) {
  const depth = hy - by,
    mound = -(uy + vy)
  return (
    w >= 86 &&
    w <= 180 &&
    Math.abs(bx - hx) < w * 0.25 &&
    ux > 0 &&
    vx < 0 &&
    uy < 0 &&
    vy < 0 &&
    mound >= 42 &&
    depth > mound * 1.35 &&
    depth < mound * 1.94
  )
}
