
// One confirmed pass can explain several styles. Keep triggers, labels and elapsed displays separate.
const dlPages={timeline:'패스와 전술',tune:'접촉 설정',miss:'놓친 지점',curve:'긴 전환',receiver:'수신 여유',provider:'공급사 기준',rank:'18개 전술',games:'경기별',points:'좌표별',cup:'골키퍼 배급',match:'배급 원문'}
const dlGroups={seen:'A리그 · 감지 좌표',skill:'A리그 · 추정 포함',elastic:'독일 · DFL',metrica:'Metrica'}
const dlArms={native:'기본 10Hz',first:'기본 5Hz',wide:'반경 1.55m',long:'1.55m + 추가 표본'}
const dlStyles={switch:'방향 전환',keeper:'짧은 골키퍼 배급',wing:'측면 연계',escape:'압박 탈출',direct:'직선 전개'}
const dlBasis={actor:'선수 위치',primary:'공급사 기록',alternate:'공급사 보조 기준'}
const dlRules={
  switch:['반대쪽 바깥 ⅓으로 가로 28m 이상. 3초 안에 받거나 수신 때 상대와 4m 이상 떨어져야 합니다.','공급사의 wide_left에서 wide_right로 이동하거나 그 반대입니다.','공급사 기록 좌표가 서로 반대인 바깥 ⅓에 있고 가로로 28m 이상 이동했습니다.'],
  keeper:['자기 골라인에서 35m 미만에서 시작해 자기 진영 안에서 받은 25m 이내 패스입니다.','골키퍼가 수비 ⅓에서 자기 진영의 동료에게 보냈습니다.','골키퍼가 거리와 상관없이 동료에게 보낸 패스입니다.'],
  wing:['같은 쪽 바깥 ⅓에서 연결하고 수신자 근처 16m 내 동료가 더 있습니다. 패스가 5~20m이거나 수신 지점이 터치라인 12m 안입니다.','두 끝의 기록이 모두 wide_left 또는 모두 wide_right입니다.','두 끝의 기록 좌표가 모두 같은 쪽 바깥 ⅓에 있습니다.'],
  escape:['패서 2.5m 안에 상대가 있고 수신 시 그 간격이 2m 이상 늘어납니다. 수신자에게서 상대가 4m 이상 떨어지거나 다른 동료가 16m 이내에 있어야 합니다.','출발 직전 높은 압박 또는 매우 높은 압박에서 수신 시 낮은 압박 또는 압박 없음으로 바뀌었습니다.','수신 시 압박 강도가 두 단계 이상 감소했습니다.'],
  direct:['25m 이상 전달하고 20m 이상 전진했습니다. 3초 안에 받거나 상대 진영에서 받았습니다.','25m 이상 전달하고 20m 이상 전진했습니다.','32m 이상 전진했습니다.']}
const dlView={seen:'공격 방향 자동',known:'공격 방향 지정'}
const dlClocks={'200':'±0.2초','600':'±0.6초','1000':'±1초',later:'15초 늦춤 · ±0.6초'}
const dlRank={eligible:'후보',top:'공동 포함 1위',only:'단독 1위'}
const dlTable={ok:'전달 완료',build:'짧은 빌드업',direct:'전진 20m 이상 장거리',short:'25m 이내',hand:'손에서 떨어뜨려 차기',throw:'손으로 던지기'}
const dlLimit={native:'51m 미만 · 3.5초',far:'80m 미만 · 3.5초',slow:'51m 미만 · 5초',both:'80m 미만 · 5초'}
const dlFilters={native:'기존 제한',extended:'두 상한 완화',flank:'양쪽 측면 요구',straight:'공 궤적 요구',cross:'측면과 궤적 모두'}
const dlCompare={paired:'같은 팀',mirror:'좌우 반전',rotate:'도착점 한 칸 이동',opposition:'상대 팀'}
const dlCase=(s,k,label,o)=>select('dl-'+k,label,Object.entries(o),s[k])
const dlSource=s=>s.source==='seen'?'skill':s.source
const dlSame=(r,s)=>r.sport===dlSource(s)&&r.seen===(s.source==='seen')
const dlUses=(r,s)=>dlSame(r,s)&&r.method===s.method
const dlMenu=(s,omit=[])=>{
 const tools={
  source:['추적 자료',dlGroups],method:['접촉 설정',dlArms],kind:['단서',dlStyles],
  direction:['방향',dlView],gate:['송수신 허용',dlClocks]}
 return pieceTools(Object.entries(tools).map(([k,[name,o]])=>omit.includes(k)?'':dlCase(s,k,name,o)).join(''))
}
const dlPath=(name,s,key)=>go('football?tab=delivery&view='+name+'&kind='+s.kind+'&source='+s.source+'&method='+s.method+(key||''),dlPages[name])
const dlF=(hit,pred,ref)=>ratio(2*hit,pred+ref)
const dlStats=(name,h,p,r)=>[name,num(h),num(p),num(r),share(h,p),share(h,r),pct(dlF(h,p,r))]
const dlFields=['조건','일치','출력','기준','정밀도','재현율','F1']
const dlClue=(s,i)=>dlRules[s.kind][i]
const dlTrack='두 선수가 확인된 성공 패스만 기준으로 삼았습니다. 팀과 선수, 공이 있는 추적 자료를 사용했고 방송 화면에서 직접 찾아낸 성능은 따로 측정했습니다.'
const dlBand=(r)=>r.low==null?'—':rsDelta(r.low*100,1)+' ~ '+rsDelta(r.high*100,1)
function deliveryPanel(){
 return '<div class="controls" aria-label="패스의 근거">'+Object.entries(dlPages).map(([k,v])=>`<button type="button" data-dl="${k}">${v}</button>`).join('')+'</div><div id="dl-result" class="stack"></div>'+
   sourceFoot('SkillCorner · DFL / IDSSE · Metrica Sports · FIFA Training Centre · StatsBomb')
}
function dlTimeline(s,d){
 const items=d.metrics.filter(r=>dlUses(r,s)&&r.gate===s.gate&&r.view===s.direction)
 const t=items.find(r=>r.kind===s.kind)
 const flow={ref:'기준에 해당',passHit:'송수신 일치',card:'전술 카드에서 사용 가능',covered:'공 위치 관측 통과',single:'이 패스만으로도 후보',tp:'맥락을 넣어도 후보',best:'공동 포함 1위',sole:'단독 1위'}
 return dlMenu(s)+cards(
   stat('기준에 해당',num(t.ref),num(t.controlled)+'건 판정 가능 · 전체 '+num(t.samples)+'건'),
   stat('두 선수와 두 시각 일치',num(t.passHit),share(t.passHit,t.ref)+' · 기준 대비'),
   stat('단일 패스 근거까지 일치',num(t.tp),'현재 패스로 뒷받침된 후보 '+num(t.qualified)+'건'),
   stat('1순위 일치',num(t.best),'단독 1순위 '+num(t.sole)+'건'))+
   panel(dlStyles[s.kind]+'가 언제 화면에 남았나',
     bars(Object.entries(flow).map(([k,name])=>[name,ratio(t[k],t.ref),box(t[k],t.ref),k==='tp'?'warm':'']))+
     note('기준은 실제 송수신 시각에 선수 위치를 읽어 정했습니다. '+dlClue(s,0))+
     '<p>정확히 연결된 패스가 이후 단계에서 얼마나 남는지 보여 줍니다. 송신과 수신 시각에 각각 같은 허용 범위를 씁니다. 앱이 현재 패스를 확정한 순간만 확인하며 이후에 쌓인 단서는 쓰지 않습니다.</p>'+
     '<div class="controls">'+dlPath('miss',s,'&basis=actor&motion='+(s.method==='native'?'native':'long'))+dlPath('provider',s)+dlPath('points',s)+'</div>',dlTrack)+
   panel('같은 조건에서 다섯 유형 비교',table('패스 근거가 있는 전술 후보',dlFields,
      items.map(r=>dlStats(dlStyles[r.kind],r.tp,r.qualified,r.ref)))+
      table('시각 변경',['송수신 시각','패스 일치','현재 단서 일치','공동 포함 1위','단독 1위'],d.metrics.filter(r=>dlUses(r,s)&&r.kind===s.kind&&r.view===s.direction).map(r=>[dlClocks[r.gate],num(r.passHit),num(r.tp),num(r.best),num(r.sole)])),scope)+
   panel('일치하지 않은 출력도 분모에 포함',
     table('후보별 근거',['맥락에서 후보','이전 패스 의존 등','현재 패스로도 성립','일치','조건 다름','연결 불가','판정 불가'],
        [[t.eligible,t.context,t.qualified,t.tp,t.wrongType,t.missing,t.unknown].map(num)])+
     note('판정 불가나 미연결 건에 대해 실제로 틀린 알림인지 확정할 수 없습니다. 한 패스에 여러 전술이 함께 표시될 수 있습니다.',true),
     '맥락만으로 성립한 경우는 현재 패스의 단서 일치 수에서 제외합니다.')
}

