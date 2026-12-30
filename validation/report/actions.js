const actionGuides = {
  direct:['길이 25m 이상','골문 쪽 20m 이상','3초 이내','상대 진영 수신'],
  switch:['반대 바깥 ⅓ 연결','가로 28m 이상','수신 시 상대 4m 밖','3초 이내'],
  wing:['같은 바깥 ⅓','16m 내 추가 지원','길이 5~20m','터치라인 12m 내 수신'],
  tiki:['18m 내 연속 4회','참여 3명 이상','패스한 선수 재수신','평균 2초 이내']
}
const actionDefinition={
  direct:'길이 25m 이상으로 20m 이상 전진했고, 3초 안에 도달하거나 상대 진영에서 받았습니다.',
  switch:'패스가 경기장 양쪽 바깥 3분의 1을 가로질러 폭 28m 이상을 3초 이내에 이동했습니다.',
  wing:'같은 쪽 바깥 3분의 1에서 길이 5~20m 또는 터치라인 12m 이내 수신인 기회입니다. 전술판에는 추가로 지원 선수가 필요합니다.',
  tiki:'3명 이상이 8초 안에 18m 이하의 패스를 네 번 주고받은 구간입니다. 네 개의 패스 ID가 순서까지 맞아야 합니다. 겹친 구간도 포함합니다.'
}
const actionCaseKeys={five:'5Hz에서만 충족',both:'두 주기 모두 충족',ten:'10Hz에서만 충족',declined:'검토 후 기준 미달',miss:'근거로 쓰지 못함'}
const actionSteps={matched:'두 접촉 일치',examined:'최근 패스 근거',qualified:'전술 조건 충족',top:'공동 1순위 이상',single:'단독 1순위'}
const actionLevel=['조건 미달','조건 충족','공동 1순위','단독 1순위']
const actionMark={'0':'미달','1':'충족','?':'보류'}
function actionsView(hz){
  return panel('어떤 패스가 전술의 근거가 됐을까',`<div class="toolbar">
    ${select('action-kind','비교할 전술',Object.keys(actionGuides).map(k=>[k,styleNames[k]]),'direct')}
    ${select('action-mode','위치 입력',modes,'observed')}
    </div><div id="action-comparison"></div>`,
    '호주 A리그 20경기 · 완료 패스 13,449개를 기준으로 보낸 선수와 받은 선수, 소속 팀, 전후반이 같고 양쪽 접촉 시각이 각각 ±0.6초 안인 기록을 일대일로 대조했습니다.')+
    panel('같은 장면을 두 주기로 다시 보기',`<div class="toolbar" id="action-picker"></div>
    <div id="action-scene"></div>`,'사례 이름은 감지 좌표에서의 판정입니다. 쟁점별로 골랐으며 전체 빈도는 위 표에서 확인할 수 있습니다.')+
    panel('단계별 연결과 전체 출력','<div id="action-stages"></div>',
    '이전 전술이 몇 초간 계속 표시되어도 같은 패스 묶음은 한 번만 셉니다. 해당 패스로 확인한 가장 높은 순위를 사용합니다.')+
    panel('외부의 직접 전개와 연결해 보면','<div id="action-opening"></div>',
     '전후반과 팀, 국면 번호가 맞고 국면의 시작과 선수 소유의 종료 시각이 같은 경우로 제한했습니다.')
}

