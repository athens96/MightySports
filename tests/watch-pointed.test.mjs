// When a sentence on the card is about one particular player, that player has a
// ring on the mini pitch. The ring is the same in every sport and camera. It
// leaves with the sentence or the player, and a sentence that could mean more
// than one person has none.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import { IDBFactory } from 'fake-indexeddb'
import { JSDOM } from 'jsdom'
import { web, foot, bb, read, moduleAt, snapshot } from './fixtures.mjs'
import { displayClock } from './offline-view.mjs'
import { foot as soccerAssets } from '../tools/sources.mjs'
import { createWatch } from '../web/watch.mjs'
import { pointColor } from '../web/watch-map.mjs'
import { pointedPlayer, waitingLine } from '../web/watch-lines.mjs'
import { moments } from '../web/moments.mjs'
import { mountCourt } from '../web/court-app.mjs'
import { courtWatch } from '../web/court-watch.mjs'
import { CourtHistory } from '../web/court-analysis.mjs'
import { readCourt } from '../web/court-schema.mjs'
import { openScene } from '../web/court-scenes.mjs'

const { createCanvas } = createRequire(new URL('../package.json', soccerAssets))('@napi-rs/canvas')
const json = (dir, file) => JSON.parse(read(dir, file))
const { soccerReader } = await moduleAt(foot, 'commentary.mjs')
const { empty, sample } = await moduleAt(foot, 'match.mjs')
const { watchPitch } = await moduleAt(foot, 'pitch.mjs')
const { watchPark } = await moduleAt(bb, 'park-renderer.mjs')
const names = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }

async function waitFor(fn, what = '화면 변화') {
  const start = Date.now()
  while (!fn()) {
    if (Date.now() - start > 9000) throw Error('기대했던 ' + what + '이 없습니다.')
    await delay(5)
  }
}

// A real canvas that also notes where each outline of the ring's colour went.
// `strokes` is emptied before every picture.
function paper(win, strokes) {
  const canvases = new WeakMap()
  win.HTMLCanvasElement.prototype.getContext = function () {
    const old = canvases.get(this)
    if (old && old.width === this.width && old.height === this.height) return old.getContext('2d')
    const bitmap = createCanvas(this.width || 1, this.height || 1)
    canvases.set(this, bitmap)
    const ctx = bitmap.getContext('2d')
    const own = Object.fromEntries(['drawImage', 'beginPath', 'moveTo', 'lineTo', 'stroke'].map((k) => [k, ctx[k].bind(ctx)]))
    let path = []
    ctx.drawImage = (source, ...rest) => {
      if (canvases.get(source)) own.drawImage(canvases.get(source), ...rest)
    }
    ctx.beginPath = () => {
      path = []
      own.beginPath()
    }
    ctx.moveTo = (x, y) => (path.push([x, y]), own.moveTo(x, y))
    ctx.lineTo = (x, y) => (path.push([x, y]), own.lineTo(x, y))
    ctx.stroke = () => {
      if (ctx.strokeStyle === pointColor) {
        const m = ctx.getTransform()
        const spots = path.map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f])
        const mean = (axis) => spots.reduce((n, p) => n + p[axis], 0) / spots.length
        const width = Math.max(...spots.map((p) => p[0])) - Math.min(...spots.map((p) => p[0]))
        const line = ctx.lineWidth * Math.hypot(m.a, m.b)
        strokes.push({ canvas: this.id, x: mean(0), y: mean(1), width, line, scale: this.width / 456 })
      }
      own.stroke()
    }
    return ctx
  }
}

function mounted(t, sport, options = {}) {
  const dom = new JSDOM('<main><article><section></section></article></main>', {
    pretendToBeVisual: true,
    url: 'https://test.invalid'
  })
  const { window } = dom
  const strokes = []
  paper(window, strokes)
  const doc = window.document
  const $ = (id) => doc.getElementById(id)
  const watch = createWatch({
    doc,
    sport,
    player: doc.querySelector('article'),
    stage: doc.querySelector('section'),
    seek: () => {},
    ...options
  })
  t.after(() => {
    watch.dispose()
    window.close()
  })
  // Show one cue and return the rings left on the mini pitch.
  const show = (cue, playing = true) => {
    strokes.length = 0
    watch.update(cue.t, () => cue, { playing, smooth: false })
    if (!watch.active) {
      watch.enter(false)
      strokes.length = 0
      watch.update(cue.t, () => cue, { playing, smooth: false, force: true })
    }
    return $('watchMini').hidden || $('watchMap').hidden ? [] : [...strokes]
  }
  return { watch, $, show, strokes, window }
}
const sentences = ($) => card($).replace(/선수 \d+명/, '')
const card = ($) =>
  ['watchSpeech', 'watchBrief']
    .filter((id) => !$(id).hidden)
    .map((id) => $(id).textContent.replace(/\s+/g, ' '))
    .join(' ')

