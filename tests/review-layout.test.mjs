// Exercise the actual documents, including the dynamically mounted watch controls.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { bb, foot, read, web } from './fixtures.mjs'
import { createWatch } from '../web/watch.mjs'

const desks = [
  ['baseball', bb, '#stage'],
  ['soccer', foot, '#monitor'],
  ['basketball', web, '#theatre'],
  ['tennis', web, '#theatre']
]
test('홈 · 네 종목의 중계 창 연결과 기록원용 중계 분석 설정을 구분하고 실경기, 예시와 계획판을 제공한다', t => {
  const { window } = new JSDOM(read(web, 'index.html'))
  t.after(() => window.close())
  const doc = window.document
  const cards = [...doc.querySelectorAll('.sports > article')]
  assert.deepEqual(cards.map(card => card.dataset.drop), desks.map(([sport]) => sport))
  for (const card of cards) {
    const sport = card.dataset.drop
    const label = doc.getElementById('tab-' + sport).textContent.trim()
    assert.equal(card.querySelector('h2').textContent, label)
    const [file, share, match, examples, plan] = card.querySelectorAll(':scope > .choices button, :scope > button, :scope > details')
    assert.equal(file.dataset.file, sport)
    assert.equal(file.textContent.trim(), label + ' 영상 열기')
    assert.equal(share.dataset.view, sport + ':screen')
    assert.equal(share.textContent.trim(), '중계 분석 설정')
    const live = card.querySelector('[data-watch="' + sport + ':live"]')
    assert.equal(live.textContent.trim(), '중계 창 연결')
    assert.ok(card.querySelector('.card-more').getAttribute('aria-controls').split(' ').includes(share.parentElement.id))
    assert.ok(match.dataset.view.startsWith(sport + ':'))
    assert.match(match.textContent.trim(), /^실경기 영상/)
    assert.match(examples.querySelector('summary').textContent.trim(), /^예시·설정/)
    assert.ok(examples.querySelectorAll('button').length > 0)
    assert.match(plan.textContent.trim(), /^전술 계획판/)
    assert.ok(plan.dataset.view.startsWith(sport + ':') && (plan.dataset.board || plan.dataset.coach))
  }
})

for (const [sport, dir, stageSelector] of desks) {
  test(sport + ' · 영상 제목, 재생 조작, 영상 도구, 해설의 순서와 접근성', t => {
    const { window } = new JSDOM(read(dir, dir === web ? 'court.html' : 'index.html'), {
      url: 'https://studio.test/', pretendToBeVisual: true
    })
    const doc = window.document
    t.after(() => window.close())
    const labels = selector => [...doc.querySelectorAll(selector)].map(button => button.textContent.trim())
    assert.deepEqual(labels('.top .results button'), ['전술 계획판', '경기 리포트', '결과 저장'])
    assert.deepEqual(labels('#coachBar [data-coach]').slice(0, 4), ['현재 전술', '작전 설계', '선수별 특징', '장면 리뷰'])
    const views = doc.querySelector('#reviewColumns .parkViews')
    assert.equal(views.getAttribute('role'), 'group')
    assert.match(views.getAttribute('aria-label'), /시점$/)
    assert.deepEqual(labels('#reviewColumns .parkViews button'), ['2D', '3D', '근접', '리얼 3D'])
    const cameras = [...views.querySelectorAll('button')]
    assert.deepEqual(cameras.map(button => button.id), ['flat', 'tilt', 'follow', 'real'])
    const initial = sport === 'baseball' ? 'follow' : 'tilt'
    for (const button of cameras) {
      assert.equal(button.tabIndex, 0)
      button.focus()
      assert.equal(doc.activeElement, button)
      assert.equal(button.getAttribute('aria-pressed'), String(button.id === initial))
    }
    const player = doc.querySelector('#reviewColumns .player')
    const stage = player.querySelector(stageSelector)
    const watch = createWatch({ player, stage, doc, sport })
    t.after(() => watch.dispose())
    const get = selector => {
      const found = player.querySelectorAll(selector)
      assert.equal(found.length, 1, selector)
      return found[0]
    }
    const order = [...player.querySelectorAll('*')]
    const sequence = [
      '.caption .sv-source', '.caption .sv-overlay', '.caption [aria-label="화면 확대"]',
      stageSelector, '.sv-scrub input[type=range]', '.sv-prev', '.sv-play', '.sv-next',
      '.sv-clock', '.sv-rate', '#videoOptions', '#videoTools', '#watchDesk'
    ].map(selector => order.indexOf(get(selector)))
    assert.deepEqual(sequence, [...sequence].sort((a, b) => a - b))
    assert.equal(get('.sv-play').getAttribute('aria-label'), '재생')
    assert.equal(get('.sv-rate').getAttribute('aria-label'), '재생 속도')
    assert.equal(get('.sv-rate').value, '1')
    assert.deepEqual([...get('.sv-rate').options].map(item => Number(item.value)), [0.25, 0.5, 1, 1.5, 2, 4])
    const button = get('#videoOptions'), tools = get('#videoTools')
    assert.equal(button.getAttribute('aria-controls'), tools.id)
    assert.equal(button.textContent.trim(), '영상 도구')
    assert.equal(button.querySelectorAll('svg[aria-hidden="true"]').length, 1)
    assert.equal(tools.hidden, true)
    for (const expand of [true, false, true]) {
      button.click()
      assert.equal(button.getAttribute('aria-expanded'), String(expand))
      assert.equal(tools.hidden, !expand)
      assert.equal(get('#watchDesk').hidden, false)
    }
    const field = doc.querySelector('#reviewColumns .park canvas')
    assert.ok(field)
    for (const id of ['watchBelowField', 'watchBelowDesk']) {
      get('#' + id).click()
      assert.equal(get('#' + id).getAttribute('aria-pressed'), 'true')
      assert.equal(get('.sv-below [aria-pressed=true]').id, id)
      assert.equal(doc.querySelector('#reviewColumns .park canvas'), field)
    }
    const menu = doc.getElementById('moreSources')
    const choices = doc.getElementById(menu.getAttribute('aria-controls'))
    assert.equal(menu.getAttribute('aria-expanded'), 'false')
    menu.click()
    assert.equal(menu.getAttribute('aria-expanded'), 'true')
    choices.querySelector('button').focus()
    choices.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    assert.equal(doc.activeElement, menu)
    assert.equal(menu.getAttribute('aria-expanded'), 'false')
    menu.click()
    choices.querySelector('button').click()
    assert.equal(menu.getAttribute('aria-expanded'), 'false')
    assert.equal(get('#watchBroadcast').parentElement, stage)
    assert.equal(doc.querySelectorAll('#reviewColumns .parkViews').length, 1)
  })
}
