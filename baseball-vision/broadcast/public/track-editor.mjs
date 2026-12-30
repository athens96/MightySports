import { sampleMotion } from './motion.mjs'
import { stamp } from './analysis.mjs'

const get = (id) => document.getElementById(id)

export function createTrackEditor({ frameAt, onClose }) {
  const canvas = get('targetFrame')
  const ctx = canvas.getContext('2d')
  const rate = get('trackRate'),
    length = get('trackLength'),
    kind = get('trackKind')
  const label = get('trackLabel')
  const run = get('trackRun'),
    keep = get('trackKeep'),
    demo = get('seedDemo'),
    cancel = get('trackCancel')
  const back = get('stepBack'),
    next = get('stepNext')
  const hint = (text) => {
    get('trackHint').textContent = text
  }
  let originalMs, startMs, durationMs, blocked, working, cancelled, seed, result
  let visible = false,
    stepOrigin,
    stepIndex
  const stepAt = (n) => Math.round(stepOrigin + (n * 1000) / Number(rate.value))
  function resetSteps(ms) {
    stepOrigin = ms
    stepIndex = 0
  }

  function controls(busy, sampling = false) {
    working = busy
    rate.disabled = length.disabled = kind.disabled = demo.disabled = busy
    run.disabled = busy || !seed
    keep.hidden = busy || !result
    back.disabled = busy || !!result || stepAt(stepIndex - 1) < 0
    next.disabled = busy || !!result || stepAt(stepIndex + 1) >= durationMs
    cancel.textContent = sampling ? '추적 중단' : '닫기'
    cancel.disabled = busy && !sampling
  }

  function draw(frame, points) {
    const src = frame.canvas
    if (canvas.width !== src.width || canvas.height !== src.height) {
      canvas.width = src.width
      canvas.height = src.height
    }
    ctx.drawImage(src, 0, 0)
    if (!points?.length) return
    const scale = Math.max(1, canvas.width / 720)
    ctx.lineWidth = scale * 2
    ctx.strokeStyle = '#ffdf63'
    ctx.fillStyle = '#fff'
    ctx.shadowColor = '#051722'
    ctx.shadowBlur = 3
    ctx.beginPath()
    for (const p of points) ctx.lineTo(p.x, p.y)
    ctx.stroke()
    for (const p of points) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, scale * 1.7, 0, Math.PI * 2)
      ctx.fill()
    }
    const last = points.at(-1)
    ctx.beginPath()
    ctx.arc(last.x, last.y, scale * 11, 0, Math.PI * 2)
    ctx.stroke()
    ctx.shadowBlur = 0
    get('targetInfo').textContent = stamp(last.ms) + ' · (' + last.x + ', ' + last.y + ') px'
  }

  async function position(ms, point) {
    controls(true)
    result = seed = null
    try {
      const frame = await frameAt(ms)
      startMs = ms
      seed = point
      draw(frame, point ? [{ ...point, ms }] : [])
      if (point) hint('시작점이 지정됐습니다. 추적 실행 후 경로가 맞는지 확인하세요.')
      else {
        get('targetInfo').textContent = stamp(ms) + ' · 위치 미지정'
        hint('밝은 공의 중심이나 선수의 헬멧을 누르세요. 이전·다음 표본으로 시작 시각을 조정할 수 있습니다.')
      }
    } catch (error) {
      resetSteps(startMs)
      hint(error.message)
    } finally {
      controls(false)
    }
  }

  function step(direction) {
    if (working || result) return
    const ms = stepAt(stepIndex + direction)
    if (ms < 0 || ms >= durationMs) return
    stepIndex += direction
    position(ms, null)
  }
  back.onclick = () => step(-1)
  next.onclick = () => step(1)

  async function close(path) {
    if (working || !visible) return
    controls(true)
    try {
      await frameAt(originalMs)
    } catch {
      // A video can become unavailable before the editor closes. Preserve accepted points.
    } finally {
      visible = false
      canvas.hidden = get('tracker').hidden = true
      get('video').hidden = get('controls').hidden = false
      canvas.width = canvas.height = 1
      seed = result = blocked = null
      controls(false)
      onClose(path)
    }
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (working || !visible || event.button !== 0 || result) return
    const rect = canvas.getBoundingClientRect()
    const x = Math.round(((event.clientX - rect.left) / rect.width) * canvas.width)
    const y = Math.round(((event.clientY - rect.top) / rect.height) * canvas.height)
    if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) position(startMs, { x, y })
  })
  for (const control of [kind, rate, length]) {
    control.onchange = () => {
      if (working) return
      if (control === rate) resetSteps(startMs)
      run.textContent = '추적 실행'
      position(startMs, control === kind ? null : seed)
    }
  }
  demo.onclick = () => {
    if (working) return
    // Only the seed location is known. All following points come from decoded frames.
    kind.value = 'ball'
    rate.value = '8'
    length.value = '1'
    run.textContent = '추적 실행'
    resetSteps(4250)
    position(4250, { x: Math.round((canvas.width * 479) / 960), y: Math.round((canvas.height * 352) / 540) })
  }
  run.onclick = async () => {
    if (working || !seed) return
    if (result) {
      run.textContent = '추적 실행'
      return position(startMs, null)
    }
    cancelled = false
    controls(true, true)
    try {
      result = await sampleMotion({
        ...seed,
        kind: kind.value,
        startMs,
        durationMs,
        fps: Number(rate.value),
        seconds: Number(length.value),
        frameAt,
        blocked,
        cancelled: () => cancelled,
        progress(frame, points) {
          draw(frame, points)
          hint('추적 중 · ' + points.length + '개 위치')
        }
      })
      if (result) {
        const { points, stopReason } = result
        hint(
          points.length +
            '개 위치 · ' +
            stamp(points[0].ms) +
            ' ~ ' +
            stamp(points.at(-1).ms) +
            (stopReason ? ' · ' + stopReason : '') +
            ' · 경로가 맞으면 좌표 기록을 누르세요.'
        )
        run.textContent = '다시 지정'
      } else {
        await position(startMs, seed)
        hint('추적을 중단했습니다. 좌표는 저장되지 않았습니다.')
      }
    } catch (error) {
      await position(startMs, seed)
      hint(error.message)
    } finally {
      controls(false)
    }
  }
  keep.onclick = () => {
    if (result) close({ ...result, label: label.value.trim() })
  }
  cancel.onclick = () => {
    if (working) cancelled = true
    else close(null)
  }
  return {
    open({ at, duration, example, check }) {
      visible = true
      cancelled = false
      originalMs = startMs = at
      resetSteps(at)
      durationMs = duration
      blocked = check
      label.value = ''
      kind.value = 'ball'
      rate.value = example ? '8' : '30'
      length.value = '1'
      run.textContent = '추적 실행'
      demo.hidden = !example
      get('video').hidden = get('controls').hidden = true
      canvas.hidden = get('tracker').hidden = false
      return position(at, null)
    }
  }
}
