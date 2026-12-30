// A provider's transient defensive shape and a registered system are different
// targets. Keep the two tasks and all non-evaluable samples visible.
const layoutLabels = {observed:'감지 선수', full:'추정 포함', attack:'패스 팀', defence:'상대 팀'}
const layoutName = k => layoutLabels[k]
const layoutLimits = (key,d) => {
  const q=d.groups[key].limits
  const row=(n,r)=>[n+'m',num(r.met),num(r.alone),num(r.met-r.alone),num(r.wrongOnly),num(r.n-r.any),num(r.all),
      fmt(r.alternatives/r.n,2)]
  return details('1~8m 전체 비교',table('허용 오차별 포메이션 계획 판정',
    ['허용 거리','기준 충족','기준만 충족','기준과 다른 대형 동시','다른 대형만','모두 탈락','12개 모두 충족','평균 다른 대형 수'],
    Object.entries(q).map(([n,r])=>row(n,r))))
}
function layoutPass(d) {
  const src=d.skill
  const keys=['observed','full']
  const sensitivity=keys.flatMap(k => {
    const g=d.groups[k]
    return [['0.5초 전',g.checks['-5']],['패스 순간',g.counts],['0.5초 후',g.checks['5']]].map(([label,v])=>
      [layoutName(k),label,num(v.ranked),num(v.comparable),countpct(v.top1,v.comparable),countpct(v.singleHit,v.decided)])
  })
  return panel('패스 시점의 수비 대형과 비교',
     layoutPerformance(keys,d)+
     `<p>SkillCorner가 수비 구조를 제시한 패스입니다. 전체 ${num(src.passes)}건 중 조직적 수비로 분류하지 않은 ${num(src.unstructured)}건과 분류값이 비어 있는 ${num(src.unknown)}건은 대형 대조에서 제외했습니다.</p>
      <p>공급사는 패스가 진행되는 동안의 수비 위치에서 대형을 추정합니다. 앱에는 패스를 보낸 순간의 수비 선수만 제공합니다. 같은 회사의 좌표와 대형 기록이므로 독립된 정답으로 해석하기 어렵습니다.</p>`+
     details('관측 시점이 0.5초 달라졌을 때',table('수비 대형 시점 민감도',
        ['입력','관측 시점','후보 생성','비교 가능','1순위 일치','뚜렷한 1순위 일치'],sensitivity)+
        `<p>같은 패스의 대형 기록을 유지하고 위치를 읽는 시점만 바꿨습니다. 전후반 경계를 넘지 않습니다. 0.5초 후 결과는 사후 검토용입니다. 후보가 나온 표본은 각 시점마다 달라집니다.</p>`),
     '호주 A리그 20경기 · 10Hz · 공급사 수비 구조가 있는 패스 기준')
}
function layoutPerformance(keys,d){
  const rows=keys.map(k=>{
    const v=d.groups[k].counts
    return [layoutName(k),num(v.labelled),num(v.supported),num(v.ten),num(v.ranked),
       countpct(v.comparable,v.labelled),countpct(v.top1,v.comparable),countpct(v.top3,v.comparable)]
  })
  const clarity=keys.map(k=>{
    const v=d.groups[k].counts
    return [layoutName(k),num(v.comparable),num(v.weak),num(v.close),num(v.decided),
       countpct(v.singleHit,v.decided),countpct(v.singleHit,v.labelled)]
  })
  const baseline=keys.map(k=>{
    const v=d.groups[k].counts
    return [layoutName(k),num(v.contributed),num(v.comparable),share(v.top1,v.comparable),
       share(v.baseTop,v.comparable),share(v.back,v.comparable),share(v.baseBack,v.comparable)]
  })
  return table('포메이션 후보와 기록 대조',
      ['입력','표본','기준 대형 지원','필드 10명','후보 생성','비교 가능 / 표본','1순위 일치','상위 3개 포함'],rows)+
    `<p>기준 대형이 앱의 12개 대형 중 하나이고 선수가 10명 보이며 폭·길이가 충분해 후보가 나와야 비교할 수 있습니다. 1순위와 상위 3개는 비교 가능한 장면에서만 집계했습니다.</p>`+
    table('대형 후보가 뚜렷한 경우',
      ['입력','비교 가능','거리 초과','1·2위 근접','뚜렷한 1순위','이 중 일치','뚜렷하며 일치 / 전체 표본'],clarity)+
    `<p>최소 평균 거리가 8m 이내이며 두 번째 후보보다 0.6m 이상 가까운 경우에만 뚜렷하다고 봤습니다. 거리 초과와 1·2위 근접은 서로 겹칠 수 있습니다.</p>`+
    details('다른 경기에서 가장 흔한 대형과 비교',
      table('대형 및 최후방 인원 기준과의 비교',['입력','기여 경기','비교 가능','앱 1순위','최빈 대형','첫 줄 인원','최빈 인원'],baseline)+
      `<p>한 경기씩 제외하고 나머지 경기에서 가장 자주 기록된 대형과 수비 첫 줄 인원수를 각각 구했습니다. 그 값을 제외해 둔 경기의 모든 비교 가능 장면에 넣어 앱과 같은 기준으로 채점했습니다. 첫 줄 인원은 대형 이름의 첫 숫자입니다.</p>`)
}


