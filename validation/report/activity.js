const changeStatus={regained:'회수',retained:'상대 유지',stopped:'경기 중단',short:'구간 종료',pending:'관측 중',held:'보류'}
const turnLabel={agree:'결과와 시각 일치',different:'결론 차이',lateOrEarly:'회수 시각 차이',
 censored:'결과 기준 없음',held:'판단 유보',missing:'기준만 있음',extra:'앱만 있음'}
const keeperLabel={normal:'역할 미지정',keeper:'첫 화면에서 골키퍼 지정'}
const dutchData=hz=>F.groningen.conditions[String(hz)]
const shirtSource=row=>endpointNames[row.side]+' · '+row.id+(row.id===95573||row.id===888778?' (GK 후보)':'')
const activityPeriod=i=>i===9?'전반 추가':i===19?'후반 추가':(i<10?'전반 ':'후반 ')+5*(i%10)+'–'+(5*(i%10)+5)+'분'

function groningenTurn(hz){
 const a=dutchData(hz).changes,r=a.scores.normal,g=a.scores.keeper,q=a.owners,t=a.truth
 const test=(d)=>[box(d.base.tp,d.base.ref),num(d.decided),num(d.known.n),box(d.right,d.known.n),share(d.right,d.truth),box(d.recovered,d.eligible)]
 return cards(stat('실경기 소유 변경',num(r.base.ref),'유럽 프로 리그 익명 1경기 · '+hz+'Hz'),
  stat('전환판 일치',pct(r.base.recall),box(r.base.tp,r.base.ref)+'건 · 같은 팀과 시각'),
  stat('미지정 · 결론 일치',share(r.right,r.truth),box(r.right,r.truth)+'건 · 결과 확인 가능','warn'),
  stat('GK 지정 · 결론 일치',share(g.right,g.truth),box(g.right,g.truth)+'건 · 역할 실험'))+
 panel('공을 잃고 5초 안에 되찾았는가',
   table('역할 지정에 따른 회수 확인',['선수 역할','전환 일치 / 기준','앱 결론','양쪽 결론','결론 일치 / 양쪽','일치 / 전체 유효','회수 시각 일치 / 전체 회수'],
     Object.entries(a.scores).map(([key,x])=>[keeperLabel[key],...test(x)]))+
   note(`기준에서 회수 ${num(t.regained)}건, 상대 유지 ${num(t.retained)}건이며 ${num(t.stopped)}건은 5초가 지나기 전에 중단됐습니다. 골키퍼를 지정하면 양쪽이 결론을 낸 ${num(g.known.n)}건 중 ${num(g.right)}건이 같습니다. 확인 가능한 전체 ${num(g.truth)}건과 비교해야 해석에 빠지는 장면이 보입니다.`)+
   `<p>연속한 두 장면에서 소유가 바뀌고 두 팀의 공수 전환 표기가 바뀌어야 기준에 넣었습니다. 연결은 같은 반·소유를 잃은 팀·시각 ±0.6초입니다. 회수 시각 일치는 이후 다시 얻는 시점까지 같은 범위여야 합니다. 선수별 터치 정보는 없었습니다.</p>`+
   performance('신호와 실제 전환판의 비교',[['소유 변화 신호 · ±0.6초',a.initial],['전환판 · ±0.2초',r.tight],['전환판 · ±0.6초',r.base],['전환판 · ±1초',r.loose]])+
   details('소유 판정과 보류 사유',`<p>플레이 중인 ${num(q.active)}개 표본에서 앱이 근접 선수로 팀을 제시한 횟수는 ${num(q.calls)}개입니다. 같은 팀은 ${num(q.right)}개로, 표시 중 ${share(q.right,q.calls)}, 전체 중 ${share(q.right,q.active)}입니다. 중단 중에도 ${num(q.stoppedCalls)}개가 잡혔습니다.</p>
    <p>첫 화면에서 자기 골라인에 가장 가까운 홈 888778번, 원정 95573번을 골키퍼로 가정했습니다. 앱이 수비를 관찰하려면 골키퍼를 뺀 선수가 5~10명이어야 합니다. 이 역할 외에는 같은 입력을 썼습니다. 실제 명단으로 확인한 역할은 아닙니다.</p>`+
     table('보류 설명',['앱의 마지막 보류 사유','미지정','GK 지정'],[...new Set([...Object.keys(r.reasons),...Object.keys(g.reasons)])].map(k=>[esc(k),num(r.reasons[k]||0),num(g.reasons[k]||0)]))+
     table('역할 지정 전후 결과',['미지정','GK 지정','같은 사건 수'],a.pairMoves.map(z=>[changeStatus[z.before],changeStatus[z.after],num(z.n)]))),
   'WCSF Groningen · 연구진의 파생 표시와 대조했습니다. 기존 28경기 패스 비교에 합산하지 않았습니다.')+
 panel('전환 시점 직접 확인',
   `<div class="toolbar">${select('recovery-role','선수 역할',Object.entries(keeperLabel),'normal')}
     ${select('recovery-team','공을 잃은 팀',[['all','양 팀'],['H','홈'],['A','원정']],'all')}
     ${select('recovery-filter','결과',[['all','전체'],...Object.entries(turnLabel)],'all')}
    </div><p id="recovery-total" aria-live="polite"></p>
    <div id="recoveries"></div>`+go('football?tab=activity','같은 경기의 선수별 이동거리'),
    '시각은 전반과 후반 각각의 시작부터 잰 시간입니다. 결과와 시각이 일치하려면 회수의 경우 그 순간도 맞아야 합니다.')
}

