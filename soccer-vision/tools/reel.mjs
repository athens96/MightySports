/** Export a silent MP4 with the video, tracked positions and known-at-time events. */
import { createCanvas } from '@napi-rs/canvas'
import { spawn } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { empty, validate } from '../web/match.mjs'
import { windows, frameCount } from '../web/clips.mjs'
import { highlightReport } from '../web/highlights.mjs'
import { scene, sceneTimeline } from '../web/scene.mjs'
import { movieInput, selectVideo } from './media.mjs'

export { windows }

function run(args, encode = false) {
  const child = spawn('ffmpeg', args, { stdio: encode ? ['pipe', 'ignore', 'pipe'] : ['ignore', 'pipe', 'pipe'] })
  let messages = ''
  child.stderr.on('data', (chunk) => {
    messages = (messages + chunk).slice(-1600)
  })
  child.stdin?.on('error', () => {})
  const finished = new Promise((resolve) => {
    child.on('error', (error) => resolve(error.message))
    child.on('close', (code) => resolve(code === 0 ? '' : messages.trim() || 'FFmpeg 처리 중단'))
  })
  return { child, finished }
}

async function* images(source, info, start, count, fps) {
  if (!source) {
    for (let i = 0; i < count; i++) yield null
    return
  }
  const { child, finished } = run([
    ...selectVideo(source, info, start, fps),
    '-frames:v',
    String(count),
    '-threads',
    '1',
    '-pix_fmt',
    'rgba',
    '-f',
    'rawvideo',
    'pipe:1'
  ])
  const { sampleWidth: w, sampleHeight: h } = info
  const canvas = createCanvas(w, h)
  const ctx = canvas.getContext('2d')
  const data = ctx.createImageData(w, h)
  let offset = 0,
    n = 0
  try {
    for await (const chunk of child.stdout) {
      let at = 0
      while (at < chunk.length) {
        const len = Math.min(data.data.length - offset, chunk.length - at)
        data.data.set(chunk.subarray(at, at + len), offset)
        at += len
        offset += len
        if (offset === data.data.length) {
          ctx.putImageData(data, 0, 0)
          n++
          yield canvas
          offset = 0
        }
      }
    }
    const error = await finished
    if (error) throw Error(error)
    if (offset || n !== count) throw Error(`원본의 ${start}초부터 ${n}/${count}장만 읽었습니다.`)
  } finally {
    if (child.exitCode == null) child.kill()
    await finished
  }
}

export async function exportReel(record, ranges, { source, output, fps = 25, flat = false, follow = false }) {
  if (flat && follow) throw Error('평면과 근접 시점 중 한 가지를 선택하세요.')
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw Error('출력은 초당 1~60장 사이로 지정하세요.')
  if (extname(output).toLowerCase() !== '.mp4') throw Error('무음 MP4의 저장 경로를 지정하세요.')
  if (
    await stat(output).catch((error) => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
  )
    throw Error('이미 있는 파일입니다. 새 경로를 지정하세요.')
  const edits = record.edits || empty()
  const timeline = sceneTimeline(record, edits)
  const canvases = []
  let next = 0
  const allocate = (w, h) => {
    const i = next++
    canvases[i] ??= createCanvas(w, h)
    return canvases[i]
  }
  await mkdir(dirname(output), { recursive: true })
  const { child, finished } = run(
    [
      '-nostdin',
      '-v',
      'error',
      '-n',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      '1600x864',
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-an',
      '-sn',
      '-dn',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-threads',
      '2',
      '-preset',
      'veryfast',
      '-crf',
      '19',
      '-movflags',
      '+faststart',
      output
    ],
    true
  )
  let n = 0
  try {
    for (const [from, to] of ranges) {
      let i = 0
      const count = frameCount(from, to, fps)
      for await (const video of images(source, record.info, from, count, fps)) {
        const t = Math.round((from + i / fps) * 1e6) / 1e6
        next = 0
        const picture = scene({
          record,
          edits,
          t,
          video,
          createCanvas: allocate,
          options: { tilt: !flat, follow },
          timeline
        })
        // Wait for the writable to release the buffer before reusing the canvas.
        await new Promise((done, fail) => child.stdin.write(picture.data(), (err) => (err ? fail(err) : done())))
        i++
        n++
      }
    }
    child.stdin.end()
    const error = await finished
    if (error) throw Error(error)
    return n
  } finally {
    if (child.exitCode == null) child.kill()
    await finished
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      video: { type: 'string' },
      clip: { type: 'string', multiple: true },
      goals: { type: 'boolean' },
      report: { type: 'string' },
      fps: { type: 'string' },
      out: { type: 'string', short: 'o' },
      flat: { type: 'boolean' },
      follow: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help || positionals.length !== 1 || !values.out || (!values.goals && !values.clip?.length)) {
    console.log(
      'node tools/reel.mjs 경기.json [--video 원본.mp4] [--goals] [--clip 00:02-00:06] [--fps 25] [--flat | --follow] -o 장면.mp4 [--report 검토.html]'
    )
    process.exitCode = values.help ? 0 : 1
    return
  }
  const path = resolve(positionals[0])
  const output = resolve(values.out)
  if (values.report) {
    if (extname(values.report).toLowerCase() !== '.html' || (await stat(values.report).catch(() => null)))
      throw Error('영상 리포트용 새 HTML 경로를 정하세요.')
    await mkdir(dirname(resolve(values.report)), { recursive: true })
  }
  const record = validate(JSON.parse(await readFile(path, 'utf8')))
  const edits = record.edits || empty()
  if (edits.teams) [record.settings.home, record.settings.away] = edits.teams
  const ranges = windows(record, edits, values.clip, values.goals)
  const source = values.video ? await movieInput(values.video, record.info) : null
  const fps = Number(values.fps ?? 25)
  const frames = await exportReel(record, ranges, {
    source,
    output,
    fps,
    flat: values.flat,
    follow: values.follow
  })
  if (values.report) {
    const video = await readFile(output, 'base64')
    await writeFile(values.report, highlightReport([{ record, edits, ranges, video, fps }]), { flag: 'wx' })
    console.log('영상 리포트 · ' + values.report)
  }
  console.log(`${ranges.length}구간 · ${frames}장 · ${(frames / fps).toFixed(2)}초 · 무음 · ${output}`)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('장면 생성 실패 · ' + e.message)
    process.exitCode = 1
  })
}
