// Three moments a viewer runs into that the ordinary path does not show: a
// narrow window, a report left open while a recording is read, and a card that
// only says it is waiting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { web, foot, bb, read, parsers, dataFile } from './fixtures.mjs'
import { replayData } from '../web/library.mjs'
import { mountCourt } from '../web/court-app.mjs'
import { createWatch } from '../web/watch.mjs'
import { waitingLine } from '../web/watch-lines.mjs'
import { pointColor } from '../web/watch-map.mjs'

const names = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }
async function waitFor(fn, what = '화면 변화') {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 9000) throw Error('기대했던 ' + what + '이 없습니다.')
    await delay(5)
  }
}
// Drawing is not looked at here, except for the colour of each outline.
function screen(html, url = 'https://sports.test/') {
  const { window: win } = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true })
  const nothing = () => {}
  const outlines = []
  const ink = new Proxy(
    {
      stroke() {
        outlines.push(this.strokeStyle)
      },
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }),
      measureText: (words) => ({ width: words.length * 7 }),
      createLinearGradient: () => ({ addColorStop: nothing }),
      createRadialGradient: () => ({ addColorStop: nothing })
    },
    { get: (own, key) => own[key] ?? nothing }
  )
  win.HTMLCanvasElement.prototype.getContext = () => ink
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.HTMLElement.prototype.scrollIntoView = nothing
  Object.assign(win.HTMLMediaElement.prototype, { load: nothing, play: async () => {}, pause: nothing })
  Object.assign(win, { scrollTo: nothing, structuredClone })
  return { win, doc: win.document, $: (id) => win.document.getElementById(id), outlines }
}

test('홈에서 여는 축구·야구 예시는 좁은 창에서도 해설 글의 자리를 홈 화면 스타일이 바꾸지 않는다', async (t) => {
  const { outputFiles } = await build({
    entryPoints: [resolve(web, 'stage.mjs')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    globalName: 'home',
    plugins: [
      {
        name: 'server-paths',
        setup(b) {
          b.onResolve({ filter: /^\/baseball\// }, (a) => ({ path: resolve(bb, a.path.split('/').at(-1)) }))
          b.onResolve({ filter: /^\/[\w-]+\.mjs$/ }, (a) => ({ path: resolve(foot, a.path.slice(1)) }))
        }
      }
    ]
  })
  const records = { soccer: read(foot, 'demo.json'), baseball: read(bb, '../../docs/broadcast/practice.json') }
  const { win, doc } = screen('<style>' + read(web, 'style.css') + '</style><dialog open></dialog>')
  t.after(() => win.close())
  win.eval(outputFiles[0].text + ';window.home=home')

  // Every rule of the home page that places something in a grid, at any width.
  const placing = []
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.selectorText && /grid-(column|row|area)/.test(rule.style?.cssText || '')) placing.push(rule)
      if (rule.cssRules) walk(rule.cssRules)
    }
  }
  walk(doc.styleSheets[0].cssRules)
  assert.ok(placing.length > 3)

  for (const [sport, json] of Object.entries(records)) {
    const loaders = { ...parsers, capture: () => import(resolve(bb, 'collection.mjs')) }
    const data = await replayData({ sport }, dataFile(JSON.parse(json)), loaders)
    const stage = win.home.replayStage({ sport }, data, null, { onSeek() {}, onPlay() {}, onPhase() {} })
    doc.querySelector('dialog').replaceChildren(stage.root)
    const card = doc.querySelector('.evidence #watchBroadcast')
    assert.ok(card.querySelector('#watchTone') && card.querySelectorAll('.sv-read-name').length === 4)
    const moved = [...card.querySelectorAll('*')].flatMap((el) =>
      placing.filter((rule) => el.matches(rule.selectorText)).map((rule) => (el.id || el.className) + ' ← ' + rule.selectorText)
    )
    assert.deepEqual([...new Set(moved)], [], names[sport])
    // The notes under the picture still take the whole row.
    const note = stage.root.querySelector('.signal-error')
    assert.equal(note.nextElementSibling.localName, 'span')
    const wide = placing.filter((rule) => [note, note.nextElementSibling].every((el) => el.matches(rule.selectorText)))
    assert.equal(wide.length, 1)
    stage.close()
  }
})

