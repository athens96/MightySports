// The conversation can pause between observations. The compact broadcast view
// stays mounted and describes only the current picture, never the last verdict.
import { publicWait, rowNames, tacticRead, undecided, waitingLine } from './watch-lines.mjs'

const names = { flat: '2D', tilt: '3D', follow: '근접', real: '리얼 3D' }
const sports = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }
const outlines = {
  soccer:
    '<rect x="9" y="6" width="142" height="88"/><path d="M80 6v88M9 24h22v52H9m142-52h-22v52h22"/><circle cx="80" cy="50" r="13"/>',
  basketball:
    '<rect x="5" y="10" width="150" height="80"/><path d="M80 10v80M5 38h32v24H5m150-24h-32v24h32M5 15h9a35 35 0 0 1 0 70H5m150 0h-9a35 35 0 0 1 0-70h9"/><circle cx="80" cy="50" r="9"/>',
  tennis:
    '<rect x="9" y="17" width="142" height="66"/><path d="M9 25h142M9 75h142M80 13v74M42 25v50M118 25v50M42 50h76"/>',
  baseball: '<path d="M80 93 9 35 Q80 -19 151 35ZM80 93 49 62 80 31 111 62Z"/><circle cx="80" cy="62" r="5"/>'
}

export const briefMarkup = `
  <div id="watchBrief" hidden role="group" aria-label="지금 경기 해설">
    <div class="sv-read" data-read="now">
      <span class="sv-read-name" id="watchBriefNowName">${rowNames.now}</span>
      <div class="sv-read-body">
        <div class="sv-row sv-kicker"><strong id="watchBriefTitle"></strong><span id="watchBriefDetail" hidden></span></div>
        <p id="watchBriefLine" class="sv-latest"></p>
      </div>
    </div>
    <div class="sv-read" data-read="next" id="watchBriefNext" hidden>
      <span class="sv-read-name">${rowNames.next}</span>
      <p id="watchBriefAngle" class="sv-read-body"></p>
    </div>
  </div>`

export const miniMarkup = `
  <div id="watchMini" role="group" aria-label="미니 경기장" hidden>
    <div id="watchViews" role="group" aria-label="미니 경기장 시점">
      <button type="button" data-watch-view="flat" aria-pressed="true" title="선수 배치와 최근 이동 경로">2D</button>
      <button type="button" data-watch-view="tilt" aria-pressed="false" title="입체 경기장">3D</button>
      <button type="button" data-watch-view="follow" aria-pressed="false" title="공과 주변 선수 따라가기">근접</button>
      <button type="button" data-watch-view="real" aria-pressed="false" aria-label="리얼 3D" title="리얼 3D · 공과 주변 선수를 중계 시점으로 보기">리얼<span> 3D</span></button>
    </div>
    <div id="watchMap" hidden>
      <div id="watchMapDirection" hidden></div>
      <canvas id="watchCanvas" width="456" height="296" aria-label="현재 선수 위치와 최근 공 이동"></canvas>
      <canvas id="watchScene" width="684" height="444" aria-label="입체 경기장" hidden></canvas>
      <div id="watchMapCaption"></div>
    </div>
    <div id="watchMiniWait" hidden>
      <svg id="watchEmpty" viewBox="0 0 160 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"></svg>
      <span id="watchMiniState"></span>
    </div>
  </div>`

function inBounds(point, size) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    point.every((v, i) => Number.isFinite(v) && v >= 0 && v <= size?.[i])
  )
}

// What the analyser can see. This stays out of the commentary unless the
// viewer turns it on in the layout settings.
function detection(cue) {
  const board = cue.board
  const players = board?.players?.filter((p) => !p.estimated && !p.outside).length || 0
  // An airborne ball can have a valid image detection but a ground
  // projection far beyond the court. Never call that a confirmed position.
  const onField = !board?.screen && inBounds(board?.ball, board?.size)
  const inPicture = inBounds(cue.point, [1, 1]) || (board?.screen && inBounds(board.ball, board.size))
  const ball = onField ? '공 위치 추정' : inPicture && !board?.ballEstimated ? '영상 속 공 후보' : ''
  return [players && '선수 ' + players + '명', ball].filter(Boolean).join(' · ')
}

