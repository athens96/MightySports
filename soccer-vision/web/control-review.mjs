// A bracket is evidence of different teams at its ends. It says nothing
// about the individual contacts in between. Never emit a match event.
import { atPlayhead, checkCoaching, frameIndex, opposite, sideOf } from './match.mjs'
import { reviewedFrame } from './ball.mjs'
import { csvCell } from './progression.mjs'

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const inside = ([x, y]) => x >= 0 && x <= 105 && y >= 0 && y <= 68
export const controlReasons = Object.freeze({
  missing: '공 미관측',
  jump: '공 위치 급변',
  intervening: '다른 선수 접촉 후보',
  out: '경기장 밖 투영',
  clear: '전환 접촉 불확실'
})
export const controlDecisions = { auto: '검토 대기', include: '직접 확인', exclude: '제외' }
export const interruptedControl = (q) => q.evidence.reason === 'missing' || q.evidence.reason === 'jump'

// Only the two endpoints indicate control. A cut or an excluded time
// range already clears the pair before it can reach this function.
function explain(frames, ed, a, b, coordinates) {
  const begin = frameIndex(frames, a.t),
    end = frameIndex(frames, b.t)
  let missing = 0,
    out = 0,
    jumps = 0,
    gap = 0,
    previous = null,
    lastSeen = a.t
  const intervening = new Set()
  for (let i = begin; i <= end; i++) {
    const f = reviewedFrame(frames[i], ed)
    if (f.b.length !== 6 || !(f.b[2] >= 0.1) || ['air', 'manual', 'flow'].includes(f.b[3])) {
      missing++
      previous = null
      continue
    }
    const xy = f.b.slice(4)
    if (!inside(xy)) {
      out++
      previous = null
      continue
    }
    const dt = f.t - lastSeen
    gap = Math.max(gap, dt)
    if (previous && distance(previous, xy) > (coordinates ? 0.6 : 1.6) + 48 * dt) jumps++
    lastSeen = f.t
    previous = xy
    if (f.owner != null && f.owner !== a.id && f.owner !== b.id && measured(f, ed, coordinates))
      intervening.add(f.owner)
  }
  return {
    total: end - begin + 1,
    missing,
    out,
    jumps,
    gap: +gap.toFixed(4),
    intervening: intervening.size,
    reason: out ? 'out' : missing ? 'missing' : jumps ? 'jump' : intervening.size ? 'intervening' : 'clear'
  }
}