function bindTurn(hz){
 const a=dutchData(hz).changes
 const render=()=>{
   const role=$('#recovery-role').value,team=$('#recovery-team').value,test=$('#recovery-filter').value
   const label=q=>q[role+'Class']
   const stamp=x=>x==null?'—':clock(x,1)
   const rows=a.rows.filter(q=>(team==='all'||q.side===team)&&(test==='all'||label(q)===test))
   $('#recovery-total').textContent=num(rows.length)+'행 · 기준이 있는 전환 '+num(rows.filter(q=>q.source!=null).length)+'건 · 앱 전환 '+num(rows.filter(q=>q.app!=null).length)+'건'
   $('#recoveries').innerHTML=table('공수 전환과 회수 장면별 차이',['구간','팀','기준 상실','앱 상실','기준 결과','앱 결과','기준 회수','앱 회수','대조','보류 사유'],
     rows.map(q=>[q.half===1?'전반':'후반',endpointNames[q.side],stamp(q.source),stamp(q.app),changeStatus[q.reference]||'—',changeStatus[q[role]]||'—',
       stamp(q.regain),stamp(q[role+'At']),turnLabel[label(q)],esc(q[role+'Reason']||'—')]),'tall freeze')
 }
 for(const el of ['role','team','filter'])$('#recovery-'+el).onchange=render
 render()
}

function groningenDistance(hz){
 const q=F.groningen.quality,c=q.centroids
 return `<div class="panel"><div class="toolbar">${select('activity-scope','시간 범위',[['gross','중단 포함 · 기본'],['net','플레이 중 · 원자료 마스크 제공']],'gross')}
   ${select('activity-player','선수 ID',dutchData(hz).gross.players.map(r=>[r.id,shirtSource(r)]),22978,true)}</div>
   <p>WCSF Groningen · 익명 유럽 프로 리그 1경기, 10Hz로 평활화한 좌표를 ${num(hz)}Hz로 처리했습니다. 실명과 역할이 확인된 명단은 없습니다.</p></div>
   <div class="stack" id="activity-details"></div>
   ${panel('원자료 교차검사',
     `<p>전·후반 ${num(q.frames)}개 시점의 ${num(q.rows)}개 선수 좌표입니다. 교체 시점 ${num(q.changes)}개에는 두 선수가 겹쳐 23명이 있습니다. 선수 ID ${num(q.playerCount)}명 중 팀과 ID가 같은 ${num(q.eligible)}명을 연결했습니다. 원정 좌표의 ${esc(q.coordinatesOnly[0][0])}번과 지표 표의 ${esc(q.physicalOnly[0][0])}번은 합치지 않았습니다.</p>
      <p>원정 좌표를 180도 회전하면 같은 시각 양 팀의 공 좌표가 모두 일치합니다. 시점 안에서 플레이 여부가 다른 ${num(q.liveDisagree)}개, 소유 표시가 다른 ${num(q.possDisagree)}개는 팀 단계와 과반값이 일치하는지 확인했습니다. 5분 단위 합과 표의 총계 차이는 최대 ${fmt(q.maxSumError,2)}m입니다.</p>
      <p>연구진이 위치 순으로 1·4·3·3명씩 묶은 별도 중심표와 비교했습니다. 시각이 겹치고 팀당 11명이 있는 그룹 좌표 중 ${box(c.oneCm,c.comparable)}개가 1cm 이내입니다. 이 그룹 구분은 전술의 정답으로 쓰지 않았습니다.</p>`+go('football?tab=turn','같은 경기의 5초 회수 실험'))}`
}

