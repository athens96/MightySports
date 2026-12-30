// Ground-plane validation. Only relative errors from the selected moments are drawn.
const virtualTitles={position:'위치 오차',activity:'움직임과 멈춤',follow:'실시간 따라가기',proximity:'가까운 선수',height:'공의 높이',source:'원문 급변',status:'경기 재개',clock:'보간 시계',example:'방향 전환'}
const virtualKind={ball:'공',person:'선수'}
const virtualArm={review:'녹화 보정',buffer:'0.2초 여유',edge:'직전까지 보정',linear:'기본 보간',hold:'이전 위치 유지',straight:'두 점 잇기',fixed:'시간 경계 실험'}
const virtualZones={input:'입력한 시각',between:'빠진 시각 전체',common:'두 조건 모두 감춘 시각',fast:'빠른 이동',quiet:'느린 이동',turn:'방향 전환'}
const virtualRange={common:'5Hz와 10Hz가 공통으로 감춘 시각입니다. 두 속도의 기준 선수와 공이 같습니다.',between:'현재 입력에서 뺀 시각 전체입니다. 5Hz와 10Hz의 기준 수가 다릅니다.',input:'재생 함수에 전달한 시각입니다. 관측된 공을 원래 자리에 유지하는지 확인합니다.',fast:'입력 사이에 선수는 4m/s 이상, 공은 12m/s 이상 움직인 시각입니다.',quiet:'입력 사이에 1m/s보다 느리게 움직인 시각입니다.',turn:'입력 사이에서 앞뒤 0.12초씩의 방향 차이가 45° 이상인 시각입니다. 각각 선수는 10cm, 공은 30cm 이상 움직여야 합니다.'}
const virtualHeight={low:'0.5m 이하',middle:'0.5~2m',high:'2m 초과',inactive:'중단',unknown:'상태 미상'}
const virtualStep={restart:'재개 직후',running:'진행 중간',ending:'중단 직전',inactive:'중단',unknown:'상태 미상'}
const virtualOutside={around:'안쪽 급변',boundary:'밖을 낀 급변',missing:'좌표 공백',other:'기타'}
const virtualWait={latest:'최신 결과',half:'반 주기',full:'한 주기',bound:'계산한 상한',extra:'상한 + 80ms',long:'두 주기'}
const virtualMethods=['review','buffer','edge','linear','hold','straight','fixed']
const virtualM=(n,d=3)=>Number.isFinite(n)?fmt(n,d)+'m':'—'
const virtualCM=n=>Number.isFinite(n)?fmt(100*n,2)+'cm':'—'
const virtualMS=n=>Number.isFinite(n)?fmt(n,Number.isInteger(n)?0:1)+'ms':'—'
const virtualTime=(h,n)=>(Number(h)===1?'전반 ':'후반 ')+clock(n,2)
const virtualPlayer=r=>r.kind==='person'?endpointNames[r.side]+' '+num(r.shirt)+'번':'공'
const virtualPeriods=(k,choice)=>choice==='all'||choice==='dfl'&&k!=='M3'||choice===k
const virtualSelection=d=>({all:'8경기 전체',dfl:'DFL 7경기',...d.teams})
const virtualAvailable=d=>Object.fromEntries(Object.entries(virtualTitles).filter(([k])=>(k!=='follow'||d.followChecks)&&(k!=='source'||d.shifts)&&(!['height','status'].includes(k)||d.status)))
const virtualName=(key,s)=>key===s.method?`<strong>${virtualArm[key]}</strong>`:virtualArm[key]
const virtualLabel=(k,s)=>k===s.method?'':'cool'
const virtualContext=`<p>DFL 7경기와 Metrica 3차전에서 25Hz로 기록한 위치를 전후반별로 나눴습니다. 5Hz 또는 10Hz 간격에 처음 들어온 위치만 프로그램에 전달했습니다. 원본에서 따로 둔 시각의 정답 위치를 재생 함수에 전하지 않았습니다. 공의 높이는 지면 오차에 넣지 않았습니다.</p>
  <p>선수와 공의 위치, 선수 번호와 팀은 공급받았습니다. 숫자는 가상 경기장에 그리기 전의 지면 위치를 비교한 결과입니다. 카메라에서 선수와 공을 찾는 성능, 실제 화면의 프레임 속도, 주관적인 자연스러움은 별도입니다. 같은 경기의 연속된 위치를 독립적인 실험으로 셀 수 없습니다.</p>
  <p><b>녹화 보정</b>은 저장한 전체 자료를 사용합니다. <b>0.2초 여유</b>는 목표 시각에서 0.2초 뒤까지, <b>직전까지 보정</b>은 그때까지 받은 자료만 재생 보정에 줬습니다. <b>기본 보간</b>은 프로그램의 보간 함수를 사용했습니다. <b>이전 위치 유지</b>와 <b>두 점 잇기</b>는 비교 기준입니다. <b>시간 경계 실험</b>은 120ms 비교 한 곳을 바꾼 별도 사본입니다. 제품에 이러한 설정을 추가하지 않았습니다.</p>`
