import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { decode, practicePath, verify } from '../verify.mjs'
import { makeTemplates, readBoard, readLamps, captureName } from '../public/vision.mjs'
import { readBases } from '../public/graphics.mjs'
import { BoardFinder, restoreBoard, scoreLayouts } from '../public/auto-board.mjs'
import { practice } from '../public/demo.mjs'
import { parseArchive } from '../public/analysis.mjs'
import { collection } from '../public/collection.mjs'

const templates = makeTemplates(createCanvas)
const finder = () => new BoardFinder(createCanvas, templates)

async function still(at = 3500) {
  const ctx = createCanvas(1280, 720).getContext('2d')
  for await (const frame of decode(practicePath, at)) ctx.putImageData(frame, 0, 0)
  return ctx
}

test('waits for stable scores and motion after a gap or ad, and never confirms using a future motion time', async () => {
  const ctx = await still(),
    f = finder()
  const see = (ms, kind = 'visual', changed = ms) => f.observe(ctx, ms, { kind }, { changed }, [])
  assert.equal(see(0), undefined)
  assert.equal(see(250), undefined)
  assert.equal(see(500, 'advert'), undefined)
  assert.equal(see(750), undefined)
  assert.equal(see(1000, 'gap'), undefined)
  for (const ms of [1250, 1500, 1750]) assert.equal(see(ms, 'visual', 1250), undefined)
  assert.equal(see(2000, 'visual', 2001), undefined)
  assert.equal(see(3000), undefined)
  assert.equal(see(3250), undefined)
  assert.equal(see(3300), undefined)
  const b = see(3500)
  assert.equal(b.layout, 'exercise')
  assert.equal(b.at, 3500)
  assert.deepEqual(b.words.batter, [])
  assert.deepEqual(readBoard(ctx, b, templates).counts, [1, 2, 2])
  assert.equal(f.canvas, null)
})

test('resizing from a cropped video into a shared window preserves label coordinates and side', async () => {
  const ctx = await still(),
    f = finder()
  const raw = createCanvas(1600, 900).getContext('2d')
  raw.drawImage(ctx.canvas, 160, 90)
  const area = [0.1, 0.1, 0.8, 0.8]
  assert.equal(f.sample(raw, 0), undefined)
  assert.equal(f.sample(raw, 250, area), undefined)
  assert.equal(f.sample(raw, 500, area), undefined)
  const b = f.sample(raw, 750, area)
  assert.equal(b.layout, 'exercise')
  assert.equal(b.boxes.anchor[0], 0.1 + 0.8 * practice.boxes.anchor[0])
  assert.equal(readBoard(raw, b, templates).graphics.side, 'home')
  assert.equal(readBoard(ctx, b, templates).kind, 'absent')
  const ref = { ...practice.lineup[1], at: 3500 }
  assert.equal(captureName(raw, b, ref, templates), ref)
  assert.equal(readBoard(raw, b, templates).graphics.batter, ref.name)
})

test('a score change or missing side interrupts a tentative match', async () => {
  const a = await still(),
    b = await still(9000),
    f = finder()
  f.sample(a, 0)
  f.sample(a, 250)
  assert.equal(f.sample(b, 500), undefined)
  assert.equal(f.sample(b, 750), undefined)
  const cover = (key) =>
    b.clearRect(...practice.boxes[key].map((v, i) => Math.round(v * (i % 2 ? 720 : 1280))))
  cover('side')
  assert.equal(f.sample(b, 1000), undefined)
  assert.equal(f.candidate, null)
  assert.equal(f.sample(a, 1250), undefined)
  assert.equal(f.sample(a, 1500), undefined)
  assert.equal(f.sample(a, 1750).layout, 'exercise')
})

test('reloading a known layout respects explicit calibration and rejects mismatched boxes', async () => {
  const ctx = await still()
  const profile = { layout: 'exercise', boxes: structuredClone(scoreLayouts.exercise.boxes) }
  const b = restoreBoard(ctx, profile, templates, createCanvas, practice.lineup)
  assert.equal(b.detected, undefined)
  assert.equal(readBoard(ctx, b, templates).graphics.batterNo, '27')
  assert.throws(() => restoreBoard(ctx, { ...profile, layout: 'toString' }, templates, createCanvas), /배치/)
  profile.boxes.home[0] += 0.001
  assert.throws(() => restoreBoard(ctx, profile, templates, createCanvas), /다릅니다/)
})

test('bright panels require a closed gray rim for every unlit white lamp, orange bases and a visible off mark', () => {
  const c = createCanvas(60, 36).getContext('2d')
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, 60, 36)
  c.strokeStyle = '#a3a3a3'
  c.lineWidth = 3
  for (const x of [10, 30, 50]) {
    c.beginPath()
    c.arc(x, 10, 7, 0, Math.PI * 2)
    c.stroke()
  }
  const lights = () => readLamps(c.getImageData(0, 0, 60, 20), 'balls')
  assert.equal(lights(), 0)
  c.fillRect(45, 0, 10, 6)
  assert.equal(lights(), null)
  c.fillRect(0, 0, 60, 36)
  const bases = () => readBases(c.getImageData(0, 0, 60, 36))
  assert.equal(bases(), null)
  c.fillStyle = '#d9d9d9'
  c.fillRect(6, 20, 9, 10)
  c.fillRect(44, 20, 10, 10)
  assert.equal(bases(), null)
  c.fillStyle = '#f45b00'
  c.fillRect(25, 5, 10, 10)
  assert.equal(bases(), 2)
})

test('auto verification discovers the practice board with no fixture names, records its lock time and honors manual priority', async () => {
  const d = await verify(practicePath, { autoBoard: true })
  const scan = d.analysis.boardScan
  assert.equal(scan.layout, 'exercise')
  assert.ok(scan.at >= 500 && scan.at <= d.events[0].at)
  assert.equal(d.events.at(-1).home, 4)
  assert.equal(d.scorecard.final.winner, 'home')
  const board = collection(d).find((f) => f.items.some((i) => i.text.includes('점수판 자동 탐색')))
  assert.equal(board.known, scan.at)
  assert.equal(board.board.score, undefined)
  assert.equal(
    d.graphics.some((g) => g.field === 'batter' || g.field === 'pitcher'),
    false
  )
  assert.deepEqual(parseArchive(JSON.stringify(d)).analysis.boardScan, scan)
  for (const invalid of [
    { layout: 'x', at: 2 },
    { layout: null, at: 0 },
    { layout: 'exercise', at: d.sourceMs + 1 }
  ]) {
    d.analysis.boardScan = invalid
    assert.throws(() => parseArchive(JSON.stringify(d)))
  }
  const manual = await verify(practicePath, { ...practice, autoBoard: true })
  assert.equal(manual.analysis.boardScan, undefined)
  assert.equal(manual.graphics.find((g) => g.field === 'batter').value, '한이준')
  await assert.rejects(() => verify(practicePath, { autoBoard: 'true' }), /true/)
})
