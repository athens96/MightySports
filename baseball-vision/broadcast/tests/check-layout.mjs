// Optional offline check against locally supplied public stills.
// Calibrate only the layout here. A still cannot test a motion gate.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { BoardFinder, restoreBoard } from '../public/auto-board.mjs'
import { makeTemplates, readBoard } from '../public/vision.mjs'
import assert from 'node:assert/strict'

const examples = [
  {
    layout: 'left',
    w: 800,
    h: 450,
    digest: 'd5998e3014a54f9c096a65315eaeb84fb4467ed310777faa61650b9a5b6c2cb1',
    read: [2, 0, 4, 'away', '221', 1, 1, null],
    batter: '홍창기',
    pitcher: '송영진'
  },
  {
    layout: 'center',
    w: 1200,
    h: 677,
    digest: 'a029af1a56f08caa0bb8fdfa1a166aaa5664a5d05bf4b5c59c3b16c6bbdf1879',
    read: [2, 2, 11, 'home', '222', 2, 8, 20],
    batter: '이재원',
    pitcher: '박명근'
  },
  {
    layout: 'numeric',
    w: 800,
    h: 410,
    digest: '328d577b4dcfc7570c13965a28711e01c0336450fc1f2652d7a208bebee8792e',
    read: [3, 2, 5, 'home', '322', 2, null, 64],
    batter: '박경수'
  }
]
// Mixed test vocabulary. This is not a historical lineup. Repeated slots
// make it possible to distinguish name readings from order-based inference.
const panelPlayers = [
  ['away', 1, '홍창기'],
  ['away', 2, '오지환'],
  ['away', 3, '문보경'],
  ['away', 4, '오스틴'],
  ['away', 5, '김현수'],
  ['away', 6, '박동원'],
  ['away', 7, '구본혁'],
  ['away', 8, '문성주'],
  ['away', 9, '박해민'],
  ['home', 1, '추신수'],
  ['home', 2, '최지훈'],
  ['home', 3, '최정'],
  ['home', 4, '한유섬'],
  ['home', 5, '김성현'],
  ['home', 6, '박경수'],
  ['home', 7, '강백호'],
  ['home', 8, '이재원'],
  ['home', 8, '박정현'],
  ['home', 9, '채은성'],
  ['home', 9, '황재균'],
  ['home', 8, '이재현'],
  ['home', 'P', '송영진'],
  ['home', 'P', '류현진'],
  ['home', 'P', '김광현'],
  ['home', 'P', '조영진'],
  ['home', 'P', '원태인'],
  ['away', 'P', '박명근'],
  ['away', 'P', '손주영'],
  ['away', 'P', '임찬규'],
  ['away', 'P', '장현식'],
  ['away', 'P', '송영인']
].map(([side, slot, name]) => ({ side, slot, name }))

const files = process.argv.slice(2)
if (![3, 4].includes(files.length))
  throw Error('원본 이미지를 좌측 상단, 팀별 색상, 숫자 카운트, 세로 이닝(선택) 순서로 지정하세요.')
