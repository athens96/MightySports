import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { mountCourt } from '../web/court-app.mjs'
import { parseRoute } from '../web/desks.mjs'

const file = (name) => readFileSync(new URL('../web/' + name, import.meta.url))
const images = { basketball: 'teamtrack', tennis: 'davis' }

async function launch(t, sport) {
  const { window: w } = new JSDOM(file('court.html'), {
    url: 'http://127.0.0.1:8790/studio/court.html?sport=' + sport,
    pretendToBeVisual: true
  })
  t.after(() => w.close())
  const d = w.document,
    $ = (id) => d.getElementById(id)
  const video = $('video'),
    original = JSON.parse(file('court-' + images[sport] + '.json'))
  const loaded = []
  let now = 0,
    paused = true,
    ready = 3
  w.fetch = async (path) => {
    loaded.push(path)
    assert.equal(path, './court-' + images[sport] + '.json')
    return Response.json(original)
  }
  w.HTMLCanvasElement.prototype.getContext = () => null
  Object.defineProperties(video, {
    currentTime: {
      get: () => now,
      set: (n) => {
        now = n
        queueMicrotask(() => video.dispatchEvent(new w.Event('seeked')))
      }
    },
    duration: { get: () => original.duration, configurable: true },
    readyState: { get: () => ready },
    paused: { get: () => paused },
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 }
  })
  video.load = () => {
    if (video.getAttribute('src')) queueMicrotask(() => video.dispatchEvent(new w.Event('loadeddata')))
  }
  video.pause = () => {
    paused = true
  }
  video.play = async () => {
    paused = false
  }
  const app = mountCourt(d, { sport })
  await app.ready
  return {
    w,
    app,
    $,
    video,
    loaded,
    original,
    setReady: (n) => {
      ready = n
    }
  }
}

for (const [sport, slug] of Object.entries(images)) {
  test(sport + ' 실경기 링크가 영상과 지정한 시점의 검출 기록을 함께 연다', async (t) => {
    const route = parseRoute('#' + sport + '/video?t=1.7&watch=1')
    assert.deepEqual(route, { sport, view: 'video', watch: true, t: 1.7 })
    const { app, $, video, loaded } = await launch(t, sport)
    await app.open(route)
    assert.equal(loaded.length, 1)
    assert.equal(video.getAttribute('src'), './court-' + slug + '.mp4')
    assert.equal(video.currentTime, 1.7)
    assert.equal($('timebar').valueAsNumber, 1.7)
    assert.equal($('videoHome').hidden, false)
    assert.equal($('theatre').classList.contains('split'), true)
    assert.match($('sourceTag').textContent, /실경기 영상/)
    assert.ok($('sceneOrigin').textContent.includes('CC BY'))
    assert.equal($('recheckVideo').hidden, false)
    await app.watch(true)
    assert.equal($('watchBallToggle').hidden, false)
    await app.watch(false)
    await app.open({ view: 'demo' })
    await app.watch(true)
    assert.equal($('watchBallToggle').hidden, true)
    await app.watch(false)
    assert.equal(video.getAttribute('src'), null)
    assert.equal($('videoHome').hidden, true)
    assert.equal($('recheckVideo').hidden, true)
  })
  test(sport + ' 영상 예시를 다시 분석할 때 코트 구성과 재생 범위를 불러온다', async (t) => {
    const { app, $, original } = await launch(t, sport)
    await app.open({ view: 'video' })
    await $('recheckVideo').onclick()
    assert.equal($('configure').hidden, false)
    assert.equal($('begin').disabled, false)
    assert.equal($('startAt').valueAsNumber, 0)
    assert.equal($('stopAt').valueAsNumber, original.duration)
    assert.equal($('mode').value, original.config.mode)
    assert.equal($('region').value, original.config.view)
    assert.equal($('fps').valueAsNumber, original.config.fps)
    assert.equal($('nameA').value, original.teams[0])
    await $('cancelSetup').onclick()
    assert.equal($('videoHome').hidden, false)
    assert.equal($('review').hidden, false)
  })
}

