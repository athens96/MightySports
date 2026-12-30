const pbTitles={credit:'어시스트',time:'패스와 드리블',link:'슛 대조',score:'득점과 승패',ledger:'경기별 기록',actors:'선수별 기록',order:'순서를 섞은 결과',sources:'자료 점검'}
const pbPairings=[['actor','슈터만 사용'],['both','두 방식 모두 일치']]
const pbTypes={PassBall:'패스',HandOff:'핸드오프',InboundPass:'인바운드'}
const pbSteps=[['1','1초 이내'],['2','1~2초'],['5','2~5초'],['8','5~8초'],['later','8초 초과']]
const pbCount=(a,b)=>num(a)+' / '+num(b)
const pbDate=q=>q.day.slice(0,4)+'.'+q.day.slice(4,6)+'.'+q.day.slice(6,8)
const pbGame=q=>pbDate(q)+' · '+q.away+' @ '+q.home
const pbGameButton=q=>`<button type="button" class="action" data-pb-game="${esc(q.game)}">${esc(pbGame(q))} ↗</button>`

function pbView(d){
 const groups=[['all',d.games.length+'경기 전체'],...Object.entries(d.groups).filter(([k])=>k!=='all').map(([y,r])=>[y,y+'년 · '+num(r.totals.games)+'경기'])]
 const choices=[...groups,...d.games.map(g=>[g.game,pbGame(g)])]
 return `<div class="controls">${select('pb-topic','공격 기록 검증',Object.entries(pbTitles),'credit')}${select('pb-game','현지 경기일',choices,'all')}${select('pb-linkage','슛 연결 조건',pbPairings,'actor')}
  ${select('pb-move','패스 후 드리블',[['all','모든 동작'],['direct','표시 없음'],['dribble','표시 있음']],'all')}
  ${select('pb-key','대응 기준',[['actor','슈터'],['result','성공·실패와 배점']],'actor')}
  <a id="pb-link" class="action" href="#basketball?view=possessions">이 비교 열기 ↗</a></div>
  <div id="pb-result" class="stack" aria-live="polite"></div>`+
  details('어떤 자료를 연결했나요?',`<p>PL-NBA 공개 파일에 들어 있는 실제 NBA 경기 32개의 공격 동작 표식과 같은 경기의 NBA 공식 기록지를 대조했습니다. 출전 선수와 슛 종류가 이미 기록된 조건입니다. 농구 영상에서 선수를 직접 검출하는 성능은 ‘선수 추적’에서 확인하세요.</p>
  <p>주석 작성 때 NBA 선수 명단을 참고했으므로 완전히 독립된 두 기록으로 볼 수 없습니다. 장면 시계는 영상마다 다시 시작합니다. 슛은 경기 순서로 연결하고 직전 패스는 같은 공격 파일 안에서만 비교했습니다. 어시스트 정보는 연결할 때 사용하지 않았습니다.</p>
  <p>연도는 시즌명이 아닌 공식 경기일의 연도입니다. 경기 표기에서 @ 뒤가 홈팀입니다. 승패는 NBA 공식 기록을 따릅니다. 각 경기의 ‘기록지’ 링크로 원문을 열 수 있습니다.</p>`)
}

function pbCreditTable(title,first,items){
 return table(title,[first,'대상 득점','후보','선수 일치','다른 선수','공식 없음','후보 중 일치','공식 중 확인'],
 items.map(([t,r])=>[t,num(r.goals),num(r.shown),num(r.exact),num(r.wrong),num(r.uncredited),share(r.exact,r.shown),pbCount(r.exact,r.assisted)]))
}

