// Keep known reception clocks, original app emissions and unprompted suggestions apart.
const poViews={story:'선택 장면 재생',times:'수신 전후 후보',angles:'방향 오차',ban:'같은 장면 비교',proposal:'앱의 실제 후보',feed:'연속 제안',source:'관절·좌표 대조'}
const poTitle={'1925299':'브리즈번 · 퍼스','1996435':'시드니 · 애들레이드',both:'두 경기'}
const poWhen={early:'수신 0.6초 전',before:'수신 0.2초 전',receive:'수신',exit:'패스 0.2초 전',send:'패스 출발'}
const poGroup={success:'성공 패스',first:'전반',second:'후반',home:'홈',away:'원정',one:'원터치',many:'원터치 외',defensive:'수비 지역 수신',middle:'중간 지역 수신',attacking:'공격 지역 수신',miss:'실패한 시도',offside:'오프사이드'}
const poCut={all:'전체 기회',withOptions:'어깨와 후보 확인',four:'어깨와 4명 이상 확인'}
const poRank={near:'거리순',angle:'어깨 방향순',body:'거리 + 어깨',safe:'어깨 없으면 거리순',reverse:'거리 + 반대 방향',head:'거리 + 머리',hip:'거리 + 골반',travel:'거리 + 이동'}
const poLive={app:'앱 순서',near:'거리순',body:'거리 + 어깨',gated:'수비 상태 우선',safe:'어깨 없으면 거리순',guard:'수비 우선 · 없으면 앱'}
const poAxis={shoulder:'어깨',hip:'골반',head:'머리',travel:'이동',goal:'공격 방향 고정',back:'어깨 반대'}
const poWays={all:'공통 표본',static:'두 시점의 후보가 같음',changed:'후보가 바뀜',small:'어깨 변화 45° 이하',large:'어깨 변화 45° 초과'}
const poErrors={free:'각 방향을 잴 수 있을 때',motion:'어깨와 이동 둘 다',all:'모든 방향 확인'}
const poMode={'10-seen':'10Hz · 감지','5-seen':'5Hz · 감지','10-all':'10Hz · 추정 포함','5-all':'5Hz · 추정 포함'}
const poState={noRecentOwner:'최근 0.4초 소유 확인 불가',beforePossession:'소유 시작 전',differentOwner:'다른 소유자',empty:'목록이 비어 있음',available:'후보 제시'}
const poWait={always:'모든 목록',once:'선수당 1초 간격',steady:'0.4초 지속 후 1초 간격'}
const poLabel={earned:'몸 방향 결합만 일치',lost:'거리순만 일치',same:'둘 다 일치',neither:'둘 다 놓침'}
const poPart=(a,b)=>num(a)+' / '+num(b)
const poTool=(id,label,items,choice)=>select('po-'+id,label,Object.entries(items),choice??Object.keys(items)[0])
const poGames=[['both','두 경기'],['1996435','시드니 · 애들레이드'],['1925299','브리즈번 · 퍼스']]
const poFirst=(q,n=3)=>n===1?q[2]+q[3]:q[6]+q[7]

function postureView(){
 const matches=F.posture.feed.map(row=>[row.key,row.title])
 return `<div class="controls">
 ${poTool('view','패스 선택 분석',poViews)}
 ${select('po-game','관절 자료',poGames,'both')}
 ${select('po-case','소유 시작 시각',[],'')}
 ${poTool('group','사건 범위',poGroup)}
 ${poTool('when','측정 시점',poWhen,'before')}
 ${poTool('cut','비교 표본',poCut)}
 ${poTool('errors','방향 조건',poErrors,'motion')}
 ${poTool('set','고정 표본',poWays)}
 ${poTool('mode','앱 입력',poMode)}
 ${poTool('lead','마감 시각',{2:'패스 0.2초 전',0:'패스 출발 시각'},'2')}
 ${select('po-series','연속 제안 대상',[['all','20경기'],['both','관절이 있는 두 경기'],['rest','나머지 18경기'],...matches],'all')}
 ${poTool('policy','표시 방법',poWait)}
 <a id="po-anchor" class="action" href="#football?tab=posture">이 비교 열기 ↗</a></div>
 <div id="po-output" class="stack"></div>`+
 details('자료, 시점과 순위 계산',
   `<p>SkillCorner와 PySport가 공개한 2024–25 A리그의 두 경기에서 25Hz 관절 추정과 10Hz 추적을 전후반·선수·프레임으로 맞췄습니다. 브리즈번 경기를 먼저 확인하고 시드니 경기에서 같은 조건을 적용했습니다. 자료가 있는 두 경기에서 한 비교로 다른 대회의 성능을 보장하지 않습니다.</p>
   <p>주 비교는 패스를 받아 이어서 패스에 성공한 경우입니다. 수신 선수와 동작 시각은 알려 준 조건이고 입력에는 공급사 추정이 있을 수 있습니다. ‘연속 제안’에서만 이 시각을 주지 않고 모든 제시를 비교합니다. 실패와 오프사이드에서는 시도한 목표만 확인할 수 있습니다.</p>
   <p>수신 전후 목록에는 해당 순간 경기장 안에서 감지된 3~36m 거리의 동료만 들어갑니다. 결합 방식은 거리(m)에서 몸 방향과 후보 방향의 코사인 유사도에 12를 곱한 값을 뺀 뒤 낮은 순서로 봅니다. 수비 상태 우선은 먼저 앱의 공간, 접근, 밀착, 차단, 미상 순으로 묶습니다. 실제 수신자가 없으면 맞힌 것으로 세지 않습니다.</p>
   <p>마지막 5개 관절 표본 중 맨 끝을 포함해 최소 3개가 유효하고 방향이 안정적일 때만 사용합니다. 어깨·골반의 양 끝 방향을 90도 회전합니다. 귀의 중앙에서 코로 향하는 방향과 0.4초간 0.45m 이상 이동한 방향도 따로 봅니다. 몸 방향은 시선이나 의도를 측정하지 않습니다.</p>`)
}

