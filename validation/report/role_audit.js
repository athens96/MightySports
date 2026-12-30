// Compare expert records to the existing pitch view. No individual GPS records are embedded.
const auditRoles = {
  vote:'1분간 최빈 후보',last1:'1분 평균',last3:'3분 평균',
  peer1:'다른 팀 사례 · 1분',peer3:'다른 팀 사례 · 3분',common:'훈련팀 최빈 배치',
  app:'전술판 1순위',peer:'다른 팀 사례',given:'전문가 배치 제공',published:'연구팀 계산'
}
const auditForm = f => !f || f==='-' ? '보류' : esc(f.split('').join('-'))
const auditHalf = r => (r.half===1?'전반 ':'후반 ')+r.minute+'분'
const auditShare = (a,n) => share(a,n)+' · '+box(a,n)
const auditSignal = (r,k) => !r.estimates[k]?'보류':r.estimates[k]===r.formation?'일치':'차이'
const auditGroup = {
  all:'전문가 표기 전체',ten:'필드 10명 위치 제공',listed:'앱이 지원하는 배치',both:'10명과 지원 배치',
  sensor:'원본 좌표도 있는 1경기',other:'그 외 27경기'
}
function roleDashboard(){
  const a=F.roleAudit.sensor,b=F.roleAudit.summary.groups.all
  return cards(
    stat('한 경기 · 순간 1순위',share(a.known.top,a.known.ranked),box(a.known.top,a.known.ranked)+' · 순위가 있는 시점'),
    stat('여러 계획이 동시 통과',share(a.known.multiple,a.known.ranked),box(a.known.multiple,a.known.ranked)+' · 허용 거리 8m','warn'),
    stat('28경기 · 평균 배치',share(b.arms.app.correct,b.n),box(b.arms.app.correct,b.n)+'분 · 전술판'),
    stat('다른 팀 사례 활용',share(b.arms.peer.correct,b.n),box(b.arms.peer.correct,b.n)+'분 · 실험 방식')
  )+note('K리그 한 경기의 필드 선수 13명이 착용한 센서로 94분을 재생했습니다. 28경기 비교에서는 연구팀이 정리한 구간별 평균 위치를 사용합니다. 같은 경기가 두 비교에 포함됩니다. 영상 인식과 감독의 지시는 이 검사에서 평가할 수 없습니다.')+
  `<div class="controls" role="group" aria-label="전문가 기록과 비교">
    <button data-role-page="trace">94분 다시 보기</button><button data-role-page="plan">작전 충족 조건</button>
    <button data-role-page="teams">28경기 배치</button><button data-role-page="positions">선수 역할</button>
    </div><div id="role-contents" class="stack"></div>`
}