function virtualPanel(){
  const d=F.replay
  return `<div class="controls" aria-label="가상 경기장 검증">${Object.entries(virtualAvailable(d)).map(([key,title])=>`<button data-virtual="${key}">${title}</button>`).join('')}</div><div class="stack" id="virtual-body"></div>`+
    details('입력한 자료와 일곱 가지 재생 조건',virtualContext)+sourceFoot('DFL · IDSSE 7경기 / Metrica Sports 샘플 3차전 · 기존 좌표 검사와 같은 8경기')
}
function virtualToolbar(d,s,fields,overrides={}){
  const opts={game:['경기',virtualSelection(d)],hz:['입력',{5:'5Hz',10:'10Hz'}],kind:['대상',virtualKind],method:['표시 방식',virtualArm],
    scope:['비교 시각',virtualZones],state:['큰 오차 찾기',{all:'전체 상태',...virtualStep}],half:['장면',{1:'전반',2:'후반'}],
    wait:['수신 후 대기',virtualWait],level:['원래 공 높이',virtualHeight],...overrides}
  return `<div class="toolbar">${fields.map(k=>select('virtual-'+k,opts[k][0],Object.entries(opts[k][1]),s[k],k==='game')).join('')}</div>`
}
function virtualCards(z,s){
  const x=z.placement[s.kind][s.scope][s.method]
  return cards(stat('평균 위치 오차',virtualCM(x.mae),virtualArm[s.method]+' · '+virtualKind[s.kind]),
    stat('90% 지점',virtualM(x.p90),'중앙값 '+virtualM(x.median)),
    stat('25cm 이내',share(x.at25,x.reference,2),box(x.at25,x.reference)+' · 전체 기준'),
    stat('기준 위치에 표시',pct(x.coverage,3),box(x.covered,x.reference)))
}
function virtualPosition(d,s,q){
  const placement=q.placement[s.kind][s.scope],z=placement[s.method],pair=q.paired[s.kind][s.scope]
  const main=virtualMethods.map(k=>{const r=placement[k];return [virtualName(k,s),virtualCM(r.mae),virtualM(r.median),virtualM(r.p90),
    share(r.at25,r.reference,2),share(r.at50,r.reference,2),share(r.at100,r.reference,2),num(r.beyond),num(r.reference-r.covered)]})
  const all=d.series[s.game]
  const common=Object.values(all).flatMap(r=>['review','linear','fixed'].map(k=>{
    const v=r.placement[s.kind].common[k]
    return [r.hz+'Hz',virtualArm[k],num(v.reference),num(v.covered),virtualCM(v.mae),virtualM(v.p90),share(v.at25,v.reference,2),num(v.beyond)]
  }))
  return virtualToolbar(d,s,['game','hz','kind','method','scope'])+
    note(`<strong>${num(q.clock.frames)}개 원래 시각 중 ${num(q.clock.input)}개를 입력했습니다.</strong>　${virtualRange[s.scope]} 기록된 위치로 재생을 검사했습니다. 영상에서 위치를 찾아내는 오차는 포함하지 않습니다.`)+
    virtualCards(q,s)+panel('같은 기준 위치에 얼마나 가까웠나',
      table('재생 방식별 위치 오차',['표시 방식','평균','중앙값','90% 지점','25cm 이내','50cm 이내','1m 이내','2m 초과','미표시'],main)+
      `<p>평균과 분위수는 기준이 있고 표시한 위치에서만 계산합니다. 허용 거리 안에 들어온 비율의 분모는 표시하지 못한 위치까지 포함합니다. 선택한 방식에서 표시 강도가 0.5 미만인 위치는 ${num(z.weak)}건, 기준은 경기장 안인데 표시가 밖으로 간 위치는 ${num(z.outside)}건입니다.</p>`+
      details('표시 중 원래 기준이 없는 위치',table('기준 밖과 결측',['방식','표시 수','유효 기준과 겹침','원래 위치 미상','원래 위치가 밖','약한 표시','유지 표식','연결 표식'],
        virtualMethods.map(k=>{const v=placement[k];return [virtualName(k,s),num(v.shown),num(v.covered),num(v.untracked),num(v.outsideInput),num(v.weak),num(v.held),num(v.bridged)]}))))+
    panel('5Hz와 10Hz가 모두 보지 못한 위치',
      table('같은 표본에서 입력 속도 비교',['입력','표시 방식','기준 수','표시 수','평균','90% 지점','25cm 이내','2m 초과'],common)+
      go('football?tab=playback&view=clock&game='+s.game+'&kind='+s.kind+'&hz='+s.hz,'기본 보간의 시간 경계 검사'))+
    (pair?panel('두 방식 모두 표시한 위치만 비교',
      table('같은 시각 같은 번호의 오차',['첫 방식','대조 방식','공통 위치','첫 평균','대조 평균','더 가까움','차이 1mm 이내','더 멂'],
        Object.entries(pair).map(([key,v])=>[...key.split('-').map(x=>virtualArm[x]),num(v.n),virtualCM(v.left),virtualCM(v.right),num(v.nearer),num(v.equal),num(v.farther)]))):'')
}
function virtualActivity(d,s,q){
  const g=q.activity[s.kind],u=g[s.method],x=s.kind==='ball'?'12m/s':'4m/s'
  return virtualToolbar(d,s,['game','hz','kind','method'])+
    note(`40ms 간격으로 원래 위치와 표시 위치의 이동 벡터를 비교했습니다. ${virtualKind[s.kind]}의 원래 속력이 ${x} 이상인데 표시가 1mm 이내에 머문 순간을 멈춤으로 셉니다.`)+
    cards(stat('빠른 이동 중 멈춤',pct(u.freezeRate,3),box(u.frozen,u.movingBoth)),
      stat('평균 이동량 오차',virtualCM(u.mean),'방향 차이 포함 · 매 40ms'),
      stat('1m 넘는 차이',num(u.over),pct(u.large,4)+' · 양쪽에 표시'),
      stat('나타남과 사라짐',num(u.appeared+u.vanished),pct(u.switchRate,4)+' · 원래 연속 관측'))+
    panel('빠르게 움직일 때 멈추는 비율',bars(virtualMethods.map(k=>[virtualArm[k],g[k].freezeRate,box(g[k].frozen,g[k].movingBoth),virtualLabel(k,s),3]))+
      `<p>입력한 시각으로 돌아오는 순간도 포함합니다. 경기장 안에 같은 대상의 기준이 연달아 있고 표시 위치도 두 번 연달아 있을 때만 멈춤 여부를 계산합니다. 기록 자체가 드문드문 바뀌면 이전 위치를 유지하는 비율이 높아집니다.</p>`)+
    panel('이어진 두 시각을 기준으로 비교',
      table('40ms 이동량과 출현',['표시 방식','원래 연속','표시도 연속','빠른 이동','빠른 이동 중 표시','평균 차이','1m 초과','나타남','사라짐'],
        virtualMethods.map(k=>{const v=g[k];return [virtualName(k,s),num(v.adjacent),num(v.both),num(v.moving),num(v.movingBoth),virtualCM(v.mean),num(v.over),num(v.appeared),num(v.vanished)]})))
}


