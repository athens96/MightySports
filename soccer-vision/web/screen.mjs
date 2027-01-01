import { atPlayhead, frameIndex } from './match.mjs'
import { compatibleBoxes, motionBreak } from './motion.mjs'

// Only a user gesture in the local application can request a source. The
// preview stays in this document until the user also starts the recording.
export function dimensions(w, h) {
  const ratio = Math.min(1, 1280 / w, 800 / h)
  const size = [w, h].map((v) => 2 * Math.floor((v * ratio) / 2))
  if (!size.every((v) => Number.isFinite(v) && v >= 96))
    throw Error('영상 영역이 너무 작습니다. 중계 화면을 크게 열어 주세요.')
  return size
}

export function selection(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])]
}
const whole = [0, 0, 1, 1]
const local = { 'X-Soccer-Local': '1' }
export async function chooseShare(video, devices = navigator.mediaDevices, sound = { audio: false }, signal) {
  if (!devices?.getDisplayMedia) throw Error('중계 창 연결을 지원하는 브라우저에서 로컬 주소를 열어 주세요.')
  let stream
  try {
    stream = await devices.getDisplayMedia({
      video: true,
      ...sound,
      selfBrowserSurface: 'exclude',
      monitorTypeSurfaces: 'exclude'
    })
    signal?.throwIfAborted()
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    const cancel = () => { video.srcObject = null }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      await video.play()
      signal?.throwIfAborted()
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
    if (stream.getVideoTracks()[0]?.readyState === 'ended') throw Error('ended')
    return new ScreenSource(stream, video)
  } catch (err) {
    if (stream) {
      for (const track of stream.getTracks()) track.stop()
      video.srcObject = null
    }
    if (err.name === 'NotAllowedError') throw Error('화면 선택을 취소했거나 연결이 허용되지 않았습니다.')
    throw Error('화면을 열 수 없습니다. 선택한 탭과 브라우저의 연결 상태를 확인하세요.')
  }
}

