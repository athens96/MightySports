// A loopback request carries one observation. A slow tennis capture may
// add a bounded pair of recent pictures for the ball detector only.
import {recordingFor} from './court-scenes.mjs'
import { regionPixels } from './court-region.mjs'
import {currentFrame} from './court-schema.mjs'

const seconds = () => performance.now() / 1000
const round = (t) => Math.round(t * 1e4) / 1e4

export function imageSize(w, h, mode) {
  if (!(w > 0 && h > 0)) throw Error('영상 크기를 확인하세요.')
  const longest = { fast: 1280, auto: 2048, detail: 2880 }[mode] || 2048
  const factor = Math.min(1, longest / Math.max(w, h), Math.sqrt(4450000 / (w * h)))
  return [Math.round(w * factor), Math.round(h * factor)]
}
export function alignOverlay(w, h, vw, vh) {
  const r = Math.min(w / vw, h / vh)
  const width = vw * r,
    height = vh * r
  return { x: (w - width) / 2, y: (h - height) / 2, width, height }
}
export function relativePoint(rect, x, y) {
  const u = (x - rect.left) / rect.width,
    v = (y - rect.top) / rect.height
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null
}
export function shirtAt(canvas, [u, v]) {
  const { width: w, height: h } = canvas
  const k = Math.min(w, h, Math.max(3, Math.round(h / 240)))
  const x = Math.max(0, Math.min(w - k, Math.round(u * w - k / 2)))
  const y = Math.max(0, Math.min(h - k, Math.round(v * h - k / 2)))
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x, y, k, k)
  return (
    '#' +
    [0, 1, 2]
      .map((i) =>
        Array.from({ length: k * k }, (_, j) => data[4 * j + i])
          .sort((a, b) => a - b)
          [Math.floor((k * k) / 2)].toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}
export function* sampleTimes(start, end, fps) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    !(start >= 0 && end > start && end <= 86400 && fps >= 2 && fps <= 60)
  )
    throw Error('영상 시작·종료 시각과 표본 속도를 확인하세요.')
  for (let i = 0; i < 220000; i++) {
    const t = round(start + i / fps)
    if (t >= end - 0.00001) return
    yield t
  }
  if (start + 220000 / fps < end) throw Error('한 회차 표본 수를 넘었습니다. 남은 시간은 새 구간으로 분석하세요.')
}

export function grabClient(send = fetch) {
  const histories = new Set()
  async function request(path, headers, body, signal) {
    const reply = await send('/studio/court/' + path, {
      method: 'POST',
      headers: { 'X-Court-Local': '1', ...headers },
      body,
      signal,
      mode: 'same-origin',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      keepalive: path.endsWith('/stop')
    })
    let payload
    try {
      payload = await reply.json()
    } catch {
      throw Error('로컬 분석기 응답을 읽을 수 없습니다. 서버가 실행 중인지 확인하세요.')
    }
    if (!reply.ok) throw Error(payload.error || '분석 엔진을 확인하세요.')
    return payload
  }
  return {
    start: async (config, signal) => {
      const value = await request(
        'start',
        { 'X-Options': encodeURIComponent(JSON.stringify(config)) },
        null,
        signal
      )
      if (!/^[a-f0-9]{24}$/.test(value.id)) throw Error('분석 번호가 유효하지 않습니다.')
      if (config.sport === 'tennis' && value.tennisHistory === true) histories.add(value.id)
      return value.id
    },
    supportsHistory: (key) => histories.has(key),
    frame: (key, t, data, signal, history) => {
      const headers = { 'Content-Type': 'image/jpeg', 'X-Time': String(t) }
      if (histories.has(key) && history?.size && data.size + history.size <= 4 * 1024 * 1024) {
        headers['X-Tennis-History'] = String(history.size)
        headers['Content-Type'] = 'application/octet-stream'
        data = new Blob([data, history], { type: headers['Content-Type'] })
      }
      return request(key + '/frame', headers, data, signal)
    },
    reference: (key, data, signal) => request(key + '/reference', { 'Content-Type': 'image/jpeg' }, data, signal),
    stop: (key) => {
      histories.delete(key)
      return request(key + '/stop', {})
    }
  }
}

