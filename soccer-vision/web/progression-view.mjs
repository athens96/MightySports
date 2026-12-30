import { esc, kitColors, nextEvidence, teamName, time } from './match.mjs'
import { createTransitions } from './transition-view.mjs'
import { createWideRuns } from './runs-view.mjs'
import { periodDirection, restartGuide, setPeriodDirection } from './orientation.mjs'
import {
  gameLens,
  matchLedger,
  ledgerCSV,
  markDecision,
  setDirection,
  savedDirection,
  segmentComparison
} from './progression.mjs'

const $ = (id) => document.getElementById(id)
const html = (id, str) => {
  const el = $(id)
  if (el._last !== str) {
    el.innerHTML = str
    el._last = str
  }
}
const set = (id, str) => {
  if ($(id).textContent !== str) $(id).textContent = str
}
const metre = (n) => (n == null ? '보류' : n.toFixed(1) + 'm')
const signed = (n) => (n == null ? '방향 필요' : (n > 0 ? '+' : '') + metre(n))
const at = (t) => time(t, true)
const metric = (title, value, detail = '') =>
  `<div><span>${esc(title)}</span><strong>${esc(value)}</strong><small>${esc(detail)}</small></div>`
const title = (p) => p.source + ' → ' + p.target
const labels = {
  space: '간격 확보',
  blocked: '경로에 수비',
  tight: '수신 압박',
  closing: '수비 접근',
  unknown: '시야 부족'
}
const code = (p) =>
  p.review === 'hold' ? '직접 보류' : !p.supported ? '근거 부족' : p.review === 'keep' ? '직접 확인' : '관측 패스'
const rowText = (p) =>
  [
    code(p),
    p.enteredThird && '공격 지역 진입',
    p.breaks?.length && '수비열 ' + p.breaks.length + '개 통과',
    p.thirdMan && '3인 연계'
  ]
    .filter(Boolean)
    .join(' · ')
const point = (xy) => xy.map((q) => q.toFixed(2)).join(' ')
const line = (a, b, c, dash = '', w = 0.72) =>
  `<path d="M${point(a)}L${point(b)}" fill="none" stroke="${c}" stroke-width="${w}" stroke-dasharray="${dash || 'none'}" stroke-linecap="round"/>`
const dot = (xy, r, c, stroke) =>
  `<circle cx="${xy[0]}" cy="${xy[1]}" r="${r}" fill="${c}" stroke="${stroke}" stroke-width=".35"/>`
const path = (points, col, width = 0.5) =>
  `<polyline points="${points.map(point).join(' ')}" fill="none" stroke="${col}" stroke-linejoin="round" stroke-width="${width}"/>`
function arrow(a, b, c, dash) {
  const u = Math.atan2(b[1] - a[1], b[0] - a[0])
  const head = [-0.54, 0.54].map((v) => [b[0] - 2 * Math.cos(u + v), b[1] - 2 * Math.sin(u + v)])
  return line(a, b, c, dash) + path([head[0], b, head[1]], c, 0.8)
}

// In a still, leave the receiver, marker and any earlier labels visible.
// Do not reposition live labels on every frame as other players pass.
function stillLabel(p, people, placed) {
  const [cx, cy] = p.xy
  const half = 1.1 * ('T' + p.id).length + 0.8
  const positions = [
    [0, -4.9],
    [0, 4.9],
    [-half - 3, 0],
    [half + 3, 0],
    [-half, -5],
    [half, 5]
  ]
  let best
  for (const [dx, dy] of positions) {
    const x = Math.min(106 - half, Math.max(half - 1, cx + dx))
    const y = Math.min(68.5, Math.max(-0.5, cy + dy))
    const collision = placed.some((q) => Math.abs(x - q.x) < half + q.half && Math.abs(y - q.y) < 4.6)
    let score = collision ? 100 : 0
    for (const other of people.values()) {
      if (Math.abs(x - other.xy[0]) < half + 2 && Math.abs(y - other.xy[1]) < 4.1)
        score += other.id === p.id ? 50 : 1
    }
    if (!best || score < best.score) best = { x, y, half, score }
    if (!score) break
  }
  placed.push(best)
  return [best.x, best.y + 1]
}

