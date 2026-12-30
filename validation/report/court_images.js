function basketCloseups(){
  if(!D.basketSize)return ''
  const {near,remote}=D.basketSize,s=near.subsets
  const rows=[['전체',near],['작은 공',s.small],['큰 공',s.large],['가림 없음',s.visible],['일부 가림',s.occluded]]
  const cells=rows.map(([title,q])=>[title,num(q.modes.auto.ref),
    ...['fast','auto','detail'].map(k=>box(q.modes[k].tp,q.modes[k].pred)),
    num(q.stages.base.any),num(q.stages.extended.any),box(q.modes.expanded.tp,q.modes.expanded.pred)])
  return panel('근접 화면에서 놓친 농구공',
    table('큰 공과 가려진 공을 구분한 판독',['화면','기준','빠른 일치 / 출력','자동 일치 / 출력','정밀 일치 / 출력','후보 9%','후보 21%','확장 일치 / 출력'],cells)+
    `<p>공 정답 상자의 긴 변이 화면 긴 변의 9%를 넘는 사진을 큰 공으로 분류했습니다. 크기와 가림은 별도 분류입니다. 그림에 공 주석이 없는 ${num(near.n-near.modes.auto.ref)}장도 전체 출력 수에는 포함했습니다.</p>
      <p>후보 열은 중복 제거 후 하나라도 중심이 공 상자에 들어온 사진 수입니다. 모델 출력은 그대로 두고 허용 크기를 9%에서 21%로 넓히면 큰 공과 겹친 사진이 ${num(s.large.stages.base.any)}장에서 ${num(s.large.stages.extended.any)}장으로 바뀝니다. 최종 표시는 ${num(s.large.modes.expanded.tp)}장이 맞았습니다.</p>`+
    note(`원거리 대조군 ${num(remote.n)}장에서도 새로 찾은 공 ${num(remote.gain)}개, 새로 놓친 공 ${num(remote.loss)}개였습니다. 예측 크기 제한만 넓히는 방법의 효과는 확인되지 않았습니다.`,true)+
    details('오차 거리로 다시 확인',`<p>긴 변을 1,920px로 환산해 두 중심이 12px 이내인 공은 자동 ${num(near.modes.auto.scaled12)}개, 정밀 ${num(near.modes.detail.scaled12)}개입니다. 가림이 있으면 주석 상자의 중앙과 공 중심 자체가 다를 수 있습니다.</p>`),
    'UniqueData 원본 70장과 주석 67개 · 촬영 폴더가 다섯 개이며 경기 수는 미상입니다. 비교용 21%는 사진의 크기 분포를 보고 정한 값입니다.','close-balls')
}

const ebiSplits=[['test','시험용'],['valid','검증용'],['train','훈련용']]
const basketballSizes=[['near','근접 예제 · 전체'],['large','근접 예제 · 큰 공'],['small','근접 예제 · 작은 공'],['remote','프로농구 원거리'],
   ...ebiSplits.map(([k,label])=>[k,'E-BARD · '+label])]
function basketBroadcasts(){
  if(!D.basketResolution)return ''
  return panel('농구 중계 사진의 공과 선수',
    `<div class="toolbar">${select('broadcast-hoop','E-BARD 분할',ebiSplits,'test')}</div>
     <div id="court-result" aria-live="polite"></div>`+
    details('분할 간 중복과 표기 확인',
      `<p>1,800장의 사진과 공·선수·심판·골대 상자 22,210개를 파일 이름별로 비교했습니다. 제공된 두 경로의 시험·검증 설정이 반대로 적혔지만 같은 사진의 바이트와 상자 좌표는 두 형식에서 모두 일치했습니다. 훈련용의 높이 0인 선수 한 개는 위치 평가에서만 제외했습니다.</p>
      <p>분할 간 같은 파일은 없지만 시험용과 검증용의 모든 경기가 훈련용에도 등장합니다. 사용한 모델이 학습한 원자료와 겹치는지는 알 수 없습니다. 이 검사로 서로 다른 경기에 대한 일반화 성능을 확정할 수 없습니다.</p>`),
    'E-BARD · COCO 분할을 따랐습니다. 사진마다 추적을 새로 시작했습니다. 선수는 심판을 제외하고 위치 상자의 IoU가 0.5 이상인 경우에 하나씩 연결했습니다.','court-broadcast')+
    panel('입력 크기를 바꿔 본 결과',
      `<div class="toolbar">${select('basket-size-choice','분석 표본',basketballSizes,'near',true)}</div>
       <div id="basket-size-result" aria-live="polite"></div>`+
      details('추가 조건과 해석',
       `<p>축소 입력은 같은 장면을 감지기 안에서 640px 대신 256px 길이로 보여줍니다. 축소·결합 모두 크기 상한을 21%로 두고 결합은 두 크기의 후보를 동시에 비교합니다. 사람과 골대는 원래 입력을 유지합니다.</p>
        <p>후보 열은 정답에 맞는 위치가 하나라도 있었던 사진, 크기 통과 열은 그중 선수 키를 이용한 두 번째 크기 검사도 통과한 사진입니다. 추가 비용을 줄이는 후속 조건으로 높이가 화면 절반 이상인 선수의 출력이 있어야 결합하는 방법도 점검했습니다.</p>
        <p>근접·원거리 결과를 본 뒤 고른 실험입니다. 근접 예제의 추가 표시가 다른 중계에서도 유지되거나 실제 경기 영상의 추적이 개선된다고 해석할 수 없습니다.</p>`),
      '제품 기본 동작은 자동 행입니다. 나머지는 검증 도중 적용한 별도 실험입니다.','court-input-size')
}

