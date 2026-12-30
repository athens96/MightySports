const arrayModes=[
  ['native','원본 · 연속'],['common','원본 분석 중 10Hz 시각'],['ten','10Hz로 별도 분석'],
  ['sync','25Hz 가공본'],['strict','가공본 · 영상 짝 확인']
]
const arrayTags={
  T:['12px 이내','#027252'],F:['12px 초과','#c3441c'],M:['검출 없음','#f3bc6c'],
  D:['표시 밖 출력','#765388'],U:['표시·출력 없음','#e0e7eb']
}
const arrayDepthTags={
  A:['0.5m 이내','#067355'],B:['0.5m 초과','#b6381b'],
  C:['복원 실패','#e7b451'],D:['입력 부족','#dbe6eb']
}
const keySpots=tags=>`<div class="cam-key">${Object.values(tags).map(([caption,colour])=>
  `<span><i style="background:${colour}"></i>${caption}</span>`).join('')}</div>`
const shotLabels={'Three-point-field-goal':'3점 시도','Free-throw':'자유투',Layup:'레이업'}
const viewNo=(d,i)=>i+'번'+(d.cameras[i].info.fish?' · 어안':'')
const camList=d=>Object.keys(d.cameras)
function angleSummary(d){
  const all=d.groups.all.scores.native
  const b=all.ball
  const ids=camList(d)
  const cams=(title,cols,fn)=>table(title,['카메라',...cols],ids.map(i=>[viewNo(d,i),...fn(d.cameras[i],i)]))
  return cards(
    stat('원본 프레임',num(b.n),'7대 · 같은 경기 180초'),
    stat('공 중심 재현율',pct(b.recall),box(b.tp,b.ref)+'장 · 12px'),
    stat('선수 재현율',pct(all.player.recall),box(all.player.tp,all.player.ref)+'개 · 첫 60초'),
    stat('신원 유지 IDF1',pct(all.identity.f1),'같은 카메라에서 추적 ID 대조','warn')
  )+panel('한 경기에서 카메라별로 본 결과',
    `<div class="toolbar">${select('ap-mode','카메라별 입력',arrayModes,'native')}</div>
     <div class="stack" id="angle-table" aria-live="polite"></div>`+
    note('공이 표시되지 않은 장면의 출력도 정밀도 분모에 넣었습니다. 이 중 실제로 공이 없던 경우와 표시가 빠진 경우는 분리할 수 없습니다. 자동 모드에서 위치나 팀 정보를 미리 넣지 않았습니다.',true)+
    details('원본과 가공본이 서로 다른 이유',
      cams('카메라별 시각과 이미지 비교',['원본','첫 60초 공 표시','가공본 짝','고유 원본','이미지 확인','원본 시간차 최대'],r=>[
        num(r.info.frames),num(r.info.firstLabels),num(r.info.sync),num(r.info.syncDistinct),num(r.clock.strict),num(r.info.maxTimeError)+'ms'
      ])+
      `<p>원본 1,600 × 1,200 영상은 촬영된 순서대로 시각을 읽었습니다. 공 표시 12,902건 중 이미지가 없거나 경계 밖인 두 건을 제외했습니다. 같은 경기의 첫 1분을 25Hz로 가공한 800 × 600 영상은 원본보다 흐리고 일부 프레임을 반복합니다. 2번 카메라의 끝 두 장은 원본 연결이 없습니다.</p>
      <p>이미지 확인은 연결된 원본과 가공본의 유사도가 기준을 넘으면서 다른 인접 원본보다도 높았던 경우입니다. 원본을 바꾸지 않고 해당 표본만 따로 집계했습니다. 공 중심의 픽셀 오차는 항상 원본 크기 기준입니다.</p>`),
    'APIDIS · 첫 3분의 수기 공 중심 · 첫 1분의 선수 상자 · 3번과 5번은 천장 어안 카메라')+
  panel('같은 선수의 이동을 얼마나 길게 따라갔나',
    `<div class="toolbar">${select('ap-view','카메라 범위',[['all','7대 전체'],['flat','일반 5대'],['fish','어안 2대'],...ids.map(i=>[i,viewNo(d,i)])],'all')}</div>
     <div class="stack" id="angle-time" aria-live="polite"></div>`+
    `<p>동일한 약 10Hz 시각에서 두 분석을 비교했습니다. 원본 연속 분석은 중간 화면을 모두 처리한 뒤 같은 시각만 뽑았습니다. 비교 대상은 구간 전체에 같은 선수가 표시되고 긴 프레임 공백이 없는 경우입니다. 양 끝의 ID가 같아도 중간에 끊어진다면 연속으로 세지 않습니다.</p>`,
    '공은 3분, 선수는 1분입니다. 겹치는 시간 구간이 많아 각 구간을 독립 표본으로 해석할 수 없습니다.')+
  panel('실제 슛 시각 근처에서 공을 찾은 화면',
    table('카메라별 슛 주변의 공 일치와 표시 수',['시각','시도',...ids.map(i=>i+'번')],d.shots.map(q=>[
      clock(q.ms/1000,2),shotLabels[q.kind],...q.cameras.map(c=>c.marked?box(c.hits,c.marked):'—')
    ]))+
    `<p>기록상 슛 시각 전후 0.6초에 일치한 프레임과 공이 표시된 프레임입니다. 슛 자체의 자동 판정이나 득점 결과를 평가하지 않았습니다.</p>`)
}

