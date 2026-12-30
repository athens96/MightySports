/** Save the last measured sample at or before the requested media time. */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { empty, frameIndex, seconds, validate } from '../web/match.mjs'
import { movieInput, selectVideo } from './media.mjs'
import { scene } from '../web/scene.mjs'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    at: { type: 'string' },
    video: { type: 'string' },
    out: { type: 'string', short: 'o' },
    flat: { type: 'boolean' },
    follow: { type: 'boolean' }
  }
})
if (positionals.length !== 1 || !values.at || !values.out || extname(values.out).toLowerCase() !== '.png')
  throw Error(
    '사용법  node tools/scene.mjs 기록.json --at 00:03.7 [--video 원본.mp4] [--flat | --follow] -o 장면.png'
  )
const path = resolve(positionals[0])
const output = resolve(values.out)
if (output === path || (values.video && output === resolve(values.video)))
  throw Error('원본과 다른 출력 경로를 선택하세요.')
if (values.flat && values.follow) throw Error('평면과 근접 시점 중 한 가지를 선택하세요.')
const data = validate(JSON.parse(await readFile(path, 'utf8')))
const requested = seconds(values.at)
const idx = frameIndex(data.frames, requested)
if (
  !Number.isFinite(requested) ||
  idx < 0 ||
  requested > data.settings.end ||
  requested - data.frames[idx].t > 1.1 / data.fps
)
  throw Error('분석이 끝난 구간의 시각을 선택하세요.')
const t = data.frames[idx].t
if (data.edits?.teams) [data.settings.home, data.settings.away] = data.edits.teams
let video = null
if (values.video) {
  const input = await movieInput(values.video, data.info)
  const raw = execFileSync(
    'ffmpeg',
    [
      ...selectVideo(input, data.info, t, data.fps),
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-c:v',
      'png',
      '-f',
      'image2pipe',
      'pipe:1'
    ],
    { timeout: 30000, maxBuffer: 32 * 1024 * 1024 }
  )
  video = await loadImage(raw)
}
const canvas = scene({
  record: data,
  edits: data.edits || empty(),
  t,
  video,
  createCanvas,
  options: { tilt: !values.flat, follow: values.follow }
})
await mkdir(dirname(output), { recursive: true })
await writeFile(output, canvas.toBuffer('image/png'))
console.log(t + '초 · ' + output)
