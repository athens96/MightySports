const tacLabel={live:'라이브',replay:'리플레이'}
const tacMode={standard:'기본 6Hz',detail:'정밀 10Hz'}
const tacPart={all:'전체',complete:'온전한 구간',partial:'일부만 나온 구간',prior:'라이브 태클 뒤',without:'앞선 라이브 태클 없음',mixed:'두 종류가 같이 나온 클립 · 온전한 구간'}
const tacGates={middle:'중앙',middle3:'중앙 · 최근 3장',edge:'가장자리',edge3:'가장자리 · 최근 3장',combined:'중앙과 가장자리',combined3:'두 영역 · 최근 3장'}
const tacChanges=q=>q?.ci?fmt(q.rate*100,1)+'%p <small>('+fmt(q.ci[0]*100,1)+' ~ '+fmt(q.ci[1]*100,1)+')</small>':'—'

function replaysPanel(){
  const d=D.tac
  const g=D.gate
  const current=d?d.years['2022']:null
  const filter=g?g.data.test:null
  return panel('태클을 다시 보여줄 때 분석도 반복되는가',
    '<p>노르웨이 리그 246경기에서 나온 425개 클립을 각각 처음부터 읽었습니다. 제공자가 구분한 라이브 363구간과 리플레이 473구간에서만 채점했습니다. 분석이 켜지면 라이브에서는 바람직하고, 리플레이에서는 같은 경기를 중복 기록할 위험이 있습니다.</p>'+
    note('구간 통과는 앱이 경기 화면으로 분류한 경우입니다. 실제 중복 사건 수를 확인하려면 같은 플레이를 짝지은 자료가 더 필요합니다. 광고 장면이나 태클 성공 여부는 이 자료로 검증할 수 없습니다.',true)+
    (current?`<div class="toolbar">
        ${select('tac-year','시즌',[['2022','2022년 · 176경기'],['2021','2021년 · 70경기']],'2022')}
        ${select('tac-mode','분석 모드',Object.keys(current.modes).map(k=>[k,tacMode[k]]),'standard')}
        ${select('tac-kind','장면',[['all','전체'],['complete',tacPart.complete],['partial',tacPart.partial]],'all')}
        </div><div id="tac-scores"></div>`:
        note('현재 앱의 두 모드 비교는 진행 중인 실험입니다. 아래에서 먼저 완료된 보조 실험을 볼 수 있습니다.')))+
    (D.eventGates?replayEventsPane(D.eventGates):'')+
    (filter?panel('검증용 필터는 라이브를 얼마나 남기는가',
      `<div class="toolbar">
       ${select('gate-part','검사 대상',[['test','다음 시즌 176경기'],['tune','기준을 정한 20경기']],'test')}
       ${select('gate-condition','입력',Object.keys(filter).map(k=>[k,k==='solo'?'필터 단독':'기본 앱에 사후 적용']),filter.joint?'joint':'solo')}
       ${select('gate-rule','통과 기준',[['preserve','라이브 95% 이상 목표'],['half','96표 중 48표']],'preserve')}
       ${select('gate-method','화면 단서',Object.entries(tacGates),'combined3')}
       </div><div id="gate-result"></div>`+
      (D.transfer?'<div id="transfer-table"></div>':'')+
      details('영상을 어떻게 나눴나',
        `<p>2021년 50경기 69클립의 라이브 ${num(g.settings.learn.live)}장과 재방송 ${num(g.settings.learn.samples-g.settings.learn.live)}장을 사용했습니다. 96개 결정 트리가 찬성한 표 수를 기준으로 삼았습니다. 길이가 긴 구간이 과대 대표되지 않게 재표집한 같은 사례를 세 조건에 넣었습니다.</p>
        <p>화면 높이 중앙 60%, 위와 아래 20%씩, 이 둘을 합친 경우를 비교했습니다. 밝기·잔디색·경계와 직전 화면과의 차이를 사용합니다. 최근 3장은 현재 및 직전 두 표본의 평균 표 수입니다. 클립이 바뀌면 처음부터 셉니다.</p>
        <p>2021년 나머지 20경기 23클립에서 라이브 95%를 남기는 기준을 고르고, 2022년 176경기 333클립은 기준을 그대로 적용했습니다. 95%는 선택용 자료에서의 목표입니다. 다른 방송 그래픽과 카메라 각도에서도 유지되는지는 확인이 필요합니다.</p>`),
       '그림과 움직임으로 리플레이를 구분하는 별도 실험입니다. 제품과 필터는 모두 6Hz 표본을 사용합니다.'):'')+
    `<p class="small">Evan Jåsund Kassab 외 · ${labelSource('https://doi.org/10.1145/3625468.3652166','TACDEC: Dataset of Tackle Events in Soccer Game Videos')} · MMSys 2024 · CC BY-NC-ND 4.0 · 비상업적 연구</p>`
}


