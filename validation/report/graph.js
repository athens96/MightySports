// Paired descriptions from recorded matches. No supplied match trajectories in the HTML.
const graphViews={plan:'압박과 지원',ball:'공의 시각',position:'선수 배치',facing:'공격 방향',extra:'연장 대조',events:'사건 연결',axes:'좌표 방향',games:'경기와 중복'}
const graphActions={shot:'슛',corner:'코너킥',free_kick:'프리킥',penalty:'페널티킥',foul_explicit:'반칙을 얻음'}
const graphSplits={all:'64경기 전체',train:'학습 51경기',val:'검토 6경기',test:'시험 7경기'}
const graphScopes={regular:'전후반',throughExtra:'연장까지'}
const graphSteps=[-1000,-500,-250,0,250,500,1000]
const graphOptions={strict:'기본 0.85m',loose:'반경 1.8m',team:'공격 팀 한정 1.8m',recorded:'공격 팀과 사건 위치 제공'}
const graphFrames={ref:'원래 방향',rotated:'360 좌표 180° 회전'}
const graphRoles={press:'압박',support:'주변 지원'}
const graphPools={joint:'모든 시각이 있는 장면',all:'각 시각의 모든 장면'}
const graphSets={external:'다른 대회 297경기',cup22:'남자 월드컵 2022',cup23:'여자 월드컵 2023',all:'공개판 425경기'}
const graphTests={main:'기본 ±2초',narrow:'±0.5초',wide:'±5초',start:'킥오프 시계에서 ±2초',shift:'15초 이동 후 ±2초',either:'팀 제외 ±2초'}
const graphStatus=k=>k===0?'사건 시각':fmt(Math.abs(k)/1000,k%500?2:k%1000?1:0)+'초 '+(k<0?'전':'후')
const graphM=v=>Number.isFinite(v)?fmt(v,2)+'m':'—'
const graphMethods={raw:'원래 방향',turn:'모든 좌표 180° 회전',won:'반칙을 얻을 때만 회전',nonposs:'비점유 팀일 때 회전',trained:'사건과 점유에 따라 회전'}
const graphSides={own:'점유 팀',other:'비점유 팀',unknown:'점유 미상'}
const graphTypes={'Foul Won':'반칙을 얻음','Foul Committed':'반칙을 범함',Dispossessed:'공을 빼앗김',
  'Dribbled Past':'드리블 돌파 허용',Pass:'패스',Duel:'경합',Dribble:'드리블',Pressure:'압박',Shot:'슛',
  'Goal Keeper':'골키퍼 동작',Interception:'가로채기','Ball Receipt*':'패스 수신',Carry:'공 운반',
  'Ball Recovery':'공 회수',Clearance:'걷어내기',Block:'차단',Shield:'공 지키기',Miscontrol:'볼 처리 실수'}
const graphType=k=>Object.hasOwn(graphTypes,k)?graphTypes[k]:esc(k)
const graphPick=(s,k,label,map)=>select('graph-'+k,label,Object.entries(map),s[k])
const graphLevel=(s,action=true)=>graphPick(s,'split','발표 자료의 경기 구분',graphSplits)+graphPick(s,'scope','경기 시간',graphScopes)+
  (action?graphPick(s,'kind','비교할 사건',graphActions):'')
const graphToolbar=content=>'<div class="toolbar">'+content+'</div>'
const graphHelp=`<p>2022년 월드컵 64경기에서 SambaGraph의 가공 좌표와 StatsBomb 사건 및 360 기록을 비교합니다. 두 자료 모두 사건에 맞춰 잘라 만든 장면입니다. 공격 팀, 방향과 사건 시각을 제공했습니다. 실시간 영상의 공·선수 검출 능력이나 감독의 의도까지 확인할 수는 없습니다.</p>
  <p>연구진의 경기 구분을 유지했습니다. 시간·위치의 일부 예시를 먼저 확인한 탐색 자료로, 시험 7경기에서도 수치를 보고 기준을 고르면 안 됩니다. 정보가 없는 관측은 분모와 함께 남겼습니다. 전후반에는 추가시간이 들어가고 연장전에는 승부차기가 들어가지 않습니다.</p>
  <p>공격 팀을 홈으로 통일해 프로그램의 기본 전술판을 양쪽에 각각 실행했습니다. 이름, 등번호, 결과, 다음 위치를 전술판에 입력하지 않았습니다. 좌표가 이미 추정된 것인지, 어디까지 카메라로 직접 본 것인지는 알 수 없습니다.</p>`
