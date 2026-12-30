import { drawWatchMap } from '../web/watch-map.mjs'

const $ = (id) => document.getElementById(id)
const set = (id, value) => ($(id).textContent = value ?? '')
const show = (id, visible) => ($(id).hidden = !visible)
const book = JSON.parse($('book').textContent)
const { rows, labels, sport } = book
const names = { soccer: '축구', basketball: '농구', tennis: '테니스', baseball: '야구' }
const tone = { good: '잘한 점', caution: '주의할 점', next: '다음 수', opposition: '수비 과제' }
const num = (n) => String(n).padStart(2, '0')
const stamp = (t) => {
  const z = Math.round(t * 10)
  return `${num(Math.floor(z / 600))}:${num(Math.floor(z / 10) % 60)}.${z % 10}`
}
const teamName = (row, key) => row.sides.find((s) => s.id === key)?.name || key || ''
function make(tag, value) {
  const node = document.createElement(tag)
  node.textContent = value ?? ''
  return node
}

const clips = new Map([
  [658.9, 'compare'],
  [988.7, 'keeper'],
  [1084.2, 'contest'],
  [3499.8, 'belmont'],
  [4627.8, 'inside'],
  [4922.3, 'width']
])
const film = (r) => book.credit === 'belmont' && book.tour && clips.get(r.t)
if (rows.some(film)) {
  const opt = make('option', '영상 장면')
  opt.value = 'film'
  $('kind').append(opt)
}

for (const [stage, title] of [['attempt', '슈팅과 후보'], ['goal', '득점 장면']]) {
  if (!rows.some((r) => r.stage === stage)) continue
  const opt = make('option', title)
  opt.value = stage
  $('kind').append(opt)
}

// Picks stay in this tab, indexed by the original cue, not by a
// filtered list position. Seeing a result seals the associated question.
const picks = new Map(),
  revealed = new Set()
if (rows.some((r) => r.quiz)) {
  const opt = make('option', '한 수 예상')
  opt.value = 'quiz'
  $('kind').append(opt)
}

function ask(r, index) {
  const q = r.quiz
  const answered = rows[r.question]?.quiz
  show('prompt', q)
  set('ask', q?.ask)
  const subtitle = revealed.has(index)
    ? '이미 결과를 본 장면입니다. 이후 전개에서 근거를 다시 볼 수 있어요.'
    : q?.hint
  set('context', subtitle)
  show('context', subtitle)
  for (const i of [0, 1]) {
    const b = $('pick' + i)
    b.textContent = q?.options[i] || ''
    b.disabled = !q || revealed.has(index)
    b.setAttribute('aria-pressed', String(picks.get(index) === i))
    b.onclick = () => {
      if (!q || revealed.has(index) || index !== selected[cursor]) return
      picks.set(index, i)
      jump(r.answer)
    }
  }
  if (answered) revealed.add(r.question)
  show('decision', answered)
  const chosen = picks.get(r.question)
  const intro = chosen == null ? '' : '내 예상 · ' + answered.options[chosen] + '  /  '
  set('verdict', answered ? intro + '관측 결과 · ' + answered.options[answered.actual] : '')
  set('explanation', answered?.proof)
}

let cursor = 0,
  selected = [],
  auto = false,
  timer,
  zoom = false,
  compare = false
function stop() {
  clearTimeout(timer)
  auto = false
  $('auto').setAttribute('aria-pressed', 'false')
  set('auto', '자동 넘김')
}

function schedule() {
  clearTimeout(timer)
  if (!auto || selected[cursor + 1] == null || document.hidden) return stop()
  timer = setTimeout(
    () => {
      cursor++
      paint()
    },
    Math.max(6000, Math.min(12500, rows[selected[cursor]].line.length * 160))
  )
}

function board(which, canvas, label, snapshot, area) {
  show(which, snapshot)
  if (!snapshot) return
  set(label, stamp(snapshot.t))
  const surface = $(canvas)
  surface.setAttribute(
    'aria-label',
    (canvas === 'left' ? $('first') : $('last')).textContent +
      ' · ' +
      stamp(snapshot.t) +
      ' · ' +
      (snapshot.mapLabel || '전술판')
  )
  drawWatchMap(surface, snapshot, { annotate: true, area })
}

