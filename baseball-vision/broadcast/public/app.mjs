import { motionCredits } from '../../../web/sport-credits.mjs'
import {
  broadcastArea,
  sourceRect,
  calibrate,
  calibrateEnding,
  captureName,
  exclusion,
  makeTemplates,
  readBoard,
  InputProbe
} from './vision.mjs'
import { RecordBook, states, timeLabel } from './record.mjs'
import { hardStops, InputTimes, upper } from './time-index.mjs'
import { createEditor } from './editor.mjs'
import { BoardFinder, boardScanText, restoreBoard } from './auto-board.mjs'
import { display, drawStrip, saveJSON, showChecks, table } from './report.mjs'
import { answerSheet, demo, practice } from './demo.mjs'
import { createAnalysis } from './analysis-ui.mjs'
import { createDugout } from './dugout-ui.mjs'
import { exampleRecord } from './dugout.mjs'
import { collectionScopes } from './collection.mjs'
import { blockedAt } from './analysis.mjs'
import { createTrackEditor } from './track-editor.mjs'
import { createLive } from './live.mjs'
import { motionEnabled } from './park.mjs'
import { watchPark, watchParkAt } from './park-renderer.mjs'
import { pictureClock } from '../../../web/watch-motion.mjs'
import { createWatch } from '../../../web/watch.mjs'
import { setupWords } from '../../../web/watch-lines.mjs'
import { diamondWatch } from './diamond-watch.mjs'
import { watchExamples } from './watch-examples.mjs'
import { parkReading } from './park-names.mjs'
import { isDemo, contextualPitch } from './observations.mjs'
import { parseLineup, formatLineup, normalizeLineup, referenceRoster } from './lineup.mjs'
import { wordBank, prepareWords, nameField, nameReferences, rosterWords, sameName } from './graphics.mjs'
import { ks5 } from './ks5.mjs'
import { createKboFinder } from './kbo-finder.mjs'
import { layoutType, placeBoxes, saveLayout } from './screen-layout.mjs'
import { compatible, nameReview } from './name-review.mjs'

document.querySelector('main')?.insertAdjacentHTML('beforeend', motionCredits)
const get = (id) => document.getElementById(id)
const video = get('video')
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })
const context = (w, h) => canvas(w, h).getContext('2d', { willReadFrequently: true })
const templates = makeTemplates(canvas)
let lineup = [],
  rosterDraft = null,
  nameSamples = [],
  cachedWords = null
function wordKey(boxes) {
  return JSON.stringify(
    ['batter', 'pitcher', 'call', 'final', 'awayPlayer', 'homePlayer'].map((k) => boxes[k])
  )
}
function wordsFor(boxes) {
  const key = wordKey(boxes)
  if (key === cachedWords?.key) return cachedWords.words
  return wordBank(canvas, boxes, lineup)
}
function showRoster(rows, draft = null) {
  rosterDraft = draft
  get('awayLineup').value = formatLineup(rows, 'away')
  get('homeLineup').value = formatLineup(rows, 'home')
}
function setLineup(rows, refs = [], words = null) {
  lineup = rows
  nameSamples = refs
  cachedWords = words && board ? { key: wordKey(board.boxes), words } : null
  showRoster(rows)
  if (board) {
    board.words = wordsFor(board.boxes)
    cachedWords = { key: wordKey(board.boxes), words: board.words }
  }
  renderNameTools()
  get('lineupSize').textContent = rows.length ? rows.length + '명 적용' : '선택 사항'
  get('lineupHint').textContent = rows.length
    ? '명단을 적용했습니다. 이름은 지정한 영역에서 명단과 비교합니다. 새 명단으로 영상을 다시 읽으려면 검증을 다시 시작하세요.'
    : '점수판 자동 탐색 전에 명단을 적용하세요. 수동 설정에서는 타자명·투수명 영역을 지정해 주세요.'
}
function renderNameTools(message = '', suggestion) {
  const select = get('namePlayer')
  const previous = select.value
  select.replaceChildren()
  const active = gallery.selected
  if (active) {
    const option = document.createElement('option')
    option.value = ''
    option.textContent = '선수 선택'
    select.append(option)
  }
  for (const [i, player] of lineup.entries()) {
    if (active && !compatible(active, player)) continue
    if (!board || !nameField(board.boxes, player.side, player.slot === 'P' ? 'pitcher' : 'batter')) continue
    const option = document.createElement('option')
    option.value = String(i)
    option.textContent = [
      player.side === 'away' ? '원정' : '홈',
      player.slot === 'P' ? '투수' : player.slot + '번',
      player.name,
      player.no ? '#' + player.no : '',
      nameSamples.some((r) => sameName(r, player)) ? '✓' : ''
    ]
      .filter(Boolean)
      .join(' ')
    select.append(option)
  }
  const wanted = active ? (suggestion ? String(lineup.indexOf(suggestion)) : '') : previous
  if ([...select.options].some((el) => el.value === wanted)) select.value = wanted
  get('nameTools').hidden = select.options.length <= Number(!!active)
  get('nameHint').textContent =
    message || nameSamples.length + '명 연결 · 같은 영상을 다시 읽을 때는 파일용 설정을 불러오세요.'
  gallery.render(message)
}
const frame = context(1, 1)
const probe = new InputProbe(canvas)
const finder = new BoardFinder(canvas, templates)
let boardScan
const actionProbe = new InputProbe(canvas)
const scoreboardTimes = new InputTimes()
const areaPreview = context(240, 135)
let area = null,
  layoutPreview = null
let registeringAd = false
const tip = (text) => {
  get('tip').textContent = text
}
let source = '',
  url = '',
  inputFile = null,
  stream = null,
  board = null,
  exclude = null
let book = new RecordBook(),
  reading,
  timer,
  liveStart = 0
let running = false,
  paused = false,
  complete = false,
  manual = false,
  editing = false
let busy = false,
  tab = 'events',
  lastRender = -1,
  previewTimer

const gallery = nameReview({
  board: () => board,
  roster: () => lineup,
  refresh: renderNameTools,
  async jump(at) {
    if (!inspect().canSeek || stream) return
    busy = true
    video.pause()
    vision.stopClip()
    render()
    try {
      await seek(at)
      return capture()
    } finally {
      busy = false
      render()
    }
  }
})

function warn(message = '') {
  get('error').hidden = !message
  get('error').textContent = message
}

// Only the viewer's own broadcast or recording goes on to the full window. The
// bundled examples have their own way in.
const ownMatch = () => Boolean(stream || inputFile || !get('screenIntro').hidden)
const toWatch = () => get('watchAtStart').checked && !running && ownMatch()

function render(full = true) {
  const live = source === 'screen'
  const hasImage = Boolean(video.videoWidth && source && !busy)
  const words = setupWords(toWatch(), '')
  get('startRow').hidden = !get('screenIntro').hidden
  get('setupTitle').textContent = words.title
  get('screenArea').hidden = get('layoutHint').hidden = !live
  get('watchSetup').hidden = !ownMatch() || running
  get('autoBoardControl').hidden = !(live || source === 'file') || (!!board && !canRescan())
  get('autoBoard').disabled = busy || running || editing
  const auto = get('autoBoard').checked && !get('autoBoardControl').hidden
  get('boardSearch').hidden = !auto
  if (auto)
    get('boardSearch').textContent =
      boardScan?.layout || (complete && boardScan)
        ? boardScanText(boardScan)
        : running
          ? '점수판 탐색 중 · 지원하는 배치를 찾으면 점수를 함께 기록합니다.'
          : '국내 좌측 상단 4종과 VTV 하단 등을 찾습니다. 다른 배치는 점수판 설정을 이용하세요.'
  get('areaMode').disabled = get('areaSet').disabled = !hasImage || editing || (running && !paused)
  display(book, {
    vision: vision.data,
    running,
    paused,
    complete,
    reading,
    live,
    ready: hasImage && (Boolean(board) || vision.supported || (live && toWatch())),
    hasBoard: !!board,
    startLabel: words.start,
    hasLamps: board?.boxes.balls || board?.boxes.countDigits
  })
  get('layoutActions').hidden ||= !source
  get('saveProfile').disabled = !(board || (!live && exclude)) || busy || editing
  get('loadProfile').disabled = !hasImage || editing || running
  for (const id of [
    'useLineup',
    'loadStarters',
    'loadImported',
    'awayLineup',
    'homeLineup',
    'namePlayer',
    'linkName',
    'unlinkName'
  ])
    get(id).disabled = busy || running || editing || !source
  get('loadStarters').disabled ||= isDemo(source)
  get('loadImported').disabled ||= isDemo(source)
  get('saveLineup').disabled = !source || !lineup.length || busy || running || editing || !!rosterDraft
  get('galleryTools').disabled = busy || running || editing || !source || !!stream
  if (get('boardPanel').dataset.enabled !== String(!!board)) {
    get('boardPanel').dataset.enabled = String(!!board)
    get('boardPanel').open = !!board
    get('boardMode').textContent = board ? '판독 설정됨' : '선택 사항'
  }
  get('start').disabled ||= editing || busy
  get('finish').disabled = busy
  for (const b of get('sources').querySelectorAll('button:not(#analysisToggle,#moreSources)'))
    b.disabled = busy || running || editing
  get('coachToggle').disabled = get('analysisCoach').disabled = !!busy || !!editing
  get('report').disabled = get('analysisReport').disabled = !!busy || !!editing
  get('setup').disabled = get('markAd').disabled = !hasImage
  get('markEnding').hidden = !board
  get('markEnding').disabled = !hasImage || running || editing
  get('noEnding').hidden = !board?.ending
  get('noEnding').disabled = running || busy || editing
  get('markAd').textContent = exclude ? '광고 표식 변경' : running ? '지금 광고 등록' : '광고 표식 설정'
  get('noAd').hidden = !exclude || (running && !paused)
  get('detach').hidden = !live || running
  get('screenStart').disabled = busy
  get('share').hidden = !get('screenIntro').hidden || !!stream
  get('finish').textContent = live ? '연결 종료' : '검증 종료'
  get('rateLabel').hidden = live || !hasImage
  get('fileRate').disabled = running && !paused
  get('skip').setAttribute('aria-pressed', String(manual))
  get('skip').textContent = manual ? '제외 해제' : '수동 제외'
  if (full || book.lastMs - lastRender >= 1000) {
    const jump =
      !live && hasImage && !running && !editing
        ? (at) => {
            video.pause()
            video.currentTime = at / 1000
          }
        : null
    table(book, tab, jump)
    drawStrip(book)
    showChecks(book)
    lastRender = book.lastMs
  }
  analysis.refresh()
  syncReplay()
  placeSettings()
  if (running || stream || !get('screenIntro').hidden) watch.showTools(true)
  syncWatch(full)
}