test('원본이 버퍼링 중이면 전술판 시계와 해설도 기다리고 재생되면 다시 동기화한다', async (t) => {
  const { w, app, $, video, setReady } = await launch(t, 'basketball')
  await app.open({ view: 'video', t: 2 })
  let tick
  w.requestAnimationFrame = (cb) => {
    tick = cb
    return 84
  }
  w.cancelAnimationFrame = () => {
    tick = null
  }
  $('play').click()
  assert.equal(video.paused, false)
  const start = w.performance.now()
  setReady(1)
  tick(start + 671)
  assert.equal(+$('timebar').value, 2)
  assert.equal(video.currentTime, 2)
  video.currentTime = 2.23
  setReady(3)
  tick(start + 768)
  assert.equal(+$('timebar').value, 2.23)
  $('play').click()
  assert.equal(video.paused, true)
})

test('재생을 거절한 영상 위로 표시만 앞서 나가지 않는다', async (t) => {
  const { app, $, video } = await launch(t, 'tennis')
  await app.open({ view: 'video', t: 1 })
  video.play = async () => {
    throw Error('play rejected')
  }
  $('play').click()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal($('play').getAttribute('aria-label'), '재생')
  assert.equal(+$('timebar').value, 1)
  assert.match($('tip').textContent, /원본/)
})

test('위에서 본 실경기 경로는 농구 영상에서만 허용한다', () => {
  assert.deepEqual(parseRoute('#basketball/video?angle=top&t=8.5&watch=1'), {
    sport: 'basketball',
    view: 'video',
    angle: 'top',
    t: 8.5,
    watch: true
  })
  for (const hash of [
    '#basketball/video?angle=../test',
    '#tennis/video?angle=top',
    '#basketball/demo?angle=top'
  ]) {
    assert.ok(!Object.hasOwn(parseRoute(hash), 'angle'))
  }
})

test('카메라 전환은 팀과 영상 시각과 재생 상태를 유지하며 메모와 다시 분석 설정은 각 카메라에만 남는다', async (t) => {
  const { w, app, $, video } = await launch(t, 'basketball')
  const alternate = JSON.parse(file('court-overview.json'))
  const notes = async () => {
    const reader = new w.FileReader()
    const ready = new Promise((resolve) => {
      reader.onload = () => resolve(JSON.parse(reader.result))
    })
    reader.readAsText(app.snapshot())
    return (await ready).notes.map((n) => n.text)
  }
  w.fetch = async (p) => {
    assert.equal(p, './court-overview.json')
    return Response.json(alternate)
  }
  await app.open({ view: 'video', angle: 'top', team: 'B', t: 11.335 })
  assert.equal(video.getAttribute('src'), './court-overview.mp4')
  assert.equal($('angles').hidden, false)
  assert.equal($('angleTop').getAttribute('aria-pressed'), 'true')
  assert.equal($('angleSide').getAttribute('aria-pressed'), 'false')
  assert.ok($('sceneOrigin').textContent.includes('Q4_top'))
  await $('recheckVideo').onclick()
  assert.equal($('stopAt').valueAsNumber, alternate.duration)
  await $('cancelSetup').onclick()
  w.document.querySelector('[data-panel="review"]').click()
  $('note').value = '윗면의 빈 공간'
  $('addNote').click()
  assert.deepEqual(await notes(), ['윗면의 빈 공간'])
  w.fetch = async (p) => {
    assert.equal(p, './court-teamtrack.json')
    return Response.json(JSON.parse(file('court-teamtrack.json')))
  }
  $('play').click()
  await $('angleSide').onclick()
  assert.equal(video.getAttribute('src'), './court-teamtrack.mp4')
  assert.ok(!video.paused)
  assert.equal($('teamB').getAttribute('aria-pressed'), 'true')
  assert.equal(video.currentTime, 11.335)
  app.pause()
  assert.deepEqual(await notes(), [])
  w.fetch = async () => assert.fail('이미 읽은 카메라를 다시 요청하면 메모가 사라질 수 있다')
  await $('angleTop').onclick()
  assert.equal(video.getAttribute('src'), './court-overview.mp4')
  assert.deepEqual(await notes(), ['윗면의 빈 공간'])
  assert.equal(video.currentTime, 11.335)
  await app.open({ view: 'demo' })
  assert.ok($('angles').hidden)
})

