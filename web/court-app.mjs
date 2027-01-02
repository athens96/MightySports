import { motionCredits } from './sport-credits.mjs'
import { confirmedResult, resultNote } from './court-result.mjs'
import { matchReport } from './court-report.mjs'
import { courtDesk } from './court-desk.mjs'
import { createWatch } from './watch.mjs'
import { courtLight, courtMotion, courtWatch } from './court-watch.mjs'
import { liveTennisBall } from './court-live-ball.mjs'
import { courtShapes, clock, currentFrame, isCourt, readCourt, validateEdit } from './court-schema.mjs'
import { CourtHistory, inspectCourt, eventCsv, rosterCsv, planCsv, exchangeCSV } from './court-analysis.mjs'
import { designEditor, closeDesign } from './court-design.mjs'
import { putDesign, reviewDesigns, setTeamPlan } from './court-plan.mjs'
import { chart, observedBall, courtPlayback, liveCourtMap, renderCourt, renderOriginal, ringPlayer, mapClick, nearestDot, viewAt } from './court-render.mjs'
import { renderEvents, renderPanel } from './court-panel.mjs'
import { findScene, openScene, recordingFor } from './court-scenes.mjs'
import { courtDemo, trainingRest, endTraining } from './court-demos.mjs'
import { decisionTime } from './court-hoops.mjs'
import { clamp, percent } from './court-math.mjs'
import { sourceControls } from './court-input.mjs'
import { pictureClock } from './watch-motion.mjs'
import { Reader, captureHealth, courtStream, streamFrames, relativePoint, alignOverlay } from './court-capture.mjs'

const SVG = 'http://www.w3.org/2000/svg'
function glyph(doc, hoops) {
  const pic = doc.createElementNS(SVG, 'svg')
  pic.setAttribute('viewBox', '0 0 40 40')
  const ink = doc.createElementNS(SVG, 'path')
  const ball = 'M37 20a17 17 0 1 1-34 0 17 17 0 0 1 34 0'
  ink.setAttribute(
    'd',
    ball +
      (hoops
        ? 'M3 20h34M20 3v34M7 9q14 11 0 22M33 9q-14 11 0 22'
        : 'M4 15C18 20 22 13 23 4M17 37C18 26 26 21 36 25')
  )
  ink.setAttribute('stroke', 'currentColor')
  ink.setAttribute('stroke-width', 2.6)
  ink.setAttribute('fill', 'none')
  pic.append(ink)
  return pic
}
// The camera can run between commentary samples. Keep the playback solver's
// ray correction and height, but never turn a missing detection into a ball.
export function courtMiniOptions(history, t, visual, options) {
  if (!history || !visual || visual.decision || t > visual.time) return null
  const { camera, playing, smooth, analyzing } = options
  let priorCamera = smooth && options.priorCamera?.mode === camera ? options.priorCamera : null
  const status = camera === 'follow' && options.screen ? 'unmapped' : 'play'
  const { frames, record } = history
  const index = currentFrame(frames, t)
  // currentFrame tolerates 1e-7 seconds of rounding. When that would select
  // the next observation, sample the end of the preceding interval instead.
  const ahead = frames[index]?.t > t
  const sample = frames[ahead ? index - 1 : index]
  if (sample?.status !== status || !(sample.players.length || sample.ball)) return null
  if (t - sample.t > Math.max(0.35, 1.6 / (record.config.fps || record.fps || 10))) return null
  // A paused view still needs the same spatial fit. With motion disabled,
  // evaluate the fit once at the observation, without advancing between samples.
  const time = smooth ? (ahead ? t - 1e-7 : t) : sample.t
  const preview = !options.replay && playing && smooth && time === visual.time
    ? visual
    : viewAt(history, time, { playing: true, playback: true, analyzing })
  if (preview.frame.status !== status) return null
  const view = observedBall(preview, sample)
  // Freeze only the lens during a short loss of the tracked ball. Advancing
  // the camera clock without advancing lastSeen keeps the gap bounded.
  if (
    camera === 'real' && playing && priorCamera?.tracking === 'ball' &&
    !Number.isFinite(view.frame.ball?.x) && !sample.control && !sample.contact?.id &&
    time >= priorCamera.time && time - priorCamera.time < 0.21 && time - priorCamera.lastSeen <= 0.34
  ) priorCamera = { ...priorCamera, time }
  // Use a slower pan and zoom response in the small replay. Only shorten
  // the lens integration step for adjacent frames, never the observation
  // time, the visible ball's timestamp or a gap in the tracking history.
  const dt = time - priorCamera?.time
  if (options.replay && playing && dt > 0 && dt < .21 && (camera === 'follow' || camera === 'real')) {
    priorCamera = { ...priorCamera, time: time - dt * .45 }
  }
  return { ...options, priorCamera, playback: true, view }
}

