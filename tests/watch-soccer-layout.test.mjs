import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createWatch } from '../web/watch.mjs'

const css = readFileSync(new URL('../web/watch.css', import.meta.url), 'utf8')

function viewer(t, sport = 'soccer') {
  const { window } = new JSDOM('<article><section></section></article>', {
    url: 'https://test.invalid',
    pretendToBeVisual: true
  })
  const doc = window.document
  doc.head.appendChild(doc.createElement('style')).textContent = css
  window.HTMLCanvasElement.prototype.getContext = () => null
  const player = doc.querySelector('article')
  const watch = createWatch({ doc, player, stage: player.firstChild, sport, seek() {} })
  t.after(() => {
    watch.dispose()
    window.close()
  })
  const $ = (id) => doc.getElementById('watch' + id)
  const lower = doc.querySelector('.sv-hud-bottom')
  // Model the area left after the score strip, transport and safe insets.
  const room = { width: 1376, height: 700 }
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
  return { $, lower, room, step, style: (el) => window.getComputedStyle(el) }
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
  assert.ok($('Map').hidden || $('Mini').hidden)
  assert.deepEqual(lane(), initial)
  step()
  // Exercise the same hidden parent as an unrecognised field on MS-78.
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
    const { $, lower, style } = viewer(t, sport)
    assert.ok($('Tactic').closest('.sv-play-panel'))
    assert.equal(style(lower).display, 'flex')
    assert.equal(lower.style.getPropertyValue('--sv-pitch'), '')
  }
})
