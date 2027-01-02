import { motionCredits } from '../../web/sport-credits.mjs'
import { finishReader } from './finish.mjs'
import { pictureClock } from '../../web/watch-motion.mjs'
import { createWatch } from '../../web/watch.mjs'
import { setupWords } from '../../web/watch-lines.mjs'
import { soccerLight, soccerMotion, soccerReader, goalReviews } from './commentary.mjs'
import {
  empty,
  atPlayhead,
  shirtSuggestions,
  frameIndex,
  sample,
  creditLink,
  compareReference,
  comparisonHTML,
  checkReference,
  attachReference,
  events,
  latestCollected,
  nextEvidence,
  clipBounds,
  goalTrace,
  playbackBreaks,
  skipToPlay,
  matchClock,
  clockReadings,
  findClock,
  skipped,
  findEvents,
  aggregate,
  kitColors,
  measuredKits,
  confirmTeamColors,
  kitSwatch,
  sideOf,
  sideColor,
  teamName,
  types,
  sources,
  states,
  percent,
  esc,
  seconds,
  intervals,
  time,
  playerOf,
  squad,
  displayPlayer,
  validate,
  csv,
  playerCSV,
  planCSV,
  positionCSV,
  contactCSV,
  reportFile,
  reportStyle,
  resultHTML
} from './match.mjs'
import { interpolate, drawPitch, drawVideo, liveSoccerMap, sparsePicture, watchPitch } from './pitch.mjs'
import { pitchView } from './motion.mjs'
import { createTacticsBoard, createCoach } from './tactics-board.mjs'
import { lens, modelName, touchLabel, poseCounts } from './pose.mjs'
import { reviewBall, ballLabel } from './ball.mjs'
import { processingRate } from './coverage.mjs'
import { chooseShare, preview as sharePreview, screenHealth, liveMiniSamples } from './screen.mjs'
import { lineupText, parseLineup, kickRoster, usesKickRoster, lineupName } from './lineup.mjs'
import { calibration, fieldTools } from './landmarks.mjs'
import { clipPlan, reelRequest } from './clips.mjs'

