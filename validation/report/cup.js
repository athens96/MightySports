
// FIFA supplied a reference for two tournaments already covered by the StatsBomb tests.
const cupYears={'2023':'2023 여자 · 평가','2022':'2022 남자 · 보정'}
const cupPages={positions:'팀 간격',people:'선수별 기여',press:'압박과 블록',sheets:'경기별 원문'}
const cupSides={defence:'수비 시',attack:'공격 시'}
const cupAxes={length:'앞뒤 길이',width:'좌우 폭',height:'최후방 높이'}
const cupZones={attack:['후방 전개','중앙 전개','마지막 전개'],defence:['높은 압박·블록','중간 블록','낮은 블록']}
const cupArm={main:'8~10명',bias:'평균 편향 보정',adjusted:'회귀 보정',median:'2022 구역 중앙값',
  thin:'5~7명',eight:'8명',nine:'9명',full:'10명'}
const cupPerson={line:'라인 돌파 시도 · 패스와 크로스',switch:'측면 전환',pressures:'전체 압박',direct:'직접 압박',
  offers:'공을 받으려는 움직임',served:'패스가 연결된 움직임'}
const cupPlayerMethod={frequency:'전체 패스량',forward:'10m 이상 전진',events:'사건 회귀',picture:'사건 + 수비 위치 회귀',
  group:'한 줄에서 2명 넘김',beyond:'한 줄 전체 넘김',switch:'전환 표기',across:'32m 양 측면',groundSwitch:'32m 양 측면 · 성공',
  pressure:'압박 행동 표기',target:'패스 대상 지정',receive:'성공한 패스 수신'}
const cupPhaseTargets={low:'낮은 블록 비율',mid:'중간 블록 비율',high:'높은 블록 비율',highPress:'높은 압박 비율',
   directRate:'상대 패스 100회당 직접 압박',applied:'상대 패스 100회당 전체 압박',direct:'직접 압박 횟수',pressures:'전체 압박 횟수'}
