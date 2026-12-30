// Estimates in the panorama and the original event timestamps have separate denominators.
const wideGeometry={flat4:'앱 · 모서리 4점',flat6:'앱 · 6점',flat16:'앱 · 16점',plane:'평면 근사 · 16점',spline:'곡면 보간 · 16점',angular:'각도 모형 · 16점',cylinder:'원통형 화면 · 16점'}
const wideSourceNames={standard:'앱 · 표준 6Hz',detail:'앱 · 정밀 10Hz',whole:'한 화면 · 6Hz',tiles:'나눈 화면 · 6Hz'}
const wideDataState=r=>r.pilot?'개발 사례':stadiumPop[r.split]
const widePairName=r=>r.markers?(r.actions?'두 자료':'기준점만'):r.actions?'사건만':'미확보'
const widePlaceLabel=s=>s?(s.half===2?'후반 ':'전반 ')+clock(s.second):'보류'
const metresForLink=v=>Number.isFinite(v)?fmt(v,2)+'m':'—'

function linkSection(data){
 const d=data.games
 return cards(
  stat('기준 영상',num(data.clips)+'개','SoccerTrack v2 · 경기당 약 4분'),
  stat('보정점 파일',num(data.landmarks)+'개','소스 파일과 지문이 같은 경기'),
  stat('선수 사건표',num(data.eventTables)+'개','기준점과 함께 확보 '+num(data.eligible)+'경기'),
  stat('시각을 뒷받침한 경기',box(data.proven,data.eligible),'후보 간 차이가 충분했던 '+num(data.clear)+'경기 중')
 )+note('선수·공 검출과 별개로, 기록 시각과 화면이 맞는지 살핍니다. 118576 경기는 방법을 정하는 데 쓴 탐색 사례입니다. 읽지 못한 경기의 성과를 0으로 계산하거나 전 경기로 확대하지 않습니다.',true)+
 `<div id="link-controls" class="toolbar">${select('link-input','원경기',d.map(q=>[q.key,q.key+' · '+wideDataState(q)+' · '+widePairName(q)]),'118576',true)}</div>
 <div class="controls" role="group" aria-label="발췌본 검사"><button data-link-mode="time">시각 확인</button>
 <button data-link-mode="pitch">보정점 오차</button><button data-link-mode="person">선수 연결</button>
 <button data-link-mode="table">자료 범위</button></div><div class="stack" id="link-result"></div>`
}
function markerGraphic(p,k){
 const q=p.results[k],used=k.startsWith('flat')?Number(k.slice(4)):16
 const place=([x,y],i)=>{
  const u=q.example[i],base=`<circle cx="${x}" cy="${y}" r=".58" fill="white"/>`
  if(!u)return base
  const dist=Math.hypot(x-u[0],y-u[1]),color=dist<=1?'#4ff0c0':dist<=3?'#ffd780':'#ff8471'
  return `<g data-link-error="${i}"><title>${i+1}번 지점 · ${metresForLink(dist)}</title>
   <path d="M${x} ${y}L${u[0]} ${u[1]}" stroke-width=".32" stroke="${color}" opacity=".82"/>
   ${base}<circle cx="${u[0]}" cy="${u[1]}" r=".81" stroke="${color}" stroke-width=".32" fill="none"/></g>`
 }
 const anchors=p.labels.slice(0,used).map(([x,y])=>`<rect x="${x-.59}" y="${y-.59}" width="1.18" height="1.18" rx=".1" fill="#8fc5ff"/>`).join('')
 return `<figure><div class="pitch"><svg role="img" viewBox="-6 -5 117 78" aria-label="${wideGeometry[k]} · ${num(q.answered)}곳 응답, 3m 이내 ${num(q.withinThree)}곳">
 ${lines}${anchors}${p.test.map(place).join('')}</svg></div><figcaption>${wideGeometry[k]} · ${q.answered?'중앙값 '+metresForLink(q.median)+' · 3m 이내 '+box(q.withinThree,q.n):'보정 보류'}</figcaption></figure>`
}
function markerDetails(p){
 if(!p)return note('이 경기의 보정점은 확보하지 못했습니다.')
 return panel('모서리만으로 넓은 화면을 펼치면',
   `<div class="toolbar">${select('link-model','오른쪽 비교 방식',Object.entries(wideGeometry),'cylinder',true)}</div>
    <div id="link-diagram" class="grid"></div>`+
   note('파란 사각형은 보정에 쓴 점, 흰 점은 따로 남겨 둔 위치입니다. 고리 색은 1m 이내 청록, 3m 이내 노랑, 더 먼 곳은 주황입니다. 크게 벗어난 고리는 화면 밖에 있어도 집계합니다.'),
   '보정점 '+num(p.total)+'개 중 최대 16개로 맞춘 뒤, 나머지 '+num(p.test.length)+'개만 채점합니다. 양쪽은 같은 경기와 같은 평가 지점입니다.')+
   panel('장면 전체의 좌표 오차',table('같은 기준점으로 보정 점검',['방법','확인점','응답','1m 이내','3m 이내','중앙값','상위 10% 경계'],Object.entries(wideGeometry).map(([k,v])=>{
    const q=p.results[k]
    return [v,num(q.n),num(q.answered),countpct(q.withinOne,q.n),countpct(q.withinThree,q.n),metresForLink(q.median),metresForLink(q.p90)]
   })),'앱의 수동 보정이 유효하지 않으면 보류합니다. 나머지는 검사 전용 계산입니다. 확인점은 구장에 표시한 지점이며 실제 선수 발 위치의 오차는 별도입니다.')
}

