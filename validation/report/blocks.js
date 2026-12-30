// Separate the in-game display from backtests that know which side is defending.
const blockPages={live:'매초 표시',windows:'5분씩 리뷰',bias:'보이는 시각',limits:'가려진 선수',shape:'위치와 밀집',profiles:'경기별 비율',world:'월드컵 대조'}
const blockPhase={low:'낮은 블록',mid:'중간 블록',high:'높은 블록'}
const blockLevels={other:'기타 수비',...blockPhase}
const blockTypes={desk:'현재 전술판',path:'비교 · 공 이력',players:'비교 · 공과 선수 이력'}
const blockTiming={now:'현재 표시',hold:'두 번 연속',offset:'시각 60초 이동'}
const blockView={seen:'감지 위치',all:'공급사 추정 포함'}
const blockClock={time:'수비 시간 전체',pass:'상대 패스 순간'}
const blockChoice={source:'전체 기준',seenPlayers:'감지 8명 이상',seenReady:'감지 8명 이상과 공',
  allPlayers:'추정 포함 8명 이상',allReady:'추정 포함 8명 이상과 공'}
const blockModel={ballZone:'공의 구역',position:'수비 위치',tight:'위치와 밀집',ball:'학습 · 공',
  shape:'학습 · 공과 대형',ballShare:'공 모형 · 평균 득표',shapeShare:'대형 모형 · 평균 득표',
  tightCarrier:'위치와 밀집 · 패스 선수'}
const blockMask={every:'모든 조합',near:'공 가까운 순',far:'공에서 먼 순',low:'자기 골문 가까운 순',high:'자기 골문에서 먼 순'}
const blockArchives={'2023':'2023 여자 월드컵','2022':'2022 남자 월드컵'}
const blockNum=(row,phase)=>row[Object.keys(blockLevels).indexOf(phase)]
const blockAverage=(x,d=2)=>Number.isFinite(x)?fmt(x*100,d)+'%p':'—'
const blockDist=(a,b)=>Number.isFinite(a)&&b>0?fmt(a/b,2)+'m':'—'
const blockDuration=x=>Number.isFinite(x)?fmt(x,1)+'초':'—'
const blockInfo=`<p>홈과 원정을 따로 채점합니다. SkillCorner의 수비 국면표에 맞춰 상대의 후방 빌드업, 기회 창출, 마무리에 대응하는 높은·중간·낮은 블록을 구분했습니다. 전환과 세트피스처럼 다른 수비 국면은 별도 범주입니다. 감독의 지시나 팀의 의도는 자료에서 확인할 수 없습니다.</p>
   <p>수비 방향을 알고 있습니다. 경기장을 105×68m로 환산하고 필드 수비수 앞뒤 위치의 중앙값이 35m 미만이면 낮은 위치, 70m 미만이면 중간, 그 외는 높은 위치로 분류합니다. 밀집 조건은 앞뒤 길이 32m 이내이고 6명 이상이 공과 같거나 자기 골라인 쪽인 경우입니다.</p>
   <p>실험용 분류기는 시험 경기 양 팀이 출전한 경기를 학습에서 제외했습니다. 18개 대진 조합마다 나머지 10~17경기에서 1초 단위로 학습했습니다. 매초 표시 비교는 직전 최대 8초까지, 수비 팀을 아는 조건에서는 한 시각의 좌표만 씁니다. 공급사의 추정 위치가 실시간으로 제공되는지는 알 수 없습니다.</p>`