document.querySelector('main')?.insertAdjacentHTML('beforeend', motionCredits)
const $ = (id) => document.getElementById(id)
const on = (id, fn) => $(id).addEventListener('click', fn)
const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`
const text = (id, s) => {
  const node = $(id)
  const value = String(s ?? '')
  if (node.textContent !== value) node.textContent = value
}
const show = (id, v) => {
  const node = $(id)
  if (node.hidden !== !v) node.hidden = !v
}
const video = $('video'),
  dialog = $('dialog'),
  clock = $('time')
const pictures=pictureClock(video)
const offline = location.protocol === 'file:'
const embedded = window.parent !== window && new URLSearchParams(location.search).get('studio') === '1'
if (embedded) {
  document.querySelector('body > header').hidden = true
  text('library', '축구 기록 목록')
}
const options = { people: true, ball: true, pose: true, zoom: true, tilt: true, selected: null }
let poseModels = []
let sharing = null,
  pendingShare = null
let record = null,
  edits = empty(),
  key = '',
  filter = 'all',
  timeNow = 0,
  playing = false,
  clip = null,
  playRequest = 0,
  movie = '',
  movieFile = null,
  anim = 0,
  lastWall = 0,
  lastDraw = -1,
  lastSummary = -10,
  statsProgress = {},
  nextSummary = Infinity,
  latestPlay = null,
  vidTargets = [],
  mapTargets = [],
  rows = [],
  breaks = [],
  job = null,
  preparing = false,
  opening = false,
  noteTimer,
  follow = false,
  showTime = false,
  nextPoll = null,
  uploadURL = '',
  visibleLimit = 120
let highlighted = null
let selectedTactic = null
const board = createTacticsBoard({
  options,
  redraw: sizeVideo,
  overview(mount) {
    stop()
    open('팀별 전개', '<div id="patternReview"></div>', true)
    mount($('patternReview'), close)
  },
  compare(card, draw, choose) {
    stop()
    open(
      card.title + ' · 단계 비교',
      `<p class="muted">${esc(card.why)}</p>
      ${card.insight ? '<p class="phaseNote">' + esc(card.insight) + '</p>' : ''}
      <p class="muted">같은 각도에서 배치를 비교하세요. 정지 화면을 누르면 해당 시각으로 이동합니다.</p>
      <div id="phaseGallery"></div>`,
      true
    )
    for (const step of card.steps) {
      const button = document.createElement('button')
      button.type = 'button'
      button.innerHTML = `<b>${time(step.t, true)} · ${esc(step.label)}</b><canvas aria-hidden="true"></canvas><span>${esc(step.why)}</span>`
      button.onclick = () => {
        close()
        choose(step.t)
      }
      $('phaseGallery').append(button)
      draw(button.querySelector('canvas'), step)
    }
  },
  jump(t, id) {
    forgetClip()
    selectedTactic = id
    seek(t)
  },
  replay(card) {
    if (clip?.tactic) {
      toggle()
      paint(true)
      return
    }
    if (card) replayTactic(card)
  },
  scope() {
    $('asOf').click()
  }
})
function replayTactic(card, until = Infinity) {
  const start = Math.max(record.settings.start, card.start)
  const end = Math.min(endTime(), card.end, until)
  if (start >= end) return toast('아직 해당 구간을 수집하지 못했습니다.')
  selectedTactic = card.id
  clip = { start, end, tactic: card.id }
  text(
    'clipTitle',
    (showTime || coach.active ? '전술 리플레이' : card.title) + ' · ' + time(start, true) + ' – ' + time(end, true)
  )
  show('reviewClip', false)
  show('clip', true)
  seek(start)
  toggle()
}
function holdMoment(t) {
  forgetClip()
  seek(t)
  if (job?.started) show('followJob', true)
}
const coach = createCoach({
  redraw() {
    sizeVideo()
    paint(true)
  },
  hold: holdMoment,
  jump: holdMoment,
  replay: replayTactic,
  followLive: () => $('followJob').click(),
  commit: save,
  link: choosePlayer,
  download,
  toast
})
const dateTime = (s) => new Date(s * 1000).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })
const round = (t) => Math.round(t * 1000) / 1000
const style = document.createElement('style')
style.textContent = reportStyle
document.head.append(style)
function notice(s = '') {
  text('notice', s)
  show('notice', !!s)
}
function toast(s) {
  text('toast', s)
  show('toast', true)
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => show('toast', false), 3300)
}
function open(title, html, wide = false) {
  text('modalTitle', title)
  // The modal is also used for editing and exports. Only the full
  // match report shares its title bar with the review range controls.
  dialog.querySelector('.modalBar #reportScope')?.remove()
  dialog.querySelector('.modalBar #reportRange')?.remove()
  $('content').innerHTML = html
  const scope = $('content').querySelector('#reportScope')
  dialog.classList.toggle('sv-report', !!scope)
  $('close').querySelector('span').hidden = !scope
  if (scope) {
    $('modalHeading').append($('reportRange'))
    $('close').before(scope)
  }
  dialog.classList.toggle('wide', wide)
  if (!dialog.open) dialog.showModal()
}
function close() {
  dialog.close()
}
on('close', close)
dialog.addEventListener('click', (e) => {
  if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left) close()
})
dialog.addEventListener('close', () => {
  options.selected = null
  paint(true)
})
function save(message = '') {
  if (!record) return
  let stored = false
  try {
    if (key) {
      localStorage.setItem('pitchlog.1.' + key, JSON.stringify(edits))
      stored = true
    }
  } catch {}
  if (!stored) notice('브라우저 임시 저장이 불가능합니다. JSON을 내려받아 기록을 보관하세요.')
  refresh()
  if (message) toast(message)
}
function saved(r, k) {
  if (!k) return r.edits || empty()
  try {
    const ed = JSON.parse(localStorage.getItem('pitchlog.1.' + k))
    if (ed) return validate({ ...r, edits: ed }).edits
  } catch {}
  return r.edits || empty()
}
async function request(path, opts = {}) {
  const res = await fetch(path, opts)
  let obj
  try {
    obj = await res.json()
  } catch {
    throw Error('기록실에 연결할 수 없습니다. 앱의 실행 상태를 확인하세요.')
  }
  if (!res.ok) throw Error(obj.error || '요청을 처리하지 못했습니다.')
  return obj
}
function download(data, mime, ext, label = '경기기록') {
  const name = (record.settings.home + '-' + record.settings.away).replace(/[^\p{L}\p{N}_-]/gu, '_')
  const url = URL.createObjectURL(new Blob(Array.isArray(data) ? data : [data], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}-${label}.${ext}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}
function endTime() {
  if (!record) return 0
  if (record.complete) return record.settings.end
  return Math.min(record.settings.end, (record.frames.at(-1)?.t ?? record.settings.start) + 1 / record.fps)
}
function setPlaying(b) {
  playing = b
  if (clip?.tactic) text('playTactic', b ? '일시 정지' : timeNow < clip.end - 0.05 ? '계속' : '전개 재생')
  $('playIcon').setAttribute('href', b ? '#i-pause' : '#i-play')
  $('toggle').setAttribute('aria-label', b ? '일시 정지' : '재생')
}
function stop() {
  playRequest++
  pictures.stop()
  setPlaying(false)
  if (movie) video.pause()
  cancelAnimationFrame(anim)
}
function forgetClip() {
  clip = null
  selectedTactic = null
  text('playTactic', '전개 재생')
  show('reviewClip', true)
  show('clip', false)
}
function reviewPlayback(e, ending = false) {
  const { start, end } = clipBounds(record, e, rows, endTime(), edits)
  if (start >= end) return toast('아직 이 장면을 수집하지 못했습니다.')
  forgetClip()
  clip = { start, end: ending ? Math.min(endTime(), end + 3) : end, event: e, ending }
  text('clipTitle', `${ending ? '종료 검토' : types[e.type]} · ${time(start)} – ${time(clip.end)}`)
  show('clip', true)
  seek(start)
  $('player').scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  toggle()
}
on('again', () => {
  if (!clip) return
  seek(clip.start)
  toggle()
})
on('endClip', () => {
  forgetClip()
  paint(true)
})
on('reviewClip', () => {
  if (!clip?.event) return
  if (clip.ending) {
    forgetClip()
    $('finalize').click()
    return
  }
  const e = events(record, edits).find((row) => row.id === clip.event.id)
  if (!e) return forgetClip()
  forgetClip()
  editEvent(e)
})
function seek(t, pause = true) {
  if (!record) return
  if (coach.editing) {
    clock.value = timeNow
    return toast('편집 중인 내용을 저장하거나 취소한 뒤 이동하세요.')
  }
  if (pause) stop()
  if (clip && (t < clip.start || t > clip.end)) forgetClip()
  follow = false
  if (job?.started) show('followJob', true)
  timeNow = Math.max(record.settings.start, Math.min(endTime(), Number(t) || 0))
  if (movie && video.readyState >= 1) video.currentTime = timeNow
  paint(true)
}
function step(delta) {
  if (record) seek(timeNow + delta / record.fps)
}
function tick(wall) {
  if (!playing) return
  if (movie) timeNow = video.currentTime
  else if (lastWall) timeNow += Math.min(0.12, (wall - lastWall) / 1000) * Number($('speed').value)
  lastWall = wall
  const end = clip?.end ?? endTime()
  if (!clip && $('skipPlayback').checked) {
    const next = skipToPlay(breaks, timeNow)
    if (next > timeNow + 0.0001) {
      timeNow = Math.min(next, end)
      if (movie && video.readyState >= 1) video.currentTime = timeNow
    }
  }
  if (timeNow >= end - 0.004 || (video.ended && movie)) {
    stop()
    timeNow = end
    if (movie && video.readyState >= 1 && Math.abs(video.currentTime - end) > 0.02) video.currentTime = end
    paint(true)
    return
  }
  paint()
  anim = requestAnimationFrame(tick)
}
function pauseForChoice() {
  if(!job && !sharing?.alive && playing)toggle()
}
async function toggle() {
  if (!record || coach.editing) return
  if (playing) {
    stop()
    if (movie && !video.seeking) timeNow = Math.min(endTime(), Math.max(record.settings.start,video.currentTime))
    paint(true,true)
    return
  }
  follow = false
  if (timeNow >= (clip?.end ?? endTime()) - 0.05) seek(clip?.start ?? record.settings.start)
  const serial = ++playRequest
  if (movie) {
    try {
      video.currentTime = timeNow
      await video.play()
      if (serial !== playRequest) return
    } catch {
      if (serial !== playRequest) return
      return toast('재생할 수 없는 영상입니다. MP4 또는 WebM으로 연결하세요.')
    }
  }
  lastWall = 0
  if(movie)pictures.start()
  setPlaying(true)
  anim = requestAnimationFrame(tick)
}
function loadMovie(url, file = null) {
  stop()
  if (movie && movie !== url && movie.startsWith('blob:')) URL.revokeObjectURL(movie)
  movie = url || ''
  movieFile = file
  show('missing', !movie)
  $('image').classList.toggle('tracking-only', !movie)
  options.positionsOnly = !movie
  if (movie) {
    video.src = movie
    video.playbackRate = Number($('speed').value)
    video.load()
  } else {
    video.removeAttribute('src')
    video.load()
  }
  sizeVideo()
}
let videoFitFrame = null
let fittedWidth, fittedHeight
function cancelVideoFit() {
  if (videoFitFrame !== null) cancelAnimationFrame(videoFitFrame)
  videoFitFrame = null
}
function sizeVideo() {
  cancelVideoFit()
  if (!record) return
  fitVideo(directScreen())
  paint(true)
}
function fitVideo(direct) {
  const w = direct ? sharing.video.videoWidth * sharing.rect[2] : record.info.width || record.info.sampleWidth
  const h = direct ? sharing.video.videoHeight * sharing.rect[3] : record.info.height || record.info.sampleHeight
  if (!w || !h) return
  const el = $('image')
  // The containing monitor can be taller than the media on small screens.
  const aspect = w / h
  const maxHeight = $('player').classList.contains('sv-watching') || document.fullscreenElement ? $('monitor').clientHeight : innerHeight * 0.65
  const width = Math.min($('monitor').clientWidth, maxHeight * aspect)
  if (width <= 0) return
  const height = width / aspect
  if (width === fittedWidth && height === fittedHeight) return
  el.style.width = width + 'px'
  el.style.height = height + 'px'
  fittedWidth = width
  fittedHeight = height
  return true
}
video.addEventListener('loadedmetadata', () => {
  if (movie && record) {
    video.currentTime = timeNow
    sizeVideo()
  }
})
video.addEventListener('seeked', () => paint(true))
video.addEventListener('loadeddata', () => paint(true))
video.addEventListener('error', () => {
  if (!movie) return
  loadMovie('')
  notice('이 브라우저에서 재생할 수 없는 영상입니다. 분석된 위치와 기록은 영상 없이도 검토할 수 있습니다.')
})
window.addEventListener('resize', sizeVideo)
if (window.ResizeObserver) {
  // Fitting the image can change the observed monitor's own height.
  new ResizeObserver(() => {
    if (!record || videoFitFrame !== null) return
    videoFitFrame = requestAnimationFrame(() => {
      videoFitFrame = null
      if (record && fitVideo(directScreen())) paint(true)
    })
  }).observe($('monitor'))
  new ResizeObserver(() => {
    if (record && !watch.active) paint(true)
  }).observe($('pitch'))
}
let describeMatch = soccerReader()
let readFinish = finishReader()
let miniSamples = liveMiniSamples(soccerReader, liveSoccerMap, sparsePicture)
const shareProgress=screenHealth()
function liveHealth(){
  const current=sharing?.alive && !sharing.paused && follow && job?.started &&
    record?.info.source==='screen' && sharing.id===key
  return shareProgress(current?{
    token:sharing,direct:!$('shareLive').hidden,at:(performance.now()-sharing.begin)/1000,t:timeNow,frames:record.frames,fps:record.fps
  }:null)
}
const watch = createWatch({
  player: $('player'),
  stage: $('monitor'),
  motion: c=>soccerMotion(record,edits,c),
  miniature: (canvas, mode, view) => watchPitch(canvas, record, edits, mode, view),
  image: (c,p)=>$('shareLive').hidden ? {node:$('image'),point:p?p.spot:c.point} : null,
  onDetectionChange: () => {
    if (followingScreen()) paint(true)
  },
  sport: 'soccer',
  seek: holdMoment,
  follow: () => $('followJob').click(),
  capture:()=>sharing?.alive && job && {
    token:sharing,paused:!!sharing.paused,reviewing:!follow,health:liveHealth(),
    pause:()=>signal(sharing.paused?'resume':'pause'),stop:()=>signal('stop')
  },
  layout: sizeVideo,
  beforeEnter: () => !coach.editing && !dialog.open && Boolean(record)
})
function bindAudio(track, id) {
  watch.audio.bind({
    track,
    names: edits.lineup?.map(p => p.name).filter(Boolean).join(', '),
    source() {
      if (sharing?.alive && sharing.id === id) return { stream: sharing.stream, origin: sharing.begin / 1000 }
      if (key !== id || !movie || !record || offline) return null
      return {
        file: movieFile,
        url: movieFile ? null : new URL(movie, location.href).href,
        start: record.settings.start,
        end: job ? record.settings.end : endTime()
      }
    },
    paused: () => sharing?.paused || job?.phase === 'paused',
    analyzing: () => !!job,
    playback: () => !job && movie && key === id ? video : null,
    through: () => key === id ? record?.frames.at(-1)?.t ?? 0 : 0,
    limit: () => key === id ? endTime() : 0,
    exclude(t, end) {
      if (key !== id || !record) return false
      const overlaps = ([a, b]) => a < end && b > t
      if (edits.skip.some(overlaps) || record.settings.skip?.some(overlaps)) return true
      const frames = record.frames
      for (let i = Math.max(0, frameIndex(frames, t)); i < frames.length && frames[i].t < end; i++) {
        if (['skip', 'gap', 'black', 'off', 'repeat', 'frozen'].includes(frames[i].state)) return true
      }
      return false
    }
  })
}
on('full', () => watch.active ? watch.leave() : watch.enter())
on('prev', () => step(-1))
on('next', () => step(1))
on('elapsed', jumpToTime)
on('toggle', toggle)
$('overlayOn').addEventListener('change', () => paint(true))
clock.addEventListener('input', () => seek(+clock.value))
$('speed').addEventListener('change', () => {
  video.playbackRate = Number($('speed').value)
})
for (const [id, k] of [
  ['showPlayers', 'people'],
  ['showPose', 'pose'],
  ['showZoom', 'zoom'],
  ['showBall', 'ball']
])
  on(id, () => {
    options[k] = !options[k]
    $(id).classList.toggle('on', options[k])
    $(id).setAttribute('aria-pressed', String(options[k]))
    paint(true)
  })
const cameraModes = ['flat', 'tilt', 'follow', 'real']
function cameraTitle() {
  return options.real ? '리얼 3D' : options.tilt ? '3D 축구장' : '2D 축구장'
}
function setCamera(name) {
  if (!cameraModes.includes(name)) return
  options.tilt = name !== 'flat'
  options.follow = name === 'follow'
  options.real = name === 'real'
  text('fieldTitle', cameraTitle())
  for (const key of cameraModes) {
    $(key).classList.toggle('sel', key === name)
    $(key).setAttribute('aria-pressed', String(key === name))
  }
  $('followHint').hidden = !options.follow
  paint(true)
}
for (const name of cameraModes) on(name, () => setCamera(name))
document.addEventListener('keydown', (e) => {
  if (dialog.open || coach.editing || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || !record) return
  if (e.code === 'KeyG' && !e.altKey && !e.metaKey && !e.ctrlKey) {
    e.preventDefault()
    jumpToTime()
    return
  }
  if (e.code === 'Space') {
    e.preventDefault()
    toggle()
  }
  if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
    e.preventDefault()
    const d = e.code === 'ArrowLeft' ? -1 : 1
    e.shiftKey ? seek(timeNow + d * 5) : step(d)
  }
})
function describeCurrent(t, focus) {
  return describeMatch(record, edits, t, focus)
}
function followingScreen() {
  return !!(sharing?.alive && sharing.id === key && follow && job?.started && record?.frames.length)
}
function directScreen() {
  if (!followingScreen()) return false
  return watch.active ? sharing.paused || !watch.detectionRequested : !$('overlayOn').checked
}
function filmTime() {
  if (!followingScreen() || directScreen() || document.hidden || sharing.paused ||
      job.phase === 'paused' || (!watch.active && !options.smooth)) return
  return {head:record.frames.at(-1).t,floor:timeNow}
}
function updateFilm(direct) {
  const wasDirect = !$('shareLive').hidden
  if (direct !== wasDirect) {
    if (direct) timeNow = record.frames.at(-1).t
    fitVideo(direct)
  }
  sharing?.displayLive(direct)
  if(!filmTime()){
    sharing?.stopFilm()
    show('shareMotion',false)
    return false
  }
  sharing.watchFilm($('shareMotion'),filmTime,t=>{
    if(!filmTime())return
    timeNow=t??record.frames.at(-1).t
    paint(t==null || $('shareMotion').hidden)
  })
  const visible=sharing.film?.time!=null && sharing.film.time===timeNow
  show('shareMotion',visible)
  return visible
}
document.addEventListener('visibilitychange',()=>{
  if(!sharing)return
  if(document.hidden)sharing.stopFilm()
  else if(follow && record)paint(true)
})

function paint(force = false, pausedHere = false) {
  if (!record || (!force && Math.abs(timeNow - lastDraw) < 0.0001)) return
  const direct = directScreen()
  const film = updateFilm(direct)
  lastDraw = timeNow
  const t = timeNow,
    limited = showTime || !!(job?.started && follow),
    current = limited || coach.active || watch.active ? atPlayhead(edits, t) : edits,
    f = watch.active && (direct || film || movie) ? null : interpolate(record, current, t)
  clock.value = t
  const amount = (t - record.settings.start) / (record.settings.end - record.settings.start)
  $('played').style.width = Math.min(100, Math.max(0, amount * 100)) + '%'
  text('elapsed', time(t, true))
  text('duration', '/ ' + time(record.settings.end))
  text(
    'hud',
    f ? states[f.state] + (f.clock ? ' · ' + [f.period, f.clock].filter(Boolean).join(' ') : '') : '수집 대기'
  )
  $('hud').classList.toggle('off', f?.state !== 'play')
  const owner = f?.p.find((p) => p[0] === f.owner)
  text('owner', owner ? teamName(record, sideOf(current, owner[1], owner[0])) : '미확인')
  text('pCount', f?.state === 'play' ? f.p.filter((p) => p[2] !== 'ref').length + '명' : '–')
  text('ballState', ballLabel(f))
  const inset = $('footZoom')
  const available = direct || film ||
    (record.info.source === 'screen' && sharing?.id === key && sharing.present(f, $('liveFrame'), () => paint(true)))
  show('liveFrame', !!available && !film && !direct)
  show('missing', !movie && !available)
  $('image').classList.toggle('tracking-only', !movie && !available)
  options.positionsOnly = !movie && !available
  const moving = playing || !!(job?.started && follow && job.phase!=='paused' && !sharing?.paused)
  const overlayOptions = { ...options, animate: moving }
  // A coordinate-only replay has no raw picture to show underneath.
  $('overlayOn').parentElement.hidden = options.positionsOnly
  // The editor may interpolate a picture, and direct video skips that work
  // altogether. Only a received sample at this playhead can confirm the pitch.
  const received = sample(record, current, t)
  watch.update(t, describeCurrent, {
    soccerField: received?.state === 'play' && received.t <= t && received.map === true,
    soccerScene: received?.scene,
    pauseForChoice: !job && !sharing?.alive ? pauseForChoice : null,
    kits: (edits.kitPalette || measuredKits(record,t)) && !record.settings.colors && record.projection?.method!=='coordinates'
      ? {confirmed:!!(edits.kitConfirmed || edits.swap),confirm:confirmKits} : null,
    pictureReady: movie ? video.readyState>=2 && !video.seeking && Math.abs(video.currentTime-t)<=.05 : !!available && !direct,
    // Keep the ball control available while waiting for a matching picture.
    ballLight: movie || followingScreen()
      ? (at, running) => movie || film ? soccerLight(record, edits, at, running, film ? null : video) : null
      : null,
    playing: moving,
    smooth: options.smooth,
    sampleAt: watch.active && moving && options.smooth ? received?.t : null,
    miniSamples: direct && moving && options.smooth
      ? (from, to, focus) => miniSamples(record, edits, focus, from, to) : null,
    liveMap: moving && options.smooth ? cue=>liveSoccerMap(record,current,t,cue) : null,
    live: !!(job?.started && follow && record.info.source === 'screen'),
    startTime: record.settings.start,
    endLabel: !job && !clip && !playing && t>=endTime()-.006 ?
      record.info.source === 'screen' ? '수집 구간 끝' : '분석 구간 끝' : '',
    canReturn: !!(job?.started && !follow),
    source: sharing?.paused && follow ? '분석 멈춤' : direct ? '중계 원본' : film ? '중계 · '+Math.max(0,(performance.now()-sharing.begin)/1000-t).toFixed(1)+'초 전' :
      job?.started && follow ? (record.info.source === 'screen' ? '중계 분석' : '분석 중')
      : isExercise(key) ? '모의 훈련' : ['demo', 'kick'].includes(key) ? '예시 영상' : '다시보기',
    force, pausedHere
  })
  // The watch HUD reads from the record at this playhead. Keep the
  // detailed editor and its much heavier canvases idle until we return.
  if(watch.active) {
    show('hud',false)
    show('overlay',options.positionsOnly)
    inset.hidden=true
    vidTargets=options.positionsOnly?drawVideo($('overlay'),record,current,t,f,overlayOptions):[]
    return
  }
  const showOverlay = options.positionsOnly || $('overlayOn').checked
  show('overlay', showOverlay)
  show('hud', showOverlay)
  const aligned=!movie || pictures.aligned(t)
  const screenTime=movie && playing && options.smooth ? pictures.at(t) : t
  const picture=aligned ? screenTime===t ? f : interpolate(record,current,screenTime) : null
  const magnify =
    showOverlay && aligned &&
    (available || (movie && video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - t) < 0.075)) &&
    options.pose &&
    options.zoom &&
    options.people &&
    options.ball &&
    picture?.state === 'play' &&
    picture.contact &&
    picture.contact.state !== 'near'
  inset.hidden = !(
    magnify && lens(inset.getContext('2d'), film ? $('shareMotion') : available ? $('liveFrame') : video, picture, record.info, 0, 0, 600)
  )
  if (!inset.hidden) inset.classList.toggle('right', f.b[0] < record.info.sampleWidth / 2)
  if (record.models?.pose) {
    const note = f?.contact ? touchLabel(f) : f?.joints?.length ? f.joints.length + '명' : ''
    text('poseNow', f?.pose ? [modelName(f.pose), note].filter(Boolean).join(' · ') : '이 시각에 관절 관측 없음')
    $('poseNow').classList.toggle('touch', f?.contact?.state === 'touch')
  }
  $('ballState').disabled = f?.state !== 'play'
  const tactic = board.paint({
    record,
    edits,
    ed: current,
    t,
    frame: f,
    limited: limited || coach.active,
    playing,
    clip,
    selected: selectedTactic
  })
  coach.paint({
    record,
    playing,
    edits,
    t,
    frame: f,
    limited,
    force,
    job: job?.started ? job.phase : null,
    follow,
    screen: record.info.source === 'screen'
  })
  const coaching = coach.overlay
  const view = pitchView(record,current,t,f,moving && options.smooth)
  text('fieldTitle', view.mode === 'screen' ? '화면 속 위치' : cameraTitle())
  const finish = view.mode === 'field' && received?.map ? readFinish(record, edits, t) : null
  mapTargets = drawPitch($('pitch'), record, current, t, f, {
    ...options,
    view,
    finish,
    reduced: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    selected: coaching?.selected ?? options.selected,
    coaching,
    tactic,
    animate: moving
  })
  vidTargets = showOverlay ? drawVideo($('overlay'), record, current, screenTime, picture, overlayOptions) : []
  text(
    'mapHint',
    finish ? [finish.label, finish.line || (finish.kind === 'goal' ? teamName(record, finish.side) : '')].filter(Boolean).join(' · ') :
    view.mode === 'recent' ? '기준점 재확인 중 · 직전 선수 위치만 표시합니다.' : f?.state === 'play'
      ? view.mode === 'field'
        ? (f.calibrated
            ? '지정한 기준점으로 보정'
            : record.projection?.method === 'tripod'
              ? '카메라 기준점 보정'
              : '추정 위치') +
          (coaching
            ? ' · 하늘색은 패스 선택지, 노란색은 계획한 위치입니다.'
            : ' · 선수를 선택해 이름과 등번호를 연결하세요.')
        : '화면 기준 · 카메라 방향 그대로 표시합니다. 거리와 전술선은 경기장 기준점이 잡히면 돌아옵니다.'
      : '경기 장면에서만 기록합니다.'
  )
  if (showTime && (force || t < lastSummary || t >= nextSummary || t - lastSummary >= 0.45)) {
    const newEvidence = force || t < lastSummary || t >= nextSummary
    lastSummary = t
    nextSummary = nextEvidence(record, edits, t)
    if (newEvidence) renderLog()
    stats()
  }
  const highlight = rows.findLast((e) => !e.hidden && !e.skipped && e.t <= t + 0.05 && t - e.t < 2.5)
  if (highlight?.id !== highlighted?.dataset.id) {
    highlighted?.classList.remove('current')
    highlighted = highlight ? $('events').querySelector(`.event[data-id="${highlight.id}"]`) : null
    highlighted?.classList.add('current')
  }
}
function setRecord(next, id, url, name, at, local = false) {
  const data = validate(next)
  coach.reset()
  watch.reset(true)
  describeMatch = soccerReader()
  forgetClip()
  record = { ...data, settings: { ...data.settings } }
  delete record.broadcastSpeech
  key = id
  filter = 'all'
  $('searchEvents').value = ''
  visibleLimit = 120
  edits = JSON.parse(JSON.stringify(saved(data, key)))
  showTime = false
  $('asOf').checked = false
  $('skipPlayback').checked = false
  notice()
  timeNow = at ?? record.settings.start
  text(
    'sourceTag',
    isExercise(key)
      ? '모의 훈련'
      : ['demo', 'kick'].includes(key)
        ? '예시 영상'
        : local
          ? '불러온 기록'
          : job
            ? '분석 중'
            : '내 경기'
  )
  text('sourceName', name)
  $('sourceName').title = name
  $('demoSource').setAttribute(
    'aria-pressed',
    String(
      key === 'demo' ||
        (offline && (key === 'review-' + window.reviewId || (isExercise(key) && key === exerciseName())))
    )
  )
  $('kickSource').setAttribute('aria-pressed', String(key === 'kick'))
  $('reviewMatch').setAttribute('aria-pressed', String(!offline && key.startsWith('review-')))
  text('home', record.settings.home)
  text('away', record.settings.away)
  clock.min = record.settings.start
  clock.max = record.settings.end
  $('credit').innerHTML = creditLink(record) || '분석 결과는 검토용입니다. 장면별 추적 번호는 등번호와 다릅니다.'
  loadMovie(url)
  if (!sharing || sharing.id !== id) bindAudio(data.broadcastSpeech, id)
  refresh()
}
function refresh(appending = false) {
  if (!record) return
  statsProgress = {}
  if (!appending) {
    describeMatch = soccerReader()
    readFinish = finishReader()
    watch.reset()
  }
  board.invalidate()
  coach.invalidate(appending)
  show('aiStrip', !!record.models?.pose)
  breaks = playbackBreaks(record, edits)
  show('breakOption', breaks.length > 0)
  if (breaks.length)
    text(
      'breakText',
      '경기 외·제외 구간 건너뛰기 · ' +
        time(
          breaks.reduce((sum, [a, b]) => sum + b - a, 0),
          true
        )
    )
  if (edits.teams) [record.settings.home, record.settings.away] = edits.teams
  text('home', record.settings.home)
  text('away', record.settings.away)
  const colors = kitColors(record, edits, timeNow)
  $('homeKit').style.color = colors[0]
  $('awayKit').style.color = colors[1]
  $('home').title = record.settings.home
  $('away').title = record.settings.away
  show(
    'trace',
    events(record, edits).some((e) => e.type === 'goal')
  )
  if (!showTime) {
    renderLog()
    stats()
  }
  paint(true)
}

function confirmKits(reverse) {
  if (!record) return
  confirmTeamColors(record, edits, reverse, timeNow)
  save(reverse ? '자동 추적 팀을 맞바꿨습니다. 자막과 직접 확인한 기록은 유지합니다.' : '점수판 순서와 유니폼 색을 연결했습니다.')
}
on('swap', () => confirmKits(true))

function showCollected(list) {
  const active = showTime || !!(job?.started && follow)
  show('collected', active)
  latestPlay = active ? latestCollected(list) : null
  if (!active) return
  const e = latestPlay
  const stamp = e ? `최근 수집 ${time(e.known ?? e.t, true)}  ·  장면 ${time(e.t, true)}` : '현재 시각까지'
  const value = e
    ? [
        e.side === '?' ? '' : teamName(record, e.side),
        displayPlayer(e.player, e.no) || (e.track ? 'T' + e.track : ''),
        types[e.type] + (e.source === 'motion' && !e.reviewed ? ' 후보' : ''),
        e.score?.join('–')
      ]
        .filter(Boolean)
        .join(' · ')
    : '첫 기록을 기다리고 있습니다.'
  if ($('collectionTime').textContent !== stamp) text('collectionTime', stamp)
  if ($('collectionEvent').textContent !== value) text('collectionEvent', value)
  $('collected').disabled = !e
}
on('collected', () => {
  if (latestPlay) reviewPlayback(latestPlay)
})

function stats() {
  const out = aggregate(record, edits, showTime ? timeNow : Infinity, showTime ? statsProgress : null)
  showCollected(out.list)
  const {
    teams: { H, A },
    totals: t,
    players,
    hold,
    score,
    final
  } = out
  const colors = kitColors(record, edits, timeNow)
  text('score', (final || score)?.join(' : ') || '– : –')
  text(
    'scoreStatus',
    final
      ? edits.final
        ? edits.confirmedBySheet
          ? '경기표로 종료 확인'
          : '종료 확인'
        : '종료 자막'
      : showTime
        ? '현재까지 · 잠정'
        : score
          ? '전체 기록 · 잠정'
          : '점수 미확인'
  )
  show('endHint', !!record.endHint && !final && (!showTime || timeNow >= record.endHint.t))
  text('reference', edits.reference ? '경기표 대조 결과 보기' : '경기표 불러와 대조')
  text('lineup', edits.lineup?.length ? '선수 명단 · ' + edits.lineup.length + '명' : '선수 명단 입력')
  const hints = shirtSuggestions(record, edits, showTime ? timeNow : Infinity)
  show('shirtList', hints.length > 0)
  if (hints.length)
    text('shirtList', '등번호 후보 검토 · 대기 ' + hints.filter((h) => !h.dismissed && !h.linked).length + '건')
  $('reference').classList.toggle('on', !!edits.reference)
  text('finalize', edits.final ? '종료 수정' : '종료 확인')
  const compare = (a, title, b) =>
    `<div class="compare"><b>${esc(a)}</b><span>${title}</span><b>${esc(b)}</b></div>`
  const split = (a, b) =>
    `<div class="split">${a + b ? [a, b].map((n, i) => `<i style="width:${(n * 100) / (a + b)}%;background:${colors[i]}"></i>`).join('') : ''}</div>`
  $('stats').innerHTML =
    compare(percent(H.hold, hold), '소유 시간 추정', percent(A.hold, hold)) +
    split(H.hold, A.hold) +
    compare(H.shot, '슈팅', A.shot) +
    compare(H.pass, '패스', A.pass) +
    compare(H.turnover, '소유권 획득', A.turnover) +
    `<p>${out.unassignedShots ? `팀 미확인 슈팅 ${out.unassignedShots}건은 팀 합계에서 제외<br>` : ''}소유팀을 구분한 ${hold.toFixed(1)}초 기준 · 미확인 ${t.unknown.toFixed(1)}초<br>공 위치 기록 ${t.ball.toLocaleString()} / ${t.play.toLocaleString()}장 · 검토 대기 ${out.pending}건</p>`
  $('names').innerHTML =
    '<h3>선수별 기록</h3>' +
    (players.length
      ? players
          .slice(0, 5)
          .map(
            (p) =>
              `<div class="row"><i class="legendDot" style="color:${sideColor(colors, p.side)}"></i>${esc(displayPlayer(p.name, p.no))}
    <span class="spacer"></span><b>${p.goal ? p.goal + '골' : p.actions ? p.actions + '건' : p.visible.toFixed(1) + '초 관측'}</b></div>`
          )
          .join('')
      : '<p>선수 이름이나 등번호를 연결하면 여기에 표시됩니다.</p>') +
    '<p>자동 추정 후보를 포함합니다. 영상에 보이는 시간만 집계합니다.</p>'
}
// Most evidence arrives at the end of the match log. Preserve the already
// mounted rows, focus and scroll while appending. Rewinds, edits and new
// names can invalidate an earlier row, so compare the rendered fragments.
const rowMarkup = new WeakMap()
function updateRows(parent, entries) {
  const previous = rowMarkup.get(parent) || []
  let keep = 0
  while (keep < entries.length && keep < previous.length && entries[keep] === previous[keep]) keep++
  if (keep === previous.length && keep === entries.length) return
  if (!keep) parent.innerHTML = entries.join('')
  else {
    while (parent.childElementCount > keep) parent.lastElementChild.remove()
    if (keep < entries.length) parent.insertAdjacentHTML('beforeend', entries.slice(keep).join(''))
  }
  rowMarkup.set(parent, entries)
}
function renderLog(center = false) {
  if (!record) return
  rows = events(record, edits, { includeHidden: true, until: showTime ? timeNow : Infinity })
  const active = rows.filter((e) => !e.skipped && !e.hidden)
  const colors = kitColors(record, edits, timeNow)
  const byTab =
    filter === 'hidden'
      ? rows.filter((e) => e.skipped || e.hidden)
      : active.filter(
          (e) =>
            filter === 'all' ||
            (filter === 'goal' && ['goal', 'score'].includes(e.type)) ||
            (filter === 'motion' && e.source === 'motion') ||
            (filter === 'pending' && !e.reviewed)
        )
  const subset = findEvents(record, byTab, $('searchEvents').value)
  $('nearNow').disabled = !subset.length
  let nearest = -1
  if (center && subset.length) {
    nearest = subset.reduce((i, e, k) => (Math.abs(e.t - timeNow) < Math.abs(subset[i].t - timeNow) ? k : i), 0)
    visibleLimit = Math.max(visibleLimit, nearest + 10)
  }
  for (const b of $('filters').children) b.classList.toggle('active', b.dataset.log === filter)
  text('logCount', String(subset.length))
  const { start, end } = record.settings
  const pos = (t) => Math.min(100, Math.max(0, (100 * (t - start)) / (end - start)))
  updateRows(
    $('markers'),
    breaks
      .filter(([a, b]) => b > start && a < end)
      .map(([a, b]) => `<i class="omit" style="left:${pos(a)}%;width:${pos(b) - pos(a)}%"></i>`)
      .concat(subset.map((e) => `<i class="${e.type}" style="left:${pos(e.t)}%"></i>`))
  )
  const list = subset.slice(0, visibleLimit).map((e) => {
    const person = displayPlayer(e.player, e.no) || (e.track ? '추적 T' + e.track : '')
    const score = e.score ? ' · ' + e.score.join('–') : ''
    const what = person || teamName(record, e.side)
    const detail = [
      matchClock(e),
      person ? teamName(record, e.side) : '',
      e.nameSource === 'lineup' || e.numberSource === 'lineup'
        ? lineupName(edits) + ' 연결'
        : e.nameSource === 'reference'
          ? '이름은 경기표에서 확인'
          : '',
      e.numberSource === 'reference'
        ? '등번호는 경기표에서 확인'
        : e.numberSource === 'jersey'
          ? '유니폼에서 확인'
          : '',
      e.other ? '연결 T' + e.other : '',
      e.transferIssue ? '재검사 · ' + e.transferIssue : '',
      e.correctedBall ? '공 위치 수정 · 동작 재검토' : '',
      e.source === 'manual' ? e.note : ''
    ]
      .filter(Boolean)
      .join(' · ')
    const why = e.skipped ? '구간 제외' : e.hidden ? '제외' : e.reviewed ? '확인' : sources[e.source]
    return `<div class="event" data-id="${esc(e.id)}">
      <button class="jump" data-go="${e.t}" title="${esc(e.note)}">
       <time>${time(e.t, true)}</time><span class="action"><i class="legendDot" style="color:${sideColor(colors, e.side)}"></i>${types[e.type]}</span>
       <span class="context">${esc(what + score)}${detail ? '<small>' + esc(detail) + '</small>' : ''}</span>
       <span class="sourceLabel ${e.reviewed ? 'checked' : e.source}">${why}</span>
      </button>
      ${e.skipped || e.hidden ? '' : `<button class="watch" data-watch="${esc(e.id)}" title="직전 장면부터 재생" aria-label="${time(e.t)} ${types[e.type]} 직전 장면부터 재생">${icon('play')}</button>`}
      <button class="review" data-edit="${esc(e.id)}">${e.skipped ? '구간' : e.hidden ? '복구' : e.reviewed ? '수정' : '검토'}</button>
    </div>`
  })
  if (!list.length) list.push('<p class="empty">이 조건에 맞는 기록이 없습니다.</p>')
  if (subset.length > visibleLimit) list.push('<button id="more">다음 기록 더 보기</button>')
  updateRows($('events'), list)
  if (!highlighted?.isConnected) highlighted = null
  if (nearest >= 0) {
    const parent = $('events')
    const row = parent.children[nearest]
    parent.scrollTop +=
      row.getBoundingClientRect().top -
      parent.getBoundingClientRect().top -
      (parent.clientHeight - row.clientHeight) / 2
    row.querySelector('.jump').focus({ preventScroll: true })
  }
}
on('nearNow', () => renderLog(true))
$('searchEvents').addEventListener('input', () => {
  visibleLimit = 120
  renderLog()
  $('events').scrollTop = 0
})
$('filters').addEventListener('click', (ev) => {
  if (!ev.target.dataset.log) return
  filter = ev.target.dataset.log
  visibleLimit = 120
  renderLog()
  $('events').scrollTop = 0
})
$('events').addEventListener('click', (ev) => {
  const b = ev.target.closest('button')
  if (!b) return
  if (b.id === 'more') {
    visibleLimit += 120
    renderLog()
    return
  }
  if (b.dataset.watch) {
    const e = rows.find((row) => row.id === b.dataset.watch)
    if (e) reviewPlayback(e)
    return
  }
  forgetClip()
  if (b.dataset.go !== undefined) {
    seek(+b.dataset.go)
    return
  }
  const e = rows.find((e) => e.id === b.dataset.edit)
  if (!e) return
  if (e.skipped) {
    showSkips()
    return
  }
  if (e.hidden) {
    edits.hidden = edits.hidden.filter((i) => i !== e.id)
    save('기록을 복구했습니다.')
    return
  }
  seek(e.t)
  editEvent(e)
})
$('asOf').addEventListener('change', (ev) => {
  showTime = ev.target.checked
  if (clip?.tactic) forgetClip()
  refresh()
})
function choice(values, cur) {
  return Object.entries(values)
    .map(([v, k]) => `<option value="${esc(v)}" ${String(cur) === v ? 'selected' : ''}>${esc(k)}</option>`)
    .join('')
}
function sides(side = '?') {
  return choice({ '?': '팀 미확인', H: record.settings.home, A: record.settings.away }, side)
}
function editor(title, body, saveLabel, submit, extra = '') {
  open(
    title,
    `<form id="editor">${body}<div id="formError" class="error" hidden></div><div class="actionbar">${extra}<button class="primary" type="submit" id="commit">${saveLabel}</button></div></form>`
  )
  $('editor').onsubmit = async (e) => {
    e.preventDefault()
    const button = $('commit')
    try {
      button.disabled = true
      const done = await submit(Object.fromEntries(new FormData(e.currentTarget)))
      if (done !== false && button.isConnected && dialog.open) close()
    } catch (err) {
      if (!button.isConnected || !dialog.open) return
      text('formError', err.message)
      show('formError', true)
    } finally {
      button.disabled = false
    }
  }
}
function jumpToTime() {
  if (!record) return
  stop()
  const readings = clockReadings(record, edits, showTime ? timeNow : Infinity)
  const periods = [...new Set(readings.map((r) => r.period).filter(Boolean))]
  const choices = { media: '녹화 시간' }
  if (readings.length) choices.clock = '경기 시계 · 전체'
  periods.forEach((p, i) => (choices['p' + i] = '경기 시계 · ' + p))
  const precise = (t) => {
    const ticks = Math.round(t * 10000)
    const fraction = String(ticks % 10000)
      .padStart(4, '0')
      .replace(/0+$/, '')
    return time(ticks / 10000) + (fraction ? '.' + fraction : '')
  }
  const bounds = `${precise(record.settings.start)} – ${precise(endTime())}`
  const current = readings.findLast((r) => r.t <= timeNow)
  const go = (t) => {
    forgetClip()
    seek(t)
  }
  editor(
    '시각으로 이동',
    `
    <div class="grid">
      <label>시간 기준<select name="basis" id="basis">${choice(choices, 'media')}</select></label>
      <label>찾는 시각<input required name="at" id="jumpValue" autocomplete="off" value="${time(timeNow, true)}"></label>
    </div>
    <p id="jumpHint" class="muted"></p>
    <div id="clockResults" aria-live="polite" hidden></div>`,
    '이동',
    ({ basis, at }) => {
      show('formError', false)
      const panel = $('clockResults')
      panel.replaceChildren()
      show('clockResults', false)
      if (basis === 'media') {
        const t = seconds(at)
        if (!Number.isFinite(t) || t < record.settings.start || t > endTime())
          throw Error(`녹화 시간 ${bounds} 안에서 선택하세요.`)
        go(t)
        return
      }
      const period = basis === 'clock' ? '' : periods[Number(basis.slice(1))]
      const hits = findClock(readings, at, period)
      if (!hits.length) throw Error('4초 이내에 읽은 시계가 없습니다. 다른 시각이나 녹화 시간으로 찾아보세요.')
      show('clockResults', true)
      for (const match of hits.slice(0, 12)) {
        for (const t of new Set([match.t, match.end])) {
          const item = document.createElement('button')
          item.type = 'button'
          const caption = [match.period, match.clock, match.difference ? `(${match.difference}초 차이)` : '']
            .filter(Boolean)
            .join(' ')
          item.innerHTML = `<b>${esc(caption)}</b><span>영상 ${time(t, true)} ↗</span>`
          item.onclick = () => {
            go(t)
            close()
          }
          panel.append(item)
        }
      }
      return false
    }
  )
  const field = $('jumpValue')
  const reset = () => {
    show('formError', false)
    show('clockResults', false)
    $('clockResults').replaceChildren()
  }
  const basis = $('basis')
  basis.onchange = () => {
    reset()
    const media = basis.value === 'media'
    text('commit', media ? '이동' : '판독한 시각 찾기')
    text(
      'jumpHint',
      media
        ? `${bounds} · 분:초, 시:분:초 또는 초 단위로 입력하세요.${readings.length ? '' : ' 이 구간에는 읽은 경기 시계가 없습니다.'}`
        : '중계에 표시된 분과 초를 입력하세요. 4초 이내의 실제 판독 위치를 가까운 순으로 12개까지 표시합니다.' +
            (showTime ? ' 현재 시각까지 검색합니다.' : '')
    )
    const p = basis.value.startsWith('p') ? periods[Number(basis.value.slice(1))] : ''
    const suggested =
      (p
        ? readings.findLast((r) => r.period === p && r.t <= timeNow) || readings.find((r) => r.period === p)
        : current) || readings[0]
    field.value = media ? precise(timeNow) : suggested?.clock || ''
    field.select()
  }
  field.oninput = reset
  basis.onchange()
  field.focus()
}
on('lineup', () => {
  if (!record) return
  stop()
  let sample = usesKickRoster(edits)
  editor(
    '팀별 선수 명단',
    `<p class="muted">팀별로 한 줄에 한 명씩 등번호와 이름을 적으세요. 표에서 두 열을 복사해 붙여넣어도 됩니다. 일부 선수만 입력할 수 있습니다.</p>
    ${
      key === 'kick'
        ? `<div><button type="button" id="sampleLineup">아다나 2명 채우기</button>
    <small> <a href="${esc(kickRoster.url)}" target="_blank" rel="noopener">튀르키예축구협회 출전 명단</a> · 빈 명단에만 입력합니다. 등번호는 별도로 검토하세요.</small></div>`
        : ''
    }
    <div class="grid squadGrid">${['H', 'A']
      .map(
        (side, i) => `<label>${i ? '오른쪽' : '왼쪽'} · ${esc(teamName(record, side))}
      <textarea name="${side}" rows="8" maxlength="16000" spellcheck="false" placeholder="${i ? '7 Mia Lee&#10;9 Anna Park' : '9 Alex Kim&#10;11 Sam Lee'}">${esc(lineupText(edits.lineup, side))}</textarea>
      </label>`
      )
      .join('')}</div>
    <p class="muted">자막이나 선수에게 연결한 번호와 이름을 팀 안에서만 대조합니다. 명단만으로 득점이나 출전을 추가하지 않습니다. 입력한 행을 지우고 저장하면 명단 연결이 풀립니다.</p>`,
    '명단 저장',
    (d) => {
      const lineup = parseLineup(d.H, d.A)
      edits.lineup = lineup
      if (sample && usesKickRoster({ lineup, lineupSource: kickRoster.id })) edits.lineupSource = kickRoster.id
      else delete edits.lineupSource
      save(lineup.length ? `명단 ${lineup.length}명을 저장했습니다.` : '명단 연결을 해제했습니다.')
    }
  )
  if (key === 'kick') {
    const form = $('editor')
    const ready = () =>
      ($('sampleLineup').disabled = !!(form.elements.H.value.trim() || form.elements.A.value.trim()))
    on('sampleLineup', () => {
      form.elements.A.value = lineupText(kickRoster.rows, 'A')
      sample = true
      ready()
    })
    form.addEventListener('input', ready)
    ready()
  }
})

function lineupHint() {
  const form = $('editor')
  const { side, no, name } = form.elements
  const lookup = squad(record, edits)
  const refresh = () => {
    const person = lookup(side.value, name.value.trim(), no.value.trim())
    text(
      'squadHint',
      person
        ? (person.source === 'lineup' ? lineupName(edits) : '경기표') +
            ' · ' +
            displayPlayer(person.name, person.no)
        : ''
    )
    show('squadHint', !!person)
  }
  form.addEventListener('input', refresh)
  form.addEventListener('change', refresh)
  refresh()
  return refresh
}

function editEvent(e) {
  if (!record) return
  forgetClip()
  stop()
  const typeOpts =
    e?.type === 'score' || e?.type === 'check'
      ? types
      : Object.fromEntries(Object.entries(types).filter(([k]) => k !== 'score' && k !== 'check'))
  editor(
    e ? '기록 검토' : '현재 장면 기록',
    `
    ${e ? `<p class="muted">${sources[e.source]} · 수집 ${time(e.known ?? e.t, true)}<br>${esc(e.note)}</p>` : ''}
    <div class="grid">
     <label>기록 유형<select name="type">${choice(typeOpts, e?.type || 'goal')}</select></label>
     <label>팀<select name="side">${sides(e?.side || 'H')}</select></label>
     <label>영상 시각<input required name="at" value="${e ? e.t : round(timeNow)}" placeholder="초 또는 분:초"></label>
     <label>경기 시각<input name="minute" maxlength="20" value="${esc(e?.minute)}" placeholder="45+2′"></label>
     <label>선수 이름<input name="name" maxlength="54" value="${esc(e?.player)}"></label>
     <label>등번호<input name="no" inputmode="numeric" pattern="[0-9]{1,3}" value="${esc(e?.no)}"></label>
    </div>
    <p class="squadHint" id="squadHint" hidden></p>
    ${e?.score ? `<div class="grid"><label>왼쪽 관측 점수<input type="number" required min="0" max="99" name="leftScore" value="${e.score[0]}"></label><label>오른쪽 관측 점수<input type="number" required min="0" max="99" name="rightScore" value="${e.score[1]}"></label></div>` : ''}
    <label>메모<textarea rows="2" name="note" maxlength="500">${esc(e?.note)}</textarea></label>`,
    '확인 저장',
    (d) => {
      const at = seconds(d.at)
      if (!Number.isFinite(at) || at < record.settings.start || at > record.settings.end)
        throw Error('분석 범위 안의 시각을 입력하세요.')
      if (d.type === 'goal' && d.side === '?') throw Error('골을 기록할 팀을 지정하세요.')
      const patch = {
        ...e,
        id: e?.id || 'm' + crypto.randomUUID(),
        type: d.type,
        side: d.side,
        t: at,
        known: e ? Math.max(e.known ?? e.t, at) : at,
        player: d.name.trim(),
        nameSource: e?.player === d.name.trim() ? e?.nameSource : 'manual',
        no: d.no.trim(),
        numberSource: e?.no === d.no.trim() ? e?.numberSource : 'manual',
        minute: d.minute.trim(),
        note: d.note.trim(),
        source: e?.source || 'manual',
        reviewed: true
      }
      if (e?.score && ['score', 'goal', 'check'].includes(patch.type)) patch.score = [+d.leftScore, +d.rightScore]
      else delete patch.score
      edits.patches = edits.patches.filter((p) => p.id !== patch.id).concat(patch)
      save('검토 결과를 반영했습니다.')
    },
    e ? '<button id="hideEvent" type="button" class="danger">기록 제외</button>' : ''
  )
  lineupHint()
  if (e)
    on('hideEvent', () => {
      edits.hidden.push(e.id)
      close()
      save('제외 탭에서 복구할 수 있습니다.')
    })
}
on('add', () => editEvent())

function inspectBall(index) {
  const frame = record.frames[index]
  if (!frame || frame.state !== 'play' || skipped(edits, frame.t)) return
  forgetClip()
  seek(frame.t)
  const later = record.frames[index + 1]
  const canAdvance =
    later?.state === 'play' &&
    later.scene === frame.scene &&
    later.t - frame.t <= 1.2 / record.fps &&
    !edits.skip.some(([a, b]) => a <= later.t && b > frame.t)
  reviewBall({
    frame,
    edits,
    info: record.info,
    video,
    hasVideo: !!movie,
    dialog,
    open,
    close,
    at: time(frame.t, true),
    apply: () => save('공 위치 검토 결과를 저장했습니다.'),
    next: canAdvance ? () => inspectBall(index + 1) : null
  })
}
on('ballState', () => {
  if (record) inspectBall(frameIndex(record.frames, timeNow))
})

on('poseLog', () => {
  if (!record?.models?.pose) return
  stop()
  forgetClip()
  const until = showTime ? timeNow : Infinity
  const stats = poseCounts(record, edits, until)
  const models = record.models.pose
  const intro = [
    record.models.people === 'players' ? '선수 탐지' : '선수·심판·골키퍼 탐지',
    record.models.ball === 'ball11' ? '공 전용 모델' : '공 탐지',
    '경기장 보정',
    ...(record.settings.ocr ? ['자막'] : []),
    ...(record.settings.shirts ? ['등번호'] : [])
  ].join(' · ')
  const missing = models.unavailable?.length ? '일부 자세 모델을 사용할 수 없어 가능한 모델로 계속했습니다.' : ''
  open(
    'AI 판독 근거',
    `<div class="stack">
    <p class="muted">${intro}<br>${showTime ? time(timeNow, true) + '까지' : '현재 기록 전체'} · 관절 관측 ${stats.matched}장 · 두 모델 근접 대조 ${stats.second}장</p>
    <div class="poseStats">${[
      ['RTMO-s', stats.rtmo],
      ['MoveNet', stats.movenet],
      ['접촉 후보', stats.touch],
      ['경합 보류', stats.duel]
    ]
      .map(([title, n]) => `<div>${title}<strong>${n}장</strong></div>`)
      .join('')}</div>
    <p class="muted">${missing} 확대 화면에서 흰 원은 공, 노란 원은 발목입니다. 여러 시점에서 가까우면 접촉 후보로 표시합니다. 수치는 관측한 화면 수입니다. 영상만으로 실제 접촉, 골이나 도움을 확정할 수 없습니다.</p>
    <div class="row"><select id="poseFilter" aria-label="근접 판독 필터"><option value="all">근접 관측 전체</option><option value="touch">접촉 후보</option><option value="duel">경합 보류</option><option value="second">두 모델 대조</option></select>
     <span class="spacer"></span><button id="contactCSV" ${stats.items.length ? '' : 'disabled'}>근거 CSV</button></div>
     <div id="poseRows" class="stack"></div>
   </div>`
  )
  function fill(limit = 40) {
    const key = $('poseFilter').value
    const rows = stats.items.filter(
      (f) => key === 'all' || (key === 'second' ? f.contact.second : f.contact.state === key)
    )
    $('poseRows').innerHTML =
      rows
        .slice(0, limit)
        .map((f) => {
          const c = f.contact
          const previous = c.prior != null ? time(c.prior, true) + ' → ' : ''
          return `<button class="history" data-contact="${f.t}"><strong>${previous}${time(f.t, true)} · ${touchLabel(f)}
       <small>${modelName(f.pose)}${c.second ? ' + MoveNet' : ''} · 간격은 화면 속 선수 키의 ${Math.round(100 * c.gap)}%</small></strong>${icon('arrow')}</button>`
        })
        .join('') + (rows.length > limit ? '<button id="morePoses">더 보기</button>' : '') ||
      '<p class="muted">이 조건에 맞는 근거가 없습니다.</p>'
    if ($('morePoses')) on('morePoses', () => fill(limit + 40))
  }
  $('poseFilter').onchange = () => fill()
  $('poseRows').onclick = (e) => {
    const button = e.target.closest('[data-contact]')
    if (!button) return
    close()
    $('overlayOn').checked = true
    if (!options.people) $('showPlayers').click()
    if (!options.pose) $('showPose').click()
    if (!options.zoom) $('showZoom').click()
    if (!options.ball) $('showBall').click()
    seek(+button.dataset.contact)
  }
  on('contactCSV', () => download(contactCSV(record, edits, until), 'text/csv;charset=utf-8', 'csv', '접촉근거'))
  fill()
})

on('shirtList', () => {
  if (!record) return
  stop()
  forgetClip()
  const until = showTime ? timeNow : Infinity
  const visible = atPlayhead(edits, until)
  const involved = new Set(events(record, edits, { until }).flatMap((e) => [e.track, e.other]))
  const hints = shirtSuggestions(record, visible, until).map((h) => ({
    ...h,
    team: sideOf(visible, h.side, h.track),
    status: h.linked ? '선수 연결됨' : h.dismissed ? '보류' : '검토 대기',
    action: involved.has(h.track)
  }))
  const numbers = [...new Set(hints.map((h) => h.no))].sort((a, b) => a - b)
  open(
    '등번호 후보 검토',
    `<div class="stack">
    <p class="muted">같은 추적 번호에서 세 번 이상 읽은 숫자입니다. 장면마다 유니폼을 확인하고 선수를 저장하면 통계에 연결됩니다.</p>
    <div class="grid" id="shirtFilters">
      <label>팀<select id="shirtTeam"><option value="">전체 팀</option>${['H', 'A', '?'].map((s) => `<option value="${s}">${esc(teamName(record, s))}</option>`).join('')}</select></label>
      <label>등번호 후보<select id="shirtNumber"><option value="">전체 번호</option>${numbers.map((n) => `<option value="${esc(n)}">#${esc(n)}</option>`).join('')}</select></label>
      <label>검토 상태<select id="shirtStatus"><option value="">전체 상태</option><option>검토 대기</option><option>선수 연결됨</option><option>보류</option></select></label>
      <label class="check" ${hints.some((h) => h.action) ? '' : 'hidden'}><input type="checkbox" id="shirtAction">동작 기록이 있는 선수만</label>
    </div>
    <p class="muted" id="shirtCount" role="status"></p>
    ${hints
      .map(
        (
          h,
          i
        ) => `<button class="history" data-shirt="${i}"><strong>${esc(teamName(record, h.team))} · T${h.track} · #${esc(h.no)}
      <small>${time(h.times[0], true)}부터 ${h.times.length}회 · ${h.status}${h.action ? ' · 동작 기록' : ''}</small></strong>${icon('arrow')}</button>`
      )
      .join('')}
    </div>`
  )
  const buttons = $('content').querySelectorAll('[data-shirt]')
  function filter() {
    const side = $('shirtTeam').value,
      no = $('shirtNumber').value,
      status = $('shirtStatus').value
    const action = $('shirtAction').checked
    let count = 0
    buttons.forEach((button, i) => {
      const h = hints[i]
      button.hidden = !!(
        (side && side !== h.team) ||
        (no && no !== h.no) ||
        (status && status !== h.status) ||
        (action && !h.action)
      )
      if (!button.hidden) count++
    })
    text('shirtCount', count ? `전체 ${hints.length}건 중 ${count}건` : '이 조건에 맞는 후보가 없습니다.')
  }
  $('shirtFilters').onchange = filter
  filter()
  for (const button of buttons) {
    button.onclick = () => {
      const h = hints[+button.dataset.shirt]
      choosePlayer({ idx: h.track, side: h.side }, h)
    }
  }
})

function inspectShirt(hint) {
  const canvas = $('shirtImage')
  const buttons = [...$('editor').querySelectorAll('[data-at-shirt]')]
  let selected = hint.times[0]
  const draw = () => {
    if (
      !canvas.isConnected ||
      !movie ||
      video.readyState < 2 ||
      video.seeking ||
      Math.abs(video.currentTime - selected) > 0.07 ||
      !video.videoWidth
    )
      return
    const f = record.frames[frameIndex(record.frames, selected)]
    const p = f?.p.find((p) => p[0] === hint.track)
    if (!p) return
    const sx = video.videoWidth / record.info.sampleWidth,
      sy = video.videoHeight / record.info.sampleHeight
    const width = Math.max((p[6] - p[4]) * 0.64, (p[5] - p[3]) * 1.1)
    const center = (p[3] + p[5]) / 2
    const cy = p[4] + (p[6] - p[4]) * 0.36
    const c = canvas.getContext('2d')
    c.clearRect(0, 0, canvas.width, canvas.height)
    c.drawImage(
      video,
      (center - width / 2) * sx,
      (cy - width / 2) * sy,
      width * sx,
      width * sy,
      0,
      0,
      canvas.width,
      canvas.height
    )
    show('shirtImage', true)
    show('shirtWaiting', false)
  }
  const pick = (t) => {
    selected = t
    for (const button of buttons) button.classList.toggle('on', +button.dataset.atShirt === t)
    show('shirtImage', false)
    text('shirtWaiting', movie ? '화면을 찾는 중…' : '원본을 연결하면 유니폼을 확대해 볼 수 있습니다.')
    show('shirtWaiting', true)
    seek(t)
    draw()
  }
  for (const b of buttons) b.onclick = () => pick(+b.dataset.atShirt)
  video.addEventListener('seeked', draw)
  video.addEventListener('loadeddata', draw)
  dialog.addEventListener(
    'close',
    () => {
      video.removeEventListener('seeked', draw)
      video.removeEventListener('loadeddata', draw)
    },
    { once: true }
  )
  pick(selected)
}

function choosePlayer(hit, selectedHint) {
  stop()
  options.selected = hit.idx
  const id = hit.idx,
    p = playerOf(edits, id)
  const hint =
    selectedHint ??
    shirtSuggestions(record, edits, showTime || coach.active ? timeNow : Infinity).find((h) => h.track === id)
  let fromShirt = p.numberSource === 'jersey'
  paint(true)
  editor(
    '선수 연결 · T' + id,
    `<p class="muted">현재 카메라 장면의 추적 번호입니다. 같은 선수라도 장면이 바뀌면 새 추적 번호가 생길 수 있습니다.</p>
    ${
      hint
        ? `<div class="shirtReview"><canvas id="shirtImage" width="210" height="210" hidden aria-label="유니폼 확대"></canvas>
      <small id="shirtWaiting"></small><div><strong>#${esc(hint.no)} 후보 · ${hint.times.length}회 관측</strong>
      <div class="times">${hint.times.map((t) => `<button type="button" data-at-shirt="${t}">${time(t, true)}</button>`).join('')}</div>
      <button type="button" id="useShirt">#${esc(hint.no)} 입력</button>
      ${!p.no ? `<button type="button" id="holdShirt">${hint.dismissed ? '검토 대기로 복원' : '이 후보 보류'}</button>` : ''}
      </div></div>`
        : ''
    }
    <label>팀<select name="side">${sides(sideOf(edits, hit.side, id))}</select></label>
    <div class="grid"><label>이름<input name="name" maxlength="54" value="${esc(p.name)}" list="roster"></label>
      <label>등번호<input name="no" value="${esc(p.no)}" pattern="[0-9]{1,3}" inputmode="numeric"></label>
    </div>
    <p class="squadHint" id="squadHint" hidden></p>
    <datalist id="roster">${aggregate(record, edits)
      .players.filter((i) => i.name)
      .map((i) => `<option value="${esc(i.name)}"></option>`)
      .join('')}</datalist>
    <p class="muted">해당 선수가 주체인 동작 후보와 소유 시간에 연결합니다. 직접 확인한 기록은 유지됩니다.</p>`,
    '선수 저장',
    (d) => {
      if (!d.name.trim() && !d.no) throw Error('이름이나 등번호를 입력하세요.')
      edits.players[id] = { name: d.name.trim(), no: d.no, side: d.side === '?' ? '' : d.side }
      if (fromShirt && hint && d.no === hint.no) {
        edits.players[id].numberAt = hint.times.at(-1)
        edits.players[id].numberSource = 'jersey'
      }
      if (edits.dismissedShirts) edits.dismissedShirts = edits.dismissedShirts.filter((n) => n !== id)
      save('추적 T' + id + '에 선수를 연결했습니다.')
    },
    edits.players[id] ? '<button id="unlink" type="button">연결 해제</button>' : ''
  )
  const refreshHint = lineupHint()
  if (hint) {
    inspectShirt(hint)
    const no = $('editor').elements.no
    no.oninput = () => {
      fromShirt = false
    }
    on('useShirt', () => {
      no.value = hint.no
      fromShirt = true
      refreshHint()
      no.focus()
    })
    if (!p.no)
      on('holdShirt', () => {
        const current = new Set(edits.dismissedShirts || [])
        if (hint.dismissed) current.delete(id)
        else current.add(id)
        edits.dismissedShirts = [...current]
        close()
        save(hint.dismissed ? '검토 후보를 복원했습니다.' : '보류한 번호는 등번호 후보에서 다시 열 수 있습니다.')
      })
  }
  if (edits.players[id])
    on('unlink', () => {
      delete edits.players[id]
      close()
      save('연결을 해제했습니다.')
    })
}
for (const id of ['pitch', 'overlay'])
  $(id).addEventListener('click', (ev) => {
    const rect = $(id).getBoundingClientRect(),
      x = ev.clientX - rect.left,
      y = ev.clientY - rect.top
    const items = id === 'pitch' ? mapTargets : vidTargets
    const inBox = (q) => x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1
    const dist = (q) => Math.hypot(x - q.x, y - q.y)
    const hit = items
      .filter((p) => inBox(p) || dist(p) < (id === 'pitch' ? 13 : 9))
      .sort((a, b) => dist(a) - dist(b))[0]
    if (hit) {
      if (!coach.pick(hit.idx)) choosePlayer(hit)
    } else if (id === 'overlay') toggle()
  })
function showSkips() {
  if (!record) return
  stop()
  editor(
    '광고·반복 구간 제외',
    `<p class="muted">광고나 리플레이가 섞인 구간을 시간표와 집계에서 뺍니다. 원본 영상과 자동 분석값은 그대로 보존됩니다.</p>
   <div class="grid"><label>시작 시각<input name="from" required value="${round(timeNow)}"></label>
   <label>종료 시각<input name="to" required value="${round(Math.min(timeNow + 10, record.settings.end))}"></label></div>
   <small>초 단위 또는 분:초로 입력합니다. 종료 시각부터 다시 포함됩니다.</small>
   ${record.settings.skip?.length ? `<p class="muted">분석 전에 제외한 구간은 원본으로 다시 분석해야 복원됩니다.</p>${record.settings.skip.map(([a, b]) => `<div>${time(a, true)} – ${time(b, true)} · 사전 제외</div>`).join('')}` : ''}
   ${edits.skip.map(([a, b], i) => `<div class="row"><span>${time(a, true)} – ${time(b, true)}</span><span class="spacer"></span><button type="button" data-restore="${i}">다시 포함</button></div>`).join('')}`,
    '구간 제외',
    (d) => {
      const a = seconds(d.from),
        b = seconds(d.to)
      if (!(a >= record.settings.start && b > a && b <= record.settings.end))
        throw Error('분석 범위 안에서 시작과 종료 시각을 확인하세요.')
      edits.skip.push([a, b])
      save('구간을 제외했습니다.')
    }
  )
  for (const button of $('editor').querySelectorAll('[data-restore]'))
    button.onclick = () => {
      edits.skip.splice(+button.dataset.restore, 1)
      close()
      save('구간을 복구했습니다.')
    }
}
on('skip', showSkips)
on('trace', () => {
  if (!record) return
  stop()
  const traces = goalTrace(record, edits)
  const reviews = goalReviews(record, edits)
  const cards = traces
    .map(({ goal, shot, steps }) => {
      const title = [teamName(record, goal.side), displayPlayer(goal.player, goal.no), matchClock(goal)]
        .filter(Boolean)
        .join(' · ')
      const points = steps
        .map(
          (s) => `<button data-seek="${s.t}"><small>${s.label}</small><strong>${time(s.t, true)}</strong></button>`
        )
        .join('')
      const story = reviews.get(goal.id)
      const tactics = story ? `<aside class="traceTactics">
        <strong>${esc(story.steps.join(' → '))}</strong>
        <p>${esc([story.buildUp, story.good].filter(Boolean).join(' '))}</p>
        ${story.opposition ? `<p>수비 과제 · ${esc(story.opposition)}</p>` : ''}
        <button data-seek="${story.from}" data-attack>전개 처음부터 · ${time(story.from, true)}</button>
      </aside>` : ''
      return `<section class="traceCard"><h3>${esc(title)}</h3><div>${points}</div>${tactics}<p class="muted">${shot ? esc(shot.note) : '같은 장면에서 연결할 슈팅 후보를 찾지 못했습니다.'}</p></section>`
    })
    .join('')
  open(
    '전체 득점 수집 과정 · 전술 복기',
    `<div class="stack"><p class="muted">시각을 누르면 그때까지 수집한 내용만 표시합니다. 슛과 득점이 한 장면에서 이어져도 같은 선수가 마무리했는지는 영상에서 확인하세요.</p>${cards}</div>`
  )
  for (const button of $('content').querySelectorAll('[data-seek]'))
    button.onclick = () => {
      close()
      forgetClip()
      showTime = true
      $('asOf').checked = true
      seek(Number(button.dataset.seek))
      $('player').scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    }
})
on('endHint', () => {
  if (record?.endHint) reviewPlayback({ type: 'score', side: '?', t: record.endHint.t }, true)
})
on('reference', () => {
  if (!record) return
  stop()
  const current = edits.reference
  open(
    '경기표와 영상 대조',
    `<div class="stack">
   <p class="muted">경기표 JSON에서 최종 점수, 득점자, 득점 시각을 비교합니다. 팀과 이름이 한 명으로 일치하면 명단에서 등번호를 보충합니다. 영상의 원본 기록은 유지합니다.</p>
   ${key === 'demo' && !current ? '<button id="previewDemo">에버턴 예시 경기표로 비교</button>' : ''}
   <label class="drop">경기표 JSON 선택<input type="file" id="sheetFile" accept=".json,application/json" hidden></label>
   <div id="sheetError" class="error" hidden role="alert"></div>
   <div id="comparison" class="result" ${current ? '' : 'hidden'}>${current ? comparisonHTML(record, current) : ''}</div>
   <label class="check" id="confirmOption" hidden><input type="checkbox" id="confirmSheet">이 경기의 최종 경기표임을 확인했습니다. 종료 결과에도 반영합니다.</label>
   <div class="actionbar"><button id="template">양식 저장</button>${current ? '<button id="clearSheet" class="danger">연결 해제</button>' : ''}<button class="primary" hidden id="attachSheet">경기표 연결</button></div>
   </div>`,
    true
  )
  const modelsheet = {
    format: 'pitchlog-reference-1',
    title: '경기표 출처',
    home: record.settings.home,
    away: record.settings.away,
    score: [1, 0],
    players: [{ side: 'H', name: 'PLAYER NAME', no: '10' }],
    goals: [{ side: 'H', player: 'PLAYER NAME', minute: '45+1' }]
  }
  on('template', () => download(JSON.stringify(modelsheet, null, 2), 'application/json', 'json', '경기표양식'))
  const clear = () => {
    delete edits.reference
    if (edits.confirmedBySheet) {
      edits.final = null
      edits.confirmedBySheet = false
    }
  }
  if (current)
    on('clearSheet', () => {
      clear()
      save('경기표 연결을 해제했습니다.')
      close()
    })
  let pending = null,
    version = 0
  const input = $('sheetFile')
  const preview = async (read) => {
    const ticket = ++version
    pending = null
    show('comparison', false)
    show('sheetError', false)
    show('attachSheet', false)
    show('confirmOption', false)
    $('confirmSheet').checked = false
    try {
      const sheet = checkReference(await read())
      if (input !== $('sheetFile') || ticket !== version) return
      compareReference(record, sheet)
      pending = sheet
      $('comparison').innerHTML = comparisonHTML(record, sheet)
      show('comparison', true)
      show('attachSheet', true)
      try {
        attachReference(record, edits, sheet, { confirm: true })
        show('confirmOption', true)
      } catch {
        // Partial or mismatched references may be useful, but cannot confirm a result.
      }
    } catch (err) {
      if (input !== $('sheetFile') || ticket !== version) return
      text('sheetError', err.message)
      show('sheetError', true)
    }
  }
  if ($('previewDemo'))
    on('previewDemo', () => preview(() => (offline ? window.referenceSample : request('/demo-reference.json'))))
  input.onchange = (e) => {
    const file = e.target.files[0]
    if (!file) return
    return preview(async () => {
      if (file.size > 262144) throw Error('경기표는 256KB 이하의 JSON을 사용하세요.')
      return JSON.parse(await file.text())
    })
  }
  on('attachSheet', () => {
    if (!pending) return
    try {
      edits = attachReference(record, edits, pending, { confirm: $('confirmSheet').checked })
      save(
        edits.confirmedBySheet ? '일치한 경기표로 종료 결과를 확인했습니다.' : '리포트에 대조 결과를 반영했습니다.'
      )
      close()
    } catch (err) {
      text('sheetError', err.message)
      show('sheetError', true)
    }
  })
})
on('rename', () => {
  if (!record) return
  stop()
  editor(
    '두 팀 이름 수정',
    `<p class="muted">점수판의 왼쪽과 오른쪽 순서로 입력합니다. 선수와 유니폼 연결은 유지됩니다.</p>
   <div class="grid"><label>왼쪽 팀<input required name="home" maxlength="45" value="${esc(record.settings.home)}"></label>
   <label>오른쪽 팀<input required name="away" maxlength="45" value="${esc(record.settings.away)}"></label></div>
   ${record.detectedTeams ? `<p class="muted">중계에서 읽은 팀명 · ${record.detectedTeams.map(esc).join(' / ')}</p>` : ''}`,
    '팀명 저장',
    (d) => {
      const teams = [d.home.trim(), d.away.trim()]
      if (!teams.every(Boolean) || teams[0] === teams[1]) throw Error('서로 다른 두 팀 이름을 입력하세요.')
      edits.teams = teams
      if (edits.confirmedBySheet) {
        edits.confirmedBySheet = false
        edits.final = null
      }
      save('두 팀 이름을 기록과 리포트에 반영했습니다.')
    }
  )
})
on('finalize', () => {
  if (!record) return
  stop()
  const out = aggregate(record, edits)
  const current = edits.final || out.observed || out.score || ['', '']
  editor(
    '경기 종료 확인',
    `<p class="muted">실제 경기 종료를 확인한 경우에만 최종 점수를 저장하세요. 입력한 점수로 승패를 표시하며 누락된 개인 기록을 만들지 않습니다.</p>
   <div class="grid">${['H', 'A'].map((s, i) => `<label>${esc(teamName(record, s))}<input type="number" name="${s}" required min="0" max="99" step="1" value="${current[i]}"></label>`).join('')}</div>
   <label class="check"><input type="checkbox" required>경기 종료와 최종 점수를 확인했습니다.</label>`,
    '최종 결과 저장',
    (d) => {
      edits.final = [+d.H, +d.A]
      edits.confirmedBySheet = false
      save('경기 종료를 기록했습니다.')
    },
    edits.final ? '<button id="undoFinal" type="button">종료 확인 취소</button>' : ''
  )
  if (edits.final)
    on('undoFinal', () => {
      edits.final = null
      edits.confirmedBySheet = false
      close()
      save('잠정 결과로 되돌렸습니다.')
    })
})
function makeReel() {
  if (job) return toast('분석을 마친 뒤 영상을 저장할 수 있습니다.')
  if (!record?.frames.length) return toast('저장할 장면이 없습니다.')
  const controller = new AbortController()
  const start = Math.max(record.settings.start, timeNow - 6)
  const stop = Math.min(endTime(), timeNow + 5)
  const stamp = (t) => (Number.isInteger(t * 10) ? time(t, true) : String(t))
  const current = stamp(start) + '-' + stamp(stop)
  const count = events(record, edits, { until: endTime() }).filter((e) => e.type === 'goal').length
  const selection = () => clipPlan(record, edits, $('clipRanges').value, $('allGoals').checked)
  const saveLabel = () => ($('reelFormat').value === 'html' ? '영상 포함 HTML 저장' : '무음 MP4 저장')
  editor(
    '경기 장면 영상 저장',
    `<p class="muted">선수와 공의 움직임, 전술 보드, 해당 시각까지 확인된 점수와 기록을 함께 저장합니다.</p>
    <label>녹화 시간 구간<input id="clipRanges" name="ranges" maxlength="3500" value="${current}" placeholder="00:02-00:08, 01:03-01:09">
    <small>여러 구간은 쉼표로 구분하세요. 구간을 비우면 선택한 득점만 저장합니다.</small></label>
    <div class="row"><button type="button" id="nearClip">현재 장면</button>
    <button type="button" id="onlyGoals" ${count ? '' : 'disabled'}>득점만 모으기 · ${count}골</button></div>
    <label class="check"><input type="checkbox" id="allGoals" ${count ? '' : 'disabled'}>전체 득점 장면 포함</label>
    <label class="check"><input type="checkbox" id="movieImage" ${movie ? 'checked' : 'disabled'}>원본 화면 포함${movie ? '' : ' · 원본 미연결'}</label>
    <label>전술 보드<select id="reelBoard"><option value="3" ${options.tilt && !options.follow ? 'selected' : ''}>3D</option><option value="2" ${options.tilt ? '' : 'selected'}>2D</option><option value="follow" ${options.follow ? 'selected' : ''}>근접</option></select></label>
    <label>저장 형식<select id="reelFormat"><option value="mp4">무음 MP4 영상</option><option value="html">영상 포함 HTML 리포트 · 장면 바로가기와 전체 통계</option></select></label>
    <p id="clipPlan" role="status"></p>
    <small>이 기기에서 합계 5분 이내로 만듭니다. 겹치는 부분은 한 번만 쓰고 제외 구간을 뺍니다. ${movieFile ? '원본을 포함하면 로컬 앱이 파일 전체를 임시로 읽습니다. ' : ''}창을 닫으면 저장을 취소합니다.</small>`,
    '무음 MP4 저장',
    async () => {
      const { ranges } = selection()
      const button = $('commit')
      const include = $('movieImage').checked
      const withReport = $('reelFormat').value === 'html'
      const cfg = reelRequest(
        record,
        edits,
        ranges,
        $('reelBoard').value === '2',
        include ? movie : '',
        movieFile,
        controller.signal,
        $('reelBoard').value === 'follow'
      )
      const controls = [...$('editor').querySelectorAll('input:enabled,select:enabled,button:enabled')]
      controls.forEach((el) => (el.disabled = true))
      button.textContent = '영상 만드는 중…'
      show('formError', false)
      try {
        const response = await fetch('/api/reel', cfg)
        if (!response.ok) throw Error((await response.json()).error || '영상을 만들 수 없습니다.')
        const mp4 = await response.blob()
        if (!button.isConnected || !dialog.open || controller.signal.aborted) return false
        if (!mp4.size || mp4.type !== 'video/mp4') throw Error('저장할 영상이 없습니다. 앱을 다시 시작해 보세요.')
        if (withReport) {
          button.textContent = '영상 리포트 정리 중…'
          const { highlightReport, readVideo } = await import('./highlights.mjs')
          const video = await readVideo(mp4)
          if (!button.isConnected || !dialog.open || controller.signal.aborted) return false
          const report = highlightReport([{ record, edits, video, ranges }])
          download(report, 'text/html;charset=utf-8', 'html', '경기영상리포트')
        } else download(mp4, 'video/mp4', 'mp4', '경기장면')
      } catch (err) {
        if (controller.signal.aborted) return false
        if (err instanceof TypeError) throw Error('앱 연결과 원본 동영상 파일을 확인하세요.')
        throw err
      } finally {
        if (button.isConnected) button.textContent = saveLabel()
        controls.forEach((el) => (el.disabled = false))
      }
    }
  )
  const update = () => {
    show('formError', false)
    try {
      const { ranges, duration } = selection()
      text('clipPlan', ranges.length + '구간 · ' + Number(duration.toFixed(2)) + '초 · 1600 × 864 · 25fps')
      $('commit').disabled = false
    } catch (err) {
      text('clipPlan', err.message)
      $('commit').disabled = true
    }
  }
  $('clipRanges').oninput = update
  $('reelFormat').onchange = () => text('commit', saveLabel())
  $('allGoals').onchange = update
  on('onlyGoals', () => {
    $('clipRanges').value = ''
    $('allGoals').checked = true
    update()
  })
  on('nearClip', () => {
    $('clipRanges').value = current
    $('allGoals').checked = false
    update()
  })
  dialog.addEventListener('close', () => controller.abort(), { once: true })
  update()
}
const fileTools = `<div class="actionbar" id="fileTools">
  <button id="json">기록 JSON</button><button id="positions">위치 CSV</button>
  <button id="tacticNotes">전술 분석 TXT</button><button id="picture">현재 장면 PNG</button>
  ${offline ? '' : '<button id="reel">장면 영상 MP4</button>'}
