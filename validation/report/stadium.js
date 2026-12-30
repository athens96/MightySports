const stadiumPaces={standard:'표준 6Hz',detail:'정밀 10Hz'}
const stadiumPop={test:'평가',valid:'조정',validation:'조정',train:'개발',all:'전체'}
const stadiumLabels={
  'Shots on target':'유효 슈팅','Shots off target':'빗나간 슈팅',Goal:'골',Corner:'코너킥','Direct free-kick':'직접 프리킥',
  Penalty:'페널티킥',Offside:'오프사이드','Yellow card':'경고',Substitution:'교체','Kick-off':'킥오프',Foul:'반칙',Clearance:'걷어내기'
}
const phaseLabel=a=>esc(stadiumLabels[a]||a)
const sourceGames=d=>['test','valid','train','all',...d.groups.all.games.map(k=>'g'+k)].map(k=>{
  const q=d.groups[k]
  const name=stadiumPop[k]||('경기 '+k.slice(1))
  return [k,name+' · '+q.clips+'구간']
})
const stadiumMode=(id,choices)=>select(id,'분석 주기',choices.map(k=>[k,stadiumPaces[k]]),choices[0])
const stadiumGroup=(id,d)=>select(id,'대상 경기',sourceGames(d),'test')
const stadiumPair=(a,b)=>share(a,b)+' · '+box(a,b)
const stadiumControls=(key,d,modes=null,caption='경기 범위')=>`<div class="toolbar" role="group" aria-label="${caption}">${stadiumGroup(key+'-group',d)}${modes?stadiumMode(key+'-mode',modes):''}</div><div class="stack" id="${key}-table"></div>`
function watchGroups(key,d,fn,params=null){
  const g=$('#'+key+'-group'), m=$('#'+key+'-mode')
  for(const [field,k]of [[g,'group'],[m,'mode']]){
    if(field&&params&&[...field.options].some(o=>o.value===params.get(k)))field.value=params.get(k)
  }
  const update=()=>{
    const k=g.value,r=d.groups[k]
    $('#'+key+'-table').innerHTML=fn(r,m?.value,k)
  }
  g.onchange=update
  if(m)m.onchange=update
  update()
}

function stadiumLimits(g,mode) {
  const q=g.native, b=g.control[mode], f=b.through['1'], r=b.through['2']
  const rows=[
    ['한쪽 5명 이상',b.any5,b.samples],['한쪽 8명 이상',b.any8,b.samples],
    ['양쪽 각 5명 이상',b.both5,b.samples],['양쪽 각 5명과 공',b.withBall,b.samples],
    ['같은 5명씩과 공 · 1초 내내',f.jointRef,f.frames],
    ['같은 5명씩과 공 · 2초 내내',r.jointRef,r.frames]
  ]
  return cards(stat('원경기',num(g.games.length)+'개',num(g.clips)+'개 구간 · 각 30초'),
    stat('기준 프레임',num(q.native),num(q.native-g.repeat)+'장 고유 · 25Hz'),
    stat('같은 5명씩과 공',share(r.jointRef,r.frames),'2초 창 전체에서 기준 있음'),
    stat('번호가 표시된 추적',share(q.jerseyTracks,q.athleteTracks),box(q.jerseyTracks,q.athleteTracks)))+
    panel('화면에 확인할 선수가 충분했나',
      note('기준 자료에 해당 관측이 갖춰진 비율입니다. 앱을 평가할 때 이들 시각에서 얼마나 맞았는지 따로 계산합니다.')+
      bars(rows.map(([name,x,n])=>[name,ratio(x,n),box(x,n)]))+
      `<p>${stadiumPaces[mode]}에서 앱이 선택하는 원본 번호를 썼습니다. 경기장 안에 기준 좌표가 있고 카메라 주석이 있는 선수를 셌습니다. 공은 화면에 박스가 하나일 때만 포함합니다. 창은 한 표본씩 이동해 일부가 겹칩니다.</p>`,
      '원경기 번호 '+g.games.map(esc).join(' · '))+
    panel('같은 자료에서도 분모가 달라지는 이유',
      table('축구 중계의 원본 표기',['검사','대상','기준이 있는 수','비율'],[
        ['공 한 개',q.native,q.ballSingle],['공 여러 개',q.native,q.ballMultiple],
        ['공 표기 없음',q.native,q.ballNone],['카메라 주석',q.native,q.hasCamera],
        ['경기장 안 좌표와 카메라',q.athletes,q.cameraInside],['원 좌표와 보정 좌표 차이 2m 초과',q.rawPaired,q.rawFar],
        ['추적 단위 등번호',q.athleteTracks,q.jerseyTracks]
      ].map(([label,n,x])=>[label,num(n),num(x),share(x,n,2)]))+
      `<p>거리의 기준은 주석 박스 아래쪽 가운데를 펼쳐 놓은 공급사 위치입니다. 같은 공급자가 제공한 원 좌표와의 차이는 중앙값 ${fmt(g.raw.median,3)}m, 큰 쪽 10%의 경계는 ${fmt(g.raw.p90,3)}m입니다. 공중의 높이나 독립적으로 측량한 실제 선수 위치는 확인할 수 없습니다.</p>`,
      '처음 네 항목은 원본 화면 수, 다음 두 항목은 선수 위치, 마지막은 구간 안 추적 번호 수입니다.')
}

function stadiumSources(d){
  const z=d.overlap, q=d.groups.all.pair, a=d.differ[0]
  return stadiumControls('st-source',d,Object.keys(stadiumPaces),'방송 자료의 기준 범위')+
   panel('다른 배포본에서 같은 장면이 반복됐나',
     `<p>두 배포본의 ${num(q.clips)}구간에서 사진 ${num(q.bytesEqual)}장의 파일 내용이 모두 같습니다. GSR 쪽의 박스 ${num(q.gsBoxes)}건도 같았습니다. 이전판에만 남은 한 건은 ${esc(a.clip)}의 ${num(a.frame)}번째 화면에 있는 폭 ${num(a.width)}px의 선수 박스입니다.</p>`+
     table('방송 자료 사이의 선수 표기',['구분','구간','선수 추적','좌우 다름','좌우 반전 구간','반전 뒤 차이','숫자 일치'],['train','test','all'].map(k=>{
        const x=d.groups[k].pair
        return [k==='all'?'공통 자료 합계':stadiumPop[k],num(x.clips),num(x.pairedAthletes),num(x.pairedAthletes-x.sameSide),num(x.sideFlipped),num(x.sideResidual),box(x.sameNumber,x.bothNumbers)]
     }))+
     `<p>좌우는 각 구간에 대해 팀 대응을 한 번 고정해 비교합니다. 숫자는 양쪽에 모두 기록돼 있는 필드 선수만 대상으로 합니다. 조정 58구간은 이전판 대조에 넣지 않았습니다.</p>
        <p>GSR에서 원경기 ${num(z.games)}개의 같은 하프 안 시각이 겹치는 구간 ${num(z.timeOverlaps.length)}쌍, 개발·조정·평가 사이 경기 중복 ${num(z.differentSets)}개, 구간을 넘어서 완전히 같은 사진 ${num(z.sharedBetweenClips)}장입니다. 한 구간 내의 반복 사진 ${num(z.frames-z.unique)}장은 실제 시간 순서를 보존했습니다.</p>`+
       details('점검용 입력과 실제 분석의 구별',`<p>기준값 자체를 넣었을 때 모든 화면·위치·번호와 시간 창이 맞고, 빈 결과를 넣을 때 정답이 평가 대상에서 사라지지 않는지 두 분석 주기에서 각각 검사했습니다. 이 검사에는 프로그램 인식 성적을 부여하지 않습니다.</p>`),
       'SoccerNet-GSR 1.3 · SN-Tracking 2023과 교차 확인 · 같은 화면은 한 번의 근거로 사용')
}


