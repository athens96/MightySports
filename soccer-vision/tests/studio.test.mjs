import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { build } from 'esbuild'
import { guide, points } from '../web/landmarks.mjs'

const web = new URL('../web/', import.meta.url)
const read = (f) => readFileSync(new URL(f, web), 'utf8')
const js = await build({
  entryPoints: [new URL('app.mjs', web).pathname],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser'
})
const source = js.outputFiles[0].text
const render = async (custom = null, api = null, hash = '', setup = null) => {
  const dom = new JSDOM(read('index.html'), {
    url: (api ? 'https://pitchlog.test/' : 'file:///MightySports-Soccer.html') + hash,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  })
  const win = dom.window
  const errors = []
  win.addEventListener('error', (e) => errors.push(e.message))
  Object.defineProperty(win, 'localStorage', { value: new Map() })
  win.localStorage.setItem = win.localStorage.set
  win.localStorage.getItem = win.localStorage.get
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.HTMLMediaElement.prototype.load = win.HTMLMediaElement.prototype.pause = () => {}
  const draws = []
  const fake = new Proxy(
    {},
    {
      get(obj, key) {
        return (
          obj[key] ??
          ((...args) => {
            assert.ok(!args.some((a) => typeof a === 'number' && !Number.isFinite(a)), String(key))
            if (key === 'createLinearGradient' || key === 'createRadialGradient') {
              draws.push([key, ...args])
              return { addColorStop() {} }
            }
            if (key === 'measureText') return { width: 20 }
            draws.push([key, ...args])
          })
        )
      }
    }
  )
  win.HTMLCanvasElement.prototype.getContext = () => fake
  Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', {
    get() {
      return this.id === 'pitch' ? 420 : 800
    }
  })
  Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', {
    get() {
      return this.id === 'pitch' ? 240 : 450
    }
  })
  win.recordSample = custom ?? JSON.parse(read('demo.json'))
  win.referenceSample = JSON.parse(
    readFileSync(new URL('../examples/everton-reference.json', import.meta.url), 'utf8')
  )
  win.reviewId = custom ? 'offline-test' : ''
  win.matchVideo = custom ? '' : 'data:video/mp4;base64,AA'
  if (api) {
    win.fetch = async (path, opts) => {
      const data = await api(path, opts)
      return { ok: !data.error, json: async () => data }
    }
    win.URL.createObjectURL = () => 'blob:https://pitchlog.test/video'
    win.URL.revokeObjectURL = () => {}
  }
  if (win.location.search === '?studio=1') Object.defineProperty(win, 'parent', { value: {} })
  setup?.(win)
  win.eval(source)
  await new Promise((resolve) => setTimeout(resolve, 0))
  const $ = (id) => win.document.getElementById(id)
  const click = (id) => $(id).click()
  const event = (type) => new win.Event(type, { bubbles: true, cancelable: true })
  const submit = async () => {
    $('editor').dispatchEvent(event('submit'))
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  function done() {
    assert.deepEqual(errors, [])
    dom.window.close()
  }
  assert.ok(!$('notice').textContent, $('notice').textContent)
  return { dom, win, $, click, event, submit, done, draws }
}

test('영상 영역 변경은 다음 프레임에 한 번만 맞추고 창 변경은 즉시 반영한다', async (t) => {
  let notify
  const { win, $, event, draws, done } = await render(null, null, '#demo?t=9.16', (win) => {
    win.ResizeObserver = class {
      constructor(callback) {
        this.observe = (el) => {
          if (el.id === 'monitor') notify = () => callback([{ target: el }], this)
        }
      }
    }
  })
  t.after(done)
  const frames = new Map()
  let id = 0
  win.requestAnimationFrame = (fn) => {
    frames.set(++id, fn)
    return id
  }
  win.cancelAnimationFrame = (key) => frames.delete(key)
  const flush = () => {
    const pending = [...frames.values()]
    frames.clear()
    for (const fn of pending) fn()
  }
  const image = $('image').style
  let width = 700
  Object.defineProperty($('monitor'), 'clientWidth', { get: () => width })
  notify()
  width = 663
  notify()
  assert.equal(image.width, '800px')
  assert.equal(frames.size, 1)
  flush()
  assert.equal(image.width, '663px')
  assert.equal(Math.round(parseFloat(image.height)), 373)

  // A height notification caused by fitting the image must settle without repainting.
  const painted = draws.length
  notify()
  flush()
  assert.equal(draws.length, painted)
  assert.equal(frames.size, 0)

  width = 600
  notify()
  win.dispatchEvent(event('resize'))
  assert.equal(image.width, '600px')
  assert.equal(frames.size, 0)

  $('player').classList.add('sv-watching')
  Object.defineProperty($('monitor'), 'clientHeight', { value: 270 })
  notify()
  flush()
  assert.equal(image.width, '480px')
  assert.equal(image.height, '270px')
  notify()
  win.dispatchEvent(event('pagehide'))
  assert.equal(frames.size, 0)
})

test('offline studio paints two views, replays collection and filters the real game', async () => {
  const { $, click, event, done, draws } = await render()
  assert.match($('score').textContent, /4 : 0/)
  assert.match($('names').textContent, /CHLOE KELLY/)
  assert.ok(draws.filter((d) => d[0] === 'arc').length > 10)
  assert.match($('pCount').textContent, /명/)
  assert.match($('ballState').textContent, /위치 감지/)
  click('flat')
  assert.ok($('flat').classList.contains('sel'))
  click('showBall')
  assert.equal($('showBall').getAttribute('aria-pressed'), 'false')
  click('asOf')
  assert.equal($('logCount').textContent, '0')
  $('time').value = 45
  $('time').dispatchEvent(event('input'))
  assert.match($('score').textContent, /2 : 0/)
  $('filters').querySelector('[data-log=goal]').click()
  assert.equal($('logCount').textContent, '2')
  $('events').querySelector('.jump').click()
  assert.match($('elapsed').textContent, /00:12/)
  done()
})

