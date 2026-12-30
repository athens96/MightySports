import { esc, kitColors, time } from './match.mjs'
import {
  controlWindows,
  reviewWindow,
  controlCaption,
  controlReasons,
  controlCSV,
  interruptedControl
} from './control-review.mjs'
import { transitionLedger, transitionStats, transitionCSV, changeGoal, goalAt, outcome } from './transitions.mjs'

const $ = (id) => document.getElementById(id)
const set = (id, v) => {
  if ($(id).textContent !== v) $(id).textContent = v
}
const html = (id, v) => {
  if ($(id)._rendered === v) return
  $(id).innerHTML = v
  $(id)._rendered = v
}
const clock = (t) => time(t, true)
const m = (x) => (x == null ? '미확인' : x.toFixed(1) + 'm')
const sec = (x) => (x == null ? '미확인' : x.toFixed(1) + '초')
const count = (x) => (x == null ? '보류' : x + '명')
const ratio = (a, b) => (b ? a + ' / ' + b : '대기')
const badge = (label, value, note) =>
  `<div><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`
const path = (points, color, stroke = 0.85, dashed = false) =>
  `<polyline points="${points.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" ${dashed ? 'stroke-dasharray="1.6 1"' : ''}/>`
const circle = (p, r, c, edge) =>
  `<circle cx="${p[0]}" cy="${p[1]}" r="${r}" fill="${c}" stroke="${edge}" stroke-width=".46"/>`
const caption = (p, text, offset = 0) =>
  `<text x="${Math.min(99, Math.max(6, p[0]))}" y="${Math.max(2, Math.min(66, p[1] + offset))}" font-size="3.1" font-weight="750" stroke="#062f29" stroke-width="1.6" fill="white" text-anchor="middle" paint-order="stroke">${esc(text)}</text>`

const template = `<div class="lensGrid">
 <article class="panel lensStage">
   <div class="bar"><div><small id="transitionStamp"></small><h3 id="transitionResult"></h3></div>
     <div class="lensControls"><button id="transitionReturn" hidden>검토 시점 복귀</button><button id="transitionReplay">장면 재생</button></div></div>
   <div class="lensMetrics" id="transitionStats"></div>
   <div id="transitionStages" aria-label="전환 과정"></div>
   <p id="transitionAdvice"></p>
 </article>
 <article class="panel">
   <div class="bar"><h3>상실 위치와 수비 대응</h3>
   <div class="lensControls"><button id="transitionPrior" aria-pressed="false">상실 직전</button><button id="transitionLines" aria-pressed="true">수비 이동</button><button id="transitionLanes" aria-pressed="false">상대 전진 경로</button></div></div>
   <div id="transitionField"></div>
   <small id="transitionKey"></small><p id="transitionOutlet"></p>
   <div id="priorBox" hidden>
    <div class="lensControls" id="priorRoutes" aria-label="공을 잃기 전 패스 선택지"></div>
    <div class="lensChoice"><p id="priorDetail"></p><button id="priorPlan" class="primary">대안 패스 설계</button></div>
   </div>
   <div class="lensChoice" id="transitionTrial" hidden><p id="transitionPropose"></p><button id="transitionPlan">작전 초안으로</button></div>
 </article>
</div>
<article class="panel transitionControl">
 <div><h3>수비 전환 목표</h3><small id="transitionGoalHint"></small></div>
 <div class="lensControls">
 <label>첫 접근 <select id="targetPress">${[0.5, 1, 1.5, 2, 2.5, 3].map((n) => `<option value="${n}">${n}초 안</option>`).join('')}</select></label>
 <label>회수 <select id="targetWin">${[3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}">${n}초 안</option>`).join('')}</select></label>
 <label>상대 전진 <select id="targetDepth">${[5, 8, 10, 12, 15, 20, 25].map((n) => `<option value="${n}">${n}m 미만</option>`).join('')}</select></label>
 <button id="transitionSave" class="primary">지금부터 적용</button><button id="transitionUndo">이 시점 설정 취소</button></div>
</article>
<div class="lensGrid">
 <article class="panel lensStage">
   <div class="bar"><h3>구간별 이행</h3>
     <select aria-label="전환 집계 구간" id="transitionSpan"><option value="30">최근 30초</option><option value="120">최근 2분</option><option value="300">최근 5분</option><option value="900">최근 15분</option><option value="all" selected>처음부터</option></select>
   </div>
   <div id="transitionSample"></div>
   <div class="lensMetrics" id="transitionMetrics"></div>
   <div id="transitionZones"></div>
   <div id="transitionLeaders"></div>
 </article>
 <article class="panel">
   <div class="bar"><h3>전환 장면</h3>
     <div class="lensControls">
     <select aria-label="전환 결과" id="transitionFilter">
       <option value="all">전체</option><option value="regained">공 회수</option><option value="retained">상대 소유</option>
       <option value="support">협력 접근</option><option value="breach">전진 허용</option><option value="held">판단 보류</option>
       <option value="prior">상실 직전 경로 관측</option><option value="space">직전 여유 경로 있음</option>
     </select><button id="transitionExport">전환 CSV</button></div></div>
   <small id="transitionCaption"></small><div id="transitionRows"></div>
   <div class="lensControls"><button id="transitionMore">이전 장면 더 보기</button><button id="transitionLatest">최신 장면 따라가기</button></div>
 </article>
