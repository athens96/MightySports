const cameraStage={player:'선수',map:'좌표',ground:'공',control:'소유',side:'같은 팀',repeat:'소유 반복'}
const reviewModes=[['standard','기본 6Hz'],['detail','정밀 10Hz']]
const reviewKits={red:'빨강',blue:'파랑',white:'흰색',yellow:'노랑'}
const reviewTime=(e)=>clock(e.from,2)+' → '+clock(e.t,2)
const reviewID=(e)=>[e.passer,e.receiver].map(v=>v==null?'?':String(v)).join(' → ')
const reviewTag=(c)=>String(c.clip+1).padStart(2,'0')+' · '+c.fixture
function passComparison(d) {
  const stats=reviewModes.map(([k,name])=>{
    const v=d[k].counts
    return [name,num(v.samples),num(v.predicted),num(v.linked),share(v.linked,v.predicted),
            countpct(v.linked,v.labels),box(v.highHits,v.high),num(v.unlinked)]
  })
  const windows=reviewModes.map(([k,name])=>{
    const v=d[k].counts
    return [name,num(v.tight),num(v.linked),num(v.loose),num(v.clock),num(v.physical),box(v.pairedIDs,v.predicted)]
  })
  const stages=reviewModes.flatMap(([k,name])=>[['sent','출발'],['got','도착'],['both','양쪽']].map(([side,who])=>{
     const v=d[k].stages[side]
     return [name,who,...Object.keys(cameraStage).map(id=>num(v[id]))]
  }))
  const base=d.standard
  return panel('중계 영상에서 패스까지 복원한 결과',
    table('기본·정밀 패스 기록',['설정','표본','패스 출력','연결','출력 중 연결','판독 중 연결','확실성 높음','미연결 출력'],stats)+
    `<p>두 선수가 모두 보이는 패스 ${num(base.counts.labels)}건을 표시했습니다. 보낸 선수와 받은 선수가 모두 맞고 출발·도착 시각 모두 ±0.6초 안에 들어야 한 번 연결합니다. 정밀 모드에서는 화면 처리 방식과 처리 주기가 함께 바뀝니다.</p>`+
    cards(stat('두 모드 모두 연결',num(d.shared)+'건','같은 판독 사건 기준'),
          stat('기본에서만',num(d.standardOnly)+'건','초당 6개 표본'),
          stat('정밀에서만',num(d.detailOnly)+'건','초당 10개 표본'),
          stat('두 모드 모두 누락',num(d.neither)+'건','확인된 패스 중','warn'))+
    note('SportsMOT은 선수 위치와 추적 번호만 제공합니다. AI 한 명이 원본 영상을 보고 표시한 패스를 대조 기준으로 썼습니다. 미표시된 실제 패스가 있을 수 있어 출력 중 연결 비율을 공식 정밀도로 해석할 수 없습니다.',true)+
    details('시각 허용 범위와 선수 확인을 바꾼 결과',
       table('시간과 선수 기준별 연결된 패스 수',['설정','±0.3초','±0.6초','±1초','시각만','원본 시각','양쪽 ID 확인'],windows)+
       `<p>시각만 열은 선수가 달라도 양 끝 시각이 ±0.6초 안에 들면 연결합니다. 원본 시각 열은 초당 처리 간격으로 계산한 시각 대신 선택된 원본 프레임의 시각을 사용합니다. 양쪽 ID 확인은 패스 출력 중 두 선수를 자료 제공자의 번호와 연결한 횟수입니다. 연결은 조건별 일대일로 다시 계산합니다.</p>
        <p>가림이나 경계로 한쪽을 확인할 수 없는 패스, 재개 동작 자체, 드리블, 경합과 슈팅은 표시하지 않았습니다. 자동 결과를 대조하기 전에 판독표의 파일 지문을 고정했습니다. 축구공이 얼마만큼 보였는지는 다른 시험에서 확인합니다.</p>`)+
    details('두 선수가 보여도 패스가 기록되지 않는 이유',
      table('각 표시 시각 근처의 관측 조건',['설정','대상',...Object.values(cameraStage)],stages)+
      `<p>출발·도착 각각의 ±0.2초 안에서 판독한 선수가 검출되고, 그 시점에 경기장 좌표, 공의 직접 관측, 해당 선수의 공 소유가 순서대로 확보되는지 확인했습니다. 공중 공과 영상 흐름으로만 연결한 위치는 직접 관측에서 제외했습니다.</p>
      <p>같은 팀은 양 끝에 동일한 장면과 팀 구분이 있어야 합니다. 한쪽만 볼 때는 팀을 구분할 수 있는지만 봅니다. 소유 반복은 출발 전과 도착 후 0.44초 이내 같은 팀·선수의 소유가 한 번 더 확인된 경우입니다. 시간 범위가 좁은 보조 진단이라 실제 ±0.6초의 사건 연결과 반드시 일치하지는 않습니다.</p>`),
    'SportsMOT 검증 영상 15개 · 원본 25fps · 전광판과 등번호 판독을 사용하지 않았습니다.','broadcast-pass')+
    (D.controls&&D.trace?cameraComparisons(D.controls,D.trace):'')+
    panel('패스 한 건씩 대조',
      `<div class="line">${select('review-mode','처리 조건',reviewModes,'standard')}
       ${select('review-clip','영상',[['all','전체 클립'],...base.clips.map(c=>[c.clip,reviewTag(c)])],'all',true)}
       ${select('review-grade','판독 확실성',[['all','모두'],...Object.entries(reviewLevels)],'all')}
       ${select('review-link','연결 결과',[['all','판독 전체'],['hit','연결'],['miss','누락'],['extra','미연결 출력']],'all')}</div>
       <div id="review-list"></div>`,
       '번호는 클립마다 새로 시작하는 자료 제공자의 선수 추적 ID입니다. 등번호나 선수 이름과는 별개입니다.','broadcast-inspector')
}
function bindPassComparison(data){
  if(D.controls&&D.trace)bindInspection(D.controls,D.trace)
  const show=()=>{
    const mode=$('#review-mode').value,clip=$('#review-clip').value,grade=$('#review-grade').value,view=$('#review-link').value
    const pool=data[mode].clips.filter(c=>clip==='all'||String(c.clip)===clip)
    const extra=view==='extra'
    $('#review-grade').disabled=extra
    let total=0, matched=0
    const rows=[]
    for(const c of pool){
      const used=new Set(c.reviewed.map(r=>r.match).filter(i=>i!=null))
      if(extra){
        c.inferred.forEach((p,i)=>{
          if(!used.has(i)) rows.push([esc(reviewTag(c)),reviewTime(p),p.first+' → '+p.last,reviewID(p),p.track+' → '+p.other,clock(p.known,2)])
        })
        continue
      }
      for(const q of c.reviewed){
        if(grade!=='all'&&q.quality!==grade)continue
        const p=q.match==null?null:c.inferred[q.match]
        total++
        if(p)matched++
        if(view==='hit'&&!p||view==='miss'&&p)continue
        const fail=Object.keys(cameraStage).find(k=>!q.both[k])
        const diag=fail?cameraStage[fail]:'모두 관측'
        rows.push([esc(reviewTag(c)),q.start+' → '+q.end,reviewTime(q),reviewID(q),reviewKits[q.kit],reviewLevels[q.quality],
                   p?badge('연결'):badge('누락','warm'),p?reviewTime(p):'—',p?reviewID(p):'—',diag])
      }
    }
    const header=extra?['영상','출력 시각','출력 프레임','확인한 ID','앱 추적 번호','판정 시각']:
      ['영상','원본 프레임','판독 시각','출발 → 도착 ID','유니폼','확실성','주 대조','앱 시각','확인한 ID','보조 진단']
    $('#review-list').innerHTML=(clip==='all'?'':note(esc(pool[0].note)+`<p>${esc(pool[0].seq)} · ${num(pool[0].frames)}프레임</p>`))+
       `<p aria-live="polite">${num(rows.length)}건 표시 · ${extra?'대응하는 판독을 찾지 못했습니다. ?는 선수를 확인하지 못한 위치입니다.':('현재 영상과 확실성 기준의 연결 '+box(matched,total)+'건')}</p>`+
       table(extra?'판독과 연결되지 않은 패스':'영상별 패스 시각과 선수',header,rows)+
       `<p>원본 프레임은 1부터 셉니다. 시각은 각 영상 시작 기준입니다. ${extra?'앱 추적 번호와 자료 제공자의 번호는 다를 수 있습니다.':'보조 진단에는 좁은 시간 범위에서 가장 먼저 빠진 조건을 표시합니다. 연결 여부의 직접 원인으로 단정할 수 없습니다.'}</p>`
  }
  $$('#broadcast-inspector select').forEach(e=>e.addEventListener('change',show))
  show()
}
