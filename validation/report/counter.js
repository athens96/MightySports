const gateArmNames = {
  native: '앱 10Hz · 0.85m',
  first: '앱 5Hz · 1.55m',
  wide: '실험 10Hz · 1.55m',
  long: '실험 10Hz · 1.55m · 긴 속도 구간',
  complete: '추정 포함 · 앱 10Hz',
  completeLong: '추정 포함 · 실험 10Hz · 긴 속도 구간'
}
const gateConditions = {
  counter: ['4초 이내에 탈취', '탈취 뒤 12m 이상 전진', '초당 5m 전진 또는 패스 연결'],
  direct: ['마지막 패스 25m 이상', '골문 쪽으로 20m 이상 전진', '3초 이내에 도달하거나 상대 진영에서 수신'],
  low: [
    '자기 진영 ⅓에 수비 중심 유지',
    '상대의 연속 소유 중 공 뒤에 6명 이상',
    '전후 간격 32m 이내 또는 약 1초 유지'
  ],
  mid: [
    '가운데 ⅓에 수비 중심 유지',
    '상대의 연속 소유 중 공 뒤에 6명 이상',
    '전후 간격 32m 이내 또는 약 1초 유지'
  ],
  high: ['압박 또는 상대에게 직접 접근', '상대 진영 마지막 ⅓에서 압박', '수비선 38m 전진 또는 상대 진영 5명 이상']
}
const gateRank = { eligible: '필수 두 단서와 추가 단서', top: '공동 1순위 포함', only: '단독 1순위' }
const gateChoices = (source) =>
  Object.keys(F.conditions.arms).filter((k) => (source === 'all') === k.startsWith('complete'))
const gateClockLabel = (q) => `초당 ${q}회 확인`
const gateSelectArms = (mode) => gateChoices(mode).map((k) => [k, gateArmNames[k]])
function gatePanel() {
  if (!F.conditions) return ''
  return panel(
    '전술을 놓친 단계',
    `<div class="toolbar">
    <div id="gate-model"></div><div id="gate-sampling"></div>
    </div>
    <div id="gate-result" aria-live="polite"></div>`,
    '위에서 고른 전술과 위치 입력으로 확인합니다. 좌표를 받는 주기와 전술을 확인하는 주기를 나눠 봅니다. 기준은 앱 10Hz 감지 좌표에서 초당 한 번 확인한 결과입니다.'
  )
}

