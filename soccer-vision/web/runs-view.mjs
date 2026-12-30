import { esc, kitColors, time } from './match.mjs'
import { markRun, runCSV, runSummary, runTitles, wingIndex } from './runs.mjs'

const $ = (id) => document.getElementById(id)
const text = (id, s) => {
  if ($(id).textContent !== s) $(id).textContent = s
}
const html = (id, s) => {
  if ($(id)._content !== s) {
    $(id)._content = s
    $(id).innerHTML = s
  }
}
const clock = (t) => time(t, true)
const m = (n) => (Number.isFinite(n) ? n.toFixed(1) + 'm' : '보류')
const opt = (btn, on) => $(btn).setAttribute('aria-pressed', String(on))
const tag = (q) => (q.flank === 'left' ? '왼쪽' : '오른쪽')
const title = (q) => tag(q) + ' ' + runTitles[q.kind]
const states = { auto: '후보', keep: '직접 확인', hold: '보류' }
const points = (xy) => xy.map((x) => x.toFixed(2)).join(',')
const signed = (x) => (x > 0 ? '+' : '') + m(x)
const box = (label, value, note) =>
  `<div><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`
const phases = { opening: '시작', cross: '추월', finish: '판독', decision: '소유 확인' }
const status = (q) =>
  !q.link ? '연결 미확인' : q.link.kind === 'served' ? '침투자에게 연결' : '다른 동료에게 연결'
const keyText = {
  blocked: '중간에 수비',
  tight: '수신 압박',
  closing: '수비 접근',
  space: '간격 확보',
  unknown: '시야 부족'
}
const clamp = (x, low, high) => Math.max(low, Math.min(high, x))

function diagram(q, stage, ctx, full) {
  const sample = q[stage],
    a = sample.carrier,
    b = sample.runner
  const colors = kitColors(ctx.r, ctx.ed, ctx.t)
  const u = (a.xy[0] + b.xy[0]) / 2,
    v = (a.xy[1] + b.xy[1]) / 2
  const w = full ? 111 : 44,
    h = full ? 74 : 29.33
  const x = full ? -3 : clamp(u - w / 2, -2, 107 - w),
    y = full ? -3 : clamp(v - h / 2, -2, 70 - h)
  const r = full ? 1.6 : 0.82
  const layers = []
  const draw = (d, color, width, dash = '') =>
    `<polyline points="${d.map(points).join(' ')}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash || 'none'}"/>`
  const dot = (xy, rad, fill, stroke = 'none', width = 0.15) =>
    `<circle cx="${xy[0]}" cy="${xy[1]}" r="${rad}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`
  const seen = q.path.filter((p) => p.t <= sample.at)
  if (stage === 'finish' && q.defense) {
    layers.push(
      draw([a.xy, q.defense.end.xy], '#ffc18f', r * 0.34, '0.55 0.6'),
      draw([b.xy, q.defense.runner.xy], '#ffc18f', r * 0.34, '0.55 0.6')
    )
  }
  if (stage === 'decision' && q.corridor) {
    layers.push(draw([a.xy, b.xy], '#a0eaff', r * 0.43, '0.65 0.7'))
    const rival = q.corridor.blocker
    if (rival && rival.metres < 4)
      layers.push(draw([rival.xy, rival.point], '#ffc18f', r * 0.33), dot(rival.point, r * 0.38, '#ffab67'))
  }
  for (const [actor, col] of [
    ['carrier', '#fffeef'],
    ['runner', '#d5ff70']
  ]) {
    const path = seen.map((p) => p[actor])
    if (path.length > 1) {
      layers.push(dot(path[0], 0.78 * r, '#003029', col, 0.18 * r), draw(path, col, 0.39 * r))
    }
  }
  const names = []
  for (const p of sample.people.filter((p) => p.id !== a.id && p.id !== b.id).concat([a, b])) {
    const runner = p.id === b.id
    const picked = runner || p.id === a.id
    const color = colors[p.side === 'H' ? 0 : 1]
    if (picked) layers.push(dot(p.xy, r * 1.46, '#103531', runner ? '#d5ff70' : '#fff9d5', 0.21 * r))
    layers.push(dot(p.xy, r * (picked ? 1 : 0.75), color, '#fff', r * 0.11))
    const guard = stage === 'finish' && p.id === q.defense?.end.id
    if (picked || (guard && !full)) {
      const away = runner ? Math.sign(b.xy[1] - a.xy[1]) || 1 : Math.sign(a.xy[1] - b.xy[1]) || -1
      const off = guard ? Math.sign(p.xy[0] - a.xy[0]) || 1 : 0
      const xx = clamp(p.xy[0] + off * r * 4, x + r * 3, x + w - r * 3)
      const yy = clamp(p.xy[1] + (guard ? 0 : away) * r * 2.8, y + 1.5 * r, y + h - r * 1.1)
      names.push(
        `<text x="${xx}" y="${yy}" text-anchor="middle" dominant-baseline="middle" font-size="${r * 1.77}" fill="${runner ? '#ddff9a' : '#fff'}" font-weight="750" paint-order="stroke" stroke="#063d33" stroke-width="${r * 0.63}">T${p.id}</text>`
      )
    }
  }
  return `<svg role="img" aria-label="${esc(title(q))} · ${phases[stage]} ${clock(sample.at)}" viewBox="${x} ${y} ${w} ${h}">
 <rect x="-3" y="-3" width="111" height="74" fill="#073f35"/>
 <rect width="105" height="68" fill="#0a5949"/>
 ${Array.from({ length: 6 }, (_, i) => `<rect x="${i * 17.5}" width="8.75" height="68" fill="#9ecdb0" opacity=".075"/>`).join('')}
 <g fill="none" stroke="#a7cdc2" opacity=".75" stroke-width="${0.19 * r}">
 <path d="M0 0H105V68H0Z M52.5 0V68 M0 13.84H16.5V54.16H0 M105 13.84H88.5V54.16H105 M0 24.84H5.5V43.16H0 M105 24.84H99.5V43.16H105"/>
 <circle cx="52.5" cy="34" r="9.15"/><path d="M35 0V68 M70 0V68" opacity=".53" stroke-dasharray=".8 .8"/></g>
 ${layers.join('')}${names.join('')}</svg>`
}

