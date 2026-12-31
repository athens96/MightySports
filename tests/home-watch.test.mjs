// Whatever sport is chosen on the home page, the next thing on screen is a
// match with commentary. The real pages run here. Only the browser's media,
// canvas and frame clock, the server and the model worker are stand-ins.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { IDBFactory } from 'fake-indexeddb'
import { JSDOM, VirtualConsole } from 'jsdom'
import { web, foot, bb, read, snapshot } from './fixtures.mjs'
import { foot as soccerAssets } from '../tools/sources.mjs'
import { moments } from '../web/moments.mjs'
import { watchBlock } from '../web/ready.mjs'
import { mountCourt } from '../web/court-app.mjs'

const { createCanvas } = createRequire(new URL('../package.json', soccerAssets))('@napi-rs/canvas')
const names = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }
const everyClip = 'practice pitching batting example demo kick teamtrack overview davis'
const ready = {
  ...snapshot,
  engines: { ...snapshot.engines, courts: true, tennis: { ready: true }, basketball: { ready: true } }
}

const localModules = {
  name: 'local-import-map',
  setup(b) {
    b.onResolve({ filter: /^\/baseball\/[\w-]+\.mjs$/ }, (a) => ({ path: resolve(bb, a.path.split('/').at(-1)) }))
    b.onResolve({ filter: /^\/(match|pitch|pose|tactics|commentary)\.mjs$/ }, (a) => ({
      path: resolve(foot, a.path.slice(1))
    }))
  }
}
const pages = Object.fromEntries(
  await Promise.all(
    [web, foot, bb].map(async (dir) => {
      const result = await build({
        entryPoints: [resolve(dir, 'app.mjs')],
        bundle: true,
        write: false,
        platform: 'browser',
        format: 'iife',
        plugins: [localModules]
      })
      return [dir, result.outputFiles[0].text]
    })
  )
)

async function waitFor(fn, what = '화면 변화') {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 9000) throw Error('기대했던 ' + what + '이 없습니다.')
    await delay(5)
  }
}

// Coordinate playback runs on animation frames, so a frame here is a tenth of
// a second of the match and takes about a millisecond.
function platform(win, answer) {
  let clock = 0
  Object.assign(win, {
    Blob,
    File,
    Response,
    DecompressionStream,
    structuredClone,
    TextDecoder,
    TextEncoder,
    scrollTo() {},
    fetch: answer,
    requestAnimationFrame: (fn) => setTimeout(() => win.document && fn((clock += 100)), 1),
    cancelAnimationFrame: clearTimeout
  })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.HTMLElement.prototype.scrollIntoView = () => {}
  win.URL.createObjectURL = () => 'blob:https://sports.test/clip'
  win.URL.revokeObjectURL = () => {}
  const media = win.HTMLMediaElement.prototype
  const state = new WeakMap()
  const of = (el) => state.get(el) || state.set(el, { t: 0, paused: true }).get(el)
  const tell = (el, name) => queueMicrotask(() => el.dispatchEvent(new win.Event(name)))
  media.load = () => {}
  media.play = async function () {
    of(this).paused = false
    tell(this, 'play')
  }
  media.pause = function () {
    if (of(this).paused) return
    of(this).paused = true
    tell(this, 'pause')
  }
  Object.defineProperties(media, {
    paused: { get() { return of(this).paused } },
    currentTime: {
      get() { return of(this).t },
      set(value) {
        of(this).t = value
        tell(this, 'seeked')
      }
    },
    src: {
      get() { return this.getAttribute('src') || '' },
      set(value) {
        this.setAttribute('src', value)
        tell(this, 'loadedmetadata')
        tell(this, 'loadeddata')
      }
    },
    readyState: { value: 4 },
    duration: { value: 24 }
  })
  Object.defineProperties(win.HTMLVideoElement.prototype, {
    videoWidth: { value: 960 },
    videoHeight: { value: 540 }
  })
  Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', { value: 720 })
  Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', { value: 405 })
  const canvases = new WeakMap()
  win.HTMLCanvasElement.prototype.getContext = function () {
    const old = canvases.get(this)
    if (old && old.width === this.width && old.height === this.height) return old.getContext('2d')
    const bitmap = createCanvas(this.width || 1, this.height || 1)
    canvases.set(this, bitmap)
    const ctx = bitmap.getContext('2d')
    const draw = ctx.drawImage.bind(ctx)
    ctx.drawImage = (source, ...rest) => {
      if (canvases.get(source)) draw(canvases.get(source), ...rest)
    }
    return ctx
  }
  return win
}

