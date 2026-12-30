const spMetric={depth:'앞뒤 간격 30m 이내',width:'좌우 폭 36m 이상'}
const spMode={standard:'표준 6Hz',detail:'정밀 10Hz'}
const spTeam={early:'초반에 두 팀 확인',audit:'30초 후 대응'}
const spArm={app:'기본 지면 좌표',fallback:'사진 보정 추가'}
const spHold={now:'한 번',hold:'두 번 연속'}
const spState={Y:'이탈',N:'충족',U:'보류'}
const spTime=i=>Number.isFinite(i)?fmt(i/2,1)+'초':'—'
const spMean=(steps,n)=>n>0?fmt(steps/(2*n),2)+'초':'—'
const spSide=['왼쪽 진영','오른쪽 진영']
const spEntry=(q,t)=>q.arm===t.arm&&q.gate===t.gate
const spMatches=(r,k)=>k==='all'||r.part===k||'g'+r.game===k

function spHeader(rows,t,a){
 const q=rows.find(v=>spEntry(v,t))
 const confirmed=t.link==='early'
 const restrict=confirmed?note('초반 5초에 양쪽 선수 한 명씩의 실제 팀을 확인했다고 가정했습니다. 성공한 다음 시각부터만 사용합니다. 확인 전과 실패한 클립도 기준에 남깁니다.'):
    note('경기 후 대응은 30초 전체의 주석과 색상 팀이 가장 잘 맞도록 연결합니다. 실제 중계 도중에는 알 수 없는 정보가 포함됩니다.',true)
 const counts=confirmed?`<p>${num(a.clips)}개 클립에서 팀 확인을 ${num(a.attempts)}번 시도했습니다. ${num(a.linked)}개에 성공하고 ${num(a.clips-a.linked)}개는 끝까지 보류했습니다. 나중에 정한 순서와 일치한 클립은 ${num(a.same)}개입니다.</p>`:''
 return cards(
     stat('1초 이상 이탈 포착',box(q.found,q.episodes),share(q.found,q.episodes)+' · 이미 켜짐 '+num(q.carried)+'구간'),
     stat('구간 안에서 새로 시작',box(q.initiated,q.episodes),'첫 1초 안에 새 경보 '+num(q.initiatedSoon)+'구간'),
     stat('오경보 시작',num(q.falseStart)+'회','맞음 '+num(q.trueStart)+'회 · 기준 없음 '+num(q.openStart)+'회','warn'),
     stat('첫 표시까지 평균',spMean(q.delaySteps,q.found),'포착한 구간만 · 중앙값 '+(q.medianDelay===null?'—':fmt(q.medianDelay,2)+'초')))+
     restrict+counts+
     panel('같은 장면에서 경보 조건을 바꿔 보면',
      table('경보 조건 대조',['좌표와 확인 횟수','포착 / 지속 이탈','1초 내 표시','새로 시작','오경보 시작','기준 없음','첫 표시까지 평균'],
       ['app','fallback'].flatMap(arm=>['now','hold'].map(gate=>{
          const v=rows.find(r=>r.arm===arm&&r.gate===gate)
          return [`<button type="button" data-sp-set="${arm}/${gate}" aria-pressed="${spEntry(v,t)}">${spArm[arm]} · ${spHold[gate]}</button>`,
            box(v.found,v.episodes),num(v.prompt),num(v.initiated),num(v.falseStart),num(v.openStart),spMean(v.delaySteps,v.found)]
        })))+
       `<p>1초 이상 이탈은 기준이 연속 세 시점 이상 벗어난 경우입니다. 경보가 이미 켜져 그 안까지 이어지면 첫 표시 시간은 0입니다. 구간 내 새 경보는 구간에 들어와 실제로 시작된 경우만 따로 셉니다.</p>`,
       '행을 선택해 아래 타임라인에 적용합니다. 사진 보정은 실험용입니다. 두 번 연속은 같은 장면에서 직전 0.5초의 판단도 같아야 합니다.')
}

