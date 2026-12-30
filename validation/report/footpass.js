const fpTabs={sequence:'패스 다음 동작',net:'선수 조합',member:'선수별 합계',events:'유형별 판독',sensitivity:'시각·등번호',buffer:'표시 대기',clock:'전후반 확인',receiver:'수신자 가리기',origin:'수신 기록의 한계'}
const fpSystems={DST:'TAAD + DST',TAAD:'TAAD'}
const fpScenarios={carry:'패스 → 동료 운반',send:'동료가 다시 패스',shoot:'동료가 슈팅',return:'다시 패스 → 처음 선수 운반',third:'다시 패스 → 세 번째 선수 운반'}
const fpClasses={pass:'패스',drive:'운반',shot:'슈팅',cross:'크로스',header:'헤더',throw:'스로인',tackle:'태클',block:'차단'}
const fpHoldNames={raw:'원본',low:'점수 0.50 이상',high:'점수 0.75 이상',now:'첫 후보만',hold:'대기 후 최고점',halfNow:'0.50 · 첫 후보',halfHold:'0.50 · 대기',short:'짧은 대기',long:'긴 대기'}
const fpTiming={act:'시각과 종류',side:'팀도 일치',actor:'팀·등번호까지',strict:'시간 ±0.20초',wide:'시간 ±1초',half:'점수 0.50 이상',upper:'점수 0.75 이상',late:'모두 30초 늦춤'}
const fpLong={all:'모든 패스',main:'크로스·스로인 제외',cross:'크로스',throw:'스로인'}
const fpRules={carry:'운반 · 중단 반영',touch:'여러 동작 · 중단 반영',fewCarry:'운반 · 중단 생략',fewTouch:'여러 동작 · 중단 생략'}
const fpBundle={passes:'패스한 사람',takes:'다음 운반자',links:'두 사람의 연결'}
const fpPortion=(a,b)=>num(a)+' / '+num(b)
const fpMeasure=q=>[num(q.tp),num(q.pred),num(q.ref),share(q.tp,q.pred),share(q.tp,q.ref),pct(ratio(2*q.tp,q.pred+q.ref))]
const fpHead=['일치','예측','기준','정밀도','재현율','F1']
const fpGameOptions=d=>[['all','검증 3경기'],...Object.keys(d.players).map(g=>[g,'경기 '+g])]
const fpChoose=(id,title,list)=>select('fp-'+id,title,Object.entries(list),Object.keys(list)[0])

function fpPanel(){
 const d=F.footpass
 return `<div class="controls">${fpChoose('view','확인할 내용',fpTabs)}
 ${select('fp-game','FOOTPASS',fpGameOptions(d),'all')}${fpChoose('model','기준 모형',fpSystems)}
 ${fpChoose('team','전반 진영',{0:'팀 0 · 전반 왼쪽',1:'팀 1 · 전반 오른쪽'})}
 ${fpChoose('who','개인 기록',{passes:'패스한 사람',takes:'다음 운반자'})}
 ${fpChoose('case','연속 동작',fpScenarios)}${fpChoose('move','대기 실험',{carry:'패스 뒤 운반',events:'동작 전체',pass:'패스',send:'다시 패스',shoot:'슈팅 연결',return:'처음 선수 운반',third:'세 번째 선수 운반'})}
 ${fpChoose('scope','별도 수신자 실험',{main:'크로스·스로인 제외',all:'모든 패스',cross:'크로스',throw:'스로인'})}
 ${fpChoose('rule','수신 후보 조건',fpRules)}
 <a class="action" id="fp-link" href="#football?tab=footpass">이 비교 열기 ↗</a></div>
 <div class="stack" id="fp-result" aria-live="polite"></div>`+
 details('자료와 해석 범위',`<p>FOOTPASS 공개본의 2023–24 유럽 축구 기록입니다. 연구진이 제공한 TAAD와 순서 정보를 보강한 TAAD + DST의 예측 파일을 대조했습니다. 연구에는 선수 추적, 등번호와 추가 정보가 사용됩니다. 여기서 Mighty Sports의 영상 인식률을 알 수는 없습니다.</p>
 <p>예측 점수 0.15 이상에서 시각 오차 ±12프레임(0.48초), 팀·등번호·동작이 모두 맞아야 일치입니다. 같은 하프 안에서 높은 점수부터 가장 가까운 기준 한 건만 연결합니다. ${scope}</p>
 <p>선수는 경기별로 익명입니다. 팀 0과 1은 전반의 좌우 진영으로 구별하고 후반에는 서로 뒤집었습니다. 같은 번호를 다른 경기에 이어 붙이지 않았습니다. 실제 수신자를 제공하는 StatsBomb에서의 검사는 별도 모집단입니다.</p>`)
}

