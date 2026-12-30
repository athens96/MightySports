const endsMethods = {
  native: '앱 · 10Hz',
  first: '앱 · 5Hz',
  raw: '앱 · 25Hz',
  wide: '10Hz · 1.55m',
  long: '10Hz · 1.55m · 긴 속도 구간'
}
const endsFeed = { reread: '독일 · 재주석 3경기', sample: 'Metrica · 샘플 3경기' }
const endsModes = { utc: '원본 시각', aligned: 'PathCRF 동기화', reviewed: 'ELASTIC 재주석' }
const endsTerm = {
  visible: '선수와 공 관측',
  close: '거리 이내',
  owner: '가장 가깝고 경합 없음',
  touch: '앱 접촉 기록',
  passed: '송수신 일대일 연결'
}
const endsLost = {
  taken: '다른 출력에 연결됨',
  start: '두 선수와 송신 시각',
  end: '두 선수와 수신 시각',
  sender: '송신자와 송신 시각',
  receiver: '수신자와 수신 시각',
  unlinked: '단서 부족'
}

function twoEndsView() {
  const e = F.ends
  const title = (k) => [k, k + ' · ' + e.names[k]]
  const groups = Object.entries(endsFeed).flatMap(([k, name]) => [[k, name], ...e.sets[k].keys.map(title)])
  return (
    `<div class="toolbar">
    ${select('ends-group', '양쪽 주석을 보유한 경기', groups, 'reread', true)}
    ${select('ends-arm', '앱 및 거리 실험', Object.entries(endsMethods), 'native')}
    </div>
    <div class="stack" id="ends-score" aria-live="polite"></div>` +
    panel(
      '공과 가장 가까이 있었는데도 놓친 패스',
      `<div class="toolbar">
      ${select(
        'ends-rate',
        '검토할 빈도',
        [
          [25, '25Hz'],
          [10, '10Hz'],
          [5, '5Hz']
        ],
        25
      )}
      ${select(
        'ends-distance',
        '검토할 거리',
        [
          [0, '0.55m'],
          [1, '0.85m'],
          [2, '1.15m'],
          [3, '1.55m']
        ],
        2
      )}
    </div><div id="ends-range"></div>`,
      '같은 여섯 경기를 거리 4종과 처리 빈도 3종으로 반복했습니다. 위에서 선택한 경기 범위를 유지합니다. 거리 실험은 앱의 기본 설정에 반영하지 않았습니다.'
    ) +
    panel(
      '거리 조건을 고른 뒤 남은 네 경기에서 확인',
      `<div class="toolbar">${select('ends-follow', '추가 송신 시각 검증', [['all', '독일 · 추가 4경기'], ['direct', '기존 시각을 대조한 3경기'], ...e.transfer.all.keys.map(title)], 'all', true)}</div><div id="ends-extra"></div>`,
      '네 경기 모두 뒤셀도르프가 출전했습니다. 연구진의 수신 시각이 없는 경기이므로 양쪽 선수와 동기화한 송신 시각만 확인합니다. 위 여섯 경기와 분모가 다릅니다.'
    )
  )
}

function endsClocks(v, q) {
  const delta = v.clock.summary
  const rows = Object.entries(endsModes).map(([key, name]) => {
    const r = delta[key],
      t = r.tolerance
    return [name, num(t['0.2']), num(t['0.6']), num(t['1.0']), fmt(r.delta.medianAbs, 3), fmt(r.delta.p90Abs, 3)]
  })
  const base = delta.utc,
    other = delta.aligned
  const why = q.bridge,
    a = q.eligibility
  return panel(
    '같은 송신 기록에서 시계만 바꾸면',
    table(
      '재주석 시각과의 절대 차이와 송신 일치 수',
      ['송신 기준', '±0.2초', '±0.6초', '±1초', '차이 중앙값(초)', '차이 상위 10% 경계(초)'],
      rows
    ) +
      `<p>원본에서 재주석 시각으로 바꾼 경우 ±0.6초에 ${num(base.same)}건이 공통, ${num(base.gained)}건이 새로 연결, ${num(base.lost)}건이 빠집니다. 동기화 시각에서 재주석으로 바꾸면 ${num(other.gained)}건이 추가되고 ${num(other.lost)}건이 빠집니다.</p>` +
      details(
        '제외된 기록과 시각 자료의 관계',
        `<p>성공 표기 중 수신자가 없는 ${num(a.unknown)}건, 경기장 밖 ${num(a.out)}건, 상대 팀 ${num(a.opponent)}건을 분리했습니다. 실패 표기 중 같은 팀이 받은 ${num(a.failedSame)}건도 주 평가에서 뺐습니다. 분모로 남긴 송수신은 ${num(a.include)}건입니다.</p>
      <p>다시 원본 시각·송신자 연결 실패 ${num(why.absent)}건, 사건 유형 차이 ${num(why.kind)}건, 성공 여부 차이 ${num(why.status)}건, 수신자 차이 ${num(why.recipient)}건, 동기화 프레임 누락 ${num(why.noTime)}건을 제외한 교집합 ${num(why.common)}건만 이 표에 남겼습니다.</p>
      <p>재주석은 수정한 사건의 송수신 시각을 세 주석의 중앙값으로 나타낸 공개 자료입니다. PathCRF의 정렬 자료, 재주석, 원본은 기초 자료나 연구진이 겹칩니다. 같은 경기를 다른 시계로 비교한 결과입니다.</p>`
      ),
    `${num(v.clock.n)}건 · 전후반, 원본 UTC 밀리초, 유형, 양쪽 선수가 모두 같은 패스입니다. 앱 출력을 그대로 두고 송신 시각 기준만 바꿨습니다.`
  )
}