function roleTrace(a){
  const keys=Object.keys(a.minutes)
  const jumps=a.trail.flatMap((r,i)=>{
    const prev=a.trail[i-1]
    return prev?.half===r.half&&prev.formation!==r.formation?
      [`<button data-role-jump="${i}">${auditHalf(r)} · ${auditForm(prev.formation)} → ${auditForm(r.formation)}</button>`]:[]
  })
  return panel('시간을 움직여 전술 후보 비교하기',
    `<div class="toolbar">${select('role-arm','비교 방식',keys.map(k=>[k,auditRoles[k]]),'vote')}
       <div class="controls" aria-label="기준 배치가 바뀐 분으로">${jumps.join('')}</div></div>
     <div class="role-frame">
       <div class="line"><strong id="role-now"></strong><span id="role-state"></span></div>
       <div id="role-strip"></div>
       <input type="range" min="0" max="${a.trail.length-1}" step="1" value="0" id="role-minute" aria-label="경기 경과 분"/>
       <div class="line"><div class="controls">
         <button id="role-prev" aria-label="이전 분">−1분</button>
         <button id="run" aria-pressed="false">재생</button>
         <button id="role-next" aria-label="다음 분">+1분</button>
       </div><small>초록은 일치, 주황은 차이, 회색은 보류 · 한 칸이 1분입니다.</small></div>
     </div>
     <div class="stack" id="role-focus"></div>`,
    '익명 표본 17985 · 전반 46분과 후반 48분입니다. 시각 표시는 막 끝난 1분을 뜻합니다. 쉬는 시간은 건너뜁니다.')+
    panel('배치 변경이 몇 번이나 표시됐나',
      table('같은 하프 안의 포메이션 변화',['방법','맞힌 분 / 전체','판정한 분','변경 횟수','시점 일치','시점 ±1분','전후 배치도 일치 · ±1분'],
        Object.entries(a.minutes).map(([k,r])=>[auditRoles[k],auditShare(r.correct,r.n),num(r.called),num(r.calls),
            box(r.whenExact,r.ref),box(r.whenNear,r.ref),box(r.namedNear,r.ref)]))+
      note('전문가 기준 변경은 전후반에 한 번씩입니다. 이웃한 두 분 모두 후보가 있을 때만 변경을 셌습니다. 자주 바뀌는 방법은 우연히 기준 시각과 겹칠 수 있어 전후 이름까지 맞은 횟수도 확인해야 합니다.',true)+
      `<p>최빈 후보는 600번 중 300번 이상 순위가 나와야 하고 동률이면 보류합니다. 평균 방식은 선수 열 명이 모두 경기장 안에 있는 관측을 모아 팀 중심을 맞췄습니다. 직전 1분은 300회, 직전 3분은 900회가 필요합니다. 선수 교체와 하프타임 때 창을 초기화했습니다. 다른 팀 사례는 같은 팀을 제외한 다른 경기의 평균 배치로 분류한 실험입니다.</p>`)+
    panel('구간마다 전술이 달라 보이는 이유',
      table('전문가 구간별 1순위',['구간','전문가','순위 가능','순간 1순위 일치','최빈 후보 · 분','평균 배치 · 분','다른 팀 사례 · 분'],
        a.periods.map(r=>[(r.half===1?'전반 ':'후반 ')+r.first+'–'+r.last+'분',auditForm(r.formation),
          auditShare(r.known.ranked,r.known.n),auditShare(r.known.top,r.known.ranked),
          ...['vote','last1','peer1'].map(k=>box(r.minutes[k].correct,r.minutes[k].n))])),
      '한 팀의 필드 선수 위치를 10Hz로 읽었습니다. 경기 중단과 공격·수비를 따로 구별할 공 정보가 없으며, 순간 움직임은 전문가가 기록한 기준 배치와 달라질 수 있습니다.')
}
function roleMoment(r,i,k){
  const prev=F.roleAudit.sensor.trail[i-1]
  const together=prev?.half===r.half
  const format=code=>auditForm(code)
  const pair=(before,after)=>together&&before!==after?format(before)+' → '+format(after):format(after)
  const d=r.known
  const headline=cards(
    stat('전문가 기준',format(r.formation),together&&prev.formation!==r.formation?'기준 배치 변경':'분 단위 표기'),
    stat(auditRoles[k],format(r.estimates[k]),auditSignal(r,k),auditSignal(r,k)==='차이'?'warn':''),
    stat('순간 일치',share(d.top,d.ranked),box(d.top,d.ranked)+' · 순위 있는 시점'),
    stat('여러 계획 통과',share(d.multiple,d.ranked),box(d.multiple,d.ranked)+' · 8m 기준'))
  return headline+table('선택한 1분의 판정',['비교 방법','직전 분 → 선택한 분','기준과 비교','평균에 쓴 시점'],
    Object.entries(r.estimates).map(([arm,guess])=>{
      const span=(arm.endsWith('1')?'last1':arm.endsWith('3')?'last3':null)
      return [arm===k?`<strong>${auditRoles[arm]}</strong>`:auditRoles[arm],
        pair(prev?.estimates[arm],guess),auditSignal(r,arm),span?num(r.support[span]):'—']
    }))+
    `<p>한 분 600시점 중 열 명의 좌표가 모두 있는 시점은 ${num(r.coverage.full)}회, 모두 경기장 안인 시점은 ${num(r.coverage.valid)}회입니다. 이 중 ${num(r.known.ranked)}회에 순위가 나왔습니다. 기준 배치 하나만 8m를 통과한 시점은 ${num(d.only)}회입니다.</p>`
}
function bindRoleTrace(a,params){
  const range=$('#role-minute'),arm=$('#role-arm'),run=$('#run')
  const start=Number(params.get('minute')??1)-1
  const mode=params.get('arm')
  if(Object.hasOwn(a.minutes,mode))arm.value=mode
  const end=a.trail.length-1
  function strip(){
    $('#role-strip').innerHTML=[1,2].map(h=>`<div class="role-half">
      <span>${h===1?'전반':'후반'}</span><div class="timeline">${a.trail.map((r,i)=>{
        if(r.half!==h)return ''
        const mark=auditSignal(r,arm.value)
        return `<span data-slice="${i}" title="${auditHalf(r)} · ${mark}" class="${mark==='일치'?'hit':mark==='차이'?'gap':''}"></span>`
      }).join('')}</div></div>`).join('')
    for(const el of $$('[data-slice]'))el.onclick=()=>draw(Number(el.dataset.slice))
  }
  function draw(n,stop=true) {
    if(stop)pause()
    const i=Math.min(end,Math.max(0,n))
    const r=a.trail[i],k=arm.value
    range.value=String(i)
    range.setAttribute('aria-valuetext',auditHalf(r))
    $('#role-prev').disabled=!i
    $('#role-next').disabled=i===end
    $('#role-now').textContent=auditHalf(r)+' · '+(i+1)+' / '+a.trail.length
    $('#role-state').innerHTML=badge(auditSignal(r,k),auditSignal(r,k)==='차이'?'warm':'')
    for(const cell of $$('[data-slice]'))cell.classList.toggle('here',Number(cell.dataset.slice)===i)
    $('#role-focus').innerHTML=roleMoment(r,i,k)
    if(i===end)pause()
  }
  range.oninput=()=>draw(Number(range.value))
  arm.onchange=()=>{strip();draw(Number(range.value))}
  $('#role-prev').onclick=()=>draw(Number(range.value)-1)
  $('#role-next').onclick=()=>draw(Number(range.value)+1)
  for(const btn of $$('[data-role-jump]'))btn.onclick=()=>draw(Number(btn.dataset.roleJump))
  run.onclick=()=>{
    if(playTimer){pause();return}
    if(Number(range.value)===end)draw(0)
    run.textContent='일시 정지'
    run.setAttribute('aria-pressed','true')
    playTimer=setInterval(()=>draw(Number(range.value)+1,false),900)
  }
  strip()
  draw(Number.isInteger(start)?start:0)
}


