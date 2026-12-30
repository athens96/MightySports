const acbCategory={
 both:'양쪽 모두 수비 교환',retained:'앱은 교환 · 담당 유지',missed:'공급사만 교환',
 no:'양쪽 모두 스크린만',uncertain:'앱만 교환 · 배치 추가 확인',moved:'동료가 이동해 후보 종료',
 moving:'스크리너 정지 조건 미충족'
}
const acbTypes={pass:'패스',screen:'온볼 스크린',switch:'수비 교환',drive:'페인트존 진입과 돌파'}
const acbViews={full25:'25Hz · 전체',seen25:'25Hz · 선수 감지',full10:'10Hz · 전체',seen10:'10Hz · 선수 감지'}
const acbMatchup={same:'기존 담당 유지',swapped:'두 수비의 담당 교환',unknown:'두 배정 확인 불가',other:'다른 수비 조합'}
const acbRoles=['공 운반자','스크리너','기존 온볼 수비','기존 스크리너 수비']
const acbCover={switch:'스위치',soft:'소프트',show:'쇼',ice:'아이스',none:'없음',blitz:'블리츠',over:'오버',under:'언더'}

function acbCourt(c,j,assignments,trail) {
  const frame=c.frames[j]
  const at=(p)=>p.slice(0,2).map(k=>k/100)
  const line=(x,y,s)=>`<line x1="${x[0]}" y1="${x[1]}" x2="${y[0]}" y2="${y[1]}" ${s}/>`
  const hoop=`<rect x="0" y="5.05" width="5.8" height="4.9" fill="#efd3b2"/>
    <circle cx="5.8" cy="7.5" r="1.8"/>
    <path d="M0 .9 H2.99 A6.75 6.75 0 0 1 2.99 14.1 H0"/>
    <path d="M1.2 6.6 V8.4 M1.2 6.2 H1.575 A1.3 1.3 0 0 1 1.575 8.8 H1.2"/>
    <circle cx="1.575" cy="7.5" r=".226" fill="#d9854c" stroke="#734b2a"/>`
  let out=`<svg role="img" viewBox="-1.6 -1.2 31.2 17.4" aria-label="공격 ${c.direction>0?'오른쪽':'왼쪽'} · 원본 프레임 ${c.frame0+j}" xmlns="http://www.w3.org/2000/svg">
    <rect x="-1.6" y="-1.2" width="31.2" height="17.4" fill="#be9974"/>
    <rect width="28" height="15" fill="#f7e7cc"/>
    ${Array.from({length:14},(_,i)=>`<rect x="${2*i}" width="1" height="15" fill="#ebcfab" opacity=".28"/>`).join('')}
    <g fill="none" stroke="#ae865e" stroke-width=".052"><rect width="28" height="15"/>
    <path d="M14 0 V15"/><circle cx="14" cy="7.5" r="1.8"/>${hoop}<g transform="translate(28 0) scale(-1 1)">${hoop}</g></g>
    <g transform="translate(14 -.58) scale(${c.direction} 1)" fill="none" stroke="#563618" stroke-width=".115">
    <path d="M-2.2 0 H2.2 L1.82 -.26 M2.2 0 L1.82 .26"/></g>`
  if(trail)for(let n=0;n<4;n++){
    const points=c.frames.slice(Math.max(0,j-15),j+1).map(v=>at(v.players[n]).join(',')).join(' ')
    out+=`<polyline points="${points}" fill="none" stroke="${n<2?'#0b7363':'#b94023'}" stroke-linecap="round" stroke-width=".11" opacity=".75"/>`
  }
  if(assignments)for(const [n,r]of frame.guards.entries())if(Number.isInteger(r))
    out+=line(at(frame.players[n]),at(frame.players[r]),'stroke="#583992" stroke-width=".078" stroke-dasharray=".13 .08"')
  for(const i of [4,5,6,7,8,9,3,2,1,0]){
    const q=c.actors[i],p=frame.players[i],[x,y]=at(p)
    const main=i<4
    const r=main?.45:.36
    const ink=q.side===c.offense?'#006053':'#a73519'
    out+=`<g transform="translate(${x} ${y})" data-acb-player="${i}" opacity="${main?1:.76}">
    <title>${esc(acbRoles[i]||(q.side===c.offense?'공격':'수비'))} ${esc(q.number)}번 · ${p[2]?'감지':'추정'}</title>
    ${frame.control===i?`<circle r=".63" fill="none" stroke="#0e2544" stroke-width=".083"/>`:''}
    <circle r="${r}" stroke="${p[2]?'#fff':'#372820'}" stroke-width=".069" ${p[2]?'':'stroke-dasharray=".14 .1"'} fill="${ink}"/>
    <text fill="#fff" font-weight="730" text-anchor="middle" font-size="${main?.43:.36}" y=".15">${esc(q.number)}</text></g>`
  }
  const [bx,by]=at(frame.ball)
  return out+`<g transform="translate(${bx} ${by})"><title>공 추정 위치</title><circle r=".205" stroke="white" stroke-width=".15" fill="none"/><circle r=".206" fill="#ffbf29" stroke="#5a320c" stroke-width=".069"/></g></svg>`
}

