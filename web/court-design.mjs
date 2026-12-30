import { clock, targetBounds } from './court-schema.mjs'
import { clamp, dist, located, meter } from './court-math.mjs'
import { chart, renderCourt, mapClick } from './court-render.mjs'
import { putDesign, reviewDesigns, placementStatus } from './court-plan.mjs'

export const openDialog = (dialog) => {
  if (!dialog.open) {
    if (dialog.showModal) dialog.showModal()
    else dialog.setAttribute('open', '')
  }
}
export const closeDialog = (dialog) => {
  if (dialog.close) dialog.close()
  else dialog.removeAttribute('open')
}

export function designPanel(doc, s, act, kit) {
  const { box, n, b, btn, muted } = kit
  const { history: h, side, report } = s
  const { sport } = h.record
  const rows = reviewDesigns(h, { side, until: s.time, from: report.from, collecting: !!s.job })
  const frame = report.now
  const exists = rows.find((x) => x.t === frame.t)
  const edit = btn(exists ? '배치 수정' : '선수 배치 설계', () => act.design(), 'placeTeam', 'primary')
  edit.disabled =
    frame.status !== 'play' ||
    !frame.players.some((p) => p.side === side && located(p) && !p.estimated && !p.outside)
  const list = box('list')
  list.id = 'designList'
  const result = box('info-box', box('row', b('목표 위치'), edit))
  result.append(
    muted(
      edit.disabled
        ? '이 팀의 코트 위치가 보이는 시각에서 시작하세요.'
        : sport === 'basketball'
          ? '컷인·코너 이동 등 패스 뒤의 공간을 설계하세요.'
          : '타점 이후의 복귀 위치나 네트 접근 경로를 지정하세요.'
    )
  )
  const removed = s.removedDesign
  if (removed?.side === side && removed.t >= report.from && removed.t <= s.time + 1e-7) {
    result.append(
      box('row', muted(clock(removed.t) + ' 배치 취소됨'), btn('되돌리기', act.undoDesign, 'undoDesign'))
    )
  }
  if (!rows.length) return result
  const sorted = rows.reverse()
  const size = 4
  function page(index) {
    list.replaceChildren()
    for (const row of sorted.slice(index, index + size)) {
      const begin = btn(clock(row.t), () => act.goto(row.t), '', 'link')
      const state = designResult(row)
      const end = btn(state, () => act.goto(row.end), '', 'link')
      end.dataset.reviewTarget = String(row.t)
      begin.disabled = Boolean(s.job)
      end.disabled = !!s.job || !['ready', 'missing'].includes(row.status)
      const cancel = btn('배치 취소', () => act.cancelDesign(row.t), '', 'link')
      cancel.dataset.cancelDesign = String(row.t)
      cancel.setAttribute('aria-label', clock(row.t) + ' 배치 취소')
      const card = box('designResult', box('row', begin, end, cancel))
      card.append(muted(row.seconds + '초 뒤 · 반경 ' + meter(row.radius)))
      if (row.note) card.append(n('p', row.note))
      card.append(
        n(
          'p',
          row.rows
            .map((p) => {
              const label = h.rev.alias.get(p.id) || p.id
              return (
                label +
                ' ' +
                (p.met === true ? '도달 ' : p.met === false ? '미달 ' : '') +
                (p.distance == null ? '판단 보류' : meter(p.distance))
              )
            })
            .join(' · ')
        )
      )
      list.append(card)
    }
    if (rows.length > size) {
      const a = btn('최근', () => page(index - size)),
        z = btn('이전', () => page(index + size))
      a.disabled = index === 0
      z.disabled = index + size >= rows.length
      list.append(box('row', a, n('span', index / size + 1 + ' / ' + Math.ceil(rows.length / size)), z))
    }
  }
  page(0)
  result.append(list)
  return result
}

export function designResult(row) {
  if (row.status !== 'ready') return placementStatus[row.status]
  const held = row.rows.length - row.total
  return clock(row.at) + ' · ' + row.hit + ' / ' + row.total + '명 도달' + (held ? ' · ' + held + '명 보류' : '')
}

export function closeDesign(doc) {
  const $ = (id) => doc.getElementById(id)
  const dialog = $('planDialog'),
    canvas = $('coachMap')
  dialog.onclose = null
  if (dialog.open) closeDialog(dialog)
  for (const event of [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'lostpointercapture',
    'keydown'
  ])
    canvas['on' + event] = null
  for (const id of ['holdPlayer', 'clearTarget', 'planSave', 'planCancel']) $(id).onclick = null
  $('targetPlayer').onchange = $('targetRadius').oninput = null
  $('targetPlayer').replaceChildren()
  $('planNote').value = ''
  for (const id of ['designAt', 'targetState', 'designError']) $(id).textContent = ''
  if (canvas.getContext('2d')) canvas.width = canvas.width
}

