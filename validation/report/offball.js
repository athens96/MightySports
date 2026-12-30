// The provider's involvement, our past choices, and reception geometry are separate counts.
const runTypes={
 run_ahead_of_the_ball:'공보다 앞서기',behind:'수비 뒷공간',support:'지원',coming_short:'가까이 받기',
 dropping_off:'뒤로 빠지기',cross_receiver:'크로스 수신',pulling_wide:'측면으로 벌리기',
 pulling_half_space:'하프스페이스 이동',overlap:'오버래핑',underlap:'언더래핑'
}
const runInputs={
 'skill-10-observed':'10Hz · 직접 감지', 'skill-5-observed':'5Hz · 직접 감지',
 wide:'실험 · 10Hz 넓은 접촉 거리', long:'실험 · 거리와 속도 구간 확대',
 'skill-10-all':'10Hz · 추정 포함', 'skill-5-all':'5Hz · 추정 포함',
 completeLong:'실험 · 거리와 속도 구간 확대 + 추정 포함'
}
const runTime={'0':'패스 순간','4':'0.4초 전','8':'0.8초 전'}
const runOptions={run:'움직이던 수신 대상',other:'그 외 수신 대상',...runTypes}
const runViews={choices:'패스 전 후보',motion:'수신 후 거리',third:'제3자 침투',source:'기록 대조'}
const runPick=(items,key,base)=>Object.hasOwn(items,key)?key:base
const runValue=(v)=>Number.isFinite(v)?fmt(v,2)+'m':'—'
function offballPanel(){
 const s=F.offball.scope
 return note('호주 A리그 20경기에서 기록된 공 없는 움직임 '+num(s.movements)+'건을 확인했습니다. 동료가 뛴 방향, 실제 패스 대상, 공을 받은 뒤 확보한 간격을 나누어 봅니다. 팀·선수·공격 방향을 알고 있는 좌표 검사입니다.')+
  '<div class="controls" role="group" aria-label="움직임 확인">'+Object.entries(runViews).map(([k,v])=>`<button data-run-view="${k}">${v}</button>`).join('')+
  '</div><div class="toolbar" id="run-tools"></div><div class="stack" id="run-body"></div>'
}
function runStages(stages,total){
 return `<div class="bars">${stages.map(([name,n,tone])=>`<div class="bar"><span>${name}</span><b>${num(n)} <small>${share(n,total)}</small></b><div class="rail"><span class="${tone||''}" style="width:${100*(ratio(n,total)||0)}%"></span></div></div>`).join('')}</div>`
}
function runScopeCopy(key,a){
 const wide=['wide','long','completeLong'].includes(key)
 const horizon=key==='long'||key==='completeLong'
 return (wide?note('검증용 입력입니다. 10Hz에서 접촉 거리를 0.85m에서 1.55m로 넓혔습니다. '+(horizon?'패스 확정에는 앞뒤 약 0.2초의 속도도 확인했습니다. 수신 후보 순위에는 이후 속도를 사용하지 않습니다. ':'')+'공에 가까웠던 '+num(a.owners)+'개 시점 중 선수 발이 경기장 밖인 '+num(a.outside)+'개 시점은 전술판이 제외했습니다.',true):'')
}
function runChoices(d,arm,lead,type){
 const a=d.arms[arm],at=k=>a.choices[k][type],p=at(lead),n=p.n
 const phases=[
  ['대상이 기록된 패스',n],['판정 가능한 목록',p.available],['실제 대상이 목록에 포함',p.shown],
  ['상위 세 명 안에 포함',p.three,'cool'],['1위와 일치',p.first,'cool']
 ]
 const before=['8','4','0'].map(k=>{
  const q=at(k)
  return [k===lead?'<strong>'+runTime[k]+'</strong>':runTime[k],num(q.n),type==='other'?'—':num(q.moving),num(q.available),num(q.shown),num(q.three),countpct(q.first,q.n),share(q.first,q.available)]
 })
 const main=cards(stat('같은 패스 집합',num(n)+'건',runOptions[type]+' · '+runTime[lead]),
  stat('목록 표시',share(p.available,n),box(p.available,n)+' · 95% 구간 '+range(p.ready.interval)),
  stat('전체 중 1위 일치',share(p.first,n),box(p.first,n)+' · '+range(p.top.interval),'warn'),
  stat('목록이 뜬 때 1위 일치',share(p.first,p.available),box(p.first,p.available)+' · 목록이 있을 때'))
 const cause=panel('목록이 비었던 이유',table('후보를 낼 수 없던 패스',['상태','건수','대상 중 비율'],[
   ['최근 0.4초에 소유 후보가 없음',p.noRecentOwner],['해당 패서가 소유하기 전',p.beforePossession],
   ['다른 선수로 소유 판정',p.differentOwner],['같은 소유자지만 후보가 없음',p.empty]
 ].map(([name,v])=>[name,num(v),share(v,n)])),
 '직전 소유 판정 한 건을 확인합니다. 더 이른 후보로 돌아가 유리한 결과를 찾지 않습니다.')
 const ranking=panel('같은 후보 목록으로 순위만 바꾸면',table('고정 후보 목록',['정렬','실제 대상 1위','목록이 있을 때','전체 시도 기준'],[
  ['전술판 · 경로 상태와 전진량',p.first],['가장 가까운 동료',p.nearest],['가장 앞선 동료',p.forward]
 ].map(([name,v])=>[name,num(v),share(v,p.available),share(v,n)]))+
 note('전술판과 가장 가까운 동료의 1위 일치율 차이는 '+hoopDelta(p.nearDelta)+'입니다. 기록된 대상은 실제 선택을 뜻합니다. 다른 동료에게 줬을 때의 결과는 알 수 없습니다.'),
 '전체 시도 기준 차이입니다. 대괄호는 20경기를 2,000회 재표집한 95% 구간입니다.')
 return main+runScopeCopy(arm,a)+`<div class="grid two">${panel(runTime[lead]+' · '+runOptions[type],runStages(phases,n),
     '같은 패스 수를 분모로 각 단계에서 남은 장면을 셉니다.')}${cause}</div>`+
  panel('패스하기 전부터 수신자가 보였을까',table('같은 대상의 시점별 순위',['시각','시도','뛰기 시작','목록','포함','3위 안','1위 / 전체','1위 / 목록'],before)+
   (lead==='0'?'':note('패스 순간과 '+runTime[lead]+'에 모두 목록이 있던 '+num(p.both)+'건에서 1위는 '+num(p.thenFirst)+'건에서 '+num(p.nowFirst)+'건으로 바뀌었습니다. 두 시점 모두 맞은 경우는 '+num(p.kept)+'건입니다. 앞선 시각에서 패스 순간을 뺀 차이는 '+hoopDelta(p.leadDelta)+'입니다.')),
   '유형은 패스 순간의 외부 기록으로 정한 뒤 모든 시점에서 같은 분모를 씁니다. 움직임 시작 전이나 공 소유 전의 시도도 남습니다.')+
  ranking+
  panel('움직임에 따른 차이',table('10개 유형별 후보',['유형','기록된 이동','해당 패스','목록','포함','1위','가장 가까운 선수','기록상 수신'],Object.entries(runTypes).map(([k,label])=>{
   const q=a.choices[lead][k],r=d.kinds[k]
   return [k===type?'<strong>'+label+'</strong>':label,num(r.moves),num(q.n),share(q.available,q.n),num(q.shown),countpct(q.first,q.n),num(q.nearest),box(r.caught,r.linked)]
  })),runTime[lead]+' 기준입니다. 패스 순간 움직이고 있었고 해당 선수에게 패스했다는 양쪽 기록이 맞아야 해당 패스에 포함합니다. 기록된 이동 수에는 공이 오지 않은 경우도 들어갑니다.')+
  details('입력 조건별 후보와 순위',table('설정에 따른 순위',['입력','목록','포함','1위','근거리 1위','1위 / 전체'],Object.entries(d.arms).map(([k,v])=>{
   const z=v.choices[lead][type]
   return [runInputs[k],num(z.available),num(z.shown),num(z.first),num(z.nearest),share(z.first,z.n)]
  }))+
   note('5Hz에서는 한 번에 이동할 수 있는 범위가 커져 공 소유에 허용하는 거리가 1.55m입니다. 10Hz 기본은 0.85m입니다. 주기와 거리의 효과를 구분하기 위해 10Hz 거리만 바꾼 실험을 함께 표시합니다.'),true)
}