function pbCredit(g,method){
 const q=g.help[method],m=q.cuts['5'],s=g.totals,u=q.gate
 return cards(
  stat('공식 어시스트',num(s.assisted),num(s.made)+'개 야투 성공'),
  stat('비교 가능한 어시스트',num(m.assisted),num(m.goals)+'개 양쪽 성공 중'),
  stat('5초 이내 후보 중 일치',share(m.exact,m.shown),pbCount(m.exact,m.shown)),
  stat('공식 전체에서 확인',share(m.exact,s.assisted),pbCount(m.exact,s.assisted))
 )+panel('어디까지 마지막 패스로 볼까?',
  pbCreditTable('마지막 패스 허용 시간','패스 끝 → 슛 시작',Object.entries(q.cuts).map(([k,d])=>[k+'초 이내',d]))+
  `<p>2초에서 5초까지 늘렸을 때 일치하는 후보가 ${num(m.exact-q.cuts['2'].exact)}개, 공식 어시스트가 없는 득점의 후보가 ${num(m.uncredited-q.cuts['2'].uncredited)}개 늘었습니다. 5초를 기준으로 정하고 2초와 8초도 같은 슛에서 확인했습니다.</p>`+
  note('‘공식 중 확인’은 같은 슛으로 연결되고 양쪽에 성공으로 적힌 경우만 분모에 넣습니다. 그 밖의 공식 어시스트 '+num(s.assisted-m.assisted)+'개는 확인할 수 없었습니다.',true),
  '마지막 패스를 한 동료와 공식 어시스트 선수가 같아야 일치입니다. 시간 기준만으로 공식 어시스트를 결정할 수 없습니다.')+
  panel('후보를 남긴 조건',
  table('패스가 남거나 제외된 사유',['사유','득점'],[
    ['직전 패스 후보',num(u.candidate)],['패스 없음',num(u.none)],['패스 실패 등',num(u.failed)],
    ['사이에 다른 동작 또는 선수',num(u.otherTouch)],['선수 미확인',num(u.unresolved)],
    ['자기 자신 또는 다른 팀',num(u.wrongTeam)],['순서나 시간 오류',num(u.clock)],['패스가 끝나기 전 슛',num(u.after)]
  ]),'한 공격 안에서 가장 가까운 패스 하나만 검사합니다. 이 표는 시간 상한을 적용하기 전입니다.')
}

function pbTiming(g,method,move){
 const q=g.help[method],u=q.times[move]
 return panel('드리블이 끼면 얼마나 달라질까?',
  bars(pbSteps.map(([k,t])=>[t,ratio(u[k].exact,u[k].shown),pbCount(u[k].exact,u[k].shown)+' 일치']))+
  pbCreditTable('마지막 패스와 슛 사이 시간','경과 시간',pbSteps.map(([k,t])=>[t,u[k]]))+
  `<p>각 구간은 앞쪽 경계를 제외하고 끝은 포함했습니다. 시간은 마지막 패스가 끝난 표식부터 슛 동작이 시작된 표식까지입니다. 예를 들어 2초는 1~2초에 포함됩니다.</p>`,
  '패스가 성공하고 슈터가 사이에 공을 잡거나 드리블한 것만 허용했습니다. 드리블 구분은 중간 표식을 기준으로 합니다.')+
  panel('패스 종류별로 보면',pbCreditTable('패스 종류','5초 이내',Object.entries(pbTypes).map(([k,t])=>[t,q.types[k]])),
  '아래 표는 드리블 여부를 합친 결과입니다. 직접 공을 건넨 핸드오프와 코트 밖에서 넣은 인바운드도 포함합니다.')
}