function poComparison(q,app){
 const base=app?'앱 순서':'거리순'
 const rows=Object.entries(app?poLive:poRank).map(([key,label])=>{
  const a=q.methods[key],t=poFirst(a)
  return [label,num(a[0]),num(a[1]),num(poFirst(a,1)),num(t),share(t,q.n),num(a[7]),num(a[8]),num(a[9])]
 })
 return table('순위를 바꿔 같은 사례끼리 비교',['방식','제시','후보 내 목표','1순위','3위 이내','표본 중','새로 일치','새로 놓침','둘 다 놓침'],rows)+
   `<p>변화는 ${base} 기준으로 상위 세 명을 대조했습니다. 해당 방향이 없어 보류한 건도 선택한 표본에 포함합니다. 실제 대상이 3위 이내에 든 횟수를 봅니다.</p>`
}

function poTimes(pack,s){
 const group=pack.scores[s.game][s.group],now=group.scores[s.when][s.cut],p=now.methods
 const a=poFirst(p.near),b=poFirst(p.body)
 return cards(stat('선택한 표본',poPart(now.n,group.n),poCut[s.cut]),stat('거리순',num(a),share(a,now.n)+' · 상위 세 명'),
   stat('거리 + 어깨',num(b),share(b,now.n)+' · 상위 세 명'),
   stat('변화',num(b-a)+'건',num(p.body[7])+'건 추가 · '+num(p.body[8])+'건 놓침',b<a?'warn':''))+
  panel('공을 받기 전부터 다음 패스까지',
   table('다섯 측정 시점',['시점','표본','어깨 확인','후보 있음','거리순','어깨 결합','결합 비율','결합 + 거리 대체'],Object.entries(poWhen).map(([k,title])=>{
    const v=group.scores[k][s.cut],m=v.methods
    return [k===s.when?badge(title):title,num(v.n),num(v.shoulder),num(v.candidate),num(poFirst(m.near)),num(poFirst(m.body)),share(poFirst(m.body),v.n),num(poFirst(m.safe))]
   }))+
   note('수신 전에는 누가 받아서 언제 다시 패스할지 알려 줬습니다. 원터치라면 패스 0.2초 전이 수신 시각보다 이를 수 있습니다. 시점마다 대상과 후보 수가 달라집니다. '+go('football?tab=posture&view=ban&game='+s.game,'같은 장면만 비교')),
   '성공 패스의 각 시점에서 상위 세 명에 다음 수신자가 포함된 건수입니다. 실패와 오프사이드는 원자료에 적힌 목표 선수를 대조합니다.')+
  panel(poWhen[s.when]+' · '+poGroup[s.group],poComparison(now,false),
    '추정 위치를 쓴 동료는 제외했습니다. 이 비교로 최선의 패스를 판단할 수 없습니다.')
}

function poAngleView(pack,s){
 const event=pack.scores[s.game][s.group],r=event.scores[s.when].angle[s.errors]
 const deg=v=>Number.isFinite(v)?fmt(v,1)+'°':'—'
 const ref=r.shoulder
 return cards(stat('측정 기회',num(event.n),poGroup[s.group]),stat('어깨 방향 확인',num(ref?.[0]??0),poErrors[s.errors]),
  stat('각도 차이 평균',deg(ref?.[1]),'어깨와 실제 패스'),
  stat('45° 이내',share(ref?.[3],ref?.[0]),ref?poPart(ref[3],ref[0]):'표본 없음'))+
 panel(poWhen[s.when]+' · 실제 다음 패스와의 각도 차이',
   table('방향 오차',['방향','비교 가능','평균','중앙값','45° 이내','90° 초과'],
    Object.entries(r).map(([k,a])=>[poAxis[k],num(a[0]),deg(a[1]),deg(a[2]),share(a[3],a[0]),share(a[4],a[0])]))+
   note('어깨와 이동을 함께 확인하려면 직전 0.4초 동안에도 위치가 계속 보여야 합니다. 이 조건에서 정지에 가까운 선수는 빠집니다.'),
   '0°는 같은 방향, 180°는 정반대입니다. 공이 향한 실제 방향을 알 수 있는 성공 패스만 확인합니다.')+
 panel('몸이 향한 쪽은 언제 달라졌나',
  table('시점별 각도 차이',['시점','어깨 측정','어깨','골반','머리','이동','공격 고정'],Object.entries(poWhen).map(([k,v])=>{
    const a=event.scores[k].angle[s.errors]
    return [k===s.when?badge(v):v,num(a.shoulder?.[0]??0),...['shoulder','hip','head','travel','goal'].map(b=>deg(a[b]?.[1]))]
  })),'항목은 각 방향과 다음 패스 방향 간 차이의 평균입니다. 어깨와 이동만 함께 비교하면 골반·머리는 표시하지 않습니다.')
}

