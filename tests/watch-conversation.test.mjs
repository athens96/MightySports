import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createWatch } from '../web/watch.mjs'
import { voiceLines } from '../web/voice-track.mjs'

const css = readFileSync(new URL('../web/watch.css', import.meta.url), 'utf8')
function room(t) {
  const { window } = new JSDOM('<article><section></section></article>', {
    url: 'http://localhost/',
    pretendToBeVisual: true
  })
  t.after(() => window.close())
  const doc = window.document
  const style = doc.head.appendChild(doc.createElement('style'))
  style.textContent = css
  const player = doc.querySelector('article')
  const stage = doc.querySelector('section')
  const watch = createWatch({ doc, player, stage, sport: 'soccer', seek() {} })
  const $ = (id) => doc.getElementById('watch' + id)
  function visible(node) {
    for (let el = node; el; el = el.parentElement) {
      if (el.hidden || window.getComputedStyle(el).display === 'none') return false
    }
    return true
  }
  const lines = () =>
    [...$('Conversation').querySelectorAll('p, #voiceCaption b, #voiceCaption small, .sv-caption-past')]
      .filter(visible)
      .map((el) => el.textContent)
  const step = (time, good, extra = {}, opts = {}) =>
    watch.update(
      time,
      (t) => ({
        sport: 'soccer',
        t,
        at: t,
        start: 0,
        scene: 1,
        side: 'H',
        key: good,
        phase: good,
        good,
        priority: 3,
        facts: ['수비가 좁아졌어요'],
        next: '오른쪽도 보세요',
        ...(good ? {} : { wait: '선수 위치 확인 중' }),
        ...extra
      }),
      { playing: true, ...opts }
    )
  return { watch, $, step, lines, visible, window, doc }
}

test('기본 관전은 대기와 중복 판독 사이에도 최신 한 문장을 하단에 유지한다', async (t) => {
  const { watch, $, step, lines, visible, window } = room(t)
  const a = '왼쪽으로 전진합니다.'
  const b = '측면 돌파입니다.'
  const c = '뒤로 돌려요.\n' + '다시빈공간을찾아갑니다'.repeat(10)
  step(1, a)
  await watch.enter(false)
  const card = $('Conversation')
  card.scrollTop = 17
  assert.deepEqual(lines(), [a])
  for (const id of ['SpeechNext', 'Pulse', 'Facts']) assert.ok(!visible($(id)), id)
  step(1.2, '', { scene: null })
  assert.deepEqual(lines(), [a])
  assert.ok(visible($('PastLines').lastElementChild))
  assert.ok($('PastLines').lastElementChild.classList.contains('sv-latest'))
  for (let at = 2; at <= 12; at++) step(at, '')
  assert.deepEqual(lines(), [a])
  step(12.2, b)
  step(12.4, b, { key: '반복' })
  assert.deepEqual(lines(), [a, b])
  step(12.6, c)
  assert.deepEqual(lines(), [a, b, c])
  assert.equal(card.scrollTop, 17)
  assert.equal(window.getComputedStyle($('Comment')).whiteSpace, 'pre-wrap')
  assert.equal(window.getComputedStyle(card).flexDirection, 'column-reverse')
  $('More').click()
  assert.ok(visible($('SpeechNext')))
  $('More').click()
  $('Why').click()
  assert.ok(visible($('Facts')))
  $('ProofClose').click()
  step(12.8, '')
  assert.deepEqual(lines(), [a, b, c])
  step(13, '', { scene: 2 })
  assert.deepEqual(lines(), [])
  step(13.2, a)
  step(13.4, '', { wait: '광고' })
  assert.deepEqual(lines(), [])
  step(13.6, b)
  $('Clean').click()
  assert.deepEqual(lines(), [])
  $('Clean').click()
  step(13.8, c, {}, { discontinuity: true })
  assert.deepEqual(lines(), [c])
  $('Level').value = 'off'
  $('Level').dispatchEvent(new window.Event('change'))
  assert.deepEqual(lines(), [])
})