function graphPanel(){
  return `<div class="controls" aria-label="월드컵 장면 대조">${Object.entries(graphViews).map(([k,v])=>`<button data-graph="${k}">${v}</button>`).join('')}</div>`+
    '<div class="stack" id="graph-body"></div>'+details('어떤 정보를 제공했는가',graphHelp)+
    sourceFoot('Reyes-Angulo, Velesaca & Araujo · SambaGraph / StatsBomb Open Data · FIFA 2022 대조와 같은 경기')
}
function graphPlan(d,s,g,x){
  const boardOf=m=>x.board[m][s.angle][s.rule]
  const q=boardOf(s.mode)
  const best=Math.max(q.alwaysAdjust,q.alwaysMet)
  const plan=graphRoles[s.rule]
  const count=k=>num(q[k])
  const row=m=>{
    const a=boardOf(m)
    return [graphOptions[m],num(x.choices[m].ready),num(a.both),pct(a.coverage),box(a.same,a.both),pct(a.agreement),
      share(Math.max(a.alwaysAdjust,a.alwaysMet),a.both),fmt(a.positiveF1,3),fmt(a.negativeF1,3)]
  }
  const delta=q.same-best
  return graphToolbar(graphLevel(s)+graphPick(s,'rule','작전',graphRoles)+graphPick(s,'mode','공 소유 후보',graphOptions)+graphPick(s,'angle','비교 자료',graphFrames))+
    cards(stat('짝지은 위치 구간',num(x.n),graphScopes[s.scope]+' · '+graphActions[s.kind]),
          stat('양쪽이 판단한 비율',pct(q.coverage),box(q.both,x.n)+'개'),
          stat(plan+' 판단 일치율',pct(q.agreement),box(q.same,q.both)+'개 · 양쪽 응답 중'),
          stat('한 답만 고른 비교값',share(best,q.both),q.both?(q.alwaysMet>q.alwaysAdjust?'항상 충족':'항상 조정 필요')+' · '+box(best,q.both)+'개':'비교 가능한 장면 없음','warn'))+
    panel(plan+' 계획을 확인할 수 있었던 장면',
      `<div class="grid">${table('두 자료에서 실행한 계획 판정',['360 기록 ＼ 가공 좌표','충족','조정 필요'],[
        ['충족',count('bothMet'),count('refMet')],['조정 필요',count('otherMet'),count('bothAdjust')]
      ])}${bars([['두 판단이 같음',q.agreement,box(q.same,q.both)],['모두 충족으로 처리',ratio(q.alwaysMet,q.both),box(q.alwaysMet,q.both),'warm'],
        ['모두 조정 필요로 처리',ratio(q.alwaysAdjust,q.both),box(q.alwaysAdjust,q.both),'warm']])}</div>`+
      `<p>360 기록으로만 판단할 수 있었던 구간 ${count('refOnly')}개, 가공 좌표로만 판단할 수 있었던 구간 ${count('otherOnly')}개, 모두 보류한 구간 ${count('neither')}개입니다.</p>`+
      note(q.both?`한 답으로 통일했을 때 더 많이 맞는 쪽과 비교하면 프로그램은 ${delta?num(Math.abs(delta))+'개 '+(delta>0?'더':'덜')+' 일치했습니다.':'같은 수만큼 일치했습니다.'} 비교값은 두 판단이 나온 표본의 비율을 사후에 확인한 값입니다.`:'공통 판정이 없어 일치율을 계산할 수 없습니다.',delta<=0),
      '같은 계산을 다른 자료로 반복했습니다. 두 기록이 일치해도 실제 감독의 작전을 알아냈다고 단정할 수 없습니다.')+
    panel('공과 가까운 선수를 고르는 기준',
      table('후보별 계획 일치',['공 소유 후보','선택','두 판단','판정 비율','일치 / 비교','일치율','한 답만','충족 F1','조정 F1'],Object.keys(graphOptions).map(row))+
      `<p>표본이 달라집니다. 두 후보의 거리가 25cm 이내로 비슷하면 보류합니다. 마지막 조건은 360 쪽의 사건 위치를 가공 자료에도 준 사후 검사입니다. F1은 360 판정을 기준으로 두 판정이 모두 있는 장면만 계산했습니다.</p>`+
      note(s.angle==='rotated'?'모든 360 선수 위치를 180° 돌린 사후 비교입니다. 팀과 사건 지점은 바꾸지 않았습니다.':'360의 원래 선수 위치를 썼습니다. 반칙을 얻은 사건에서는 기준점과 방향이 다를 수 있습니다.',s.angle==='rotated'||s.kind==='foul_explicit')+
      go('football?tab=graph&view=axes','다른 대회에서 방향 비교'))
}

