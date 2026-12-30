// Each panel keeps the clock, population, and question of its own test.
const restartPages={forecast:'코너킥 전후',confidence:'예측 확률',scan:'재개 찾기',taker:'재개한 선수',timing:'두 시각',gaps:'공의 기록 방식',...(D.restartVideo?{film:'중계 영상'}:{})}
const restartSources={dfl:'분데스리가 · 7경기',metrica:'Metrica · 3경기'}
const restartRate={'10':'초당 10번','25':'초당 25번'}
const restartWindows={'500':'±0.5초','2000':'±2초','5000':'±5초'}
const restartArms={base:'기본 반경',wide:'1.8m 이내',edge:'1.8m · 경계 밖도 허용'}
const restartSignals={all:'전체 신호',named:'선수 한 명을 지목한 신호'}
const restartEvent={all:'모든 재개',...pieceLeague,start:'킥오프',unknown:'종류 보류'}
const restartModes={time:'시간',team:'시간과 팀',actor:'시간과 선수',kind:'시간과 종류',both:'시간·종류·선수'}
const restartProviders={metrica25:'Metrica 25Hz',metrica10:'Metrica 10Hz',dfl25:'분데스리가 25Hz',dfl10:'분데스리가 10Hz',skill:'A리그 · 추정 포함',detected:'A리그 · 감지 좌표만'}
const restartTimes={before:'기록 1초 전',record:'사건 기록 시각',ahead:'전환 1초 전',last:'전환 0.04초 전',onset:'진행 전환 시각'}
const restartSteps={active:'진행 → 진행',inactive:'중단 → 중단',out:'진행 → 중단',back:'중단 → 진행',unknown:'상태 미확인'}
const restartCups={teams:'월드컵 · 양 팀 제외',game:'월드컵 · 한 경기씩 제외',test:'월드컵 · 시험 7경기',val:'월드컵 · 검토 6경기',review:'월드컵 · 검토와 시험',dfl:'분데스리가 · 다른 대회'}
const restartGoals={short:'짧은 코너킥',shot:'10초 안에 같은 팀 슛'}
const restartInputs={constant:'학습 빈도',placement:'선수 배치',movement:'배치와 움직임',full:'공과 선수'}
const restartThresholds={alerts:'학습 점수 80분위 초과',half:'확률 50% 이상'}
const restartFilmTypes={total:'재개 전체',corner:'코너킥',restart:'직접 프리킥',penalty:'페널티킥',start:'킥오프',clear:'클리어링 대조',other:'나머지 장면'}
const restartFootage={standard:'표준 6Hz',fallback:'표준 6Hz · 보정 실험',detail:'정밀 10Hz'}
const restartSubsets={all:'전체',test:'시험',valid:'검토',train:'학습'}
const restartView={scene:'같은 경기 화면 유지',unbroken:'구간 전체 연결'}
const rsSelect=(s,k,label,o)=>select('rs-'+k,label,Object.entries(o),s[k])
const rsCut=(o,keys)=>Object.fromEntries(Object.entries(o).filter(([k])=>keys.includes(k)))
const rsMs=t=>Number.isFinite(t)?fmt(t/1000,3)+'초':'—'
const rsBefore=t=>t?fmt(Math.abs(t)/1000,t%1000===0?0:1)+'초 '+(t<0?'전':'후'):'기록 시각'
const rsDelta=(v,n=4)=>Number.isFinite(v)?(v>0?'+':'')+fmt(v,n):'—'
const rsCI=a=>a.map(x=>rsDelta(x)).join(' ~ ')
const rsYear=(s)=>s.cup==='dfl'?'분데스리가':'2022 남자 월드컵'
const rsChoose=(s,plain=false)=>pieceTools(rsSelect(s,'cup','검증 구분',restartCups)+rsSelect(s,'goal','예측 결과',restartGoals)+rsSelect(s,'inputs','모델 입력',restartInputs)+(plain?'':rsSelect(s,'level','알림 기준',restartThresholds)))
const rsGrid=(s)=>rsSelect(s,'source','추적 자료',restartSources)+rsSelect(s,'hz','좌표 주기',restartRate)
const rsAdvance=(view,copy)=>go('football?tab=restart&view='+view,copy)
const rsDelayText=id=>({first:'첫 선수 후보',motion:'공의 첫 변화',0:'원 기록'}[id]||rsBefore(Number(id)))
const rsForm=(label,arm)=>[label,num(arm.tp),num(arm.pred),num(arm.ref),pct(arm.precision),pct(arm.recall),pct(arm.f1)]
const rsBrier='확률과 실제 결과의 차이를 제곱해 평균한 값입니다. 작을수록 정확합니다.'
const rsDenominator='10Hz는 초당 10번, 25Hz는 초당 25번입니다. 같은 경기를 반복해서 본 결과입니다.'
function restartPanel(){
 return `<div class="controls" aria-label="경기 재개 분석">${Object.entries(restartPages).map(([k,v])=>`<button type="button" data-rs="${k}">${v}</button>`).join('')}</div><div id="rs-result"></div>`+
   sourceFoot('SambaGraph · StatsBomb · Metrica Sports · DFL / IDSSE · SkillCorner'+(D.restartVideo?' · SoccerNet':'')+' · 검증용 분석')
}
function rsCornerIntro(s,q){
 const text=s.goal==='shot'?'같은 팀이 10초 안에 슛한 경우입니다. 다음 재개 시각을 넘기지 않습니다. 이 결과만으로 코너킥이 슛의 원인이라고 판단할 수 없습니다.':
   (s.cup==='dfl'?'분데스리가는 기록의 TargetArea가 short인 킥을 사용했습니다. 월드컵의 15m 기준과 차이가 있을 수 있습니다.':'StatsBomb 사건의 시작과 끝을 105×68m에 맞춰 거리가 15m 이하인 패스를 셌습니다. 직접 슛은 분모에 남겼습니다.')
 const exclude={game:'평가 경기 한 개씩만 학습에서 뺐습니다.',teams:'각 경기마다 두 팀 중 어느 한 팀이 나온 다른 경기까지 학습에서 뺐습니다.',review:'검토와 시험 13경기입니다. 두 그룹을 다시 더하지 마세요.'}[s.cup]||'같은 학습 자료로 만든 모델을 전달했습니다.'
 return note(`${rsYear(s)} ${num(q.games)}경기 · ${num(q.n)}개 코너킥. ${text} ${exclude} 이미 코너킥을 한다는 사실과 공격 팀, 기록 시각이 주어진 상황입니다.`)
}
function rsForecast(s,d){
 const timeline=d.corners.estimates[s.cup][s.goal]
 const v=timeline[s.offset],q=v.comparisons[s.inputs],base=v.comparisons.constant
 const stats=q[s.level],context=v.observed
 const units=d.corners.offsets
 const past=Number(s.offset)<0
 const controls=`<div class="controls" aria-label="코너 기록 시각과 간격">${units.map(t=>`<button data-rs-time="${t}" aria-pressed="${String(t)===s.offset}">${rsBefore(t)}</button>`).join('')}</div>`
 const columns=['기준','일치','알림','정답','정밀도','재현율','F1']
 const alarms=Object.entries(restartInputs).map(([key,v0])=>rsForm(v0,v.comparisons[key][s.level]))
 alarms.push(rsForm('두 번째 공격수 15m 안',v.alert))
 const steps=units.map(t=>{
  const a=timeline[t],m=a.comparisons[s.inputs],r=m[s.level],g=a.observed
  const title=rsBefore(t)
  return [t===+s.offset?badge(title):title,box(r.tp,r.pred),pct(r.recall),fmt(m.loss,4),rsDelta(m.gain),fmt(m.local,3),num(g.usable),num(g.history),box(g.advanced,g.ball)]
 })
 const models=Object.entries(restartInputs).map(([k,v0])=>{
   const a=v.comparisons[k]
   return [v0,fmt(a.loss,4),rsDelta(a.gain),rsCI(a.range),fmt(a.shifted,4),num(a.less),num(a.more),num(a.equal),pct(a.correct/a.n)]
 })
 const trial=q.range[0]>0?'경기 단위로 다시 뽑아도 빈도 기준보다 오차가 작은 쪽에 구간이 놓였습니다.':q.range[1]<0?'빈도 기준보다 오차가 커진 쪽에 구간이 놓였습니다.':'경기를 다시 뽑은 오차 차이의 범위에 0이 포함됩니다.'
 return rsChoose(s)+controls+
    cards(stat('알림 중 일치',box(stats.tp,stats.pred),pct(stats.precision)+' · '+rsBefore(+s.offset)),
      stat('기록에서 찾은 수',box(stats.tp,v.positives),pct(stats.recall)+' · '+restartGoals[s.goal]),
      stat('제곱 오차',fmt(q.loss,4),'학습 빈도만 쓰면 '+fmt(base.loss,4)),
      stat('같은 경기 안 순위',fmt(q.local,3),num(q.compared)+'경기 · '+num(q.pairs)+'쌍'))+
    rsCornerIntro(s,v)+
    panel('킥 전후에 무엇이 보였나',
       table('관측 시각별 코너킥 전개',['관측 시점','일치 / 알림','재현율','제곱 오차','빈도 대비 개선','경기 안 AUC','배치 확보','이동 확보','5m 밖 / 공 관측'],steps)+
       note((past?'기록 전까지 들어온 위치만 썼습니다. 기록 시각은 실제 접촉 순간과 다를 수 있습니다.':'현재 선택한 시점에는 킥 이후의 단서가 들어올 수 있습니다. 사전 예측으로 해석하지 마세요.')+
        ' 공이 이미 기록한 코너 지점과 5m보다 멀었던 횟수를 끝 열에 표시했습니다. 누락이나 위치 고정도 확인해야 합니다.',!past)+
       `<p>${restartInputs[s.inputs]} · 사용 가능한 배치 ${box(context.usable,v.n)}, 1초 전 배치도 있는 경우 ${num(context.history)}건, 코너 방향이 기록과 일치한 경우 ${num(context.side)}건입니다. 배치가 빠진 장면에는 학습 빈도를 썼습니다.</p>`,
       '각 시점마다 그때까지 읽은 정보로 같은 사건을 비교했습니다. 0초와 이후 수치는 복기용입니다.')+
    panel('한 번 울릴 때 얼마나 믿을 수 있나',
       table('코너킥 알림의 정확성',columns,alarms)+
       `<p>학습 점수 상위 기준은 이 모델에서 ${pct(q.cutLow,2)}~${pct(q.cutHigh,2)}입니다. 모든 장면에서 같은 확률을 내는 빈도 기준은 자기 문턱을 넘지 않습니다. 맨 아래 기준은 추정 코너에서 두 번째로 가까운 공격수의 거리를 봅니다.</p>`+
       rsAdvance('confidence&cup='+s.cup+'&goal='+s.goal+'&inputs='+s.inputs+'&offset='+s.offset,'확률 구간에서 확인'),
       scope)+
    panel('경기를 바꾸면 얼마나 달라지나',
       table('확률 점수 비교',['입력','제곱 오차','개선','개선의 95% 범위','다음 킥으로 교체','나아짐','나빠짐','동률','0.5 정확도'],models)+
       note((s.inputs==='constant'?'빈도 자체와 비교한 개선은 항상 0입니다.':trial)+' 같은 팀의 재등장이나 비교 간 자료 재사용까지 반영하는 범위는 아닙니다.')+
       `<p>학습 ${num(v.smallest)}~${num(v.largest)}경기 · ${num(v.minN)}~${num(v.maxN)}코너. 평가한 팀의 ${box(v.common,v.games*2)}자리는 해당 학습 경기에도 등장합니다. 같은 팀이 여러 경기에 나오면 여러 번 셉니다.</p>`+
       go('football?tab=pieces&view=records&year=2022&metric=short','기록한 짧은 킥 대조'),
       rsBrier+' 개선은 학습 빈도의 오차에서 각 모델의 오차를 뺀 값입니다. 경기를 '+num(d.corners.draws)+'번 재표집했습니다. 다음 킥 열은 점수를 경기 안에서 한 칸씩 옮긴 대조입니다.')
}


