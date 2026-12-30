const routeLabels = {
  wing: ['측면 전개', '보낸 위치와 받은 위치가 같은 쪽 최외곽 구역', '두 위치가 같은 쪽 바깥 ⅓'],
  escape: ['압박 탈출', '높음·매우 높음에서 낮음·없음으로 압박 하락', '5단계의 압박 중 두 등급 이상 하락'],
  switch: ['반대쪽 전환', '좌우 최외곽 구역 사이 전달', '양쪽 바깥 ⅓ 사이로 폭 28m 이상 전환'],
  keeper: ['골키퍼 전개', '골키퍼가 수비 ⅓에서 자기 진영 동료에게 전달', '골키퍼가 동료에게 전달'],
  direct: ['직선 전개', '직선거리 25m 이상에 전진 20m 이상', '상대 골문 쪽으로 32m 이상 전진'],
  giveGo: [
    '원투패스',
    '원투 시작 표기 후 받은 동료가 바로 돌려준 두 패스',
    '원래 패서에게 바로 돌려준 두 패스 전체'
  ],
  tiki: ['짧은 연속 패스', '3명 이상이 18m 이내로 4회 연결', '길이·인원 제한 없이 4회 연결'],
  counterpress: ['즉시 재압박', '공을 잃은 후 3초 안에 시작한 재압박 표기', '유형을 가리지 않은 상대 보유자 압박'],
  high: ['전방 압박', '상대 수비 ⅓에서 소유를 시작한 선수에 대한 pressing 표기', '위치 제한 없이 pressing 표기']
}
function routeView() {
  return (
    panel(
      '전술별로 어떤 동작이 맞았나',
      `<div class="toolbar">
    ${select(
      'cause-signal',
      '전술',
      Object.entries(routeLabels).map(([id, v]) => [id, v[0]]),
      'counterpress'
    )}
    ${select('cause-arm', '입력 설정', Object.entries(gateArmNames), 'native')}
    ${select('cause-rank', '표시 기준', Object.entries(gateRank), 'eligible')}
    ${select(
      'cause-def',
      '비교 기준',
      [
        ['primary', '기본'],
        ['alternate', '다른 정의']
      ],
      'primary'
    )}
  </div>`,
      'SkillCorner 호주 A리그 20경기 · 실제 판정이 사용한 패스 순서와 압박 참여자를 기준으로 중복 신호를 합쳤습니다. 나열된 상황은 서로 겹칠 수 있습니다.'
    ) + '<div id="cause-result" class="stack" aria-live="polite"></div>'
  )
}

