import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { bb, foot, game, moduleAt, read as fixture, web } from './fixtures.mjs'
import { mountCourt } from '../web/court-app.mjs'
import { openScene } from '../web/court-scenes.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { courtMotion, courtWatch } from '../web/court-watch.mjs'
import { createWatch } from '../web/watch.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
const { watchExamples } = await moduleAt(bb, 'watch-examples.mjs')
const { watchPark } = await moduleAt(bb, 'park-renderer.mjs')

function screen(html) {
  const { window } = new JSDOM(html, {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const doc = window.document
  const $ = (id) => doc.getElementById('watch' + id)
  const pending = new Map(),
    canvases = new WeakMap()
  let reduced = false,
    now = 0,
    id = 0
  window.performance.now = () => now
  window.matchMedia = (query) => ({ matches: reduced && query.includes('reduce') })
  window.requestAnimationFrame = (cb) => (pending.set(++id, cb), id)
  window.cancelAnimationFrame = (key) => pending.delete(key)
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!canvases.has(this)) {
      const ctx = createCanvas(this.width, this.height).getContext('2d')
      const draw = ctx.drawImage.bind(ctx)
      ctx.drawImage = (src, ...a) => draw(canvases.get(src)?.canvas ?? src, ...a)
      canvases.set(this, ctx)
    }
    return canvases.get(this)
  }
  return {
    window,
    doc,
    $,
    pending,
    reduce: () => {
      reduced = true
    },
    tick(ms) {
      now = ms
      for (const [key, cb] of [...pending]) if (pending.delete(key)) cb(ms)
    }
  }
}

function viewer(test, sport, motion, park) {
  const { window, doc, $, tick, reduce } = screen('<main><article><section></section></article></main>')
  const frames = []
  const watch = createWatch({
    sport,
    doc,
    motion,
    player: doc.querySelector('article'),
    stage: doc.querySelector('section'),
    seek() {
      assert.fail('미니 복기로 원본 이동')
    },
    miniature(canvas, mode, view) {
      frames.push(view)
      if (park) return watchPark(canvas, mode, park.frame(view.t, view.smooth), null, view) || false
      return view.cue.board && '코트'
    }
  })
  test.after(() => {
    watch.dispose()
    window.close()
  })
  const update = (cue, playing = true, options = {}) => {
    watch.update(cue.t, () => cue, { playing, force: true, ...options })
    if (!watch.active) watch.enter(false)
  }
  return {
    $,
    watch,
    frames,
    update,
    mode: (m) => doc.querySelector('[data-watch-view="' + m + '"]').click(),
    reduce,
    tick,
    reviewing: () => !$('Tactic').hidden && !!$('TacticTime').textContent,
    pixels() {
      const small = createCanvas(150, 97)
      const ctx = small.getContext('2d')
      const source = $('Scene').hidden ? $('Canvas') : $('Scene')
      ctx.drawImage(source.getContext('2d').canvas, 0, 0, 150, 97)
      return small.toBuffer('image/png')
    }
  }
}

for (const [sport, match, t, title] of [
  ['basketball', undefined, 4.95, '킥아웃'],
  ['tennis', 'singles', 3.2, '직선 타구'],
  ['tennis', 'doubles', 3.2, '복식 포치']
])
  test(title + ' 전술은 지연 화면에서 확인한 뒤에만 열리고 같은 표본에서 멈춰도 유지된다', (test) => {
    const h = new CourtHistory(courtDemo(sport, match))
    const ui = viewer(test, sport, (c) => courtMotion(h, c))
    ui.update(courtWatch(h, t - 0.1))
    ui.tick(100)
    const cue = courtWatch(h, t)
    ui.update(cue)
    assert.ok(ui.$('Tactic').hidden)
    assert.equal(ui.frames.at(-1).drawTactics, undefined)
    ui.tick(200)
    assert.equal(ui.$('Tactic').hidden, false)
    assert.ok(ui.$('TacticName').textContent.startsWith(title))
    const ink = ui.frames.at(-1).drawTactics
    assert.equal(typeof ink, 'function')
    ui.update(courtWatch(h, t), false)
    assert.equal(ui.frames.at(-1).drawTactics, ink)
    ui.mode('flat')
    ui.$('ReviewManual').click()
    assert.ok(ui.reviewing())
    assert.ok(ui.pixels().length > 500)
    ui.mode('real')
    assert.ok(ui.frames.at(-1).replay && !ui.frames.at(-1).playing)
    ui.update(courtWatch(h, t + 0.1))
    assert.ok(ui.frames.at(-1).replay && ui.frames.at(-1).t < t)
    ui.update({ ...cue, t: t + 0.2, verdict: 'reject' })
    assert.ok(!ui.reviewing() && ui.$('ReviewManual').disabled)
  })

test('농구는 명시된 훈련 휴식만 자동으로 복기하며 원본 복귀와 재진입을 구분한다', (test) => {
  const h = new CourtHistory(courtDemo('basketball'))
  const ui = viewer(test, 'basketball', (c) => courtMotion(h, c))
  const c = courtWatch(h, 4)
  ui.update(c)
  ui.update({ ...courtWatch(h, 4.1), reviewBreak: 'break' })
  assert.ok(!ui.reviewing())
  const rest = { t: 4.2, sport: c.sport, scene: c.scene, wait: '휴식', reviewAt: 4.2, reviewBreak: 'rest/1' }
  ui.update(rest)
  assert.ok(ui.reviewing())
  ui.update(courtWatch(h, 4.3))
  assert.ok(!ui.reviewing())
  ui.update({ ...rest, t: 4.4 })
  assert.ok(!ui.reviewing())
  ui.update({ ...rest, t: 4.5, scene: 2, reviewBreak: 'rest/2' })
  assert.ok(!ui.reviewing() && ui.$('ReviewManual').disabled)
})