const panoramaMethod={main:'전후반 진영 교대 반영',noSwap:'교대를 무시할 때',first:'프레임당 첫 행만 유지',unique:'완전히 같은 행만 제거'}
const panoramaTeam={H:'전반 왼쪽',A:'전반 오른쪽',D:'동점'}
const panoramaKinds={PASS:'일반 패스','HIGH PASS':'높은 패스',CROSS:'크로스','FREE KICK':'프리킥',SHOT:'슈팅',GOAL:'골',DRIVE:'드리블 진행',HEADER:'헤더','THROW IN':'스로인',OUT:'아웃','BALL PLAYER BLOCK':'블록','PLAYER SUCCESSFUL TACKLE':'태클 성공'}
const panoramaMark=score=>score.map(num).join(' – ')
const panoramaPicker=(id,d)=>select(id,'원경기',d.clips.map(x=>[x.meta.seq, x.meta.match+'번 · '+x.meta.seq]),d.clips[0].meta.seq)
function panoramaActions(d){
  const t=d.actions
  const q=t.tags
  return cards(stat('기록 원행',num(q.rows),num(q.frames)+'개 시각 · 12종'),
   stat('점수 변화',num(t.main.checkpoints)+'회','입력 골 기준 · 10경기'),
   stat('선수 연결',box(q.person,q.used),'경기·선수 조합 '+num(t.main.players)+'개'),
   stat('진영 교대 생략 시',box(t.noSwap.changedOutcome,d.clips.length)+'경기','승리 팀 또는 무승부가 달라짐','warn'))+
   panel('한 경기에서 두 팀을 끝까지 연결하기',
    `<div class="toolbar">${panoramaPicker('wide-match',d)}${select('wide-method','집계 방식',Object.entries(panoramaMethod),'main')}</div>
     <div class="stack" id="wide-board"></div>`+
    `<p>전반 왼쪽에 있던 팀을 먼저 표시합니다. OUT을 제외하고 같은 경기 전후반에 모두 기록된 선수 ${num(q.seenBoth)}명이 모두 반대편에 표시됐습니다. 홈·원정은 알 수 없습니다.</p>`+
    note('전체 행동 기록을 앱에 직접 입력한 결과입니다. 점수는 기록의 골을 합산했습니다. 각 원경기의 일부분만 담긴 추적 영상으로 득점자를 판독한 결과와 구분합니다.'),
    'SoccerTrack v2 전체 전후반의 골·슈팅·패스 세 종류·프리킥을 앱에 넣고 집계와 CSV를 확인했습니다.')+
    panel('어떤 행을 남겼는지에 따라 달라지는 기록',
      table('같은 자료의 다른 해석',['집계 방식','기록','선수 연결','선수 수 합','슈팅','점수 변경 경기','승무패 변경 경기'],
        Object.entries(panoramaMethod).map(([k,label])=>{
          const o=t[k]
          return [label,num(o.csv),num(o.grouped),num(o.players),num(o.teams.shot),num(o.changedScore),num(o.changedOutcome)]
        }))+
      `<p>배포본에서 같은 프레임에 두 번째 이후로 기록된 행은 ${num(q.extraAtFrame)}개입니다. 그중 모든 항목이 같은 복제 의심 행은 ${num(q.rows-q.distinct)}개입니다. OUT의 진영까지 선수의 팀으로 적용하면 선수·하프 조합 ${num(q.conflicts)}개에 충돌이 생깁니다.</p>`+
      details('동작 종류와 시간 단위',
       table('원자료 12종',['행동','원행','직접 집계'],Object.entries(panoramaKinds).map(([k,title],i)=>[title,num(t.labels[k]),i<6?'사용':'제외']))+
       `<p>원자료의 전반·후반은 각각 0초, 첫 프레임은 1번부터 셉니다. 두 프레임의 정중앙에 놓인 ${num(t.timing.late+t.timing.early)}건은 배포자가 준 번호를 유지했습니다. 패스는 전달 시도 수입니다. 선수 표시가 없는 항목은 팀에만 반영했습니다.</p>`))
}
function watchPanoramaActions(d){
  const a=$('#wide-match'),b=$('#wide-method')
  const update=()=>{
    const row=d.clips.find(x=>x.meta.seq===a.value), t=row.actions, before=t.main, after=t[b.value]
    const changed=after.winner!==before.winner
    $('#wide-board').innerHTML=
      cards(stat('전반',panoramaMark(after.half),'왼쪽 – 오른쪽'),
       stat('종료 시 합계',panoramaMark(after.score),panoramaTeam[after.winner]+(after.winner==='D'?'':' 우세')),
       stat('선수별 기록',num(after.grouped),num(after.players)+'개 선수 조합'),
       stat('교대 반영과 비교',changed?'승무패 변경':panoramaMark(after.score)===panoramaMark(before.score)?'점수 동일':'점수 변경','교대 반영 시 '+panoramaMark(before.score),changed?'warn':''))+
      table('이 경기의 팀별 기록',['집계 소속','골','슈팅','패스 시도','프리킥'],[0,1].map(i=>[b.value==='noSwap'?(i?'오른쪽 진영':'왼쪽 진영'):(i?'전반 오른쪽':'전반 왼쪽'),...['goal','shot','pass','free'].map(k=>num(after.teams[k][i]))]))+
      `<p>원행 ${num(t.tags.rows)}개 · 전후반 모두 보인 ${num(t.tags.swapped)}명의 진영 변경 · 경기 중 골에 따른 점수 변화 ${num(after.checkpoints)}회 확인</p>`
  }
  a.onchange=b.onchange=update
  update()
}

function panoramaTimes(d){
  const t=d.clock
  return cards(stat('원본 프레임',num(t.n),num(t.n*22)+'개 선수 위치'),
    stat('시작 시각 차이',box(t.delayed,d.clips.length)+'경기','컨테이너와 영상 트랙 비교'),
    stat('두 모드 비교 표본',num(t.standard.count+t.detail.count),'원본 화면을 대조해 확인'),
    stat('시차 무시 시',num(t.standard.naive+t.detail.naive),'다른 원본 번호와 연결','warn'))+
    panel('발췌본의 실제 시작 시각',
     table('경기별 시작 시각',['경기','분할','해상도','원본 수','시차','6Hz 표본','6Hz 첫 장 반복','10Hz 표본','10Hz 첫 장 반복'],
       d.clips.map(c=>[num(c.meta.match)+'번',stadiumPop[c.meta.split],c.meta.width+' × '+c.meta.height,num(c.meta.n),
          fmt(c.offset/1e6,3)+'초',num(c.clock.standard.count),num(c.clock.standard.duplicate),num(c.clock.detail.count),num(c.clock.detail.duplicate)]))+
     `<p>앱이 실제로 읽은 사진과 원래 영상 순서의 사진을 같은 크기의 픽셀로 변환해 대조했습니다. 영상이 시작되기 전에 첫 사진이 반복된 시각도 앱에 입력된 횟수에 포함합니다. 추적 지속 시간을 볼 때는 첫 사진과 반복 부분을 제외합니다.</p>`+
     note('전후반 전체의 행동 자료와 발췌본에서 같은 시각을 임의로 이어 붙이지 않았습니다. 전체 기록에 따른 집계는 ‘대학 경기 기록’에서 확인하세요.'),
     '원본 25Hz · 경기당 약 4분 · 기준 선수 22명. 선수 표기 파일과 영상 배포본을 대조했습니다.')
}