function drawReplayApp(d){
  const yr=$('#tac-year').value
  const mode=$('#tac-mode').value
  const subset=$('#tac-kind').value
  const season=d.years[yr]
  const series=season.modes[mode]
  const labels=Object.keys(tacLabel)
  const metrics=labels.map(k=>series.byKind[k][subset])
  const [live,replay]=metrics
  const source=d.pixels[yr]
  const shares=labels.map(k=>{
    const r=series.byKind[k][subset]
    return [tacLabel[k],num(r.sections),num(r.active),countpct(r.playAny,r.active),countpct(r.half,r.active),
      countpct(r.ballAny,r.active),countpct(r.ownerAny,r.active),countpct(r.mapAny,r.active)]
  })
  const states=labels.map(k=>{
    const r=series.byKind[k][subset]
    return [tacLabel[k],num(r.n),countpct(r.play,r.n),num(r.repeat),num(r.close),num(r.off),num(r.black),num(r.frozen)]
  })
  const outputs=labels.map(k=>{
    const r=series.byKind[k][subset]
    return [tacLabel[k],...['people','ball','map','owner'].map(key=>countpct(r[key],r.n)),num(r.pass),num(r.turnover),num(r.shot)]
  })
  const past=['prior','without'].map(name=>{
    const r=series.byKind.replay[name]
    return [tacPart[name],num(r.sections),num(r.active),countpct(r.play,r.n),countpct(r.playAny,r.active),countpct(r.repeatAny,r.active)]
  })
  const paired=season.paired?labels.map(k=>{
    const r=season.paired[k]
    return [tacLabel[k],num(r.n),num(r.both),num(r.first),num(r.second),num(r.neither),tacChanges(r.delta)]
  }):null
  const keys={paper:'주 기준',zero:'0부터 시작',trim:'양 끝 한 장씩 제외',shared:'두 모드 공통'}
  const clocks=Object.entries(keys).map(([key,title])=>{
    const l=series.clocks.live[key],r=series.clocks.replay[key]
    return [title,countpct(l.play,l.n),countpct(r.play,r.n),box(l.active,l.sections),box(r.active,r.sections)]
  })
  const exposure=Object.entries(season.modes).flatMap(([key,m])=>labels.map(k=>{
    const a=m.exposure[k]
    return [tacMode[key],tacLabel[k],num(a.games),countpct(a.total,a.base),range(a.ci)]
  }))
  const check=mode==='detail'?'10':'6'
  const unscored=series.unlabelled
  $('#tac-scores').innerHTML=cards(
    stat('라이브 분석',share(live.play,live.n),box(live.play,live.n)+'장'),
    stat('리플레이 통과',share(replay.play,replay.n),box(replay.play,replay.n)+'장'),
    stat('리플레이로 명시',share(replay.repeat,replay.n),box(replay.repeat,replay.n)+'장'),
    stat('리플레이 중 사건 출력',num(replay.pass+replay.turnover+replay.shot),'표시 시각이 구간에 걸린 출력'))+
    table('같은 시각을 어떻게 분류했나',['태클 장면','표본','분석','리플레이','근접','경기 외','검은 화면','정지'],states)+
    table('장면에서 한 번이라도 관측한 항목',['장면','제공 구간','표본 있음','분석 한 번 이상','절반 이상 분석','공','소유자','경기장 보정'],shares)+
    `<p>구간의 표시된 프레임 중 적어도 한 장을 실제로 읽었을 때만 구간 비율에 넣습니다. 리플레이의 일부가 분석되거나, 근접 화면으로 제외될 수 있습니다. ‘리플레이로 명시’는 앱이 반복을 직접 판별했을 때만 셉니다.</p>`+
    details('선수, 공과 사건 출력',
      table('화면별 관측과 사건별 건수',['태클 장면','선수','공','경기장 보정','소유자','패스','공수 전환','슛'],outputs)+
      '<p>앞의 네 항목은 각 표본에 하나 이상 나온 경우입니다. 패스부터는 앱이 기록한 표시 시각을 기준으로 세었습니다. 주석에 패스나 공수 전환 정답은 없습니다.</p>')+
    details(yr+'년 전체 구간 · 모드와 시점에 따른 차이',
      table('모드별 통과율과 경기 단위 구간',['모드','장면','해당 경기','통과','95% 참고 구간'],exposure)+
      (paired?table('완전히 같은 원본 화면의 분석 통과',['장면','표본','모두 통과','기본만','정밀만','둘 다 제외','정밀 − 기본'],paired)+
      '<p>두 모드에서 모두 처리한 원본 프레임만 집계했습니다. 공통 표본에서도 직전에 읽은 화면의 간격, 추적 이력과 모드별 모델이 다른 영향을 줄 수 있습니다.</p>':'')+
      table('앞선 라이브 장면 유무에 따른 리플레이 통과',['같은 클립','구간','표본 있음','통과한 표본','한 번 이상 통과한 구간','반복 명시 구간'],past)+
      '<p>같은 클립에서 앞서 태클이 중계됐더라도 같은 행동을 다시 보여 준다는 보장은 없습니다.</p>'+
      table('주석 번호 가정별 처리 대상과 통과',['원본 번호 해석','라이브 통과','리플레이 통과','라이브 표본 있는 구간','재방송 표본 있는 구간'],clocks)+
      `<p>원본 번호를 1부터 읽고 양 끝을 포함했습니다. ${num(season.games)}경기 ${num(season.clips)}개 클립의 원본 ${num(source.frames)}장과 대조한 ${num(source['checked'+check])}개 표본이 예상 프레임의 픽셀과 같습니다. 이 중 ${num(source['ambiguous'+check])}장은 같은 클립에 똑같은 픽셀이 반복돼 시점을 하나로 특정할 수 없습니다.</p>
      <p>태클 구간 밖 ${num(unscored.n)}장과 해당 시점에 나온 사건 ${num(unscored.pass+unscored.shot+unscored.turnover)}건은 통과율에서 제외했습니다. 25Hz 영상 중 701장짜리 두 클립의 맨 끝 한 장은 앱이 읽지 않았습니다. 원본을 채워 넣지 않았습니다.</p>
      <p>모드 차이의 괄호와 통과율의 참고 구간은 해당 시즌 경기 전체에서 같은 경기를 한 묶음으로 ${num(d.repetitions)}번 복원 추출한 2.5~97.5백분위입니다.</p>`)
}


