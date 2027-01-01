// No network or browser profile. Evaluate the production ES modules against
// three DOM documents. Only browser platform APIs and media decoding are stubbed.
import { test } from 'node:test'
import { webcrypto } from 'node:crypto'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { JSDOM, VirtualConsole } from 'jsdom'
import { IDBFactory } from 'fake-indexeddb'
import { setTimeout as delay } from 'node:timers/promises'
import { web, foot, bb, read, media, snapshot, dataFile, game, moduleAt } from './fixtures.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { workspaces } from '../web/desks.mjs'
import { decode } from '../tools/compare.mjs'
import { bb as baseballAssets, foot as soccerAssets } from '../tools/sources.mjs'

const { createCanvas } = createRequire(new URL('../package.json', soccerAssets))('@napi-rs/canvas')
const practice = await decode(new URL('practice.mp4', baseballAssets), 3.5)
const kick = await decode(new URL('kick.mp4', soccerAssets), 2.9)

const sources = new Map()
sources.set(
  'court',
  (
    await build({
      entryPoints: [resolve(web, 'court-app.mjs')],
      platform: 'browser',
      bundle: true,
      write: false,
      format: 'iife'
    })
  ).outputFiles[0].text
)
for (const dir of [web, foot, bb]) {
  const result = await build({
    entryPoints: [resolve(dir, 'app.mjs')],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    plugins: [
      {
        name: 'local-import-map',
        setup(b) {
          b.onResolve(
            {
              filter:
                /^\/baseball\/(analysis|collection|recorded-clips|park-scene|park-renderer|tactics|observations|diamond-watch)\.mjs$/
            },
            (args) => ({
              path: resolve(bb, args.path.split('/').at(-1))
            })
          )
          b.onResolve({ filter: /^\/(match|pitch|pose|tactics|commentary)\.mjs$/ }, (a) => ({
            path: resolve(foot, a.path.slice(1))
          }))
        }
      }
    ]
  })
  sources.set(dir, result.outputFiles[0].text)
}

async function waitFor(fn) {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 5500) throw Error('기대했던 화면 변화가 없습니다.')
    await delay(10)
  }
}
const documentAt = (dir, url, errors, courts = false) => {
  const vc = new VirtualConsole()
  vc.on('jsdomError', (e) => errors.push(e.message))
  const dom = new JSDOM(dir === 'court' ? read(web, 'court.html') : read(dir, 'index.html'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url,
    virtualConsole: vc
  })
  const win = dom.window
  Object.assign(win, {
    Blob,
    File,
    Response,
    DecompressionStream,
    structuredClone,
    TextDecoder,
    TextEncoder,
    scrollTo: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {}
  })
  win.addEventListener('error', (e) => errors.push(e.message))
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.HTMLElement.prototype.scrollIntoView = () => {}
  win.URL.createObjectURL = () => 'blob:https://sports.test/frame'
  win.URL.revokeObjectURL = () => {}
  win.HTMLMediaElement.prototype.pause = () => {}
  win.HTMLMediaElement.prototype.load = function () {
    if (!/^\.\/court-(teamtrack|davis)\.mp4$/.test(this.src)) return
    const movie=JSON.parse(read(web,this.src.slice(2,-4)+'.json'))
    Object.defineProperty(this,'duration',{value:movie.duration,configurable:true})
    queueMicrotask(()=>this.dispatchEvent(new win.Event('loadeddata')))
  }
  // Use actual canvas glyphs for baseball's scoreboard calibration. Decode
  // the reference and kick frames locally and only supply them at their times.
  const canvases = new WeakMap()
  const proto = win.HTMLCanvasElement.prototype
  for (const attr of ['width', 'height']) {
    const property = Object.getOwnPropertyDescriptor(proto, attr)
    Object.defineProperty(proto, attr, {
      ...property,
      set(value) {
        property.set.call(this, value)
        if (canvases.has(this)) canvases.get(this)[attr] = this[attr]
      }
    })
  }
  proto.getContext = function () {
    if (canvases.has(this)) return canvases.get(this).getContext('2d')
    const bitmap = createCanvas(this.width, this.height)
    canvases.set(this, bitmap)
    const ctx = bitmap.getContext('2d')
    const draw = ctx.drawImage.bind(ctx)
    ctx.drawImage = (source, ...args) => {
      if (source instanceof win.HTMLVideoElement) {
        if (source.src === source.dataset.practice && source.currentTime === 3.5) source = practice
        else if (source.src === '/kick.mp4' && source.currentTime === 2.9) source = kick
        else return
      }
      draw(canvases.get(source) || source, ...args)
    }
    return ctx
  }
  for (const [key, value] of Object.entries({ readyState: 4, duration: 24 }))
    Object.defineProperty(win.HTMLVideoElement.prototype, key, { value })
  for (const [name, dim] of [
    ['videoWidth', 'width'],
    ['videoHeight', 'height']
  ]) {
    Object.defineProperty(win.HTMLVideoElement.prototype, name, {
      get() {
        return (this.src === '/kick.mp4' ? kick : practice)[dim]
      }
    })
  }
  // The batting drill seeks to its calibration frame and reused court videos seek back to zero.
  if (dir === bb || dir === 'court') {
    const times = new WeakMap()
    Object.defineProperty(win.HTMLVideoElement.prototype, 'currentTime', {
      get() {
        return times.get(this) ?? 0
      },
      set(value) {
        times.set(this, value)
        queueMicrotask(() => this.dispatchEvent(new win.Event('seeked')))
      }
    })
  }
  Object.defineProperty(win.HTMLVideoElement.prototype, 'src', {
    set(value) {
      this.setAttribute('src', value)
      queueMicrotask(() => this.dispatchEvent(new win.Event('loadeddata')))
    },
    get() {
      return this.getAttribute('src')
    }
  })
  Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', { value: 720 })
  Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', { value: 405 })
  win.fetch = async (path) => {
    if (/^\.\/court-(teamtrack|davis)\.json$/.test(path)) return Response.json(JSON.parse(read(web,path.slice(2))))
    if (path === '/baseball/practice.json')
      return Response.json(JSON.parse(read(bb,'../../docs/broadcast/practice.json')))
    if (path === '/studio/catalog')
      return Response.json(
        courts
          ? {
              ...snapshot,
              engines: { ...snapshot.engines, courts: true, tennis: { ready: true }, basketball: { ready: true } }
            }
          : snapshot
      )
    if (path === '/api/catalog')
      return Response.json({
        progression: courts,
        models: ['field', 'football', 'players', 'ball11'],
        poseModels: snapshot.engines.pose,
        review: snapshot.review,
        matches: []
      })
    if (path === '/api/review/record.json' && snapshot.review)
      return Response.json(JSON.parse(read(foot, 'kick.json')))
    if (path === '/kick.json' || path === '/demo.json') return Response.json(JSON.parse(read(foot, path.slice(1))))
    if (path === '/api/records/' + 'a'.repeat(20)) return Response.json(JSON.parse(read(foot, 'kick.json')))
    if (path === '/studio/games/' + 'b'.repeat(20)) return Response.json(JSON.parse(read(foot, 'kick.json')))
    throw Error('예기치 않은 요청 ' + path)
  }
  return win
}

async function studio(t, hash = '', courts = false, missing = '') {
  const errors = [],
    documents = []
  const root = documentAt(web, 'https://sports.test/' + hash, errors, courts)
  if (missing) root.document.documentElement.dataset.missingClips = missing
  const get = (id) => root.document.getElementById(id)
  let screens = 0
  t.after(async () => {
    try {
      await waitFor(() => get('records').getAttribute('aria-busy') !== 'true')
    } finally {
      documents.forEach((w) => w.close())
      root.close()
    }
    assert.deepEqual(errors, [])
  })
  root.indexedDB = new IDBFactory()
  const host = get('desks')
  const append = host.append.bind(host)
  host.append = (frame) => {
    append(frame)
    const dir = frame.src.includes('court.html') ? 'court' : frame.src.includes('baseball') ? bb : foot
    const w = documentAt(dir, frame.src, errors, courts)
    if (missing) w.document.documentElement.dataset.missingClips = missing
    documents.push(w)
    Object.defineProperty(w, 'parent', { value: root })
    Object.defineProperty(w.navigator, 'mediaDevices', {
      value: {
        getDisplayMedia() {
          screens++
          throw Error('예기치 않은 화면 요청')
        }
      }
    })
    Object.defineProperty(frame, 'contentWindow', { value: w })
    w.eval(sources.get(dir))
    queueMicrotask(() => frame.dispatchEvent(new root.Event('load')))
  }
  root.eval(sources.get(web))
  await waitFor(
    () => get('models').classList.contains('ok') && get('records').getAttribute('aria-busy') === 'false'
  )
  const act = async (test) => {
    try {
      await waitFor(test)
    } catch (e) {
      throw Error(
        [
          e.message,
          ...errors,
          get('notice').textContent,
          get('problem').textContent,
          ...documents.map(
            (w) =>
              w.document.getElementById('notice')?.textContent || w.document.getElementById('tip')?.textContent
          )
        ].join(' ')
      )
    }
  }
  const click = (selector) => root.document.querySelector(selector).click()
  return { get, root, documents, click, act, screens: () => screens }
}

