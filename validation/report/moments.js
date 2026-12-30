// Follow the evidence available to the alert policy in game-event order.
const momentRegion={all:'전체',club:'클럽',men:'남자 국가대표',women:'여자 국가대표'}
const momentArms={app:'전술판 순위 누적',lab:'부분 관측 실험'}
const momentParts=['','전반','후반','연장 전반','연장 후반']
const momentShape=f=>f?f.split('').join('-'):'보류'
const changeName=q=>q.key+' · '+(q.team?'원정':'홈')+' · '+momentParts[q.period]+' '+clock(q.ms/1000,1)+' · '+momentShape(q.before)+' → '+momentShape(q.after)
const voteRule=c=>c>100?'전부 보류':fmt(c)+'%p 이상'
const momentGroups={
  both:['전후 배치 일치',q=>q.lab.both],
  hit:['도착 배치 일치',q=>q.lab.target],
  late:['시각만 일치',q=>q.lab.time&&!q.lab.target],
  early:['변경 전부터 새 배치 표시',q=>q.lab.previous===q.after],
  quiet:['새 배치가 누적 1위였지만 알림 불일치',q=>q.lab.supported&&!q.lab.target],
  few:['전술판 유효 관측 1~2회',q=>q.app.active>0&&q.app.active<3],
  blind:['이후 2분간 관측 없음',q=>!q.app.views],
  all:['변경 전체',()=>true]
}
function momentDashboard(){
  const a=F.moments.groups.all,x=a.recorded,r=a.lab.alarms
  return cards(
   stat('등록 배치 변경',num(x.change)+'건',num(a.matches)+'경기 · 같은 이름 '+num(x.same)+'건 별도'),
   stat('새 배치와 알림 일치',box(r.target,r.pred),share(r.target,r.pred,2)+' · 부분 관측 실험','warn'),
   stat('전후 배치까지 일치',num(r.both)+'건',box(r.both,r.ref)+' · 변경 기록 기준'),
   stat('선발 배치 유지',share(a.app.scopes.all.initialHit,a.app.scopes.all.n),'처음 배치를 안다고 가정한 시점별 일치율'))+
   note('패스 순간의 두 팀 위치에서 등록 배치가 바뀐 때를 찾았습니다. 현재 전술판의 1위 후보를 누적하는 방식과, 최소 5명이 보이면 분류하는 방식을 별도로 시험했습니다. 자동 알림은 두 실험 모두 확인용입니다. 감독의 지시와 경기 중 대형은 등록 기록과 다를 수 있습니다.')+
   `<div class="controls" role="group" aria-label="등록 배치 분석">
    <button data-moment-view="case">변경 전후</button><button data-moment-view="audit">놓친 이유</button>
    <button data-moment-view="counts">시점별 일치</button><button data-moment-view="test">대회별 검증</button>
    <button data-moment-view="edition">기록 결측</button></div>
    <div id="moment-body" class="stack"></div>`+sbCredit()
}

function momentGraphic(q,at){
  const xx=t=>Math.max(106,106+(t+60000)*650/180000)
  const ticks=[-60,-30,0,30,60,90,120].map(t=>`<path d="M${xx(t*1000)},28v126" stroke="${t===0?'#204445':'#cededb'}" stroke-dasharray="${t===0?'5 3':'2 6'}"/><text x="${xx(t*1000)}" y="19" text-anchor="middle">${t===0?'등록':(t>0?'+':'')+t+'초'}</text>`)
  const lanes=[]
  for(const [i,label] of ['필드 선수 수','전술판 누적','부분 관측 누적','실험 알림'].entries()){
    const top=i*32+46
    lanes.push(`<text x="92" y="${top+4}" text-anchor="end">${label}</text><path d="M106,${top} h650" stroke="#dae5e2"/>`)
    for(const e of q.trace){
      const x=xx(e[1])
      const m=`${e[0]} · ${e[1]<0?'−':'+'}${fmt(Math.abs(e[1])/1000,3)}초`
      if(i===0){
        const n=e[3],h=2+n*1.9
        lanes.push(`<rect x="${x-1.5}" y="${top+10-h}" width="3" height="${h}" fill="${n<5?'#a8bbb6':n<10?'#5085a4':'#0b6664'}"><title>${m} · ${n}명</title></rect>`)
      }else if(i===3){
        for(const j of [5,6])if(e[j][7]){
          lanes.push(`<path d="M${x},${top+(j===5?-6:6)}l4 -4 4 4 -4 4z" fill="${e[j][8]&2?'#008268':'#b95626'}"><title>${m} · ${j===5?'전술판':'부분 관측'} · ${auditForm(e[j][2])}</title></path>`)
        }
      }else{
        const r=e[4+i],f=r[1],c=f?(f===e[4]?'#008268':'#b95626'):'#96a8a7'
        lanes.push(`<circle cx="${x}" cy="${top}" r="3.6" stroke="${c}" stroke-width="1.2" fill="${r[3]?c:'white'}"><title>${m} · ${auditForm(f)}</title></circle>`)
      }
    }
  }
  return `<div class="moment-plot"><svg viewBox="0 0 790 164" role="img" aria-label="기록 전 60초부터 이후 120초까지의 패스 순간 선수 수와 각 실험의 누적 1위">
     ${ticks.join('')}${lanes.join('')}<path d="M${xx(at)},27v131" stroke="#263d62" stroke-width="2"/>
   </svg></div>`
}

