// Set plays. Counts, spatial correspondences and candidate display times have different denominators.
const pieceViews={places:'코너 첫 접촉',records:'킥 유형',match:'경기와 원문',wall:'수비벽 표시',duration:'경기 전체',league:'두 시계'}
const pieceYears={'2022':'2022 남자 월드컵','2023':'2023 여자 월드컵'}
const pieceCoordinates={end:'패스 끝점',next:'5초 안의 후속 동작'}
const pieceGroups={side:'왼쪽·오른쪽',team:'좌우와 첫 접촉 팀'}
const pieceControls={same:'같은 경기·같은 쪽',opposite:'좌우 반대로',later:'같은 팀의 다른 경기'}
const pieceModes={strict:'기본 0.85m',loose:'후보 1.8m',wide:'후보 3.5m'}
const pieceSim={...pieceModes,placed:'킥 위치 제공·공 고정'}
const pieceKinds={direct:'프리킥 슛',restart:'프리킥 패스',corner:'코너킥',open:'오픈 플레이 슛'}
const pieceLeague={direct:'프리킥 슛',restart:'프리킥 패스',shot:'단독 슛 항목',penalty:'페널티킥',corner:'코너킥',goal:'골킥',throw:'드로인'}
const pieceStatus={all:'전체',active:'경기 진행',inactive:'경기 중단'}
const pieceClocks={feed:'사건 기록 시각',calc:'별도 계산 시각',frame:'별도 계산 프레임'}
const pieceOffsets=[-2000,-1000,-500,0,500]
const pieceTimes=['2초 전','1초 전','0.5초 전','사건 시각','0.5초 후']
const pieceRanges=[1,2,5,10]
const pieceMethods={total:'모든 코너킥',left:'공격 팀 왼쪽',right:'공격 팀 오른쪽',
  flipped:'왼쪽과 오른쪽 대조',sideControl:'오른쪽과 왼쪽 대조',short:'짧게 · 15m 이내',ten:'짧게 · 10m 이내',
  twenty:'짧게 · 20m 이내',ground:'짧게 · 땅볼 패스 사용',area:'페널티 지역으로 직접',inswing:'골문 쪽으로 감기는 공',
  outswing:'바깥으로 감기는 공',contact:'첫 접촉 · 양 팀',own:'첫 접촉 · 공격 팀',other:'첫 접촉 · 수비 팀',
  complete:'공격 접촉과 패스 성공',incomplete:'수비 접촉과 패스 실패'}
const pieceWhy={taker:'키커 미확인',moving:'공 이동',players:'수비수 배치',range:'골문 거리',ball:'현재 공 누락',
                missing:'공 기록 부족',history:'과거 부족',window:'시각 미확인',yes:'새로 감지'}
const pieceSelect=(s,k,name,opts)=>select('piece-'+k,name,Object.entries(opts),s[k])
const pieceTools=inside=>'<div class="toolbar">'+inside+'</div>'
const pieceYear=s=>pieceSelect(s,'year','대회',pieceYears)
const pieceWhen=s=>`<div class="controls" aria-label="사건 전후 표시 시각">${pieceTimes.map((t,i)=>`<button data-p-time="${i}" aria-pressed="${s.tick===i}">${t}</button>`).join('')}</div>`
const pieceSec=t=>Number.isFinite(t)?fmt(t/10,1)+'초':'—'
const pieceTally=(a,b)=>box(a,b)+' · '+share(a,b)
function piecesPanel(){
  return `<div class="controls" aria-label="세트피스 검증">${Object.entries(pieceViews).map(([k,v])=>`<button data-pieces="${k}">${v}</button>`).join('')}</div>`+
    '<div class="stack" id="piece-body"></div>'+
    sourceFoot('FIFA Training Centre · StatsBomb Open Data · SambaGraph · DFL / IDSSE · 기존 월드컵 및 분데스리가 검사와 같은 경기')
}

