import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createWatch } from '../web/watch.mjs'
import { separate, fieldLimit } from '../web/watch-layout.mjs'

const watchCSS = readFileSync(new URL('../web/watch.css', import.meta.url), 'utf8')

function room(t, { sport = 'soccer', store, blocked = false, image, styled = false, ResizeObserver } = {}) {
  const dom = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const win = dom.window,
    doc = win.document
  t.after(() => win.close())
  if (styled) doc.head.appendChild(doc.createElement('style')).textContent = watchCSS
  const $ = (id) => doc.getElementById('watch' + id)
  if (blocked)
    Object.defineProperty(win, 'localStorage', {
      get() {
        throw new win.DOMException('disabled', 'SecurityError')
      }
    })
  if (store) win.localStorage.setItem('sports-vision.watch-layout.v1', store)
  const player = doc.querySelector('article'),
    stage = doc.querySelector('section')
  win.HTMLCanvasElement.prototype.getContext = () => null
  if (ResizeObserver) win.ResizeObserver = ResizeObserver
  const jumps = []
  const watch = createWatch({ doc, player, stage, sport, image, seek: (time) => jumps.push(time) })
  const hud = $('Broadcast'),
    upper = hud.querySelector('.sv-hud-top'),
    lower = hud.querySelector('.sv-hud-bottom')
  // JSDOM has no CSS layout. Model the safe rectangle below the broadcast strip,
  // including a player that does not start at the viewport origin.
  const area = { width: 960, height: 460 }
  const box = (element, values) => {
    for (const k in values) Object.defineProperty(element, k, { get: () => values[k](), configurable: true })
  }
  hud.getBoundingClientRect = () => ({ left: 30, top: 50, width: area.width + 40, height: area.height + 110 })
  upper.getBoundingClientRect = () => ({ left: 50, top: 70, bottom: 130, height: 60 })
  box(hud, { clientWidth: () => area.width + 40, clientHeight: () => area.height + 110 })
  box(upper, { offsetTop: () => 20, offsetHeight: () => 60 })
  box(lower, {
    offsetLeft: () => 20,
    offsetTop: () => 90,
    offsetWidth: () => area.width,
    offsetHeight: () => area.height
  })
  lower.getBoundingClientRect = () => ({ left: 50, top: 140, width: area.width, height: area.height })
  for (const [id, w, h] of [
    ['Conversation', 480, 120],
    ['Wrapup', 480, 160],
    ['Mini', 210, 190]
  ]) {
    const el = $(id)
    box(el, { offsetWidth: () => (el.hidden ? 0 : w), offsetHeight: () => (el.hidden ? 0 : h) })
    el.getBoundingClientRect = () => ({
      left: 50 + Number.parseFloat(el.style.left || (id === 'Mini' ? area.width - w : 0)),
      top: 140 + Number.parseFloat(el.style.top || area.height - h),
      width: w,
      height: h
    })
  }
  function cue(t = 10, extra = {}, options = {}) {
    watch.update(
      t,
      () => ({
        t,
        at: t,
        start: t - 2,
        sport,
        scene: 1,
        sides: [
          { id: 'H', name: '블루' },
          { id: 'A', name: '옐로' }
        ],
        side: 'H',
        state: '공격',
        key: 'move',
        phase: '공격',
        good: '빈 공간을 잘 봤어요',
        facts: ['왼쪽'],
        board: extra.wait || sport === 'baseball' ? undefined : sport === 'soccer'
          ? { time: t, size: [105, 68], players: [{ id: 1, side: 'H', xy: [42, 30] }] }
          : { time: t, size: sport === 'tennis' ? [23.77, 10.97] : [28, 15], players: [{ id: 1, side: 'A', xy: [5, 6] }] },
        ...extra
      }),
      { playing: true, force: true, ...options }
    )
  }
  const pointer = (target, type, clientX, clientY) =>
    target.dispatchEvent(
      new win.MouseEvent('pointer' + type, { button: 0, clientX, clientY, bubbles: true, cancelable: true })
    )
  const adjust = (key, value) => {
    const input = $('Layout' + key)
    input.value = String(value)
    input.dispatchEvent(new win.Event('input', { bubbles: true }))
    input.dispatchEvent(new win.Event('change', { bubbles: true }))
  }
  const anchor = (x, y) => $('LayoutPanel').querySelector(`[data-anchor="${x},${y}"]`)
  const choose = (key) => $('LayoutPanel').querySelector(`[data-layout-card="${key}"]`).click()
  const escape = () =>
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  cue()
  watch.enter(false)
  return { $, win, doc, hud, lower, area, watch, cue, jumps, pointer, adjust, anchor, choose, escape }
}