function blocksPanel(){
  return `<div class="controls" aria-label="수비 블록 검토 항목">${Object.entries(blockPages).map(([k,name])=>`<button data-blocks="${k}">${name}</button>`).join('')}</div>
    <div id="blocks-body" class="stack"></div>`+
    details('블록 높이와 판정 기준 · 학습에 쓰지 않은 경기',blockInfo)+
    sourceFoot('호주 A리그 20경기 · SkillCorner / 월드컵 128경기 · StatsBomb 360 · FIFA')
}
function blockFields(s,keys,games){
  const legend={
    level:['블록 높이',blockPhase],source:['좌표',blockView],clock:['대상 시각',blockClock],
    method:['표시 방식',Object.fromEntries(Object.entries(blockTypes).filter(([k])=>k!=='desk'||s.level!=='high'))],
    delay:['지속 조건',{now:blockTiming.now,hold:blockTiming.hold}],team:['대상 팀',endpointNames],
    ref:['비교 기준',{truth:'수비 시간 전체',sample:'선택된 시각만'}],
    profile:['팀 비교',Object.fromEntries(Object.entries(blockModel).filter(([k])=>k!=='tightCarrier'))],
    year:['대회',blockArchives],count:['관측 수비수',{8:'8명',9:'9명'}],
    study:['누락 조건',{league:'A리그 · 실제 감지',...blockArchives}]}
  return `<div class="toolbar">${keys.map(k=>k==='game'?
      select('blocks-game','경기',games.map(r=>[r.key,r.title]),s.game,true):
      select('blocks-'+k,legend[k][0],Object.entries(legend[k][1]),s[k])).join('')}</div>`
}
function blockLive(d,s){
  const b=d.live[s.source],z=b.kinds[s.level],methods=Object.entries(z.methods)
  const value=z.methods[s.method][s.delay]
  const score=methods.flatMap(([m,t])=>Object.entries(t).map(([name,r])=>[blockTypes[m],blockTiming[name],
    num(r.tp),num(r.pred),num(r.ref),pct(r.precision),pct(r.recall),pct(r.f1),num(r.both),num(r.wrong),share(r.retained,r.pred)]))
  const delays=methods.map(([m,t])=>[blockTypes[m],...['now','hold'].map(k=>t[k]).flatMap(r=>[
    box(r.episodes,z.phases),share(r.byOne,z.phases),share(r.byThree,z.phases),blockDuration(r.median),blockDuration(r.p90)])])
  return blockFields(s,['level','source','method','delay'])+
    note(`<strong>${blockPhase[s.level]} · ${blockTypes[s.method]} · ${blockTiming[s.delay]}</strong>　수비 팀을 주지 않고 정지 시간과 반대 팀까지 포함해 매초 확인했습니다. ${s.level==='high'?'현재 전술판은 높은 블록을 따로 출력하지 않습니다. 전방 압박은 다른 항목입니다.':'현재 전술판은 공동 1순위에 포함된 경우도 표시로 셉니다.'}`)+
    cards(stat('정밀도',pct(value.precision),box(value.tp,value.pred)+' · 표시한 팀·초'),
      stat('재현율',pct(value.recall),box(value.tp,value.ref)+' · 기준 팀·초'),
      stat('찾아낸 수비 구간',pct(ratio(value.episodes,z.phases)),box(value.episodes,z.phases)+' · 한 번 이상 일치'),
      stat('첫 일치까지',blockDuration(value.median),'찾은 구간의 중앙값 · 90% 지점 '+blockDuration(value.p90)))+
    panel('같은 시각의 판정과 60초 옮긴 판정',
      table('매초 수비 판정과 이동 비교',['방법','시각','일치','표시','기준','정밀도','재현율','F1','양 팀 동시','반대 팀','직전에도 표시'],score)+
      `<p class="small">${num(b.seconds)}초에 양 팀을 검사했습니다. 실험용 입력이 준비된 시각은 ${num(b.ready)}초입니다. 양 팀 동시는 양측이 함께 표시된 초, 반대 팀은 해당 블록이 실제로 상대에게 기록된 표시 수입니다. 시각 비교는 같은 팀과 같은 전·후반 안에서 표시를 60초 순환 이동한 결과입니다.</p>`)+
    panel('얼마나 일찍 볼 수 있었는가',
      bars([['기준 국면',1,num(z.phases)+'개'],['정수 초에 걸친 구간',ratio(z.sampled,z.phases),box(z.sampled,z.phases),'cool'],
        ['실험용 입력이 있었던 구간',ratio(z.observed,z.phases),box(z.observed,z.phases),'cool'],
        ['선택한 방식으로 3초 안에 일치',ratio(value.byThree,z.phases),box(value.byThree,z.phases)]])+
      table('유지 조건에 따른 첫 일치 시간',['방법','현재 · 일치 구간','1초 내','3초 내','중앙값','90% 지점','연속 · 일치 구간','1초 내','3초 내','중앙값','90% 지점'],delays)+
      `<p>정수 초가 한 번도 없는 짧은 구간도 전체 구간에 넣었습니다. 두 번 연속 표시하면 두 번째 시각부터 셉니다. 처음 맞은 시간은 국면 시작 기준이며, 알림 처리 속도와 다릅니다.</p>`+
      go('football?tab=blocks&view=windows&level='+s.level+'&source='+s.source+'&method='+s.method+'&delay='+s.delay,'5분 단위로 확인'))+
    note('두 비교 모형은 좌표 자료로 검증한 연구용입니다. 원래 전술판에 적용되지 않았습니다. 경기 구간은 같은 추적 자료를 사용하는 공급사의 분류여서 독립적인 전문가 판정으로 볼 수 없습니다.',true)
}

