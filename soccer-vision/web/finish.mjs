import { events, frameIndex, previousShot, types } from './match.mjs'
import { replayWindow } from './ball-route.mjs'
import { scoreChange } from './goal-replay.mjs'

const known = (e) => Math.max(e.t, e.known ?? e.t)
const calls = {
  save: '골키퍼가 슈팅을 막았습니다.',
  miss: '슈팅이 골문을 벗어났습니다.',
  block: '수비가 슈팅을 차단했습니다.',
  disallowed: '골이 인정되지 않았습니다.'
}
const decision = (e) => e.type === 'goal' || Object.hasOwn(calls, e.type)
const trusted = (e) => e.reviewed === true || e.source === 'manual' || e.source === 'caption'
const validScore = (e) => e.score?.length === 2 && e.score.every((n) => Number.isInteger(n) && n >= 0)
const recent = (e, t) =>
  known(e) <= t && t - known(e) < 3.8 && (decision(e) || ['score', 'check', 'shot'].includes(e.type))

// Caption timestamps use milliseconds while the 6 Hz frames keep four
// decimals. Only use a matching frame when the viewer has reached it.
export function scoreFrame(record, at, t) {
  const i = frameIndex(record.frames, at)
  const next = record.frames[i + 1]
  return next && next.t <= t && Math.round(next.t * 1000) / 1000 === at ? i + 1 : i
}

// Keep caption votes on their original frames. Resolving them at playback
// keeps the event log, player totals and already streamed frames immutable.
function captionFinish(r, ed, list, shot, start, index, t, base) {
  if (shot.source !== 'motion' || shot.reviewed || shot.known == null || shot.scene == null) return
  if (r.frames[start].t !== shot.t || shot.known <= shot.t) return
  let measured = 0
  let kind, first, at
  for (let i = start; i <= index; i++) {
    const q = r.frames[i]
    if (!q.map || q.scene !== shot.scene) return
    if (q.t <= shot.known && q.b?.[2] >= 0.2 && !['flow', 'manual'].includes(q.b[3])) measured++
    if (!q.shotCaption) continue
    if (q.t <= shot.known || !['miss', 'save', 'disallowed'].includes(q.shotCaption)) return
    if (kind && kind !== q.shotCaption) return
    kind = q.shotCaption
    first ??= q.t
    if (q.t - first >= 0.4) at ??= q.t
  }
  if (measured < 3 || at == null || at - shot.known > 2.2 || at - first > 1.5) return
  const release = r.frames[frameIndex(r.frames, shot.known)]
  if (release?.t !== shot.known || !release.b?.length || ['manual', 'flow'].includes(release.b[3])) return
  // A graphic already visible before the shot cannot identify this attempt.
  for (let i = start - 1; i >= 0 && shot.t - r.frames[i].t <= 2; i--) if (r.frames[i].shotCaption) return
  if (ed.patches.some((p) => p.id === shot.id && known(p) <= t)) return
  if (list.some((e) => e !== shot && known(e) >= shot.t && e.type !== 'note')) return
  if (Object.keys(ed.balls || {}).some((s) => +s >= shot.t && +s <= t)) return
  if (previousShot(r, ed, { t: at, side: shot.side }, list) !== shot) return
  return {
    ...base,
    at,
    age: t - at,
    kind,
    id: shot.id + '/' + kind,
    label: kind === 'miss' ? '페널티킥 실축' : types[kind],
    line: kind === 'miss' ? '페널티킥을 실축했습니다.' : calls[kind],
    source: '중계 자막'
  }
}