function rsConfidence(s,d){
 const v=d.corners.estimates[s.cup][s.goal][s.offset]
 const q=v.comparisons[s.inputs]
 const x=[0,...d.corners.limits,1]
 const bands=q.bands.map((b,i)=>[pct(x[i],0)+' ~ '+pct(x[i+1],0),num(b.n),pct(b.stated),num(b.truth),pct(b.rate),
       b.n?rsDelta(100*(b.stated-b.rate),1)+'%p':'—',box(b.tp,b.calls)])
 const conditions=q.context.map((a,i)=>[['공 위치 없음','코너 5m 이내','코너에서 5m 밖'][i],num(a.n),num(a.truth),pct(a.stated),pct(a.rate),
      fmt(a.loss,4),fmt(a.baseline,4),box(a.tp,a.calls)])
 const trials=Object.entries(restartCups).map(([k,n])=>{
   const trial=d.corners.estimates[k][s.goal][s.offset]
   const a=trial.comparisons[s.inputs]
   return [k===s.cup?badge(n):n,box(trial.positives,trial.n),box(a.alerts.tp,a.alerts.pred),fmt(a.loss,4),rsDelta(a.gain),
     rsCI(a.range),fmt(a.local,3),fmt(a.ranking,3),fmt(a.rotatedAUC,3)]
 })
 return rsChoose(s,true)+`<div class="controls" aria-label="선택한 시점">${d.corners.offsets.map(t=>`<button type="button" data-rs-time="${t}" aria-pressed="${s.offset===String(t)}">${rsBefore(t)}</button>`).join('')}</div>`+
  cards(stat('평균 예측',pct(q.probability),restartInputs[s.inputs]+' · '+rsBefore(+s.offset)),stat('실제 빈도',share(v.positives,v.n),box(v.positives,v.n)),
      stat('상위 기준',box(q.alerts.tp,q.alerts.pred),'일치 / 알림 수'),stat('50% 이상',box(q.half.tp,q.half.pred),'일치 / 알림 수'))+
  rsCornerIntro(s,v)+
  panel('점수에 가까운 비율로 일어났나',
    bars(q.bands.filter(b=>b.n>0).map(b=>['평균 '+pct(b.stated)+' 예측',b.rate,'실제 '+box(b.truth,b.n)]))+
    table('발생 빈도와 예상 비율',['확률 구간','코너','평균 예측','발생','실제 빈도','예측 − 실제','상위 기준 일치 / 알림'],bands)+
    note('각 구간의 하한을 포함합니다. 표본이 몇 건뿐인 구간이나 다른 대회에서 같은 비율을 기대하기 어렵습니다. 0초와 그 이후는 복기용입니다.',+s.offset>=0),
    '예측 점수를 고정한 뒤 나눠 본 구간입니다. 상위 기준은 학습 점수의 80분위 초과입니다.')+
  panel('공의 기록 위치에 따라',
    table('공 위치별 확률 오차',['기록 위치','코너','발생','평균 예측','실제 빈도','제곱 오차','빈도만 사용','일치 / 알림'],conditions)+
    note('기록에 남은 킥 지점은 이 표를 만들 때만 사용했습니다. 5m 이상 떨어져 보이더라도 공의 기록 방식과 시각 차이 때문일 수 있습니다.')+
    rsAdvance('timing&action=corner','분데스리가의 킥 위치와 시각'),
    '관측 누락과 공이 움직여 보이는 시점을 구분합니다. 각 경우의 알림은 같은 모델과 상위 기준입니다.')+
  panel('평가 대상을 바꿔도 유지되나',table('코너킥 분할별 확률과 순위',
    ['평가 자료','발생 / 전체','일치 / 알림','제곱 오차','개선','개선의 95% 범위','경기 안 AUC','전체 AUC','다음 킥 AUC'],trials)+
    `<p>같은 경기의 발생 사례와 미발생 사례를 하나씩 뽑고 발생 사례에 더 큰 값을 낸 비율이 경기 안 AUC입니다. 동점은 절반을 줍니다. 현재 ${num(q.compared)}경기에서 ${num(q.pairs)}쌍을 비교했습니다. 다른 경기의 점수까지 줄 세우면 경기마다 학습 빈도가 다른 영향이 들어옵니다.</p>`+
    note('학습과 평가를 달리하면서 같은 경기를 다시 봤습니다. 행을 합산하지 마세요. 분데스리가는 짧은 킥의 정의도 다릅니다.',true),
    rsBrier+' 개선은 학습 빈도의 제곱 오차에서 모델 오차를 뺀 값입니다.')
}
const rsClocks={raw:'원래 기록 시각',linked:'진행 전환과 연결',earlier:'15초 앞당긴 대조'}
function rsScan(s,d){
 const providers=s.source==='dfl'?rsClocks:rsCut(rsClocks,['raw','earlier'])
 const clockKey=Object.hasOwn(providers,s.comparison)?s.comparison:'raw'
 const key=r=>r.source===s.source&&r.hz===+s.hz&&r.mode===s.signals
 const subset=d.windows.filter(key)
 const sample=r=>r.clock===clockKey&&r.window===+s.window
 const rows=subset.filter(sample)
 const focus=rows.find(v=>v.label==='all')
 const format=(name,r,k)=>[name,num(r[k]),num(r.calls),num(r.ref),share(r[k],r.calls),share(r[k],r.ref),share(2*r[k],r.calls+r.ref)]
 const paths=Object.entries(restartModes).map(([k,n])=>format(n,focus,k))
 const clockTable=subset.filter(r=>r.label==='all').map(r=>[providers[r.clock],restartWindows[r.window],num(r.available),num(r.calls),num(r.time),
   num(r.actor),num(r.both),share(r.both,r.calls),share(r.both,r.ref),rsMs(ratio(r.absError,r.time))])
 const byType=rows.filter(x=>x!==focus).map(r=>[r.label==='restart'?'프리킥 전체':restartEvent[r.label],num(r.ref),num(r.calls),num(r.time),num(r.kind),num(r.both),
     share(r.both,r.calls),share(r.both,r.ref)])
 const matches=d.games.filter(q=>key(q)&&sample(q)).map(r=>format(esc(r.game),r,'both'))
 const base=['조건','일치','알림','기록','정밀도','재현율','F1']
 const title=s.source==='dfl'?'DFL 자료에서 코너킥·프리킥·페널티킥·드로인·골킥을 사용합니다.':'Metrica의 세트피스 표기를 모두 씁니다. 킥오프 등이 들어 있고 별도 골킥 분류는 없습니다.'
 return pieceTools(rsGrid(s)+rsSelect(s,'signals','알림',restartSignals)+rsSelect({...s,comparison:clockKey},'comparison','비교 기준',providers)+
      rsSelect(s,'window','허용 시간',restartWindows))+
   cards(stat('재개 시각',box(focus.time,focus.ref),restartWindows[s.window]+' · '+providers[clockKey]),
        stat('선수와 종류까지',box(focus.both,focus.calls),'일치 / 전체 알림 수'),stat('정밀도',share(focus.both,focus.calls),'선수·종류까지 일치'),
        stat('재현율',share(focus.both,focus.ref),'전체 '+num(focus.ref)+'건 기준'))+
   note('전후반 전체에서 공 좌표가 1초간 비었다가 나타나거나 1초간 같다가 10cm 이상 바뀐 시점을 찾았습니다. 시각표와 선수 정답은 찾은 뒤 채점에 썼습니다. '+title)+
   panel('알림 하나가 어디까지 맞았나',
      table('점검 수준별 결과',base,paths)+
      `<p>시각이 맞은 ${num(focus.time)}건 중 공백 뒤 복귀 ${num(focus.missing)}건, 정지 뒤 변화 ${num(focus.held)}건입니다. 기록보다 이른 알림 ${num(focus.early)}건, 늦은 알림 ${num(focus.late)}건입니다. 실제로 일어난 동작이 기록 목록에 없을 수도 있습니다.</p>`+
      note(clockKey==='linked'?`연결한 시각은 같은 공급사의 진행 상태에서 구했습니다. ${num(focus.ref-focus.available)}건은 전환을 찾지 못해 놓침으로 남겼습니다.`:clockKey==='earlier'?'재개 시각을 15초 앞당긴 대조입니다. 다른 하프의 신호는 끌어오지 않았습니다.':'시간 차만으로 한 알림과 한 기록을 연결합니다. 팀과 선수, 종류가 맞지 않아도 다른 시각으로 고쳐 붙이지 않습니다.',clockKey!=='raw'),
       scope)+
   panel('재개 종류를 구분할 수 있었나',
      table('재개 유형별 구분',['종류','실제','이 종류로 알림','시각','종류까지','선수·종류까지','정밀도','재현율'],byType)+
      details('종류와 선수 선택 방법',`<p>모서리 3m, 옆선 1.5m, 중앙점 2m, 페널티 마크 1.5m 이내를 차례로 보고 골라인 쪽 골킥 범위를 적용합니다. 나머지는 프리킥 후보입니다. 공과 거리 1.8m 안에서 다음 선수보다 25cm 이상 가까운 선수만 지목합니다. 경계 밖 각 1.5m까지 허용합니다.</p>`)+
      rsAdvance('taker&source='+s.source+'&hz='+s.hz,'정답 시각을 제공한 경우 비교'),
      '실제 종류별로 시간까지 맞은 수를 먼저 봅니다. 정밀도와 재현율은 시간·종류·선수가 모두 맞아야 인정했습니다.')+
   panel('시각 기준을 바꾸면',table('시각 정렬 민감도',['시각 기준','허용','시각 있음','알림','시간','선수','선수·종류','정밀도','재현율','평균 절대 차이'],clockTable)+
      table('각 경기의 선수와 종류 일치',['경기',...base.slice(1)],matches)+
      (D.restartVideo?rsAdvance('film&window='+s.window,'중계 영상에 같은 신호 적용'):'')+
      rsAdvance('gaps','원본의 정지·누락 확인'),rsDenominator)
}


