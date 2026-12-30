const groundPaces={full:'표준 6Hz 전체',common6:'표준 · 공통 원본',common10:'정밀 · 공통 원본'}
const groundAlternatives={any:markModes.any,gate:markModes.gate,fallback:markModes.fallback}
const groundOutcome={within2:'선수 위치 2m 이내',side2:'위치와 소속',both5:'양 팀 5명씩',withBall:'양 팀 5명씩과 공',best:'가장 가까운 대형',sameBest:'같은 열 명과 대형'}
const groundCard=(text,m,field,total)=>stat(text,share(m[field],m[total]),box(m[field],m[total]))

function videoGroundCompare(group,view,method){
 const data=group.parts[view]
 const values=Object.entries(data.methods),a=data.methods.app,m=data.methods[method]
 const ref=data.reference.counts
 const name=markModes[method],s=m.counts,c=m.pairs.within2
 const rows=fn=>values.map(([k,d])=>[k===method?'<strong>'+markModes[k]+'</strong>':markModes[k],...fn(d,d.counts)])
 const spread=key=>rows(d=>{
   const z=d.team.ranges[key]
   return [box(z.both,z.ref),countpct(z.inside,z.ref),metres(z.median),metres(z.p90),
    box(z.agreed,z.both),num(z.miss),num(z.extra)]
 })
 let info=cards(groundCard('앱 · 위치 2m 이내',a.counts,'within2','pitch'),
   groundCard(name+' · 2m 이내',s,'within2','pitch'),stat('새로 일치 / 놓침',box(c.new,c.lost),'같은 선수·같은 시각'),
   groundCard('양 팀 각 5명과 공',s,'withBall','withBallRef'))+
   panel('카메라를 바꾸면 실제 선수 배치가 나아지나',
    table('같은 화면과 선수에 대한 지면 보정',['조건','보정한 화면','위치 나온 선수','1m 이내','2m 이내','5m 초과','오차 중앙값','상위 10% 경계'],
     rows((q,v)=>[box(v.mapped,v.samples),box(v.xy,v.pitch),num(v.within1),countpct(v.within2,v.pitch),
       num(v.xy-v.within5),metres(q.ground.median),metres(q.ground.p90)]))+
    `<p>화면에 선수를 찾고 상자까지 대응한 수는 ${box(s.linked,s.actors)}명입니다. 카메라와 필드 위 위치의 기준이 있는 ${num(s.pitch)}건 중 ${num(s.found)}건이 검출과 연결됩니다. 놓친 위치도 적중률의 분모에 남깁니다. 오차 크기는 좌표를 낸 쌍에서만 구합니다.</p>`+
    note('현재 앱의 선수·팀·공·시점은 그대로 두고 지면 좌표만 다시 계산한 실험입니다. 새 행렬로 선수 위치를 만들 때는 저장된 정수 상자의 아래쪽 가운데를 씁니다. 미달 시 앱 복귀는 새 행렬을 못 쓴 프레임 전체에 적용합니다.'),
    num(group.games.length)+'경기 · '+num(group.clips)+'구간 · '+groundPaces[view]+' · '+num(s.samples)+'시점')+
   panel('기존 앱의 성공과 실패가 얼마나 바뀌었나',
     table('같은 관측에 대한 조건 간 대응',['지표','기준','둘 다 일치','실험만 일치','앱만 일치','둘 다 미달','실험 / 전체'],
      Object.entries(groundOutcome).map(([k,title])=>{
       const r=m.pairs[k]
       return [title,num(r.ref),num(r.both),num(r.new),num(r.lost),num(r.neither),share(r.both+r.new,r.ref)]
      })),name+'과 현재 앱의 비교입니다. 간격과 대형에 실제 경기의 정답 계획이 주어지지 않아 기준 위치로 계산한 결과와의 일치만 셉니다.')+
   panel('두 팀과 공이 동시에 맞는 순간',
     table('팀 위치와 공 확인',['조건','소속과 위치 2m','한 팀 5명 이상','양 팀 각 5명','양 팀 각 5명과 공'],
      rows((q,v)=>[countpct(v.side2,v.pitch),countpct(v.any5,v.any5Ref),countpct(v.both5,v.both5Ref),countpct(v.withBall,v.withBallRef)]))+
      `<p>화면에 하나만 표시된 공은 ${box(s.ballHit,s.ball)}번 찾았습니다. 공의 위치는 화면 좌표 안에서만 비교합니다. 팀 두 색상의 대응은 각 30초 구간을 다 본 뒤 정했습니다.</p>`)
 if(m.motion){
   info+=panel('위치를 따라가며 확인한 움직임',
     table('연속 관측과 이동 변화',['조건','창 길이','같은 번호로 연속 투영','이동 오차 1m 이내','이동 오차 중앙값','팀·위치 계속 일치','양 팀과 공 계속 일치'],
       values.flatMap(([k,z])=>['1','2'].map(sec=>{
        const q=z.motion[sec]
        return [markModes[k],sec+'초',box(q.mapped,q.players),countpct(q.motion1,q.players),metres(q.delta.median),
           countpct(q.stable,q.players),countpct(q.joint,q.jointRef)]
       }))),
     '겹치는 창마다 처음과 끝의 변위 차이를 확인합니다. 팀·위치 연속 조건은 모든 시점에 같은 번호, 올바른 소속과 2m 이내 위치를 요구합니다.')
 }else info+=note('두 모드의 같은 원본 사진 90장만 평가했습니다. 60장은 요청 시각까지 같고 30장은 요청 시각이 약간 다릅니다. 간격이 불규칙해 연속 이동량은 표준 전체에서만 확인합니다.')
 info+=panel('열 명을 찾고 대형을 확인할 수 있었나',
    table('기준 필드 선수 열 명과 대형 비교',['조건','순위 출력','동시 순위','기준 1위 일치','기준 1위가 3위 안','열 명 구성원도 동일','구성원과 1위 모두 일치'],
    rows(q=>{
      const y=q.team.agreement
      return [num(q.team.counts.ranked),box(y.both,ref.ranked),countpct(y.best,ref.ranked),countpct(y.top3,ref.ranked),
              num(y.same),countpct(y.sameBest,ref.ranked)]
    }))+
    `<p>${num(ref.samples)}번의 팀 관측 중 정확히 열 명이고 선수 폭 15m와 길이 12m를 충족한 ${num(ref.ranked)}건을 기준으로 삼았습니다. 한 팀씩 셉니다. 두 조건 모두 10명이더라도 실제 같은 10명이어야 마지막 열에서 인정합니다.</p>`+
    go('stadium?view=shapes','기준 선수·팀·좌표를 하나씩 제공한 비교'))+
   panel('계획한 간격이 맞았다고 볼 수 있나',
    ['width','depth'].map(k=>{
     const name=k==='width'?'좌우 폭 36m 이상 · 네 명부터':'전후 길이 30m 이하 · 다섯 명부터'
     return '<h3>'+name+'</h3>'+table(name,['조건','양쪽 산출','3m 이내 / 기준','오차 중앙값','상위 10% 경계','조건 일치 / 둘 다 산출','미달 오판','통과 오판'],spread(k))
    }).join(''),
    '관측된 선수의 최댓값과 최솟값 차이입니다. 양쪽 모두 간격을 낸 시점에서 통과 여부를 대조하며 전체 팀이 화면 밖에서 어떻게 움직였는지는 단정할 수 없습니다.')+
   panel('검출 상자와 기준 상자에서 발 위치를 바꾸면',
    table('같은 행렬로 실제 상자와 기준 상자 투영',['새 보정','두 상자 모두 투영','앱 상자 2m 이내','기준 상자 2m 이내','기준 상자만 일치','앱 상자만 일치','두 위치 사이 중앙값'],
      ['any','gate'].map(k=>{
       const g=data.methods[k].control,c=g.counts
       return [markModes[k],num(c.bothInside),countpct(c.seen2,c.bothInside),countpct(c.pairedRef2,c.bothInside),
              num(c.one),num(c.other),metres(g.disagreement.median)]
      }))+
      note('검출 상자와 주석 상자가 화면상 일치하며 두 상자로부터 지면 위치를 얻은 선수만 비교합니다. 기준 상자를 이용한 결과는 원인 분석에만 썼습니다.'),
     '기준 자체도 센서 실측이 아니라 공개 주석에서 카메라를 이용해 투영한 위치입니다.')
 return info
}
function watchVideoGround(d,params){
 const group=$('#cp-group'),view=$('#cp-view'),arm=$('#cp-method')
 const update=()=>$('#cp-summary').innerHTML=videoGroundCompare(d.groups[group.value],view.value,arm.value)
 group.onchange=view.onchange=arm.onchange=update
 update()
}


