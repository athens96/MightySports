// Right-side review controls for the pitch and the synchronised video.
import {
  nextEvidence,
  time,
  sample,
  frameIndex,
  esc,
  checkCoaching,
  planKinds,
  planLabel,
  planAt,
  formationGuide,
  formations,
  passPlans,
  reviewTags,
  coachingLog,
  kitColors,
  teamName
} from './match.mjs'
import { drawPitch, drawPatternMap, drawPlan, planPoint, planHit } from './pitch.mjs'
import {
  liveWall,
  nearbyTactic,
  tacticalLayer,
  tacticSequences,
  coachingSequences,
  movementReturns,
  teamMovementReview,
  teamStyleReview,
  observationBuffer,
  tacticalComparison,
  tacticalStyles,
  tacticalSources,
  formationFit,
  formationSlots,
  planAudit,
  tacticText,
  teamPatterns,
  passagePattern,
  coachingMoment,
  coachingAdvice,
  comparePlan,
  playerFeatures,
  pastParticipants,
  planDraft,
  planHistory,
  trackIndex
} from './tactics.mjs'

const $ = (id) => document.getElementById(id)
const set = (id, s) => {
  const el = $(id)
  if (el.textContent !== s) el.textContent = s
}
const pressed = (id, value) => {
  if ($(id).getAttribute('aria-pressed') !== String(value)) $(id).setAttribute('aria-pressed', String(value))
}
const clamp = (n, a, b) => Math.max(a, Math.min(b, n))

function camera(options, redraw) {
  const field = $('pitch'),
    angle = $('viewAngles')
  options.fit = true
  options.lines = true
  options.smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  pressed('smoothMotion',options.smooth)
  $('smoothMotion').onclick = () => {
    options.smooth = !options.smooth
    pressed('smoothMotion', options.smooth)
    redraw()
  }
  $('tacticLines').onclick = () => {
    options.lines = !options.lines
    pressed('tacticLines', options.lines)
    $('fieldGuide').hidden = !options.lines
    redraw()
  }
  $('fitPlay').onclick = () => {
    options.fit = !options.fit
    pressed('fitPlay', options.fit)
    redraw()
  }
  $('enlargeField').onclick = () => {
    const big = $('reviewColumns').classList.toggle('fieldLarge')
    pressed('enlargeField', big)
    set('enlargeField', big ? '원래 크기' : '크게 보기')
    redraw()
  }
  function angles(open) {
    angle.hidden = !open
    $('adjustView').setAttribute('aria-expanded', String(open))
  }
  $('adjustView').onclick = () => angles(angle.hidden)
  function move(yaw, altitude) {
    $('bearing').value = String(Math.round(yaw))
    $('altitude').value = String(Math.round(altitude))
    options.yaw = Number($('bearing').value)
    options.elevation = Number($('altitude').value)
    redraw()
  }
  $('bearing').oninput = $('altitude').oninput = () => move(+$('bearing').value, +$('altitude').value)
  $('fieldScale').oninput = () => {
    const value = Number($('fieldScale').value)
    options.zoomFactor = value / 100
    $('fieldScale').setAttribute('aria-valuetext', value + '%')
    redraw()
  }
  $('resetAngle').onclick = () => {
    options.zoomFactor = 1
    $('fieldScale').value = '100'
    $('fieldScale').setAttribute('aria-valuetext', '100%')
    move(0, 36)
  }
  let drag = null,
    ignore = false
  field.addEventListener('pointerdown', (e) => {
    ignore = false
    if (!options.tilt || options.follow || options.real || e.button !== 0 || drag) return
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      yaw: options.yaw ?? 0,
      elevation: options.elevation ?? 36
    }
    field.setPointerCapture?.(e.pointerId)
  })
  field.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y
    if (!ignore && Math.hypot(x, y) < 5) return
    ignore = true
    const yaw = drag.yaw + (180 * x) / Math.max(200, field.clientWidth)
    move(((yaw + 540) % 360) - 180, clamp(drag.elevation - y * 0.21, 18, 65))
  })
  const end = (e) => {
    if (e.pointerId === drag?.id) drag = null
  }
  for (const key of ['pointerup', 'pointercancel', 'lostpointercapture']) field.addEventListener(key, end)
  field.addEventListener(
    'click',
    (e) => {
      if (ignore) {
        ignore = false
        e.stopImmediatePropagation()
      }
    },
    true
  )
  return () => {
    const enabled = options.tilt && !options.follow && !options.real
    if (!enabled && !angle.hidden) angles(false)
    $('fitPlay').disabled = $('adjustView').disabled = !enabled
    field.classList.toggle('canTurn', enabled)
  }
}

function reviewPatterns(root, cards, focus, until, choose) {
  const teams = teamPatterns(cards)
  let team = teams.find((t) => t.cards.includes(focus)) || teams[0]
  let label = '전체',
    active = focus
  root.innerHTML = `
    <p id="patternRange"></p>
    <div id="patternTeams" class="patternFilters" role="group" aria-label="팀 선택"></div>
    <p id="patternSummary"></p>
    <div id="patternKinds" class="patternFilters" role="group" aria-label="전개 유형"></div>
    <div class="patternGrid">
      <div>
        <canvas id="patternMap" role="img" aria-label="경기장 위의 패스 방향과 슈팅 위치"></canvas>
        <p class="patternLegend">노랑은 선택한 패스, 청록은 다른 패스입니다. 주황은 소유권 전환, 흰 점은 슈팅 위치입니다.</p>
        <h3 id="patternTitle"></h3>
        <p id="patternDescription"></p>
        <button type="button" id="patternJump" class="primary">이 장면 열기</button>
      </div>
      <div id="patternRows" role="group" aria-label="시간순 장면 선택"></div>
    </div>
    <p class="patternCaveat">구장 폭을 세 구역으로 나누고 각 장면의 첫 패스 출발과 마지막 수신 위치를 비교합니다. 수집한 구간만 집계하며 공수 방향은 영상마다 다를 수 있습니다. 경기장 좌표가 없는 슈팅은 지도에서 빠집니다.</p>`
  set(
    'patternRange',
    (until == null ? '전체 수집분' : time(until, true) + '까지 수집분') + ' · ' + cards.length + '개 장면'
  )
  const item = (target, title, handle) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = title
    b.onclick = handle
    $(target).append(b)
    return b
  }
  const teamButtons = teams.map((t) =>
    item('patternTeams', t.name + ' ' + t.cards.length, () => {
      team = t
      label = '전체'
      render()
    })
  )
  function render() {
    teamButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(teams[i] === team)))
    set('patternSummary', team.summary)
    const groups = [['전체', team.cards], ...team.groups]
    $('patternKinds').replaceChildren()
    const buttons = groups.map(([name, list]) =>
      item('patternKinds', name + ' ' + list.length, () => {
        label = name
        show()
      })
    )
    function show() {
      const list = groups.find(([name]) => name === label)[1]
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(groups[i][0] === label)))
      const rows = $('patternRows')
      rows.replaceChildren()
      const choices = list.map((c) => {
        const b = item('patternRows', time(c.start, true) + ' · ' + c.title, () => select(c))
        const steps = document.createElement('small')
        steps.textContent = c.steps.map((s) => s.label).join(' → ')
        b.append(steps)
        return b
      })
      function select(card) {
        active = card
        choices.forEach((b, i) => b.setAttribute('aria-pressed', String(list[i] === active)))
        drawPatternMap($('patternMap'), list, active)
        set('patternTitle', time(card.start, true) + ' · ' + passagePattern(card) + ' · ' + card.title)
        set('patternDescription', [card.why, card.insight].filter(Boolean).join(' '))
        $('patternJump').onclick = () => choose(card)
      }
      select(list.includes(active) ? active : list[0])
      rows.scrollTop = choices[list.indexOf(active)].offsetTop
    }
    show()
  }
  render()
}