function capture() {
  if (video.readyState < 2 || !video.videoWidth)
    throw new Error('재생할 수 있는 영상 프레임을 기다려 주세요.')
  const scale = Math.min(1, 1920 / video.videoWidth, 1080 / video.videoHeight)
  const w = Math.round(video.videoWidth * scale),
    h = Math.round(video.videoHeight * scale)
  if (w !== frame.canvas.width || h !== frame.canvas.height) {
    frame.canvas.width = w
    frame.canvas.height = h
  }
  frame.drawImage(video, 0, 0, w, h)
  return frame
}

let cancelFirstPicture
function positioning(event, change, shared) {
  return new Promise((resolve, reject) => {
    // A shared tab may send no picture until something in it moves.
    const timeout = setTimeout(
      () =>
        done(
          new Error(
            shared
              ? '선택한 탭에서 화면이 오지 않았습니다. 경기를 재생한 뒤 다시 선택하세요.'
              : '영상 응답이 없습니다. 파일 형식과 재생 상태를 확인하세요.'
          )
        ),
      shared ? 60000 : 15000
    )
    const stopped = () => done(new Error('중계 창 연결이 종료되었습니다.'))
    const loaded = () => done()
    const failed = () =>
      done(new Error('이 브라우저에서 열 수 없는 영상입니다. 재생 가능한 파일을 선택하세요.'))
    function done(error) {
      clearTimeout(timeout)
      video.removeEventListener(event, loaded)
      video.removeEventListener('error', failed)
      shared?.removeEventListener('ended', stopped)
      if (shared) cancelFirstPicture = null
      error ? reject(error) : resolve()
    }
    video.addEventListener(event, loaded)
    video.addEventListener('error', failed)
    shared?.addEventListener('ended', stopped)
    if (shared) cancelFirstPicture = stopped
    try {
      change()
    } catch (error) {
      done(error)
    }
  })
}

async function seek(ms) {
  if (!Number.isFinite(ms) || ms < 0 || ms >= video.duration * 1000)
    throw new Error('기준 시각이 영상 범위를 벗어났습니다.')
  if (Math.abs(video.currentTime * 1000 - ms) > 1) {
    await positioning('seeked', () => {
      video.currentTime = ms / 1000
    })
  }
}

function newBook() {
  finder.reset()
  boardScan = undefined
  gallery.clear()
  renderNameTools()
  scoreboardTimes.reset()
  probe.reset()
  actionProbe.reset()
  book = new RecordBook()
  reading = null
  complete = paused = manual = false
  get('gameEnd').hidden = true
  tab = 'events'
  get('official').checked = false
  lastRender = -1
}

function disconnect() {
  finder.reset()
  clearInterval(previewTimer)
  if (stream) {
    cancelFirstPicture?.()
    get('picture').hidden = true
    watch.leave()
    watch.audio.endLive()
    for (const track of stream.getTracks()) track.stop()
    video.srcObject = stream = null
    voice.stream(null)
    watch.audio.refresh()
    video.classList.remove('sharing')
  }
  frame.canvas.width = frame.canvas.height = 1
  probe.reset()
  area = null
  fitPicture()
  get('areaMode').value = 'auto'
}

// User-linked names and the final score card depend on the current
// calibration. Keep those settings until the board is explicitly edited.
function canRescan() {
  return board?.detected && !nameSamples.length && !board.ending
}

function forgetDetection() {
  finder.reset()
  board = null
  cachedWords = null
  gallery.clear()
  renderNameTools()
}

// Crop the displayed media element independently of the analysis canvas.
function fitPicture() {
  const picture = get('picture')
  picture.classList.toggle('cropped', !!area)
  if (!area || !video.videoHeight) return
  const [x, y, width, height] = area
  picture.style.setProperty('--aspect', video.videoWidth * width / (video.videoHeight * height))
  picture.style.setProperty('--left', -100 * x / width + '%')
  picture.style.setProperty('--top', -100 * y / height + '%')
  picture.style.setProperty('--width', 100 / width + '%')
  picture.style.setProperty('--height', 100 / height + '%')
}
video.addEventListener('resize', fitPicture)

function estimateArea() {
  if (!stream || video.readyState < 2 || !video.videoWidth) return
  const mode = get('areaMode').value
  if (mode === 'full') area = null
  if (mode === 'auto') {
    areaPreview.drawImage(video, 0, 0, 240, 135)
    area = broadcastArea(areaPreview.getImageData(0, 0, 240, 135), video.videoWidth / video.videoHeight)
  }
  fitPicture()
  const [, , w, h] = sourceRect(video, area)
  get('areaReadout').textContent = (area ? '경기 영역' : '전체 화면') + ' · ' + w + ' × ' + h + ' px'
  get('areaHelp').textContent =
    (w < 800 ? '공이 작게 보일 수 있습니다. 원본 플레이어를 크게 띄워 주세요. ' : '') +
    '여백이나 채팅이 포함되면 ‘영상 영역 지정’으로 경기 영상만 선택하세요. 분석 중에는 먼저 일시정지하세요.'
  if (!running || paused) vision.preview(area)
}

function previewSignal() {
  if (!stream || busy || editing || running || video.readyState < 2) return
  const state = probe.inspect(capture(), performance.now())
  estimateArea()
  const messages = {
    black: '중앙 영상이 검습니다. 현재 영상은 판독할 수 없습니다.',
    frozen: '화면이 멈춰 있습니다. 재생 여부를 확인하세요.',
    visible: '영상 신호 확인 중',
    moving: '영상 움직임 감지'
  }
  get('source').textContent = '중계 창 · ' + messages[state]
}

function releaseSource() {
  gallery.clear()
  disconnect()
  inputFile = null
  watch.audio.bind()
  video.pause()
  video.removeAttribute('src')
  video.load()
  if (url) URL.revokeObjectURL(url)
  url = source = ''
  board = exclude = null
}

function boardTip() {
  if (toWatch() && stream && !board && !vision.supported)
    return tip('관전 시작을 누르면 분석 없이 원본 영상만 봅니다.')
  if (toWatch() && (stream || board || vision.supported))
    return tip(
      source === 'screen'
        ? '관전 시작을 누르면 전체창에서 경기를 보며 이 기기에 경기 기록을 만듭니다.'
        : '관전 시작을 누르면 전체창에서 처음부터 봅니다.'
    )
  const msg = board
    ? '동작과 점수판을 함께 분석합니다. '
    : vision.supported
      ? '동작 분석 시작을 누르면 선수와 공을 자동으로 찾습니다. 점수판 설정은 선택 사항입니다. '
      : '분석 설정을 열고 점수판이 보이는 장면에서 점수판 설정을 눌러 주세요. '
  tip(
    msg +
      (source === 'screen'
        ? '중계는 분석 시작부터 기록합니다. 이 창도 화면에 보이게 두세요.'
        : '검증을 시작하면 파일의 처음부터 분석합니다.')
  )
}

