// Evaluation only. The selection is conditional on a measured incoming
// pitch in a held plate view. "Unmarked" is not a verified negative.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'

const csv = (suffix) =>
  readFileSync(new URL('../../docs/broadcast/catcher-returns' + suffix + '.csv', import.meta.url), 'utf8')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((row) => row.split(','))
const clock = (ms) => Math.round(ms * 0.03)
const durations = { v1: 10353867, v2: 11901500 }
export function returnLabels(game, reviewed = false) {
  if (!Object.hasOwn(durations, game)) throw Error('경기 구분을 확인하세요.')
  const set = csv('')
    .filter((row) => row[0] === game)
    .map(([, at, track, ...values]) => {
      const points = []
      if (track !== 'unmarked') {
        for (let k = 0; k < 9; k += 3) {
          const [offset, x, y] = values.slice(k, k + 3).map(Number)
          points.push({ offset, x, y })
        }
      }
      return { ms: Number(at), track, points }
    })
  if (reviewed) {
    for (const [id, ms, offset, u, v, x, y] of csv('-review')) {
      if (game !== id) continue
      const p = set.find((p) => p.ms === Number(ms))?.points.find((p) => p.offset === Number(offset))
      if (!p || p.x !== Number(u) || p.y !== Number(v)) throw Error('송구 좌표 정정 전 값이 다릅니다.')
      p.x = Number(x)
      p.y = Number(y)
    }
  }
  return set
}

export function measureReturns(events, labels) {
  const pitches = events.filter((e) => e.kind === 'pitch')
  const returns = events.filter((e) => e.kind === 'return')
  const rows = labels.map(({ ms, track, points }) => {
    const pitchesNear = pitches.filter((e) => Math.abs(e.ms - ms) <= 180)
    const pitch = pitchesNear.length === 1 ? pitchesNear[0] : null
    const event = pitch && returns.find((e) => e.related === pitch.id)
    // Retain the original absolute frame even if release detection shifts.
    const frame = clock(ms)
    const samples = event?.ball.filter((p) => clock(p.ms) >= frame + 27 && clock(p.ms) <= frame + 112) ?? []
    const centers = points.map(({ offset, x, y }) => {
      const p = samples.find((p) => clock(p.ms) === frame + offset)
      if (!p) return { offset, status: 'missing' }
      const distance = Math.hypot(p.x - x, p.y - y)
      return {
        offset,
        status: distance <= 5 ? 'aligned' : 'offset',
        distance: Math.round(distance * 100) / 100
      }
    })
    const matched = centers.some((c) => c.status === 'aligned')
    return {
      ms,
      track,
      pitch: pitch?.ms ?? null,
      samples: samples.length,
      matched,
      side: !!event?.signals.includes('acrossInfield'),
      gap: !!event?.signals.includes('aboveFrame'),
      centers
    }
  })
  const marked = rows.filter((r) => r.track !== 'unmarked')
  const centers = marked.flatMap((r) => r.centers)
  const cases = (track) => marked.filter((r) => r.track === track)
  return {
    candidates: returns.length,
    selected: rows.length,
    marked: marked.length,
    linked: marked.filter((r) => r.pitch != null).length,
    withPath: marked.filter((r) => r.samples).length,
    withCenter: marked.filter((r) => r.matched).length,
    side: cases('side').length,
    sideAligned: cases('side').filter((r) => r.matched && r.side).length,
    above: cases('gap').length,
    aboveAligned: cases('gap').filter((r) => r.matched && r.gap).length,
    expected: centers.length,
    aligned: centers.filter((c) => c.status === 'aligned').length,
    offset: centers.filter((c) => c.status === 'offset').length,
    missing: centers.filter((c) => c.status === 'missing').length,
    unmarked: rows.length - marked.length,
    ungradedPaths: rows.filter((r) => r.track === 'unmarked' && r.samples).length,
    rows
  }
}

export function checkReturns(d, game, detail = false) {
  const a = d.analysis
  if (
    !Object.hasOwn(durations, game) ||
    Math.abs((d.recording?.durationMs ?? 0) - durations[game]) > 100 ||
    !a?.vision?.events.length ||
    a.vision.events.some((e) => e.review || e.hold) ||
    a.plays?.length
  )
    throw Error('같은 경기 전체를 분석한 검토 전 기록이 필요합니다.')
  function count(reviewed) {
    const { rows, ...summary } = measureReturns(a.vision.events, returnLabels(game, reviewed))
    return detail ? { ...summary, rows } : summary
  }
  return { original: count(false), reviewed: count(true) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [game, file] = process.argv.slice(2)
  const d = parseArchive(readFileSync(file, 'utf8'))
  console.log(JSON.stringify(checkReturns(d, game, true), null, 2))
}