function fpSequence(g,model,kind){
 const main=g.models[model].chains,selected=main[kind],p=g.paired[kind]
 return cards(stat('기준 장면',num(selected.ref),fpScenarios[kind]),
  stat('각 동작을 모두 찾음',num(selected.complete),'하나 이상 빠짐 '+num(selected.missing)),
  stat('순서까지 맞음',num(selected.tp),'동작은 맞고 끊김 '+num(selected.interrupted)),
  stat('장면 재현율',share(selected.tp,selected.ref),fpPortion(selected.tp,selected.ref)))+
  panel('한 동작에서 팀 전개까지',
   table('동작과 연결별 성공',['확인한 흐름',...fpHead],[
    ['패스 동작',...fpMeasure(g.models[model].events.pass)],
    ...Object.entries(fpScenarios).map(([k,t])=>[k===kind?badge(t):t,...fpMeasure(main[k])])
   ])+
   `<p>패스 직후 3초 안에 다른 동료가 운반하고, 그 동료가 6초 안에 한 패스나 슛을 봅니다. 다시 패스했다면 그다음 3초 안에 누가 운반했는지도 봅니다. 중간에 다른 동작이 끼거나 한 프레임에 여러 후보가 있으면 연속 판정을 멈춥니다.</p>`+
   note('이 자료에 수신자와 성공 여부가 없습니다. ‘다음 동료의 운반’은 관측한 동작 순서입니다. 전체 수신 패스나 감독의 전술 의도를 뜻하지 않습니다.',true),
   '위에서 고른 예측 파일로 계산했습니다. 마지막 두 행은 ‘다시 패스’의 일부입니다.')+
  panel(fpScenarios[kind]+' · 두 예측에서 찾은 장면',
   table('동일한 연결을 비교한 결과',['연구진의 예측','각 동작은 일치','연속 일치','모든 상자 있음','상자 일부 없음'],
   Object.entries(fpSystems).map(([id,t])=>{
    const r=g.models[id].chains[kind]
    return [t,num(r.complete),num(r.tp),fpPortion(r.boxHits,r.box),fpPortion(r.otherHits,r.other)]
   }))+`<p>두 모형 모두 ${num(p.both)}개, TAAD + DST만 ${num(p.first)}개, TAAD만 ${num(p.second)}개를 맞혔습니다. 두 모형 모두 놓친 경우는 ${num(p.neither)}개입니다.</p>`,
   '상자 유무는 해당 동작을 한 선수에 대한 기준 자료의 표기를 사용했습니다.')
}