function rolePlan(a) {
  const c=a.coverage,d=a.known
  return panel('같은 장면에서 여러 계획이 통과할 때',
    note('8m는 선수 열 명을 각 자리에 한 번씩 배정한 평균 거리 한도입니다. 12개 배치를 각각 비교합니다. 1·2위 차이가 0.6m 이상이어도 다른 계획이 여럿 통과할 수 있습니다.')+
    bars([['전문가 배치 통과',d.accepted],['다른 배치도 하나 이상 통과',d.wrongAccepted],
          ['두 개 이상 동시 통과',d.multiple],['전문가 배치만 통과',d.only]].map(([k,n])=>[k,ratio(n,d.ranked),box(n,d.ranked),'',2]))+
    table('시점당 전술판의 허용 배치',['조건','순위 가능','평균 통과 수','전문가 배치 통과','여러 개 통과','전문가 배치만 통과'],
      [['순간 관측',d],['1분 평균',a.minutes.last1.plans],['3분 평균',a.minutes.last3.plans]].map(([name,r])=>
       [name,box(r.ranked,r.n),fmt(r.acceptedCount/r.ranked,2)+' / 12',auditShare(r.accepted,r.ranked),auditShare(r.multiple,r.ranked),box(r.only,r.ranked)])),
    '표본 17985 · 공격 방향 제공. 평균을 내면 움직임이 상쇄되어 선수 사이 간격이 작아질 수 있습니다.')+
    panel('후보를 결정하기까지',
      bars([['출전한 열 명의 위치 있음',c.full],['모두 경기장 안',c.valid],['폭 15m · 깊이 12m 이상',d.ranked],['8m와 1·2위 차이 통과',d.clear],['그리고 전문가 배치 일치',d.clearTop]]
       .map(([name,x])=>[name,ratio(x,c.n),box(x,c.n)]))+
      `<p>전후반은 46분과 48분입니다. 교체 선수 두 명의 좌표가 각각 15초와 28초 비었습니다. 출전 시간 중 경기장 밖으로 환산된 선수 위치 ${num(c.outside)}건도 원래대로 뒀습니다. 하프타임은 제외했습니다.</p>`)+
    panel('공격 방향을 알고 있을 때와 모를 때',
      table('공격 방향에 따른 순위',['방향','1순위 / 전체','1순위 / 순위 가능','상위 3개 포함','뚜렷한 1위 중 일치','좌우 대칭 동점'],
        [['제공',a.known],['미제공',a.unknown]].map(([k,r])=>[k,auditShare(r.top,r.n),auditShare(r.top,r.ranked),
          auditShare(r.three,r.ranked),auditShare(r.clearTop,r.clear),num(r.mirror)]))+
       `<p>골키퍼 위치를 쓰지 못하는 조건에서는 앱이 양방향을 모두 비교합니다. 방향 미제공 시 반대로 봐도 같은 배치가 동점이 될 수 있습니다. 근소한 차이와 거리 초과는 일부 겹칩니다.</p>`)+
    panel('전문가가 표시한 배치와 순간 후보',
      table('초당 10회 비교한 빈도',['기준','시점 수','1순위 분포 · 상위 4종'],
        Object.entries(a.histogram).map(([f,row])=>[auditForm(f),num(Object.values(row).reduce((s,v)=>s+v,0)),auditMistakes(row)])),
       '기준은 분마다 하나입니다. 후보가 나온 시점만 셌습니다.')
}

