import { fieldRoles, clampFielder, defensePositions, readField } from './defense-map.mjs'
import { flatPark, paintDiamond, paintScheme, paintFormation } from './park-renderer.mjs'

export function alignmentEditor(get, apply) {
  const dialog = get('planDialog'),
    canvas = get('planMap'),
    preset = get('defensePreset'),
    select = get('fieldRole')
  const view = flatPark()
  const scale = view(0, 0, 0)[2]
  let field, role, kind, drag
  const current = () => field.find((p) => p.role === role)
  const layouts = [...preset.options]
    .filter((option) => !option.disabled)
    .map(({ value }) => [value, defensePositions(value)])
  function matchingPreset() {
    return (
      layouts.find(([, points]) =>
        points.every(({ x, z, role }, i) => {
          const q = field[i]
          return q.role === role && x === q.x && z === q.z
        })
      )?.[0] ?? 'custom'
    )
  }
  for (const [code, name] of Object.entries(fieldRoles)) {
    const option = document.createElement('option')
    option.value = code
    option.textContent = code + ' · ' + name
    select.append(option)
  }
  function draw() {
    const c = canvas.getContext('2d')
    if (c) {
      paintDiamond(c, view)
      paintScheme(c, view, kind)
      paintFormation(c, view, field, role)
    }
    select.value = role
    const { x, z } = current()
    get('fieldPoint').textContent =
      fieldRoles[role] +
      ' · ' +
      (x < 0 ? '좌 ' : x > 0 ? '우 ' : '중앙 ') +
      Math.abs(x).toFixed(1) +
      'm / 깊이 ' +
      z.toFixed(1) +
      'm'
  }
  function change(p) {
    Object.assign(current(), clampFielder(p))
    preset.value = matchingPreset()
    draw()
  }
  function point(e) {
    const r = canvas.getBoundingClientRect()
    if (!r.width || !r.height) return
    return view.ground(((e.clientX - r.left) * 440) / r.width, ((e.clientY - r.top) * 300) / r.height)
  }
  preset.onchange = () => {
    if (preset.value !== 'custom') field = defensePositions(preset.value)
    draw()
  }
  select.onchange = () => {
    role = select.value
    draw()
  }
  canvas.onpointerdown = (e) => {
    const p = point(e)
    if (!p || e.isPrimary === false || e.button !== 0) return
    canvas.setPointerCapture?.(e.pointerId)
    canvas.focus()
    const diff = (a) => Math.hypot(a.x - p.x, a.z - p.z)
    const nearest = field.slice().sort((a, b) => diff(a) - diff(b))[0]
    const on = diff(nearest) * scale <= 13
    if (on) role = nearest.role
    drag = { id: e.pointerId, on, x: e.clientX, y: e.clientY }
    draw()
  }
  function place(e) {
    if (!drag || drag.id !== e.pointerId) return
    if (drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return
    const p = point(e)
    if (p) change(p)
  }
  canvas.onpointermove = place
  canvas.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return
    place(e)
    drag = null
  }
  canvas.onlostpointercapture = canvas.onpointercancel = () => {
    drag = null
  }
  canvas.onkeydown = (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    const dir = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
    if (!dir) return
    e.preventDefault()
    const { x, z } = current(),
      step = e.shiftKey ? 2 : 0.5
    change({ x: x + step * dir[0], z: z + step * dir[1] })
  }
  function close() {
    drag = null
    if (dialog.open && dialog.close) dialog.close()
    else dialog.removeAttribute('open')
  }
  get('planCancel').onclick = close
  get('planSave').onclick = () => {
    const draft = readField(field)
    close()
    apply(draft)
  }
  return {
    close,
    open(value, route, title) {
      kind = route
      drag = null
      field = value ? readField(value) : defensePositions()
      preset.value = matchingPreset()
      role = 'SS'
      get('designAt').textContent = title
      draw()
      if (dialog.showModal) dialog.showModal()
      else dialog.setAttribute('open', '')
      canvas.focus()
    }
  }
}