function rsTaker(s,d){
 const subset=d.taker.filter(v=>v.source===s.source&&v.hz===+s.hz)
 const available=rsCut(restartEvent,subset.map(v=>v.kind))
 if(s.source==='metrica')available.restart='프리킥'
 const kind=Object.hasOwn(available,s.action)?s.action:'all'
 const first=(method,arm=s.arm,k=kind)=>subset.find(q=>q.kind===k&&q.method===method&&q.arm===arm)
 const a=first(s.delay),b=first('0','base')
 const label=id=>rsDelayText(id)
 const opts=Object.fromEntries(d.delays.map(k=>[k,label(k)]))
 const row=(n,q)=>[n,num(q.right),num(q.own),num(q.other),num(q.none),box(q.emitted,q.n),share(q.right,q.emitted),
   share(q.right,q.n),rsMs(ratio(q.delay,q.emitted)),num(q.right200)]
 const headers=['조건','맞힘','동료','상대','보류','지목 / 전체','지목 중 일치','전체 중 일치','평균 지연','0.2초 내 맞힘']
 const radii=Object.entries(restartArms).map(([k,n])=>row(n,first(s.delay,k)))
 const methods=d.delays.map(k=>row(k===s.delay?badge(label(k)):label(k),first(k)))
 const kinds=Object.entries(available).map(([k,n])=>row(n,first(s.delay,s.arm,k)))
 return pieceTools(rsGrid(s)+rsSelect({...s,action:kind},'action','동작',available)+rsSelect(s,'arm','반경',restartArms)+rsSelect(s,'delay','선수 확인 시점',opts))+
  cards(stat('지목한 사람 중',box(a.right,a.emitted),share(a.right,a.emitted)+' 일치'),
      stat('기록 전체 중',box(a.right,a.n),share(a.right,a.n)+' 일치'),
      stat('원 시각과 기본 반경',box(b.right,b.n),'지목 '+num(b.emitted)+'회'),
      stat('바뀐 결과',num(a.gain)+' ↑ · '+num(a.loss)+' ↓','추가로 맞힘 · 놓침'))+
  note('여기서는 경기 재개 시각을 제공했습니다. 그때의 공과 선수 위치로만 누가 재개했는지 추정합니다. '+(s.source==='metrica'?'추적 ID와 사건의 From 필드가 일치하는지 봅니다.':'프리킥·페널티킥은 해당 동작에 연결된 하위 사건의 선수를 기준으로 합니다.'))+
  panel('얼마나 기다리면 사람이 보이나',
     table('재개 기록 시각으로부터의 지연',headers,methods)+
     `<p>${available[kind]} · ${restartArms[s.arm]}. 첫 선수 후보는 최대 5초 동안 처음으로 구분된 한 사람입니다. 공의 첫 변화는 사라졌던 공이 돌아오거나 직전 표본에서 10cm 이상 움직인 순간입니다. 그때 키커를 못 찾으면 보류합니다.</p>`+
     rsAdvance('scan&hz='+s.hz+'&source='+s.source,'시각표 없이 전체 경기에서 찾기'),
     '고정 시점은 그 시각까지의 마지막 표본을 사용합니다. 평균 지연은 지목했을 때만 계산합니다. 각 재개마다 유리한 시각을 골라 더하지 않습니다.')+
  panel('다른 반경과 동작 비교',table('후보 거리',headers,radii)+table('동작별 키커 식별',headers,kinds)+
      note('기본 반경은 '+(+s.hz===25?'0.55':'0.85')+'m이고, 두 번째 선수보다 적어도 25cm 가까워야 합니다. 경계 확장 조건은 공이 선에서 바깥 1.5m까지 있을 때도 지목합니다. 화면 밖에 있는 모든 선수의 위치를 영상으로 확인할 수 있다는 뜻은 아닙니다.',true),
      restartSources[s.source]+' · '+label(s.delay)+' · '+rsDenominator)
}
function rsTiming(s,d){
 const options=rsCut(restartEvent,d.events.map(v=>v.kind))
 const kind=Object.hasOwn(options,s.action)?s.action:'corner'
 const e=d.events.find(r=>r.kind===kind),at=k=>e.positions.find(p=>p.label===k)
 const r=at('record'),b=at('onset')
 const side=e.positions.map(v=>[restartTimes[v.label],num(v.available),num(v.located),num(v.fixed),
    ...[2,5,10].map(k=>num(v['hit'+k])),num(v.flip),fmt(v.median,2)+'m',num(v.above),fmt(v.shift,2)+'m'])
 const screens=e.positions.map(v=>[restartTimes[v.label],num(v.watched),...Object.keys(pieceModes).flatMap(k=>[num(v[k]),num(v[k+'Shown'])])])
 const clocks=d.events.map(q=>[q.kind===kind?badge(options[q.kind]):options[q.kind],box(q.linked,q.n),num(q.before),num(q.late),
    rsMs(q.lag),box(q.old,q.linked),box(q.new,q.linked),num(q.gain),num(q.loss)])
 return pieceTools(rsSelect({...s,action:kind},'action','분데스리가 · 동작',options))+
   cards(stat('서로 연결된 시각',box(e.linked,e.n),'앞뒤 8초 · 같은 하프'),
     stat('시각 차이 중앙값',rsMs(e.lag),'진행 전환 − 사건 기록'),
     stat('기록 기준 · 5m 안',box(e.old,e.linked),'모든 기록에서는 '+box(r.hit5,e.n)),
     stat('전환 기준 · 5m 안',box(e.new,e.linked),'추가 '+num(e.gain)+'건 · 놓침 '+num(e.loss)+'건'))+
   note('두 기록은 같은 공급사의 사건표와 경기 진행 상태입니다. 같은 하프에서 서로에게 유일하게 가장 가까운 시각만 연결했습니다. 전환 시각을 실제 킥 순간으로 단정할 수 없습니다.',true)+
   panel('공이 시작 위치 근처에 있는가',
     table('기록한 경기장 위치와 관측 공의 거리',['시각','관측 시각','공 위치','직전 1초 정지','2m 안','5m 안','10m 안','축 반전 5m','거리 중앙값','5m 초과 변화','변화 중앙값'],side)+
     `<p>${options[kind]} · 전환 시각 ${num(b.changed)}건 중 ${num(b.above)}건에서 직전 0.04초 사이 공 좌표가 5m 넘게 바뀌었습니다. 갑자기 바뀐 위치를 공의 실제 속도에 쓰면 오류가 커질 수 있습니다.</p>`+
     rsAdvance('gaps','중단과 진행 구간 전체 확인'),
     '처음 두 행은 전체 사건 기준입니다. 아래 세 행은 전환 시각을 찾았을 때만 포함합니다. 축 반전 열은 경기장 너비 방향을 뒤집어 비교한 값입니다.')+
   panel('종류별로 시각 차이가 같은가',
     table('진행 시각과 원래 사건 사이의 차이',['동작','연결 / 전체','전환이 먼저','전환이 나중','차이 중앙값','기록 5m','전환 5m','나아짐','나빠짐'],clocks)+
     note('단독 슛 항목은 비교용으로 따로 짝을 찾았습니다. 재개 수에는 들어가지 않습니다. 원 시각과 전환 시각에서 모두 비교가 가능한 짝만 5m 비교에 사용했습니다.'),
     '앞뒤 오차의 중앙값입니다. 음수는 추적 자료에서 먼저 진행 상태로 바뀌었다는 뜻입니다.')+
   panel('같은 시각에 전술판이 표시한 수비벽',
     table('수비벽 감지와 유지',['시각','시간 확인','0.85m 즉시','0.85m 표시','1.8m 즉시','1.8m 표시','3.5m 즉시','3.5m 표시'],screens)+
     go('football?tab=pieces&view=league','별도 슛 시계에서도 대조'),
     '10Hz 전술판의 키커 반경을 바꿔 본 값입니다. 표시는 직전에 확인해 남은 벽을 포함합니다. 실제 벽이 있었는지는 별도 주석이 필요합니다.')
}


