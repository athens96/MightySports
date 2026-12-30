// Standalone, silent proof using the app's production drawing functions and
// shipped, non-identifying tracking geometry. No raw movie or network input.
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { bb, foot, directory } from './sources.mjs'

const require = createRequire(new URL('../package.json', foot))
const { createCanvas } = require('@napi-rs/canvas')
const { tacticSequences, tacticalLayer } = await import(new URL('tactics.mjs', foot))
const { drawPitch, interpolate } = await import(new URL('pitch.mjs', foot))
const { empty, time, validate } = await import(new URL('match.mjs', foot))
const { camera, paintPark, paintPlay } = await import(new URL('park-renderer.mjs', bb))
const { previewScene, previewLength } = await import(new URL('park-scene.mjs', bb))
const { examplePlay } = await import(new URL('tactics.mjs', bb))
const W = 1440,
  H = 846,
  fps = 60
const colors = { paper: '#f8f8f0', dim: '#b2cfc3', accent: '#d2f974', warm: '#ffd573' }
const stamp = (t) => time(t) + '.' + String(Math.floor(t * 100 + 0.0001) % 100).padStart(2, '0')
const face = '"Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK KR",sans-serif'
const size = { width: 922, height: 522 }
const timeline = [
  { file: 'demo', kind: 'oneTwo', sport: 'FOOTBALL', duration: 6, rate: 0.5, note: 'P1 · 첫 패스     P2 · 리턴' },
  { file: 'kick', kind: 'wall', sport: 'FOOTBALL', duration: 5, rate: 0.43, note: '노란 부채꼴 · 골문 방향' },
  { kind: 'grounder', sport: 'BASEBALL', duration: 8, rate: 0.9, note: '가상 예시 · 실제 경기 기록과 무관' }
]
async function play(def) {
  if (def.file) {
    const r = validate(JSON.parse(await readFile(new URL(def.file + '.json', foot), 'utf8')))
    const ed = r.edits || empty()
    const card = tacticSequences(r, ed).find((c) => c.kind === def.kind)
    if (!card) throw Error('전술 예시를 찾을 수 없습니다.')
    const board = createCanvas(size.width * 2, size.height * 2)
    return {
      ...def,
      card,
      title: r.settings.home + ' vs ' + r.settings.away,
      steps: card.steps,
      label: card.kind === 'wall' ? '수비벽 배치 추정' : '패스 전개 후보',
      draw(t) {
        const frame = interpolate(r, ed, t)
        drawPitch(board, r, ed, t, frame, {
          people: true,
          smooth: true,
          ball: true,
          pose: true,
          tilt: true,
          yaw: card.wall ? -16 : -5,
          tactic: tacticalLayer(r, ed, t, frame, card),
          viewport: { ...size, ratio: 2 }
        })
        return board
      }
    }
  }
  const card = examplePlay(previewLength)
  const board = createCanvas(1584, 1080),
    bg = createCanvas(board.width, board.height)
  const project = camera({ infield: true, yaw: -12 })
  paintPark(bg.getContext('2d'), project)
  return {
    ...def,
    card: { ...card, start: 0 },
    title: '내야 수비와 주루',
    label: '가상 예시',
    steps: card.steps.map((s) => ({ ...s, t: s.ms / 1000 })),
    draw(t) {
      const c = board.getContext('2d')
      c.drawImage(bg, 0, 0)
      paintPlay(c, project, previewScene(Math.round(t * 1000)))
      return board
    }
  }
}

