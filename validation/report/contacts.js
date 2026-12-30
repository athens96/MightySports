const rbPlaces={
  tennis_demo3:'비스듬한 중계',felix:'저각 휴대폰',clay_am_40s:'고정식 실내 클레이',hard_pro_40s:'코트 높이 · 하드',
  clay_pro_40s:'중계 · 클레이',clay_am2_40s:'고정식 야외 클레이',grass_pro_40s:'중계 · 잔디',grass_am_40s:'저각 · 잔디'
}
const ctArms={uniform:'결승 기준 30%',camera:'외부 기준 20%',screen:'20%와 접촉 조건'}
const ctTypes={H:'타격',B:'바운드'}
const ctViews={rally:'랠리만',raw:'제외 전 전체'}
const ctGates={n:'전체',ball:'공 감지',contact:'접촉 후보',screen:'화면 범위',before:'직전 관측',after:'직후까지'}
const ctRates={full:'원래 주기',fifteen:'15Hz',ten:'10Hz',five:'5Hz',low:'원래 주기 · 신뢰도 0.2'}
const ctTags={far:'먼 쪽 확인 곤란',dead:'중단',serve:'서브',toss:'토스',replay:'다시보기',offscreen:'화면 밖'}
function contactStudy(){
  return panel('자동 추적 좌표에서 타격을 어디까지 볼 수 있나',`<div class="toolbar">
       ${select('ct-split','촬영 자료',[['test','시험 영상 4개'],['dev','개발 영상 4개']],'test')}
       ${select('ct-view','평가 범위',Object.entries(ctViews),'rally')}
       ${select('ct-kind','비교 대상',Object.entries(ctTypes),'H')}
       </div><div id="ct-incoming"></div>`,
    '외부 연구에서 검출한 공과 선수의 화면 위치를 앱의 접촉 함수에 넣었습니다. 코트 기준점이 없어 거리·방향 확인까지 필요한 최종 타격 판정은 실행하지 않았습니다.')+
    panel('공의 앞뒤 궤적으로 시점 찾기','<div id="ct-events"></div>',
      '검증용 실험 · 프랑스오픈 한 경기의 앞부분으로 만든 분류기를 다른 촬영 조건에 적용했습니다. 30%와 20%는 각각 결승 자료와 외부 자료의 개발 구간에서 정한 득표율 기준입니다.')+
    panel('시간 순서와 놓친 사건',`<div class="toolbar"><span id="ct-clips"></span>
      ${select('ct-mode','판정 기준',Object.entries(ctArms),'uniform')}
      </div><div id="ct-axis"></div>`,'위쪽은 사람이 기록한 기준, 아래쪽은 실험 출력입니다. 같은 두 시점을 잇는 선은 허용 범위 안에서 연결한 결과입니다.')+
    note('이 분석의 공·선수 위치는 외부 연구진이 제공했고 선수 상자의 빈 구간은 일부 채워져 있습니다. 시험 자료는 4개 구간이며 중계 영상 간 원경기 중복 가능성도 있습니다. 아래 실험을 앱의 영상 검출 성능으로 합산하지 않았습니다.',true)+
    sourceFoot('© 2026 David Soeiro-Vuong · CC BY 4.0 · 측정값의 시간·접촉 조건을 재계산했습니다.')
}