function picture(ctx, lens, reference, choice, arrival = false) {
  const stamp = arrival ? reference.end : reference?.start
  const snap = reference ? ctx.samples.find((s) => Math.abs(s.t - stamp) < 0.001) : ctx.last
  if (!snap || ctx.reason) return '<p class="lensEmpty">같은 장면에서 선수의 위치를 확인하고 있습니다.</p>'
  const colors = kitColors(ctx.r, ctx.ed, snap.t)
  const title = at(snap.t) + (arrival ? ' 패스 수신 위치' : reference ? ' 패스 출발 위치' : ' 관측 위치')
  const owner = snap.owner,
    lines = []
  const marker = arrival ? (reference.reception?.pressure?.arrival ?? reference.receipt?.nearest) : null
  if (reference) {
    if (reference.supported) lines.push(arrow(reference.a, reference.b, '#e4fe80'))
    for (const b of reference.breaks || []) {
      lines.push(path(b.line, '#ffbf8c', 0.9), dot(b.point, 1.7, '#fff8cf', '#924434'))
    }
    if (reference.thirdMan && !arrival) lines.push(path(reference.thirdMan.path, '#ffd3f3', 0.9))
    const run = reference.reception
    if (run && run.displacement > 0.45) {
      lines.push(dot(arrival ? run.start : run.end, 1.65, 'none', '#fff'), path(run.path, '#fff', 0.65))
    }
    if (marker) {
      lines.push(line(marker.xy, reference.b, '#ffc49b', '.7 .55', 0.6), dot(marker.xy, 2.42, 'none', '#ffc49b'))
      if (run?.pressure && run.displacement >= 1.5)
        lines.push(line(run.pressure.fixed.xy, run.start, '#99e5ff', '.7 .75', 0.43))
    }
  } else for (const row of lens.defense?.lines || []) lines.push(path(row.points, '#ffe3a2', 0.65))
  if (choice) {
    lines.push(arrow(choice.a, choice.b, choice.status === 'space' ? '#83eeff' : '#ffbf8c', '1.5 1.3'))
    const threat =
      choice.status === 'closing'
        ? choice.closer
        : choice.status === 'tight'
          ? choice.marker
          : choice.status === 'blocked'
            ? choice.blocker
            : null
    if (threat) {
      lines.push(dot(threat.xy, 2.5, '#ff8f6130', '#ffb182'))
      if (threat.point) lines.push(line(threat.xy, threat.point, '#ffd6b8', '.6 .6', 0.45))
    }
  }
  const labels = [],
    placed = []
  for (const p of snap.people.values()) {
    if (!['H', 'A'].includes(p.side)) continue
    const selected = p.id === choice?.to || p.id === reference?.to || p.id === owner?.id || p.id === marker?.id
    if (p.id === owner?.id) lines.push(dot(p.xy, 2.65, 'none', '#e4fe80'))
    const col = colors[p.side === 'H' ? 0 : 1]
    lines.push(dot(p.xy, selected ? 1.67 : 1.11, col, p.side === ctx.team ? '#ecfffe' : '#b7ceca'))
    if (selected) {
      const [x, y] = reference
        ? stillLabel(p, snap.people, placed)
        : [Math.min(99, Math.max(6, p.xy[0])), p.xy[1] < 8 ? p.xy[1] + 5 : p.xy[1] - 3.3]
      labels.push(
        `<text x="${x}" y="${y}" fill="white" text-anchor="middle" font-weight="700" font-size="3" stroke="#042d28" stroke-width="1.3" paint-order="stroke">T${p.id}</text>`
      )
    }
  }
  return `<svg viewBox="-3 -3 111 74" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title)}">
    <rect x="-3" y="-3" width="111" height="74" fill="#0a433c"/>
    <g stroke="#adcec180" stroke-width=".33" fill="none"><path d="M0 0h105v68H0zM52.5 0v68M0 13.84h16.5v40.32H0M105 13.84H88.5v40.32H105M0 24.84H5.5v18.32H0M105 24.84H99.5v18.32H105"/><circle cx="52.5" cy="34" r="9.15"/>
    <path d="M35 0v68M70 0v68" stroke-dasharray="1 1.5" stroke-opacity=".7"/></g>
    ${lines.join('')}${labels.join('')}</svg>`
}

