const strikeLabels={native_full:'원본 · 전체',small_full:'축소 · 전체',native_short:'원본 · 1초',small_short:'축소 · 1초'}
const strikeChecks={play:'경기 중',player:'해당 쪽 선수',ball:'같은 시점 공',contact:'접촉 후보',around:'앞뒤 공 관찰',linked:'시각·위치 일치'}
const reviewLevels={H:'높음',M:'보통'}
const ends={near:'가까운 쪽',far:'먼 쪽'}
const timing=(n)=>n===null?'—':fmt(n,3)+'초'
const firstGap=(e)=>{
  if(!e)return '구간 부족'
  if(e.linked)return '연결'
  const label=Object.keys(strikeChecks).find(k=>!e[k])
  return {play:'장면',player:'선수',ball:'공',contact:'접촉',around:'전후 표본',linked:'타격 판정'}[label]
}
function rallyComparison(r){
  const refs=Object.entries(strikeLabels)
  const a=r.groups.native_full, b=r.groups.small_full
  const full=refs.filter(([k])=>k.endsWith('_full'))
  const rows=refs.map(([k,name])=>{
    const q=r.groups[k].paired
    return [name,...Object.keys(strikeChecks).map(key=>num(q[key])),share(q.linked,r.paired)]
  })
  const total=full.map(([key,title])=>{
    const g=r.groups[key]
    const f=g.frames
    return [title,num(f.calls),box(g.linked,g.ref),box(g.high.linked,g.high.ref),
        box(g.bySide.near.linked,g.bySide.near.ref),box(g.bySide.far.linked,g.bySide.far.ref),
        box(g.serve.linked,g.serve.ref),num(g.strict),num(g.timed)]
  })
  const info=refs.map(([k,title])=>{
    const g=r.groups[k],z=g.frames
    return [title,num(z.frames),num(z.play),num(z.players),num(z.both),num(z.balls),num(z.contacts)]
  })
  const changes=Object.entries(r.pairs).map(([key,q])=>{
    const [left,right]=key.split('-')
    return [strikeLabels[left],strikeLabels[right],num(q.shared),num(q.first),num(q.second),num(q.neither)]
  })
  const paired=a.paired.linked
  const others=refs.slice(1).map(([k])=>r.groups[k].paired.linked)
  const comparisons=full.map(([key,title])=>{
    const x=r.groups[key],g=x.exchange
    return [title,num(g.ref),num(g.pred),num(g.adjacent),num(g.usable),
      timing(x.error.medianAbs),timing(x.delay.medianAbs)]
  })
  return panel('같은 타격을 화면 크기와 길이별로 비교',
    cards(stat('공통 타격',num(r.paired),num(r.clips)+'개 단식 클립'),stat('원본 · 전체',share(paired,r.paired),box(paired,r.paired)+'개 연결'),
      stat('축소 · 전체',share(others[0],r.paired),box(others[0],r.paired)+'개 연결'),
      stat('원본 · 1초',share(others[1],r.paired),box(others[1],r.paired)+'개 연결'))+
    table('같은 타격을 네 가지 조건에서 확인',['조건',...Object.values(strikeChecks),'일치율'],rows)+
    `<p>공통 ${num(r.paired)}개는 앞뒤 0.5초가 있는 일반 타격입니다. 1초 조건은 실제 타격을 가운데 두고 매번 새 분석을 시작했습니다. 각 열은 왼쪽 조건을 모두 충족한 타격 수입니다. 1초 실험은 시각을 이미 알고 구간을 선정해 전체 경기에서의 탐색 과제와 다릅니다.</p>`+
    details('동일 타격의 변화와 판단 조건',
      table('조건을 바꾼 뒤 달라진 타격',['첫 조건','다음 조건','둘 다 연결','첫 조건만','다음 조건만','둘 다 놓침'],changes)+
      `<p>표시 시각 ±0.2초 안에서 코트 쪽이 일치하는 선수와 위치가 유효한 공을 찾습니다. 그 선수의 접촉 후보 점수가 0.4 이상이고 같은 장면에서 앞 0.37초, 뒤 0.34초 안에 각각 공 표본 두 개 이상이 있으면 앞뒤 관찰로 셉니다. 실제 앱은 도달 범위와 방향 전환, 시간 간격 등도 따집니다.</p>`+
      table('처리한 화면 수',['조건','전체','경기 중','선수 있음','양쪽 선수','공 있음','접촉 있음'],info))+
    note('같은 코트 네 모서리를 지정하고 원래 프레임 속도에서 처리했습니다. 1,920 × 1,080에서 256 × 144로 줄이면 해상도와 검출기의 화면 분할 방식이 함께 달라집니다. 효과를 하나의 원인으로 한정할 수 없습니다.'),
    '자료 제공자의 시험 분할에서 개발에 사용하지 않은 22개를 검토했습니다. AI 한 명이 선수 쪽과 타격 시점을 표시한 뒤 파일을 고정했습니다.','paired-rallies')+
  panel('전체 영상에서의 타격과 연속 연결',
    table('타격 전체 시각과 위치',['조건','출력','연결 / 기준','확실성 높음','가까운 쪽','먼 쪽','서브 시점','±0.1초 일치','시각만 일치'],total)+
    `<p>앞뒤 여유가 짧은 서브 ${num(a.serve.ref)}개를 포함해 ${num(r.n)}개의 접촉을 확인했습니다. ±0.2초와 타격자의 가까운 쪽·먼 쪽 구분을 모두 맞힌 경우를 일대일로 셌습니다. 서브 시각에 자동 타구가 기록됐는지만 확인했습니다. 서브 분류는 평가하지 않았습니다.</p>`+
    details('다음 타구까지 연결되는지 확인',
      table('인접한 타격 두 개의 연결과 지연',['구분','인접한 쌍','교환 출력','양쪽 연결','판독 가능','타격 오차','판정 대기'],comparisons)+
      `<p>판독에서 이웃한 타격 두 개를 앱도 같은 순서로 연결했는지 확인합니다. 판독 가능은 그 사이 공 관찰까지 충분하다는 앱의 판정입니다. 코스의 정확성을 확정하는 값은 아닙니다. 시간은 연결된 타격의 절대 오차와 표본을 더 기다린 시간의 중앙값이며 처리 소요 시간은 제외했습니다.</p>`)+
    details('이 클립에서 자료 제공자가 표시한 공 위치',
      performance('보정점이 주어진 공 중심 점검',[['원본 · 전체',a.provider],['축소 · 전체',b.provider]])+
      `<p>두 조건 모두 원본 해상도로 환산한 12px 이내를 일치로 셉니다. 전체 클립의 공식 공 표시만 썼습니다. 같은 클립을 보정점 없이 계산한 401개 통계에 이 재시험을 더하지 않습니다.</p>`)+
    details('구간 선정과 제외 이유',
      table('단식 보정 실험에서 제외한 영상',['번호','근거'],r.excluded.map(v=>[v.clip,esc(v.why)]))+
      `<p>제외한 클립도 보정점이 필요 없는 공 중심 평가에는 남겼습니다.</p>`)+
    note('타격의 참고 시각은 공식 검수 자료가 아닙니다. 판독자가 놓친 타격도 있을 수 있어 연결되지 않은 출력은 추가 검토가 필요합니다.',true),
    'RacketVision 영상 · 공의 표시는 자료 제공자, 타격 시점은 별도 판독입니다.')+
  panel('타격별 근거 찾기',`<div class="line">${select('rally-clip','원본 번호',[['all','모두'],...Object.keys(r.notes).map(k=>[k,'영상 '+k])],'all')}
    ${select('rally-side','코트 위치',[['all','모두'],...Object.entries(ends)],'all')}
    ${select('rally-check','대조 결과',[['all','전체'],['paired','공통 타격'],['new','원본 전체에서만 연결 · 축소 전체와 비교'],['miss','원본 전체에서 놓침'],['extra','미연결 출력']],'all',true)}</div>
    <div id="rally-list"></div>`,'원본 영상 기준 0번부터 센 프레임입니다. 연결되지 않은 타격은 가장 먼저 확인하지 못한 항목을 표시했습니다.','rally-inspector')
}
function bindRallies(r) {
  const repaint=()=>{
    const clip=$('#rally-clip').value, end=$('#rally-side').value, filter=$('#rally-check').value
    const visible=e=>(clip==='all'||String(e.clip)===clip)&&(end==='all'||e.side===end)
    const extra=filter==='extra'
    const rows=(extra?r.unlinked:r.rows).filter(visible).filter(q=>(
      filter==='paired'?q.paired:filter==='new'?q.native_full.linked&&!q.small_full.linked:filter==='miss'?!q.native_full.linked:true))
    const names=['영상','프레임','판독 시각','위치','타격','확실성',...Object.values(strikeLabels)]
    const list=extra?table('전체 영상의 미연결 출력',['영상','조건','시각','위치','판정 가능'],rows.map(e=>[
       e.clip,strikeLabels[e.condition],clock(e.t,3),ends[e.side],clock(e.known,3)])):
       table('타격 사건별 연결',names,rows.map(e=>[
         e.clip,e.frame,clock(e.t,3),ends[e.side],e.serve?'서브':'스윙',reviewLevels[e.quality],
         ...Object.keys(strikeLabels).map(k=>e[k]?.linked?badge(clock(e[k].call.t,3)):firstGap(e[k]))]))
    $('#rally-list').innerHTML=(clip==='all'?'':note(esc(r.notes[clip])))+
      `<p aria-live="polite">${num(rows.length)}건 · ${extra?'전체 영상에서 자동 출력됐지만 판독표와 연결되지 않은 타격입니다.':'연결한 경우 원본 기준으로 환산한 앱의 타격 시각을 표시합니다.'}</p>`+list
  }
  $$('#rally-inspector select').forEach(e=>e.addEventListener('change',repaint))
  repaint()
}

