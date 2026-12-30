// An appearance, a role at a club and a person have different denominators.
const athTitles={profile:'관측 범위',card:'선수 카드',interval:'5분 활동 구역',pace:'이동량 편향',season:'시즌 기록',future:'다음 경기',adjust:'과거 기록 보정'}
const athRoles={field:'필드 · 60분 초과',cb:'중앙 수비',fb:'측면 수비',mid:'중원',wing:'측면 공격',cf:'중앙 공격',gk:'골키퍼',sub:'기타'}
const athFilters={...athRoles,active:'모든 출전',starters:'60분 초과 · 전원',brief:'60분 이하',keeper:'골키퍼 · 전원'}
const athModes={seen:'감지 좌표',whole:'추정 포함',truth:'사건표'}
const athVars={flank:'측면 체류',pace:'추적 분당 거리',passes:'성공 패스',received:'패스 수신',runs:'공 없는 움직임'}
const athMethods={peer:'역할 평균 · 본인 제외',seen_last:'감지 · 직전',seen_mean:'감지 · 과거 평균',whole_last:'추정 포함 · 직전',whole_mean:'추정 포함 · 과거 평균',truth_last:'사건표 · 직전',truth_mean:'사건표 · 과거 평균'}
const athControls={peer:'기준 기록 · 다른 선수',others:'같은 입력 · 다른 선수',before:'본인 과거 평균',corrected:'과거 평균 차이 반영',limited:'횟수로 조절'}
const athUnit=k=>k==='flank'?'%p':k==='pace'?'m/분':'회 / 팀 소유 30분'
const athValue=(v,k,sign=false)=>(sign&&v>0?'+':'')+fmt(k==='flank'&&v!=null?v*100:v,2)
const athBand=(pair,k)=>pair.map(v=>athValue(v,k,true)).join(' ~ ')
const athArea=['왼쪽','중앙','오른쪽']
const athLane=i=>athArea[i]??'판정 보류'
const athRole=v=>athRoles[v]??'기타'
const athDiv=(a,b)=>num(a)+' / '+num(b)
const athChoice=(k,label,list,d)=>select('af-'+k,label,Object.entries(list),d??Object.keys(list)[0])
const athLanes=(area,cls='')=>{
 const total=area.reduce((x,y)=>x+y,0)
 const legend=area.map((x,i)=>athArea[i]+' '+share(x,total)).join(' · ')
 return total?`<div class="ath-areas ${cls}" role="img" title="${legend}" aria-label="${legend}">${area.map(n=>`<i style="width:${100*n/total}%"></i>`).join('')}</div>`:'—'
}
function athView(){
 const d=F.features
 const subjects=Object.entries(d.cards).sort((a,b)=>b[1].length-a[1].length||Number(a[0])-Number(b[0]))
 return `<div class="controls">
 ${athChoice('view','선수 특징 확인',athTitles)}
 ${athChoice('hz','초당 표본',{10:'10Hz',5:'5Hz'},'10')}
 ${athChoice('role','비교 대상',Object.fromEntries(Object.entries(athFilters).filter(([k])=>!['gk','sub'].includes(k))))}
 ${select('af-unit','선수 · 팀 · 역할',subjects.map(([k,q])=>[k,'P'+k+' · '+athRole(q[0].role)+' · '+num(q.length)+'경기']),subjects[0][0])}
 ${select('af-game','출전 기록',[],'',true)}
 ${athChoice('metric','비교 지표',athVars,'passes')}
 ${athChoice('mode','앱 입력',{seen:athModes.seen,whole:athModes.whole})}
 ${athChoice('limit','시즌 최소 포함 경기',{5:'5경기',1:'1경기'},'5')}
 <a id="af-anchor" class="action" href="#football?tab=features">이 비교 열기 ↗</a>
 </div><div id="af-result" class="stack" aria-live="polite"></div>`+
 details('출전 단위와 기준 기록',`<p>2024–25 호주 A리그의 SkillCorner 공개 20경기를 사용했습니다. 추적 좌표와 팀, 출전 명단, 공격 방향을 입력하고 실제 앱이 계산한 카드와 성공 패스 사건을 확인했습니다. 감지 여부는 공급사의 표기입니다. 영상 검출기 성능은 별도 시험입니다.</p>
 <p>같은 선수라도 소속팀이나 역할이 달라지면 다른 카드가 됩니다. P 번호는 이 보고서에서 붙인 번호입니다. 인물 ${num(d.people)}명, 선수·팀·역할 ${num(Object.keys(d.cards).length)}가지입니다. 감지가 끊겼을 때 추정값까지 포함하는 비교도 있습니다. 두 위치 자료가 일치해도 실제 좌표가 정확하다는 뜻은 아닙니다.</p>
 <p>5분은 전반과 후반에서 따로 셉니다. 가장 자주 등장한 구역이 둘이면 보류합니다. 오른쪽으로 공격할 때 위쪽이 공격팀 기준 왼쪽입니다. 공격 방향이 바뀌면 좌우를 바꿉니다. 개별 구간에서 선수의 건강이나 운동 능력을 추정하지 않습니다.</p>`)
}