for (const [sport, match, start, rest] of [
  ['basketball', 'singles', 4.95, 7.15],
  ['tennis', 'singles', 10.35, 10.9],
  ['tennis', 'doubles', 10.35, 10.9]
]) {
  test('MS-61 · ' + sport + ' ' + match + ' 수동 복기는 휴식 경계에서 되감지 않고 4초 안에 닫힌다', (test) => {
    const h = new CourtHistory(courtDemo(sport, match, { miniGame: true }))
    const ui = viewer(test, sport, (c) => courtMotion(h, c))
    const show = (t, playing = true) => ui.update(courtWatch(h, t), playing)
    show(start)
    ui.mode('follow')
    ui.$('ReviewManual').click()
    const first = ui.frames.at(-1)
    assert.ok(first.replay && first.reviewCamera)
    for (let i = 1; start + i / 24 < rest; i++) show(start + i / 24)
    const before = ui.frames.at(-1)
    assert.ok(before.t > first.t)
    show(rest)
    const boundary = ui.frames.at(-1)
    assert.ok(ui.reviewing() && boundary.t >= before.t)
    assert.equal(boundary.reviewCamera, first.reviewCamera)
    show(rest, false)
    ui.tick(500)
    show(rest)
    assert.equal(ui.frames.at(-1), boundary)
    ui.mode('real')
    assert.equal(ui.frames.at(-1).t, boundary.t)
    for (const dt of [0.2, 1.4, 2.5, 3.99]) {
      show(rest + dt)
      assert.ok(ui.reviewing() && ui.frames.at(-1).t >= boundary.t)
    }
    assert.equal(ui.frames.at(-1).t, courtWatch(h, start).at)
    show(rest + 4)
    assert.ok(!ui.reviewing())
  })
}

test('MS-61 · 먼저 닫은 같은 작전은 수동으로만 다시 열고 다음 훈련은 자동으로 연다', (test) => {
  const h = new CourtHistory(courtDemo('basketball', 'singles', { miniGame: true }))
  const ui = viewer(test, 'basketball', (c) => courtMotion(h, c))
  const show = (t) => ui.update(courtWatch(h, t))
  show(6.8)
  ui.$('ReviewManual').click()
  show(6.95)
  assert.ok(ui.reviewing())
  ui.$('ReviewPlay').click()
  show(7.16)
  assert.ok(!ui.reviewing() && !ui.$('ReviewManual').disabled)
  ui.$('ReviewManual').click()
  assert.ok(ui.reviewing())
  ui.$('ReviewPlay').click()
  show(7.3)
  assert.ok(!ui.reviewing())
  ui.watch.reset(true)
  show(6.8)
  show(7.16)
  assert.ok(ui.reviewing())
})

test('MS-61 · 자동 끔은 수동 재생 시간만 허용하고 동작 줄이기 전환은 즉시 닫는다', (test) => {
  const h = new CourtHistory(courtDemo('tennis', 'doubles', { miniGame: true }))
  for (const reduced of [false, true]) {
    const ui = viewer(test, 'tennis', (c) => courtMotion(h, c))
    const show = (t) => ui.update(courtWatch(h, t))
    show(10.35)
    if (!reduced) ui.$('ReviewAuto').click()
    ui.$('ReviewManual').click()
    show(10.7)
    assert.ok(ui.reviewing())
    if (reduced) ui.reduce()
    show(10.9)
    assert.equal(ui.reviewing(), !reduced)
    show(12)
    assert.equal(ui.reviewing(), !reduced)
    show(12.76)
    assert.ok(!ui.reviewing())
  }
})

test('MS-61 · 단식과 복식에서 9.3초 크로스를 보던 중 확인된 10.3초 새 작전은 별개다', (test) => {
  for (const match of ['singles', 'doubles']) {
    const h = new CourtHistory(courtDemo('tennis', match, { miniGame: true }))
    const ui = viewer(test, 'tennis', (c) => courtMotion(h, c))
    const show = (t) => ui.update(courtWatch(h, t))
    show(9.75)
    ui.$('ReviewManual').click()
    show(10.1)
    show(10.4)
    show(10.8)
    assert.match(ui.$('TacticTime').textContent, /00:09\.3/)
    const old = ui.frames.at(-1).reviewCamera
    show(10.9)
    assert.match(ui.$('TacticTime').textContent, /00:10\.3/)
    assert.notEqual(ui.frames.at(-1).reviewCamera, old)
  }
})

// Simulate the independent count confirmation, preserving the exact earlier
// delivery and motion evidence from the example reader.
function pitch(test, transform = (rows) => rows) {
  const read = diamondWatch(watchExamples.pitching)
  const priorPlay = { ...read(3.433), plate: 'same' }
  const currentPitch = { id: priorPlay.tracked[0], at: priorPlay.playEvidence.times[0], known: 5 }
  const cue = (t) => ({
    t,
    at: 5,
    sport: 'baseball',
    scene: priorPlay.scene,
    plate: priorPlay.plate,
    sides: priorPlay.sides,
    phase: '카운트',
    priority: 3,
    good: '카운트 자막을 확인했어요.',
    key: 'count',
    facts: [],
    tags: [],
    reviewBreak: 'pitch/' + currentPitch.id,
    priorPlay,
    currentPitch
  })
  const ui = viewer(
    test,
    'baseball',
    (p, options) => {
      assert.equal(p, priorPlay)
      assert.equal(options.smooth, true)
      return transform(read.motion(p, options))
    },
    read
  )
  return { ...ui, cue, priorPlay }
}