const dlTrialText='기본 10Hz의 공과 선수 간 접촉 반경은 0.85m이고 기본 5Hz는 1.55m입니다. 반경 확대와 0.2초에 걸친 속도 측정은 10Hz 실험입니다. 같은 자료에서 설정을 탐색해 얻은 결과입니다.'
const dlDiffTable=(rows,title)=>table(title,['기준 → 변경','둘 다 일치','새 일치','놓친 일치','F1 차이(%p)','경기별 상승 / 하락','유효 경기','95% 범위(%p)'],
  rows.map(r=>[dlArms[r.base]+' → '+dlArms[r.other],num(r.same),num(r.gain),num(r.loss),rsDelta(Number.isFinite(r.change)?100*r.change:null,2),box(r.up,r.down),box(r.known,r.games),dlBand(r)]))
const dlInterval='두 팀을 묶어 같은 경기를 다시 뽑는 방식으로 10,000회 계산한 중앙 95% 범위입니다. A리그에서만 계산했습니다. F1의 분모가 없는 경기는 상승과 하락에서 제외합니다.'
function dlTuning(s,d){
 const list=d.metrics.filter(r=>dlSame(r,s)&&r.kind===s.kind&&r.gate==='600'&&r.view==='seen')
 const changes=d.changes.filter(r=>dlSame(r,s)&&r.kind===s.kind)
 const a=list.find(t=>t.method==='native'),b=list.find(t=>t.method==='long')
 const r=changes.find(t=>t.base==='native'&&t.other==='long')
 return dlMenu(s,['gate','direction','method'])+cards(
    stat('기존 입력에서 일치',num(a.tp),box(a.tp,a.qualified)+' · 기준 '+num(a.ref)+'건'),
    stat('추가 표본에서 일치',num(b.tp),box(b.tp,b.qualified)+' · 같은 기준'),
    stat('새로 찾은 패스',num(r.gain),'양쪽에서 일치 '+num(r.same)+'건'),
    stat('놓치게 된 패스',num(r.loss),'F1이 낮아진 경기 '+box(r.down,r.known),'warn'))+
    panel(dlStyles[s.kind]+' · 어느 입력에서 잘 맞았나',
      table('입력별 전술 후보',dlFields,list.map(t=>dlStats(dlArms[t.method],t.tp,t.qualified,t.ref)))+
      note(dlTrialText)+dlDiffTable(changes,'같은 패스 번호의 교집합')+
      '<p>'+dlInterval+'</p>'+dlPath('games',s),dlClue(s,0)+' 양 끝 각각 ±0.6초 · 자동 방향 · 단일 패스 근거 필요')+
    panel('이 설정을 쓰면 얼마나 기다려야 하나',table('패스 확인까지의 지연',['입력','처리한 패스','평균 지연','120ms 이내','200ms 초과','이후 입력 제거 검사'],
       d.checks.filter(q=>dlSame(q,s)).map(q=>[dlArms[q.method],num(q.n),fmt(1000*q.delay/q.n,1)+'ms',countpct(q.immediate,q.n),countpct(q.slow,q.n),num(q.prefix)]))+
       note('같은 경기의 여러 설정을 독립 경기처럼 더하지 않습니다. 실시간 처리 장비나 네트워크 지연은 포함하지 않았습니다.',true),
       '앱이 수신을 추정한 시각과 확정한 시각 사이의 간격입니다. 각 전후반의 첫 패스부터 25건 간격으로 뒤를 잘라 결과를 다시 계산했습니다.')
}
const dlModes={native:dlArms.native,long:dlArms.long}
const dlPhysical=(s)=>pieceTools(dlCase(s,'source','추적 자료',dlGroups)+dlCase(s,'motion','접촉 설정',dlModes)+dlCase(s,'kind','단서',dlStyles)+
 (dlSource(s)==='skill'?dlCase(s,'basis','비교 기준',dlBasis):''))