function virtualFollow(d,s,q){
  const r=q.follow[s.wait],v=r[s.kind],z=r.clock
  const choices=Object.fromEntries(Object.entries(q.follow).map(([k,t])=>[k,virtualWait[k]+' · '+virtualMS(t.clock.waitMS)]))
  const entries=Object.entries(q.follow)
  return virtualToolbar(d,s,['game','hz','kind','wait'],{wait:['추가 대기',choices]})+
    note(`<strong>320ms마다 결과를 받는 모의 시험</strong>　화면 공유의 정상 요청 간격을 적용했습니다. 처리와 네트워크 지연이 없고 다음 수신 전에는 새로운 결과를 볼 수 없다고 가정합니다. 최신 결과는 받은 직후 그 시각으로 이동합니다. 나머지는 대기 시간을 둔 비교입니다.`,true)+
    cards(stat('평균 표시 지연',virtualMS(z.meanAge),'설정 '+virtualMS(z.waitMS)+' · 최대 '+virtualMS(z.maxMS)),
      stat('목표 시각 오차',virtualCM(v.matchedTarget),num(v.shared)+'건 양쪽에 기준 있음'),
      stat('생방송 시각 오차',virtualCM(v.matchedWall),'같은 표시를 현재 위치와 비교'),
      stat('빠른 이동 중 멈춤',pct(v.freezeRate,3),box(v.frozen,v.movingBoth)))+
    panel('기다린 시간과 위치 오차',
      table('수신 대기별 지연과 위치',['수신 방식','설정 대기','평균 지연','빠른 이동 중 멈춤','같은 표본','목표 오차','생방송 오차','목표 25cm 이내','생방송 25cm 이내'],
        entries.map(([k,t])=>{const a=t[s.kind]
          return [k===s.wait?`<strong>${virtualWait[k]}</strong>`:virtualWait[k],virtualMS(t.clock.waitMS),virtualMS(t.clock.meanAge),
           pct(a.freezeRate,3),num(a.shared),virtualCM(a.matchedTarget),virtualCM(a.matchedWall),share(a.within25,a.eligible,2),share(a.now25,a.now,2)]}))+
      `<p>한 위치를 두 시계에 맞춰 봅니다. 목표 오차는 기다린 뒤 보려는 장면, 생방송 오차는 그동안 진행된 시각의 원래 위치와 비교합니다. 거리 평균은 양쪽 시각 모두 기준과 표시가 있는 경우입니다. 25cm 이내 비율은 각 기준 전체를 씁니다.</p>`+
      details('표시 수와 각 시계의 분모',table('지연 조건별 위치 수',['대기','목표 기준','표시','목표 평균','현재 기준','표시','현재 평균'],
        entries.map(([k,r])=>{const a=r[s.kind];return [virtualWait[k],num(a.eligible),num(a.observed),virtualCM(a.target),num(a.now),num(a.present),virtualCM(a.wall)]}))))+
    panel('수신 시각이 밀리는 이유',
      table('목표 시각과 실제 재생 시점',['수신 방식','검사 시각','목표에 못 미침','표시 시각 유지','한 칸 넘게 건너뜀','최대 점프','시작 위상별 최소','최대'],
        entries.map(([k,r])=>{const a=r.clock;return [virtualWait[k],num(a.ticks),share(a.short,a.ticks),share(a.unchanged,a.intervals),
          share(a.skip,a.intervals),virtualMS(a.worstJumpMS),num(Math.min(...a.phases)),num(Math.max(...a.phases))]}))+
      `<p>40ms마다 확인합니다. 320ms 주기 안에서 최대 7칸의 수신 공백과 ${s.hz==='5'?4:2}칸의 입력 공백을 합하면 최대 ${virtualMS(q.follow.bound.clock.waitMS)}입니다. 첫 요청을 40ms씩 옮긴 8가지 위상에서 목표보다 늦은 시각 수를 검사했습니다. 실제 기기의 지연 상한은 보장할 수 없습니다.</p>`)
}
function virtualNear(d,s,q){
  const choices=Object.fromEntries(Object.keys(q.nearby).map(k=>[k,virtualZones[k]]))
  const g=q.nearby[s.scope],v=g[s.method]
  return virtualToolbar(d,s,['game','hz','method','scope'],{scope:['비교 시각',choices]})+
    note('원래 공과의 거리가 1.8m 이내이고 두 번째 후보보다 25cm 이상 가까울 때 한 명을 고릅니다. 같은 시각의 표시에서도 이 기준을 써서 후보가 얼마나 유지되는지 확인합니다.')+
    cards(stat('가까운 선수 일치',num(v.tp),num(v.n)+'개 시각 중 양쪽 일치'),
      stat('정밀도',pct(v.precision,2),box(v.tp,v.pred)+' · 표시 기준'),
      stat('재현율',pct(v.recall,2),box(v.tp,v.ref)+' · 원래 후보 기준'),
      stat('다른 선수 선택',num(v.other),'후보가 양쪽에 있는 경우'))+
    panel('원래 공에 가장 가까운 선수를 따라갔나',
      table('표시된 근접 선수와 기준',['표시 방식','일치','표시','기준','정밀도','재현율','다른 선수','보류','추가 선택'],virtualMethods.map(k=>{
        const a=g[k];return [virtualName(k,s),num(a.tp),num(a.pred),num(a.ref),pct(a.precision,2),pct(a.recall,2),num(a.other),num(a.held),num(a.extra)]
      }))+
      `<p>원래 기준에만 있는 경우를 보류, 표시에서만 후보가 생긴 경우를 추가 선택으로 셉니다. 공과 선수가 가까워도 득점이나 패스·소유가 확인되지는 않습니다.</p>`+
      (d.status?go('football?tab=playback&view=height&game='+s.game+'&method='+s.method+'&hz='+s.hz,'공이 높은 경우 보유 팀 대조'):''))
}
function virtualHeightTest(d,s,q){
  const g=q.height[s.method],v=g[s.level]
  return virtualToolbar(d,s,['game','hz','method','level'])+
    note('5Hz와 10Hz가 모두 보지 못한 시각을 씁니다. DFL에서 플레이가 진행 중일 때만 높이와 기록상 보유 팀을 비교합니다. 중단 시각과 해당 기록이 없는 Metrica 3차전은 따로 표시합니다.')+
    cards(stat('원래 위치의 후보',num(v.ref),box(v.ref,v.n)+' · 전체 시각'),
      stat('후보 선수 재현율',pct(v.recall,2),box(v.tp,v.ref)),stat('원래 후보와 보유 팀',pct(v.originalTeam,2),box(v.correct,v.original)),
      stat('표시 후보와 보유 팀',pct(v.shownTeam,2),box(v.sameTeam,v.assigned)))+
    panel('가까운 선수의 팀과 보유 팀',
      bars(['low','middle','high'].map(k=>[virtualHeight[k],g[k].originalTeam,box(g[k].correct,g[k].original),'',2]))+
      table('높이별 근접 후보의 팀',['공의 높이','시각','원래 후보','기록과 일치','원래 팀 일치율','표시 후보','기록과 일치','표시 팀 일치율','선수 재현율'],
        Object.entries(g).map(([k,z])=>[virtualHeight[k],num(z.n),num(z.ref),num(z.correct),pct(z.originalTeam,2),num(z.pred),num(z.sameTeam),pct(z.shownTeam,2),pct(z.recall,2)]))+
      `<p>중간 범위는 0.5m 초과 2m 이하입니다. 팀 일치율에는 한 명으로 좁혀진 후보와 보유 팀이 모두 있어야 합니다. 진행 중인 원래 공이 높은 경우에도 공의 지면 좌표만으로 후보를 뽑습니다. 공이 실제로 발에 닿았는지는 이 기록으로 판정할 수 없습니다.</p>`)
}


