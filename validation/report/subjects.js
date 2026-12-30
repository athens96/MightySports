const subjectPop = {test:'시험',valid:'검토',train:'학습'}
const subjectEvents = {wall:'수비벽 위치',direct:'직접 프리킥',corner:'코너킥'}
const subjectPhase = {actions:'원 장면',replays:'재노출',all:'원 장면과 재노출'}
const subjectMethods = {screen:'화면 배치',pitch:'지면 추가',change:'지면 추가 − 화면 배치',
 'app-owner':'앱 · 소유자','app-nearest':'앱 · 가까운 선수','pitch-owner':'추가 보정 · 소유자','pitch-nearest':'추가 보정 · 가까운 선수'}
const subjectField = {mapped:'추가 보정 통과',ball:'공 표시',play:'경기 화면'}
const subjectName = k => esc(stadiumLabels[k]||({'Throw-in':'스로인','Ball out of play':'공 나감','Indirect free-kick':'간접 프리킥','Goal kick':'골킥','Red card':'퇴장','Yellow->red card':'경고 누적 퇴장'}[k])||k)
const photoF = q=>share(q.tp*2,q.pred+q.ref)
const photoRate = (x,n)=>box(x,n)+' · '+share(x,n)

function subjectSources(s){
  const q=s.counts
  const mixed=s.links.filter(x=>x.part!==x.origin)
  return cards(stat('기준 사진',num(q.n)+'장',num(q.games)+'경기 · 960×540'),
        stat('선수 상자',num(q.players),'골키퍼 포함 · 심판 제외'),
        stat('공 상자',num(q.balls),'공이 여럿인 장면도 포함'),
        stat('수비벽 사진',num(q.marked)+'장',num(q.walls)+'개 상자'))+
    panel('같은 장면을 두 자료에서 찾았나',
        note('선수와 공을 찍은 사진을 대회, 경기, 전후반, 사건 순번, 원 시각과 재노출 시각으로 연결했습니다. '+num(s.originals)+'경기 사진 표기 중 선을 확인할 수 있는 '+num(q.games)+'경기가 겹칩니다.')+
        bars([['원래 짝',ratio(q.paired,q.rotated),box(q.paired,q.rotated)],['다음 사진으로 이동',ratio(q.shift,q.rotated),box(q.shift,q.rotated),'warn']])+
        `<p>같은 이름의 선 두 곳 이상에서 점이 8픽셀 안에 닿아야 확인으로 셌습니다. 같은 경기에서 한 장 뒤로 민 대조에 쓸 수 있는 ${num(q.rotated)}장입니다. 전체에서는 ${photoRate(q.anchors,q.n)}이며 선이 모자란 사진도 검출 평가에 남겼습니다.</p>`,
        '선수·공·수비벽의 화면 위치와 경기장 선을 따로 대조했습니다.')+
    panel('새 분류기를 학습할 때 제외한 경기',
        table('두 배포본의 분할 대조',['선 자료','사진 표기','경기','사진','원 장면','수비벽 있음','별도 모델'],
          s.links.map(r=>[subjectPop[r.part],subjectPop[r.origin],num(r.games),num(r.n),num(r.actions),num(r.marked),r.part===r.origin?'포함':'제외']))+
        `<p>학습과 검토가 뒤바뀐 ${num(sum(mixed,'games'))}경기 ${num(sum(mixed,'n'))}장은 새 분류기에서 제외했습니다. 시험에는 ${num(s.scope.test.games)}경기 ${num(s.scope.test.same)}장이 남았습니다. 같은 경기의 반복 JPEG는 학습 ${num(s.scope.train.duplicates)}장, 시험 ${num(s.scope.test.duplicates)}장입니다. 분할 간 같은 파일은 발견되지 않았습니다. 사전학습 자료의 겹침은 별도입니다.</p>`)+
    panel('시각이 일치한다고 같은 경기인가',
       table('사건표와 사진의 연결',['사진 구분','사진','같은 경기','인접 경기로 이동','다른 경기에도 같은 기록'],
         s.photos.map(x=>[subjectPhase[x.image],num(x.n),num(x.same),num(x.other),num(x.multiple)]))+
       `<p>사건표 ${num(s.games)}경기 ${num(s.events)}건에서 전후반·밀리초·사건 이름으로 찾았습니다. 같은 경기에서 찾은 사진은 모두 ${num(s.actions+s.replays)}장이고 그중 공통 평가에 연결한 사진이 ${num(q.n)}장입니다.</p>`+
       table('영상 대표 사건과 사건표',['시간 차이','영상 구간','후보 있음','한 경기만 가능','여러 경기 가능','같은 두 경기의 최대 일치'],
         s.shifts.map(x=>[x.window?'±'+num(x.window)+'ms':'정확히',num(x.n),num(x.matched),num(x.unique),num(x.multiple),num(x.best)]))+
       note('30초 영상에는 원래 경기 번호가 서로 달라 시각만으로 대조했습니다. ±1초에서는 우연히 겹치는 후보가 많습니다. 두 출처가 완전히 독립이라고 가정하지 않습니다.',true))
}