function pbPair(g){
 const {actor:a,result:b,both:c}=g.links
 return cards(stat('주석의 야투 동작',num(a.clips),'성공·실패 표기 '+num(g.counts.fgResult)),
  stat('공식 야투 시도',num(a.reference),'자유투 제외'),stat('슈터로 고정한 쌍',num(a.links),'최장 연결 '+num(a.optimal)+' 중'),
  stat('두 방식이 고른 같은 쌍',num(c.links),'양쪽 성공 '+num(c.made)))+
  panel('선수와 슛 결과를 번갈아 가리기',
  table('두 대응 기준',['사용한 정보','최장 연결','항상 같은 쌍','가려 둔 정보','일치','비율'],[
   ['슈터',num(a.optimal),num(a.links),'성공·실패',pbCount(a.result,a.known),share(a.result,a.known)],
   ['슈터',num(a.optimal),num(a.links),'성공·실패와 2·3점',pbCount(a.all,a.known),share(a.all,a.known)],
   ['성공·실패와 2·3점',num(b.optimal),num(b.links),'슈터',pbCount(b.actor,b.links),share(b.actor,b.links)]
  ])+
  `<p>슈터로 고른 쌍 중 성공·실패 정보가 비어 있던 ${num(a.links-a.known)}건은 위 두 비율에서 뺐습니다. 반대 방향의 검사에서는 슈터 미확인 ${num(b.unknown)}건도 분모에 남깁니다.</p>`+
  note('한 슛을 여러 번 쓰지 않고 경기 순서도 유지합니다. 같은 길이의 최장 연결이 여러 개라면 모두가 고른 쌍만 남깁니다. 중복 공격 번호는 두 순서를 모두 시험합니다.'),
  '파울을 당한 동작 등이 주석에는 있어도 공식 야투에는 빠질 수 있습니다. 일치 비율은 연결된 쌍에만 적용합니다.')
}

function pbScore(g){
 const t=g.totals
 return cards(stat('공식 득점 합계',num(t.total),num(t.games)+'경기 양 팀'),
  stat('장면에서 귀속한 득점',num(t.visible),'소속 미정 '+num(t.unassigned)+'점 별도'),
  stat('두 팀 점수 모두 일치',pbCount(t.exact,t.games),'팀별 일치 '+pbCount(t.sides,2*t.games)),
  stat('승리 팀 일치',pbCount(t.winners,t.games),'장면 합산 동점 '+num(t.tied)+'경기'))+
  panel('공격 장면을 합산하면',
   table('경기 전체와 장면의 점수 차이',['구분','공식 점수','장면 합계','공식 − 장면','장면 / 공식'],
    [['야투',t.total-t.officialFree,t.field],['자유투',t.officialFree,t.free],['합계',t.total,t.visible]].map(([label,a,b])=>[label,num(a),num(b),num(a-b),share(b,a)]))+
   `<p>팀당 절대 점수 차이는 평균 ${fmt((t.homeError+t.awayError)/(2*t.games),1)}점입니다. 장면에 기록된 성공 슛만 합산한 값입니다. 누락, 중복, 슛 배점 차이가 서로 상쇄될 수 있습니다.</p>`+
   note('공격 번호가 비었거나 자유투가 남지 않는 경우가 있습니다. 경기 전체의 승패와 선수 점수는 공식 기록으로 확인해야 합니다.',true),
   '공식 득점과 장면별 총량의 비교입니다. 합계의 비율은 개별 슛의 일치율과 다릅니다.')
}

function pbLedger(games){
 return panel('경기별로 대조하기',table('NBA 경기일별 공식 기록과 공격 표식',['원정 @ 홈','공식','장면 합계','승자','미귀속','주석 야투','공식 야투','슈터로 연결','5초 후보 중 일치','원문'],
  games.map(q=>{
   const v=q.totals,a=q.help.actor.cuts['5']
   return [pbGameButton(q),num(v.officialAway)+'–'+num(v.officialHome),num(v.publicAway)+'–'+num(v.publicHome),
     v.winners?'일치':badge(v.tied?'동점':'다름','warn'),num(v.unassigned),num(q.counts.fg),num(v.attempts),num(q.links.actor.links),
     pbCount(a.exact,a.shown),labelSource(q.url,'기록지')]
  })),'점수는 모두 원정–홈 순서입니다. 날짜를 누르면 해당 경기의 선수 기록으로 이동합니다. 주석 야투에는 파울 등으로 공식 기록에 없는 동작도 포함됩니다.')
}