function virtualSource(d,s,q){
  const z=q.shifts[s.kind],v=q.outer[s.kind][s.scope][s.method],u=v.around
  const all=d.shifts.filter(r=>virtualPeriods(r.key,s.game)).flatMap(r=>r.items.map(e=>({...e,key:r.key,half:r.half})))
  const list=all.filter(r=>r.kind===s.kind).sort((a,b)=>b.step-a.step).slice(0,16)
  const options=Object.fromEntries(Object.keys(q.outer[s.kind]).map(k=>[k,virtualZones[k]]))
  return virtualToolbar(d,s,['game','hz','kind','method','scope'],{scope:['비교 시각',options]})+
    note(`<strong>원문과 직접 대조한 프레임</strong>　같은 번호가 40ms에 선수 1m, 공 4m를 넘게 움직이면 양 끝의 위치를 원본에서 다시 읽었습니다. 양쪽이 모두 경기장 안에 있어야 합니다. 재생 방식과 입력 속도는 아래 오차에만 적용됩니다.`)+
    cards(stat('원본 급변',num(z.shifts),num(z.adjacent)+'건 중 · '+virtualKind[s.kind]),
      stat('가장 큰 이동',virtualM(z.peak,2),'40ms 간격 · 25Hz'),
      stat(s.kind==='ball'?'중단에서 재개':'두 위치가 교차',s.kind==='ball'?num(z.start):num(z.close),s.kind==='ball'?'DFL 진행 상태 기준':'상대 위치와 각각 0.5m 이내'),
      stat('재확인한 원문 위치',num(q.verified),'공과 선수 전체 · 겹친 끝점 한 번'))+
    panel('같은 번호에서 급변이 나타난 시각의 앞뒤 0.2초',
      table('급변 구간 안팎의 오차',['구간','기준','표시','평균 오차','25cm 이내','1m 초과','10m 초과'],
        [v.around,v.other].map((x,i)=>[i?'그 밖':'급변 주변',num(x.reference),num(x.covered),virtualCM(x.mae),share(x.at25,x.reference,3),num(x.outside),num(x.over10)]))+
      `<p>${virtualRange[s.scope]} ${virtualArm[s.method]}에서 10m 초과 오차의 ${box(u.over10,u.over10+v.other.over10)}건이 급변 주변입니다. 이 구간을 전체 결과에서 빼지 않았습니다.</p>`+
      (d.status?go('football?tab=playback&view=status&game='+s.game+'&hz='+s.hz+'&kind='+s.kind,'경기 재개의 영향 확인'):''))+
    panel('원자료의 이동량이 큰 순서',
      table('원자료 급변의 프레임 번호',['경기','시각','대상','앞 프레임','뒤 프레임','이동','같은 팀 교차','다른 팀 교차'],
        list.map(r=>[esc(d.teams[r.key]),virtualTime(r.half,r.second),virtualPlayer(r),String(r.frame-1),String(r.frame),virtualM(r.step),
          r.kind==='person'?yn(r.same,'있음','없음'):'—',r.kind==='person'?yn(r.other,'있음','없음'):'—']))+
      `<p>최대 16건입니다. 시각은 각 하프 시작부터 셉니다. 선수의 이전과 다음 위치가 다른 선수의 다음과 이전 위치에 각각 0.5m 이내로 가까우면 교차로 분류합니다. 쌍의 양쪽이 각각 집계될 수 있습니다. 선수 번호가 바뀌었다고 확정할 수 없습니다.</p>`)
}
function virtualStatus(d,s,q){
  const r=q.states[s.kind].review
  const large=d.tails.filter(a=>a.kind===s.kind&&a.hz===s.hz&&virtualPeriods(a.game,s.game))
  const cases=large.filter(z=>s.state==='all'||s.state===z.state).sort((a,b)=>b.distance-a.distance)
  const pop=s.state==='all'?Object.values(r):[r[s.state]]
  const n=sum(pop,'covered')
  const z=q.shifts[s.kind]
  return virtualToolbar(d,s,['game','hz','kind','state'])+
    note('녹화 보정의 공통 비입력 시각을 다룹니다. DFL에서 직전 0.2초에 중단이 있으면 재개 직후로, 나머지 진행 시각 중 다음 0.2초에 중단이 있으면 중단 직전으로 분류했습니다. Metrica는 상태 미상입니다.')+
    cards(stat('선택한 상태에서 10m 초과',num(cases.length),num(large.length)+'건 중 · '+virtualKind[s.kind]),
      stat('평균 위치 오차',virtualM(ratio(sum(pop,'sumMM'),n*1000)),num(n)+'개 비교 위치'),
      stat('안쪽 급변 근처',num(sum(pop,'around')),'10m 초과 · 경기장 안에서 급변'),
      stat('밖을 낀 급변 근처',num(sum(pop,'boundary')),'10m 초과 · 한 끝점 이상이 밖'))+
    panel('경기 진행 상태와 표시 오차',
      table('진행 상태별 좌표 오차',['상태','기준','표시','평균 오차','25cm 이내','10m 초과','안쪽 급변','밖을 낀 급변','좌표 공백','기타'],
        Object.entries(virtualStep).map(([k,name])=>{const x=r[k];return [s.state===k?`<strong>${name}</strong>`:name,num(x.reference),num(x.covered),virtualCM(x.mae),pct(x.within,2),num(x.over10),num(x.around),num(x.boundary),num(x.missing),num(x.other)]}))+
      `<p>10m 초과 오차마다 같은 번호의 주변을 확인했습니다. 안쪽 급변, 밖을 낀 급변, 원래 위치 공백, 기타 순서로 한 번만 셉니다. 시간상 겹친다는 사실만 확인할 수 있습니다. 전체 구간을 합친 오차에는 모든 값이 포함됩니다.</p>`+
      table('안쪽 급변 원본의 진행 상태',['원본 급변','진행 유지','중단에서 재개','중단 진입','중단 유지','미상'],[[num(z.shifts),num(z.live),num(z.start),num(z.end),num(z.stop),num(z.unknown)]])+
      `<p>이 표는 원본 25Hz의 연속 위치가 급변한 곳을 전부 셉니다. 입력한 시각도 포함되며 오차 10m 문턱을 쓰지 않습니다.</p>`)+
    panel('녹화 보정에서 10m 넘게 어긋난 시각',
       table('10m 초과 위치 오차의 원본 프레임',['경기','시각','대상','프레임','거리 오차','상태','주변 원자료'],
        cases.slice(0,20).map(a=>[esc(d.teams[a.game]),virtualTime(a.half,a.second),virtualPlayer(a),String(a.frame),virtualM(a.distance),virtualStep[a.state],virtualOutside[a.setting]]))+
       `<p>큰 순서대로 최대 20건을 표시합니다. 한 동작이 여러 시각에 걸쳐 이어질 수 있습니다. 전체 시각은 출처 화면에서 ‘재생 · 10m 초과 오차의 시각’ 표를 받으면 확인할 수 있습니다.</p>`)
}