function ctAxis(record,mode,view,label){
  const item=record.reference,calls=record.calls[mode],first=record.radius,points=record.n
  const yes=j=>view==='raw'||item[j].retained
  const mapping=new Map(calls.filter(q=>q.link!==null).map(q=>[q.link,q]))
  const x=i=>12+776*i/(points-1)
  const glyph=(time,row,code,verdict)=>{
    const pos=x(time)
    const fill=verdict==='match'?'#157264':verdict==='ignore'?'#c3c9c9':verdict==='wrong'?'#953c76':'#ae5013'
    const title=ctTypes[code]+' '+time+'번 프레임 · '+({match:'연결',ignore:'제외',wrong:'종류 혼동',other:'연결 없음'})[verdict]
    const shape=code==='H'?`<circle cx="${pos}" cy="${row}" r="4.8" />`:`<rect x="${pos-4.3}" y="${row-4.3}" width="8.6" height="8.6" rx=".7"/>`
    return `<g data-ct-symbol="${code}" fill="${fill}" stroke="#fff" stroke-width="1"><title>${title}</title>${shape}</g>`
  }
  const links=[], dots=[],rows=[]
  const source=frame=>clock(frame/record.fps,2)+'<br><small>'+frame+'번</small>'
  for(const [j,r]of item.entries()){
    const p=mapping.get(j),focus=r.kind===label||p?.label===label
    const state=!yes(j)?'ignore':!p?'other':r.kind===p.label?'match':'wrong'
    if(p)links.push(`<line x1="${x(r.index)}" y1="23" x2="${x(p.frame)}" y2="67" stroke="${state==='match'?'#157264':'#99628a'}" opacity="${state==='ignore'?'.24':'.85'}" stroke-width="1.5"/>`)
    dots.push(glyph(r.index,23,r.kind,state))
    if(focus)rows.push([r.index,[ctTypes[r.kind],source(r.index),ctTags[r.tag]||'랠리',
      r.best?Object.values(ctGates)[r.best]:'관측 없음',p?ctTypes[p.label]:'—',p?source(p.frame):'—',
      p?clock(p.known/record.fps,2):'—',({ignore:'제외',other:'누락',match:'일치',wrong:'종류 혼동'})[state]]])
  }
  for(const p of calls){
    const j=p.link, state=j===null?'other':!yes(j)?'ignore':item[j].kind===p.label?'match':'wrong'
    dots.push(glyph(p.frame,67,p.label,state))
    if(p.link===null&&p.label===label)rows.push([p.frame,['—','—','—','—',ctTypes[p.label],source(p.frame),clock(p.known/record.fps,2),'추가 출력']])
  }
  const score=record.scores[mode][view][label]
  const ticks=Array.from({length:5},(_,i)=>{
    const v=(points-1)*i/4
    return `<text x="${x(v)}" text-anchor="${i===0?'start':i===4?'end':'middle'}" y="94" font-size="12">${fmt(v/record.fps,1)}s</text>`
  })
  return `<p>${esc(record.key)} · ${fmt(record.fps,2)}Hz · ${num(points)}프레임 · 허용 ±${first}프레임 · ${ctTypes[label]} ${box(score.tp,score.ref)}개</p>
    <div class="ct-chart"><svg role="img" aria-label="타격과 바운드의 기준 및 출력 시각" viewBox="0 0 800 100">
      <path d="M12 23H788M12 67H788" fill="none" stroke="#afc3be"/>
      ${links.join('')}${dots.join('')}${ticks.join('')}</svg></div>
      <p class="small">● 타격　■ 바운드　·　청록은 일치, 자주는 종류 혼동, 주황은 미연결, 회색은 범위 제외입니다. 판정은 중앙 시점에서 ${record.delay}프레임이 지난 뒤에 가능합니다.</p>`+
      details(ctTypes[label]+' 시각과 연결 상태',table('기준과 출력 시각 및 분류',
      ['기준','기준 시각','꼬리표','도달 단계','실험','출력 시각','확인 가능','판정'],rows.sort((a,b)=>a[0]-b[0]).map(z=>z[1])))
}

function bindContact(d){
  function axis(){
    const split=$('#ct-split').value,rec=d.external[split].records[Number($('#ct-clip').value)]
    $('#ct-axis').innerHTML=ctAxis(rec,$('#ct-mode').value,$('#ct-view').value,$('#ct-kind').value)
  }
  function update(){
    const split=$('#ct-split').value,v=$('#ct-view').value,k=$('#ct-kind').value
    const data=d.external[split],steps=data.app,r=steps.full[v][k]
    const yes=v==='rally'?'서브·토스·중단·확인 곤란·화면 밖·다시보기 태그를 제외했습니다.':'모든 표시를 포함했습니다.'
    $('#ct-incoming').innerHTML=`<p>${num(data.n)}프레임 중 공의 화면 내 검출 좌표가 있는 ${num(data.detected)}장을 사용했습니다. ${yes}</p>`+
      cards(stat('기준 '+ctTypes[k],num(r.n)+'건',num(data.clips)+'개 영상'),
            stat('공 관측',share(r.ball,r.n),box(r.ball,r.n)+'건 · 시각 근처'),
            stat('접촉 후보',share(r.contact,r.n),box(r.contact,r.n)+'건 · 선수 근처'),
            stat('전후 관측 있음',share(r.after,r.n),box(r.after,r.n)+'건 · 필요조건'))+
      table('같은 사건 근처의 접촉 단계',['조건',...Object.values(ctGates)],Object.entries(ctRates).map(([id,name])=>
        [name,...Object.keys(ctGates).map(key=>num(steps[id][v][k][key]))]))+
      `<p>위 표는 각 시각에서 약 ±0.15초 안에 조건을 만족한 경우입니다. 신뢰도는 자료에 없어 기본 상한 1을 넣고 0.2도 확인했습니다. 앞뒤 표본 간격이 0.145초를 넘는 5Hz에서는 시간 요건을 통과하기 어렵습니다.</p>`+
      note('검사 행마다 한 사건을 한 번 셉니다. 바운드에서도 선수와 공이 가깝게 보일 수 있어 접촉 후보 수를 타격 성공으로 해석하기 어렵습니다.')
    $('#ct-events').innerHTML=performance('공 궤적 분류 실험 · '+ctTypes[k],Object.entries(ctArms).map(([id,name])=>[name,data.results[id][v][k]]))+
      table('다른 사건으로 오인하거나 남은 출력',['조건','바운드를 타격으로','타격을 바운드로','기준 밖 출력','태그 제외 출력'],Object.entries(ctArms).map(([id,name])=>{
        const g=data.results[id][v]
        return [name,num(g.hitAtBounce),num(g.bounceAtHit),num(g.spurious),num(g.ignored)]
      }))+
      `<p>혼동 표는 두 종류 합계입니다. 같은 시각 근처에서 종류를 바꿔 연결한 출력은 해당 종류의 오탐이자 실제 종류의 누락입니다. 접촉 조건은 타격에만 쓰며, 가린 시각의 자동 추적 좌표를 다시 확인합니다.</p>`
    const before=$('#ct-clip')?.value
    $('#ct-clips').innerHTML=select('ct-clip','시간표에서 볼 영상',data.records.map((q,i)=>[i,rbPlaces[q.key]]),before??0)
    $('#ct-clip').onchange=axis
    axis()
  }
  for(const id of ['#ct-split','#ct-view','#ct-kind'])$(id).onchange=update
  $('#ct-mode').onchange=axis
  update()
}