function stadium(params){
  const d=D.ground,p=D.panorama
  const views={},bind={}
  const add=(id,title,body,setup=()=>{})=>{views[id]=[title,body];bind[id]=setup}
  if(d.modes.length)stadiumObservations(add,d,params)
  if(D.spacing)attachSpacing(add,D.spacing,params)
  attachSubjects(add,D.subjects,params)
  if(d.board)add('shapes','대형·간격',stadiumControls('st-shapes',d,Object.keys(stadiumPaces),'관측 대형 조건'),()=>watchGroups('st-shapes',d,(g,mode,k)=>groundShapes(g,mode,d.board.groups[k][mode]),params))
  if(p.groups.all)stadiumWide(add,p)
  if(p.lab)stadiumLab(add,p)
  add('limits','방송의 기준 범위',stadiumSources(d),()=>watchGroups('st-source',d,stadiumLimits))
  add('actions','대학 경기 기록',panoramaActions(p),()=>watchPanoramaActions(p))
  add('time','영상 시작 시각',panoramaTimes(p))
  if(p.links)add('link','파노라마 연결',linkSection(p.links),()=>bindLinkStudy(p.links,params))
  page.innerHTML=heading('축구 · 중계와 원거리 영상','카메라 한 대로 전술판에 얼마나 담을 수 있나',
    '방송 경기 9개의 30초 발췌본과 대학 축구 10경기의 고정 영상을 구분했습니다. 같은 경기에서 나온 여러 장면을 경기 수에 중복해서 세지 않습니다.',
    go('camera?view=replays','리플레이 확인'))+
    (D.preview&&(!d.modes.length||!p.groups.all)?note('완료한 입력 검사와 기록 집계를 먼저 볼 수 있습니다. 영상 판독 결과는 각 분석 모드의 전체 자료 검사가 끝난 뒤에만 표시합니다.'):'')+
    studyViews('축구 중계 검사 항목',views,true)+sourceFoot('SoccerNet Game State Reconstruction · SoccerNet-Tracking · SoccerTrack v2')
  connectViews(params,{views,bind})
}


function stadiumObservations(add,d,params) {
 const tab=(key,label,fn,modes=d.modes)=>add(key,label,stadiumControls('st-'+key,d,modes,label),()=>watchGroups('st-'+key,d,fn,params))
 tab('ground','전술판 도달률',groundRates)
 add('strip','30초 복기',groundTimeline(d),()=>connectGroundTime(d,params))
 tab('motion','움직임 연속성',groundMotion)
 if(d.paired)tab('pair','같은 원본 비교',groundPairs,null)
 tab('shots','슈팅 후보',groundEvents)
 if(d.numbers.length)tab('jersey','등번호',groundJersey,d.numbers)
}
const stadiumForm={any5:'한쪽 5명',any8:'한쪽 8명',both5:'양쪽 각 5명',withBall:'양쪽 각 5명과 공'}
const tickLabel=(g,mode)=>g.clips+'개 구간 · '+g.games.length+'개 원경기 · '+stadiumPaces[mode]
function groundRates(g,mode){
  const v=g.modes[mode],q=v.counts
  const tableRows=[['화면 선수',v.player],['추적 IDF1',v.id],['골키퍼 역할',v.keeper],['공 한 개 표기',v.ball]]
  const chain=[['화면 박스 대응',q.found],['경기장 위치 출력',q.xy],['오차 5m 이내',q.within5],['오차 2m 이내',q.within2],['오차 2m와 팀까지',q.side2]]
  const gh=v.ground
  return cards(stat('화면 선수 재현율',pct(v.player.recall),box(q.linked,q.actors)),
    stat('팀과 위치 일치',share(q.side2,q.pitch),box(q.side2,q.pitch)+' · 2m 이내'),
    stat('공 중심 일치',pct(v.ball.recall),box(q.ballHit,q.ball)+' · 단일 공 표기'),
    stat('양 팀 5명과 공',share(q.withBall,q.withBallRef,2),box(q.withBall,q.withBallRef)+' · 동시 관측','warn'))+
    panel('선수를 찾은 뒤 어느 단계에서 놓쳤나',
      bars(chain.map(([label,x])=>[label,ratio(x,q.pitch),box(x,q.pitch)]))+
      `<p>경기장 안에 기준 위치가 있는 선수 ${num(q.pitch)}건을 분모로 유지합니다. 화면 연결 후 좌표까지 나온 ${num(q.xy)}건에서 거리 오차 중앙값은 ${fmt(gh.median,2)}m, 90백분위는 ${fmt(gh.p90,2)}m입니다. 1m 이내는 ${stadiumPair(q.within1,q.pitch)}입니다.</p>`+
      details('팀 표기와 역할을 붙이는 기준',`<p>화면에서 대응된 ${num(q.linked)}건 중 팀을 구분한 ${num(q.votes)}건이 있고, 그중 ${num(q.team)}건이 일치합니다. 앱의 두 색상과 기준 좌우 팀은 각 30초에서 가장 많이 일치하는 쪽으로 단 한 번 맞췄습니다. 구단명이나 공격 방향의 실시간 판독 능력은 별도입니다.</p>`),tickLabel(g,mode))+
    panel('같은 시점에 맞은 선수와 공',
      table('전술 관측의 동시 조건',['필요한 관측','평가 가능한 시점','실제 일치','평가 시점 중','모든 시점 중'],
        Object.entries(stadiumForm).map(([k,name])=>[name,num(q[k+'Ref']),num(q[k]),share(q[k],q[k+'Ref'],2),share(q[k],q.samples,2)]))+
      note('박스가 일치하고 팀이 맞으며 기준 위치와 2m 이내인 선수만 인정합니다. 기준을 통과해도 전원 대형이나 실제 감독 지시까지 확인된 것은 아닙니다.')+
      `<p>전체 ${num(q.samples)}개 표본 중 경기 화면 ${num(q.play)}개, 경기장 자동 보정 ${num(q.mapped)}개입니다.</p>`)+
    panel('화면에 보이는 대상부터 확인',
      performance('화면 판독',tableRows,2)+
      `<p>경기장 좌표 없이 화면에 보이는 선수도 포함합니다. 박스 겹침 비율(IoU) 0.5 이상을 시점별 일대일로 연결합니다. IDF1은 구간 전체에서 추적 번호의 대응을 한 번만 선택해 계산합니다. ${scope}</p>`+
      details('공을 직접 찾은 경우와 짧은 추정',
       table('단일 기준 공의 위치 대응',['판정','출력','일치','출력 중 일치','기준 중 일치'],[
         ['직접 검출',q.direct,q.directHit],['짧은 추정',q.aux,q.auxHit],['전체',q.ballGiven,q.ballHit],['5px 여유',q.ballGiven,q.ball5]
       ].map(([title,n,h])=>[title,num(n),num(h),share(h,n),share(h,q.ball)]))+
       `<p>공 중심이 원래 박스 안에 있는지 확인했습니다. 여러 공이 표기된 ${num(q.multiBall)}개 표본 중 ${num(q.multiGiven)}개에, 표기가 없는 ${num(q.noBall)}개 표본 중 ${num(q.noBallGiven)}개에 출력이 있었습니다. 이 두 경우는 정오 판정을 하지 않았습니다.</p>`))
}

