const tnModes={auto:'자동 30 Hz',default:'자동 15 Hz',sparse:'자동 5 Hz',bare:'기준점 없이 30 Hz',detail:'정밀 30 Hz'}
const tnSources={auto:tnModes.auto,detail:tnModes.detail,bare:tnModes.bare,reference:'원본 공 좌표'}
const tnPathLabels={all:'전체 타격',serve:'서브',other:'서브 외',near:'가까운 쪽',far:'먼 쪽',top:'톱스핀',back:'백스핀',clear:'공이 뚜렷함',faint:'희미함',hidden:'가려짐',outside:'화면 밖'}
const tnSec=v=>Number.isFinite(v)?fmt(v,3)+'초':'—'
const tnEntries=Object.entries(tnModes)
const tnModeTable=(g,title,columns,items)=>table(title,['영상 조건',...columns],tnEntries.map(([k,t])=>[t,...items(g.modes[k],k)]))

function tnView(d){
 const topics={
  ...(d.complete?{summary:'영상 비교',position:'공 검출',hit:'타격 누락',route:'교환 방향'}:{}),
  source:'원본 대조',timing:'서브 시계',arcs:'앞뒤 궤적',groups:'경기와 랠리',
  ...(d.complete?{spread:'경기별 차이'}:{})
 }
 const games=[['all','10경기 전체'],...Object.keys(d.groups).filter(k=>k!=='all').map(k=>[k,'경기 '+k+' · 랠리 '+d.groups[k].clips+'개'])]
 return `<div class="controls">${select('tn-topic','중계 검증',Object.entries(topics),Object.keys(topics)[0])}${select('tn-game','방송 자료',games,'all')}
  ${d.complete?select('tn-mode','세부 조건',tnEntries,'auto'):''}<a class="action" id="tn-link" href="#tennis?view=broadcast">이 비교 열기 ↗</a></div>
  <div id="tn-result" class="stack" aria-live="polite"></div>`+
  details('표본과 범위',`<p>TrackNet 공개판 10경기의 95개 랠리입니다. 좌표와 타구별 보강 자료인 ACE도 같은 장면입니다. 두 자료의 수치를 더해 경기 수를 늘리지 않았습니다. 이 방송들이 기존 공 검출기 학습에 쓰였는지는 확인되지 않았습니다.</p>
  <p>공 위치는 1,280 × 720 원본에서 중심 간 거리가 8픽셀 이내여야 합니다. 같은 종류의 연속 표식을 한 사건으로 묶어 표식에서 0.20초 이내에 나온 같은 종류의 후보와 한 번씩만 잇습니다. 일치 개수가 많고 시각 오차가 작은 순서로 최적화합니다.</p>
  <p>서브와 선수의 코트 쪽은 조건별 분석에만 씁니다. 앱의 타격 시각 일치에 올바른 쪽을 찾았다는 뜻은 포함되지 않습니다. ${scope}</p>`)
}