test('공통 상단 메뉴로 예시를 바꾸고 종목별 표시 설정과 경기장을 따로 유지한다', async (t) => {
  const { get, root, documents, act, screens } = await studio(t, '#soccer')
  await act(() => documents.length === 1 && !get('keep').disabled)
  const s = (id) => documents[0].document.getElementById(id)
  assert.ok(documents[0].document.querySelector('header').hidden)
  assert.equal(s('library').textContent, '축구 기록 목록')
  s('kickSource').click()
  await act(() => s('kickSource').getAttribute('aria-pressed') === 'true' && !s('start').disabled)
  assert.equal(s('footZoom').hidden, false)
  const lens = s('footZoom').getContext('2d').getImageData(0, 0, 200, 130)
  assert.ok(new Set(lens.data).size > 50, '확대 화면에 원본 영상의 픽셀이 있어야 합니다.')
  s('overlayOn').click()
  s('follow').click()
  assert.equal(s('overlay').hidden, true)
  assert.equal(s('footZoom').hidden, true)
  assert.ok(
    s('pitch')
      .getContext('2d')
      .getImageData(0, 0, 720, 405)
      .data.some((x) => x)
  )
  assert.equal(s('followHint').hidden, false)
  assert.equal(+s('time').value, 2.9)
  root.location.hash = '#baseball/practice'
  await act(() => documents.length === 2 && !get('keep').disabled)
  const b = (id) => documents[1].document.getElementById(id)
  assert.ok(documents[1].document.querySelector('header').hidden)
  assert.equal(b('practice').getAttribute('aria-pressed'), 'true')
  assert.ok(b('error').hidden, b('error').textContent)
  assert.equal(b('overlayOn').checked, false)
  assert.ok(b('recognition').hidden)
  b('overlayOn').click()
  assert.ok(b('overlayOn').checked)
  b('batting').click()
  await act(() => b('batting').getAttribute('aria-pressed') === 'true' && !b('openFile').disabled)
  assert.match(b('source').textContent, /타격 예시/)
  assert.ok(!b('overlayOn').checked && b('recognition').hidden)
  root.location.hash = '#soccer'
  await act(() => get('tab-soccer').hasAttribute('aria-current'))
  assert.equal(s('overlayOn').checked, false)
  assert.equal(s('follow').getAttribute('aria-pressed'), 'true')
  assert.equal(+s('time').value, 2.9)
  s('export').click()
  assert.equal(s('modalTitle').textContent, '내보내기')
  s('close').click()
  s('library').click()
  await act(() => s('importBtn'))
  assert.equal(screens(), 0)
})

test('연결된 검토본에 직접 진입하고 연결 해제 시 다른 경기로 이동하지 않는다', async (t) => {
  snapshot.review = { home: '갈라타사라이', away: '아다나', duration: 7.2, video: true, id: 'c'.repeat(20) }
  t.after(() => {
    snapshot.review = null
  })
  const { get, documents, act } = await studio(t, '#soccer/review?t=2.9&asof=1&camera=follow')
  await act(
    () => documents[0]?.document.getElementById('home').textContent === '갈라타사라이' && !get('keep').disabled
  )
  const doc = documents[0].document
  assert.equal(+doc.getElementById('time').value, 2.9)
  assert.equal(doc.getElementById('asOf').checked, true)
  assert.equal(doc.getElementById('follow').getAttribute('aria-pressed'), 'true')
  assert.ok(!doc.getElementById('followHint').hidden)
  doc.getElementById('flat').click()
  assert.ok(doc.getElementById('followHint').hidden)
  doc.getElementById('follow').click()
  assert.ok(!doc.getElementById('followHint').hidden)
  snapshot.review = null
  await assert.rejects(documents[0].pitchlog.open({ view: 'review', t: 4 }), /연결된 전체 경기/)
  assert.equal(+doc.getElementById('time').value, 2.9)
})

test('전체 화면 흐름 · 프리킥 자세 → 야구 실측 → 축구 상태 복원 → 두 종목 보관 및 재열기', async (t) => {
  const { get, root, documents, act, click, screens } = await studio(t)
  assert.equal(get('records').childElementCount, 4)
  click('#models')
  assert.match(get('body').textContent, /RTMO-s.*MoveNet/)
  click('#close')
  click('[data-view="soccer:demo"]')
  await act(
    () => documents[0]?.document.getElementById('tacticName')?.textContent === '원투패스' && !get('keep').disabled
  )
  assert.equal(+documents[0].document.getElementById('time').value, 19.5)
  click('[data-view="soccer:kick"]')
  const soccer = documents[0]
  const s = (id) => soccer.document.getElementById(id)
  await act(() => s('home').textContent === '갈라타사라이' && !get('keep').disabled)
  assert.equal(s('asOf').checked, true)
  assert.equal(+s('time').value, 2.9)
  assert.match(s('poseNow').textContent, /오른발/)
  assert.match(s('tacticName').textContent, /수비벽/)
  click('#keep')
  await act(() => get('records').childElementCount === 5)
  root.location.hash = '#baseball/game?id=13197'
  await act(() => documents.length === 2 && !get('keep').disabled)
  const baseball = documents[1]
  const b = (id) => baseball.document.getElementById(id)
  await act(() => !b('analysisPanel').hidden)
  assert.equal(b('measuredClip').value, '9')
  assert.equal(screens(), 0)
  click('#keep')
  await act(() => get('records').childElementCount === 6)
  root.location.hash = '#soccer'
  await act(() => get('tab-soccer').hasAttribute('aria-current'))
  assert.equal(documents.length, 2)
  assert.equal(+s('time').value, 2.9)
  root.location.hash = '#home'
  await act(() => !get('home').hidden)
  click('[data-filter="baseball"]')
  assert.equal(get('records').childElementCount, 3)
  click('.row')
  await act(() => get('box').open)
  assert.match(get('body').textContent, /마리네로스.*5 – 6/)
  click('.main-action')
  await act(
    () => b('analysisSources').querySelector('[data-source="import"]').getAttribute('aria-pressed') === 'true'
  )
  assert.equal(documents.length, 2)
  assert.equal(screens(), 0)
})

test('첫 화면부터 영상과 기록을 전달하며 화면 공유 권한은 요청하지 않는다', async (t) => {
  const { root, get, act, documents, screens } = await studio(t, '#baseball/screen')
  await act(() => documents.length === 1 && !get('keep').disabled)
  const baseball = documents[0]
  const b = (id) => baseball.document.getElementById(id)
  assert.equal(b('screenIntro').hidden, false)
  const movie = new File(['fixture'], '리그.mp4', { type: 'video/mp4' })
  await baseball.diamond.open({ view: 'new', file: movie })
  assert.equal(b('source').textContent, '리그.mp4')
  assert.equal(screens(), 0)
  root.location.hash = '#soccer/new'
  await act(() => documents[1]?.document.getElementById('videoFile'))
  const f = documents[1]
  await f.pitchlog.open({ view: 'new', file: movie })
  assert.match(f.document.getElementById('fileName').textContent, /리그.mp4/)
  await f.pitchlog.open({ view: 'saved', id: 'a'.repeat(20) })
  assert.equal(f.document.getElementById('home').textContent, '갈라타사라이')
  await f.pitchlog.open({ view: 'record', file: media(foot, 'demo.json') })
  assert.equal(f.document.getElementById('home').textContent, '에버턴')
})

