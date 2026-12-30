// Manual correspondences belong to this video only. The analysed frame
// positions are recomputed from the video, not from the browser drawing.
export const points = [
  [52.5, 0, '하프라인 먼 쪽'],
  [52.5, 68, '하프라인 가까운 쪽'],
  [52.5, 34, '센터 마크'],
  [43.35, 34, '센터 서클 왼쪽'],
  [61.65, 34, '센터 서클 오른쪽'],
  [52.5, 24.85, '센터 서클 먼 쪽'],
  [52.5, 43.15, '센터 서클 가까운 쪽']
]
for (const side of ['왼쪽', '오른쪽']) {
  const fromGoal = (x) => (side === '왼쪽' ? x : 105 - x)
  points.push([fromGoal(11), 34, side + ' 페널티 마크'])
  for (const end of ['먼 쪽', '가까운 쪽']) {
    const edge = (y) => (end === '먼 쪽' ? y : 68 - y)
    const add = (x, y, label) => points.push([fromGoal(x), +edge(y).toFixed(2), side + ' ' + end + ' ' + label])
    add(0, 0, '코너')
    add(0, 30.34, '골대 아래')
    add(0, 24.84, '골라인과 골 에어리어 교차점')
    add(5.5, 24.84, '골 에어리어 안쪽 모서리')
    add(0, 13.84, '골라인과 페널티박스 교차점')
    add(16.5, 13.84, '페널티박스 안쪽 모서리')
  }
}

const lines = [
  [
    [0, 0],
    [105, 0],
    [105, 68],
    [0, 68],
    [0, 0]
  ],
  [
    [52.5, 0],
    [52.5, 68]
  ],
  ...[0, 105].flatMap((x) => {
    const end = (i) => (x === 0 ? i : 105 - i)
    return [
      [
        [x, 13.84],
        [end(16.5), 13.84],
        [end(16.5), 54.16],
        [x, 54.16]
      ],
      [
        [x, 24.84],
        [end(5.5), 24.84],
        [end(5.5), 43.16],
        [x, 43.16]
      ]
    ]
  }),
  Array.from({ length: 49 }, (_, i) => [
    52.5 + Math.cos((Math.PI * i) / 24) * 9.15,
    34 + Math.sin((Math.PI * i) / 24) * 9.15
  ])
]

// Preview-only least squares. Fit field to image in dimensionless units.
export function guide(matches) {
  if (matches.length < 4) return null
  const a = Array.from({ length: 8 }, () => Array(9).fill(0))
  for (const [u, v, s, t] of matches) {
    const x = s / 105,
      y = t / 68
    for (const row of [
      [x, y, 1, 0, 0, 0, -x * u, -y * u, u],
      [0, 0, 0, x, y, 1, -x * v, -y * v, v]
    ]) {
      for (let i = 0; i < 8; i++) for (let j = 0; j <= 8; j++) a[i][j] += row[i] * row[j]
    }
  }
  for (let i = 0; i < 8; i++) {
    let pivot = i
    for (let j = i + 1; j < 8; j++) if (Math.abs(a[j][i]) > Math.abs(a[pivot][i])) pivot = j
    if (Math.abs(a[pivot][i]) < 1e-10) return null
    const row = a[pivot],
      scale = row[i]
    a[pivot] = a[i]
    a[i] = row.map((x) => x / scale)
    for (let j = 0; j < 8; j++) {
      if (i === j) continue
      const b = a[j][i]
      for (let k = 0; k <= 8; k++) a[j][k] -= a[i][k] * b
    }
  }
  const h = a.map((row) => row[8])
  const project = (s, t) => {
    const x = s / 105,
      y = t / 68
    const z = h[6] * x + h[7] * y + 1
    if (Math.abs(z) < 1e-7) return null
    return [(h[0] * x + h[1] * y + h[2]) / z, (h[3] * x + h[4] * y + h[5]) / z]
  }
  let area = 0,
    field = 0
  for (const [u, v, s, t] of matches) {
    const p = project(s, t)
    const right = project(s + 0.1, t)
    const near = project(s, t + 0.1)
    if (!p || !right || !near || right[0] <= p[0] || near[1] <= p[1] || Math.hypot(p[0] - u, p[1] - v) > 0.023)
      return null
    for (const [b, c, x, y] of matches)
      for (const [q, r, m, n] of matches) {
        area = Math.max(area, Math.abs((u - q) * (c - r) - (v - r) * (b - q)))
        field = Math.max(field, Math.abs((s - m) * (y - n) - (t - n) * (x - m)))
      }
  }
  if (area < 0.008 || field < 60) return null
  return project
}

export const fieldTools = `<div class="pitchTools" id="pitchTools" hidden>
  <button id="markView" type="button">전술 보드 위치 보정</button>
  <div id="viewList"></div>
  <div id="markPanel" hidden>
    <p id="markHint" role="status"></p>
    <div id="markField" aria-label="화면과 맞출 경기장 기준점">
      <svg viewBox="0 0 105 68" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
        ${lines.map((line) => `<polyline points="${line.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#aacfc0" stroke-width=".35"/>`).join('')}
      </svg>
      ${points.map(([x, y, title], i) => `<button type="button" data-point="${i}" style="left:${(100 * x) / 105}%;top:${(100 * y) / 68}%" title="${title}" aria-label="${title}"></button>`).join('')}
    </div>
    <div class="row"><button type="button" id="undoMark">한 점 취소</button>
    <button type="button" id="stopMarks">취소</button><span class="spacer"></span>
    <button type="button" class="primary" id="acceptMarks">기준점 적용</button></div>
  </div></div>`

