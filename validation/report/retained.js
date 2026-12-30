// What the board sees, and what it would infer by holding the last detection.
const memoryModes={top:'전술판 1순위',clear:'전술판 · 경고 없음',frequent:'최빈 배치',guess:'부분 관측 분류 실험',careful:'분류 실험 · 보류 적용'}
const ageModes={now:'현재 관측',sec1:'직전 1초 유지',sec3:'직전 3초 유지',provider:'공급사 추정 포함'}
const examplesByType={gain:'추가 판정 일치',wrong:'다른 대형 선택',unstructured:'정돈되지 않은 수비',partial:'10명 미만에서 일치',quiet:'오답 보류',stale:'오래된 좌표의 차이'}
const memoryLimits={now:0,sec1:10,sec3:30}
const memoryBands={few:'4명 이하',some:'5~7명',many:'8~9명',ten:'10명'}
const presentName=f=>f==='0'?'정돈되지 않음':auditForm(f)
function heldDashboard(){
  const d=F.retained, a=d.gains.top, b=d.metrics.sec3.careful.exact
  return cards(stat('비교한 패스',num(d.known)+'건',num(d.none)+'건은 수비 표기 없음'),
    stat('3초 유지로 새 후보',num(a.new)+'건',box(a.newTrue,a.new)+' · 정확한 배치'),
    stat('정돈되지 않았는데 제시',num(a.addedNegative)+'건','3초 유지로 새로 발생','warn'),
    stat('분류 기준 적용 후',share(b.tp,b.pred),box(b.tp,b.pred)+' · 평가 경기 · 3초 실험'))+
    note('SkillCorner 호주 A리그 20경기에서 패스를 보낼 때의 수비 구조를 비교했습니다. 시각과 수비팀, 공격 방향 및 추적 번호를 알고 있습니다. 공급사도 위치를 이용해 구조를 정합니다. 이 비교로 코치의 전술 지시나 영상 인식 성능을 평가할 수 없습니다.')+
   `<div class="controls" aria-label="마지막 위치에 따른 결과" role="group">
       <button data-held-view="scene">가림 장면</button><button data-held-view="scores">같은 패스에서 비교</button>
       <button data-held-view="classes">구조별 차이</button><button data-held-view="rules">평가 팀 분리</button>
    </div><div class="stack" id="held-main"></div>`
}

function retainedFrame(scene, i, key) {
  const players = []
  let known = 0, held = 0
  for (const [id, sight, estimate] of scene.frames[i]) {
    const live = sight?.[2]===0
    const selected = key==='provider' ? estimate : (sight && sight[2] <= memoryLimits[key]?sight:null)
    if(!selected)continue
    if(live)known++
    else held++
    players.push({id,xy:selected.slice(0,2),age:live?0:key==='provider'?null:sight[2],estimate})
  }
  return {players, known, held}
}

function heldPitch(scene, index, mode, overlay) {
  const q=retainedFrame(scene,index,mode)
  const ghost=[],marks=[]
  for(const p of q.players){
    const [x,y]=p.xy
    const stored=p.age!==null&&p.age>0
    const fill=stored?'#ffd682':p.age===null?'#9cceff':'#8bf1cf'
    const label=p.id
    if(overlay&&stored&&p.estimate){
      const [u,v]=p.estimate
      ghost.push(`<path d="M${x},${y} L${u},${v}" fill="none" stroke="#abd8ff" stroke-width=".36" stroke-dasharray=".8 .5"/>
        <circle cx="${u}" cy="${v}" r="1.35" fill="none" stroke="#abd8ff" stroke-width=".4"/>`)
    }
    if(p.age===0 && index>0){
      const tail=[]
      for(let t=index-1;t>=Math.max(0,index-8);t--){
        const where=scene.frames[t].find(v=>v[0]===p.id)?.[1]
        if(!where||where[2]!==0)break
        tail.push(where.slice(0,2).join(','))
      }
      if(tail.length)ghost.push(`<polyline points="${x},${y} ${tail.join(' ')}" stroke="${fill}" stroke-opacity=".62" stroke-width=".46" fill="none"/>`)
    }
    const opacity=stored?1-p.age/72:1
    const kind=stored?fmt(p.age/10,1)+'초 전':p.age===null?'공급사 추정':'현재 관측'
    marks.push(`<g data-held-player="${label}" transform="translate(${x},${y})"><title>추적 ${label} · ${kind}</title>
      <circle r="1.89" stroke="#0b3330" stroke-width=".3" fill="${fill}" fill-opacity="${opacity}"/>
      ${p.age!==0?`<circle r="2.17" stroke="${fill}" stroke-width=".24" stroke-dasharray=".42 .43" fill="none"/>`:''}
      <text fill="#14292d" font-size="2.24" y=".08">${label}</text>
      ${stored?`<text y="${y>63?-3.9:3.9}" font-size="2.25" stroke="#073a35" stroke-width=".65" paint-order="stroke" fill="${fill}">${fmt(p.age/10,1)}s</text>`:''}</g>`)
  }
  return { ...q, graphic:`<svg role="img" aria-label="수비 선수 ${q.players.length}명 위치 · ${ageModes[mode]}" viewBox="-4 -4 113 76">
    ${lines}${ghost.join('')}${marks.join('')}
    <text fill="#d7f5e1" class="source" x="52.5" y="-2.1">${scene.direction===1?'← 수비 골대':'수비 골대 →'}</text></svg>`}
}

