const markSet={test:'SoccerNet 평가',valid:'SoccerNet 조정',train:'SoccerNet 개발',wc:'월드컵 2014',ts:'TS-WorldCup'}
const markSubset={all:'모든 사진',play:'경기 장면으로 분류',other:'그 외 화면',same:'같은 시각',later:'후속 노출',earlier:'시각 역전',none:'교차점 없음',few:'교차점 1~3개',many:'교차점 4개 이상'}
const markMethod={app:'현재 앱',points:'기준점만',joint:'기준점과 선',any:'선택한 해 전부',gate:'선택 후 보류'}
const markModes={app:'현재 앱',any:'새 보정 전부',gate:'기준 미달 보류',fallback:'미달 시 앱 복귀'}
const markPick=(k,list,first)=>list.includes(k)?k:(list.includes(first)?first:list[0])
const markPctPoint=v=>Number.isFinite(v)?(v>0?'+':'')+fmt(v*100,2)+'%p':'—'
const markChange=q=>markPctPoint(q.change)+(q.interval?'<small>'+q.interval.map(markPctPoint).join(' ~ ')+'</small>':'')
const markReport=(k,m)=>k==='app'?'<strong>'+m+'</strong>':m
const markStudyKinds=(d,p)=>Object.keys(markSet).filter(k=>d.kinds.includes(k)&&(!p||p(d.photos[k])))
const markOptions=(list,dict)=>list.map(k=>[k,dict[k]])
function markSplit(key,choices,value){
  return select(key,'대상 분할',markOptions(choices,markSet),value)
}
function markFitSummary(d,kind,slice){
 const run=d.photos[kind],q=run.categories[slice],p=q.population,m=q.methods
 const grid=kind==='wc'||kind==='ts'
 const goal=grid?'가시 격자':'선 교차점'
 const unit=kind==='wc'?'정지 사진 묶음':kind==='ts'?'연속 구간':'경기'
 const line=render=>Object.entries(m).map(([code,item])=>[markReport(code,markMethod[code]),...render(item,code)])
 const a=m.app,b=m.gate
 const med=q=>metres(grid?q.frameError:q.error?.[0])
 let out=cards(stat('대상 사진',num(p.images)+'장',num(p.games)+'개 '+unit+' · '+num(p.usable)+'장에 '+goal),
     stat('앱 · 2m 이내',share(a.hit,p.refs),box(a.hit,p.refs)+'개'),
     stat('추가 보정 · 2m 이내',share(b.hit,p.refs),box(b.hit,p.refs)+'개'),
     stat('5m 초과',box(a.large,b.large),'현재 앱 / 추가 보정 · 개수','warn'))+
    panel('보정 실패까지 넣으면 얼마나 맞나',
      bars(Object.entries(m).map(([k,r])=>[markMethod[k],ratio(r.hit,p.refs),box(r.hit,p.refs)]))+
      table('동일한 사진에서의 지면 위치 비교',['조건','좌표 나온 사진','1m 이내','2m 이내','5m 초과','10m 초과','좌표 없는 점','오차 중앙값'],
      line(r=>[box(r.mapped,p.images),num(r.near),num(r.hit),num(r.large),num(r.far),num(p.refs-r.measured),med(r)]))+
      `<p>전체 ${goal} ${num(p.refs)}개입니다. ${grid?'마지막 열은 지면을 계산할 수 있었던 사진별 오차 중앙값의 중앙값입니다. 소수의 사진에서 같은 경기장 격자를 반복해 측정했습니다.':'마지막 열은 좌표가 있는 교차점만 모아 낸 오차 중앙값입니다. 화면 안에 채점할 교차점이 없는 사진도 보정 수에 포함합니다.'}</p>`+
      note('현재 앱은 사진마다 새로 시작한 표준 모드입니다. 아래 네 방식은 별도 가중치와 새 지면 계산법을 시험합니다. 선수 필터가 있는 앱과 달리 별도 모형은 사진에서 선과 지점을 직접 찾습니다.'),
      '사진과 보정값 사이에는 이전 장면의 기억이 없습니다. 자료마다 서로 다른 대상을 측정합니다.')+
    panel('같은 위치를 다시 판정한 결과',
      table('현재 앱과 일치한 위치와 바뀐 위치',['비교','둘 다 2m 이내','실험만 일치','앱만 일치','둘 다 실패·보류','둘 다 좌표 있음','계산한 점 중 적중'],
      line(r=>[num(r.both),num(r.gain),num(r.lost),num(p.refs-r.both-r.gain-r.lost),num(r.concurrent),countpct(r.hit,r.measured)]))+
      table('사진 단위 중간 오차',['조건','중앙값 2m 이내','중앙값 5m 초과','산출 사진','사진별 중앙값의 중앙값'],line(r=>[
        countpct(r.goodPhoto,p.usable),num(r.badPhoto),box(r.scored,p.usable),metres(r.frameError)])))
 if(grid){
   out+=panel('선수 사이의 간격을 읽는 데 생길 수 있는 오차',
    table('실제 10m와 30m 간격에서의 오차',['조건','10m 중 2m 이내','10m 오차 중앙값','30m 중 2m 이내','30m 오차 중앙값'],
      line(r=>[countpct(r.hit10,r.span10),metres(r.tenError),countpct(r.hit30,r.span30),metres(r.thirtyError)])),
    '두 곳 모두 보이고 지면 좌표를 낼 수 있을 때의 가로·세로 격자 쌍입니다. 이 열에는 보류한 위치가 들어가지 않습니다. 오차는 사진별 중앙값의 중앙값입니다.')
 }else{
   out+=panel('오차가 큰 쪽과 선을 따라 생기는 오차',
    table('전체 위치 오차와 선분 거리',['조건','오차 상위 10% 경계','상위 1% 경계','선 잔차 2m 이내','선 잔차 중앙값'],
    line(r=>[metres(r.error?.[1]),metres(r.error?.[2]),countpct(r.lineHit,r.linePhoto),metres(r.lineError)]))+
    `<p>선에 수직인 거리만으로는 선을 따라 얼마나 밀렸는지 알 수 없습니다. 선 지표는 화면 안 선분 표식에서 선별 중앙값을 구하고 사진마다 다시 중앙값을 냈습니다. 허용 범위를 벗어난 선 ${num(p.rejected)}개는 교차점 계산에서 제외했습니다.</p>`)
   if(slice==='all'&&run.draws){
    out+=panel('경기 차이를 감안한 범위',
      table('경기 단위 복원 추출',['조건','2m 이내 비율 · 95% 구간','앱과 차이','5m 초과 비율 차이','개선 / 비교 가능 경기','악화 경기'],
      line((r,k)=>{
       const s=run.draws[k]
       return [range(s.score.interval,2),markChange(s.gain),markChange(s.risk),box(s.better,s.games),num(s.worse)]
      })),num(d.info.repetitions)+'번 같은 경기를 묶어 다시 뽑았습니다. 평가 사진은 이전 앱 검사에 쓰였고 실험 모델이 사전 학습 중 같은 경기를 보았을 수 있습니다.')
   }
 }
 return out
}
function bindMarks(d,params){
 const pick=$('#mark-group'),layer=$('#mark-slice')
 const show=()=>$('#mark-values').innerHTML=markFitSummary(d,pick.value,layer.value)
 const update=initial=>{
   const names=Object.keys(d.photos[pick.value].categories)
   const which=markPick(initial?params.get('photos'):layer.value,names,'all')
   layer.innerHTML=names.map(k=>`<option value="${esc(k)}">${markSubset[k]}</option>`).join('')
   layer.value=which
   show()
 }
 pick.onchange=()=>update(false)
 layer.onchange=show
 update(true)
}
function markExposure(d,k){
 const notes=d.info.counts[k],a=d.photos[k],q=a.events
 return cards(stat('원경기',num(notes.games),num(notes.n)+'장 · 중복 '+num(notes.repeat)+'장'),
   stat('같은 시각 / 후속 노출',box(notes.same,notes.later),'시간이 뒤집힌 '+num(notes.earlier)+'장 별도'),
   stat('앞뒤 장면 있는 사건',box(notes.paired,notes.events),'같은 시각 1장과 이후 1장 이상'),
   stat('비교 가능한 사건',num(q.app.within.n),'양쪽에 교차점 필요'))+
   panel('같은 사건을 다른 시각에 다시 보여 준 사진',
    table('같은 사건당 평균 비교',['조건','보정 사진 · 앞 / 뒤','앞 2m 이내','뒤 2m 이내','차이 · 후속 − 원시각','앞 5m 초과','뒤 5m 초과'],
    Object.entries(q).map(([name,x])=>[markMethod[name],pct(x.mapped.first)+' / '+pct(x.mapped.later),pct(x.within.first),pct(x.within.later),
        markChange(x.within.change),pct(x.severe.first),pct(x.severe.later)]))+
    `<p>후속 사진 ${num(q.app.subsequent)}장을 사건별로 먼저 평균냈습니다. 좌표를 낼 수 있는지의 분모는 ${num(q.app.events)}건입니다. 2m·5m 지표는 두 시각 모두 교차점이 있는 사건에서 각 사진의 교차점 수로 나눴습니다. 차이에 표시한 범위는 경기 단위 95% 구간입니다.</p>`+
    note('공급자의 사건 시각과 노출 시각을 비교한 간접 구분입니다. 실제 화면에서 리플레이 시작·끝을 찾아낸 값으로 볼 수 없습니다.'),
    '같은 경기·하프·사건 번호·사건 발생 시각에서만 대응합니다.')+
   panel('초기 분류 때문에 빠진 장면',
     table('장면 분류에 따른 보정',['대상','사진','앱이 경기 장면으로 분류','기준점','앱 2m 이내','새 보정 2m 이내','앱 5m 초과','새 보정 5m 초과'],
      ['same','later','earlier','play','other'].filter(key=>a.categories[key]).map(key=>{
         const z=a.categories[key],pop=z.population,b=z.methods
         return [markSubset[key],num(pop.images),num(pop.play),num(pop.refs),countpct(b.app.hit,pop.refs),countpct(b.gate.hit,pop.refs),num(b.app.large),num(b.gate.large)]
       }))+
       note('앞 세 행은 노출 시각별, 뒤 두 행은 앱 상태별입니다. 같은 사진을 두 번 세지 않도록 행들을 모두 더하지 않습니다.')+
       go('camera?view=replays','연속 중계의 리플레이 판독'))
}