function bindAngleSummary(d){
  function changeMode(){
    const mode=$('#ap-mode').value
    const rows=[...camList(d).map(i=>[viewNo(d,i),d.cameras[i].scores[mode]]),
      ...[['flat','일반'],['fish','어안'],['all','전체']].map(([key,label])=>[label,d.groups[key].scores[mode]])]
    const q=d.groups.all.scores[mode]
    $('#angle-table').innerHTML=
      table('공 중심 12px 이내 일치',['방향','프레임','공 표시','출력','표시 밖 출력','일치','정밀도','재현율','6px','24px'],rows.map(([name,{ball:b}])=>[
        name,num(b.n),num(b.ref),num(b.pred),num(b.hiddenCalls),num(b.tp),pct(b.precision),pct(b.recall),num(b.r6),num(b.r24)
      ]))+
      table('선수 상자와 추적 ID',['방향','상자 수','검출','일치','정밀도','재현율','IDF1','ID 전환'],rows.map(([name,{player:p,identity:i,switched:n}])=>[
        name,num(p.ref),num(p.pred),num(p.tp),pct(p.precision),pct(p.recall),pct(i.f1),num(n)
      ]))+
      `<p>선수는 ${num(q.samples)}장에서 겹침 비율 IoU 0.5 이상을 일대일로 짝지었습니다. 신원이 불분명한 선수가 포함된 ${num(q.unknown)}장은 ID 점수에서만 제외했습니다. 카메라별로 선수를 대응한 뒤 합산했습니다. 공 위치를 코트에 옮길 수 없는 미보정 화면은 ${box(q.ball.status.unmapped||0,q.ball.n)}장입니다.</p>`
  }
  function changeView(){
    const k=$('#ap-view').value
    const v=d.groups[k]||d.cameras[k]
    const z=v.pair
    const subtotal=v.scores.common.ball.ref
    $('#angle-time').innerHTML=performance('10Hz 처리와 프레임 추출 대조',[['원본 분석 중 10Hz 시각',v.scores.common.ball],['10Hz로 별도 분석',v.scores.ten.ball]])+
    `<p>공이 표시된 ${num(subtotal)}장 중 둘 다 찾은 경우는 ${num(z.both)}장, 원본에서만 ${num(z.nativeOnly)}장, 10Hz에서만 ${num(z.tenOnly)}장, 모두 놓친 경우는 ${num(z.neither)}장입니다.</p>`+
    table('같은 ID로 끊김 없이 따라간 구간',['길이','처리','가능 구간','양 끝 검출','양 끝 ID 일치','연속 ID 일치','한 조건만 연속'],Object.entries(v.windows).flatMap(([s,r])=>
      [['common','원본'],['ten','10Hz']].map(([key,label])=>[s+'초',label,num(r.eligible),num(r[key].both),num(r[key].kept),countpct(r[key].continuous,r.eligible),num(r[key].only)])))
  }
  $('#ap-mode').onchange=changeMode
  $('#ap-view').onchange=changeView
  changeMode()
  changeView()
}