function startPitchReview(ui, at = 5) {
  for (const dt of [0, 0.3, 0.6, 0.9, 1.099]) {
    ui.update(ui.cue(at + dt))
    assert.ok(!ui.reviewing() && !ui.$('ReviewManual').disabled)
  }
  ui.update(ui.cue(at + 1.1))
  assert.ok(ui.reviewing())
}

test('MS-59 · 투구 보간 도중 정지하면 네 시점 모두 마지막 그림을 지키고 원래 4초에 끝난다', (test) => {
  for (const mode of ['flat', 'tilt', 'follow', 'real']) {
    const ui = pitch(test)
    startPitchReview(ui)
    ui.mode(mode)
    ui.tick(137)
    ui.update(ui.cue(6.237))
    ui.tick(194)
    const frame = ui.pixels()
    const clock = ui.$('Clock').textContent
    ui.update(ui.cue(6.237), false)
    assert.ok(ui.reviewing() && frame.equals(ui.pixels()), mode)
    ui.tick(6000)
    assert.ok(frame.equals(ui.pixels()), mode)
    ui.update(ui.cue(6.237))
    assert.equal(ui.$('Clock').textContent, clock)
    assert.ok(frame.equals(ui.pixels()), mode)
    ui.update(ui.cue(6.62))
    ui.tick(6600)
    assert.ok(ui.reviewing() && !frame.equals(ui.pixels()), mode)
    ui.update(ui.cue(7.8))
    ui.update(ui.cue(8.99))
    ui.update(ui.cue(8.99), false)
    assert.ok(ui.reviewing())
    ui.update(ui.cue(9))
    assert.ok(!ui.reviewing())
  }
})

test('MS-59 · 멈춘 투구의 해설과 재생 중 연 수동 복기를 구분하고 닫은 뒤 재진입하지 않는다', (test) => {
  const ui = pitch(test)
  ui.update(ui.cue(5), false)
  ui.$('ReviewManual').click()
  assert.equal(ui.frames.at(-1).t, ui.priorPlay.t)
  ui.update(ui.cue(5))
  assert.ok(!ui.reviewing())
  ui.$('ReviewManual').click()
  ui.update(ui.cue(5.2))
  const frame = ui.frames.at(-1)
  assert.ok(frame.replay && frame.t < ui.priorPlay.t)
  ui.update(ui.cue(5.2), false)
  assert.equal(ui.frames.at(-1), frame)
  ui.$('ReviewPlay').click()
  for (let i = 2; i <= 20; i++) {
    ui.update(ui.cue(5 + i / 10))
    assert.ok(!ui.reviewing())
  }
})

test('MS-59 · 정지 중 탐색·자료 변경·동작 줄이기 직후에는 이전 투구를 그리지 않는다', (test) => {
  for (const exit of ['seek', 'revision', 'reject', 'live', 'unseekable', 'reduce', 'reset', 'discard']) {
    const ui = pitch(test)
    startPitchReview(ui)
    ui.update(ui.cue(6.1), false)
    assert.ok(ui.reviewing())
    const cue = ui.cue(exit === 'seek' ? 6.11 : 6.1)
    const options = { force: false }
    if (exit === 'revision') cue.revision = 1
    if (exit === 'reject') cue.verdict = 'reject'
    if (exit === 'live') options.live = true
    if (exit === 'unseekable') options.seekable = false
    if (exit === 'reduce') ui.reduce()
    if (exit === 'discard') {
      ui.watch.resetMiniReview()
      assert.ok(ui.$('Map').hidden)
    } else if (exit === 'reset') ui.watch.reset(true)
    else ui.update(cue, false, options)
    assert.ok(!ui.reviewing(), exit)
    const count = ui.frames.length
    ui.tick(1000)
    assert.ok(!ui.frames.slice(count).some((v) => v.replay), exit)
  }
})

test('MS-51 · 원본의 재생 시각만 세고 늦게 본 만큼 기다리며 같은 투구는 한 번만 연다', (test) => {
  const ui = pitch(test)
  ui.update(ui.cue(5), false)
  ui.tick(5000)
  ui.update(ui.cue(5.2), false)
  startPitchReview(ui, 5.25)
  ui.$('ReviewPlay').click()
  for (let i = 0; i <= 20; i++) {
    ui.update(ui.cue(5 + i / 10))
    assert.ok(!ui.reviewing())
  }
})