function groundMotion(g,mode){
 const z=g.modes[mode],w=z.windows,x=z.motion
 const contrast=[
   ['화면 위 번호 1초',w['1'].continuous,w['1'].eligible],
   ['화면 위 번호 2초',w['2'].continuous,w['2'].eligible],
   ['번호·소속·위치 1초',x['1'].stable,x['1'].players],
   ['번호·소속·위치 2초',x['2'].stable,x['2'].players]
 ]
 return panel('추적과 위치가 끊기지 않은 시간',
   bars(contrast.map(([k,h,n])=>[k,ratio(h,n),box(h,n)]))+
   table('화면 추적 유지',['길이','선수 구간','첫 위치 확인','끝 위치 누락','끝 번호 변경','중간 끊김','계속 일치'],
   ['0.5','1','2','5'].map(s=>{
     const a=w[s]
     return [s+'초',num(a.eligible),num(a.first),num(a.dropped),num(a.switched),num(a.recovered),countpct(a.continuous,a.eligible)]
   }))+
   `<p>하나의 창 안에서 모든 관측 시점에 같은 기준 선수가 있는 경우를 확인합니다. 화면 위 번호는 지면 좌표가 없어도 인정합니다. 번호·소속·위치는 경기장 기준 위치가 계속 있는 선수 중에서 매 표본 같은 번호로 연결되고 팀과 2m 기준을 통과한 수입니다.</p>`,tickLabel(g,mode))+
   panel('같은 5명씩이 계속 보이나',
    table('양 팀 연속 조건',['길이','전체 창','양 팀 가능','양 팀 일치','공 가능','공 일치','동시 가능','동시 일치'],
     ['1','2'].map(s=>{
       const a=x[s]
       return [s+'초',num(a.frames),num(a.fiveRef),num(a.five),num(a.ballRef),num(a.ball),num(a.jointRef),countpct(a.joint,a.jointRef)]
     }))+
     `<p>각 팀에서 처음부터 끝까지 같은 선수가 5명 이상이어야 합니다. 한 번이라도 놓치거나 다른 사람으로 바뀌면 그 선수의 연속 관측은 실패입니다. 일부 창은 서로 겹칩니다.</p>`)+
   panel('얼마나 어느 쪽으로 달렸는지까지 비교',
    table('두 시점의 위치 변화 오차',['길이','선수 구간','번호·위치 유지','변위 오차 1m 이내','측정한 구간 중','조건부 중앙값','90백분위'],
     ['1','2'].map(s=>{
       const a=x[s]
       return [s+'초',num(a.players),num(a.mapped),num(a.motion1),share(a.motion1,a.mapped),fmt(a.delta.median,2)+'m',fmt(a.delta.p90,2)+'m']
     }))+
    `<p>시작과 끝의 위치 차이로 만든 이동 벡터를 비교합니다. 방향이 틀리면 거리만 같아도 오류가 커집니다. 임시 번호와 위치가 끝까지 이어진 경우에 한해 측정하며 2m나 팀 조건은 걸지 않습니다.</p>`)
}


function groundPairs(g){
 const common=g.common, rows=Object.entries(common)
 return panel('입력 사진이 같은 시각만 비교',
   table('같은 원본 25Hz 사진의 선수를 대조',['분석 주기','공통 화면','선수 재현율','IDF1','팀과 2m','공 중심 일치','양 팀 각 5명과 공'],
   rows.map(([k,v])=>[stadiumPaces[k],num(v.counts.samples),pct(v.player.recall),pct(v.id.f1),
     share(v.counts.side2,v.counts.pitch),pct(v.ball.recall),share(v.counts.withBall,v.counts.withBallRef,2)]))+
   `<p>구간마다 양쪽이 같은 원본 번호를 고른 90장을 확인했습니다. JPEG와 모델 입력의 픽셀 모두 해시가 일치합니다. 시점 사이에 처리한 관측과 카메라 갱신 주기는 서로 다릅니다.</p>`)+
   panel('추가로 찾거나 다시 놓친 대상',
   table('원본별 모드 간 전환',['조건','대상','양쪽 성공','표준만','정밀만','모두 누락','순증감'],
    Object.entries({linked:'박스 일치',within2:'2m 이내',side2:'팀과 2m 이내',ballHit:'공 중심',...stadiumForm}).map(([k,title])=>{
      const v=g.pairs[k]
      return [title,num(v.first+v.second+v.both+v.neither),num(v.both),num(v.first),num(v.second),num(v.neither),num(v.second-v.first)]
    }))+
    `<p>처음 세 항목은 선수 수, 나머지는 화면 수입니다. 각 지표의 자료 조건을 충족한 대상만 셌습니다. 다른 원본 시각을 양쪽에서 한데 모으지 않았습니다.</p>`)
}
function groundEvents(g,mode){
 const s=g.modes[mode].shots
 const q=s.both
 const titles={on:'유효 슈팅',off:'빗나간 슈팅',both:'두 종류 합계'}
 return cards(stat('기준 슈팅',num(q.n),tickLabel(g,mode)),
    stat('2초 이내 일치',box(q.linked,q.n),'발생 시각 기준'),
    stat('2초 뒤까지 인지',box(q.known,q.n),'발생 시각이 맞은 후보 중'),
    stat('시간만 본 대조',box(q.naive,q.n),'항상 15.5초에 표시 · ±0.5초','warn'))+
    panel('공을 찬 시각과 앱에 나타난 시각',
      note('기준 슈팅이 모두 15초대에 모인 발췌본입니다. 시간을 고정해도 일치하는 표본이라서 시간 일치율만으로 실전 성능을 주장할 수 없습니다.',true)+
      table('슈팅 표기와의 시간 차이',['종류','기준','±0.5초','±1초','±2초','±3초','공 3회 연속','연속과 ±2초'],
        Object.entries(titles).map(([key,label])=>{
          const r=s[key]
          return [label,num(r.n),...[.5,1,2,3].map(j=>num(r.windows[j])),num(r.seen3),num(r.matched3)]
        }))+
       `<p>가장 가까운 슈팅 후보 한 건을 대조합니다. ‘인지’는 실제로 후보가 만들어진 관측 시각입니다. ‘공 3회 연속’은 기준 시각 앞뒤 2초에서 적어도 세 표본이 끊기지 않고 공 중심을 맞힌 수입니다.</p>
       <p>골라인 통과가 기준인 ${num(s.line.n)}개는 별도로 두었습니다. 그중 ${num(s.line.linked)}개의 3초 전부터 1초 뒤 사이에 슈팅 후보가 있습니다. 골 성공 여부를 앱이 확인한 수는 아닙니다.</p>`+
       details('출력 중 몇 개가 맞았는지 계산하지 않는 이유',
       `<p>선택 범위의 전체 출력은 슈팅 후보 ${num(s.outputs)}개입니다. 각 구간의 대표 사건 시각만 있고 나머지 동작은 모두 표시된 것이 아닙니다. 다른 후보를 오답으로 분류하거나 정밀도·F1을 계산하지 않습니다. 30초 복기에서 사건별 시각과 그때의 공 관측을 볼 수 있습니다.</p>`))
}
function groundJerseyClock(g,mode){
 const ref=g.modes[mode].shirts
 const c=ref.clock
 if(!c)return ''
 const a=g.modes.standard.shirts.clock, b=g.modes.detail.shirts.clock
 const comparison=(label,key,shared,n)=>[label,num(n),num(a[shared]),num(a[key]-a[shared]),num(b[key]-a[shared]),num(n-a[key]-b[key]+a[shared])]
 const rows=[['30초 중 성공','sec30','sharedEnd',ref.numbers],['사건까지 유지','stable','sharedStable',c.present]]
 const trackRows=[['30초 중 번호 일치',c.retrospective],['사건 시각까지 일치',c.timely],['그때 같은 추적 연결',c.attached],['중간 누락 없이 연결',c.stable]]
 return panel('사건 당시 어느 선수의 번호를 알 수 있었나',
    bars(trackRows.map(([title,n])=>[title,ratio(n,c.present),box(n,c.present)]))+
    `<p>나중에 번호를 맞힌 ${num(c.retrospective-c.timely)}건을 제외했습니다. 당시까지 맞힌 ${num(c.timely)}건 중 ${num(c.timely-c.attached)}건은 마지막 표본에서 같은 선수로 연결되지 않았고, ${num(c.attached-c.stable)}건은 중간에 연결이 끊겼습니다.</p>`+
    table('영상 시작부터 한 번 이상 맞힌 번호',['분석 주기','2초','5초','10초','20초','30초','번호 기준'],
       [['표준',a],['정밀',b]].map(([label,r])=>[label,...[2,5,10,20,30].map(t=>num(r['sec'+t])),num(ref.numbers)]))+
    `<p>30초 전체에서 첫 비교 가능 제안부터 번호가 맞은 추적은 ${num(c.first)}개입니다. 처음에는 틀렸다가 뒤에서 맞는 제안이 나온 추적은 ${num(c.recovered)}개입니다. 나중에 화면에 등장하는 선수도 전체 기준에 포함합니다.</p>`+
    table('같은 기준 추적이 두 모드에서 모두 맞았나',['기준','전체','모두 성공','표준만','정밀만','둘 다 미확인'],rows.map(x=>comparison(...x)))+
    details('추적을 유지한 조건과 분모',`<p>막대는 대표 사건 시각 직전 또는 그 시각의 원본 사진에 있는 번호 주석 기준입니다. 동작을 한 선수 이외에도 화면에 보인 선수가 포함됩니다. 번호가 그 사진에서 읽힌다는 뜻은 아닙니다. 카메라에 잡히지 않은 사건도 원래 시각에 포함합니다.</p><p>시각을 앞당길 때 앱이 실제로 제안한 후보만 남기고, 번호 판독을 뒷받침한 마지막 관측부터 사건까지 화면과 추적 번호가 계속 같고 매번 같은 기준 선수의 상자와 연결돼야 유지로 셉니다. 처리 지연은 포함하지 않았습니다. 정밀 모드는 확인하는 중간 장수가 많습니다.</p>`),
    tickLabel(g,mode)+' · 사건 시각의 선수 추적 '+num(c.present)+'건 · 같은 사람도 구간마다 별도 집계','st-confirm')
}

