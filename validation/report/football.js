function eventMetrics(hz) {
  const matched=groups['skill-'+hz+'-observed'],wing=matched.wing,tx=matched.regainInFive
  const l=matched.line
  const base=F.controls[SK],alt=F.controls['skill-5-observed']
  const dif=F.paired.find(t=>t.firstTag===SK)
  const off=F.alignment
  return cards(
    stat('완료 패스 재현율',pct(matched.summary.recall),box(matched.summary.tp,matched.summary.ref)+'건'),
    stat('라인 돌파 확인 비율',pct(matched.confirmedLine),box(l.tp,matched.linePositive)+'건 · 전체 양성 기준','warn'),
    stat('측면 교차 움직임',pct(wing.recall),box(wing.tp,wing.ref)+'건 · 기준 동작 중'),
    stat('공 회수 재현율',pct(matched.recovery.recall),box(matched.recovery.tp,matched.recovery.ref)+'건','warn')
  )+
  panel('공을 주고받은 기록',performance('패스와 회수',[
    ['완료 패스',matched.summary],['경로 분석까지 가능',matched.ledger],['공 회수 · recovery',matched.recovery],
    ['오버랩·언더랩',wing],['교차 시각은 구간 안에서만',matched.wingInside],['측면 선수 두 명만 일치',matched.wingPair],
  ])+
  `<p>완료 패스는 같은 전후반과 팀에서 두 선수와 출발 시각이 ±0.6초 안에 맞아야 합니다. 회수는 팀과 선수, 시각을 확인합니다. 측면 움직임은 공 소유자와 주자, 교차 유형까지 맞고 교차가 기준 구간 앞뒤 0.6초 이내인 경우입니다.</p>
   <p>5초 이내 재탈환은 양쪽의 회수가 연결되고 이후 소유 여부까지 검토할 수 있던 ${num(tx.n)}개만 비교했습니다. 기준 양성 ${num(tx.ref)}개 중 ${num(tx.tp)}개를 찾았습니다. 표본이 작습니다.</p>`,
    `SkillCorner 20경기 · 감지 좌표 ${hz}Hz · ${scope}`)+
  panel('수비 라인 돌파',`<div class="grid">
    ${bars([['돌파 여부까지 비교 가능',ratio(l.n,matched.lineKnown),box(l.n,matched.lineKnown)+'건 · 표기가 있는 완료 패스 중'],
            ['비교 가능한 돌파 중 확인',l.recall,box(l.tp,l.ref)+'건'],['전체 돌파 중 확인',matched.confirmedLine,box(l.tp,matched.linePositive)+'건','warm']])}
    <div class="stack">${note(`비교 가능한 장면에서 프로그램이 돌파로 판정한 ${num(l.pred)}건 중 ${num(l.tp)}건이 맞았습니다. 정밀도 ${pct(l.precision)}는 패스가 매칭되고 양쪽 모두 판정할 수 있었던 일부 구간의 수치입니다.`)}
     <p>공급사가 돌파 여부를 표기한 패스 ${num(matched.lineKnown)}건 중 ${num(matched.lineMatched)}건을 패스 기록과 연결했습니다. 이 중 수비열까지 판독 가능한 ${num(l.n)}건을 채점했습니다.</p></div></div>`)+
  panel('샘플 주기와 접촉 거리',performance('처리 주기와 접촉 반경 분리',[
    ['10Hz · '+fmt(base.native.radius,2)+'m · 기존',base.native],['10Hz · '+fmt(base.diagnostic.radius,2)+'m · 비교',base.diagnostic],
    ['5Hz · '+fmt(alt.diagnostic.radius,2)+'m · 비교',alt.diagnostic],['5Hz · '+fmt(alt.native.radius,2)+'m · 기존',alt.native]
  ])+
  `<p>기존 설정에서 모두 확인한 패스 ${num(dif.both)}건, 10Hz에서만 ${num(dif.first)}건, 5Hz에서만 ${num(dif.second)}건, 두 조건 모두 놓친 패스 ${num(dif.neither)}건입니다. 5Hz에서 더 많이 찾은 경기는 ${dif.improves}/20경기입니다.</p>`+
  note('감지 좌표를 고정해도 공 소유자와의 거리 기준에 따라 결과가 크게 달라집니다. 비교 조건은 진단용입니다. 5Hz가 모든 경기에서 유리하다고 일반화할 수 없습니다.',true),
    '같은 호주 A리그 20경기를 네 가지 조건으로 다시 처리했습니다. 표에서 기존은 해당 처리 주기의 기본 설정입니다.')+
  panel('출처별 패스 비교',table('입력과 처리 주기별 완료 패스',['입력','경기','일치','출력','기준','정밀도','재현율','재현율 95% 구간'],Object.entries(groups).map(([tag,g])=>{
      const r=g.summary
      return [tagLabel(tag),num(g.games),num(r.tp),num(r.pred),num(r.ref),pct(r.precision),pct(r.recall),range(g.bootstrap?.recall)]
    }))+
    `<p>Metrica는 출발과 수신을 모두 확인합니다. 분데스리가는 공식 시계에 기록된 출발 시각을 사용합니다. 호주 A리그는 공급사의 소유 종료 시각과 비교합니다. 경기 단위로 10,000번 복원 추출했으며 한 경기에는 구간을 붙이지 않았습니다.</p>`+
    go('players','경기별로 확인')+(F.retime?go('football?tab=retime','분데스리가 시각 대조'):'')+(F.ends?go('football?tab=ends','재주석한 송수신 시각'):''))+
  details('분데스리가 · 시계 오차 진단',
     performance('분데스리가 시각 비교',[['전체 · ±0.6초',groups[DF].summary],['전체 · ±3초',groups[DF].byTolerance['3.0']],
               ['후속 구간 · 원래 시각',off.raw],['후속 구간 · 추정 시각차 적용',off.calibrated]])+
     `<p>후속 구간은 매 전후반 첫 297초에 같은 두 선수의 ±3초 이내 기록이 8쌍 이상일 때 중앙 시각차를 구해, 시작 303초 이후의 동일한 자료를 ±0.6초로 평가했습니다. 전후반 14개 중 ${off.improved}개에서는 개선됐고 ${off.worse}개에서는 나빠졌습니다. 전체 기준표에는 보정한 결과를 넣지 않았습니다.</p>`)+
  details('패스 거리와 방향에 따른 누락',[
     ['metresBand','거리 구간 · m'],['direction','방향'],['phase','공격 단계']
  ].map(([key,label])=>table(label,[label,'일치','기준','재현율'],Object.entries(matched.recallBy[key]).map(([k,r])=>[esc(k==='under5'?'5 미만':k),num(r.tp),num(r.ref),pct(r.recall)]))).join('')+
     `<p>공급사에 값이 있는 패스만 해당 항목에 포함합니다. 시각이 일치한 패스의 출발 시각 절대 오차 중앙값은 ${fmt(matched.errors.medianAbs,2)}초입니다.</p>`)
}
function offers(hz) {
  const z=D.choices['skill-'+hz+'-observed'],q=z.live.all,r=z.risk,m=r.matched
  const names={space:'통로 여유',closing:'수비 접근',tight:'수신자 밀착',blocked:'통로 차단',unknown:'미확정'}
  const sup=z.live.supplier
  const d=r.actualTopThree
  const rows=Object.entries(names).map(([k,name])=>{
    const g=z.live.outcomes[k]
    return [name,num(g.n),num(g.successful||0),num(g.unsuccessful||0),num(g.offside||0),pct(g.completed),pct(z.earlier.outcomes[k].completed)]
  })
  return cards(
    stat('대상 확인 패스',num(q.targetKnown),num(q.attempts-q.targetKnown)+'건은 대상 미확인'),
    stat('후보 제시',pct(q.coverage),box(q.available,q.targetKnown)+'건'),
    stat('실제 대상 포함',pct(ratio(q.included,q.targetKnown)),box(q.included,q.targetKnown)+'건'),
    stat('상위 3명 안에 적중',pct(q.rank['3'].conditional),box(q.rank['3'].hits,q.available)+'건 · 후보 제시 중')
  )+
  panel('실제로 시도한 패스와 결과',table('경로별 패스 결과',['경로 상태','시도','성공','실패','오프사이드','성공률','0.2초 전 기준'],rows)+
    note('패스 방향이 열려 있다고 표시된 장면에서 실제 성공률이 더 높았습니다. 차단으로 표시된 경로에서도 성공한 패스가 있습니다. 시도하지 않은 경로의 결과나 최적 선택은 알 수 없습니다.')+
    go('scenes?case=3','패스 사례 보기'),
    '패스 시점까지 0.4초 안에 같은 공 소유자가 확인된 마지막 기록을 대조합니다. 공을 보낸 뒤의 정보는 제안에 쓰지 않습니다. 0.2초 전 비교는 기준 시점을 앞당겨 별도로 집계했습니다.')+
  `<div class="grid">${panel('비슷한 조건에서의 성공률',
     bars([['통로 여유',m.a,num(r.openSamples)+'건'],['통로 차단',m.b,num(r.blockedSamples)+'건','warm']])+
     `<p>같은 경기와 팀, 거리 구간과 전진 방향이 비슷하고 두 상태가 모두 있는 ${num(r.cells)}개 묶음을 비교했습니다. 각 묶음에서 표본이 적은 쪽의 수로 가중했습니다. 거리는 5m 단위로 양 끝을 묶었고, 전진 거리 비율 −0.25와 0.25를 경계로 방향을 세 그룹으로 나눴습니다.</p>
       <p>성공률 차이는 <strong>${fmt(m.difference*100,1)}%p</strong>입니다. 경기 단위 재표집 95% 구간은 ${fmt(m.range[0]*100,1)}~${fmt(m.range[1]*100,1)}%p입니다. ${m.games}경기 중 ${m.positive}경기에서 같은 방향이었습니다.</p>`)}
     ${panel('실제 수신 대상을 얼마나 맞혔나',
       bars([['전술판 상위 3명',q.rank['3'].conditional,box(q.rank['3'].hits,q.available)+'건'],['가까운 3명',q.nearest['3'].conditional,box(q.nearest['3'].hits,q.available)+'건','cool'],['가장 전진한 3명',q.forward['3'].conditional,box(q.forward['3'].hits,q.available)+'건','cool']])+
       `<p>동일한 후보를 거리순으로 정렬했을 때와 전술판의 적중률 차이는 <strong>${fmt(d.difference*100,1)}%p</strong>입니다. 후보가 없던 경우까지 포함하면 전술판 적중률은 ${pct(q.rank['3'].all)}입니다.</p>`)}
   </div>`+
   details('후보가 없던 상황과 기준선',
     table('후보 제시 여부',['상태','패스 수'],Object.entries({available:'후보 제시',noRecentOwner:'최근 소유자 확인 불가',differentOwner:'소유자 다름',empty:'후보 없음',beforePossession:'소유 시작 전 관측만 존재'}).map(([k,n])=>[n,num(q.states[k]||0)]))+
     `<p>추천 1순위와 실제 대상의 일치율은 ${pct(q.rank['1'].conditional)}, 가장 가까운 동료와의 일치율은 ${pct(q.nearest['1'].conditional)}입니다. 거리가 3~36m인 같은 팀 선수 중 연속 관측 조건을 만족한 후보만 비교합니다.</p>
       <p>공급사의 선택지 개수와 대상 목록이 일치하는 ${num(sup.lists.agrees)}건만 별도 대조했습니다. 목록 집계가 달랐던 ${num(sup.lists.differs)}건과 목록 수가 없던 ${num(sup.lists.missing)}건은 이 대조에서 제외했습니다. 두 방식의 시간 범위가 달라 일치율로만 봅니다.</p>`+
     performance('공급사 후보와의 일치',[['여유 있는 경로',sup.space],['상위 세 명',sup.top3],['전체 후보',sup.all]]))+
   details('경기 하나씩 제외한 성공 확률 검증',
    `<p>실제 대상이 후보에 포함된 ${num(r.n)}건에서 한 경기를 빼고 나머지 경기로 성공 확률을 추정했습니다. 평가할 경기의 결과를 확률 산출에 넣지 않았습니다. 거리와 전진 방향만 썼을 때의 브라이어 점수는 ${fmt(r.brier.a,4)}, 경로 표시까지 썼을 때는 ${fmt(r.brier.b,4)}였습니다.</p>
      <p>브라이어 점수는 예측 확률과 실제 결과의 제곱 차이 평균입니다. 낮을수록 이 평가 표본에서는 오차가 작습니다. 이 비교는 경로 정보의 유용성을 확인하는 실험입니다.</p>`)
}

