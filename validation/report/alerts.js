const alertTypes = { counter: '역습', direct: '직선 전개' }
const alertSettings = { balanced: '검증 구간 F1 우선', selective: '검증 구간 연결률 50% 이상' }
const alertOrigins = { context: '공과 선수 · 감지', ball: '공만 · 감지', filled: '공과 선수 · 추정 포함' }
const alertExamples = { hit: '같은 국면에 연결', own: '다른 공격을 알림', miss: '알리지 못한 국면' }
const alertOpponent = {
  native: '전술판 10Hz',
  first: '전술판 5Hz',
  long: '전술판 · 긴 속도 관측',
  ball: '후보 · 공만 감지',
  filled: '후보 · 추정 포함'
}
const alertText = {
  own: '같은 팀의 다른 공격',
  other: '반대 팀이 공격 중',
  repeat: '이미 연결한 국면에 추가 표시',
  unmarked: '기준 국면이 없는 시점'
}
function alertView() {
  return (
    panel(
      '경기 중 전개 후보를 찾는 실험',
      `<div class="toolbar">
      ${select('forecast-task', '확인할 전개', Object.entries(alertTypes), 'counter')}
      ${select('forecast-rule', '알림 기준', Object.entries(alertSettings), 'balanced', true)}
    </div><div id="forecast-score" aria-live="polite"></div>`,
      '호주 A리그 20경기에서 양 팀이 모두 빠진 다른 경기만으로 신호를 학습했습니다. 공을 보낸 뒤 아직 누가 받을지 정해지지 않은 순간도 다룹니다.'
    ) +
    panel(
      '경기 장면과 실제 알림 시각',
      `<div class="toolbar">
      ${select('forecast-scene', '선수·공 감지 기준 사례', Object.entries(alertExamples), 'hit', true)}
      <label for="forecast-ghost"><input type="checkbox" id="forecast-ghost"> 추정 위치도 표시</label>
    </div><div id="forecast-review"></div>`,
      '사례는 채점을 마친 뒤 골랐습니다. 추정 위치를 켜면 경기장 표시만 바뀝니다.'
    ) +
    '<div class="stack" id="forecast-more"></div>'
  )
}

