const cellNames={app:'앱 기본 6Hz',whole:'같은 검출기 전체 화면',cells:'같은 검출기 분할 화면',
  seeds:'분류 전 모든 후보',static:'현장 학습 · 색과 윤곽',motion:'현장 학습 · 움직임 포함'}
const detectorModes=['app','whole','cells','seeds','static','motion']
const sceneSubsets=[['test','시험 분할'],['val','검증 분할']]
const cameraSelector=(name)=>`<div class="line">${select(name+'-split','평가 범위',sceneSubsets,'test')}
    ${select(name+'-camera','카메라',Object.entries(viewLabels),'top_view')}</div>`

function cellBoard(d){
  return panel('먼 거리에서 놓친 선수와 공',
    note('각 영상에서 같은 30장만 골라 조건을 맞췄습니다. 앱 기본 모드에는 앞선 6Hz 추적 기록이 있습니다. 나머지 조건은 화면 검출까지만 비교합니다. 현장 학습 모델에는 촬영 장비와 유니폼에 대한 사전 정보가 있습니다.',true)+
    cameraSelector('cells')+
    '<div id="cells-out" class="stack" aria-live="polite"></div>'+
    details('조건별로 어떤 차이가 있나',
      `<p>앱 기본 모드는 실제 연속 분석에서 0.5초부터 1초 간격으로 뽑았습니다. 전체·분할 입력은 앱의 같은 신경망을 쓰고 추적과 소유 판정에 들어가기 전 결과를 비교했습니다. 분할은 드론 4×3, 광각 7×1입니다. 조각이 겹치는 곳은 중심 기준으로 한 곳에만 배정합니다.</p>
      <p>현장 학습은 카메라별로 처음 3분의 선수 상자로 분류와 상자 보정을 학습하고 이후 90초에서 기준값을 정했습니다. 훈련 후에는 위치나 임계값을 다시 조정하지 않았습니다. 투입하는 후보는 동일하며 움직임은 직전 약 1/6초 전 화면과의 차이입니다. 후보 자체의 일치는 상자 보정 전 최대치이므로 분류 후보다 작을 수 있습니다.</p>
      <p>한 선수에 한 상자만 일대일로 연결합니다. 첫 번째 기준은 두 상자가 겹치는 면적을 합집합 면적으로 나눈 값인 IoU가 0.5 이상인 경우입니다. 두 번째 기준은 중심 간 거리가 주석 대각선의 절반 이내인 경우입니다. 같은 선수를 계속 추적하는 능력이나 실제 패스는 따로 검증해야 합니다.</p>`)+
    go('camera?view=aerial','실제 연속 분석 전체 보기'),
    'SoccerTrack v1 · 두 카메라의 시간 구간 비교 · 시험 19개 및 검증 19개 · 1,140시점')
}

