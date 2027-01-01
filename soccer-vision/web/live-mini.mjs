import { atPlayhead, frameIndex } from './match.mjs'
import { motionBreak } from './motion.mjs'
import { soccerReader } from './commentary.mjs'
import { liveSoccerMap } from './pitch.mjs'

// The commentary reader is stateful. Reading older samples on it would reset
// the match token and interrupt the current call.
export function liveMiniSamples() {
  const read = soccerReader()
  return (record, edits, focus, from, to) => {
    const { frames, settings, fps } = record
    const start = frameIndex(frames, from.t)
    const end = frameIndex(frames, to.t)
    // Limit catch-up to half a second plus timestamp rounding. Check each
    // interval against the same observation tolerance as fieldMotion.
    if (
      start < 0 ||
      end <= start ||
      frames[start - 1]?.t === from.t ||
      frames[start].t !== from.t ||
      frames[end].t !== to.t ||
      to.t - from.t > 0.51 ||
      motionBreak(edits, settings, from.t, to.t)
    )
      return null
    const first = frames[start]
    const samples = []
    for (let i = start; i <= end; i++) {
      const f = frames[i]
      if (
        f.state !== 'play' ||
        f.scene !== first.scene ||
        f.period !== first.period ||
        !!f.map !== !!first.map ||
        !!f.calibrated !== !!first.calibrated ||
        (i > start && !(f.t > frames[i - 1].t && f.t - frames[i - 1].t <= 1.38 / fps))
      )
        return null
      if (i === start || i === end) continue
      const cue = read(record, edits, f.t, focus)
      const board = liveSoccerMap(record, atPlayhead(edits, f.t), f.t, cue)
      if (!board) return null
      // Revision counters belong to each reader. The caller already checked
      // both endpoints against the active commentary revision.
      samples.push({ ...cue, revision: from.revision, board })
    }
    return samples
  }
}
