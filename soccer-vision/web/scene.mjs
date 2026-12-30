// Scene exports use the same two renderers as the interactive player.
import { lineupName } from './lineup.mjs'
import {
  aggregate,
  scoreState,
  events,
  latestCollected,
  frameIndex,
  skipped,
  atPlayhead,
  kitColors,
  teamName,
  states,
  time,
  types,
  displayPlayer,
  creditLink
} from './match.mjs'
import { drawPitch, drawVideo, interpolate } from './pitch.mjs'
import { tacticalLayer, tacticalTimeline } from './tactics.mjs'
import { ballLabel, reviewedFrame } from './ball.mjs'
import { lens, modelName, touchLabel } from './pose.mjs'

const ink = '#ebf1ee'
const lime = '#c8f964'
const dim = '#a7b7b9'
const font = '"Helvetica Neue", "Apple SD Gothic Neo", "Noto Sans CJK KR", "Malgun Gothic", sans-serif'
const clock = (f) => [f?.period, f?.clock].filter(Boolean).join(' ')
const approvedCredits = {
  'Everton Football Club': 'Everton Football Club · LADIES HIGHLIGHTS · CC BY 3.0',
  'beIN SPORTS Türkiye': 'beIN SPORTS Türkiye · 37. Haftanın En İyi Golü · CC BY 3.0',
  'Belmont Media Center': 'Belmont Media Center · Belmont vs Wakefield'
}

// Clip exports can request thousands of pictures from late in a full match.
// Count observations once while still resolving each caption at media time.
export function sceneTimeline(r, edits) {
  const playAt = tacticalTimeline(r, edits)
  const play = new Uint32Array(r.frames.length + 1)
  const ball = new Uint32Array(r.frames.length + 1)
  for (const [i, frame] of r.frames.entries()) {
    const f = reviewedFrame(frame, edits)
    const usable = f.state === 'play' && !skipped(edits, f.t)
    play[i + 1] = play[i] + Number(usable)
    ball[i + 1] = ball[i] + Number(usable && f.b.length > 0)
  }
  return (t) => {
    const i = frameIndex(r.frames, t) + 1
    const list = events(r, edits, { until: t })
    return { list, tactic: playAt(t), totals: { play: play[i], ball: ball[i] }, ...scoreState(r, edits, list, t) }
  }
}