function auditMistakes(hist){
  return Object.entries(hist).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k,n])=>auditForm(k)+' '+num(n)).join(' · ')
}
function roleTeams(b){
  return panel('어떤 배치를 서로 혼동했나',
   table('배치별 일치',['전문가 배치','전체 분','판정한 분','전술판 1위','다른 팀 사례','전술판 후보별 분 · 상위 4종'],
    Object.entries(b.formations).map(([f,q])=>[auditForm(f),num(q.n),num(q.arms.app.called),auditShare(q.arms.app.correct,q.n),auditShare(q.arms.peer.correct,q.n),auditMistakes(q.histogram.app)]))+
   note('앱은 3-4-1-2와 4-1-3-2를 지원하지 않습니다. 두 배치도 전체 분모에 남겼습니다. 4-3-3과 4-1-4-1처럼 서 있는 위치와 등록된 역할만으로 구분하기 어려운 배치는 원 장면을 확인해야 합니다.',true),
   '28경기 18팀 · 전문가 156구간과 연구팀 152구간을 경기와 전후반, 분으로 연결했습니다. 구간 평균에는 이후 장면도 반영됩니다.')+
  panel('평균 위치를 제공했을 때의 판정',
   `<div class="toolbar">${select('role-team-group','비교할 분',Object.entries(auditGroup),'all')}</div>
    <div class="stack" id="role-group-result"></div>`+
   `<p>각 팀을 평가할 때 그 팀이 나온 자료는 사례 학습에서 제외했습니다. 다른 17팀의 선수 위치를 중심과 폭, 길이에 맞춘 뒤 팀별로 가장 가까운 예를 하나씩 찾았습니다. 서로 다른 세 팀이 고른 배치 중 다수 의견을 사용하며 동수이면 가장 가까운 예를 택합니다.</p>`,
   '연구팀 계산은 공개 논문의 결과가 재현되는지 확인하는 용도입니다. 상류 단계에서 해당 연구가 계산한 평균 위치를 썼으므로 독립적으로 수집한 새 경기에서의 성능을 알 수 없습니다.')+
  panel('같은 팀을 묶어 보면 차이가 유지되나',
   table('팀 단위 재표집 차이',['비교','전체 차이','95% 재표집 구간','앞섬','같음','뒤짐'],
    b.delta.map(r=>[auditRoles[r.lead]+' − '+auditRoles[r.other],fmt(r.change*100,1)+'%p',
      fmt(r.low*100,1)+' ~ '+fmt(r.high*100,1)+'%p',num(r.wins),num(r.ties),num(r.losses)]))+
    note('다른 팀 사례 방식은 전체에서 더 많이 맞혔지만 3-5-2에 취약했고 전술판 대비 차이의 재표집 구간에 0이 들어갑니다. 앱에 설치된 기능과 구분한 실험입니다.',true)+
    details('팀별 결과 18개',table('평가 팀별 결과',['팀','경기','분','다른 팀 수','전술판','사례','최빈 기준'],
       b.teams.map(q=>[num(q.team),num(q.matches),num(q.n),num(q.trainClubs),...['app','peer','common'].map(k=>auditShare(q.arms[k].correct,q.n))]))),
    '같은 팀의 기록 전체를 묶어 18팀을 복원 추출하는 과정을 10,000회 반복했습니다. 앞섬·같음·뒤짐은 팀 수입니다.')
}
function roleGrouping(data){
  return table('전체 또는 부분집합에서 배치 일치',['방법','경기','판정 / 분','일치 수','전체 중','판정 중'],
    ['app','peer','common','published'].map(k=>{
      const r=data.arms[k]
      return [auditRoles[k],num(data.matches),box(r.called,r.n),num(r.correct),share(r.correct,r.n),share(r.correct,r.called)]
    }))
}