function piecesPlaces(s,q){
  const conditions=q.spatial[s.pos][s.requirement],r=conditions.same
  const n=e=>e['hit'+s.range]
  const hit=n(r)
  const alternatives=Object.entries(conditions).map(([k,e])=>[pieceControls[k],...pieceRanges.map(d=>num(e['hit'+d])),
       k==='same'?'기준':[e.more,e.same,e.less].map(num).join(' · ')])
  return pieceTools(pieceYear(s)+pieceSelect(s,'pos','사건 기록의 위치',pieceCoordinates)+
        pieceSelect(s,'requirement','일치 조건',pieceGroups)+pieceSelect(s,'range','최대 거리',Object.fromEntries(pieceRanges.map(x=>[x,x+'m']))))+
    cards(stat('첫 접촉 표기',box(r.target,r.total),'FIFA 코너킥 중 · 좌표 확인 '+num(r.located)+'개'),
      stat('위치 비교 가능',box(r.supplied,r.available),'StatsBomb 코너킥 중'),
      stat(s.range+'m 안의 가능한 짝',num(hit),share(hit,r.target)+' · 첫 접촉 전체 중'),
      stat('다른 경기와 비교',num(n(conditions.later)),share(n(conditions.later),r.target)+' · 같은 공격 팀','warn'))+
    panel('위치가 가까운 코너킥을 한 번씩만 연결하면',
       bars(Object.entries(conditions).map(([k,e])=>[pieceControls[k],ratio(n(e),e.target),box(n(e),e.target),k==='same'?'':'warm']))+
       `<p>FIFA 코너킥 전체 기준은 ${pieceTally(hit,r.total)}, StatsBomb 전체 기준은 ${pieceTally(hit,r.available)}입니다. 공식 첫 접촉 중 선이 없는 ${num(q.first.unlined)}개와 시작점이 어긋난 ${num(q.first.origin)}개는 위치가 없으므로 연결하지 않았습니다.</p>`+
       note('첫 접촉 도식에는 시계가 없습니다. 같은 경기·공격 팀에서 가능한 짝을 가장 많이 찾았습니다. 한 지점에 공이 자주 오면 서로 다른 킥끼리 붙을 수 있습니다. 정확한 킥별 적중률을 뜻하지 않습니다.',true),
       pieceYears[s.year]+' · '+pieceCoordinates[s.pos]+' · '+pieceGroups[s.requirement])+
    panel('거리를 넓히고 다른 경기와도 맞춰 본 결과',
       table('좌우와 경기의 교차 검사',['조건','1m','2m','5m','10m','2m에서 기준이 많음 · 같음 · 적음'],alternatives)+
       `<p>각 거리에서 연결 수가 같으면 거리 합이 짧은 조합을 택했습니다. 2m 이내로 연결한 ${num(r.hits)}쌍의 평균 간격은 ${fmt(r.average,2)}m입니다. 마지막 열은 경기당 양 팀 합계로 64경기를 비교합니다.</p>`+
       details('첫 접촉 팀과 대조 조건',
         '<p>패스 끝점일 때는 성공 여부로 첫 접촉 팀을 대신합니다. 성공 여부가 불명확하면 팀 조건에서만 제외합니다. 후속 동작은 공 운반·슛·패스·걷어내기·공 회수 등으로 범위를 한정하고, 5초 안에 새 재개가 나오면 중지합니다.</p><p>좌우 반전은 한 자료의 킥 출발 쪽만 바꾼 조건입니다. 다른 경기 비교는 같은 팀의 다음 경기로 순환합니다. 지역 원점과 좌표 방향을 105×68m로 통일했습니다.</p>')+
       go('football?tab=pieces&view=match&year='+s.year,'경기별 원문과 연결 수'))
}