</div>
<details class="panel lensKey" id="windowPanel"><summary id="windowCount">소유 전환 추가 검토</summary>
<p>앞뒤로 다른 팀이 공을 소유했지만 전환 순간은 불확실합니다. 영상을 확인한 후 직접 포함하면 상대 소유가 처음 보인 시각을 기준으로 수비 반응만 분석합니다. 원본 이벤트와 패스 기록은 유지됩니다. 회수를 검토하려면 반대 팀을 선택하세요.</p>
<div class="lensControls">
<label>주요 사유 <select id="windowReason"><option value="all">전체</option>
<option value="interrupted">공 미관측·급변</option>
${Object.entries(controlReasons)
  .map(([key, v]) => `<option value="${key}">${v}</option>`)
  .join('')}</select></label>
<label><input type="checkbox" id="windowPending"> 검토 대기만</label>
<button id="windowCSV">검토 구간 CSV</button></div>
<div id="windowList"></div>
</details>
<details class="panel lensKey"><summary>수비 전환의 판독 기준</summary>
 <p>상실 직전은 마지막 우리 소유 시점과 그 전 0.4초 동안 공을 두 번 이상 확인한 경우입니다. 직전 동료 위치와 경로상 1.6m, 수신 지점 2.5m 이내의 상대와 접근 움직임을 봅니다. 여유 경로는 그 순간 화면에 잡힌 범위의 비교입니다. 실제 패스 의도나 성공 여부를 단정하지 않습니다.</p>
 <p>주황색은 마지막 우리 소유부터 상대의 첫 소유까지 직접 관측한 공 위치입니다. 공이 가려지거나 크게 꺾이면 생략합니다. 상실 이후 움직임과 직전 선택지는 따로 계산합니다.</p>
 <p>공을 잃은 팀을 선택합니다. 상대 소유가 확인된 순간부터 시간을 재며, 당시 적용된 목표를 장면별로 비교합니다. 첫 접근은 거리 3.5m 이내, 지원은 두 선수가 같은 소유자 주변 6m 이내에 모인 경우입니다. 두 선수 모두 각각 1m 이상 직접 좁혀야 하며 첫 3.5초까지만 확인합니다.</p>
 <p>전진은 소유 전환 지점에서 상대가 우리 골라인 쪽으로 공을 소유하고 도달한 최대 거리입니다. 수비 8명 이상이 보일 때만 공보다 1.5m 이상 우리 골라인 쪽에 있는 필드 선수를 셉니다. 중앙은 경기장 폭의 가운데 3분의 1입니다.</p>
 <p>명확한 회수 후보가 있거나 목표 시간 끝에 상대의 소유가 다시 확인되면 집계합니다. 광고, 장면 전환, 수동 제외, 소유 근거 부족과 진행 중인 장면은 이행 건수에서 뺍니다. 회수가 빨랐거나 시야가 부족해 접근 여부를 판단하기 어려운 경우 해당 항목을 따로 보류합니다.</p>
 <p>초기 0.65초 안에 관측한 길 중 25m 안에서 5m 이상 전진 가능한 빈 경로를 표시합니다. 제안은 위치에 근거한 검토 질문이며 의도나 성공 여부를 단정하지 않습니다. 시간과 거리는 이 앱의 기준입니다. <a href="https://www.fifatrainingcentre.com/en/practice/elite-sessions/transition-to-defending/counter-pressing.php" target="_blank" rel="noreferrer">FIFA 재압박 훈련</a></p>