function runMotion(d,arm){
 const a=d.arms[arm],m=a.motion,g=m.all,c=g.count,s=g.metrics
 const statset=[
 ['공이 떠난 순간 위치','origin'],['공을 받은 순간 위치','destination'],['이동거리','displacement'],
 ['공격 방향 전진량','progress'],['수신 순간 최근접 거리','arrival'],['출발 위치에서 수비까지','frozen'],
 ['확보한 간격','space']
 ]
 const e=(row,field)=>row.metrics[field].mae===null?'—':runValue(row.metrics[field].mae)
 return cards(
  stat('이동량 비교 가능',box(c.measured,c.n),share(c.measured,c.n)+' · '+range(g.coverage.interval)),
  stat('이동거리 오차',runValue(s.displacement.mae),'중앙값 '+runValue(s.displacement.medianAbs)+' · 절댓값'),
  stat('수비 간격 비교 가능',box(c.comparable,c.n),share(c.comparable,c.n)+' · 판정 기준이 있는 '+num(c.seenSpace)+'건 중'),
  stat('확보한 간격 오차',runValue(s.space.mae),'상대 선수와의 거리 변화 · 절댓값')
 )+runScopeCopy(arm,a)+
 `<div class="grid">${panel('성공한 패스가 어디까지 복원됐나',runStages([
  ['외부 기록의 양 끝이 확인된 패스',c.n],['두 선수와 두 시각 일치',c.link],['앱의 유효 패스',c.valid],['수신자 이동량 비교 가능',c.measured,'cool'],['수비 간격 비교 가능',c.comparable,'cool']
 ],c.n),'보낸 선수와 받은 선수가 같고, 두 시각이 각각 ±0.6초 이내인 패스를 한 번씩 연결합니다.')}
 ${panel('1.5m 이상 거리를 벌렸나',table('수비 간격 변화',['측정 기준','건수','비율'],[
  ['표시 중 확인',box(c.bothHigh,c.calledHigh),pct(g.correct.rate)],['관측한 기준 중 포착',box(c.bothHigh,c.referenceHigh),pct(g.found.rate)],
  ['기준 전체 중 확인',box(c.bothHigh,c.positives),share(c.bothHigh,c.positives)],['미비교 양성',num(c.positives-c.referenceHigh),share(c.positives-c.referenceHigh,c.positives)],
  ['늘고 줄어든 방향이 반대',num(c.switches),share(c.switches,c.comparable)]
 ]),'확인 가능한 간격 중 한쪽이 1.5m 이상 늘었다고 보고 반대쪽은 줄었다고 한 경우를 마지막 행에 표시합니다.')}</div>`+
 panel('어디에서 얼마나 차이 났나',table('이동량 오차',['값','비교 건수','평균 절대 오차','절대 중앙값','절대 상위 10% 경계','두 시각 ±0.1초'],statset.map(([title,k])=>[title,num(s[k].n),e(g,k),runValue(s[k].medianAbs),runValue(s[k].p90Abs),e(m.tight,k)]))+
 note('간격은 수신 시 위치에서 가장 가까운 수비수와의 거리에서, 원래 위치에 그대로 있었을 때 같은 시각의 가장 가까운 수비수와의 거리를 뺀 값입니다. 상대 10~11명의 위치가 경기장 안에 있는 경우를 씁니다. 다른 선택에 상대가 어떻게 반응했을지는 알 수 없습니다.'),
 '두 시각이 각각 ±0.1초 안에 맞은 비교는 이동거리 '+num(m.tight.count.measured)+'건, 수비 간격 '+num(m.tight.count.comparable)+'건입니다. 기록이 없는 곳은 0m로 넣지 않습니다.')+
 panel('같은 패스만 놓고 비교',table('양쪽이 같은 수신자를 측정한 경우',['조건','측정 가능','이동거리 오차','공통 건수','공통 · 이 조건','공통 · 기본','수비 공통','간격 · 이 조건','간격 · 기본'],
 Object.entries(d.arms).map(([k,q])=>{
  const v=q.motion
  return [runInputs[k],num(v.all.count.measured),e(v.all,'displacement'),num(v.observed.count.n),e(v.observed,'displacement'),e(v.usual,'displacement'),num(v.common.count.n),e(v.common,'space'),e(v.previous,'space')]
 })),'오차는 평균 절댓값입니다. 10Hz 직접 감지를 기본으로 두고 똑같은 참조 패스를 양쪽에서 모두 측정했을 때의 값을 비교합니다. 공급사 추정 위치도 참조에 들어갑니다.')
}

