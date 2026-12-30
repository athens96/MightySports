const orbMethods={app:'현재 앱',solo:'밝기와 형태',more:'변화 후보 추가',motion:'동작 특징 추가',soloT:'밝기 · 기준 적용',moreT:'후보 · 기준 적용',motionT:'동작 · 기준 적용'}
const orbCodes={T:'일치',F:'위치 불일치',M:'미출력',D:'표지 없음 · 출력',N:'표지 없음 · 미출력'}
const orbColors={T:'#00746b',F:'#b8441b',M:'#dfe6ea',D:'#755daf',N:'#b7bbca'}

function orbPanel(){
 return panel('먼 거리에서 공을 몇 장 연속으로 찾았나',
   note('현재 앱과 같은 시각을 쓰는 검증용 보조 모델을 비교했습니다. 두 카메라 모두 파일 순서상 앞 180초로 학습하고 바로 다음 90초에서 후보를 표시할 기준을 정했습니다. 광각 영상은 900초 전후로 파일명의 연도 표기가 달라 실제 촬영 날짜를 단정하기 어렵습니다. 다른 경기와 장비에서의 정확도도 확인되지 않았습니다.',true)+
   `<div class="toolbar">
      ${select('orb-part','구간',[...sceneSubsets,['tune','기준을 정한 90초']],'test')}
      ${select('orb-camera','카메라',Object.entries(viewLabels),'top_view')}
    </div><div id="orb-metrics" class="stack"></div>
    <h3>30초 안에서 놓친 위치</h3>
    <div class="toolbar"><div id="orb-select"></div>
      <label class="field grow" for="orb-time">검사 시각 <input id="orb-time" type="range" min="0" max="179" value="0"></label>
      <output id="orb-clock" for="orb-time"></output>
    </div><div id="orb-list"></div>`+
    details('비교 방식과 한계',
      '<p>각 시각의 공 후보 중 첫 번째 중심이 공 정답 상자 안에 들어야 맞습니다. 밝기와 형태는 한 장에서 후보를 최대 180개 추립니다. 변화 후보를 더하면 직전 화면보다 밝아진 위치가 최대 180개 늘어납니다. 동작 조건은 같은 후보를 직전 화면과 비교해 새로 정렬합니다. 다음 프레임을 미리 보거나 중간 위치를 채우지 않습니다.</p>'+
      '<p>각 실험 조건의 1순위는 임계값을 적용하기 전입니다. 기준을 적용하면 64개 트리 중 정해진 표수 미만일 때 출력을 보류합니다. 이 기준은 조건마다 다릅니다. 공을 표시하지 않은 시점에 나온 출력은 정밀도와 재현율에서 제외하고 따로 셉니다. 빠르게 움직이는 공의 실제 높이와 패스 성공 여부는 이 실험으로 알 수 없습니다.</p>'),
      'SoccerTrack · 원본 6Hz 표본 · 앱은 자동 영상 분석 · 실험 모델은 카메라별 후보와 분류기를 사용')
}

function orbStrip(stream,index) {
  const marks=Object.entries(orbColors).map(([k,c])=>{
    let d=''
    for(let a=0;a<stream.length;){
      let b=a+1
      while(b<stream.length&&stream[b]===stream[a]) b++
      if(stream[a]===k) d+=`M${a*4} 4H${b*4}V20H${a*4}Z`
      a=b
    }
    return d?`<path d="${d}" fill="${c}"/>`:''
  }).join('')
  const at=index*4+2
  const lines=[1,2,3,4,5].map(j=>`<path d="M${120*j} 1v22" stroke="#071d26" stroke-opacity=".28"/>`).join('')
  return `<svg viewBox="0 0 720 24" width="410" height="21" preserveAspectRatio="none" aria-hidden="true">${marks}${lines}<g data-cursor="" transform="translate(${at} 0)"><path d="M0 0v24" stroke="white" stroke-width="6"/><path d="M0 0v24" stroke="#001b2b" stroke-width="3"/></g></svg>`
}