test('중계 음성이 있으면 같은 영역에서 자막만 읽고 장면 전환에 지운다', async (t) => {
  const { watch, step, lines, doc, $ } = room(t)
  watch.audio.bind({
    track: {
      version: 1,
      language: 'ko',
      lines: voiceLines(
        [
          { text: '중계입니다.', start: 0, end: 0.5 },
          { text: '패스입니다.', start: 0.6, end: 1 }
        ],
        0,
        2
      )
    }
  })
  step(0.5, '전진합니다.')
  await watch.enter(false)
  const caption = doc.getElementById('voiceCaption')
  assert.ok($('Conversation').contains(caption))
  assert.deepEqual(lines(), ['중계입니다.'])
  for (let time = 1; time <= 10; time++) {
    step(time, '')
    assert.deepEqual(lines(), ['중계입니다.', '패스입니다.'])
  }
  step(10.1, '오른쪽 수비가 좁혀옵니다.')
  assert.deepEqual(lines(), ['오른쪽 수비가 좁혀옵니다.'])
  step(0.5, '', {}, { discontinuity: true })
  assert.deepEqual(lines(), ['중계입니다.'])
  step(1, '', { scene: 2 })
  assert.deepEqual(lines(), [])
  await watch.leave()
  assert.equal(caption.parentElement, doc.querySelector('section'))
})

test('같은 장면의 유지 시간과 부분 문장 수정은 새 해설이 아니다', async (t) => {
  const { watch, step, lines, $, visible } = room(t)
  const a = '오른쪽을 엽니다.'
  step(1, a, { phase: '측면 공격' })
  await watch.enter(false)
  for (let at = 2; at <= 10; at++) {
    step(at, a, { phase: '측면 공격' })
    assert.deepEqual(lines(), [a], String(at))
  }
  step(10.1, '중앙에서')
  step(10.3, '중앙에서 왼쪽으로 전환합니다.')
  assert.deepEqual(lines(), [a, '중앙에서 왼쪽으로 전환합니다.'])
  step(10.5, '중앙에서 왼쪽으로 전환합니다.', { key: '다시 읽기' })
  assert.ok(visible($('Comment')))
  assert.equal($('PastLines').childElementCount, 1)
})

test('좁은 화면에서 이전 한 문장만 남기고 최신 문장은 대기 중에도 모두 읽을 수 있다', async (t) => {
  const { watch, step, lines, $, doc, window } = room(t)
  // jsdom has no box layout. Apply the container rules matching a 390×710 HUD.
  const style = doc.querySelector('style')
  const matches = (condition) =>
    condition.split(' or ').some((group) =>
      group.split(' and ').every((term) => {
        const q = term.match(/\((max|min)-(width|height):\s*(\d+)px\)/)
        if (!q) return false
        const size = q[2] === 'width' ? 390 : 710
        return q[1] === 'max' ? size <= Number(q[3]) : size >= Number(q[3])
      })
    )
  style.textContent = Array.from(style.sheet.cssRules, (rule) => {
    if (!rule.cssText.startsWith('@container')) return rule.cssText
    return rule.conditionText.startsWith('svHud ') && matches(rule.conditionText)
      ? Array.from(rule.cssRules, (r) => r.cssText).join('\n')
      : ''
  }).join('\n')
  const c = '전방 압박입니다.\n이어서 빈 공간을 보세요.\n' + '수비가좁아졌어요'.repeat(15)
  step(1, '첫 번째')
  await watch.enter(false)
  step(1.2, '두 번째')
  step(1.4, c)
  assert.deepEqual(lines(), ['두 번째', c])
  const current = window.getComputedStyle($('Comment'))
  assert.equal(current.fontWeight, '700')
  step(1.6, '')
  assert.deepEqual(lines(), ['두 번째', c])
  const held = window.getComputedStyle($('PastLines').lastElementChild)
  assert.equal(held.fontWeight, current.fontWeight)
  assert.equal(held.whiteSpace, 'pre-wrap')
  assert.notEqual(held.overflow, 'hidden')
})