function groundJersey(g,mode){
 const a=g.modes[mode].shirts, h=a.hint,v=a.single
 return cards(stat('숫자 기준 추적',num(a.numbers),num(a.tracks)+'개 선수 추적 중'),
    stat('실제 제안',num(h.total)+'건','반복 관측 지지'),
    stat('비교 가능한 제안',share(h.right,h.right+h.wrong),box(h.right,h.right+h.wrong)+' · 번호 일치'),
    stat('번호 확인 범위',share(h.rightTracks,a.numbers),box(h.rightTracks,a.numbers)+' · 추적별 한 번'))+
   groundJerseyClock(g,mode)+
   panel('한 번 읽은 숫자와 반복 판독',
   table('등번호 판독 근거',['판독','시도','선수 연결 없음','여러 선수','번호 주석 없음','다른 번호','번호 일치','일치한 추적'],
    [['1회 표결',v],['반복 제안',h]].map(([name,i])=>[name,...['total','unlinked','mixed','unlabeled','wrong','right','rightTracks'].map(k=>num(i[k]))]))+
    `<p>반복 제안의 모든 근거가 같은 기준 선수와 연결돼야 합니다. 여러 화면을 거쳐 제안한 숫자와 팀까지 모두 맞은 수는 ${num(h.withSide)}건입니다. 1회 표결은 숫자 모양과 신뢰도 조건을 통과한 경우만 셉니다. 이름이나 구단은 식별하지 않습니다.</p>`,tickLabel(g,mode))+
   panel('추적 번호가 판독까지 이어진 범위',
    bars([['한 번 이상 화면에 표시',a.seen],['한 번 이상 박스로 연결',a.linked],['비교 가능한 제안 도달',h.reached],['숫자 일치',h.rightTracks]]
     .map(([k,n])=>[k,ratio(n,a.numbers),box(n,a.numbers)]))+
    `<p>기준상 키 70px 이상이면서 가로세로비와 가장자리 조건을 만족한 시점이 3번 이상인 추적은 ${num(a.height)}개입니다. 그중 제안이 맞은 추적은 ${num(h.rightTall)}개입니다. 이 크기 조건은 등을 보이거나 번호가 선명하다는 뜻이 아닙니다.</p>`+
    note('원자료에서 번호는 30초 중 한 번이라도 읽을 수 있었다면 추적 전체에 붙을 수 있습니다. 구간별 임시 번호를 세므로 고유 선수 수와 다릅니다.'))
}


