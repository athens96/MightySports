// Event windows start at the pass. The five-second and ten-second outcomes can overlap.
const pwSections={overview:'그다음 5초와 10초',sectors:'위치별 차이',bins:'두 조건과 시간',replication:'반복과 시계 대조',leagues:'대회별 차이',matches:'경기별 근거'}
const pwTasks={close:'첫 수비수가 3m 안에 있을 때',press:'협력 압박 전체',support:'16m 안 패스 지원'}
const pwMeasures={take:'5초 이내 상대 소유',active:'5초 이내 상대 행동',for:'10초 이내 공격팀 슈팅',against:'10초 이내 상대 슈팅',same:'10초 이내 같은 소유에서 슈팅',quality:'같은 소유 첫 슈팅의 기대득점',failed:'현재 패스 실패'}
const pwUnits={close:['6m 안 한 명','6m 안 두 명 이상'],press:['압박 미충족','압박 충족'],support:['16m 안 동료 0~1명','16m 안 동료 2명 이상']}
const pwVariants={all:'기준 전체',first:'소유 구간 첫 패스',circle:'6m 원 전체 보임',made:'성공 패스',lost:'실패 패스',rolled:'결과 순환 대조',spaced5:'5초 분리',spaced10:'10초 분리',isolated:'직전 5초 같은 팀 패스 없음',recent:'직전 5초 같은 팀 패스 있음'}
const pwDefinitions={
 take:'이후 5초 동안 상대 팀이 소유자로 기록된 사건이 하나라도 있으면 셉니다. 재개가 섞일 수 있습니다. 같은 팀이 새로 소유한 구간은 제외했습니다.',
 active:'이후 5초 동안 상대 팀이 소유한 일반 플레이 또는 역습에서 그 팀이 직접 패스, 운반, 슈팅 중 한 가지를 한 경우입니다.',
 for:'10초 안에 원래 패스한 팀이 슈팅을 한 경우입니다. 중간에 공을 빼앗기거나 경기가 멈췄다가 다시 시작해도 포함합니다.',
 against:'10초 안에 상대가 슈팅을 한 경우입니다. 표본이 적은 구역에서는 한두 건의 영향이 큽니다.',
 same:'패스한 공격팀이 10초 안에 같은 소유 구간에서 슈팅한 경우입니다. 같은 팀이 다시 공을 소유한 별도 구간은 제외합니다.',
 quality:'같은 소유 구간에서 10초 안에 시도한 첫 슈팅의 StatsBomb 기대득점입니다. 슈팅이 없으면 0으로 두고 패스 100개당 평균으로 환산합니다.',
 failed:'출발한 그 패스가 실패한 비율입니다. 후속 사건이나 슈팅의 발생 여부와 별도로 봅니다.'
}
const pwLeagues=()=>Object.keys(F.afterPass.groups).map(k=>[k,k==='all'?'모든 대회':k])
const pwRate=(v,key)=>key==='quality'?(Number.isFinite(v)?fmt(100*v,3)+' xG':'—'):pct(v,2)
const pwGap=(v,key)=>Number.isFinite(v)?(v>0?'+':'')+fmt(100*v,key==='quality'?3:2)+(key==='quality'?' xG':'%p'):'—'
const pwOur=(r,i)=>r.raw.map(q=>ratio(q[i+1],q[0]))
const pwAdjusted=(r,i)=>r.adj.map(q=>q[i])
const pwDiff=a=>a.every(Number.isFinite)?a[1]-a[0]:null
const pwInterval=(r,k,j=1)=>{
 const i=F.afterPass.labels.indexOf(k),a=r.lo?.[j]?.[i],b=r.hi?.[j]?.[i]
 return Number.isFinite(a)&&Number.isFinite(b)?pwGap(a,k)+' ~ '+pwGap(b,k):'—'
}
const pwNumber=(r,k)=>k==='quality'?fmt(r,3):num(r)
const pwSum=a=>a.reduce((u,v)=>u+v,0)
const pwCompared=r=>pwSum(r.kept)
const pwTotal=r=>pwSum(r.raw.map(q=>q[0]))
const pwButton=(name,value,label,on)=>`<button type="button" data-pw-${name}="${esc(value)}" aria-pressed="${on===value}">${esc(label)}</button>`
function pwView(){
 const selectOpt=(id,label,list,base,wide=false)=>select('pw-'+id,label,Object.entries(list).filter(([k])=>id!=='sample'||Object.hasOwn(F.afterPass.groups.all.results,k)),base,wide)
 return `<div class="controls">
  ${selectOpt('view','압박 이후',pwSections,'overview')}
  ${selectOpt('kind','비교 조건',pwTasks,'close')}
  ${selectOpt('metric','이후 결과',pwMeasures,'take',true)}
  ${select('pw-group','대회',pwLeagues(),'all')}
  ${selectOpt('sample','패스 표본',pwVariants,'all')}
  ${select('pw-game','경기 번호',[],'')}
  <a class="action" href="#football?tab=after" id="pw-link">이 비교 열기 ↗</a>
 </div><div id="pw-content" class="stack" aria-live="polite"></div>`+
 details('어떻게 확인했나',sbCredit()+
   `<p>StatsBomb 360에서 패스 주체 한 명과 당시 보이는 선수들을 전술판에 넣었습니다. 공격·수비 팀과 위치가 주어집니다. 세부 유형이 없고 일반 플레이 중인 패스에서 소유 팀까지 같은 경우를 골랐습니다. 패스 결과·이후 사건을 전술판에 보여 주지 않았습니다.</p>
   <p>협력 압박은 패서 3m 안에 상대 한 명이 있고 6m 안에 둘 이상인 상태입니다. 지원은 패서 16m 안 동료가 둘 이상일 때입니다. 두 판정이 있고 완료 여부를 확인할 수 있으며 같은 피리어드에 10초 이상 남은 경우를 비교합니다.</p>
   <p>두 조건이 모두 나온 같은 경기·팀·길이·측면·최근접 수비수 거리·양 팀 인원 구간을 찾았습니다. 한 구간의 두 표본 수가 a와 b일 때 양쪽 비율에 모두 ab/(a+b)의 가중치를 줬습니다. 구간이 겹치지 않으면 이 비교를 보류합니다. 압박을 위치와 거리에 맞춰 보면 첫 수비수가 3m 안에 있을 때만 양쪽 기록이 있습니다.</p>
   <p>경기를 통째로 2,000번 반복 추출한 값의 가운데 95%를 범위로 보입니다. 수치가 나오는 추출이 95%에 미치지 못하거나 한 경기만 있는 경우 범위를 비웁니다. 같은 팀이나 선수의 반복, 화면 밖 움직임, 경기 중 점수 차이와 감독의 의도는 통제하지 못했습니다. 탐색 결과로 지시의 효과를 단정할 수 없습니다.</p>`)
}
function pwDifference(r,k,metric){
 const i=F.afterPass.labels.indexOf(metric),base=pwOur(r,i),adj=pwAdjusted(r,i),names=pwUnits[k]
 const other=metric==='quality'?'공격 패스 100개당':'패스를 기준으로'
 return cards(
  stat('비교가 가능한 패스',num(pwCompared(r)),box(pwCompared(r),pwTotal(r))+'건 · '+share(pwCompared(r),pwTotal(r))),
  stat(names[0],pwRate(adj[0],metric),num(r.kept[0])+'건 · 조건을 맞춘 비율'),
  stat(names[1],pwRate(adj[1],metric),num(r.kept[1])+'건 · 조건을 맞춘 비율'),
  stat('뒤 조건 − 앞 조건',pwGap(pwDiff(adj),metric),r.compared!=null?'비교 가능한 '+num(r.compared)+'경기':num(r.shared)+'개 비교 구간'))+
  panel(pwMeasures[metric],`<p>${pwDefinitions[metric]}</p>`+
   table('표본 대응 전후',['조건','결과 합 / 표본','전체','대응 표본','조건을 맞춘 값'],names.map((name,n)=>
    [name,pwNumber(r.raw[n][1+i],metric)+' / '+num(r.raw[n][0]),pwRate(base[n],metric),num(r.kept[n]),pwRate(adj[n],metric)]))+
    (r.lo!==undefined?table('경기 단위 반복 추출',['계산','차이','경기 재표집 범위','차이가 양수 / 음수인 경기'],[base,adj].map((q,j)=>
     [j?'같은 상황':'전체',pwGap(pwDiff(q),metric),pwInterval(r,metric,j),box(r.positive[j][i],r.negative[j][i])])):'')+
     (!r.shared?note('뒤 조건과 앞 조건이 함께 관측된 구간이 없어 차이 판단을 보류합니다.',true):''),
     other+' 비교했습니다. 양수이면 오른쪽 조건에서 해당 결과가 더 자주 나타났다는 뜻입니다. 같은 선수의 반복과 다른 전술의 영향을 분리한 인과 효과로 보기 어렵습니다.')
}
function pwOverview(d,s){
 const r=d.results[s.sample][s.kind]
 const data=Object.entries(pwMeasures).map(([k,label],i)=>{
   const x=pwAdjusted(r,i),b=pwOur(r,i)
   return [pwButton('metric',k,label,s.metric),pwGap(pwDiff(b),k),pwRate(x[0],k),pwRate(x[1],k),pwGap(pwDiff(x),k),pwInterval(r,k)]
 })
 const shift={rolled:'결과만 앞뒤로 절반씩 순환한 대조군입니다. 실제 다음 장면을 대조한 수치와 구분하세요.',first:'같은 팀의 소유 구간마다 첫 유효 패스만 남겼습니다. 비슷한 상황의 수가 줄어들 수 있습니다.',circle:'경기장과 카메라가 패서 주변 6m의 원을 온전히 포함한 경우입니다.',made:'패스 결과가 성공으로 기록된 경우만 모은 사후 비교입니다.',lost:'패스 실패를 확인하고 나서 고른 표본입니다.'}
 return (shift[s.sample]?note(shift[s.sample],true):'')+pwDifference(r,s.kind,s.metric)+
   panel('나머지 결과도 함께 보기',table('후속 사건별 대조',['이후 결과','전체 차이',...pwUnits[s.kind],'대응 차이','대응 차이 범위'],data)+
    note('전술표시는 실제 압박 명령이나 성공 여부를 확정하지 않습니다. 하나의 슈팅이 여러 패스 뒤에 잡힐 수 있습니다. 반복과 시계 대조에서 중복 영향을 확인하세요.'))
}
function pwSectors(d,s){
 const a=F.afterPass.sectors.groups[s.group],idx=F.afterPass.labels.indexOf(s.metric)
 const units=['측면 0~10m 미만','안쪽 10~22m 미만','중앙 22m 이상']
 const labels=Array.from({length:6},(_,i)=>fmt(i*17.5,1)+'~'+fmt((i+1)*17.5,1))
 const heading=`<div class="pw-row"><b>진행 방향 →</b>${labels.map(k=>`<b>${k}m</b>`).join('')}</div>`
 const grid=units.map((row,w)=>{
   const cols=labels.map((title,n)=>{
     const id=String(n)+w,r=a[id][s.kind],delta=pwDiff(pwAdjusted(r,idx))
     const sign=!Number.isFinite(delta)||Math.abs(delta)<1e-10?'':delta<0?'pw-lower':'pw-higher'
     const count=pwCompared(r)
     const label=title+'m · '+row+' · '+(count?pwGap(delta,s.metric)+' · 대응 '+num(count)+'건':'대응 표본 없음')
     return `<button type="button" class="pw-zone ${sign}" data-pw-cell="${id}" aria-pressed="${s.cell===id}" aria-label="${label}"><b>${pwGap(delta,s.metric)}</b><small>${num(count)}건</small></button>`
   }).join('')
   return `<div class="pw-row"><b>${row}</b>${cols}</div>`
 }).join('')
 const check=F.afterPass.sectors.counts
 return panel('어느 위치에서 달랐나',
   `<div class="pw-frame" role="region" aria-label="패스 주체 위치 18개 구역" tabindex="0"><div class="pw-map">${heading+grid}</div></div>
   <p><strong>${pwMeasures[s.metric]}</strong> · ${pwUnits[s.kind][1]}의 값에서 ${pwUnits[s.kind][0]}의 값을 뺍니다. 주황은 증가, 청록은 감소입니다. 수치 아래는 두 조건을 합한 대응 표본 수입니다. 여러 구역에서 우연히 큰 차이가 나올 수 있습니다.</p>`+
   details('위치 대조 기록',`<p>전체에서 패스의 주체 위치와 사건표의 패스 출발 위치를 비교했습니다. ${num(check.eligible)}건 중 구역이 달라지는 경우는 ${num(check.changed)}건, 위치 차이가 2m를 넘는 경우는 ${num(check.overTwo)}건입니다. 슈팅의 기록 방향을 확인할 수 있던 ${num(check.knownEnd)}건 중 ${num(check.endRight)}건의 끝이 오른쪽 절반에 있었습니다.</p>`),
   '공격하는 팀의 자기 골라인에서 상대 골라인까지 105m로 환산했습니다. 가로줄은 가까운 터치라인에서 안쪽까지 거리입니다. 양 측면을 합쳤습니다.')+
   `<p class="pw-location">선택 구역 · ${labels[Number(s.cell[0])]}m · ${units[Number(s.cell[1])]}</p>`+
   pwDifference(a[s.cell][s.kind],s.kind,s.metric)
}
function pwBins(d,s){
 const idx=F.afterPass.labels.indexOf(s.metric),measure=pwMeasures[s.metric]
 const timing=Object.entries(d.table).sort(([l],[r])=>l.localeCompare(r))
 const names=code=>(code[0]==='1'?'압박 충족':'압박 미충족')+' · '+(code[1]==='1'?'지원 충족':'지원 미충족')
 const totals=timing.map(([k,r])=>[names(k),num(r.raw[0]),pwNumber(r.raw[idx+1],s.metric),pwRate(ratio(r.raw[idx+1],r.raw[0]),s.metric)])
 const top=panel(measure+' · 네 가지 상황',
    table('압박과 지원 조합',['출발 시점','패스','결과 합','제시한 표본에서'],totals)+
    note('위치를 맞추기 전 전체 패스입니다. 협력 압박과 지원의 네 가지 조합을 비교하며, 공격 방향과 경기 시간에 따라 표본 구성이 달라질 수 있습니다.'))
 const windows=timing[0][1].bins[s.metric]
 if(!windows)return top
 const rows=windows.map((_,i)=>[String(i+1)+'초 이내',...timing.map(([,r])=>{
    const first=r.bins[s.metric][i],running=pwSum(r.bins[s.metric].slice(0,i+1))
    return share(running,r.raw[0],2)+' <small>'+num(running)+'건 (+'+num(first)+')</small>'
 })])
 return top+panel('처음 해당 결과가 나온 시각',table('후속 사건 최초 도달 시각',['출발 후',...timing.map(([k])=>names(k))],rows),
   '패스별로 첫 결과만 표시합니다. 누적 비율과 건수 뒤의 괄호는 그 1초에 새로 연결된 수입니다. 같은 사건과 연결되는 여러 패스가 남아 있습니다.')
}
function pwPairLine(label,r,k) {
 const i=F.afterPass.labels.indexOf(k),adj=pwAdjusted(r,i)
 return [label,box(pwCompared(r),pwTotal(r)),num(r.compared),pwRate(adj[0],k),pwRate(adj[1],k),pwGap(pwDiff(adj),k),pwInterval(r,k)]
}
function pwPairHeaders(s,title){
 return [title,'대응 / 대상','대응 경기',...pwUnits[s.kind],'차이','차이 범위']
}
function pwReplication(d,s){
 const {checks}=F.afterPass,a=checks.counts
 const segments={...d.results,...checks.groups}
 const methods=Object.entries(pwVariants).map(([k,label])=>pwPairLine(label,segments[k][s.kind],s.metric))
 const countRows=Object.entries(pwMeasures).filter(([k])=>Object.hasOwn(a,k+'Events')).map(([k,label])=>
    [label,num(a[k+'Opportunities']),num(a[k+'Events']),num(a[k+'Repeated']),num(a[k+'Sequences']),
     num(a['timestampFlag'+k]),num(a['includeTiesFlag'+k])])
 return panel(pwMeasures[s.metric]+' · 중복과 관측 조건',table('겹친 관측 대조',pwPairHeaders(s,'패스 표본'),methods)+
    `<p>5초 분리에서는 양 팀의 패스를 시간순으로 보고 한 번 선택한 뒤 5초까지의 패스를 건너뜁니다. 10초 분리도 같은 방식입니다. 10초짜리 결과에는 5초만 분리해도 겹침이 남습니다.</p>
     <p>결과 순환 대조는 같은 경기·팀·피리어드 안에서 결과만 절반 길이만큼 돌립니다. 성공과 실패는 사후 정보입니다. 전체와 조건별 결과를 더하지 않습니다.</p>`)+
    panel('같은 후속 사건이 몇 번 들어갔나',table('다시 연결한 후속 사건',['후속 결과','연결 패스','고유 첫 사건','여럿에 연결','소유 구간','시간순만 썼을 때 변화','동시각 포함 시 변화'],countRows)+
     `<p>원본의 ${num(checks.reversedGames)}경기에서 사건 순서와 시각이 어긋난 곳이 ${num(a.reversedTimes)}개 있었습니다. 원본 순서를 가렸을 때 후속 사건 목록이 바뀐 패스는 ${num(a.timestampPool)}개, 동시각까지 포함했을 때는 ${num(a.includeTiesPool)}개였습니다. 오른쪽 두 열은 결과의 유무가 달라진 패스 수입니다.</p>`,
     '모든 대회와 전체 138,618개 패스 기준입니다. 한 패스마다 첫 사건만 찾은 다음 같은 사건 번호를 한 번씩 세었습니다. 두 개 이상의 패스가 같은 사건에 연결된 경우도 별도로 표시합니다.')
}
function pwLeagueTable(s){
 const rows=pwLeagues().map(([k,title])=>pwPairLine(pwButton('group',k,title,s.group),F.afterPass.groups[k].results[s.sample][s.kind],s.metric))
 return panel(pwMeasures[s.metric]+' · 대회에 따른 차이',table('대회별 차이',pwPairHeaders(s,'대회와 시즌'),rows),
  '각 대회에서 같은 조건에 함께 나타난 패스끼리 비교합니다. 표본이 없을 때는 비율을 비웠습니다. 대회 이름으로 들어가 구역별로 살펴볼 수 있습니다.')
}
function pwGame(d,s){
 const g=F.afterPass.games.find(q=>q.key===s.game),n=g.input
 const gates={pattern:'일반 플레이 외',team:'소유 팀이 다름',press:'압박 보류',support:'지원 보류',result:'패스 결과 불확실',boundary:'남은 시간 10초 미만'}
 const title=esc(g.group)+' · '+esc(g.key)
 const rows=Object.entries(gates).map(([k,l])=>[l,num(n[k]),num(d.input[k])])
 return panel('경기별 포함과 보류',table('패스 선정 단계',['검사','해당 경기','선택 대회'],[
    ['원래 360과 연결',num(n.assessed),num(d.input.assessed)],...rows,['분석에 사용',num(n.eligible),num(d.input.eligible)]]),
    title+' · 앞에서부터 처음 해당하는 이유에만 제외 수를 넣었습니다. 패스가 없던 경기도 남겼습니다.')+
   pwDifference(g.raw[s.kind],s.kind,s.metric)
}
function bindPw(params){
 const names=['view','kind','metric','group','sample','game']
 const el=Object.fromEntries(names.map(k=>[k,$('#pw-'+k)]))
 const valid=(e,v)=>[...e.options].some(item=>item.value===v)
 for(const k of names)if(valid(el[k],params.get(k)))el[k].value=params.get(k)
 let cell=params.get('cell')
 function render(keep=el.game.value){
   const view=el.view.value
   const mask={view:true,kind:view!=='bins',metric:true,group:!['leagues','replication'].includes(view),sample:['leagues','overview'].includes(view),game:view==='matches'}
   if(!mask.group)el.group.value='all'
   if(!mask.sample||!Object.hasOwn(F.afterPass.groups.all.results,el.sample.value))el.sample.value='all'
   if(view==='bins'&&!Object.hasOwn(F.afterPass.groups.all.table['00'].bins,el.metric.value))el.metric.value='take'
   for(const option of el.metric.options)option.disabled=view==='bins'&&!Object.hasOwn(F.afterPass.groups.all.table['00'].bins,option.value)
   const group=el.group.value,d=F.afterPass.groups[group]
   if(mask.game){
     const fixtures=F.afterPass.games.filter(q=>group==='all'||q.group===group)
     el.game.innerHTML=fixtures.map(q=>`<option value="${q.key}">${esc(q.group)} · ${q.key} · ${num(q.input.eligible)}건</option>`).join('')
     if(valid(el.game,keep))el.game.value=keep
   }
   const s=Object.fromEntries(names.map(k=>[k,el[k].value]))
   const url=new URLSearchParams({tab:'after'})
   for(const k of names){
     el[k].closest('label').hidden=!mask[k]
     if(mask[k])url.set(k,s[k])
   }
   if(view==='sectors'){
     const areas=F.afterPass.sectors.groups[group]
     if(!Object.hasOwn(areas,cell))cell=Object.keys(areas).sort((a,b)=>pwCompared(areas[b][s.kind])-pwCompared(areas[a][s.kind])||a.localeCompare(b))[0]
     s.cell=cell
     url.set('cell',cell)
   }
   $('#pw-link').href='#football?'+url.toString()
   const body={overview:pwOverview,bins:pwBins,replication:pwReplication,sectors:pwSectors,matches:pwGame,leagues:(_,s)=>pwLeagueTable(s)}
   const scope=group==='all'?'모든 대회':group
   const label=mask.sample?pwVariants[s.sample]:'기준 전체'
   $('#pw-content').innerHTML=`<div class="line">${badge(scope+' · '+num(d.eligible)+' / '+num(d.seen)+'경기')}<small>${esc(label)} · StatsBomb 360 · 패스 순간 위치로 대조</small></div>`+
    (d.input.eligible?'':note('이 대회에는 비교 조건을 모두 갖춘 패스가 없습니다.',true))+body[view](d,s)
   for(const b of $$('[data-pw-group]'))b.onclick=()=>{
     el.group.value=b.dataset.pwGroup
     el.view.value='sectors'
     cell=null
     render()
     el.group.focus()
   }
   for(const b of $$('[data-pw-metric]'))b.onclick=()=>{
     el.metric.value=b.dataset.pwMetric
     render()
     el.metric.focus()
   }
   for(const b of $$('[data-pw-cell]'))b.onclick=()=>{
     const start=$('.pw-frame').scrollLeft
     cell=b.dataset.pwCell
     render()
     $('.pw-frame').scrollLeft=start
     $('[data-pw-cell="'+cell+'"]').focus({preventScroll:true})
   }
 }
 for(const field of names)el[field].onchange=()=>{
   if(['group','kind'].includes(field))cell=null
   render()
 }
 render(params.get('game'))
}

