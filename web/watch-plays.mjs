// The reader selects one visible event and freezes its evidence. Never infer
// a play from display copy, pins, suggested routes or smoothed player trails.
const labels = {
  basketball: {
    screen: ['스크린', '공을 몰고 동료 곁을 지나가요'],
    roll: ['픽앤롤', '막아 준 선수가 골밑으로 뛰어요'],
    pop: ['픽앤팝', '막아 준 선수가 밖으로 빠져요'],
    drive: ['골밑 돌파', '공을 몰고 안쪽으로 들어가요'],
    kickout: ['킥아웃', '안에서 외곽으로 공을 빼줘요'],
    break: ['속공 패스', '빠르게 넘어가며 공을 건네요'],
    reversal: ['반대편 패스', '코트 반대편으로 공을 넘겨요'],
    pass: ['패스 연결', '동료에게 공이 넘어가요']
  },
  tennis: {
    serve: ['서브 리턴', '서브와 리턴 타점을 이었어요'],
    line: ['직선 타구', '두 타점이 같은 쪽에 있어요'],
    cross: ['크로스', '두 타점이 대각선으로 이어져요'],
    middle: ['타점 연결', '네트 양쪽의 타점을 이었어요'],
    poach: ['복식 포치', '앞 선수가 가운데를 가로질러요']
  },
  baseball: {
    pitch: ['투구', '공의 움직임을 도식으로 보여줘요'],
    swing: ['투구·스윙', '투구와 함께 배트가 돌아가요'],
    departure: ['타자 출발', '타자가 타석에서 뛰어나가요']
  }
}

export function observedTactic(cue) {
  const { board, playEvidence, sport, t, at } = cue || {}
  if (
    !playEvidence ||
    !board ||
    !cue.phase ||
    !cue.key ||
    cue.scene == null ||
    cue.wait ||
    cue.inconclusive ||
    cue.obscured ||
    cue.gapped ||
    cue.delayed ||
    cue.leadIn ||
    cue.reviewPeriod ||
    cue.preview ||
    cue.approximate ||
    cue.verdict === 'reject' ||
    board.screen ||
    board.relative ||
    board.obscured ||
    board.gapped ||
    board.ballEstimated ||
    !Array.isArray(board.players) ||
    !board.players.some((p) => p && !p.estimated && !p.obscured) ||
    playEvidence.sport !== sport ||
    playEvidence.scene !== cue.scene ||
    playEvidence.key !== cue.key ||
    playEvidence.known !== at ||
    ![t, at, board.time].every(Number.isFinite) ||
    at < 0 ||
    at > board.time ||
    board.time > t ||
    t - board.time > 0.34 ||
    t - at > 2.4
  )
    return

  const { kind, confirmed, pass, times, moves = [] } = playEvidence
  const name = kind === 'extra' || kind === 'givego' ? 'pass' : kind
  const label = labels[sport]?.[name]
  if (
    !Array.isArray(label) ||
    !Array.isArray(board.size) ||
    board.size.length !== 2 ||
    !board.size.every(Number.isFinite)
  )
    return
  const [w, h] = board.size
  const tennis = sport === 'tennis'
  if (
    (sport === 'basketball' && (w !== 28 || h !== 15)) ||
    (tennis && (w !== 23.77 || h !== 10.97)) ||
    (sport === 'baseball' && (w < 88 || h !== w / 2 + 6 || playEvidence.segment !== board.segment))
  )
    return

  // Match the outer margins of the tennis map. A contact can be behind
  // the baseline or beyond a sideline. It is never a landing prediction.
  const mx = tennis ? 5.6 : 0,
    my = tennis ? 2.85 : 0
  const valid = (path) =>
    Array.isArray(path) &&
    path.length >= 2 &&
    path.length <= 120 &&
    path.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every(Number.isFinite) &&
        p[0] >= -mx &&
        p[0] <= w + mx &&
        p[1] >= -my &&
        p[1] <= h + my
    ) &&
    Math.hypot(path[0][0] - path.at(-1)[0], path[0][1] - path.at(-1)[1]) > 0.1
  if (!Array.isArray(moves) || !moves.every(valid)) return
  const movement = ['screen', 'roll', 'pop', 'drive', 'poach', 'departure'].includes(kind)
  if (movement) {
    if (pass || moves.length !== (kind === 'roll' || kind === 'pop' ? 2 : 1)) return
  } else if (
    !valid(pass) ||
    !Array.isArray(times) ||
    times.length !== 2 ||
    !times.every(Number.isFinite) ||
    !(0 <= times[0] && times[0] < times[1] && times[1] <= at)
  )
    return

  const title = confirmed ? label[0] : label[0] + ' 추정'
  return {
    title,
    note: label[1],
    at,
    passes: pass ? [pass] : [],
    moves,
    lines: [],
    ...(pass ? { passTimes: [times] } : {})
  }
}
