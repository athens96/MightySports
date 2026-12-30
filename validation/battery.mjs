// Run first-frame player and role recognition twice, resetting the reader for every image.
// Only raw player model results can be reused. No neighboring pictures or GT inputs.
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const [directory, model] = process.argv.slice(2)
const engine = (name) => import(pathToFileURL(path.resolve(directory, name)).href)
const { PlayDetector } = await engine('plays.mjs')
const { inspectField, width, height } = await engine('field.mjs')
const { nativePlayers } = await engine('players-node.mjs')
const { roleNet } = await engine('role-net.mjs')
const native = await nativePlayers(model, 2)
const classifier = roleNet(readFileSync(path.join(directory, 'roles.bin')))
const pack = (p) => [p.x, p.y, p.w, p.h, p.role ?? 'none', !!p.official]
const n = width * height * 4
const limit = process.argv.includes('--repeat')

async function inspect(pixels) {
  const cache = new Map()
  const info = inspectField(pixels)
  async function infer(picture, crop) {
    if (picture !== pixels) throw Error('unexpected frame')
    const key = crop === undefined ? 'full' : JSON.stringify(crop)
    if (!cache.has(key)) cache.set(key, await (crop === undefined ? native(picture) : native.detail(picture, crop)))
    return structuredClone(cache.get(key))
  }
  async function scan(use, direct = false) {
    const detect = direct ? (x) => native(x) : (x) => infer(x)
    detect.detail = direct ? (x, crop) => native.detail(x, crop) : (x, crop = {}) => infer(x, crop)
    if (use) detect.roles = classifier
    const reader = new PlayDetector({ detect })
    const row = await reader.scan(0, pixels)
    if (row.ms !== 0 || row.ball.length !== 0) throw Error('unexpected first-frame state')
    return { view: row.view, sampled: !!row.poseSample, people: row.people.map(pack) }
  }
  const learned = await scan(true)
  const rules = await scan(false)
  if (limit) {
    for (const [method, expected] of [[true, learned], [false, rules]]) {
      const q = await scan(method, true)
      if (JSON.stringify(q) !== JSON.stringify(expected)) throw Error('cached inference changed result')
    }
  }
  const raw = await infer(pixels)
  const whole = raw.map(pack)
  return { field: info.field, black: info.black, learned, rules, whole }
}

let at = 0
const pixels = Buffer.alloc(n)
for await (const chunk of process.stdin) {
  let j = 0
  while (j < chunk.length) {
    const k = Math.min(n - at, chunk.length - j)
    chunk.copy(pixels, at, j, j + k)
    at += k
    j += k
    if (at !== n) continue
    const row = await inspect(pixels)
    if (!process.stdout.write(JSON.stringify(row) + '\n')) await once(process.stdout, 'drain')
    at = 0
  }
}
if (at) throw Error('partial video frame')

