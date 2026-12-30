// One common sampling grid drives distances, event jumps, and paired outcomes.
function spRowsAt(r,t,i){
 const o=r.orientation,team=Number(t.side)
 const withheld=t.link==='early'&&(o.early===null||i<=o.at)
 const side=o[t.link]==='H'?team:1-team
 return [r.reference[i][team],...(withheld?[null,null]:[r.views.app[i][side],r.views.fallback[i][side]])]
}
const spCurveNames=['화면 기준','기본','보정']
const spCurveColors=['#143c47','#b75421','#007488']
const spDash=['','7 4','2 5']
function spCurves(r,t){
 const length=t.metric==='depth'
 const limit=length?30:36,span=length?105:68
 const chart=r.reference.map((_,j)=>spRowsAt(r,t,j).map(z=>z?.[length?1:2]??null))
 const w=780,h=207,baseline=174,top=15
 const greatest=Math.max(limit,...chart.flat().filter(Number.isFinite))
 const ceiling=Math.min(span,Math.ceil((greatest+2)/10)*10)
 const x=i=>48+12*i,y=v=>baseline-(baseline-top)*v/ceiling
 const points=[0,limit,ceiling]
 const axis=points.map(z=>`<g><line x1="42" y1="${y(z)}" x2="762" y2="${y(z)}" stroke="${z===limit?'#97541a':'#b9cccb'}" stroke-dasharray="${z===limit?'4 3':'none'}"/><text x="36" y="${y(z)+5}" text-anchor="end">${z}m</text></g>`).join('')
 const ticks=[0,5,10,15,20,25,30].map(z=>`<text x="${x(z*2)-6}" y="196" text-anchor="middle">${z}초</text>`).join('')
 const series=spCurveColors.map((color,k)=>{
    let line='',dots=''
    for(let i=0;i<chart.length;i++){
       let v=chart[i][k]
       if(!Number.isFinite(v))continue
       const first=!i||!Number.isFinite(chart[i-1][k])||r.scenes[i]!==r.scenes[i-1]
       const end=i===chart.length-1||!Number.isFinite(chart[i+1][k])||r.scenes[i]!==r.scenes[i+1]
       line+=(first?'M':'L')+x(i)+' '+y(v).toFixed(3)+' '
       if(first||end)dots+=`<circle cx="${x(i)}" cy="${y(v)}" r="2.7" fill="${color}"/>`
    }
    const dash=spDash[k]?'stroke-dasharray="'+spDash[k]+'"':''
    return `<g class="sp-curve"><path d="${line}" fill="none" stroke="${color}" stroke-width="2.6" ${dash} stroke-linecap="round" stroke-linejoin="round"/>${dots}</g>`
 }).join('')
 const hits=chart.map((v,i)=>{
    const hint=v.map((n,k)=>spCurveNames[k]+' '+(n===null?'보류':fmt(n,2)+'m')).join(' · ')
    return `<rect x="${x(i)-6}" y="3" width="12" height="179" fill="transparent" data-sp-goto="${i}"><title>${spTime(i)} · ${hint}</title></rect>`
 }).join('')
 const legend=spCurveColors.map((color,i)=>`<span><i style="border-top:3px ${['solid','dashed','dotted'][i]} ${color}"></i>${spCurveNames[i]}</span>`).join('')
 return `<div class="sp-graph">
 <div class="sp-legend">${legend}<span>${spMetric[t.metric]}</span></div>
 <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(r.key)} ${spSide[Number(t.side)]} · 0.5초마다 측정한 간격과 기준선">
 <rect x="42" width="720" y="${length?top:y(limit)}" height="${length?y(limit)-top:baseline-y(limit)}" fill="#fff1e5"/>
 ${axis}${ticks}${series}
 <g id="sp-marker" transform="translate(${x(t.step)} 0)" pointer-events="none"><path d="M0 9 V178" stroke="#142b2c" stroke-width="1.6"/><path d="M-5 3H5L0 10Z" fill="#142b2c"/></g>
 ${hits}</svg>
 <p class="small">주황색 배경은 이탈 영역입니다. 팀 확인 전, 선수 부족, 위치 누락은 빈칸으로 두고 장면이 바뀌면 선을 끊습니다. 선이 겹칠 때는 아래 표에서 같은 시각의 거리를 볼 수 있습니다.</p>
 </div>`
}

function spMarker(i){
 $('#sp-marker')?.setAttribute('transform','translate('+(48+12*i)+' 0)')
}

const spProbeNames={B:'대응 선수만',S:'팀과 역할 제공',X:'지면 위치 제공',SX:'양쪽 정보 제공'}
const spProbeNote='대응된 선수만 남긴 뒤 팀과 역할, 경기장 위치를 기준값으로 바꾼 사후 진단입니다. 위치를 주면 계산 가능한 인원도 달라집니다. 각 원인이 독립적으로 몇 회씩 작용했는지로 해석할 수 없습니다.'
function spTestPoint(data,r,t,i){
 if(!data)return ''
 const item=r.orientation
 const label=item[t.link]
 if(label===null||t.link==='early'&&i<=item.at)return ''
 const rows=data.probes.filter(p=>p.key===r.key&&p.mode===r.mode&&p.metric===t.metric)
 const team=Number(t.side)
 const info=Object.entries(spProbeNames).map(([k,name])=>{
   const a=label===item.audit||k.includes('S')?team:1-team
   const code=rows.find(z=>z.team===a)[k][i]
   return `<span>${name} <b data-sp-probe="${k}" class="sp-reading sp-${code}">${spState[code]}</b></span>`
 }).join('')
 return `<div class="sp-probes"><strong>해당 시점 사후 진단</strong>${info}</div><p class="small">기본 투영에서 조건을 바꾼 즉시 판정입니다. 보정과 연속 확인은 적용하지 않았습니다.</p>`
}

