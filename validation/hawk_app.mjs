// Exercise the same court predicate without manufacturing player tracks or timestamps.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { endianness } from 'node:os'

const script = readFileSync(new URL('../web/court-tennis.mjs', import.meta.url), 'utf8')
const shape = JSON.parse(readFileSync(new URL('../web/court-geometry.json', import.meta.url), 'utf8'))
const [length, width] = shape.tennis.size
if (length !== 23.77 || width !== 10.97 || endianness() !== 'LE') throw Error('unknown court or coordinate format')
if (!script.includes('const kind = direction(old, p)') || !script.includes('center = width / 2'))
  throw Error('court caller changed')
const [source, ...rest] = script.match(/function direction\(a, b\) \{[\s\S]*?\n\}/g) || []
if (!source || rest.length) throw Error('ambiguous direction predicate')
const center = width / 2
const direction = runInNewContext('(' + source + ')', { center }, { timeout: 500 })
const data = readFileSync(0)
if (!data.length || data.length % 16) throw Error('incomplete pair')
const target = Buffer.alloc(data.length / 16)
const names = ['middle', 'cross', 'line']
for (let i = 0; i < target.length; i++) {
  const a = data.readDoubleLE(i * 16),
    b = data.readDoubleLE(i * 16 + 8)
  if (!Number.isFinite(a + b) || Math.max(Math.abs(a), Math.abs(b)) > 10)
    throw Error('unobserved lateral coordinate')
  const code = names.indexOf(direction({ y: center + a }, { y: center + b }))
  if (code < 0) throw Error('unknown tennis result')
  target[i] = code
}
process.stdout.write(target)