function virtualClock(d,s,q){
  const fix=q.corrected[s.kind],z=q.clock,b=d.series[s.game]
  const cells=Object.values(b).flatMap(r=>['linear','fixed','review','straight'].map(k=>{const x=r.placement[s.kind].common[k]
    return [r.hz+'Hz',virtualArm[k],num(x.reference),num(x.covered),virtualCM(x.mae),share(x.at25,x.reference,2),num(x.beyond)]}))
  return virtualToolbar(d,s,['game','hz','kind'])+
    note('10Hz 입력은 25Hz 원본에서 80ms와 120ms 간격을 번갈아 가질 수 있습니다. 똑같이 120ms인 간격도 소수 뺄셈에 따라 문턱보다 아주 크게 계산될 수 있습니다. 기본 보간에서 이 비교만 0.00000001초 여유를 둔 사본과 비교했습니다.',true)+
    cards(stat('120ms 간격',num(z.border),num(z.edges)+'개 입력 간격 중'),
      stat('문턱에서 제외',num(z.rejected),num(z.missed)+'개 중간 시각 영향'),
      stat('달라진 비교 위치',num(fix.n),virtualKind[s.kind]+' · 0.01mm 이상 차이'),
      stat('더 가까워짐',num(fix.nearer),num(fix.farther)+'건 멀어짐 · '+num(fix.equal)+'건 동률'))+
    panel('시간 문턱 한 곳을 바꾼 결과',
      table('경계 처리와 기본 보간',['입력','표시 방식','공통 기준 수','표시 수','평균 오차','25cm 이내','2m 초과'],cells)+
      `<p>위 표는 두 조건 모두에 입력하지 않은 위치 전체입니다. 달라진 ${num(fix.n)}개 위치만 보면 기본 보간의 평균 오차는 ${virtualM(fix.right)}, 경계 실험에서는 ${virtualM(fix.left)}입니다. 1mm 이내의 차이는 동률입니다. 해당 위치가 없으면 평균을 계산하지 않습니다.</p>`)+
    panel('입력 시간과 되감기 검사',
      table('기본 시각의 간격',['입력','25Hz 원본','입력 수','비입력','공통 비입력','120ms','제외','탐색 대조'],
        Object.values(b).map(({hz,clock:t})=>[hz+'Hz',num(t.frames),num(t.input),num(t.between),num(t.common),num(t.border),num(t.rejected),num(t.probes)]))+
      `<p>5Hz에서는 문턱이 240ms입니다. Metrica 후반의 첫 간격은 120ms여서 이 길이의 표본 수에는 들어가지만 거절된 적이 없습니다. 경계 실험은 위치를 계산하는 시간 비교 한 줄에만 적용했습니다. 기본 보간과 녹화 보정은 서로 다른 경로입니다. 실제 프로그램의 동작은 그대로입니다.</p>`)
}
function virtualExample(d,s){
  const e=d.cases.find(x=>x.key===s.game&&x.half===Number(s.half)),rows=e.windows[s.hz]
  const at=d.arms.indexOf(s.method)
  const distances=rows.map(t=>t.errors[at]?Math.hypot(...t.errors[at]):null)
  const marks=distances.filter(Number.isFinite)
  const limit=Math.max(250,...marks)
  const top=Math.ceil(limit/250)*250
  const X=i=>43+23*i
  const Y=v=>172-137*v/top
  const graph=rows.map((u,i)=>{
    const mm=distances[i],x=X(i),y=Y(mm)
    const bar=u.observed?`<path d="M${x} 179v7" stroke="#996832" stroke-width="3"/>`:''
    const seg=i&&Number.isFinite(distances[i-1])&&Number.isFinite(mm)?`<path d="M${X(i-1)},${Y(distances[i-1])} L${x},${y}" stroke="#086754" stroke-width="2.5" fill="none"/>`:''
    return bar+seg+(Number.isFinite(mm)?`<circle cx="${x}" cy="${y}" r="3.4" fill="${u.observed?'#a45215':'#086754'}"/>`:'')+
      `<rect data-virtual-index="${i}" x="${x-11}" y="16" width="22" height="175" fill="transparent" style="cursor:pointer"/>`
  }).join('')
  const controls=`<div class="virtual-plot"><svg viewBox="0 0 626 222" role="img" aria-label="앞뒤 480밀리초의 공 위치 오차">
    <text x="43" y="17">거리 오차 · m</text><text x="595" y="17" text-anchor="end">갈색 눈금 · 입력한 시각</text>
    ${[0,.5,1].map(f=>`<path d="M43,${Y(f*top)}H595" stroke="#c8dad4"/><text x="34" y="${Y(f*top)+4}" text-anchor="end">${fmt(f*top/1000,2)}</text>`).join('')}
    <path stroke="#875826" stroke-dasharray="4 4" d="M319 30V175"/>
    <rect id="virtual-marker" y="25" x="308" width="22" height="162" fill="#086754" opacity=".14"/>
    ${graph}<text x="43" y="208">−480ms</text><text x="319" y="208" text-anchor="middle">방향 전환</text><text x="595" y="208" text-anchor="end">+480ms</text>
    </svg></div>
    <div class="virtual-controls">
      <button id="virtual-prev" aria-label="40밀리초 이전">−40</button>
      <input id="virtual-tick" aria-label="방향 전환 앞뒤 25개 시각" type="range" min="-12" max="12" step="1" value="${s.tick}">
      <button id="virtual-next" aria-label="40밀리초 이후">+40</button>
      <button id="virtual-center">전환 시각</button>
    </div><div id="virtual-reading" aria-live="polite"></div>`
  return virtualToolbar(d,s,['game','half','hz','method'],{game:['경기',d.teams]})+
    note(`공통 비입력 시각 중 전후 0.12초의 방향 차이가 가장 큰 사례입니다. 각 구간에서 30cm 이상 이동한 순간만 골랐습니다. 원래 좌표의 급변도 포함되므로 전체 재생 품질은 위치 오차 표와 함께 보세요.`)+
    panel(esc(d.teams[s.game])+' · '+virtualTime(s.half,e.time)+' · '+fmt(e.angle,1)+'°',controls,
      virtualArm[s.method]+'의 표시 위치와 원래 공 위치의 차이입니다. 각 하프 시작을 0으로 셉니다.')+
    panel('이 장면의 입력과 표시',`<div id="virtual-table"></div>`+
      `<p>차이는 같은 시각의 원래 공이 원점입니다. x와 y는 경기장 기준 미터입니다. 이 표에는 선수가 어느 쪽으로 공격하는지, 공중에 얼마나 떠 있는지는 나타나지 않습니다. 반올림 때문에 전체 표와 최대 1mm 차이가 날 수 있습니다.</p>`)
}