// A caption can arrive several seconds after the ball disappears. Animate
// the result at confirmation, never extend the ball track to meet it.
export function finishAt(r, ed, t, rows) {
  let index = frameIndex(r.frames, t)
  if (r.frames[index]?.t > t) index--
  const f = r.frames[index]
  if (f?.state !== 'play' || t < f.t || t - f.t > 1.2 / r.fps) return
  if (!rows) {
    if (![ed.patches, r.events].some((list) => list?.some((e) => recent(e, t)))) return
    const visible = ed.patches.some((e) => known(e) > t)
      ? { ...ed, patches: ed.patches.filter((e) => known(e) <= t) }
      : ed
    rows = events(r, visible, { until: t })
  }
  if (!rows.some((e) => recent(e, t))) return
  const list = rows.filter((e) => !e.hidden && !e.skipped && known(e) <= t)
  const result = list.findLast((e) => decision(e) && trusted(e))
  const change = result?.type === 'goal' && scoreChange(result, list)
  const correction =
    change?.revised != null && list.findLast((e) => known(e) === change.revised && e.type === 'score')
  const latest = list.findLast((e) => e.type === 'shot' || decision(e) || e.type === 'check')
  const e = correction && correction.t >= latest.t ? correction : latest
  if (!e || !recent(e, t) || e.correctedBall || e.transferIssue || (e.scene != null && e.scene !== f.scene)) return
  const at = known(e)
  const age = t - at
  if ([...ed.skip, ...(r.settings.skip || [])].some(([a, b]) => a <= t && b > e.t)) return
  const caption = e.source === 'caption' && e.type === 'goal'
  const start = scoreFrame(r, caption ? at : e.t, t)
  if (start < 0 || at - e.t > 12) return
  let end,
    posts = 0
  for (let i = index; i >= 0; i--) {
    if (i < start && t - r.frames[i].t > 0.55) break
    const q = r.frames[i]
    if (
      q.state !== 'play' ||
      q.scene !== f.scene ||
      q.period !== f.period ||
      q.broadcastWipe ||
      (i < index && r.frames[i + 1].t - q.t > 1.55 / r.fps)
    ) {
      if (i < start) break
      return
    }
    if (t - q.t <= 0.55 && q.map && q.posts && [0, 105].includes(q.posts[5])) {
      end ??= q.posts[5]
      if (end !== q.posts[5]) end = -1
      posts++
    }
  }
  // The score alone cannot tell which end the camera is looking at.
  const origin = r.frames[frameIndex(r.frames, e.t)]
  const base = {
    at,
    age,
    id: e.id,
    side: e.side,
    end: posts >= 2 && end >= 0 && origin?.scene === f.scene && origin.period === f.period ? end : undefined
  }
  if (e === correction || e.type === 'check' || (e === result && change?.conflict))
    return { ...base, kind: 'review', label: e === correction ? '점수 변경' : '점수 재확인' }
  if (e.type === 'shot') {
    const confirmed = captionFinish(r, ed, list, e, start, index, t, base)
    if (confirmed) return confirmed
    if (age > 2.2 || (e.source !== 'motion' && !trusted(e))) return
    return {
      ...base,
      kind: 'pending',
      label: e.reviewed || e.source === 'manual' ? '슈팅 · 결과 미확인' : '슈팅 후보 · 결과 미확인'
    }
  }
  if (!trusted(e) || e !== result) return
  if (e.type === 'goal') {
    if (!['H', 'A'].includes(e.side) || change?.revised != null) return
    if (e.source === 'caption' && !e.reviewed && (!validScore(e) || !e.score[e.side === 'H' ? 0 : 1])) return
    if (
      validScore(e) &&
      list.some(
        (q) =>
          q !== e &&
          q.type === 'goal' &&
          trusted(q) &&
          q.t <= e.t &&
          validScore(q) &&
          q.score.join() === e.score.join()
      )
    )
      return
    // A delayed graphic can belong to a different play. Require the
    // preceding uninterrupted attempt and the same goal at both times.
    if (caption && !e.reviewed && base.end != null) {
      const shot = previousShot(r, ed, e, list)
      const release = shot && r.frames[frameIndex(r.frames, known(shot))]
      if (!release?.map || release.posts?.[5] !== base.end || release.scene !== f.scene) base.end = undefined
    }
    return { ...base, kind: 'goal', label: '득점' + (validScore(e) ? '  ' + e.score.join(' : ') : '') }
  }
  return {
    ...base,
    kind: e.type,
    label: types[e.type],
    line: calls[e.type],
    source: e.reviewed ? '검토 기록' : e.source === 'caption' ? '중계 자막' : '직접 기록'
  }
}

// Use the same wipe boundaries as commentary. Restart the cursor on seek.
export function finishReader() {
  let record, edits, previous, replay
  return (r, ed, t) => {
    if (record !== r || edits !== ed || t < previous) {
      record = r
      edits = ed
      replay = replayWindow(r, ed)
    }
    previous = t
    const window = replay(t, ed)
    if (!window.waiting) return finishAt(r, window.edits, t)
  }
}
