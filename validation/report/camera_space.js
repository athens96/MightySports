const spaceLabels={peak:'공 후보 1순위',chain:'이동 연결',joint:'선수 고려',review:'리뷰 · 다음 3장'}
const spaceSets={test:'공식 시험',val:'공식 검증',hold:'추가 270–1,260초',early:'추가 270–900초',late:'추가 900–1,380초',tune:'기준 선택 180–270초'}
const spaceSides={players:'선수만 예측',ball:'공만 예측',both:'둘 다 예측 · 팀당 7명',loose:'둘 다 예측 · 팀당 1명'}
const spaceMeaning={T:'일치',F:'오판',M:'놓침',D:'추가 출력',N:'양쪽 모두 없음','-':'평가 제외'}
const spaceMarks={T:'good',F:'bad',M:'warn',D:'bad'}
const spaceTargets={box:'화면의 공',point:'투영 오차 2m 이내',zone:'구역 9개 중 위치',turn:'1초간 이동 방향'}
const spaceCue=k=>badge(spaceMeaning[k],spaceMarks[k]||'')
function areaPanel(){
  return panel('공을 놓치면 전술판에서 무엇이 달라질까',
    note('이 화면은 같은 카메라 앞 구간에서 학습한 검증용 모델입니다. 실제 영상에서 얻은 공과 선수 위치로 재생합니다. 팀 번호는 임시 표기입니다. 가까운 팀과 상대 접근은 거리로 정한 비교 지표라서 공식 점유나 압박 성공을 뜻하지 않습니다.',true)+
    `<div class="toolbar">
       ${select('area-view','카메라',Object.entries(viewLabels),'top_view')}
       <div id="area-choices"></div>
       ${select('area-method','공 경로',Object.entries(spaceLabels),'joint',true)}
    </div>
    <div class="case-grid">
      <div>
        <div id="area-field" class="pitch"></div>
        <div class="legend"><span><i class="dot home"></i>0번 팀</span><span><i class="dot away"></i>1번 팀</span>
         <span><i class="dot imputed"></i>예측 위치</span><span>흰 점은 공 · 원은 2m와 5m</span></div>
        <div class="ticker"><button id="area-run" class="primary" aria-pressed="false">재생</button>
         <input type="range" id="area-index" min="0" max="179" value="60" aria-label="공과 선수 시점">
         <output for="area-index" id="area-time"></output></div>
        <div class="controls"><button id="area-prev">이전 장</button><button id="area-next">다음 장</button>
        <button id="area-fail">다음 팀 판정 오류</button><button id="area-change">다음 방식 간 차이</button></div>
        <div class="line">
          ${select('area-rate','속도',[['1','1배속'],['.5','0.5배속'],['2','2배속']],'1')}
          <label class="line"><input id="area-motion" type="checkbox" checked>표시 사이 이동 보간</label>
        </div>
        <p class="small" id="area-clip"></p>
      </div>
      <div class="case-side">
        <h3>이 시점의 판정</h3>
        <p id="area-now"></p>
        <div id="area-states"></div>
        <p id="area-note" role="status"></p>
      </div>
    </div>
    <div class="stack" id="area-comparison"></div>`+
    details('자료 선택과 팀 판정 기준',
      `<p>앞 180초에서 학습한 카메라별 공·선수 모델을 고정했습니다. 다음 90초에서 공 검출 F1을 최대화한 표시 기준을 방식별로 정했습니다. 추가 70개 파일은 공개 자료의 훈련 분할 중 이 개발 과정에 쓰지 않은 구간입니다. 광각은 파일명 연도 표기가 900초에 달라져 전후를 분리했습니다. 촬영 날짜가 실제로 달라졌는지는 알 수 없습니다.</p>
       <p>이동 연결은 움직임이 자연스러운 후보를 우선합니다. 선수 고려는 추가로 자동 검출한 선수, 고정된 밝은 위치의 반복, 경기장 경계 등으로 후보 점수를 바꿉니다. 리뷰는 다음 3개 시점까지 사용합니다. 재생용 보간은 화면 표시용으로만 쓰입니다. 위치가 없거나 큰 폭으로 튄 경우 연결하지 않습니다.</p>
       <p>주석의 공 중심과 예측 공을 같은 105 × 68m 평면에 투영합니다. 기준점은 자료에서 받았습니다. 공이 떠 있을 때는 투영된 곳과 실제 위치가 달라질 수 있습니다. 구역은 경기장을 가로 세로 세 등분합니다. 방향은 1초 간격 양 끝에서 기준 공이 3m 이상 움직이고 예측과의 각도가 30° 이내이면 맞습니다. 두 끝의 중간 프레임은 방향 평가에 쓰지 않습니다.</p>
       <p>공이 경기장 안에 있고 22명 모두 표시된 시각에 두 팀에서 각각 가장 가까운 선수와 공의 거리를 구합니다. 최소 거리가 2m 이내이고 두 팀 최소 거리 차이가 0.6m 이상이면 가까운 팀으로 판정합니다. 그중 상대가 5m 안에 있고 팀 판정도 맞은 경우가 상대 접근 성공입니다. 상대가 멀거나 가까운 팀이 없는데 접근을 표시하면 추가 출력으로 셉니다. 팀당 최소 7명 조건이 기본이고 1명 조건은 누락의 영향을 보기 위한 진단입니다.</p>`),
     'SoccerTrack · 30초씩 독립 실행 · 원본 6Hz 표본 · 각 구간의 첫 영상 재생')
}

