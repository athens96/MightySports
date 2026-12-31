import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { JSDOM } from 'jsdom'

export function view(t, content) {
  const head = content.match(/<script>([\s\S]*?)<\/script>/)[1]
  const expected = createHash('sha256').update(head).digest('base64')
  assert.ok(content.includes("script-src 'sha256-" + expected + "'"))
  assert.ok(content.includes("connect-src 'none'"))
  // Parse actual DOM and script. Replace long video byte strings with a sentinel.
  // Drawing and decoding are separately exercised against the real clips.
  let shell = content
  for (const key of ['kick', 'demo', 'practice', 'belmont']) {
    const marker = 'id="sample-' + key + '">'
    const i = shell.indexOf(marker)
    if (i >= 0)
      shell =
        shell.slice(0, i + marker.length) + 'data:video/mp4;base64,AA' + shell.slice(shell.indexOf('</script>', i))
  }
  const dom = new JSDOM(shell, { runScripts: 'outside-only', pretendToBeVisual: true })
  const w = dom.window
  const get = (s) => w.document.querySelector(s)
  const errors = []
  w.addEventListener('error', (e) => errors.push(e.message))
  t.after(() => {
    w.close()
    assert.deepEqual(errors, [])
  })
  const media = w.HTMLVideoElement.prototype
  media.load = media.pause = () => {}
  for (const [key, value] of Object.entries({
    videoWidth: 1280,
    videoHeight: 720,
    readyState: 3,
    duration: 7.2
  })) {
    Object.defineProperty(media, key, { configurable: true, value })
  }
  w.HTMLCanvasElement.prototype.getContext = function () {
    if (!this.ctx)
      this.ctx = new Proxy(
        {
          canvas: this,
          createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
          measureText: () => ({ width: 40 }),
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} })
        },
        { get: (obj, k) => obj[k] ?? (() => {}) }
      )
    return this.ctx
  }
  w.eval(head)
  return { w, get }
}

export function displayClock(w, concurrent = 1) {
  let key = 0
  const callbacks = new Map()
  w.requestAnimationFrame = (f) => {
    callbacks.set(++key, f)
    return key
  }
  w.cancelAnimationFrame = (id) => callbacks.delete(id)
  return {
    size: () => callbacks.size,
    frame(ms) {
      assert.ok(callbacks.size && callbacks.size <= concurrent, '재생과 미니맵에 필요한 그리기만 허용')
      for (const [id, fn] of [...callbacks]) if (callbacks.delete(id)) fn(ms)
    }
  }
}
