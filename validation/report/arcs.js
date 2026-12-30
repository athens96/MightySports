const nbaModels=[['xyz','높이와 움직임'],['plane','평면 이동과 배치'],['radius','림 거리']]
const nbaLinkModes=[['main','기준 · 시차 1.5초, ±2초'],['narrow','좁게 · 시차 1.5초, ±1초'],
  ['zero','시차 보정 없이 ±2초'],['shift','추가로 15초 이동']]
const nbaGroup={dunk:'덩크',close:'레이업·팁',hook:'훅',jump:'점프·페이드어웨이',three:'3점',other:'기타'}
function arcReview(d){
  const t=d.setup
  return panel('공이 림을 지나면 득점으로 볼 수 있을까',
    note('별도 오프라인 실험 · 선수 신원과 공 높이가 주어진 좌표를 분석했습니다. 앱의 영상 판독이나 실시간 자동 득점 기능으로 해석할 수 없습니다.',true)+
    `<div class="toolbar">${hoopPick('model','림 판독 방식',nbaModels,'xyz')}
    ${hoopPick('window','대조 시각',nbaLinkModes,'main')}</div>
    <div id="nba-shot-score" class="stack" aria-live="polite"></div>`,
    `학습 ${num(t.learn)}경기와 설정 ${num(t.tune)}경기를 제외한 ${num(d.holdout)}경기입니다. 원본에서 림에 4피트 이내로 접근한 후보 ${num(d.candidates)}개를 조사했습니다.`)+
    panel('시점이 맞아도 슈터와 결과가 다를 수 있습니다',
    `<div id="nba-shot-detail" class="stack" aria-live="polite"></div>`+
    details('후보를 고른 조건과 자료 분할',
      `<p>경기 ID 순서로 학습·설정·최종 검증 경기를 분리했습니다. 같은 팀과 선수가 반복됩니다. 두 학습 모형은 나무 64개로 후보를 시도 아님, 미스, 성공으로 분류했습니다. 아래는 설정용 ${num(t.tune)}경기에서 고른 판독 기준입니다.</p>`+
      table('학습용과 별도인 설정 경기',['방식','시도 기준','성공 기준','설정 시도 F1','설정 성공 F1'],
      nbaModels.map(([k,title])=>{
        const e=t.selection[k],cut=x=>k==='radius'?fmt(x/100,2)+'피트 이내':pct(x/100,0)+' 이상'
        return [title,cut(e.attempt),cut(e.make),pct(e.shots.f1),pct(e.scored.f1)]
      }))+
      `<p>시도 기준은 전체 나무 중 시도 또는 득점 표, 성공 기준은 시도 표 중 성공 표의 비율입니다. 림 거리 방식은 림 중심과의 3차원 거리 하나만 사용합니다. 모든 방식은 높이로 후보를 먼저 찾습니다. 평면 비교에서는 그 이후 분류에만 높이를 빼고 선수 배치와 시계 정지 여부를 씁니다.</p>
       <p>코트는 94×50피트, 림은 양 끝에서 5.25피트, 높이는 10피트입니다. 림과의 거리가 주변보다 가까운 시점을 골라 0.6초 이내 중복 후보를 제거합니다. 1.6초 전부터 1.28초 뒤까지 19개 시점의 관측을 봅니다. 처리 시각의 상한을 보장하지 않습니다.</p>
       <p>슈터 추정은 공이 올라가기 전 같은 장면에서 8.5피트 아래였던 마지막 시각과 직전 0.24초를 사용합니다. 공과 몸이 5.5피트보다 멀거나 충분한 기록이 없으면 보류합니다. 슛 위치는 차트와 이때의 선수 위치 차이입니다.</p>`),
    '아래 표는 선택한 판독 방식의 기준 시각 결과입니다. 선수와 성공 여부를 보기 전에 시계만으로 한 번씩 대응했습니다.')
}

