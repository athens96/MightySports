// Real trajectories of stationary ground points. Each pair of panels uses
// the same ground, sample and nominal clock. Missing fits remain missing.
const metres=(value,digits=2)=>Number.isFinite(value)?fmt(value,digits)+'m':'—'
const fieldLabels={sn:'유럽 중계',wc:'월드컵 2014',ts:'월드컵 연속 사진'}
const traceLabels={cold:'한 장씩',continuous:'연속 자동',seeded:'이상적 기준점'}
function registrationSummary(d,r) {
  const grid=(name,q)=>[name,num(q.images),share(q.mapped,q.images),num(q.available),
    box(q.accepted,q.available),metres(q.median),metres(q.p90),box(q.below[r],q.available),share(q.below[r],q.available)]
  const pairs=Object.entries(fieldLabels).map(([k,label])=>grid(label,d[k]))
  const sn=d.sn
  const names={england_epl:'잉글랜드',france_ligue_1:'프랑스',spain_laliga:'스페인',
    italy_serie_a:'이탈리아',germany_bundesliga:'독일',europe_uefa_champions_league:'유럽 챔피언스리그'}
  const leagues=Object.entries(sn.byLeague).sort((a,b)=>b[1].images-a[1].images).map(([id,q])=>
    grid(esc(names[id.replaceAll('-','_')])+' · '+num(q.matches)+'경기',q))
  const header=['자료','사진','전체 중 보정','기준 있음','보정 / 기준 있음','오차 중앙값','90백분위',
                r+'m 이내 / 기준 있음','전체 확인율¹']
  return cards(stat('유럽 중계 시험',num(sn.matches)+'<small>경기</small>',num(sn.images)+'장 · 6개 대회'),
           stat('교차점 있는 장면',num(sn.available)+'<small>장</small>',num(sn.references)+'개 교차점'),
           stat('이 중 자동 보정',pct(sn.coverage),box(sn.accepted,sn.available)+'장'),
           stat(r+'m 이내까지 확인',share(sn.below[r],sn.available),box(sn.below[r],sn.available)+'장 · 보류 포함','warn'))+
    panel('한 화면씩 보정한 결과',
      table('경기장 좌표 정확도',header,pairs)+
      `<p>¹ 각 장면에서 기준 지점 오차의 중앙값이 ${r}m 이내인 비율입니다. 기준이 있는 장면이 분모이며 좌표를 내지 못한 장면도 포함했습니다. 오차 중앙값과 90백분위는 좌표와 기준이 모두 있는 사진의 대표 오차를 모아 계산했습니다.</p>`+
      details('유럽 대회별로 보기',table('유럽 대회별 좌표 검증',header,leagues)+
       `<p>사진 수와 촬영 구도가 달라 대회별 순위를 정하기에는 적합하지 않습니다. 장면별 대표 오차는 각 사진에 표시된 교차점 수의 영향을 받습니다.</p>`)+
      details('사진에서 좌표로 옮긴 방법',
       `<p>유럽 중계는 SoccerNet 2023 시험 분할입니다. 경기장 바닥의 직선에 표시된 점으로 선을 맞춘 뒤 12픽셀 이상인 선분 두 개가 15도 이상으로 교차하고, 선분에서 5픽셀 이내에 교차점이 있는 경우를 사용했습니다. 화면 밖의 교차점과 골대, 곡선을 제외했습니다.</p>
       <p>교차점이 세 개 이상인 ${num(sn.sensitivity.images)}장 중 ${num(sn.sensitivity.accepted)}장에서 보정했습니다. 해당 오차의 중앙값은 ${metres(sn.sensitivity.median)}입니다. 경기장 앞뒤가 헷갈릴 수 있는 컷의 경우에도 기준 방향을 유지했습니다. 180도 회전한 위치까지 허용하면 2m 이내인 사진이 ${num(sn.symmetry?.strict)}장에서 ${num(sn.symmetry?.close)}장이 됩니다.</p>
       <p>월드컵은 공개된 카메라 변환값을 사용했습니다. 105 × 68m 보드의 1m 간격 격자를 화면에 투영해 보이는 점만 프로그램의 좌표로 되돌렸습니다. 월드컵 연속 사진도 이 표에서는 한 장마다 상태를 초기화했습니다.</p>`)+
      note('측정한 것은 경기장 보정 오차입니다. 검출한 선수의 발 위치 오차, 공의 높이, 가려짐은 추가 오차를 만듭니다. 원자료의 선과 카메라 변환값에도 오차가 있을 수 있습니다.',true),
      '앱 기본 모드 · 좌표가 나온 비율과 위에서 선택한 허용 거리 안에 들어온 비율을 따로 봅니다. SoccerNet 대회의 픽셀 단위 공식 점수와 구별했습니다.')
}
function registrationMotion(d){
  const arms=[]
  const common=[]
  for(const [fps,result] of Object.entries(d.travel)){
    for(const [method,q] of Object.entries(result.methods)){
      const p=q.jump,c=result.paired[method],name=fps+'fps · '+traceLabels[method]
      arms.push([name,box(q.accepted,q.available),metres(q.median),box(q.below['2'],q.available),
        box(p.linked,p.pairs),box(p.changed,p.pairs),metres(p.median),metres(p.p90)])
      common.push([name,num(c.n),metres(c.median),num(c.pairs),metres(c.jump)])
    }
  }
  const n=d.travel['25'].methods.seeded
  const span=['wc','ts'].map(k=>{
    const r=d[k]
    return [fieldLabels[k],num(r.delta10.n),metres(r.delta10.median),metres(r.delta10.p90),
      num(r.delta30.n),metres(r.delta30.median),metres(r.delta30.p90)]
  })
  return panel('카메라가 움직일 때 같은 지점의 이동량',
      table('인접 화면에서 보정 좌표가 이동한 거리',['가정 · 방식','보정 / 전체','위치 오차','2m 이내','연결 쌍','표시 전환','이동 중앙값','이동 90백분위'],arms)+
      `<p>표시 전환은 인접한 두 화면 중 한쪽에서만 좌표가 나온 경우입니다. 두 화면에 공통으로 보이는 지점이 있고 양쪽 모두 좌표를 낸 경우만 이동량을 계산했습니다. 실제로는 고정된 지점이므로 이동량이 작을수록 안정적입니다.</p>
       <p>공급 영상의 원래 속도는 확인되지 않아 25fps와 30fps를 가정했습니다. 앱은 초당 6장씩 처리합니다. 같은 시점을 한 장씩 분석하는 조건과 연속 추적하는 두 조건을 비교했습니다. 공개 변환값으로 첫 장의 기준점을 만든 조건에서 25fps 가정 시 ${box(n.marked,n.available)}장에 지정한 기준점이 사용됐습니다.</p>`+
      details('세 방식이 공통으로 답한 장면만 비교',table('공통 보정 표본',['가정 · 방식','공통 장면','오차 중앙값','공통 인접 쌍','이동 중앙값'],common))+
      note('이 표의 이상적 조건은 공개 변환값으로 정한 기준점 7~13개를 사용합니다. 첫 사진을 보고 직접 지정하는 실험과 점의 위치·수가 다릅니다. 첫 장은 모든 비교에서 제외했습니다.'),
      'TS-WorldCup 시험 분할의 10개 연속 장면. 대표 위치 오차와 이동량 모두 한 장 또는 한 쌍에 속한 지점별 거리의 중앙값을 사용했습니다.')+
    panel('전술판에 표시되는 거리 자체의 오차',
      table('10m 및 30m 간격 투영 오차',['자료','10m 표본','10m 중앙값','10m 90백분위','30m 표본','30m 중앙값','30m 90백분위'],span)+
      `<p>위치가 조금씩 밀려도 두 선수 사이 거리는 유지될 수 있습니다. 반대로 한쪽만 왜곡되면 지원 거리와 수비 간격이 달라집니다. 10m와 30m 떨어진 지점을 가로와 세로로 짝지어 실제 간격과의 차이를 구했습니다. 해당 길이의 쌍이 있고 보정에 성공한 사진만 포함했습니다.</p>`,
      'WorldCup · TS-WorldCup 한 장씩 처리. 사진마다 해당 간격의 절대 오차 중앙값을 먼저 구했습니다.')
}