function heldScenes(data){
  const games=[...new Map(data.examples.map(s=>[s.key,s.title])).entries()]
  return panel('패스 직전 3초 · 수비팀만 보기',
    `<div class="toolbar">
        ${select('held-kind','장면 유형',Object.entries(examplesByType),'gain')}
        ${select('held-game','경기',games,games[0][0],true)}
        ${select('held-mode','전술판 입력',Object.entries(ageModes),'sec3')}
     </div>
     <div class="case-grid">
      <div class="stack">
        <div class="pitch" id="held-pitch"></div>
        <div class="line">
         <div class="controls"><button id="run" aria-pressed="false">재생</button>
         <button id="held-back" aria-label="0.1초 뒤로">−0.1초</button>
         <button id="held-forward" aria-label="0.1초 앞으로">+0.1초</button>
         <button id="held-final">패스 시점</button></div>
         <strong id="held-clock"></strong>
        </div>
        <input id="held-time" type="range" min="0" max="30" step="1" value="30" aria-label="패스 3초 전부터 0.1초씩 이동">
        <label class="held-overlay"><input type="checkbox" id="held-compare" checked> 오래된 위치와 공급사 추정 위치 연결</label>
      </div>
      <div class="stack">
        <div id="held-now"></div><div id="held-decision"></div>
        <p class="small">초록은 현재 관측, 노란색은 마지막 관측, 파란색은 공급사 추정입니다. 숫자는 장면 안의 추적 번호입니다. 노란 점 옆 시간은 위치가 관측된 뒤 경과한 초입니다.</p>
      </div>
     </div>
     <div id="held-verdict"></div>`,
    '유형마다 경기별로 자료가 모두 있는 앞쪽 사례를 골랐습니다. 직전 사례의 6초 이내에 있는 구간은 건너뛰었습니다. 선택 사례의 적중률을 경기 전체로 해석할 수 없습니다.')+
    panel('마지막 관측이 오래될수록',
      table('패스 시점에 공급사 추정 위치와의 차이',['경과','대응 / 과거 좌표','중앙값','상위 10% 경계','5m 초과'],
         Object.values(data.errors).map((r,i)=>[i+'~'+(i+1)+'초',box(r.paired,r.n),fmt(r.median,2)+'m',
          fmt(r.p90,2)+'m',auditShare(r.beyond5,r.paired)])),
      '왼쪽 경곗값은 제외합니다. 차이는 현재 시점의 공급사 추정 좌표 기준입니다. 경기장 밖 추정과 대응하지 못한 위치는 거리 측정에서 뺐습니다.')
}
function heldCall(q,key){
  if(key==='guess'&&q.classified&&!q.guess)return '정돈되지 않음'
  if(key==='careful'&&q.classified&&!q.guess)return '정돈되지 않음'
  return auditForm(q[key])
}
function bindHeldScene(d,params){
  const time=$('#held-time'),game=$('#held-game'),kind=$('#held-kind'),mode=$('#held-mode')
  const overlay=$('#held-compare'),run=$('#run')
  if(Object.hasOwn(ageModes,params.get('mode')))mode.value=params.get('mode')
  if(Object.hasOwn(examplesByType,params.get('kind')))kind.value=params.get('kind')
  if(d.examples.some(s=>s.key===params.get('game')))game.value=params.get('game')
  const scene=()=>d.examples.find(r=>r.key===game.value&&r.kind===kind.value)
  function draw(t, stop=true){
    if(stop)pause()
    const i=Math.max(0,Math.min(30,t))
    time.value=String(i)
    const row=scene(),a=mode.value,q=row.views[a]
    const stamp=i===30?'패스 순간':fmt((30-i)/10,1)+'초 전'
    const pitch=heldPitch(row,i,a,overlay.checked)
    $('#held-clock').textContent=stamp
    time.setAttribute('aria-valuetext',stamp)
    overlay.disabled=!['sec1','sec3'].includes(a)
    $('#held-pitch').innerHTML=pitch.graphic
    $('#held-back').disabled=i===0
    $('#held-forward').disabled=i===30
    $('#held-now').innerHTML=`<h3>${ageModes[a]} · ${num(pitch.players.length)}명</h3>
       <p>현재 관측 ${pitch.known}명 · ${a==='provider'?'추정':'위치 유지'} ${pitch.held}명</p>
       <p class="small">${row.half===1?'전반':'후반'} · ${row.side==='H'?'홈':'원정'} 수비 · 자료 프레임 ${num(row.tick+i-30)}</p>`
    $('#held-decision').innerHTML=i!==30?note('패스 순간에만 기준과 판정 결과를 표시합니다.'):
       `<h3>공급사 기준 · ${presentName(row.reference)}</h3>
       <p>전술판 1순위 · ${heldCall(q,'top')}</p><p>분류 실험 · ${heldCall(q,'guess')}</p>
       <p>보류 기준 적용 · ${heldCall(q,'careful')}</p>
       <p class="small">${q.classified?'1위 '+q.votes+'표 / 96표':'관측 부족'} · ${q.rule===null?'이번 분할은 전부 보류':'최소 '+q.rule+'표'}</p>`
    $('#held-verdict').innerHTML=i!==30?'':table('패스를 보낸 순간의 판정',['입력','인원','전술판 1위','경고 없음','분류 실험','보류 적용'],
      Object.entries(row.views).map(([k,v])=>[ageModes[k],v.n,...['top','clear','guess','careful'].map(m=>heldCall(v,m))]))+
      `<p class="small">경기 ${esc(row.key)} · 사건 ${esc(row.event)} · 이 경기에서 같은 기준을 적용한 후보 ${num(row.beforeFilter)}건입니다. 장면 유형은 3초 유지 조건 기준으로 고정했습니다.</p>`
    if(i===30)pause()
  }
  time.oninput=()=>draw(Number(time.value))
  $('#held-forward').onclick=()=>draw(Number(time.value)+1)
  $('#held-back').onclick=()=>draw(Number(time.value)-1)
  $('#held-final').onclick=()=>draw(30)
  for(const item of [mode,overlay])item.onchange=()=>draw(Number(time.value))
  for(const item of [game,kind])item.onchange=()=>draw(30)
  run.onclick=()=>{
    if(playTimer){pause();return}
    if(Number(time.value)===30)draw(0)
    run.textContent='일시 정지'
    run.setAttribute('aria-pressed','true')
    playTimer=setInterval(()=>draw(Number(time.value)+1,false),100)
  }
  draw(30)
}