function drawGate(d){
  if(D.transfer)drawTransfer(D.transfer)
  const part=$('#gate-part').value
  const cond=$('#gate-condition').value
  const cut=$('#gate-rule').value
  const key=$('#gate-method').value
  const study=d.data[part][cond]
  const lookup=(kind,sub='all',choice=key)=>study[kind][sub][cut][choice]
  const l=lookup('live')
  const r=lookup('replay')
  const solo=cond==='solo'
  const choices=Object.entries(tacGates).map(([k,name])=>{
    const a=lookup('live','all',k),b=lookup('replay','all',k)
    const min=cut==='preserve'?d.settings.selection[k].minimum:d.settings.trees/2
    return [(key===k?'<strong>'+name+'</strong>':name),box(min,d.settings.trees),
      countpct(a.kept,a.samples),countpct(b.kept,b.samples),num(a.removed),num(b.removed)]
  })
  const change=Object.entries(tacLabel).map(([k,label])=>{
    const q=lookup(k)
    return [label,box(q.pass.games,d.scope[part].games),countpct(q.base,q.samples),countpct(q.kept,q.samples),
       range(q.pass.ci),tacChanges(q.loss),num(q.dropped)]
  })
  const sections=Object.entries(tacLabel).flatMap(([k,name])=>Object.keys(study[k]).map(sub=>{
    const s=lookup(k,sub)
    return [name,tacPart[sub],box(s.eligible,s.labels),countpct(s.kept,s.samples),box(s.afterAny,s.eligible),
       box(s.afterHalf,s.eligible),box(s.baseHalf,s.eligible)]
  }))
  const out=Object.entries(tacLabel).map(([k,label])=>{
    const q=lookup(k)
    return [label,...q.events.map((v,i)=>box(q.retained[i],v))]
  })
  const shape=solo?'전체 태클 표본을 넣었습니다.':'기본 앱에서 경기 화면으로 분류한 태클 표본에 사후 적용했습니다.'
  const overall=Object.entries(tacLabel).map(([k,label])=>{
    const s=lookup(k)
    return [label,tacChanges(s.vsCentre)]
  })
  $('#gate-result').innerHTML=
    (part==='tune'?note('이 화면은 통과 기준을 정할 때 사용한 자료입니다. 다음 시즌 검사 결과를 따로 확인하세요.',true):'')+
    cards(stat('라이브 최종 통과',share(l.kept,l.samples),box(l.kept,l.samples)+'장'),
          stat('리플레이 최종 통과',share(r.kept,r.samples),box(r.kept,r.samples)+'장'),
          stat('필터로 빠진 라이브',num(l.removed)+'장',num(l.base)+'장 중 '+share(l.removed,l.base)),
          stat('필터로 빠진 리플레이',num(r.removed)+'장',num(r.base)+'장 중 '+share(r.removed,r.base)))+
    `<p>${shape} 최종 통과율은 각 종류의 모든 태클 표본이 분모입니다. 빠진 수는 필터에 들어온 표본을 기준으로 셉니다.</p>`+
    table('고정한 기준에서 화면 단서별 결과',['사용한 단서','통과 하한','라이브 통과','리플레이 통과','빠진 라이브','빠진 재방송'],choices)+
    (!solo?note('같은 시각을 사후에 걸러 본 비교입니다. 필터를 실제 앱의 앞단에 두면 공과 선수의 추적 이력이 바뀝니다. 빠진 시점 수를 실제 중복 사건 감소량으로 해석할 수 없습니다.',true)+
        table('해당 시각의 사건 중 남은 수와 기존 수',['구분','패스','공수 전환','슛'],out):'')+
    details('온전한 태클과 잘린 태클을 분리한 결과',
      table('구간으로 다시 집계',['장면','분류','유효 / 전체 구간','표본 통과','통과 구간 1장 이상','절반 이상 통과','적용 전 절반 이상'],sections)+
      '<p>두 종류가 같이 나온 클립은 완전한 라이브와 재방송이 하나 이상씩 있는 클립입니다. 온전한 구간에도 포함되므로 합산하면 중복됩니다.</p>')+
    details('경기 단위로 본 불확실성과 중앙 단서 비교',
      table('경기를 단위로 계산한 변화',['구분','해당 경기','기존 통과','최종 통과','최종 95% 구간','감소 폭','빠진 경기 수'],change)+
      table('중앙 최근 3장과 비교한 통과율',['장면','선택한 조건 − 중앙 최근 3장'],overall)+
      `<p>한 표본이라도 필터로 추가 제외된 경기를 빠진 경기 수로 셉니다. 같은 경기의 클립을 함께 뽑아 ${num(d.repetitions)}번 복원 추출했습니다. 괄호는 차이의 95% 참고 구간입니다. 기준 선택의 불확실성과 다른 리그로 바꿀 때의 오차는 포함하지 않습니다.</p>`)
}