function momentCase(d){
  const choices=Object.entries(momentGroups).map(([k,[name,test]])=>[k,name+' · '+num(d.changes.filter(test).length)+'건'])
  return panel('변경 시각 앞뒤로 패스 한 번씩 보기',
   `<div class="toolbar">${select('moment-filter','변경 찾기 · 실험 결과와 관측 조건',choices,'both',true)}
    <label for="moment-choice" class="field grow">경기 ID와 등록 변경<select id="moment-choice"></select></label></div>
    <div id="moment-facts"></div>
    <div id="moment-chart"></div>
    <div class="controls">
    <button id="moment-prev">이전</button>
    <input type="range" id="moment-step" min="0" max="1" value="0" aria-label="기록 순서대로 이동">
    <button id="moment-next">다음</button>
    <button id="moment-zero">등록 시각</button><button id="moment-call">알림으로 이동</button></div>
    <div id="moment-readout" aria-live="polite"></div>`,
    '같은 전후반 또는 연장 안에서 변경 전 60초부터 이후 120초까지 비교합니다. 첫 두 사례는 전후 배치까지 맞춘 경우입니다. 나머지 조건도 선택해 비교할 수 있습니다.')+
   panel('2분 안에 새 후보가 얼마나 자주 나왔나',
    `<div id="moment-history"></div><p>그래프의 점은 한 번의 패스입니다. 초록은 그때의 등록 배치와 누적 1위가 같은 경우, 주황은 다른 경우, 회색은 보류입니다. 빈 원은 현재 새 표가 들어오지 않았음을 뜻합니다. 알림 행은 위쪽이 전술판, 아래쪽이 부분 관측 실험입니다. 이 변경과 도착 배치까지 짝지어진 알림에만 초록 마름모를 표시합니다.</p>`+
    note('장면은 공개 자료의 일반 패스와 위치 키가 정확히 연결된 시점에 한합니다. 재생 간격과 경기 시각의 간격은 다릅니다. 같은 시각의 기록은 사건 순서를 따릅니다. 한 창 안에 다른 대형 변경도 있을 수 있습니다.'))
}