function bindCells(d){
  function draw(){
    const split=$('#cells-split').value,cam=$('#cells-camera').value
    const q=d.groups[split][cam],s=q.scores
    const fits=d.fits[cam]
    const sample=d.clips.filter(c=>c.camera===cam&&c.split===split)
    const players=detectorModes.map(k=>[cellNames[k],s[k].player])
    const balls=detectorModes.slice(0,3).map(k=>{
      const r=s[k],b=r.ball
      return [cellNames[k],num(b.ref),num(b.pred),num(b.tp),pct(b.recall),num(r.within12),
              num(r.any),num(r.candidates),num(r.unmarked)]
    })
    const trials=Object.entries(fits.models).map(([k,r])=>[
      cellNames[k],fmt(r.cutoff,3),box(r.tp,r.ref),pct(r.f1),box(s[k].player.tp,s[k].player.ref),pct(s[k].player.f1)])
    const cross=q.pairs.map(o=>[cellNames[o.first],cellNames[o.second],num(o.player.both),num(o.player.first),
      num(o.player.second),num(o.more),num(o.fewer),num(o.tied)])
    $('#cells-out').innerHTML=cards(
      stat('공통 평가 화면',num(s.app.samples)+'장',num(q.clips)+'개 파일 · '+num(s.app.player.ref)+'개 선수 상자'),
      stat('앱에서 찾은 선수',box(s.app.player.tp,s.app.player.ref),'IoU 0.5 · '+pct(s.app.player.recall,2)),
      stat('분할 검출 재현율',pct(s.cells.player.recall),'분할 검출 정밀도 '+pct(s.cells.player.precision)),
      stat('현장 학습 재현율',pct(s.motion.player.recall),'움직임 포함 · 정밀도 '+pct(s.motion.player.precision)))+
    '<h3>선수와 공은 따로 확인해야 합니다</h3>'+
    performance('검출 방식별 선수 상자 일치',players,2)+
    table('검출 방식별 공 중심 일치',['처리','공 표시','표시 중 출력','1순위 일치','재현율','중심 12px','후보 중 일치','전체 후보','표시 없을 때 출력'],balls)+
    `<p>공 중심이 원본의 공 상자 안에 있으면 일치로 판정합니다. 12px 기준과 후보 전체의 상한은 별도 판정입니다. 공이 표시되지 않은 장면은 주 비교에서 제외했습니다. 현장 학습은 선수 검출용입니다.</p>`+
    details('같은 선수를 두 방식에서 찾았나',
      table('선수별 검출 이동',['왼쪽','오른쪽','공통','왼쪽만','오른쪽만','증가 영상','감소 영상','같은 영상'],cross)+
      performance('선수 중심 거리 기준',detectorModes.map(k=>[cellNames[k],s[k].half]),2)+
      `<p>왼쪽부터 순서대로 두 방식을 대조했습니다. 영상별 증감은 같은 기준 상자에서 적중한 수를 비교합니다. 중심 거리 표는 같은 검출에 다른 허용 범위를 적용했습니다.</p>`)+
    details('훈련과 평가를 분리한 결과',
      table('고정 모델의 기준 선택과 평가',['현장 학습','기준값','선택 구간 일치','선택 구간 F1','평가 일치','평가 F1'],trials)+
      `<p>학습에서 얻은 후보 중 양성 ${num(fits.positive)}개, 음성 ${num(fits.negative)}개, 애매해서 보류한 상자 ${num(fits.held)}개입니다. 같은 경기의 다른 시점이라서 새 구단과 유니폼에서도 같은 성능이 나올지는 알 수 없습니다.</p>`)+
    details('영상별로 일치한 선수 수',table('파일 단위 검출 수',['파일','주석',...detectorModes.map(k=>cellNames[k])],
      sample.map(v=>[esc(v.key),num(v.scores.app.player.ref),...detectorModes.map(k=>num(v.scores[k].player.tp))])))
  }
  for(const k of ['split','camera'])$('#cells-'+k).addEventListener('change',draw)
  draw()
}


const teamLabModes={
  motion_vote:'움직임 포함 · 팀 다수결',static_vote:'색과 윤곽 · 팀 다수결',
  motion_strong:'움직임 포함 · 팀 75% 이상',static_strong:'색과 윤곽 · 팀 75% 이상'
}
const spaceAxes={width:'좌우 폭',length:'전후 길이',center:'중심 위치'}