function delay(duration, signal) {
  return new Promise((resolve) => {
    const id = setTimeout(done, duration)
    function done() {
      signal?.removeEventListener('abort', done)
      clearTimeout(id)
      resolve()
    }
    signal?.addEventListener('abort', done, { once: true })
  })
}
// A resize, a closed capture or a failed auxiliary encoder must never
// discard the current picture, which is sufficient for a single-frame read.
async function recentPair(recent, t) {
  try {
    return await recent(t)
  } catch {
    return null
  }
}

export async function streamFrames({
  client = grabClient(),
  source,
  config,
  start = 0,
  end = 0,
  signal,
  now = seconds,
  onSample,
  onClock,
  recent,
  paused = () => false,
  onKey
}) {
  let key
  try {
    if (signal?.aborted) return
    key = await client.start(config, signal)
    onKey?.(key)
    const file = source.type === 'file'
    const slots = file ? sampleTimes(start, end, config.fps) : null
    if (!file && source.reference && config.anchors?.length) {
      const guide = await source.encode(source.reference, config.mode)
      if (signal?.aborted) return
      await client.reference(key, guide, signal)
    }
    const useHistory = Boolean(!file && recent && config.sport === 'tennis' && client.supportsHistory?.(key))
    const baseline = now()
    onClock?.(baseline, useHistory)
    let last = null
    while (!signal?.aborted) {
      while (paused() && !signal?.aborted) await delay(80, signal)
      if (signal?.aborted) return
      const t = file ? slots.next().value : last === null ? 0 : round(now() - baseline)
      if (t === undefined) return
      if (!file && last != null && t - last < 1 / config.fps - 1e-5) {
        await delay(Math.max(2, (1 / config.fps - t + last) * 1000), signal)
        continue
      }
      // Snapshot both buffers before waiting for either JPEG encoder.
      const current = source.grab(t, config.mode, signal, file ? last : null)
      const past = useHistory && last != null && t - last > 0.065 && t - last <= 0.55 ? recentPair(recent, t) : null
      const [data, history] = await Promise.all([current, past])
      if (signal?.aborted) return
      const sampled = file && Number.isFinite(source.sourceTime) ? round(Math.max(start, source.sourceTime)) : t
      if (file && (sampled >= end - 0.00001 || (last != null && sampled <= last))) continue
      const result = await client.frame(key, sampled, data, signal, history)
      if (signal?.aborted) return
      await onSample(result)
      last = sampled
    }
  } catch (err) {
    if (!signal?.aborted) throw err
  } finally {
    if (key != null) await client.stop(key).catch(() => {})
    onKey?.(null)
  }
}

function until(video, event, signal, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(
      () => finish(new Error('영상 응답이 지연됩니다. 브라우저에서 재생 가능한 파일인지 확인하세요.')),
      timeout
    )
    function finish(err) {
      clearTimeout(id)
      video.removeEventListener(event, done)
      video.removeEventListener('error', fail)
      signal?.removeEventListener('abort', abort)
      if (err) reject(err)
      else resolve()
    }
    const fail = () => finish(new Error('영상을 읽지 못했습니다. H.264 MP4 파일 또는 중계 창 연결을 이용하세요.'))
    const done = () => finish()
    const abort = () => finish(new DOMException('분석 중단', 'AbortError'))
    video.addEventListener(event, done, { once: true })
    video.addEventListener('error', fail, { once: true })
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  })
}

