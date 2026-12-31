import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { JSDOM } from 'jsdom'
import { LiveScene, watchPlayers } from '../public/park-scene.mjs'
import { createLivePark } from '../public/park.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { parseArchive } from '../public/analysis.mjs'

import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTool } from './dom-fixture.mjs'

for (const linked of [false, true])
  test(
    (linked ? '연결한 녹화' : '타석 실습') +
      ' 관전은 드문 timeupdate 사이에도 같은 영상 시각으로 기본 근접을 그린다',
    async (t) => {
      const { get, click } = await loadTool(t, { query: '?input=practice' })
      if (linked) {
        const record = JSON.parse(
          readFileSync(new URL('../../docs/broadcast/practice.json', import.meta.url), 'utf8')
        )
        const local = { ...record, sourceType: 'file', example: false, recording: { durationMs: 24000 } }
        await get('videoFile').onchange({ target: { files: [{ name: 'local.mp4' }] } })
        await get('analysisFile').onchange({ target: { files: [new Blob([JSON.stringify(local)])] } })
        await click('sameRecording')
      }
      const video = get('video'),
        doc = video.ownerDocument,
        win = doc.defaultView
      let time = 3,
        seeking = false,
        ended = false,
        serial = 0
      const pending = new Map()
      win.requestAnimationFrame = (fn) => (pending.set(++serial, fn), serial)
      win.cancelAnimationFrame = (id) => pending.delete(id)
      Object.defineProperties(video, {
        currentTime: { get: () => time },
        seeking: { get: () => seeking },
        ended: { get: () => ended }
      })
      const emit = (type) => video.dispatchEvent(new win.Event(type))
      function tick() {
        for (const [id, fn] of [...pending]) if (pending.delete(id)) fn(time * 1000)
      }
      emit('seeked')
      await click('watchExpand')
      await video.play()
      emit('play')
      const scene = get('watchScene')
      assert.equal(get('watchMini').dataset.camera, 'follow')
      const ctx = scene.getContext('2d')
      const draw = ctx.drawImage.bind(ctx)
      let draws = 0
      ctx.drawImage = (...args) => {
        draws++
        draw(...args)
      }
      const image = () => Buffer.from(ctx.canvas.data())
      let before = image(),
        changes = 0,
        still = 0,
        max = 0
      for (let i = 1; i <= 240; i++) {
        time = 3 + i / 60
        if (i % 15 === 0) emit('timeupdate')
        tick()
        const after = image()
        if (!before.equals(after)) {
          changes++
          still = 0
        } else max = Math.max(max, ++still)
        before = after
      }
      t.diagnostic(JSON.stringify({ changes, draws, max, pending: pending.size }))
      assert.ok(changes >= 220 && max <= 5)
      assert.ok(draws <= 240)
      const prior = draws
      tick()
      tick()
      assert.equal(draws, prior)
      const changeCamera = (mode) =>
        get('watchViews')
          .querySelector('[data-watch-view=' + mode + ']')
          .click()
      changeCamera('tilt')
      assert.equal(draws, prior + 1)
      changeCamera('follow')
      assert.equal(draws, prior + 2)
      assert.equal(pending.size, 1)
      Object.defineProperty(doc, 'hidden', { configurable: true, value: true })
      time += 0.025
      tick()
      assert.equal(draws, prior + 2)
      delete doc.hidden
      tick()
      assert.equal(draws, prior + 3)
      seeking = true
      emit('seeking')
      assert.ok(get('watchMap').hidden)
      assert.equal(pending.size, 0)
      time = 4
      seeking = false
      emit('seeked')
      assert.ok(!get('watchMap').hidden)
      await video.pause()
      emit('pause')
      assert.equal(pending.size, 0)
      // The built-in clip and the linked archive have different first detections.
      const firstBall = linked ? 4.033 : 3.733
      time = firstBall - 0.001
      emit('seeked')
      changeCamera('real')
      assert.equal(get('watchMini').dataset.rendering, 'real')
      assert.match(get('watchMapCaption').textContent, /공 미확인/)
      const plate = image()
      time = firstBall
      emit('seeked')
      assert.match(get('watchMapCaption').textContent, /공 표시/)
      assert.ok(!plate.equals(image()))
      time = firstBall - 0.001
      emit('seeked')
      assert.ok(plate.equals(image()))
      assert.match(get('watchMapCaption').textContent, /공 미확인/)
      time = 0
      emit('seeked')
      assert.equal(get('watchMini').dataset.rendering, 'waiting')
      assert.ok(get('watchMap').hidden)
      assert.ok(!get('watchMiniWait').hidden)
      time = firstBall - 0.001
      emit('seeked')
      assert.equal(get('watchMini').dataset.rendering, 'real')
      assert.ok(plate.equals(image()))
      for (const mode of ['tilt', 'follow', 'real']) {
        time = 4.8
        emit('seeked')
        changeCamera(mode)
        await video.play()
        emit('play')
        for (let step = 1; step <= 9; step++) {
          time = 4.8 + step / 30
          tick()
        }
        assert.equal(get('watchMini').dataset.rendering, mode)
        const moving = image()
        await video.pause()
        emit('pause')
        assert.ok(moving.equals(image()), mode + ' 5.10초 정지')
        await video.play()
        emit('play')
        assert.ok(moving.equals(image()), mode + ' 재개')
        time += 1 / 30
        tick()
        assert.ok(!moving.equals(image()), mode + ' 다음 관측')
        await video.pause()
        emit('pause')
      }
      await video.play()
      emit('play')
      await click('watchLeave')
      const left = draws
      time += 0.04
      tick()
      assert.equal(draws, left)
      ended = true
      emit('ended')
      assert.equal(pending.size, 0)
    }
  )

