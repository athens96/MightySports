const mhTopic={windows:'공을 볼 수 있는 시간',plate:'홈 통과 위치 오차',history:'이전 경기로 보정',body:'투구 동작과 투구 손',order:'동작 순서와 역재생',source:'측정 조건과 누락'}
const mhLabel={bare:'무회전',catalog:'앱 기본값',rate:'회전수 제공',axis:'회전수·축 제공',personal:'이전 날짜의 편차 보정'}
const mhCode={all:'전체',FF:'포심',SI:'싱커',SL:'슬라이더',CU:'커브',CH:'체인지업',FS:'스플리터',other:'그 밖의 구종'}
const mhBody={clean:'관절 품질 통과',other:'표지 미통과 · 시각 온전',combined:'시각 온전한 표본 전체'}
const mhMode={main:'기본',mound:'투수 단독 역할',tight:'몸 상자 여백 없음',wide:'여백 12%',confidence:'관절 세 번째 열 사용',reverse:'역재생',still:'첫 자세로 정지'}
function mhView(){
 return `<div class="controls" id="mh-panel">
 ${select('mh-topic','투구 분석',Object.entries(mhTopic),'windows')}
 ${select('mh-stage','2021년',[['all','전체 기간'],['late','7~9월'],['early','4~6월']],'all')}
 ${select('mh-code','구종',Object.entries(mhCode),'all')}
 ${select('mh-hand','투구 손',[['all','모든 투수'],['L','좌투'],['R','우투']],'all')}
 ${select('mh-quality','동작 표본',Object.entries(mhBody),'clean')}
 <a class="action" href="#baseball?view=mound" id="mh-link">현재 조건 링크</a></div><div class="stack" id="mh-body"></div>`
}
function mhWindows(x){
 const times=x.duration, obs=x.observations
 return cards(stat('기록된 투구',num(x.sample),num(x.games)+'경기'),stat('비행 시간 중앙값',fmt(times.median)+' ms','10~90% · '+fmt(times.p10)+'~'+fmt(times.p90)+' ms'),
 stat('5Hz 관측 기회',fmt(obs[0].expected,2)+'회','시간 간격 200ms','warn'),stat('30Hz 관측 기회',fmt(obs.find(v=>v.hz===30).expected,2)+'회','시간 간격 약 33ms'))+
 panel('공이 손을 떠난 뒤 몇 번 볼 수 있을까',
  bars(obs.map(v=>[v.hz+' Hz',ratio(x.sample-v.below3,x.sample),box(x.sample-v.below3,x.sample)+'구',v.hz<10?'warn':'']))+
  table('투구 기록으로 계산한 관측 기회',['초당 분석','평균 기회','전체 최저~최고','최소 횟수 중앙값','3장 미만 가능','5장 미만 가능'],
   obs.map(v=>[v.hz+'Hz',fmt(v.expected,2),v.low+'~'+v.high+'장',v.guaranteed+'장',num(v.below3)+'구',num(v.below5)+'구']))+
  `<p>표의 최소 횟수는 시작 시점을 불리하게 둔 값입니다. 평균은 처리 시점과 투구가 일정한 간격으로 맞춰지지 않았다고 가정합니다. 실제 영상에서는 가림, 모션 블러, 화면 전환으로 기회가 줄어듭니다.</p>`+
  (D.league?go('baseball?view=league&topic=rate','영상 예시의 실제 입력 속도 비교'):''),
  '막대는 시작 시점이 달라도 최소 세 장을 볼 수 있는 투구의 비율입니다. 공 인식률은 따로 측정해야 합니다.')
}
function mhError(x,m,prior){
 const top=m.find(z=>z.arm===(prior?'personal':'axis')),base=m.find(z=>z.arm===(prior?'axis':'catalog'))
 if(!top)return note('이 조건에서는 비교 가능한 투구가 없습니다. 회전 정보가 있는 여섯 구종이며, 이전 경기를 사용하려면 같은 투수와 구종의 기록이 전날까지 15구 이상 필요합니다.',true)
 const title=prior?'과거 편차를 빼기 전과 후':'회전 조건을 바꿨을 때'
 return cards(stat('같은 투구 비교',box(top.sample,x.sample),num(top.pitchers)+'명 · '+num(top.games)+'경기'),
  stat(mhLabel[base.arm],fmt(base.median,2)+' cm','위치 오차 중앙값'),
  stat(mhLabel[top.arm],fmt(top.median,2)+' cm','위치 오차 중앙값'),
  stat('더 가까운 투구',share(top.closer,top.sample),box(top.better,top.games)+'경기에서 중앙값 감소'))+
 panel(title+' · 홈플레이트 앞선',
 table('통과 위치의 거리 오차',['조건','중앙값','90백분위','5cm 이내','10cm 이내','20cm 이내','수평 편차','수직 편차'],
  m.map(z=>[mhLabel[z.arm],fmt(z.median,2),fmt(z.p90,2),...['close5','close10','close20'].map(k=>share(z[k],z.sample)),fmt(z.x,2),fmt(z.z,2)]))+
 `<p>${prior?'해당 투수·구종의 이전 날짜 기록만 모아 평균 편차를 뺐습니다. 당일 첫 경기 기록도 다음 경기의 보정에 넣지 않았습니다.':'구종, 던지는 손, 출발 위치, 50피트 지점의 속도 성분을 제공했습니다. 앱의 구종별 기본 회전값을 실측 회전수와 회전축으로 차례로 바꿨습니다.'}</p>`+
 note('비교 단위는 cm입니다. 실제 홈 통과 위치를 넣지 않고 앱의 비행 계산을 호출했지만, 50피트 지점의 속도 자체가 추적 측정치입니다. 영상에서 독립적으로 예측한 위치 오차와는 범위가 다릅니다.',true)+
 (D.retro?go('baseball?view=book&topic=pair','투구 순서와 기록 대조'):''),
 '2021년 탬파베이 홈경기 · 같은 투구끼리만 대조합니다. 기간을 7~9월로 설정하면 뒤 기간만 확인할 수 있습니다.')
}