function runThird(d,arm){
 const a=d.arms[arm],q=a.third,r=q.label
 const sets={fast:'빠른 연계',label:'공급사의 움직임 조건',geometry:'거리와 전진 조건',overlap:'두 조건 동시 충족'}
 return cards(stat('빠른 3인 연계',num(q.fast.ref)+'건','두 전달 5초 이내 · B 소유 1.8초 이내'),
    stat('C의 달리기와 수신',num(r.ref)+'건','B가 패스하기 전부터 달리기 시작'),
    stat('앱의 제3자 침투',num(r.pred)+'건','이 중 동작 기록과 '+num(r.hit)+'건 일치'),
    stat('기록에서 찾은 비율',pct(r.recall.rate),box(r.hit,r.ref)+' · 95% 구간 '+range(r.recall.interval),'warn'))+
  runScopeCopy(arm,a)+
  `<div class="grid">${panel('A가 B에게, B가 C에게',runStages([
    ['C의 움직임과 수신 확인',r.ref],['두 패스 모두 일치',r.paired],['같은 전술 카드로 이어짐',r.shared,'cool'],['제3자 침투까지 일치',r.hit,'cool']
  ],r.ref),'A·B·C는 서로 다른 선수입니다. 상대가 끼어들지 않고 B가 공을 받아 같은 소유 안에서 C에게 보낸 두 패스를 확인합니다.')}
   ${panel('마지막 선수 C는 다음에 무엇을 했나',table('후속 전개',['기준','2초 내 전진 성공','기준 건수 중','앱과 일치한 장면'],Object.entries(sets).map(([k,v])=>{
    const z=q[k]
    return [v,num(z.onward),share(z.onward,z.ref),box(z.followed,z.hit)]
   })),'C가 공을 받은 뒤 2초 안에 다음 동료에게 성공한 패스로 4m 이상 전진했는지 확인합니다. 그 외에는 후속 전진이 확인되지 않았습니다.')}
  </div>`+
  panel('각 단계에서 연결된 장면',table('제3자 침투의 근거',['기준','해당','A → B','B → C','두 패스','같은 카드','침투 표시','표시 중 일치','해당 중 포착'],Object.entries(sets).map(([k,v])=>{
   const z=q[k]
   return [v,num(z.ref),num(z.first),num(z.last),num(z.paired),num(z.shared),num(z.hit),pct(z.precision.rate),pct(z.recall.rate)]
  }))+
   note('거리와 전진 조건은 첫 전달 30m 이내, 둘째 전달 4m 이상 전진입니다. A가 보낼 때 C의 위치를 기준으로 B가 보낼 때 C가 1.5m 이상, 공을 받을 때 3m 이상 전진해야 합니다. 판정에 필요한 좌표가 없던 '+num(q.fast.unknown)+'건도 표시에서 제외했습니다.'),
  '공급사의 움직임 기록과 앱이 쓰는 거리 조건은 겹칠 수 있습니다. 각각 실제로 뛴 기록 또는 위치에서 확인한 근거입니다. 감독의 지시나 선수의 시선은 이 자료에서 확인할 수 없습니다.')+
  panel('여러 입력에서 같은 연결을 확인하면',table('같은 제3자 침투 조건',['입력','앱 표시','두 패스 일치','같은 카드','달리기와 일치','기하 조건과 일치','두 기준 모두'],Object.entries(d.arms).map(([k,v])=>{
   const s=v.third
   return [runInputs[k],num(s.label.pred),num(s.label.paired),num(s.label.shared),box(s.label.hit,s.label.ref),box(s.geometry.hit,s.geometry.ref),box(s.overlap.hit,s.overlap.ref)]
  })),'두 패스와 카드 열은 공급사 움직임 조건에서 셉니다. 같은 패스가 연이어 나오는 여러 장면에 포함될 수 있습니다.')
}