test('MS-51 · 연속 관전 중단이나 설정 변경 뒤에는 같은 구간을 자동으로 열지 않는다', (test) => {
  for (const action of ['seek', 'pause', 'back', 'gap', 'manual', 'auto', 'smooth', 'obscured', 'period']) {
    const ui = pitch(test)
    ui.update(ui.cue(5))
    ui.update(ui.cue(5.3))
    if (action === 'seek') ui.watch.resetMiniReview()
    if (action === 'pause') ui.update(ui.cue(5.3), false)
    if (action === 'back') ui.update(ui.cue(5.2))
    if (action === 'manual') {
      ui.$('ReviewManual').click()
      assert.ok(ui.reviewing())
      ui.$('ReviewManual').click()
    }
    if (action === 'auto') {
      ui.$('ReviewPreference').click()
      ui.$('ReviewPreference').click()
    }
    if (action === 'smooth') ui.update(ui.cue(5.3), true, { smooth: false })
    if (action === 'obscured') ui.update({ ...ui.cue(5.3), obscured: true })
    if (action === 'period') ui.update({ ...ui.cue(5.3), period: 2 })
    for (let i = action === 'gap' ? 11 : 4; i <= 25; i++) {
      ui.update(ui.cue(5 + i / 10))
      assert.ok(!ui.reviewing() && !ui.$('ReviewManual').disabled, action)
    }
  }
})

test('MS-51 · 대표 승부에서 투구 전부터 확인 시점까지 재생하고 마지막 경로를 유지한다', async (test) => {
  const g = await game()
  const read = diamondWatch({ ...g, actions: g.analysis.vision.events })
  for (const at of [484.25, 498.25, 4625.25, 4667.5]) {
    const ui = viewer(test, 'baseball', read.motion, read)
    const prior = read(at).priorPlay
    const [release, arrival] = prior.playEvidence.times
    for (let i = 0; i <= 32; i++) {
      ui.update(read(at + i / 8))
      ui.tick((i + 1) * 125)
      assert.equal(ui.reviewing(), i >= 9 && i < 32)
      if (i >= 28 && i < 32) assert.equal(ui.frames.at(-1).t, prior.t)
    }
    const frames = ui.frames.filter((f) => f.replay)
    assert.ok(frames[0].t < release && frames.some((f) => f.t > release && f.t < arrival))
    const ctx = createCanvas(150, 97).getContext('2d')
    for (const frame of frames) {
      assert.ok(frame.t <= prior.t && frame.cue.board.time <= prior.t)
      const points = []
      frame.drawTactics(ctx, (x, y) => (points.push([x, y]), [x, y]), frame.t)
      if (frame.t <= release) assert.equal(points.length, 0)
      if (frame.t >= arrival) assert.equal(points.length, prior.playEvidence.pass.length)
    }
  }
})

test('투구는 원본 시각을 유지하고 작은 네 시점에서 정지·연속 복기한 뒤 4초에 복귀한다', (test) => {
  const ui = pitch(test)
  ui.update(ui.cue(5), false)
  assert.ok(!ui.$('ReviewTools').hidden && !ui.reviewing())
  const clock = ui.$('Clock').textContent
  ui.$('ReviewPlay').click()
  assert.match(ui.$('TacticTime').textContent, /00:03.4/)
  const images = new Set()
  for (const mode of ['tilt', 'follow', 'real', 'flat']) {
    ui.mode(mode)
    assert.ok(ui.reviewing())
    assert.equal(ui.$('Clock').textContent, clock)
    images.add(ui.pixels().toString('base64'))
  }
  assert.equal(images.size, 4)
  ui.mode('follow')
  ui.$('ReviewPlay').click()
  startPitchReview(ui)
  const first = ui.pixels()
  for (let i = 12; i <= 39; i++) {
    ui.update(ui.cue(5 + i / 10))
    assert.ok(ui.reviewing())
    assert.ok(ui.frames.at(-1).t <= ui.priorPlay.t)
  }
  assert.notDeepEqual(ui.pixels(), first)
  ui.update(ui.cue(9))
  assert.ok(!ui.reviewing())
  ui.update(ui.cue(5))
  assert.ok(!ui.reviewing())
})

test('중단 키가 사라지거나 타석·화면·재생 설정이 달라지면 과거 화면을 즉시 닫는다', (test) => {
  for (const change of [
    { reviewBreak: null },
    { plate: 'other' },
    { gapped: true },
    { obscured: true },
    { scene: 5 },
    { verdict: 'reject' },
    { board: { players: [] } }
  ]) {
    const ui = pitch(test)
    startPitchReview(ui)
    ui.update({ ...ui.cue(6.12), ...change })
    assert.ok(!ui.reviewing() && ui.$('ReviewManual').disabled)
  }
  const ui = pitch(test)
  ui.update(ui.cue(5))
  ui.$('ReviewPreference').click()
  ui.$('ReviewPreference').click()
  ui.update(ui.cue(5.1))
  assert.ok(!ui.reviewing())
  ui.$('ReviewManual').click()
  assert.ok(ui.reviewing())
  ui.reduce()
  ui.update(ui.cue(5.2))
  assert.ok(!ui.reviewing())
  ui.$('ReviewManual').click()
  assert.ok(ui.reviewing() && !ui.frames.at(-1).playing)
})

test('생중계·구간 혼합은 과거 연결 금지, 늦은 진입과 동작 줄이기는 수동만 허용한다', (test) => {
  const live = pitch(test)
  live.update(live.cue(5), true, { live: true })
  assert.ok(!live.reviewing() && live.$('ReviewManual').disabled)
  const mixed = pitch(test, (rows) => {
    rows[3].board.relative = true
    return rows
  })
  mixed.update(mixed.cue(5))
  assert.ok(!mixed.reviewing() && mixed.$('ReviewManual').disabled)
  for (const paused of [false, true]) {
    const late = pitch(test)
    if (paused) late.update(late.cue(5), false)
    for (let i = 7; i <= 20; i++) {
      late.update(late.cue(5 + i / 10))
      assert.ok(!late.reviewing() && !late.$('ReviewManual').disabled)
    }
  }
  const reduced = pitch(test)
  reduced.reduce()
  for (let i = 0; i <= 13; i++) {
    reduced.update(reduced.cue(5 + i / 10))
    assert.ok(!reduced.reviewing())
  }
  assert.ok(!reduced.reviewing() && !reduced.$('ReviewManual').disabled)
})

