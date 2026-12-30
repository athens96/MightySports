// Each application call is fixed. Only correspondence with the second source changes.
const elcViews={game:'패스 대조',trace:'시계 변화',gate:'누락 단계',chains:'연속 패스와 원투',basis:'기준 기록'}
const elcModes={raw:'원래 시각',previous:'이전 사건만',fixed:'하프 전체 고정',review:'전후 사건 리뷰'}
const elcMethods={ten:'기본 10Hz',five:'기본 5Hz',wide:'10Hz · 1.55m',tight:'5Hz · 0.85m',odd:'5Hz · 0.1초 뒤',long:'10Hz · 0.2초 속도'}
const elcGroups={all:'모든 완료 패스',H:'홈',A:'원정',ground:'땅볼',low:'낮은 패스',high:'높은 패스',restart:'경기 재개',moving:'재개 제외',pressure:'압박 표기',open:'압박 표기 없음',switch:'전환 표기',cross:'크로스 표기'}
const elcPhases={all:'전후반',1:'전반',2:'후반'}
const elcClocks={
 raw:'두 자료의 각 하프 시작을 그대로 맞춥니다. 과거 또는 이후 사건으로 시차를 조정하지 않습니다.',
 previous:'별도 사건표가 제때 들어온다고 가정합니다. 매 15초 갱신할 때 31초 전까지 최근 120초의 비패스 사건과 이미 관측한 위치를 대조했습니다.',
 fixed:'리뷰용입니다. 해당 하프의 모든 비패스 단서로 시차 한 개를 정해 적용합니다. 이후 정보가 포함됩니다.',
 review:'리뷰용입니다. 매 15초에 전후 각 120초의 비패스 단서로 시차를 정합니다. 미래 위치도 사용합니다.'
}
const elcGames={all:'두 경기 모두','2841':'바르셀로나 홈 · 2019.12.18','3442':'레알 마드리드 홈 · 2020.03.01'}
function elcView(){
 const pick=(id,title,items,value,wide=false)=>select('elc-'+id,title,Object.entries(items),value,wide)
 return `<div class="controls">
   ${pick('view','엘클라시코 검증',elcViews,'game')}
   ${pick('game','대상 경기',elcGames,'all',true)}
   ${pick('half','전후반',elcPhases,'all')}
   ${pick('method','판독 조건',elcMethods,'five')}
   ${pick('mode','시계 대조',elcModes,'raw')}
   ${pick('kind','패스 구분',elcGroups,'all')}
   <a id="elc-link" class="action" href="#football?tab=clasico">이 비교 열기 ↗</a>
  </div><div id="elc-result" class="stack" aria-live="polite"></div>`+
 details('두 기록을 비교하는 방법',`<p>SkillCorner 2019–20 중계의 관측 위치만 넣어 공의 접근과 속도 변화로 완료 패스 후보를 기록했습니다. 팀, 선수 연결과 경기장 좌표는 이미 주어집니다. StatsBomb의 경기·출전 명단·사건표는 나중에 대조했습니다. 두 경기 모두 유럽 9경기 시험에 포함됩니다.</p>
 <p>같은 하프, 같은 팀, 보낸 선수와 받은 선수가 모두 같고, 출발과 도착이 각각 ±0.6초 안일 때 한 번만 연결합니다. 기준 도착은 출발에 기록된 지속 시간을 더했습니다. 팀 순서를 신뢰하지 않고 경기 날짜·홈·원정 구단을 맞춘 뒤 팀별로 같은 등번호를 연결했습니다.</p>
 <p>앱의 기본 설정은 10Hz에서 접촉 반경 0.85m, 5Hz에서 1.55m입니다. 추가 실험은 반경, 표본 시작 시각 또는 속도 관측 길이를 바꾼 것입니다. 확정까지의 시간은 입력 시계에서 기다린 구간이며 기기의 처리 시간을 포함하지 않습니다.</p>
 <p>원래 결과를 보고 추가한 시계 검사는 압박·돌파·경합 등 비패스 단서로 시차만 추정합니다. 패스·수신·운반의 시간이나 결과는 사용하지 않습니다. 시각을 맞춘 뒤에도 두 자료의 사건 의미나 인물 식별이 다를 수 있습니다. 두 경기에서 본 결과로 다른 리그의 성능을 예측할 수 없습니다.</p>`)
}
function elcAggregate(rows){
 return Object.fromEntries(Object.keys(rows[0]).map(k=>[k,sum(rows,k)]))
}
function elcTotals(parts,method,mode){
 return elcAggregate(parts.map(q=>q.methods[method][mode].counts))
}
function elcTab(id,key,title,sel){
 return `<button type="button" data-elc-${id}="${esc(key)}" aria-pressed="${sel===key}">${esc(title)}</button>`
}
function elcName(p){
 return (p.game==='2841'?'바르셀로나 홈':'레알 홈')+' · '+elcPhases[p.half]
}
function elcSummary(parts,s){
 const current=elcTotals(parts,s.method,s.mode)
 const brief=(name,v)=>[name,num(v.hit),num(v.calls),num(v.target),share(v.hit,v.calls),share(v.hit,v.target),share(2*v.hit,v.calls+v.target),num(v.gain),num(v.loss)]
 const header=['일치','후보','기준','정밀도','재현율','F1','새 일치','잃은 일치']
 return cards(
  stat('패스 일치',num(current.hit),box(current.hit,current.target)+'건'),
  stat('후보 중 일치',share(current.hit,current.calls),num(current.calls)+'건을 제시'),
  stat('전체 중 일치',share(current.hit,current.target),num(current.target-current.hit)+'건 미연결','warn'),
  stat('원래 시각 대비',num(current.gain-current.loss)+'건','새로 '+num(current.gain)+'건 · 제외 '+num(current.loss)+'건'))+
 panel('기록을 고정하고 시계만 바꾸면',
  table('시계 대조',['시각 선택',...header],Object.entries(elcModes).map(([k,title])=>brief(elcTab('mode',k,title,s.mode),elcTotals(parts,s.method,k))))+
  note(elcClocks[s.mode],s.mode!=='raw')+
  `<p>새로 맞힌 건수와 잃은 건수는 동일한 검출 결과를 원래 시각으로 대조했을 때와 비교합니다. 현재 조건에서 기준 패스 시각을 15초 뒤로 옮기면 ${num(current.shifted)}건, 보낸 선수와 받은 선수를 바꾸면 ${num(current.swap)}건이 연결됩니다.</p>`,
  '시계 보정에는 별도 사건표가 있어야 합니다. 화면에 표시한 앱 후보의 수와 내용은 유지됩니다.')+
 panel('하프별 변화',table('하프 차이',['경기','원래 일치','선택 시계 일치','후보','기준','정밀도','재현율','15초 이동'],
 parts.map(p=>{
   const v=p.methods[s.method][s.mode].counts
   return [`<button type="button" data-elc-period="${p.game}-${p.half}">${elcName(p)}</button>`,
    num(p.methods[s.method].raw.counts.hit),num(v.hit),num(v.calls),num(v.target),share(v.hit,v.calls),share(v.hit,v.target),num(v.shifted)]
 })),'경기를 누르면 해당 하프를 15초씩 살펴볼 수 있습니다.')+
 panel('입력 주기와 접촉 반경',table('검출 방식',['설정 선택',...header],
  Object.entries(elcMethods).map(([k,v])=>brief(elcTab('method',k,v,s.method),elcTotals(parts,k,s.mode)))),
  '각 행의 새 일치와 잃은 일치는 해당 설정의 원래 시각과 비교합니다. 0.2초 속도 설정은 반경 1.55m로 다음 관측까지 기다립니다.')
}