function fpEvents(g,chosen){
 const view=g.models[chosen],v=view.thresholds.actor
 return cards(stat('예측 동작',num(v.pred),'기준 '+num(v.ref)),
   stat('조건을 모두 맞힘',num(v.tp),'정확히 같은 프레임 '+num(v.exact)),
   stat('전체 F1',pct(ratio(2*v.tp,v.pred+v.ref)),'모든 동작을 합산'),
   stat('종류별 F1 평균',pct(v.macro),num(v.scored)+'종류 동일 가중치'))+
  panel('어떤 동작에서 차이가 클까?',
  table('동작별 정밀도와 재현율',['동작',...fpHead,'상자 있음','상자만 없음','선수 좌표 없음'],
   Object.entries(fpClasses).map(([k,t])=>{
    const q=view.events[k]
    return [t,...fpMeasure(q),fpPortion(q.boxHits,q.box),fpPortion(q.withoutHits,q.without),fpPortion(q.blankHits,q.blank)]
   }))+
   `<p>‘상자만 없음’은 동작한 선수의 상자가 없고 다른 선수의 좌표는 있는 경우입니다. ‘선수 좌표 없음’은 공급 자료가 모든 선수 좌표를 비운 시점으로, 실제 재방송 여부는 확인하지 못했습니다.</p>`,
   '오른쪽 세 열은 기준 장면에서 맞힌 수와 해당 조건의 전체 수입니다.')+
   panel('같은 기준 장면을 연결하면',
    table('동작별 두 모형 대응',['동작','둘 다','TAAD + DST만','TAAD만','둘 다 놓침'],
     Object.entries(fpClasses).map(([k,t])=>{
      const p=g.paired[k]
      return [t,num(p.both),num(p.first),num(p.second),num(p.neither)]
     })))
}

function fpSensitivity(g,chosen){
 const r=g.models[chosen].thresholds
 return panel('어떤 정보를 요구할 때 놓칠까?',
  table('시각과 팀·등번호 조건',['조건',...fpHead,'연결 상한'],
   Object.entries(fpTiming).map(([k,t])=>[t,...fpMeasure(r[k]),num(r[k].max)]))+
  `<p>‘연결 상한’은 점수순 연결 대신 일치 개수가 가장 많아지게 짝지었을 때의 결과입니다. 이 기준으로 팀 조건에서 ${num(r.act.max-r.side.max)}건, 등번호까지 요구하면 추가로 ${num(r.side.max-r.actor.max)}건이 줄어듭니다.</p>`+
  note('시각·종류만 확인하는 행과 팀까지 확인하는 행은 원인을 분리한 실험입니다. 실제 비교에는 기준 시각 ±0.48초와 같은 팀·등번호·동작을 모두 요구합니다.'),
  '별도 표기한 한 가지 조건만 바꿨습니다. 30초 늦춤은 틀린 시계에서도 우연히 연결되는지 점검합니다.')+
  panel('맞힌 동작의 시각',
   table('출력 시각과 기준 시각',['모형','빠름','같음','늦음','평균 절대 오차'],
    Object.entries(fpSystems).map(([m,title])=>{
      const a=g.models[m].thresholds.actor
      return [title,num(a.early),num(a.exact),num(a.late),fmt(40*ratio(a.absFrames,a.tp),1)+'ms']
    })),'사건 시각의 차이입니다. 프로그램 처리 속도나 표시 지연은 측정하지 않았습니다.')
}


const fpPersonOrder=(a,b)=>b.ref-a.ref||b.pred-a.pred||a.shirt-b.shirt||a.other-b.other
const fpJersey=(n)=>'등번호 '+num(n)
const fpMark=r=>r.shirt+'-'+r.other
const fpList=(d,s,key)=>d.players[s.game][s.model][key].filter(q=>q.team===Number(s.team)).sort(fpPersonOrder)
const fpTeamRows=(d,s,key)=>table('선수별 패스 수와 장면별 확인',['선수','기준','예측','횟수만 겹침','장면 일치','예측 초과','장면 놓침','장면 정밀도','장면 재현율'],
 fpList(d,s,key).map(q=>[fpJersey(q.shirt),num(q.ref),num(q.pred),num(q.shared),num(q.tp),
  num(q.pred-q.tp),num(q.ref-q.tp),share(q.tp,q.pred),share(q.tp,q.ref)]))

