const trialLabel=d=>(d.mode==='standard'?'기본':'정밀')+' '+d.hz+'Hz'
function trialBoard(d){
  const a=d.cells.standard,b=d.cells.detail
  const all=d.order.map(k=>d.cells[k])
  const grid=all.map(v=>{
    const r=v.counts,q=v.delta
    return [trialLabel(v)+(v.native?' · 앱':''),num(r.samples),num(r.linked),num(r.predicted),num(r.unlinked),
      share(r.linked,r.labels),box(r.highHits,r.high),num(r.tight),num(r.physical),num(r.loose)]
  })
  const players=all.map(v=>[
    trialLabel(v),num(v.common.samples),num(v.common.player.ref),pct(v.common.player.f1),pct(v.common.identity.f1),
    pct(v.selected.player.f1),pct(v.selected.identity.f1),...Object.keys(cameraStage).map(k=>num(v.stages[k]))])
  const cameras=all.map(q=>{
    const v=q.delta,x=v.original,y=v.alternative
    return [trialLabel(q),num(v.applied),num(x.linked),num(v.shared),num(v.gain),num(v.loss),num(y.linked),
            num(x.unlinked)+' → '+num(y.unlinked),num(v.added),num(v.removed)]
  })
  const source=d.ids.map(id=>{
    const v=a.fixtures[id]
    return [esc(v.fixture),num(v.clips),num(v.counts.labels),...all.map(q=>num(q.fixtures[id].counts.linked))]
  })
  const paired=d.pairs.map(q=>[
    trialLabel(d.cells[q.left]),trialLabel(d.cells[q.right]),num(q.shared),num(q.first),num(q.second),num(q.neither),
    num(q.more),num(q.fewer),num(q.tied)])
  return panel('추가 중계에서 같은 결과가 나오나',
    cards(
      stat('출처가 다른 클립',num(d.clips)+'개',num(d.ids.length)+'개 원본 · '+num(d.frames)+'장'),
      stat('기본 6Hz',box(a.counts.linked,d.n),'판독 패스 중 연결'),
      stat('정밀 10Hz',box(b.counts.linked,d.n),'판독 패스 중 연결'),
      stat('기본 6Hz · 보정 실험',box(a.delta.alternative.linked,d.n),'새 연결 '+num(a.delta.gain)+'개 · 소실 '+num(a.delta.loss)+'개'))+
    note('첫 15개 클립과 다른 영상입니다. 비교 조건을 정하고 화면 판독을 고정한 뒤 앱 출력을 구했습니다. 첫 표본과 같은 AI 한 명이 판독해 독립적인 관찰자 검증은 남아 있습니다. 선수 상자와 추적 번호는 공식 자료입니다.',true)+
    table('추가 중계의 원본 영상별 연결 수',['출처','클립','판독',...all.map(trialLabel)],source)+
    table('추가 중계의 패스와 시간 기준',['조건','입력 표본','연결','출력','미연결 출력','판독 중 연결','확실성 높음','±0.3초','원본 시각','±1초'],grid)+
    `<p>주 비교는 경기 영상을 초당 6회 처리하는 기본 모드입니다. 공식 번호와 연결한 두 선수, 출발·도착 시각이 모두 ±0.6초 안에 들어야 합니다. 별도 시험에서는 앱에 입력한 시각을 원본 프레임 시각으로 바꿨습니다. 공식 패스 정답이 없어 미연결을 오검출로 단정하지 않습니다.</p>`+
    details('처리 빈도와 모드를 하나씩 바꾼 비교',
      table('추가 표본의 같은 패스 연결 변화',['왼쪽','오른쪽','공통','왼쪽만','오른쪽만','모두 누락','증가 출처','감소 출처','같은 출처'],paired)+
      `<p>오른쪽 처리에서 연결된 패스 수가 늘어난 출처와 줄어든 출처를 구분했습니다. 같은 출처에서 반복적으로 가져온 클립이 있으므로 패스를 독립 표본으로 보고 유의성을 판단할 수 없습니다.</p>`)+
    details('선수 추적과 패스 판정의 차이',
      table('추가 표본의 선수와 패스 비교',['조건','공통 사진','공통 선수 상자','공통 F1','공통 IDF1','자체 F1','자체 IDF1',...Object.values(cameraStage)],players)+
      `<p>공식 선수 상자 전체 ${num(d.annotations)}개 중 매초 같은 장면과 각 설정의 입력 장면을 분리했습니다. 오른쪽 여섯 열은 패스 양쪽에서 ±0.2초 안에 확보한 관측 수입니다. 앱의 실제 두 기본 설정도 별도로 실행해, 신경망 관측값만 공유한 비교 실험과 ${num(d.independent)}개 표본 및 생성 사건이 일치하는지 확인했습니다.</p>`)+
    details('보정 방식만 바꿨을 때 복원과 소실',
      table('추가 표본에서 좌표를 재정렬한 진단 결과',['조건','재정렬','기존 연결','공통','추가 연결','연결 소실','진단 연결','미연결 출력','생긴 출력','사라진 출력'],cameras)+
      `<p>화면 보정이 바뀌는 순간 직전까지 저장한 공과 발 위치를 새 좌표계로 옮기는 진단입니다. 현재 선수·공 검출이나 소유 판정은 그대로 유지합니다. 출력 고유 키는 두 선수 번호와 출발·도착 프레임입니다. 시각이 바뀌면 사라짐과 생김에 모두 들어갈 수 있습니다.</p>`+
      go('projection','보정이 달라진 장면 보기'))+
    note('SportsMOT의 학습 분할 15개를 추가 대조에 썼습니다. 실제 모델이 사전 학습에서 같은 장면을 보았는지는 알 수 없습니다. 아래 원본별 비교에만 두 표본을 함께 사용합니다.'),
    'SportsMOT · 새 영상 4개 출처 · 25fps · 공식 선수 정답과 추가 판독 자료를 분리했습니다.','trial-top')+
    (D.joint?jointBoard(d,D.joint):'')+
    panel('추가 중계의 장면별 근거',
      `<div class="line">${select('trial-setting','처리 조건',all.map(v=>[v.cell,trialLabel(v)]),'standard')}
       ${select('trial-movie','영상',[['all','전체 클립'],...a.clips.map(c=>[c.clip,reviewTag(c)])],'all',true)}
       ${select('trial-filter','연결 여부',[['all','판독 전체'],['both','두 방식 공통'],['gain','진단만'],['loss','기존만'],['none','둘 다 누락'],['extra','미연결 출력']],'all')}</div>
       <div id="trial-inspector" class="stack"></div>`,
       '번호는 원본 영상에 표시된 추적 ID입니다. 클립을 고르면 판독할 때 보류한 동작과 그 이유를 함께 확인할 수 있습니다.')
}