const template = `<div class="lensGrid runGrid">
 <article class="panel runVisual">
  <div class="bar"><div><small id="runStamp"></small><h3 id="runTitle"></h3></div>
    <div class="lensControls"><button id="runFull" aria-pressed="false">전체 피치</button><button id="runReplay">구간 재생</button></div></div>
  <div id="runField"></div><small id="runKey"></small>
  <div id="runStages" class="lensControls" role="group" aria-label="침투 시점 비교">
    <button id="runOpen">시작</button><button id="runCross">추월</button>
    <button id="runDecision">소유 확인</button><button id="runFinish">판독</button>
  </div>
  <div class="lensControls"><button id="runJump">영상에서 보기</button>
   <button id="runBack" hidden>복기 시점 복귀</button><button id="runPlayer">침투 선수 분석</button></div>
 </article>
 <article class="panel lensStage">
   <div class="bar"><h3 id="runStatus">측면 관측 대기</h3><small id="runReview"></small></div>
   <div id="runMeasures" class="lensMetrics"></div>
   <div id="runFacts"></div>
   <div class="lensControls"><button class="primary" id="runPlan">침투와 패스 작전 설계</button><button id="runLink">연결 시점으로</button></div>
   <div class="lensActions" id="runJudge">
    <label>검토 메모<input id="runNote" type="text" maxlength="240" placeholder="움직임과 패스 타이밍 기록"></label>
    <div class="lensControls"><button id="runKeep">직접 확인</button><button id="runHold">분석 보류</button><button id="runAuto">자동 판정 복원</button></div>
   </div>
 </article>
</div>
<div class="lensGrid">
 <article class="panel lensStage">
   <div class="bar"><h3>측면 움직임</h3><select id="runSpan" aria-label="침투 집계 구간"><option value="120">최근 2분</option><option value="300">최근 5분</option><option value="900">최근 15분</option><option value="all" selected>처음부터</option></select></div>
   <div id="runTotals" class="lensMetrics"></div>
   <small id="runCoverage"></small>
   <div id="runPeople"></div>
 </article>
 <article class="panel lensStage">
   <div class="bar"><h3>침투 장면</h3><div class="lensControls"><select id="runFilter" aria-label="침투 종류">
    <option value="all">전체</option><option value="overlap">오버래핑</option><option value="underlap">언더래핑</option>
    <option value="served">침투자에게 연결</option><option value="other">다른 동료에게 연결</option>
    <option value="unknown">연결 미확인</option><option value="hold">보류</option></select>
    <button id="runExport">CSV</button></div></div>
   <div id="runList"></div>
 </article>
</div>
<details class="panel lensWhy"><summary>측면 침투를 판별하는 방법</summary>
<p>골라인 방향을 정한 뒤, 측면에서 공을 소유한 선수와 우리 팀 동료를 추적합니다. 동료가 1.8m 이상 뒤에서 시작해 1.5m 이상 앞으로 나가고 5m 이상 전진해야 합니다. 추월 순간 둘의 좌우 간격은 1.7~11.5m입니다. 바깥쪽은 오버래핑, 안쪽은 언더래핑으로 표시합니다.</p>
<p>선수 간격과 속도는 이 검토판의 기준입니다. 같은 화면에서 두 선수를 0.64초 이상 연속 추적하고 추월 전후로 소유 근거가 필요합니다. 왼쪽과 오른쪽은 우리 팀의 공격 방향 기준입니다. 소유와 위치가 끊긴 구간은 이어 붙이지 않습니다.</p>
<p>침투 판독 후 2.1초 안에 출발한 패스까지 살펴봅니다. 직접 연결 비율은 보유자가 준 다음 패스의 수신자를 확인한 경우만 분모에 넣습니다. 연결 미확인은 패스 실패를 뜻하지 않습니다. 오프사이드나 코칭 의도까지 판정하지 않습니다.</p>
<p>개념 참고 · <a href="https://www.fifatrainingcentre.com/en/game/game-insights/using-wide-areas.php" target="_blank" rel="noreferrer">FIFA 측면 활용</a> · <a href="https://learning.coachesvoice.com/cv/glossary-football-tactics-coaching/" target="_blank" rel="noreferrer">Coaches’ Voice 축구 전술 용어</a></p>
</details>`