// Where a point on the board lands on the 2D mini pitch.
function onMap({ size: [w, h], screen }, [x, y], sport) {
  const [mx, my] = sport === 'tennis' && !screen ? [5.6, 2.85] : [0, 0]
  const k = Math.min((456 - 28) / (w + mx * 2), (296 - 28) / (h + my * 2))
  return [(456 - w * k) / 2 + x * k, (296 - h * k) / 2 + y * k]
}
const near = (ring, [x, y], reach = 1.5) => Math.hypot(ring.x - x, ring.y - y) <= reach

const person = (id, side, x, y, more) => ({ id, side, xy: [x, y], label: String(id), ...more })
const scene = (sport, t, extra) => ({
  t, at: t, start: t - 1, sport, scene: 1, side: 'A', priority: 1, facts: [], tags: [],
  sides: [{ id: 'A', name: '블루', color: '#3366cc' }, { id: 'B', name: '옐로', color: '#d9b310' }],
  ...extra
})
// The defence has gone to the ball on one side. a2 is alone on the other.
const weakSide = (t, change = (all) => all) =>
  scene('basketball', t, {
    phase: '반대편 전개',
    board: {
      time: t, size: [28, 15], owner: 'a1', ball: [8, 3], trail: [], pins: [],
      players: change([
        person('a1', 'A', 8, 3), person('a2', 'A', 7 + (t - 3), 13), person('b1', 'B', 7, 4),
        person('b2', 'B', 6, 5), person('b3', 'B', 5, 6), person('b4', 'B', 4, 5)
      ])
    }
  })
const drive = (t, change = (all) => all) =>
  scene('tennis', t, {
    phase: '다운더라인',
    board: {
      time: t, size: [23.77, 10.97], ball: [12, 5], trail: [], pins: [],
      contact: { from: 'p1', to: 'p2', side: 'A', sent: t - 1, received: t },
      players: change([person('p1', 'A', 1, 5.6 + (t - 3)), person('p2', 'B', 22, 4)])
    }
  })
const pressed = (t, change = (all) => all) =>
  scene('soccer', t, {
    phase: '짧은 연결',
    board: {
      time: t, size: [105, 68], owner: 7, ball: [50, 30], trail: [], pins: [],
      players: change([
        person(7, 'A', 50 + (t - 3), 30), person(8, 'A', 40, 44), person(21, 'B', 51, 31),
        person(22, 'B', 70, 40), person(23, 'B', 72, 20)
      ])
    }
  })
const leaving = (t) => scene('baseball', t, { phase: '타자 출발' })
const park = (t, change = (all) => all) => ({
  ms: t * 1000,
  ball: [],
  people: change([
    { id: 4, role: 'moving', fromBatter: true, x: 6 + 4 * (t - 3), y: 0, z: 6, direction: 0.8, path: [] },
    { id: 'pitcher', role: 'pitcher', x: 0, y: 0, z: 18.4, direction: 0, path: [] },
    { id: 9, role: 'moving', squad: 'defense', x: 19, y: 0, z: 20, direction: 0, path: [] }
  ]).map((p) => ({ ...p, ms: t * 1000 }))
})
const onPark = ([x, z]) => [((220 + x * 2.09) * 684) / 440, ((266 - z * 2.09) * 444) / 300]

// One scene per sport in which the card is about exactly one player.
const cases = {
  soccer: { cue: pressed, line: /공을 가진 선수에게/, at: (cue) => onMap(cue.board, cue.board.players[0].xy, 'soccer') },
  baseball: { cue: leaving, line: /타자가 1루로/, at: (cue) => onPark([6 + 4 * (cue.t - 3), 6]) },
  basketball: { cue: weakSide, line: /반대편에 혼자 남은 동료/, at: (cue) => onMap(cue.board, cue.board.players[1].xy, 'basketball') },
  tennis: { cue: drive, line: /친 선수는 가운데로 돌아왔어요/, at: (cue) => onMap(cue.board, cue.board.players[0].xy, 'tennis') }
}
let people = park
const cameras = {
  baseball: { miniature: (canvas, mode, { t, pointed }) => watchPark(canvas, mode, people(t), pointed) }
}
const open = (t, sport) => {
  people = park
  return mounted(t, sport, cameras[sport])
}