function reviewResize(d,kind,role){
 const snapshot=d.resize[kind],z=snapshot.views[role],a=z.data.original,b=z.data.square
 const variants=[['앱 여백',a],['정사각형',b]]
 return cards(stat('표본 경기',num(z.games)+'경기',num(a.photos)+'장 · 교차점 두 곳 이상'),
   stat('10픽셀 이내 · 여백',share(a.ten,a.ref),box(a.ten,a.ref)),
   stat('10픽셀 이내 · 정사각형',share(b.ten,b.ref),box(b.ten,b.ref)),
   stat('10픽셀 이내 변화',markPctPoint(z.ten.change),'정사각형 − 앱 여백'))+
  panel('거리로 바꾸기 전, 모델이 같은 지점을 잡았나',
    table('실제 사진 위의 교차점',['조건','전체 점','신호 강함','위치 범위 안','5px 이내','10px 이내','20px 이내'],
     variants.map(([k,q])=>[k,num(q.ref),num(q.strong),num(q.given),num(q.five),num(q.ten),num(q.twenty)]))+
    `<p>두 방식 모두 10픽셀 이내였던 곳은 ${num(b.bothTen)}개, 여백만 성공한 곳은 ${num(a.ten-b.bothTen)}개, 정사각형만 성공한 곳은 ${num(b.ten-b.bothTen)}개입니다. 경기 단위 차이는 ${markChange(z.ten)}입니다.</p>`+
    note('두 방식 모두 기존 ONNX 모델을 사용합니다. 960×540 사진의 22종 교차점을 앱의 같은 지점에 연결했습니다. 첫 번째 방식은 가로세로 비율을 유지합니다. 두 번째는 640×640으로 늘리고 가로·세로를 따로 되돌립니다.'),
    '각 사진에서 기준점 후보를 원래의 신뢰도 하한과 좌표 범위로 거릅니다.')+
  panel('같은 예측으로 잔디 위 위치를 구하면',
    table('모델 단독의 지면 좌표',['조건','변환한 사진','투영한 점','2m 이내','5m 초과','화면 10px와 지면 2m 동시'],
      variants.map(([k,q])=>[k,box(q.mapped,q.photos),box(q.located,q.ref),countpct(q.hit,q.ref),
        num(q.large),num(q.join)]))+
    `<p>양쪽 모두 2m 이내인 점 ${num(b.bothHit)}개, 정사각형으로 처리할 때의 변화 ${markChange(z.hit)}입니다.</p>`+
    note('선수 크기·경기 장면 필터와 이전 시각의 이력은 제외한 비교입니다. 교차점이 많은 화면이 더 많이 포함됩니다. 기본 화면의 전체 앱 성과와 합치지 않습니다.',true))+
  panel('표본을 고른 방법',
    table('원경기와 시각별 표본 수',['분할','원경기','검사 경기','교차점 조건 충족','같은 시각','후속 노출','사전 점검과 중복'],
      Object.entries(d.resize).map(([k,z])=>{
        const q=z.scope
        return [markSet[k],num(q.games),num(q.included),num(q.eligible),num(q.roles.same),num(q.roles.later),num(q.reused)]
      })),
    '각 경기 안에서 시각 집단별로 JPEG 해시가 가장 앞선 사진 한 장씩 선택했습니다. 초기 32장과 겹치는 사진도 포함했습니다.')
}
function riskCurves(d,k){
 const a=d.tuning,s=a.study.find(q=>q.cut===a.cut),p=a.population
 const t=d.photos[k].confidence
 const names={none:'해 없음',negative:'0 미만',low:'0 ~ 0.5 미만',medium:'0.5 ~ 0.8 미만',high:'0.8 ~ 0.95 미만',top:'0.95 이상'}
 const label=q=>q.cut===-200?'모두 허용':fmt(q.cut/100,2)
 const config=a.training.counts
 return cards(stat('보류 기준',label(s),'검증 사진에서 선택'),
   stat('조정 분할',num(p.images)+'장',num(p.ref)+'개 기준점'),
   stat('조정 · 2m 이내',share(s.hit,p.ref),box(s.hit,p.ref)),
   stat('조정 · 5m 초과',share(s.large,p.ref),box(s.large,p.ref),'warn'))+
   panel('점수가 낮으면 실제로 더 자주 빗나가나',
    table('추가 보정 점수 구간별 실제 오차',['점수','사진','기준점','보류 전 좌표','보류 전 2m 이내','보류 전 5m 초과','선택 후 좌표','선택 후 2m 이내'],
     t.map(q=>[names[q.band],num(q.images),num(q.ref),num(q.located),countpct(q.hit,q.located),
        countpct(q.large,q.located),num(q.retained),countpct(q.correct,q.ref)]))+
     note('점수는 교차점으로 학습한 96개 나무의 표 중 2m 이내 비율에서 5m 초과 비율의 두 배를 뺀 값입니다. 선수별 정확도나 확률로 읽지 마세요.'),
    markSet[k]+' · 원래 보정 해가 없으면 보류 기준을 낮춰도 위치를 만들 수 없습니다.')+
   panel('검증용 경기에서 정한 기준',
     `<p>해가 나온 개발 자료 ${num(config.any)}장 중 주석 교차점도 있는 ${num(config.use)}장을 썼습니다. 후보를 비교하면서 같은 교차점을 여러 번 보므로 나무 학습 건수와 독립 관측 수는 다릅니다. 검증 때는 한 사진에 해를 하나만 남겼습니다.</p>`+
     table('큰 이탈을 두 배로 차감한 선택표',['하한','채택 사진','보류한 점','2m 이내','5m 초과','선택 점수'],
       a.study.map(q=>[q.cut===a.cut?'<strong>'+label(q)+' · 선택</strong>':label(q),num(q.images),num(p.ref-q.measured),num(q.hit),num(q.large),num(q.hit-2*q.large)])),
     '5m 넘게 틀리는 위치 하나에 2m 이내 적중 두 개의 가중치를 둔 실험입니다. 보류한 점은 가중합에 기여하지 않습니다. 정확도 해석에는 실제 건수를 사용하세요.')+
   details('촬영 모형과 자료 출처',
    `<p>${num(d.info.unique)}개 고유 사진과 동일 사진을 다시 쓴 ${num(Object.values(d.info.counts).reduce((b,q)=>b+q.repeat,0))}건입니다. 앱 기준선은 기존 사진 ${num(d.info.baseline.exact)}장에 대한 출력을 그대로 재현했습니다. 먼저 확인한 평가 사진 ${num(d.info.replications.test.images)}장을 이번에도 사용했습니다.</p>`+
    `<p>추가 실험은 Marc Gutiérrez-Pérez와 Antonio Agudo의 PnLCalib 단일 사진 가중치로 표시를 찾은 뒤 별도 풀이를 적용했습니다. 측정 장치는 ${esc(d.info.device.toUpperCase())}, PyTorch ${esc(d.info.framework)}입니다. ${labelSource('https://github.com/mguti97/PnLCalib/releases/tag/v1.0.0','가중치')} · ${labelSource('https://creativecommons.org/licenses/by/4.0/','CC BY 4.0')}</p>`)
}
function photoGroundPanels(add,d,params){
 const available=markStudyKinds(d)
 const chosen=markPick(params.get('split'),available,'test')
 const toolbar=(content,id)=>`<div class="toolbar">${content}</div><div class="stack" id="${id}"></div>`
 add('marks','사진별 지면 오차',toolbar(markSplit('mark-group',available,chosen)+select('mark-slice','사진 범위',[['all','모든 사진']],'all'),'mark-values')+
  sourceFoot('SoccerNet Calibration · PnLCalib · WorldCup 2014 · TS-WorldCup'),()=>bindMarks(d,params))
 const groups=markStudyKinds(d,a=>a.events)
 const simple=(view,name,kinds,fn)=>{
   const id='mark-'+view
   add(view,name,toolbar(markSplit(id,kinds,markPick(chosen,kinds,'test')),id+'-table'),()=>{
      const sel=$('#'+id)
      const render=()=>$('#'+id+'-table').innerHTML=fn(d,sel.value)
      sel.onchange=render
      render()
   })
 }
 if(groups.length)simple('exposure','원시각과 후속 화면',groups,markExposure)
 simple('risk','위치 보류 기준',available,riskCurves)
 const resize=Object.keys(markSet).filter(k=>d.resize[k])
 add('resize','입력 비율 실험',toolbar(markSplit('aspect-data',resize,markPick(chosen,resize,'test'))+
   select('aspect-role','노출 구분',markOptions(['all','same','later'],markSubset),'all'),'aspect-table'),()=>{
    const s=$('#aspect-data'),role=$('#aspect-role')
    const render=()=>$('#aspect-table').innerHTML=reviewResize(d,s.value,role.value)
    s.onchange=role.onchange=render
    render()
   })
}