function spGameTable(data,t,q,games){
 const summary=table('기준이 있는 시점과 보류',['대상','기준 이탈','맞음','충족으로 오판','판정 보류','기준 없음'],
    [['두 팀의 0.5초 관측 '+num(q.samples)+'개',num(q.active),num(q.correct),num(q.missed),num(q.lost),num(q.unknown)]])
 const facts=games.map(k=>data.groups.find(g=>g.scope===k&&g.mode===t.mode&&g.metric===t.metric&&g.link===t.link&&spEntry(g,t)))
 const subset=facts.filter(x=>x.scope.startsWith('except'))
 const names=k=>k.startsWith('except')?'시험 · '+k.slice(6)+'번 제외':k.slice(1)+'번 경기'
 const rows=g=>[names(g.scope),num(g.clips),box(g.found,g.episodes),box(g.initiated,g.episodes),share(g.initiated,g.episodes),
   num(g.trueStart),num(g.falseStart),num(g.openStart),spMean(g.initSteps,g.initiated)]
 const labels=['원 경기','클립','포착 / 지속 이탈','새로 시작 / 지속 이탈','새 경보 비율','옳은 시작','오경보 시작','기준 없음','새 경보 지연']
 return panel('경기별로 같은 결과가 나오는가',
   table('경기별 경보',labels,facts.filter(x=>!x.scope.startsWith('except')).map(rows))+
   (subset.length?details('시험에서 한 경기씩 제외하기',table('제외 결과',labels,subset.map(rows))):'')+
   details('순간별 판단과 경보 시작 비교',
     summary+`<p>${num(q.alerts)}번 표시한 이탈 중 기준이 있는 시점에서의 일치율은 ${share(q.correct,q.correct+q.wrong)}입니다. ${num(q.wrong)}번은 충족 상태의 경보였고 ${num(q.unscored)}번은 기준이 없었습니다. 시작할 때만 보면 기준과 일치한 비율은 ${share(q.trueStart,q.trueStart+q.falseStart)}입니다. 짧은 이탈도 이 수치에 포함합니다.</p>`)+
   note('경보 시작은 처음 켜지거나 장면이 바뀌어 다시 켜질 때입니다. 기준은 화면에서 좌표가 주어진 필드 선수입니다. 앞뒤는 5명, 좌우는 4명 이상 있어야 합니다. 화면 밖을 포함한 팀 전체나 감독의 의도까지 알 수는 없습니다.',true),
   '영상마다 두 팀을 0.5초 간격으로 비교합니다. 지연은 영상 시간 기준입니다. 계산 속도와 네트워크 지연은 포함하지 않습니다.')
}

function spEpisodePath(ref,decision,cuts){
 const rows=[]
 for(const m of ref.matchAll(/Y{3,}/g)){
    const a=m.index,b=a+m[0].length-1
    let first=null,start=null
    for(let i=a;i<=b;i++){
      if(decision[i]!=='Y')continue
      if(first===null)first=i
      if(start===null&&(!i||decision[i-1]!=='Y'||cuts[i]!==cuts[i-1]))start=i
    }
    rows.push({a,b,first,start,continued:first===a&&a>0&&decision[a-1]==='Y'&&cuts[a]===cuts[a-1]})
 }
 return rows
}


function spLanes(caseRow,t){
 const path=arm=>caseRow.paths[[t.metric,arm,t.link].join('/')][Number(t.side)]
 return [
    ['기준',path('app')[0]],
    ['기본 · 한 번',path('app')[1]],
    ['기본 · 두 번',path('app')[2]],
    ['보정 · 한 번',path('fallback')[1]],
    ['보정 · 두 번',path('fallback')[2]]
 ]
}
const spSelected=t=>(t.arm==='app'?1:3)+(t.gate==='hold'?1:0)
function spInstant(r,lanes,t,i){
 const use=t.metric==='depth'?1:2
 const identity=r.orientation
 const picked=identity[t.link]
 const gate=t.link==='early'&&(picked===null||i<=identity.at)
 const layout=spRowsAt(r,t,i)
 const title=['기준','기본 투영','사진 보정 포함']
 const show=q=>q&&Number.isFinite(q[use])?fmt(q[use],2)+'m':'—'
 const legend=q=>`<b class="sp-reading sp-${q}">${spState[q]}</b>`
 const msg=gate?(picked===null?'초반에 팀을 확인하지 못해 전체 클립에서 보류했습니다.':'팀 확인 전이거나 확인한 바로 그 시각입니다. 다음 관측부터 비교합니다.'):
   '원본 프레임 '+num(Math.floor(i*25/2))+'번 · 간격 표시는 소수 둘째 자리로 반올림합니다. 판정은 반올림 전 거리로 계산합니다.'
 return table('선택한 시각의 간격',['비교','필드 선수','간격','한 번','두 번 연속'],layout.map((row,k)=>
    [title[k],row?num(row[0])+'명':'—',show(row),legend(lanes[k?2*k-1:0][1][i]),k?legend(lanes[2*k][1][i]):'기준 유지']))+
    `<p class="small">${msg}</p>`
}