function bindMomentCase(d,params){
  const filter=$('#moment-filter'),choice=$('#moment-choice'),step=$('#moment-step')
  let q,records,zero,alarms
  function seek(i){
    const k=Math.max(0,Math.min(i,records.length-1))
    step.value=String(k)
    const row=records[k],at=row?row[1]:0
    $('#moment-prev').disabled=k===0
    $('#moment-next').disabled=k===records.length-1
    $('#moment-call').disabled=alarms.length===0
    $('#moment-chart').innerHTML=momentGraphic(q,at)
    const label=row?`${k<zero?'변경 전':'변경 후'} ${fmt(Math.abs(at)/1000,3)}초 · ${row[2]?'상대 패스':'우리 패스'} · 우리 필드 선수 ${row[3]}명 · 당시 등록 ${auditForm(row[4])}`:`등록 변경 · ${auditForm(q.before)} → ${auditForm(q.after)}`
    step.setAttribute('aria-valuetext',label)
    if(!row){
      $('#moment-readout').innerHTML=`<p><strong>${label}</strong></p>`+note(q.app.views?'다음을 누르면 변경 뒤의 첫 패스에서 새로 들어온 표를 확인할 수 있습니다.':'이후 120초 안에 위치가 연결된 일반 패스가 없습니다. 앞쪽의 관측은 별도로 표시합니다.', !q.app.views)
      return
    }
    $('#moment-readout').innerHTML=`<p><strong>${label}</strong></p>`+
      table('한 시점의 판정',['실험','새 관측','현재 1위','최근 표본','누적 1위','득표 차','누적 표시','알림','이 변경과 대조'],
      ['app','lab'].map((a,i)=>{
        const [first,best,posted,on,n,gap,total,call,ref]=row[5+i]
        return [momentArms[a],on?'추가':'없음',auditForm(first),num(n)+'회',auditForm(best),
          best?fmt(100*gap/total,1)+'%p':'—',auditForm(posted),call?'발생':'—',ref&4?'전후 일치':ref&2?'도착 일치':ref&1?'시각 일치':call?'연결 안 됨':'—']
      }))+
      `<p>${momentParts[q.period]} ${clock((q.ms+at)/1000,3)} · 사건 ${num(row[0])} · 선발 배치 ${auditForm(q.start)}</p>`
  }
  function open(){
    q=d.changes[Number(choice.value)]
    const g=d.games.find(v=>v.key===q.key)
    records=q.trace.slice()
    zero=records.findIndex(r=>r[0]>q.id)
    if(zero===-1)zero=records.length
    records.splice(zero,0,null)
    step.max=String(records.length-1)
    alarms=records.flatMap((r,i)=>r&&(r[5][7]||r[6][7])?[i]:[])
    $('#moment-facts').innerHTML=`<p><strong>${esc(g.league)} · ${esc(changeName(q))}</strong> · 사건 ${num(q.id)}<br>전후 명단에 모두 있는 ${num(q.shared)}명 중 ${num(q.moved)}명의 등록 위치가 바뀌었습니다.${q.swap?' 두 선수가 서로의 위치를 교환한 기록도 있습니다.':''}</p>`
    $('#moment-history').innerHTML=table('변경 후 누적 상태',['방식','알림 기준','패스','새 관측','새 배치가 현재 1위','누적 1위','표시 일치','도착 일치 시 지연'],
      ['app','lab'].map(a=>{
        const r=q[a]
        return [momentArms[a],voteRule(d.policies[q.sector][a].cut),num(r.views),num(r.active),num(r.appeared),num(r.supported),num(r.matches),r.delay===null?'—':fmt(r.delay/1000,3)+'초']
      }))
    seek(zero)
  }
  function choices(key){
    const matches=d.changes.map((q,i)=>[q,i]).filter(([q])=>momentGroups[filter.value][1](q))
    choice.innerHTML=matches.map(([q,i])=>`<option value="${i}">${esc(changeName(q))}</option>`).join('')
    const select=matches.find(([q])=>q.key+'-'+q.id===key)
    if(select)choice.value=String(select[1])
    open()
  }
  filter.onchange=()=>choices()
  choice.onchange=open
  step.oninput=()=>seek(Number(step.value))
  $('#moment-prev').onclick=()=>seek(Number(step.value)-1)
  $('#moment-next').onclick=()=>seek(Number(step.value)+1)
  $('#moment-zero').onclick=()=>seek(zero)
  $('#moment-call').onclick=()=>seek(alarms.find(i=>i>Number(step.value))??alarms[0]??zero)
  const key=params.get('key'),kind=params.get('kind')
  filter.value=Object.hasOwn(momentGroups,kind)?kind:key?'all':'both'
  choices(key)
}


