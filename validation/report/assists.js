const hoopRates=[['25','원본 · 약 25Hz'],['10','10Hz']]
const hoopClock=[
  ['before2','기록 2초 전'],['before1','기록 1초 전'],['base','기록 정수 초'],['precise','소수 초 보완'],
  ['after1','기록 1초 후'],['after2','기록 2초 후'],['short','2초 이내 수신'],['long','8초 이내 수신']
]
function hoopDelta(q){
  if(!Number.isFinite(q?.change))return '—'
  return fmt(100*q.change,2)+'%p'+(q.interval?' <small>['+q.interval.map(v=>fmt(100*v,2)).join(' ~ ')+']</small>':'')
}
function hoopPick(id,label,opts,fallback){
  return select('nba-'+id,label,opts,fallback)
}

function assistReview(d){
  const m=d.season,a=m.all,s=m.overlap,c=d.coverage,t=c.details,v=c.counts
  const settings=`<div class="toolbar">${hoopPick('assist-rate','판독 간격',hoopRates,'25')}
  ${hoopPick('anchor','득점 대조 조건',hoopClock,'base')}</div>
  <div id="nba-assist-result" aria-live="polite" class="stack"></div>`
  return panel('패스를 준 선수와 받은 선수가 모두 맞았나',
    note('NBA 2015–16 · 원본 추적 좌표를 앱에 먼저 넣고, 득점 기록을 나중에 대조했습니다. 중계 화면에서 선수와 공을 찾는 과정은 건너뜁니다.')+settings,
    `정규 시즌 ${num(m.games)}경기 중 움직임 기록이 연결된 ${num(m.tracked)}경기입니다. 앞선 패스와 돌파 검사 ${num(D.nba['25'].games)}경기도 포함합니다.`)+
    panel('시즌 기록은 얼마나 일관됐나',
      table('NBA 사건과 슛 기록 교차 확인',['범위','경기','사건','필드골 시도','득점 성공','어시스트','자유투 시도','쿼터 누적 점수 일치'],
        [['정규 시즌',m.games,a],['추적 연계',m.tracked,s]].map(([label,n,r])=>
          [label,num(n),num(r.all),num(r.fga),num(r.fgm),num(r.assisted),num(r.fta),box(r.equal,r.closed)]))+
      `<p>득점과 명시된 자유투 성공을 합쳐 복원한 최종 점수는 ${box(a.finalRebuilt,m.games)}경기, 슛 합본의 마지막 득점과 종료 점수는 ${box(a.finalCheck,m.games)}경기에서 일치했습니다. 두 자료의 원천은 같을 수 있습니다.</p>`+
      details('누락과 중복을 처리한 방법',`<p>전체 시즌에서 쿼터 종료가 아닌 가장 큰 사건 번호의 점수를 택하면 ${num(a.lastByIdMismatch)}경기가 어긋납니다. 자유투 ${num(a.unknownFT)}개는 결과 문구가 없어 미확인으로 남겼고, 종료 기록 없는 추가 쿼터 시작이 ${num(a.extraStarts)}건 있었습니다.</p>
        <p>두 자료에서 경기 ID와 사건 번호로 연결했습니다. 비교할 값이 중복된 ${num(a.extra)}행은 한 번씩만 셌습니다. 슛 차트 행이 없는 ${num(a.chartMissing)}시도는 시도 수에 포함하고 차트 위치 대조에서 제외했습니다. 같은 팀에서 득점자와 다른 두 번째 선수가 기록되고 AST 표기까지 확인된 경우만 어시스트로 봤습니다.</p>`))+
    panel('연속 관측을 복원한 범위',
      table('추적 기록 무결성',['원본 행','중복 행','서로 다른 시각','좌표 충돌 시각','관측 사용','선수 10명과 공','공백 0.55초 초과'],
        [[v.raw,v.duplicates,v.distinct,v.conflicted,t.usable,t.complete,t.gaps].map(num)])+
      `<p>${num(c.gamesWithConflict)}경기에서 중복된 관측값이 서로 달랐습니다. 해당 시각은 보류하고 같은 장면 안에서만 연결했습니다. 경기 시계가 멈춘 이웃 관측 ${num(t.stops)}쌍과 되돌아간 ${num(t.reverse)}쌍이 있습니다.</p>`+
      details('입력과 대조 시계의 차이',`<p>물리 시각으로 이어진 구간의 합은 ${fmt(t.liveMs/3600000,1)}시간입니다. 중단 중에도 움직임이 담길 수 있습니다. 득점 시각을 원본 묶음의 같은 사건 번호에서 찾을 수 있던 경우는 ${num(c.packets.inside)}건, 해당 묶음 밖에 있었던 경우는 ${num(c.packets.outside)}건입니다. 패스 대조에 묶음 번호는 사용하지 않았습니다.</p>
        <p>기존 입력과 대용량 입력을 ${num(d.parity.cases)}개 구간 ${num(d.parity.frames)}개 시점에서 비교했습니다. 접촉·점유와 ${num(d.parity.events)}개 이동 사건의 시각·선수가 모두 일치했습니다.</p>`),
      '실제 상영 시간과 경기 시계는 다릅니다. 약 25Hz와 10Hz는 같은 원본에서 대조했습니다.')
}