test('해설이 한 선수를 짚으면 네 종목 미니 전술판에 같은 테두리가 그 선수를 따라간다', (t) => {
  const looks = []
  for (const [sport, { cue, line, at }] of Object.entries(cases)) {
    const { $, show } = open(t, sport)
    // onPark checks the overhead diamond projection.
    if (sport === 'baseball') camera($, 'flat')
    for (const time of [3, 3.1, 3.2, 3.3]) {
      const now = cue(time)
      const rings = show(now)
      assert.match(card($), line, names[sport])
      assert.equal(rings.length, 1, names[sport] + ' 테두리는 하나여야 합니다.')
      assert.ok(near(rings[0], at(now)), names[sport] + ' ' + time + ' ' + JSON.stringify([rings[0], at(now)]))
    }
    const [{ line: width, scale }] = show(cue(3.4))
    looks.push(Math.round((width / scale) * 10) / 10)
  }
  assert.equal(new Set(looks).size, 1, '선 굵기 ' + looks)
})

test('해설이 바뀌거나 기다리는 문구가 되면 테두리가 바로 사라진다', (t) => {
  const plain = { soccer: '공격 전개', baseball: '병살 가능 상황', basketball: '속공', tennis: '베이스라인 부근' }
  for (const [sport, { cue }] of Object.entries(cases)) {
    const first = open(t, sport)
    assert.equal(first.show(cue(3)).length, 1, names[sport])
    // Long enough for the first sentence to have been read.
    const later = { ...cue(5.6), phase: plain[sport], side: 'B' }
    if (later.board) later.board = { ...later.board, owner: undefined, contact: undefined }
    assert.deepEqual(first.show(later), [], names[sport] + ': ' + card(first.$))

    const second = open(t, sport)
    assert.equal(second.show(cue(3)).length, 1)
    const waiting = { ...cue(3.1), phase: '', wait: '선수 위치 확인 중', soft: true }
    assert.deepEqual(second.show(waiting), [], names[sport])
    assert.match(card(second.$), new RegExp(waitingLine), names[sport])
  }
})

test('짚은 선수를 놓치면 문장이 남아 있어도 테두리를 지운다', (t) => {
  for (const [sport, index] of [['soccer', 0], ['basketball', 1], ['tennis', 0]]) {
    const lose = {
      '화면에서 사라짐': (all) => all.filter((p, i) => i !== index),
      '추정 위치': (all) => all.map((p, i) => (i === index ? { ...p, estimated: true } : p)),
      '다른 선수와 겹침': (all) => all.map((p, i) => (i === index ? { ...p, unstable: true } : p)),
      '번호가 다른 팀으로 넘어감': (all) => all.map((p, i) => (i === index ? { ...p, side: 'B' } : p))
    }
    for (const [reason, change] of Object.entries(lose)) {
      const { $, show } = open(t, sport)
      assert.equal(show(cases[sport].cue(3)).length, 1)
      const words = sentences($)
      assert.deepEqual(show(cases[sport].cue(3.1, change)), [], names[sport] + ' ' + reason)
      assert.equal(sentences($), words, names[sport] + '의 문장은 아직 읽는 중입니다.')
    }
  }
  const { show } = open(t, 'baseball')
  assert.equal(show(leaving(3)).length, 1)
  people = (time) => park(time, (all) => all.slice(1))
  assert.deepEqual(show(leaving(3.1)), [], '야구 화면에서 사라짐')
  people = (time) => park(time, (all) => all.map((p, i) => (i ? p : { ...p, estimated: true, opacity: 0.6 })))
  assert.deepEqual(show(leaving(3.2)), [], '야구 추정 위치')
})

test('한순간 놓친 선수는 같은 사람일 때만 다시 짚는다', (t) => {
  const gone = (all) => all.filter((p) => p.id !== 'a2')
  // The words stay, so only the player can bring the ring back.
  const held = (time, change) => ({ ...weakSide(time, change), phase: '속공', at: time })
  const back = open(t, 'basketball')
  assert.equal(back.show(weakSide(3)).length, 1)
  assert.deepEqual(back.show(held(3.1, gone)), [])
  assert.equal(back.show(held(3.2)).length, 1, '같은 자리로 돌아온 선수')
  assert.match(card(back.$), /혼자 남은 동료/)

  const reused = open(t, 'basketball')
  assert.equal(reused.show(weakSide(3)).length, 1)
  assert.deepEqual(reused.show(held(3.1, gone)), [])
  const across = (all) => all.map((p) => (p.id === 'a2' ? { ...p, xy: [24, 12] } : p))
  assert.deepEqual(reused.show(held(3.2, across)), [], '멀리서 다시 나온 같은 번호')

  const late = open(t, 'basketball')
  assert.equal(late.show(weakSide(3)).length, 1)
  assert.deepEqual(late.show(held(3.1, gone)), [])
  assert.deepEqual(late.show(held(3.9)), [], '오래 놓친 번호')
})

