import { motionCredits } from './sport-credits.mjs'
import { sports, rows, clock, library, inspectFile, replayData } from './library.mjs'
import { parseRoute, workspaces } from './desks.mjs'
import { moments } from './moments.mjs'
import { watchBlock } from './ready.mjs'

document.querySelector('#home')?.insertAdjacentHTML('beforeend', motionCredits)
const $ = (id) => document.getElementById(id)
const el = (tag, cls = '', text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}
function button(label, fn, cls = '') {
  const b = el('button', cls, label)
  b.addEventListener('click', () => run(fn))
  return b
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', '#' + name)
  svg.append(use)
  return svg
}

const missingClips = new Set(document.documentElement.dataset.missingClips?.split(' '))
const sampleNames = { baseball: 'pitching', soccer: 'demo', basketball: 'teamtrack', tennis: 'davis' }
// Without the original clips the tactic examples still play on the board.
// A link that promises a video would not.
for (const link of document.querySelectorAll('.watch-videos a')) {
  const sport = link.hash.slice(1).split('/')[0]
  if (missingClips.has(sport === 'baseball' ? 'practice' : sampleNames[sport])) link.remove()
}
if (!document.querySelector('.watch-videos a')) document.querySelector('.watch-videos').remove()
for (const control of document.querySelectorAll('.real-video[data-view]')) {
  const sport = control.dataset.view.split(':')[0]
  if (!missingClips.has(sampleNames[sport])) continue
  for (const node of control.childNodes) {
    if (node.nodeType === 3) node.textContent = node.textContent.replace('실경기 영상', '실경기 좌표').replace('영상', '복기')
  }
}
const desks = workspaces(document)
const courtSport = (key) => key === 'tennis' || key === 'basketball'
const hasCourts = () => Boolean(catalog?.engines?.courts)
const storage = Promise.resolve()
  .then(() => library(window.indexedDB))
  .catch(() => null)
const box = $('box')
let shield=false
const resultKey='sports-vision-hide-results'
try { shield=localStorage.getItem(resultKey)==='1' } catch { /* private browsing */ }
$('hideResults').onclick=()=>{
  shield=!shield
  try { localStorage.setItem(resultKey,shield?'1':'0') } catch { /* keep the choice for this page */ }
  render()
}
let filter = 'all',
  catalog = null,
  local = [],
  db = null,
  asked = false,
  movieSport,
  movieWatch = false,
  timer,
  sequence = 0
function notify(message) {
  clearTimeout(timer)
  $('notice').textContent = message
  $('notice').hidden = false
  timer = setTimeout(() => ($('notice').hidden = true), 4600)
}
async function run(fn) {
  $('problem').hidden = true
  try {
    await fn()
  } catch (err) {
    const message =
      err.name === 'QuotaExceededError'
        ? '브라우저의 보관 공간이 부족합니다. JSON을 파일로 저장하세요.'
        : err.message || '기록을 확인할 수 없습니다.'
    if (box.open) {
      $('problem').textContent = message
      $('problem').hidden = false
    } else notify(message)
  }
}
function modal(title, ...nodes) {
  $('title').textContent = title
  $('problem').hidden = true
  $('body').replaceChildren(...nodes)
  if (!box.open) box.showModal()
}
$('close').onclick = () => box.close()
box.addEventListener('close', () => {
  if (!box.open) $('body').replaceChildren()
})