function assistAt(d,key,rule){
  const m=d.modes[key],a=m.rules[rule].named,b=m.rules[rule].solo,z=m.uncertain
  const labels={unobserved:'시계 연결 실패',nohistory:'앞선 이동 없음',cut:'장면 단절',late:'수신 시각 범위 밖',
    change:'상대에게 점유 이동',gap:'관측 공백 후보',reused:'다른 득점에 이미 배정',pass:'패스 연결'}
  const rates=hoopClock.map(([k,n])=>{
    const q=m.rules[k],r=q.named
    return [k===rule?'<strong>'+n+'</strong>':n,num(r.timed),num(r.linked),countpct(r.pair,r.goals),
      k==='base'?'기준':hoopDelta(z.time[k]),countpct(q.solo.linked,q.solo.goals)]
  })
  return cards(stat('어시스트 쌍 일치',share(a.pair,a.goals),box(a.pair,a.goals)+'건 · 전체 기준'),
    stat('수신자만 대조',share(a.target,a.goals),box(a.target,a.goals)+'건 · 득점자'),
    stat('패스까지 연결',share(a.linked,a.goals),box(a.linked,a.goals)+'건 · 두 사람 미검증'),
    stat('어시스트 없는 득점',share(b.linked,b.goals),box(b.linked,b.goals)+'건에도 패스 연결','warn'))+
    bars([['득점과 시계 연결',ratio(a.timed,a.goals),box(a.timed,a.goals)],
          ['패스 연결',ratio(a.linked,a.goals),box(a.linked,a.goals)],
          ['같은 팀의 패스',ratio(a.same,a.goals),box(a.same,a.goals)],
          ['수신자가 득점자',ratio(a.target,a.goals),box(a.target,a.goals)],
          ['두 선수 모두 일치',ratio(a.pair,a.goals),box(a.pair,a.goals)]])+
    note(`어시스트 없는 득점에서도 ${num(b.target)}건은 직전 패스의 수신자가 득점자였습니다. 단순히 패스를 주고받았다고 해서 어시스트를 부여할 수는 없습니다.`,true)+
    details('연결이 끊긴 이유',table('NBA 패스 이전 상태',['마지막 상태','어시스트 있음','어시스트 없음'],Object.entries(labels).map(([k,title])=>
      [title,num(a['reason_'+k]),num(b['reason_'+k])]))+
      `<p>같은 조건에서 가장 최근의 패스 한 개만 봅니다. 앞서 연결한 패스는 다시 쓰지 않습니다. 이전 어시스트의 두 사람을 대신 대입하면 ${countpct(a.placeboHits,a.placeboBase)}, 같은 표본에서 실제 두 사람은 ${countpct(a.trueCommon,a.placeboBase)}가 맞았습니다.</p>`)+
    `<h3>어느 시점에서 패스를 되짚었나</h3>`+
    table('득점 시계와 마지막 패스',['시각 또는 수신 범위','시계 연결','패스 연결','쌍 일치 / 전체','기준과 차이 · 95% 구간','무도움 득점 중 패스 연결'],rates)+
    `<p>주 기준은 기록 정수 초입니다. 같은 쿼터에서 차이가 0.55초 이내인 가장 가까운 시각을 찾고 동률이면 먼저 나온 시점을 씁니다. 그때까지 확인된 마지막 이동이 패스이고 수신 후 5초 이내여야 합니다. 표에서는 시각과 수신 범위 중 한 가지만 바꿉니다.</p>
    <p>기준 조건의 95% 구간은 ${range(z.pair.interval)}입니다. 10Hz와 원본의 차이는 ${hoopDelta(d.modes['10'].uncertain.speed)}입니다. 같은 경기끼리 묶어 ${num(d.repetitions)}번 복원 추출했습니다.</p>`+
    details('고정 조건의 시계 품질과 경기 중복',table('단절 우선 분류',['정수 초 조건','두 선수 일치','패스 연결','어시스트 득점','일치율'],
      [['clean','뚜렷한 시간 이상 없음'],['edge','장면 앞뒤 1초 이내'],['stopped','시계 정지·반복'],['missing','연결 불가']].map(([k,title])=>{
        const r=m.parts.location[k];return [title,num(r?.pair??0),num(r?.linked??0),num(r?.goals??0),share(r?.pair,r?.goals)]
      }))+
      table('공격 구간 자료와 중복',['정수 초 조건','경기 수','두 선수 일치','어시스트 득점','전체 대비 일치율'],
        [['common','PLOS 표본과 겹침'],['more','추가 경기']].map(([k,label])=>{
          const g=m.groups[k];return [label,num(g.games),num(g.pair),num(g.named),share(g.pair,g.named)]
        }))+
      `<p>이 모드에서 읽은 ${num(m.counts.frames)}개 시점 중 공 접촉 후보는 ${num(m.counts.contacts)}개, 제어 확인은 ${num(m.counts.controls)}개, 전체 패스 출력은 ${num(m.counts.events.pass)}개입니다. 패스 전수의 정밀도를 나타내는 표는 아닙니다.</p>`)+
    `<div class="controls">${go('basketball?view=ranking&hz='+key,'동료 선택과 선수별 차이')}${D.arcs?go('basketball?view=chain&hz='+key,'림 접근에서 되짚기'):''}</div>`
}