function bindTrial(d){
  if(D.joint)bindJoint(d,D.joint)
  function draw(){
    const key=$('#trial-setting').value,clip=$('#trial-movie').value,filter=$('#trial-filter').value
    const items=d.cells[key].clips.filter(q=>clip==='all'||String(q.clip)===clip)
    const unmatched=filter==='extra'
    const cells=[]
    for(const q of items){
      const label=esc(reviewTag(q)),a=q.original,b=q.alternative
      if(unmatched){
        for(const [result,kind] of [[a,'기존'],[b,'보정 실험']]){
          const used=new Set(result.reviewed.map(m=>m.match).filter(i=>i!=null))
          result.inferred.forEach((e,i)=>{
            if(!used.has(i))cells.push([label,kind,reviewTime(e),e.first+' → '+e.last,reviewID(e),e.track+' → '+e.other,clock(e.known,2)])
          })
        }
      }else{
        a.reviewed.forEach((r,i)=>{
          const left=a.inferred[r.match],right=b.inferred[b.reviewed[i].match]
          const flag=left?(right?'both':'loss'):(right?'gain':'none')
          if(filter!=='all'&&filter!==flag)return
          const desc=({both:'공통',gain:'진단만',loss:'기존만',none:'둘 다 누락'})[flag]
          const time=e=>e?reviewTime(e):'—'
          cells.push([label,r.start+' → '+r.end,reviewID(r),r.quality==='H'?'높음':'보통',reviewTime(r),time(left),time(right),desc])
        })
      }
    }
    const cols=unmatched?['영상','방식','시각','프레임','공식 ID','앱 ID','판정 시각']:
        ['영상','프레임','공식 ID','확실성','판독 시각','기존','보정 실험','결과']
    $('#trial-inspector').innerHTML=(items.length===1?note(esc(items[0].note)):'')+
       `<p>${num(items.length)}개 클립 · ${unmatched?'미연결 출력':'판독 패스'} ${num(cells.length)}개</p>`+
       (cells.length?table('추가 영상의 개별 사건',cols,cells):note('해당하는 기록이 없습니다.'))
  }
  for(const name of ['setting','movie','filter'])$('#trial-'+name).onchange=draw
  draw()
}

