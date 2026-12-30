import { reviewedFrame } from './ball.mjs'

// Estimate from recently processed media seconds. Catch-up pages, pauses
// and a suspended browser tab should never count as inference time.
export function processingRate(window, phase, at, pos, end) {
  if (phase !== 'running' || (window.length && at - window.at(-1).at > 8)) window.length = 0
  if (phase !== 'running') return null
  window.push({ at, pos })
  while (window.length > 1 && at - window[0].at > 45) window.shift()
  const delta = at - window[0].at
  const rate = (pos - window[0].pos) / delta
  return delta >= 8 && Number.isFinite(rate) && rate > 0.001 && end > pos
    ? { rate, remaining: Math.ceil((end - pos) / rate) }
    : null
}

// The intervals and bins are based on measured media times. A missing position
// does not imply that a player or the ball was stationary.
export function coverage(record, edits, until = Infinity) {
  const { start, end } = record.settings
  const count = Math.max(1, Math.min(90, Math.ceil(end - start)))
  const step = (end - start) / count
  const bins = Array.from({ length: count }, (_, i) => ({ start: start + i * step, total: 0, play: 0, ball: 0 }))
  const zones = Array(21 * 14).fill(0)
  const reasons = {}
  const thirds = [0, 0, 0]
  let mapped = 0,
    measured = 0,
    air = 0,
    manual = 0,
    removed = 0,
    zoom = 0,
    flow = 0
  for (const frame of record.frames) {
    const f = reviewedFrame(frame, edits)
    if (f.t > until) break
    const i = Math.min(count - 1, Math.max(0, Math.floor((f.t - start) / step)))
    const state = edits.skip.some(([a, b]) => a <= f.t && f.t < b) ? 'skip' : f.state
    const bin = bins[i]
    bin.total++
    if (state !== 'play') {
      reasons[state] = (reasons[state] || 0) + 1
      continue
    }
    bin.play++
    if (f.ballReviewed && !f.b.length) removed++
    if (!f.b.length) continue
    bin.ball++
    if (f.ballReviewed) {
      manual++
      continue
    }
    if (f.b[3] === 'zoom') zoom++
    if (f.b[3] === 'air') air++
    if (f.b[3] === 'flow' || f.b[3] === 'air') flow++
    else measured++
    const [, , , , x, y] = f.b
    if (!(x >= 0 && x <= 105 && y >= 0 && y <= 68)) continue
    const u = Math.min(20, Math.floor(x / 5))
    const v = Math.min(13, Math.floor((14 * y) / 68))
    zones[u + 21 * v]++
    thirds[Math.floor(u / 7)]++
    mapped++
  }
  return { bins, step, zones, thirds, mapped, measured, zoom, flow, air, manual, removed, reasons }
}
function field(zones) {
  const peak = Math.max(1, ...zones)
  const cells = zones
    .map((n, i) => {
      if (!n) return ''
      const strength = Math.sqrt(n / peak)
      const color =
        'rgb(' +
        [Math.round(58 + 185 * strength), Math.round(165 + 79 * strength), Math.round(160 - 72 * strength)].join(
          ','
        ) +
        ')'
      return `<rect x="${(i % 21) * 20}" y="${(Math.floor(i / 21) * 272) / 14}" width="20.1" height="19.5" fill="${color}" opacity="${(0.4 + 0.6 * strength).toFixed(3)}"><title>공 위치 ${n}장</title></rect>`
    })
    .join('')
  return `<svg class="heat" role="img" aria-label="공의 경기장 위치 분포" viewBox="-9 -8 438 288" xmlns="http://www.w3.org/2000/svg">
    <rect x="-9" y="-8" width="438" height="288" rx="10" fill="#103f3b"/>${cells}
    <g stroke="#f3fff6" opacity=".83" fill="none" stroke-width="1.3">
      <path d="M0 0H420V272H0Z M210 0V272 M0 55.36H66V216.64H0 M420 55.36H354V216.64H420 M0 99.36H22V172.64H0 M420 99.36H398V172.64H420 M66 106.9A36.6 36.6 0 0 1 66 165.1 M354 106.9A36.6 36.6 0 0 0 354 165.1 M0 121.36H-6V150.64H0 M420 121.36H426V150.64H420"/>
      <circle cx="210" cy="136" r="36.6"/><g fill="white"><circle cx="210" cy="136" r="1.5"/><circle cx="44" cy="136" r="1.5"/><circle cx="376" cy="136" r="1.5"/></g>
    </g></svg>`
}
function timeseries(record, data, events, fmt) {
  const { start, end } = record.settings
  const x = (t) => 12 + (816 * (t - start)) / (end - start)
  const width = 816 / data.bins.length
  const bars = data.bins
    .map((b, i) => {
      if (!b.total) return ''
      const y = 84 - (66 * b.play) / b.total
      const z = 84 - (66 * b.ball) / b.total
      return `<g><title>${fmt(b.start)} – ${fmt(b.start + data.step)} · 경기 화면 ${b.play}장 · 공 ${b.ball}장</title>
    <rect x="${12 + i * width}" y="18" width="${width - 0.8}" height="66" fill="#e8ebea"/>
    <rect x="${12 + i * width}" y="${y}" width="${width - 0.8}" height="${84 - y}" fill="#9ed7c3"/>
    <rect x="${12 + i * width}" y="${z}" width="${width - 0.8}" height="${84 - z}" fill="#167364"/></g>`
    })
    .join('')
  const marks = events
    .filter((e) => e.type === 'goal' || e.type === 'shot')
    .map((e) =>
      e.type === 'goal'
        ? `<circle cx="${x(e.t)}" cy="8" r="4.5" fill="#b64a2e"><title>골 기록 · ${fmt(e.t, true)}</title></circle>`
        : `<path d="M${x(e.t)} 5l4 7h-8Z" fill="#284890"><title>슈팅 기록 · ${fmt(e.t, true)}</title></path>`
    )
    .join('')
  const labels = [0, 0.25, 0.5, 0.75, 1]
    .map(
      (k) =>
        `<text x="${12 + 816 * k}" y="103" text-anchor="${k === 0 ? 'start' : k === 1 ? 'end' : 'middle'}" fill="#445554" font-size="12">${fmt(start + (end - start) * k)}</text>`
    )
    .join('')
  return `<svg role="img" aria-label="전체 분석 프레임 중 경기 화면과 공을 기록한 비율" style="width:100%;min-width:450px" viewBox="0 0 840 108" xmlns="http://www.w3.org/2000/svg">${bars}${marks}${labels}</svg>`
}
export function observationHTML(r, ed, list, fmt, percent, states) {
  const data = coverage(r, ed)
  const reasons = Object.entries(data.reasons)
    .map(([key, n]) => `${states[key]} ${(n / r.fps).toFixed(1)}초`)
    .join(' · ')
  const parts = ['왼쪽', '중앙', '오른쪽']
    .map((s, i) => `${s} ${percent(data.thirds[i], data.mapped)}`)
    .join(' · ')
  return `<section class="observations"><h3>시간별 수집 현황</h3>
  <div class="scroll">${timeseries(r, data, list, fmt)}</div>
  <p><span style="color:#167364">■ 공 위치</span>　<span style="color:#528c79">■ 경기 화면</span>　<span style="color:#284890">▲ 슈팅</span>　<span style="color:#b64a2e">● 골 기록</span></p>
  <p>막대 하나는 영상 약 ${data.step.toFixed(1)}초입니다. 공 위치는 경기 화면에 포함됩니다. 공 탐지 ${data.measured}장${data.zoom ? '(확대 감지 ' + data.zoom + '장 포함)' : ''}, 움직임으로 추적 ${data.flow}장입니다.</p>
  ${data.air ? `<p>움직임으로 추적한 표본 중 ${data.air}장은 높이 뜬 공의 화면 위치만 표시했습니다. 경기장 구역과 소유 기록에서 제외했습니다.</p>` : ''}
  ${data.manual || data.removed ? `<p>공 위치를 직접 표시한 표본 ${data.manual}장, 제외한 표본 ${data.removed}장입니다. 수정한 표본은 구역 및 소유 집계에서 뺐습니다. 동작 후보는 원본 기준입니다.</p>` : ''}
  ${reasons ? `<p>수집 보류 · ${reasons}</p>` : ''}
  ${
    data.mapped
      ? `<div class="zonePlot">${field(data.zones)}<div><h3>공이 관측된 구역</h3><b>${parts}</b>
  <p>경기장 안에 좌표를 표시할 수 있는 ${data.mapped.toLocaleString('ko-KR')}장을 세었습니다. 밝을수록 자주 관측된 구역입니다.</p>
  <p>중계 카메라에서 본 좌우를 기준으로 합니다. 전·후반 진영 변경을 포함하며 팀 점유율과는 별개입니다.</p></div></div>`
      : '<p>경기장 안에 대응되는 공 좌표가 없어 구역 분포를 생략했습니다.</p>'
  }
  </section>`
}