function open(t, dir, url, answer, { missing = '' } = {}) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (e) => errors.push(e.detail?.stack || e.message))
  const dom = new JSDOM(read(dir, 'index.html'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url,
    virtualConsole
  })
  const win = platform(dom.window, answer)
  win.addEventListener('error', (e) => errors.push(e.message))
  if (missing) win.document.documentElement.dataset.missingClips = missing
  t.after(() => {
    win.close()
    assert.deepEqual(errors, [])
  })
  return { win, doc: win.document, $: (id) => win.document.getElementById(id) }
}

// The four sport pages are replaced by recorders, so each choice on the home
// page can be compared as the exact request a sport receives.
async function home(t, { missing = '', catalog = ready, browser } = {}) {
  let answer = catalog
  const requests = []
  const page = open(
    t,
    web,
    'https://sports.test/',
    async (path) => {
      if (path === '/studio/catalog') {
        if (!answer) throw Error('offline')
        return Response.json(answer)
      }
      if (path === '/baseball/practice.json')
        return Response.json(JSON.parse(read(bb, '../../docs/broadcast/practice.json')))
      if (path === '/demo.json') return Response.json(JSON.parse(read(foot, 'demo.json')))
      throw Error('예기치 않은 요청 ' + path)
    },
    { missing }
  )
  const { win, doc, $ } = page
  win.indexedDB = new IDBFactory()
  browser?.(win)
  const host = $('desks')
  const append = host.append.bind(host)
  host.append = (frame) => {
    append(frame)
    const sport = Object.keys(names).find((key) => frame.title.startsWith(names[key]))
    const say = (name) => (value) => void requests.push([sport, name, value])
    const app = {
      ready: Promise.resolve(),
      active: () => false,
      pause() {},
      open: say('open'),
      watch: say('watch'),
      play: say('play')
    }
    Object.defineProperty(frame, 'contentWindow', {
      value: { courtDesk: app, pitchlog: app, diamond: app, Event: win.Event, dispatchEvent() {} }
    })
    queueMicrotask(() => frame.dispatchEvent(new win.Event('load')))
  }
  win.eval(pages[web])
  await waitFor(() => $('records').getAttribute('aria-busy') === 'false')
  return { ...page, requests, answerWith: (value) => (answer = value) }
}
const card = (doc, sport) => doc.querySelector(`[data-watch="${sport}:live"]`).closest('article')

test('네 종목 카드는 같은 두 버튼으로 시작하고 계획판과 분석은 기록원 도구 안에 있다', async (t) => {
  const { doc, win } = await home(t)
  for (const sport of Object.keys(names)) {
    const article = card(doc, sport)
    const buttons = [...article.querySelectorAll('button')]
    assert.deepEqual(
      buttons.slice(0, 3).map((b) => b.textContent.trim()),
      ['중계 창 연결', '녹화 영상 열기', '기록원 도구'],
      names[sport]
    )
    assert.deepEqual(buttons.slice(0, 2).map((b) => b.dataset.watch), [sport + ':live', sport + ':file'])
    const more = buttons[2]
    const style = read(web, 'style.css')
    assert.match(style, /article:not\(\.more\) > :is\(\.choices,\s*\.play-example,\s*\.sport-more\)\s*\{\s*display:\s*none/)
    for (const id of more.getAttribute('aria-controls').split(' ')) {
      const part = doc.getElementById(id)
      assert.equal(part.parentElement, article, id)
      assert.ok(part.matches('.choices,.play-example,.sport-more'), id)
    }
    assert.ok(article.querySelector('.plan-example').matches('#' + sport + '-plan'))
    assert.ok(!article.classList.contains('more'))
    more.click()
    assert.ok(article.classList.contains('more'))
    assert.equal(more.getAttribute('aria-expanded'), 'true')
    more.click()
    assert.ok(!article.classList.contains('more'))
    assert.equal(more.getAttribute('aria-expanded'), 'false')
  }
  // The state of the AI models is a setting, not the first thing to read.
  const panel = doc.getElementById('settingsPanel')
  assert.ok(panel.contains(doc.getElementById('models')))
  assert.ok(panel.contains(doc.getElementById('open')))
  assert.ok(panel.hidden)
  doc.getElementById('settings').click()
  assert.equal(panel.hidden, false)
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.ok(panel.hidden)
})

test('첫 종목 선택과 보관함 이동은 해당 동작으로 초점을 옮기고 설정을 닫으면 초점을 돌려준다', async (t) => {
  const { doc, win, $, requests } = await home(t)
  for (const sport of Object.keys(names)) {
    $('tab-' + sport).click()
    const live = card(doc, sport).querySelector('[data-watch]')
    assert.equal(doc.activeElement, live)
    assert.equal(live.getAttribute('aria-describedby'), 'liveGuide')
    assert.equal($('box').open, false)
    assert.equal($('home').hidden, false)
  }
  assert.equal(requests.length, 0)
  doc.querySelector('[aria-controls="examples"]').click()
  assert.equal(doc.activeElement, $('examplesTitle'))
  doc.querySelector('[aria-controls="library"]').click()
  assert.equal(doc.activeElement, $('libraryTitle'))
  $('settings').click()
  $('open').focus()
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.equal(doc.activeElement, $('settings'))
  assert.equal($('settings').getAttribute('aria-expanded'), 'false')
})

function drop(win, target, files) {
  const event = new win.Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { files } })
  target.dispatchEvent(event)
  assert.equal(event.defaultPrevented, true)
}