function directionChoice(d){
  const masks=[['all','공통 시각 전체'],['distinct','고유 원본 조합'],['precise','각각 ±40ms'],['checked','모든 짝의 이미지 확인']]
  const cams=d.choice.map(g=>g.cameras.join('·'))
  return panel('화면을 늘리면 어느 정도까지 볼 수 있을까',
    note('정답을 보고 맞은 화면을 고를 수 있다고 가정한 최대치입니다. 서로 다른 카메라의 공을 하나로 결합하는 검출기의 정확도와는 구별해야 합니다.',true)+
    table('첫 30초에 고른 카메라 조합의 후속 30초 비교',['대수','선택된 번호','앞 구간 일치','뒤 구간 공 표시','뒤 구간 일치','맞은 비율','틀린 출력만','오류 동반 가능'],d.choice.map(({cameras:ids,selection:s,compare:c},i)=>[
      num(ids.length),cams[i],box(s.hit,s.possible),box(c.visible,c.possible),num(c.hit),share(c.hit,c.possible),num(c.onlyWrong),num(c.extra)
    ]))+
    `<p>각 대수에서 처음 30초에 가장 자주 맞힌 조합을 고정했습니다. 같은 경기가 이어지는 다음 30초에서 다시 측정했습니다. 경계 시각을 넘나드는 원본이 포함된 한 시점은 제외했습니다.</p>
    <p>공 표시는 일곱 대 중 하나 이상에 공이 표시된 시각 가운데 고른 화면에서도 표시된 수입니다. 일치는 그중 한 화면 이상에서 중심이 12px 안인 경우입니다. 오류 동반 가능은 맞은 결과와 섞인 경우를 포함해 틀린 표시가 하나 이상 있는 시각입니다.</p>`,
    'APIDIS · 첫 1분 · 하나의 경기 · 카메라별 원본 단독 분석')+
    panel('같은 시각의 일곱 화면',
      `<div class="toolbar">${select('ap-track','확인할 영상',[['native','해당 원본'],['proxy','동기화 가공본']],'native')}
       ${select('ap-budget','강조할 조합',cams.map((c,i)=>[i+1,`${i+1}대 · ${c}번`]),7)}
       ${select('ap-strict','표본 범위',masks,'all')}</div>
       <div id="array-counts"></div>
       <div class="cam-controls">
         <button type="button" id="array-back" aria-label="이전 표본">−1</button>
         <input id="array-seek" type="range" aria-label="일곱 화면 공통 시각" min="0" max="${d.grid.length-1}" value="0" step="1">
         <button type="button" id="array-forward" aria-label="다음 표본">+1</button>
         <output for="array-seek" id="array-stamp"></output>
       </div>
       <div class="cam-plot" id="array-plot"></div>${keySpots(arrayTags)}
       <div id="array-info"></div>
       <p>그림 한 칸은 선택한 범위의 한 표본입니다. 이미지 확인 조건처럼 일부만 고르면 시각 사이의 간격이 일정하지 않습니다. 틀린 출력은 허용 반경을 벗어나거나 공 표시가 없는 화면에 출력한 경우입니다.</p>`,
      '선택한 열에서는 원래 촬영 시각과 공식 동기화 시각의 차이도 확인할 수 있습니다.')+
    panel('시간표와 원본 연결의 영향',
      table('한 화면 이상에서 맞은 시각 수',['조건','시점 수','공 표시','원본 일치','가공본 일치','원본 2대 이상','가공본 2대 이상'],masks.map(([k,name])=>{
        const {native:a,proxy:b}=d.compare[k]
        return [name,num(a.n),num(a.possible),countpct(a.hit,a.possible),countpct(b.hit,b.possible),
          num(a.hit-a.together[1]),num(b.hit-b.together[1])]
      }))+
      `<p>공식 동기화본은 같은 원본 프레임을 여러 번 쓸 수 있습니다. 고유 조합은 일곱 카메라가 모두 앞과 같은 원본에 연결되는 경우의 중복을 없앱니다. 이미지 확인 조건은 일곱 화면 모두에서 원본 축소판과 일치하는 경우라 표본이 특히 적습니다.</p>`)
}

function camSvg(series,keys,current,total,title){
  const wide=1000,left=106,gap=32,top=8
  const dx=(wide-left-3)/total
  const all=series.map(([name,tags,active],j)=>{
    const y=top+gap*j
    return `<text x="5" y="${y+20}" font-size="16" font-weight="600" fill="${active?'#183f43':'#576e74'}">${esc(name)}</text>
      <g opacity="${active?1:.48}">${Array.from(tags,(k,i)=>`<rect x="${left+dx*i}" y="${y}" width="${Math.max(.65,dx-1)}" height="26" fill="${keys[k][1]}"/>`).join('')}</g>`
  }).join('')
  const tall=series.length*gap+11
  return `<svg viewBox="0 0 ${wide} ${tall}" role="img" aria-label="${esc(title)}">${all}
   <rect fill="none" stroke="#102b30" stroke-width="2.8" x="${left+dx*current-1}" width="${dx+1}" y="2" height="${tall-5}"/></svg>`
}

