const usTeams = { women: 'NWSL · 여자 대표팀 경기 등', men: 'MLS 2022 일부' }
const usArms = { native: '앱 10Hz · 0.85m', first: '앱 5Hz · 1.55m', long: '실험 10Hz · 1.55m · 긴 속도 구간' }
const usParts = {
  all: '전체',
  clean: '공 위치 경고 제외',
  warnings: '공 위치 경고만',
  tag: '득점 표기 있음',
  rest: '득점 표기 없음'
}
const usDirections = {
  shape: '첫 장의 진형으로 추정',
  flag: '자료의 공격팀 표시',
  reverse: '반대 팀을 진행 팀으로',
  either: '양 팀 중 한 팀이라도'
}
const usMoments = { 20: '2초 이내', 40: '4초 이내', 80: '8초 이내', 999: '장면 전체' }
const usModels = {
  base: '학습 집단 득점 표기 비중',
  ball: '공 경로',
  shape: '공 + 선수 배치',
  flag: '공 + 배치 · 원래 팀 표기'
}
const usBounds = (q) => q.map((a) => fmt(a, 4)).join(' ~ ')
function usView() {
  const d = F.ussf
  const qa = Object.values(d).map((g) => g.quality)
  return (
    cards(
      stat('미국축구협회 역습 자료', num(sum(qa, 'segments')) + '장면', '일반 전개는 포함하지 않음'),
      stat('좌표 시점', num(sum(qa, 'frames')) + '장', '공급사 추정 위치 포함'),
      stat('득점 표기가 있는 공격', num(sum(qa, 'success')) + '개', '득점 장면과 직접 대조하지 않음'),
      stat('공 위치 이상 징후', num(sum(qa, 'warnings')) + '개', '이동 거리 또는 경기장 밖', 'warn')
    ) +
    panel(
      '역습 장면을 처음부터 다시 보면',
      `<div class="toolbar">
      ${select('usa-team', '평가 자료', Object.entries(usTeams), 'women', true)}
      ${select('usa-arm', '입력 설정', Object.entries(usArms), 'native')}
      ${select('usa-view', '공격 방향', Object.entries(usDirections), 'shape')}
      ${select('usa-slice', '비교할 장면', Object.entries(usParts), 'all')}
      ${select('usa-cut', '어디까지 볼까', Object.entries(usMoments), '999')}
    </div><div id="usa-coverage" aria-live="polite"></div>`,
      '공개판이 골라 둔 역습 구간을 각각 0초부터 재생했습니다. 실제 탈취가 시작 전이면 프로그램이 탈취 단서를 볼 수 없습니다. 앞 장면을 만들어 붙이지 않았습니다.'
    ) +
    panel(
      '초반 배치가 이후 득점 표기와 관련 있나',
      `<div class="toolbar">
        ${select(
          'usa-early',
          '시작부터 관찰한 시간',
          [
            ['0', '첫 장'],
            ['20', '2초'],
            ['40', '4초']
          ],
          '20'
        )}
        ${select(
          'usa-tail',
          '평가 범위',
          [
            ['all', '해당 시점까지 관측'],
            ['continues', '그 뒤 2초 이상 지속']
          ],
          'all'
        )}
      </div><div id="usa-risk" aria-live="polite"></div>`,
      '별도의 오프라인 모형으로 확인합니다. 위에서 고른 평가 자료 전체 중 해당 시점까지 남은 장면을 사용합니다. 입력 설정, 공격 방향, 장면 필터와 독립적입니다.'
    ) +
    panel(
      '자료 검증과 적용 범위',
      '<div id="usa-provenance"></div>' +
        `<p>Sahasrabudhe &amp; Bekkers, <em>A Graph Neural Network deep-dive into successful counterattacks</em>, MIT Sloan Sports Analytics Conference, 2023. ${labelSource('https://github.com/USSoccerFederation/ussf_ssac_23_soccer_gnn/tree/173a953bee8e4dd03a37d7d3e57d01ba7254ed7c', '연속 좌표 공개판')} · ${labelSource('https://arxiv.org/abs/2411.17450', '연구 논문')}</p>` +
        note(
          '논문 본문의 균형 표본과 이 검사에 사용한 연속 표본은 결과의 정의가 다릅니다. 공개 연속 표본은 득점으로 이어짐을 표시합니다. 득점 시각과 경기 ID가 없어서 실제 골이나 경기별 독립성은 검증하지 못했습니다.'
        )
    )
  )
}
function usDetails(key, d) {
  const q = d.quality,
    side = q.shape
  const tracks = Object.entries(d.arms).map(([arm, a]) => {
    const x = a.stats,
      r = x.tracker
    return [usArms[arm], num(x.frames), num(r.links), num(r.reordered), num(r.restarted), num(x.checks)]
  })
  return (
    table(
      '남녀 자료 누락과 중복',
      ['경기 자료', '장면', '득점 표기', '원 번호', '양쪽에 쓰인 번호', '공 위치 경고', '장면 간 중복 좌표'],
      Object.entries(F.ussf).map(([k, a]) => {
        const r = a.quality
        return [
          usTeams[k],
          num(r.segments),
          num(r.success),
          num(r.ids),
          num(r.reused),
          num(r.warnings),
          num(r.sharedFrames)
        ]
      })
    ) +
    `<p>${usTeams[key]}에서 공이 오른쪽으로 전진하며 끝난 장면은 ${box(q.advanced, q.segments)}개입니다. 105×68m로 환산해 +x를 진행 방향으로 가정했습니다. 첫 장에서 좌우 양 끝 선수의 x좌표 합이 더 작은 쪽을 진행 팀으로 추정했습니다. 원래의 팀 표시와 ${box(side.sameSide, q.segments)}개가 일치했습니다.</p>` +
    table(
      '진행 팀과 공 근접 관계',
      ['진행 팀 선택', '첫 장에서 공과 가장 가까운 선수가 같은 편', '거리 1.55m 이내인 전체 시점 중 같은 편'],
      [
        ['자료의 팀 표시', box(side.earlyOrdinal, q.segments), box(side.ordinalNear, side.nearby)],
        ['첫 장 배치로 추정', box(side.earlyShape, q.segments), box(side.shapeNear, side.nearby)]
      ]
    ) +
    note(
      '공에 가장 가까운 선수도 소유자가 아닐 수 있습니다. 팀 표시나 개별 신원의 정답을 검증한 수치로 해석하기 어렵습니다.'
    ) +
    details(
      '선수 연결, 시간과 중복 확인',
      `<p>선수 순서를 그대로 쓰면 직전 표본의 같은 행보다 2m 넘게 이동한 사람이 ${box(q.shuffles, q.steps)}개 구간에서 나옵니다. 같은 팀 안에서 최근 위치와 속도로 일대일로 연결했습니다. 연결이 끊기면 새 번호를 부여했습니다.</p>` +
        table(
          '시각별 개별 추정',
          ['입력', '좌표 시점', '선수 연결', '행 번호 변경', '새로 연결', '미래 좌표 절단 대조'],
          tracks
        ) +
        `<p>장면마다 2초 시점이나 그 전의 마지막 시점에서 이후 기록을 잘랐을 때 단서 판정이 모두 같았습니다. 기준 자료는 장면 번호를 득점과 비득점 그룹에서 다시 사용합니다. 결과별로 구간을 복원하고 번호와 득점 정보를 빼고 재생했습니다. 선수 순서를 무시하고 공과 선수 좌표를 1cm로 반올림했을 때 두 출처 사이에 일치한 장은 없습니다.</p>` +
        `<p>연속된 같은 좌표 ${num(q.consecutive)}쌍, 공이 0.1초에 5.4m를 넘긴 경우 ${num(q.jumps)}회, 경기장 밖 공 ${num(q.ballOut)}장입니다. 공 위치 경고는 이 거리 초과나 범위 이탈이 한 번 이상인 장면에 붙였습니다. 같은 좌표가 연속된 것만으로 빼지 않았습니다.</p>`
    )
  )
}
function usRisk(key, clock, after) {
  const v = F.ussf[key].outcomes[clock]
  const point = (id) => v.models[id][after]
  const a = point('shape'),
    b = point('ball')
  const control = point('base')
  const comparison = Object.keys(usModels).map((k) => {
    const r = point(k)
    return [
      usModels[k],
      fmt(r.auc, 3),
      pct(r.ap, 2),
      fmt(r.brier, 5),
      fmt(r.logLoss, 4),
      pct(r.average, 2),
      r.cutoff == null ? '—' : box(r.captured, r.selected)
    ]
  })
  const train = key === 'women' ? 'men' : 'women'
  return (
    `<p>학습은 ${usTeams[train]} ${num(v.training)}장면, 평가는 ${usTeams[key]} ${num(a.n)}장면입니다. 선택한 관찰 시각에 못 미친 ${num(v.excluded)}장면 가운데 ${num(v.missing)}개에 득점 표기가 있었습니다.${after === 'continues' ? ' 그 뒤 2초를 채우지 못한 ' + num(v.n - a.n) + '개를 추가로 제외했습니다. 이 구분은 사후 검토용입니다.' : ''}</p>` +
    cards(
      stat('평가 자료의 득점 표기', pct(a.base, 2), box(a.tag, a.n) + '장면'),
      stat('공 경로 AUC', fmt(b.auc, 3), '점수가 동률이면 0.5점'),
      stat('선수 포함 AUC', fmt(a.auc, 3), '공 경로 대비 ' + fmt(a.auc - b.auc, 3)),
      stat(
        '선수 포함 브라이어 점수',
        fmt(a.brier, 5),
        '일정 비율만 쓰면 ' + fmt(control.brier, 5),
        a.brier > control.brier ? 'warn' : ''
      )
    ) +
    table(
      '초반 진형 및 경로와 결과 표기',
      ['평가 모델', 'AUC ↑', '평균 정밀도 ↑', '브라이어 ↓', '로그 손실 ↓', '평균 예측', '상위 기준 득점 / 선택'],
      comparison
    ) +
    (after === 'all'
      ? `<p>공 경로에 선수 배치를 더한 차이의 95% 구간은 AUC ${usBounds(v.interval.auc)}, 브라이어 점수 ${usBounds(v.interval.brier)}입니다. 학습을 고정하고 평가 자료의 원 번호 ${num(v.interval.clusters)}개 단위로 2,000회 재표집했습니다.</p>`
      : '') +
    note(
      '2초가 주 비교입니다. 두 방향에서 모두 득점 표기가 드물었고, 선수 배치까지 쓴 점수가 일정 비율만 예측한 기준보다 오차를 줄이지 못했습니다. 이 결과로 개인의 결정이나 전술의 우열을 판단하기 어렵습니다.',
      true
    ) +
    details(
      '이 숫자를 읽는 법',
      `<p>득점 표기 장면과 미표기 장면을 하나씩 뽑으면, AUC는 표기 장면이 더 높은 점수를 받는 비율을 나타냅니다. 동률은 절반만 셉니다. 평균 정밀도는 득점 표기가 드문 상태에서 상위 순위를 얼마나 잘 가려내는지 나타냅니다. 브라이어 점수는 예측값과 실제 0 또는 1 사이의 평균 제곱오차입니다. 상위 기준은 학습 점수의 80백분위로 고정합니다.</p>
    <p>공 경로에는 현재 위치·골문 거리·전진량·직진성이 들어갑니다. 추가 단서는 지원 선수, 수비 간격, 공 앞 인원, 진행 경로 주변 여유와 팀의 움직임입니다. 자료에 득점 시각이 없어 관찰한 뒤에 골이 들어갔는지는 확인할 수 없습니다. 별도의 경기에서 예측력을 검증해야 합니다.</p>`
    )
  )
}