function graphTiming(x,s){
  const points=x.space[s.pool]
  const all=graphSteps.map(k=>points[k].median)
  const bound=Math.ceil(Math.max(5,...all.filter(Number.isFinite))/5)*5
  const top=20,bottom=155
  const y=n=>bottom-(bottom-top)*n/bound
  const tx=t=>68+(t+1000)*.31
  const rules=[0,.5,1].map(n=>`<path d="M46 ${y(n*bound)}h660" stroke="#dce5e3"/><text x="38" y="${y(n*bound)+4}" text-anchor="end">${fmt(n*bound,1)}</text>`)
  const dots=graphSteps.map((t,i)=>{
    const value=points[t].median
    const highlight=i===s.tick
    const first=tx(t)
    const part=Number.isFinite(value)?`<line x1="${first}" x2="${first}" y1="${bottom}" y2="${y(value)}" stroke="${highlight?'#aa5128':'#a5cabe'}" stroke-width="16" />
      <circle cx="${first}" cy="${y(value)}" r="5" fill="${highlight?'#923e15':'#036652'}"/><text x="${first}" y="${y(value)-10}" font-weight="700">${fmt(value,2)}</text>`:
      `<text x="${first}" y="125">—</text>`
    return `<g text-anchor="middle">${part}<text x="${first}" y="178">${t===0?'기준':(t>0?'+':'')+fmt(t/1000,2)+'초'}</text></g>`
  })
  return `<svg class="graph-chart" viewBox="0 0 754 195" role="img" aria-label="사건 전후 시각별 공 위치 차이 중앙값, 단위 m. 아래 표에 정확한 수치가 있습니다.">
    <g fill="currentColor" font-size="13">${rules.join('')}${dots.join('')}</g></svg>`
}
function graphBall(d,s,g,x){
  const stamp=graphSteps[s.tick],u=x.space[s.pool],v=u[stamp],t=x.space.all[stamp],b=x.space.joint
  const choices=graphSteps.map((k,i)=>`<button aria-pressed="${s.tick===i}" data-graph-tick="${i}">${graphStatus(k)}</button>`)
  const count=s.pool==='joint'?v.n:x.n
  const desc=s.pool==='joint'?'모든 7개 시각에 기록이 있는 구간만 비교합니다.':'같은 시각의 누락도 2m·5m 이내 비율의 분모에 넣었습니다.'
  const closeness=Object.keys(x.contact[s.pool]).map(Number).sort((a,b)=>a-b).map(ms=>{
    const r=x.contact[s.pool][ms]
    return [graphStatus(ms),num(r.n),num(r.near),share(r.near,r.n),num(r.own),graphM(r.median)]
  })
  return graphToolbar(graphLevel(s)+graphPick(s,'pool','집계할 장면',graphPools))+
    cards(stat('선택한 시각',graphStatus(stamp),graphActions[s.kind]+' · '+graphScopes[s.scope]),
      stat('공 관측',box(v.n,x.n),'선택한 표본 / 연결한 위치 구간'),
      stat('위치 차이 중앙값',graphM(v.median),'차이의 90백분위 '+graphM(v.p90)),
      stat('2m 안에 위치',share(v.two,count),box(v.two,count)+'개','warn'))+
    panel('사건 시각을 옮기면 공 위치가 얼마나 달라질까',
      '<div class="controls" aria-label="공 위치 비교 시각">'+choices.join('')+'</div>'+
      graphTiming(x,s)+
      table('각 시각의 공 위치와 사건 지점',['시각','해당 시각 관측','전체 중 2m 이내','전부 관측','동일 표본 중앙값','동일 표본 90백분위','동일 표본 5m 이내'],graphSteps.map(k=>{
        const a=x.space.all[k],m=b[k]
        return [k===stamp?badge(graphStatus(k)):graphStatus(k),box(a.n,x.n),share(a.two,x.n),num(m.n),graphM(m.median),graphM(m.p90),box(m.five,m.n)]
      }))+
      `<p>${desc} 사건 위치는 고정합니다. 같은 105×68m 축에 놓은 두 출처의 차이입니다. ${graphStatus(stamp)}에 관측된 ${num(t.n)}개 중 ${num(t.two)}개가 2m 이내입니다.</p>`+
      note('표시 시각은 20ms 이내에서 가장 가까운 관측 하나를 사용합니다. 앞뒤 시각은 원인을 가늠하는 사후 비교입니다. 실제 동작이 시작된 시각과 표기 시간이 다를 수 있습니다.'),
      '가공 자료의 공 위치와 StatsBomb 사건 지점 사이의 거리 중앙값입니다. 단위는 m입니다.')+
    panel('공과 선수의 지면 좌표가 1cm 안에서 겹치는가',table('공과 선수의 1cm 근접',['시각','좌표 있음','누구든 1cm','비율','공격 팀 1cm','가장 가까운 거리 중앙값'],closeness)+
      note('가공 자료 안의 공과 선수가 독립적으로 측정되었는지 알 수 없습니다. 사건 시각에 좌표가 자주 겹쳐도 소유와 터치를 자동으로 확인했다고 볼 수 없습니다.',true),
      '1cm 근접 비교에서는 0.25초를 빼고 다섯 시각만 확인합니다. 동일 표본을 선택하면 다섯 시각에 모두 관측된 구간으로 제한합니다.')
}
function graphPosition(d,s,g,x){
  const p=x.picture,f=x.actors
  const transforms={original:'원래 방향과 팀',rotate:'180° 회전',turnSwap:'180° 회전과 팀 교환',swap:'팀만 교환',any:'원래 방향에서 팀 무시',mirror:'가공 자료의 상하 반전'}
  const marker=Object.entries(graphOptions).map(([k,name])=>{
    const q=x.choices[k]
    return [name,num(q.ready),num(q.ball),num(q.ambiguous),num(q.other),num(q.n),box(q.two,q.n),graphM(q.median)]
  })
  return graphToolbar(graphLevel(s))+
    cards(stat('360 장면 동시 확보',box(p.frames,x.n),graphActions[s.kind]+' 기준'),
          stat('2m 안의 같은 편',share(p.original,p.reference),box(p.original,p.reference)+'명'),
          stat('180° 회전 후',share(p.rotate,p.reference),box(p.rotate,p.reference)+'명','warn'),
          stat('팀 구분을 풀면',share(p.any,p.reference),box(p.any,p.reference)+'명'))+
    panel('전체 선수 배치를 한 명씩 대응',
      bars(Object.entries(transforms).map(([k,label])=>[label,ratio(p[k],p.reference),box(p[k],p.reference)+'명',k==='original'?'':'warm']))+
      `<p>360의 ${num(p.reference)}개 위치와 경기장 안쪽의 가공 좌표 ${num(p.source)}개가 비교 대상입니다. 기본 조건에서는 공격·수비 구분이 같고 2m 이내일 때만 연결합니다. 가능한 짝의 수를 먼저 최대화한 뒤 총거리를 줄입니다. 이름이나 등번호를 사용하지 않았습니다.</p>`+
      note('모든 장면에 한 번에 같은 변환을 적용했습니다. 개별 장면에서 숫자가 더 높게 나온 쪽을 고르지 않았습니다.'),
      '화면에 보이는 선수 수와 가공 위치의 수가 다릅니다. 동일 선수가 여러 장면에 나올 수 있습니다.')+
    panel('공을 가진 것으로 보이는 선수의 위치',table('소유 후보와 사건 주체',['공 소유 후보','선택','공 없음·밖','모호·멀리','반대 팀','주체 비교','2m 이내','중앙값'],marker)+
      `<p>이 표는 360의 원래 방향을 유지합니다. 360 자체의 주체와 사건 지점은 ${box(f.near,f.actor)}개가 2m 이내였습니다. 모든 주체 위치를 180° 돌리면 ${box(f.turned,f.actor)}개입니다.</p>`+
      go('football?tab=graph&view=axes','좌표 방향 점검'))
}