function widthPanel(d){
  return panel('팀 폭과 간격은 얼마나 믿을 수 있나',
    note('현장 학습 검출에 별도 팀 분류기를 붙인 실험입니다. 선택한 카메라의 처음 3분에서 같은 유니폼을 학습했습니다. 선수 관측이 부족한 시점은 비워 뒀습니다. 앱의 실시간 출력과 구분해 보세요.',true)+
    cameraSelector('width')+
    `<div class="line">${select('width-mode','실험 조건',Object.entries(teamLabModes),'motion_vote',true)}</div>
     <div class="stack" id="width-metrics" aria-live="polite"></div>`+
    details('판정 기준과 한계',
      `<p>팀별 기준 선수가 11명 모두 있는 순간 중 한 팀을 7명 이상 검출한 경우에 폭과 간격을 계산합니다. 골키퍼도 포함합니다. 한 팀에 12명 이상이 잘못 배정된 순간도 제외하지 않습니다. 같은 경기의 기준 위치와 비교하는 수치이며 전략이 성공했는지 알려주는 정답은 없습니다.</p>
      <p>드론에서는 검출 상자 중심, 광각에서는 아래쪽 중앙을 공급자의 65개 기준점으로 평면에 옮겼습니다. 같은 변환을 적용한 영상 주석이 기준입니다. 절대 거리 오차를 별도 센서로 측정한 값과는 다릅니다. 위치 일치는 2m 이내의 일대일 대응입니다. 팀을 고려해 다시 짝지은 결과와 팀을 무시하고 먼저 짝지은 결과를 구분합니다.</p>
      <p>폭은 좌우로 가장 멀리 떨어진 두 선수의 y좌표 차이, 길이는 전후 x좌표 차이입니다. 중심은 팀원 위치의 평균입니다. 처음 3분 중앙값을 유지하는 대조군도 추정 가능했던 같은 시각에만 오차를 계산했습니다. 한 카메라에서 여러 파일을 나눴습니다. 카메라 간 시간 중복이 있어 서로 다른 경기 수로 볼 수 없습니다.</p>`)+
    go('camera?view=satellite','위치 센서와의 거리 비교'),
    'SoccerTrack v1 · 영상 입력 → 검출 → 팀 구분 → 전술판의 거리 지표')+
    panel('30초 단위로 변화 확인',
      `<div class="line">
        ${select('width-clip','원본 영상',d.clips.map(q=>[q.key,q.key]),'',true)}
        ${select('width-side','팀',[['0','0번 팀'],['1','1번 팀']],'0')}
        ${select('width-axis','지표',[['1','좌우 폭'],['2','전후 길이']],'1')}
       </div>
       <div id="width-plot" class="stack"></div>`,
      '청록은 영상 주석, 주황은 추정값입니다. 인원이 부족한 구간을 선으로 연결하지 않았습니다.')
}

function widthGraph(values,axis){
  const top=Math.max(10,Math.ceil(Math.max(...values.flat().filter(Number.isFinite))/10)*10)
  const x=i=>50+i*24,y=v=>201-v*174/top
  const traces=['#149888','#df8026'].map((color,k)=>{
    let previous=null
    return values.map(([a,b],i)=>{
      const v=k?b:a
      if(!Number.isFinite(v)){previous=null;return ''}
      const p=[x(i),y(v)]
      const link=previous?`<line x1="${previous[0]}" y1="${previous[1]}" x2="${p[0]}" y2="${p[1]}" stroke="${color}" stroke-width="2.4"/>`:''
      previous=p
      return link+`<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="${color}"><title>${k?'추정':'주석'} ${i+.5}초 ${metricM(v)}</title></circle>`
    }).join('')
  }).join('')
  const tick=[0,.5,1].map(r=>`<line x1="42" x2="754" y1="${y(top*r)}" y2="${y(top*r)}" stroke="currentColor" opacity=".16"/>
    <text x="36" y="${y(top*r)+5}" text-anchor="end" fill="currentColor" font-size="12">${num(top*r)}m</text>`).join('')
  const time=[0,5,10,15,20,25,29].map(i=>`<text x="${x(i)}" y="225" text-anchor="middle" font-size="13" fill="currentColor">${i+.5}초</text>`).join('')
  return `<svg role="img" aria-label="30초 동안의 ${axis===1?'팀 폭':'전후 길이'} 기준과 추정값. 아래 표에서 같은 시각의 수치를 확인할 수 있습니다." viewBox="0 0 780 234" width="100%">${tick}${time}${traces}</svg>`
}

