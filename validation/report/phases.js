const phaseTerms={build_up:'후방 전개',create:'공격 전개',finish:'마무리',direct:'직접 전개',transition:'자기 진영 탈취 후 전환',quick_break:'상대 진영 탈취 후 전환',set_play:'세트피스',chaotic:'경합',
  high_block:'높은 블록',medium_block:'중간 블록',low_block:'낮은 블록',defending_direct:'직접 전개 수비',defending_transition:'자기 진영발 전환 수비',defending_quick_break:'상대 진영발 전환 수비',defending_set_play:'세트피스 수비'}
const phaseTypes={counter:'탈취 후 전환 두 종류',direct:'직접 전개',low:'낮은 블록',mid:'중간 블록',high:'높은 블록'}
const phasePolicies={inside:'국면 안',plus3:'끝난 뒤 3초까지',plus6:'끝난 뒤 6초까지',sustained:'2초 연속 확인',ties:'공동 1순위 포함',opposite:'팀 바꾸기',late:'60초 순환 이동'}
const phaseViewModes=[['seen','감지 좌표'],['all','추정 포함']]
const phaseName=k=>{
  if(k==='gap')return '국면 미연결'
  const [role,typ]=k.split('.')
  return (role==='attack'?'공격 · ':'수비 · ')+phaseTerms[typ]
}
function phaseView(){
  const styles=Object.keys(F.phases.cells.seen.matrix)
  return panel('전술 후보가 처음 나타난 시점',`<div class="toolbar">
    ${select('phase-track','위치 입력',phaseViewModes,'seen')}
    ${select('phase-filter','비교할 전술',Object.keys(phaseTypes).map(k=>[k,styleNames[k]]),'counter')}
    </div><div id="phase-main" aria-live="polite"></div>`,
    '호주 A리그 20경기 · 초당 10회 좌표 입력 · 1초 간격으로 두 팀을 확인했습니다. 같은 전술이 단독 1순위로 이어지는 동안 처음 나온 시각만 셉니다.','external-phases')+
    panel('외부 기록과 같은 팀·전후반에서 만나는가','<div id="phase-conditions"></div>',
      '긴 패스는 받은 뒤에 판정될 수 있어 허용 시차를 나누었습니다. 각 행의 표시와 국면은 일대일입니다. 조건을 바꾸면 연결 상대도 바뀔 수 있습니다.')+
    gatePanel()+
    panel('18개 전술의 표시 당시 경기 상황',`<div class="toolbar">${select('phase-name','전술판 단독 후보',styles.map(k=>[k,styleNames[k]]),'direct')}</div>
     <div id="phase-distribution"></div>`,
     '같은 국면에서 여러 번 표시될 수 있습니다. 비교할 직접 대응 유형이 없는 경우도 문맥만 살펴볼 수 있습니다.')
}

function bindPhases(){
  const d=F.phases
  function draw(){
    const mode=$('#phase-track').value,k=$('#phase-filter').value
    const values=d.cells[mode],data=values.results[k],m=data.stats
    const row=m.inside
    const limits=Object.entries(phaseTypes).map(([id,name])=>{
      const q=values.results[id].stats.inside
      return [styleNames[id],name,num(q.pred),num(q.ref),num(q.tp),pct(q.precision),pct(q.recall)]
    })
    const sub=Object.entries(data.groups).map(([code,part])=>
        `${phaseTerms[code]} ${box(part.inside,part.n)}개`).join(' · ')
    $('#phase-main').innerHTML=cards(stat('새로 표시',num(row.pred)+'회',num(row.gamesWithOutput)+'경기 · '+styleNames[k]),
       stat('국면 안 첫 표시',num(row.tp)+'회',num(row.gamesWithHit)+'경기에서 연결'),
       stat('외부 국면 중 연결',pct(row.recall),box(row.tp,row.ref)+'개','warn'),
       stat('시작 후 경과',Number.isFinite(data.first)?fmt(data.first,2)+'초':'—','연결된 구간 중앙값'))+
       table('첫 표시와 국면 안 대조',['프로그램','비교 국면','첫 표시','외부 국면','연결','표시 중 연결','국면 중 연결'],limits)+
       `<p>${sub}. 정수 초가 실제로 있던 구간은 ${box(data.conditions.sampled,row.ref)}개입니다. 전체 구간 중 연결 비율의 경기 단위 재표집 95% 구간은 ${range(row.byMatch,2)}입니다.</p>`+
       note('외부의 경기 국면과 프로그램이 보는 동작은 정의가 다릅니다. 전방 압박은 높은 수비 위치 외에 직접 접근도 요구합니다. 직접 전개에는 실패한 패스도 있습니다. 감독의 의도를 평가하지 않습니다.',true)
    $('#phase-conditions').innerHTML=table('시간과 팀 조건 민감도',['연결 기준','일치','표시','국면','표시 중 연결','국면 중 연결'],Object.entries(phasePolicies).map(([id,name])=>{
      const q=m[id]
      return [name,num(q.tp),num(q.pred),num(q.ref),pct(q.precision),pct(q.recall)]
    }))+
    `<p>3초까지 허용했을 때 ${num(data.conditions.late3)}개는 국면이 끝난 뒤에 연결됐습니다. 2초 연속 조건은 연달아 두 번 단독 1순위가 된 뒤 두 번째 시각으로 확인합니다. 팀 교환과 각 전후반 안에서 60초를 더한 시각은 우연히 겹칠 여지를 살피는 조건입니다.</p>`+
    details('경기별 확인',table('경기별 국면과 지연',['경기','표시','국면','국면 안','3초 허용','국면 안 비율'],data.games.map(q=>[
      esc(d.names[q.key]),num(q.pred),num(q.ref),num(q.tp),num(q.plus3),pct(q.recall)])))
    distribution()
  }
  function distribution(){
    const z=d.cells[$('#phase-track').value],name=$('#phase-name').value
    const m=z.matrix[name],total=Object.values(m).reduce((x,y)=>x+y,0)
    const lists=Object.entries(m).sort((a,b)=>b[1]-a[1])
    $('#phase-distribution').innerHTML=`<p>${num(d.n)}개 외부 국면 · 전체 단독 1순위 ${num(z.seconds)}팀·초 · 연속 표시를 묶으면 ${num(z.episodes)}회 · 선택한 유형 ${num(total)}회</p>`+
     (total?bars(lists.map(([k,n])=>[phaseName(k),ratio(n,total),num(n)+'회',k.startsWith('defend.')?'cool':''])):note('이 설정에서 단독 1순위로 확인된 사례가 없습니다.'))
  }
  $('#phase-name').onchange=distribution
  $('#phase-filter').onchange=()=>{
    $('#phase-name').value=$('#phase-filter').value
    draw()
  }
  $('#phase-track').onchange=draw
  bindGates()
  draw()
}