function inspect() {
  const available = Boolean(
    source && !busy && !editing && !video.seeking && video.videoWidth && video.readyState >= 2
  )
  const file = source === 'file' || isDemo(source)
  const canSeek = available && file && !running && Number.isFinite(video.duration)
  const ms = file ? Math.round(video.currentTime * 1000) : book.lastMs
  const playAllowed = book.status === 'active' || book.status === 'visual'
  const canTrack =
    canSeek || (available && file && paused && !manual && playAllowed && Number.isFinite(video.duration))
  return {
    source,
    recording:
      source === 'file' && Number.isFinite(video.duration) && video.duration > 0
        ? {
            durationMs: Math.round(video.duration * 1000),
            width: video.videoWidth,
            height: video.videoHeight
          }
        : null,
    book,
    lineup,
    boardScan,
    running,
    busy,
    editing,
    ms,
    ready: available && (!!board || vision.supported),
    canSeek,
    canTrack,
    vision: vision.data,
    revision: vision.revision,
    canMark:
      available &&
      ms >= 0 &&
      !manual &&
      ((!running && file) || (running && (file || !paused) && playAllowed)),
    teams: { away: get('awayName').textContent, home: get('homeName').textContent },
    official: get('official').checked
  }
}

function frameBlocker() {
  const checker = new InputProbe(canvas)
  const { spans, lastMs } = book
  return (ctx, ms) => {
    const stored = ms <= lastMs && blockedAt(spans, ms)
    if (stored) return stored
    const blocked = checker.block(ctx, exclude, ms)
    if (blocked) return states[blocked]
    if (!board) return null
    const { kind } = readBoard(ctx, board, templates)
    return kind === 'score' ? null : states[kind]
  }
}

const tracker = createTrackEditor({
  frameAt: async (ms) => {
    await seek(ms)
    return capture()
  },
  onClose(path) {
    editing = false
    render()
    if (path) {
      analysis.keepTrack(path)
      tip(path.points.length + '개의 위치를 기록했습니다. 경기 분석 도구에서 다시 볼 수 있습니다.')
    }
  }
})

function track() {
  const s = inspect()
  if (!s.canTrack) return
  video.pause()
  vision.stopClip()
  vision.hide()
  analysis.cancelPlay()
  editing = true
  warn()
  const duration = video.duration * 1000
  tracker.open({
    at: Math.max(0, Math.min(s.ms, Math.ceil(duration) - 1)),
    duration,
    example: source === 'example',
    check: frameBlocker()
  })
  render()
}

let desk, watchFrame, replayMiniTime
let parkSequence = 0
// The analyzer takes exclusive control of the video during verification.
let replayEnabled = false
const vision = createLive({
  video,
  replayEnabled: () => replayEnabled,
  detectionRequested: () => watch.active ? !!watch.detectionRequested : get('overlayOn').checked,
  replayFrame() {
    if (watch.active && canReplay() && !document.hidden && replayMiniTime !== video.currentTime) {
      // The next delivery can appear between scoreboard updates.
      if (watch.reviewingMini) syncWatch()
      else watch.refreshMini()
    }
  },
  liveFrame: scene => desk?.present(scene),
  watching: () => running && watch.active && !document.hidden && !get('watchMini').hidden,
  miniFrame(scene) {
    watchFrame = scene
    if (running && watch.active && !document.hidden) watch.refreshMini()
  },
  pictures: pictureClock(video),
  canvas,
  lineup: () => lineup,
  assess: (e) => contextualPitch(e, book.spans, book.graphics.items),
  parkAt(ms) {
    const current = book.at(ms)
    if (!current) return
    const { away, home, counts, inning } = current
    return parkReading(lineup, { score: [away, home], counts, inning, ...book.graphics.at(ms) })
  },
  intervals: () => book.report().spans,
  observation: () => {
    analysis.refresh()
    syncWatch(true)
  },
  select: (id) => analysis.openActions(id),
  onError(message) {
    if (running && (stream || !board)) finish()
    if (typeof Worker !== 'undefined') warn(message)
    render()
  }
})
const stage = get('stage')
const watch = createWatch({
  player: stage.parentElement,
  stage,
  sport: 'baseball',
  capture: () =>
    stream && {
      token: stream,
      paused,
      pause: running && !busy && !editing ? toggle : undefined,
      stop: detach
    },
  // A transition with detection off can still change the desk preference.
  changed: vision.refreshDetection,
  onDetectionChange: vision.refreshDetection,
  image: (c, p) => {
    if ((stream || running) && get('recognition').hidden) return null
    const aspect = video.videoWidth / video.videoHeight * (area ? area[2] / area[3] : 1)
    return { node: get('picture'), aspect, point: p ? p.spot : c.point }
  },
  motion: (c, options) => watchRead?.motion(c, options ?? { smooth: motionEnabled() }),
  miniature(canvas, mode, view) {
    const { t, playing, smooth, cue, pointed, replay: reviewing } = view
    // The file loop and the much slower scoreboard can report the same
    // picture. Camera changes also need the exact playhead between reports.
    const replay = canReplay()
    // An explicit review owns its timestamp, even while the video continues.
    const time = replay && !reviewing ? video.currentTime : t
    // A seek can move the video clock before the next commentary sample.
    const drawTactics = replay && !reviewing && time < cue.t ? undefined : view.drawTactics
    const blocked = document.hidden || manual || (paused && stream) ||
      (reviewing && (running || time > video.currentTime)) ||
      (replay ? video.seeking || video.ended : cue.wait === '반복 화면 의심')
    replayMiniTime = replay && !blocked ? time : null
    if (running) {
      const frame = blocked ? null : watchRead?.frame(time, smooth, watchFrame ?? null)
      return watchPark(canvas, mode, frame, pointed, { drawTactics, playing, smooth }) || false
    }
    return watchParkAt(canvas, mode, blocked ? null : watchRead, { ...view, t: time, drawTactics }, parkSequence) || false
  },
  beforeEnter: () => Boolean(source && !busy && !editing && !video.hidden),
  seek(t) {
    if (running || stream || editing || busy || !Number.isFinite(video.duration)) return
    vision.stopClip()
    video.pause()
    video.currentTime = Math.min(t,video.duration)
    syncWatch(true)
  }
})
const watchPanel = get('watchDesk')
const voice = watch.audio.setup(get('voiceSetup'), {compact:true, board:get('autoBoard')})
get('voiceSetup').hidden = location.protocol === 'file:'
function bindAudio(archive) {
  watch.audio.bind({
    track: archive?.broadcastSpeech,
    source() {
      if (stream && running) return { stream, origin: liveStart / 1000 }
      if (inputFile && Number.isFinite(video.duration)) return { file: inputFile, start: 0, end: video.duration }
      return null
    },
    names: (archive?.analysis?.lineup || lineup).map(p => p.name).join(', '),
    paused: () => paused || manual,
    analyzing: () => running,
    limit: () => archive ? archive.sourceMs / 1000 :
      running || complete ? Math.max(0, book.lastMs / 1000) : video.duration,
    exclude(t, end) {
      const spans = archive?.spans || book.spans
      for (let i = Math.max(0, upper(spans, 'start', t * 1000) - 1); i < spans.length && spans[i].start < end * 1000; i++) {
        if ((spans[i].end == null || spans[i].end > t * 1000) && hardStops.has(spans[i].kind)) return true
      }
      return false
    }
  })
}
video.controls = false

// Use the same controls beside the preview during setup and under
// the video once the analyzer owns playback. Keep the media node in place.
function placeSettings() {
  const waiting = !get('screenIntro').hidden
  const configure = (source === 'file' || !!stream || waiting) && !editing && !running && !complete && !watchArchive
  get('hideSettings').hidden = source !== 'file'
  const tools = get('videoTools')
  const park = get('livePark')
  get('reviewColumns').classList.toggle('sv-to-watch', configure && toWatch())
  if (configure === (tools.parentElement === park.parentElement)) return
  get('previewLabel').hidden = get('setupHeading').hidden = !configure
  foldSettings()
  // The caption language is one of the choices before a match in every sport.
  get(configure ? 'startRow' : 'openFile').before(get('voiceSetup'))
  if (configure) park.before(tools)
  else get('videoPlayback').after(tools)
}
// Keep the scorer controls available without opening them during viewing.
function foldSettings() {
  get('setupMore').open = !ownMatch() || !get('watchAtStart').checked
}
get('watchAtStart').onchange = () => {
  if (source && !busy && !running && !complete) boardTip()
  render()
}
get('hideSettings').onclick = () => {
  watch.showTools(false)
  get('watchBelowField').click()
  get('videoOptions').focus({ preventScroll: true })
}