export function createTacticsBoard({ options, jump, replay, redraw, scope, compare, overview }) {
  const updateCamera = camera(options, redraw)
  const select = $('tacticSelect'),
    steps = $('tacticSteps'),
    range = $('tacticTime')
  let current = null,
    cached = null,
    cards = [],
    signature = '',
    listSignature = '',
    previous = null,
    next = null
  let filtered = [],
    filter = '전체',
    source = null,
    now = null
  const groups = $('tacticGroups')
  const categories = {
    전체: () => true,
    '득점 연결': (c) => c.goal,
    '연계·세트피스': (c) =>
      c.kind === 'wall' || c.kind === 'switch' || c.flows.length > 1 || (c.shot && c.flows.length),
    '근접 압박': (c) => c.press,
    슈팅: (c) => c.shot,
    패스: (c) => c.flows.some((p) => p.pass),
    '소유권 전환': (c) => c.kind === 'turnover'
  }
  const invalidate = () => {
    cached = null
  }
  const choose = (card) => {
    if (card) jump(cached.limited ? Math.max(card.known, card.steps.at(-1)?.t ?? 0) : card.start, card.id)
  }
  $('tacticPrev').onclick = () => choose(previous)
  $('tacticNext').onclick = () => choose(next)
  select.onchange = () => choose(cards.find((c) => c.id === select.value))
  $('tacticScope').onclick = scope
  $('tacticPatterns').onclick = () => {
    if (!now || !cards.length) return
    const snapshot = cards
    overview((root, close) =>
      reviewPatterns(root, snapshot, current, cached.limited ? now.t : null, (card) => {
        close()
        if (!filtered.includes(card)) {
          filter = '전체'
          list()
        }
        choose(card)
      })
    )
  }
  $('playTactic').onclick = () => {
    if (current || now?.clip?.tactic) replay(current)
  }
  $('compareTactic').onclick = () => {
    if (!current || !now) return
    const { record, ed } = now
    const card = current
    compare(
      card,
      (canvas, step) => {
        const f = sample(record, ed, step.t)
        const tactic = tacticalLayer(record, ed, step.t, f, card)
        drawPitch(canvas, record, ed, step.t, f, {
          ...options,
          follow: false,
          tactic: options.lines ? tactic : { highlights: card.highlights },
          viewport: { width: 484, height: 273, ratio: 2 }
        })
      },
      (t) => jump(t, card.id)
    )
  }
  range.oninput = () => {
    if (current || now?.clip?.tactic) jump(Number(range.value), current?.id || now.clip.tactic)
  }
  function updateList(r, ed, t, limited) {
    if (
      cached &&
      cached.record === r &&
      cached.limited === limited &&
      (!limited || (t >= cached.t && t + 0.0001 < cached.next))
    )
      return
    cards = tacticSequences(r, ed, limited ? t : Infinity)
    cached = { record: r, t, limited, next: limited ? nextEvidence(r, ed, t, { includeShirts: false }) : Infinity }
    if (source !== r || cards.length < 8 || !cards.some(categories[filter])) filter = '전체'
    source = r
    list()
  }
  function list() {
    filtered = cards.filter(categories[filter])
    const index = filtered.map((c) => [
      c.id,
      time(c.start, true) + ' · ' + c.title + (c.goal ? ' · 득점 연결' : '') + ' · ' + c.headline
    ])
    const groupCounts = Object.entries(categories)
      .map(([name, include]) => [name, cards.filter(include).length])
      .filter(([, count]) => count)
    const fresh = JSON.stringify([filter, index, groupCounts])
    if (fresh === listSignature) return
    listSignature = fresh
    groups.hidden = cards.length < 8
    groups.replaceChildren()
    if (!groups.hidden)
      for (const [name, total] of groupCounts) {
        const button = document.createElement('button')
        button.type = 'button'
        button.setAttribute('aria-pressed', String(name === filter))
        button.textContent = name + ' ' + total
        button.onclick = () => {
          filter = name
          list()
          if (!current || !filtered.includes(current))
            choose(filtered.find((c) => c.start >= now.t) || filtered[0])
          else redraw()
        }
        groups.append(button)
      }
    select.replaceChildren()
    const option = (value, s) => {
      const o = document.createElement('option')
      o.value = value
      o.textContent = s
      o.disabled = !value
      select.append(o)
    }
    option('', index.length ? '전술 장면 선택 · ' + index.length + '개' : '판독된 장면 없음')
    for (const [id, title] of index) option(id, title)
    select.disabled = !index.length
    $('tacticPatterns').disabled = !cards.length
  }
  function renderSteps(t, card) {
    const rows = card?.steps || []
    const identity = JSON.stringify([card?.id, rows.map((s) => [s.t, s.label, s.why])])
    if (identity !== signature) {
      signature = identity
      steps.replaceChildren()
      steps.hidden = !rows.length
      for (const s of rows) {
        const go = document.createElement('button')
        const stamp = document.createElement('small')
        stamp.textContent = time(s.t, true)
        go.type = 'button'
        go.append(s.label, stamp)
        go.title = s.why
        go.onclick = () => jump(s.t, card.id)
        steps.append(go)
      }
    }
    const i = rows.findLastIndex((s) => s.t <= t + 0.0001)
    Array.from(steps.children).forEach((el, k) => {
      const value = k === i ? 'step' : 'false'
      if (el.getAttribute('aria-current') !== value) el.setAttribute('aria-current', value)
      el.classList.toggle('past', k < i)
    })
    set('tacticDetail', rows[i]?.why || '')
    $('tacticDetail').hidden = i < 0
  }
  function paint({ record, edits, ed, t, frame, limited, playing, clip, selected }) {
    now = { record, ed, t, clip }
    updateCamera()
    updateList(record, edits, t, limited)
    const pin = !limited && cards.find((c) => c.id === selected && t >= c.start - 0.7 && t <= c.end + 0.01)
    const active = pin || nearbyTactic(cards, t)
    current = active || liveWall(record, ed, t)
    const selectedId = filtered.includes(active) ? String(active.id) : ''
    if (select.value !== selectedId) select.value = selectedId
    previous = filtered.findLast((c) => c.start < (current?.start ?? t) - 0.001)
    next = filtered.find((c) => c.start > (current?.start ?? t) + 0.001)
    $('tacticPrev').disabled = !previous
    $('tacticNext').disabled = !next
    pressed('tacticScope', limited)
    const layer = tacticalLayer(record, ed, t, frame, current)
    const pressure = layer?.pressure
    const measured = frame?.state === 'play' && frame.map
    const pending =
      frame?.state === 'play' ? '경기장 위치를 확인하는 중입니다.' : '경기 장면에서 분석을 이어갑니다.'
    set('tacticBadge', current?.badge || (measured ? '현재 배치' : '일시 보류'))
    set('tacticName', current?.title || (pressure ? '공 주변 간격' : '전개 대기'))
    set('tacticTeam', current?.headline || '')
    let hint = pressure
      ? '공을 가진 선수 주변에서 압박과 패스 선택지를 비교하세요.'
      : '연속해서 확인한 패스나 슈팅이 없습니다.'
    if (!measured) hint = pending
    else if (!pressure && cards.length) hint = '위 목록에서 장면을 고르면 영상과 전술 보드가 함께 이동합니다.'
    else if (limited && !pressure) hint = '재생하면서 지금까지 관측한 동작을 연결합니다.'
    set('tacticWhy', current?.why || hint)
    set('tacticInsight', current?.insight || '')
    $('tacticInsight').hidden = !current?.insight
    const proximity = pressure
      ? pressure.text +
        (pressure.nearest == null ? '' : ' · 가장 가까운 상대 약 ' + pressure.nearest.toFixed(1) + 'm')
      : ''
    $('tacticPressure').hidden = !proximity
    set('tacticPressure', proximity)
    renderSteps(t, current)
    const bounds = clip?.tactic ? clip : current
    $('tacticControls').hidden = !bounds
    if (bounds) {
      $('compareTactic').disabled = !current || current.steps.length < 2
      range.min = String(bounds.start)
      range.max = String(limited && !clip?.tactic ? Math.min(bounds.end, t) : bounds.end)
      range.disabled = Number(range.max) <= bounds.start
      range.value = String(t)
      const stamp = time(t, true)
      range.setAttribute('aria-valuetext', stamp)
      set('tacticElapsed', stamp)
      const inPlay = clip?.tactic && playing
      set('playTactic', inPlay ? '일시 정지' : clip?.tactic && t < clip.end - 0.05 ? '계속' : '전개 재생')
    }
    return options.lines ? layer : layer && { highlights: layer.highlights }
  }
  function notes() {
    return (
      '전술 리플레이 · ' +
      (cached?.limited ? '현재 시각까지' : '전체 경기') +
      '\n영상에서 조합한 패턴입니다. 위치와 거리는 추정치이며 공식 기록과 구분합니다.\n\n' +
      (tacticText(current && !current.eventIds.length ? [...cards, current] : cards) || '관측한 전개가 없습니다.')
    )
  }
  return { paint, invalidate, notes }
}

// Use the application's playback clock for planning, collection and review.
// Opening an editor holds the review frame; it never pauses the analysis job.
function markup(id, html) {
  const el = $(id)
  if (el._rendered !== html) {
    el.innerHTML = html
    el._rendered = html
  }
}
const option = (v, label) => `<option value="${esc(v)}">${esc(label)}</option>`
const jumpButton = (at, title, detail = '') =>
  `<button type="button" class="momentLink" data-coach-jump="${at}"><time>${time(at, true)}</time><span>${esc(title)}${detail ? ' <small>' + esc(detail) + '</small>' : ''}</span></button>`
const valueOrDash = (n) => (n == null ? '–' : n.toFixed(1) + 'm')
const metric = (number, title) => `<div><strong>${esc(number)}</strong><small>${esc(title)}</small></div>`
function criteria(comparison) {
  return comparison.checks
    .map((c) => {
      const status = c.pass == null ? 'wait' : c.pass ? 'met' : 'adjust'
      return `<div class="criterion" data-status="${status}"><b>${c.pass == null ? '보류' : c.pass ? '충족' : '조정'}</b><span>${esc(c.label)}</span><small>${esc(c.fact)}</small></div>`
    })
    .join('')
}
function targetText(p) {
  return 'T' + p.id + ' · ' + p.x.toFixed(1) + ' × ' + p.y.toFixed(1) + 'm'
}