function mhBodyPanel(rows,n){
 const cut=rows.filter(q=>q.mode==='main')
 const a=cut[0],b=cut.find(q=>q.hz===10),c=cut.find(q=>q.hz===5)
 return cards(stat('동작 표본',num(a.clips)+'구',num(a.pitchers)+'명 · '+num(a.games)+'경기'),
  stat('모든 시작점에서 신호',box(b.stable,b.clips),'10Hz · 시작점 '+b.phases+'개'),
  stat('모든 시작점에서 신호',box(c.stable,c.clips),'5Hz · 시작점 '+c.phases+'개','warn'),
  stat('투구 손 일치',box(a.correct,a.trials),'60Hz · 보류 '+num(a.held)+'구'))+
 panel('같은 동작을 다른 속도로 관찰',
 table('동작 신호 재현성',['속도','시작점 수','신호 / 조합','모든 시작점 성공','한 번 이상 성공','신호 중앙값','누락 시각'],
 cut.map(r=>[r.hz+'Hz',r.phases,box(r.passed,r.trials),box(r.stable,r.clips),box(r.some,r.clips),fmt(r.median)+' ms',num(r.missing)]))+
 table('다리 들기로 추정한 투구 손',['속도','왼손 기준','오른손 기준','일치','오답','보류','모든 시작점 정답','동작도 잡힘'],
 cut.map(r=>[r.hz+'Hz',...['left','right','correct','wrong','held','correctAll','withCue'].map(k=>num(r[k]))]))+
 `<p>신호 시각의 기준은 자료 제공자가 추정한 다리 들기 시점입니다. 던지는 손은 양 무릎과 발목의 높이 차로 추정했습니다. 표의 조합은 같은 투구를 시작 시점만 바꿔 반복한 수입니다.</p>`+
 note(`기본 자료 ${num(n.keys)}구 중 시각이 유일한 ${num(n.unique)}구, 두 품질 조건도 통과한 ${num(n.good)}구가 있습니다. 투수임을 이미 아는 상태에서 외부 관절 좌표를 넣은 실험입니다.`,true),
 '영상 전체에서 투수를 찾아내는 문제와 구별하기 위해 같은 몸의 관절을 시간순으로 입력했습니다.')+
 panel('10Hz에서 조건별로 비교',table('10Hz 신호 확인',['조건','신호 / 조합','모든 시작점 성공','하나 이상 성공'],
 rows.filter(r=>r.hz===10).map(r=>[mhMode[r.mode],box(r.passed,r.trials),box(r.stable,r.clips),box(r.some,r.clips)])))
}
function mhOrder(rows){
 const kind={cue:'앱의 투구 동작',pair:'들기 → 펴기',full:'준비 → 들기 → 펴기'}
 const forward=rows.filter(r=>r.direction==='main'),reverse=rows.filter(r=>r.direction==='reverse')
 return panel('같은 동작을 거꾸로 돌리면',
  table('동작 순서와 추가 지연',['조건','추가 대기','정방향 신호','역방향 신호','정방향 모든 시작점','역방향 모든 시작점','추가 지연 평균'],
  forward.map(a=>{
   const b=reverse.find(q=>q.kind===a.kind&&q.limit===a.limit)
   return [kind[a.kind],a.limit+' ms',box(a.passed,a.phases),box(b.passed,b.phases),box(a.stable,a.clips),box(b.stable,b.clips),fmt(ratio(a.delay,a.passed),1)+' ms']
  }))+
  `<p>다리를 들며 손을 모은 뒤 양손이 멀어지고 발목 높이 차가 줄어드는지 봤습니다. 세 단계에서는 직전의 준비 자세도 요구합니다. 추가 대기는 앱의 첫 신호가 나온 뒤 허용한 시간입니다.</p>`+
  note('역순으로 돌려도 신호가 나온 사례를 보고 추가한 조건입니다. 실제 영상 속 견제·송구·정지 장면의 오탐률은 이 표로 알 수 없습니다.',true),
  '10Hz · 각 투구당 여섯 가지 시작점 · 관절 정보만 사용 · 양손 투수 합산')
}
function mhSource(d){
 const p=d.body,i=p.overlap
 return panel('두 관절 파일을 합치지 않은 이유',
 table('관절 입력 상태',['자료','좌표 행','조합 키','동봉표 연결','시각 구간 충족','시각별 1인','품질 통과'],
  p.inventory.map(r=>['Part '+r.part,...['rows','keys','join','complete','unique','good'].map(k=>num(r[k]))]))+
 `<p>투수 구분값·구종·표본 번호가 모두 같은 키가 ${num(i.both)}개였습니다. 행 수도 같은 경우는 ${num(i.sameRows)}개, 관절과 시각까지 같은 경우는 ${num(i.sameTrack)}개였습니다. 파일 1만 투구 손과 동작 시험에 사용했습니다.</p>`)+
 panel('적분 간격을 바꾼 수치 점검',
 table('적분 오차 비교',['조건','투구','위치 차 중앙값','위치 차 최댓값','시간 차 최댓값'],
 d.flight.numerical.map(q=>[mhLabel[q.arm],q.n,fmt(q.delta.median,5)+' cm',fmt(q.delta.maximum,5)+' cm',fmt(q.ms.maximum,5)+' ms'])),
 '1/250초와 1/2,000초 계산을 같은 투구에서 비교했습니다. 실제 위치에 대한 오차는 홈 통과 위치에서 확인할 수 있습니다.')
}
function bindMound(d,params){
 const t=$('#mh-topic'),body=$('#mh-body')
 const options=['stage','hand','code','quality'].map(k=>[k,$('#mh-'+k)])
 if(params.get('view')==='mound')for(const [k,el]of [['topic',t],...options])bbGo(el,params.get(k))
 function show(){
  const key=t.value, k=new URLSearchParams({view:'mound',topic:key}),pitch=['windows','plate','history'].includes(key)
  const use={stage:pitch,code:pitch,hand:pitch||key==='body',quality:['body','order'].includes(key)}
  const other=$('#mh-quality').querySelector('[value="combined"]')
  other.disabled=key==='order'
  if(other.disabled&&other.selected)$('#mh-quality').value='clean'
  for(const [name,el]of options){
   el.closest('label').hidden=!use[name]
   if(use[name])k.set(name,el.value)
  }
  const match=r=>['stage','code','hand'].every(name=>r[name]===k.get(name))
  const methods={
   windows:()=>mhWindows(d.flight.coverage.find(match)),
   body:()=>mhBodyPanel(d.body.cues.filter(r=>r.population===k.get('quality')&&r.hand===k.get('hand')),d.body.inventory[0]),
   order:()=>mhOrder(d.body.direction.filter(r=>r.clean===(k.get('quality')==='clean'))),
   source:()=>mhSource(d)
  }
  const prior=key==='history'
  body.innerHTML=methods[key]?methods[key]():mhError(d.flight.coverage.find(match),d.flight.summary.filter(r=>match(r)&&r.history===prior),prior)
  $('#mh-link').setAttribute('href','#baseball?'+k.toString())
 }
 for(const el of [t,...options.map(x=>x[1])])el.onchange=show
 show()
}

