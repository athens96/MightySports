// Keep the pitch, and the evidence gathered while the player straightens
// up, on separate clocks. The tail contains only later measured poses.
export const tailHorizon = 1500
export const tailSamples = 18
export function actorPath(e) {
  return e.pitcherTail ? e.player.concat(e.pitcherTail) : e.player
}
export function motionEnd(e) {
  return e.batterWalk?.at(-1)?.ms ?? e.pitcherTail?.at(-1)?.ms ?? e.endMs
}