function athOverview(d,s){
 const q=d.main.find(r=>r.group===s.role&&r.hz===s.hz)
 const metric=(method,k)=>q[method+'_'+k]
 const sorted=d.main.filter(r=>r.hz===s.hz)
 return cards(stat('출전',num(q.rows)+'건',num(q.ids)+'명 · '+num(q.fixtures)+'경기'),
  stat('활동 구역 일치',share(q.same,q.known),athDiv(q.same,q.known)+' · 두 입력 모두 판정'),
  stat('누적 거리 비율',share(q.seen_distance,q.whole_distance),'감지 좌표 거리 / 추정 포함 거리'),
  stat('분당 거리 차이',fmt(q.paceMedian,1)+'m',num(q.higher)+' / '+num(q.paceN)+'건에서 감지 쪽이 큼','warn'))+
 panel('확인할 수 있었던 위치',
   bars([['추정 포함',ratio(q.whole_visible,q.roster),athDiv(q.whole_visible,q.roster)+' 선수 시점'],['감지 좌표만',ratio(q.seen_visible,q.roster),athDiv(q.seen_visible,q.roster)+' 선수 시점']])+
   table('선수별 거리와 구역',['입력','거리 합계','추적 시간 합계','공 소유 표본','근접 수비 표본','전달','수신'],
    ['whole','seen'].map(k=>[athModes[k],fmt(metric(k,'distance')/1000,1)+' km',fmt(metric(k,'tracked')/3600,1)+'시간',...['held','marked','passes','received'].map(m=>num(metric(k,m)))]))+
   `<p>두 입력에서 측면에 머문 비율의 평균 절대 차이는 ${fmt(q.sideMAE*100,2)}%p입니다. 추정 포함 자료에서 가장 잦은 두 구역 사이가 10%p 이상인 경우에는 ${athDiv(q.exact,q.decisive)}건에서 주 활동 구역이 같습니다.</p>`,
   '출전한 시점 중 경기장 안의 좌표를 썼습니다. 거리 합계와 추적 시간 비율은 각각 별도로 계산합니다.')+
 panel('같은 선수에게 패스를 몇 번 기록했나',
   table('선수 카드의 완료 패스 빈도',['입력','항목','사건표 합계','앱 합계','선수당 평균 절대 오차','횟수 동일'],
    ['seen','whole'].flatMap(mode=>['passes','received'].map(k=>[athModes[mode],k==='passes'?'패스':'수신',num(k==='passes'?q.completed:q.received),num(metric(mode,k)),fmt(ratio(metric(mode,k+'Abs'),q.rows),2)+'회',athDiv(metric(mode,k+'Equal'),q.rows)])))+
    note('횟수가 같아도 서로 다른 패스를 기록했을 수 있습니다. 실제 전개를 비교하려면 출발 시각과 양쪽 선수를 대조한 '+go('football?tab=event','사건 검출')+'을 보세요.'))+
 panel('다른 역할과 비교',table('출전군별 결과',['출전 범위','출전','판정 일치','측면 비율 차이','거리 비율','분당 거리 차이'],
   sorted.map(r=>[r.group===s.role?badge(athFilters[r.group]):athFilters[r.group],num(r.rows),athDiv(r.same,r.known),fmt(r.sideMAE*100,2)+'%p',share(r.seen_distance,r.whole_distance),fmt(r.paceMedian,1)+'m'])),
   '필드의 개별 역할은 60분을 넘긴 출전만 포함합니다. 골키퍼와 60분 이하는 해당 조건의 모든 출전입니다. 일부 행은 서로 겹칩니다.')
}

