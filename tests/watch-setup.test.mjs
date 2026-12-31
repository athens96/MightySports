// A fan who came to watch sees the picture, the few choices a match needs and
// one button. How the picture is read is folded away, in every sport. The real
// pages run here. The browser's media and canvas, the server and the model
// worker are stand-ins.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM, VirtualConsole } from 'jsdom'
import { web, foot, bb, read } from './fixtures.mjs'
import { mountCourt } from '../web/court-app.mjs'

const names = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }
const pages = Object.fromEntries(
  await Promise.all(
    [foot, bb].map(async (dir) => {
      const result = await build({
        entryPoints: [resolve(dir, 'app.mjs')],
        bundle: true,
        write: false,
        platform: 'browser',
        format: 'iife'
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

function page(t, html, url) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (e) => errors.push(e.detail?.stack || e.message))
  const { window: win } = new JSDOM(html, { url, virtualConsole, runScripts: 'outside-only', pretendToBeVisual: true })
  const nothing = () => {}
  Object.assign(win, {
    Blob,
    File,
    Response,
    structuredClone,
    TextDecoder,
    TextEncoder,
    DecompressionStream,
    scrollTo: nothing
  })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.HTMLElement.prototype.scrollIntoView = nothing
  win.URL.createObjectURL = () => 'blob:https://sports.test/clip'
  win.URL.revokeObjectURL = nothing

  const track = new win.EventTarget()
  track.stop = nothing
  const stream = { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] }
  win.isSecureContext = true
  Object.defineProperty(win.navigator, 'mediaDevices', { value: { getDisplayMedia: async () => stream } })
  const media = win.HTMLMediaElement.prototype
  const state = new WeakMap()
  const of = (el) => state.get(el) || state.set(el, { t: 0, paused: true, from: null }).get(el)
  const tell = (el, ...events) => queueMicrotask(() => events.forEach((name) => el.dispatchEvent(new win.Event(name))))
  media.load = nothing
  media.play = async function () {
    of(this).paused = false
    tell(this, 'play')
  }
  media.pause = function () {
    if (!of(this).paused) tell(this, 'pause')
    of(this).paused = true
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
        tell(this, 'loadedmetadata', 'loadeddata')
      }
    },
    srcObject: {
      get() { return of(this).from },
      set(value) {
        of(this).from = value
        if (value) tell(this, 'loadedmetadata', 'loadeddata')
      }
    },
    readyState: { value: 4 },
    duration: { value: 24 }
  })
  Object.defineProperties(win.HTMLVideoElement.prototype, {
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 }
  })
  const pixels = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) })
  const ink = new Proxy(
    {
      getImageData: (x, y, w, h) => pixels(w, h),
      createImageData: pixels,
      measureText: (words) => ({ width: words.length * 7 }),
      createLinearGradient: () => ({ addColorStop: nothing }),
      createRadialGradient: () => ({ addColorStop: nothing })
    },
    { get: (own, key) => own[key] ?? nothing, set: () => true }
  )
  win.HTMLCanvasElement.prototype.getContext = () => ink
  const own = {}
  t.after(() => {
    own.app?.dispose?.()
    win.close()
    assert.deepEqual(errors, [])
  })
  return Object.assign(own, { win, doc: win.document, $: (id) => win.document.getElementById(id) })
}