function linkClock(r){
 const x=r.alignment
 const begin=r.halves?panel('행동 기록과 선수 사건표의 시계',table('전후반 기록 시각',['구간','행동 기록','선수 사건','차이','일대일 일치','연결 근거','표기 선수','같은 선수'],Object.entries(r.halves).map(([k,v])=>
  [k==='1'?'전반':'후반',num(v.bas),num(v.nodes),v.lag===null?'—':fmt(v.lag)+'ms',countpct(v.linked,v.bas),v.ok?'충분':'보류',num(v.actors),num(v.commonActors)])),
  '행동 자료에서 선수 번호가 있고 OUT이 아닌 항목만 씁니다. 같은 선수·같은 시각의 한 사건을 두 번 쓰지 않습니다. 차이는 선수 사건표에서 행동 기록을 뺀 값입니다.'):note('선수 사건표가 없는 경기입니다.')
 if(!x)return begin+note('기준점과 사건표를 모두 확보한 경기에서만 영상 시작 시각을 추정합니다.')
 if(!x.best)return begin+note('충분한 근거를 갖춘 후보 시각을 찾지 못했습니다.')
 const q=x.checked,l=x.passes
 const z=cards(stat('가장 가까운 시작',widePlaceLabel(x.best),num(x.tested)+'개 시각 비교 · 1초 단위'),
  stat('정렬 점수',fmt(x.best.score,3),'다른 후보 '+fmt(x.alt?.score,3)+' · '+widePlaceLabel(x.alt)),
  stat('숨긴 지점의 3m 안',box(q.withinThree,q.n),'아무 선수나 허용 · '+share(q.withinThree,q.n)),
  stat('근거가 충분한가',x.reliable?'시간대 지지':'보류',x.clear?'시간대 차이와 별도 지점 검사':'시간대가 분명히 분리되지 않음'))
 return z+note('패스 성공·수신과 같은 시각의 행동을 전부 숨겼습니다. 다른 행동 '+num(x.best.samples)+'건으로 시각을 고르고, 가려 둔 패스와 수신 '+num(q.n)+'곳을 따로 검사했습니다. 누구든 가깝다면 포함하므로 패스를 주고받은 선수를 알아냈다고 말할 수 없습니다.')+
  panel('시각을 일부러 어긋나게 하면',table('공동 시각에서 가까운 선수',['이동','비교 위치','원래 3m 안','이동 후 3m 안','원래 중앙값','이동 후 중앙값','같은 최근접 번호'],x.comparisons.map(v=>[
   (v.delta>0?'+':'')+num(v.delta)+'초',num(v.before.n),num(v.before.withinThree),num(v.after.withinThree),metresForLink(v.before.median),metresForLink(v.after.median),num(v.same)
  ])),'두 시간대 모두 영상 안에 있는 사건만 봅니다. 크게 어긋난 시각과 구별되더라도 한 프레임 단위로 맞았다고 볼 수 없습니다.')+
  panel('성공·수신이 한 쌍인 패스',runStages([
    ['두 기록이 발췌 구간에 있음',l.both],['양끝 모두 3m 안',l.near],['양끝의 가장 가까운 선수가 다름',l.distinct,'cool'],['양쪽 모두 다음 선수보다 1m 이상 가까움',l.clear,'cool']
  ],l.both),'같은 팀·수신자·목적지 기록과 시각 순서로 연결합니다. 같은 선수에게 공이 되돌아간 경우는 제외합니다.')+
  begin+details('시작 시각을 채택한 기준','<p>기준점 전체를 쓴 곡면 보간으로 선수 상자의 아래쪽 가운데를 경기장에 놓습니다. 패스를 뺀 20개 이상의 행동 위치와 가장 가까운 상자 위치로 점수를 냅니다. 점수 0.40 이상이고 ±10초를 제외한 다음 후보보다 0.10 이상 높아야 합니다. 별도로 숨긴 패스·수신 10개 이상에서 최소 60%가 3m 이내일 때만 지지합니다.</p>')
}