export function calibration(preview, redraw, cancelSampling, format) {
  const $ = (id) => document.getElementById(id)
  const field = $('markField')
  const buttons = [...field.querySelectorAll('[data-point]')]
  let views = [],
    draft = null,
    target = null,
    projection
  function pairs() {
    return draft ? [...draft].map(([index, xy]) => [...xy, ...points[index].slice(0, 2)]) : []
  }
  function render() {
    const data = pairs()
    projection = guide(data)
    $('markPanel').hidden = !draft
    $('markView').hidden = !!draft || views.length >= 5
    $('viewList').hidden = !!draft || !views.length
    $('viewList').innerHTML = views
      .map(
        (view, i) =>
          `<button type="button" data-unmark="${i}" title="기준 장면 지우기">${format(view.t, true)} · ${view.points.length}점 ×</button>`
      )
      .join('')
    for (const b of $('viewList').querySelectorAll('[data-unmark]'))
      b.onclick = () => {
        views.splice(+b.dataset.unmark, 1)
        render()
      }
    for (const id of ['offset', 'resetRegion', 'sampleHome', 'sampleAway']) $(id).disabled = !!draft
    $('acceptMarks').disabled = !projection
    $('undoMark').disabled = !data.length
    $('markHint').textContent =
      target !== null
        ? `${points[target][2]}에 해당하는 곳을 영상에서 누르세요.`
        : data.length >= 4
          ? projection
            ? `${data.length}점 · 녹색 안내선이 경기장 선과 맞으면 적용하세요.`
            : '위치를 확인하세요. 가로·세로로 넓게 떨어진 점을 선택하세요.'
          : `${data.length}/4점 · 아래 도면의 점을 고른 뒤 위 영상의 같은 위치를 누르세요. 위쪽이 먼 쪽입니다.`
    for (const b of buttons) {
      const i = +b.dataset.point
      const n = draft ? [...draft.keys()].indexOf(i) : -1
      b.classList.toggle('placed', n >= 0)
      b.setAttribute('aria-pressed', String(target === i))
      b.textContent = n >= 0 ? String(n + 1) : ''
    }
    redraw()
  }
  $('markView').onclick = () => {
    if (preview.readyState < 2 || preview.seeking || views.length >= 5) return
    cancelSampling()
    draft = new Map()
    target = null
    render()
  }
  for (const button of buttons)
    button.onclick = () => {
      target = +button.dataset.point
      render()
    }
  $('undoMark').onclick = () => {
    if (draft?.size) draft.delete([...draft.keys()].at(-1))
    target = null
    render()
  }
  function stop() {
    draft = null
    target = null
    render()
  }
  $('stopMarks').onclick = stop
  $('acceptMarks').onclick = () => {
    if (!draft || !projection) return
    const t = +preview.currentTime.toFixed(4)
    views = views.filter((v) => Math.abs(v.t - t) > 0.05)
    views.push({ t, points: pairs() })
    stop()
  }
  return {
    get active() {
      return !!draft
    },
    take(xy) {
      if (!draft || target === null) return
      if (draft.size === 16 && !draft.has(target)) {
        $('markHint').textContent = '장면마다 최대 16점까지 선택할 수 있습니다.'
        return
      }
      draft.set(
        target,
        xy.map((v) => +v.toFixed(6))
      )
      target = null
      render()
    },
    draw(c, w, h) {
      if (!draft) return
      c.save()
      if (projection) {
        c.strokeStyle = '#caff59'
        c.lineWidth = Math.max(1, w / 670)
        c.setLineDash([6, 5])
        for (const line of lines) {
          c.beginPath()
          let connected = false
          for (const p of line) {
            const q = projection(...p)
            if (!q || q.some((v) => Math.abs(v) > 30)) {
              connected = false
              continue
            }
            if (connected) c.lineTo(q[0] * w, q[1] * h)
            else c.moveTo(q[0] * w, q[1] * h)
            connected = true
          }
          c.stroke()
        }
      }
      c.setLineDash([])
      const r = Math.max(w / 60, 5)
      c.font = `bold ${r * 1.2}px sans-serif`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      let i = 0
      for (const [x, y] of draft.values()) {
        c.fillStyle = '#131d13'
        c.beginPath()
        c.arc(x * w, y * h, r, 0, 2 * Math.PI)
        c.fill()
        c.fillStyle = '#caff59'
        c.fillText(String(++i), x * w, y * h)
      }
      c.restore()
    },
    reset() {
      views = []
      stop()
    },
    values() {
      if (draft) throw Error('기준점 적용 또는 취소를 누른 뒤 분석을 시작하세요.')
      return views.length ? views : undefined
    }
  }
}
