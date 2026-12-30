
const bbNumber=box
const bbNotice=d=>`<p class="small">${esc(d.notice)} ${labelSource('https://www.retrosheet.org/downloads/csvdownloads.html','경기 기록 원본')}</p>`
const bbKeys={all:'전체 10시즌',design:'설계한 2시즌',other:'추가 8시즌'}
const bbYear=key=>bbKeys[key]||key+'년'
const bbIn=(key,y)=>key==='all'||(key==='design'?[2017,2021].includes(y):key==='other'?![2017,2021].includes(y):String(y)===key)
const bbRoute={ok:'통과',count:'볼·스트라이크',range:'아웃 범위',placed:'승부치기 주자',first:'홈 선공',symbols:'플레이 순번·기호',lineup:'타순'}
const bbHalf=r=>r.inning+'회'+(r.half?'말':'초')
const bbState={same:'일치',wrong:'오답',held:'보류'}
const bbModes={turn:'타석 단위',joined:'사건별로 나눠 합산',partial:'교체·중간 득점 반영',left:'잔루 명단 추가'}
const bbTopics={credit:'득점자와 타점',runners:'주자 교체 복기',force:'만루 홈 승부',scores:'승패와 이닝',players:'선수별 항목',hold:'보류 경기',pair:'투구 전 상황 대조',original:'원자료 예외'}
const bbFields={slot:'타순',pa:'타석',ab:'타수',hits:'안타',d:'2루타',t:'3루타',hr:'홈런',bbh:'볼넷·사구',so:'삼진',runs:'득점 / 실점',rbi:'타점',sb:'도루',cs:'도루 실패',bf:'상대 타자',outs:'아웃'}
function bbGo(control,key){
 if([...control.options].some(o=>o.value===String(key)))control.value=String(key)
}
function bbCredit(d,s){
 const a=s.results.turn,b=s.results.partial
 const years=d.seasons.filter(r=>/^\d+$/.test(r.label)&&bbIn(s.label,+r.label))
 const basis=s.label==='other'?'설계에 사용하지 않은 8시즌':s.label==='design'?'2017년과 2021년':bbYear(s.label)
 return cards(stat('득점이 난 타석',num(a.groups),num(s.accepted)+'경기 · '+num(a.scored)+'득점'),
  stat('득점자 오답',num(a.wrong)+' → '+num(b.wrong),num(s.fixed)+'건 바로잡음 · 새 오답 '+num(s.newErrors)+'건',b.wrong?'warn':''),
  stat('판정 보류',num(a.held)+' → '+num(b.held),'한 명이라도 불명확한 타석','warn'),
  stat('타점 오답',num(a.rbiWrong)+' → '+num(b.rbiWrong),box(b.rbiKnown,b.groups)+'건 판정'))+
  panel(basis+' · 타석이 끝날 때 누가 득점했나',
   table('주자 정보 범위별 득점자·타점 비교',['주자 정보','전원 일치','오답','보류','교체 때 일치','중간 득점 때 일치','타점 일치','타점 오답','타점 보류'],
     Object.entries(bbModes).map(([k,title])=>{
       const p=s.results[k]
       return [title,num(p.same),num(p.wrong),num(p.held),box(p.switchRight,p.switch),box(p.midRight,p.mid),num(p.rbiSame),num(p.rbiWrong),num(p.groups-p.rbiKnown)]
     }))+
   `<p>같은 타석 중에 대주자가 들어오거나 폭투 등으로 먼저 득점할 수 있습니다. 그때마다 남은 주자를 다시 확인한 뒤 타석 한 건으로 묶었습니다. 타점은 마지막 사건에서 일어난 득점에 한해 계산했습니다.</p>`+
   note('점수 변화와 베이스별 선수 ID를 제공한 시험입니다. 공식 판단이 필요한 타점과 확인할 수 없는 주자는 보류했습니다. 영상에서 이름을 읽는 능력은 별도 과제입니다.',true)+
   `<div class="controls">${go('baseball?view=book&topic=runners','주자가 바뀐 장면')+go('baseball?view=book&topic=force','남은 오답의 원인')}</div>`,
   '설계에 사용한 두 시즌은 2017·2021년입니다. 이후 방법을 고정하고 나머지 여덟 시즌을 대조했습니다.')+
  panel('시즌별 득점자 오답과 보류',
   table('시즌별 득점자 대조',['시즌','경기 통과','득점 타석','오답 전','후','보류 전','후','타점 오답 전','후'],
    years.map(q=>{const x=q.results.turn,y=q.results.partial;return [q.label+(bbIn('design',+q.label)?' · 설계':''),box(q.accepted,q.games),num(x.groups),num(x.wrong),num(y.wrong),num(x.held),num(y.held),num(x.rbiWrong),num(y.rbiWrong)]})),
   '타석을 완료하지 못하고 이닝이 끝난 사건도 포함합니다. 한 타석에서 여러 명이 홈을 밟으면 모두 맞아야 일치입니다.')
}
function bbDiamond(before,focus,heading,batter){
 const xy=[[193,111],[128,46],[63,111],[128,176]]
 const runner=(k,j)=>{
  const [x,y]=xy[j],hot=focus.includes(j+1)
  const title=(j===3?'타자':(j+1)+'루')+' '+(k?'선수 '+k:'비어 있음')
  return `<g transform="translate(${x} ${y})"><title>${title}</title>
  <rect x="-9" y="-9" width="18" height="18" transform="rotate(45)" fill="#fff8d1"/>
  ${k?`<circle r="17" fill="${hot?'#f9be5d':'#97e9dd'}" stroke="#082032" stroke-width="2"/><text y="5" fill="#102736" font-size="15" font-weight="800">${k}</text>`:''}
  <text y="${j===1?-25:32}" font-size="12" fill="#f4fff7">${j===3?'홈':(j+1)+'루'}${hot?' ★':''}</text></g>`
 }
 const msg=before.map((x,i)=>(i+1)+'루 '+(x?'선수 '+x:'비어 있음')).join(', ')+(batter?', 타자 '+batter:'')
 return `<div class="bb-field"><strong>${esc(heading)}</strong><svg viewBox="0 0 256 224" role="img" aria-label="${esc(heading+' · '+msg)}" xmlns="http://www.w3.org/2000/svg" text-anchor="middle">
 <rect width="256" height="224" rx="14" fill="#0d4137"/><path d="M4 52Q128 -42 252 52L128 176Z" fill="#145743"/>
 <path d="M48 111L128 31 208 111 128 191Z" fill="#a37446"/><path d="M80 111L128 63 176 111 128 159Z" fill="#226a52"/>
 <path d="M7 55L128 176 249 55M63 111L128 46 193 111" stroke="#fce8c8" stroke-width="1.5" fill="none"/>
 <circle cx="128" cy="111" r="13" fill="#b88452"/><path d="M122 111h12" stroke="#f6dfb2" stroke-width="3"/>
 ${[...before,batter].map(runner).join('')}</svg><span class="small">${esc(msg)}</span></div>`
}
function bbCalls(x){
 const ids=q=>q.ids===null?'보류':q.ids.map(i=>'선수 '+i).join(' · ')||'없음'
 return table('득점자와 타점 판정',['방법','득점자','판정','타점','판정'],
  [['타석 단위',x.original,x.old,x.rbiBefore],['교체·중간 득점 반영',x.trial,x.new,x.rbiAfter],['기록표',x.reference]].map(([k,q,a,b])=>
   [k,ids(q),bbState[a],q.rbi??'보류',bbState[b]]))
}
function bbReplay(x,at,interactive=true){
 const r=x.moves[at],n=x.moves.length
 const swaps=r.swaps.map(k=>k+'루 '+x.moves[at-1].after[k-1]+'번 → '+r.before[k-1]+'번')
 const turn=x.start+at
 const label=swaps.length?'선수 교체 · '+swaps.join(' / '):'선수 교체 없음'
 const advance=interactive?`<div class="controls"><button data-bb-step="-1" ${at===0?'disabled':''}>← 이전</button>
 ${x.moves.map((z,i)=>`<button data-bb-at="${i}" aria-pressed="${at===i}">${i+1}단계${z.swaps.length?' · 교체':''}${z.added?' · 득점':''}</button>`).join('')}
 <button data-bb-step="1" ${at===n-1?'disabled':''}>다음 →</button></div>`:''
 return panel(esc(x.game)+' · '+bbHalf(x)+' · '+(at+1)+' / '+n+'단계',
  advance+
  `<div class="line">${badge('사건 '+turn)}${badge(at===0?'타석 시작':label,swaps.length?'warn':'')}${badge(r.pitches+'구 · '+r.outs+'아웃 추가 · '+r.added+'득점')}</div>`+
  `<div class="bb-two">${bbDiamond(r.before,r.swaps,'직전 · 타자 '+r.batting+'번',r.batting)}${bbDiamond(r.after,[],r.closed?'직후 · 이닝 종료':'직후 · 기록상 배치',0)}</div>`+
  `<p>숫자는 한 타석 안에서만 쓰는 선수 번호입니다. 색과 별표는 같은 베이스에서 사람이 바뀐 순간을 표시합니다. 마지막 장면의 빈 베이스에는 잔루 처리도 포함될 수 있습니다.</p>`,
  '실제 플레이 순서와 주자 기록을 그렸습니다. 두 장면 사이의 이동 경로는 알 수 없습니다.')+
  panel('이 타석의 최종 판정',bbCalls(x))
}
function bbForce(d){
 const all=d.post.series, x=d.post.cases[0],b=all.filter(k=>k.mode==='specific')
 const names={partial:'교체·중간 득점 반영',broad:'수비 아웃 일괄 보류',cautious:'포스 아웃만 보류',specific:'아웃 주자 확인'}
 return note(`<strong>사후 시험</strong> · ${labelSource('https://www.mlb.com/astros/news/nationals-astros-first-base-walk-off-interference-call','휴스턴 경기')}의 오답을 본 뒤 설계했습니다. 선수 번호는 복기용입니다. 3루 주자가 홈에서 아웃된 뒤 송구 실책으로 원래 2루에 있던 선수가 득점했습니다.`,true)+
  bbReplay(x,0,false)+panel('아웃된 주자를 확인하면 얼마나 달라질까',
   table('포스 아웃 처리법',['방법','정답','오답','보류','보류 → 정답','오답 → 정답','정답 상실'],
    Object.entries(names).map(([id,label])=>[label,...['same','wrong','held','recovered','fixed','lost'].map(k=>num(sum(all.filter(v=>v.mode===id),k)))]))+
   `<p>${num(sum(b,'groups'))}개 타석 중 ${num(sum(b,'tagged'))}개에 강제 진루 도중 아웃된 선수의 출발 루가 명시돼 있었습니다. 이 주자를 후보에서 제외하고 득점 순서를 다시 계산했습니다. 득점자란과 잔루 명단은 사용하지 않았습니다.</p>`+
   note('한 명의 아웃과 득점이 함께 생긴 수비 아웃을 전부 보류하면 맞았던 결과도 사라집니다. 영상에서 누구를 어느 루에서 잡았는지가 불분명할 때는 선수 귀속만 보류하고 팀 점수는 별도로 남기는 편이 안전합니다.'),
   '2016–2025년 · 자료의 수비 기호를 사용해 관측 정보의 가치를 비교한 실험입니다.')
}
function bbScores(d,s){
 const annual=d.seasons.filter(q=>/^\d+$/.test(q.label)&&bbIn(s.label,+q.label))
 return cards(stat('등록 경기',num(s.games),num(s.checked)+'경기 원자료 검산'),
  stat('두 입력 모두 통과',num(s.accepted),num(s.games-s.accepted)+'경기 보류','warn'),
  stat('공통 경기의 실제 투구',num(s.loaded),num(s.pitches)+'구 중'),
  stat('팀 성적 항목 일치',num(s.teamChecks-s.teamWrong),num(s.teamChecks)+'개 대조'))+
  panel('기록을 읽은 경로별 결과',
   table('점수와 승자 대조',['자료','통과 경기','점수 일치','승자 일치','이닝 일치','투구 수 일치'],
    [['플레이를 다시 합산',bbNumber(s.checked,s.games),num(s.score),num(s.winner),num(s.line),'기준'],
    ...['turn','play'].map(k=>[k==='turn'?'앱 · 타석 단위':'앱 · 사건 단위',bbNumber(s[k+'Pass'],s.games),...['Score','Winner','Line','Pitches'].map(t=>num(s[k+t]))])])+
   table('경기 합산과 변환 결과',['시즌','등록','원자료 검산','타석 단위','사건 단위','공통','7이닝','홈 선공','재개','연장'],
    annual.map(q=>[q.label,...['games','checked','turnPass','playPass','accepted','seven','first','staged','extra'].map(k=>num(q[k]))]))+
   `<p>원자료의 ${num(s.pa)}타석과 미완료 사건을 포함해 ${num(s.turns)}개 묶음을 확인했습니다. 같은 자료원의 경기·팀·선수 표와 플레이별 합계를 교차 점검했습니다. 앱에는 변환기를 거쳐 주자와 타자, 점수, 투구 상태를 제공했습니다.</p>`+
   go('baseball?view=book&topic=original','승패와 이닝 예외')+go('baseball?view=book&topic=hold','보류 경기 찾기'),
   '이닝은 양 팀의 이닝별 득점과 공격한 이닝 수가 모두 같아야 합니다. 승자 칸이 비어 있으면 승자 일치에 포함하지 않았습니다.')
}
function bbOriginal(d){
 const u=d.post.repeats[0], v=d.post.finales[0],a=d.main.audit
 const links=[
  ['PIT201609290','2016 피츠버그','1대1 우천 무승부','https://www.mlb.com/news/cubs-pirates-game-suspended-ends-in-tie-c204121484'],
  ['NLS202507150','2025 올스타전','9회까지 6대6 · 홈런 대결로 NL 승리','https://www.mlb.com/redsox/news/nl-wins-2025-mlb-all-star-game-decided-by-derby-like-swing-off'],
  [v.game,'2019 애틀랜타','8회까지 경기 · 9회 초 플레이 없음','https://www.mlb.com/news/chris-archer-struggles-with-homers-vs-braves'],
  [u.game,'2019 에인절스','같은 순번 90개 두 묶음','https://www.mlb.com/amp/news/rangers-use-early-homers-to-spoil-angels-opener.html'],
  ['CIN201907040','2019 신시내티','타석은 통과 · 사건 단위 타순 보류','https://www.mlb.com/gameday/brewers-vs-reds/2019/07/04/565262']]
 return panel('정규 이닝과 경기 결과가 갈린 경우',
  table('경기별 예외와 확인 근거',['경기 ID','공식 기록·기사','관측된 차이'],links.map(([id,label,msg,u])=>[esc(id),labelSource(u,label),msg]))+
  `<p>동점으로 끝난 ${num(d.post.ties.length)}경기의 자료에는 승자 칸이 비었습니다. 별도 대결 결과까지 발표하려면 경기 종료 방식을 확인해야 합니다.</p>
   <p>애틀랜타 경기에서는 마지막 무투구·무아웃·무득점 행을 빼야 이닝 수까지 일치합니다. 신시내티 경기에서는 8회 초 타석 종료 뒤 같은 타순으로 ‘플레이 없음’ 행이 한 번 더 나옵니다.</p>
   <p>에인절스 경기의 ${num(u.rows)}개 행을 ${num(u.per)}개씩 비교했습니다. 서로 다른 열 값은 ${u.fields}개였습니다. 양쪽을 따로 읽으면 각각 ${num(u.pitches)}구로 점수·승자·이닝과 득점자 대조 결과까지 같습니다. 시즌 합산에는 보류로 남겼습니다.</p>`,
  '2016–2025년 전체를 살핀 뒤 원자료와 MLB가 공개한 기록을 대조한 사례입니다.')+
  panel('베이스가 차 있어도 같은 사람은 아닐 수 있습니다',
   cards(stat('이어진 장면',num(a.connected),'2017·2021년'),stat('점유 유지 · 선수 교체',num(a.swaps),'같은 루에 다른 선수'),
    stat('점유가 달라짐',num(a.occupancy),'연장 주자 배치 등'),stat('인원 합이 다른 행',num(a.notBalanced),'잔루와 아웃 확인','warn'))+
    go('baseball?view=book&topic=runners','주자 변화 보기'))
}
function bbHold(d,s){
 const items=d.pending.filter(row=>bbIn(s.label,row.year))
 const how=k=>bbRoute[k]||'미진입'
 return panel(bbYear(s.label)+' · 두 경로 동시 비교를 보류한 '+num(items.length)+'경기',
  `<div class="line">${Object.entries(s.counts).filter(([k])=>k!=='ok').map(([k,n])=>badge(how(k)+' '+num(n),'warn')).join('')}</div>`+
  table('제외 경기와 단계',['경기 ID','자료 행','타석 입력','사건 입력','대표 사유','특수 조건'],
    items.map(r=>[esc(r.gid),num(r.rows),how(r.turn),how(r.play),how(r.state),[r.first?'홈 선공':'',r.seven?'7이닝':'',r.staged?'재개':'',r.extra?'연장':''].filter(Boolean).join(' · ')||'—'])),
   '파일 형식과 리그 규칙이 다르면 연결기나 실제 앱 검사가 보류합니다. 두 입력 중 한쪽만 성공했을 때도 득점자 대조에서 보류했습니다.')
}
function bbPlayers(d,s){
 const metrics=[['official','플레이 합산'],['turnPlayers','앱 · 타석'],['playPlayers','앱 · 사건']]
 const role={b:'타자',p:'투수'}
 return panel(bbYear(s.label)+' · 선수와 성적 연결',
 table('경로별 경기 단위 선수 비교',['자료','선수','연결 / 대상','전 항목 일치','비교한 칸','오답','보류','선수 누락 칸'],
 metrics.flatMap(([k,title])=>Object.entries(role).map(([p,label])=>{
   const v=s[k],f=field=>v[p+'_'+field]
   return [title,label,bbNumber(f('linked'),f('target')),num(f('exact')),bbNumber(f('known'),f('total')),num(f('wrong')),num(f('held')),num(f('absent'))]
 })))+
 note('한 선수의 한 경기 기록을 한 건으로 셉니다. 타자는 타석·득점·도루·도루 실패 중 한 가지 이상이 있어야 하고 투수는 명단 전체가 대상입니다. 선수 누락은 연결되지 않은 기록의 모든 대상 칸을 센 값입니다.')+
 `<p>원자료는 타자 12항목, 투수 9항목입니다. 앱은 타순을 포함한 타자 8항목, 실점을 제외한 투수 6항목입니다. 경로별 통과 경기와 항목 수가 달라 완전 일치 건수만으로 순위를 매길 수 없습니다.</p>`,
 '공식 판단이 필요한 타점 등의 미정 값은 보류입니다. 미정 값을 0으로 바꾸지 않았습니다.')+
 panel('설계한 두 시즌의 세부 항목',details('2017·2021년 선수별 항목 대조',
  table('세부 성적 항목',['연도','자료','선수','항목','일치 / 전체','오답','보류','누락','0이 아닌 기준 중 일치'],
    d.fields.map(x=>[x.year,({ledger:'플레이',turn:'타석',play:'사건'})[x.track],x.role==='batters'?'타자':'투수',bbFields[x.field],bbNumber(x.correct,x.total),num(x.wrong),num(x.held),num(x.absent),bbNumber(x.confirmed,x.relevant)]))))
}