function blockWindowPlot(items){
  const band=29,top=38,w=330,x=111,h=top+band*items.length+5
  const scale=seconds=>seconds*w/300
  return `<div class="blocks-plot"><svg role="img" aria-label="전반과 후반의 5분별 기준 수비 시간과 포착, 잘못 표시한 시간. 아래 표에도 수치가 있습니다." viewBox="0 0 528 ${h}">
    <text x="0" y="18">경과</text>${[0,60,120,180,240,300].map(t=>`<path d="M${x+scale(t)} 23V${h}" stroke="#dce5e3"/><text x="${x+scale(t)}" y="18" text-anchor="middle">${t}초</text>`).join('')}
    <text x="524" y="18" text-anchor="end">일치율¹</text>
    ${items.map((a,i)=>{
      const y=top+i*band
      return `<g><text y="${y+2}" x="0">${a.title}</text>
          <rect x="${x}" y="${y-10}" width="${scale(a.ref)}" height="9" fill="#92abc8"/>
          <rect x="${x}" y="${y-10}" width="${scale(a.tp)}" height="9" fill="#036652"/>
          <rect x="${x}" y="${y+1}" width="${scale(a.pred-a.tp)}" height="5" fill="#be5d30"/>
          <text x="524" y="${y+2}" text-anchor="end">${share(a.tp,a.ref,0)}</text></g>`
    }).join('')}</svg></div>
    <p class="small"><strong class="blocks-yes">■ 일치</strong>　<span class="blocks-miss">■ 놓침</span>　<span class="blocks-wrong">▬ 잘못 표시</span>　¹ 기준에 기록된 수비 시간 중 찾아낸 비율입니다.</p>`
}
function blockReview(d,s){
  const game=d.games.find(k=>k.key===s.game),view=game.windows[s.source],team=game.teams.find(q=>q.team===s.team)
  const names=Object.keys(d.live[s.source].kinds[s.level].methods)
  const offset=2+names.indexOf(s.method)*4+(s.delay==='now'?0:2)
  const rows=view.map(w=>{
    const line=w[s.level][s.team==='H'?0:1]
    const title=(w.half===1?'전반 ':'후반 ')+clock(w.elapsed)
    return {title,duration:w.count,first:w.first,ref:line[0],ready:line[1],pred:line[offset],tp:line[offset+1]}
  })
  const tp=sum(rows,'tp'),out=sum(rows,'pred'),actual=sum(rows,'ref')
  const counts=blockNum(team.total,s.level)
  const waves=game.train.filter(q=>q.view===s.source)
  return blockFields(s,['game','team','level','source','method','delay'],d.games)+
    cards(stat('일치한 초',num(tp),esc(game.title)+' · '+endpointNames[team.team]),
      stat('정밀도',share(tp,out),box(tp,out)+' · 표시'),
      stat('재현율',share(tp,actual),box(tp,actual)+' · 기준'),
      stat('10Hz 기준 시간',fmt(counts/10,1)+'초','해당 팀의 '+blockPhase[s.level]))+
    panel(blockPhase[s.level]+' · '+blockTypes[s.method],
      blockWindowPlot(rows)+
      details('구간별 원시 수치',table('5분씩 수비 시간',['구간 시작','자료 시계(초)','길이','기준','이력 가능','표시','일치','잘못 표시','놓침','정밀도','재현율'],
        rows.map(r=>[r.title,num(r.first),num(r.duration),num(r.ref),num(r.ready),num(r.pred),num(r.tp),
          num(r.pred-r.tp),num(r.ref-r.tp),share(r.tp,r.pred),share(r.tp,r.ref)])),true),
      '전·후반 각각 첫 표본부터 합산한 초입니다. 매초 양 팀을 따로 검사했고 끝 구간은 5분보다 짧을 수 있습니다. 이력 가능은 실험용 입력이 준비된 기준 시간입니다.')+
    details('이 경기와 분리한 학습 자료',
      `<p>시험 경기 ${esc(game.key)} · 클럽 ${game.teams.map(r=>esc(r.club)).join(' / ')}. 양 팀을 제외한 ${num(game.fit.length)}경기에서 비교기를 학습했습니다.</p><p>학습 경기 번호　${game.fit.map(esc).join(' · ')}</p>`+
      table('실험 모형별 학습 입력',['실험 모형','입력 열','학습 표본'],waves.map(t=>[blockTypes[t.model]||blockModel[t.model],num(t.columns),num(t.samples)])))
}