test('같은 문장이 다른 선수를 가리키게 되면 테두리도 그 선수로 옮긴다', (t) => {
  const { $, show } = open(t, 'basketball')
  show(weakSide(3))
  const words = card($)
  const other = weakSide(3.1, (all) => [...all.filter((p) => p.id !== 'a2'), person('a3', 'A', 20, 12)])
  const rings = show(other)
  assert.equal(card($), words)
  assert.equal(rings.length, 1)
  assert.ok(near(rings[0], onMap(other.board, [20, 12], 'basketball')))
})

test('공을 가진 선수의 테두리는 다른 선수가 공을 잡으면 사라진다', (t) => {
  const { $, show } = open(t, 'soccer')
  assert.equal(show(pressed(3)).length, 1)
  const passing = (time, owner) => {
    const cue = pressed(time)
    cue.board.owner = owner
    return cue
  }
  assert.match(card($), /공을 가진 선수/)
  const flying = passing(3.1)
  assert.ok(near(show(flying)[0], onMap(flying.board, flying.board.players[0].xy, 'soccer')), '패스가 날아가는 동안')
  assert.deepEqual(show(passing(3.2, 8)), [], '동료가 받은 뒤')
})

test('누구인지 하나로 정할 수 없는 문장에는 테두리를 그리지 않는다', (t) => {
  const two = open(t, 'basketball')
  assert.deepEqual(two.show(weakSide(3, (all) => [...all, person('a3', 'A', 20, 12)])), [])
  assert.match(card(two.$), /혼자 남은 동료/)
  // The card names a screener, but asks to look for somebody else.
  const screen = weakSide(3, (all) => all.filter((p) => p.id !== 'a2'))
  Object.assign(screen, { phase: '스크린' })
  screen.board.owner = undefined
  screen.board.pins = [{ id: 'a1', title: '스크리너' }]
  const unknown = open(t, 'basketball')
  assert.deepEqual(unknown.show(screen), [])
  assert.match(card(unknown.$), /동료가 몸으로.*비는 동료를/)

  // Tennis measured the partner while the player who hit is out of the picture.
  const partner = drive(3)
  partner.board.contact.from = 'p9'
  const pair = open(t, 'tennis')
  assert.deepEqual(pair.show(partner), [])

  const say = (line, cue, sport) => pointedPlayer([line], cue, sport)
  assert.equal(say('다음 타자와 남은 주자의 출발 자리를 보세요.', leaving(3), 'baseball'), null)
  assert.equal(say('투수와 타자가 다음 공을 준비해요.', leaving(3), 'baseball'), null)
  assert.equal(say('수비가 공 쪽으로 쏠렸어요.', weakSide(3), 'basketball'), null)
  const runners = open(t, 'baseball')
  people = (time) =>
    park(time, (all) => [...all, { id: 5, role: 'moving', squad: 'attack', x: 0, y: 0, z: 38, direction: 0, path: [] }])
  assert.deepEqual(runners.show(scene('baseball', 3, { phase: '1루 접전' })), [])
})

test('소리로 읽는 해설이 짚은 선수에도 같은 규칙으로 테두리가 생긴다', (t) => {
  const spoken = [
    ['basketball', weakSide, '반대쪽 동료는 어때요? 보이는 수비와 4.2m 떨어져 있어요.', 'a2', '패스 후보'],
    ['basketball', weakSide, '여유 있는 동료를 잘 찾았어요. 받을 때도 수비와 4.2m 떨어져 있었어요.', 'a2', '받은 선수'],
    ['soccer', pressed, '반대편 동료가 터치라인 쪽에서 기다리네요. 한 번에 넘길까요, 가운데를 거칠까요?', 8, '반대편 동료'],
    ['tennis', drive, '리턴이 왔어요. 서브 넣은 선수가 어디서 다음 공을 치는지 보세요.', 'p1', '타구']
  ]
  for (const [sport, cue, line, id, title] of spoken) {
    const { $, show } = open(t, sport)
    const at = (time) => {
      const now = { ...cue(time), key: 'k', next: line, prefer: 'next', priority: 2 }
      now.board.pins = [{ id, title }]
      return now
    }
    const now = at(3)
    const rings = show(now)
    assert.equal($('watchSpeech').hidden, false, names[sport])
    assert.equal(rings.length, 1, names[sport] + ': ' + card($))
    const who = now.board.players.find((p) => p.id === id)
    assert.ok(near(rings[0], onMap(now.board, who.xy, sport)), names[sport])
    const lost = at(3.1)
    lost.board.players = lost.board.players.filter((p) => p.id !== id)
    assert.deepEqual(show(lost), [], names[sport])
  }
})