function poPaired(pack,s){
 const r=pack.paired[s.game][s.set]
 const labels={nearOld:'수신 전 · 거리순',oldOld:'수신 전 · 당시 몸 방향',oldNew:'수신 전 · 미래 방향 대입',nearNew:'전달 전 · 거리순',newOld:'전달 전 · 수신 전 방향',newNew:'전달 전 · 당시 몸 방향'}
 return cards(stat('고정한 장면',num(r.n),'소유 0.5초 이상'),stat('후보가 그대로',num(r.same),share(r.same,r.n)),
 stat('다음 수신자가 새로 포함',num(r.joined),'이탈 '+num(r.left)+'건'),
 stat('방향 갱신 효과',num(r.refresh[1]-r.refresh[2])+'건','전달 전 위치를 고정한 경우'))+
 panel('같은 선수 위치에서 방향만 바꾸면',
   table('위치와 방향을 구분하는 대조',['위치 · 방향','후보 내 목표','1순위','상위 세 명','표본 중','거리순보다 추가','거리순보다 놓침'],
    Object.entries(labels).map(([k,v])=>{
     const row=r.summary[k],n=row[5]+row[6]
     return [k==='oldNew'?badge(v,'warn'):v,num(row[0]),num(row[1]+row[2]),num(n),share(n,r.n),num(row[6]),num(row[7])]
    }))+
    `<p>전달 전 위치를 그대로 두면, 수신 전 방향과 전달 전 방향 모두 맞힌 장면이 ${num(r.refresh[0])}건입니다. 방향을 갱신하자 ${num(r.refresh[1])}건이 새로 맞고 ${num(r.refresh[2])}건을 놓쳤습니다. 둘 다 놓친 장면은 ${num(r.refresh[3])}건입니다.</p>`+
    note('‘미래 방향 대입’은 수신 전 위치에 나중에 관측한 방향을 넣은 설명용 비교입니다. 실시간 성능에는 포함하지 않습니다. 시점 효과를 확인한 뒤 추가한 분석입니다.',true),
    '패스를 받기 0.2초 전과 패스하기 0.2초 전 모두 어깨와 후보 네 명 이상을 확인한 성공 패스입니다.')
}

function poProposal(pack,s){
 const rows=pack.scores[s.game][s.group],row=rows.scores[s.mode+'-'+s.lead],q=row[s.cut],m=q.methods
 return cards(stat('실제 앱이 제시',poPart(row.all.candidate,rows.n),'소유 확인과 비어 있지 않은 목록'),
   stat('비교 대상',num(q.n),poCut[s.cut]),
   stat('앱의 상위 세 명',num(poFirst(m.app)),share(poFirst(m.app),q.n)),
   stat('거리 + 어깨',num(poFirst(m.body)),share(poFirst(m.body),q.n)))+
  panel('원래 목록에서 순서만 바꾼 결과',poComparison(q,true)+
    note('화면에 제시하지 않은 선수를 추가하지 않았습니다. 어깨 방향은 목록이 나온 그 순간까지만 확인했습니다. 앱의 수비 상태는 패스가 쉬운지 살피는 정보여서 실제 선택 순위와 목표가 다를 수 있습니다.'),
   '패스가 있을 시점을 아는 조건입니다. 실제 시작 시각을 미리 주지 않은 결과는 연속 제안에서 따로 볼 수 있습니다.')+
  panel('표본에서 빠진 이유',bars(Object.entries(poState).map(([k,v])=>[v,ratio(row.states[k]??0,rows.n),poPart(row.states[k]??0,rows.n)])),
   '위에서 고른 사건 범위 전체입니다. 마감 시점에서 0.4초 안의 가장 최근 소유 상태를 확인합니다.')
}


