function stabilitySection() {
  const feeds=[
    ['축구 · SportsMOT',D.mot.soccer?.continuity.group],
    ['농구 · SportsMOT',D.mot.basketball?.continuity.group],
    ['축구 · 상부 D',D.film.soccer?.continuity.view.D],
    ['축구 · 전경 F',D.film.soccer?.continuity.view.F],
    ['농구 · 측면',D.film.auto?.continuity.view.side],
    ['농구 · 상부',D.film.auto?.continuity.view.top]
  ].filter(r=>r[1])
  const spans=['0.5','1','2','5']
  const heads=['영상',...spans.map(n=>n+'초'),'5초 내내 유지']
  const keep=field=>feeds.map(([name,d])=>[name,...spans.map(k=>pct(d[k][field],2)),box(d['5'][field==='kept'?'continuous':'halfHit'],d['5'].eligible)])
  const rows=feeds.flatMap(([name,w])=>['1','5'].map(k=>{
    const q=w[k]
    return [name,k+'초',num(q.eligible),num(q.first),num(q.dropped),num(q.switched),num(q.recovered),num(q.continuous)]
  }))
  return panel('같은 선수를 끊기지 않고 따라갔는가',
    table('모든 표본에서 위치와 ID 일치',heads,keep('kept'))+
    `<p>정답에서 해당 선수가 구간 내내 보이는 경우를 기준으로 합니다. 시작·끝이 모두 맞더라도 중간에 한 번 위치를 놓치거나 추적 번호가 바뀌면 연속 성공으로 세지 않습니다.</p>`+
    details('두 종목의 검사 간격을 0.5초로 맞춘 비교',
      table('0.5초마다 같은 수의 표본 검사',heads,keep('atHalf'))+
      `<p>5초라면 두 종목 모두 11개 시점만 확인합니다. 원래의 모든 표본에서 정답이 보이던 같은 구간을 사용합니다. 전체 처리 주기에서 놓치던 짧은 공백을 건너뛸 수 있습니다.</p>`)+
    details('끊긴 구간의 원인별 개수',
      table('추적 구간별 원인',['영상','길이','구간','처음 찾음','끝 누락','끝 번호 변경','중간 끊김','계속 일치'],rows)+
      `<p>처음 찾음은 처음에 정답 위치와 일치한 구간 수입니다. 뒤의 네 열을 더하면 처음 찾음이 됩니다. 끝 번호 변경은 양 끝을 다 찾았지만 번호가 다를 때, 중간 끊김은 양 끝 번호는 같지만 중간 표본이 다른 경우입니다.</p>`),
    '축구 6Hz, 농구 10Hz. 매 표본을 시작점으로 삼은 선수별 이동 구간입니다. 겹친 구간이 있어 고유 플레이 수와 다릅니다.')
}
function teamVideos() {
  const pairs=[
    ['축구 · 상부 D',D.film.soccer?.views.D],['축구 · 전경 F',D.film.soccer?.views.F],
    ['농구 · 측면',D.film.auto?.views.side],['농구 · 상부',D.film.auto?.views.top]
  ].filter(a=>a[1])
  const labels=['영상','클립','표본','선수 정밀도','선수 재현율','IDF1','공 일치','공 출력','공 기준','공 재현율']
  return panel('촬영 각도가 달라지면 결과도 바뀝니다',
    table('TeamTrack 시험 영상',labels,pairs.map(([name,d])=>[name,num(d.clips),num(d.samples),pct(d.player.precision,2),
       pct(d.player.recall,2),pct(d.id.f1,2),num(d.ball.tp),num(d.ball.pred),num(d.ball.ref),pct(d.ball.recall,2)]))+
    `<p>공 중심이 기준 상자 안에 들어간 경우만 일치로 판정했습니다. 같은 화면에서 실제 위치 표시가 없는 표본은 공 채점에서 제외했습니다. 선수는 모든 화면 상태를 포함합니다.</p>`+
    note('축구 상부 D 영상에서는 경기 중으로 판정한 표본이 없었습니다. 전경 F에서는 6,500 × 1,000 영상을 1,280 × 196으로 읽은 뒤 정지 화면으로 분류한 표본이 많았습니다. 이런 영상에서 만들어진 자동 전술 기록은 신뢰하기 어렵습니다.',true)+
    details('장면 분류와 공의 미표기 구간',
      table('장면 상태별 수',['영상','경기 중','코트 미보정','정지','확대','반복','기타','공 미표기','미표기 중 출력'],
       pairs.map(([name,v])=>[name,...['play','unmapped','frozen','close','repeat'].map(k=>num(v.states[k]||0)),
        num(v.samples-['play','unmapped','frozen','close','repeat'].reduce((a,k)=>a+(v.states[k]||0),0)),num(v.unknown),num(v.unlabelledCalls)]))+
      `<p>공과 선수 위치는 원본 CSV를 기준으로 삼았습니다. 시험 영상에 딸린 변환본과 대응되는 표본별 상자 좌표 차이도 확인했습니다. 정지 화면 표시는 프로그램의 분류입니다.</p>`),
     'TeamTrack 공식 시험 분할 · 축구 기본, 농구 자동 · 별도 기준점 없음. 같은 경기의 서로 다른 카메라 화면이 포함될 수 있습니다.')
}
function professional() {
  const f=D.footballBall,g=f['standard-0']
  if(!g)return ''
  const rows=Object.entries(f).map(([k,r])=>{
    const [mode,hz]=k.split('-')
    return [imgKeyNames[mode]+' · '+(hz==='0'?'독립 이미지':hz+'fps 가정'),num(r.samples),num(r.image.tp),
    num(r.image.pred),num(r.image.ref),pct(r.image.precision),pct(r.image.recall),box(r.hiddenCalls,r.hidden)]
  })
  return panel('축구 중계 연속 사진',
     table('Infactory 축구 중계 이미지',['조건','표본','일치','출력','보이는 장면','정밀도','장면 재현율','비표시 중 출력'],rows)+
     `<p>기본 설정에서 촬영 순서를 사용하지 않고 매 장면 새로 검출했습니다. 한 개만 표시된 장면은 ${box(g.one.tp,g.one.ref)}개, 여러 개 표시된 장면은 ${box(g.many.tp,g.many.ref)}개가 맞았습니다. 여러 공 중 어느 하나를 맞혀도 장면당 1건입니다. 모든 기준 상자를 분모로 하면 ${box(g.object.tp,g.object.ref)}건입니다.</p>`+
     note('원본 프레임 주기가 기재되지 않아 25fps 및 30fps 가정은 시간 순서의 영향을 확인하는 보조 실험입니다. 기본 분석은 초당 6장, 정밀 분석은 초당 10장을 선택하므로 표본 구성이 달라집니다.'),
     'Infactory · 원본 목록에 있는 10개 영상의 1,450장. 공이 없다고 표시된 장면에서 출력한 경우도 정밀도에 반영했습니다.')
}
function camera(params){
  const pairs=[['축구',D.mot.soccer],['농구',D.mot.basketball]].filter(a=>a[1])
  const q=D.photos,r=q.app
  const tables=table('SportsMOT 영상 위치와 추적',['종목','원본 수','클립','분석 표본','일치','출력','기준','정밀도','재현율','IDF1'],
    pairs.map(([s,v])=>[s,num(v.sources),num(v.clips),num(v.samples),num(v.player.tp),num(v.player.pred),num(v.player.ref),pct(v.player.precision),pct(v.player.recall),pct(v.id.f1)]))
  const lead=heading('영상 · 원본 카메라 기준','선수와 공을 직접 찾은 결과','동영상에서 자동 검출한 위치를 원본 프레임의 정답과 비교했습니다. 선수 위치가 맞아도 같은 선수를 계속 따라간다는 보장은 없습니다.',go('projection','경기장 보정 확인'))
  const athlete=panel('선수 위치와 추적 번호 일치도',tables+
      `<p>화면에서 선수와 정답의 상자가 차지하는 교집합을 합집합으로 나눈 값이 0.5 이상일 때 일대일로 연결했습니다. IDF1은 클립 전체에서 기준 선수와 프로그램 번호를 일대일로 묶은 뒤 계산한 F1입니다. 등번호를 읽었는지 평가하는 수치는 아닙니다.</p>`+
      details('번호 분할과 전환',
        table('프로그램 번호와 정답 수',['종목','기준 번호','출력 번호','빠른 번호 변경','번호 일치 표본','코트 미보정'],
        pairs.map(([s,v])=>[s,num(v.tracks),num(v.identity.ids),num(v.identity.changes),num(v.id.tp),num(v.states.unmapped||0)]))+
        `<p>빠른 번호 변경은 같은 장면의 동일 기준 선수를 0.55초 안에 다시 찾았을 때 추적 번호가 달라진 경우입니다. 기준 번호는 클립마다 별도 집계합니다. 코트 미보정은 화면 위치는 있지만 경기장 좌표가 확정되지 않은 상태입니다.</p>`),
        'SportsMOT 검증 분할 · 원본 25fps, 축구 6Hz와 농구 10Hz로 처리. 이 표에는 공급자가 표시한 선수 위치와 추적 번호만 사용했습니다.')+
    stabilitySection()
  const phone=panel('스마트폰 축구 사진에서 작은 공 찾기',performance('축구공 후보별 결과',[
      ['프로그램 최종 출력',r],['전용 검출기 1순위',q.expert],['전용 검출기 모든 후보',q.candidates]])+
      `<p>작은 공은 긴 변이 원본 16px 이하인 상자입니다. 최종 출력에서 작은 공 ${box(r.smallHits,r.smallRef)}개, 나머지 공 ${box(r.tp-r.smallHits,r.ref-r.smallRef)}개를 찾았습니다. 공이 표시되지 않은 ${num(r.empty)}장에서 프로그램이 공을 출력한 경우는 ${num(r.absentCalls)}장입니다.</p>
        <p>전용 검출기 1순위만 택하면 공을 더 찾지만 빈 화면의 출력도 ${num(q.expert.absentCalls)}장으로 늘어납니다. 모든 후보는 한 장에 여러 개가 나올 수 있습니다.</p>`,
      'box2boxcam · 사람이 검토한 시험 이미지 396장. 영상을 연속으로 이어 붙이지 않고 각 사진에서 새로 시작했습니다.')
   const views={
     tracking:['선수와 추적',athlete],
     passes:['중계 패스',available(D.broadcast,passComparison)],
     ...(D.trial?{trial:['다른 중계 15개',trialBoard(D.trial)]}:{}),
     ...(D.tac||D.gate?{replays:['라이브·리플레이',replaysPanel()]}:{}),
     field:['고정 카메라',teamVideos()],
     ...(D.aerial?{aerial:['드론·광각',aerialPanel(D.aerial)]}:{}),
     ...(D.cells?{cells:['원거리 검출',cellBoard(D.cells)]}:{}),
     ...(D.area?{area:['공과 전술판',areaPanel()]}:{}),
     ...(D.orb?{orb:['원거리 공 추적',orbPanel()]}:{}),
     ...(D.athletes?{tracks:['선수 경로 재생',athletePanel(D.athletes)]}:{}),
     ...(D.width?{width:['팀 폭·간격',widthPanel(D.width)]}:{}),
     ...(D.satellite?{satellite:['센서와 전술',sensorView(D.satellite)]}:{}),
     ball:['중계 공',professional()+ballStages(D.specialist)],
     phone:['스마트폰',phone]
   }
   page.innerHTML=lead+studyViews('영상 검사 항목',views,true)+sourceFoot('SportsMOT · TeamTrack · SoccerTrack · TACDEC · Infactory · box2boxcam')
   connectViews(params,{views,bind:{
      aerial:()=>bindAerial(D.aerial),cells:()=>bindCells(D.cells),area:()=>bindArea(D.area),
      orb:()=>bindOrb(D.orb),tracks:()=>bindAthletes(D.athletes),width:()=>bindWidth(D.width),
      satellite:()=>bindSensor(D.satellite),passes:()=>{if(D.broadcast)bindPassComparison(D.broadcast)},
      replays:()=>bindReplays(),trial:()=>bindTrial(D.trial)
   }})
}