function marks() {
  for (const key of Object.keys(sports)) {
    const stop = document.querySelector(`[data-stop="${key}"]`)
    stop.hidden = !desks.active.get(key)?.app?.sharing?.()
    const indicator = $('tab-' + key).querySelector('i')
    indicator.hidden = !desks.isBusy(key) && !(key === 'soccer' && !desks.active.has(key) && catalog?.active)
  }
  $('keep').disabled = desks.isBusy(desks.current())
}
for (const b of document.querySelectorAll('[data-stop]')) {
  b.onclick = () =>
    run(async () => {
      await desks.active.get(b.dataset.stop)?.app?.stopSharing?.()
      marks()
      resume()
    })
}
function resume() {
  const work = $('work')
  work.replaceChildren()
  if (catalog?.pending) {
    const waiting = button('축구 전체 경기 · 결과 준비 중', refresh)
    waiting.title = '완료된 기록을 다시 확인합니다.'
    waiting.append(icon('pulse'))
    work.append(waiting)
  }
  for (const key of Object.keys(sports)) {
    const item = desks.active.get(key)
    if (!item && !(key === 'soccer' && catalog?.active)) continue
    const active = item ? desks.isBusy(key) : true
    const status = active ? '작업 중' : '이어서 보기'
    const b = button(sports[key] + ' · ' + status, () => go({ sport: key }))
    b.append(icon('arrow'))
    work.append(b)
  }
  if(catalog?.review?.video && !catalog.active && !desks.isBusy('soccer')){
    const {home,away}=catalog.review
    const game=button('전체 경기 관전 · '+home+' vs '+away,()=>startWatching({view:'review',sport:'soccer'}))
    game.prepend(icon('play'))
    work.append(game)
  }
  work.hidden = !work.childElementCount
}
async function startWatching(item) {
  if(item.sport==='baseball')return replay(item,{watch:true,at:0})
  const file=item.view==='archive' ? await db.file(item.id):null
  if(item.view==='archive' && !file)throw Error('저장한 경기 기록을 찾을 수 없습니다.')
  const start=item.sport==='soccer'?{fromStart:true,asOf:true}:{t:0}
  return go({...item,...(file?{view:'record',file}:{}),watch:true,...start})
}

function render() {
  const list = $('records')
  list.replaceChildren()
  $('hideResults').setAttribute('aria-pressed',String(shield))
  for (const item of rows(catalog, local, filter)) {
    const { sport, subtitle, origin, duration, view } = item
    const title = shield && item.blindTitle ? item.blindTitle : item.title
    const watchable=Number.isFinite(duration)
    const watch=()=>startWatching(item)
    const b = button('',shield ? watch : () => (view === 'archive' ? detail(item) : go(item)), 'row')
    b.disabled=shield && !watchable
    const name = el('span')
    const hint=watchable?'결과 숨김 · 처음부터 관전':'시간 정보 없음 · 결과를 보려면 가리기를 끄세요'
    name.append(el('strong', '', title), el('small', '',shield?hint:subtitle))
    b.append(
      el('span', 'tag ' + sport, sports[sport]),
      name,
      el('span', 'origin', origin),
      el('span', 'time', clock(duration)),
      icon('arrow')
    )
    const container = el('div', 'entry')
    container.append(b)
    if (watchable) {
      const enter=button('관전',watch,'watch-entry')
      enter.prepend(icon('pulse'))
      enter.setAttribute('aria-label',title+' 처음부터 전체창 관전')
      enter.title='결과를 미리 보지 않고 처음부터 관전'
      container.append(enter)
    }
    if (watchable && !shield) {
      const timeline = button('수집 재생', () => replay(item), 'see')
      timeline.prepend(icon('play'))
      timeline.setAttribute('aria-label', title + ' 수집 재생')
      container.append(timeline)
    }
    list.append(container)
  }
  for (const b of document.querySelectorAll('[data-filter]'))
    b.setAttribute('aria-pressed', String(b.dataset.filter === filter))
  resume()
  marks()
}
function updateModels() {
  const e = catalog?.engines
  const ready =
    e?.soccer.ready &&
    e?.baseball.ready &&
    e.shared.length === 2 &&
    (!e.courts || (e.basketball?.ready && e.tennis?.ready))
  for (const n of document.querySelectorAll('[data-court]')) n.hidden = !hasCourts()
  for (const n of document.querySelectorAll('[data-speech-example]'))
    n.hidden = !(e?.speech?.ready && e.speech.example)
  if (hasCourts())
    for (const img of document.querySelectorAll('img[data-local]:not([src])')) img.src = img.dataset.local
  document.body.classList.toggle('courts', hasCourts())
  $('models').classList.toggle('ok', Boolean(ready))
  $('models').querySelector('span').textContent = !e ? '서버 확인' : ready ? '해설 준비 완료 · AI 모델' : '해설 준비 필요 · AI 모델'
  for (const b of document.querySelectorAll('[data-watch]')) {
    const block = blocked(b.dataset.watch)
    b.classList.toggle('blocked', !!block)
    b.querySelector('small').textContent = block?.reason || ''
    b.querySelector('small').hidden = !block
  }
}
const blocked = (choice) =>
  watchBlock(...choice.split(':'), { asked, engines: catalog?.engines, browser: window })

