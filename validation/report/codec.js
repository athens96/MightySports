// Three inputs to one detector. Source replays and paired tests have distinct denominators.
const qCodec={0:'원본 파일',91:'JPEG 91',95:'JPEG 95'}
const qClip=k=>'R'+String(k).padStart(3,'0')
const qDelta=d=>(d>0?'+':'')+fmt(d*100,2)+'%p'
const qRate=(r,rad='tp')=>ratio(2*r[rad],r.pred+r.ref)

function inputCodecPage(){
  return `<div class="toolbar">
   ${select('codec-subject','영상',[],'all',true)}
   ${select('codec-quality','강조할 입력',Object.entries(qCodec),'91')}
   <a id="codec-route" class="action" href="#tennis?view=codec">선택한 조건 링크</a>
  </div><div id="codec-report" class="stack"></div>`
}

function inputCodecMetrics(rows,current){
 const r=rows.find(a=>a.quality===current)
 const baseline=rows.find(a=>!a.quality)
 const rate=qRate(r)
 const old=qRate(baseline)
 return cards(stat('공 중심 F1',pct(rate,2),qCodec[current]+' · '+(rate===null||old===null?'원본과 비교 불가':qDelta(rate-old))),
     stat('공 위치 일치',box(r.tp,r.ref),'보이는 공 · 중심 12px 이내'),
     stat('후보만 일치',num(r.offered-r.tp)+'회','후보는 가까웠지만 최종 선택이 다름','warn'),
     stat('맞는 후보가 없음',num(r.ref-r.offered)+'회','화면에 보인다고 표시된 공 중'))+
    panel('같은 시각에 공 후보가 있었나',
        performance('세 입력의 점수',rows.map(a=>[qCodec[a.quality],{...a,
         precision:ratio(a.tp,a.pred),recall:ratio(a.tp,a.ref),f1:qRate(a)}]),2)+
        table('후보와 선택',['입력','전용 검출','움직임','둘 다','전체 후보 중 일치','최종 일치','후보만 일치','가려진 때 출력'],
          rows.map(a=>[qCodec[a.quality],num(a.net),num(a.motion),num(a.both),num(a.offered),num(a.tp),num(a.offered-a.tp),box(a.spurious,a.off)]))+
        note('기준이 있는 화면만 채점합니다. 전용 검출이나 움직임 후보가 정답 근처에 있어도 앱은 그 위치를 모릅니다. 후보가 맞은 수는 사후에 확인한 상한입니다.')+
        details('6px와 24px, 놓친 원인',
          table('표식 범위 변화',['입력','6px 이내','12px 이내','24px 이내','12px 초과','미표시','공이 보임','표식 전체'],
                rows.map(a=>[qCodec[a.quality],num(a.tight),num(a.tp),num(a.wide),num(a.far),num(a.missed),num(a.ref),num(a.labels)]))),
        '같은 자동 모드로 모든 프레임을 순서대로 읽었습니다. 원본과 재압축 입력은 서로 다른 세션입니다.')
}

function inputContinuity(rows,comp){
 return panel('원본과 달라진 시점',
   table('공이 보이는 시점만',['원본과 비교','둘 다 일치','원본만 일치','압축본도 후보에 있음','압축본만 일치','원본도 후보에 있음','둘 다 누락'],
        comp.map(c=>[qCodec[c.quality],num(c.joint),num(c.first),box(c.secondOffer,c.first),num(c.second),box(c.firstOffer,c.second),num(c.neither)]))+
   `<p>한 쪽만 정답일 때 다른 쪽도 올바른 후보를 갖고 있었다면 후보를 선택하는 과정에서 차이가 났습니다.</p>`+
   table('전체 프레임의 표시 일관성',['원본과 비교','12px 이내','12px 초과','원본만 표시','압축본만 표시','모두 안 보임','분석 상태 다름','전체'],
        comp.map(c=>[qCodec[c.quality],num(c.together),num(c.apart),num(c.left),num(c.right),num(c.absent),num(c.status),num(c.frames)]))+
   table('표시와 재표시 사이의 공백',['입력','표시 / 프레임','한 장','두 장','세 장 이상','추가 압축량'],
        rows.map(c=>[qCodec[c.quality],box(c.display,c.frames),num(c.gap1),num(c.gap2),num(c.longer),c.quality?fmt(c.payload/1e6,2)+' MB':'—']))+
   note('아래 두 표는 기준 좌표가 없는 프레임도 포함합니다. 표시 공백은 양쪽에 공 표시가 있는 구간만 셉니다. 시야 밖이나 가림도 있어 공백 전부를 오류로 셀 수는 없습니다. 추가 압축량은 각 화면의 JPEG 크기를 더한 값입니다.'),
   '첫 표는 제공자가 공을 확인한 시각만 다룹니다. 원본에서도 공을 놓칠 수 있습니다.')
}