function pbRoster(r){
 const grids=['away','home'].map(side=>{
  const items=r.players.filter(v=>v.team===side)
  return panel(esc(r[side])+(side==='home'?' · 홈':' · 원정'),table(r[side]+' 선수 대조',
   ['출전 선수','득점 공식 / 장면','공식 야투 성공 / 시도','장면 결과 표시 / 동작','슈터로 연결','결과·배점 같음','공식 도움','5초 패스 일치 / 후보'],
   items.map(q=>['#'+esc(q.number)+' '+esc(q.name),pbCount(q.pts,q.pointSum),pbCount(q.fgm,q.fga),pbCount(q.marked,q.actions),
   num(q.fixed),num(q.same),num(q.ast),pbCount(q.credit,q.passes)])),
   '선수별 야투 시도 수가 많은 순입니다. 장면 득점에는 성공이 명시된 자유투도 더했습니다.')
 })
 return `<div class="controls">${go('basketball?view=possessions&topic=ledger&game='+r.year,'같은 연도의 경기')}${labelSource(r.url,'NBA 기록지 열기')}</div>`+
 note('패스는 두 자료가 모두 성공으로 적은 슛 중 슈터로 연결한 경우만 비교합니다. 개인별 득점 차이는 기록 누락의 영향도 받습니다.')+grids.join('')
}

function pbOrder(g,which,d){
 const o=g.order[which],m=o.average
 const names={actual:'실제 순서',half:'절반 회전',reverse:'역순',average:'섞기 평균',min:'섞기 최솟값',max:'섞기 최댓값'}
 return panel('공격 순서를 바꿔도 같은 슛이 남을까?',
 table('공격 순서별 연결 수',['순서','최장 연결','항상 같은 쌍','원래 쌍','바뀐 쌍','그중 일치','전체 일치'],
  Object.entries(names).map(([k,s])=>[s,...['optimal','fixed','original','changed','changedAgree','agree'].map(v=>fmt(o[k][v],k==='average'?2:0))]))+
 `<p>전체를 절반씩 바꾸면 각 절반 안의 순서는 유지됩니다. 이 조건에서 남은 ${num(o.half.fixed)}쌍 중 ${num(o.half.original)}쌍은 원래 고른 슛과 같습니다. 공격을 무작위로 섞으면 원래 조합은 평균 ${fmt(m.original,2)}쌍입니다.</p>`+
 note('경기 안에서만 섞어 선수별 슛 수와 공격 내부의 동작 순서를 유지했습니다. 같은 공격 번호는 묶어서 취급했습니다. 섞기 결과는 우연히 연결될 수 있음을 보여 주며 실제 오답률로 해석할 수 없습니다.'),
 (which==='actor'?'슈터로 연결한 뒤 성공·실패와 2·3점의 일치':'성공·실패와 2·3점으로 연결한 뒤 슈터의 일치')+
 '를 확인했습니다. 섞기는 '+num(d.trials)+'회입니다. 최솟값과 최댓값은 열마다 따로 구했습니다.')
}