test('해설과 미니 경기장의 배치·크기·투명도를 따로 설정하고 재입장과 종목 전환 때 복원한다', (t) => {
  const { $, win, lower, watch, cue, anchor, adjust, choose, jumps } = room(t)
  assert.ok($('Layout'), '전체 화면 배치 버튼')
  assert.ok($('LayoutPanel').hidden)
  $('Settings').click()
  $('Layout').click()
  assert.equal($('Settings').getAttribute('aria-expanded'), 'false')
  assert.equal($('Layout').getAttribute('aria-expanded'), 'true')
  assert.equal($('LayoutPanel').hidden, false)
  assert.equal($('LayoutAuto').getAttribute('aria-pressed'), 'true')
  anchor(0, 0).click()
  adjust('Size', 125)
  adjust('Transparency', 40)
  assert.equal($('Conversation').style.top, '0px')
  assert.equal(lower.style.getPropertyValue('--sv-text-opacity'), '0.6')
  assert.equal(lower.style.getPropertyValue('--sv-text-scale'), '1.25')
  choose('mini')
  assert.equal($('LayoutTransparency').value, '0')
  assert.equal($('LayoutSize').value, '100')
  adjust('Size', 85)
  adjust('Transparency', 15)
  anchor(1, 0.5).click()
  assert.equal($('Mini').style.left, '750px')
  assert.equal($('Mini').style.top, '135px')
  assert.equal(lower.style.getPropertyValue('--sv-mini-opacity'), '0.85')
  $('LayoutDone').click()
  assert.ok($('LayoutPanel').hidden)
  $('Views').querySelector('[data-watch-view="tilt"]').click()
  assert.equal($('Views').querySelector('[aria-pressed="true"]').textContent, '3D')
  cue(11)
  watch.leave()
  assert.ok(!$('Desk').hidden)
  watch.enter(false)
  assert.equal($('Conversation').style.top, '0px')
  assert.equal($('Mini').style.top, '135px')
  assert.deepEqual(jumps, [])
  const store = win.localStorage.getItem('sports-vision.watch-layout.v1')
  assert.ok(store)
  for (const sport of ['soccer', 'baseball', 'basketball', 'tennis']) {
    const other = room(t, { sport, store })
    other.$('Views').querySelector('[data-watch-view=real]').click()
    other.$('Layout').click()
    other.choose('text')
    assert.equal(other.$('LayoutSize').value, '125')
    assert.equal(other.$('LayoutTransparency').value, '40')
    other.choose('mini')
    assert.equal(other.$('LayoutSize').value, '85')
    assert.equal(other.anchor(1, 0.5).getAttribute('aria-pressed'), 'true')
    other.$('LayoutReset').click()
    assert.equal(other.$('Mini').dataset.camera, 'real')
    assert.equal(other.$('LayoutSize').value, '100')
    assert.equal(other.$('LayoutTransparency').value, '0')
    assert.equal(other.$('LayoutAuto').getAttribute('aria-pressed'), 'true')
    other.choose('text')
    assert.equal(other.$('LayoutTransparency').value, '0')
    assert.equal(other.lower.classList.contains('sv-placed'), false)
  }
})

test('버튼은 그대로 쓰고 카드만 끌어 옮긴다. 화면 밖은 제한하고 드래그 취소는 복원한다', (t) => {
  const { $, win, doc, area, pointer, cue, watch } = room(t)
  const camera = $('Views').querySelector('[data-watch-view="follow"]')
  pointer(camera, 'down', 830, 445)
  pointer(doc, 'move', 100, 100)
  pointer(doc, 'up', 100, 100)
  camera.click()
  assert.equal(camera.getAttribute('aria-pressed'), 'true')
  assert.equal(win.localStorage.getItem('sports-vision.watch-layout.v1'), null)
  const drag = (x, y, finish = 'up') => {
    const { left, top } = $('Mini').getBoundingClientRect()
    pointer($('Mini'), 'down', left + 15, top + 60)
    pointer(doc, 'move', x + 15, y + 60)
    pointer(doc, finish, x + 15, y + 60)
  }
  drag(425, 140)
  assert.equal($('Mini').style.left, '375px')
  assert.equal($('Mini').style.top, '0px')
  const saved = win.localStorage.getItem('sports-vision.watch-layout.v1')
  assert.ok(saved)
  drag(-1000, -1000, 'cancel')
  assert.equal($('Mini').style.left, '375px')
  assert.equal(win.localStorage.getItem('sports-vision.watch-layout.v1'), saved)
  area.width = 1220
  cue(12)
  assert.equal($('Mini').style.left, '505px')
  drag(2000, 2000)
  assert.equal($('Mini').style.left, '1010px')
  assert.equal($('Mini').style.top, '270px')
  drag(-500, -900)
  assert.equal($('Mini').style.left, '0px')
  assert.equal($('Mini').style.top, '0px')
  // A stale pointer must not commit when a watch is disposed.
  pointer($('Mini'), 'down', 63, 200)
  pointer(doc, 'move', 532, 355)
  const last = win.localStorage.getItem('sports-vision.watch-layout.v1')
  watch.dispose()
  pointer(doc, 'up', 580, 360)
  assert.equal(win.localStorage.getItem('sports-vision.watch-layout.v1'), last)
})

test('해설이 대기 설명으로 바뀌어도 유지되고, 근거·최근 장면을 읽을 때 배치가 방해하지 않는다', (t) => {
  const { $, watch, cue, lower, anchor, adjust, escape } = room(t)
  $('Layout').click()
  anchor(0.5, 0).click()
  adjust('Transparency', 35)
  escape()
  assert.ok($('LayoutPanel').hidden)
  assert.equal(watch.active, true)
  assert.equal($('Conversation').style.left, '240px')
  $('Why').click()
  assert.ok(!$('Facts').hidden)
  assert.ok(!lower.classList.contains('sv-placed'))
  escape()
  assert.ok($('Facts').hidden)
  assert.ok(lower.classList.contains('sv-placed'))
  $('History').click()
  assert.ok(!$('Log').hidden)
  assert.ok(!lower.classList.contains('sv-placed'))
  $('Layout').click()
  assert.ok($('Log').hidden)
  assert.equal($('Conversation').style.left, '240px')
  $('Clean').click()
  assert.ok($('LayoutPanel').hidden)
  assert.ok($('Mini').hidden)
  $('Clean').click()
  cue(13, { scene: null, wait: '경기 외 화면' })
  assert.ok(!$('Brief').hidden)
  assert.equal($('Conversation').style.left, '240px')
  assert.equal($('Conversation').style.top, '0px')
  assert.equal(lower.style.getPropertyValue('--sv-text-opacity'), '0.65')
  watch.reset(true)
  cue(25)
  assert.equal($('Conversation').style.left, '240px')
})

