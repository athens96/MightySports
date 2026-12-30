const majorNames = { beats: '대회 포인트', hawk: '공 궤적의 포인트', chart: '기여자의 수기 기록' }
const majorRules = {
  verified: '순서·표기 확인 후 종료',
  eligible: '순서 확인 후 종료',
  all: '보류 전 · 전체 포인트 재생'
}
const majorFields = {
  svpt: '서브 포인트',
  '1stIn': '첫 서브 성공',
  '1stWon': '첫 서브 득점',
  '2ndWon': '두 번째 서브 득점',
  ace: '에이스',
  df: '더블폴트',
  SvGms: '서비스 게임',
  bpFaced: '브레이크 기회 내줌',
  bpSaved: '브레이크 방어'
}
const majorIssues = {
  server: '서버 교대',
  key: '세트·게임·포인트 순서',
  range: '경기 종료 뒤에도 행 존재',
  score: '표시 점수',
  noScore: '점수 열 누락',
  tiebreak: '타이브레이크',
  side: '서비스 코트 좌우',
  attempt: '더블폴트 시도',
  winner: '에이스·더블폴트와 승자'
}
const majorScope = {
  all: '대회 전체',
  late: '2021년',
  early: '2019~2020년',
  atp: '남자 단식',
  wta: '여자 단식',
  ausopen: '호주오픈',
  frenchopen: '롤랑가로스',
  '2019-frenchopen': '2019 롤랑가로스',
  '2020-ausopen': '2020 호주오픈',
  '2020-frenchopen': '2020 롤랑가로스',
  '2021-ausopen': '2021 호주오픈',
  '2021-frenchopen': '2021 롤랑가로스'
}
const majorAttribution = () =>
  `<p class="small">Jeff Sackmann · ${labelSource('https://www.tennisabstract.com/charting/meta.html#contributors', 'Tennis Abstract Match Charting Project 기여자')} · 대회 선별, 포인트 정렬, 검증 통계 · ${labelSource('https://creativecommons.org/licenses/by-nc-sa/4.0/', 'CC BY-NC-SA 4.0')} · 비상업 연구용</p>`