function endsResult(e, arm) {
  const q = e.quality,
    v = e.methods[arm],
    s = v.linked
  const labels = Object.entries(endsMethods)
  const methods = labels.map(([k, name]) => [name, e.methods[k]])
  const stages = Object.entries(endsLost).map(([k, label]) => [
    label,
    ratio(v.errors[k], v.fp),
    num(v.errors[k]) + '건',
    'cool'
  ])
  const thresholds = [
    ['both', '송신과 수신 모두'],
    ['start', '송신 시각만'],
    ['end', '수신 시각만']
  ].map(([k, n]) => [n, ...v.sensitivity[k].map(num)])
  const chains = methods.map(([name, r]) => [
    name,
    num(r.linked.left),
    num(r.linked.right),
    num(r.linked.both),
    num(r.linked.chain),
    share(r.linked.chain, r.linked.ref)
  ])
  const positions = q.positions
  const input =
    e.source === 'reread'
      ? '세 명의 주석 시각을 중앙값으로 정리한 독일 경기입니다. 수신자와 성공 표기에 충돌이 없는 같은 팀 전달을 기준으로 삼았습니다.'
      : '샘플 1·2는 이전 개발에 쓰였고 3은 기본 28경기 검사에도 들어 있습니다. 추적과 사건이 같은 공급사의 자료입니다.'
  return (
    cards(
      stat('송수신 일치', box(v.tp, v.ref), endsMethods[arm] + ' · ' + pct(v.recall)),
      stat('출력 중 일치', pct(v.precision), box(v.tp, v.pred) + '건'),
      stat('연속 두 패스', box(s.chain, s.ref), '기준과 출력에서 모두 연속'),
      stat('수신 확인 지연', num(v.timing.latency.medianAbs * 1000) + 'ms', '연결된 앱 수신부터 확정까지 중앙값')
    ) +
    panel(
      '선수 두 명과 두 시각으로 같은 패스 찾기',
      performance('경기별 송수신 일치', methods) +
        `<p>${input} 송수신 시각이 같은 기준 ${num(q.simultaneous)}건도 남겼습니다. 그중 ${num(v.simultaneous)}건이 연결됐습니다. 기준 프레임에 선수 또는 공의 위치가 빠진 패스는 ${num(q.missing)}건입니다.</p>` +
        details(
          '두 시각의 오차와 허용 범위',
          table('허용 범위별 패스 수', ['대조 조건', '±0.2초', '±0.6초', '±1초'], thresholds) +
            `<p>두 시각이 0.6초 이내로 일치한 경우에 한해 송신 절대 오차 중앙값은 ${fmt(v.timing.from.medianAbs, 3)}초, 수신은 ${fmt(v.timing.t.medianAbs, 3)}초입니다. 수신 선수를 같은 팀의 다음 등록 선수로 바꾸면 ${num(v.checks.wrong)}건, 전후반별로 시각을 60초 순환 이동하면 ${num(v.checks.shift)}건이 연결됩니다.</p>
        <p>기준 시각의 공·선수 간격 중앙값은 송신 ${fmt(positions.from.medianAbs, 2)}m(${num(positions.from.n)}건), 수신 ${fmt(positions.t.medianAbs, 2)}m(${num(positions.t.n)}건)입니다. 송신 ${num(positions.from.near)}건과 수신 ${num(positions.t.near)}건에서는 20cm 이내입니다. 위치를 기록한 방법에 따라 접촉 난이도도 달라질 수 있습니다.</p>
        ${e.source === 'sample' ? `<p>CSV에서 교체 전후 한 팀의 좌표 12개가 동시에 존재한 횟수는 팀별 프레임 합계 ${num(q.extra)}회입니다. 샘플 3은 추적 형식이 달라 이 수에 포함하지 않습니다.</p>` : ''}`
        ) +
        details(
          '연결되지 않은 앱 출력 ' + num(v.fp) + '건',
          bars(stages) +
            `<p>남은 출력마다 위에서부터 처음 해당하는 사유를 붙입니다. 첫 항목은 일대일 연결에서 밀려난 경우입니다. 아래 항목은 부분 단서를 설명하므로 일치 건수에 합산하지 않습니다.</p>`
        ),
      '같은 전후반·팀에서 보내고 받은 선수가 같고 각 시각이 0.6초 이내인 경우만 한 번 연결합니다. 지연은 앱 내부에서 수신을 확정하기까지 필요한 관측 시간입니다.'
    ) +
    (v.clock ? endsClocks(v, q) : '') +
    panel(
      '연속 두 패스에서 전개가 남았나',
      table(
        '중간 연결이 이어진 패스',
        ['설정', '앞 전달', '뒤 전달', '둘 다', '연속 출력', '전체 중 연속'],
        chains
      ) +
        `<p>${endsMethods[arm]}에서 ${num(s.both)}쌍을 모두 찾았고, ${num(s.ordered)}쌍은 순서까지 맞았습니다. 그중 ${num(s.chain)}쌍은 사이에 다른 패스가 끼지 않았습니다.</p>`,
      `기준에서 연달아 나오는 양수 길이의 패스 가운데 앞 수신자가 4초 안에 다음 패스를 보낸 ${num(s.ref)}쌍입니다. 사이의 소유권 변화나 드리블 여부는 확인하지 않았습니다.`
    )
  )
}