test('저장이 막히거나 잘못된 값이 들어와도 기본값을 제공하고 그 경기에서 조절할 수 있다', (t) => {
  for (const opts of [
    { blocked: true },
    { store: '{' },
    { store: '{"mini":null,"text":{"size":"0","anchor":["x",2],"transparency":null}}' }
  ]) {
    const { $, watch, adjust, anchor } = room(t, opts)
    $('Layout').click()
    assert.equal($('LayoutSize').value, '100')
    assert.equal($('LayoutTransparency').value, '0')
    assert.equal($('LayoutAuto').getAttribute('aria-pressed'), 'true')
    anchor(0, 0).click()
    adjust('Size', 115)
    adjust('Transparency', 55)
    watch.leave()
    watch.enter(false)
    $('Layout').click()
    assert.equal($('LayoutSize').value, '115')
    assert.equal($('LayoutTransparency').value, '55')
    assert.equal(anchor(0, 0).getAttribute('aria-pressed'), 'true')
  }
})

test('공 피하기는 위치를 지정하지 않은 카드에만 적용되고 자동 복원 시 크기와 투명도를 유지한다', (t) => {
  let point = [0.1, 0.94]
  const image = () => ({
    node: { getBoundingClientRect: () => ({ left: 50, top: 140, width: 960, height: 460 }) },
    aspect: 96 / 46,
    point
  })
  const { $, cue, anchor, adjust, choose, lower } = room(t, { image })
  $('Layout').click()
  anchor(0, 1).click()
  adjust('Transparency', 30)
  adjust('Size', 105)
  $('LayoutDone').click()
  cue(12)
  assert.equal($('Conversation').style.top, '340px')
  assert.equal($('Mini').style.top, '270px')
  point = [0.98, 0.93]
  cue(13)
  assert.equal($('Conversation').style.top, '340px')
  assert.equal($('Mini').style.top, '0px')
  $('Layout').click()
  choose('text')
  $('LayoutAuto').click()
  assert.equal($('LayoutTransparency').value, '30')
  assert.equal($('LayoutSize').value, '105')
  assert.notEqual(lower.style.getPropertyValue('--watch-shift'), '-270px')
})

test('좁은 세로·가로와 큰 화면에서 두 카드의 9×9 위치를 모두 대조한다', () => {
  const grid = [0, 0.5, 1].flatMap((x) => [0, 0.5, 1].map((y) => [x, y]))
  for (const [w, h, sw, sh, mw, mh] of [
    [304, 145, 186, 145, 108, 115],
    [365, 590, 365, 170, 175, 163],
    [466, 183, 320, 183, 136, 132],
    [790, 235, 560, 130, 220, 185],
    [930, 520, 500, 175, 209, 222],
    [1380, 660, 700, 148, 302, 274],
    [1880, 881, 1120, 280, 634, 486]
  ]) {
    function box([u, v], width, height) {
      return { x: Math.round((w - width) * u), y: Math.round((h - height) * v), w: width, h: height }
    }
    for (const a of grid)
      for (const b of grid)
        for (const flip of [false, true]) {
          const speech = box(a, sw, sh),
            field = box(b, mw, mh)
          const [first, second] = flip ? [field, speech] : [speech, field]
          const initial = { ...first }
          separate(first, second, w, h)
          assert.ok(
            speech.x + sw + 10 <= field.x ||
              field.x + mw + 10 <= speech.x ||
              speech.y + sh + 10 <= field.y ||
              field.y + mh + 10 <= speech.y
          )
          for (const c of [speech, field]) {
            assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= w && c.y + c.h <= h)
          }
          if (
            initial.x >= second.w + 10 ||
            w - initial.x - initial.w >= second.w + 10 ||
            initial.y >= second.h + 10 ||
            h - initial.y - initial.h >= second.h + 10
          )
            assert.deepEqual(first, initial)
        }
  }
})

test('같은 자리에 놓으면 마지막으로 직접 지정한 카드가 우선이고 숨긴 카드를 위한 공간은 남기지 않는다', (t) => {
  const { $, choose, anchor, win, cue } = room(t)
  $('Layout').click()
  anchor(1, 1).click()
  choose('mini')
  anchor(1, 1).click()
  assert.equal($('Mini').style.left, '750px')
  assert.equal($('Mini').style.top, '270px')
  const saved = win.localStorage.getItem('sports-vision.watch-layout.v1')
  assert.notDeepEqual([$('Conversation').style.left, $('Conversation').style.top], ['480px', '340px'])
  $('MapToggle').click()
  cue(13)
  assert.ok($('Mini').hidden)
  assert.deepEqual([$('Conversation').style.left, $('Conversation').style.top], ['480px', '340px'])
  $('MapToggle').click()
  cue(14)
  assert.equal(win.localStorage.getItem('sports-vision.watch-layout.v1'), saved)
  assert.notDeepEqual([$('Conversation').style.left, $('Conversation').style.top], ['480px', '340px'])
  choose('text')
  anchor(1, 1).click()
  assert.deepEqual([$('Conversation').style.left, $('Conversation').style.top], ['480px', '340px'])
  assert.notDeepEqual([$('Mini').style.left, $('Mini').style.top], ['750px', '270px'])
})