function bindGates() {
  if (!F.conditions) return
  const d = F.conditions
  const input = $('#phase-track')
  const style = $('#phase-filter')
  const sample = () => $('#gate-rate').value
  const current = () => $('#gate-arm').value
  function setupRate(value) {
    const options = Object.keys(d.arms[current()].cells)
    const initial = options.includes(value) ? value : options.at(-1)
    $('#gate-sampling').innerHTML = select(
      'gate-rate',
      '전술 비교 주기',
      options.map((q) => [q, gateClockLabel(q)]),
      initial
    )
    $('#gate-rate').onchange = draw
    draw()
  }
  function setupArm() {
    const options = gateSelectArms(input.value)
    $('#gate-model').innerHTML = select('gate-arm', '입력과 접촉 반경', options, options[0][0])
    $('#gate-arm').onchange = () => setupRate(sample())
    setupRate('10')
  }
  function draw() {
    const k = style.value,
      arm = current(),
      hz = sample()
    const [first, next, also] = gateConditions[k]
    const desc = {
      sample: '구간 중 확인 시점이 있음',
      assessed: '전술 비교 가능',
      firstKnown: '첫 단서를 판정할 자료가 있음',
      first,
      nextKnown: '둘째 단서를 함께 판정 가능',
      both: next,
      eligible: also,
      top: '공동 또는 단독 1순위',
      only: '단독 1순위',
      onset: '단독 표시의 시작도 구간 안'
    }
    const selected = d.arms[arm].cells[hz].detail[k]
    const q = selected.ranks.only.inside
    const base = d.arms.native.cells['1'].detail[k].ranks.only.inside
    const counts = selected.gates
    let last = q.ref,
      biggest = 0,
      loss = ''
    const marks = d.gates.map((id) => {
      const now = counts[id],
        diff = last - now
      if (diff > biggest) {
        biggest = diff
        loss = desc[id]
      }
      last = now
      return [
        desc[id],
        ratio(now, q.ref),
        box(now, q.ref) + '개 · 앞 단계에서 ' + num(diff) + '개 감소',
        id === 'onset' ? 'cool' : '',
        2
      ]
    })
    const compare = selected.compare
    const byRank = Object.entries(gateRank).map(([id, title]) => {
      const r = selected.ranks[id]
      return [
        title,
        num(r.inside.tp),
        num(r.inside.pred),
        num(r.one),
        num(r.plus3.tp),
        num(r.plus6.tp),
        num(r.opposite.tp),
        num(r.late.tp)
      ]
    })
    const alternatives = gateChoices(input.value).flatMap((name) =>
      Object.entries(d.arms[name].cells).map(([rate, c]) => {
        const row = c.detail[k].ranks.only
        const a = row.inside
        const label = gateArmNames[name]
        return [
          arm === name && hz === rate ? '<strong>' + label + '</strong>' : label,
          gateClockLabel(rate),
          num(c.detail[k].gates.first),
          num(c.detail[k].gates.eligible),
          num(a.tp),
          num(a.pred),
          pct(a.precision, 2),
          pct(a.recall, 2)
        ]
      })
    )
    const games = selected.games.map(([tp, pred, ref], i) => [
      esc(F.phases.names[d.keys[i]]),
      num(tp),
      num(pred),
      num(ref),
      share(tp, pred, 1),
      share(tp, ref, 1)
    ])
    const byType = Object.entries(selected.sub)
      .map(([id, x]) => phaseTerms[id] + ' ' + box(x.shown, x.n) + '개')
      .join(' · ')
    $('#gate-result').innerHTML =
      cards(
        stat('확인할 전술', styleNames[k], phaseTypes[k] + ' · ' + num(q.ref) + '개'),
        stat('단서 충족', num(counts.eligible) + '개', '국면 안에 자격을 갖춘 적 있음'),
        stat('단독 표시 시작', box(q.tp, q.pred), '전체 표시 중 연결 ' + pct(q.precision, 2)),
        stat('국면 중 연결', pct(q.recall, 2), num(q.games) + '경기 · 기준 ' + pct(base.recall, 2), 'warn')
      ) +
      note(
        `분모는 외부 국면 ${num(q.ref)}개입니다. 가장 많이 줄어든 단계는 ‘${esc(loss)}’이며 ${num(biggest)}개가 빠졌습니다. 각 구간에서 앞 조건을 한 시점에 모두 충족해야 다음 단계로 넘어갑니다.`
      ) +
      bars(marks) +
      `<p>${byType}. ${selected.median == null ? '연결된 구간이 없습니다.' : '국면이 시작된 뒤 첫 단독 표시까지 중앙값은 ' + fmt(selected.median, 2) + '초입니다.'}</p>` +
      table(
        '표시 시작을 순위별로 비교',
        ['조건', '국면 안', '첫 표시', '한 번만 관측', '3초 허용', '6초 허용', '반대 팀', '60초 이동'],
        byRank
      ) +
      `<p>연속 표시의 시작을 한 번 셉니다. 국면이 시작되기 전부터 계속 떠 있던 표시는 위 단계별 집계에는 들어갈 수 있습니다. 순위 조건에 따라 표시가 이어지거나 갈라집니다.</p>` +
      details(
        '입력 설정과 확인 주기별 비교',
        table(
          '같은 경기에서 단독 1순위 비교',
          ['입력', '확인 주기', '첫 단서 충족', '자격 충족', '연결', '첫 표시', '표시 중 연결', '국면 중 연결'],
          alternatives
        ) +
          note(
            '공과 발의 거리를 넓혀 접촉 후보를 더 확인합니다. 긴 속도 구간은 가능한 곳에서 접촉 전후 약 0.2초를 사용하며, 다음 정보가 들어온 때까지 판정을 미룹니다. 실험 입력에서도 전술 조건 네 개는 동일합니다. 추정 좌표는 공급사가 채웠습니다.'
          ),
        true
      ) +
      details(
        '같은 외부 국면에서 무엇이 바뀌었나',
        table(
          '기준과 선택 조건 비교',
          ['양쪽에서 연결', '기준만', '선택 조건만', '양쪽 미연결'],
          [[num(compare.both), num(compare.old), num(compare.new), num(compare.neither)]]
        ) +
          `<p>기준보다 연결이 늘어난 경기는 ${num(compare.gain)}경기, 줄어든 경기는 ${num(compare.loss)}경기입니다. 경기 단위로 짝을 유지해 10,000번 재표집한 국면 연결률 차이의 95% 구간은 ${fmt(compare.interval[0] * 100, 2)}~${fmt(compare.interval[1] * 100, 2)}%p입니다.</p>` +
          table('20경기별 전술 시작', ['대진', '연결', '표시', '국면', '표시 중 연결', '국면 중 연결'], games)
      ) +
      details(
        '재생 검증 방법',
        `<p>기존 정수 초 판정 ${num(d.verified)}건에서 인원과 소유자, 점수와 공동 1위가 같았습니다. 매분 두 시점에 이후 좌표와 미확정 사건을 잘라낸 ${num(d.checks)}건에서 18가지 전술의 모든 단서와 순위를 대조했습니다. 모두 일치했습니다.</p>` +
          `<p>경기와 전후반, 팀이 같은 경우만 셉니다. 14경기에서 후반 시각까지 걸친 전반 국면의 분모를 유지하고 후반 관측은 제외했습니다. 이 비교는 같은 20경기를 반복한 원인 조사입니다. 공급사의 좌표 생성 과정과 영상 인식 속도는 검증 범위 밖입니다.</p>`
      )
  }
  input.addEventListener('change', setupArm)
  style.addEventListener('change', draw)
  setupArm()
}
