// Render the production field boards and two decoded, silent sample frames for a quick visual check.
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeFile, readFile, mkdir } from 'node:fs/promises'
import { dirname, resolve, extname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { bb, foot, root, directory, visionPlugins } from './sources.mjs'
const { parseArchive } = await import(new URL('analysis.mjs', bb))

const require = createRequire(new URL('../package.json', foot))
const { createCanvas, loadImage } = require('@napi-rs/canvas')
const { build } = require('esbuild')
export async function renderSources() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('web/stage.mjs', directory))],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
    plugins: visionPlugins
  })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
}
export async function decode(movie, t) {
  const bytes = execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-ss',
      String(t),
      '-i',
      fileURLToPath(movie),
      '-an',
      '-frames:v',
      '1',
      '-f',
      'image2pipe',
      '-vcodec',
      'png',
      '-'
    ],
    { maxBuffer: 6e6 }
  )
  const img = await loadImage(bytes)
  const canvas = createCanvas(img.width, img.height)
  canvas.getContext('2d').drawImage(img, 0, 0)
  canvas.readyState = 4
  return canvas
}

export async function compare(practice = new URL('baseball-vision/docs/broadcast/practice.json', root)) {
  const { soccerDrawing, baseballDrawing } = await renderSources()
  const kick = JSON.parse(await readFile(new URL('kick.json', foot), 'utf8'))
  const demo = parseArchive(await readFile(practice, 'utf8'))
  if (!demo.example || demo.sourceType !== 'practice') throw Error('타석 실습 기록을 지정하세요.')
  const [photo, plate] = await Promise.all([
    decode(new URL('kick.mp4', foot), 2.9),
    decode(new URL('practice.mp4', bb), 4.2)
  ])
  const football = createCanvas(930, 518),
    tracking = createCanvas(photo.width, photo.height)
  const pitch = soccerDrawing(kick, football, tracking)
  pitch.change('follow')
  const soccerStatus = pitch.paint(2.9, photo)
  const baseball = createCanvas(880, 600)
  const ballpark = baseballDrawing(demo.analysis.vision.events, baseball, () => createCanvas(880, 600))
  const baseballStatus = ballpark.paint(4.2)
  const canvas = createCanvas(1376, 1088),
    c = canvas.getContext('2d')
  const background = '#0c1e29',
    white = '#f2f7fa',
    muted = '#afc1c9',
    accent = '#b8f080'
  function draw(value, x, y, color, size = 18, weight = 500, align = 'left') {
    c.fillStyle = color
    c.font = Math.round(weight / 100) * 100 + ' ' + size + 'px "Apple SD Gothic Neo", "Helvetica Neue", sans-serif'
    c.textAlign = align
    c.fillText(value, x, y)
  }
  c.fillStyle = background
  c.fillRect(0, 0, 1376, 1088)
  draw('Mighty Sports', 34, 58, white, 34, 750)
  draw('영상과 경기장 위치 대조', 1342, 56, accent, 18, 650, 'right')
  function row(y, title, status, source, board, hint) {
    draw(title, 34, y, white, 22, 650)
    draw(status, 1342, y, accent, 18, 600, 'right')
    c.drawImage(source, 34, y + 16, 736, 414)
    c.fillStyle = '#103037'
    c.fillRect(787, y + 16, 555, 414)
    const height = Math.round((555 * board.height) / board.width)
    c.drawImage(board, 787, y + 16 + Math.round((414 - height) / 2), 555, height)
    draw(hint, 34, y + 456, muted, 16)
  }
  row(
    103,
    '축구   /   00:02.9   프리킥',
    soccerStatus,
    photo,
    football,
    'beIN SPORTS Türkiye · CC BY 3.0    /    흰 원은 공, 노란 원은 발목입니다. 반복 근접 장면을 접촉 후보로 표시합니다.'
  )
  c.drawImage(tracking, 34, 119, 736, 414)
  row(
    605,
    '야구   /   00:04.2   타석 실습',
    baseballStatus,
    plate,
    baseball,
    '巨人 坂本 ファンちゃんねる · CC BY 3.0    /    팀명과 점수는 실습용 가상 자막입니다. 구장 내 위치와 높이는 추정값입니다.'
  )
  return { canvas, soccerStatus, baseballStatus }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const output = resolve(process.argv[2] || 'reports/Comparison.png')
  if (extname(output) !== '.png') throw Error('PNG 경로를 선택하세요.')
  const result = await compare(process.argv[3])
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, result.canvas.toBuffer('image/png'), { flag: 'wx' })
  console.log(result.soccerStatus, result.baseballStatus, output)
}