function subjectPeople(r){
  const human = (id,label)=>[label,num(r[id+'_linked']),num(r[id+'_out']),num(r.people),share(r[id+'_linked'],r[id+'_out']),share(r[id+'_linked'],r.people),share(2*r[id+'_linked'],r[id+'_out']+r.people)]
  return cards(stat('사진',num(r.images),num(r.playing)+'장 경기 화면'),
    stat('선수 상자 일치',share(r.final_linked,r.people),box(r.final_linked,r.people)),
    stat('팀 관계 판독 가능',share(r.team_votes,r.team_pairs),box(r.team_votes,r.team_pairs)+'쌍'),
    stat('판독한 팀 관계 일치',share(r.team_correct,r.team_votes),box(r.team_correct,r.team_votes)+'쌍'))+
    panel('한 장에서 선수를 몇 명이나 찾았나',
       table('검출 단계별 선수',['단계','일치','출력','기준','정밀도','재현율','F1'],[
           human('raw','검출 직후'),human('rounded','정수 반올림'),human('final','앱에 표시')])+
       table('역할 대조',['역할','일치','출력','기준','정밀도','재현율'],[
           ['골키퍼',r.final_keepHit,r.final_keepOut,r.keepers],['심판',r.final_officialHit,r.final_officialOut,r.refs]
       ].map(([k,t,p,n])=>[k,num(t),num(p),num(n),share(t,p),share(t,n)]))+
       `<p>골키퍼 ${num(r.keepers)}개 중 ${num(r.final_keepBox)}개는 선수 위치로 연결됐고, 그중 ${num(r.final_keepHit)}개는 역할도 맞았습니다. 사진 한 장씩 분석을 초기화했습니다. 연속 장면의 추적 번호나 등번호는 평가하지 않습니다.</p>`,
       '두 상자가 합친 면적의 절반 이상 겹친 경우만 일대일로 연결합니다. 한 명을 두 번 찾으면 출력이 하나 더 생깁니다.')+
    panel('같은 팀인지 구분하려면',
       bars([['두 선수 모두 검출',ratio(r.team_linked,r.team_pairs),box(r.team_linked,r.team_pairs)],
             ['팀 구분도 가능',ratio(r.team_votes,r.team_pairs),box(r.team_votes,r.team_pairs)],
             ['관계까지 일치',ratio(r.team_correct,r.team_pairs),box(r.team_correct,r.team_pairs)]])+
       `<p>팀을 구분한 쌍 중 같은 팀은 ${photoRate(r.team_same,r.team_together)}, 상대 팀은 ${photoRate(r.team_unequal,r.team_split)}가 맞았습니다. 한 화면에서 만들 수 있는 모든 선수 쌍을 셌습니다. 같은 선수가 여러 번 들어갈 수 있습니다.</p>`,
       '색상 코드가 서로 바뀌어도 둘의 관계가 같으면 맞게 봅니다. 팀 미정은 보류합니다.')
}