function piecesRecords(s,q){
  const t=q.counts[s.metric],o=q.other
  return pieceTools(pieceYear(s)+pieceSelect(s,'metric','비교 항목',pieceMethods))+
    cards(stat('FIFA 집계',num(t.first),pieceMethods[s.metric]),stat('사건 기록 집계',num(t.other),'차이 '+cupDelta(t.gap,0)),
       stat('같은 수를 기록한 팀',box(t.same,t.n),'팀별 경기 · 영 대 영 포함'),
       stat('한쪽이라도 기록이 있을 때',box(t.exactPositive,t.nonzero),'양쪽 모두 0이면 제외','warn'))+
    panel('같은 경기와 같은 팀으로 나눈 횟수',
       table('코너킥 표기 대조',['비교 대상','FIFA','사건 기록','일치','양쪽 0 제외','평균 절대 차이','기록 적음','기록 많음','최대 차이'],
         Object.entries(pieceMethods).map(([k,title])=>{
           const a=q.counts[k]
           return [k===s.metric?'<strong>'+title+'</strong>':title,num(a.first),num(a.other),box(a.same,a.n),
             box(a.exactPositive,a.nonzero),fmt(a.mae,2),num(a.low),num(a.high),num(a.worst)]
         }))+
       note('짧게 찬 킥의 거리 기준은 도착점까지의 직선거리입니다. 땅볼 비교도 따로 두었습니다. 수가 비슷해도 같은 킥이라는 보장은 없습니다. 휘는 방향을 분류하지 않은 킥도 있습니다.')+
       details('패스 끝점으로 분류할 때',
         `<p>사건 기록은 코너킥 패스 ${num(o.passCount)}회와 직접 슛 ${num(o.shot)}회입니다. 15m를 넘고 페널티 지역에 도착한 패스는 직접 투입으로 보았습니다. FIFA는 짧은 킥과 지역 밖을 구분해 발표했습니다. 경기장 선을 0.5m 이내로 넘은 시작점 ${num(o.originOutside)}개는 원래 값으로 보존했습니다.</p>`),
       '연장 포함 64경기 · 좌우는 공격 팀 기준 · 적음과 많음은 FIFA에 비해 사건 기록의 수가 다른 팀별 경기 수')+
    panel('코너킥 이후 같은 팀의 슛',
      `<p>10초 안에 다음 재개나 하프 종료가 오기 전 슛한 경우는 ${pieceTally(o.hit,o.total)}입니다. 직접 슛도 포함하며 중간에 소유가 바뀔 수 있습니다.</p>`+
      note('킥 한 번마다 이후의 슛 유무를 셌습니다. 슛 개수나 골 확률, 해당 킥으로 얻은 효과를 뜻하지 않습니다.',true)+
      go('football?tab=pieces&view=places&year='+s.year,'첫 접촉 위치 비교'))
}