test('종목에 놓은 녹화 파일은 준비를 다시 확인한 뒤 같은 파일로 한 번만 관전한다', async (t) => {
  const engines = { ...ready.engines, tennis: { ready: false } }
  const { doc, win, $, requests, answerWith } = await home(t, { catalog: { ...ready, engines } })
  const file = new File(['clip'], '결승.mp4', { type: 'video/mp4' })
  const article = card(doc, 'tennis')
  drop(win, article, [file, file])
  assert.match($('notice').textContent, /하나/)
  drop(win, article.querySelector('h2'), [file])
  await waitFor(() => $('box').open)
  assert.match($('body').textContent, /준비 파일/)
  assert.equal(requests.length, 0)
  answerWith(ready)
  $('body').querySelector('button').click()
  await waitFor(() => requests.some((r) => r[1] === 'open'))
  const calls = requests.filter((r) => r[1] === 'open')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'tennis')
  assert.equal(calls[0][2].file, file)
  assert.equal(calls[0][2].watchWhenReady, true)
  assert.equal($('box').open, false)
})

test('종목 밖에 녹화를 놓으면 종목만 선택해 관전한다', async (t) => {
  const { win, $, requests } = await home(t)
  const file = new File(['clip'], '중계.mkv')
  drop(win, $('home'), [file])
  const options = [...$('body').querySelectorAll('button')]
  assert.equal(options.length, 4)
  options.find((b) => b.textContent === '야구').click()
  await waitFor(() => requests.some((r) => r[1] === 'open'))
  const [sport, , target] = requests.find((r) => r[1] === 'open')
  assert.equal(sport, 'baseball')
  assert.equal(target.watchWhenReady, true)
  assert.equal(target.file, file)
})

test('중계와 녹화는 네 종목 모두 준비가 끝나면 관전으로 이어지도록 요청한다', async (t) => {
  const { doc, win, requests, $ } = await home(t)
  for (const sport of Object.keys(names)) {
    requests.length = 0
    doc.querySelector(`[data-watch="${sport}:live"]`).click()
    await waitFor(() => requests.some((r) => r[1] === 'open'), names[sport] + ' 중계 화면')
    const live = requests.find((r) => r[1] === 'open')
    assert.equal(live[0], sport)
    assert.equal(live[2].view, 'screen')
    assert.equal(live[2].watchWhenReady, true)
    await waitFor(() => !$('keep').disabled)

    requests.length = 0
    let asked = 0
    $('movie').click = () => asked++
    doc.querySelector(`[data-watch="${sport}:file"]`).click()
    await waitFor(() => asked === 1, names[sport] + ' 파일 선택')
    const file = new File(['clip'], '경기.mp4', { type: 'video/mp4' })
    Object.defineProperty($('movie'), 'files', { value: [file], configurable: true })
    $('movie').dispatchEvent(new win.Event('change'))
    await waitFor(() => requests.some((r) => r[1] === 'open'), names[sport] + ' 녹화 화면')
    const recorded = requests.find((r) => r[1] === 'open')
    assert.equal(recorded[0], sport)
    assert.equal(recorded[2].view, 'new')
    assert.equal(recorded[2].file, file)
    assert.equal(recorded[2].watchWhenReady, true)
    await waitFor(() => !$('keep').disabled)
  }
})