test('짧은 투구는 문장 없이 저장하고 정지하면 시각과 홈 기준 경로를 확인할 수 있다', (test) => {
  const read = diamondWatch(watchExamples.pitching)
  const ui = viewer(test, 'baseball', read.motion, read)
  const cue = read(3.5)
  ui.update(cue)
  assert.ok(ui.$('Tactic').hidden && !ui.$('ReviewManual').disabled)
  ui.update(cue, false)
  assert.match(ui.$('TacticName').textContent, /투구/)
  const ctx = createCanvas(150, 97).getContext('2d')
  const points = []
  const draw = ui.frames.at(-1).drawTactics
  const project = (x, z) => {
    points.push([x, z])
    return [x, z]
  }
  draw(ctx, project, cue.at - 0.01)
  assert.equal(points.length, 0)
  draw(ctx, project, cue.t)
  const r = cue.board.size[0] / 2
  assert.deepEqual(
    points,
    cue.playEvidence.pass.map(([x, y]) => [x - r, r - y])
  )
  ui.$('ReviewManual').click()
  assert.ok(ui.reviewing())
  ui.update(read(4))
  assert.ok(!ui.reviewing() && ui.$('ReviewManual').disabled)
})

test('미니 경기장을 가리거나 원본을 바꾸면 복기와 예약된 프레임을 닫는다', (test) => {
  for (const action of ['MapToggle', 'Clean', 'History', 'Leave', 'seek', 'end', 'revision', 'live']) {
    const ui = pitch(test)
    startPitchReview(ui)
    ui.tick(100)
    ui.update(ui.cue(6.2))
    assert.ok(ui.reviewing())
    if (action === 'seek') ui.watch.resetMiniReview()
    else if (action === 'end') ui.update(ui.cue(6.3), false, { endLabel: '종료' })
    else if (action === 'revision') ui.update({ ...ui.cue(6.3), revision: 2 })
    else if (action === 'live') ui.update(ui.cue(6.3), true, { live: true })
    else ui.$(action).click()
    const count = ui.frames.length
    ui.tick(200)
    assert.ok(!ui.reviewing(), action)
    assert.ok(!ui.frames.slice(count).some((f) => f.replay), action)
  }
})

test('MS-59 · 수동 복기의 렌즈와 표시 시각을 보존하고 같은 시각의 근거가 교체되면 닫는다', async (test) => {
  const h = new CourtHistory(await openScene('tennis', 'cross'))
  const ui = viewer(test, 'tennis', (c) => courtMotion(h, c))
  const open = courtWatch(h, 15.3)
  ui.update(open, false)
  ui.mode('follow')
  ui.$('ReviewManual').click()
  assert.equal(ui.frames.at(-1).t, open.at)
  ui.update(open)
  const first = ui.frames.at(-1)
  ui.tick(157)
  const next = courtWatch(h, 15.457)
  ui.update(next)
  ui.tick(221)
  const shown = ui.frames.at(-1)
  assert.ok(first.t < shown.t && shown.t < open.at)
  ui.update(next, false)
  ui.tick(3800)
  ui.update(next)
  assert.equal(ui.frames.at(-1), shown)
  ui.update(courtWatch(h, 15.68))
  assert.equal(ui.frames.at(-1).reviewCamera, first.reviewCamera)
  ui.tick(3930)
  const at = courtWatch(h, 15.81)
  ui.update(at)
  ui.tick(3980)
  const painted = ui.frames.at(-1)
  assert.ok(painted.t > shown.t)
  ui.update(at, false)
  ui.mode('flat')
  ui.mode('real')
  assert.equal(ui.frames.at(-1).t, painted.t)
  assert.notEqual(ui.frames.at(-1).reviewCamera, first.reviewCamera)
  ui.update(at)
  assert.equal(ui.frames.at(-1).t, painted.t)
  ui.update(at, false)
  assert.ok(ui.reviewing())
  const playEvidence = { ...at.playEvidence, confirmed: !at.playEvidence.confirmed }
  ui.update({ ...at, playEvidence }, false, { force: false })
  assert.ok(!ui.reviewing() && !ui.frames.at(-1).replay)
})