function piecesMatch(s,q){
  const cup=F.cup[s.year].fixtures,a=q.exception
  const m=cup.find(e=>e.game===s.match)
  const choices=cup.map(x=>[x.game,cupTitle(x)])
  const pair=q.fixtures.filter(x=>x.game===s.match)
  const beyond=cup.find(e=>e.game===a.game)
  const row=x=>[esc(cupTeamName({listed:x.team})),labelSource(m.url+'#page='+x.number,num(x.number)+'쪽'),num(x.first.total),
    num(x.other.total),box(x.first.left,x.other.left),box(x.first.short,x.other.short),box(x.first.own,x.other.own),
    num(x.first.contact),num(x.test.end_side_same.hits),num(x.test.end_team_same.hits),num(x.other.hit)]
  const previous=pair.map(x=>[esc(cupTeamName({listed:x.team})),num(x.first.located),...['end','next'].flatMap(k=>[
     num(x.test[k+'_side_same'].hits),num(x.test[k+'_side_opposite'].hits),
     num(x.test[k+'_side_later'].hits)]),go('football?tab=pieces&view=match&year='+s.year+'&match='+x.nextGame,'경기 '+x.nextGame)])
  const sumAt=(section,k)=>num(pair.reduce((n,x)=>n+x[section][k],0))
  return pieceTools(pieceYear(s)+select('piece-match','경기',choices,s.match,true))+
    cards(stat('FIFA 코너킥',sumAt('first','total'),'양 팀 합계'),stat('StatsBomb 코너킥',sumAt('other','total'),'직접 슛 포함'),
      stat('공식 첫 접촉',sumAt('first','contact'),'좌표 확인 '+sumAt('first','located')+'개'),
      stat('2m 안의 가능한 짝',num(pair.reduce((v,e)=>v+e.test.end_side_same.hits,0)),'같은 쪽 · 패스 끝점'))+
    panel(esc(cupTitle(m)),
       table('팀별 공식 집계와 사건 기록',['팀','FIFA 원문','FIFA','사건','왼쪽','짧게','공격 접촉','공식 첫 접촉','2m 이내','팀까지','10초 내 슛'],pair.map(row))+
       table('같은 팀의 다른 경기 비교',['팀','좌표 있음','패스 끝','반대쪽','타 경기','다음 동작','반대쪽','타 경기','비교 경기'],previous)+
       note('한 경기에서의 후보 수입니다. 2m 안에서도 첫 접촉 팀을 구분하면 짝의 수가 줄 수 있습니다. 도식에서 원래 킥 순서는 복원하지 않았습니다.')+
       go('football?tab=cup&view=sheets&year='+s.year+'&match='+s.match,'같은 경기의 득점과 명단'),
       '두 수가 함께 있는 칸은 FIFA / 사건 기록입니다. 짧게는 패스 끝점 15m 이내, 공격 접촉은 5초 이내 후속 동작을 사용했습니다.')+
    panel('이 대회에서 총수가 달랐던 한 팀',
       `<p>${esc(cupTitle(beyond))} · FIFA ${a.first}회, StatsBomb ${a.other}회, ${labelSource(a.link,a.name)} ${a.count}회입니다. ${esc(a.text)}</p>`+
       (a.game!==s.match?go('football?tab=pieces&view=match&year='+s.year+'&match='+a.game,'이 경기 열기'):cupLink(m))+
       note('집계 기준, 킥을 얻은 시각과 실제로 찬 시각 등의 차이일 수 있습니다. 세 번째 출처의 수가 같아도 원인을 확정할 수 없습니다.',true))
}

