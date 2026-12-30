// Layout files contain normalized field geometry, not image features.
// The editor re-calibrates from the visible score on the current source.
import { graphicFields } from './lineup.mjs'
import { teamNameBoxes } from './graphics.mjs'

const fields = new Set([
  'anchor',
  'away',
  'home',
  'inning',
  'countDigits',
  'balls',
  'strikes',
  'outs',
  ...Object.keys(graphicFields),
  ...Object.keys(teamNameBoxes)
])
const full = [0, 0, 1, 1]
const valid = (box) =>
  Array.isArray(box) &&
  box.length === 4 &&
  box.every(Number.isFinite) &&
  box[0] >= 0 &&
  box[1] >= 0 &&
  box[2] > 0 &&
  box[3] > 0 &&
  box[0] + box[2] <= 1.000001 &&
  box[1] + box[3] <= 1.000001

function transform(boxes, frame, inverse) {
  if (!valid(frame) || !boxes?.anchor || !boxes?.away || !boxes?.home)
    throw new Error('팀명과 원정·홈 점수 위치가 담긴 설정이 필요합니다.')
  const [x, y, w, h] = frame
  const result = {}
  for (const [key, box] of Object.entries(boxes)) {
    if (!fields.has(key) || !valid(box) || box[2] * box[3] > 0.12)
      throw new Error('점수판 영역 설정이 올바르지 않습니다.')
    const [u, v, a, b] = box
    const next = inverse ? [(u - x) / w, (v - y) / h, a / w, b / h] : [x + u * w, y + v * h, a * w, b * h]
    if (!valid(next) || next[2] * next[3] > 0.12)
      throw new Error('점수판이 영상 영역 안에 모두 보이도록 영상 영역을 다시 지정하세요.')
    result[key] = next
  }
  return result
}

export const layoutType = 'bbvision-screen-v1'
export const placeBoxes = (boxes, area) => transform(boxes, area ?? full, false)
export const saveLayout = (boxes, area, teams, lineup) => ({
  type: layoutType,
  boxes: transform(boxes, area ?? full, true),
  teams,
  ...(lineup.length ? { lineup } : {})
})