function spStrip(r,t,options,targets){
 const lanes=spLanes(r,t),at=spSelected(t),o=r.orientation
 const source=t.link==='audit'?'두 팀 대응에 30초 전체를 사용했습니다.':(o.early===null?
  '첫 5초 동안 팀 확인에 성공하지 못했습니다.':spTime(o.at)+'에 두 팀을 확인해 '+spTime(o.at+1)+'부터 적용했습니다.')
 const details=spEpisodePath(lanes[0][1],lanes[at][1],r.scenes)
 const marker=(value,pos,ref=false)=>{
   const cut=pos>0&&r.scenes[pos-1]!==r.scenes[pos]
   const text=spTime(pos)+' · '+spState[value]+(cut?' · 장면 전환':'')
   return `<span class="sp-cell sp-${value}${cut&&!ref?' sp-change':''}" data-sp-pos="${pos}" title="${text}"></span>`
 }
 const buttons=details.map(q=>[
   `<button type="button" data-sp-goto="${q.a}">${spTime(q.a)} ~ ${spTime(q.b)}</button>`,
   q.first===null?'미포착':spTime(q.first),q.continued?'이전 경보 유지':q.first===null?'—':'새 경보',
   q.start===null?'없음':spTime(q.start),q.start===null?'—':spTime(q.start-q.a)])
 const title=spArm[t.arm]+' · '+spHold[t.gate]
 return panel('30초 구간에서 경보가 켜지는 시점',
   `<div class="toolbar">${select('sp-clip','영상 구간',options,t.clip,true)}${select('sp-side','팀',spSide.map((n,i)=>[i,n]),t.side)}</div>
    ${spGoButtons(targets)}
    <p>${source} ${r.key==='SNGS-120'?'120번은 기본 투영의 오경보와 보정 후 놓친 이탈을 함께 보기 위해 고른 예입니다.':''}</p>
    <div class="sp-trace" id="sp-trace">
     <div class="sp-row"><span>영상 시각</span><div class="sp-axis">${[0,5,10,15,20,25,30].map(a=>' <span>'+a+'</span>').join('')}</div></div>
     ${lanes.map(([name,values],i)=>`<div class="sp-row ${i===at?'sp-focus':''}"><span>${name}</span><div class="sp-track">${Array.from(values,(z,j)=>marker(z,j,i===0)).join('')}</div></div>`).join('')}
    </div><p class="small"><b class="sp-reading sp-Y">이탈</b> <b class="sp-reading sp-N">충족</b> <b class="sp-reading sp-U">보류</b> · 세로 경계는 장면 전환입니다. 원하는 칸을 누르거나 슬라이더를 움직이세요.</p>
    <div class="sp-play"><button id="sp-play" type="button" aria-pressed="false">재생</button><label for="sp-step">시각 <output id="sp-at" for="sp-step"></output></label><input id="sp-step" type="range" min="0" max="59" step="1" value="${t.step}"></div>
    ${spCurves(r,t)}
    <div id="sp-live"></div>`+
   (buttons.length?table(title+' · 기준 이탈 구간',['이탈 구간','표시 시작','처음 상태','구간 내 새 경보','새 경보 지연'],buttons):
     note('선택한 팀에서 기준 이탈이 1초 이상 이어진 구간은 없습니다. 그때도 경보가 켜졌는지는 위에서 확인할 수 있습니다.'))+
     `<div class="line"><span>지속 이탈 구간 표 · ${title}</span><a class="action" id="sp-url">선택한 시각과 조건 열기 ↗</a></div>`,
   '기준과 네 조건은 같은 원본 프레임을 비교합니다. 한 칸이 0.5초입니다. 표의 한 줄은 한 팀의 연속 이탈 구간입니다.')
}


