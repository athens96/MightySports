// Compare recognition models on the same short parts of the two full games.
// node tests/check-recognition.mjs lmbp|marineros movenet|rtmo|ball fromSec toSec [video]
// Labels are read only after the frames have been analysed.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { decode } from '../verify.mjs'
import { PlayDetector } from '../engine/plays.mjs'
import { poseDetector } from '../engine/pose.mjs'
import { fileDetector } from '../engine/players-node.mjs'
import { ballWeights, localAssets, playerWeights, roleWeights } from '../prepare-vision.mjs'
import { marinerosLabels } from './check-marineros.mjs'

const [game, model, from, to, video] = process.argv.slice(2)
const docs = new URL('../../docs/broadcast/', import.meta.url)
const csv = (name) =>
  readFileSync(new URL(name + '.csv', docs), 'utf8')
    .trim()
    .split('\n')
    .map((r) => r.split(','))
const pitches =
  game === 'lmbp'
    ? csv('lmbp-pitches').filter((r) => r[1] === '투구').map((r) => Math.round(r[0] * 1000))
    : marinerosLabels('whole', 'reviewed').pitches.map((p) => p.ms)
const balls =
  game === 'lmbp'
    ? csv('lmbp-ball').map(([, s, x, y]) => ({ frame: Math.round(s * 30), x: +x, y: +y }))
    : ['marineros-centers', 'marineros-holdout-centers'].flatMap((f) =>
        csv(f).slice(1).map(([, , frame, x, y]) => ({ frame: +frame, x: +x, y: +y })))
const path = video ?? fileURLToPath(new URL('../../data/broadcast/' + game + '.webm', import.meta.url))
const assets = await localAssets()
const detect =
  model !== 'movenet'
    ? await fileDetector(await playerWeights(), assets, model === 'ball' && (await ballWeights()), 2, model === 'ball' && (await roleWeights()))
    : await poseDetector(...assets)
const plays = new PlayDetector({ detect })
const events = new Map(), views = {}, trio = new Map()
let people = 0, frames = 0
const skip = from * 30, count = (to - from) * 30
const began = performance.now()
let n = skip
for await (const f of decode(path, null, { width: 960, height: 540 }, 30, count, skip, true)) {
  const ms = Math.round((n++ * 1000) / 30)
  const r = await plays.scan(ms, f.data)
  frames++
  people += r.people.length
  views[r.view] = (views[r.view] ?? 0) + 1
  const roles = new Set(r.people.map((p) => p.role))
  if (r.view === 'plate') trio.set(n - 1, ['pitcher', 'batter', 'catcher'].every((k) => roles.has(k)))
  for (const e of r.events) events.set(e.id, e)
}
const list = [...events.values()]
// SAVE=file keeps the raw events so that the parts can be joined later.
if (process.env.SAVE) writeFileSync(process.env.SAVE, JSON.stringify({ from: +from, to: +to, events: list, stats: plays.stats }))
const inside = (ms) => ms >= from * 1000 + 3000 && ms < to * 1000 - 1500
const seen = list.filter((e) => e.kind === 'pitch' && !e.reverted && inside(e.ms))
const wanted = pitches.filter(inside)
const hit = wanted.filter((ms) => seen.some((e) => Math.abs(e.ms - ms) <= 500))
const near = wanted.filter((ms) => [...Array(20).keys()].some((k) => trio.get(Math.round(ms * 0.03) - k)))
const extra = seen.filter((e) => !wanted.some((ms) => Math.abs(e.ms - ms) <= 500))
const points = new Map()
for (const e of list) for (const p of e.ball ?? []) {
  const k = Math.round(p.ms * 0.03)
  points.set(k, [...(points.get(k) ?? []), p])
}
const marks = balls.filter((b) => inside(b.frame / 0.03))
const ok = marks.filter((b) => points.get(b.frame)?.some((p) => Math.hypot(p.x - b.x, p.y - b.y) <= 5))
const kinds = {}
for (const e of list) kinds[e.kind] = (kinds[e.kind] ?? 0) + 1
console.log(JSON.stringify({
  game, model, from: +from, to: +to, frames, msPerFrame: +((performance.now() - began) / frames).toFixed(1),
  pitches: wanted.length, found: hit.length, missed: wanted.filter((m) => !hit.includes(m)), extra: extra.map((e) => e.ms),
  learned: list.filter((e) => e.signals.includes('learnedBall')).map((e) => [e.kind, e.ms, e.ball.length, e.ball.map((p) => [Math.round(p.ms * 0.03), p.x, p.y])]),
  trio: near.length, balls: marks.length, ballOK: ok.length, peoplePerFrame: +(people / frames).toFixed(2), views, kinds
}))
