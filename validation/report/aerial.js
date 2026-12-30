const viewLabels={top_view:'드론',wide_view:'광각'}
const aerialGroups={extra:'추가 확인 107개',consistent:'길이 일치 101개',tail:'주석 초과 6개',train:'훈련 분할 88개',val:'검증 분할 19개',test:'기존 시험 19개',all:'중복 제거한 126개'}
const calibrationLabels={number:'파일 시각 · 원래 번호',id:'파일 시각 · 번호 연결',ordinal:'프레임 순번 · 번호 연결',fixed:'초반 대응표 고정',future:'10초 뒤로 이동'}
const metricM=v=>Number.isFinite(v)?fmt(v,2)+'m':'—'

function aerialPanel(a){
  const r=a.annotations
  return panel('경기장을 멀리서 한 번에 촬영한 영상',
    `<div class="toolbar">${select('aerial-set','분석 범위',Object.entries(aerialGroups),'extra')}</div>
    <div id="aerial-out" class="stack" aria-live="polite"></div>`+
    note(`SoccerTrack v1과 TeamTrack에서 같은 축구 영상이 배포됐습니다. 영상 126개를 파일 단위로 확인했고 앞서 사용한 시험 영상 19개를 제외한 107개를 더 처리했습니다. 같은 경기를 여러 구간과 카메라로 나눈 수입니다. 분할명은 공급자가 지정했습니다.`,true)+
    details('공식 파일과 영상 시각을 연결한 방법',
      `<p>드론은 3,840 × 2,160에 초당 29.97장, 광각은 6,500 × 1,000에 초당 25장입니다. 앱은 각각 초당 6장을 사용합니다. 자동 분석에서 선수·공·코트 위치를 미리 주지 않았습니다. 득점과 실제 패스는 공식 주석에 없습니다.</p>
      <p>전체 원본 ${num(r.n)}장과 주석 ${num(r.annotations)}행을 비교했습니다. 드론 영상 6개의 마지막 ${num(r.held)}행에는 영상이 없습니다. 길이가 같은 101개와 주석이 초과한 6개의 추가 영상을 각각 선택할 수 있습니다.</p>
      <p>변환 자료의 상자 ${num(r.converted)}개를 원본과 최대 1px 이내에서 대조했습니다. 실제 영상의 유효 선수 상자는 ${num(r.players)}개, 공 표시는 ${num(r.balls)}개입니다. 위치와 크기가 유효한 공급사 원본 상자만 사용합니다.</p>`),
    'SoccerTrack v1 · TeamTrack · 앱 기본 6Hz · 각 30초 영상에서 새 분석')+
    panel('영상별 분석 이력',`<div class="toolbar">${select('aerial-id','파일',a.clips.map((r,i)=>[i,viewLabels[r.camera]+' · '+r.key]),0,true)}</div><div class="stack" id="aerial-clip"></div>`)
}