function spAttribution(d,t){
 if(!d)return ''
 const rows=d.rows.filter(r=>['mode','scope','metric','link'].every(k=>t[k]===r[k]))
 const z=rows.find(q=>spEntry(q,t))
 const alternatives=['app/hold','fallback/now','fallback/hold'].map(name=>rows.find(q=>q.arm+'/'+q.gate===name))
 const name=q=>spArm[q.arm]+' · '+spHold[q.gate]
 const label=(q,key)=>[name(q),num(q[key+'Normal']),num(q[key+'Held']),num(q[key+'Shared']),num(q[key+'Continued']),num(q[key+'Extra'])]
 const cols=['비교 조건','충족으로 판단','보류','동시에 시작','이미 켜짐','다른 시각에 시작']
 const mk=(k,description)=>table(description,cols,alternatives.map(q=>label(q,k)))
 const episodes=(k,description)=>table(description,['같은 이탈 구간','공통 포착','기본만','비교 조건만','모두 놓침'],alternatives.map(q=>
     [name(q),...['Both','OnlyBase','OnlyNext','Neither'].map(v=>num(q[k+v]))]))
 return panel('경보가 줄어든 시점을 다시 보면',
    `<p>기본 지면 좌표에서 한 번 확인한 오경보가 <strong>${num(z.falseBase)}번</strong> 시작됐습니다. 같은 순간에 다른 조건은 어떻게 반응했는지 확인합니다.</p>`+
    mk('false','기본 오경보 시작 시각의 판단')+
    note('앞 네 칸을 합하면 기본 오경보 시작 수입니다. 새 조건의 오경보 시작은 ‘동시에 시작’과 ‘다른 시각에 시작’을 더합니다. 0.5초 뒤에 울려도 다른 시각으로 셉니다.')+
    `<h3>같은 구간에서 새로 잡은 이탈과 놓친 이탈</h3>`+
    episodes('found','포착한 기준 구간의 교집합')+
    details('경보가 새로 시작된 구간과 다른 시각의 판단',
      episodes('started','새 경보의 기준 구간')+
      `<p>기준 이탈 시각에 시작한 경보 ${num(z.trueBase)}회</p>`+
      mk('true','기준 이탈 시점에 켜진 경우')+
      `<p>기준이 없는 시각에 시작한 경보 ${num(z.openBase)}회</p>`+
      mk('open','기준 불명 시점에 켜진 경우'))+
    `<h3>기본 오경보가 시작된 순간, 어떤 정보가 달라졌나</h3>`+
    table('오경보 시작 당시의 정보 진단',['사후 대조','충족','보류','이탈','기준 시각'],
        Object.entries(spProbeNames).map(([k,v])=>[v,num(z[k+'Normal']),num(z[k+'Held']),num(z[k+'Alert']),num(z.falseBase)]))+
    note(spProbeNote,true),
   '선택한 자료·모드·이탈 기준·팀 대응에서 모든 조건을 비교합니다. 시간 순서와 보류의 영향을 확인하려고 처음 집계를 본 뒤 추가한 분석입니다.')
}

const spKeys={fp:'오경보 시작',omitted:'놓친 지속 이탈',extra:'기본만 포착',gain:'추가 포착',noRef:'기준 없는 시작'}
function spMoments(pool,t){
 const out=Object.fromEntries(Object.keys(spKeys).map(k=>[k,[]]))
 for(const [idx,r]of pool.entries())for(const side of ['0','1']){
   const timeline=spLanes(r,{...t,side})
   const src=timeline[0][1],app=timeline[1][1],check=timeline[spSelected(t)][1]
   const add=(k,i)=>out[k].push({clip:r.key,side,step:i,order:idx*120+(+side)*60+i})
   for(let i=0;i<src.length;i++){
     if(check[i]!=='Y'||(i&&check[i-1]==='Y'&&r.scenes[i-1]===r.scenes[i]))continue
     if(src[i]==='N')add('fp',i)
     if(src[i]==='U')add('noRef',i)
   }
   for(const q of spEpisodePath(src,check,r.scenes)){
     const baseline=app.slice(q.a,q.b+1).includes('Y')
     if(q.first===null){
        add('omitted',q.a)
        if(baseline)add('extra',q.a)
     }else if(!baseline)add('gain',q.a)
   }
 }
 return out
}
function spGoButtons(targets){
 return `<div class="sp-next"><strong>같은 조건에서 다음 장면</strong>${Object.entries(spKeys).map(([k,v])=>
    `<button type="button" data-sp-seek="${k}" ${targets[k].length?'':'disabled'}>${v} · ${num(targets[k].length)}</button>`).join('')}</div>
    <p class="small">선택한 분할 또는 경기 안에서 두 팀을 순서대로 탐색합니다. 기본은 같은 입력 모드의 기본 투영과 즉시 판정입니다. 끝에서 다시 첫 장면으로 이동합니다.</p>`
}
function spNextPoint(list,pool,t){
 const index=pool.findIndex(x=>x.key===t.clip)
 const cursor=index*120+Number(t.side)*60+t.step
 return list.find(q=>q.order>cursor)||list[0]
}