function ctParis(d){
  const z=d.paris,a=z.all,j=z.test
  const groups=[['train','구성'],['dev','기준 선택'],['test','마지막 확인']]
  const compare=[['uniform','중앙 11장 가림'],['redacted','주변 소수 좌표도 제거']]
  const test=k=>performance('마지막 '+j.files+'개 포인트 · '+ctTypes[k],
    compare.map(([id,title])=>[title,j[id][k]]),2)
  return panel('결승 한 경기에서 시간을 나눠 확인',cards(
    stat('포인트',num(a.files)+'개','2025년 프랑스오픈'),
    stat('원본 시각',num(a.n)+'개',num(a.runs)+'개 연속 구간'),
    stat('포인트 내 공백',num(a.irregular)+'개 파일',num(a.unordered)+'개는 순서 재정렬'),
    stat('고립된 사건',num(a.isolated)+'개','앞뒤 한 장도 없음','warn'))+
    table('겹치지 않는 시간 순서로 나눈 자료',['용도','포인트','프레임','타격','바운드','고립'],groups.map(([id,title])=>{
      const q=z[id]
      return [title,num(q.files),num(q.n),num(q.counts.H),num(q.counts.B),num(q.isolated)]
    }))+
    `<p>타격과 바운드 ${num(a.fmt.eventDecimal)}건의 좌표는 모두 소수로 기록됐습니다. 나머지 ${num(a.fmt.otherInt)}건의 공 위치는 모두 정수였습니다. 좌표 형식이 정답을 알려주는 문제를 피하려고 프레임 번호를 정렬하고 위치를 정수 화소로 반올림했습니다.</p>`+
    note('앞 187개 포인트에서 실험용 분류기를 구성했습니다. 같은 선수와 촬영 환경이 이어지는 한 경기에서 얻은 결과입니다. 다른 경기로 옮겼을 때는 별도의 시험 영상 4개에서 확인했습니다.',true),
    'zcochran27의 공개 공 좌표 자료 · 영상 전체의 공 검출망을 재평가한 결과와 구분합니다.')+
    panel('직접적인 단서를 가려도 맞힐 수 있나',
      `<p>정답을 인정할 중앙 시점 전후 5장을 모두 가렸습니다. 양쪽에 남은 6~26번째 프레임에서 공의 움직임을 계산했습니다. 11장씩 겹치지 않는 구간마다 최대 한 사건을 추정합니다. 구간 중앙 시각을 기준으로 26장 뒤에 확인할 수 있습니다.</p>
      <h3>타격</h3>`+test('H')+`<h3>바운드</h3>`+test('B')+
      `<p>중앙을 가린 조건에서 입력이 충분한 타격은 ${box(j.uniform.possible.H,j.counts.H)}건, 바운드는 ${box(j.uniform.possible.B,j.counts.B)}건입니다. 앞뒤 관측이 부족한 사건도 모두 재현율 분모에 남겼습니다.</p>`+
      details('득표율 기준은 어떻게 골랐나',`<p>무작위 숲 ${num(180)}그루에 양쪽 관측 구간의 ${d.fit.variables}가지 변수를 사용했습니다. 개발 표본에서 타격과 바운드 F1의 평균이 가장 높았던 값을 골랐습니다. 득표율은 정답 확률이 아닙니다.</p>`+
        table('개발 자료와 기준 선택',['득표율 기준','결승 개발 구간 평균 F1','외부 개발 영상 평균 F1'],Object.keys(d.thresholds.internal.table).map(k=>[
         k+'%',...[d.thresholds.internal,d.thresholds.external].map(q=>pct(q.table[k].mean,2)+(String(q.best)===k?' · 선택':''))
        ]))))+
      sourceFoot('Roland Garros 2025 · 공개 공 좌표와 사건 표기')
}