function bindAerial(a){
  const selectFile=$('#aerial-id')
  function drawClip(){
    const q=a.clips[Number(selectFile.value)]
    const z=q.profile
    const rows=[]
    for(let i=0;i<q.samples;i+=30){
      const states=z.status.slice(i,i+30),b=z.ball.slice(i,i+30)
      const n=z.tallies.slice(i,i+30)
      rows.push([clock(i/6),num(n.length),num(states.replace(/[^P]/g,'').length),
        fmt(n.reduce((x,y)=>x+y,0)/n.length,1),num(Math.max(...n)),num(b.replace(/[^HDF]/g,'').length),
        box(b.replace(/[^H]/g,'').length,b.replace(/[^HFM]/g,'').length)])
    }
    $('#aerial-clip').innerHTML=`<p>${esc(q.key)} · ${num(q.frames)}장 중 ${num(q.samples)}장 분석 · 선수 상자 ${box(q.player.tp,q.player.ref)}개 일치 · 경기장 좌표 확인 ${num(q.mapped)}장</p>`+
     table('클립 안에서 5초 단위로 본 변화',['시작','표본','경기 판정','평균 선수 출력','최대 선수 출력','공 출력','일치 / 공 표시'],rows)
  }
  function changeGroup(){
    const key=$('#aerial-set').value
    const x=a.cases[key]
    const split=s=>key==='all'?true:key==='extra'?s.split!=='test':key==='consistent'?s.split!=='test'&&!s.tail:key==='tail'?s.tail>0:s.split===key
    const entries=Object.entries(x.views).map(([k,v])=>[viewLabels[k],v])
    const list=entries.length>1?[...entries,['합계',x]]:entries
    $('#aerial-out').innerHTML=cards(
      stat('분석 표본',num(x.samples),num(x.clips)+'개 영상 · '+num(x.frames)+'장'),
      stat('경기 중 판정',share(x.play,x.samples),box(x.play,x.samples)+'장'),
      stat('경기장 좌표 확인',share(x.mapped,x.samples),box(x.mapped,x.samples)+'장','warn'),
      stat('공 중심 일치',pct(x.ball.recall),box(x.ball.tp,x.ball.ref)+'장','warn')
    )+table('실제 선수와 앱 출력',['시점','선수 상자','출력','IoU 일치','정밀도','재현율','IDF1','중심 기준 일치'],list.map(([title,z])=>[
      title,num(z.player.ref),num(z.player.pred),num(z.player.tp),pct(z.player.precision),pct(z.player.recall),pct(z.identity.f1),num(z.center.tp)
    ]))+`<p>IoU는 0.5 이상, 중심 기준은 두 상자 중심의 거리가 원본 상자 대각선의 절반 이내일 때입니다. 각각 일대일로 짝을 지었습니다. 드론의 정사각형 주석과 광각의 직사각형 주석이 다릅니다.</p>`+
    table('화면에서 공과 선수 확인',['시점','선수 출력 장면','공 표시','공 출력','표시 밖 출력','공 일치','12px 이내','소유자 기록'],list.map(([title,z])=>[
       title,box(z.withAny,z.samples),num(z.ball.ref),num(z.anyBall),num(z.unmarked),num(z.ball.tp),num(z.within12.tp),num(z.owner)
    ]))+
    table('같은 선수를 끝까지 따라간 구간',['시점','0.5초','1초','2초','5초'],list.map(([title,z])=>[
      title,...['0.5','1','2','5'].map(k=>box(z.windows[k].continuous,z.windows[k].eligible))
    ]))+
    `<p>원본 공 상자 안에 중심이 들어오면 일치입니다. 12px 열은 원본 중심과 거리만을 따로 측정했습니다. 연속 구간은 선수 표시가 있는 모든 표본에서 같은 추적 번호를 확인해야 합니다. 구간끼리 중첩됩니다.</p>`
    const first=a.clips.findIndex(split)
    for(const entry of selectFile.options)entry.hidden=entry.disabled=!split(a.clips[Number(entry.value)])
    if(selectFile.selectedIndex===-1||!split(a.clips[Number(selectFile.value)]))selectFile.value=String(first)
    drawClip()
  }
  $('#aerial-set').onchange=changeGroup
  selectFile.onchange=drawClip
  changeGroup()
}


