// Used in the running app and embedded in a saved report. The input
// coordinates refer to a screen outline or inset, never to the park projection.
export function drawZone(host, marks, caption) {
  host.replaceChildren()
  host.hidden = !marks?.length
  if (host.hidden) return
  const doc = host.ownerDocument
  const tracked = marks[0].source === 'track'
  const overlay = marks.some((m) => m.source === 'plate')
  const pair = marks.length === 1 && marks[0].source === 'plate' && marks[0].last
  const centers = marks.map((m) => {
    const delta = m.source === 'plate' || m.source === 'track' ? 0 : 0.5
    return {
      cx: 46 + ((m.x - m.left + delta) * 40) / m.width,
      cy: 46 + ((m.y - m.top + delta) * 48) / m.height
    }
  })
  let prev
  if (pair) {
    const m = marks[0]
    prev = { cx: 46 + ((pair.x - m.left) * 40) / m.width, cy: 46 + ((pair.y - m.top) * 48) / m.height }
  }
  let side = 66,
    top = 0,
    home = 126
  for (const { cx, cy } of prev ? [...centers, prev] : centers) {
    side = Math.max(side, Math.ceil(Math.abs(cx - 66) + 12))
    top = Math.min(top, Math.floor(cy - 12))
    home = Math.max(home, Math.ceil(cy + 13))
  }
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', [66 - side, top, 2 * side, home + 20 - top].join(' '))
  svg.setAttribute('width', '118')
  svg.setAttribute('height', '130')
  svg.setAttribute('role', 'img')
  svg.setAttribute(
    'aria-label',
    (tracked
      ? '실제 영상의 마지막 공 위치 · '
      : pair
        ? '중계 표식과 마지막으로 보인 공 · '
        : '중계 투구 위치 · ') + caption
  )
  function add(tag, props) {
    const el = doc.createElementNS(svg.namespaceURI, tag)
    for (const [name, value] of Object.entries(props)) el.setAttribute(name, value)
    svg.append(el)
  }
  add('rect', { x: 66 - side, y: top, width: 2 * side, height: home + 20 - top, rx: 12, fill: '#103837' })
  add('rect', {
    x: 46,
    y: 46,
    width: 40,
    height: 48,
    rx: 1,
    stroke: '#c3e9db',
    'stroke-width': 1.6,
    fill: '#205746'
  })
  add('path', {
    d: 'M59.33 46v48M72.67 46v48M46 62h40M46 78h40',
    stroke: '#81ae9e',
    'stroke-width': 1,
    fill: 'none'
  })
  add('path', { d: 'M45 ' + home + 'h42v5l-21 7-21-7z', fill: '#c3e9db', opacity: 0.8 })
  if (prev) {
    add('circle', { ...prev, r: 7, fill: 'none', stroke: '#092e2b', 'stroke-width': 4 })
    add('circle', { ...prev, r: 7, fill: 'none', stroke: '#85f0ff', 'stroke-width': 2.3 })
  }
  for (const { cx, cy } of centers) {
    if (marks.length === 1) add('circle', { cx, cy, r: 8.5, fill: '#ffda78', opacity: 0.22 })
    add('circle', {
      cx,
      cy,
      r: marks.length === 1 ? 4.7 : 3.7,
      fill: '#ffda78',
      stroke: '#092e2b',
      'stroke-width': 1.15,
      opacity: marks.length === 1 ? 1 : 0.86
    })
  }
  const note = doc.createElement('div')
  const line = doc.createElement('strong')
  line.textContent = caption
  const hint = doc.createElement('small')
  hint.textContent = tracked
    ? '영상 속 존 기준 · 마지막 관측점 · 홈플레이트 통과 위치와 다를 수 있음'
    : pair
      ? '노란 점은 중계 표시, 하늘색 원은 마지막으로 보인 공입니다. 두 위치는 화면에서 ' +
        Math.hypot(pair.x - marks[0].x, pair.y - marks[0].y).toFixed(1) +
        '픽셀 떨어져 있습니다(960×540 기준). 심판 판정이 아니라 화면 위치입니다.'
      : overlay
        ? '중계 표시 기준 · 심판 판정 아님'
        : '중계 격자 기준 · 심판 판정 아님'
  note.append(line, doc.createElement('br'), hint)
  host.append(svg, note)
}