export function designEditor(doc, history, side, frame, finish) {
  const $ = (id) => doc.getElementById(id)
  const { record } = history,
    sport = record.sport
  const dialog = $('planDialog'),
    canvas = $('coachMap'),
    select = $('targetPlayer')
  const [left, top, right, bottom] = targetBounds(sport)
  const players = frame.players.filter((p) => p.side === side && located(p) && !p.estimated && !p.outside)
  if (!players.length) return
  const limit = sport === 'basketball' ? 5 : record.config.match === 'doubles' ? 2 : 1
  const prior = record.designs?.find((x) => x.side === side && x.t === frame.t)
  const targets = new Map(prior?.targets.map((p) => [p.id, { ...p }]) || [])
  const name = (id) => history.rev.alias.get(id) || id
  $('designAt').textContent = [record.teams[side === 'A' ? 0 : 1], clock(frame.t), '관측 위치에서 시작'].join(
    ' · '
  )
  $('planNote').value = prior?.note ?? ''
  $('planNote').placeholder = sport === 'basketball' ? '패스 후 코너로 이동' : '크로스 후 중앙으로 복귀'
  $('targetRadius').value = prior?.radius ?? 1.5
  $('targetDelay').value = prior?.seconds ?? (sport === 'basketball' ? 3 : 1.5)
  $('designError').hidden = true
  select.replaceChildren(
    ...players.map((p) => {
      const a = doc.createElement('option')
      a.value = p.id
      a.textContent = name(p.id)
      return a
    })
  )
  const original = () => players.find((p) => p.id === select.value)
  const point = () => targets.get(select.value) ?? original()
  const board = chart(sport, canvas.width, canvas.height)
  let drag = null
  function draw() {
    const radius = +$('targetRadius').value || 1
    const target = targets.get(select.value),
      text = targets.size + '명 지정 · ' + name(select.value)
    const state = target
      ? '목표 ' + meter(target.x) + ' / ' + meter(target.y) + ' · 이동 ' + meter(dist(target, original()))
      : '목적지 선택'
    $('targetState').textContent = text + ' · ' + state
    $('clearTarget').disabled = !target
    $('planSave').disabled = !targets.size
    renderCourt(canvas, history, frame.t, {
      side,
      focus: select.value,
      trails: false,
      design: { targets: [...targets.values()], radius: clamp(radius, 0.25, 5) }
    })
  }
  function error(message) {
    $('designError').hidden = !message
    $('designError').textContent = message
  }
  function place(p) {
    error('')
    if (targets.size >= limit && !targets.has(select.value)) {
      error('같은 편 ' + limit + '명까지 배치할 수 있습니다.')
      return
    }
    const fix = (v) => Math.round(v * 100) / 100
    targets.set(select.value, {
      id: select.value,
      x: fix(clamp(p.x, left, right)),
      y: fix(clamp(p.y, top, bottom))
    })
    draw()
  }
  function location(e) {
    const r = canvas.getBoundingClientRect()
    if (!r.width || !r.height) return null
    return mapClick(board, {
      x: ((e.clientX - r.left) / r.width) * canvas.width,
      y: ((e.clientY - r.top) / r.height) * canvas.height
    })
  }
  canvas.onpointerdown = (e) => {
    const here = location(e)
    if (!here || e.button !== 0 || e.isPrimary === false) return
    const nearby = [...targets.values(), ...players]
      .filter((p) => players.some((q) => p.id === q.id) && dist(p, here) < 0.88)
      .sort((a, b) => dist(a, here) - dist(b, here))[0]
    if (nearby) select.value = nearby.id
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, nearby }
    canvas.focus()
    canvas.setPointerCapture?.(e.pointerId)
    draw()
  }
  canvas.onpointermove = (e) => {
    if (drag?.id !== e.pointerId || Math.hypot(drag.x - e.clientX, drag.y - e.clientY) < 4) return
    const p = location(e)
    if (p) place(p)
  }
  canvas.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return
    const p = location(e)
    if (p && (!drag.nearby || Math.hypot(drag.x - e.clientX, drag.y - e.clientY) >= 4)) place(p)
    drag = null
  }
  canvas.onlostpointercapture = canvas.onpointercancel = () => {
    drag = null
  }
  canvas.onkeydown = (e) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!delta || e.ctrlKey || e.metaKey || e.altKey) return
    const p = point()
    const step = e.shiftKey ? 1 : 0.25
    e.preventDefault()
    place({ x: p.x + delta[0] * step, y: p.y + delta[1] * step })
  }
  select.onchange = draw
  $('targetRadius').oninput = draw
  $('holdPlayer').onclick = () => place(original())
  $('clearTarget').onclick = () => {
    targets.delete(select.value)
    draw()
  }
  dialog.onclose = () => {
    if (!dialog.open) closeDesign(doc)
  }
  $('planCancel').onclick = () => closeDesign(doc)
  $('planSave').onclick = () => {
    for (const id of ['targetDelay', 'targetRadius']) {
      if (!$(id).value || !$(id).reportValidity()) return error('시간과 거리의 범위를 확인하세요.')
    }
    const row = {
      side,
      t: frame.t,
      seconds: +$('targetDelay').value,
      radius: +$('targetRadius').value,
      note: $('planNote').value.trim(),
      targets: [...targets.values()]
    }
    try {
      putDesign(record, row)
    } catch (e) {
      error(e.message)
      return
    }
    closeDesign(doc)
    finish()
  }
  openDialog(dialog)
  draw()
  canvas.focus()
}