const runner = (ms, patch = {}) => ({
  ms,
  view: 'running',
  camera: { start: 0 },
  ball: [],
  people: [{ id: 8, role: 'moving', x: 180 + ms * 0.04, y: 215, w: 33, h: 110 }],
  ...patch
})

test('300ms 표시 버퍼만 짧은 입력 변동을 견디고 전술판·장부의 판단과 원래 지연은 유지한다', (t) => {
  const { window } = new JSDOM(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'))
  const document = window.document
  const contexts = new WeakMap()
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!contexts.has(this)) {
      const ctx = createCanvas(this.width, this.height).getContext('2d')
      const image = ctx.drawImage.bind(ctx)
      ctx.drawImage = (other, ...args) => image(contexts.get(other)?.canvas ?? other, ...args)
      contexts.set(this, ctx)
    }
    return contexts.get(this)
  }
  const pending = new Map()
  let stamp = 0,
    serial = 0
  const platform = {
    document,
    window,
    requestAnimationFrame: (fn) => (pending.set(++serial, fn), serial),
    cancelAnimationFrame: (id) => pending.delete(id)
  }
  const old = Object.fromEntries(Object.keys(platform).map((k) => [k, globalThis[k]]))
  Object.assign(globalThis, platform)
  t.mock.method(performance, 'now', () => stamp)
  t.after(() => {
    Object.assign(globalThis, old)
    window.close()
  })
  let main, mini
  const app = createLivePark(null, {
    liveFrame: (s) => (main = s),
    miniFrame: (s) => (mini = s),
    watching: () => true
  })
  for (const steps of [[100], [250], [245, 255], [260]]) {
    app.reset('대기')
    const control = new LiveScene({ smooth: true })
    let time = 0,
      at = 0,
      before = 0,
      after = 0,
      frames = 0,
      back = 0,
      last,
      received = 0
    for (let i = 0; i < 30; i++) {
      stamp = time += steps[i % steps.length]
      const row = runner(time),
        copy = structuredClone(row)
      let expected = control.update(copy, at)
      at = expected.ms
      app.observe(row)
      assert.deepEqual(main, expected)
      assert.deepEqual(row, copy)
      assert.equal(
        document.getElementById('tacticName').textContent,
        expected.people.length ? '선수 이동' : '전개 대기'
      )
      if (mini?.people.length) received++
      const length = steps[(i + 1) % steps.length]
      for (let j = 0; j < length; j += 1000 / 60) {
        stamp = time + j
        assert.ok(pending.size <= 1)
        for (const [id, cb] of [...pending]) if (pending.delete(id)) cb(stamp)
        const next = Math.min(time - 150, Math.round(time - 300 + j))
        if (control.frames.length > 1 && next > at) {
          at = next
          expected = control.present(at)
        }
        assert.deepEqual(main, expected)
        if (steps.length === 1 && steps[0] <= 250 && main.people.length) assert.equal(mini, main)
        frames++
        if (main.people.length) before++
        if (mini?.people.length) {
          after++
          const x = mini.people[0].x
          if (x < last - 1e-5) back++
          last = x
          assert.deepEqual(mini.ball, [])
        }
      }
    }
    t.diagnostic(JSON.stringify({ steps, before, after, frames, received, back }))
    assert.equal(back, 0)
    if (steps.at(-1) > 250) {
      assert.ok(after > frames * 0.94)
      assert.equal(received, 28)
      assert.ok(before < frames * 0.4)
    } else assert.equal(before, after)
    app.observe(runner(time + 260, { view: 'blocked' }))
    assert.equal(mini?.people.length ?? 0, 0)
    assert.equal(pending.size, 0)
    assert.equal(document.getElementById('tacticName').textContent, '분석 보류')
  }
  app.stop()
})

