// The left side replays the measured geometry of the original shot. The
// separate collection clock on the right reveals classifications only when known.
import { camera, paintPark, paintPlay, watchParkAt } from '/baseball/park-renderer.mjs'
import { replayScene } from '/baseball/park-scene.mjs'
import { baseballTimeline } from '/baseball/tactics.mjs'
import { visibleEvents } from '/baseball/observations.mjs'
import { clock } from './library.mjs'
import { createWatch } from './watch.mjs'
import { soccerLight, soccerMotion, soccerReader } from '/commentary.mjs'
import { diamondWatch } from '/baseball/diamond-watch.mjs'
import { empty } from '/match.mjs'
import { drawPitch, drawVideo, interpolate, watchPitch } from '/pitch.mjs'
import { tacticalLayer, tacticalTimeline } from '/tactics.mjs'
import { lens } from '/pose.mjs'

const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}
export function baseballDrawing(events, canvas, create = () => document.createElement('canvas'), spans = []) {
  const tacticAt = baseballTimeline(events, spans)
  const back = create()
  canvas.width = back.width = 880
  canvas.height = back.height = 600
  const ctx = canvas.getContext('2d')
  const bg = back.getContext('2d')
  let view = events.some((e) => e.kind === 'pitch') ? 'plate' : 'field'
  let projection
  function project() {
    projection = camera({ plate: view === 'plate', infield: view === 'infield', pitch: view === 'pitch' })
    paintPark(bg, projection)
  }
  project()
  return {
    tacticAt: (t) => tacticAt(Math.round(t * 1000)),
    change(key) {
      view = key
      project()
    },
    get current() {
      return view
    },
    options: { plate: '마운드', pitch: '포수 시점', infield: '내야', field: '구장 전체' },
    paint(t) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.drawImage(back, 0, 0)
      const ms = Math.round(t * 1000)
      const scene = replayScene(visibleEvents(events, spans, ms), ms)
      paintPlay(ctx, projection, scene)
      return '선수·심판 ' + scene.people.length + '명 · 공 경로 ' + scene.ball.length + '점'
    }
  }
}
export function soccerDrawing(r, board, overlay) {
  const ed = empty()
  const playAt = tacticalTimeline({ ...r, events: r.events || [] }, ed)
  let tilt = true,
    follow = false,
    enable = true
  const w = r.info.sampleWidth,
    h = r.info.sampleHeight
  return {
    tacticAt: playAt,
    get current() {
      return follow ? 'follow' : tilt ? 'tilt' : 'flat'
    },
    options: { tilt: '입체 경기장', follow: '근접 추적', flat: '평면 경기장' },
    change(key) {
      tilt = key !== 'flat'
      follow = key === 'follow'
    },
    toggle() {
      enable = !enable
      return enable
    },
    paint(t, video, animate = false) {
      const f = interpolate(r, ed, t)
      const card = playAt(t)
      const tactic = tacticalLayer(r, ed, t, f, card)
      const common = { tilt, follow, people: true, ball: true, pose: enable, tactic, smooth: true, animate }
      drawPitch(board, r, ed, t, f, { ...common, viewport: { width: 620, height: 345, ratio: 1.5 } })
      if (overlay) {
        drawVideo(overlay, r, ed, t, enable ? f : null, { ...common, viewport: { width: w, height: h, ratio: 1 } })
        if (
          enable &&
          video &&
          !video.seeking &&
          video.readyState >= 2 &&
          f?.contact &&
          f.contact.state !== 'near'
        ) {
          const width = Math.round(w * 0.3)
          lens(overlay.getContext('2d'), video, f, r.info, w - width - 12, 12, width)
        }
      }
      if (!f || f.state !== 'play') return '경기 장면 대기'
      const parts = ['선수·심판 ' + f.p.length + '명', f.b?.length ? '공 관측' : '공 미관측']
      if (card) parts.unshift(card.title + ' · ' + card.badge)
      if (follow) parts.push('이동 방향에 맞춰 시점 추적')
      if (f.pose) parts.push(f.pose === 'rtmo' ? 'RTMO-s' : 'MoveNet')
      if (f.contact?.second) parts.push('MoveNet 대조')
      return parts.join(' · ')
    }
  }
}