function bindRouteEvidence() {
  const data = F.routes
  function draw() {
    const k = $('#cause-signal').value,
      a = $('#cause-arm').value,
      rank = $('#cause-rank').value,
      mode = $('#cause-def').value
    const arm = data.arms[a],
      choices = arm.stats[rank]
    const current = choices[mode][k],
      q = current,
      def = mode === 'primary' ? 1 : 2
    const [name, primary, other] = routeLabels[k]
    const side = mode === 'primary' ? choices.alternate[k] : choices.primary[k]
    const test = def === 1 ? primary : other
    const secondary = def === 1 ? other : primary
    const labels = data.totals
    const isPressure = Object.hasOwn(q, 'two')
    const text = isPressure
      ? '같은 전후반과 팀, 같은 보유자를 압박한 수비수 한 명 이상이 첫 표시 시각에 일치해야 합니다. 여러 명이 같은 소유자를 압박해도 한 기회입니다.'
      : '경기·전후반·팀과 보낸 선수·받은 선수가 같고 출발·도착 시각이 각각 ±0.6초여야 합니다. 조합은 모든 패스가 같은 순서로 대응해야 합니다.'
    const extra = isPressure
      ? bars([
          ['외부 기록상 2인 이상 동시 압박', ratio(q.double, q.ref), box(q.double, q.ref) + '회'],
          ['2인까지 동시 일치', ratio(q.two, q.double), box(q.two, q.double) + '회', 'cool'],
          ['앞뒤 0.3초 허용 · 1인 이상', ratio(q.nearby, q.ref), box(q.nearby, q.ref) + '회']
        ]) +
        `<p>전술판은 두 명 이상이 함께 접근하는 조건을 봅니다. 공급사 기록은 한 명의 행동도 포함합니다. 구간 사이 공백은 압박 시간에서 제외했습니다.</p>`
      : bars([
          ['필요한 패스 모두 검출', ratio(q.evidence, q.ref), box(q.evidence, q.ref) + '건'],
          ['그중 전술 신호까지 연결', ratio(q.tp, q.evidence), box(q.tp, q.evidence) + '건', 'cool'],
          ['출력의 근거 패스가 모두 연결', ratio(q.linked, q.pred), box(q.linked, q.pred) + '건']
        ]) +
        `<p>참고 동작 중 ${num(q.ref - q.evidence)}건은 패스 단계에서 연결되지 않았고, ${num(q.evidence - q.tp)}건은 패스를 잡은 뒤에도 이 전술과 맞지 않았습니다. 출력 중 ${num(q.pred - q.linked)}건은 모든 근거 패스를 확인할 수 없었습니다.</p>
         ${q.lag ? `<p>일치한 동작의 마지막 수신 시각에 비해 첫 표시는 중앙값 ${fmt(q.lag[0], 2)}초, 90백분위 ${fmt(q.lag[1], 2)}초입니다. 음수는 수신 기록보다 이른 표시입니다. 처리 시간은 포함하지 않습니다.</p>` : ''}
         ${q.unscored ? `<p>외부 기준 정보가 부족한 조합 ${num(q.unscored)}건을 비교 대상에서 제외했습니다. 이 중 근거 패스가 모두 연결된 출력 ${num(q.missing)}건은 출력 분모에 남겼습니다.</p>` : ''}`
    const context = {
      giveGo: `시작 표시 ${num(labels.attempts)}건 중 첫 수신을 확인한 건 ${num(labels.firstPass)}건, 해당 동료가 곧장 돌려준 것까지 확인한 건 ${num(labels.completed)}건입니다. 시작 표시 여부를 가리지 않고 센 직접 리턴은 모두 ${num(labels.returns)}건입니다.`,
      switch:
        '공급사의 최외곽 구역은 바깥 ⅓보다 좁습니다. 참고 동작이 적으면 한 경기만 바뀌어도 비율 차이가 큽니다.',
      wing: '공급사의 최외곽 구역과 전술판의 바깥 ⅓은 범위가 다릅니다. 동일한 출력에 두 기준을 번갈아 적용할 수 있습니다.',
      escape: `표시에는 상대 선수와의 거리 변화가 쓰입니다. 외부 기록은 압박 등급으로 구분합니다. ${num(labels.arrivals)}개 전달 중 한쪽이라도 등급이 없는 ${num(labels.unknownPressure)}개를 참고값에서 뺐습니다.`,
      direct: '전달 하나를 기준으로 합니다. 여러 패스가 포함된 공격 국면 단위의 직선 전개와 별도로 셉니다.',
      tiki: '수신에서 다음 수신까지 최대 5초, 첫 송신부터 마지막 수신까지 최대 10초입니다. 네 번씩 자른 구간은 서로 겹칠 수 있습니다.',
      keeper: '경기 명단에서 골키퍼를 지정했습니다. 영상만으로 골키퍼를 찾아낸 결과는 여기서 평가하지 않습니다.',
      counterpress:
        '공을 잃은 직후의 압박과 일반 압박의 차이를 보려면 비교 기준을 바꿔 보세요. 두 경우 모두 프로그램의 출력은 같습니다.',
      high: '압박을 시작한 위치와 선수 접근을 확인합니다. 수비 블록 전체의 높이나 상대 전개 차단 성공률은 측정하지 않습니다.'
    }[k]
    const groupTable = table(
      '같은 동작에 대한 입력별 차이',
      ['입력', '일치', '출력', '참고', '출력 중 일치', '참고 중 포착', '공통', '추가', '누락'],
      Object.entries(data.arms).map(([arm, v]) => {
        const z = v.stats[rank][mode][k]
        return [
          a === arm ? badge(gateArmNames[arm]) : gateArmNames[arm],
          num(z.tp),
          num(z.pred),
          num(z.ref),
          pct(z.precision),
          pct(z.recall),
          num(z.shared),
          num(z.added),
          num(z.lost)
        ]
      })
    )
    const covering = mode === 'primary' ? '기본 비교' : '다른 비교'
    const names = Object.entries(choices[mode]).map(([key, z]) => [routeLabels[key][0], z])
    const checks = performance('전술 아홉 가지 · ' + covering, names)
    const matchRows = q.rows.map((values, i) => {
      const z = Object.fromEntries(data.columns.map((key, j) => [key, values[j]]))
      return [
        esc(data.games[i][1]),
        num(z.tp),
        num(z.pred),
        num(z.ref),
        share(z.tp, z.pred),
        share(z.tp, z.ref),
        num(isPressure ? z.two : z.evidence)
      ]
    })
    const comparisons = table(
      '같은 출력을 다른 기준으로 비교',
      ['기준', '일치', '출력', '참고', '출력 중 일치', '참고 중 포착'],
      [
        [test, q],
        [secondary, side]
      ].map(([label, z]) => [esc(label), num(z.tp), num(z.pred), num(z.ref), pct(z.precision), pct(z.recall)])
    )
    $('#cause-result').innerHTML =
      cards(
        stat(name, num(q.tp) + '건 일치', `${num(q.matches)} / ${data.games.length}경기에서 일치`),
        stat('출력 중 일치', pct(q.precision), box(q.tp, q.pred) + '건', 'cool'),
        stat('참고 중 포착', pct(q.recall), box(q.tp, q.ref) + '건'),
        stat(
          '근거 패스 대조 전체',
          num(arm.passes.tp) + '건',
          `앱 ${num(arm.passes.pred)}건 · 도착 확인 ${num(arm.passes.ref)}건`
        )
      ) +
      panel(name + ' · ' + test, extra + note(context), text) +
      panel(
        '같은 출력에서 기준만 바꾸면',
        comparisons,
        '선수별 기록으로 확인 가능한 동작을 비교했습니다. 전술 명칭이 같더라도 움직임의 정의가 다릅니다.'
      ) +
      panel(
        '입력 설정별로 같은 사건을 다시 찾은 횟수',
        groupTable,
        '공통·추가·누락은 앱 10Hz 직접 관측과 비교합니다. 5Hz는 접촉 반경도 다릅니다. 추정 포함 설정은 공급사가 채운 선수와 공의 위치도 사용합니다.'
      ) +
      details(
        '아홉 전술의 전체 비교',
        checks +
          `<p>${scope} 외부 기록과 앱의 조건이 같은 정도를 함께 확인하세요. 전술별 분모가 달라 수치를 합산할 수 없습니다.</p>`
      ) +
      details(
        '경기별 분포와 변동 폭',
        table(
          '집계의 분모와 경기 변동',
          ['대상', '전체', '경기 재표집 95% 구간', '유효 횟수', '한 구단 제외 범위', '유효 구단'],
          [
            ['출력 중 일치', 'P', q.precision],
            ['참고 중 포착', 'R', q.recall]
          ].map(([label, x, v]) => [
            label,
            pct(v),
            range(q['band' + x]),
            box(q['band' + x + 'N'], data.draws),
            range(q['range' + x]),
            box(q['range' + x + 'N'], data.teams)
          ])
        ) +
          '<p>20경기를 복원 추출한 4,000회 합산값의 양끝 2.5%를 제외합니다. 구단을 한 곳씩 정해 그 구단이 출전한 모든 경기를 뺀 결과도 비교합니다. 분모가 0이면 구간 산출에서 빠집니다. 같은 팀이 여러 번 출전해 다른 리그의 성능으로 볼 수 없습니다.</p>' +
          table(
            '경기별 전술 신호',
            [
              '경기',
              '일치',
              '출력',
              '참고',
              '출력 중 일치',
              '참고 중 포착',
              isPressure ? '두 명 일치' : '근거 패스 검출'
            ],
            matchRows
          )
      )
  }
  for (const id of ['cause-signal', 'cause-arm', 'cause-rank', 'cause-def']) $('#' + id).onchange = draw
  draw()
}
