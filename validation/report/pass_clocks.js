const passClockNames={
  seenEnds:'호주 · 감지 좌표 · 송수신',seen:'호주 · 감지 좌표 · 출발',fullEnds:'호주 · 추정 포함 · 송수신',
  full:'호주 · 추정 포함 · 출발',aligned:'독일 · 외부 시각',utc:'독일 · 원래 시각',metrica:'Metrica 3차전 · 송수신'
}
const clockNames={
  native:'10Hz · 0.85m',wide:'10Hz · 1.55m',firstNear:'5Hz A · 0.85m',first:'5Hz A · 1.55m',
  secondNear:'5Hz B · 0.85m',second:'5Hz B · 1.55m',either:'A·B 중 먼저',both:'A·B 둘 다',
  early:'세 가지 중 먼저',vote:'세 가지 중 둘'
}
const horizonNames={wide:'앞뒤 한 칸',past:'직전 두 칸',future:'직후 두 칸',long:'앞뒤 두 칸',any:'어느 한쪽',agree:'두 쪽 모두'}
const clockStops={player:'선수 미관측',ball:'공 위치 불명',radius:'거리 초과',owner:'경합 등 소유 보류',contact:'접촉 미확인',link:'패스 미연결'}
const clockSteps={player:'선수 위치',ball:'경기장 안의 공',radius:'접촉 거리 안',owner:'소유 후보',contact:'접촉 확인'}
const motionStops={unavailable:'다음 공 없음',outside:'공이 경기장 밖',break:'시간 단절',jump:'변위 초과',excess:'과속',smooth:'속도 변화 작음',accepted:'접촉 인정'}
const clockDescription=(a,b)=>clockNames[a]+' → '+clockNames[b]
const clockPoints=x=>(x>0?'+':'')+fmt(x*100,2)+'%p'
const clockRange=x=>x?.ci?clockPoints(x.delta)+' <small>('+x.ci.map(p=>fmt(p*100,2)).join(' ~ ')+')</small>':clockPoints(x.delta)

function clockView(){
 const d=F.clocks.groups.seenEnds
 return panel('같은 패스가 한 조건에서만 보인 이유',
   note('28경기의 좌표를 같은 기록기에 다시 넣었습니다. 앱에서 사용하는 값은 10Hz 0.85m와 5Hz A 1.55m입니다. 다른 조건은 원인을 확인하기 위한 검증용 비교입니다. 방송에서 공을 검출하는 모델은 별도입니다.',true)+
   `<div class="toolbar">
     ${select('clock-origin','판정 기준',Object.entries(passClockNames),'seenEnds',true)}
     ${select('clock-compare','처리 조건 비교',d.pairs.map((v,i)=>[i,clockDescription(v.left,v.right)]),4,true)}
     </div><div id="clock-overview"></div>`+
   details('처리 시각과 패스 확인 조건',
     '<p>0.2초마다 첫 화면만 고르면 A, 두 번째 화면만 고르면 B입니다. 같은 공과 선수를 보지만 약 0.1초 차이로 발에 닿기 전후를 보게 됩니다. 실제 원본에서는 0.08초 또는 0.12초 차이도 있습니다. 공이 가장 가까운 선수의 허용 거리 안에 있고 다음 선수보다 0.25m 이상 가까워야 소유 후보입니다.</p>'+
     '<p>5Hz 두 조건을 합칠 때는 반드시 1.55m를 씁니다. 세 조건에는 10Hz 1.55m가 더해집니다. 같은 팀의 같은 두 선수가 주고받고 출발과 도착이 각각 0.4초 안에 들어오면 같은 패스 후보로 봅니다. 한 번이나 두 번 확인될 때까지 기다리고, 이미 표시한 패스와 시간이 겹치면 보류합니다. 확인에 필요한 시간에는 컴퓨터 계산 시간이 빠져 있습니다.</p>'+
     '<p>자료를 여러 조건으로 이미 검사했습니다. 이 결과에서 가장 잘 맞는 값을 골라도 다른 중계의 성능을 보장하지 않습니다. 95% 구간은 같은 경기를 한 묶음으로 10,000번 뽑은 참고 범위입니다. 한 경기인 자료는 구간을 제시하지 않습니다.</p>'))+
     '<div id="clock-reason"></div><div id="clock-detail"></div><div id="clock-motion"></div>'
}