function poContinuous(pack,s){
 const games=pack.feed.filter(g=>s.series==='all'||s.series===g.key||(s.series==='both'&&g.pose)||(s.series==='rest'&&!g.pose))
 const cases=games.map(g=>g.modes[s.mode]),set=cases.map(q=>q.policies[s.policy])
 const add=(rows,fn)=>rows.reduce((a,r)=>a+fn(r),0)
 const base=sum(cases,'successful'),frames=sum(cases,'frames'),n=sum(set,'n'),paired=sum(cases,'adjacent')
 const enabled=games.every(g=>g.pose)
 const methods=enabled?['app','near','safe','guard']:['app','near']
 const labels={app:'앱 순서',near:'거리순',safe:'어깨 결합 · 없으면 거리순',guard:'수비와 어깨 · 없으면 앱'}
 const measure=(k,m)=>add(set,q=>q.methods[k][m])
 const main=measure('app','three'),found=measure('app','any')
 const reasons={outside:'해당 소유가 패스로 끝나지 않거나 구간 밖',early:'출발까지 1초 초과',late:'출발까지 0.2초 미만',unsuccessful:'패스 실패',offside:'오프사이드',successful:'시간 범위의 성공 패스'}
 const first=k=>Array.from({length:9},(_,i)=>add(set,q=>q.methods[k].lead[i]))
 const stable=(m,j)=>add(cases,q=>q.stability[m][j])
 return cards(stat('제시한 목록',num(n),num(games.length)+'경기 · '+poWait[s.policy]),
   stat('앱이 실제 선택과 일치',share(main,n),poPart(main,n)+'개 목록'),
   stat('중복을 뺀 일치',share(found,base),poPart(found,base)+'건의 성공 패스'),
   stat('제시 가능한 목록',share(sum(cases,'seen'),frames),poPart(sum(cases,'seen'),frames)+'개 시점'))+
  panel('패스 시점을 알려 주지 않고 비교',
    table('연속 제안의 일치',['정렬','1순위 일치','상위 세 명','목록 중 일치','고유 패스 1순위','고유 패스 3위 내','패스 중 일치'],methods.map(m=>[
      labels[m],num(measure(m,'one')),num(measure(m,'three')),share(measure(m,'three'),n),num(measure(m,'best')),num(measure(m,'any')),share(measure(m,'any'),base)]))+
    `<p>목록이 나오고 0.2~1초 뒤 같은 소유자가 내준 성공 패스만 인정했습니다. 같은 패스를 여러 번 맞힐 수 있어서 패스당 한 번만 셌을 때도 함께 봅니다. 소유 시작 이전의 제안은 일치로 세지 않습니다.</p>`+
    (enabled?note('두 경기에서만 관절을 확인할 수 있습니다. 이 범위에서 어깨 방향은 '+poPart(sum(set,'angled'),n)+'개 목록에 있었습니다. 후보를 새로 추가하지 않았습니다.'):
      note('관절이 있는 두 경기를 선택하면 어깨를 쓴 대안도 봅니다. '+go('football?tab=posture&view=feed&series=both&mode='+s.mode+'&policy='+s.policy,'두 경기 비교'))),
    '패스를 받은 뒤 다시 준 경우로 한정하지 않았습니다. 이 분석에서 실제 앱은 첫 번째 행입니다.')+
  panel('표시 빈도를 낮추면',
    table('같은 입력에서 표시 방법 비교',['표시 방법','목록 수','목록 일치','일치 비율','고유 패스 일치','패스 중 일치'],
      Object.entries(poWait).map(([k,name])=>{
        const rows=cases.map(q=>q.policies[k]),count=sum(rows,'n'),t=add(rows,q=>q.methods.app.three),u=add(rows,q=>q.methods.app.any)
        return [s.policy===k?badge(name):name,num(count),num(t),share(t,count),num(u),share(u,base)]
      }))+
      note('0.4초 지속은 같은 소유자의 후보 목록이 끊김 없이 남아야 한다는 뜻입니다. 후보 이름까지 같을 필요는 없습니다. 모든 표시 조건은 과거 자료만 읽어 정했습니다.'),
    '앱의 원래 순서를 사용합니다. 1초 간격은 같은 전후반·같은 소유자 기준입니다.')+
  panel('첫 일치가 출발보다 얼마나 빨랐나',
    table('첫 적중의 시간 여유',['정렬',...Array.from({length:9},(_,i)=>fmt((i+2)/10,1)+'초')],methods.map(k=>[labels[k],...first(k).map(n=>num(n))])),
    '같은 패스에 여러 번 일치하면 가장 먼저 맞힌 목록만 셉니다. 상위 세 명 기준입니다.')+
  panel('제안과 실제 소유의 관계',
    bars(Object.entries(reasons).map(([k,v])=>{
     const count=add(set,q=>q.outcomes[k])
     return [v,ratio(count,n),poPart(count,n)]
    }))+
    `<p>시간이 맞은 목록 중 수신자가 후보에 없었던 경우는 ${num(add(set,q=>q.outcomes.successful)-sum(set,'covered'))}건, 있었지만 앱의 상위 세 명에 없었던 경우는 ${num(sum(set,'covered')-main)}건입니다. 후보 자체가 없었던 시점은 목록 비율에서 빠지고 고유 성공 패스 분모에는 남습니다.</p>`,
    '패스가 뒤따르지 않아도 공간을 보여 주는 목적에는 맞을 수 있습니다. 소유자와 기준 기록이 어긋나도 일치로 세지 않습니다.')+
  panel('계속 제시할 때 순위 변화',
    table('한 시점 뒤 순위 변화',['정렬','연속 쌍','1순위 바뀜','1순위 변경률','세 명 구성 바뀜','구성 변경률'],
     methods.map(k=>[labels[k],num(paired),num(stable(k,0)),share(stable(k,0),paired),num(stable(k,1)),share(stable(k,1),paired)])),
    '표시 간격 제한 전 목록입니다. 같은 소유자의 연속된 두 목록에서 비교했습니다. '+fmt(paired*cases[0].step/10,1)+'초에 해당합니다. 5Hz와 10Hz는 비교 시차가 다릅니다.')
}