export function controlCaption(q) {
  const { missing, out, jumps, gap, intervening, total } = q.evidence
  return [
    missing && '공 미관측 ' + missing + '장',
    jumps && '공 위치 급변 ' + jumps + '회',
    out && '경기장 밖 투영 ' + out + '장',
    intervening && '다른 선수 접촉 후보 ' + intervening + '명',
    q.evidence.reason === 'clear' && controlReasons.clear,
    '공 관측 ' + (total - out - missing) + '/' + total + '장',
    '최대 간격 ' + gap.toFixed(2) + '초'
  ]
    .filter(Boolean)
    .join(' · ')
}
export function controlCSV(windows) {
  const rows = [
    [
      '직전 소유(초)',
      '상대 소유(초)',
      '판독 시각(초)',
      '장면',
      '직전 선수',
      '상대 선수',
      '상대 팀',
      '검토 상태',
      '주요 사유',
      '전체 표본',
      '공 미관측',
      '공 위치 급변',
      '경기장 밖 투영',
      '다른 선수 접촉 후보',
      '최대 관측 간격(초)'
    ]
  ]
  for (const q of windows) {
    const v = q.evidence
    rows.push([
      q.start,
      q.end,
      q.known,
      q.scene,
      q.from,
      q.to,
      q.team,
      controlDecisions[q.decision],
      controlReasons[v.reason],
      v.total,
      v.missing,
      v.jumps,
      v.out,
      v.intervening,
      v.gap
    ])
  }
  return '\ufeff' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
function measured(item, ed, coordinates) {
  if (item.owner == null) return null
  const f = reviewedFrame(item, ed)
  if (f.owner == null || f.b.length !== 6 || ['flow', 'air', 'manual'].includes(f.b[3]) || !(f.b[2] >= 0.1))
    return null
  const p = f.p.find((p) => p[0] === f.owner)
  if (!p || p[2] === 'ref' || p.length !== 9) return null
  const side = sideOf(ed, p[1], p[0])
  if (side !== 'H' && side !== 'A') return null
  const foot = p.slice(7),
    ball = f.b.slice(4)
  if (!inside(foot) || !inside(ball) || distance(foot, ball) > (coordinates ? 0.95 : 2.1)) return null
  return { id: f.owner, t: f.t, side, foot, ball }
}

export function reviewWindow(ed, settings, row, review) {
  const controlReviews = (ed.controlReviews ?? []).filter((p) => p.id !== row.id)
  if (review !== 'auto') {
    const { id, scene, start, end, known: at, team: side, from, to } = row
    controlReviews.push({ id, scene, start, end, at, side, from, to, review })
  }
  checkCoaching({ ...ed, controlReviews }, settings)
  ed.controlReviews = controlReviews
}

function linked(v, q) {
  return (
    v?.at === q.known &&
    v.end === q.end &&
    v.start === q.start &&
    v.scene === q.scene &&
    v.from === q.from &&
    v.to === q.to &&
    v.side === q.team
  )
}

// Scan new measurements once, including when the review starts at the end
// of a long recording. Moving the playhead backwards filters by known time.
export function controlWindows(r, ed) {
  const coords = r.projection?.method === 'coordinates'
  const ranges = [...(r.settings.skip || []), ...(ed.skip || [])].sort((a, b) => a[0] - b[0])
  const rows = []
  let anchor,
    last,
    first,
    count = 0,
    period,
    scene,
    startIndex = 0,
    ri = 0,
    previous = null,
    source = r.frames
  const clear = () => {
    anchor = last = first = null
    count = 0
    period = scene = null
  }
  const reset = () => {
    clear()
    rows.length = 0
    startIndex = ri = 0
    previous = null
    source = r.frames
  }
  function visit(raw, visible) {
    const t = raw.t
    while (ri < ranges.length && ranges[ri][1] <= (previous?.t ?? t)) ri++
    const exclude = ranges[ri]?.[0] <= t
    const bad = !raw.map || raw.state !== 'play' || exclude
    if (
      bad ||
      raw.scene !== scene ||
      (period && raw.period && period !== raw.period) ||
      (previous && t - previous.t > 1.55 / r.fps)
    )
      clear()
    previous = raw
    if (bad) return
    scene = raw.scene
    period ||= raw.period
    const p = measured(raw, visible, coords)
    if (!p) {
      first = last = null
      count = 0
      return
    }
    const dt = p.t - (last?.t ?? p.t)
    if (
      !last ||
      p.id !== last.id ||
      p.side !== last.side ||
      dt > 0.38 ||
      distance(p.foot, last.foot) > 12 * dt + (coords ? 0.22 : 0.85) ||
      distance(p.ball, last.ball) > 7.5 * dt + (coords ? 0.025 : 0.18)
    ) {
      last = first = p
      count = 1
      return
    }
    count++
    last = p
    if (count < 2 || p.t - first.t < (coords ? 0.035 : 0.085)) return
    if (
      anchor &&
      anchor.side === opposite(p.side) &&
      anchor.id !== p.id &&
      first.t - anchor.t > 0 &&
      first.t - anchor.t <= 2.5 &&
      distance(anchor.ball, first.ball) < Math.min(45, 3 + 36 * (first.t - anchor.t))
    ) {
      const id = ['c', scene, anchor.id, p.id, anchor.t, first.t].join('/')
      rows.push({
        id,
        from: anchor.id,
        to: p.id,
        start: anchor.t,
        end: first.t,
        known: p.t,
        team: p.side,
        a: anchor.foot,
        b: first.foot,
        evidence: explain(r.frames, visible, anchor, first, coords),
        scene,
        pass: false,
        bracket: true
      })
    }
    anchor = p
  }
  let permissions = ''
  return function through(t = Infinity) {
    const visible = atPlayhead(ed, t)
    const state = JSON.stringify(Object.entries(visible.players).map(([k, p]) => [k, p.side]))
    if (
      source !== r.frames ||
      permissions !== state ||
      startIndex > r.frames.length ||
      (startIndex && r.frames[startIndex - 1] !== previous)
    )
      reset()
    permissions = state
    const end = frameIndex(r.frames, t)
    while (startIndex <= end) visit(r.frames[startIndex++], visible)
    const occupied = [...r.events, ...ed.patches].filter((e) => e.type === 'turnover' && (e.known ?? e.t) <= t)
    const marks = new Map((ed.controlReviews ?? []).map((v) => [v.id, v]))
    const results = []
    for (const row of rows) {
      if (row.known > t) break
      if (
        occupied.some(
          (e) =>
            (e.scene == null || e.scene === row.scene) &&
            Math.abs(row.end - e.t) <= 0.72 &&
            (e.track === row.to || e.other === row.from || e.side === row.team)
        )
      )
        continue
      const v = marks.get(row.id)
      results.push({ ...row, decision: linked(v, row) ? v.review : 'auto' })
    }
    return results
  }
}