function majorBook() {
  const d = D.majors,
    all = d.tables.all,
    s = all.streams.beats,
    a = all.attempts
  return (
    cards(
      stat('단식 본선', num(all.matches) + '경기', '호주오픈 2회 · 롤랑가로스 3회'),
      stat('대회 포인트', num(s.points), num(s.matches) + '경기 · 기권 포함'),
      stat('공 궤적 자료', num(all.streams.hawk.points), num(all.streams.hawk.matches) + '경기 · 단식 본선'),
      stat('수기 기록', num(all.streams.chart.points), num(d.stored.chartFiles) + '경기 · 대회 자료와 중복')
    ) +
    note(
      '첫 서버와 포인트 승자 순서로 0부터 점수를 다시 계산했습니다. 대회마다 달랐던 최종 세트 규정도 반영했습니다. 영상에서 점수를 읽는 능력은 이 시험에 포함되지 않습니다.'
    ) +
    panel(
      '경기 결과를 어디까지 복원했나',
      `<div class="toolbar">${select('major-group', '대상 경기', Object.entries(majorScope), 'all')}${select('major-check', '판정 범위', Object.entries(majorRules), 'verified')}${select('major-source', '선수별 대조에 쓸 기록', Object.entries(majorNames), 'beats')}</div><div id="major-totals"></div>`
    ) +
    panel('선수별 통계와 두 기록의 연결', `<div id="major-details"></div>`) +
    panel(
      '같은 점수인데 표기가 다른 경우',
      majorReread(),
      '2019 롤랑가로스 여자 단식 전체에서 확인한 표기 차이입니다. 위 필터와 관계없이 같은 7건이 표시됩니다.'
    ) +
    details(
      '서브를 중복 집계하지 않는 방법',
      `<p>단식 본선 전체의 시도 ${num(a.rows)}행 중 번호가 분명하지 않은 ${num(a.invalid)}행을 제외했습니다. 첫 시도 실패 ${num(a.firstFault)}행 가운데 ${num(a.repeated)}행에도 득점자 값이 있습니다. 첫 시도 실패는 점수를 주지 않고 마지막 유효 시도에서 한 번만 셉니다. 두 번째 시도만 있는 ${num(a.secondOnly)}행은 첫 시도로 바꾸지 않았습니다. 첫 서브 실패 뒤 남은 시도가 없는 ${num(a.noDecision)}개는 득점에서 뺐습니다.</p>
 <p>선수별 서브 게임은 타이브레이크를 제외했습니다. 흐름·표시 점수까지 확인한 대회 기록 ${num(d.service.all.n)}경기에서 두 선수 합계는 ${num(d.service.all.total)}경기가 같고, 양쪽 선수의 개별 수치는 ${num(d.service.all.both)}경기가 같습니다. 합계가 홀수인 ${num(d.service.all.odd)}경기 중 승자의 서비스 게임이 더 많은 경우는 투어 요약표에서 ${num(d.service.all.oddSheet)}경기, 실제 서버 순서로 복원하면 ${num(d.service.all.oddReplay)}경기입니다.</p>`
    ) +
    majorAttribution()
  )
}
function majorReread() {
  const q = D.majors.official
  return (
    `<p>포인트로 재구성한 게임 수와 승자가 모두 일치해도 타이브레이크에서 진 선수의 점수는 달랐습니다. ${labelSource('https://wtafiles.wtatennis.com/pdf/draws/2019/903/MDS.pdf', 'WTA 대진표')} 124경기와 ${labelSource('https://www.rolandgarros.com/en-us/article/barty-anisimova-roland-garros-semifinal', '대회 준결승 기사')} 1경기를 추가 확인했습니다. 이 중 엄격한 판정을 통과한 ${num(q.checked)}경기에서 공식 자료와 재생 결과가 ${num(q.equal)}건 일치했습니다.</p>` +
    table(
      '타이브레이크 점수 직접 확인',
      ['대진 번호', '세트', '투어 요약표', '포인트 재생', '공식 확인', '문서'],
      q.cases.map((v) => [
        esc(v.match.split('-').at(-1)),
        num(v.stage),
        num(v.file),
        num(v.summary),
        num(v.official),
        v.page ? '대진표 ' + num(v.page) + '쪽' : '준결승 기사'
      ])
    ) +
    note('판정 결과를 확인한 뒤 추가한 대조입니다. 위의 투어 요약표와 일치한 횟수는 그대로 유지합니다.')
  )
}
function bindMajor() {
  function draw() {
    const data = D.majors.tables[$('#major-group').value],
      rule = $('#major-check').value,
      source = $('#major-source').value
    const entry = data.streams[source]
    const reached = Object.entries(data.streams)
      .filter(([, s]) => s)
      .map(([k, s]) => {
        const d = s.rows[rule]
        return [
          majorNames[k],
          num(s.listed),
          num(s.matches),
          num(s.rows.all.n),
          num(s.rows.all.n - d.n),
          num(d.n),
          num(d.winner),
          num(d.games),
          num(d.exact),
          share(d.exact, d.n)
        ]
      })
    $('#major-totals').innerHTML =
      `<p>투어 요약표 ${num(data.matches)}경기 중 일반 종료 ${num(data.status.regular)}경기만 결과 일치를 계산합니다. 기권 ${num(data.status.retired)}경기, 경기 전 불참 ${num(data.status.walkover)}경기입니다.</p>` +
      table(
        '대회 결과의 단계별 대조',
        [
          '경기 자료',
          '목록',
          '포인트 있음',
          '일반 종료',
          '보류',
          '대조',
          '승자',
          '게임 수',
          '타이브레이크 포함',
          '완전 일치율'
        ],
        reached
      ) +
      note(
        '포인트가 있는 경기에는 기권이 포함됩니다. 기여자 기록은 공 궤적 자료와 같은 대진만 셉니다. 표기까지 확인할 때는 점수·서버·게임 경계가 어긋나거나 경기 끝까지 도달하지 못한 경우 보류합니다. 보류 전 집계는 기록 끝에서 나온 결과를 그대로 비교합니다.'
      )
    if (!entry) {
      $('#major-details').innerHTML = note('이 대회에는 연결된 기록이 없습니다.')
      return
    }
    const s = entry.rows[rule]
    const lines = Object.entries(s.lines).map(([k, r]) => [
      majorFields[k],
      box(r.same, r.seen),
      share(r.same, r.seen),
      fmt(ratio(r.abs, r.seen), 2)
    ])
    const issues = Object.entries(entry.reason)
      .filter(([, n]) => n)
      .map(([k, n]) => [majorIssues[k], num(n)])
    const pairs = Object.entries(data.links).map(([k, q]) => {
      const [a, b] = k.split('_'),
        c = q.clean
      return [
        majorNames[a] + ' · ' + majorNames[b],
        num(q.all.n),
        num(q.flow.n),
        num(q.exact.n),
        num(c.n),
        num(c.keys),
        box(c.attempt, c.known)
      ]
    })
    $('#major-details').innerHTML =
      cards(
        stat('비교', num(s.n) + '경기', majorNames[source]),
        stat('입력 득점', num(s.points) + '개', majorRules[rule]),
        stat('종료점 도달', box(s.terminal, s.n), '기록을 끝까지 읽은 뒤'),
        stat('기권 당시 세트 기록', box(entry.retPartial, entry.retired), '일반 종료 결과에서 제외')
      ) +
      table('투어와 선수별 일치', ['항목', '같은 값 / 비교 선수', '일치율', '평균 절대 차이'], lines) +
      `<p>한 경기에서 선수 두 명을 각각 비교합니다. 한쪽에 값이 없으면 해당 항목의 분모에서 뺍니다. 대회 기록과 공 궤적 자료는 같은 기초 기록을 쓸 수 있습니다.</p>` +
      details(
        '전체 일반 종료 경기의 불일치 원인 · 중복 가능',
        table('기록에서 찾은 차이', ['항목', '경기 수'], issues)
      ) +
      `<h3>같은 타구를 대조하기 위한 검사</h3>` +
      table(
        '기록의 포인트 순서와 서버',
        [
          '자료 쌍',
          '양쪽에 있음',
          '양쪽 순서 정상',
          '서버·승자 순서 일치',
          '정상 종료·표기 통과',
          '포인트',
          '시도 일치 / 판독'
        ],
        pairs
      ) +
      `<p>이 표는 판정 범위와 관계없이 같은 순서로 두 자료를 검사합니다. 시도 번호도 같고 정상적으로 들어간 서브만 다음 타구와 비교합니다.</p>`
  }
  for (const el of $$('#study-majors select')) el.onchange = draw
  draw()
}