function acbShell(data){
  return panel('수비가 마크 상대를 바꿨을까',
    `<div class="toolbar">${select('acb-scene','비교 장면',data.examples.map((q,i)=>[i,acbCategory[q.category]]),0,true)}
    ${select('acb-speed','속도',[[.25,'0.25배'],[.5,'0.5배'],[1,'1배']],.5)}</div>
    <div id="acb-clip"></div>`,
    '유형별로 경기 번호와 원본 시각이 가장 앞선 예시입니다. 공격은 녹색, 수비는 주황, 금색 점은 추정된 공입니다. 25Hz 위치 표본을 그대로 넘깁니다.','acb-demo')
}

function acbShow(c){
  pause()
  const root=$('#acb-clip'),y=c.choice
  const shirt=n=>Number.isInteger(n)?esc(c.actors[n].number)+'번':'—'
  const club=c.offense==='A'?c.home:c.away
  const tag=`${esc(c.home)} · ${esc(c.away)}`
  const steps=[['후보',y.start],['공급사 기준',c.anchor],['앱 스크린',y.fired],['앱 교환',y.switch],['후보 종료',y.marked?null:y.last]]
      .filter(([,t])=>Number.isInteger(t)&&t>=c.frame0&&t<c.frame0+c.frames.length).sort((a,b)=>a[1]-b[1])
  root.innerHTML=`<div class="line"><strong>${tag}</strong>${badge('참고 시점 · '+(c.period===5?'연장':c.period+'쿼터')+' '+clock(c.remaining,1))}</div>
    <div class="grid split"><div class="acb-film">
    <div id="acb-svg"></div>
    <div class="controls acb-buttons"><button id="run" aria-pressed="false">재생</button><button id="acb-back" aria-label="한 프레임 전">이전</button>
    <input id="acb-index" type="range" min="0" max="${c.frames.length-1}" step="1" value="${c.index}" aria-label="농구 원본 시각">
    <button id="acb-next" aria-label="한 프레임 뒤">다음</button></div>
    <div class="controls">${steps.map(([v,t])=>`<button data-acb-go="${t-c.frame0}">${v}</button>`).join('')}</div>
    <div class="controls"><label><input id="acb-mark" type="checkbox" checked>공급사 수비 배정</label>
    <label><input id="acb-path" type="checkbox" checked>직전 0.6초 이동</label></div>
    <small>실선 원은 직접 감지, 점선 원은 추정 위치입니다. 남색 테두리는 앱에서 제어를 확인한 선수, 보라색 점선은 공급사가 기록한 담당 관계입니다.</small>
    </div><div class="acb-state">
    <strong>${esc(club)} 공격 ${c.direction>0?'→':'←'}</strong><p class="small">${esc(c.ref)} · 공급사 판정은 ${acbCover[c.handlerCover]} / ${acbCover[c.bigCover]}</p>
    <div id="acb-tick"></div><div id="acb-roles"></div>
    <div class="note" id="acb-status"></div></div></div>`
  let j=c.index
  const seek=(v,stop=true)=>{
    if(stop)pause()
    j=Math.max(0,Math.min(c.frames.length-1,v))
    const f=c.frames[j],tick=c.frame0+j,s=(tick-c.anchor)/25
    $('#acb-index').value=String(j)
    $('#acb-back').disabled=j===0
    $('#acb-next').disabled=j===c.frames.length-1
    $('#acb-svg').innerHTML=acbCourt(c,j,$('#acb-mark').checked,$('#acb-path').checked)
    $('#acb-tick').innerHTML=`<strong>${s>0?'+':''}${fmt(s,2)}초</strong> · 프레임 ${num(tick)} <br><small>${acbMatchup[f.matchup]} · 제어 ${shirt(f.control)}</small>`
    $('#acb-roles').innerHTML=table('농구 스크린의 두 공격 선수와 담당 수비',['공격 선수','직전 수비','현재 담당'],
        [0,1].map(i=>[acbRoles[i]+' '+shirt(i),shirt(i+2),shirt(f.guards[i])]),'')
    let state='해당 스크린 후보 없음'
    if(Number.isInteger(y.start)&&tick>=y.start)state='앱이 후보를 관찰 중'
    if(Number.isInteger(y.last)&&tick>=y.last&&!y.marked)state=y.end==='moved'?'동료가 1.12m 넘게 이동해 후보 종료':'후보 종료'
    if(Number.isInteger(y.fired)&&tick>=y.fired)state='앱이 스크린 확인'
    if(Number.isInteger(y.switch)&&tick>=y.switch)state='앱이 운반자 수비 교환 표시 · '+shirt(c.oldGuard)+' → '+shirt(c.newGuard)
    $('#acb-status').textContent=state
  }
  seek(j)
  $('#run').onclick=()=>{
    if(playTimer){pause();return}
    if(j+1===c.frames.length)seek(0)
    $('#run').textContent='멈춤'
    $('#run').setAttribute('aria-pressed','true')
    playTimer=setInterval(()=>{seek(j+1,false);if(j+1===c.frames.length)pause()},40/Number($('#acb-speed').value))
  }
  $('#acb-speed').onchange=pause
  $('#acb-index').oninput=e=>seek(Number(e.target.value))
  $('#acb-next').onclick=()=>seek(j+1)
  $('#acb-back').onclick=()=>seek(j-1)
  $('#acb-mark').onchange=$('#acb-path').onchange=()=>seek(j,false)
  for(const btn of $$('[data-acb-go]'))btn.onclick=()=>seek(Number(btn.dataset.acbGo))
}