export async function createPreview() {
  const plays = await Promise.all(timeline.map(play))
  const canvas = createCanvas(W, H),
    c = canvas.getContext('2d')
  function rect(x, y, w, h, color, r = 0) {
    c.fillStyle = color
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fill()
  }
  const font = (size, weight) => (c.font = Math.round(weight / 100) * 100 + ' ' + size + 'px ' + face)
  function label(s, x, y, size, color = colors.paper, weight = 600, align = 'left', width = W) {
    c.save()
    c.textAlign = align
    c.textBaseline = 'middle'
    font(size, weight)
    c.fillStyle = color
    c.fillText(s, x, y, width)
    c.restore()
  }
  function lines(s, x, y, width, size, leading, limit, color = colors.paper, weight = 500) {
    const source = s.split(/\s+/)
    let line = '',
      count = 0
    font(size, weight)
    for (const text of source) {
      const next = line ? line + ' ' + text : text
      if (line && c.measureText(next).width > width && count < limit - 1) {
        label(line, x, y + count * leading, size, color, weight, 'left', width)
        count++
        line = text
      } else line = next
    }
    if (line) label(line, x, y + count * leading, size, color, weight, 'left', width)
  }
  function picture(index, t) {
    const p = plays[index]
    const { card, steps } = p
    const phase = steps.findLastIndex((s) => s.t <= t + 0.00001)
    const start = card.start,
      end = steps.at(-1).t
    rect(0, 0, W, H, '#071e20')
    rect(40, 36, 6, 31, colors.accent, 3)
    label('MIGHTY SPORTS', 59, 52, 23, colors.paper, 800)
    label('전술 리플레이', 247, 52, 22, colors.dim)
    for (let i = 0; i < plays.length; i++) {
      const x = 918 + i * 162
      rect(x, 33, 150, 39, i === index ? '#295849' : '#153437', 9)
      label(
        ['01   원투패스', '02   수비벽', '03   1루 송구'][i],
        x + 75,
        53,
        17,
        i === index ? colors.accent : colors.dim,
        650,
        'center'
      )
    }
    rect(40, 92, W - 80, 1, '#264346')
    label(card.title, 40, 140, 42, colors.paper, 750)
    label(p.sport + '    /    ' + p.title, 43, 181, 19, colors.dim, 600)
    label(p.label, 952, 141, 19, colors.accent, 700, 'right')
    label((p.file ? '영상 시각' : '예시 시각') + '    ' + stamp(t), 952, 181, 20, colors.paper, 650, 'right')
    rect(40, 214, size.width, size.height, '#103b36', 15)
    c.save()
    c.beginPath()
    c.roundRect(40, 214, size.width, size.height, 15)
    c.clip()
    const source = p.draw(t)
    const width = p.file ? size.width : Math.round((size.height * source.width) / source.height)
    c.drawImage(source, 40 + (size.width - width) * 0.5, 214, width, size.height)
    c.restore()
    const x = 992,
      widthRight = 408
    rect(x, 117, widthRight, 619, '#103333', 15)
    label('어떻게 전개됐나', x + 25, 157, 24, colors.accent, 750)
    lines(card.why, x + 25, 202, widthRight - 50, 19, 27, 4)
    const y = 315
    const gap = steps.length > 5 ? 39 : 54
    if (steps.length > 1) rect(x + 32, y, 2, gap * (steps.length - 1), '#45746b')
    for (const [i, step] of steps.entries()) {
      const active = i === phase,
        done = i < phase
      const yy = y + i * gap
      if (active) rect(x + 15, yy - gap * 0.43, widthRight - 30, gap * 0.86, '#235946', 10)
      rect(x + 26, yy - 7, 14, 14, active ? colors.accent : done ? '#78b79a' : '#578079', 7)
      label(stamp(step.t), x + 58, yy + 1, 17, active ? colors.accent : colors.dim, 600)
      label(step.label, x + 156, yy + 1, 20, active ? colors.paper : colors.dim, active ? 700 : 550)
    }
    const detail = steps[phase]?.why || '투구 전 배치와 1루 수비 위치를 비교하세요.'
    rect(x + 22, 587, widthRight - 44, 1, '#3e6159')
    label('관찰 포인트', x + 24, 615, 18, colors.warm, 700)
    lines(detail, x + 24, 650, widthRight - 48, 18, 25, 3)
    rect(40, 755, 922, 4, '#30554e', 2)
    rect(40, 755, Math.max(4, 922 * Math.min(1, (t - start) / (end - start))), 4, colors.accent, 2)
    const legend = card.wall
      ? [
          ['골문 방향', '#ffea7a'],
          ['선수 이동', '#8afffe'],
          ['수비벽', '#ffc477'],
          ['공 궤적', '#fff']
        ]
      : p.file
        ? [
            ['패스 연결', '#ffea7a'],
            ['선수 이동', '#8afffe'],
            ['수비 위치', '#ffc477'],
            ['공 궤적', '#fff']
          ]
        : [
            ['공격', '#ff997e'],
            ['수비', '#69ffcf'],
            ['공 궤적', '#ffdb62']
          ]
    let offset = 42
    for (const [name, color] of legend) {
      rect(offset, 790, 23, 4, color, 2)
      label(name, offset + 32, 793, 17, colors.dim)
      offset += 132
    }
    label(p.note, 952, 793, 17, colors.dim, 600, 'right')
    if (card.insight && p.file) lines(card.insight, x + 2, 780, 405, 16, 22, 2, colors.dim)
    else
      label('선수 크기와 공의 높이는 시각화를 위한 추정값입니다.', x, 791, 16, colors.dim, 500, 'left', widthRight)
    return canvas
  }
  return { plays, picture }
}

async function exportMovie(folder, still) {
  await mkdir(folder, { recursive: true })
  const { plays, picture } = await createPreview()
  for (const [i, name] of ['Tactics', 'Wall', 'Infield'].entries()) {
    const at = [19.5, 3.1, 4.54][i]
    await writeFile(resolve(folder, name + '.png'), picture(i, at).toBuffer('image/png'), { flag: 'wx' })
  }
  if (still) return
  function* frames() {
    for (const [i, p] of plays.entries()) {
      for (let j = 0; j < fps * p.duration; j++) {
        const t = Math.min(p.steps.at(-1).t, p.card.start + (j / fps) * p.rate)
        yield picture(i, t)
      }
    }
  }
  await silentMovie(resolve(folder, 'Tactics.mp4'), frames(), W, H, fps)
}

export async function silentMovie(file, frames, width, height, rate) {
  const movie = spawn(
    'ffmpeg',
    [
      '-n',
      '-nostdin',
      '-v',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      width + 'x' + height,
      '-r',
      String(rate),
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-preset',
      'fast',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      file
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  )
  const finished = once(movie, 'close')
  let error
  movie.stdin.on('error', (err) => {
    error = err
  })
  try {
    for (const frame of frames) {
      if (error) throw error
      if (!movie.stdin.write(Buffer.from(frame.data()))) await once(movie.stdin, 'drain')
    }
  } finally {
    movie.stdin.end()
  }
  const [status] = await finished
  if (status !== 0 || error) throw error || Error('미리보기 영상을 저장하지 못했습니다.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder =
    process.argv.slice(2).find((arg) => arg !== '--still') || fileURLToPath(new URL('reports', directory))
  await exportMovie(folder, process.argv.includes('--still'))
}