const dlSelected=(s,r)=>dlSame(r,s)&&r.method===s.motion
const dlEvidence=(s)=>dlSource(s)==='skill'?s.basis:'actor'
const dlReach=(s,r)=>dlSelected(s,r)&&r.kind===s.kind&&r.basis===dlEvidence(s)
const dlPointNames={ref:'기준 패스',points:'두 선수·공의 위치',owner:'각 선수 가까이 공 있음',contact:'두 접촉 확인',continuous:'공이 끊기지 않음',adjacent:'중간에 다른 접촉 없음',motion:'최소 이동과 속도 통과',short:'기본 거리·시간 통과',tp:'일대일 연결'}
function dlMiss(s,d){
 const q=d.loss.find(t=>dlReach(s,t))
 const list=d.bounds.filter(r=>dlSelected(s,r)&&r.gate==='600')
 const series=Object.entries(dlPointNames)
 const pairs=series.map(([k,label],i)=>[label,ratio(q[k],q.ref),i?'직전 단계에서 '+num(q[series[i-1][0]]-q[k])+'건 탈락 · '+box(q[k],q.ref):num(q.ref)+'건'])
 return dlPhysical(s)+cards(
    stat('기준 패스',num(q.ref),dlStyles[s.kind]+' · '+dlBasis[q.basis]),
    stat('양쪽 접촉 인정',num(q.contact),'두 시각 모두 ±0.6초 이내'),
    stat('기본 거리·시간 일치',num(q.tp),'두 선수와 팀도 확인'),
    stat('두 상한 완화 시 일치',num(q.both),'추가 '+num(q.bothNew)+'건 · 이탈 '+num(q.bothLost)+'건'))+
    panel('패스 판정이 끊긴 단계',bars(pairs)+
      note('여기서는 해당 단서를 가진 기록이 자동 패스로 잡혔는지 확인합니다. 전술판에 후보로 오르려면 추가 조건을 통과해야 합니다.')+
      '<p>두 시각 가까이에 여러 접촉이 있을 수 있습니다. 각 단계에서 두 선수의 순서가 맞는 조합을 찾고, 마지막에만 한 번씩 연결합니다. 동시에 여러 원인이 작용할 수 있습니다.</p>',
      dlClue(s,Object.keys(dlBasis).indexOf(q.basis)))+
    panel('전체 패스에 미친 영향',
      table('거리 및 시간 제한',['조건','전체 기준','전체 출력','전체 일치','추가 출력','그중 연결','전체 F1','선택 단서의 일치'],list.map(r=>[dlLimit[r.trial],num(r.ref),num(r.pred),num(r.tp),num(r.extra),num(r.matchedExtra),pct(dlF(r.tp,r.pred,r.ref)),box(q[r.trial==='native'?'tp':r.trial],q.ref)]))+
      note('상한을 넓히면 긴 패스가 더 잡힐 수 있습니다. 새 출력 중 얼마나 같은 기록으로 확인되는지 함께 살펴보세요. 같은 경기를 사용한 사후 진단입니다.',true)+
      dlPath('curve',s,'&motion='+s.motion+'&basis='+s.basis),'마지막 열만 선택 단서로 한정합니다. 중간에 끊긴 접촉은 거리 제한을 바꿔도 살릴 수 없습니다.')
}
function dlCurve(s,d){
 const q=d.consequence.find(r=>dlReach(s,r))
 const summary=d.arrival.find(r=>dlSelected(s,r))
 const list=d.path.filter(r=>dlSelected(s,r)&&r.gate===s.gate)
 const item=list.find(r=>r.choice==='cross')
 const target=dlEvidence(s)
 const related=d.consequence.filter(r=>dlSelected(s,r)&&r.basis===target)
 return dlPhysical(s)+cards(
   stat('추가 패스',num(summary.proposed),'양쪽 측면과 공 궤적 모두 통과'),
   stat('그중 카드 연결',num(summary.cards),'58m를 넘는 전달 '+num(summary.distant)+'건'),
   stat('기존 패스의 1위 변화',num(summary.changed),num(summary.original)+'건 중 · 공동 포함'),
   stat(dlStyles[s.kind]+' 일치',num(q.tp)+' → '+num(q.found),'기준 '+num(q.ref)+'건 · 자동 방향'))+
   panel('먼 패스를 추가할 때 어떤 조건이 유효했나',
     pieceTools(dlCase(s,'gate','표의 송수신 허용',dlClocks))+
     table('긴 패스의 추가 제안',['조건','전체 출력','전체 연결','추가 출력','추가분 중 연결','추가분 중 전환 연결','전체 F1'],
       list.map(r=>[dlFilters[r.choice],num(r.pred),box(r.tp,r.ref),num(r.extra),num(r.matchedExtra),num(r[target+'New']),pct(dlF(r.tp,r.pred,r.ref))]))+
     note('추가분만 보면 두 조건을 함께 적용한 '+num(item.extra)+'건 중 '+num(item.matchedExtra)+'건을 기록과 연결했습니다. 이 가운데 '+num(item[target+'New'])+'건이 선택한 방향 전환 기준에 맞았습니다.')+
     '<p>기존 패스는 보존합니다. 80m 미만·5초 이내로 늘려 얻은 새 후보에는 양쪽 바깥 ⅓ 사이로 가로 28m 이상 이동, 초당 직선 변위 10m 이상, 직선거리가 이동 경로의 80% 이상인 조건을 적용했습니다.</p>',
     '전체 패스 중 반대 측면 전환을 따로 셉니다. 전환 기준은 '+dlBasis[target]+'입니다. 단서 선택은 아래 표와 요약에 적용됩니다.')+
   panel('추가 제안 뒤 실제로 화면에 남은 전술',
     table('추가 시 전술 일치',['단서','기준','기존 일치','변경 일치','사라진 일치','추가분에서 일치','기존 1위 일치','변경 1위 일치'],
       related.map(t=>[dlStyles[t.kind],num(t.ref),num(t.tp),num(t.found),num(t.loss),num(t.newTP),num(t.top),num(t.first)]))+
     note('원래 화면에는 거리 58m 제한과 접촉 확인 조건이 더 있습니다. 이 제한을 그대로 두고 새 후보 중 양쪽 조건을 통과한 경우를 넣어 재생했습니다. 기존 전술의 순위도 바뀔 수 있습니다.',true)+
     dlPath('miss',s,'&motion='+s.motion+'&basis='+s.basis),'자동 방향 · 양 끝 ±0.6초 고정 · 기존 및 변경 후보 모두 현재 패스 한 개로도 조건 충족')+dlStops(s,d)
}