function elcGate(parts,s){
 const steps={ref:'완료 패스',time:'대조할 시계 구간',player:'해당 선수',ball:'같은 장에 공',within:'접촉 반경 안',nearest:'공 소유자 후보',contact:'속력·방향 조건',hit:'최종 일대일 일치'}
 const series=Object.fromEntries(['from','to','both'].map(k=>[k,elcAggregate(parts.map(p=>p.visibility[s.method][s.mode][s.kind][k]))]))
 const r=series.both
 const labels=Object.keys(steps)
 return cards(stat('기준',num(r.ref),elcGroups[s.kind]),
  stat('양 끝에 선수와 공',share(r.ball,r.ref),box(r.ball,r.ref)+'건'),
  stat('두 접촉 확인',share(r.contact,r.ref),box(r.contact,r.ref)+'건'),
  stat('패스 일치',share(r.hit,r.ref),box(r.hit,r.ref)+'건'))+
 panel('어디에서 연결이 끊겼나',
  table('통과 단계',['조건','출발','도착','양 끝','여기서 누락','기준 대비 통과'],
    labels.map((k,i)=>[steps[k],num(series.from[k]),num(series.to[k]),num(r[k]),
     i?num(r[labels[i-1]]-r[k]):'—',share(r[k],r.ref)]))+
  note('앞선 조건을 통과한 표본만 다음 조건을 봅니다. 두 시점은 같은 보정값을 쓰며, 중간 단계까지는 관측 위치가 여러 패스와 겹칠 수 있습니다. 양쪽을 봤어도 중간에 다른 접촉이 끼거나 시간 조건에서 벗어나면 하나의 패스로 이어지지 않습니다.'),
  elcClocks[s.mode])+
 panel('같은 입력에서 패스 종류별 차이',
  table('유형별 실측',['종류 선택','기준','양쪽 선수','선수와 공','반경 안','접촉 성립','최종 일치'],
   Object.entries(elcGroups).map(([key,title])=>{
    const q=elcAggregate(parts.map(p=>p.visibility[s.method][s.mode][key].both))
    return [elcTab('kind',key,title,s.kind),num(q.ref),num(q.player),num(q.ball),num(q.within),num(q.contact),countpct(q.hit,q.ref)]
   })),'재개, 높이, 압박, 크로스는 StatsBomb 사건표의 분류입니다. 하나의 패스에 여러 조건이 겹칠 수 있습니다. 평면 좌표를 쓰며 공중 궤적의 높이는 넣지 않았습니다.')
}
function elcChains(parts,s){
 const kinds={two:'연속 2회',three:'연속 3회',four:'연속 4회',return:'원투 후보 · 2m',clear:'원투 후보 · 3m'}
 const tally=(k,mode)=>elcAggregate(parts.map(p=>p.methods[s.method][mode].cards.bins[k]))
 const selected=parts.map(p=>p.methods[s.method][s.mode].cards)
 const v=tally('return',s.mode),calls=sum(selected,'realTime')
 return cards(stat('원투 후보',num(v.ref),'빠른 반환 · 2m 이상'),
  stat('두 패스 모두 일치',num(v.matched),box(v.matched,v.ref)+'건'),
  stat('원투 즉시 표시 중 일치',share(v.live,calls),box(v.live,calls)+'건'),
  stat('전체 원투 중 일치',share(v.live,v.ref),box(v.live,v.ref)+'건','warn'))+
 panel('두 패스를 찾은 뒤 한 전술로 보였나',table('전술 카드 단계',
   ['기준','전체','첫 패스','끝 패스','모두 일치','순서대로','같은 카드','카드 첫 동작','원투 표시','즉시 표시'],
   Object.entries(kinds).map(([k,title])=>{
     const r=tally(k,s.mode),ret=k==='return'||k==='clear'
     return [title,...['ref','first','last','matched','ordered','together','leading'].map(f=>num(r[f])),ret?num(r.named):'—',ret?num(r.live):'—']
   }))+
   note('같은 소유 구간에서 받은 선수가 다음 패스를 보냈는지 봅니다. 첫 패스 이후 1.8초 안에 되보내고 5초 안에 끝나며 원래 보낸 선수가 2m 이상 다른 곳에서 받으면 원투 후보입니다. 3m는 같은 장면에서 문턱만 높인 비교입니다.'),
   '겹치는 연속 구간을 각각 셉니다. 별개 공격 횟수나 선수의 의도를 뜻하지 않습니다.')+
 panel('시계를 바꾼 뒤에도 원래 카드 유지',
  table('원투 시계 비교',['시계 조건','두 패스 일치','한 카드','앱의 즉시 표시','표시 중 일치','기준 대비 일치'],
    Object.entries(elcModes).map(([m,label])=>{
      const r=tally('return',m)
      return [elcTab('mode',m,label,s.mode),num(r.matched),num(r.together),num(calls),countpct(r.live,calls),countpct(r.live,r.ref)]
    })),elcClocks[s.mode])
}
function elcBasis(parts,s){
 const c=elcAggregate(parts.map(p=>p.native[s.method].counts))
 const late=elcAggregate(parts.map(p=>p.native[s.method].late))
 return cards(stat('완료 패스',num(c.target),num(sum(parts,'attempts'))+'개 시도 중'),
  stat('도착 시각 차이',num(sum(parts,'receipt100'))+'건','0.1초 초과 · 2개 사건 표기'),
  stat('출발보다 이른 수신',num(sum(parts,'backwards'))+'건','대체 시각 비교에서 일치 불가','warn'),
  stat('확정까지 기다린 시간',fmt(ratio(c.lagMs,c.calls),0)+'ms','패스 도착 후보 기준 평균'))+
 panel('기록표에서 확인한 경기와 하프',
  table('엘클라시코 기록 출처',['홈 · 원정','전체 점수','출전','반','마지막 좌표 시각','종료 사건','시도','완료','수신 시각 차이'],
  parts.map(p=>[esc(p.title),p.score.join(' 대 '),num(p.participants)+'명',elcPhases[p.half],clock(p.lastTick,1),clock(p.end,1),num(p.attempts),num(p.completed),num(p.receipt100)+'건'])),
  '선수 수와 점수는 경기 전체 기록입니다. 출전 명단은 구단과 등번호로 연결했습니다. 점수는 기록표에서 확인했습니다. 두 시계 모두 각 하프에서 0분부터 셉니다.')+
 panel('원래 시각에서 연결 조건을 바꾸면',
  table('도착 시계 비교',['출발만 ±0.6초','양 끝 ±0.3초','양 끝 ±0.6초','양 끝 ±1초','수신 사건 사용','수신 시각으로 얻음','수신 시각으로 잃음'],
   [['release','tight','hit','broad','receipt','gained','lost'].map(k=>num(c[k]))])+
  note('도착 표기에는 차이가 있습니다. 주 비교는 패스 시작과 지속 시간입니다. 대체 비교에는 서로 연결된 수신 사건의 시각을 썼고, 시각이 거꾸로 가도 원래 분모에 남겼습니다.'))+
 panel('앞 10분의 패스로 시계를 고정한 진단',
  table('10분 이후 검증',['검사 구간','초기 대조 쌍','시계 차이','이후 후보','이후 기준','보정 전','보정 후','얻음','잃음'],
  parts.map(p=>{
   const r=p.native[s.method].late
   return [elcName(p),num(p.early),fmt(p.shift,3)+'초',...['calls','total','before','after','gain','loss'].map(k=>num(r[k]))]
  }))+
  note(`605초 이후 조건을 만족한 기준 ${num(late.total)}건 중 ${num(late.before)}건에서 ${num(late.after)}건으로 바뀌었습니다. 이 검사는 이미 확인된 패스 표기를 써서 시차를 정했습니다. 다른 화면의 비패스 사건 보정과 분리합니다.`,true),
  '기본 5Hz의 앞 10분에서만 양쪽 ±3초로 짝을 정했습니다. 12쌍 이상이면 양 끝 시차의 중앙값을 썼습니다.')
}