function bindDirections(d){
  const move=$('#array-seek')
  const ids=camList(d)
  let rows=d.grid
  const current=()=>Number(move.value)
  function draw(){
    const i=current()
    const item=rows[i],track=$('#ap-track').value
    const selected=d.choice[Number($('#ap-budget').value)-1].cameras
    const split={pick:'조합 선택',compare:'후속 비교',boundary:'경계 제외'}
    const stamp=clock(item.t/1000,2)
    $('#array-stamp').textContent=stamp
    move.setAttribute('aria-valuetext',stamp)
    $('#array-forward').disabled=i===rows.length-1
    $('#array-back').disabled=i===0
    const start=Math.max(0,Math.min(i-24,rows.length-50))
    const partial=rows.slice(start,start+50)
    const series=ids.map(id=>[viewNo(d,id),partial.map(g=>g[track][id-1]),selected.includes(+id)])
    const scene=split[item.split]+' · '+clock(partial[0].t/1000,2)+' ~ '+clock(partial.at(-1).t/1000,2)
    $('#array-plot').innerHTML=camSvg(series,arrayTags,i-start,partial.length,scene)+`<small>${scene}</small>`
    $('#array-info').innerHTML=table(stamp+'의 화면별 공 중심',['카메라','조합 포함','해당 원본','동기화본','원본 시차','영상 짝 확인'],ids.map(id=>[
      viewNo(d,id),selected.includes(+id)?badge('포함'):'—',
      ...['native','proxy'].map(k=>arrayTags[item[k][id-1]][0]),
      fmt(item.delta[id-1])+'ms',item.accepted&(1<<(id-1))?'확인':'미확인'
    ]))
  }
  function choose(){
    const last=rows[current()].t
    const key=$('#ap-strict').value
    rows=key==='all'?d.grid:d.grid.filter(q=>q[key])
    const mask=d.choice[Number($('#ap-budget').value)-1].cameras
    const track=$('#ap-track').value
    let visible=0,correct=0,wrong=0
    for(const q of rows){
      const use=mask.map(i=>q[track][i-1]).join('')
      if(/[TMF]/.test(use))visible++
      if(use.includes('T'))correct++
      else if(/[FD]/.test(use))wrong++
    }
    const size=d.compare[key][track].possible
    $('#array-counts').innerHTML=`<p>전체 ${num(rows.length)}개 시각 중 공이 표시된 ${num(size)}개를 골라 보면, 선택한 조합에서는 ${num(visible)}개에 공이 표시됐고 ${num(correct)}개에서 맞혔습니다. 전체 시각 중 오류만 출력된 경우는 ${num(wrong)}개입니다.</p>`
    move.max=String(rows.length-1)
    move.value=String(rows.reduce((a,r,i)=>Math.abs(r.t-last)<Math.abs(rows[a].t-last)?i:a,0))
    draw()
  }
  move.oninput=draw
  $('#array-back').onclick=()=>{move.value=String(current()-1);draw()}
  $('#array-forward').onclick=()=>{move.value=String(current()+1);draw()}
  $('#ap-strict').onchange=$('#ap-track').onchange=$('#ap-budget').onchange=choose
  choose()
}