function dlProvider(s,d){
 const basis=s.variant
 const where=r=>r.variant===basis&&r.kind===s.kind
 const t=d.agreement.find(where)
 const rows=d.external.filter(r=>r.seen===(s.feed==='seen')&&r.level===s.level&&where(r))
 const current=rows.find(r=>r.method===s.method)
 const delta=d.alternative.filter(r=>r.seen===(s.feed==='seen')&&where(r))
 const index=basis==='primary'?1:2
 const overlap=rows.filter(r=>r.history!=null).map(r=>[dlArms[r.method],num(r.tp),num(r.history),num(r.overlap),num(r.tp-r.overlap),num(r.history-r.overlap),num(r.issued)])
 return pieceTools(dlCase(s,'feed','호주 A리그 20경기',rsCut(dlGroups,['seen','skill']))+dlCase(s,'kind','단서',dlStyles)+
    dlCase(s,'variant','공급사 기준',rsCut(dlBasis,['primary','alternate']))+dlCase(s,'method','접촉 설정',dlArms)+dlCase(s,'level','화면 순위',dlRank))+
    cards(stat('위치 기준',num(t.true),num(t.measured)+'건에서 판정'),
      stat('공급사 기준',num(t.ref),num(t.n-t.unknown)+'건에서 판정'),
      stat('두 기준의 공통 기록',num(t.both),'둘 다 판단 가능 '+num(t.common)+'건'),
      stat('선택한 설정의 일치',box(current.tp,current.ref),'출력 '+num(current.pred)+'건 중 · '+dlRank[s.level]))+
    panel('같은 패스에 두 기준을 적용하면',
      '<p><b>위치 조건</b>　'+dlClue(s,0)+'</p><p><b>'+dlBasis[basis]+'</b>　'+dlClue(s,index)+'</p>'+
      table('기준별로 달라지는 패스',['단서','둘 다 해당','위치만','공급사만','둘 다 아님','하나 이상 미상'],d.agreement.filter(q=>q.variant===basis).map(q=>[dlStyles[q.kind],...[q.both,q.position,q.provider,q.negative,q.n-q.common].map(num)]))+
      note('공급사의 채널, 역할, 압박 등급과 기록 위치로 재구성한 비교 기준입니다. 같은 경기와 일부 위치 정보를 공유하므로 독립된 전술 정답으로 해석할 수 없습니다.',true),
      '선수·팀·출발·수신을 같은 기록 번호에 고정했습니다. 아래의 숫자는 두 기준 중 공급사 쪽을 적용한 결과입니다.')+
    panel('현재 패스와 함께 일치한 경우',
      table('외부 기록 조건',dlFields,rows.map(r=>dlStats(dlArms[r.method],r.tp,r.pred,r.ref)))+
      table('기준과 대조 가능한 출력',['설정','연결된 출력','조건 일치','다른 조건','기준 미상','미연결','위치 기준 일치'],rows.map(r=>[dlArms[r.method],num(r.linked),num(r.tp),num(r.rejected),num(r.unknown),num(r.pred-r.linked),num(r.attributed)]))+
      details('입력을 바꿨을 때 달라진 후보 · 순위 무관',dlDiffTable(delta,'공급사 기준과의 차이')+'<p>'+dlInterval+'</p>'),scope)+
    panel('전술판에서 나중에 확인된 패스까지 보면',
       table('현재와 연속 표시',['입력','확정 시점','연속 판정','공통','확정 때만','연속에서만','연속의 전체 출력'],overlap)+
       note('연속 판정은 처음부터 끝까지 보며 해당 전술의 근거가 된 패스 한 건을 처음 표시한 시점에 셉니다. 확정 시점 검사는 방금 들어온 패스 하나로 성립하는지도 요구합니다. 두 절차의 차이를 지연 하나로 해석할 수 없습니다.')+
       go('football?tab=evidence','연속 판정 근거'),
       '두 검사가 동일한 패스 목록을 사용한 설정만 표시합니다. A리그 추정 포함에서는 두 설정이 공통입니다.')
}
function dlRanked(s,d){
 const t=d.checks.find(r=>dlUses(r,s))
 const list=d.labels.filter(r=>dlUses(r,s)&&r.view===s.direction).sort((a,b)=>b.first-a.first||b.qualified-a.qualified)
 const title=r=>styleNames[r.kind]||r.kind
 return dlMenu(s,['gate','kind'])+cards(
   stat('패스 확정 순간',num(t.n),'확인한 이후 첫 시각'),
   stat('자동 방향 확인',box(t.correct,t.auto),num(t.n-t.auto)+'건 자동 방향 미상'),
   stat('자동 설정에서 후보',num(t.ranked),num(t.ready)+'건 비교 가능'),
   stat('공동 1위인 순간',num(t.tied),'자동 설정의 후보가 있는 시점 중 '+share(t.tied,t.ranked)))+
   panel('패스를 확인할 때 어떤 전술이 표시됐나',
     table('실시간 후보 순위',['전술','후보','공동 포함 1위','단독 1위','다른 전술과 동점','세 단서로 1위','네 단서로 1위'],
       list.map(r=>[esc(title(r)),...[r.qualified,r.first,r.sole,r.shared,r.three,r.four].map(num)]))+
     note('화면의 네 가지 단서 중 첫 두 가지를 포함해 세 가지 이상에 맞아야 합니다. 같은 패스에 여러 전술이 겹치거나 앞선 플레이의 맥락이 남습니다. 횟수를 합해 공격 점유 시간이나 실제 작전 비율로 볼 수 없습니다.',true),
     '표는 '+dlView[s.direction]+' 기준입니다. 위 카드의 방향과 동점 계산은 자동을 기준으로 고정했습니다. 18개 이름은 전술판의 분류입니다.')+
   dlPath('timeline',s)
}
function dlFixtures(s,d){
 const items=d.fixtures.filter(q=>dlUses(q,s)&&q.kind===s.kind)
 const names=q=>esc((F.matches||[]).find(m=>m.key===q.game)?.title||q.game)
 const active=items.filter(q=>q.ref>0)
 const choice=[...active].sort((a,b)=>b.ref-b.tp-(a.ref-a.tp))[0]
 return dlMenu(s,['gate','direction'])+
   cards(stat('경기 수',num(items.length),'이 중 기준이 있는 경기 '+num(active.length)),
      stat('기준 패스',num(sum(items,'ref')),dlStyles[s.kind]),
      stat('단서 일치',num(sum(items,'tp')),'후보 '+num(sum(items,'qualified'))+'건'),
      stat('놓친 기록 최다',choice?esc(choice.game):'—',choice?num(choice.ref-choice.tp)+'건 미확인':'해당 기준 없음'))+
   panel('경기별로 다시 계산한 점수',
      table('경기별 확인 수',['경기','기준','패스 일치','후보','일치','1순위 일치','단독 1위 일치','정밀도','재현율','F1'],items.map(r=>[
         names(r),num(r.ref),num(r.passHit),num(r.qualified),num(r.tp),num(r.best),num(r.sole),share(r.tp,r.qualified),share(r.tp,r.ref),pct(dlF(r.tp,r.qualified,r.ref))]))+
      details('원래 입력에서 홈과 원정 따로 보기',table('양 팀 비교',['경기','팀','기준','10Hz 일치 / 출력','5Hz 일치 / 출력'],
        items.flatMap(r=>['H','A'].map(side=>{
          const p=hz=>d.sides.find(t=>t.hz===hz&&t.side===side&&t.game===r.game&&t.kind===s.kind&&t.seen===r.seen)
          const a=p(10),b=p(5)
          return [names(r),endpointNames[side],num(a.ref),box(a.tp,a.qualified),box(b.tp,b.qualified)]
        }))))+
      note('기본 10Hz와 5Hz의 팀별 비교는 위에서 선택한 실험 설정에 영향받지 않습니다. 각 팀의 기준 패스 수가 다를 수 있습니다.'),'양 끝 ±0.6초 · 방향 자동 · 전체 점수는 경기별 일치와 출력, 기준 수를 따로 합해 계산합니다.')
}
function dlPositions(s,d){
 const source=dlSource(s)
 const games=d.games.filter(r=>r.sport===source),list=d.placement.filter(r=>r.sport===source&&r.points!=='actor')
 const names={event:'기록',ball:'공'}
 const n=sum(games,'passCount')
 return pieceTools(dlCase({...s,source:dlSource(s)},'source','기준 자료',{skill:'호주 A리그',elastic:'독일 · DFL',metrica:'Metrica'}))+
   cards(stat('성공 패스 목록',num(sum(games,'listed')),num(games.length)+'경기'),
      stat('수신까지 확인',num(n),'두 시각이 같은 경우 '+num(sum(games,'immediate'))+'건'),
      stat('골키퍼가 보냄',num(sum(games,'keepers')),'길이 제한 없음'),
      stat('선수와 공을 모두 감지',source==='skill'?num(sum(games,'joint')):'—','호주 A리그에서만 직접 감지 구분'))+
   panel('출발과 도착 위치를 바꾸면 기준도 바뀌나',
     table('다른 위치를 대입한 결과',['단서','대체 좌표','선수 기준','대체 기준','공통 양성','사라짐','새로 해당','비교 가능','미상','경기장 밖'],list.map(r=>[dlStyles[r.kind],names[r.points],
       ...[r.first,r.second,r.keep,r.loss,r.gain,r.both,r.missing,r.outside].map(num)]))+
     note('출발과 수신 시각은 그대로 두고 두 지점의 위치만 바꿨습니다. 주변 상대와 동료 간격은 선수 위치에서 구한 값을 유지합니다. 사라짐과 새로 해당은 두 기준을 모두 판정할 수 있는 경우만 셉니다. 미상과 경기장 밖은 대체 위치의 상태입니다.')+
     (source==='skill'?'<p>두 선수 모두 직접 감지 '+box(sum(games,'players'),n)+'건 · 공 양 끝 모두 직접 감지 '+box(sum(games,'ball'),n)+'건입니다. 기준을 계산할 때는 공급사의 추정도 포함합니다.</p>':''),
     '독일은 위치를 따로 적은 사건표가 없어 공과 선수만 비교했습니다. 공급사마다 성공과 수신을 기록한 방식이 다릅니다.')
}

