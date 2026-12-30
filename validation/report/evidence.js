// Each measure has its own denominator. The CSV verifier produces these series.
const evGenres={football:'축구',basketball:'농구',tennis:'테니스',baseball:'야구'}
const evLabels={
 readiness:['기준 충족 시점','그중 동시 포착','전체 시점 중 포착','두 팀 각 5명과 공이 함께 표시된 시점만 기준 충족입니다. 전체 시점에는 애초에 이 중 일부를 확인할 수 없었던 장면도 있습니다.'],
 detection:['출력','정밀도','재현율','출력과 기준은 서로 다를 수 있습니다. 일치 수를 각각의 분모로 나눴습니다.'],
 decision:['판정','판정 중 일치','전체 중 일치','보류를 포함한 전체 기준과 판정이 나온 표본을 구분했습니다.'],
 candidate:['연결 가능','연결 중 일치','전체 중 일치','성공 패스 출발 0.2~1초 전 같은 소유자의 목록이 있으면 연결 가능입니다. 그 목록 중 하나라도 상위 세 명 안에 수신자가 있으면 일치입니다.']
}
const evDescriptions={
 sync:'화면에 표시된 각 팀 선수 5명 이상을 팀과 2m 이내 경기장 위치까지 맞추고, 공 중심이 화면의 기준 상자 안에 든 시점입니다. 팀 색상은 각 30초 클립을 모두 본 뒤 맞췄습니다. 팀 전술이나 소유권을 확인한 결과로 볼 수 없습니다.',
 pass:'송신자와 수신자, 팀·전후반, 출발 시각 ±0.6초가 모두 맞아야 합니다. 추적 자료와 팀이 주어져 있습니다.',
 origin:'A리그 20경기의 감지 좌표를 재생합니다. 송수신 선수와 패스가 출발한 시각이 ±0.6초 안에 일치해야 합니다. 접촉 반경과 처리 주기를 따로 바꾼 비교입니다.',
 ends:'두 선수와 출발·수신 시각 모두 ±0.6초까지 인정합니다. 다음 소유자로 수신 시각을 확인할 수 있는 경우를 기준으로 삼고, 이 기준 밖의 앱 출력도 그대로 셉니다.',
 cover90:'추정 위치까지 포함한 수비 앞뒤 간격과 대조했습니다. 30m 충족을 일부 보류한 결과입니다. 조정 필요 판정도 일치 수와 판정 수에 넣었습니다.',
 euro:'선수 ID가 있는 감지 좌표만 썼습니다. 기준에 공 소유자가 표시된 초 중 앱도 답했을 때만 판정으로 셉니다. 같은 공급자의 소유 기록과 대조했습니다.',
 alert:'시험 경기에 나온 두 구단의 경기를 전부 제외해 학습했습니다. 같은 팀·유형의 첫 알림과 공급자의 공격 국면이 겹치는지를 한 건씩 대조했습니다. 감독의 지시를 알아낸 결과로 해석하기 어렵습니다.',
 elc:'출발·도착 시각 각각 ±0.6초와 송수신 선수가 모두 맞아야 합니다. 보정에는 외부 사건표가 필요합니다. 원래 신호를 고정한 뒤 두 경기의 시계를 맞춘 진단입니다.',
 elcReturn:'원투 기준은 같은 팀이 패스를 주고 정해진 시간 안에 돌려받은 연결입니다. 이전 비패스 사건으로 대조 시각을 조정했습니다. 출력은 앱이 즉시 표시한 수입니다. 두 경기의 수치입니다.',
 zone:'같은 선수의 좌우·중앙 중 주 활동 구역이 감지 좌표만 썼을 때와 추정 포함 시 같았는지 봅니다. 60분을 넘긴 필드 출전이 대상입니다.',
 plan:'매초 실제 앱이 판정한 전술 기준을 전체 좌표와 앞서 기록된 공 소유로 독립 계산한 결과에 대조했습니다. 감독이 지시한 전술의 정답은 제공되지 않았습니다.',
 shoulder:'관절을 추정할 수 있는 두 경기만 봅니다. 어깨 방향을 사용할 수 없을 때는 거리순으로 돌아갑니다. 앱 전체 경기에 적용한 결과와 비교하려면 같은 두 경기를 선택하세요.',
 id:'클립 안의 추적 번호가 같은 선수를 유지한 정도입니다. 등번호를 읽었는지 확인하는 시험과 구분합니다.',
 warn:'두 팀의 필드 선수 간격을 0.5초마다 따로 채점한 시점 수입니다. 화면에서 확인 가능한 기준이 있는 시점만 비교합니다. 연속 경보 시작 수와 지속 이탈 구간 수는 해당 화면에서 별도로 확인하세요. 표준 모드에서 초반 두 팀을 확인했다고 가정합니다.',
 codec:'RacketVision의 시험 22개 영상을 같은 자동 모드에 넣고 입력만 바꿨습니다. 기준 주석이 있는 시각에 공 중심이 12픽셀 이내여야 일치합니다. 세 조건은 같은 영상을 사용합니다.',
 tnRoute:'연속된 타격을 잇고 방향의 기준이 있는 경우만 채점했습니다. 기준이 있는 모든 기회와 앱이 답한 경우를 나눠 봅니다. 발목의 추정 위치로 대각·직선·중앙을 나눴습니다. 공의 착지점이나 선수의 전술 의도를 확인한 결과로 해석할 수 없습니다.',
 tnBall:'중계 10경기에서 공 표식이 있는 표본 시각의 8픽셀 이내 일치입니다. 5·15Hz에서는 처리하지 않은 원본 시각이 빠집니다.',
 tnHit:'타격 시각 전후 0.2초 안에서 한 번씩만 대응한 결과입니다. 기준점 미지정 또는 5Hz에서 출력을 못 내도 기준 타격은 전부 남겼습니다.',
 photo:'수비벽은 재노출을 포함한 전체 사진에서 상자가 절반 이상 겹쳐야 일치합니다. 코너킥과 직접 프리킥은 원 장면의 사건 종류입니다. 30초 중계의 시간 구간과는 분모가 다릅니다.',
 ground:'경기장 위치 기준이 있는 선수만 대상으로 했습니다. 위치를 복원하지 못한 선수도 전체 기준에 포함합니다. 화면에서 찾은 선수 수와 분모가 다릅니다.',
 distBall:'드론과 광각 카메라의 공 검출을 합산했습니다. 훈련용으로 분류된 클립도 포함해 영상 조건을 확인한 결과입니다.',
 unit:'원자료에서 조합한 수치입니다. 같은 경기라도 자료, 평가 단위와 허용 오차가 다를 수 있습니다.',
 tennis:'기존 개발에 사용한 클립은 제외했습니다. 모든 분할을 합친 결과가 포함되므로 시험용만 선택해 따로 볼 수 있습니다.',
 rally:'기준 타격 시각은 실제 15개 영상에 별도 AI로 부여한 표식입니다. 원본 공 위치 주석과 기준 출처가 다릅니다.',
 plate:'출발 위치와 속도, 구종과 회전 정보가 주어진 조건입니다. 동영상에서 공이나 구종을 찾아내는 시험은 아닙니다.',
 trio:'단일 사진에서 세 역할이 모두 맞아야 한 건으로 셉니다. 사진별 일치 값은 0 또는 1이고 중앙값은 경기 단위 지표가 아닙니다.',
 nba:'표본으로 뽑은 좌표 구간의 소유자 교체입니다. 같은 경기의 구간을 묶었고 경기를 통째로 분석한 패스 수와 다릅니다.',
 acb:'해당 시각의 전원 좌표를 포함하는 25Hz 입력입니다. 실제 영상 인식 결과와 별개입니다.',
 baseball:'기록표를 입력해 최종 점수를 재구성했습니다. 점수가 같아도 주자나 득점자 등 선수 기록에 차이가 있을 수 있습니다.'
}
const evTags={pass:SK,pass5:'skill-5-observed',passAll:'skill-10-all',dfl:DF,metrica:MG}
const evScore=q=>ratio(q.hit,q.target)
const evSection=(k,g)=>{
 if(Object.hasOwn(evTags,k))return 'pass'
 if(['tight5','wide10'].includes(k))return 'origin'
 if(['cover90','elcReturn'].includes(k))return k
 for(const t of ['ends','euro','alert','elc'])if(k.startsWith(t))return t
 if(['wide','support','compact','press'].includes(k))return 'plan'
 if(['zone','plate','shoulder','trio','distBall'].includes(k))return k
 if(k.endsWith('ground'))return 'ground'
 if(k.endsWith('id'))return 'id'
 for(const tag of ['sync','codec','warn','tnRoute','tnBall','tnHit','tennis','rally','nba','acb','photo'])if(k.startsWith(tag))return tag
 return g.sport==='baseball'?'baseball':'unit'
}
function evDescription(k,g){
 const msg=evDescriptions[evSection(k,g)]
 return note(msg,['ground','distBall','rally','shoulder','cover90','elcReturn','elc','alert','euro'].includes(evSection(k,g)))
}
function evUnit(k,g,v){
 const tag=evTags[k]
 if(g.source==='ground-clips.csv'||k.startsWith('sync')||k.startsWith('warn')||k.startsWith('codec')||k.startsWith('tn')){
   const suffix=k.startsWith('sync')?'group=game-':k.startsWith('warn')?'scope=g':k.startsWith('codec')?'clip=':
        k.startsWith('tn')?'game=':'group=g'
   const href=g.route+'&'+suffix+encodeURIComponent(v.unit)
   return `<a href="#${esc(href)}">${esc(v.unit)}</a>`
 }
 if(['cover90','elcReturn','elc','euro'].includes(evSection(k,g))){
   const target=g.route+'&game='+encodeURIComponent(v.unit)
   const data=k.startsWith('elc')?F.clasico:k.startsWith('euro')?F.cover['10'].EU:F.cover['10'].A
   const name=data.find(b=>b.game===v.unit)?.title||v.unit
   return `<a href="#${esc(target)}">${esc(name)}</a>`
 }
 if(!tag)return esc(v.unit)
 const x=F.matches.find(row=>row.key===v.unit&&row.tag===tag)
 return x?`<a href="#players?match=${encodeURIComponent(v.unit)}&amp;tag=${encodeURIComponent(tag)}">${esc(x.title)}</a>`:esc(v.unit)
}
function evSamples(g){
 const bins=Array(10).fill(0)
 for(const row of g.values)if(row.target)bins[Math.min(9,Math.floor(10*row.hit/row.target))]++
 return bins
}
const evBin=k=>k===-1?'모든 구간':k===10?'기준 없음':num(k*10)+'% 이상 '+num((k+1)*10)+(k===9?'% 이하':'% 미만')
function evChart(g,b){
 const bins=evSamples(g),peak=Math.max(1,...bins)
 return `<div class="ev-hist" role="group" aria-label="일치 비율별 ${g.level} 수">${bins.map((n,k)=>
  `<button data-ev-bin="${k}" type="button" ${n?'':'disabled'} aria-label="${evBin(k)} · ${n}개" aria-pressed="${b===k}">
   <span class="ev-freq">${num(n)}</span><i aria-hidden="true"><span style="height:${n/peak*100}%"></span></i><span class="ev-bottom">${k*10}%</span>
   </button>`).join('')}</div>
 <div class="line"><span class="small">가로축은 기준 대비 일치율입니다. 각 막대의 아래 숫자부터 10%p씩 묶었습니다. 마지막 구간에는 100%도 들어갑니다.</span>
 <div class="toolbar"><button type="button" data-ev-bin="-1" aria-pressed="${b===-1}">전부 보기</button>${g.units>g.valid?`<button data-ev-bin="10" type="button" aria-pressed="${b===10}">기준 없음 · ${num(g.units-g.valid)}</button>`:''}</div></div>`
}

