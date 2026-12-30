// A pose is only valid for a visible track in the same sampled image.
const models = { rtmo: 'RTMO-s', movenet: 'MoveNet' }
const states = { near: '발목 근접', single: '한 차례 근접', touch: '접촉 후보', duel: '경합 · 보류' }
export const modelName = (key) => (Object.hasOwn(models, key) ? models[key] : '')
export const touchLabel = (f) => {
  const c = f?.contact
  if (!c) return ''
  if (c.state === 'duel') return `T${c.track} · T${c.rival} 경합 · 보류`
  return `T${c.track} · ${c.foot === 'R' ? '오른발' : '왼발'} ${states[c.state]}`
}

export function validPose(f, info) {
  if (f.joints == null && f.pose == null && f.contact == null) return true
  if (
    f.state !== 'play' ||
    !modelName(f.pose) ||
    !Array.isArray(f.joints) ||
    !f.joints.length ||
    f.joints.length > 32
  )
    return false
  const seen = new Set()
  for (const row of f.joints) {
    if (!Array.isArray(row) || row.length !== 37 || seen.has(row[0]) || !f.p.some((p) => p[0] === row[0]))
      return false
    seen.add(row[0])
    for (let i = 1; i < 37; i += 3) {
      if (!(
        Number.isInteger(row[i]) &&
        row[i] >= 0 &&
        row[i] < info.sampleWidth &&
        Number.isInteger(row[i + 1]) &&
        row[i + 1] >= 0 &&
        row[i + 1] < info.sampleHeight &&
        Number.isInteger(row[i + 2]) &&
        row[i + 2] >= 0 &&
        row[i + 2] <= 100
      ))
        return false
    }
  }
  const c = f.contact
  if (c == null) return true
  return (
    f.b.length > 0 &&
    !['air', 'flow', 'manual'].includes(f.b[3]) &&
    seen.has(c.track) &&
    f.joints.find((row) => row[0] === c.track)[c.foot === 'L' ? 33 : 36] >= 20 &&
    f.p.some((p) => p[0] === c.track && p[2] === 'player') &&
    ['L', 'R'].includes(c.foot) &&
    Object.hasOwn(states, c.state) &&
    Number.isFinite(c.weight) &&
    c.weight >= 0 &&
    c.weight <= 1 &&
    Number.isFinite(c.gap) &&
    c.gap >= 0 &&
    c.gap <= 1 &&
    (c.second == null || (c.second === 'movenet' && f.pose === 'rtmo')) &&
    (c.state === 'duel'
      ? c.track !== c.rival && f.p.some((p) => p[0] === c.rival && p[2] === 'player') && f.owner == null
      : c.rival == null) &&
    (c.state === 'touch'
      ? Number.isFinite(c.prior) && c.prior >= 0 && c.prior < f.t && f.t - c.prior <= 0.361
      : c.prior == null)
  )
}

export function poseCounts(r, ed, until = Infinity) {
  const counts = { matched: 0, touch: 0, duel: 0, second: 0, rtmo: 0, movenet: 0, items: [] }
  for (const f of r.frames) {
    if (f.t > until) break
    if (!f.joints || ed.skip.some(([a, b]) => a <= f.t && f.t < b)) continue
    counts[f.pose]++
    counts.matched++
    const c = usableContact(f, ed)
    if (!c) continue
    if (c.second) counts.second++
    if (c.state === 'touch' || c.state === 'duel') counts[c.state]++
    counts.items.push(f)
  }
  return counts
}

export function usableContact(f, ed) {
  const c = f?.contact
  if (!c || ed.balls?.[f.t] || ed.skip.some(([a, b]) => a <= f.t && f.t < b)) return null
  if (c.prior != null && (ed.balls?.[c.prior] || ed.skip.some(([a, b]) => a <= f.t && b > c.prior))) return null
  return c
}

export function poseSummary(r, ed) {
  if (!r.models?.pose) return ''
  const stats = poseCounts(r, ed)
  return `<h3>자세와 공의 근접 관측</h3>
  <p>선수와 관절을 연결한 표본 ${stats.matched}장 · RTMO-s ${stats.rtmo}장 · MoveNet ${stats.movenet}장</p>
  <p>두 모델이 같은 선수를 찾은 표본 ${stats.second}장 · 발과 공이 반복해서 가까워진 표본 ${stats.touch}장 · 경합으로 보류한 표본 ${stats.duel}장</p>
  <p>한 번 공을 만질 때 여러 장에 잡힐 수 있습니다. 근접 관측만으로 골, 도움이나 선수 신원을 확정하지 않습니다.</p>`
}