function rsGaps(s,d){
 const w=d.coverage.find(q=>q.mode===s.feed)
 const rate=s.feed.endsWith('25')?25:10
 const a=d.volume.find(v=>v.hz===rate&&(v.source+v.hz===s.feed||(v.source==='skill'&&v.seen===(s.feed==='detected'))))
 const lines=d.coverage.map(q=>[q===w?badge(restartProviders[q.mode]):restartProviders[q.mode],box(q.seen,q.samples),share(q.seen,q.samples),
   num(q.entered),num(q.longGaps),fmt(q.longest/(q.mode.endsWith('25')?25:10),1)+'초',num(q.stopped),num(q.jump),num(q.afterStill)])
 const movement=d.transitions.filter(q=>q.hz===rate).map(q=>[restartSteps[q.state],box(q.usable,q.n),num(q.fixed),num(q.quiet),num(q.above2),num(q.above5),num(q.afterStill),num(q.above10)])
 const records=d.instances.filter(v=>v.mode===s.feed&&(v.kind!=='back'||v.base!=='back'))
 const tag=q=>q.base==='back'?'진행 전환':q.kind==='all'?'재개 표기':s.feed.startsWith('metrica')&&q.kind==='restart'?'프리킥':restartEvent[q.kind]
 const matches=records.map(q=>[tag(q),num(q.n),num(q.seen),num(q.before),num(q.nearby),num(q.held),num(q.jump),num(q.afterStill)])
 const bands0=d.ranges.filter(q=>q.mode===s.feed).map(q=>[tag({...q,kind:'all'}),q.window?'앞뒤 '+q.window+'초':'바로 그때',num(q.ticks),num(q.entries),num(q.jump),num(q.held)])
 return pieceTools(rsSelect(s,'feed','공 자료',restartProviders))+
   cards(stat('좌표가 있는 시점',share(w.seen,w.samples),box(w.seen,w.samples)),
     stat('1초 이상 공백',num(w.longGaps)+'회','최장 '+fmt(w.longest/rate,1)+'초'),
     stat('1초간 같은 값',num(w.stopped),'직전 1초가 같은 표본'),
     stat('5m 넘게 바뀜',num(w.jump)+'회','정지 뒤 변화 '+num(w.afterStill)+'회'))+
   panel('공이 멈춘 것처럼 보일 때',
     table('공급사별 좌표 관행',['입력','관측 / 전체','관측률','복귀','긴 공백','최장 공백','정지 표본','5m 초과','정지 뒤 5m 초과'],lines)+
     `<p>같은 재개 규칙을 ${restartProviders[s.feed]}에 적용한 결과 신호 ${num(a.total)}건, 공백 뒤 ${num(a.gaps)}건, 정지 뒤 ${num(a.total-a.gaps)}건입니다. 선수까지 지목한 경우는 ${num(a.named)}건입니다.</p>`+
     note('10Hz의 공백 표는 전후반마다 0.1초 시각을 넘지 않은 원 표본을 봅니다. 신호 검색은 각 시간 구간의 첫 표본을 사용합니다. 선택된 자료에서 신호 검색에 들어간 표본은 '+num(a.samples)+'개입니다.'),
     '동일한 공백으로 보이지만 분데스리가는 위치가 유지되며, 다른 자료에서는 기록 자체가 비는 경우가 있습니다. 1초 이상 이어진 정지는 구간 전체에서 여러 번 집계됩니다.')+
   (records.length?panel('재개 시각에 관측된 공',
      table('재개 시점의 공 기록',['기준','기록','공 있음','직전 공','복귀','직전 1초 정지','5m 초과','정지 뒤 5m 초과'],matches)+
      table('재개 전후 공의 급격한 변화',['기준','대조 범위','표본','복귀','5m 초과','정지 뒤 5m 초과'],bands0),
      '복귀는 바로 전 표본에 없던 공이 다시 관측된 경우입니다. 시간 범위가 겹치면 표본은 한 번만 셉니다.'):
     note('호주 A리그 20경기는 이 실험과 같은 재개자 기준 기록이 없습니다. 관측 누락과 신호량만 봅니다.',true))+
   panel('독일 리그에서 5m가 넘는 변화는 언제 생겼나',
     table('위치와 진행 상태의 변화',['진행 상태','공 위치 쌍 / 모든 쌍','변화 없음','0.1m 미만','2m 초과','5m 초과','정지 뒤 5m 초과','10m 초과'],movement)+
     rsAdvance('timing&action=all','전환과 사건 기록을 연결하기'),
     rate+'Hz · 원자료에서 진행과 중단을 구분할 수 있는 7경기만 대조했습니다.')
}
function rsFilm(s){
 const inputs=rsCut(restartFootage,D.restartVideo.map(r=>r.method))
 const group=D.restartVideo.filter(x=>x.group===s.subset&&x.gate===s.gate&&x.window===+s.window)
 const rows=group.filter(x=>x.method===s.movie)
 const v=rows.find(x=>x.label==='total')
 const name=q=>restartFilmTypes[q.label]
 const view=(t,q,control)=>[t,num(q.n),num(q.sham),num(q.signals),num(q.near),num(q.time),control?'—':num(q.kind),num(q.hit),control?'—':num(q.joint)]
 const table1=rows.map(q=>view(name(q),q,['clear','other'].includes(q.label)))
 const table2=group.filter(q=>q.label==='total').map(q=>view(restartFootage[q.method],q,false))
 const header=['장면','기준','6.5초 대조','전체 신호','범위 내 신호','시간','종류까지','공까지','세 조건']
 const headers=['동작','분석 표본','허용 구간','화면 공','지면 공','상자 일치','일치와 지면','벽 표시','직전 표시','반경 확대']
 const more=rows.map(q=>[name(q),num(q.examined),num(q.clock),num(q.hasScreen),num(q.ground),num(q.ball),
       num(q.groundHit),num(q.wall),num(q.prior),num(q.wallNear)])
 const clear=rows.find(q=>q.label==='clear')
 return pieceTools(rsSelect(s,'subset','구간 구분',restartSubsets)+rsSelect(s,'movie','분석 모드',inputs)+rsSelect(s,'gate','전환 처리',restartView)+rsSelect(s,'window','허용 시간',restartWindows))+
   cards(stat('시각 범위에 신호',box(v.time,v.n),restartWindows[s.window]+' · 재개 표기'),
     stat('종류까지 일치',box(v.kind,v.n),'코너킥·프리킥·킥오프·페널티킥'),
     stat('공 위치까지',box(v.joint,v.n),'시각 · 종류 · 화면 주석'),
     stat('6.5초 고정 알림',box(v.sham,v.n),'클리어링도 '+box(clear.sham,clear.n)+' 반응','warn'))+
   note('30초 발췌 영상에 대표 사건 하나씩만 표시돼 있습니다. 킥이 특정 초에 몰리는 편집 효과가 있습니다. 시각이 맞은 개수를 전체 경기의 정확도나 오경보율로 볼 수 없습니다.',true)+
   panel('좌표에서 찾은 신호가 방송에도 통하나',
     table('방송 발췌 장면의 알림',header,table1)+table('동일한 재개 장면의 모드 비교',['입력',...header.slice(1)],table2)+
     `<p>재개 장면의 신호 ${num(v.signals)}건 중 ${num(v.returned)}건이 지면 공을 잃었다가 다시 잡은 시점입니다. 영상에서 가려지거나 지면 보정이 끊겨도 생깁니다. 클리어링은 같은 시간대에 편집된 비교 장면입니다.</p>`+
     details('열 읽기',`<p>전체 신호는 각 30초 영상 전체에서, 범위 내 신호는 기준 시각 주위에서 나온 수입니다. 시간은 범위 안에 하나라도 신호가 있는 영상 수입니다. 종류와 공은 별도 조건입니다. 세 조건 열은 같은 신호에서 시각·종류가 맞고 공의 중심이 유일한 주석 상자 안에 든 경우만 셉니다. 클리어링과 나머지 장면에는 재개 종류가 없어서 종류 일치는 계산하지 않습니다.</p>`),
      '전체 재개 행은 아래 4가지 재개 종류의 합입니다. 기록을 모르고 각 영상을 처음부터 읽었습니다. 같은 모드의 하위 실험은 합산하지 않습니다.')+
   panel('공과 수비벽을 실제로 읽은 범위',
      table('장면 내 관측과 수비벽 표시',headers,more)+
      note('벽은 원래 앱이 여러 시점의 공과 수비수 위치로 새로 감지한 경우입니다. 직전 표시는 허용 범위 중 기준 시각까지의 반응, 반경 확대는 3.5m 안의 가까운 선수로 바꾼 보조 비교입니다. 해당 영상에 실제로 수비벽이 있었는지는 표시돼 있지 않습니다.')+
      go('projection?view=effect&group=test&pace=full&new=fallback','별도 보정 실험의 선수 위치 비교'),
      '왼쪽은 표본 수입니다. 벽 표시는 해당 시점에 반응한 영상 수입니다. 보정 실험은 선 기반 변환을 채택할 수 있을 때만 지면 좌표를 다시 구합니다.')
}
function bindRestarts(params){
 const d=F.restarts
 const pick=(k,opts,f)=>Object.hasOwn(opts,params.get(k))?params.get(k):f
 const s={
   view:pick('view',restartPages,'forecast'),cup:pick('cup',restartCups,'teams'),goal:pick('goal',restartGoals,'short'),
   offset:d.corners.offsets.map(String).includes(params.get('offset'))?params.get('offset'):'-1000',
   inputs:pick('inputs',restartInputs,'movement'),level:pick('level',restartThresholds,'alerts'),
   hz:pick('hz',restartRate,'10'),window:pick('window',restartWindows,'2000'),signals:pick('signals',restartSignals,'all'),
   comparison:pick('comparison',rsClocks,'raw'),source:pick('source',restartSources,'dfl'),
   arm:pick('arm',restartArms,'edge'),action:pick('action',restartEvent,params.get('view')==='timing'?'corner':'all'),
   delay:d.delays.includes(params.get('delay'))?params.get('delay'):'motion',
   feed:pick('feed',restartProviders,'dfl25'),subset:pick('subset',restartSubsets,'all'),gate:pick('gate',restartView,'scene'),
   movie:pick('movie',rsCut(restartFootage,(D.restartVideo||[]).map(q=>q.method)),'standard')}
 const main=$('#rs-result')
 const pages={forecast:rsForecast,confidence:rsConfidence,scan:rsScan,taker:rsTaker,timing:rsTiming,gaps:rsGaps,film:rsFilm}
 function refresh(){
   $$('[data-rs]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.rs===s.view)))
   main.innerHTML=pages[s.view](s,d)
   main.querySelectorAll('select').forEach(el=>el.onchange=()=>{
     const k=el.id.slice(3)
     s[k]=el.value
     if(k==='source'&&s.source==='metrica'&&s.comparison==='linked')s.comparison='raw'
     if(k==='source')s.action='all'
     refresh()
     $('#'+el.id).focus({preventScroll:true})
   })
   main.querySelectorAll('[data-rs-time]').forEach(b=>b.onclick=()=>{
     s.offset=b.dataset.rsTime
     refresh()
     $('[data-rs-time="'+s.offset+'"]').focus({preventScroll:true})
   })
 }
 $$('[data-rs]').forEach(btn=>btn.onclick=()=>{s.view=btn.dataset.rs;refresh()})
 refresh()
}