function athIntervals(d,s){
 const list=d.window.filter(q=>q.hz===s.hz&&q.group===s.role),r=list[0],half=list.find(q=>q.gate===.5)
 return cards(stat('출전 구간',num(r.slots),'한 반에서 5분씩'),
   stat('출전 4분 이상',num(r.long),'해당 구간 안에서'),
   stat('비교 기회',num(r.eligible),'추정 포함 위치 2분 이상'),
   stat('감지가 절반 이상',share(half.opportunities,r.eligible),num(half.opportunities)+'구간','warn'))+
 panel('구역 일치율과 남는 표본',
   table('구간별 최소 감지 기준',['감지 비율 하한','표본','기회 중 비중','일치 / 판정','판정 중 일치','기회 중 일치','보류','측면 비율 차이'],list.map(v=>[
     pct(v.gate,0),num(v.opportunities),share(v.opportunities,v.eligible),athDiv(v.same,v.known),share(v.same,v.known),share(v.same,v.eligible),num(v.opportunities-v.known),v.sideMAE==null?'—':fmt(v.sideMAE*100,2)+'%p'
   ]))+
   bars(list.map(q=>['감지 '+pct(q.gate,0)+' 이상',ratio(q.same,q.eligible),num(q.same)+'건 일치 · 기회 중 비율']))+
   note('감지 기준을 높이면 비교 가능한 구간이 줄어듭니다. 모든 구간을 분모로 둔 결과와 남아 있는 구간만의 결과를 같이 보세요. 선수별 구간은 '+go('football?tab=features&view=card&hz='+s.hz,'선수 카드')+'에서 볼 수 있습니다.'),
   '감지 비율은 선수의 해당 구간 출전 시점 중 경기장 안에서 감지된 비율입니다.')
}

function athPace(d,s){
 const rows=d.masks.filter(q=>q.role===s.role)
 const kinds={all:'전체',detected:'6회 모두 감지',some:'1~5회 감지',none:'감지 없음',first:'관측 표시 ¼ 이동',half:'관측 표시 ½ 이동',third:'관측 표시 ¾ 이동'}
 const [all,seen]=rows
 return cards(stat('0.5초 구간',num(all.slots),num(all.n)+'건의 출전'),stat('전부 감지',num(seen.slots),share(seen.slots,all.slots)),
  stat('전체',fmt(all.pace,1)+'m','유효 구간 1분 기준'),
  stat('전부 감지된 구간',fmt(seen.pace,1)+'m','같은 시간으로 환산','warn'))+
 panel('보이는 순간만 합치면 얼마나 달라지나',
  table('동일 간격의 이동량',['0.5초 구간','구간 수','0.65m 미만','거리 억제 전','억제 후','개별 차이 중앙값','개별 증가'],
   rows.map(q=>[kinds[q.group],num(q.slots),share(q.slow,q.slots),fmt(q.unfiltered,2),fmt(q.pace,2),athValue(q.median,'pace',true),athDiv(q.higher,q.n)]))+
  `<p>단위는 m/분입니다. 10Hz에서 0.5초 동안 여섯 번 모두 위치를 확인한 구간을 고정했습니다. 앱처럼 짧은 움직임을 뺀 값과 그대로 합친 값을 나란히 두었습니다. 측정 불연속과 큰 위치 점프는 제외했습니다.</p>`+
  note('아래 세 행은 같은 선수와 같은 전후반 안에서 감지 여부만 시간순으로 옮겨 뽑은 비교입니다. 전체에서 선택하는 수를 유지했습니다. 추정 좌표가 움직임을 작게 나타낼 수도 있어 관측 차이만으로 원인을 확정할 수 없습니다.',true),
  '선수 카드의 결과를 확인한 뒤 추가한 분석입니다. 60분을 넘긴 필드 출전이 대상입니다.')
}