export class Reader {
  constructor(video, canvas) {
    this.video = video
    this.canvas = canvas
    this.type = null
    this.url = null
    this.reference = null
    this.fullPreview = this.region = null
    this.sourceTime = null
  }
  file(blob) {
    return this.loadMovie(blob, null)
  }
  // Local examples can start playing while the rest arrives via HTTP range requests.
  recording(sport, signal, angle, embedded = null) {
    const scene = recordingFor(sport, angle)
    const open = this.loadMovie(embedded, embedded ? null : './court-' + scene.id + '.mp4', signal)
    this.recordingScene = scene
    this.recordingSport = sport
    return open
  }
  async loadMovie(blob, path, signal) {
    this.stop()
    this.type = 'file'
    const v = this.video
    this.blob = blob
    v.muted = true
    v.playsInline = true
    if (blob) this.url = URL.createObjectURL(blob)
    const ready = until(v, 'loadeddata', signal)
    v.src = path || this.url
    v.load()
    await ready
    if (!Number.isFinite(v.duration) || v.duration <= 0) throw Error('영상의 재생 시간을 읽을 수 없습니다.')
    // loadeddata can precede presentation, especially when the element is reused.
    if (!path || v.currentTime > .001) await this.seek(0, signal, true)
    return v.duration
  }
  get capturePending() {
    return !!this.capture && !this.type
  }
  async screen(ended, sound = { audio: false }) {
    const devices = this.video.ownerDocument.defaultView.navigator.mediaDevices
    if (!devices?.getDisplayMedia) throw Error('이 브라우저에서는 중계 창을 연결할 수 없습니다.')
    this.stop()
    this.capture = new AbortController()
    const { signal } = this.capture
    const v = this.video
    try {
      const capture = await devices.getDisplayMedia({ video: true, audio: false, ...sound })
      if (signal.aborted) {
        for (const track of capture.getTracks()) track.stop()
        return
      }
      this.type = 'screen'
      v.muted = true
      v.playsInline = true
      v.srcObject = capture
      const track = capture.getVideoTracks()[0]
      if (!track || track.readyState === 'ended') throw Error('중계 창 연결이 종료되었습니다.')
      track.addEventListener('ended', () => {
        if (!signal.aborted) ended()
      }, { once: true })
      await Promise.all([until(v, 'loadeddata', signal), Promise.resolve().then(() => v.play())])
    } catch (e) {
      if (signal.aborted) return
      this.stop()
      throw e
    }
  }
  async seek(time, signal, force = false) {
    if (this.type !== 'file') return
    const v = this.video
    const t = clampTime(time, v.duration)
    v.pause()
    if (!force && !v.seeking && Math.abs(v.currentTime - t) < 0.0001 && v.readyState >= 2) return
    const ready = until(v, 'seeked', signal)
    v.currentTime = t
    await ready
    if (v.readyState < 2) await until(v, 'loadeddata', signal)
  }
  copy(mode = 'auto', v = this.video, region = v === this.video && this.type === 'screen' ? this.region : null) {
    const c = this.canvas
    const rect = regionPixels(
      v.displayWidth || v.videoWidth || v.width,
      v.displayHeight || v.videoHeight || v.height,
      region
    )
    const [w, h] = imageSize(rect[2], rect[3], mode)
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
    }
    const ctx = c.getContext('2d', { willReadFrequently: true })
    ctx.clearRect?.(0, 0, w, h)
    if (region) ctx.drawImage(v, ...rect, 0, 0, w, h)
    else ctx.drawImage(v, 0, 0, w, h)
    return c
  }
  freeze() {
    if (this.type !== 'screen') return
    const f = this.video.ownerDocument.createElement('canvas')
    const c = this.copy('detail', this.video, null)
    f.width = c.width
    f.height = c.height
    f.getContext('2d').drawImage(c, 0, 0)
    this.fullPreview = f
    return this.setRegion(this.region)
  }
  setRegion(region) {
    const picture = this.fullPreview
    if (!picture || this.type !== 'screen') return
    this.region = region
    if (!region) return (this.reference = picture)
    const f = this.video.ownerDocument.createElement('canvas')
    const rect = regionPixels(picture.width, picture.height, region)
    f.width = rect[2]
    f.height = rect[3]
    f.getContext('2d').drawImage(picture, ...rect, 0, 0, f.width, f.height)
    this.reference = f
    return f
  }
  async grab(t, mode, signal, last = null) {
    await this.seek(t, signal)
    const Frame = this.type === 'file' ? this.video.ownerDocument?.defaultView?.VideoFrame : null
    this.sourceTime = null
    let frame
    try {
      if (Frame) {
        try {
          frame = new Frame(this.video)
        } catch (e) {
          if (e.name !== 'InvalidStateError') throw e
          await delay(16, signal)
          if (signal?.aborted || this.type !== 'file') throw e
          await this.seek(t, signal, true)
          frame = new Frame(this.video)
        }
        if (Number.isFinite(frame.timestamp)) this.sourceTime = round(frame.timestamp / 1e6)
        if (last != null && this.sourceTime != null && this.sourceTime <= last) return null
      }
      return this.encode(frame || this.video, mode)
    } finally {
      frame?.close()
    }
  }
  encode(source, mode) {
    const c = this.copy(mode, source)
    return new Promise((resolve, reject) =>
      c.toBlob(
        (blob) => (blob ? resolve(blob) : reject(Error('영상 표본을 만들지 못했습니다.'))),
        'image/jpeg',
        mode === 'detail' ? 0.95 : 0.91
      )
    )
  }
  stop() {
    this.capture?.abort()
    this.capture = null
    const v = this.video
    for (const tr of v.srcObject?.getTracks?.() || []) tr.stop()
    v.pause()
    v.srcObject = null
    v.removeAttribute('src')
    v.load()
    if (this.url) URL.revokeObjectURL(this.url)
    this.blob = null
    this.recordingScene = this.recordingSport = this.url = this.type = this.reference = this.sourceTime = null
    this.fullPreview = this.region = null
    this.canvas.width = this.canvas.height = 0
  }
}
function clampTime(t, duration) {
  return Math.min(Math.max(0, t), Math.max(0, duration - 0.0001))
}