function attachSpacing(add,d,params){
 const labels={test:'시험 49개',valid:'검토 58개',train:'학습 분할 57개',all:'전체 164개'}
 for(const g of Array.from(new Set(d.charts.map(x=>x.game))).sort((a,b)=>+a-+b))labels['g'+g]=g+'번 경기'
 const defaults={scope:'test',mode:'standard',metric:'depth',link:'early',arm:'app',gate:'now',side:'1'}
 const titles={scope:'분할 또는 경기',mode:'영상 처리',metric:'이탈 기준',link:'팀 대응',arm:'좌표',gate:'경보 확인'}
 const opts={scope:labels,mode:spMode,metric:spMetric,link:spTeam,arm:spArm,gate:spHold}
 const t={...defaults}
 for(const [k,list]of Object.entries(opts)){
    const z=params.get(k)
    if(z!==null&&Object.hasOwn(list,z))t[k]=z
 }
 t.side=params.get('side')==='0'?'0':'1'
 t.clip=d.charts.some(x=>x.key===params.get('clip'))?params.get('clip'):'SNGS-120'
 t.step=/^(?:[0-9]|[1-5][0-9])$/.test(params.get('step'))?+params.get('step'):34
 const fields=Object.entries(opts).map(([k,v])=>select('sp-'+k,titles[k],Object.entries(v),t[k])).join('')
 add('warnings','간격 이탈 경보',`<div class="toolbar" id="sp-options">${fields}</div><div id="sp-report"></div>`,()=>{
   const area=$('#sp-report')
   function show(){
     pause()
     const pool=d.charts.filter(x=>spMatches(x,t.scope)&&x.mode===t.mode)
     const current=pool.find(x=>x.key===t.clip)||pool[0]
     t.clip=current.key
     const opts=pool.map(x=>[x.key,x.key+' · '+x.game+'번 경기'])
     const same=v=>v.scope===t.scope&&v.mode===t.mode
     const table=d.groups.filter(v=>same(v)&&v.metric===t.metric&&v.link===t.link)
     const games=Array.from(new Set(pool.map(x=>x.game))).sort((a,b)=>+a-+b)
     const keys=games.map(z=>'g'+z).concat(t.scope==='test'?games.map(z=>'except'+z):[])
     const team=d.contacts.find(same)
     const targets=spMoments(pool,t)
     area.innerHTML=spHeader(table,t,team)+spStrip(current,t,opts,targets)+
        spAttribution(d.explain,t)+spGameTable(d,t,table.find(v=>spEntry(v,t)),keys)
     const lanes=spLanes(current,t)
     const range=$('#sp-step')
     function move(value){
        t.step=Math.min(59,Math.max(0,Number(value)))
        range.value=String(t.step)
        $('#sp-at').textContent=spTime(t.step)
        spMarker(t.step)
        $('#sp-live').innerHTML=spInstant(current,lanes,t,t.step)+spTestPoint(d.explain,current,t,t.step)
        $('#sp-trace').style.setProperty('--sp-point',((t.step+.5)*100/60)+'%')
        $('#sp-url').setAttribute('href','#stadium?view=warnings&'+new URLSearchParams(t))
     }
     const bind=name=>{
       $('#sp-'+name).onchange=e=>{t[name]=e.target.value;show();$('#sp-'+name).focus({preventScroll:true})}
     }
     bind('clip')
     bind('side')
     range.oninput=()=>{pause();move(+range.value)}
     $('#sp-play').onclick=e=>{
        if(playTimer){pause();return}
        if(t.step===59)move(0)
        e.currentTarget.textContent='정지'
        e.currentTarget.setAttribute('aria-pressed','true')
        playTimer=setInterval(()=>{
          if(!range.isConnected){pause();return}
          move(t.step+1)
          if(t.step>=59)pause()
        },500)
     }
     for(const btn of area.querySelectorAll('[data-sp-set]'))btn.onclick=()=>{
        const [arm,gate]=btn.dataset.spSet.split('/')
        t.arm=arm;t.gate=gate
        $('#sp-arm').value=arm
        $('#sp-gate').value=gate
        show()
        area.querySelector('[data-sp-set="'+arm+'/'+gate+'"]').focus({preventScroll:true})
     }
     for(const btn of area.querySelectorAll('[data-sp-seek]'))btn.onclick=()=>{
        const k=btn.dataset.spSeek
        const selected=spNextPoint(targets[k],pool,t)
        if(!selected)return
        t.clip=selected.clip;t.side=selected.side;t.step=selected.step
        show()
        area.querySelector('[data-sp-seek="'+k+'"]').focus({preventScroll:true})
     }
     area.onclick=event=>{
        const target=event.target.closest('[data-sp-pos],[data-sp-goto]')
        if(target){pause();move(target.dataset.spPos??target.dataset.spGoto)}
     }
     move(t.step)
   }
   for(const k of Object.keys(opts))$('#sp-'+k).onchange=e=>{t[k]=e.target.value;show()}
   show()
 })
}