function subjectBall(r){
  const methods=[['joint','선수와 함께 검출'],['special','별도 공 검출'],['any','후보 중 하나라도 일치'],['top','최고 점수 한 개'],['final','실제 표시 한 개']]
  return cards(stat('공 하나 표기',num(r.one)+'장',num(r.images)+'장 중'),
      stat('공 하나 중 표시',share(r.final_offered,r.one),box(r.final_offered,r.one)),
      stat('표시한 공이 맞음',share(r.final_hit,r.final_offered),box(r.final_hit,r.final_offered)),
      stat('공 하나 중 위치 일치',share(r.final_hit,r.one),box(r.final_hit,r.one)))+
    panel('공을 못 찾았나, 후보를 잘못 골랐나',
       table('공 후보와 최종 표시',['단계','한 개 이상 제안한 사진','상자 안','5px 여유','전체 정답 중'],
        methods.map(([k,label])=>[label,num(r[k+'_offered']),num(r[k+'_hit']),num(r[k+'_loose']),share(r[k+'_hit'],r.one)]))+
       `<p>맞는 후보가 있었지만 최종 표시가 맞지 않은 사진이 ${num(r.lost)}장입니다. 후보가 하나도 맞지 않았는데 최종 표시가 맞은 경우는 ${num(r.new)}장입니다. 여러 후보 중 정답을 나중에 고르는 방식은 도달 가능성을 살피는 용도로만 씁니다.</p>`,
       '공 하나만 표시된 사진에서 공 중심을 비교했습니다. 표기 0개와 여러 개인 장면은 따로 확인합니다.')+
    panel('공 표기와 출력 수',
       table('공 표기 수별 결과',['공 상자','사진','앱 표시','표시 비율'],[
          ['0개',r.none,r.noneOut],['1개',r.one,r.final_offered],['여러 개',r.multiple,r.multipleOut]
       ].map(([k,n,x])=>[k,num(n),num(x),share(x,n)]))+
       note('공 표기가 없는 사진에는 가림과 누락이 있을 수 있어 표시 전부를 오탐으로 세지 않습니다.'))
}

function subjectSupport(r){
  const steps=[['벽 상자 안에 세 명 이상',r.trio],['그중 세 명 이상 검출',r.found],['세 명 이상 팀 코드 있음',r.labelled],['공 위치까지 일치',r.withBall]]
  return cards(stat('벽을 표시한 사진',num(r.wall),num(r.walls)+'개 상자'),stat('공 하나 표기',num(r.wallBall),box(r.wallBall,r.wall)),
      stat('공까지 맞힌 사진',num(r.wallHit),box(r.wallHit,r.wallBall)),stat('세 명·팀·공 동시 확인',share(r.withBall,r.wall),box(r.withBall,r.wall)))+
     panel('수비벽을 볼 조건을 얼마나 갖췄나',
       (r.wall?bars(steps.map(([label,n])=>[label,ratio(n,r.wall),box(n,r.wall)])):note('선택한 조건에 수비벽 표시가 없습니다.'))+
        note('상자 안에 중심이 들어온 선수를 셉니다. 겹쳐 보이는 공격수도 들어올 수 있고 세 명의 팀이 같다는 보장도 없습니다. 벽 위치 자체는 별도 비교에서 확인할 수 있습니다.',true)+
        go('stadium?view=subjects&topic=wall','수비벽 상자 채점'),
        '선수가 여러 명이어도 사진은 한 번씩 셉니다. 한 사진의 서로 다른 수비벽을 합치지 않습니다.')
}