function bindReplays(){
 if(D.eventGates)bindReplayEvents(D.eventGates)
 if(D.tac){
   const render=()=>drawReplayApp(D.tac)
   for(const id of ['#tac-year','#tac-mode','#tac-kind'])$(id).onchange=render
   render()
 }
 if(D.gate){
   const render=()=>drawGate(D.gate)
   for(const k of ['part','condition','rule','method'])$('#gate-'+k).onchange=render
   render()
 }
}


function drawTransfer(d){
 const gate=$('#gate-method').value
 const cut=$('#gate-rule').value
 const q=d.groups.all.results[cut][gate]
 const labels={all:'전체',val:'검증 15개',train:'다른 중계 15개'}
 const main=Object.entries(labels).map(([key,label])=>{
   const x=d.groups[key].results[cut][gate]
   return [label,num(x.labels),countpct(x.both,x.labels),countpct(x.between,x.labels),
           box(x.keptBoth,x.playBoth),box(x.original,x.before),box(x.linked,x.after),num(x.lost),num(x.gained)]
 })
 const matrix=Object.entries(tacGates).map(([k,title])=>{
   const v=d.groups.all.results[cut][k]
   return [title,countpct(v.allowed,v.samples),countpct(v.both,v.labels),box(v.highBoth,v.high),
           box(v.kept,v.original),num(v.lost),num(v.gained)]
 })
 const sources=d.sources.map(({origin,clips,results})=>{
    const r=results[cut][gate]
    return [esc(origin),num(clips),box(r.both,r.labels),box(r.between,r.labels),box(r.kept,r.original),num(r.gained)]
 })
 $('#transfer-table').innerHTML=`<h3>다른 중계에서 패스가 얼마나 남았나</h3>
    <p>같은 ${esc(tacGates[gate])} 조건을 SportsMOT 원본 ${num(d.sources.length)}편에서 나온 30개 클립에 적용했습니다. 리플레이 표지가 없어 양 끝을 확인한 패스 ${num(q.labels)}건을 기준으로 손실을 봤습니다. 패스 판독은 AI 단독 참고 기록입니다.</p>`+
    note(`현재 앱이 연결한 ${num(q.original)}건 중 ${num(q.kept)}건을 유지했고 ${num(q.gained)}건이 새로 연결됐습니다. 필터가 공을 보내거나 받는 동작의 가장 가까운 표본을 하나라도 제외한 패스는 ${num(q.labels-q.both)}건입니다.`,q.lost>0)+
    table('다른 중계의 패스 보존',['비교 영상','판독','필터 양 끝','사이도 모두','앱 양 끝 유지','기존 연결 / 출력','재계산 연결 / 출력','잃음','추가'],main)+
    details('화면 단서와 원본 영상별 차이',
       table('판독한 패스의 양 끝과 재계산 결과',['조건','전체 표본 통과','양 끝 통과','확실한 판독 양 끝','기존 연결 유지','잃음','추가'],matrix)+
       table('원본 영상별 결과',['원본 ID','클립','양 끝','사이도 모두','기존 연결 유지','추가'],sources)+
       '<p>가장 가까운 표본에서 동작이 남았는지와, 앱이 실제 사건을 복원했는지는 다를 수 있습니다. 앱 양 끝 유지는 두 시점 모두 앱에서 경기 화면으로 분류한 패스가 필터도 통과한 비율입니다.</p>')+
    '<p>위에서 선택한 화면 단서와 통과 기준만 적용합니다. 기존 6Hz 추적 결과를 유지하고 제외한 장면에서 사건 기록기의 소유 이력만 초기화했습니다. 두 선수의 추적 ID가 맞고 출발과 도착이 각각 ±0.6초 이내인 패스를 일대일로 연결했습니다. 자동으로 잡지 못한 패스도 있고 판독 누락도 있을 수 있습니다.</p>'
}