function passClockOverview(d,v,origin){
  const a=d.methods[v.left].score,b=d.methods[v.right].score
  const delta=v.differences
  const totals=[['정밀도','precision'],['재현율','recall'],['F1','f1']].map(([label,k])=>[
    label,pct(a[k],2),pct(b[k],2),clockRange(delta[k])])
  const test=d.ends?'출발과 수신 각각 ±0.6초':'출발 ±0.6초'
  const who=origin==='aligned'||origin==='utc'?
   '분데스리가에서 외부 시각이 있는 4,693건만 양쪽에 남겼습니다. 외부 정렬은 선수와 공의 좌표를 활용해 같은 사건의 시각을 조정한 연구 자료입니다.':
   origin==='metrica'?'검증용으로 남겨둔 Metrica 3차전 한 경기입니다.':
   'A리그의 출발 기준은 성공한 패스 전체, 송수신 기준은 다음 소유의 팀·선수와 시점까지 확인된 경우입니다. 조건마다 분모가 다릅니다.'
  const one=key=>Object.fromEntries(d.matches.map(x=>[x.key,x.scores[key]]))
  const first=one(v.left),last=one(v.right)
  const games=d.matches.map(x=>{
    const a=first[x.key],b=last[x.key]
    return [esc(x.title),num(a.ref),box(a.tp,a.pred),box(b.tp,b.pred),
       (b.tp>a.tp?'+':'')+num(b.tp-a.tp),pct(a.f1),pct(b.f1)]
  })
  const prior=d.matches.map(x=>x.scores[v.left].tp).reduce((x,y)=>x+y,0)
  if(prior!==a.tp)throw Error('패스 비교 누계가 다릅니다.')
  return `<p>${who} 전후반, 팀, 두 선수가 같고 ${test} 안에 든 패스를 하나씩 짝지었습니다.</p>`+
     cards(stat('두 조건 모두',num(v.both),num(a.ref)+'건 대조'),
        stat('앞 조건만',num(v.leftOnly),clockNames[v.left]),
        stat('뒤 조건만',num(v.rightOnly),clockNames[v.right]),
        stat('두 조건 모두 놓침',num(v.neither),'일치 증가 '+num(v.more)+'경기 · 감소 '+num(v.fewer)+'경기'))+
     table('지표와 경기 단위 변화 구간',['측정값',clockNames[v.left],clockNames[v.right],'차이 · 95% 구간'],totals)+
     details('경기별 일치 건수와 자동 출력',table('같은 경기의 두 판정',['경기','기준','앞 일치 / 출력','뒤 일치 / 출력','일치 증감','앞 F1','뒤 F1'],games))
}

function passClockStages(d,v){
 if(!d.ends)return ''
 const rows=Object.entries(d.methods).filter(([,q])=>q.contacts)
 const labels=['조건','선수','공도 관측','거리 충족','소유 후보','접촉 확인','패스 일치']
 const stages=(name,side)=>table(name,labels,rows.map(([k,q])=>{
    const r=q.contacts[side]
    return [clockNames[k],...Object.keys(clockSteps).map(a=>num(r[a])),num(q.score.tp)]
 }))
 const issue=[['빠짐 · 뒤 조건에서 놓친 이유',v.lost],['추가 · 앞 조건에서 놓친 이유',v.gained]]
     .filter(([,x])=>x).map(([label,counts])=>[label,...counts.map(a=>num(a))])
 return panel('어느 단계에서 패스가 끊겼나',
   stages('송신과 수신 양쪽 모두 가능한 표본','both')+
   '<p>공급자 표시 시각의 앞뒤 0.6초 안에 있는 표본 중 하나라도 조건을 만족할 때 통과시켰습니다. 양쪽에서 각각 후보가 발견돼도 시간 순서, 다른 접촉, 거리 제한 등으로 패스가 연결되지 않을 수 있습니다.</p>'+
   (issue.length?table('두 조건 중 하나만 찾은 패스의 첫 탈락 지점',['패스 증감',...Object.values(clockStops)],issue):'')+
   details('공을 보낸 선수와 받은 선수를 나눠 보기',
     '<h3>보내는 동작</h3>'+stages('송신 표본','start')+'<h3>받는 동작</h3>'+stages('수신 표본','end')+
     '<p>패스 일치는 양쪽의 조건과 일대일 대응을 모두 만족한 수입니다. 접촉 거리만 보면 충분해도 더 가까운 다른 선수가 있거나 두 선수 사이의 거리 차이가 작으면 소유 후보가 되지 않습니다.</p>'),
    '단위는 패스 수입니다. 동료 두 명이 공을 주고받는 기록 한 건에서 보내는 동작과 받는 동작을 찾습니다.')
}