function canReplay() {
  return replayEnabled && source && !stream && !running && !editing && !busy && !video.hidden &&
    Number.isFinite(video.duration) && video.duration > 0
}
function replayStamp(t) {
  const ms = Math.round(t * 10) * 100
  return timeLabel(ms).replace(/^00:/, '') + '.' + (ms % 1000) / 100
}
function syncReplay() {
  const bar = get('videoPlayback')
  bar.hidden = !canReplay()
  get('replayAudio').hidden = bar.hidden || source !== 'file'
  if (bar.hidden) return
  const at = video.currentTime
  const label = video.paused || video.ended ? '재생' : '일시 정지'
  const play = get('replayPlay')
  if (play.getAttribute('aria-label') !== label) {
    play.setAttribute('aria-label', label)
    play.textContent = label === '재생' ? '▶' : 'Ⅱ'
  }
  const scrub = get('replayTime')
  scrub.max = video.duration
  scrub.value = at
  get('played').style.width = Math.min(100, at / video.duration * 100) + '%'
  get('replayClock').textContent = replayStamp(at) + ' / ' + replayStamp(video.duration)
  get('replayPrev').disabled = at <= 0
  get('replayNext').disabled = at >= video.duration
  const rate = get('replayRate')
  for (const option of rate.options) {
    if (Number(option.value) === video.playbackRate) rate.value = option.value
  }
}
function replayAt(t) {
  if (!canReplay()) return
  vision.stopClip()
  video.pause()
  video.currentTime = Math.max(0, Math.min(t, video.duration))
  syncReplay()
}
get('replayTime').oninput = e => replayAt(Number(e.target.value))
get('replayPrev').onclick = () => replayAt(video.currentTime - .1)
get('replayNext').onclick = () => replayAt(video.currentTime + .1)
get('replayPlay').onclick = async () => {
  if (!canReplay()) return
  if (!video.paused) {
    video.pause()
    return
  }
  try {
    if (video.ended || video.currentTime >= video.duration) video.currentTime = 0
    await video.play()
  } catch (error) {
    if (error.name !== 'AbortError') warn('영상을 재생할 수 없습니다. ' + error.message)
  }
}
get('replayRate').onchange = e => {
  if (canReplay()) video.playbackRate = Number(e.target.value)
}
get('audioEnabled').onchange = e => { video.muted = !e.target.checked }
get('audioVolume').oninput = e => { video.volume = Number(e.target.value) }
for (const event of ['loadedmetadata', 'durationchange', 'ratechange', 'timeupdate', 'seeking', 'seeked', 'play', 'pause', 'ended'])
  video.addEventListener(event, syncReplay)

let watchArchive = null
let exampleReplay = null
let watchBasis = null
let watchRead = null
let watchToken = ''
let lastWatchSource = null
function pauseForChoice() {
  if(running || stream || busy || editing || video.paused || video.seeking)return
  video.pause()
  syncWatch(true,true)
}
function pendingExample() {
  return (
    !running &&
    !complete &&
    !watchArchive &&
    !vision.data.events.length &&
    Object.hasOwn(watchExamples, source) &&
    watchExamples[source]
  )
}
// Only the built-in clips carry precomputed tracks. Bind the park to the
// same video clock once the example starts or seeks. Starting a fresh
// capture discards this view without copying its actions to the detector.
function followExample() {
  if (busy || editing || exampleReplay || !replayEnabled) return
  const demo = pendingExample()
  if (!demo) return
  exampleReplay = exampleRecord(demo, source)
  exampleReplay.analysis.lineup = lineup
  vision.reviewFile(exampleReplay)
}
function syncWatch(force = false, pausedHere = false) {
  if (!source || video.hidden || editing || busy) {
    if (!watch.active) watchPanel.hidden = true
    return
  }
  watchPanel.hidden = watch.active
  const ms = stream ? Math.max(0,book.lastMs) : Math.max(0, Math.floor(video.currentTime * 1000 + 1e-5))
  const sample = pendingExample()
  const basis = watchArchive || sample || book
  const token = watchArchive || sample ? '' : [
    vision.revision, book.spans.length, book.status, book.events.length, book.counts.length,
    book.graphics.items.length, running, paused, manual, get('homeInput').value, get('awayInput').value
  ].join('/')
  const changed = watchBasis !== basis || source !== lastWatchSource
  if (changed) {
    watchFrame = replayMiniTime = null
    watch.reset(true)
  }
  if (changed || watchToken !== token || !watchRead) {
    if (!changed && !running) watch.resetMiniReview()
    watchToken = token
    watchBasis = basis
    lastWatchSource = source
    if (sample) watchRead = diamondWatch(sample)
    else if (watchArchive) {
      watchRead = diamondWatch({
        ...watchArchive,
        practice: watchArchive.sourceType === 'practice' && watchArchive.example === true,
        actions: watchArchive.analysis?.vision?.events || []
      })
    } else {
      const data = book.report()
      if (running && data.spans.length) data.spans.at(-1).end = Infinity
      watchRead = diamondWatch({
        ...data, actions:vision.data.events, practice:source==='practice',
        teams:{ home:get('homeInput').value, away:get('awayInput').value }
      })
    }
    force = true
  }
  const practice = source==='practice' && !watchArchive
  const waiting = manual ? '수동 제외' : paused && stream ? '분석 일시정지' : ''
  const read = waiting ? t => ({ t, sport:'baseball', wait:waiting }) : watchRead
  watch.update(ms/1000, read, {
    smooth: motionEnabled(),
    live: !!(running || stream || video.seeking),
    pauseForChoice: !running && !stream && !busy && !editing ? pauseForChoice : null,
    playing: running ? !paused : !video.paused && !video.ended, seekable: !running && !stream,
    startTime: 0,
    endLabel: !running && !stream && video.ended ? '영상 끝' : '',
    source: running ? paused ? '일시정지' : stream ? '중계 분석' : '분석 중' :
      watchArchive ? '연결한 기록' : practice ? '타석 실습' : sample ? '실측 예시' : '다시보기',
    force, pausedHere
  })
  const start = get('watchRun')
  start.hidden = running ? !!stream : !!sample || !!watchArchive || complete || (!!stream && !board && !vision.supported)
  start.disabled = get('start').disabled
  start.textContent = running ? get('start').textContent : '관전 시작'
}
get('watchRun').onclick = () => get('start').click()

const analysis = createAnalysis({
  inspect,
  speech: () => watchArchive ? {} : watch.audio.snapshot(),
  replaySource: () => (source === 'file' ? url : isDemo(source) ? video.dataset[source] : null),
  start: toggle,
  track,
  replay: (e) => vision.replay(e),
  reviewFile: (archive, refresh) => {
    vision.reviewFile(archive ?? exampleReplay, refresh)
    if (watchArchive !== archive || refresh) {
      if (watchArchive !== archive) bindAudio(archive)
      watchArchive = archive
      watchRead = null
      watch.reset(true)
      syncWatch(true)
    }
  },
  async locate(ms) {
    if (!inspect().canSeek) return false
    busy = true
    vision.stopClip()
    video.pause()
    render()
    try {
      await seek(ms)
      return true
    } finally {
      busy = false
      render()
    }
  },
  updated: () => {
    vision.updateFeed()
    watchRead = null
    watch.reset()
    syncWatch(true)
    get('loadImported').hidden = !analysis.importedGame()
  },
  pauseVideo: () => {
    vision.stopClip()
    video.pause()
  },
  markBlock: () => frameBlocker()(capture(), inspect().ms),
  jump(ms) {
    if (!inspect().canSeek) return
    vision.stopClip()
    video.pause()
    video.currentTime = ms / 1000
    get('stage').scrollIntoView?.({ block: 'nearest' })
  }
})
desk = createDugout({ analysis, inspect, example: pendingExample })
get('trackOpen').onclick = track
createKboFinder({ open: analysis.openArchive })

const missingClips = new Set(document.documentElement.dataset.missingClips?.split(' '))
if (missingClips.has('example')) get('example').hidden = true