function actionCompare(hz,k,arm){
  const all=F.actions, d=all[tagFor('skill',hz,arm)],r=d.types[k],s=r.steps,q=d.opening
  const compare=F.actionReview.paired[arm][k],g=compare.qualified
  const matches=Object.keys(actionGuides).map(id=>{
    const a=d.types[id].steps
    return [styleNames[id],num(a.reference),num(a.matched),num(a.examined),num(a.qualified),num(a.single)]
  })
  $('#action-comparison').innerHTML=`<p>${styleNames[k]} · ${actionDefinition[k]}</p>`+cards(
    stat('조건 충족',share(s.qualified,s.reference),box(s.qualified,s.reference)+'개 · '+hz+'Hz'),
    stat('두 주기 모두',num(g.both)+'개','같은 패스 묶음'),
    stat('5Hz에서만',num(g.five)+'개','5Hz 전체 '+num(g.five+g.both)+'개'),
    stat('10Hz에서만',num(g.ten)+'개','10Hz 전체 '+num(g.ten+g.both)+'개'))+
    table('패스 연결과 전술 충족 비교',['전술','기회','접촉 일치','패스 근거','조건 충족','단독 1순위'],matches)+
    `<p>성공한 패스 가운데 수신까지 확인한 ${num(d.ready)}개 중 ${num(d.located)}개에 양 끝 위치가 있습니다. 두 접촉 시각까지 맞은 패스는 ${box(d.both,d.ready)}개입니다. 한 패스가 여러 전술에 해당할 수 있습니다.</p>`+
    details('같은 패스의 단계별 차이',table('같은 기준 동작에 대한 두 주기 연결',['확인 항목','공통','5Hz만','10Hz만','둘 다 없음'],Object.entries(actionSteps).map(([id,name])=>{
      const x=compare[id]
      return [name,num(x.both),num(x.five),num(x.ten),num(x.neither)]
    })))
  $('#action-stages').innerHTML=table('앱 출력과 외부 기회의 교집합',['단계','전체 출력','연결','기회 중 연결','출력 중 연결','기회 중 연결 95% 구간'],Object.entries(actionSteps).map(([id,name])=>{
    const a=r.measures[id]
    return [name,a?num(a.pred):'—',num(s[id]),share(s[id],s.reference),pct(a?.precision),range(a?.byMatch)]
  }))+
  `<p>복기 카드에서 모든 패스 ID를 찾은 경우는 ${box(s.card,s.reference)}개입니다. 실시간 근거는 매초 해당 동작에 연결된 패스가 여전히 판정에 쓰였는지를 확인합니다. 두 단계는 따로 셉니다.</p>`+
  note('전술판은 네 조건 중 첫 두 개를 포함해 세 개 이상을 요구합니다. 위 기회는 위치와 시간으로 계산한 비교 구간입니다. 다른 조건으로 인정된 출력도 있어 연결되지 않았다는 사실만으로 오류를 확정하기 어렵습니다. 구간은 경기 단위로 재표집했습니다.',true)
  const labels={absent:'소유 기록 없음',later:'시작과 불일치',unsuccessful:'패스 실패',offside:'오프사이드',clearance:'걷어내기',successful:'패스 성공'}
  const stages=[['국면 전체',Object.values(q.types).reduce((a,b)=>a+b,0)],['시작 패스 성공',q.types.successful],['수신 확인',q.ready],['양쪽 좌표 있음',q.located],['직선 전개 기회',q.steps.reference],['두 접촉 일치',q.steps.matched],['전술 조건 충족',q.steps.qualified]]
  $('#action-opening').innerHTML=table('직접 전개에서 출력으로 이어지는 수',['진행 단계','남은 국면','이전 단계에서 제외'],stages.map(([name,n],i)=>[name,num(n),i?num(stages[i-1][1]-n):'—']))+
     `<p>${Object.entries(labels).map(([k,v])=>v+' '+num(q.types[k])+'개').join(' · ')}. 이 표는 항상 직선 전개만 봅니다. 공급사에서 직접 전개로 분류한 구간에는 실패한 패스도 있습니다.</p>`
}

function actionTrail(c,i,est,hz){
  const step=10/hz
  let coords=[]
  for(let j=i;j>=Math.max(0,i-10);j-=step){
    const b=c.frames[j].find(v=>!v[0]&&(est||v[3]))
    if(!b)break
    coords.push(b[1]+','+b[2])
  }
  const track=coords.length<2?'':`<polyline data-action-ball="1" points="${coords.join(' ')}" fill="none" stroke="#f7d272" stroke-dasharray=".72 .55" stroke-linecap="round" stroke-width=".42"/>`
  const targets=new Set(c.paths.flatMap(r=>[r.track,r.other]))
  return track+c.frames[i].map(([id,x,y,seen])=>targets.has(id)&&(est||seen)?
    `<circle cx="${x}" cy="${y}" r="2.26" stroke="${seen?'#ffdf81':'#adcbbe'}" stroke-width=".38" fill="none"/>`:'').join('')
}