function subjectComparison(s,kind,part,source){
  const wall=kind==='wall'
  const rows=s.rows.filter(r=>r.part===part&&r.kind===kind&&r.source===source)
  const trained=rows.filter(r=>['screen','pitch'].includes(r.model))
  const base=trained.find(r=>r.model==='screen'), extra=trained.find(r=>r.model==='pitch')
  const main=source===(wall?'all':'actions')
  const stats=rows.map(x=>[subjectMethods[x.model],num(x.tp),num(x.pred),num(x.ref),share(x.tp,x.pred),share(x.tp,x.ref),photoF(x),pct(x.ap)])
  let content=cards(stat('대상 사진',num(base.n),subjectPop[part]+' · '+subjectPhase[source]),
             stat(wall?'벽 사진':'해당 사건',num(base.photos),wall?num(base.ref)+'개 상자':subjectEvents[kind]),
             stat('화면 배치 F1',photoF(base),box(base.tp,base.ref)+' 일치'),
             stat('지면 추가 F1',photoF(extra),box(extra.tp,extra.ref)+' 일치'))+
      panel(subjectEvents[kind]+'을 얼마나 찾았나',
        table('입력별 위치 또는 사건 일치',['방법','일치','알림','기준','정밀도','재현율','F1','AP'],stats)+
        `<p>${scope} AP는 같은 표 수를 함께 처리한 순위 지표입니다. 최고 후보 하나의 순위만 평가하고 후보가 없는 정답도 분모에 남깁니다.</p>`+
        (wall?note('앱은 움직임을 확인해야 수비벽을 표시합니다. 표의 네 가지 앱 조건에서는 같은 사진이 0.8초 동안 정지해 있다고 가정했습니다. 실제 영상에 이 정도로 반응한다는 뜻은 아닙니다.',true):
        note('원 사건 이름을 사진에서 추정하는 비교 실험입니다. 재노출에서도 원 사건 이름을 썼습니다. 킥이나 공 접촉이 그 순간 화면에 보이는지는 알 수 없습니다.',source!=='actions'))+
        `<p>화면 배치는 선수 상자, 팀 관계, 공과 화면 배치를 사용합니다. 지면 추가는 경기장 선으로 위치를 보완하고, 보정이 기준을 넘지 못하면 앱 좌표를 씁니다. 두 방법 모두 별도 실험입니다.</p>`,
        wall?'알림은 한 사진에 하나입니다. 정답 상자와 겹치는 비율 IoU 0.5 이상이어야 위치가 맞습니다.':'직접 프리킥과 코너킥은 각각 전체 사진에서 해당 사건을 찾습니다. 두 모델은 독립적으로 반응합니다.')
  if(wall){
    content+=panel('수비벽이 있던 사진과 위치까지 맞춘 사진',
      table('한 장에 한 알림',['방법','벽이 있을 때 알림','벽 없는 사진 알림','위치 다름','IoU 0.3','0.5','0.7'],
          rows.map(x=>[subjectMethods[x.model],box(x.noticed,x.photos),box(x.pred-x.noticed,x.n-x.photos),num(x.noticed-x.tp),num(x.low),num(x.tp),num(x.high)]))+
      table('군집 후보부터 최종 선택까지',['모델','벽 상자','한 장 한 개 제한으로 제외','후보 없음','맞는 후보 없음¹','다른 후보 선택','문턱 미달','위치 일치'],
         trained.map(x=>[subjectMethods[x.model],num(x.ref),num(x.ref-x.photos),num(x.empty),
           num(x.photos-x.empty-x.reachable),num(x.reachable-x.first),num(x.first-x.tp),num(x.tp)]))+
      `<p>¹ 후보가 있었지만 IoU 0.5 이상인 상자가 없었습니다. 벽이 한 장에 여러 개면 위치 하나까지만 맞힐 수 있습니다. 정지 가정의 가까운 선수는 공에서 3.5m 안이고 두 번째 선수보다 25cm 이상 가까워야 합니다.</p>`)
  }
  if(main){
    if(part==='test'){
      const bands=s.bounds.filter(x=>x.kind===kind)
      const value=(x,v)=>x.model==='change'?fmt(100*v,2)+'%p':pct(v,2)
      content+=panel('같은 경기를 다시 뽑아 본 F1의 차이',
        table('경기별 복원추출에 따른 95% 구간',['비교','전체','하위 2.5%','상위 2.5%','유효 반복'],
          bands.map(r=>[subjectMethods[r.model],value(r,r.f1),value(r,r.low),value(r,r.high),num(r.valid)]))+
        note('차이 구간이 0을 포함하면 이 시험으로 개선 방향을 단정하기 어렵습니다. 학습 과정의 변동, 다른 리그나 카메라까지 설명하지 않습니다.'),
        '54경기에서 경기 단위로 사진을 함께 복원추출했습니다. 두 모델에 같은 조합을 10,000회 적용했습니다.')
    }
    const criteria=x=>x.kind===kind&&x.part===part&&x.model==='pitch'
    const cases=s.confusion.filter(criteria).sort((a,b)=>b.pred-b.tp-a.pred+a.tp||b.n-a.n)
    const games=s.byGame.filter(criteria)
    content+=panel('지면을 추가했을 때 어떤 장면에서 달라졌나',
      table('공과 경기장 선이 보이는 조건',['기준','여부','사진','일치','알림','정답','F1'],s.status.filter(criteria).map(x=>
        [subjectField[x.condition],x.yes?'예':'아니요',num(x.n),num(x.tp),num(x.pred),num(x.ref),photoF(x)]))+
      details('기록된 사건별로 확인',table('사건별 알림',['기록','사진','일치','알림','정답','틀린 알림','놓친 정답'],
         cases.map(x=>[subjectName(x.event),num(x.n),num(x.tp),num(x.pred),num(x.ref),num(x.pred-x.tp),num(x.ref-x.tp)])))+
      details('경기별로 확인',table('경기별 알림',['번호','사진','일치','알림','정답','정밀도','재현율','F1'],
        games.map(x=>[esc(x.game),num(x.n),num(x.tp),num(x.pred),num(x.ref),share(x.tp,x.pred),share(x.tp,x.ref),photoF(x)]))),
        '같은 조건에서 가림, 거리와 카메라도 함께 달라질 수 있습니다. 추가 보정 통과는 선 모델이 낸 후보가 기준을 넘은 경우입니다.')
  }else content+=note('경기별 대조와 조건별 집계는 '+(wall?'원 장면과 재노출을 합한':'원 장면')+' 기준에서 확인할 수 있습니다.')
  const train=s.training.filter(r=>r.kind===kind)
  return content+panel('문턱을 선택한 기준',
     table('경기별 네 묶음의 보류 점수',['입력','학습 사진','모델 양성 예','표 수 문턱','보류 일치','보류 알림','보류 정답','보류 F1'],
       train.map(x=>[subjectMethods[x.model],num(x.frames),num(x.positives),num(x.cut)+' / 160',num(x.tp),num(x.pred),num(x.ref),photoF(x)]))+
     `<p>각 묶음을 한 번씩 뺀 결과를 합쳐 F1을 최대화하는 문턱을 정했습니다. 이 표는 기준 선택에 사용한 수치입니다. 나무의 표 수는 확률로 해석할 수 없습니다. ${wall?'수비벽 한 곳에서 여러 양성 군집이 나올 수 있습니다.':''}</p>`+
     go('stadium?view=subjects&topic=transfer&task='+kind,'30초 영상으로 이동'),
     '원 자료 두 곳에서 학습용으로 일치한 248경기만 사용했습니다.')
}