async function load(kind, file, selection = null) {
  if (busy || running || editing) return
  if (missingClips.has(kind)) {
    if (!Object.hasOwn(watchExamples, kind)) {
      tip('예시 영상이 없습니다. 녹화 파일을 열거나 중계 창을 연결하세요.')
      return
    }
    if (stream) return tip('중계 창 연결을 종료한 뒤 좌표를 확인하세요.')
    video.pause()
    desk.close(false)
    analysis.openArchive(JSON.stringify(exampleRecord(watchExamples[kind], kind)), selection)
    tip('저장된 선수와 공의 좌표로 복기합니다. 새 분석은 녹화 파일을 열거나 중계 창을 연결하세요.')
    get('analysisPanel').scrollIntoView?.({ block: 'start' })
    return
  }
  busy = true
  warn()
  render()
  // A cancelled chooser must not discard the current recording or its result.
  let selected
  if (kind === 'screen') {
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('이 창에서 중계 창 연결을 지원하지 않습니다. 로컬 주소에서 열거나 파일을 선택하세요.')
      }
      selected = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        ...voice.capture(),
        selfBrowserSurface: 'exclude',
        monitorTypeSurfaces: 'exclude'
      })
      // Some choosers ignore monitorTypeSurfaces. Reject a desktop capture
      // before binding it to the preview or discarding an existing recording.
      if (selected.getVideoTracks()[0]?.getSettings?.().displaySurface === 'monitor') {
        for (const track of selected.getTracks()) track.stop()
        throw new Error('전체 화면 대신 중계가 재생 중인 탭 또는 창을 선택하세요.')
      }
    } catch (error) {
      warn(['NotAllowedError', 'AbortError'].includes(error.name)
        ? '중계 창 선택을 취소했거나 연결을 허용하지 않았습니다.'
        : error.message)
      busy = false
      render()
      return
    }
  }
  desk.close(false)
  exampleReplay = null
  releaseSource()
  setLineup([])
  get('lineupBox').open = false
  vision.reset(selected || file ? '동작 분석 대기' : undefined)
  newBook()
  source = kind
  get('screenIntro').hidden = true
  video.hidden = false
  get('picture').hidden = !!selected
  get('overlayOn').checked = false
  get('fileRate').value = file && !get('watchAtStart').checked ? 'auto' : '1'
  const example = kind === 'example'
  for (const id of ['example', 'pitching', 'batting', 'practice'])
    get(id).setAttribute('aria-pressed', String(id === kind))
  get('checks').value = example ? answerSheet : ''
  const exercise = kind === 'practice'
  get('awayInput').value = example || exercise ? practice.teams.away : '원정팀'
  get('homeInput').value = example || exercise ? practice.teams.home : '홈팀'
  if (exercise) setLineup(practice.lineup)
  analysis.resetSource()
  inputFile = file || null
  replayEnabled = !selected
  video.muted = true
  get('audioEnabled').checked = false
  watch.showTools(!!file || !!selected)
  get('source').textContent = example
    ? '점수판 예시 · 합성 영상 24초'
    : exercise
      ? '타석 실습 · 실제 타격 영상 + 가상 선수·점수·결과 · 16초'
      : kind === 'pitching'
        ? '투구 예시 · 류현진 · 15초 · 점수판 없음'
        : kind === 'batting'
          ? '타격 예시 · 야간 경기 · 16초 · 점수판 없음'
          : selected
            ? '연결한 중계 창'
            : file.name
  tip('새 영상 준비 중')
  try {
    if (selected) {
      stream = selected
      voice.stream(stream)
      render()
      const track = stream.getVideoTracks()[0]
      if (!track || track.readyState === 'ended') throw new Error('중계 창 연결이 종료되었습니다.')
      track.addEventListener('ended', () => {
        if (stream === selected) detach()
      })
      video.classList.add('sharing')
      tip('선택한 탭에서 경기를 재생하세요. 화면이 움직이면 준비가 끝납니다.')
      await positioning(
        'loadeddata',
        () => {
          video.srcObject = stream
        },
        track
      )
      if (stream !== selected) return
      await video.play()
      if (stream !== selected) return
      estimateArea()
      get('picture').hidden = false
      boardTip()
      previewTimer = setInterval(previewSignal, 600)
    } else {
      if (file) url = URL.createObjectURL(file)
      await positioning('loadeddata', () => {
        video.src = isDemo(kind) ? video.dataset[kind] : url
      })
      if (exercise) {
        await seek(practice.referenceMs)
        board = {
          ...calibrate(capture(), practice.boxes, templates, wordsFor(practice.boxes)),
          at: practice.referenceMs
        }
        tip('검증 시작 후 타석 보기를 누르세요. 실제 동작과 가상 중계 자막을 함께 판독합니다.')
      } else if (example) {
        await seek(3500)
        board = { ...calibrate(capture(), demo, templates), at: 3500 }
        tip('검증 시작을 누르면 광고 두 구간과 리플레이가 포함된 예시를 처음부터 확인합니다.')
      } else boardTip()
    }
  } catch (error) {
    warn(error.message)
    if (selected && stream === selected) detach()
    if (!selected) tip('영상을 확인한 뒤 다른 파일이나 점수판 설정을 선택하세요.')
  } finally {
    busy = false
    bindAudio()
    if (exercise) followExample()
    render()
  }
}

const editor = createEditor(
  templates,
  (ad, result) => {
    editing = false
    const midAd = registeringAd
    registeringAd = false
    const preview = layoutPreview
    layoutPreview = null
    get('layoutPreview').hidden = true
    if (ad === 'video') {
      if (result) {
        area = result
        get('areaMode').value = 'manual'
        warn()
      }
      estimateArea()
      tip(
        paused
          ? '계속을 누르면 이 영역에서 분석을 이어갑니다.'
          : (toWatch() ? '관전 시작' : '동작 분석 시작') + '을 누르면 표시된 영역에서 선수와 공을 찾습니다.'
      )
      render()
      return
    }
    if (result) {
      if (preview) applyPauses(preview.pauses)
      if (ad === 'ending') board.ending = { ...result, at: Math.round(video.currentTime * 1000) }
      else if (ad) exclude = { ...result, at: Math.round(video.currentTime * 1000) }
      else {
        gallery.clear()
        if (cachedWords?.key !== wordKey(result.boxes)) nameSamples = []
        board = { ...result, at: Math.round(video.currentTime * 1000), ending: board?.ending }
        cachedWords = { key: wordKey(result.boxes), words: result.words }
        if (preview && get('layoutInclude').checked) {
          for (const [side, name] of Object.entries(preview.teams)) get(side + 'Input').value = name
          if (preview.players) setLineup(preview.players, [], result.words)
        }
        if (preview && stream) {
          get('areaMode').value = area ? 'manual' : 'full'
          estimateArea()
        }
        renderNameTools()
      }
      warn()
    }
    if (midAd) {
      probe.reset()
      actionProbe.reset()
      vision.barrier('manual')
      tip(
        (result ? '광고 표식을 등록했습니다. ' : '기존 표식 설정을 유지합니다. ') +
          (paused
            ? '계속을 누르면 검증을 이어갑니다.'
            : manual
              ? '수동 제외를 해제하면 다시 확인합니다.'
              : '현재 화면부터 다시 확인합니다.')
      )
    } else boardTip()
    render()
  },
  (boxes) =>
    layoutPreview?.players && get('layoutInclude').checked
      ? wordBank(canvas, boxes, layoutPreview.players)
      : wordsFor(boxes)
)
get('layoutInclude').onchange = () => editor.refresh()

get('loadImported').onclick = () => {
  const ref = analysis.importedGame()
  if (!ref || isDemo(source)) return
  const { away, home } = ref.game
  showRoster(referenceRoster(ref), { teams: { away, home }, pauses: [] })
  get('lineupHint').textContent =
    away +
    ' 원정 · ' +
    home +
    ' 홈 출전 명단입니다. 같은 경기일 때만 명단 적용을 누르세요. 등번호가 없는 자료는 이름으로만 대조합니다. 타석에 서지 않은 주자는 빠집니다.'
}
get('loadStarters').onclick = () => {
  if (isDemo(source)) return
  showRoster(referenceRoster(ks5))
  get('lineupHint').textContent =
    'KT 원정 · 삼성 홈 출전 명단입니다. 같은 경기일 때만 명단 적용을 누르세요. 타석 결과는 가져오지 않습니다.'
}
get('useLineup').onclick = () => {
  try {
    const rows = parseLineup(get('awayLineup').value, get('homeLineup').value)
    const draft = rosterDraft
    if (JSON.stringify(rows) !== JSON.stringify(lineup)) {
      const { refs, words } = board ? rosterWords(canvas, board, rows) : {}
      setLineup(rows, refs, words)
    } else showRoster(rows)
    if (draft) {
      for (const [side, name] of Object.entries(draft.teams)) get(side + 'Input').value = name
      for (const [key, value] of draft.pauses) get(key).checked = value
      if (!board) get('autoBoard').checked = true
      get('lineupHint').textContent = board
        ? '명단을 적용했습니다. 현재 점수판 설정은 유지합니다.'
        : '명단을 적용했습니다. 분석을 시작하면 영상에서 점수판 위치를 찾습니다.'
    }
    render(false)
    analysis.refresh(true)
  } catch (error) {
    get('lineupHint').textContent = error.message
  }
}
get('saveLineup').onclick = () => {
  if (!lineup.length || running || editing || busy) return
  saveJSON('lineup.json', { autoBoard: true, teams: inspect().teams, lineup })
  get('lineupHint').textContent = '적용한 명단과 팀명만 저장했습니다. 다른 영상에서 설정 불러오기를 누르세요.'
}
function changeSample(link) {
  if (!board || busy || running || editing) return
  if (!get('namePlayer').value) {
    get('nameHint').textContent = '자막 속 선수를 먼저 선택하세요.'
    return
  }
  const player = lineup[Number(get('namePlayer').value)]
  if (!player) return
  const hint = get('nameHint')
  try {
    if (!stream) video.pause()
    const next = nameSamples.filter((r) => !sameName(r, player))
    if (link) {
      const ref = nameReferences([{ ...player, at: Math.round(video.currentTime * 1000) }], lineup)[0]
      const image = capture()
      gallery.check(image, ref.at)
      if (next.some((r) => r.at === ref.at && (r.slot === 'P') === (ref.slot === 'P')))
        throw Error('이미 다른 선수와 연결한 자막입니다. 기존 연결을 먼저 해제하세요.')
      next.push(captureName(image, board, ref, templates))
    } else {
      for (const list of Object.values(board.words))
        for (const entry of list)
          entry.shapes = entry.shapes.filter((s) => !s.reference || !sameName(s.reference, player))
    }
    nameSamples = next
    gallery.leave()
    renderNameTools(
      player.name +
        (link ? ' 자막 연결 완료' : ' 자막 연결 해제') +
        ' · 총 ' +
        next.length +
        '명 · 다음 검증부터 적용됩니다.'
    )
    render(false)
  } catch (error) {
    hint.textContent = error.message
  }
}
get('linkName').onclick = () => changeSample(true)
get('unlinkName').onclick = () => changeSample(false)
for (const id of ['awayLineup', 'homeLineup'])
  get(id).oninput = () => {
    get('lineupHint').textContent = '수정한 명단을 사용하려면 명단 적용을 누르세요.'
  }

