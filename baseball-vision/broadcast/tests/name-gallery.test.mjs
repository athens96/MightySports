import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { JSDOM } from 'jsdom'
import { NameGallery } from '../public/name-gallery.mjs'
import { compatible, nameReview } from '../public/name-review.mjs'
import { nameShape } from '../public/graphics.mjs'

const players = [
  { side: 'away', slot: 1, name: 'LEE MIN', no: '18' },
  { side: 'home', slot: 'P', name: 'KIM JUN', no: '27' },
  { side: 'home', slot: 1, name: 'WOO', no: '27' },
  { side: 'away', slot: 'P', name: 'LEE MIN', no: '20' }
]
function frame(a = 'L. MIN', b = 'K. JUN') {
  const ctx = createCanvas(480, 250).getContext('2d')
  ctx.fillStyle = '#123'
  ctx.fillRect(0, 0, 480, 250)
  ctx.fillStyle = 'white'
  ctx.font = 'bold 30px Arial'
  ctx.fillText(a, 12, 36)
  ctx.fillText(b, 252, 36)
  return ctx
}
function layout() {
  return {
    boxes: { side: [0, 0.7, 0.1, 0.25], awayPlayer: [0, 0, 0.5, 0.2], homePlayer: [0.5, 0, 0.5, 0.2] },
    words: {}
  }
}
const score = (side = 'away') => ({ kind: 'score', graphics: { side } })
function feed(g, ctx, b, from, to, reading = score()) {
  for (let ms = from; ms <= to; ms += 250) g.observe(ctx, b, reading, ms)
}

test('only a stable, active name strip supplies a sample, with roles relative to the batting side', () => {
  const g = new NameGallery(),
    b = layout(),
    ctx = frame()
  feed(g, ctx, b, 0, 1750)
  assert.equal(g.entries.length, 0)
  feed(g, ctx, b, 2000, 5250)
  assert.deepEqual(
    g.entries.map(({ at, role, team, seen, longest }) => [at, role, team, seen, longest]),
    [
      [750, 'batter', 'away', 1, 5250],
      [750, 'pitcher', 'home', 1, 5250]
    ]
  )
  const first = g.entries[0]
  assert.equal(first.image.width, 240)
  assert.equal(first.image.height, 50)
  assert.equal(g.recognized(b, first), null)
  assert.deepEqual(
    players.filter((p) => compatible(first, p)),
    [players[0]]
  )
  b.words.awayPlayerbatter = [{ value: players[0].name, shapes: [nameShape(first.image)] }]
  assert.equal(g.recognized(b, first), players[0].name)
  assert.ok(g.matches(ctx, b, first))
  assert.equal(g.matches(frame('OTHER PLAYER'), b, first), false)
  feed(g, ctx, b, 5500, 7750, score('home'))
  assert.deepEqual(
    g.entries.slice(2).map((o) => [o.role, o.team]),
    [
      ['batter', 'home'],
      ['pitcher', 'away']
    ]
  )
  feed(g, ctx, b, 8000, 10250)
  assert.equal(g.entries.length, 4)
  assert.equal(first.seen, 2)
  assert.equal(first.longest, 5250)
})

test('gaps, cuts in the input clock, missing sides, ads and ending graphics break a stable run', () => {
  const b = layout(),
    ctx = frame()
  for (const stop of [null, { kind: 'manual' }, { kind: 'ad' }, score(null), { ...score(), endCard: true }]) {
    const g = new NameGallery()
    feed(g, ctx, b, 0, 1500)
    g.observe(ctx, b, stop, 1750)
    feed(g, ctx, b, 2000, 3500)
    assert.equal(g.entries.length, 0)
  }
  for (const next of [1000, 3000]) {
    const g = new NameGallery()
    feed(g, ctx, b, 0, 1500)
    feed(g, ctx, b, next, next + 1500)
    assert.equal(g.entries.length, 0)
  }
  const g = new NameGallery()
  feed(g, frame('', ''), b, 0, 5000)
  assert.equal(g.entries.length, 0)
  feed(g, ctx, { boxes: { batter: b.boxes.awayPlayer } }, 6000, 9000)
  assert.equal(g.entries.length, 1)
  assert.ok(g.entries.every((e) => e.role === 'batter'))
  const tooBig = createCanvas(960, 540).getContext('2d')
  tooBig.drawImage(ctx.canvas, 0, 0)
  const skipped = new NameGallery()
  feed(skipped, tooBig, { boxes: { batter: [0, 0, 0.5, 0.2] } }, 0, 5000)
  assert.equal(skipped.entries.length, 0)
})

test('a seek rechecks the caption and the selected instant, changing files drops every crop', async (t) => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const dom = new JSDOM(html)
  const previous = globalThis.document
  globalThis.document = dom.window.document
  t.after(() => {
    dom.window.close()
    if (previous) globalThis.document = previous
    else delete globalThis.document
  })
  dom.window.HTMLCanvasElement.prototype.getContext = function () {
    return createCanvas(this.width, this.height).getContext('2d')
  }
  const get = (id) => document.getElementById(id)
  const b = layout(),
    ctx = frame()
  b.words.awayPlayerbatter = [
    { value: players[0].name, shapes: [nameShape(ctx.getImageData(0, 0, 240, 50))] }
  ]
  let sought,
    to = ctx,
    suggested
  const ui = nameReview({
    jump: async (at) => {
      sought = at
      return to
    },
    roster: () => players,
    board: () => b,
    refresh: (message, player) => {
      suggested = player
      ui.render(message)
    }
  })
  for (let ms = 0; ms <= 3000; ms += 250) ui.observe(ctx, score(), ms)
  ui.render()
  const list = get('galleryList'),
    scope = get('galleryScope')
  assert.equal(get('galleryTools').hidden, false)
  assert.equal(list.childElementCount, 0)
  scope.value = 'batter'
  scope.onchange()
  assert.equal(list.childElementCount, 1)
  assert.match(list.textContent, /원정 타자/)
  await list.firstElementChild.onclick()
  assert.equal(sought, 750)
  assert.equal(suggested, players[0])
  assert.equal(ui.selected.role, 'batter')
  assert.equal(list.firstElementChild.getAttribute('aria-pressed'), 'true')
  ui.check(ctx, sought)
  assert.throws(() => ui.check(ctx, 1000), /다릅니다/)
  to = frame('NEW HITTER')
  assert.throws(() => ui.check(to, sought), /다릅니다/)
  await list.firstElementChild.onclick()
  assert.equal(ui.selected, null)
  assert.match(get('galleryHint').textContent, /달라졌습니다/)
  to = ctx
  const delayed = list.firstElementChild.onclick()
  ui.clear()
  await delayed
  assert.equal(ui.selected, null)
  assert.equal(list.childElementCount, 0)
  assert.equal(scope.value, 'stable')
  assert.equal(get('galleryTools').hidden, true)
})