function bindActivity(hz){
 const render=()=>{
   const scope=$('#activity-scope').value,x=dutchData(hz)[scope],a=x.overall
   const player=x.players.find(p=>p.id===Number($('#activity-player').value))
   const km=v=>fmt(v/1000,2)+'km'
   const mm=v=>fmt(v,1)
   const statRows=[['5Hz',dutchData(5)[scope]],['10Hz',dutchData(10)[scope]]]
   const levels=[['연구진 표 합계',a.ref],['인접 좌표 간 거리 단순 합',a.raw],['관측 간격과 경계 등 반영',a.longer],['0.65m 미만 제외 후 앱 표시',a.estimated]]
   const available=player.parts.filter(p=>p?.[2]===1)
   $('#activity-details').innerHTML=cards(
      stat('기준 이동거리',km(a.ref),num(a.n)+'명 합계'),stat('앱 추정 거리',km(a.estimated),pct(a.share)+' 반영','warn'),
      stat('선수별 평균 절대오차',km(a.errors.mae),'기준보다 짧은 선수 '+box(x.tooShort,a.n)+'명'),
      stat('이동거리 순위 상관',fmt(a.rank,3),'모든 구간의 '+num(x.allBins.n)+'명은 '+fmt(x.allBins.rank,3)))+
   panel('어디에서 이동거리가 줄었나',
    bars(levels.map(([k,n])=>[k,ratio(n,a.ref),km(n)]))+
    note(`앱은 연속 이동에서 0.45초 이상 지난 뒤 두 지점을 잇고, 0.65m 미만은 누적에서 뺍니다. 이 마지막 조건으로 제외된 거리는 ${km(a.suppressed)}입니다. 작은 흔들림과 느린 이동이 함께 빠질 수 있습니다. 단순 합 역시 좌표 잡음에 민감합니다.`,true)+
    table('같은 선수 활동량과 처리 속도의 차이',['입력','앱 합계','합계 비율','오차 10% 이내 선수','오차 10% 이내 구간','평균 구간 오차율','순위 상관'],
      statRows.map(([key,z])=>[key,km(z.overall.estimated),pct(z.overall.share),box(z.overall.within10,z.overall.n),box(z.windows.within10,z.windows.n),pct(z.windows.meanRate),fmt(z.overall.rank,3)]))+
    `<p>선수 순위는 스피어만 상관계수입니다. 출전시간 영향을 줄여 볼 수 있게 전·후반의 모든 구간에 거리가 기록된 선수끼리도 비교했습니다. 원정 첫 5분은 거리 열의 제목이 누락돼 양수인 ${num(x.omitted)}개 항목을 구간별 비교에서 제외했습니다. 경기 총계는 원본의 합계 열입니다.</p>`,
    scope==='net'?'중단을 이미 안다고 가정했습니다. 중단 전후를 이어 붙이지 않았습니다.':'중단 포함. 경기 총계는 전·후반을 각각 계산한 뒤 같은 선수만 더했습니다.')+
   panel(shirtSource(player)+' · 구간별 거리',
    `<div class="line"><span>기준 <strong>${mm(player.ref)}m</strong> · 앱 <strong>${mm(player.value)}m</strong></span>
    ${badge('연속 관측 '+fmt(player.tracked,1)+'초 · 비교 '+num(available.length)+'구간')}</div>`+
    table('선수별 활동량 시계열',['경기 구간','기준 m','앱 m','차이 m','반영률','비교'],player.parts.map((p,i)=>{
      if(!p)return [activityPeriod(i),'—','—','—','—','기준 거리 없음']
      return [activityPeriod(i),mm(p[0]),mm(p[1]),p[1]==null?'—':mm(p[1]-p[0]),share(p[1],p[0]),p[2]?'포함':'열 제목 확인 필요']
    }),'tall freeze'),
    '5분마다 새 관측으로 시작하며 추가시간을 분리합니다. 구간 경계에 걸친 이동 탓에 총계와 차이가 있을 수 있습니다.')+
   panel('26명 전체 이동거리',
    table('전체 선수별 활동과 이동거리',['선택할 선수','기준 m','앱 m','차이 m','반영률','작은 변위 제외 m','관측 시간 초'],
      [...x.players].sort((a,b)=>b.ref-a.ref).map(p=>[
       `<button data-person-m="${p.id}" aria-pressed="${player.id===p.id}">${shirtSource(p)}</button>`,
       mm(p.ref),mm(p.value),mm(p.value-p.ref),share(p.value,p.ref),mm(p.suppressed),mm(p.tracked)]),'tall freeze'),
    '선수 ID를 선택하면 위 구간별 거리가 바뀝니다. GK 후보는 각 반 첫 화면에서 자기 골라인에 가장 가까웠던 선수입니다.')
   for(const btn of $$('[data-person-m]'))btn.onclick=()=>{
      $('#activity-player').value=btn.dataset.personM
      render()
      $$('#activity-details section')[1].scrollIntoView?.({block:'start'})
   }
 }
 $('#activity-scope').onchange=$('#activity-player').onchange=render
 render()
}