// Use only observations already visible on the delayed picture. The
// configured sample target, inference throughput and display refresh rate
// are different quantities. Old sessions and pause gaps do not contribute.
export function captureHealth({ frames, config, at, clock, synced, since = 0, stalled }) {
  const index = currentFrame(frames, at)
  const frame = frames[index]
  const target = `목표 ${config.fps}장/초`
  const waiting = { source: target, label: '', sample: '속도 측정 중', detail: '연결한 중계 창을 분석하고 있습니다.' }
  if (!frame || frame.t < since) return waiting
  if (stalled === 'video') {
    return { ...waiting, label: '영상 대기', sample: '영상 대기', detail: '연결한 중계 창의 다음 장면을 기다립니다.' }
  }
  if (stalled === 'analysis' || clock - frames.at(-1).t > 1.12) {
    return {
      ...waiting,
      label: '응답 대기',
      sample: '응답 대기',
      detail: '최근 위치를 영상에서 지웠습니다. 분석이 따라오면 다시 표시합니다.'
    }
  }
  let start = index,
    ball = frame.ball ? 1 : 0
  while (start > 0) {
    const p = frames[start - 1]
    if (p.t < since || p.t < at - 3.00001 || frames[start].t - p.t > 1.12 || p.scene !== frame.scene) break
    if (p.ball) ball++
    start--
  }
  const span = frame.t - frames[start].t
  const rate = span >= 1 && index - start >= 2 ? (index - start) / span : 0
  const source = rate ? `${rate.toFixed(1)}장/초` : waiting.sample
  const display = synced ? `표시 지연 약 ${Math.max(0, clock - at).toFixed(1)}초` : '원본 실시간'
  const sample = `선수 ${frame.players.length}명 · 공 ${ball}/${index - start + 1}장`
  let detail = `${source} · ${target} · ${display} · ${sample}`
  let label = ''
  if (frame.status === 'cut') label = '코트 확인 중'
  else if (frame.status === 'off') label = '경기 대기'
  else if (config.sport === 'tennis' && span >= 2 && frame.players.length && ball * 4 < index - start + 1) {
    label = '공 확인 중'
    detail += '. 공이 작거나 흐리면 원본 경기 영상을 더 크게, 선명하게 재생해 보세요.'
  } else if (span >= 2 && rate && rate < config.fps * 0.7) {
    label = '목표보다 느림'
    detail +=
      config.mode === 'fast'
        ? '. 전체 구간을 복기하려면 녹화 파일을 이용하세요.'
        : '. 다음 연결에서 처리 방식을 ‘빠르게’로 바꿔 보세요.'
  }
  return { source, label, sample, detail, display }
}