function graphEvents(d,s,g,x){
  const t=x.tests.main,a=x.counts
  const other=g[s.scope].shot.counts,k=g.shootout
  const problem=d.wrong.filter(row=>d.fixtures.some(f=>f.id===row.id&&(s.split==='all'||s.split===f.split)))
  const incident=problem.length?`<p>캐나다와 모로코 경기에서 양쪽 시각은 전반 47분 17초대와 47분 18초대입니다. 같은 슛에 가공 자료의 골 표기만 남았습니다. 당시 ${labelSource('https://www.theguardian.com/football/live/2022/dec/01/canada-v-morocco-world-cup-2022-live-score-updates?page=with%3Ablock-6388dc628f082ef70a242e55','경기 중계 기록')}에도 오프사이드로 득점이 취소되었다고 나옵니다. 원본 수치는 그대로 유지합니다.</p>`:''
  return graphToolbar(graphLevel(s))+
    cards(stat('가공 자료의 사건',num(t.source),'좌표 구간 있음 '+num(a.withWindow)+'개'),
      stat('StatsBomb의 사건',num(t.reference),graphActions[s.kind]+' · '+graphScopes[s.scope]),
      stat('서로 유일한 짝',num(t.matched),'가공 위치 구간도 있음 '+num(a.alignedWindow)+'개'),
      stat('15초 이동해도 일치',num(x.tests.shift.matched),'우연한 연결 점검','warn'))+
    panel('같은 경기를 다른 기준으로 기록하면',
      table('사건별 일대일 연결',['종류','가공 자료','StatsBomb','서로 유일','가공 자료 대비','StatsBomb 대비','좌표도 있음'],Object.entries(graphActions).map(([kind,name])=>{
        const b=g[s.scope][kind],q=b.tests.main
        return [kind===s.kind?badge(name):name,num(q.source),num(q.reference),num(q.matched),share(q.matched,q.source),share(q.matched,q.reference),num(b.n)]
      }))+
      note('대진과 전후반, 팀과 종류가 같은 사건을 ±2초 안에서 찾았습니다. 어느 쪽에서든 후보가 둘 이상이면 연결하지 않았습니다. 페널티킥과 직접 프리킥도 슛일 수 있어 유형별 수를 더하지 않습니다.'),
      '가공 자료의 경기 시계에는 표시한 초의 중앙인 0.5초를 더했습니다. 사건 위치와 결과를 숨기고 연결했습니다.')+
    panel(graphActions[s.kind]+'의 시간·팀 조건을 바꾸면',
      table('시간과 팀 조건별 대응',['조건','연결','팀 제외 건수','후보 없음','애매함','상대 후보 없음','상대 애매함','팀 일치 / 확인','평균 절대차'],Object.entries(graphTests).map(([key,label])=>{
        const q=x.tests[key]
        return [label,num(q.matched),num(q.excluded),num(q.unanswered),num(q.ambiguous),num(q.absent),num(q.multiple),box(q.same,q.known),q.matched?fmt(q.ms/q.matched)+'ms':'—']
      }))+
      `<p>주어진 팀을 확인할 수 없는 가공 사건이 ${num(t.missing)}개입니다. 팀 제외 건수는 팀이 없어 연결을 시도하지 않은 수입니다. 킥오프 조건은 각 하프가 시작된 영상 시계를 사용했습니다. 시간 범위가 넓어지면 여러 후보가 생겨 하나로 좁힐 수 있는 경우가 오히려 줄 수 있습니다.</p>`)+
    panel('연결한 슛의 결과와 승부차기',
      `<p>${graphScopes[s.scope]}의 슛을 연결한 뒤 골 여부를 비교했습니다. 양쪽 모두 득점 ${num(other.same)}건, 한쪽에만 득점 ${num(other.wrong)}건입니다. 가공 자료 쪽 득점 ${box(other.offered,other.publicGoals)}건과 StatsBomb 쪽 득점 ${box(other.annotated,other.officialGoals)}건이 연결됐습니다. 자책골 등은 별도입니다.</p>${incident}`+
      `<p>선택한 경기의 승부차기는 종료 기록을 기준으로 빼고 순서대로 비교했습니다. 양쪽에서 각각 ${num(k.kicks)}회와 ${num(k.shots)}회이고, 팀과 결과가 모두 같은 킥은 ${box(k.joint,k.n)}회입니다. 가공 자료의 성공은 ${num(k.converted)}회, StatsBomb은 ${num(k.official)}회입니다.</p>`,
      '이 표는 위에서 고른 사건 유형에 관계없이 슛과 승부차기를 확인합니다.')
}

