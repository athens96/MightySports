import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { foot, read, web } from './fixtures.mjs'
import { displayClock, view } from './offline-view.mjs'
import { watchTour } from './tour-fixture.mjs'
import { parseRoute } from '../web/desks.mjs'
import { mountCourt } from '../web/court-app.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { basketballDisplay, courtPose } from '../web/court-poses.mjs'
import { tennisDisplay } from '../web/court-tennis-display.mjs'
import { viewAt } from '../web/court-render.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const drills = [
  ['basketball', 'basketball', 'singles', 7.15, 12, /킥아웃/],
  ['tennis', 'tennis', 'singles', 10.9, 16, /직선/],
  ['doubles', 'tennis', 'doubles', 10.9, 16, /포치/]
]
const links = new JSDOM(read(web, 'index.html')).window.document.querySelectorAll('a[href*="training=1"]')

function player(w, reduced = false) {
  const clock = displayClock(w, 3)
  let now = 0
  w.performance.now = () => now
  w.matchMedia = query => ({ matches: reduced && query.includes('reduce') })
  w.scrollTo = w.HTMLMediaElement.prototype.pause = w.HTMLMediaElement.prototype.load = () => {}
  const contexts = new WeakMap()
  w.HTMLCanvasElement.prototype.getContext = function () {
    if (!contexts.has(this)) {
      const ctx = createCanvas(this.width, this.height).getContext('2d')
      const draw = ctx.drawImage.bind(ctx)
      ctx.drawImage = (source, ...args) => draw(contexts.get(source)?.canvas ?? source, ...args)
      contexts.set(this, ctx)
    }
    return contexts.get(this)
  }
  const $ = id => w.document.getElementById(id)
  const at = () => +$('timebar').value
  return {
    $, at,
    seek(t) {
      $('timebar').value = t
      $('timebar').dispatchEvent(new w.Event('input'))
    },
    until(t) {
      for (let n = 0; at() < t; n++) {
        assert.ok(n < 300, '재생 정지')
        clock.frame(now += 100)
      }
    },
    reviewing: () => !$('watchTactic').hidden && !!$('watchTacticTime').textContent,
    pixels(id) {
      const ctx = createCanvas(186, 121).getContext('2d')
      ctx.drawImage($(id).getContext('2d').canvas, 0, 0, 186, 121)
      return ctx.canvas.toBuffer('image/png')
    }
  }
}

async function open(t, route, reduced) {
  const { window: w } = new JSDOM(read(web, 'court.html'), { pretendToBeVisual: true })
  const ui = player(w, reduced)
  const app = mountCourt(w.document, { sport: route.sport })
  t.after(() => { app.dispose(); w.close() })
  await app.ready
  await app.open(route)
  await app.watch(true)
  w.document.querySelector('[data-watch-view=follow]').click()
  return ui
}