function tnOriginal(g){
 const q=g.refs,r=g.ace.rallies,s=g.ace.shots,a=g.ace.align
 const rows=[['랠리 카메라와 좌표',r],['타구별 좌표',s],['토스 포함 서브',g.ace.serves]]
 return cards(stat('원본 랠리',num(g.clips)+'개',num(q.frames)+'장 · 초당 30장'),
   stat('공 좌표 평가',num(q.visible)+'장',num(q.faint)+'장 희미함'),
   stat('타격',num(q.hit)+'회',num(q.hitFrames)+'장에 표시'),
   stat('바운드',num(q.bounce)+'회',num(q.bounceFrames)+'장에 표시'))+
   panel('원본 사진과 같은 장면인지 확인',table('세 자료의 위치 대조',['추가 자료','배열','지정한 장수','실제 장수','좌표 일치 / 보이는 공','가림 중 좌표 유지','화면 밖 구분 일치'],
     rows.map(([t,v])=>[t,num(v.traces),num(v.declared),num(v.frames),box(v.visibleSame,v.visible),box(v.hiddenKept,v.hidden),box(v.outsideFlag,v.outside)]))+
   `<p>선택 범위의 랠리 배열 중 ${num(r.shortened)}개가 명시된 길이보다 짧습니다. 부족한 ${num(r.missing)}장은 좌표 대조에서만 빠집니다. 세 행은 같은 영상의 일부가 서로 겹칩니다.</p>`,
   '전체 설명서에는 19,842장으로 적혀 있습니다. 실제 사진과 파일명으로 연결된 주석은 각각 19,835개입니다.')+
   panel('타격과 타구별 자료의 연결',bars([
    ['카메라 값 있음',ratio(r.traces,g.clips),box(r.traces,g.clips)+'개 랠리'],
    ['타구 자료 있음',ratio(a.shotClips,g.clips),box(a.shotClips,g.clips)+'개 랠리'],
    ['타격 위치한 시각',ratio(a.hitsMatched,q.hit),box(a.hitsMatched,q.hit)+'회 · 시작 장이 표식과 일치'],
    ['두 발목을 비교 가능',ratio(a.matchedPose,q.hit),box(a.matchedPose,q.hit)+'회 · 자세 추정치'],
    ['회전 분류가 일치',ratio(a.matchedSpin,q.hit),box(a.matchedSpin,q.hit)+'회 · 두 자료의 분류']
   ])+`<p>선택한 방송의 화면 밖 타격 표시는 ${num(q.outsideHits)}장, 바운드 표시는 ${num(q.outsideBounces)}장입니다. 하루치 경기나 선수 전체의 기록을 대표하지 않습니다. 뜻이 불명확한 표식 ${num(q.unsupported)}장은 사건으로 계산하지 않았습니다.</p>`)
}

function tnClock(g){
 const a=g.ace.align
 const comparisons=[
  ['서브 · 타격부터 센 경우',a.serveMarks,a.serveShortBounds,a.serveShortExact,a.serveBounces],
  ['서브 · 토스부터 센 경우',a.serveMarks,a.serveFullBounds,a.serveFullExact,a.serveBounces],
  ['그중 타격 전 표식만',a.tossMarked,a.tossMarked,a.tossMatched,a.tossBounces],
  ['다른 타구 · 타격부터',a.otherMarks,a.otherFullBounds,a.otherFullExact,a.otherBounces]
 ]
 return cards(stat('토스 포함본과 비교',num(a.serves)+'개',num(a.toss)+'개에 토스 구간'),
   stat('토스를 뺀 뒤 같은 좌표',box(a.coordinateSuffix,a.serves),'나머지 시계열 전체 일치'),
   stat('서브 후 바운드 일치',box(a.serveFullExact,a.serveBounces),'토스 포함 시계 적용'),
   stat('타격 전 바운드',num(a.tossMatched)+'회','서브 이후 지표에서 제외'))+
   panel('서브가 시작된 장면에 맞춘 바운드 시계',table('서브 원점 차이',['시각을 더하는 기준','저장 표식','해당 범위 안','원본 시각과 일치','원본 기준'],
      comparisons.map(([t,...n])=>[t,...n.map(num)]))+
      note('ACE 타구별 파일의 hits는 공이 지면에 닿은 시각입니다. 서브 두 행은 같은 표식을 두 시계로 대조했습니다. 서브 후 범위는 라켓 타격부터 다음 타격 직전까지입니다. 타격 전 행만 토스 시작부터 타격 직전까지 셉니다.')+
      `<p>서브로 지정된 ${num(a.serves)}개 중 ${num(a.matchedServe)}개는 원본의 타격 표식과 연결됐습니다. 토스 포함본과 회전 분류가 일치하는 건 ${num(a.spinSuffix)}개입니다. 원본과 서로 독립된 새 촬영본은 아닙니다.</p>`,
      '저장 시각이 원본의 바운드 표식 구간 안에 들어와야 일치입니다. 허용 오차는 추가하지 않았습니다.')
}

