import {
  parkView,
  camera,
  paintPark,
  paintRealPark,
  paintPlay,
  paintOccupancy,
  paintDiamond,
  paintDiamondPlay,
  paintScheme,
  paintFormation
} from './park-renderer.mjs'
import { displayDelay, LiveScene, watchPlayers, previewLength, previewScene, replayScene } from './park-scene.mjs'
import { actionNames, visibleEvents } from './observations.mjs'
import { baseballTactics, createBaseballBoard, examplePlay } from './tactics.mjs'
import { stamp } from './analysis.mjs'
import { actorNames } from './park-names.mjs'

const empty = { ms: 0, people: [], ball: [] }
const get = (id) => document.getElementById(id)
const clamp = (n, min, max) => Math.max(min, Math.min(max, n))

export function motionEnabled() {
  return get('smoothMotion')?.getAttribute('aria-pressed') === 'true'
}

function viewControls(root, orbit) {
  const tools = root.querySelector('.fieldTools')
  const template = document.getElementById('parkAnglePanel')
  if (!tools || !template) return
  const panel = template.content.firstElementChild.cloneNode(true)
  const toggle = document.createElement('button')
  const id = (setting) => (root.id === 'livePark' ? setting : root.id + '-' + setting)
  panel.id = id('viewAngles')
  toggle.id = id('adjustView')
  toggle.type = 'button'
  toggle.dataset.angles = ''
  toggle.textContent = '각도'
  toggle.setAttribute('aria-controls', panel.id)
  tools.insertBefore(toggle, tools.querySelector('#enlargeField'))
  tools.after(panel)
  function show(on) {
    panel.hidden = !on
    toggle.setAttribute('aria-expanded', String(on))
  }
  show(false)
  toggle.onclick = () => show(panel.hidden)
  for (const control of panel.querySelectorAll('[data-setting]')) control.id = id(control.dataset.setting)
  const [bearing, altitude, scale] = panel.querySelectorAll('input')
  for (const slider of [bearing, altitude, scale]) {
    slider.oninput = () => orbit(+bearing.value, +altitude.value, +scale.value / 100)
  }
  panel.querySelector('button').onclick = () => orbit(0, 46, 1)
  return (view, yaw, tilt, zoom) => {
    toggle.disabled = view === 'flat'
    if (toggle.disabled) show(false)
    for (const [el, n, unit] of [
      [bearing, yaw, '도'],
      [altitude, tilt, '도'],
      [scale, zoom * 100, '%']
    ]) {
      el.value = Math.round(n)
      el.setAttribute('aria-valuetext', el.value + unit)
    }
  }
}