test('측면 전술판만 공 높이 추정을 알리고 정지 시 관측치로 돌아간다', async (t) => {
  const { w, app, $, video } = await launch(t, 'basketball')
  await app.open({ view: 'video', t: 10.2 })
  let tick
  w.requestAnimationFrame = (cb) => {
    tick = cb
    return 32
  }
  w.cancelAnimationFrame = () => {
    tick = null
  }
  assert.match($('ballLegend').textContent, /바닥/)
  $('play').click()
  video.currentTime = 10.24
  tick(w.performance.now() + 40)
  assert.match($('ballLegend').textContent, /점선.*높이 추정/)
  $('play').click()
  assert.match($('ballLegend').textContent, /바닥/)
})

for (const sport of ['tennis', 'basketball'])
  test(sport + ' 영상에 맞춘 표시는 디코더가 준 시각을 쓰고 장면을 찾는 중에는 비운다', async (t) => {
    const { w, app, $, video } = await launch(t, sport)
    const surface = $('overlay')
    let seeking = false,
      videoFrame,
      tick,
      boxes = []
    const ctx = new Proxy(
      {
        measureText: () => ({ width: 13 }),
        clearRect: () => {
          boxes = []
        },
        strokeRect: (x, y, width, height) => boxes.push([x, y, width, height])
      },
      { get: (a, p) => a[p] ?? (() => {}) }
    )
    surface.getContext = () => ctx
    video.requestVideoFrameCallback = (fn) => (videoFrame = fn)
    video.cancelVideoFrameCallback = (fn) => {
      if (videoFrame === fn) videoFrame = null
    }
    Object.defineProperty(video, 'seeking', { get: () => seeking })
    w.requestAnimationFrame = (fn) => {
      tick = fn
      return 87
    }
    w.cancelAnimationFrame = () => {
      tick = null
    }
    await app.open({ view: 'video', t: 5 })
    $('play').click()
    videoFrame(1, { mediaTime: 5.0333 })
    video.currentTime = 5.038
    tick(2)
    const first = structuredClone(boxes)
    assert.ok(first.length >= 2)
    video.currentTime = 5.063
    tick(25)
    assert.equal($('timebar').valueAsNumber, 5.063)
    assert.deepEqual(boxes, first, '아직 같은 영상 프레임인데 상자만 이동')
    videoFrame(28, { mediaTime: 5.0667 })
    video.currentTime = 5.076
    tick(32)
    assert.notDeepEqual(boxes, first)
    $('play').click()
    assert.equal(videoFrame, null)
    seeking = true
    $('timebar').valueAsNumber = 6
    $('timebar').dispatchEvent(new w.Event('input'))
    video.dispatchEvent(new w.Event('seeking'))
    assert.deepEqual(boxes, [], '이동 중에 잔상')
    seeking = false
    video.dispatchEvent(new w.Event('seeked'))
    assert.ok(boxes.length >= 2)
  })

test('복식 녹화에서만 빈 원으로 화면 밖 추정을 알리고 일시 정지 시 해제한다', async (t) => {
  const { w, app, $, video } = await launch(t, 'tennis')
  await app.open({ view: 'video', t: 5 })
  let tick
  w.requestAnimationFrame = (cb) => {
    tick = cb
    return 12
  }
  w.cancelAnimationFrame = () => {
    tick = null
  }
  assert.doesNotMatch($('motionLegend').textContent, /빈 원/)
  $('play').click()
  video.currentTime = 5.37
  tick(w.performance.now() + 370)
  assert.match($('motionLegend').textContent, /빈 원.*화면 밖.*추정/)
  w.document.querySelector('[data-layer="smooth"]').click()
  assert.equal($('motionLegend').hidden, true)
  w.document.querySelector('[data-layer="smooth"]').click()
  $('play').click()
  assert.doesNotMatch($('motionLegend').textContent, /빈 원/)
})