function areaStats(group,arm){
   const z=group.results, chosen=z[arm]
   const active=chosen.sides.both
   const methods=Object.entries(spaceLabels)
   const brief=(a)=>countpct(a.tp,a.ref)
   const main=methods.map(([k,label])=>{
     const r=z[k]
     return [label,brief(r.box),pct(r.box.precision),brief(r.point),brief(r.zone),brief(r.turn),fmt(r.delayMax,3)]
   })
   const sides=Object.entries(spaceSides).map(([k,t])=>{
      const f=chosen.sides[k],q=f.near,p=f.pressure
      return [t,box(f.available,group.full),box(q.tp,q.pred),pct(q.precision),pct(q.recall),box(p.tp,p.pred),pct(p.precision),pct(p.recall)]
   })
   return cards(stat('전체 분석',num(group.count)+'장',num(group.n)+'개 클립'),
        stat('가까운 팀 재현율',pct(active.near.recall),box(active.near.tp,active.near.ref)+' · '+spaceLabels[arm]),
        stat('가까운 팀 정밀도',pct(active.near.precision),box(active.near.tp,active.near.pred)),
        stat('상대 접근 재현율',pct(active.pressure.recall),box(active.pressure.tp,active.pressure.ref)))+
      table('공 경로별 실제 성능',['방식','화면 재현율','화면 정밀도','투영 2m','구역 일치','방향 일치','원본 최대 지연(초)'],main)+
      `<p>공 주석이 있는 ${num(group.ref)}장에서 화면을, 공 투영이 경기장 안에 있는 ${num(group.inside)}장에서 위치와 구역을 비교했습니다. 원본 최대 지연은 실제 사용한 마지막 화면과 판정 대상 화면의 시각 차이이며 연산 시간은 포함하지 않습니다.</p>`+
      `<h3>${spaceLabels[arm]} · 공과 선수 오차 분리</h3>`+
      table('공과 선수 예측 조건별 주변 판정',['예측 조건','인원 충족','팀 일치 / 출력','팀 정밀도','팀 재현율','접근 일치 / 출력','접근 정밀도','접근 재현율'],sides)+
      `<p>주석으로 공과 22명을 모두 확인한 ${num(group.full)}장 중 가까운 팀 정답은 ${num(active.near.ref)}건, 접근 정답은 ${num(active.pressure.ref)}건입니다. 선수만 예측하면 공 위치를, 공만 예측하면 선수 위치를 주석에서 가져옵니다. 이 두 조건은 오차의 원인을 가려내기 위해서만 사용합니다.</p>`+
      details('가까운 팀을 맞힌 시점이 바뀌었나',
        table('같은 구간에서 가까운 팀이 일치한 표본 수',['변경 전 → 변경 후','둘 다','전만','후만','둘 다 실패','개선 / 동일 / 감소 영상'],
          group.pairs.map(q=>[spaceLabels[q.a]+' → '+spaceLabels[q.b],num(q.both),num(q.first),num(q.second),num(q.neither),[q.better,q.equal,q.worse].join(' / ')]))+
          '<p>검증·시험은 공개 자료의 분할입니다. 판정 가능한 정답이 있다고 표시된 시점만 센 수치입니다. 같은 촬영과 장면이 여러 표본에 걸쳐 있으므로 경기 단위의 통계와 다릅니다.</p>')
}