function poSource(pack,s){
 const g=pack.checks.find(r=>r.key===s.game),a=g.audit,b=g.inventory
 const labels={tracked:'좌표 있음',visible:'10Hz 감지',both:'좌표와 관절',alsoVisible:'관절과 10Hz 감지',alsoFlagged:'관절과 양쪽 감지',pelvis:'골반과 10Hz 위치',centre:'골반과 25Hz 위치'}
 return cards(stat('25Hz 프레임',num(b.frames),'관절이 있는 장면 '+num(b.populated)),
    stat('관절이 있는 선수 시점',num(b.poses),num(b.jointWithoutFlag)+'건은 감지 표시 없음'),
    stat('짝을 지은 시각',num(g.frames),'공통 시각 5Hz'),
    stat('관절과 두 감지 표시',num(a.alsoFlagged),share(a.alsoFlagged,a.members)+' · 출전 선수 시점 중'))+
 panel('두 자료에서 같은 사람을 찾으면',
   table('두 자료의 기준점 사이 거리',['확인 범위','선수 시점','중앙값','90% 지점','99% 지점','0.5m 이내','2m 초과'],
   g.errors.map(r=>[labels[r.name],num(r.n),fmt(r.median,3),fmt(r.p90,3),fmt(r.p99,3),share(r.near50,r.n),num(r.over200)]))+
   note('두 자료의 위치 차이이며 실제 지면 오차는 알 수 없습니다. 출전 중이 아닌 사람의 위치 '+num(a.poseExtra)+'건은 빼고, 같은 사람과 반, 같은 시각을 확인했습니다. 골반은 두 자료 모두에서 감지된 경우만 봤습니다.'),
   '거리 단위는 m입니다. 마지막 두 행은 관절 추정의 골반 중앙과 다른 기준점을 비교합니다.')+
 panel('관절 시각을 앞뒤로 옮긴 대조',
   table('시간 이동에 따른 좌표 차이',['관절 자료 시각','고정 표본','중앙값','90% 지점','2m 초과'],g.offsets.map(r=>[
    r.ms===0?badge('동시각'):num(r.ms)+'ms',num(r.n),fmt(r.median,3),fmt(r.p90,3),share(r.over200,r.n)])),
   '모든 시차에서 감지 조건을 만족하는 고정 표본입니다. 이웃 시각은 정렬 진단에만 쓰고 패스 순위에는 사용하지 않았습니다.')+
 panel('전후반 표시 시각 검사',
   table('관절 기록의 시각 순서',['구분','프레임 수','시작 번호','끝 번호','40ms 외 간격','역순','반복'],g.clocks.map(v=>[
     v.half===1?'전반':'후반',num(v.total),num(v.start),num(v.end),num(v.anomalies),num(v.reversed),num(v.repeated)])),
   '시계가 되돌아가거나 반복되는 말미가 있어 프레임 번호와 반을 맞췄습니다. 10Hz의 홀수 프레임에는 그 시각을 넘지 않는 25Hz 관절을 씁니다.')
}


const poClock=t=>(t>0?'+':'')+fmt(t/10,1)+'초'
const poMark={space:'공간',closing:'접근',tight:'밀착',blocked:'차단',unknown:'미상'}
const poPitch=`<rect x="-4" y="-6" width="113" height="79" fill="#0d3331"/>
 <rect width="105" height="68" fill="#135344"/>
 ${Array.from({length:6},(_,i)=>`<rect x="${i*17.5}" width="8.75" height="68" fill="#d8f8cc" opacity=".045"/>`).join('')}
 <g class="rink"><rect width="105" height="68"/><path d="M52.5 0V68"/><circle cx="52.5" cy="34" r="9.15"/>
 ${['','translate(105 68) rotate(180)'].map(a=>`<g transform="${a}">
 <path d="M0 13.84H16.5V54.16H0M0 24.84H5.5V43.16H0M0 30.34H-2V37.66H0"/>
 <path d="M16.5 26.69A9.15 9.15 0 0 1 16.5 41.31"/>
 <circle cx="11" cy="34" r=".24"/><path d="M0 1A1 1 0 0 0 1 0M0 67A1 1 0 0 1 1 68"/></g>`).join('')}</g>
 <text x="52.5" y="-3" fill="#cef9e3" class="hint">공격 방향 →</text>`

