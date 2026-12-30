// Point tracking is deliberately local to one shot. Never publish a predicted position.
const round = (n) => Math.round(n * 10) / 10
const clamp = (n, min, max) => Math.min(Math.max(n, min), max)

function windowAt(ctx, center, radius) {
  const left = Math.max(0, Math.round(center.x) - radius)
  const top = Math.max(0, Math.round(center.y) - radius)
  const w = Math.min(ctx.canvas.width, Math.round(center.x) + radius + 1) - left
  const h = Math.min(ctx.canvas.height, Math.round(center.y) + radius + 1) - top
  if (w < 3 || h < 3) return null
  return { left, top, w, h, data: ctx.getImageData(left, top, w, h).data }
}

// Label small, bright regions. Area, color and distance all have to agree.
function ballSeed(ctx, center, scale) {
  const rgb = ctx.getImageData(Math.round(center.x), Math.round(center.y), 1, 1).data
  const light = (rgb[0] + 2 * rgb[1] + rgb[2]) / 4
  if (light < 140) throw new Error('밝은 공의 중심을 다시 선택하세요.')
  let area
  return (frame, predicted, range) => {
    const tile = windowAt(frame, predicted, range + Math.ceil(18 * scale))
    if (!tile) return null
    const { left, top, w, h, data } = tile
    const mask = new Uint8Array(w * h)
    const stack = new Int32Array(w * h)
    for (let p = 0; p < mask.length; p++) {
      const i = 4 * p
      const lum = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4
      if (
        lum >= light - 56 &&
        Math.abs(data[i] - rgb[0]) < 88 &&
        Math.abs(data[i + 1] - rgb[1]) < 88 &&
        Math.abs(data[i + 2] - rgb[2]) < 96
      )
        mask[p] = 1
    }
    let best = null,
      cost = Infinity,
      runnerUp = Infinity
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start]) continue
      let length = 1,
        count = 0,
        sx = 0,
        sy = 0,
        minX = w,
        maxX = -1,
        minY = h,
        maxY = -1
      stack[0] = start
      mask[start] = 0
      while (length) {
        const p = stack[--length],
          x = p % w,
          y = (p / w) | 0
        count++
        sx += x
        sy += y
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
        for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
          for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
            const k = j * w + i
            if (mask[k]) {
              mask[k] = 0
              stack[length++] = k
            }
          }
        }
      }
      const bw = maxX - minX + 1,
        bh = maxY - minY + 1
      // A diagonally blurred throw fills less of its box than a sharp ball.
      if (
        count < 3 ||
        Math.max(bw, bh) > Math.max(15, 32 * scale) ||
        Math.max(bw, bh) > 4 * Math.min(bw, bh) ||
        count / (bw * bh) < 0.3 ||
        minX === 0 ||
        maxX === w - 1 ||
        minY === 0 ||
        maxY === h - 1
      )
        continue
      const x = left + sx / count,
        y = top + sy / count
      const distance = Math.hypot(x - predicted.x, y - predicted.y)
      const ratio = area ? count / area : 1
      if (distance > range || ratio < 0.36 || ratio > 2.65) continue
      const penalty = distance + Math.abs(Math.log(ratio)) * 8 * scale
      if (penalty < cost) {
        runnerUp = cost
        cost = penalty
        best = { x, y, count }
      } else runnerUp = Math.min(runnerUp, penalty)
    }
    if (!best || runnerUp - cost < Math.max(1, 2 * scale)) return null
    area = area ? 0.65 * best.count + 0.35 * area : best.count
    return { x: best.x, y: best.y }
  }
}