const replayRules={base:'기존 앱',model:'39표',strict:'48표',hold:'39표 · 차단 뒤 1초',oracle:'리플레이 정답 제공'}
const replayWhere={replay:'리플레이',live:'라이브',unmarked:'미표기'}
const replayActs={pass:'패스',turnover:'공수 전환',shot:'슛'}
const replayMoment={t:'표시 시각',known:'확정 시각',from:'출발 시각 · 슛 제외'}
const replayClock={paper:'주 기준 · 1번부터',zero:'0번부터',trim:'양 끝 한 장씩 제외'}
const replayName=e=>String(e.game)+' · 클립 '+e.clip+' · '+clock(e.at,3)+' · '+replayActs[e.action]

function replayEventsPane(data){
  return panel('필터가 닫힌 뒤 사건 기록기를 다시 계산하면',
    `<div class="toolbar">${select('exposure-mode','기록기',Object.keys(data).map(k=>[k,tacMode[k]]),'standard')}
    ${select('exposure-when','사건 기준',Object.entries(replayMoment),'t')}
    ${select('exposure-clock','구간 해석',Object.entries(replayClock),'paper')}</div>
    <div id="exposure-total"></div>
    <h3>앱이 기록한 사건 앞뒤 1초</h3>
    <div class="toolbar">
      <label class="field" for="exposure-scene">장면<select id="exposure-scene"></select></label>
      <label class="field grow" for="exposure-case">경기와 클립 내 표시 시각<select id="exposure-case"></select></label></div>
    <div id="exposure-detail"></div>`+
    details('필터가 닫히면 무엇이 달라지나',
    `<p>2022년 333개 클립의 선수와 공 추적 결과는 고정했습니다. 필터가 닫히면 지금까지 사건 기록기에 쌓인 소유와 궤적을 초기화한 뒤 관측 순서대로 기록을 다시 만들었습니다. 필터 없이 실행하면 원래 앱과 모든 사건이 일치했고, 전부 차단하면 사건은 없었습니다.</p>
     <p>중앙·가장자리 필터가 최근 3장에서 얻은 라이브 찬성표 평균을 씁니다. 대기 실험에서는 39표에 미달한 뒤 1초간 연속 통과해야 다시 엽니다. 10Hz 처리 시점에는 그때까지 들어온 최신 6Hz 필터 결과를 썼습니다. 정답 제공 조건은 주 기준에 표시된 리플레이를 미리 차단한 대조군입니다. 구간 해석을 바꾸어도 이 대조군에 쓰인 필터는 그대로입니다.</p>
     <p>종류, 두 추적 번호, 진영, 장면, 출발·표시·확정 시각이 모두 같아야 기존 사건이 남았다고 판단합니다. 앞뒤 1초는 원인을 검토하는 구간이고 실시간 판단은 당시까지의 정보만 사용합니다. 미표기 장면은 리플레이 여부가 알려져 있지 않습니다.</p>`),
    '2022년 176경기만 사용합니다. 기록기 실험과 아래의 화면 통과율은 별도입니다. 태클 영상의 구간 표기로 패스·전환·슛이 실제 있었는지, 중복인지 확인할 수는 없습니다.')
}