function areaField(group,arm,j){
   const e=group.example, b=e.methods[arm].ball
   const marker=b[j]
   const nets='<path d="M35 0V68 M70 0V68 M0 22.67H105 M0 45.33H105" stroke="#d2e9eb" fill="none" stroke-opacity=".35" stroke-width=".21" stroke-dasharray=".9 .7"/>'
   const athletes=e.people[j].map(([id,team,x,y,extra])=>{
      const color=team?colors.A:colors.H
      return `<g data-player="${id}" transform="translate(${x} ${y})"><title>${team}번 팀 · 추적 ${id} · ${extra?'예측 위치':'관측 위치'}</title>
          <circle r="1.62" stroke="${extra?color:'#12322f'}" stroke-width=".32" fill="${extra?'#12322f':color}" ${extra?'stroke-dasharray=".7 .4"':''}/>
          <text y=".12" fill="${extra?color:'#0b302d'}" font-size="${id<100?1.88:1.5}">${id}</text></g>`
   }).join('')
   let field='',ball='',trail=''
   if(marker){
     const [x,y,team]=marker
     const color=team<0?'#d2ecf8':team?colors.A:colors.H
     const recent=[marker]
     for(let i=j-1;i>=Math.max(0,j-9);i--){
        if(!b[i]||!areaLink(b[i+1],b[i],9))break
        recent.push(b[i])
     }
     const width=35,height=68/3
     const col=Math.min(2,Math.floor(x/width)),row=Math.min(2,Math.floor(y/height))
     field=`<rect x="${col*width}" y="${row*height}" width="35" height="${height}" fill="${color}" opacity=".095"/>`
     trail=`<polyline points="${recent.map(a=>a.slice(0,2).join(',')).join(' ')}" fill="none" stroke="#fff" stroke-width=".44" opacity=".85"/>`
     ball=`<g data-ball="" transform="translate(${x} ${y})">
       <circle r="5" fill="none" stroke="white" stroke-width=".25" stroke-dasharray=".6 .75"/>
       <circle r="2" fill="none" stroke="#ffdd7b" stroke-width=".33"/>
       <circle r=".92" fill="#fff" stroke="#14292d" stroke-width=".37"/>
     </g>`
   }
   return `<svg viewBox="-4 -4 113 76" role="img" aria-label="영상 ${j+1}번째 표본 · 자동 선수 ${e.people[j].length}명 · ${marker?'공 표시':'공 미표시'}">${lines}${field}${nets}${trail}${athletes}${ball}</svg>`
}
const areaLink=(a,b,limit)=>a&&b&&Math.hypot(a[0]-b[0],a[1]-b[1])<=limit
function bindArea(d){
   const line=$('#area-index'),button=$('#area-run')
   const current=()=>d.groups[$('#area-view').value]
   const snapshot=()=>current().parts[$('#area-part').value]
   const mode=()=>$('#area-method').value
   let steps=[]
   function draw(j,stop=true){
     if(stop)pause()
     j=Math.min(179,Math.max(0,j))
     line.value=j
     const g=snapshot(),e=g.example,arm=mode(),sel=e.methods[arm],b=sel.ball[j]
     $('#area-time').textContent=fmt(e.clock[j]/1e6,2)+'초'
     $('#area-field').innerHTML=areaField(g,arm,j)
     const team=!b?'공 미표시':b[2]<0?'가까운 팀 미확정':b[2]+'번 팀 가까움'
     const rivals=!b||b[2]<0?'':(b[3]>=0?' · 상대 접근':' · 상대 접근 미표시')
     $('#area-now').textContent=team+rivals+' · 선수 '+num(e.people[j].length)+'명 · '+(j+1)+' / 180'
     $('#area-clip').textContent=e.key+' · '+spaceLabels[arm]+' · 후속 영상 사용 '+fmt(sel.delay[j]/1e6,3)+'초'
     $('#area-states').innerHTML=table('이 시점에서 주석과 비교',['검사','판정'],[
         ['화면의 공',spaceCue(sel.box[j])],['투영 2m',spaceCue(sel.point[j])],['구역',spaceCue(sel.zone[j])],
         ['가까운 팀',spaceCue(sel.codes.near[j])],['상대 접근',spaceCue(sel.codes.pressure[j])]])
     $('#area-note').textContent='아래 비교표는 선택한 구간 전체의 결과입니다.'
     steps=[]
     if(j<179&&$('#area-motion').checked){
       const add=(node,x,y,to)=>steps.push([node,x,y,to[0]-x,to[1]-y])
       if(areaLink(b,sel.ball[j+1],9))add($('#area-field [data-ball]'),b[0],b[1],sel.ball[j+1])
       for(const [id,side,x,y]of e.people[j]){
         const to=e.people[j+1].find(p=>p[0]===id&&p[1]===side)?.slice(2,4)
         if(areaLink([x,y],to,3))add($('#area-field [data-player="'+id+'"]'),x,y,to)
       }
     }
   }
   function seek(flag){
     const e=snapshot().example.methods
     for(let n=1;n<181;n++){
       const j=(Number(line.value)+n)%180
       const changed=e.peak.codes.near[j]!==e.joint.codes.near[j]
       if(flag?changed:'MDF'.includes(e[mode()].codes.near[j])){
         draw(j)
         if(flag)$('#area-note').textContent='1순위 '+spaceMeaning[e.peak.codes.near[j]]+' · 선수 고려 '+spaceMeaning[e.joint.codes.near[j]]
         return
       }
     }
     pause()
     $('#area-note').textContent='이 장면에서 조건에 맞는 시점을 찾지 못했습니다.'
   }
   function refresh(){
     $('#area-comparison').innerHTML=areaStats(snapshot(),mode())
     draw(Number(line.value))
   }
   function options(){
     const list=Object.keys(current().parts).map(k=>[k,spaceSets[k]])
     const preferred=$('#area-part')?.value
     $('#area-choices').innerHTML=select('area-part','구간',list,list.some(([k])=>k===preferred)?preferred:'test')
     $('#area-part').onchange=refresh
     refresh()
   }
   $('#area-view').onchange=options
   $('#area-method').onchange=refresh
   $('#area-rate').onchange=$('#area-motion').onchange=line.oninput=()=>draw(Number(line.value))
   $('#area-prev').onclick=()=>draw(Number(line.value)-1)
   $('#area-next').onclick=()=>draw(Number(line.value)+1)
   $('#area-fail').onclick=()=>seek(false)
   $('#area-change').onclick=()=>seek(true)
   button.onclick=()=>{
     if(playTimer){pause();return}
     if(Number(line.value)>=179)draw(0)
     const start=Number(line.value), rate=Number($('#area-rate').value)
     const t=window.performance.now()
     let last=start
     button.textContent='정지'
     button.setAttribute('aria-pressed','true')
     playTimer=setInterval(()=>{
       const pos=Math.min(179,start+(window.performance.now()-t)*rate*.006)
       const j=Math.floor(pos)
       if(j!==last){draw(j,false);last=j}
       const f=pos-j
       for(const [element,x,y,dx,dy]of steps)element.setAttribute('transform',`translate(${x+dx*f} ${y+dy*f})`)
       if(j===179)pause()
     },32)
   }
   options()
}