test('준비가 안 된 버튼에만 이유를 쓰고 준비가 끝나면 바로 이어진다', async (t) => {
  const engines = { ...ready.engines, tennis: { ready: false } }
  const { doc, requests, $, answerWith } = await home(t, { catalog: { ...ready, engines } })
  const reason = (choice) => {
    const small = doc.querySelector(`[data-watch="${choice}"] small`)
    return small.hidden ? '' : small.textContent
  }
  for (const sport of ['soccer', 'baseball', 'basketball'])
    for (const way of ['live', 'file']) assert.equal(reason(sport + ':' + way), '', sport)
  assert.match(reason('tennis:live'), /준비 파일/)
  assert.match(reason('tennis:file'), /준비 파일/)
  doc.querySelector('[data-watch="tennis:live"]').click()
  await waitFor(() => $('box').open, '안내')
  assert.match($('body').textContent, /준비 파일이 아직 없어요/)
  assert.match($('body').textContent, /python3 start\.py --setup/)
  assert.equal(requests.length, 0)
  answerWith(ready)
  ;[...$('body').querySelectorAll('button')].find((b) => b.textContent === '다시 확인').click()
  await waitFor(() => requests.some((r) => r[1] === 'open'), '중계 화면')
  assert.equal(reason('tennis:live'), '')
})

test('중계 창 연결이 안 되는 브라우저는 중계만 막고 녹화 관전은 남긴다', () => {
  const engines = ready.engines
  const noShare = { isSecureContext: true, navigator: { mediaDevices: {} } }
  assert.match(watchBlock('soccer', 'live', { asked: true, engines, browser: noShare }).reason, /중계 창을 연결/)
  assert.equal(watchBlock('soccer', 'file', { asked: true, engines, browser: noShare }), null)
  // Before the server answers nothing is known to be missing.
  assert.equal(watchBlock('soccer', 'file', { asked: false, engines: undefined, browser: noShare }), null)
  assert.match(watchBlock('soccer', 'file', { asked: true, engines: undefined, browser: noShare }).reason, /연결/)
})

test('첫 예시는 약속한 네 전술이고 핵심 직전부터 관전으로 재생한다', async (t) => {
  const { doc, requests, $ } = await home(t)
  const buttons = [...$('moments').querySelectorAll('button')]
  assert.deepEqual(
    buttons.map((b) => b.textContent.trim()),
    ['축구 · 원투패스', '야구 · 타격 후 1루 출발', '농구 · 픽앤롤', '테니스 · 직선 타구 뒤 복귀']
  )
  assert.ok(buttons.every((b) => !b.hidden))
  for (const moment of moments) {
    requests.length = 0
    doc.querySelector(`[data-moment="${moment.sport}"]`).click()
    await waitFor(() => requests.some((r) => r[1] === 'play'), names[moment.sport] + ' 예시')
    const calls = requests.filter((r) => r[0] === moment.sport && !(r[1] === 'watch' && r[2] === false))
    assert.deepEqual(calls.map((r) => r[1]), ['open', 'watch', 'play'], moment.sport)
    assert.equal(calls[0][2].view, moment.view)
    assert.equal(calls[0][2].t, moment.t)
    assert.equal(calls[1][2], true)
    assert.equal(calls[2][2], moment.key)
    await waitFor(() => !$('keep').disabled)
  }
})

test('MS-62 · 영상 없이도 미니 경기장의 실제 좌표와 가상 훈련을 순서대로 선택한다', async (t) => {
  const { doc, $, requests } = await home(t, { missing: everyClip })
  const stadium = $('examples').querySelector('section[aria-labelledby="stadiumTitle"]')
  assert.equal($('stadiumTitle').textContent, '미니 경기장')
  assert.match(stadium.textContent, /2D.*3D.*근접.*리얼 3D/)
  assert.match(stadium.textContent, /훈련 관전.*쉬는 동안.*복기/)
  const links = [...stadium.querySelectorAll('a')]
  assert.deepEqual(
    links.map((a) => [a.textContent.trim().replace(/\s+/g, ' '), a.hash]),
    [
      ['실제 좌표 야구 1루 경합', '#baseball/game?id=13125&watch=1&t=6004.85'],
      ['가상 훈련 농구 픽앤롤', '#basketball/demo?training=1&watch=1&t=2.7'],
      ['가상 훈련 테니스 단식', '#tennis/demo?training=1&watch=1&t=3.2'],
      ['가상 훈련 테니스 복식', '#tennis/demo?training=1&watch=1&match=doubles&t=3.2']
    ]
  )
  for (const link of links) {
    assert.equal(link.closest('[hidden]'), null)
    assert.equal(link.tabIndex, 0)
    link.focus()
    assert.equal(doc.activeElement, link)
  }
  assert.deepEqual(requests, [])
})