function rolePositions(a,b){
  const methods=['app','given','peer','published']
  return panel('위치와 역할을 얼마나 연결할 수 있나',
    note('전술판은 선수와 자리를 연결합니다. 아래 역할 이름은 그 자리에 평가용으로 붙인 표기입니다. 등번호 인식이나 실제 선수의 이름을 맞히는 평가는 포함하지 않았습니다.')+
    table('전문가 역할과 일치한 선수·분',['조건','역할 출력','같은 분·번호','일치 / 전체 기준','번호 대응 중 일치'],
      methods.map(k=>{
        const q=b.groups.all.roles[k]
        return [auditRoles[k],num(q.calls),num(q.paired),auditShare(q.hit,q.ref),share(q.hit,q.paired)]
      }))+
     `<p>전문가의 빈 역할과 골키퍼를 제외해 26,753 선수·분을 얻었습니다. 논문은 계산된 역할 26,652건 중 23,051건이 맞았다고 보고합니다. 양쪽에 같은 시간과 등번호가 있는 26,605건만 따로 확인했습니다. 전문가가 알려준 배치를 사용하는 조건은 가능한 역할 배정의 참고치입니다.</p>`,
     '28경기 오프라인 구간 평균 · 전문가 배치와 대응하는 5종에서만 전술판 자리에 이름을 붙였습니다.')+
    panel('어떤 자리에서 차이가 커졌나',
      table('역할별 기준과 일치한 선수·분',['위치','기준','전술판','배치 제공','다른 팀 사례','연구팀 계산'],
        Object.entries(b.detail.app).map(([pos,q])=>[esc(pos),num(q.n),...methods.map(k=>auditShare(b.detail[k][pos].hit,q.n))]))+
      `<p>표기 앞의 L·R·C는 좌·우·중앙입니다. B는 수비수, WB는 윙백, DM·CM·AM은 수비형·중앙·공격형 미드필더, LM·RM은 측면 미드필더, CF는 중앙 공격수입니다.</p>`)+
    panel('원본 센서 한 경기에서의 선수·분',
       table('최근 평균 위치로 연결한 역할',['조건','일치 수','역할 출력','일치 / 전체 기준'],
         ['last1','last3','peer1','peer3'].map(k=>{
           const q=a.minutes[k].positions
           return [auditRoles[k],num(q.hit),num(q.calls),auditShare(q.hit,q.ref)]
         })),
       '94분 × 필드 선수 10명입니다. 구간 평균을 미리 받지 않고 해당 분 말까지의 자료만 사용했습니다.')
}
function bindRoleAudit(params){
  const {sensor:a,summary:b}=F.roleAudit
  const buttons=$$('[data-role-page]')
  const el=$('#role-contents')
  function show(key){
    pause()
    for(const btn of buttons)btn.setAttribute('aria-pressed',String(btn.dataset.rolePage===key))
    if(key==='trace'){
      el.innerHTML=roleTrace(a)
      bindRoleTrace(a,params)
    }else if(key==='teams'){
      el.innerHTML=roleTeams(b)
      const list=$('#role-team-group')
      const refresh=()=>{ $('#role-group-result').innerHTML=roleGrouping(b.groups[list.value]) }
      list.onchange=refresh
      refresh()
    }else if(key==='positions'){
      el.innerHTML=rolePositions(a,b)
    }else{
      el.innerHTML=rolePlan(a)
    }
  }
  for(const btn of buttons)btn.onclick=()=>show(btn.dataset.rolePage)
  show(buttons.find(btn=>btn.dataset.rolePage===params.get('view'))?.dataset.rolePage||'trace')
}