const template = `<div class="lensBar panel">
  <div><div class="lensControls"><h3>전개 분석</h3><button id="lensPasses" aria-pressed="true">패스와 전진</button><button id="lensLosses" aria-pressed="false">수비 전환</button><button id="lensRuns" aria-pressed="false">측면 침투</button></div><p id="lensQuality"></p></div>
  <div class="lensControls">
    <label>공격 방향 <select id="lensDirection"><option value="0">자동</option><option value="1">오른쪽 →</option><option value="-1">← 왼쪽</option></select></label>
    <button id="lensSaveDirection">장면에 저장</button>
    <small id="lensDirectionHint"></small>
  </div>
  <details id="lensPeriod">
    <summary>진영 확인과 양 팀 방향 설정</summary>
    <p>중앙 부근의 배치를 원본에서 확인하고 위에서 공격 방향을 고르세요. 재개 장면 후보만 표시하며 킥오프로 기록하지 않습니다.</p>
    <div id="lensSetups" class="lensControls"></div>
    <div class="lensControls"><button id="lensApplyPeriod">여기부터 양 팀에 적용</button><button id="lensEndPeriod">여기부터 자동으로</button><small id="periodStatus"></small></div>
    <p>경기장 좌표의 좌우가 일정한 영상에서 사용하세요. 같은 전후반으로 확인된 표본에만 적용하며 장면별 저장값을 우선합니다.</p>
  </details>
</div>
<div id="transitionPanel" hidden></div><div id="runsPanel" hidden></div><div id="lensPassPanel">
<div class="lensGrid">
  <article class="panel lensStage">
    <div class="bar"><div><small id="lensStamp"></small><h3 id="lensHeadline"></h3></div><button id="lensReplay">전개 재생</button></div>
    <div id="lensStats" class="lensMetrics"></div>
    <div id="lensFinding"></div>
    <div class="lensActions" id="lensJudgement">
      <label>검토 메모<input type="text" id="lensNote" placeholder="보류 이유나 확인한 내용" maxlength="240"></label>
      <div class="lensControls"><button id="lensKeep">직접 확인</button><button id="lensHold">분석 보류</button><button id="lensUndo">자동 판정 복원</button></div>
      <small>전술 집계와 연결에만 적용됩니다. 확인해도 부족한 관측 근거는 보완되지 않습니다.</small>
    </div>
  </article>
  <article class="panel">
    <div class="bar"><h3 id="lensChoiceTitle">패스 선택지</h3>
      <div class="lensControls" role="group" aria-label="비교 시점">
        <button id="lensLive" aria-pressed="true">지금</button><button id="lensAtPass" aria-pressed="false">패스 출발 때</button><button id="lensArrival" aria-pressed="false">수신 때</button>
      </div>
    </div>
    <div class="lensPair">
      <div><div id="lensField"></div><small id="lensMapKey"></small></div>
      <div id="lensOptions" aria-label="관측한 동료에게 연결할 수 있는 길"></div>
    </div>
    <div class="lensChoice"><p id="lensOptionText"></p><button id="lensPlan" class="primary">작전으로 설계</button></div>
  </article>
</div>
<div class="lensGrid">
  <article class="panel">
    <div class="bar"><h3>전개 추이</h3><select id="lensSpan" aria-label="비교할 구간"><option value="30">최근 30초</option><option value="120" selected>최근 2분</option><option value="300">최근 5분</option><option value="900">최근 15분</option><option value="all">처음부터</option></select></div>
    <div id="lensSegments"></div><div id="lensLeaders"></div>
  </article>
  <article class="panel">
    <div class="bar"><h3>패스별 검토</h3><div class="lensControls">
      <select id="lensFilter" aria-label="전개 종류"><option value="all">전체</option><option value="line">수비열 통과</option><option value="entry">공격 지역 진입</option><option value="third">3인 연계</option><option value="held">보류</option></select>
      <button id="lensExport">구간 CSV</button></div></div>
    <p id="lensRowStatus"></p>
    <div id="lensRows"></div>
    <button id="lensMore">이전 패스 더 보기</button>
  </article>
</div>
<details class="panel lensKey"><summary>측정 기준과 한계</summary>
<p>한 번의 패스가 확인된 시각에 한 건을 셉니다. 팀과 선수의 화면상 위치를 105 × 68m 경기장에 대응합니다. 전진 거리는 패스의 골라인 방향 성분 중 양수만 합산합니다. 구간 길이와 방향을 확인한 건수를 함께 보세요.</p>
<p>출발 때 수신자가 안 보여도 수신 순간의 위치는 확인할 수 있습니다. 이때는 해당 순간에 6m 안에서 관측한 가장 가까운 상대와의 간격만 표시합니다. 수신자의 위치 변화는 연속해서 추적했을 때만 집계합니다.</p>
<p>상대 필드 선수 6명 이상을 계속 봤을 때만 통과 인원을 계산합니다. 5m 이상 전진한 패스에서 공보다 앞에 있다가 1.5m 이상 뒤로 남은 선수를 셉니다. 수비열은 출발 당시 깊이 차 6m 이내의 두 명 이상입니다. 공이 이들의 평균 깊이를 지나는 순간의 앞뒤 관측 간격은 최대 0.3초입니다.</p>
<p>한 선수가 공을 받고 1.8초 안에 세 번째 선수에게 연결한 두 패스를 봅니다. 세 번째 선수가 받기 전 움직이기 시작하고 총 3m 이상 전진해야 3인 연계 후보입니다.</p>
<p>패스 출발 때 보이던 선수에게 직선으로 보냈을 때의 간격을 비교합니다. 경로에서 1.6m, 수신자에서 2.5m 안에 상대가 있는지 봅니다. 접근 중인 수비수는 최근 움직임으로 0.85초 이내를 추정합니다. 오프사이드, 공 높이, 보이지 않는 수비수와 패스 성공 여부는 판정하지 않습니다.</p>
<p>거리와 시간은 이 앱의 검토 기준입니다. <a href="https://www.fifatrainingcentre.com/en/game/tournaments/u20fwwc/group-stage-review/line-breaks.php" target="_blank" rel="noreferrer">FIFA 수비열 통과</a> · <a href="https://www.fifatrainingcentre.com/en/game/game-analysis/in-possession/third-player-combinations.php" target="_blank" rel="noreferrer">3인 연계</a></p>
</details></div>`