test('MS-62 · 코트 지원과 종목별 영상 설치 여부를 따로 반영한다', async (t) => {
  for (const [courts, missing, videos] of [
    [false, 'practice', ['#soccer/demo?t=19.8&watch=1']],
    [false, 'practice demo', []],
    [true, 'practice demo davis', ['#basketball/video?t=11.25&watch=1']],
    [true, 'demo teamtrack', ['#baseball/practice?t=6.35&watch=1', '#tennis/video?watch=1']]
  ]) {
    const catalog = { ...ready, engines: { ...ready.engines, courts } }
    const { doc, win, $ } = await home(t, { catalog, missing })
    const style = doc.createElement('style')
    style.textContent = read(web, 'style.css')
    doc.head.append(style)
    const examples = $('examples')
    const visible = (group) => [...examples.querySelectorAll(group + ' a:not([hidden])')]
    const shown = (selector) => win.getComputedStyle(examples.querySelector(selector)).display !== 'none'
    assert.equal(visible('.stadium-links').length, courts ? 4 : 1)
    assert.equal(visible('.stadium-links')[0].hash, '#baseball/game?id=13125&watch=1&t=6004.85')
    assert.equal(examples.querySelectorAll('a[data-court][href*="training=1"]').length, 3)
    assert.equal(shown('.training-guide'), courts)
    assert.equal(shown('.watch-videos'), videos.length > 0)
    assert.deepEqual(visible('.watch-videos').map((a) => a.hash), videos)
  }
})

// Follow what a viewer would read until the named play has been said.
async function firstWords($, pattern) {
  await waitFor(() => $('watchBroadcast') && !$('watchBroadcast').hidden, '관전 화면')
  const seconds = () => {
    const [m, s] = $('watchClock').textContent.split(':').slice(-2).map(Number)
    return m * 60 + s
  }
  await waitFor(() => !$('watchSpeech').hidden && $('watchComment').textContent, '해설')
  const words = $('watchSpeech').textContent.replace(/\s+/g, ' ')
  assert.match(words, pattern)
  return seconds()
}

test('원본 영상이 없으면 축구와 야구 예시를 같은 관전 화면의 전술판으로 재생한다', async (t) => {
  const { doc, requests, $ } = await home(t, { missing: everyClip })
  assert.equal(doc.querySelector('.watch-videos'), null, '없는 영상을 약속하는 링크는 빼야 합니다.')
  for (const [sport, words] of [
    ['soccer', /원투/],
    ['baseball', /타자 출발/]
  ]) {
    const moment = moments.find((m) => m.sport === sport)
    const button = doc.querySelector(`[data-moment="${sport}"]`)
    assert.equal(button.hidden, false)
    button.click()
    const at = await firstWords($, words)
    assert.ok(at >= Math.floor(moment.key) && at <= moment.key + 2, sport + ' ' + at)
    assert.ok($('body').querySelector('.evidence-board'), '전술판')
    assert.equal(requests.length, 0)
    $('box').close()
    await waitFor(() => !$('box').open)
  }
})

