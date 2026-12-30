const refClocks = {
  main: '1.5초 · 5m',
  tight: '0.5초 · 3m',
  wide: '3초 · 8m',
  time: '시각만 1.5초',
  after: '첫 5분 제외',
  prefix: '첫 5분으로 보정',
  wrongClock: '60초 이동',
  wrongTeam: '상대 팀'
}
const refActors = {
  full: '전체 연결',
  names: '명단에서 같은 선수',
  prior: '앞 구간의 선수 연결',
  both: '두 기준 모두',
  end: '명단 일치·성공·도착점 5m'
}
const refWindow = (q) => (q?.interval ? range(q.interval, 1) : '—')
const refPct = (n, d) => share(n, d, 1)

function refView() {
  return (
    panel(
      '두 기록은 같은 패스를 역습으로 봤을까',
      `<div class="toolbar">${select(
        'pair-scope',
        '같은 대진',
        [
          ['all', '100경기 전체'],
          ['cup', '월드컵 2018 · 64경기'],
          ['league', '스페인 1부 · 36경기']
        ],
        'all',
        true
      )}
       ${select(
         'pair-clock',
         '선수 비교에 쓸 시계',
         [
           ['main', '원 시각'],
           ['prefix', '시차 보정 · 첫 5분 제외']
         ],
         'main'
       )}
    </div>` +
        note(
          '같은 팀과 전·후반 안에서 출발점이 5m, 시각이 1.5초 안에 있는 패스를 한 번씩 연결합니다. 선수, 성공 여부, 도착점, 역습 표기는 연결한 뒤에만 사용합니다.'
        ) +
        sbCredit(),
      'Wyscout과 StatsBomb의 외부 기록을 비교합니다. 화면 인식이나 전술판의 정답률은 별도 항목에 있습니다.'
    ) + '<div class="stack" id="pair-results" aria-live="polite"></div>'
  )
}

function refMatrix(item) {
  const c = item.counter
  return (
    cards(
      stat(
        '연결한 패스',
        num(item.paired) + '쌍',
        'Wyscout ' + pct(item.coverageWy) + ' · StatsBomb ' + pct(item.coverageSb)
      ),
      stat('패스 성공·실패 일치', pct(item.success.agree), num(item.success.total) + '개 비교'),
      stat('양쪽이 역습으로 표시', num(c.both) + '건', num(c.union) + '건은 한쪽 이상 표시'),
      stat('역습 양성 합의율', pct(c.positive), '경기별 재표집 ' + refWindow(c), 'warn')
    ) +
    panel(
      '대부분의 패스에는 역습 표시가 없습니다',
      table(
        '패스별 역습 표기 교차표',
        ['Wyscout ↓ · StatsBomb →', '역습 표시', '없음', '합계'],
        [
          ['역습 표시', num(c.both), num(c.wy), num(c.includedWy)],
          ['없음', num(c.sb), num(c.neither), num(c.sb + c.neither)],
          ['합계', num(c.includedSb), num(c.wy + c.neither), num(c.total)]
        ]
      ) +
        note(
          `양쪽이 역습으로 본 패스는 적어도 한쪽이 표시한 것의 <strong>${pct(c.anyOverlap)}</strong>입니다. 양쪽에 표시가 없는 경우를 더하면 단순 일치율은 ${pct(c.agree)}입니다. 양성 합의율은 양쪽이 표시한 수의 두 배를 각 자료의 표시 수 합으로 나눕니다.`
        ) +
        details(
          '연결되지 않은 사건까지 보기',
          table(
            '원자료의 역습 표시 수',
            ['자료', '비교 후보', '역습 표시', '연결 범위', '연결 범위 밖'],
            [
              ['Wyscout', num(item.wy), num(c.totalWy), num(c.includedWy), num(c.outsideWy)],
              ['StatsBomb', num(item.sb), num(c.totalSb), num(c.includedSb), num(c.outsideSb)]
            ]
          ) +
            `<p>Wyscout에서 태그와 도착점이 없는 사건은 ${num(item.unknown)}개입니다. 이어진 패스 중 ${num(item.unscored)}쌍을 분류 비교에서 뺐습니다. 대응 관계는 경기 단위로 10,000번 복원 추출해 2.5~97.5 백분위를 표시합니다.</p>`
        ),
      '같은 경기 안에서는 동일한 팀의 공격이 여러 차례 등장합니다. 독립된 전술 시도 수로 읽지 마세요.'
    )
  )
}