function tnSummary(g,mode){
 const v=g.modes[mode],h=v.hit,b=v.ball,r=v.routes
 return cards(stat('표시한 공 중 적중',pct(b.precision),box(b.tp,b.pred)+'장 · 8픽셀'),
  stat('타격을 찾아낸 비율',pct(h.recall),box(h.tp,h.ref)+'회'),
  stat('표시한 타격 중 일치',pct(h.precision),box(h.tp,h.pred)+'회'),
  stat('실제 연속 타격을 연결',pct(ratio(r.kept,r.ref)),box(r.kept,r.ref)+'쌍 · 판독 가능'))+
  panel('모드별 영상 타격',performance('타격 대응',tnEntries.map(([k,t])=>[t,g.modes[k].hit]))+
   `<p>${scope} 같은 클립을 처음부터 각각 재생했습니다. 기준점을 준 네 조건은 영상에서 공과 선수를 직접 검출하며, 기준점 없이 돌린 조건에는 코트 투영이 없습니다.</p>`,
   '같은 타격을 두 번 맞힌 것으로 세지 않습니다. 정확한 시각과 판정 지연은 타격 누락에서 확인할 수 있습니다.')+
  panel('자동 30 Hz에서 조건을 바꾸면',table('같은 타격 결과',['비교 조건','양쪽 적중','새로 적중','놓치게 됨','양쪽 누락','기준 타격'],
    Object.entries(g.paired).map(([key,r])=>[tnModes[key],num(r.shared),num(r.gained),num(r.lost),num(r.neither),num(r.ref)]))+
   note('5 Hz의 입력 간격은 0.20초입니다. 현재 앱은 타격 전후 공의 연속 관측 간격을 0.145초 이하로 요구합니다. 이 설정에서는 공이 보여도 영상 타격이 성립할 수 없습니다.',true))
}

function tnBall(g,mode){
 const v=g.modes[mode].ball
 return panel('공을 찾은 시점과 원본에서의 누락',tnModeTable(g,'원본 공 위치',['입력 장수','일치 / 입력 중 보이는 공','출력 중 적중','입력 기준 재현율','원본 전체 중 적중','4px','8px','16px'],m=>{
    const b=m.ball
    return [num(b.sampled),box(b.tp,b.ref),pct(b.precision),pct(b.recall),share(b.tp,b.fullVisible),num(b.px4),num(b.px8),num(b.px16)]
  }), '선택한 주기로 본 사진에서만 위치를 찾습니다. 건너뛴 시점에는 공을 채워 넣지 않았습니다.')+
  panel(tnModes[mode]+' · 공이 보인 정도',table('가시성별 공 위치',['상태','사진','공 표시','8픽셀 적중','적중 / 사진'],
    [['clear','뚜렷함'],['faint','희미함'],['hidden','가려짐'],['outside','화면 밖']].map(([k,t])=>
     [t,num(v[k]),num(v[k+'Calls']),k==='outside'?'—':num(v[k+'Hits']),k==='outside'?'—':share(v[k+'Hits'],v[k])]))+
    note('가려진 공의 위치는 보조 검사입니다. 화면 밖에서 나온 공 표시는 오탐입니다.'))+
  panel('최종 위치를 고르는 과정',tnModeTable(g,'검출 후보와 최종 공',['원본 전체 후보 적중','선택 중 손실','새 적중','최종 적중','움직임으로 적중','검출망으로 적중'],m=>{
    const b=m.ball
    return [b.proposal,b.lost,b.gained,b.tp,b.motionHits,b.networkHits].map(num)
  }), '첫 열은 전체 사진 한 장을 본 검출 후보 중 하나라도 맞았을 때입니다. 정밀 모드의 분할 검출이나 움직임으로 맞힌 건 최종 열에 포함됩니다.')
}

