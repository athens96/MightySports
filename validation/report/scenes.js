const caseNames=['좁게 보인 수비','뒤에 남은 수비','10명 확인','차단 구간 · 실패','차단 구간 · 성공','동시 압박','지원 수비 차이','공 회수자 차이']
const colors={H:'#8bf1cf',A:'#ffb889'}
function span(c,rows,estimated) {
  if(!c.plan)return null
  const points=rows.filter(([id,x,y,seen])=>id&&(seen||estimated)&&c.players[id].side===c.plan.team&&!c.players[id].keeper&&x>=0&&x<=105&&y>=0&&y<=68)
  const xs=points.map(v=>v[1]),min=Math.min(...xs),max=Math.max(...xs)
  const ok=points.length>1
  return {lo:ok?min:null,hi:ok?max:null,n:points.length,depth:ok?max-min:null}
}
function markings(){
  const end=`<path d="M0 13.84h16.5v40.32H0M0 24.84h5.5v18.32H0M0 30.34h-1.8v7.32H0M16.5 26.69A9.15 9.15 0 0 1 16.5 41.31M1 0A1 1 0 0 1 0 1M1 68A1 1 0 0 0 0 67"/><circle cx="11" cy="34" r=".32" fill="#acc9b9"/>`
  return `<rect x="-4" y="-4" width="113" height="76" fill="#093936"/><rect width="105" height="68" fill="#125045"/>
    ${Array.from({length:6},(_,i)=>`<rect x="${i*17.5}" width="8.75" height="68" fill="#6f9c7e" opacity=".085"/>`).join('')}
    <g class="rink"><rect width="105" height="68"/><path d="M52.5 0V68" />
       <circle cx="52.5" cy="34" r="9.15"/><circle cx="52.5" cy="34" r=".38" fill="#acc9b9"/>
       ${end}<g transform="translate(105 0) scale(-1 1)">${end}</g></g>`
}
const lines=markings()
function laneGraphic(c,rows) {
  const a=rows.find(p=>p[0]===c.lane.carrier)
  const paths=[[c.lane.other,'#96d6ff',true],[c.lane.target,'#ffda74',false]]
  return paths.map(([l,color,dashed])=>{
    const b=rows.find(p=>p[0]===l.track)
    if(!a||!b)return ''
    const angle=Math.atan2(b[2]-a[2],b[1]-a[1])*180/Math.PI
    const d= Math.hypot(b[1]-a[1],b[2]-a[2])
    return `<g transform="translate(${a[1]} ${a[2]}) rotate(${angle})"><path d="M2 0H${d-2}" stroke="${color}" stroke-width=".55" ${dashed?'stroke-dasharray="1.1 .8"':''}/><path d="M${d-2.2} 0l-1.85 -.95v1.9z" fill="${color}"/></g>`
  }).join('')
}
const engagementType={pressure:'개인 압박',pressing:'연쇄 압박',counter_press:'역압박',recovery_press:'복귀 압박',other:'기타 관여'}
const pressureColors=['#ffdf74','#96d6ff']
function pressureGraphic(c,index,estimated){
  return c.press.actions.map((role,i)=>{
    const color=pressureColors[i]
    const points=[]
    for(let k=Math.max(0,index-10);k<=index;k++){
      const d=c.frames[k].find(v=>v[0]===role.player&&(estimated||v[3]))
      if(!d){points.length=0; continue}
      points.push([d[1],d[2]])
    }
    const now=points.at(-1)
    if(!now)return ''
    const trace=points.length>1?`<polyline data-approach="${i}" points="${points.map(p=>p.join(',')).join(' ')}" fill="none" opacity=".9" stroke="${color}" stroke-linecap="round" stroke-linejoin="round" stroke-width=".55" />`:''
    if(index!==c.index)return trace
    const a=c.frames[index].find(v=>v[0]===role.carrier)
    return trace+`<path d="M${now[0]} ${now[1]}L${a[1]} ${a[2]}" stroke="${color}" stroke-width=".42" stroke-dasharray=".8 .5"/>`
  }).join('')
}
function pitch(c,index,estimated,shirts=true,decor=''){
  const sample=c.frames[index]
  const gt=span(c,sample,estimated)
  let overlay=''
  if(gt?.depth!=null){
    const lineColor=gt.depth>c.plan.limit?'#ffd19a':'#99f5bc'
    overlay=`<rect x="${gt.lo}" y="0" width="${gt.depth}" height="68" fill="${lineColor}" opacity=".08"/>
      <path d="M${gt.lo} 0V68M${gt.hi} 0V68" fill="none" stroke="${lineColor}" stroke-width=".35" stroke-dasharray="1.2 .7"/>
      <path d="M${gt.lo} 2V4M${gt.lo} 3H${gt.hi}M${gt.hi} 2V4" stroke="${lineColor}" stroke-width=".4"/>
      <g transform="translate(${(gt.lo+gt.hi)/2} 3.3)"><rect x="-5.3" y="-1.75" width="10.6" height="3.5" rx=".85" fill="#122b29"/><text class="hint" fill="${lineColor}">${fmt(gt.depth,1)}m</text></g>`
  }else if(c.lane&&index===c.index){
    overlay=laneGraphic(c,sample)
  }else if(c.press){
    overlay=pressureGraphic(c,index,estimated)
  }
  let ball=''
  const players=sample.filter(v=>v[3]||estimated).sort((a,b)=>a[3]-b[3]).map(([id,x,y,seen])=>{
    if(!id){
      ball=`<g data-pitch-id="${id}" transform="translate(${x} ${y})"><circle class="ball${seen?'':' ghost'}" r=".88" stroke-width=".29"/><circle r=".25" fill="#0c3a39"/><title>공 ${seen?'감지':'추정'}</title></g>`
      return ''
    }
    const pressRole=c.press?.actions.findIndex(a=>id===a.player)??-1
    const p=c.players[id],highlight=index===c.index&&(c.lane?.carrier===id||c.plan?.owner===id||c.press?.actions[0].carrier===id)
    const near=pressRole>=0||index===c.index&&c.lane&&(c.lane.target.track===id||c.lane.other.track===id)
    const color=colors[p.side],stroke=seen?'#092928':color
    const fill=seen?color:'#13463e'
    const outer=highlight?'#fff':pressRole>=0?pressureColors[pressRole]:c.lane?.target?.track===id?'#ffda74':'#96d6ff'
    const shape=p.keeper?'<rect x="-1.64" y="-1.64" width="3.28" height="3.28" rx=".45"':'<circle r="1.71"'
    return `<g data-pitch-id="${id}" transform="translate(${x} ${y})">
        <title>${endpointNames[p.side]} ${esc(p.number)}번 ${p.keeper?'골키퍼 ':''}${seen?'감지':'추정'}</title>
        ${near||highlight?`<circle r="2.18" stroke="${outer}" stroke-width=".37" fill="none"/>`:''}
        ${shape} class="swatch${seen?'':' ghost'}" fill="${fill}" stroke="${stroke}"/>
        ${shirts?`<text y=".12" fill="${seen?'#0e2f31':color}" font-size="1.91">${esc(p.number)}</text>`:''}
      </g>`
  }).join('')
  const description=`${esc(c.title)}, 자료 ${clock(c.start+index/10,1)}, ${estimated?'추정 포함':'감지만'}${gt?`, 필드 선수 ${gt.n}명, 앞뒤 간격 ${fmt(gt.depth,1)}m`:''}`
  return `<svg role="img" aria-label="${description}" viewBox="-4 -4 113 76" xmlns="http://www.w3.org/2000/svg">${lines}${overlay}${decor}${players}${ball}</svg>`
}
function overview() {
  const focused=D.focus==='coordinates'
  const c=D.cases[0],q=c.plan,sk=groups[SK],chains=D.mot?.soccer?.continuity.group
  const videoNote=chains?`5초 동안 한 선수의 위치와 번호가 매번 맞은 구간은 ${pct(chains['5'].kept)}입니다.`:'연속 추적 검사 중입니다.'
  const prompt=`<div class="demo-top">
      <div><div class="eyebrow">축구 · 수비 간격 확인</div>
        <h2>화면에 잡힌 8명은 ${fmt(q.detectedSpan,1)}m,<br>두 명을 더하면 ${fmt(q.allSpan,1)}m</h2>
        <p>${matchTitle(c)}에서 수비의 앞뒤 간격을 30m 이내로 유지하는 조건을 확인했습니다. 공급사의 추정 위치까지 넣으면 같은 시각의 판정이 바뀝니다.</p>
        ${go('scenes','장면에서 직접 비교')}
      </div>
      <figure><div class="pitch">${pitch(c,c.index,true)}</div><figcaption>SkillCorner · 전반 자료 시각 ${clock(c.focus)} · 점선은 추정 위치</figcaption></figure>
    </div>`
  const cards2=[
     ['football','축구 전술',`비어 있는 경로와 상대가 가로막은 경로에서 패스 성공률이 얼마나 달랐는지 확인하세요.`],
     ['players','경기와 선수',`${F.games}경기에서 보낸 선수와 받은 선수, 시각이 모두 일치하는 패스를 확인하세요.`],
     ...(focused?[
       ['football?tab=defence','전환 수비','공을 빼앗긴 뒤 첫 압박과 지원 수비가 외부 기록에 어떻게 나타났는지 비교하세요.']
     ]:[
     ['camera','영상 인식',videoNote],
     ['basketball','농구',`NBA의 소유자 교체 기록과 실제 영상에서 찾은 선수와 공을 따로 비교합니다.`],
     ['tennis','테니스','공 중심 오차, 공이 보이지 않을 때의 출력과 타격 장면의 인식 범위를 봅니다.'],
     ['baseball','야구',`투구 사진에서의 공 검출과 KBO ${num(D.baseball.archive.listed)}경기 기록 변환을 나눠 확인합니다.`]
    ])
  ]
  const intro=focused?heading('축구 · 공개 추적 좌표와 사건 대조','전술판은 놓친 선수를 어떻게 처리할까','해외 축구 경기에서 패스와 수비 전환을 비교하고 전술 이행 판정이 바뀌는 장면을 살폈습니다. 영상에서 선수를 찾는 성능은 별도 시험입니다.'):heading('실제 데이터 대조 · 4개 종목','어디까지 전술을 판단할 수 있을까','위치 자료를 넣은 분석과 영상에서 직접 찾은 결과를 구분했습니다. 같은 경기를 여러 조건으로 반복해도 경기 수에는 한 번만 포함했습니다.')
  page.innerHTML=intro+
    cards(stat('축구 좌표 분석',num(F.games)+'<small>경기</small>',fmt(F.hours,1)+'시간 · 3개 출처'),
      stat('패스 경로 비교',num(D.choices[SK].risk.n)+'<small>건</small>','호주 A리그 · 실제 수신 후보와 연결'),
      stat('패스 확인 비율',pct(sk.summary.recall),'호주 A리그 · 감지 좌표 10Hz','warn'),
      stat('수비 간격 판정 변화',pct(ratio(D.plans['10'].tables.compact.paired.changed,D.plans['10'].tables.compact.paired.shared)),'같은 공 소유자가 확인된 시점','warn'))+
    (D.evidence?`<div class="line"><span><strong>경기마다 얼마나 달랐나</strong> · 보류를 포함한 결과와 경기별 분포, 한 경기를 뺀 영향</span>${go('evidence','표본별로 확인')}</div>`:'')+
    prompt+
    (D.spacing?`<div class="line"><span><strong>축구 중계에서 경보를 믿어도 될까</strong> · 0.5초마다 기준과 표시를 대조하고 이탈을 놓친 시점도 확인</span>${go('stadium?view=warnings&clip=SNGS-120&step=34','17초 장면 검토')}</div>`:'')+
    (D.codec?`<div class="line"><span><strong>테니스 공이 사라진 이유</strong> · 같은 장면에서 입력 품질과 후보 선택의 영향 비교</span>${go('tennis?view=codec','공 선택 비교')}</div>`:'')+
    (F.afterPass?`<div class="line"><span><strong>압박 뒤 5초와 10초</strong> · 상대 소유와 양 팀 슈팅을 위치에 따라 대조</span>${go('football?tab=after&view=sectors','구역별 차이')}</div>`:'')+
    (F.clasico?`<div class="line"><span><strong>엘클라시코 두 경기</strong> · 매 15초마다 시계가 어떻게 바뀌었는지 확인</span>${go('football?tab=clasico&view=trace&game=2841&half=1&mode=previous&tick=60','시계와 패스')}</div>`:'')+
    (F.posture?`<div class="line"><span><strong>방향을 바꾼 순간</strong> · 21개 실제 장면에서 패스 받을 동료 비교</span>${go('football?tab=posture&view=story','장면 보기')}</div>`:'')+
    (F.features?`<div class="line"><span><strong>선수별 활동 구역</strong> · 5분마다 감지 좌표와 추정값을 함께 확인</span>${go('football?tab=features&view=card','선수 카드')}</div>`:'')+
    (F.footpass?`<div class="line"><span><strong>유럽 축구의 선수 조합</strong> · 패스 다음 운반과 세 번째 선수까지, 등번호와 수신 후보 대조</span>${go('football?tab=footpass&view=net','선수 연결 열기')}</div>`:'')+
    (F.delivery?`<div class="line"><span><strong>패스와 전술</strong> · 송수신과 방향 전환, 측면 연계, 월드컵 골키퍼 배급</span>${go('football?tab=delivery','패스 판정 열기')}</div>`:'')+
    (F.restarts?`<div class="line"><span><strong>코너킥 전개와 경기 재개</strong> · 킥 전 단서와 전체 경기 알림, 키커 식별</span>${go('football?tab=restart','재개 검증 열기')}</div>`:'')+
    (F.pieces?`<div class="line"><span><strong>세트피스</strong> · 첫 접촉 위치와 코너킥 기록, 프리킥 전 수비벽의 유지 시간</span>${go('football?tab=pieces','세트피스 열기')}</div>`:'')+
    (F.graph?`<div class="line"><span><strong>월드컵 장면 대조</strong> · 같은 시각 공 위치와 선수 배치, 압박과 지원 판정 비교</span>${go('football?tab=graph','장면 대조 열기')}</div>`:'')+
    (F.replay?`<div class="line"><span><strong>가상 경기장 재생</strong> · 25Hz로 기록한 8경기에서 표시 위치와 원래 움직임 비교</span>${go('football?tab=playback','재생 오차 검토')}</div>`:'')+
    (F.blocks?`<div class="line"><span><strong>수비 블록 검증</strong> · 가려진 수비수와 5분별 표시, 월드컵 두 대회에서의 변화</span>${go('football?tab=blocks','수비 표시 검토')}</div>`:'')+
    (F.cup?`<div class="line"><span><strong>월드컵 전술 검증</strong> · FIFA 공식 보고서 128개와 팀 간격, 라인 돌파와 압박 대조</span>${go('football?tab=cup','2023 여자 월드컵 결과')}</div>`:'')+
    (F.wire?`<div class="line"><span><strong>축구 성적표 검증</strong> · Wyscout ${num(F.wire.sets['wy-all'].audit.matches)}경기, StatsBomb ${num(F.wire.sets['sb-all'].audit.matches)}경기 중 100경기 중복</span>${go('football?tab=scorebook','득점·선수 기록')}</div>`:'')+
    `<div class="grid three">${cards2.map(([path,title,copy])=>`<a class="cardlink" href="#${path}"><strong>${title}</strong><p>${copy}</p><span class="goto">결과 보기 →</span></a>`).join('')}</div>`+
    panel('같은 프로그램, 서로 다른 입력',performance('판정 기준별 대조',[
      ['축구 · Metrica 좌표 패스',groups[MG].summary],
      ['축구 · 분데스리가 좌표 패스',groups[DF].summary],
      ['축구 · 호주 A리그 좌표 패스',sk.summary],
      ...(focused?[]:[
      ['축구 · SportsMOT 영상 선수',D.mot.soccer?.player],
      ['농구 · NBA 좌표 소유자 교체',D.nba['25'].transfer],
      ['농구 · 측면 영상 공',D.film.auto?.views.side.ball],
      ['테니스 · 영상 공 12px',D.tennis],
      ['야구 · 투구 사진 1순위',D.baseball.pitch.test],
      ])
    ],2)+note('우선 활용할 수 있는 기능은 <strong>후보 패스 경로와 수비 간격의 장면별 검토</strong>입니다. 화면 밖 선수가 많거나 공 추적이 끊긴 장면은 별도 검토가 필요합니다. 평가 기준이 다른 수치를 합산하지 않았습니다.')+
    sourceFoot(focused?'좌표는 10Hz · 축구 전술과 경기·선수에서 다른 조건과 비교할 수 있습니다.':'축구 좌표는 10Hz, NBA는 25Hz, 야구는 인접 사진이 있는 시험 표본 기준'),scope)
}
let playTimer=0
function pause(){
  if(playTimer)clearInterval(playTimer)
  playTimer=0
  for(const button of $$('#run, #area-run, #me-play, #sp-play')){button.textContent='재생';button.setAttribute('aria-pressed','false')}
}
function scenes(params) {
  const idx=Number(params.get('case')||0)
  const selected=Number.isInteger(idx)&&idx>=0&&idx<D.cases.length?idx:0
  const c=D.cases[selected],p=c.plan,l=c.lane,r=c.press
  const compact=!!p
  let frame=c.index
  const shirt=id=>esc(c.players[id]?.number)+'번'
  const fixedTitle=`${esc(c.title)} · ${c.period===1?'전반':'후반'} ${clock(c.focus,1)}`
  const guide=r?'노란색은 첫 압박, 파란색은 지원 수비입니다. 궤적은 지난 1초의 움직임입니다. 기준 시점에만 대상을 흰색으로 표시합니다.':compact?'수비팀 필드 선수의 가장 앞과 뒤를 연결했습니다. 골키퍼는 제외합니다.':'기준 시점에서만 프로그램이 제안한 패스와 실제 선택을 표시합니다.'
  page.innerHTML=heading('축구 · 10Hz 추적 자료','실제 장면으로 검토하기','기준 시점 앞뒤 3초를 0.1초 단위로 이동합니다. 각 사례는 판정의 이유와 예외를 보여주도록 골랐습니다.')+
    `<div class="demobox">
      <div class="cases" aria-label="사례 선택">${caseNames.map((s,i)=>`<button data-case="${i}" aria-pressed="${i===selected}">${i+1}. ${s}</button>`).join('')}</div>
      <div class="line"><h2>${fixedTitle}</h2>${badge('SkillCorner · 자료 시각','ink')}</div>
      <div class="case-grid">
        <div class="stack">
          <div class="pitch" id="diagram"></div>
          <div class="legend">
            <span><i class="dot home"></i>홈</span><span><i class="dot away"></i>원정</span><span><i class="dot tip"></i>골키퍼</span>
            <span><i class="dot imputed"></i>추정 위치</span><span>● 흰색 공</span><span>홈 공격 ${c.direction>0?'→':'←'}</span>
          </div>
          <div class="ticker">
            <button class="primary" id="run" aria-pressed="false">재생</button>
            <input type="range" id="stamp" min="0" max="60" value="30" aria-label="장면 시각">
            <output for="stamp" id="time"></output>
          </div>
          <div class="line"><div class="controls">
            <button id="back" aria-label="0.1초 전">−0.1초</button><button id="center">기준 시점</button><button id="next" aria-label="0.1초 후">+0.1초</button>
          </div><div class="controls"><label><input type="checkbox" id="shirts" checked> 등번호</label></div></div>
        </div>
        <div class="case-side">
          <div class="controls" role="group" aria-label="위치 표시 기준">
            <button id="seen" aria-pressed="true">감지된 선수만</button><button id="plus" aria-pressed="false">추정 위치 포함</button>
          </div>
          <div id="now" class="note"></div>
          <div id="facts" class="stack"></div>
          <p>${guide}</p>
        </div>
      </div>
      <div id="explanation"></div>
      ${sourceFoot('SkillCorner Open Data · 감지는 공급사의 is_detected 표시, 점선은 공급사의 추정 좌표입니다. 경기장 그림은 수집 좌표를 재생하며 중계 화면과 시계는 다를 수 있습니다.')}
    </div>`+
    note('선수 위치가 보이지 않는 구간은 자료에 없는 경로를 이어 그리지 않습니다. 등번호는 경기별 명단에서 가져왔습니다. 인물이나 감독의 지시를 식별한 결과로 사용할 수 없습니다.')
  let full=false
  function render(){
    const row=c.frames[frame]
    $('#diagram').innerHTML=pitch(c,frame,full,$('#shirts').checked)
    $('#stamp').value=String(frame)
    $('#time').value=clock(c.start+frame/10,1)
    $('#stamp').setAttribute('aria-valuetext',clock(c.start+frame/10,1))
    $('#back').disabled=frame===0
    $('#next').disabled=frame===60
    $('#plus').setAttribute('aria-pressed',String(full))
    $('#seen').setAttribute('aria-pressed',String(!full))
    const focus=frame===c.index
    const playerCount=row.filter(r=>r[0]&&r[3]).length
    const missingBall=!row.some(r=>!r[0]&&(full||r[3]))
    if(p) {
      const shown=span(c,row,full)
      const actual=span(c,row,false),all=span(c,row,true)
      const n=shown.n,meters=shown.depth
      $('#now').innerHTML=`<strong>${endpointNames[p.team]} 수비 · ${n}명</strong><br>앞뒤 간격 ${fmt(meters,2)}m · ${meters==null?'산출 보류':meters<=p.limit?'30m 이내':'30m 초과'}${!focus?'<br><small>현재 좌표로 계산한 간격</small>':''}`
      const card=(title,x)=>`<div class="counter ${x.depth>p.limit?'warm':''}"><small>${title} · ${x.n}명</small><b>${fmt(x.depth,2)}m</b></div>`
      $('#facts').innerHTML=card('감지 좌표',actual)+card('추정 포함',all)+`<p>${missingBall?'공 좌표 없음 · ':''}${focus?'두 조건에서 같은 공 소유자를 확인했습니다.':'기준 시점으로 이동하면 전술판의 판정이 표시됩니다.'}</p>`
    }else if(r){
      const start=r.at
      const now=c.start+frame/10
      const target=r.actions[0].carrier
      const refName=v=>v?engagementType[v]:'표시 없음'
      const dt=now-start
      const relative=Math.abs(dt)<.03?'공을 잃은 시점':'소유 전환 '+fmt(Math.abs(dt),1)+'초 '+(dt<0?'전':'후')
      $('#now').innerHTML=`<strong>${endpointNames[r.side]} 수비 · ${relative}</strong><br>${focus?'접근 대상 '+shirt(target):'감지 '+playerCount+'명'} · ${missingBall?'공 좌표 없음':'공 좌표 있음'}`
      const current=id=>row.find(v=>v[0]===id&&(full||v[3]))
      const carrier=current(target)
      $('#facts').innerHTML=r.actions.map((q,i)=>{
        const defender=current(q.player)
        const gap=carrier&&defender?Math.hypot(defender[1]-carrier[1],defender[2]-carrier[2]):null
        return `<div class="counter ${i?'':'warm'}"><small>${i?'지원 수비':'첫 압박'} · ${shirt(q.player)} → ${shirt(target)}</small>
         <b>${gap==null?'미확인':fmt(gap,2)+'m'}</b><small>${focus?'외부 기록 · '+refName(q.tag):'현재 두 선수 사이의 거리'}</small></div>`
      }).join('')+`<p>기준 시점에는 앱이 공을 잃었다고 기록한 뒤 ${fmt(c.focus-start,1)}초가 지났습니다. ${start<c.start?'전환 시점은 이 짧은 장면보다 앞섭니다.':''}</p>`
    }else{
      $('#now').innerHTML=`<strong>${focus?'패스 판단 시점':frame<c.index?'패스 직전':'패스 이후'}</strong><br>감지 ${playerCount}명 · ${missingBall?'공 좌표 없음':'공 좌표 있음'}`
      const laneCard=(text,r,cls)=>`<div class="counter ${cls}"><small>${text} · ${shirt(r.track)} </small><b>${fmt(r.distance,1)}m</b><small>${r.progress<0?'후방':'전방'} ${fmt(Math.abs(r.progress),1)}m</small></div>`
      $('#facts').innerHTML=laneCard('실제 선택 · 노란 실선',l.target,'warm')+laneCard('전술판 1순위 · 파란 점선',l.other,'')+
        `<p>기준 시점의 경로 길이와 전진 거리입니다. 공을 보낸 ${shirt(l.carrier)} 선수의 위치를 기준으로 합니다.</p>`
    }
  }
  let description
  if(p){
    const agree=p.detected===p.all
    description=`<strong>기준 시점의 전술판</strong> · 감지 좌표에서 조건 ${p.detected==='met'?'충족':'미충족'}, 추정 포함 시 ${p.all==='met'?'충족':'미충족'}. ${agree?'필드 선수 전원이 감지돼 두 간격이 같습니다.':'두 명의 위치가 빠지면서 수비 간격을 '+fmt(p.allSpan-p.detectedSpan,1)+'m 좁게 계산했습니다.'}`
  }else if(r){
    const help=r.actions[1]
    const result=r.status==='regained'?'앱은 '+clock(r.regain,1)+'에 '+shirt(r.regainPlayer)+'이 공을 회수했다고 기록했습니다.':'앱은 5초 안에 공을 되찾지 못했다고 판정했습니다.'
    const real=r.next?'공개 자료의 첫 재소유는 '+clock(r.next.at,1)+'의 '+shirt(r.next.player)+'이었습니다.':'공개 자료에서도 5초 안에 수비팀의 재소유가 확인되지 않습니다.'
    const link=help.tag?'두 선수 모두 같은 상대를 수비한 기록이 있습니다.':'첫 압박은 연결됐고 지원 수비는 같은 상대·시각의 표시가 없습니다.'
    description=`<strong>공을 잃은 시각</strong> · 앱 ${clock(r.at,1)}, 공개 자료 ${clock(r.possession,1)}. ${link} ${result} ${real}`
  }else{
    description=`<strong>실제 패스는 ${l.outcome==='successful'?'성공':'실패'}했습니다.</strong> 두 선수 사이의 직선 경로에서 1.6m 이내에 상대가 있었습니다. ${l.outcome==='successful'?'위험 표시가 있어도 패스가 통과하는 장면입니다.':'전술판 1순위는 뒤쪽 동료였습니다.'} 선택하지 않은 패스의 성공 여부는 알 수 없습니다.`
  }
  $('#explanation').innerHTML=note(description,p?p.detected!==p.all:!!r&&(!r.actions[1].tag||r.next?.player!==(r.regainPlayer??undefined)))
  function jump(n){pause();frame=Math.max(0,Math.min(60,n));render()}
  $('#stamp').oninput=e=>jump(Number(e.target.value))
  $('#center').onclick=()=>jump(c.index)
  $('#next').onclick=()=>jump(frame+1)
  $('#back').onclick=()=>jump(frame-1)
  $('#shirts').onchange=render
  $('#plus').onclick=()=>{full=true;render()}
  $('#seen').onclick=()=>{full=false;render()}
  $('#run').onclick=()=>{
    if(playTimer){pause();return}
    if(frame===60)frame=0
    render()
    $('#run').textContent='정지'
    $('#run').setAttribute('aria-pressed','true')
    playTimer=setInterval(()=>{frame+=1;render();if(frame===60)pause()},100)
  }
  $$('[data-case]').forEach(el=>el.onclick=()=>{
    if(Number(el.dataset.case)===selected)jump(c.index)
    else location.hash='scenes?case='+el.dataset.case
  })
  render()
}