export class ScreenSource {
  constructor(stream, video) {
    this.stream = stream
    this.video = video
    this.track = stream.getVideoTracks()[0]
    this.rect = whole
    this.alive = true
    this.recent = new Map()
    this.last = -1
    this.control=0
    this.halted=false
    this.viewAt = null
    this.track.addEventListener('ended', () => this.end(), { once: true })
  }
  // Encoding, heartbeat and frame requests can all be in flight while
  // the viewer changes the capture state. Honour the latest control.
  get paused() { return this.halted }
  set paused(value) {
    this.halted=!!value
    this.control++
  }
  end(message = '') {
    if (!this.alive) return
    const done = this.onEnd
    this.release()
    done?.(message)
  }
  release() {
    if (!this.alive) return
    this.alive = false
    clearInterval(this.timer)
    clearInterval(this.ping)
    for (const track of this.stream.getTracks()) track.stop()
    if (this.viewport) {
      this.track.removeEventListener('mute', this.syncVisibility)
      this.track.removeEventListener('unmute', this.syncVisibility)
      this.viewport.hidden = true
      this.video.remove()
      this.viewport = null
    }
    this.video.srcObject = null
    this.stopFilm()
    this.recent.clear()
    if (this.canvas) this.canvas.width = 0
  }
  // Keep a single muted decoder for playback and sampling. The crop is
  // relative to the source, so it follows window and monitor resizes.
  mount(viewport) {
    const { video, track, rect: [x, y, w, h] } = this
    viewport.hidden = true
    this.viewport = viewport
    video.disablePictureInPicture = true
    video.disableRemotePlayback = true
    Object.assign(video.style, {
      width: 100 / w + '%',
      height: 100 / h + '%',
      left: -100 * x / w + '%',
      top: -100 * y / h + '%'
    })
    this.syncVisibility = () => { video.hidden = track.muted }
    track.addEventListener('mute', this.syncVisibility)
    track.addEventListener('unmute', this.syncVisibility)
    this.syncVisibility()
    viewport.replaceChildren(video)
  }
  displayLive(enabled) {
    if (!this.viewport) return
    if (enabled) {
      this.stopFilm()
      this.seeking = null
    }
    this.viewport.hidden = !enabled
  }
  crop(rect = whole) {
    if (
      !rect.every(Number.isFinite) ||
      rect[0] < 0 ||
      rect[1] < 0 ||
      rect[0] + rect[2] > 1.00001 ||
      rect[1] + rect[3] > 1.00001
    )
      throw Error('영상 안쪽을 선택하세요.')
    const size = dimensions(this.video.videoWidth * rect[2], this.video.videoHeight * rect[3])
    this.rect = rect
    return size
  }
  async start(request, cfg, onEnd) {
    if (!this.alive) throw Error('연결이 끝났습니다. 탭을 다시 선택하세요.')
    const canvas = this.video.ownerDocument.createElement('canvas')
    const [width, height] = this.crop(this.rect)
    canvas.width = width
    canvas.height = height
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false })
    const response = await request('/api/screen', {
      method: 'POST',
      headers: {
        ...local,
        'X-Width': String(width),
        'X-Height': String(height),
        'X-Options': encodeURIComponent(JSON.stringify(cfg))
      }
    })
    this.id = response.id
    this.fps = response.fps
    this.request = request
    this.url = '/api/current/' + this.id + '/'
    if (!this.alive) {
      await request(this.url + 'stop', { method: 'POST', headers: local })
      throw Error('분석을 시작하기 전에 중계 창 연결이 끝났습니다.')
    }
    this.onEnd = onEnd
    this.begin = performance.now()
    this.timer = setInterval(() => this.sample(), Math.round(350 / this.fps))
    this.ping = setInterval(() => this.heartbeat(), 7000)
    this.sample()
    return this.id
  }
  cursor() {
    return Math.min(
      28800 * this.fps - 1,
      Math.max(0, Math.floor(((performance.now() - this.begin) * this.fps) / 1000))
    )
  }
  async heartbeat() {
    if (!this.alive) return
    const version=this.control
    try {
      const res = await this.request(this.url + 'heartbeat', { method: 'POST', headers: local })
      if (!this.alive) return
      if (res.phase === 'stopping') return this.release()
      if (this.control===version && this.paused!==(res.phase==='paused')) this.paused=res.phase==='paused'
    } catch {
      if (this.control===version) this.end('분석 서버 연결이 끊겨 수집을 멈췄습니다.')
    }
  }
  async sample() {
    if (this.pending || this.paused || !this.alive || this.video.readyState < 2 || this.track.muted) return
    const tick = this.cursor()
    if (tick <= this.last) return
    if (tick >= 28800 * this.fps - 1) return this.end('중계 입력의 최대 분석 시간에 도달했습니다.')
    this.pending = true
    const version=this.control
    const v = this.video
    const [x, y, w, h] = this.rect
    try {
      this.ctx.drawImage(
        v,
        x * v.videoWidth,
        y * v.videoHeight,
        w * v.videoWidth,
        h * v.videoHeight,
        0,
        0,
        this.canvas.width,
        this.canvas.height
      )
      const blob = await new Promise((resolve) => this.canvas.toBlob(resolve, 'image/jpeg', 0.96))
      if (!this.alive || this.paused || this.control!==version) return
      if (!blob || blob.type !== 'image/jpeg') throw Error('선택한 화면의 영상 표본을 읽을 수 없습니다.')
      const sent = await this.request(this.url + 'frame/' + tick, {
        method: 'POST',
        body: blob,
        headers: { ...local, 'Content-Type': 'image/jpeg' }
      })
      if (!this.alive) return
      this.last = tick
      if (sent.accepted) {
        this.recent.set(tick, blob)
        while (this.recent.size > this.fps * 5) this.recent.delete(this.recent.keys().next().value)
      }
      if (this.control===version && sent.phase === 'paused') this.paused = true
    } catch (err) {
      if (this.alive && this.control===version) this.end('화면 수집을 멈췄습니다. ' + err.message)
    } finally {
      this.pending = false
    }
  }
  watchFilm(screen, timeline, present) {
    if (this.film || !this.alive || this.filmFailed || typeof requestAnimationFrame !== 'function') return
    const film = (this.film = new ScreenFilm(this, screen))
    const advance = (milliseconds) => {
      if (!this.alive || this.film !== film) return
      const position = timeline()
      if (!position) return this.stopFilm()
      const ready = film.time != null
      let at
      try {
        const now=(milliseconds - this.begin) / 1000
        at = film.step(now, position.head, position.floor)
      } catch {
        this.filmFailed = true
        this.stopFilm()
        present(null)
        return
      }
      if (at != null) {
        this.seeking = null
        present(at)
      } else if (ready && film.time == null) present(null)
      if (this.film === film) film.token = requestAnimationFrame(advance)
    }
    film.token = requestAnimationFrame(advance)
  }
  stopFilm() {
    this.film?.stop()
    this.film = null
  }
  // Couple the overlay to the actual analysed sample. A later live picture
  // must not be substituted if the requested sample has left the ring.
  present(frame, canvas, refresh) {
    const tick = frame && frame.state !== 'gap' ? Math.round(frame.t * this.fps) : null
    if (this.seeking !== tick) this.seeking = null
    if (!this.alive || tick == null || typeof createImageBitmap !== 'function') return false
    if (tick === this.viewAt) return true
    if (!this.recent.has(tick) || this.seeking === tick) return false
    this.seeking = tick
    createImageBitmap(this.recent.get(tick))
      .then((bitmap) => {
        try {
          if (this.seeking !== tick || !this.alive) return
          canvas.width = bitmap.width
          canvas.height = bitmap.height
          canvas.getContext('2d').drawImage(bitmap, 0, 0)
          this.viewAt = tick
          refresh()
        } finally {
          bitmap.close()
        }
      })
      .catch(() => this.recent.delete(tick))
      .finally(() => {
        if (this.seeking === tick) this.seeking = null
      })
    return false
  }
}