function groundTimeline(d){
 return panel('사건 전후를 1초씩 대조하기',
   `<div class="toolbar" id="st-bar">
      ${select('st-subset','구분',[['test','평가'],['valid','조정'],['train','개발'],['all','전체']],'test')}
      ${select('st-kind','대표 사건',[['all','전체'],['attempt','유효·빗나간 슈팅'],['line','골라인 통과'],['other','기타 장면']],'all')}
      ${select('st-clip','구간',[],'',true)}
      ${stadiumMode('st-pace',d.modes)}
    </div>
    <div id="st-mark"></div>
    <div class="ticker">
     <button type="button" id="st-before">앞 1초</button>
     <input type="range" aria-label="분석 시작 후 초" id="st-range" step="1" min="0" max="29" value="15">
     <button type="button" id="st-after">뒤 1초</button>
    </div>
    <div id="st-map"></div>
    <div id="st-current" aria-live="polite"></div>
    <div id="st-list"></div>`,
   '각 열은 시간순 한 구간의 집계입니다. 원본 화면·선수 실명은 보고서에 포함하지 않습니다.')
}
function connectGroundTime(d,params){
 const tick=$('#st-range'),clip=$('#st-clip'),mode=$('#st-pace'),set=$('#st-subset'),kind=$('#st-kind')
 const filter=k=>!k?'other':k==='line'?'line':'attempt'
 const find=key=>d.clips.find(r=>r.key===key)
 const chosen=find(params.get('clip'))
 if(chosen)set.value=chosen.split
 if(d.modes.includes(params.get('mode')))mode.value=params.get('mode')
 const labels=[['화면 선수','linked','actors'],['팀과 2m','side2','pitch'],['공 중심','ballHit','ball'],['양 팀과 공','withBall','withBallRef']]
 let current,series
 const show=()=>{
   const sec=+tick.value,v=series[sec]
   $('#st-before').disabled=sec===0
   $('#st-after').disabled=sec===29
   tick.setAttribute('aria-valuetext',sec+'초부터 '+(sec+1)+'초 전까지')
   const mark=$('#st-map')
   mark.querySelectorAll('[data-sample]').forEach(el=>el.classList.toggle('picked',+el.dataset.sample===sec))
   const link='stadium?view=strip&clip='+current.key+'&mode='+mode.value+'&second='+sec
   $('#st-current').innerHTML=`<div class="line"><h3>${sec}–${sec+1}초</h3>${go(link,'이 시각 링크')}</div>`+
    cards(...labels.map(([label,k,y])=>stat(label,box(v[k],v[y]),v[y]===0?'평가할 기준 없음':share(v[k],v[y]))))+
    `<p>분석 ${num(v.samples)}회 중 경기 화면 ${num(v.play)}회, 보정 ${num(v.mapped)}회. 지면 위치가 확인된 선수 ${num(v.xy)}건 중 2m 안쪽 ${num(v.within2)}건, 소속까지 일치 ${num(v.side2)}건입니다.</p>`
 }
 const draw=(reset=true)=>{
   current=find(clip.value)
   if(!current)return
   const active=current.modes[mode.value]
   const s=active.shot
   const at=Math.floor(current.anchor)
   if(reset)tick.value=String(at)
   series=active.bins.map(row=>Object.fromEntries(d.fields.map((k,j)=>[k,row[j]])))
   let shot='대표 사건이 슈팅이나 골이 아니어서 후보의 정오는 판정하지 않았습니다.'
   if(current.kind==='line')shot='골라인 통과 3초 전부터 1초 뒤 사이의 슈팅 후보 '+num(s.inWindow)+'개입니다.'
   if(filter(current.kind)==='attempt')shot=s.occurred==null?'앞뒤 2초 안에 슈팅 후보가 없습니다.':
      '가장 가까운 후보의 발생 시각은 '+fmt(current.anchor+s.occurred,3)+'초, 인지 시각은 '+fmt(current.anchor+s.available,3)+'초입니다.'
   $('#st-mark').innerHTML=note(`기준 ${fmt(current.anchor,3)}초 · ${phaseLabel(current.action)} · ${current.shown?'화면 표시':'화면 미표시'} · 전체 후보 ${num(s.output)}개. ${shot}`)
   const html=labels.map(([title,n,b])=>`<span>${title}</span>`+
    series.map((r,i)=>{
      const v=ratio(r[n],r[b])
      return `<span class="st-dot ${i===at?'event':''} ${v===null?'unknown':''}" data-sample="${i}" title="${i}초 · ${title} ${r[n]}/${r[b]}"><i style="height:${v===null?0:Math.max(0,Math.min(100,v*100))}%"></i></span>`
    }).join('')).join('')
   $('#st-map').innerHTML=`<div class="st-timebar" aria-hidden="true">${html}</div>
       <p class="small">왼쪽 0초부터 오른쪽 29초까지 한 칸씩 표시합니다. 높이는 기준 중 일치 비율, 사선은 기준 없음, 주황 밑줄은 사건, 테두리는 선택한 초입니다. 아래 펼침표에 같은 값이 있습니다.</p>`
   $('#st-list').innerHTML=details('30초 전체 대조표',table('초별 원경기 판독',['구간 시작','경기 화면','화면 선수','팀과 2m','공 중심','양 팀과 공'],series.map((r,i)=>[num(i)+'초'+(i===at?' · 기준':''),box(r.play,r.samples),...labels.map(([,n,b])=>box(r[n],r[b]))])))
   show()
 }
 const update=key=>{
   const rows=d.clips.filter(r=>(set.value==='all'||r.split===set.value)&&(kind.value==='all'||filter(r.kind)===kind.value))
   clip.replaceChildren(...rows.map(r=>new Option('경기 '+r.game+' · '+r.key+' · '+(stadiumLabels[r.action]||r.action),r.key)))
   if(rows.some(r=>r.key===key))clip.value=key
   if(!rows.length){
      $('#st-mark').innerHTML=note('이 조건에 맞는 구간이 없습니다.')
      for(const id of ['#st-map','#st-current','#st-list'])$(id).replaceChildren()
      tick.disabled=$('#st-before').disabled=$('#st-after').disabled=true
      return
   }
   tick.disabled=false
   draw()
 }
 tick.oninput=show
 clip.onchange=()=>draw()
 mode.onchange=()=>draw(false)
 set.onchange=kind.onchange=()=>update(clip.value)
 $('#st-before').onclick=()=>{tick.value=String(+tick.value-1);show()}
 $('#st-after').onclick=()=>{tick.value=String(+tick.value+1);show()}
 update(chosen?.key)
 if(chosen&&/^\d{1,2}$/.test(params.get('second')||'')){
   tick.value=String(Math.min(29,Number(params.get('second'))))
   show()
 }
}


function choosePanorama(data){
 const keys=['test','validation','train','all']
 return [...keys.map(k=>[k,stadiumPop[k]+' · '+data.groups[k].clips+'경기']),...data.clips.map(c=>[c.meta.seq,c.meta.match+'번 · '+stadiumPop[c.meta.split]+' · '+c.meta.seq])]
}
const stadiumSize=['6px 미만','6–10px 미만','10–16px 미만','16px 이상']
const stadiumTimeFrames=['0.5','1','2','5']
const stadiumContinuity=(v,t)=>ratio(v.windows[t].continuous,v.windows[t].eligible)