const clip = () => new File(['clip'], '우리 경기.mp4', { type: 'video/mp4' })
async function soccer(t) {
  const own = page(t, read(foot, 'index.html'), 'https://sports.test/soccer/?studio=1')
  const { win, $ } = own
  win.fetch = async (path) => {
    if (path === '/api/catalog')
      return Response.json({ models: ['field', 'football', 'players', 'ball11'], poseModels: ['rtmo'], review: null, matches: [] })
    if (/^\/(demo|kick)\.json$/.test(path)) return Response.json(JSON.parse(read(foot, path.slice(1))))
    throw Error('예기치 않은 요청 ' + path)
  }
  Object.defineProperty(win, 'parent', { value: {} })
  win.eval(pages[foot])
  await win.pitchlog.ready
  return {
    ...own,
    app: win.pitchlog,
    screen: () => $('dialog'),
    start: () => $('commit'),
    share: () => $('chooseShare'),
    picture: (way) => (way === 'live' ? $('shareCrop') : $('crop'))
  }
}
async function baseball(t, input = 'screen') {
  const own = page(t, read(bb, 'index.html'), 'https://sports.test/baseball/?studio=1&input=' + input)
  const { win, $ } = own
  win.fetch = async (path) => {
    throw Error('예기치 않은 요청 ' + path)
  }
  win.Worker = class {
    constructor() {
      queueMicrotask(() => this.onmessage({ data: { type: 'ready' } }))
    }
    postMessage({ type, epoch }) {
      if (type === 'stop') queueMicrotask(() => this.onmessage({ data: { type: 'done', epoch } }))
    }
    terminate() {}
  }
  Object.defineProperty(win, 'parent', { value: {} })
  win.eval(pages[bb])
  await win.diamond.ready
  return {
    ...own,
    app: win.diamond,
    screen: () => $('controls'),
    start: () => $('start'),
    share: () => $('screenStart'),
    picture: () => $('video')
  }
}
async function court(t, sport) {
  const own = page(t, read(web, 'court.html'), 'http://127.0.0.1:8791/studio/court.html?sport=' + sport)
  const { win, doc, $ } = own
  win.fetch = async () => {
    throw Error('예기치 않은 요청')
  }
  const frame = { width: 1280, height: 720, ownerDocument: doc }
  const reader = {
    type: null,
    async file() {
      this.type = 'file'
      return 24
    },
    async screen() {
      this.type = 'screen'
    },
    freeze() {
      return (this.reference = this.fullPreview = frame)
    },
    setRegion(region) {
      this.region = region
      return frame
    },
    copy: () => frame,
    async seek() {},
    stop() {
      this.type = null
    }
  }
  const app = (own.app = mountCourt(doc, { sport, reader }))
  await app.ready
  return {
    ...own,
    app,
    screen: () => $('configure'),
    start: () => $('begin'),
    share: () => $('shareNow'),
    picture: () => $('video')
  }
}
const desks = {
  soccer,
  baseball,
  basketball: (t) => court(t, 'basketball'),
  tennis: (t) => court(t, 'tennis')
}

async function enter(sport, way, t, watching = true) {
  const desk = await desks[sport](t)
  await desk.app.open({
    view: way === 'live' ? 'screen' : 'new',
    ...(way === 'file' ? { file: clip() } : {}),
    ...(watching === null ? {} : { watchWhenReady: watching })
  })
  if (way === 'live') {
    desk.share().click()
    await waitFor(() => !desk.start().disabled, names[sport] + ' 공유 화면')
  } else await waitFor(() => !desk.picture(way).hidden && !desk.start().disabled, names[sport] + ' 미리보기')
  return desk
}

// The words a person can read: nothing hidden, nothing inside a closed fold.
function visible(node) {
  if (node.nodeType === 3) return node.textContent
  if (node.nodeType !== 1 || node.hidden || ['STYLE', 'SCRIPT'].includes(node.tagName)) return ''
  const shut = node.tagName === 'DETAILS' && !node.open
  return [...node.childNodes]
    .filter((child) => !shut || child.tagName === 'SUMMARY')
    .map(visible)
    .join(' ')
}
const shown = (node) => {
  assert.ok(node, '화면에 없는 항목')
  for (let at = node; at; at = at.parentElement) {
    if (at.hidden) return false
    if (at.tagName === 'DETAILS' && !at.open && !at.querySelector(':scope > summary')?.contains(node)) return false
  }
  return true
}

const technical = {
  soccer: { live: '[name=mode],#sampleSize,[name=pose],[name=ocr],[name=shirts]', file: '#analysisMode,#poseMode,[name=ocr],[name=shirts],[name=skipRanges],#useKits,#pitchTools' },
  baseball: '#setup,#markAd,#skipChannel,#skipPanels,#skipBreaks,#autoBoard,#fileRate,#modelStatus,#boardSearch,#trackOpen,#loadProfile,#lineupBox',
  basketball: '#fps,#mode,#camera,#region,#attack,#shirtControls,#mini,#anchorStatus,#resetPoints,#screenOnly,#configRead,#modeHelp',
  tennis: '#fps,#mode,#camera,#region,#shirtControls,#mini,#anchorStatus,#resetPoints,#screenOnly,#configRead,#modeHelp'
}