function shotOverview(d,selected,rule){
  const q=d.models[selected].rules[rule],a=q.shots,b=q.scored,c=q.stats
  const rows=key=>nbaModels.map(([k,title])=>[title,d.models[k].rules[rule][key]])
  return cards(stat('필드골 시도 연결',box(a.tp,a.ref),share(a.tp,a.ref)+' · 전체 시도'),
    stat('득점 연결',box(b.tp,b.ref),share(b.tp,b.ref)+' · 자유투 제외'),
    stat('시도·슈터·결과 모두 일치',share(c.exact,a.ref),box(c.exact,a.ref)+'건'),
    stat('복수 연결 가능',share(c.ambiguous,a.tp),box(c.ambiguous,a.tp)+'건 · 시각 기준','warn'))+
    `<div class="grid split"><div><h3>필드골 시도</h3>${performance('림 접근과 필드골 시도',rows('shots'))}</div>
    <div><h3>득점 성공</h3>${performance('림 접근과 득점',rows('scored'))}</div></div>`+
    note(`성공으로 부른 ${num(b.pred)}개 중 미스로 기록된 시도 ${num(c.missMade)}개와 시도에 대응하지 않는 ${num(c.unpairedMade)}개가 있었습니다. 시도 전체의 미연결 출력 ${num(a.fp)}개 중 ${num(c.nearFree)}개는 자유투 기록과 같은 쿼터, 0.5초 이내입니다. 해당 자유투를 찾았다는 뜻은 아닙니다.`)+
    table('실제 슛과 시간 이동 대조',['기록 시계 조건','시도 일치','주변 대안 없음','슈터 일치 / 전체 시도','시도 F1','성공 F1'],nbaLinkModes.map(([k,name])=>{
      const g=d.models[selected].rules[k]
      return [k===rule?'<strong>'+name+'</strong>':name,num(g.shots.tp),num(g.shots.tp-g.stats.ambiguous),
        countpct(g.stats.actor,g.shots.ref),pct(g.shots.f1),pct(g.scored.f1)]
    }))+
    `<p>같은 쿼터 안에서 기록 순서를 보존했습니다. 연결 수를 최대화하고 시간 차이의 합을 최소화했습니다. 기준은 림에 접근한 경기 시계가 득점표의 남은 시간보다 1.5초 많을 때입니다. 15초 이동은 우연히도 겹칠 수 있는 정도를 보는 대조입니다.</p>`+
    `<p>블록과 에어볼 등 림에 접근하지 못한 시도도 분모에 남겼습니다. ${scope}</p>`
}

function shotDetail(d,k){
  const v=d.models[k].rules.main,c=v.stats,a=v.shots,b=v.scored,q=v.distributions,z=v.intervals
  const dist=(r,n)=>r?fmt(r.q[2],n):'—'
  const compare=nbaModels.filter(([tag])=>k!==tag)
  return table('슛 시각과 신원 검증',['확인 단계','일치 / 분모','비율'],[
    ['시도와 연결한 뒤 슈터 확인',c.actor,a.tp],['시간상 대안이 없는 연결에서 슈터 확인',c.cleanActor,a.tp-c.ambiguous],
    ['공격 팀과 림 방향 일치',c.hoop,a.tp],['추정 슈터의 소속 일치',c.team,a.tp],['득점과 슈터 일치',c.madeActor,b.ref],
    ['슛 위치 3피트 이내',c.within3,q.place.n],['슛 위치 6피트 이내',c.within6,q.place.n]
  ].map(([name,a,b])=>[name,box(a,b),share(a,b)]))+
  `<p>시계로 연결한 ${num(a.tp)}시도의 실제 시차 중앙값은 ${fmt(q.timing.q[2]/1000,2)}초입니다. 림에 도달한 순간의 경기 시계에서 득점표의 정수 초를 뺐습니다. 슈터까지 일치하고 차트가 있는 ${num(q.correct.n)}건에서 위치 차이 중앙값은 ${dist(q.correct,2)}피트, 좌우를 반대로 읽으면 ${dist(q.reverse,2)}피트입니다.</p>`+
  table('필드골 유형과 일치',['유형','기준 시도','시각 일치','슈터까지 일치 / 시도','결과까지 일치 / 시도','득점 일치 / 득점'],Object.entries(nbaGroup).flatMap(([key,label])=>{
    const g=v.groups[key]
    return g.ref?[[label,num(g.ref),num(g.linked),countpct(g.actor,g.ref),countpct(g.allThree,g.ref),countpct(g.positive,g.made)]]:[]
  }))+
  details('주요 지표의 95% 구간',
    `<p>${num(d.holdout)}경기를 ${num(d.repetitions)}번 복원 추출해 같은 경기의 차이를 계산했습니다. 기준 시도 F1의 범위는 ${range(z.shots.interval)}, 득점 F1은 ${range(z.scored.interval)}입니다.</p>`+
    table('림 판독 방법 간 차이',['현재 방식에서 뺀 대조','시도 F1 차이','득점 F1 차이'],compare.map(([tag,title])=>
      [title,hoopDelta(z['shots_'+tag]),hoopDelta(z['scored_'+tag])]))+
    `<p>복수 연결 가능은 이 시도나 이 후보 중 적어도 하나에 같은 시간 범위의 다른 대응이 있었음을 뜻합니다. 유일하게 대응 가능한 경우에도 관측된 슈터나 실제 사건이 다른 경우가 있습니다.</p>`)+
  `<div class="controls">${go('basketball?view=chain&model='+k,'이 슛에서 득점 직전 패스 확인')}</div>`
}