test('투명도만 바꾸면 원래의 자동 배치를 그대로 사용하고 기본 화면에 배치 효과를 남기지 않는다', (t) => {
  const { $, lower, adjust, watch, anchor, cue } = room(t)
  $('Layout').click()
  adjust('Transparency', 75)
  assert.equal($('LayoutTransparencyValue').value, '75%')
  assert.equal(lower.style.getPropertyValue('--sv-text-opacity'), '0.25')
  assert.ok(!lower.classList.contains('sv-placed'))
  anchor(1, 0).click()
  cue(10.7, {}, { playing: false, endLabel: '영상 끝', startTime: 0 })
  assert.ok(!$('Wrapup').hidden)
  assert.deepEqual([$('Wrapup').style.left, $('Wrapup').style.top], ['480px', '0px'])
  watch.leave()
  assert.equal($('Wrapup').style.left, '')
  assert.equal($('Wrapup').style.top, '')
  assert.equal($('Wrapup').parentElement, $('Desk'))
})

test('세로 화면은 두 카드를 위아래로 놓을 수 있으면 미니 경기장 확대 폭을 보존한다', () => {
  assert.equal(fieldLimit(364, 553, 50, true), 364)
  assert.equal(fieldLimit(297, 430, 50, true), 297)
  assert.equal(fieldLimit(304, 140, 50, true), 124)
  assert.equal(fieldLimit(304, 140, 50, false), 138)
  for (let width = 290; width <= 1700; width += 17)
    for (let height = 135; height <= 970; height += 13) {
      const extra = width < 740 ? 50 : height < 310 ? 72 : 90
      const w = fieldLimit(width, height, extra, true)
      const h = Math.ceil(((w - 12) * 296) / 456) + extra
      assert.ok(w <= width && w >= 108)
      assert.ok(width - w - 10 >= 170 || height - h - 10 >= 130)
    }
})

test('손가락으로 긴 해설 본문은 스크롤하고 제목은 끌 수 있고 조절 중인 값은 종료할 때 저장한다', (t) => {
  const { $, doc, win, watch } = room(t)
  const speech = $('Conversation'),
    kicker = $('Speech').querySelector('.sv-kicker')
  Object.defineProperty(speech, 'scrollHeight', { value: 380 })
  Object.defineProperty(speech, 'clientHeight', { value: 120 })
  const touch = (el, type, x, y, id = 4) => {
    const event = new win.MouseEvent('pointer' + type, { clientX: x, clientY: y, bubbles: true, cancelable: true })
    Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: id } })
    el.dispatchEvent(event)
  }
  touch($('Comment'), 'down', 70, 530)
  touch(doc, 'move', 70, 280)
  touch(doc, 'up', 70, 280)
  assert.equal(speech.style.top, '')
  touch(kicker, 'down', 76, 499)
  touch(doc, 'move', 80, 281, 9)
  assert.equal(speech.style.top, '')
  touch(doc, 'move', 76, 159)
  touch(doc, 'up', 76, 159)
  assert.equal(speech.style.top, '0px')
  $('Layout').click()
  const size = $('LayoutSize')
  size.value = '140'
  size.dispatchEvent(new win.Event('input', { bubbles: true }))
  assert.equal($('LayoutSizeValue').value, '140%')
  assert.equal($('LayoutSize').getAttribute('aria-valuetext'), '140%')
  watch.leave()
  watch.enter(false)
  $('Layout').click()
  assert.equal($('LayoutSize').value, '140')
  assert.equal($('Conversation').style.top, '0px')
  assert.ok(!doc.querySelector('.sv-dragging'))
})

test('선택한 칸에서 방향키로 위치를 조절해도 영상은 이동하지 않는다', (t) => {
  const { $, win, doc, anchor, jumps } = room(t)
  $('Layout').click()
  anchor(0.5, 0.5).focus()
  for (const [key, x, y] of [
    ['ArrowRight', 1, 0.5],
    ['ArrowDown', 1, 1],
    ['ArrowRight', 1, 1],
    ['ArrowUp', 1, 0.5],
    ['ArrowLeft', 0.5, 0.5]
  ]) {
    const e = new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    doc.activeElement.dispatchEvent(e)
    assert.equal(e.defaultPrevented, true)
    assert.equal(doc.activeElement, anchor(x, y))
    assert.equal(anchor(x, y).getAttribute('aria-pressed'), 'true')
  }
  assert.deepEqual(jumps, [])
})