function bindOrb(d){
 const methods=Object.entries(orbMethods)
 const short=k=>orbMethods[k]
 let shown=null
 function draw(){
    const clip=d.clips.find(q=>q.key===$('#orb-clip').value)
    const j=Number($('#orb-time').value)
    $('#orb-clock').textContent=clock(j/6,2)+' · '+(j+1)+' / 180'
    if(shown===clip) {
      $$('#orb-list tbody tr').forEach((row,n)=>{
        const code=clip.codes[methods[n][0]][j]
        row.cells[1].textContent=orbCodes[code]
        row.querySelector('[data-cursor]').setAttribute('transform',`translate(${4*j+2} 0)`)
      })
      return
    }
    shown=clip
    const lines=methods.map(([arm,label])=>{
      const q=clip.codes[arm]
      const ide=q[j]
      return [label,orbCodes[ide],orbStrip(q,j),countpct([...q].filter(v=>v==='T').length,[...q].filter(v=>'TFM'.includes(v)).length)]
    })
    $('#orb-list').innerHTML=table('선택한 원거리 영상에서 시각별 공 검출',['조건','선택 시각','처음부터 끝까지 · 5초 눈금','이 영상 일치율'],lines)+
      '<div class="line">'+Object.entries(orbColors).map(([key,color])=>`<small><i class="dot" style="background:${color}"></i> ${orbCodes[key]}</small>`).join('')+'</div>'
 }
 function change(){
    const cam=$('#orb-camera').value, split=$('#orb-part').value
    const q=d.groups[cam],r=q.parts[split],a=r.scores
    const clips=d.clips.filter(v=>v.camera===cam&&v.part===split)
    const cut=k=>q.chosen[k.slice(0,-1)].minimum
    const totals=methods.map(([k,t])=>[t+(k.endsWith('T')?' · '+cut(k)+'표':''),a[k]])
    const detailsRows=methods.map(([k,t])=>{
       const z=a[k]
       return [t,num(z.near),box(z.outside,z.unknown),...['2','6','18'].map(n=>countpct(...z.windows[n])),num(z.longest)]
    })
    const candidates=['solo','more','motion'].map(k=>[short(k),num(a[k].candidates),num(a[k].covered),num(a[k].best5),num(a[k].tp),num(a[k+'T'].tp)])
    const pairs=r.paired.map(z=>[short(z.a)+' → '+short(z.b),num(z.both),num(z.first),num(z.second),num(z.neither),[z.better,z.equal,z.worse].join(' / ')])
    $('#orb-metrics').innerHTML=
      cards(stat('공 주석이 있는 시점',num(a.app.ref),`${num(clips.length)}개 영상 · ${num(a.app.n)}시점`),
            stat('앱 기본 재현율',pct(a.app.recall,2),box(a.app.tp,a.app.ref)),
            stat('동작 · 기준 적용',pct(a.motionT.recall),box(a.motionT.tp,a.motionT.ref)),
            stat('6장 연속 일치',share(...a.motionT.windows['6']),box(...a.motionT.windows['6'])+' · 동작 기준 적용'))+
      performance('카메라별 공 검출 결과',totals)+
      table('같은 카메라에서 공을 연속 검출한 구간',['조건','중심 오차 12px 이내','표지 없는 시점 출력','2장','6장','18장','최장 연속 장수'],detailsRows)+
      (cam==='wide_view'?note('광각의 밝기·형태만 사용한 조건은 기준을 정한 90초에서 단 한 번도 1순위가 맞지 않았습니다. F1 동점 처리에 따라 64표 전원 찬성이 필요해 기준 적용 후 출력이 거의 없습니다.',true):'')+
      '<p>표지 없는 시점 출력은 공 주석이 없는 전체 시점과 그중 출력이 나온 수를 함께 보여줍니다. 연속 성공은 해당 구간에 공 주석이 모두 있을 때만 셌습니다. 6Hz에서 표본 한 장씩 옮겨 시작하므로 구간끼리 겹칩니다. 각 영상의 시작에서 다시 셉니다.</p>'+
      details('같은 시점에서 후보를 바꾸면',
         table('화면 후보부터 최종 보류까지',['조건','후보 수','후보에 포함','상위 5개','1순위','기준 적용 후'],candidates)+
         table('두 조건에서 같은 공을 찾은 횟수',['비교 순서','둘 다','앞만','뒤만','모두 놓침','개선 / 동률 / 감소 영상'],pairs)+
         '<p>후보 수를 뺀 나머지 값은 맞은 시점 수입니다. 개선과 감소는 두 조건의 일치 횟수를 영상마다 비교한 결과입니다.</p>')
    $('#orb-select').innerHTML=select('orb-clip','장면 번호',clips.map(v=>[v.key,v.key]),clips[0].key)
    $('#orb-clip').onchange=draw
    draw()
 }
 $('#orb-camera').onchange=change
 $('#orb-part').onchange=change
 $('#orb-time').oninput=draw
 change()
}