test('MS-48 · 원본 6초에서 연 픽앤롤은 관측 공백 전에 마무리하고 다시 열린 시점과 카메라가 섞이지 않는다', async (test) => {
  const h = new CourtHistory(await openScene('basketball', 'roll'))
  const ui = viewer(test, 'basketball', (c) => courtMotion(h, c))
  const open = courtWatch(h, 6)
  ui.update(open, false)
  ui.mode('follow')
  ui.$('ReviewManual').click()
  assert.equal(ui.frames.at(-1).t, open.at)
  ui.update(open)
  const first = ui.frames.at(-1)
  assert.ok(first.t <= open.start && first.t >= open.start - 0.25)
  assert.ok(first.reviewCamera)
  for (let i = 1; i <= 51; i++) {
    ui.tick((i * 1000) / 30)
    ui.update(courtWatch(h, 6 + i / 30))
    const v = ui.frames.at(-1)
    assert.equal(v.reviewCamera, first.reviewCamera)
    assert.ok(v.t <= open.at)
  }
  assert.equal(ui.frames.at(-1).t, open.at)
  const held = ui.frames.length
  ui.update(courtWatch(h, 7.75))
  assert.equal(ui.frames.length, held)
  ui.mode('real')
  const switched = ui.frames.at(-1)
  assert.notEqual(switched.reviewCamera, first.reviewCamera)
  assert.equal(switched.t, open.at)
  ui.update(courtWatch(h, 7.9))
  assert.ok(!ui.reviewing())
  assert.ok(!ui.frames.at(-1).reviewCamera)
  ui.update(open)
  ui.$('ReviewManual').click()
  assert.notEqual(ui.frames.at(-1).reviewCamera, switched.reviewCamera)
  ui.reduce()
  ui.update(courtWatch(h, 6.1))
  assert.ok(!ui.reviewing())
})

test('MS-48 · 실제 단식 근접 복기에서 타점 전환과 마지막 정지 구도의 연속성을 유지한다', async (test) => {
  const { window, doc, $, tick, pending } = screen(fixture(web, 'court.html'))
  window.HTMLMediaElement.prototype.pause = window.HTMLMediaElement.prototype.load = () => {}
  const app = mountCourt(doc, { sport: 'tennis', scene: 'cross', t: 15.3 })
  test.after(() => {
    app.dispose()
    window.close()
  })
  await app.ready
  await app.watch(true)
  doc.querySelector('[data-watch-view=follow]').click()
  $('ReviewManual').click()
  doc.getElementById('play').click()
  const ctx = createCanvas(186, 121).getContext('2d')
  let last,
    worst = 0,
    changes = 0
  for (let i = 1; i <= 68; i++) {
    tick((i * 1000) / 30)
    assert.ok(!$('Scene').hidden && $('TacticTime').textContent)
    ctx.clearRect(0, 0, 186, 121)
    ctx.drawImage($('Scene').getContext('2d').canvas, 0, 0, 186, 121)
    const next = Buffer.from(ctx.getImageData(0, 0, 186, 121).data)
    if (last) {
      let count = 0
      for (let j = 0; j < next.length; j += 4) {
        if (Math.max(...[0, 1, 2].map((k) => Math.abs(next[j + k] - last[j + k]))) > 18) count++
      }
      if (count) changes++
      worst = Math.max(worst, count / (186 * 121))
      if (i >= 59) assert.ok(next.equals(last), 'hold at frame ' + i)
    }
    last = next
  }
  assert.ok(changes >= 45 && worst < 0.35, JSON.stringify({ changes, worst }))
  doc.getElementById('play').click()
  assert.equal(pending.size, 0)
})

test('MS-48 · 다음 투구 준비가 시작되는 순간 자동 복기와 남은 미니 시계를 닫는다', async (test) => {
  const g = await game(),
    actions = g.analysis.vision.events
  for (const next of [12, 286]) {
    const read = diamondWatch({ ...g, actions })
    const event = actions.find((e) => e.id === next)
    const t = event.startMs / 1000,
      before = read(t - 0.001),
      start = before.currentPitch.known
    assert.ok(before.reviewBreak && event.confirmed > event.startMs)
    const ui = viewer(test, 'baseball', read.motion, read)
    for (let i = 0; start + i / 10 < t - 0.001; i++) {
      ui.tick(i * 100)
      ui.update(read(start + i / 10))
      assert.equal(ui.reviewing(), i >= 11)
      assert.ok(!ui.$('ReviewManual').disabled)
    }
    ui.update(before)
    assert.equal(ui.reviewing(), next === 12)
    if (next === 286) {
      assert.ok(!ui.frames.some((v) => v.replay))
      ui.$('ReviewPlay').click()
      assert.ok(ui.reviewing())
    }
    ui.update(read(t))
    assert.ok(!ui.reviewing() && ui.$('ReviewManual').disabled)
    const n = ui.frames.length
    ui.tick(5000)
    assert.ok(!ui.frames.slice(n).some((v) => v.replay))
  }
})

test('MS-48 · 재생 첫 표본에 다음 전술이 도착해도 선택한 복기를 지키고 가림·탐색 때 예약을 취소한다', (test) => {
  const h = new CourtHistory(courtDemo('basketball'))
  for (const exit of ['hidden', 'seek', 'auto']) {
    const ui = viewer(test, 'basketball', (c) => courtMotion(h, c))
    ui.update(courtWatch(h, 4.9), false)
    ui.$('ReviewManual').click()
    const chosen = ui.$('TacticName').textContent
    assert.match(chosen, /픽앤롤/)
    ui.update(courtWatch(h, 5))
    assert.equal(ui.$('TacticName').textContent, chosen)
    const first = ui.frames.at(-1)
    ui.tick(200)
    ui.update(courtWatch(h, 5.2))
    assert.ok(ui.reviewing())
    if (exit === 'hidden') {
      const doc = ui.$('Scene').ownerDocument
      Object.defineProperty(doc, 'hidden', { configurable: true, value: true })
      doc.dispatchEvent(new doc.defaultView.Event('visibilitychange'))
    } else if (exit === 'seek') ui.watch.resetMiniReview()
    else ui.$('ReviewPreference').click()
    assert.ok(!ui.reviewing())
    const n = ui.frames.length
    ui.tick(500)
    assert.ok(!ui.frames.slice(n).some((f) => f.replay || f.reviewCamera === first.reviewCamera))
  }
})