function acbTrace(a){
  const t=a.trace,u=t.coverage,d=t.different
  const source=a.cells.full25.totals.base,s=source.screen
  const steps=['같은 운반자 제어','수비 1.75m 이내','동료 거리 조건','동료와 수비 근접','동료 이동 0.52m 이하','앱 후보로 저장','스크린으로 표시','시각·선수 일대일 연결']
  const stage=i=>t.stages[i].n
  return panel('온볼 스크린은 어느 단계에서 줄었나',
    `<div class="grid"><div>${bars(t.stages.map(({n},i)=>[steps[i],ratio(n,s.ref),num(n)+'건 · 이 단계에서 '+num((i?stage(i-1):s.ref)-n)+'건 제외']))}</div>
     <div><p>공급사 스크린 ${num(s.ref)}건 중 ${num(stage(5))}건에서 같은 운반자와 스크리너가 앱의 후보가 됐습니다. 이 중 ${num(stage(5)-stage(6))}건은 스크린으로 이어지지 않았습니다.</p>
      ${table('스크린 후보가 사라질 때 마지막 조건',['종료 조건','건수'],[['동료가 1.12m 넘게 이동',num(t.end.moved)],['제어 선수 변경',num(t.end.newControl)],['확인 시간 1.44초 경과',num(t.end.window)],['제어 공백 또는 시간 초과',num(t.end.expired)]])}
      <p>후보가 여러 번이면 공급사 시각에 가장 가까운 시작을 봤습니다. 순서에 따른 누적 건수입니다. 조건 하나를 풀면 그만큼 늘어난다고 해석할 수 없습니다.</p>
      ${details('대조 범위와 재현성',`<p>공급사 시각의 2.04초 전부터 0.6초 뒤까지, 각 단계를 동시에 만족하는 표본을 찾았습니다. 시작 후 확인 가능한 최대 시간이 1.44초라서입니다. 동료 거리 조건은 운반자와 0.5~2.05m, 동료와 수비 근접은 1.45m 이내, 이동량은 0.26~0.44초 전과 비교했습니다.</p>
      <p>원래 재생 결과와 후보 기록을 더한 재생에서 제어 ${num(u.ticks)}개와 전술·전달 등 출력 ${num(u.events)}건의 순서, 선수 및 시각이 동일했습니다. 앱이 전체 구간에서 시작한 후보는 ${num(u.trials)}건입니다.</p>`)}
    </div></div>`,
    '25Hz 전체 좌표에서 확인했습니다. 공을 가지지 않은 선수끼리의 스크린은 따로 표시된 자료라 여기서 제외합니다.')+
  panel('가까운 수비수와 실제 담당의 차이',
    note(`앱과 공급사에 연결된 ${num(s.tp)}개 스크린에서 앱은 ${num(source.conditional.pred)}건, 공급사는 ${num(source.conditional.ref)}건을 교환으로 표시했습니다. 공통으로 교환이 표시된 건 ${num(source.switch.tp)}건입니다.`)+
    table('수비 교환과 매치업의 시차',['앱이 교환으로 표시','건수','직전 두 수비 ID 일치','즉시 교환 배정','0.52초 뒤 교환 배정','두 시점 모두 기존 담당','0.52초 뒤 배정 불명'],
      [['공급사도 교환',t.aligned],['공급사는 다른 수비',d]].map(([v,q])=>[
        v,num(q.n),num(q.both),num(q.at_swapped||0),num(q.after_swapped||0),num(q.sameTwice),num(q.after_unknown||0)]))+
    `<p>앱에서만 교환으로 본 ${num(d.n)}건 중 ${num(d.sameTwice)}건은 공급사의 별도 담당 기록에서 교환 표시 시각과 0.52초 뒤 모두 기존 수비가 유지됐습니다. 담당 변경 기록과 전술 분류는 같은 시점에 붙지 않을 수 있습니다. 앱의 나머지 교환 ${num(source.switch.pred-source.conditional.pred)}건은 해당 스크린이 연결되지 않았습니다.</p>`+
    details('교환을 더 오래 관찰하면 달라지는 점',
      table('수비 교환의 추가 관찰',['확인 기준','추가 관측 가능','공급사 일치','미연결·불일치','일치 / 출력','일치 / 기준'],
        [['현재 표시',source.switch,source.switch.pred],...a.delays.map(r=>[fmt(r.ticks/25,2)+'초 '+(r.rule==='end'?'뒤 시점':'내내'),r,r.known])]
         .map(([label,r,n])=>[label,num(n),num(r.tp),num(r.fp),pct(r.precision),pct(r.recall)]))+
      note('사후 대조입니다. 처음 표시된 두 수비수가 바뀐 상대에게 가장 가깝고 2.4m 안에 있는지 확인했습니다. 시간을 늘리면 불일치와 함께 공급사가 표시한 교환도 줄어듭니다. 제품에는 적용하지 않았습니다.',true),true))
}

