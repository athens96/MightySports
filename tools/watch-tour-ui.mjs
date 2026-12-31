import { createReplay } from '../web/session.mjs'
import { mountCourt } from '../web/court-app.mjs'
import { sports } from '../web/library.mjs'

const $ = (id) => document.getElementById(id)
const games = JSON.parse($('tourGames').textContent)
$('tourGames').remove()
const host = $('tourView')
const picks = $('tourPicks')
const nav = $('tourSports')
const lastSelection = new Map()
let session, current
function el(tag, cls, label) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (label != null) node.textContent = label
  return node
}
function button(text, click, css) {
  const node = el('button', css, text)
  node.type = 'button'
  node.onclick = click
  return node
}
function failed(e) {
  $('tourNotice').textContent=e.message || '예시 기록을 열 수 없습니다.'
}
function choose(game) {
  session?.close()
  session = null
  current = game
  const { id, sport, at, hint, match, clip } = game
  const { item, data } = game.record ? games.find(g=>g.id===game.record) : game
  const court = sport==='basketball' || sport==='tennis'
  $('tourNotice').textContent = ''
  $('tourWatch').disabled = true
  $('tourCourtSkin').media = court ? 'all' : 'not all'
  $('tourReviewSkin').media = court ? 'not all' : 'all'
  host.classList.toggle('tour-review',!court)
  const type = game.scene ? (sport==='basketball'?'경기 좌표':'영상 분석') : court ? '가상 훈련' : id==='practice' ? '타격 실습' : clip ? '무음 영상' : '실제 좌표'
  $('tourType').textContent = type
  $('tourHint').textContent = hint.replace(/^(실제 중계|실제 영상|실제 경기의 좌표 재생|가상 훈련) · /,'')
  lastSelection.set(sport,game)
  const group=games.filter(g=>g.sport===sport)
  nav.hidden=lastSelection.size<2
  for (const entry of nav.children) entry.setAttribute('aria-pressed',String(entry.dataset.sport===sport))
  picks.setAttribute('aria-label',sports[sport]+' 관전 장면')
  picks.dataset.many=group.length>6?'yes':'no'
  picks.style.setProperty('--games',String(group.length))
  for (const node of picks.children) {
    node.hidden=node.dataset.group!==sport
    const selected=node.dataset.tour===id
    node.setAttribute('aria-pressed',String(selected))
  }
  const chosen=picks.querySelector('[aria-pressed="true"]')
  if (chosen && picks.scrollWidth>picks.clientWidth) {
    if (chosen.offsetLeft<picks.scrollLeft) picks.scrollLeft=chosen.offsetLeft
    else if (chosen.offsetLeft+chosen.offsetWidth>picks.scrollLeft+picks.clientWidth)
      picks.scrollLeft=chosen.offsetLeft+chosen.offsetWidth-picks.clientWidth
  }
  if (court) {
    host.replaceChildren($('tourCourt').content.cloneNode(true))
    const miniGame = !game.scene && ['basketball','tennis','doubles'].includes(id)
    const app=mountCourt(document,{sport,match,t:at,offline:true,scene:game.scene,miniGame})
    session={close:app.dispose,watch:()=>app.watch(true,true)}
    app.ready.then(()=>{
      if(session?.close===app.dispose)$('tourWatch').disabled=false
    },e=>{if(session?.close===app.dispose)failed(e)})
  } else {
    const source=clip ? $('sample-'+clip)?.textContent : undefined
    session=createReplay(item,data,{source,at,button,el})
    host.replaceChildren(session.root)
    $('tourWatch').disabled=false
  }
  document.title='옆자리 해설 · '+sports[sport]+' · '+game.name
}
function select(game, restart=false) {
  try {
    if (game!==current || restart || !session) choose(game)
    if (location.hash.slice(1)!==game.id) location.hash=game.id
  } catch (e) { failed(e) }
}
for (const game of games) {
  const {id,name,sport}=game
  if (!lastSelection.has(sport)) {
    lastSelection.set(sport,game)
    const entry=button(sports[sport],()=>select(lastSelection.get(sport)))
    entry.dataset.sport=sport
    entry.setAttribute('aria-controls','tourPicks')
    entry.append(el('span','tour-count',games.filter(g=>g.sport===sport).length))
    nav.append(entry)
  }
  const pick=button('',()=>select(game))
  pick.dataset.tour=id
  pick.dataset.group=sport
  pick.append(el('strong','',name))
  picks.append(pick)
}
function restore() {
  const game=games.find(g=>g.id===location.hash.slice(1)) || games[0]
  if (game!==current || !session) {
    try { choose(game) } catch (e) { failed(e) }
  }
}
window.addEventListener('hashchange',restore)
$('tourWatch').onclick=()=>session?.watch(true)
$('tourAgain').onclick=()=>select(current,true)
window.addEventListener('pagehide',e=>{
  if(!e.persisted)session?.close()
})
restore()
