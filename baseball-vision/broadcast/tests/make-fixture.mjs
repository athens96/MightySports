import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'

// This is a synthetic TV graphic, with real H.264 compression and no third-party footage.
const ctx = createCanvas(960, 540).getContext('2d')
const out = fileURLToPath(new URL('../public/sample.mp4', import.meta.url))
const encoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo',
  '-pixel_format', 'rgba', '-video_size', '960x540', '-framerate', '8', '-i', 'pipe:0',
  '-c:v', 'libx264', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
{ stdio: ['pipe', 'ignore', 'inherit'] })

function rect(x, y, w, h, color, round = 0) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, round)
  ctx.fill()
}

function text(s, x, y, size, color = 'white', align = 'left') {
  ctx.textAlign = align
  ctx.fillStyle = color
  ctx.font = 'bold ' + size + 'px "Arial", "Apple SD Gothic Neo", sans-serif'
  ctx.fillText(String(s), x, y)
}

function field(t) {
  rect(0, 0, 960, 540, '#103e38')
  ctx.save()
  ctx.translate(480, 460)
  ctx.scale(1.15, 0.92)
  ctx.beginPath()
  ctx.moveTo(0,0)
  ctx.arc(0, 0, 422, Math.PI * 1.23, Math.PI * 1.77)
  ctx.closePath()
  ctx.clip()
  for (let x = -350; x < 400; x += 50) {
    rect(x, -440, 50, 460, x % 100 ? '#2a7055' : '#327a5e')
  }
  ctx.rotate(Math.PI / 4)
  rect(-181, -181, 181, 181, '#c39062')
  rect(-164, -164, 147, 147, '#307555')
  rect(-106, -106, 31, 31, '#c39062', 15)
  ctx.strokeStyle = '#fff5d9'
  ctx.lineWidth = 2
  ctx.strokeRect(-181, -181, 181, 181)
  for (const [x,y] of [[0,0],[-181,0],[0,-181],[-181,-181]]) rect(x-6,y-6,12,12,'white')
  ctx.restore()
  const cycle = t % 2
  rect(473, 332 + 55 * cycle, 12, 12, '#f7da80', 6)
}

function overlay(a, b, inning, ad) {
  rect(30, 30, 256, 98, '#061f31', 9)
  rect(36, 36, 116, 40, '#223e66', 3)
  rect(36, 81, 116, 40, '#9c3937', 3)
  text(ad ? 'SALE' : 'NARU', 46, 65, 24)
  text(ad ? 'NOW' : 'HAESOL', 46, 110, 23)
  rect(157, 36, 61, 40, 'white', 3)
  rect(157, 81, 61, 40, 'white', 3)
  text(a, 187, 68, 32, '#102335', 'center')
  text(b, 187, 113, 32, '#102335', 'center')
  text(inning, 249, 90, 32, '#ffda79', 'center')
}

function lamps(t) {
  const values = t < 4.5 ? [0, 1, 1] : t < 6 ? [1, 1, 1] : t < 9 ? [0, 0, 1] :
    t < 15.5 ? [1, 1, 0] : t < 16.5 ? [1, 1, 1] : t < 18 ? [2, 1, 1] :
      t < 21 ? [0, 0, 1] : [0, 0, 0]
  rect(30, 134, 130, 80, '#061f31', 8)
  for (const [i, label] of ['B', 'S', 'O'].entries()) {
    text(label, 48, 157 + i * 24, 19)
    for (let j = 0; j < (i === 0 ? 3 : 2); j++) {
      const color = j < values[i] ? ['#48df84', '#ffdc36', '#ff5438'][i] : '#52677d'
      rect(78 + 24 * j, 142 + 24 * i, 16, 16, color, 8)
    }
  }
}

function frame(t) {
  if (t >= 11.5 && t < 12.5) {
    rect(0, 0, 960, 540, '#020202')
    return
  }
  const ad = t < 2.5 || (t >= 9 && t < 11.5)
  const replay = t >= 15.5 && t < 16.5
  if (ad) {
    rect(0, 0, 960, 540, t < 2.5 ? '#783522' : '#256848')
    overlay(8, 9, 9, true)
    text('광고 구간', 480, 241, 50, '#ffdd7e', 'center')
    text('점수처럼 보이는 가격 표시도 제외합니다', 480, 292, 24, 'white', 'center')
    rect(302, 336, 356 * ((t % 3) / 3), 5, '#ffdd7e')
  } else {
    field(t)
    overlay(t < 6 || replay ? 2 : 3, t < 18 ? 2 : 4, t < 12.5 || replay ? 7 : t < 21 ? 8 : 9, false)
    lamps(t)
    if (replay) text('REPLAY', 480, 220, 48, '#ffdd7e', 'center')
    if (t >= 22) text('경기 종료 예시', 480, 230, 36, 'white', 'center')
  }
  text('기록 검증용 합성 영상', 927, 50, 20, '#f1f5e9', 'right')
  text('나루  /  해솔', 34, 507, 19)
  text(t.toFixed(1) + ' s', 924, 507, 18, '#ffdd7e', 'right')
}

for (let i = 0; i < 24 * 8; i++) {
  frame(i / 8)
  const data = ctx.getImageData(0, 0, 960, 540).data
  if (!encoder.stdin.write(data)) await once(encoder.stdin, 'drain')
}
encoder.stdin.end()
const [code] = await once(encoder,'close')
if (code !== 0) throw new Error('ffmpeg exited with ' + code)
