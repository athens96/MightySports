import { broadcastProjection, deriveGame, finalState, isAppearance, outcomeText } from './game.mjs'
import { gameHighlights } from './highlights.mjs'
import { considered } from './observations.mjs'

// Finishing playback is separate from observing the end of the game.
// All numbers come from the current recording, even if another report
// or a comparison game is open in the analysis panel.
export function showGameEnd(root,d,open){
  const game=deriveGame(d)
  const final=finalState(d)
  const {box,reviews}=broadcastProjection(d,game)
  const vision=d.analysis.vision
  const events=vision?.events?.filter(considered)??[]
  const pitches=events.filter(e=>e.kind==='pitch')
  const highlights=gameHighlights(d,game)
  const el=(tag,text,cls)=>{
    const node=root.ownerDocument.createElement(tag)
    if(cls)node.className=cls
    if(text!=null)node.textContent=text
    return node
  }
  const button=(text,view,selection,cls)=>{
    const b=el('button',text,cls)
    b.type='button'
    b.onclick=()=>open(view,selection)
    return b
  }
  root.replaceChildren()
  const intro=el('div',null,'bar')
  intro.append(el('h2',d.example?'예시 분석 결과':'분석 결과'))
  const outcome=el('p',outcomeText(d,final),'endOutcome')
  root.dataset.status=final.status
  intro.append(outcome)
  root.append(intro)
  if(final.score || highlights.length || box?.rows.length || game.combined.length){
    const teams=el('div',null,'endTeams')
    for(const [i,side] of ['away','home'].entries()){
      const card=el('div')
      const row=el('div',null,'endTeam')
      row.append(el('small',side==='away'?'원정':'홈'),el('b',d.teams[side]),el('strong',final.score?.[i]??'–'))
      if(final.winner===side)row.dataset.winner='true'
      card.append(row)
      const entries=highlights.filter(h=>h.side===side)
      for(const {player:p,pitcher,provisional,rank} of entries){
        const summary=pitcher?rank+'탈삼진':rank+'루타'+(p.hr?' · '+p.hr+'홈런':'')
        const title=[pitcher?'투수':p.slot?p.slot+'번':'타자',p.name,p.no&&'#'+p.no,summary,provisional?'잠정 포함':''].filter(Boolean).join(' ')
        card.append(el('p',title))
      }
      if(box?.[side]?.batters.length||box?.[side]?.pitchers.length||
         game.combined.some(p=>p.side===side||(p.side!==side&&p.pitcher))){
        const b=button('선수 기록','players',{team:side},'small')
        b.setAttribute('aria-label',d.teams[side]+' 선수 기록')
        card.append(b)
      }
      teams.append(card)
    }
    root.append(teams)
  }
  const summary=[]
  if(pitches.length)summary.push('포착 투구 '+pitches.length+'구 중 공 추적 '+pitches.filter(p=>p.ball.length).length+'구')
  const confirmed=game.plays.filter(isAppearance).length
  const auto=game.auto.filter(isAppearance).length
  if(confirmed||auto)summary.push('직접 기록 '+confirmed+'타석','자막 잠정 '+auto+'타석')
  if(summary.length)root.append(el('p',summary.join(' · '),'endMetrics'))
  if(box?.rows.length){
    const count=(key)=>box.rows.filter(r=>r.basis===key).length
    const parts=[['자막·요약',count('caption')+count('recap')],['영상 추정',count('motion')],['미확인',count('unknown')]]
    const label=el('p','영상에서 타자를 확인한 '+box.rows.length+'타석 · '+parts.map(([text,n])=>text+' '+n).join(' · '),'endBasis')
    const bar=el('div',null,'endSplit')
    bar.setAttribute('aria-hidden','true')
    for(const [,n] of parts){
      const segment=el('span')
      segment.style.flexGrow=String(n)
      bar.append(segment)
    }
    root.append(label,bar)
  }
  const notes=[]
  if(highlights.length)notes.push('선수 성적은 직접 기록과 자막 잠정 기록에서 집계한 값입니다.')
  if(box?.rows.length)notes.push('영상 추정은 별도이며 미확인 타석은 합산하지 않습니다.')
  if(vision?.stats?.dropped)notes.push('분석 누락 '+vision.stats.dropped+'프레임을 수집 재생에서 확인하세요.')
  if(notes.length)root.append(el('p',notes.join(' '),'hint'))
  const actions=el('div',null,'group endLinks')
  actions.append(button('경기 리포트','report',undefined,'solid'))
  const scope=pitches.length?'pitches':'all'
  actions.append(button('수집 재생','capture',{scope}))
  if(reviews?.length)actions.append(button('미확인 타석 근거 '+reviews.length+'건','capture',{scope:'turnReviews'}))
  root.append(actions)
  root.hidden=false
}