function bindActions(hz,previous){
  const kinds=$('#action-kind'),settings=$('#action-mode')
  if(previous){kinds.value=previous.kind;settings.value=previous.mode}
  let k=kinds.value,arm=settings.value,clip,i=0
  function setup(key,index){
    pause()
    k=kinds.value
    arm=settings.value
    actionCompare(hz,k,arm)
    const available=F.actionReview.cases[k]
    const choices=Object.keys(actionCaseKeys).filter(id=>available[id]).map(id=>[id,actionCaseKeys[id]+' · '+available[id].title])
    $('#action-picker').innerHTML=select('action-clip','감지 좌표 기준 사례',choices,key||choices[0][0],true)
    $('#action-clip').onchange=()=>show()
    show(index)
  }
  function show(index){
    pause()
    const c=F.actionReview.cases[k][$('#action-clip').value]
    clip=c
    const [first,last]=[c.paths[0],c.paths.at(-1)]
    const team=endpointNames[c.side]
    const side=c.direction===1?'오른쪽 →':'← 왼쪽'
    const who=id=>esc(c.players[id].number)+'번'
    const app=rate=>c.apps[tagFor('skill',rate,arm)]
    const pos=t=>Math.round(10*(t-c.start))
    i=index??c.index
    const scoreRow=(hz,j)=>{
      const q=app(hz).passes[j]
      return q?`${clock(q.start,1)} → ${clock(q.end,1)}<br>기록 공개 ${clock(q.known,1)}`:'일치 없음'
    }
    const end=c.frames.length-1
    $('#action-scene').innerHTML=`<div class="line"><p><strong>${team} · ${c.period===1?'전반':'후반'} · ${side}</strong> · ${esc(c.title)} · ${esc(c.key)}</p>
        ${badge(hz+'Hz · '+(arm==='observed'?'감지':'추정 포함'))}</div>
      <div class="case-grid"><div>
        <div class="pitch" id="action-pitch"></div>
        <div class="line"><input id="action-clock" style="flex:1;max-width:100%" aria-label="판정 장면 시각" type="range" min="0" step="1" max="${end}"><output id="action-time" for="action-clock"></output></div>
        <div class="controls"><button id="run" aria-pressed="false">재생</button><button id="action-begin">송신</button><button id="action-end">수신</button>
        ${[10,5].map(r=>`<button data-jump-action="${r}" ${app(r).peak===null?'disabled':''}>${r}Hz 판정 시점</button>`).join('')}
        </div>
        <p class="small">노란 원은 검토하는 패스의 선수입니다. 공의 최근 1초를 점선으로 표시합니다. 추정 포함에서는 공급사 추정 위치도 외곽이 끊긴 기호로 표시합니다. 시각은 경기 자료의 초 단위 시계입니다.</p>
      </div><div><div id="action-live"></div><p class="small">해당 패스를 근거로 쓴 정수 초에만 네 항목의 결과를 표시합니다. 첫 두 개는 필수입니다.</p></div></div>`+
      table('선수 번호와 주기별 양쪽 접촉 및 공개 시각',['외부 기록','등번호','전달 구간','거리 · 전진 · 폭','10Hz','5Hz'],c.paths.map((r,j)=>[
         esc(r.id),who(r.track)+' → '+who(r.other),clock(r.start,1)+' → '+clock(r.end,1),
         [r.length,r.advance,r.width].map(n=>fmt(n,1)+'m').join(' · '),scoreRow(10,j),scoreRow(5,j)]))+
      `<p>${[10,5].map(r=>{
          const s=app(r),peak=s.peak
          return `${r}Hz · ${s.level===-2?'패스 대응 누락':s.level===-1?'패스 대응 후 근거 미연결':actionLevel[s.level]+' · '+clock(peak,1)}`
      }).join('　/　')}. 위 표는 구간 전체의 사후 대조입니다. 외부 기록상 시각과 앱이 패스를 확인한 시각은 다를 수 있습니다.</p>`
    const jump=to=>{pause();i=to;move()}
    $('#action-begin').onclick=()=>jump(pos(first.start))
    $('#action-end').onclick=()=>jump(pos(last.end))
    $('#action-clock').oninput=e=>jump(Number(e.target.value))
    $$('[data-jump-action]').forEach(b=>b.onclick=()=>jump(pos(app(Number(b.dataset.jumpAction)).peak)))
    $('#run').onclick=()=>{
      if(playTimer){pause();return}
      if(i===end)i=0
      move()
      $('#run').textContent='정지'
      $('#run').setAttribute('aria-pressed','true')
      playTimer=setInterval(()=>{
        i++
        move()
        if(i>=end)pause()
      },100)
    }
    move()
  }
  function move(){
    const c=clip,est=arm==='all',step=10/hz,frame=i-i%step
    const at=c.start+i/10,t=Math.floor(at)
    const now=clock(at,1)
    $('#action-clock').value=i
    $('#action-clock').setAttribute('aria-valuetext',now)
    $('#action-time').value=now
    $('#action-pitch').innerHTML=pitch(c,frame,est,true,actionTrail(c,frame,est,hz))
    const has=c.frames[frame].some(a=>a[0]===0&&(est||a[3]))
    const rows=[10,5].map(rate=>{
      const run=c.apps[tagFor('skill',rate,arm)],r=run.at[t]
      const count=run.passes.filter(p=>p&&p.known<=at+1.e-7).length
      const state=r?actionLevel[r.level]:count===c.paths.length?'최근 근거 아님':'근거 대기'
      const leaders=r?.leaders.map(j=>styleNames[j]).join(' · ')
      return `<div class="counter" data-rate-status="${rate}"><small>${rate}Hz · 일치 패스 공개 ${box(count,c.paths.length)}</small>
      <b>${state}</b>${r?`<small>1순위 · ${leaders||'보류'}</small>`:''}</div>`
    }).join('')
    const stats=actionGuides[k].map((label,j)=>[label,...[10,5].map(rate=>{
      const r=c.apps[tagFor('skill',rate,arm)].at[t]
      return r?actionMark[r.test[j]]:'—'
    })])
    $('#action-live').innerHTML=`<p>최근 입력 ${clock(c.start+frame/10,1)} · ${has?'공 위치 있음':'공 위치 없음'}<br>전술 갱신 ${clock(t,1)}</p>${rows}`+
       table('같은 패스의 전술 조건별 결과',['조건','10Hz','5Hz'],stats)
  }
  kinds.onchange=()=>setup()
  settings.onchange=()=>setup($('#action-clip').value,i)
  setup(previous?.clip,previous?.index)
}
