const courseYears = {
  late: '2021년 · 평가',
  late_atp: '2021년 · 남자',
  late_wta: '2021년 · 여자',
  late_ausopen: '2021년 · 호주오픈',
  late_frenchopen: '2021년 · 롤랑가로스',
  early: '2019~2020년 · 기준 설정',
  all: '합계 · 탐색 포함'
}
const courseKeys = {
  target: '타구의 목표 방향',
  depth: '리턴 깊이',
  service: '서브 방향',
  route: '대각·직선',
  change: '코스 전환',
  provider: '원자료의 서브 표기',
  winner: '원자료의 위너 방향'
}
const courseSegments = {
  all: '전체',
  first: '첫 서브',
  second: '두 번째 서브',
  ad: '애드 코트',
  deuce: '듀스 코트',
  receive: '리턴',
  third: '서버의 다음 타구',
  later: '네 번째 타구부터'
}
const courseZones = {
  target: ['포핸드 쪽', '중앙', '백핸드 쪽'],
  service: ['바깥쪽', '몸쪽', '중앙선'],
  route: ['대각', '직선'],
  change: ['전환', '유지'],
  depth: ['짧음', '중간', '깊음']
}
const courseTitles = {
  thirds: '서비스 박스 3등분',
  calibrated: '서브 경계 보정',
  source: '원자료의 방향 표기',
  majority: '기존 다수 범주로 고정',
  bounce: '실제 첫 착지점',
  next: '상대의 다음 공 타점',
  baseline: '베이스라인 통과 예상',
  adjusted: '통과 예상과 구역 보정',
  mirror: '좌우 뒤집기',
  app: '앱 규칙 · 공 타점 두 개',
  landing: '앱 규칙 · 타점과 착지점',
  projected: '예상 코스 · 중앙 보류',
  signs: '예상 코스 · 좌우만 구분',
  sides: '중심선 건넘 여부'
}
const courseFav = {
  target: 'adjusted',
  depth: 'bounce',
  service: 'calibrated',
  route: 'app',
  change: 'app',
  provider: 'thirds',
  winner: 'landing'
}
const courseDescriptions = {
  target:
    '수기 표기는 상대 베이스라인을 지나거나 지날 것으로 보이는 방향입니다. 가상의 오른손 수신자를 기준으로 좌우를 읽습니다. 통과점은 공 타점에서 첫 착지점까지의 직선을 연장한 추정입니다.',
  depth:
    '리턴이 처음 닿은 지점을 서비스 라인과 그 뒤에서 베이스라인까지의 중점으로 나눕니다. 이후 상대가 친 위치는 착지 이후 이동한 거리가 더해집니다.',
  service:
    '사람이 기입한 서브 방향과 비교합니다. 양쪽에서 첫 시도와 두 번째 시도가 일치하고 방향·좌표가 있는 마지막 유효 시도만 포함합니다.',
  route:
    '서브 이후 연속 타구 두 개가 모두 측면으로 기록됐을 때만 비교합니다. 상대 시점에서 같은 쪽을 연달아 겨냥하면 대각선으로 해석합니다. 직접 표기된 대각 라벨과 다를 수 있습니다.',
  change:
    '연속한 세 타구의 목표가 모두 측면일 때만 대각과 직선이 서로 바뀌었는지 확인합니다. 하나라도 중앙으로 판정하면 전환을 보류합니다. 같은 코스를 유지한 횟수도 일치에 포함됩니다.',
  provider:
    'CourtVision 자료 안에서 서브 착지 좌표와 방향 표기를 비교합니다. 같은 위치 정보로 표기를 생성했을 가능성이 있어 사람과의 일치율로 해석할 수 없습니다.',
  winner:
    '별도 위너 표기가 있고 실제 마지막 타점과 착지를 연결할 수 있을 때만 비교합니다. 에이스는 제외합니다. 이 방향 값은 같은 좌표에서 파생됐을 수 있습니다.'
}
const courseFit = {
  fixed: '고정 폭',
  earlier: '기존 82경기',
  otherWriter: '같은 기록자 제외',
  otherPlayers: '출전한 두 선수 제외',
  neither: '기록자와 선수 모두 제외'
}
const courseDiff = (x) => (Number.isFinite(x) ? (x > 0 ? '+' : '') + fmt(x * 100, 2) + '%p' : '—')
function coursePage() {
  const d = D.placements,
    q = d.files,
    r = d.blocks.all
  return (
    cards(
      stat('원본 자료', num(q.files) + '경기', num(q.positions) + '개 순간 좌표'),
      stat('단식 본선', num(r.games) + '경기', num(q.rally) + '회 랠리 내 교환'),
      stat('수기 대조', num(q.paired) + '경기', num(q.linked) + '개 포인트 · 같은 순서'),
      stat('앱 함수 검사', num(d.checks) + '회', num(d.tests) + '회 순서 교차 확인')
    ) +
    note(
      '선수 발의 위치와 실제 시각이 없는 자료입니다. 앱이 두 선수 위치를 비교하는 함수에 공의 타점이나 착지를 대신 넣었습니다. 아래 결과는 화면에서 공을 검출한 정확도나 선수 추적 정확도로 볼 수 없습니다.',
      true
    ) +
    panel(
      '어디를 겨냥했고 코스가 바뀌었나',
      `<div class="toolbar">${select('course-year', '평가 범위', Object.entries(courseYears), 'late')}${select('course-key', '비교 항목', Object.entries(courseKeys), 'target')}<span id="course-views"></span></div>
 <div id="course-main"></div><div class="toolbar" id="course-methods"></div><div id="course-classes"></div>`
    ) +
    panel(
      '같은 선수·기록자가 없어도 유지되나',
      `<div class="toolbar">${select(
        'repeat-key',
        '문턱 보정 항목',
        [
          ['target', courseKeys.target],
          ['service', courseKeys.service]
        ],
        'target'
      )}</div><div id="course-repeat"></div>`,
      '2021년 54경기에서 하나씩 따로 보정한 후속 확인입니다. 위 평가 범위와는 독립적으로 표시합니다.'
    ) +
    details('805경기에서 타구를 남긴 조건', coursePool()) +
    majorAttribution()
  )
}
function coursePool() {
  const d = D.placements,
    x = d.files,
    b = d.blocks.all,
    a = b.annotations
  const records = [
    ['궤적 파일과 포인트 파일을 연결', x.files, '복식 9경기·예선 4경기 포함'],
    ['단식 본선', x.primary, '빈 궤적 파일도 분모에 유지'],
    ['포인트 결과', x.points, '최종 시도만 계산'],
    ['더블폴트 제외', x.legal, '첫 서브 실패로 중복 득점 방지'],
    ['궤적 있음', x.tracked, '타점 번호와 시도 확인 전'],
    ['연속 타점 확인', x.ordered, '순서 및 첫 타점 좌표 일치'],
    ['양쪽 코트 번갈아 확인', x.orderedSides, '공의 타점 기준'],
    ['수기 포인트 일치', x.linked, '일치한 136경기 · 별도 분모'],
    ['시도 일치', x.agreed, '서브 차수 기준'],
    ['유효한 서브', x.humanLegal, '더블폴트 제외'],
    ['기호 판독 보완 전', x.parsed, '리턴에만 깊이 허용'],
    ['기호 판독 보완 후', a.parsed, '그 외 타구의 추가 숫자 분리'],
    ['기호 수와 타격 수 일치', a.counted, '좌표와 표기 수준의 비교 가능']
  ]
  return (
    table(
      '자료 품질과 제외 항목',
      ['단계', '개수', '범위'],
      records.map(([v, n, k]) => [v, num(n), k])
    ) +
    `<p>원본 전체에서 궤적 파일 ${num(x.empty)}개는 비어 있고 포인트 파일 ${num(x.missingColumns)}개에는 별도 선수·누계 열이 없습니다. 고정 목록의 선수 ID와 서브 순서로 확인합니다. 공이 사라진 시점은 생성하지 않았습니다. 코스 조건은 기호가 없는 타구를 이어 붙이지 않습니다.</p>
 <p>수기 방향 대조에는 서브 ${num(a.chartServe)}회와 랠리 안의 ${num(a.targets)}개 타구가 남았습니다. 리턴 깊이 표기 ${num(a.returns)}개는 일부 타구와 겹칩니다. 관측 개수를 더해 경기 수로 환산할 수 없습니다.</p>`
  )
}
function courseZonesView(k, m) {
  const cfg = D.placements.calibration
  let parts
  if (k === 'service' || k === 'provider') {
    if (!['calibrated', 'thirds'].includes(m)) return ''
    const [a, b] = m === 'calibrated' ? cfg.serve : [4.115 / 3, (2 * 4.115) / 3]
    parts = [
      ['중앙선', a],
      ['몸쪽', b - a],
      ['바깥쪽', 4.115 - b]
    ]
  } else if (k === 'target') {
    if (m === 'majority') return ''
    const center = m === 'adjusted' ? cfg.center : 8.23 * 0.2
    parts = [
      ['포핸드 쪽', 4.115 - center],
      ['중앙', center * 2],
      ['백핸드 쪽', 4.115 - center]
    ]
  } else if (k === 'depth' && m !== 'majority') {
    parts = [
      ['짧음', 6.4],
      ['중간', 2.7425],
      ['깊음', 2.7425]
    ]
  } else return ''
  const total = parts.reduce((n, r) => n + r[1], 0)
  let position = 4
  const colors = ['#bce9ed', '#e9eff5', '#fce2b7']
  const diagram = parts
    .map(([name, metres], j) => {
      const x = position,
        w = (590 * metres) / total
      position += w
      return `<rect x="${x}" y="6" width="${w - 1.2}" height="58" fill="${colors[j]}" rx="3"/><text x="${x + w / 2}" y="29">${name}</text><text x="${x + w / 2}" y="49">${fmt(metres, 2)}m</text>`
    })
    .join('')
  const label =
    k === 'depth'
      ? '네트부터 베이스라인까지의 거리'
      : k === 'target'
        ? '단식 코트 좌우 구역의 폭'
        : '서비스 박스의 중앙선에서 바깥선까지의 폭'
  return `<p class="small">${label}</p><svg viewBox="0 0 598 68" role="img" aria-label="${label}" style="width:100%;max-width:700px;display:block"><g text-anchor="middle" font-size="14" fill="#102633">${diagram}</g></svg>`
}
function courseFocus(s, k, t) {
  const p = D.placements.blocks[s],
    q = p.tasks[k][t],
    base = q.methods[q.base],
    fav = q.methods[courseFav[k]]
  const group =
    k === 'provider' || k === 'winner'
      ? '원자료 내부 대조'
      : k === 'route' || k === 'change'
        ? '수기 표기에서 유도'
        : '수기 표기 대조'
  const all = Object.entries(q.methods).map(([name, r]) => [
    courseTitles[name],
    num(r.hits),
    num(r.rated),
    pct(r.accuracy, 2),
    pct(r.coverage),
    pct(r.decided, 2),
    pct(r.macro),
    courseDiff(r.delta),
    r.interval ? r.interval.map(courseDiff).join(' ~ ') : '—'
  ])
  return (
    `<p>${badge(group)} ${courseDescriptions[k]}</p>` +
    cards(
      stat('비교 타구·구간', num(q.n), num(q.contributors) + '경기 · 분모에 기여'),
      stat('기준 전체 일치', pct(base.accuracy), courseTitles[q.base]),
      stat('주요 방식 전체 일치', pct(fav.accuracy), courseTitles[courseFav[k]]),
      stat('주요 방식 보류', num(fav.n - fav.rated) + '건', '답한 경우만 보면 ' + pct(fav.decided))
    ) +
    table(
      '같은 타구와 다른 방향 기준',
      [
        '방법',
        '일치',
        '판정',
        '전체 중 일치',
        '판정률',
        '판정 중 일치',
        '범주별 평균',
        '기준과 차이',
        '경기별 95% 구간'
      ],
      all
    ) +
    `<p>기준은 ${courseTitles[q.base]}입니다. 범주별 평균은 각 표기 범주에서 정답을 낸 비율을 똑같이 가중합니다. 보류를 포함한 전체 대비 차이는 %p로 표시합니다. ${s === 'late' && t === 'all' ? '대상 경기 단위로 4,000번 다시 뽑은 차이의 95% 구간입니다.' : '구간은 2021년 전체의 모든 타구를 선택하면 표시됩니다.'}</p>` +
    (k === 'change' || k === 'route'
      ? note(
          '대각과 직선이 분명한 측면 타구만 포함합니다. 애초에 중앙으로 기록한 공은 이 분모에서 빠지므로 일반 랠리의 방향 정확도보다 높게 나올 수 있습니다.',
          true
        )
      : '')
  )
}
function courseMatrix(q, k, method) {
  const d = q.methods[method],
    headers = courseZones[k === 'provider' ? 'service' : k === 'winner' ? 'route' : k]
  const rows = d.matrix.map((v, i) => [
    headers[i],
    ...v.slice(1).map(num),
    num(v[0]),
    share(
      v[i + 1],
      v.reduce((a, b) => a + b, 0)
    )
  ])
  return (
    courseZonesView(k, method) +
    table('수기 또는 원자료와 판정', ['기록 ↓ · 판정 →', ...headers, '보류', '범주 내 일치'], rows) +
    `<p>기준과 비교해 ${num(d.gain)}건을 새로 맞히고 ${num(d.loss)}건을 놓쳤습니다. 일치 건수가 늘어난 경기는 ${num(d.better)}개, 줄어든 경기는 ${num(d.worse)}개, 같은 경기는 ${num(d.equal)}개입니다.</p>`
  )
}
function courseRepeat(k) {
  const r = D.placements.repeat
  const rows = Object.entries(r.scores[k]).map(([label, v]) => [
    courseFit[label],
    v.fit ? v.fit.join('~') : '—',
    box(v.hits, v.n),
    pct(v.accuracy, 2),
    courseDiff(v.vsFixed.delta),
    v.vsFixed.interval?.map(courseDiff).join(' ~ ') || '—',
    box(v.vsFixed.better, v.vsFixed.worse)
  ])
  return (
    table(
      '평가 경기의 선수·기여자 중복 제외',
      [
        '기준 설정',
        '과거 경기 수',
        '일치 / 대상',
        '전체 중 일치',
        '고정 폭과 차이',
        '경기별 95% 구간',
        '개선 / 하락 경기'
      ],
      rows
    ) +
    `<p>${num(r.n)}경기 중 초기 자료와 같은 기록자는 ${num(r.writer)}경기, 선수 한 명 이상이 겹친 경우는 ${num(r.overlap)}경기였습니다. 둘 다 새로운 경우는 ${num(r.new)}경기입니다. 기록자란의 표기가 같은 경우 한 사람으로 간주했습니다. 같은 자료에서 나온 결과를 확인한 뒤 추가한 실험입니다.</p>` +
    note(
      k === 'service'
        ? '서브는 같은 기록자를 제외하면 보정 효과가 작아집니다. 몸쪽과 중앙선 쪽의 판정은 기록자에 따라 달라질 수 있습니다.'
        : '고정 폭은 베이스라인을 지나는 지점에서 단식 폭의 중앙 40%를 사용합니다. 과거 전체로 보정하면 중앙 폭은 4.20m입니다. 기준 설정과 2021년 확인 경기의 선수·기록자 중복을 따로 시험했습니다.'
    )
  )
}
function bindCourse() {
  const key = () => $('#course-key').value
  const year = () => $('#course-year').value
  const views = () => D.placements.blocks[year()].tasks[key()]
  const selected = () => views()[$('#course-view').value]
  function matrix() {
    $('#course-classes').innerHTML = courseMatrix(selected(), key(), $('#course-method').value)
  }
  function refresh() {
    const methods = Object.keys(selected().methods)
    const saved = $('#course-method')?.value
    const valid = methods.includes(saved) && $('#course-method')?.dataset.kind === key()
    $('#course-methods').innerHTML = select(
      'course-method',
      '판정별 세부 표',
      methods.map((k) => [k, courseTitles[k]]),
      valid ? saved : courseFav[key()]
    )
    $('#course-method').dataset.kind = key()
    $('#course-method').onchange = matrix
    $('#course-main').innerHTML = courseFocus(year(), key(), $('#course-view').value)
    matrix()
  }
  function setGroup() {
    const choices = Object.keys(views())
    const saved = $('#course-view')?.value
    $('#course-views').innerHTML = select(
      'course-view',
      '타구 조건',
      choices.map((k) => [k, courseSegments[k]]),
      choices.includes(saved) ? saved : 'all'
    )
    $('#course-view').onchange = refresh
    refresh()
  }
  $('#course-year').onchange = setGroup
  $('#course-key').onchange = setGroup
  $('#repeat-key').onchange = () => ($('#course-repeat').innerHTML = courseRepeat($('#repeat-key').value))
  $('#repeat-key').onchange()
  setGroup()
}