test('두 줄이 서로 다른 동료를 말하면 다음에 볼 곳의 선수를 짚는다', (t) => {
  const { $, show } = open(t, 'soccer')
  const cue = pressed(3)
  Object.assign(cue, {
    key: 'k', phase: '원투패스', priority: 2,
    good: '주고 다시 뛰었죠! 돌려받을 때는 수비와 간격도 더 벌어져 보여요.',
    next: '화면 가운데 동료 쪽으로 줄 수 있을까요? 수비가 먼저 길을 막는지 보세요.'
  })
  cue.board.pins = [{ id: 7, title: '받은 선수' }, { id: 8, title: '패스 후보' }]
  const rings = show(cue)
  assert.match($('watchComment').textContent, /주고 다시 뛰었죠/)
  assert.match($('watchNextLine').textContent, /화면 가운데 동료/)
  assert.equal(rings.length, 1)
  assert.ok(near(rings[0], onMap(cue.board, cue.board.players[1].xy, 'soccer')))

  // Without the second name the ring belongs to the player who ran.
  const alone = open(t, 'soccer')
  const ran = { ...cue, next: '이제 어느 쪽으로 이어 가는지 보세요.' }
  assert.ok(near(alone.show(ran)[0], onMap(cue.board, cue.board.players[0].xy, 'soccer')))
})

test('2D에서 재생을 멈춰도 테두리가 남고 해설을 끄면 사라진다', (t) => {
  for (const [sport, { cue }] of Object.entries(cases)) {
    const { $, show, watch, strokes, window } = open(t, sport)
    assert.equal(show(cue(3)).length, 1)
    assert.equal(show(cue(3), false).length, 1, names[sport] + ' 정지')
    strokes.length = 0
    const volume = $('watchLevel') || $('watchHudLevel')
    if (volume) {
      volume.value = 'off'
      volume.dispatchEvent(new window.Event('change', { bubbles: true }))
      assert.deepEqual(show(cue(3.1)), [], names[sport] + ' 해설 끄기')
    }
    assert.ok(watch.active)
  }
})

test('축구와 야구의 3D·근접 화면도 같은 선수를 짚는다', () => {
  const strokes = []
  const { window } = new JSDOM('')
  paper(window, strokes)
  const draw = (paint) => {
    const canvas = Object.assign(window.document.createElement('canvas'), { width: 684, height: 444 })
    strokes.length = 0
    paint(canvas)
    return [...strokes]
  }
  const record = json(foot, 'demo.json')
  const edits = empty()
  const t = record.frames.find((f) => f.map && f.state === 'play' && f.p.filter((p) => p.length === 9).length > 8 && f.b.length === 6).t
  const [left, right] = sample(record, edits, t)
    .p.filter((p) => p.length === 9)
    .sort((a, b) => a[7] - b[7])
    .filter((p, i, all) => !i || i === all.length - 1)
  for (const mode of ['flat', 'tilt']) {
    const ring = (id) => draw((canvas) => watchPitch(canvas, record, edits, mode, { t, smooth: false, pointed: id && { id } }))
    const [a, b] = [ring(left[0]), ring(right[0])]
    assert.equal(a.length, 1, mode)
    assert.equal(b.length, 1, mode)
    assert.ok(a[0].x < b[0].x - 20, mode)
    assert.deepEqual(ring(null), [])
    assert.deepEqual(ring(987654), [], '화면에 없는 선수')
  }
  for (const mode of ['flat', 'tilt', 'follow']) {
    const ring = (role) => draw((canvas) => watchPark(canvas, mode, park(3), role && { role }))
    assert.equal(ring('batter').length, 1, mode)
    assert.equal(ring('pitcher').length, 1, mode)
    assert.notEqual(Math.round(ring('batter')[0].x), Math.round(ring('pitcher')[0].x))
    assert.deepEqual(ring(null), [])
    assert.deepEqual(ring('runner'), [], '타자만 뛰고 있으면 주자가 아닙니다.')
    const onBase = park(3, ([, ...all]) => [...all, { id: 5, role: 'moving', squad: 'attack', x: 0, y: 0, z: 38, direction: 0, path: [] }])
    assert.equal(draw((canvas) => watchPark(canvas, mode, onBase, { role: 'runner' })).length, 1, mode)
  }
})

