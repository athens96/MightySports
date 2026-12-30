// A capture region is local to one screen share. Court points, colours and
// tracking measurements use the resulting picture as their coordinate space.
export function regionPixels(width, height, rect) {
  if (!rect) return [0, 0, width, height]
  const [x, y, w, h] = rect
  const left = Math.round(x * width),
    top = Math.round(y * height)
  return [left, top, Math.round((x + w) * width) - left, Math.round((y + h) * height) - top]
}

export function chooseRegion(a, b, width, height) {
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])]
  if (![...a, ...b].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) throw Error('영상 안에서 선택해 주세요.')
  const [, , w, h] = regionPixels(width, height, box)
  if (Math.min(w, h) < 96 || Math.max(w, h) < 180)
    throw Error('선택한 영상 영역이 너무 작습니다. 경기 화면을 크게 선택하세요.')
  return box
}

// Find the dominant picture on a plain light/dark page. Only accept a large
// connected rectangle with clear gutters. Ambiguous layouts stay uncropped.
export function pictureRegion({ data, width: w, height: h }) {
  const n = w * h
  const matte = new Uint32Array(16)
  for (let i = 0; i < n * 4; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2]
    if (Math.max(r, g, b) - Math.min(r, g, b) < 12) matte[g >> 4]++
  }
  const peak = Math.max(...matte)
  const shade = matte.indexOf(peak) * 16 + 8
  if (peak < n * 0.13 || (shade > 71 && shade < 185)) return null
  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const j = 4 * i
    if (Math.max(Math.abs(data[j] - shade), Math.abs(data[j + 1] - shade), Math.abs(data[j + 2] - shade)) > 21)
      mask[i] = 1
  }
  const queue = new Int32Array(n)
  const candidates = []
  let end
  function push(i) {
    if (mask[i] === 1) {
      mask[i] = 2
      queue[end++] = i
    }
  }
  for (let start = 0; start < n; start++) {
    if (mask[start] !== 1) continue
    let x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0
    end = 0
    push(start)
    for (let i = 0; i < end; i++) {
      const p = queue[i],
        x = p % w,
        y = Math.floor(p / w)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x + 1)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y + 1)
      if (x > 0) push(p - 1)
      if (x < w - 1) push(p + 1)
      if (y > 0) push(p - w)
      if (y < h - 1) push(p + w)
    }
    const dx = x1 - x0,
      dy = y1 - y0,
      area = dx * dy
    if (area < n * 0.135 || area > n * 0.95 || end < area * 0.59 || dx < dy * 1.22 || dx > dy * 2.32) continue
    const row = (y) => mask.subarray(y * w + x0, y * w + x1).filter(Boolean).length / dx
    const col = (x) => {
      let lit = 0
      for (let y = y0; y < y1; y++) if (mask[y * w + x]) lit++
      return lit / dy
    }
    // A dim upper stand can blend into a dark page for several rows.
    const inset = Math.max(3, Math.round(0.05 * dy))
    if (Math.min(Math.max(row(y0 + 2), row(y0 + inset)), row(y1 - 3), col(x0 + 2), col(x1 - 3)) < 0.41) continue
    candidates.push({ area, rect: [x0 / w, y0 / h, dx / w, dy / h] })
  }
  candidates.sort((a, b) => b.area - a.area)
  const [main, other] = candidates
  if (!main || main.area < n * 0.23 || (other && main.area < other.area * 2.25)) return null
  return main.rect
}

export function suggestRegion(canvas) {
  if (!canvas || Math.min(canvas.width, canvas.height) < 220) return null
  const sample = canvas.ownerDocument.createElement('canvas')
  const ratio = Math.min(1, 540 / canvas.width, 360 / canvas.height)
  const w = (sample.width = Math.round(canvas.width * ratio))
  const h = (sample.height = Math.round(canvas.height * ratio))
  const ctx = sample.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(canvas, 0, 0, w, h)
  return pictureRegion(ctx.getImageData(0, 0, w, h))
}

// Keep the live video and the delayed frame buffer aligned with the same
// canvas. Never expose pixels outside the selected area during a stall.
export function fitVideo(video, alignment, rect) {
  if (!rect) {
    for (const key of ['width', 'height', 'left', 'top', 'clipPath', 'objectFit']) video.style[key] = ''
    return
  }
  const [x, y, w, h] = rect
  const width = alignment.width / w,
    height = alignment.height / h
  const clip = [y, Math.max(0, 1 - x - w), Math.max(0, 1 - y - h), x].map((n) => n * 100 + '%').join(' ')
  Object.assign(video.style, {
    width: width + 'px',
    height: height + 'px',
    left: alignment.x - x * width + 'px',
    top: alignment.y - y * height + 'px',
    objectFit: 'fill',
    clipPath: 'inset(' + clip + ')'
  })
}

export function shadeRegion(canvas, box) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const [x, y, w, h] = regionPixels(canvas.width, canvas.height, box)
  ctx.save()
  ctx.fillStyle = '#071b2799'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.clearRect(x, y, w, h)
  ctx.lineWidth = Math.max(2, canvas.width / 360)
  ctx.strokeStyle = '#68f7cf'
  ctx.strokeRect(x, y, w, h)
  ctx.restore()
}
