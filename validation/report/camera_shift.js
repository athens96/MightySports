const cameraCells=['standard','detail-6','standard-10','detail']
const registrationName=k=>({standard:'기본 6Hz','detail-6':'정밀 6Hz','standard-10':'기본 10Hz',detail:'정밀 10Hz'})[k]
const caseName = q => '영상 '+String(q.clip+1).padStart(2,'0')+' · '+q.start+'~'+q.end+'번'
function cameraMovement(d,diagnostic){
  const coverage=cameraCells.map(k=>{
    const q=d[k]
    return [registrationName(k),num(q.samples),num(q.pairs),num(q.sameScene),num(q.mapped),num(q.usable.n),
      num(q.updated.n),num(q.carried.n),num(q.reset.n)]
  })
  const changes=cameraCells.map(k=>{
    const q=d[k].updated
    return [registrationName(k),num(q.n),metres(q.prior),metres(q.median),metres(q.difference),
      box(q.priorLarge,q.n),box(q.above[5],q.n),box(q.shift,q.n),num(q.aboveAndShift)]
  })
  const rates=cameraCells.flatMap(k=>['updated','carried','reset'].map(name=>{
    const label={updated:'새 기준 적용',carried:'기존 기준 유지',reset:'기존 행렬 없음'}[name]
    const q=d[k][name]
    return [registrationName(k),label,num(q.n),...Object.values(q.above).map(c=>countpct(c,q.n)),
       metres(q.p90),box(q.jump,q.direct)]
  }))
  return panel('카메라가 좌표를 갱신할 때',
    table('같은 선수들의 화면 간 변위',['모드','갱신 쌍','직전 기준','새 기준','두 기준 차이','직전 5m 초과','갱신 후 5m 초과','두 기준 차이 5m 초과','둘 다¹'],changes)+
    `<p>이전 화면과 번호가 같은 선수 4명 이상을 찾고 공식 상자의 아래 중앙을 발 위치로 놓았습니다. 그 위치를 전술판 좌표로 옮겨 선수별 변위를 측정한 뒤 화면 쌍마다 중앙값을 냈습니다.</p>
     <p>직전 기준은 카메라의 이동을 따라온 좌표계입니다. 새 기준은 지금 화면의 경기장 선 등을 다시 읽어 갱신한 좌표계입니다. 두 기준 차이는 같은 사진, 같은 발 위치를 두 방식으로 투영한 거리입니다. ¹ 갱신 후 변위와 두 기준 차이가 모두 5m를 넘은 경우입니다.</p>`+
    details('비교 가능한 장면과 이동량 분포',
      table('공통 선수의 범위',['모드','재현한 사진','인접 쌍','장면 유지','양쪽 보정','공통 4명 이상','갱신','유지','이전 행렬 없음'],coverage)+
      table('관측 간 이동량',['모드','보정 상태','쌍','3m 초과','5m 초과','10m 초과','변위 90백분위','급격한 공 이동 / 관측'],rates)+
      `<p>화면 목록의 첫 장과 장면 전환을 가로지르는 쌍은 제외합니다. 경기장 좌표를 새로 인식할 때까지 기존 기준을 유지할 수 있습니다. 공 이동은 양쪽 모두 직접 관측된 경우 앱의 기준인 3m + 초당 40m × 시간 차이를 넘었을 때 셉니다.</p>`)+
     note('공식 표시는 픽셀 단위 선수 상자와 추적 번호입니다. 이동량에는 선수 움직임과 상자 오차도 포함됩니다. 이전 좌표와 새 좌표 중 어디가 경기장 절대 위치에 더 정확했는지는 이 시험으로 판정할 수 없습니다.',true),
     'SportsMOT 15개 영상 · 기존 영상 분석을 다시 실행해 선수·공·판정의 일치를 확인했습니다. 두 기준 사이의 차이는 이후 패스 판정에 영향을 줄 수 있습니다.')+
   panel('공의 위치 변화로 판정이 중단된 순간',
    `<div class="line">${select('shift-case','패스와 처리 방식',shiftCases(d).map(([k,c],i)=>[i,caseName(c)+' · '+registrationName(k)]),0,true)}</div>
        <div class="stack" id="shift-data"></div>`,
    '판독한 패스와 선수가 일치하는 후보 중 공 위치의 급격한 변화로 앱이 멈춘 경우입니다. 같은 패스가 여러 조건에 나올 수 있습니다.')+
    (diagnostic?registrationTest(diagnostic):'')
}
function shiftCases(d){
  return cameraCells.flatMap(k=>d[k].cases.map(c=>[k,c])).sort(([,a],[,b])=>a.clip-b.clip||a.start-b.start)
}