export function createCoach({ redraw, hold, followLive, jump, replay, commit, link, download, toast }) {
  const root = $('coachBar').closest('main'),
    map = $('coachMap'),
    index = trackIndex()
  const tabs = Array.from(root.querySelectorAll('[data-coach]'))
  const clubs = Array.from(root.querySelectorAll('[data-club]'))
  let active = false,
    mode = 'now',
    three = false,
    team = null,
    state = null,
    current = null
  let selected = null,
    pinScene = null,
    features = null,
    draft = null,
    review = null,
    heldLive = false
  let cache = null,
    history = null,
    fullList = null,
    drawn = null,
    hits = [],
    drag = null,
    previewResult = null
  let audit = null,
    selectedPlan = null
  const scene = () => current?.last?.frame.scene
  const focus = () => (pinScene === scene() ? selected : null)
  const setFocus = (id, from = scene()) => {
    selected = id
    pinScene = id == null ? null : from
  }
  const highlighted = () => focus() ?? (features?.onPitch ? features.subject.id : null)
  const now = () => clamp(state.t, state.record.settings.start, state.record.settings.end)
  const defaultPlayer = () =>
    current.shape.attack ? current.shape.owner : current.shape.near[0] || current.shape.own[0]
  const sessionScope = () => state.limited || state.job
  const localTime = () => (sessionScope() ? state.t : Infinity)
  const runs = new Map()
  const timelines = new Map()
  let progression = null
  const styles = createStylePanel({
    saved: (side, frame) => progression?.savedDirection(state?.edits, side, frame) || 0,
    design: (preset) => beginPlan(false, preset),
    showReview() {
      $('reviewFilter').value = 'style'
      changeMode('review')
    },
    redraw(side) {
      timelines.delete(side)
      progression?.invalidate()
      drawn = null
      redraw()
    }
  })
  async function enableProgression() {
    if (progression) return
    const { createProgression } = await import('./progression-view.mjs')
    progression = createProgression({
      directionFor: styles.directionFor,
      changeDirection: styles.changeDirection,
      clearDirections: styles.clearDirections,
      jump,
      replay,
      download,
      commit,
      toast,
      repaint() {
        drawn = null
        redraw()
      },
      plan(at, route, note, target = null) {
        hold(at)
        if (target) setFocus(target.id, target.scene)
        beginPlan(
          false,
          target ? { kind: 'wide', route, note, targets: [target] } : { kind: 'support', route, note }
        )
      },
      screenLane({ at, id, scene, target: [x, y] }, note) {
        hold(at)
        setFocus(id, scene)
        beginPlan(false, { kind: 'press', targets: [{ id, scene, x, y }], note })
      },
      player(id, trackScene) {
        setFocus(id, trackScene)
        changeMode('players')
      }
    })
    $('progressionTab').hidden = false
  }
  let reviewRows = []
  function styleRows(until) {
    const side = team
    if (!timelines.has(side))
      timelines.set(
        side,
        teamStyleReview(state.record, state.edits, side, (f) => styles.directionFor(side, f))
      )
    return timelines.get(side)(until)
  }
  function teamRows(until) {
    if (!runs.has(team)) runs.set(team, teamMovementReview(state.record, state.edits, team))
    return runs.get(team)(until)
  }
  function invalidate(appending = false) {
    cache = fullList = drawn = history = audit = null
    progression?.invalidate(appending)
    if (!appending) {
      runs.clear()
      timelines.clear()
    }
  }
  function layout() {
    root.classList.toggle('coaching', active)
    const heading = root.querySelector('.top h1')
    heading.textContent = active ? '축구 전술 계획판' : '축구 중계 동작 분석'
    root.classList.toggle('coachEditing', active && mode === 'edit')
    root.classList.toggle('readingProgression', active && mode === 'progress')
    root.classList.toggle('coach3d', active && three)
    $('coachToggle').setAttribute('aria-expanded', String(active))
    set('coachLabel', active ? '분석 화면' : '전술 계획판')
    const editing = active && !!(draft || review)
    for (const b of [...clubs, ...tabs, $('coachToggle'), $('followJob')]) b.disabled = editing
    $('player').inert = editing
    $('sources').inert = editing
    $('coachBar').hidden = $('coachHeadline').hidden = $('coachDeck').hidden = !active
    $('coachForm').hidden = !active || mode !== 'edit'
    $('coachMapPanel').hidden = !active || three
    $('coachNow').hidden = !['now', 'edit'].includes(mode)
    $('stylePanel').hidden = mode !== 'now'
    $('styleQuick').hidden = mode !== 'now'
    $('coachPlayers').hidden = mode !== 'players'
    $('progressBoard').hidden = mode !== 'progress'
    $('coachReview').hidden = mode !== 'review'
    $('reviewForm').hidden = !review
    $('coach3dMode').disabled = mode === 'edit'
    pressed('coachMapMode', !three)
    pressed('coach3dMode', three)
    for (const b of tabs) b.setAttribute('aria-pressed', String(b.dataset.coach === mode))
    for (const b of clubs) b.setAttribute('aria-pressed', String(b.dataset.club === team))
    drawn = null
  }
  function reset() {
    state = current = team = draft = review = drag = features = null
    selectedPlan = null
    $('auditFilter').value = 'all'
    $('reviewFilter').value = 'ball'
    styles.reset()
    progression?.reset()
    heldLive = false
    setFocus(null)
    mode = 'now'
    three = false
    invalidate()
    layout()
  }
  function release() {
    const resume = heldLive
    heldLive = false
    draft = review = drag = null
    if (resume && state.job) {
      $('followJob').disabled = false
      followLive()
    }
  }
  function revealMode() {
    const panel =
      mode === 'players'
        ? 'coachPlayers'
        : mode === 'review'
          ? 'coachReview'
          : mode === 'progress'
            ? 'progressBoard'
            : 'coachHeadline'
    const block = mode === 'now' || mode === 'edit' ? 'start' : 'nearest'
    $(panel).scrollIntoView?.({ block })
  }
  function open(side, compare = false, lens = false) {
    if (!state) return
    if (draft || review) release()
    active = true
    mode = 'now'
    const { record, edits, t } = state
    const owner = sample(record, edits, t)?.owner
    const recent = (edits.plans || []).filter((p) => p.at <= t && p.kind !== 'stop').sort((a, b) => b.at - a.at)[0]
    const probe = coachingMoment(record, edits, t, 'H')
    const auto = probe.last?.people.get(owner)?.side || probe.card?.team || probe.wall?.team
    team = ['H', 'A'].includes(side) ? side : team || recent?.side || (auto === 'A' ? 'A' : 'H')
    if (lens && progression) mode = 'progress'
    setFocus(null)
    layout()
    redraw()
    if (compare && mode === 'now') {
      styles.show()
      revealMode()
    }
  }
  function changeMode(next) {
    if (!active || !state || (next === mode && next === 'edit')) return
    if (next === 'progress' && !progression) return
    if (draft || review) release()
    if (next === 'edit') return beginPlan()
    mode = next
    layout()
    redraw()
    revealMode()
  }
  function club(next) {
    if (team === next) return
    if (draft || review) release()
    team = next
    setFocus(null)
    if (mode === 'edit') mode = 'now'
    history = null
    layout()
    redraw()
  }
  $('coachToggle').onclick = () => {
    if (!active) {
      open()
      root.scrollIntoView?.({ block: 'start' })
      return
    }
    if (draft || review) release()
    active = false
    mode = 'now'
    layout()
    redraw()
  }
  for (const b of tabs) b.onclick = () => changeMode(b.dataset.coach)
  for (const b of clubs) b.onclick = () => club(b.dataset.club)
  for (const [id, flag] of [
    ['coachMapMode', false],
    ['coach3dMode', true]
  ])
    $(id).onclick = () => {
      three = flag
      layout()
      redraw()
    }
  function commitRow(field, row, message) {
    const { record, edits } = state
    const changes = (edits[field] || []).filter(
      (n) =>
        n.at !== row.at ||
        n.side !== row.side ||
        (field === 'reviews' && (n.track ?? null) !== (row.track ?? null))
    )
    changes.push(row)
    changes.sort((a, b) => a.at - b.at)
    checkCoaching({ ...edits, [field]: changes }, record.settings)
    edits[field] = changes
    invalidate()
    return message
  }
  function draw(preview) {
    if (three || !active || !current) return
    hits = drawPlan(map, current, {
      plan: draft || current.plan,
      formation: previewResult?.formation,
      selected: highlighted(),
      preview,
      trace: features?.trace,
      progression: mode === 'progress' ? progression?.overlay : null,
      frame: state.frame,
      edit: !!draft
    })
  }
  function dashboard() {
    const { phase, shape: s, reason, card, plan, t, comparison } = current
    const shown = draft || plan
    const result = (previewResult = draft ? comparePlan(current, draft) : comparison)
    const advice = draft ? coachingAdvice(current, draft, result) : current.advice
    const clock = time(t, true)
    const last = current.last?.frame
    const live = state.job === 'running' && state.follow
    const actual =
      state.job === 'paused'
        ? '수집 일시 정지'
        : state.job === 'stopping'
          ? '기록 저장 중'
          : live
            ? state.screen
              ? '화면 수집 중'
              : '영상 분석 중'
            : state.job
              ? '수집 중 · 리뷰'
              : '리뷰'
    set('coachState', actual)
    set('coachDownload', mode === 'review' && !sessionScope() ? '전체 전술 리뷰 저장' : '현재까지 전술 리뷰 저장')
    $('coachDownload').disabled = !!(review || draft)
    $('coachState').classList.toggle('active', !!live)
    set('coachTime', clock)
    set('mapTime', last?.clock ? [last.period, last.clock].filter(Boolean).join(' · ') : clock)
    set('mapTeam', teamName(state.record, team) + ' · 전술도')
    set('coachPhase', phase.label + ' · ' + phase.title)
    set('coachRouteKey', card?.movement ? '왕복 경로 후보' : '관측한 연결')
    $('coachRouteKey').classList.toggle('uncertain', !!card?.movement)
    set('phaseTitle', phase.title)
    set('phaseDetail', phase.detail)
    $('teamTrend').hidden = !current.trend
    set('teamTrend', current.trend?.detail || '')
    set('optionTitle', advice.title)
    set('optionDetail', advice.detail)
    $('passLegend').hidden = !shown?.route || shown.route.scene !== scene()
    $('optionLegend').hidden = !!draft || !advice.option || !!shown?.route
    $('coachSteps').hidden = !!draft
    markup(
      'coachSteps',
      (
        card?.steps ||
        current.wall?.steps ||
        (current.trend?.title ? [{ t: current.trend.start, label: '이동 시작' }] : [])
      )
        .filter((s) => s.t <= t)
        .map((s) => jumpButton(s.t, s.label))
        .join('')
    )
    const width = s.out.length >= 4 ? valueOrDash(s.width) : '–'
    const depth = s.out.length >= 4 ? valueOrDash(s.depth) : '–'
    markup(
      'mapNumbers',
      metric(reason ? '–' : s.own.length + '명', '관측 선수') +
        metric(width, '좌우 폭') +
        metric(depth, '전후 길이') +
        metric(
          s.owner ? (s.attack ? s.support.length : s.pressing.length) + '명' : '–',
          s.defense ? '6m 내 압박' : '16m 내 지원'
        )
    )
    set(
      'coachMapHelp',
      reason ||
        (result.formation?.slots.length
          ? '빈 원은 목표 대형입니다. 점선은 관측한 위치와의 차이입니다.'
          : draft
            ? '선수를 끌거나 지점을 눌러 이동 목표를 표시하세요.'
            : '선수를 누르면 특징을 확인합니다. T는 추적 번호, #은 연결한 등번호입니다.')
    )
    const name =
      shown?.kind === 'formation'
        ? shown.formation + (shown.direction === 1 ? ' →' : ' ←')
        : planKinds[shown?.kind]?.name
    set(
      'coachPlanName',
      shown ? (draft ? '설계 중 · ' : '') + name : reason ? '' : '추천 · ' + planKinds[current.suggested].name
    )
    set(
      'coachVerdict',
      result.title + (shown && result.status !== 'wait' ? ' · ' + result.passed + '/' + result.checks.length : '')
    )
    $('coachVerdict').dataset.status = result.status
    if (mode !== 'now' && !draft) return
    $('designPlan').hidden = !!draft
    $('endPlan').hidden = !!draft || !plan
    set('compareTitle', draft ? '적용 전 비교' : plan ? '계획과 실제' : '이 장면에 대입해 보기')
    set('designPlan', plan ? '계획 변경' : '계획 만들기')
    if (shown) {
      set(
        'coachInstruction',
        time(shown.at, true) + '부터 · ' + planLabel(shown) + (shown.note ? ' · ' + shown.note : '')
      )
      markup('coachChecks', criteria(result))
    } else {
      const spec = planKinds[current.suggested]
      set('coachInstruction', '추천 기준 · ' + spec.name)
      markup(
        'coachChecks',
        '<p>' +
          esc(spec.hint) +
          '</p>' +
          (reason ? '' : `<button type="button" id="tryPlan">${esc(spec.name)} 기준으로 비교</button>`)
      )
    }
    renderHistory()
  }
  function renderHistory() {
    const panel = $('planHistory')
    const { record, edits, t } = state
    const plan = current.plan
    panel.hidden = !!draft || !plan || t - plan.at < 1
    if (panel.hidden) return
    const end = Math.ceil(t) - 1
    if (!history || history.end !== end || history.plan !== plan) {
      const past =
        history?.plan === plan && history.end === end - 1
          ? [...history.past, ...planHistory(record, edits, team, end, end)].slice(-29)
          : planHistory(record, edits, team, end, plan.at).slice(-29)
      history = { end, plan, past }
    }
    const result = current.comparison
    const points = (history.points = [
      ...history.past,
      {
        at: t,
        status: result.status,
        title: result.title,
        phase: current.phase.title,
        detail: result.checks.map((c) => c.label + ' · ' + c.fact).join(' / ')
      }
    ])
    const counted = points.filter((q) => q.status === 'met' || q.status === 'adjust')
    const hit = counted.filter((q) => q.status === 'met').length
    markup(
      'planHistory',
      `<div class="bar"><span>${time(points[0].at, true)} ~ 현재 · 시점 선택</span><span>충족 ${hit} · 조정 ${counted.length - hit} · 미판정 ${points.length - counted.length}</span></div><div class="historyStrip">${points
        .map((q) => {
          const label = time(q.at, true) + ' · ' + q.title + ' · ' + q.detail
          return `<button data-status="${q.status}" title="${esc(label)}" aria-label="${esc(label)}" data-coach-jump="${q.at}"></button>`
        })
        .join('')}</div>`
    )
  }

  // A change is a new time boundary. Earlier instruction versions remain
  // available when seeking back or re-opening the saved match.
  const form = $('coachForm')
  markup(
    'planKind',
    Object.entries(planKinds)
      .map(([k, v]) => option(k, v.name))
      .join('')
  )
  markup('planFormation', formations.map((v) => option(v, v)).join(''))
  function limits() {
    const spec = planKinds[draft.kind]
    const field = $('planLimit')
    field.min = spec.min
    field.max = spec.max
    field.value = draft.limit
    $('formationFields').hidden = draft.kind !== 'formation'
    if (draft.kind === 'formation') {
      $('planFormation').value = draft.formation
      $('planDirection').value = String(draft.direction)
    }
    set('limitName', spec.metric + ' · ' + spec.unit)
    set('planHint', spec.hint)
  }
  function routeFields(from = draft.route?.from, to = draft.route?.to) {
    const visible = passPlans.includes(draft.kind)
    $('routeFields').hidden = !visible
    $('routeFields').disabled = !visible || current.shape.own.length < 2
    if (!visible) {
      delete draft.route
      return
    }
    const choices = current.shape.own.slice().sort((a, b) => a.id - b.id)
    for (const id of [from, to]) {
      if (id != null && !choices.some((p) => p.id === id)) choices.push({ id, label: 'T' + id + ' · 화면 밖' })
    }
    const list = (except) =>
      choices
        .filter((p) => p.id !== except)
        .map((p) => option(p.id, p.label))
        .join('')
    markup('routeFrom', option('', '지정 안 함') + list())
    markup('routeTo', option('', '선택') + list(from))
    $('routeFrom').value = from ?? ''
    $('routeTo').value = to ?? ''
    $('routeTo').disabled = from == null
    $('clearRoute').hidden = from == null
    $('useOption').hidden = from != null || !current.advice.option
    if (from == null || to == null) delete draft.route
    else draft.route = { from, to, scene: scene() }
  }
  $('routeFrom').onchange = (e) => {
    routeFields(e.target.value === '' ? null : +e.target.value, null)
    paintDraft()
  }
  $('routeTo').onchange = (e) => {
    routeFields(+$('routeFrom').value, e.target.value === '' ? null : +e.target.value)
    paintDraft()
  }
  $('clearRoute').onclick = () => {
    routeFields(null, null)
    paintDraft()
  }
  $('useOption').onclick = () => {
    const choice = current.advice.option
    if (choice) {
      routeFields(choice.from.id, choice.to.id)
      paintDraft()
    }
  }
  function beginPlan(tryCurrent = false, preset = null) {
    const at = now()
    heldLive = !!(state.job && state.follow)
    hold(at)
    const { card, wall, plan } = current
    mode = 'edit'
    three = false
    draft = preset ? { ...planDraft({ ...current, plan: null }, preset.kind), ...preset } : planDraft(current)
    draft.at = at
    const start = card?.start ?? wall?.start ?? current.samples[0]?.t
    const times = new Map([[at, '지금부터 · ' + time(at, true)]])
    if (start != null && start < at) times.set(start, '이 전개 시작부터 · ' + time(start, true))
    if (plan && plan.at < at) times.set(plan.at, '적용 중인 계획 수정 · ' + time(plan.at, true))
    if (tryCurrent && times.has(start)) draft.at = start
    markup('planFrom', [...times].map(([t, s]) => option(t, s)).join(''))
    $('planFrom').value = String(draft.at)
    set('planHeading', teamName(state.record, team) + ' 작전 설계')
    set('planTime', time(at, true) + ' 고정')
    $('planKind').value = draft.kind
    $('planRadius').value = draft.radius
    $('planNote').value = draft.note
    $('planWarning').hidden = true
    routeFields()
    limits()
    const players = current.shape.own
    markup(
      'targetTrack',
      players.length ? players.map((p) => option(p.id, p.label)).join('') : option('', '관측 대기')
    )
    $('targetFields').disabled = !players.length
    selectTarget(players.find((p) => p.id === focus()) || defaultPlayer())
    layout()
    paintDraft()
    redraw()
    revealMode()
  }
  function selectTarget(p) {
    setFocus(p?.id ?? null)
    if (!p) {
      $('targetX').value = $('targetY').value = ''
      return
    }
    $('targetTrack').value = String(p.id)
    const goal = draft.targets.find((q) => q.id === p.id)
    $('targetX').value = (goal?.x ?? p.xy[0]).toFixed(1)
    $('targetY').value = (goal?.y ?? p.xy[1]).toFixed(1)
  }
  function paintDraft() {
    if (!draft) return
    set('radiusText', draft.radius + 'm')
    set('targetCount', draft.targets.length + '명 지정')
    markup(
      'targetList',
      draft.targets
        .map(
          (q) =>
            `<button type="button" data-remove-goal="${q.id}" aria-label="T${q.id} 목표 해제">${esc(targetText(q))} ×</button>`
        )
        .join('')
    )
    dashboard()
    draw()
  }
  $('designPlan').onclick = () => beginPlan()
  $('coachChecks').onclick = (e) => {
    if (e.target.id === 'tryPlan') beginPlan(true)
  }
  $('planFrom').onchange = () => {
    draft.at = Number($('planFrom').value)
    paintDraft()
  }
  $('planKind').onchange = () => {
    draft.kind = $('planKind').value
    draft.limit = planKinds[draft.kind].initial
    if (draft.kind === 'formation') {
      draft.formation = $('planFormation').value
      draft.direction = Number($('planDirection').value)
    } else {
      delete draft.formation
      delete draft.direction
    }
    routeFields()
    limits()
    paintDraft()
  }
  $('planFormation').onchange = () => {
    draft.formation = $('planFormation').value
    paintDraft()
  }
  $('planDirection').onchange = () => {
    draft.direction = +$('planDirection').value
    paintDraft()
  }
  $('planLimit').oninput = () => {
    const field = $('planLimit')
    if (!field.checkValidity()) return
    draft.limit = Number(field.value)
    paintDraft()
  }
  $('planRadius').oninput = () => {
    draft.radius = Number($('planRadius').value)
    paintDraft()
  }
  $('planNote').oninput = () => {
    draft.note = $('planNote').value
    dashboard()
  }
  $('targetTrack').onchange = () => {
    selectTarget(current.shape.own.find((p) => p.id === Number($('targetTrack').value)))
    paintDraft()
  }
  function setTarget(id, x, y) {
    if (!draft || !current.shape.own.some((p) => p.id === id) || ![x, y].every(Number.isFinite)) return
    const rest = draft.targets.filter((q) => q.id !== id)
    if (rest.length >= 11) return toast('한 팀에 최대 11명까지 지정할 수 있습니다.')
    const next = { id, scene: scene(), x: clamp(x, 0, 105), y: clamp(y, 0, 68) }
    draft.targets = [...rest, next]
    selectTarget(current.last.people.get(id))
    paintDraft()
  }
  $('putTarget').onclick = () => {
    const x = $('targetX'),
      y = $('targetY')
    if (!x.value || !y.value || !x.reportValidity() || !y.reportValidity())
      return toast('위치는 가로 0~105m, 세로 0~68m 사이로 입력하세요.')
    setTarget(focus(), +x.value, +y.value)
  }
  $('targetList').onclick = (e) => {
    const id = e.target.dataset.removeGoal
    if (id == null || !draft) return
    draft.targets = draft.targets.filter((q) => q.id !== +id)
    selectTarget(current.last?.people.get(focus()))
    paintDraft()
  }
  $('planCancel').onclick = () => changeMode('now')
  form.onsubmit = (e) => {
    e.preventDefault()
    if (!draft || !form.checkValidity()) return
    try {
      const message = commitRow('plans', { ...draft, note: draft.note.trim() }, '이 시각부터 계획을 비교합니다.')
      mode = 'now'
      release()
      layout()
      commit(message)
      redraw()
      revealMode()
    } catch (err) {
      set('planWarning', err.message)
      $('planWarning').hidden = false
    }
  }
  $('endPlan').onclick = () => {
    if (!current.plan) return
    try {
      commit(commitRow('plans', { kind: 'stop', side: team, at: now() }, '현재 시점에서 계획 비교를 마쳤습니다.'))
    } catch (err) {
      toast(err.message)
    }
  }
  function pick(id) {
    const p = current?.last?.people.get(id)
    if (!active || !p || !['H', 'A'].includes(p.side)) return false
    if (draft) {
      if (p.side === team) {
        selectTarget(p)
        paintDraft()
      }
      return true
    }
    if (review) {
      toast('작성 중인 리뷰를 저장하거나 취소하세요.')
      return true
    }
    if (team !== p.side) team = p.side
    setFocus(id)
    mode = 'players'
    layout()
    redraw()
    revealMode()
    return true
  }
  function point(e) {
    return planPoint(map.getBoundingClientRect(), e.clientX, e.clientY)
  }
  function hit(e) {
    return planHit(hits, map.getBoundingClientRect(), e.clientX, e.clientY)
  }
  map.onpointerdown = (e) => {
    if (!draft || e.button !== 0 || drag) return
    const player = hit(e)
    const start = point(e)
    if (!start) return
    if (player?.side === team) selectTarget(current.last.people.get(player.id))
    if (focus() == null) return
    drag = { key: e.pointerId, id: focus(), picked: player?.side === team, x: e.clientX, y: e.clientY }
    map.setPointerCapture?.(e.pointerId)
    draw()
  }
  map.onpointermove = (e) => {
    if (!drag || drag.key !== e.pointerId) return
    const xy = point(e)
    if (xy) draw({ id: drag.id, scene: scene(), x: xy[0], y: xy[1] })
  }
  map.onpointerup = (e) => {
    if (!drag || drag.key !== e.pointerId) return
    const xy = point(e),
      { id, picked, x, y } = drag
    drag = null
    if (!xy || (picked && Math.hypot(x - e.clientX, y - e.clientY) < 4)) return paintDraft()
    setTarget(id, ...xy)
  }
  map.onpointercancel = map.onlostpointercapture = () => {
    if (drag) {
      drag = null
      paintDraft()
    }
  }
  map.onclick = (e) => {
    if (!draft) {
      const p = hit(e)
      if (p) pick(p.id)
    }
  }
  map.onkeydown = (e) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!draft || !dir || focus() == null) return
    e.preventDefault()
    e.stopPropagation()
    const size = e.shiftKey ? 5 : 1
    setTarget(focus(), +$('targetX').value + dir[0] * size, +$('targetY').value + dir[1] * size)
  }

  function renderPlayer() {
    const { shape } = current
    const id = selected ?? defaultPlayer()?.id
    features = playerFeatures(current, id, cache.cards, index, selected == null ? scene() : pinScene)
    const rows = [...shape.own].sort((a, b) => a.id - b.id)
    const placeholder = selected == null ? '자동 · ' + (features?.subject.label || '선수 대기') : '자동 선택'
    const options = rows.map((p) => option(p.id, p.label + ' · ' + p.role))
    const past = pastParticipants(current, cache.cards, index)
    if (features && !features.onPitch && !past.some((p) => p.id === id && p.scene === pinScene))
      past.unshift(features.subject)
    if (past.length)
      options.push(
        '<optgroup label="이전에 관측한 선수">' +
          past.map((p) => option(p.id + '/' + p.scene, p.label + ' · ' + time(p.at, true))).join('') +
          '</optgroup>'
      )
    if (selected != null && !features) options.unshift(option('missing', 'T' + selected + ' · 화면 밖'))
    markup('coachPlayer', option('', placeholder) + options.join(''))
    $('coachPlayer').value =
      selected == null ? '' : features ? (features.onPitch ? String(id) : id + '/' + pinScene) : 'missing'
    $('coachLink').disabled = !features?.onPitch
    $('notePlayer').disabled = !features
    if (!features) {
      markup(
        'featureBody',
        '<p>' +
          (selected != null
            ? '선택한 추적 번호가 이 화면에 없습니다. 다른 선수를 선택하세요.'
            : '분석할 팀의 선수 위치를 기다립니다.') +
          '</p>'
      )
      markup('featureEvents', '')
      return
    }
    const f = features
    const location = f.onPitch ? '' : jumpButton(f.subject.at, '마지막 관측으로 이동', '현재 화면 밖')
    const bands = f.zones
      .map(
        (count, i) =>
          `<div><span>${['위쪽 측면', '중앙', '아래쪽 측면'][i]}</span><meter min="0" max="${f.visible}" value="${count}"></meter><b>${Math.round((100 * count) / f.visible)}%</b></div>`
      )
      .join('')
    markup(
      'featureBody',
      `<strong>${esc(f.subject.label)} · ${f.subject.role}</strong>${location}
      <div class="coachMetrics">${metric(f.passes, '패스') + metric(f.received, '받기') + metric(f.shots, '슈팅') + metric(valueOrDash(f.distance), '관측 이동')}</div>
      <div class="playerZones" aria-label="화면에서 관측한 위치 비율">${bands}</div>
      <ul>${f.details.map((s) => '<li>' + esc(s) + '</li>').join('')}</ul>
      <p class="coachFine">${esc(f.tracks.map((track) => 'T' + track).join(' · '))} · 연속 관측 ${f.tracked.toFixed(1)}초의 이동 추정치입니다. 카메라 전환과 가림 구간은 제외합니다.</p>`
    )
    markup(
      'featureEvents',
      f.rows.length
        ? f.rows
            .map((row) => jumpButton(row.t, row.label, row.detail + ' · ' + time(row.known, true) + ' 판독'))
            .join('')
        : '<p>이 시각까지 연결된 패스·슈팅·소유 전환이 없습니다.</p>'
    )
  }
  $('coachPlayer').onchange = (e) => {
    if (e.target.value === 'missing') return
    const [id, from] = e.target.value.split('/').map(Number)
    setFocus(e.target.value === '' ? null : id, from)
    drawn = null
    redraw()
  }
  $('coachLink').onclick = () => {
    if (features)
      link({ idx: features.subject.id, side: current.last.frame.p.find((p) => p[0] === features.subject.id)?.[1] })
  }
  markup(
    'reviewTag',
    Object.entries(reviewTags)
      .map(([k, v]) => option(k, v))
      .join('')
  )
  function beginReview(previous, player) {
    const at = previous?.at ?? (player && !features.onPitch ? player.at : now())
    heldLive = heldLive || !!(state.job && state.follow)
    hold(at)
    mode = 'review'
    const saved =
      previous ||
      state.edits.reviews?.find(
        (n) => n.at === at && n.side === team && (n.track ?? null) === (player?.id ?? null)
      )
    review = saved
      ? { ...saved }
      : { at, side: team, tag: 'adjust', text: '', ...(player ? { track: player.id, scene: player.scene } : {}) }
    $('newReview').disabled = true
    $('reviewTag').value = review.tag
    $('reviewBody').value = review.text
    set(
      'reviewStamp',
      time(at, true) + ' · ' + teamName(state.record, team) + (review.track != null ? ' · T' + review.track : '')
    )
    layout()
    redraw()
    $('reviewBody').focus()
  }
  $('notePlayer').onclick = () => {
    if (features) beginReview(null, features.subject)
  }
  $('newReview').onclick = () => beginReview()
  $('reviewCancel').onclick = () => changeMode('review')
  $('reviewForm').onsubmit = (e) => {
    e.preventDefault()
    if (!review) return
    const text = $('reviewBody').value.trim()
    if (!text) return toast('리뷰 내용을 작성하세요.')
    try {
      const message = commitRow(
        'reviews',
        { ...review, tag: $('reviewTag').value, text },
        '이 장면에 리뷰를 남겼습니다.'
      )
      release()
      layout()
      commit(message)
    } catch (err) {
      toast(err.message)
    }
  }
  function renderAudit() {
    const { record, edits, t } = state
    const limit = localTime()
    const plans = (edits.plans || [])
      .filter((p) => p.side === team && p.kind !== 'stop' && p.at <= limit)
      .sort((a, b) => b.at - a.at)
    $('planReport').hidden = !plans.length
    if (!plans.length) {
      audit = null
      return
    }
    const selected = plans.includes(selectedPlan) ? selectedPlan : planAt(edits, team, t) || plans[0]
    markup('auditVersion', plans.map((p) => option(p.at, time(p.at, true) + ' · ' + planLabel(p))).join(''))
    $('auditVersion').value = String(selected.at)
    const key = Number.isFinite(limit) ? Math.floor(limit) : Infinity
    if (
      audit?.plan !== selected ||
      audit?.key !== key ||
      audit.until > limit ||
      audit.known !== cache.cards.length
    ) {
      audit = { ...planAudit(record, edits, selected, limit), key, until: limit, known: cache.cards.length }
    }
    set(
      'auditSummary',
      time(selected.at, true) + ' ~ ' + time(audit.end, true) + ' · ' + audit.unit + ' · ' + audit.summary
    )
    const status = $('auditFilter').value
    const rows = audit.rows.filter(
      (p) => status === 'all' || p.status === status || (status === 'wait' && p.status === 'partial')
    )
    markup(
      'auditRows',
      rows.length
        ? rows
            .map(
              (p) =>
                `<button type="button" data-coach-jump="${p.at}" data-status="${p.status}"><time>${time(p.at, true)}</time><b>${p.title}</b><small>${esc(p.detail)}</small></button>`
            )
            .join('')
        : '<p>' + (audit.rows.length ? '해당 판정이 없습니다.' : '이 계획을 비교할 관측이 아직 없습니다.') + '</p>'
    )
  }
  $('auditVersion').onchange = () => {
    selectedPlan = state.edits.plans?.find((p) => p.side === team && p.at === +$('auditVersion').value)
    renderAudit()
  }
  $('auditFilter').onchange = renderAudit
  $('reviewFilter').onchange = renderReview
  function renderReview() {
    const { record, edits, t } = state
    renderAudit()
    set('reviewScope', sessionScope() ? time(t, true) + '까지' : '전체 기록')
    const cards = sessionScope() ? cache.cards : (fullList ??= coachingSequences(record, edits))
    const limit = localTime()
    const filter = $('reviewFilter').value
    const rows =
      filter === 'style'
        ? styleRows(limit)
        : filter === 'team'
          ? teamRows(limit)
          : cards.filter((c) => c.team === team)
    $('styleOverview').hidden = filter !== 'style'
    if (filter === 'style') {
      const counts = new Map()
      for (const row of rows) counts.set(row.title, 1 + (counts.get(row.title) || 0))
      const labels = [...counts].sort((a, b) => b[1] - a[1]).map(([name, n]) => name + ' ' + n + '장면')
      set(
        'styleOverview',
        labels.length
          ? '조건을 충족한 장면만 집계 · ' + labels.join(' / ')
          : '핵심 조건을 확인할 수 있는 장면이 아직 없습니다.'
      )
    }
    reviewRows = rows
    markup(
      'reviewEvents',
      rows.length
        ? rows
            .map((c) => {
              const at = Math.min(c.known, limit)
              return `<div class="coachRecord">${jumpButton(at, c.title, '시작 ' + time(c.start, true) + ' · ' + c.badge)}<button type="button" data-coach-play="${esc(c.id)}">전개 재생</button></div>`
            })
            .join('')
        : filter === 'style'
          ? ''
          : '<p>이 팀의 전개를 아직 관측하지 못했습니다.</p>'
    )
    const list = coachingLog(record, edits, limit).filter((row) => row.side === team)
    $('newReview').disabled = !!review
    markup(
      'reviewLog',
      list.length
        ? list
            .reverse()
            .map(
              (n) =>
                `<div class="coachRecord">${jumpButton(n.at, n.title, n.detail)}${n.tag ? `<button type="button" data-edit-note="${n.at}" data-track="${n.track ?? ''}">수정</button>` : ''}</div>`
            )
            .join('')
        : '<p>작전 설계와 장면 메모를 시간순으로 모읍니다.</p>'
    )
  }
  $('coachDeck').addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const d = b.dataset
    if (d.editNote != null) {
      if (review) return toast('작성 중인 리뷰를 저장하거나 취소하세요.')
      const note = state.edits.reviews?.find(
        (n) => n.side === team && n.at === +d.editNote && String(n.track ?? '') === d.track
      )
      if (note) beginReview(note)
    }
    if (d.coachJump != null || d.coachPlay != null) {
      if (draft || review) return toast('편집 중인 내용을 저장하거나 취소한 뒤 이동하세요.')
      const compare = mode === 'review' && $('reviewFilter').value === 'style' && b.closest('#reviewEvents')
      if (d.coachPlay != null) {
        const card = reviewRows.find((c) => c.id === d.coachPlay && c.team === team)
        if (card) {
          changeMode('now')
          replay(card, Math.min(localTime(), card.end))
        }
      } else {
        if (mode === 'review') changeMode('now')
        jump(+d.coachJump)
      }
      if (compare) styles.show()
      $('coachHeadline').scrollIntoView?.({ block: 'start' })
    }
  })

  $('coachDownload').onclick = () => {
    if (!current) return
    const { record, edits, t } = state
    const { phase, advice, comparison, plan } = current
    const full = mode === 'review' && !sessionScope()
    const until = full ? record.settings.end : t
    const lines = [
      '전술 리뷰 · ' + teamName(record, team) + ' · ' + (full ? '전체 기록' : time(t, true) + '까지'),
      '관측한 위치 기준의 추정입니다. 계획과 대안은 경기 기록에 반영하지 않습니다.',
      '',
      time(t, true) + ' · ' + phase.title + ' · ' + phase.detail,
      ...(current.trend ? [current.trend.detail] : []),
      '다른 선택지 · ' + advice.title + ' · ' + advice.detail,
      ...styles.notes(),
      ...(mode === 'progress' ? progression?.notes() || [] : []),
      '',
      plan ? planLabel(plan) + ' · ' + comparison.title : '적용된 계획 없음',
      ...comparison.checks.map(
        (c) => (c.pass == null ? '보류' : c.pass ? '충족' : '조정') + ' · ' + c.label + ' · ' + c.fact
      )
    ]
    if (features) {
      lines.push(
        '',
        '선수별 특징 · ' + features.subject.label,
        ...features.details,
        ...features.rows.map((a) => time(a.t, true) + ' · ' + a.label + ' · ' + a.detail)
      )
    }
    if (mode === 'review') {
      const observed = styleRows(until)
      if (observed.length)
        lines.push(
          '',
          '가까운 전술이 관측된 장면',
          ...observed.map(
            (c) =>
              time(c.known, true) + ' · ' + c.title + ' · ' + c.badge + (c.manual ? ' · 공격 방향 직접 지정' : '')
          )
        )
      const runs = teamRows(until)
      if (runs.length)
        lines.push(
          '',
          '팀 움직임과 압박',
          ...runs.map((c) => time(c.start, true) + ' ~ ' + time(c.end, true) + ' · ' + c.title + ' · ' + c.badge)
        )
    }
    const versions = (edits.plans || [])
      .filter((p) => p.side === team && p.at <= until && p.kind !== 'stop')
      .sort((a, b) => a.at - b.at)
    for (const version of versions) {
      const report = planAudit(record, edits, version, until)
      lines.push(
        '',
        time(version.at, true) + ' ~ ' + time(report.end, true) + ' · ' + planLabel(version),
        report.unit + ' · ' + report.summary,
        ...report.rows
          .filter((p) => p.status !== 'wait')
          .map((p) => time(p.at, true) + ' · ' + p.title + ' · ' + p.detail)
      )
    }
    lines.push(
      '',
      '계획 변경과 장면 리뷰',
      ...coachingLog(record, edits, until)
        .filter((p) => p.side === team)
        .map((p) => time(p.at, true) + ' · ' + p.title + ' · ' + p.detail),
      '',
      tacticText((full ? fullList : cache.cards).filter((c) => c.team === team))
    )
    download(lines.join('\n'), 'text/plain;charset=utf-8', 'txt', '전술리뷰')
  }
  function paint(next) {
    const { record, edits, t, force } = next
    state = next
    $('coachToggle').disabled = active && !!(draft || review)
    if (!active) return
    if (!team) team = 'H'
    if (!cache || t < cache.t || t + 0.0001 >= cache.next) {
      cache = {
        t,
        cards: coachingSequences(record, edits, t),
        read: observationBuffer(record.fps),
        next: nextEvidence(record, edits, t, { includeShirts: false })
      }
      drawn = null
    } else if (t > cache.t && frameIndex(record.frames, t) !== frameIndex(record.frames, cache.t)) {
      const added = movementReturns(record, edits, t, cache.t).filter((c) => c.known > cache.t)
      if (added.length) cache.cards.push(...added)
      cache.t = t
    }
    const at = frameIndex(record.frames, t)
    const signature = [
      at,
      Math.floor(t * 10),
      team,
      mode,
      state.job,
      !!state.follow,
      planAt(edits, team, t)?.at
    ].join('/')
    if (force || drawn !== signature) {
      drawn = signature
      current = coachingMoment(record, edits, t, team, cache.cards, cache.read)
      styles.paint(current, cache.cards, mode === 'now')
      const colors = kitColors(record, edits, t)
      for (const [i, button] of clubs.entries()) {
        const title = teamName(record, button.dataset.club)
        if (button.lastElementChild.textContent !== title) button.lastElementChild.textContent = title
        button.firstElementChild.style.backgroundColor = colors[i]
        button.title = title
        button.setAttribute('aria-pressed', String(team === button.dataset.club))
      }
      dashboard()
      if (mode === 'progress') progression?.paint(current, cache.cards, state)
      features = null
      if (mode === 'players') renderPlayer()
      if (mode === 'review') renderReview()
    }
    if (!drag) draw()
  }
  return {
    paint,
    open,
    enableProgression,
    reset,
    invalidate,
    pick,
    get overlay() {
      if (!active || !three || !current || current.reason) return null
      return { moment: current, selected: highlighted(), trace: features?.trace }
    },
    get editing() {
      return active && !!(draft || review)
    },
    get active() {
      return active
    }
  }
}

