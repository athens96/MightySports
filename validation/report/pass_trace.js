const transferLabel={linked:'패스 연결',team:'서로 다른 팀',time:'이동 시간',samples:'궤적 표본 부족',gap:'공 관측 간격',
  length:'선수 사이 거리',speed:'시간 대비 선수 간격',displacement:'공 이동 부족',shot:'슈팅 판정과 겹침',
  continuity:'갑작스러운 위치 변화',dribble:'드리블과 구별 어려움',roll:'선수 앞 통과',otherRule:'추가 검사',noCandidate:'대응 후보 없음'}
const missingControl={none:'양쪽 미확인',noSend:'출발만 미확인',noReceive:'도착만 미확인',different:'팀·장면 다름',separate:'확인이 연결되지 않음'}
const transferName=k=>(k.startsWith('detail')?'정밀':'기본')+' '+D.controls.cells[k].hz+'Hz'
const transferStates={
  '.':['좌표 없음','#e4e8eb'], x:['공 없음','#8b9ba2'],'~':['공중·간접','#a286b6'],
  o:['소유자 없음','#e9c058'],u:['선수 대조 안 됨','#945e46'],p:['다른 선수','#a84732'],
  s:['보낸 선수','#008367'],r:['받은 선수','#1e58a1']
}
function cameraComparisons(d,t){
  const rows=d.order.map(k=>{
    const g=d.cells[k],c=g.counts
    return [transferName(k)+(g.native?' · 앱':''),num(c.samples),num(c.predicted),num(c.linked),num(c.unlinked),
       countpct(c.linked,c.labels),box(c.highHits,c.high),num(c.physical),num(c.tight),num(c.loose)]
  })
  const changes=d.pairs.map(r=>[transferName(r.left),transferName(r.right),num(r.shared),num(r.first),num(r.second),
           num(r.neither),box(r.more,d.ids.length),box(r.fewer,d.ids.length)])
  const players=d.order.map(k=>{
    const a=d.cells[k],x=a.common,y=a.selected
    return [transferName(k),num(x.samples),num(x.player.ref),pct(x.player.f1,2),pct(x.identity.f1,2),
       pct(y.player.f1,2),pct(y.identity.f1,2),pct(a.counts.mapped/a.counts.samples)]
  })
  const conditions=d.order.map(k=>[transferName(k),...Object.keys(cameraStage).map(n=>num(d.cells[k].stages[n]))])
  const delay=d.order.map(k=>{
    const v=d.cells[k].delay
    return [transferName(k),num(v.release.n),timing(v.release.mae),timing(v.arrival.mae),timing(v.ready.mean),
      timing(v.waiting.mean),timing(v.waiting.p90Abs)]
  })
  const sources=d.ids.map(id=>{
    const v=d.cells.standard.fixtures[id]
    return [esc(v.fixture),num(v.clips),num(v.counts.labels),...d.order.map(k=>num(d.cells[k].fixtures[id].counts.linked))]
  })
  const rules=Object.keys(transferLabel).filter(code=>d.order.some(k=>t.cells[k].summary[code]))
  const breakdown=rules.map(code=>[transferLabel[code],...d.order.map(k=>num(t.cells[k].summary[code]))])
  const controls=Object.entries(missingControl).map(([code,label])=>[label,...d.order.map(k=>num(t.cells[k].controls[code]||0))])
  const headings=d.order.map(transferName)
  return panel('처리 주기와 모드를 따로 바꾼 결과',
    table('같은 중계 영상의 분석 설정 비교',['모드','표본','출력','연결','미연결 출력','판독 중 연결','확실성 높음','원본 시각¹','±0.3초','±1초'],rows)+
    `<p>‘앱’은 현재 설정입니다. 나머지 네 조건은 같은 영상 ${num(d.frames)}프레임 중 읽는 시점만 바꿔 실행했습니다. 25Hz는 모든 장면을 읽습니다. 기본과 정밀은 경기장 보정 주기 등 내부 설정이 다릅니다. ¹ 앱이 사용하는 표본 시각을 실제 입력 이미지의 원본 시각으로 바꿔 같은 ±0.6초 기준으로 재채점했습니다.</p>`+
    table('처리 방식별 같은 패스의 연결 변화',['왼쪽','오른쪽','둘 다','왼쪽만','오른쪽만','둘 다 놓침','오른쪽 증가 경기','오른쪽 감소 경기'],changes)+
    details('경기별 판독 중 연결 수',table('방송 출처별 연결',['중계','클립','판독',...headings],sources)+
       `<p>같은 중계에서 가져온 클립을 한 묶음으로 셌습니다. 영상 수와 판독 수가 적어 다른 리그나 방송 채널에 그대로 적용하기 어렵습니다.</p>`)+
    details('선수 추적과 패스 단계별 비교',
        table('매초 공통 원본 사진의 선수 비교',['모드','공통 사진','선수 표시','공통 F1','공통 IDF1','자체 F1','자체 IDF1','자체 보정 비율'],players)+
        `<p>같은 원본 사진 비교는 시작부터 정확히 1초 간격입니다. ‘자체’는 각 처리 방식에 실제로 입력한 모든 장면입니다. F1은 검출한 위치, IDF1은 영상 내 추적 번호의 일관성도 평가합니다.</p>`+
        table('출발과 도착에서 모두 관측된 증거',['모드',...Object.values(cameraStage)],conditions)+
        `<p>판독한 출발과 도착에서 각각 ±0.2초의 증거를 찾았습니다. 같은 팀과 선수의 반복 관측은 유리한 조건이지만, 자동 판정에서 중간에 끼어든 다른 소유자나 공 궤적도 검사합니다.</p>`)+
    details('연결된 패스의 판정 시각',
        table('패스 시각 오차와 확인 대기 시간',['모드','연결','출발 오차','도착 오차','판독 도착 대비','확인 대기','대기 90백분위'],delay)+
        `<p>출발·도착은 평균 절대 오차입니다. 판독 도착 대비 값은 앱이 판정을 내릴 수 있었던 영상 시각에서 판독한 도착을 뺀 평균입니다. 확인 대기는 앱이 지정한 도착 이후 판정까지의 영상 내 시간입니다. 실제 연산이나 네트워크 지연은 포함하지 않습니다.</p>`),
    '15개 클립의 같은 판독 패스 78건으로 비교했습니다. 촬영은 초당 25장, 채점 기준은 두 선수와 출발·도착 시각 ±0.6초입니다.','rate-test')+
  panel('어느 단계에서 패스가 빠졌나',
    table('조합별 패스 판정 경로',['판정 단계',...headings],breakdown)+
    `<p>패스로 기록된 경우를 먼저 연결했습니다. 남은 판독에는 앱이 검토한 공 소유 변화 중 선수 두 명과 시각이 맞는 후보를 한 번씩 짝지었습니다. 다른 팀으로 본 경우를 따로 세고, 같은 팀으로 본 후보는 처음 통과하지 못한 검사로 분류했습니다.</p>`+
    details('대응 후보가 없던 장면에서 선수 소유를 확인했나',
       table('두 선수의 소유 확인 여부',['소유 판단',...headings],controls)+
       `<p>출발은 같은 선수 소유를 확인한 표본의 시각, 도착은 새 선수의 소유가 두 번째로 확인됐을 때의 첫 관측 시각을 사용합니다. 각 판독 시각 ±0.6초에서 별도로 찾았습니다. 두 시점이 모두 확인돼도 추적 번호가 바뀌거나 중간에 다른 소유가 들어오면 한 사건이 되지 않을 수 있습니다.</p>`)+
    note('후보 단계 진단은 앱의 판단 근거입니다. 실제 패스가 성립하지 않았거나 영상 속 공이 물리적으로 튀었다는 의미로 볼 수 없습니다.',true),
    '앱 내부에서 소유 전환을 검사한 시점만 읽고, 추가 관찰 전후의 최종 출력이 같은지 대조했습니다.')+
  transferPicker(d)
}