// A short, local queue for watching an authorised tab in motion. Frames
// between detector samples stay in the document and are never analysed,
// uploaded, exported, or used to fill in a missed observation.
export class ScreenFilm {
  constructor(source, screen) {
    this.source = source
    this.screen = screen
    const [, , w, h] = source.rect
    const video = source.video
    const sw = w * video.videoWidth,
      sh = h * video.videoHeight
    const scale = Math.min(1, 960 / sw, 540 / sh)
    this.width = Math.max(1, Math.round(sw * scale))
    this.height = Math.max(1, Math.round(sh * scale))
    // At most 96 MiB of RGBA picture data, including the output canvas.
    this.limit = Math.min(72, Math.floor((96 * 1024 ** 2) / (4 * this.width * this.height)) - 1)
    this.frames = []
    this.deepUntil = this.sparseUntil = -Infinity
    this.time = null
    this.cursor = null
    this.last = -Infinity
  }
  clear() {
    for (const { image } of this.frames) image.width = 0
    this.frames.length = 0
    this.deepUntil = this.sparseUntil = -Infinity
    this.burst = this.targetAge = 0
    if (this.screen.width) this.screen.width = 0
    this.cursor = this.time = null
    this.last = -Infinity
  }
  capture(now, delay) {
    // A slow detector can fall behind a queue of full-rate frames.
    // Thin the queue in place, retaining the timestamps of real images.
    const buffered = now < this.sparseUntil
    const horizon = Math.max(delay + 0.2, now - (this.time ?? now) + 0.06)
    if (horizon > (this.limit - 1) / 15) this.deepUntil = now + 4
    if (delay + (buffered ? 0.85 : 0.48) > (this.limit - 3) / 30) {
      if (!buffered) {
        for (let i = this.frames.length - 2; i > 0; i -= 2)
          if (this.frames[i + 1].t - this.frames[i - 1].t <= 0.095) this.frames.splice(i, 1)[0].image.width = 0
      }
      this.sparseUntil = now + 4
    }
    const { video } = this.source
    const { frames } = this
    const last = frames.at(-1)
    if (last && now - last.t < (now < this.deepUntil ? 1 / 11 : now < this.sparseUntil ? 1 / 16 : 1 / 32)) return
    // A series of delayed batches can fill the buffer with pictures
    // still waiting for their analysis. In that case keep the next frame
    // due and recycle the interior frame that would leave the smallest gap.
    let retire = 0
    if (frames.length >= this.limit && frames[0].t > (this.time ?? this.cursor ?? now - delay)) {
      let cost = Infinity
      for (let i = 1; i + 1 < frames.length; i++) {
        const span = frames[i + 1].t - frames[i - 1].t
        if (span < cost - 0.0001) {
          cost = span
          retire = i
        }
      }
    }
    const slot =
      frames.length < this.limit && (!frames.length || now - frames[0].t < 4.45)
        ? {
            t: now,
            image: video.ownerDocument.createElement('canvas')
          }
        : frames.splice(retire, 1)[0]
    slot.t = now
    this.copyImage(slot.image)
    frames.push(slot)
  }
  copyImage(image) {
    const { width, height }=this
    const { video,rect:[x,y,w,h] }=this.source
    if (image.width !== width || image.height !== height) {
      image.width = width
      image.height = height
    }
    image
      .getContext('2d', { alpha: false })
      .drawImage(
        video,
        x * video.videoWidth,
        y * video.videoHeight,
        w * video.videoWidth,
        h * video.videoHeight,
        0,
        0,
        width,
        height
      )
  }
  step(now, head, floor = -Infinity) {
    const { source, screen, frames } = this
    if (this.head !== head) {
      this.head = head
      this.advanced = now
    }
    if (
      !source.alive ||
      source.paused ||
      source.track.muted ||
      source.video.readyState < 2 ||
      !Number.isFinite(head) ||
      !Number.isFinite(now) ||
      this.stopped ||
      (now - this.last > 1 && this.last >= 0) ||
      now < head - 0.05 ||
      // Allow the two-second inference queue to drain. A completely
      // stationary head should go back to the last real JPEG sooner.
      now - head > 4.2 ||
      now - this.advanced > 2.85
    ) {
      this.clear()
      return
    }
    if (this.time != null && (this.time > head || this.time < floor - 0.001)) this.clear()
    this.capture(now, Math.max(now - head, this.time != null ? now - this.time - 0.41 : 0))
    const dt = Math.max(0, Math.min(0.15, now - this.last))
    this.last = now
    // The usual poll interval is 320 ms. Grow the margin on a missed
    // poll and give it back gradually, keeping the picture below the
    // end of the retained window even on repeated stalls.
    const idle = head === 0 ? 0 : now - this.advanced
    this.burst = Math.min(0.72, Math.max((this.burst ?? 0) - dt * 0.1, 0, (idle - 0.36) * 2))
    this.targetAge = Math.min(
      4.05,
      Math.max((this.targetAge ?? 0) - dt * 0.16, 0.62, now - head + 0.1 + this.burst)
    )
    if (this.time == null && head - frames[0].t < 0.4) return
    // Polls arrive in batches. Let the next batch collect while playing
    // this one. Never advance the picture past the latest analysed time.
    if (this.cursor == null || this.cursor < frames[0].t - 0.2) this.cursor = Math.max(floor, head - 0.5)
    else {
      const speed = Math.max(0.82, Math.min(1.12, 1 + (now - this.cursor - dt - this.targetAge) * 1.5))
      this.cursor = Math.min(head, Math.max(floor, this.cursor + dt * speed))
    }
    const next = frames.findLast((f) => f.t <= head && f.t <= this.cursor + 0.000001 && f.t >= floor)
    if (!next || next.t <= (this.time ?? -Infinity)) {
      if (this.time != null && now - this.time > 4.45) this.clear()
      return
    }
    if (screen.width !== this.width || screen.height !== this.height) {
      screen.width = this.width
      screen.height = this.height
    }
    screen.getContext('2d', { alpha: false }).drawImage(next.image, 0, 0)
    this.time = next.t
    return this.time
  }
  stop() {
    this.stopped = true
    if (this.token != null) cancelAnimationFrame(this.token)
    this.clear()
  }
}