const racketGroups={test:'시험 · 22개',val:'검증 · 29개',train:'학습용 · 350개',all:'전체 · 401개'}
const frameKey={
  M:['일치','#05734c'],E:['12px 초과','#bc480b'],N:['미검출','#8f222d'],
  H:['가림 중 출력','#9e4c8e'],U:['가림 중 미출력','#888e9e'],
  '+':['표시 시점 사이 · 출력','#7898b2'],'-':['표시 시점 사이 · 미출력','#e1e7e9']
}
function racketContext(q){
  const gaps=Object.entries(racketGroups).map(([k,label])=>{
    const v=q[k].intervals
    return [label,num(v.adjacent),num(v.visible),num(v.both),countpct(v.withGap,v.both),
      num(v.run2),box(v.blank,v.interior)]
  })
  return panel('두 시점 사이에 공 표시가 끊긴 구간',
    table('인접한 기준 시점에서 공 추적 확인',['분할','인접 구간','양쪽 보임','양쪽 일치','중간에 비어 있음','2장 이상 연속','중간 미출력 프레임'],gaps)+
    `<p>공이 보인다고 기록된 양 끝에서 위치를 12픽셀 안에 맞힌 경우만 골랐습니다. 그 사이에 정답이 없어 출력이 끊겼는지만 셉니다. 그동안 실제 공이 가려졌거나 화면을 벗어났을 수 있습니다.</p>
    <div class="line">${select('tennis-clip','시험 영상',q.traces.map((v,i)=>[i,'영상 '+v.id+' · '+num(v.cues.length)+'장']),0)}
      <span id="tennis-pos"></span></div>
    <div id="tennis-map"></div><div class="ticker">
      <button id="tennis-prev" aria-label="이전 판독 시점">이전</button>
      <input type="range" min="0" step="1" id="tennis-frame" aria-label="테니스 원본 프레임">
      <button id="tennis-next" aria-label="다음 판독 시점">다음</button></div>
    <div id="tennis-inspect" aria-live="polite"></div>
    <div class="controls">${Object.values(frameKey).map(([label,c])=>`<span class="frame-state"><i style="background:${c}"></i>${label}</span>`).join('')}</div>`,
    '시험 영상 22개 · 윗줄은 정답이 표시된 시점, 아랫줄은 매 프레임의 공 출력입니다. 슬라이더는 한 장씩, 버튼은 다음 기준 시점으로 움직입니다.','timing-board')+
    panel('라켓 주변에서 공을 찾았나',
      `<div class="line">${select('racket-group','자료 분할',Object.entries(racketGroups),'test')}</div><div id="racket-detail" class="stack"></div>`,
      'RacketVision · 원본 1920 × 1080 · 제공자의 COCO 파일과 CSV에서 같은 프레임의 공 중심을 대조했습니다. 라켓은 화면상의 사각형입니다.')
}