function momentAudit(d){
  const all=d.groups.all, t=all.recorded, missingKeys=new Set(d.games.filter(g=>!g.counts.views).map(g=>g.key))
  const noData=d.changes.filter(q=>missingKeys.has(q.key)).length
  return panel('변경 알림을 세 가지 기준으로 비교',
   table('변경 알림 연결',['실험','알림','변경','시각만 요구','도착까지 요구','전후 모두 요구','정밀도','재현율','팀을 뒤바꾼 대조'],
    Object.entries(momentArms).map(([a,name])=>{
      const c=all[a].alarms
      return [name,num(c.pred),num(c.ref),num(c.time),num(c.target),num(c.both),share(c.target,c.pred,2),share(c.target,c.ref,2),num(c.swapped)]
    }))+
    `<p>같은 팀과 같은 전후반 또는 연장에서 변경 뒤 120초 이내에 발생한 알림을 비교합니다. 기준별로 일대일로 최대한 많이 연결하고 그 안에서 총 지연을 최소화했습니다. 정밀도와 재현율은 새 배치까지 일치해야 인정합니다. 대조군은 양 팀의 알림을 서로 바꿔 연결했습니다.</p>
      <p>부분 관측 실험에서 새 배치까지 맞은 ${all.lab.alarms.target}건의 중앙 지연은 ${fmt(all.lab.alarms.median,2)}초, 90백분위는 ${fmt(all.lab.alarms.p90,2)}초입니다. 기록상 경기 시각의 차이입니다. 앱 처리 속도는 이 값에서 알 수 없습니다.</p>`)+
    panel('변경 뒤 120초 동안 어떤 단서가 있었나',
      table('변경 사례의 단서',['같은 변경을 여러 행에서 셀 수 있음',...Object.values(momentArms)],
       [['변경 기록','n'],['연결된 패스 없음','noView'],['새 관측 3회 미만 · 0회 포함','few'],['새 관측 3회 이상','three'],['새 배치가 현재 1위였던 적 있음','candidate'],['누적 1위가 나온 적 있음','recent'],['새 배치가 누적 1위였던 적 있음','someLead'],['새 배치가 표시된 적 있음','board'],['첫 관측 직전부터 새 배치 표시','already'],['새 배치로 알림을 보내 기록과 연결','hit']].map(([name,k])=>[name,...['app','lab'].map(a=>num(all[a].availability[k])+'건')]))+
       `<p>패스가 전혀 없던 ${all.app.availability.noView}건 중 ${noData}건은 경기 전체에서 위치 키를 하나도 연결하지 못했습니다. 누적 1위와 표시 배치는 구분합니다. 직전과 같은 배치를 계속 보여 주면 새 알림을 보내지 않습니다.</p>`+
       note(`변경 기록 ${num(t.change)}건 중 ${num(t.changeLine)}건에서 수비수 숫자가 달라졌습니다. 등록 대형이 그대로인 전술 기록 ${num(t.same)}건 중 공통 명단 선수의 등록 위치가 달라진 건은 ${num(t.sameRoles)}건입니다. 이 중 ${num(t.sameSwap)}건에는 두 선수가 서로의 위치를 바꾼 경우가 포함됩니다. 등록 대형만으로 전술 변화를 다 설명할 수 없습니다.`))
}

const momentScope={all:'전체',opening:'선발과 같은 배치',different:'선발과 다른 배치',attack:'패스 팀',defence:'상대 팀',under5:'4명 이하',partial:'5~9명',ten:'정확히 10명',excess:'11명 이상'}
function momentCounts(d){
  return panel('등록 배치와 일치한 시점',
    `<div class="toolbar">${select('moment-sector','대회',Object.entries(momentRegion),'all')}
    ${select('moment-scope','평가 대상',Object.entries(momentScope),'different')}</div>
    <div id="moment-results"></div>`,
    '일반 패스 하나에 양 팀을 한 번씩 평가합니다. 선발 배치와 다른 시점만 선택하면 기존 배치를 유지하는 방법의 한계가 드러납니다.')+
    panel('특정 대형으로 편중되는가',`<div id="moment-names"></div>`+
      `<p>대형별 집계에는 선택한 대회의 모든 시점을 포함합니다. 즉시 후보, 최근 표결 1위와 알림을 반영한 표시를 구분합니다. 보류한 시점은 전체 대비 일치율의 분모에 포함합니다. 일부 대형은 다른 대회의 학습 자료에 없거나 전술판의 지원 목록에 없습니다.</p>`)
}
function bindMomentCounts(d){
  function draw(){
    const c=d.groups[$('#moment-sector').value],s=$('#moment-scope').value,rows=[]
    for(const [a,name] of Object.entries(momentArms)){
      const block=c[a].scopes[s]
      for(const [k,label] of [['instant','현재 1위'],['recent','최근 누적 1위'],['posted','알림 반영'],['initial','선발 배치 유지']]){
        if(a==='lab'&&k==='initial')continue
        const n=block[k+'Calls'], hit=block[k+'Hit']
        rows.push([k==='initial'?'단순 기준':name,label,num(block.n),num(n),num(hit),share(hit,n),share(hit,block.n),share(block[k+'Line'],block.n)])
      }
    }
    $('#moment-results').innerHTML=table('시점별 비교',['구분','출력','전체','후보 있음','일치','출력 중 일치','전체 중 일치','수비수 수 일치'],rows)+
      `<p>${num(c.matches)}경기 중 ${num(c.withData)}경기에 연결된 패스가 있습니다. 알림 반영과 선발 배치 유지에는 선발 배치를 알려 주었습니다. 나머지는 위치만 받습니다. 마지막 열은 대형 첫 숫자가 일치한 경우를 전체 시점으로 나눈 값입니다.</p>
       <p>선택한 시점에 새 표가 없었지만 과거 표 덕분에 누적 1위가 남은 건은 전술판 ${num(c.app.scopes[s].carry)}건, 부분 관측 실험 ${num(c.lab.scopes[s].carry)}건입니다.</p>`
    $('#moment-names').innerHTML=table('대형별 일치',['등록 배치','팀 시점','전술판 현재','전술판 누적','전술판 표시','실험 현재','실험 누적','실험 표시','선발 유지'],
      Object.entries(c.app.names).sort((a,b)=>b[1].n-a[1].n).map(([label,q])=>[auditForm(label),num(q.n),
      ...['app','lab'].flatMap(a=>['instant','recent','posted'].map(k=>share(c[a].names[label][k+'Hit'],q.n))),share(q.initialHit,q.n)]))
  }
  $('#moment-sector').onchange=draw
  $('#moment-scope').onchange=draw
  draw()
}