// A reference shape is useful even for cropped footage. Only plot measured
// dots and connecting lines when all ten outfield players have a unique slot.
function formationDiagram(out, formation, direction) {
  const fit = formationFit(out, { kind: 'formation', formation, direction })
  const slots = fit.slots.length ? fit.slots : formationSlots(formation, direction)
  const dots = slots.map(({ xy: [x, y] }) => `<circle class="slot" cx="${x}" cy="${y}" r="2.45"/>`).join('')
  const paths = fit.slots
    .map(({ p, xy: [x, y] }) => `<path class="matchLine" d="M${x} ${y} L${p.xy.join(' ')}"/>`)
    .join('')
  const actual = fit.slots
    .map(
      ({ p }) =>
        `<circle class="observed" cx="${p.xy[0]}" cy="${p.xy[1]}" r="1.65"><title>${esc(p.label)}</title></circle>`
    )
    .join('')
  const title = formation + (actual ? ' 기준점과 선수 위치' : ' 기준 배치')
  return `<svg viewBox="-2 -2 109 72" role="img" aria-label="${esc(title)}">
    <g class="fieldLines">
      <path d="M0 0H105V68H0Z M52.5 0V68 M0 14H16.5V54H0 M105 14H88.5V54H105 M0 25H5.5V43H0 M105 25H99.5V43H105"/>
      <circle cx="52.5" cy="34" r="9.15"/>
    </g>${paths}${dots}${actual}
  </svg>`
}