test('저장된 네 경기에서 테두리는 문장이 짚은 선수에게만 하나씩 생긴다', async (t) => {
  const courts = async (sport, id) => {
    const history = new CourtHistory(readCourt(await openScene(sport, id)))
    return (time) => courtWatch(history, time, '')
  }
  const record = json(foot, 'demo.json')
  const soccer = soccerReader()
  const matches = {
    soccer: (time) => soccer(record, empty(), time, ''),
    basketball: await courts('basketball', 'roll'),
    tennis: await courts('tennis', 'again')
  }
  for (const [sport, reader] of Object.entries(matches)) {
    const { $, show } = mounted(t, sport)
    let marked = 0
    for (let i = 0; i < 90; i++) {
      const moment = moments.find((m) => m.sport === sport)
      const cue = reader(moment.t + i / 10)
      const rings = show(cue)
      assert.ok(rings.length <= 1, sport)
      if (!rings.length) continue
      marked++
      assert.doesNotMatch(card($), new RegExp(waitingLine))
      const spots = cue.board.players.filter((p) => !p.estimated).map((p) => onMap(cue.board, p.xy, sport))
      assert.ok(spots.some((spot) => near(rings[0], spot)), sport + ' ' + cue.t)
      assert.match(card($), /선수|동료|돌아왔|어때요/, sport)
    }
    assert.ok(marked >= 5, names[sport] + ' ' + marked)
  }
})

// The pages themselves, so that a camera which never hears about the player
// shows here. Media, canvas and the frame clock are stand-ins.
function platform(win, answer, strokes) {
  let clock = 0
  Object.assign(win, {
    Blob, File, Response, DecompressionStream, structuredClone, TextDecoder, TextEncoder,
    scrollTo() {},
    fetch: answer,
    requestAnimationFrame: (fn) => setTimeout(() => win.document && fn((clock += 100)), 1),
    cancelAnimationFrame: clearTimeout
  })
  win.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  win.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new win.Event('close'))
  }
  win.HTMLElement.prototype.scrollIntoView = () => {}
  win.URL.createObjectURL = () => 'blob:https://sports.test/clip'
  win.URL.revokeObjectURL = () => {}
  const media = win.HTMLMediaElement.prototype
  const times = new WeakMap()
  media.load = () => {}
  media.play = async () => {}
  media.pause = () => {}
  Object.defineProperties(media, {
    currentTime: {
      get() { return times.get(this) || 0 },
      set(value) {
        times.set(this, value)
        queueMicrotask(() => this.dispatchEvent(new win.Event('seeked')))
      }
    },
    readyState: { value: 4 },
    duration: { value: 24 }
  })
  Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', { value: 720 })
  Object.defineProperty(win.HTMLElement.prototype, 'clientHeight', { value: 405 })
  paper(win, strokes)
  return win
}
const camera = ($, mode) => $('watchViews').querySelector(`[data-watch-view=${mode}]`).click()

for (const sport of ['basketball', 'tennis'])
  test(names[sport] + ' 예시는 2D·3D·근접에서 해설이 짚은 선수를 표시한다', async (t) => {
    const strokes = []
    const { window: win } = new JSDOM(read(web, 'court.html'), {
      url: 'http://127.0.0.1:8791/studio/court.html?sport=' + sport,
      pretendToBeVisual: true
    })
    platform(win, async () => { throw Error('예기치 않은 요청') }, strokes)
    const app = mountCourt(win.document, { sport })
    t.after(() => {
      app.dispose()
      win.close()
    })
    await app.ready
    const $ = (id) => win.document.getElementById(id)
    const moment = moments.find((m) => m.sport === sport)
    for (const [mode, canvas] of [['flat', 'watchCanvas'], ['tilt', 'watchScene'], ['follow', 'watchScene']]) {
      await app.open(moment)
      app.watch(true)
      camera($, mode)
      strokes.length = 0
      app.play(moment.key)
      await waitFor(() => strokes.some((s) => s.canvas === canvas), mode + ' 테두리')
    }
  })