function athSeason(d,s){
 const facts=d.profiles.filter(q=>q.hz===s.hz&&q.minimum===Number(s.limit))
 return panel('선수별 평균과 시즌 집계가 가까웠나',
   table('시즌별 선수 경향',['지표','입력','조합 수','공개 출전','절대 오차','평균 차이','순위 상관','역할 평균 제거'],
   facts.map(q=>[athVars[q.metric],athModes[q.mode],athDiv(q.n,q.source),num(q.games),fmt(q.abs,2),athValue(q.bias,q.metric,true),fmt(q.rho,3),fmt(q.centred,3)]))+
   `<p>분당 거리와 팀 소유 30분당 횟수를 각각 비교했습니다. 오차는 앱 또는 사건표를 시즌 집계와 대조한 값입니다. 순위 상관은 두 지표로 순서를 매겼을 때 얼마나 비슷한지 나타냅니다. 마지막 열에서는 역할별 평균을 먼저 뺐습니다.</p>`+
   note('같은 경기 자료가 시즌 집계에 들어 있을 수 있습니다. 다음 경기에서의 차이는 '+go('football?tab=features&view=future&metric=passes&hz='+s.hz,'다음 경기 시험')+'에서 확인하세요.',true),
   '60분을 넘겨 뛴 필드 선수만 대상으로 했습니다. 같은 사람·팀·역할의 공개 출전 기록을 평균한 뒤 한 건으로 셉니다. 시즌에 포함된 경기 수는 위에서 고릅니다.')+
 panel('기준표의 범위', table('공급사의 시즌 표',['시즌 자료','행 수','선수','팀별 선수','지표 누락','제외된 출전'],
    Object.entries(d.inventory).map(([k,r])=>[({physics:'분당 이동량',passes:'패스',runs:'공 없는 움직임'})[k],num(r.rows),num(r.unique),num(r.keys),num(r.empty),num(r.failed)])),
   '각 표의 출전 기준과 집계 가능한 선수 범위가 다릅니다. 일치하는 팀과 역할을 찾지 못한 사람을 0으로 채우지 않았습니다.')
}

