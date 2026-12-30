import test from 'node:test'
import assert from 'node:assert/strict'
import { latestPlates, deriveGame } from '../public/game.mjs'
import { readMeasurement } from '../public/analysis.mjs'
import { league, marineros } from '../public/recorded-clips.mjs'

function until(d, end) {
  const a = d.analysis,
    v = a.vision
  const trim = (xs) => xs?.filter((r) => r.confirmed <= end)
  const limit = (arr) => arr?.map((r) => ({ ...r, end: Math.min(r.end, end) }))
  const known = (arr) => arr?.filter((r) => r.known <= end)
  return {
    ...d,
    sourceMs: end,
    spans: limit(d.spans.filter((s) => s.start <= end)),
    counts: trim(d.counts),
    events: trim(d.events),
    graphics: limit(trim(d.graphics)),
    analysis: {
      ...a,
      comparison: undefined,
      plays: known(a.plays),
      vision: {
        ...v,
        events: trim(v.events),
        follow: known(v.follow),
        banners: known(v.banners),
        zoneMarks: known(v.zoneMarks)
      }
    }
  }
}
function latest({ groups }) {
  const g = groups.at(-1)
  return [
    groups.filter((g) => !g.record && !g.held && !g.automatic && !g.last.continued).length,
    g?.record ?? g?.draft,
    g?.recap?.code,
    g?.estimate?.label,
    g?.pitches.length,
    g?.last.title,
    g?.ms
  ]
}

test('the live summary agrees with the complete ledger at release, after captions and at the end of both recordings', async () => {
  for (const sample of [league, marineros]) {
    const d = await readMeasurement(sample, false)
    const times = d.analysis.vision.events
      .filter((e) => e.kind === 'pitch')
      .filter((e, i) => !(i % 38))
      .flatMap((e) => [e.confirmed, e.ms + 7200])
    for (const t of [0, ...times, d.sourceMs]) {
      const cut = until(d, Math.min(t, d.sourceMs))
      assert.deepEqual(latest(latestPlates(cut)), latest(deriveGame(cut)), String(t))
    }
    const reviewed = await readMeasurement(sample, true)
    assert.deepEqual(latest(latestPlates(reviewed)), latest(deriveGame(reviewed)))
  }
})