// `read` is the held two-line reading. `past` and `steps` are commentary, so
// they are always shown; `status` only describes the detection.
function reading(cue, sport, level, end, read) {
  if (end) return { title: end, line: '앞선 장면으로 이동하면 그 시점의 전술을 다시 볼 수 있어요.', ended: true }
  const idle = { line: waitingLine, idle: true }
  if (cue.wait && !cue.soft && !read) return { ...idle, status: [cue.wait, cue.waitDetail].filter(Boolean).join(' · ') }
  if (level === 'key') return { ...idle, status: '핵심만' }
  const story = sport === 'soccer' && cue.playStory
  // A loose ball has no confirmed attacking side. Avoid attributing it to the
  // default focus team.
  const loose = sport === 'basketball' && cue.soft && /공을 잡은 선수/.test(cue.wait || '')
  const summary = cue.situation || cue.state
  const past = ('직전 장면 ' + (cue.readAt || '')).trim()
  const status = [(story?.previous || cue.lapsed) && past, !story && !loose && (summary || cue.wait), detection(cue)]
    .filter(Boolean)
    .join(' · ')
  if (!read) return { ...idle, status }
  const name = cue.sides?.find((s) => s.id === read.side)?.name
  return {
    title: [name, read.title].filter(Boolean).join(' · '),
    line: read.now,
    next: read.next,
    note: story?.previous
      ? past
      : story?.steps?.join(' → ') || (story?.style ? story.style + ' 유사' : ''),
    status
  }
}

export function secondLine(story, main) {
  if (!story || !main) return ''
  for (const [key, label] of [
    ['good', '좋은 점'],
    ['caution', '주의할 점']
  ]) {
    const line = story[key]
    if (line && !main.includes(line) && main.length + line.length <= 115) return label + ' · ' + line
  }
  return ''
}

// Keep a short, explicitly dated reading across detector flicker. The source
// cue, its event clock and the live mini-pitch are never advanced by a still.
export function readingFrame(cue, previous, playing, level) {
  if (
    cue.sport !== 'soccer' ||
    !['all', 'play'].includes(level) ||
    cue.obscured ||
    (cue.wait && !cue.soft) ||
    cue.reviewPeriod ||
    cue.scene == null
  )
    return
  const fresh = cue.playStory?.shape
  if (!fresh && !cue.wait && !cue.inconclusive) return
  const prior = previous?.frame
  const age = cue.t - prior?.t
  const same =
    playing &&
    prior &&
    age >= 0 &&
    prior.scene === cue.scene &&
    prior.period === cue.period &&
    prior.revision === cue.revision
  if (!fresh && undecided(cue)) return
  const urgent =
    fresh && (cue.playStory.threat || cue.playStory.motion) && previous?.story.title !== cue.playStory.title
  if (same && !urgent && age < (fresh ? 3.8 : 4.4)) {
    // If the chosen pair changes, finish the sentence against its original
    // still. The HUD and desk both distinguish that still from the live feed.
    const now = cue.playStory
    const then = prior.playStory
    const sameReading =
      fresh &&
      now.side === then.side &&
      now.screen === then.screen &&
      now.title === then.title &&
      now.lead === then.lead &&
      now.good === then.good &&
      now.caution === then.caution
    const stillHere =
      sameReading &&
      ((now.collective && then.collective) ||
        (now.ids?.length === then.ids?.length && then.ids?.every((id) => now.ids.includes(id))))
    if (stillHere) return previous.story.previous ? { frame: cue, story: now } : { ...previous, lapsed: false }

    // Confirm a new shape across successive observations before changing the
    // live label. Let the earlier sentence finish against its original still.
    const story = previous.story.previous ? previous.story : { ...then, previous: true }
    // Remembered so the same shape can carry on, but not shown meanwhile.
    if (!fresh) return { frame: prior, story, lapsed: true }
    const at = cue.at ?? cue.t
    const last = previous.candidate
    const continuing =
      last &&
      at >= last.at &&
      at - last.at <= 0.4 &&
      now.title === last.title &&
      now.side === last.side &&
      now.screen === last.screen &&
      now.lead === last.lead
    const since = continuing ? last.since : at
    const candidate = { at, since, title: now.title, side: now.side, screen: now.screen, lead: now.lead }
    const current = at - since >= 0.48
    if (current && (sameReading || age >= 2.6)) return { frame: cue, story: now }
    return { frame: prior, story, candidate, live: current ? now : undefined }
  }
  if (fresh) return { frame: cue, story: cue.playStory }
}