function edit(ad, preview = null) {
  try {
    warn()
    if (ad === true && running) {
      if (!stream && !paused) toggle()
      registeringAd = true
      if (stream && !paused) {
        scoreboardTimes.reset()
        vision.barrier('manual')
      }
    }
    vision.stopClip()
    vision.hide()
    if (!stream) video.pause()
    analysis.cancelPlay()
    const frozen = capture()
    if (preview) {
      layoutPreview = preview
      get('layoutPreview').hidden = false
      get('layoutInclude').checked = false
      const { teams, players } = preview
      get('layoutRoster').hidden = !players && !Object.keys(teams).length
      get('layoutNames').textContent =
        [teams.away, teams.home, players && '명단 ' + players.length + '명'].filter(Boolean).join(' · ') +
        '도 적용'
    }
    editor.open(
      frozen,
      ad === 'video' ? area : ad === 'ending' ? board?.ending?.boxes : (preview?.boxes ?? board?.boxes),
      ad
    )
    editing = true
    render()
  } catch (error) {
    registeringAd = false
    warn(error.message)
  }
}

function tick() {
  if (!running || paused || busy || video.seeking) return
  const at = stream ? Math.round(performance.now()) - liveStart : Math.round(video.currentTime * 1000)
  if (book.lastMs >= 0 && at - book.lastMs < 220) return
  try {
    if (board) scoreboardTimes.add(at)
    if (manual || registeringAd) reading = { kind: 'manual' }
    else if (video.readyState < 2 || stream?.getVideoTracks()[0]?.muted) reading = { kind: 'gap' }
    else
      reading = probe.read(
        capture(),
        board,
        templates,
        exclude,
        at,
        get('skipPanels').checked,
        get('skipBreaks').checked,
        get('skipChannel').checked,
        stream ? area : null
      )
    if (!board && boardScan) {
      const detected = finder.observe(frame, at, reading, probe, lineup, stream ? area : null)
      if (detected) {
        board = detected
        boardScan = { layout: detected.layout, at }
        cachedWords = { key: wordKey(board.boxes), words: board.words }
        reading = readBoard(frame, board, templates)
        renderNameTools()
      }
    }
    const oldStatus = book.status,
      previous = book.current
    book.feed(at, reading)
    if (book.status !== oldStatus && hardStops.has(book.status) && book.status !== 'manual')
      vision.barrier(book.status)
    if (board && !stream) gallery.observe(frame, book.status === 'active' ? reading : null, at)
    if (book.current && previous !== book.current) {
      const elapsed = scoreboardTimes.elapsed(book.current.at)
      if (elapsed != null) book.current.elapsedMs = elapsed
    }
    if (reading.kind === 'black')
      tip('영상 영역이 검습니다. 자동 기록을 멈췄습니다. 정상 영상이 들어오면 재확인합니다.')
    else if (reading.kind === 'frozen')
      tip('5초 동안 영상 변화가 감지되지 않았습니다. 움직임이 보이면 다시 확인합니다.')
    else if (book.status === 'active')
      tip('확인된 점수만 기록합니다. 경기 점수판이 남아 있는 광고는 수동 제외로 넘길 수 있습니다.')
    else if (book.status === 'visual')
      tip('영상에서 선수와 공을 찾고 있습니다. 광고에 경기 장면이 나오면 수동 제외를 켜세요.')
    else if (book.status === 'absent') tip('점수판 판독 대기 · 경기 장면이 보이면 동작 분석은 계속합니다.')
    else if (book.status === 'unreadable')
      tip('점수 또는 이닝 숫자가 불명확합니다. 연속 확인 전까지 지난 점수를 유지합니다.')
    else if (book.status === 'finalMismatch')
      tip(
        board?.ending?.boxes.linescore
          ? '마지막 점수와 종료 표의 차이를 기록했습니다. 경기 리포트에서 대조 결과를 확인하세요.'
          : '종료 화면과 일치하는 경기 점수를 찾지 못했습니다. 마지막 득점과 종료 화면을 대조하세요.'
      )
    else if (book.status === 'manual')
      tip('원본 재생은 계속됩니다. 제외 해제를 누르면 점수판을 다시 확인합니다.')
    else if (book.status === 'advert') tip('등록한 광고 표식이 사라지면 자동으로 재확인합니다.')
    else if (book.status === 'channelBreak')
      tip(
        '점수판과 방송 표식이 함께 사라졌습니다. 하나라도 돌아오면 재개합니다. 경기 중이면 방송 표식 보류를 끄세요.'
      )
    else if (book.status === 'panel')
      tip('분할 화면이라 기록을 보류합니다. 경기가 계속되면 분할 화면 자동 보류를 끌 수 있습니다.')
    else if (book.status === 'intermission')
      tip('이닝 집계표를 확인했습니다. 경기 점수판이나 앞서 본 투구 구도가 돌아오면 분석을 재개합니다.')
    else if (book.status === 'pending') tip('같은 값이 3회 연속으로 보이는지 확인합니다.')
    render(oldStatus !== book.status)
  } catch (error) {
    finish()
    warn('프레임을 처리할 수 없어 중단했습니다. ' + error.message)
  }
}

async function toggle() {
  if (busy || editing) return
  if (!board && !vision.supported) {
    if (stream && toWatch()) watch.enter(false)
    return
  }
  const startingStream = stream
  if (running && !paused) {
    paused = true
    watch.audio.pause(true)
    scoreboardTimes.reset()
    if (stream) vision.barrier('gap')
    vision.pause()
    if (!stream) video.pause()
    tip(
      stream
        ? '분석만 일시정지했습니다. 다시 시작하면 지나간 구간은 공백으로 남깁니다.'
        : '영상과 검증을 일시정지했습니다.'
    )
    render()
    return
  }
  warn()
  // Baseball reads a recording while it plays, so it can be watched at once.
  const goToWatch=!running && (stream || inputFile) && get('watchAtStart').checked
  watch.showTools(true)
  busy = true
  render()
  try {
    const resume = running
    vision.stopClip()
    const prepareRoster =
      !resume && (!board || canRescan()) && get('autoBoard').checked && (source === 'file' || stream)
    if (vision.supported) {
      tip(
        prepareRoster
          ? '선수 이름과 동작 분석을 준비하고 있습니다.'
          : '선수 자세와 공 이동을 분석할 준비를 하고 있습니다.'
      )
      await Promise.all([vision.prepare(), prepareRoster && prepareWords(canvas, lineup)])
    }
    if (startingStream !== stream) return
    if (!vision.supported && !board)
      throw new Error('동작 모델을 준비하지 못했습니다. 점수판 판독은 별도로 이용할 수 있습니다.')
    if (!running) {
      if (exampleReplay) {
        exampleReplay = null
        vision.reviewFile(null)
      }
      if (!stream) await seek(0)
      if (canRescan()) forgetDetection()
      newBook()
      if (!board && get('autoBoard').checked && (source === 'file' || stream)) boardScan = { layout: null }
      liveStart = stream ? Math.round(performance.now()) : 0
      if (stream) get('source').textContent = '연결한 중계 창 · ' +
        (stream.getAudioTracks?.().length ? '탭 오디오 연결' : '소리 제외')
    }
    if (stream) {
      estimateArea()
      if (resume && canRescan() && board.viewport !== (area ?? [0, 0, 1, 1]).join(',')) {
        forgetDetection()
        boardScan = { layout: null }
        scoreboardTimes.reset()
      }
    }
    replayEnabled = false
    const adaptive = !stream && get('fileRate').value === 'auto'
    if (!stream) video.playbackRate = adaptive ? 1 : Number(get('fileRate').value)
    await video.play()
    if (startingStream !== stream) return
    paused = false
    running = true
    if (!resume && (stream || inputFile) && !watch.audio.running) {
      watch.audio.refresh()
      watch.audio.begin(voice.settings())
    } else watch.audio.pause(manual)
    vision.begin({
      isLive: !!stream,
      startMs: liveStart,
      resume,
      rate: stream ? 1 : video.playbackRate,
      adaptive,
      area: stream ? area : null,
      areaMode: get('areaMode').value,
      guard(ctx, ms) {
        if (manual || registeringAd) return 'manual'
        if (stream?.getVideoTracks()[0]?.muted) return 'gap'
        if (book.status === 'review') return 'review'
        if (book.status === 'panel' && get('skipPanels').checked) return 'panel'
        if (book.status === 'channelBreak' && get('skipChannel').checked) return 'channelBreak'
        if (
          book.status === 'intermission' &&
          get('skipBreaks').checked &&
          probe.inning.active &&
          !probe.inning.resume(probe.scaled(ctx))
        )
          return 'intermission'
        return actionProbe.block(stream && area && exclude ? capture() : ctx, exclude, ms)
      }
    })
    clearInterval(timer)
    timer = setInterval(tick, 60)
    tip('동작 분석 중입니다. 광고 표식과 검은 화면은 제외합니다.')
  } catch (error) {
    replayEnabled = !stream
    if (!stream) video.playbackRate = 1
    warn('재생을 시작하지 못했습니다. ' + error.message)
  } finally {
    busy = false
    render()
    tick()
    if(goToWatch && (stream || inputFile) && running && !paused) {
      watch.enter(false)
    }
  }
}