test('MS-47 · 같은 작전의 제목을 반복 낭독하지 않고 전환 시에는 경로와 시각을 함께 비운다', (test) => {
  const h = new CourtHistory(courtDemo('basketball'))
  const { $, update, tick, mode, watch } = viewer(test, 'basketball', (c) => courtMotion(h, c))
  const cue = courtWatch(h, 4.95)
  update(courtWatch(h, 4.85))
  tick(100)
  update(cue)
  assert.ok($('Tactic').hidden)
  assert.equal($('TacticName').textContent, '')
  tick(200)
  const doc = $('Mini').ownerDocument
  assert.match($('TacticName').textContent, /킥아웃/)
  assert.equal($('Tactic').getAttribute('aria-live'), 'polite')
  assert.equal($('Tactic').getAttribute('aria-atomic'), 'true')
  const observer = new doc.defaultView.MutationObserver(() => {})
  observer.observe($('Tactic'), { subtree: true, attributes: true, childList: true })
  for (let n = 0; n < 8; n++) update(cue, n % 2 === 0)
  mode('flat')
  update(cue, true, { live: true, smooth: false })
  update(cue, true)
  update(cue, false)
  assert.equal(observer.takeRecords().length, 0)
  observer.disconnect()
  $('ReviewPlay').focus()
  $('ReviewPlay').click()
  assert.match($('TacticTime').textContent, /00:04.9/)
  $('ReviewPlay').click()
  assert.equal($('TacticTime').textContent, '')
  update(cue, true, { live: true })
  assert.ok($('ReviewTools').hidden)
  assert.equal(doc.activeElement, $('Views').querySelector('[aria-pressed=true]'))
  watch.resetMiniReview()
  tick(500)
  assert.ok($('Tactic').hidden)
  assert.equal($('TacticName').textContent, '')
  assert.equal($('TacticNote').textContent, '')
})

test('MS-47 · 관전 미니 경기장의 시점과 캔버스는 설명·복기 행과 독립적이며 축구 배치는 그대로다', (test) => {
  for (const sport of ['basketball', 'tennis', 'baseball', 'soccer']) {
    const { $ } = viewer(test, sport)
    const doc = $('Mini').ownerDocument
    const style = doc.createElement('style')
    style.textContent = fixture(web, 'watch.css')
    doc.head.append(style)
    // Resolve the 320×640 portrait container rules in the test DOM.
    style.textContent = Array.from(style.sheet.cssRules, (r) => {
      if (!r.cssText.startsWith('@container')) return r.cssText
      if (!r.conditionText.startsWith('svHud ')) return ''
      const applies = r.conditionText.split(' or ').some((group) =>
        group.split(' and ').every((term) => {
          const m = term.match(/\((min|max)-(width|height):\s*(\d+)px\)/)
          if (!m) return false
          const extent = m[2] === 'width' ? 320 : 640
          return m[1] === 'max' ? extent <= Number(m[3]) : extent >= Number(m[3])
        })
      )
      return applies ? Array.from(r.cssRules, (rule) => rule.cssText).join('\n') : ''
    }).join('\n')
    const panel = $('Tactic').parentElement
    const css = (el) => doc.defaultView.getComputedStyle(el)
    const lower = $('Mini').parentElement
    if (sport === 'soccer') {
      assert.equal(css(lower).flexDirection, 'column-reverse')
      assert.equal(panel, $('Map'))
      assert.equal($('ReviewTools').parentElement, $('Mini'))
      continue
    }
    assert.equal(css(lower).flexDirection, 'column')
    assert.equal(css(panel).left, 'auto')
    assert.equal(css($('MapCaption')).display, 'block')
    assert.equal(panel.parentElement, $('Mini'))
    assert.equal($('ReviewTools').parentElement, panel)
    assert.equal(css(panel).position, 'absolute')
    assert.equal(css(panel).display, 'none')
    for (const id of ['Views', 'Map', 'MiniWait']) assert.equal($(id).parentElement, $('Mini'))
    for (const id of ['Tactic', 'ReviewTools']) {
      $(id).hidden = false
      assert.notEqual(css(panel).display, 'none')
      $(id).hidden = true
    }
  }
})

test('MS-47 · 늦게 도착한 전술은 해설 끄기와 다시 켜기 사이에 이전 제목을 되살리지 않는다', (test) => {
  const h = new CourtHistory(courtDemo('tennis', 'singles'))
  const { $, update, tick } = viewer(test, 'tennis', (c) => courtMotion(h, c))
  update(courtWatch(h, 3.1))
  tick(100)
  update(courtWatch(h, 3.2))
  assert.ok($('Tactic').hidden && $('ReviewManual').disabled)
  const level = $('Level')
  const set = (value) => {
    level.value = value
    level.dispatchEvent(new level.ownerDocument.defaultView.Event('change'))
  }
  set('off')
  tick(250)
  assert.equal($('TacticName').textContent, '')
  assert.ok($('Tactic').hidden && $('ReviewTools').hidden)
  set('all')
  update(courtWatch(h, 3.2), false)
  assert.match($('TacticName').textContent, /직선 타구/)
  $('ReviewPlay').click()
  assert.match($('TacticTime').textContent, /00:03.2/)
  set('off')
  tick(500)
  assert.ok($('Tactic').hidden && $('ReviewTools').hidden)
  assert.equal($('TacticTime').textContent, '')
})