function plans(hz) {
  const q=D.plans[String(hz)],t=q.tables,p=t.compact,active=p.observed,title={wide:'공격 폭',support:'동료 지원',compact:'수비 간격',press:'협력 압박'}
  const ref=q.reference
  const views=(name,tab)=>[
    name,num(tab.total),num(tab.answered),num(tab.total-tab.answered),pct(tab.coverage),pct(tab.agree),pct(tab.confirmed),pct(tab.audited)]
  const cols=['전술 기준','판정 대상','판정','보류','판정률','판정 중 일치','충족 중 일치','전체 중 일치']
  return cards(
    stat('분석한 1초 시점',num(q.seconds),num(ref.unique)+'개는 기준 소유자가 한 명'),
    stat('공 소유자 일치',pct(ratio(ref.identified,ref.called)),box(ref.identified,ref.called)+'명 · 소유자 출력 중'),
    stat('수비 간격 판정률',pct(active.coverage),box(active.answered,active.total)+'개','warn'),
    stat('잘못된 간격 충족',num(active.fp),box(active.fp,active.tp+active.fp)+'개 · 충족 판정 중','warn'))+
  panel('전술 조건을 충족했는가',table('전술 계획별 일치도',cols,Object.keys(title).map(k=>views(title[k],t[k].observed)))+
    `<p>판정률은 비교 가능한 기준 시점 중 전술판이 답한 비율입니다. 판정 중 일치는 답한 시점 기준, 전체 중 일치는 보류를 포함한 기준 시점 대비 비율입니다. 충족 중 일치는 충족으로 표시한 시점 중 기준과 같은 비율입니다.</p>`+
    details('판정 규칙과 비교 방식',`<ul>
       <li>공격 폭은 골키퍼를 뺀 좌우 폭 36m 이상이고 소유자가 바깥 3분의 1 구역에 있어야 합니다.</li>
       <li>동료 지원은 소유자 16m 이내 동료 2명 이상입니다.</li>
       <li>수비 간격은 골키퍼를 뺀 수비팀의 앞뒤 간격 30m 이내입니다.</li>
       <li>협력 압박은 상대 소유자로부터 첫 수비자 3m 이내, 두 번째 6m 이내입니다.</li>
       <li>공급사 자료에서 시점에 해당하는 소유 기록이 정확히 한 개이며, 대상 팀 11명과 공 소유자의 위치가 경기장 안에 있는 시점만 기준을 만들었습니다. 공격 기준과 수비 기준의 분모가 다릅니다.</li>
     </ul>`)+
    note('기준은 공급사 추정 위치를 포함한 전체 좌표와 제공된 소유자에 같은 기하 조건을 적용한 결과입니다. 위치 누락과 소유자 판단의 영향을 보는 검사입니다. 감독이 지시한 전술이나 실제 경기 능력은 알 수 없습니다.'),
     'SkillCorner 20경기 · 감지된 선수와 공만 입력 · 매초 전술판을 읽고 독립 계산한 조건식과 비교했습니다.')+
  panel('수비 간격이 짧아 보이는 이유',
    table('수비팀 필드 선수 수에 따른 판정',['보이는 필드 선수','시점','판정률','충족','잘못된 충족','충족 중 일치'],
     ['0-5','6-7','8-9','10'].map(k=>{const a=p.byCount[k];return [k+'명',num(a.total),pct(a.coverage),num(a.tp+a.fp),num(a.fp),pct(a.confirmed)]}))+
    `<p>소유자까지 같고 두 입력 조건에서 모두 판정한 ${num(p.paired.shared)}개 시점 중 ${num(p.paired.changed)}개에서 간격 판정이 바뀌었습니다. 감지된 선수로는 충족, 추정 위치를 포함하면 미충족이 된 시점이 ${num(p.paired.falseMet)}개입니다.</p>`+
    note(`10명이 다 보이지 않을 때 ‘충족’을 보류하면 전체 판정률은 ${pct(p.guarded.coverage)}가 됩니다. 누락을 줄인 뒤의 집계 대상이 크게 달라져 단순히 높은 일치율만으로 설정을 고르면 위험합니다.`,true)+go('scenes','수비 간격 재생')+(F.cover?' '+go('football?tab=cover&hz='+hz,'수비수 누락 비교'):''))+
  details('공급사 추정 위치까지 사용한 전술판',
     table('추정 위치 포함 판정',cols,Object.keys(title).map(k=>views(title[k],t[k].full)))+
     `<p>전술판은 자체 공 소유자 판정을 사용했습니다. 이 조건에서 도구와 기준 계산이 공유하는 좌표가 많아집니다. 두 조건을 독립적인 정답 자료로 볼 수 없습니다.</p>`)+
  details('선수 누락과 폭·깊이 차이',shapeTable()+
     `<p>전술 계획표와 별도로 공격·수비 단계의 시작과 끝에서 팀과 시각이 같은 표본을 중복 제거했습니다. 두 간격 모두 골키퍼를 제외하고 계산했으며, 영상에 잡히지 않은 좌표까지 포함한 경우와 비교했습니다.</p>`)
}
function shapeTable(){
  return table('필드 선수 수에 따른 폭과 깊이',['필드 선수 수','팀·시점','좌우 폭 평균 차이','앞뒤 간격 평균 차이','앞뒤 절대 오차 90백분위'],['2–5','6–7','8–9','10'].map(label=>{
    const b=D.shape.bins[label]
    return [label+'명',num(b.width.n),fmt(b.width.mean,2)+'m',fmt(b.depth.mean,2)+'m',fmt(b.depth.p90Abs,2)+'m']
  }))
}