function sensorView(d){
  const meta=d.top_view.sensor
  return panel('같은 팀의 전술 지표가 자료에 따라 얼마나 달라지나',
    note('이 표에서는 공급자의 영상 주석과 위성 위치 기록을 비교합니다. 선수 상자를 표시할 때도 센서 기록을 참고했으므로 두 자료의 차이만 볼 수 있습니다. 앱의 자동 인식 점수는 원본 영상에서 따로 계산합니다.',true)+
    `<div class="toolbar">${select('sensor-view','영상 주석',Object.entries(viewLabels),'top_view')}
      ${select('sensor-source','자료 범위',[['common','모든 조건에 공통인 선수·시각'],['full','각 조건에서 관찰한 전체']],'common')}</div>
      <div id="sensor-check" class="stack" aria-live="polite"></div>`+
    details('시각과 선수 연결 기준',
      `<p>공급자가 제시한 기준점 65개씩으로 카메라와 센서별 변환을 구했습니다. 드론 영상은 정사각형 상자 중심, 광각은 상자 아래의 중앙을 사용했습니다. GNSS 기록 ${num(meta.sourceRows)}행에서 서로 다른 기록이 겹친 ${num(meta.ambiguous)}개 시각과 관측이 없는 ${num(meta.gaps)}개 시각을 뺐습니다. 15분 중 ${num(meta.unique)}개 시각에 고유한 기록이 있었습니다.</p>
      <p>공식 파일의 재생 시각 그대로, 또는 두 카메라에서 원본 순번이 같다고 보고 3장마다 한 장씩 비교했습니다. 첫 180초에만 팀 내부에서 거리 중앙값의 합이 작은 순서로 11명을 일대일로 대응했습니다. 좌표 평행 이동과 시각 차이는 이 구간에서 고르고 고정했습니다. 보정이 정답이라는 보장은 없습니다.</p>
      <p>10초 뒤 조건은 비교용으로 어긋난 화면을 연결한 것입니다. 공통 조건은 다섯 비교에서 동일하게 남은 선수와 시각을 사용합니다. 전술 지표는 11명 모두 남아 있는 팀·시각별로 구합니다. 센서 기록의 문제와 같은 플레이가 반복해서 등장하는 점을 고려해야 합니다.</p>`),
    'SoccerTrack v1 · 첫 3분에서 대응표 고정 · 8분 30초부터 15분 직전까지 비교')+
    panel('30초 단위로 되짚기',`<div class="toolbar">${select('sensor-plan','시간 기준',Object.entries(calibrationLabels),'fixed')}</div>
      <div id="sensor-intervals"></div>`,
      '각 시간대에 대응하는 전체 기록을 사용합니다. 구간 경계에 걸치는 1초간 변위는 이 표에서 제외합니다.')
}
function bindSensor(d){
  const current=()=>d[$('#sensor-view').value]
  const hh=z=>share(z.direction,z.moves)
  const values=(k,r)=>[calibrationLabels[k],num(r.distance.n),metricM(r.distance.median),metricM(r.distance.p90),share(r.within2,r.distance.n),share(r.within5,r.distance.n)]
  const tactics=(name,r)=>[name,num(r.center.n),metricM(r.center.median),metricM(r.length.median),metricM(r.width.median),pct(r.pairs.f1)]
  function intervals(){
    const q=current().timeline[$('#sensor-plan').value]
    $('#sensor-intervals').innerHTML=table('구간별 위치와 전술 차이',['시작','전원 확인','팀 중심','길이','폭','근접 F1','개인 위치','방향 일치'],q.map(r=>[
      ...tactics(clock(r.start),r),metricM(r.distance.median),hh(r)
    ]))
  }
  function draw(){
    const d=current(),c=d.calibration
    const items=Object.entries(d[$('#sensor-source').value])
    const edited=d[$('#sensor-source').value].fixed
    $('#sensor-check').innerHTML=cards(
      stat('개인 위치 차이',metricM(edited.distance.median),'초반 대응표 고정 · 중앙값'),
      stat('이동 방향 일치',hh(edited),box(edited.direction,edited.moves)+'건 · ±30도'),
      stat('팀 폭 차이',metricM(edited.width.median),'양쪽 가장 바깥 선수 사이 · 중앙값'),
      stat('동료 근접 F1',pct(edited.pairs.f1),'팀 안에서 10m 이내인 쌍','warn')
    )+`<p>상단은 초반 대응표를 고정한 결과입니다. 첫 3분에 ${c.method==='order'?'프레임 순번':'파일 재생 시각'} 기준으로 ${num(c.replaced[c.method])}명의 번호를 다시 연결했습니다. 시각을 ${fmt(Math.abs(c.lag),1)}초 ${c.lag<0?'앞당겨':'늦춰'} 대응시켰고 위치는 ${metricM(c.norm)} 평행 이동했습니다.</p>`+
    table('선수별 위치 차이',['조건','선수·시점','중앙값','상위 10% 경계','2m 이내','5m 이내'],items.map(([k,r])=>values(k,r)))+
    table('11명 전원이 확인된 팀의 시점별 비교',['조건','팀·시점 수','팀 중심 차이','길이 차이','폭 차이','근접 F1'],items.map(([k,r])=>tactics(calibrationLabels[k],r)))+
    `<p>중심은 골키퍼를 포함한 11명의 평균입니다. 길이는 골대 방향, 폭은 측면 방향의 간격입니다. 팀 단위 위치 차이는 중앙값이며 근접 F1은 센서에서 가까운 동료 쌍을 영상에서도 찾아낸 정도입니다. 패스 의도를 판단하는 수치로 쓰기는 어렵습니다.</p>`+
    table('1초 이동과 가까운 동료 비교',['조건','변위 차이 중앙값','방향 일치 / 3m 이상 이동','방향 일치율','근접 정밀도','근접 재현율'],items.map(([k,r])=>[
      calibrationLabels[k],metricM(r.displacement.median),box(r.direction,r.moves),hh(r),pct(r.pairs.precision),pct(r.pairs.recall)
    ]))
    intervals()
  }
  $('#sensor-view').onchange=$('#sensor-source').onchange=draw
  $('#sensor-plan').onchange=intervals
  draw()
}