function stadiumWide(add,p){
 add('wide','파노라마 추적',`<div class="toolbar">
    ${select('st-wide-case','고정 카메라',choosePanorama(p),'test')}
    ${stadiumMode('st-wide-mode',Object.keys(stadiumPaces))}
  </div>
  <div id="st-wide-main" class="stack"></div>`,()=>{
   const selected=$('#st-wide-case'), speed=$('#st-wide-mode')
   const draw=()=>{
     const k=selected.value, m=speed.value
     const q=p.groups[k]||p.clips.find(c=>c.meta.seq===k).video
     const z=q.modes[m].all
     const rows=['standard','detail'].map(key=>[stadiumPaces[key],q.modes[key].common])
     const bias=z.player.tp-z.naive
     $('#st-wide-main').innerHTML=
      cards(stat('선수 위치 재현율',pct(z.player.recall,2),box(z.player.tp,z.player.ref)),
            stat('추적 IDF1',pct(z.identity.f1,2),num(z.ids)+'개 임시 번호'),
            stat('1초 추적 유지',pct(stadiumContinuity(z,'1'),2),box(z.windows['1'].continuous,z.windows['1'].eligible)),
            stat('시각 교정에 따른 차이',num(bias)+'건','동일 출력에서 일치 수의 차이'))+
      panel('어떤 크기의 선수를 놓치나',
       bars(z.bins.map((v,i)=>[stadiumSize[i],ratio(v.hit,v.n),box(v.hit,v.n),'',2]))+
       performance('선수 크기와 일대일 기준',[['박스 IoU 0.5',z.player],['박스 IoU 0.3',z.relaxed],['추적 IDF1',z.identity]],2)+
       `<p>기준 박스를 입력 폭 1,280px에 맞춰 나눈 선수 키입니다. 전체 ${num(z.samples)}개 시점 중 경기 화면으로 처리한 ${num(z.play)}개와 보정한 ${num(z.maps)}개를 확인했습니다. 화면에서 위치가 맞은 선수만 보면 두 박스 하단 중심의 오차 중앙값은 기준 선수 키의 ${pct(z.foot.median)}입니다.</p>`,
       '선택한 '+num(q.clips)+'경기의 발췌 구간입니다. 매번 22명을 대상으로 합니다. 공과 심판의 기준 위치는 쓰지 않았습니다.')+
      panel('번호가 끊긴 이유',
       table('고정 카메라의 시간 창',['길이','대상 창','시작 때 찾음','끝 누락','번호 변경','도중 끊김','계속 유지'],
        stadiumTimeFrames.map(t=>{
          const w=z.windows[t]
          return [t+'초',num(w.eligible),num(w.first),num(w.dropped),num(w.switched),num(w.recovered),countpct(w.continuous,w.eligible)]
        }))+
       `<p>한 번이라도 다른 위치와 연결하거나 같은 선수의 번호가 바뀌면 계속 유지한 수에서 제외합니다. 창은 분석할 때마다 시작해 인접 구간과 겹칩니다.</p>`)+
      panel('같은 원본 사진에서 두 주기 대조',
       table('고정 영상 동일 번호',['주기','공통 원본','위치 일치','출력','기준','재현율','IDF1'],
        rows.map(([label,x])=>[label,num(x.samples),num(x.player.tp),num(x.player.pred),num(x.player.ref),pct(x.player.recall),pct(x.identity.f1)]))+
       table('같은 시각 선수별 판정',['두 주기 모두 일치','표준만','정밀만','둘 다 누락'],[[q.joint.both,q.joint.standard,q.joint.detail,q.joint.none].map(num)])+
       `<p>공통 원본 ${num(q.shared)}장을 비교할 때 매번 같은 선수까지 연결하는지 확인했습니다. 맨 첫 원본은 한 번만 남겼습니다. 위의 크기별 진단은 각 주기 전체, 연속 추적은 첫 원본과 반복 부분을 제외한 표본 수입니다.</p>`)
   }
   selected.onchange=speed.onchange=draw
   draw()
 })
}
const wideArm={app:'A 현재 앱',whole:'B 전체 한 장',tiles:'C 원본 5분할',linked:'D 연결 방식 선택',live:'E 실시간 추정',review:'F 복기 보간'}
const wideMethod={current:'기존 연결','location-short':'위치 0.75초','location-long':'위치 1.5초',
  'velocity-short':'속도 0.75초','velocity-long':'속도 1.5초','color-short':'색상·속도 0.75초','color-long':'색상·속도 1.5초'}
function stadiumLab(add,p){
 const lab=p.lab
 const pairKeys=Object.keys(lab.groups.test.paired)
 add('tiles','화면 분할 실험',`<div class="toolbar">
      ${select('wide-set','경기',choosePanorama(p),'test')}
      ${select('wide-span','추적 시간',stadiumTimeFrames.map(s=>[s,s+'초']),'1')}
      ${select('wide-contrast','같은 사람 비교',pairKeys.map(k=>[k,k.split('-').map(i=>wideArm[i]).join(' → ')]),'whole-tiles',true)}
   </div><div id="wide-result" class="stack"></div>`,()=>{
   const set=$('#wide-set'),span=$('#wide-span'),pick=$('#wide-contrast')
   const draw=()=>{
     const q=lab.groups[set.value],z=q.variants,t=span.value,k=pick.value, both=q.paired[k]
     const [l,r]=k.split('-')
     const arms=lab.arms
     const head=arms.map(name=>[wideArm[name],z[name]])
     const left=z[l],right=z[r]
     $('#wide-result').innerHTML=
      cards(stat('선수 위치 F1',pct(left.player.f1,2)+' → '+pct(right.player.f1,2),wideArm[l]+' → '+wideArm[r]),
        stat('1초간 새로 유지',num(both.second.second),'반대로 끊긴 창 '+num(both.second.first)),
        stat('위치 추가 일치',num(both.screen.second),'반대로 놓친 시점 '+num(both.screen.first)),
        stat('대상',num(q.clips)+'경기',num(left.player.ref)+'개 위치 · 6Hz'))+
      panel('같은 시각에 선수와 번호를 확인',
       table('각 방식의 원거리 선수 연결',['조건','정밀도','재현율','F1','IDF1',t+'초 유지','번호 변경','위치 출력'],
        head.map(([name,v])=>[name,pct(v.player.precision,2),pct(v.player.recall,2),pct(v.player.f1,2),
          pct(v.identity.f1,2),pct(stadiumContinuity(v,t),2),num(v.flips),num(v.player.pred)]))+
       note('A는 앱 기본 설정입니다. B와 C에서 앱의 보조 선수 모델로 전체와 5분할을 비교했습니다. 둘 다 화면 보류를 끄고 심판·벤치 인원이 잡혀도 선수 오검출로 남겼습니다. C와 D는 박스가 같고 번호 연결만 바꿀 수 있습니다.')+
       `<p>각 구간에서 반복되는 첫 원본과 그 복제는 모두 제외했습니다. 크기별 효과는 1,280px 폭 기준으로 비교합니다. 번호 변경은 0.55초 내 다시 잡은 같은 사람의 임시 번호가 바뀐 수입니다.</p>`)+
      panel('어느 쪽에서 새로 놓쳤는가',
       table('동일 선수의 두 조건 대조',['단위','모두 성공','앞 방식만','뒤 방식만','둘 다 누락'],
        [['선수 위치',both.screen],['1초 유지',both.second]].map(([s,v])=>[s,num(v.both),num(v.first),num(v.second),num(v.neither)]))+
       table('입력에서 보이는 선수 높이',['키','총 위치',wideArm[l],wideArm[r]],
        left.bins.map((a,i)=>[stadiumSize[i],num(a.n),countpct(a.hit,a.n),countpct(right.bins[i].hit,a.n)])))+
      panel('보완한 위치 중 실제로 맞은 수',
       table('측정과 별도인 보완 결과',['방식','추가 표시','추가 점 일치','추가 점 정밀도','D 대비 순증가','1초 유지 순증가'],
        ['live','review'].map(key=>{
          const v=z[key],e=v.extra
          return [wideArm[key],num(e.pred),num(e.hit),share(e.hit,e.pred),num(v.player.tp-z.linked.player.tp),
                    num(v.windows['1'].continuous-z.linked.windows['1'].continuous)]
        }))+
       `<p>E는 직전 세 번의 관측을 이용해 다음 두 표본까지 이어 봅니다. F는 나중에 같은 번호로 다시 찾은 경우 중간에 비어 있는 최대 두 점을 채웁니다. 화면마다 박스를 다시 일대일 연결하므로 추가 점 일치와 전체 순증가는 다를 수 있습니다.</p>`+
       details('선택 기준과 두 조정 경기 결과',
        table('조정용 두 경기의 평균',['방식','IDF1 평균','1초 유지율 평균','선택'],
          Object.entries(lab.candidates).map(([name,s])=>[wideMethod[name],pct(s.id,2),pct(s.continuous,2),name===lab.chosen?'선택':'—']))+
        `<p>2·10번 경기로 IDF1 평균을 최대화하고 같으면 1초 유지율을 적용했습니다. 나머지 6경기는 개발, 7·9번 두 경기만 마지막 평가입니다. 실제 방송에서 같은 효과가 있을지는 별도입니다.</p>`),
       '선택한 선수 연결 방식은 '+wideMethod[lab.chosen]+'입니다. 측정하지 않은 위치는 추정과 따로 두었습니다.')
   }
   set.onchange=span.onchange=pick.onchange=draw
   draw()
 })
}