export function createPark(root, parkAt) {
  const canvas = root.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const controls = root.querySelectorAll('[data-viewpoint]')
  const layout = root.querySelector('[data-layout]')
  const title = root.querySelector('[data-title]')
  const ribbon = document.createElement('div')
  ribbon.className = 'parkRibbon'
  ribbon.textContent = '전광판 정보 없음'
  canvas.after(ribbon)
  const background = document.createElement('canvas')
  background.width = canvas.width
  background.height = canvas.height
  const selectView = parkView()
  let project,
    lines = true,
    current = empty,
    drag,
    lastCaption = '',
    view = root.querySelector('[data-viewpoint][aria-pressed="true"]')?.dataset.viewpoint || 'follow',
    scheme = null,
    alignment = null,
    yaw = 0,
    tilt = 46,
    zoom = 1
  const angles = new Map()
  const adjust = viewControls(root, orbit)
  adjust?.(view, yaw, tilt, zoom)
  root.dataset.camera = view
  function render(frame, changed = false) {
    const caption = frame === empty ? undefined : parkAt?.(frame.ms)
    const text = caption ? '전광판  ' + caption.text : ''
    const same = text === lastCaption
    if (!same) {
      ribbon.textContent = text || '전광판 정보 없음'
      ribbon.classList.toggle('occupied', Boolean(caption?.bases))
      lastCaption = text
    }
    const wasBlank = !(current.people.length || current.ball.length)
    current = frame
    const flat = view === 'flat'
    const real = view === 'real'
    const names = actorNames(frame, () => caption?.names)
    const scene = real
      ? paintRealPark(canvas, frame, { orbit: { yaw, tilt, zoom }, changed, lines, names, bases: caption?.bases })
      : frame
    const lens = real ? null : selectView(scene, view, changed, yaw, tilt, zoom)
    if (lens) {
      const blank = !(scene.people.length || scene.ball.length)
      if (lens.next !== project) {
        project = lens.next
        const paintGround = flat ? paintDiamond : paintPark
        paintGround(background.getContext('2d'), project)
      } else if (same && blank && wasBlank) return
      ctx.drawImage(background, 0, 0)
      if (scheme) paintScheme(ctx, project, scheme)
      if (alignment) paintFormation(ctx, project, alignment)
      paintOccupancy(ctx, project, caption?.bases)
      const draw = flat ? paintDiamondPlay : paintPlay
      if (!blank) draw(ctx, project, scene, names, { lines })
    }
    const { bag, detail, plate } = lens ?? {}
    const outgoing = scene.ball.at(-1)?.layout === 'contact'
    const placement = scene.ball.at(-1)?.layout ?? scene.people.find((p) => p.layout)?.layout
    const runner = scene.people.some((p) => p.fromBatter)
    const approaching = scene.people.some((p) => p.approaching)
    const sides = [
      scene.people.some((p) => p.squad === 'attack') && '주황 공격',
      scene.people.some((p) => p.squad === 'defense') && '민트 수비'
    ]
      .filter(Boolean)
      .join(' · ')
    const guided = scene.ball.at(-1)?.guide
    const bunt = scene.people.some((p) => p.bunt)
    const returned = placement?.startsWith('return')
    const slide = scene.people.some((p) => p.seated > 0.1)
      ? '발부터 슬라이딩 추정'
      : scene.people.some((p) => p.dive)
        ? '헤드퍼스트 추정'
        : ''
    const hiddenBase = scene.people.some((p) => p.hiddenBase)
    const first = scene.people.find((p) => p.role === 'baseUmpire')
    const name = first
      ? '1루심 추정 · ' + (first.gesture ? first.gesture + ' · ' : '') + '위치 고정'
      : detail && (slide || hiddenBase)
        ? bag + '루 · ' + (hiddenBase ? '베이스 가림' : slide)
        : returned
          ? '홈 송구 후보 · 깊이 추정'
          : bunt
            ? '번트 자세 · 각도 추정'
            : guided
              ? '존 기준 · 위치 추정'
              : outgoing
                ? '타구 후보 · 깊이 추정'
                : sides
                  ? sides + ' 추정'
                  : runner
                    ? '주황색 · 타자 주루 추정'
                    : bag != null
                      ? ['홈', '1루', '2루', '3루'][bag] + ' 확대 · 구장 맞춤'
                      : placement === 'diamond'
                        ? '구장 맞춤'
                        : placement === 'relative'
                          ? '상대 위치'
                          : plate
                            ? '투구 확대'
                            : ''
    if (layout.textContent !== name) layout.textContent = name
    const label =
      (flat ? '2D 야구장 바닥 위치 · ' : real ? '리얼 3D 야구장 추정 위치 · ' : '3D 야구장 추정 위치 · ') +
      (first ? '인물 ' : '선수 ') +
      scene.people.length +
      '명 · ' +
      (scene.ball.length ? '공 표시' : '공 미확인') +
      (bag != null || sides || outgoing || guided || bunt || returned || first ? ' · ' + name : '') +
      (approaching ? ' · 주루선 접근 추정' : '') +
      (runner ? ' · 타자 주루 추정' : '') +
      (names ? ' · 자막 ' + Object.values(names).join(' · ') : '') +
      scene.people
        .filter((p) => p.number)
        .map((p) => ' · 등번호 #' + p.number)
        .join('') +
      (text ? ' · ' + text : '')
    if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label)
  }
  function orbit(x, y, scale = zoom) {
    yaw = clamp(x, -45, 45)
    tilt = clamp(y, 25, 73)
    zoom = clamp(scale, 0.75, 1.8)
    adjust?.(view, yaw, tilt, zoom)
    render(current, true)
  }
  for (const b of controls)
    b.onclick = () => {
      if (view !== 'flat') angles.set(view, [yaw, tilt, zoom])
      view = b.dataset.viewpoint
      root.dataset.camera = view
      const flat = view === 'flat'
      if (title) title.textContent = flat ? '2D 야구장' : view === 'real' ? '리얼 3D 야구장' : '3D 야구장'
      for (const button of controls)
        button.setAttribute(
          'aria-pressed',
          String(button === b || (button.dataset.viewpoint === 'all' && ['infield', 'pitch'].includes(view)))
        )
      drag = null
      orbit(...(angles.get(view) ?? [0, 46, 1]))
    }
  canvas.onpointerdown = (e) => {
    if (view === 'flat' || !e.isPrimary || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, tilt }
  }
  canvas.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const ratio = 130 / Math.max(1, canvas.clientWidth)
    orbit(drag.yaw + ratio * (e.clientX - drag.x), drag.tilt + ratio * (e.clientY - drag.y))
  }
  canvas.onlostpointercapture =
    canvas.onpointerup =
    canvas.onpointercancel =
      (e) => {
        if (drag?.id === e.pointerId) drag = null
      }
  canvas.onkeydown = (e) => {
    if (view === 'flat' || e.altKey || e.ctrlKey || e.metaKey) return
    const move = {
      ArrowLeft: [-7, 0],
      ArrowRight: [7, 0],
      ArrowDown: [0, -6],
      ArrowUp: [0, 6],
      Home: [-yaw, 46 - tilt]
    }[e.key]
    if (!move) return
    e.preventDefault()
    orbit(yaw + move[0], tilt + move[1], e.key === 'Home' ? 1 : zoom)
  }
  return {
    render,
    scheme(kind, field = null) {
      if (scheme === kind && alignment === field) return
      scheme = kind
      alignment = field
      render(current, true)
    },
    lines(show) {
      lines = show
      render(current, true)
    }
  }
}