function linkPeople(r){
 const x=r.actors
 if(!x)return note('근거가 충분한 시작 시각을 찾지 못했거나, 두 파일을 모두 확보하지 못한 경기입니다. 선수 연결은 보류했습니다.')
 const l=x.learn,z=x.rows,p=x.pairs,c=x.alternative
 const rates=(title,v,n)=>panel(title,runStages([
   ['아무 선수든 3m 이내',v.any],['선수 연결 가설이 있음',v.known,'cool'],
   ['가설 속 선수가 3m 이내',v.near],['가설 속 선수가 가장 가까우며 3m 이내',v.closest,'cool']
 ],n),'전체 '+num(n)+'건이 분모입니다. 첫 두 줄은 서로 다른 조건입니다.')
 let content=cards(stat('연결 가능한 번호',box(l.placed,l.seen),'2번 이상 관측 '+num(l.repeated)+'명 · 중복 보류 '+num(l.collision)+'명'),
  stat('공을 주고받은 위치',num(x.n)+'곳',num(x.actors)+'명이 관여한 '+num(x.passes)+'개 완전한 패스와 경계 사건'),
  stat('번호 가설까지 3m 이내',box(z.near,x.n),'가설이 있는 위치만 '+box(z.near,z.known)),
  stat('패스 양끝에서 일치',box(p.near,x.passes),'아무 선수든 허용하면 '+box(p.any,x.passes)))+
  note('가린 패스·수신 시각을 전부 제외하고, 다른 행동에서 반복해서 가까웠던 선수 번호를 먼저 골랐습니다. 위치로 세운 가설이라 실제 선수의 신원, 등번호, 패스 성공 여부를 확정할 수 없습니다. 두 끝이 같은 화면 구간에 들어오는 경우에만 패스 한 건으로 비교합니다.',true)+
  `<div class="grid">${rates('한 지점씩 비교',z,x.n)}${rates('같은 패스의 양쪽 모두 필요',p,x.passes)}</div>`+
  panel('번호나 시각을 바꾸면',table('같은 위치에서 해당 선수의 시간 변경',['시계 이동','양쪽 모두 관측','원래 3m 이내','바꾼 시간에 3m 이내'],
   x.controls.map(v=>[(v.delta>0?'+':'')+num(v.delta)+'초',num(v.n),num(v.before),num(v.after)]))+
   note('번호 가설을 다른 21명으로 각각 바꿨을 때 3m 이내인 비교는 '+countpct(c.near,c.cases)+'입니다. 같은 사건을 여러 번 사용하므로 별도 사건으로 더하지 않습니다.'),
   '2회 이상 나온 사람에게만 가장 잘 들어맞는 추적 번호를 연결합니다. 두 사람이 같은 번호를 가리키면 둘 다 보류합니다.')
 if(!r.video)return content+note('같은 시각의 영상 속 선수 검출과 연결하는 검사는 진행 중입니다.')
 const detector=(label,unit,n)=>panel(label,table(label,['화면 처리','시각 일치','아무 검출 3m 이내','번호 가설','해당 상자 검출','해당 선수 3m 이내','참조 위치도 일치'],
   Object.entries(r.video).map(([k,v])=>{
     const s=v[unit]
     return [wideSourceNames[k],box(s.time,n),num(s.any),num(s.assigned),num(s.box),num(s.player),countpct(s.consistent,n)]
   })),'아무 검출과 번호 가설은 독립된 조건입니다. 마지막 열은 해당 상자를 잡았고, 원본 상자와 검출 상자의 아래쪽 중심이 각각 사건 위치에서 3m 이내인 경우입니다.')
 content+=detector('화면에서 일치한 패스·수신 지점','rows',x.n)+detector('두 위치가 모두 일치한 패스','pairs',x.passes)+
  details('영상에 선수 후보가 얼마나 많았나',table('영상에 잡힌 사람 수',['방법','원본 프레임','검출 상자','주석 상자와 일치','화면당 검출'],Object.entries(r.video).map(([k,v])=>[
   wideSourceNames[k],num(v.frames),num(v.observations),num(v.matches),fmt(ratio(v.observations,v.frames),1)
  ]))+
   note('사건과 가장 가까운 판독 결과를 쓰되 원본 25Hz에서 3프레임까지만 허용했습니다. 상자는 겹침 비율 0.5 이상에서 일대일로 연결합니다. 모든 방식에 같은 외부 보정점을 제공했으므로 앱의 자동 보정 정확도와 구분합니다.'))
 return content
}