function tnHit(g,mode){
 const v=g.modes[mode],q=v.layers.all,h=v.hit
 const steps=[['play','경기 화면'],['player','코트에 선수'],['ball','같은 장면에 공'],['contact','접촉 후보'],['around','전후 관측 두 장씩'],['cadence','간격 조건까지'],['matched','실제 타격 일치']]
 return cards(stat('표식 위에서 공 적중',box(q.on,q.ref),'표식에 겹치는 사진 중 한 장 이상'),
  stat('공 위치와 타격 모두 적중',box(q.onMatched,q.ref),'원본 표식 기준'),
  stat('타격 일치 중 확정 대기',tnSec(h.delay),'중앙값 · 녹화 시간'),
  stat('바운드 근처 타격 오탐',box(h.opposite,h.fp),'일치하지 않은 출력만'))+
  panel(tnModes[mode]+' · 타격을 놓친 단계',bars(steps.map(([k,t],i)=>{
    const prev=i?q[steps[i-1][0]]:q.ref
    return [t,ratio(q[k],q.ref),box(q[k],q.ref)+'회 · 직전보다 '+num(prev-q[k])+'회 감소']
   })), '하나의 후보 시각에서 앞선 조건을 모두 통과해야 합니다. 전후 간격은 최대 0.145초입니다. 거리와 방향 전환, 중복 제거가 마지막 차이에 포함됩니다.')+
  panel('원본 타격 시점과 실제 확정 시각',tnModeTable(g,'타격 시차',['표식 내','±0.10초','±0.20초','일치 시각 오차 평균','확정 대기 중앙값','대기 상위 10% 경계'],m=>{
   const h=m.hit
   return [num(h.exact),num(h.tight),num(h.tp),tnSec(h.absTime),tnSec(h.delay),tnSec(h.waitP90)]
  }), '오차는 일치한 타격과 원본 구간 사이의 절대 시간 차이입니다. 확정 대기는 앱이 사건 뒤에 더 관찰한 영상 길이입니다. 장비 처리 시간은 포함되지 않습니다.')+
  panel('조건별 누락과 선수 쪽',table('타구 조건별 결과',['조건','기준 타격','표식에서 공 적중','접촉 가능','타격 일치','재현율','발목 쪽까지 일치 / 비교 가능'],
   Object.entries(tnPathLabels).map(([k,t])=>{
    const a=v.layers[k]
    return [t,num(a.ref),num(a.on),num(a.contact),num(a.matched),share(a.matched,a.ref),box(a.side,a.pose)]
   })), '항목 간에는 같은 타격이 겹칩니다. 회전 분류는 타구 자료와 랠리 자료가 일치한 건만 씁니다. 앱이 회전을 측정한 결과는 포함하지 않습니다.')
}

function tnRoute(g,mode){
 const v=g.modes[mode].routes
 const labels={cross:'대각선',line:'직선',middle:'중앙·기타'}
 return panel('한 타구를 건너뛰고 잇지 않았는가',tnModeTable(g,'연속한 원본 타격을 연결',['연속한 원본 쌍','양 끝 일치','앱의 연결','실제 이웃 연결','앱 판독 가능','판독 중 실제 이웃','원본 전체에서 회수'],m=>{
    const r=m.routes
    return [num(r.ref),num(r.endpoints),num(r.pairs),num(r.adjacent),num(r.usable),box(r.kept,r.usable),share(r.kept,r.ref)]
   }), '원본 타격 세 개 중 가운데를 놓친 뒤 첫 타격과 셋째 타격을 이으면 이웃으로 인정하지 않습니다.')+
   panel(tnModes[mode]+' · 발목 추정치로 방향 교차 검사',bars([
      ['양쪽 시각 모두 일치',ratio(v.dirEnds,v.dirRef),box(v.dirEnds,v.dirRef)],
      ['앱 연결까지 확인',ratio(v.dirLinked,v.dirRef),box(v.dirLinked,v.dirRef)],
      ['경로 판독 가능',ratio(v.dirShown,v.dirRef),box(v.dirShown,v.dirRef)],
      ['방향까지 일치',ratio(v.dirAgree,v.dirRef),box(v.dirAgree,v.dirRef)]
    ])+table('두 선수의 발 위치로 본 방향',['발 위치 방향','기준','앱 대각선','앱 직선','앱 중앙·기타','미판독','판독 중 일치'],
     Object.entries(labels).map(([k,t])=>[t,num(v[k+'Ref']),...Object.keys(labels).map(x=>num(v[k+'_'+x])),
         num(v[k+'Ref']-v[k+'Shown']),share(v[k+'Agree'],v[k+'Shown'])]))+
    note('두 타격의 선수가 서로 반대편에 있고 두 발목의 추정 신뢰도가 모두 0.40 이상인 쌍입니다. 서브는 토스 자세일 수 있어 제외합니다. 발 위치는 다른 모델의 추정값이며 착지한 공의 방향이나 전술 의도를 입증하지 않습니다.',true))
}