</div>`
const reportFiles = `<div class="actionbar reportSave" role="group" aria-label="선택한 범위 내보내기">
  <button id="csv">시간표 CSV</button><button id="reportPlayers">선수 CSV</button>
  <button id="reportPlans">계획 CSV</button><button id="html" class="primary">리포트 HTML</button>
</div>`
const rangeBar = `<div id="reportScope" role="group" aria-label="경기 리포트 범위">
  <button id="reportNow">현재 시각까지</button><button id="reportAll">전체 기록</button>
  <span id="reportRange" aria-live="polite"></span>
</div>`

function exportFiles(full) {
  if (!record) return
  stop()
  const openedAt = timeNow
  const busy = !!job?.started
  let until = Infinity
  const tools =
    fileTools + '<div class="actionbar"><button id="strategyReport" hidden>전술 리포트 HTML</button></div>'
  open(
    full ? '경기 리포트' : '내보내기',
    full
      ? rangeBar +
          `<div id="reportBody"><section id="reportContent" aria-label="경기 리포트 본문"></section>${tools}</div>` +
          reportFiles
      : '<p class="muted">JSON에는 선수와 공의 시각별 위치, 원본 분석값과 검토 내역이 포함됩니다. 영상은 별도로 보관하세요.</p><br>' +
          tools +
          '<p class="muted" id="exportScopeHint"></p>' +
          reportFiles,
    full
  )
  const strategy = $('strategyReport')
  strategy.hidden = $('progressionTab').hidden
  const strategyLabel = () => (Number.isFinite(until) ? '현재까지' : '전체 경기') + ' 전술 리포트 HTML'
  function setRange(current) {
    until = current ? openedAt : Infinity
    strategy.textContent = strategyLabel()
    if (!full) {
      text('exportScopeHint', current ? time(openedAt, true) + '까지의 기록 내보내기' : '전체 기록 내보내기')
      return
    }
    $('reportNow').setAttribute('aria-pressed', String(current))
    $('reportAll').setAttribute('aria-pressed', String(!current))
    $('reportRange').textContent = current
      ? time(openedAt, true) + (busy ? ' · 리포트를 연 시각' : ' 기준')
      : '전체 기록 · ' + time(record.settings.start, true) + ' – ' + time(endTime(), true)
    $('fileTools').hidden = current
    $('reportContent').innerHTML = resultHTML(record, edits, { until, interactive: true, goalReads: goalReviews(record, edits, until) })
    $('reportBody').scrollTop = 0
    dialog.scrollTop = 0
  }
  if (full) {
    $('reportAll').disabled = busy
    on('reportNow', () => setRange(true))
    on('reportAll', () => setRange(false))
    on('reportContent', (event) => {
      const target = event.target.closest('[data-report-time]')
      if (!target) return
      close()
      seek(Number(target.dataset.reportTime))
    })
  }
  setRange(showTime || record.complete === false || busy)
  on('json', () => download(JSON.stringify({ ...record, edits, ...watch.audio.snapshot() }), 'application/json', 'json'))
  const saveCSV = (get, label) => download(get(record, edits, until), 'text/csv;charset=utf-8', 'csv', label)
  on('csv', () => saveCSV(csv, '경기기록'))
  on('reportPlayers', () => saveCSV(playerCSV, '선수기록'))
  on('reportPlans', () => saveCSV(planCSV, '전술계획'))
  on('tacticNotes', () => download(board.notes(), 'text/plain;charset=utf-8', 'txt', '전술분석'))
  on('strategyReport', async () => {
    const original = record
    const cutoff = until
    strategy.disabled = true
    strategy.textContent = '양 팀 전술 분석 중…'
    try {
      const { strategyReview, strategyHTML } = await import('./strategy-report.mjs')
      if (!strategy.isConnected || !dialog.open || original !== record || cutoff !== until) return
      const { data } = strategyReview(record, edits, { until })
      download(strategyHTML(data), 'text/html;charset=utf-8', 'html', '경기전술')
    } catch (e) {
      toast('전술 리포트 생성 실패 · ' + e.message)
    } finally {
      strategy.textContent = strategyLabel()
      strategy.disabled = false
    }
  })
  if (!offline) on('reel', makeReel)
  on('picture', async () => {
    const button = $('picture')
    const original = record
    const t = timeNow
    try {
      button.disabled = true
      $('sceneError')?.remove()
      const { scene } = await import('./scene.mjs')
      if (!button.isConnected || record !== original || !dialog.open) return
      if (movie && (video.readyState < 2 || video.seeking || Math.abs(video.currentTime - t) > 0.1))
        throw Error('장면을 불러오는 중입니다. 잠시 후 다시 저장하세요.')
      const canvas = scene({
        record,
        edits,
        t,
        video: movie ? video : null,
        options,
        createCanvas: (width, height) => Object.assign(document.createElement('canvas'), { width, height })
      })
      const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!png) throw Error('장면을 저장할 수 없습니다.')
      if (original === record && dialog.open)
        download(png, 'image/png', 'png', '경기장면-' + time(t, true).replaceAll(':', '-'))
    } catch (err) {
      button.textContent = '장면 저장 다시 시도'
      let reason = $('sceneError')
      if (!reason) {
        reason = Object.assign(document.createElement('p'), { id: 'sceneError', className: 'error' })
        button.parentElement.after(reason)
      }
      reason.textContent = err.message
    } finally {
      button.disabled = false
    }
  })
  on('positions', async () => {
    const btn = $('positions')
    btn.disabled = true
    btn.textContent = '위치 정리 중…'
    const chunks = []
    const original = record
    const snapshot = { ...record, frames: record.frames.slice() }
    try {
      for (const chunk of positionCSV(snapshot, edits)) {
        chunks.push(chunk)
        if (chunks.length % 12 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0))
          if (!dialog.open || original !== record || !btn.isConnected) return
        }
      }
      download(chunks, 'text/csv;charset=utf-8', 'csv', '선수와공-위치')
    } catch {
      toast('메모리가 부족하면 구간을 나누어 내보내세요.')
    } finally {
      btn.disabled = false
      btn.textContent = '위치 CSV'
    }
  })
  on('html', () => download(reportFile(record, edits, until, goalReviews(record, edits, until)), 'text/html;charset=utf-8', 'html'))
}
on('report', () => exportFiles(true))
on('export', () => exportFiles(false))

function reviewStart(data) {
  const edits = data.edits || empty()
  const [first] = goalTrace(data, edits)
  if (!first) return data.frames.find((f) => f.map && f.b.length)?.t ?? data.settings.start
  const beforeCaption = first.goal.t - 7
  return Math.max(data.settings.start, first.shot ? Math.min(beforeCaption, first.shot.t - 2.5) : beforeCaption)
}

function sampleURL(id) {
  if (offline) return (id === 'demo' ? window.matchVideo : window.kickVideo) || ''
  return document.documentElement.dataset.missingClips?.split(' ').includes(id) ? '' : '/' + id + '.mp4'
}
async function example() {
  if (offline && exerciseName()) return exercise(exerciseName())
  const data = offline ? window.recordSample : await request('/demo.json')
  if (!data) throw Error('예시를 찾지 못했습니다. 로컬 앱에서 새 영상을 열 수 있습니다.')
  if (offline && window.reviewId) {
    return setRecord(
      data,
      'review-' + window.reviewId,
      '',
      data.settings.home + ' vs ' + data.settings.away,
      reviewStart(data),
      true
    )
  }
  setRecord(data, 'demo', sampleURL('demo'), '에버턴 vs 옥스퍼드 · 하이라이트', 8)
}
function isExercise(view) {
  return view === 'wings' || view === 'transition'
}
function exerciseName() {
  return window.wingExample ? 'wings' : window.transitionExample ? 'transition' : null
}
async function exercise(view) {
  const { transitionDemo, wingDemo } = await import('./transition-demo.mjs')
  if (job) return
  stop()
  if (view === 'wings') setRecord(wingDemo(), view, '', '측면 침투 · 바깥과 안쪽 추월', 22)
  else setRecord(transitionDemo(), 'transition', '', '수비 전환 · 회수와 측면 전진', 26.3)
}
async function freeKick() {
  stop()
  const data = offline ? window.kickSample : await request('/kick.json')
  if (!job && data)
    setRecord(data, 'kick', sampleURL('kick'), '튀르키예 리그 · 프리킥과 등번호', 1.7)
}
async function reviewRecord(info) {
  if (!info) return notice('연결된 경기 기록이 없습니다. 기록 열기에서 JSON을 선택하세요.')
  stop()
  const data = await request('/api/review/record.json')
  if (job) return
  setRecord(
    data,
    'review-' + info.id,
    info.video ? '/api/review/video' : '',
    '저장 기록 · ' + info.home + ' vs ' + info.away,
    reviewStart(data)
  )
}
function lockSources(value) {
  for (const button of $('sources').querySelectorAll('button')) button.disabled = value
}
// Block all source selectors while a potentially large record is being read.
async function changeSource(load) {
  if (coach.editing) throw Error('작성 중인 전술 계획이나 리뷰를 저장하거나 취소해 주세요.')
  if (job || preparing || opening || pendingShare?.alive) throw Error('진행 중인 축구 작업을 먼저 마치세요.')
  if (dialog.open) close()
  stop()
  opening = true
  lockSources(true)
  show('sourceStatus', true)
  $('sources').setAttribute('aria-busy', 'true')
  try {
    await load()
  } finally {
    opening = false
    show('sourceStatus', false)
    lockSources(Boolean(job || preparing))
    $('sources').removeAttribute('aria-busy')
  }
}
async function openRecord({ view, file, id, t, asOf, coach: planning, team, compare, lens, fromStart, watch: watching }) {
  if (view === 'record' && file) {
    await importRecord(file,watching)
    if(fromStart)t=record.settings.start
    if (Number.isFinite(t)) seekScene(t, Boolean(asOf))
    if (planning || compare || lens) coach.open(team, compare, lens)
    return
  }
  if (view === 'kick') await freeKick()
  else if (isExercise(view)) {
    await exercise(view)
    seekScene(t, Boolean(asOf))
    coach.open(team || 'H', false, true)
    return
  } else if (view === 'demo') await example()
  else if (view === 'review') {
    const { review } = await request('/api/catalog')
    show('reviewMatch', !!review)
    if (!review) throw Error('연결된 전체 경기가 없습니다. 검토 기록을 연결한 뒤 다시 열어 주세요.')
    await reviewRecord(review)
  } else if (view === 'saved' && /^[0-9a-f]{20}$/.test(id)) {
    const data = await request('/api/records/' + id)
    setRecord(data, id, '', data.settings.home + ' vs ' + data.settings.away)
  } else throw Error('요청한 축구 기록을 찾을 수 없습니다.')
  if(fromStart || (view==='review' && watching && !Number.isFinite(t))) t=record.settings.start
  seekScene(t, Boolean(asOf))
  if (planning || compare || lens) coach.open(team, compare, lens)
}
function pickSource(view) {
  const target = view === 'kick' ? { view, t: 2.9, asOf: true } : { view }
  return changeSource(() => openRecord(target)).catch((error) => notice(error.message))
}
if (offline && window.reviewId) text('demoSource', '내장 기록')
if (offline && window.transitionExample) text('demoSource', '전환 훈련')
if (offline && window.wingExample) text('demoSource', '측면 훈련')
show('kickSource', !offline || Boolean(window.kickSample))
on('demoSource', () => pickSource((offline && exerciseName()) || 'demo'))
on('kickSource', () => pickSource('kick'))
on('reviewMatch', () => pickSource('review'))
async function history() {
  if (job) return toast('진행 중인 분석을 먼저 마치세요.')
  stop()
  let list = [],
    connected = null
  if (!offline) {
    try {
      const catalog = await request('/api/catalog')
      list = catalog.matches
      connected = catalog.review
      show('reviewMatch', !!connected)
    } catch (err) {
      notice(err.message)
    }
  }
  open(
    '기록 열기',
    `<div class="stack">
    <button id="importBtn" class="primary">${icon('upload')}JSON 기록 열기</button>
    <p class="muted">이 기기에서 분석한 경기입니다. 저장된 좌표만으로 재생하거나 원본 영상을 다시 연결할 수 있습니다.</p>
    ${connected ? `<button class="history" id="existing"><strong>${esc(connected.home)} vs ${esc(connected.away)}<small>${connected.video ? '원본 연결됨' : '검토용 기록'} · ${time(connected.duration)}</small></strong>${icon('arrow')}</button>` : ''}
    <button class="history" id="demoBtn"><strong>${offline && window.reviewId ? `${esc(window.recordSample.settings.home)} vs ${esc(window.recordSample.settings.away)}<small>내장 기록 · ${time(window.recordSample.info.duration)}</small>` : '에버턴 vs 옥스퍼드<small>예시 하이라이트 · 01:10</small>'}</strong>${icon('arrow')}</button>
    ${offline && !window.kickSample ? '' : `<button class="history" id="kickBtn"><strong>튀르키예 리그 프리킥<small>유니폼 등번호 검토 · 00:07.2</small></strong>${icon('arrow')}</button>`}
    ${list.map((m) => `<button class="history" data-match="${esc(m.id)}"><strong>${esc(m.home)} vs ${esc(m.away)}<small>${dateTime(m.created)} · ${time(m.duration)} · ${m.complete ? '완료' : '부분 기록'}</small></strong>${icon('arrow')}</button>`).join('')}
    </div>`
  )
  on('importBtn', () => $('fileJSON').click())
  if ($('kickBtn')) on('kickBtn', () => pickSource('kick'))
  if (connected) on('existing', () => pickSource('review'))
  on('demoBtn', () => pickSource('demo'))
  for (const b of $('content').querySelectorAll('[data-match]'))
    b.onclick = async () => {
      const id = b.dataset.match
      try {
        const data = await request('/api/records/' + id)
        setRecord(data, id, '', dateTime(list.find((m) => m.id === id).created))
        close()
      } catch (err) {
        close()
        notice(err.message)
      }
    }
}
on('library', history)
$('fileJSON').addEventListener('change', async (ev) => {
  const file = ev.target.files[0]
  if (!file) return
  ev.target.value = ''
  await importRecord(file)
})
// Hash every byte in fixed-size blocks so a large match does not need a second full copy.
// Size/time keys from older releases have no proof of ownership. Leave them untouched.
async function recordKey(file) {
  try {
    if (!file.size || !crypto.subtle) return ''
    const block = 8 * 1024 ** 2
    const hashes = new Uint8Array(32 * Math.ceil(file.size / block))
    for (let offset = 0; offset < file.size; offset += block) {
      const bytes = await file.slice(offset, offset + block).arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      hashes.set(new Uint8Array(digest), 32 * (offset / block))
    }
    const id = new Uint8Array(await crypto.subtle.digest('SHA-256', hashes))
    return 'file-v2-' + Array.from(id, (n) => n.toString(16).padStart(2, '0')).join('')
  } catch {
    // An unavailable file or Web Crypto must not select another match's local edits.
    return ''
  }
}
async function importRecord(file, strict = false) {
  close()
  try {
    if (file.size > 650 * 1024 ** 2) throw Error('불러올 수 있는 JSON 크기를 초과했습니다.')
    const r = validate(JSON.parse(await file.text()))
    const exampleFootage =
      r.credit?.url === 'https://commons.wikimedia.org/wiki/File:LADIES_HIGHLIGHTS-_EVERTON_4-0_OXFORD.webm' &&
      Math.abs(r.info.duration - 70.3) < 0.04
    const freeKickFootage =
      r.credit?.url ===
        'https://commons.wikimedia.org/wiki/File:37._Haftan%C4%B1n_En_%C4%B0yi_Gol%C3%BC_(2021-22_S%C3%BCper_Lig)_-_Mario_Balotelli_(Adana_Demirspor).webm' &&
      Math.abs(r.info.duration - 7.2) < 0.04
    const url = exampleFootage ? sampleURL('demo') : freeKickFootage ? sampleURL('kick') : ''
    setRecord(r, await recordKey(file), url, file.name, undefined, true)
  } catch (err) {
    if(strict)throw Error('기록을 열지 못했습니다. ' + err.message)
    notice('기록을 열지 못했습니다. ' + err.message)
  }
}
on('relink', () => $('fileVideo').click())
$('fileVideo').addEventListener('change', (ev) => {
  const file = ev.target.files[0]
  if (!file) return
  ev.target.value = ''
  if (record.info.bytes && file.size !== record.info.bytes)
    return notice('분석한 영상과 용량이 다릅니다. 원본 파일을 다시 선택하세요.')
  const url = URL.createObjectURL(file)
  const probe = document.createElement('video')
  probe.preload = 'metadata'
  probe.onloadedmetadata = () => {
    if (Math.abs(record.info.duration - probe.duration) > 1.5) {
      notice('기록의 영상 길이와 다릅니다. 원본 영상을 선택하세요.')
      URL.revokeObjectURL(url)
    } else {
      notice()
      loadMovie(url, file)
      watch.audio.refresh()
      toast('원본 영상을 연결했습니다.')
    }
  }
  probe.onerror = () => {
    notice('이 브라우저에서는 재생할 수 없는 형식입니다.')
    URL.revokeObjectURL(url)
  }
  probe.src = url
})

// The file and screen workflows keep their respective form handlers and
// share one layout. Preserve the submit button and native form validation.
function arrangeSetup() {
  const choice = $('watchAtStart')
  $('editor').classList.add('sv-setup')
  ;($('readFirst') || $('setupMore')).before($('formError'), $('commit').parentElement)
  $('setupMore').open = !choice.checked
  choice.onchange = () => {
    const words = setupWords(choice.checked)
    text('setupTitle', words.title)
    text('commit', words.start)
    if ($('readFirst')) show('readFirst', choice.checked)
  }
  choice.onchange()
}
function newMatch(initialFile = null, voiceExample = false, watchWhenReady = false) {
  if (job || preparing) return toast('진행 중인 경기의 분석을 먼저 마치세요.')
  if (offline) {
    open(
      '새 영상 분석',
      `<div class="stack"><p>새 영상은 로컬 앱에서 분석합니다. 실행 중인 기록실로 이동하세요.</p>
    <a class="asButton primary" href="http://127.0.0.1:8789/">로컬 기록실 열기</a>
    <p class="muted">앱이 꺼져 있다면 soccer-vision 폴더에서 <code>uv run app.py</code>를 실행하세요.</p></div>`
    )
    return
  }
  stop()
  let chosen = null,
    region = null,
    previewURL = ''
  editor(
    watchWhenReady ? '녹화로 관전' : '새 영상 분석',
    `
    <section class="sv-setup-scene" aria-label="경기 화면">
      <div class="sv-setup-title"><h3>경기 화면</h3>
        <label class="drop" id="drop" tabindex="0" role="button" title="파일 선택 또는 변경">${icon('upload')}<b id="fileName">영상을 끌어 놓거나 파일 선택</b>
          <small>MP4 · MOV · WebM · MKV 등, 최대 32GB</small>
          <input type="file" name="video" id="videoFile" accept="video/*,.mkv,.ts,.avi,.mpg" hidden>
        </label>
      </div>
      <video id="preview" muted playsinline preload="metadata" hidden></video>
      <canvas id="crop" hidden aria-label="점수판과 선수 유니폼을 선택할 미리보기"></canvas>
      <div class="sv-setup-body">
        <div class="row" id="previewBar" hidden>
          <span id="previewTime"></span>
          <input type="range" id="offset" value="0" min="0" step=".1" aria-label="설정 미리보기 시각">
          <button type="button" id="resetRegion">영역 초기화</button>
        </div>
        <div class="grid">
          <label>시작 <input name="start" value="00:00" placeholder="분:초"></label>
          <label>종료 <input name="end" placeholder="영상 끝까지"></label>
        </div>
        <small id="cropHelp">선수와 공은 영상에서 자동으로 찾습니다. 점수판이 작으면 미리보기에서 점수판만 드래그해 알려 주세요.</small>
        ${voiceExample ? '<small id="sampleCredit">beIN SPORTS Türkiye · 프리킥 영상 7.2초 발췌 · CC BY 3.0 · 한국어 합성 음성 추가</small>' : ''}
      </div>
    </section>
    <section id="matchSettings" class="sv-setup-controls" aria-label="축구 경기 준비">
      <div class="sv-setup-title"><h3 id="setupTitle">분석 준비</h3></div>
      <div id="voiceSetup"></div>
      <small id="readFirst" hidden>영상을 먼저 읽은 뒤 처음부터 재생합니다.</small>
      <details id="setupMore" class="sv-setup-more"><summary>분석 설정</summary><div class="sv-setup-list">
      ${fieldTools}
      <div class="grid">
        <label>홈팀 · 왼쪽 점수<input name="home" maxlength="45" placeholder="비우면 자막에서 탐색"></label>
        <label>원정팀 · 오른쪽 점수<input name="away" maxlength="45" placeholder="비우면 자막에서 탐색"></label>
      </div>
      <label>분석 모드<select name="mode" id="analysisMode">
        <option value="fast">빠르게 · 초당 4장</option>
        <option value="standard" selected>표준 · 초당 6장, 심판·골키퍼 구분</option>
        <option value="detail">정밀 · 초당 10장, 빠른 패스와 슈팅</option>
      </select><small id="modeHint">공이 작거나 빠른 중계는 정밀 모드를 권장합니다.</small></label>
      <label>자세와 공 접촉 판독<select name="pose" id="poseMode">
        ${poseModels.length ? `<option value="auto">다중 AI · ${poseModels.map(modelName).join(' + ')} · 발과 공 대조</option>` : ''}
        <option value="off">선수·공·경기장만 분석</option>
        ${poseModels.map((k) => `<option value="${k}">${modelName(k)}만 사용해 자세 분석</option>`).join('')}
      </select><small>${poseModels.length ? '선수 위치와 관절을 대조합니다. 분석 시간이 늘어납니다.' : '자세 모델이 없습니다. 기본 영상 분석은 가능합니다.'}</small></label>
      <label class="check"><input type="checkbox" name="ocr" checked>점수판과 득점 자막 읽기</label>
      <label class="check"><input type="checkbox" name="shirts">유니폼 등번호 후보 찾기 · 분석 시간 증가</label>
      <details><summary>제외 구간 · 유니폼 설정</summary>
        <div class="stack">
         <label>분석에서 뺄 구간<input name="skipRanges" maxlength="1800" placeholder="00:00-01:30, 46:05-59:20"></label>
         <small>알고 있는 광고나 하프타임을 쉼표로 나눠 입력하세요. 생략하면 영상에서 자동으로 구분합니다.</small>
         <label class="check"><input type="checkbox" name="manual" id="useKits">유니폼 색 직접 지정</label>
         <div class="grid" id="kits" hidden>
          <div><label class="check">홈팀 <input type="color" value="#5559ba" name="first"></label>
          <button type="button" id="sampleHome" aria-pressed="false" hidden>화면에서 홈팀 색 선택</button></div>
          <div><label class="check">원정팀 <input type="color" value="#f6e44a" name="second"></label>
          <button type="button" id="sampleAway" aria-pressed="false" hidden>화면에서 원정팀 색 선택</button></div>
         </div>
         <small>자동 구분은 진한 색을 홈으로 시작합니다. 분석 후 전술 보드에서 바꿀 수 있습니다.</small>
        </div>
      </details>
      <label class="check"><input id="watchAtStart" type="checkbox" name="watchAtStart" ${watchWhenReady===true?'checked':''}>준비되면 전체창으로 관전</label>
      <p class="muted">이 기기에서 처리합니다. 분석 후에는 기록만 보관하며, 중간에 멈춰도 그 시점까지 저장할 수 있습니다.</p>
      </div></details>
    </section>`,
    '분석 시작',
    async (d) => {
      if (!chosen) throw Error('분석할 축구 영상을 선택하세요.')
      const start = seconds(d.start),
        end = d.end.trim() ? seconds(d.end) : null
      if (!Number.isFinite(start) || (end !== null && !(end > start)))
        throw Error('시작과 종료 시각을 확인하세요.')
      if (d.home.trim() && d.home.trim() === d.away.trim()) throw Error('두 팀 이름을 다르게 입력하세요.')
      if (d.manual && d.first === d.second) throw Error('유니폼 색을 다르게 지정하세요.')
      const cfg = {
        home: d.home.trim(),
        away: d.away.trim(),
        start,
        end,
        mode: d.mode,
        pose: d.pose || 'off',
        region,
        views: landmarks.values(),
        skip: intervals(d.skipRanges || '', start, end ?? Infinity),
        ocr: !!d.ocr,
        shirts: !!d.shirts,
        colors: d.manual ? [d.first, d.second] : null
      }
      await analyze(chosen, cfg, audio.settings(), !!d.watchAtStart)
    }
  )
  arrangeSetup()
  const audio = watch.audio.setup($('voiceSetup'), { share: false, board: $('editor').elements.ocr })
  $('drop').onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      $('videoFile').click()
    }
  }
  const preview = $('preview'),
    canvas = $('crop')
  const cropHint = $('cropHelp').textContent
  let sampling = null
  const landmarks = calibration(preview, paintRegion, () => sampleMode(null), time)
  function sampleMode(which) {
    sampling = which
    for (const id of ['sampleHome', 'sampleAway']) $(id).setAttribute('aria-pressed', String(which === id))
    text(
      'cropHelp',
      which
        ? (which === 'sampleHome' ? '홈팀' : '원정팀') +
            ' 필드 선수의 상의를 누르세요. 등번호·그림자·잔디를 피하면 더 정확합니다.'
        : cropHint
    )
    paintRegion()
  }
  for (const id of ['sampleHome', 'sampleAway']) on(id, () => sampleMode(sampling === id ? null : id))
  let pickedMode = false
  $('analysisMode').onchange = () => {
    pickedMode = true
  }
  function paintRegion() {
    if (!preview.videoWidth || preview.readyState < 2) return
    canvas.width = Math.min(1280, preview.videoWidth)
    canvas.height = Math.round((canvas.width * preview.videoHeight) / preview.videoWidth)
    text('previewTime', time(preview.currentTime, true))
    const c = canvas.getContext('2d')
    c.drawImage(preview, 0, 0, canvas.width, canvas.height)
    if (landmarks.active) {
      text('cropHelp', '경기장 기준점 지정 중 · 골대는 바닥에 닿는 부분을 누르세요.')
      landmarks.draw(c, canvas.width, canvas.height)
      return
    }
    if (!sampling) text('cropHelp', cropHint)
    if (region && !sampling) {
      const [x, y, w, h] = region
      c.lineWidth = 2
      c.strokeStyle = '#cefa6a'
      c.fillStyle = '#cefa6a29'
      c.strokeRect(x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height)
      c.fillRect(x * canvas.width, y * canvas.height, w * canvas.width, h * canvas.height)
    }
  }
  const point = (e) => {
    const rect = canvas.getBoundingClientRect()
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height].map((v) =>
      Math.min(1, Math.max(0, v))
    )
  }
  let anchor = null
  canvas.addEventListener('pointerdown', (e) => {
    if (preview.seeking || preview.readyState < 2) return
    if (landmarks.active) {
      landmarks.take(point(e))
      return
    }
    if (sampling) {
      const color = kitSwatch(canvas, ...point(e))
      if (!color) return
      const home = sampling === 'sampleHome'
      $('editor').elements[home ? 'first' : 'second'].value = color
      sampleMode(null)
      text(
        'cropHelp',
        (home ? '홈팀' : '원정팀') + ' 유니폼을 ' + color + ' 색으로 지정했습니다. 점수판 영역은 드래그하세요.'
      )
      return
    }
    anchor = point(e)
    canvas.setPointerCapture?.(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!anchor) return
    const [x, y] = point(e),
      [a, b] = anchor
    region = [Math.min(a, x), Math.min(b, y), Math.abs(a - x), Math.abs(b - y)]
    paintRegion()
  })
  const endRegion = () => {
    anchor = null
    if (region && (region[2] < 0.03 || region[3] < 0.015)) region = null
    paintRegion()
  }
  canvas.addEventListener('pointerup', endRegion)
  canvas.addEventListener('pointercancel', endRegion)
  on('resetRegion', () => {
    region = null
    paintRegion()
  })
  $('offset').oninput = (e) => {
    preview.currentTime = +e.target.value
    text('previewTime', time(preview.currentTime, true))
  }
  preview.onloadedmetadata = () => {
    const lowResolution = preview.videoHeight > 0 && preview.videoHeight <= 540
    if (!pickedMode) $('analysisMode').value = lowResolution ? 'detail' : 'standard'
    text(
      'modeHint',
      lowResolution
        ? '작은 공의 빠른 움직임을 놓치기 쉬운 해상도입니다. 정밀 모드를 권장합니다.'
        : '공이 작거나 빠른 중계는 정밀 모드를 권장합니다.'
    )
    if (Number.isFinite(preview.duration)) {
      $('offset').max = preview.duration
      preview.currentTime = Math.min(45, preview.duration * 0.15)
      $('offset').value = preview.currentTime
    }
  }
  preview.onloadeddata = preview.onseeked = () => {
    show('previewBar', true)
    show('crop', true)
    show('pitchTools', true)
    show('sampleHome', true)
    show('sampleAway', true)
    paintRegion()
  }
  preview.onerror = () =>
    text('cropHelp', '이 형식은 미리보기가 지원되지 않습니다. 자동 영역으로 분석할 수 있습니다.')
  $('useKits').onchange = (e) => {
    show('kits', e.target.checked)
    if (!e.target.checked) sampleMode(null)
  }
  function pick(file) {
    if (!file) return
    chosen = file
    if (voiceExample) $('sampleCredit').hidden = file !== initialFile
    if (!pickedMode) $('analysisMode').value = 'standard'
    text('modeHint', '공이 작거나 빠른 중계는 정밀 모드를 권장합니다.')
    text('fileName', file.name + ' · ' + (file.size / 1048576).toFixed(1) + ' MB')
    $('drop').classList.add('selected')
    region = null
    landmarks.reset()
    sampleMode(null)
    show('sampleHome', false)
    show('sampleAway', false)
    if (previewURL) URL.revokeObjectURL(previewURL)
    show('crop', false)
    show('pitchTools', false)
    show('previewBar', false)
    previewURL = URL.createObjectURL(file)
    preview.src = previewURL
  }
  $('videoFile').onchange = (e) => pick(e.target.files[0])
  if (initialFile) pick(initialFile)
  if (voiceExample) {
    audio.select('ko')
    $('analysisMode').value = 'fast'
    $('poseMode').value = 'off'
    pickedMode = true
  }
  $('drop').ondragover = (e) => {
    e.preventDefault()
    $('drop').classList.add('over')
  }
  $('drop').ondragleave = () => $('drop').classList.remove('over')
  $('drop').ondrop = (e) => {
    e.preventDefault()
    $('drop').classList.remove('over')
    pick(e.dataTransfer.files[0])
  }
  dialog.addEventListener(
    'close',
    () => {
      if (previewURL) URL.revokeObjectURL(previewURL)
    },
    { once: true }
  )
}
on('start', () => newMatch())

function shareScreen(watchWhenReady = true) {
  if (job || preparing || offline) return
  stop()
  let source = null, valid = false
  const lifetime = new AbortController()
  editor(
    '중계 창 연결',
    `
    <section class="sv-setup-scene" aria-label="경기 화면">
      <div class="sv-setup-title"><h3>경기 화면</h3></div>
      <div class="sv-connect">
        <b>OTT나 YouTube가 재생 중인 탭 또는 창을 선택하세요</b>
        <p>보호된 영상은 검게 보일 수 있습니다. 음성 자막을 원하면 연결 전에 언어를 고르고 브라우저에서 탭 오디오 공유를 허용하세요.</p>
        <div class="row">
          <button type="button" id="chooseShare" class="sv-connect-action">중계 창 연결</button>
          <button type="button" id="allShare" hidden>영역 초기화</button>
        </div>
      </div>
      <canvas id="shareCrop" aria-label="분석할 경기 영역 드래그" hidden></canvas>
      <div class="sv-setup-body">
        <small id="shareHelp">연결 후 미리보기에서 관전할 영역을 드래그할 수 있습니다.</small>
      </div>
    </section>
    <section id="matchSettings" class="sv-setup-controls" aria-label="축구 경기 준비">
      <div class="sv-setup-title"><h3 id="setupTitle">분석 준비</h3></div>
      <div id="voiceSetup"></div>
      <small>시작하면 선택한 영역을 분석해 경기 기록을 저장합니다. 원본 영상과 소리는 녹화하지 않습니다. 확정 자막은 기록에 포함됩니다.</small>
      <details id="setupMore" class="sv-setup-more"><summary>분석 설정</summary><div class="sv-setup-list">
      <div class="grid">
        <label>홈팀 · 왼쪽 점수<input name="home" maxlength="45" placeholder="자막에서 탐색"></label>
        <label>원정팀 · 오른쪽 점수<input name="away" maxlength="45" placeholder="자막에서 탐색"></label>
      </div>
      <small id="sampleSize"></small>
      <label>분석 표본 속도<select name="mode">
        <option value="fast">빠르게 · 초당 4장</option>
        <option value="standard" selected>표준 · 초당 6장</option>
        <option value="detail">정밀 · 초당 10장</option>
      </select></label>
      <label class="check"><input type="checkbox" name="pose" ${poseModels.length ? 'checked' : 'disabled'}>발목과 공 대조 ${poseModels.map(modelName).join(' + ')}</label>
      <label class="check"><input type="checkbox" name="ocr" checked>점수판과 득점 자막 읽기</label>
      <label class="check"><input type="checkbox" name="shirts">등번호 후보 찾기</label>
      <label class="check"><input id="watchAtStart" type="checkbox" name="watchAtStart" ${watchWhenReady===true?'checked':''}>준비되면 전체창으로 관전</label>
      <small>분석 창을 보이게 두세요. 지연되거나 멈춘 구간은 공백으로 남습니다.</small>
      </div></details>
    </section>`,
    '분석 시작',
    async (d) => {
      if (button.disabled) return false
      if (!valid || !source?.alive) throw Error('먼저 중계 창을 연결하고 영역을 확인하세요.')
      if (d.home.trim() && d.home.trim() === d.away.trim()) throw Error('두 팀 이름을 다르게 입력하세요.')
      const input = source
      const cfg = {
        home: d.home.trim(),
        away: d.away.trim(),
        mode: d.mode,
        pose: d.pose ? 'auto' : 'off',
        ocr: !!d.ocr,
        shirts: !!d.shirts
      }
      button.disabled = true
      area.inert = $('allShare').disabled = true
      let id
      try {
        id = await input.start(request, cfg, (message) => {
          if (message) notice(message)
          if (job?.id === input.id) signal('stop')
        })
      } catch (err) {
        button.disabled = area.inert = false
        if (button.isConnected) $('allShare').disabled = false
        throw err
      }
      input.mount($('shareLive'))
      input.video.addEventListener('resize', sizeVideo)
      sharing = input
      pendingShare = null
      source = null
      monitor(id, '축구 중계', null, !!d.watchAtStart, audio.settings())
      bindAudio(null, id)
      watch.audio.begin(audio.settings())
    }
  )
  arrangeSetup()
  const audio = watch.audio.setup($('voiceSetup'), { board: $('editor').elements.ocr })
  const button = $('chooseShare'),
    area = $('shareCrop'),
    submit = $('commit')
  submit.disabled = true
  button.onclick = async () => {
    if (!button.isConnected || button.disabled) return
    button.disabled = submit.disabled = true
    show('formError', false)
    try {
      const input = await chooseShare(document.createElement('video'), navigator.mediaDevices, audio.capture(), lifetime.signal)
      if (!dialog.open || !button.isConnected) return input.release()
      source?.release()
      valid = false
      pendingShare = source = input
      audio.stream(input.stream)
      input.onEnd = () => {
        if (!button.isConnected || source !== input) return
        submit.disabled = true
        text('sampleSize', '')
        text('shareHelp', '연결이 종료됐습니다. 중계 창을 다시 선택하세요.')
        area.width = 0
        show('shareCrop', false)
        show('allShare', false)
        pendingShare = source = null
        audio.stream(null)
      }
      const reset = sharePreview(input, area, (message, size) => {
        valid = !!size
        submit.disabled = !valid
        text('shareHelp', message)
        text('sampleSize', size ? '분석 표본 · ' + size.join(' × ') + ' · 원본 관전 화질에는 영향을 주지 않습니다.' : '')
      })
      $('allShare').onclick = reset
      show('allShare', true)
      show('shareCrop', true)
    } catch (err) {
      if (dialog.open && button.isConnected) {
        text('formError', err.message)
        show('formError', true)
      }
    } finally {
      button.disabled = false
      submit.disabled = !source?.alive || !valid
    }
  }
  dialog.addEventListener(
    'close',
    () => {
      lifetime.abort()
      if (pendingShare === source) pendingShare = null
      source?.release()
      area.onpointerdown = area.onpointermove = area.onpointerup = area.onpointercancel = null
      area.width = 0
      if (button.isConnected) $('allShare').onclick = null
    },
    { once: true }
  )
}
show('shareScreen', !offline)
on('shareScreen', () => shareScreen())
function endShare() {
  if (sharing) {
    miniSamples = liveMiniSamples(soccerReader, liveSoccerMap, sparsePicture)
    sharing.video.removeEventListener('resize', sizeVideo)
    if (record) fitVideo(false)
    watch.audio.endLive()
  }
  sharing?.release()
  sharing = null
  watch.audio.refresh()
  show('shareMotion',false)
  $('liveFrame').width = 0
  show('liveFrame', false)
}
window.addEventListener('pagehide', () => {
  cancelVideoFit()
  pendingShare?.release()
  if (sharing?.alive && job?.id === sharing.id) {
    const address = sharing.url + 'stop'
    endShare()
    fetch(address, { method: 'POST', keepalive: true, headers: { 'X-Soccer-Local': '1' } }).catch(() => {})
  }
})

function busy(value) {
  lockSources(value)
  show('progress', value)
}
async function analyze(file, cfg, audio, watchAtStart = false) {
  if (job || preparing) throw Error('진행 중인 분석을 먼저 마치세요.')
  const ext = file.name.match(/\.[a-zA-Z0-9]+$/)?.[0]
  if (!ext || file.size > 32 * 1024 ** 3)
    throw Error('확장자가 있는 지원 영상 파일을 선택하세요. 최대 32GB입니다.')
  text('commit', '이 기기에서 영상 준비 중…')
  preparing = true
  lockSources(true)
  try {
    const answer = await request('/api/analyze', {
      method: 'POST',
      headers: {
        'X-Soccer-Local': '1',
        'X-Extension': ext,
        'X-Options': encodeURIComponent(JSON.stringify(cfg)),
        'Content-Type': 'application/octet-stream'
      },
      body: file
    })
    uploadURL = URL.createObjectURL(file)
    monitor(answer.id, file.name, file, watchAtStart, audio)
  } finally {
    preparing = false
    if (!job) busy(false)
  }
}
function monitor(id, name, file = null, watchAtStart = false, audio = null) {
  stop()
  notice()
  busy(true)
  follow = true
  job = { id, name, file, audio, watchAtStart, control: 0, n: 0, phase: 'running', started: false, backlog: [], timings: [] }
  text('work', '분석 모델 준비 중')
  text('stage', '첫 번째 프레임을 기다리고 있습니다.')
  text('stopJob', sharing ? '연결 종료 · 저장' : '여기까지 저장')
  $('bar').value = 0
  poll()
}
async function poll() {
  if (!job) return
  const task = job
  try {
    const version = task.control
    const event = await request('/api/current/' + task.id + '?after=' + task.n)
    if (job !== task) return
    const r = event.record
    const phase = version !== task.control && ['running','paused','loading'].includes(event.phase)
      ? task.phase : event.phase
    task.phase = phase
    if (r.frames?.length || task.started) {
      if (!task.started) {
        // The local store returns up to 1,000 frames at a time. On a page
        // reload, edits may refer to frames that are not on the first page.
        if (task.n + r.frames.length < event.total) {
          task.backlog.push(...r.frames)
          task.n += r.frames.length
          text('work', '기존 분석 불러오는 중')
          text('stage', task.n.toLocaleString() + '장 / ' + event.total.toLocaleString() + '장')
          nextPoll = setTimeout(poll, 20)
          return
        }
        if (task.backlog.length) {
          r.frames = task.backlog.concat(r.frames)
          task.backlog = []
        }
        setRecord(r, task.id, uploadURL, task.name)
        movieFile = task.file
        if (movieFile) {
          watch.audio.refresh()
          watch.audio.begin(task.audio)
        }
        task.file = null
        task.started = true
        uploadURL = ''
        follow = true
      } else {
        const { frames, ...rest } = r
        record.frames.push(...frames)
        Object.assign(record, rest)
        clock.max = record.settings.end
      }
      task.n = record.frames.length
      const { start, end } = record.settings
      const pos = Math.min(end, record.frames.at(-1).t + 1 / record.fps)
      if (record.info.source === 'screen') {
        $('bar').removeAttribute('value')
        const noImage =
          task.n >= record.fps * 2 && record.frames.slice(-record.fps * 2).every((x) => x.state === 'black')
        text(
          'work',
          phase === 'paused'
            ? '분석 일시 정지'
            : phase === 'stopping'
              ? '중계 기록 저장 중'
              : '중계 분석 중 · ' + time(pos)
        )
        text(
          'stage',
          noImage
            ? '검은 화면만 관측됩니다. 정상적으로 표시되는 영상을 선택하세요.'
            : task.n.toLocaleString() +
                '장 · 공백 ' +
                record.stream.gaps.toLocaleString() +
                '장' +
                (record.stream.limited ? ' · 보조 분석 조절 ' + record.stream.limited.toLocaleString() + '장' : '') +
                ' · 기록 ' +
                record.events.length +
                '건'
        )
      } else {
        const pct = Math.min(100, (100 * (pos - start)) / (end - start))
        const estimate = processingRate(
          task.timings,
          task.n < event.total ? 'loading' : phase,
          performance.now() / 1000,
          pos,
          end
        )
        $('bar').value = pct
        text(
          'work',
          (phase === 'paused' ? '분석 일시 정지' : phase === 'stopping' ? '기록 정리 중' : '영상 분석 중') +
            ' · ' +
            Math.floor(pct) +
            '%'
        )
        text(
          'stage',
          time(pos) +
            ' / ' +
            time(end) +
            ' · ' +
            task.n.toLocaleString() +
            '장 · ' +
            record.events.length +
            '건' +
            (estimate ? ` · ${estimate.rate.toFixed(2)}배속 분석 · 약 ${time(estimate.remaining)} 남음` : '')
        )
      }
      if (follow) {
        const head=record.frames.at(-1).t
        const film=sharing?.film
        if(film?.time!=null)timeNow=film.time
        else if(!film?.frames.length || head-timeNow>1.1)timeNow=head
        if (movie && video.readyState >= 1) video.currentTime = timeNow
      }
      refresh(true)
      if(task.watchAtStart && sharing) {
        task.watchAtStart=false
        const openWatch=()=>{
          if(job===task && sharing?.alive && follow && !watch.active)watch.enter(false)
        }
        if(dialog.open)dialog.addEventListener('close',openWatch,{once:true})
        else openWatch()
      }
    }
    show('followJob', task.started && !follow)
    text('pauseJob', phase === 'paused' ? '다시 시작' : '일시 정지')
    $('pauseJob').disabled = phase === 'loading' || phase === 'stopping'
    $('stopJob').disabled = $('pauseJob').disabled
    if (task.n < event.total) {
      nextPoll = setTimeout(poll, 20)
      return
    }
    if (['done', 'stopped', 'failed'].includes(phase)) {
      if (task.started && phase !== 'done') watch.audio.cancelFile()
      endShare()
      busy(false)
      job = null
      watch.audio.refresh()
      if (!showTime) showCollected([])
      if (uploadURL) {
        URL.revokeObjectURL(uploadURL)
        uploadURL = ''
      }
      if (task.started) {
        text('sourceTag', phase === 'done' ? '분석 완료' : '부분 기록')
        if (follow && !coach.active && !watch.active) {
          seek(record.settings.start)
          // A recording is ready once it has been read to the end. Do not
          // start it behind the home page or an open dialog.
          if (task.watchAtStart && phase === 'done' && !dialog.open && !window.frameElement?.closest('[hidden]')) {
            watch.enter(false)
            if (!playing) toggle()
          }
        }
        else if (watch.active) {
          // Preserve the events the viewer saw. Ending capture does not
          // imply the match has finished or that they want to rewind.
          if (follow) {
            follow = false
            timeNow = endTime()
            if (movie && video.readyState >= 1) video.currentTime = timeNow
          }
          refresh(true)
        } else refresh()
      }
      if (phase === 'failed') notice(event.error || '분석 중 오류가 발생했습니다.')
      else toast(task.started ? '분석 기록을 저장했습니다.' : '분석을 중지했습니다.')
      return
    }
    const direct = phase === 'running' && watch.active && directScreen() && !sharing.paused && !document.hidden
    const now = performance.now()
    // Count up to 40 ms of timer, request and paint cost toward the
    // normal 320 ms interval. Never chase missed polls after a long wait.
    const cost = Math.min(40, Math.max(0, now - (task.due ?? now)))
    let delay = sharing ? 320 : 1050
    // At 4 Hz a third frame would span 750 ms, beyond the 680 ms
    // continuity limit. Allow one extra recheck until new frames arrive.
    if (r.frames?.length) {
      task.rechecks = direct && record.fps === 4 ? 2 : 1
      if (direct) delay -= cost
    } else if (direct && task.rechecks > 0) {
      task.rechecks--
      delay = 140
    } else task.rechecks = 0
    task.due = direct ? now + delay : null
    nextPoll = setTimeout(poll, delay)
  } catch (e) {
    const wasSharing = !!sharing
    if (sharing) endShare()
    else if (task.started) watch.audio.cancelFile()
    busy(false)
    job = null
    if (wasSharing && task.started) paint(true)
    notice('작업 상태를 읽지 못했습니다. 기록 열기에서 저장 여부를 확인하세요. ' + e.message)
  }
}
async function signal(name) {
  if (!job) return
  const task = job
  const headers = { 'X-Soccer-Local': '1' }
  if (sharing && name === 'stop') {
    headers['X-Last-Sample'] = String(sharing.cursor())
    endShare()
    if (task.started) paint(true)
  }
  try {
    const res = await request('/api/current/' + job.id + '/' + name, {
      method: 'POST',
      headers
    })
    if (job === task) {
      task.control++
      if (sharing) sharing.paused = res.phase === 'paused'
      job.phase = res.phase
      watch.audio.pause(res.phase === 'paused')
      text('pauseJob', res.phase === 'paused' ? '다시 시작' : '일시 정지')
      if (coach.active || watch.active || task.started) paint(true)
    }
  } catch (e) {
    notice(e.message)
  }
}
on('followJob', () => {
  if (!job?.started || !record.frames.length) return
  forgetClip()
  seek(record.frames.at(-1).t)
  follow = true
  show('followJob', false)
  paint(true)
})
on('pauseJob', () => signal(job?.phase === 'paused' ? 'resume' : 'pause'))
on('stopJob', () => signal('stop'))

function requestedScene() {
  const initial =
    offline && exerciseName()
      ? '#' + exerciseName()
      : offline && window.strategyExample
        ? (window.reviewId ? '#demo?coach=1' : '#demo?t=19.8&coach=1&team=A') +
          (window.lensExample ? '&lens=1' : window.compareExample ? '&compare=1' : '')
        : ''
  const [view, query] = (location.hash || initial).split('?')
  const params = new URLSearchParams(query)
  const at = seconds(params.get('t') || '')
  return {
    view,
    at,
    watching: params.get('watch') === '1',
    asOf: params.get('asof') === '1',
    planning: params.get('coach') === '1',
    compare: params.get('compare') === '1',
    lens: isExercise(view.slice(1)) || params.get('lens') === '1',
    team: params.get('team') || (isExercise(view.slice(1)) ? 'H' : null)
  }
}
function seekScene(t, asOf) {
  if (!record) return
  if (Number.isFinite(t) && (t < record.settings.start || t > endTime())) {
    toast('요청한 시각이 분석 구간을 벗어났습니다.')
    t = NaN
  }
  const flip = showTime !== asOf
  $('asOf').checked = showTime = asOf
  if (flip && (!asOf || !Number.isFinite(t))) refresh()
  if (!Number.isFinite(t)) return
  forgetClip()
  seek(t)
}
window.addEventListener('hashchange', async () => {
  if (job || preparing || opening) return
  if (coach.editing) return toast('작성 중인 전술 계획이나 리뷰를 저장하거나 취소해 주세요.')
  try {
    const { view, at, asOf, planning, team, compare, lens, watching } = requestedScene()
    if (view === '#new') {
      if (!dialog.open) newMatch()
      return
    }
    if (dialog.open) close()
    if (view === '#kick' && (!offline || window.kickSample)) await freeKick()
    else if (isExercise(view.slice(1))) await exercise(view.slice(1))
    else if (view === '#review' && !offline) {
      const { review } = await request('/api/catalog')
      if (review && key === 'review-' + review.id) seek(reviewStart(record))
      else if (review) await reviewRecord(review)
      else return notice('연결된 경기 기록이 없습니다. 기록 열기에서 JSON을 선택하세요.')
    } else if (!view || view === '#demo') await example()
    else return
    if (!job) {
      seekScene(at, asOf)
      if (planning || compare || lens) coach.open(team, compare, lens)
      if (watching) watch.enter(false)
      else if (watch.active) watch.leave()
    }
  } catch (err) {
    notice(err.message)
  }
})
async function init() {
  try {
    const { view, at, asOf, planning, team, compare, lens, watching } = requestedScene()
    // A link to a saved match should not flash the example's score while loading.
    const connected = view === '#review' && !offline ? await request('/api/catalog') : null
    if ((!offline || window.kickSample) && view === '#kick') await freeKick()
    else if (isExercise(view.slice(1))) await exercise(view.slice(1))
    else if (connected?.review && !connected.active) await reviewRecord(connected.review)
    else await example()
    if (offline) await coach.enableProgression()
    if (!offline) {
      const status = connected ?? (await request('/api/catalog'))
      if (status.progression) await coach.enableProgression()
      show('reviewMatch', !!status.review)
      poseModels = ['rtmo', 'movenet'].filter((m) => status.poseModels?.includes(m))
      if (status.active) monitor(status.active, '진행 중인 경기')
      else if (view === '#review' && !status.review)
        return notice('연결된 경기 기록이 없습니다. 기록 열기에서 JSON을 선택하세요.')
      else if (
        view !== '#review' &&
        (!['field', 'football', 'players'].every((m) => status.models.includes(m)) ||
          !status.models.some((m) => ['ball', 'ball11'].includes(m)))
      ) {
        notice('분석 모델이 준비되지 않았습니다. soccer-vision에서 uv run tools/weights.py 를 실행하세요.')
      }
    }
    if (!job) {
      seekScene(at, asOf)
      if (planning || compare || lens) coach.open(team, compare, lens)
      if (watching) watch.enter(false)
      else if (watch.active) watch.leave()
      if (view === '#new') newMatch()
    }
  } catch (e) {
    notice('기록을 열 수 없습니다. ' + e.message)
  }
}
lockSources(true)
const ready = init().finally(() => lockSources(Boolean(job || preparing)))
// The shared studio runs on this origin. Keep selections in this document so
// changing sports never transfers a raw video between servers.
if (embedded) {
  window.pitchlog = Object.freeze({
    ready,
    watch: (on, native = false) => on ? watch.enter(native) : watch.leave(),
    play(key) {
      watch.leadIn(key)
      if (!playing) return toggle()
    },
    pause: stop,
    active: () => Boolean(job || preparing || opening || pendingShare?.alive),
    sharing: () => Boolean(sharing?.alive || pendingShare?.alive),
    stopSharing() {
      if (pendingShare?.alive) {
        pendingShare.release()
        pendingShare = null
        if (dialog.open) close()
      } else if (sharing?.alive) return signal('stop')
    },
    snapshot: () => {
      if (!record || job || preparing || opening) throw Error('분석이 끝난 뒤 보관할 수 있습니다.')
      return new File([JSON.stringify({ ...record, edits, ...watch.audio.snapshot() })], '축구-경기기록.json', { type: 'application/json' })
    },
    async open(target) {
      await ready
      return changeSource(async () => {
        if (target.view === 'voice') {
          const response = await fetch('/speech/kick-ko.mp4')
          if (!response.ok) throw Error('음성 예시를 준비하려면 Mighty Sports의 start.py가 있는 폴더에서 python3 tools/voice_example.py 를 실행하세요.')
          const example = new File([await response.blob()], '프리킥 · 한국어 합성 해설.mp4', {type: 'video/mp4'})
          return newMatch(example, true)
        }
        if (target.view === 'new') return newMatch(target.file, false, target.watchWhenReady === true)
        if (target.view === 'screen') return shareScreen(target.watchWhenReady)
        await openRecord(target)
        setCamera(target.camera)
      })
    }
  })
}