function ballStages(s){
  if(!s)return ''
  const labels={play:'경기 화면',close:'근접 화면',off:'경기 외 화면'}
  const total=s.total
  const dropped=s.states.close.before.ref+s.states.off.before.ref
  const rows=Object.entries(s.states).map(([k,v])=>[
     labels[k],num(v.all),num(v.before.ref),num(v.before.tp),num(v.after.tp),
     num(v.gained),num(v.lost),box(v.emptyAfter,v.hidden)
  ])
  const repeated=Object.entries(s.serial).map(([k,v])=>{
    const [mode,hz]=k.split('-')
    return [imgKeyNames[mode]+' · '+hz+'fps 가정',num(v.before.ref),num(v.before.tp),num(v.after.tp),num(v.gained),num(v.lost),
       box(v.emptyBefore,v.hidden),box(v.emptyAfter,v.hidden)]
  })
  return panel('공을 놓친 단계 추적',
   `<p>기본 모드가 놓친 ${num(total.before.fn)}장 중 ${num(dropped)}장(${share(dropped,total.before.fn)})은 근접 또는 경기 외 화면으로 분류됐습니다. 같은 사진을 전용 검출기에 직접 넣고 최상위 후보 하나를 대조했습니다.</p>`+
   table('화면 분류와 공 후보',['앱 분류','사진','공 표시','앱 일치','전용 1순위 일치','추가 적중','새 누락','전용 빈 화면 출력'],rows)+
   performance('전용 검출기 진단',[['앱 최종 출력',total.before],['전용 검출기 1순위',total.after]])+
   note(`공이 보이지 않는 ${num(total.hidden)}장 중 앱은 ${num(total.emptyBefore)}장, 전용 검출기 1순위는 ${num(total.emptyAfter)}장에서 위치를 출력했습니다. 전용 검출기 모든 후보 중 하나라도 맞은 사진은 ${num(s.ceiling)}장입니다. 전용 검출기 결과는 원인 분석용입니다.`,true)+
   details('동일한 프레임에서 연속 처리의 영향',table('연속 처리 전후',['조건','공 표시','한 장씩 일치','연속 일치','추가 적중','새 누락','한 장씩 빈 화면 출력','연속 빈 화면 출력'],repeated)+
    `<p>각 시간 가정에서 최종적으로 선택된 같은 사진끼리 비교했습니다. 한 장씩 처리한 두 모드의 채점 결과가 완전히 같은 영상은 ${num(s.identical)}개입니다. 추가 적중과 새 누락을 함께 확인하세요.</p>`),
   'Infactory · 빈 화면은 공이 없다고 표시된 장면입니다. 장면 분류는 프로그램이 정했으며 촬영 구도에 대한 외부 정답은 없습니다.','specialist')
}