const timeMethods={past:'직전 화면',closest:'가까운 화면',bracket:'앞뒤 보간',offset:'시각 분산 대조'}
const depthKeys={app:'자동 공 중심',manual:'수기 공 중심'}
const metricText=v=>Number.isFinite(v)?fmt(v,3)+'m':'—'
function depthView(d){
  const q=d.inputs.app.past,r=q.total
  const rows=Object.entries(d.inputs).flatMap(([label,s])=>Object.entries(s).map(([k,v])=>[depthKeys[label]+' · '+timeMethods[k],v]))
  const labelRow=(label,v)=>[label,num(v.n),num(v.enough),num(v.calls),countpct(v.hit,v.n),share(v.hit,v.calls),metricText(v.error.median),metricText(v.vertical.median)]
  return cards(
    stat('관측 시각',num(r.n),'180초 · 초당 25회'),
    stat('공이 두 화면 이상',share(r.enough,r.n),box(r.enough,r.n)+'개 시각'),
    stat('3D 위치 복원',share(r.calls,r.n),box(r.calls,r.n)+'개 시각'),
    stat('0.5m 이내 복원',share(r.hit,r.n),box(r.hit,r.n)+'개 시각','warn')
  )+panel('자동 공 중심을 공간에서 연결하는 실험',
    note('공개된 일곱 대의 카메라 보정값으로 따로 계산했습니다. 현재 앱의 자동 코트 인식과 별개입니다. 비교 대상인 3차원 궤적 또한 추정값입니다. 수기 공 중심은 같은 자료를 사용한 좌표계 점검입니다.',true)+
    table('모든 시각과 복원한 시각을 다른 분모로 평가',['입력','시점 수','2개 이상','복원','전체 중 0.5m 이내','복원 중 일치','오차 중앙값','높이 오차 중앙값'],rows.map(([name,s])=>labelRow(name,s.total)))+
    `<p>직전 화면은 최대 80ms 전까지의 가장 최근 카메라 입력을 사용합니다. 가까운 화면은 앞뒤 40ms 안에서 선택하고 앞뒤 보간은 80ms 안의 두 화면에서 공이 모두 보일 때만 계산합니다. 가까운 화면과 보간은 이후 시점의 화면을 쓸 수 있습니다. 시각 분산은 1번을 제외한 촬영 시각을 1~6초씩 틀어 놓은 대조군입니다.</p>`+
    details('같은 시간에 수기 표시가 충분했던 구간만 비교',
      table('가까운 노출에 수기 표시가 두 개 이상이었던 시각',['입력','시점 수','2개 이상','복원','전체 중 0.5m 이내','복원 중 일치','오차 중앙값','높이 오차 중앙값'],rows.map(([name,s])=>labelRow(name,s.marked)))+
      `<p>4,500개 시각 중 ${num(d.marked)}개에 해당합니다. 이 구분은 결과를 집계할 때만 사용했습니다.</p>`)+
    details('카메라 보정과 수치 검사',
      table('온전한 바닥 기준점의 왕복 점검',['카메라','기준점','이미지 중앙값','이미지 최대','평면 중앙값','평면 최대'],d.landmarks.map(m=>[num(m.camera),num(m.n),fmt(m.median,2)+'px',fmt(m.peak,2)+'px',metricText(m.floor),metricText(m.maxFloor)]))+
      `<p>공식 위치를 이미지로 투영한 뒤 되돌리는 합성 점검에서는 ${num(d.loop.total)}개 위치가 모두 0.000001m 이내로 복원됐습니다. 같은 수식의 수치적 일관성만 확인한 값입니다.</p>`),
   '상단 네 지표는 자동 검출과 직전 화면 조건입니다. 세로와 가로를 포함한 3차원 거리 0.5m는 비교용 기준입니다.')+
  panel('경기 시각별 공 추적',
    `<div class="toolbar">${select('depth-input','공 중심 입력',Object.entries(depthKeys),'app')}
      ${select('depth-method','시각 선택',Object.entries(timeMethods),'past')}
      ${select('depth-shot','슛 주변으로 이동',[['-','시각 선택'],...d.inputs.app.past.shots.map((x,i)=>[i,clock(x.ms/1000,2)+' · '+shotLabels[D.angles.shots[i].kind]])],'-')}</div>
    <div class="cam-controls">
       <button type="button" id="depth-back" aria-label="이전 1초">−1초</button>
       <input type="range" id="depth-seek" aria-label="3차원 공 추적 시각" min="0" max="4499" step="1" value="0">
       <button type="button" id="depth-forward" aria-label="다음 1초">+1초</button>
       <output id="depth-now" for="depth-seek"></output>
    </div>
    <div class="cam-plot" id="depth-plot"></div>${keySpots(arrayDepthTags)}
    <div id="depth-point" aria-live="polite"></div><div class="stack" id="depth-stats"></div>`,
    '첫 줄은 선택한 조건, 둘째 줄은 자동 검출 직전 화면, 셋째 줄은 수기 직전 화면입니다. 한 칸은 40ms입니다.')
}

