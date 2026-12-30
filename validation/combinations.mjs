// The two replays use the frozen app events and the coordinate samples only.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const read = (name) => import(pathToFileURL(path.join(process.argv[2], name + '.mjs')))
const { empty } = await read('match')
const { tacticSequences } = await read('tactics')
const r = JSON.parse(fs.readFileSync(0, 'utf8'))
const events = new Map(r.events.map((v) => [v.id, v]))
const ids = (q) => q.eventIds.filter((key) => events.get(key).type === 'pass')

function confirmed(first, second) {
  const until = events.get(second).known
  const visible = { ...r,
    settings: { ...r.settings, end: until + 1 / r.fps },
    frames: r.frames.filter((v) => v.t <= until + 1e-7),
    events: r.events.filter((v) => v.known <= until + 1e-7)
  }
  const list = tacticSequences(visible, empty(), until)
  return list.some((v) => v.kind === 'oneTwo' && ids(v)[0] === first && ids(v)[1] === second)
}
const out = []
for (const card of tacticSequences(r, empty())) {
  const passes = ids(card)
  if (!passes.length) continue
  const named = card.kind === 'oneTwo'
  if (named && passes.length < 2) throw new Error('incomplete return')
  out.push({ scene: card.scene, side: card.team, kind: card.kind, known: card.known,
    events: card.eventIds, passes, live: named ? confirmed(passes[0], passes[1]) : null })
}
process.stdout.write(JSON.stringify(out))

