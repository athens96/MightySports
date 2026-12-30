// Identical evidence ranges and exclusions for the browser and the command line.
import { clipBounds, events, intervals } from './match.mjs'
export const frameCount = (from, to, fps) => Math.ceil((to - from) * fps - 1e-7)
export function windows(record, edits, clips = [], goals = false) {
  const { start, end, skip = [] } = record.settings
  if (!record.frames.length) throw Error('완료된 표본이 없습니다.')
  const last = record.frames.at(-1).t + 1 / record.fps
  const upper = last >= end - 0.0001 ? end : last
  const ranges = [...clips]
  if (goals) {
    const log = events(record, edits, { until: upper })
    for (const e of log.filter((e) => e.type === 'goal')) {
      const bounds = clipBounds(record, e, log, upper, edits)
      if (bounds.end > bounds.start) ranges.push(bounds.start + '-' + bounds.end)
    }
  }
  let result
  try {
    result = intervals(ranges.join(','), start, upper)
  } catch {
    throw Error('분석한 영상 구간 안에서 시작과 끝을 00:02-00:06 형식으로 지정하세요.')
  }
  // A pre-analysis exclusion discards observations. A later exclusion is
  // non-destructive. Neither permits the image to enter an exported clip.
  for (const [a, b] of [...skip, ...edits.skip]) {
    result = result.flatMap(([from, to]) =>
      to <= a || b <= from
        ? [[from, to]]
        : [
            [from, a],
            [b, to]
          ].filter(([x, y]) => x < y)
    )
  }
  if (!result.length) throw Error('내보낼 장면이 없습니다. 득점이나 선택 구간과 제외 구간을 확인하세요.')
  return result
}

export function clipPlan(record, edits, input, goals) {
  const ranges = windows(record, edits, [input], goals)
  const duration = ranges.reduce((n, [a, b]) => n + b - a, 0)
  if (duration > 300.000001 || ranges.length > 120)
    throw Error('한 번에 120개 구간, 합계 5분까지 저장합니다. 긴 영상은 일괄 내보내기를 이용하세요.')
  return { ranges, duration }
}

export function reelRequest(record, edits, ranges, flat, movie, file, signal, follow = false) {
  const recordBlob = new Blob([JSON.stringify({ ...record, edits })], { type: 'application/json' })
  const sources = new Map([
    ['/demo.mp4', 'demo'],
    ['/kick.mp4', 'kick'],
    ['/api/review/video', 'review'],
    ['', 'none']
  ])
  const local = movie.startsWith('blob:') && file
  const source = local ? file.name.match(/\.[a-zA-Z0-9]+$/)?.[0].toLowerCase() : sources.get(movie)
  if (!source) throw Error('원본을 다시 연결하거나 위치만 저장하세요.')
  return {
    method: 'POST',
    signal,
    headers: {
      'X-Soccer-Local': '1',
      'X-Source': source,
      'X-Record-Bytes': String(recordBlob.size),
      'X-Flat': flat ? '1' : '0',
      ...(follow && !flat ? { 'X-Follow': '1' } : {}),
      'X-Intervals': JSON.stringify(ranges),
      'Content-Type': 'application/octet-stream'
    },
    body: local ? new Blob([recordBlob, file]) : recordBlob
  }
}
