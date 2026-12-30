function nba() {
  const a=D.nba['25'],b=D.nba['10']
  const data=p=>[['25Hz · '+p,a],['10Hz · '+p,b]]
  const rates=(k,p)=>data(p).map(([name,v])=>[name,v[k]])
  return cards(stat('NBA 경기',num(a.games),num(a.windows)+'개 공격 구간'),
    stat('소유자 교체 정밀도',pct(a.transfer.precision),box(a.transfer.tp,a.transfer.pred)+'건 · 25Hz'),
    stat('소유자 교체 재현율',pct(a.transfer.recall),box(a.transfer.tp,a.transfer.ref)+'건 · 25Hz'),
    stat('돌파 동작 연결',pct(a.drive.recall),box(a.drive.tp,a.drive.ref)+'건 · 다른 정의','warn'))+
  panel('농구 좌표와 수기 기록 대조',performance('경기 좌표 분석 결과',[
    ...rates('transfer','소유자 교체'),...rates('owner','드리블·홀드 소유자'),...rates('drive','돌파 구간과 진입 시각')])+
    `<p>패스 구간에서 소유자 두 명과 교체 시각의 중간점이 ±0.6초 안에 맞으면 연결했습니다. 공격수 명단과 방향, 선수·공 좌표는 주어진 조건입니다. 기준 자료의 소유자와 결과는 계산 후에 대조했습니다.</p>
     <p>돌파는 앱이 페인트 구역 진입을 확인한 시점이 수기 DRIVE 구간 앞뒤 0.6초 안에 있고 같은 선수일 때 연결했습니다. 돌파 후 진입하지 않는 경우도 있어 동작 분류 정확도로 볼 수 없습니다.</p>`+
    details('표본과 공 소유자 기준',`<p>NBA SportVU와 PLOS ONE 연구 부록에서 경기 ID, 공격 구간과 시계가 함께 확인된 공격만 대조했습니다. 25Hz 원본 좌표 ${num(a.stamps)}개 중 주석과 시각이 겹치는 ${num(a.common)}개로 소유자를 확인했습니다. 10Hz에서 겹친 시점은 ${num(b.common)}개입니다. 주석 시각 반올림 차이는 최대 ${num(a.maxRound)}ms였습니다.</p>
     <p>NBA 코트를 28 × 15m로 정규화했습니다. 공 높이가 8피트 이내, 가장 가까운 선수까지 1.15m 이내, 다음 선수와의 거리 차가 0.25m 이상일 때만 공 소유 후보로 썼습니다. 소유자 비교는 드리블과 홀드 표본만 대상으로 합니다.</p>
     <p>교체 재현율의 경기 단위 재표집 95% 구간은 25Hz에서 ${range(a.bootstrap.transfer.recall)}, 10Hz에서 ${range(b.bootstrap.transfer.recall)}입니다.</p>`+
      performance('연구 선별 조건별 교체 비교',[['컷 연구 · '+num(a.study.cut.n)+'개 공격',a.study.cut.transfer],['스폿업 연구 · '+num(a.study.spot.n)+'개 공격',a.study.spot.transfer]]))+
      note('연구자가 선별한 공격 구간입니다. 전체 시즌의 모든 공격이나 영상만 입력한 조건까지 대표하지는 않습니다. 스크린과 수비 전환 등은 기준 자료와 뜻이 일치하지 않아 여기서 채점하지 않았습니다.'))
}
function hoopCameras(){
  const names={side:'측면',top:'상부'}
  const rows=Object.entries(filmKeyNames).filter(([k])=>D.film[k]).flatMap(([k,label])=>Object.entries(names).map(([v,name])=>{
    const group=D.film[k],r=group.views[v]
    return [label+' · '+name,num(r.samples),pct(r.player.precision),pct(r.player.recall),pct(r.id.f1),pct(group.continuity.view[v]['2'].kept),box(r.ball.tp,r.ball.ref),num(r.ball.pred),pct(r.ball.precision,2)]
  }))
  const v=D.film.auto?.views.side,d=v?.audit
  return panel('실제 농구 영상에서의 판독',
    table('농구 화면별 성능',['조건','표본','선수 정밀도','선수 재현율','IDF1','2초 유지','공 일치 / 기준','공 출력','공 정밀도'],rows)+
    (d?note(`측면 자동에서 공을 잘못 표시한 ${num(v.ball.fp)}개 중 ${num(d.wrongInside)}개는 선수 정답 상자 안에 있었습니다. 실제 공도 ${box(d.truthInside,d.known)}개가 선수 상자와 겹칩니다. 선수 위에 있는 후보를 일괄 제거하기 어렵습니다.`,true)+
    `<p>측면 자동에서 공 위치 출력 ${num(v.ball.pred)}개 중 ${num(d.sources.motion||0)}개는 움직임 기반 후보였습니다. 공 중심이 정답 상자 내부인 경우는 ${num(d.hits)}개입니다. 가로 1,920px로 환산해 중심 오차 24px까지 넓혀도 ${num(d.within24)}개입니다.</p>`:'')+
    go('camera','추적 끊김 비교'),
    'TeamTrack의 같은 15개 클립을 조건별로 다시 처리했습니다. 기준점은 최초 정지 화면에서 지정한 코트 모서리입니다. 공과 선수 정답은 입력하지 않았습니다.')
}
function stillBasketball(){
  const rows=Object.entries(D.instant)
  if(!rows.length)return ''
  const a=rows[0][1],m=a.maskValidation,paired=D.instantPairs
  return panel('프로농구 정지 장면 364개',table('프랑스 프로농구 공 중심',['설정','출력','기준','6px 이내','12px 이내','24px 이내','12px 재현율','가림 중 출력'],
     rows.map(([k,r])=>[filmKeyNames[k],num(r.pred),num(r.visible),num(r.thresholds['6'].tp),num(r.tp),num(r.thresholds['24'].tp),pct(r.recall),box(r.hiddenCalls,r.hidden)]))+
     `<p>두 카메라의 사진 ${num(a.images)}장을 각각 새 세션으로 처리한 뒤, 지정된 카메라의 공 중심을 원본 픽셀 단위로 비교했습니다. 보이는 공 ${num(a.visible)}개, 가림 표시 ${num(a.hidden)}개입니다. 가려진 경우에 나온 위치도 출력 수에는 남겼습니다.</p>
       <p>3차원 공 좌표를 카메라별 렌즈 왜곡을 반영해 투영했습니다. 보이는 공의 윤곽까지 있는 ${num(m.n)}장에서는 윤곽 무게중심과 투영 위치의 오차 중앙값이 ${fmt(m.centroid.medianAbs,2)}px였습니다.</p>`+
       (paired?note(`보이는 공을 두 모드 모두 찾은 장면은 ${num(paired.both)}개입니다. 정밀 모드로 바꿨을 때 ${num(paired.gained)}개를 더 찾고 ${num(paired.lost)}개를 새로 놓쳤습니다. 두 모드 모두 놓친 공이 ${num(a.visible-paired.both-paired.gained-paired.lost)}개입니다. 일치 수가 늘어난 경기는 ${num(paired.better)}개, 줄어든 경기는 ${num(paired.worse)}개, 같은 경기는 ${num(paired.equal)}개입니다.`,true):''),
     'DeepSportRadar Basketball Instants · 37경기 · 12px 기준. 한 장씩 입력해 움직임의 도움을 받지 않은 결과입니다.')
}
function basketball(params){
  const views={
    ...(D.acb?{screens:['스크린·수비 교환',acbPanels(D.acb)]}:{}),
    passes:['패스와 돌파',nba()],
    ...(D.possessions?{possessions:['NBA 장면과 공식 기록',pbView(D.possessions)]}:{}),
    ...(D.assists?{assists:['득점 직전 패스',assistReview(D.assists)],ranking:['동료 선택과 선수별 차이',assistOptions(D.assists)]}:{}),
    ...(D.arcs?{arcs:['슛 시각과 득점',arcReview(D.arcs)],chain:['어시스트 재구성',arcPassReview(D.arcs)]}:{}),
    tracking:['선수 추적',hoopCameras()],
    ...(D.angles?{cameras:['촬영 방향',angleSummary(D.angles)],together:['동시 화면',directionChoice(D.angles)]}:{}),
    ...(D.depth?{depth:['공의 3D 경로',depthView(D.depth)]}:{}),
    stills:['공과 크기',stillBasketball()+basketCloseups()],
    highlights:['중계 이미지',basketBroadcasts()]
  }
  page.innerHTML=heading('농구 · 좌표와 영상','스크린·수비 교환·패스','공격 전개를 얼마나 복원했는지와 카메라에서 위치를 얼마나 찾았는지를 나눠 확인합니다.')+
    studyViews('농구 확인 항목',views)+sourceFoot('SkillCorner ACB · PL-NBA · NBA 공식 기록지 · NBA SportVU · PLOS ONE · SportsMOT · TeamTrack · APIDIS · DeepSportRadar · UniqueData · E-BARD')
  connectViews(params)
  if(D.angles){bindAngleSummary(D.angles);bindDirections(D.angles)}
  if(D.depth)bindDepth(D.depth)
  if (D.acb) bindAcb(D.acb)
  if(D.possessions)bindPossessions(D.possessions,params)
  if(D.assists)bindAssists(D.assists,params)
  if(D.arcs)bindArcs(D.arcs,params)
  if (D.basketResolution) bindBasketImages()
}