function elcChart(p,selected,i){
 const n=p.plans.raw.length
 const values=Object.values(p.plans).flat().map(r=>r.offset)
 const lo=Math.floor(Math.min(-1,...values)),hi=Math.ceil(Math.max(1,...values))
 const x=j=>64+j/(n-1)*802
 const y=v=>202-(v-lo)/(hi-lo)*174
 const colors={raw:'#516b74',previous:'#006f55',fixed:'#634db5',review:'#c15416'}
 const paths=Object.keys(elcModes).sort((a,b)=>Number(a===selected)-Number(b===selected)).map(k=>{
  const line=p.plans[k].map((r,j)=>j?'H'+x(j)+'V'+y(r.offset):'M'+x(0)+' '+y(r.offset)).join(' ')
  return `<path d="${line}" fill="none" stroke="${colors[k]}" opacity="${k===selected?1:.5}" stroke-width="${k===selected?3.4:1.7}" ${k===selected?'':'stroke-dasharray="6 4"'}/>`
 }).join('')
 const ticks=[lo,0,hi]
 const axis=ticks.map(t=>`<text x="54" y="${y(t)+5}" text-anchor="end">${t}초</text><path d="M64 ${y(t)}H866" stroke="#c8d9d7"/>`).join('')+
  [0,40,80,120,160].filter(j=>j<n).map(j=>`<text x="${x(j)}" y="230" text-anchor="middle">${clock(j*15)}</text>`).join('')
 const record=p.plans[selected][i]
 return `<div class="elc-plot"><svg viewBox="0 0 900 248" role="img" aria-label="${elcName(p)} 시차 변화 · ${elcModes[selected]} · ${clock(record.t)}에 ${fmt(record.offset,1)}초">
   <rect x="64" y="28" width="802" height="174" fill="#f5f9f8"/>
   <g fill="#38515a" font-size="15">${axis}</g>${paths}
   <path d="M${x(i)} 23V209" stroke="#284654" stroke-width="1.5"/>
   <circle cx="${x(i)}" cy="${y(record.offset)}" r="6.5" stroke="#fff" stroke-width="2" fill="${colors[selected]}"/>
   </svg></div><div class="line">${Object.keys(elcModes).map(k=>`<small><i class="elc-dot" style="background:${colors[k]}"></i>${elcModes[k]} · ${fmt(p.plans[k][i].offset,1)}초</small>`).join('')}</div>`
}
function elcTrace(parts,s){
 const p=parts[0],plan=p.plans[s.mode],i=s.tick,step=plan[i]
 const check=p.methods[s.method][s.mode],instant=check.clock[i]
 const status=s.mode==='raw'?'보정 없음':step.agreed?'이번에 채택':step.age==null?'근거 대기':num(step.age)+'초 전 값 유지'
 const raw=p.native[s.method]
 const v=p.methods[s.method]
 return panel('두 시계의 차이가 변하는 구간',
   elcChart(p,s.mode,i)+
   `<div class="line"><label for="elc-tick">${elcPhases[p.half]} · ${clock(step.t)}부터 15초</label>
   <button id="elc-back" type="button" ${i===0?'disabled':''}>이전 15초</button>
   <input id="elc-tick" type="range" min="0" max="${plan.length-1}" value="${i}" step="1" aria-valuetext="${clock(step.t)}">
   <button id="elc-next" type="button" ${i===plan.length-1?'disabled':''}>다음 15초</button></div>`+
   `<div class="controls">${Object.entries(elcModes).map(([key,title])=>elcTab('mode',key,title,s.mode)).join('')}</div>`,
   '실선이 선택한 시계입니다. 양수는 좌표 시계가 사건표보다 앞선 숫자를 보인다는 뜻입니다. 공을 주고받은 시각에서 표시된 차이를 뺍니다.')+
   cards(stat('적용 시차',fmt(step.offset,1)+'초',status),
    stat('추정에 쓴 구간',num(step.anchors)+'개','비패스 사건이 있는 서로 다른 초'),
    stat('후보 확정 시계',box(instant.hit,instant.calls),'이때 확정한 후보 중 일치'),
    stat('기준 출발 시계',box(instant.recovered,instant.target),'이때 출발한 기준 중 일치'))+
   panel('같은 15초에서 보정 조건 바꾸기',
    table('시계별 근거',['시계 조건','시차 후보','지지하는 초','적용 시차','후보 중 일치','기준 중 일치'],
      Object.entries(elcModes).map(([name,label])=>{
       const a=p.plans[name][i],b=v[name].clock[i]
       return [name===s.mode?badge(label):label,a.tried==null?'—':fmt(a.tried,1)+'초',num(a.support),fmt(a.offset,1)+'초',countpct(b.hit,b.calls),countpct(b.recovered,b.target)]
      }))+
    note(elcClocks[s.mode]+` 이 하프에 비패스 단서 ${num(Object.values(p.cues).reduce((a,b)=>a+b,0))}개가 있습니다. 후보를 확정한 구간과 기준 패스가 출발한 구간이 다를 수 있습니다. 마지막 15초 구간 뒤로 남는 기준은 ${num(check.tail.target)}개입니다.`,s.mode!=='raw'))+
    details('5분씩 원래 시계 차이 살펴보기',
     table('5분 구간',['시작','후보','기준','후보 중 일치','기준 중 일치','±3초 연결','출발 시차 중앙값'],
      raw.windows.map(w=>[clock(w.minute*60),num(w.calls),num(w.target),countpct(w.hitApp,w.calls),countpct(w.hitRef,w.target),num(w.loose),w.delta==null?'—':fmt(w.delta,3)+'초']))+
     note('여기는 시차 원인을 살피는 별도 검사입니다. 양쪽을 원래 출발 시각에 따라 각각 나눴습니다. ±3초로 완화해 연결한 쌍의 출발 시차는 시계 보정에 쓰지 않습니다.'))
}
function bindElc(params){
 const names=['view','game','half','method','mode','kind']
 const controls=Object.fromEntries(names.map(k=>[k,$('#elc-'+k)]))
 for(const name of names){
   const el=controls[name]
   if(Array.from(el.options).some(o=>o.value===params.get(name)))el.value=params.get(name)
 }
 let tick=Math.max(0,Math.floor(Number(params.get('tick'))||0))
 function draw(){
   const trace=controls.view.value==='trace'
   for(const name of ['game','half']){
     const el=controls[name]
     for(const option of el.options)option.disabled=trace&&option.value==='all'
     if(el.selectedOptions[0]?.disabled)el.value=name==='game'?'2841':'1'
   }
   const s=Object.fromEntries(names.map(k=>[k,controls[k].value]))
   const parts=F.clasico.filter(p=>(s.game==='all'||s.game===p.game)&&(s.half==='all'||s.half===String(p.half)))
   const mask={view:true,game:true,half:true,method:true,mode:s.view!=='basis',kind:s.view==='gate'}
   const link=new URLSearchParams({tab:'clasico'})
   for(const k of names){
     controls[k].closest('label').hidden=!mask[k]
     if(mask[k])link.set(k,s[k])
   }
   if(trace){
     tick=Math.min(parts[0].plans.raw.length-1,Math.max(0,tick))
     s.tick=tick
     link.set('tick',String(tick))
   }
   $('#elc-link').href='#football?'+link.toString()
   const view={game:elcSummary,trace:elcTrace,gate:elcGate,chains:elcChains,basis:elcBasis}
   const header=[elcGames[s.game],elcPhases[s.half],elcMethods[s.method],mask.mode?elcModes[s.mode]:'기준 대조'].join(' · ')
   $('#elc-result').innerHTML=`<div class="line">${badge(header)}<small>SkillCorner 중계 좌표 · StatsBomb 사건표</small></div>`+view[s.view](parts,s)
   for(const k of ['method','mode','kind'])for(const b of $$('[data-elc-'+k+']'))b.onclick=()=>{
     controls[k].value=b.getAttribute('data-elc-'+k)
     draw()
     controls[k].focus()
   }
   for(const b of $$('[data-elc-period]'))b.onclick=()=>{
     const [key,h]=b.dataset.elcPeriod.split('-')
     controls.game.value=key
     controls.half.value=h
     controls.view.value='trace'
     tick=0
     draw()
     controls.view.focus()
   }
   if(trace){
     const next=t=>{tick=t;draw();$('#elc-tick').focus()}
     $('#elc-back').onclick=()=>next(tick-1)
     $('#elc-next').onclick=()=>next(tick+1)
     $('#elc-tick').onchange=e=>next(Number(e.target.value))
   }
 }
 for(const el of Object.values(controls))el.onchange=()=>draw()
 draw()
}