function takeaway(q) {
  if (!q.supported) return q.reason
  const lines = q.breaks?.map(
    (b) =>
      (b.type === 'through' ? '사이' : '바깥') +
      '로 통과 · ' +
      at(b.at) +
      ' · ' +
      b.members.map((id) => 'T' + id).join(' · ')
  )
  const rows = [q.origin + ' → ' + q.destination + (q.enteredThird ? ' · 공격 지역 진입' : '')]
  if (q.space != null)
    rows.push(
      '상대 간격 · 보낸 선수 ' + metre(q.before) + ' → 받은 선수 ' + metre(q.after) + ' (' + signed(q.space) + ')'
    )
  if (q.reception)
    rows.push(
      q.target +
        ' 수신 전 위치 변화 ' +
        metre(q.reception.displacement) +
        (q.reception.progress != null ? ' · 골라인 방향 ' + signed(q.reception.progress) : '')
    )
  if (q.issue) rows.push(q.issue)
  if (lines) rows.push(...lines)
  if (q.thirdMan)
    rows.push(
      '3인 연계 후보 · ' + q.thirdMan.names.join(' → ') + ' · 마지막 선수가 ' + metre(q.thirdMan.advance) + ' 침투'
    )
  return rows.join('\n')
}
function laneNote(q) {
  if (!q) return '볼 소유자와 동료의 연속 관측을 기다립니다.'
  const why =
    q.status === 'closing'
      ? q.closer.label + ' 선수가 패스 길 쪽으로 ' + metre(q.closer.gain) + ' 접근했습니다.'
      : q.status === 'blocked'
        ? q.blocker.label + ' 선수가 직선 경로에서 ' + metre(q.blocker.metres) + ' 거리에 있습니다.'
        : q.status === 'tight'
          ? q.marker.label + ' 선수가 수신자와 ' + metre(q.marker.metres) + ' 떨어져 있습니다.'
          : q.status === 'unknown'
            ? '상대 선수 관측이 부족해 빈 공간인지 판단을 보류합니다.'
            : '관측한 수비수 중 수신자와 가장 가까운 거리는 ' + metre(q.marker?.metres) + '입니다.'
  return (
    q.sender +
    ' → ' +
    q.receiver +
    ' · ' +
    q.zone +
    ' · ' +
    metre(q.length) +
    ' 연결 · 전진 ' +
    signed(q.progress) +
    '. ' +
    why
  )
}

function segments({ now, before }) {
  const compare = before.end > before.start
  const tit = (v) => at(v.start) + ' – ' + at(v.end)
  const fields = [
    ['집계한 패스', (s) => s.count + '건' + (s.held ? ' · 보류 ' + s.held : '')],
    ['누적 전진', (s) => (s.progress == null ? '–' : metre(s.progress) + ' · ' + s.signed + '건')],
    ['공격 지역 진입', (s) => (s.entries == null ? '–' : s.entries + '회')],
    ['수비열 통과', (s) => (s.lineBreaks == null ? '–' : s.lineBreaks + '개 · ' + s.measured + '건')],
    ['3인 연계 후보', (s) => (s.thirdMan == null ? '–' : s.thirdMan + '회')]
  ]
  return `<table><thead><tr><th>관측 지표</th><th>지금 구간<small>${tit(now)}</small></th>${compare ? '<th>직전 구간<small>' + tit(before) + '</small></th>' : ''}</tr></thead>
    <tbody>${fields.map(([label, read]) => `<tr><th>${label}</th><td>${read(now)}</td>${compare ? '<td>' + read(before) + '</td>' : ''}</tr>`).join('')}</tbody></table>
    <small>${compare && before.end - before.start < now.end - now.start - 0.1 ? '직전 구간의 관측 시간이 더 짧습니다. ' : ''}– 표시는 측정 근거가 부족한 항목입니다.</small>`
}

