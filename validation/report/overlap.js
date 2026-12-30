const rvModes={prior:'기존 개발 30개',test:'잔여 시험 22개',val:'잔여 검토 29개',train:'학습 분할 350개',tracknet:'TrackNet 95개'}
const rvCases={jpeg:'같은 시각 · 재압축',next:'한 프레임 뒤',later:'같은 영상 2초 뒤'}

function rvOverlapPage(){
 const options=[['all','전체 영상'],...Object.entries(rvModes)]
 return `<div class="toolbar">${select('rv-source','확인할 묶음',options,'all')}${select('rv-target','비교할 묶음',[['all','모든 묶음과 비교'],...Object.entries(rvModes)],'all')}
    <a id="rv-anchor" href="#tennis?view=overlap">선택한 비교 링크</a></div><div id="rv-result"></div>`
}

function rvReview(groups,flags,records){
 const title=q=>q.a===q.b?rvModes[q.a]+' 내부':rvModes[q.a]+' × '+rvModes[q.b]
 return panel('서로 다른 영상 쌍을 한 번씩 비교',
   table('클립 비교 집계',['확인한 묶음','영상 쌍','움직임 비교 가능','완전히 같은 장면 포함','전체 순서 일치','유사 움직임','둘 중 하나 이상'],
     groups.map(q=>[title(q),num(q.pairs),num(q.observed),num(q.exact),num(q.identical),num(q.similar),num(q.flagged)]))+
     `<p>완전히 같은 장면은 원래 크기에서 픽셀이 같은 프레임이 하나라도 있는 경우입니다. 같은 정지 화면이나 방송 그래픽일 수도 있습니다. 전체 순서 일치는 프레임 수와 모든 픽셀의 순서까지 같은 경우입니다.</p>`,
     'RacketVision의 학습·검토·시험은 배포자가 나눈 구분입니다. 기존 개발에 쓴 30개를 먼저 분리했습니다.')+
   (flags.length?panel('일치하거나 비슷한 구간',
     table('영상별 중복 후보',['첫 영상','둘째 영상','같은 화면 종류','최장 연속 장수','최장 구간 첫 프레임 쌍','비슷한 구간 쌍','가장 비슷한 시작 시각','움직임 유사도','밝기 차이'],
       flags.map(q=>[esc(q.a),esc(q.b),num(q.shared||0),num(q.longest||0),
         q.longest?num(q.left)+' / '+num(q.right):'—',num(q.alignments||0),q.alignments?fmt(q.start/10,1)+'초 / '+fmt(q.end/10,1)+'초':'—',
         fmt(q.motion,3),fmt(q.error,2)])),
       '첫 프레임을 0으로 센 최장 구간과 움직임이 가장 유사한 1초 구간을 따로 적었습니다. R은 RacketVision 번호, T는 TrackNet 경기·클립 번호입니다.'):
     note('선택한 영상 쌍에서 동일 프레임이나 유사 움직임 기준을 넘은 후보가 없었습니다.'))+
   panel('움직임을 비교한 순서',
     table('중복 검사의 단계별 구간 수',['묶음','1초 구간 조합','움직임 충분','작은 화면 통과','밝기 통과','최종 후보'],
       groups.map(q=>[title(q),num(q.windows),num(q.used),num(q.coarse),num(q.level),num(q.positive)]))+
     `<p>1초 구간이 없는 영상은 ${num(records.filter(x=>!x.windows).length)}개입니다. 이런 영상은 동일 프레임 검사에만 사용했습니다. 0.1초마다 시작해 0.2초 간격으로 여섯 화면을 관측했습니다. 16×9 차분의 RMS(제곱평균제곱근)가 0.5 이상이고 두 차분의 코사인 유사도가 0.60 이상이어야 합니다. 160×90 화면에서 평균 밝기 차이가 8 이하이고 차분의 유사도가 0.75 이상이면 후보로 남깁니다.</p>`,
     '여러 구간이 겹쳐도 위의 영상 비교에서는 한 쌍으로 셉니다.')
}

