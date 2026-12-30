import { readFileSync } from 'node:fs'
export function slideFrames() {
  const data = readFileSync(new URL('../../docs/broadcast/marineros-slides.csv', import.meta.url), 'utf8')
  return data
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => {
      const [scene, f, rx, ry, r, dx, dy, d, phase] = line.split(',')
      return { scene, frame: +f, phase, runner: [+rx, +ry, +r], defense: [+dx, +dy, +d] }
    })
}

export function checkSlides(events) {
  const runs = events.filter((e) => e.kind === 'run' || e.kind === 'stance')
  const scenes = new Map()
  for (const row of slideFrames()) {
    if (!scenes.has(row.scene)) scenes.set(row.scene, [])
    scenes.get(row.scene).push(row)
  }
  const result = []
  for (const [scene, rows] of scenes) {
    const candidates = []
    for (const e of runs) {
      if (e.endMs * 0.03 < rows[0].frame - 2 || e.startMs * 0.03 > rows.at(-1).frame + 2) continue
      for (const role of ['runner', 'defense']) {
        const other = role === 'runner' ? 'defense' : 'runner'
        const points = rows
          .map((r) => {
            const p = e.player
              .filter((p) => Math.abs(Math.round(p.ms * 0.03) - r.frame) <= 2)
              .sort((a, b) => Math.abs(a.ms * 0.03 - r.frame) - Math.abs(b.ms * 0.03 - r.frame))[0]
            if (!p) return
            const dist = (k) => Math.hypot(p.x - r[k][0], p.y - r[k][1])
            const err = dist(role)
            if (err >= dist(other) || err > Math.max(6, r[role][2] * 0.23)) return
            return { frame: r.frame, x: p.x, y: p.y, error: err, at: p.ms }
          })
          .filter(Boolean)
        if (points.length) candidates.push({ role, id: e.id, points, found: points.length })
      }
    }
    const options = (role) => [...candidates.filter((c) => c.role === role), { found: 0, points: [] }]
    const pairs = []
    for (const runner of options('runner'))
      for (const defense of options('defense')) {
        if (!runner.id || runner.id !== defense.id) pairs.push({ runner, defense })
      }
    const best = pairs.sort((a, b) => b.runner.found + b.defense.found - a.runner.found - a.defense.found)[0]
    result.push({ scene, frames: rows.length, ...best })
  }
  return result
}