function pbChecks(g){
 const t=g.totals,a=g.counts,b=g.league
 return cards(stat('공격 파일',num(a.clips),'중간 번호 공백 '+num(a.gaps)),
 stat('동작 수',num(a.events),'성공 패스 등 '+num(a.passSuccess)),
 stat('공식 기록의 시도',num(b.attempts),'야투와 자유투'),
 stat('다른 보존본 대조',pbCount(b.thirdAgrees,b.inArchive),num(b.archive)+'경기'))+
 panel('주석과 출전 명단',
  table('원본 공개 파일 확인',['항목','횟수','처리'],[
   ['선수명 일치',num(a.direct),'대소문자·악센트·공백 등 통일'],
   ['이름 뒷부분 차이',num(a.suffix),'Jr, Sr, II 등을 빼면 같은 경기에서 유일'],
   ['선수 미확인',num(a.unknown+a.ties),'득점과 마지막 패스의 선수 귀속 보류'],
   ['동작이 없는 파일',num(a.empty),'해당 파일 유지'],
   ['번호를 공유하는 파일',num(a.tiedClips),'순서를 바꿔도 같은 연결만 사용'],
   ['시작 순서 역전',num(a.back),'해당 구간의 패스 판독 제외'],
   ['종료가 먼저거나 표기 범위 초과',num(a.reversed+a.invalid),'해당 구간의 패스 판독 제외']
  ]),'영상 주석 날짜가 현지 경기일과 하루 다른 경기가 '+num(a.offset)+'건, 팀 약칭이 다른 경기가 '+num(a.clubAlias)+'건입니다.')+
 panel('NBA 공식 경기 진행표',
  table('NBA 공식 자료 대조',['확인 항목','건수'],[
   ['경기별 선수 기록',num(b.players)],['쿼터별 선수 기록',num(b.quarterPlayers)],['진행표 시각 행',num(b.ticks)],
   ['한 쿼터에서 같은 약칭의 슈터',num(b.shooterTies)],['한 쿼터에서 같은 약칭의 어시스트',num(b.helperTies)],
   ['보존본의 중복 블록 행',num(b.extra)],['다른 정렬 키에서 쿼터·시각 불일치',num(b.numberDrift)]
  ])+`<p>기록지의 야투 ${num(t.attempts)}회와 자유투 ${num(t.officialFT)}회는 선수·팀·쿼터 합계와 대조했습니다. 같은 약칭은 우선 묶어서 검산합니다. 보존본에서는 actionNumber로 정렬한 경우도 비교한 뒤 진행 순서인 actionId를 썼습니다.</p>`,
  '보존본 역시 NBA 자료를 사용합니다. 보존본과 일치한 건수는 같은 경기에서 기록을 읽어 들이는 과정의 점검입니다.')
}

function bindPossessions(d,params){
 const pick=(key,name=key)=>{
  const el=$('#pb-'+key)
  if(Array.from(el.options).some(o=>o.value===params.get(name)))el.value=params.get(name)
  return el
 }
 const tab=pick('topic'),game=pick('game'),method=pick('linkage','basis'),move=pick('move'),key=pick('key'),body=$('#pb-result')
 const draw=()=>{
  const topic=tab.value,which=method.value
  let id=game.value,r=d.games.find(f=>f.game===id)
  if(topic==='actors'&&!r){
   r=d.games.find(f=>id==='all'||f.year===id)
   game.value=id=r.game
  }
  const g=r||d.groups[id]
  const list=d.games.filter(q=>id==='all'||id===q.year||id===q.game)
  const args=new URLSearchParams({view:'possessions',topic,game:id})
  for(const [el,name,on] of [[method,'basis',['credit','time'].includes(topic)],[move,'move',topic==='time'],[key,'key',topic==='order']]){
   el.closest('label').hidden=!on
   if(on)args.set(name,el.value)
  }
  const heading=r?pbGame(r):(id==='all'?'전체':id+'년')+' · '+num(g.totals.games)+'경기'
  const pages={
   credit:()=>pbCredit(g,which),time:()=>pbTiming(g,which,move.value),link:()=>pbPair(g),
   ledger:()=>pbLedger(list),actors:()=>pbRoster(r),sources:()=>pbChecks(g),
   score:()=>pbScore(g)+pbLedger(list),order:()=>pbOrder(g,key.value,d)
  }
  body.innerHTML=`<div id="pb-scope">${badge(heading)}</div>`+pages[topic]()
  $('#pb-link').setAttribute('href','#basketball?'+args.toString())
  for(const button of body.querySelectorAll('[data-pb-game]'))button.onclick=()=>{
    tab.value='actors'
    game.value=button.dataset.pbGame
    draw()
    game.focus()
  }
 }
 for(const control of [tab,game,method,move,key])control.onchange=draw
 draw()
}