for (const sport of ['basketball', 'tennis']) {
  const words = { basketball: /픽앤롤/, tennis: /다운더라인/ }[sport]
  const court = async (t, options) => {
    const dom = new JSDOM(read(web, 'court.html'), {
      url: 'http://127.0.0.1:8791/studio/court.html?sport=' + sport,
      pretendToBeVisual: true
    })
    const win = platform(dom.window, async () => {
      throw Error('예기치 않은 요청')
    })
    const app = mountCourt(win.document, { sport, ...options })
    t.after(() => {
      app.dispose()
      win.close()
    })
    await app.ready
    return { app, win, $: (id) => win.document.getElementById(id) }
  }

  test(names[sport] + ' 예시는 저장된 경기 좌표로 핵심을 바로 짚는다', async (t) => {
    const { app, $ } = await court(t)
    const moment = moments.find((m) => m.sport === sport)
    await app.open(moment)
    app.watch(true)
    app.play(moment.key)
    const at = await firstWords($, words)
    assert.ok(at >= Math.floor(moment.key) && at <= moment.key + 1.5, String(at))
  })

  test(names[sport] + ' 녹화는 판독이 끝나면 처음부터 옆자리 해설과 함께 전체창으로 시작한다', async (t) => {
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
      async grab(at) {
        return at
      }
    }
    const client = {
      start: async () => 'abc',
      stop: async () => {},
      frame: async (key, at) => ({ t: at, status: 'unmapped', players: [], ball: null, scene: 1 })
    }
    const { app, $ } = await court(t, { reader, client })
    await app.open({ view: 'new', file: { name: 'game.mp4' }, watchWhenReady: true })
    assert.equal($('watchAtStart').checked, true)
    assert.equal($('watchSetup').hidden, false)
    $('screenOnly').click()
    $('begin').click()
    await waitFor(() => !$('watchBroadcast').hidden, '전체창')
    assert.equal($('fault').hidden, true, $('fault').textContent)
    assert.equal(app.active(), false)

    // Reading a file for analysis alone still opens the review, not the match.
    app.watch(false)
    await app.open({ view: 'new', file: { name: 'game.mp4' } })
    assert.equal($('watchAtStart').checked, false)
    $('screenOnly').click()
    $('begin').click()
    await waitFor(() => !app.active() && !$('review').hidden, '분석 화면')
    assert.equal($('watchBroadcast').hidden, true)
  })
}

test('축구 녹화는 판독이 끝나면 처음부터 전체창 관전으로 이어진다', async (t) => {
  const record = JSON.parse(read(foot, 'demo.json'))
  const posted = []
  const { win, $ } = open(t, foot, 'https://sports.test/soccer/?studio=1', async (path, options) => {
    if (path === '/api/catalog')
      return Response.json({ models: ['field', 'football', 'players', 'ball11'], poseModels: [], review: null, matches: [] })
    if (path === '/demo.json' || path === '/kick.json') return Response.json(JSON.parse(read(foot, path.slice(1))))
    if (path === '/api/analyze') {
      posted.push(options.body.name)
      return Response.json({ id: 'a'.repeat(20) })
    }
    if (path.startsWith('/api/current/'))
      return Response.json({ record, phase: 'done', total: record.frames.length })
    throw Error('예기치 않은 요청 ' + path)
  })
  Object.defineProperty(win, 'parent', { value: {} })
  win.eval(pages[foot])
  await win.pitchlog.ready
  const file = new File(['clip'], '리그.mp4', { type: 'video/mp4' })
  await win.pitchlog.open({ view: 'new', file, watchWhenReady: true })
  assert.equal($('watchAtStart').checked, true)
  assert.match($('modalTitle').textContent, /녹화로 관전/)
  // Browsers round a slider to its step. jsdom reports 3.5999999999999996 as
  // invalid instead and would not submit, so send the event itself.
  $('editor').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }))
  await waitFor(() => !$('watchBroadcast').hidden, '전체창')
  assert.deepEqual(posted, ['리그.mp4'])
  assert.equal(win.pitchlog.active(), false)
})

test('야구 녹화는 판독을 시작하면 그 자리에서 전체창 관전으로 이어진다', async (t) => {
  const { win, $ } = open(t, bb, 'https://sports.test/baseball/?studio=1&input=screen', async (path) => {
    throw Error('예기치 않은 요청 ' + path)
  })
  Object.defineProperty(win, 'parent', { value: {} })
  win.Worker = class {
    constructor() {
      queueMicrotask(() => this.onmessage({ data: { type: 'ready' } }))
    }
    postMessage() {}
    terminate() {}
  }
  win.eval(pages[bb])
  await win.diamond.ready
  const file = new File(['clip'], '리그.mp4', { type: 'video/mp4' })
  await win.diamond.open({ view: 'new', file, watchWhenReady: true })
  assert.equal($('watchAtStart').checked, true)
  assert.equal($('watchSetup').hidden, false)
  $('autoBoard').checked = false
  $('autoBoard').dispatchEvent(new win.Event('change'))
  assert.equal($('start').disabled, false)
  $('start').click()
  await waitFor(() => !$('watchBroadcast').hidden, '전체창: ' + $('error').textContent)
  assert.equal(win.diamond.active(), true)
})
