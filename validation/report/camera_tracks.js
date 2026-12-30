const trackChecks={previous:'직전 위치',motion:'속도 추적',stable:'팀 안정화',forecast:'짧은 공백 예측'}
function athletePanel(d){
  return panel('전술판에서 한 선수를 계속 따라갈 수 있을까',
    note('카메라별 첫 구간에서 학습한 검출기와 별도 실험용 추적기입니다. 카메라·분할별 첫 파일을 재생합니다. 숫자는 임시 추적 번호입니다. 원본 주석은 재생 위치를 보정하는 데 쓰지 않았습니다.',true)+
    cameraSelector('athlete')+
    `<div class="toolbar">
       ${select('athlete-mode','추적 방식',Object.entries(trackChecks),'stable',true)}
       ${select('athlete-seconds','연속 구간',[['5','5초'],['2','2초'],['1','1초']],'5')}
       ${select('athlete-rate','재생 속도',[['1','1배속'],['.5','0.5배속'],['2','2배속']],'1')}
     </div>
     <div class="pitch" id="athlete-field"></div>
     <div class="legend">
       <span><i class="dot home"></i>0번 팀</span><span><i class="dot away"></i>1번 팀</span>
       <span><i class="dot imputed"></i>추정 위치</span><span>붉은 테두리 · 2m 이내 같은 팀 연결 실패</span>
     </div>
     <div class="ticker"><button class="primary" id="run" aria-pressed="false">재생</button>
       <input aria-label="영상 분석 위치" type="range" id="athlete-index" min="0" max="179" value="60">
       <output id="athlete-time" for="athlete-index"></output></div>
     <div class="controls">
       <button id="athlete-before">이전 장</button><button id="athlete-after">다음 장</button>
       <button id="athlete-fail">다음 불일치</button>
       <label><input type="checkbox" id="athlete-path" checked>직전 1초 경로</label>
     </div>
     <p id="athlete-frame"></p><div id="athlete-space"></div>`,
     '초당 6회 분석한 위치를 표시합니다. 경로는 같은 번호가 직전 입력까지 이어지는 동안만 그립니다.')+
    panel('같은 시점에서 비교한 추적·전술 지표',
     '<div id="athlete-summary" class="stack"></div>'+
     details('각 단계에서 무엇이 달라지나',
      `<p>첫 두 방식은 매 장 같은 위치와 같은 팀을 출력합니다. 직전 위치와 2.4m 이내인 선수를 잇거나, 이전 속도와 유니폼 분류 점수로 최대 0.7초까지 번호를 잇습니다. 팀 안정화에서는 두 번 이상 관측한 번호에 누적 득표로 팀을 붙이고 한 팀을 11명으로 제한합니다. 짧은 공백 예측은 세 차례 이상 본 선수를 마지막 속도에 따라 0.36초 이내로 한정해 표시합니다. 실제로 다시 찾은 위치와 예측을 구분해서 채점했습니다.</p>
      <p>영상 주석과 같은 평면에 옮겨 같은 팀끼리 2m 이내에서 일대일로 대응합니다. 위치와 팀이 맞는 관측 중 한 파일의 추적 번호를 한 기준 선수에게만 붙일 때 가능한 최대 일치로 번호 F1을 계산합니다. 일반 중계에서 선수 상자로 채점한 IDF1과는 기준이 다릅니다.</p>
      <p>각 구간은 첫 장과 마지막 장을 포함합니다. 연속 5초는 31번의 입력입니다. 실제 선수 위치가 전부 있는 구간 중 양 끝에서 위치와 팀이 맞는 경우, 양 끝에서 번호까지 유지한 경우, 사이의 모든 입력에서 끊기지 않은 경우를 구분합니다. 서로 겹치는 구간을 독립적인 사례로 해석할 수 없습니다.</p>`)+
      go('camera?view=width','1초 간격 팀 폭 분석 보기'),
     '영상과 선수의 기준 자료는 같고, 파일이 바뀔 때마다 새로 분석했습니다. 자동 압박이나 감독 의도의 판정과는 구분해 주세요.')
}

function athleteDrawing(seq,j,history){
  const traces=[],points=[]
  for(const [id,side,x,y,extra,hit]of seq[j].people){
    const label=side<0?'팀 미상':side+'번 팀',color=side<0?'#c4c8ce':side===0?colors.H:colors.A
    const border=hit?extra?color:'#103831':'#ff565d'
    if(history){
      const path=[[x,y]]
      for(let k=j-1;k>=Math.max(0,j-6);k--){
        const r=seq[k].people.find(q=>q[0]===id)
        if(!r)break
        path.push([r[2],r[3]])
      }
      if(path.length>1)traces.push(`<polyline data-trail="${id}" points="${path.map(v=>v.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width=".44" opacity=".72"/>`)
    }
    points.push(`<g data-athlete="${id}" transform="translate(${x} ${y})">
      <title>${label} · 추적 ${id} · ${extra?'추정':'관측'} · ${hit?'일치':'미연결'}</title>
      <circle r="1.71" stroke-width="${hit?.25:.55}" stroke="${border}" fill="${extra?'#103831':color}" ${extra?'stroke-dasharray=".9 .45"':''}/>
      <text y=".11" font-size="${id<100?1.94:1.49}" fill="${extra?color:'#0b302d'}">${id}</text></g>`)
  }
  return `<svg viewBox="-4 -4 113 76" role="img" aria-label="선수 위치와 추적 번호 총 ${points.length}명">${lines}${traces.join('')}${points.join('')}</svg>`
}