function piecesWall(s,q,d){
  const at=(k,m,i)=>d.windows.find(z=>z.kind===k&&z.mode===m&&z.offset===pieceOffsets[i])
  const r=at(s.kind,s.method,s.tick)
  const side=Object.entries(pieceSim).map(([k,v])=>{
    const z=at(s.kind,k,s.tick)
    return [v,num(z.yes),num(z.inherited),pieceTally(z.shown,z.n),num(z.gain),num(z.loss),box(z.displayGames,z.games)]
  })
  const times=Object.entries(pieceKinds).map(([k,v])=>[v,num(at(k,s.method,0).n),...pieceTimes.map((_,i)=>num(at(k,s.method,i).shown))])
  const controls=Object.entries(pieceKinds).map(([k,v])=>{
    const z=at(k,s.method,s.tick)
    return [v,...['views','shot'].flatMap(m=>['Many','Few','Unknown'].map(l=>box(z[m+l+'Shown'],z[m+l])))]
  })
  const flags=Object.entries(pieceWhy).map(([k,title])=>[title,num(r[k]),share(r[k],r.n)])
  return pieceTools(pieceSelect(s,'kind','월드컵 장면',pieceKinds)+pieceSelect(s,'method','키커 후보',pieceSim))+pieceWhen(s)+
    cards(stat('표시 횟수',box(r.shown,r.n),pieceKinds[s.kind]+' · '+pieceTimes[s.tick]),
      stat('그 순간 감지',num(r.yes),'새 신호 또는 즉시 재확인'),
      stat('직전 표시 유지',num(r.inherited),r.inherited?'평균 '+fmt(r.lag/r.inherited/1000,2)+'초 전 감지':'남은 표시 없음'),
      stat('수비수 3명 이상인 곳',box(r.viewsManyShown,r.viewsMany),'360 골문 통로에서 표시한 횟수','warn'))+
    (s.method==='placed'?note('실제 사건 위치를 미리 제공해 공을 고정했습니다. 지나간 장면을 설명하기 위한 조건입니다. 실제 좌표로 감지한 수와 구분하세요.',true):'')+
    panel('직접 감지와 이전 시각에 감지한 표시',
       bars(Object.entries(pieceSim).map(([k,title])=>{
         const t=at(s.kind,k,s.tick)
         return [title,ratio(t.shown,t.n),box(t.shown,t.n),k===s.method?'':'warm']
       }))+
       table('월드컵 수비벽 후보',['입력','즉시','유지','표시','기본 대비 추가','사라짐','표시 경기'],side)+
       `<p>기본 반경과 후보 반경은 공에서 키커를 고르는 거리입니다. 다른 선수와의 거리 차이가 0.25m 이상이어야 합니다. 수비벽의 너비 조건은 유지했습니다. 선택 조건의 평균 인원은 ${r.shown?fmt(r.members/r.shown,1)+'명':'계산할 표시 없음'}입니다.</p>`,
       '2022 남자 월드컵 전후반 · SambaGraph 가공 좌표 · 신호를 최대 1.15초 유지')+
    panel('사건을 중심으로 앞뒤에서 몇 번 보였나',
       table('시각별 표시 횟수',['사건','장면',...pieceTimes],times)+
       note('각 열은 같은 장면에 대한 별도의 시점입니다. 인접 열의 수를 더하지 않습니다. 직접 프리킥 슛도 수비벽이 없을 수 있습니다. 일반 슛에서도 비슷한 수비 대형이 나옵니다.',true)+
       go('football?tab=pieces&view=duration&mode='+(s.method==='placed'?'wide':s.method),'독일 7경기 전체 시간 비교'),pieceSim[s.method])+
    panel('독립된 사건 위치 기록과 함께 보면',
       table('수비수 수에 따른 표시',['사건','360 ≥3','360 <3','360 미상','슛 기록 ≥3','슛 기록 <3','슛 기록 미상'],controls)+
       details('선택 장면에서 즉시 감지를 가른 첫 조건',
         table('즉시 표시 근거',['첫 조건','횟수','비율'],flags)+
         '<p>직전 신호가 남아 있는 동안 공이 움직이면 즉시 감지에서는 공 이동으로 기록합니다. 수비수 배치는 나머지 검사를 통과했지만 인원이나 정렬이 부족한 경우입니다.</p>')+
       note('표시 / 해당 조건의 장면 수입니다. 사건 기록에서 가까운 골문까지 6~13m 지점의 좌우 4m에 잡힌 수비수만 세고 골키퍼는 제외했습니다. 실제 수비벽 여부를 주석으로 확인한 자료는 없습니다.'),
       '실제 사건 시점의 360 스냅숏과 슛 기록에 딸린 별도 위치 표기를 사용했습니다. 두 기록의 출처는 모두 StatsBomb입니다.')
}


