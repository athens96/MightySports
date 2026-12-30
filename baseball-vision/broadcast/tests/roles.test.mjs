import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { layout } from '../engine/actors.mjs'
import { RoleVotes, roleNet } from '../engine/role-net.mjs'
import { roleWeights } from '../prepare-vision.mjs'

// Real poses from two public-domain broadcasts, with the answers of the
// training code for the same weights: [highest probability, "nobody"].
const scenes = JSON.parse(readFileSync(new URL('./roles-fixture.json', import.meta.url))).map((s) => ({
  ...s,
  people: s.people.map(([id, x, y, w, h, , ...j]) => ({
    id, x, y, w, h,
    joints: Array.from({ length: 17 }, (_, k) => ({ x: j[k * 3], y: j[k * 3 + 1], c: j[k * 3 + 2] }))
  }))
}))
const net = roleNet(await roleWeights())
const ground = { field: true, grass: 0.2, clay: 0.1, dx: 0, dy: 0, ms: 0 }
const copy = (s) => s.people.map((p) => ({ ...p }))

test('the browser gives the same probabilities as the training code', () => {
  for (const s of scenes)
    net(s.people).forEach((g, k) => {
      assert.ok(Math.abs(g.p - s.network[k][0]) < 0.001)
      assert.ok(Math.abs(g.all[0] - s.network[k][1]) < 0.001)
    })
})
test('the weights may sit anywhere inside a larger buffer', async () => {
  const file = await roleWeights()
  const pool = Buffer.alloc(file.length + 7)
  file.copy(pool, 3)
  const [p] = roleNet(pool.subarray(3, 3 + file.length))(scenes[0].people)
  assert.equal(p.who.id, scenes[0].roles[0])
})
test('the network names the battery, and nobody in a scene without one', () => {
  for (const s of scenes) {
    const view = layout(copy(s), { ...ground, roleNet: net })
    if (s.roles[0] === null) assert.notEqual(view.view, 'plate')
    else assert.deepEqual([view.pitcher, view.batter, view.catcher].map((p) => p.id), s.roles)
  }
})
test('a replay filmed from close by is not a delivery', () => {
  const [s] = scenes
  const k = 400 / s.people.find((p) => p.id === s.roles[1]).h
  const near = s.people.map((p) => ({
    ...p,
    ...{ x: (p.x - 480) * k + 480, y: (p.y - 270) * k + 270, w: p.w * k, h: p.h * k },
    joints: p.joints.map((j) => ({ x: (j.x - 480) * k + 480, y: (j.y - 270) * k + 270, c: j.c }))
  }))
  const view = layout(near, { ...ground, roleNet: net })
  assert.ok(!view.batter)
})

// A network that repeats fixed opinions: one row per person, [pitcher, batter, catcher].
const says = (people, rows) =>
  [0, 1, 2].map((k) => ({ seen: people, all: [1 - rows.reduce((a, r) => a + r[k], 0), ...rows.map((r) => r[k])] }))
const [a, b, c, runner] = [1, 2, 3, 4].map((id) => ({ id }))

test('a runner in front does not become the pitcher for one picture', () => {
  const votes = new RoleVotes()
  const battery = [[0.95, 0, 0], [0, 0.95, 0], [0, 0, 0.95]]
  for (let ms = 1000; ms < 1600; ms += 100) votes.vote(says([a, b, c], battery), ms, 1000)
  const mixed = votes.vote(says([a, b, c, runner], [[0.05, 0, 0], [0, 0.95, 0], [0, 0, 0.95], [0.9, 0, 0]]), 1600, 1000)
  assert.equal(mixed[0].who, a)
  const alone = votes.vote(says([b, c, runner], [[0, 0.95, 0], [0, 0, 0.95], [0.95, 0, 0]]), 1700, 1000)
  assert.ok(alone[1].who === b && alone[1].p > 0.9)
})
test('a new shot starts without the opinions of the last one', () => {
  const votes = new RoleVotes()
  for (let ms = 0; ms < 600; ms += 100) votes.vote(says([a, b], [[0.95, 0, 0], [0, 0.95, 0]]), ms, 0)
  const next = votes.vote(says([a, b], [[0, 0.9, 0], [0.9, 0, 0]]), 600, 600)
  assert.ok(next[0].who === b && next[0].p > 0.89 && next[1].who === a)
})
test('home plate stays in view while the pitcher is hidden for a moment', () => {
  const [s] = scenes
  const [p, ...others] = s.roles
  const votes = new RoleVotes()
  const at = (ms, people) => layout(people.map((q) => ({ ...q })), { ...ground, ms, roleNet: net }, false, votes, 0)
  for (let ms = 0; ms < 400; ms += 100) assert.equal(at(ms, s.people).pitcher.id, p)
  const seen = (net) => (people) => {
    const g = net(people)
    g[0] = { ...g[0], who: null, p: 1, all: g[0].all.map((_, i) => +!i) }
    return g
  }
  const rest = s.people.filter((q) => q.id !== p)
  const hidden = layout(rest.map((q) => ({ ...q })), { ...ground, ms: 400, roleNet: seen(net) }, false, votes, 0)
  if (hidden.view === 'plate') assert.ok(!hidden.pitcher && others.includes(hidden.batter.id))
  assert.equal(hidden.view, 'plate')
  const later = layout(rest.map((q) => ({ ...q })), { ...ground, ms: 1200, roleNet: seen(net) }, false, votes, 0)
  assert.notEqual(later.view, 'plate')
})