const styleNames={low:'낮은 블록',mid:'중간 블록',high:'전방 압박',escape:'압박 탈출',positional:'포지셔널 플레이',
    wing:'측면 전개',overload:'수적 우위',keeper:'골키퍼 활용',backThree:'후방 3명',total:'토털 풋볼',
    catenaccio:'카테나치오',counter:'역습',direct:'직선 전개',giveGo:'벽 패스',counterpress:'역압박',rest:'역습 대비',switch:'방향 전환',tiki:'티키타카'}

function formations() {
  const shape=D.shape,q=shape.blocksObserved,r=shape.blocksFull
  const names={high:'전방 압박',mid:'중간 블록',low:'낮은 블록'}
  const lineups=shape.lineups.map(v=>{
    const sorted=Object.entries(v.modes).sort((a,b)=>b[1]-a[1])
    return [esc(v.title),endpointNames[v.side],esc(v.named),esc(sorted.filter(a=>a[1]===sorted[0]?.[1]).map(a=>a[0]).join(' · '))||'—',box(v.decided,v.n),num(v.same),num(v.top3)]
  })
  const grid=(g,name)=>[name,num(g.calls),num(g.included),num(g.agreed),pct(g.agreement),box(g.covered,g.eligible),pct(g.coverage)]
  const types=Object.entries(shape.styles).sort((a,b)=>b[1]-a[1])
  return cards(stat('공격·수비 단계',num(shape.phases),'SkillCorner · 20경기'),
     stat('수비 높이 일치',pct(q.agreement),box(q.agreed,q.included)+'개 · 연결된 시점'),
     stat('평가한 수비 단계',pct(q.coverage),box(q.covered,q.eligible)+'개 · 고유 단계','warn'),
     stat('선발 배치 대조',num(lineups.length)+'<small>팀·경기</small>','분데스리가 · 7경기'))+
    panel('어느 높이에서 수비했는가',table('높은·중간·낮은 블록 대조',['입력','출력','비교 가능','일치','시점 일치율','포함한 단계','단계 비율'],[grid(q,'감지'),grid(r,'추정 포함')])+
      table('감지 좌표 수비 블록 교차표',['프로그램 ↓ / 기준 →','높음','중간','낮음','비교 제외'],Object.entries(names).map(([k,label])=>{
        const a=q.matrix[k]
        return [label,...['high','mid','low'].map(key=>num(a[key]||0)),num((a.unlinked||0)+(a.attacking||0)+(a.differentPhase||0))]
      }))+
      note('여러 시점이 같은 수비 단계에 속할 수 있습니다. 연결 가능한 시점의 일치율과 전체 단계 중 한 번이라도 비교한 비율을 구분해야 합니다. 전술의 이름을 맞힌 비율은 아닙니다.',true),
      '5초 간격으로 전방 압박·중간 블록·낮은 블록 단독 후보를 같은 전후반의 수비 단계와 비교했습니다. 전방 압박은 상대 진영에서의 압박 동작을 요구하므로 높은 블록과 뜻이 다릅니다.')+
    panel('화면에 보인 인원수와 대형 오차',shapeTable()+
     `<p>두 조건 모두 골키퍼를 뺐습니다. 단계와 프레임의 전후반이 다른 팀·시점 ${num(shape.excluded.differentHalf||0)}개를 제외했습니다. 음수는 감지된 선수만 사용할 때 더 짧았다는 뜻입니다. 공격·수비 단계의 양 끝에서 같은 팀과 시각을 한 번씩만 세어 총 ${num(shape.shared)}개를 비교했습니다.</p>`)+
    details('선발 포메이션과 경기 중 자주 관측된 대형',table('분데스리가 등록 대형 비교',['경기','팀','선발 등록','최다 대형','분류 / 관측','같은 대형','상위 3개 포함'],lineups)+
     `<p>전반 첫 15분만 비교했습니다. 후보 차이가 작거나 근거가 약한 시점은 대형을 고르지 않았습니다. 선발 포메이션은 경기 중 매 시점의 정답으로 쓰지 않았습니다.</p>`)+
    details('고전·현대 전술 유사도 출력 빈도',table('전술 코드별 단독 후보 수',['가장 유사하게 나온 유형','단독 후보 시점'],types.map(([k,count])=>[esc(styleNames[k]||k),num(count)]))+
     `<p>20경기 감지 좌표를 5초 간격으로 검토해 한 유형만 가장 높았던 시점의 빈도입니다. 각 전술을 실제로 지시했는지 알려 주는 별도의 전문가 기록은 없어서 해당 명칭의 적중률은 산출하지 않았습니다.</p>`)
}
function pressure() {
  const s=D.snapshots,q=s.all,a=s.source
  const metricRow=(label,g)=>[label,num(g.total),num(g.able),pct(g.base),pct(g.joint.precision),pct(g.joint.recall),pct(g.near.precision),pct(g.near.recall)]
  return cards(stat('자료 확인',num(s.included)+'<small>경기</small>',num(s.contributing)+'경기에 비교 가능한 패스'),
        stat('위치와 연결',num(q.total),num(a.plain)+'개 세부 유형 없는 패스 중'),
        stat('압박 조건 판정',num(q.able),num(q.total-q.able)+'개 보류'),
        stat('외부 압박 표기',pct(q.base),box(q.reference,q.able)+'건'))+
    panel('협력 압박 조건과 외부 압박 표기',sbCredit()+
       table('압박 표시가 있는 비율과 포착 비율',['비교 범위','장면','판정','압박 표기율','협력 압박 중 표기','표기 중 협력 압박','근접 중 표기','표기 중 근접'],
        [metricRow('전체',q),metricRow('일반 플레이',s.regular),metricRow('6m 원 전체 확인',s.completeCircle)])+
       `<p>판정 가능했던 ${num(q.able)}장면 중 프로그램이 협력 압박으로 본 ${num(q.joint.pred)}장면에는 외부 압박 표기가 ${num(q.joint.tp)}건 있었습니다. 외부 압박 표기 ${num(q.reference)}건 중 협력 압박 조건을 만족한 비율은 ${pct(q.joint.recall)}입니다.</p>
       <p>협력 압박은 가장 가까운 수비자 3m 이내, 두 번째 6m 이내입니다. 근접은 첫 수비자 3m 이내만 사용한 비교 조건입니다. 6m 원 전체 확인은 소유자 주변 원이 촬영 영역과 경기장 안에 전부 들어온 장면만 추렸습니다.</p>`+
       note('StatsBomb의 under_pressure는 프로그램의 정지 좌표 거리 조건과 의미가 다릅니다. 한 시점의 자료에는 수비수가 접근하는 속도나 앞뒤 동작이 없습니다. 이 수치는 두 표시의 교집합입니다.',true),
       'StatsBomb 360 · 지정된 패스 주체와 당시 보이는 선수 위치를 사용했습니다. 사건 결과나 압박 표시는 후보 판정 뒤에만 읽었습니다.')+
    panel('패스가 연결된 비율',bars([['협력 압박 조건 충족','press-met'],['협력 압박 조건 미충족','press-adjust'],['동료 지원 조건 충족','support-met'],['동료 지원 조건 미충족','support-adjust']].map(([k,v])=>{
      const x=q.outcome[v]
      return [k,x.completion,box(x.completed,x.n)+'건',v.endsWith('adjust')?'cool':'']
    }))+
    `<p>패스 결과가 불명확하거나 부상으로 공을 내보낸 경우는 성공률에서 제외했습니다. 팀, 상황과 패스 난이도는 같지 않으므로 전술로 인한 효과를 추정할 수 없습니다.</p>`)+
    details('대회별 범위와 누락',table('대회별 판정 범위',['대회 · 시즌','읽은 경기','기여 경기','일반 패스 후보','장면 연결','판정','외부 표기'],Object.entries(s.leagues).map(([name,g])=>[esc(name),num(g.games),num(g.contributing),num(g.plain),num(g.total),num(g.able),num(g.reference)]))+
     `<p>원본 426쌍 중 한 경기의 위치 파일에 연속 16,384바이트가 비어 있어 제외했습니다. 읽은 ${s.included}경기 중 ${s.noUsable}경기는 조건에 맞는 위치 장면이 없었습니다. 승부차기와 세부 유형이 있는 패스를 뺀 ${num(a.plain)}개 중 위치 누락 ${num(a.missingFrame)}개, 주체가 여러 명인 경우 ${num(a.multiple)}개, 앱에서 소유자가 정해지지 않은 ${num(a.noOwner)}개를 제외했습니다.</p>`)
}
function football(params){
  const tabs={plan:['전술 이행',plans],...(F.clasico?{clasico:['엘클라시코',elcView]}:{}),...(F.afterPass?{after:['압박 이후',pwView]}:{}),...(F.cover?{cover:['수비수 누락',cvView]}:{}),option:['패스 제안',offers],event:['사건 검출',eventMetrics],...(F.wire?{scorebook:['경기 기록',matchAuditView]}:{}),...(F.passRef?{agreement:['역습 대조',refView]}:{}),...(F.features?{features:['선수별 특징',athView]}:{}),...(F.posture?{posture:['몸 방향과 패스',postureView]}:{}),...(F.footpass?{footpass:['유럽 축구 동작',fpPanel]}:{}),...(F.delivery?{delivery:['패스와 전술',deliveryPanel]}:{}),...(F.restarts?{restart:['코너 전개와 재개',restartPanel]}:{}),...(F.pieces?{pieces:['세트피스',piecesPanel]}:{}),...(F.graph?{graph:['월드컵 장면 대조',graphPanel]}:{}),...(F.replay?{playback:['가상 경기장 재생',virtualPanel]}:{}),...(F.blocks?{blocks:['수비 블록',blocksPanel]}:{}),...(F.cup?{cup:['월드컵 128경기',cupPanel]}:{}),...(F.offball?{offball:['공 없는 움직임',offballPanel]}:{}),...(F.moments?{moments:['배치 변경 알림',momentDashboard]}:{}),...(F.retained?{held:['가려진 선수',heldDashboard]}:{}),...(F.roleAudit?{roles:['코치 표기 대조',roleDashboard]}:{}),...(F.routes?{evidence:['전술별 근거',routeView]}:{}),...(F.alerts?{alerts:['전개 알림',alertView]}:{}),...(F.external&&F.history?{external:['외부 전술 검증',externalView]}:{}),...(F.ussf?{usa:['역습 장면',usView]}:{}),...(F.clocks?{clocks:['패스 누락 원인',clockView]}:{}),...(F.ends?{ends:['송수신 검증',twoEndsView]}:{}),...(F.retime?{retime:['패스 시각',retimeView]}:{}),sequences:['연속 패스',combos],defence:['전환 수비',defending],...(F.groningen?{turn:['5초 회수',groningenTurn],activity:['이동거리',groningenDistance]}:{}),form:['수비 높이',formations],layout:['포메이션',layoutTab],styles:['전술 후보',styleChecks],...(F.phases?{phases:['국면 시점',phaseView]}:{}),...(F.actions?{actions:['판정 근거',actionsView]}:{}),press:['압박 대조',pressure]}
  let key=Object.hasOwn(tabs,params.get('tab'))?params.get('tab'):'plan'
  page.innerHTML=heading('축구 · 실시간 판정과 리뷰','전술판 검증','전술 조건이 맞는지, 어떤 경로가 열렸는지, 패스 기록이 실제로 맞는지를 따로 확인합니다.',go('scenes','사례 재생'))+
   `<div class="line"><div class="controls" aria-label="전술 분석 항목">${Object.entries(tabs).map(([k,[name]])=>`<button data-analysis="${k}">${name}</button>`).join('')}</div>
      <div class="toolbar" id="speed">${select('rate','감지 좌표 처리 주기',[[10,'초당 10회'],[5,'초당 5회']],10)}</div></div>
      <div class="stack" id="breakdown"></div>`+
      sourceFoot('SkillCorner · Metrica Sports · DFL / IDSSE · StatsBomb · FOOTPASS · FIFA Training Centre · WCSF Groningen · SoccerCPD · Wyscout 외')
  function read(){
    pause()
    const previous=key==='actions'&&$('#action-kind')?{kind:$('#action-kind').value,mode:$('#action-mode').value,clip:$('#action-clip').value,index:Number($('#action-clock').value)}:null
    $('#speed').hidden=['form','layout','graph','pieces','cover','after','clasico','features','posture','footpass','delivery','restart','playback','blocks','cup','offball','moments','held','roles','styles','phases','retime','ends','clocks','scorebook','agreement','evidence','alerts','external','usa','press'].includes(key)
    $$('[data-analysis]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.analysis===key)))
    $('#breakdown').innerHTML=tabs[key][1](Number($('#rate').value))
    if(key==='ends')bindTwoEnds()
    if(key==='retime')bindRetime()
    if(key==='clocks')bindClockView(params)
    if(key==='scorebook')bindMatchAudit()
    if(key==='agreement')bindReference()
    if(key==='moments')bindMomentBoard(params)
    if(key==='clasico')bindElc(params)
    if(key==='after')bindPw(params)
    if(key==='cover')bindCv(params)
    if(key==='pieces')bindPieces(params)
    if(key==='features')bindAthleteFeatures(params)
    if(key==='posture')bindPosture(params)
    if(key==='footpass')bindFootpass(params)
    if(key==='delivery')bindDelivery(params)
    if(key==='restart')bindRestarts(params)
    if(key==='graph')bindGraph(params)
    if(key==='playback')bindVirtual(params)
    if(key==='blocks')bindBlocks(params)
    if(key==='cup')bindCup(params)
    if(key==='offball')bindOffball(params)
    if(key==='held')bindRetained(params)
    if(key==='roles')bindRoleAudit(params)
    if(key==='evidence')bindRouteEvidence()
    if(key==='alerts')bindAlerts(params)
    if(key==='external')bindExternal()
    if(key==='usa')usBind()
    if(key==='phases')bindPhases()
    if(key==='actions')bindActions(Number($('#rate').value),previous)
    if(key==='turn') bindTurn(Number($('#rate').value))
    if(key==='activity') bindActivity(Number($('#rate').value))
    if(key==='layout'&&F.layouts)bindLayout()
    if(key==='sequences'&&F.combinations)bindCombos(Number($('#rate').value))
  }
  $$('[data-analysis]').forEach(el=>el.onclick=()=>{key=el.dataset.analysis;read()})
  $('#rate').onchange=read
  read()
}

function defending(hz){
  const s=F.defence
  const q=s.groups['skill-'+hz+'-observed']
  const alt=s.groups['skill-'+hz+'-all']
  const a=q.roles.pressure,b=q.roles.support,v=s.visible
  const change=(name,d)=>[name,num(d.events),num(d.ledger),num(d.resolved),num(d.ledger-d.resolved),num(d.callsPerLoss),num(d.exact.pred)]
  const row=(name,d)=>[name,num(d.tp),num(d.pred),share(d.tp,d.pred)]
  return cards(
    stat('소유권 전환 확인',pct(q.newPlayer.recall),box(q.newPlayer.tp,q.newPlayer.ref)+'건 · 회수와 패스 가로채기','warn'),
    stat('전환 후 결과 판정',share(q.resolved,q.ledger),box(q.resolved,q.ledger)+'건 · 5초 내 회수 여부'),
    stat('첫 압박 일치',share(a.tp,a.pred),box(a.tp,a.pred)+'건 · 두 선수와 시각'),
    stat('지원 수비 일치',share(b.tp,b.pred),box(b.tp,b.pred)+'건 · 두 선수와 시각','warn')
  )+
  panel('공을 빼앗긴 뒤 누구에게 접근했나',
    table('전환과 접근 기록',['좌표','전환 감지','전술판 등록','결과 판정','보류·진행','접근 있는 판정','접근 인원 합계'],
      [change('감지',q),change('추정 포함',alt)])+
    `<p>한 전환에서 첫 압박과 지원 수비를 따로 셉니다. 앱 통계와 같이 공을 다시 찾았거나 상대의 소유가 유지된 전환만 집계했습니다. ${num(q.contributing)}경기에서 수비 접근을 확인했습니다.</p>`+
    table('같은 선수와 상대에게 표시된 관여',['조건','기록과 연결','앱 접근','연결 비율'],[
      row('첫 압박',a),row('지원 수비',b),row('전체',q.exact),row('2초 내 접근만',q.early),row('앞뒤 0.3초까지',q.nearby),
      row('소유 전환도 연결된 경우',q.linked),row('결과 보류·진행 포함',q.allContacts)
    ])+
    `<p>선수 두 명이 같은 외부 수비 관여 구간에 포함된 비율은 ${pct(q.exact.precision)}였습니다. 경기 단위 95% 구간은 ${range(q.interval.precision)}입니다. 같은 기록을 한 번만 연결했습니다.</p>`+
    `<div class="line">${go('scenes?case=5','두 명이 동시에 압박')}${go('scenes?case=6','지원 수비가 다른 경우')}${go('scenes?case=7','공 회수자가 다른 경우')}</div>`,
    '호주 A리그 20경기. 수비 선수, 상대 공 소유자와 전후반이 모두 같고 접근 시점이 외부 기록의 시작부터 끝 사이여야 합니다. 양 끝 시점도 포함했습니다.')+
  panel('수비 관여와 역압박 구별',
    bars([['모든 수비 관여',q.exact.precision,box(q.exact.tp,q.exact.pred)+'건'],
          ['역압박 표시만',q.counter.precision,box(q.counter.tp,q.counter.pred)+'건','warm']])+
    `<p>외부 역압박 ${num(v.n)}건 중 한 시점 이상에서 두 선수와 공을 모두 감지한 구간은 ${num(v.bothBall)}건입니다. 앱의 접근 기록과 실제로 연결된 역압박은 ${num(q.counter.tp)}건(${pct(q.counter.recall)})입니다.</p>`+
    note('앱은 공을 잃은 뒤 수비수가 거리를 좁히는 움직임을 찾고 2초 목표를 표시합니다. 공급사는 3초 안에 제자리에 있던 수비수가 경합한 장면도 역압박에 포함합니다. 접근자가 맞아도 역압박이나 전술 의도가 같다고 단정하기 어렵습니다.',true),
    '모든 수비 관여는 SkillCorner의 on_ball_engagement 전체를 뜻합니다. 역압박은 그중 counter_press로 표시된 구간입니다.')+
  panel('어느 팀이 공을 가져갔나',
    performance('소유권 전환 비교',[['팀과 시각',q.newTeam],['팀과 공을 얻은 선수',q.newPlayer],['앞선 소유자도 일치',q.priorPlayer]])+
    `<p>외부 기록의 팀 소유 시작 중 공 회수와 패스 가로채기를 선택했습니다. 세트피스와 재시작은 제외합니다. 앱의 전환과 비교할 때 같은 전후반에서 시각 차이 ±0.6초를 허용했습니다.</p>
     <p>앞선 소유자는 직전 상대 기록이 같은 전후반에서 3.5초 안에 끝난 경우만 평가했습니다. 사건 검출 탭의 ‘공 회수’는 공급사의 recovery 분류만 대상으로 합니다.</p>`,scope)
}


function styleChecks(){
  if(!F.styles) return note('진행 중인 실험입니다.')
  const d=F.styles,q=d.total
  const names=id=>esc(styleNames[id]||id)
  const figures=g=>[num(g.seenOnlyLead),num(g.allOnlyLead),share(g.kept,g.seenOnlyLead),
    num(g.other),num(g.coLead+g.tieLost),num(g.noLead),share(g.persists,g.adjacent)]
  const cols=['감지 단독','추정 포함 단독','보충 후 유지율','타 유형','공동','보류','1초 뒤 유지율']
  const rows=Object.entries(d.byStyle).sort((a,b)=>b[1].seenOnlyLead-a[1].seenOnlyLead)
  const transitions=Object.entries(d.transitions).sort((a,b)=>b[1]-a[1]).map(([k,v])=>[...k.split(' ').map(names),num(v)])
  const row=(name,r)=>[name,num(r.seconds),...figures(r)]
  const samples=Object.entries(d.history).map(([k,r])=>[k==='seen'?'감지':'추정 포함',num(r.checked),num(r.ids),num(r.score),num(r.count),num(r.owner),num(r.any)])
  const byMatch=d.games.map(r=>row(esc(F.matches.find(a=>a.key===r.key)?.title||r.key),r))
  return cards(stat('단독 1순위 제시율',share(q.seenOnlyLead,q.seconds),box(q.seenOnlyLead,q.seconds)+' 팀·초'),
      stat('좌표 보충 후 유지',share(q.kept,q.seenOnlyLead),box(q.kept,q.seenOnlyLead)+' · 단독 일치'),
      stat('1초 뒤에도 같은 1순위',share(q.persists,q.adjacent),box(q.persists,q.adjacent)+' · 감지 좌표','warn'),
      stat('추가로 단독 후보가 생긴 시점',num(q.new),'보충 전에는 후보가 없던 팀·초'))+
    panel('후보가 나오고 바뀌는 조건',
      table('관측 범위와 최고 점수에 따른 단독 후보 변화',['감지 조건','팀·초',...cols],[
        row('전체',q),row('소유자 확인·일치',d.sameCarrier),
        row('근거 3개 충족',d.byStrength['3']),row('근거 4개 충족',d.byStrength['4']),
        ...Object.entries(d.byBand).filter(([k,g])=>g.seconds).map(([k,g])=>row('필드 '+esc(k)+'명',g))])+
      `<p>감지 좌표의 1순위가 단독이던 ${num(q.seenOnlyLead)}건 중 다른 유형이 단독 1순위가 된 경우는 ${num(q.other)}건입니다. 공동 1순위에 기존 유형이 포함된 경우는 ${num(q.coLead)}건, 빠진 경우는 ${num(q.tieLost)}건입니다. 감지 단계부터 공동 1순위였던 ${num(q.seenTie)}건은 분모에서 뺐습니다.</p>`+
      note('보충 후 유지율은 같은 시각에 공과 선수의 공급사 추정 좌표를 더해도 1순위가 그대로였던 비율입니다. 1초 뒤 유지율은 감지 좌표에서 같은 전·후반에 다음 시점이 있는 경우만 셌습니다. 이 수치만으로 전술이 맞았거나 감독이 변경을 지시했다고 해석할 수 없습니다.',true),
      'A리그 20경기 · 양 팀 · 10Hz 좌표를 매초 조회했습니다. 경기 방향을 지정하고 프로그램이 확인한 사건만 입력했습니다. 정지·재개 전후와 단서가 부족한 시간도 전체에 포함합니다.')+
    panel('고전 전술부터 현대 전술까지 18개 유형',
       table('유형별 조회 결과',['1순위 전술','감지한 경기',...cols],rows.map(([k,r])=>[names(k),box(r.seenGames,d.games.length),...figures(r)]))+
       `<p>한 팀의 같은 전술이 여러 초 지속되면 매초 셉니다. 프로그램은 핵심 단서 2개가 모두 맞고 4개 조건 중 적어도 3개가 맞는 후보만 남깁니다. 유형별 표의 첫 두 건수는 각 입력에서 그 유형이 단독 1순위였던 횟수입니다. 표본이 작을수록 비율이 크게 달라질 수 있습니다.</p>`,
       '같은 팀·시점의 최고점만 비교했습니다. 보충 후 유지율의 분모는 감지 단독 횟수입니다. 추정 좌표도 오차가 있을 수 있습니다.','profiles')+
    details('같은 시각에 서로 바뀐 단독 후보',table('두 조건에서 단독 후보가 다른 시점',['감지','추정 포함','팀·초'],transitions))+
    details('경기별 결과',table('경기별 단독 후보 변화',['경기','팀·초',...cols],byMatch))+
    details('실시간과 복기에서 결과가 달라지는지 점검',table('이후 기록을 제거한 결과와의 차이',['입력','점검한 팀·초','후보 차이','점수 차이','인원 차이','소유자 차이','하나 이상'],samples)+
       `<p>기록 시각이 매분 17초인 시점에서, 이후 프레임과 그때까지 확인되지 않은 사건을 잘라낸 기록으로 다시 계산했습니다. 1순위 전체 집합, 점수, 필드 인원과 소유자 중 차이가 난 수를 표시합니다. 상위 집합이 비어 있어도 비교했습니다. 감지 모델과 사건 생성 단계는 이 절단 검사의 대상에서 제외했습니다.</p>`)
}

