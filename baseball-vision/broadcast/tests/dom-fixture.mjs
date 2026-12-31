import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { createCanvas } from '@napi-rs/canvas'
import { JSDOM, VirtualConsole } from 'jsdom'
import { makeBundle } from '../bundle.mjs'
import { decode, examplePath } from '../verify.mjs'
import { parseArchive } from '../public/analysis.mjs'

const defaultSize = { width: 960, height: 540 }

async function testDocument(motion) {
  let html = await makeBundle({ worker: motion ? '/* test payload */' : '' })
  // parse5 allocates a linked string for each character of a long attribute.
  // Verify all MP4 bytes, then give the simulated player short unique URLs.
  // The canvas and worker still consume the video decoded from those files.
  for (const [i, name] of ['pitching', 'batting', 'practice'].entries()) {
    const prefix = 'data-' + name + '="data:video/mp4;base64,'
    const payload = readFileSync(new URL('../public/' + name + '.mp4', import.meta.url), 'base64')
    const attr = prefix + payload + '"'
    assert.ok(html.includes(attr), name + ' MP4 must be embedded intact')
    html = html.replace(attr, prefix + Buffer.from([i]).toString('base64') + '"')
  }
  return Buffer.from(html).toString()
}

// jsdom has no media decoder. Feed the bundled application the MP4 frames decoded
// by FFmpeg and only replace the platform video, canvas and clock interfaces.
export async function loadTool(
  t,
  { workerClass, motion = false, screen = false, still = false, query = '', size = defaultSize, recording = null } = {}
) {
  let worker,
    frameCallback,
    pushFrame,
    closedFrames = 0,
    playing = false,
    queued = 0
  const compiled = new URL('../../out/broadcast/vision-worker.mjs', import.meta.url)
  const workerJS = motion ? readFileSync(compiled, 'utf8') : ''
  if (motion) {
    // The standalone worker must parse as a classic script. Avoid a large
    // jsdom text node by substituting a token after checking the payload.
    assert.equal(workerJS.includes('import.meta'), false)
    const artifact = readFileSync(new URL('../../out/broadcast/verifier.html', import.meta.url), 'utf8')
    assert.ok(
      artifact.includes('id="embeddedWorker" type="application/octet-stream">' + workerJS + '</script>')
    )
  }
  const waitForFrames = async () => {
    while (queued > 0) await once(worker, 'message')
  }
  const stills = new Map()
  const practiceFile = new URL('../public/practice.mp4', import.meta.url)
  const practiceStill = createCanvas(size.width, size.height)
  for await (const pixels of decode(decodeURIComponent(practiceFile.pathname), 3500, size))
    practiceStill.getContext('2d').putImageData(pixels, 0, 0)
  let ms = 0
  if (!motion)
    for await (const image of decode(examplePath, null, size, 8)) {
      if (
        [0, 3500, 9000, 9250, 9500, 11500, 13000, 13250, 13500].includes(ms) ||
        (4250 <= ms && ms <= 5250)
      ) {
        const frame = createCanvas(size.width, size.height)
        frame.getContext('2d').putImageData(image, 0, 0)
        stills.set(ms, frame)
      }
      ms += 125
    }
  if (!motion) assert.equal(ms, 24000)
  const current = createCanvas(size.width, size.height)
  let clock = 0,
    tick,
    download,
    reviewDecoder
  const html = await testDocument(motion)
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (e) => errors.push(e.message))
  const dom = new JSDOM(html, {
    url: 'file:///verifier.html' + (screen ? query : query || '?input=demo'),
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(w) {
      w.structuredClone = structuredClone
      if (screen) {
        w.isSecureContext = true
        w.performance.now = () => 60000 + clock
        let stream = null
        const track = new w.EventTarget()
        track.muted = false
        track.stop = () => {
          track.stopped = true
        }
        if (screen === 'track') {
          w.MediaStreamTrackProcessor = class {
            constructor(opts) {
              assert.equal(opts.track, track)
              this.readable = new ReadableStream({
                start(controller) {
                  pushFrame = (ms) => {
                    let closed = false
                    current.timestamp = (ms + 57000) * 1000
                    current.displayWidth = size.width
                    current.displayHeight = size.height
                    current.close = () => {
                      assert.equal(closed, false)
                      closed = true
                      closedFrames++
                    }
                    controller.enqueue(current)
                  }
                },
                cancel() {
                  pushFrame = null
                }
              })
            }
          }
        }
        Object.defineProperty(w.HTMLVideoElement.prototype, 'srcObject', {
          set(v) {
            stream = v
            // A paused tab sends its first picture only when something moves.
            if (v && !still) queueMicrotask(() => this.dispatchEvent(new w.Event('loadeddata')))
          },
          get() {
            return stream
          }
        })
        Object.defineProperty(w.navigator, 'mediaDevices', {
          value: {
            getDisplayMedia: async (options) => {
              assert.equal(options.video, true)
              assert.equal(options.audio, false)
              assert.equal(options.selfBrowserSurface, 'exclude')
              assert.equal(options.monitorTypeSurfaces, 'exclude')
              return { getVideoTracks: () => [track], getTracks: () => [track] }
            }
          }
        })
      }
      const urls = new Map()
      w.Blob = Blob
      w.DecompressionStream = DecompressionStream
      w.Response = Response
      w.URL.createObjectURL = (file) => {
        const token = 'blob:test-' + urls.size
        urls.set(token, file)
        return token
      }
      w.URL.revokeObjectURL = (token) => urls.delete(token)
      if (workerClass) w.Worker = workerClass
      w.requestAnimationFrame = () => 1
      w.cancelAnimationFrame = () => {}
      if (motion) {
        w.Worker = class {
          constructor(src, options) {
            assert.ok(urls.has(src))
            assert.equal(options.type, 'classic')
            const code = [
              "import { parentPort } from 'node:worker_threads'",
              'globalThis.self=globalThis',
              'globalThis.process=undefined',
              "globalThis.location={href:'blob:null/vision'}",
              "globalThis.fetch=async()=>{throw Error('worker tried to use the network')}",
              'globalThis.postMessage=data=>parentPort.postMessage(data)',
              'await import(' + JSON.stringify(compiled.href) + ')',
              "parentPort.on('message',data=>globalThis.onmessage({data}))"
            ].join('\n')
            worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(code)), {
              type: 'module'
            })
            worker.on('message', (data) => {
              if (data.type === 'observed' || data.type === 'done') queued--
              if (data.type === 'error') errors.push(data.message)
              this.onmessage({ data })
            })
            worker.on('error', (e) => errors.push(e.message))
          }
          postMessage(msg, transfer) {
            if (msg.type === 'frame' || msg.type === 'stop') queued++
            // Native canvas surfaces own nontransferable Node buffers.
            if (msg.pixels) {
              assert.ok(msg.pixels.buffer === transfer[0])
              const pixels = new Uint8ClampedArray(msg.pixels)
              worker.postMessage({ ...msg, pixels }, [pixels.buffer])
            } else worker.postMessage(msg, transfer)
          }
          terminate() {
            return worker.terminate()
          }
        }
      }
      w.HTMLAnchorElement.prototype.click = function () {
        if (this.download) download = urls.get(this.href)
      }
      const contexts = new WeakMap()
      const proto = w.HTMLCanvasElement.prototype
      for (const name of ['width', 'height']) {
        const property = Object.getOwnPropertyDescriptor(proto, name)
        Object.defineProperty(proto, name, {
          ...property,
          set(value) {
            property.set.call(this, value)
            const ctx = contexts.get(this)
            if (ctx) ctx.canvas[name] = value
          }
        })
      }
      proto.getContext = function () {
        if (contexts.has(this)) return contexts.get(this)
        const ctx = createCanvas(this.width, this.height).getContext('2d')
        const draw = ctx.drawImage.bind(ctx)
        ctx.drawImage = (source, ...args) => {
          if (source instanceof w.HTMLVideoElement) {
            const at = Math.round(source.currentTime * 1000)
            source =
              at === 3500 && source.getAttribute('src') === source.dataset.practice
                ? practiceStill
                : (stills.get(at) ?? current)
          }
          if (source instanceof w.HTMLCanvasElement) source = contexts.get(source).canvas
          draw(source, ...args)
        }
        contexts.set(this, ctx)
        return ctx
      }
      const video = w.HTMLVideoElement.prototype
      const secondary = new WeakMap()
      const emit = (el, name) => queueMicrotask(() => el.dispatchEvent(new w.Event(name)))
      Object.defineProperties(video, {
        src: {
          set(url) {
            this.setAttribute('src', url)
            if (this.id !== 'video') {
              secondary.set(this, { ms: 0, playing: false })
              reviewDecoder = this
            }
            emit(this, 'loadeddata')
          }
        },
        currentTime: {
          get() {
            return (secondary.get(this)?.ms ?? clock) / 1000
          },
          set(value) {
            if (secondary.has(this)) secondary.get(this).ms = Math.round(value * 1000)
            else clock = Math.round(value * 1000)
            emit(this, 'seeked')
          }
        },
        duration: { value: recording?.duration ?? 24 },
        videoWidth: { value: size.width },
        videoHeight: { value: size.height },
        readyState: { value: 4 },
        seeking: { value: false },
        paused: {
          get() {
            return !(secondary.get(this)?.playing ?? playing)
          }
        }
      })
      video.load = video.pause = function () {
        if (secondary.has(this)) secondary.get(this).playing = false
        else playing = false
      }
      video.play = async function () {
        if (secondary.has(this)) secondary.get(this).playing = true
        else playing = true
      }
      video.requestVideoFrameCallback = (fn) => {
        frameCallback = fn
        return 1
      }
      video.cancelVideoFrameCallback = () => {
        frameCallback = undefined
      }
      const set = w.setInterval,
        clear = w.clearInterval
      w.setInterval = (fn, delay) => {
        if (delay !== 60) return set(fn, delay)
        tick = fn
        return -1
      }
      w.clearInterval = (id) => {
        if (id === -1) tick = null
        else clear(id)
      }
    }
  })
  t.after(async () => {
    dom.window.close()
    await worker?.terminate()
  })
  await setImmediate()
  const get = (id) => dom.window.document.getElementById(id)
  const click = async (id) => {
    const el = get(id)
    assert.ok(!el.disabled && !el.closest('[hidden]'), id + ' should be actionable')
    el.click()
    await setImmediate()
    assert.deepEqual(errors, [])
  }
  const seek = async (ms) => {
    get('video').currentTime = ms / 1000
    await setImmediate()
  }
  async function run() {
    let at = 0
    for await (const image of decode(examplePath, null, size)) {
      clock = at
      current.getContext('2d').putImageData(image, 0, 0)
      assert.ok(tick, get('error').textContent)
      tick()
      at += 250
    }
    get('video').dispatchEvent(new dom.window.Event('ended'))
    assert.equal(tick, null)
    assert.deepEqual(errors, [])
  }
  assert.deepEqual(errors, [])
  assert.equal(get('error').textContent, '')
  assert.equal(clock, screen || (motion && !query) ? 0 : 3500)
  if (motion) {
    assert.ok(worker)
    // Node has no GPU, so the page falls back to its smaller player model.
    const prepared = /^동작 모델 준비됨/
    if (!prepared.test(get('modelStatus').textContent)) await once(worker, 'message')
    assert.deepEqual(errors, [])
    assert.match(get('modelStatus').textContent, prepared)
  }
  // Exercise the file and profile widgets using real decoded reference
  // frames. Clear them before playback so a seek sample can never replace a
  // frame arriving on the live clock. No original pixels enter a download.
  async function openRecording() {
    const { path, profile } = recording
    get('watchAtStart').checked = false
    get('videoFile').onchange({ target: { files: [{ name: 'recording.webm' }] } })
    await setImmediate()
    const marks = new Set([
      profile.referenceMs,
      profile.ending?.at,
      profile.exclusion?.at,
      ...(profile.nameSamples ?? []).map((r) => r.at)
    ])
    for (const ms of marks) {
      if (ms == null) continue
      for await (const image of decode(path, ms, size)) {
        const frame = createCanvas(size.width, size.height)
        frame.getContext('2d').putImageData(image, 0, 0)
        stills.set(ms, frame)
      }
    }
    const file = new Blob([JSON.stringify(profile)])
    await get('profileFile').onchange({ target: { files: [file] } })
    assert.equal(get('error').textContent, '')
    if (profile.autoBoard && !profile.boxes) {
      assert.equal(stills.size, 0)
      assert.match(get('lineupHint').textContent, /미리보기/)
      await click('useLineup')
      assert.equal(get('autoBoard').checked, true)
    } else assert.match(get('tip').textContent, /설정 적용 완료/)
    assert.deepEqual(errors, [])
    stills.clear()
  }
  async function watch(
    name,
    { fps = 30, skip = false, onFrame, inset, callbackDelay, paced = false, maxFrames = Infinity } = {}
  ) {
    const path =
      recording?.path ?? decodeURIComponent(new URL('../public/' + name + '.mp4', import.meta.url).pathname)
    let late = 0,
      maxDrift = 0
    let origin,
      expectedElapsed = 0
    const rateFrames = {}
    let index = 0,
      visible = 0
    const ctx = current.getContext('2d')
    const raw = inset && createCanvas(size.width, size.height)
    for await (const frame of decode(path, null, size, fps, maxFrames)) {
      if (paced && index) {
        const rate = screen ? 1 : get('video').playbackRate
        expectedElapsed += 1000 / fps / rate
        rateFrames[rate] = (rateFrames[rate] ?? 0) + 1
        const remaining = origin + expectedElapsed - performance.now()
        if (remaining > 0) await delay(remaining)
        if (remaining < -1000 / fps) late++
        maxDrift = Math.max(maxDrift, -remaining)
      }
      if (inset) {
        raw.getContext('2d').putImageData(frame, 0, 0)
        ctx.fillStyle = '#101010'
        ctx.fillRect(0, 0, size.width, size.height)
        ctx.drawImage(raw, ...inset)
      } else ctx.putImageData(frame, 0, 0)
      const mediaMs = Math.round((index * 1000) / fps)
      clock = mediaMs + (callbackDelay?.(index) ?? 0)
      if (!index) {
        if (get('videoTools').hidden) await click('videoOptions')
        get('watchAtStart').checked = false
        if (!get('overlayOn').checked) await click('overlayOn')
        await click('start')
        // Preparing the roster yields to the page between names, so reading
        // starts a few turns after the click.
        for (let i = 0; i < 400 && get('start').disabled; i++) await delay(5)
        if (skip) await click('skip')
        origin = performance.now()
      }
      if (screen === 'track') {
        assert.equal(frameCallback, undefined)
        assert.ok(pushFrame, get('error').textContent)
        pushFrame(mediaMs)
        await setImmediate()
        assert.equal(closedFrames, index + 1)
      } else {
        assert.ok(frameCallback, get('error').textContent)
        frameCallback(0, { mediaTime: mediaMs / 1000, presentedFrames: index + 1 })
      }
      tick()
      if (!paced) await waitForFrames()
      if (!get('recognition').hidden) visible++
      if (onFrame) await onFrame(index)
      index++
    }
    if (paced) await waitForFrames()
    if (screen) {
      const video = get('video')
      const track = video.srcObject.getVideoTracks()[0]
      track.dispatchEvent(new dom.window.Event('ended'))
      assert.ok(track.stopped)
      if (screen === 'track') assert.equal(pushFrame, null)
      assert.equal(video.srcObject, null)
    } else get('video').dispatchEvent(new dom.window.Event('ended'))
    await waitForFrames()
    await setImmediate()
    assert.equal(tick, null)
    assert.equal(get('error').textContent, '')
    assert.deepEqual(errors, [])
    return {
      frames: index,
      visible,
      ...(paced
        ? {
            elapsedMs: Math.round(performance.now() - origin),
            rateFrames,
            late,
            maxDrift: Math.round(maxDrift)
          }
        : {})
    }
  }
  const doc = dom.window.document
  const hash = createHash('sha256').update(doc.scripts[0].textContent).digest('base64')
  assert.ok(doc.querySelector('meta[http-equiv]').content.includes('sha256-' + hash))
  assert.equal(doc.querySelectorAll('script[src],iframe,link[rel=stylesheet]').length, 0)
  assert.ok(get('video').dataset.example === 'data:video/mp4;base64,' + readFileSync(examplePath, 'base64'))
  return {
    get,
    click,
    run,
    watch,
    openRecording,
    seek,
    clock: () => clock,
    present(ms) {
      clock = ms
      frameCallback(0, { mediaTime: ms / 1000 })
    },
    sample() {
      assert.ok(tick)
      tick()
    },
    reviewDecoder: () => reviewDecoder,
    downloaded: () => download.text(),
    saved: async () => parseArchive(await download.text())
  }
}