function pictures(row) {
  const previous = row.repeat?.before || row.before
  const area = zoom && !row.repeat ? row.area : null
  const now = compare ? row.overlay : row.now
  set('first', row.repeat ? '지난번' : row.first)
  set('last', compare ? '두 경로' : row.repeat ? '이번' : row.last || '전술판')
  board('pair', 'left', 'from', !compare && previous, area)
  board('picture', 'right', 'to', now, area)
  show('absent', !now && !previous)
  show('overlay', row.overlay)
  show('area', row.area && !row.repeat && !compare)
  $('overlay').setAttribute('aria-pressed', String(compare))
  $('area').setAttribute('aria-pressed', String(zoom))
  set('area', zoom ? '전체 배치 보기' : previous ? '확대해서 비교' : '확대해서 보기')
  const legend = $('legend')
  legend.replaceChildren()
  if (now || previous) {
    for (const side of (now || previous).sides) {
      const text = make('span', side.name)
      const dot = make('i')
      if (/^#[0-9a-f]{6}$/i.test(side.color)) dot.style.backgroundColor = side.color
      text.prepend(dot)
      legend.append(text)
    }
  }
  set(
    'notes',
    now?.mapLabel || (now?.board.screen ? '중계에 비친 위치' : now?.board.option ? '하늘색 점선 · 제안 경로' : '')
  )
}

function explain(r) {
  set('phase', r.phase)
  set('steps', r.steps?.join(' → '))
  show('steps', r.steps?.length)
  set('state', [r.source, r.state].filter(Boolean).join(' · '))
  set('origin', r.at < r.t - 0.05 ? `장면 ${stamp(r.at)}  /  해설 ${stamp(r.t)}` : '')
  $('also').replaceChildren()
  for (const [kind, line] of r.also) {
    const alternate = make('div')
    alternate.append(make('h3', tone[kind]), make('p', line))
    $('also').append(alternate)
  }
  $('facts').replaceChildren(...(r.facts || []).map((v) => make('li', v)))
  show('extra', r.facts?.length)
  show('same', r.repeat)
  set('type', r.repeat?.title)
  set('hint', r.repeat?.hint)
  set('change', r.repeat?.change)
  show('duel', r.duel?.length)
  $('duel').replaceChildren()
  for (const d of r.duel || []) {
    const half = make('div')
    half.append(make('h3', teamName(r, d.side) + ' · ' + d.title), make('p', d.why))
    $('duel').append(half)
  }
}

function paint() {
  const n = selected.length
  const r = rows[selected[cursor]]
  const pending = !r
  show('none', pending)
  show('story', !pending)
  show('browse', !pending)
  $('back').disabled = cursor <= 0
  $('forward').disabled = $('auto').disabled = cursor + 1 >= n
  $('seek').disabled = n < 2
  $('seek').max = String(Math.max(1, n))
  $('seek').value = String(cursor + 1)
  set('index', n ? `${cursor + 1} / ${n}` : '0 / 0')
  if (!r) {
    $('seek').setAttribute('aria-valuetext', '장면 없음')
    return stop()
  }
  $('seek').setAttribute('aria-valuetext', `${cursor + 1}번째 해설 · ${stamp(r.t)}`)
  $('story').dataset.tone = r.tone
  set('time', stamp(r.t))
  set('period', r.clock || r.period)
  const player = teamName(r, r.side)
  set('focus', player)
  set('score', Array.isArray(r.score) ? r.score.join(' : ') : r.score)
  set('badge', tone[r.tone])
  set('line', r.line)
  ask(r, selected[cursor])
  if ($('kind').value === 'quiz' && r.quiz && !revealed.has(selected[cursor])) stop()
  const clip = film(r)
  show('clip', clip)
  if (clip) $('clip').setAttribute('href', 'MightySports-Watch.html#' + clip)
  else $('clip').removeAttribute('href')
  show('question', r.question != null)
  show('answer', r.answer != null)
  show('earlier', r.repeat)
  zoom = compare = false
  pictures(r)
  explain(r)
  const active = $('list').querySelector('[aria-current]')
  active?.removeAttribute('aria-current')
  $('list').children[cursor]?.setAttribute('aria-current', 'step')
  schedule()
}

function step(index) {
  if (index < 0 || index >= selected.length) return
  stop()
  cursor = index
  paint()
}

function match(r) {
  const team = $('team').value
  if (team && r.side !== team) return false
  const k = $('kind').value
  if (k === 'attempt' || k === 'goal') return r.stage === k
  if (k === 'dialogue') return r.question != null || r.answer != null
  if (k === 'duel') return r.duel?.length
  if (k === 'quiz') return r.quiz || !!rows[r.question]?.quiz
  if (k === 'film') return !!film(r)
  if (k === 'repeat') return !!r.repeat
  return !k || r.tone === k
}

function filter(index = selected[cursor] ?? 0) {
  stop()
  selected = rows.flatMap((r, i) => (match(r) ? [i] : []))
  cursor = selected.findIndex((i) => i >= index)
  if (cursor < 0) cursor = Math.max(selected.length - 1, 0)
  const list = $('list')
  list.replaceChildren()
  for (const [position, i] of selected.entries()) {
    const r = rows[i]
    const item = make('button')
    item.append(make('time', stamp(r.t)), make('span', teamName(r, r.side) || tone[r.tone]), make('b', r.phase))
    item.onclick = () => {
      step(position)
      $('browse').open = false
      $('back').disabled ? $('forward').focus() : $('back').focus()
      $('story').scrollIntoView?.({ block: 'nearest' })
    }
    list.append(item)
  }
  paint()
}

function all(i) {
  $('kind').value = $('team').value = ''
  filter(i)
}

function jump(to) {
  if (to == null) return
  const pos = selected.indexOf(to)
  if (pos < 0) all(to)
  else step(pos)
}

$('clip').onclick = stop
$('question').onclick = () => jump(rows[selected[cursor]]?.question)
$('answer').onclick = () => jump(rows[selected[cursor]]?.answer)
$('earlier').onclick = () => jump(rows[selected[cursor]]?.repeat?.origin)
$('area').onclick = () => {
  stop()
  zoom = !zoom
  pictures(rows[selected[cursor]])
}
$('overlay').onclick = () => {
  stop()
  compare = !compare
  zoom = false
  pictures(rows[selected[cursor]])
}
$('reset').onclick = () => all(0)
$('auto').onclick = () => {
  if (auto) return stop()
  auto = true
  set('auto', '멈춤')
  $('auto').setAttribute('aria-pressed', 'true')
  schedule()
}
$('team').onchange = $('kind').onchange = () => filter()
$('back').onclick = () => step(cursor - 1)
$('forward').onclick = () => step(cursor + 1)
$('seek').oninput = () => step(Number($('seek').value) - 1)
for (const item of document.querySelectorAll('summary')) item.onclick = stop
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop()
})
document.addEventListener('keydown', (e) => {
  if (
    e.defaultPrevented ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey ||
    e.metaKey ||
    /INPUT|SELECT|TEXTAREA/.test(e.target?.tagName)
  )
    return
  const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (delta) {
    e.preventDefault()
    step(cursor + delta)
  }
})
const title = labels.map(([, name]) => name).join('  vs  ') || '한 경기 복기'
set('sport', names[sport] + ' · 한 경기 복기')
set('teams', title)
document.title = title + ' · 한 경기 복기'
set('duration', `${stamp(book.start)} – ${stamp(book.end)}  ·  해설 ${rows.length}개`)
for (const [id, name] of labels) {
  const opt = make('option', name)
  opt.value = id
  $('team').append(opt)
}
show('credits', book.credit === 'belmont')
function fromLink() {
  const t = Number(new URLSearchParams(location.hash.slice(1)).get('t'))
  const i = rows.findIndex((r) => r.t >= t - 0.00001)
  all(Number.isFinite(t) && t >= 0 ? (i >= 0 ? i : rows.length - 1) : 0)
}
window.addEventListener('hashchange', fromLink)
fromLink()