function fieldTrace(clip, row, mode) {
  const item=row.measures[mode]
  const anchor=row.expected
  const actual=item.estimated
  const left=clip.side==='left'
  const x0=left?-3:47
  let outside=0
  const points=anchor.map(([x,y],i)=>{
    const ring=`<circle class="ref-dot" cx="${x}" cy="${y}" r="1.27" stroke="#e0fbf6" stroke-width=".32" fill="none"/>`
    if(!actual.length)return ring
    const [u,v]=actual[i]
    const gap=Math.hypot(u-x,v-y)
    const color=gap<=2?'#99ffd4':'#ffad69'
    const fit=u>=x0&&u<=x0+61&&v>=-3&&v<=71
    if(!fit)outside++
    const end=fit?`<circle cx="${u}" cy="${v}" r=".73" fill="${color}" stroke="#0b312e" stroke-width=".17"/>`:''
    return `<g><title>기준 ${fmt(x,1)}, ${fmt(y,1)}m · 차이 ${metres(gap)}</title>${ring}<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" stroke="${color}" stroke-width=".38"/>${end}</g>`
  }).join('')
  const title=['자동 보정','첫 장 · 이상적 기준점','첫 장 · 직접 지정'][mode]
  const state=actual.length?metres(item.error):'보정 보류'
  const extra=outside?' · 범위 밖 '+num(outside)+'개':''
  const desc=(mode?(item.marked?'기준점 적용 · ':actual.length?'자동으로 대체 · ':'좌표 없음 · '):'')+'이동 '+metres(item.jump)+extra
  return `<div class="trace"><div class="line"><h3>${title}</h3>${badge(state,item.error>2||!actual.length?'warm':'')}</div>
    <div class="pitch"><svg role="img" aria-label="${title} · 위치 오차 ${state}" viewBox="${x0} -3 61 74" xmlns="http://www.w3.org/2000/svg">${lines}${points}</svg></div>
    <p>${desc}</p></div>`
}
function traceControls(d){
  return panel('움직이지 않는 지점이 얼마나 흔들릴까',
    `<div class="line">
    ${select('trace','연속 장면', d.traces.map((c,i)=>[i, String(c.index).padStart(2,'0')+' · '+(c.side==='left'?'왼쪽':'오른쪽')+' 골문']),0)}
    ${d.placed?select('trace-setup','오른쪽 보드',[[2,'첫 사진을 보고 직접 지정'],[1,'공개 변환값으로 지정']],2):''}
    <div id="travel-label"></div></div>
    <div id="travel-history"></div>
    <div class="grid trace-pair" id="travel-pair"></div>
    <div class="ticker"><button class="primary" id="run" aria-pressed="false">재생</button>
      <input type="range" id="travel" min="0" value="0" aria-label="월드컵 연속 장면 순서">
      <output for="travel" id="travel-time"></output>
    </div>
    <div class="line"><div class="controls"><button id="travel-back">이전</button><button id="travel-next">다음</button></div>
    <small id="travel-count"></small></div>
    <p>흰 원은 실제로 움직이지 않는 기준점, 색 점은 그 지점을 앱이 표시한 위치입니다. 선은 두 위치의 차이입니다. 민트색은 2m 이내, 주황색은 2m 초과입니다. 흰 원만 남은 쪽은 보정을 보류한 장면입니다.</p>`+
    note('첫 장에만 기준점을 제공합니다. 표시된 기준점은 8m 간격으로 간추렸고 위쪽 숫자는 보이는 영역 전체의 1m 간격 격자에서 구한 중앙값입니다. 이동량은 직전 장면과 모두 연결될 때만 계산합니다.'),
    '월드컵 시험 장면 10개 · 25fps 가정 · 초당 6장으로 분석한 자료를 천천히 재생합니다. 원본 영상의 방송 시각과 다를 수 있습니다.','trace-box')
}
function showTravel(d) {
  let clip=d.traces[0],i=0
  const current=()=>clip.samples[i]
  function show(){
    const p=current()
    $('#travel').max=String(clip.samples.length-1)
    $('#travel').value=String(i)
    $('#travel-time').value=(i+1)+' / '+clip.samples.length
    $('#travel').setAttribute('aria-valuetext',num(p.frame)+'번째 원본 이미지')
    $('#travel-back').disabled=i===0
    $('#travel-next').disabled=i===clip.samples.length-1
    $('#travel-label').textContent='원본 '+num(p.frame)+'번째 · 경과 '+fmt(p.t,2)+'초'
    $('#travel-count').textContent='보이는 지점 '+num(p.measures[0].size)+'개 중 '+num(p.expected.length)+'개 표시'
    const mode=Number($('#trace-setup')?.value||1)
    $('#travel-pair').innerHTML=[0,mode].map(k=>fieldTrace(clip,p,k)).join('')
    const series=clip.samples.map(s=>s.measures[mode])
    const states=series.map(m=>m.marked?'hand':m.estimated.length?'auto':'hold')
    const legend={hand:'첫 장 기준점',auto:'자동 대체',hold:'좌표 없음'}
    const desc=states.map((v,j)=>`<i class="${v}${j===i?' now':''}" title="${j+1} · ${legend[v]}"></i>`).join('')
    const placement=mode===2?d.placed.clips[clip.index-1]:null
    $('#travel-history').innerHTML=`<div class="track-strip" aria-hidden="true">${desc}</div>
        <div class="line">${Object.entries(legend).map(([code,name])=>`<span class="key"><i class="${code}"></i>${name} ${num(states.filter(v=>v===code).length)}장</span>`).join('')}
        <strong>오른쪽 · ${legend[states[i]]}</strong></div>
        ${placement?`<p>첫 사진에 ${num(placement.n)}개 표시 · ${esc(placement.note)}</p>`:''}`
  }
  const seek=n=>{pause();i=Math.max(0,Math.min(n,clip.samples.length-1));show()}
  if($('#trace-setup'))$('#trace-setup').onchange=()=>seek(i)
  $('#trace').onchange=e=>{clip=d.traces[Number(e.target.value)];seek(0)}
  $('#travel').oninput=e=>seek(Number(e.target.value))
  $('#travel-back').onclick=()=>seek(i-1)
  $('#travel-next').onclick=()=>seek(i+1)
  $('#run').onclick=()=>{
    if(playTimer){pause();return}
    if(i===clip.samples.length-1)seek(0)
    $('#run').textContent='정지'
    $('#run').setAttribute('aria-pressed','true')
    playTimer=setInterval(()=>{i++;show();if(i===clip.samples.length-1)pause()},350)
  }
  show()
}
function projection(params){
  const d=D.registration
  const title=heading('축구 · 경기장 보정','화면 좌표를 실제 거리로 바꿀 때','공개 기준 위치와 프로그램이 같은 지점을 표시하는 위치를 비교했습니다. 좌표가 없는 장면도 빠짐없이 셌습니다.')
  if(!d){
    page.innerHTML=title+note('경기장 보정 비교를 진행하고 있습니다.')
    return
  }
  const content=
    `<div class="toolbar">${select('bound','허용 위치 오차',[[1,'1m 이내'],[2,'2m 이내'],[5,'5m 이내']],2)}
    <small>첫 표와 요약 카드에 적용됩니다.</small></div>
    <div id="projected" class="stack"></div>`+
    traceControls(d)+(d.placed?placementPanel(d.placed):'')+(D.remap?cameraMovement(D.remap,D.aligned):'')+registrationMotion(d)+sourceFoot('SoccerNet · WorldCup 2014 · TS-WorldCup')
  const views={plain:['앱 기준선',content]}
  const bind={plain:()=>{
    const render=()=>{$('#projected').innerHTML=registrationSummary(d,$('#bound').value)}
    $('#bound').onchange=render
    render()
    showTravel(d)
    if(D.remap)bindCameraMovement(D.remap)
  }}
  const add=(id,label,body,fn)=>{views[id]=[label,body];bind[id]=fn}
  if(D.markVideo)videoGroundPanels(add,D.markVideo,params)
  if(D.markStudy)photoGroundPanels(add,D.markStudy,params)
  page.innerHTML=title+studyViews('경기장과 선수 위치 검사',views,true)
  connectViews(params,{views,bind})
}