function fpMember(d,g,s){
 const chosen=s.who,people=g.models[s.model].players
 return panel('경기 전체 수량과 실제 장면',
 table('같은 숫자라도 같은 장면은 아닐 수 있음',['구분','기준','예측','횟수만 겹침','장면 일치','상쇄된 차이'],
 Object.entries(fpBundle).map(([k,t])=>{
  const q=people[k]
  return [t,num(q.ref),num(q.pred),num(q.shared),num(q.tp),num(q.shared-q.tp)]
 }))+
 `<p>경기별로 선수 또는 조합이 같은 경우에 한해 두 자료 중 작은 횟수를 더합니다. 기준 5번, 예측 5번이라도 실제 같은 장면이 2번이면 횟수만 겹친 5번 중 3번은 상쇄된 차이입니다.</p>`,'위 표는 선택한 경기에서 두 팀을 합친 결과입니다.')+
 panel('팀 '+s.team+' · '+fpBundle[chosen],fpTeamRows(d,s,chosen),
 '예측 또는 기준에 한 번이라도 나타난 등번호를 표시합니다. ‘예측 초과’는 장면이 맞지 않은 예측입니다.')
}

function fpMatrix(d,s,pick){
 const rows=fpList(d,s,'links')
 const ids=Array.from(new Set(rows.flatMap(q=>[q.shirt,q.other]))).sort((a,b)=>a-b)
 const byId=new Map(rows.map(q=>[fpMark(q),q]))
 const max=Math.max(1,...rows.map(q=>Math.max(q.ref,q.pred)))
 const heat=table('행은 패스한 선수, 열은 이어서 운반한 선수',['패스 ↓',...ids.map(n=>'#'+n)],
  ids.map(from=>['#'+from,...ids.map(to=>{
   const id=from+'-'+to
   const item=byId.get(id)
   if(!item)return from===to?'×':'·'
   const q=item.tp
   const shade=q===0?'none':q>=max*.55?'dark':q>=max*.25?'mid':'light'
   return `<button type="button" aria-label="${from}번 패스 후 ${to}번 운반, ${q}개 일치, 기준 ${item.ref}개, 예측 ${item.pred}개" data-fp-pair="${id}" aria-pressed="${pick===id}" class="fp-swatch ${shade}">${num(q)}</button>`
  })]),'freeze tall fp-matrix')
 return panel('팀 '+s.team+' · 패스를 보낸 선수와 다음 운반자',
    `<div id="fp-active"></div>`+heat+
    `<p class="small">행에서 보낸 뒤 열에서 운반했습니다. 칸의 숫자는 같은 장면에 연결된 횟수입니다. 초록이 진할수록 자주 맞았고, 주황색 0은 양쪽 중 한 자료 이상에 있으나 시각까지 맞은 장면이 없었다는 뜻입니다. 점은 두 자료 모두 없는 조합입니다.</p>`,
    '칸을 눌러 두 선수의 기준 횟수, 예측과 놓친 장면을 확인하세요. 등번호는 이 경기에서만 유효합니다.')+
   panel('횟수가 같아도 놓친 조합',
    table('상쇄가 가장 많은 연결',['패스 → 다음 운반','기준','예측','횟수만 겹침','장면 일치','상쇄된 차이'],
      [...rows].filter(e=>e.shared>e.tp).sort((a,b)=>(b.shared-b.tp)-(a.shared-a.tp)||fpPersonOrder(a,b)).slice(0,8).map(q=>[
       `<button type="button" data-fp-open="${fpMark(q)}">#${q.shirt} → #${q.other}</button>`,num(q.ref),num(q.pred),num(q.shared),num(q.tp),num(q.shared-q.tp)
      ])),
    '같은 조합에서 작은 쪽 횟수와 실제 일치 수의 차이가 큰 순서로 최대 여덟 조합을 표시합니다.')
}