test('축구 기록은 같은 크기와 수정 시각이어도 내용별로 정정을 복원한다', async (t) => {
  const { documents, act, get } = await studio(t, '#soccer/new')
  await act(() => documents[0]?.pitchlog && !get('keep').disabled)
  const win = documents[0]
  Object.defineProperty(win.crypto, 'subtle', { configurable: true, value: webcrypto.subtle })
  const doc = win.document
  const file = (team, name, lastModified = 123) => {
    const match = JSON.parse(read(foot, 'kick.json'))
    match.settings.home = team
    return new File([JSON.stringify(match)], name, { type: 'application/json', lastModified })
  }
  const a = file('Team A', 'first.json')
  const b = file('Team B', 'second.json')
  assert.equal(a.size, b.size)
  const open = async (source, team) => {
    await win.pitchlog.open({ view: 'record', file: source })
    assert.equal(doc.getElementById('home').textContent, team)
    const exported = JSON.parse(await win.pitchlog.snapshot().text())
    assert.equal(exported.edits.teams?.[0] ?? exported.settings.home, team)
    return exported.edits
  }
  const rename = async (team) => {
    doc.getElementById('rename').click()
    doc.querySelector('#editor [name=home]').value = team
    doc.getElementById('editor').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }))
    await act(() => doc.getElementById('home').textContent === team)
  }
  const edits = await open(a, 'Team A')
  await rename('Local A')
  await open(b, 'Team B')
  await rename('Local B')
  await open(file('Team A', 'copy.json', 999), 'Local A')
  await open(b, 'Local B')

  // A legacy size/time key cannot prove that an edit belongs to a particular file.
  const old = 'pitchlog.1.file-' + a.size + '-' + a.lastModified
  win.localStorage.setItem(old, JSON.stringify({ ...edits, teams: ['Old', 'Away'] }))
  await open(file('Team C', 'third.json'), 'Team C')
  assert.ok(win.localStorage.getItem(old))
  Object.defineProperty(win.crypto, 'subtle', { value: undefined })
  await open(b, 'Team B')
  await rename('Changed offline')
  await open(a, 'Team A')
  Object.defineProperty(win.crypto, 'subtle', { value: webcrypto.subtle })
  Object.defineProperty(win, 'localStorage', {
    get() {
      throw new Error('저장소 접근 제한')
    }
  })
  await open(b, 'Team B')
  await rename('Not stored')
  assert.match(doc.getElementById('notice').textContent, /임시 저장이 불가능/)
  assert.equal(JSON.parse(await win.pitchlog.snapshot().text()).edits.teams[0], 'Not stored')
})

test('진행 중인 분석을 다른 파일 선택으로 중단하지 않는다', async () => {
  const dom = new JSDOM(read(web, 'index.html'), { url: 'https://sports.test/' })
  const doc = dom.window.document
  dom.window.scrollTo = () => {}
  let opens = 0
  const desks = workspaces(doc, (doc, sport) => {
    const app = {
      pause() {},
      active: () => true,
      open() {
        opens++
      }
    }
    const frame = doc.createElement('iframe')
    doc.getElementById('desks').append(frame)
    return { app, frame, sport, ready: Promise.resolve(app) }
  })
  await desks.select({ sport: 'soccer' })
  await desks.select({ sport: 'home' })
  await assert.rejects(desks.select({ sport: 'soccer', view: 'new' }), /진행 중/)
  assert.equal(opens, 0)
  assert.equal(desks.active.size, 1)
  dom.window.close()
})

async function previewFile({ root, get, act }, file, drop = false) {
  if (drop) {
    const event = new root.Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } })
    root.dispatchEvent(event)
  } else {
    const picker = get('json')
    Object.defineProperty(picker, 'files', { value: [file], configurable: true })
    picker.dispatchEvent(new root.Event('change'))
  }
  await act(() => get('box').open && get('body').querySelector('.input-actions button'))
  return get('body')
}

test('야구 복기에서 같은 밀리초의 정정을 모두 반영하고 앞 단계도 직접 열 수 있다', async (t) => {
  const desk = await studio(t)
  const { root, click, get, act, documents } = desk
  const find = (sel) => root.document.querySelector(sel)
  await previewFile(desk, dataFile(await game('marineros')))
  click('.input-actions button')
  await act(() => get('records').childElementCount === 5)
  click('.entry:first-child .see')
  await act(() => find('.replay-stamp'))
  const at = find('.simulation input')
  at.value = '848.25'
  at.dispatchEvent(new root.Event('input'))
  assert.match(find('.replay-numbers').textContent, /검토 타석\s*4|4\s*검토 타석/)
  click('.go-to')
  await act(() => documents[0]?.document.getElementById('analysisPanel')?.hidden === false && !get('keep').disabled)
  const detail = (id) => documents[0].document.getElementById(id)
  assert.match(detail('collectTotals').textContent, /직접 기록 4타석/)
  const cursor = detail('collectCursor')
  const time = detail('collectTime').textContent
  cursor.value = Number(cursor.value) - 1
  cursor.dispatchEvent(new documents[0].Event('input'))
  assert.equal(detail('collectTime').textContent, time)
  assert.match(detail('collectTotals').textContent, /직접 기록 3타석/)
  detail('collectAt').value = '848.249'
  detail('collectGo').click()
  assert.notEqual(detail('collectTime').textContent, time)
  assert.match(detail('collectTotals').textContent, /직접 기록 3타석/)
  detail('collectAt').value = '848.250'
  detail('collectGo').click()
  assert.match(detail('collectTotals').textContent, /직접 기록 4타석/)
})

test('보관함 재생에서 실측 접촉 시점을 상세 화면으로 전달한다', async (t) => {
  const { root, click, act, documents } = await studio(t)
  const get = (sel) => root.document.querySelector(sel)
  click('.entry:nth-child(3) .see')
  await act(() => get('.replay-stamp'))
  assert.match(get('.replay-stamp').textContent, /00:01.7/)
  click('.scene-search button:last-child')
  assert.match(get('.replay-stamp').textContent, /00:02.9/)
  assert.match(get('.replay-feed').textContent, /접촉 후보/)
  assert.doesNotMatch(get('.replay-feed').textContent, /슈팅/)
  click('.go-to')
  await act(() => documents[0]?.document.getElementById('time')?.value === '2.9' && !get('#keep').disabled)
  assert.equal(documents[0].document.getElementById('asOf').checked, true)
})

test('파일 분석 보관함에서 수집 순서와 전체 결과를 각각 연다', async (t) => {
  snapshot.games = [
    {
      id: 'b'.repeat(20),
      sport: 'soccer',
      title: '터미널 프리킥',
      subtitle: '후보',
      duration: 7.2,
      created: 1750000000
    }
  ]
  t.after(() => {
    delete snapshot.games
  })
  const { root, click, act, documents, screens } = await studio(t)
  const get = (sel) => root.document.querySelector(sel)
  assert.match(get('.entry:first-child').textContent, /터미널 프리킥.*파일 분석/)
  click('.entry:first-child .see')
  await act(() => get('.replay-stamp'))
  click('.scene-search button:last-child')
  assert.match(get('.replay-feed').textContent, /접촉 후보/)
  click('#close')
  click('.entry:first-child .row')
  await act(
    () => documents[0]?.document.getElementById('home').textContent === '갈라타사라이' && !get('#keep').disabled
  )
  assert.equal(screens(), 0)
})

test('야구 수집 재생에서 첫 점수로 건너뛰고 같은 시각을 상세 화면에서 연다', async (t) => {
  const { root, click, act, documents } = await studio(t)
  const get = (sel) => root.document.querySelector(sel)
  click('.entry:first-child .see')
  await act(() => get('.replay-stamp'))
  assert.doesNotMatch(get('.replay-heading').textContent, /2 – 5/)
  click('.scene-search button:last-child')
  assert.match(get('.replay-heading').textContent, /0 – 0/)
  const selected = +get('.simulation input').value
  assert.equal(selected, 223)
  click('.go-to')
  await act(
    () => documents[0]?.document.getElementById('analysisPanel')?.hidden === false && !get('#keep').disabled
  )
  const view = documents[0].document
  assert.equal(view.getElementById('measuredClip').value, '3')
  assert.match(view.getElementById('analysisPanel').textContent, /03:43/)
})

test('통합 홈에서 원투패스 계획 적용 후 보관한 경기의 계획판을 같은 팀과 시각으로 다시 연다', async (t) => {
  const { get, documents, act, click, screens, root } = await studio(t)
  click('[data-coach="A"]')
  const s = (id) => documents[0]?.document.getElementById(id)
  await act(() => s('coachBar') && !s('coachBar').hidden && !get('keep').disabled)
  assert.equal(+s('time').value, 19.8)
  assert.equal(s('coachAway').getAttribute('aria-pressed'), 'true')
  assert.match(s('coachPhase').textContent, /원투패스/)
  assert.equal(s('styleDetail').hidden, false)
  assert.equal(s('styleBest').textContent, '패스 앤 무브')
  assert.match(s('styleChecks').textContent, /T91 → T77 → T91/)
  s('tryPlan').click()
  s('planSave').click()
  assert.equal(s('coachVerdict').dataset.status, 'met')
  const saved = JSON.parse(await documents[0].pitchlog.snapshot().text())
  assert.equal(saved.edits.plans[0].at, 17.5)
  assert.equal(saved.edits.plans[0].kind, 'oneTwo')
  assert.equal(saved.edits.plans[0].side, 'A')
  click('#keep')
  await act(() => get('records').childElementCount === 5)
  root.location.hash = '#home'
  await act(() => !get('home').hidden)
  click('[data-filter=soccer]')
  click('.entry .row')
  await act(() => get('box').open && get('box').querySelector('.open-strategy'))
  assert.match(get('body').textContent, /전술 기록 1건/)
  click('.open-strategy')
  await act(() => +s('time').value === 17.5 && !get('keep').disabled)
  assert.equal(s('coachBar').hidden, false)
  assert.equal(s('coachVerdict').dataset.status, 'wait')
  assert.equal(s('coachPlanName').textContent, '원투패스')
  assert.equal(s('coachAway').getAttribute('aria-pressed'), 'true')
  assert.equal(screens(), 0)
})