for (const [sport, start] of [['basketball', 4.95], ['tennis', 3.2], ['baseball', 5]]) {
  test('MS-109 · ' + sport + ' 작전 0.5배속과 확대는 원본 재생과 독립적이다', (test) => {
    const h = sport !== 'baseball' && new CourtHistory(courtDemo(sport, 'singles'))
    const ui = h ? viewer(test, sport, (c) => courtMotion(h, c)) : pitch(test)
    const show = (t, playing = true) => ui.update(h ? courtWatch(h, t) : ui.cue(t), playing)
    show(start)
    ui.mode('tilt')
    const slow = ui.$('ReviewSlow')
    assert.equal(slow.hidden, false)
    slow.focus()
    slow.click()
    assert.equal(slow.ownerDocument.activeElement, ui.$('ReviewPlay'))
    assert.match(ui.$('TacticTime').textContent, /0\.5배속/)
    const first = ui.frames.at(-1)
    assert.ok(first.replay && first.smooth)
    show(start + 0.2)
    const next = ui.frames.at(-1)
    assert.ok(Math.abs(next.t - first.t - 0.1) < 0.0011, [first.t, next.t])
    show(start + 0.2, false)
    ui.tick(400)
    ui.mode('real')
    assert.equal(ui.frames.at(-1).t, next.t)
    assert.match(ui.$('MapCaption').textContent, /2D로 확대/)
    const real = ui.pixels()
    ui.mode('follow')
    assert.equal(ui.$('Mini').dataset.rendering, 'follow')
    assert.equal(ui.frames.at(-1).t, next.t)
    if (!h) assert.ok(!real.equals(ui.pixels()))
    const canvas = ui.$('Canvas')
    const ctx = canvas.getContext('2d')
    const scale = ctx.scale.bind(ctx)
    let projection
    ctx.scale = (x, y) => {
      scale(x, y)
      projection ??= ctx.getTransform()
    }
    ui.mode('flat')
    const [w, height] = next.cue.board.size
    const tennis = sport === 'tennis'
    const base = Math.min((canvas.width - 28) / (w + (tennis ? 11.2 : 0)), (canvas.height - 28) / (height + (tennis ? 5.7 : 0)))
    assert.ok(projection.a > base && projection.a === projection.d)
    const ratio = Math.round(10 * projection.a / base) / 10
    assert.ok(ui.$('MapCaption').textContent.includes(ratio + '배 확대'))
    test.diagnostic(sport + ' ' + ratio + '배 확대')
    if (next.cue.board.ball) {
      const [x, y] = next.cue.board.ball
      assert.ok(Math.abs(x * projection.a + projection.e - canvas.width / 2) < canvas.width / 2)
      assert.ok(Math.abs(y * projection.d + projection.f - canvas.height / 2) < canvas.height / 2)
    }
    ui.$('ReviewPlay').click()
    assert.ok(!ui.reviewing() && slow.hidden)
    assert.equal(ui.$('Mini').dataset.camera, 'tilt')
    assert.ok(!ui.$('Views').hasAttribute('data-slow'))
    ui.reduce()
    show(start + 0.3)
    assert.ok(slow.hidden)
  })
}

test('MS-109 · 누락 표본·정지·생중계·동작 줄이기에는 느린 재생을 제공하지 않는다', (test) => {
  const broken = pitch(test, (rows) => rows.slice(-1))
  broken.update(broken.cue(5))
  assert.ok(broken.$('ReviewSlow').hidden)
  const ui = pitch(test)
  for (const options of [{ live: true }, { seekable: false }, { smooth: false }]) {
    ui.update(ui.cue(5), true, options)
    assert.ok(ui.$('ReviewSlow').hidden)
  }
  ui.update(ui.cue(5), false)
  assert.ok(ui.$('ReviewSlow').hidden)
  ui.update(ui.cue(5))
  assert.ok(!ui.$('ReviewSlow').hidden)
  ui.$('ReviewSlow').click()
  ui.reduce()
  ui.update(ui.cue(5.1))
  assert.ok(!ui.reviewing() && ui.$('ReviewSlow').hidden)
})

test('MS-109 · 리그 기록 카운트 확인 뒤 근접 0.5배속 구간에서 투구가 보인다', async test => {
  const g = await game()
  const read = diamondWatch({ ...g, actions: g.analysis.vision.events })
  const ui = viewer(test, 'baseball', read.motion, read)
  const at = 484.25
  ui.update(read(at))
  ui.mode('real')
  assert.ok(!ui.$('Mini').hidden && !ui.$('ReviewSlow').hidden)
  ui.$('ReviewSlow').click()
  ui.mode('follow')
  const [release, arrival] = read(at).priorPlay.playEvidence.times
  const first = ui.frames.at(-1).t
  const before = ui.pixels()
  let during = 0
  for (let i = 1; i <= 26; i++) {
    ui.update(read(at + i / 8))
    const frame = ui.frames.at(-1)
    if (frame.t > release && frame.t < arrival) {
      assert.equal(ui.$('Mini').dataset.rendering, 'follow')
      assert.ok(frame.replay && Math.abs(frame.t - first - i / 16) < 0.0011)
      assert.ok(!before.equals(ui.pixels()))
      during++
    }
  }
  assert.ok(during > 1)
  ui.update(read(at + 4))
  assert.ok(!ui.reviewing())
  assert.equal(ui.$('Mini').dataset.camera, 'real')
})