function finish() {
  if (editing) editor.cancel()
  clearInterval(timer)
  const tail = vision.finish()
  running = paused = manual = false
  complete = true
  if (stream) {
    disconnect()
    source = ''
    watch.audio.detachVideo(Math.max(0, book.lastMs / 1000))
    board = exclude = null
    get('source').textContent = '중계 창 연결 종료 · 기록 보존'
  } else {
    watch.audio.pause(false)
    video.pause()
    video.playbackRate = 1
    replayEnabled = true
  }
  const completed = () => {
    busy = false
    renderNameTools()
    if (vision.data.events.length || book.current) analysis.showEnd(get('gameEnd'))
    tip(
      vision.data.events.length
        ? '분석 완료 · 최근 동작에서 시각을 누르면 근거와 경로를 확인할 수 있습니다. 재분석 전 결과를 저장하세요.'
        : book.current
          ? '점수판 판독을 마쳤습니다. 경기 종료를 확인한 경우에만 승패를 표시하세요.'
          : '확인된 동작과 점수가 없습니다. 야구 영상과 분석 속도를 확인하세요.'
    )
    render()
  }
  if (!tail) return completed()
  busy = true
  tip('마지막 프레임의 동작을 확인하고 있습니다.')
  render()
  tail.then(completed)
}

function detach() {
  if (!stream) return
  editor.cancel()
  if (!running) {
    disconnect()
    source = ''
    board = exclude = null
    awaitScreen()
    return
  }
  finish()
}

get('start').onclick = toggle
get('finish').onclick = finish
get('setup').onclick = () => edit(false)
get('markEnding').onclick = () => edit('ending')
get('noEnding').onclick = () => {
  if (board) delete board.ending
  render()
  boardTip()
}
get('areaMode').onchange = estimateArea
get('autoBoard').onchange = () => {
  if (!get('autoBoard').checked && canRescan()) forgetDetection()
  render()
}
get('areaSet').onclick = () => edit('video')
get('markAd').onclick = () => edit(true)
get('noAd').onclick = () => {
  exclude = null
  render()
}
get('accept').onclick = () => {
  book.acceptReview()
  render()
}
get('skip').onclick = () => {
  manual = !manual
  if (stream) watch.audio.pause(paused || manual)
  scoreboardTimes.reset()
  vision.barrier('manual')
  render()
}
for (const id of ['pitching', 'batting', 'example', 'practice']) get(id).onclick = () => load(id)
get('openFile').onclick = () => get('videoFile').click()
get('videoFile').onchange = (e) => {
  const file = e.target.files[0]
  if (file) load('file', file)
  e.target.value = ''
}
get('screenStart').onclick = get('share').onclick = () => load('screen')
get('detach').onclick = detach
for (const id of ['events', 'counts', 'gaps'])
  get(id).onclick = () => {
    tab = id
    render()
  }
get('compare').onclick = () => showChecks(book)
get('checks').onchange = () => showChecks(book)
for (const side of ['away', 'home'])
  get(side + 'Input').oninput = () => {
    if (rosterDraft) {
      delete rosterDraft.teams[side]
      get('lineupHint').textContent =
        '명단 적용을 누르면 직접 수정한 팀명을 유지하고 나머지 팀명과 출전 명단을 적용합니다.'
    }
    render(false)
  }
get('official').oninput = () => render(false)
video.addEventListener('ended', () => {
  if (running) finish()
})
for (const event of ['play', 'seeked']) video.addEventListener(event, followExample)
for (const event of ['loadeddata','seeking','seeked','timeupdate','pause','play','ended']) {
  video.addEventListener(event, () => {
    if (event === 'seeking' || event === 'seeked' || event === 'loadeddata') parkSequence++
    if (!busy && !stream && !editing) syncWatch(event !== 'timeupdate', event === 'pause' && !video.seeking)
  })
}
for (const event of ['seeking', 'seeked', 'timeupdate']) {
  video.addEventListener(event, () => {
    if (!busy && !running && !editing) analysis.refresh()
  })
}
video.addEventListener('error', () => {
  if (running || (stream && !busy)) {
    if (stream) detach()
    else finish()
    warn('영상 재생 오류로 중단했습니다. 앞서 확인한 점수만 남겨 둡니다.')
  }
})
window.addEventListener('pagehide', () => {
  clearInterval(timer)
  desk.close(false)
  gallery.clear()
  vision.destroy()
  disconnect()
})