function tnArcs(g){
 const feeds=Object.entries(tnSources).filter(([k])=>g.arcs[k])
 const summaries=feeds.map(([k,t])=>{
   const q=g.arcs[k]
   return [t,box(q.available,q.n),num(q.tested),box(q.scores['uniform-H'].possible,g.refs.hit),box(q.scores['uniform-B'].possible,g.refs.bounce)]
 })
 const body=[['H','타격'],['B','바운드']].map(([letter,name])=>{
    const rows=feeds.flatMap(([k,t])=>['uniform','camera'].map(w=>{
      const q=g.arcs[k].scores[w+'-'+letter]
      return [t,w==='uniform'?'0.30':'0.20',num(q.tp),num(q.pred),num(q.ref),pct(q.precision),pct(q.recall),pct(q.f1),num(q.opposite)]
    }))
    return panel(name+' 구분',table('앞뒤 궤적의 '+name,['좌표 입력','기준','일치','출력','참조','정밀도','재현율','F1','다른 표식 근접 오탐'],rows))
 }).join('')
 return panel('앞뒤 공 위치만으로 구분하는 별도 실험',table('사건 판정에 쓸 수 있는 관측',['좌표 입력','위치 있음 / 사진','비교 구간','타격 비교 가능','바운드 비교 가능'],summaries)+
  note('프랑스오픈 자료로 개발한 모형에 같은 방송의 공 위치만 바꿔 넣었습니다. 원본 위치는 연구용입니다. 두 기준은 기존 실험에서 정한 값이며 앱에 적용하지 않았습니다.'),
  '가운데 5장을 가리며 전후에 충분히 관측된 후보만 검사합니다. 13장 뒤까지 약 0.43초 기다립니다. 주변 관측이 부족한 타격과 바운드도 전체 기준에 남습니다.')+body+
  note('타격 검출에서 바운드와 가까운 오탐, 바운드 검출에서 타격과 가까운 오탐을 각각 셉니다. 두 종류의 정답을 한 점수로 합치지 않습니다.')
}

function tnGames(d,g,game,mode){
 const complete=d.complete
 const clips=d.clips.filter(c=>game==='all'||String(c.game)===game)
 const rows=Object.entries(d.groups).filter(([k])=>k!=='all').map(([k,q])=>{
    const a=q.arcs.reference.scores
    const m=q.modes?.[mode]
    const list=complete?[box(m.ball.tp,m.ball.ref),box(m.hit.tp,m.hit.ref),box(m.routes.kept,m.routes.ref)]:[]
    return [`<button type="button" data-tn-game="${k}" aria-pressed="${game===k}">경기 ${k}</button>`,num(q.clips),num(q.refs.frames),...list,
      box(a['uniform-H'].tp,a['uniform-H'].ref),box(a['uniform-B'].tp,a['uniform-B'].ref)]
 })
 const info=complete?['공 적중 / 표본','타격 일치 / 기준','교환 판독 / 이웃']:[]
 return panel('방송 10경기 비교',table('테니스 방송별 결과',['영상을 고르세요','랠리','사진',...info,'제공 위치 타격','제공 위치 바운드'],rows),
  (complete?tnModes[mode]+' 조건입니다. ':'')+'제공 위치 열은 원본 공 좌표와 검증 모형의 0.30 기준입니다. 경기 번호를 누르면 아래 랠리 목록이 바뀝니다.')+
  panel((game==='all'?'전체':game+'번 경기')+' · '+num(g.clips)+'개 랠리',table('랠리별 중계 비교',
   ['경기·랠리','코트 설정','사진','보이는 공','원본 타격','바운드',...(complete?['공 적중 / 표본','타격 일치 / 출력','교환 판독']:[])],
   clips.map(c=>{
     const x=c.modes?.[mode]
     return [c.key,c.ace?'카메라 행렬':'첫 장 수동',num(c.marks.frames),num(c.marks.visible),num(c.marks.hit),num(c.marks.bounce),
       ...(complete?[box(x.ball,x.seen),box(x.tp,x.pred),num(x.kept)]:[])]
   })), '번호는 원본 자료 순서입니다. 코트 설정 열은 제공할 수 있는 기준점의 출처입니다. 기준점 없는 조건에서는 해당 값을 넣지 않습니다.')
}