function subjectVideo(s,kind,stage,win){
  const label={direct:'직접 프리킥',corner:'코너킥',clear:'클리어링',other:'그 밖의 사건'}
  const wall=kind==='wall'
  const group=wall?'direct':kind
  const time=win?'앞뒤 '+fmt(win/1000,win%1000?1:0)+'초':'가장 가까운 관측'
  const cases=s.video.filter(x=>x.kind===kind&&x.stage===stage)
  const current=cases.filter(x=>x.window===win)
  const selected=current.filter(x=>x.group===group)
  const r=selected.find(x=>x.model==='pitch')
  const rows=current.filter(x=>x.model==='pitch')
  return cards(stat('영상 전이',num(sum(rows,'n'))+'구간','9경기 · 6Hz'),
    stat('대표 사건',label[group],num(r.n)+'구간'),
    stat('지면 추가 신호',box(r.hit,r.n),time),stat('15초 뒤',box(r.late,r.lateRef),'같은 길이의 대조 구간'))+
    (wall?note('이 영상에는 수비벽 위치 정답이 없습니다. 아래 표는 직접 프리킥 주변에서 나온 수비벽 알림 횟수입니다. 벽이 실제로 존재했는지, 위치를 맞혔는지는 채점할 수 없습니다.',true):
      note('기록이 있는 순간을 숨기고 30초 전체를 훑은 뒤 시각을 대조했습니다. 같은 종류의 사건이 또 있을 수 있어 다른 구간에서 나온 알림을 모두 오탐으로 셀 수 없습니다.'))+
    panel(label[group]+' 부근에 '+subjectEvents[kind]+' 신호가 있었나',
       table('알림 비교 구간',['모델','시간 폭','반응한 구간','15초 뒤에도 반응','두 시점 모두','둘 중 원 시각만'],
        cases.filter(x=>x.group===group).map(x=>[subjectMethods[x.model],x.window?'±'+x.window/1000+'초':'한 장',box(x.hit,x.n),
          box(x.late,x.lateRef),num(x.overlap),num(x.compare-x.overlap)]))+
      `<p>매 관측의 반응을 확인하거나, 현재를 포함해 최근 네 관측 중 두 번 이상 문턱을 넘겼을 때만 표시합니다. 두 번째 조건은 경기 중에만 적용하며 장면이 끊기면 초기화합니다.</p>`,
      '시간은 영상 기록을 기준으로 합니다. 직접 프리킥, 코너킥과 클리어링은 모두 클립 시작 후 6초대에 기록됐습니다.')+
    panel(time+' · 다른 사건에서 나타난 반응',
       table('사건별 비교 구간',['대표 사건','입력','한 번 이상 반응','반응한 관측','15초 뒤','30초 전체에서 반응','30초 알림 묶음'],
         current.map(x=>[label[x.group],subjectMethods[x.model],photoRate(x.hit,x.n),box(x.fire,x.around),box(x.late,x.lateRef),box(x.react,x.n),num(x.count)]))+
       note('알림 묶음은 같은 장면에서 0.5초 이내에 이어진 신호입니다. 15초 뒤가 영상 밖인 경우 해당 대조 분모에서만 제외합니다.')+
       (win===2000?details('게임별 지면 추가 실험',table('영상 경기별 반응',['게임','주변 반응','15초 뒤','알림 묶음'],
         s.videoGames.filter(x=>x.stage===stage&&x.kind===kind&&x.group===group&&x.model==='pitch').map(x=>
           [num(x.game),box(x.hit,x.n),box(x.late,x.lateRef),num(x.count)]))):'')+
       go('football?tab=restart&view=film','원래 앱의 위치·시각 신호와 대조'),
       '정지 사진으로 학습한 별도 모델을 실경기 영상에 옮긴 비교 실험입니다.')
}


