// Optional coach annotations on the park's ground plane. These seven
// position codes are not player identities and must never enter a roster.
export const fieldRoles = {
  '1B': '1루수',
  '2B': '2루수',
  SS: '유격수',
  '3B': '3루수',
  LF: '좌익수',
  CF: '중견수',
  RF: '우익수'
}
const normal = [
  [23, 26],
  [11, 37],
  [-14, 36],
  [-23, 28],
  [-39, 70],
  [0, 85],
  [39, 70]
]
const fixed = (n) => Math.round(n * 10) / 10
const limit = Math.PI / 4
export function fence(t) {
  return 117 - 19 * t * t
}

export function clampFielder({ x, z }) {
  const angle = Math.min(limit, Math.max(-limit, Math.atan2(x, Math.max(0, z))))
  const r = Math.max(4, Math.min(fence(angle / limit) - 3, Math.hypot(x, z)))
  return { x: fixed(Math.sin(angle) * r), z: fixed(Math.cos(angle) * r) }
}

export function defensePositions(preset = 'normal') {
  return Object.keys(fieldRoles).map((role, i) => {
    let [x, z] = normal[i]
    if (preset === 'in' && i < 4) {
      x *= 0.77
      z *= 0.74
    }
    if (preset === 'deep' && i >= 4) z += 13
    if (preset === 'left' || preset === 'right') {
      const shift = i >= 4 ? 13 : i === 0 || i === 3 ? 3 : 6
      x += preset === 'left' ? -shift : shift
    }
    return { role, ...clampFielder({ x, z }) }
  })
}

export function readField(field) {
  const roles = Object.keys(fieldRoles)
  const bad = () => new Error('수비 배치에는 구장 안의 서로 다른 일곱 포지션이 필요합니다.')
  if (!Array.isArray(field) || field.length !== roles.length) throw bad()
  return roles.map((role) => {
    const row = field.find((q) => q?.role === role)
    if (!row || !Number.isFinite(row.x) || !Number.isFinite(row.z)) throw bad()
    // The editor rounds metres to a decimetre after clipping. Allow the
    // resulting rounding error at the curved fence without moving the pin.
    const { x, z } = row,
      r = Math.hypot(x, z)
    if (
      x !== fixed(x) ||
      z !== fixed(z) ||
      z < Math.abs(x) ||
      r < 3.9 ||
      r > fence(Math.atan2(x, z) / limit) - 2.89
    )
      throw bad()
    return { role, x, z }
  })
}

export function formationLabel(field) {
  return field?.map(({ role, x, z }) => fieldRoles[role] + ' ' + x + ' / ' + z + 'm').join(' · ') ?? ''
}