function replayVotesChart(e,hz){
  const x=k=>80+(k/hz+1)*300
  const y=v=>154-v*1.34
  const bars=e.series.map(([offset,play,n,b,owner,votes,hold,scene])=>{
    const r=offset===0?5:3.4
    return `<g><title>${fmt(offset/hz,3)}초 · ${fmt(votes,1)}표 · 검출 ${num(n)}명 · ${b===2?'공 좌표':b?'그 외 공 표시':'공 없음'}${owner?' · 소유자 있음':''}</title>
      <circle cx="${x(offset)}" cy="${y(votes)}" r="${r}" stroke="white" fill="${votes<39?'#b75519':'#00624f'}"/>
      <rect x="${x(offset)-5}" y="172" width="10" height="10" rx="2" fill="${play?'#007552':'#c8d6d4'}"/>
      <circle cx="${x(offset)}" cy="199" r="4.9" fill="${b===2?'#20558f':b?'#7d92af':'#d9e3e0'}"/>
      <rect x="${x(offset)-5}" y="216" width="10" height="10" rx="2" fill="${owner?'#7855a5':'#d9e3e0'}"/></g>`
  })
  const line=e.series.map(([k,,,,,v])=>x(k)+','+y(v)).join(' ')
  return `<div class="moment-plot"><svg viewBox="0 0 754 266" role="img" aria-label="표시 시각 앞뒤 1초의 필터 득표와 앱의 경기 판정, 공, 소유자 표시">
    ${[96,48,39,0].map(n=>`<path d="M72,${y(n)}H692" stroke="${n===39?'#b75519':'#becfce'}" stroke-dasharray="4 5"/><text x="63" y="${y(n)+4}" text-anchor="end">${n}표</text>`).join('')}
    ${[[-.5,'−0.5초'],[.5,'+0.5초'],[-1,'−1초'],[1,'+1초'],[0,'표시']].map(([v,t])=>`<text x="${x(v*hz)}" y="250" text-anchor="middle">${t}</text>`).join('')}
    <path d="M380,20V232" stroke="#234553" stroke-width="1.5"/>
    ${e.wait<=hz?`<path d="M${x(e.wait)},20V232" stroke="#8b5aab" stroke-dasharray="4 4"/><text x="${x(e.wait)}" y="15" text-anchor="middle">확정</text>`:''}
    <polyline fill="none" stroke="#00624f" stroke-width="2" points="${line}"/>
    <text x="63" y="181" text-anchor="end">경기</text><text x="63" y="203" text-anchor="end">공</text><text x="63" y="225" text-anchor="end">소유자</text>
    ${bars.join('')}</svg></div>`
}

