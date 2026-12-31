import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { bb, foot, moduleAt } from './fixtures.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { courtMotion, courtWatch } from '../web/court-watch.mjs'
import { createWatch } from '../web/watch.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
const { watchExamples } = await moduleAt(bb, 'watch-examples.mjs')
const { watchPark } = await moduleAt(bb, 'park-renderer.mjs')

function viewer(test, sport, motion, park) {
  const { window } = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const doc = window.document
  const $ = (id) => doc.getElementById('watch' + id)
  const frames = [],
    pending = new Map(),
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
    reduce: () => {
      reduced = true
    },
    reviewing: () => !$('Tactic').hidden && !!$('TacticTime').textContent,
    tick(ms) {
      now = ms
      for (const [key, cb] of pending) if (pending.delete(key)) cb(ms)
    },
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
  ui.update(ui.cue(5))
  const first = ui.pixels()
  for (let i = 1; i <= 39; i++) {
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
    ui.update(ui.cue(5))
    assert.ok(ui.reviewing())
    ui.update({ ...ui.cue(5.02), ...change })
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
  const late = pitch(test)
  late.update(late.cue(5.7))
  assert.ok(!late.reviewing() && !late.$('ReviewManual').disabled)
  const reduced = pitch(test)
  reduced.reduce()
  reduced.update(reduced.cue(5))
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
    ui.update(ui.cue(5))
    ui.tick(100)
    ui.update(ui.cue(5.1))
    assert.ok(ui.reviewing())
    if (action === 'seek') ui.watch.resetMiniReview()
    else if (action === 'end') ui.update(ui.cue(5.2), false, { endLabel: '종료' })
    else if (action === 'revision') ui.update({ ...ui.cue(5.2), revision: 2 })
    else if (action === 'live') ui.update(ui.cue(5.2), true, { live: true })
    else ui.$(action).click()
    const count = ui.frames.length
    ui.tick(200)
    assert.ok(!ui.reviewing(), action)
    assert.ok(!ui.frames.slice(count).some((f) => f.replay), action)
  }
})
