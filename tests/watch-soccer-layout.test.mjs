import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createWatch } from '../web/watch.mjs'

const css = readFileSync(new URL('../web/watch.css', import.meta.url), 'utf8')

function viewer(t, sport = 'soccer') {
  const { window } = new JSDOM(
    '<article><section id="monitor"><div id="image"><video></video></div></section></article>',
    {
      url: 'https://test.invalid',
      pretendToBeVisual: true
    }
  )
  const doc = window.document
  doc.head.appendChild(doc.createElement('style')).textContent = css
  window.HTMLCanvasElement.prototype.getContext = () => null
  const player = doc.querySelector('article')
  const picture = doc.getElementById('image')
  const watch = createWatch({ doc, player, stage: player.firstChild, sport, seek() {} })
  t.after(() => {
    watch.dispose()
    window.close()
  })
  const $ = (id) => doc.getElementById('watch' + id)
  const lower = doc.querySelector('.sv-hud-bottom')
  // Model the area left after the score strip, transport and safe insets.
  const room = { width: 1376, height: 700 }
  Object.defineProperties($('Broadcast'), {
    clientWidth: { get: () => room.width + 22 },
    clientHeight: { get: () => room.height + 109 }
  })
  Object.defineProperty(doc.querySelector('.sv-hud-top'), 'offsetHeight', { value: 92 })
  Object.defineProperty(picture, 'offsetHeight', { get: () => room.video || 0 })
  Object.defineProperties(lower, {
    offsetWidth: { get: () => room.width },
    offsetHeight: { get: () => room.height }
  })
  let time = 0
  function step(field = true) {
    watch.update(
      ++time,
      (t) => ({
        sport,
        t,
        at: t,
        scene: 1,
        side: 'H',
        phase: '공격',
        key: String(t),
        priority: 3,
        good: '왼쪽 공간으로 이동해요.',
        facts: ['수비가 좁아졌어요'],
        board: field
          ? { time: t, size: [105, 68], players: [{ id: 1, xy: [32, 26], side: 'H' }], ball: [33, 24] }
          : null
      }),
      { playing: true, smooth: false, force: true }
    )
  }
  step()
  watch.enter(false)
  return { $, lower, picture, room, step, style: (el) => window.getComputedStyle(el) }
}

test('축구는 지도 아래 작전과 출처를 두고, 필드가 사라져도 해설 열을 유지한다', (t) => {
  const { $, lower, step, style } = viewer(t)
  assert.ok(!$('Mini').hidden && !$('Map').hidden)
  assert.equal(style(lower).display, 'grid')
  assert.equal(style($('Map')).flexDirection, 'column')
  assert.ok(Number(style($('Tactic')).order) > Number(style($('Canvas')).order))
  assert.ok(Number(style($('MapCaption')).order) > Number(style($('Tactic')).order))
  const lane = () => [
    style(lower).gridTemplate,
    lower.style.getPropertyValue('--sv-pitch'),
    style($('Conversation')).gridArea
  ]
  const initial = lane()
  assert.equal(style($('Conversation')).justifySelf, 'center')
  step(false)
  assert.ok($('Mini').hidden)
  assert.deepEqual(lane(), initial)
  step()
  $('MapToggle').click()
  assert.ok($('Mini').hidden)
  assert.deepEqual(lane(), initial)
  $('MapToggle').click()
  assert.ok(!$('Mini').hidden)
  assert.deepEqual(lane(), initial)
})

test('세로에서는 해설을 맨 아래에 두고 낮은 가로 화면에서는 전술판 폭을 제한한다', (t) => {
  const { $, lower, room, step, style } = viewer(t)
  for (const [width, height, stack] of [
    [354, 580, true],
    [304, 110, false],
    [806, 244, false],
    [1860, 900, false]
  ]) {
    Object.assign(room, { width, height })
    step()
    const pitch = parseFloat(lower.style.getPropertyValue('--sv-pitch'))
    assert.ok(pitch >= 108 && pitch <= Math.min(320, width / 2))
    assert.equal(style($('Conversation')).gridArea, stack ? '2/1' : '1/1')
    assert.equal(style($('Mini')).gridArea, stack ? '1/1' : '1/2')
    if (!stack) assert.ok(width - pitch - 10 >= 170)
  }
  for (const id of ['Mini', 'Conversation']) {
    Object.defineProperty($(id), 'scrollHeight', { value: 300 })
    step()
    assert.equal($(id).tabIndex, 0)
  }
  $('Clean').click()
  assert.ok(!lower.classList.contains('sv-soccer-dock'))
  $('Clean').click()
  assert.ok(lower.classList.contains('sv-soccer-dock'))
  $('LayoutPanel').querySelector('[data-anchor="1,0"]').click()
  assert.ok(lower.classList.contains('sv-placed'))
  assert.ok(!lower.classList.contains('sv-soccer-dock'))
})