test('confirm, add, suppress, restore and finalise while keeping source frames intact', async () => {
  const { $, click, done, submit, win } = await render()
  $('filters').querySelector('[data-log=goal]').click()
  $('events').querySelector('.review').click()
  assert.equal($('editor').elements.name.value, 'CHLOE KELLY')
  $('editor').elements.no.value = '9'
  await submit()
  assert.match($('names').textContent, /#9/)
  click('add')
  $('editor').elements.side.value = 'A'
  $('editor').elements.name.value = 'Test player'
  await submit()
  assert.equal($('score').textContent, '4 : 1')
  const e = [...$('events').children].find((row) => row.textContent.includes('Test player'))
  e.querySelector('.review').click()
  click('hideEvent')
  assert.equal($('score').textContent, '4 : 0')
  $('filters').querySelector('[data-log=hidden]').click()
  $('events').querySelector('.review').click()
  assert.equal($('score').textContent, '4 : 1')
  click('finalize')
  $('editor').querySelector('[type=checkbox]').checked = true
  $('editor').elements.H.value = 4
  $('editor').elements.A.value = 1
  await submit()
  click('report')
  assert.match($('content').textContent, /에버턴 승리/)
  assert.match($('content').textContent, /Test player/)
  assert.equal(win.recordSample.events.length, JSON.parse(read('demo.json')).events.length)
  done()
})

test('a direct link starts a new video locally and a review link with asof shows only collected events', async () => {
  const api = (p) => (p === '/api/catalog' ? catalog() : JSON.parse(read('demo.json')))
  const start = await render(null, api, '#new')
  assert.ok(start.$('dialog').open && start.$('videoFile'))
  start.done()
  const paths = []
  const { $, win, done, event } = await render(
    null,
    (p) => {
      paths.push(p)
      return p === '/api/catalog'
        ? catalog({ id: 'pair', home: 'H', away: 'A', video: true })
        : JSON.parse(read('demo.json'))
    },
    '#review?t=00:12.8&asof=1'
  )
  assert.ok(!paths.includes('/demo.json'))
  assert.equal($('asOf').checked, true)
  assert.equal($('score').textContent, '– : –')
  assert.ok(!$('events').textContent.includes('KELLY'))
  $('time').value = '13.2'
  $('time').dispatchEvent(event('input'))
  assert.equal($('score').textContent, '1 : 0')
  win.location.hash = '#review?t=0:12.8'
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal($('asOf').checked, false)
  assert.equal($('score').textContent, '4 : 0')
  assert.equal(paths.filter((p) => p === '/api/review/record.json').length, 1)
  done()
})

test('interval and identity controls use the data under the playhead', async () => {
  const { win, $, click, submit, draws, done, event } = await render()
  click('adjustView')
  $('bearing').value = 55
  draws.length = 0
  $('bearing').dispatchEvent(event('input'))
  const { clientWidth: w, clientHeight: h } = $('pitch')
  const target = draws.find(
    ([kind, x, y, radius]) => kind === 'arc' && radius > 3.1 && x >= 0 && x < w && y >= 0 && y < h
  )
  assert.ok(target, '회전한 경기장 안에 클릭할 선수가 있어야 합니다')
  $('pitch').dispatchEvent(new win.MouseEvent('click', { clientX: target[1], clientY: target[2] }))
  assert.match($('modalTitle').textContent, /선수 연결/)
  $('editor').elements.name.value = 'Forward'
  await submit()
  assert.match($('names').textContent, /Forward/)
  click('skip')
  $('editor').elements.from.value = '00:07'
  $('editor').elements.to.value = '00:14'
  await submit()
  assert.equal($('hud').textContent, '수동 제외')
  assert.equal($('score').textContent, '3 : 0')
  click('skip')
  $('editor').querySelector('[data-restore]').click()
  assert.equal($('score').textContent, '4 : 0')
  done()
})

test('a review clip includes play before the goal, pauses at its bound and can open the editor', async () => {
  const { $, click, win, done } = await render()
  const video = $('video')
  video.play = async () => {}
  let animation
  win.requestAnimationFrame = (fn) => {
    animation = fn
    return 1
  }
  win.cancelAnimationFrame = () => {}
  $('filters').querySelector('[data-log=goal]').click()
  $('events').querySelector('.watch').click()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal($('clip').hidden, false)
  assert.ok(video.currentTime <= 5 && video.currentTime >= 4)
  assert.equal($('toggle').getAttribute('aria-label'), '일시 정지')
  video.currentTime = 15
  animation(2500)
  assert.match($('elapsed').textContent, /00:14.5/)
  assert.equal($('toggle').getAttribute('aria-label'), '재생')
  click('again')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(video.currentTime < 5)
  click('reviewClip')
  assert.equal($('clip').hidden, true)
  assert.equal($('editor').elements.name.value, 'CHLOE KELLY')
  done()
})

test('as-of playback updates at the collection frame, links the last play and forgets it on rewind', async () => {
  const { $, win, click, event, done } = await render(null, null, '#demo?t=8.9&asof=1')
  const video = $('video')
  video.play = async () => {}
  let tick
  win.requestAnimationFrame = (fn) => {
    tick = fn
    return 1
  }
  win.cancelAnimationFrame = () => {}
  assert.ok(!$('collected').hidden && $('collected').disabled)
  click('toggle')
  await new Promise((resolve) => setTimeout(resolve, 0))
  const advance = (t) => {
    video.currentTime = t
    tick(t * 1000)
  }
  advance(9.01)
  assert.match($('collectionTime').textContent, /00:09.0.*00:08.3/)
  assert.match($('collectionEvent').textContent, /슈팅 후보/)
  advance(13.1)
  assert.doesNotMatch($('collectionEvent').textContent, /KELLY/)
  advance(13.17)
  assert.match($('collectionTime').textContent, /00:13.1.*00:12.5/)
  assert.match($('collectionEvent').textContent, /CHLOE KELLY.*골.*1–0/)
  assert.equal($('score').textContent, '1 : 0')
  click('collected')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual($('clip').hidden, false)
  assert.ok(video.currentTime <= 5)
  assert.ok($('collected').disabled)
  $('time').value = '8.3'
  $('time').dispatchEvent(event('input'))
  assert.equal($('score').textContent, '– : –')
  click('asOf')
  assert.ok($('collected').hidden)
  done()
})

test('team corrections follow the report and leave the source settings intact', async () => {
  const { win, $, click, submit, done } = await render()
  click('rename')
  assert.match($('editor').textContent, /EVERTON/)
  $('editor').elements.home.value = 'Everton'
  $('editor').elements.away.value = 'Oxford'
  await submit()
  assert.equal($('home').textContent, 'Everton')
  assert.equal(win.recordSample.settings.home, '에버턴')
  click('report')
  assert.match($('content').textContent, /Everton vs Oxford/)
  assert.match($('content').textContent, /팀을 구분하지 못한 슈팅 2건/)
  done()
})

test('sheet preview is read-only until attached, detach restores raw player labels', async () => {
  const { $, click, done, win } = await render()
  const raw = readFileSync(new URL('../examples/everton-reference.json', import.meta.url), 'utf8')
  click('reference')
  const input = $('sheetFile')
  const file = { size: raw.length, text: async () => raw }
  Object.defineProperty(input, 'files', { value: [file] })
  await input.onchange({ target: input })
  assert.match($('comparison').textContent, /점수 일치/)
  assert.ok(!$('attachSheet').hidden)
  assert.doesNotMatch($('names').textContent, /#11/)
  click('attachSheet')
  assert.match($('names').textContent, /#11 CHLOE KELLY/)
  assert.match($('scoreStatus').textContent, /잠정/)
  click('report')
  assert.match($('content').querySelector('.reference').textContent, /4\/4건/)
  click('close')
  click('reference')
  click('clearSheet')
  assert.doesNotMatch($('names').textContent, /#11/)
  assert.equal(win.recordSample.events.find((e) => e.id === 'c0').no, '')
  done()
})
test('an offline replay can load a custom record without the recording', async () => {
  const r = JSON.parse(read('demo.json'))
  const { $, click, done } = await render(r)
  assert.match($('sourceTag').textContent, /불러온 기록/)
  assert.equal($('video').hasAttribute('src'), false)
  assert.match($('elapsed').textContent, /00:05/)
  click('report')
  assert.match($('content').textContent, /CHLOE KELLY/)
  done()
})

test('goal collection playback separates shot and score evidence from the times they are logged', async () => {
  const { $, click, done } = await render()
  for (const [i, expected] of [
    [0, '– : –'],
    [1, '– : –'],
    [2, '– : –'],
    [3, '1 : 0']
  ]) {
    click('trace')
    assert.equal($('content').querySelectorAll('.traceCard').length, 4)
    $('content').querySelector('.traceCard').querySelectorAll('[data-seek]')[i].click()
    assert.equal($('asOf').checked, true)
    assert.equal($('score').textContent, expected)
    if (i === 0) assert.doesNotMatch($('collectionEvent').textContent, /슈팅 후보/)
    if (i === 1) assert.match($('collectionEvent').textContent, /슈팅 후보/)
  }
  done()
})

test('skipping a measured break is optional and leaves manual seeking available', async () => {
  const r = JSON.parse(read('demo.json'))
  for (const f of r.frames)
    if (f.t >= 5 && f.t < 8)
      Object.assign(f, {
        state: 'black',
        owner: null,
        p: [],
        b: [],
        map: false,
        pose: null,
        joints: null,
        contact: null
      })
  const { $, win, click, event, done } = await render(r)
  assert.equal($('breakOption').hidden, false)
  assert.equal($('skipPlayback').checked, false)
  let update
  win.requestAnimationFrame = (fn) => {
    update = fn
    return 1
  }
  win.cancelAnimationFrame = () => {}
  click('skipPlayback')
  click('toggle')
  update(100)
  assert.equal($('elapsed').textContent, '00:08.0')
  click('toggle')
  $('time').value = 6
  $('time').dispatchEvent(event('input'))
  assert.equal($('hud').textContent, '검은 화면')
  done()
})

test('embedded reference confirms the final only by explicit choice, releasing it restores provisional status', async () => {
  const { $, click, done } = await render()
  click('reference')
  click('previewDemo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal($('confirmOption').hidden, false)
  assert.equal($('confirmSheet').checked, false)
  click('confirmSheet')
  click('attachSheet')
  assert.match($('scoreStatus').textContent, /경기표로 종료 확인/)
  assert.match($('names').textContent, /#9 CLAUDIA WALKER/)
  click('reference')
  click('clearSheet')
  assert.match($('scoreStatus').textContent, /잠정/)
  assert.doesNotMatch($('names').textContent, /#9/)
  done()
})

function catalog(review = null) {
  return { models: ['field', 'football', 'players', 'ball11'], review, matches: [], active: null }
}
test('입력 막대에서 예시와 연결 경기를 전환하며 불러오는 중에는 다른 입력을 막는다', async () => {
  const review = { id: 'b'.repeat(20), home: '전체 경기 홈', away: '전체 경기 원정', video: true }
  const current = catalog(review)
  const { $, click, done } = await render(null, (path) => {
    if (path === '/api/catalog') return current
    if (path === '/api/review/record.json') {
      const r = JSON.parse(read('demo.json'))
      r.settings.home = review.home
      return r
    }
    return JSON.parse(read(path.slice(1)))
  })
  const idle = () => new Promise((res) => setTimeout(res, 0))
  assert.equal($('demoSource').getAttribute('aria-pressed'), 'true')
  assert.equal($('reviewMatch').hidden, false)
  click('kickSource')
  assert.equal($('sources').getAttribute('aria-busy'), 'true')
  assert.ok([...$('sources').querySelectorAll('button')].every((b) => b.disabled))
  click('demoSource')
  await idle()
  assert.equal($('kickSource').getAttribute('aria-pressed'), 'true')
  assert.equal($('demoSource').getAttribute('aria-pressed'), 'false')
  assert.equal(+$('time').value, 2.9)
  assert.equal($('asOf').checked, true)
  assert.match($('poseNow').textContent, /오른발 접촉 후보/)
  assert.ok(!$('sources').hasAttribute('aria-busy'))
  assert.ok($('sourceStatus').hidden)
  click('reviewMatch')
  await idle()
  assert.equal($('home').textContent, review.home)
  assert.equal($('reviewMatch').getAttribute('aria-pressed'), 'true')
  click('demoSource')
  await idle()
  assert.equal($('home').textContent, '에버턴')
  assert.equal($('asOf').checked, false)
  current.review = null
  click('reviewMatch')
  await idle()
  assert.match($('notice').textContent, /연결된 전체 경기/)
  assert.equal($('reviewMatch').hidden, true)
  assert.equal($('home').textContent, '에버턴')
  assert.ok([...$('sources').querySelectorAll('button')].every((b) => !b.disabled))
  done()
})

test('영상 위 인식을 꺼도 경기장, 검색, 수집 시점별 점수와 개별 표시 설정은 유지한다', async () => {
  const { $, click, event, draws, done } = await render()
  click('showBall')
  click('overlayOn')
  assert.ok($('overlay').hidden && $('hud').hidden)
  assert.equal($('pitch').hidden, false)
  click('flat')
  assert.equal($('fieldTitle').textContent, '2D 축구장')
  click('asOf')
  const before = draws.length
  $('time').value = 45
  $('time').dispatchEvent(event('input'))
  assert.equal($('score').textContent, '2 : 0')
  assert.ok(draws.slice(before).some(([name]) => name === 'clearRect'))
  $('filters').querySelector('[data-log=goal]').click()
  assert.equal($('logCount').textContent, '2')
  click('overlayOn')
  assert.equal($('overlay').hidden, false)
  assert.equal($('showBall').getAttribute('aria-pressed'), 'false')
  assert.equal($('showPlayers').getAttribute('aria-pressed'), 'true')
  click('follow')
  assert.equal($('fieldTitle').textContent, '3D 축구장')
  assert.equal($('followHint').hidden, false)
  done()
})

test('좌표만 담긴 오프라인 검토본에는 사용 가능한 입력만 보인다', async () => {
  const { $, done } = await render(JSON.parse(read('demo.json')))
  assert.equal($('demoSource').textContent, '내장 기록')
  assert.equal($('demoSource').getAttribute('aria-pressed'), 'true')
  for (const id of ['kickSource', 'shareScreen', 'reviewMatch']) assert.equal($(id).hidden, true)
  assert.equal($('overlayOn').closest('label').hidden, true)
  assert.equal($('overlay').hidden, false)
  assert.equal($('missing').hidden, false)
  done()
})

test('new file sends a local binary upload, loads incremental pages, and unlocks on completion', async () => {
  const r = JSON.parse(read('demo.json'))
  const calls = []
  const id = '00000000000000000000'
  const api = (path, opts) => {
    calls.push([path, opts])
    if (path === '/demo.json') return structuredClone(r)
    if (path === '/api/catalog') return catalog()
    if (path === '/api/analyze') return { id }
    const first = path.endsWith('?after=0')
    return {
      id,
      phase: first ? 'running' : 'done',
      total: r.frames.length,
      record: {
        ...r,
        frames: first ? r.frames.slice(0, 5) : r.frames.slice(5),
        complete: !first,
        events: first ? [] : r.events
      }
    }
  }
  const { $, click, done, win, event, submit } = await render(null, api)
  click('start')
  const scene = $('editor').querySelector('.sv-setup-scene')
  assert.ok(scene.contains($('crop')) && scene.contains($('editor').elements.start))
  assert.equal(scene.closest('details'), null)
  assert.ok($('matchSettings').contains($('analysisMode')))
  assert.ok($('matchSettings').contains($('commit')))
  const file = new win.File(['abc'], '해외경기.mp4', { type: 'video/mp4' })
  const input = $('videoFile')
  Object.defineProperty(input, 'files', { value: [file] })
  input.dispatchEvent(event('change'))
  const form = $('editor').elements
  form.home.value = '에버턴'
  form.away.value = '옥스퍼드'
  form.skipRanges.value = '00:17-00:20'
  form.shirts.checked = true
  click('useKits')
  win.localStorage.setItem(
    'pitchlog.1.' + id,
    JSON.stringify({ players: {}, patches: [], hidden: [], skip: [], balls: { 8: [620, 310] } })
  )
  await submit()
  assert.equal($('start').disabled, true)
  assert.ok([...$('sources').querySelectorAll('button')].every((b) => b.disabled))
  const opts = calls.find(([s]) => s === '/api/analyze')[1]
  assert.equal(opts.method, 'POST')
  assert.equal(opts.body, file)
  assert.equal(opts.headers['X-Extension'], '.mp4')
  assert.equal(opts.headers['X-Soccer-Local'], '1')
  const cfg = JSON.parse(decodeURIComponent(opts.headers['X-Options']))
  assert.equal(cfg.mode, 'standard')
  assert.equal(cfg.ocr, true)
  assert.equal(cfg.shirts, true)
  assert.deepEqual(cfg.skip, [[17, 20]])
  assert.equal(cfg.colors.length, 2)
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.ok(calls.some(([s]) => s === '/api/current/' + id + '?after=5'))
  assert.equal($('progress').hidden, true)
  assert.equal($('start').disabled, false)
  assert.equal($('sourceTag').textContent, '분석 완료')
  assert.equal($('score').textContent, '4 : 0')
  assert.equal($('notice').textContent, '')
  assert.equal($('video').getAttribute('src'), 'blob:https://pitchlog.test/video')
  $('time').value = '8'
  $('time').dispatchEvent(event('input'))
  assert.equal($('ballState').textContent, '직접 표시')
  done()
})
test('preview takes a home or away sample only when requested, then returns to score selection', async () => {
  const { $, click, event, win, done } = await render(null, (path) =>
    path === '/demo.json' ? JSON.parse(read('demo.json')) : catalog()
  )
  click('start')
  const video = $('preview'),
    crop = $('crop')
  Object.defineProperties(video, {
    readyState: { value: 3 },
    duration: { value: 400 },
    videoWidth: { value: 854 },
    videoHeight: { value: 480 }
  })
  video.dispatchEvent(event('loadedmetadata'))
  video.dispatchEvent(event('loadeddata'))
  const ctx = crop.getContext('2d')
  ctx.getImageData = (x, y, w, h) => ({ data: Array.from({ length: w * h }, () => [11, 113, 42, 255]).flat() })
  crop.getBoundingClientRect = () => ({ left: 10, top: 20, width: 427, height: 240 })
  click('useKits')
  click('sampleHome')
  assert.equal($('sampleHome').getAttribute('aria-pressed'), 'true')
  crop.dispatchEvent(new win.MouseEvent('pointerdown', { clientX: 200, clientY: 120 }))
  assert.equal($('editor').elements.first.value, '#0b712a')
  assert.equal($('editor').elements.second.value, '#f6e44a')
  assert.equal($('sampleHome').getAttribute('aria-pressed'), 'false')
  assert.match($('cropHelp').textContent, /점수판/)
  click('sampleAway')
  click('useKits')
  assert.equal($('sampleAway').getAttribute('aria-pressed'), 'false')
  done()
})

test('online MP4 editor previews goal cuts, handles invalid intervals, retries and downloads', async () => {
  const { $, click, win, done, submit, event } = await render(null, (path) =>
    path === '/demo.json' ? JSON.parse(read('demo.json')) : catalog()
  )
  const calls = [],
    downloads = []
  win.HTMLAnchorElement.prototype.click = function () {
    downloads.push(this.download)
  }
  win.fetch = async (path, request) => {
    calls.push({ path, request })
    if (calls.length === 1) return { ok: false, json: async () => ({ error: '영상 연결 확인' }) }
    return { ok: true, blob: async () => new win.Blob(['ftyp'], { type: 'video/mp4' }) }
  }
  click('export')
  click('reel')
  assert.match($('clipPlan').textContent, /1구간/)
  $('clipRanges').value = '-1-20'
  $('clipRanges').dispatchEvent(event('input'))
  assert.ok($('commit').disabled)
  click('onlyGoals')
  assert.match($('clipPlan').textContent, /4구간 · 40초/)
  assert.ok(!$('commit').disabled)
  await submit()
  assert.equal(calls[0].path, '/api/reel')
  assert.equal(calls[0].request.headers['X-Source'], 'demo')
  assert.equal(JSON.parse(calls[0].request.headers['X-Intervals']).length, 4)
  assert.equal($('formError').textContent, '영상 연결 확인')
  assert.ok($('dialog').open && !$('commit').disabled)
  click('nearClip')
  click('movieImage')
  $('reelBoard').value = '2'
  await submit()
  assert.equal(calls[1].request.headers['X-Source'], 'none')
  assert.equal(calls[1].request.headers['X-Flat'], '1')
  assert.equal(downloads.length, 1)
  assert.match(downloads[0], /경기장면\.mp4$/)
  assert.ok(!$('dialog').open)
  done()
})

test('selecting video with report downloads one HTML file with the recorded video', async () => {
  const { $, click, win, done, submit, event } = await render(null, (path) =>
    path === '/demo.json' ? JSON.parse(read('demo.json')) : catalog()
  )
  const downloads = []
  let blob
  win.URL.createObjectURL = (value) => {
    blob = value
    return 'blob:local'
  }
  win.HTMLAnchorElement.prototype.click = function () {
    downloads.push(this.download)
  }
  win.fetch = async () => ({ ok: true, blob: async () => new win.Blob(['abc'], { type: 'video/mp4' }) })
  click('export')
  click('reel')
  click('onlyGoals')
  $('reelFormat').value = 'html'
  $('reelFormat').dispatchEvent(event('change'))
  assert.match($('commit').textContent, /HTML/)
  await submit()
  for (let attempts = 0; attempts < 30 && !downloads.length; attempts++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  assert.match(downloads[0], /경기영상리포트\.html$/)
  assert.match(blob.type, /html/)
  const content = await new Promise((resolve) => {
    const reader = new win.FileReader()
    reader.onload = () => resolve(reader.result)
    reader.readAsText(blob)
  })
  assert.match(content, /data:video\/mp4;base64,YWJj/)
  assert.match(content, /C(HLOE KELLY|LAUDIA WALKER)/)
  done()
})

test('closing the reel editor aborts a request and cannot close the next dialog', async () => {
  const { $, click, win, done, submit } = await render(null, (path) =>
    path === '/demo.json' ? JSON.parse(read('demo.json')) : catalog()
  )
  let pending
  win.fetch = async (_, req) =>
    new Promise((_, reject) => {
      pending = req.signal
      pending.addEventListener('abort', () => reject(Error('취소')))
    })
  click('report')
  assert.ok($('dialog').classList.contains('sv-report'))
  assert.equal($('dialog').querySelectorAll('.modalBar #reportRange').length, 1)
  click('reel')
  assert.equal($('reportScope'), null)
  assert.equal($('reportRange'), null)
  assert.ok(!$('dialog').classList.contains('sv-report'))
  await submit()
  assert.equal(pending.aborted, false)
  click('close')
  click('export')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(pending.aborted && $('dialog').open)
  assert.equal($('modalTitle').textContent, '내보내기')
  done()
})

const anchors = JSON.parse(readFileSync(new URL('../examples/kick-landmarks.json', import.meta.url), 'utf8'))
test('landmark guide projects withheld corner and spot and rejects flipped or collinear clicks', () => {
  const sample = anchors[0].points
  const image = guide(sample)
  for (const [x, y, px, py] of [
    [11, 34, 607, 320],
    [0, 0, 809, 82],
    [0, 30.34, 356, 248]
  ]) {
    const [u, v] = image(x, y)
    assert.ok(Math.hypot(u * 1280 - px, v * 720 - py) < 10)
  }
  assert.equal(guide(sample.slice(0, 3)), null)
  assert.equal(guide(sample.map(([u, v, x, y]) => [1 - u, v, x, y])), null)
  assert.equal(guide(sample.map(([u, v, x, y]) => [u, 0.2, x, y])), null)
  assert.equal(guide(sample.map(([u, v, x, y]) => [u, v, x, 0])), null)
})

test('preview keeps pitch clicks separate from OCR and kits, validates, uploads and clears by file', async () => {
  const calls = []
  const { $, click, done, win, event, submit, draws } = await render(null, (path, opts) => {
    if (path === '/demo.json') return JSON.parse(read('demo.json'))
    if (path === '/api/analyze') {
      calls.push(JSON.parse(decodeURIComponent(opts.headers['X-Options'])))
      return { error: 'test' }
    }
    return catalog()
  })
  click('start')
  const file = $('videoFile'),
    preview = $('preview'),
    crop = $('crop')
  Object.defineProperties(preview, {
    readyState: { value: 3 },
    duration: { value: 7.2 },
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 }
  })
  crop.getBoundingClientRect = () => ({ left: 10, top: 20, width: 1280, height: 720 })
  function choose(name) {
    Object.defineProperty(file, 'files', {
      value: [new win.File(['abc'], name, { type: 'video/mp4' })],
      configurable: true
    })
    file.dispatchEvent(event('change'))
    assert.ok($('pitchTools').hidden)
    preview.dispatchEvent(event('loadedmetadata'))
    preview.currentTime = 2
    preview.dispatchEvent(event('loadeddata'))
    assert.equal($('pitchTools').hidden, false)
  }
  function place([u, v, x, y]) {
    const i = points.findIndex(([a, b]) => a === x && b === y)
    assert.notEqual(i, -1)
    $('markField').querySelector(`[data-point="${i}"]`).click()
    assert.match($('markHint').textContent, /영상에서/)
    const clientX = 10 + Math.round(u * 1280),
      clientY = 20 + Math.round(v * 720)
    crop.dispatchEvent(new win.MouseEvent('pointerdown', { clientX, clientY }))
    crop.dispatchEvent(new win.MouseEvent('pointerup', { clientX, clientY }))
  }
  choose('첫 장면.mp4')
  click('useKits')
  click('sampleHome')
  click('markView')
  assert.ok($('offset').disabled && $('resetRegion').disabled)
  assert.equal($('sampleHome').getAttribute('aria-pressed'), 'false')
  const data = anchors[0].points
  data.slice(0, 3).forEach(place)
  assert.ok($('acceptMarks').disabled)
  place(data[3])
  assert.equal($('acceptMarks').disabled, false)
  click('undoMark')
  assert.ok($('acceptMarks').disabled)
  data.slice(3).forEach(place)
  assert.match($('markHint').textContent, /6점/)
  assert.ok(draws.some((d) => d[0] === 'lineTo'))
  await submit()
  assert.equal(calls.length, 0)
  click('acceptMarks')
  assert.equal($('offset').disabled, false)
  assert.match($('viewList').textContent, /6점/)
  await submit()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].region, null)
  assert.equal(calls[0].views[0].t, 2)
  calls[0].views[0].points.forEach(([u, v, x, y], i) => {
    assert.ok(Math.hypot(u - data[i][0], v - data[i][1]) < 0.000002)
    assert.deepEqual([x, y], data[i].slice(2))
  })
  $('viewList').querySelector('button').click()
  assert.ok($('viewList').hidden)
  click('markView')
  data.forEach(place)
  click('acceptMarks')
  choose('다른 경기.mp4')
  assert.ok($('viewList').hidden)
  click('markView')
  place(data[0])
  click('stopMarks')
  await submit()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].views, undefined)
  done()
})

test('low resolution suggests more samples without overriding a manual preference', async () => {
  const { $, click, event, done } = await render(null, (path) =>
    path === '/demo.json' ? JSON.parse(read('demo.json')) : catalog()
  )
  click('start')
  const preview = $('preview')
  Object.defineProperty(preview, 'videoHeight', { value: 480, writable: true })
  preview.dispatchEvent(event('loadedmetadata'))
  assert.equal($('analysisMode').value, 'detail')
  assert.match($('modeHint').textContent, /해상도/)
  preview.videoHeight = 1080
  preview.dispatchEvent(event('loadedmetadata'))
  assert.equal($('analysisMode').value, 'standard')
  $('analysisMode').value = 'fast'
  $('analysisMode').dispatchEvent(event('change'))
  preview.videoHeight = 480
  preview.dispatchEvent(event('loadedmetadata'))
  assert.equal($('analysisMode').value, 'fast')
  done()
})

test('review begins before a shot when a long celebration delays the caption', async () => {
  const r = JSON.parse(read('demo.json'))
  const shot = r.events.find((e) => e.type === 'shot')
  const goal = r.events.find((e) => e.type === 'goal')
  const start = r.frames.findIndex((f) => f.t >= shot.t)
  const extra = r.frames.slice(start, start + 24).map((f, i) => ({ ...f, t: shot.t + (i + 1) / 6 }))
  r.frames.splice(start + 1, 0, ...extra)
  for (const f of r.frames.slice(start + 25)) {
    f.t += 4
    if (f.contact?.prior != null) f.contact.prior += 4
  }
  r.info.duration += 4
  r.settings.end += 4
  for (const e of r.events)
    if (e.t >= goal.t && e !== goal) {
      e.t += 4
      e.known += 4
    }
  goal.t += 4
  goal.known += 4
  const { $, done } = await render(r)
  assert.equal($('elapsed').textContent, '00:05.8')
  done()
})

test('review link pairs an explicit video with the saved log and starts before its goal', async () => {
  const r = JSON.parse(read('demo.json'))
  const api = (path) => {
    if (path === '/demo.json') return structuredClone(r)
    if (path === '/api/catalog')
      return catalog({ id: 'paired', home: 'H', away: 'A', video: true, duration: r.info.duration })
    if (path === '/api/review/record.json') return structuredClone(r)
    throw Error('unexpected mock path ' + path)
  }
  const { $, click, done } = await render(null, api, '#review')
  assert.equal($('video').getAttribute('src'), '/api/review/video')
  assert.equal($('elapsed').textContent, '00:05.5')
  assert.equal($('score').textContent, '4 : 0')
  click('library')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.match($('existing').textContent, /원본 연결됨/)
  click('demoBtn')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal($('video').getAttribute('src'), '/demo.mp4')
  done()
})

test('jump dialog supports file positions, repeated countdown readings and safe scene links', async () => {
  const r = JSON.parse(read('demo.json'))
  for (const [i, txt, period] of [
    [12, '28:12', '전반'],
    [18, '28:12', '전반'],
    [240, '28:12', '후반']
  ]) {
    const f = r.frames[i]
    Object.assign(f, { clockAt: f.t, clock: txt, period })
  }
  const api = (p) =>
    p === '/api/catalog'
      ? catalog({ id: 'linked', home: 'H', away: 'A', video: true, duration: r.info.duration })
      : structuredClone(r)
  const { $, win, event, click, submit, done } = await render(null, api, '#review?t=00:35.4')
  assert.equal($('elapsed').textContent, '00:35.4')
  assert.equal($('video').getAttribute('src'), '/api/review/video')
  click('elapsed')
  $('jumpValue').value = '2:00'
  await submit()
  assert.equal($('formError').hidden, false)
  $('jumpValue').value = '00:04.3'
  await submit()
  assert.equal($('elapsed').textContent, '00:04.3')
  const useClock = async (which, ts) => {
    $('basis').value = which
    $('basis').dispatchEvent(event('change'))
    $('jumpValue').value = ts
    await submit()
    return $('clockResults').querySelectorAll('button')
  }
  click('asOf')
  win.document.body.dispatchEvent(new win.KeyboardEvent('keydown', { code: 'KeyG', bubbles: true }))
  let hits = await useClock('clock', '28:10')
  assert.equal(hits.length, 2)
  assert.doesNotMatch($('clockResults').textContent, /후반/)
  hits[0].click()
  assert.equal($('elapsed').textContent, '00:02.0')
  click('asOf')
  click('elapsed')
  hits = await useClock('p1', '28:11')
  assert.equal(hits.length, 1)
  assert.match(hits[0].textContent, /후반 28:12/)
  assert.match(hits[0].textContent, /1초 차이/)
  hits[0].click()
  assert.equal($('elapsed').textContent, '00:40.0')
  assert.equal($('dialog').open, false)
  done()
})

test('the original image can be marked, nudged, omitted and restored without changing the score', async () => {
  const { $, win, click, done } = await render()
  Object.defineProperties($('video'), {
    readyState: { value: 3 },
    videoWidth: { value: 960 },
    videoHeight: { value: 540 }
  })
  click('ballState')
  const frame = $('ballFrame')
  assert.equal(frame.hidden, false)
  frame.getBoundingClientRect = () => ({ left: 50, top: 100, width: 640, height: 360 })
  frame.dispatchEvent(new win.MouseEvent('click', { clientX: 300, clientY: 250 }))
  frame.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  assert.match($('ballDraft').textContent, /501.*300/)
  assert.equal($('ballLoupe').hidden, false)
  click('ballNext')
  assert.match($('modalTitle').textContent, /00:08.1/)
  click('close')
  click('prev')
  assert.equal($('ballState').textContent, '직접 표시')
  assert.equal($('owner').textContent, '미확인')
  click('ballState')
  click('ballOmit')
  click('ballApply')
  assert.equal($('ballState').textContent, '직접 제외')
  click('ballState')
  click('ballReset')
  click('ballApply')
  assert.equal($('ballState').textContent, '위치 감지')
  assert.equal($('score').textContent, '4 : 0')
  done()
})

test('search filters motion, real jersey number and tags separately and finds the nearest matching row', async () => {
  const { $, click, event, done, win } = await render()
  const query = (text) => {
    $('searchEvents').value = text
    $('searchEvents').dispatchEvent(event('input'))
    return Number($('logCount').textContent)
  }
  assert.equal(query('슈팅'), 4)
  assert.equal(query('T91'), 2)
  assert.equal(query('#91'), 0)
  click('reference')
  click('previewDemo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  click('attachSheet')
  assert.equal(query('에버턴 #11 kelly'), 3)
  assert.equal(query('walker'), 1)
  assert.equal(query('골'), 4)
  $('time').value = '65'
  $('time').dispatchEvent(event('input'))
  click('nearNow')
  assert.equal(win.document.activeElement.dataset.go, '66.5')
  assert.equal(query(''), 10)
  done()
})

test('shirt filters retain the correct track and respect when an action became known', async () => {
  const api = (path) => (path === '/api/catalog' ? catalog() : JSON.parse(read('kick.json')))
  const { $, click, event, done } = await render(null, api, '#kick?t=3.6&asof=1')
  const rows = () => [...$('content').querySelectorAll('[data-shirt]:not([hidden])')]
  const filter = (id, value) => {
    $(id).value = value
    $(id).dispatchEvent(event('change'))
  }
  click('shirtList')
  assert.equal(rows().length, 2)
  assert.equal($('shirtAction').parentElement.hidden, true)
  click('close')
  $('time').value = '4'
  $('time').dispatchEvent(event('input'))
  click('shirtList')
  assert.equal($('shirtAction').parentElement.hidden, false)
  click('shirtAction')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /T2 · #9/)
  filter('shirtNumber', '77')
  assert.match($('shirtCount').textContent, /없습니다/)
  click('shirtAction')
  assert.match(rows()[0].textContent, /T1 · #77/)
  filter('shirtTeam', 'H')
  assert.equal(rows().length, 0)
  filter('shirtTeam', 'A')
  rows()[0].click()
  assert.match($('modalTitle').textContent, /T1/)
  click('holdShirt')
  // Inspecting the first observation rewinds the video before the third vote.
  assert.equal($('shirtList').hidden, true)
  $('time').value = '4'
  $('time').dispatchEvent(event('input'))
  click('shirtList')
  filter('shirtStatus', '보류')
  assert.equal(rows().length, 1)
  assert.match(rows()[0].textContent, /T1 · #77/)
  filter('shirtStatus', '검토 대기')
  rows()[0].click()
  assert.match($('modalTitle').textContent, /T2/)
  done()
})

test('the user can attach and revise a lineup before any goal without altering shirt observations', async () => {
  const api = (path) => {
    if (path === '/api/catalog') return catalog()
    if (path === '/kick.json') return JSON.parse(read('kick.json'))
    throw Error(path)
  }
  const { $, click, submit, done } = await render(null, api, '#kick')
  click('lineup')
  $('editor').elements.H.value = '9 Left'
  $('editor').elements.A.value = '9 Forward\n9 Duplicate'
  await submit()
  assert.match($('formError').textContent, /중복/)
  $('editor').elements.A.value = '9 Forward'
  await submit()
  assert.match($('lineup').textContent, /2명/)
  assert.doesNotMatch($('names').textContent, /Forward/)
  click('shirtList')
  $('content').querySelectorAll('[data-shirt]')[1].click()
  click('useShirt')
  assert.match($('squadHint').textContent, /Forward/)
  await submit()
  assert.match($('names').textContent, /Forward/)
  assert.match($('events').textContent, /입력 명단/)
  click('lineup')
  $('editor').elements.A.value = ''
  await submit()
  assert.doesNotMatch($('names').textContent, /Forward/)
  assert.match($('names').textContent, /#9/)
  assert.equal($('score').textContent, '– : –')
  done()
})
test('an optional league lineup never fills a score or links to a shirt until the user confirms the number', async () => {
  const api = (path) => (path === '/api/catalog' ? catalog() : JSON.parse(read('kick.json')))
  const { $, click, submit, event, done } = await render(null, api, '#kick')
  click('lineup')
  click('sampleLineup')
  assert.ok($('sampleLineup').disabled)
  assert.match($('editor').elements.A.value, /9 Mario Balotelli\n77 Matías Vargas/)
  await submit()
  assert.doesNotMatch($('names').textContent, /Balotelli/)
  click('shirtList')
  $('content').querySelectorAll('[data-shirt]')[1].click()
  click('useShirt')
  assert.match($('squadHint').textContent, /TFF 출전 명단.*Mario Balotelli/)
  await submit()
  assert.match($('names').textContent, /Balotelli/)
  assert.match($('events').textContent, /TFF 출전 명단 연결.*유니폼에서 확인/)
  assert.equal($('score').textContent, '– : –')
  click('report')
  assert.ok($('content').querySelector('a[href*="macId=223279"]'))
  click('close')
  click('lineup')
  $('editor').elements.A.value = '9 Someone else\n77 Matías Vargas'
  $('editor').elements.A.dispatchEvent(event('input'))
  assert.ok($('sampleLineup').disabled)
  await submit()
  assert.doesNotMatch($('events').textContent, /TFF/)
  assert.match($('events').textContent, /입력 명단/)
  done()
})

test('free kick numbers are review-only until saved, and each recorded crop seeks the original', async () => {
  const api = (path) => {
    if (path === '/api/catalog') return catalog()
    if (path === '/kick.json') return JSON.parse(read('kick.json'))
    throw Error('Unexpected mock path ' + path)
  }
  const { $, click, event, done, submit, draws } = await render(null, api, '#kick')
  const v = $('video')
  assert.equal(v.getAttribute('src'), '/kick.mp4')
  assert.match($('credit').textContent, /beIN SPORTS Türkiye/)
  assert.match($('shirtList').textContent, /대기 2건/)
  assert.doesNotMatch($('names').textContent, /#9/)
  for (const [key, value] of Object.entries({ readyState: 2, videoWidth: 1280, videoHeight: 720 }))
    Object.defineProperty(v, key, { value, configurable: true })
  click('shirtList')
  $('content').querySelectorAll('[data-shirt]')[1].click()
  assert.equal(v.currentTime, 1.3)
  assert.match($('modalTitle').textContent, /T2/)
  assert.equal($('editor').elements.no.value, '')
  const third = $('content').querySelectorAll('[data-at-shirt]')[2]
  third.click()
  assert.equal(v.currentTime, 3.5)
  v.dispatchEvent(event('seeked'))
  assert.equal($('shirtImage').hidden, false)
  assert.ok(draws.some((d) => d[0] === 'drawImage' && d[1] === v && d.at(-1) === 210))
  click('useShirt')
  assert.equal($('editor').elements.no.value, '9')
  assert.doesNotMatch($('names').textContent, /#9/)
  await submit()
  assert.match($('names').textContent, /#9/)
  assert.match($('shirtList').textContent, /대기 1건/)
  assert.equal($('score').textContent, '– : –')
  click('shirtList')
  $('content').querySelector('[data-shirt]').click()
  click('holdShirt')
  assert.match($('shirtList').textContent, /대기 0건/)
  click('shirtList')
  $('content').querySelector('[data-shirt]').click()
  click('holdShirt')
  assert.match($('shirtList').textContent, /대기 1건/)
  click('shirtList')
  $('content').querySelectorAll('[data-shirt]')[1].click()
  click('unlink')
  assert.doesNotMatch($('names').textContent, /#9/)
  assert.match($('shirtList').textContent, /대기 2건/)
  done()
})

test('관절 판독 필터, 근접 후보 이동, 확대, 다중 AI 기본 선택', async () => {
  const api = (path) =>
    path === '/api/catalog' ? { ...catalog(), poseModels: ['rtmo', 'movenet'] } : JSON.parse(read('kick.json'))
  const { $, click, event, done, win } = await render(null, api, '#kick?t=2.9&asof=1')
  assert.equal($('aiStrip').hidden, false)
  assert.match($('poseNow').textContent, /RTMO-s.*오른발 접촉 후보/)
  for (const [k, v] of Object.entries({ videoWidth: 1280, videoHeight: 720, readyState: 3, currentTime: 2.9 })) {
    Object.defineProperty($('video'), k, { value: v, configurable: true, writable: true })
  }
  $('video').dispatchEvent(event('seeked'))
  assert.equal($('footZoom').hidden, false)
  click('overlayOn')
  assert.equal($('footZoom').hidden, true)
  click('overlayOn')
  assert.equal($('footZoom').hidden, false)
  click('showZoom')
  assert.equal($('footZoom').hidden, true)
  click('overlayOn')
  click('poseLog')
  assert.match($('content').textContent, /두 모델 근접 대조 1장/)
  assert.equal($('contactCSV').disabled, false)
  $('poseFilter').value = 'touch'
  $('poseFilter').dispatchEvent(event('change'))
  const rows = win.document.querySelectorAll('[data-contact]')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].dataset.contact, '2.9')
  rows[0].click()
  assert.equal($('overlayOn').checked, true)
  assert.equal($('footZoom').hidden, false)
  assert.equal(+$('time').value, 2.9)
  click('start')
  assert.equal($('poseMode').value, 'auto')
  assert.deepEqual(
    [...$('poseMode').options].map((o) => o.value),
    ['auto', 'off', 'rtmo', 'movenet']
  )
  done()
})

test('화면 공유 대화상자는 미리보기와 기록 시작을 구분하고 닫을 때 선택 트랙을 해제한다', async () => {
  const calls = []
  const api = (path) => {
    calls.push(path)
    if (path === '/api/catalog') return { ...catalog(), poseModels: ['rtmo', 'movenet'] }
    return JSON.parse(read('demo.json'))
  }
  const { win, $, click, done } = await render(null, api)
  let choices = 0,
    stopped = 0
  const track = new win.EventTarget()
  track.stop = () => stopped++
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] }
  win.navigator.mediaDevices = {
    async getDisplayMedia() {
      choices++
      return stream
    }
  }
  win.HTMLMediaElement.prototype.play = async () => {}
  Object.defineProperty(win.HTMLVideoElement.prototype, 'videoWidth', { value: 1280 })
  Object.defineProperty(win.HTMLVideoElement.prototype, 'videoHeight', { value: 720 })
  click('shareScreen')
  assert.equal(choices, 0)
  assert.ok($('editor').querySelector('.sv-setup-scene').contains($('chooseShare')))
  assert.equal($('chooseShare').textContent, '중계 창 연결')
  assert.ok($('matchSettings').contains($('commit')))
  assert.equal($('setupMore').open, false)
  assert.equal($('commit').textContent, '관전 시작')
  assert.match($('editor').textContent, /OTT나 YouTube/)
  assert.equal($('commit').disabled, true)
  click('chooseShare')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(choices, 1)
  assert.equal($('shareCrop').hidden, false)
  assert.equal($('commit').disabled, false)
  assert.ok(!calls.includes('/api/screen'))
  click('close')
  assert.equal(stopped, 1)
  assert.ok(!calls.includes('/api/screen'))
  done()
})

test('오른쪽 전술 화면으로 원투패스 단계와 영상 시각을 오가고 구간 끝에서 멈춘다', async () => {
  const { $, click, event, done, win } = await render(JSON.parse(read('demo.json')), null, '#demo?t=19.5')
  assert.equal($('tacticName').textContent, '원투패스')
  assert.match($('tacticInsight').textContent, /1.6m.*4.1m/)
  assert.equal($('tacticSteps').children.length, 3)
  click('compareTactic')
  assert.equal($('phaseGallery').querySelectorAll('canvas').length, 3)
  $('phaseGallery').children[2].click()
  assert.equal(Number($('time').value), 19.5)
  assert.ok(!$('dialog').open)
  $('tacticSteps').children[1].click()
  assert.equal(Number($('time').value), 18.8333)
  assert.match($('tacticDetail').textContent, /T91 → T77/)
  assert.equal($('tacticSteps').children[1].getAttribute('aria-current'), 'step')
  click('enlargeField')
  assert.ok($('reviewColumns').classList.contains('fieldLarge'))
  click('tacticLines')
  assert.equal($('fieldGuide').hidden, true)
  click('adjustView')
  assert.equal($('viewAngles').hidden, false)
  $('bearing').value = 50
  $('bearing').dispatchEvent(event('input'))
  $('fieldScale').value = 135
  $('fieldScale').dispatchEvent(event('input'))
  assert.equal($('fieldScale').getAttribute('aria-valuetext'), '135%')
  click('resetAngle')
  assert.equal($('bearing').value, '0')
  assert.equal($('fieldScale').value, '100')
  click('flat')
  assert.ok($('adjustView').disabled && $('viewAngles').hidden)
  click('tilt')
  click('tacticNext')
  assert.notEqual($('tacticSelect').value, 'v1')
  click('tacticPrev')
  assert.equal($('tacticSelect').value, 'v1')
  assert.equal(Number($('time').value), 17.5)
  let callback
  win.requestAnimationFrame = (cb) => {
    callback = cb
    return 10
  }
  win.cancelAnimationFrame = () => {
    callback = null
  }
  click('playTactic')
  assert.equal($('reviewClip').hidden, true)
  assert.equal($('playTactic').textContent, '일시 정지')
  assert.equal(Number($('time').value), 17.5)
  let time = 200
  while (callback && time < 6500) {
    callback(time)
    time += 100
  }
  assert.equal(callback, null)
  assert.ok(Math.abs(Number($('time').value) - 20.2167) < 0.001)
  assert.equal($('playTactic').textContent, '전개 재생')
  assert.equal($('toggle').getAttribute('aria-label'), '재생')
  click('endClip')
  assert.equal($('reviewClip').hidden, false)
  click('export')
  assert.ok($('tacticNotes'))
  done()
})

test('현재 시각까지 설정은 전술 목록과 이동 단계를 모두 제한한다', async () => {
  const { $, click, event, done } = await render(JSON.parse(read('demo.json')), null, '#demo?t=19.5&asof=1')
  assert.ok($('asOf').checked)
  assert.equal($('tacticScope').getAttribute('aria-pressed'), 'true')
  assert.doesNotMatch($('tacticSelect').textContent, /원투패스/)
  assert.equal($('tacticName').textContent, '패스 연결')
  $('time').value = 19.7
  $('time').dispatchEvent(event('input'))
  assert.equal($('tacticName').textContent, '원투패스')
  $('time').value = 17.5
  $('time').dispatchEvent(event('input'))
  assert.equal($('tacticSteps').children.length, 0)
  click('tacticScope')
  assert.ok(!$('asOf').checked)
  assert.equal($('tacticName').textContent, '원투패스')
  assert.equal($('tacticSteps').children.length, 3)
  $('tacticSelect').value = 'v1'
  $('tacticSelect').dispatchEvent(event('change'))
  assert.equal(Number($('time').value), 17.5)
  done()
})

test('현재까지 판독한 수비벽을 재생하며 준비 구간에서도 잠시 멈추고 다시 시작할 수 있다', async () => {
  const { $, click, done, win } = await render(JSON.parse(read('kick.json')), null, '#demo?t=2.9&asof=1')
  assert.match($('tacticName').textContent, /수비벽/)
  let callback
  win.requestAnimationFrame = (cb) => {
    callback = cb
    return 10
  }
  win.cancelAnimationFrame = () => {
    callback = null
  }
  click('playTactic')
  assert.equal(Number($('time').value), 2.1)
  assert.equal($('tacticControls').hidden, false)
  assert.equal($('playTactic').textContent, '일시 정지')
  assert.doesNotMatch($('tacticWhy').textContent, /슈팅/)
  callback(10)
  callback(130)
  click('playTactic')
  assert.equal(callback, null)
  const t = Number($('time').value)
  assert.equal($('playTactic').textContent, '계속')
  click('playTactic')
  assert.ok(callback)
  assert.equal(t, Number($('time').value))
  for (let i = 0; i < 14; i++) callback(210 + 120 * i)
  assert.match($('tacticSteps').textContent, /슈팅 판독/)
  click('playTactic')
  assert.equal(callback, null)
  done()
})

test('팀별 전개에서 팀을 바꾸고 원투패스로 돌아와 같은 시각을 연다', async () => {
  const { $, click, done } = await render(JSON.parse(read('demo.json')), null, '#demo?t=19.5')
  click('tacticPatterns')
  assert.equal($('modalTitle').textContent, '팀별 전개')
  assert.match($('patternRange').textContent, /5개 장면/)
  assert.match($('patternTeams').querySelector('[aria-pressed=true]').textContent, /옥스퍼드/)
  const team = (name) => Array.from($('patternTeams').children).find((b) => b.textContent.includes(name))
  team('에버턴').click()
  assert.equal($('patternRows').childElementCount, 2)
  $('patternRows').lastElementChild.click()
  assert.equal($('patternRows').lastElementChild.getAttribute('aria-pressed'), 'true')
  team('옥스퍼드').click()
  $('patternKinds').children[1].click()
  assert.equal($('patternKinds').children[1].textContent, '같은 측면 1')
  assert.match($('patternDescription').textContent, /T91 → T77 → T91/)
  click('patternJump')
  assert.ok(!$('dialog').open)
  assert.equal(Number($('time').value), 17.5)
  click('tacticScope')
  click('tacticPatterns')
  assert.match($('patternRange').textContent, /17\.5까지/)
  assert.ok(!team('옥스퍼드'))
  done()
})

test('경기 시간표의 기존 행을 유지하며 새 판독을 추가하고 되감으면 뒤쪽만 감춘다', async () => {
  const { $, click, event, done } = await render(JSON.parse(read('demo.json')), null, '#demo?t=18.9')
  click('tacticScope')
  const first = $('events').firstElementChild
  const button = first.querySelector('.jump')
  const marker = $('markers').querySelector('.shot')
  const seek = (value) => {
    $('time').value = String(value)
    $('time').dispatchEvent(event('input'))
  }
  assert.ok(button && marker)
  button.focus()
  const count = () => $('events').querySelectorAll('.event').length
  assert.equal(count(), 2)
  seek(19.7)
  assert.equal(count(), 4)
  assert.equal($('events').firstElementChild, first)
  assert.equal(button.ownerDocument.activeElement, button)
  assert.equal($('markers').querySelector('.shot'), marker)
  seek(18.9)
  assert.equal(count(), 2)
  assert.equal($('events').firstElementChild, first)
  seek(0)
  assert.equal(count(), 0)
  assert.ok(!button.isConnected)
  done()
})

test('0.25배속에서도 화면을 갱신하고 원위치로 전환할 때 시각을 유지한다', async () => {
  const { $, click, win, event, done, draws } = await render(JSON.parse(read('demo.json')), null, '#demo?t=19.5')
  assert.equal($('smoothMotion').getAttribute('aria-pressed'), 'true')
  click('smoothMotion')
  assert.equal($('smoothMotion').getAttribute('aria-pressed'), 'false')
  assert.equal(+$('time').value, 19.5)
  click('smoothMotion')
  let next
  win.requestAnimationFrame = (fn) => {
    next = fn
    return 10
  }
  win.cancelAnimationFrame = () => {
    next = null
  }
  $('speed').value = '.25'
  $('speed').dispatchEvent(event('change'))
  click('playTactic')
  next(1000)
  const start = +$('time').value
  let renders = 0
  for (let i = 1; i <= 36; i++) {
    draws.length = 0
    next(1000 + i * (1000 / 60))
    if (draws.some((d) => d[0] === 'clearRect')) renders++
  }
  assert.ok(Math.abs(+$('time').value - start - 0.15) < 0.01)
  assert.equal(renders, 36)
  click('playTactic')
  assert.equal(next, null)
  done()
})

const strategyDemo = '#demo?t=19.8&coach=1&team=A'
function coachingUI({ $, win, event }) {
  const tab = (name) => win.document.querySelector('[data-coach="' + name + '"]').click()
  const fill = (id, value, type = 'change') => {
    $(id).value = value
    $(id).dispatchEvent(event(type))
  }
  const seek = (t) => fill('time', t, 'input')
  const view = (key = 'demo') => JSON.parse(win.localStorage.getItem('pitchlog.1.' + key))
  return { tab, fill, seek, view }
}

test('전술 계획판에서 전개 시작부터 비교하고 상황 변화에 맞춰 시점을 되감고 계획을 종료한다', async () => {
  const app = await render(null, null, strategyDemo)
  const { $, click, done } = app
  const { tab, view, seek, fill } = coachingUI(app)
  assert.equal($('coachBar').hidden, false)
  assert.equal($('coachAway').getAttribute('aria-pressed'), 'true')
  assert.match($('coachPhase').textContent, /원투패스/)
  assert.match($('optionTitle').textContent, /T91 → T81/)
  assert.equal($('coachMapPanel').hidden, false)
  click('tryPlan')
  assert.equal($('planKind').value, 'oneTwo')
  assert.equal($('planFrom').value, '17.5')
  assert.equal($('coachToggle').disabled, true)
  assert.equal($('coachHome').disabled, true)
  assert.equal($('coach3dMode').disabled, true)
  seek(50)
  assert.equal(+$('time').value, 19.8)
  fill('planLimit', '1', 'input')
  assert.equal($('coachVerdict').dataset.status, 'adjust')
  fill('planLimit', '3', 'input')
  fill('planNote', '주고 바로 이동 <A>', 'input')
  click('planSave')
  assert.equal(view().plans[0].at, 17.5)
  assert.equal(view().plans[0].note, '주고 바로 이동 <A>')
  assert.equal($('coachVerdict').dataset.status, 'met')
  assert.match($('planHistory').textContent, /충족 1/)
  assert.equal($('planHistory').querySelectorAll('[data-status=met]').length, 1)
  click('coachHome')
  assert.equal($('coachVerdict').dataset.status, 'none')
  click('coachAway')
  $('planHistory').querySelector('[data-status=partial]').click()
  assert.equal(+$('time').value, 19)
  assert.equal($('coachVerdict').dataset.status, 'partial')
  seek(17.2)
  assert.equal($('coachVerdict').dataset.status, 'none')
  seek(19.8)
  click('coach3dMode')
  assert.equal($('coachMapPanel').hidden, true)
  assert.equal($('coach3dMode').getAttribute('aria-pressed'), 'true')
  click('endPlan')
  assert.equal(view().plans.at(-1).kind, 'stop')
  seek(19.75)
  assert.equal($('coachVerdict').dataset.status, 'met')
  seek(20)
  assert.equal($('coachVerdict').dataset.status, 'none')
  tab('review')
  assert.match($('reviewLog').textContent, /주고 바로 이동 <A>/)
  assert.equal($('reviewLog').querySelector('a'), null)
  let plays = 0
  $('video').play = async () => {
    plays++
  }
  $('reviewEvents').querySelector('[data-coach-play]').click()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(plays, 1)
  assert.equal($('toggle').getAttribute('aria-label'), '일시 정지')
  assert.equal($('clip').hidden, false)
  assert.match($('clipTitle').textContent, /전술 리플레이/)
  assert.equal(+$('time').value, 17.5)
  click('toggle')
  click('coachToggle')
  assert.equal($('coachDeck').hidden, true)
  assert.equal($('coachHeadline').hidden, true)
  assert.equal($('score').textContent, '4 : 0')
  done()
})

test('포메이션 선택과 키보드·좌표·목표 반경 편집을 검증하고 재개한 경기에서도 유지한다', async () => {
  const app = await render(null, null, strategyDemo)
  const { win, $, click, done } = app
  const { tab, view, fill } = coachingUI(app)
  tab('edit')
  fill('planKind', 'formation')
  assert.equal($('formationFields').hidden, false)
  fill('planFormation', '4-2-3-1')
  fill('planDirection', '-1')
  fill('targetTrack', '91')
  $('coachMap').dispatchEvent(
    new win.KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
  )
  assert.equal($('targetCount').textContent, '1명 지정')
  assert.ok(+$('targetX').value > 53)
  $('targetList').querySelector('button').click()
  assert.equal($('targetCount').textContent, '0명 지정')
  fill('targetX', '70', 'input')
  fill('targetY', '59', 'input')
  fill('planRadius', 5, 'input')
  click('putTarget')
  assert.equal($('radiusText').textContent, '5m')
  assert.match($('coachChecks').textContent, /T91 목표 위치/)
  click('planSave')
  const ed = view()
  assert.deepEqual(ed.plans[0].targets, [{ id: 91, scene: 2, x: 70, y: 59 }])
  assert.equal(ed.plans[0].direction, -1)
  assert.equal(ed.plans[0].formation, '4-2-3-1')
  assert.equal(ed.plans[0].radius, 5)
  tab('edit')
  fill('planKind', 'press')
  click('planCancel')
  assert.deepEqual(view(), ed)
  done()
  const reloaded = await render({ ...JSON.parse(read('demo.json')), edits: ed }, null, strategyDemo)
  assert.match(reloaded.$('coachPlanName').textContent, /4-2-3-1 ←/)
  assert.equal(reloaded.$('coachVerdict').dataset.status, 'adjust')
  assert.equal(reloaded.$('coachChecks').querySelectorAll('.criterion').length, 2)
  reloaded.done()
})

test('같은 시각의 두 선수와 팀 메모를 따로 저장하고 이전 관여 선수를 불러와 다시 검토한다', async () => {
  const app = await render(null, null, strategyDemo)
  const { $, click, win, done } = app
  const { tab, view, fill, seek } = coachingUI(app)
  for (const id of [91, 77]) {
    tab('players')
    fill('coachPlayer', id)
    assert.match($('featureBody').textContent, new RegExp('T' + id))
    assert.equal($('featureBody').querySelectorAll('meter').length, 3)
    assert.equal($('featureEvents').querySelectorAll('button').length, 2)
    click('notePlayer')
    fill('reviewTag', 'good')
    fill('reviewBody', '연결 ' + id + ' <svg onload=bad()>', 'input')
    $('reviewForm').querySelector('[type=submit]').click()
    assert.ok($('reviewForm').hidden)
  }
  click('newReview')
  fill('reviewBody', '팀 전체 메모', 'input')
  $('reviewForm').querySelector('[type=submit]').click()
  assert.equal(view().reviews.length, 3)
  assert.equal($('reviewLog').querySelector('svg'), null)
  $('reviewLog').querySelector('[data-track="91"]').click()
  assert.match($('reviewBody').value, /연결 91/)
  fill('reviewBody', '리턴 위치가 좋았음', 'input')
  $('reviewForm').querySelector('[type=submit]').click()
  assert.equal(view().reviews.length, 3)
  assert.equal(view().reviews.find((n) => n.track === 91).text, '리턴 위치가 좋았음')
  click('asOf')
  seek(19.4)
  assert.doesNotMatch($('reviewLog').textContent, /리턴 위치/)
  assert.doesNotMatch($('reviewEvents').textContent, /원투패스/)
  seek(45)
  tab('players')
  fill('coachPlayer', '91/2')
  assert.match($('featureBody').textContent, /마지막 관측으로 이동/)
  assert.equal($('coachLink').disabled, true)
  $('featureBody').querySelector('[data-coach-jump]').click()
  assert.equal(+$('time').value, 42)
  assert.equal($('coachLink').disabled, false)
  assert.equal($('coachPlayer').value, '91')
  let name = '',
    saved
  win.URL.createObjectURL = (b) => {
    saved = b
    return 'blob:local'
  }
  win.HTMLAnchorElement.prototype.click = function () {
    name = this.download
  }
  click('coachDownload')
  assert.match(name, /전술리뷰\.txt$/)
  const reader = new win.FileReader()
  const contents = await new Promise((resolve) => {
    reader.onload = () => resolve(reader.result)
    reader.readAsText(saved)
  })
  assert.match(contents, /선수별 특징 · T91/)
  assert.match(contents, /리턴 위치가 좋았음/)
  click('report')
  assert.match($('content').textContent, /리턴 위치가 좋았음/)
  done()
})

test('실시간 수집이 계속되는 동안 설계 시점을 고정하고 적용하면 최신 분석으로 복귀한다', async () => {
  const r = JSON.parse(read('demo.json'))
  const id = 'a'.repeat(20)
  const first = r.frames.findIndex((f) => f.t > 19.5)
  const second = r.frames.findIndex((f) => f.t > 19.8)
  let tick, finish
  const waiting = new Promise((resolve) => {
    tick = resolve
  })
  const donePage = new Promise((resolve) => {
    finish = resolve
  })
  function page(start, end, phase = 'running') {
    const until = r.frames[end - 1].t
    return {
      id,
      phase,
      total: end,
      record: {
        ...r,
        info: { ...r.info, source: 'screen' },
        stream: { gaps: 0 },
        events: r.events.filter((q) => (q.known ?? q.t) <= until),
        frames: r.frames.slice(start, end),
        complete: phase === 'done'
      }
    }
  }
  const api = async (path) => {
    if (path === '/demo.json') return structuredClone(r)
    if (path === '/api/catalog') return { ...catalog(), active: id }
    if (path === '/api/current/' + id + '?after=0') return page(0, first)
    if (path === '/api/current/' + id + '?after=' + first) return waiting
    if (path === '/api/current/' + id + '?after=' + second) return donePage
    throw Error('예상하지 못한 요청 ' + path)
  }
  const app = await render(null, api)
  const { $, click, done } = app
  const { tab, fill, view, seek } = coachingUI(app)
  const waitFor = async (check) => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((res) => setTimeout(res, 15))
    assert.ok(check(), $('notice').textContent || $('stage').textContent)
  }
  try {
    await waitFor(() => +$('time').value === 19.5)
    click('report')
    assert.equal($('reportNow').getAttribute('aria-pressed'), 'true')
    assert.equal($('reportAll').disabled, true)
    assert.match($('reportRange').textContent, /00:19\.5/)
    assert.ok(!$('content').querySelector('[data-report-time="19.5"]'))
    click('close')
    click('coachToggle')
    click('coachAway')
    assert.equal($('coachState').textContent, '화면 수집 중')
    assert.doesNotMatch($('coachPhase').textContent, /원투패스/)
    assert.doesNotMatch($('styleQuick').textContent, /패스 앤 무브/)
    tab('edit')
    fill('planKind', 'oneTwo')
    fill('planFrom', 17.5)
    assert.equal($('coachVerdict').dataset.status, 'partial')
    assert.equal($('followJob').disabled, true)
    tick(page(first, second))
    await waitFor(() => $('stage').textContent.includes(second + '장'))
    assert.equal(+$('time').value, 19.5)
    assert.equal($('coachVerdict').dataset.status, 'partial')
    assert.equal($('planFrom').value, '17.5')
    assert.equal($('coachState').textContent, '수집 중 · 리뷰')
    click('planSave')
    assert.equal(view(id).plans[0].at, 17.5)
    assert.equal($('coachState').textContent, '화면 수집 중')
    assert.equal($('coachVerdict').dataset.status, 'met')
    assert.match($('coachPhase').textContent, /원투패스/)
    assert.ok(+$('time').value > 19.6)
    assert.match($('styleQuick').textContent, /패스 앤 무브/)
    assert.equal($('followJob').hidden, true)
    seek(19.5)
    assert.equal($('coachVerdict').dataset.status, 'partial')
    assert.equal($('coachState').textContent, '수집 중 · 리뷰')
    assert.doesNotMatch($('styleQuick').textContent, /패스 앤 무브/)
    tab('review')
    assert.doesNotMatch($('reviewEvents').textContent, /원투패스/)
    finish(page(second, r.frames.length, 'done'))
    await waitFor(() => $('progress').hidden)
    assert.equal($('coachState').textContent, '리뷰')
    assert.equal(+$('time').value, 19.5)
    assert.match($('reviewEvents').textContent, /원투패스/)
    assert.ok($('coachToggle').getAttribute('aria-expanded') === 'true')
    assert.equal($('notice').textContent, '')
  } finally {
    done()
  }
})

test('추천 패스와 실제 수신자가 다르면 조정으로 표시하고 이행 기록에서 필터와 장면 이동을 지원한다', async () => {
  const app = await render(null, null, strategyDemo)
  const { $, click, done } = app
  const { tab, view, fill } = coachingUI(app)
  click('tryPlan')
  assert.ok(!$('routeFields').hidden && $('routeTo').disabled)
  click('useOption')
  assert.equal($('routeFrom').value, '91')
  assert.equal($('routeTo').value, '81')
  assert.equal($('coachVerdict').dataset.status, 'adjust')
  assert.match($('coachChecks').textContent, /지시한 패스 T91 → T81관측 T91 → T77/)
  fill('routeTo', '77')
  assert.equal($('coachVerdict').dataset.status, 'met')
  click('clearRoute')
  assert.equal($('routeTo').disabled, true)
  fill('routeFrom', '91')
  assert.equal($('coachForm').checkValidity(), false)
  assert.ok(!Array.from($('routeTo').options).some((q) => q.value === '91'))
  fill('routeTo', '81')
  click('planSave')
  assert.deepEqual(view().plans[0].route, { from: 91, to: 81, scene: 2 })
  tab('review')
  assert.ok(!$('planReport').hidden)
  assert.match($('auditSummary').textContent, /조정 2/)
  fill('auditFilter', 'met')
  assert.match($('auditRows').textContent, /해당 판정이 없습니다/)
  fill('auditFilter', 'adjust')
  assert.equal($('auditRows').querySelectorAll('button').length, 2)
  $('auditRows').querySelector('button').click()
  assert.equal(+$('time').value, 19)
  assert.equal($('coachNow').hidden, false)
  assert.equal($('coachVerdict').dataset.status, 'adjust')
  done()
})

test('전술 장면 목록에서 공 중심 전개와 팀 움직임을 전환하고 근거 시각으로 이동한다', async () => {
  const app = await render(null, null, strategyDemo)
  const { $, done } = app
  const { tab, fill } = coachingUI(app)
  tab('review')
  assert.match($('reviewEvents').textContent, /원투패스/)
  fill('reviewFilter', 'team')
  assert.match($('reviewEvents').textContent, /오른쪽으로 동반 이동/)
  assert.match($('reviewEvents').textContent, /협력 압박 후보/)
  assert.doesNotMatch($('reviewEvents').textContent, /원투패스/)
  $('reviewEvents').querySelector('[data-coach-jump]').click()
  assert.equal(+$('time').value, 7)
  assert.ok(!$('teamTrend').hidden)
  assert.match($('teamTrend').textContent, /연속 관측/)
  done()
})

test('원투와 티키타카의 차이를 재생 시점에 맞춰 보여 주고 도감에서 근거와 작전 초안을 연다', async () => {
  const app = await render(null, null, strategyDemo)
  const { $, win, click, done } = app
  const { view, seek, fill } = coachingUI(app)
  try {
    assert.equal($('styleBest').textContent, '패스 앤 무브')
    assert.match($('styleQuick').textContent, /패스 앤 무브 4\/4/)
    assert.equal($('styleDetail').hidden, true)
    click('styleQuick')
    assert.equal($('styleDetail').hidden, false)
    assert.equal($('styleList').children.length, 18)
    assert.equal($('styleChecks').children.length, 4)
    assert.equal($('styleChecks').querySelectorAll('[data-status="met"]').length, 4)
    assert.match($('styleChecks').textContent, /8\.9m/)
    assert.match($('styleCitation').querySelector('a').href, /fifatrainingcentre/)
    const era = (key) =>
      $('styleEras')
        .querySelector('[data-era="' + key + '"]')
        .click()
    const style = (key) =>
      $('styleList')
        .querySelector('[data-style="' + key + '"]')
        .click()
    era('현대')
    style('tiki')
    assert.equal($('styleTitle').textContent, '티키타카')
    assert.equal($('styleChecks').querySelectorAll('[data-status="adjust"]').length, 2)
    assert.match($('styleCitation').textContent, /UEFA/)
    seek(19.5)
    assert.equal($('styleTitle').textContent, '티키타카')
    assert.doesNotMatch($('styleQuick').textContent, /패스 앤 무브/)
    assert.doesNotMatch($('styleChecks').textContent, /T91 → T77 → T91/)
    seek(19.8)
    era('고전')
    style('catenaccio')
    assert.match($('styleInfo').textContent, /수비수/)
    era('최근')
    style('rest')
    assert.match($('styleTag').textContent, /2026 월드컵/)
    assert.match($('styleChecks').textContent, /공격 방향 필요/)
    fill('styleDirection', '1')
    assert.match($('styleDirectionHint').textContent, /직접 지정/)
    click('coachHome')
    assert.equal($('styleDirection').value, '0')
    click('coachAway')
    assert.equal($('styleDirection').value, '1')
    assert.equal($('styleBest').textContent, '패스 앤 무브')
    click('styleAuto')
    click('stylePlan')
    assert.equal($('planKind').value, 'oneTwo')
    assert.equal($('stylePanel').hidden, true)
    assert.equal($('coachForm').hidden, false)
    assert.equal(win.localStorage.has('pitchlog.1.demo'), false)
    click('planCancel')
    assert.equal(win.localStorage.has('pitchlog.1.demo'), false)
    fill('styleShape', '3-2-2-3')
    assert.match($('styleShapeText').textContent, /WM/)
    assert.equal($('styleDiagram').querySelectorAll('.observed').length, 10)
    assert.equal($('styleDiagram').querySelectorAll('.slot').length, 10)
    click('styleShapePlan')
    assert.equal($('planFormation').value, '3-2-2-3')
    assert.equal($('planDirection').value, '1')
    click('planSave')
    assert.equal(view().plans[0].formation, '3-2-2-3')
    assert.equal($('styleBest').textContent, '패스 앤 무브')
    seek(45)
    assert.equal($('styleDirection').value, '0')
    assert.equal($('styleDiagram').querySelectorAll('.observed').length, 10)
    seek(43)
    assert.match($('styleNearest').textContent, /7명/)
    assert.equal(win.document.querySelectorAll('#styleDiagram .observed').length, 0)
    click('styleToggle')
    assert.equal($('styleDetail').hidden, true)
  } finally {
    done()
  }
})

test('전술 모아보기는 시점 제한을 지키며 TXT에 조건과 출처를 담고 장면으로 돌아간다', async () => {
  const app = await render(null, null, strategyDemo + '&asof=1')
  const { $, win, click, done } = app
  const { seek, fill } = coachingUI(app)
  try {
    click('styleReview')
    assert.equal($('reviewFilter').value, 'style')
    assert.match($('styleOverview').textContent, /패스 앤 무브 1장면/)
    assert.equal($('reviewEvents').querySelectorAll('[data-coach-jump]').length, 1)
    assert.match($('reviewEvents').textContent, /T91 → T77 → T91/)
    const exportNotes = async () => {
      let saved
      win.URL.createObjectURL = (b) => {
        saved = b
        return 'blob:memory'
      }
      win.HTMLAnchorElement.prototype.click = function () {}
      click('coachDownload')
      const reader = new win.FileReader()
      return new Promise((resolve) => {
        reader.onload = () => resolve(reader.result)
        reader.readAsText(saved)
      })
    }
    const text = await exportNotes()
    assert.match(text, /가까운 전술이 관측된 장면/)
    assert.match(text, /고전 · 패스 앤 무브 · 4\/4/)
    assert.match(text, /8\.9m/)
    assert.match(text, /fifatrainingcentre\.com/)
    $('reviewEvents').querySelector('[data-coach-jump]').click()
    assert.equal($('styleDetail').hidden, false)
    $('styleList').querySelector('[data-style=tiki]').click()
    assert.match($('styleDecision').textContent, /핵심 조건 불일치/)
    const chosen = await exportNotes()
    assert.match(chosen, /직접 선택한 비교 · 후보 조건 미충족/)
    assert.match(chosen, /티키타카 · 2\/4/)
    click('styleReview')
    seek(19.5)
    assert.doesNotMatch($('reviewEvents').textContent, /패스 앤 무브/)
    assert.doesNotMatch(await exportNotes(), /패스 앤 무브|T91 → T77 → T91/)
    seek(19.8)
    fill('reviewFilter', 'ball')
    assert.equal($('styleOverview').hidden, true)
    fill('reviewFilter', 'style')
    $('reviewEvents').querySelector('[data-coach-jump]').click()
    assert.equal($('stylePanel').hidden, false)
    assert.equal($('styleBest').textContent, '패스 앤 무브')
    assert.ok(Math.abs(+$('time').value - 19.6667) < 0.001)
  } finally {
    done()
  }
})

test('전개 분석은 현시점의 패스와 대안을 비교하고 선택한 선수를 작전 초안으로 보낸다', async () => {
  const { win, $, click, event, done } = await render(null, null, '#demo?t=19.8&team=A&lens=1')
  const seek = (t) => {
    $('time').value = t
    $('time').dispatchEvent(event('input'))
  }
  const fill = (id, value) => {
    $(id).value = value
    $(id).dispatchEvent(event('change'))
  }
  const edits = () => JSON.parse(win.localStorage.get('pitchlog.1.demo'))
  assert.equal($('progressBoard').hidden, false)
  assert.match($('lensHeadline').textContent, /T77 → T91/)
  assert.match($('lensStats').textContent, /7\.7m/)
  assert.match($('lensStats').textContent, /방향/)
  assert.equal($('lensRows').querySelectorAll('[data-leg]').length, 2)
  assert.ok($('lensField').querySelector('svg'))
  assert.ok($('lensOptions').querySelector('[data-option]'))
  seek(19.5)
  assert.doesNotMatch($('lensHeadline').textContent, /T77 → T91/)
  assert.equal($('lensRows').querySelectorAll('[data-leg]').length, 1)
  seek(19.8)
  fill('lensDirection', '1')
  click('lensSaveDirection')
  assert.equal(edits().directions[0].direction, 1)
  assert.doesNotMatch($('lensStats').textContent, /방향 필요/)
  click('coachHome')
  assert.equal($('lensDirection').value, '0')
  click('coachAway')
  assert.equal($('lensDirection').value, '1')
  click('lensAtPass')
  const alternative = $('lensOptions').querySelector('[data-option]:not([data-actual="1"])')
  assert.ok(alternative)
  const to = alternative.dataset.option
  alternative.click()
  click('lensPlan')
  assert.equal($('coachForm').hidden, false)
  assert.equal($('routeFrom').value, '77')
  assert.equal($('routeTo').value, to)
  assert.equal(+$('time').value, 19)
  assert.equal(edits().plans, undefined)
  click('planCancel')
  done()
})

test('전개 보류, 직접 확인 및 되돌리기가 원본을 유지하고 다른 팀과 앞 시점에 새지 않는다', async () => {
  const { win, $, click, event, done } = await render(null, null, '#demo?t=19.8&team=A&lens=1')
  const snapshot = () => JSON.parse(win.localStorage.get('pitchlog.1.demo'))
  const seek = (t) => {
    $('time').value = t
    $('time').dispatchEvent(event('input'))
  }
  $('lensNote').value = '<img onerror=bad()> 재검토'
  click('lensHold')
  assert.equal(snapshot().tacticalReviews[0].review, 'hold')
  assert.deepEqual(snapshot().hidden, [])
  assert.equal($('progressBoard').querySelectorAll('img').length, 0)
  assert.match($('lensRows').textContent, /보류/)
  assert.equal($('lensRows').querySelectorAll('[data-leg]').length, 2)
  $('coachBar').querySelector('[data-coach="now"]').click()
  assert.doesNotMatch($('styleBest').textContent, /패스 앤 무브/)
  click('progressionTab')
  seek(18)
  assert.doesNotMatch($('lensRows').textContent, /재검토/)
  seek(19.8)
  click('lensKeep')
  assert.equal(snapshot().tacticalReviews[0].review, 'keep')
  click('lensUndo')
  assert.equal(snapshot().tacticalReviews.length, 0)
  $('coachBar').querySelector('[data-coach="now"]').click()
  assert.match($('styleBest').textContent, /패스 앤 무브/)
  done()
})

test('전환 예시의 선수, 위험 경로, 재생 시각, 작전 목표를 분석실에서 직접 검토한다', async () => {
  const { $, click, event, done, win } = await render(null, null, '#transition')
  assert.equal($('progressBoard').hidden, false)
  assert.match($('sourceTag').textContent, /훈련/)
  assert.equal($('transitionPanel').hidden, false)
  assert.equal($('transitionRows').querySelectorAll('[data-loss]').length, 3)
  assert.match($('transitionResult').textContent, /상대 소유/)
  assert.match($('transitionOutlet').textContent, /T52/)
  assert.ok($('transitionField').querySelector('svg'))
  click('transitionLanes')
  assert.equal($('transitionLanes').getAttribute('aria-pressed'), 'true')
  assert.match($('transitionKey').textContent, /패스/)
  const t = +$('time').value
  $('targetPress').value = '1.5'
  click('transitionSave')
  assert.equal(JSON.parse(win.localStorage.get('pitchlog.1.transition')).transitionGoals[0].press, 1.5)
  click('coachAway')
  assert.equal($('targetPress').value, '2')
  click('coachHome')
  assert.equal($('targetPress').value, '1.5')
  $('transitionRows').querySelectorAll('[data-loss]')[2].click()
  assert.equal(+$('time').value, t)
  assert.match($('transitionResult').textContent, /공 회수/)
  assert.match($('transitionStages').textContent, /지원/)
  $('transitionStages').querySelector('[data-moment]').click()
  assert.ok(+$('time').value < t)
  assert.equal($('targetPress').value, '2')
  assert.equal($('transitionRows').querySelectorAll('[data-loss]').length, 1)
  click('transitionReturn')
  assert.equal(+$('time').value, t)
  click('transitionUndo')
  assert.equal(JSON.parse(win.localStorage.get('pitchlog.1.transition')).transitionGoals.length, 0)
  click('lensPasses')
  assert.equal($('transitionPanel').hidden, true)
  click('lensLosses')
  assert.equal($('transitionPanel').hidden, false)
  $('time').value = 0
  $('time').dispatchEvent(event('input'))
  assert.equal($('transitionExport').disabled, true)
  assert.match($('transitionResult').textContent, /대기/)
  done()
})

test('수비 대안은 해당 패스 길을 처음 봤던 시점에 목표가 지정된 작전 초안으로 열린다', async () => {
  const { $, click, done, win } = await render(null, null, '#transition')
  click('transitionLanes')
  assert.equal($('transitionPlan').hidden, false)
  click('transitionPlan')
  assert.equal($('coachForm').hidden, false)
  assert.equal(+$('time').value, 20.1)
  assert.equal($('planKind').value, 'press')
  assert.equal($('targetList').querySelectorAll('button').length, 1)
  assert.match($('planNote').value, /T51.*T52/)
  assert.ok(!JSON.parse(win.localStorage.get('pitchlog.1.transition') || '{}').plans)
  click('planCancel')
  done()
})

test('공이 보이지 않은 구간을 직접 검토하고 취소해도 공식 기록과 원영상 표본은 유지된다', async () => {
  const { transitionDemo } = await import('../web/transition-demo.mjs')
  const game = transitionDemo()
  game.events.shift()
  game.frames[18].b = []
  game.exercise = undefined
  const { $, click, event, done, win } = await render(game, null, '#demo?t=6&team=H&lens=1')
  click('lensLosses')
  assert.equal($('transitionRows').querySelectorAll('[data-loss]').length, 0)
  assert.equal($('windowList').querySelectorAll('[data-include]').length, 1)
  assert.match($('windowList').textContent, /T1 → T51/)
  assert.match($('windowList').textContent, /공 미관측 1장/)
  assert.equal($('windowCSV').disabled, false)
  $('windowReason').value = 'jump'
  $('windowReason').dispatchEvent(event('change'))
  assert.equal($('windowList').querySelectorAll('[data-include]').length, 0)
  assert.equal($('windowCSV').disabled, true)
  assert.ok($('windowReason').querySelector('[value="interrupted"]'))
  $('windowReason').value = 'interrupted'
  $('windowReason').dispatchEvent(event('change'))
  assert.equal($('windowList').querySelectorAll('[data-include]').length, 1)
  assert.match($('windowCount').textContent, /미관측·급변 1건/)
  $('windowReason').value = 'missing'
  $('windowReason').dispatchEvent(event('change'))
  assert.equal($('windowList').querySelectorAll('[data-include]').length, 1)
  const snapshot = () => JSON.parse(win.localStorage.get('pitchlog.1.review-offline-test'))
  const action = (name) =>
    $('windowList')
      .querySelector('[data-' + name + ']')
      .click()
  action('include')
  assert.equal(snapshot().controlReviews[0].review, 'include')
  $('windowPending').checked = true
  $('windowPending').dispatchEvent(event('change'))
  assert.equal($('windowList').querySelectorAll('[data-include]').length, 0)
  $('windowPending').checked = false
  $('windowPending').dispatchEvent(event('change'))
  assert.equal(snapshot().patches.length, 0)
  assert.match($('transitionStamp').textContent, /직접 확인/)
  assert.equal($('transitionRows').querySelectorAll('[data-loss]').length, 1)
  action('exclude')
  assert.equal(snapshot().controlReviews[0].review, 'exclude')
  assert.equal($('transitionRows').querySelectorAll('[data-loss]').length, 0)
  action('restore')
  assert.equal(snapshot().controlReviews.length, 0)
  assert.equal(game.events.length, 4)
  assert.equal(game.frames[18].b.length, 0)
  $('time').value = 1
  $('time').dispatchEvent(event('input'))
  assert.equal($('windowList').querySelectorAll('[data-include]').length, 0)
  done()
})

test('패스 출발과 수신 순간은 T91의 다른 위치와 상대 간격을 보여 주고 미래의 제안을 숨긴다', async () => {
  const { win, $, click, event, done } = await render(null, null, '#demo?t=19.8&team=A&lens=1')
  try {
    $('lensDirection').value = '1'
    $('lensDirection').dispatchEvent(event('change'))
    click('lensAtPass')
    const b = $('lensOptions').querySelector('[data-actual="1"]')
    assert.ok(b)
    b.click()
    assert.match($('lensOptionText').textContent, /출발.*-8\.6m/)
    assert.match($('lensOptionText').textContent, /수신.*-5\.6m/)
    assert.match($('lensFinding').textContent, /T91.*3\.0m/)
    click('lensArrival')
    assert.equal($('lensArrival').getAttribute('aria-pressed'), 'true')
    assert.equal($('lensPlan').hidden, true)
    assert.equal($('lensOptions').querySelector('[data-option]'), null)
    assert.match($('lensField').querySelector('svg').getAttribute('aria-label'), /수신/)
    assert.match($('lensOptions').textContent, /T75/)
    assert.match($('lensOptions').textContent, /5\.4m/)
    assert.match($('lensOptions').textContent, /4\.1m/)
    assert.match($('lensOptionText').textContent, /제자리.*5\.0m/)
    assert.equal(+$('time').value, 19.8)
    assert.equal($('lensLive').getAttribute('aria-pressed'), 'false')
    click('lensLive')
    assert.equal($('lensArrival').getAttribute('aria-pressed'), 'false')
    $('time').value = 0
    $('time').dispatchEvent(event('input'))
    assert.equal($('lensArrival').disabled, true)
    assert.doesNotMatch($('lensOptions').textContent, /T75/)
  } finally {
    done()
  }
})

test('측면 훈련에서 추월 시점과 판독 시점을 비교하고 보류와 복기, 설계를 이어 간다', async () => {
  const { win, $, click, event, done } = await render(null, null, '#wings')
  try {
    assert.equal($('progressBoard').hidden, false)
    assert.equal($('runsPanel').hidden, false)
    assert.equal($('lensRuns').getAttribute('aria-pressed'), 'true')
    assert.equal(+$('time').value, 22)
    const rows = () => $('runList').querySelectorAll('[data-run]')
    assert.equal(rows().length, 3)
    assert.match($('runStatus').textContent, /연결 미확인/)
    assert.match($('runTotals').textContent, /1\s*\/\s*2/)
    assert.ok($('runField').querySelector('svg'))
    rows()[1].click()
    assert.match($('runTitle').textContent, /언더래핑/)
    assert.match($('runStatus').textContent, /T3/)
    assert.equal(+$('time').value, 22)
    click('runCross')
    assert.match($('runField').querySelector('svg').getAttribute('aria-label'), /추월/)
    $('runNote').value = '<img src=x>안쪽 복기'
    click('runHold')
    assert.equal($('runHold').getAttribute('aria-pressed'), 'true')
    assert.equal($('runTotals').querySelector('strong').textContent, '2건')
    assert.equal($('runList').querySelector('img'), null)
    assert.equal(JSON.parse(win.localStorage.get('pitchlog.1.wings')).wingReviews.length, 1)
    click('runAuto')
    assert.equal(JSON.parse(win.localStorage.get('pitchlog.1.wings')).wingReviews.length, 0)
    rows()[2].click()
    assert.match($('runStatus').textContent, /침투자에게 연결/)
    click('runJump')
    assert.ok(+$('time').value <= 4)
    click('runBack')
    assert.equal(+$('time').value, 22)
    click('lensPasses')
    assert.equal($('runsPanel').hidden, true)
    click('lensRuns')
    click('coachAway')
    assert.equal(rows().length, 0)
    assert.equal($('runExport').disabled, true)
    click('coachHome')
    $('time').value = 0.5
    $('time').dispatchEvent(event('input'))
    assert.equal(rows().length, 0)
    assert.ok($('runPlan').disabled)
    $('time').value = 2.5
    $('time').dispatchEvent(event('input'))
    assert.equal(rows().length, 1)
    assert.match($('runStatus').textContent, /연결 미확인/)
    click('runPlan')
    assert.equal($('coachForm').hidden, false)
    assert.equal($('routeFrom').value, '1')
    assert.equal($('routeTo').value, '2')
    assert.ok(!JSON.parse(win.localStorage.get('pitchlog.1.wings')).plans)
    click('planCancel')
  } finally {
    done()
  }
})

test('수비 전환에서 마지막 우리 소유 위치와 당시 패스 대안을 비교해 출발 시점 작전으로 이동', async () => {
  const { $, click, done, win } = await render(null, null, '#transition')
  try {
    click('transitionPrior')
    assert.equal($('transitionPrior').getAttribute('aria-pressed'), 'true')
    assert.match($('transitionKey').textContent, /19\.2/)
    assert.match($('transitionOutlet').textContent, /T53/)
    assert.match($('transitionField').querySelector('svg').getAttribute('aria-label'), /상실 직전/)
    assert.equal($('transitionTrial').hidden, true)
    const options = $('priorRoutes').querySelectorAll('[data-prior]')
    assert.ok(options.length >= 3)
    assert.ok(options[0].textContent.includes('여유'))
    const receiver = options[0].dataset.prior
    options[0].click()
    assert.equal($('priorPlan').disabled, false)
    assert.equal(+$('time').value, 26.3)
    click('priorPlan')
    assert.equal(+$('time').value, 19.2)
    assert.equal($('coachForm').hidden, false)
    assert.equal($('routeFrom').value, '1')
    assert.equal($('routeTo').value, receiver)
    assert.match($('planNote').value, /상실 전/)
    assert.ok(!JSON.parse(win.localStorage.get('pitchlog.1.transition') || '{}').plans)
    click('planCancel')
    $('time').value = 26.3
    $('time').dispatchEvent(new win.Event('input'))
    click('lensLosses')
    click('transitionLanes')
    assert.equal($('priorBox').hidden, true)
    assert.equal($('transitionTrial').hidden, false)
  } finally {
    done()
  }
})

test('축구 내보내기에서 현재 시각 제한을 지켜 양 팀 전술 리포트 HTML을 생성한다', async () => {
  const { win, $, click, done } = await render(null, null, '#demo?t=19.8&asof=1&lens=1&team=A')
  try {
    let file, blob
    win.URL.createObjectURL = (b) => {
      blob = b
      return 'blob:test'
    }
    win.HTMLAnchorElement.prototype.click = function () {
      file = this.download
    }
    click('report')
    assert.match($('strategyReport').textContent, /현재까지/)
    click('strategyReport')
    for (let i = 0; i < 80 && !file; i++) await new Promise((resolve) => setTimeout(resolve, 8))
    assert.match(file, /경기전술\.html$/)
    const reader = new win.FileReader()
    const result = await new Promise((resolve) => {
      reader.onload = () => resolve(reader.result)
      reader.readAsText(blob)
    })
    assert.match(result, /00:19\.8/)
    assert.match(result, /T77 → T91/)
    assert.doesNotMatch(result, /src="data:video/)
  } finally {
    done()
  }
})

test('중앙 배치를 확인한 시점 이후로만 전후반 공격 방향을 양 팀에 저장한다', async () => {
  const { transitionDemo } = await import('../web/transition-demo.mjs')
  const r = transitionDemo()
  r.exercise = undefined
  for (const f of r.frames) {
    f.period = f.t < 18 ? '전반' : '후반'
    if (f.t <= 1) {
      f.b = [525, 340, 0.91, 'expert', 52.5, 34]
      f.owner = null
      f.p = f.p.map((p) => {
        const j = p[0] % 50
        const x = p[1] === 'H' ? (j === 1 ? 52 : 46 - j * 3) : 59 + 3 * j
        return [...p.slice(0, 7), x, j === 1 ? 34 : 6 + 5 * j]
      })
    }
  }
  const { win, $, click, event, done } = await render(r, null, '#demo?t=4&team=H&lens=1')
  const seek = (t) => {
    $('time').value = t
    $('time').dispatchEvent(event('input'))
  }
  const saved = () => JSON.parse(win.localStorage.get('pitchlog.1.review-offline-test'))
  try {
    const ready = new Promise((resolve) => $('lensPeriod').addEventListener('toggle', resolve, { once: true }))
    $('lensPeriod').open = true
    await ready
    const cue = $('lensSetups').querySelector('[data-setup]')
    assert.match(cue.textContent, /전반/)
    cue.click()
    const at = +$('time').value
    assert.ok(at >= 0.55 && at < 1.1)
    assert.equal($('lensDirection').value, '0')
    $('lensDirection').value = '1'
    $('lensDirection').dispatchEvent(event('change'))
    click('lensApplyPeriod')
    assert.equal(saved().periodDirections[0].at, at)
    assert.equal($('lensDirection').value, '1')
    seek(12)
    assert.equal($('lensDirection').value, '1')
    click('coachAway')
    assert.equal($('lensDirection').value, '-1')
    seek(0)
    assert.equal($('lensDirection').value, '0')
    assert.equal($('lensSetups').querySelector('[data-setup]'), null)
    seek(20)
    assert.equal($('lensDirection').value, '0')
    seek(13)
    click('lensEndPeriod')
    assert.equal($('lensDirection').value, '0')
    seek(12)
    assert.equal($('lensDirection').value, '-1')
    assert.equal(saved().periodDirections.length, 2)
  } finally {
    done()
  }
})

test('수신 마크만 남은 패스에서 두 시점과 수신 때의 상대를 보여 주고 가려진 달리기는 감춘다', async () => {
  const r = JSON.parse(read('demo.json'))
  for (const f of r.frames.filter((q) => q.t >= 19 && q.t < 19.5)) {
    f.p = f.p.filter((p) => p[0] !== 91)
    f.joints = f.joints.filter((p) => p[0] !== 91)
  }
  const { $, click, event, done } = await render(r, null, '#demo?t=19.8&team=A&lens=1')
  try {
    assert.match($('lensHeadline').textContent, /T77 → T91/)
    assert.equal($('lensArrival').disabled, false)
    click('lensAtPass')
    assert.equal($('lensAtPass').getAttribute('aria-pressed'), 'true')
    assert.doesNotMatch($('lensField').textContent, /T91/)
    assert.match($('lensMapKey').textContent, /출발.*수신자 위치 미확인/)
    click('lensArrival')
    assert.equal($('lensArrival').getAttribute('aria-pressed'), 'true')
    assert.match($('lensMapKey').textContent, /19\.5.*수신/)
    assert.match($('lensField').textContent, /T91/)
    assert.match($('lensField').textContent, /T75/)
    const tags = [...$('lensField').querySelectorAll('text')].map((n) => [
      Number(n.getAttribute('x')),
      Number(n.getAttribute('y')) - 1
    ])
    assert.equal(tags.length, 2)
    const players = r.frames.find((f) => f.t === 19.5).p.filter((p) => [75, 91].includes(p[0]))
    for (const [x, y] of tags) {
      for (const p of players) assert.ok(Math.abs(x - p[7]) > 5.5 || Math.abs(y - p[8]) > 3.5)
    }
    assert.ok(Math.abs(tags[0][0] - tags[1][0]) > 8 || Math.abs(tags[0][1] - tags[1][1]) > 4)
    assert.match($('lensOptions').textContent, /1\/4장/)
    assert.match($('lensOptions').textContent, /4\.1m/)
    assert.match($('lensOptionText').textContent, /이동.*보류/)
    assert.doesNotMatch($('lensOptions').textContent, /3\.0m/)
    assert.doesNotMatch($('lensMapKey').textContent, /흰 선/)
    assert.equal($('lensPlan').hidden, true)
    click('lensHold')
    assert.equal($('lensArrival').disabled, true)
    assert.equal($('lensAtPass').disabled, true)
    click('lensUndo')
    $('time').value = 19.5
    $('time').dispatchEvent(event('input'))
    assert.doesNotMatch($('lensHeadline').textContent, /T77 → T91/)
  } finally {
    done()
  }
})

test('대안 패스가 없는 경우에도 실제 출발 시각을 열고 새 작전이나 보이지 않은 선수를 만들지 않는다', async () => {
  const r = JSON.parse(read('demo.json'))
  const kick = r.frames.find((f) => f.t === 19)
  kick.p = kick.p.filter((p) => p[1] !== 'A' || p[0] === 77)
  kick.joints = kick.joints.filter((q) => kick.p.some((p) => p[0] === q[0]))
  const { $, click, done } = await render(r, null, '#demo?t=19.8&team=A&lens=1')
  try {
    assert.equal($('lensAtPass').disabled, false)
    click('lensAtPass')
    assert.match($('lensField').querySelector('svg').getAttribute('aria-label'), /19\.0 패스 출발/)
    assert.equal($('lensOptions').querySelector('[data-option]'), null)
    assert.equal($('lensPlan').hidden, true)
    assert.doesNotMatch($('lensField').textContent, /T91/)
    assert.match($('lensOptionText').textContent, /다른 선택지는 보류/)
    click('lensArrival')
    assert.match($('lensOptions').textContent, /3\/4장/)
    assert.match($('lensOptions').textContent, /T75/)
    assert.equal($('lensPlan').hidden, true)
  } finally {
    done()
  }
})

test('중계 관전은 전체창 안에서 현재까지의 전술만 해설하고 되감으면 미래 판독을 지운다', async (t) => {
  const app = await render(null, null, '#demo?t=19.5')
  const { win, $, click, done } = app
  t.after(done)
  const { seek } = coachingUI(app)
  const doc = win.document
  let current = null
  Object.defineProperty(doc, 'fullscreenElement', { get() { return current } })
  $('player').requestFullscreen = async () => {
    current = $('player')
    doc.dispatchEvent(new win.Event('fullscreenchange'))
  }
  doc.exitFullscreen = async () => {
    current = null
    doc.dispatchEvent(new win.Event('fullscreenchange'))
  }
  // The analysis column intentionally has a complete-match review at this point.
  assert.equal($('tacticName').textContent, '원투패스')
  click('full')
  await Promise.resolve()
  assert.equal(current, $('player'))
  const commentary = current.querySelector('#watchBroadcast')
  assert.ok(commentary && !commentary.hidden, '전체창에서는 경기 위에 관전 해설이 있어야 합니다')
  assert.doesNotMatch(commentary.textContent, /원투패스|4\s*[:–]\s*0/)
  seek(19.8)
  assert.match(commentary.textContent, /원투패스/)
  assert.match($('watchComment').textContent, /패스|움직|돌|다시|받/)
  seek(17.5)
  assert.doesNotMatch(commentary.textContent, /원투패스/)
  click('watchLeave')
  await Promise.resolve()
  assert.equal(current, null)
  assert.equal(+$('time').value, 17.5)
  assert.equal($('asOf').checked, false)
  assert.ok(!doc.getElementById('watchDesk').hidden)
})

for (const [mode, name, fps = 6] of [
 ['desk', '분석 데스크'], ['auto', '홈 관전'], ['manual', '수동 관전'],
 ['auto', '빠르게', 4], ['auto', '정밀', 10]
])
test(fps === 6 ? name + '에서 원본 중계, 동기화, 이전 장면 복기와 종료를 전환한다'
 : 'MS-77 · ' + name + ' 직접 관전은 연속 빈 응답의 재확인 횟수를 제한한다', async t => {
 const auto=mode==='auto'
 const r=JSON.parse(read('demo.json')),id='5'.repeat(20)
 let end=1, stopped=0, phase='running', defer
 const api=async path=>{
   if(path.endsWith('/pause'))return {phase:phase='paused'}
   if(path.endsWith('/resume'))return {phase:phase='running'}
   if(path.endsWith('/stop'))return {phase:phase='stopping'}
   if(path==='/api/catalog')return catalog()
   if(path==='/api/screen')return {id,fps}
   if(path.includes('/frame/'))return {accepted:true,phase:'running'}
   if(path.includes('?after=')){
     const start=Number(path.split('=').pop())
     const settings={...r.settings,end:Math.max(.4,end/fps)}
     const packet={id,phase,total:end,record:{...r,fps,settings,info:{...r.info,source:'screen'},events:[],stream:{gaps:0},complete:false,frames:r.frames.slice(start,end)}}
     return defer ? defer(packet) : packet
   }
   return structuredClone(r)
 }
 const {win,$,click,event,submit,done}=await render(null,api,auto?'?studio=1':'')
 t.after(done)
 const track=new win.EventTarget()
 track.stop=()=>stopped++
 const stream={getTracks:()=>[track],getVideoTracks:()=>[track]}
 win.navigator.mediaDevices={getDisplayMedia:async()=>stream}
 win.HTMLMediaElement.prototype.play=async()=>{}
 for (const [k,value] of Object.entries({videoWidth:1280,videoHeight:720,readyState:3}))
   Object.defineProperty(win.HTMLVideoElement.prototype,k,{value})
 win.HTMLCanvasElement.prototype.toBlob=fn=>fn(new win.Blob(['f'],{type:'image/jpeg'}))
 let wall=0,token=0,fetchPage,delay
 const animation=new Map(),later=win.setTimeout.bind(win)
 win.performance.now=()=>wall
 win.requestAnimationFrame=f=>{animation.set(++token,f);return token}
 win.cancelAnimationFrame=k=>animation.delete(k)
 win.setTimeout=(fn,d,...rest)=>{
   if(fn.name==='poll'){fetchPage=fn;delay=d;return}
   return later(fn,d,...rest)
 }
 if(auto) await win.pitchlog.open({view:'screen',watchWhenReady:true})
 else click('shareScreen')
 assert.equal($('watchAtStart').checked,true)
 if(!auto) click('watchAtStart')
 click('chooseShare')
 await new Promise(resolve=>setTimeout(resolve,0))
 assert.ok($('watchBroadcast').hidden)
 assert.equal($('shareLive').childElementCount,0)
 const crop=$('shareCrop')
 crop.getBoundingClientRect=()=>({left:0,top:0,width:400,height:200})
 crop.onpointerdown({clientX:100,clientY:50})
 crop.onpointerup({clientX:102,clientY:52})
 assert.ok($('commit').disabled)
 crop.onpointerdown({clientX:100,clientY:50})
 crop.onpointerup({clientX:300,clientY:150})
 assert.ok(!$('commit').disabled)
 await submit()
 assert.equal($('formError').textContent,'')
 assert.equal(!$('watchBroadcast').hidden,auto)
 if(mode==='manual')click('watchEnter')
 assert.equal($('watchBroadcast').hidden,mode==='desk')
 assert.equal(+$('time').max,.4)
 assert.equal(delay,320)
 await fetchPage()
 assert.equal(delay,mode==='desk'?320:140)
 await fetchPage()
 assert.equal(delay,fps===4?140:320)
 await fetchPage()
 assert.equal(delay,320)
 if(fps!==6){
   end++
   await fetchPage()
   assert.equal(delay,320)
   await fetchPage()
   assert.equal(delay,140)
   Object.defineProperty(win.document,'hidden',{value:true,configurable:true})
   await fetchPage()
   assert.equal(delay,320)
   Object.defineProperty(win.document,'hidden',{value:false})
   await fetchPage()
   assert.equal(delay,320)
   return
 }
 const live=$('shareLive'), original=live.firstElementChild
 assert.equal(original.srcObject,stream)
 assert.equal(original.muted,true)
 assert.equal(original.style.width,'200%')
 assert.equal(original.style.top,'-50%')
 assert.equal(live.hidden,mode==='desk')
 assert.ok($('overlayOn').checked)
 assert.match($('shareHelp').textContent,/가로 50%, 세로 50%/)
 let tick=0
 async function advance(count) {
  const displayed=[]
  for(let i=0;i<count;i++){
   const n=++tick
   wall=n*1000/60
   if(auto && n<=24 ? n===24 : n%18===0){
     end=Math.floor(wall/1000*6)+1
     await fetchPage()
     if(auto && n===24) assert.equal(delay,280)
   }
   for(const [key,fn]of [...animation]){
     animation.delete(key)
     fn(wall)
   }
   if(!$('shareMotion').hidden)displayed.push(+$('time').value)
  }
  return displayed
 }
 // At tick 72 the direct viewer receives the eighth sample. The next
 // response includes a measured field again while the video stays live.
 if(auto) r.frames[7].map=false
 const displayed=await advance(89)
 if(mode==='desk'){
   assert.ok(displayed.length>48)
   assert.ok(new Set(displayed).size>16)
   assert.ok(displayed.at(-1)<=r.frames[end-1].t)
 } else {
   assert.equal(displayed.length,0)
   assert.ok(!$('shareLive').hidden)
   assert.ok($('overlay').hidden)
   assert.equal(+$('time').value,r.frames[end-1].t)
 }
 assert.ok($('liveFrame').hidden)
 assert.ok(!$('image').classList.contains('tracking-only'))
 if(mode==='desk'){
   assert.ok(!$('overlay').hidden)
   assert.equal($('watchBroadcast').hidden,true)
   assert.ok(displayed.every((t,i)=>i===0 || t>=displayed[i-1]))
   click('overlayOn')
   assert.ok(!live.hidden && $('shareMotion').hidden && $('overlay').hidden)
   assert.equal($('shareMotion').width,0)
   click('overlayOn')
   assert.ok(live.hidden)
   click('smoothMotion')
   assert.ok($('shareMotion').hidden)
   assert.equal($('shareMotion').width,0)
   assert.equal(stopped,0)
   click('smoothMotion')
   click('watchEnter')
 }
 function assertDirect(){
   assert.ok(!live.hidden && $('shareMotion').hidden && $('liveFrame').hidden)
   assert.ok($('overlay').hidden && $('watchBall').hidden && $('watchMarks').hidden)
   assert.equal($('shareMotion').width,0)
   assert.equal(original.srcObject,stream)
 }
 assertDirect()
 if(auto){
   assert.ok($('watchMini').hidden && $('watchMiniWait').hidden)
   await advance(1)
   assertDirect()
   assert.ok(!$('watchMini').hidden && !$('watchMap').hidden)
 }
 const image=$('image')
 const aspect=()=>parseFloat(image.style.width)/parseFloat(image.style.height)
 assert.equal(aspect(),16/9)
 Object.defineProperty(original,'videoWidth',{value:960,configurable:true})
 original.dispatchEvent(event('resize'))
 assert.equal(aspect(),4/3)
 assert.equal(original.style.left,'-50%')
 assert.equal(original.style.height,'200%')
 assertDirect()
 click('watchSettings')
 assert.equal($('watchSettings').getAttribute('aria-expanded'),'true')
 for (const id of ['watchMore','watchMapToggle']) {
   const initial=$(id).getAttribute('aria-pressed')
   click(id)
   assert.notEqual($(id).getAttribute('aria-pressed'),initial)
   assertDirect()
   click(id)
   assert.equal($(id).getAttribute('aria-pressed'),initial)
   assertDirect()
 }
 for (const id of ['watchLocate','watchBallToggle']) {
   assert.ok(!$(id).hidden)
   click(id)
   assert.equal($(id).getAttribute('aria-pressed'),'true')
   assert.ok(live.hidden)
   assert.equal(aspect(),16/9)
   const synced=await advance(90)
   assert.ok(synced.length>0)
   assert.ok(synced.at(-1)<=r.frames[end-1].t)
   assert.ok(live.hidden && $('liveFrame').hidden && !$('shareMotion').hidden)
   click(id)
   assert.equal($(id).getAttribute('aria-pressed'),'false')
   assertDirect()
   assert.equal(aspect(),4/3)
   assert.equal(+$('time').value,r.frames[end-1].t)
 }
 click('watchLocate')
 assert.ok(live.hidden)
 click('watchSettings')
 assert.equal($('watchShare').hidden,false)
 click('watchShare')
 click('watchSharePause')
 await new Promise(resolve=>setTimeout(resolve,0))
 assert.equal(phase,'paused')
 assert.ok($('watchSpeech').hidden && $('watchMap').hidden)
 assert.equal(stopped,0)
 for(const [k,fn] of [...animation]){animation.delete(k);fn(wall+17)}
 assert.ok($('shareMotion').hidden && !live.hidden)
 assert.equal(original.srcObject,stream)
 let respond
 defer=packet=>new Promise(resolve=>respond=()=>resolve(packet))
 const slow=fetchPage()
 click('watchShare')
 click('watchSharePause')
 await new Promise(resolve=>setTimeout(resolve,0))
 assert.equal(phase,'running')
 respond()
 await slow
 defer=null
 assert.match($('pauseJob').textContent,/일시 정지/)
 assert.equal($('watchShare').textContent,'연결됨')
 // Do not attach pre-pause detections while waiting for a new sample.
 assertDirect()
 const resumed=await advance(90)
 assert.ok(live.hidden && resumed.length>0)
 assert.ok(resumed.at(-1)<=r.frames[end-1].t)
 click('watchSettings')
 click('watchLocate')
 click('watchSettings')
 assertDirect()
 assert.ok($('shareMotion').hidden)
 assert.equal($('shareMotion').width,0)
 assert.equal(+$('time').max,end/6)
 $('time').value=1
 $('time').dispatchEvent(event('input'))
 assert.equal(+$('time').value,1)
 assert.ok($('shareMotion').hidden)
 assert.equal($('shareMotion').width,0)
 assert.ok(live.hidden)
 assert.ok(!$('watchReturn').hidden)
 click('watchReturn')
 assert.equal(+$('time').value,r.frames[end-1].t)
 assert.ok(!live.hidden)
 for(const [k,fn] of [...animation]){animation.delete(k);fn(wall+34)}
 click('watchSettings')
 click('watchBallToggle')
 assert.ok(live.hidden)
 click('watchLeave')
 assert.ok(live.hidden)
 assert.ok($('shareMotion').hidden)
 assert.equal($('shareMotion').width,0)
 assert.equal(stopped,0)
 click('watchEnter')
 assertDirect()
 assert.equal($('watchBallToggle').getAttribute('aria-pressed'),'false')
 click('watchShare')
 click('watchShareStop')
 await new Promise(resolve=>setTimeout(resolve,0))
 assert.equal(phase,'stopping')
 assert.ok($('watchBroadcast').hidden)
 assert.equal(stopped,1)
 assert.equal(original.srcObject,null)
 assert.equal(live.childElementCount,0)
 win.dispatchEvent(new win.Event('pagehide'))
 assert.equal(stopped,1)
})

test('공유 분석이 완료되어도 관전 중인 영상은 첫 장면으로 되감지 않는다',async t=>{
  const data=JSON.parse(read('demo.json'))
  const id='6'.repeat(20)
  const first=data.frames.findIndex(f=>f.t>19.2)
  const last=data.frames.findIndex(f=>f.t>20.1)
  let finish
  const ready=new Promise(resolve=>{finish=resolve})
  const page=(start,n,phase)=>({
    id,phase,total:n,
    record:{...data, info:{...data.info,source:'screen'},stream:{gaps:0},
      settings:{...data.settings,end:20.16},
      frames:data.frames.slice(start,n),events:data.events.filter(q=>(q.known??q.t)<=data.frames[n-1].t),
      complete:phase==='done'}
  })
  const api=async path=>{
    if(path==='/api/catalog')return {...catalog(),active:id}
    if(path==='/api/current/'+id+'?after=0')return page(0,first,'running')
    if(path==='/api/current/'+id+'?after='+first)return ready
    if(path==='/demo.json')return data
    throw Error('예상하지 못한 요청 '+path)
  }
  const {$,click,done}=await render(null,api)
  t.after(done)
  async function wait(ok){
    for(let i=0;i<160 && !ok();i++)await new Promise(res=>setTimeout(res,15))
    assert.ok(ok(),$('notice').textContent||$('stage').textContent)
  }
  await wait(()=>+$('time').value>19)
  click('watchEnter')
  finish(page(first,last,'done'))
  await wait(()=>$('sourceTag').textContent==='분석 완료')
  assert.ok(!$('watchBroadcast').hidden)
  assert.ok(+$('time').value>=20)
  assert.equal($('watchReturn').hidden,true)
})

test('영상의 프레임 시각으로 인식 상자를 그리고 되감기 도중에는 잔상을 지운다',async t=>{
 const {win,$,click,event,done}=await render()
 t.after(done)
 const video=$('video'), canvas=$('overlay')
 let frame,tick,seeking=false,boxes=[]
 const ctx=new Proxy({
   measureText:()=>({width:20}),
   clearRect:()=>{boxes=[]},
   fillRect:(x,y,w,h)=>{ if(h>10)boxes.push([x,y,w,h]) }
 },{get:(o,k)=>o[k]??(()=>{})})
 canvas.getContext=()=>ctx
 video.play=async()=>{}
 video.requestVideoFrameCallback=f=>frame=f
 video.cancelVideoFrameCallback=f=>{if(f===frame)frame=null}
 Object.defineProperties(video,{readyState:{value:3},seeking:{get:()=>seeking}})
 win.requestAnimationFrame=f=>{tick=f;return 91}
 win.cancelAnimationFrame=()=>{tick=null}
 $('time').value=18.21
 $('time').dispatchEvent(event('input'))
 click('toggle')
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal(typeof frame,'function')
 frame(1,{mediaTime:18.217})
 video.currentTime=18.22
 tick(11)
 assert.ok(boxes.length>4)
 const observed=structuredClone(boxes)
 video.currentTime=18.243
 tick(33)
 assert.deepEqual(boxes,observed)
 assert.equal(+$('time').value,18.243)
 click('toggle')
 assert.equal(frame,null)
 seeking=true
 $('time').value=17.5
 $('time').dispatchEvent(event('input'))
 assert.deepEqual(boxes,[])
 seeking=false
 video.dispatchEvent(event('seeked'))
 assert.ok(boxes.length>4)
})

test('축구 경기 리포트 범위는 현재와 전체를 오가며 내보내기와 장면 이동을 같은 시계로 처리한다', async () => {
  const { win, $, click, done } = await render(null, null, '#demo?t=12.9&asof=1')
  try {
    const saved = {}
    let file, blob
    win.URL.createObjectURL = (b) => {
      blob = b
      return 'blob:test'
    }
    win.HTMLAnchorElement.prototype.click = function () {
      file = this.download
    }
    async function save(id) {
      file = blob = null
      click(id)
      assert.ok(file, id)
      saved[id] = file
      const reader = new win.FileReader()
      return new Promise((resolve) => {
        reader.onload = () => resolve(reader.result)
        reader.readAsText(blob)
      })
    }
    click('report')
    assert.doesNotMatch($('content').textContent, /CHLOE KELLY|CLAUDIA/)
    assert.equal($('reportNow').getAttribute('aria-pressed'), 'true')
    assert.deepEqual(
      [...$('content').querySelectorAll('.reportSave button')].map((b) => b.textContent),
      ['시간표 CSV', '선수 CSV', '계획 CSV', '리포트 HTML']
    )
    assert.doesNotMatch(await save('html'), /KELLY|CLAUDIA|data-report-time/)
    assert.doesNotMatch(await save('csv'), /KELLY|CLAUDIA/)
    assert.doesNotMatch(await save('reportPlayers'), /KELLY|CLAUDIA/)
    assert.match(await save('reportPlans'), /영상/)
    assert.notEqual(saved.reportPlans, saved.reportPlayers)
    click('reportAll')
    assert.equal($('reportAll').getAttribute('aria-pressed'), 'true')
    assert.match($('content').textContent, /CHLOE KELLY/)
    assert.match(await save('reportPlayers'), /CLAUDIA/)
    click('reportNow')
    assert.doesNotMatch($('content').textContent, /KELLY|CLAUDIA/)
    assert.equal($('asOf').checked, true)
    assert.match($('elapsed').textContent, /00:12/)
    const jump = $('content').querySelector('[data-report-time="8.3333"]')
    assert.ok(jump)
    jump.click()
    assert.equal($('dialog').open, false)
    assert.match($('elapsed').textContent, /00:08/)
  } finally {
    done()
  }
})

test('득점 수집 과정과 경기 리포트에서 전개와 전술 효과를 확인하고 공격 시작으로 돌아간다', async () => {
  const { $, click, done } = await render()
  try {
    click('trace')
    const card = $('content').querySelector('.traceCard')
    assert.match(card.textContent, /중앙 진입.*슈팅 후보.*득점 확인/s)
    assert.match(card.textContent, /골문 양쪽/)
    const start = card.querySelector('[data-attack]')
    assert.ok(start && Number(start.dataset.seek) < 8.3333)
    start.click()
    assert.equal($('score').textContent, '– : –')
    click('report')
    click('reportNow')
    assert.doesNotMatch($('reportContent').textContent, /득점 직전 전술|CHLOE KELLY/)
    click('reportAll')
    assert.match($('reportContent').textContent,/득점 직전 전술.*중앙 진입.*슈팅 후보.*득점 확인/s)
    assert.match($('reportContent').textContent,/빠르게 향했어요/)
  } finally {
    done()
  }
})

test('MS-78 · 저장 경기에서 화면 좌표와 근접 화면은 숨기고 보정된 경기장으로 복귀한다', async t => {
  const record = JSON.parse(read('demo.json'))
  const frame = time => record.frames.find(f => f.t === time)
  frame(20).map = false
  Object.assign(frame(20.5), { state: 'close', pose: null, joints: null, contact: null })
  const app = await render(record, null, '#demo?t=19.8')
  const { $, click, done } = app
  t.after(done)
  const { seek } = coachingUI(app)
  click('watchEnter')
  const ctx = $('watchScene').getContext('2d')
  ctx.createLinearGradient = ctx.createRadialGradient = () => ({ addColorStop() {} })
  const mini = $('watchMini')
  assert.ok(!mini.hidden)
  const score = $('watchScore').textContent
  for (const button of $('watchViews').querySelectorAll('button')) {
    button.click()
    for (const at of [20, 20.5]) {
      seek(at)
      assert.ok(mini.hidden && $('watchMap').hidden && $('watchMiniWait').hidden)
      assert.equal($('watchMapCaption').textContent, '')
      assert.ok(!$('watchBroadcast').hidden && !$('watchScore').hidden)
      assert.equal($('watchScore').textContent, score)
      assert.ok(!$('watchSpeech').hidden || !$('watchBrief').hidden)
    }
    seek(19.8)
    assert.ok(!mini.hidden && !$('watchMap').hidden)
    assert.equal(mini.dataset.camera, button.dataset.watchView)
    assert.equal(mini.dataset.rendering, button.dataset.watchView)
  }
})

test('일반 방송 시점에서 선수 선택과 시점 전환, 되감기, 결과 확인을 함께 사용한다', async () => {
  const { win, $, click, event, done, draws } = await render()
  const seek = (t) => {
    $('time').value = t
    $('time').dispatchEvent(event('input'))
  }
  seek(9)
  click('real')
  assert.equal($('real').getAttribute('aria-pressed'), 'true')
  assert.equal($('fieldTitle').textContent, '리얼 3D')
  assert.ok($('adjustView').disabled)
  assert.match($('mapHint').textContent, /결과 미확인/)
  const before = draws.length
  win.dispatchEvent(event('resize'))
  const repaint = draws.slice(before)
  assert.ok(repaint.some(([key]) => key === 'createRadialGradient'))
  const foot = repaint.find(([key,x,y,w,h]) => key==='ellipse' && x>20 && x<400 && y>40 && y<220 &&
    w>3 && Math.abs(h/w-.115/.39)<.001)
  assert.ok(foot)
  $('pitch').dispatchEvent(new win.MouseEvent('click', { clientX:foot[1],clientY:foot[2]-9 }))
  assert.match($('modalTitle').textContent, /선수 연결/)
  click('close')
  seek(13.3)
  assert.match($('mapHint').textContent, /득점.*1 : 0/)
  seek(12)
  assert.doesNotMatch($('mapHint').textContent, /득점/)
  for (const mode of ['flat', 'follow', 'tilt', 'real']) {
    click(mode)
    assert.equal($('real').getAttribute('aria-pressed'), String(mode === 'real'))
    assert.equal($('adjustView').disabled, mode !== 'tilt')
    assert.equal(+$('time').value,12)
  }
  done()
})