// Search a small textured patch around the user-selected helmet or uniform.
// Comparing against both the first and the previous patch limits template drift.
function playerSeed(ctx, center, scale) {
  const step = Math.max(1, Math.round(2.8 * scale)),
    radius = 4 * step
  const seed = windowAt(ctx, center, radius)
  if (!seed || seed.w !== 2 * radius + 1 || seed.h !== 2 * radius + 1)
    throw new Error('화면 가장자리에서 떨어진 선수 표식을 선택하세요.')
  const samples = []
  let min = 255,
    max = 0
  for (let y = -radius; y <= radius; y += step) {
    for (let x = -radius; x <= radius; x += step) {
      const k = ((y + radius) * seed.w + x + radius) * 4
      const rgb = seed.data.slice(k, k + 3)
      const luma = (rgb[0] + 2 * rgb[1] + rgb[2]) / 4
      min = Math.min(min, luma)
      max = Math.max(max, luma)
      samples.push({ x, y, rgb, prev: rgb })
    }
  }
  if (max - min < 30) throw new Error('선수의 헬멧이나 유니폼처럼 주변과 구분되는 부분을 선택하세요.')
  return (frame, predicted, range) => {
    const tile = windowAt(frame, predicted, range + radius)
    if (!tile) return null
    const { left, top, w, h, data } = tile
    let best = Infinity,
      target = null
    function test(x, y) {
      if (x < radius || x + radius >= w || y < radius || y + radius >= h) return
      const dist = Math.hypot(x + left - predicted.x, y + top - predicted.y)
      if (dist > range) return
      let error = 0,
        darkest = 255,
        brightest = 0
      for (const p of samples) {
        const pos = ((y + p.y) * w + x + p.x) * 4
        const lum = (data[pos] + 2 * data[pos + 1] + data[pos + 2]) / 4
        darkest = Math.min(darkest, lum)
        brightest = Math.max(brightest, lum)
        for (let c = 0; c < 3; c++) {
          error += 0.45 * Math.abs(data[pos + c] - p.rgb[c]) + 0.55 * Math.abs(data[pos + c] - p.prev[c])
        }
      }
      // A small patch disappearing into the background can still have low mean error.
      if (brightest - darkest < Math.max(20, (max - min) * 0.2)) return
      const mae = error / (3 * samples.length)
      const cost = mae + (dist * 0.12) / scale
      if (mae < 43 && cost < best) {
        best = cost
        target = { x, y }
      }
    }
    const stride = Math.max(2, step)
    for (let y = radius; y < h - radius; y += stride) for (let x = radius; x < w - radius; x += stride) test(x, y)
    if (!target) return null
    const { x, y } = target
    for (let j = y - stride; j <= y + stride; j++) for (let i = x - stride; i <= x + stride; i++) test(i, j)
    for (const p of samples) {
      const pos = ((target.y + p.y) * w + target.x + p.x) * 4
      p.prev = data.slice(pos, pos + 3)
    }
    return { x: target.x + left, y: target.y + top }
  }
}

export async function sampleMotion({
  kind,
  x,
  y,
  startMs,
  seconds,
  fps,
  durationMs,
  frameAt,
  blocked,
  cancelled,
  progress
}) {
  if (
    !['ball', 'player'].includes(kind) ||
    ![x, y, startMs, durationMs].every(Number.isFinite) ||
    startMs < 0 ||
    startMs >= durationMs ||
    ![8, 24, 25, 30, 60].includes(fps) ||
    ![0.4, 1, 2].includes(seconds)
  ) {
    throw new Error('대상과 추적할 구간을 확인하세요.')
  }
  const points = []
  let find,
    width,
    height,
    scale,
    stopReason = '',
    pos = { x, y },
    dx = 0,
    dy = 0
  for (let i = 0; i <= Math.floor(fps * seconds); i++) {
    if (cancelled?.()) return null
    const ms = Math.round(startMs + (i * 1000) / fps)
    if (ms >= durationMs) {
      stopReason = '영상 끝'
      break
    }
    const ctx = await frameAt(ms)
    if (cancelled?.()) return null
    const reason = blocked?.(ctx, ms)
    if (reason) {
      stopReason = reason
      break
    }
    if (!i) {
      width = ctx.canvas.width
      height = ctx.canvas.height
      scale = clamp(width / 960, 0.5, 2)
      if (x < 0 || y < 0 || x >= width || y >= height) throw new Error('영상 안의 위치를 지정하세요.')
      find = (kind === 'ball' ? ballSeed : playerSeed)(ctx, pos, scale)
    }
    if (width !== ctx.canvas.width || height !== ctx.canvas.height) {
      stopReason = '영상 크기 변경'
      break
    }
    const predicted = { x: pos.x + dx, y: pos.y + dy }
    const range =
      i === 0
        ? Math.max(4, Math.ceil(7 * scale))
        : Math.ceil(scale * (i === 1 ? 46 : 26) * clamp(30 / fps, 0.8, 1.8))
    const hit = find(ctx, predicted, range)
    if (!hit) {
      stopReason = kind === 'ball' ? '공 구분 불가' : '선수 표식 구분 불가'
      break
    }
    if (i) {
      dx = 0.8 * (hit.x - pos.x) + 0.2 * dx
      dy = 0.8 * (hit.y - pos.y) + 0.2 * dy
    }
    pos = hit
    points.push({ ms, x: round(hit.x), y: round(hit.y) })
    progress?.(ctx, points)
  }
  if (points.length < 2) throw new Error((stopReason || '추적 불가') + ' · 시작 위치나 시각을 다시 선택하세요.')
  return { kind, width, height, fps, points, stopReason }
}
