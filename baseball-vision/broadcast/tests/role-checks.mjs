// Diagnostics only. The detector, game state and player identification do
// not receive this table. Left and right are camera-relative, not the
// handedness of the hitter. Two side shots do not show the plate at release.
import { readFileSync } from 'node:fs'

const labels = readFileSync(new URL('../../docs/broadcast/plate-roles.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [recording, ms, position] = line.split(',')
    if (!['left', 'right', 'side_view'].includes(position) || !Number.isSafeInteger(+ms))
      throw Error('타석 위치 기준표를 확인하세요.')
    return { recording, ms: +ms, position }
  })

export function checkRoles(name, events, comparison, table = labels) {
  const checks = table.filter((a) => a.recording === name)
  const readings = new Map(comparison.rows.filter((x) => x.kind === 'pitch').map((r) => [r.ms, r]))
  const byId = new Map(events.map((e) => [e.id, e]))
  const leftOut = [],
    swapped = [],
    noPitch = [],
    otherView = []
  let correct = 0
  if (
    !checks.length ||
    checks.length !== readings.size ||
    new Set(checks.map((x) => x.ms)).size !== checks.length
  )
    throw Error('투구와 역할 대조표의 수가 다릅니다.')
  for (const { position, ms } of checks) {
    const row = readings.get(ms)
    if (!row) throw Error('대조 시각이 맞지 않습니다. ' + ms)
    if (position === 'side_view') {
      otherView.push(ms)
      continue
    }
    const e = row.status === 'found' && byId.get(row.pitchId)
    if (!e) {
      noPitch.push(ms)
      continue
    }
    const atRelease = (path) =>
      path?.reduce((a, b) => (!a || Math.abs(b.ms - e.ms) < Math.abs(a.ms - e.ms) ? b : a), null)
    const pitcher = atRelease(e.player),
      b = atRelease(e.platePlayers?.batter),
      c = atRelease(e.platePlayers?.catcher)
    if ([pitcher, b, c].some((a) => !a || Math.abs(a.ms - e.ms) > 450) || Math.abs(b.x - c.x) < 20)
      leftOut.push(ms)
    else if ((b.x < c.x ? 'left' : 'right') !== position) swapped.push(ms)
    else correct++
  }
  return { expected: checks.length - otherView.length, correct, swapped, leftOut, noPitch, otherView }
}