function poStoryTemplate(d,s){
 const pack=d.stories[s.game],c=pack.cases.find(q=>String(q.case)===s.case)
 const steps=[[-2,'수신 전'],[0,'수신'],[c.at,'앱 제안'],[c.duration-2,'패스 전'],[c.duration,'출발']]
 const section=`<div class="case-grid" id="po-watch"><div>
  <div class="pitch" id="po-diagram"></div>
  <div class="po-legend"><span>● 동료</span><span>◆ 상대</span><span>◎ 패스하는 선수</span><span>➤ 몸 방향</span><span>⇢ 이동</span><span>⚪ 공</span></div>
  <div class="po-strip"><button id="po-run" type="button" aria-pressed="false">재생</button>
    <label class="sr-only" for="po-progress">수신 기준 재생 위치</label>
    <input id="po-progress" type="range" min="-10" max="${c.duration}" step="1" value="-2">
    <output for="po-progress" id="po-moment"></output></div>
  <div class="cases">${steps.map(([t,k])=>`<button type="button" data-po-at="${t}">${k}</button>`).join('')}</div>
  </div><div class="po-side">
  <div class="controls">${select('po-draw','강조할 세 명',[['blend','거리 + 어깨'],['near','거리순'],['app','앱 제안'],['off','표시 끄기']],'blend')}
   ${select('po-speed','재생 속도',[[.25,'¼배'],[.5,'½배'],[1,'1배'] ],.5)}</div>
  <div id="po-tips"></div>
  <button id="po-reveal" type="button" aria-pressed="false">실제 수신자 확인</button>
  <div id="po-end" aria-live="polite"></div></div></div>`
 return panel(poTitle[s.game]+' · '+(c.half===1?'전반':'후반')+' '+esc(c.clock),
   section+`<div id="po-steps"></div><p>공을 받는 1번의 공격 방향을 오른쪽으로 통일했습니다. 주황색 화살표는 양쪽 어깨에서 구한 몸 방향이고 파란 점선은 0.4초간 이동입니다. 번호는 장면 안에서만 유효합니다. 공과 선수가 안 보이는 구간은 비웁니다.</p>`+
    details('표시 기준과 장면 선택',
     `<p>기록된 지면 위치를 0.5m 단위로 반올림한 전술도입니다. 재생 중 연속 좌표의 화면 움직임만 부드럽게 잇습니다. 후보 순서는 반올림 전의 현재 기록으로 계산했습니다. 마지막 앱 제안은 패스 0.2초 전까지의 실제 제시이며 그 순간에만 표시합니다. 버튼이 같은 순간을 가리킬 수 있습니다.</p><p>두 시점 모두 다음 수신자가 후보에 있고 0.5~5초간 공을 소유한 뒤 앱에 제안이 있던 장면입니다. 이 경기에서 해당한 ${num(Object.values(pack.eligible).reduce((a,b)=>a+b,0))}건 중 전달 직전 두 정렬 방식의 일치 여부를 조합해 경우마다 앞에서 최대 세 건씩 골랐습니다. 전체 결과는 ${go('football?tab=posture&view=times&game='+s.game,'수신 전후 후보')}에서 확인할 수 있습니다.</p>`),
   (c.side==='H'?'홈':'원정')+' · '+esc(c.role)+' · 수신에서 다음 패스까지 '+fmt(c.duration/10,1)+'초 · 장면 '+num(c.case))
}

function poPosition(frame,next,id,part){
 const current=id===0?frame.ball:frame.p.find(p=>p[0]===id)?.slice(2)
 if(!current||!next||!part)return current
 const dest=id===0?next.ball:next.p.find(p=>p[0]===id)?.slice(2)
 if(!dest||Math.hypot(dest[0]-current[0],dest[1]-current[1])>(id?5.4:2))return current
 return current.map((v,i)=>v+part*(dest[i]-v))
}