function heldScores(d){
  const rows=Object.entries(memoryModes)
  return panel('새로 낸 판정이 얼마나 맞았나',
    table('같은 패스에 직전 3초 위치를 추가한 차이',['방식','새로 제시','새 제시 일치','새 제시 오답','기존 제시 철회','일치로 전환','오답·보류로 전환'],
      rows.map(([k,title])=>{const m=d.gains[k];return [title,num(m.new),num(m.newTrue),num(m.newFalse),num(m.lost),num(m.gain),num(m.loss)]}))+
    note('분류 방식은 위치 유지 시간별로 별도 모델을 학습했습니다. 일치로 바뀐 횟수에는 같은 패스에서 하나의 후보가 다른 후보로 바뀐 경우도 포함됩니다.'),
    '같은 패스 15,161건을 현재 관측과 비교했습니다. 전술판의 1순위와 경고 없는 후보는 각각 다른 조건입니다.')+
    panel('구조 전체와 수비 첫 줄을 나눠 보기',
      `<div class="toolbar">${select('held-method','판정 방식',rows,'top')}
        ${select('held-target','확인 항목',[['exact','배치 전체'],['back','수비 첫 줄 인원'],['presence','배치 제시 여부']],'exact')}
       </div><div id="held-score-table" class="stack"></div>`+
      `<p>공급사 표기가 있는 패스 15,161건 중 9,383건은 수비 구조가 있고, 5,778건은 정돈되지 않은 수비입니다. 구조가 있는데 틀린 배치를 내면 오답과 누락 양쪽에 반영합니다. 수비 첫 줄은 골대에 가장 가까운 줄입니다. 배치 제시 여부는 정돈된 수비 시점에 어떤 배치라도 냈는지를 셉니다.</p>`)+
    panel('3초 위치 유지에 따른 F1 차이',
     table('경기별 민감도',['방법','3초 − 현재','95% 재표집 구간','높음','같음','낮음'],
      d.confidence.filter(x=>x.first[1]===x.second[1]).map(x=>[memoryModes[x.first[1]],
       fmt(x.delta,3),fmt(x.lo,3)+' ~ '+fmt(x.hi,3),x.wins,x.ties,x.losses])),
     '배치 전체 일치 기준입니다. 같은 20경기를 짝지어 10,000회 다시 뽑았습니다. 같은 팀과 같은 훈련 경기가 여러 분할에 걸칩니다. 외부 리그 성능은 이 범위로 알 수 없습니다.')
}