const dlAll='도표에는 시각이 없습니다. 같은 팀에서 시작과 도착이 각각 허용 거리 안인 조합을 최대한 많이 찾고, 같은 수라면 거리 합이 작은 쪽을 택했습니다. 반복되는 골킥의 경우 다른 패스와 연결될 수 있습니다.'
const dlBuild='골키퍼가 자기 골라인 35m 안에서 출발해 자기 진영의 동료에게 25m 이내로 전달에 성공한 경우입니다. StatsBomb 쪽은 수신자 기록도 확인합니다.'
const dlEntry=s=>pieceTools(dlCase(s,'year','대회',pieceYears)+dlCase(s,'metric','배급 조건',dlTable)+dlCase(s,'strict','5m 분석 대상',{'0':'모든 연결','1':'서로 후보가 하나인 연결만'}))
const dlBucket={goal:'골킥',free:'프리킥',rest:'나머지',all:'전체'}
const dlToCup=(s,no)=>go('football?tab=delivery&view=match&year='+s.year+'&match='+no,'경기 '+no)
const dlClub=n=>esc(cupTeamName({listed:n}))
function dlDistribution(s,d){
 const report=d.cups.find(q=>String(q.year)===s.year)
 const subset=report.outcomes.filter(r=>String(r.strict)===s.strict)
 const t=subset.find(r=>r.kind===s.metric)
 const base=report.checks.find(r=>r.mode==='paired'&&r.gate===5)
 const z=report.source
 const path=report.checks.filter(r=>r.mode==='paired').map(r=>[r.gate+'m',num(r.pairs),num(r.unique),pct(r.f1),range([r.low,r.high])])
 const tests=report.checks.filter(r=>r.gate===5)
 const unusual=[...report.fixtures].sort((a,b)=>Math.abs(b.buildS-b.buildF)-Math.abs(a.buildS-a.buildF)).slice(0,6)
 return dlEntry(s)+cards(
   stat('FIFA 배급 화살표',num(z.charts),'64경기 · 양 팀 따로 128개 기록'),
   stat('StatsBomb 골키퍼 패스',num(z.records),num(z.completeS)+'건 완료'),
   stat('양 끝 5m 내 연결',num(base.pairs),'각각 후보가 하나 '+num(base.unique)+'건'),
   stat('양쪽 모두 조건 충족',num(t.both),dlTable[s.metric]+' · '+num(t.n)+'건 중'))+
   panel('조건이 맞는 경로가 얼마나 겹치나',
     table('연결과 전체 단서 수',['배급 조건','FIFA 전체','StatsBomb 전체','연결 중 FIFA','연결 중 StatsBomb','공통','연결 중 F1','전체 F1'],subset.map(q=>[
       dlTable[q.kind],num(q.allF),num(q.allS),num(q.f),num(q.s),num(q.both),pct(q.matched),pct(q.conservative)]))+
     note('짧은 빌드업은 '+dlBuild+' 긴 전진은 길이 25m 이상이고 상대 골문 쪽으로 20m 이상 이동한 경우입니다.')+
     '<p>공통 수를 두 배 한 뒤 두 자료의 해당 건수를 더한 값으로 나눠 F1을 구합니다. 연결된 것만 보면 두 지점이 비슷하다는 조건 때문에 더 높아질 수 있습니다. 전체 F1에서는 배급 횟수가 같아도 경로가 연결되지 않으면 일치로 세지 않습니다.</p>',
     '선택한 조건에서 두 자료의 해당 건수가 같은 팀 기록은 '+box(t.exact,128)+'건, 절대 차이 평균은 '+fmt(t.mae,2)+'건, 최대는 '+num(t.worst)+'건입니다.')+
   panel('우연히 비슷한 경로를 짝지었을 가능성',
     table('양 끝점 허용 거리',['양쪽 각각','전체 연결','쌍방 단일 후보','전체 배급 F1','경기별 95% 범위'],path)+
     table('같은 기준의 대조',['5m 조건','연결','전체 F1','원래와 차이(%p)','차이 범위(%p)'],tests.map(r=>[
       dlCompare[r.mode],num(r.pairs),pct(r.f1),rsDelta(100*r.diff,1),fmt(100*r.dLow,1)+' ~ '+fmt(100*r.dHigh,1)]))+
     table('연결 뒤의 거리',['해당 지점','연결','평균 거리','중앙값','90백분위'],report.offsets.filter(r=>String(r.strict)===s.strict).map(r=>[
       r.point==='begin'?'출발':'도착',num(r.n),...[r.average,r.median,r.p90].map(v=>fmt(v,2)+'m')]))+
     note(dlAll,true), '각 대회에서 경기별 양 팀 기록을 묶어 10,000회 복원추출했습니다. 위 두 표는 전체 배급의 경로 연결, 마지막 거리 표만 선택한 5m 분석 대상입니다.')+
   panel('재개 방식별 짧은 빌드업',
     table('재개 구분',['StatsBomb 분류','시도','완료','짧은 빌드업','5m 연결','공통 빌드업'],report.groups.map(r=>[dlBucket[r.group],num(r.n),num(r.ok),num(r.build),num(r.paired),num(r.shared)]))+
     table('짧은 배급 차이가 큰 팀',['경기','팀','상대','도표','기록','5m 연결 중 공통'],unusual.map(r=>[
       dlToCup(s,r.match),dlClub(r.team),dlClub(r.rival),num(r.buildF),num(r.buildS),num(r.retained)]))+sbCredit(),
     '두 표 모두 5m 전체 연결 기준입니다. 손으로 던진 공과 손에서 떨어뜨려 찬 공은 두 자료에서 분류 방식이 다를 수 있습니다.')
}
function dlMatch(s,d){
 const a=d.cups.find(q=>String(q.year)===s.year)
 const fixtures=F.cup[s.year].fixtures
 const game=fixtures.find(r=>r.game===Number(s.match))
 const r=a.fixtures.filter(t=>t.match===game.game)
 const form=Object.fromEntries(fixtures.map(m=>[String(m.game),cupTitle(m)]))
 const z=a.source
 const team=t=>dlClub(t.team)
 return pieceTools(dlCase(s,'year','대회',pieceYears)+dlCase(s,'match','경기',form))+
   cards(stat('도표의 전체 화살표',num(sum(r,'charts')),'세 방식 합 · 두 팀'),
     stat('사건의 패스',num(sum(r,'records')),'당시 역할이 골키퍼'),
     stat('경로 연결',num(sum(r,'paired')),'양쪽 모두 5m 이내'),
     stat('공통 짧은 빌드업',num(sum(r,'retained')),'시각 없는 경로 대조'))+
   panel(esc(cupTitle(game)),
     table('배급 출처별 숫자',['팀','FIFA 배급 쪽','골키퍼 수','그림 화살표','도표 수치 합','선수 표 패스','StatsBomb 패스','5m 연결','쌍방 단일 후보'],
        r.map(t=>[team(t),labelSource(game.url+'#page='+t.page,t.page+'쪽'),...[t.keepers,t.charts,t.printed,t.passes,t.records,t.paired,t.unique].map(num)]))+
     table('배급별 완료와 빌드업',['팀','그림 완료','기록 완료','그림 빌드업','기록 빌드업','공통 빌드업','골킥','골킥 빌드업'],
        r.map(t=>[team(t),...[t.ok,t.completeS,t.buildF,t.buildS,t.retained,t.goal,t.goalBuild].map(num)]))+
     table('세 방식별 분포',['팀','도표 발','기록 발','도표 드롭킥','기록 드롭킥','도표 던짐','기록 던짐','기타 기록'],
        r.map(t=>[team(t),...[t.feet,t.feetS,t.hand,t.handS,t.throw,t.throwS,t.otherS].map(num)]))+
     note('같은 선수가 다른 포지션에서도 뛴 경우, 포지션별 기록의 범위가 다를 수 있습니다. 도표에서 개인별로 분리할 수 없는 화살표는 팀 단위로만 비교했습니다.',true)+
     cupLink(game)+' · '+cupFile('view=sheets&amp;year='+s.year+'&amp;match='+game.game,'이 경기의 팀 배치 비교')+sbCredit(),dlAll)+
   panel('대회 전체에서 수치가 다른 경우',
     table('도표와 선수 기록 대조',['검사','일치한 팀 기록','대회 전체 첫 합','대회 전체 둘째 합'],
       [['화살표와 도표 수치 합',z.sameChart,z.charts,z.printed],['화살표와 선수별 패스',z.samePass,z.charts,z.passes],['완료 표시와 선수별 성공',z.sameComplete,z.ok,z.complete],
       ['도표의 라인 돌파와 선수별 패스 돌파',z.sameLines,z.lineNumber,z.passBreak]].map(([k,h,a,b])=>[k,box(h,128),num(a),num(b)]))+
     note('골키퍼를 둘 이상 기용한 팀 기록 '+num(z.multi)+'건, 골키퍼로 뛴 선수가 필드 역할도 맡은 경우 '+num(z.mixed)+'건입니다. 도표의 경기장 밖 시작점 '+num(z.outsideStart)+'건, 끝점 '+num(z.outsideEnd)+'건은 경계에 붙이지 않았습니다.'),
     'FIFA 문서 내부의 서로 다른 집계입니다. 수치가 달라도 한쪽의 오류라고 단정하지 않습니다.')
}
function bindDelivery(params){
 const pick=(k,o,f)=>Object.hasOwn(o,params.get(k))?params.get(k):f
 const input=pick('source',dlGroups,'seen')
 const s={view:pick('view',dlPages,'timeline'),cue:pick('cue',{switch:1,escape:1},params.get('kind')==='escape'?'escape':'switch'),
   middle:pick('middle',dlMiddle,'original'),minimum:pick('minimum',dlMinimum,'9'),method:pick('method',dlArms,'native'),
   kind:pick('kind',dlStyles,'switch'),direction:pick('direction',dlView,'seen'),
   gate:pick('gate',dlClocks,'600'),source:input,feed:pick('feed',{seen:1,skill:1},input==='skill'?'skill':'seen'),
   level:pick('level',dlRank,'eligible'),variant:pick('variant',{primary:1,alternate:1},'primary'),
   basis:pick('basis',dlBasis,'primary'),motion:pick('motion',dlModes,'long'),
   year:pick('year',pieceYears,'2023'),metric:pick('metric',dlTable,'build'),
   strict:pick('strict',{'0':1,'1':1},'0'),match:pick('match',Object.fromEntries(Array.from({length:64},(_,i)=>[i+1,1])),'1')}
 const pages={timeline:dlTimeline,tune:dlTuning,miss:dlMiss,curve:dlCurve,receiver:dlReceiver,provider:dlProvider,rank:dlRanked,games:dlFixtures,points:dlPositions,cup:dlDistribution,match:dlMatch}
 const main=$('#dl-result')
 function render(){
   $$('[data-dl]').forEach(b=>b.setAttribute('aria-pressed',String(s.view===b.dataset.dl)))
   main.innerHTML=pages[s.view](s,F.delivery)
   main.querySelectorAll('select').forEach(el=>el.onchange=()=>{
     const k=el.id.slice(3)
     s[k]=el.value
     if(k==='source'&&dlSource(s)==='skill')s.feed=s.source
     if(k==='feed')s.source=s.feed
     if(k==='kind'&&['switch','escape'].includes(s.kind))s.cue=s.kind
     if(k==='cue')s.kind=s.cue
     if(k==='method'&&Object.hasOwn(dlModes,s.method))s.motion=s.method
     if(k==='motion')s.method=s.motion
     render()
     $('#'+el.id)?.focus({preventScroll:true})
   })
 }
 $$('[data-dl]').forEach(el=>el.onclick=()=>{s.view=el.dataset.dl;render()})
 render()
}