function forecastStats(task, rule) {
  const d = F.alerts
  const v = d.tasks[task],
    x = v.arms.context.results[rule]
  const main = [
    ...Object.entries(v.app).map(([k, r]) => [alertOpponent[k], r]),
    ...Object.entries(alertOrigins).map(([k, name]) => ['후보 · ' + name, v.arms[k].results[rule]])
  ]
  const tab = main.map(([name, r]) => [
    name,
    num(r.tp),
    num(r.pred),
    num(r.ref),
    pct(r.precision),
    pct(r.recall),
    pct(r.f1),
    fmt(r.per90, 1)
  ])
  const byPhase = Object.entries(x.groups)
    .map(([k, q]) => phaseTerms[k] + ' ' + box(q.found, q.n) + '개')
    .join(' · ')
  const diffs = Object.entries(v.paired[rule]).map(([k, b]) => {
    const interval = b.delta.f1.interval
    return [
      alertOpponent[k],
      num(b.same),
      num(b.gained),
      num(b.lost),
      num(b.neither),
      num(b.more),
      num(b.less),
      interval ? interval.map((s) => fmt(s * 100, 2)).join(' ~ ') + '%p' : '—'
    ]
  })
  const drift = x.scores
  const competition = Object.entries(x.wrong)
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => [phaseTerms[name], num(n)])
  $('#forecast-score').innerHTML =
    cards(
      stat('같은 국면에 연결', box(x.tp, x.ref), alertTypes[task] + ' 후보 · ' + pct(x.recall)),
      stat('표시 중 연결', pct(x.precision), box(x.tp, x.pred) + '회', 'warn'),
      stat('90분당 미연결 표시', fmt(x.per90, 1) + '회', num(x.fp) + '회 · ' + fmt(d.hours, 2) + '시간'),
      stat('알린 시점', x.median == null ? '—' : fmt(x.median, 1) + '초', '연결된 구간의 시작부터 중앙값')
    ) +
    `<p>${byPhase}. ${num(x.inactive)}경기에서 기준을 선택하지 못해 전체 알림을 보류했습니다.</p>` +
    table(
      '현재 앱과 실험 신호 비교',
      ['점검 경로', '연결', '표시', '국면', '표시 중 연결', '국면 중 연결', 'F1', '미연결/90분'],
      tab
    ) +
    note(
      '각 팀을 초당 5회 확인했습니다. 현재 전술판은 단독 1순위가 시작된 시각을 셉니다. 실험은 같은 방향의 후보를 두 번 연속 확인한 시각에 알립니다. 이 후보는 실시간 패스 성공이나 감독의 의도를 확정하지 않습니다.',
      true
    )
  const calibration = ([hits, total, count]) => `${num(hits)} / ${num(total)} · ${num(count)}국면`
  const games = x.games.map((g) => [
    esc(F.phases.names[g.key]),
    num(g.fit),
    calibration(g.calibration),
    g.cut === null ? '보류' : num(g.cut),
    num(g.tp),
    num(g.pred),
    num(g.ref),
    pct(g.precision),
    pct(g.recall)
  ])
  const joined = Object.entries(x.categories).map(([k, n]) => [
    alertText[k],
    ratio(n, x.fp),
    num(n) + '회',
    k === 'repeat' ? 'cool' : ''
  ])
  const conditions = Object.values(d.tasks).flatMap((t) => Object.values(t.arms).map((q) => q.results.balanced))
  const progress = conditions.reduce((sum, r) => sum + r.checks, 0)
  $('#forecast-more').innerHTML =
    panel(
      '알림이 국면과 만나지 않은 이유',
      bars(joined) +
        details('같은 팀의 다른 공격', table('미연결 세부 국면', ['외부 국면', '알림 수'], competition), true) +
        note(
          `같은 국면에 들어간 알림은 ${num(drift.inside)}회입니다. 종료 후 3초까지 허용하면 ${num(drift.plus3)}회, 팀을 바꾸면 ${num(drift.opposite)}회, 전후반별로 시각을 60초씩 순환 이동하면 ${num(drift.late)}회가 연결됩니다.`
        ),
      '같은 팀·전후반의 같은 국면 안에서 알린 첫 시각을 한 번 연결합니다. 다른 전술로 기록된 시점이나 같은 구간에 재차 알린 것도 미연결에 들어갑니다.'
    ) +
    panel(
      '같은 국면에서 바뀐 판정',
      table(
        '기준별로 공과 선수를 함께 감지한 결과와 비교',
        ['비교 대상', '공통', '새 연결', '사라짐', '둘 다 미연결', '증가 경기', '감소 경기', 'F1 차이 구간'],
        diffs
      ) +
        `<p>증가와 감소는 경기별 연결 수를 기준으로 셉니다. 같은 경기를 짝지어 10,000번 재표집한 F1 차이의 2.5~97.5백분위입니다. 여러 경기에 같은 팀이 나오고 학습 자료도 겹칩니다. 새로운 리그에서 같은 효과를 기대할 근거는 부족합니다.</p>` +
        details(
          '20경기의 학습 규모와 판정 기준',
          table(
            '경기별 알림 문턱과 결과',
            [
              '평가 경기',
              '학습 경기',
              '검증 연결 / 표시 · 국면',
              '64표 중 기준',
              '연결',
              '표시',
              '국면',
              '표시 중 연결',
              '국면 중 연결'
            ],
            games
          )
        ),
      '감지한 공과 선수 배치를 함께 쓰는 실험을 기준으로 비교 대상에는 없던 연결 수와 사라진 수를 표시합니다.'
    ) +
    panel(
      '학습과 실시간 입력을 분리한 방식',
      `<p>같은 두 구단끼리 치른 경기들은 묶어 ${num(d.folds)}개 대진으로 나눴습니다. 각 대진에서 두 팀이 출전한 경기는 모두 학습과 기준 선택에서 제외합니다. 다른 ${num(d.fit[0])}~${num(d.fit[1])}경기로 학습하고 별도 3경기에서 알림 기준을 골랐습니다. 20경기를 한 번씩 평가합니다.</p>` +
        `<p>현재 시점과 지난 8초의 공 위치·이동 경로 등 ${num(d.ball)}개 값에 선수 간격·전진·공 근처의 소유 변화 등을 더하면 ${num(d.columns)}개입니다. 마지막 공 관측이 0.5초보다 오래되면 보류합니다. ${box(v.arms.context.ready, d.clock)}개 확인 시점에서 감지 좌표로 판정이 가능했습니다. 추정 좌표까지 쓰면 ${num(v.arms.filled.ready)}개입니다.</p>` +
        details(
          '알림 기준과 동작 확인',
          `<p>랜덤 포리스트의 64개 트리 중 기준 이상이 찬성하고 상대 팀보다 많이 받은 상태가 0.2초 간격으로 두 번 이어져야 합니다. 1초 이내로 이어지는 후보를 묶고, 알림 뒤 같은 팀의 같은 후보를 4초간 다시 알리지 않습니다. 투표 수는 성공 확률과 다릅니다.</p>
       <p>F1 우선은 검증 3경기의 표시 중 연결률과 국면 중 연결률의 조화평균을 높이는 설정입니다. 더 엄격한 조건은 검증에서 4번 이상 알리고 그중 절반 이상을 연결한 기준만 사용합니다. 평가 경기에서 같은 비율을 보장할 수 없습니다.</p>
       <p>이후와 8초 이전을 잘라 재계산한 값 ${num(d.probes)}건, 한 시점씩 독립적으로 다시 계산한 투표 ${num(d.voteChecks)}건을 비교했습니다. 기본 설정에서는 알림 ${num(progress)}개를 골라 이후 투표를 제거해도 같은 시각에 열리는지 확인했습니다. 좌표를 만든 공급사의 처리 과정은 검증 범위에 포함되지 않습니다.</p>`
        ) +
        note(
          '현재 앱에서 취약한 전개를 본 뒤 같은 경기들로 진행한 탐색입니다. 이 신호는 연구용이며 앱의 기본 판정에는 적용하지 않았습니다.'
        )
    )
}