function runOrigin(d,arm){
 const z=d.arms[arm],s=d.scope,rows=d.sources
 const hit=sum(rows,'near'),n=sum(rows,'available')
 const shared=rows.filter(r=>r.best===0).length
 return cards(
  stat('전체 패스 시도',num(s.total)+'건','수신 대상 미확인 '+num(s.unknown)+'건'),
  stat('패스 때 뛰던 수신 대상',num(s.unique)+'건','그 외 수신 대상 확인 '+num(s.without+s.ambiguous)+'건'),
  stat('두 좌표가 있는 곳',box(n,sum(rows,'total')),'출발과 도착을 각각 한 곳으로 비교'),
  stat('두 기록의 차이 2cm 미만',share(hit,n),box(hit,n)))+
  panel('패스와 움직임이 겹치지 않은 경우',table('동작과 수신의 시점',['이동 유형','모든 동작','해당 선수에게 패스','동작 뒤 패스','동작 전 패스','동작 중 패스','이 중 수신'],Object.entries(runTypes).map(([k,v])=>{
    const a=d.kinds[k]
    return [v,num(a.moves),num(a.targeted),num(a.prior),num(a.after),num(a.linked),num(a.caught)]
   })), '동작이 끝나고 패스한 '+num(s.before)+'건과 패스 후에 동작이 시작된 '+num(s.after)+'건은 주 분석에서 제외합니다. 같은 소유 중에 여러 선수가 동시에 움직일 수 있습니다.')+
  panel('선수 위치를 적은 두 기록의 차이',table('같은 선수의 프레임과 사건 위치 차이',['경기','같은 시각에 비교','2cm 미만','위치 차이 중앙값','상위 5% 경계','모든 시차 공통','−0.1초','같은 시각','+0.1초'],rows.map((r,i)=>[
    esc(d.names[i])+' · '+esc(d.games[i]),box(r.available,r.total),num(r.near),runValue(r.median),runValue(r.p95),num(r.both),...[4,5,6].map(j=>runValue(r.medians[j]))
   ]))+
   note('위치 차이가 적은 시각을 경기별로 점검했더니 '+box(shared,rows.length)+'경기에서 원래 시각이 가장 가까웠습니다. 앱과 비교할 때 좌표를 더 잘 맞는 시각으로 바꾸지 않았습니다.'),
  '수신 선수의 추적 위치와 같은 공급사의 사건표 위치를 105×68m 기준으로 맞췄습니다. 오른쪽 세 열은 앞뒤 0.5초의 11개 시차에서 모두 비교 가능한 위치 차이의 중앙값입니다.')+
  panel('각 경기에서 실제로 확인할 수 있었던 양',table('같은 경기별 기본 기록',['경기','달리던 대상','목록','1위','같은 패스','이동 확인','침투 · 동작 조건','표시 중 일치'],z.games.map((r,i)=>{
    const p=r.picks.find(x=>x.lead===0)
    return [esc(d.names[i])+' · '+esc(d.games[i]),num(p.n),num(p.available),num(p.first),box(r.link,r.denominator),
      num(r.measured),box(r.third.hit,r.third.ref),box(r.third.hit,r.third.pred)]
  })), runInputs[arm]+' 기준입니다. 후보는 패스 순간에 대조했고, 수신자의 이동은 성공 패스 양 끝이 맞아야 비교합니다.')
}