function athForecast(d,s){
 const k=s.metric,rows=d.forecast.filter(r=>r.metric===k&&r.hz===s.hz),p=rows[0]
 const examples=d.outcomes.filter(r=>r.metric===k&&r.hz===s.hz)
 return cards(stat('다음 경기 출전',num(p.n)+'건',num(p.matches)+'경기'),
   stat('선수 · 팀 · 역할',num(p.profiles),'과거 출전이 남는 조합'),
   stat('같은 역할 평균',athValue(p.mae,k),athUnit(k)+' 평균 절대 오차'),
   stat('본인 직전 결과',athValue(rows[1].mae,k),athModes[rows[1].method.split('_')[0]]+' 기준 오차'))+
 panel(athVars[k]+' · 이전 출전만 사용',
   table('다음 경기 오차',['예측 근거','평균 절대 오차','중앙 절대 오차','역할 평균과 오차 차이','차이의 재표집 범위','개선 / 동일 / 악화'],
   rows.map(r=>[athMethods[r.method],athValue(r.mae,k),athValue(r.median,k),athValue(r.delta,k,true),athBand(r.confidence,k),[r.better,r.same,r.worse].map(v=>num(v)).join(' / ')]))+
   `<p>다른 선수의 같은 역할 기록이 5건 이상이고 같은 사람이 같은 팀과 역할로 한 번 이상 뛴 경우만 봅니다. 당일이나 이후 기록과 시즌 집계는 쓰지 않았습니다. 기준은 ${['flank','pace'].includes(k)?'다음 경기의 추정 포함 좌표입니다.':'다음 경기의 사건표입니다. 팀의 공 소유 시간은 알고 있는 조건입니다.'}</p>`+
   note('차이가 음수이면 역할 평균에 비해 예측 오차가 줄었습니다. 경기 단위로 10,000회 다시 뽑은 가운데 95% 범위입니다. 같은 선수나 상대가 여러 번 나오고, 공개 경기 사이에 다른 경기가 있었을 수 있습니다.'),
   '평균 절대 오차가 작을수록 기준에 가깝습니다. 단위는 '+athUnit(k)+'입니다.')+
 details('모든 출전 기록에서 확인 · '+num(examples.length)+'건',
   table('개별 출전에 이용 가능한 자료',['해당 선수','예측 대상','직전 경기','과거 출전','다른 출전','다른 선수','기준값','역할 평균',...rows.slice(1).map(v=>athMethods[v.method])],
   examples.map(r=>[go('football?tab=features&view=card&unit='+r.unit+'&game='+r.key+'&hz='+s.hz,'P'+r.unit),esc(r.date),esc(r.until),num(r.previous),num(r.peers),num(r.other),...[r.observed,r.peer,...rows.slice(1).map(z=>r[z.method])].map(n=>athValue(n,k))])))+
 (k!=='runs'?go('football?tab=features&view=adjust&metric='+k+'&hz='+s.hz,'누락을 보정한 비교'):'')
}

function athAdjust(d,s){
 const k=s.metric,rows=d.correction.filter(r=>r.metric===k&&r.hz===s.hz&&r.mode===s.mode)
 return panel(athVars[k]+' · 과거 기록의 관측 차이를 보정하면',
   table('과거 기록을 섞는 방법',['조건','출전','평균 절대 오차','중앙 절대 오차','기준 역할 평균과 차이 범위','동일 입력의 다른 선수와 차이 범위'],rows.map(q=>[
      athControls[q.method],num(q.n),athValue(q.mae,k),athValue(q.median,k),athBand(q.vsPeer,k),athBand(q.vsInput,k)
   ]))+
   `<p>본인의 과거 평균에서 같은 입력으로 계산한 다른 선수들의 역할 평균을 뺍니다. 이 개인 차이를 기준 기록의 역할 평균에 더합니다. 마지막 행에서는 개인 차이에 과거 출전 수를 과거 출전 수 + 4로 나눈 값을 곱했습니다.</p>`+
   note('기준 기록을 따로 구할 수 있다는 가정입니다. 결과를 확인한 뒤 추가한 실험으로, 다른 시즌에 그대로 적용한 결과는 없습니다. 차이 범위는 다음 경기 단위 10,000회 재표집의 가운데 95%입니다. 0을 포함할 때는 개선으로 단정하기 어렵습니다.',true),
   athModes[s.mode]+' · '+athUnit(k)+' · 오차가 작으면 다음 경기와 더 가까웠습니다.')
}