function bbPair(d){
 const all=d.tally[0],q=d.local
 const labels={all:'전체',occupied:'주자 있음',clear:'주자 없음',late:'7회 이후',extra:'연장'}
 return cards(stat('탬파베이 홈 경기',num(q.matches),'2021년 · 더블헤더 '+num(q.double)+'경기 포함'),
  stat('점수 일치',bbNumber(q.score,q.matches),'승자 '+num(q.winner)+'경기 일치'),
  stat('연결한 투구',bbNumber(all.matched,all.logs),num(all.halves)+'개 초·말'),
  stat('투구 전 상황 일치',bbNumber(all.state,all.stateN),'한 구 옮기면 '+num(all.control)+'구'))+
  panel('투구 직전의 기록이 같은가',
   table('투구별 상태와 대조군',['구간','연결','볼·스트라이크','아웃','점수','주자 배치','상황 전체','한 구 이동','결과 기호'],
   d.tally.map(t=>[labels[t.tag],num(t.matched),...['count','outs','score','bases','state'].map(k=>bbNumber(t[k],t[k+'N'])),bbNumber(t.control,t.rotated),bbNumber(t.symbol,t.symbolN)]))+
   `<p>투구 손은 ${bbNumber(all.hand,all.handN)}구, 알려진 타석 방향은 ${bbNumber(all.bats,all.batsN)}구에서 일치했습니다. 미상 ${num(all.matched-all.batsN)}구는 타석 방향 분모에서 뺐습니다. 7회 이후와 연장 표본은 겹칩니다.</p>`+
   note('두 자료는 같은 경기 기록에서 파생됐을 수 있습니다. 투구 수가 같은 반이닝 안에서 순서대로 짝지었고, 카운트와 결과는 짝짓기에 사용하지 않았습니다. 더블헤더는 MLB 기사를 참고해 경기 번호를 구분했습니다.'),
   'PitcherMotion의 동봉표와 Retrosheet를 대조했습니다. 한 구 이동은 같은 반이닝 안에서 한 칸씩 순환한 비교입니다.')+
  panel('카운트나 결과가 달랐던 투구',
   table('투구 불일치 목록',['경기 ID','초·말','타석','투구','동봉표 B-S','기록표 B-S','동봉표 기호','기록표 기호'],
    d.conflicts.map(t=>[esc(t.game),bbHalf(t),num(t.plate),num(t.pitch),esc(t.prior),esc(t.count),esc(t.companion),esc(t.reference)])),
    'B 볼 · C 지켜본 스트라이크 · S 헛스윙 · F 파울 · X 인플레이')
}
function bbBook(d){
 return bbNotice(d)+`<div class="controls" id="bb-panel">
 ${select('bb-topic','MLB 기록 검증',Object.entries(bbTopics),'credit')}
 ${select('bb-scope','대상 시즌',d.seasons.map(s=>[s.label,bbYear(s.label)]),'other')}
 ${select('bb-case','설계 시즌 사례',d.cases.map((x,i)=>[i+1,(i+1)+' · '+x.game+' · '+bbHalf(x)+(x.changed?' · 주자 교체':'')+(x.middle?' · 도중 득점':'')]),1)}
 <a class="action" id="bb-link" href="#baseball?view=book">현재 조건 링크</a></div>
 <div id="bb-body" class="stack"></div>`
}
function bindBook(d,params){
 const topic=$('#bb-topic'),scope=$('#bb-scope'),caseId=$('#bb-case'),body=$('#bb-body')
 if(params.get('view')==='book'){
  bbGo(topic,params.get('topic'));bbGo(scope,params.get('sample'));bbGo(caseId,params.get('case'))
 }
 let step=Number(params.get('view')==='book'?params.get('step'):0)
 function show(){
  const t=topic.value,slot=scope.value,s=d.seasons.find(q=>q.label===slot)
  const x=d.cases[+caseId.value-1],use=['credit','scores','players','hold'].includes(t)
  if(!Number.isInteger(step)||step<0||step>=x.moves.length)step=0
  const args=new URLSearchParams({view:'book',topic:t})
  if(use)args.set('sample',slot)
  if(t==='runners'){args.set('case',caseId.value);args.set('step',String(step))}
  scope.closest('label').hidden=!use
  caseId.closest('label').hidden=t!=='runners'
  const screens={credit:bbCredit,scores:bbScores,hold:bbHold,force:bbForce,players:bbPlayers,original:bbOriginal,pair:bbPair,
   runners:()=>note('설계용 두 시즌에서 득점자 판정이 바뀌거나 오답이 있었던 '+num(d.cases.length)+'개 타석입니다. 전체 경기 오류율은 득점자와 타점에서 확인하세요.')+bbReplay(x,step)}
  body.innerHTML=screens[t](d,s)
  $('#bb-link').setAttribute('href','#baseball?'+args.toString())
  for(const b of body.querySelectorAll('[data-bb-at],[data-bb-step]'))b.onclick=()=>{
   step=b.dataset.bbAt===undefined?step+Number(b.dataset.bbStep):Number(b.dataset.bbAt)
   show()
   body.querySelector('[data-bb-at="'+step+'"]')?.focus({preventScroll:true})
  }
 }
 caseId.onchange=()=>{step=0;show()}
 scope.onchange=topic.onchange=show
 show()
}