function blockOrder(o){
  return [box(o.same,o.n),num(o.lost),num(o.tie),num(o.officialTie),num(o.missing+o.unpaired)]
}
function blockMetrics(name,x){
  return [name,box(x.n,x.ref),pct(x.target,2),pct(x.estimate,2),blockAverage(x.bias),blockAverage(x.mae),
      fmt(x.rho,3),...blockOrder(x.order)]
}
const blockHeaders=['기준 팀·경기','기준 평균','비교 평균','차이','평균 절대 차이','순위 상관','양 팀 순서 일치','반대','판독 동률','기준 동률','자료 부족']
const blockHelp=`<p class="small">같은 경기의 두 팀 중 더 많은 비율을 기록한 쪽을 맞혔는지 봅니다. 기준이 같거나 자료가 없는 경기는 이 분모에서 제외하고, 판독 동률은 일치 수에서 뺐습니다. 상관은 팀·경기별 스피어만 순위 상관입니다. 팀마다 한 경기를 한 번씩 세며 %p는 퍼센트포인트입니다.</p>`
function blockBias(d,s){
  const z=d.choices,p=d.population,k=s.level,filter=s.source+'Ready'
  const full=z.time.source.profiles[k],pass=z.pass.source.profiles[k],visible=z.pass[filter].profiles[k]
  const scores=Object.entries(z).flatMap(([t,q])=>Object.entries(q).map(([w,r])=>[
    blockClock[t],num(r.n),...blockMetrics(blockChoice[w],r.profiles[k])]))
  const gap=d.games.flatMap(g=>g.boundaries.map(r=>[esc(g.title),r.half===1?'전반':'후반',r.phase==='create'?'기회 창출':'빌드업',
     num(r.start),num(r.end),num(r.wrong),num(r.missing)]))
  const examples=d.games.flatMap(g=>g.teams.map(t=>{
    const filtered=t.sample.pass[filter],total=filtered.reduce((a,b)=>a+b,0),x=blockNum(t.truth,k)
    const chance=ratio(blockNum(filtered,k),total)
    return {game:g,team:t.team,n:total,source:x,chance,delta:chance==null?null:chance-x}
  })).sort((a,b)=>Math.abs(b.delta||0)-Math.abs(a.delta||0))
  return blockFields(s,['level','source'])+
    note(`<strong>시각 선택만으로 생긴 차이입니다.</strong> 두 비율 모두 SkillCorner가 이미 기록한 국면에서 읽었습니다. 기준은 ${num(p.matches)}경기에서 수비하는 팀을 알 수 있는 ${num(p.live)}개 시각입니다. 패스 시각만, 선수와 공이 보이는 시각만 쓰면 분모가 달라집니다.`)+
    cards(stat('시간 전체',pct(full.target,2),blockPhase[k]+' · 40개 팀·경기 평균'),
      stat('패스만',pct(pass.estimate,2),box(p.used,p.total)+' · 시각 일치'),
      stat('패스와 관측 조건',pct(visible.estimate,2),num(z.pass[filter].n)+'건 · '+blockView[s.source]),
      stat('평균 절대 차이',blockAverage(visible.mae),'패스와 관측 조건 적용 전후'))+
    panel('실제 기록에서 '+blockPhase[k]+' 비율이 바뀌는 과정',
      bars([['수비 시간',full.target,'10Hz 전체'],['선수와 공이 있는 수비 시간',z.time[filter].profiles[k].estimate,blockView[s.source],'cool'],
        ['모든 패스 시각',pass.estimate,'전반·후반과 상대 팀 일치'],['선수와 공이 있는 패스',visible.estimate,blockView[s.source],'warm']])+
      table('시각 선택과 팀 비율',['시점','표본 수','관측 조건',...blockHeaders],scores)+blockHelp)+
    panel('차이가 큰 경기부터 확인',table('상대 패스 표본에 따른 차이',['경기','팀','선택된 패스','전체 비율','표본 비율','차이','리뷰'],
      examples.map(r=>[esc(r.game.title),endpointNames[r.team],num(r.n),pct(r.source,2),pct(r.chance,2),blockAverage(r.delta),
        go('football?tab=blocks&view=windows&game='+r.game.key+'&team='+r.team+'&level='+k+'&source='+s.source,'5분별 보기')])) )+
    details('경계가 맞지 않은 국면과 제외한 패스',
      `<p>공급사 표기 ${num(p.expected)}개 중 전·후반이 다른 ${num(p.wrong)}개와 해당 시각이 없는 ${num(p.missing)}개를 제외했습니다. ${num(p.sequences)}개 수비 구간 모두 적어도 하나의 시각이 남았습니다. 전체 패스 ${num(p.total)}건 중 국면 밖 ${num(p.inactive)}건, 공격 팀 불일치 ${num(p.other)}건, 시각 불일치 ${num(p.time)}건을 뺐습니다.</p>`+
      table('시간 경계',['경기','구간','공격 국면','시작 번호','끝 번호(제외)','다른 하프','누락'],gap))
}