function alertChart(c) {
  const arm = c.streams.context
  const last = c.frames.length - 1
  const x = (i) => 8 + (434 * i) / last,
    y = (v) => 84 - v
  let paths = ''
  const left = c.side === 'H' ? 0 : 1
  for (const index of [0, 1]) {
    const hue = index === 0 ? '#006f58' : '#bb4e19'
    let segment = ''
    arm.marks.forEach((row, j) => {
      const v = row[index]
      if (v < 0) {
        segment = ''
        return
      }
      const a = x(j * 2),
        b = y(v)
      const focus = c.side === (index === 0 ? 'H' : 'A')
      if (segment) paths += `<path d="M${segment}L${a} ${b}" stroke="${hue}" stroke-width="${focus ? 2.4 : 1.5}"/>`
      segment = a + ' ' + b
      if (row[2] === (index === 0 ? 'H' : 'A'))
        paths += `<circle data-alert-at="${j * 2}" cx="${a}" cy="${b}" r="4" fill="${hue}" stroke="white"/>`
    })
  }
  const start = Math.max(0, Math.round(10 * (c.phaseStart - c.start)))
  const end = Math.min(last, Math.round(10 * (c.phaseEnd - c.start)))
  const cut = arm.cut
  return `<svg role="img" aria-label="검토 팀과 상대 팀의 9초 투표 수. 검토 팀은 ${endpointNames[c.side]}입니다." viewBox="0 0 450 98" width="100%">
     <rect x="8" y="18" width="434" height="68" fill="#f1f5f5" rx="3"/>
     <rect x="${x(start)}" y="18" width="${x(end) - x(start)}" height="68" fill="#fcedc6"/>
     <path d="M8 ${y(cut)}H442" stroke="#59666a" stroke-width="1.4" stroke-dasharray="4 3"/>
     <text x="8" y="12" font-size="12" fill="#364b4f">기준 ${num(cut)} / 64</text>
     <text x="442" y="12" text-anchor="end" font-size="12" fill="${left === 0 ? '#006f58' : '#bb4e19'}">${endpointNames[c.side]} 기준</text>
     ${paths}
     <line id="forecast-marker" x1="8" y1="17" x2="8" y2="90" stroke="#0c2533" stroke-width="1.4"/>
     </svg>`
}
function forecastTrace(c, i, estimated) {
  const trail = []
  for (let j = i; j >= Math.max(i - 10, 0); j--) {
    const b = c.frames[j].find((row) => !row[0] && (estimated || row[3]))
    if (!b) break
    if (trail.length && Math.hypot(b[1] - trail.at(-1)[0], b[2] - trail.at(-1)[1]) > 5.4) break
    trail.push([b[1], b[2]])
  }
  return trail.length > 1
    ? `<polyline points="${trail.map((z) => z.join(',')).join(' ')}" fill="none" stroke="#fbe077" stroke-linecap="round" stroke-width=".48" stroke-dasharray=".78 .51"/>`
    : ''
}