test('미니맵 전용 주자 복구는 컷, 화면 종류 변경, 역행, 긴 공백, 광고와 불안정한 번호를 연결하지 않는다', () => {
  for (const cut of [
    runner(780, { camera: { start: 780 } }),
    runner(780, { view: 'plate' }),
    runner(240),
    runner(950),
    runner(780, { view: 'blocked' }),
    runner(780, { view: 'other' })
  ]) {
    const mini = watchPlayers()
    for (const ms of [0, 260, 520]) mini.observe(runner(ms))
    assert.equal(mini.at(220).people.length, 1)
    mini.observe(cut)
    assert.equal(mini.at(cut.ms - 300)?.people.length ?? 0, 0)
  }
  for (const patch of [
    { id: 9 },
    { role: 'player' },
    { x: 820 },
    { side: 'away' },
    { estimated: true },
    { unstable: true },
    { corrected: true }
  ]) {
    const mini = watchPlayers()
    const last = runner(260)
    Object.assign(last.people[0], patch)
    for (const row of [runner(0), last, runner(520)]) mini.observe(row)
    assert.equal(mini.at(220)?.people.length ?? 0, 0)
  }
})

test('저장 기록 미니맵은 다음 해설이 오기 전에도 반복 구간과 광고 경계를 따른다', () => {
  const record = parseArchive(readFileSync(new URL('../../docs/broadcast/practice.json', import.meta.url), 'utf8'))
  const actions = record.analysis.vision.events
  const read = diamondWatch({
    ...record,
    actions: [
      ...actions,
      { kind: 'repeat', ms: 4350, startMs: 4350, endMs: 4350, confirmed: 4350, ball: [], player: [], signals: [] }
    ]
  })
  assert.ok(read.frame(4.3, true).people.length)
  assert.equal(read.frame(4.35, true), null)
  assert.equal(read(4.35).wait, '반복 화면 의심')
  const advert = diamondWatch({ ...record, actions, spans: [{ start: 4400, end: 4600, kind: 'advert' }] })
  assert.ok(advert.frame(4.3, true).people.length)
  assert.equal(advert.frame(4.41, true), null)
})
