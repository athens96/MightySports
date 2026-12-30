// The query contains time and coordinates, without a label, a plan, or a period boundary.
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const web = name => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const { observedMoment, observedDirection, nearestFormations, comparePlan, planDraft } = await web('tactics')
const { empty, formations, planKinds } = await web('match')
const codes = formations.map(s => s.replaceAll('-', ''))
const edits = empty()
const limit = planKinds.formation.initial
if (limit !== 8 || new Set(codes).size !== 12) throw new Error('formation configuration changed')

function rank(ctx, direction, slots) {
  const res = nearestFormations(ctx.shape.out, direction)
  if (!res.choices.length) return null
  if (res.choices.length !== 12 || ctx.reason) throw new Error('unavailable team')
  let accepted = []
  const assignments = {}
  for (const option of res.choices) {
    const code = option.formation.replaceAll('-', '')
    if (!direction) continue
    const draft = { ...planDraft(ctx, 'formation'), formation: option.formation, direction }
    const result = comparePlan(ctx, draft)
    const met = option.mean <= limit
    if (result.formation.mean !== option.mean || result.status !== (met ? 'met' : 'adjust'))
      throw new Error('plan and ranking disagree')
    if (met) accepted.push(code)
    if (slots) assignments[code] = result.formation.slots.map(slot => slot.p.id)
  }
  if (direction && res.weak !== !accepted.length) throw new Error('inconsistent distance')
  return {
    top: res.choices.slice(0, 3).map(q => q.formation.replaceAll('-', '')),
    weak: res.weak, close: res.close, distance: +res.choices[0].mean.toFixed(5),
    ...(direction ? { accepted } : { mirror: !!res.mirror, direction: res.choices[0].direction }),
    ...(slots && direction ? { assignments } : {})
  }
}

function observe([t, points], slots) {
  const f = { t, scene: 0, state: 'play', map: true, owner: null, b: [],
    p: points.map(([id, x, y]) => [id, 'H', 'player', 0, 0, 1, 1, x, y]) }
  const r = { settings: { home: 'H', away: 'A', start: 0, end: 4000, skip: [] }, frames: [f], events: [], fps: 10 }
  const ctx = observedMoment(r, edits, t, 'H', [])
  if (observedDirection(ctx.samples, 'H')) throw new Error('direction unsupported by data')
  const { out, width, depth } = ctx.shape
  const known = rank(ctx, 1, slots)
  const unknown = rank(ctx, 0, false)
  if (!!known !== !!unknown || !!known !== (out.length === 10 && width >= 15 && depth >= 12))
    throw new Error('eligibility')
  return { ids: out.map(p => p.id), width, depth, known, unknown }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { id, slots, rows } = JSON.parse(line)
  process.stdout.write(JSON.stringify({ id, codes, values: rows.map(r => observe(r, slots)) }) + '\n')
}

