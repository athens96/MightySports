import { clock, courtShapes } from './court-schema.mjs'
import { presets } from './court-plan.mjs'
import { clamp } from './court-math.mjs'
import { broadcastAngles } from './court-camera.mjs'

const modes = ['flat', 'tilt', 'follow', 'real']
const work = { now: 'tactics', edit: 'plan', players: 'players', review: 'review' }
const set = (node, text) => {
  if (node.textContent !== text) node.textContent = text
}
const pressed = (el, on) => {
  const value = String(on)
  if (el.getAttribute('aria-pressed') !== value) el.setAttribute('aria-pressed', value)
}

export function courtDesk({ doc, s, sport, act, pause, refresh, render, layout, sync, resize }) {
  const $ = (id) => doc.getElementById(id)
  const name = courtShapes[sport].label
  const body = doc.querySelector('main')
  const coachTabs = doc.querySelectorAll('[data-coach]')
  const court = $('court')
  const attrs = { bearing: $('bearing'), altitude: $('altitude'), zoom: $('fieldScale') }
  const preset = broadcastAngles(sport)
  let realAngles = false
  let saved = {}
  function loadAngles(values = {}) {
    for (const [key, input] of Object.entries(attrs)) input.value = values[key] ?? input.defaultValue
  }
  let drag,
    suppressTap = false
  function angles(show) {
    $('viewAngles').hidden = !show
    $('adjustView').setAttribute('aria-expanded', String(show))
  }
  let screen = false
  function display() {
    const flat = s.camera === 'flat'
    const real = s.camera === 'real'
    if (real !== realAngles) {
      saved[realAngles] = view()
      realAngles = real
      loadAngles(saved[real] ?? (real ? preset : {}))
      drag = null
    }
    for (const key of modes) pressed($(key), s.camera === key)
    pressed($('coachMapMode'), flat)
    pressed($('coach3dMode'), !flat)
    $('adjustView').disabled = flat || screen
    if (flat || screen) angles(false)
    if (screen) {
      set($('fieldTitle'), s.camera === 'follow' ? '화면 추적 · 근접' : '화면 추적 · 2D')
      court.classList.remove('orbit')
      set(
        $('fieldHint'),
        real
          ? '영상 안의 위치입니다. 코트가 확인되면 방송 시점으로 돌아옵니다.'
          : s.camera === 'tilt' && s.history?.record.config.autoCourt
            ? '코트가 확인되면 3D로 돌아옵니다.'
            : '영상 안의 위치입니다. 선수를 선택하거나 근접으로 따라가세요.'
      )
      return
    }
    set($('fieldTitle'), (flat ? '2D ' : real ? '리얼 3D ' : '3D ') + name + ' 코트')
    court.classList.toggle('orbit', !flat && !s.pick)
    set(
      $('fieldHint'),
      s.pick
        ? '코트 위에서 실제 위치를 선택하세요.'
        : flat
          ? '선수를 선택하면 이동과 개인 기록을 볼 수 있습니다.'
          : real
            ? (sport === 'tennis' ? '베이스라인' : '사이드라인') + ' 방송 시점 · 드래그로 회전 · 자세와 높이는 추정값'
            : s.camera === 'follow'
              ? '선택한 선수 또는 공을 따라갑니다. 드래그하면 시점이 회전합니다.'
              : '드래그 또는 방향키로 회전 · 자세와 높이는 추정값'
    )
  }
  const view = () => ({
    camera: s.camera,
    bearing: +attrs.bearing.value,
    altitude: +attrs.altitude.value,
    zoom: +attrs.zoom.value
  })
  function changeCamera(camera) {
    if (!modes.includes(camera)) return
    s.camera = camera
    display()
    render()
  }
  for (const key of modes) $(key).onclick = () => changeCamera(key)
  $('coachMapMode').onclick = () => changeCamera('flat')
  $('coach3dMode').onclick = () => changeCamera('tilt')
  $('adjustView').onclick = () => angles($('viewAngles').hidden)
  for (const input of Object.values(attrs)) input.oninput = () => render()
  $('resetAngle').onclick = () => {
    loadAngles(realAngles ? preset : {})
    render()
  }
  function orbit(yaw, elevation) {
    attrs.bearing.value = String(Math.round(((yaw + 180 + 3600) % 360) - 180))
    attrs.altitude.value = String(Math.round(clamp(elevation, 18, 68)))
    render()
  }
  court.onpointerdown = (e) => {
    suppressTap = false
    if (e.button !== 0 || screen || s.camera === 'flat' || s.pick || e.isPrimary === false) return
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, ...view() }
    court.setPointerCapture?.(e.pointerId)
  }
  court.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!suppressTap && Math.hypot(dx, dy) < 5) return
    suppressTap = true
    const size = Math.max(240, court.clientWidth)
    orbit(drag.bearing - (dx * 182) / size, drag.altitude + (dy * 116) / size)
  }
  court.onlostpointercapture =
    court.onpointerup =
    court.onpointercancel =
      (e) => {
        if (drag?.id === e.pointerId) drag = null
      }
  court.onkeydown = (e) => {
    if (screen || s.camera === 'flat' || s.pick || e.ctrlKey || e.altKey || e.metaKey) return
    const delta = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 3], ArrowDown: [0, -3] }[e.key]
    if (!delta) return
    e.preventDefault()
    orbit(+attrs.bearing.value + delta[0], +attrs.altitude.value + delta[1])
  }
  function setWide(enabled) {
    $('reviewColumns').classList.toggle('fieldLarge', enabled)
    $('review').classList.toggle('wide', enabled)
    pressed($('wide'), enabled)
  }
  $('wide').onclick = () => {
    setWide(!$('reviewColumns').classList.contains('fieldLarge'))
    resize()
    render()
  }
  let previous
  function initialise({ camera, coach, tab } = {}) {
    s.camera = modes.includes(camera) ? camera : 'tilt'
    s.coach = false
    previous = null
    angles(false)
    saved = {}
    realAngles = false
    loadAngles()
    setWide(false)
    if (coach) {
      toggle(true, tab)
      if (modes.includes(camera)) s.camera = camera
    }
    reflect()
  }
  function toggle(open, tab = 'now') {
    if (open) {
      previous = {
        camera: s.camera,
        hideVideo: s.hideVideo,
        panel: s.panel,
        wide: $('review').classList.contains('wide')
      }
      s.camera = 'flat'
      s.hideVideo = true
      s.panel = Object.hasOwn(work, tab) ? work[tab] : 'tactics'
      setWide(false)
    } else if (previous) {
      s.camera = previous.camera
      s.hideVideo = previous.hideVideo
      s.panel = previous.panel
      setWide(previous.wide)
    }
    s.coach = open
    s.pick = null
    s.compare = false
  }
  function reflect() {
    const open = s.coach
    body.classList.toggle('coaching', open)
    set($('heading'), name + (open ? ' 전술 계획판' : ' 중계 동작 분석'))
    // A single set of team controls follows the view without resetting the selection.
    const status = $('coachHeadline')
    const anchor = open ? $('reviewColumns') : $('fieldHint')
    if (status.nextElementSibling !== anchor) anchor.before(status)
    $('coachBar').hidden = $('coachScore').hidden = !open
    $('sampleBadge').hidden = open
    $('coachToggle').setAttribute('aria-expanded', String(open))
    set($('coachLabel'), open ? '분석 화면' : '전술 계획판')
    for (const tab of coachTabs) pressed(tab, work[tab.dataset.coach] === s.panel)
    display()
  }
  $('coachToggle').onclick = () => {
    if (!s.history) return
    if (s.coach) pause()
    toggle(!s.coach)
    layout()
    refresh()
    sync()
  }
  for (const button of coachTabs)
    button.onclick = () => {
      const panel = work[button.dataset.coach]
      if (panel === 'plan') s.camera = 'flat'
      doc.querySelector('[data-panel="' + panel + '"]').click()
    }
  function update() {
    reflect()
    const ready = s.history.record.frames.length > 0
    $('coachToggle').disabled = $('report').disabled = !ready
    const d = s.history.record
    pressed($('movieExample'), !!s.scene?.credit)
    const drill = d.source === 'demo',
      pair = d.config.match === 'doubles'
    pressed($('practice'), drill && !pair)
    pressed($('pairPractice'), drill && pair)
    if (s.coach) {
      const p = s.report.plan
      set($('coachPlanName'), presets[sport][p.config.preset].name)
      set($('coachVerdict'), p.ready ? Math.round(p.ready * p.score) + ' / ' + p.ready + ' 달성' : '평가 중')
    }
  }
  return {
    view,
    initialise,
    update,
    screenSpace(value) {
      if (screen === value) return
      screen=value
      drag=null
      display()
    },
    ignoreTap() {
      const skip = suppressTap
      suppressTap = false
      return skip
    }
  }
}