async function replay(item, { watch = false, at, play = false, key } = {}) {
  if (courtSport(item.sport)) {
    const file = item.view === 'archive' ? await db.file(item.id) : null
    if (item.view === 'archive' && !file) throw Error('저장된 경기 기록이 없습니다.')
    return go({ ...item, t: 0, ...(file ? { view: 'record', file } : {}) })
  }
  const token = ++sequence
  modal('수집 타임라인', el('p', '', '시간별 관측 기록을 준비하고 있습니다.'))
  const file =
    item.view === 'archive' ? await db.file(item.id) : item.view === 'batch' ? await batchFile(item) : item.file
  if (item.view === 'archive' && !file) throw Error('보관한 원본을 찾을 수 없습니다.')
  const data = await replayData(item, file || item.practiceFile)
  if (!box.open || token !== sequence) return
  if (!data.frames.length)
    return modal(
      '수집 타임라인',
      el('p', '', '아직 재생할 수집 기록이 없습니다.'),
      button('분석 화면 열기', () => go(file ? { ...item, view: 'record', file } : item))
    )
  const { createReplay } = await import('./session.mjs')
  if (!box.open || token !== sequence) return
  let source
  if (item.sport === 'soccer') {
    if (item.view === 'demo' || item.view === 'kick') source = '/' + item.view + '.mp4'
    else if (item.view === 'review' && catalog?.review?.video) source = '/api/review/video'
    else if (item.view === 'batch' && item.sample === 'kick') source = '/kick.mp4'
  } else if (item.view === 'batch' && item.sample === 'practice' && data.visual.example)
    source = '/baseball/practice.mp4'
  if (source && missingClips.has(source.split('/').at(-1).replace(/\.mp4$/, ''))) source = undefined
  const display = createReplay(item, data, {
    source,
    at,
    button,
    el,
    enter: (t, coaching) => go({ ...item, ...(file ? { view: 'record', file } : {}), t, asOf: true, ...coaching })
  })
  modal('수집 타임라인', display.root)
  box.addEventListener('close', display.close, { once: true })
  if (watch) await display.watch()
  if (play) await display.play(key)
}
// The server catalog and the browser archive can finish in either order.
// Keep the active examples usable while the library is still updating.
let readingRecords = 0
async function updatingRecords(load) {
  const list = $('records')
  if (++readingRecords === 1) list.setAttribute('aria-busy', 'true')
  try {
    await load()
  } finally {
    if (--readingRecords === 0) list.setAttribute('aria-busy', 'false')
  }
}
function refresh() {
  return updatingRecords(loadCatalog)
}
async function loadCatalog() {
  try {
    const response = await fetch('/studio/catalog')
    if (!response.ok) throw Error()
    catalog = await response.json()
  } catch {
    catalog = null
  }
  asked = true
  updateModels()
  if (db) local = await db.all()
  render()
}