function fpPairPanel(d,s,value){
 const rows=fpList(d,s,'links')
 const q=rows.find(r=>fpMark(r)===value)||rows[0]
 if(!q){$('#fp-active').textContent='연결된 선수가 없습니다.';return null}
 const id=fpMark(q)
 for(const cell of $$('[data-fp-pair]'))cell.setAttribute('aria-pressed',String(cell.dataset.fpPair===id))
 $('#fp-active').innerHTML=cards(stat('선수 조합','#'+q.shirt+' → #'+q.other,'패스 뒤 다른 동료의 운반'),
  stat('기준',num(q.ref),'예측 '+num(q.pred)),
  stat('같은 장면',num(q.tp),'횟수만 겹침 '+num(q.shared)),
  stat('놓친 연결',num(q.ref-q.tp),'맞지 않은 예측 '+num(q.pred-q.tp)))
 return id
}

function fpBuffer(d,g,s){
 const rows=g.models[s.model].hold,info=d.waiting,measure=s.move
 const v=rows.hold.delta
 return panel('가까운 후보를 하나로 줄인다면',
  table('표시 대기별 동작과 연결',['조건','묶음 폭','평균 대기',...fpHead],Object.entries(fpHoldNames).map(([k,t])=>{
    const m=rows[k],frames=d.methods[k][0]
    return [t,frames?fmt(frames/25,2)+'초':'—',fmt(m.meanFrames/25,2)+'초',...fpMeasure(m.counts[measure])]
  }))+
  `<p>학습 자료 48경기에서 이웃 동작 간격 ${num(info.n)}개를 확인했습니다. 하위 5% 경계인 ${info.sizes['5']}프레임(0.56초) 안에서 첫 프레임의 최고점만 남기거나, 묶음이 닫힐 때 가장 점수가 높은 동작을 보냅니다. 짧은 대기와 긴 대기는 하위 1%와 10% 경계를 사용합니다.</p>`+
  note('공개 예측을 시간순으로 읽은 사후 실험입니다. 평균 대기는 보낸 후보들의 원래 시각부터 기다린 시간이며 영상 인식 속도나 실제 앱의 표시 지연을 포함하지 않습니다.',true),
  '기본 점수는 0.15 이상입니다. 표시 실험 조건별로 사건과 연속 전개를 처음부터 다시 연결했습니다.')+
 panel('패스 다음 운반 · 새로 맞히고 놓친 장면',
  table('대기와 패스 다음 운반',['조건','계속 맞힘','새로 맞힘','새로 놓침','계속 놓침','동률 방해','다른 후보 개입','역전·시간 초과'],
    Object.entries(fpHoldNames).map(([k,t])=>{
     const a=rows[k].delta,b=rows[k].barrier
     return [t,num(a.kept),num(a.new),num(a.lost),num(a.neither),num(b.tie),num(b.between),num(b.reverse+b.gap)]
    }))+
   `<p>0.56초를 기다린 조건에서 기존보다 ${num(v.new)}개를 더 연결했고 ${num(v.lost)}개를 새로 놓쳤습니다. 마지막 세 열은 구성 동작을 모두 찾고도 이어지지 않은 경우의 원인입니다.</p>`,
   '위의 동작 선택과 관계없이 패스 뒤 운반만 비교합니다. 앞쪽 네 열은 원래 조건과 각 조건이 같은 장면을 맞혔는지 비교한 값입니다.')
}