function blockLimits(d,s){
  const g=d.limits[s.study],natural=s.study==='league',size=Number(s.count)
  const rows=g.rows.filter(q=>natural?q.scope===s.clock:q.players===size)
  const a=rows.find(r=>natural?r.players===size:r.choice==='every')
  const label=r=>natural?num(r.players)+'명':blockMask[r.choice]
  const ordered=rows.map(r=>[label(r),num(r.games),num(r.points),num(r.n),box(r.n-r.sameClass,r.n),share(r.n-r.sameClass,r.n,2),
    range([r.low,r.high],2),share(r.n-r.sameZone,r.n,2),blockDist(r.shift,r.n),blockDist(r.span,r.n)])
  const cases=Object.values(d.limits).flatMap(r=>r.changes||[])
  const title=natural?'실제로 관측되지 않은 수비수':'관측한 수비수 10명 중 '+(10-size)+'명을 제외'
  const t=natural?'같은 시각의 감지 위치와 공급사의 추정을 포함한 위치를 대조했습니다. 공이 실제로 보이고 추정 포함 수비수가 10명인 경우입니다. 수비수 수에 따라 비교 시각이 서로 다릅니다.':
     `${blockArchives[s.study]}에서 10명을 모두 볼 수 있던 ${num(a.points)}개 패스 순간을 다시 읽었습니다. 8명과 9명은 같은 장면에서 재계산한 결과입니다. 모든 조합은 한 시각마다 ${size===8?45:10}가지입니다. 실제 카메라 누락과 구분해야 합니다.`
  return blockFields(s,['study','count',...(natural?['clock']:[])])+
    note(`<strong>${title}</strong>　${t} 판정이 달라진 비율이며 정확도와 다릅니다.`,true)+
    cards(stat('블록 판정 변화',share(a.n-a.sameClass,a.n,2),box(a.n-a.sameClass,a.n)+' · '+(natural?'감지 '+size+'명':'모든 조합')),
      stat('높이 구역 변화',share(a.n-a.sameZone,a.n,2),'밀집 조건을 빼고 비교'),
      stat('대형 중앙값 이동',blockDist(a.shift,a.n),'앞뒤 위치 차이의 절댓값 평균'),
      stat('짧아진 팀 길이',blockDist(a.span,a.n),'10명 기준과 차이'))+
    panel('어떤 선수가 없을 때 달라졌는가',
      bars(rows.map(r=>[label(r),ratio(r.n-r.sameClass,r.n),box(r.n-r.sameClass,r.n)+' · '+num(r.points)+'개 시각',a===r?'warm':'',2]))+
      table('관측 제한과 반복 측정',['조건','경기','원시 시각','비교 수','변화 수','변화율','95% 구간','위치 변화율','중앙값 이동','길이 감소'],ordered)+
      `<p class="small">같은 경기의 시각과 조합을 묶고 경기를 2,000회 복원 추출한 중앙 95% 범위입니다. 같은 팀의 반복 출전이 남습니다.</p>`)+
    panel('10명에서 일부를 빼면서 달라진 조건',
      table('인원 감소와 조건 변화',['조건','10명 밀집','관측 밀집','새로 밀집','밀집 해제','밀집 유지 · 구역만 변경','구역 확정 가능','밀집 불가 확정'],
         rows.map(r=>[label(r),share(r.positive,r.n),share(r.reducedPositive,r.n),num(r.appears),num(r.lost),num(r.changes),
                      share(r.fixedZone,r.n),share(r.fixedOther,r.n)]))+
      `<p>보이지 않는 선수가 모두 자기 골문 쪽에 있거나 모두 반대쪽에 있을 때의 중앙값을 비교했습니다. 두 경우 모두 구역이 같으면 위치 구역은 확정할 수 있습니다. 이 조건을 만족해도 밀집 판정이 바뀐 표본이 ${num(a.stableZoneChanges)}개입니다.</p>
       <p>현재 길이가 이미 32m를 넘거나 나머지 모두를 더해도 공보다 골라인 쪽에 6명이 되지 않으면 밀집은 불가능합니다. 열 명이 뛰는 상황을 가정합니다. 퇴장이나 선수 소속 오류는 따로 판단해야 합니다.</p>`)+
    details('공과 패스 선수의 기준선을 바꿔 본 두 장면',
       `<p>두 대회의 패스 ${num(d.world['2022'].block+d.world['2023'].block)}건에서 공과 선수 중 어떤 좌표를 쓰느냐에 따라 골라인 쪽 인원수가 ${num(d.limits[2022].different+d.limits[2023].different)}회 달라졌습니다. 밀집 여부까지 달라진 것은 두 번입니다. 위치는 수비 팀의 골라인부터 잽니다.</p>`+
       table('기준점이 달라진 월드컵 대조',['경기','시각','선수 위치','공 위치','여섯 번째 수비수','선수 기준','공 기준','사건 자료'],
         cases.map(r=>[esc(r.labels.join(' – ')),(r.half===1?'전반 ':'후반 ')+esc(r.time.slice(3)),fmt(r.actor,3)+'m',fmt(r.ball,3)+'m',
           fmt(r.sixth,3)+'m',num(r.carrierCount),num(r.ballCount),
           labelSource('https://github.com/hudl/open-data/blob/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb/data/events/'+r.key+'.json','사건 '+num(r.index))])),true)
}