function momentTest(d){
  const rows=Object.entries(d.policies).flatMap(([g,arms])=>Object.entries(arms).map(([a,r])=>{
    const c=d.groups[g][a].alarms
    return [momentRegion[g],num(r.test),momentArms[a],a==='app'?'고정 순위':momentRegion[r.trained],momentRegion[r.calibrated],voteRule(r.cut),num(c.pred),num(c.ref),num(c.time),num(c.target),num(c.both),num(c.swapped)]
  }))
  return panel('대회를 바꿔도 변경을 맞힐 수 있었나',
   table('평가 대회와 조정 대회',['평가','경기','방식','학습','기준 조정','득표 차','알림','변경','시각','도착','전후','팀 교환'],rows)+
    note('부분 관측 실험의 도착 배치 일치는 남자 국가대표 경기에 집중됐습니다. 대회 조합마다 학습 자료와 알림 기준이 모두 달라집니다. 이 차이로 대회 자체의 난이도를 비교하기는 어렵습니다.',true)+
    `<p>팀 ID가 겹치지 않는 세 집합을 평가, 조정, 학습으로 나눠 순환했습니다. 전술판의 순위는 기존 설정 그대로 사용합니다. 부분 관측 실험은 필드 선수 5~10명이 보일 때 패스 팀과 상대 팀별로 위치 분포와 간격을 96개의 결정 트리에 입력합니다. 경기, 팀, 교체, 선수 신원, 시간과 기록된 전술은 분류기에 주지 않습니다.</p>
      <p>같은 전후반이나 연장에서 최근 120초, 최대 24회분 표를 합쳤습니다. 관측이 4회 미만이거나 1위가 동률이면 보류합니다. 1·2위 득표 차가 기준 이상이고 현재 표시와 다른 배치가 새 표와 함께 60초 이내 연속 세 번 나오면 알림을 보냅니다. 관측이 없거나 기준을 충족하지 못하면 연속 횟수를 초기화합니다.</p>`)+
    panel('다른 대회에서 고른 알림 기준',`<div class="toolbar">${select('moment-test','평가할 대회',Object.entries(momentRegion).slice(1),'men')}
       ${select('moment-method','실험',Object.entries(momentArms),'lab')}</div><div id="moment-tuning"></div>`+
    `<p>조정 대회에서 도착 배치까지 요구한 F1이 가장 높은 값을 택했습니다. 동률이면 오경보가 적고 기준이 높은 쪽을 택합니다. 일치 사례가 없으면 모두 보류합니다. 표의 득표 차는 확률이 아닙니다.</p>`)
}
function bindMomentTest(d){
  function draw(){
    const g=$('#moment-test').value,a=$('#moment-method').value,z=d.policies[g][a]
    $('#moment-tuning').innerHTML=`<p>조정 자료 · ${momentRegion[z.calibrated]} ${z.validation}경기</p>`+
      table('득표 차 실험',['기준','조정 알림','변경','도착 일치','정밀도','재현율','F1','결정'],
        z.settings.map(q=>[voteRule(q.cut),num(q.pred),num(q.ref),num(q.target),share(q.target,q.pred,2),share(q.target,q.ref,2),fmt(ratio(2*q.target,q.pred+q.ref),4),z.cut===q.cut?badge('채택'):'']))
  }
  $('#moment-test').onchange=draw
  $('#moment-method').onchange=draw
  draw()
}