function fpClock(d){
 const a=d.clocks.all,r=a.reference,p=a.players
 return cards(stat('공개 경기',num(a.games),'학습 48 · 검증 3'),
  stat('기준 동작',num(r.total),'표본 목록 대조 '+num(r.box)),
  stat('전후반 재등장',num(p.shared),'진영 전환 후 일치 '+num(p.flipJoined)),
  stat('서로 다른 선수 합침',num(p.rawMerged)+' → '+num(p.flipMerged),'전반 기준 진영으로 변경'))+
  panel('등번호가 같아도 팀을 확인해야 하는 이유',
   table('상자가 있는 동작으로 확인한 인물',['범위','경기','동작','상자 있음','선수·경기','양쪽 하프 등장','등번호 유지','좌우 교환','보정 전 충돌','보정 후 충돌'],
   [['train','학습'],['val','검증'],['all','전체']].map(([k,t])=>{
    const q=d.clocks[k],p=q.players
    return [t,num(q.games),num(q.reference.total),num(q.reference.box),num(p.players),num(p.shared),num(p.sameNumber),num(p.otherSide),num(p.rawMerged),num(p.flipMerged)]
   }))+
   `<p>공개 표본 목록과 동작 기록의 경기·하프·시각·종류를 대조했습니다. 양쪽 하프에 모두 등장한 표본 ID를 기준으로, 등번호와 진영을 그대로 합치면 ${num(p.rawMerged)}곳에서 다른 선수가 같은 칸에 들어갑니다.</p>`,
   '상자와 표본 ID를 모두 확인한 선수에 한정합니다. 한 선수가 다른 경기에 나왔을 때 같은 사람인지 알 수 없습니다.')+
  panel('경기별 동작 기록',table('경기별 시계와 인물',['경기','구분','전반','후반','양쪽 하프 등장','진영 유지 시 충돌','보정 후 충돌'],
   d.files.map(v=>{
    const [l,r]=Object.values(v.halves)
    return [v.split==='val'?go('football?tab=footpass&view=sequence&game='+v.game,'경기 '+v.game):'경기 '+v.game,v.split==='val'?'검증':'학습',num(l.reference.total),num(r.reference.total),num(v.players.shared),num(v.players.rawMerged),num(v.players.flipMerged)]
   }),'freeze tall'),'검증 경기에서만 연구진의 예측 두 종류가 있습니다. 비공개 3경기는 제외했습니다.')
}

function fpReceiveTable(title,rows){
 return table(title,['조건','패스','후보','선수 일치','다른 선수','실패 패스에 표시','후보 중 일치','성공 중 확인','한 칸 회전'],
 rows.map(([s,q])=>[s,num(q.count),num(q.proposed),num(q.equal),num(q.wrong),num(q.failedPick),share(q.equal,q.proposed,3),fpPortion(q.equal,q.completedKnown),num(q.rotated)]))
}

function fpReceivers(d,s){
 const data=d.receivers
 const cell=(mode,cut,ms=3000)=>data.grid.find(t=>t.mode===mode&&t.cut===cut&&t.ms===ms)
 const v=cell(s.rule,s.scope)
 const sides={regular:'일반 공격',restart:'재개 뒤 이어진 공격',counter:'역습 표기',other:'그 밖의 공격'}
 const time={first:'전반',later:'후반',extra:'연장'}
 const length={short:'기록 거리 10 미만',medium:'10 이상 25 미만',long:'25 이상'}
 return cards(stat('출발한 패스',num(v.count),fpLong[s.scope]),stat('수신자 확인 가능',num(v.completedKnown),'기준 성공 · 수신자 있음'),
  stat('후보 중 일치',share(v.equal,v.proposed,3),fpPortion(v.equal,v.proposed)),
  stat('성공 패스 중 확인',share(v.equal,v.completedKnown),fpPortion(v.equal,v.completedKnown)))+
 panel('받은 선수를 가리고 추정',
 fpReceiveTable('수신자 판독 조건',Object.entries(fpRules).map(([k,t])=>[t,cell(k,s.scope)]))+
 `<p>0~3초 안에 바로 다음 동작을 한 동료를 확인했습니다. ‘여러 동작’은 운반 외에 패스·슛·드리블도 받는 경우입니다. ‘중단 반영’에서는 경합, 블록, 가로채기, 반칙 등이 끼면 연결하지 않습니다. 한 칸 회전은 같은 하프·팀에서 다음 후보의 이름으로 바꾼 경우의 일치 수입니다.</p>`+
 note('후보와 정답을 같은 사건 기록에서 읽었습니다. 운반과 수신 표식의 시각과 좌표가 대부분 겹칩니다. 독립된 영상 인식 성능으로 해석할 수 없습니다. '+
 go('football?tab=footpass&view=origin','수신 정보 중복 확인'),true),
 '이 표는 StatsBomb 공개 3,961경기에서 수신자 정보를 가린 별도 실험입니다. FOOTPASS의 수신자 정답은 알 수 없습니다.')+
 panel(fpRules[s.rule]+' · 시간을 바꾸면',
  fpReceiveTable('수신자 시각 민감도',[1500,3000,6000].map(t=>[t/1000+'초 이내',cell(s.rule,s.scope,t)])),
  '패스 출발 시각부터 다음 동작까지 측정했습니다. 승부차기는 제외합니다.')+
 panel('공격 유형과 시간대',
 fpReceiveTable('공격 맥락 확인',Object.entries({...sides,...length,...time}).map(([k,t])=>[t,cell(s.rule,k)])),
 '아래 표의 모든 행은 크로스·스로인을 뺀 패스와 3초 기준입니다. 공격 유형, 원자료 길이, 전후반은 같은 패스를 다르게 나눴습니다.')
}