function bindBasketImages(){
  const data=D.basketResolution
  const one=()=>{
    const key=$('#broadcast-hoop').value,q=data[key],a=q.cells.auto,b=q.cells.detail
    const pair=[['자동','auto'],['정밀','detail']]
    const row=([name,k])=>{
      const v=q.cells[k],p=q.players[k]
      return [name,num(v.tp),num(v.pred),num(v.ref),pct(v.precision),pct(v.recall),num(v.unlabelled),box(v.tp,v.object.ref),num(p.official)]
    }
    $('#court-result').innerHTML=`<p>${num(q.groups)}경기 ${num(q.n)}장 · 공 여러 개 ${num(q.multi)}장 · 공 주석 없음 ${num(q.n-a.ref)}장</p>`+
      table('중계 사진의 공',['설정','공 일치','출력','공 있는 사진','정밀도','재현율','공 미표기 출력','공 개수 기준','심판과 겹친 선수 오인'],pair.map(row))+
      performance('중계 사진의 선수 위치',pair.map(([name,k])=>[name+' · 선수',q.players[k]]))+
      `<p>사진의 어느 공 상자든 중심이 들어가면 그 사진은 한 번만 맞힌 것으로 셉니다. 정밀 모드에서 ${num(b.gain)}장을 더 찾았고 자동에서 맞던 ${num(b.loss)}장을 놓쳤습니다. 선수와 겹친 공 중심이 있는 사진에서 자동의 일치는 ${box(q.overlap.in.cells.auto.tp,q.overlap.in.n)}장, 나머지 공 사진에서는 ${box(q.overlap.out.cells.auto.tp,q.overlap.out.n)}장입니다.</p>`
  }
  const two=()=>{
    const k=$('#basket-size-choice').value,q=['large','small'].includes(k)?data.near.size[k]:data[k]
    const rows=[['자동','auto'],['상한 21%','expanded'],['축소 입력','shrunk'],['두 크기 결합','joined'],['큰 선수일 때만 결합','limited']].map(([label,name])=>{
      const v=q.cells[name]
      return [label,num(v.candidate),num(v.sized),num(v.tp),num(v.pred),num(v.ref),pct(v.precision),pct(v.recall),num(v.gain),num(v.loss)]
    })
    const mode=k==='remote'?'원본 12px 이내':'정답 상자 안'
    $('#basket-size-result').innerHTML=`<p>${num(q.n)}장 · ${mode} · 큰 선수 조건을 통과한 사진 ${num(q.added)}장</p>`+
      table('해상도에 따른 후보와 최종 표시',['처리','후보','크기 통과','일치','출력','기준','정밀도','재현율','새 일치','새 누락'],rows)+
      note(`두 크기를 항상 결합하면 자동과 비교해 오표시가 ${num(q.cells.auto.fp)}개에서 ${num(q.cells.joined.fp)}개로 바뀝니다. 추가 계산이 필요한 사진은 항상 결합할 때 ${num(q.n)}장, 큰 선수 조건을 적용할 때 ${num(q.added)}장입니다.`,q.cells.joined.fp>q.cells.auto.fp)
  }
  $('#broadcast-hoop').addEventListener('change',one)
  $('#basket-size-choice').addEventListener('change',two)
  one(); two()
}