function momentEdition(d){
  const r=d.archive,a=r.base,b=r.added,both=Object.fromEntries(Object.keys(a).map(k=>[k,a[k]+b[k]]))
  return panel('위치 키가 맞지 않는 경기',
   `<p>공개 360 자료 426경기에서 1경기는 원본 파일에 널 바이트가 16,384개 들어 있어 읽지 못했습니다. 비교한 425경기 중 7경기는 위치 키 ${num(r.missing)}개가 어느 사건과도 연결되지 않았습니다. ${num(r.matches)}경기의 사건 파일에서 고유 ID 형식의 값 ${num(r.searched)}개를 검색했고 겹친 키는 ${num(r.hits)}개였습니다.</p>`+
    table('연결할 수 없는 자료',['경기 ID','사건 ID','위치 키','널 바이트'],r.original.map(q=>[esc(q.key),num(q.events),num(q.frames),num(q.zero)]))+
    note('일반 패스와 360의 사건 식별자가 같은 경우에만 위치를 연결합니다. 위치 없이 기록된 전술 변경도 425경기 주 평가에 포함합니다. 파일을 읽지 못한 한 경기는 주 평가에서 제외했습니다.'))+
    panel('필드 선수로 표시된 점이 10개를 넘은 경우',
      table('원본의 인원 표기',['원본 표기','해당 팀 시점','경기','정확히 겹친 좌표가 있는 시점'],
        [['골키퍼 표시 없음',x=>!x.keeper],['골키퍼 포함 12개 이상',x=>x.keeper&&x.allMarkers>11]].map(([name,test])=>{
          const cases=d.quality.filter(test)
          return [name,num(cases.length),num(new Set(cases.map(v=>v.key)).size),num(cases.filter(v=>v.same).length)]
        }))+
        `<p>경기장 안의 표시 중 골키퍼를 제외했을 때 11~12개가 남은 ${d.quality.length}개 팀 시점을 원본 좌표와 대조했습니다. 두 실험 모두 새 표를 더하지 않았습니다. 앞서 들어온 표 때문에 전술판 누적 1위가 남은 시점은 ${d.groups.all.app.scopes.excess.carry}개, 부분 관측 실험에서 남은 시점은 ${d.groups.all.lab.scopes.excess.carry}개입니다. 원인이나 실제 인원은 단정할 수 없습니다.</p>`)+
    panel('다른 공개판을 쓰면 얼마나 달라지나',
      table('과거 자료 후보',['경기 ID','공개판','위치','연결','일반 패스 연결','보충 대조'],
       r.older.map(q=>[esc(q.key),labelSource('https://github.com/hudl/open-data/tree/'+q.rev+'/data/three-sixty',q.rev.slice(0,8)),num(q.frames),num(q.linked),num(q.joined),q.selected?badge('선택'):'제외']))+
      table('다른 공개판을 사용한 압박 대조',['범위','위치 연결','소유자 표시','비교 가능','일치','출력','압박 기록','F1'],
        [['주 평가',a],['이전판 4경기',b],['보충 합계',both]].map(([name,q])=>[name,num(q.views),num(q.n),num(q.able),num(q.tp),num(q.pred),num(q.ref),fmt(ratio(2*q.tp,q.pred+q.ref),5)]))+
      `<p>이전에 공개된 위치 자료 중 해당 경기의 사건 키와 모두 연결되는 가장 최근 자료를 하나씩 골랐습니다. 사건 표는 그대로입니다. 이미 있는 3경기의 위치 자료를 채우고 읽지 못했던 한 경기를 더해, 보충 비교에는 426경기 중 422경기의 연결된 위치가 있습니다. 이 결과를 변경 알림 평가에 합치지 않았습니다.</p>`+
      go('football?tab=press','압박 기준 확인'))
}

function bindMomentBoard(params){
  const d=F.moments,b=$$('[data-moment-view]'),target=$('#moment-body')
  const views={case:[momentCase,bindMomentCase],audit:[momentAudit],counts:[momentCounts,bindMomentCounts],test:[momentTest,bindMomentTest],edition:[momentEdition]}
  function open(key){
    pause()
    for(const el of b)el.setAttribute('aria-pressed',String(el.dataset.momentView===key))
    const [render,bind]=views[key]
    target.innerHTML=render(d)
    if(bind)bind(d,params)
  }
  for(const el of b)el.onclick=()=>open(el.dataset.momentView)
  open(b.find(el=>el.dataset.momentView===params.get('view'))?.dataset.momentView||'case')
}