function blockSnapshot(d,s){
  const methods=d.tests[s.clock][s.source].points
  const name=blockPhase[s.level],mark=methods.shape,q=mark.results[s.level]
  const grid=Object.keys(blockLevels).map((k,j)=>[blockLevels[k],...mark.matrix[j].map(num),num(mark.results[k].held),num(mark.results[k].all.ref)])
  return blockFields(s,['level','source','clock'])+
    note('수비하고 있는 팀과 공의 위치를 안다고 가정한 순간 비교입니다. 공과 필드 수비수 8~10명의 위치가 없으면 보류합니다. 기준에 있는 시각은 분모에 남깁니다.')+
    cards(stat('입력 충족',share(mark.n,mark.all),box(mark.n,mark.all)+' · '+blockClock[s.clock]),
      stat('해당 블록 보류',num(q.held),name+' 기준 '+num(q.all.ref)),
      stat('전체 재현율',pct(q.all.recall),blockModel.shape+' · '+box(q.all.tp,q.all.ref)),
      stat('관측 안 재현율',pct(q.comparable.recall),box(q.comparable.tp,q.comparable.ref)+' · 보류 제외'))+
    panel('같은 기회에서 '+name+'을 찾은 방법',
      table('수비 팀을 알고 있는 순간',['입력','일치','표시','보류','전체 기준','정밀도','전체 재현율','전체 F1','관측 기준','관측 재현율','관측 F1'],
        Object.entries(methods).map(([m,b])=>{
          const item=b.results[s.level],z=item.all,r=item.comparable
          return [blockModel[m],num(z.tp),num(z.pred),num(item.held),num(z.ref),pct(z.precision),pct(z.recall),pct(z.f1),
            num(r.ref),pct(r.recall),pct(r.f1)]
        }))+
      `<p class="small">공의 구역과 수비 위치는 3분할 구역만 봅니다. 밀집을 요구하거나 공과 대형으로 학습한 비교기는 다른 수비 상황을 따로 판정할 수 있습니다. 10Hz의 인접 시각은 서로 독립된 관측이 아닙니다.</p>`)+
    panel('공과 대형을 사용한 모형의 결과',
      table('기준별 분류와 미관측',['기준 ↓　판정 →',...Object.values(blockLevels),'보류','전체'],grid)+
      go('football?tab=blocks&view=profiles&level='+s.level+'&clock='+s.clock+'&source='+s.source,'팀별 평균 검토'))+
    note('여기에서 측정한 표본별 일치도는 수비 중이라는 정보 없이 매초 판정할 때와 다릅니다. 실시간 판정은 ‘매초 표시’에서 확인하세요.',true)
}
function blockProfiles(d,s){
  const input=d.tests[s.clock][s.source],a=input[s.ref][s.level],v=a[s.profile],opt=s.source+'Ready'
  const items=d.games.flatMap(g=>g.teams.map(t=>{
    const pop=t.sample[s.clock][opt],size=pop.reduce((v,k)=>v+k,0),whole=blockNum(t.truth,s.level)
    const chosen=ratio(blockNum(pop,s.level),size),score=blockNum(t.shares[s.clock][s.source][s.profile],s.level)
    const ref=s.ref==='truth'?whole:chosen
    return {game:g,team:t.team,whole,chosen,score,points:size,delta:ref==null||score==null?null:score-ref}
  })).sort((a,b)=>Math.abs(b.delta||0)-Math.abs(a.delta||0))
  return blockFields(s,['level','source','clock','ref','profile'])+
    note(`<strong>${blockPhase[s.level]}</strong>　${s.ref==='truth'?'전체 수비 시간의 기준 비율과 대조합니다. 일부 시각만 보인 영향과 분류 오차가 함께 들어갑니다.':'선택한 시각에서만 기준을 계산합니다. 보이지 않는 시각은 비교 양쪽에서 함께 뺐습니다.'}`)+
    cards(stat('기준 평균',pct(v.target,2),num(v.n)+'개 팀·경기'),
      stat('판독 평균',pct(v.estimate,2),blockModel[s.profile]),
      stat('평균 절대 차이',blockAverage(v.mae),'동일 팀·경기를 한 번씩 집계'),
      stat('양 팀 순서 일치',box(v.order.same,v.order.n),'판독 동률 '+num(v.order.tie)+'경기'))+
    panel('전체 시간과 선택한 시각에서의 일치',
      table('팀별 비율과 수비 방법',['입력',...blockHeaders],Object.entries(a).map(([k,r])=>blockMetrics(blockModel[k],r)))+
      `<p>학습 모형은 최다 득표 범주를 사용합니다. 평균 득표 방식은 64개 나무 중 이 블록에 투표한 비율을 모든 관측 시각에서 평균 냈습니다. 득표율은 실제 발생 확률로 보정하지 않았습니다.</p>`+blockHelp)+
    panel('평균과 개별 경기 차이',
      table('팀 경기별 수비 비율',['경기','팀','표본 수','전체 기준','관측 기준','판독','선택 기준과 차이','리뷰'],
        items.map(r=>[esc(r.game.title),endpointNames[r.team],num(r.points),pct(r.whole,2),pct(r.chosen,2),pct(r.score,2),blockAverage(r.delta),
          go('football?tab=blocks&view=windows&level='+s.level+'&source='+s.source+'&game='+r.game.key+'&team='+r.team,'매초 표시')])) )
}
function blockInternational(d,s){
  const z=d.world[s.year],a=z.summary[s.level],base=a.tightCarrier,cmp=a.shape
  return blockFields(s,['level','year'])+
    note(`<strong>${blockArchives[s.year]} · ${blockPhase[s.level]}</strong>　호주 A리그의 20경기에서 학습한 분류기를 월드컵 패스 장면에 적용해 FIFA의 팀 비율과 비교했습니다. 두 대회 결과를 살펴본 뒤 진행한 후속 점검입니다. FIFA의 분류 방식과 측정 시간이 다릅니다.`,true)+
    cards(stat('대조할 패스',num(z.block),box(z.block,z.observed)+' · 8~10명'),
      stat('FIFA 기록 평균',pct(cmp.target,2),num(z.teams)+'개 팀·경기'),
      stat('규칙의 순서 일치',box(base.order.same,base.order.n),blockModel.tightCarrier),
      stat('학습의 순서 일치',box(cmp.order.same,cmp.order.n),blockModel.shape))+
    panel('호주 리그 판정과 FIFA 기록',
      table('월드컵에서 수비 방법별 팀 비율',['입력',...blockHeaders],Object.entries(a).map(([k,r])=>blockMetrics(blockModel[k],r)))+blockHelp+
      `<p>위치와 밀집의 기본 기준점은 공의 패스 출발 위치입니다. 패스한 선수 기준을 쓸 때 총 ${num(z.different)}번 판정이 달라졌습니다. 앞 월드컵 비교에서는 패스 선수 기준을 사용했습니다.</p>`+
      go('football?tab=blocks&view=limits&study='+s.year,'가려진 수비수의 영향'))+
    panel('두 대회에서 같은 순서가 유지됐는가',
      table('두 대회의 양 팀 순서 일치',['대회','블록','위치와 밀집 · 패스 선수','공 학습','공과 대형 학습','평균 득표 · 대형'],
        Object.entries(d.world).flatMap(([year,r])=>Object.entries(r.summary).map(([k,v])=>[
          blockArchives[year],blockPhase[k],...['tightCarrier','ball','shape','shapeShare'].map(f=>box(v[f].order.same,v[f].order.n))])))+
      go('football?tab=cup&view=press&phase='+s.level+'&year='+s.year,'FIFA 압박 기록 검토'))
}