test('축구 수집 재생과 전술판은 같은 미디어 시각을 사용하고 이후 판독은 숨긴다', async (t) => {
  const { get, documents, act, click, screens } = await studio(t)
  click('[data-filter=soccer]')
  click('.entry:first-child .see')
  await act(() => get('body').querySelector('.simulation .open-strategy'))
  const time = get('body').querySelector('.simulation input[type=range]')
  time.value = '19.5'
  time.dispatchEvent(new time.ownerDocument.defaultView.Event('input'))
  click('.simulation .open-strategy')
  const s = (id) => documents[0]?.document.getElementById(id)
  await act(() => s('coachBar') && !s('coachBar').hidden && !get('keep').disabled)
  assert.equal(s('asOf').checked, true)
  assert.equal(+s('time').value, 19.5)
  assert.doesNotMatch(s('coachPhase').textContent, /원투패스/)
  assert.equal(screens(), 0)
})

test('축구 전술 계획판 바로가기에서 팀과 판독 시점이 전달된다', async (t) => {
  const { get, documents, act, screens } = await studio(t, '#soccer/demo?t=19.8&coach=1&team=A')
  const s = (id) => documents[0]?.document.getElementById(id)
  await act(() => s('coachBar') && !s('coachBar').hidden && !get('keep').disabled)
  assert.equal(s('coachAway').getAttribute('aria-pressed'), 'true')
  assert.match(s('coachPhase').textContent, /원투패스/)
  assert.equal(screens(), 0)
})

test('전술 비교 링크는 별도 녹화 없이 현재 시점의 후보와 도감을 바로 연다', async (t) => {
  const { get, documents, act, screens } = await studio(t, '#soccer/demo?t=19.8&compare=1&team=A&asof=1')
  const s = (id) => documents[0]?.document.getElementById(id)
  await act(() => s('styleDetail') && !s('styleDetail').hidden && !get('keep').disabled)
  assert.equal(s('styleBest').textContent, '패스 앤 무브')
  assert.match(s('styleBasis').textContent, /8\.9m/)
  s('styleList').querySelector('[data-style=tiki]').click()
  assert.equal(s('styleTitle').textContent, '티키타카')
  s('styleReview').click()
  assert.match(s('styleOverview').textContent, /패스 앤 무브 1장면/)
  assert.equal(s('reviewEvents').querySelectorAll('[data-coach-jump]').length, 1)
  assert.equal(screens(), 0)
})

test('통합 기록실에서 코트 예시를 직접 열고 검토한 후보를 보관해 원본 없이 다시 읽는다', async (t) => {
  const { get, root, documents, act, click, screens } = await studio(t, '', true)
  assert.equal(get('tab-basketball').hidden, false)
  click('[data-view="basketball:demo"]')
  await act(() => documents[0]?.courtDesk && !get('keep').disabled)
  const h = (id) => documents[0].document.getElementById(id)
  assert.equal(h('timebar').valueAsNumber, 4.15)
  assert.match(h('heading').textContent, /농구/)
  h('accept').click()
  click('#keep')
  await act(() => !get('box').open && get('notice').textContent.includes('보관했습니다'))
  root.location.hash = '#home'
  await act(() => !get('home').hidden)
  click('[data-filter=basketball]')
  assert.equal(get('records').children.length, 8)
  assert.equal([...get('records').children].filter(q=>q.textContent.includes('실경기 영상')).length,1)
  assert.equal([...get('records').children].filter(q=>q.textContent.includes('실경기 예시')).length,5)
  click('.entry:first-child .see')
  await act(() => !get('desks').hidden && !get('keep').disabled)
  assert.equal(h('timebar').valueAsNumber, 0)
  h('endReview').click()
  assert.match(h('panelBottom').textContent, /확인 1/)
  root.location.hash = '#tennis/demo?match=doubles&t=6.4&team=B'
  await act(() => documents[1]?.courtDesk && !get('keep').disabled)
  const p = (id) => documents[1].document.getElementById(id)
  assert.equal(p('teamB').getAttribute('aria-pressed'), 'true')
  assert.match(p('sourceTag').textContent, /복식/)
  assert.equal(p('timebar').valueAsNumber, 6.4)
  root.location.hash = '#soccer/demo?t=19.8&team=A&lens=1'
  await act(
    () =>
      documents[2]?.document.getElementById('lensHeadline')?.textContent.includes('T77') && !get('keep').disabled
  )
  root.location.hash = '#soccer/transition'
  await act(
    () =>
      documents[2]?.document.getElementById('transitionResult')?.textContent.includes('상대 소유') &&
      !get('keep').disabled
  )
  root.location.hash = '#soccer/wings'
  await act(
    () =>
      documents[2]?.document.getElementById('runList')?.querySelectorAll('[data-run]').length === 3 &&
      !get('keep').disabled
  )
  const wide = documents[2].document
  assert.equal(wide.getElementById('runsPanel').hidden, false)
  assert.equal(wide.getElementById('time').valueAsNumber, 22)
  wide.querySelector('[data-run="1"]').click()
  assert.match(wide.getElementById('runTitle').textContent, /언더래핑/)
  assert.equal(screens(), 0)
})

test('처음 연 보관함은 예시가 준비돼도 늦은 로컬 목록의 표시까지 읽기 상태를 유지한다', async (t) => {
  const errors = []
  const w = documentAt(web, 'https://sports.test/', errors)
  const get = (id) => w.document.getElementById(id)
  const request = {}
  const listing = {}
  w.indexedDB = { open: () => request }
  t.after(() => {
    w.close()
    assert.deepEqual(errors, [])
  })
  w.eval(sources.get(web))
  await waitFor(() => get('models').classList.contains('ok') && request.onsuccess)
  assert.equal(get('records').getAttribute('aria-busy'), 'true')
  assert.equal(get('records').childElementCount, 4)
  request.result = { transaction: () => ({ objectStore: () => ({ getAll: () => listing }) }) }
  request.onsuccess()
  await waitFor(() => listing.onsuccess)
  assert.equal(get('records').getAttribute('aria-busy'), 'true')
  listing.result = [{ sport: 'soccer', title: '나중에 도착한 경기', duration: 55, id: 'local-test' }]
  listing.onsuccess()
  await waitFor(() => get('records').getAttribute('aria-busy') === 'false')
  assert.match(get('records').textContent, /나중에 도착한 경기/)
  assert.ok(get('problem').hidden)
})

test('관전 링크로 열린 중계에서 해설을 읽고 홈에 돌아오면 분석 화면의 시각을 유지한다', async t => {
  const { root, documents, act, get } = await studio(t, '#soccer/demo?t=19.8&watch=1', true)
  await act(() => documents[0]?.document.getElementById('time').value === '19.8' && !get('keep').disabled)
  const child = documents[0].document
  const player = child.getElementById('player')
  assert.ok(player.classList.contains('sv-watching'))
  assert.match(child.getElementById('watchComment').textContent, /돌려받|패스/)
  assert.equal(child.getElementById('watchPhase').textContent, '원투패스')
  root.location.hash = '#home'
  await act(() => !get('home').hidden)
  assert.equal(player.classList.contains('sv-watching'), false)
  root.location.hash = '#soccer'
  await act(() => !get('desks').hidden && !get('keep').disabled)
  assert.equal(child.getElementById('time').value, '19.8')
  assert.ok(!child.getElementById('watchDesk').hidden)
})

test('야구 타석 실습 관전 링크 · 실제 동작과 가상 자막을 구별하고 앞으로 돌려 본 점수를 지운다', async t => {
  const { documents, act, get } = await studio(t, '#baseball/practice?t=6.35&watch=1', true)
  await act(() => documents.length === 1 && !get('keep').disabled)
  const b = id => documents[0].document.getElementById(id)
  assert.equal(b('video').currentTime,6.35)
  assert.ok(!b('watchBroadcast').hidden)
  assert.match(b('watchTags').textContent,/가상/)
  assert.match(b('watchPhase').textContent,/출발/)
  assert.equal(b('watchScore').textContent, '2 : 2')
  assert.match(b('watchPulse').textContent,/9회말.*1볼.*2스트라이크.*2아웃.*2루/)
  const status=b('watchPulse')
  assert.equal(status.querySelectorAll('[data-base="2"][data-lit="yes"]').length,1)
  assert.equal(status.querySelectorAll('[data-base="1"][data-lit="yes"]').length,0)
  assert.equal(status.querySelectorAll('[data-count="B"] [data-lit="yes"]').length,1)
  assert.equal(status.querySelectorAll('[data-count="S"] [data-lit="yes"]').length,2)
  assert.equal(status.querySelectorAll('[data-count="O"] [data-lit="yes"]').length,2)
  b('video').currentTime = 9
  await act(() => b('watchScore').textContent === '2 : 4')
  assert.equal(status.querySelectorAll('[data-base][data-lit="yes"]').length,0)
  b('video').currentTime = 3.2
  await act(() => b('watchScore').textContent === '2 : 2')
  assert.doesNotMatch(b('watchBroadcast').textContent,/스윙 후 타자 출발/)
  b('watchLeave').click()
  assert.equal(b('video').currentTime, 3.2)
  assert.ok(!b('watchDesk').hidden)
})