function piecesDuration(s,q,d){
  const z=d.checks,find=(k,t)=>d.spans.find(x=>x.mode===k&&x.status===t)
  const r=find(s.mode,s.status),full=find(s.mode,'all')
  const bands=Object.entries(pieceModes).map(([k,v])=>{
    const a=find(k,s.status)
    return [v,pieceSec(a.fresh),pieceSec(a.shown-a.fresh),pieceSec(a.shown),pieceSec(a.near),pieceSec(a.within),pieceSec(a.shifted)]
  })
  const times=Object.entries(pieceStatus).map(([k,v])=>{
    const t=find(s.mode,k)
    return [v,pieceSec(t.ticks),pieceSec(t.shown),share(t.shown,t.ticks,3),...['near','within','shifted'].map(key=>pieceTally(t[key],t[key+'N']))]
  })
  const games=[...d.games.filter(e=>e.mode===s.mode),{...full,game:'합계'}]
  const g=games.map(e=>[esc(e.game),num(e.stretches),num(e.seconds1),num(e.seconds5),pieceSec(e.longest),pieceSec(e.shown),pieceSec(e.near)])
  return pieceTools(pieceSelect(s,'mode','키커 후보',pieceModes)+pieceSelect(s,'status','경기 상태',pieceStatus))+
    cards(stat('표시 시간',pieceSec(r.shown),share(r.shown,r.ticks,3)+' · '+pieceStatus[s.status]+' 중'),
      stat('프리킥 전후 2초',pieceSec(r.near),share(r.near,r.shown)+' · 표시 시간 중'),
      stat('프리킥 전후 5초',pieceSec(r.within),share(r.within,r.shown)+' · 표시 시간 중'),
      stat('15초 앞당긴 기준',pieceSec(r.shifted),'옮긴 시각 전후 2초','warn'))+
    panel('수비벽 표시가 프리킥 시각에 얼마나 집중됐나',
      table('독일 리그 표시 시간',['키커 후보','즉시','유지','표시 합계','±2초','±5초','15초 전 ±2초'],bands)+
      table('경기 상태별 시점',['상태','전체','표시','표시 비율','±2초 구간','±5초 구간','15초 전 ±2초'],times)+
      note('프리킥을 준비하는 동안 공이 멈추고 수비벽이 서기도 합니다. 표시가 킥과 멀리 떨어졌다는 이유만으로 오경보라고 보기는 어렵습니다.',true)+
      `<p>두 번째 표는 해당 구간의 표시 시점 / 전체 시점입니다. 매초 10번 관측하고 구간이 겹치면 한 번만 세었습니다. 중단과 진행은 신호를 낸 뒤 기록으로 나눴습니다. 경기 상태 미상은 ${num(find(s.mode,'unknown').ticks)}시점입니다.</p>`,
      '독일 리그 7경기 · 첫 표는 '+pieceStatus[s.status]+' 시간 · 두 번째 표는 '+pieceModes[s.mode])+
    panel('하프 단위로 끊어 센 연속 표시',
      table('경기별 표시 구간',['공개 경기 ID','구간 수','1초 이상','5초 이상','최장','표시 합계','프리킥 ±2초'],g)+
      `<p>원래 25Hz 좌표 ${num(z.observations)}시점에서 과거 관측만 골라 10Hz로 처리했습니다. 전체 ${num(z.ticks)}시점 중 키커 후보 대조 ${num(z.ownership)}회, 분할 처리 전후의 신호 대조 ${num(z.boundary)}회를 통과했습니다.</p>`+
      go('football?tab=pieces&view=league&mode='+s.mode,'시계가 달라지면'),
      '전후반 전체 · '+pieceModes[s.mode]+' · 연속 표시가 중단과 진행의 경계를 넘을 수 있습니다. 합계의 최장은 모든 경기 중 가장 긴 구간입니다.')
}