export function preview(source, canvas, describe) {
  const v = source.video
  const ratio = Math.min(1, 850 / v.videoWidth)
  canvas.width = Math.round(v.videoWidth * ratio)
  canvas.height = Math.round(v.videoHeight * ratio)
  const ctx = canvas.getContext('2d')
  const xy = (event) => {
    const r = canvas.getBoundingClientRect()
    return [
      Math.min(1, Math.max(0, (event.clientX - r.left) / r.width)),
      Math.min(1, Math.max(0, (event.clientY - r.top) / r.height))
    ]
  }
  const paint = (rect) => {
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#c8fa72'
    ctx.strokeRect(
      rect[0] * canvas.width,
      rect[1] * canvas.height,
      rect[2] * canvas.width,
      rect[3] * canvas.height
    )
  }
  function set(rect) {
    try {
      const size = source.crop(rect)
      const [, , w, h] = rect
      describe(w === 1 && h === 1
        ? '전체 영역 선택됨 · 드래그하면 원하는 부분만 관전하고 분석합니다.'
        : `선택 영역 · 가로 ${Math.round(w * 100)}%, 세로 ${Math.round(h * 100)}%만 관전하고 분석합니다.`, size)
    } catch (err) {
      describe(err.message)
    }
    paint(source.rect)
  }
  let start
  canvas.onpointerdown = (e) => {
    start = xy(e)
    canvas.setPointerCapture?.(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (start) paint(selection(start, xy(e)))
  }
  canvas.onpointercancel = () => {
    start = null
    paint(source.rect)
  }
  canvas.onpointerup = (e) => {
    if (start) set(selection(start, xy(e)))
    start = null
  }
  set(whole)
  return () => set(whole)
}

// The picture is deliberately a little behind the analyser during smooth
// playback. A backlog at the analyser is a separate, potentially longer lag.
// A late batch should not turn the warning on and off every poll.
export function screenHealth() {
  let token,lateSince,delayed=false,previous=-1
  const checks={pose:'자세',zoom:'공 확대',extraPeople:'선수 재검출',shirts:'등번호'}
  return sample=>{
    const {at,t,frames,fps}=sample || {}
    const head=frames?.at(-1)?.t
    const valid=[at,t,head,fps].every(Number.isFinite) && fps>0 && t>=0 && t<=head+.01
    if(!valid || sample.token!==token || at<previous){
      delayed=false
      lateSince=undefined
      token=sample?.token
      if(!valid)return null
    }
    previous=at
    const lag=at-head
    if(lag<1.65)lateSince=undefined
    else lateSince??=at
    if(lag<1.05)delayed=false
    if(lag>=3 || (lateSince!=null && at-lateSince>=.8))delayed=true
    // Do not reveal gaps in a part of the timeline not yet displayed.
    const reduced=new Set()
    let gaps=0,limited=0
    for(let i=frames.length-1;i>=0 && frames[i].t>t-5;--i){
      const f=frames[i]
      if(f.t>t)continue
      if(f.state==='gap')gaps++
      else if(Array.isArray(f.limited) && f.limited.length){
        limited++
        for(const key of f.limited)if(Object.hasOwn(checks,key))reduced.add(checks[key])
      }
    }
    const age=Math.max(0,at-t).toFixed(1)
    const label=delayed?'분석 지연':gaps?'최근 공백':reduced.size?'보조 분석 조절':''
    const source=sample.direct ? '중계 원본' : '중계 · '+age+'초 전'
    const detail=[sample.direct ? '원본 영상보다 분석이 약 '+age+'초 늦어요.' : '중계 화면보다 약 '+age+'초 늦게 보고 있어요.',
      delayed && !sample.direct?'분석이 밀려 있어요. 선수와 공은 보고 있는 시점에 맞춰 표시해요.':'',
      gaps?`최근 5초 안에 ${gaps}장이 비어 있어요. 비어 있는 구간에는 움직임을 추정하지 않아요.`:'',
      reduced.size?`최근 5초 중 ${limited}장은 ${[...reduced].join(' · ')} 검사를 일부 줄였어요.`:'']
      .filter(Boolean).join(' ')
    return {label,gaps,limited,source,detail}
  }
}

// The commentary reader is stateful. Reading older samples on it would reset
// the match token and interrupt the current call.
export function liveMiniSamples(soccerReader, liveSoccerMap, sparsePicture) {
  const read = soccerReader()
  return (record, edits, focus, from, to) => {
    const { frames, settings, fps } = record
    const start = frameIndex(frames, from.t)
    const end = frameIndex(frames, to.t)
    // Allow six intervals at 10 Hz within the same 0.68 s window. Check each
    // interval against the same observation tolerance as fieldMotion.
    if (
      start < 0 ||
      end <= start ||
      frames[start - 1]?.t === from.t ||
      frames[start].t !== from.t ||
      frames[end].t !== to.t ||
      end - start > (fps === 10 ? 6 : 4) ||
      to.t - from.t > 0.68 ||
      motionBreak(edits, settings, from.t, to.t)
    )
      return null
    const first = frames[start]
    const sparse = !first.map && !from.board && !to.board
    const samples = []
    for (let i = start; i <= end; i++) {
      const f = frames[i]
      if (
        f.state !== 'play' ||
        f.scene !== first.scene ||
        f.period !== first.period ||
        !!f.map !== !!first.map ||
        !!f.calibrated !== !!first.calibrated ||
        (i > start && !(f.t > frames[i - 1].t && f.t - frames[i - 1].t <= 1.38 / fps))
      )
        return null
      if (sparse) {
        // Keep these observations private to the image-space renderer.
        // A sparse picture is never evidence for the commentary board.
        const cue = i === start ? from : i === end ? to : read(record, edits, f.t, focus)
        if (
          (i > start && f.t - frames[i - 1].t > 0.26) ||
          f.map ||
          cue.wait !== '경기장 기준점 부족' ||
          cue.obscured ||
          cue.gapped ||
          cue.delayed ||
          cue.leadIn ||
          cue.scene !== f.scene ||
          cue.period !== f.period ||
          (cue.board && !cue.board.screen) ||
          !sparsePicture(record, atPlayhead(edits, f.t), f)?.players.length
        )
          return null
        continue
      }
      if (i === start || i === end) continue
      const cue = read(record, edits, f.t, focus)
      const board = liveSoccerMap(record, atPlayhead(edits, f.t), f.t, cue)
      // Preserve a team-check gap for the perspective clock only. Never
      // fabricate a commentary board or feed these positions to the radar.
      if (!board && !(cue.soft && !cue.board && cue.t === f.t && cue.wait === '팀 구분 확인 중')) return null
      // Revision counters belong to each reader. The caller already checked
      // both endpoints against the active commentary revision.
      samples.push({ ...cue, revision: from.revision, board })
    }
    if (!sparse && (!from.board || !to.board || samples.some(c => !c.board))) {
      if (!first.map || first.scene !== from.scene || first.period !== from.period) return null
      // A waiting message alone is no evidence of continuity. Require a
      // measured run across each adjacent pair, even inside a batch.
      const measured = p => (p[1] === 'H' || p[1] === 'A') && Number.isFinite(p[7]) && Number.isFinite(p[8])
      for (let i = start + 1; i <= end; i++) {
        const a = frames[i - 1], b = frames[i], dt = b.t - a.t
        if (a.calibrated === false || b.calibrated === false) return null
        const linked = (p, q) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2] && measured(q) &&
          compatibleBoxes(p, q, dt, record.info.sampleWidth) && Math.hypot(p[7] - q[7], p[8] - q[8]) <= 1.65 + 12 * dt
        if (!a.p.some(p => measured(p) && b.p.some(q => linked(p, q)))) return null
      }
    }
    return samples
  }
}