function bindHeldScores(d){
  const method=$('#held-method'),target=$('#held-target')
  function redraw(){
    const m=method.value,k=target.value, arms=Object.keys(ageModes)
    const metrics=arms.map(a=>[ageModes[a],d.metrics[a][m][k]])
    const detail=arms.map(a=>{
      const q=d.metrics[a][m]
      return [ageModes[a],num(q.falsePresence),num(q.wrongName),num(q.noAnswer),num(q.suppressed)]
    })
    $('#held-score-table').innerHTML=performance('조건별 결과',metrics)+
      table('배치 전체 이름 기준의 실패',['입력','정돈 안 됐는데 제시','정돈됐지만 다른 이름','정돈됐지만 제시 안 함','전체 중 미제시'],detail)+
      table('실제 관측 인원별 성적',['현재 검출','패스 수',...arms.map(a=>ageModes[a])],
        Object.entries(d.visible).map(([b,views])=>[memoryBands[b],num(views.now[m].n),
         ...arms.map(a=>{const q=views[a][m][k];return 'F1 '+fmt(q.f1,3)+' · '+box(q.tp,q.pred)})]))+
      `<p>인원별 표에는 ${esc(target.selectedOptions[0].textContent)} 기준의 F1과 일치 수 / 제시 수를 실었습니다. 실패 유형 표는 항상 배치 전체 기준입니다.</p>`
  }
  method.onchange=redraw
  target.onchange=redraw
  redraw()
}

function heldClassPane(){
  return panel('자주 나오는 배치에 쏠리는지 확인',
   `<div class="toolbar">${select('held-class-mode','입력 자료',Object.entries(ageModes),'sec3')}</div>
   <div id="held-class-table" class="stack"></div>`+
   `<p>정돈된 수비 17종 가운데 전술판이 지원하지 않는 이름도 포함됩니다. 드물게 등장한 배치도 각각 표시했습니다.</p>`,
   '각 배치가 기준으로 등장한 패스 중 정확한 이름을 제시한 비율입니다.')
}
function bindHeldClass(d){
  const mode=$('#held-class-mode')
  function redraw(){
    const a=mode.value
    const names=['top','clear','guess','careful']
    const ordered=Object.entries(d.classes).filter(([k])=>k!=='0').sort(([,x],[,y])=>y.n-x.n)
    const missed=d.classes['0']
    $('#held-class-table').innerHTML=table('기준 구조별 일치',['배치','기준',...names.map(k=>memoryModes[k])],
      ordered.map(([name,q])=>[auditForm(name),num(q.n),...names.map(k=>auditShare(q.arms[a][k].hits,q.n))]))+
     table('정돈 안 된 수비에서 잘못 제시',['수비 상태','기준',...names.map(k=>memoryModes[k])],
       [['정돈되지 않음',num(missed.n),...names.map(k=>auditShare(missed.arms[a][k].calls,missed.n))]])+
     table('같은 시점에서만 비교',['조건','함께 비교 가능','일치 / 제시','정밀도','재현율','F1'],
      names.map(k=>{
        const q=d.overlap.find(v=>v.arm===a)[k]
        return [memoryModes[k],num(q.n),box(q.exact.tp,q.exact.pred),pct(q.exact.precision),pct(q.exact.recall),fmt(q.exact.f1,3)]
      }))+
      `<p>마지막 표는 해당 입력에서 전술판의 순위가 있고 실험 모델이 판독할 수 있는 패스에 한정했습니다. 두 방법이 지원하는 배치 목록은 다릅니다.</p>`
  }
  mode.onchange=redraw
  redraw()
}