export function createLivePark(parkAt, media = {}) {
  const park = createPark(get('livePark'), (ms) => (sample?.example ? undefined : parkAt?.(ms)))
  const toggle = get('smoothMotion')
  const smooth = !globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  const live = new LiveScene({ smooth })
  const mini = media.miniFrame && watchPlayers()
  const watching = media.watching ?? (() => true)
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(smooth))
    toggle.onclick = () => {
      const on = !motionEnabled()
      toggle.setAttribute('aria-pressed', String(on))
      live.setMotion(on)
      mini?.reset()
    }
  }
  const state = get('parkState'),
    play = get('parkPlay'),
    clock = get('parkClock')
  const guide = get('parkGuide'),
    original = guide.textContent
  let guideText = original
  function updateGuide() {
    const detail =
      guide.closest('.park').dataset.camera === 'flat' ? '위에서 본 바닥 위치 · 점선 원은 추정 위치' : guideText
    if (guide.textContent !== detail) guide.textContent = detail
  }
  for (const button of guide.closest('.park').querySelectorAll('[data-viewpoint]'))
    button.addEventListener('click', updateGuide)
  let tick = null,
    liveTick = null,
    liveAt = 0,
    sample = null,
    resume = null,
    intervals
  const book = createBaseballBoard({
    redraw: park.lines,
    compare(card) {
      pausePreview()
      if (sample) play.textContent = resume != null ? '계속' : sample.label
      if (!card.example) media.pause?.()
      const frames = card.example ? previewScene : makeSample(card).scene
      const all = card.steps.map((step) => frames(step.ms))
      const plate =
        !card.example && card.events.every((e) => ['pitch', 'bunt', 'swing', 'return'].includes(e.kind))
      let project = camera({ plate, infield: !plate, yaw: plate ? 0 : -12 })
      const visible = (p) => {
        const [x, y] = project(p.x, p.y ?? 0, p.z)
        return x > 5 && x < 435 && y > 8 && y < 298
      }
      if (!card.example && all.some((s) => s.people.some((p) => !visible(p)) || s.ball.some((p) => !visible(p))))
        project = camera()
      const bg = document.createElement('canvas')
      bg.width = 880
      bg.height = 600
      paintPark(bg.getContext('2d'), project)
      return (canvas, ms) => {
        const ctx = canvas.getContext('2d')
        const frame = all.find((f) => f.ms === ms)
        ctx.drawImage(bg, 0, 0)
        const caption = card.example ? null : parkAt?.(ms)
        paintOccupancy(ctx, project, caption?.bases)
        paintPlay(
          ctx,
          project,
          frame,
          actorNames(frame, () => caption?.names),
          { lines: !get('fieldGuide').hidden }
        )
      }
    },
    jump(card, ms) {
      pausePreview()
      book.update(card)
      if (!card.example && media.jump?.(card, ms)) return
      if (!card.example) sample = makeSample(card)
      if (!sample) return
      resume = ms >= sample.end ? null : ms
      play.hidden = false
      play.textContent = resume != null ? '계속' : sample.label
      show(sample.scene(ms), sample.name, true)
    },
    play(card) {
      pausePreview()
      if (!card.example && media.play?.(card)) return
      if (!card.example) sample = makeSample(card)
      if (!sample) return
      resume = null
      play.hidden = false
      play.click()
    }
  })
  function makeSample(card) {
    return {
      start: card.start,
      end: card.end,
      speed: 0.5,
      scene: (ms, smooth = false) => replayScene(visibleEvents(card.events, intervals, ms), ms, { smooth }),
      name: '전술 장면 · 0.5배속',
      label: '장면 재생'
    }
  }
  function pausePreview() {
    if (tick != null) cancelAnimationFrame(tick)
    tick = null
    play.dataset.playing = 'false'
  }
  function show(scene, message, timed = false, delayed = false) {
    park.render(scene)
    if (delayed) {
      media.liveFrame?.(scene)
      media.miniFrame?.(watching() ? mini.at(scene.ms, scene) : null)
    }
    if (!delayed) book.paint(scene.ms, !sample)
    const note = scene.smooth
      ? '점선 원은 추정 위치 · ' + (delayed ? '약 ' + displayDelay / 1000 + '초 지연 · ' : '') + '드래그로 회전'
      : delayed
        ? '위치·높이 추정 · 약 ' + displayDelay / 1000 + '초 지연 · 드래그로 회전'
        : original
    guideText = note
    updateGuide()
    if (scene.people.some((p) => p.moundStep != null)) message = actionNames.moundMotion
    if (state.textContent !== message) state.textContent = message
    clock.hidden = !timed
    if (timed) clock.textContent = stamp(scene.ms).slice(0, -1)
  }
  function stop(keep = false) {
    stopLiveDrawing()
    media.liveFrame?.(null)
    mini?.reset()
    media.miniFrame?.(null)
    liveAt = 0
    pausePreview()
    sample = resume = null
    play.hidden = true
    if (!keep) book.load([])
  }
  function reset(message) {
    stop()
    live.reset()
    if (message) return show(empty, message)
    sample = {
      start: 0,
      end: previewLength,
      speed: 0.8,
      scene: previewScene,
      example: true,
      name: '가상 예시',
      label: '예시 재생'
    }
    play.hidden = false
    play.textContent = sample.label
    book.load([examplePlay(previewLength)])
    show(previewScene(4540), '가상 예시 · 1루 송구')
  }
  play.onclick = () => {
    if (!sample) return
    if (tick != null) {
      cancelAnimationFrame(tick)
      tick = null
      if (resume != null) show(sample.scene(resume), sample.name)
      play.textContent = '계속'
      play.dataset.playing = 'false'
      return
    }
    const origin = performance.now(),
      start = resume ?? sample.start
    const step = () => {
      const now = Math.min(sample.end, Math.round(start + (performance.now() - origin) * sample.speed))
      show(sample.scene(now, motionEnabled() && now < sample.end), sample.name)
      if (now < sample.end) {
        resume = now
        tick = requestAnimationFrame(step)
      } else {
        tick = resume = null
        play.dataset.playing = 'false'
        play.textContent = sample.label
      }
    }
    play.textContent = '일시정지'
    play.dataset.playing = 'true'
    step()
  }
  function finish(events, spans) {
    reset('분석 종료')
    intervals = spans
    const cards = baseballTactics(events, spans)
    const card = cards.at(-1)
    if (!card) return
    book.load(cards)
    const at = Math.max(...card.events.map((e) => e.ball.at(-1)?.ms ?? e.player.at(-1)?.ms ?? e.ms))
    sample = makeSample(card)
    play.hidden = false
    play.textContent = sample.label
    show(sample.scene(at), '최근 장면 · ' + stamp(at).slice(0, -1))
  }
  function stopLiveDrawing() {
    if (liveTick != null) cancelAnimationFrame(liveTick)
    liveTick = null
  }
  function observe(result) {
    stopLiveDrawing()
    const scene = live.update(result, liveAt)
    const blocked = result.view === 'blocked' || result.view === 'other'
    const evidence = scene.smooth
      ? { ...scene, people: scene.people.filter((p) => !p.fading), ball: scene.ball.filter((p) => !p.estimated) }
      : scene
    book.observe(evidence, blocked)
    if (mini) {
      if (watching()) mini.observe(result, live.smooth)
      else mini.reset()
    }
    if (blocked) {
      liveAt = 0
      return show(scene, '분석 보류', true, true)
    }
    const label = evidence.people.length ? '선수 후보 ' + evidence.people.length + '명' : ''
    const message = [label, evidence.ball.length && '공 추적'].filter(Boolean).join(' · ') || '선수와 공 탐색 중'
    const origin = performance.now()
    liveAt = scene.ms
    show(scene, message, true, true)
    // Only render inside the existing 300 ms look-ahead. Detection and the
    // ledger still run on worker messages, never on synthesised frames.
    const limit = result.ms - displayDelay * 0.5
    const rate = media.rate?.() || 1
    const main = live.frames.length > 1
    let miniAt = liveAt
    function advance(wall) {
      liveTick = null
      const next = Math.min(limit, Math.round(result.ms - displayDelay + Math.max(0, wall - origin) * rate))
      // Never advance liveAt, live.present or the desk on a mini-only tick.
      if (!main) {
        if (!mini.recovering || !watching()) return
        if (next > miniAt) {
          miniAt = next
          media.miniFrame(mini.at(next))
        }
      } else if (next > liveAt) {
        liveAt = next
        show(live.present(next), message, true, true)
      }
      if (next < limit) liveTick = requestAnimationFrame(advance)
    }
    if (liveAt < limit && (main || (mini?.recovering && watching()))) liveTick = requestAnimationFrame(advance)
  }
  function replay(events, ms, moving = false) {
    stopLiveDrawing()
    if (sample) stop(true)
    show(replayScene(events, ms, { smooth: moving && motionEnabled() }), '구간 다시보기', true)
  }
  reset()
  return {
    reset,
    observe,
    finish,
    replay,
    stop,
    pause() {
      stopLiveDrawing()
      const frame = live.frames.at(-1)
      if (frame && live.smooth) {
        const still = live.at(frame.ms, false)
        show(still, '일시정지', true)
        media.liveFrame?.(still)
        media.miniFrame?.(watching() ? mini.at(still.ms, still) : null)
      } else state.textContent = '일시정지'
      mini?.reset()
    }
  }
}