const stageIds = { opening: 'runOpen', cross: 'runCross', finish: 'runFinish', decision: 'runDecision' }
function facts(q) {
  const d = q.defense,
    pass = q.link
  const rows = [
    q.runner.label +
      ' 선수가 ' +
      q.carrier.label +
      ' 선수의 ' +
      m(-q.before) +
      ' 뒤에서 시작해 ' +
      m(q.after) +
      ' 앞으로 나갔습니다.',
    pass
      ? '패스 · ' +
        q.carrier.label +
        ' → ' +
        pass.target +
        ' · ' +
        clock(pass.release) +
        ' 출발, ' +
        clock(pass.at) +
        ' 수신, ' +
        clock(pass.known) +
        ' 판독'
      : '침투 후 누구에게 패스했는지 확인할 근거가 부족합니다.'
  ]
  if (d) {
    rows.push(
      '보유자와 가까운 상대 · ' +
        d.start.label +
        ' ' +
        m(d.start.metres) +
        ' → ' +
        d.end.label +
        ' ' +
        m(d.end.metres) +
        ' (' +
        signed(d.carrierDelta) +
        ')'
    )
    rows.push('침투자와 가까운 상대 · ' + d.runner.label + ' ' + m(d.runner.metres))
  } else rows.push('두 시점에서 가까운 상대가 연속 관측되지 않아 수비 간격 비교를 보류했습니다.')
  const lane = q.corridor
  if (lane) {
    const gap = lane.blocker ? ' · 직선 경로에서 ' + lane.blocker.label + '까지 ' + m(lane.blocker.metres) : ''
    rows.push(clock(q.decision.at) + ' 소유 확인 · ' + keyText[lane.status] + gap)
  }
  return rows
}
function suggestion(q) {
  const p = q.corridor
  if (!p || p.status === 'unknown') return '시야 밖 수비와 공의 위치를 먼저 확인하세요.'
  if (p.status === 'blocked') return '보유자가 공을 더 운반했을 때 수비 뒤로 패스 각도가 열리는지 비교하세요.'
  if (p.status === 'tight') return '침투자를 따라간 수비 옆에 다른 동료가 받을 공간이 있었는지 확인하세요.'
  if (p.status === 'closing') return '수비가 접근하기 전과 후의 패스 길을 비교하세요.'
  if (q.link?.kind === 'served') return '추월하는 순간과 실제 패스가 출발한 순간을 비교해 보세요.'
  return '침투자 발 앞과 원래 보유자의 경로를 비교하고, 다른 수비의 움직임을 확인하세요.'
}
function ranking(runs) {
  const byPlayer = new Map()
  for (const q of runs) {
    if (q.review === 'hold') continue
    const key = q.scene + '/' + q.runner.id
    const item = byPlayer.get(key) ?? {
      scene: q.scene,
      id: q.runner.id,
      label: q.runner.label,
      overlap: 0,
      underlap: 0,
      total: 0,
      advance: 0,
      links: 0,
      taken: 0
    }
    item[q.kind]++
    item.total++
    item.advance += q.advance
    if (q.link) item.links++
    if (q.link?.kind === 'served') item.taken++
    byPlayer.set(key, item)
  }
  return [...byPlayer.values()].sort((a, b) => b.total - a.total || b.advance - a.advance)
}
function limits(c) {
  if (!c.wide) return '측면에서 선수와 공이 함께 잡힌 소유 장면이 필요합니다.'
  if (!c.directed)
    return '골키퍼 소속과 위치로 방향을 확인하지 못했습니다. 위에서 이 장면의 공격 방향을 지정하세요.'
  if (!c.paired) return '측면 보유자와 가까운 동료가 0.6초 이상 함께 추적된 구간을 찾지 못했습니다.'
  return '추월 방향과 전진 거리, 두 선수의 연속 이동, 공 소유를 함께 확인할 수 있는 장면을 기다립니다.'
}