const dlDisplayed={extra:'새로 나온 모든 패스',linked:'송수신이 연결된 패스',actor:'선수 위치 전환과 연결',primary:'외곽 채널 전환과 연결',alternate:'보조 전환 기준과 연결'}
const dlStatus={interruption:'제3자가 공에 근접',invalid:'양 끝 소유 확인 불가',distance:'전달 58m 초과',hold:'비교 보류',ball:'공 관측 부족',stopped:'전환 경로 확인 불가',position:'측면 이동 조건 미달',support:'3초 초과 · 상대 4m 미만',unknown:'3초 초과 · 상대 거리 미상',context:'맥락 포함 시 제외',accepted:'전환 후보로 표시'}
const dlMiddle={original:'제3자 근접 시 보류',experimental:'새 긴 전환만 근접 보류 제외'}
const dlMinimum={'0':'현재 6m 이내만','1':'상대 1명 이상 관측','9':'상대 9명 이상 관측','11':'상대 11명 관측'}
function dlStops(s,d){
 const rows=d.display.filter(r=>dlSelected(s,r))
 const target=dlEvidence(s)
 const q=rows.find(r=>r.group===target)
 return panel('기록과 연결된 추가 전환은 어디에서 보류됐나',
    table('추가 전환의 첫 보류 사유',['통과·보류 지점',...rows.map(r=>dlDisplayed[r.group])],
      [['전체',...rows.map(r=>num(r.n))],...Object.entries(dlStatus).filter(([k])=>k==='accepted'||rows.some(r=>r[k]>0)).map(([k,label])=>[label,...rows.map(r=>num(r[k]))])])+
    note(dlDisplayed[q.group]+' '+num(q.n)+'건 가운데 58m를 초과한 전달이 '+num(q.far)+'건입니다. 그중 제3자 근접과 겹친 '+num(q.overlap)+'건은 근접 사유로만 셌습니다.')+
    '<p>제3자 근접은 중간에 같은 다른 선수가 두 번 연속 공 가까이 잡힌 경우입니다. 실제로 건드렸는지는 알 수 없습니다. 표의 각 열은 같은 추가 후보에서 뽑은 부분집합이므로 열끼리 더하지 않습니다.</p>'+
    dlPath('receiver',s,'&motion='+s.motion+'&basis='+s.basis),
    '양 끝 ±0.6초 · 양쪽 측면과 공 궤적 모두 통과한 추가 패스 · 방향 전환만 집계')
}
function dlReceiver(s,d){
 const base=q=>dlSelected(s,q)
 const show=d.receiver.filter(base)
 const kind=s.cue,basis=dlEvidence(s)
 const rows=d.observed.filter(r=>base(r)&&r.kind===kind&&r.basis===basis)
 const match=r=>String(r.minimum)===s.minimum&&r.middle===s.middle
 const z=show.find(match),t=rows.find(match)
 const stage={...s,kind}
 const selects=dlCase(s,'source','추적 자료',dlGroups)+dlCase(s,'motion','접촉 설정',dlModes)+
    dlCase(s,'cue','단서',rsCut(dlStyles,['switch','escape']))+
    (dlSource(s)==='skill'?dlCase(s,'basis','비교 기준',dlBasis):'')+
    dlCase(s,'middle','추가 긴 패스',dlMiddle)+dlCase(s,'minimum','거리 보완 조건',dlMinimum)
 const pos=show.filter(r=>r.middle===s.middle)
 const group=rows.filter(r=>r.middle===s.middle)
 return pieceTools(selects)+cards(
   stat('수신 간격을 알 수 없는 카드',box(z.unresolved,z.cards),'기본 거리 제한 6m'),
   stat('다시 측정한 간격',num(z.filled),'공급사 위치와 4m 판정 충돌 '+num(z.reversed)+'건'),
   stat('후보 일치 변화',num(t.prior)+' → '+num(t.tp),'전체 출력 '+num(t.old)+' → '+num(t.pred)),
   stat('1위 목록 변화',box(z.changed,z.n),'다른 16개 전술에도 변화 '+num(z.others)+'건'))+
   panel(dlStyles[kind]+' · 수신 때의 간격을 어디까지 쓸까',
     table('수신 간격과 후보 일치',dlFields,group.map(q=>dlStats(dlMinimum[q.minimum],q.tp,q.pred,q.ref)))+
     note('기본 계산은 반경 6m 안의 상대만 찾습니다. 주변에 상대가 없어도 6m 밖 선수가 측정되면 거리를 구할 수 있습니다. 실험은 수신 시 상대 위치가 실제 입력에 있을 때만 빈 간격을 채웁니다.')+
     '<p>관측된 인원이 적으면 더 가까운 상대가 빠져 있을 수 있습니다. 기준은 '+dlBasis[basis]+'입니다. '+dlClue(stage,Object.keys(dlBasis).indexOf(basis))+'</p>',
      '모든 행은 궤적과 측면 조건으로 얻은 추가 패스를 포함합니다. 자동 방향 · 양 끝 ±0.6초 · '+dlMiddle[s.middle])+
   panel('관측되지 않은 상대가 더 가까웠을까',
     table('거리 재계산의 위험',['거리 보완 조건','다시 계산','더 가까운 상대 있음','4m 아래로 바뀜','1순위 변동','다른 전술도 변동'],
       pos.map(q=>[dlMinimum[q.minimum],num(q.filled),num(q.nearer),num(q.reversed),num(q.changed),num(q.others)]))+
     note('원래 간격 미상 중 상대 좌표 전무 '+num(z.noOpponent)+'건, 경기장 밖에만 관측 '+num(z.outside)+'건, 6m 밖에서 좌표를 얻은 경우 '+num(z.outOfRange)+'건입니다. 원래 간격을 알던 카드는 '+num(z.known)+'건입니다.')+
     (s.source==='seen'?'같은 시각의 공급사 추정 좌표를 모두 포함해 다시 비교했습니다. 여기서도 누락과 위치 오차가 있을 수 있습니다.':'이 입력은 공급사의 좌표를 모두 사용합니다. 같은 원자료로 확인했기 때문에 독립적인 누락 검사로 해석할 수 없습니다.'),
     '기존 6m 범위를 넘은 상대 중 가장 가까운 선수의 위치를 비교합니다.')+
   panel('제3자 근접을 다르게 처리하면',
     table('두 조건과 전술 변화',['중간 선수 처리','거리 보완','새 후보','그중 일치','기존 후보 이탈','기존 일치 이탈','새 긴 패스 일치','1순위 일치','단독 1위 일치'],
       rows.map(q=>[dlMiddle[q.middle],dlMinimum[q.minimum],num(q.new),num(q.newMatches),num(q.removed),num(q.loss),num(q.newLongMatches),num(q.best),num(q.sole)]))+
     note('새 후보와 이탈은 6m·근접 보류를 함께 쓴 최초 조건과 비교합니다. 가운데 다른 선수의 접촉 증거가 기록되지 않은 긴 패스를 추가한 경우에 한해서만 근접 보류를 해제해 봤습니다. 두 설정 모두 사후 실험입니다.',true)+
     dlPath('curve',stage,'&motion='+s.motion+'&basis='+s.basis),'제3자가 실제로 공을 건드렸을 수 있습니다. 경기 결과를 바꾸거나 추가 패스를 확정하는 기능은 아닙니다.')
}
