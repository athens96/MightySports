import { actorPath, motionEnd } from './pitcher-tail.mjs'
import { markPreviews } from './preview.mjs'
import { FollowWindow } from './follow.mjs'
import { captionReader } from './graphics.mjs'
import { ballSegment } from './return-path.mjs'
import {
  actionLabel,
  actionSummary,
  actionViews,
  closeSummary,
  isCloseUp,
  considered,
  includedEvents,
  visibleEvents,
  countsFor,
  emptyVision,
  statusOf
} from './observations.mjs'
import { stamp } from './analysis.mjs'
import { states } from './record.mjs'
import { sourceRect } from './vision.mjs'
import { createLivePark, createPark, motionEnabled } from './park.mjs'
import { parkForRecording } from './park-names.mjs'
import { batAt, miniField, replayScene, roleOf } from './park-scene.mjs'
import { InputTimes } from './time-index.mjs'
import { FilePace, FrameIntake } from './frame-intake.mjs'
import { sampleMoments, atSample, replayMedia } from './sim-source.mjs'
import { replayCues } from './field-plays.mjs'
import { jerseyLabel } from './jersey-check.mjs'
import { sideAt } from './uniform-evidence.mjs'
import { fieldNumberAt, fieldReading } from './field-number.mjs'

const get = (id) => document.getElementById(id)
const put = (id, value) => {
  const el = get(id)
  if (el.textContent !== value) el.textContent = value
}
const names = {
  pitcher: '투수 후보',
  mound: '마운드',
  batter: '타자 후보',
  catcher: '포수 후보',
  umpire: '주심 후보',
  baseUmpire: '1루심 후보',
  player: '사람',
  moving: '이동 선수'
}
const limbs = [
  [5, 6],
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10],
  [5, 11],
  [6, 12],
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16]
]
const green = '#69ffcf',
  runner = '#ff997e',
  moving = '#8ce2ff',
  gold = '#ffdb62'
const colors = { moving, umpire: '#f1f5ff', baseUmpire: '#f1f5ff', batter: '#81cfff', catcher: '#d3abff' }
const roleColor = (role) => colors[role] ?? green