export function replayStage(item, data, source, { onSeek, onPlay, onPhase }) {
  const root = el('section', 'evidence')
  const player = el('div', 'evidence-movie')
  const video = el('video')
  video.controls = true
  video.setAttribute('controlslist', 'nofullscreen')
  video.muted = true
  video.playsInline = true
  video.preload = 'metadata'
  video.setAttribute('aria-label', '원본 영상')
  const soccer = item.sport === 'soccer'
  const overlay = el('canvas')
  overlay.setAttribute('aria-hidden', 'true')
  player.append(video)
  if (soccer) player.append(overlay)
  player.hidden = true
  const controls = el('div', 'evidence-actions')
  const caption = el('span', '')
  const error = el('span', 'signal-error')
  error.setAttribute('role', 'status')
  const file = el('input')
  file.type = 'file'
  file.accept = 'video/*,.m4v,.mkv,.ts'
  file.hidden = true
  const pick = el('button', '', '원본 영상 연결')
  pick.onclick = () => {
    file.value = ''
    file.click()
  }
  const board = el('canvas', 'evidence-board')
  board.setAttribute('aria-label', soccer ? '선수와 공의 경기장 위치' : '야구장 동작 재현')
  const view = el('select')
  view.setAttribute('aria-label', '경기장 시점')
  const drawing = soccer
    ? soccerDrawing(data.visual, board, overlay)
    : baseballDrawing(data.visual.events, board, undefined, data.visual.spans)
  for (const [key, name] of Object.entries(drawing.options)) {
    const o = el('option', '', name)
    o.value = key
    view.append(o)
  }
  view.value = drawing.current
  view.onchange = () => {
    drawing.change(view.value)
    paint()
  }
  const flow = el('button', 'main-action continuous-play', '연속 재생')
  flow.type = 'button'
  flow.setAttribute('aria-pressed', 'false')
  controls.append(flow, view)
  if (soccer) {
    const show = el('button', '', '관절·공 표시')
    show.setAttribute('aria-pressed', 'true')
    show.onclick = () => {
      show.setAttribute('aria-pressed', String(drawing.toggle()))
      paint()
    }
    controls.append(show)
  }
  controls.append(file, pick)
  const info = el(
    'p',
    'source-note',
    item.note ||
      (data.visual.example
        ? '실습 영상 · 팀명과 점수는 가상 자막입니다.'
        : '경기장 위치는 보이는 동작을 재구성한 추정값입니다.')
  )
  const summary = el('section', 'phase-summary')
  summary.setAttribute('aria-label', '지금까지 판독한 전술')
  let currentKey
  function explain(t) {
    const card = drawing.tacticAt(t)
    const key = card && JSON.stringify([card.title, card.why, card.steps])
    if (key === currentKey) return
    currentKey = key
    summary.hidden = !card
    summary.replaceChildren()
    if (!card) return
    summary.append(el('strong', '', card.title + ' · ' + card.badge), el('p', '', card.why))
    if (card.insight) summary.append(el('p', 'phase-insight', card.insight))
    const buttons = el('div', 'phase-buttons')
    for (const step of card.steps) {
      const seconds = soccer ? step.t : step.ms / 1000
      if (seconds > t + 0.0001) continue
      const b = el('button', '', clock(seconds, true) + ' ' + step.label)
      b.title = step.why
      b.onclick = () => onPhase(seconds)
      buttons.append(b)
    }
    summary.append(buttons)
  }
  const surface = el('div', 'evidence-surface')
  // Keep the very same media clock and drawing if the user changes mode.
  surface.append(player,board)
  const scrub = el('input','watch-seek')
  scrub.type = 'range'
  scrub.min = String(data.start)
  scrub.max = String(data.end)
  scrub.step = 'any'
  scrub.setAttribute('aria-label', '관전 재생 시각')
  scrub.oninput = () => onPhase(+scrub.value)
  controls.append(scrub)
  root.append(surface, controls, error, caption, summary, info)
  const read = soccer ? soccerReader() : diamondWatch({
    ...data.visual.board, actions:data.visual.events, spans:data.visual.spans, practice:data.visual.example
  })
  const edits = empty()
  const comment = soccer ? (time, focus) => read(data.visual, edits, time, focus) : read
  let parkSequence = 0, paintedSequence = 0
  const watch = createWatch({
    player:root,stage:surface,sport:item.sport,seek:onPhase,
    motion: soccer ? c=>soccerMotion(data.visual,edits,c) : read.motion,
    miniature(canvas, mode, view) {
      if (soccer) return watchPitch(canvas, data.visual, edits, mode, view)
      const blocked = view.t > t || view.cue.wait === '반복 화면 의심'
      return watchParkAt(canvas, mode, blocked ? null : read, view, parkSequence) || false
    },
    image:(c,p)=> ready ? {node:video,point:p?p.spot:c.point} : null,
    changed(active) {
      video.controls = !active
      if (active) onPlay()
    }
  })
  controls.after(root.querySelector('#watchDesk'))
  watch.audio.bind({track: data.visual.broadcastSpeech, limit: () => data.end})
  // An embedded highlight uses the original match timeline. Attaching
  // the full recording restores its own zero point.
  const duration = soccer ? data.visual.info.duration : data.visual.duration
  let origin = 0, expected = duration
  const matchTime = () => origin + video.currentTime
  let t = data.start,
    url,
    connected = false,
    dead = false,
    callback = null,
    virtual = false,
    last = null,
    ready = false,
    pausedHere = false
  function paint() {
    if (!dead) {
      const description = drawing.paint(
        t,
        ready ? video : null,
        virtual || (ready && !video.paused && !video.seeking)
      )
      if (caption.textContent !== description) caption.textContent = description
      explain(t)
      scrub.value = String(t)
      scrub.setAttribute('aria-valuetext', clock(t,true))
      watch.update(t,comment,{
        force: !soccer && paintedSequence !== parkSequence,
        pauseForChoice:holdFrame,
        pausedHere,
        pictureReady: ready && video.readyState>=2 && !video.seeking && Math.abs(origin+video.currentTime-t)<=.05,
        ballLight: ready && soccer ? (time,playing)=>soccerLight(data.visual,edits,time,playing,video,origin) : null,
        source: data.visual.example ? '타석 실습' : ready ? '다시보기' : '좌표 재생',
        startTime: data.start,
        endLabel: t >= data.end-.001 ? '재생 구간 끝' : '',
        playing: t < data.end-.001 && (virtual || (ready && !video.paused && !video.seeking))
      })
      paintedSequence = parkSequence
    }
  }
  function stopped() {
    if (callback != null) cancelAnimationFrame(callback)
    callback = null
    virtual = false
    last = null
    flow.textContent = '연속 재생'
    flow.setAttribute('aria-pressed', 'false')
  }
  function holdFrame() {
    // Cancel before pause() can deliver a synchronous media event. The
    // recording may already be one frame ahead of the last animation tick.
    stopped()
    if (connected && !video.paused) video.pause()
    pausedHere = true
    try {
      if (ready && !video.seeking) sync(matchTime())
      else paint()
    } finally {
      pausedHere = false
    }
  }
  function pause() {
    stopped()
    if (connected && !video.paused) video.pause()
  }
  function clear() {
    parkSequence++
    pause()
    connected = ready = false
    if (url) URL.revokeObjectURL(url)
    url = undefined
    video.removeAttribute('src')
    video.load()
    player.hidden = true
    if (!dead) watch.audio.placeCaption()
  }
  function attach(src, local) {
    clear()
    const excerpt = !local && data.excerpt
    origin = excerpt ? data.start : 0
    expected = excerpt ? data.end - data.start : duration
    if (local) url = src
    error.textContent = ''
    connected = true
    player.hidden = false
    watch.audio.placeCaption(player)
    video.src = src
  }
  file.onchange = () => {
    if (!file.files?.length) return
    onPlay()
    attach(URL.createObjectURL(file.files[0]), true)
  }
  function align() {
    if (!ready) return
    const target = Math.min(Math.max(t - origin, 0), video.duration)
    if (Math.abs(video.currentTime - target) > 0.0005) video.currentTime = target
  }
  video.onloadedmetadata = () => {
    if (!connected || dead) return
    if (
      !Number.isFinite(video.duration) ||
      (Number.isFinite(expected) && Math.abs(video.duration - expected) > 0.5)
    ) {
      clear()
      error.textContent = '영상 길이가 기록과 다릅니다. 같은 녹화 원본을 선택하세요.'
      paint()
      return
    }
    ready = true
    align()
    paint()
  }
  video.onerror = () => {
    if (!connected || dead) return
    clear()
    error.textContent = '영상을 재생할 수 없습니다. 기록과 같은 길이의 MP4를 선택하세요.'
    paint()
  }
  function sync(time) {
    if (!connected || !ready || dead) return
    if (time >= data.end && !video.paused) video.pause()
    const at = Math.min(data.end, Math.max(data.start, time))
    if (Math.abs(at - t) > 0.0001) onSeek(at)
    else paint()
  }
  // Paint at display cadence between measured timestamps. The HTML media
  // clock owns playback while attached; coordinate-only files use elapsed time.
  function tick(wall) {
    callback = null
    if (dead || !root.isConnected) return pause()
    if (virtual) {
      const advance = last == null ? 0 : Math.min(0.12, (wall - last) / 1000)
      last = wall
      if (advance > 0) onSeek(Math.min(data.end, t + advance))
      if (t >= data.end) return stopped()
    } else {
      if (video.paused) return holdFrame()
      if (!video.seeking && Math.abs(matchTime() - t) > 0.0001) sync(matchTime())
    }
    if (!dead && (virtual || !video.paused)) callback = requestAnimationFrame(tick)
  }
  function run() {
    onPlay()
    if (!soccer) paint()
    flow.textContent = '일시 정지'
    flow.setAttribute('aria-pressed', 'true')
    if (callback == null) callback = requestAnimationFrame(tick)
  }
  const moving = () => virtual || !video.paused || callback != null
  flow.onclick = () => (moving() ? holdFrame() : start())
  async function start() {
    if (moving()) return
    if (t >= data.end - 0.001) onSeek(data.start)
    if (!connected) {
      virtual = true
      run()
      return
    }
    try {
      align()
      await video.play()
    } catch {
      if (!dead && connected) {
        stopped()
        error.textContent = '영상을 재생할 수 없습니다. 원본 연결을 확인하세요.'
      }
    }
  }
  video.onplay = () => {
    if (dead || !connected || video.paused) return
    virtual = false
    if (matchTime() < data.start || matchTime() >= data.end) video.currentTime = data.start - origin
    run()
  }
  video.onpause = () => {
    if (!virtual && video.paused && callback != null) holdFrame()
  }
  video.ontimeupdate = () => {
    if (callback == null && !video.seeking && !video.paused) sync(matchTime())
  }
  video.onseeked = () => {
    parkSequence++
    if (!ready || dead) return
    if (matchTime() < data.start || matchTime() > data.end)
      video.currentTime = Math.max(data.start, Math.min(data.end, matchTime())) - origin
    sync(matchTime())
  }
  video.onloadeddata = () => paint()
  video.onended = () => sync(data.end)
  if (source) attach(source, false)
  return {
    root,
    pause: holdFrame,
    watch: (native = false) => watch.enter(native),
    play(key) {
      watch.leadIn(key)
      return start()
    },
    show(secs, fromMedia) {
      if (!fromMedia && secs !== t) watch.resetMiniReview()
      t = secs
      if (!fromMedia) {
        parkSequence++
        pause()
        align()
      }
      paint()
    },
    close() {
      dead = true
      watch.dispose()
      clear()
    }
  }
}