function rvAttach(data,params){
 const a=$('#rv-source'),b=$('#rv-target'),out=$('#rv-result')
 const pick=k=>Object.hasOwn(rvModes,params.get(k))?params.get(k):'all'
 a.value=pick('first')
 b.value=pick('second')
 function draw(){
   const left=a.value,right=b.value
   const include=(k,v)=>(left==='all'||left===k)&&(right==='all'||right===v)
   const groups=data.groups.filter(z=>include(z.a,z.b)||include(z.b,z.a))
   const active=new Set(groups.flatMap(z=>[z.a,z.b]))
   const records=data.clips.filter(z=>active.has(z.mode))
   const picks=data.flags.filter(z=>include(z.modeA,z.modeB)||include(z.modeB,z.modeA))
   const controls=data.checks.filter(z=>active.has(z.mode))
   const modes=Object.keys(rvModes).filter(z=>active.has(z))
   $('#rv-anchor').setAttribute('href','#tennis?view=overlap&first='+left+'&second='+right)
   out.innerHTML=cards(
     stat('비교 대상',num(records.length)+'개',num(sum(records,'n'))+'개 원본 프레임'),
     stat('영상 쌍',num(sum(groups,'pairs')),num(sum(groups,'observed'))+'쌍은 움직임도 비교'),
     stat('픽셀 일치',num(sum(groups,'exact'))+'쌍','다른 영상과 한 장 이상 일치'),
     stat('유사 움직임',num(sum(groups,'similar'))+'쌍','1초 구간의 움직임과 밝기'))+
    note('성능과 별도로 장면 중복만 점검합니다. 같은 경기의 다른 플레이, 화면 자르기나 반전, 재생 속도 변화와 짧은 편집은 놓칠 수 있습니다. 모델이 학습할 때 본 경기인지도 알 수 없습니다.',true)+
    rvReview(groups,picks,records)+
    (data.review?rvReplicas(data.review,picks):'')+
    panel('겹침 검사가 놓치는 경우',
      table('대조 구간',['모의 비교','시도','움직임 부족','검사 통과','통과 / 전체 시도'],
        Object.entries(rvCases).map(([key,name])=>{
          const rows=controls.filter(x=>x.task===key)
          const n=rows.filter(x=>x.hit).length
          return [name,num(rows.length),num(rows.filter(x=>!x.usable).length),num(n),share(n,rows.length)]
        }))+
      `<p>각 영상에서 1초를 하나 골라 같은 시각의 축소 화면을 JPEG 품질 72로 다시 압축했습니다. 한 프레임 뒤로 어긋나는 경우와 2초 뒤 다른 구간도 시험했습니다. 뒤쪽 화면이 부족할 때 그 비교에서만 제외했습니다. 2초 뒤에 비슷한 장면이 반복될 수 있습니다.</p>`,
      '선택한 비교에 들어간 영상을 각 한 번만 사용했습니다. 이 수치를 서로 다른 영상의 중복 검출 정확도로 해석할 수 없습니다.')+
    panel('개발에 사용한 영상을 제외했나',
      table('테니스 영상 분할',['구분','원래 시험','원래 검토','원래 학습','영상 수','프레임 수','1초 구간','움직임 충분'],
        modes.map(k=>{
          const r=records.filter(q=>q.mode===k)
          return [rvModes[k],...['test','val','train'].map(p=>k==='tracknet'?'—':num(r.filter(z=>z.split===p).length)),
            num(r.length),num(sum(r,'n')),num(sum(r,'windows')),num(sum(r,'used'))]
        }))+
      `<p>RacketVision 공개본에서 기존 개발에 쓴 30개 번호는 중복 검사에서만 읽었습니다. 나머지 401개 중 시험용 22개가 별도 결과입니다. <a href="#tennis?view=ball">공 중심</a> · <a href="#tennis?view=broadcast">TrackNet 타격</a></p>`)
 }
 a.onchange=b.onchange=draw
 draw()
}