export function liveBrief($, text, visible, cue, sport, level, end, { read = tacticRead(cue, sport), status = false } = {}) {
  const el = $('Brief')
  el.hidden = !visible
  const view = visible ? reading(cue, sport, level, end, read) : {}
  $('BriefDetail').classList?.toggle('sv-past-reading', visible && !!cue.playStory?.previous)
  $('BriefDetail').hidden = !(view.note || (status && view.status))
  $('BriefNowName').hidden = !!(view.idle || view.ended)
  $('BriefNext').hidden = !view.next
  text('BriefTitle', view.title || '')
  text('BriefDetail', view.note || view.status || '')
  text('BriefLine', view.line || '')
  text('BriefAngle', view.next || '')
}

// The waiting state stays readable. Borrow the released scenery once, never
// the composited scene. Neither repeated paints nor a stalled clock extend it.
function parkWait(empty) {
  const win = empty.ownerDocument.defaultView
  const limit = 320
  let last, previousMs, floor, timer
  function reset() {
    last = null
    if (!floor) return
    win.clearTimeout(timer)
    floor.remove()
    floor = null
  }
  return {
    reset,
    display(sample, observed) {
      if (!sample) return reset()
      const now = win.performance.now()
      if (observed) {
        reset()
        last = { ...sample, now }
        previousMs = sample.ms
        return
      }
      if (!last || sample.source !== last.source || sample.mode !== last.mode ||
          sample.shot !== last.shot || sample.scene !== last.scene ||
          sample.ms < previousMs) return reset()
      const age = Math.max(sample.ms - last.ms, now - last.now)
      if (age >= limit) return reset()
      previousMs = sample.ms
      if (floor) return
      if (!sample.floor || sample.ms === last.ms) return reset()
      floor = sample.floor
      floor.setAttribute('aria-hidden', 'true')
      empty.append(floor)
      timer = win.setTimeout(reset, limit - age)
    }
  }
}

export function miniControls($, text, sport, refresh, initial = 'flat') {
  const frame = $('Mini'),
    views = $('Views'),
    map = $('Map')
  const buttons = [...views.querySelectorAll('button')]
  const park = sport === 'baseball' && parkWait($('MiniWait'))
  let camera = initial
  let automatic = sport === 'soccer'
  const flat = buttons.find(b => b.dataset.watchView === 'flat')
  const title = flat.title
  const follow = buttons.find(b => b.dataset.watchView === 'follow')
  const followTitle = follow.title
  let reviewCamera
  function select(mode) {
    frame.dataset.camera = mode
    flat.title = !reviewCamera && automatic ? '한쪽에 모이면 자동 확대 · 눌러서 경기장 전체 보기' : title
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.watchView === mode))
  }
  select(camera)
  $('Empty').innerHTML = outlines[sport] || ''
  for (const button of buttons)
    button.onclick = () => {
      const mode = button.dataset.watchView
      if (reviewCamera) {
        if (mode === reviewCamera) return
        reviewCamera = mode
      } else {
        if (mode === camera && !automatic) return
        automatic = false
        camera = mode
      }
      select(mode)
      refresh()
    }
  return {
    // Keep the live camera and its automatic crop intact during slow motion.
    slowView(active) {
      if (active !== !!reviewCamera) {
        reviewCamera = active ? camera : undefined
        views.toggleAttribute('data-slow', active)
        views.setAttribute('aria-label', active ? '0.5배속 복기 시점 · 종료하면 원래 시점으로 복귀' : '미니 경기장 시점')
        follow.title = active ? '이 작전만 근접 보기 · 종료하면 원래 시점으로 복귀' : followTitle
        select(camera)
      }
      return reviewCamera ?? camera
    },
    get automatic() { return automatic },
    get camera() {
      return camera
    },
    resetPark() { if (park) park.reset() },
    display(visible, showing, wait, native = '', cropped = false, status = false, sample) {
      const set = (node, hidden) => {
        if (node.hidden !== hidden) node.hidden = hidden
      }
      set(frame, !visible)
      set(map, !visible || !showing)
      const empty = $('MiniWait')
      set(empty, !visible || showing)
      text('MiniState', empty.hidden ? '' : (status && wait) || publicWait(wait))
      if (park) park.display(visible && (native || !showing) && sample, !!native)
      const canvas = $('Scene')
      const image = native && canvas.dataset.imageSpace === 'true'
      const mode = showing ? image ? 'flat' : native || (cropped ? 'follow' : 'flat') : 'waiting'
      if (frame.dataset.rendering !== mode) frame.dataset.rendering = mode
      if (native) {
        const label = sports[sport] + ' · ' + (image ? '화면 기준 2D 위치' : names[mode] + ' 경기장')
        if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label)
      }
      set($('Canvas'), !!native)
      set(canvas, !native)
    }
  }
}