const templates = makeTemplates(createCanvas)
const totals = { boards: 0, nameFields: 0, matched: 0, missing: [], wrong: [] }
for (const [n, ref] of examples.entries()) {
  const bytes = readFileSync(files[n])
  assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.digest, '검사 기준과 다른 파일입니다.')
  const source = await loadImage(bytes)
  for (const width of [800, 960, 1024, 1200, 1280, 1440, 1600, 1920]) {
    const h = Math.round((width * 9) / 16)
    const c = createCanvas(width, h).getContext('2d')
    c.drawImage(source, 0, 0, ref.w, ref.h, 0, 0, width, h)
    const f = new BoardFinder(createCanvas, templates)
    let board
    for (const ms of [0, 250, 500])
      board = f.observe(c, ms, { kind: 'visual' }, { changed: ms }, panelPlayers)
    assert.equal(board?.layout, ref.layout)
    const { away, home, inning, counts, graphics: g } = readBoard(c, board, templates)
    assert.deepEqual(
      [away, home, inning, g.side, counts.join(''), g.bases, g.slot ?? null, g.pitchTally ?? null],
      ref.read,
      ref.layout + ' ' + width
    )
    totals.boards++
    for (const role of ['pitcher', 'batter']) {
      if (!ref[role]) continue
      totals.nameFields++
      const key = [ref.layout, width, role]
      if (g[role] === ref[role]) totals.matched++
      else if (g[role]) totals.wrong.push([...key, g[role]])
      else totals.missing.push(key)
    }
  }
}
if (files.length === 4) {
  const bytes = readFileSync(files[3])
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '247f348e3985ad6def6bc02e66ab0d1d77931bd68e3a08a32fa5f3b6514257ac'
  )
  const source = await loadImage(bytes)
  const players = [
    '정해영',
    '김해영',
    '정재영',
    '임찬규',
    '박명근',
    '이의리',
    '양현종',
    '곽빈',
    '송영진',
    '정현영',
    '양의지',
    '양석환',
    '박준영',
    '김재환',
    '오지환',
    '강승호',
    '최정',
    '홍창기',
    '이재원',
    '공의지',
    '양지훈',
    '장성우',
    '박경수',
    '박건우'
  ].map((name, i) => ({ name, side: i < 10 ? 'away' : 'home', slot: i < 10 ? 'P' : 3 }))
  const stats = (totals.stack = {
    attempts: 0,
    core: 0,
    tally: 0,
    speed: 0,
    names: 0,
    noBoard: [],
    noCaption: []
  })
  for (const row of [0, 1])
    for (const w of [600, 800, 960, 1024, 1200, 1280, 1440, 1600, 1920])
      for (const h of [w / 2, Math.round((w * 9) / 16)]) {
        stats.attempts++
        const id = [row, w, h]
        const c = createCanvas(w, h).getContext('2d')
        c.drawImage(source, 0, row * 300, 600, 300, 0, 0, w, h)
        const f = new BoardFinder(createCanvas, templates)
        let b
        for (const t of [0, 250, 500]) b = f.observe(c, t, { kind: 'visual' }, { changed: t }, players)
        if (!b) {
          stats.noBoard.push(id)
          continue
        }
        assert.equal(b.layout, 'stack')
        const raw = readBoard(c, b, templates)
        const { away, home, inning, counts, graphics: g } = raw
        assert.deepEqual(
          [away, home, inning, g.side, counts.join(''), g.bases, g.slot],
          [6, 2, 9, 'home', '021', 7, 3],
          String(id)
        )
        stats.core++
        if (row) {
          assert.equal(g.pitchTally, undefined)
          if (g.kmh != null) {
            assert.equal(g.kmh, 148)
            stats.speed++
          } else stats.noCaption.push(id)
        } else {
          assert.equal(g.kmh, undefined)
          if (g.pitchTally != null) {
            assert.equal(g.pitchTally, 23)
            stats.tally++
          } else stats.noCaption.push(id)
        }
        for (const [role, expected] of [
          ['pitcher', '정해영'],
          ['batter', '양의지']
        ]) {
          if (g[role] === expected) stats.names++
          else if (g[role]) totals.wrong.push([...id, role, g[role]])
        }
        if (w === 1280) {
          const profile = JSON.parse(JSON.stringify({ layout: b.layout, boxes: b.boxes }))
          const restored = restoreBoard(c, profile, templates, createCanvas, players)
          assert.deepEqual(readBoard(c, restored, templates), raw)
          profile.boxes.pitchTally[0] += 0.001
          assert.throws(() => restoreBoard(c, profile, templates, createCanvas, players), /점수판 위치/)
        }
      }
  assert.ok(stats.core >= 32 && stats.tally >= 14 && stats.speed >= 15, JSON.stringify(stats))
}
console.log(JSON.stringify(totals))
assert.equal(totals.wrong.length, 0)