function layoutRegistry(d){
  const v=d.snapshots
  const names=['attack','defence']
  const changes=names.flatMap(k=>Object.entries(d.groups[k].checks).map(([type,q])=>[
     layoutName(k),type==='shift'?'변경 기록 후':'선발 기준',num(q.labelled),num(q.comparable),
     countpct(q.top1,q.comparable),num(q.changed),num(q.latest),num(q.opening)]))
  return panel('경기 기록에 기재된 대형과의 차이',
    sbCredit()+layoutPerformance(names,d)+
    `<p>선발 기록 ${num(v.starts)}개로 시작해 경기 중 전술 변경이 기록된 ${num(v.shifts)}회부터 해당 팀의 등록 정보를 갱신했습니다. 이 중 실제로 직전 대형의 숫자 배열이 달라진 경우는 ${num(v.changes)}회입니다. 선수 교체나 공격권 전환만으로 대형을 갱신하지 않았습니다.</p>`+
    details('변경 이후에는 어느 쪽에 더 가까웠나',
       table('대형 변경 이전과 이후',['대상','시점','표본','비교 가능','1순위 일치','선발과 다름¹','현재와 일치¹','선발과 일치¹'],changes)+
       `<p>¹ 선발 등록과 현재 등록이 서로 다르고, 둘 다 앱에서 지원하며 후보가 나온 장면입니다. 같은 숫자 대형을 유지한 전술 변경도 두 번째 행의 전체 표본에 들어갑니다.</p>`)+
    details('표본 수와 공격 방향 점검',
       `<p>StatsBomb 360의 일반 패스 ${num(v.plain)}건에서 장면이 없던 ${num(v.missing)}건, 행위자가 분명하지 않은 ${num(v.actorIssue)}건을 제외한 ${num(v.views)}장을 각 팀에 사용했습니다. 압박 시험은 소유자를 확인해야 하므로 이 중 6장이 더 빠집니다.</p>
        <p>패스 팀은 오른쪽으로 공격한다고 놓았습니다. 골키퍼의 위치가 표시된 경우 자기 진영에 있었던 비율은 패스 팀 ${countpct(v.passingGKOwn,v.passingGK)}, 상대 ${countpct(v.opposingGKOwn,v.opposingGK)}입니다. 골키퍼가 실제 하프라인을 넘을 수 있습니다.</p>`)+
    note('선발 기록과 전술 변경 기록은 특정 순간의 정답 대형을 제공하지 않습니다. 공을 갖고 전진하거나 수비로 내려서는 순간의 배치는 달라질 수 있습니다. 10명이 모두 잡힌 장면부터 선택 편향도 있습니다.',true),
    'StatsBomb 360 · 판독 가능한 425경기 · 연장 포함 · 승부차기 제외')
}
function layoutTab(){
  const d=F.layouts
  if(!d)return note('수비 대형과 등록 대형을 대조하고 있습니다.')
  const g=d.groups.observed.counts
  return cards(stat('수비 구조가 기록된 패스',num(g.labelled)+'건','호주 A리그 · 20경기'),
      stat('감지 선수로 비교 가능',share(g.comparable,g.labelled),box(g.comparable,g.labelled)+'건'),
      stat('비교할 때 1순위 일치',share(g.top1,g.comparable),box(g.top1,g.comparable)+'건'),
      stat('뚜렷하면서 일치',share(g.singleHit,g.labelled),box(g.singleHit,g.labelled)+'건 · 전체 기준','warn'))+
    panel('한 장면에 몇 가지 대형이 동시에 맞을까',
      `<div class="line">${select('formation-data','좌표',Object.entries(layoutLabels).slice(0,2),'observed')}
       <label class="field grow" for="formation-distance">계획의 허용 평균 거리
        <input id="formation-distance" type="range" min="1" max="8" step="1" value="8"></label>
       <output for="formation-distance" id="formation-radius">8m</output>
       <button id="formation-default">기본값</button></div>
       <div id="formation-summary" class="stack" aria-live="polite"></div>`+
      note('계획 충족은 현재의 폭과 길이에 맞춘 대형에서 평균 거리가 허용값 안에 든다는 뜻입니다. 감독의 지시를 따랐는지 확인하려면 다른 후보와의 차이와 선수별 움직임을 함께 검토하세요.'),
      '동일한 선수 좌표에 앱의 계획 비교를 거리마다 다시 실행했습니다. 설정을 바꿔 보는 사후 진단이며 아래 순위표에는 영향을 주지 않습니다.','formation-desk')+
    layoutPass(d)+layoutRegistry(d)+
    panel('대형별로 자주 혼동한 후보',
      `<div class="line">${select('formation-set','비교 조건',Object.entries(layoutLabels).map(([k,n])=>[k,(['observed','full'].includes(k)?'SkillCorner · ':'StatsBomb · ')+n]),'observed')}
        ${select('formation-name','기준 대형',[],'')}</div>
        <div class="stack" id="formation-confusion"></div>`,
      '선택한 기준 대형과 같은 장면에서 기하학적으로 가장 가까웠던 1순위 후보입니다. 허용 거리를 넘거나 1·2위 차이가 작을 때도 포함합니다.')
}
function bindLayout(){
  const d=F.layouts
  const show=()=>{
    const k=$('#formation-data').value,radius=$('#formation-distance').value
    const q=d.groups[k].limits[radius]
    $('#formation-radius').value=radius+'m'
    $('#formation-distance').setAttribute('aria-valuetext',radius+'미터')
    $('#formation-summary').innerHTML=bars([
      ['기록 대형만 충족',ratio(q.alone,q.n),box(q.alone,q.n)+'건'],
      ['기록 대형과 다른 대형',ratio(q.met-q.alone,q.n),box(q.met-q.alone,q.n)+'건','cool'],
      ['다른 대형만',ratio(q.wrongOnly,q.n),box(q.wrongOnly,q.n)+'건','warn'],
      ['모두 탈락',ratio(q.n-q.any,q.n),box(q.n-q.any,q.n)+'건','warn']
    ])+`<p>${radius}m에서 12개 대형이 모두 충족된 시점은 <b>${box(q.all,q.n)}건</b>입니다. 기록된 대형이 탈락한 시점은 ${num(q.missed)}건입니다.</p>`+
      layoutLimits(k,d)
  }
  const draw=()=>{
    const source=$('#formation-set').value,name=$('#formation-name').value
    const r=d.groups[source].labels[name]
    const supported=d.choices.includes(name)
    const calls=Object.entries(r.calls).sort((a,b)=>b[1]-a[1])
    $('#formation-confusion').innerHTML=
      (supported?'':note('현재 앱에 이 대형이 없습니다. 기록에 없는 대형으로 억지로 바꿔 일치율을 계산하지 않았습니다.',true))+
      `<p>${esc(name)} 기록 ${num(r.labelled)}건 중 ${num(r.ranked)}건에서 순위가 나왔습니다. ${supported?'기록과 같은 1순위는 '+num(r.top1)+'건입니다.':''}</p>`+
      bars(calls.map(([label,n])=>[esc(label),ratio(n,r.ranked),num(n)+'건',label===name?'':'cool']))
  }
  const refresh=()=>{
    const s=$('#formation-name')
    const previous=s.value
    const rows=d.groups[$('#formation-set').value].labels
    const names=Object.keys(rows).sort((a,b)=>rows[b].labelled-rows[a].labelled)
    s.innerHTML=names.map(n=>`<option value="${esc(n)}">${esc(n)} · ${num(rows[n].labelled)}건${d.choices.includes(n)?'':' · 미지원'}</option>`).join('')
    if(names.includes(previous))s.value=previous
    draw()
  }
  $('#formation-data').onchange=show
  $('#formation-distance').oninput=show
  $('#formation-default').onclick=()=>{$('#formation-distance').value='8';show()}
  $('#formation-set').onchange=refresh
  $('#formation-name').onchange=draw
  show()
  refresh()
}