function photoTopics(d){
  return {...(d.measurements?{people:'선수와 소속',ball:'공 후보',support:'수비벽 확인 조건',wall:'수비벽 위치',direct:'직접 프리킥',corner:'코너킥',transfer:'영상에서 다시 확인'}:{}),sources:'자료 연결 확인',...(d.reuse?{reuse:'영상과 사진의 겹침'}:{})}
}

function attachSubjects(add,d,params){
  if(!d)return
  const topics=photoTopics(d)
  const pick=(k,opts,f)=>Object.hasOwn(opts,params.get(k))?params.get(k):f
  const topic=pick('topic',topics,Object.keys(topics)[0])
  const widget=`<div class="toolbar">${select('photo-topic','사진 비교',Object.entries(topics),topic)}<div id="photo-settings" class="toolbar"></div></div><div id="photo-result" class="stack"></div>`
  add('subjects','선수·공·수비벽',widget,()=>{
    const choice=$('#photo-topic'),settings=$('#photo-settings'),area=$('#photo-result')
    let scope=pick('part',subjectPop,'test')
    let slice=params.get('sample')||'total/all'
    let phase=pick('phase',subjectPhase,topic==='wall'?'all':'actions')
    const gates={raw:'한 번 이상',stable:'최근 네 관측 중 두 번'}
    const radii={'0':'가장 가까운 관측','500':'±0.5초','2000':'±2초','5000':'±5초'}
    let when=pick('radius',radii,'2000')
    let stage=pick('stage',gates,'stable')
    let task=pick('task',subjectEvents,'direct')
    function draw(){
      const current=choice.value
      let page='',controls='',path={topic:current}
      if(current==='reuse'){
        page=subjectReuse(d)
      }else if(current==='sources'){
        page=subjectSources(d)
        if(!d.measurements)page=note('사진을 기록과 연결한 검사입니다. 전체 사진을 다시 읽어 1차 판독과 대조한 뒤 선수·공·수비벽 결과를 추가합니다.')+page
      }else if(current==='transfer'){
        controls=select('photo-task','반응 종류',Object.entries(subjectEvents),task)+
          select('photo-stage','신호 유지',Object.entries(gates),stage)+
          select('photo-radius','비교 범위',Object.entries(radii),when)
        page=subjectVideo(d,task,stage,Number(when))
        path={...path,task,stage,radius:when}
      }else if(Object.hasOwn(subjectEvents,current)){
        if(scope==='train')scope='test'
        controls=select('photo-part','분할',['test','valid'].map(k=>[k,subjectPop[k]+' · '+d.scope[k].games+'경기']),scope)+
          select('photo-phase','범위',Object.entries(subjectPhase),phase)
        page=subjectComparison(d,current,scope,phase)
        path={...path,part:scope,phase}
      }else{
        const samples=d.measurements.filter(x=>x.part===scope)
        const item=x=>x.dimension+'/'+x.group
        const labels={'total/all':'전체 사진','source/actions':'원 장면','source/replays':'재노출','wall/yes':'벽 표시 있음','wall/no':'벽 표시 없음',
             'anchors/shared':'위치 근거 있음','anchors/weak':'위치 근거 약함','wall-actions/yes':'원 장면 · 벽 있음','wall-replays/yes':'재노출 · 벽 있음'}
        const options=[...Object.keys(labels),...samples.filter(x=>x.dimension==='type'||x.dimension==='fixture').map(item)]
          .map(k=>samples.find(x=>item(x)===k)).filter(Boolean)
        if(!options.some(x=>item(x)===slice))slice='total/all'
        const active=options.find(x=>item(x)===slice)
        controls=select('photo-part','분할',Object.entries(subjectPop),scope)+
          select('photo-sample','사진 범위',options.map(x=>[item(x),(labels[item(x)]||
           (x.dimension==='type'?stadiumLabels[x.group]||x.group:'경기 '+x.group))+' · '+num(x.images)+'장']),slice)
        page=({people:subjectPeople,ball:subjectBall,support:subjectSupport}[current])(active)
        path={...path,part:scope,sample:slice}
      }
      const prev=document.activeElement?.id
      settings.innerHTML=controls
      settings.hidden=!controls
      if(controls&&prev&&settings.contains(document.getElementById(prev)))document.getElementById(prev).focus({preventScroll:true})
      const where='stadium?view=subjects&'+new URLSearchParams(path)
      area.innerHTML=page+`<div class="line">${go(where,'선택한 조건으로 열기')}${go('projection?view=marks&split=test&photos=all','기준 선과 사진 확인')}</div>`+sourceFoot('SoccerNet v2 · SoccerNet v3 · Camera Calibration 2023 · Game State Reconstruction')
    }
    choice.onchange=()=>{
      phase=choice.value==='wall'?'all':'actions'
      draw()
    }
    settings.onchange=e=>{
      const v=e.target.value
      switch(e.target.id){
        case 'photo-part':scope=v;break
        case 'photo-phase':phase=v;break
        case 'photo-sample':slice=v;break
        case 'photo-task':task=v;break
        case 'photo-stage':stage=v;break
        case 'photo-radius':when=v;break
      }
      draw()
    }
    draw()
  })
}