function piecesClock(s,q,d){
  const z=d.checks
  const x=d.league.filter(e=>e.mode===s.mode)
  const read=(c,k,i)=>x.find(v=>v.kind===k&&v.clock===c&&v.offset===pieceOffsets[i])
  const a=read('feed','direct',s.tick),b=read('calc','direct',s.tick),m=read('feed','shot',s.tick),u=read('calc','shot',s.tick)
  const all=Object.entries(pieceClocks).flatMap(([k,name])=>Object.entries(pieceLeague).flatMap(([kind,title])=>{
     const r=read(k,kind,s.tick)
     return !r?[]:[[name,title,num(r.n),num(r.fresh),num(r.shown-r.fresh),box(r.shown,r.available),num(r.n-r.available)]]
  }))
  const timeline=Object.entries(pieceModes).flatMap(([mode,label])=>Object.keys(pieceClocks).map(k=>[
    label,pieceClocks[k],...pieceOffsets.map(off=>num(d.league.find(e=>e.kind==='direct'&&e.mode===mode&&e.offset===off&&e.clock===k).shown))]))
  return pieceTools(pieceSelect(s,'mode','키커 후보',pieceModes))+pieceWhen(s)+
    cards(stat('프리킥 슛 · 사건 시각',box(a.shown,a.n),pieceTimes[s.tick]),
      stat('프리킥 슛 · 계산 시각',box(b.shown,b.n),'같은 프리킥 슛'),
      stat('단독 슛 · 사건 시각',box(m.shown,m.n),'프리킥·페널티킥 제외'),
      stat('단독 슛 · 계산 시각',box(u.shown,u.n),'별도 시각이 있는 경우만','warn'))+
    panel('시간 기준별 수비벽 표시',
      table('사건 시점의 표시',['시계','사건','전체','즉시','유지','표시 / 관측','시각 없음'],all)+
      note('독일 리그 7경기의 직접 프리킥 슛은 4회입니다. 2022 월드컵과 다른 경기이며, 같은 표시를 시간 기준별로 되짚었습니다. 표의 세 시계를 더하지 마세요.',true),
      pieceModes[s.mode]+' · '+pieceTimes[s.tick]+' · 사건 기록의 '+num(z.events)+'건을 출발점으로 삼았습니다.')+
    panel('프리킥 슛 4회에서 시계와 반경을 모두 바꾸면',
      table('직접 프리킥 시각과 키커 반경',['키커 후보','시계',...pieceTimes],timeline)+
      `<p>슛 ${num(z.both)}건에서 별도 계산 시각과 사건 기록 시각의 차이는 평균 ${fmt(z.difference/z.both/1000,2)}초, 최대 ${fmt(z.peak/1000,3)}초였습니다. 별도 계산 프레임과 계산 시각은 ${num(z.changed)}건에서 한 프레임 어긋났습니다. 여기서 10Hz로 고른 시각은 ${num(z.grid)}건, 수비벽 판정은 ${num(z.alternate)}건 달라졌습니다.</p>`+
      go('football?tab=pieces&view=wall&method='+s.mode,'월드컵 같은 반경 열기'),
      '전후반을 나누고 시계가 표시한 시각까지 들어온 위치만 확인했습니다. 기준을 바꿀 때 더 유리한 결과로 대체하지 않았습니다.')
}

function bindPieces(params){
  const option=(k,o,fallback)=>Object.hasOwn(o,params.get(k))?params.get(k):fallback
  const d=F.pieces
  const s={view:option('view',pieceViews,'places'),year:option('year',pieceYears,'2023'),
      metric:option('metric',pieceMethods,'total'),pos:option('pos',pieceCoordinates,'end'),
      requirement:option('requirement',pieceGroups,'side'),range:['1','2','5','10'].includes(params.get('range'))?params.get('range'):'2',
      mode:option('mode',pieceModes,'wide'),method:option('method',pieceSim,'wide'),kind:option('kind',pieceKinds,'direct'),
      tick:/^[0-4]$/.test(params.get('tick'))?Number(params.get('tick')):3,
      status:option('status',pieceStatus,'all')}
  s.match=/^(?:[1-9]|[1-5]\d|6[0-4])$/.test(params.get('match'))?Number(params.get('match')):d.corners[s.year].exception.game
  const pages={places:piecesPlaces,records:piecesRecords,match:piecesMatch,wall:piecesWall,duration:piecesDuration,league:piecesClock}
  const body=$('#piece-body')
  function render(){
    $$('[data-pieces]').forEach(b=>b.setAttribute('aria-pressed',String(s.view===b.dataset.pieces)))
    body.innerHTML=pages[s.view](s,d.corners[s.year],d.wall)
    body.querySelectorAll('select').forEach(el=>el.onchange=()=>{
      const k=el.id.slice(6)
      s[k]=k==='match'?Number(el.value):el.value
      if(k==='year')s.match=d.corners[s.year].exception.game
      render()
      $('#'+el.id).focus({preventScroll:true})
    })
    body.querySelectorAll('[data-p-time]').forEach(b=>b.onclick=()=>{
      s.tick=Number(b.dataset.pTime)
      render()
      $('[data-p-time="'+s.tick+'"]').focus({preventScroll:true})
    })
  }
  $$('[data-pieces]').forEach(b=>b.onclick=()=>{
    const view=b.dataset.pieces
    if(view==='wall'&&['duration','league'].includes(s.view))s.method=s.mode
    if(['duration','league'].includes(view)&&s.view==='wall'&&s.method!=='placed')s.mode=s.method
    s.view=view
    render()
  })
  render()
}

