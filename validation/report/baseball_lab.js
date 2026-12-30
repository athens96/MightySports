const pitchers={pitcher:'투수',batter:'타자',catcher:'포수'}
const ballLevels={test:'시험',val:'검증',train:'학습 분할 · 참고'}
const batteryOptions={learned:'역할 분류기 사용',rules:'규칙만 사용'}
function batteryPanel(d){
  return panel('투수·타자·포수를 동시에 구분했나',
    note('실제 야구 중계 사진을 한 장씩 분석했습니다. 매번 앱의 분석 상태를 새로 만들고 사람 검출과 선수 역할 표시를 확인했습니다. 공 궤적과 투구 판정에는 연속 화면이 필요합니다.')+
    `<div class="toolbar">
      ${select('battery-split','자료 분할',Object.entries(ballLevels),'test')}
      ${select('battery-arm','역할 구분',Object.entries(batteryOptions),'learned',true)}
      ${select('battery-dedup','중복 처리',[['total','분할 원자료'],['unique','동일 픽셀 모두 제외']],'total')}
    </div><div id="battery-metrics" class="stack" aria-live="polite"></div>
    <div class="toolbar">${select('battery-filter','한쪽 이상 놓친 사진',
       [['all','전체 실패 사례'],['yes','분류기만 성공'],['no','규칙만 성공'],['both','둘 다 누락'],['other','세 역할 주석 불충분']],'all',true)}
    </div><div id="battery-cases"></div>`+
    details('형식과 판정 근거',
      `<p>총 ${num(d.images)}장 중 파일 해시가 다른 사진은 ${num(d.files)}장, 디코딩한 픽셀 기준으로는 ${num(d.pixels)}장입니다. 같은 픽셀이 반복되는 사진은 중복 제외 조건에서 모두 뺐습니다. 번호와 시간 간격이 일치한다는 근거가 없어 사진을 이어 붙이지 않았습니다. 유사한 사진이 같은 경기에서 나왔을 수 있습니다.</p>
      <p>평가한 사진은 모두 첫 입력입니다. 동일한 사진에서 첫 사람 검출기 출력만 재사용합니다. 각 분할의 처음·중간·끝 세 장은 사람 검출부터 독립 실행해 결과를 비교했습니다. 역할을 지정하기 전 사람 검출, 화면에 최종 표시된 인물 위치, 역할과 위치가 동시에 맞는 경우를 구분합니다.</p>
      <p>전체 세 역할이 각 1명씩 표시된 사진에 한해 세 명 동시 인식을 계산합니다. 개별 평가는 표시된 각 역할을 분모로 둡니다. 주석과 예측의 IoU 0.5를 기준으로 짝을 일대일로 정합니다. 검출 상자 중심이 기준 상자 안에 드는 조건은 보조 비교입니다. 원본이 없는 중복 표지 파일 1개는 같은 내용인지 확인하고 중복 집계하지 않았습니다.</p>`),
    'BaseballCV PHC · 960 × 540 입력 · 현재 모델과 역할 가중치를 뺀 기존 규칙 비교')
}
function bindBattery(d){
  const data=()=>d.groups[$('#battery-split').value]
  function drawCases(){
    const k=$('#battery-arm').value,f=$('#battery-filter').value
    const cases=data().misses.filter(q=>{
      if(!q.unique&&$('#battery-dedup').value==='unique')return false
      if(f==='all')return true
      if(f==='other')return !q.triple
      if(!q.triple)return false
      return f==='yes'?q.learned.all:f==='no'?q.rules.all:!q.learned.all&&!q.rules.all
    })
    const roleText=v=>v===null?'주석 없음':v?'일치':'불일치'
    const pass=(q,arm)=>q.triple?yn(q[arm].all,'성공','실패'):'보류'
    const lines=cases.map(q=>{
      const a=q[k]
      return [esc(q.key),pass(q,'learned'),pass(q,'rules'),...[1,0,2].map(j=>roleText(a.hit[j])+' · '+fmt(a.best[j],2)),esc(a.view)]
    })
    $('#battery-cases').innerHTML=`<p>${num(lines.length)}장 · ${batteryOptions[k]} 조건에서 지정한 역할의 최대 IoU입니다. 역할 출력이 없으면 —로 표시합니다.</p>`+
       table('세 역할 인식 실패 사진',['사진','분류기','규칙','투수','타자','포수','화면 유형'],lines,'freeze tall')
  }
  function draw(){
    const k=$('#battery-arm').value,z=data()[$('#battery-dedup').value],v=z[k]
    const roles=Object.entries(pitchers).map(([id,title])=>{
      const a=v.roles[id]
      return [title,num(a.ref),num(a.raw),num(a.located),num(a.pred),num(a.tp),pct(a.precision),pct(a.recall),num(a.center)]
    })
    const q=Object.entries(batteryOptions).map(([key,title])=>{
      const y=z[key]
      return [title,num(y.views.plate??0),num(y.allLocated),num(y.allNamed),share(y.allNamed,z.trios),num(y.allCenter)]
    })
    $('#battery-metrics').innerHTML=cards(
      stat('세 역할 표지',box(z.trios,z.n),'선수 위치가 표시된 사진'),
      stat('세 위치 일치',box(v.allLocated,z.trios),'최종 표시 · 역할 무시'),
      stat('위치와 역할 모두 일치',box(v.allNamed,z.trios),share(v.allNamed,z.trios)+' · '+batteryOptions[k]),
      stat('포수 위치와 역할',box(v.roles.catcher.tp,v.roles.catcher.ref),'포수 주석이 있는 사진'))+
    table('투수 타자 포수 인식 단계',['역할','주석','첫 위치','표시 위치','역할 출력','역할 일치','정밀도','재현율','중심 기준 일치'],roles)+
    table('세 명 모두의 일치',['처리','홈 화면 전체','세 위치','세 역할','일치율','중심 기준 세 역할'],q)+
    `<p>세 역할을 동시에 맞힌 사진 중 분류기와 규칙 쪽 공통은 ${num(z.both)}장, 분류기만 ${num(z.learnedOnly)}장, 규칙만 ${num(z.ruleOnly)}장입니다. 어느 쪽도 모두 맞히지 못한 사진은 ${num(z.neither)}장입니다. 홈 화면 전체는 세 역할 표지 여부와 관계없이 화면 유형을 홈으로 판정한 횟수입니다.</p>`
    drawCases()
  }
  for(const k of ['split','arm','dedup'])$('#battery-'+k).onchange=draw
  $('#battery-filter').onchange=drawCases
  draw()
}