function bindRacketContext(d){
  const range=$('#tennis-frame')
  const source=()=>d.traces[Number($('#tennis-clip').value)]
  const nav=(delta)=>{
    const v=source().cues
    let j=Number(range.value)+delta
    while(j>=0&&j<v.length&&'+-'.includes(v[j]))j+=delta
    return j>=0&&j<v.length?j:null
  }
  const map=()=>{
    const current=source(),v=current.cues
    range.max=v.length-1
    const items=[...v].map((c,i)=>{
      const called='MEH+'.includes(c)
      const row=`<rect x="${i}" y="30" width="1.02" height="18" fill="${frameKey[called?'+':'-'][1]}"/>`
      return row+('+-'.includes(c)?'':`<rect x="${i-.8}" y="2" width="2.6" height="23" rx=".6" fill="${frameKey[c][1]}"/>`)
    }).join('')
    $('#tennis-map').innerHTML=`<svg role="img" aria-label="영상 ${current.id}의 일치·누락과 공 위치 출력"
      viewBox="0 0 ${v.length} 54" preserveAspectRatio="none"><rect width="100%" height="26" fill="#f1f5f4"/>
      ${items}<path id="tennis-cursor" stroke="#102b30" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`
  }
  const move=at=>{
    if(at===null)return
    range.value=String(at)
    const r=source(),x=at+.5
    $('#tennis-cursor').setAttribute('d',`M${x},0V54`)
    $('#tennis-pos').textContent='프레임 '+at+' · '+clock(at/r.fps,3)+' · '+fmt(r.fps,2)+'fps'
    const cue=frameKey[r.cues[at]][0]
    range.setAttribute('aria-valuetext','프레임 '+at+' · '+cue)
    $('#tennis-inspect').textContent=cue+' · 영상의 첫 프레임은 0입니다.'
    $('#tennis-prev').disabled=nav(-1)===null
    $('#tennis-next').disabled=nav(1)===null
  }
  const reset=()=>{map();move([...source().cues].findIndex(v=>!'+-'.includes(v)))}
  const render=()=>{
    const g=d[$('#racket-group').value],p=g.pair
    const names={inside:'라켓 상자 안',near:'상자 밖 24px 이내',middle:'24px 초과~96px',far:'96px 초과',unmarked:'라켓 표시 없음'}
    const rows=Object.entries(names).map(([k,name])=>{
      const r=g.bins[k]
      return [name,num(r.clips),num(r.ref),num(r.pred),num(r.tp),pct(r.recall)]
    })
    const interval=p.interval?fmt(p.interval[0]*100,1)+' ~ '+fmt(p.interval[1]*100,1)+'%p':'—'
    const pair=p.n?`두 범위가 모두 있는 영상 ${num(p.n)}개에서 각각의 재현율 차이를 구해, 영상마다 같은 비중을 줬습니다. 가까운 쪽의 차이는 평균 ${fmt(100*p.change,1)}%p, 영상별 재표집 95% 구간은 ${interval}입니다.`:'같은 영상에서 두 범위를 비교할 표본이 없습니다.'
    const totals=Object.entries(g.clock).sort(([a],[b])=>Number(a)-Number(b)).map(([k,r])=>
       [(Number(k)>0?'+':'')+k+'장',num(r.labels),num(r.tp),num(r.pred),num(r.ref),pct(r.precision),pct(r.recall)])
    const levels={slow:'250 미만',medium:'250 이상~750 미만',fast:'750 이상'}
    const speeds=Object.entries(g.speed).map(([k,v])=>[levels[k],num(v.n),box(v.both,v.n),countpct(v.withGap,v.both)])
    $('#racket-detail').innerHTML=table('표시된 라켓과 공 중심의 거리',['거리','클립','보이는 공','출력','일치','재현율'],rows)+
       `<p>라켓 상자 안과 경계에서 24px 이내인 장면의 일치는 ${box(g.bins.close.tp,g.bins.close.ref)}건, 더 먼 장면은 ${box(g.bins.away.tp,g.bins.away.ref)}건입니다. ${pair}</p>
        <p>공을 빗나간 출력 중 라켓이 표시된 ${num(g.extra.wrongWithBox)}건에서 앱이 라켓 상자 안을 공으로 표시한 것은 ${num(g.extra.wrongRacket)}건입니다. 상자 안에 실제 공도 있을 수 있습니다.</p>`+
       details('프레임 시각과 공의 화면 변위 점검',
         table('공 표기와 앱 시점 차이',['앱 시점 차이','표기','일치','출력','보임','정밀도','재현율'],totals)+
         `<p>전후 두 장을 모두 대조할 수 있는 공통 표본에서 앱 출력을 한두 장 앞뒤로 옮긴 진단입니다. 본 채점은 원래 프레임에서 합니다.</p>`+
         table('영상 속 공의 변위별 끊김',['초당 픽셀','양쪽 보임','양쪽 일치','중간 미출력 구간'],speeds)+
         `<p>인접 정답 두 개의 화면상 직선거리를 경과 시간으로 나눴습니다. 카메라 움직임과 원근이 섞이므로 실제 공의 속도와 다릅니다.</p>`)+
       note('라켓이 표시되지 않은 장면은 거리 비교에서 뺐습니다. 라켓과 공이 가까워 보여도 접촉 여부를 판정할 수 없습니다. 영상 간 같은 선수가 나오거나 같은 대회가 반복될 수 있습니다.',true)
  }
  $('#tennis-clip').onchange=reset
  $('#tennis-prev').onclick=()=>move(nav(-1))
  $('#tennis-next').onclick=()=>move(nav(1))
  range.oninput=()=>move(Number(range.value))
  $('#racket-group').onchange=render
  reset()
  render()
}