function paintPath(ctx, path, color) {
  if (!path?.length) return
  const end = path.at(-1)
  const trace = () => {
    for (const [i, p] of path.entries()) {
      if (color === gold && i && p.ms - path[i - 1].ms > 140) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    }
  }
  if (color === gold) {
    // Outline the trail and its tip against a bright uniform.
    ctx.strokeStyle = '#122522ec'
    ctx.lineWidth = 6
    ctx.beginPath()
    trace()
    ctx.moveTo(end.x + 12, end.y)
    ctx.arc(end.x, end.y, 12, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.strokeStyle = color
  ctx.lineWidth = 2.8
  ctx.fillStyle = color
  ctx.beginPath()
  trace()
  ctx.stroke()
  for (const p of path) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, 2.45, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.beginPath()
  ctx.arc(end.x, end.y, color === moving || color === runner ? 6 : 12, 0, Math.PI * 2)
  ctx.stroke()
}
function paintJoints(ctx, joints, color, upperBody = false) {
  ctx.strokeStyle = color
  ctx.lineWidth = 2.1
  ctx.beginPath()
  for (const [i, j] of limbs) {
    if (upperBody && j > 12) continue
    const a = joints[i],
      b = joints[j]
    if (a.c < 0.22 || b.c < 0.22) continue
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
  }
  ctx.stroke()
  ctx.fillStyle = '#fff'
  for (const joint of joints.slice(5, upperBody ? 13 : undefined))
    if (joint.c >= 0.22) {
      ctx.beginPath()
      ctx.arc(joint.x, joint.y, 2.6, 0, Math.PI * 2)
      ctx.fill()
    }
}
function paintPose(ctx, p, close, ms) {
  const side = sideAt(p.uniform, ms)
  const color =
    side === 'defense' ? green : side === 'attack' ? runner : p.official ? colors.umpire : roleColor(p.role)
  if (p.trail) paintPath(ctx, p.trail, color)
  ctx.strokeStyle = color
  ctx.lineWidth = 1.8
  ctx.strokeRect(p.x, p.y, p.w, p.h)
  if (p.joints) paintJoints(ctx, p.joints, color, close)
  const compact = p.h < 80
  let name = p.official && !p.backstopHome ? '심판 후보' : names[p.role]
  if (compact && p.role === 'moving') name = '이동'
  if (side) name = side === 'attack' ? '공격 추정' : '수비 추정'
  if (p.role === 'player' && (close || !p.joints)) name = '선수 후보'
  const number = fieldNumberAt(p.fieldNumber, ms)
  const label = p.slide
    ? p.slide === 'headSlide'
      ? '슬라이딩 추정'
      : '곁 선수'
    : p.second
      ? p.second === 'towardSecond'
        ? '2루 접근'
        : '2루 곁'
      : name + (number ? ' #' + number : p.backstopHome !== undefined ? ' · 전경' : ' ' + p.id)
  ctx.font = compact ? 'bold 12px sans-serif' : 'bold 15px sans-serif'
  const y = Math.max(22, p.y)
  const w = ctx.measureText(label).width + 16,
    x = Math.max(0, Math.min(compact ? p.x + p.w / 2 - w / 2 : p.x, 960 - w))
  ctx.fillStyle = '#062720e8'
  ctx.fillRect(x, y - (compact ? 19 : 23), w, compact ? 18 : 22)
  ctx.fillStyle = color
  ctx.fillText(label, x + 8, y - (compact ? 5 : 7))
}

function drawMeasurements(pen, result) {
  const box = result.plateWindow
  if (box && result.ball.length) {
    pen.save()
    pen.strokeStyle = '#a2f6fa'
    pen.lineWidth = 1.5
    pen.setLineDash([5, 3])
    pen.strokeRect(box.x - box.w / 2, box.y - box.h / 2, box.w, box.h)
    pen.restore()
  }
  for (const { points, color } of result.paths ?? []) {
    const pose = points.at(-1)
    paintPath(pen, points, color)
    if (pose?.joints && result.ms - pose.ms < 155) {
      const joints = Array(5)
      for (let i = 0; i < 24; i += 2)
        joints.push({ x: pose.joints[i], y: pose.joints[i + 1], c: pose.joints[i] < 0 ? 0 : 1 })
      paintJoints(pen, joints, color)
    }
  }
  if (result.bat) {
    const { x, y, x2, y2 } = result.bat
    pen.save()
    pen.lineCap = 'round'
    pen.beginPath()
    pen.moveTo(x, y)
    pen.lineTo(x2, y2)
    pen.lineWidth = 7
    pen.strokeStyle = '#142f31'
    pen.stroke()
    pen.lineWidth = 3.5
    pen.strokeStyle = '#ffac72'
    pen.stroke()
    pen.restore()
  }
  paintPath(pen, ballSegment(result.ball, result.ms, result.ballKind), gold)
}
export function measuredAt(events, ms, approaching) {
  const paths = new Map()
  function add(id, role, track, side) {
    const points = track.filter((p) => p.ms <= ms)
    if (!points.length || ms - points.at(-1).ms >= 450) return
    const previous = paths.get(id)
    if (
      previous &&
      (previous.color === moving ||
        previous.color === runner ||
        (previous.points.at(-1).ms > points.at(-1).ms && role !== 'moving'))
    )
      return
    const highlight = role === 'moving' && (id === 'batter' || approaching?.has(id))
    paths.set(id, {
      points,
      color: side === 'defense' ? green : side === 'attack' || highlight ? runner : roleColor(role)
    })
  }
  let ball = [],
    plateWindow
  let shotStart = 0
  for (const e of events) if (e.shotStart <= ms) shotStart = Math.max(shotStart, e.shotStart)
  for (const e of events) {
    if (ms < e.startMs || ms > (e.kind === 'moundMotion' ? e.endMs : motionEnd(e) + 450) || e.startMs < shotStart) continue
    for (const [role, path] of Object.entries(e.platePlayers ?? {})) add(role, role, path)
    const role = roleOf(e)
    const id = e.signals?.includes('batterRun') ? 'batter' : ['moving', 'player'].includes(role) ? e.id : role
    add(id, role, actorPath(e), sideAt(e.uniform, ms))
    const flight = ballSegment(e.ball, ms, e.kind)
    if (flight.length && ms - flight.at(-1).ms < 400) {
      ball = flight
      plateWindow = e.plateWindow?.at <= ms ? e.plateWindow : undefined
    }
  }
  const bat = batAt(
    events.filter((e) => e.startMs >= shotStart),
    ms
  )
  return {
    ms,
    people: [],
    paths: [...paths.values()],
    ball,
    ...(bat ? { bat } : {}),
    ...(plateWindow ? { plateWindow } : {})
  }
}

export function createSimulation(source = () => null) {
  let parkAt
  const park = createPark(get('simPark'), (ms) => parkAt?.(ms))
  const panel = get('simulation'),
    slider = get('simTime'),
    play = get('simPlay'),
    field = get('simField'),
    speed = get('simSpeed'),
    kind = get('simKind'),
    layer = get('simBackground'),
    prev = get('simPrev'),
    next = get('simNext')
  const media = replayMedia(
    () => draw(clock),
    () => {
      pause()
      layer.value = 'grid'
      put('simWarning', '원본 영상을 열 수 없어 측정 좌표를 표시합니다.')
      get('simWarning').hidden = false
      draw(clock)
    }
  )
  let samples, step
  let events = [],
    approaching = new Set(),
    spans,
    reference,
    jersey,
    rows = [],
    clock = 0,
    request = null,
    origin = 0
  function pause() {
    const moving=request!=null
    if (moving) cancelAnimationFrame(request)
    request = null
    media.pause()
    if(moving && samples)draw(clock)
    play.textContent = '좌표 재생'
  }
  function close() {
    pause()
    panel.hidden = true
    media.close()
    samples = step = null
    layer.value = 'grid'
    layer.hidden = true
    get('simWarning').hidden = true
    rows = []
    events = []
    approaching.clear()
    get('simCues').replaceChildren()
    get('simCues').hidden = true
    spans = undefined
    reference = undefined
    jersey = undefined
    parkAt = undefined
    field.setAttribute('aria-label', '관절과 공의 측정 경로')
  }
  function draw(ms,moving=false) {
    if (!samples) return
    clock = Math.round(ms)
    slider.value = clock
    step = atSample(samples[kind.value], clock, kind.value)
    prev.disabled = step.prev == null
    next.disabled = step.next == null
    put(
      'simReading',
      kind.value === 'jersey' && jersey ? jerseyLabel(jersey) + ' · ' + step.reading : step.reading
    )
    put('simClock', stamp(clock))
    slider.setAttribute('aria-valuetext', stamp(clock))
    const ctx = field.getContext('2d')
    const video = media.active && media.paint(ctx, clock)
    if (!video) {
      ctx.fillStyle = '#082d28'
      ctx.fillRect(0, 0, 960, 540)
      ctx.lineWidth = 1
      ctx.strokeStyle = '#28534a'
      ctx.beginPath()
      for (let x = 0; x < 960; x += 60) {
        ctx.moveTo(x, 0)
        ctx.lineTo(x, 540)
      }
      for (let y = 0; y < 540; y += 60) {
        ctx.moveTo(0, y)
        ctx.lineTo(960, y)
      }
      ctx.stroke()
    }
    const visible = visibleEvents(events, spans, clock)
    const frame = measuredAt(visible, clock, approaching)
    const checking = reference?.ms === clock
    if (checking && !reference.actual) frame.ball = []
    if (layer.value !== 'video') drawMeasurements(ctx, frame)
    const scene = replayScene(visible, clock, {smooth:moving && !checking && motionEnabled()})
    for (const p of scene.people) if (approaching.has(p.id)) p.approaching = true
    if (checking && !reference.actual) scene.ball = []
    park.render(scene)
    if (video && layer.value === 'video') return updateRows()
    if (video) {
      ctx.fillStyle = '#062720e8'
      ctx.fillRect(10, 10, checking ? 815 : 335, checking ? 73 : 39)
    }
    ctx.fillStyle = '#bcdfd1'
    ctx.font = 'bold 22px sans-serif'
    ctx.fillText('960 × 540   ·   ' + stamp(clock), 20, 38)
    const mark = kind.value === 'jersey' && samples.jersey.find((p) => p.ms === clock)?.points[0]
    if (!frame.paths.length && !frame.ball.length && !frame.bat && !checking && !mark)
      ctx.fillText('측정된 위치 없음', 390, 260)
    if (mark) {
      const { x, y } = mark
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, y, 23, 0, Math.PI * 2)
      ctx.strokeStyle = '#05221d'
      ctx.lineWidth = 5
      ctx.stroke()
      ctx.strokeStyle = '#9bffbc'
      ctx.lineWidth = 2
      ctx.stroke()
      const left = x > 867 ? x - 90 : x + 29
      const top = Math.min(507, Math.max(0, y - 16))
      ctx.fillStyle = '#05221d'
      ctx.fillRect(left, top, 61, 32)
      ctx.fillStyle = '#9bffbc'
      ctx.fillText('#' + jersey.no, left + 7, top + 24)
      ctx.restore()
      field.setAttribute('aria-label', step.reading + ' · ' + jerseyLabel(jersey))
    } else if (jersey) field.setAttribute('aria-label', '관절과 공의 측정 경로')
    if (checking) {
      const { x, y, actual, error } = reference
      ctx.lineWidth = 3
      ctx.strokeStyle = ctx.fillStyle = '#ff9fc7'
      ctx.beginPath()
      ctx.arc(x, y, 18, 0, 2 * Math.PI)
      ctx.moveTo(x - 5, y)
      ctx.lineTo(x + 5, y)
      ctx.moveTo(x, y - 5)
      ctx.lineTo(x, y + 5)
      ctx.stroke()
      const note =
        '기준 (' +
        x +
        ', ' +
        y +
        ') · ' +
        (actual
          ? '측정 (' + actual.join(', ') + ') · 오차 ' + error.toFixed(1) + 'px'
          : '이 프레임에서 공 미검출') +
        (reference.delta ? ' · 측정 ' + (reference.delta > 0 ? '+' : '') + reference.delta + '프레임' : '')
      ctx.fillText(note, 20, 72)
      field.setAttribute('aria-label', note)
    } else if (reference) field.setAttribute('aria-label', '관절과 공의 측정 경로')
    updateRows()
  }
  function updateRows() {
    for (const { event, row, status } of rows) {
      const stage =
        clock >= event.confirmed
          ? '인식 완료'
          : event.initial && clock >= event.initial.confirmed
            ? '투구 감지 · 경로 확인 중'
            : clock >= event.ms
              ? '동작 관찰 중'
              : '대기'
      if (status.textContent !== stage) status.textContent = stage
      row.setAttribute('aria-current', String(clock >= event.ms && clock <= event.confirmed + 280))
    }
  }
  function advance() {
    const now = media.active ? media.time() : (performance.now() - origin) * Number(speed.value)
    if (now !== null) draw(Math.max(Number(slider.min), Math.min(Number(slider.max), now)),now < Number(slider.max))
    if (media.ended || (now != null && now >= Number(slider.max))) {
      if (media.active && !media.ended) locate(Number(slider.max))
      else pause()
    } else request = requestAnimationFrame(advance)
  }
  function start() {
    if (clock >= Number(slider.max)) clock = Number(slider.min)
    origin = performance.now() - clock / Number(speed.value)
    if (media.active) {
      media.start(clock, Number(speed.value))
      if (!media.active) return
    }
    play.textContent = '일시정지'
    advance()
  }
  function locate(ms) {
    if (ms == null) return
    pause()
    media.seek(ms)
    draw(ms)
  }
  function open(group, recording, point) {
    close()
    events = group
    spans = recording.spans
    jersey = point?.jersey
    samples = sampleMoments(events, spans, jersey)
    for (const option of kind.options) option.disabled = !samples[option.value].length
    get('simSamples').hidden = Array.from(kind.options).every((o) => o.disabled)
    kind.value = samples.jersey.length ? 'jersey' : samples.ball.length ? 'ball' : 'player'
    layer.hidden = !source()
    parkAt = parkForRecording(recording)
    reference = jersey ? undefined : point
    const cues = get('simCues')
    if (samples.bat.length) {
      const jump = document.createElement('button')
      jump.type = 'button'
      jump.className = 'small'
      jump.textContent = '번트 자세 · 배트 ' + samples.bat.length + '프레임'
      jump.title = '주황 선은 화면에서 검출한 배트 구간입니다. 첫 측정점으로 이동합니다.'
      jump.onclick = () => {
        kind.value = 'bat'
        locate(samples.bat[0].ms)
      }
      cues.append(jump)
    }
    for (const event of events) {
      const r = fieldReading(event)
      if (!r || !sampleMoments([event], spans, r).jersey.length) continue
      const jump = document.createElement('button')
      jump.type = 'button'
      jump.className = 'small'
      jump.textContent = '등번호 #' + r.no + ' · ' + r.frames + '프레임'
      jump.title = jerseyLabel(r) + ' · ' + stamp(r.best)
      jump.onclick = () => {
        jersey = r
        reference = undefined
        samples = sampleMoments(events, spans, jersey)
        for (const option of kind.options) option.disabled = !samples[option.value].length
        kind.value = 'jersey'
        locate(r.best)
      }
      cues.append(jump)
    }
    for (const cue of replayCues(events, spans)) {
      if (cue.role === 'runner') approaching.add(cue.eventId)
      const jump = document.createElement('button')
      jump.type = 'button'
      jump.className = 'small'
      jump.textContent = cue.label + ' · ' + stamp(cue.ms)
      jump.title =
        cue.role === 'uniform'
          ? '타자·투수와 유니폼을 대조한 연속 자세 중 첫 관측으로 이동'
          : cue.role === 'return'
            ? '투구 뒤 포수 쪽에서 나온 공입니다. 화면 밖 구간은 표시하지 않습니다.'
            : cue.role === 'pan'
              ? '카메라가 이동하는 동안 추적한 공의 첫 관측점으로 이동'
              : '접근 경로에서 관측한 위치입니다. 포구나 세이프 여부는 직접 확인하세요.'
      jump.onclick = () => {
        kind.value = cue.role === 'runner' || cue.role === 'uniform' ? 'player' : 'ball'
        locate(cue.ms)
      }
      cues.append(jump)
    }
    cues.hidden = !cues.children.length
    const list = get('simRows')
    list.replaceChildren()
    rows = events.map((event) => {
      const row = document.createElement('button'),
        name = document.createElement('b')
      const status = document.createElement('span'),
        caption = document.createElement('small')
      name.textContent = [
        actionLabel(event),
        isCloseUp(event.view) && actionViews[event.view],
        statusOf(event)
      ]
        .filter(Boolean)
        .join(' · ')
      caption.textContent = [
        '동작 ' + stamp(event.ms),
        event.initial && event.initial.confirmed < event.confirmed
          ? '첫 감지 ' + stamp(event.initial.confirmed)
          : '',
        '인식 ' + stamp(event.confirmed)
      ]
        .filter(Boolean)
        .join(' · ')
      row.append(name, status, caption)
      row.onclick = () => {
        if (event.kind === 'bunt' && samples.bat.length) kind.value = 'bat'
        if (event.kind === 'return' && samples.ball.length) kind.value = 'ball'
        locate(event.ms)
      }
      list.append(row)
      return { event, row, status }
    })
    panel.hidden = false
    slider.max = Math.max(point?.ms ?? 0, ...events.map((e) => Math.max(e.confirmed, motionEnd(e))))
    slider.min = Math.min(point?.ms ?? Infinity, ...events.map((e) => e.startMs))
    clock = Number(slider.min)
    panel.scrollIntoView?.({ block: 'nearest' })
    if (point) draw(point.ms)
    else start()
  }
  get('simulationClose').onclick = close
  slider.oninput = () => locate(Number(slider.value))
  kind.onchange = () => locate(clock)
  prev.onclick = () => locate(step?.prev)
  next.onclick = () => locate(step?.next)
  speed.onchange = () => {
    if (request != null) {
      pause()
      start()
    }
  }
  layer.onchange = () => {
    pause()
    get('simWarning').hidden = true
    const src = source()
    if (!src || layer.value === 'grid') {
      layer.value = 'grid'
      media.close()
    } else if (!media.active) media.open(src, clock)
    draw(clock)
  }
  play.onclick = () => (request == null ? start() : pause())
  return { open, close }
}

// Frame callbacks arrive in bursts when drawing the UI or running inference.
// Keep distinct video frames in presentation order. A new stream timebase
// or a paused source must not move the analysis clock backwards.
export class ScreenClock {
  constructor() {
    this.offset = null
    this.previous = null
    this.presented = null
    this.skipped = 0
  }
  presentation(presented) {
    if (Number.isSafeInteger(presented)) {
      if (this.presented != null) this.skipped += Math.max(0, presented - this.presented - 1)
      this.presented = presented
    }
  }
  read(mediaSeconds, elapsed, presented) {
    this.presentation(presented)
    if (!Number.isFinite(mediaSeconds)) return elapsed
    const media = Math.round(mediaSeconds * 1000)
    if (media === this.previous) return null
    if (this.offset === null || media < this.previous || Math.abs(media + this.offset - elapsed) > 220) {
      this.offset = elapsed - media
    }
    this.previous = media
    return media + this.offset
  }
}

// Use only the track already selected in the page's own browser chooser.
// Consuming the frames is independent of how often the preview is painted.
export function watchScreenTrack(
  track,
  onFrame,
  fallback,
  fail,
  Processor = globalThis.MediaStreamTrackProcessor
) {
  if (!track || !Processor) return null
  let reader,
    stopped = false,
    timeout
  const denied = (error) => ['NotAllowedError', 'SecurityError'].includes(error?.name)
  try {
    reader = new Processor({ track, maxBufferSize: 3 }).readable.getReader()
  } catch (error) {
    if (denied(error)) throw error
    return null
  }
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timeout)
    reader.cancel().catch(() => {})
  }
  function usePreview() {
    if (stopped) return
    stop()
    fallback()
  }
  timeout = setTimeout(usePreview, 1800)
  async function read() {
    try {
      while (!stopped) {
        const { value, done } = await reader.read()
        if (done) {
          usePreview()
          break
        }
        try {
          if (stopped) return
          clearTimeout(timeout)
          if (!value.displayWidth || !value.displayHeight) {
            usePreview()
            return
          }
          onFrame(value, Number.isFinite(value.timestamp) ? value.timestamp / 1e6 : undefined)
        } finally {
          value.close()
        }
      }
    } catch (error) {
      if (stopped) return
      if (denied(error)) {
        stop()
        fail(error)
      } else usePreview()
    } finally {
      reader.releaseLock()
    }
  }
  read()
  return stop
}