function passClockDetail(d){
 const all=Object.entries(d.methods)
 const timings=all.map(([k,s])=>[clockNames[k],num(s.tight),num(s.score.tp),num(s.loose),
    num(s.delay.median),num(s.delay.p90),num(s.hitDelay.median)])
 const part=([k,v])=>{
   const show=key=>v.band[key]?countpct(...v.band[key]):'—'
   return [clockNames[k],show('low'),show('high'),show('line'),show('plain')]
 }
 const basics=s=>[clockNames[s[0]],s[1].score]
 const headers=['두 번','세 번','네 번','리턴']
 const chains=all.map(([name,v])=>[clockNames[name],...['two','three','four','return'].map(k=>{
   const a=v.sequences?.[k]
   return a?countpct(a.chain,a.n):'—'
 })])
 return panel('표시할 패스를 언제 확정할까',
   performance('처리 시각과 확인 횟수',all.map(basics),2)+
   details('허용 시간과 신호 지연',table('시각 허용 범위별 일치 수와 도착 후 확인 지연',['조건','±0.3초','±0.6초','±1초','중앙 ms','상위 10% ms','일치 중앙 ms'],timings)+
     '<p>후속 표본을 기다린 시간을 측정했습니다. 지연은 검출된 도착 시각부터 표시가 가능한 첫 시각까지이며 장비에서 계산하는 시간은 별도입니다.</p>')+
   (all.some(([,v])=>Object.keys(v.band).length)?
     details('높은 패스와 수비선 통과 비교',table('원자료로 나눈 패스별 일치',['조건','낮은 공','높은 공','수비선 통과','통과하지 않음'],all.map(part))+
       '<p>공급자가 표시한 종류 안에서 패스가 얼마나 발견됐는지를 셉니다. 높이나 수비선 통과 자체를 맞혔는지는 별도 지표입니다. 원자료에 없는 분류는 비워 두었습니다.</p>'):'')+
   (d.ends?details('연속 패스가 순서대로 남은 비율',table('일대일 대응한 패스가 중간에 다른 패스 없이 이어졌나',['조건',...headers],chains)+
       '<p>10초 안의 연속 패스와 5초 안의 짧은 리턴 조건을 사용합니다. 다음 패스에 1.8초 안에 다시 참여하고 처음보다 2m 이상 이동한 리턴을 셉니다. 패스 출력끼리의 순서만 확인했습니다. 공수 전환과 실제 전술 카드 등록은 ‘연속 패스’에서 별도 확인합니다.</p>'):''),
    '일치 건수가 늘어도 추가로 잘못 연결되는 출력이 많으면 정밀도가 내려갑니다.')
}