function modelDialog() {
  const e = catalog?.engines
  if (!e)
    return modal(
      '분석 모델',
      el('p', '', '서버에 연결할 수 없습니다. 실행 중인 통합 기록실 주소를 확인하세요.'),
      button('다시 확인', async () => {
        await refresh()
        modelDialog()
      })
    )
  function group(name, description, parts) {
    const out = el('section', 'dialog-section')
    out.append(el('h3', '', name), el('p', '', description))
    const list = el('div', 'pills')
    for (const [title, ok] of parts) list.append(el('span', ok ? 'ok' : '', title + (ok ? ' ✓' : ' · 미설치')))
    out.append(list)
    return out
  }
  const info = el('div', 'status', '설치 파일 기준입니다. 실제 사용 모델은 영상과 기기 성능에 따라 달라집니다.')
  modal(
    '로컬 AI 모델',
    group('공통 자세 추정', '선수 자세를 확인합니다. 축구는 발목, 농구는 손목과 공의 위치를 함께 봅니다.', [
      ['RTMO-s', e.shared.includes('rtmo')],
      ['MoveNet MultiPose', e.shared.includes('movenet')]
    ]),
    group('중계 음성 자막', e.speech?.ready
      ? '녹화 파일 또는 직접 연결한 탭의 한국어·영어 해설을 이 기기에서 분석합니다.'
      : '음성 자막을 쓰려면 python3 start.py --setup-speech 로 준비하세요.', [
      ['TinyASR · 한국어와 영어', e.speech?.ready]
    ]),
    group('야구', '브라우저에서 투수·타자·포수 역할과 공의 궤적, 등번호를 확인합니다.', [
      ['분석 워커', e.baseball.worker],
      ['선수 역할', e.baseball.models.includes('role')],
      ['야구공', e.baseball.models.includes('ball')],
      ['등번호', e.baseball.models.includes('jersey')]
    ]),
    group(
      '축구',
      '로컬 분석 서버에서 선수·심판·골키퍼, 공과 경기장을 인식합니다. 발과 공의 근접 여부는 합성 데이터로 학습한 모델의 추정입니다.',
      [
        ['선수 구분', e.soccer.people.includes('football')],
        ['선수 보조', e.soccer.people.includes('players')],
        ['경기장', e.soccer.field],
        ['축구공', e.soccer.ball.length > 0],
        ['접촉 후보', e.soccer.contact && e.pose.length > 0]
      ]
    ),
    ...(e.courts
      ? [
          group('농구', '코트 보정 뒤 제어와 패스, 온볼 스크린과 수비 간격을 분석합니다.', [
            ['선수 · 농구공 · 림', e.basketball.ready],
            ['자세 보조', e.pose.length > 0]
          ]),
          group('테니스', '타점과 이동 방향을 보고 복귀 위치와 복식 간격을 계산합니다.', [
            ['테니스공과 자세', e.tennis.ready],
            ['선수 자세', e.pose.length > 0]
          ])
        ]
      : []),
    info,
    el('p', 'muted', '모델 준비가 필요하면 프로젝트에서 python3 start.py --setup 을 실행하세요.')
  )
}