test('기본 하단 해설과 음성 자막은 공이 양쪽 카드를 오가거나 사라져도 움직이지 않는다', async (t) => {
  const { voiceLines } = await import('../web/voice-track.mjs')
  let point
  const picture = { left: 0, top: 0, width: 1280, height: 720 }
  const image = () => ({ node: { getBoundingClientRect: () => picture }, aspect: 16 / 9, point })
  const { $, watch, cue, lower, hud, doc } = room(t, { image })
  const geometry = (el, values) => {
    for (const [key, value] of Object.entries(values))
      Object.defineProperty(el, key, { value, configurable: true })
  }
  hud.getBoundingClientRect = () => picture
  hud.querySelector('.sv-hud-top').getBoundingClientRect = () => ({ bottom: 71 })
  geometry(lower, { offsetLeft: 18, offsetTop: 468, offsetWidth: 1244, offsetHeight: 234 })
  geometry($('Conversation'), { offsetLeft: 0, offsetTop: 74, offsetWidth: 691, offsetHeight: 160 })
  geometry($('Mini'), { offsetLeft: 972, offsetTop: 0, offsetWidth: 271, offsetHeight: 234 })
  let time = 10
  function check(next, extra) {
    point = next
    cue((time += 0.2), extra)
    assert.equal(lower.style.getPropertyValue('--watch-shift'), '')
    assert.ok(!lower.classList.contains('sv-placed'))
    for (const id of ['Conversation', 'Mini']) assert.equal($(id).style.top, '')
  }
  check([0.2, 0.92])
  check(null, { wait: '선수 위치 확인 중' })
  assert.ok($('PastLines').querySelector('.sv-latest'))
  watch.audio.bind({
    track: {
      version: 1,
      language: 'ko',
      lines: voiceLines([{ text: '빠른 전환입니다.', start: 10.4, end: 10.5 }], 0, 14)
    }
  })
  for (const p of [[0.88, 0.9], [0.88, 0.16], [0.2, 0.95], null, [0.2, 0.2], [0.86, 0.8]]) {
    check(p)
    const caption = doc.getElementById('voiceCaption')
    assert.ok($('Conversation').contains(caption) && !caption.hidden)
  }
  $('MapToggle').click()
  check([0.2, 0.95])
  $('Clean').click()
  assert.ok($('Conversation').hidden)
  $('Clean').click()
  check([0.2, 0.95])
})

test('자동 위치를 직접 선택한 항목만 공을 피하고 재입장과 초기화에 반영한다', (t) => {
  let point = [0.98, 0.94]
  const image = () => ({
    node: { getBoundingClientRect: () => ({ left: 50, top: 140, width: 960, height: 460 }) },
    aspect: 96 / 46,
    point
  })
  const { $, cue, lower, choose, watch, adjust, anchor, area } = room(t, { image })
  $('Layout').click()
  assert.match($('LayoutHint').textContent, /하단/)
  adjust('Size', 110)
  adjust('Transparency', 25)
  choose('mini')
  $('LayoutAuto').click()
  $('LayoutDone').click()
  cue(10.5)
  assert.equal($('Mini').style.top, '0px')
  assert.equal($('Conversation').style.top, '340px')
  point = [0.98, 0.06]
  cue(10.7)
  assert.equal($('Mini').style.top, '270px')
  point = [0.15, 0.95]
  cue(10.9)
  assert.equal($('Conversation').style.top, '340px')
  $('Layout').click()
  choose('text')
  $('LayoutAuto').click()
  assert.match($('LayoutHint').textContent, /공을 피해/)
  $('LayoutDone').click()
  cue(11.1)
  assert.equal($('Conversation').style.top, '0px')
  assert.equal($('Mini').style.top, '270px')
  watch.leave()
  watch.enter(false)
  cue(11.3)
  assert.equal($('Conversation').style.top, '0px')
  assert.equal(lower.style.getPropertyValue('--sv-text-scale'), '1.1')
  assert.equal(lower.style.getPropertyValue('--sv-text-opacity'), '0.75')
  $('Layout').click()
  choose('text')
  assert.match($('LayoutAuto').getAttribute('aria-label'), /공 피하기/)
  $('LayoutAuto').click()
  assert.match($('LayoutAuto').getAttribute('aria-label'), /하단/)
  assert.equal($('Conversation').style.top, '340px')
  area.width = 500
  area.height = 590
  $('LayoutDone').click()
  point = [0.9, 0.93]
  cue(11.4)
  assert.equal($('Conversation').style.top, '470px')
  area.width = 960
  area.height = 460
  $('Layout').click()
  anchor(0.5, 1).click()
  $('LayoutDone').click()
  point = [0.4, 0.95]
  cue(11.5)
  assert.equal($('Conversation').style.top, '340px')
  $('Layout').click()
  $('LayoutReset').click()
  $('LayoutDone').click()
  cue(11.7)
  assert.ok(!lower.classList.contains('sv-placed'))
  assert.equal(lower.style.getPropertyValue('--watch-shift'), '')
})