// A live source keeps moving while inference runs. Keep a bounded local
// presentation queue, independent from the JPEG sent to the analyzer. No
// pictures enter the recording. Pausing releases every backing canvas.
export function courtStream({ doc, reader, shown, fps, smooth, paint }) {
  const win = doc.defaultView
  const time = () => win.performance.now() / 1000
  const file = reader.type === 'file'
  const video = reader.video || doc.getElementById?.('video')
  const pool = []
  let withHistory = false, detection = false, paused = false
  let strip, watchdog
  let startTime, request, latest, previous, arrived, duration, seen, delivered
  let closed = false,
    lag = 0.18,
    cursor,
    painted = 0,
    resumeFrom = 0
  function blit(dst, source) {
    const region = !file && source === video ? reader.region : null
    const rect = regionPixels(source.videoWidth || source.width, source.videoHeight || source.height, region)
    const [, , w, h] = rect
    if (!w || !h) return false
    const scale = Math.min(1, 1280 / w, 720 / h)
    const width = Math.max(1, Math.round(scale * w)),
      height = Math.max(1, Math.round(scale * h))
    if (dst.width !== width || dst.height !== height) {
      dst.width = width
      dst.height = height
    }
    const ctx = dst.getContext('2d')
    if (!ctx) return false
    if (region) ctx.drawImage(source, ...rect, 0, 0, width, height)
    else ctx.drawImage(source, 0, 0, width, height)
    return true
  }
  function recent(t) {
    if (closed || !withHistory || pool.length < 2) return null
    // Choose genuinely earlier exposures about one and two 25 Hz frames
    // behind the analysis sample. The queue contains only the selected crop.
    const nearest = (age, before) => {
      let best, error = 0.032
      for (const row of pool) {
        const delta = Math.abs(t - row.t - age)
        if (before - row.t >= 0.016 && delta < error) {
          best = row
          error = delta
        }
      }
      return best
    }
    const prev = nearest(0.04, t)
    const older = prev && nearest(0.08, prev.t)
    if (!older) return null
    const { width, height } = prev.canvas
    if (Math.min(width, height) < 90 || older.canvas.width !== width || older.canvas.height !== height) return null
    const [, , w, h] = regionPixels(video.videoWidth, video.videoHeight, reader.region)
    if (!w || !h || Math.abs(width * h - height * w) > Math.max(w, h)) return null
    strip ??= doc.createElement('canvas')
    if (strip.width !== width || strip.height !== height * 2) {
      strip.width = width
      strip.height = height * 2
    }
    const ctx = strip.getContext('2d')
    if (!ctx || !strip.toBlob) return null
    ctx.drawImage(prev.canvas, 0, 0)
    ctx.drawImage(older.canvas, 0, height)
    return new Promise((resolve) => strip.toBlob(resolve, 'image/jpeg', 0.91))
  }
  function hidePicture() {
    seen = delivered = cursor = null
    shown.hidden = true
    shown.width = shown.height = 0
  }
  function clear() {
    if (watchdog != null) win.clearTimeout(watchdog)
    watchdog = null
    if (request != null) win.cancelAnimationFrame(request)
    request = null
    for (const { canvas } of pool) canvas.width = canvas.height = 0
    pool.length = 0
    if (strip) strip.width = strip.height = 0
    strip = null
    hidePicture()
  }
  function schedule() {
    if (!closed && !paused && request == null) request = win.requestAnimationFrame(tick)
  }
  const videoStalled = (clock) => pool.length > 0 && clock - pool.at(-1).t > 0.22
  function tick() {
    request = null
    const buffered = file ? smooth() : detection
    if (closed || (!buffered && !withHistory)) {
      clear()
      return
    }
    const now = time()
    if (file) {
      const progress = Math.min(1, Math.max(0, (now - arrived) / duration))
      const at = previous + (latest - previous) * progress
      paint({ at, latest, synced: !shown.hidden })
      if (progress < 1) schedule()
      return
    }
    const clock = now - startTime
    const staleAt = Math.max(0.74, lag + 0.17)
    if (buffered && latest != null && clock - latest > staleAt) {
      // On a stalled connection show live video without stale boxes.
      clear()
      resumeFrom = latest
      paint({ at: latest, latest, synced: false, stalled:'analysis' })
      return
    }
    // At low sample rates prefer fewer pictures to a larger memory budget.
    const spacing = buffered ? Math.max(1 / 30, lag / 16) : 1 / 30
    if (
      video?.readyState >= 2 &&
      (!pool.length || clock - pool.at(-1).t >= spacing - 0.0002) &&
      (!pool.length || video.currentTime !== pool.at(-1).clock)
    ) {
      const limit = buffered ? 19 : 5
      while (pool.length > limit) {
        const { canvas } = pool.shift()
        canvas.width = canvas.height = 0
      }
      const entry = pool.length >= limit ? pool.shift() : { canvas: doc.createElement('canvas') }
      if (blit(entry.canvas, video)) pool.push({ canvas: entry.canvas, clock: video.currentTime, t: clock })
    }
    if (!buffered) {
      shown.hidden = true
      seen = delivered = cursor = null
      schedule()
      return
    }
    if (latest != null && pool.length) {
      // Pin the picture and its annotations together while a sporadically
      // late sample is in flight. A recycled canvas must never advance the
      // timestamp of a picture already copied to the display.
      const stalled = videoStalled(clock)
      const interpolate = smooth()
      const target = interpolate ? Math.min(clock - lag, latest + 0.029) : latest
      const step = Math.min(0.08, Math.max(0, clock - painted))
      cursor = !interpolate || cursor == null ? target : Math.max(cursor, Math.min(target, cursor + 1.18 * step))
      painted = clock
      const picture = pool.findLast((p) => p.t <= cursor + 0.0001)
      if (
        !stalled &&
        picture &&
        picture.t >= resumeFrom &&
        (seen == null || picture.t > seen) &&
        blit(shown, picture.canvas)
      ) {
        seen = picture.t
        shown.hidden = false
      }
      if (stalled || (seen != null && clock - seen > 1.12)) {
        shown.hidden = true
        seen = cursor = null
        if (delivered != null) {
          delivered = null
          resumeFrom = latest
          paint({ at: latest, latest, synced: false, stalled:stalled?'video':'analysis' })
        }
      } else if (seen != null && !shown.hidden) {
        const at = Math.min(latest, seen)
        if (at >= 0 && (delivered == null || at - delivered > 0.00001)) {
          delivered = at
          paint({ at, latest, synced: true })
        }
      }
    }
    schedule()
  }
  return {
    recent,
    setDetection(enabled) {
      if (file || closed || detection === enabled) return false
      detection = enabled
      // Keep only the short history used by the tennis model across a switch.
      if (withHistory) {
        if (watchdog != null) win.clearTimeout(watchdog)
        watchdog = null
        while (pool.length > 5) {
          const { canvas } = pool.shift()
          canvas.width = canvas.height = 0
        }
        hidePicture()
      } else clear()
      resumeFrom = latest ?? 0
      if (startTime != null && (detection || withHistory)) schedule()
      return true
    },
    start(baseline, bufferTennis = false) {
      startTime = baseline
      withHistory = !file && bufferTennis
      if (!file) hidePicture()
      if (!file && (detection || withHistory)) schedule()
    },
    sample(t) {
      if (closed) return
      paused = false
      const now = time()
      const dt = latest == null ? 1 / fps : t - latest
      const gap = now - arrived
      previous = latest
      latest = t
      arrived = now
      if (file) {
        // The reader immediately seeks to the next analysis sample. Retain
        // the just-measured picture rather than drawing over the new one.
        const synced = reader.canvas && blit(shown, reader.canvas)
        shown.hidden = !synced
        duration = Math.min(0.42, gap, dt * 4)
        if (previous != null && smooth() && dt > 0 && dt <= 0.34 && duration > 0.021) {
          paint({ at: previous, latest, synced })
          schedule()
          return
        }
        if (request != null) win.cancelAnimationFrame(request)
        request = null
        paint({ at: t, latest, synced })
      } else if (detection) {
        // A sample is useful until the next response arrives. Adapt to the
        // full interval (transfer, analysis and sampling), catching a burst
        // faster than we give back the delay. Keep a bounded rolling buffer.
        const age = now - startTime - t
        const period = previous == null ? Math.max(dt, age) : dt
        const desired = Math.max(0.08, Math.min(0.9, age + Math.min(period, 0.5) + 0.014))
        if (previous == null) lag = desired
        else {
          const gain = lag - desired > 0.1 ? 0.036 : 0.005
          lag += Math.min(0.045, Math.max(-gain, (desired - lag) * 0.5))
        }
        schedule()
        if (videoStalled(now - startTime)) {
          // Some shared tabs deliver new pixels while the media clock is
          // stationary. Keep the analysis moving, but do not pin stale
          // annotations to an image whose timestamp we cannot verify.
          shown.hidden = true
          seen = cursor = delivered = null
          resumeFrom = t
          paint({ at: t, latest, synced: false, stalled: 'video' })
        } else if (previous == null || !pool.length) {
          resumeFrom = t
          paint({ at: t, latest, synced: false })
        }
      } else {
        if (withHistory) schedule()
        // A stalled analyzer still needs a status update in native playback,
        // which has no presentation loop.
        if (watchdog != null) win.clearTimeout(watchdog)
        watchdog = win.setTimeout?.(() => {
          watchdog = null
          paint({ at: t, latest, synced: false, stalled: 'analysis' })
        }, Math.max(0, 1120 - (now - startTime - t) * 1000))
        paint({ at: t, latest, synced: false })
      }
    },
    pause() {
      paused = true
      clear()
      latest = previous = null
    },
    stop() {
      closed = true
      clear()
    }
  }
}