async function batchFile(item) {
  if (!/^[0-9a-f]{20}$/.test(item.id)) throw Error('분석 번호를 확인하세요.')
  const response = await fetch('/studio/games/' + item.id)
  if (!response.ok) throw Error('완료된 경기 파일을 열 수 없습니다.')
  return new File([await response.blob()], item.id + '.json', {
    type: 'application/json',
    lastModified: item.created
  })
}
async function go(item, fromHash = false) {
  if (courtSport(item.sport) && !hasCourts()) {
    if (!catalog) await refresh()
    if (!hasCourts()) throw Error('농구와 테니스는 새 통합 기록실에서 열어 주세요.')
  }
  if (item.view === 'batch') item = { ...item, view: 'record', file: await batchFile(item) }
  if (box.open) box.close()
  if (!fromHash && location.hash !== '#' + item.sport) history.pushState(null, '', '#' + item.sport)
  if (item.watch && item.sport === 'baseball' && item.view === 'practice' && missingClips.has('practice')) {
    const response = await fetch('/baseball/practice.json')
    if (!response.ok) throw Error('타석 실습 기록을 열 수 없습니다.')
    item = { ...item, practiceFile: await response.blob(), title: '타석 실습 · 경기 좌표' }
  }
  const coordinateWatch = item.practiceFile ||
    (item.sport === 'soccer' && ['kick', 'demo'].includes(item.view) && missingClips.has(item.view))
  if (item.watch && (coordinateWatch || (item.sport === 'baseball' && item.view === 'game'))) {
    const hash = location.hash
    const saved = coordinateWatch ? { title: '경기 좌표 복기', ...item } :
      rows(catalog, local).find((entry) => entry.view === 'game' && entry.id === item.id)
    await desks.select({ sport: 'home' })
    if (hash !== location.hash) return
    box.addEventListener('close', () => {
      if (location.hash === hash) history.replaceState(null, '', '#home')
    }, { once: true })
    if (!catalog) run(refresh)
    return replay(saved, { watch: true, at: item.t, play: item.play, key: item.key })
  }
  const next = desks.select(item)
  marks()
  try {
    await next
    if (desks.current() === 'home') await refresh()
  } finally {
    marks()
    resume()
  }
}
function videoPicker(sport, watch = false) {
  movieSport = sport
  movieWatch = watch
  $('movie').value = ''
  $('movie').click()
}
function newGame(file) {
  const drop = el('div', 'drop')
  drop.append(
    icon('folder'),
    el('strong', '', file.name),
    el('p', 'muted', '종목을 고르면 옆자리 해설과 함께 볼 수 있어요.')
  )
  drag(drop, chooseFile)
  const buttons = el('div', 'input-actions')
  for (const [sport, name] of Object.entries(sports)) {
    if (courtSport(sport) && !hasCourts()) continue
    buttons.append(
      button(name, () => watchSport(sport + ':file', file), 'main-action')
    )
  }
  modal('녹화 영상 열기', drop, buttons)
}
function drag(area, handler) {
  area.addEventListener('dragover', (e) => {
    e.preventDefault()
    area.classList.add('over')
  })
  area.addEventListener('dragleave', () => area.classList.remove('over'))
  area.addEventListener('drop', (e) => {
    e.preventDefault()
    e.stopPropagation()
    area.classList.remove('over')
    const files = e.dataTransfer?.files
    if (files?.length !== 1) return notify('한 번에 파일 하나를 선택하세요.')
    run(() => handler(files[0]))
  })
}
async function chooseFile(file, sport = null, watch = true) {
  if (!file) return
  if (/\.json$/i.test(file.name) || file.type === 'application/json') return imported(file)
  if (!file.type?.startsWith('video/') && !/\.(?:mpe?g|mkv|mov|mp4|avi|ts|m4v|webm|m2ts)$/i.test(file.name))
    throw Error('지원하는 영상 또는 분석 JSON을 선택하세요.')
  if (!sport) return newGame(file)
  if (watch) return watchSport(sport + ':file', file)
  await go({ sport, view: 'new', file })
}

async function imported(file, saveNow = false) {
  const token = ++sequence
  modal('경기 기록 읽기', el('p', 'muted', '종목과 경기 자료를 확인하고 있습니다.'))
  const item = await inspectFile(file)
  db = await storage
  if (token !== sequence || !box.open) return
  if (saveNow && db) return keep(item, file)
  await detail(item, file)
}