test('축구와 야구 예시는 2D·3D·근접에서 해설이 짚은 선수를 표시한다', async (t) => {
  const local = {
    name: 'local-import-map',
    setup(b) {
      b.onResolve({ filter: /^\/baseball\/[\w-]+\.mjs$/ }, (a) => ({ path: resolve(bb, a.path.split('/').at(-1)) }))
      b.onResolve({ filter: /^\/(match|pitch|pose|tactics|commentary)\.mjs$/ }, (a) => ({ path: resolve(foot, a.path.slice(1)) }))
    }
  }
  const script = await build({
    entryPoints: [resolve(web, 'app.mjs')], bundle: true, write: false, platform: 'browser', format: 'iife', plugins: [local]
  })
  const strokes = []
  const { window: win } = new JSDOM(read(web, 'index.html'), {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://sports.test/'
  })
  t.after(() => win.close())
  const answers = {
    '/studio/catalog': { ...snapshot, engines: { ...snapshot.engines, courts: true, tennis: { ready: true }, basketball: { ready: true } } },
    '/baseball/practice.json': json(bb, '../../docs/broadcast/practice.json'),
    '/demo.json': json(foot, 'demo.json')
  }
  platform(win, async (path) => Response.json(answers[path]), strokes)
  win.indexedDB = new IDBFactory()
  win.document.documentElement.dataset.missingClips = 'practice pitching batting example demo kick teamtrack overview davis'
  win.eval(script.outputFiles[0].text)
  const $ = (id) => win.document.getElementById(id)
  await waitFor(() => $('records').getAttribute('aria-busy') === 'false')
  for (const sport of ['soccer', 'baseball'])
    for (const mode of ['flat', 'tilt', 'follow']) {
      win.document.querySelector(`[data-moment=${sport}]`).click()
      await waitFor(() => $('watchMini') && !$('watchMini').hidden, '관전 화면')
      camera($, mode)
      strokes.length = 0
      await waitFor(() => strokes.length, names[sport] + ' ' + mode + ' 테두리')
      $('box').close()
      await waitFor(() => !$('box').open)
    }
})

test('야구 연습 경기에서 기본 근접은 타석을 담고 직접 고른 시점은 다음 장면에서도 유지한다', async (t) => {
  const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
  const record = json(bb, '../../docs/broadcast/practice.json')
  const reader = diamondWatch({ ...record, practice: true, actions: record.analysis.vision.events })
  let rendered
  const { $, show } = mounted(t, 'baseball', {
    miniature(canvas, mode, { t, pointed }) {
      const frame = reader.frame(t, true)
      const caption = watchPark(canvas, mode, frame, pointed)
      if (caption) rendered = { mode, t, ball: frame.ball.length }
      return caption
    }
  })
  show(reader(4.3, ''))
  assert.equal(rendered.mode, 'follow')
  assert.ok(rendered.ball)
  assert.equal($('watchViews').querySelector('[aria-pressed=true]').dataset.watchView, 'follow')
  camera($, 'flat')
  show(reader(6, ''))
  assert.deepEqual(rendered, { mode: 'flat', t: 6, ball: 0 })
  camera($, 'tilt')
  show(reader(6.5, ''))
  assert.equal(rendered.mode, 'tilt')
})