function rvReplicas(data,picks){
 const include=q=>picks.some(p=>p.a[0]===q.a[0])
 const whole=data.windows.filter(q=>include(q)&&q.second===-1&&q.ms===0)
 if(!whole.length)return ''
 const order=q=>esc(q.a)+' / '+esc(q.b)
 const compare=(heading,records,columns=false)=>table(heading,
  ['영상',columns?'구간':'관계','밝기 차이 2 이내','최장 연속','양쪽 공 보임','중심 차이 중앙값','6px 이내','12px 이내','24px 이내'],
  records.map(q=>[order(q),columns?(q.second+1)+'초째':q.role==='candidate'?'후보':'이웃 대조',
    box(q.close,q.frames),num(q.run),box(q.both,q.annotated),fmt(q.median,1),num(q.d6),num(q.d12),num(q.d24)]))
 const timeline=data.windows.filter(q=>include(q)&&q.second>=0&&q.role==='candidate'&&q.ms===0)
 const shifted=data.windows.filter(q=>include(q)&&q.second===-1)
 const starts=data.starts.filter(include)
 const area=whole.some(q=>q.a[0]==='R')?'<p>R241과 R378은 학습 분할입니다. 화면 차이와 공 경로가 모두 작아 같은 장면을 두 번 셌을 가능성이 있습니다. 별도의 시험 22개에는 들어가지 않습니다.</p>':''
 const broadcast=whole.some(q=>q.a[0]==='T')?'<p>T01-11과 T01-12는 앞부분 움직임이 비슷하지만 공 좌표가 크게 벌어졌습니다. 같은 경기의 다른 플레이일 수 있습니다. 비슷하다는 이유로 둘을 하나로 합치지 않았습니다.</p>':''
 let influence=''
 if(data.changes){
    const titles={ball12:'공 중심 12px',ball8:'공 중심 8px',hit:'타격 시각',side:'타격한 쪽'}
    const measures=data.changes.filter(z=>picks.some(x=>x.a[0]===(z.source==='rack'?'R':'T')))
    const condition=z=>(z.source==='rack'?'RacketVision':'TrackNet')+' · '+(z.mode==='auto'?'자동':'정밀')+' · '+titles[z.task]
    const detail=table('모든 제외 조합',['자료와 조건','제외','클립','일치','출력','기준','정밀도','재현율','F1'],
      measures.map(q=>[condition(q),esc(q.skip)||'없음',num(q.clips),num(q.tp),num(q.pred),num(q.ref),pct(q.precision,2),pct(q.recall,2),pct(q.f1,2)]))
    const before=measures.filter(z=>!z.skip)
    const paired=q=>measures.filter(z=>z.mode===q.mode&&z.task===q.task)
    influence=panel('두 클립 중 하나만 남기면 얼마나 달라지나',
        table('후보 제외에 따른 변화',['조건','전체 F1','앞 클립 제외','뒤 클립 제외','둘 다 제외','둘 다 제외한 변화'],
          before.map(q=>{
            const group=paired(q)
            const delta=group[3].f1===null||q.f1===null?'—':fmt(100*(group[3].f1-q.f1),3)+'%p'
            return [condition(q),...group.map(x=>pct(x.f1,3)),delta]
          }))+details('제외된 클립 번호와 원래 분모',detail)+
        '<p>각 자료의 전체 결과에서 후보가 된 두 클립을 따로 빼 본 사후 비교입니다. TrackNet의 두 조건은 모두 30Hz입니다. 타격한 쪽은 자세로 가까운 쪽과 먼 쪽을 추정할 수 있는 타격 중 시각까지 맞은 출력만 평가합니다.</p>',
        '민감도 점검용 수치입니다. 원래 점수는 바꾸지 않았습니다.')
 }
 return panel('같은 카메라에서 공도 같은 경로를 따랐나',
   compare('좌표와 화면 대조',whole)+area+broadcast+
   details('첫 장부터 초 단위 비교',compare('1초 단위 좌표 대조',timeline,true))+
   details('둘째 영상의 시각을 옮긴 대조',
    table('시차 조건',['영상','시차','밝기 차이 2 이내','평균 절대 차이','중심 12px 이내','중앙값'],
      shifted.map(q=>[order(q),fmt(q.ms/1000,1)+'초',box(q.close,q.frames),fmt(q.mean,3),
        q.both?box(q.d12,q.both):'—',fmt(q.median,1)])))+
   (starts.length?details('타격과 바운드 표기 시각',
    table('주석 구간의 시작',['영상','종류','순서','첫 영상','둘째 영상','차이'],
      starts.map(q=>[order(q),q.kind==='H'?'타격':'바운드',num(q.order),num(q.left),num(q.right),num(q.gap)]))+
      '<p>첫 장을 0으로 센 30Hz 영상의 프레임 번호입니다. 순서대로 비교하고, 한쪽에만 있는 표시는 —로 나타냅니다.</p>'):''),
   '각 클립의 시작부터 짧은 쪽 끝까지 봤습니다. 밝기는 160×90 축소 화면의 평균 절대 차이입니다. 좌표는 두 원본에 모두 공이 보인다는 표기가 있는 시점끼리 원래 해상도에서 비교했습니다.')+influence
}