for (const sport of Object.keys(names))
  for (const way of ['live', 'file'])
    test(`${names[sport]} ${way === 'live' ? '중계' : '녹화'}로 관전하면 미리보기와 관전 시작이 먼저 보이고 분석 설정은 접혀 있다`, async (t) => {
      const desk = await enter(sport, way, t)
      const { $, doc } = desk
      const fold = $('setupMore')
      const start = desk.start()
      assert.equal(fold.tagName, 'DETAILS')
      assert.equal(fold.querySelector('summary').textContent.trim(), '분석 설정')
      assert.equal(fold.open, false)
      assert.equal($('setupTitle').textContent, '관전 준비')

      assert.equal(start.textContent.trim(), '관전 시작')
      assert.ok(shown(start))
      assert.ok(start.compareDocumentPosition(fold) & 4, '시작 버튼은 분석 설정보다 앞에 있어야 합니다.')
      assert.ok(shown(desk.picture(way)))
      assert.ok(desk.screen().contains($('voiceSetup')) && shown($('voiceSetup')), '중계 자막 선택')

      const list = technical[sport][way] ?? technical[sport]
      for (const selector of list.split(',')) {
        const nodes = desk.screen().querySelectorAll(selector)
        assert.ok(nodes.length, selector)
        for (const node of nodes) assert.ok(fold.contains(node), selector)
      }
      const words = visible(desk.screen()).replace(/\s+/g, ' ')
      assert.doesNotMatch(
        words,
        /초당|표본|처리 (방식|속도)|카메라|보정 영역|기준점|모델|공 궤적|점수판 (설정|자동)|보류|(분석|기록) 시작/,
        words
      )

      // Opening the fold brings every setting back without losing the button.
      fold.open = true
      assert.ok(shown(doc.querySelector(list.split(',')[0])))
      assert.equal(start.textContent.trim(), '관전 시작')
    })

test('경기 영역과 테니스 단식·복식은 접지 않고 바로 고를 수 있다', async (t) => {
  for (const sport of ['basketball', 'tennis']) {
    const { $ } = await enter(sport, 'live', t)
    assert.ok(shown($('pickArea')), names[sport])
    assert.ok(shown($('freezeAgain')), names[sport])
    assert.equal(shown($('match')), sport === 'tennis')
  }
  const diamond = await enter('baseball', 'live', t)
  assert.ok(shown(diamond.$('areaSet')) && shown(diamond.$('areaMode')))
  assert.match(visible(diamond.$('screenArea')), /경기 영역/)
  const pitch = await enter('soccer', 'live', t)
  assert.ok(shown(pitch.$('shareCrop')) && shown(pitch.$('allShare')))
})

for (const sport of Object.keys(names))
  test(`${names[sport]} 시작 버튼은 실제로 이어질 화면을 말한다`, async (t) => {
    // More > open a video is for analysis: its settings are open, as before.
    const desk = await enter(sport, 'file', t, false)
    const { $ } = desk
    assert.equal($('watchAtStart').checked, false)
    assert.equal($('setupMore').open, true)
    assert.equal($('setupTitle').textContent, '분석 준비')
    assert.match(desk.start().textContent, /분석 시작$/)

    $('watchAtStart').click()
    assert.equal(desk.start().textContent.trim(), '관전 시작')
    assert.equal($('setupTitle').textContent, '관전 준비')
    assert.equal($('setupMore').open, true, '열어 둔 설정을 도중에 닫으면 안 됩니다.')
    $('watchAtStart').click()
    assert.match(desk.start().textContent, /분석 시작$/)
  })

for (const sport of Object.keys(names))
  test(`${names[sport]} 화면을 연결해도 펼쳐 둔 분석 설정은 그대로 있다`, async (t) => {
    const desk = await desks[sport](t)
    await desk.app.open({ view: 'screen', watchWhenReady: true })
    assert.equal(desk.$('setupMore').open, false)
    assert.equal(desk.start().textContent.trim(), '관전 시작')
    assert.equal(desk.start().disabled, true)
    desk.$('setupMore').open = true
    desk.share().click()
    await waitFor(() => !desk.start().disabled, names[sport] + ' 공유 화면')
    assert.equal(desk.$('setupMore').open, true)
  })