const fpStopLabel={'50/50':'경합',Duel:'대인 경합',Block:'차단',Interception:'가로채기',Clearance:'걷어내기','Ball Recovery':'공 회수',Miscontrol:'잘못된 터치','Goal Keeper':'골키퍼 동작',Dispossessed:'공 빼앗김','Foul Committed':'반칙','Foul Won':'반칙 얻음',Offside:'오프사이드','Injury Stoppage':'부상으로 중단','Half End':'하프 종료','Referee Ball-Drop':'드롭볼',Substitution:'교체','Player Off':'선수 나감','Player On':'선수 들어감'}


function fpOrigin(d){
 const r=d.receivers,c=r.checks
 const reasons=(id,title)=>panel(title,
  table('중간 사건을 생략해 추가된 후보 '+id,['처음 끼어든 동작','추가 후보','맞은 수신자','다른 선수','실패 패스에 표시'],
  r.stops[id].map(q=>[esc(fpStopLabel[q.label]||q.label),num(q.proposed),num(q.equal),num(q.wrong),num(q.failedPick)]),'freeze tall'),
  '생략된 표식 중 첫 번째로 구분합니다. 실패한 패스의 경우 동료에게 전달됐다고 보기 어렵습니다.')
 return panel('수신자와 운반자가 왜 이렇게 많이 맞을까?',
  table('운반 시작과 도착 기록의 일치',['기록을 확인한 단계','관측','전체와 차이'],[
    ['3초 안에 다음 동료가 운반',c.proposals],['연결된 수신 표식 하나',c.single],
    ['두 표식이 서로를 가리킴',c.mutual],['수신 선수와 운반자 일치',c.recipient],
    ['수신 시각과 운반 시작 시각 일치',c.clock],['수신 좌표와 운반 시작 좌표 일치',c.carryStart],
    ['같은 패스의 끝 좌표까지 모두 일치',c.allFields]
  ].map(([t,n])=>[t,num(n),num(c.proposals-n)]))+
  note('도착과 운반 시작이 같은 기록에서 강하게 연결되어 있습니다. 실제 중계 영상에서 수신자를 찾는 난이도는 이 표로 판단하기 어렵습니다.',true),
  'StatsBomb 공개 3,961경기의 크로스·스로인 제외 패스입니다. 후보를 먼저 고른 뒤 별도의 도착 사건 ID와 원기록의 시각·좌표를 확인했습니다.')+
  panel('한 번 이상 오판한 경기',
   table('수신자 오판 경기 수',['조건','후보가 있는 경기','선수 오인','실패에도 표시','두 오류 중 하나 이상'],
    Object.entries(fpRules).map(([k,t])=>{
      const q=r.coverage[k]
      return [t,num(q.any),num(q.changed),num(q.failed),num(q.errors)]
    })),'이 표에서 같은 경기는 한 열에 한 번만 포함합니다.')+
  reasons('carry','동료의 운반만 볼 때')+reasons('touch','다음 패스·슛·드리블까지 볼 때')+
  panel('전후반 기록이 섞인 경우',
    table('하프 코드가 돌아온 경기',['경기','다시 나온 첫 순번','중단 반영 차이','중단 생략 차이'],
    r.reordered.map(p=>[labelSource('https://github.com/hudl/open-data/blob/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb/data/events/'+p.game+'.json',String(p.game)),num(p.firstIndex),num(p.carry_equal),num(p.fewCarry_equal)]))+
    `<p>레반테와 에이바르 경기에서 전반 종료 후 전반 수신과 운반이 후반 기록 사이에 있습니다. 전후반마다 따로 원래 순번을 지켜 두 방향으로 검산했습니다. 하프 표기가 바뀔 때마다 즉시 후보를 비우는 방법과의 차이도 표시했습니다.</p>`,
   '차이는 동료 운반을 기준으로 같은 하프에서 연결한 수에서 하프 표기가 바뀔 때 후보를 비운 결과를 뺀 값입니다.')
}