function bindBlocks(params){
  const d=F.blocks,first=d.games[0].key
  const accept=(options,name,fallback)=>Object.hasOwn(options,params.get(name))?params.get(name):fallback
  const s={view:accept(blockPages,'view','live'),level:accept(blockPhase,'level','mid'),source:accept(blockView,'source','seen'),
    clock:accept(blockClock,'clock','pass'),method:accept(blockTypes,'method','desk'),team:accept(endpointNames,'team','H'),
    delay:params.get('delay')==='hold'?'hold':'now',count:params.get('count')==='9'?'9':'8',
    ref:params.get('ref')==='sample'?'sample':'truth',year:accept(blockArchives,'year','2023'),
    study:accept(d.limits,'study','league'),game:d.games.some(g=>g.key===params.get('game'))?params.get('game'):first,
    profile:params.get('profile')==='tightCarrier'?'shape':accept(blockModel,'profile','shape')}
  const views={live:blockLive,windows:blockReview,bias:blockBias,limits:blockLimits,shape:blockSnapshot,profiles:blockProfiles,world:blockInternational}
  const root=$('#blocks-body')
  function show(){
    if(s.level==='high'&&s.method==='desk')s.method='players'
    $$('[data-blocks]').forEach(el=>el.setAttribute('aria-pressed',String(s.view===el.dataset.blocks)))
    root.innerHTML=views[s.view](d,s)
    root.querySelectorAll('select').forEach(control=>{
      control.onchange=()=>{
        const key=control.id.slice(7)
        s[key]=control.value
        show()
        $('#'+control.id)?.focus({preventScroll:true})
      }
    })
  }
  $$('[data-blocks]').forEach(el=>el.onclick=()=>{s.view=el.dataset.blocks;show()})
  show()
}
