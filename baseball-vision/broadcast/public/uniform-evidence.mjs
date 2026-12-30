// A uniform identifies a side during an observed interval. Several stretches
// may belong to one track, with no side implied between those stretches.
export function sideAt(uniform, ms) {
  if (uniform?.spans.some((s) => ms >= s.first && ms <= s.last)) return uniform.role
}
export function uniformText(tag) {
  return tag
    ? '유니폼 기준 ' + (tag.role === 'attack' ? '공격' : '수비') + ' 추정 · ' + tag.hits + '회 관찰'
    : ''
}
const torso = (p) => p.joints && [0, 1, 2, 3, 12, 13, 14, 15].every((i) => p.joints[i] >= 0)
export function validUniform(e, parent) {
  if (
    !['run', 'stance'].includes(e.kind) ||
    e.view !== 'running' ||
    parent?.kind !== 'pitch' ||
    e.ms < parent.ms ||
    e.ms - parent.ms > 9500
  )
    return false
  return validComparison(e, parent, e.uniform)
}
export function validWalkMatch(pitch, walk) {
  if (
    !walk ||
    walk.kind !== 'walk' ||
    !['pitch', 'repeat'].includes(pitch.kind) ||
    pitch.ms <= walk.endMs ||
    pitch.ms - walk.endMs > 22500 ||
    pitch.walkMatch?.id !== walk.id
  )
    return false
  return validComparison(walk, pitch, pitch.walkMatch)
}
function validComparison(e, parent, tag) {
  if (
    !tag ||
    parent.view !== 'plate' ||
    !['attack', 'defense'].includes(tag.role) ||
    (tag.role === 'defense' && e.signals.includes('batterRun')) ||
    !Number.isInteger(tag.hits) ||
    !Array.isArray(tag.spans) ||
    !tag.spans.length ||
    tag.spans.length > 9
  )
    return false
  for (const path of [parent.player, parent.platePlayers?.batter]) {
    if (
      !path ||
      path.filter((p) => p.ms >= parent.ms - 1600 && p.ms <= parent.ms + 450 && torso(p)).length < 3
    )
      return false
  }
  let previous = -1,
    hits = 0
  for (const span of tag.spans) {
    if (
      !span ||
      !Number.isInteger(span.hits) ||
      span.hits < 4 ||
      !Number.isInteger(span.first) ||
      !Number.isInteger(span.last) ||
      span.first <= previous ||
      span.last - span.first < 150 ||
      span.last - span.first > (span.hits - 1) * 210
    )
      return false
    const points = e.player.filter((p) => p.ms >= span.first && p.ms <= span.last && torso(p))
    if (
      points.length < span.hits ||
      points[0].ms !== span.first ||
      points.at(-1).ms !== span.last ||
      points.some((p, i) => i && p.ms - points[i - 1].ms > 210)
    )
      return false
    previous = span.last
    hits += span.hits
  }
  return hits === tag.hits
}