function studyViews(label,views,lazy=false) {
  return `<div class="controls" role="group" aria-label="${label}">${Object.entries(views).map(([key,[title]])=>
    `<button data-study-view="${key}" aria-controls="study-${key}" aria-pressed="false">${title}</button>`).join('')}</div>`+
    Object.entries(views).map(([key,[title,content]])=>`<div class="stack" id="study-${key}" data-study-content="${key}" role="region" aria-label="${title}" hidden>${lazy?'':content}</div>`).join('')
}
function connectViews(params,lazy=null) {
  const buttons=$$('[data-study-view]')
  const show=key=>{
    pause()
    if(lazy){
      const target=$('#study-'+key)
      if(!target.hasChildNodes()){
        target.innerHTML=lazy.views[key][1]
        lazy.bind[key]?.()
      }
    }
    buttons.forEach(item=>item.setAttribute('aria-pressed',String(item.dataset.studyView===key)))
    $$('[data-study-content]').forEach(item=>item.hidden=item.dataset.studyContent!==key)
  }
  buttons.forEach(item=>item.onclick=()=>show(item.dataset.studyView))
  const chosen=buttons.find(b=>b.dataset.studyView===params.get('view'))||buttons[0]
  show(chosen.dataset.studyView)
}
function tennis(params) {
  const render=a=>{
    const methods={motion:'움직임',appearance:'색상·모양',tennis:'전용 검출기',track:'추적',prediction:'예측'}
    return cards(stat('클립',num(a.clips),num(a.frames)+'개 원본 프레임 처리'),
      stat('공 중심 정밀도',pct(a.precision),box(a.tp,a.pred)+'건 · 12px 이내'),
      stat('공 중심 재현율',pct(a.recall),box(a.tp,a.ref)+'건 · 보이는 공'),
      stat('보이지 않을 때 출력',pct(a.hiddenRate),box(a.hiddenCalls,a.hidden)+'장','warn'))+
      panel('자료 제공자의 분할별 공 위치', table('RacketVision 분할별 대조',
        ['분할','클립','표시 시점','일치','출력','보이는 공','정밀도','재현율','미표시 중 출력'],
        [['test','시험'],['val','검증'],['train','학습용 · 참고']].map(([k,name])=>{
          const v=a.split[k]
          return [name,num(v.clips),num(v.labels),num(v.tp),num(v.pred),num(v.ref),pct(v.precision),pct(v.recall),box(v.hiddenCalls,v.hidden)]
        }))+
        note('모든 표본이 새로운 시험 자료라고 볼 수 없습니다. 개발에서 제외한 401개 중 제공자가 시험용으로 분류한 22개를 우선 봅니다. 사전 학습과 겹치는 범위는 확인되지 않았습니다.'),
        '첫 화면 보정점 없이 자동 모드로 원본 영상을 처리했습니다. 12px 이내가 일치입니다.')+
      panel('공 중심을 얼마나 가깝게 찾았는가',performance('일치 거리 조건',Object.entries(a.thresholds).map(([k,v])=>[k+'px 이내',v]))+
      `<p>원본 1,920 × 1,080 해상도에서 중심 간 거리를 비교했습니다. 기준 위치와 출력이 모두 있는 시점의 오차 중앙값은 ${fmt(a.error.medianAbs,1)}px입니다. 12px 이내인 경우로 좁히면 ${fmt(a.hitError.medianAbs,1)}px입니다.</p>
        <p>공이 보이지 않는다고 표시된 시점에 나온 위치도 정밀도 분모에 포함했습니다. 라벨이 있는 ${num(a.labels)}개 시점 중 ${num(a.covered)}개를 대응했습니다. 라벨이 없는 프레임에서는 적중 여부를 계산하지 않습니다.</p>`+
       details('화면 위치·출력 방식별 결과',
        table('화면 세로 구간',['공의 세로 위치','일치','보임','재현율'],Object.entries(a.byZone).map(([k,r])=>[['위쪽 ⅓','가운데 ⅓','아래쪽 ⅓'][+k],num(r.tp),num(r.ref),pct(r.recall)]))+
        table('출력 경로',['방식','일치','출력','가림 중 출력','정밀도'],Object.entries(a.methods).map(([k,r])=>[esc(methods[k]||k),num(r.hits),num(r.calls),num(r.hidden),share(r.hits,r.calls)]))+
        table('프레임 속도',['원본 fps','클립','일치','출력','보임','정밀도','재현율'],Object.entries(a.fps).map(([k,r])=>[fmt(Number(k),2),num(r.clips),num(r.tp),num(r.pred),num(r.ref),pct(r.precision),pct(r.recall)]))),
       'RacketVision · 앞선 개발 및 확인에서 본 번호 30개를 제외하고 남은 401개를 자동 모드로 처리했습니다. 파일 번호는 고유 경기 번호로 간주하지 않았습니다.')
  }
  const strokes=s=>{
    const labels={far_court_serve:'먼 쪽 서브',far_court_swing:'먼 쪽 스윙',near_court_serve:'가까운 쪽 서브',near_court_swing:'가까운 쪽 스윙'}
    return panel('작은 화면의 실제 타격 시점',table('타격 시각과 방향',['원본 표시','클립','선수 있는 장','공 출력 장','시각 일치','코트 쪽도 일치','일치율'],
       Object.entries(s.labels).map(([k,r])=>[esc(labels[k]||k),num(r.clips),num(r.players),num(r.balls),num(r.timed),num(r.side),pct(r.recall)]))+
       `<p>원본 256 × 144 해상도의 ${num(s.games)}경기, ${num(s.rallies)}개 포인트에서 ${num(s.clips)}개 클립을 비교했습니다. 기준 시각 ±0.2초 내 타격 또는 서브 출력과 가까운 쪽·먼 쪽이 맞으면 한 건으로 셌습니다.</p>
         <p>${num(s.frames)}개 표본 중 선수가 한 명 이상 나온 표본은 ${num(s.players)}개, 공 위치가 출력된 표본은 ${num(s.balls)}개, 선수와 공의 접촉 후보가 있는 표본은 ${num(s.contacts)}개였습니다.</p>`+
       note('영상이 짧아 앞뒤 동작 맥락이 부족합니다. 별도 포인트의 첫 화면에서 코트 모서리를 지정했습니다. 서브와 일반 타격을 구분하는 분류 성능, 점수나 승패는 채점하지 않았습니다.',true),
       'OpenSportsLab 시험 분할 · 경기별 네 가지 동작·위치 조합에서 각 12개를 해시 순으로 추출했습니다.')
  }
  const views={
    ball:['공 중심',available(D.tennis,render)],
    ...(D.codec?{codec:['입력과 공 선택',inputCodecPage()]}:{}),
    ...(D.tennisOverlap?{overlap:['영상 중복 점검',rvOverlapPage()]}:{}),
    ...(D.broadcastTennis?{broadcast:['중계 타격·교환',tnView(D.broadcastTennis)]}:{}),
    ...(D.placements?{courses:['타구 방향·전환',coursePage()]}:{}),
    ...(D.majors?{majors:['경기 점수·선수 통계',majorBook()]}:{}),
    ...(D.tennisContext?{continuity:['라켓과 추적',racketContext(D.tennisContext)]}:{}),
    rallies:['타격 대조',available(D.rallies,rallyComparison)],
    ...(D.rallyRates?{rates:['처리 주기',speedReview(D.rallyRates)]}:{}),
    small:['저해상도',available(D.strokes,strokes)],
    ...(D.contact?{contact:['접촉과 바운드',contactStudy()],paris:['결승 궤적 실험',ctParis(D.contact)]}:{})
  }
  page.innerHTML=heading('테니스 · 타점과 전개','공 위치와 타구 방향','방송 영상으로 공과 타격 시점을 점검하고, 별도 대회 좌표와 수기로 남긴 기록으로 방향·전환 및 경기 결과를 대조합니다.')+
    studyViews('테니스 확인 항목',views)+sourceFoot('TrackNet · ACE · RacketVision · OpenSportsLab · Tennis Bounce & Hit Benchmark · Roland Garros 2025 · CourtVision · Jeff Sackmann 및 Tennis Abstract 기여자')
  connectViews(params)
  if(D.codec)attachCodec(D.codec,params)
  if(D.tennisOverlap)rvAttach(D.tennisOverlap,params)
  if(D.broadcastTennis)bindTrackNet(D.broadcastTennis,params)
  if(D.rallyRates)bindSpeedReview(D.rallyRates)
  if(D.contact)bindContact(D.contact)
  if(D.majors)bindMajor()
  if(D.placements)bindCourse()
  if(D.tennisContext) bindRacketContext(D.tennisContext)
  if(D.rallies) bindRallies(D.rallies)
}
function baseball(params){
  const d=D.baseball,a=d.archive,c=a.counts,t=d.pitch.test,v=d.pitch.val
  const parts={test:'시험',val:'검증',train:'학습 분할 · 참고'}
  const lead=heading('야구 · 영상과 기록 변환','투구 사진과 경기 결과 대조','KBO·MLB 경기의 점수와 선수 기록, 투구 동작, 중계 예시의 공 궤적을 확인합니다. 표를 읽은 결과와 실제 화면 분석을 나눠 비교합니다.')+
    cards(stat('KBO 종료 경기',num(a.listed),'2023–2026 · 정규시즌'),stat('프로그램 변환',num(a.matched),pct(a.importRate,2)+' · '+num(a.unconverted)+'경기 보류'),
         stat('변환 후 양 팀 점수 일치',pct(ratio(a.score,a.matched)),box(a.score,a.matched)+'경기'),
         stat('투구 사진 1순위 적중',pct(t.recall),box(t.tp,t.eligible)+'장 · 시험 분할'))
  const stats=panel('KBO 종료 경기의 점수와 승패',table('KBO 시즌별 대조',['시즌','종료','변환','보류','점수 일치','승·무·패 일치','무승부','투구 수'],
        d.seasons.map(s=>[s.year,num(s.listed),num(s.matched),num(s.unconverted),num(s.score),num(s.winner),num(s.ties),num(s.counts.pitches)]))+
      `<p>공개 투구 기록 ${num(a.rawRows)}행을 읽어 시즌별 경기 ID, 양 팀, 날짜로 외부 경기표와 대조했습니다. 종료 상태가 아닌 ${num(a.nonFinal)}건은 제외했습니다. 원자료의 마지막 점수는 ${box(a.rawMatch,a.listed)}경기에서 일치했습니다.</p>
        <p>프로그램의 실제 변환기와 브라우저 기록 파서를 모두 통과한 경기에서 승패와 최종 점수를 별도로 확인했습니다. 보류를 포함한 종료 경기 전체 중 점수를 검증한 비율은 ${pct(a.validated,2)}입니다.</p>`+
      note('타석 기록을 변환한 결과입니다. 야구 중계 영상에서 전광판을 읽거나 선수 동작으로 최종 점수를 복원한 시험과는 구분해야 합니다.')+
      details('변환을 보류한 경기와 이유',table('변환 보류 경기',['경기 ID','원정 – 홈','변환기가 멈춘 이유'],d.held.map(r=>[esc(r.key),r.score.map(num).join(' – '),esc(r.reason)]))+
        `<p>점수 연결이 끊긴 12경기와 아웃 수가 맞지 않는 2경기입니다. 이 표의 점수는 외부 경기표에서 확인한 값입니다.</p>`))+
    panel('선수 기록이 비어 있는 부분',
      `<p>변환된 경기의 타석 결과 ${num(c.bf)}개에서 안타 ${num(c.hits)}개, 홈런 ${num(c.hr)}개를 집계했습니다. 투구 수와 타석 결과를 같은 원자료에서 별도로 집계한 값과 대조했을 때 차이가 있는 경기는 ${num(a.differences)}개였습니다.</p>`+
      bars([['득점자 한 명 이상 미확인',ratio(c.unresolvedScorer,c.scoring),box(c.unresolvedScorer,c.scoring)+'건','warm'],
            ['타점 값 없음',ratio(c.unresolvedRbi,c.scoring),box(c.unresolvedRbi,c.scoring)+'건','warm']])+
      `<p>두 항목은 득점 기록 건수를 분모로 하며 서로 겹칠 수 있습니다. 타점 값이 없는 항목을 0타점으로 취급하지 않았습니다. 선수별 공식 기록표 전체를 검증한 결과로 해석할 수 없습니다.</p>`)+
    yearbook(d.players) 
  const pitches=panel('야구공의 위치는 사진으로 별도 확인',table('투구 사진 판정',['자료 분할','모든 사진','인접 입력 확보','1순위 일치','1순위 재현율','후보 중 일치','후보 중 재현율'],
        Object.entries(parts).map(([k,name])=>{const q=d.pitch[k];return [name,num(q.total),num(q.eligible),num(q.tp),pct(q.recall),num(q.anyHits),pct(q.anyRate)]}))+
      `<p>같은 분할과 영상 접두사에서 연속 번호 세 장이 있을 때 가운데 사진의 공 중심을 채점했습니다. 사진 번호만으로 실제 시간 간격을 추정하지 않았습니다. 시험 분할 전체에서는 ${box(t.tp,t.total)}장을 1순위로 확인했습니다.</p>`+
      note(`시험 분할에서 보인 ${pct(t.recall)}에 비해 검증 분할은 ${pct(v.recall)}였습니다. 모든 사진에 공이 표시돼 있어 공이 없을 때의 오검출이나 주루·클로즈업의 연속 추적 성능은 알 수 없습니다.`,true),
      'Baseball Pitch Ball YOLO · 정답 상자에 들어간 위치만 인정했습니다. 같은 사진에 여러 후보가 있어도 한 번만 셉니다.')
  const tabs={season:['경기·선수 기록',stats],...(D.battery?{battery:['투수·타자·포수',batteryPanel(D.battery)]}:{}),
               ...(D.diamond?{diamond:['공과 세 역할',diamondPanel(D.diamond)]}:{}),pitch:['연속 투구 사진',pitches]}
  if(D.retro)tabs.book=['MLB 10시즌과 주자 복기',bbBook(D.retro)]
  if(D.league)tabs.league=['중계 동작과 영상 예시',lgView(D.league)]
  if(D.mound)tabs.mound=['투구 속도와 궤적',mhView()]
  page.innerHTML=lead+studyViews('야구 확인 항목',tabs)+sourceFoot('KBO Play by Play · dentearl/kbo-data · Baseball Pitch Ball YOLO · BaseballCV · PitcherMotion · Retrosheet · MLB-YouTube')
  connectViews(params)
  if(D.battery)bindBattery(D.battery)
  if(D.diamond)bindDiamond(D.diamond)
  if(D.retro)bindBook(D.retro,params)
  if(D.league)bindLeague(D.league,params)
  if(D.mound)bindMound(D.mound,params)
}