test('MS-47 · 가로 320×180과 맞춤 배치에서 설명·시각·버튼이 해설과 코트를 침범하지 않는다', (t) => {
  const { $, lower, hud, adjust, choose, anchor } = room(t, { sport: 'tennis' })
  const mini = $('Mini'),
    speech = $('Conversation'),
    panel = $('Tactic').parentElement
  const pixels = (v) => Number.parseFloat(v) || 0
  const size = (key) => pixels(lower.style.getPropertyValue('--sv-' + key))
  const measure = (el, values) => {
    for (const [key, get] of Object.entries(values)) Object.defineProperty(el, key, { configurable: true, get })
  }
  const bounds = (el) => ({
    x: pixels(el.style.left),
    y: pixels(el.style.top),
    w: el.offsetWidth,
    h: el.offsetHeight
  })
  for (const [width, height, fieldWidth, maxNote = 100] of [
    [312, 79, 132, 55],
    [304, 132, 108, 68],
    [359, 163, 108, 87],
    [304, 360, 245],
    [454, 218, 144],
    [352, 508, 228],
    [740, 405, 245]
  ]) {
    let annotation = 0
    const deck = height === 79
    measure(hud, { clientWidth: () => width + (deck ? 8 : 16), clientHeight: () => height + (deck ? 38 : 48) })
    measure(lower, { offsetWidth: () => width, offsetHeight: () => height })
    measure(mini, {
      offsetWidth: () => Math.min(fieldWidth, size('field-max')),
      offsetHeight: () =>
        deck
          ? Math.round(((mini.offsetWidth - 58) * 296) / 456 + 26)
          : Math.round((mini.offsetWidth * 296) / 456 + (height <= 218 ? 48 : height <= 402 ? 54 : 60))
    })
    measure(speech, {
      offsetWidth: () => Math.min(450, size('text-max')),
      offsetHeight: () => Math.min(170, size('text-height'))
    })
    measure(panel, {
      offsetWidth: () => pixels(panel.style.width) || mini.offsetWidth,
      offsetHeight: () => annotation
    })
    $('Layout').click()
    $('LayoutReset').click()
    const check = () => {
      const field = bounds(mini),
        text = bounds(speech)
      if (height === 163) assert.equal(panel.style.maxHeight, '87px')
      assert.ok(text.w >= 170 && text.h >= (deck ? 20 : 60), JSON.stringify(text))
      const note = {
        w: panel.offsetWidth,
        h: annotation,
        x: panel.style.left ? field.x + 1 + pixels(panel.style.left) : field.x,
        y: panel.style.top.startsWith('calc')
          ? field.y + field.h + 3
          : panel.style.top
            ? field.y + 1 + pixels(panel.style.top)
            : field.y - annotation - 3
      }
      const boxes = annotation ? [field, text, note] : [field, text]
      for (const [i, a] of boxes.entries()) {
        assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height, JSON.stringify(boxes))
        for (const b of boxes.slice(i + 1))
          assert.ok(
            a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
            JSON.stringify(boxes)
          )
      }
      return field
    }
    if (height <= 163) {
      const original = check()
      assert.equal(speech.tabIndex, 0)
      for (annotation of [36, maxNote, 31, 0]) {
        adjust('Transparency', 5)
        assert.deepEqual(check(), original)
      }
    }
    for (const x of [0, 0.5, 1])
      for (const y of [0, 0.5, 1]) {
        choose('mini')
        anchor(x, y).click()
        choose('text')
        for (const tx of [0, 0.5, 1])
          for (const ty of [0, 0.5, 1]) {
            for (annotation of [0, 36, maxNote]) {
              anchor(tx, ty).click()
              check()
            }
          }
      }
    $('LayoutDone').click()
  }
})

test('MS-80 · 네 종목에서 글자와 상자 크기를 따로 미리 보고 저장하며 선택 초기화는 나머지 설정을 지킨다', (t) => {
  for (const sport of ['soccer', 'baseball', 'basketball', 'tennis']) {
    const store = JSON.stringify({ text: { size: 120, transparency: 20 }, mini: { font: 999 }, status: true })
    const { $, doc, win, lower, watch, choose, adjust, anchor, escape, jumps } = room(t, { sport, store })
    const value = (key) => lower.style.getPropertyValue('--sv-' + key)
    const quick = $('LayoutQuick')
    quick.getClientRects = () => [{}]
    quick.click()
    choose('text')
    assert.equal(quick.getAttribute('aria-expanded'), 'true')
    assert.equal($('LayoutSize').value, '120')
    assert.equal($('LayoutFont').value, '100')
    $('LayoutFont').value = '135'
    $('LayoutFont').dispatchEvent(new win.Event('input', { bubbles: true }))
    assert.equal($('LayoutFontValue').value, '135%')
    assert.equal($('LayoutFont').getAttribute('aria-valuetext'), '135%')
    assert.equal(value('text-font'), '1.35')
    assert.equal(value('text-scale'), '1.2')
    assert.equal(value('mini-font'), '1')
    escape()
    assert.equal(doc.activeElement, quick)
    assert.equal(quick.getAttribute('aria-expanded'), 'false')
    quick.click()
    choose('mini')
    adjust('Font', 85)
    adjust('Size', 145)
    adjust('Transparency', 30)
    anchor(1, 0).click()
    assert.equal(value('mini-font'), '0.85')
    assert.equal(value('mini-scale'), '1.45')
    assert.equal(value('text-font'), '1.35')
    watch.leave()
    watch.enter(false)
    $('Settings').click()
    $('Layout').click()
    choose('mini')
    assert.equal($('LayoutFont').value, '85')
    $('LayoutResetCard').click()
    assert.equal($('LayoutFont').value, '100')
    assert.equal($('LayoutSize').value, '100')
    assert.equal($('LayoutTransparency').value, '0')
    assert.equal($('Mini').style.top, sport === 'soccer' ? '' : '270px')
    choose('text')
    assert.equal($('LayoutFont').value, '135')
    assert.equal($('LayoutSize').value, '120')
    assert.equal($('LayoutTransparency').value, '20')
    assert.ok($('LayoutStatus').checked)
    $('LayoutReset').click()
    assert.equal(value('text-font'), '1')
    assert.equal(value('text-scale'), '1')
    assert.ok(!$('LayoutStatus').checked)
    assert.deepEqual(jumps, [])
  }
})

