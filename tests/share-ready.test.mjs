// A browser that cannot share its screen says so on the button itself, before
// the viewer has picked a sport and reached a share step that must refuse.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { IDBFactory } from 'fake-indexeddb'
import { JSDOM } from 'jsdom'
import { web, foot, bb, read, snapshot } from './fixtures.mjs'
import { watchBlock } from '../web/ready.mjs'

const engines = { ...snapshot.engines, courts: true, tennis: { ready: true }, basketball: { ready: true } }
const sports = ['soccer', 'baseball', 'basketball', 'tennis']
const page = (
  await build({
    entryPoints: [resolve(web, 'app.mjs')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    plugins: [
      {
        name: 'local-import-map',
        setup(b) {
          b.onResolve({ filter: /^\/baseball\/[\w-]+\.mjs$/ }, (a) => ({ path: resolve(bb, a.path.split('/').at(-1)) }))
          b.onResolve({ filter: /^\/(match|pitch|pose|tactics|commentary)\.mjs$/ }, (a) => ({ path: resolve(foot, a.path.slice(1)) }))
        }
      }
    ]
  })
).outputFiles[0].text

async function waitFor(fn, what) {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 5000) throw Error('기대했던 ' + what + '이 없습니다.')
    await delay(5)
  }
}
async function home(t, devices) {
  const { window: win } = new JSDOM(read(web, 'index.html'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://127.0.0.1:8790/'
  })
  t.after(() => win.close())
  Object.assign(win, {
    isSecureContext: true,
    indexedDB: new IDBFactory(),
    structuredClone,
    scrollTo() {},
    fetch: async (path) => {
      assert.equal(path, '/studio/catalog')
      return Response.json({ ...snapshot, engines })
    }
  })
  if (devices) Object.defineProperty(win.navigator, 'mediaDevices', { value: devices })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.eval(page)
  const $ = (id) => win.document.getElementById(id)
  await waitFor(() => $('records').getAttribute('aria-busy') === 'false', '홈 화면')
  const button = (choice) => win.document.querySelector(`[data-watch="${choice}"]`)
  const reason = (choice) => {
    const small = button(choice).querySelector('small')
    return small.hidden ? '' : small.textContent
  }
  return { win, $, button, reason }
}

test('중계 창 연결을 지원하지 않는 브라우저는 네 종목의 중계 버튼에서 이유를 알린다', async (t) => {
  const { $, button, reason } = await home(t)
  for (const sport of sports) {
    assert.match(reason(sport + ':live'), /중계 창을 연결할 수 없어요/, sport)
    assert.equal(reason(sport + ':file'), '', sport + ' 녹화는 볼 수 있습니다.')
    button(sport + ':live').click()
    await waitFor(() => $('box').open, '안내')
    assert.match($('title').textContent, /중계 창 연결$/)
    assert.match($('body').textContent, /중계 창을 연결할 수 없어요/)
    assert.match($('body').textContent, /녹화 파일은 이 브라우저에서도/)
    assert.equal($('desks').children.length, 0, '연결할 수 없는 중계 설정을 열지 않습니다.')
    $('box').close()
  }
})

test('중계 창 연결이 가능한 브라우저에서는 이유를 보이지 않는다', async (t) => {
  const { reason } = await home(t, { getDisplayMedia() {} })
  for (const sport of sports) for (const way of ['live', 'file']) assert.equal(reason(sport + ':' + way), '')
})

test('중계 창 연결이 불가능한 브라우저는 준비 확인에서도 모두 막는다', () => {
  const block = (browser) => watchBlock('soccer', 'live', { asked: true, engines, browser })
  const share = { mediaDevices: { getDisplayMedia() {} } }
  assert.equal(block({ isSecureContext: true, navigator: share }), null)
  for (const browser of [
    { isSecureContext: true, navigator: {} },
    { isSecureContext: true, navigator: { mediaDevices: null } },
    { isSecureContext: true, navigator: { mediaDevices: {} } },
    { isSecureContext: false, navigator: {} },
    { isSecureContext: false, navigator: share }
  ])
    assert.match(block(browser)?.reason || '', /중계 창을 연결할 수 없어요/, JSON.stringify(browser))
})