function yearbook(p){
  const a=p.batters,b=p.pitchers
  const roles=[['batters','타자'],['pitchers','투수']]
  const terms={ab:'타수',hits:'안타',hr:'홈런',so:'삼진',bbh:'볼넷+사구',runs:'득점',rbi:'타점',bf:'상대 타자 수',outs:'아웃 수'}
  const row=(title,d)=>[title,num(d.active),num(d.held),num(d.complete),num(d.exact),share(d.exact,d.complete),share(d.exact,d.active)]
  const header=['구분','기준','보류 경기 관련','주요 항목 확인','모두 일치','확인 중 일치','기준 중 일치']
  const groups=roles.map(([k,name])=>row(name,p[k]))
  const detailsByYear=p.years.flatMap(y=>roles.map(([k,name])=>row(y.year+' '+name,y[k])))
  const byField=roles.flatMap(([k,name])=>Object.entries(p[k].fields).map(([term,q])=>[
     name+' · '+terms[term]+(['runs','rbi'].includes(term)?' †':''),num(q.known),share(q.known,p[k].eligible),num(q.exact),
     share(q.exact,q.known),num(q.lower),num(q.higher),num(q.maximum)
  ]))
  const r=a.fields.runs,t=a.fields.rbi
  const ruleRows=roles.map(([k,label])=>{
     const d=p[k],s=d.rules
     return [label,num(s.changes),num(s.accepted),box(s.before,d.complete),box(s.after,d.complete),num(s.gained),num(s.lost)]
  })
  const ruleExamples=p.years.flatMap(y=>roles.flatMap(([k,name])=>y[k].rules.cases.map(z=>[
    esc(z.game),num(z.atBat),name,k==='batters'?'삼진':'볼넷',num(z.balls)+'볼 '+num(z.strikes)+'스트라이크'
  ])))
  return panel('한 시즌의 개인 기록도 맞았을까',
     table('타자와 투수 시즌 합계 일치',header,groups)+
     `<p>타자는 타수·안타·홈런·삼진·볼넷과 사구 합계 5개, 투수는 상대 타자 수·피안타·피홈런·탈삼진·볼넷과 사구 합계·아웃 수 6개를 모두 맞춰야 일치입니다.</p>`+
     details('시즌별 분모와 대조 기준',table('시즌별 선수 집계',header,detailsByYear)+
       `<p>타석 또는 상대한 타자가 한 명 이상인 선수만 기준에 포함했습니다. 보류 경기에서 타자·주자 또는 투수로 확인된 선수의 해당 시즌은 역할별 비교에서 제외했습니다. 원자료 ID를 임시 이름으로 넣어 별도 변환한 뒤 원래 출력과 팀·순서·수치를 확인했습니다. 이름은 대조 키로 쓰지 않았습니다.</p>
       <p>2023–2025년 두 공개 집계표의 공통 ID 중 함께 제공된 항목은 타자 ${box(a.agreement.exact,a.agreement.shared)}건, 투수 ${box(b.agreement.exact,b.agreement.shared)}건에서 일치했습니다. 2026년은 한 집계표를 썼습니다. 같은 기초 기록이 포함될 수 있습니다. 기본 집계표에 없는 타자 ${num(a.extraIDs)}건은 타수가 0이었습니다.</p>`)+
     details('항목별 확인 비율과 오차',table('개인 기록 세부 항목',['항목','확인','확인 비율','일치','확인 중 일치','과소','과대','최대 차이'],byField)+
     `<p>확인 비율은 보류 경기 관련 건을 제외한 선수·시즌 기준입니다. 한 경기라도 값이 미정이면 그 시즌의 해당 값도 미정입니다. †는 추가로 검토한 항목입니다.</p>`)+
     note(`득점은 ${box(r.known,a.eligible)}건에서만 합계가 나왔고 이 중 ${num(r.known-r.exact)}건에 차이가 있었습니다. 타점은 합계가 나온 ${num(t.known)}건에서 ${num(t.exact)}건이 맞았지만 확인 비율이 ${share(t.known,a.eligible)}에 그쳤습니다.`,true),
     '한 명의 한 시즌을 한 건으로 셉니다. 한 선수가 여러 시즌에 등장할 수 있습니다. 공백을 0으로 채우지 않았습니다.','yearbook')+
     panel('타석 도중 교체가 만든 차이',table('교체 규칙에 따른 사후 대조',['구분','도중 교체','해당 타석','앱 일치','재계산 일치','해소','새 불일치'],ruleRows)+
       `<p>두 스트라이크 뒤 타자를 바꿔 삼진이 나온 타석, 2볼 0·1스트라이크 또는 3볼에서 투수를 교체한 뒤 볼넷이 나온 타석을 찾았습니다. 타수와 삼진, 상대 타자 수와 볼넷을 각각 교체 전 선수에게 옮겨 다시 집계했습니다.</p>`+
       note(`규칙을 적용해도 아웃 수가 다른 투수 기록이 ${num(b.rules.remaining.outs)}건 남습니다. 이 계산은 사후 원인 점검용이며 앱의 측정값에는 반영하지 않았습니다.`)+
       details('영향을 준 타석 찾기',table('교체된 타석',['경기 ID','원본 타석 번호','교체','결과','교체 시 카운트'],ruleExamples)),
       'KBO 공식 야구규칙 2026년판 9.15(b)와 9.16(h)를 네 시즌에 공통 적용했습니다. 투구 기록에 나타난 교체만 확인했습니다.','substitution')
}