function subjectReuse(d){
  const s=d.reuse,q=s.all
  const pop={...subjectPop,excluded:'학습과 검토가 엇갈림'}
  const methods={jpeg:'같은 사진을 확대 후 재압축',different:'목록에서 25장 뒤 사진',next:'중계 한 프레임 뒤',later:'중계 10초 뒤'}
  const near=s.sets.filter(x=>x.flag)
  return cards(
    stat('확인한 조합',num(sum(s.sets,'comparisons')),num(d.counts.n)+'장 × 중계 123,000프레임'),
    stat('축소 후 일치',num(q.exact)+'쌍','160 × 90 · 회색조 전부 일치'),
    stat('비슷한 화면',num(q.flag)+'쌍','일치 포함 · 저대비 '+num(q.weak)+'쌍'),
    stat('해당 중계',num(q.videos)+'개','서로 다른 사진 '+num(q.photos)+'장 · 중계 '+num(q.frames)+'장'))+
    note('사진으로 배운 재개 신호를 영상에 적용한 뒤, 두 출처의 같은 장면이 점수에 영향을 줄 가능성을 검토했습니다. 같은 경기의 다른 시각이나 다른 카메라는 이 방법으로 구분할 수 없습니다.',true)+
    panel('사진과 연속 영상의 교차 비교',
      table('장면 유사도 검사',['사진 분할','영상 분할','사진 수','영상 수','비교한 쌍','첫 검사 통과','후보 쌍','해당 사진','해당 영상 프레임','해당 클립'],
        s.sets.map(r=>[pop[r.group],subjectPop[r.part],num(r.n),num(r.clips),num(r.comparisons),num(r.coarse),num(r.flag),num(r.photos),num(r.frames),num(r.videos)]))+
      (near.length?table('분할 조합별 가장 유사한 후보',['사진 분할','영상 분할','사진 순번','클립','원본 프레임','평균 밝기 차이','차이의 표준편차'],
       near.map(v=>[pop[v.group],subjectPop[v.part],esc(v.bestPhoto),esc(v.bestFilm),num(v.bestFrame),fmt(v.bestMean,3),fmt(v.bestRMS,3)])):
       '<p>기준을 만족하는 후보가 없었습니다. 겹칠 가능성을 완전히 배제하지는 못합니다.</p>')+
      '<p>원본 크기가 달라 160×90으로 맞춘 후 회색조 밝기를 비교했습니다. 평균 차이 8 이하, 두 화면 차이의 표준편차 4 이하가 후보입니다. 16×9 블록 평균을 써서 이 조건을 통과할 수 없는 쌍부터 제외했습니다. 같은 사진이 여러 영상에 잡힐 수 있어 위 카드에서 중복을 뺐습니다.</p>',
      '사진에서 분할이 일치한 학습 묶음만 새 분류기를 만드는 데 사용했습니다. 중계는 모든 분할에서 원래의 25Hz 프레임을 확인했습니다.')+
    (s.audit?subjectCheck(s.audit):'')+
    panel('화면이 조금만 바뀌어도 찾을 수 있나',
      table('대조 화면의 변화',['대조 범위','시도','축소 후 일치','유사 후보','그중 저대비','후보 비율'],
        Object.entries(methods).map(([k,title])=>{
          const rows=s.controls.filter(v=>v.method===k)
          const n=sum(rows,'n'),hit=sum(rows,'hit')
          return [title,num(n),num(sum(rows,'same')),num(hit),num(sum(rows,'weak')),share(hit,n)]
        }))+
      '<p>재압축은 JPEG 품질 80입니다. 다음 사진이 없는 경우 첫 사진으로 돌아가며, 10초 뒤 화면이 없으면 대조에서 제외합니다. 중계에서는 매초 첫 화면을 출발점으로 삼았습니다. 실제로 비슷한 장면이 이어질 수 있어 오탐률이나 실제 중복률로 읽을 수 없습니다.</p>'+
      go('stadium?view=subjects&topic=sources','사건 시각 대조')+
      go('stadium?view=subjects&topic=transfer&task=corner','코너킥 신호 확인'))
}


function subjectCheck(a){
  const best=a.minima.reduce((x,y)=>x.ratio<y.ratio?x:y)
  return panel('첫 단계에서 놓친 화면이 있나',
    `<p>비교한 ${num(sum(a.minima,'pairs'))}쌍에서 블록 합을 다른 방식으로 다시 계산했습니다. 두 차이를 각각 허용값으로 나눠 더 큰 값이 1 이하여야 합니다. 가장 작은 값은 <b>${fmt(best.ratio,3)}</b>이었습니다. 이 쌍의 평균 밝기 차이는 ${fmt(best.avg,2)}, 블록 차이의 표준편차는 ${fmt(best.coarse,2)}, 원래 축소 화면 차이의 표준편차는 ${fmt(best.full,2)}였습니다.</p>`+
    `<p>실제 짝을 알고 비교한 대조 쌍 중 최종 조건을 충족한 ${num(sum(a.probes,'positive'))}쌍을 첫 단계에서 ${num(sum(a.probes,'found'))}쌍 찾았습니다. 이 대조는 첫 단계의 계산을 검사합니다.</p>`,
    '사진을 재압축한 경우와 연속된 중계 두 장이 최종 기준을 통과한 경우만 대조 수에 넣었습니다.')
}