// Only move visible, unchanged identifiers between recorded frames on playback.
// Labels, event times and counts always use the unmodified log.
function pitchBlend(host, c, i) {
  if (i + 1 >= c.frames.length) return () => {}
  const current = new Map(c.frames[i].map((r) => [r[0], r]))
  const next = new Map(c.frames[i + 1].map((r) => [r[0], r]))
  const motion = []
  for (const node of host.querySelectorAll('[data-pitch-id]')) {
    const key = Number(node.dataset.pitchId),
      from = current.get(key),
      to = next.get(key)
    if (!from || !to || from[3] !== to[3]) continue
    const dx = to[1] - from[1],
      dy = to[2] - from[2]
    if (Math.hypot(dx, dy) > (key ? 2 : 5.4)) continue
    motion.push([node, from[1], from[2], dx, dy])
  }
  return (part) => {
    for (const [node, x, y, dx, dy] of motion)
      node.setAttribute('transform', `translate(${x + dx * part} ${y + dy * part})`)
  }
}

function bindAlerts(params) {
  const task = $('#forecast-task'),
    rule = $('#forecast-rule'),
    scene = $('#forecast-scene'),
    ghost = $('#forecast-ghost')
  if(Object.hasOwn(alertTypes,params.get('task')))task.value=params.get('task')
  let clip,
    at = -1,
    animate
  function rebuild() {
    pause()
    forecastStats(task.value, rule.value)
    choose()
  }
  function choose() {
    pause()
    const c = F.alertScenes[task.value][rule.value][scene.value]
    clip = c
    const direction = c.direction === 1 ? '오른쪽 →' : '← 왼쪽'
    const marked = c.reason === 'miss' ? '국면 중간' : '알림 순간'
    const detail =
      c.reason === 'hit'
        ? '국면 시작 후 ' + fmt(c.start + c.index / 10 - c.phaseStart, 1) + '초에 처음 알렸습니다.'
        : c.reason === 'own'
          ? '같은 팀이 공격했지만 다른 국면으로 기록된 시점에 알렸습니다.'
          : '공과 선수를 함께 감지한 실험에서 이 국면 중 알림을 내지 못했습니다.'
    $('#forecast-review').innerHTML =
      `<div class="line"><p><b>${endpointNames[c.side]} · ${c.period === 1 ? '전반' : '후반'} · ${direction}</b> · ${esc(c.title)} · ${esc(c.key)}</p>${badge(alertTypes[task.value] + ' 후보')}</div>
      <div class="case-grid">
        <div>
          <div class="pitch" id="forecast-pitch"></div>
          <div class="line"><input style="max-width:100%;flex:1" aria-label="전개 장면 시각" id="forecast-time" type="range" min="0" max="${c.frames.length - 1}" step="1"><output for="forecast-time" id="forecast-clock"></output></div>
          <div class="controls">
             <button id="run" aria-pressed="false">재생</button>
             <button id="forecast-zero">처음</button>
             <button id="forecast-back">−0.2초</button>
             <button id="forecast-next">+0.2초</button>
             <button id="forecast-focus">${marked}</button>
          </div>
          <p class="small">민트색은 홈, 주황색은 원정입니다. 점선은 최근 1초의 공 이동입니다. 위치가 끊긴 곳은 연결하지 않습니다. 재생 중 두 시점 사이를 부드럽게 보여주는 처리는 그림에만 적용합니다.</p>
        </div>
        <div>
          <p><b id="forecast-label"></b></p>
          <p class="small" id="forecast-available"></p>
          <div id="forecast-live"></div>
          ${alertChart(c)}
          <p class="small">공과 선수를 함께 감지한 조건의 투표 수입니다. 녹색은 홈, 주황색은 원정입니다. 점은 알림, 가로 점선은 기준, 옅은 노란색은 사후에 대조한 국면입니다. 투표는 0.2초마다 갱신합니다.</p>
        </div>
      </div>` +
      note(
        `외부 기록 · ${phaseTerms[c.phase]} · ${clock(c.phaseStart, 1)}부터 ${clock(c.phaseEnd, 1)} 직전까지. ${detail}`,
        c.reason !== 'hit'
      ) +
      `<p class="small">평가 대진의 기준이 정해졌고 9초 연속 자료가 있는 사례 중에서 골랐습니다. 연결한 국면은 알림 지연 순서로, 다른 공격과 놓친 국면은 지속 시간 순서로 정렬한 가운데 사례입니다. 놓친 국면은 구간 안에 연속 두 번째로 판정이 가능한 시점이 있는 경우입니다.</p>`
    $('#forecast-zero').onclick = () => seek(0)
    $('#forecast-focus').onclick = () => seek(c.index)
    $('#forecast-back').onclick = () => seek(Math.max(0, at - 2))
    $('#forecast-next').onclick = () => seek(Math.min(c.frames.length - 1, at + 2))
    $('#forecast-time').oninput = (e) => seek(Number(e.target.value))
    $('#run').onclick = () => {
      if (playTimer) {
        seek(at)
        return
      }
      const last = c.frames.length - 1
      if (at === last) seek(0)
      const offset = at,
        start = window.performance.now()
      $('#run').textContent = '정지'
      $('#run').setAttribute('aria-pressed', 'true')
      playTimer = setInterval(() => {
        const tick = offset + (window.performance.now() - start) / 100
        const index = Math.min(last, Math.floor(tick))
        if (index !== at) draw(index)
        if (index === last) {
          pause()
          return
        }
        animate(tick - index)
      }, 25)
    }
    seek(c.index)
  }
  function seek(index) {
    pause()
    draw(index)
  }
  function draw(i) {
    at = i
    const c = clip,
      sample = c.frames[i]
    const host = $('#forecast-pitch')
    host.innerHTML = pitch(c, i, ghost.checked, true, forecastTrace(c, i, ghost.checked))
    animate = pitchBlend(host, c, i)
    const t = clock(c.start + i / 10, 1)
    const j = Math.floor(i / 2)
    $('#forecast-clock').value = t
    $('#forecast-time').value = i
    $('#forecast-time').setAttribute('aria-valuetext', t)
    $('#forecast-back').disabled = i === 0
    $('#forecast-next').disabled = i === c.frames.length - 1
    $('#forecast-marker').setAttribute('transform', 'translate(' + (434 * i) / (c.frames.length - 1) + ' 0)')
    const parts = c.spans
      .filter((s) => s.a <= i && i < s.b)
      .map((s) => endpointNames[s.team] + ' · ' + phaseTerms[s.phase])
    $('#forecast-label').textContent = parts.length ? '기록상 ' + parts.join(' / ') : '기준 국면이 없는 시점'
    const ball = sample.find((v) => v[0] === 0)
    const seen = sample.filter((v) => v[0] && v[3]).length
    const shown = sample.filter((v) => v[0] && (v[3] || ghost.checked)).length
    $('#forecast-available').textContent =
      `감지 선수 ${seen}명 · 표시 ${shown}명 · 공 ${ball?.[3] ? '감지' : ball ? '추정만 가능' : '미관측'}`
    const rows = Object.entries(alertOrigins).map(([key, name]) => {
      const run = c.streams[key],
        [h, a, side] = run.marks[j]
      const state =
        run.cut === null ? '기준 보류' : h < 0 ? '관측 보류' : side ? endpointNames[side] + ' 알림' : '—'
      return [
        name,
        h < 0 ? '—' : num(h) + ' / ' + num(a),
        run.cut === null ? '—' : num(run.cut),
        side ? badge(state) : state
      ]
    })
    $('#forecast-live').innerHTML = table(
      '전개 후보 신호',
      ['입력', '홈 / 원정', '기준', clock(c.start + j / 5, 1)],
      rows
    )
  }
  task.onchange = rule.onchange = rebuild
  ghost.onchange = () => seek(at)
  scene.onchange = choose
  rebuild()
}