const links = [
  [0, 1],
  [0, 2],
  [2, 4],
  [1, 3],
  [3, 5],
  [0, 6],
  [1, 7],
  [6, 7],
  [6, 8],
  [8, 10],
  [7, 9],
  [9, 11]
]
export function drawJoints(ctx, f, sx, sy, chosen) {
  if (!f.joints) return
  ctx.save()
  ctx.lineCap = 'round'
  for (const [track, ...q] of f.joints) {
    const active = track === f.contact?.track || track === f.contact?.rival
    const focus = active || track === chosen || track === f.owner
    const color = f.contact?.state === 'duel' && active ? '#ffba68' : focus ? '#e6ff75' : '#87f3ff'
    const good = (i) => q[i * 3 + 2] >= 20
    const at = (i) => [sx * q[i * 3], sy * q[i * 3 + 1]]
    ctx.beginPath()
    for (const [a, b] of links) {
      if (!good(a) || !good(b)) continue
      ctx.moveTo(...at(a))
      ctx.lineTo(...at(b))
    }
    ctx.strokeStyle = '#091419b8'
    ctx.lineWidth = focus ? 3.5 : 2.2
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = focus ? 1.75 : 1.05
    ctx.stroke()
    for (let i = 0; i < 12; i++) {
      if (!good(i)) continue
      const foot = active && track === f.contact.track && i === (f.contact.foot === 'L' ? 10 : 11)
      ctx.beginPath()
      ctx.arc(...at(i), foot ? 3.4 : focus ? 1.9 : 1.25, 0, 2 * Math.PI)
      ctx.fillStyle = foot ? '#fff' : color
      ctx.fill()
      ctx.lineWidth = foot ? 1.6 : 0.65
      ctx.strokeStyle = foot ? '#0f6470' : '#061512bf'
      ctx.stroke()
    }
  }
  ctx.restore()
}

// Magnify the measured region of the same source frame. Never render an
// inferred foot or ball into an unrelated crop while a seek is pending.
export function lens(ctx, input, f, info, x = 0, y = 0, width = 300) {
  const c = f?.contact
  const row = f?.joints?.find((q) => q[0] === c?.track)
  const player = f?.p.find((p) => p[0] === c?.track)
  const k = c?.foot === 'L' ? 31 : 34
  if (!input || !row || row[k + 2] < 20 || !player || !f.b.length || f.state !== 'play') return false
  const w = input.videoWidth || input.width
  const h = input.videoHeight || input.height
  if (!w || !h) return false
  const [bx, by] = f.b,
    ax = row[k],
    ay = row[k + 1]
  const sw = info.sampleWidth,
    sh = info.sampleHeight
  const cw = Math.min(sw, sh * 2, Math.max(42, 1.35 * (player[6] - player[4])))
  const ch = cw / 2
  const left = Math.min(sw - cw, Math.max(0, (ax + bx - cw) / 2))
  const top = Math.min(sh - ch, Math.max(0, (ay + by) / 2 - ch * 0.59))
  const cx = (v) => ((v - left) * 300) / cw,
    cy = (v) => ((v - top) * 150) / ch
  const color = c.state === 'duel' ? '#ffc370' : '#d6ff6d'
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(width / 300, width / 300)
  ctx.fillStyle = '#101d23'
  ctx.fillRect(0, 0, 300, 186)
  ctx.drawImage(input, (left * w) / sw, (top * h) / sh, (cw * w) / sw, (ch * h) / sh, 0, 0, 300, 150)
  ctx.lineWidth = 1.8
  ctx.strokeStyle = '#fff'
  ctx.setLineDash([4, 3])
  ctx.beginPath()
  ctx.moveTo(cx(ax), cy(ay))
  ctx.lineTo(cx(bx), cy(by))
  ctx.stroke()
  ctx.setLineDash([])
  for (const [xx, yy, r, stroke] of [
    [bx, by, 13, '#fff'],
    [ax, ay, 6, color]
  ]) {
    ctx.beginPath()
    ctx.arc(cx(xx), cy(yy), r, 0, Math.PI * 2)
    ctx.lineWidth = 4
    ctx.strokeStyle = '#112323ce'
    ctx.stroke()
    ctx.lineWidth = 2.2
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
  ctx.lineWidth = 2
  ctx.strokeStyle = '#e7f2ef90'
  ctx.strokeRect(1, 1, 298, 184)
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  ctx.font = 'bold 16px "Apple SD Gothic Neo", "Malgun Gothic", sans-serif'
  ctx.fillText(touchLabel(f), 11, 173, 210)
  ctx.fillStyle = '#e3ecee'
  ctx.textAlign = 'right'
  ctx.font = 'bold 13px -apple-system, Helvetica, sans-serif'
  ctx.fillText(modelName(f.pose), 289, 173, 69)
  ctx.restore()
  return true
}
