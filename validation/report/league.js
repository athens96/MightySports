const lgTitle={rate:'영상 속 공과 투구 신호',buffer:'원본 재분석 비용',clip:'예시별 관측 시각',identity:'영상 표식과 경기 찾기',activity:'플레이 기록 대조',counts:'자동 볼과 실제 투구',leaks:'검증 구간 중복'}
const lgApproach={full:'25Hz 전체',pixel:'25Hz · 공 모형 끔',half:'12.5Hz',sparse:'5Hz',short:'5Hz · 동작 짧게',long:'5Hz · 동작 길게',trio:'5Hz · 세 역할도 확인',wait400:'12.5Hz · 0.4초 대기',wait800:'12.5Hz · 0.8초 대기'}
const lgKeys={ball:'볼',strike:'스트라이크',swing:'스윙',bunt:'번트',hit:'타격',hbp:'몸에 맞는 공',neg:'비교 예시',foul:'파울'}
const lgSignals={arms:'팔',followThrough:'팔로스루',stride:'보폭',legLift:'다리 들기',plate:'홈 부근',platePixels:'홈 부근 픽셀',towardPlate:'홈 방향',plateFlight:'홈 방향 비행',learnedBall:'학습 모형'}
const lgWhen=x=>x==null?'—':fmt(x/1000,2)+'초'
const lgSearch={source:'원래 시각 순',day:'음수 시각 보정',shift:'절반 순환 이동'}
function lgName(id){
 return lgKeys[id.slice(0,-1)]+' '+id.at(-1)
}
function lgView(d){
 const selectClips=d.cases.filter(q=>q.mode==='full').map(q=>[q.clip,lgName(q.clip)])
 return `<p class="small">AJ Piergiovanni and Michael S. Ryoo · ${labelSource('https://arxiv.org/abs/1804.03247','Fine-grained Activity Recognition in Baseball Videos (2018)')} · ${labelSource('https://github.com/piergiaj/mlb-youtube/tree/7187fbc1801daab9141d5b6a9ad4b679a96b15bf','공개 자료')}</p>
 <div class="controls" id="lg-panel">${select('lg-topic','MLB 장면 확인',Object.entries(lgTitle),'rate')}
 ${select('lg-clip','짧은 영상 예시',selectClips,'swing2')}
 ${select('lg-rule','경기 연결 조건',Object.entries(lgSearch),'day')}
 <a class="action" id="lg-link" href="#baseball?view=league">현재 조건 링크</a></div>
 <div id="lg-body" class="stack"></div>`
}
function lgRate(d,buffer){
 const full=d.performance[0],other=d.performance.find(q=>q.mode==='wait800')
 const rows=d.performance.filter(q=>buffer||['full','pixel','half','sparse'].includes(q.mode))
 const observed=rows.filter(q=>q.mode!=='pixel')
 return cards(stat('공개 동영상 예시',num(full.positive+full.negative),'투구 '+full.positive+'개 · 비교 '+full.negative+'개'),
 stat('원래 영상 입력',num(full.input)+'장','25Hz 실제 프레임'),
 stat('5Hz · 궤적 첨부',box(d.performance[3].path,d.performance[3].positive),'같은 투구마다 시작점 5개','warn'),
 stat(buffer?'0.8초 대기 · 궤적 첨부':'25Hz · 궤적 첨부',buffer?box(other.path,other.positive):box(full.path,full.positive),buffer?'재분석 '+other.opened+'번':'25Hz 입력을 그대로 사용'))+
 panel(buffer?'추가로 읽은 장수와 궤적 확보':'동작을 잡아도 공을 놓칠 수 있습니다',
  bars(observed.map(q=>[lgApproach[q.mode],ratio(q.path,q.positive),box(q.path,q.positive)+'번 궤적 첨부']))+
  table('투구 예시 입력 조건별 결과',['조건','투구 신호','궤적 첨부','모든 시작점 궤적','첫 신호에 공 없음','비교 예시 오신호','입력 비율'],
   rows.map(q=>[lgApproach[q.mode],box(q.pitch,q.positive),box(q.path,q.positive),box(q.stable,full.positive),num(q.waited),box(q.false,q.negative),pct(q.work,2)]))+
  note('연구진이 공개한 짧은 GIF 예시를 실제 앱으로 처리했습니다. 궤적은 최종 투구에 공 좌표가 한 개 이상 붙은 경우입니다. 공 위치의 정답과 대조하지 못해 좌표가 맞았는지는 알 수 없습니다. 같은 예시의 시작점들을 독립적인 투구처럼 세면 안 됩니다.',true),
  '기본 시간 간격을 유지했습니다. 5Hz는 프레임 간격이 200ms여서 학습 모형이 허용하는 170ms를 넘습니다. 공 모형을 끈 조건에서도 픽셀 탐색은 동작합니다.')+
 (buffer?panel('입력 장수는 재분석까지 더했습니다',
 table('원본 재분석 단가',['방법','기본 입력','추가 입력','합계 / 전체','재분석 수','추가로 회복','첫 궤적 시각 차'],
 rows.map(q=>[lgApproach[q.mode],num(q.initial),num(q.replayed),box(q.input,q.source),num(q.opened),q.mode.startsWith('wait')?num(q.repair):'—',q.lag===null?'—':fmt(q.lag)+' ms']))+
 `<p>5Hz 방식은 투구 신호를 받으면 앞 0.64초와 뒤 1초 또는 앞 1.4초와 뒤 1.24초를 25Hz로 다시 봅니다. 세 역할 방식은 투수·타자·포수가 함께 보일 때도 시작합니다. 이 세 방식은 재분석 결과만 셉니다.</p><p>12.5Hz 방식은 신호 뒤 0.4초 또는 0.8초 동안 공이 붙는지 확인합니다. 그대로 비어 있으면 원본을 다시 보고 후보가 하나일 때만 보충합니다. 예시에서 관찰된 실패를 참고해 만든 조건입니다.</p>`,
 '입력에는 비교 영상도 포함합니다. 시각 차는 25Hz 원본과 둘 다 궤적이 붙은 조합에서 첫 표시 시각 차의 중앙값입니다. 실제 계산 시간과 전력은 별도 측정이 필요합니다.'):
 panel('두 가지 보완 방법',
  `<div class="controls">${go('baseball?view=league&topic=buffer','재분석 범위 비교')+go('baseball?view=league&topic=clip&clip=swing2','스윙 장면 시간표')+go('baseball?view=mound&topic=windows','투구 시간과 관측 기회')}</div>`))
}