test('MS-80 · 필드 부재와 되감기 후에도 글자 크기는 필드 폭과 하단 배치에 영향을 주지 않는다', (t) => {
  const { $, lower, choose, adjust, cue, watch } = room(t)
  $('LayoutQuick').click()
  choose('mini')
  adjust('Size', 125)
  const pitch = lower.style.getPropertyValue('--sv-pitch')
  assert.ok(!$('Map').hidden)
  adjust('Font', 150)
  assert.equal(lower.style.getPropertyValue('--sv-pitch'), pitch)
  cue(16, { scene: null, wait: '경기 외 화면' })
  assert.ok($('Mini').hidden)
  assert.match($('LayoutHint').textContent, /표시/)
  adjust('Font', 120)
  watch.reset()
  cue(5)
  assert.ok(!$('Mini').hidden)
  assert.equal(lower.style.getPropertyValue('--sv-mini-font'), '1.2')
  assert.equal(lower.style.getPropertyValue('--sv-pitch'), pitch)
  assert.ok(lower.classList.contains('sv-soccer-dock'))
  $('Clean').click()
  assert.ok($('LayoutPanel').hidden)
  assert.ok($('Mini').hidden)
})

test('MS-80 · 낮은 화면에서 도구 아래 공간에 맞춰 배치 편집창 높이를 다시 계산한다', (t) => {
  const { $, area, cue, adjust } = room(t, { sport: 'basketball' })
  area.width = 304
  area.height = 79
  $('Settings').click()
  $('Layout').click()
  const panel = $('LayoutPanel')
  assert.ok(parseFloat(panel.style.maxHeight) <= 109)
  adjust('Font', 150)
  const short = parseFloat(panel.style.maxHeight)
  area.height = 500
  cue(12)
  assert.ok(parseFloat(panel.style.maxHeight) > short)
  $('LayoutDone').click()
  assert.ok(panel.hidden)
})

test('MS-80 · 축구 데모에서 필드 근거가 끊기고 다른 장면을 거쳐 되감아도 편집값을 유지한다', async (t) => {
  const { read, foot, moduleAt } = await import('./fixtures.mjs')
  const record = JSON.parse(read(foot, 'demo.json'))
  const reader = (await moduleAt(foot, 'commentary.mjs')).soccerReader()
  const edits = (await moduleAt(foot, 'match.mjs')).empty()
  const { $, watch, choose, adjust, lower } = room(t)
  const step = (time) => watch.update(time, (at) => reader(record, edits, at, ''), { force: true, playing: true })
  step(9)
  assert.ok(!$('Map').hidden)
  assert.ok($('Comment').textContent)
  $('LayoutQuick').click()
  choose('text')
  adjust('Font', 130)
  choose('mini')
  adjust('Font', 115)
  $('LayoutDone').click()
  step(14)
  assert.ok($('Mini').hidden)
  step(18)
  step(9)
  assert.ok(!$('Map').hidden)
  assert.equal(lower.style.getPropertyValue('--sv-mini-font'), '1.15')
  assert.equal(lower.style.getPropertyValue('--sv-text-font'), '1.3')
})

test('MS-80 · 축구 리얼 3D에서 위치만 바꾸거나 끌어도 자동 배치의 지도 폭을 유지한다', async (t) => {
  const { read, foot, moduleAt } = await import('./fixtures.mjs')
  const record = JSON.parse(read(foot, 'demo.json'))
  const reader = (await moduleAt(foot, 'commentary.mjs')).soccerReader()
  const edits = (await moduleAt(foot, 'match.mjs')).empty()
  const { $, win, doc, lower, area, watch, anchor, choose, adjust, pointer } = room(t, { styled: true })
  area.width = 1376
  area.height = 700
  const step = () => watch.update(19.8, (at) => reader(record, edits, at, ''), { force: true, playing: true })
  step()
  $('Views').querySelector('[data-watch-view=real]').click()
  assert.equal($('Mini').dataset.camera, 'real')
  assert.ok(!$('Mini').hidden)
  const pitch = () => parseFloat(lower.style.getPropertyValue('--sv-pitch'))
  const width = () => win.getComputedStyle($('Mini')).width
  assert.equal(pitch(), 303)
  assert.match(width(), /--sv-pitch/)
  $('LayoutQuick').click()
  choose('text')
  anchor(0, 0).click()
  assert.match(width(), /--sv-pitch/)
  assert.match(width(), /--sv-field-max/)
  assert.equal(pitch(), 303)
  choose('mini')
  anchor(1, 0).click()
  assert.equal(pitch(), 303)
  adjust('Size', 135)
  assert.equal(pitch(), 409)
  $('LayoutReset').click()
  $('LayoutDone').click()
  const box = $('Mini').getBoundingClientRect()
  pointer($('Mini'), 'down', box.left + 12, box.top + 12)
  pointer(doc, 'move', 650, 200)
  pointer(doc, 'up', 650, 200)
  assert.ok(lower.classList.contains('sv-placed'))
  assert.equal(pitch(), 303)
  assert.match(width(), /--sv-pitch/)
  area.width = 1200
  step()
  assert.equal(pitch(), 264)
  $('Clean').click()
  assert.ok($('Mini').hidden && $('Conversation').hidden)
  assert.ok(!lower.classList.contains('sv-soccer-style'))
  $('Clean').click()
  step()
  assert.equal(pitch(), 264)
})