for (const [i, [id, sport, match, at, next, title]] of drills.entries()) {
  const route = parseRoute(links[i].hash)
  test('MS-46 · ' + id + ' 원본 표본과 후속 연습의 동작·타점이 일치하고 저장본에는 휴식 권한이 없다', () => {
    const original = new CourtHistory(courtDemo(sport, match))
    const record = courtDemo(sport, match, { miniGame: true })
    const training = new CourtHistory(record)
    const copy = new CourtHistory(readCourt(JSON.stringify(record)))
    assert.equal(original.record.duration, 24)
    assert.equal(record.duration, 28)
    assert.equal(record.frames.length, original.frames.length)
    assert.deepEqual(training.events.map(e => [e.kind, e.id, e.to, e.known]),
      original.events.map(e => [e.kind, e.id, e.to, e.scene === 1 ? e.known : +(e.known + 4).toFixed(4)]))
    for (const [j, frame] of record.frames.entries()) {
      const source = original.record.frames[j]
      assert.deepEqual(frame, { ...source, t: source.t >= at ? (j + 80) / 20 : source.t })
    }
    for (const t of [at, at + 2, at + 3.99]) {
      const rest = courtWatch(training, t)
      assert.equal(rest.reviewBreak, 'rest/1')
      assert.equal(rest.reviewAt, at)
      assert.equal(rest.wait, '훈련 휴식')
      assert.equal(rest.board, undefined)
      assert.equal(rest.scene, courtWatch(training, at - .05).scene)
      assert.ok(!courtWatch(original, t).reviewBreak && !courtWatch(copy, t).reviewBreak)
      assert.ok(!courtWatch(training, t, null, true).reviewBreak)
    }
    for (const t of [at - .01, at + 4, next, 16.5, 23.5, 27.9]) assert.ok(!courtWatch(training, t).reviewBreak)
    assert.ok(courtWatch(training, at + 4).board)
    assert.equal(courtWatch(training, next).scene, 2)
    if (sport === 'tennis') assert.equal(training.frames.find(f => f.scene === 2 && f.serve).t, 16.75)
    const display = sport === 'tennis' ? tennisDisplay : basketballDisplay
    for (const time of sport === 'tennis' ? [12.75, 15.1, 20.2, 22.55] : [9.5, 10.8, 14, 20.6, 22.25]) {
      const before = viewAt(original, time)
      const ref = display(original, before, true, false)
      assert.ok(ref)
      for (const h of [training, copy]) {
        const after = viewAt(h, time + 4)
        const actual = display(h, after, true, false)
        assert.equal(actual.trailStart, ref.trailStart + 4)
        assert.ok(Math.abs(actual.z - ref.z) < 1e-8)
        assert.equal(actual.actor, ref.actor)
        assert.equal(actual.pose?.contact, ref.pose?.contact)
        assert.deepEqual(after.frame.players.map(p => courtPose(h, after, p, 1, false)),
          before.frame.players.map(p => courtPose(original, before, p, 1, false)))
      }
    }
    record.edits.push({ type: 'verdict', key: training.events.at(0).key, value: 'reject' })
    assert.ok(!courtWatch(new CourtHistory(record), at).reviewBreak)
  })

  test('MS-46 · ' + id + ' 홈 훈련에서 원본은 멈추고 복기만 움직인다', async t => {
    assert.equal(route.sport, sport)
    assert.ok(route.watch && route.miniGame)
    const ui = await open(t, route)
    const { $, until, reviewing, pixels, seek } = ui
    assert.equal(+$('timebar').max, 28)
    $('play').click()
    until(at - .2)
    assert.ok(!reviewing())
    until(at + .2)
    assert.ok(reviewing(), $('watchMini').textContent)
    assert.match($('watchTacticName').textContent, title)
    const first = pixels('watchScene'), main = pixels('court')
    until(at + 2)
    assert.deepEqual(main, pixels('court'))
    assert.ok(!first.equals(pixels('watchScene')))
    until(next + .2)
    assert.ok(!reviewing())
    assert.ok(!main.equals(pixels('court')))
    seek(at - 1.5)
    $('play').click()
    until(at + .2)
    assert.ok(!reviewing())
    seek(at + 1)
    assert.ok(!reviewing() && $('watchReviewManual').disabled)
    assert.match($('watchMiniWait').textContent, /훈련 휴식/)
  })
}

test('MS-46 · 단축 주소와 기록 필드로 훈련 휴식을 만들지 않는다', () => {
  for (const hash of ['#basketball/demo?training=1', '#tennis/video?training=1&watch=1',
    '#tennis/demo?match=doubles&watch=1']) assert.ok(!parseRoute(hash).miniGame)
  const fake = { reviewAt: 7.15, reviewBreak: 'rest/1', miniGame: true }
  for (const source of ['demo', 'file', 'coordinates']) {
    const record = Object.assign(courtDemo('basketball'), fake, { source })
    for (const frame of record.frames) Object.assign(frame, fake)
    record.frames[100].status = 'cut'
    const history = new CourtHistory(record)
    for (const f of history.frames) assert.ok(!courtWatch(history, f.t).reviewBreak)
  }
})

function checkRest($, title) {
  assert.ok(!$('watchMiniWait').hidden && !$('watchReviewManual').disabled)
  const state = $('watchMiniState').textContent
  assert.match(state, /^훈련 휴식 · 앞선 작전 · 00:(04\.9|10\.3) · /)
  assert.match(state, title)
}