function inputCodecChanges(d){
 return panel('입력을 바꾸면 F1이 얼마나 달라지나',
   table('시험 클립을 함께 뽑은 차이',['비교 대상','원본 대비','재표집 95% 구간','한 편씩 제외한 최소','최대'],
     d.changes.map(v=>[qCodec[v.quality],qDelta(v.change),qDelta(v.low)+' ~ '+qDelta(v.high),
       qDelta(v.omitMin)+' · '+qClip(v.minWithout)+' 제외',qDelta(v.omitMax)+' · '+qClip(v.maxWithout)+' 제외']))+
   `<p>같은 22개 영상을 세 조건으로 묶어 1만 번 다시 뽑았습니다. 주 비교는 JPEG 91입니다. 각 영상이 서로 다른 경기라는 보장이 없으며 재표집 구간은 표본의 차이를 살피는 참고용입니다.</p>`+
   note('화면 전송에 쓰는 요청값을 빌려 OpenCV에서 재압축했습니다. 실제 브라우저 전송과 인코더, 네트워크, 정밀 모드의 성능은 이 표로 평가할 수 없습니다.',true),
   '원본을 기준으로 감소하면 음수입니다. 시작 전에 원본의 결과를 확인한 탐색 실험입니다.')
}

function inputCodecTwins(cross,current){
 const only=cross.filter(v=>v.quality===current)
 const left=only[0]
 const n=left.first+left.second
 return panel('비슷한 두 영상의 기준을 바꾸면',
    cards(stat('R241만 일치',num(left.first)+'회',qCodec[current]+' · R241 기준'),
          stat('R378만 일치',num(left.second)+'회',qCodec[current]+' · R241 기준'),
          stat('다른 쪽 후보에 존재',box(left.firstOffer+left.secondOffer,n),'한쪽만 일치한 시점 중'),
          stat('한쪽에만 표시',box(left.left+left.right,left.frames),'표식 없는 시점도 포함'))+
    table('두 클립에 같은 기준 적용',['입력','기준 좌표','R241 일치','R378 일치','양쪽 일치','한쪽만 일치','다른 쪽 후보에도 있음'],
      cross.map(r=>[qCodec[r.quality],qClip(r.source),box(r.joint+r.first,r.reference),box(r.joint+r.second,r.reference),num(r.joint),num(r.first+r.second),num(r.firstOffer+r.secondOffer)]))+
    `<p>두 영상에 같은 프레임 번호의 좌표를 적용했습니다. 원본의 차이가 공 표식의 위치를 바꾸면 사라지는지 살펴봅니다. ${go('tennis?view=overlap&first=train&second=train','짝을 찾은 방법')}</p>`,
    '학습 분할에서 사진과 움직임이 비슷했던 R241과 R378입니다. 시험 22개 집계에서 제외했습니다.')
}

function attachCodec(d,params){
 const clip=$('#codec-subject'),quality=$('#codec-quality'),target=$('#codec-report')
 clip.add(new Option('시험 22개 전체','all'))
 for(const a of d.scores.filter(r=>!r.quality).sort((x,y)=>x.clip-y.clip)){
   const label=(a.scope==='test'?'시험 · ':'추가 비교 · ')+qClip(a.clip)+' · '+num(a.frames)+'장'
   clip.add(new Option(label,String(a.clip)))
 }
 if([...clip.options].some(o=>o.value===params.get('clip')))clip.value=params.get('clip')
 if(Object.hasOwn(qCodec,params.get('quality')))quality.value=params.get('quality')
 function draw(){
   const key=clip.value
   const q=+quality.value
   const all=key==='all'
   const subset=data=>data.filter(r=>r.clip===+key)
   const source=all?d.modes:subset(d.scores)
   const compared=all?d.pairs:subset(d.comparisons)
   const history=all?d.scores.filter(r=>r.scope==='test'&&!r.quality).map(r=>d.history[r.clip]):[d.history[key]]
   const label=all?'시험 22개':(source[0].scope==='test'?'시험 영상 ':'학습 분할에서 별도 비교한 영상 ')+qClip(key)
   const diff=sum(history,'different')
   const parity=history.filter(h=>h.status).length
   target.innerHTML=`<h3>${label} · ${qCodec[q]}</h3>`+
     (all?'':note('한 편만 선택했습니다. 원래 시험과 추가 비교용 클립의 결과를 합산하지 않습니다.'))+
     inputCodecMetrics(source,q)+inputContinuity(source,compared)+
     `<p>같은 원본을 다시 분석한 ${num(sum(history,'frames'))}개 프레임 중 공 출력이 이전 검증과 달랐던 수는 ${num(diff)}개였습니다. 분석 상태별 횟수는 ${num(parity)}개 영상에서 같았습니다.</p>`+
     (all?inputCodecChanges(d):'')+inputCodecTwins(d.cross,q)
   $('#codec-route').setAttribute('href','#tennis?view=codec&'+new URLSearchParams({quality:q,clip:key}))
 }
 clip.onchange=quality.onchange=draw
 draw()
}