const cupPick=(dict,k,other)=>Object.hasOwn(dict,k)?k:other
const cupCI=(v,d=2)=>v?v.map(n=>fmt(n,d)).join(' ~ '):'—'
const cupDelta=(v,d=2)=>Number.isFinite(v)?(v>0?'+':'')+fmt(v,d):'—'
const cupTeamName=t=>t.listed.replace(/ Women's$/,'')
const cupTitle=m=>'#'+m.game+' · '+m.teams.map(cupTeamName).join(' – ')
const cupLink=m=>labelSource(m.url,'FIFA 원문 PDF')
const cupCut=side=>Object.fromEntries([['all','전체 구역'],...cupZones[side].map((name,i)=>[String(i),name]),['same','양 대회 참가국'],['new','이번 대회만 참가한 국가']])
const cupFile=(key,title)=>`<a class="action" href="#football?tab=cup&amp;${key}">${esc(title)} ↗</a>`

function cupPanel(){
  return `<div class="line"><div class="controls" aria-label="월드컵 검증 항목">${Object.entries(cupPages).map(([k,name])=>`<button data-cup="${k}">${name}</button>`).join('')}</div>
     <div class="toolbar">${select('cup-year','대회와 검사 용도',[['2023',cupYears['2023']],['2022',cupYears['2022']]],'2023')}</div></div>
     <div id="cup-notice"></div><div id="cup-body" class="stack"></div>`+
     details('검증 범위와 판독 방법',
       `<p>남자 대회 64경기에서만 통계를 맞추고 여자 대회 64경기에서 확인했습니다. 명단에 겹치는 선수 ID가 없고 국가명은 17개가 겹칩니다. 경기와 대회 환경도 바뀌어 특정 성별의 영향으로 해석할 수 없습니다. 이 경기들은 앞의 StatsBomb 검증에도 포함됩니다.</p>
       <p>StatsBomb의 사건 자료와 일부 시각의 360 좌표를 사용했습니다. 팀과 공 소유자, 공격 방향은 알고 있습니다. 일반 패스 순간만 전술판에 넣었습니다. 선수 추적과 실시간 전술 판독은 따로 검증해야 합니다. 회귀 보정은 이 보고서에서 실험한 방식입니다.</p>
       <p>구간은 경기 단위 복원 추출 2,000회에서 구한 중앙 95% 범위입니다. 같은 팀의 반복 출전을 포함하며 다른 대회에서의 성능을 보증하지 않습니다. 순위 상관은 스피어만 계수로 계산했고 수치가 모두 같으면 생략했습니다.</p>`+sbCredit())
}

function cupGapView(d,state){
  const {side,axis,scope}=state
  const x=d.geometry[side][axis][scope]
  const main=x.values.main,adj=x.values.adjusted,p=x.pairs['adjusted-median']
  const gate=axis==='width'?'폭 36m 이상':axis==='length'?'길이 30m 이하':null
  const rows=Object.keys(cupArm).map(key=>{
    const r=x.values[key]
    return [key==='adjusted'?badge(cupArm[key]):cupArm[key],box(r.n,r.ref),fmt(r.mae,2),fmt(r.bias,2),fmt(r.p90,2),
       countpct(r.hit,r.n),fmt(r.corr,2),...(gate?[box(r.same,r.n),box(r.predicted,r.yes)]:[]),
       ...(r.order?[box(r.order.same,r.order.n),num(r.order.tie)]:[])]
  })
  const diffRows=Object.values(x.pairs).map(q=>[cupArm[q.base]+' → '+cupArm[q.method],num(q.n),fmt(q.oldMAE,2),
      fmt(q.newMAE,2),cupDelta(q.mean),...(scope==='all'?[cupCI(q.interval)]:[]),
      num(q.gain),num(q.loss),num(q.n-q.gain-q.loss)])
  return `<div class="toolbar">${select('cup-side','국면',Object.entries(cupSides),side)}${select('cup-axis','거리',Object.entries(cupAxes),axis)}
      ${select('cup-scope','공 위치 또는 국가',[['all','전체 구역'],...Object.entries(cupCut(side)).filter(([k])=>k!=='all')],scope)}</div>`+
     cards(stat('판정 가능',box(main.n,x.ref),'경기별 팀·구역 조합'),
       stat('그대로 잰 오차',fmt(main.mae,2)+'m','필드 선수 8~10명 · 평균절대오차','warn'),
       stat('보정 후 오차',fmt(adj.mae,2)+'m','3m 이내 '+box(adj.hit,adj.n)),
       stat('구역 중앙값 오차',fmt(p.oldMAE,2)+'m','보정과 비교 가능한 '+num(p.n)+'개 한정'))+
     note('패스가 나온 순간을 평균했습니다. FIFA는 국면별로 기록합니다. 가려진 선수와 집계 시점의 차이가 모두 남습니다. 같은 팀·경기·구역에 조건을 만족한 패스가 5회 미만이면 보류합니다.')+
     panel(cupSides[side]+' '+cupAxes[axis]+' · 미터',
       table('조건별 거리 오차',['입력','판정 / 기준','평균 절대','평균 차이','절대 90%점','3m 이내','순위 상관',
         ...(gate?['경계 일치','조건 충족 수 · 추정 / 기준']:[]),...(main.order?['양 팀 순서 일치','추정 동률']:[])],rows)+
       `<p class="small">차이는 추정값에서 FIFA 수치를 뺀 값입니다. ${gate?gate+'를 경계로 비교했습니다. ':''}
         ${main.order?'양 팀 순서 비교에서 FIFA 동률 '+num(main.order.officialTie)+'경기와 한쪽 값이 없는 경기를 뺐습니다.':'구역을 고르면 같은 경기의 두 팀 중 어느 쪽이 더 큰지 비교합니다.'}
         중앙값은 관측이 부족한 조합에도 적용해 비교할 수 있는 표본이 더 많습니다.</p>`,
        '보정은 8~10명이 잡힌 순간만 사용합니다. 높이는 자기 골라인에서 가장 가까운 필드 선수까지의 거리입니다.')+
     panel('같은 경기·팀·구역끼리 비교',
       table('공통 표본 오차 차이',['기준 → 비교','공통','이전 오차','이후 오차','오차 변화',...(scope==='all'?['95% 구간']:[]),'개선','악화','동일'],diffRows)+
        `<p class="small">음수면 평균절대오차가 줄었습니다. 인원 조건에 따라 같은 구역 안에서도 표본 시각이 달라집니다.</p>`)+
     cupExceptions(d,state)
}

function cupExceptions(d,state){
  const {year,side,axis,scope}=state,rows=[]
  for(const m of d.fixtures)for(const t of m.teams){
    const common=d.audit.countries.includes(t.team)
    if((scope==='same'&&!common)||(scope==='new'&&common))continue
    t.zones[side].forEach((g,i)=>{
      if(/^\d$/.test(scope)&&Number(scope)!==i)return
      const r=g.gaps?.[axis]
      if(!r||r.adjusted==null)return
      rows.push({m,t,i,n:g.n.main,r,diff:Math.abs(r.adjusted-r.reference)-Math.abs(r.median-r.reference)})
    })
  }
  const worse=rows.filter(q=>q.diff>0).sort((a,b)=>b.diff-a.diff)
  const body=worse.slice(0,12).map(q=>[
    cupFile('view=sheets&amp;year='+year+'&amp;side='+side+'&amp;axis='+axis+'&amp;match='+q.m.game,'#'+q.m.game+' '+cupTeamName(q.t)),
    cupZones[side][q.i],num(q.n),fmt(q.r.reference),fmt(q.r.main,1),fmt(q.r.adjusted,1),fmt(q.r.median,1),cupDelta(q.diff)])
  return panel('중앙값보다 더 멀어진 구역 · '+box(worse.length,rows.length),
      table('중앙값 대조에서 오차가 커진 사례',['경기·팀','구역','패스','FIFA','관측','보정','중앙값','오차 증가'],body),
      '오차 증가가 큰 순서로 최대 12개를 보입니다. 경기 이름을 누르면 해당 경기의 두 팀을 비교할 수 있습니다.')
}

function cupPeopleView(d,state){
  const kind=state.player,scope=d.players[kind],mark=scope.primary,methods=scope.methods,a=methods[mark]
  const isLine=kind==='line',legend={
    line:'패스하거나 크로스해 수비 라인을 넘기려 한 횟수입니다. 운반을 빼고 시도 한 번이 여러 줄을 넘겨도 한 번으로 셉니다. 도착 지점과 결과가 기록된 뒤에만 계산할 수 있습니다.',
    switch:'전환 표기와 두 측면의 바깥쪽 3분의 1을 가로질러 좌우로 32m 이상 옮긴 패스를 비교합니다. 성공한 패스만 센 조건을 분리했습니다.',
    pressures:'직접·간접 압박 합계와 StatsBomb의 선수별 압박 사건 수를 비교합니다. 두 출처의 압박 정의에 차이가 있습니다.',
    direct:'FIFA의 직접 압박과 StatsBomb의 전체 압박 표기를 비교합니다. 압박 주체는 사건 기록에서 가져왔습니다.',
    offers:'패스 받을 의사를 보인 움직임에는 공이 오지 않은 경우도 있습니다. 패스의 대상으로 지정됐거나 공을 받은 횟수가 어느 정도 대리하는지 봅니다.',
    served:'받으려 한 뒤 실제로 연결된 횟수를 비교합니다. StatsBomb의 모든 패스 수신이 먼저 움직인 경우에 해당하지는 않습니다.'
  }
  return `<div class="toolbar">${select('cup-player','FIFA 선수 지표',Object.entries(cupPerson),kind,true)}</div>`+
    cards(stat('선수별 경기 기록',num(a.people),'두 자료의 경기에 모두 참여한 선수'),
      stat('평균 오차',fmt(a.mae.mean,2)+'회',cupPlayerMethod[mark]),
      stat('팀 내 1위 일치',pct(a.one.mean),num(a.one.n)+'개 팀·경기 · 동률 가중'),
      stat('상위 3명 일치',pct(a.three.mean),num(a.three.n)+'개 팀·경기 · 동률 가중'))+
    note(legend[kind])+
    panel(cupPerson[kind]+' · 팀 내 순위',
      table('선수와 기록의 관계',['입력','평균절대오차','95% 구간','순위 상관','상관 표본','1위 일치','상위 3명','추정 합계','공식 합계'],
        Object.entries(methods).map(([key,v])=>[key===mark?badge(cupPlayerMethod[key]):cupPlayerMethod[key],
           fmt(v.mae.mean,2),cupCI(v.mae.interval),fmt(v.rho.mean,3),num(v.rho.n),pct(v.one.mean),pct(v.three.mean),fmt(v.value),num(v.ref)]))+
      `<p class="small">3위 경계가 동률이면 남은 자리만큼 나눠 계산했습니다. 공식 지표가 모두 0인 팀은 1위·상위 3명에서 제외합니다. 순위 상관은 각 팀 경기에서 계산한 뒤 평균합니다.</p>`,
      isLine?'처음 네 방법은 남자 월드컵에서 계수를 맞춘 값입니다. 마지막 두 방법은 패스 순간 보이는 수비수 위치에 따른 단순 횟수입니다.':'기준과 근사치가 가리키는 행동이 다릅니다. 순위 일치와 횟수의 차이를 함께 보세요.')+
    (isLine?panel('수비 위치를 더했을 때의 변화',
        table('수비 위치 입력 효과',['비교 기준','절대오차 변화','95% 구간','1위 변화','상위 3명 변화','상위 3명 변화 95% 구간'],
          Object.entries(methods).filter(([k])=>k!==mark).map(([k,v])=>[cupPlayerMethod[k],cupDelta(v.meanDelta.mean,3),
              cupCI(v.meanDelta.interval,3),cupDelta(100*v.firstDelta.mean,2)+'%p',cupDelta(100*v.threeDelta.mean,2)+'%p',
              cupCI(v.threeDelta.interval?.map(n=>100*n))+'%p']))+
       `<p>${cupFile('view=sheets&amp;year='+state.year+'&amp;match='+state.match,'경기별 상위 등번호 확인')}</p>`,
       '사건과 수비 위치를 쓴 회귀 결과에서 각 방법의 결과를 뺐습니다. 횟수 오차는 음수, 일치는 양수일 때 개선입니다.')+
       details('장면에서 수비 라인을 센 조건',`<p>일반 패스에서 보이는 상대 필드 선수가 6~10명일 때 깊이 6m 이내로 묶고 5m 이상 전진하는 패스를 살폈습니다. 패스 양 끝에서 1.5m씩 여유를 두고 같은 줄에서 2명 이상 넘었는지, 그 줄 전체를 넘었는지 셉니다. 실제 수신 시점의 연속 추적은 포함하지 않습니다.</p>`):'')
}

function cupPressView(d,state){
  const chosen=state.phase,z=d.phases,views=z.views
  const names={number:'압박 사건 수',activity:'상대 패스 수',rate:'상대 패스 100회당 압박 사건',
      pressed:'압박하 패스 비율',one:'3m 안 1명 이상',two:'3m 근접 + 6m 안 2명'}
  for(const [k,tag] of [['low','낮은'],['mid','중간'],['high','높은']]){
     names[k+'Shape']=tag+' 위치'
     names[k+'Joint']=tag+' 위치와 밀집'
     names[k+'Given']='밀집한 순간 중 '+tag+' 위치'
  }
  const low=views.low.lowJoint,mid=views.mid.midJoint,high=views.high.highJoint
  return `<div class="toolbar">${select('cup-phase','비교할 FIFA 수치',Object.entries(cupPhaseTargets),chosen,true)}</div>`+
    cards(...[low,mid,high].map((v,i)=>stat(['낮은','중간','높은'][i]+' 블록 · 우세 팀 일치',box(v.order.same,v.order.n),
      '위치와 밀집 · 추정 동률 '+num(v.order.tie)+'경기',i===1?'warn':'')),
      stat('블록 판정 가능',box(z.block,z.seen),'수비 필드 선수 8~10명인 패스'))+
    note('중간 블록은 위치와 밀집만으로 양 팀을 구분하기 어려웠습니다. 경기 중 얼마나 오래 유지했는지, 공을 빼앗긴 뒤 다시 자리를 잡았는지는 패스 순간만으로 알 수 없습니다.',true)+
    panel(cupPhaseTargets[chosen]+' · 같은 경기에서 어느 팀이 더 컸나',
       table('팀별 경향 비교',['관측한 값','순위 상관','팀 표본','양 팀 순서 일치','역전','추정 동률','공식 동률','누락','동률 절반 반영'],
        Object.entries(views[chosen]).map(([key,p])=>{
          const q=p.order
          return [names[key],fmt(p.rho,3),box(p.n,p.ref),box(q.same,q.n),num(q.lost),num(q.tie),num(q.officialTie),
             num(q.missing+q.unpaired),pct(q.score)]
        }))+
       `<p class="small">순위 상관은 팀·경기별 수치에 대한 관계입니다. 양 팀 대조는 한 경기 안의 두 팀만 비교하고 공식 동률과 누락을 뺍니다. 추정 동률은 일치에 포함하지 않고 맨 끝 열에만 절반 반영했습니다.</p>`,
       '수치의 정의가 다른 두 출처에서 같은 팀을 지목하는지를 봅니다. 한 장면에서 특정 행동을 맞힐 확률로 해석할 수 없습니다.')+
    panel('집계 기준',
      bars([['압박 판정 가능',ratio(z.usable,z.seen),box(z.usable,z.seen)+' · 보류 포함 전체 장면 대비'],
            ['블록 판정 가능',ratio(z.block,z.seen),box(z.block,z.seen)+' · 필드 선수 8~10명'],
            ['그중 밀집',ratio(z.tight,z.block),box(z.tight,z.block)+' · 공 뒤 6명 이상과 길이 32m 이내']])+
      `<p>블록은 자기 골라인에서 필드 선수까지 거리의 중앙값이 35m 미만, 35m 이상 70m 미만, 70m 이상일 때 각각 낮은·중간·높은 위치입니다. 위치와 밀집은 블록 판정 가능한 전체 순간을 분모로 씁니다.</p>
       <p>압박은 패스 순간에 가장 가까운 상대가 3m 이내인지, 6m 안에 2명 이상 함께 있는지를 구분합니다. 압박 사건과 상대 패스 수에는 별도 유형의 패스도 포함됩니다.</p>`)
}

function cupNumbers(groups){
  return groups.map(g=>g.map(v=>'#'+num(v)).join(' · ')).join(' → ')||'—'
}

function cupGauge(rows,axis){
   const limit=axis==='width'?68:105
   const left=131,width=372,at=v=>left+width*v/limit
   const y=i=>57+i*44
   const paths=rows.map(([team,area,n,r],i)=>{
     const h=y(i)
     const mark=r&&Number.isFinite(r.adjusted)&&Number.isFinite(r.main)
     const shown=mark?`<path d="M${at(r.main)} ${h-4} L${at(r.adjusted)} ${h+4}" stroke="#8d999e" stroke-width="1.8"/>
       <circle cx="${at(r.main)}" cy="${h-4}" r="4.5" fill="#fff" stroke="#a6441e" stroke-width="1.8"/>
       <circle cx="${at(r.adjusted)}" cy="${h+4}" r="4.5" fill="#036652"/>`:''
     return `<g><text x="2" y="${h-5}" font-size="12" font-weight="600">${esc(team)}</text>
       <text x="2" y="${h+11}" font-size="11" fill="#526a6e">${esc(area)} · ${n}회</text>
       <path d="M${left} ${h}h${width}" stroke="#dce5e3" stroke-width="2"/>
       ${r?`<path d="M${at(r.reference)} ${h-12}v24" stroke="#102b30" stroke-width="3"/>`:''}
       ${shown}<text text-anchor="end" x="582" y="${h+4}" font-size="13" fill="${mark?'#036652':'#9a421d'}">${mark?cupDelta(r.adjusted-r.reference,1)+'m':'보류'}</text></g>`
   })
   const labels=[0,.25,.5,.75,1].map(q=>`<text x="${at(q*limit)}" text-anchor="middle" y="19" font-size="12">${fmt(q*limit,q*limit%1?1:0)}m</text>`)
   return `<div class="cup-chart"><svg viewBox="0 0 586 306" role="img" aria-label="구역별 ${cupAxes[axis]} 관측과 보정, 오른쪽은 보정 후 차이. 수치 표가 이어집니다." fill="#14292d"><text x="2" y="19" font-size="12">팀과 구역</text>${labels.join('')}<text x="582" y="19" font-size="12" text-anchor="end">보정 차이</text>${paths.join('')}</svg></div>
    <p class="small">┃ FIFA 기록　<span class="cup-original">○ 관측</span>　<span class="cup-predicted">● 보정</span>　오른쪽 수치는 보정값에서 기록을 뺀 차이입니다.</p>`
}
function cupMatchView(d,state){
  const {match,year,axis,side}=state,m=d.fixtures[match-1],s=m.sample
  const [a,b]=m.teams
  const fixtureLink='https://github.com/hudl/open-data/blob/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb/data/events/'+m.id+'.json'
  const exceptions=[]
  for(const t of m.teams){
    const team=esc(cupTeamName(t))
    for(const r of t.roster){
      const detail=[r.start?'첫 위치 '+esc(r.start):'시작 위치 없음','사건 '+num(r.events)+'건',r.yellow?'경고':'',r.cameOn?'교체 투입':'',r.shootout?'승부차기':''].filter(Boolean)
      exceptions.push(team+' #'+num(r.shirt)+' · '+(r.side==='onlyOfficial'?'FIFA 표에만 있음':'StatsBomb 출전에만 있음')+' · '+detail.join(' · '))
    }
    if(t.offers.length)exceptions.push(team+' · 공 받기 움직임 표 누락 '+t.offers.map(k=>'#'+num(k)).join(' · '))
    for(const r of t.scoring)exceptions.push(team+' #'+num(r.shirt)+' · FIFA '+num(r.official)+'골, StatsBomb '+num(r.observed)+'골')
  }
  const rows=m.teams.flatMap(t=>t.zones[side].map((v,i)=>[cupTeamName(t),cupZones[side][i],v.n.main,v.gaps?.[axis]]))
  return `<div class="toolbar">
      ${select('cup-match','FIFA 경기 번호',d.fixtures.map(q=>[q.game,cupTitle(q)]),match,true)}
      <button id="cup-prev" ${match===1?'disabled':''}>이전 경기</button>
      <button id="cup-next" ${match===64?'disabled':''}>다음 경기</button></div>`+
    panel(esc(cupTeamName(a))+'　'+a.score+' – '+b.score+'　'+esc(cupTeamName(b)),
      `<div class="line">${cupLink(m)} ${labelSource(fixtureLink,'StatsBomb 사건 자료 '+m.id)}</div>`+
      (exceptions.length?note(exceptions.join('<br>'),true):'')+
      (year==='2022'&&match===44?`<p>70분 코스타리카 두 번째 골입니다. FIFA 수정본은 3번 바르가스 득점으로 적었고 사건 자료에는 자책골로 남았습니다. ${labelSource('https://www.repretel.com/noticia/fifa-rectifica-y-da-el-segundo-gol-vs-alemania-a-juan-pablo-vargas/','득점 정정 보도')}</p>`:'')+
      table('명단·압박·블록 표본',['팀','비교 선수 / FIFA 표','자책골 득점 · FIFA 잔여 / 사건','압박 판정 / 관측','밀집 / 블록 판정'],
          m.teams.map(t=>[esc(cupTeamName(t)),box(t.shared,t.entered),box(t.officialOwn,t.own),box(t.block.usable,t.block.seen),box(t.block.tight,t.block.block)]))+
      `<p class="small">일반 패스 ${num(s.plain)}회에서 장면 누락 ${num(s.missingFrame)}회, 주체가 여러 명인 ${num(s.multiple||0)}회를 제외해 ${num(s.assessed)}회 비교했습니다.</p>`,
      esc(m.date)+' · '+esc(m.stage)+' · 연장 포함, 승부차기 제외')+
    panel('팀별 구역 비교',
      `<div class="toolbar">${select('cup-side','국면',Object.entries(cupSides),side)}${select('cup-axis','거리',Object.entries(cupAxes),axis)}</div>`+
      cupGauge(rows,axis)+
      table('구역별 거리 비교',['팀','구역','패스','FIFA','관측','보정','중앙값','보정 후 차이'],
       rows.map(([team,area,n,q])=>[esc(team),area,num(n),num(q?.reference),fmt(q?.main,1),fmt(q?.adjusted,1),fmt(q?.median,1),
        Number.isFinite(q?.adjusted)?cupDelta(q.adjusted-q.reference,1):'—'])),
      '필드 선수 8~10명이 잡힌 패스가 5회 이상일 때만 관측과 보정을 표시합니다. 단위는 미터입니다.')+
    panel('라인 돌파 패스·크로스 시도 상위 등번호',
      table('팀별 등번호',['팀','근거','등번호 순서','1위 일치','상위 3명 일치','평균 오차'],
      m.teams.flatMap(t=>['ref','picture','events','frequency','forward','group','beyond'].map(key=>{
         const r=t.ranks[key]
         return [esc(cupTeamName(t)),key==='ref'?badge('FIFA'):cupPlayerMethod[key],
             cupNumbers(r.shirts),pct(r.best),pct(r.three),fmt(r.mae,2)]
      }))),
      '양쪽에 출전이 기록된 선수만 비교합니다. 같은 순위는 가운데점으로 묶고 3위 동률까지 양수인 등번호를 모두 표시합니다.')
}
function bindCup(params){
  const state={match:/^(?:[1-9]|[1-5]\d|6[0-4])$/.test(params.get('match'))?Number(params.get('match')):1}
  for(const [key,fields,base] of [['view',cupPages,'positions'],['year',cupYears,'2023'],['axis',cupAxes,'length'],
      ['side',cupSides,'defence'],['phase',cupPhaseTargets,'low'],['player',cupPerson,'line'],['scope',cupCut('defence'),'all']]){
    state[key]=cupPick(fields,params.get(key),base)
  }
  function refresh(){
    const d=F.cup[state.year],v=d.audit,p=v.samples,c=v.counts
    $('#cup-year').value=state.year
    $$('[data-cup]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.cup===state.view)))
    $('#cup-notice').innerHTML=note((state.year==='2022'?'계수를 맞추는 데 사용한 대회입니다. 새 경기 성능은 2023년에서 확인하세요. ':'2022년 남자 대회로 보정한 뒤 2023년 여자 대회에서 대조했습니다. ')+
       '64경기 · StatsBomb 패스 장면 '+box(p.assessed,p.plain)+'개 · 두 자료에 함께 나온 '+num(v.paired)+'명 · 선수별 경기 기록 '+num(c.assessed)+'건',state.year==='2022')
    $('#cup-body').innerHTML={positions:cupGapView,people:cupPeopleView,press:cupPressView,sheets:cupMatchView}[state.view](d,state)+
      details('대회 전체 명단과 득점 점검',
        `<p>등록 ${num(v.registered)}명입니다. FIFA 선수 표 ${num(c.entered)}행 중 ${num(c.onlyOfficial)}행은 사건 자료의 포지션 근거가 없었습니다. 반대로 교체 투입 뒤 공식 표에 없는 선수는 ${num(c.onlyStats)}명입니다. 공 받기 움직임이 누락된 ${num(c.absentOffer)}행은 해당 지표에서 뺐습니다.</p>
          <p>선수 합과 팀 합 ${num(v.totals)}개를 대조했습니다. 득점은 개인 합계에 포함되지 않은 ${num(c.officialOwn)}골과 사건 자료에서 자책골로 처리된 ${num(c.statsOwn)}골을 따로 확인했습니다. 팀 점수는 64경기 모두 맞고 선수별 득점은 ${num(c.scoring)}건 달랐습니다.</p>
          ${cupFile('view=sheets&amp;year=2022&amp;match=44','2022 득점 정정 사례')}`)
    for(const key of ['match','side','axis','scope','player','phase']){
      const el=$('#cup-'+key)
      if(el)el.onchange=()=>{state[key]=key==='match'?Number(el.value):el.value;refresh();$('#cup-'+key).focus({preventScroll:true})}
    }
    for(const [key,n]of [['prev',-1],['next',1]]){
      const el=$('#cup-'+key)
      if(el)el.onclick=()=>{
        state.match=Math.min(64,Math.max(1,state.match+n));refresh()
        $('#cup-'+key).focus({preventScroll:true})
      }
    }
  }
  $$('[data-cup]').forEach(btn=>btn.onclick=()=>{state.view=btn.dataset.cup;refresh()})
  $('#cup-year').onchange=e=>{state.year=e.target.value;refresh()}
  refresh()
}

