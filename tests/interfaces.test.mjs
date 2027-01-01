// Compare the two standalone pages with their production stylesheets. No video,
// network or running browser is required. jsdom doesn't lay out media queries,
// so select each viewport's rules before comparing the computed declarations.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { bb, foot, web, read } from './fixtures.mjs'

function screen(t, dir, width, studio = false) {
  const { window } = new JSDOM(read(dir, dir === web ? 'court.html' : 'index.html'))
  t.after(() => window.close())
  const doc = window.document
  const css = doc.createElement('style')
  css.textContent = read(dir, dir === web ? 'court.css' : 'style.css')
  if (studio) css.textContent += '\n' + read(web, 'watch.css')
  doc.head.append(css)
  const declarations = Array.from(css.sheet.cssRules, (rule) => {
    if (rule.type === window.CSSRule.STYLE_RULE) return rule.cssText
    const max = rule.media?.mediaText.match(/^\(max-width:\s*(\d+)px\)$/)
    return max && width <= Number(max[1]) ? Array.from(rule.cssRules, (r) => r.cssText).join('\n') : ''
  })
  css.textContent = declarations.join('\n')
  return (selector, property) => {
    const node = doc.querySelector(selector)
    assert.ok(node, selector)
    const value = window.getComputedStyle(node).getPropertyValue(property).replaceAll(/\s/g, '')
    assert.ok(value, selector + ' ' + property)
    return value
  }
}

test('홈과 각 종목의 창 제목과 머리글에 Mighty Sports가 표시된다', (t) => {
  for (const [dir, file] of [[web, 'index.html'], [web, 'court.html'], [bb, 'index.html'], [foot, 'index.html']]) {
    const { window } = new JSDOM(read(dir, file))
    t.after(() => window.close())
    const { document } = window
    assert.match(document.title, /\bMighty Sports\b/)
    assert.equal(document.querySelector('.brand').textContent.trim(), 'Mighty Sports')
    if (dir === web && file === 'index.html') {
      assert.equal(document.querySelector('.brand').getAttribute('aria-label'), 'Mighty Sports 홈')
      assert.equal(document.querySelector('h1').textContent, '해설과 함께 경기 보기')
    }
  }
})

for (const width of [1280, 880, 720, 390]) {
  test(`야구와 축구의 조작 위치와 판독 패널을 맞춘다 (${width}px)`, (t) => {
    const baseball = screen(t, bb, width)
    const soccer = screen(t, foot, width)
    const compare = (selector, ...keys) => {
      for (const key of keys) assert.equal(soccer(selector, key), baseball(selector, key), selector + ' ' + key)
    }
    compare(':root', '--ink', '--green', '--card', '--bg', '--line', '--gold', '--board', 'font-size')
    compare('main', 'width')
    compare('main h1', 'font-size', 'line-height')
    compare('.top', 'display', 'margin')
    compare('.results button:last-child', 'font-size', 'padding', 'border-radius')
    compare('#sources .inputs button', 'font-size', 'padding', 'border-radius')
    compare('.player .caption', 'padding', 'font-size')
    compare('.panel', 'border-radius')
    compare('.park', 'background-color', 'color')
    compare('.parkViews button', 'padding', 'font-size')
    compare('.autoSummary', 'color')
    compare('.playbook', 'padding', 'font-size', 'color')
    compare('.playbook h2', 'font-size')
    compare('.tacticNav select', 'height', 'font-size')
    compare('#playTactic', 'padding', 'font-size')
    compare('.routeKey', 'font-size', 'color')
    for (const selector of ['.columns', '.columns.lower']) {
      if (width > 790) {
        compare(selector, 'display', 'grid-template-columns', 'gap')
        assert.equal(baseball(selector, 'display'), 'grid')
      } else {
        assert.equal(baseball(selector, 'flex-direction'), 'column')
        assert.equal(soccer(selector, 'grid-template-columns'), 'minmax(0,1fr)')
        compare('.inputs', 'width')
      }
    }
  })
}

test('단독 기록실은 같은 순서로 입력, 인식 표시, 경기장, 수집 내역을 제공한다', (t) => {
  for (const dir of [bb, foot]) {
    const { window } = new JSDOM(read(dir, 'index.html'))
    t.after(() => window.close())
    const doc = window.document
    const ids = Array.from(doc.querySelectorAll('[id]'), (node) => node.id)
    assert.equal(new Set(ids).size, ids.length)
    for (const icon of doc.querySelectorAll('use')) assert.ok(doc.querySelector(icon.getAttribute('href')))
    assert.equal(doc.querySelector('header').hidden, false)
    assert.equal(doc.querySelector('.brand').textContent.trim(), 'Mighty Sports')
    assert.equal(doc.querySelector('.results button:last-child').textContent.trim(), '결과 저장')
    assert.deepEqual(
      Array.from(doc.querySelectorAll('#sources [aria-label="영상 입력"] button'), (b) => b.textContent.trim()),
      ['녹화 파일 열기', '중계 창 연결']
    )
    const [video, field] = doc.querySelector('.columns').children
    const overlay = video.querySelector('.caption #overlayOn')
    assert.equal(overlay.checked, dir === foot)
    overlay.click()
    assert.equal(overlay.checked, dir === bb)
    assert.ok(video.querySelector('video'))
    assert.ok(field.querySelector('.park canvas'))
    assert.equal(field.querySelectorAll('.parkViews button[aria-pressed="true"]').length, 1)
    assert.equal(field.querySelector('.autoSummary h2').textContent, '영상에서 찾은 플레이')
    assert.match(doc.querySelector('.lower h2').textContent, /수집 내역/)
  }
})