function endsGrid(e, rate, index) {
  const d = e.matrix[rate],
    q = d.items[index],
    native = d.items[d.native]
  const v = q.vsRate
  const headers = d.items.map((r, i) => r.radius + 'm' + (i === index ? ' · 선택' : ''))
  const results = [25, 10, 5].map((hz) => {
    const line = e.matrix[hz]
    return [
      hz + 'Hz',
      ...line.items.map(
        (r, j) =>
          `${pct(r.f1, 2)}${j === line.native ? ' · 앱' : ''}<br><small>${num(r.tp)} / ${num(r.pred)}</small>`
      )
    ]
  })
  const steps = Object.entries(endsTerm).map(([k, name]) => [
    name,
    ...['from', 't', 'both'].map((a) => num(q.gates[a][k])),
    share(q.gates.both[k], q.ref)
  ])
  const byRate = d.items.map((t, i) => [t.radius + 'm' + (i === d.native ? ' · 앱' : ''), t])
  return (
    cards(
      stat(rate + 'Hz · ' + q.radius + 'm', box(q.tp, q.ref), '송수신 일치 · ' + pct(q.recall)),
      stat('출력 중 일치', pct(q.precision), box(q.tp, q.pred) + '건'),
      stat('새로 연결', num(v.gained) + '건', '기본 ' + native.radius + 'm와 비교'),
      stat('사라진 연결', num(v.lost) + '건', '같은 처리 빈도로 비교', v.lost ? 'warn' : '')
    ) +
    table('각 칸은 F1과 연결 수 및 출력 수', ['빈도', ...headers], results) +
    `<p class="small">각 칸은 F1, 아래 숫자는 연결 수 / 출력 수입니다. ‘앱’은 현재 처리 빈도별 기본 거리입니다. 25Hz에서 0.55m로 좁아지는 조건을 포함합니다.</p>` +
    table('선택한 거리에서의 송수신 단계', ['조건', '송신', '수신', '양쪽', '양쪽 비율'], steps) +
    `<p>${num(d.frames)}개 확인 시점에서 공과 가장 가까운 선수를 ${num(q.owners)}번 정했습니다. 이 중 ${num(q.contacts)}번은 속력 변화 등 접촉 조건도 통과했습니다. 위 표의 분모는 패스 ${num(q.ref)}건입니다.</p>` +
    details(
      rate + 'Hz 거리별 정밀도와 재현율',
      performance('선택 빈도에서 거리만 바꾼 결과', byRate) +
        `<p>각 기록 시각 전후 0.6초 중 한 번이라도 있었는지 봤습니다. 공과 두 선수의 거리가 25cm 미만 차이 나면 소유자를 정하지 않습니다. 양쪽 선수 모두 접촉이 있더라도 중간의 다른 접촉이나 거리·시간 제한으로 패스가 성립하지 않을 수 있습니다. 마지막 줄만 양쪽을 같은 패스로 일대일 연결한 수입니다.</p>`
    )
  )
}