function virtualReadout(d,s,i){
  const e=d.cases.find(r=>r.key===s.game&&r.half===Number(s.half))
  const x=e.windows[s.hz][i]
  const delta=k=>x.errors[d.arms.indexOf(k)]
  const error=k=>delta(k)?Math.hypot(...delta(k))/1000:null
  const rows=virtualMethods.map(k=>{
    const u=delta(k)
    return [virtualName(k,s),virtualM(error(k)),u?virtualM(u[0]/1000):'—',u?virtualM(u[1]/1000):'—']
  })
  const ms=(i-12)*40
  s.tick=i-12
  $('#virtual-tick').value=String(s.tick)
  $('#virtual-tick').setAttribute('aria-valuetext',ms+'밀리초')
  $('#virtual-marker').setAttribute('x',String(32+23*i))
  $('#virtual-prev').disabled=i===0
  $('#virtual-next').disabled=i===24
  $('#virtual-reading').innerHTML=cards(stat('선택한 시각',virtualMS(ms),virtualTime(s.half,e.time+ms/1000)),
    stat('재생 함수의 입력',x.observed?'포함':'제외',s.hz+'Hz 표본'),stat('기준 위치',x.inside?'있음':'없음','25Hz 경기장 안쪽'),
    stat('공 위치 오차',virtualCM(error(s.method)),virtualArm[s.method]))
  $('#virtual-table').innerHTML=table('선택한 시각의 방향 전환 오차',['표시 방식','오차 거리','가로 차이','세로 차이'],rows)
}
function bindVirtual(params){
  const d=F.replay
  const accept=(map,k,alt)=>Object.hasOwn(map,params.get(k))?params.get(k):alt
  const s={view:accept(virtualAvailable(d),'view','position'),game:accept(virtualSelection(d),'game','all'),
    method:accept(virtualArm,'method','review'),hz:params.get('hz')==='5'?'5':'10',
    scope:accept(virtualZones,'scope','common'),kind:accept(virtualKind,'kind','ball'),
    wait:accept(virtualWait,'wait','bound'),state:accept(virtualStep,'state','all'),half:params.get('half')==='2'?'2':'1',
    level:accept(virtualHeight,'level','high'),tick:/^-?(?:[0-9]|1[0-2])$/.test(params.get('tick'))?Number(params.get('tick')):0}
  const views={position:virtualPosition,activity:virtualActivity,clock:virtualClock,status:virtualStatus,
    height:virtualHeightTest,proximity:virtualNear,example:virtualExample,source:virtualSource,follow:virtualFollow}
  const root=$('#virtual-body')
  function show(){
    if(s.view==='example'&&!Object.hasOwn(d.teams,s.game))s.game=d.cases.find(e=>virtualPeriods(e.key,s.game)).key
    const q=d.series[s.game][s.hz]
    if((s.view==='source'&&!Object.hasOwn(q.outer[s.kind],s.scope))||(s.view==='proximity'&&!Object.hasOwn(q.nearby,s.scope)))s.scope='common'
    $$('[data-virtual]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.virtual===s.view)))
    root.innerHTML=views[s.view](d,s,q)
    root.querySelectorAll('select').forEach(el=>{
      el.onchange=()=>{
        s[el.id.slice(8)]=el.value
        show()
        $('#'+el.id)?.focus({preventScroll:true})
      }
    })
    if(s.view==='example'){
      const slide=i=>virtualReadout(d,s,Math.max(0,Math.min(i,24)))
      $('#virtual-prev').onclick=()=>slide(s.tick+11)
      $('#virtual-next').onclick=()=>slide(s.tick+13)
      $('#virtual-center').onclick=()=>slide(12)
      $('#virtual-tick').oninput=e=>slide(Number(e.target.value)+12)
      $$('[data-virtual-index]').forEach(el=>el.onclick=()=>slide(Number(el.dataset.virtualIndex)))
      slide(s.tick+12)
    }
  }
  $$('[data-virtual]').forEach(el=>el.onclick=()=>{s.view=el.dataset.virtual;show()})
  show()
}