function transferPicker(d){
  const entries=d.cells.standard.clips.flatMap(c=>c.reviewed.map(r=>
    [c.clip+'-'+r.start,reviewTag(c)+' · '+reviewTime(r)+' · ID '+reviewID(r)]))
  const names=d.order.map(k=>[k,transferName(k)])
  return panel('같은 패스의 공 소유 기록 비교',
    `<div class="line">${select('transfer-ref','중계와 판독 패스',entries,entries[0][0],true)}</div>
    <div class="line">${select('transfer-top','위쪽',names,'standard')}
      ${select('transfer-bottom','아래쪽',names,'standard-10')}
      <button id="transfer-diff">다음 판정 차이</button></div>
    <div id="transfer-state" aria-live="polite"></div>
    <div class="controls">${Object.values(transferStates).map(([name,color])=>`<small class="frame-state"><i style="background:${color}"></i>${name}</small>`).join('')}</div>
    <p>두 선은 판독한 출발과 도착 시각입니다. 흰 점은 앱이 한 선수의 소유를 반복해서 관측하고 확인한 프레임입니다. 두 조건의 같은 가로 위치가 같은 영상 시각입니다. 영상 밖은 비워 두었습니다.</p>`,
     '±0.6초 기준으로 연결한 패스나 후보를 표시합니다. 선수 구분은 원본의 추적 번호를 해당 프레임에서 확인한 결과입니다.','transfer-inspector')
}
function bindInspection(d,t){
  const query=$('#transfer-ref')
  const keys=()=>[$('#transfer-top').value,$('#transfer-bottom').value]
  const locate=(key,value)=>{
    const [i,a]=value.split('-').map(Number)
    return t.cells[key].clips[i].rows.find(r=>r.start===a)
  }
  const changed=(v)=>{
    const [a,b]=keys().map(k=>locate(k,v).decision)
    return a!==b
  }
  function draw(){
    const [first,second]=keys()
    const sample=locate(first,query.value)
    const start=(sample.start-1)/25,stop=(sample.end-1)/25
    const left=start-.7,right=stop+1.2
    const x=v=>1000*(v-left)/(right-left)
    const marker=[start,stop].map(v=>`<line stroke="#091b1c" y1="1" y2="49" x1="${x(v)}" x2="${x(v)}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`).join('')
    function strip(k) {
      const r=locate(k,query.value)
      const hz=d.cells[k].hz,c=r.candidate
      const blocks=[...r.strip].map((v,j)=>{
        const t=(r.clockStart+j)/hz
        const [name,fill]=transferStates[v.toLowerCase()]
        const ready=v.toUpperCase()===v&&/[A-Z]/.test(v)
        const width=x(.5/hz)-x(0)
        return `<g><title>${clock(t,3)} · ${name}${ready?' · 소유 확인':''}</title>
          <rect x="${x(t)-width}" width="${2*width+.02}" y="8" height="33" fill="${fill}" stroke="white" stroke-width=".7"/>
          ${ready?`<circle cx="${x(t)}" cy="24" r="${Math.min(4,.7*width)}" fill="white"/>`:''}</g>`
      }).join('')
      const details=c?`후보 ${clock(c.from,2)} → ${clock(c.t,2)} · 공 위치 ${num(c.points)}장 · 선수 간격 ${metres(c.length,1)}`+
       (c.jump!=null?` · ${fmt(c.jumpTo-c.jumpFrom,2)}초 동안 추정 위치 변화 ${metres(c.jump)} / 허용 ${metres(c.allowed)}`:''):
       (!r.sent&&!r.got?missingControl.none:!r.sent?missingControl.noSend:!r.got?missingControl.noReceive:r.confirmedTogether?missingControl.separate:missingControl.different)
      const outcome=transferLabel[r.decision]
      return `<div class="trace-run"><div class="line"><b>${transferName(k)}</b>${badge(outcome,r.decision==='linked'?'':'warm')}</div>
       <svg role="img" aria-label="${transferName(k)} · ${outcome} · ${details}" viewBox="0 0 1000 50" preserveAspectRatio="none">
       ${blocks}${marker}</svg><p>${details}</p></div>`
    }
    $('#transfer-state').innerHTML=`<div class="line"><b>출발 ${clock(start,2)} · ID ${sample.passer}</b>
        <b>도착 ${clock(stop,2)} · ID ${sample.receiver}</b>
        <small>원본 ${sample.start}~${sample.end}번 · 판독 확실성 ${reviewLevels[sample.grade]}</small></div>`+strip(first)+strip(second)
    $('#transfer-diff').disabled=![...query.options].some(opt=>changed(opt.value))
  }
  $('#transfer-diff').onclick=()=>{
    const n=query.options.length
    for(let i=1;i<=n;i++){
      const next=query.options[(query.selectedIndex+i)%n]
      if(changed(next.value)){
        query.value=next.value
        draw()
        break
      }
    }
  }
  $$('#transfer-inspector select').forEach(s=>s.onchange=draw)
  draw()
}