test('MS-58 연습 영상이 없어도 홈에서 1루 경합의 실제 좌표로 바로 진입한다', async t => {
  const { root, documents, act, get } = await studio(t, '#home', false, 'practice')
  const link = get('examples').querySelector('a[href^="#baseball/game"]')
  assert.match(link.textContent, /1루 경합/)
  assert.equal(link.hash, '#baseball/game?id=13125&watch=1&t=6004.85')
  root.location.hash = link.hash
  await act(() => get('watchPhase')?.textContent)
  assert.equal(documents.length, 0)
  assert.equal(get('watchBroadcast').hidden, false)
  assert.equal(+root.document.querySelector('.watch-seek').value, 6004.85)
  assert.match(get('watchPhase').textContent, /투구와 스윙/)
  assert.equal(get('watchMap').hidden, false)
})

test('홈의 네 영상 예시가 종목별 장면에 멈추고 돌아가면 관전 화면을 빠져나온다', async t => {
  const { root, documents, act, get } = await studio(t, '#home', true)
  await act(() => root.document.body.classList.contains('courts'))
  const bySport = [...root.document.querySelectorAll('.watch-videos a:not([hidden])')]
  assert.equal(bySport.length, 4)
  const expected = {soccer:/원투패스/, baseball:/출발/, basketball:'teamtrack', tennis:'davis'}
  for (const [i,a] of bySport.entries()) {
    const sport = a.hash.slice(1).split('/')[0]
    assert.ok(expected[sport])
    root.location.hash = a.hash
    await act(() => documents[i]?.document.querySelector('.sv-watching') && !get('keep').disabled)
    const child = documents[i].document
    if (typeof expected[sport] === 'string') {
      assert.equal(child.querySelector('#video').getAttribute('src'),'./court-'+expected[sport]+'.mp4')
      assert.equal(child.querySelector('#videoHome').hidden,false)
      assert.match(child.querySelector('#sourceTag').textContent,/실경기 영상/)
      assert.ok(child.querySelector('#watchPhase').textContent)
      assert.equal(child.querySelector('#watchBroadcast').hidden,false)
    } else {
      assert.match(child.querySelector('#watchPhase').textContent, expected[sport])
      assert.ok(!child.querySelector('#watchSpeech').hidden)
    }
    root.location.hash = '#home'
    await act(() => !get('home').hidden)
    assert.equal(child.querySelector('.sv-watching'),null)
  }
})

test('원투패스 근거를 열면 해당 선수만 사진 위에 짚고, 제안 경로와 추적 번호를 구분한다', async t=>{
  const {documents,act,get}=await studio(t,'#soccer/demo?t=19.8&watch=1',true)
  await act(()=>documents[0]?.document.getElementById('time').value==='19.8'&&!get('keep').disabled)
  const doc=documents[0].document
  const $=id=>doc.getElementById(id)
  $('watchBroadcast').getBoundingClientRect=()=>({left:0,top:0,width:1440,height:820})
  $('image').getBoundingClientRect=()=>({left:80,top:50,width:1280,height:720})
  assert.ok($('watchMarks')?.hidden)
  $('watchWhy').click()
  assert.ok(!$('watchMarks').hidden)
  assert.match($('watchMarks').textContent,/T91/)
  assert.match($('watchMarks').textContent,/T77/)
  assert.match($('watchMarks').textContent,/T81/)
  assert.match($('watchFacts').textContent,/추적 번호/)
  assert.match($('watchFacts').textContent,/동료에게.*다시 받/)
  const pins=$('watchPinKey')
  assert.match(pins.textContent,/받은 선수.*T77|보낸 선수.*T77/)
  assert.match(pins.textContent,/T91/)
  assert.match(pins.textContent,/패스 후보.*T81/)
  const players=pins.querySelectorAll(':scope > [data-kind]')
  assert.equal(players.length,3)
  const receiver=[...players].find(p=>p.textContent.includes('T91'))
  assert.equal(receiver.tagName,'BUTTON')
  receiver.click()
  assert.equal(receiver.getAttribute('aria-pressed'),'true')
  assert.match(pins.textContent,/상대 T75.*6\.7.*4\.7m/)
  assert.equal(+$('time').value,19.8)
  assert.ok(!$('watchMotion').hidden)
  const slider=$('watchMotionAt')
  assert.ok(+slider.max>=10)
  slider.value='0'
  slider.dispatchEvent(new documents[0].Event('input'))
  assert.equal(+$('time').value,19.8)
  assert.ok($('watchMarks').hidden,'과거 움직임을 보는 동안 원본에 위치를 덧씌우지 않음')
  slider.value=slider.max
  slider.dispatchEvent(new documents[0].Event('input'))
  assert.ok(!$('watchMarks').hidden)
  assert.match(pins.textContent,/상대 T75.*6\.7.*4\.7m/)
  const candidate=$('watchMarks').querySelector('[data-kind="option"]')
  assert.match(candidate.textContent,/후보/)
  assert.equal(Math.round(parseFloat(candidate.style.left)),675)
  assert.equal(Math.round(parseFloat(candidate.style.top)),361)
  $('watchWhy').click()
  assert.ok($('watchMarks').hidden)
  $('watchWhy').click()
  $('watchClean').click()
  assert.ok($('watchMarks').hidden)
  $('watchClean').click()
  $('watchWhy').click()
  $('watchAgain').click()
  assert.doesNotMatch($('watchMarks').textContent,/T81/)
})

test('원본 없는 야구 경기 링크는 해당 시각 좌표 관전으로 열고 닫으면 보관함으로 돌아간다', async (t) => {
  const { root, documents, act, get, click, screens } = await studio(t, '#baseball/game?id=13125&t=223&watch=1', true)
  await act(() => Boolean(get('watchBroadcast')) || documents.length > 0)
  assert.equal(documents.length, 0, '연결된 영상이 없는 분석 입력으로 이동하면 안 됩니다')
  assert.ok(get('box').open)
  assert.equal(get('watchBroadcast').hidden, false)
  assert.match(root.document.querySelector('.replay-heading').textContent, /게레로스/)
  assert.equal(+root.document.querySelector('.simulation input').value, 223)
  assert.equal(get('watchClock').textContent, '03:43')
  assert.equal(get('watchScore').textContent, '0 : 0')
  assert.equal(root.document.querySelector('.evidence-movie').hidden, true)
  assert.ok(root.document.querySelector('.evidence-board'))
  assert.doesNotMatch(get('watchBroadcast').textContent, /2 : 5/)
  click('#watchLeave')
  assert.equal(get('watchDesk').hidden, false)
  click('#close')
  await act(() => root.location.hash === '#home')
  assert.ok(!root.document.documentElement.classList.contains('sv-in-watch'))
  assert.equal(screens(), 0)
})

test('실제 야구 경기의 만루 풀카운트에서 주의점과 유리한 점을 확인하고 투구 전으로 돌아간다', async t=>{
  const {get,click,act,root}=await studio(t,'#baseball/game?id=13125&t=4667.5&watch=1',true)
  await act(()=>get('watchPhase')?.textContent)
  assert.match(get('watchPhase').textContent,/풀카운트/)
  assert.match(get('watchComment').textContent,/풀카운트/)
  click('#watchWhy')
  assert.match(get('watchFacts').textContent,/밀어내기/)
  assert.match(get('watchComment').textContent,/커터.*4번 연속/)
  const pitches=get('watchProofContent').querySelectorAll('.sv-pitch-list button')
  assert.equal(pitches.length,5)
  assert.match(pitches[0].textContent,/슬라이더.*130.*0-0.*1-0/)
  assert.match(pitches[4].textContent,/커터.*145.*3-1.*3-2/)
  assert.match(pitches[4].title,/90 mph/)
  assert.ok(!get('watchMotion').hidden)
  assert.match(get('watchStillLabel').textContent,/투구/)
  assert.ok(+get('watchMotionAt').max>3)
  assert.match(get('watchFacts').textContent,/3볼 1스트라이크 → 3볼 2스트라이크/)
  click('#watchAgain')
  assert.equal(+root.document.querySelector('.watch-seek').value,4661.833)
  assert.doesNotMatch(get('watchComment').textContent,/풀카운트/)
})

