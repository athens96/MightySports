// A viewer's recent sentences, kept only in the current playback. Highlight
// detection is separate: a short tactical remark may never be a highlight.
const limit = 24
const answerLimit = 12

export function watchNotes({ put, instant, label, toneLabel, toneKind, signature, phrase, openProof, choiceFor, predictions=()=>[] }) {
  let serial = 0,
    items = [],
    answers = [],
    snapshot = [],
    exchanges = [],
    pairsOnly = false,
    picks = [],
    picksOnly = false,
    selected = [],
    newPicks = false,
    heldAt = 0
  const panel = put('details', '')
  panel.id = 'watchNotes'
  const summary = put('summary', '')
  const heading = put('span', '해설 다시 읽기'),
    total = put('span', '', 'sv-note-count')
  summary.append(heading, total)
  const body = put('div', '', 'sv-note-body')
  panel.append(summary, body)

  function filter(id, name) {
    const menu = put('select', '')
    menu.id = 'watchNotes' + id
    menu.setAttribute('aria-label', name)
    menu.onchange = renderRows
    return menu
  }
  const team = filter('Team', '지난 해설의 팀')
  const tone = filter('Tone', '지난 해설의 종류')
  const rows = put('div', '', 'sv-note-rows')
  const apply = put('button', '')
  apply.type = 'button'
  apply.id = 'watchNotesNew'
  apply.onclick = () => {
    load()
    rows.querySelector('button')?.focus({ preventScroll: true })
  }
  const filters = put('div', '', 'sv-note-filter')
  const toggle = put('button', '')
  toggle.type = 'button'
  toggle.id = 'watchNotesPairs'
  rows.id = 'watchNotesRows'
  toggle.setAttribute('aria-controls', rows.id)
  toggle.onclick = () => {
    picksOnly = false
    pairsOnly = !pairsOnly
    tone.value = ''
    selectList()
  }
  const mine=put('button','')
  mine.id='watchNotesChoices'
  mine.type='button'
  mine.setAttribute('aria-controls',rows.id)
  mine.onclick=()=>{
    pairsOnly=false
    picksOnly=!picksOnly
    selectList()
  }
  filters.append(team, tone, toggle, mine)
  const guide = put('p', '', 'sv-note-hint')

  function updateCount() {
    total.textContent = String(panel.open ? selected.length : items.length)
    const pending = serial - heldAt
    apply.hidden = !pending && !newPicks
    apply.textContent = newPicks ? (pending ? '새 해설과 예상 결과 보기' : '새 예상 결과 보기') :
      pending > limit ? '최신 해설 보기' : `새 해설 ${pending}개 보기`
  }

  function setOptions(menu, values, all) {
    const chosen = menu.value
    menu.replaceChildren()
    for (const [id, name] of [['', all], ...values]) {
      const option = put('option', name)
      option.value = id
      menu.append(option)
    }
    menu.value = values.has(chosen) ? chosen : ''
  }

  function renderChoice(item) {
    const {asked,question,description,agrees,entry,title}=item
    const row=put(entry?'button':'div','','sv-note-row')
    row.dataset.tone=agrees?'good':'next'
    const top=put('span','','sv-note-meta')
    const tag=agrees==null?'확인 보류':agrees?'예상대로':'다른 선택'
    top.append(put('time',instant(asked)),put('b',tag),put('span',title))
    row.append(top,put('span',question,'sv-note-question'),put('span',description,'sv-note-choice'))
    if(entry) {
      row.type='button'
      row.title='이때의 근거 보기'
      row.onclick=()=>{
        if(!selected.includes(item))return
        close()
        openProof(entry)
      }
    }
    rows.append(row)
  }

  function renderRows() {
    rows.replaceChildren()
    for (const item of selected) {
      if(picksOnly) {
        renderChoice(item)
        continue
      }
      const { id, cue, kind, category, line } = item
      if ((team.value && team.value !== cue.side) || (tone.value && tone.value !== kind)) continue
      const button = put('button', '', 'sv-note-row')
      button.type = 'button'
      button.dataset.note = String(id)
      button.dataset.tone = kind === 'alert' ? 'caution' : kind
      const top = put('span', '', 'sv-note-meta')
      top.append(
        put('time', pairsOnly ? instant(cue.reply.at)+' → '+instant(cue.at) : instant(cue.at)),
        put('b', category),
        put('span', [label(cue), pairsOnly ? cue.reply.topic : cue.phase].filter(Boolean).join(' · '))
      )
      button.append(top)
      if (pairsOnly) button.append(put('span', cue.reply.line, 'sv-note-question'))
      button.append(put('span', line, 'sv-note-sentence'))
      if(item.choice)button.append(put('span',item.choice,'sv-note-choice'))
      button.onclick = () => {
        if (!selected.includes(item)) return
        close()
        openProof(item)
      }
      rows.append(button)
    }
    if (!rows.childElementCount) rows.append(put('p', '이 조건에 맞는 해설은 아직 없어요.', 'sv-note-hint'))
    rows.scrollTop = 0
  }

  function load() {
    panel.open = true
    // Never move an existing row out from under a pointer, even when items
    // leave the bounded buffer. Updates become visible only on request.
    const copy=item=>({...item,choice:choiceFor?.(item.cue)})
    snapshot = items.map(copy)
    exchanges = answers.map(copy)
    picks = predictions().map(p=>{
      const answer=exchanges.find(x=>x.cue.reply.at===p.asked &&
        x.cue.reply.line===p.question && x.cue.scene===p.scene)
      const question=snapshot.find(x=>x.line===p.question && x.shown===p.asked && x.cue.scene===p.scene)
      const entry=p.evidence||p.separate||answer||question||p.origin
      return {...p,title:p.label,entry:entry && {...entry,pick:p.description}}
    })
    newPicks=false
    heldAt = serial
    body.replaceChildren(filters, guide, rows, apply)
    selectList()
  }

  function selectList() {
    pairsOnly = pairsOnly && exchanges.length > 0
    picksOnly = picksOnly && picks.length>0
    selected = picksOnly ? picks : pairsOnly ? exchanges : snapshot
    mine.hidden = !picks.length
    mine.setAttribute('aria-pressed',String(picksOnly))
    mine.textContent = '내 예상 '+picks.length
    team.hidden=tone.hidden=picksOnly
    toggle.hidden = !exchanges.length
    toggle.setAttribute('aria-pressed', String(pairsOnly))
    toggle.textContent = '문답만 보기 ' + exchanges.length
    if (picksOnly) {
      const count=ok=>picks.filter(p=>p.agrees===ok).length
      guide.textContent=`최근 예상 · 예상대로 ${count(true)} · 다른 선택 ${count(false)} · 확인 보류 ${count(undefined)}`
      renderRows()
      updateCount()
      return
    }
    guide.textContent = pairsOnly ?
      '최근 문답 12개까지 · 먼저 짚은 상황과 그 뒤 확인한 결과를 짝지었어요.' :
      '시청 중 표시한 최근 해설 24개까지 · 선택하면 그때의 근거를 열어요.'
    const sides = new Map(),
      kinds = new Map()
    for (const { cue, kind, category } of selected) {
      if (cue.side && label(cue)) sides.set(cue.side, label(cue))
      kinds.set(kind, category)
    }
    setOptions(team, sides, '모든 팀')
    setOptions(tone, kinds, '모든 해설')
    renderRows()
    updateCount()
  }
  function close() {
    panel.open = false
    pairsOnly = picksOnly = false
    picks = []
    snapshot = []
    exchanges = []
    selected = []
    body.replaceChildren()
    rows.replaceChildren()
    team.replaceChildren()
    tone.replaceChildren()
    newPicks=false
    heldAt = serial
    updateCount()
  }

  summary.onclick = (e) => {
    e.preventDefault()
    if (panel.open) close()
    else load()
  }

  function record(cue, key, now) {
    const line = cue[key]
    const kind = toneKind(cue, key)
    const normalized = kind + '|' + cue.side + '|' + phrase(line)
    const identity = signature(cue)
    if (
      items.some(
        (v) =>
          v.cue === cue ||
          (v.identity === identity && Math.abs(v.cue.at - cue.at) < 0.001) ||
          (now - v.shown < 14 && (v.normalized === normalized || (v.identity === identity && !cue.reply)))
      )
    )
      return
    items.unshift({
      id: ++serial,
      cue,
      tone: key,
      kind,
      identity,
      normalized,
      category: toneLabel(cue, key),
      shown: now,
      line
    })
    if (items.length > limit) items.pop()
    const r = cue.reply
    if (r?.line && r.topic && Number.isFinite(r.at) && r.at >= 0 && r.at < cue.at && cue.at <= now &&
        !answers.some(v => v.cue.reply.at === r.at && v.cue.scene === cue.scene &&
          v.cue.side === cue.side && v.cue.reply.topic === r.topic)) {
      answers.unshift(items[0])
      if (answers.length > answerLimit) answers.pop()
    }
    updateCount()
  }

  function lastLine(now) {
    const item = items[0]
    if (!item || !(item.cue.at <= now && now - item.shown >= 0 && now - item.shown <= 15)) return
    const button = put('button', '', 'sv-last-heard')
    button.type = 'button'
    button.append(
      put('span', ['방금 해설', instant(item.cue.at), label(item.cue), item.category].filter(Boolean).join(' · ')),
      put('span', item.line)
    )
    button.title = '재생을 이어 보면서 이 장면의 근거 열기'
    button.onclick = () => {
      if (items.includes(item)) openProof(item)
    }
    return button
  }

  function place(host, expand = false, anchor = null) {
    const parent = items.length || predictions().length ? host : null
    if (panel.parentElement === parent) return
    close()
    if (!parent) panel.remove()
    else {
      if (expand) load()
      parent.insertBefore(panel,anchor)
    }
  }
  function clear() {
    serial = 0
    items = []
    answers = []
    close()
    panel.remove()
  }
  return {
    record,
    newChoice() {
      if(panel.open) {
        newPicks=true
        updateCount()
      }
    },
    lastLine,
    clear,
    place,
    get open(){return panel.open},
    get available() {
      return !!items.length || !!predictions().length
    }
  }
}
