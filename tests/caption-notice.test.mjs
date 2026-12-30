// Captions are made from the sound a viewer shares, and what was said is kept
// in the match record, which can be saved and passed on. Whoever turns captions
// on has to see that before starting, not find it behind a closed fold.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { web, foot, bb, read } from './fixtures.mjs'
import { mountCourt } from '../web/court-app.mjs'
import { createWatch } from '../web/watch.mjs'

const names = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }
const kept = /이 기기에서만 처리합니다\. 확정 자막은 경기 기록에 포함됩니다\./

function page(html, url) {
  const { window: win } = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true })
  const nothing = () => {}
  Object.assign(win, { Blob, File, Response, structuredClone, TextDecoder, TextEncoder, DecompressionStream, scrollTo: nothing })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  win.HTMLElement.prototype.scrollIntoView = nothing
  Object.assign(win.HTMLMediaElement.prototype, { load: nothing, play: async () => {}, pause: nothing })
  win.isSecureContext = true
  Object.defineProperty(win.navigator, 'mediaDevices', { value: { getDisplayMedia: async () => { throw Error('공유 안 함') } } })
  const ink = new Proxy(
    {
      getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }),
      measureText: (words) => ({ width: words.length * 7 }),
      createLinearGradient: () => ({ addColorStop: nothing }),
      createRadialGradient: () => ({ addColorStop: nothing })
    },
    { get: (own, key) => own[key] ?? nothing, set: () => true }
  )
  win.HTMLCanvasElement.prototype.getContext = () => ink
  return win
}
async function studio(dir, html, path) {
  const win = page(read(dir, html), 'https://sports.test' + path)
  const script = await build({
    entryPoints: [resolve(dir, 'app.mjs')], bundle: true, write: false, platform: 'browser', format: 'iife'
  })
  win.fetch = async (url) => {
    if (url === '/api/catalog')
      return Response.json({ models: ['field', 'football', 'players', 'ball11'], poseModels: ['rtmo'], review: null, matches: [] })
    return Response.json(JSON.parse(read(foot, url.slice(1))))
  }
  win.Worker = class {
    constructor() {
      queueMicrotask(() => this.onmessage({ data: { type: 'ready' } }))
    }
    postMessage() {}
    terminate() {}
  }
  Object.defineProperty(win, 'parent', { value: {} })
  win.eval(script.outputFiles[0].text)
  return win
}
async function court(sport) {
  const win = page(read(web, 'court.html'), 'http://127.0.0.1:8791/studio/court.html?sport=' + sport)
  const app = mountCourt(win.document, { sport, reader: { type: null, stop() {} } })
  return Object.assign(win, { app })
}
const desks = {
  soccer: async () => {
    const win = await studio(foot, 'index.html', '/soccer/?studio=1')
    return { win, app: win.pitchlog, screen: 'dialog' }
  },
  baseball: async () => {
    const win = await studio(bb, 'index.html', '/baseball/?studio=1&input=screen')
    return { win, app: win.diamond, screen: 'controls' }
  },
  basketball: async () => {
    const win = await court('basketball')
    return { win, app: win.app, screen: 'configure' }
  },
  tennis: async () => {
    const win = await court('tennis')
    return { win, app: win.app, screen: 'configure' }
  }
}

// The words a person can read: nothing hidden, nothing inside a closed fold.
function visible(node) {
  if (node.nodeType === 3) return node.textContent
  if (node.nodeType !== 1 || node.hidden) return ''
  const shut = node.tagName === 'DETAILS' && !node.open
  return [...node.childNodes]
    .filter((child) => !shut || child.tagName === 'SUMMARY')
    .map(visible)
    .join(' ')
    .replace(/\s+/g, ' ')
}
const choose = (win, slot, language) => {
  const menu = slot.querySelector('select')
  menu.value = language
  menu.dispatchEvent(new win.Event('change', { bubbles: true }))
}

for (const sport of Object.keys(names))
  test(`${names[sport]} 중계로 관전할 때 자막을 켜면 자막이 기록에 남는다는 안내가 시작 전에 보인다`, async (t) => {
    const { win, app, screen } = await desks[sport]()
    t.after(async () => {
      // A fold reports that it opened or closed a moment later.
      await delay(10)
      app.dispose?.()
      win.close()
    })
    await app.ready
    await app.open({ view: 'screen', watchWhenReady: true })
    const $ = (id) => win.document.getElementById(id)
    assert.equal($('setupMore').open, false)
    assert.doesNotMatch(visible($(screen)), kept, '자막을 쓰지 않으면 읽을 필요가 없는 안내입니다.')
    choose(win, $('voiceSetup'), 'ko')
    assert.match(visible($(screen)), kept)
    choose(win, $('voiceSetup'), '')
    assert.doesNotMatch(visible($(screen)), kept)
  })

test('녹화 파일이나 이미 공유한 탭에서도 자막을 켜면 같은 안내가 한 번 보인다', (t) => {
  const win = page('<article><section></section></article><div id="slot"></div>', 'https://sports.test/')
  const { document: doc } = win
  const watch = createWatch({
    doc, sport: 'soccer', player: doc.querySelector('article'), stage: doc.querySelector('section'), seek() {}
  })
  t.after(() => {
    watch.dispose()
    win.close()
  })
  const tab = (tracks) => ({ getAudioTracks: () => tracks, getTracks: () => tracks, getVideoTracks: () => [] })
  const slot = doc.getElementById('slot')
  const times = () => visible(slot).split('확정 자막은 경기 기록에 포함됩니다').length - 1
  // The options each sport passes to the shared caption row.
  for (const options of [{ share: false }, {}, { compact: true }]) {
    const voice = watch.audio.setup(slot, options)
    assert.equal(times(), 0)
    choose(win, slot, 'en')
    assert.equal(times(), 1, JSON.stringify(options))
    voice.stream(tab([{ readyState: 'live' }]))
    assert.equal(times(), 1, '소리를 공유한 뒤 ' + JSON.stringify(options))
    assert.match(visible(slot), /탭 오디오 연결됨/)
    // Nothing is heard, so nothing can be kept.
    voice.stream(tab([]))
    assert.equal(times(), 0)
    assert.match(visible(slot), /소리가 없습니다/)
  }
})