function linkFiles(d){
 return panel('확보한 파일과 검증 범위',table('10경기 자료 가용성',['경기','구분','추가 자료','성공과 수신 연결','유력 시점','분리 충분','별도 기록이 지지'],d.games.map(q=>{
  const r=q.receivers,a=q.alignment
  return [esc(q.key),wideDataState(q),widePairName(q),r?box(r.paired,r.reference):'—',
   a?widePlaceLabel(a.best):'—',a?yn(a.clear,'통과','보류'):'—',a?yn(a.reliable,'지지','보류'):'—']
 })),'10경기 모두 영상·선수 상자·행동 자료가 있습니다. 이 검사의 추가 자료는 경기장 기준점과 선수별 사건표입니다. 배포본과 파일 지문이 동일한 경기만 연결합니다.')+
  note('발췌본과 원경기 전체는 시간 기준이 다릅니다. 선수 이름·등번호·원본 영상·사건표는 보고서에 포함하지 않습니다.')+
  `<p class="small">Scott, Uchida, Kuroda, Kim, Fujii · ${labelSource('https://atomscott.github.io/SoccerTrack-v2/','SoccerTrack v2')} · ${labelSource('https://creativecommons.org/licenses/by/4.0/','CC BY 4.0')} · 경기장 위치 추정과 검증 수치는 별도 계산</p>`
}

function bindLinkStudy(d,params){
 const selection=$('#link-input'),tools=$('#link-controls'),body=$('#link-result')
 const buttons=$$('[data-link-mode]')
 let view=buttons.find(q=>q.dataset.linkMode===params.get('mode'))?.dataset.linkMode||'time'
 let model=Object.hasOwn(wideGeometry,params.get('model'))?params.get('model'):'cylinder'
 if(d.games.some(q=>q.key===params.get('key')))selection.value=params.get('key')
 function show(){
  for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.linkMode===view))
  tools.hidden=view==='table'
  const r=d.games.find(x=>x.key===selection.value)
  body.innerHTML=view==='time'?linkClock(r):view==='person'?linkPeople(r):view==='table'?linkFiles(d):markerDetails(r.projection)
  if(view==='pitch'&&r.projection){
   const el=$('#link-model')
   el.value=model
   const paint=()=>{$('#link-diagram').innerHTML=markerGraphic(r.projection,'flat4')+markerGraphic(r.projection,model)}
   el.onchange=()=>{model=el.value;paint()}
   paint()
  }
 }
 selection.onchange=show
 for(const b of buttons)b.onclick=()=>{view=b.dataset.linkMode;show()}
 show()
}