export function createProgression({
  directionFor,
  changeDirection,
  clearDirections,
  jump,
  replay,
  download,
  commit,
  toast,
  repaint,
  plan,
  screenLane,
  player
}) {
  $('progressBoard').innerHTML = template
  const transition = createTransitions({
    directionFor,
    jump,
    replay,
    commit,
    toast,
    player,
    download,
    screenLane,
    plan
  })
  const runs = createWideRuns({ directionFor, jump, replay, commit, toast, player, download, plan })
  let view = null
  $('lensPasses').onclick = () => {
    view = 'passes'
    repaint()
  }
  $('lensLosses').onclick = () => {
    view = 'loss'
    repaint()
  }
  $('lensRuns').onclick = () => {
    view = 'runs'
    repaint()
  }
  let ctx,
    lens,
    state,
    selected = null,
    atPass = false,
    target = null,
    choice = null,
    options = [],
    reference = null
  let index = null,
    club = null,
    rows = [],
    nextAt = -Infinity,
    lastAt = -Infinity,
    source = null,
    summary = null
  let subset = [],
    limit = 12,
    noteId = null
  const draftNotes = new Map()
  let guide, guideRecord, guideEdits
  function invalidate(appending = false) {
    nextAt = -Infinity
    transition.invalidate()
    runs.invalidate(appending)
    if (!appending) index = null
  }
  function reset() {
    guide = guideRecord = guideEdits = null
    $('lensPeriod').open = false
    view = null
    transition.reset()
    runs.reset()
    club = ctx = lens = state = source = selected = target = choice = reference = noteId = null
    rows = options = subset = []
    atPass = false
    draftNotes.clear()
    $('lensNote').value = ''
    $('lensSpan').value = '120'
    $('lensFilter').value = 'all'
    limit = 12
    invalidate()
  }
  function period() {
    const at = ctx.t
    if (!index) {
      const team = ctx.team
      index = matchLedger(ctx.r, state.edits, team, (f) => directionFor(team, f))
      nextAt = -Infinity
    }
    if (source !== ctx.r.events || at >= nextAt || at < lastAt) {
      rows = index(at)
      nextAt = nextEvidence(ctx.r, state.edits, at, { includeShirts: false })
      source = ctx.r.events
    }
    lastAt = at
    const length = $('lensSpan').value
    summary = segmentComparison(rows, ctx.r.settings.start, at, length === 'all' ? Infinity : +length)
    html('lensSegments', segments(summary))
    const players = summary.now.players
    html(
      'lensLeaders',
      players.length
        ? `<h4>선수별 관여</h4>${players
            .slice(0, 8)
            .map(
              (p) => `<button data-track="${p.id}" data-in-scene="${p.scene}">
        <b>${esc(p.label)}</b><span>패스 ${p.passes} · 받기 ${p.received}${p.arrivals ? ' · 침투 ' + p.arrivals : ''}</span>
        <strong>${p.measured ? metre(p.progress) + ' 전진' : '전진 보류'}</strong>
        ${p.receivingSamples ? `<small>수신 전 평균 이동 ${metre(p.receivingDistance / p.receivingSamples)} · ${p.receivingSamples}회${p.pressureSamples ? ' · 제자리 대비 1.5m 이상 여유 ' + p.gainedSpace + '/' + p.pressureSamples + '회' : ''}</small>` : ''}</button>`
            )
            .join('')}`
        : ''
    )
  }
  function filter() {
    const filter = $('lensFilter').value
    subset = summary.now.rows
      .filter(
        (q) =>
          filter === 'all' ||
          (filter === 'entry' && q.enteredThird) ||
          (filter === 'line' && q.breaks?.length) ||
          (filter === 'third' && q.thirdMan) ||
          (filter === 'held' && !q.supported)
      )
      .reverse()
    $('lensExport').disabled = !subset.length
    $('lensMore').hidden = limit >= subset.length
    set(
      'lensRowStatus',
      at(summary.now.start) + ' – ' + at(summary.now.end) + ' · ' + subset.length + '건 · 판독 시각순'
    )
    html(
      'lensRows',
      subset
        .slice(0, limit)
        .map(
          (
            p,
            i
          ) => `<button data-leg="${i}" aria-pressed="${p.id === selected?.id}" data-status="${p.supported ? 'ok' : 'held'}">
      <time>${at(p.known)}</time><span><b>${esc(title(p))}</b><small>${esc(rowText(p))}${p.note ? ' · ' + esc(p.note) : ''}</small></span>
      <strong>${p.supported ? esc(signed(p.progress)) : '보류'}</strong></button>`
        )
        .join('') || '<p class="lensEmpty">이 구간에서 조건에 맞는 패스가 관측되지 않았습니다.</p>'
    )
  }
  function alternatives() {
    const possible = !!selected?.supported && selected.id === lens.latest?.id && lens.latest.supported
    const canReceive = !!(selected?.supported && (selected.reception || selected.receipt))
    $('lensAtPass').disabled = !possible
    $('lensArrival').disabled = !canReceive
    if (atPass === 'arrival' ? !canReceive : !possible) atPass = false
    const arrived = atPass === 'arrival'
    reference = arrived ? selected : atPass ? lens.latest : null
    options = arrived ? [] : reference ? reference.options : lens.options
    choice =
      options.find((p) => p.to === target?.to && p.from === target.from) ??
      options.find((p) => p.to !== reference?.to) ??
      options[0] ??
      null
    const own = reference || ctx.shape.attack
    set(
      'lensChoiceTitle',
      arrived ? '수신 공간' : own ? '패스 선택지' : ctx.shape.defense ? '상대 패스 길' : '패스 선택지'
    )
    $('lensLive').setAttribute('aria-pressed', String(!atPass))
    $('lensAtPass').setAttribute('aria-pressed', String(atPass === true))
    $('lensArrival').setAttribute('aria-pressed', String(arrived))
    html('lensField', picture(ctx, lens, reference, choice, arrived))
    if (arrived) {
      showReception(reference)
      return
    }
    set(
      'lensMapKey',
      reference
        ? at(reference.start) +
            ' 출발 · 연두는 실제 수신 위치까지' +
            (choice ? ', 점선은 출발 때 동료 위치까지' : '') +
            (reference.receipt?.atStart === false ? ' · 출발 때 수신자 위치 미확인' : '')
        : at(ctx.t) + (choice ? ' · 점선은 선택한 패스 길' : ' · 현재 관측한 위치')
    )
    const shown = options.map(
      (
        q
      ) => `<button data-option="${q.to}" data-actual="${Number(reference?.to === q.to)}" data-kind="${q.status}" aria-pressed="${choice === q}">
      <b>${esc(q.receiver)}${reference?.to === q.to ? ' · 받음' : ''}</b><span>${labels[q.status]}</span>
      <small>${q.progress == null ? metre(q.length) : signed(q.progress)}</small></button>`
    )
    html(
      'lensOptions',
      shown.join('') ||
        '<p class="lensEmpty">' +
          esc(lens.reason || '소유자와 같은 팀 선수가 연속해서 보이면 길을 비교합니다.') +
          '</p>'
    )
    set(
      'lensOptionText',
      choice
        ? (reference ? '출발 시점 기준 · ' : '') +
            laneNote(choice) +
            (reference?.to === choice.to
              ? ' 실제 수신 지점까지 전진 ' + signed(reference.progress) + '입니다.'
              : '')
        : reference
          ? '출발 때 연속 관측한 동료가 부족해 다른 선택지는 보류합니다.'
          : lens.reason || '공중볼과 화면 밖 선수는 비교에서 제외합니다.'
    )
    $('lensPlan').hidden = !choice || !own
    $('lensPlan').disabled = !choice || !own
    $('optionLegend').hidden = !choice || !!reference
    $('passLegend').hidden = true
  }

  function showReception(q) {
    const m = q.reception,
      p = m?.pressure,
      near = p?.arrival ?? q.receipt?.nearest
    const row = (key, value) => `<div class="receptionValue"><span>${esc(key)}</span><b>${esc(value)}</b></div>`
    const endGap = near
      ? row('수신 때 · ' + near.label, metre(near.metres))
      : '<small>수신 때 6m 안의 상대와 간격을 확인하지 못했습니다.</small>'
    html(
      'lensOptions',
      (m
        ? row(q.target + ' 이동', metre(m.displacement)) + row('골라인 방향', signed(m.progress))
        : row(q.target + ' 관측', q.receipt.seen + '/' + q.samples + '장') + row('수신 전 이동', '보류')) +
        (p ? row('출발 때 · ' + p.initial.label, metre(p.initial.metres)) : '') +
        endGap
    )
    set(
      'lensMapKey',
      at(q.end) +
        ' 수신 · ' +
        q.target +
        (m?.displacement > 0.45 ? ' · 흰 선은 수신자 이동' : '') +
        (near ? ' · 주황 점선은 관측된 상대까지의 간격' : '')
    )
    set(
      'lensOptionText',
      p
        ? '수신 순간의 수비 위치를 그대로 두면, 제자리에 머문 경우의 간격은 ' +
            metre(p.fixed.metres) +
            '입니다. 실제로 받은 곳과의 차이는 ' +
            signed(p.gain) +
            '입니다. 수비의 반응은 예측하지 않습니다.'
        : !m
          ? '수신 순간의 위치만 확인했습니다. 수신자를 연속해서 추적할 수 없어 이동 거리와 위치 변화에 따른 간격 비교를 보류합니다.'
          : '출발과 수신 시 양쪽 모두 상대가 5명 이상 보여야 합니다. 가장 가까운 상대가 도중에 가려지면 비교를 보류합니다.'
    )
    $('lensPlan').hidden = $('lensPlan').disabled = true
    $('optionLegend').hidden = $('passLegend').hidden = true
  }

  function breakdown() {
    const q = selected
    const d = lens.defense
    $('lensReplay').disabled = !q
    $('lensJudgement').hidden = !q
    if (q) {
      set('lensStamp', code(q) + ' · ' + at(q.start) + ' – ' + at(q.end) + ' · ' + at(q.known) + ' 판독')
      set('lensHeadline', title(q))
      html(
        'lensStats',
        metric('연결 거리', metre(q.length), q.flight.toFixed(2) + '초') +
          metric(
            '골라인 방향',
            !q.supported ? '보류' : signed(q.progress),
            q.enteredThird ? '공격 지역 진입' : '위치 차이'
          ) +
          metric(
            '지나친 상대',
            q.bypassed ? q.bypassed.length + '명' : '보류',
            q.opponents == null ? '' : q.opponents + '명 추적'
          ) +
          metric(
            '수비열 통과',
            q.breaks ? q.breaks.length + '개' : '보류',
            '공 ' + q.observed + '/' + q.samples + '장'
          )
      )
      set('lensFinding', takeaway(q))
      if (noteId !== q.id) {
        noteId = q.id
        $('lensNote').value = draftNotes.get(noteId) ?? q.note
      }
      $('lensHold').setAttribute('aria-pressed', String(q.review === 'hold'))
      $('lensKeep').setAttribute('aria-pressed', String(q.review === 'keep'))
      $('lensUndo').disabled = q.review === 'auto'
    } else if (d) {
      noteId = null
      set('lensStamp', '상대 소유 · ' + at(ctx.t))
      set('lensHeadline', d.crowded ? '협력 압박 관측' : '수비 간격')
      html(
        'lensStats',
        metric('가까운 수비수', d.marker?.label ?? '보류', metre(d.marker?.d)) +
          metric(
            '상대와 간격 감소',
            d.approach ? signed(d.approach.gap) : '보류',
            d.approach?.active ? '직접 접근' : '접근 미확인'
          ) +
          metric('연속 관측', d.defenders + '명', '필드 선수') +
          metric(
            '가장 큰 열 간격',
            metre(d.largest?.gap),
            d.lines.length ? d.lines.length + '개 열' : '방향과 8명 필요'
          )
      )
      set(
        'lensFinding',
        d.approach?.active
          ? d.marker.label + ' 선수가 공을 가진 상대 쪽으로 움직여 간격을 좁혔습니다.'
          : '상대의 이동만으로도 간격이 줄어듭니다. 수비수가 직접 움직인 거리를 함께 확인하세요.'
      )
    } else {
      noteId = null
      set('lensStamp', '전개 관측 · ' + at(ctx.t))
      set('lensHeadline', lens.reason ? '판단 보류' : ctx.shape.attack ? '패스 전 선택지' : '공 소유 관측 중')
      html(
        'lensStats',
        metric('우리 팀', lens.quality.own + '명', '필드 선수') +
          metric('상대', lens.quality.rivals + '명', '필드 선수') +
          metric('공 위치', lens.quality.observed + '/' + lens.quality.samples + '장') +
          metric('소유 근거', lens.quality.owners + '장')
      )
      set(
        'lensFinding',
        lens.reason || '전달과 수신이 관측되면 이 자리에서 전진 거리와 통과한 수비열을 확인할 수 있습니다.'
      )
    }
  }
  $('lensNote').onfocus = () => {
    if (selected && state.playing) jump(ctx.t)
  }
  $('lensNote').oninput = () => {
    if (noteId) draftNotes.set(noteId, $('lensNote').value)
  }
  for (const [button, status] of [
    ['lensKeep', 'keep'],
    ['lensHold', 'hold'],
    ['lensUndo', 'auto']
  ]) {
    $(button).onclick = () => {
      if (!selected) return
      const note = $('lensNote').value.trim()
      try {
        markDecision(state.edits, ctx.r.settings, selected, status, note)
        draftNotes.delete(selected.id)
        noteId = null
        commit(
          status === 'auto'
            ? '자동 판정을 복원했습니다.'
            : status === 'keep'
              ? '직접 확인한 전개로 저장했습니다.'
              : '이 패스를 전술 집계에서 보류했습니다.'
        )
      } catch (e) {
        toast(e.message)
      }
    }
  }
  $('lensSpan').onchange = () => {
    limit = 12
    period()
    filter()
  }
  $('lensFilter').onchange = () => {
    limit = 12
    filter()
  }
  $('lensMore').onclick = () => {
    limit += 24
    filter()
  }
  $('lensExport').onclick = () => {
    if (subset.length)
      download(ledgerCSV(subset.slice().reverse()), 'text/csv;charset=utf-8', 'csv', '전개분석-' + ctx.team)
  }
  $('lensOptions').onclick = (e) => {
    const button = e.target.closest('button[data-option]')
    if (!button) return
    const p = options.find((q) => q.to === Number(button.dataset.option))
    if (p) {
      target = { from: p.from, to: p.to }
      repaint()
      $('lensOptions').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
    }
  }
  $('lensAtPass').onclick = () => {
    atPass = true
    target = null
    repaint()
  }
  $('lensArrival').onclick = () => {
    atPass = 'arrival'
    target = null
    repaint()
  }
  $('lensLive').onclick = () => {
    atPass = false
    target = null
    repaint()
  }
  $('lensRows').onclick = (e) => {
    const b = e.target.closest('button[data-leg]')
    if (!b) return
    const q = subset[Number(b.dataset.leg)]
    if (!q) return
    target = null
    atPass = true
    jump(q.known)
    $('lensHeadline').scrollIntoView?.({ block: 'nearest' })
  }
  $('lensLeaders').onclick = (e) => {
    const b = e.target.closest('[data-in-scene]')
    if (b) player(+b.dataset.track, +b.dataset.inScene)
  }
  $('lensPlan').onclick = () => {
    if (!choice || (!reference && !ctx.shape.attack)) return
    const { from, to } = choice
    plan(
      reference?.start ?? ctx.t,
      { from, to, scene: ctx.last.frame.scene },
      (
        choice.sender +
        ' → ' +
        choice.receiver +
        ' · ' +
        labels[choice.status] +
        ' · ' +
        metre(choice.length) +
        ' 경로 검토'
      ).slice(0, 240)
    )
  }
  $('lensReplay').onclick = () => {
    if (!selected) return
    replay(
      {
        id: selected.id,
        start: Math.max(ctx.samples[0]?.t ?? 0, selected.start - 1.2),
        end: Math.min(ctx.t, selected.known + 0.6),
        title: title(selected)
      },
      ctx.t
    )
  }
  $('lensDirection').onchange = () => {
    if (ctx.last) changeDirection(ctx.team, ctx.last.frame, Number($('lensDirection').value))
  }
  $('lensSaveDirection').onclick = () => {
    if (!ctx.last) return
    const direction = Number($('lensDirection').value)
    try {
      setDirection(state.edits, ctx.r.settings, ctx.last.frame, ctx.team, direction)
      clearDirections(ctx.last.frame, [ctx.team])
      commit(
        direction
          ? '이 팀의 같은 장면과 전후반 구간에 공격 방향을 저장했습니다.'
          : '이 장면의 공격 방향을 자동으로 복원했습니다.'
      )
    } catch (e) {
      toast(e.message)
    }
  }
  function updatePeriod(direction) {
    if (!ctx?.last?.frame.period) return
    try {
      const frame = ctx.last.frame
      setPeriodDirection(state.edits, ctx.r.settings, frame, ctx.team, direction)
      clearDirections(frame)
      commit(
        direction
          ? '같은 전후반의 이 시점부터 양 팀 방향을 저장했습니다.'
          : '이 시점부터 양 팀 방향을 자동으로 돌렸습니다.'
      )
    } catch (e) {
      toast(e.message)
    }
  }
  $('lensApplyPeriod').onclick = () => updatePeriod(Number($('lensDirection').value))
  $('lensEndPeriod').onclick = () => updatePeriod(0)
  $('lensSetups').onclick = (e) => {
    const b = e.target.closest('[data-setup]')
    if (b) jump(Number(b.dataset.setup))
  }
  function orientationPanel() {
    if (!ctx || !$('lensPeriod').open) return
    if (guideRecord !== ctx.r || guideEdits !== state.edits) {
      guideRecord = ctx.r
      guideEdits = state.edits
      guide = restartGuide(ctx.r, state.edits)
    }
    const cues = guide(ctx.t)
    const symbol = (d) => (d > 0 ? '→' : '←')
    const current = ctx.last?.frame
    const persisted = periodDirection(state.edits, ctx.team, current)
    const selected = Number($('lensDirection').value)
    $('lensApplyPeriod').disabled = !current?.period || !selected || selected === persisted
    $('lensEndPeriod').disabled = !persisted
    set(
      'periodStatus',
      current?.period
        ? current.period +
            ' · ' +
            teamName(ctx.r, ctx.team) +
            ' · ' +
            (persisted ? '양 팀 설정 ' + symbol(persisted) : '양 팀 미지정')
        : '전후반이 확인된 시점에서 설정할 수 있습니다.'
    )
    html(
      'lensSetups',
      cues.length
        ? cues
            .map((c) => {
              const d = c.direction * (ctx.team === 'H' ? 1 : -1)
              return (
                '<button data-setup="' +
                c.known +
                '">' +
                esc(c.period) +
                ' ' +
                time(c.known, true) +
                ' · ' +
                c.home +
                ' 대 ' +
                c.away +
                ' · ' +
                (c.ball ? '공과 배치' : '선수 배치') +
                ' ' +
                symbol(d) +
                '</button>'
              )
            })
            .join('')
        : '<small>이 시각까지 두 팀의 중앙 배치가 충분히 보인 장면이 없습니다.</small>'
    )
  }
  $('lensPeriod').ontoggle = orientationPanel
  function paint(current, cards, session) {
    ctx = current
    state = session
    if (club !== ctx.team) {
      invalidate()
      club = ctx.team
      target = null
      noteId = null
      atPass = false
    }
    const manual = directionFor(club, ctx.last?.frame)
    lens = gameLens(ctx, cards, manual)
    const q = lens.quality
    set(
      'lensQuality',
      teamName(ctx.r, club) +
        ' · ' +
        q.mode +
        ' · ' +
        q.seconds.toFixed(1) +
        '초 · 필드 ' +
        q.own +
        ' 대 ' +
        q.rivals +
        (q.unknown ? ' · 팀 미확인 ' + q.unknown : '') +
        ' · 공 위치 ' +
        q.observed +
        '/' +
        q.samples +
        '장'
    )
    const saved = savedDirection(state.edits, club, ctx.last?.frame)
    const group = periodDirection(state.edits, club, ctx.last?.frame)
    const override =
      ctx.last &&
      state.edits.directions?.some(
        (d) => d.side === club && d.scene === ctx.last.frame.scene && d.period === (ctx.last.frame.period || '')
      )
    $('lensDirection').disabled = !ctx.last
    $('lensDirection').value = String(manual)
    $('lensSaveDirection').disabled = !ctx.last || manual === saved || (!manual && !override)
    set(
      'lensSaveDirection',
      manual === saved && saved ? '저장됨' : !manual && override ? '장면 지정 해제' : '장면에 저장'
    )
    set(
      'lensDirectionHint',
      manual
        ? manual === saved
          ? group === saved && !override
            ? '양 팀 방향 적용 중'
            : '이 장면에 저장됨'
          : '직접 지정 · 임시'
        : lens.direction
          ? '골키퍼 위치 추정 ' + (lens.direction === 1 ? '→' : '←')
          : '방향 확인 필요'
    )
    orientationPanel()
    view ??= ctx.r.exercise === 'wings' ? 'runs' : ctx.r.exercise === 'transition' ? 'loss' : 'passes'
    const losses = view === 'loss'
    $('transitionPanel').hidden = !losses
    $('runsPanel').hidden = view !== 'runs'
    $('lensPassPanel').hidden = view !== 'passes'
    $('lensPasses').setAttribute('aria-pressed', String(view === 'passes'))
    $('lensLosses').setAttribute('aria-pressed', String(losses))
    $('lensRuns').setAttribute('aria-pressed', String(view === 'runs'))
    if (losses) {
      $('optionLegend').hidden = $('passLegend').hidden = true
      transition.paint(ctx, state, cards)
      return
    }
    period()
    if (view === 'runs') {
      $('optionLegend').hidden = $('passLegend').hidden = true
      runs.paint(ctx, state, rows)
      return
    }
    selected =
      ctx.last && !lens.reason
        ? (rows.findLast(
            (p) =>
              p.scene === ctx.last.frame.scene &&
              p.start >= ctx.samples[0].t &&
              p.known <= ctx.t &&
              ctx.t - p.known <= 6
          ) ?? null)
        : null
    if (selected && ctx.shape.defense && ctx.t - selected.known > 0.5) selected = null
    breakdown()
    alternatives()
    filter()
  }
  return {
    paint,
    reset,
    invalidate,
    savedDirection,
    get overlay() {
      return lens && view === 'passes'
        ? { lines: lens.defense?.lines ?? [], option: reference ? null : choice }
        : null
    },
    notes() {
      if (view === 'loss') return transition.notes()
      if (view === 'runs') return runs.notes()
      return [
        '',
        $('lensQuality').textContent,
        $('lensHeadline').textContent,
        $('lensFinding').textContent,
        choice ? '비교한 경로 · ' + laneNote(choice) : '비교 경로 없음',
        ...subset.map(
          (p) =>
            at(p.known) +
            ' · ' +
            title(p) +
            ' · ' +
            rowText(p) +
            ' · ' +
            takeaway(p) +
            (p.note ? ' · ' + p.note : '')
        )
      ]
    }
  }
}