function placementPanel(d){
  const names={continuous:'연속 자동',placed:'직접 지정',ideal:'같은 지점 · 이상적'}
  const rows=[], breaks=[]
  for(const [fps,set] of Object.entries(d.byRate)){
    const p=set.paired
    for(const [k,name] of Object.entries(names)){
      const r=set.methods[k]
      rows.push([fps+'fps · '+name,box(r.accepted,r.available),box(r.below['2'],r.available),
        k==='continuous'?'—':num(r.marked),metres(r.median),metres(r.delta10.median),metres(r.delta30.median),
        num(p.n),metres(p.medians[k])])
    }
    for(const key of ['manual','automatic']){
      const r=set[key]
      breaks.push([fps+'fps · '+(key==='manual'?'지정점 적용':'지정점 미적용'),num(r.images),num(r.accepted),num(r.images-r.accepted),
        box(r.below['2'],r.available),metres(r.median)])
    }
  }
  const m=d.byRate['25'],p=m.paired
  const clips=d.clips.map(c=>{
    const a=c.methods.continuous,b=c.methods.placed,z=c.methods.ideal
    return [num(c.index),num(c.n),fmt(c.median,2)+'px',box(b.marked,b.available),
      metres(a.median),metres(b.median),metres(z.median),box(b.below['2'],b.available),num(b.available-b.accepted)]
  })
  return panel('첫 사진에 직접 표시하면 이후 장면도 맞을까',
    cards(stat('처음에 표시한 지점',num(d.points)+'개','10개 영상 · 한 장당 4~11개'),
        stat('표시 위치 오차',fmt(d.median,2)+'px','첫 사진 · 90백분위 '+fmt(d.p90,2)+'px'),
        stat('자동 보정',metres(p.medians.continuous),'공통 '+num(p.n)+'장 · 25fps','warn'),
        stat('첫 장 직접 지정',metres(p.medians.placed),'같은 사진의 위치 오차 중앙값'))+
    table('첫 사진에 표시한 기준점의 효과',['가정 · 방식','보정 / 전체','2m 이내','기준점 적용','위치 오차','10m 간격 오차','30m 간격 오차','공통 표본','공통 위치 오차'],rows)+
    `<p>AI 한 명이 각 첫 사진을 보고 앱에서 고를 수 있는 코너, 페널티박스, 골대 아래 지점을 표시했습니다. 지정한 목록을 고정한 뒤 공개 변환값을 적용한 같은 지점과 비교했습니다. 첫 장의 표시 오차는 1280 × 720 화면의 픽셀 거리입니다.</p>
    <p>이후 장면에서 세 방식이 모두 좌표를 낸 장면만 모은 값은 맨 오른쪽입니다. 25fps 가정에서 직접 지정 후 오차가 줄어든 사진은 ${num(p.closer)}장, 늘어난 사진은 ${num(p.farther)}장입니다. 2m 이내로 새로 들어온 사진은 ${num(p.gained)}장, 벗어난 사진은 ${num(p.lost)}장입니다. 이때 좌표가 없는 사진도 범위 밖에 포함됩니다.</p>`+
    details('지정점 적용이 풀린 구간과 영상별 결과',
      table('첫 화면에서 지정한 점 사용 여부',['가정 · 상태','사진','보정 성공','좌표 없음','2m 이내','위치 오차'],breaks)+
      table('영상별 직접 지정 결과',['영상','지정점','첫 장 오차','적용 / 전체','자동','직접 지정','이상적','직접 지정 2m 이내','좌표 없음'],clips)+
      `<p>영상별 표는 25fps 가정입니다. 첫 사진에서 점을 지정해도 카메라가 바뀌면 자동 보정으로 돌아가거나 좌표가 사라집니다. 위의 보드에서 영상 번호를 바꿔 지정점 적용 상태와 해당 사진의 오차를 함께 확인하세요.</p>`)+
    note('짧은 연속 장면의 바닥 위치를 검증한 결과입니다. 실제 경기 전체에서의 지속 시간, 공이나 선수의 위치, 패스 인식률에는 따로 검증이 필요합니다. 한 사람이 같은 방식으로 표시할 때의 오차도 달라질 수 있습니다.',true),
    'TS-WorldCup 10개 시험 영상 · 첫 화면은 채점에서 제외했습니다. 모든 거리는 해당 장면별 오차 중앙값을 모아 다시 구한 중앙값입니다.','placement')
}