export function mountCourt(doc, options = {}) {
  const win = doc.defaultView
  const $ = (id) => doc.getElementById(id)
  const buttons = (q) => doc.querySelectorAll('button[' + q + ']')
  const write = (id, text) => {
    $(id).textContent = text
  }
  const pressed = (element, v) => element.setAttribute('aria-pressed', String(!!v))
  const value = (id) => $(id).value
  const alert = (id, text) => {
    write(id, text)
    $(id).hidden = !text
  }
  const fail = (e) => alert('fault', e?.message || String(e))
  const tip = (text) => alert('tip', text)
  const clear = () => {
    alert('fault', '')
    tip('')
  }
  const guard =
    (fn) =>
    async (...args) => {
      clear()
      try {
        await fn(...args)
      } catch (err) {
        fail(err)
      }
    }
  const sport = isCourt(options.sport) ? options.sport : 'basketball'
  const basket = sport === 'basketball',
    label = courtShapes[sport].label
  const offline = options.offline || win.location.protocol === 'file:'
  const clips = offline && options.clips
  const missingClips = new Set(doc.documentElement.dataset.missingClips?.split(' '))
  const hasClip = (id) => clips ? Boolean($('clip-' + id)?.textContent) : !missingClips.has(id)
  const movies = new Map()
  function bundledMovie(id) {
    if (!clips) return null
    if (!movies.has(id)) {
      const tag = $('clip-' + id)
      if (!tag?.textContent) throw Error('포함된 예시 영상이 없습니다.')
      const data = tag.textContent,
        parts = []
      // Decode in complete base64 groups to bound transient allocation.
      const block = 4 * 65536
      for (let i = 0; i < data.length; i += block) {
        const part = win.atob(data.slice(i, i + block))
        const bytes = new Uint8Array(part.length)
        for (let j = 0; j < bytes.length; j++) bytes[j] = part.charCodeAt(j)
        parts.push(bytes)
      }
      movies.set(id, new win.Blob(parts, { type: 'video/mp4' }))
      tag.remove()
    }
    return movies.get(id)
  }
  const court = $('court'),
    video = $('video')
  const reader = options.reader || new Reader(video, doc.createElement('canvas'))
  const client = options.client
  const s = {
    history: null,
    report: null,
    side: 'A',
    panel: 'tactics',
    time: 0,
    page: 0,
    start: 0,
    confirmed: false,
    player: null,
    eventKey: '',
    compare: false,
    choice: null,
    pick: null,
    draft: '',
    layers: { smooth: true, trails: true, guide: true, heat: false, overlay: true },
    job: null,
    playing: false,
    hideVideo: false
  }
  let visual = null,
    request,
    clipEnd = null,
    prevTick = 0,
    lastRender = 0,
    asAttachment = false
  let session = 0, loadingMovie, mediaRun = 0
  const pictures=pictureClock(video)
  const end = () => s.history?.record.duration || 0
  const onReview = () => !$('review').hidden
  const hasSource = () => !!reader.type && onReview()
  const sharing = () => reader.type === 'screen'
  const active = () => !!s.job || sharing()
  const selected = () => (s.eventKey ? s.report?.reviewed.find((q) => s.eventKey === q.key) : null)
  function updateDetection(requested = watch.detectionRequested) {
    const job = s.job
    if (!sharing() || !job?.playback) return
    const enabled = !s.hideVideo && (watch.active ? !!requested : !job.enteringWatch && s.layers.overlay)
    if (!job.playback.setDetection(enabled)) return
    job.synced = false
    job.marker = job.preview = job.statusAt = null
    s.time = end()
    overlay()
  }
  let miniCamera, movingFrame
  function resetMini() {
    miniCamera = movingFrame = null
  }
  const watch = createWatch({
    doc,
    sport,
    player: $('theatre').parentElement,
    stage: $('theatre'),
    changed: resetMini,
    onDetectionChange: updateDetection,
    capture: () =>
      sharing() &&
      s.job && {
        token: s.job,
        paused: !!s.job.paused,
        pause: pauseAnalysis,
        stop: stopSharing,
        health: s.job.health
      },
    motion: (c) => courtMotion(s.history, c),
    miniature(canvas, mode, { t, playing, smooth, cue, pointed, drawTactics, replay, reviewCamera, focus }) {
      if (!replay && trainingRest(s.history, t)) return null
      const analyzing = Boolean(s.job)
      const motion = playing ? smooth : smoothing()
      const continuous = motion && !replay && !doc.hidden
      const lens = replay && playing && smooth && !doc.hidden && reviewCamera
      if ((canvas.hidden || !continuous) && (miniCamera || movingFrame)) resetMini()
      const settings = courtMiniOptions(s.history, t, visual, {
        screen: cue?.board?.screen,
        analyzing,
        camera: mode,
        zoom: replay && mode === 'follow' ? 88 : undefined,
        drawTactics,
        pointed,
        replay,
        priorCamera: lens ? lens.chart : miniCamera,
        playing,
        smooth: motion,
        side: s.side,
        focus: s.player,
        trails: true
      })
      if (!settings) {
        if (lens) lens.chart = null
        resetMini()
        return null
      }
      // Keep the pixels already on this canvas, including the moving pose,
      // trails and pan. Always validate the current observation before reuse.
      const canFreeze = continuous && !analyzing &&
        visual.time === t && ['tilt', 'follow', 'real'].includes(mode)
      const sample = s.history.frames[settings.view.index]
      if (
        canFreeze && !playing && movingFrame?.time === t && movingFrame.mode === mode &&
        movingFrame.width === canvas.width && movingFrame.height === canvas.height &&
        movingFrame.history === s.history && movingFrame.sample === sample &&
        movingFrame.player === s.player && movingFrame.side === s.side && movingFrame.focus === focus &&
        movingFrame.point === pointed?.id && movingFrame.drawTactics === drawTactics
      ) return movingFrame.caption
      movingFrame = null
      settings.separateResult = !replay && !!visual?.resultBadge
      const mini = renderCourt(canvas, s.history, t, settings)
      if (lens) lens.chart = mini?.chart
      else miniCamera = continuous ? mini?.chart : null
      if (!mini) return null
      if (!mini.chart.playback) ringPlayer(canvas, mini, pointed)
      if (mini.chart.screen) return '화면 기준 근접'
      const caption = mini.frame.ball?.estimated ? '공 위치 추정' : '현재 선수 배치'
      if (canFreeze && playing)
        movingFrame = {
          time: t, mode, width: canvas.width, height: canvas.height, history: s.history, sample,
          player: s.player, side: s.side, focus, point: pointed?.id, drawTactics, caption
        }
      return caption
    },
    image(c,who) {
      if (hasSource() && !s.hideVideo) {
        if (sharing() && (!s.job?.synced || $('frozen').hidden)) return null
        const point = who ? who.spot : c.point
        if (sharing()) {
          // The analysis overlay is hidden in full-screen mode. Use the
          // visible, cropped picture, including letterboxing in both axes.
          const pixels = $('frozen')
          return { node: $('media'), point, aspect: pixels.width / pixels.height }
        }
        return {node:video,point}
      }
      const position=who ? who.xy : c.board?.ball
      if (!position || c.board.screen) return null
      const [x, y] = position
      const grid = visual?.chart ?? chart(sport, court.width, court.height)
      const p = grid.project ? grid.project({ x, y }, who ? 0.96 : 0) : grid.place({ x, y })
      if (p.x < 0 || p.x > court.width || p.y < 0 || p.y > court.height) return null
      return {
        node: court,
        point: [p.x / court.width, (p.y - (who && !grid.project ? grid.scale * 0.8 : 0)) / court.height],
        aspect: court.width / court.height
      }
    },
    seek: (t) => goto(t),
    beforeEnter: () => onReview() && !s.pick && !!s.history,
    layout: render
  })
  // Let the watch layout reserve space for the verdict along with the scoreboard.
  const resultRow = doc.createElement('div')
  const resultLabel = doc.createElement('strong')
  resultRow.id = 'courtWatchResult'
  resultRow.hidden = true
  resultRow.append(resultLabel)
  $('watchScore').closest('.sv-score-box').append(resultRow)
  function commentary(t, focus) {
    return courtWatch(s.history, t, focus, s.confirmed)
  }
  const voice = watch.audio.setup($('voiceSetup'))
  function bindAudio(d) {
    watch.audio.bind({
      track: d.broadcastSpeech,
      source() {
        if (offline) return null
        if (sharing() && Number.isFinite(s.job?.baseline) && video.srcObject)
          return { stream: video.srcObject, origin: s.job.baseline }
        if (reader.type !== 'file') return null
        return { file: reader.blob, url: reader.blob ? null : video.src,
          start: s.start, end: s.job?.until ?? end() }
      },
      paused: () => !!s.job?.paused,
      analyzing: () => !!s.job,
      playback: () => !s.job && reader.type === 'file' ? video : null,
      limit: end,
      exclude(t, end) {
        const frames = s.history.frames
        for (let i = Math.max(0, currentFrame(frames, t)); i < frames.length && frames[i].t < end; i++) {
          if (frames[i].status === 'off' || frames[i].status === 'ignored') return true
        }
        return false
      }
    })
  }
  const filename = (part) => sport + '-' + part
  function save(part, data, mime = 'application/json') {
    const a = doc.createElement('a')
    const file = data instanceof win.File ? data : new win.File([data], filename(part), { type: mime })
    const href = win.URL.createObjectURL(file)
    a.href = href
    a.download = file.name
    a.click()
    win.setTimeout(() => win.URL.revokeObjectURL(href), 15000)
  }
  function snapshot() {
    const d = s.history?.record
    if (!d?.frames.length || !onReview()) throw Error('저장할 표본이 없습니다.')
    const record = { ...d, broadcastSpeech: watch.audio.snapshot().broadcastSpeech }
    return new win.File([JSON.stringify(record)], filename('game.json'), { type: 'application/json' })
  }
  function pause() {
    mediaRun++
    pictures.stop()
    if (request != null) win.cancelAnimationFrame(request)
    request = null
    s.playing = false
    clipEnd = null
    if (reader.type === 'file') video.pause()
    write('play', '▶')
    $('play').setAttribute('aria-label', '재생')
  }
  function clearPick() {
    s.compare = false
    s.eventKey = ''
    s.choice = null
    s.pick = null
    s.browse = null
    s.followCard = false
  }
  function fitCourt() {
    // Preserve the exact 290:163 picking ratio, while avoiding a full-size
    // repaint on each animation frame in the compact side panel.
    const width = Math.min(court.clientWidth, (court.clientHeight * 290) / 163)
    if (!width) return false
    const density = clamp(win.devicePixelRatio || 1, 1.6, 2.5)
    const step = clamp(Math.ceil((width * density) / 290), 3, 5)
    if (court.width === step * 290 && court.height === step * 163) return false
    court.width = step * 290
    court.height = step * 163
    return true
  }
  function needsCalibration() {
    const record = s.history?.record
    if (basket || !record?.config.autoCourt || !record.frames.length || s.job) return false
    let last = record.frames[0].t
    let mapped = false
    for (const frame of record.frames) {
      if (frame.status === 'play') {
        mapped = true
        last = frame.t
      } else if (frame.status === 'unmapped' && frame.t - last >= 2) return true
    }
    return !mapped
  }
  function mediaLayout() {
    const withVideo = hasSource()
    const visible = withVideo && !s.hideVideo
    if (withVideo && $('media').parentElement !== $('videoHome')) $('videoHome').append($('media'))
    const target = visible ? $('courtSide') : $('theatre')
    if ($('courtPark').parentElement !== target) target.prepend($('courtPark'))
    $('reviewColumns').classList.toggle('courtOnly', !visible)
    $('videoHome').hidden = !visible
    $('emptyInput').hidden = withVideo
    $('overlayButton').hidden = !visible
    $('toggleVideo').hidden = !withVideo
    write('toggleVideo', visible ? '원본 숨김' : '원본 보기')
    $('theatre').classList.toggle('split', visible)
    if (!s.job?.playback) $('frozen').hidden = true
    $('overlay').style.cursor = 'pointer'
    $('attach').hidden = !!s.job || !onReview() || s.history?.record.source !== 'file' || withVideo && !!s.scene?.credit
    const recover = withVideo && reader.type === 'file' && !offline && needsCalibration()
    $('recheckVideo').hidden = !withVideo || reader.type !== 'file' || offline || !!s.job || (!s.scene?.credit && !recover)
    write('recheckVideo', recover ? '기준점으로 다시 분석' : '영상 다시 분석')
    $('angles').hidden = !visible || !!s.job || !s.scene?.angle || reader.recordingScene!==s.scene
    pressed($('angleSide'),s.scene?.angle==='side')
    pressed($('angleTop'),s.scene?.angle==='top')
    inputs.adapt()
    fitCourt()
  }
  function liveBall(t) {
    if (!s.job?.synced || s.job.paused || s.job.stalled || !sharing()) return null
    return Math.abs(t - s.time) < 0.0001 ? s.job.marker : null
  }
  function liveLight(t) {
    const ball = liveBall(t)
    return ball && {
      time: t, point: [ball.u, ball.v], radius: Math.max(0.012, ball.w * 0.8), estimated: !!ball.estimated
    }
  }
  function overlay() {
    if (!hasSource() || s.hideVideo) return
    const hide = sharing() && (watch.active || !s.layers.overlay || !s.job?.synced || $('frozen').hidden)
    $('overlay').hidden = hide
    if (hide) return
    if(reader.type==='file' && !s.job && !pictures.aligned(videoTime())){
      renderOriginal($('overlay'),{show:false})
      return
    }
    const displayed=s.playing && reader.type==='file' && smoothing() ? pictures.at(s.time) : s.time
    const frame = s.job && reader.type==='file' ? s.history.frames.at(-1)
      : s.job && (!s.job.synced || s.job.paused) ? null
      : displayed!==s.time ? courtPlayback(s.history.frames,Math.round(displayed*1e4)/1e4,sport,s.history.record.config.match)
      : visual?.frame ?? s.history.frames[currentFrame(s.history.frames, videoTime())]
    const marked = frame && !basket && sharing() ? { ...frame, ball: liveBall(displayed) } : frame
    renderOriginal($('overlay'), { frame: marked, focus: s.player, show: s.layers.overlay })
  }
  // Do not show the previous overlay while the decoder is seeking. The
  // collecting path owns a separate frozen canvas at its last observation.
  for (const event of ['seeking','seeked','loadeddata']) {
    video.addEventListener(event,()=>{
      if(s.history && !s.job && reader.type==='file') overlay()
    })
  }
  function videoTime() {
    return s.compare && selected() ? decisionTime(selected(), s.compare) : s.time
  }
  function sync() {
    if (s.job || reader.type !== 'file' || !onReview() || !video.readyState) return
    const target = clamp(videoTime(), 0, video.duration - 0.0001)
    if (Math.abs(video.currentTime - target) > (s.playing ? 0.15 : 0.002)) video.currentTime = target
  }
  function pauseForChoice() {
    if(s.job || sharing() || !s.playing || !onReview())return
    pause()
    refresh()
    sync()
  }
  const hasDepth=new WeakSet()
  const smoothing=()=>s.layers.smooth && !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  function render() {
    if (!s.history || !onReview()) return
    updateDetection()
    const e = selected()
    const live = !e && s.panel === 'tactics' ? s.report?.events.at(-1) : null
    const event = e || (live && s.time - live.known < 1.4 ? live : null)
    const at = videoTime()
    const rest = trainingRest(s.history, at)
    const smooth = smoothing()
    const moving = s.playing || Boolean(s.job && !s.job.paused)
    $('motionLegend').hidden = !smooth
    visual = renderCourt(court, s.history, rest?.still ?? (watch.active ? at : s.time), {
      ...desk.view(),
      separateResult: watch.active && $('videoHome').hidden,
      design:
        !watch.active && !s.compare && s.layers.guide && s.history.record.designs?.length
          ? reviewDesigns(s.history, {
              side: s.side,
              from: s.report?.from,
              until: at,
              latest: true,
              collecting: !!s.job
            }).find((row) => at <= row.end + 1e-7 && ['open', 'ready', 'short'].includes(row.status))
          : null,
      priorCamera: smooth && !rest && (moving || (s.camera === 'real' && visual?.time === at)) ? visual?.chart : null,
      playing: moving && !rest,
      playback: true,
      analyzing: Boolean(s.job),
      previous: moving && smooth ? s.job?.preview : null,
      side: s.side,
      ...s.layers,
      smooth,
      focus: s.player,
      compare: watch.active ? false : s.compare,
      event: watch.active ? null : event,
      choice: watch.active ? null : s.choice,
      start: s.report?.from || 0
    })
    const verdict = visual?.resultBadge
    if (resultRow.hidden !== !verdict) resultRow.hidden = !verdict
    if (verdict && resultLabel.textContent !== verdict.text) {
      resultLabel.textContent = verdict.text
      resultLabel.style.backgroundColor = verdict.color
    }
    if (s.job) s.job.preview = moving && smooth && (reader.type==='file' || s.job.synced) ? visual : null
    const {source,config}=s.history.record
    const observed=s.history.frames[visual?.index ?? currentFrame(s.history.frames,at)]
    const screenOnly=(visual?.frame || observed)?.status==='unmapped'
    desk.screenSpace(screenOnly)
    const motionNote = moving && !s.job && smooth && !basket && config.camera==='pan'
      ? '빈 원은 화면 밖 이동 추정' : '흐린 점은 잠시 가려진 위치'
    if($('motionLegend').textContent!==motionNote)write('motionLegend',motionNote)
    if(observed?.ball?.ray)hasDepth.add(s.history.frames)
    const estimated=moving && smooth && !visual?.decision &&
      (hasDepth.has(s.history.frames) || !basket && config.camera==='pan')
    const legend=screenOnly ? '화면 속 공' : ['demo','coordinates'].includes(source) ? '공'
      : estimated ? (basket ? '점선 · 공 높이 추정' : s.layers.guide ? '점선은 추정 경로 · 옅은 띠는 거리 미확인' : '점선 · 공 비행 추정')
      : config.anchors?.length || config.autoCourt ? '공 바닥 투영' : '화면 속 공'
    if($('ballLegend').textContent!==legend)write('ballLegend',legend)
    const liveTennis = Boolean(!basket && sharing() && s.job && !s.hideVideo)
    watch.update(at, commentary, {
      force: !!rest,
      smooth,
      courtFrame: visual?.frame,
      courtSample: !s.job && smooth ? observed : null,
      pictureReady: !sharing() || !!(s.job?.synced && !$('frozen').hidden),
      liveBall: liveTennis,
      liveMap: smooth && moving && visual
        ? cue => liveCourtMap(cue, observedBall(visual, s.history.frames[visual.index]))
        : null,
      ballLight: liveTennis ? liveLight : hasSource() && !s.hideVideo && !s.job
        ? (t,playing)=>courtLight(s.history,t,playing,video) : null,
      pauseForChoice: !s.job && !sharing() ? pauseForChoice : null,
      playing: moving,
      startTime: s.start,
      endLabel: !s.job && !s.playing && at >= end()-.001 ? '분석 구간 끝' : '',
      seekable: !s.job, source: s.job ? (s.job.paused ? '분석 대기' : sharing() ? '중계 분석' : '분석 중') :
        s.history.record.source === 'demo' ? '가상 훈련' : s.history.record.source === 'coordinates' ? '경기 좌표' : '다시보기'
    })
    const label = e?.gap
      ? s.compare === 'arrival'
        ? '공백 후 '
        : '공백 전 '
      : e?.pass
        ? s.compare === 'arrival'
          ? '수신 '
          : '패스 출발 '
        : e?.exchange
          ? s.compare === 'arrival'
            ? '상대 타점 '
            : '첫 타점 '
          : '출발 '
    const msg = s.pick
      ? '코트에 ' + (s.pick.type === 'position' ? '선수 위치' : '착지점') + ' 찍기'
      : s.compare && e
        ? label + clock(videoTime()) + ' · 비교 중'
        : ''
    alert('modeFlag', msg)
    const position = watch.active ? at : s.time
    $('timebar').value = position
    const fraction = end() > s.start ? (position - s.start) / (end() - s.start) : 0
    $('played').style.width = clamp(fraction, 0, 1) * 100 + '%'
    write('clock', clock(position) + ' / ' + clock(end()))
    $('focusReset').hidden = !s.player
    overlay()
  }
  function scopeStart() {
    const key = value('scopePeriod')
    if (key === 'custom') return clamp(+$('from').value, s.start, s.time)
    return key !== '0' ? Math.max(s.start, s.time - Number(key)) : s.start
  }
  function refresh(force = true) {
    if (!s.history || !onReview()) return
    const now = win.performance.now()
    const sameView = s.report?.now.status === s.history.frames[currentFrame(s.history.frames,s.time)]?.status
    if (!force && sameView && now - lastRender < (s.job ? 340 : 240)) {
      render()
      return
    }
    lastRender = now
    const d = s.history.record
    s.report = inspectCourt(s.history, s.time, { from: scopeStart(), side: s.side, confirmed: s.confirmed })
    const r = s.report
    if (!selected()) clearPickUnlessEditing()
    const status = {
      off: ['경기 화면 대기', '분석 가능한 구도를 기다립니다.'],
      cut: ['화면 전환', '코트 기준점을 다시 확인하고 있습니다.'],
      unmapped: [
        r.now.players.length || r.now.ball ? '화면 위치 추적' : '선수와 공 탐색 중',
        '선수 '+r.now.players.length+'명 · 공 '+(r.now.ball?'관측':'탐색 중')+
          (d.config.autoCourt ? ' · 코트 선을 찾고 있습니다.' : ' · 영상에 보이는 위치입니다.')
      ],
      ignored: ['검토 제외', '이 구간은 집계에서 제외됩니다.'],
      empty: ['표본 대기', '분석한 첫 장면을 기다립니다.']
    }[r.now.status]
    const rest = trainingRest(s.history, s.time)
    write('phase', rest ? '훈련 휴식' : status?.[0] || r.context.label)
    write('phaseCaption', rest ? '' : status?.[1] || r.context.why)
    write(
      'sampleBadge',
      r.now.players.length +
        '명 · 공 ' +
        (r.now.ball ? '관측' : '미확인') +
        (r.now.status === 'unmapped' ? ' · 화면 위치' : d.config.autoCourt && r.now.status==='play' ? ' · 코트 자동 보정' : ' · 보정 '+percent(r.coverage.mapRate))
    )
    write(
      'explain',
      s.player
        ? '선택 ' + (s.history.rev.alias.get(s.player) || s.player)
        : r.now.status==='unmapped'
          ? '화면 안의 이동 경로'
        : basket
          ? '점선은 패스 선택지'
          : '연두색 원은 복귀 기준'
    )
    $('timebar').min = s.start
    $('timebar').max = end()
    $('undo').disabled = !d.edits.length || !!s.job
    for (const id of ['beginReview', 'previous', 'play', 'next', 'timebar', 'endReview', 'applyWindow'])
      $(id).disabled = !!s.job
    for (const id of ['download', 'downloadCsv', 'savePlayers']) $(id).disabled = !d.frames.length
    for (const k of ['A', 'B']) pressed($('team' + k), k === s.side)
    desk.update()
    renderEvents(doc, s, act)
    const typing = $('insight').contains(doc.activeElement) && doc.activeElement?.matches('textarea,input,select')
    if (force || !typing) renderPanel(doc, s, act)
    render()
  }
  function clearPickUnlessEditing() {
    if (s.eventKey) clearPick()
  }
  function goto(t, keep = false) {
    if (s.job) return
    resetMini()
    visual = null
    watch.resetMiniReview()
    pause()
    if (!keep) clearPick()
    s.time = clamp(t, s.start, end())
    s.page = 0
    refresh()
    sync()
  }
  function tick(now) {
    if (!s.playing) return
    const until = clipEnd ?? end()
    const elapsed = Math.max(0, (now - prevTick) / 1000)
    prevTick = now
    const speed = Number(value('rate'))
    // A stalled decoder must never advance the review clock by wall time.
    if (hasSource() && reader.type === 'file') {
      if (video.error) {
        pause()
        tip('원본 영상을 읽지 못해 재생을 멈췄습니다.')
        refresh()
        return
      }
      if(video.ended) s.time = until
      else if(!video.seeking && video.readyState >= 2 && !video.paused)
        s.time=clamp(video.currentTime,s.start,until)
      else {
        request=win.requestAnimationFrame(tick)
        return
      }
    } else s.time=clamp(s.time+speed*elapsed,s.start,until)
    if (s.time >= until - 0.001) {
      s.time = until
      pause()
      refresh()
      sync()
      return
    }
    refresh(false)
    request = win.requestAnimationFrame(tick)
  }
  function play(until = null) {
    if (s.job) return
    if (s.playing) {
      pause()
      refresh()
      sync()
      return
    }
    if (s.time >= end() - 0.001) goto(s.start)
    clearPick()
    s.page = 0
    clipEnd = until
    s.playing = true
    write('play', 'Ⅱ')
    $('play').setAttribute('aria-label', '일시 정지')
    if (hasSource() && reader.type === 'file') {
      const run=++mediaRun
      sync()
      pictures.start()
      video.playbackRate=Number(value('rate'))
      video.play()?.catch(() => {
        if(run!==mediaRun || !s.playing)return
        pause()
        refresh()
        tip('원본 영상을 재생할 수 없어 전술판도 멈췄습니다. 재생을 다시 눌러 주세요.')
      })
    }
    prevTick = win.performance.now()
    request = win.requestAnimationFrame(tick)
  }
  function step(k) {
    const i = currentFrame(s.history.frames, s.time)
    const at = s.history.frames[i]
    const offset = k < 0 && at?.t < s.time - 0.0001 ? 0 : k
    goto(s.history.frames[i + offset]?.t ?? (k > 0 ? end() : s.start))
  }
  function rebuild(key) {
    pause()
    resetMini()
    watch.reset()
    endTraining(s.history.record)
    s.history = new CourtHistory(s.history.record)
    s.pick = null
    if (!key) clearPick()
    else s.eventKey = key
    refresh()
    sync()
  }
  const act = {
    goto,
    evt(e) {
      if (!e || s.job) return
      s.panel = 'tactics'
      const range = s.browse ?? { from: s.report.from, to: s.time }
      clearPick()
      s.browse = range
      s.followCard = true
      s.eventKey = e.key
      goto(e.known, true)
    },
    page(n) {
      s.page = n
      renderEvents(doc, s, act)
    },
    focus(id, panel) {
      pause()
      clearPick()
      s.player = id || null
      if (panel) s.panel = panel
      refresh()
      sync()
    },
    compare(e, id, mode = true) {
      pause()
      const prev = s.choice
      s.choice = id || null
      s.compare = s.compare === mode && s.eventKey === e.key && prev === s.choice ? false : mode
      s.eventKey = e.key
      s.layers.guide = true
      pressed(doc.querySelector('[data-layer="guide"]'), true)
      refresh()
      sync()
    },
    clip(e) {
      if (s.job) return
      goto(Math.max(s.start, e.t - 1.6))
      play(Math.min(end(), e.known + 1.1))
    },
    cancelDesign(t) {
      const d = s.history.record
      const target = d.designs?.find((p) => p.side === s.side && p.t === t)
      if (!target) return
      s.removedDesign = target
      d.designs = d.designs.filter((p) => p !== target)
      refresh()
      $('undoDesign')?.focus({ preventScroll: true })
    },
    undoDesign() {
      const row = s.removedDesign
      if (!row || row.side !== s.side) return
      putDesign(s.history.record, row)
      s.removedDesign = null
      refresh()
      $('placeTeam')?.focus({ preventScroll: true })
    },
    design() {
      const target = s.report.now
      pause()
      s.compare = false
      s.pick = null
      sync()
      render()
      designEditor(doc, s.history, s.side, target, () => {
        s.removedDesign = null
        s.layers.guide = true
        pressed($('tacticLines'), true)
        refresh()
        $('placeTeam')?.focus({ preventScroll: true })
      })
    },
    plan(p, split = false) {
      const d = s.history.record
      if (!d.frames.length) return
      try {
        setTeamPlan(d, s.side, s.report.now.t, p, split)
      } catch (e) {
        fail(e)
        return
      }
      refresh()
    },
    merge() {
      const d = s.history.record
      d.planChanges = d.planChanges.filter((q) => q.side !== s.side || q.t !== s.report.plan.since)
      refresh()
    },
    plansCsv() {
      save(
        'plans.csv',
        planCsv(s.history, { until: s.time, confirmed: s.confirmed, collecting: !!s.job }),
        'text/csv;charset=utf-8'
      )
    },
    exchangeCsv() {
      save('exchanges.csv', exchangeCSV(s.report), 'text/csv;charset=utf-8')
    },
    pick(type, id) {
      pause()
      s.compare = false
      s.pick = s.pick?.type === type ? null : { type, ...(id ? { id } : {}) }
      refresh()
      sync()
    },
    add(edit, key) {
      if (s.job) return
      try {
        const rows = Array.isArray(edit) ? edit : [edit]
        for (const q of rows) validateEdit(q)
        if (rows.length + s.history.record.edits.length > 20000) throw Error('정정 내역 한도에 도달했습니다.')
        s.history.record.edits.push(...rows)
        clear()
        rebuild(key)
      } catch (err) {
        fail(err)
      }
    },
    result(key) {
      if (s.job || s.playing || s.compare || s.report.now.status !== 'play') return
      const d = s.history.record
      const t = s.report.now.t
      const index = d.notes.findIndex(q => q.t === t && confirmedResult(sport, q))
      const note = resultNote(sport, s.side, t, key)
      if (index >= 0) d.notes.splice(index, 1)
      if (note) {
        if (d.notes.length >= 10000) return fail('메모 개수를 확인하세요.')
        d.notes.push(note)
      }
      refresh()
    },
    note(t, text) {
      if (!text) return
      const d = s.history.record
      if (d.notes.length >= 10000 || text.length > 1200) return fail('메모의 길이 또는 개수를 확인하세요.')
      d.notes.push({ t, text, side: s.side, id: s.player })
      s.draft = ''
      refresh()
    }
  }

  const desk = courtDesk({
    doc,
    s,
    sport,
    act,
    pause,
    refresh,
    render,
    layout: mediaLayout,
    sync,
    resize: () => {
      inputs.resize()
      fitCourt()
    }
  })
  const reportBox = matchReport(doc, s, save, ({ at, side, panel, id, event }, from, until) => {
    clearPick()
    s.player = id || null
    if (side === 'A' || side === 'B') s.side = side
    $('scopePeriod').value = '0'
    $('windowFields').hidden = true
    if (event) {
      $('eventFilter').value = 'all'
      s.browse = { from, to: until }
      act.evt(event)
    } else {
      s.panel = panel
      goto(at)
    }
    const target = (event && $('evidence')) || $('insight')
    target.scrollIntoView?.({ block: 'nearest' })
  })
  $('report').onclick = () => {
    if (!onReview() || !s.history?.frames.length) return
    pause()
    refresh()
    reportBox.open(videoTime())
  }
  function show(d, t, team = 'A', scene, workspace) {
    reportBox.close()
    closeDesign(doc)
    visual = miniCamera = movingFrame = null
    s.scene = scene
    $('videoCredit').hidden = !scene?.credit
    if (scene?.credit) {
      $('videoSource').href = scene.source
      $('videoLicense').href = scene.license
    }
    $('courtSample').hidden=!scene
    $('courtSample').open=false
    write('sceneHint',scene?.hint??'')
    write('sceneOrigin',scene?.credit || (!scene?'':basket?
      'SkillCorner · 스페인 ACB 114086 · 화면 밖 위치의 추정값도 포함합니다. 번호는 장면 안에서만 유효해요.':
      'TrackNet · '+(scene.id==='cross'?'02-08':'07-04')+' 단식 영상 분석 · ACE-Rallies의 카메라 보정값을 썼어요. 공의 바닥 투영과 실제 착지는 다를 수 있어요.'))
    watch.reset(true)
    pause()
    visual = null
    clearPick()
    Object.assign(s, {
      history: new CourtHistory(d),
      removedDesign: null,
      side: team === 'B' ? 'B' : 'A',
      draft: '',
      report: null,
      hideVideo: false,
      start: d.frames[0]?.t ?? t,
      time: t,
      panel: 'tactics',
      player: null,
      confirmed: false,
      page: 0
    })
    if (!workspace?.switching) desk.initialise(workspace)
    else {
      s.hideVideo = workspace.hideVideo
      if (s.coach) s.panel = workspace.panel
    }
    $('review').hidden = false
    $('configure').hidden = true
    $('progress').hidden = !s.job
    $('eventFilter').value = 'all'
    $('scopePeriod').value = '0'
    $('checked').checked = false
    $('windowFields').hidden = true
    $('from').value = s.start
    $('to').value = Math.max(end(), t)
    for (const [i, k] of ['A', 'B'].entries()) {
      write('team' + k, k + ' · ' + d.teams[i])
      write('legend' + k, d.teams[i])
    }
    const name = scene?.credit ? (hasClip(scene.id) ? '실경기 영상' : '경기 좌표 복기') : scene ? '경기 좌표 복기' : { demo: '가상 훈련', file: '파일 기록', screen: '화면 기록', manual: '수동 기록', coordinates: '경기 좌표' }[d.source]
    write('sourceTag', name + (basket ? '' : d.config.match === 'doubles' ? ' · 복식' : ' · 단식'))
    $('sourceTag').className = 'source sv-source ' + d.source
    bindAudio(d)
    mediaLayout()
    refresh()
    sync()
  }
  const setBusy = (busy) => {
    for (const id of ['load', 'screen', 'movieExample', 'practice', 'pairPractice', 'import', 'attach']) $(id).disabled = busy
    $('progress').hidden = !busy
    $('pauseJob').disabled = false
    write('pauseJob', '일시 정지')
  }
  function onEnded() {
    watch.audio.endLive()
    if (sharing()) reader.stop()
    if (s.job) s.job.abort()
    else if (!onReview()) {
      inputs.reset()
      tip('중계 창 연결을 종료했습니다.')
    }
  }
  function stopSharing() {
    if (sharing() || reader.capturePending) onEnded()
  }
  const onShow = () => !win.frameElement?.closest('[hidden]')
  function setConfig(keepMovie=false) {
    if (s.history) s.history.record.broadcastSpeech = watch.audio.snapshot().broadcastSpeech
    watch.audio.bind()
    voice.reset()
    reportBox.close()
    closeDesign(doc)
    desk.initialise()
    pause()
    if (!keepMovie) inputs.reset()
    write('sourceTag', '영상 설정')
    $('sourceTag').className = 'source sv-source'
    $('attach').hidden = true
    $('coachToggle').disabled = $('report').disabled = $('download').disabled = $('downloadCsv').disabled = true
    $('cancelSetup').hidden = !s.history
  }
  async function collect(config, teams, start, endTime) {
    if (s.job) return
    const job = (s.job = new win.AbortController())
    job.paused = false
    job.until = endTime
    const file = !sharing()
    const prior = s.history
    const d = {
      format: 'sports-vision.court',
      version: 1,
      sport,
      teams,
      config,
      source: reader.type,
      duration: start,
      frames: [],
      edits: [],
      notes: []
    }
    s.job = job
    job.began = win.performance.now()
    setBusy(true)
    show(d, start, 'A', file && reader.recordingSport === sport ? reader.recordingScene : undefined)
    write('activity', file ? '영상 분석 중' : '화면 분석 중')
    write('progressText', '첫 화면 처리 중')
    $('progressBar').hidden = !file
    $('progressBar').removeAttribute('value')
    if (!file && !basket) job.probe = doc.createElement('canvas')
    const playback=job.playback=courtStream({
      doc,reader,shown:$('frozen'),fps:config.fps,smooth:smoothing,
      paint({at,synced,stalled}){
        if (job!==s.job || job.paused || job.signal.aborted) return
        job.synced=synced && at>=s.time
        if (!job.synced) job.preview=null
        s.time=Math.max(s.time,at)
        if (job.probe) {
          job.marker = job.synced && !stalled
            ? liveTennisBall(s.history.frames, s.time, $('frozen'), job.probe)
            : null
        }
        if (!file) {
          const now=win.performance.now()/1000
          if(job.statusAt==null || now-job.statusAt>=.35 || stalled!==job.stalled || synced!==job.aligned){
            job.statusAt=now
            job.stalled=stalled
            job.aligned=synced
            job.health=captureHealth({frames:s.history.frames,config,at:s.time,clock:now-job.baseline,
              synced:job.synced,since:job.since,stalled})
            const {label,detail}=job.health
            write('progressText',[clock(s.time),label,detail].filter(Boolean).join(' · '))
          }
        }
        refresh(false)
      }
    })
    job.enteringWatch = !file && $('watchAtStart').checked
    updateDetection()
    job.signal.addEventListener('abort', () => {
      playback.stop()
      if (!file) $('overlay').hidden = true
    }, { once: true })
    let fault
    try {
      await streamFrames({
        now:()=>win.performance.now()/1000,
        recent: playback.recent,
        onClock:(origin, withHistory)=>{
          job.baseline=origin
          watch.audio.begin(voice.settings())
          playback.start(origin, withHistory)
        },
        reader,
        client,
        source: reader,
        config,
        start,
        end: endTime,
        signal: job.signal,
        paused: () => job.paused,
        onSample: (frame) => {
          if (job !== s.job) return
          s.history.push(frame)
          if (file && !job.paused) {
            const elapsed = (win.performance.now() - job.began) / 1000
            const speed = d.frames.length / Math.max(0.001, elapsed)
            $('progressBar').value = (frame.t - start) / (endTime - start)
            write('progressText',`${clock(frame.t)} / ${clock(endTime)} · ${d.frames.length}장 · 처리 ${speed.toFixed(1)}장/초`)
          }
          if(!job.paused) playback.sample(frame.t)
          if (job.enteringWatch && sharing() && !job.signal.aborted) {
            job.enteringWatch = false
            watch.enter(false)
            updateDetection()
          }
        }
      })
    } catch (e) {
      fault = e
    } finally {
      playback.stop()
      if (!file) watch.audio.endLive()
      else if (job.signal.aborted || fault) watch.audio.cancelFile()
      if (job.probe) job.probe.width = job.probe.height = 0
      if (sharing()) reader.stop()
      voice.stream(null)
      if (job === s.job) {
        s.job = null
        setBusy(false)
        if (!d.frames.length) {
          s.history = prior
          if (file) {
            $('configure').hidden = false
            $('review').hidden = true
            $('previewHome').append($('media'))
            inputs.paint()
          } else setConfig()
          tip('수집된 표본이 없습니다. 시작 장면과 처리 설정을 확인하세요.')
        } else {
          if (file && !fault && !job.signal.aborted) d.duration = endTime
          s.time = d.duration
          s.start = d.frames[0].t
          $('from').value = s.start
          $('to').value = s.time
          mediaLayout()
          watch.audio.refresh()
          refresh()
          sync()
          tip(
            (fault || job.signal.aborted ? '중단 지점까지 ' : '분석 완료 · ') +
              d.frames.length +
              '개 표본 · 후보 ' +
              s.history.events.length +
              '개. ' + (file && needsCalibration()
                ? '코트를 찾지 못한 구간이 있습니다. ‘기준점으로 다시 분석’에서 선 교차점 네 곳을 지정하세요.'
                : 'JSON으로 저장하면 원본 영상 없이도 복기할 수 있습니다.')
          )
          // A recording is ready once it has been read to the end. Start from
          // the beginning, unless the viewer has gone back to the home page or
          // is already watching, reading a report or marking the court.
          const busy = watch.active || s.pick || doc.querySelector('dialog[open]')
          if (file && !fault && !job.signal.aborted && $('watchAtStart').checked && onShow() && !busy) {
            goto(s.start)
            watch.enter(false)
            play()
          }
        }
        if (fault) fail(fault)
      }
    }
  }
  const inputs = sourceControls({
    doc,
    voice,
    sport,
    reader,
    fail,
    tip,
    guard,
    start: collect,
    back: keepMovie => {
      if (s.history) show(s.history.record, s.time, s.side, keepMovie ? s.scene : undefined)
      else show(courtDemo(sport), 5.1)
    },
    save,
    onEnded,
    focus: ([u, v]) => {
      if (sharing() && !s.job?.synced) return
      const p = s.report.now.players
        .filter((p) => Math.abs(p.u - u) <= p.w / 2 && v <= p.v && p.v - v <= p.h)
        .sort((a, b) => Math.abs(u - a.u) - Math.abs(u - b.u))[0]
      if (p) act.focus(p.id, s.panel === 'review' ? 'review' : 'players')
    }
  })
  async function open({
    view = 'demo',
    miniGame = false,
    id,
    file,
    t,
    match,
    team,
    data,
    watchWhenReady,
    angle,
    switching = false,
    camera,
    coach,
    tab
  } = {}) {
    if (active()) throw Error('진행 중인 분석이나 중계 창 연결을 먼저 종료하세요.')
    const workspace = { switching, camera, coach, tab, hideVideo: s.hideVideo, panel: s.panel }
    const key = ++session
    loadingMovie?.abort()
    loadingMovie = null
    if(!switching)angles.clear()
    const scene = view === 'video' ? recordingFor(sport,angle) : view === 'scene' && findScene(sport,id)
    if (view === 'video') {
      if (offline && !clips?.[scene.id]) throw Error('실경기 영상은 Mighty Sports 로컬 앱에서 열어 주세요.')
      const pending = loadingMovie = new win.AbortController()
      pause()
      clear()
      tip('실경기 영상과 분석 기록을 여는 중입니다.')
      try {
        let record=angles.get(scene.id)
        const cached=!!record
        if (!record && clips) record = readCourt(JSON.stringify(clips[scene.id]))
        if(!record){
          const response = await win.fetch('./court-' + scene.id + '.json', { signal: pending.signal })
          if (!response.ok) throw Error('예시 영상의 분석 기록을 읽을 수 없습니다.')
          record = readCourt(await response.json())
        }
        if (key !== session) return
        if (record.sport !== sport || record.source !== 'file') throw Error('예시 영상의 종목이 일치하지 않습니다.')
        if (hasClip(scene.id)) {
          const duration = await reader.recording(sport, pending.signal, angle, bundledMovie(scene.id))
          if (key !== session) return
          if (!Number.isFinite(duration) || Math.abs(duration-(cached?scene.duration:record.duration)) > .12)
            throw Error('영상의 길이가 분석 기록과 다릅니다.')
        } else {
          reader.stop()
        }
        clear()
        show(
          record,
          clamp(Number.isFinite(t) ? t : scene.at, record.frames[0].t, record.duration),
          team,
          scene,
          workspace
        )
      } catch (err) {
        if (key !== session) return
        reader.stop()
        mediaLayout()
        clear()
        throw err
      } finally {
        if (loadingMovie === pending) loadingMovie = null
      }
      return
    }
    if(view==='scene'){
      data=await openScene(sport,id)
      t??=scene.at
      view='record'
    }
    if (view === 'record' || view === 'demo') {
      if (view === 'record' && file?.size > 360 * 1024 * 1024)
        throw Error('기록 파일 크기를 확인하세요. 360MB 이하로 분할해서 여세요.')
      const d =
        view === 'record'
          ? readCourt(data ?? (await file.text()))
          : courtDemo(sport, match === 'doubles' ? 'doubles' : 'singles', { miniGame })
      if (view === 'record') endTraining(d)
      if (d.sport !== sport)
        throw Error('기록의 종목이 다릅니다. ' + courtShapes[d.sport].label + '에서 열어 주세요.')
      if (key !== session || active()) return
      clear()
      reader.stop()
      const at = Number.isFinite(t)
        ? clamp(t, d.frames[0].t, d.duration)
        : view === 'record'
          ? d.duration
          : basket
            ? 5.1
            : 6.4
      show(d, at, team, scene, workspace)
      return
    }
    if (!['new', 'screen'].includes(view)) throw Error('지원하지 않는 보기입니다.')
    if (offline) throw Error('영상 분석은 로컬 서버에서 시작하세요.')
    clear()
    setConfig()
    $('watchAtStart').checked = watchWhenReady ?? (view === 'screen')
    $('setupMore').open = view === 'new' && !$('watchAtStart').checked
    inputs.paint()
    $('choose').hidden = view === 'screen'
    if (match === 'doubles' && !basket) $('match').value = match
    if (file) await inputs.file(file)
  }
  $('sportGlyph').append(glyph(doc, basket))
  doc.title = label + ' 전술판 · Mighty Sports'
  doc.body.dataset.sport = sport
  $('masthead').hidden = win.parent !== win
  write('heading', label + ' 중계 동작 분석')
  write(
    'description',
    basket
      ? '선수와 공의 움직임에서 패스, 공간 활용, 수비 간격을 확인합니다.'
      : '두 타점을 연결해 샷 방향과 상대의 이동, 복귀 위치를 확인합니다.'
  )
  $('pairPractice').hidden = basket
  for (const item of doc.querySelectorAll('.online')) item.hidden = !!offline
  if (clips) $('movieExample').hidden = false
  if (!hasClip(recordingFor(sport).id)) write('movieExample', '실경기 좌표')
  const angles=new Map()
  const changeAngle=(angle)=>guard(async()=>{
    if(loadingMovie || active() || $('angles').hidden || s.scene?.angle===angle)return
    const at=videoTime(),resume=s.playing
    angles.set(s.scene.id,s.history.record)
    const old=s.scene
    try{
      await open({view:'video',angle,t:at,team:s.side,switching:true})
      if(resume && s.scene?.angle===angle && !s.playing && s.time<end()-.001)play()
    }catch(err){
      if(s.scene===old && angles.has(old.id) && !reader.type)
        await open({view:'video',angle:old.angle,t:at,team:s.side,switching:true})
      throw err
    }
  })
  $('angleTop').onclick=changeAngle('top')
  $('angleSide').onclick=changeAngle('side')
  $('movieExample').onclick = guard(() => open({ view: 'video' }))
  $('recheckVideo').onclick = guard(async () => {
    const recover = needsCalibration()
    if (active() || offline || (!s.scene?.credit && !recover) || reader.type !== 'file' || !hasSource()) return
    setConfig(true)
    $('setupMore').open = true
    await inputs.preset(s.history.record)
    tip(recover
      ? '수동 보정 영역을 고른 뒤 안내도 순서대로 영상에 기준점 네 곳을 찍으세요. 취소하면 기존 기록으로 돌아갑니다.'
      : '예시 영상의 기준점과 설정을 불러왔습니다. 종료 시각을 줄이면 일부만 분석할 수 있습니다.')
  })
  $('practice').onclick = guard(() => open({ view: 'demo' }))
  $('pairPractice').onclick = guard(() => open({ view: 'demo', match: 'doubles' }))
  $('screen').onclick = guard(() => open({ view: 'screen' }))
  $('import').onclick = () => $('jsonFile').click()
  $('jsonFile').onchange = guard((e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (file) return open({ view: 'record', file })
  })
  const choose = (attach) => {
    asAttachment = attach
    $('videoFile').click()
  }
  $('load').onclick = $('choose').onclick = () => choose(false)
  $('attach').onclick = () => choose(true)
  $('videoFile').onchange = guard(async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    if (active()) throw Error('수집 중에는 영상을 변경할 수 없습니다.')
    if (asAttachment) {
      pause()
      try {
        const duration = await reader.file(file)
        if (duration < end() - 0.2) throw Error('영상 길이가 기록보다 짧습니다. 원본 파일과 시각을 확인하세요.')
        endTraining(s.history.record)
        s.hideVideo = false
        tip('같은 시각에 맞춰 원본을 연결했습니다. 영상의 출처와 장면이 일치하는지 확인하세요.')
      } catch (err) {
        reader.stop()
        throw err
      } finally {
        watch.audio.refresh()
        mediaLayout()
        sync()
        render()
      }
    } else await open({ view: 'new', file })
  })
  $('download').onclick = guard(() => save('game.json', snapshot()))
  $('downloadCsv').onclick = guard(() => save('events.csv', eventCsv(s.report), 'text/csv;charset=utf-8'))
  $('savePlayers').onclick = guard(() => save('players.csv', rosterCsv(s.report, sport), 'text/csv;charset=utf-8'))
  function pauseAnalysis() {
    if (!s.job) return
    s.job.paused = !s.job.paused
    watch.audio.pause(s.job.paused)
    const now=win.performance.now()
    if(s.job.paused){
      s.job.pausedAt=now
      s.job.health=null
      s.job.preview=null
      s.job.marker = null
      if (s.job.probe) s.job.probe.width = s.job.probe.height = 0
      write('progressText',clock(end())+' · 분석 일시 정지')
      s.job.playback?.pause()
      s.job.synced=false
      s.time=end()
    }else{
      s.job.began+=now-s.job.pausedAt
      s.job.since=now/1000-s.job.baseline
      s.job.statusAt=null
      write('progressText','다음 화면 대기')
    }
    write('pauseJob', s.job.paused ? '계속' : '일시 정지')
    write('activity', s.job.paused ? '분석 대기' : sharing() ? '화면 분석 중' : '영상 분석 중')
    render()
  }
  $('pauseJob').onclick = pauseAnalysis
  $('finish').onclick = () => {
    s.job?.abort()
    if (sharing()) reader.stop()
  }
  for (const a of buttons('data-side'))
    a.onclick = () => {
      clearPick()
      s.player = null
      s.side = a.dataset.side
      s.page = 0
      refresh()
      sync()
    }
  for (const a of buttons('data-layer'))
    a.onclick = () => {
      const k = a.dataset.layer
      s.layers[k] = !s.layers[k]
      pressed(a, s.layers[k])
      if(k==='smooth' && s.job){
        s.job.playback?.pause()
        s.job.preview=null
        s.job.synced=false
        s.time=end()
      }
      render()
    }
  for (const a of buttons('data-panel'))
    a.onclick = () => {
      s.panel = a.dataset.panel
      s.pick = null
      s.compare = false
      if (['review', 'plan', 'players'].includes(s.panel)) pause()
      refresh()
      sync()
    }
  $('toggleVideo').onclick = () => {
    s.hideVideo = !s.hideVideo
    mediaLayout()
    render()
  }
  $('focusReset').onclick = () => act.focus(null)
  $('beginReview').onclick = () => goto(s.start)
  $('endReview').onclick = () => goto(end())
  $('previous').onclick = () => step(-1)
  $('next').onclick = () => step(1)
  $('timebar').oninput = (e) => goto(+e.target.value)
  $('eventFilter').onchange = () => {
    s.page = 0
    renderEvents(doc, s, act)
  }
  $('unpin').onclick = () => goto(s.time)
  $('play').onclick = () => play()
  $('rate').onchange = () => {
    if (reader.type === 'file') video.playbackRate = Number(value('rate'))
  }
  $('undo').onclick = () => {
    if (!s.job && s.history.record.edits.length) {
      s.history.record.edits.pop()
      rebuild()
    }
  }
  $('scopePeriod').onchange = () => {
    clearPick()
    s.page = 0
    const custom = value('scopePeriod') === 'custom'
    $('windowFields').hidden = !custom
    if (custom) {
      pause()
      $('from').value = s.report.from
      $('to').value = s.time
    }
    sync()
    refresh()
  }
  $('applyWindow').onclick = guard(() => {
    const a = $('from').valueAsNumber,
      b = $('to').valueAsNumber
    if (!(a >= s.start && b <= end() && b > a)) throw Error('관측 시간 안에서 시작과 끝을 정하세요.')
    goto(b)
  })
  $('checked').onchange = () => {
    watch.reset()
    s.confirmed = $('checked').checked
    s.page = 0
    clearPick()
    refresh()
    sync()
  }
  court.onclick = (e) => {
    if (!visual || desk.ignoreTap()) return
    const { width: w, height: h, left: x, top: y } = court.getBoundingClientRect()
    const a = alignOverlay(w, h, court.width, court.height)
    const uv = relativePoint({ ...a, left: x + a.x, top: y + a.y }, e.clientX, e.clientY)
    if (!uv) return
    const point = { x: uv[0] * court.width, y: uv[1] * court.height }
    if (s.pick) {
      if (visual.chart.screen) return tip('코트가 확인된 시각에 실제 위치를 찍을 수 있습니다.')
      const at = mapClick(visual.chart, point)
      if (!at || at.x < -6 || at.y < -4 || at.x > visual.chart.w + 6 || at.y > visual.chart.h + 4)
        return tip('코트 안이나 바로 주변을 선택하세요.')
      act.add({ ...s.pick, ...at, t: s.report.now.t })
      return
    }
    const p = nearestDot(visual.chart, point, visual.frame.players)
    if (p) act.focus(p.id, s.panel === 'review' ? 'review' : 'players')
  }
  // A portable viewer can replace a court with a different sport in-place.
  // All document-level shortcuts belong only to the mounted court.
  const lifetime = new win.AbortController()
  const { signal } = lifetime
  const observer =
    win.ResizeObserver &&
    new win.ResizeObserver(() => {
      if (!signal.aborted && fitCourt()) render()
    })
  observer?.observe(court)
  function dispose() {
    if (signal.aborted) return
    observer?.disconnect()
    lifetime.abort()
    closeDesign(doc)
    reportBox.close()
    loadingMovie?.abort()
    ++session
    pause()
    s.job?.abort()
    movies.clear()
    watch.dispose()
    inputs.dispose()
  }
  win.addEventListener(
    'resize',
    () => {
      fitCourt()
      inputs.resize()
      render()
    },
    { signal }
  )
  win.addEventListener(
    'pagehide',
    (e) => {
      if (e.persisted) {
        pause()
        stopSharing()
      } else dispose()
    },
    { signal }
  )
  doc.addEventListener(
    'keydown',
    (e) => {
      if (
        s.job ||
        !onReview() ||
        doc.querySelector('dialog[open]') ||
        e.defaultPrevented ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.target?.closest?.('textarea,select,button,input,[contenteditable]')
      )
        return
      if (e.code === 'Space') {
        e.preventDefault()
        play()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const k = e.key === 'ArrowRight' ? 1 : -1
        if (e.shiftKey) goto(s.time + 5 * k)
        else step(k)
      } else if (e.key === 'Escape') {
        clearPick()
        refresh()
        sync()
      }
    },
    { signal }
  )
  const initial = clips
    ? { view: 'video', t: options.t, team: options.team }
    : options.scene
      ? { view: 'scene', id: options.scene, t: options.t }
      : options.data
        ? { view: 'record', data: options.data, t: options.t }
        : { view: 'demo', t: options.t, match: options.match, miniGame: options.miniGame }
  const ready = open({ ...initial, camera: options.camera })
  ready.catch(fail)
  return { ready, open, active, sharing, pause, snapshot, stopSharing, dispose,
    watch: (on, native = false) => on ? watch.enter(native) : watch.leave(),
    play(key) {
      watch.leadIn(key)
      if (!s.playing) play()
    }
  }
}

if (typeof window !== 'undefined' && window.document?.getElementById('theatre')) {
  const cfg = window.courtReport || {}
  const query = new URLSearchParams(window.location.search)
  const sport = cfg.data?.sport || cfg.sport || query.get('sport')
  const direct = { camera: query.get('camera') }
  if (!window.courtReport) {
    direct.scene = findScene(sport, query.get('scene'))?.id
    if (query.get('t') && Number.isFinite(+query.get('t'))) direct.t = +query.get('t')
  }
  document.querySelector('main')?.insertAdjacentHTML('beforeend', motionCredits)
  window.courtDesk = mountCourt(document, { ...direct, ...cfg, sport })
}