function refNames(value) {
  const m = value.info
  return panel(
    '보낸 선수까지 일치하는 경우',
    table(
      '보낸 선수 확인 방식',
      [
        '확인 방법',
        '비교 패스',
        '성공 여부 일치',
        '역습 표시 합집합',
        '양쪽 표시',
        '양성 합의율',
        '경기별 95% 구간'
      ],
      Object.entries(value.tests).map(([k, r]) => [
        refActors[k],
        num(r.total),
        pct(r.agree),
        num(r.union),
        num(r.both),
        pct(r.positive),
        refWindow(r)
      ])
    ) +
      `<p>명단으로 양쪽 선수를 구분한 ${num(m.possible)}쌍 중 ${num(m.same)}쌍이 일치했습니다. 앞선 구간에 나온 선수 조합은 ${num(m.hist)}쌍을 확인할 수 있었고 ${num(m.past)}쌍이 일치했습니다.</p>` +
      details(
        '같은 선수를 찾는 두 방법',
        `<p>① 팀별 명단에서 이름·약칭을 유니코드로 분해하고 문자·숫자만 남긴 뒤, 양방향으로 한 명씩 연결될 때만 인정합니다. 공통 선수 ID가 없어 동명이인이나 표기 차이의 영향이 남습니다.</p>
       <p>② 앞선 피리어드에서 패스를 네 번 이상 연결한 선수끼리 90% 이상 같은 조합이었을 때 이전 연결로 비교합니다. 현재 구간은 이 조합을 정할 때 사용하지 않습니다.</p>
       <p>두 방법을 동시에 적용할 수 있던 ${num(m.two)}쌍 중 같은 선수가 맞는지를 서로 다르게 본 경우는 ${num(m.conflict)}쌍입니다. 양쪽이 성공했고 도착점까지 맞춘 조건은 이미 성공을 전제하므로 성공 일치를 표시하지 않습니다.</p>`
      ) +
      details(
        '앞뒤 5초의 다른 역습 기록까지 찾기',
        table(
          '같은 팀에서 가까운 역습 표기',
          ['출발 기준', '이름과 역습 표시', '다른 자료 ±5초', '60초 뒤 ±5초'],
          [
            ['Wyscout', num(m.wyEligible), num(m.wyAround), num(m.wyShift)],
            ['StatsBomb', num(m.sbEligible), num(m.sbAround), num(m.sbShift)]
          ]
        ) + '<p>앞뒤 사건의 근거는 서로 겹칠 수 있습니다. 같은 패스를 일대일로 세는 위 표와 합치지 마세요.</p>'
      ),
    '기존 연결을 유지한 채 선수, 도착점, 주변 기록의 영향을 사후에 살폈습니다.'
  )
}

function refAlignment(q, chosen) {
  const a = q.arms[chosen]
  return panel(
    '패스 연결 조건을 바꿨을 때',
    table(
      '같은 대진의 시각 조건 비교',
      ['조건', '패스 쌍', '시차 중앙값', '시작점 차이', '성공 여부 일치', '양성 합의율', '양쪽 역습'],
      Object.keys(refClocks).map((k) => {
        const r = q.arms[k]
        return [
          k === chosen ? '<strong>' + esc(refClocks[k]) + '</strong>' : refClocks[k],
          num(r.paired),
          fmt(r.delay.p50, 2) + '초',
          fmt(r.start.p50, 1) + 'm',
          pct(r.success.agree),
          pct(r.counter.positive),
          num(r.counter.both)
        ]
      })
    ) +
      `<p>각 구간의 첫 300초에서 넓은 범위로 12쌍 이상 잡힌 ${num(q.usable)}개 구간은 관측한 시차의 중앙값을 반영했습니다. 총 ${num(q.phases)}개 구간의 남은 시간에서 보정 전 ${num(q.arms.after.paired)}쌍, 보정 후 ${num(q.arms.prefix.paired)}쌍이 이어졌습니다. ${num(q.improved)}경기는 연결이 늘고 ${num(q.worse)}경기는 줄었습니다.</p>` +
      note(
        `선택한 시계에서 양쪽 모두 성공으로 적은 패스의 도착점 차이 중앙값은 ${fmt(a.end.p50, 1)}m입니다. 양쪽 패스가 5m 이상인 경우 방향 차이가 30° 이내인 비율은 ${refPct(a.direction, a.measured)}였습니다.`
      ) +
      details(
        '두 회사의 역습 기준과 해석',
        `<p>${labelSource('https://dataglossary.wyscout.com/counterattack/', 'Wyscout')}은 빠르게 공격으로 전환해 상대 수비가 자리 잡기 전에 공격하는 상황을 설명합니다. 이번 자료에는 역습 태그 1901이 있습니다. 현재 용어와 과거 기록 정책이 다를 수 있습니다.</p>
       <p>${labelSource('https://github.com/hudl/open-data/blob/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb/doc/StatsBomb%20Open%20Data%20Specification%20v1.1.pdf', 'StatsBomb 명세')}에는 오픈 플레이의 공수 전환 지점, 골문 방향의 직선성, 전진 거리를 이용한 파생 조건이 나옵니다. 패스 단위로 두 기록이 달라도 전술 전체가 틀렸다고 결론 내릴 수 없습니다.</p>
       <p>스페인 36경기는 일부 팀 위주의 자료입니다. 전체 리그 성향으로 해석할 수 없습니다. 공통 척도는 105×68m입니다. 60초 시계 이동과 상대 팀끼리의 연결은 우연히 이어지는 수를 확인하는 비교입니다.</p>`
      ) +
      go('football?tab=phases', '전술판의 실제 국면 대조'),
    '시차와 시작 위치 열은 연결한 패스의 중앙값입니다. 상단의 시계 선택은 굵은 조건과 선수 표에 반영됩니다.'
  )
}

function bindReference() {
  function render() {
    const q = F.passRef[$('#pair-scope').value],
      clock = $('#pair-clock').value
    $('#pair-results').innerHTML = refMatrix(q.arms[clock]) + refNames(q.actors[clock]) + refAlignment(q, clock)
  }
  $('#pair-clock').onchange = render
  $('#pair-scope').onchange = render
  render()
}