// Only scenes known within the selected range are addressable. Browsing
// pins the index while the evidence and report stay at their own clock.
export function replayMenu(doc, s, act, list) {
  const $ = (id) => doc.getElementById(id)
  const scenes = list.filter((e) => e.verdict !== 'reject').reverse()
  const selected = scenes.findIndex((e) => e.key === s.eventKey)
  const k = selected < 0 ? scenes.length - 1 : selected
  const current = scenes[k]
  const disabled = !!s.job || !current
  const select = $('tacticSelect')
  const start = Math.max(0, Math.min(k - 80, scenes.length - 160))
  const preview = scenes.slice(start, start + 160)
  function syncOptions() {
    if (
      current &&
      (select.childElementCount !== preview.length || preview.some((e, i) => select.options[i]?.value !== e.key))
    ) {
      select.replaceChildren(
        ...preview.map((e) => {
          const option = doc.createElement('option')
          option.value = e.key
          option.textContent = clock(e.t) + ' · ' + e.side + ' · ' + e.title
          return option
        })
      )
    }
    if (!current && select.options[0]?.value !== '') {
      const item = doc.createElement('option')
      item.textContent = '전술 장면 대기'
      item.value = ''
      select.replaceChildren(item)
    }
    select.value = current?.key || ''
  }
  // Replacing options while a native picker is open loses keyboard focus.
  // Defer only the option list and flush the most recent snapshot on blur.
  select.onblur = syncOptions
  if (select !== doc.activeElement || disabled) syncOptions()
  select.onchange = () => {
    const choice = scenes.find((e) => e.key === select.value)
    if (choice) act.evt(choice)
    else syncOptions()
  }
  $('tacticPrev').onclick = () => act.evt(scenes[k - 1])
  $('tacticNext').onclick = () => act.evt(scenes[k + 1])
  $('tacticPrev').disabled = disabled || k <= 0
  $('tacticNext').disabled = disabled || k >= scenes.length - 1
  select.disabled = $('tacticControls').hidden = disabled
  for (const id of ['playTactic', 'compareTactic', 'jumpToAction']) $(id).disabled = disabled
  set(
    $('playScope'),
    current ? `${k + 1} / ${scenes.length} · ${s.browse ? '목록 고정' : '현재까지'}` : '현재까지'
  )
  set($('tacticBadge'), current ? (current.verdict === 'keep' ? '확인' : '후보') : '관측')
  set($('tacticName'), current?.title || $('phase').textContent)
  set($('tacticWhy'), current?.evidence?.[0] || $('phaseCaption').textContent)
  if (!current) return
  $('jumpToAction').onclick = () => {
    act.evt(current)
    $('evidence')?.scrollIntoView?.({ block: 'nearest' })
  }
  $('playTactic').onclick = () => act.clip(current)
  const mode = selected < 0 ? false : s.compare
  const paired = current.pass || current.gap || current.exchange
  set($('compareTactic'), mode === true && paired ? '다음 단계' : mode ? '비교 종료' : '단계 비교')
  pressed($('compareTactic'), !!mode)
  $('compareTactic').onclick = () => {
    if (!mode) {
      act.evt(current)
      act.compare(current)
    } else if (mode === true && paired) act.compare(current, null, 'arrival')
    else act.compare(current, s.choice, mode)
  }
}