function assistOptions(){
  return panel('동료 네 명 중 누가 공을 받았나',
    `<div class="toolbar">${hoopPick('rank-rate','판독 간격',hoopRates,'25')}
      ${hoopPick('rank-time','추천 시각',[['decision','패스 출발'],['early','출발 0.4초 전']],'decision')}</div>
    <div id="nba-rank" aria-live="polite" class="stack"></div>`,
    '전체 기록에서 두 선수의 연결이 맞고 동료 넷과 상대 다섯의 위치가 모두 있는 시점을 봅니다. 실제 선택과 얼마나 겹쳤는지를 측정합니다.')+
    panel('선수별로 어느 단계에서 누락됐나',
    `<div class="toolbar">
    ${hoopPick('role','판독할 선수',[['helper','패스를 준 선수'],['actor','득점한 선수']],'helper')}
    ${hoopPick('limit','어시스트 표본',[['25','25건 이상'],['50','50건 이상'],['100','100건 이상'],['1','전체']],'25')}
    ${hoopPick('sort','정렬',[['volume','기준 건수 많은 순'],['low','쌍 일치율 낮은 순'],['high','쌍 일치율 높은 순']],'volume')}
    </div>
    <div id="nba-person" class="stack" aria-live="polite"></div>`+
    details('선수별 비율을 읽는 방법',`<p>표의 P 번호는 자료 안에서만 쓰는 같은 선수의 구분 번호입니다. 실제 등번호와 무관합니다. 두 역할 모두 어시스트로 연결된 득점만 포함합니다. 추천은 출발 순간의 순위로 고정합니다.</p>
    <p>선수별 기회 수, 역할, 코트와 강팀 상대 비중이 다릅니다. 이 비율은 전술판이 그 선수의 실제 연결을 알아본 정도로, 경기력이나 다른 동료에게 줬을 때의 득점 가능성을 평가하지 않습니다.</p>`),
    '정수 초와 수신 후 5초를 적용하고, 위의 판독 간격만 공유합니다.')
}