function speedSection(value,ends){
 const g=value.gates
 const panels=[['first','A에서만 일치'],...(ends?[['held','이 중 접촉 단계에서 중단']]:[]),['shared','양쪽 일치'],['unlinked','A에서 미연결']]
 const groups=panels.map(([k,name])=>{
   const r=g[k]
   return [name,num(r.n),num(r.releaseOnly),num(r.arrivalOnly),num(r.neither),num(r.accepted),num(r.onlySmooth)]
 })
 const breakdown=panels.flatMap(([k,name])=>[['release','보냄'],['arrival','받음']].map(([end,p])=>[
   name,p,...Object.keys(motionStops).map(s=>num(g[k][end+'_'+s]))
 ]))
 const scores=Object.entries(value.methods).map(([k,r])=>[
    horizonNames[k],num(r.score.tp),num(r.score.pred),pct(r.score.precision),pct(r.score.recall),pct(r.score.f1),
    num(r.delay.median),num(r.delay.p90)])
 const deltas=value.pairs.map(x=>[
   horizonNames[x.right],num(x.leftOnly),num(x.rightOnly),clockRange(x.differences.precision),clockRange(x.differences.recall),clockRange(x.differences.f1)])
 return panel('공의 속도 변화가 작아서 놓친 경우',
   `<p>5Hz A만 맞힌 ${num(g.first.n)}건에서 같은 송수신 표본을 10Hz로 다시 확인했습니다. 이 중 ${num(g.first.onlySmooth)}건은 한쪽 이상에서 속도 변화가 작다는 이유로만 접촉을 인정하지 못했습니다. 두 조건의 허용 거리는 모두 1.55m입니다.</p>`+
   table('5Hz A가 사용한 송수신 표본을 10Hz 판정에 비춰 비교',['비교한 A의 출력','패스','보낼 때만 탈락','받을 때만 탈락','둘 다 탈락','둘 다 인정','작은 변화만으로 탈락'],groups)+
   details('양쪽 판정과 기각 사유',table('각 시각의 판정 이유',['비교 대상','동작',...Object.values(motionStops)],breakdown)+
     '<p>한쪽의 공 속력이 초속 3m 이하로 줄지 않고 양쪽 모두 이보다 빠르면 속도 벡터의 차이가 커야 합니다. 속도 차가 초속 3m와 둘 중 큰 속력의 40% 중 큰 값에 못 미치면 접촉을 제외합니다. 초속 55m를 넘는 경우도 제외합니다.</p>'+
     (ends?'<p>‘이 중 접촉 단계에서 중단’은 A에서만 일치한 사례 가운데 10Hz에서 양쪽 소유자는 찾았지만 한쪽 이상에서 ±0.6초 범위 내내 접촉을 확인하지 못한 경우입니다. 위 표는 그중에도 A가 사용한 실제 송신·수신 시각을 대조했습니다.</p>':''))+
   '<h3>속도를 재는 구간만 바꾼 10Hz 결과</h3>'+
   table('속도 계산 간격과 지연',['측정 간격','일치','출력','정밀도','재현율','F1','중앙 ms','상위 10% ms'],scores)+
   '<p>한 칸은 약 0.1초입니다. 직전 또는 직후 두 칸만 쓸 때 반대쪽은 한 칸을 사용합니다. 어느 한쪽과 두 쪽 모두는 앞뒤 한 칸 및 앞뒤 두 칸 조건을 비교합니다. 두 번째 표본을 기다리는 조건은 표시 가능 시간에도 그만큼의 지연을 더했습니다.</p>'+
   details('앞뒤 한 칸과 비교한 패스 변화',table('변경 후 사라진 일치와 새로 늘어난 일치',['조건','잃음','추가','정밀도 차이','재현율 차이','F1 차이'],deltas)),
   '위에서 지정한 경기 자료를 사용합니다. 처리 조건 선택과 관계없이 이 표에서는 지난 5Hz A 접촉과 10Hz 판정을 비교합니다.')
}

function bindClockView(params){
 for(const field of ['origin','compare']){
   const select=$('#clock-'+field)
   if([...select.options].some(o=>o.value===params.get(field)))select.value=params.get(field)
 }
 const paint=()=>{
   const k=$('#clock-origin').value
   const q=F.clocks.groups[k]
   const p=q.pairs[Number($('#clock-compare').value)]
   $('#clock-overview').innerHTML=passClockOverview(q,p,k)
   $('#clock-reason').innerHTML=passClockStages(q,p)
   $('#clock-detail').innerHTML=passClockDetail(q)
   $('#clock-motion').innerHTML=F.motion?speedSection(F.motion[k],q.ends):''
 }
 $('#clock-origin').onchange=paint
 $('#clock-compare').onchange=paint
 paint()
}