function poRender(c,i,fraction,style,show){
 const f=c.frames[i],next=c.frames[i+1]
 const mode=style==='app'?f.live?.app:f[style]
 const ids=mode?.slice(0,3)??[]
 const at=id=>poPosition(f,next,id,fraction)
 const owner=at(1),ball=at(0)
 const layers=[]
 if(owner){
  const [x,y]=owner
  for(const id of ids){
   const p=at(id)
   if(p)layers.push(`<path d="M${x} ${y} L${p[0]} ${p[1]}" fill="none" stroke="#b6ffb2" stroke-width=".28" stroke-dasharray="1 .65" opacity=".88"/>`)
  }
  const vector=(axis,key,color,dashed)=>{
    if(axis==null)return ''
    let angle=axis
    if(next?.[key]!=null)angle+=((540+next[key]-axis)%360-180)*fraction
    return `<g data-po-vector="${key}" transform="translate(${x} ${y}) rotate(${angle})">
     <path d="M1.9 0H7.5" fill="none" stroke="${color}" stroke-width=".54" ${dashed?'stroke-dasharray=".73 .44"':''}/>
     <path d="M8.9 0L7.1 -.95V.95Z" fill="${color}"/></g>`
  }
  layers.push(vector(f.move,'move','#82d6ff',true),vector(f.body,'body','#ffd082',false))
 }
 let trail=[]
 for(let j=Math.max(0,i-6);j<=i;j++){
  const p=c.frames[j].ball
  if(!p){trail=[];continue}
  if(trail.length&&Math.hypot(p[0]-trail.at(-1)[0],p[1]-trail.at(-1)[1])>5.4)trail=[]
  trail.push(p)
 }
 if(ball&&trail.length>1){
  trail[trail.length-1]=ball
  layers.push(`<polyline fill="none" stroke="white" stroke-width=".4" opacity=".64" points="${trail.map(p=>p.join(',')).join(' ')}"/>`)
 }
 for(const [id,team]of f.p){
   const [x,y]=at(id),target=show&&c.target===id,pick=ids.includes(id),main=id===1
   const ink=main?'#ffd082':target?'#ffddff':'#b5ffcf'
   layers.push(`<g data-po-id="${id}" transform="translate(${x} ${y})"${target?' data-po-target="true"':''}>
   ${target||main||pick?`<circle r="2.47" fill="none" stroke="${ink}" stroke-width="${target?.68:.32}"/>`:''}
   ${team?`<circle r="1.85" fill="${main?'#ffd082':pick||target?ink:'#d1e7e2'}" stroke="#0c3835" stroke-width=".23"/>
   <text fill="#113833" font-size="${id>9?1.85:2.15}">${id}</text>`:`<path d="M0 -1.6L1.6 0L0 1.6L-1.6 0Z" fill="#e99180" stroke="#571f17" stroke-width=".22"/>`}
   </g>`)
 }
 if(ball)layers.push(`<circle data-po-ball cx="${ball[0]}" cy="${ball[1]}" r=".76" fill="white" stroke="#172b2e" stroke-width=".26"/>`)
 const title='공을 받는 순간 기준 '+poClock(f.at)+' · 선수 '+num(f.p.length)+'명 · '+(ball?'공 표시':'공 미확인')
 return `<svg viewBox="-4 -6 113 78" role="img" aria-label="${title}"><title>${title}</title>${poPitch}${layers.join('')}</svg>`
}


function poLiveFrame(f,c,reveal){
 const column=(title,seq,extra=false)=>{
   const content=seq?.length?seq.slice(0,3).map(i=>`<b class="${reveal&&i===c.target?'po-yes':''}">${i}${extra?' · '+poMark[f.status[i]]:''}</b>`).join(''):'<span>보류</span>'
   return `<div class="po-order"><strong>${title}</strong><div>${content}</div></div>`
 }
 return `<p>${!f.at?'패스를 받은 순간':f.at<0?'받기 '+poClock(-f.at).slice(1)+' 전':f.at===c.duration?'다음 패스 출발':'출발까지 '+fmt((c.duration-f.at)/10,1)+'초'}</p>`+
  column('거리순',f.near)+column('거리 + 어깨',f.blend)+
  (f.live?column('앱 제안',f.live.app,true)+column('같은 후보 · 거리 + 어깨',f.live.body):
   `<div class="po-order"><strong>앱 제안</strong><small>수신 후 ${fmt(c.at/10,1)}초에 확인</small></div>`)+
  `<small>${num(f.p.length)}명 확인 · ${f.ball?'공 감지':'공 미확인'}<br>${f.body==null?'어깨 미확인':'어깨 확인'} · ${f.move==null?'이동 방향 보류':'이동 방향 확인'}</small>`
}