function usCoverage(d, key, arm, side, part, cut) {
  const current = d.arms[arm].cells[part]
  const view = current.views[side]
  const q = view[cut]
  const n = current.n
  const display = [
    ['공격 팀의 탈취 사건', 'turn'],
    ['4초 이내 탈취 단서', 'regain'],
    ['전진 거리 확인 가능', 'route'],
    ['탈취 후 12m 이상 전진', 'advance'],
    ['추가 단서 충족', 'eligible'],
    ['공동 또는 단독 1순위', 'top'],
    ['단독 1순위', 'only']
  ]
  const summary = Object.entries(d.arms).map(([m, entry]) => {
    const r = entry.cells[part].views[side][cut]
    return [
      usArms[m],
      num(r.near),
      num(r.pass),
      num(r.turn),
      num(r.regain),
      num(r.advance),
      num(r.only),
      num(r.directOnly)
    ]
  })
  const rows = Object.entries(usMoments).map(([h, label]) => {
    const r = view[h]
    return [label, num(r.available), num(r.near), num(r.turn), num(r.eligible), num(r.only), num(r.directOnly)]
  })
  return (
    `<p>${usTeams[key]} · ${usParts[part]} · ${usDirections[side]} · ${usMoments[cut]}. 장면마다 한 번이라도 단서가 보이면 한 건으로 셉니다.</p>` +
    cards(
      stat(
        '장면 수',
        num(n) + '개',
        cut === '999' ? '전체 길이 사용' : num(q.available) + '개가 해당 시각까지 지속'
      ),
      stat('최근 탈취 단서', num(q.regain) + '개', '전술판에서 전환 확인'),
      stat('단독 역습 표시', num(q.only) + '개', '해당 장면 중 ' + share(q.only, n, 2), 'warn'),
      stat('단독 직선 전개', num(q.directOnly) + '개', '역습과 별개로 집계')
    ) +
    bars(display.map(([name, k], i) => [name, ratio(q[k], n), box(q[k], n) + '개', i === 6 ? 'cool' : '', 2])) +
    table(
      '공격 장면의 입력 조건 비교',
      ['입력', '소유 후보', '패스', '탈취', '최근 탈취', '12m 전진', '역습 단독', '직선 단독'],
      summary
    ) +
    table(
      '누적 시점별로 신호를 보인 장면',
      ['경과 시간', '관측 가능', '소유 후보', '탈취', '역습 단서 충족', '역습 단독', '직선 단독'],
      rows
    ) +
    note(
      '종료한 장면도 분모에 유지합니다. 장면 후반의 다른 탈취가 표시될 수도 있습니다. 일반 전개 영상이 빠져 있어서 이것만으로 오경보나 경기 전체 인식률을 계산할 수 없습니다.',
      true
    ) +
    (side !== 'either'
      ? details(
          '공 자체의 전진과 비교',
          `<p>처음 4초 이내의 선택한 구간에서 공이 오른쪽으로 12m 이상, 평균 초당 5m 이상 전진한 장면은 ${box(q.free, n)}개입니다. 시작과 그 시점 모두 진행 팀 선수가 공과 1.55m 이내면 ${box(q.controlled, n)}개입니다. 경기장 이탈이나 급격한 위치 점프가 보이면 이 비교를 멈춥니다. 긴 패스와 공중볼도 전진할 수 있어 탈취까지 확인한 근거로 쓰지 않습니다.</p>`,
          true
        )
      : '') +
    details(
      '앞부분이 있는 전체 경기와 비교하기',
      `<p>공급사의 보정 좌표가 포함된 짧은 구간입니다. 전체 경기에서 표시가 얼마나 자주 뜨고 같은 팀의 전환과 만나는지는 별도 20경기에서 확인합니다.</p>${go('football?tab=phases', '국면별 원인 확인')}`
    )
  )
}
function usBind() {
  const key = () => $('#usa-team').value
  function replay() {
    const values = ['arm', 'view', 'slice', 'cut'].map((k) => $('#usa-' + k).value)
    $('#usa-coverage').innerHTML = usCoverage(F.ussf[key()], key(), ...values)
  }
  function model() {
    $('#usa-risk').innerHTML = usRisk(key(), $('#usa-early').value, $('#usa-tail').value)
  }
  function all() {
    $('#usa-provenance').innerHTML = usDetails(key(), F.ussf[key()])
    replay()
    model()
  }
  for (const id of ['arm', 'view', 'slice', 'cut']) $('#usa-' + id).onchange = replay
  for (const id of ['early', 'tail']) $('#usa-' + id).onchange = model
  $('#usa-team').onchange = all
  all()
}