const sourceLink = (source, short = null) => {
  const { url, label } = tacticalSources[source]
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(label)}">${esc(short || label)} ↗</a>`
}
const topNames = (result) =>
  result.ranked.filter((p) => p.matched === result.ranked[0].matched).map((p) => p.title)
const fitText = (choice) => choice.formation + ' · 평균 차이 ' + valueOrDash(choice.mean)
const orientation = (result) =>
  !result.direction
    ? '양방향 비교'
    : (result.direction === 1 ? '오른쪽 →' : '왼쪽 ←') + ' · ' + (result.manual ? '직접 지정' : '골키퍼 기준 추정')
const shapeLabel = (result) => {
  const fit = result.formation
  if (!fit?.choices.length) return fit?.reason || '배치 비교 대기'
  const [a, b] = fit.choices
  if (fit.mirror) return a.formation + ' / ' + fit.mirror + ' · 방향 미확인' + (fit.weak ? ' · 차이 큼' : '')
  return fitText(a) + (fit.weak ? ' · 차이 큼' : fit.close ? ' · ' + b.formation + '도 유사' : '')
}
function styleNotes(result, t, pinned) {
  const best = result.ranked[0]
  const lines = [
    '',
    time(t, true) + ' · 장면별 전술 비교 · ' + orientation(result),
    '관측 구간 ' + time(result.start, true) + ' ~ ' + time(result.end, true),
    best ? '가장 가까운 전술 · ' + topNames(result).join(' / ') : '판단 보류 · ' + result.reason,
    '선수 배치 · ' + shapeLabel(result),
    '핵심 두 조건을 포함한 3개 이상 일치가 기준입니다. 수치는 관측 조건 수이며 팀 전체의 전술을 확정하지 않습니다.'
  ]
  const selected = result.profiles.find((p) => p.id === pinned && !p.qualified)
  for (const p of selected ? [...result.ranked, selected] : result.ranked) {
    if (!p.qualified) lines.push('직접 선택한 비교 · 후보 조건 미충족')
    lines.push(p.era + ' · ' + p.title + ' · ' + p.matched + '/4 · ' + p.example)
    for (const [i, c] of p.criteria.entries())
      lines.push(
        '  ' +
          (i < 2 ? '핵심 ' : '') +
          (c.pass == null ? '보류' : c.pass ? '일치' : '차이') +
          ' · ' +
          c.label +
          ' · ' +
          c.fact
      )
    const source = tacticalSources[p.source]
    lines.push('  ' + source.label + ' · ' + source.url)
  }
  return lines
}

