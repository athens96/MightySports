// Persist only relative positions and presentation preferences, never game data.
const storageKey = 'sports-vision.watch-layout.v1'
const names = { text: '해설', mini: '미니 경기장' }
const sizes = { min: 65, max: 160 }
const limit = 75
const gap = 10
const minCommentHeight = 130
// At 108px the longest play takes a title, two lines, a replay time
// and one row of controls. Keep room for a short scrollable comment too.
const playRoom = 108
const shortComment = 72
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const valid = (n, lo, hi) => Number.isFinite(n) && n >= lo && n <= hi

function card(raw) {
  const pos = raw?.anchor
  return {
    ...(typeof raw?.avoid === 'boolean' ? { avoid: raw.avoid } : {}),
    size: valid(raw?.size, sizes.min, sizes.max) && raw.size % 5 === 0 ? raw.size : 100,
    font: valid(raw?.font, 80, 150) && raw.font % 5 === 0 ? raw.font : 100,
    transparency: valid(raw?.transparency, 0, limit) && raw.transparency % 5 === 0 ? raw.transparency : 0,
    anchor: Array.isArray(pos) && pos.length === 2 && pos.every((v) => valid(v, 0, 1)) ? pos : null
  }
}

function preferences(raw) {
  const kept = { text: card(raw?.text), mini: card(raw?.mini), front: raw?.front === 'mini' ? 'mini' : 'text' }
  if (raw?.status === true) kept.status = true
  return kept
}

const anchors = [
  '왼쪽 위',
  '위 가운데',
  '오른쪽 위',
  '왼쪽 가운데',
  '가운데',
  '오른쪽 가운데',
  '왼쪽 아래',
  '아래 가운데',
  '오른쪽 아래'
]
  .map(
    (label, i) =>
      `<button type="button" data-anchor="${(i % 3) / 2},${Math.floor(i / 3) / 2}" aria-label="${label}" title="${label}" aria-pressed="false"></button>`
  )
  .join('')

export const layoutPanel = `
  <section id="watchLayoutPanel" role="group" aria-label="화면 배치" hidden>
    <div class="sv-layout-head">
      <strong>화면 배치</strong>
      <button id="watchLayoutSide" type="button" aria-label="배치 설정창 좌우 이동" title="설정창 좌우 이동">
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 10h16M6 6l-4 4 4 4m8-8 4 4-4 4"/></svg>
      </button>
      <div class="sv-layout-cards" role="group" aria-label="조절할 항목">
        <button type="button" data-layout-card="text" aria-pressed="true">해설</button>
        <button type="button" data-layout-card="mini" aria-pressed="false">미니 경기장</button>
      </div>
    </div>
    <div class="sv-layout-body">
      <div class="sv-layout-grid" role="group" aria-label="화면 위치">${anchors}</div>
      <div class="sv-layout-sliders">
        <label for="watchLayoutSize">상자 크기 <output id="watchLayoutSizeValue" for="watchLayoutSize"></output></label>
        <input id="watchLayoutSize" aria-label="상자 크기" type="range" min="${sizes.min}" max="${sizes.max}" step="5" value="100">
        <label for="watchLayoutFont">글자 크기 <output id="watchLayoutFontValue" for="watchLayoutFont"></output></label>
        <input id="watchLayoutFont" aria-label="글자 크기" type="range" min="80" max="150" step="5" value="100">
        <label for="watchLayoutTransparency">투명도 <output id="watchLayoutTransparencyValue" for="watchLayoutTransparency"></output></label>
        <input id="watchLayoutTransparency" aria-label="투명도" type="range" min="0" max="${limit}" step="5" value="0">
      </div>
    </div>
    <p id="watchLayoutHint" aria-live="polite"></p>
    <label class="sv-layout-status"><input id="watchLayoutStatus" type="checkbox"> 선수·공 인식 상태도 보기</label>
    <div class="sv-layout-actions">
      <button type="button" id="watchLayoutAuto" aria-pressed="true" aria-describedby="watchLayoutHint" title="선택한 항목만 공을 피해 이동">자동 위치</button>
      <button type="button" id="watchLayoutResetCard">선택 초기화</button>
      <button type="button" id="watchLayoutReset" title="해설과 미니 경기장 배치를 모두 기본값으로">전체 초기화</button>
      <button type="button" id="watchLayoutDone">완료</button>
    </div>
  </section>`