const fieldReviewTerms=[
 ['선수 2m','within2','pitch'],['팀과 2m','side2','pitch'],['양 팀 5명씩','both5','both5Ref'],['양 팀과 공','withBall','withBallRef']
]
function fieldEffectNavigator(d,params){
 const pace=markPick(params.get('new'),Object.keys(groundAlternatives),'gate')
 return panel('기존 좌표와 새 좌표를 1초씩 비교',
  `<div class="toolbar">
   ${select('me-subset','분할',markOptions(['test','valid','train','all'],stadiumPop),'test')}
   ${select('me-clip','30초 구간',[],'',true)}
   ${select('me-method','비교 방식',Object.entries(groundAlternatives),pace)}
  </div>
  <div id="me-marker"></div>
  <div class="toolbar">
   <button id="me-play" type="button" aria-pressed="false">재생</button>
   <button id="me-anchor" type="button">대표 사건</button>
   <label for="me-index">시각 <output id="me-clock" for="me-index"></output></label>
  </div>
  <div class="ticker">
   <button id="me-prev" type="button">앞 1초</button>
   <input id="me-index" type="range" min="0" max="29" step="1" value="0" aria-label="시작 후 경과 시간">
   <button id="me-next" type="button">뒤 1초</button>
  </div>
  <div id="me-chart" class="mark-history"></div>
  <div class="mark-key"><b>0</b><span>막대 높이는 그 초의 적중 비율입니다. 사선은 기준 없음, 아래쪽 짧은 선은 적중 없음입니다.</span><b>30초</b></div>
  <div id="me-now" role="status"></div>`,
  '원본 경기 영상을 다시 보여 주지 않고 실제 판독 결과를 재생합니다. 한 칸은 표준 모드 여섯 번의 처리 결과입니다.')+
  panel('구간 전체에서의 차이','<div id="me-total"></div>',
    '선수 위치는 관측 건수, 대형은 팀별 관측 시점을 셉니다. 추천한 1위가 기준 위치를 넣은 같은 함수의 1위와 일치해야 합니다.')
}
function bindFieldEffect(d,params){
 const segment=$('#me-clip'),subset=$('#me-subset'),pos=$('#me-index'),mode=$('#me-method')
 const panelId=$('#me-chart')
 const wanted=d.clips.find(x=>x.clip===params.get('clip'))
 subset.value=wanted?.split||markPick(params.get('split'),['all','test','valid','train'],'test')
 const record=xs=>Object.fromEntries(d.fields.map((k,i)=>[k,xs[i]]))
 let item,time,series
 const step=(value,stop=true)=>{
   if(stop)pause()
   time=Math.max(0,Math.min(29,Math.floor(value)))
   pos.value=String(time)
   pos.setAttribute('aria-valuetext',time+'초부터 1초 동안')
   $('#me-clock').value=clock(time)
   $('#me-prev').disabled=time===0
   $('#me-next').disabled=time===29
   panelId.querySelectorAll('i[data-t]').forEach(el=>el.classList.toggle('here',Number(el.dataset.t)===time))
   const shown=Object.entries(series)
   $('#me-now').innerHTML=table('구간 분석 '+time+'초',['현재 1초','보정한 화면',...fieldReviewTerms.map(x=>x[0])],
      shown.map(([which,frames])=>{
        const v=frames[time]
        return [markModes[which],box(v.mapped,6),...fieldReviewTerms.map(([_,k,t])=>countpct(v[k],v[t]))]
      }))
 }
 const show=(reset=true)=>{
   pause()
   item=d.clips.find(x=>x.clip===segment.value)
   const alt=mode.value,spot=Math.min(29,Math.max(0,Math.floor(item.anchor)))
   series={app:item.strip.app.map(record),[alt]:item.strip[alt].map(record)}
   panelId.innerHTML=fieldReviewTerms.map(([title,k,base])=>
    `<div class="mark-measure"><div class="mark-subject">${title}</div>`+
    Object.entries(series).map(([key,frames])=>`<div class="mark-series ${key==='app'?'first':'second'}">
     <span>${markModes[key]}</span>
     <div class="mark-band" aria-hidden="true">${frames.map((v,i)=>{
       const portion=ratio(v[k],v[base])
       const height=portion===null?0:Math.max(0,Math.min(100,portion*100))
       return `<i data-t="${i}" title="${i}초 · ${box(v[k],v[base])}" class="${portion===null?'none':portion===0?'zero':''} ${i===spot?'event':''}" style="--fill:${height}%"></i>`
     }).join('')}</div></div>`).join('')+'</div>'
   ).join('')
   $('#me-marker').innerHTML=`<p>경기 ${esc(item.game)} · ${esc(item.half)}번째 하프 · ${phaseLabel(item.action)} · ${fmt(item.anchor,2)}초 · ${item.shown?'화면 노출 표시':'노출 확인 불가'}</p>`
   const a=item.summaries.full
   $('#me-total').innerHTML=table('30초 지면 비교',['방식','보정한 화면','위치 2m','오차 중앙값','양 팀과 공','대형 1위','같은 열 명과 1위'],
     Object.entries(a.arms).map(([key,s])=>[key===alt?'<strong>'+markModes[key]+'</strong>':markModes[key],
       box(s.mapped,s.samples),countpct(s.within2,s.pitch),metres(s.median),countpct(s.withBall,s.withBallRef),countpct(s.best,a.ref),countpct(s.sameBest,a.ref)]))+
       `<p>초별 비율은 구간 전체의 비율과 다를 수 있습니다. 기준 선수 수가 초마다 달라 전체 비율은 건수를 합쳐 냅니다.</p>`+go('stadium?view=strip&clip='+encodeURIComponent(item.clip),'같은 장면의 공·슈팅 보기')
   if(reset&&params.has('t')){
     const t=Number(params.get('t'))
     params.delete('t')
     step(Number.isFinite(t)?t:spot)
   }else step(reset?spot:time)
 }
 const load=(next)=>{
   const chosen=d.clips.filter(c=>c.split===subset.value||subset.value==='all')
   segment.innerHTML=chosen.map(c=>`<option value="${esc(c.clip)}">${esc(c.clip)} · ${phaseLabel(c.action)} · 경기 ${esc(c.game)}</option>`).join('')
   segment.value=next||chosen[0].clip
   show()
 }
 subset.onchange=()=>load()
 segment.onchange=()=>show()
 mode.onchange=()=>show(false)
 pos.oninput=()=>step(Number(pos.value))
 $('#me-prev').onclick=()=>step(time-1)
 $('#me-next').onclick=()=>step(time+1)
 $('#me-anchor').onclick=()=>step(item.anchor)
 panelId.onclick=event=>{
   const col=event.target.closest('i[data-t]')
   if(col)step(+col.dataset.t)
 }
 $('#me-play').onclick=()=>{
   if(playTimer){pause();return}
   if(time===29)step(0)
   $('#me-play').setAttribute('aria-pressed','true')
   $('#me-play').textContent='정지'
   playTimer=setInterval(()=>{step(time+1,false);if(time===29)pause()},1000)
 }
 load(wanted?.clip)
}
function videoGroundPanels(add,d,params){
 const groups=['test','valid','train','all',...d.groups.all.games.map(k=>'game-'+k)]
 const views=Object.keys(d.groups.all.parts)
 const choices=Object.keys(groundAlternatives)
 const body=`<div class="toolbar">
   ${select('cp-group','대상 경기',groups.map(k=>[k,(stadiumPop[k]||'경기 '+k.slice(5))+' · '+d.groups[k].clips+'구간']),markPick(params.get('group'),groups,'test'))}
   ${select('cp-view','원본과 간격',markOptions(views,groundPaces),markPick(params.get('pace'),views,'full'))}
   ${select('cp-method','앱과 대조',Object.entries(groundAlternatives),markPick(params.get('new'),choices,'gate'))}
 </div>
 <div class="stack" id="cp-summary"></div>`+sourceFoot('SoccerNet GSR · PnLCalib 추가 보정')
 add('effect','선수 위치와 대형',body,()=>watchVideoGround(d,params))
 add('seconds','30초 전후 비교',fieldEffectNavigator(d,params),()=>bindFieldEffect(d,params))
}