test('MS-46 · 감속·수동 복기·중단·동작 최소화에서도 자동 복기 조건을 지킨다', async t => {
  for (const reduced of [false, true]) {
    const { $, until, reviewing, seek, pixels } = await open(t, parseRoute(links[0].hash), reduced)
    seek(5.5)
    $('rate').value = '.5'
    if (!reduced) {
      $('watchReviewAuto').click()
      $('watchReviewManual').click()
      assert.ok(reviewing())
      seek(5.6)
      assert.ok(!reviewing())
    }
    $('play').click()
    until(7.5)
    assert.ok(!reviewing())
    checkRest($, /킥아웃/)
    if (reduced) {
      $('watchReviewManual').click()
      assert.ok(reviewing())
    }
    if (!reduced) {
      $('watchReviewAuto').click()
      until(7.7)
      assert.ok(!reviewing())
      $('watchReviewManual').click()
      assert.ok(reviewing())
      until(7.85)
      const frame = pixels('watchScene')
      $('play').click()
      assert.ok(reviewing())
      assert.deepEqual(pixels('watchScene'), frame)
      $('play').click()
      until(8.4)
      assert.ok(reviewing())
      assert.ok(!pixels('watchScene').equals(frame))
      $('watchReviewManual').click()
      assert.ok(!reviewing())
    }
  }
})

test('MS-46 · 체험판의 세 훈련은 첫 장면부터 다시 열면 새로 복기한다', async t => {
  const { w, get } = view(t, await watchTour())
  const { $, until, reviewing, seek, pixels } = player(w)
  const ids = drills.map(([id]) => id)
  assert.deepEqual([...w.document.querySelectorAll('[data-tour]')].map(el => el.dataset.tour).filter(id => ids.includes(id)), ids)
  for (const [id, , , at, , title] of drills) {
    get('[data-tour="' + id + '"]').click()
    await new Promise(resolve => w.setTimeout(resolve, 0))
    assert.equal($('tourNotice').textContent, '')
    $('tourWatch').click()
    assert.equal(+$('timebar').max, 28)
    $('watchReviewAuto').click()
    $('play').click()
    until(at + .2)
    assert.ok(!reviewing())
    checkRest($, title)
    seek(at + 1)
    assert.ok(!reviewing() && $('watchReviewManual').disabled)
    $('tourAgain').click()
    await new Promise(resolve => w.setTimeout(resolve, 0))
    $('tourWatch').click()
    $('play').click()
    until(at + .2)
    assert.ok(reviewing())
    assert.match($('watchTacticName').textContent, title)
    const frame = pixels('watchScene')
    $('play').click()
    assert.ok(reviewing())
    assert.deepEqual(pixels('watchScene'), frame)
    seek(at + .25)
    assert.ok(!reviewing())
  }
})

for (const [i, [id, , , rest]] of drills.entries()) {
  test('MS-109 · ' + id + ' 휴식 중 근접으로 바꿔도 0.5배속에서만 적용된다', async t => {
    const { $, at, until, pixels, reviewing } = await open(t, parseRoute(links[i].hash))
    const camera = mode => $('watchViews').querySelector('[data-watch-view=' + mode + ']').click()
    camera('real')
    $('play').click()
    until(rest + 0.2)
    const main = pixels('court')
    assert.ok(reviewing() && !$('watchReviewSlow').hidden)
    const start = at()
    $('watchReviewSlow').click()
    assert.equal($('watchMini').dataset.rendering, 'real')
    const real = pixels('watchScene')
    camera('follow')
    assert.equal(at(), start)
    assert.equal($('watchMini').dataset.rendering, 'follow')
    const close = pixels('watchScene')
    assert.ok(!close.equals(real))
    until(start + 0.4)
    assert.ok(!close.equals(pixels('watchScene')))
    camera('tilt')
    assert.equal($('watchMini').dataset.rendering, 'tilt')
    assert.deepEqual(main, pixels('court'))
    until(rest + 4.2)
    assert.ok(!reviewing())
    assert.equal($('watchMini').dataset.camera, 'real')
    assert.equal($('watchMini').dataset.rendering, 'real')
  })
}
