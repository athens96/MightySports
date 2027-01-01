import { connected } from './court-math.mjs'

// Exact, user-confirmed markers survive a v1 save. Never parse prose,
// verdicts on tactical events, or the apparent crossing of the rim.
export const resultLabels = {
  basketball: { made: '슛 성공', missed: '슛 실패' },
  tennis: { point: '득점', error: '실점' }
}

export function resultNote(sport, side, t, key) {
  if (!Object.hasOwn(resultLabels[sport], key) || !['A', 'B'].includes(side)) return
  return { t, side, tag: 'court:' + key, text: resultLabels[sport][key] }
}

export function confirmedResult(sport, note) {
  if (!note.tag?.startsWith('court:')) return false
  const key = note.tag.slice(6)
  const expected = resultNote(sport, note.side, note.t, key)
  return !!expected && note.text === expected.text
}

export function visibleResult(history, view) {
  const { record, frames } = history
  const { frame, index, time } = view
  if (!record.notes?.length || view.decision || frame.status !== 'play' || frame.t > time) return
  let result
  for (const note of record.notes) {
    if (note.t > time || time - note.t >= 1.4 || (result && note.t < result.t)) continue
    if (confirmedResult(record.sport, note)) result = note
  }
  if (!result) return
  for (let i = index; i >= 0; i--) {
    if (frames[i].t === result.t) return result
    if (frames[i].t < result.t || !connected(frames[i - 1], frames[i])) break
  }
}
