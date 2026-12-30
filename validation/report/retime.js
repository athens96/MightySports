function retimeView(){
  const d=F.retime
  const names=d.games.map(g=>[g.key,matchTitle(F.matches.find(q=>q.key===g.key))])
  return `<div class="toolbar">
    ${select('dfl-group','분데스리가 비교 범위',[['all','7경기 전체'],['direct','기록 시각이 있는 6경기'],...names],'all',true)}
    ${select('dfl-hz','좌표 처리 주기',[[10,'기본 10Hz'],[5,'5Hz'],[25,'25Hz · 전체 프레임']],10)}
    </div><div id="dfl-out" class="stack" aria-live="polite"></div>`
}

function bindRetime(){
  const d=F.retime
  const title=key=>matchTitle(F.matches.find(q=>q.key===key))
  function draw(){
    const group=$('#dfl-group').value,hz=$('#dfl-hz').value
    const gs=d.games.filter(g=>group==='all'||(group==='direct'?g.direct:g.key===group))
    const r=group==='all'||group==='direct'?d[group]:gs[0]
    const {all:x,later:y}=r.byRate[hz]
    const a=x.utc,b=x.aligned
    const label=r.games>1?num(r.games)+'경기':title(r.key)
    const desc=r.direct?'기록의 원래 시각을 밀리초 단위로 교차 확인했습니다.':'J03WR9의 외부 자료에는 원래 시각이 없어, 전후반별 시각순으로 양 팀과 등번호 전체 순서를 확인해 연결했습니다.'
    const metric=(caption,n,kind)=>[caption,ratio(n,b.ref),num(n)+'건',kind]
    const path=(caption,v)=>[caption,...[v.clock,v.sender,v.tp].map(n=>countpct(n,v.ref))]
    $('#dfl-out').innerHTML=cards(
      stat('원래 기록 재현율',pct(a.recall),box(a.tp,a.ref)+'건'),
      stat('외부 정렬 후 재현율',pct(b.recall),box(b.tp,b.ref)+'건'),
      stat('시각 차이 중앙값',fmt(r.shift.medianAbs,2)+'초','절대 차이 · 상위 10% 경계 '+fmt(r.shift.p90Abs,2)+'초'),
      stat('시각 차이 0.6초 초과',share(r.over600,b.ref),box(r.over600,b.ref)+'건','warn')
    )+
    panel('기준 시각이 바뀌면 같은 패스가 맞을까',
      note('같은 좌표를 사용해 사건을 정렬한 외부 연구 자료입니다. 패스를 새로 검출하거나 발이 공에 닿은 순간을 독립적으로 검수한 결과로 볼 수 없습니다. 원본 기준 점수는 그대로 보존했습니다.',true)+
      `<div class="grid">${bars([metric('양쪽에서 확인',x.both),metric('외부 정렬에서만 확인',x.alignedOnly),metric('원래 시각에서만 확인',x.utcOnly,'warm'),metric('모두 놓침',x.neither,'warm')])}
      <div class="stack"><p>성공한 패스와 크로스 ${num(r.original)}건 중 대응하는 프레임이 없는 ${num(r.missing)}건을 양쪽에서 뺐습니다. 출력 ${num(a.pred)}건은 모두 동일합니다. 같은 전후반·팀·두 선수와 출발 시각 ±0.6초를 요구합니다.</p><p>${desc}</p>
      <p>원래 시각과 외부 시각에 모두 위치가 있는 ${num(r.distance[0].n)}건에서 패스한 선수와 공 사이의 평면 거리 중앙값은 각각 ${fmt(r.distance[0].medianAbs,2)}m와 ${fmt(r.distance[1].medianAbs,2)}m입니다. 공 높이와 발끝은 구분할 수 없습니다.</p></div></div>`,
      `DFL · ${label} · ${hz}Hz · PathCRF 배포판의 ELASTIC 정렬 자료`)+
    panel('시간과 선수 조건을 나눠 본 결과',
      performance('동일한 출력에 적용한 두 가지 기준 시각',[['원래 기록',a],['외부 정렬',b],['후속 구간 · 원래 기록',y.utc],['후속 구간 · 외부 정렬',y.aligned]])+
      `<p>후속 구간에서는 각 전후반 시작 303초 이후의 사건만 원래 시계로 골랐습니다. 이 구간도 외부 정렬은 전체 경기 자료를 사용합니다.</p>`+
      table('±0.6초 이내에 찾은 개수와 재현율',['판정 기준','팀까지','보낸 선수까지','받은 선수까지'],[path('원래 기록',a),path('외부 정렬',b)])+
      `<p>조건마다 일대일로 다시 배정해 얻은 최대 개수입니다. 열 사이 차이는 개별 선수의 실수 횟수로 해석하기 어렵습니다.</p>`+
      table('허용 시간에 따른 대응 수',['같은 두 선수','원래 기록','외부 정렬'],[200,600,1000,3000].map(t=>['±'+fmt(t/1000,1)+'초',countpct(a.byWindow[t],a.ref),countpct(b.byWindow[t],b.ref)])))+
    panel('경기별 차이',
      table('분데스리가 경기별 시계 비교',['경기','연결','제외','기준','원래 일치','외부 일치','시각 차 중앙값'],gs.map(g=>{
        const z=g.byRate[hz].all
        return [title(g.key),g.direct?'UTC':'순번',num(g.missing),num(z.utc.ref),num(z.utc.tp),num(z.aligned.tp),fmt(g.shift.medianAbs,2)+'초']
      }))+go('football?tab=event','기존 사건 검출표 보기'))
  }
  $('#dfl-group').onchange=$('#dfl-hz').onchange=draw
  draw()
}

