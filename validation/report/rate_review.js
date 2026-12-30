const capOrder=[5,10,15,20,30,60]
const capName=v=>v+'Hz'+(v===60?' · 전부':v===15?' · 기본':'')
const capPassed={T:'일치',S:'전후 공',C:'접촉 후보',B:'공',P:'선수',M:'경기',X:'장면 없음'}

function speedReview(d){
  const def=d.items[15],full=d.items[60]
  const pp=v=>fmt(v*100,1)+'%p'
  const rows=fn=>capOrder.map(h=>[capName(h),...fn(d.items[h],h)])
  return cards(
    stat('타격 판독',num(def.ref)+'건',num(d.clips.length)+'개 단식 클립 · 같은 기준표'),
    stat('기본 15Hz',pct(def.score.recall),box(def.linked,def.ref)+'건 연결'),
    stat('전체 프레임',pct(full.score.recall),box(full.linked,full.ref)+'건 연결'),
    stat('두 타격 모두 확인',box(full.endpoints,full.exchange.ref),'원본 전체 · 연속한 쌍')
  )+
  panel('같은 영상에서 처리 주기만 바꾸면',
    performance('처리 상한별 타격 검출',capOrder.map(h=>[capName(h),d.items[h].score]))+
    table('기본 15Hz와 같은 타격끼리 대조',['처리 상한','입력 프레임','둘 다 일치','15Hz만','선택 조건만','둘 다 놓침','재현율 차이','95% 구간'],rows(({paired:p,frames:f},h)=>[
      num(f.frames),num(p.both),num(p.first),num(p.second),num(p.neither),h===15?'기준':pp(p.delta),
      h===15?'—':pp(p.lower)+' ~ '+pp(p.upper)
    ]))+
    `<p>원본은 초당 25~60장입니다. 앱의 파일 처리 상한만 바꿔 매번 새 분석을 시작했습니다. 60Hz는 모든 프레임을 처리합니다. 전체 입력에서 앞선 원본 실험과 타격 종류·코트 쪽·발생 및 판정 시각이 모두 일치한 영상은 ${box(full.samePriorActions,d.clips.length)}개입니다.</p>
    <p>처리 주기별로 기본과 같은 타격을 대조해 영상 단위로 1만 번 복원 추출했습니다. 표본이 작고 같은 경기에서 여러 영상이 나올 수 있습니다. 구간은 영상 간 편차를 살피는 용도입니다.</p>`,
   'RacketVision · 1080p · 코트 기준점 4개 수동 지정 · 앱 자동 분석 · AI 판독 타격과 코트 쪽 및 시각 ±0.2초 일치')+
  panel('타격과 다음 타격 사이',
    `<div class="toolbar">${select('cap-clip','영상 선택',d.clips.map(q=>[q.clip,`영상 ${q.clip} · ${fmt(q.fps,2)}fps · 타격 ${q.rates[15].outcomes.length}건`]),d.clips[0].clip)}</div>
     <div class="stack" id="cap-data" aria-live="polite"></div>`+
    table('시각과 코트 쪽이 일치한 연속 타격',['처리 상한','연속 쌍','두 타격 확인','코스 출력','같은 쌍 연결','근거 충족','판정 지연 중앙값'],rows(q=>[
      num(q.exchange.ref),num(q.endpoints),num(q.exchange.pred),num(q.exchange.adjacent),num(q.exchange.usable),timing(q.delay.medianAbs)
    ]))+
    `<p>한 코스는 앱이 연속한 두 타격을 연결한 경우입니다. 서로 이어지는지 확인했으며 착지 지점과 좌우 방향은 별도로 검수하지 않았습니다.</p>`)+
  panel('어디까지 관찰할 수 있었나',
    table('표시된 타격 주변의 증거',['처리 상한',...Object.values(strikeChecks)],rows(q=>Object.keys(strikeChecks).map(k=>num(q[k]))))+
    note('5Hz 간격은 약 0.2초입니다. 앱에서 타격으로 판정하려면 공을 접촉 전후로 두 번씩 확인하고 인접 관측의 간격이 0.145초 이하여야 합니다. 따라서 5Hz에서 공을 계속 찾아도 카메라 기반 타격 확인이 어렵습니다.',true)+
    details('시각 기준과 타격 종류별 확인율',
      table('성공 타격 수와 기준 수',['처리 상한','시각만','위치 + ±0.1초','판독 확실','서브','랠리','가까운 쪽','먼 쪽'],rows(q=>[
        box(q.timed,q.ref),box(q.strict,q.ref),...[q.high,q.serve,q.swing,q.bySide.near,q.bySide.far].map(s=>box(s.linked,s.ref))
      ]))))+
  panel('공 중심 비교 · 12px',
    table('각 주기에 입력한 시점과 모두에서 공통인 시점',['처리 상한','주석 프레임','보인 공','검출','재현율','공통 시점 일치','공통 정밀도','공통 재현율'],rows(({provider:r,common:c})=>[
      num(r.ref+r.hidden),num(r.ref),num(r.pred),pct(r.recall),box(c.tp,c.ref),pct(c.precision),pct(c.recall)
    ]))+
    `<p>전체 ${num(d.samples)}장 중 모든 주기에서 처리한 ${num(d.common)}장의 교집합을 구했습니다. 공통 시점은 그중 공급사가 표시한 ${num(def.common.covered)}장입니다. 각 주기에서 건너뛴 프레임은 음성으로 세지 않았습니다.</p>`)
}
function bindSpeedReview(d){
  function draw(){
    const c=d.clips.find(q=>q.clip===Number($('#cap-clip').value))
    const events=D.rallies.rows.filter(e=>Number(e.clip)===c.clip).sort((a,b)=>a.frame-b.frame)
    const label=code=>code==='T'?badge(capPassed.T):code==='S'?badge(capPassed.S,'warm'):esc(capPassed[code])
    const rows=events.map((e,j)=>[clock(e.t,3),ends[e.side],e.serve?'서브':'스윙',...capOrder.map(h=>label(c.rates[h].outcomes[j]))])
    $('#cap-data').innerHTML=table('타격별로 도달한 단계',['영상 시각','위치','종류',...capOrder.map(capName)],rows)+
      `<p>기준 타격마다 확인된 마지막 단계를 표시합니다. 전후 공은 접촉 전후에 공을 두 번씩 확인한 상태입니다. 실제 타격으로 기록하려면 거리와 방향 전환 등 추가 조건이 필요합니다.</p>`
  }
  $('#cap-clip').onchange=draw
  draw()
}