const gsBoardName={
  R:'기준 좌표',V:'현재 앱',B:'대응 선수만',S:'팀·역할 제공',X:'위치 제공',SX:'팀·역할·위치 제공'
}
function groundShapes(g,mode,views){
  const base=views.R
  const b=base.counts
  const result=views.V
  const a=result?.agreement
  const rows=[['필드 선수 4명 이상',b.width],['필드 선수 5명 이상',b.depth],
    ['필드 선수 10명',b.ten],['대형 비교 가능',b.ranked],['1위 뚜렷함',b.clear],['뚜렷하고 하나만 통과',b.solved]]
  const counts=Object.entries(views).map(([k,v])=>[gsBoardName[k],v.counts])
  let view=cards(stat('기준 좌표로 순위 가능',share(b.ranked,b.samples),box(b.ranked,b.samples)+' · 팀별 시점'),
     stat('뚜렷한 1위',share(b.clear,b.samples),box(b.clear,b.samples)+' · 기준 좌표'),
     stat('여러 대형이 기준 통과',share(b.several,b.ranked),box(b.several,b.ranked)+' · 8m 이내','warn'),
     stat('순위가 한 번도 안 나옴',num(base.noRank)+'구간',num(g.clips)+'개 방송 발췌본 중'))+
    panel('화면 안에서 대형을 구분할 수 있는 범위',
     note('기준 좌표를 전술판에 입력한 결과입니다. 원래 화면의 선수를 정확히 알더라도 다른 위치에 있거나 안 보이는 선수는 채워 넣지 않았습니다.')+
     bars(rows.map(([k,v])=>[k,ratio(v,b.samples),box(v,b.samples),'',2]))+
     `<p>카메라 정보와 경기장 안 좌표가 있는 필드 선수로 두 팀을 따로 셌습니다. 10명 미만은 ${num(b.partial)}건, 10명 초과는 ${num(b.extra)}건입니다. 10명이 보였지만 폭 15m와 길이 12m 중 최소 한 가지가 부족한 ${num(b.narrow)}건은 순위가 없습니다.</p>`+
     details('순위와 계획 통과의 차이',
      `<p>1위의 평균 배치 오차가 8m 이내이고 2위가 0.6m 이상 멀어야 뚜렷한 1위입니다. 여러 대형이 동시에 8m 이내일 수 있습니다. 1위가 뚜렷하고 통과한 대형도 하나뿐인 시점은 ${num(b.solved)}건입니다.</p>`+
      table('기준 배치의 1순위 횟수',['1위 배치','팀별 시점','순위 가능 시점 중'],Object.entries(base.ranks).sort((a,b)=>b[1]-a[1]).map(([k,v])=>[esc(k),num(v),share(v,b.ranked)]))+
      `<p>진영은 주석을 참조했습니다. 전술판에 있는 12가지 기준 배치 중 가장 가까운 모양입니다. 실제 등록 포지션이나 감독의 전술 선택을 확인하지 못합니다.</p>`),tickLabel(g,mode))
  if(!result)return view+note('영상에서 실제로 찾아낸 선수로 계산한 대형·간격은 해당 모드 전체 대조가 끝나면 표시합니다.')
  const alternatives=Object.entries(views).filter(([k])=>k!=='R')
  const ranges=(title,key)=>table(title,['조건','기준','계산 가능','3m 이내','절대오차 중앙값','90백분위','차이 평균','기준선 같은 쪽'],
    alternatives.map(([k,z])=>{
     const x=z.ranges[key]
     return [gsBoardName[k],num(x.ref),num(x.both),countpct(x.inside,x.ref),fmt(x.median,2),fmt(x.p90,2),fmt(x.signedMean,2),countpct(x.agreed,x.both)]
    }))
  view+=panel('실제 영상에서 얻은 대형과 같은가',
    cards(stat('앱에서 순위 가능',box(result.counts.ranked,b.samples),'전체 팀 시점'),
          stat('양쪽 모두 가능',box(a.both,b.ranked),'기준 순위 중'),
          stat('같은 10명·1위 일치',box(a.sameBest,b.ranked),'화면상의 대응까지 확인'),
          stat('뚜렷한 1위와 선수 일치',box(a.clearExact,a.clearRef),'기준 1위가 뚜렷한 경우'))+
    table('대형 비교 후보',['입력','필드 선수 10명','순위 가능','1위 뚜렷','여러 대형 통과','뚜렷하고 하나만 통과'],
      counts.map(([title,q])=>[title,...['ten','ranked','clear','several','solved'].map(k=>num(q[k]))]))+
    table('기준 대형과 현재 판정',['입력','양쪽 순위 가능','같은 10명','1위 일치','기준 1위가 상위 3개','기준 1위 계획 통과','그중 여러 대형'],
      alternatives.map(([k,v])=>{
       const r=v.agreement
       return [gsBoardName[k],num(r.both),num(r.same),num(r.best),num(r.top3),countpct(r.plan,r.clearRef),num(r.planSeveral)]
      }))+
    `<p>앱에서 순위를 냈지만 기준에서는 대조하지 못한 경우가 ${num(a.extra)}건, 그 반대가 ${num(a.missing)}건입니다. 기준의 뚜렷한 1위를 가상의 목표로 정해 통과 여부도 비교했습니다.</p>`+
    note('‘현재 앱’만 실제 판독입니다. ‘대응 선수만’은 화면 위치가 맞는 선수로 제한한 사후 진단입니다. 이어지는 세 행은 이들 중 팀·역할, 위치, 두 항목을 각각 기준값으로 바꿔 계산합니다.'))+
   panel('관측된 선수들의 좌우 폭과 전후 길이',
      `<h3>좌우 폭 · 4명 이상</h3>`+ranges('관측 폭 비교','width')+
      `<h3>전후 길이 · 5명 이상</h3>`+ranges('관측 길이 비교','depth')+
      `<p>단위는 m입니다. 3m 이내의 분모는 전체 기준, 오차 통계의 분모는 둘 다 계산할 수 있던 시점입니다. 차이 평균이 음수면 실제 화면의 선수 범위보다 좁게 측정했습니다. 기준선은 폭 36m 이상, 길이 30m 이하입니다. 작전의 다른 소유·공격 조건은 이 비교에 넣지 않았습니다.</p>`)
  return view
}