function graphAxes(d,s){
  const source=d.axis.groups[s.set],z=source.totals,a=source.by['Foul Won'],b=source.together
  const unit=s.radius
  const rates=q=>Object.keys(graphMethods).map(k=>share(q[k+unit],q.actor,2))
  const lines=Object.entries(source.by).filter(([,v])=>v.actor).sort((a,b)=>b[1].actor-a[1].actor).map(([name,q])=>
    [graphType(name),num(q.events),num(q.actor),...rates(q)])
  const policy=d.axis.trained.map(([k,t])=>graphType(k)+' · '+graphSides[t]).join(', ')
  const leagues=Object.entries(d.axis.competitions).map(([name,q])=>{
    const r=q.by['Foul Won'],t=q.totals
    return [esc(name),box(q.linked,q.matches),num(t.actor),share(t['raw'+unit],t.actor,2),share(t['trained'+unit],t.actor,2),
      num(r.actor),share(r['raw'+unit],r.actor,2),share(r['turn'+unit],r.actor,2)]
  })
  return graphToolbar(graphPick(s,'set','StatsBomb 사건과 360',graphSets)+graphPick(s,'radius','기준 거리',{1:'1m',2:'2m',5:'5m'}))+
    cards(stat('연결된 경기',box(source.linked,source.matches),num(source.competitions)+'개 대회·시즌'),
      stat('주체 한 명과 지점 확인',num(z.actor),box(z.views,z.events)+'건에 360 있음'),
      stat('원래 방향에서 '+unit+'m 이내',share(z['raw'+unit],z.actor,2),box(z['raw'+unit],z.actor)+'건'),
      stat('사건별 방향 적용',share(z['trained'+unit],z.actor,2),box(z['trained'+unit],z.actor)+'건'))+
    panel('사건을 일으킨 선수의 위치와 기록 지점',
      bars(Object.entries(graphMethods).map(([key,label])=>[label,ratio(z[key+unit],z.actor),box(z[key+unit],z.actor)+'건',key==='turn'||key==='nonposs'?'warm':'',2]))+
      `<p>2022 남자 월드컵에서 사건 유형과 점유 여부마다 100건 이상을 비교했습니다. 회전하면 2m 이내인 비율이 10%p 이상 높아지는 조합만 정했습니다. 이 규칙을 1m와 5m에서도 그대로 적용합니다.</p>
       <p>회전할 조건은 ${policy}입니다. 반칙 보완 검사는 두 월드컵에서 시작했으므로 새로 비교한 대회는 월드컵을 뺀 297경기입니다.</p>`+
      note('StatsBomb 내부의 두 기록을 비교했습니다. 사건 지점과 실제 선수 위치가 원래 다를 수 있고, 기록 단계에서 위치가 공유됐을 수도 있습니다.'),
      '360에 주체가 한 명만 표시되고 사건 지점이 있는 경우에 대해 105×68m 좌표로 환산했습니다.')+
    panel('반칙을 얻은 쪽과 범한 쪽의 기록',
      `<p>반칙을 얻은 선수와 사건 지점이 ${unit}m 안에 있는 경우는 원래 방향이 ${box(a['raw'+unit],a.actor)}건으로, 180° 돌렸을 때는 ${box(a['turn'+unit],a.actor)}건으로 집계했습니다.</p>`+
      table('두 반칙 기록 비교',['둘 다 화면 있음','같은 위치 집합','팀 교환도 일치','회전 후 위치 일치','주체 위치 다름'],[
        [num(b.two),num(b.unchanged),num(b.opposite),num(b.turned),box(b.changedActor,b.actors)]
      ])+
      `<p>상대의 반칙 기록이 하나인 쌍만 대조했습니다. m 단위의 소수 셋째 자리까지 반올림한 모든 선수 좌표의 집합을 비교했습니다. 겹치는 위치 개수도 같아야 합니다.</p>`)+
    panel('사건마다 방향 규칙이 통할까',table('주체와 사건 지점의 거리 비교',
        ['기록 종류','전체','주체 비교','원래 방향','모두 회전','반칙만','비점유만','사건별'],lines),
      '주체가 있는 유형만 보입니다. 전후반·연장 중의 사건을 기준으로 합니다.')+
    details('12개 대회·시즌을 나란히 보기',
      table('시즌별 방향 일치',['대회·시즌','연결 / 경기','주체','원래 방향','사건별','반칙을 얻음','원래 방향','회전'],leagues)+
      `<p>공개판 426경기 중 손상 파일 ${esc(d.axis.missing)} 한 경기를 제외했습니다. 주 표본에 과거 판을 섞지 않았습니다. 선택한 표본에서 사건 번호를 연결하지 못한 360 장면은 ${num(source.missing)}개입니다.</p>`)
}
function graphGames(d,s,g){
  const u=g.time
  const fixtures=d.fixtures.filter(q=>s.split==='all'||q.split===s.split)
  const groups={pos_same:'같은 장면',pos_retrieved_success:'유사한 성공 대응',neg_hard_failure:'비슷한 실패 대응'}
  return graphToolbar(graphPick(s,'split','발표 자료의 경기 구분',graphSplits))+
    cards(stat('제공한 장면',num(u.windows),num(g.games)+'경기 · 전체 후보 '+num(u.raw)+'개'),
      stat('중복 제외 사건',num(u.events),'같은 경기·하프·사건 번호'),
      stat('시각 충돌',num(u.conflicts),'고유 시각 '+num(u.unique)+'개 중','warn'),
      stat('기준 시각에 공 있음',box(u.visible,u.windows),'경기장 안쪽 '+num(u.insideNow)+'개'))+
    panel('한 기록에서 여러 종류의 장면이 나옵니다',
      `<p>가공 자료의 표기 ${num(u.raw)}건 중 하프 종료 이후 승부차기 표기 ${num(g.shootout.labels)}건을 분리했습니다. 남은 ${num(u.included)}건 중 위치 구간이 없는 ${num(u.gaps)}건도 사건 연결에서 제외하지 않았습니다.</p>
      <p>제공한 시각의 길이 중앙값은 ${fmt(u.seconds,2)}초입니다. 사건 이전과 이후는 각각 ${fmt(u.pre,2)}초와 ${fmt(u.post,2)}초입니다. 논문의 분석 구간과 실제 배포 배열의 길이를 구분했습니다.</p>`+
      table('시각의 중복과 누락',['원래 수','중복 초과','충돌 시각','남은 시각','공 좌표 있음','선수 위치 있음'],[
        [num(u.samples),num(u.multiple),num(u.conflicts),num(u.remaining),box(u.ball,u.remaining),box(u.players,u.remaining*22)]
      ])+
      `<p>같은 구간에서 시각이 같은데 좌표나 등번호가 다르면 그 시각의 표본을 모두 뺐습니다. 전체 배열과 공격·수비별 배열의 대응 시각과 좌표·번호를 대조했습니다. 가공 자료의 속도 열에서 0 이외의 값은 ${num(u.speed)}개입니다.</p>`)+
    panel('유사하다고 연결한 두 장면이 같은 경기인가',
      table('조합의 중복',['조합','전체','같은 경기','시간 겹침','같은 사건','완전히 같은 구간'],Object.entries(groups).map(([tag,label])=>{
        const r=g.pairs[tag]
        return [label,num(r.n),num(r.game),num(r.overlap),num(r.source),num(r.selfPair)]
      }))+
      note('경기 분할을 넘는 조합은 없습니다. 같은 하프의 위치 구간이 겹치거나 한 사건에 슛·골 같은 표기가 함께 붙을 수 있어 조합 수를 독립 경기 수나 검증 성공 수로 쓸 수 없습니다.',true))+
    panel('경기별 가공 구간과 좌표 유무',
      table('원래 경기 자료',['대진','구분','후보','위치 구간','사건','시각 충돌','기준 공 있음','승부차기','골 차이'],fixtures.map(q=>[
        esc(q.teams.join(' · ')),graphSplits[q.split].split(' ')[0],num(q.raw),num(q.windows),num(q.events),num(q.conflicts),num(q.visible),num(q.kicks),num(q.differences)])),
      '연장전 포함입니다. 골 차이는 두 자료에서 짝지은 슛 중 골로 기록한 쪽이 서로 다른 건수입니다.')
}