// The first rectangle gets priority. If there is no room on any side,
// slide it just far enough to keep both cards accessible. Never store
// these temporary offsets as the user's chosen position.
export function separate(first, second, width, height) {
  if (!first || !second) return
  const candidates = []
  for (const [axis, extent, space] of [
    ['x', 'w', width],
    ['y', 'h', height]
  ]) {
    const size = first[extent],
      other = second[extent]
    if (size + other + gap > space) continue
    const left = Math.max(first[axis], other + gap)
    const right = Math.min(first[axis], space - size - gap - other)
    for (const [a, b] of [
      [left, Math.min(second[axis], left - gap - other)],
      [right, Math.max(second[axis], right + size + gap)]
    ]) {
      const shift = Math.abs(first[axis] - a),
        travel = Math.abs(second[axis] - b)
      if (!shift && !travel) return
      candidates.push({ axis, a, b, shift, travel })
    }
  }
  const best = candidates.sort((a, b) => a.shift - b.shift || a.travel - b.travel)[0]
  if (best) {
    first[best.axis] = best.a
    second[best.axis] = best.b
  }
}

// Either stack the cards with enough room to read a comment, or leave
// enough width for a scrollable column. Use whichever allows a larger pitch.
export function fieldLimit(width, height, extras, withText, stackRoom = minCommentHeight) {
  const fit = (space) => Math.floor(((space - extras) * 456) / 296)
  const beside = Math.min(fit(height), width - 170 - gap)
  const stacked = fit(height - stackRoom - gap)
  const cap = withText ? Math.max(stacked, beside) : fit(height)
  return Math.min(width, Math.max(108, cap))
}

// Field height is the map's inner width × 296/456, plus padding,
// controls and a source line. Match the three HUD breakpoints in CSS.
function fieldExtras(width, height, observed) {
  if (!observed) return width <= 740 ? 50 : height <= 450 ? 72 : 90
  // The 2×2 view selector and padding use 58px of the card's width.
  if (height <= 165) return 26 - (58 * 296) / 456
  if (height <= 300) return 48
  return height <= 450 ? 54 : 60
}

function setStyle(element, key, value) {
  if (element.style.getPropertyValue(key) !== value) element.style.setProperty(key, value)
}

function pressed(button, on) {
  if (button.getAttribute('aria-pressed') !== String(on)) button.setAttribute('aria-pressed', String(on))
}

function position(el, anchor, width, height) {
  if (!el) return
  const w = el.offsetWidth,
    h = el.offsetHeight
  const x = Math.round(Math.max(0, width - w) * anchor[0])
  const y = Math.round(Math.max(0, height - h) * anchor[1])
  return { el, w, h, x, y }
}