test('기본 모드에서 투구별 구종, 구속과 볼카운트를 보고 같은 시각으로 이동한다',async t=>{
  const {get,click,act,root}=await studio(t,'#baseball/game?id=13125&t=4667.5&watch=1',true)
  await act(()=>get('watchPhase')?.textContent)
  click('#watchLeave')
  assert.ok(!get('watchDesk').hidden)
  const flow=get('watchDeskFlow')
  assert.equal(flow.hidden,false)
  assert.match(flow.textContent,/커터 4구 연속.*Karlo Seijas.*Renato Núñez/)
  const pitches=flow.querySelectorAll('.sv-pitch-list button')
  assert.equal(pitches.length,5)
  assert.match(pitches[3].getAttribute('aria-label'),/커터.*138.*86 mph.*2-1.*3-1/)
  click('#watchDeskFlow .sv-pitch-list button:nth-child(4)')
  assert.equal(+root.document.querySelector('.watch-seek').value,4641.4)
  assert.equal(flow.hidden,true)
  assert.doesNotMatch(get('watchDesk').textContent,/커터 4구 연속/)
})

test('가린 기록은 저장하기 전에 점수와 득점 시각을 숨기고 이 경기만 공개할 수 있다', async (t) => {
  const desk = await studio(t)
  const { get, click, act } = desk
  const file = media(foot, 'demo.json')
  click('#hideResults')
  const body = await previewFile(desk, file)
  const spoilers = /4\s*[:–]\s*0|00:13\.2|골 후보|주요 관측 시각/
  assert.doesNotMatch(body.innerHTML, spoilers)
  assert.equal(body.querySelector('ol, time, .summary'), null)
  click('.reveal-result')
  await act(() => body.querySelector('.summary'))
  assert.match(body.textContent, /4 – 0/)
  assert.match(body.textContent, /00:13\.2/)
  assert.equal(get('hideResults').getAttribute('aria-pressed'), 'true')
  click('#close')
  await previewFile(desk, file, true)
  assert.doesNotMatch(body.innerHTML, spoilers)
  click('.input-actions button')
  await act(() => !get('box').open && get('records').childElementCount === 5)
  assert.doesNotMatch(get('records').firstChild.innerHTML, spoilers)
  click('#hideResults')
  await previewFile(desk, file)
  assert.match(body.textContent, /4 – 0/)
  assert.ok(body.querySelector('ol time'))
})

test('가린 기록을 끌어 놓고 저장 없이 축구를 처음부터 관전한다', async (t) => {
  const desk = await studio(t)
  const { get, click, act, documents } = desk
  click('#hideResults')
  const body = await previewFile(desk, media(foot, 'demo.json'), true)
  assert.doesNotMatch(body.innerHTML, /4 – 0|00:13\.2|골 후보/)
  click('.watch-from-start')
  const field = (id) => documents[0]?.document.getElementById(id)
  await act(() => field('watchBroadcast') && !field('watchBroadcast').hidden && !get('keep').disabled)
  assert.equal(+field('time').value, 0)
  assert.ok(field('asOf').checked)
  assert.equal(get('records').childElementCount, 4)
  assert.doesNotMatch(field('watchBroadcast').textContent, /4\s*[:–]\s*0/)
})

test('가린 야구 파일은 선택한 경기의 첫 시각에서 관전을 시작한다', async (t) => {
  const desk = await studio(t)
  const { get, click, act, root } = desk
  click('#hideResults')
  const recording = await game('marineros')
  const body = await previewFile(desk, dataFile(recording))
  assert.doesNotMatch(body.innerHTML, /5 – 6|종료 자막|주요 관측 시각/)
  click('.watch-from-start')
  await act(() => get('watchBroadcast') && !get('watchBroadcast').hidden)
  const bar = root.document.querySelector('.simulation input')
  assert.equal(+bar.value, 0)
  assert.equal(+bar.max, recording.sourceMs / 1000)
  assert.doesNotMatch(get('watchBroadcast').textContent, /5\s*[:–]\s*6/)
})

test('가린 참고 경기표는 시각을 만들지 않고 저장과 개별 공개만 허용한다', async (t) => {
  const desk = await studio(t)
  const { ks5 } = await moduleAt(bb, 'ks5.mjs')
  desk.click('#hideResults')
  const body = await previewFile(desk, dataFile(ks5))
  assert.doesNotMatch(body.innerHTML, /참고 경기표|타석 기록|주요 관측 시각/)
  assert.match(body.textContent, /보관함에 저장/)
  assert.equal(body.querySelector('.watch-from-start'), null)
  desk.click('.reveal-result')
  await desk.act(() => body.querySelector('.summary'))
  assert.match(body.textContent, /참고 경기표/)
})

for (const sport of ['basketball', 'tennis'])
  test('가린 코트 기록에서 후보 요약 없이 처음부터 관전한다 · ' + sport, async (t) => {
    const desk = await studio(t, '#home', true)
    const { get, click, act, documents } = desk
    click('#hideResults')
    const body = await previewFile(desk, dataFile(courtDemo(sport)), true)
    assert.doesNotMatch(body.innerHTML, /주요 관측 시각|후보|정정|전술 계획판/)
    click('.watch-from-start')
    const field = (id) => documents[0]?.document.getElementById(id)
    await act(() => field('watchBroadcast') && !field('watchBroadcast').hidden && !get('keep').disabled)
    assert.equal(field('watchClock').textContent, '00:00')
    assert.equal(get('hideResults').getAttribute('aria-pressed'), 'true')
  })

test('결과 가리기에서 보관함 설명과 결과를 접고 전술 예시도 처음부터 전체창으로 연다',async t=>{
  const {root,get,click,act,documents}=await studio(t,'#home',true)
  const list=get('records')
  assert.match(list.textContent,/끝내기/)
  assert.equal(list.querySelectorAll('.watch-entry').length,16)
  click('#hideResults')
  assert.equal(get('hideResults').getAttribute('aria-pressed'),'true')
  assert.doesNotMatch(list.textContent,/끝내기|득점|수집 재생/)
  click('[data-filter="basketball"]')
  assert.equal(list.querySelectorAll('.row').length,7)
  assert.doesNotMatch(list.textContent,/속공|스크린에서 골밑까지|사이드라인|이동 뒤 선택|달라진 빈자리/)
  assert.doesNotMatch(list.querySelector('.entry:last-child .watch-entry').getAttribute('aria-label'),/골밑/)
  click('.entry .row')
  await act(()=>documents[0]?.document.getElementById('watchDesk')?.hidden && !get('keep').disabled)
  const doc=documents[0].document
  assert.ok(!doc.getElementById('watchBroadcast').hidden)
  assert.equal(doc.getElementById('watchClock').textContent,'00:00')
  assert.doesNotMatch(doc.getElementById('watchBroadcast').textContent,/킥아웃/)
  root.location.hash='#home'
  await act(()=>!get('home').hidden)
  assert.equal(get('hideResults').getAttribute('aria-pressed'),'true')
  click('#hideResults')
  assert.equal(get('hideResults').getAttribute('aria-pressed'),'false')
  assert.ok(list.querySelector('.see'))
})

test('연결한 중계의 시작부터 관전하면 첫 골 직전으로 이동하지 않는다',async t=>{
  snapshot.review={home:'갈라타사라이',away:'아다나',duration:7.2,video:true,id:'c'.repeat(20)}
  t.after(()=>{snapshot.review=null})
  const {get,documents,act,click}=await studio(t,'#home',true)
  assert.ok(get('records').querySelector('.watch-entry'))
  click('.entry:first-child .watch-entry')
  await act(()=>documents[0]?.document.querySelector('.sv-watching') && !get('keep').disabled)
  const doc=documents[0].document
  assert.equal(doc.getElementById('home').textContent,'갈라타사라이')
  assert.equal(Number(doc.getElementById('time').value),0)
  assert.equal(doc.getElementById('asOf').checked,true)
  assert.ok(!get('desks').querySelector('[data-preparing-watch]'))
})

test('관전 링크를 준비하는 동안 초기 예시 점수와 다른 경기 화면을 가린다',async t=>{
 const dom=new JSDOM('<body><div id="home"></div><div id="desks"></div><button id="keep"></button></body>')
 t.after(()=>dom.window.close())
 const doc=dom.window.document
 dom.window.scrollTo=()=>{}
 let finish
 const frame=doc.createElement('iframe')
 const api={active:()=>false,pause(){},open:()=>new Promise(resolve=>{finish=resolve}),watch(){}}
 const d=workspaces(doc,()=>{doc.getElementById('desks').append(frame);return {frame,app:api,ready:Promise.resolve(api)}})
 const pending=d.select({sport:'soccer',view:'demo',watch:true})
 await waitFor(()=>finish)
 assert.ok(frame.hasAttribute('data-preparing-watch'))
 await d.select({sport:'home'})
 finish()
 await pending
 assert.ok(!frame.hasAttribute('data-preparing-watch'))
 assert.ok(frame.hidden)
})