function bindDepth(d){
  const seek=$('#depth-seek')
  const frame=()=>Number(seek.value)
  const input=()=>$('#depth-input').value
  const method=()=>$('#depth-method').value
  const chosen=()=>d.inputs[input()][method()]
  const shift=delta=>{seek.value=String(Math.max(0,Math.min(4499,frame()+delta)));update()}
  function draw(){
    const f=frame(),start=Math.min(Math.max(f-37,0),d.n-75)
    const sequence=chosen().states
    const label=clock(f/25,2)
    $('#depth-now').textContent=label
    $('#depth-back').disabled=f===0
    $('#depth-forward').disabled=f===d.n-1
    seek.setAttribute('aria-valuetext',label)
    const series=[['선택',sequence],['자동 · 직전',d.inputs.app.past.states],['수기 · 직전',d.inputs.manual.past.states]].map(([name,s])=>[name,s.slice(start,start+75),true])
    $('#depth-plot').innerHTML=camSvg(series,arrayDepthTags,f-start,75,'선택한 시각 주변의 3초')+
      `<small>${clock(start/25,2)} ~ ${clock((start+74)/25,2)}</small>`
    const lower=Math.floor(f/25)*25
    const block=sequence.slice(lower,lower+25)
    $('#depth-point').innerHTML=`<p>${badge(arrayDepthTags[sequence[f]][0],sequence[f]==='A'?'':'warm')} ${label} · ${depthKeys[input()]} · ${timeMethods[method()]}</p>
       <p>${clock(lower/25)}부터 1초 동안 ${num(block.replace(/[CD]/g,'').length)}번 복원했고 25개 시각 중 ${num(block.replace(/[^A]/g,'').length)}개가 0.5m 이내였습니다.</p>`
  }
  function update(){
    $('#depth-shot').value='-'
    draw()
  }
  function changeMethod(){
    const x=chosen(),v=x.total,c=x.continuous
    const reading=(title,z)=>[title,num(z.n),num(z.enough),num(z.calls),countpct(z.hit,z.n),metricText(z.median)]
    $('#depth-stats').innerHTML=table('선택한 조건의 연속성',['복원 구간 수','최장 복원','최장 0.5m 이내','최장 미복원','0.25m 이내','1m 이내','오차 상위 10% 경계'],[[
      num(c.blocks),timing(c.longest/25),timing(c.close/25),timing(c.holes/25),box(v.close,v.n),box(v.coarse,v.n),metricText(v.error.p90)
    ]])+
    table('복원을 지지한 카메라 수',['카메라','복원','0.5m 이내','복원 중 일치'],[
      ['두 대',num(v.singlePair),num(v.hit-v.strongHits),share(v.hit-v.strongHits,v.singlePair)],
      ['세 대 이상',num(v.strong),num(v.strongHits),share(v.strongHits,v.strong)]
    ])+
    table('추정 이동 속도와 궤적 복원',['추정 속도','기준','2개 이상','복원','전체 중 0.5m 이내','오차 중앙값'],[
      reading('3m/s 미만',x.speeds.slow),reading('3~8m/s 미만',x.speeds.middle),reading('8m/s 이상',x.speeds.fast)
    ])+
    `<p>공개 추정 궤적에서 전후 80ms의 위치 변화를 사용했습니다. 궤적 보간과 위치 오차가 섞여 있어 실제 패스 또는 슛 속도를 확정하기 어렵습니다. 연속 구간 시간은 이어진 표본 수를 초당 25개로 환산했습니다.</p>`+
    table('슛 기록 전후 0.6초',['기록 시각','기준','2개 이상','복원','전체 중 0.5m 이내','오차 중앙값'],x.shots.map(z=>reading(clock(z.ms/1000,2),z)))
    draw()
  }
  function changeSource(){
    const field=$('#depth-method')
    field.querySelector('[value="offset"]').disabled=input()==='manual'
    if(!d.inputs[input()][field.value])field.value='past'
    changeMethod()
  }
  $('#depth-input').onchange=changeSource
  $('#depth-method').onchange=changeMethod
  $('#depth-back').onclick=()=>shift(-25)
  $('#depth-forward').onclick=()=>shift(25)
  $('#depth-shot').onchange=e=>{
    if(e.target.value==='-')return
    seek.value=String(Math.round(chosen().shots[Number(e.target.value)].ms/40))
    draw()
  }
  seek.oninput=update
  changeSource()
}