test('축구 기본 2D는 팀 구분 대기 한 장 동안 구도만 유지하고 공과 궤적을 잇지 않는다', async (t) => {
  const { liveSoccerMap } = await moduleAt(foot, 'pitch.mjs')
  const record = json(foot, 'demo.json'),
    edits = empty(),
    reader = soccerReader()
  const { $, watch, window } = mounted(t, 'soccer', {
    miniature: (canvas, mode, state) => watchPitch(canvas, record, edits, mode, state)
  })
  const canvas = $('watchCanvas'),
    ctx = canvas.getContext('2d')
  const scale = ctx.scale.bind(ctx),
    stroke = ctx.stroke.bind(ctx),
    fill = ctx.fill.bind(ctx)
  let zoom, tail, ball, offset, grass, players
  ctx.scale = (x, y) => {
    if (x > 1) zoom = x / (268 / 68)
    scale(x, y)
    if (x > 1) {
      const m = ctx.getTransform()
      offset = [m.e, m.f]
    }
  }
  const fillRect = ctx.fillRect.bind(ctx)
  ctx.fillRect = (...args) => {
    if (ctx.fillStyle === '#16543f') grass = true
    fillRect(...args)
  }
  ctx.stroke = () => {
    if (ctx.strokeStyle === '#ffffffb0' || ctx.strokeStyle === '#fff4bb') tail = true
    stroke()
  }
  ctx.fill = () => {
    if (ctx.fillStyle === '#fff' || ctx.fillStyle === '#ffffff') ball = true
    if (ctx.fillStyle === '#5c54b5' || ctx.fillStyle === '#fff267') players++
    fill()
  }
  // Deliver 12 updates per second and let the radar animate between them.
  // A synchronous loop otherwise measures CPU load and starves animation frames.
  const clock = displayClock(window)
  const updatesPerSecond = 12
  const displayHz = 60
  let now = 0
  window.performance.now = () => now
  const frames = []
  let changes = 0,
    before
  for (let i = 0; i < record.info.duration * updatesPerSecond; i++) {
    const time = i / updatesPerSecond
    now = time * 1000
    const cue = reader(record, edits, time, '')
    ball = tail = grass = false
    players = 0
    watch.update(time, () => cue, {
      playing: true,
      smooth: true,
      liveMap: (c) => liveSoccerMap(record, edits, time, c)
    })
    if (!watch.active) await watch.enter(false)
    const initialZoom = zoom
    for (let tick = 1; tick < displayHz / updatesPerSecond && clock.size(); tick++) {
      now = time * 1000 + (tick * 1000) / displayHz
      clock.frame(now)
    }
    const mode = $('watchMap').hidden ? 'off' : canvas.hidden ? 'native' : zoom > 1.01 ? 'crop' : 'wide'
    if (before && mode !== before) changes++
    before = mode
    if (time >= 46.3 && time < 47.8)
      frames.push({
        time,
        mode,
        initialZoom,
        zoom,
        ball,
        tail,
        grass,
        players,
        offset,
        waiting: cue.wait === '팀 구분 확인 중',
        recent: $('watchMapCaption').textContent === '직전 선수 위치'
      })
  }
  console.log({ changes, samples: frames.length, held: frames.filter((f) => f.recent).length })
  assert.ok(changes < 40)
  assert.equal(frames.length, 18)
  assert.equal(frames.filter((f) => f.waiting).length, 3)
  for (const [i, f] of frames.entries()) {
    assert.ok(f.initialZoom > 1.01, String(f.time))
    assert.equal(f.mode, 'crop', String(f.time))
    assert.equal(f.recent, f.waiting)
    assert.ok(f.grass && f.players > 0)
    if (i) assert.ok(Math.abs(f.zoom - frames[i - 1].zoom) < 0.15, String(f.time))
    if (f.waiting) {
      assert.equal(f.zoom, frames[i - 1].zoom)
      assert.deepEqual(f.offset, frames[i - 1].offset)
      assert.ok(!f.ball && !f.tail)
    }
    if (frames[i - 1]?.waiting) assert.ok(!f.tail, String(f.time))
  }
})

test('팀 구분 대기는 실제 관측 시각부터 짧게만 유지하고 컷·가림·탐색·직접 선택에서는 원래 시점으로 돌아간다', (t) => {
  const { $, watch } = mounted(t, 'soccer', { miniature: () => '현재 경기장' })
  const update = (cue, options = {}) => {
    watch.update(cue.t, () => cue, { playing: true, force: true, ...options })
    return !$('watchCanvas').hidden && $('watchMapCaption').textContent === '직전 선수 위치'
  }
  const waiting = (time, extra = {}) => scene('soccer', time, { soft: true, wait: '팀 구분 확인 중', ...extra })
  update(pressed(3))
  watch.enter(false)
  assert.ok(update(waiting(3.15)))
  assert.ok(update(waiting(3.3)))
  assert.ok(!update(waiting(3.4)))
  for (const patch of [
    { scene: 2 },
    { period: 2 },
    { revision: 1 },
    { obscured: true },
    { gapped: true },
    { soft: false }
  ]) {
    update(pressed(4))
    assert.ok(!update(waiting(4.1, patch)))
  }
  update(pressed(5))
  assert.ok(!update(waiting(5.1), { discontinuity: true }))
  update(pressed(6))
  assert.ok(!update(waiting(5.9)))
  const screen = pressed(7)
  screen.board = { ...screen.board, screen: true, size: [16, 9] }
  update(screen)
  assert.ok(!update(waiting(7.1)))
  for (const mode of ['flat', 'tilt', 'follow']) {
    camera($, mode)
    update(pressed(8))
    assert.ok(!update(waiting(8.1)))
    assert.equal($('watchMini').dataset.camera, mode)
  }
})