test('다른 종목은 기존 작전 패널과 하단 배치를 유지한다', (t) => {
  for (const sport of ['baseball', 'basketball', 'tennis']) {
    const { $, lower, style, room, step, picture } = viewer(t, sport)
    Object.assign(room, { width: 368, height: 665, video: 219 })
    step()
    assert.equal(picture.style.getPropertyValue('--sv-picture-shift'), '')
    assert.ok($('Tactic').closest('.sv-play-panel'))
    assert.equal(style(lower).display, 'flex')
    assert.equal(lower.style.getPropertyValue('--sv-pitch'), '')
  }
})

test('세로 여백만 재분배하고 필드·해설 전환과 무관하게 영상과 도구 사이를 비워 둔다', (t) => {
  const { $, lower, picture, room, step, style } = viewer(t)
  const shift = () => parseFloat(picture.style.getPropertyValue('--sv-picture-shift')) || 0
  const reserved = () => parseFloat(lower.style.getPropertyValue('--sv-picture-space'))
  // The 320×568 transport wraps, leaving a 464px HUD and 355px below the tools.
  for (const [width, height, video, stacked] of [
    [390, 775, 219, true],
    [375, 598, 211, false],
    [360, 571, 203, false],
    [360, 651, 203, false],
    [320, 464, 180, false]
  ]) {
    Object.assign(room, { width: width - 22, height: height - 109, video })
    step()
    const top = (height - video) / 2 + shift()
    const inset = parseFloat(lower.style.getPropertyValue('--sv-inset'))
    assert.ok(shift() < 0 && top >= inset)
    assert.ok(top + video < inset + reserved())
    assert.ok(reserved() < room.height)
    assert.equal(style($('Mini')).gridArea, stacked ? '1/1' : '1/2')
    assert.equal(style($('Conversation')).gridArea, stacked ? '2/1' : '1/1')
    assert.ok(lower.classList.contains('sv-below-picture'))
    if (stacked) assert.equal(top, 134)
    else {
      const pitch = parseFloat(lower.style.getPropertyValue('--sv-pitch'))
      const button = style($('Views').querySelector('button'))
      if (width === 320) {
        assert.ok(top >= 98 && top <= 104)
        assert.equal(pitch, 112)
        assert.equal(button.minHeight, '26px')
      }
      // JSDOM has no layout engine. Budget for a title, one-line note and source.
      const padding = 2 * (parseFloat(style($('Mini')).paddingTop) + 1)
      const views = parseFloat(button.minHeight) + parseFloat(style($('Views')).paddingBottom)
      const map = ((pitch - padding) * 296) / 456
      const tactic = 2 * parseFloat(style($('Tactic')).paddingTop) + 12 * 1.35 * 2.12
      assert.ok(padding + views + map + tactic + 19 <= room.height - reserved())
    }
    const fixed = [shift(), reserved()]
    for (const field of [false, true]) {
      step(field)
      assert.equal($('Mini').hidden, !field)
      assert.deepEqual([shift(), reserved()], fixed)
      assert.equal(style($('Conversation')).gridArea, stacked ? '2/1' : '1/1')
    }
    assert.equal(picture.style.width, '')
    assert.equal(picture.style.height, '')
    $('Clean').click()
    assert.equal(shift(), 0)
    $('Clean').click()
    assert.deepEqual([shift(), reserved()], fixed)
    $('LayoutPanel').querySelector('[data-anchor="0,0"]').click()
    assert.equal(shift(), 0)
    $('LayoutReset').click()
    assert.deepEqual([shift(), reserved()], fixed)
    room.video = height
    step()
    assert.equal(shift(), 0)
    assert.equal(reserved(), 0)
  }
  Object.assign(room, { width: 800, height: 245, video: 140 })
  step()
  assert.equal(shift(), 0)
})
