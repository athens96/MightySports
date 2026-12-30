const extComparison = { manual: '독일 · 송수신 재주석 3경기', sample: 'Metrica · 패스 기록 3경기' }
const extReferences = {
  inside: '공을 보낸 뒤부터 받기 직전',
  wide: '양쪽 측면을 넘나든 패스 포함',
  restarts: '폭 전환·명시된 재개 포함',
  extended: '수신 후 0.6초까지 허용',
  release: '송신 전후 0.6초만 검사',
  opposite: '알림 팀 뒤집기',
  shift: '알림 60초 순환 이동'
}
const extViews = { ...usDirections, opponent: '같은 배치의 상대 팀' }
delete extViews.either
const resetNames = {
  normal: '연속 경기',
  boundary: '12초마다 알림 기억만 초기화',
  clipped: '12초마다 과거·기억 초기화',
  tuned: '단절 · 문턱 재조정',
  mixed: '단절 · 짧은 이력 학습',
  bridge: '단절 · 처음 8초만 교체',
  patient: '단절 · 초반 교체와 3회 확인',
  running: '연속 · 짧은 이력 학습',
  halves: '연속 · 전후반 시작만 교체',
  halvesThree: '연속 · 시작 교체와 3회 확인'
}
const resetBands = { two: '0~2초', four: '2초 초과~4초', eight: '4초 초과~8초 미만', late: '8초부터' }
const resetExperiments = {
  clipped: '호주 기존 모형',
  tuned: '문턱 재조정',
  mixed: '짧은 이력 학습',
  bridge: '처음 8초만 교체',
  patient: '초반 교체와 3회 확인'
}

function externalView() {
  const d = F.external,
    h = F.history,
    q = d.full.all
  const options = [
    ...Object.entries(extComparison),
    ...Object.keys(d.windows)
      .filter((k) => d.names[k])
      .map((k) => [k, d.names[k]])
  ]
  return (
    cards(
      stat(
        '외부 경기',
        num(q.keys.length) + '경기',
        fmt(q.seconds / 3600, 2) + '시간 · ' + num(q.frames) + '시점'
      ),
      stat(
        '전진 패스 대조',
        num(d.windows.manual.types.forward + d.windows.sample.types.forward) + '건',
        '6경기에서 양 끝 시각 확인'
      ),
      stat('미국 역습', num(d.clips.women.length + d.clips.men.length) + '장면', '이미 역습으로 선정한 자료'),
      stat('이력 손실 시험', num(h.detail.pieces) + '조각', '호주 20경기를 12초씩 분리')
    ) +
    note(
      '실제 추적 좌표로 전술 알림 후보를 시험했습니다. 호주 17경기로 학습하고 다른 3경기로 기준을 정했습니다. 외부 경기에는 호주와 같은 국면 정답이 없어 알림 수와 별도 기록의 일치만 확인합니다.'
    ) +
    panel(
      '학습한 리그 밖에서도 알림이 나오나',
      `<div class="toolbar">${select('ext-model', '학습에 사용한 위치', Object.entries(alertOrigins), 'filled')}${select(
        'ext-games',
        '경기 범위',
        [
          ['all', '전체 10경기'],
          ['league', '독일 7경기'],
          ['sample', 'Metrica 3경기']
        ],
        'all'
      )}</div><div id="ext-count"></div>`,
      '외부 입력은 모든 모형에 동일한 좌표를 줍니다. 학습 때의 관측 범위가 다릅니다.'
    ) +
    panel(
      '직선 전개가 실제 긴 패스와 겹쳤나',
      `<div class="toolbar">${select('ext-window', '송신과 수신을 아는 경기', options, 'manual')}</div><div id="ext-pairs"></div>`,
      '자기 진영에서 앞으로 32m 이상 도달한 성공 패스를 대조합니다. 경기장 폭의 양쪽 끝 3분의 1을 오간 경우와 따로 표시된 재개를 기본 비교에서 뺐습니다.'
    ) +
    panel(
      '미국 역습 장면의 첫 알림',
      `<div class="toolbar">${select('ext-side', '공격 방향', Object.entries(extViews), 'shape')}${select('ext-scope', '공 위치 경고', Object.entries(usParts).slice(0, 3), 'all')}</div><div id="ext-first"></div>`,
      '좌표를 주기 시작한 시점부터 셉니다. 일찍 끝난 장면도 분모에 남깁니다. 역습이 없는 장면이 없어 오경보율과 정밀도는 구할 수 없습니다.'
    ) +
    panel(
      '초반에 과거 위치가 얼마나 필요한가',
      `<div class="toolbar">${select('reset-view', '같은 20경기의 처리 방식', Object.entries(resetNames), 'clipped')}</div><div id="reset-study"></div>`,
      '호주 경기마다 두 참가 팀의 다른 경기도 학습에서 제외한 별도 비교입니다. 추정 포함 모형이 실제 역습 296개를 몇 번 알렸는지 봅니다.'
    ) +
    go('football?tab=alerts', '호주 경기의 실제 국면') +
    go('football?tab=usa', '미국 역습 재생')
  )
}