get('download').onclick = () => {
  try {
    saveJSON('baseball-record.json', desk.snapshot())
    warn()
  } catch (error) {
    warn(error.message)
  }
}
const pauseKeys = ['skipPanels', 'skipBreaks', 'skipChannel']
function applyPauses(options) {
  for (const k of pauseKeys) get(k).checked = options[k] !== false
}
get('saveProfile').onclick = () => {
  const pauses = Object.fromEntries(pauseKeys.filter((k) => !get(k).checked).map((k) => [k, false]))
  if (stream) {
    try {
      saveJSON('scoreboard-screen.json', {
        ...saveLayout(board?.boxes, area, inspect().teams, lineup),
        ...pauses
      })
      warn()
    } catch (error) {
      warn(error.message)
    }
    return
  }
  saveJSON('scoreboard.json', {
    ...pauses,
    referenceMs: board?.at,
    ...(board?.layout ? { layout: board.layout } : {}),
    boxes: board?.boxes,
    ...(lineup.length ? { lineup } : {}),
    ...(!stream && nameSamples.length ? { nameSamples } : {}),
    ...(board?.ending ? { ending: { at: board.ending.at, boxes: board.ending.boxes } } : {}),
    teams: inspect().teams,
    exclusion: exclude ? { box: exclude.box, at: exclude.at } : null
  })
}
get('loadProfile').onclick = () => get('profileFile').click()
get('profileFile').onchange = async (e) => {
  const file = e.target.files[0]
  if (!file || !source || running || busy || editing) return
  const inputStream = stream
  busy = true
  if (!stream) video.pause()
  render()
  try {
    if (file.size > 128 * 1024) throw new Error('설정 파일이 너무 큽니다.')
    const profile = JSON.parse(await file.text())
    if (pauseKeys.some((k) => profile?.[k] !== undefined && typeof profile[k] !== 'boolean'))
      throw Error('자동 보류 설정은 true 또는 false여야 합니다.')
    if (profile?.autoBoard !== undefined && typeof profile.autoBoard !== 'boolean')
      throw Error('전광판 자동 탐색 설정은 true 또는 false여야 합니다.')
    if (inputStream && inputStream !== stream) return
    const players = profile.lineup !== undefined ? normalizeLineup(profile.lineup) : lineup
    const teams = {}
    for (const side of ['away', 'home']) {
      const value = profile.teams?.[side]
      if (typeof value === 'string' && value.trim() && value.length <= 18) teams[side] = value.trim()
    }
    if (profile.autoBoard && !profile.boxes && !profile.exclusion) {
      if (!profile.lineup || !players.length) throw Error('설정에 적용할 출전 명단이 없습니다.')
      const pauses = pauseKeys.filter((key) => profile[key] !== undefined).map((key) => [key, profile[key]])
      showRoster(players, { teams, pauses })
      get('lineupBox').open = true
      const sides = [teams.away || '현재 원정팀', teams.home || '현재 홈팀']
      get('lineupHint').textContent =
        sides.join(' · ') +
        ' · ' +
        players.length +
        '명 미리보기. 명단 적용을 누르면 팀명과 출전 명단' +
        (pauses.length ? ' 및 자동 보류 설정' : '') +
        '이 반영됩니다.'
      tip('출전 명단을 확인한 뒤 명단 적용을 누르세요.')
      warn()
      return
    }
    if (stream || profile.type === layoutType) {
      const boxes = placeBoxes(profile.boxes, stream ? area : null)
      edit(false, { boxes, teams, players: profile.lineup !== undefined ? players : null, pauses: profile })
      return
    }
    let ad = null
    if (profile.exclusion) {
      await seek(profile.exclusion.at)
      ad = { ...exclusion(capture(), profile.exclusion.box), at: profile.exclusion.at }
    }
    if (!profile.boxes && ad) {
      exclude = ad
      applyPauses(profile)
      tip('광고 표식을 불러왔습니다. 같은 표식이 나오는 동안 동작과 점수 기록을 쉽니다.')
      return
    }
    await seek(profile.referenceMs)
    const next = {
      ...restoreBoard(capture(), profile, templates, canvas, players),
      at: profile.referenceMs
    }
    if (profile.ending) {
      await seek(profile.ending.at)
      next.ending = { ...calibrateEnding(capture(), profile.ending.boxes, templates), at: profile.ending.at }
    }
    const refs = nameReferences(profile.nameSamples, players)
    for (const ref of refs) {
      await seek(ref.at)
      captureName(capture(), next, ref, templates)
    }
    if (refs.length || profile.ending) {
      await seek(profile.referenceMs)
      capture()
    }
    gallery.clear()
    board = next
    setLineup(players, refs, next.words)
    for (const [side, name] of Object.entries(teams)) get(side + 'Input').value = name
    exclude = ad
    applyPauses(profile)
    const r = readBoard(frame, board, templates)
    tip('설정 적용 완료. 원정 ' + r.away + '점, 홈 ' + r.home + '점이 맞는지 확인하세요.')
    warn()
  } catch (error) {
    warn('설정을 읽을 수 없습니다. ' + error.message)
  } finally {
    busy = false
    e.target.value = ''
    render()
  }
}

// Prepare the screen workflow without opening a chooser or touching an
// existing analysis. The browser needs a separate user gesture to share.
const params = new URLSearchParams(location.search)
const input = params.get('input')
function captureSelection() {
  const requested = params.get('scope')
  const at = params.get('at')
  const scope = Object.hasOwn(collectionScopes, requested) ? requested : at == null ? 'pitches' : 'all'
  return { scope, at }
}
function awaitScreen() {
  video.hidden = true
  get('source').textContent = '중계 창 연결 대기'
  get('screenIntro').hidden = false
  get('openFile').classList.remove('solid')
  tip('연결 후 경기 영역을 확인하세요. 중계 자막을 원하면 연결 전에 언어를 선택하고 탭 소리를 허용하세요.')
  render()
}
if (!input || input === 'screen') {
  awaitScreen()
} else {
  const demo = ['practice', 'measured', 'game'].includes(input)
    ? 'practice'
    : vision.supported
      ? 'pitching'
      : 'example'
  load(demo).then(() => {
    if (input === 'measured') {
      const view = params.get('view')
      analysis.showMeasurements(
        [...get('measuredClip').options].find((o) => !o.hidden && o.dataset.news === params.get('clip'))
          ?.index ?? 0,
        ['running', 'capture'].includes(view) ? view : 'match',
        view === 'capture' ? captureSelection() : undefined
      )
    } else if (input === 'game') {
      const v = params.get('view')
      const id = params.get('game') ?? '13125'
      const reviewed = params.get('mode') !== 'auto'
      const option = [...get('measuredClip').options].find(
        (o) => !o.hidden && o.dataset.game === id && o.hasAttribute('data-reviewed') === reviewed
      )
      if (!option) return tip('해당 경기의 분석 자료가 없습니다. 전체 중계 실측에서 경기를 선택하세요.')
      analysis.showMeasurements(
        option.index,
        ['atBats', 'players', 'capture', 'match', 'timeline', 'running'].includes(v) ? v : 'report',
        v === 'capture' ? captureSelection() : undefined
      )
    }
  })
}
if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', () => vision.prepare(), { once: true })
else vision.prepare()

// Optional same-origin host. A screen can only be chosen from the existing
// share buttons. Opening another sport never grants or requests that access.
if (window.parent !== window && params.get('studio') === '1') {
  document.querySelector('body > header').hidden = true
  window.diamond = Object.freeze({
    watch: (on, native = false) => on ? watch.enter(native) : watch.leave(),
    play(key) {
      watch.leadIn(key)
      if (video.paused) return get('replayPlay').onclick()
    },
    active: () => Boolean(running || busy || stream || editing),
    sharing: () => Boolean(stream),
    stopSharing() {
      if (stream) detach()
    },
    pause() {
      desk.pause()
      if (!running && !stream && !busy) video.pause()
    },
    snapshot() {
      if (busy || running || editing) throw Error('야구 기록 작업이 끝나면 보관할 수 있습니다.')
      const report = desk.snapshot()
      if (!report.game && !report.sourceMs && !report.analysis?.plans?.length)
        throw Error('보관할 야구 기록이 없습니다.')
      return new File([JSON.stringify(report)], '야구-경기기록.json', { type: 'application/json' })
    },
    async open({ view, file, id, t, watchWhenReady, camera, coach, tab, team }) {
      if (running || editing || busy || stream) throw Error('진행 중인 야구 분석이나 중계 창 연결을 먼저 마치세요.')
      desk.close(false)
      get('watchAtStart').checked = watchWhenReady ?? (view === 'screen')
      // A shared replay tick includes all revisions known by that instant.
      // Use the same time seek as the collection desk, including between ticks.
      const selection = Number.isFinite(t) ? { scope: 'all', at: t.toFixed(3) } : null
      if (view === 'new' && file) {
        await load('file', file)
        foldSettings()
        window.scrollTo(0, 0)
      } else if (view === 'record' && file) {
        if (file.size > 32 * 1024 ** 2) throw Error('야구 기록은 32MB 이내로 선택하세요.')
        analysis.openArchive(await file.text(), selection)
        get('analysisPanel').scrollIntoView?.({ block: 'start' })
      } else if (view === 'game') {
        const match = [...get('measuredClip').options].find(
          (o) => !o.hidden && o.dataset.game === id && o.hasAttribute('data-reviewed')
        )
        if (!match) throw Error('선택한 야구 실측 경기를 찾을 수 없습니다.')
        await analysis.showMeasurements(match.index, 'capture', selection ?? { scope: 'pitches', at: null })
      } else if (view === 'practice' || view === 'pitching') {
        await load(view, null, selection)
        if (!missingClips.has(view) && Number.isFinite(t) && Number.isFinite(video.duration)) {
          await seek(Math.min(t,video.duration) * 1000)
          syncWatch(true)
        }
        window.scrollTo(0, 0)
      } else if (view === 'screen') {
        // An example has nothing to lose. Watching a broadcast starts from the
        // same empty screen as in the other sports.
        if (get('watchAtStart').checked && isDemo(source)) {
          releaseSource()
          setLineup([])
          exampleReplay = null
          replayEnabled = false
          vision.reset()
          newBook()
          analysis.resetSource()
          for (const id of ['example', 'pitching', 'batting', 'practice']) get(id).setAttribute('aria-pressed', 'false')
          awaitScreen()
        }
        render()
        foldSettings()
        window.scrollTo(0, 0)
        get(source ? 'share' : 'screenStart').focus()
        tip('중계 창 연결 버튼을 눌러 중계 탭을 직접 선택하세요.')
      } else throw Error('요청한 야구 입력을 확인하세요.')
      if (!['new', 'screen'].includes(view)) {
        const at = Number.isFinite(t) ? Math.round(t * 1000) : undefined
        if (coach) desk.open({ at, camera, tab, team })
        else if (['flat', 'tilt', 'follow', 'real'].includes(camera)) {
          const key = camera === 'tilt' ? 'all' : camera
          for (const box of ['livePark', 'simPark', 'collectPark'])
            get(box)
              .querySelector('[data-viewpoint="' + key + '"]')
              .click()
        }
      }
    }
  })
}
