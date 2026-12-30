// Create a labeled training clip from the bundled CC BY 3.0 batting example.
// The scoreboard is entirely fictional. Only pixels cross into the analyzer.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { decode } from '../verify.mjs'

const ctx = createCanvas(960, 540).getContext('2d')
const source = fileURLToPath(new URL('../public/batting.mp4', import.meta.url))
const target = process.argv[2] || fileURLToPath(new URL('../public/practice.mp4', import.meta.url))
const encoder = spawn(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    '960x540',
    '-r',
    '30',
    '-i',
    'pipe:0',
    '-c:v',
    'libx264',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-metadata',
    'comment=Fictional overlay / Video by 巨人 坂本 ファンちゃんねる, CC BY 3.0. See README.',
    target
  ],
  { stdio: ['pipe', 'ignore', 'inherit'] }
)
function rect(x, y, w, h, color, r = 0) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
}
function text(value, x, y, size, color = 'white', weight = 700) {
  ctx.font = weight + ' ' + size + 'px "Arial","Apple SD Gothic Neo","Malgun Gothic",sans-serif'
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.fillText(value, x, y)
}
function polygon(points, color) {
  ctx.beginPath()
  for (const [x, y] of points) ctx.lineTo(x, y)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}
const ink = '#0b2931',
  teal = '#6cf1c1',
  gold = '#ffdd59',
  off = '#62767f'
function graphic(t) {
  const scored = t >= 8,
    ending = t >= 12
  rect(691, 15, 252, 189, ink, 12)
  rect(691, 15, 252, 29, '#143f47', 11)
  rect(691, 34, 252, 10, '#143f47')
  text('타석 실습   /   가상 경기 자막', 817, 36, 16, teal)
  rect(697, 49, 70, 35, '#234374', 4)
  rect(697, 86, 70, 35, '#984331', 4)
  text('나루', 732, 75, 23)
  text('해솔', 732, 112, 23)
  rect(772, 49, 39, 72, '#f3f7f4', 5)
  text(2, 791, 77, 29, ink)
  text(scored ? 4 : 2, 791, 114, 29, ink)
  text(9, 836, 80, 31, gold)
  polygon(
    [
      [825, 95],
      [847, 95],
      [836, 111]
    ],
    gold
  )
  for (const [x, y, filled] of [
    [923, 74, false],
    [898, 57, !scored],
    [873, 74, false]
  ]) {
    polygon(
      [
        [x - 11, y],
        [x, y - 10],
        [x + 11, y],
        [x, y + 10]
      ],
      filled ? gold : off
    )
  }
  const counts = scored ? [0, 0, 2] : [1, 2, 2]
  for (let i = 0; i < 3; i++) {
    const cx = [868, 899, 925][i]
    text(['B', 'S', 'O'][i], cx, 99, 13, '#abcec9')
    for (let j = 0; j < (i === 0 ? 3 : 2); j++) {
      const x = cx - (i === 0 ? 10 : 5) + 10 * j
      rect(x - 4, 105, 8, 8, j < counts[i] ? [teal, gold, '#ff6265'][i] : off, 4)
    }
  }
  rect(700, 127, 234, 1, '#3a5459')
  text(4, 710, 161, 25, teal)
  text('한이준', 762, 161, 25)
  text('P', 834, 161, 22, teal)
  text('김도윤', 889, 161, 25)
  for (const [x, jersey] of [
    [709, '27'],
    [836, '17']
  ]) {
    text('등번호', x + 21, 190, 15, '#abcec9')
    text(jersey, x + 66, 191, 22, gold)
  }
  if (t >= 6.5 && t < 10.5) {
    rect(805, 210, 138, 48, ink, 7)
    text('홈런', 874, 245, 31, gold)
  }
  if (ending) {
    rect(771, 210, 172, 48, '#e4fff6', 7)
    text('경기 종료', 857, 245, 28, ink)
  }
}
let i = 0
for await (const frame of decode(source, null, { width: 960, height: 540 }, 30)) {
  ctx.putImageData(frame, 0, 0)
  graphic(i++ / 30)
  if (!encoder.stdin.write(ctx.getImageData(0, 0, 960, 540).data)) await once(encoder.stdin, 'drain')
}
encoder.stdin.end()
const [code] = await once(encoder, 'close')
if (code !== 0) throw new Error('ffmpeg exited with ' + code)
console.log(target, i + ' frames')