export function createLive({
  video,
  replayEnabled = () => video.controls,
  detectionRequested = () => get('overlayOn').checked,
  pictures,
  canvas,
  observation,
  select,
  onError,
  intervals,
  lineup,
  parkAt,
  liveFrame,
  miniFrame,
  watching,
  replayFrame,
  assess = (e) => e
}) {
  let archivePark
  const park = createLivePark((ms) => (archivePark ? archivePark(ms) : parkAt?.(ms)), {
    liveFrame,
    miniFrame,
    watching,
    rate() {
      return video.srcObject ? 1 : video.playbackRate || 1
    },
    pause() {
      if (canReviewFile()) {
        stopClip(true)
        video.pause()
      }
    },
    jump(card, ms) {
      if (!canReviewFile()) return false
      stopClip(true)
      video.pause()
      video.currentTime = ms / 1000
      const visible = visibleEvents(card.events, archive?.spans ?? spans, ms)
      park.replay(visible, ms)
      draw(measuredAt(visible, ms))
      return true
    },
    play(card) {
      if (!canReviewFile()) return false
      replay(card.events, true)
      return true
    }
  })
  function canReviewFile() {
    return (
      !active &&
      replayEnabled() &&
      video.readyState >= 1 &&
      !video.srcObject &&
      (archive || (mode === 'done' && !data.screen))
    )
  }
  let viewport = null,
    marks = []
  const overlay = get('recognition'),
    pen = overlay.getContext('2d')
  const sample = canvas(960, 540).getContext('2d', { willReadFrequently: true })
  const supports = typeof Worker !== 'undefined'
  let worker,
    workerUrl,
    waitForReady,
    ready = false,
    failure,
    waitForEnd
  const inputTimes = new InputTimes()
  const follow = new FollowWindow(captionReader(canvas, lineup))
  let lastPitchElapsed, firstPitchElapsed
  let data = emptyVision(),
    pace,
    run = 0,
    intake = new FrameIntake(),
    active = false,
    current = null,
    version = 0,
    mode = 'idle'
  let last = -1,
    barrierMs = -1,
    lastUpdate = -Infinity,
    clip = null,
    clipTick,
    recorded = [],
    archive = null,
    archiveEvents = [],
    spans,
    fileTick,
    following=false,
    frameRequest,
    stopTrack,
    timer
  // FrameIntake bounds these copies. Keep none during ordinary viewing.
  const picturesByTime = new Map()
  const hide = () => {
    if (!overlay.hidden && overlay.hasAttribute('data-sample')) {
      pen.clearRect(0, 0, overlay.width, overlay.height)
      overlay.removeAttribute('data-sample')
    }
    overlay.hidden = true
  }
  const booted = new Promise((resolve) => {
    waitForReady = resolve
  })
  function unavailable(message) {
    if (failure) return
    failure = message
    ready = false
    active = false
    worker?.terminate()
    if (workerUrl) URL.revokeObjectURL(workerUrl)
    put('modelStatus', '동작 모델 사용 불가')
    put('frameStatus', '점수판 판독만 사용할 수 있습니다.')
    put('actionHint', message)
    waitForReady(false)
    waitForEnd?.()
    cancelSampling()
    hide()
    park.reset('동작 모델 사용 불가')
    onError(message)
  }
  function load() {
    if (!supports) {
      unavailable('이 브라우저는 동작 분석을 지원하지 않습니다. 점수판 판독은 사용할 수 있습니다.')
      return
    }
    try {
      const payload = get('embeddedWorker')
      if (payload)
        workerUrl = URL.createObjectURL(new Blob([payload.textContent], { type: 'text/javascript' }))
      // A local file can have an opaque origin. Module loading can reject
      // even its own Blob URL there. The embedded bundle has no imports.
      worker = new Worker(workerUrl || './vision-worker.mjs', {
        type: payload ? 'classic' : 'module',
        name: 'baseball-motion'
      })
      worker.onerror = (e) =>
        unavailable(
          '동작 모델을 읽지 못했습니다. 분석 모듈을 포함한 검증기를 확인하세요.' +
            (e.message ? ' ' + e.message : '')
        )
      worker.onmessage = ({ data: msg }) => {
        if (msg.type === 'ready') {
          ready = true
          waitForReady(true)
          put(
            'modelStatus',
            msg.players === 'basic' ? '동작 모델 준비됨 · GPU 없음, 간이 선수 인식' : '동작 모델 준비됨'
          )
          if (workerUrl) {
            URL.revokeObjectURL(workerUrl)
            workerUrl = null
          }
          return
        }
        if (msg.type === 'error') return unavailable('동작 분석 오류 · ' + msg.message)
        if (msg.epoch !== run) return
        if (msg.type === 'done') {
          waitForEnd?.()
          return
        }
        if (msg.type !== 'observed') return
        const { result } = msg
        intake.done(data.screen && active && result.ms > barrierMs && miniField(result) ? result : null)
        const received = performance.now()
        const picture = picturesByTime.get(result.ms)
        picturesByTime.delete(result.ms)
        current = result
        data.stats = { ...result.stats, dropped: intake.skipped }
        for (const raw of result.events) {
          const item = assess(raw)
          const old = data.events.find((e) => e.id === item.id)
          if (item.kind === 'pitch') {
            if (old?.initial) item.initial = old.initial
            else if (item.initial && item.initial.confirmed === item.confirmed) {
              const initial = inputTimes.elapsed(item.initial.ms, received)
              if (initial != null) item.initial = { ...item.initial, elapsedMs: initial }
            }
            const elapsed = inputTimes.elapsed(item.ms, received)
            if (elapsed != null) {
              firstPitchElapsed = item.initial?.elapsedMs
              lastPitchElapsed = item.elapsedMs = elapsed
            } else if (old) delete old.elapsedMs
          } else if (old) delete old.elapsedMs
          if (old) Object.assign(old, item)
          else data.events.push(item)
          version++
        }
        const followed = result.ms > barrierMs && follow.observe(data, result)
        if (followed) version++
        if (result.events.length || followed) {
          data.events.sort((a, b) => a.ms - b.ms || a.id - b.id)
          if (result.events.some((e) => e.kind === 'pitch')) markPreviews(data.events)
          updateFeed()
          observation()
        }
        if (result.ms - lastUpdate >= 160 || result.events.length) {
          lastUpdate = result.ms
          updateState()
        }
        if (active && result.ms > barrierMs) {
          park.observe(result)
          draw(result, picture)
        }
      }
      setTimeout(() => {
        if (!ready && !failure) unavailable('동작 모델 준비 시간이 초과됐습니다. 페이지를 다시 열어 주세요.')
      }, 30000)
    } catch (err) {
      unavailable('동작 분석 모듈을 시작하지 못했습니다. ' + err.message)
    }
  }

  function preview(area) {
    viewport = area
    draw(null)
  }
  function draw(result, picture) {
    if (!detectionRequested() || video.hidden || !video.videoWidth || !result ||
        (active && !picture) || (!result.people.length && !result.ball.length && !result.paths?.length)) {
      hide()
      return
    }
    if (overlay.height !== 540) overlay.height = 540
    pen.setTransform(1, 0, 0, 1, 0, 0)
    // A worker observation may arrive many video frames late. Always cover the
    // moving picture with the exact sample that produced these coordinates.
    if (picture) pen.putImageData(picture, 0, 0)
    else pen.clearRect(0, 0, 960, 540)
    overlay.toggleAttribute('data-sample', !!picture)
    overlay.hidden = false
    pen.shadowBlur = 2
    pen.shadowColor = '#001f1d'
    for (const p of result.people) paintPose(pen, p, isCloseUp(result.view), result.ms)
    drawMeasurements(pen, result)
  }
  function refreshDetection() {
    picturesByTime.clear()
    hide()
    if (!detectionRequested() || active) return
    if (clip) paintClip()
    else if (archive || mode === 'done') followFile()
  }
  get('overlayOn').onchange = refreshDetection

  function latestBall() {
    const last = data.events.findLast((e) => considered(e) && e.ball.length > 1)
    const button = get('recentBall')
    button.hidden = !last
    if (!last) {
      button.onclick = null
      return
    }
    const path = last.ball
    const xs = path.map((p) => p.x),
      ys = path.map((p) => p.y)
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys)
    const zoom = Math.min(208 / Math.max(10, x1 - x0), 80 / Math.max(4, y1 - y0))
    const ctx = get('flightPlot').getContext('2d')
    ctx.fillStyle = '#11433b'
    ctx.fillRect(0, 0, 248, 116)
    ctx.strokeStyle = '#22594e'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = 16; x < 248; x += 24) {
      ctx.moveTo(x, 0)
      ctx.lineTo(x, 116)
    }
    for (let y = 10; y < 116; y += 24) {
      ctx.moveTo(0, y)
      ctx.lineTo(248, y)
    }
    ctx.stroke()
    paintPath(
      ctx,
      path.map((p) => ({
        ms: p.ms,
        x: 124 + (p.x - (x0 + x1) / 2) * zoom,
        y: 58 + (p.y - (y0 + y1) / 2) * zoom
      })),
      gold
    )
    put('flightTitle', '최근 공 경로 · ' + path.length + '점')
    put(
      'flightTime',
      actionLabel(last) + ' · ' + stamp(path[0].ms) + ' · ' + (path.at(-1).ms - path[0].ms) + ' ms'
    )
    button.onclick = () => select(last.id)
  }
  function updateFeed() {
    recorded = mode === 'done' ? includedEvents(data.events, true) : []
    spans = mode === 'done' ? intervals?.() : undefined
    if (mode === 'done' && !clip) park.finish(data.events, spans)
    const feed = get('actionFeed')
    const stats = countsFor(data.events)
    latestBall()
    const tracked = data.events.filter((e) => e.kind === 'pitch' && considered(e) && e.ball.length).length
    get('trackedPitches').hidden = !stats.pitch
    put('trackedPitches', '투구 ' + stats.pitch + '건 중 ' + tracked + '건에서 공 추적')
    for (const k of ['pitch', 'swing', 'bunt', 'ball', 'field']) put(k + 'Total', String(stats[k]))
    get('allActions').disabled = !data.events.length
    feed.replaceChildren()
    for (const e of data.events.slice(-5).reverse()) {
      const row = document.createElement('button')
      const when = document.createElement('time'),
        desc = document.createElement('div'),
        title = document.createElement('strong'),
        note = document.createElement('small')
      when.textContent = stamp(e.ms).slice(0, -1)
      title.textContent = actionLabel(e) + ' · ' + statusOf(e)
      if (e.ball.length) title.textContent += ' · 공 ' + e.ball.length + '점'
      else if (e.kind === 'pitch') title.textContent += ' · 공 미확인'
      note.textContent = actionSummary(e)
      desc.append(title, note)
      row.dataset.kind = e.kind
      row.className = e.review === 'reject' ? 'ignored' : ''
      row.append(when, desc)
      row.onclick = () => select(e.id)
      feed.append(row)
    }
    put(
      'actionHint',
      failure ||
        (data.events.length
          ? '시각을 눌러 동작 근거를 검토하세요. 공식 기록에는 자동 합산하지 않습니다.'
          : mode === 'running'
            ? '선수와 공의 연속 움직임을 확인하고 있습니다.'
            : mode === 'done'
              ? '이 구간에서 동작 후보를 찾지 못했습니다.'
              : '분석을 시작하면 감지 시각과 근거가 여기에 쌓입니다.')
    )
  }
  function screenStatus() {
    const screen = data.screen
    get('inputHealth').hidden = !screen
    if (!screen) return
    const s = data.stats
    const { width, height, fps } = screen
    const crop = { full: '전체 탭', manual: '직접 지정', auto: '자동 맞춤' }[screen.mode]
    put(
      'inputDetails',
      [
        (screen.reader === 'track' ? '중계 프레임' : '미리보기') +
          ' · ' +
          crop +
          ' · ' +
          width +
          ' × ' +
          height +
          ' px · ' +
          (fps ? '최근 초당 ' + fps + '장' : '속도 측정 중'),
        '경기장 ' + s.fieldFrames + '장 · 타석 구도 ' + (s.plateFrames ?? 0) + '장',
        '주루·수비 추적 ' + (s.runningFrames ?? 0) + '장',
        closeSummary(s),
        '변화가 작은 경기 화면 ' +
          (s.stillFrames ?? 0) +
          '장 · 밝은 점이 움직인 화면 ' +
          (s.spotFrames ?? 0) +
          '장',
        '전달 또는 처리 중 누락 ' + s.dropped + '장'
      ].join('\n')
    )
    let advice = ''
    if (mode === 'done')
      advice = get('recentBall').hidden
        ? '공 경로 미확인 · 화면 입력 점검에서 처리 속도와 영상 영역을 확인하세요.'
        : ''
    else if (mode === 'paused') advice = '다시 시작하기 전에 영상 영역을 조정할 수 있습니다.'
    else if (current?.view !== 'blocked' && s.frames >= 24) {
      if (fps > 0 && fps < 12)
        advice = '프레임이 적어 공을 놓칠 수 있습니다. 중계와 검증기 창을 나란히 띄워 주세요.'
      else if (s.fieldFrames > 60 && s.stillFrames > s.fieldFrames * 0.5)
        advice = '비슷한 화면이 반복됩니다. 원본 재생이 원활한지 확인하세요.'
      else if (s.frames > 120 && s.fieldFrames < 5 && !s.closeFrames)
        advice = '야구장 화면을 기다립니다. 다른 화면이 포함되면 경기 영상 영역을 지정하세요.'
      else if (s.fieldFrames > 40 && width < 800 && get('recentBall').hidden)
        advice = '공이 작게 보일 수 있습니다. 중계 플레이어를 크게 띄워 주세요.'
    }
    put('inputAdvice', advice)
  }
  function updateState() {
    screenStatus()
    get('analysisClock').hidden = !current
    if (!current) {
      put(
        'sceneState',
        { running: '장면 탐색 중', paused: '일시정지', done: '분석 종료' }[mode] ?? '분석 준비'
      )
      put(
        'frameStatus',
        failure
          ? '점수판 판독만 사용할 수 있습니다.'
          : '선수와 공을 자동으로 찾습니다. 점수판 설정 없이 시작하세요.'
      )
      return
    }
    put('analysisClock', stamp(current.ms).slice(0, -2))
    const s = data.stats
    const span = marks.at(-1) - marks[0]
    const fps = span >= 550 ? Math.round((1000 * (marks.length - 1)) / span) : 0
    put(
      'sceneState',
      mode === 'done' ? '분석 종료' : mode === 'paused' ? '일시정지' : actionViews[current.view]
    )
    let detail
    if (mode === 'done')
      detail =
        '자세 분석 ' +
        s.poseFrames +
        '회' +
        (s.closeFrames ? ' · 선수 확대 ' + s.closeFrames + '장' : '') +
        (s.runningFrames ? ' · 주루·수비 ' + s.runningFrames + '장' : '')
    else if (current.view === 'blocked') detail = states[current.reason] || '분석 보류'
    else {
      if (isCloseUp(current.view)) detail = '상반신 추적 중'
      else if (current.view === 'running')
        detail = '이동 선수 후보 ' + current.people.filter((p) => p.role === 'moving').length + '명'
      else if (current.people.length || !current.ball.length)
        detail = '화면 속 사람 ' + current.people.length + '명'
      else detail = '공 추적 중'
      if (current.ball.length) detail += ' · 공 ' + current.ball.length + '점'
    }
    put(
      'frameStatus',
      detail +
        ' · 처리 ' +
        s.frames +
        '프레임' +
        (pace && mode === 'running' ? ' · 자동 ' + pace.rate + '배속' : '') +
        (fps ? ' · 초당 ' + fps + '장' : '') +
        (intake.skipped ? ' · 전달 또는 처리 중 ' + intake.skipped + '장 누락' : '') +
        (lastPitchElapsed != null
          ? ' · 최근 투구 입력→' +
            (firstPitchElapsed != null ? '첫 감지 ' + firstPitchElapsed + 'ms / ' : '') +
            '갱신 ' +
            lastPitchElapsed +
            'ms'
          : '')
    )
  }
  get('allActions').onclick = () => select()
  function cancelSampling() {
    picturesByTime.clear()
    stopTrack?.()
    stopTrack = null
    if (frameRequest != null) video.cancelVideoFrameCallback?.(frameRequest)
    clearInterval(timer)
    timer = frameRequest = null
  }
  function stopPictures(){
    if(following)pictures?.stop()
    following=false
  }
  function stopClip(keepPark = false) {
    stopPictures()
    cancelAnimationFrame(fileTick)
    fileTick = null
    if (!clip) return
    clip = null
    cancelAnimationFrame(clipTick)
    video.pause()
    video.playbackRate = 1
    get('stopClip').hidden = true
    hide()
    if (keepPark !== true) park.finish(archive ? archiveEvents : data.events, archive?.spans ?? spans)
  }
  // A user-linked file uses the archive's time axis only while it is open.
  // Never insert its actions into the current detector or active report.
  function reviewFile(next, refresh = false) {
    if (archive === next && !refresh) return
    stopClip()
    archive = next
    archivePark = next ? parkForRecording(next) : null
    archiveEvents = includedEvents(archive?.analysis.vision?.events ?? [], true)
    if (!active) {
      hide()
      if (archive) {
        park.finish(archiveEvents, archive.spans)
        followFile()
      } else if (mode === 'done') park.finish(data.events, spans)
      else park.reset('동작 분석 대기')
    }
  }
  // Playback controls and jumps from the record table can also revisit a
  // completed file. Follow that media clock without submitting frames again.
  function present(events,intervals,showTracks){
    if(video.seeking)return
    const moving=!video.paused && !video.ended
    if(moving && !following && motionEnabled()){
      following=true
      pictures?.start()
    } else if(!moving || !motionEnabled())stopPictures()
    const ms=Math.round(video.currentTime*1000)
    park.replay(visibleEvents(events,intervals,ms),ms,moving)
    if (moving) replayFrame?.()
    if(showTracks){
      const stamp=following && pictures? Math.round(1000*pictures.at(video.currentTime)):ms
      draw(measuredAt(visibleEvents(events,intervals,stamp),stamp))
    }
  }
  function followFile() {
    if (fileTick != null) cancelAnimationFrame(fileTick)
    fileTick = null
    if (
      active ||
      clip ||
      !replayEnabled() ||
      (!archive && (mode !== 'done' || data.screen || !data.events.length))
    )
      return
    const events = archive ? archiveEvents : recorded
    const intervals = archive?.spans ?? spans
    if (video.ended) {
      stopPictures()
      return park.finish(events, intervals)
    }
    present(events,intervals,!!archive || detectionRequested())
    if (!video.paused && !video.seeking) fileTick = requestAnimationFrame(followFile)
  }
  video.addEventListener('play', () => {
    if (!archive && mode === 'idle' && replayEnabled() && !clip) park.reset('동작 분석 대기')
    else followFile()
  })
  video.addEventListener('seeking',()=>{
    if (fileTick != null) cancelAnimationFrame(fileTick)
    fileTick = null
    stopPictures()
    if(!active && (clip || archive || mode==='done')){
      hide()
      park.replay([],Math.round(video.currentTime*1000))
    }
  })
  video.addEventListener('pause',()=>{
    stopPictures()
    if(!active && !clip && !video.seeking && !video.ended)followFile()
  })
  video.addEventListener('seeked', followFile)
  video.addEventListener('ended', followFile)
  function paintClip() {
    if (!clip) return
    present(clip.events,archive?.spans ?? spans,true)
  }
  async function replay(chosen, tactical = false) {
    stopClip(tactical)
    video.pause()
    const events = Array.isArray(chosen) ? chosen : [chosen]
    const e = {
      events,
      startMs: Math.min(...events.map((p) => p.startMs)),
      endMs: Math.max(...events.map(motionEnd))
    }
    clip = e
    get('stopClip').hidden = false
    video.currentTime = Math.max(0, (e.startMs - (tactical ? 0 : 380)) / 1000)
    video.playbackRate = tactical || events.length === 1 ? 0.5 : 1
    get('stage').scrollIntoView?.({ block: 'center' })
    try {
      await video.play()
      const loop = () => {
        if (clip !== e) return
        if (
          tactical &&
          (video.ended || video.paused || (!video.seeking && video.currentTime * 1000 >= e.endMs))
        ) {
          const ms = Math.min(e.endMs, Math.round(video.currentTime * 1000))
          stopClip(true)
          video.currentTime = ms / 1000
          const visible = visibleEvents(events, archive?.spans ?? spans, ms)
          park.replay(visible, ms)
          draw(measuredAt(visible, ms))
          return
        }
        if (video.ended || video.paused || (!video.seeking && video.currentTime * 1000 >= e.endMs + 850)) {
          stopClip()
          return
        }
        paintClip()
        clipTick = requestAnimationFrame(loop)
      }
      loop()
    } catch (err) {
      if (clip !== e) return
      stopClip()
      put('actionHint', '구간을 재생하지 못했습니다. ' + err.message)
    }
  }
  get('stopClip').onclick = stopClip
  function reset(parkMessage) {
    archive = null
    archivePark = null
    archiveEvents = []
    viewport = null
    marks = []
    stopClip()
    cancelSampling()
    waitForEnd?.()
    run++
    last = barrierMs = -1
    follow.reset()
    active = false
    intake = new FrameIntake()
    pace = null
    lastUpdate = -Infinity
    current = null
    inputTimes.reset()
    lastPitchElapsed = firstPitchElapsed = undefined
    data = emptyVision()
    mode = 'idle'
    version++
    park.reset(parkMessage)
    hide()
    updateFeed()
    updateState()
  }
  async function prepare() {
    if (!worker && !failure) load()
    return booted
  }
  function begin({ isLive, startMs, guard, rate, resume, area = null, areaMode = 'full', adaptive = false }) {
    if (!ready) return
    if (!resume) {
      reset('선수와 공 탐색 중')
      worker.postMessage({ type: 'reset', epoch: run, poseInterval: Math.max(92, rate * 56) })
    }
    viewport = area
    pace = adaptive && !isLive ? new FilePace() : null
    if (isLive) {
      const [, , width, height] = sourceRect(video, area)
      data.screen = { width, height, mode: areaMode, fps: 0, reader: 'track' }
    }
    marks = []
    active = true
    mode = 'running'
    updateFeed()
    updateState()
    let clock = new ScreenClock()
    const sampleFrame = (media, presented, source = video) => {
      if (!active || (source === video && (video.paused || video.seeking || video.readyState < 2))) return
      const previousSkipped = clock.skipped
      const ms = isLive
        ? clock.read(media, Math.round(performance.now()) - startMs, presented)
        : Math.round(media * 1000)
      if (!isLive) clock.presentation(presented)
      if (ms == null || !Number.isFinite(ms) || ms < 0 || ms <= last) return
      function miss(reason, start, count) {
        intake.miss(reason, start, ms, count)
        data.losses = intake.losses
        data.stats.dropped = intake.skipped
        version++
      }
      if (clock.skipped > previousSkipped) miss('delivery', last, clock.skipped - previousSkipped)
      if (pace) {
        const next = pace.adjust(intake, clock.skipped > previousSkipped)
        if (video.playbackRate !== next) video.playbackRate = next
      }
      last = ms
      if (intake.full(isLive, performance.now(), ms)) {
        miss('queue', ms, 1)
        return
      }
      try {
        inputTimes.add(ms)
        const dims =
          source === video ? video : { videoWidth: source.displayWidth, videoHeight: source.displayHeight }
        const rect = sourceRect(dims, viewport)
        if (isLive) {
          data.screen.width = rect[2]
          data.screen.height = rect[3]
        }
        sample.drawImage(source, ...rect, 0, 0, 960, 540)
        const blocked = guard(sample, ms)
        const image = blocked ? null : sample.getImageData(0, 0, 960, 540)
        const keep = image && detectionRequested()
        if (keep) picturesByTime.set(ms, image)
        const pixels = keep ? image.data.slice() : image?.data ?? null
        worker.postMessage(
          { type: 'frame', epoch: run, ms, blocked, pixels, pending: intake.pending },
          pixels ? [pixels.buffer] : []
        )
        intake.push()
        marks.push(ms)
        while (marks.length && ms - marks[0] > 2100) marks.shift()
        if (isLive) {
          const span = ms - marks[0]
          if (span >= 550) data.screen.fps = Math.round((1000 * (marks.length - 1)) / span)
        }
      } catch (error) {
        unavailable('영상을 읽을 수 없습니다. ' + error.message)
      }
    }
    function usePreview() {
      if (!active) return
      if (isLive) data.screen.reader = 'preview'
      clock = new ScreenClock()
      if (video.requestVideoFrameCallback) {
        const next = (_, metadata) => {
          if (!active) return
          frameRequest = video.requestVideoFrameCallback(next)
          sampleFrame(metadata.mediaTime, metadata.presentedFrames)
        }
        frameRequest = video.requestVideoFrameCallback(next)
      } else timer = setInterval(() => sampleFrame(isLive ? undefined : video.currentTime), 32)
      sampleFrame(video.currentTime)
    }
    if (isLive) {
      const fail = () => unavailable('선택한 화면을 읽을 권한이 없습니다. 화면 입력을 중단했습니다.')
      try {
        stopTrack = watchScreenTrack(
          video.srcObject?.getVideoTracks()[0],
          (frame, time) => sampleFrame(time, undefined, frame),
          usePreview,
          fail
        )
      } catch {
        fail()
        return
      }
      if (stopTrack) return
    }
    usePreview()
  }
  function pause() {
    active = false
    inputTimes.reset()
    mode = 'paused'
    intake.field = null
    park.pause()
    cancelSampling()
    updateState()
  }
  function barrier(reason) {
    if (!ready || !active) return
    inputTimes.reset()
    picturesByTime.clear()
    barrierMs = last
    intake.field = null
    follow.reset()
    park.reset('분석 보류')
    worker.postMessage({ type: 'break', epoch: run, ms: last, blocked: reason })
    current = null
    hide()
  }
  function finish() {
    active = false
    mode = 'done'
    cancelSampling()
    hide()
    updateState()
    updateFeed()
    if (!ready || !intake.pending) return null
    return new Promise((resolve) => {
      const timeout = setTimeout(
        () => unavailable('동작 분석 응답이 없습니다. 지금까지 받은 결과를 보존합니다.'),
        9000
      )
      waitForEnd = () => {
        waitForEnd = null
        clearTimeout(timeout)
        updateFeed()
        updateState()
        resolve()
      }
      worker.postMessage({ type: 'stop', epoch: run })
    })
  }
  function destroy() {
    stopPictures()
    cancelAnimationFrame(fileTick)
    park.stop()
    cancelSampling()
    worker?.terminate()
    if (workerUrl) URL.revokeObjectURL(workerUrl)
  }
  return {
    prepare,
    preview,
    refreshDetection,
    begin,
    pause,
    barrier,
    finish,
    reset,
    destroy,
    hide,
    reviewFile,
    replay,
    stopClip,
    updateFeed,
    get supported() {
      return supports && !failure
    },
    get data() {
      return data
    },
    get revision() {
      return version
    }
  }
}