function bindReplayEvents(data){
  const mode=$('#exposure-mode'),what=$('#exposure-when'),how=$('#exposure-clock'),kind=$('#exposure-scene'),choice=$('#exposure-case')
  const scene=e=>e.timing[how.value][what.value]
  const by=()=>data[mode.value]
  function detail(){
    const q=by(),ev=q.events[Number(choice.value)]
    if(!choice.value||!ev){
      $('#exposure-detail').innerHTML=note('선택한 조건에서 출력된 사건이 없습니다.')
      return
    }
    const names=ev.timing[how.value],tag=k=>replayWhere[names[k]]??'시각 없음'
    $('#exposure-detail').innerHTML=`<p><strong>${esc(replayName(ev))}</strong> · 출발 ${tag('from')} → 표시 ${tag('t')} → 확정 ${tag('known')} · 확정까지 ${fmt(ev.wait/q.hz,3)}초</p>`+
      replayVotesChart(ev,q.hz)+
      `<p>회색은 미검출 또는 경기 판정 보류입니다. 진한 파랑은 공의 경기장 좌표가 있고 공중 추정과 광류 추적을 제외한 경우입니다. 클립 가장자리에 관측이 없으면 비워 두었습니다. 표시 시점에 ${fmt(ev.threshold,1)}표, 표시 전후 1초에서 최소 ${fmt(ev.low,1)}표, 최대 ${fmt(ev.high,1)}표입니다. 표는 보정된 확률이 아닙니다.</p>`+
      table('기록기 실험에서 동일한 사건이 있었나',Object.values(replayRules),
       [Object.keys(replayRules).map(k=>ev.rules.includes(k)?badge('있음'):'없음')])+
      `<p>표시 시각 필터는 ${ev.shown?'통과':'차단'}, 확정 시각은 ${ev.known?'통과':'차단'}했습니다. 39표 기준에서 ${ev.start===null?'표시':'출발'}부터 확정까지 ${ev.path?'모든 표본이 열렸습니다.':'닫힌 표본이 있습니다.'} 이 구간 전의 상태 초기화도 사건에 영향을 줍니다.</p>`+
      details('표본별 근거',
        table('표시 시각 기준 관측',['차이','앱 판정','검출 인원','공','소유자','평균 득표','대기 적용','같은 장면'],
          ev.series.map(([j,play,n,b,o,v,h,s])=>[fmt(j/q.hz,3)+'초',play?'경기':'보류',num(n),['없음','기타','경기장 좌표'][b],o?'있음':'없음',fmt(v,2),h?'열림':'닫힘',s?'예':'아니요'])))
  }
  function cases(){
    choice.innerHTML=by().events.flatMap((e,i)=>scene(e)===kind.value&&e.rules.includes('base')?
      [`<option value="${i}">${esc(replayName(e))}</option>`]:[]).join('')
    choice.disabled=!choice.options.length
    detail()
  }
  function show(){
    const q=by(),pred=q.events.filter(r=>scene(r)),base=pred.filter(e=>e.rules.includes('base'))
    const old=kind.value
    const counts=Object.entries(replayRules).map(([arm,label])=>{
      const events=pred.filter(e=>e.rules.includes(arm)),same=events.filter(e=>e.rules.includes('base')).length
      return [label,num(events.length),...['live','replay','unmarked'].map(k=>num(events.filter(e=>scene(e)===k).length)),
        num(same),num(base.length-same),num(events.length-same)]
    })
    const inspect=Object.entries(replayRules).map(([arm,label])=>[label,
      ...['live','replay'].map(k=>num(q.rows.reduce((t,g)=>t+g.kept[arm][k],0))),
      ...['live','replay','unmarked'].flatMap(k=>['pass','turnover','shot'].map(t=>num(pred.filter(e=>e.action===t&&e.rules.includes(arm)&&scene(e)===k).length)))])
    $('#exposure-total').innerHTML=table('재계산된 기록',['조건','합계','라이브','리플레이','미표기','기존 유지','탈락','새 출력'],counts)+
      note('필터가 통과시킨 화면이 줄어도 사건 수는 달라지지 않을 수 있습니다. 탈락과 새 출력은 기존 앱의 출력과 비교한 개수입니다. 실제 패스가 맞는지는 별도 확인이 필요합니다.')+
      details('종류별 출력과 경기 표본 수',
        table('주 기준 경기 표본과 선택한 시각의 사건 종류',['조건','라이브 표본','리플레이 표본',
          ...['live','replay','unmarked'].flatMap(k=>Object.values(replayActs).map(t=>replayWhere[k]+' '+t))],inspect)+
          `<p>두 표본 수는 항상 주 기준의 구간에서 앱이 경기로 인식하고 필터도 통과한 장수입니다. 사건 열은 위에서 고른 구간 해석과 사건 기준을 적용한 출력 건수입니다.</p>`)
    kind.innerHTML=Object.entries(replayWhere).map(([k,title])=>`<option value="${k}">${title} · ${base.filter(e=>scene(e)===k).length}건</option>`).join('')
    if(Object.hasOwn(replayWhere,old))kind.value=old
    else if(!base.some(r=>scene(r)==='replay')&&base.length)kind.value=scene(base[0])
    cases()
  }
  for(const widget of [mode,what,how])widget.onchange=show
  kind.onchange=cases
  choice.onchange=detail
  show()
}