export function createWideRuns({ directionFor, jump, replay, download, commit, toast, plan, player }) {
  $('runsPanel').innerHTML = template
  let ctx,
    state,
    team = null,
    index = null,
    current = null,
    pin = null,
    stage = 'finish',
    full = false,
    back = null
  let results = [],
    list = [],
    scope = [],
    summary = null,
    coverage = null,
    draftId = null
  const drafts = new Map()
  function invalidate(appending = false) {
    if (!appending) index = null
  }
  function reset() {
    team = index = current = pin = back = draftId = null
    stage = 'finish'
    full = false
    results = list = scope = []
    drafts.clear()
    $('runFilter').value = $('runSpan').value = 'all'
    $('runNote').value = ''
    $('runBack').hidden = true
  }
  function detail() {
    const q = current
    for (const id of [...Object.values(stageIds), 'runJump', 'runFull', 'runPlayer', 'runPlan', 'runReplay'])
      $(id).disabled = !q
    $('runJudge').hidden = $('runLink').hidden = !q
    $('runBack').hidden = back == null
    $('runMeasures').hidden = $('runStages').hidden = !q
    if (!q) {
      text('runTitle', '측면 지원 관측')
      text('runStamp', clock(ctx.t) + '까지')
      text('runStatus', scope.length ? '필터에 맞는 침투 없음' : '측면 관측 대기')
      text('runReview', '')
      html(
        'runFacts',
        `<p>${esc(scope.length ? '침투 종류를 전체로 돌려 다른 장면을 확인하세요.' : limits(coverage))}</p>`
      )
      html(
        'runField',
        `<div class="runEmpty"><b>판독한 침투 장면이 없습니다.</b>${coverage.latest != null ? `<button data-wide>마지막 측면 소유 ${clock(coverage.latest)}</button>` : ''}</div>`
      )
      text('runKey', '판정이 없을 때도 아래에서 관측 범위를 확인할 수 있습니다.')
      draftId = null
      return
    }
    const point = q[stage]
    text('runTitle', title(q) + ' · ' + q.runner.label)
    text(
      'runStamp',
      clock(q.start) +
        ' – ' +
        clock(q.known) +
        ' · ' +
        q.carrier.label +
        ' 보유 · 공격 ' +
        (q.sign === 1 ? '→' : '←')
    )
    text('runStatus', status(q) + (q.link ? ' · ' + q.link.target : ''))
    text('runReview', states[q.review])
    html('runField', diagram(q, stage, ctx, full))
    text(
      'runKey',
      clock(point.at) +
        ' · 흰색은 보유자, 연두색은 침투자' +
        (stage === 'decision' && q.corridor
          ? ' · 파란 점선은 비교 경로'
          : stage === 'finish' && q.defense
            ? ' · 주황 점선은 수비 간격'
            : '')
    )
    opt('runFull', full)
    for (const [step, id] of Object.entries(stageIds)) {
      opt(id, stage === step)
      text(id, phases[step] + ' ' + clock(q[step].at))
    }
    $('runLink').hidden = !q.link
    $('runPlan').disabled = q.review === 'hold' || !q.corridor
    html(
      'runMeasures',
      box('침투 전진', m(q.advance), q.seconds.toFixed(2) + '초') +
        box('추월 간격', m(q.width), clock(q.crossing)) +
        box('보유자 여유', m(q.defense?.end.metres), '판독 순간') +
        box('침투자 여유', m(q.defense?.runner.metres), '판독 순간')
    )
    html(
      'runFacts',
      facts(q)
        .map((x) => `<p>${esc(x)}</p>`)
        .join('') + `<p class="runTip">${esc(suggestion(q))}</p>`
    )
    if (draftId !== q.id) {
      draftId = q.id
      $('runNote').value = drafts.get(draftId) ?? q.note
    }
    opt('runKeep', q.review === 'keep')
    opt('runHold', q.review === 'hold')
    $('runAuto').disabled = q.review === 'auto'
  }

  function show() {
    const span = $('runSpan').value
    const from = span === 'all' ? ctx.r.settings.start : Math.max(ctx.r.settings.start, ctx.t - Number(span))
    const match = $('runFilter').value
    scope = results.filter((q) => q.known >= from)
    list = scope
      .filter(
        (q) => match === 'all' || match === q.kind || match === q.review || match === (q.link?.kind ?? 'unknown')
      )
      .reverse()
    summary = runSummary(scope)
    coverage = index.coverage(ctx.t, from)
    const c = coverage,
      s = summary
    $('runExport').disabled = !list.length
    html(
      'runTotals',
      box('침투 후보', s.total + '건', '보류 ' + s.held + '건') +
        box('바깥', s.overlaps + '건', '오버래핑') +
        box('안쪽', s.underlaps + '건', '언더래핑') +
        box('직접 연결', s.observedLinks ? s.served + ' / ' + s.observedLinks : '보류', '패스 확인 기준')
    )
    text(
      'runCoverage',
      clock(from) +
        ' – ' +
        clock(ctx.t) +
        ' · 측면 소유 ' +
        c.wide +
        '장 중 방향 확인 ' +
        c.directed +
        '장, 동료와 0.6초 이상 추적 ' +
        c.paired +
        '장'
    )
    html(
      'runPeople',
      ranking(scope)
        .slice(0, 12)
        .map(
          (p) => `<button data-id="${p.id}" data-scene="${p.scene}">
      <b>${esc(p.label)}</b><span>바깥 ${p.overlap} · 안쪽 ${p.underlap}</span><strong>평균 ${m(p.advance / p.total)}</strong>
      <small>${p.links ? '직접 연결 ' + p.taken + ' / ' + p.links : '연결 미확인'} · 장면 ${p.scene}</small></button>`
        )
        .join('')
    )
    current = list.find((q) => q.id === pin) ?? list[0] ?? null
    if (!current || (pin && pin !== current.id)) {
      pin = null
      stage = 'finish'
    }
    html(
      'runList',
      list
        .map(
          (q, i) => `<button data-run="${i}" aria-pressed="${current === q}">
      <time>${clock(q.known)}</time><span>${title(q)} · ${esc(q.runner.label)}</span><strong>${m(q.advance)}</strong>
      <small>${states[q.review]} · ${status(q)}${q.note ? ' · ' + esc(q.note) : ''}</small></button>`
        )
        .join('') || '<p class="lensEmpty">현재 구간과 필터에 맞는 침투가 없습니다.</p>'
    )
    detail()
  }

  for (const [step, id] of Object.entries(stageIds))
    $(id).onclick = () => {
      stage = step
      detail()
    }
  $('runFull').onclick = () => {
    full = !full
    detail()
  }
  $('runSpan').onchange = $('runFilter').onchange = show
  $('runList').onclick = (e) => {
    const button = e.target.closest('[data-run]')
    const item = button && list[+button.dataset.run]
    if (!item) return
    pin = item.id
    stage = 'finish'
    show()
    $('runTitle').scrollIntoView?.({ block: 'nearest' })
  }
  $('runPeople').onclick = (e) => {
    const button = e.target.closest('[data-id]')
    if (button) player(+button.dataset.id, +button.dataset.scene)
  }
  $('runNote').oninput = (e) => {
    if (draftId) drafts.set(draftId, e.target.value)
  }
  function review(value) {
    if (!current) return
    try {
      markRun(state.edits, ctx.r.settings, current, value, $('runNote').value.trim())
      drafts.delete(current.id)
      draftId = null
      commit(
        value === 'auto'
          ? '침투 자동 판정을 복원했습니다.'
          : value === 'keep'
            ? '침투 확인과 메모를 저장했습니다.'
            : '측면 집계에서 보류했습니다.'
      )
    } catch (e) {
      toast(e.message)
    }
  }
  $('runKeep').onclick = () => review('keep')
  $('runHold').onclick = () => review('hold')
  $('runAuto').onclick = () => review('auto')
  function watch(t) {
    if (t == null) return
    back ??= { t: ctx.t, pin: current?.id ?? null, stage }
    jump(t)
  }
  $('runField').onclick = (e) => {
    if (e.target.closest('[data-wide]')) watch(coverage.latest)
  }
  $('runJump').onclick = () => watch(current?.[stage].at)
  $('runLink').onclick = () => watch(current?.link?.known)
  $('runBack').onclick = () => {
    if (!back) return
    const saved = back
    back = null
    pin = saved.pin
    stage = saved.stage
    jump(saved.t)
  }
  $('runPlayer').onclick = () => {
    if (current) player(current.runner.id, current.scene)
  }
  $('runReplay').onclick = () => {
    if (!current) return
    replay(
      {
        id: 'wing-' + current.id,
        start: current.start,
        end: Math.min(ctx.t, (current.link?.known ?? current.known) + 0.55),
        title: title(current)
      },
      ctx.t
    )
  }
  $('runExport').onclick = () => {
    if (list.length)
      download(runCSV(list.slice().reverse()), 'text/csv;charset=utf-8', 'csv', '측면침투-' + ctx.team)
  }
  $('runPlan').onclick = () => {
    const q = current
    if (!q?.corridor || q.review === 'hold') return
    const [x, y] = q.finish.runner.xy
    plan(
      q.decision.at,
      { from: q.carrier.id, to: q.runner.id, scene: q.scene },
      title(q) + ' · ' + q.runner.label + '의 침투와 ' + q.carrier.label + '의 패스 타이밍 검토',
      { id: q.runner.id, scene: q.scene, x, y }
    )
  }
  function paint(cur, session, rows) {
    ctx = cur
    state = session
    if (team !== ctx.team) reset()
    team = ctx.team
    index ??= wingIndex(ctx.r, state.edits, team, (f) => directionFor(team, f))
    results = index(ctx.t, rows)
    show()
  }
  return {
    reset,
    invalidate,
    paint,
    notes: () => [
      '측면 침투 · ' + $('runCoverage').textContent,
      ...list.map(
        (q) =>
          clock(q.known) +
          ' · ' +
          title(q) +
          ' · ' +
          q.runner.label +
          ' · ' +
          m(q.advance) +
          ' · ' +
          status(q) +
          ' · ' +
          states[q.review] +
          (q.note ? ' · ' + q.note : '')
      )
    ]
  }
}
