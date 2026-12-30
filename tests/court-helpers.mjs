export const xy = (x, y) => ({ x, y })
export function person(id, x, y, side = id[0]) {
  return { id, side, x, y, q: 0.93, teamQ: 0.88 }
}
export const ball = (x, y, source = 'synthetic') => ({ x, y, source, q: 0.92, projection: 'floor-ray' })
export function frame(t, players = [], own = null, pos = null, options = {}) {
  const p = players.find((a) => a.id === own)
  return {
    t,
    scene: 1,
    status: 'play',
    players,
    contact: p ? { id: own, q: 0.91, evidence: 'wrist', margin: 0.4 } : null,
    ball: pos || (p ? ball(p.x, p.y) : null),
    rims: [],
    align: 1,
    ...options
  }
}
export function record(frames, sport = 'basketball', extra = {}) {
  return {
    format: 'sports-vision.court',
    version: 1,
    sport,
    teams: ['청', '홍'],
    source: 'demo',
    config: {
      sport,
      fps: 10,
      view: 'full',
      camera: 'fixed',
      mode: 'auto',
      attack: 1,
      match: 'singles',
      anchors: [],
      colors: []
    },
    frames,
    edits: [],
    notes: [],
    duration: frames.at(-1).t + 0.1,
    ...extra
  }
}
