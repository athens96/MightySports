import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { bannerText, CallBanner } from '../engine/call-banner.mjs'
import { captionReader } from '../public/graphics.mjs'
import { FollowWindow } from '../public/follow.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { collection, collectionStops } from '../public/collection.mjs'
import { validateVision } from '../public/observations.mjs'
import { gameData } from './game-fixture.mjs'
const fonts = GlobalFonts.families.some((f) => f.family === 'Apple SD Gothic Neo')
function line(words, sz = 36, weight = 900, slant = 0.153) {
  const c = createCanvas(960, 540).getContext('2d')
  c.fillStyle = '#284729'
  c.fillRect(0, 0, 960, 540)
  c.font = weight + ' ' + sz + 'px "Apple SD Gothic Neo","Malgun Gothic", sans-serif'
  c.fillStyle = c.strokeStyle = '#fff'
  c.setTransform(1, 0, -slant, 1, slant * 470, 0)
  let x = 307
  for (const w of words.split(' ')) {
    c.fillText(w, x, 487)
    x += c.measureText(w).width + sz * 0.37
  }
  return c.getImageData(0, 0, 960, 540).data
}
const hitter = { side: 'home', slot: 4, no: '12', name: '김재원' }
const roster = [hitter, { ...hitter, slot: 2, name: '이종수' }, { slot: 'P', side: 'away', name: '김재원' }]

function fixture() {
  const d = gameData(),
    v = d.analysis.vision,
    e = v.events[1]
  e.shotStart = 3700
  e.ball.splice(1, 0, { ms: 3950, x: 446, y: 226 })
  const track = (x) => [3900, 4000, 4100].map((ms) => ({ ms, x, y: 285, joints: Array(24).fill(-1) }))
  e.platePlayers = { batter: track(615), catcher: track(491) }
  e.player = track(301)
  return { d, v, e }
}
test(
  'two walk phrasings in different sizes require a completed verb and three consistent names',
  { skip: !fonts },
  () => {
    const read = captionReader(createCanvas, () => roster)
    for (const clause of ['볼넷 얻어낸', '볼넷 골라낸']) {
      const samples = []
      for (const size of [32, 36, 40, 48]) {
        const v = bannerText(line(clause + ' 김재원', size))
        assert.equal(v?.code, 'BB')
        samples.push(v.outline)
      }
      assert.equal(read(samples), '김재원')
      assert.equal(read(samples.slice(0, 2)), undefined)
      const alt = bannerText(line(clause + ' 이종수'))
      assert.equal(read([samples[0], samples[1], alt.outline]), undefined)
      for (const others of [[], roster.slice(1), roster.concat({ ...hitter, side: 'away' })]) {
        assert.equal(captionReader(createCanvas, () => others)(samples), undefined)
      }
    }
    for (const text of [
      '볼넷',
      '사구 얻어낸',
      '삼진 얻어낸',
      '볼넷 대신에',
      '볼넷 얻어낼',
      '볼넷 내어준',
      '볼넷 허용한',
      '볼넷 골라내',
      '볼넷 4개째',
      '볼넷 아니면'
    ]) {
      for (const size of [32, 36, 40, 48])
        assert.equal(bannerText(line(text + ' 김재원', size)), undefined, text)
    }
  }
)
test(
  'name features stop at the frame boundary, conflicting scoreboard identities are not replaced',
  { skip: !fonts },
  () => {
    const { v, d, e } = fixture(),
      reader = new CallBanner()
    const pixels = line('볼넷 얻어낸 김재원')
    assert.equal(reader.read(4500, pixels, e, e.shotStart), undefined)
    assert.equal(reader.read(4567, pixels, e, e.shotStart), undefined)
    const banner = reader.read(4633, pixels, e, e.shotStart)
    assert.equal(banner.outlines.length, 3)
    const frame = { ms: 4633, camera: { start: e.shotStart }, events: [], view: 'plate', banner }
    const window = new FollowWindow(captionReader(createCanvas, () => roster))
    assert.equal(window.observe(v, frame), true)
    assert.deepEqual(v.banners, [
      { code: 'BB', pitchId: e.id, at: 4500, confirmed: 4633, readings: 3, batter: '김재원' }
    ])
    assert.equal(validateVision(v), true)
    const parsed = parseArchive(JSON.stringify(d))
    const game = deriveGame(parsed)
    const item = game.banners[0]
    assert.equal(item.batter, undefined)
    assert.equal(item.text, '볼넷 · 편집 자막')
    assert.equal(game.groups.flatMap((g) => g.pitches).find((p) => p.id === 2).prior.batter, '한이준')
    const noRoster = {}
    new FollowWindow().observe(noRoster, frame)
    assert.equal(noRoster.banners[0].code, 'BB')
    assert.equal(noRoster.banners[0].batter, undefined)
    assert.equal(noRoster.banners[0].outlines, undefined)
  }
)
test('the name is visible only at caption confirmation and cannot change the credited plays', () => {
  const { d, v } = fixture()
  const baseline = deriveGame(d)
  const item = { pitchId: 2, code: 'BB', batter: '한이준', at: 4400, confirmed: 4533, readings: 3 }
  v.banners = [item]
  const result = deriveGame(d),
    b = result.banners[0]
  assert.equal(b.slot, 4)
  assert.equal(b.no, '00')
  assert.equal(b.batter, '한이준')
  assert.deepEqual(result.turns, baseline.turns)
  const frames = collection(d),
    stops = collectionStops(frames).banners
  assert.equal(stops.length, 1)
  assert.equal(frames[stops[0]].known, item.confirmed)
  assert.equal(
    frames.slice(0, stops[0]).some((f) => f.items.some((a) => a.banner)),
    false
  )
  for (const change of [
    { code: 'strike' },
    { count: 1 },
    { outlines: [] },
    { batter: '<span>' },
    { batter: 42 }
  ]) {
    v.banners = [{ ...item, ...change }]
    assert.equal(validateVision(v), false)
  }
})