function athCard(d,s){
 const rows=d.cards[s.unit],r=rows.find(v=>v.match===s.game)
 const game=d.games.find(q=>q.key===r.match)
 const series=r.series[s.hz],a=series.seen,b=series.whole,ref=r.reference
 const leader=z=>z.filter(v=>v===Math.max(...z)).length===1?z.indexOf(Math.max(...z)):null
 const drawWindow=([h,t,n,...z])=>{
   const x=z.slice(0,3),y=z.slice(3),sw=y.reduce((a,b)=>a+b),ss=x.reduce((a,b)=>a+b),q=n>=240*s.hz&&sw>=120*s.hz
   const left=leader(x),right=leader(y)
   return [(h===1?'전반':'후반')+' '+num(5*t)+'분',fmt(n/s.hz,0)+'초',share(ss,n),athLanes(x),athLane(left),athLanes(y),athLane(right),
     !q?'구간 제외':left===null||right===null?'판정 보류':left===right?'일치':badge('다름','warn')]
 }
 const datum=(p,k)=>p==null?'—':k==='flank'?pct(p,2):fmt(p,2)
 const history=d.outcomes.filter(v=>String(v.unit)===s.unit&&v.key===r.match&&v.hz===s.hz)
 const career=rows.map(z=>{
  const data=z.series[s.hz],v=data.seen
  return [z===r?badge(z.date):`<button type="button" data-af-date="${z.match}">${esc(z.date)}</button>`,
   z.team==='H'?'홈':'원정',fmt(z.minutes,1),share(v.visible,data.roster),athLane(v.lead),athLane(data.whole.lead),fmt(v.pace,1),
   athDiv(v.passes,z.reference.passes),athDiv(v.received,z.reference.received)]
 })
 return `<div class="line"><strong>P${s.unit} · ${athRole(r.role)} · ${esc(game.title)} · ${r.team==='H'?'홈':'원정'}</strong>${badge(r.date)}</div>`+
 cards(stat('출전',fmt(r.minutes,1)+'분','팀 소유 '+fmt(r.tip,1)+'분'),
   stat('감지 위치',share(a.visible,series.roster),'추정 포함 '+share(b.visible,series.roster)),
   stat('주 활동 구역',athLane(a.lead),'추정 포함 '+athLane(b.lead)),
   stat('완료 패스',athDiv(a.passes,ref.passes),'앱 감지 / 사건표','warn'))+
 panel('어디에서 많이 보였나',
  `<div class="ath-key">${athArea.map((k,i)=>`<span><i class="ath-c${i}"></i>${k}</span>`).join('')}<span>양 끝이 측면입니다</span></div>`+
  table('출전 중 활동 구역',['좌표 입력','구역 분포',...athArea,'측면 전체','거리','추적 시간','분당 거리'],
   [a,b].map((z,i)=>[athModes[i?'whole':'seen'],athLanes(z.area,'big'),...z.area.map(k=>share(k,z.visible)),pct(z.flank),z.distance==null?'—':fmt(z.distance,0)+'m',fmt(z.tracked/60,1)+'분',z.pace==null?'—':fmt(z.pace,1)+'m']))+
  table('공과 상호작용한 기록',['입력','완료 패스','수신','공 소유 표본','상대가 3m 이내','회복 후보','공을 잃은 후보'],
    [...[a,b].map((z,i)=>[athModes[i?'whole':'seen'],...[z.passes,z.received,z.held,z.marked,z.recoveries,z.losses].map(v=>num(v))]),
     ['사건표',num(ref.passes),num(ref.received),'—','—','—','—']])+
  `<p>분당 거리는 거리 계산이 가능한 시간이 5분 이상일 때만 표시합니다. 상대가 3m 안에 있었던 표본은 공 소유 표본의 일부입니다. 사건표에는 공 없는 움직임 ${num(ref.runs)}건이 있습니다.</p>`)+
 panel('시간에 따른 위치 변화',
  table('5분 구간별 구역',['반 시작 기준','출전','감지 비율','감지 구역','주 활동','추정 포함','주 활동','비교'],series.windows.map(drawWindow)),
  '구간 안에서 4분 이상 출전하고 추정 위치를 포함해 경기장 안에 2분 이상 있어야 비교합니다. 마지막 구간은 5분보다 짧을 수 있습니다.')+
 panel('같은 팀 · 같은 역할로 뛴 경기',
  table('같은 조합의 출전 기록',['날짜','진영','분','감지 비율','주 활동','추정 포함','감지 m/분','패스','수신'],career),
  '다른 날짜를 누르면 해당 경기로 이동합니다. 패스와 수신은 앱에서 감지한 수 / 사건표입니다.')+
 (history.length?panel('이 경기 전에 예상할 수 있던 값',
   table('선수별 이전 경기와 현재 결과',['지표','과거 출전','역할 평균','본인 감지 평균','본인 추정 포함 평균','본인 사건표 평균','이번 기준값'],
    history.map(v=>[athVars[v.metric],num(v.previous),...[v.peer,v.seen_mean,v.whole_mean,v.truth_mean,v.observed].map(x=>datum(x,v.metric))])),
   '측면은 %, 거리는 m/분입니다. 횟수는 해당 선수가 뛰는 동안의 팀 공 소유 30분당 값입니다. 자료가 없는 칸은 —로 표시합니다.')
  :note('이 출전은 다음 경기 대조 조건에 들지 않습니다. 같은 선수와 역할의 이전 출전, 60분 초과 여부와 다른 선수 표본이 필요합니다.'))+
 go('football?tab=features&view=future&hz='+s.hz,'다음 경기 전체 오차')
}