test('보관한 축구 기록을 관전하면 수집 원본과 구분해 저장한 전술 계획을 계획 시점부터 적용한다',async t=>{
 const {get,root,click,act,documents}=await studio(t)
 click('[data-coach="A"]')
 const s=id=>documents[0]?.document.getElementById(id)
 await act(()=>s('coachBar') && !s('coachBar').hidden && !get('keep').disabled)
 s('tryPlan').click()
 s('planSave').click()
 click('#keep')
 await act(()=>get('records').childElementCount===5)
 root.location.hash='#home'
 await act(()=>!get('home').hidden)
 click('#hideResults')
 assert.doesNotMatch(get('records').textContent,/4\s*[:–]\s*0/)
 click('.entry .watch-entry')
 await act(()=>get('watchBroadcast') || !s('watchBroadcast').hidden)
 assert.equal(get('box').open,false)
 assert.ok(!s('watchBroadcast').hidden)
 assert.ok(s('asOf').checked)
 assert.equal(+s('time').value,0)
 assert.doesNotMatch(s('watchBroadcast').textContent,/내 계획/)
 s('time').value=19.8
 s('time').dispatchEvent(new documents[0].Event('input'))
 assert.match(s('watchDesk').textContent,/내 계획/)
 assert.equal(JSON.parse(await documents[0].pitchlog.snapshot().text()).edits.plans.length,1)
})

test('중계 창 연결과 기록원용 중계 분석 설정은 권한 요청 없이 전체창 관전 시작 여부를 구분한다', async t=>{
  const { root, documents, act, get, click, screens }=await studio(t,'#home',true)
  await act(()=>root.document.body.classList.contains('courts'))
  for (const [i,sport] of ['soccer','baseball','basketball','tennis'].entries()) {
    assert.match(get('liveGuide').textContent, /OTT나 YouTube가 재생 중인 탭 또는 창을 직접 선택/)
    click('[data-watch="' + sport + ':live"]')
    await act(()=>documents[i]?.document.getElementById('watchAtStart')?.checked)
    const d=documents[i].document
    assert.ok(!get('box').open)
    assert.equal(d.querySelector('.sv-watching'),null)
    assert.equal(screens(),0)
    assert.ok(!d.querySelector('#watchBroadcast:not([hidden])'))
    if(sport==='soccer')d.querySelector('#close').click()
    root.location.hash='#home'
    await act(()=>!get('home').hidden)
    const tools = '[data-drop="' + sport + '"] .card-more'
    click(tools)
    assert.equal(root.document.querySelector(tools).getAttribute('aria-expanded'), 'true')
    click('[data-view="'+sport+':screen"]')
    await act(()=>d.querySelector('#watchAtStart')?.checked===false && get('home').hidden)
    assert.equal(screens(),0)
    if(sport==='soccer')d.querySelector('#close').click()
    root.location.hash='#home'
    await act(()=>!get('home').hidden)
  }
})

test('실경기 장면 주소는 선택한 순간에서 시작하고 결과 가리기로 고르면 같은 장면의 처음부터 본다',async t=>{
  const {root,get,click,act,documents}=await studio(t,'#basketball/scene?id=closeout&watch=1',true)
  const el=id=>documents[0]?.document.getElementById(id)
  await act(()=>el('watchComment')?.textContent?.includes('3.5m') && !get('keep').disabled)
  assert.equal(el('watchDesk').hidden,true)
  assert.equal(el('timebar').valueAsNumber,6)
  el('watchLeave').click()
  assert.match(el('sourceTag').textContent,/경기 좌표/)
  assert.match(el('sceneOrigin').textContent,/SkillCorner/)
  root.location.hash='#home'
  await act(()=>!get('home').hidden)
  click('#hideResults')
  click('[data-filter="basketball"]')
  click('.entry:nth-child(2) .row')
  await act(()=>!get('desks').hidden && el('watchDesk')?.hidden && !get('keep').disabled)
  assert.equal(el('timebar').valueAsNumber,0)
  assert.equal(el('watchClock').textContent,'00:00')
  assert.doesNotMatch(el('watchBroadcast').textContent,/3\.5m|수비도 바로 옆/)
})

for (const [sport, view, t, camera, team] of [
  ['baseball', 'practice', 6.2, 'tilt', 'home'],
  ['basketball', 'video', 4.1, 'follow', 'B'],
  ['tennis', 'demo', 6.4, 'flat', 'A']
])
  test(sport + ' · 계획판 바로가기에서 자료, 시각과 시점을 하나로 유지한다', async (tctx) => {
    const { documents, act, screens, get } = await studio(
      tctx,
      '#' + sport + '/' + view + '?tab=edit&camera=' + camera + '&team=' + team + '&t=' + t,
      true
    )
    const id = (name) => documents[0]?.document.getElementById(name)
    await act(
      () =>
        id('coachToggle') && !get('keep').disabled && documents[0]?.document.querySelector('[data-coach="edit"]')
    )
    const doc = documents[0].document
    assert.equal(id('coachToggle').getAttribute('aria-expanded'), 'true')
    assert.equal(doc.querySelector('[data-coach="edit"]').getAttribute('aria-pressed'), 'true')
    if (sport === 'baseball') {
      assert.equal(+id('coachSeek').value, 6200)
      assert.equal(id('coachPark').dataset.camera, 'all')
      assert.equal(id('coachSides').querySelector('[aria-pressed=true]').dataset.side, 'home')
    } else {
      assert.ok(Math.abs(id('timebar').valueAsNumber - t) < 0.1)
      assert.equal(id(camera).getAttribute('aria-pressed'), 'true')
      assert.equal(id('team' + team).getAttribute('aria-pressed'), 'true')
    }
    id('report').click()
    assert.ok(id('matchReport').open)
    assert.equal(screens(), 0)
  })

test('보관함 야구 타임라인의 선택 시점을 전술 계획판에서 연다', async (t) => {
  const { root, click, act, documents } = await studio(t)
  const get = (sel) => root.document.querySelector(sel)
  click('.entry:first-child .see')
  await act(() => get('.replay-stamp'))
  click('.scene-search button:last-child')
  const ms = Number(get('.simulation input').value) * 1000
  assert.equal(get('.simulation .open-strategy').hidden, false)
  click('.simulation .open-strategy')
  await act(
    () => documents[0]?.document.getElementById('coachWorkspace')?.hidden === false && !get('#keep').disabled
  )
  assert.equal(+documents[0].document.getElementById('coachSeek').value, ms)
  assert.ok(documents[0].document.getElementById('coachVideo').hidden)
})

test('네 종목 카드에 전술 계획판이 있고 영상에서 설계가 열린다', async (t) => {
  const { root, click, act, documents, get, screens } = await studio(t, '', true)
  const buttons = [...root.document.querySelectorAll('.sports .plan-example')]
  assert.equal(buttons.length, 4)
  for (const [i, sport] of ['baseball', 'basketball', 'tennis'].entries()) {
    const selector = '[data-drop="' + sport + '"] .plan-example'
    assert.equal(root.document.querySelector(selector).hidden, false)
    click(selector)
    const field = (id) => documents[i]?.document.getElementById(id)
    await act(() => field('coachToggle')?.getAttribute('aria-expanded') === 'true' && !get('keep').disabled)
    assert.equal(documents[i].document.querySelector('[data-coach="edit"]').getAttribute('aria-pressed'), 'true')
    if (i) {
      assert.equal(field('movieExample').getAttribute('aria-pressed'), 'true')
      assert.equal(+field('timebar').value, i === 1 ? 15.6 : 11.3)
      assert.equal(field(i === 1 ? 'teamB' : 'teamA').getAttribute('aria-pressed'), 'true')
      assert.equal(field('placeTeam').disabled, false)
      field('placeTeam').click()
      assert.equal(field('targetPlayer').options.length, i === 1 ? 5 : 2)
      field('planCancel').click()
    }
    root.location.hash = '#home'
    await act(() => !get('home').hidden)
  }
  assert.equal(screens(), 0)
})

