function players(params){
  const chosen=F.matches.find(m=>m.key===params.get('match')&&m.tag===params.get('tag'))
  const initial=chosen||F.matches.find(m=>m.key==='1996435'&&m.tag===SK)
  let selected=initial.key
  page.innerHTML=heading('축구 · 28경기','경기와 선수별 패스 대조','같은 전후반, 같은 팀, 보낸 선수와 받은 선수가 모두 맞아야 한 건으로 셉니다. 기본 시각 허용 오차는 ±0.6초입니다.')+
      `<div class="panel">
        <div class="toolbar">
          ${select('inputSet','입력',Object.keys(groups).map(k=>[k,tagLabel(k)]),initial.tag,true)}
          ${select('tolerance','허용 오차',[['0.3','±0.3초'],['0.6','±0.6초'],['1.0','±1초'],['3.0','±3초 · 진단용']],'0.6')}
          ${select('rankGames','경기 정렬',[['time','경기 ID'],['low','재현율 낮은 순'],['high','재현율 높은 순'],['volume','패스 많은 순']],'time')}
        </div>
        <p id="rule"></p><div id="scope"></div>
        <div id="gameRows"></div>
        <p>표의 경기명을 누르면 아래 선수별 결과가 바뀝니다. ${scope}</p>
      </div>
      <section class="panel" id="person-panel">
        <div class="line"><h2 id="club"></h2>${badge('선수 집계 · ±0.6초 고정','ink')}</div>
        <div class="toolbar">
          ${select('team','소속',[['all','양 팀'],['H','홈'],['A','원정']],'all')}
          ${select('role','역할',[['sent','보낸 패스'],['received','받은 패스']],'sent')}
          ${select('sortPlayers','선수 정렬',[['volume','기준 많은 순'],['missed','누락 많은 순'],['found','일치 많은 순'],['number','등번호 순']],'volume')}
          ${field('등번호 또는 T번호','trackSearch','search','')}
        </div>
        <p id="shown" aria-live="polite"></p><div id="playerRows"></div>
        <p>등번호와 소속은 입력 명단 기준입니다. T번호는 한 경기 안의 좌표 식별자입니다. 누락된 기록은 선수의 실책으로 해석할 수 없습니다.</p>
        <div id="decisionNote"></div>${F.groningen?go('football?tab=activity','별도 1경기 · 선수별 이동거리 대조'):''}
      </section>`+sourceFoot('Metrica Sports · DFL / IDSSE · SkillCorner')
  const option=id=>$('#'+id).value
  function updatePlayers(){
    const tag=option('inputSet'),role=option('role'),side=option('team')
    const search=option('trackSearch').trim().toUpperCase().replace(/^#/,'')
    const match=F.matches.find(m=>m.key===selected&&m.tag===tag)
    const rows=D.players.filter(r=>r.key===selected&&r.tag===tag&&(side==='all'||side===r.team)&&(!search||search===String(r.shirt)||search==='T'+r.track))
    const sort=option('sortPlayers')
    rows.sort((a,b)=>{
      let s=0
      if(sort==='number')s=a.shirt-b.shirt
      else {const key={missed:'fn',volume:'ref',found:'tp'}[sort];s=b[role][key]-a[role][key]}
      return s||a.track-b.track
    })
    const total=rows.map(x=>x[role])
    const offers=match.rate!==25&&role==='sent'
    const titles=['팀 · 등번호','T번호','일치','출력','기준','누락','추가 출력','정밀도','재현율']
    if(offers)titles.push('후보 제시','상위 3명 적중')
    $('#club').textContent=match.title
    $('#shown').textContent=`표시한 선수 ${num(rows.length)}명 · 기준 ${num(sum(total,'ref'))}건 중 ${num(sum(total,'tp'))}건 일치 · ${tagLabel(match.tag)}`
    const toRow=r=>{
      const a=r[role]
      const values=[esc(endpointNames[r.team])+' '+esc(r.shirt)+'번'+(r.keeper?' · GK':''),'T'+r.track,num(a.tp),num(a.pred),num(a.ref),num(a.fn),num(a.fp),pct(a.precision),pct(a.recall)]
      if(offers){
        const q=r.decisions
        values.push(box(q.available,q.targetKnown),box(q.topThree,q.available))
      }
      return values
    }
    $('#playerRows').innerHTML=table('선수별 패스 대조',titles,rows.map(toRow),'tall freeze')
    $('#decisionNote').innerHTML=offers?note('후보 제시는 <strong>전술판이 후보를 제시한 횟수 / 대상 선수가 지정된 패스 수</strong>입니다. 상위 3명 적중은 <strong>실제 대상이 3순위 이내인 횟수 / 후보를 제시한 횟수</strong>입니다. '+(match.source==='skill'?'후보 비교에는 실패와 오프사이드도 포함됩니다.':'이 자료에서는 성공한 패스만 비교합니다.')):''
    $$('[data-game]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.game===selected)))
  }
  function updateGames(){
    const tag=option('inputSet'),eps=option('tolerance'),sort=option('rankGames')
    const q=groups[tag],score=q.byTolerance[eps]
    const games=F.matches.filter(m=>m.tag===tag)
    const metric=m=>m.byTolerance[eps]
    games.sort((a,b)=>sort==='volume'?metric(b).ref-metric(a).ref:sort==='low'?metric(a).recall-metric(b).recall:sort==='high'?metric(b).recall-metric(a).recall:a.key.localeCompare(b.key))
    if(!games.some(m=>m.key===selected))selected=games[0].key
    const explain=fromCode(tag)==='metrica'?'출발과 수신 시각을 모두 검사합니다.':fromCode(tag)==='dfl'?'출발 시각을 검사합니다. 기록 시계와 위치 시계의 차이가 있어 허용 오차에 민감합니다.':'공급사가 추론한 패스의 소유 종료 시각과 출발 시각을 대조합니다.'
    $('#rule').textContent=explain+' 성공으로 기록된 패스와 대조하며 동일한 기록은 한 번만 매칭합니다.'
    $('#scope').innerHTML=cards(stat('경기',num(games.length),tagLabel(tag)),stat('일치',num(score.tp),num(score.fn)+'건 누락'),
         stat('정밀도',pct(score.precision),num(score.pred)+'건 출력'),stat('재현율',pct(score.recall),num(score.ref)+'건 기준'))
    $('#gameRows').innerHTML=table('경기별 패스 대조',['선택할 경기','경기 ID','일치','출력','기준','정밀도','재현율','F1'],games.map(m=>{
      const a=metric(m)
      return [`<button data-game="${esc(m.key)}">${matchTitle(m)}</button>`,esc(m.key),num(a.tp),num(a.pred),num(a.ref),pct(a.precision),pct(a.recall),pct(a.f1)]
    }),'tall freeze')
    $$('[data-game]').forEach(el=>el.onclick=()=>{
      selected=el.dataset.game
      $('#trackSearch').value=''
      updatePlayers()
      $('#person-panel').scrollIntoView?.({block:'start'})
    })
    updatePlayers()
  }
  for(const id of ['inputSet','tolerance','rankGames'])$('#'+id).onchange=()=>{if(id==='inputSet')$('#trackSearch').value='';updateGames()}
  for(const id of ['role','team','sortPlayers'])$('#'+id).onchange=updatePlayers
  $('#trackSearch').oninput=updatePlayers
  updateGames()
}