const diamondGroups={
  all:'전체 사진',one:'공 표지 1개',multiple:'공 표지 2개 이상',
  near:'공이 미트 가까이',far:'공이 미트에서 멀리',
  similar:'학습 사진과 밝기 유사',different:'학습 사진과 밝기 차이 큼',
  triple:'세 역할 표지 있음',official:'세 역할 원본 분할도 일치',
}
function diamondPanel(d) {
  const t=d.groups.test
  return panel('한 화면에서 공과 선수 세 명을 함께 찾았나',
    note('공을 찾는 보조 모델을 새로 학습해 정지 사진으로 비교했습니다. 선수는 앱의 역할 분류기를 그대로 사용했습니다. 연속 투구 사진 탭에서 기존 앱의 영상용 공 검출 결과도 확인할 수 있습니다.')+
    `<div class="toolbar">
      ${select('diamond-split','통합 분할',[['test','시험'],['val','검증 · 기준점 선택']],'test')}
      ${select('diamond-set','사진 조건',Object.entries(diamondGroups),'all',true)}
    </div><div class="stack" id="diamond-results" aria-live="polite"></div>`+
    note(`시험 ${num(t.all.n)}장 중 ${num(t.similar.n)}장은 학습 사진 한 장 이상과 화면 밝기 분포가 비슷했습니다. 차이가 큰 사진은 ${num(t.different.n)}장입니다. 다른 구장이나 다른 시즌에 그대로 적용하기 어렵습니다. 모든 사진에 공이 표시돼 있어 공이 안 보일 때 오경보가 얼마나 생길지는 알 수 없습니다.`,true)+
    details('같은 사진을 합친 방법과 위치 판정',
       `<p>세 묶음의 야구 사진을 파일과 디코딩한 픽셀로 비교했습니다. 전체 ${num(d.index.images)}장 중 공 표시가 있는 ${num(d.images)}장을 썼습니다. 주석이 두 형식에 모두 있는 ${num(d.index.totals.joint)}장은 공 표지 ${num(d.index.totals.paired)}개의 위치와 크기를 1픽셀 이내로 대조했습니다. 한 곳이라도 시험에 들어간 사진은 통합 시험으로, 나머지 중 검증에 속한 사진은 통합 검증으로 옮겼습니다.</p>
        <p>${num(d.train)}장으로 작은 물체의 밝기와 채도 패턴을 학습했습니다. 화면 좌표를 추가한 조건도 별도로 학습했습니다. 검증 ${num(d.tune)}장의 F1에 따라 ${num(d.trees)}개 트리 중 필요한 찬성표 수를 정했습니다. ‘기준 통과’ 행은 그보다 적으면 출력을 보류합니다. 순위가 높은 후보 하나의 중심이 공 경계 상자 안에 있어야 맞은 것으로 셉니다. 한 사진에서 공 두 개를 맞힌 것으로 집계될 수 없습니다.</p>
        <p>미트 근처는 공과 가장 가까운 미트 중심까지 거리가 그 미트 상자의 대각선 길이 이내인 경우입니다. 미트와 단일 공이 모두 표시된 사진만 대상으로 합니다. 밝기 유사는 32 × 18 회색조 화면과 가장 가까운 학습 사진 사이의 픽셀 밝기 오차 제곱평균제곱근이 12 이내인 경우입니다.</p>
        <p>세 역할 원본 분할도 일치하는 조건은 PHC의 시험 또는 검증에 실제로 포함된 사진에 한정합니다. 모든 결합은 동일 파일에서만 수행합니다. 이 비교는 경기별 독립 시험이나 타격·투구 시점 검증이 아닙니다.</p>`),
    'BaseballCV · 공 표지와 선수 역할 표지 대조 · 1,280 × 720 정지 사진')
}
function bindDiamond(d) {
  const labels={rule:'밝기·형태 규칙',football:'축구 공 검출기 참고',patch:'공 주변 화소',position:'화소 + 화면 위치',
    patchT:`화소 · 기준 통과 (${d.methods.patch.tuned.minimum}표)`,positionT:`위치 포함 · 기준 통과 (${d.methods.position.tuned.minimum}표)`}
  function draw(){
    const split=$('#diamond-split').value, set=$('#diamond-set').value
    const m=d.groups[split][set],a=m.arms
    const arms=Object.entries(labels)
    const p=m.pair
    $('#diamond-results').innerHTML=
       cards(stat('분석한 사진',num(m.n),`표시된 공 ${num(m.refs)}개`),
             stat('화소 + 위치 1순위',share(a.position.tp,m.n),`${num(a.position.tp)}장 위치 일치`),
             stat('세 역할 모두 일치',share(m.roles,m.triples),box(m.roles,m.triples)+'장'),
             stat('세 역할과 공 모두',share(a.position.joint[0],m.triples),box(a.position.joint[0],m.triples)+'장 · 화소 + 위치'))+
       performance('정지 사진에서 공 1개를 찾는 조건',arms.map(([k,t])=>[t,a[k]]))+
       `<p>표의 기준은 표시된 공 개수입니다. 공을 한 개라도 찾은 사진은 별도로 셌습니다. 같은 사진에서 화소와 위치 포함 모델이 모두 맞힌 경우는 ${num(p[0])}장, 화소만 ${num(p[1])}장, 위치 포함만 ${num(p[2])}장, 둘 다 놓친 경우는 ${num(p[3])}장입니다.</p>`+
       table('한 장에서 투수와 타자, 포수, 공을 동시에 맞힌 횟수',['공 인식 조건','세 역할과 공','세 역할만','공만','모두 미충족','동시 일치율'],
          arms.map(([k,t])=>[t,...a[k].joint.map(num),share(a[k].joint[0],m.triples)]))+
       `<p>세 역할이 각각 한 명씩 표시된 ${num(m.triples)}장에 한정합니다. 사람이 셋 모두 해당 역할과 위치까지 맞아야 세 역할 성공입니다. 공만 맞은 경우에도 일부 선수가 맞았을 수 있습니다.</p>`+
       details('후보를 늘리면 정답이 들어 있는가',
          bars([['화소 · 상위 5개',ratio(a.patch.any5,m.n),box(a.patch.any5,m.n)],
                ['위치 포함 · 상위 5개',ratio(a.position.any5,m.n),box(a.position.any5,m.n)],
                ['최대 480개 전부',ratio(m.possible,m.n),box(m.possible,m.n)],
                ['축구 검출기 후보 전체',ratio(a.football.any,m.n),box(a.football.any,m.n)]])+
          '<p>후보 중 하나라도 맞은 사진 수입니다. 후보를 추려 실제로 표시한 결과는 위 표에 따로 있습니다.</p>')
  }
  for(const id of ['diamond-split','diamond-set'])$('#'+id).onchange=draw
  draw()
}