test('MS-80 · 작은 축구 화면에서 최대 크기 해설과 작전의 스크롤을 키보드로 이용한다', (t) => {
  for (const [width, height] of [[568, 320], [320, 568]]) {
    const { $, area, doc, lower, win, choose, adjust, anchor } = room(t, { styled: true })
    area.width = width - 40
    area.height = height - 110
    for (const el of [$('Conversation'), $('Mini')]) {
      Object.defineProperties(el, { scrollHeight: { value: 560 }, clientHeight: { value: 150 } })
    }
    $('Layout').click()
    for (const key of ['text', 'mini']) {
      choose(key)
      adjust('Size', 160)
      adjust('Font', 150)
    }
    for (const fixed of [false, true]) {
      if (fixed) anchor(1, 1).click()
      for (const el of [$('Conversation'), $('Mini')]) {
        assert.equal(el.tabIndex, 0)
        el.focus()
        assert.equal(doc.activeElement, el)
        assert.equal(win.getComputedStyle(el).overflow, 'auto')
      }
      const pitch = parseFloat(lower.style.getPropertyValue('--sv-pitch'))
      assert.ok(pitch > 0 && pitch <= area.width)
      if (fixed) {
        const limit = parseFloat(lower.style.getPropertyValue('--sv-pitch-height'))
        assert.ok(limit > 0 && limit <= area.height)
        if (width === 320) assert.ok(limit <= area.height - 140)
      }
    }
  }
})

test('MS-80 · 야구·농구·테니스의 고정 지도에는 축구 폭 대신 기존 작전 공간 한도를 적용한다', (t) => {
  for (const sport of ['baseball', 'basketball', 'tennis']) {
    const { $, area, lower, choose, adjust, anchor, win } = room(t, { sport, styled: true })
    area.width = 528
    area.height = 210
    $('Layout').click()
    choose('mini')
    anchor(1, 0).click()
    adjust('Size', 160)
    const width = win.getComputedStyle($('Mini')).width
    assert.match(width, /--sv-field-max/)
    assert.doesNotMatch(width, /--sv-pitch/)
    assert.equal(lower.style.getPropertyValue('--sv-pitch'), '')
    assert.equal(parseFloat(lower.style.getPropertyValue('--sv-field-max')), fieldLimit(528, 210, 54, true, 180))
  }
})

test('MS-109 · 낮은 관전 화면에서 0.5배속 버튼과 복기 도구는 지도 밖에서 함께 스크롤된다', t => {
  for (const sport of ['tennis', 'baseball', 'basketball']) {
    const { $, area, win, lower, adjust } = room(t, { sport, styled: true })
    area.width = 280
    area.height = 70
    const panel = $('Tactic').parentElement
    const mini = $('Mini')
    Object.defineProperties(mini, { offsetWidth: { value: 108 }, offsetHeight: { value: 68 } })
    Object.defineProperties(panel, {
      offsetHeight: { get: () => Math.min(parseFloat(panel.style.maxHeight) || 0, panel.scrollHeight) },
      clientHeight: { get: () => panel.offsetHeight },
      scrollHeight: { get: () => $('ReviewSlow').hidden ? 0 : 120 }
    })
    $('Layout').click()
    const field = () => [mini.style.left, mini.style.top, lower.style.getPropertyValue('--sv-field-max')]
    const before = field()
    for (const id of ['ReviewSlow', 'ReviewTools', 'Tactic']) $(id).hidden = false
    adjust('Transparency', 5)
    assert.equal(panel.firstElementChild, $('ReviewSlow'))
    assert.equal(panel.parentElement, mini)
    assert.equal($('Map').parentElement, mini)
    assert.equal(win.getComputedStyle(panel).position, 'absolute')
    assert.equal(win.getComputedStyle(panel).overflow, 'auto')
    assert.equal(panel.tabIndex, 0)
    assert.ok(panel.clientHeight >= 26 && panel.clientHeight < area.height)
    assert.deepEqual(field(), before)
  }
})

test('MS-114 · 연속된 크기 알림을 다음 프레임에 한 번 반영하고 종료 시 취소한다', (t) => {
  let notify
  class ResizeObserver {
    constructor(callback) { notify = callback }
    observe() {}
    disconnect() {}
  }
  const { win, area, lower, watch } = room(t, { sport: 'basketball', ResizeObserver })
  const frames = new Map()
  let serial = 0
  win.requestAnimationFrame = (run) => (frames.set(++serial, run), serial)
  win.cancelAnimationFrame = (key) => frames.delete(key)
  Object.assign(area, { width: 280, height: 70 })
  notify()
  notify()
  assert.equal(frames.size, 1)
  assert.ok(!lower.classList.contains('sv-placed'))
  frames.get(serial)()
  frames.clear()
  assert.ok(lower.classList.contains('sv-placed'))
  notify()
  assert.equal(frames.size, 1)
  watch.dispose()
  assert.equal(frames.size, 0)
})