function extVolume(arm, scope) {
  const { full, controls, names } = F.external,
    g = full[scope]
  const all = Object.entries(alertOrigins).map(([id, name]) => {
    const r = g.arms[id]
    return [
      id === arm ? badge(name, 'good') : name,
      ...['counter', 'direct'].flatMap((k) => [
        num(controls[id][k].cut) + '/64',
        num(r[k].alerts),
        fmt(r[k].per90, 2)
      ])
    ]
  })
  return (
    table(
      '외부 경기의 알림 빈도',
      ['학습 위치', '역습 기준', '역습', '90분당', '직선 기준', '직선', '90분당'],
      all
    ) +
    details(
      '선택한 모형의 경기별 알림',
      table(
        '경기별 표시 횟수',
        ['경기', '좌표 시간', '역습', '홈 역습', '직선 전개', '홈 직선'],
        g.keys.map((key) => {
          const s = full[key],
            q = s.arms[arm]
          return [
            esc(names[key]),
            fmt(s.seconds / 60, 1) + '분',
            num(q.counter.alerts),
            num(q.counter.home),
            num(q.direct.alerts),
            num(q.direct.home)
          ]
        })
      )
    ) +
    `<p>휴지 시간을 포함한 ${fmt(g.seconds / 3600, 2)}시간에서 0.2초 간격으로 ${num(g.points)}번 판단했고, 이 중 ${num(g.ready)}번에 필요한 공 위치가 있었습니다. 중계에서 공이 가려지는 상황은 별도 검증이 필요합니다.</p>`
  )
}