function bindFootpass(params){
 const d=F.footpass
 const names=['view','game','model','team','who','case','move','rule','scope']
 const controls=Object.fromEntries(names.map(k=>{
  const node=$('#fp-'+k)
  const name=params.get(k)
  if(Array.from(node.options).some(o=>o.value===name))node.value=name
  return [k,node]
 }))
 let pair=params.get('pair')
 function draw(){
   const view=controls.view.value,players=['member','net'].includes(view)
   const single=['clock','receiver','origin'].includes(view)
   if(players&&controls.game.value==='all')controls.game.value=Object.keys(d.players)[0]
   const state=Object.fromEntries(names.map(k=>[k,controls[k].value]))
   const has={view:true,game:!single,model:!single,team:players,who:view==='member',case:view==='sequence',move:view==='buffer',rule:view==='receiver',scope:view==='receiver'}
   const link=new URLSearchParams({tab:'footpass'})
   for(const k of names){
     controls[k].closest('label').hidden=!has[k]
     if(has[k])link.set(k,state[k])
   }
   const g=d.groups[state.game],model=state.model
   const options={
     sequence:()=>fpSequence(g,model,state.case),events:()=>fpEvents(g,model),
     net:()=>fpMatrix(d,state,pair),member:()=>fpMember(d,g,state),sensitivity:()=>fpSensitivity(g,model),
     clock:()=>fpClock(d),buffer:()=>fpBuffer(d,g,state),receiver:()=>fpReceivers(d,state),origin:()=>fpOrigin(d)
   }
   const desc=single?(view==='clock'?'FOOTPASS · 공개 51경기':'StatsBomb · 별도 3,961경기'):'FOOTPASS · '+(state.game==='all'?'검증 3경기':'경기 '+state.game)+' · '+fpSystems[model]
   $('#fp-result').innerHTML=`<div id="fp-active-scope">${badge(desc)}</div>`+
     (!single?note('연구진이 공개한 예측 파일을 비교한 결과입니다. Mighty Sports의 영상 검출 결과는 네 종목 통합판에 따로 있습니다.'):'')+
     options[view]()
   function save(){ $('#fp-link').setAttribute('href','#football?'+link.toString()) }
   function choose(id){
    pair=fpPairPanel(d,state,id)
    if(pair)link.set('pair',pair)
    save()
   }
   if(view==='net'){
    choose(pair)
    for(const b of $$('[data-fp-pair]'))b.onclick=()=>choose(b.dataset.fpPair)
    for(const b of $$('[data-fp-open]'))b.onclick=()=>{
      choose(b.dataset.fpOpen)
      if(pair)$('[data-fp-pair="'+pair+'"]')?.focus()
    }
   }else save()
 }
 for(const node of Object.values(controls))node.onchange=draw
 draw()
}