function endsConfirmation(e, key) {
  const t = e.transfer[key],
    methods = t.methods
  const now = methods[e.plan],
    before = methods[e.baseline]
  const changes = now.vsPrevious
  const names = {
    '25-0.55': '25Hz · 0.55m 기본',
    '25-0.85': '25Hz · 0.85m',
    '25-1.15': '25Hz · 1.15m 사전 선택',
    '25-1.55': '25Hz · 1.55m',
    5: '앱 · 5Hz',
    10: '앱 · 10Hz'
  }
  const check = t.keys.map((k) => {
    const m = e.transfer[k].methods,
      a = m[e.baseline],
      b = m[e.plan]
    return [esc(e.names[k]), num(a.tp), num(b.tp), num(b.ref), pct(a.f1), pct(b.f1)]
  })
  return (
    cards(
      stat('25Hz 기본', box(before.tp, before.ref), '0.55m · F1 ' + pct(before.f1)),
      stat('사전에 고른 거리', box(now.tp, t.known), '1.15m · F1 ' + pct(now.f1)),
      stat(
        '공통 연결',
        num(changes.same) + '건',
        '새 연결 ' + num(changes.gained) + ' · 사라짐 ' + num(changes.lost)
      ),
      stat('자료 내 재현율 하한', pct(now.conservative), num(t.total - t.known) + '건의 시각 누락 포함')
    ) +
    table('경기별 송신 일치와 F1', ['경기', '0.55m', '1.15m', '기준', '기본 F1', '선택 F1'], check) +
    `<p>${num(t.keys.length)}경기 중 ${num(t.direct)}경기의 원래 시각을 UTC 밀리초까지 확인했습니다. ${t.direct === t.keys.length ? '' : 'J03WR9는 전후반과 등번호, 원본 시각순으로 확인했습니다.'} 동기화 시각 대신 원래 시각을 쓰면 ${num(now.utc)}건, 수신 선수를 바꾸면 ${num(now.wrong)}건, 시각을 60초 순환 이동하면 ${num(now.shift)}건이 연결됩니다.</p>` +
    details(
      '다른 거리와 기본 주기도 함께 보기',
      performance(
        '별도 송신 대조',
        [e.baseline, e.plan, '25-0.85', '25-1.55', '10', '5'].map((k) => [names[k], methods[k]])
      ) +
        `<p>앞선 독일 세 경기의 결과로 1.15m를 선택한 후 이 네 경기에서 확인했습니다. 기존 주기의 성적은 먼저 봤습니다. 표에는 다른 거리의 결과도 표시하되 미리 고른 비교 기준은 유지했습니다.</p>`
    ) +
    note(
      '모든 측정은 공개 좌표를 사용했습니다. 화면에서 공을 놓치거나 선수 신원이 바뀌는 영향과 재주석에 남을 수 있는 오차는 별도입니다.',
      true
    )
  )
}

function bindTwoEnds() {
  const e = F.ends
  const group = $('#ends-group'),
    arm = $('#ends-arm'),
    rate = $('#ends-rate'),
    distance = $('#ends-distance'),
    other = $('#ends-follow')
  function measure() {
    $('#ends-range').innerHTML = endsGrid(e.sets[group.value], rate.value, Number(distance.value))
  }
  function draw() {
    $('#ends-score').innerHTML = endsResult(e.sets[group.value], arm.value)
    measure()
  }
  group.onchange = arm.onchange = draw
  rate.onchange = distance.onchange = measure
  other.onchange = () => {
    $('#ends-extra').innerHTML = endsConfirmation(e, other.value)
  }
  draw()
  other.onchange()
}