function bindOffball(params){
 const d=F.offball
 let view=runPick(runViews,params.get('view'),'choices')
 let arm=runPick(runInputs,params.get('input'),SK)
 let lead=runPick(runTime,params.get('lead'),'4')
 let type=runPick(runOptions,params.get('kind'),'run')
 function refresh(){
  const render={choices:runChoices,motion:runMotion,third:runThird,source:runOrigin}[view]
  $('#run-body').innerHTML=render(d,arm,lead,type)+
    details('판정 범위와 출처',`<p>${labelSource('https://github.com/SkillCorner/opendata/tree/4340d274572876239c154c90bc507a9b3250a656/data/matches','SkillCorner Open Data')}의 20경기를 여러 조건으로 반복해 읽었습니다. 좌표가 표시됐다는 뜻과 실제로 이 장면을 방송 영상에서 찾았다는 뜻을 구분해야 합니다.</p>
    <p>${labelSource('https://skillcorner.com/articles/game-intelligence-off-ball-run-types','움직임 유형')}은 공급사 사건표를 사용합니다. ${labelSource('https://www.fifatrainingcentre.com/en/game/game-analysis/in-possession/third-player-combinations.php','FIFA의 세 선수 연계 설명')}을 참고했습니다. 판단은 이 검증에서 정한 동작과 거리 조건에 한정합니다. 경기 단위 재표집 2,000회에서 중앙 95%를 표시하며 같은 팀이 여러 경기에서 반복됩니다.</p>`)
 }
 function show(which){
  view=which
  for(const e of $$('[data-run-view]'))e.setAttribute('aria-pressed',String(e.dataset.runView===view))
  $('#run-tools').innerHTML=select('run-input','입력 조건',Object.entries(runInputs),arm,true)+
   (view==='choices'?select('run-lead','목록을 읽는 시점',['8','4','0'].map(k=>[k,runTime[k]]),lead)+
    select('run-kind','수신 대상',Object.entries(runOptions),type,true):'')
  $('#run-input').onchange=e=>{arm=e.target.value;refresh()}
  if(view==='choices'){
   $('#run-lead').onchange=e=>{lead=e.target.value;refresh()}
   $('#run-kind').onchange=e=>{type=e.target.value;refresh()}
  }
  refresh()
 }
 for(const el of $$('[data-run-view]'))el.onclick=()=>show(el.dataset.runView)
 show(view)
}