for (const sport of ['baseball', 'basketball', 'tennis'])
  test(sport + ' · 보관한 배치를 계획판에서 다시 열면 같은 팀과 시각에 수정할 수 있다', async (t) => {
    const { get, root, documents, click, act, screens } = await studio(t, '', true)
    const n = get('records').childElementCount
    click('[data-drop="' + sport + '"] .plan-example')
    const el = (id) => documents[0]?.document.getElementById(id)
    await act(() => el('coachToggle')?.getAttribute('aria-expanded') === 'true' && !get('keep').disabled)
    const side = sport === 'baseball' ? 'home' : sport === 'basketball' ? 'B' : 'A'
    const active = () =>
      sport === 'baseball' ? el('coachSides').querySelector('[data-side="home"]') : el('team' + side)
    if (sport === 'baseball') active().click()
    const clock = () => (sport === 'baseball' ? +el('coachSeek').value / 1000 : el('timebar').valueAsNumber)
    const started = clock()
    el('placeTeam').click()
    assert.ok(el('planDialog').open)
    const note = '격차 줄이고 자리 지키기 · ' + sport
    if (sport === 'baseball') {
      el('defensePreset').value = 'in'
      el('defensePreset').dispatchEvent(new documents[0].Event('change'))
    } else el('holdPlayer').click()
    el('planNote').value = note
    el('planSave').click()
    if (sport === 'baseball') el('applyPlan').click()
    click('#keep')
    await act(() => get('records').childElementCount === n + 1)
    el('coachToggle').click()
    root.location.hash = '#home'
    await act(() => !get('home').hidden)
    click('[data-filter="' + sport + '"]')
    click('.entry .row')
    await act(() => get('box').open && get('box').querySelector('.open-strategy'))
    assert.match(get('body').textContent, /전술 기록/)
    click('.open-strategy')
    await act(() => el('coachToggle').getAttribute('aria-expanded') === 'true' && !get('keep').disabled)
    assert.equal(active().getAttribute('aria-pressed'), 'true')
    assert.ok(Math.abs(clock() - started) < 0.075)
    const q = documents[0].document.querySelector('[data-coach="edit"]')
    assert.equal(q.getAttribute('aria-pressed'), 'true')
    assert.ok(el('coachDeck').textContent.includes(note))
    el('placeTeam').click()
    assert.ok(el('planDialog').open)
    if (sport === 'baseball') assert.equal(el('defensePreset').value, 'in')
    else assert.match(el('targetState').textContent, /1명 지정/)
    el('planCancel').click()
    el('report').click()
    el('reportAll').click()
    assert.ok(el('reportContent').textContent.includes(note))
    assert.equal(screens(), 0)
  })

for (const [sport, route, time] of [
  ['soccer', 'demo', 19.8],
  ['baseball', 'practice', 3.98],
  ['basketball', 'video', 14],
  ['tennis', 'video', 7.3]
]) {
  test(sport + ' 관전 미니 화면 · 네 시점 전환과 화면 확대가 원본과 분석가 시점을 유지한다', async (t) => {
    const { documents, act, get } = await studio(t, '#' + sport + '/' + route + '?t=' + time + '&watch=1', true)
    const field = (id) => documents[0]?.document.getElementById(id)
    await act(() => field('watchBroadcast') && !field('watchBroadcast').hidden && !get('keep').disabled)
    const video = field('video')
    const player = field('watchBroadcast').closest('.sv-watching')
    const before = [video.currentTime, video.paused, video.src]
    const original = field('tilt').getAttribute('aria-pressed')
    const read = (mode) => {
      const button = field('watchViews').querySelector('[data-watch-view="' + mode + '"]')
      button.click()
      assert.equal(field('watchMini').hidden, false)
      assert.equal(field('watchMini').dataset.rendering, mode)
      assert.equal(button.getAttribute('aria-pressed'), 'true')
      assert.ok(!field('watchSpeech').hidden || !field('watchBrief').hidden)
      const canvas = field('watchScene').hidden ? field('watchCanvas') : field('watchScene')
      assert.equal(canvas.closest('[hidden]'), null)
      const ctx = canvas.getContext('2d')
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const opaque = new Uint32Array(pixels.buffer).filter((p) => p >>> 24)
      assert.ok(opaque.length > 3000, 'the actual canvas is painted')
      assert.ok(new Set(opaque).size > 50, 'the displayed frame is not a blank placeholder')
      assert.deepEqual([video.currentTime, video.paused, video.src], before)
      assert.equal(player.classList.contains('sv-watching'), true)
      return Buffer.from(pixels)
    }
    const flat = read('flat'),
      tilt = read('tilt'),
      close = read('follow')
    assert.equal(tilt.equals(flat), false)
    assert.equal(tilt.equals(close), false)
    const real = read('real')
    assert.match(field('watchScene').getAttribute('aria-label'), /리얼 3D/)
    assert.equal(field('watchViews').querySelectorAll('[aria-pressed=true]').length, 1)
    assert.equal(flat.equals(read('flat')), true)
    assert.equal(real.equals(read('real')), true)
    field('watchLeave').click()
    await act(() => field('watchBroadcast').hidden)
    assert.equal(field('tilt').getAttribute('aria-pressed'), original)
    const expand = field('full') || field('watchExpand')
    assert.equal(expand.hidden, false)
    assert.equal(expand.getAttribute('aria-label'), '화면 확대')
    assert.equal(documents[0].document.querySelectorAll('[aria-label="화면 확대"]').length, 1)
    expand.click()
    await act(() => !field('watchBroadcast').hidden)
    assert.equal(field('watchMini').hidden, false)
    assert.equal(field('watchMini').dataset.camera, 'real')
    assert.ok(!field('watchSpeech').hidden || !field('watchBrief').hidden)
    assert.deepEqual([video.currentTime, video.paused, video.src], before)
  })
}

const noClips = 'demo kick example pitching batting practice teamtrack overview davis'
for (const [sport, route] of [
  ['baseball', 'practice?t=6.2&tab=edit'],
  ['soccer', 'kick?t=2.9'],
  ['basketball', 'video?t=15.6&tab=edit'],
  ['tennis', 'video?t=11.3&tab=edit']
]) {
  test(sport + ' · 영상 없는 설치에서도 원본 요청 없이 예시 기록을 연다', async (t) => {
    const { root, documents, act, get, screens } = await studio(t, '#' + sport + '/' + route, true, noClips)
    await act(() => documents[0] && !get('keep').disabled && get('home').hidden)
    const win = documents[0], field = id => win.document.getElementById(id)
    assert.match(root.document.querySelector('[data-drop="' + sport + '"] .real-video').textContent, /좌표/)
    assert.ok(!field('video').getAttribute('src'))
    assert.equal(screens(), 0)
    if (sport === 'soccer') {
      await act(() => field('kickSource').getAttribute('aria-pressed') === 'true')
      assert.ok(win.pitchlog.snapshot().size > 500)
    } else {
      await act(() => field('coachToggle').getAttribute('aria-expanded') === 'true')
      if (sport === 'baseball') assert.ok(win.diamond.snapshot().size > 500)
      else {
        assert.match(field('sourceTag').textContent, /좌표 복기/)
        assert.equal(+field('timebar').value, sport === 'basketball' ? 15.6 : 11.3)
      }
    }
    assert.ok(get('problem').hidden)
  })
}

for (const route of ['soccer/demo?t=19.8', 'baseball/practice?t=6.35']) {
  test(route + ' · 영상 없는 관전은 해당 종목의 수집 타임라인에서 열린다', async t => {
    const { root, act, screens } = await studio(t, '#' + route + '&watch=1', true, noClips)
    await act(() => root.document.querySelector('.sv-watching'))
    assert.equal(screens(), 0)
  })
}

for (const [sport, route, time] of [
  ['soccer', 'kick', 2.9],
  ['baseball', 'practice', 3.98],
  ['basketball', 'video', 14],
  ['tennis', 'video', 7.3]
]) {
  test(sport + ' · 리얼 3D 바로가기에서 좁은 전체창의 다른 시점을 독립적으로 유지한다', async (t) => {
    const hash = '#' + sport + '/' + route + '?camera=real&t=' + time
    const { root, documents, act, get, screens } = await studio(t, hash, true)
    const field = (id) => documents[0]?.document.getElementById(id)
    await act(() => field('real') && !get('keep').disabled)
    const win = documents[0]
    const selected = () => assert.equal(field('real').getAttribute('aria-pressed'), 'true')
    selected()
    const video = field('video')
    assert.ok(Math.abs(video.currentTime - time) < 0.1)
    Object.defineProperty(field('watchBroadcast'), 'clientWidth', { value: 360 })
    win.dispatchEvent(new win.Event('resize'))
    const expand = field('full') || field('watchExpand')
    expand.click()
    await act(() => !field('watchBroadcast').hidden)
    field('watchViews').querySelector('[data-watch-view="flat"]').click()
    field('watchLeave').click()
    await act(() => field('watchBroadcast').hidden)
    selected()
    expand.click()
    await act(() => !field('watchBroadcast').hidden)
    assert.equal(field('watchMini').dataset.camera, 'flat')
    assert.ok(Math.abs(video.currentTime - time) < 0.1)
    field('watchLeave').click()
    await act(() => field('watchBroadcast').hidden)
    root.location.hash = '#' + sport + '/' + route + '?camera=real&t=1'
    await act(() => Math.abs(video.currentTime - 1) < 0.1 && !get('keep').disabled)
    selected()
    assert.equal(screens(), 0)
  })

  test(sport + ' · 영상이 없어도 리얼 3D 바로가기로 좌표를 연다', async (t) => {
    const hash = '#' + sport + '/' + route + '?camera=real&t=' + time
    const { documents, act, get, screens } = await studio(t, hash, true, noClips)
    const field = (id) => documents[0]?.document.getElementById(id)
    await act(() => field('real')?.getAttribute('aria-pressed') === 'true' && !get('keep').disabled)
    assert.ok(!field('video').getAttribute('src'))
    assert.ok(get('problem').hidden)
    assert.equal(screens(), 0)
  })
}