function athleteSummary(g,mode,h){
  const q=g.scores[mode],c=q.counts,w=q.intervals[h]
  const row=Object.entries(g.scores)
  const tracking=row.map(([k,v])=>{
    const x=v.intervals[h]
    return [trackChecks[k],num(v.counts.tracks),pct(v.point.f1),pct(v.identity.f1),box(v.counts.switch,v.counts.neighbors),
       num(x.eligible),num(x.ends),num(x.same),num(x.full),share(x.full,x.eligible)]
  })
  const shape=row.map(([k,v])=>[trackChecks[k],box(v.available,v.eligible),num(v.excess),metricM(v.all.width.mae),
      metricM(v.all.length.mae),num(v.common),metricM(v.paired.width.mae),metricM(v.paired.length.mae),
      metricM(v.paired.center.mae),box(v.change.hit,v.change.usable),num(v.change.n)])
  const changes=g.pairs.filter(r=>r.seconds===h).map(r=>[
    trackChecks[r.a],trackChecks[r.b],num(r.both),num(r.first),num(r.second),num(r.more),num(r.fewer),num(r.tied)])
  return cards(stat('위치와 팀 일치',box(c.tp,c.ref),num(c.pred)+'개 출력 · 팀 미상 '+num(c.unknown)+'개'),
    stat('번호 유지 F1',pct(q.identity.f1),'파일별 번호 일치 '+num(c.id)+'개'),
    stat(h+'초 내내 연결',share(w.full,w.eligible),box(w.full,w.eligible)+'구간'),
    stat('공백 예측 중 일치',c.projected?box(c.projectedHits,c.projected):'예측 없음','예측한 시점에서 위치·팀을 채점'))+
    table('같은 팀 위치와 신원 일치',['추적','번호 수','위치·팀 F1','번호 F1','번호 변경 / 인접 연결','전체 구간','양 끝','양 끝 번호','끊김 없음','유지율'],tracking)+
    `<p>파일 ${num(g.clips)}개, 총 ${num(q.n)}시점입니다. 번호 변경은 바로 이웃한 두 시점에서 모두 팀과 위치가 맞았지만 번호가 달라진 경우입니다. 추적 번호 수에는 짧은 오검출도 들어갑니다.</p>`+
    '<h3>모든 방식에서 측정한 같은 장면의 평균 오차</h3>'+
    table('팀 폭과 길이의 절대 오차',['추적','측정 가능','11명 초과','폭 오차','길이 오차','공통 시점','공통 폭 오차','공통 길이 오차','공통 중심 오차','5초 폭 방향 / 측정','방향 전체'],shape)+
    `<p>한 팀의 기준 11명이 모두 있고 7명 이상을 추정한 시점에만 계산합니다. 공통 시점은 네 방식 모두 계산할 수 있었던 경우입니다. 방향은 실제 폭이 5초에 5m 이상 바뀐 경우만 판정했습니다.</p>`+
    details(h+'초 동안 연속으로 추적한 구간의 증감',
        table('방식별 공통 성공과 단독 성공',['왼쪽','오른쪽','공통','왼쪽만','오른쪽만','증가 영상','감소 영상','같은 영상'],changes))
}

function bindAthletes(d){
  const line=$('#athlete-index')
  const mode=()=>$('#athlete-mode').value
  const group=()=>d.groups[$('#athlete-split').value][$('#athlete-camera').value]
  const series=()=>group().sample.modes[mode()]
  const button=$('#run')
  function draw(n,stop=true){
    if(stop)pause()
    const j=Math.max(0,Math.min(179,n))
    line.value=j
    const sample=group().sample
    const seq=series(),r=seq[j],pts=sample.pts[j]/1e6
    $('#athlete-field').innerHTML=athleteDrawing(seq,j,$('#athlete-path').checked)
    $('#athlete-time').textContent=fmt(pts,2)+'초'
    const count=sum(r.people,5)
    $('#athlete-frame').textContent=sample.key+' · '+num(j+1)+' / 180 · '+num(r.people.length)+'명 표시 · '+num(count)+'명 위치와 팀 일치 · '+num(sum(r.people,4))+'명 예측'
    $('#athlete-space').innerHTML=table('재생 시점 팀 오차',['팀','표시 인원','폭 편차','길이 편차','중심 오차'],
        r.errors.map((e,i)=>[num(i)+'번',num(r.people.filter(p=>p[1]===i).length),metricM(e?.[0]),metricM(e?.[1]),metricM(e?.[2])]))
  }
  function refresh(){
    $('#athlete-summary').innerHTML=athleteSummary(group(),mode(),$('#athlete-seconds').value)
    draw(Number(line.value))
  }
  for(const k of ['mode','seconds','split','camera'])$('#athlete-'+k).onchange=refresh
  $('#athlete-before').onclick=()=>draw(Number(line.value)-1)
  $('#athlete-after').onclick=()=>draw(Number(line.value)+1)
  $('#athlete-path').onchange=$('#athlete-rate').onchange=line.oninput=()=>draw(Number(line.value))
  $('#athlete-fail').onclick=()=>{
    const seq=series(),j=Number(line.value)
    for(let k=1;k<=seq.length;k++){
      const i=(j+k)%seq.length
      if(seq[i].people.some(p=>!p[5])){draw(i);return}
    }
    pause()
    $('#athlete-frame').textContent+=' · 미연결 출력이 없습니다.'
  }
  button.onclick=()=>{
    if(playTimer){pause();return}
    let j=Number(line.value)
    if(j===179){j=0;draw(0)}
    button.textContent='정지'
    button.setAttribute('aria-pressed','true')
    playTimer=setInterval(()=>{draw(++j,false);if(j>=179)pause()},1000/6/Number($('#athlete-rate').value))
  }
  refresh()
}