function acbRates(a,key,trial){
  const cell=a.cells[key],scores=cell.totals[trial],q=cell.touch
  const label={direct:'직접 관여',handoff:'핸드오프',position:'위치',onDef:'운반자 수비',bigDef:'스크리너 수비',inbound:'패스 구분',paintEnd:'돌파 종료 시점에 페인트존 안'}
  const value={...acbCover,true:'해당',false:'그 외',middle:'중앙',wing:'측면',stepUp:'스텝업',normal:'일반',start:'스로인',unknown:'구분 없음'}
  const rows=Object.entries(acbTypes).map(([kind,name])=>[name,scores[kind]])
  const marker=trial==='base'
  return performance('공급사 이벤트와의 일치',rows)+
    note('표의 정밀도는 앱 출력 중 공급사에 연결한 비율, 재현율은 공급사 표시 중 앱에 연결한 비율입니다. 선수·팀·쿼터·역할을 맞추고 한 사건은 한 번만 연결했습니다. 두 분석은 같은 추적 자료에 의존합니다.')+
    `<p>스크린에서 앱의 확인 순간만 쓰면 ${box(scores.atConfirmation.tp,scores.screen.ref)}건입니다. 표에서는 후보 시작부터 확인까지를 썼습니다. 교환은 연결된 스크린 중 양쪽에서 교환이 표시된 경우입니다. 교환의 분모에는 연결되지 않은 스크린도 남겼습니다.</p>`+
    (marker?details('경기 단위 재표집 범위와 상황별 일치',
       table('ACB 10경기 재표집',['대상','정밀도 95% 구간','재현율 95% 구간'],Object.entries(acbTypes).map(([k,v])=>[v,range(cell.uncertainty[k].precision),range(cell.uncertainty[k].recall)]))+
       '<p>같은 자료에서 경기 10개를 복원 추출해 10,000번 계산했습니다. 팀이 여러 경기에 반복될 수 있습니다. 아래 세부 항목은 서로 겹칩니다.</p>'+
       table('상황별 일치',['동작','기준','구분','일치','공급사','비율'],cell.splits.map(r=>[acbTypes[r.kind],label[r.by],value[r.value],num(r.tp),num(r.ref),share(r.tp,r.ref)]))):'')+
    details('공 제어와 판정 기준',
     `<p>선수 제어가 확인된 ${num(q.asked)}개 표본 중 ${num(q.same)}개(${share(q.same,q.asked)})의 선수가 공급사와 같았습니다. 기준이 있는 전체 ${num(q.ref)}개 중에서는 ${share(q.same,q.ref)}입니다. 추적 좌표가 있는 시각은 ${num(q.tracked)}개였고, 추적 행 자체가 없는 ${num(q.noRow)}개도 전체에 넣었습니다.</p>
      <p>공급사 터치 시작과 끝에서 각각 0.2초 이상 떨어져 한 선수만 확인되는 시각을 썼습니다. 공 높이 0~8피트, 가장 가까운 선수 1.15m 이내, 차순위와 격차 0.25m 이상이고 선수가 2명 이상일 때 접촉 후보로 보냈습니다. 앱이 제어를 확정해야 집계합니다.</p>
      <p>패스는 성공한 전달 중 서로 다른 두 선수와 출발·수신 시점이 각각 맞아야 합니다. 드라이브는 같은 선수의 페인트존 진입 시각과 공급사의 돌파 구간을 비교했습니다. 공급사 돌파가 페인트존에서 끝나지 않을 수도 있습니다.</p>`)+
    (marker?details('10경기별 비교',table('ACB 경기별 표시',['날짜','홈','원정','쿼터','최종','패스','스크린','교환','드라이브'],a.games.map(g=>{
        const z=g.conditions[key]
        return [esc(g.date),esc(g.home),esc(g.away),num(g.periods),g.score.home.listed+'–'+g.score.away.listed,
          ...Object.keys(acbTypes).map(k=>box(z[k].tp,z[k].ref))]
    }))+ '<p>각 동작은 연결한 수 / 공급사 건수로 표시합니다. 최종 점수는 경기 목록을 사용했습니다.</p>'):'')
}