function createStylePanel({ design, showReview, redraw, saved }) {
  const directions = new Map()
  const key = (team, f) => team + '/' + f.scene + '/' + (f.period || '')
  const directionFor = (team, f) => (f ? (directions.get(key(team, f)) ?? saved(team, f)) : 0)
  const changeDirection = (team, frame, direction) => {
    directions.set(key(team, frame), direction)
    redraw(team)
  }
  let ctx = null,
    result = null,
    era = 'auto',
    pinned = null,
    selected = null,
    layout = null
  const buttons = new Map()
  const listing = $('styleList')
  const labels = { '2-3-5': ' · 피라미드', '3-2-2-3': ' · WM', '4-2-4': ' · 브라질' }
  markup(
    'styleShape',
    option('auto', '가장 가까운 배치') + formations.map((f) => option(f, f + (labels[f] || ''))).join('')
  )
  markup('shapeCitation', sourceLink('formations', '배치 연구'))
  for (const [id, p] of Object.entries(tacticalStyles)) {
    const b = document.createElement('button')
    b.type = 'button'
    b.dataset.style = id
    b.innerHTML = `<span>${esc(p.title)}</span><small></small>`
    b.onclick = () => {
      pinned = id
      detail()
    }
    buttons.set(id, b)
  }
  function summary() {
    const { ranked, reason } = result
    const best = ranked[0],
      names = topNames(result)
    const multiple = names.length > 1
    const count = $('styleCount')
    set('styleLeadTitle', multiple ? '공동 1순위 · ' + names.length + '개' : '가장 가까운 전술')
    set('styleBest', best ? names.join(' · ') : '판단 보류')
    set(
      'styleQuick',
      best
        ? (multiple ? '전술 후보 ' + names.length + '개' : '유사 전술 · ' + best.title) + ' ' + best.matched + '/4'
        : '전술 비교 · 판단 보류'
    )
    count.hidden = !best
    set('styleCount', best ? '일치 ' + best.matched + '/4' : '')
    set('styleMatch', best ? (multiple ? '같은 수의 조건 충족' : best.era + ' · ' + best.example) : '관측 상태')
    set('styleBasis', best ? (multiple ? '전술 비교에서 각 조건을 확인하세요.' : best.summary) : reason)
    set('styleNearest', shapeLabel(result))
    $('styleNearest').title = orientation(result)
    $('stylePanel').classList.toggle('hasCandidate', !!best)
  }
  function diagram() {
    const choice = $('styleShape').value
    const fit = result.formation
    const ref = choice === 'auto' ? fit?.choices[0] : fit?.choices.find((p) => p.formation === choice)
    const available = !!ref
    const formation = ref?.formation || (choice === 'auto' ? '4-3-3' : choice)
    const direction = ref?.direction || result.direction || 1
    layout = { formation, direction }
    markup('styleDiagram', formationDiagram(available ? ctx.shape.out : [], formation, direction))
    set(
      'styleLegend',
      available
        ? '○ 기준 배치　● 관측 선수　' + (direction === 1 ? '→' : '←') + ' 기준'
        : '○ ' + formation + ' 기준 예시 · 선수 위치 미표시'
    )
    const correction = available ? fitText(ref) : fit?.reason || '배치 비교 대기'
    const warning = available && ref.mean > 8 ? ' · 차이 큼' : ''
    const hint =
      fit?.mirror && choice === 'auto'
        ? '반대 방향의 ' + fit.mirror + '도 같은 배치입니다. 공격 방향을 지정하세요.'
        : formationGuide[formation]
    set('styleShapeText', correction + warning + '. ' + hint)
    set('styleShapePlan', formation + ' 설계')
  }
  const entries = () =>
    Object.entries(tacticalStyles).map(([id, p]) => result.profiles.find((q) => q.id === id) || { ...p, id })
  function catalog() {
    const all = entries()
    const items =
      era === 'auto'
        ? all.sort((a, b) => Number(!!b.qualified) - Number(!!a.qualified) || (b.matched || 0) - (a.matched || 0))
        : all.filter((p) => p.era === era)
    selected = items.find((p) => p.id === pinned) || items[0]
    for (const b of $('styleEras').querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.era === era))
    for (const [id, b] of buttons) if (!items.some((p) => p.id === id)) b.remove()
    items.forEach((p, i) => {
      const b = buttons.get(p.id)
      b.setAttribute('aria-pressed', String(p.id === selected.id))
      b.classList.toggle('qualified', !!p.qualified)
      const count = p.matched == null || p.unknown === 4 ? '보류' : (p.qualified ? '후보 ' : '') + p.matched + '/4'
      if (b.lastElementChild.textContent !== count) b.lastElementChild.textContent = count
      if (listing.children[i] !== b) listing.insertBefore(b, listing.children[i] || null)
    })
  }

  function detail() {
    if (!ctx || !result || $('styleDetail').hidden) return
    catalog()
    const p = selected
    set('styleWindow', time(result.start, true) + ' – ' + time(result.end, true) + ' 관측')
    $('styleDirection').disabled = !ctx.last || !!ctx.reason
    $('styleDirection').value = String(directionFor(ctx.team, ctx.last?.frame))
    set('styleDirectionHint', result.direction ? orientation(result) : '방향 미확인 · 배치는 양방향 비교')
    set('styleTitle', p.title)
    set('styleTag', p.era + ' · ' + p.example)
    $('styleAuto').hidden = !pinned && era === 'auto'
    set('styleInfo', p.description)
    $('styleDecision').hidden = !p.criteria
    if (p.criteria) {
      const essential = p.criteria.slice(0, 2).filter((q) => q.pass).length
      const unavailable = p.criteria.slice(0, 2).some((q) => q.pass == null)
      const label = p.qualified
        ? '전술 후보'
        : unavailable
          ? '핵심 단서 부족'
          : essential < 2
            ? '핵심 조건 불일치'
            : '보조 단서 부족'
      $('styleDecision').dataset.status = p.qualified ? 'met' : unavailable ? 'wait' : 'adjust'
      set(
        'styleDecision',
        label +
          ' · 핵심 ' +
          essential +
          '/2 · 전체 ' +
          p.matched +
          '/4' +
          (p.unknown ? ' · 보류 ' + p.unknown : '')
      )
    }
    const checks = p.criteria
      ?.map((c, i) => {
        const desc = c.pass == null ? '보류' : c.pass ? '일치' : '차이'
        return `<div class="styleCheck" data-status="${c.pass == null ? 'wait' : c.pass ? 'met' : 'adjust'}">
        <b>${desc}</b><span>${i < 2 ? '<em>핵심</em> ' : ''}${esc(c.label)}</span><small>${esc(c.fact)}</small></div>`
      })
      .join('')
    markup('styleChecks', checks || '<p>' + esc(result.reason) + '</p>')
    markup(
      'styleCitation',
      sourceLink(p.source) + (p.id === 'positional' ? ' · ' + sourceLink('lanes', '다섯 통로') : '')
    )
    $('stylePlan').hidden = !p.plan
    if (p.plan) set('stylePlan', planKinds[p.plan].name + ' 설계')
    diagram()
  }
  function setEra(value) {
    pinned = null
    era = value
    detail()
    listing.scrollTop = 0
  }
  function expand(v) {
    $('styleDetail').hidden = !v
    $('styleToggle').setAttribute('aria-expanded', String(v))
    set('styleToggle', v ? '비교 접기' : '전술 비교')
    if (v) detail()
  }
  $('styleEras').onclick = (e) => {
    const era = e.target.closest('[data-era]')?.dataset.era
    if (era) setEra(era)
  }
  function show() {
    expand(true)
    setEra('auto')
  }
  $('styleQuick').onclick = () => {
    show()
    $('stylePanel').scrollIntoView?.({ block: 'nearest' })
    $('styleToggle').focus({ preventScroll: true })
  }
  $('styleToggle').onclick = () => {
    expand($('styleDetail').hidden)
    $('stylePanel').scrollIntoView?.({ block: 'nearest' })
  }
  $('styleDirection').onchange = () => {
    if (!ctx?.last) return
    changeDirection(ctx.team, ctx.last.frame, Number($('styleDirection').value))
  }
  $('styleShape').onchange = diagram
  $('styleAuto').onclick = () => setEra('auto')
  $('styleReview').onclick = showReview
  $('stylePlan').onclick = () => {
    if (selected?.plan) design({ kind: selected.plan })
  }
  $('styleShapePlan').onclick = () => {
    if (layout) design({ kind: 'formation', ...layout })
  }
  return {
    directionFor,
    changeDirection,
    clearDirections(frame, teams = ['H', 'A']) {
      for (const side of teams) directions.delete(key(side, frame))
    },
    show,
    reset() {
      directions.clear()
      ctx = result = selected = layout = pinned = null
      era = 'auto'
      $('styleShape').value = 'auto'
      expand(false)
    },
    paint(next, cards, visible) {
      ctx = next
      result = tacticalComparison(ctx, cards, { direction: directionFor(ctx.team, ctx.last?.frame) })
      if (visible) {
        summary()
        detail()
      }
    },
    notes() {
      return styleNotes(result, ctx.t, !$('stylePanel').hidden && !$('styleDetail').hidden ? pinned : null)
    }
  }
}