function bindCameraMovement(d){
  const cases=shiftCases(d)
  const show=()=>{
    const [key,c]=cases[Number($('#shift-case').value)]
    const span=Math.max(c.limit,c.ball,c.viaMotion||0,c.position||0,c.registration||0,c.motion||0)
    const rows=[['공 이동 · 직전 기준',c.viaMotion,'cool'],['공 이동 · 갱신 후',c.ball,'warn'],
       ['판정 허용 이동량',c.limit,''],['선수 변위 · 직전 기준',c.motion,'cool'],['선수 변위 · 갱신 후',c.position,'warn'],
       ['동일한 발 위치의 두 좌표 차이',c.registration,'']]
    const bands=rows.filter(r=>Number.isFinite(r[1])).map(([name,n,cls])=>
      `<div class="bar"><span>${name}</span><b>${metres(n)}</b><div class="rail" aria-hidden="true">
        <span class="${cls}" style="width:${n/span*100}%"></span></div></div>`).join('')
    const what=c.updated?(c.old?'기준선 재인식':'이전 행렬 초기화 후 재인식'):'기존 기준 사용'
    $('#shift-data').innerHTML=`<p aria-live="polite">${registrationName(key)} · ${what} · 원본 ${c.i}번에서 ${c.j}번으로 이동 · 앱 시각 차이 ${fmt(c.dt,3)}초</p>
      <div class="bars">${bands}</div><p>공은 원본 화면에서 ${fmt(c.screen,1)}픽셀 이동했습니다. ${c.old?'같은 두 번째 사진의 공 중심을 이전 기준과 새 기준으로 옮기면 '+metres(c.ballUpdate)+' 차이 납니다.':'이전 행렬을 적용할 수 없었습니다.'}
      공통 선수는 ${num(c.shared)}명입니다. ${c.shared<4?'공통 선수가 4명 미만이라 선수 변위 집계에서 제외했습니다.':'선수 변위는 동일 추적 번호의 하단 중앙을 기준으로 합니다.'}</p>
      ${c.step>1?note('두 직접 관측 사이에 중간 표본이 있습니다. 이전 기준은 마지막 화면을 갱신하기 직전의 좌표계입니다.'):''}`
  }
  $('#shift-case').onchange=show
  show()
}
function registrationTest(d) {
  const overall=(k,q)=>{
    const left=q.original,right=q.alternative
    return [registrationName(k),num(q.labels),num(q.applied),
       num(left.linked),num(right.linked),num(q.gain),num(q.loss),num(left.unlinked),num(right.unlinked)]
  }
  const rows=cameraCells.map(k=>overall(k,d[k]))
  const others=cameraCells.map(k=>overall(k,d[k].other))
  const header=['모드','판독','갱신','기존 연결','실험 연결','새 연결','사라짐','기존 미연결','실험 미연결']
  const changes=cameraCells.flatMap(k=>d[k].changes.map(c=>[registrationName(k),caseName(c),
    c.gain?badge('새 연결'):badge('사라짐','warm'),reviewID(c),reviewTime(c.output),reviewLevels[c.grade]]))
  const side=cameraCells.map(k=>{
    const q=d[k],a=q.original,b=q.alternative
    const beforeAndAfter=id=>num(a[id])+' → '+num(b[id])
    return [registrationName(k),beforeAndAfter('predicted'),beforeAndAfter('tight'),beforeAndAfter('loose'),
      beforeAndAfter('turnovers'),beforeAndAfter('shots'),num(q.up),num(q.down)]
  })
  return panel('진단 실험 · 이전 위치도 현재 좌표계에 맞추면',
    table('이전 위치의 좌표 기준 재정렬',header,rows)+
    `<p>현재 관측은 고정하고, 카메라 기준이 바뀔 때 이전 짧은 이력의 공과 선수 발 위치를 새 좌표계로 환산했습니다. 각 시점까지 관측한 정보만 이용했습니다. 별도 대조군에서 환산을 생략하거나 단위 행렬을 적용했을 때 기존 판정이 그대로 나오는지도 확인했습니다.</p>`+
    details('실험 계기가 된 두 중계를 빼고 비교',table('나머지 세 중계의 대조',header,others)+
      `<p>도르트문트·샬케와 노리치·입스위치 두 중계에서 나온 모든 영상을 제외했습니다. 전체의 기본 동작을 본 뒤 만든 실험이므로 나머지 세 중계도 새로운 시험 자료로 간주하지 않습니다.</p>`)+
    details('변화한 판독과 다른 사건 검사',
      table('연결이 달라진 패스',['모드','클립 · 원본 프레임','차이','선수','연결된 쪽 시각','판독 확실성'],changes)+
      table('대조군에서 실험군으로 변한 판정',['모드','패스 출력','±0.3초 연결','±1초 연결','소유 전환 출력','슈팅 출력','연결 증가 클립','감소 클립'],side)+
      `<p>총 패스 수는 출력 개수입니다. 소유 전환과 슈팅은 사건 수가 달라졌는지만 살펴봤습니다. 이 두 사건에 대해 사람이 검수한 기준 기록은 없습니다.</p>`)+
    note('계산 방식을 바꿔 본 사후 진단입니다. 수동 판독 누락이나 투영 오차가 남아 있어 미연결 출력이 모두 잘못된 패스라고 할 수 없습니다. 현재 앱의 동작과 점수는 기존 열을 기준으로 보세요.',true),
    '기존 앱에서 추정한 박스·팀·선수·공·소유자를 고정하고 과거 좌표만 바꾼 뒤 동일한 사건 판정 함수를 호출했습니다.','camera-experiment')
}