function assistChoiceTable(d,key,when){
  const mode=d.modes[key],a=mode.rules.base.named,n=a[when],timing=when==='decision'
  const count=k=>a[when+'_'+k],z=mode.uncertain
  const methods=[['first','전술판 1위'],['near','보내는 선수와 가까운 순'],['open','가장 가까운 수비와 먼 순'],
    ['forward','공격할 림에 가까운 순'],['flip','공격 방향을 바꾼 전술판']]
  const total=n=>n??0
  const tableRows=methods.map(([k,title])=>[title,num(count(k)),share(count(k),n),
    k==='first'?'기준':timing?hoopDelta(z.preference[k]):fmt(100*(count('first')-count(k))/n,2)+'%p'])
  const subset=[['range','패스 거리',[['under3','3m 미만'],['under6','3~6m 미만'],['long','6m 이상']]],
    ['mark','받는 선수와 수비 간격',[['tight','1.5m 미만'],['medium','1.5~3m 미만'],['open','3m 이상'],['no','미관측']]]]
  return cards(stat('순위 대조 가능',share(n,a.goals),box(n,a.goals)+'건 · 전체 도움 득점'),
    stat('1위가 득점자',share(count('first'),n),box(count('first'),n)+'건 · 대조 가능'),
    stat('상위 두 명에 포함',share(count('two'),n),box(count('two'),n)+'건 · 대조 가능'),
    stat('전체 중 1위 일치',share(count('first'),a.goals),box(count('first'),a.goals)+'건 · 누락 포함'))+
    table('동료 선택지 비교',['추천 규칙','적중','1위 적중률','전술판에서 해당 규칙을 뺀 차이'],tableRows)+
    `<p>모두 같은 장면에서 동료 4명을 비교했습니다. 무작위로 한 명을 고르면 기대 비율은 25%입니다. ${timing?'출발 순간 적중률의 경기 단위 95% 구간은 '+range(z.first.interval)+'입니다.':'패스를 보낸 선수가 당시 공을 제어한 것으로 확인된 '+num(a.observedControl)+'건 중 1위 적중은 '+countpct(a.controlledHit,a.observedControl)+'입니다.'}</p>
    <p>두 시각을 모두 볼 수 있었던 ${num(a.common)}건에서 0.4초 전 적중률은 ${share(a.earlyHit,a.common)}, 출발 순간은 ${share(a.lateHit,a.common)}입니다. 차이는 ${hoopDelta(z.prior)}입니다.</p>`+
    note('실제 출발자와 시점을 사후에 알아낸 뒤 그때의 순위를 다시 계산했습니다. 성공한 공격만으로 가장 좋은 패스, 작전 성공 확률이나 경기의 인과관계를 알 수는 없습니다.',true)+
    details('거리와 수비 간격에 따른 차이',subset.map(([k,label,items])=>table('동료 순위와 '+label,
      [label,'쌍 일치','대조 가능','1위 일치','상위 두 명','가장 가까운 동료'],
      items.flatMap(([tag,title])=>{
        const q=mode.parts[k][tag]
        if(!q)return []
        return [[title,num(q.pair),num(total(q[when])),countpct(q[when+'_first'],q[when]),
          countpct(q[when+'_two'],q[when]),countpct(q[when+'_near'],q[when])]]
      }))).join('')+
      `<p>두 거리 구간은 패스 출발 시점 기준입니다. 28×15m로 변환했습니다. 쿼터별로 좌우 팀 중심에서 공격할 림을 추정했습니다. 방향 차이가 1피트 미만인 쿼터는 ${num(d.coverage.weakDirection)}개, 방향을 정하지 못한 쿼터는 ${num(d.coverage.unknownDirection)}개입니다.</p>`)
}

function bindAssists(d,params){
  const value=k=>$('#nba-'+k).value
  const init=params.get('hz')==='10'?'10':'25'
  for(const k of ['assist-rate','rank-rate'])$('#nba-'+k).value=init
  if(hoopClock.some(([k])=>k===params.get('clock')))$('#nba-anchor').value=params.get('clock')
  if(params.get('when')==='early')$('#nba-rank-time').value='early'
  if(params.get('role')==='actor')$('#nba-role').value='actor'
  const prior=()=>$('#nba-assist-result').innerHTML=assistAt(d,value('assist-rate'),value('anchor'))
  let pageNo=0
  const people=()=>{
    const role=value('role')
    const minimum=Number(value('limit'))
    const rows=d.modes[value('rank-rate')].players.filter(q=>q.role===role&&q.goals>=minimum)
    const sort=value('sort')
    rows.sort((a,b)=>(sort==='volume'?0:(sort==='low'?1:-1)*(a.pair/a.goals-b.pair/b.goals))||b.goals-a.goals||a.tag.localeCompare(b.tag))
    const size=12,pages=Math.max(1,Math.ceil(rows.length/size))
    pageNo=Math.max(0,Math.min(pageNo,pages-1))
    const small=rows.slice(size*pageNo,size*(pageNo+1))
    $('#nba-person').innerHTML=`<div class="controls">
      <button id="nba-back" ${pageNo?'':'disabled'}>이전 선수</button>
      <span>${num(rows.length)}명 · ${num(pageNo+1)} / ${num(pages)}쪽</span>
      <button id="nba-next" ${pageNo<pages-1?'':'disabled'}>다음 선수</button></div>`+
      table('NBA 어시스트 역할별 검출',['구분','경기','기준','시계 연결','패스 도달','수신자 일치','쌍 일치','출발 1위 / 대조 가능','상위 두 명'],
        small.map(q=>[esc(q.tag),num(q.games),num(q.goals),num(q.timed),num(q.linked),num(q.target),countpct(q.pair,q.goals),
          countpct(q.decision_first,q.decision),countpct(q.decision_two,q.decision)]))
    for(const [k,j] of [['back',-1],['next',1]])$('#nba-'+k).onclick=()=>{
      pageNo+=j
      people()
      const button=$('#nba-'+k)
      ;(button.disabled?$('#nba-'+(k==='back'?'next':'back')):button).focus()
    }
  }
  const choices=()=>$('#nba-rank').innerHTML=assistChoiceTable(d,value('rank-rate'),value('rank-time'))
  for(const k of ['assist-rate','anchor'])$('#nba-'+k).onchange=prior
  $('#nba-rank-time').onchange=choices
  for(const k of ['role','sort','limit','rank-rate'])$('#nba-'+k).onchange=()=>{
    pageNo=0
    if(k==='rank-rate')choices()
    people()
  }
  prior()
  choices()
  people()
}