function heldPolicy(d){
  return panel('실험에서 학습한 내용',
    note('현재 전술판은 필드 선수 열 명을 요구합니다. 별도 분류 실험은 현재 검출된 수비 필드 선수가 5명 이상이고 해당 입력이 5~10명일 때만 수행합니다. 두 결과 모두 보류한 시점을 기준에서 빼지 않았습니다.')+
    `<p>평가하는 두 팀이 들어간 모든 경기를 학습과 보류 기준 설정에서 뺐습니다. 나머지 중 세 경기는 기준을 정하는 데만 사용했습니다. 같은 대진은 같은 분할로 묶고 18개 분할을 평가했습니다. 분류 입력에는 수비 선수의 분포와 간격, 관측한 지 얼마나 지났는지가 포함됩니다. 팀 이름, 득점, 사건 번호와 결과는 사용하지 않았습니다.</p>
    <p>96개 결정 트리 중 표가 가장 많은 종류를 고릅니다. 정돈되지 않음이 1위면 배치를 제시하지 않습니다. 보류 기준은 조정 경기에서 배치를 50건 이상 제시하고 80% 이상 일치하는 가장 낮은 득표수입니다. 해당 기준이 없으면 모두 보류합니다. 득표수를 적중 확률로 환산하지 않습니다.</p>`)+
   panel('보류 기준은 다른 팀에서도 통했나',
    table('분할별 상태',['입력','전부 보류한 분할','평가 중 일치 / 제시','평가 정밀도','평가 재현율'],
      Object.entries(ageModes).map(([a,name])=>{
        const m=d.metrics[a].careful.exact
        return [name,box(d.folds.filter(v=>v.arms[a].minimum===null).length,d.folds.length),box(m.tp,m.pred),pct(m.precision),pct(m.recall)]
      }))+
    `<div class="toolbar">${select('held-rule-mode','경기별 입력',Object.entries(ageModes),'sec3')}</div>
    <div id="held-rule-table"></div>`,
    '각 분할의 조정 경기와 평가 경기 결과를 비교합니다. 같은 대진은 기준을 공유하므로 조정 경기 수치를 합산할 수 없습니다.')
}

function bindHeldRule(d){
  const mode=$('#held-rule-mode')
  const redraw=()=>{
    const a=mode.value
    $('#held-rule-table').innerHTML=table('실제 경기별 보류 기준',['경기','분할','학습 경기','최소 득표','조정 시 일치 / 제시','평가 일치 / 제시','정밀도','재현율'],
      d.games.map(q=>{
        const f=d.folds.find(x=>x.number===q.fold),rule=f.arms[a],m=q.metrics[a].careful.exact
        return [esc(q.key),num(f.number),num(f.fit),rule.minimum??'전부 보류',box(rule.correct,rule.n),box(m.tp,m.pred),pct(m.precision),pct(m.recall)]
      }))
  }
  mode.onchange=redraw
  redraw()
}

function bindRetained(params){
  const d=F.retained,holder=$('#held-main'),buttons=$$('[data-held-view]')
  const views={scene:[heldScenes,bindHeldScene],scores:[heldScores,bindHeldScores],classes:[heldClassPane,bindHeldClass],rules:[heldPolicy,bindHeldRule]}
  const changeView=k=>{
    pause()
    for(const btn of buttons)btn.setAttribute('aria-pressed',String(btn.dataset.heldView===k))
    holder.innerHTML=views[k][0](d)
    views[k][1](d,params)
  }
  for(const btn of buttons)btn.onclick=()=>changeView(btn.dataset.heldView)
  changeView(buttons.find(btn=>btn.dataset.heldView===params.get('view'))?.dataset.heldView||'scene')
}