function bindWidth(d){
  const mode=()=>$('#width-mode').value
  const clip=$('#width-clip')
  function graph(){
    const item=d.clips.find(q=>q.key===clip.value)
    const side=Number($('#width-side').value),axis=Number($('#width-axis').value)
    const raw=item.curves[mode()]
    const values=raw.map(r=>[r[side]?.[axis]??null,r[side+2]?.[axis]??null])
    const rows=values.map(([q,v],i)=>[fmt(i+.5,1)+'초',num(raw[i][side+2]?.[0]),metricM(q),metricM(v),
       q!=null&&v!=null?metricM(v-q):'—'])
    const n=values.filter(([a,b])=>a!=null&&b!=null).length
    $('#width-plot').innerHTML=`<p>${esc(item.key)} · 30시점 중 ${num(n)}시점에서 비교 가능</p>`+
       widthGraph(values,axis)+details('모든 시점의 수치 보기',table('시점별 폭 또는 전후 길이',['시각','산출 인원','기준','추정','추정 − 기준'],rows))
  }
  function draw(){
    const split=$('#width-split').value,cam=$('#width-camera').value
    const group=d.groups[split][cam],q=group.scores[mode()],t=q.changes
    const cases=d.clips.filter(q=>q.split===split&&q.camera===cam)
    const prev=clip.value
    for(const el of clip.options)el.hidden=el.disabled=!cases.some(c=>c.key===el.value)
    clip.value=cases.some(c=>c.key===prev)?prev:cases[0].key
    const err=Object.keys(spaceAxes).map(k=>{
      const u=q.errors.actual[k]
      return [spaceAxes[k],metricM(u.median),metricM(u.mae),metricM(u.p90),k==='center'?'—':metricM(u.bias),
        box(u.ok,u.n),metricM(q.errors.prior[k].mae)]
    })
    const across=Object.entries(teamLabModes).map(([k,label])=>{
      const s=group.scores[k]
      return [label,pct(s.joint.precision),pct(s.joint.recall),box(s.measured,s.eligible),metricM(s.errors.actual.width.mae),
        metricM(s.errors.actual.length.mae),box(s.changes.hit,s.changes.usable),num(s.changes.n)]
    })
    const prior=group.prior.map((r,i)=>[i+'번',num(d.training[cam][i]),num(r.samples),metricM(r.width),metricM(r.length)])
    $('#width-metrics').innerHTML=cards(
      stat('팀과 위치 동시 일치',box(q.joint.tp,q.joint.ref),'2m 이내 · 정밀도 '+pct(q.joint.precision)),
      stat('팀별 측정 가능',box(q.measured,q.eligible),share(q.measured,q.eligible)+' · 기준에 11명인 시점'),
      stat('폭 오차 중앙값',metricM(q.errors.actual.width.median),'5m 이내 '+share(q.errors.actual.width.ok,q.measured)),
      stat('5초 변화 방향 일치',box(t.hit,t.usable),'5m 이상 변한 '+num(t.n)+'건 중 '+num(t.n-t.usable)+'건 산출 불가'))+
    table('영상에서 추정한 전술 지표의 거리 오차',['기준','중앙값','평균','90백분위','평균 편차','5m 이내','초반 값 유지 · 평균'],err)+
    `<p>중앙값·평균·90백분위는 절대 오차입니다. 평균 편차가 음수이면 실제보다 좁거나 짧게 그렸습니다. 원본 ${num(group.n)}개에서 양 팀 합계 ${num(q.allSides)}시점 중 기준 인원 부족 ${num(q.allSides-q.eligible)}건, 추정 인원 부족 ${num(q.eligible-q.measured)}건입니다. 산출 건 중 11명으로 센 경우는 ${num(q.eleven)}건, 12명 이상은 ${num(q.extra)}건입니다.</p>`+
    table('같은 팀 분류 기준과 움직임 추가 여부',['처리','팀·위치 정밀도','팀·위치 재현율','측정 가능','평균 폭 오차','평균 길이 오차','방향 일치 / 측정','방향 전체'],across)+
    `<p>폭이 5초 동안 5m 이상 바뀐 쌍을 모두 세고 양 끝을 측정한 경우에만 방향을 비교했습니다. 추정 폭이 그대로면 불일치로 처리합니다. 같은 영상에서 서로 겹치는 5초 구간입니다.</p>`+
    details('팀과 위치를 나눠서 확인',
      performance('팀 표지 적용 전후 2m 기준',[['위치만',q.location],['위치와 팀',q.joint]])+
      `<p>팀을 무시하고 위치로 먼저 연결한 ${num(q.link.placed)}명 중 ${num(q.link.placedTagged)}명에게 팀을 붙였습니다. 이 중 ${num(q.link.labelled)}명(${share(q.link.labelled,q.link.placedTagged)})의 팀이 맞았습니다. 같은 팀과 위치를 함께 판정할 때만 팀까지 사용해 다시 짝을 고릅니다.</p>`+
      table('초반 구간 분류와 위치 기준',['팀','분류 학습 후보','11명 기준 시점','폭 중앙값','길이 중앙값'],prior))
    graph()
  }
  for(const k of ['split','camera','mode'])$('#width-'+k).addEventListener('change',draw)
  for(const k of ['clip','side','axis'])$('#width-'+k).addEventListener('change',graph)
  draw()
}

