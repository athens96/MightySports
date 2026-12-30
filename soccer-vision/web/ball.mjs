// Corrections are keyed by the original sample time. Editing screen pixels
// never creates a ground position, a confidence score or possession evidence.
import { usableContact } from './pose.mjs'
export function reviewedFrame(f, ed) {
  if (!f || f.state !== 'play') return f
  if (f.contact && !usableContact(f, ed)) f = { ...f, contact: null, owner: null }
  const point = ed.balls?.[f.t]
  if (!point) return f
  return { ...f, b: point.length ? [...point, null, 'manual'] : [], owner: null, ballReviewed: true }
}

export function ballLabel(f) {
  if (!f?.b?.length) return f?.ballReviewed ? '직접 제외' : '미확인'
  switch (f.b[3]) {
    case 'air':
      return '공중 추적'
    case 'flow':
      return '동작 후보'
    case 'zoom':
      return '확대 감지'
    case 'manual':
      return '직접 표시'
    default:
      return '위치 감지'
  }
}

export function insideImage(point, width, height) {
  return (
    Array.isArray(point) &&
    (point.length === 0 ||
      (point.length === 2 &&
        point.every(Number.isFinite) &&
        point[0] >= 0 &&
        point[0] < width &&
        point[1] >= 0 &&
        point[1] < height))
  )
}

export function markBall(ed, f, info, point) {
  if (f.state !== 'play') throw Error('경기 화면에서만 공을 수정할 수 있습니다.')
  if (point === null) {
    if (ed.balls) delete ed.balls[f.t]
    return
  }
  if (!insideImage(point, info.sampleWidth, info.sampleHeight)) throw Error('화면 안에서 공을 선택하세요.')
  ed.balls ??= {}
  ed.balls[f.t] = [...point]
}

const fit = (n, size) => Math.max(0, Math.min(size - 0.1, Math.round(n * 10) / 10))

export function pixelPosition(canvas, event) {
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return [
    fit(((event.clientX - rect.left) * canvas.width) / rect.width, canvas.width),
    fit(((event.clientY - rect.top) * canvas.height) / rect.height, canvas.height)
  ]
}

export function reviewBall({ frame, edits, info, video, hasVideo, dialog, open, close, at, apply, next }) {
  const w = info.sampleWidth,
    h = info.sampleHeight
  const existing = edits.balls?.[frame.t]
  const original = frame.b.slice(0, 2)
  let point = existing ?? null
  let ready = false
  const $ = (id) => document.getElementById(id)
  open(
    '공 위치 검토 · ' + at,
    `<div class="stack ballReview">
    <p class="muted" id="ballHelp">${hasVideo ? '공 중심을 누른 뒤 방향키로 한 픽셀씩 조정하세요. Shift를 함께 누르면 5픽셀씩 움직입니다.' : '원본 영상을 다시 연결하면 화면에서 공을 표시할 수 있습니다. 기존 관측 제외와 복원은 가능합니다.'}</p>
    <canvas id="ballFrame" width="${w}" height="${h}" tabindex="0" aria-label="현재 표본의 공 위치" aria-describedby="ballHelp" hidden></canvas>
    <div class="ballDetail">
      <canvas id="ballLoupe" width="126" height="126" aria-label="선택한 공 위치 확대" hidden></canvas>
      <div><p id="ballDraft" aria-live="polite"></p>
      <p class="muted">이 표본의 화면 위치만 수정합니다. 해당 표본의 경기장 좌표와 소유 추정은 비우고, 기존 동작 후보는 검토 대상으로 남깁니다.</p></div>
    </div>
    <div class="actionbar">
      <button id="ballOmit">공 안 보임</button>
      <button id="ballReset">자동 판독 복원</button>
      ${next ? '<button id="ballNext">저장 후 다음</button>' : ''}
      <button id="ballApply" class="primary">저장</button>
    </div>
    </div>`,
    true
  )
  const canvas = $('ballFrame'),
    zoom = $('ballLoupe')
  // Constrain width, so there is no letterboxing inside the pointer target.
  canvas.style.maxWidth = (54 * w) / h + 'vh'
  const ctx = canvas.getContext('2d'),
    lens = zoom.getContext('2d')
  const controller = new AbortController()
  const opts = { signal: controller.signal }
  const detach = () => controller.abort()
  dialog.addEventListener('close', detach, opts)
  const ring = (c, x, y, r) => {
    for (const [color, width] of [
      ['#07150a', 3.6],
      ['#e3ff53', 1.8]
    ]) {
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.lineWidth = width
      c.strokeStyle = color
      c.stroke()
    }
  }
  function render() {
    const displayed = point ?? original
    const change = JSON.stringify(point) !== JSON.stringify(existing ?? null)
    $('ballApply').disabled = !change
    if (next) $('ballNext').disabled = !change
    $('ballReset').disabled = point === null
    $('ballOmit').disabled = !displayed.length
    const source = point === null ? '자동 판독' : '직접 검토'
    $('ballDraft').textContent =
      source + ' · ' + (displayed.length ? `X ${displayed[0]}　Y ${displayed[1]} px` : '공 위치 없음')
    if (!ready) return
    canvas.hidden = false
    ctx.drawImage(video, 0, 0, w, h)
    zoom.hidden = !displayed.length
    if (!displayed.length) return
    const [x, y] = displayed
    ring(ctx, x, y, Math.max(7, h * 0.017))
    lens.fillStyle = '#0b1114'
    lens.fillRect(0, 0, 126, 126)
    lens.imageSmoothingEnabled = false
    const sx = video.videoWidth / w,
      sy = video.videoHeight / h
    lens.drawImage(video, (x - 21) * sx, (y - 21) * sy, 42 * sx, 42 * sy, 0, 0, 126, 126)
    ring(lens, 63, 63, 19)
    lens.fillStyle = '#e3ff53'
    for (const [x, y, dx, dy] of [
      [62, 30, 2, 10],
      [62, 86, 2, 10],
      [30, 62, 10, 2],
      [86, 62, 10, 2]
    ])
      lens.fillRect(x, y, dx, dy)
  }
  function loaded() {
    if (
      !canvas.isConnected ||
      video.seeking ||
      video.readyState < 2 ||
      !video.videoWidth ||
      Math.abs(video.currentTime - frame.t) > 0.04
    )
      return
    ready = true
    render()
  }
  canvas.onclick = (e) => {
    if (!ready) return
    const xy = pixelPosition(canvas, e)
    if (!xy) return
    point = xy
    canvas.focus()
    render()
  }
  canvas.onkeydown = (e) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    const xy = point ?? original
    if (!ready || !delta || !xy.length) return
    e.preventDefault()
    point = xy.map((v, k) => fit(v + delta[k] * (e.shiftKey ? 5 : 1), k ? h : w))
    render()
  }
  $('ballOmit').onclick = () => {
    point = []
    render()
  }
  $('ballReset').onclick = () => {
    point = null
    render()
  }
  function commit(advance) {
    markBall(edits, frame, info, point)
    detach()
    apply()
    if (advance) next()
    else close()
  }
  $('ballApply').onclick = () => commit(false)
  if (next) $('ballNext').onclick = () => commit(true)
  render()
  if (hasVideo) {
    for (const type of ['loadeddata', 'seeked', 'canplay']) video.addEventListener(type, loaded, opts)
    loaded()
  }
}