function acbPanels(a){
  const z=a.cells.full25.totals.base,t=a.stats
  return cards(stat('스페인 ACB',num(a.games.length)+'경기',num(t.frames)+'개 원본 행'),
    stat('온볼 스크린',pct(z.screen.recall),box(z.screen.tp,z.screen.ref)+'건 · 공급사 기준','warn'),
    stat('수비 교환',pct(z.switch.precision),box(z.switch.tp,z.switch.pred)+'건 · 앱 표시 기준','warn'),
    stat('패스',pct(z.pass.recall),box(z.pass.tp,z.pass.ref)+'건 · 공급사 기준'))+
    note(`2025–26 스페인 ACB · 위 요약과 재생은 25Hz 전체 좌표, ±0.6초입니다. 공 좌표 ${num(t.balls)}개 중 직접 감지 표시는 ${num(t.detectedBall)}개입니다. 선수는 ${box(t.detectedPlayers,t.players)}개가 직접 감지입니다. 공급사의 추정 위치를 포함하므로 영상만으로 전술을 찾아낸 비율과 구분해야 합니다.`,true)+
    acbShell(a)+panel('좌표와 시간 조건별 차이',
      `<div class="toolbar">${select('acb-cell','선수 좌표와 주기',Object.entries(acbViews),'full25') }
       ${select('acb-margin','표시 시각 여유',[['tight','±0.2초'],['base','±0.6초'],['loose','±1.0초']],'base')}</div>
      <div id="acb-tables"></div>`+
      details('시간·좌표·점수 검수와 출처',
       `<p>프레임 행 사이 비어 있는 번호는 ${num(t.absent)}개입니다. 경기 구간 안에서 빠진 번호는 ${num(t.absentInPeriod)}개입니다. 공급사의 원본 틱을 사용하고 공격 방향은 경기별 첫 방향 한 가지를 받아 후반부터 반대로 설정했습니다.</p>
       <p>패스 출발 당시의 양 선수 좌표는 ${box(a.positions.passCm,a.positions.passLocated)}개가 1cm 이내에서 기록과 맞습니다. 스크린 기록의 위치는 같은 회전으로 20cm 안에 ${num(a.geometry.rotate)}건, 가로축만 공격 방향에 맞추고 세로축은 원본 부호를 뒤집으면 ${box(a.geometry.invert,a.geometry.picks)}건이 맞습니다. 스크린 표의 좌표는 판정에 쓰지 않았습니다.</p>
       <p>필드 슛 ${num(a.tables.shots)}건과 자유투 ${num(a.tables.free_throws)}건의 성공 기록을 더해 ${box(a.scores,a.games.length*2)}개 팀별 점수를 재현했습니다. 영상에서 점수를 읽는 능력은 이번 비교로 측정할 수 없습니다.</p>
       <p>자료 제공 © 2026 SkillCorner. 경기를 분석한 결과와 일부 위치를 코트에 맞게 변환했습니다.</p><div class="acb-credit" lang="en">${esc(a.credit)}</div>`),
       '전체는 추정 선수를 포함합니다. 선수 감지 조건은 직접 감지된 선수만 남깁니다. 네 조건 모두 추정 공을 사용합니다.')+
     acbTrace(a)
}

function bindAcb(a) {
  const tableView=()=>{$('#acb-tables').innerHTML=acbRates(a,$('#acb-cell').value,$('#acb-margin').value)}
  const sceneView=()=>acbShow(a.examples[Number($('#acb-scene').value)])
  $('#acb-cell').onchange=$('#acb-margin').onchange=tableView
  $('#acb-scene').onchange=sceneView
  tableView()
  sceneView()
}