function evidenceView(params){
 const all={...D.evidence.football,...(D.evidence.other??{})}
 const topics=Object.entries(evGenres).filter(([k])=>Object.values(all).some(g=>g.sport===k))
 const chosen=Object.hasOwn(all,params.get('key'))?params.get('key'):'pass'
 const options=[['low','일치 비율 낮은 순'],['high','일치 비율 높은 순'],['volume','기준이 많은 순'],['name','자료 번호순']]
 let slice=Number(params.get('bin')??-1),index=Number(params.get('page')??1)
 page.innerHTML=heading('원본 표 재검산','결과가 경기마다 얼마나 달랐나',
  '같은 시험에서 결과가 낮은 경기와 높은 경기를 직접 비교합니다. 기준이 다른 항목은 합산하지 않습니다.')+
  `<div class="controls">
  ${select('ev-sport','종목',topics,all[chosen].sport)}
  ${select('ev-key','검증 항목',[],'',true)}
  ${select('ev-sort','개별 표 순서',options,params.get('sort'))}
  <a class="action" href="#evidence" id="ev-link">이 결과 열기 ↗</a></div>
  <div id="ev-results" class="stack"></div>`
 const sport=$('#ev-sport'),keys=$('#ev-key'),order=$('#ev-sort')
 const size=20
 function populate(key){
   const choices=Object.entries(all).filter(([,g])=>g.sport===sport.value)
   keys.innerHTML=choices.map(([k,g])=>`<option value="${k}">${esc(g.title+' · '+g.setting)}</option>`).join('')
   keys.value=choices.some(([k])=>key===k)?key:choices[0][0]
 }
 function refresh(){
   const k=keys.value,g=all[k],bins=evSamples(g)
   if(!Number.isInteger(slice)||!(bins[slice]>0||slice===10&&g.units>g.valid))slice=-1
   const [issued,secondary,primary,hint]=evLabels[g.kind]
   const spread=g.withoutLow==null?'표본 한 개':pct(g.withoutLow,2)+' ~ '+pct(g.withoutHigh,2)
   const chart=evChart(g,slice)
   const variant=g.level+'별 '+primary
   const target=Object.hasOwn(evTags,k)?'players?match='+encodeURIComponent(g.values[0].unit)+'&tag='+evTags[k]:g.route
   const notice=k.startsWith('mlb')?note(esc(D.retro.notice)):''
   $('#ev-results').innerHTML=notice+
    `<div class="line"><strong>${esc(g.title)} · ${esc(g.setting)}</strong>${badge(num(g.units)+'개 '+g.level)}</div>`+
    cards(stat(primary,pct(g.ratio,2),num(g.hit)+' / '+num(g.target)+'건'),
       stat(secondary,pct(g.conditional,2),num(g.hit)+' / '+num(g.reported)+'건'),
       stat(g.level+'별 중앙값',pct(g.median,2),num(g.valid)+'개 · 동일 가중치'),
       stat('최저 ~ 최고',pct(g.low,1)+' ~ '+pct(g.high,1),g.level+'별 기준 대비 일치','ev-range'))+
    panel(variant,chart+
      `<p>${g.level} 한 개씩 제외한 전체 비율은 <strong>${spread}</strong>입니다. 한 표본의 영향이 큰지 확인하는 비교입니다. 신뢰 구간을 뜻하지 않습니다.</p>`+
      evDescription(k,g),
      hint+(g.kind==='readiness'?'':' 기준이 없는 '+g.level+'의 출력도 전체 출력에 남깁니다.')+' 아래 막대를 누르면 해당 표본만 추릴 수 있습니다.')+
    `<section class="panel"><div class="line"><h2 id="ev-title"></h2><div class="toolbar">
     <button type="button" id="ev-prev">이전</button><span id="ev-index" role="status"></span><button id="ev-next" type="button">다음</button>
     </div></div><div id="ev-table"></div></section>`+
    panel('어떤 표에서 계산했나',
      `<div class="controls">${go(target,'원래 시험 보기')}${go('methods?find='+g.source,'근거 표 · '+g.source)}
      ${go('methods?find=evidence-'+(D.evidence.football[k]?'football':'other')+'.csv','표본별 재검산 표')}</div>
      <p>기준 대비 일치율은 모든 표본의 일치 수를 합친 뒤 전체 기준 수로 나눴습니다. 중앙값은 기준이 한 건 이상인 ${g.level}마다 비율 한 개씩만 사용합니다. 같은 경기의 여러 영상이나 같은 선수가 반복될 수 있습니다.</p>`)
   const list=g.values.filter(q=>slice===-1||(q.target?Math.min(9,Math.floor(q.hit*10/q.target))===slice:slice===10))
   const scores=(a,b)=>!a.target||!b.target?Number(!a.target)-Number(!b.target):
     (order.value==='high'?-1:1)*(evScore(a)-evScore(b))||b.target-a.target
   if(order.value==='volume')list.sort((a,b)=>b.target-a.target)
   else if(order.value!=='name')list.sort(scores)
   const total=Math.max(1,Math.ceil(list.length/size))
   function show(){
    const number=Number.isSafeInteger(index)?index:1
    index=Math.min(total,Math.max(1,number))
    $('#ev-index').textContent=num(index)+' / '+num(total)
    $('#ev-prev').disabled=index<=1
    $('#ev-next').disabled=index>=total
    $('#ev-title').textContent=evBin(slice)+' · '+g.level+' '+num(list.length)+'개'
    $('#ev-table').innerHTML=table(variant,[g.level,'일치',issued,g.kind==='readiness'?'전체 시점':'기준',secondary,primary,'제외 시 전체'],
     list.slice(size*(index-1),index*size).map(q=>[
       evUnit(k,g,q),num(q.hit),num(q.reported),num(q.target),share(q.hit,q.reported),share(q.hit,q.target),
       share(g.hit-q.hit,g.target-q.target,2)
     ]))
    $('#ev-link').setAttribute('href','#evidence?'+new URLSearchParams({key:k,sort:order.value,bin:slice,page:index}))
   }
   for(const button of $$('[data-ev-bin]'))button.onclick=()=>{
    const v=Number(button.dataset.evBin)
    slice=slice===v?-1:v
    index=1
    refresh()
    $('[data-ev-bin="'+v+'"]')?.focus({preventScroll:true})
   }
   $('#ev-prev').onclick=()=>{index--;show()}
   $('#ev-next').onclick=()=>{index++;show()}
   show()
 }
 function first(){index=1;slice=-1;refresh()}
 sport.onchange=()=>{populate();first()}
 keys.onchange=first
 order.onchange=()=>{index=1;refresh()}
 populate(chosen)
 refresh()
}