export function scene({ record: r, edits, t, video, createCanvas, options = {}, timeline }) {
  const ed = atPlayhead(edits, t)
  const f = interpolate(r, ed, t)
  const stats = timeline ? timeline(t) : aggregate(r, ed, t)
  const score = stats.final || stats.score
  const output = createCanvas(1600, 864)
  const c = output.getContext('2d')
  const text = (s, x, y, size, color = ink, weight = 500, align = 'left', width = 1500) => {
    c.fillStyle = color
    c.font = Math.round(weight / 100) * 100 + ' ' + size + 'px ' + font
    c.textAlign = align
    c.fillText(String(s), x, y, width)
  }
  const block = (x, y, w, h, color) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  const dot = (x, y, radius, color) => {
    c.beginPath()
    c.arc(x, y, radius, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }
  const latest = latestCollected(stats.list, false)
  const opts = { people: true, ball: true, tilt: true, smooth: true, animate: true, ...options, positionsOnly: !video }
  const tactic = timeline ? stats.tactic : tacticalTimeline(r, edits)(t)
  const layer = tacticalLayer(r, ed, t, f, tactic)
  opts.tactic = opts.lines === false ? { highlights: layer?.highlights } : layer
  if (!opts.selected && latest?.track && t - (latest.known ?? latest.t) < 2 && latest.scene === f?.scene)
    opts.selected = latest.track
  const [home, away] = kitColors(r, ed, t)
  block(0, 0, 1600, 864, '#101618')
  block(40, 32, 5, 36, lime)
  text('Mighty Sports', 58, 60, 27, ink, 750, 'left', 192)
  text('경기 장면', 267, 59, 21, dim, 600)
  text(time(t, true), 1558, 61, 32, lime, 700, 'right')
  text(clock(f), 1340, 59, 19, dim, 600, 'right', 222)
  const mid = 780
  const scoreLabel = score ? score.join('  –  ') : 'vs'
  text(scoreLabel, mid, 61, score ? 30 : 22, score ? ink : dim, 700, 'center', 122)
  text(teamName(r, 'H'), mid - 84, 59, 24, ink, 600, 'right', 327)
  text(teamName(r, 'A'), mid + 84, 59, 24, ink, 600, 'left', 327)
  const vx = 40,
    vy = 100,
    vw = 992,
    vh = 558
  block(vx, vy, vw, vh, '#192325')
  const scale = Math.min(vw / r.info.sampleWidth, vh / r.info.sampleHeight)
  const width = Math.round(r.info.sampleWidth * scale)
  const height = Math.round(r.info.sampleHeight * scale)
  const x = vx + (vw - width) / 2,
    y = vy + (vh - height) / 2
  if (video) c.drawImage(video, x, y, width, height)
  const overlay = createCanvas(width, height)
  drawVideo(overlay, r, ed, t, f, { ...opts, viewport: { width, height, ratio: 1 } })
  c.drawImage(overlay, x, y)
  const poses = opts.people && opts.pose !== false && f?.pose
  if (poses && f.contact && f.contact.state !== 'near' && opts.ball && opts.zoom !== false && video) {
    const size = Math.min(270, width * 0.33)
    lens(
      c,
      video,
      f,
      r.info,
      x + (f.b[0] < r.info.sampleWidth / 2 ? width - 20 - size : 20),
      y + height - size * 0.62 - 18,
      size
    )
  }
  const px = 1052,
    pw = 508
  block(px, vy, pw, vh, '#192224')
  text(
    f?.state === 'play' && !f.map ? '화면 속 위치' : tactic
      ? tactic.title + ' · ' + tactic.badge
      : opts.follow
        ? '3D 근접 관측'
        : opts.tilt
          ? '3D 전술 보드'
          : '2D 전술 보드',
    px + 26,
    145,
    22,
    ink,
    700,
    'left',
    272
  )
  text(
    f?.state === 'play' && !f.map ? '거리 판정 제외' : f?.calibrated
      ? '기준점 보정 · 평면 추정'
      : r.projection?.method === 'tripod'
        ? '카메라 보정 · 평면 추정'
        : '평면 위치 추정',
    px + pw - 25,
    144,
    16,
    dim,
    500,
    'right'
  )
  const pitch = createCanvas(pw, 289)
  drawPitch(pitch, r, ed, t, f, { ...opts, viewport: { width: pw, height: 289, ratio: 2 } })
  c.drawImage(pitch, px, 158, pw, 289)
  for (const [side, color, index] of [
    ['H', home, 0],
    ['A', away, 1]
  ]) {
    const tx = px + 35 + index * 228
    dot(tx, 465, 8, '#e9f1ed')
    dot(tx, 465, 6.5, color)
    text(teamName(r, side), tx + 18, 471, 17, ink, 550, 'left', 185)
  }
  block(px + 25, 499, pw - 50, 1, '#344243')
  const number = f?.p.filter((p) => p[2] !== 'ref').length
  const ball = ballLabel(f)
  const details = [
    ['화면', states[f?.state] || '수집 대기'],
    ['선수 관측', f?.state === 'play' ? number + '명' : '–'],
    ['공', ball],
    ...(poses
      ? [
          [
            modelName(f.pose) + (f.contact?.second ? ' + MoveNet' : ''),
            touchLabel(f) || '관절 ' + f.joints.length + '명'
          ]
        ]
      : [])
  ]
  details.forEach(([title, value], i) => {
    const yp = poses ? 530 + 35 * i : 538 + 42 * i
    text(title, px + 28, yp, i === 3 ? 16 : 18, dim)
    text(
      value,
      px + pw - 27,
      yp,
      i === 3 ? 18 : 20,
      (i === 2 && f?.b.length) || (i === 3 && f?.contact) ? lime : ink,
      650,
      'right',
      282
    )
  })
  block(40, 682, 1520, 4, '#334145')
  const portion = Math.max(0, Math.min(1, (t - r.settings.start) / (r.settings.end - r.settings.start)))
  block(40, 682, 1520 * portion, 4, lime)
  dot(40 + 1520 * portion, 684, 5, lime)
  text('현재까지 수집', 40, 731, 18, dim, 600)
  const line = latest
    ? [
        time(latest.t, true),
        teamName(r, latest.side),
        displayPlayer(latest.player, latest.no) || (latest.track ? 'T' + latest.track : ''),
        types[latest.type] + (latest.source === 'motion' && !latest.reviewed ? ' 후보' : ''),
        latest.nameSource === 'lineup' || latest.numberSource === 'lineup'
          ? (latest.numberSource === 'jersey' ? '유니폼 번호 · ' : '') + lineupName(ed)
          : latest.no && latest.numberSource === 'reference'
            ? '등번호 출처  경기표'
            : latest.numberSource === 'jersey'
              ? '유니폼 확인'
              : ''
      ]
        .filter(Boolean)
        .join('   ·   ')
    : ''
  text(line || '동작 기록 대기', 197, 731, 21, ink, 650, 'left', 800)
  text(
    '공 위치 관측   ' +
      stats.totals.ball.toLocaleString('ko-KR') +
      ' / ' +
      stats.totals.play.toLocaleString('ko-KR') +
      '장',
    1558,
    731,
    18,
    dim,
    600,
    'right',
    455
  )
  const label = stats.final ? '종료 확인' : score ? '점수 잠정' : '점수 미확인'
  text(
    label +
      '   ·   ' +
      (video ? '녹화 화면과 위치 표시' : '관측 좌표 재생') +
      '   ·   공중 높이와 가려진 위치는 측정하지 않습니다.',
    40,
    778,
    16,
    dim,
    500,
    'left',
    984
  )
  text(
    '분석 구간   ' + time(r.settings.start, true) + ' – ' + time(r.settings.end, true),
    1558,
    778,
    16,
    dim,
    500,
    'right'
  )
  if (video && creditLink(r)) {
    const credit = approvedCredits[r.credit.author]
    const by = r.credit.license === 'CC BY 3.0'
    text(
      (credit || r.credit.author) +
        ' · 장면 발췌 및 분석 정보 추가' +
        (by ? ' · https://creativecommons.org/licenses/by/3.0/' : ''),
      40,
      815,
      14,
      dim,
      500,
      'left',
      1510
    )
    text(r.credit.url, 40, 840, 13, dim, 450, 'left', 1515)
  }
  return output
}