function bindAthleteFeatures(params){
 const d=F.features,names=['view','hz','role','unit','game','metric','mode','limit']
 const controls=Object.fromEntries(names.map(k=>[k,$('#af-'+k)]))
 for(const [k,input]of Object.entries(controls)){
   const arg=params.get(k)
   if(Array.from(input.options).some(o=>o.value===arg))input.value=arg
 }
 const lookup=Object.fromEntries(d.games.map(g=>[g.key,g]))
 function list(keep){
   const rows=d.cards[controls.unit.value]
   controls.game.innerHTML=rows.map(q=>`<option value="${q.match}">${esc(q.date+' · '+lookup[q.match].title)}</option>`).join('')
   controls.game.value=rows.find(r=>r.match===keep)?.match??rows.at(-1).match
 }
 function draw(){
   const v=controls.view.value,card=v==='card',pace=v==='pace',interval=v==='interval',adjust=v==='adjust'
   const has={view:true,role:pace||interval||v==='profile',unit:card,game:card,hz:!pace,
              mode:adjust,metric:v==='future'||adjust,limit:v==='season'}
   for(const o of controls.role.options){
    o.disabled=(pace||interval)&&(['active','starters'].includes(o.value)||(pace&&['keeper','brief'].includes(o.value)))
   }
   if(controls.role.selectedOptions[0]?.disabled)controls.role.value='field'
   for(const o of controls.metric.options)o.disabled=adjust&&o.value==='runs'
   if(controls.metric.selectedOptions[0]?.disabled)controls.metric.value='passes'
   const s=Object.fromEntries(names.map(k=>[k,controls[k].value]))
   const link=new URLSearchParams({tab:'features'})
   for(const k of names){
    controls[k].closest('label').hidden=!has[k]
    if(has[k])link.set(k,s[k])
   }
   const views={profile:athOverview,interval:athIntervals,card:athCard,season:athSeason,future:athForecast,adjust:athAdjust,pace:athPace}
   const head='SkillCorner · A리그 '+(card?'선수 카드':'20경기')+' · '+(pace?'10':s.hz)+'Hz'+(has.role?' · '+athFilters[s.role]:'')
   $('#af-result').innerHTML=`<div class="line">${badge(head)}<small>좌표와 소속 정보가 주어진 조건</small></div>`+views[v](d,s)
   $('#af-anchor').setAttribute('href','#football?'+link.toString())
   for(const b of $$('[data-af-date]'))b.onclick=()=>{
     controls.game.value=b.dataset.afDate
     draw()
     controls.game.focus()
   }
 }
 list(params.get('game'))
 for(const k of names)controls[k].onchange=()=>{
   if(k==='unit')list()
   draw()
 }
 draw()
}