async function keep(item, file) {
  if (!db) throw Error('브라우저 보관함을 사용할 수 없습니다. 분석 화면에서 JSON을 저장하세요.')
  const id = await db.save(item, file)
  box.close()
  filter = 'all'
  await refresh()
  notify('경기 기록을 이 브라우저에 보관했습니다.')
  return id
}
async function detail(item, incoming, reveal = false) {
  const { sport } = item
  const file = incoming || (await db.file(item.id))
  if (!file) throw Error('저장된 파일을 찾을 수 없습니다.')
  const actions = el('div', 'input-actions')
  const controls = []
  if (incoming) {
    if (db) actions.append(button('보관함에 저장', () => keep(item, file)))
    else controls.push(el('p', 'muted', '브라우저 보관함을 사용할 수 없습니다. 바로 열기는 가능합니다.'))
    if (shield && !reveal) {
      const title = sports[sport] + ' 경기 기록'
      const watchable = Number.isFinite(item.duration) && (!courtSport(sport) || hasCourts())
      if (watchable)
        actions.append(
          button('처음부터 관전', () => startWatching({ sport, view: 'record', file, title }), 'main-action watch-from-start')
        )
      actions.append(button('이 경기 결과 보기', () => detail(item, file, true), 'quiet reveal-result'))
      return modal(
        title,
        el('strong', 'name', '결과 숨김'),
        el('p', 'muted', watchable ? '점수와 주요 장면을 가렸습니다.' : '이 기록은 처음부터 관전할 수 없습니다.'),
        ...controls,
        actions
      )
    }
  } else {
    actions.append(
      button('보관 해제', () => confirmRemove(item), 'quiet danger'),
      button('JSON 저장', () => {
        const a = el('a')
        a.href = URL.createObjectURL(file)
        a.download = file.name || sport + '.json'
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 1000)
      })
    )
  }
  const { title, subtitle, details, milestones } = item
  const summary = el('div', 'info')
  summary.append(
    el('span', 'tag ' + sport, sports[sport]),
    el('strong', 'name', title),
    el('div', 'summary', subtitle),
    el('p', '', details)
  )
  const timeline = el('ol')
  for (const m of milestones) {
    const li = el('li')
    li.append(el('time', '', clock(m.at, true)), el('b', '', m.name), el('span', '', m.value))
    timeline.append(li)
  }
  if (sport === 'soccer' || hasCourts())
    actions.append(
      button(
        '전술 계획판 열기',
        () =>
          go({
            sport,
            view: 'record',
            file,
            coach: true,
            t: item.coaching?.at,
            team: item.coaching?.side,
            ...(sport !== 'soccer' && item.coaching ? { tab: 'edit' } : {})
          }),
        'open-strategy'
      )
    )
  if (sport === 'soccer' && hasCourts())
    actions.append(
      button('전개 분석', () =>
        go({
          sport,
          view: 'record',
          file,
          lens: true,
          coach: true,
          team: item.coaching?.side,
          t: item.coaching?.at
        })
      )
    )
  actions.append(button('분석 화면 열기', () => go({ sport, view: 'record', file }), 'main-action'))
  modal(
    '경기 기록',
    summary,
    ...(milestones.length ? [el('b', '', '주요 관측 시각'), timeline] : []),
    ...controls,
    actions
  )
}
function confirmRemove(item) {
  const actions = el('div', 'input-actions')
  actions.append(
    button('취소', () => detail(item)),
    button(
      '보관 해제',
      async () => {
        await db.remove(item.id)
        box.close()
        await refresh()
        notify('브라우저 보관함에서 기록을 뺐습니다.')
      },
      'danger'
    )
  )
  modal(
    '보관 해제',
    el('p', '', item.title + ' 기록을 브라우저에서 지웁니다. 별도로 저장한 원본과 분석 파일은 유지됩니다.'),
    actions
  )
}

$('models').onclick = () => { toggleSettings(false, true); modelDialog() }
$('open').onclick = () => {
  toggleSettings(false, true)
  $('json').value = ''
  $('json').click()
}
$('json').onchange = () => run(() => chooseFile($('json').files[0]))
$('movie').onchange = () => run(() => chooseFile($('movie').files[0], movieSport, movieWatch))
function toggleSettings(open, focus = false) {
  $('settingsPanel').hidden = !open
  $('settings').setAttribute('aria-expanded', String(open))
  if (focus) $('settings').focus()
}
$('settings').onclick = () => toggleSettings($('settingsPanel').hidden)
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#settings, #settingsPanel')) toggleSettings(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('settingsPanel').hidden) toggleSettings(false, true)
})
// Every card starts with the same two ways to watch. What is missing is only
// explained on the button that needs it.
async function watchSport(choice, file) {
  let block = blocked(choice)
  if (block) {
    // The setup may have finished since the page was opened.
    await refresh()
    block = blocked(choice)
  }
  const [sport, way] = choice.split(':')
  if (block)
    return modal(
      sports[sport] + (way === 'live' ? ' 중계 창 연결' : ' 녹화 영상 열기'),
      el('p', 'live-guide', block.reason),
      el('p', 'muted', block.fix),
      button('다시 확인', () => watchSport(choice, file), 'main-action')
    )
  if (box.open) box.close()
  if (way === 'file' && !file) return videoPicker(sport, true)
  if (way === 'file') return go({ sport, view: 'new', file, watchWhenReady: true })
  return go({ sport, view: 'screen', watchWhenReady: true })
}
for (const b of document.querySelectorAll('[data-watch]')) b.onclick = () => run(() => watchSport(b.dataset.watch))
for (const b of document.querySelectorAll('.card-more'))
  b.onclick = () => {
    const open = b.getAttribute('aria-expanded') !== 'true'
    b.setAttribute('aria-expanded', String(open))
    b.closest('article').classList.toggle('more', open)
  }