function graphFacing(d,s,g,x){
  const r=g.directions,m=x.direction.first,o=x.direction.original
  const names={original:'원래 방향',first:'하프의 첫 판단 · 180°',x:'하프의 첫 판단 · x만 반전',individual:'구간마다 다시 판단'}
  const v=x.picture
  const regular=g.regular[s.kind].direction
  const long=g.throughExtra[s.kind].direction
  return graphToolbar(graphLevel(s)+graphPick(s,'angle','360 자료',graphFrames))+
    cards(stat('하프에서 방향 확정',box(r.locked,r.halves),num(r.games)+'경기에서 한 번 이상 회전'),
      stat('방향을 돌린 장면',box(m.turn,x.n),graphActions[s.kind]+' · '+graphScopes[s.scope]),
      stat('공 차이 50m 초과',num(o.far)+' → '+num(m.far),num(m.n)+'개에서 공 관측','warn'),
      stat('보완 후 선수 위치 대조',share(m[s.angle],v.reference),box(m[s.angle],v.reference)+'개가 2m 이내'))+
    panel('공 위치와 선수 배치가 같은 방향을 가리킬까',
      table('방향 보완별 위치 차이',['조건','회전·반전','공 중앙값','공 90백분위','50m 초과','공 2m 이내','선수 2m 이내','압박 변화','지원 변화'],Object.entries(names).map(([k,title])=>{
        const q=x.direction[k]
        return [title,num(q.turn),graphM(q.median),graphM(q.p90),num(q.far),box(q.two,q.n),box(q[s.angle],v.reference),num(q.pressChange),num(q.supportChange)]
      }))+
      `<p>첫 판단을 유지하면 공의 위치 차이가 1mm 넘게 줄어든 장면 ${num(m.better)}개, 커진 장면 ${num(m.worse)}개, 같은 범위 안에 머문 장면 ${num(m.unchanged)}개입니다. 선수 위치 비교에는 ${graphFrames[s.angle]}을 적용했습니다. 공의 비교 기준은 사건 기록 그대로입니다.</p>`+
      note('일부 경기의 차이가 큰 것을 보고 추가한 검사입니다. 다른 탭은 처음 결과를 유지했습니다. 압박과 지원은 상대 거리 위주인 기본 0.85m 조건을 재실행했습니다. 다른 전술 판정에서도 방향이 무관하다고 볼 수 없습니다.'),
      '양 팀의 평균 가로 위치 차이가 3m 이상이면 수비 팀이 있는 쪽으로 공격한다고 추정했습니다. 골대나 공, 사건 위치와 결과는 방향 선택에서 제외했습니다.')+
    panel('전후반 결과를 연장에 적용할 수 있을까',
      table('전후반과 연장의 공 위치 차이',['시간','공 비교','기본 50m 초과','보완 50m 초과','차이 감소','차이 증가'],[
        ['전후반',num(regular.first.n),num(regular.original.far),num(regular.first.far),num(regular.first.better),num(regular.first.worse)],
        ['연장만',...['n','original','far','better','worse'].map(k=>k==='original'?num(long.original.far-regular.original.far):num(long.first[k]-regular.first[k]))]
      ])+
      note('연장 위치 구간은 세 경기에만 있습니다. 전후반 슛의 큰 차이는 줄었으나 연장전 두 경기에서는 반대로 커졌습니다. 연장전의 팀·선수 위치를 확정하기 전 추가 근거가 필요합니다.',true)+
      go('football?tab=graph&view=extra','같은 세 경기의 팀·등번호 점검'),
      '선택한 경기 구분에서 전후반과 연장을 따로 계산했습니다.')+
    details('첫 판단은 어떻게 정했나',
      `<p>각 구간의 첫 1초 중 두 팀 모두 8명 이상인 시각이 15개 이상이어야 합니다. 평균 위치 차이의 중앙값을 구하고 3m 미만이면 방향을 보류합니다. 각 하프에서 처음 확정된 방향을 그 뒤의 장면에 썼습니다. 같은 원 사건은 한 번만 반영했습니다.</p>
       <p>이 경기 구분 전체 ${num(r.n)}개 구간에서 방향을 못 정한 구간은 ${num(r.empty)}개이며, 사건 전 1초가 부족한 ${num(r.short)}개가 포함됩니다. 구간마다 새로 정한 방향과 하프에서 먼저 고정한 방향이 다른 곳은 ${box(r.opposed,r.both)}개였습니다. 모든 구간은 첫 1초 이후를 가려도 방향 결과가 같았습니다.</p>`)
}