function lgClip(d,id){
 const rows=d.cases.filter(v=>v.clip===id)
 const time=s=>s.split(' ').filter(Boolean).map(pair=>{
  const [k,z]=pair.split('@')
  return ({pitch:'투구',swing:'스윙',inplay:'타구',run:'달리기',return:'반환구'})[k]+' '+lgWhen(+z)
 }).join(' · ')||'—'
 const cues=q=>q.cues.split(' ').filter(Boolean).map(k=>lgSignals[k]||esc(k)).join(' · ')||'—'
 return panel(esc(lgName(id))+' · 원본 '+num(rows[0].source)+'장',
 table('영상 예시의 처리 순서',['조건','첫 입력','읽은 장수','추가 처리 시작','첫 투구 표시','첫 공 궤적','공 좌표 수','보충'],
  rows.map(v=>[lgApproach[v.mode],lgWhen(v.phase*40),num(v.input),lgWhen(v.trigger),lgWhen(v.first),lgWhen(v.track),num(v.points),v.repair?'예':'—']))+
  details('투구 근거와 앱의 사건 시각',table('동작 표식과 사건 시계',['조건','첫 입력','동작 근거','사건과 시각'],
   rows.map(v=>[lgApproach[v.mode],lgWhen(v.phase*40),cues(v),time(v.sequence)])))+
  note('사건 시각은 앱이 배정한 순간입니다. 표시 시각은 사건 또는 공이 실제로 보이기 시작한 입력 시점입니다. 별도 재분석에서는 발동 시각보다 앞선 결과를 표시할 수 없습니다.'),
  '454×256 · 한 장 40ms · 마지막 상태에서 유효한 투구 기준')
}
function lgIdentity(d,k){
 const t=d.search.filter(v=>v.method===k)
 return panel('볼과 그 외 기호 두 종류로 찾은 경기',
 table('연결 방법 비교',['순서','채택 / 영상','수정 없음','구간','기록 투구','고정 일치','모호','대응 없음'],
  d.alignment.map(q=>[lgSearch[q.method],box(q.matched,q.tried),...['exact','clips','official','same','ambiguous','missing'].map(k=>num(q[k]))]))+
  `<p>2017년 2,469경기에서 짧은 장면 순서와 가장 가까운 경기 후보를 찾았습니다. 전체 기호 수 대비 편집 거리가 8% 이내이고 차선보다 8%p 이상 앞선 포스트시즌 경기만 연결했습니다.</p>`+
  note(`음수 시작 시각 ${num(d.splits[0].negStart)}건에 하루를 더해 순서를 바꿔 봤습니다. 절반 이동은 이 순서를 다시 반 바퀴 돌린 대조군입니다. 시간과 기호는 공개 주석에서 읽었습니다.`))+
  panel(lgSearch[k]+' · 영상별 후보',
   table('2017 경기 연결',['영상','표식','1순위','판정','수정 수','편집 비율','2순위 비율','차이'],
    t.map(q=>[q.video,q.clips,esc(q.game),q.accepted?'채택':'보류',q.edits,pct(q.distance,2),pct(q.second,2),fmt(q.gap*100,2)+'%p'])),
    '가장 가까운 후보를 기록하되 기준에서 벗어나면 채택하지 않습니다.')
}
function lgActivity(d){
 const names={'in play':'인플레이',foul:'파울','hit by pitch':'몸에 맞는 공',hit:'배트 접촉',swing:'스윙'}
 const a=d.alignment.find(q=>q.method==='day')
 return cards(stat('연결한 영상',box(a.matched,a.tried),'2017년 포스트시즌'),
 stat('짝이 고정된 표식',box(a.same,a.clips),num(a.official)+'구와 비교'),
 stat('모호한 짝',num(a.ambiguous),'최적 정렬이 여러 개','warn'),stat('연결할 수 없는 표식',num(a.missing),'자동 볼 등 확인','warn'))+
  panel('표식과 기록지에서 같은 동작이었나',
  table('동작별 교차 확인',['동작','양쪽 일치','영상 전체','기록 전체','양쪽 일치 / 영상','양쪽 일치 / 기록','고정 쌍 안의 일치'],
   d.scores.map(q=>[names[q.kind],num(q.found),num(q.cues),num(q.full),share(q.found,q.cues,2),share(q.found,q.full,2),box(q.same,q.pairs)]))+
   `<p>시간을 보정하고 가장 적은 수정으로 연결되는 모든 순서에서 짝이 고정된 동일 기호만 비교했습니다. 마지막 열은 양쪽에서 해당 동작이 없는 경우도 포함합니다.</p>`+
   note('긴 경기 영상은 연구진의 표식으로 검증했습니다. 앱이 픽셀에서 해당 동작을 직접 찾아낸 정확도로 해석할 수 없습니다. 배트 접촉에는 파울도 포함하며 안타 수와는 다릅니다.',true))
}
function lgCounts(d){
 const a=d.automatic[1],names={physical:'실제 투구',withV:'자동 볼 기호 추가',holdFour:'동시 네 표식 보류'}
 return panel('투구하지 않았는데 볼이 네 번 기록된 장면',
 table('자동 볼 가정에 따른 대응',['비교법','표식 수','경기 기록','수정 거리','고정 일치','자동 볼 일치'],
  d.automatic.map(q=>[names[q.method],num(q.query),num(q.target),num(q.cost),num(q.paired),num(q.aligned)]))+
  `<p>같은 시각에 속도와 구종 없이 볼 네 개가 나온 묶음은 ${num(a.flagged/4)}개였습니다. 기록의 자동 볼 기호와 연결하면 ${box(a.aligned,a.flagged)}개가 고정된 짝으로 일치합니다.</p>`+
  note('앞의 연결 결과를 보고 찾은 설명입니다. 자동 볼을 실제로 던진 공으로 세거나 가상 궤적을 만들면 투구 수가 부풀 수 있습니다.'))
}
function lgLeaks(d){
 const q=d.quiet,v=d.intervals
 return panel('검증 영상이 학습 구간과 겹친 경우',
 table('분할별 시간 겹침',['구간','학습','검증','검증 중 겹침','겹친 시간','검증 시간','시간 비중'],
  d.splits.map(r=>[r.kind==='short'?'짧은 표식':'긴 표식',num(r.training),num(r.testing),num(r.touch),num(r.overlap/1000)+'초',num(r.testMs/1000)+'초',share(r.overlap,r.testMs)]))+
  `<p>긴 구간 안의 세부 표식 ${num(v.annotations)}개를 원영상과 동작, 시작·끝 시각으로 묶으면 ${num(v.unique)}개입니다. 그중 ${num(v.shared)}개는 학습과 검증 양쪽에 있습니다.</p><p>동작이 없을 것으로 분류된 ${num(q.negative)}개 구간 중 ${num(q.activityOverlap)}개가 세부 동작 표식과 시간상 겹쳤습니다. 겹치는 시간은 일부일 수 있습니다.</p>`+
  note('평가용 영상을 따로 고를 때는 경기와 원영상 단위로 나누고, 동작이 없다는 구간도 다시 확인해야 합니다. 여기서는 이 자료로 모델을 학습하지 않았습니다.',true))
}
function bindLeague(d,params){
 const t=$('#lg-topic'),c=$('#lg-clip'),m=$('#lg-rule'),b=$('#lg-body')
 if(params.get('view')==='league')for(const [k,q]of [['topic',t],['clip',c],['rule',m]])bbGo(q,params.get(k))
 function draw(){
  const p=t.value, args=new URLSearchParams({view:'league',topic:p})
  for(const [key,el,on]of [['clip',c,p==='clip'],['rule',m,p==='identity']]){
   el.closest('label').hidden=!on
   if(on)args.set(key,el.value)
  }
  const screens={rate:()=>lgRate(d,false),buffer:()=>lgRate(d,true),clip:()=>lgClip(d,c.value),
    identity:()=>lgIdentity(d,m.value),activity:()=>lgActivity(d),counts:()=>lgCounts(d),leaks:()=>lgLeaks(d)}
  b.innerHTML=(['identity','activity','counts'].includes(p)?bbNotice(d):'')+screens[p]()
  $('#lg-link').setAttribute('href','#baseball?'+args.toString())
 }
 t.onchange=c.onchange=m.onchange=draw
 draw()
}