function jointBoard(d,j){
  const labels=[['all','제외 없음'],...j.rows.map(r=>[r.id,r.fixture])]
  const pairs=j.pairs.map((q,i)=>[i,trialLabel(d.cells[q.left])+' → '+trialLabel(d.cells[q.right])])
  return panel('특정 중계에 결과가 좌우될까',
    note('두 판독 표본의 9개 원본을 함께 놓고 민감도를 살폈습니다. 원본별 연결 수가 적고 같은 판독자가 두 표본을 만들었습니다. 각 분할의 단독 결과를 먼저 확인하세요.')+
    `<div class="line">${select('joint-pair','처리 조건 비교',pairs,0)}${select('joint-drop','제외할 원본',labels,'all',true)}</div>
      <div id="joint-out" class="stack"></div>`,
    '앱 기본값 두 가지를 먼저 비교합니다. 처리 빈도 또는 모드 하나만 바꾼 결과도 선택할 수 있습니다.')
}
function bindJoint(d,j){
  const points=x=>(x>0?'+':'')+fmt(100*x,2)+'%p'
  function draw(){
    const p=j.pairs[Number($('#joint-pair').value)],drop=$('#joint-drop').value
    const l=trialLabel(d.cells[p.left]),r=trialLabel(d.cells[p.right])
    const kept=j.rows.filter(q=>q.id!==drop)
    const a=kept.map(q=>q.cells[p.left]),b=kept.map(q=>q.cells[p.right])
    const n=sum(a,'labels'),left=sum(a,'linked'),right=sum(b,'linked')
    const mean=a.reduce((v,q,i)=>v+(b[i].linked-q.linked)/q.labels,0)/a.length
    const rows=j.rows.map((s,i)=>{
      const x=s.cells[p.left],y=s.cells[p.right]
      return [esc(s.fixture)+(s.id===drop?' '+badge('제외'):''),
        s.split==='val'?'첫 표본':'추가 표본',num(s.clips),num(x.labels),num(x.linked),num(y.linked),
        points((y.linked-x.linked)/x.labels),points(p.removed[i])]
    })
    $('#joint-out').innerHTML=cards(
      stat(l,box(left,n),'판독 중 '+share(left,n)+' · 전체 출력 '+num(sum(a,'predicted'))+'건'),
      stat(r,box(right,n),'판독 중 '+share(right,n)+' · 전체 출력 '+num(sum(b,'predicted'))+'건'),
      stat('패스별 차이',points((right-left)/n),num(kept.length)+'개 원본 · 오른쪽에서 왼쪽을 뺀 값'),
      stat('원본별 평균 차이',points(mean),'각 원본에 같은 가중치'))+
    table('원본별 패스 연결과 하나씩 제외한 결과',['원본','구분','클립','판독',l,r,'원본 내 차이','이 원본만 뺀 전체 차이'],rows)+
    details('9개 원본 전체에서 차이가 얼마나 흔들리는가',
      `<p>어떤 영상을 제외해도 이 설명은 원본 9개 전체를 기준으로 합니다. 두 조건 모두 연결한 패스는 ${num(p.shared)}개, 왼쪽만 ${num(p.first)}개, 오른쪽만 ${num(p.second)}개, 양쪽 모두 놓친 패스는 ${num(p.neither)}개입니다. 오른쪽의 연결이 더 많은 원본은 ${num(p.more)}개, 적은 원본은 ${num(p.fewer)}개, 같은 원본은 ${num(p.tied)}개였습니다.</p>
      <p>패스별 차이는 ${points(p.effect)}입니다. 한 원본의 클립을 묶어 복원 추출할 때 차이의 가운데 95%는 ${points(p.interval[0])}에서 ${points(p.interval[1])}까지입니다. 9개를 다시 뽑는 ${num(j.total)}가지 순서를 ${num(j.sets)}개 조합으로 묶어 빈도대로 계산했습니다. 관찰된 표본 구성의 영향만 나타냅니다. 판독의 불확실성과 새로운 대회의 차이는 반영하지 않습니다.</p>`,true)
  }
  for(const id of ['joint-pair','joint-drop'])$('#'+id).addEventListener('change',draw)
  draw()
}