test('야구 관전 준비에는 아직 비어 있는 기록 표를 함께 보여 주지 않는다', async (t) => {
  const watching = await enter('baseball', 'file', t)
  assert.ok(watching.$('reviewColumns').classList.contains('sv-to-watch'))
  assert.match(read(web, 'watch.css'), /#reviewColumns\.sv-to-watch ~ \.lower\s*\{\s*display:\s*none/)
  const analysing = await enter('baseball', 'file', t, false)
  assert.ok(!analysing.$('reviewColumns').classList.contains('sv-to-watch'))
})

test('축구 중계 창 연결에서 관전 옵션을 생략하면 관전을 기본으로 준비한다', async (t) => {
  const { $ } = await enter('soccer', 'live', t, null)
  assert.equal($('commit').textContent.trim(), '관전 시작')
  assert.ok($('watchAtStart').checked)
  assert.match($('shareHelp').textContent, /전체 영역/)
  assert.ok(!shown($('sampleSize')))
  $('setupMore').open = true
  assert.ok(shown($('sampleSize')))
  assert.match($('sampleSize').textContent, /분석 표본 · 1280 × 720/)
})

test('축구 기록원 도구에서 관전을 명시적으로 끄면 분석 설정을 펼친다', async (t) => {
  const { $ } = await enter('soccer', 'live', t, false)
  assert.equal($('commit').textContent.trim(), '분석 시작')
  assert.equal($('setupMore').open, true)
})

test('설정을 접어 둔 동안에는 미리보기를 눌러도 코트 기준점이 찍히지 않는다', async (t) => {
  const { $, win } = await enter('tennis', 'file', t)
  $('overlay').getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 450 })
  const tap = () => $('overlay').dispatchEvent(new win.MouseEvent('click', { clientX: 200, clientY: 200 }))
  tap()
  assert.equal($('begin').disabled, false)
  assert.equal($('backPoint').disabled, true)

  $('setupMore').open = true
  tap()
  assert.equal($('backPoint').disabled, false)
  assert.equal($('begin').disabled, true)
  // The reason stays next to the button when the settings are folded again.
  $('setupMore').open = false
  assert.ok(shown($('beginNote')))
  assert.match($('beginNote').textContent, /기준점/)
  $('resetPoints').click()
  assert.equal($('begin').disabled, false)
  assert.doesNotMatch($('beginNote').textContent, /기준점/)
})

test('야구 예시를 보고 온 뒤에도 중계로 관전은 빈 연결 화면에서 시작한다', async (t) => {
  const { $, app } = await baseball(t)
  await app.open({ view: 'pitching' })
  await waitFor(() => !$('start').disabled, '투구 예시')
  assert.equal($('start').textContent.trim(), '동작 분석 시작')
  assert.equal($('setupMore').open, true)

  await app.open({ view: 'screen', watchWhenReady: true })
  assert.equal($('screenIntro').hidden, false)
  assert.equal($('video').hidden, true)
  assert.equal($('start').textContent.trim(), '관전 시작')
  assert.equal($('start').disabled, true)
  assert.equal($('setupMore').open, false)
  $('screenStart').click()
  await waitFor(() => !$('start').disabled, '공유 화면')
  assert.equal($('screenIntro').hidden, true)
  assert.equal($('video').hidden, false)
})

test('야구 중계 창 연결은 관전이 기본이며 명시적으로 분석을 선택하면 설정을 연다', async t => {
  const { $, app } = await baseball(t)
  await app.open({ view: 'screen' })
  assert.ok($('watchAtStart').checked && !$('setupMore').open)
  await app.open({ view: 'screen', watchWhenReady: false })
  assert.ok(!$('watchAtStart').checked && $('setupMore').open)
})

test('야구 관전 후 데스크에서 분석 설정을 다시 열어 수동 제외와 일시정지를 조작한다', async (t) => {
  const { $ } = await enter('baseball', 'file', t)
  $('autoBoard').checked = false
  $('autoBoard').dispatchEvent(new ($('autoBoard').ownerDocument.defaultView.Event)('change'))
  $('start').click()
  await waitFor(() => !$('watchBroadcast').hidden, '전체창')
  assert.equal($('start').textContent.trim(), '일시정지')
  $('watchLeave').click()
  await waitFor(() => $('watchBroadcast').hidden, '기록 데스크 복귀')
  const fold = $('setupMore')
  assert.ok(!fold.open && !shown($('skip')))
  assert.ok(shown($('start')) && shown($('finish')))
  fold.querySelector('summary').click()
  assert.ok(shown($('skip')) && shown($('markAd')))
  $('skip').click()
  assert.equal($('skip').getAttribute('aria-pressed'), 'true')
  $('skip').click()
  assert.equal($('skip').getAttribute('aria-pressed'), 'false')
  $('start').click()
  assert.equal($('start').textContent.trim(), '계속')
  assert.equal(fold.open, true)
  $('finish').click()
  await waitFor(() => !$('start').disabled, '분석 종료')
  assert.ok(shown($('setup')) && shown($('trackOpen')))
  $('setup').click()
  assert.ok(shown($('editor')) && shown($('crop')))
  $('cancel').click()
  assert.ok(shown($('video')) && shown($('setup')) && $('editor').hidden)
})