export function watchLayout({ $, hud, upper, lower, reviewPanel, dock, beforeOpen, returnFocus, onStatus }) {
  const doc = hud.ownerDocument,
    win = doc.defaultView
  const button = $('Layout'),
    quick = $('LayoutQuick'),
    panel = $('LayoutPanel')
  const texts = [$('Conversation'), $('Wrapup')],
    mini = $('Mini')
  const soccer = !!hud.closest('[data-watch-sport="soccer"]')
  const picture = soccer && hud.parentElement.querySelector(':scope > #image')
  const textCard = () => texts.find((el) => !el.hidden && lower.contains(el))
  const cards = panel.querySelectorAll('[data-layout-card]')
  const places = panel.querySelectorAll('[data-anchor]')
  const sliders = [
    ['size', $('LayoutSize'), $('LayoutSizeValue')],
    ['font', $('LayoutFont'), $('LayoutFontValue')],
    ['transparency', $('LayoutTransparency'), $('LayoutTransparencyValue')]
  ]
  let state = preferences(),
    selected = 'text',
    dirty = false,
    pending = false,
    drag = null
  const panelOpen = () => !panel.hidden
  const editing = () => panelOpen() || !!drag?.moved
  // The responsive layout stays on the bottom edge. A manually pinned
  // commentary still leaves the unpinned pitch free to avoid the ball.
  const avoidsBall = (key) => !state[key].anchor && (state[key].avoid ?? (key === 'mini' && !!state.text.anchor))
  const custom = () =>
    state.text.anchor ||
    state.mini.anchor ||
    ((!soccer || !texts[1].hidden) && (state.text.size !== 100 || state.mini.size !== 100)) ||
    avoidsBall('text') ||
    avoidsBall('mini')
  const raised = new Set()
  const hidden = () => hud.hidden || !$('Log').hidden || !$('Facts').hidden

  function load() {
    // Another game in the same studio may have changed these settings.
    if (!dirty) {
      try {
        state = preferences(JSON.parse(win.localStorage.getItem(storageKey)))
      } catch {}
    }
    applyStyle()
    updateEditor()
    $('LayoutStatus').checked = !!state.status
  }
  function save() {
    // A local file or private window can disable storage. Changes still work
    // for the lifetime of the viewer, including leaving and re-entering it.
    pending = false
    dirty = true
    try {
      win.localStorage.setItem(storageKey, JSON.stringify(state))
      dirty = false
    } catch {}
  }

  function applyStyle() {
    for (const key of ['text', 'mini']) {
      setStyle(lower, '--sv-' + key + '-scale', String(state[key].size / 100))
      setStyle(lower, '--sv-' + key + '-font', String(state[key].font / 100))
      setStyle(lower, '--sv-' + key + '-opacity', String((100 - state[key].transparency) / 100))
    }
  }
  function hint() {
    if (!panelOpen()) return
    const current = selected === 'mini' ? !mini.hidden : !!textCard()
    const tip = !current
      ? names[selected] + ' 표시를 켜면 적용됩니다'
      : state[selected].anchor
        ? '위치 고정 · 화면에서 끌어 옮기세요'
        : avoidsBall(selected)
          ? '공을 피해 이동 · 자동 위치를 다시 누르면 하단 배치'
          : '하단 배치 · 자동 위치를 누르면 공을 피해 이동'
    if ($('LayoutHint').textContent !== tip) $('LayoutHint').textContent = tip
  }
  function updateEditor() {
    const target = state[selected]
    if (editing()) {
      if (lower.dataset.editing !== selected) lower.dataset.editing = selected
    } else delete lower.dataset.editing
    if (!panelOpen()) return
    for (const btn of cards) pressed(btn, btn.dataset.layoutCard === selected)
    for (const btn of places) pressed(btn, btn.dataset.anchor === target.anchor?.join(','))
    const auto = $('LayoutAuto')
    pressed(auto, !target.anchor)
    const motion = avoidsBall(selected)
    auto.title = names[selected] + (motion ? ' 하단에 자동 배치' : '만 공을 피해 이동')
    auto.setAttribute(
      'aria-label',
      names[selected] + ' 자동 위치' + (target.anchor ? '' : motion ? ' · 공 피하기' : ' · 하단')
    )
    for (const [key, input, output] of sliders) {
      const v = String(target[key])
      if (input.value !== v) input.value = v
      if (input.getAttribute('aria-valuetext') !== v + '%') input.setAttribute('aria-valuetext', v + '%')
      if (output.value !== v + '%') output.value = v + '%'
    }
    hint()
  }
  function change(persist = true) {
    applyStyle()
    updateEditor()
    dock()
    if (persist) save()
  }
  function close(focus = false) {
    if (drag) finish(null, true)
    if (!panelOpen()) return
    if (pending) save()
    panel.hidden = true
    button.setAttribute('aria-expanded', 'false')
    updateEditor()
    quick.setAttribute('aria-expanded', 'false')
    if (focus) {
      if (opener === quick && quick.getClientRects().length) quick.focus({ preventScroll: true })
      else returnFocus()
    }
    dock()
  }
  let opener
  button.onclick = quick.onclick = (event) => {
    if (panelOpen()) return close(true)
    opener = event.currentTarget
    beforeOpen()
    if (mini.hidden && textCard()) selected = 'text'
    else if (!mini.hidden && !textCard()) selected = 'mini'
    panel.hidden = false
    panel.scrollTop = 0
    quick.setAttribute('aria-expanded', 'true')
    button.setAttribute('aria-expanded', 'true')
    updateEditor()
    panel.querySelector('[data-layout-card][aria-pressed="true"]').focus({ preventScroll: true })
    dock()
  }
  $('LayoutSide').onclick = () => panel.classList.toggle('sv-layout-left')
  $('LayoutDone').onclick = () => close(true)
  // Detection counts help when a camera angle gives no reading. They are not
  // commentary, so a viewer has to ask for them.
  $('LayoutStatus').onchange = (e) => {
    if (e.target.checked) state.status = true
    else delete state.status
    save()
    onStatus?.()
  }
  $('LayoutResetCard').onclick = () => {
    state[selected] = card()
    raised.delete(selected)
    change()
  }
  $('LayoutReset').onclick = () => {
    const was = state.status
    state = preferences()
    $('LayoutStatus').checked = false
    change()
    if (was) onStatus?.()
  }
  $('LayoutAuto').onclick = () => {
    state[selected].avoid = !avoidsBall(selected)
    state[selected].anchor = null
    change()
  }
  for (const btn of cards)
    btn.onclick = () => {
      selected = btn.dataset.layoutCard
      updateEditor()
    }
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
  places.forEach((btn, i) => {
    btn.onclick = () => {
      state[selected].anchor = btn.dataset.anchor.split(',').map(Number)
      state.front = selected
      change()
    }
    btn.onkeydown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !Object.hasOwn(directions, e.key)) return
      e.preventDefault()
      const [dx, dy] = directions[e.key]
      const next = places[clamp(Math.floor(i / 3) + dy, 0, 2) * 3 + clamp((i % 3) + dx, 0, 2)]
      next.focus({ preventScroll: true })
      next.click()
    }
  })
  for (const [key, input] of sliders) {
    input.oninput = () => {
      state[selected][key] = Number(input.value)
      if (key === 'size') state.front = selected
      pending = true
      change(false)
    }
    input.onchange = () => {
      if (state[selected][key] !== Number(input.value)) input.oninput()
      if (pending) save()
    }
  }

  function suspend() {
    if (!lower.classList.contains('sv-placed')) return
    lower.classList.remove('sv-placed')
    for (const el of [...texts, mini]) {
      el.style.removeProperty('left')
      el.style.removeProperty('top')
    }
  }
  // Reserve the same column through camera cuts, even with no field.
  // Use the actual space between the top tools and the transport.
  function soccerDock(active, placed, inset) {
    const docked = active && !placed
    lower.classList.toggle('sv-soccer-style', active)
    lower.classList.toggle('sv-soccer-dock', docked)
    let lift = 0
    if (active) {
      const width = lower.offsetWidth,
        height = lower.offsetHeight
      const narrow = width < 620
      // Move the whole centred picture only when there is letterbox space.
      // Padding leaves the measured dock height independent of its contents.
      let reserved = 0
      if (narrow && picture && hud.clientHeight > hud.clientWidth) {
        const video = picture.offsetHeight
        const spare = Math.floor((hud.clientHeight - video) / 2) - inset
        // Leave 164px for a compact pitch, controls, two tactic lines and source.
        const extra = height - video - 8 - 164
        if (video && spare >= 24 && extra >= 0) {
          const above = Math.min(40, Math.floor(spare / 5), extra)
          lift = spare - above
          reserved = above + video + 8
        }
      }
      setStyle(lower, '--sv-picture-space', reserved + 'px')
      // Compute the same pitch width for presets and drags, including the
      // first render of a saved position. Only the grid moves the video.
      const room = height - reserved
      const stack = narrow && room >= 360
      const compact = reserved > 0 && room < 190
      const pitch = stack
        ? Math.min(210, width * 0.48, room * 0.5)
        : compact
          ? 112
          : Math.min(320, Math.max(128, width * 0.22), Math.max(108, height * 0.65), width * 0.38)
      const maxPitch = stack ? width : Math.max(108, width - 170 - gap)
      setStyle(lower, '--sv-pitch', Math.round(clamp(pitch * state.mini.size / 100, 108, maxPitch)) + 'px')
      lower.classList.toggle('sv-stacked', docked && stack)
      lower.classList.toggle('sv-below-picture', docked && reserved > 0)
      lower.classList.toggle('sv-compact-pitch', docked && compact)
    } else lower.classList.remove('sv-stacked', 'sv-below-picture', 'sv-compact-pitch')
    if (picture) setStyle(picture, '--sv-picture-shift', docked && lift ? -lift + 'px' : '')
  }
  function scrollTarget(el, active) {
    const scroll = active && !el.hidden && el.scrollHeight > el.clientHeight
    if (scroll !== el.hasAttribute('tabindex')) {
      if (scroll) el.tabIndex = 0
      else el.removeAttribute('tabindex')
    }
  }
  // While reading evidence the cards return to the review grid.
  function arrange(available, avoid) {
    hint()
    if (panelOpen() && hud.clientHeight) {
      const room = hud.clientHeight - upper.offsetTop - upper.offsetHeight - 12
      setStyle(panel, 'max-height', Math.max(0, room) + 'px')
    }
    for (const key of ['text', 'mini']) if (!avoidsBall(key)) raised.delete(key)
    const playPanel = reviewPanel(hud)
    const field = mini.hidden ? null : mini
    const observed = !!(field && playPanel)
    const compact = observed && hud.clientHeight > 0 && hud.clientHeight <= 370
    // A short commentary column can scroll before the first source
    // button. Make the text itself reachable by keyboard in this layout.
    if (playPanel && texts[0].hasAttribute('tabindex') !== compact) {
      if (compact) texts[0].tabIndex = 0
      else texts[0].removeAttribute('tabindex')
    }
    const visible = available && !hidden()
    const placed = visible && (custom() || compact)
    if (!placed) suspend()
    else if (!lower.classList.contains('sv-placed')) lower.classList.add('sv-placed')
    const soccerStyle = soccer && visible && texts[1].hidden
    const inset = upper.offsetTop + upper.offsetHeight + (soccerStyle ? 6 : compact ? 4 : 10)
    if (placed || soccerStyle) setStyle(lower, '--sv-inset', inset + 'px')
    if (soccer) {
      soccerDock(soccerStyle, placed, inset)
      if (!placed) {
        scrollTarget(texts[0], visible)
        scrollTarget(mini, visible)
      }
    }
    if (!placed) {
      playPanel?.classList.remove('sv-side-play')
      if (playPanel?.hasAttribute('style')) playPanel.removeAttribute('style')
      if (playPanel) {
        if (observed && visible) {
          const height = hud.clientHeight - upper.offsetTop - upper.offsetHeight - lower.offsetLeft - gap
          const portrait = hud.clientWidth <= 740 && hud.clientHeight > 450
          setStyle(lower, '--sv-note-room', Math.max(1, portrait ? field.offsetHeight : height - field.offsetHeight) + 'px')
        }
        if (!visible) lower.style.removeProperty('--sv-note-room')
        scrollTarget(playPanel, observed && visible)
      }
      // Keep the full-width commentary immediately above the field in
      // portrait. The attached play uses the free side of the same row.
      if (available && observed && hud.clientWidth <= 740 && hud.clientHeight > 450) {
        const room = hud.clientHeight - upper.offsetTop - upper.offsetHeight - field.offsetHeight
        setStyle(lower, '--sv-speech-room', Math.max(60, room - lower.offsetLeft - 2 * gap) + 'px')
        setStyle(lower, '--sv-play-width', Math.min(245, lower.offsetWidth - field.offsetWidth - gap) + 'px')
      }
      return false
    }
    const speech = textCard()
    const width = lower.offsetWidth,
      height = lower.offsetHeight
    if (!width || !height) return true

    const extras = fieldExtras(hud.clientWidth, hud.clientHeight, observed)
    const stackRoom = observed ? playRoom + shortComment : minCommentHeight
    const maxField = fieldLimit(width, height, extras, !!speech || observed, stackRoom)
    setStyle(lower, '--sv-field-max', maxField + 'px')
    if (soccerStyle) {
      // A tall tactic may overflow the pitch. Keep room for commentary
      // above it when the two cards cannot fit side by side.
      const stack = speech && field && field.offsetWidth + 170 + gap > width
      setStyle(lower, '--sv-pitch-height', (stack ? Math.max(1, height - minCommentHeight - gap) : height) + 'px')
    }
    const fieldBox = position(field, state.mini.anchor || [1, 1], width, height)
    // When even a short replay would cross the top controls, share the
    // commentary column instead. Choose the column before measuring the
    // text so line wrapping cannot flip the choice on the next resize.
    const side = observed && height - fieldBox.h < playRoom
    let panelHeight = 0
    if (observed) {
      playPanel.classList.toggle('sv-side-play', side)
      // Long tactics at large type can share the column with commentary.
      // Reserve three short lines on narrow displays, leaving room for
      // the controls and replay time even above a wrapped transport.
      const narrow = hud.clientWidth < 640 && hud.clientHeight <= 300
      const reserve = narrow ? Math.max(Math.floor(height / 3), height - shortComment) : Math.floor(height / 3)
      const noteRoom = side ? height - Math.min(shortComment, reserve) : height - fieldBox.h
      setStyle(playPanel, 'max-height', Math.max(1, noteRoom - 4) + 'px')
      setStyle(playPanel, 'width', side ? Math.min(245, width - fieldBox.w - gap) + 'px' : '')
      scrollTarget(playPanel, true)
      const measured = playPanel.offsetHeight
      if (measured) panelHeight = measured + 4
    }
    const beside = fieldBox && height - fieldBox.h - gap < stackRoom
    setStyle(lower, '--sv-text-max', (beside ? Math.max(1, width - fieldBox.w - gap) : width) + 'px')
    const stacked = fieldBox && speech && speech.offsetWidth + fieldBox.w + gap > width
    const textHeight = height - (side || stacked ? panelHeight : 0)
    setStyle(lower, '--sv-text-height', Math.max(1, textHeight - (stacked ? fieldBox.h + gap : 0)) + 'px')
    if (soccer) {
      if (!playPanel) scrollTarget(texts[0], true)
      scrollTarget(mini, !playPanel)
    }
    const textBox = position(speech, state.text.anchor || [0, 1], width, textHeight)
    const pair = { text: textBox, mini: fieldBox }
    const primary = state.mini.anchor && (!state.text.anchor || state.front === 'mini') ? 'mini' : 'text'
    for (const [key, box] of Object.entries(pair)) {
      if (!box || !avoidsBall(key)) continue
      if (avoid(box, raised.has(key))) {
        raised.add(key)
        box.y = 0
      } else raised.delete(key)
    }
    // Include the annotation in collision checks without changing the
    // stored court anchor. Top-pinned courts read downwards.
    const below = panelHeight && !side && fieldBox.y < (height - fieldBox.h) / 2
    if (panelHeight && !side) {
      fieldBox.h += panelHeight
      fieldBox.y = clamp(fieldBox.y - (below ? 0 : panelHeight), 0, height - fieldBox.h)
    }
    separate(pair[primary], pair[primary === 'text' ? 'mini' : 'text'], width, side ? 0 : height)
    if (panelHeight) {
      if (side) {
        const room = playPanel.offsetWidth + gap
        const left = textBox ? textBox.x < fieldBox.x : fieldBox.x >= (width - fieldBox.w) / 2
        fieldBox.x = left ? Math.max(room, fieldBox.x) : Math.min(width - room - fieldBox.w, fieldBox.x)
        if (textBox) textBox.y += panelHeight
        setStyle(playPanel, 'left', (left ? -room : fieldBox.w + gap) - 1 + 'px')
        setStyle(playPanel, 'top', -fieldBox.y - 1 + 'px')
      } else {
        if (!below) fieldBox.y += panelHeight
        setStyle(playPanel, 'left', '')
        setStyle(playPanel, 'top', below ? 'calc(100% + 4px)' : '')
      }
      setStyle(playPanel, 'bottom', side || below ? 'auto' : '')
    }
    for (const b of [textBox, fieldBox])
      if (b) {
        setStyle(b.el, 'left', b.x + 'px')
        setStyle(b.el, 'top', b.y + 'px')
      }
    return true
  }

  // Capture on the stable parent so a new comment, empty pitch or camera
  // switch mid-drag cannot divert pointerup to the video transport.
  function start(e) {
    if (
      drag ||
      hidden() ||
      e.button !== 0 ||
      e.isPrimary === false ||
      e.target.closest('button,a,input,select,textarea,[contenteditable],.sv-play-panel[tabindex]')
    )
      return
    const el = e.target.closest('#watchMini,#watchConversation,#watchWrapup')
    if (!el || el.hidden || !lower.contains(el)) return
    if (
      e.pointerType === 'touch' &&
      (!panelOpen() || soccer) &&
      (el !== mini || mini.hasAttribute('tabindex')) &&
      el.scrollHeight > el.clientHeight &&
      !e.target.closest('.sv-kicker,.sv-row')
    )
      return
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height) return
    const key = el === mini ? 'mini' : 'text'
    drag = {
      key,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      dx: e.clientX - box.left,
      dy: e.clientY - box.top,
      before: state[key].anchor,
      front: state.front
    }
    if (panelOpen()) {
      selected = key
      updateEditor()
    }
    try {
      lower.setPointerCapture(e.pointerId)
    } catch {}
    doc.addEventListener('pointermove', move, true)
    doc.addEventListener('pointerup', release, true)
    doc.addEventListener('pointercancel', cancel, true)
    lower.addEventListener('lostpointercapture', cancel)
    win.addEventListener('blur', cancel)
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.id) return
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return
      drag.moved = true
      state.front = selected = drag.key
      state[selected].anchor = [0, 0]
      hud.classList.add('sv-dragging')
      dock()
    }
    const el = drag.key === 'mini' ? mini : textCard()
    if (!el || el.hidden || hidden()) return finish(null, true)
    if (e.cancelable) e.preventDefault()
    const bounds = lower.getBoundingClientRect()
    const relative = (value, total) => (total > 0 ? clamp(value / total, 0, 1) : 0)
    state[drag.key].anchor = [
      relative(e.clientX - bounds.left - drag.dx, bounds.width - el.offsetWidth),
      relative(e.clientY - bounds.top - drag.dy, bounds.height - el.offsetHeight)
    ]
    updateEditor()
    dock()
  }
  function release(e) {
    finish(e, false)
  }
  function cancel(e) {
    finish(e, true)
  }
  function finish(e, undo) {
    if (!drag || (e?.pointerId !== undefined && drag.id !== e.pointerId)) return
    const last = drag
    drag = null
    doc.removeEventListener('pointermove', move, true)
    doc.removeEventListener('pointerup', release, true)
    doc.removeEventListener('pointercancel', cancel, true)
    lower.removeEventListener('lostpointercapture', cancel)
    win.removeEventListener('blur', cancel)
    if (lower.hasPointerCapture?.(last.id)) lower.releasePointerCapture(last.id)
    if (!last.moved) return
    hud.classList.remove('sv-dragging')
    if (undo) {
      state[last.key].anchor = last.before
      state.front = last.front
    }
    change(!undo)
  }
  lower.addEventListener('pointerdown', start)
  function dispose() {
    close()
    suspend()
    lower.removeEventListener('pointerdown', start)
  }
  return {
    load,
    resetDock: () => raised.clear(),
    arrange,
    close,
    dispose,
    get open() {
      return panelOpen() || !!drag
    },
    get status() {
      return !!state.status
    }
  }
}