function arcPassReview(d){
  return panel('득점 기록 없이 어디까지 복원할 수 있나',
    note('검증용 좌표 실험입니다. 공의 높이와 선수 번호를 알고 림 근처의 궤적에서 시각을 정합니다. 경기 기록은 마지막에 비교할 때만 씁니다.')+
    `<div class="toolbar">${hoopPick('bridge-model','림 판독 방식',nbaModels,'xyz')}
      ${hoopPick('bridge-rate','패스 판독 간격',hoopRates,'25')}</div>
    <div id="nba-chain" aria-live="polite" class="stack"></div>`,
    `최종 ${num(d.holdout)}경기에서 같은 앱의 패스 목록을 두 가지 시각으로 되짚었습니다. 림 후보는 항상 원본 계측 주기로 계산합니다.`)
}

function arcChain(d,k,hz){
  const m=d.models[k],row=m.chain[hz],g=row.totals,direct=row.regular
  const a=row.anyPass,b=row.verified
  const reasons={unmatched:'대응하는 필드골 시도 없음',miss:'실제로는 슛 실패',solo:'어시스트 미기록',receiver:'받은 선수 불일치',sender:'준 선수 또는 팀 불일치',hit:'득점과 두 선수 일치'}
  const ratioRow=(label,z,n,normal,better,change)=>[label,num(z),countpct(normal,n),countpct(better,n),hoopDelta(change)]
  return cards(stat('도움 득점 기준',num(g.named),'필드골로 득점한 기록'),
     stat('림과 연결된 도움 득점',share(g.namedSeen,g.named),box(g.namedSeen,g.named)+'건 · 성공 판정 전'),
     stat('슈터까지 대조한 정밀도',pct(b.rates.precision),box(b.rates.tp,b.rates.pred)+'건 · 제안 기준'),
     stat('슈터까지 대조한 재현율',pct(b.rates.recall),box(b.rates.tp,b.rates.ref)+'건 · 기록 기준','warn'))+
    `<h3>① 시간을 고른 효과</h3>`+
    table('득점표의 시각과 실제 공에 의한 시각',['기준 기록','전체 건수','득점표 정수 초','림 접근 시각','변화 · 95% 구간'],[
      ratioRow('어시스트 쌍 일치',g.named,g.named,direct.named.pair,g.namedRight,row.change),
      ratioRow('어시스트 없는 득점에 패스 연결',g.solo,g.solo,direct.solo.linked,g.soloLinked,row.soloChange)])+
    `<p>두 시각에서 모두 맞은 패스는 ${num(row.cross.both)}개, 림 기준에서만 맞은 패스는 ${num(row.cross.new)}개, 득점표 시각에서만 맞은 패스는 ${num(row.cross.lost)}개입니다. 양쪽 모두 못 맞춘 ${num(row.cross.neither)}개도 분모에 남겼습니다.</p>`+
    note('위 비교에는 맞힌 슛인지 예측하기 전의 시도 후보를 씁니다. 어시스트가 없는 득점의 직전 패스도 실제 패스일 수 있습니다. 연결됐다고 어시스트로 확정하지 않습니다.',true)+
    `<h3>② 성공 판정과 두 선수까지 검증</h3>`+
    performance('판독한 성공 슛에서 실제 어시스트 복원',[
      ['성공 후보와 직전 패스',a.rates],['추정 슈터·공격 팀도 일치할 때',b.rates]])+
    `<p>성공으로 판독한 ${num(m.rules.main.scored.pred)}개 중 확인할 수 있던 마지막 제어 이동이 해당 장면의 패스였고 수신 후 5초 이내인 경우를 첫 줄에 놓았습니다. 두 번째 줄에서는 패스의 수신자가 궤적으로 추정한 슈터이고 소속과 공격할 림까지 일치하는 경우만 남겼습니다.</p>
    <p>실제 필드골 성공, 어시스트 기록, 준 선수와 받은 선수의 순서가 모두 맞아야 적중입니다. 두 번째 줄의 경기 단위 95% 구간은 정밀도 ${range(b.intervals.precision.interval)}, 재현율 ${range(b.intervals.recall.interval)}입니다.</p>`+
    table('도움 후보가 어긋난 원인',['한 건당 한 원인','성공 후보와 패스','슈터·팀 추가 확인'],Object.entries(reasons).map(([kind,name])=>
      [name,num(a.reasons[kind]),num(b.reasons[kind])]))+
    details('결과를 어디까지 해석할 수 있나',`<p>두 방법 모두 추정 시각 이전에 전술판에서 확인된 마지막 패스만 사용했습니다. 그 사이에 다른 팀으로 점유가 넘어가거나 장면이 끊기면 보류합니다. 기록 시각 방식은 득점끼리, 림 방식은 슛 시도 후보끼리 같은 패스를 중복 사용하지 않습니다. 기준 시각 외에 후보 수가 다른 영향도 섞여 있습니다.</p>
      <p>실제 어시스트에서 마지막 패스가 맞았던 장면의 수신부터 림까지 걸린 시간 중앙값은 ${fmt(row.lag.q[2]/1000,2)}초입니다. 공이 림으로 향하기 전 접촉 추정부터 림까지의 중앙값은 ${fmt(row.duration.q[2]/1000,2)}초입니다. 공식 패스나 릴리스 시각에 대한 프레임 정답은 없습니다.</p>`)+
    `<div class="controls">${go('basketball?view=arcs&model='+k,'림과 슈터 검증')}${D.assists?go('basketball?view=assists&hz='+hz,'정수 초와 시각 오차 대조'):''}</div>`
}

function bindArcs(d,params){
  const val=k=>$('#nba-'+k).value
  if(nbaModels.some(([k])=>params.get('model')===k))for(const k of ['model','bridge-model'])$('#nba-'+k).value=params.get('model')
  if(params.get('hz')==='10')$('#nba-bridge-rate').value='10'
  if(nbaLinkModes.some(([k])=>params.get('window')===k))$('#nba-window').value=params.get('window')
  const update=()=>{
    $('#nba-shot-score').innerHTML=shotOverview(d,val('model'),val('window'))
    $('#nba-shot-detail').innerHTML=shotDetail(d,val('model'))
  }
  const transfer=()=>$('#nba-chain').innerHTML=arcChain(d,val('bridge-model'),val('bridge-rate'))
  for(const k of ['model','window'])$('#nba-'+k).onchange=update
  for(const k of ['bridge-model','bridge-rate'])$('#nba-'+k).onchange=transfer
  update()
  transfer()
}