for (const sport of Object.keys(images)) {
  test(
    sport +
      ' · same desk as soccer keeps the observation, decoder and source angle while changing the field camera',
    async (t) => {
      const { app, $, video, w, loaded } = await launch(t, sport)
      await app.open({ view: 'video', t: 5 })
      const select = (selector) => w.document.querySelector(selector)
      const chosen = (id) => assert.equal($(id).getAttribute('aria-pressed'), 'true')
      assert.equal(select('.player .caption #sourceTag'), $('sourceTag'))
      assert.equal(select('.stats .park canvas'), $('court'))
      assert.equal(select('.player video'), video)
      assert.equal(select('.results #report').textContent, '경기 리포트')
      assert.equal(select('.results button:last-child').textContent.trim(), '결과 저장')
      assert.equal($('coachLabel').textContent, '전술 계획판')
      assert.deepEqual(
        [...w.document.querySelectorAll('.parkViews button')].map((q) => q.textContent.trim()),
        ['2D', '3D', '근접', '리얼 3D']
      )
      chosen('tilt')
      const href = video.getAttribute('src')
      $('play').click()
      for (const id of ['flat', 'tilt', 'real', 'follow']) {
        $(id).click()
        chosen(id)
        assert.equal(video.paused, false)
        assert.equal(video.currentTime, 5)
        assert.equal(loaded.length, 1)
        assert.equal(video.getAttribute('src'), href)
        assert.equal(w.document.querySelectorAll('.parkViews [aria-pressed="true"]').length, 1)
        assert.equal($('adjustView').disabled, id === 'flat')
      }
      $('play').click()
      $('adjustView').click()
      assert.equal($('viewAngles').hidden, false)
      $('bearing').value = '66'
      $('bearing').dispatchEvent(new w.Event('input'))
      $('resetAngle').click()
      assert.equal($('bearing').value, '0')
      $('wide').click()
      assert.ok($('reviewColumns').classList.contains('fieldLarge'))
      $('toggleVideo').click()
      assert.equal(select('#theatre .park canvas'), $('court'))
      await app.watch(true)
      assert.ok($('court').closest('.sv-watching'))
      await app.watch(false)
      $('toggleVideo').click()
      assert.equal(select('.stats .park canvas'), $('court'))
      chosen('follow')
      assert.equal($('clock').textContent.slice(0, 5), '00:05')
    }
  )
  test(
    sport + ' · coaching changes the working panel and keeps the picked camera after returning to the broadcast',
    async (t) => {
      const { app, $, video, w } = await launch(t, sport)
      await app.open({ view: 'video', t: 5, camera: 'follow' })
      const pressed = (id) => $(id).getAttribute('aria-pressed') === 'true'
      assert.ok(pressed('follow'))
      $('coachToggle').click()
      assert.equal($('coachBar').hidden, false)
      assert.equal($('coachLabel').textContent, '분석 화면')
      assert.ok(pressed('flat'))
      assert.equal($('court').closest('.park').parentElement, $('theatre'))
      for (const [mode, panel] of [
        ['edit', 'plan'],
        ['players', 'players'],
        ['review', 'review'],
        ['now', 'tactics']
      ]) {
        w.document.querySelector('[data-coach="' + mode + '"]').click()
        assert.ok(w.document.querySelector('[data-panel="' + panel + '"][aria-pressed="true"]'))
      }
      $('teamB').click()
      $('coach3dMode').click()
      assert.ok(pressed('tilt'))
      $('coachToggle').click()
      assert.ok(pressed('follow'))
      assert.ok(pressed('teamB'))
      assert.equal(video.currentTime, 5)
      assert.equal($('videoHome').hidden, false)
      assert.equal($('coachBar').hidden, true)
    }
  )
}