for (const width of [1280, 880, 720, 390]) {
  test(
    '농구와 테니스의 기본 영상, 코트와 전술 도구가 축구와 같은 폭과 조작 간격을 쓴다 (' + width + 'px)',
    (t) => {
      const court = screen(t, web, width),
        soccer = screen(t, foot, width)
      const compare = (selector, ...keys) => {
        for (const k of keys) assert.equal(court(selector, k), soccer(selector, k), selector + ' ' + k)
      }
      compare(':root', '--ink', '--green', '--card', '--line', '--bg', '--board', '--gold', 'font-size')
      compare('main', 'width')
      compare('main h1', 'font-size', 'line-height')
      compare('.top', 'margin', 'display')
      compare('#sources .inputs button', 'font-size', 'padding', 'border-radius')
      compare('.results button:last-child', 'font-size', 'padding', 'border-radius')
      compare('.player .caption', 'padding', 'font-size')
      compare('.panel', 'border-radius')
      compare('.park', 'background-color', 'color')
      compare('.parkViews button', 'padding', 'font-size')
      compare('.fieldTools button', 'font-size', 'padding')
      compare('.playbook', 'padding', 'font-size', 'color')
      compare('.playbook h2', 'font-size')
      compare('.tacticNav select', 'height', 'font-size')
      compare('#playTactic', 'padding', 'font-size')
      compare('.routeKey', 'font-size', 'color')
      compare('#reviewColumns', 'grid-template-columns', 'gap')
      if (width <= 790) compare('.inputs', 'width')
    }
  )
}

for (const width of [1280, 880, 720, 390]) {
  test(`일반 화면의 시점 네 개는 한 줄로 같은 간격을 유지한다 (${width}px)`, (t) => {
    for (const dir of [bb, foot, web]) {
      const style = screen(t, dir, width, true)
      const group = '#reviewColumns .parkViews'
      assert.equal(style(group, 'display'), 'inline-flex')
      assert.equal(style(group, 'width'), 'auto')
      assert.equal(style(group, 'flex-wrap'), 'nowrap')
      assert.equal(style(group, 'gap'), '2px')
      for (const id of ['flat', 'tilt', 'follow', 'real']) {
        const button = group + ' button#' + id
        assert.equal(style(button, 'padding'), '0px10px')
        assert.equal(style(button, 'min-width'), '40px')
        assert.equal(style(button, 'height'), '28px')
      }
    }
  })

  test('네 종목이 같은 순서로 시점, 계획, 선수, 리뷰와 리포트로 이어진다 (' + width + 'px)', (t) => {
    const base = screen(t, foot, width)
    for (const dir of [bb, web]) {
      const styling = screen(t, dir, width)
      for (const [selector, keys] of [
        ['#coachToggle', ['background-color', 'color']],
        ['#coachBar', ['border-radius', 'padding', 'gap']],
        ['.coachTabs', ['gap']]
      ]) {
        for (const key of keys)
          assert.equal(styling(selector, key), base(selector, key), dir + ' ' + selector + ' ' + key)
      }
      const { window } = new JSDOM(read(dir, dir === web ? 'court.html' : 'index.html'))
      t.after(() => window.close())
      const doc = window.document,
        labels = (selector) => Array.from(doc.querySelectorAll(selector), (item) => item.textContent.trim())
      assert.deepEqual(labels('.top .results button'), ['전술 계획판', '경기 리포트', '결과 저장'])
      assert.deepEqual(labels('#coachBar [data-coach]'), ['현재 전술', '작전 설계', '선수별 특징', '장면 리뷰'])
      assert.deepEqual(labels('#coachBar .coachViews button'), ['전술도', '3D 경기장'])
      assert.deepEqual(labels('#reviewColumns .parkViews button'), ['2D', '3D', '근접', '리얼 3D'])
      assert.deepEqual(labels('#reportNow, #reportAll'), ['현재 시각까지', '전체 기록'])
      assert.deepEqual(labels('#matchReport .reportSave button'), [
        '시간표 CSV',
        '선수 CSV',
        '계획 CSV',
        '리포트 HTML'
      ])
      const ids = Array.from(doc.querySelectorAll('[id]'), (el) => el.id)
      assert.equal(new Set(ids).size, ids.length)
      for (const button of doc.querySelectorAll('[aria-controls]'))
        for (const id of button.getAttribute('aria-controls').split(' ')) assert.ok(doc.getElementById(id), id)
    }
  })
}