function tnSpread(d){
 const options={ball:'공 위치',hit:'앱 타격','uniform-H':'궤적 타격 0.30','uniform-B':'궤적 바운드 0.30','camera-H':'궤적 타격 0.20','camera-B':'궤적 바운드 0.20'}
 const change=v=>(v>0?'+':'')+fmt(100*v,2)+'%p'
 return panel('같은 10경기에서 조건을 바꾼 차이',table('경기별 재표집',['평가','비교 대상','자동 30 Hz F1','대상 F1','차이','중앙 95% 범위','상승·같음·하락'],
  d.intervals.map(x=>[options[x.metric],tnSources[x.second]||tnModes[x.second],pct(x.base,2),pct(x.other,2),change(x.diff),
    change(x.low)+' ~ '+change(x.high),[x.win,x.tie,x.lose].join(' · ')]))+
  note('원본 공 좌표는 검출기가 완벽하다고 가정한 입력 비교입니다. 타격·바운드 표식을 분류기에 알려 주지 않았습니다.'),
  '매번 같은 10개 경기 번호를 복원 추출해 두 조건을 대조했습니다. 1만 회 반복한 차이의 범위입니다. 적은 경기에서 표본 구성에 얼마나 민감한지 보여 줍니다.')
}

function bindTrackNet(d,params){
 const pick=(id,k)=>{
   const target=$('#tn-'+id)
   if(!target)return null
   if(Array.from(target.options).some(o=>o.value===params.get(k)))target.value=params.get(k)
   return target
 }
 const tab=pick('topic','topic'), games=pick('game','game'), modes=pick('mode','setup')
 const body=$('#tn-result')
 function draw(){
   const topic=tab.value
   const mode=modes?.value||'auto'
   const game=games.value,g=d.groups[game]
   games.closest('label').hidden=topic==='spread'
   if(modes)modes.closest('label').hidden=['source','timing','arcs','spread'].includes(topic)
   const pages={
     summary:()=>tnSummary(g,mode),position:()=>tnBall(g,mode),hit:()=>tnHit(g,mode),route:()=>tnRoute(g,mode),
     source:()=>tnOriginal(g),timing:()=>tnClock(g),arcs:()=>tnArcs(g),groups:()=>tnGames(d,g,game,mode),spread:()=>tnSpread(d)
   }
   const title=topic==='spread'?'10경기 전체':(game==='all'?'10경기 전체':game+'번 경기')+' · '+num(g.clips)+'개 랠리 · '+num(g.refs.frames)+'장'
   body.innerHTML=`<div id="tn-scope">${badge(title)}</div>`+(!d.complete?note('원본 표식과 제공 좌표 실험을 확인할 수 있습니다. 앱을 처음부터 재생하는 영상 검사는 진행 중입니다.'):'')+pages[topic]()
   $('#tn-link').setAttribute('href','#tennis?view=broadcast&topic='+topic+'&game='+game+(modes?'&setup='+mode:''))
   for(const button of body.querySelectorAll('[data-tn-game]'))button.onclick=()=>{
     games.value=button.dataset.tnGame
     draw()
     body.querySelector('[data-tn-game="'+games.value+'"]')?.focus({preventScroll:true})
   }
 }
 for(const x of [tab,games,modes])if(x)x.onchange=draw
 draw()
}
