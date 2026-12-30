// Render the same tracked moments with the display filter off and on.
// Media is never read or embedded. --record optionally adds a local match.
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { silentMovie } from './preview-tactics.mjs'
import { foot } from './sources.mjs'

const require = createRequire(new URL('../package.json', foot))
const { createCanvas } = require('@napi-rs/canvas')
const { drawPitch, interpolate } = await import(new URL('pitch.mjs', foot))
const { tacticSequences, nearbyTactic, tacticalLayer } = await import(new URL('tactics.mjs', foot))
const { empty, validate, time } = await import(new URL('match.mjs', foot))
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: 'reports' },
    record: { type: 'string' },
    at: { type: 'string' },
    still: { type: 'boolean' }
  }
})
const output = resolve(values.out)
if (Boolean(values.record) !== Boolean(values.at) || (values.at && !Number.isFinite(+values.at)))
  throw Error('경기 JSON과 녹화 시각을 --record 파일명 --at 초 형식으로 함께 지정하세요.')
const scenes = []
async function add(file, find) {
  const record = validate(JSON.parse(await readFile(file, 'utf8')))
  const edits = record.edits || empty()
  const card = find(tacticSequences(record, edits))
  if (!card) throw Error('해당 시각에 전술 장면이 없습니다.')
  const start = card.start,
    end = Math.min(record.settings.end, card.lastAction + 0.19, start + 10)
  if (end <= start) throw Error('표시할 전개 구간이 없습니다.')
  scenes.push({ record, edits, card, start, end })
}
if (values.record) await add(values.record, (cards) => nearbyTactic(cards, +values.at))
await add(new URL('demo.json', foot), (cards) => cards.find((c) => c.kind === 'oneTwo'))
await add(new URL('kick.json', foot), (cards) => cards.find((c) => c.kind === 'wall'))
const W = 1536,
  H = 792,
  fps = 60,
  speed = 0.5
const tile = { width: 716, height: 406, ratio: 2 }
const canvas = createCanvas(W, H),
  c = canvas.getContext('2d')
const boards = [createCanvas(1432, 812), createCanvas(1432, 812)]
for (const board of boards) board.ownerDocument = { createElement: () => createCanvas(1, 1) }
const light = '#eef8f4',
  dim = '#a7c7bc',
  lime = '#cbff78'
function label(s, x, y, size, color = light, weight = 600, max = W, right = false) {
  c.fillStyle = color
  c.textBaseline = 'middle'
  c.textAlign = right ? 'right' : 'left'
  c.font = weight + ' ' + size + 'px "Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK KR",sans-serif'
  c.fillText(s, x, y, max)
}
function panel(x, y, w, h, color, r = 8) {
  c.fillStyle = color
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
function picture(index, t) {
  const { card, record, edits, start, end } = scenes[index]
  const f = interpolate(record, edits, t),
    tactic = tacticalLayer(record, edits, t, f, card)
  panel(0, 0, W, H, '#071e20', 0)
  panel(40, 32, 6, 28, lime)
  label('MIGHTY SPORTS', 58, 47, 22, light, 800)
  label('움직임 비교', 239, 47, 21, dim)
  label(index + 1 + ' / ' + scenes.length + '     ·     0.5×     /     60 FPS', 1496, 47, 19, dim, 600, 400, true)
  const stamp = time(t) + '.' + String(Math.floor(t * 100 + 0.0001) % 100).padStart(2, '0')
  label(card.title, 40, 110, 36, light, 800, 520)
  label(record.settings.home + '  vs  ' + record.settings.away, 1496, 110, 22, dim, 600, 700, true)
  for (let n = 0; n < 2; n++) {
    const x = n ? 780 : 40,
      y = 211,
      b = boards[n]
    label(n ? '보정 후' : '보정 전', x, 176, 24, n ? lime : light, 800)
    label(n ? '짧은 가림 연결 · 위치와 보폭 보정' : '원래 추적 위치 · 기본 자세', x + 100, 176, 18, dim, 500, 605)
    drawPitch(b, record, edits, t, f, {
      tilt: true,
      people: true,
      pose: true,
      ball: true,
      smooth: !!n,
      animate: true,
      tactic,
      viewport: tile,
      yaw: card.wall ? -16 : -5
    })
    c.save()
    c.beginPath()
    c.roundRect(x, y, tile.width, tile.height, 14)
    c.clip()
    c.drawImage(b, x, y, tile.width, tile.height)
    c.restore()
  }
  panel(40, 646, 1456, 5, '#294c49', 2)
  panel(40, 646, Math.max(2, (1456 * (t - start)) / (end - start)), 5, lime, 2)
  const step = card.steps.findLast((s) => s.t <= t + 0.00001)
  label(stamp + '    ' + (step?.label || '준비'), 40, 693, 24, lime, 800, 430)
  label(step?.why || card.why, 1496, 693, 20, light, 500, 1020, true)
  label(
    '같은 녹화 시각과 추적 기록을 사용합니다. 점선 테두리의 공은 짧은 관측 공백에서 추정한 위치입니다.',
    40,
    747,
    18,
    dim,
    500,
    1440
  )
  return canvas
}
function* frames() {
  for (const [i, s] of scenes.entries()) {
    const count = Math.ceil(((s.end - s.start) * fps) / speed)
    for (let j = 0; j < count; j++) yield picture(i, s.start + (j * speed) / fps)
  }
}
await mkdir(output, { recursive: true })
for (const [i, s] of scenes.entries()) {
  const at = s.card.flows.find((f) => f.pass)?.end ?? s.card.wall?.at ?? s.start
  await writeFile(resolve(output, 'Motion-' + (i + 1) + '.png'), picture(i, at).toBuffer('image/png'), {
    flag: 'wx'
  })
}
if (!values.still) await silentMovie(resolve(output, 'MotionCompare.mp4'), frames(), W, H, fps)