</details>`

function diagram(row, colors, lanes, before = null, selected = null) {
  const positions = before ? before.positions : lanes && row.lane ? row.receivers : row.cover.positions
  const marks = [],
    labels = []
  const occupied = positions.map((p) => ({ x: p.xy[0], y: p.xy[1], w: 2 }))
  function tag(p, text, prefer) {
    const w = 1.15 * text.length + 0.75
    const options = [
      [0, prefer],
      [0, -prefer],
      [w + 2.4, 0],
      [-w - 2.4, 0],
      [0, 7],
      [0, -7],
      [w + 2, 4],
      [-w - 2, -4]
    ]
    let best,
      cost = Infinity
    for (const [dx, dy] of options) {
      const x = Math.min(104 - w, Math.max(1 + w, p[0] + dx)),
        y = Math.min(67, Math.max(3, p[1] + dy))
      const hits = occupied.filter((b) => Math.abs(b.x - x) < b.w + w + 0.6 && Math.abs(b.y - y + 1) < 4).length
      if (hits < cost) {
        best = { x, y, w }
        cost = hits
      }
      if (!cost) break
    }
    occupied.push({ ...best, y: best.y - 1 })
    labels.push(caption([best.x, best.y], text))
  }
  const loss = before ? before.origin : lanes && row.lane ? row.lane.a : row.point
  const sign = before ? before.direction : row.direction
  if (sign) {
    const x = loss[0] - 1.5 * sign
    const left = Math.max(0, sign === 1 ? 0 : x),
      right = Math.min(105, sign === 1 ? x : 105)
    if (right > left) {
      marks.push(`<rect x="${left}" y="22.7" width="${right - left}" height="22.6" fill="#ccffe318"/>`)
      marks.push(
        path(
          [
            [x, 0],
            [x, 68]
          ],
          '#bcedcb77',
          0.34,
          true
        )
      )
    }
    const own = sign > 0 ? 2 : 103
    marks.push(
      path(
        [
          [own, 23],
          [own, 45]
        ],
        '#97f9da',
        0.82
      )
    )
  }
  if (before) {
    if (before.passage) {
      const points = before.passage.path.map((p) => p.xy)
      marks.push(path(points, '#ffb474', 0.8), circle(points.at(-1), 2.5, 'none', '#ffb474'))
    }
    if (selected) {
      marks.push(
        path([selected.a, selected.b], '#95f3ff', 0.95, true),
        circle(selected.b, 2.65, 'none', '#b0f5ff')
      )
      if (selected.blocker?.metres < 5) {
        marks.push(path([selected.blocker.xy, selected.blocker.point], '#ffe992', 0.55, true))
      }
    }
  } else if (lanes) {
    if (row.lane)
      marks.push(path([row.lane.a, row.lane.b], '#ffe087', 1, true), circle(row.lane.b, 2.65, 'none', '#ffe087'))
    for (const p of row.passes) marks.push(path([p.a, p.b], '#ebffb4', 0.78), circle(p.b, 1, '#ebffb4', '#055040'))
    if (row.peak?.metres > 1) {
      marks.push(circle(row.peak.xy, 2.55, '#ffb67860', '#ffbb85'))
      tag(row.peak.xy, m(row.peak.metres), -4)
    }
    if (row.proposal) {
      const p = row.proposal
      marks.push(path([p.xy, p.target], '#88f5ff', 0.76, true), circle(p.target, 1.52, '#88f5ff40', '#88f5ff'))
      tag(p.xy, 'T' + p.id, 5)
    }
  } else {
    marks.push(circle(loss, 6, '#ffea9a21', '#f9d393'), path([row.a, loss], '#ffe087', 0.55, true))
    for (const [p, color, off] of [
      [row.first, '#98fafd', -4],
      [row.support, '#e3fc8b', 5]
    ]) {
      if (!p) continue
      marks.push(path(p.path, color, 1), circle(p.xy, 1.36, color, '#094c45'))
      tag(p.path[0], 'T' + p.id, off)
    }
    if (row.regain) {
      marks.push(circle(row.regain.xy, 2.4, '#cef77a42', '#e3fc8b'))
      tag(row.regain.xy, '회수 T' + row.regain.id, 5.5)
    }
  }
  for (const p of positions) {
    const picked = before
      ? p.id === row.lostBy || p.id === selected?.to || p.id === before.nearest?.id
      : p.id === row.carrier || (lanes ? p.id === row.lane?.to : p.id === row.lostBy)
    marks.push(
      circle(
        p.xy,
        picked ? 1.78 : 1.22,
        colors[p.side === 'H' ? 0 : 1],
        p.side === row.team ? '#cdfff3' : '#ffe6c3'
      )
    )
    if (picked) tag(p.xy, 'T' + p.id, p.id === row.carrier ? -3.8 : 4.2)
  }
  marks.push(circle(loss, 2.35, 'none', '#fff4ab'))
  return `<svg viewBox="-3 -3 111 74" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="수비 전환 위치와 ${before ? '상실 직전 선택지' : lanes ? '전진 경로' : '수비 접근'}">
 <rect x="-3" y="-3" width="111" height="74" fill="#0a433c"/>
 <g stroke="#add6c995" stroke-width=".33" fill="none">
  <path d="M0 0h105v68H0zM52.5 0v68M0 13.84h16.5v40.32H0M105 13.84H88.5v40.32H105M0 24.84H5.5v18.32H0M105 24.84H99.5v18.32H105"/><circle cx="52.5" cy="34" r="9.15"/>
  <path d="M35 0v68M70 0v68" stroke-dasharray="1 1.5" stroke-opacity=".7"/></g>
 ${marks.join('')}${labels.join('')}</svg>`
}

function stages(row) {
  const data = [{ at: row.loss, known: row.known, label: '상대 소유', detail: row.label + ' → ' + row.opponent }]
  if (row.first)
    data.push({
      ...row.first,
      label: '첫 접근',
      detail: row.first.label + ' · 직접 ' + m(row.first.closer) + ' 좁힘'
    })
  if (row.support)
    data.push({ ...row.support, label: '지원', detail: row.support.label + ' · 상대까지 ' + m(row.support.gap) })
  for (const p of row.passes) data.push({ ...p, label: '상대 연결', detail: 'T' + p.from + ' → ' + p.label })
  if (row.breach)
    data.push({ ...row.breach, label: '전진 허용', detail: row.breach.label + ' · ' + m(row.breach.metres) })
  if (row.regain)
    data.push({ ...row.regain, label: '회수', detail: row.regain.label + ' · ' + sec(row.regain.seconds) })
  else if (row.status !== 'pending')
    data.push({ at: row.last, label: outcome[row.status], detail: row.reason || '목표 시간 종료 시점' })
  return data
    .sort((a, b) => a.at - b.at)
    .map(
      (p) => `<button data-moment="${p.known ?? p.at}" title="${clock(p.known ?? p.at)} 판독 시각으로 이동">
 <time>+${sec(p.at - row.loss)}</time><b>${esc(p.label)}</b><span>${esc(p.detail)}</span></button>`
    )
    .join('')
}

export function transitionAdvice(q) {
  if (q.reason)
    return q.reason + ' · 마지막 연속 관측은 ' + clock(q.last) + '입니다. 원본의 공 위치와 추적 번호를 검토하세요.'
  const parts = []
  if (q.first) {
    parts.push(
      q.first.label +
        '의 첫 접근은 ' +
        sec(q.first.seconds) +
        '로 목표 ' +
        sec(q.goal.press) +
        (q.marks.arrival ? ' 안입니다.' : '를 넘겼습니다.')
    )
    if (q.support)
      parts.push(q.support.label + '도 ' + sec(q.support.seconds) + '에 같은 소유자에게 접근했습니다.')
    else if (q.marks.support === false)
      parts.push('두 번째 접근은 관측되지 않았습니다. 가까운 동료가 다음 패스 길을 맡을 수 있었는지 확인하세요.')
  } else if (q.marks.arrival === false)
    parts.push(
      '직접 거리를 좁힌 선수를 확인하지 못했습니다. 가장 가까운 선수가 상대의 전진 각도를 줄일 수 있었는지 보세요.'
    )
  if (q.breach)
    parts.push('상대가 ' + sec(q.breach.at - q.loss) + '에 전진 기준 ' + m(q.goal.metres) + '에 도달했습니다.')
  if (q.regain) parts.push(q.regain.label + '의 회수까지 ' + sec(q.regain.seconds) + '가 걸렸습니다.')
  if (!q.direction) parts.push('공격 방향을 지정하면 전진 허용 거리와 중앙 커버를 계산합니다.')
  if (q.status === 'pending') parts.push('회수 목표 ' + sec(q.goal.win) + ' 안에서 관측 중입니다.')
  return parts.join(' ') || '시점별 선수 위치와 수비 움직임을 비교하세요.'
}

const laneState = {
  space: '여유',
  blocked: '중간 수비',
  closing: '수비 접근',
  tight: '수신 압박',
  unknown: '시야 부족'
}
function choiceAdvice(o) {
  if (!o) return '동료 위치와 경로를 안정적으로 추적하지 못했습니다.'
  const parts = [o.sender + ' → ' + o.receiver + ' · ' + m(o.length)]
  if (o.progress != null) parts.push((o.progress >= 0 ? '전진 ' : '후방 ') + m(Math.abs(o.progress)))
  if (o.marker) parts.push('받는 위치에서 ' + o.marker.label + '까지 ' + m(o.marker.metres))
  if (o.blocker) parts.push('길에서 ' + o.blocker.label + '까지 ' + m(o.blocker.metres))
  if (o.closer) parts.push(o.closer.label + '이 길 쪽으로 ' + m(o.closer.gain) + ' 이동')
  if (o.status === 'unknown') parts.push('상대 시야 부족으로 여유 판단 보류')
  return parts.join(' · ')
}
export function createTransitions({
  directionFor,
  jump,
  replay,
  commit,
  toast,
  player,
  download,
  screenLane,
  plan
}) {
  $('transitionPanel').innerHTML = template
  let ctx,
    session,
    index,
    current,
    source,
    formKey,
    team,
    back = null,
    pick = null,
    mode = 'lines',
    limit = 10
  let target = null
  let filtered = [],
    rows = [],
    windows = [],
    reviewRows = [],
    read = null
  function invalidate() {
    index = read = null
  }
  function reset() {
    ctx = session = index = current = source = formKey = team = pick = back = null
    rows = filtered = windows = reviewRows = []
    read = null
    $('windowPanel').open = false
    $('windowReason').value = 'all'
    $('windowPending').checked = false
    limit = 10
    mode = 'lines'
    target = null
    $('transitionSpan').value = 'all'
    $('transitionFilter').value = 'all'
  }
  function detail() {
    const q = current
    const lanes = mode === 'lanes',
      prior = mode === 'before'
    $('priorBox').hidden = !prior || !q?.prior
    $('transitionPrior').disabled = !q
    $('transitionPrior').setAttribute('aria-pressed', String(prior))
    $('transitionTrial').hidden = $('transitionPlan').hidden = !q?.proposal || !lanes
    if (q?.proposal && lanes)
      set(
        'transitionPropose',
        '대안 · ' +
          q.proposal.label +
          '이 하늘색 점선으로 ' +
          m(q.proposal.distance) +
          ' 이동해 패스 길을 좁히는 위치입니다. 실제 이동 시간과 뒷공간을 확인하세요.'
      )
    $('transitionReplay').disabled = !q || q.last <= q.start
    $('transitionReturn').hidden = back == null || Math.abs(ctx.t - back) < 0.05
    $('transitionLanes').disabled = !q
    $('transitionLines').disabled = !q
    $('transitionLines').setAttribute('aria-pressed', String(mode === 'lines'))
    $('transitionLanes').setAttribute('aria-pressed', String(lanes))
    if (!q) {
      set('transitionStamp', clock(ctx.t) + ' · 선택한 구간')
      set('transitionResult', '전환 장면 대기')
      for (const id of ['transitionStats', 'transitionStages', 'transitionField']) html(id, '')
      set(
        'transitionAdvice',
        '공을 잃은 팀을 선택하세요. 앞선 소유와 상대의 공 회수가 연결되어야 수비 전환을 분석합니다.'
      )
      set('transitionKey', '')
      set('transitionOutlet', '찾는 장면이 없으면 집계 구간과 결과 필터를 확인하세요.')
      return
    }
    set(
      'transitionStamp',
      clock(q.loss) +
        ' · ' +
        q.zone +
        ' · ' +
        q.label +
        ' → ' +
        q.opponent +
        ' · 공 ' +
        q.balls +
        '/' +
        q.samples +
        '장' +
        (q.manualLoss ? ' · 상실 직접 확인' : '') +
        (q.regain?.manual ? ' · 회수 직접 확인' : '')
    )
    set('transitionResult', outcome[q.status] + (q.regain ? ' · ' + sec(q.regain.seconds) : ''))
    html(
      'transitionStats',
      badge('첫 접근', sec(q.first?.seconds), q.first?.label || '목표 ' + sec(q.goal.press)) +
        badge('협력 지원', sec(q.support?.seconds), q.support?.label || '같은 소유자') +
        badge('상대 전진', m(q.peak?.metres), q.direction ? '기준 ' + m(q.goal.metres) : '방향 필요') +
        badge('공보다 뒤', count(q.cover.goalside), '필드 ' + q.cover.field + '명 관측')
    )
    html('transitionStages', stages(q))
    set('transitionAdvice', transitionAdvice(q))
    if (prior) {
      const p = q.prior
      if (!p) {
        html('transitionField', '')
        set('transitionKey', '마지막 우리 소유 시점의 위치를 확인하기 어렵습니다.')
        set(
          'transitionOutlet',
          '같은 선수가 연속으로 공을 소유한 근거가 부족합니다. 수비 이동에서 이후 장면을 확인하세요.'
        )
        return
      }
      const option = p.options.find((v) => v.to === target) ?? p.options[0]
      target = option?.to ?? null
      html('transitionField', diagram(q, kitColors(ctx.r, ctx.ed, ctx.t), false, p, option))
      const trail = p.passage
      set(
        'transitionKey',
        clock(p.at) +
          ' · ' +
          q.label +
          ' 마지막 소유' +
          (option ? ' · 하늘색 점선은 비교 경로' : '') +
          (trail
            ? ' · 주황색은 이후 ' + sec(trail.seconds) + '간 공 이동, 두 끝점 간격 ' + m(trail.metres)
            : ' · 이후 공 경로 보류')
      )
      set(
        'transitionOutlet',
        '상대 ' +
          p.rivals +
          '명 관측' +
          (p.nearest ? ' · 가장 가까운 ' + p.nearest.label + '까지 ' + m(p.nearest.metres) : '') +
          (p.space == null
            ? ' · 여유 경로 수 보류'
            : ' · 당시 후보 ' + p.options.length + '개 중 ' + p.space + '개 경로에 여유')
      )
      html(
        'priorRoutes',
        p.options
          .map(
            (o) =>
              `<button data-prior="${o.to}" aria-pressed="${o === option}">${esc(o.receiver)} · ${laneState[o.status]}</button>`
          )
          .join('')
      )
      $('priorPlan').disabled = !option
      set('priorDetail', choiceAdvice(option))
      return
    }
    html('transitionField', diagram(q, kitColors(ctx.r, ctx.ed, ctx.t), lanes))
    set(
      'transitionKey',
      lanes
        ? clock(q.lane?.at ?? q.loss) + ' · 노랑 점선은 검토할 패스 길, 연두 실선은 관측한 패스입니다.'
        : clock(q.loss) + ' · 상실 순간 위치에 첫 접근(하늘색)과 지원(연두색) 궤적을 겹쳤습니다.'
    )
    const cover = q.cover.centre == null ? '중앙 커버 보류' : '공보다 뒤에 선 중앙 수비 ' + q.cover.centre + '명'
    const hint = q.lane
      ? clock(q.lane.at) +
        '에 ' +
        q.lane.sender +
        ' → ' +
        q.lane.receiver +
        ' 쪽으로 ' +
        m(q.lane.progress) +
        ' 전진 가능한 길이 보였습니다. ' +
        (q.outlet
          ? clock(q.outlet.at) + '에 이 선수에게 연결됐습니다.'
          : '해당 선수의 수신은 아직 확인되지 않았습니다.')
      : '초기 전진 패스 길은 확인되지 않았습니다.'
    set('transitionOutlet', cover + ' · ' + hint)
  }
  function summary() {
    const span = $('transitionSpan').value
    const threshold = Math.max(ctx.r.settings.start, span === 'all' ? 0 : ctx.t - Number(span))
    const selected = rows.filter((r) => r.loss >= threshold && r.known <= ctx.t)
    const available = windows.filter((p) => p.end >= threshold && p.team !== team && p.known <= ctx.t)
    const reason = $('windowReason').value
    reviewRows = available
      .filter(
        (q) =>
          (reason === 'all' ||
            (reason === 'interrupted' ? interruptedControl(q) : q.evidence.reason === reason)) &&
          (!$('windowPending').checked || q.decision === 'auto')
      )
      .reverse()
    $('windowPanel').hidden = !available.length
    $('windowCSV').disabled = !reviewRows.length
    set(
      'windowCount',
      '소유 전환 추가 검토 · ' +
        available.filter((p) => p.decision === 'auto').length +
        '건 남음 / 전체 ' +
        available.length +
        '건 · 미관측·급변 ' +
        available.filter(interruptedControl).length +
        '건 · 표시 ' +
        reviewRows.length +
        '건'
    )
    html(
      'windowList',
      !reviewRows.length
        ? '<p>선택한 조건에 맞는 구간이 없습니다.</p>'
        : reviewRows
            .map(
              (q, i) => `<div data-window="${i}"><p>${esc(controlCaption(q))} · 판독 ${clock(q.known)}</p>
    <div class="lensControls">
    <button data-watch>${clock(q.start)} – ${clock(q.end)} · T${q.from} → T${q.to} 재생</button>
    <button data-include aria-pressed="${q.decision === 'include'}">직접 확인</button>
    <button data-exclude aria-pressed="${q.decision === 'exclude'}">제외</button>
    <button data-restore ${q.decision === 'auto' ? 'disabled' : ''}>검토 취소</button>
  </div></div>`
            )
            .join('')
    )
    const s = transitionStats(selected)
    set(
      'transitionSample',
      clock(threshold) +
        ' – ' +
        clock(ctx.t) +
        ' · 상실 ' +
        selected.length +
        '건 · 판정 ' +
        s.decided +
        ' · 보류 ' +
        s.held +
        ' · 관측 중 ' +
        s.pending
    )
    html(
      'transitionMetrics',
      badge('첫 접근', ratio(s.first.met, s.first.eligible), '시간 내 / 판정') +
        badge('지원', ratio(s.support.met, s.support.eligible), '시간 내 / 판정') +
        badge('회수', ratio(s.regained, s.decided), '시간 내 / 판정') +
        badge('전진 억제', ratio(s.depth.met, s.depth.eligible), '기준 미만 / 판정')
    )
    html(
      'transitionZones',
      s.zones
        .map(
          (z) =>
            `<div><b>${z.zone}</b><span>회수 ${ratio(z.regained, z.decided)}</span><span>전진 허용 ${ratio(z.breached, z.classified)}</span></div>`
        )
        .join('')
    )
    html(
      'transitionLeaders',
      s.players.length
        ? '<h4>역할별 관여</h4>' +
            s.players
              .slice(0, 10)
              .map(
                (p) => `<button data-player="${p.id}" data-scene="${p.scene}">
     <b>${esc(p.label)}</b><span>첫 접근 ${p.first} · 지원 ${p.support} · 회수 ${p.regained}</span><strong>${p.first ? '평균 ' + sec(p.seconds / p.first) : ''}</strong></button>`
              )
              .join('')
        : ''
    )
    const filter = $('transitionFilter').value
    filtered = selected
      .filter(
        (q) =>
          filter === 'all' ||
          q.status === filter ||
          (filter === 'breach' && q.breach) ||
          (filter === 'support' && q.support) ||
          (filter === 'prior' && q.prior?.options.length) ||
          (filter === 'space' && q.prior?.space > 0)
      )
      .reverse()
    current = filtered.find((q) => q.id === pick) ?? filtered[0] ?? null
    if (current?.id !== pick) pick = null
    $('transitionLatest').hidden = !pick
    $('transitionMore').hidden = filtered.length <= limit
    $('transitionExport').disabled = !filtered.length
    set('transitionCaption', filtered.length + '장면 · 장면을 선택해 비교하고 단계별 시각을 눌러 이동하세요.')
    html(
      'transitionRows',
      filtered
        .slice(0, limit)
        .map(
          (q, i) => `<button data-loss="${i}" data-state="${q.status}" aria-pressed="${q === current}">
    <time>${clock(q.loss)}</time><span><b>${esc(q.label)} → ${esc(q.opponent)}</b><small>${q.zone} · ${esc(q.reason || (q.first ? '첫 접근 ' + sec(q.first.seconds) : '접근 미확인'))}</small></span>
    <strong>${outcome[q.status]}</strong></button>`
        )
        .join('') || '<p class="lensEmpty">이 구간에 선택한 조건의 소유 상실이 없습니다.</p>'
    )
    detail()
  }

  function parameters() {
    const changes = session.edits.transitionGoals?.filter((g) => g.side === team && g.at <= ctx.t)
    const last = changes?.at(-1)
    const goal = goalAt(session.edits, team, ctx.t)
    const key = JSON.stringify([team, last?.at, goal])
    if (key !== formKey) {
      for (const [id, value] of [
        ['targetPress', goal.press],
        ['targetWin', goal.win],
        ['targetDepth', goal.metres]
      ]) {
        const select = $(id)
        if (!Array.from(select.options).some((opt) => +opt.value === value)) {
          const opt = document.createElement('option')
          opt.value = String(value)
          opt.textContent = value + (id === 'targetDepth' ? 'm 미만' : '초 안')
          select.add(opt)
        }
        select.value = String(value)
      }
      formKey = key
    }
    set(
      'transitionGoalHint',
      (last ? clock(last.at) + '부터 적용' : '기본 목표') + ' · 장면마다 상실 당시 기준으로 평가'
    )
    $('transitionUndo').disabled = !last || Math.abs(ctx.t - last.at) > 0.001
  }
  function record(value) {
    try {
      changeGoal(session.edits, ctx.r.settings, team, ctx.t, value)
      formKey = null
      invalidate()
      commit(value ? '이 시각부터 수비 전환 목표를 적용합니다.' : '이 시각에 저장한 목표를 취소했습니다.')
    } catch (e) {
      toast(e.message)
    }
  }
  function paint(moment, state, cards) {
    ctx = moment
    session = state
    if (team !== ctx.team || source !== ctx.r) {
      pick = back = null
      mode = 'lines'
      target = null
      invalidate()
      team = ctx.team
      source = ctx.r
    }
    index ??= transitionLedger(ctx.r, state.edits, team, (f) => directionFor(team, f))
    read ??= controlWindows(ctx.r, state.edits)
    windows = read(ctx.t)
    rows = index(ctx.t, cards, windows)
    parameters()
    summary()
  }
  $('windowReason').onchange = $('windowPending').onchange = () => summary()
  $('windowCSV').onclick = () => {
    if (reviewRows.length)
      download(controlCSV([...reviewRows].reverse()), 'text/csv;charset=utf-8', 'csv', '소유전환검토-' + team)
  }
  $('windowList').onclick = (e) => {
    const row = e.target.closest('[data-window]'),
      b = e.target.closest('button')
    if (!row || !b) return
    const q = reviewRows[+row.dataset.window]
    if (!q) return
    if (b.hasAttribute('data-watch')) {
      back ??= ctx.t
      replay(
        {
          id: 'window-' + q.id,
          start: Math.max(ctx.r.settings.start, q.start - 0.65),
          end: Math.min(ctx.t, q.known + 0.8),
          title: '소유 전환 추가 검토'
        },
        ctx.t
      )
      return
    }
    try {
      const action = b.hasAttribute('data-include')
        ? 'include'
        : b.hasAttribute('data-exclude')
          ? 'exclude'
          : 'auto'
      reviewWindow(session.edits, ctx.r.settings, q, action)
      if (action === 'include') pick = q.id
      invalidate()
      commit(
        action === 'include'
          ? '직접 확인한 구간을 수비 전환에 반영했습니다.'
          : action === 'exclude'
            ? '전환 후보를 제외했습니다.'
            : '다시 검토할 수 있도록 복원했습니다.'
      )
    } catch (e) {
      toast(e.message)
    }
  }
  $('transitionRows').onclick = (e) => {
    const b = e.target.closest('[data-loss]')
    if (!b) return
    pick = filtered[+b.dataset.loss]?.id
    mode = ['prior', 'space'].includes($('transitionFilter').value) ? 'before' : 'lines'
    target = null
    summary()
    $('transitionResult').scrollIntoView?.({ block: 'nearest' })
  }
  $('transitionStages').onclick = (e) => {
    const b = e.target.closest('[data-moment]')
    if (!b || !current) return
    back ??= ctx.t
    pick = current.id
    jump(Math.min(ctx.t, Math.max(current.known, +b.dataset.moment)))
  }
  $('transitionReturn').onclick = () => {
    if (back == null) return
    const to = back
    back = null
    jump(to)
  }
  $('transitionReplay').onclick = () => {
    if (!current) return
    back ??= ctx.t
    replay(
      {
        id: 'transition-' + current.id,
        start: current.start,
        end: Math.min(ctx.t, Math.max(current.known, current.last, current.regain?.known ?? 0) + 0.25),
        title: current.label + ' → ' + current.opponent + ' · 수비 전환'
      },
      ctx.t
    )
  }
  $('transitionSave').onclick = () =>
    record({ press: +$('targetPress').value, win: +$('targetWin').value, metres: +$('targetDepth').value })
  $('transitionUndo').onclick = () => record(null)
  $('transitionLanes').onclick = () => {
    mode = 'lanes'
    detail()
  }
  $('transitionPrior').onclick = () => {
    mode = 'before'
    detail()
  }
  $('priorRoutes').onclick = (e) => {
    const button = e.target.closest('[data-prior]')
    if (!button) return
    target = +button.dataset.prior
    detail()
  }
  $('priorPlan').onclick = () => {
    const p = current?.prior
    const option = p?.options.find((q) => q.to === target)
    if (!option || mode !== 'before') return
    plan(
      p.at,
      { from: option.from, to: option.to, scene: current.scene },
      (
        '상실 전 ' +
        clock(p.at) +
        ' · ' +
        option.sender +
        ' → ' +
        option.receiver +
        ' · ' +
        laneState[option.status] +
        ' · 대안 검토'
      ).slice(0, 240)
    )
  }
  $('transitionPlan').onclick = () => {
    const p = current?.proposal,
      lane = current?.lane
    if (!p || !lane || mode !== 'lanes') return
    screenLane(
      p,
      (
        p.label +
        ' · ' +
        lane.sender +
        ' → ' +
        lane.receiver +
        ' 패스 길 견제 · ' +
        m(p.distance) +
        ' 위치 조정 검토'
      ).slice(0, 240)
    )
  }
  $('transitionLines').onclick = () => {
    mode = 'lines'
    detail()
  }
  $('transitionFilter').onchange = $('transitionSpan').onchange = () => {
    limit = 10
    pick = null
    summary()
  }
  $('transitionMore').onclick = () => {
    limit += 20
    summary()
  }
  $('transitionLatest').onclick = () => {
    pick = null
    summary()
  }
  $('transitionExport').onclick = () => {
    if (filtered.length)
      download(transitionCSV([...filtered].reverse()), 'text/csv;charset=utf-8', 'csv', '수비전환-' + team)
  }
  $('transitionLeaders').onclick = (e) => {
    const button = e.target.closest('[data-player]')
    if (button) player(+button.dataset.player, +button.dataset.scene)
  }
  return {
    reset,
    invalidate,
    paint,
    notes: () => [
      '',
      '수비 전환',
      $('transitionSample').textContent,
      ...filtered.map((q) =>
        [clock(q.loss), q.label + ' → ' + q.opponent, outcome[q.status], transitionAdvice(q)].join(' · ')
      )
    ]
  }
}