function poWatch(d,s,initial,save){
 const c=d.stories[s.game].cases.find(q=>String(q.case)===s.case)
 const slider=$('#po-progress'),run=$('#po-run'),reveal=$('#po-reveal'),style=$('#po-draw'),rate=$('#po-speed')
 let show=initial.get('show')==='1',idx=-1
 for(const [k,o]of [['draw',style],['speed',rate]])if(Array.from(o.options).some(a=>a.value===initial.get(k)))o.value=initial.get(k)
 function seek(t,force=false){
   const frame=Math.max(0,Math.min(c.frames.length-1,10+t)),i=Math.floor(frame)
   if(!Number.isFinite(frame))return
   const f=c.frames[i]
   const smooth=!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
   if(smooth||idx!==i||force)$('#po-diagram').innerHTML=poRender(c,i,smooth?frame-i:0,style.value,show)
   if(idx===i&&!force)return
   idx=i
   slider.value=f.at
   $('#po-moment').textContent=poClock(f.at)
   slider.setAttribute('aria-valuetext','수신 기준 '+poClock(f.at))
   for(const b of $$('[data-po-at]'))b.setAttribute('aria-pressed',String(Number(b.dataset.poAt)===f.at))
   $('#po-tips').innerHTML=poLiveFrame(f,c,show)
   reveal.textContent=show?'수신자 숨기기':'실제 수신자 확인'
   reveal.setAttribute('aria-pressed',String(show))
   const rank=seq=>seq==null?'보류':seq.includes(c.target)?(seq.indexOf(c.target)+1)+'위':'후보 밖'
   $('#po-end').innerHTML=show?`<p><strong>수신자 ${c.target}번</strong> · 현재 거리순 ${rank(f.near)}, 결합 ${rank(f.blend)}</p><small>전달 0.2초 전 · ${poLabel[c.category]}</small>`:'<small>결과를 열기 전에 다음 패스를 받을 동료를 골라 보세요.</small>'
   const stages=[[-2,'수신 0.2초 전'],[0,'수신'],[c.at,'앱 마지막 제안'],[c.duration-2,'전달 0.2초 전'],[c.duration,'출발']]
   const shortlist=seq=>seq?.length?seq.slice(0,3).map(n=>n+'번').join(' · '):'보류'
   const values=stages.map(([stamp,label])=>{
    const z=c.frames[stamp+10]
    const sample=stamp===f.at?badge(label):label
    if(stamp>f.at)return [sample,poClock(stamp),'아직 관측 전','—','—','—']
    return [sample,poClock(stamp),shortlist(z.near),shortlist(z.blend),z.live?shortlist(z.live.app):'—',show?rank(z.blend):'숨김']
   })
   $('#po-steps').innerHTML=table('시점별 후보 변화',['순간','수신 기준','거리순','거리 + 어깨','앱의 마지막 후보','결합에서 수신자'],values)
   save({t:f.at,draw:style.value,show:show?'1':'0',speed:rate.value})
 }
 function stop(){
   pause()
   run.textContent='재생'
   run.setAttribute('aria-pressed','false')
 }
 function change(t){stop();seek(t,true)}
 for(const b of $$('[data-po-at]'))b.onclick=()=>change(Number(b.dataset.poAt))
 reveal.onclick=()=>{show=!show;change(Number(slider.value))}
 slider.oninput=()=>change(Number(slider.value))
 rate.onchange=style.onchange=()=>change(Number(slider.value))
 run.onclick=()=>{
   if(playTimer){change(Number(slider.value));return}
   const start=idx>=c.frames.length-1?-10:c.frames[idx].at
   const wall=window.performance.now()
   run.textContent='일시 정지'
   run.setAttribute('aria-pressed','true')
   playTimer=setInterval(()=>{
    if(!run.isConnected){stop();return}
    const t=start+(window.performance.now()-wall)*Number(rate.value)/100
    seek(t)
    if(t>=c.duration)stop()
   },32)
 }
 const at=Number(initial.get('t')??-2)
 seek(Number.isInteger(at)&&at>=-10&&at<=c.duration?at:-2)
}

function bindPosture(params){
 const d=F.posture,names=['view','game','case','group','when','cut','errors','set','mode','lead','series','policy']
 const fields=Object.fromEntries(names.map(k=>[k,$('#po-'+k)]))
 for(const [k,el] of Object.entries(fields))if(Array.from(el.options).some(q=>q.value===params.get(k)))el.value=params.get(k)
 function draw(first=false){
   pause()
   const v=fields.view.value,story=v==='story',timed=v==='times',angles=v==='angles',online=v==='proposal',feed=v==='feed',single=story||v==='source'
   const has={view:true,game:!feed,case:story,group:timed||angles||online,when:timed||angles,cut:timed||online,
              errors:angles,set:v==='ban',mode:online||feed,lead:online,series:feed,policy:feed}
   for(const opt of fields.group.options)opt.disabled=angles&&['miss','offside'].includes(opt.value)
   if(fields.group.selectedOptions[0]?.disabled)fields.group.value='success'
   fields.game.options[0].disabled=single
   if(single&&fields.game.value==='both')fields.game.value='1996435'
   if(story&&fields.case.dataset.game!==fields.game.value){
    fields.case.dataset.game=fields.game.value
    const options=d.stories[fields.game.value].cases
    fields.case.innerHTML=options.map(c=>`<option value="${c.case}">${c.half===1?'전반':'후반'} ${esc(c.clock)} · ${esc(c.role)}</option>`).join('')
    fields.case.value=(first&&options.find(c=>String(c.case)===params.get('case'))||options[0]).case
   }
   const state=Object.fromEntries(names.map(k=>[k,fields[k].value]))
   const link=new URLSearchParams({tab:'posture'})
   for(const name of names){
    fields[name].closest('label').hidden=!has[name]
    if(has[name])link.set(name,state[name])
   }
   function save(positions={}){
    for(const [k,value]of Object.entries(positions))link.set(k,String(value))
    $('#po-anchor').setAttribute('href','#football?'+link.toString())
   }
   const methods={story:poStoryTemplate,times:poTimes,angles:poAngleView,ban:poPaired,proposal:poProposal,feed:poContinuous,source:poSource}
   const title=feed?'전체 소유 시점 · '+poMode[state.mode]:poTitle[state.game]+(has.group?' · '+poGroup[state.group]:'')
   $('#po-output').innerHTML=`<div class="line">${badge(title)}<small>${feed?'사건 시각을 주지 않은 조건':'SkillCorner · PySport 관절 추정과 추적 좌표'}</small></div>`+
     (has.group&&['miss','offside'].includes(state.group)?note('성공 패스가 아닙니다. 원자료가 적은 목표 선수와의 일치만 확인합니다.',true):'')+methods[v](d,state)
   if(story)poWatch(d,state,first?params:new URLSearchParams(),save)
   else save()
 }
 for(const el of Object.values(fields))el.onchange=()=>draw(false)
 draw(true)
}

