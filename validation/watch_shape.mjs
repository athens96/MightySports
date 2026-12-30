// Only predictions are available here. Labels are opened after this process exits.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { foot } from '../tools/sources.mjs'
import { auditTimeline } from '../tools/watch-audit.mjs'

const { empty } = await import(new URL('match.mjs', foot))
const { soccerReader } = await import(new URL('commentary.mjs', foot))
const { coachingMoment } = await import(new URL('tactics.mjs', foot))
const folder = process.argv[2]
for (const file of readdirSync(folder)
  .filter((name) => /^D_[\d_]+\.json$/.test(name))
  .sort()) {
  const { result: record, seq } = JSON.parse(readFileSync(join(folder, file), 'utf8'))
  const cues = [],
    ed = empty(),
    read = soccerReader()
  const stats = auditTimeline(
    record.frames.map((f) => f.t),
    (t) => read(record, ed, t),
    {
      onCue({ cue: c, shown }) {
        const end = c.board?.time ?? c.captured ?? c.at
        const m = coachingMoment(record, ed, end, c.side)
        const trend = m.trend
        if (!m.last.frame.overhead) return
        if (
          !trend?.kind ||
          c.phase !== trend.title ||
          c.board.ball ||
          c.board.owner ||
          c.start !== trend.start ||
          c.passIds ||
          shown < end
        )
          throw new Error(file + ' ' + shown + ' ' + c.phase)
        const { kind, start, tracks } = trend
        const axis = kind === 'width' ? 1 : kind === 'depth' ? 0 : trend.axis
        const sign = Math.sign(kind === 'width' ? trend.width : kind === 'depth' ? trend.length : trend.shift)
        cues.push({
          shown,
          side: c.side,
          scene: c.scene,
          start,
          end,
          kind,
          axis,
          sign,
          ids: tracks.map((p) => p.id)
        })
      }
    }
  )
  if (stats.invalid || stats.frames !== record.frames.length) throw Error(file)
  console.log(JSON.stringify({ seq, cues, displayed: stats.cues, brief: stats.underOne, invalid: stats.invalid }))
}