const graphET={extra:'세 경기 연장',sameGames:'같은 세 경기 전후반',regular:'전체 전후반'}
function graphExtra(d,s){
  const source=d.extra[s.period].actions[s.kind]
  const t=source.same.checks,o=source.same.options.base,a=source.swap.options.base
  const policies={base:'원래 방향',x:'x만 반전',y:'y만 반전',rotate:'180° 회전',first:'하프 첫 판단'}
  const rows=Object.entries(graphET).map(([key,label])=>{
    const e=d.extra[key].actions[s.kind],q=e.same.checks
    return [label,num(e.n),box(q.shirt,e.n),box(q.closestTeam,q.clearest),box(q.closestNumber,q.ballAndActor),
      box(q.ownNear,q.keepers),box(e.same.options.base.responded,e.people),box(e.swap.options.base.responded,e.people)]
  })
  const steps=['same','swap'].flatMap(k=>Object.entries(policies).map(([policy,name])=>{
    const z=source[k].options[policy]
    return [k==='same'?'유지':'교환',name,box(z.responded,source.people),share(z.responded,source.people),
        box(z.person.two,z.person.n),graphM(z.person.median),graphM(z.ball.median)]
  }))
  return graphToolbar(graphPick(s,'kind','비교할 사건',graphActions)+graphPick(s,'period','대상 경기와 시간',graphET))+
    cards(stat('같은 사건의 위치 구간',num(source.n),graphET[s.period]+' · '+graphActions[s.kind]),
      stat('가장 가까운 선수',box(t.closestNumber,t.ballAndActor),'기록과 팀·번호 일치'),
      stat('공격 팀 골키퍼가 더 가까움',box(t.ownNear,t.keepers),'두 골키퍼와 공 확인','warn'),
      stat('팀을 교환하면',num(o.responded)+' → '+num(a.responded),num(source.people)+'개 중 2m 이내'))+
    panel('같은 팀과 같은 경기에서 전후반과 연장',
      table('연장 구간의 팀과 공 위치',['범위','구간','주체 등번호 확인','근접 팀','근접 팀·번호','공격 GK가 더 가까움','팀 유지','팀 교환'],rows)+
      note('연장 구간이 있는 세 경기는 일본·크로아티아, 모로코·스페인, 아르헨티나·프랑스입니다. 연장의 슛에서 팀 표기를 교환하면 360 배치는 더 많이 맞고, 공과 가까운 선수의 팀·번호 비교는 악화됩니다. 표기가 충돌하므로 연장의 선수별 귀속을 보류합니다.',true),
      'GK는 골키퍼입니다. 팀별 슛 수나 골 수만으로 위치의 신뢰도를 가릴 수 없어, 같은 경기의 전후반을 따로 남겼습니다.')+
    panel('팀 표기와 방향을 분리한 대조',
      table('팀과 방향별 비교',['팀','좌표','360과 2m 이내','비율','주체 2m 이내','주체 중앙값','공 중앙값'],steps)+
      `<p>가공 자료에서 유효한 등번호 ${num(t.numbers)}개 중 해당 팀의 경기 출전 명단에 있는 번호는 ${num(t.listed)}개입니다. 이 중 ${num(t.bothLists)}개는 상대 팀의 출전 명단에도 있습니다. 같은 선수가 장면마다 다시 등장하므로 서로 다른 선수 수와는 차이가 있습니다.</p>`+
      note('모든 조건에서 원래 360 방향을 사용했습니다. 번호는 해당 경기의 출전 기록으로만 대조했습니다. 이름과 구체적인 위치는 내보내지 않습니다. 같은 등번호가 확인되어도 실제로 그 위치에 있었다는 증거는 더 필요합니다.'),
      '주체는 같은 팀·번호로 연결한 선수의 위치와 StatsBomb 사건 지점의 차이입니다. 공은 가공 자료의 공 위치와 사건 지점의 차이입니다.')
}
function bindGraph(params){
  const accept=(k,options,alt)=>Object.hasOwn(options,params.get(k))?params.get(k):alt
  const d=F.graph
  const s={view:accept('view',graphViews,'plan'),kind:accept('kind',graphActions,'shot'),split:accept('split',graphSplits,'all'),
    scope:accept('scope',graphScopes,'regular'),angle:accept('angle',graphFrames,'ref'),set:accept('set',graphSets,'external'),
    radius:['1','2','5'].includes(params.get('radius'))?params.get('radius'):'2',period:accept('period',graphET,'extra'),
    rule:accept('rule',graphRoles,'press'),mode:accept('mode',graphOptions,'strict'),pool:accept('pool',graphPools,'joint'),
    tick:/^[0-6]$/.test(params.get('tick'))?Number(params.get('tick')):3}
  const root=$('#graph-body')
  const routes={plan:graphPlan,ball:graphBall,position:graphPosition,events:graphEvents,axes:graphAxes,
              games:graphGames,facing:graphFacing,extra:graphExtra}
  function read(){
    $$('[data-graph]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.graph===s.view)))
    const g=d.parts[s.split]
    root.innerHTML=routes[s.view](d,s,g,g[s.scope][s.kind])
    root.querySelectorAll('select').forEach(el=>el.onchange=()=>{
      s[el.id.slice(6)]=el.value
      const name=el.id
      read()
      $('#'+name)?.focus({preventScroll:true})
    })
    root.querySelectorAll('[data-graph-tick]').forEach(el=>el.onclick=()=>{
      s.tick=Number(el.dataset.graphTick)
      read()
      $('[data-graph-tick="'+s.tick+'"]').focus({preventScroll:true})
    })
  }
  $$('[data-graph]').forEach(el=>el.onclick=()=>{s.view=el.dataset.graph;read()})
  read()
}