for (const moment of moments) {
  const { sport, play, ...target } = moment
  const b = button('', () => go({ sport, ...target, watch: true, play: true }))
  b.dataset.moment = sport
  if (courtSport(sport)) {
    b.dataset.court = ''
    b.hidden = true
  }
  b.append(icon('play'), el('span', '', sports[sport] + ' · ' + play))
  $('moments').append(b)
}
for (const shortcut of document.querySelectorAll('.shortcuts button')) {
  shortcut.onclick = () => {
    const section = $(shortcut.getAttribute('aria-controls'))
    section.querySelector('h2').focus({ preventScroll: true })
    section.scrollIntoView({ block: 'start' })
  }
}
// Keep existing desks and direct links intact. A first visit from the
// navigation should offer the sport's inputs before opening a desk.
for (const article of document.querySelectorAll('[data-drop]')) {
  const sport = article.dataset.drop
  $('tab-' + sport).onclick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || desks.active.has(sport)) return
    if (sport === 'soccer' && catalog?.active) return
    event.preventDefault()
    run(async () => {
      if (desks.current() !== 'home') await go({ sport: 'home' })
      if (desks.current() !== 'home' || article.hidden) return
      article.querySelector('[data-watch]').focus({ preventScroll: true })
      article.scrollIntoView({ block: 'center' })
    })
  }
}
$('keep').onclick = () => run(() => imported(desks.snapshot(), true))
for (const n of document.querySelectorAll('[data-view]')) {
  n.onclick = () =>
    run(() => {
      const [sport, view] = n.dataset.view.split(':')
      if (view === 'screen') return go({ sport, view, watchWhenReady: false })
      const t = n.dataset.at ? Number(n.dataset.at) : undefined
      return go({
        sport,
        view,
        t,
        ...(n.dataset.coach ? { coach: true, team: n.dataset.coach, compare: true } : {}),
        ...(n.dataset.board ? { coach: true, tab: n.dataset.board, team: n.dataset.team } : {}),
        ...(n.dataset.lens ? { coach: true, team: n.dataset.lens, lens: true } : {}),
        ...(n.dataset.match ? { match: n.dataset.match } : {})
      })
    })
}
for (const n of document.querySelectorAll('[data-file]')) n.onclick = () => videoPicker(n.dataset.file)
for (const n of document.querySelectorAll('[data-drop]')) drag(n, (file) => chooseFile(file, n.dataset.drop))
for (const n of document.querySelectorAll('[data-filter]'))
  n.onclick = () => {
    filter = n.dataset.filter
    render()
  }
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => {
  e.preventDefault()
  const files = e.dataTransfer?.files
  if (files?.length === 1) run(() => chooseFile(files[0]))
  else if (files?.length > 1) notify('한 번에 파일 하나를 선택하세요.')
})
function navigate() {
  return run(() => go(parseRoute(location.hash), true))
}
window.addEventListener('hashchange', navigate)
setInterval(() => {
  if (desks.current() === 'home' && !document.hidden && catalog?.pending) run(refresh)
}, 30000)
setInterval(() => {
  marks()
  if (
    desks.current() === 'home' &&
    Boolean(catalog?.active) &&
    desks.active.get('soccer')?.app &&
    !desks.isBusy('soccer')
  )
    run(refresh)
}, 1500)
async function start() {
  render()
  await Promise.all([
    navigate(),
    updatingRecords(async () => {
      db = await storage
      if (desks.current() !== 'home') await refresh()
      else if (db) {
        local = await db.all()
        render()
      }
    })
  ])
}
run(start)
