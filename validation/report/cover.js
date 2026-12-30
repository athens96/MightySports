// A-League has extrapolated position comparisons. Europe has partial views only.
const cvViews={decision:'30m 충족 표시',clubs:'경기별 차이',calibration:'점수 검증',euro:'유럽 5대 리그',owner:'공 소유자'}
const cvModels={constant:'훈련 경기의 평균',current:'현재 위치',memory:'현재와 직전 2초'}
const cvLeagues={ENG:'잉글랜드',FRA:'프랑스',GER:'독일',ESP:'스페인',ITA:'이탈리아'}
const cvRules={
 native:'전술판 원본',n7:'지금 7명 이상',n8:'지금 8명 이상',n9:'지금 9명 이상',n10:'지금 10명',
 lower12:'하한 12m/s',lower8:'하한 8m/s',upper12:'상한 12m/s',upper8:'상한 8m/s',
 ...Object.fromEntries(['current','memory'].flatMap(k=>[70,80,90,95].map(n=>[k+n,(k==='current'?'현재':'직전 2초 포함')+' · '+n+'점 이상'])))
}
function cvView(){
 return `<div class="controls">
  ${select('cv-view','수비수 누락 검증',Object.entries(cvViews),'decision')}
  ${select('cv-hz','초당 표본',[['10','10Hz'],['5','5Hz']],'10')}
  ${select('cv-game','경기',[],'',true)}
  ${select('cv-rule','충족 표시를 남길 조건',Object.entries(cvRules),'memory90')}
  ${select('cv-model','점수 비교',Object.entries(cvModels),'memory')}
  ${select('cv-half','시간대',[['all','전후반'],['1','전반'],['2','후반']],'all')}
  <a id="cv-link" class="action" href="#football?tab=cover">이 비교 열기 ↗</a>
 </div>
 <div id="cv-result" class="stack" aria-live="polite"></div>`+
 details('판정 기준과 한계',`<p>전술판은 상대 소유이고 수비하는 팀의 필드 선수가 5명 이상 보일 때 앞뒤 간격이 30m 이하인지 확인합니다. 골키퍼를 빼고, 피치 길이와 폭은 105×68로 맞췄습니다. 매초 같은 순간에 검사합니다. 10Hz에서 5Hz로 바꾸면 공 소유자 탐색 반경도 0.85m에서 1.55m로 늘어납니다.</p>
 <p>실험에서는 원래 충족으로 답한 경우 중 일부를 보류합니다. ‘조정’과 원래 보류는 유지합니다. 최근 2초 동안 같은 선수가 있을 수 있는 이동 범위로 팀의 최소·최대 간격을 계산합니다. 하한은 최소 간격이 30m를 넘어설 때 보류합니다. 상한은 10명을 구별할 수 있고 최대 간격이 30m를 넘지 않을 때 충족을 남깁니다. 표시된 속도는 계산 가정입니다. 표본이 끊기거나 해당 편이 안 보이면 이력을 끊습니다.</p>
 <p>통계 모형은 현재의 인원·폭·깊이·위치와 공의 상대 위치를 봅니다. 이력 모형은 최근 위치와 관측 경과 시간, 이동 범위를 추가합니다. A리그의 해당 경기 양 구단이 출전한 모든 경기를 훈련에서 빼고 검사합니다. 훈련에는 공급사 추정치까지 포함한 좌표로 구한 30m 조건을 썼습니다. 앞선 시험 결과를 보고 설계한 탐색적 비교입니다. 감독의 실제 지시는 알 수 없습니다.</p>`)
}
function cvTotal(rows){
 if(!rows.length)return {}
 return Object.fromEntries(Object.keys(rows[0]).filter(k=>typeof rows[0][k]==='number').map(k=>[k,sum(rows,k)]))
}
function cvRuleButton(k,selected){
 return `<button type="button" data-cv-rule="${k}" aria-pressed="${k===selected}">${esc(cvRules[k])}</button>`
}
function cvGameButton(g){
 return `<button type="button" data-cv-game="${esc(g.game)}">${esc(g.title)}</button>`
}
function cvPolicy(games,k){
 return cvTotal(games.map(g=>g.rules[k]))
}
function cvRuleNotes(r){
 if(r==='native')return '기본 판정입니다. 실험 조건을 고르면 지워지는 오판과 함께 잃는 관측도 볼 수 있습니다.'
 if(r.startsWith('n'))return '화면에 보이는 필드 선수 수로 보류합니다. 빠진 선수 때문에 실제보다 수비 간격이 짧아 보일 수 있습니다.'
 if(r.startsWith('lower')||r.startsWith('upper'))return '최근 2초의 움직임 가정에 따른 거리 제한입니다. 순간 속도와 선수 교체, 좌표 오차에 따라 맞지 않을 수 있습니다.'
 return '해당 경기에 나온 양 구단을 학습에서 제외했습니다. 표시 점수는 추정치입니다. 실제로 일치한 비율은 ‘점수 검증’에서 볼 수 있습니다.'
}
function cvDecision(games,s){
 const whole=cvTotal(games.map(g=>g.counts)),o=cvPolicy(games,'native'),r=cvPolicy(games,s.rule)
 const a=whole.opportunities
 const actions=Object.keys(cvRules).map(k=>{
  const b=cvPolicy(games,k)
  return [cvRuleButton(k,s.rule),box(b.tp,b.met),share(b.tp,b.met),num(b.fp),num(b.heldCorrect),countpct(b.answered,a),countpct(b.equal,a)]
 })
 const depth=(k,b)=>[k,num(b.met),num(b.fp),share(b.tp,b.met),num(b.answered),share(b.answered,a),share(b.equal,a)]
 return cards(
  stat('남은 충족 중 일치',share(r.tp,r.met),box(r.tp,r.met)+'개'),
  stat('잘못된 충족',num(r.fp),num(o.fp)+'개 중 '+num(r.heldFalse)+'개 보류','warn'),
  stat('맞았지만 보류',num(r.heldCorrect),num(o.tp)+'개 중 '+num(r.tp)+'개 유지','warn'),
  stat('전체 판정률',share(r.answered,a),box(r.answered,a)+'개 · 조정 포함'))+
 panel('오판을 줄이면서 무엇을 놓쳤나',
    table('표시 기준 적용 전후',['조건','충족','잘못된 충족','충족 중 일치','판정','판정률','전체 중 일치'],[depth('전술판 원본',o),depth(cvRules[s.rule],r)])+
    bars([['맞았던 충족 유지',ratio(r.tp,o.tp),box(r.tp,o.tp)+'개'],['오판 보류',ratio(r.heldFalse,o.fp),box(r.heldFalse,o.fp)+'개']])+
    note(cvRuleNotes(s.rule))+
    `<p>앱은 ${num(whole.seconds)}개 시점에서 ${num(whole.metAll)}번 충족을 표시했습니다. 공급사의 단일 소유자와 수비팀 전체 위치를 확인할 수 있어 채점한 충족은 ${num(o.met)}개입니다. 채점하지 못한 ${num(whole.metAll-o.met)}개 중 ${num(r.retained-r.met)}개도 선택한 조건에서 남았습니다.</p>`+
    `<div class="controls">${go('football?tab=plan','전술 조건 대조')}${go('scenes','실제 장면 재생')}</div>`,
    '공급사 추정 위치까지 포함한 좌표와 비교합니다. 기준 기회 '+num(a)+'개에는 앱의 보류가 포함됩니다. 조정 판정 '+num(whole.correctAdjust+whole.wrongAdjust)+'개는 모든 조건에서 유지됩니다.')+
 panel('표시 조건을 바꿔 비교',
    table('기준별 표시와 누락',['조건 선택','충족 중 일치','일치율','오판','맞았지만 보류','전체 판정률','전체 중 일치'],actions),
    '같은 시점들을 사용했습니다. 조정을 포함한 전체 판정 수와 실제 충족 표시 수를 구분해 보세요.')+
 panel('미래 위치로 확인할 수 있는 범위',
    table('나중 위치와 충돌한 사례',['실제 기준','이후 관측 있음','12m/s 가정 충돌','8m/s 가정 충돌'],
     [['충족과 일치',num(r.rightFuture),countpct(r.rightNext12,r.rightFuture),countpct(r.rightNext8,r.rightFuture)],
      ['충족과 불일치',num(r.wrongFuture),countpct(r.wrongNext12,r.wrongFuture),countpct(r.wrongNext8,r.wrongFuture)]])+
    note('현재부터 2초 뒤까지 나타난 수비수의 위치가 앞선 30m 충족과 양립하는지 확인했습니다. 같은 편이 계속 보일 때만 셌습니다. 충돌이 없어도 맞았다고 판정할 수 없습니다. 이 값은 당시 판단에 쓰지 않았습니다.',true))
}
function cvClubs(all,s){
 const rows=all.map(g=>{
   const c=g.counts,r=g.rules[s.rule]
   return [cvGameButton(g),num(g.train.length),num(g.trainSize),num(r.fp),countpct(r.tp,r.met),num(r.heldCorrect),countpct(r.answered,c.opportunities)]
 })
 const omitted=[...new Set(all.flatMap(g=>g.clubs))].map(id=>{
  const kept=all.filter(g=>!g.clubs.includes(id)),c=cvTotal(kept.map(g=>g.counts)),v=cvPolicy(kept,s.rule)
  return {agreement:ratio(v.tp,v.met),issued:ratio(v.answered,c.opportunities)}
 })
 const span=k=>{
  const a=omitted.map(z=>z[k]).filter(Number.isFinite)
  return a.length?range([Math.min(...a),Math.max(...a)]):'—'
 }
 return panel('두 팀이 나온 경기를 모두 뺀 뒤 평가',table('경기별 비교',['검사 경기','훈련 경기','훈련 시점','잘못된 충족','남은 충족 중 일치','맞았지만 보류','판정률'],rows),
 '경기 이름을 누르면 해당 경기의 원본과 선택 조건을 대조합니다. 인원 기준과 거리 제한에는 훈련이 필요하지 않습니다.')+
 panel('한 구단이 낀 경기를 통째로 빼도 비슷한가',
  bars(all.map(g=>[esc(g.title),ratio(g.rules[s.rule].tp,g.rules[s.rule].met),box(g.rules[s.rule].tp,g.rules[s.rule].met)+'개']))+
  note(`전체 ${num(omitted.length)}개 구단을 하나씩 제외해 남은 경기의 결과를 합쳤습니다. 남은 충족 중 일치는 ${span('agreement')}, 전체 판정률은 ${span('issued')}입니다. 선택한 구단만 뺀 재집계이며 신뢰 구간으로 볼 수 없습니다.`),
  '막대는 개별 경기에서 남긴 충족 중 일치한 비율입니다.')
}
function cvCalibration(games,s){
 const rows=games.flatMap(g=>g.calibration)
 const scores=Object.entries(cvModels).map(([k,title])=>{
   const q=cvTotal(rows.filter(v=>v.model===k))
   return [k===s.model?badge(title):title,num(q.n),share(q.expected,q.n),share(q.met,q.n),fmt(ratio(q.brier,q.n),4)]
 })
 const detail=Array.from({length:10},(_,i)=>{
  const q=cvTotal(rows.filter(v=>v.model===s.model&&v.bin===i))
  return [i*10+' 이상 '+(i+1)*10+(i===9?' 이하':' 미만'),num(q.n),fmt(ratio(q.expected*100,q.n),1),countpct(q.met,q.n),fmt(ratio(q.brier,q.n),4)]
 })
 return panel('모형이 준 점수와 실제로 맞은 비율',
  table('점수의 오차',['모형','원본 충족','평균 예상','실제 일치','평균 제곱 오차'],scores)+
  note('점수를 0에서 1 사이로 바꿔 실제 결과 0 또는 1과의 차이를 제곱해 평균했습니다. 값이 작을수록 차이가 작습니다. 훈련 경기의 평균은 검사 경기와 두 구단을 제외한 나머지 경기에서의 일치율입니다.'),
  '원래 충족을 표시했고 채점 기준이 있는 시점만 비교합니다. 한 번도 답하지 못한 구간은 이 점수로 판단할 수 없습니다.')+
  panel(cvModels[s.model]+' · 점수 구간별 비교',table('보정 구간',['점수','시점','평균 점수','실제 일치','평균 제곱 오차'],detail),
  '예를 들어 90점 이상을 골랐을 때 실제로 90% 이상 맞았는지 마지막 행에서 확인할 수 있습니다.')
}
function cvOwner(games,s){
 const halves=games.flatMap(g=>g.halves).filter(q=>s.half==='all'||String(q.half)===s.half)
 const totals=cvTotal(halves),points=halves.map(q=>q.quality)
 const total=(mode,key)=>cvTotal(halves.map(q=>q[mode][key]))
 const id=total('id','owner'),team=total('id','side')
 const refs=[['선수','owner'],['팀','side']].flatMap(([what,key])=>['id','team'].map(mode=>{
   const r=total(mode,key)
   return [what+' · '+(mode==='id'?'ID만':'팀만 있는 선수 추가'),num(r.target),num(r.issued),num(r.overlap),
    countpct(r.hit,r.overlap),countpct(r.hit,r.target),num(r.sourceOnly),num(r.appOnly)]
 }))
 return cards(
   stat('매초 비교',num(totals.ticks),num(halves.length)+'개 하프 · '+num(sum(points,'frames'))+'프레임'),
   stat('공이 잡힌 시점',share(totals.ball,totals.ticks),box(totals.ball,totals.ticks)+'개'),
   stat('선수 동시 표시 중 일치',share(id.hit,id.overlap),box(id.hit,id.overlap)+'개 · ID만'),
   stat('선수 기준 전체 중 일치',share(id.hit,id.target),box(id.hit,id.target)+'개 · ID만','warn'))+
 panel('공을 소유한 선수와 팀을 구분',
   table('공 소유자 대조',['비교 대상 · 입력','공급사','앱','동시 표시','동시 중 일치','공급사 전체 중 일치','공급사만','앱만'],refs)+
   note(`선수 ID가 있어도 팀 표기가 없는 시점이 있습니다. ID만 넣었을 때 소유 팀 표기 ${num(team.target)}건 중 ${num(team.hit)}건이 일치했습니다. 공급사와 앱이 같은 좌표에 의존합니다. 공급사가 표시하지 않은 경우에 앱의 맞고 틀림은 알 수 없습니다.`),
   '업체가 경기 시점에 부여한 ID와 팀을 각각 읽었습니다. 팀만 있는 선수를 추가해도 선수 ID를 만들어 맞히지 않습니다.')+
 panel('동일 시각 판단 범위',
   table('유럽 공 비교',['입력','수비 간격 판정','공 관측 중 판정','30m 충족','10명 초과'],
    ['id','team'].map(k=>{
      const q=cvTotal(halves.map(h=>h[k]))
      return [k==='id'?'ID만':'팀만 있는 선수 추가',countpct(q.issued,totals.ticks),countpct(q.issued,totals.ball),num(q.met),num(q.moreThanTen)]
    }))+
   `<p>수비 간격을 판정한 시점은 ID만 넣었을 때에만 ${num(totals.onlyId)}개, 팀만 알려진 선수까지 넣었을 때에만 ${num(totals.onlyTeam)}개, 양쪽 모두에서 ${num(totals.shared)}개였습니다. 이 중 같은 선수가 공을 소유한 ${num(totals.same)}개 시점에서 간격 판정이 바뀐 경우는 ${num(totals.changed)}개입니다.</p>`)+
 panel('전후반 원자료',table('전후반의 누락',['경기','반','원 프레임','선수 없음','ID 보유 위치','팀만 있는 위치','공이 잡힌 시점','소유자 기준','동시 표시','선수 일치'],
 games.flatMap(g=>g.halves.filter(r=>halves.includes(r)).map(r=>[
    cvGameButton(g),r.half===1?'전반':'후반',num(r.quality.frames),num(r.quality.noPlayers),num(r.quality.known),num(r.quality.anonymous),
    countpct(r.ball,r.ticks),num(r.id.owner.target),num(r.id.owner.overlap),countpct(r.id.owner.hit,r.id.owner.target)
 ]))),'왼쪽의 프레임과 위치는 원본 10Hz입니다. 공과 소유자는 매초 검사합니다. 선수 없음은 경기장 안에 두 팀의 선수 위치가 모두 없는 프레임입니다.')
}
function cvEuro(games,s){
 const n=cvPolicy(games,'native'),r=cvPolicy(games,s.rule)
 const halves=games.flatMap(g=>g.halves)
 const desc='유럽 경기에는 화면 밖 선수 좌표가 없습니다. 뒤에 보인 위치와 동시 추가 관측은 보조 단서입니다. 두 건수가 겹칠 수 있고, 충돌을 못 찾은 경우도 정답으로 셀 수 없습니다.'
 const byRule=Object.keys(cvRules).map(key=>{
   const v=cvPolicy(games,key)
   return [cvRuleButton(key,s.rule),num(v.retained),num(v.shared),num(v.extra),num(v.toAdjust),num(v.future),num(v.reject12),num(v.reject8)]
 })
 return cards(
  stat('원본 충족 표시',num(n.retained),num(sum(halves,'ticks'))+'개 중 · ID만 입력'),
  stat('선택 조건을 통과',share(r.retained,n.retained),box(r.retained,n.retained)+'개'),
  stat('선수 추가 후 조정',num(r.toAdjust),'수비수가 더 보인 '+num(r.extra)+'개 중','warn'),
  stat('이후 위치와 충돌',num(r.reject12),num(r.future)+'개 중 · 12m/s 가정','warn'))+
 note(desc,true)+
 panel('보인 위치에만 의존한 판정',
  table('구단별 외부 점검',['경기','리그','경기일','충족 원본','조건 통과','수비수 추가','조정으로 변경','이후 위치와 충돌'],
   games.map(g=>{
     const v=g.rules[s.rule]
     return [cvGameButton(g),cvLeagues[g.area],esc(g.date),num(g.rules.native.retained),num(v.retained),num(v.extra),num(v.toAdjust),box(v.reject12,v.future)]
   }))+
   `<p>선수 신원이 알려진 경우만 넣은 뒤, 팀만 알려진 관측을 같은 화면에 추가했습니다. 두 입력 모두 답하고 소유자가 같은 ${num(r.shared)}개 중 추가로 수비수가 보인 시점은 ${num(r.extra)}개입니다. 이 중 ${num(r.overTen)}개는 필드 선수가 10명을 넘습니다.</p>`,
   'A리그 20경기로 훈련한 실험 모형을 유럽에 그대로 적용했습니다. 노출된 오류의 수와 판정량을 같이 보세요.')+
 panel('무엇을 보류하면 충돌이 줄어드나',table('유럽 기준별 관찰',['조건 선택','충족 표시','같은 소유자','수비수 추가','조정으로 변경','이후 관측','12m/s 충돌','8m/s 충돌'],byRule),
 '이후 관측은 2초 안에 같은 팀을 한 번 이상 더 본 경우입니다. 필드 선수가 2초 동안 계속 보인 시점은 '+num(r.fullWindow)+'개입니다. 가정한 이동 범위는 속도 측정치와 다릅니다.')
}
function bindCv(params){
 const names=['view','hz','game','rule','model','half']
 const controls=Object.fromEntries(names.map(k=>[k,$('#cv-'+k)]))
 const valid=(el,key)=>Array.from(el.options).some(o=>o.value===key)
 for(const name of names)if(valid(controls[name],params.get(name)))controls[name].value=params.get(name)
 function draw(keep=controls.game.value){
   const v=controls.view.value,eu=['euro','owner'].includes(v),owner=v==='owner',club=v==='clubs',cal=v==='calibration'
   const data=F.cover[controls.hz.value][eu?'EU':'A']
   const mask={view:true,hz:true,game:!club,rule:!owner&&!cal,model:cal,half:owner}
   controls.game.innerHTML='<option value="all">전체 경기</option>'+data.map(g=>`<option value="${esc(g.game)}">${esc(g.title)}</option>`).join('')
   controls.game.value=!club&&valid(controls.game,keep)?keep:'all'
   const s=Object.fromEntries(names.map(k=>[k,controls[k].value]))
   const link=new URLSearchParams({tab:'cover'})
   for(const k of names){
    controls[k].closest('label').hidden=!mask[k]
    if(mask[k])link.set(k,s[k])
   }
   const games=data.filter(g=>s.game==='all'||g.game===s.game)
   const body={decision:cvDecision,clubs:cvClubs,calibration:cvCalibration,euro:cvEuro,owner:cvOwner}
   const label=(eu?'유럽 2019–20':'호주 A리그 2024–25')+' · '+(s.game==='all'?num(games.length)+'경기':games[0].title)+' · '+s.hz+'Hz'
   $('#cv-link').href='#football?'+link.toString()
   $('#cv-result').innerHTML=`<div class="line">${badge(label)}<small>SkillCorner 관측 좌표 · ${mask.rule?cvRules[s.rule]:cvViews[s.view]}</small></div>`+body[v](games,s)
   for(const b of $$('[data-cv-rule]'))b.onclick=()=>{
     controls.rule.value=b.dataset.cvRule
     draw()
     controls.rule.focus()
   }
   for(const b of $$('[data-cv-game]'))b.onclick=()=>{
     if(club)controls.view.value='decision'
     draw(b.dataset.cvGame)
     controls.game.focus()
   }
 }
 for(const el of Object.values(controls))el.onchange=()=>draw()
 draw(params.get('game'))
}