function extPairs(arm, key) {
  const g = F.external.windows[key],
    r = g.arms[arm],
    q = r.scores.inside
  const rows = (s) => [num(s.tp), num(s.pred), num(s.ref), share(s.tp, s.ref), share(s.tp, s.pred)]
  const labels = ['연결', '알림', '긴 패스', '패스 중 연결', '알림 중 연결']
  return (
    cards(
      stat('일대일 연결', box(q.tp, q.ref), alertOrigins[arm]),
      stat('해당 알림', box(q.tp, q.pred), '같은 팀 · 같은 전후반'),
      stat('송신 후', fmt(r.lag.medianAbs, 2), '연결 건의 중앙값 · 초'),
      stat('수신까지 남은 시간', fmt(r.left.medianAbs, 2), '연결 건의 중앙값 · 초')
    ) +
    table(
      '같은 성공 패스에서 세 모형 대조',
      ['학습 위치', ...labels],
      Object.entries(alertOrigins).map(([k, label]) => [label, ...rows(g.arms[k].scores.inside)])
    ) +
    details(
      '다른 시간과 패스 범위에서의 연결',
      table(
        '정의별 민감도',
        ['바꾼 조건', ...labels],
        Object.entries(extReferences).map(([k, label]) => [label, ...rows(r.scores[k])])
      )
    ) +
    note(
      '실패한 전진 패스나 걷어낸 공에도 알림이 나올 수 있습니다. 연결되지 않았다는 이유로 모두 잘못된 전술 판정으로 셀 수 없습니다. 독일은 재주석 시각의 공 좌표를, Metrica는 기록된 좌표를 썼습니다. Metrica의 패스에 포함된 재개는 남습니다.',
      true
    )
  )
}
function extStart(arm, view, scope) {
  const { clips } = F.external,
    { abroad } = F.history
  const keys = ['women', 'men']
  const base = keys.map((k) => clips[k].arms[arm].counter[scope])
  const slots = ['20', '40', '80', '999']
  const summary = (title, data, total) => [title, num(total), ...slots.map((v) => countpct(data[v], total))]
  const first = keys.flatMap((k) =>
    Object.entries(alertTypes).map(([code, title]) => {
      const d = clips[k].arms[arm][code][scope],
        g = d.views[view]
      return [usTeams[k], ...summary(title, g.count, d.n), fmt(g.median, 1)]
    })
  )
  const labels = ['장면', '2초 이내', '4초 이내', '8초 이내', '전체']
  const rows = Object.entries(resetExperiments).map(([k, title]) => {
    const a = keys.map((g) => abroad[g][scope].views[view][k].times)
    return summary(title, Object.fromEntries(slots.map((s) => [s, sum(a, s)])), sum(base, 'n'))
  })
  return (
    table('미국 경기에서의 알림', ['대상', alertOrigins[arm], ...labels, '첫 알림 중앙값 · 초'], first) +
    `<p>위 표의 중앙값은 알림이 뜬 장면만 포함합니다. 기본값은 첫 장에서 공격 방향을 추정합니다. 방향 가정을 바꿔 차이를 점검할 수 있습니다.</p>` +
    `<h3>짧은 장면을 학습에 섞은 뒤 · 두 집단 합계</h3>` +
    table('초반에 모형을 바꾼 실험', ['추정 포함 · 역습', ...labels], rows) +
    note(
      '첫 8초에 기존 알림이 없다는 결과를 보고 추가한 시험입니다. 아래 호주 경기에서 미연결 알림도 같이 살펴보세요. 처음 8초만 교체하면 8초부터는 기존 모형으로 돌아가며 중복 제한을 유지합니다.',
      true
    )
  )
}
function resetStudy(name) {
  const { methods, matches, detail, probes } = F.history,
    r = methods[name],
    p = r.paired
  const info = Object.entries(resetNames).map(([key, title]) => {
    const m = methods[key]
    return [
      name === key ? badge(title) : title,
      num(m.tp),
      num(m.pred),
      pct(m.recall),
      pct(m.precision),
      pct(m.f1),
      fmt(m.per90, 1),
      box(m.earlyHits, m.early)
    ]
  })
  let bands = ''
  if (r.stages)
    bands = table(
      '단절 경계와 관측 시각',
      ['조각 내 시간', '판정 시각', '역습 시각', '비교 가능', '평균 지지 · 표', '기준 이상', '연결 / 표시'],
      Object.entries(resetBands).map(([k, title]) => {
        const s = r.stages[k]
        return [
          title,
          num(s.steps),
          num(s.marked),
          num(s.comparable),
          fmt(ratio(s.support, s.comparable), 2),
          share(s.passing, s.comparable),
          box(s.matched, s.shown)
        ]
      })
    )
  const row = Object.entries(matches).map(([key, set]) => {
    const g = set[name]
    return [esc(key), num(g.ref), num(g.pred), num(g.tp), num(g.gained), num(g.lost)]
  })
  return (
    cards(
      stat('연결한 국면', box(r.tp, r.ref), resetNames[name]),
      stat('새로 연결 / 놓침', box(p.gained, p.lost), resetNames[r.base] + ' 대비'),
      stat('미연결', num(r.fp) + '건', fmt(r.per90, 1) + '건 / 90분'),
      stat('알림까지 중앙값', fmt(r.median, 1) + '초', '실제 역습 국면 시작부터')
    ) +
    table(
      '같은 경기·같은 역습의 처리 결과',
      ['방법', '연결', '알림', '재현율', '정밀도', 'F1', '미연결 / 90분', '초반 연결 / 표시'],
      info
    ) +
    `<p>단절 실험은 역습 위치와 관계없이 각 전후반을 12초씩 잘랐습니다. 첫 8초 미만을 초반으로 봅니다. 연속 경기와 같은 표에서 비교하기 위해 해당 구간을 같은 시각에 표시했습니다. 전후반 시작만 교체한 두 행의 초반은 각 전후반 첫 8초 미만입니다.</p>` +
    bands +
    details(
      '경기별 연결과 누락',
      table('경기별 대조', ['SkillCorner ID', '역습', '알림', '연결', '추가', '손실'], row)
    ) +
    details(
      '다시 계산한 결과와 대조',
      `<p>분리한 ${num(detail.pieces)}개 조각에서 8초 이상 지난 ${num(detail.late)}시점의 특징값을 원 경기와 비교했습니다. 수치 오차가 있는 값은 ${num(detail.tiny)}개입니다. 연속 입력으로 기존 투표 ${num(probes.compared)}개를 재현했습니다. 같은 모형의 단절 입력과 연속 입력은 8초부터 투표 값이 ${num(probes.afterEight)}개 달랐습니다. ${num(probes.probes)}건의 단건 판정과 일괄 판정을 대조하고, 모형 교체 전후 등을 포함해 ${num(F.history.prefix)}번 중간에서 잘라 알림을 다시 계산했습니다.</p>`
    ) +
    note(
      '짧은 이력을 섞은 모형과 처음에만 교체하는 방식은 같은 자료를 보고 설계한 후속 실험입니다. 실제 앱 기본 설정에 적용하지 않았습니다.'
    )
  )
}
function bindExternal() {
  function draw() {
    const arm = $('#ext-model').value
    $('#ext-count').innerHTML = extVolume(arm, $('#ext-games').value)
    $('#ext-pairs').innerHTML = extPairs(arm, $('#ext-window').value)
    $('#ext-first').innerHTML = extStart(arm, $('#ext-side').value, $('#ext-scope').value)
    $('#reset-study').innerHTML = resetStudy($('#reset-view').value)
  }
  $$('#breakdown select').forEach((el) => (el.onchange = draw))
  draw()
}
