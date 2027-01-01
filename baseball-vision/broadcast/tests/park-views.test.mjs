import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { createPark } from '../public/park.mjs'
import { bases, previewScene } from '../public/park-scene.mjs'
import * as paint from '../public/park-renderer.mjs'

test('2D uses a single orthographic ground scale and places every base and deep fly in the park', () => {
  const view = paint.flatPark()
  assert.deepEqual(view(17, 0, 15), view(17, 7, 15))
  const delta = (x, z) =>
    Math.hypot(
      ...view(x, 0, z)
        .slice(0, 2)
        .map((n, i) => n - view(0, 0, 0)[i])
    )
  assert.ok(Math.abs(delta(0, 10) - delta(10, 0)) < 0.001)
  for (const [x, z] of [...bases, [0, 117], [-69, 69], [69, 69]]) {
    const [left, top] = view(x, 0, z)
    assert.ok(left > 4 && left < 436 && top > 4 && top < 296)
  }
})

for (const key of ['livePark', 'simPark', 'collectPark', 'coachPark'])
  test(key + ' · original play survives 2D, 3D, close, infield and pitch changes', (t) => {
    const w = new JSDOM(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')).window
    const old = globalThis.document
    globalThis.document = w.document
    t.after(() => {
      globalThis.document = old
      w.close()
    })
    const cache = new WeakMap()
    w.HTMLCanvasElement.prototype.getContext = function () {
      if (!cache.has(this)) {
        const ctx = createCanvas(this.width, this.height).getContext('2d')
        const draw = ctx.drawImage.bind(ctx)
        ctx.drawImage = (bg, ...args) => draw(cache.get(bg)?.canvas ?? bg, ...args)
        cache.set(this, ctx)
      }
      return cache.get(this)
    }
    const root = w.document.getElementById(key),
      canvas = root.querySelector('canvas')
    const select = (kind) => root.querySelector('[data-viewpoint="' + kind + '"]')
    assert.deepEqual(
      [...root.querySelectorAll('.parkViews button')].map((b) => b.textContent),
      ['2D', '3D', '근접', '리얼 3D']
    )
    const scene = previewScene(4540),
      original = structuredClone(scene)
    const park = createPark(root, () => ({ text: '1회 초', bases: 3 }))
    park.render(scene)
    const snapshot = () => canvas.getContext('2d').canvas.toBuffer('image/png')
    const show = (kind) => {
      select(kind).click()
      assert.equal(select(kind).getAttribute('aria-pressed'), 'true')
      assert.equal(root.querySelectorAll('.parkViews button[aria-pressed="true"]').length, 1)
      assert.match(canvas.getAttribute('aria-label'), /공 표시/)
      return snapshot()
    }
    const close = show('follow'),
      flat = show('flat')
    assert.equal(root.querySelector('[data-title]').textContent, '2D 야구장')
    assert.match(canvas.getAttribute('aria-label'), /^2D/)
    canvas.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight' }))
    assert.ok(flat.equals(snapshot()))
    park.lines(false)
    assert.ok(!flat.equals(snapshot()))
    park.lines(true)
    assert.ok(flat.equals(snapshot()))
    park.scheme('start')
    assert.ok(!flat.equals(snapshot()))
    park.scheme('cover')
    assert.ok(!flat.equals(snapshot()))
    park.scheme(null)
    assert.ok(flat.equals(snapshot()))
    const angle = root.querySelector('[data-angles]')
    assert.ok(angle, '각도')
    assert.ok(angle.disabled)
    const all = show('all')
    assert.ok(!angle.disabled)
    angle.click()
    const panel = w.document.getElementById(angle.getAttribute('aria-controls'))
    assert.equal(panel.hidden, false)
    const [bearing, altitude, scale] = panel.querySelectorAll('input')
    const set = (input, value) => {
      input.value = value
      input.dispatchEvent(new w.Event('input'))
    }
    set(bearing, 22)
    const turned = snapshot()
    assert.ok(!all.equals(turned))
    set(altitude, 64)
    const high = snapshot()
    assert.ok(!turned.equals(high))
    set(scale, 120)
    const zoomed = snapshot()
    assert.ok(!high.equals(zoomed))
    canvas.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    assert.equal(+bearing.value, 15)
    panel.querySelector('button').click()
    assert.ok(all.equals(snapshot()))
    set(scale, 125)
    canvas.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }))
    assert.ok(all.equals(snapshot()))
    set(bearing, -20)
    assert.ok(show('flat').equals(flat))
    assert.equal(panel.hidden, true)
    assert.equal(angle.getAttribute('aria-expanded'), 'false')
    assert.equal(angle.disabled, true)
    assert.equal(show('all').equals(all), false)
    assert.equal(+bearing.value, -20)
    assert.ok(show('follow').equals(close), 'close framing starts at its default angle')
    show('all')
    canvas.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }))
    assert.equal(root.querySelector('[data-title]').textContent, '3D 야구장')
    for (const alt of [close, all, show('infield'), show('pitch')]) assert.ok(!flat.equals(alt))
    assert.ok(!all.equals(close))
    assert.ok(show('follow').equals(close))
    const real = show('real')
    assert.equal(root.dataset.camera, 'real')
    assert.equal(root.querySelector('[data-title]').textContent, '리얼 3D 야구장')
    assert.match(canvas.getAttribute('aria-label'), /^리얼 3D/)
    for (const other of [all, flat, close]) assert.ok(!real.equals(other))
    park.lines(false)
    assert.ok(!real.equals(snapshot()))
    park.lines(true)
    assert.ok(real.equals(snapshot()))
    Object.defineProperty(canvas, 'clientWidth', { value: 208 })
    canvas.setPointerCapture = (id) => assert.equal(id, 7)
    canvas.onpointerdown({ pointerId: 7, button: 0, isPrimary: true, clientX: 20, clientY: 35 })
    canvas.onpointermove({ pointerId: 7, clientX: 52, clientY: 51 })
    canvas.onpointerup({ pointerId: 7 })
    assert.equal(+bearing.value, 20)
    assert.equal(+altitude.value, 56)
    const dragged = snapshot()
    assert.ok(!real.equals(dragged))
    park.render(scene)
    assert.ok(dragged.equals(snapshot()))
    show('flat')
    assert.ok(show('real').equals(dragged))
    canvas.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    assert.equal(+bearing.value, 13)
    assert.ok(!dragged.equals(snapshot()))
    canvas.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }))
    assert.ok(real.equals(snapshot()))
    park.render({ ms: 0, people: [], ball: [] })
    assert.match(canvas.getAttribute('aria-label'), /선수 0명 · 공 미확인/)
    assert.ok(!real.equals(snapshot()))
    park.render(scene)
    assert.ok(real.equals(snapshot()))
    assert.deepEqual(scene, original)
  })