for (const sport of ['basketball', 'tennis']) {
  // A recording of three seconds whose reading stops part way until finish().
  async function reading(t) {
    const { win, doc, $ } = screen(read(web, 'court.html'), 'http://127.0.0.1:8791/studio/court.html?sport=' + sport)
    let finish
    const last = new Promise((done) => (finish = done))
    const reader = {
      type: null,
      async file() {
        this.type = 'file'
        return 3
      },
      async seek() {},
      stop() {
        this.type = null
      },
      grab: async (at) => at
    }
    const client = {
      start: async () => 'abc',
      stop: async () => {},
      frame: async (key, at) => {
        if (at > 1) await last
        return { t: at, status: 'unmapped', players: [], ball: null, scene: 1 }
      }
    }
    const app = mountCourt(doc, { sport, reader, client })
    t.after(async () => {
      finish()
      await delay(10)
      app.dispose()
      win.close()
    })
    await app.ready
    const start = async () => {
      await app.open({ view: 'new', file: { name: 'game.mp4' }, watchWhenReady: true })
      $('screenOnly').click()
      $('begin').click()
    }
    await start()
    await waitFor(() => /^00:0[1-9]/.test($('progressText').textContent), '판독 진행')
    const playing = () => $('play').getAttribute('aria-label') !== '재생'
    return { app, $, start, finish, playing }
  }

  test(names[sport] + ' 녹화를 읽는 동안 연 경기 리포트는 판독이 끝나도 그대로 볼 수 있다', async (t) => {
    const { app, $, start, finish, playing } = await reading(t)
    $('report').click()
    assert.equal($('matchReport').open, true)
    finish()
    await waitFor(() => !app.active(), '판독 완료')
    assert.equal($('matchReport').open, true)
    assert.equal($('watchBroadcast').hidden, true, '리포트 뒤에서 관전 창이 열렸습니다.')
    assert.equal(playing(), false, '리포트 뒤에서 재생이 시작됐습니다.')
    $('closeReport').click()

    // With nothing in the way the match still starts by itself.
    await start()
    await waitFor(() => !$('watchBroadcast').hidden, '전체창')
    assert.equal(playing(), true)
  })

  test(names[sport] + ' 녹화를 읽는 동안 이미 보고 있던 장면은 판독이 끝나도 처음으로 되돌리지 않는다', async (t) => {
    const { app, $, finish, playing } = await reading(t)
    app.watch(true)
    assert.equal($('watchBroadcast').hidden, false)
    finish()
    await waitFor(() => !app.active(), '판독 완료')
    assert.equal($('watchBroadcast').hidden, false)
    assert.equal(playing(), false, '보던 장면을 두고 처음부터 다시 재생했습니다.')
    assert.ok(+$('timebar').value > 1, '처음 장면으로 돌아갔습니다: ' + $('timebar').value)
  })
}

test('기다리는 문구만 있는 핵심만 모드에서는 미니 전술판에 선수 테두리를 그리지 않는다', (t) => {
  const { win, doc, $, outlines } = screen('<main><article><section></section></article></main>')
  const person = (id, side, x, y) => ({ id, side, xy: [x, y], label: id })
  // Basketball: one attacker is alone away from the ball.
  const cue = (time, extra) => ({
    t: time, at: time, start: time - 1, sport: 'basketball', scene: 1, side: 'A', priority: 1, facts: [], tags: [],
    phase: '반대편 전개', sides: [{ id: 'A', name: '블루' }, { id: 'B', name: '옐로' }],
    board: {
      time, size: [28, 15], owner: 'a1', ball: [8, 3], trail: [], pins: [{ id: 'a2', title: '패스 후보' }],
      players: [
        person('a1', 'A', 8, 3), person('a2', 'A', 7, 13), person('b1', 'B', 7, 4), person('b2', 'B', 6, 5),
        person('b3', 'B', 5, 6), person('b4', 'B', 4, 5)
      ]
    },
    ...extra
  })
  const watch = createWatch({
    doc, sport: 'basketball', player: doc.querySelector('article'), stage: doc.querySelector('section'), seek() {}
  })
  t.after(() => {
    watch.dispose()
    win.close()
  })
  const rings = (c) => {
    outlines.length = 0
    watch.update(c.t, () => c, { playing: true, smooth: false, force: true })
    return outlines.filter((color) => color === pointColor).length
  }
  rings(cue(3))
  watch.enter(false)
  assert.equal(rings(cue(3.1)), 1)
  assert.match($('watchBrief').textContent, /혼자 남은 동료/)

  $('watchLevel').value = 'key'
  $('watchLevel').dispatchEvent(new win.Event('change', { bubbles: true }))
  assert.equal(rings(cue(3.2)), 0)
  assert.equal($('watchBriefLine').textContent, waitingLine)
  assert.doesNotMatch($('watchBrief').textContent, /동료/)

  // A major play is still spoken in this mode, and its player is marked.
  const play = { key: 'k', priority: 3, next: '반대쪽 동료는 어때요? 보이는 수비와 4.2m 떨어져 있어요.', prefer: 'next' }
  assert.equal(rings(cue(3.3, play)), 1)
  assert.equal($('watchSpeech').hidden, false)
})
