const comboModes = [
  ['skill-observed','호주 A리그 · 감지 좌표'],
  ['skill-all','호주 A리그 · 추정 포함'],
  ['metrica-all','Metrica 3차전']
]
const comboTypes = {
  live:'당시 원투 표시', late:'경기 후에만 원투', kind:'다른 제목', inside:'같은 카드 중간',
  split:'같은 카드로 묶이지 않음', extra:'다른 사건이 끼어듦', first:'첫 패스만', last:'리턴만', none:'두 패스 누락'
}
function comboType(r) {
  if (r.live) return 'live'
  if (r.named) return 'late'
  if (r.leading) return 'kind'
  if (r.together) return 'inside'
  if (r.ordered) return 'split'
  if (r.matched) return 'extra'
  if (r.first) return 'first'
  return r.last?'last':'none'
}
const comboName=r=>comboTypes[comboType(r)]
const comboTag=(key,hz)=>key.replace('-', '-'+hz+'-')
const comboWindowNames = {two:'2회 연속',three:'3회 연속',four:'4회 연속',return:'원투 조건 · 2m 이상',clear:'원투 조건 · 3m 이상'}
function combos(hz){
  const total=F.combinations
  if(!total)return note('연속 동작 검증 자료를 집계하고 있습니다.')
  const list=Object.entries(total).map(([tag,q])=>{
    const v=q.bins.return
    return [esc(tagLabel(tag)),num(v.ref),num(v.matched),num(v.together),num(v.leading),num(v.named),num(v.live),
            box(v.named,q.labelled),countpct(v.live,v.ref)]
  })
  return panel('주고받은 두 패스가 원투로 표시됐나',
    table('연속 패스에서 원투 표시까지',['조건','참고 장면','두 패스 일치','같은 카드','카드 시작','원투 제목','당시 표시','일치 / 출력','참고 중 당시 표시'],list)+
    note('두 패스를 찾아도 카드 중간에 들어가면 제목에 표시되지 않을 수 있습니다. 실제 작전 의도를 확인할 수 없어, 위치와 시간 조건을 만족하는 움직임을 참고 기준으로 사용했습니다.')+
    details('대조 기준과 자료 범위',`<p>호주 A리그의 성공 패스는 다음 소유가 해당 선수의 패스 수신으로 기록돼야 두 시점을 확인할 수 있습니다. Metrica는 전달 사이에 받은 선수가 공을 몰고 가는 동작만 허용했습니다. 분데스리가는 이 비교에서 제외했습니다.</p>
      <p>같은 전후반과 팀에서 출발·도착 선수와 두 시각 각각 ±0.6초가 일치하는 패스만 한 번씩 연결했습니다. 앱의 패스와 전술 카드에는 공급사의 사건 표기를 입력하지 않았습니다. 출력 중 일치하지 않은 카드에는 기록 누락과 기준 차이도 포함됩니다.</p>
      <p>원투는 A가 B에게 보내고, B가 1.8초 이내에 돌려줘 A가 받는 장면입니다. 전체 5초 이내, 최초 출발과 마지막 도착 위치의 직선거리 2m 이상으로 정했습니다. 거리는 공급사 사건 위치 기준입니다. 3m 기준도 아래에서 비교할 수 있습니다.</p>
      <p>당시 표시는 두 번째 패스를 확인한 시점의 기록과 좌표까지만 앱에 다시 넣어 그 두 패스에 원투라는 이름이 붙는지 확인한 결과입니다. 계산 속도와 방송 시차는 측정하지 않았습니다.</p>`),
    'Metrica와 SkillCorner 21경기 · 같은 장면을 조건별로 비교했습니다. 위의 처리 주기를 바꾸면 아래 상세 결과가 바뀝니다.')+
    panel('연속 패스의 단계별 확인',
      `<div class="line">${select('combo-source','경기와 좌표',comboModes,'skill-observed',true)}
       <strong id="combo-hz">초당 ${hz}회</strong></div><div id="combo-stages" class="stack"></div>`,
      '한 선수가 받은 뒤 다음 패스를 보내야 합니다. 수신 사이 간격은 5초, 전체 구간은 10초까지입니다. 연속 구간은 일부 동작이 겹칠 수 있습니다.')+
    panel('원투 장면별 시각 비교',
      `<div class="line" id="combo-filter"></div><div id="combo-list" aria-live="polite"></div>
       <div id="combo-detail" class="stack"></div>`,
      '시각은 자료 속 경과 시간입니다. 선수는 이 경기 안에서 부여한 추적 번호로 표시합니다. 같은 장면을 두 처리 주기에서 나란히 살펴볼 수 있습니다.','return-view')
}
function comboStages(d){
  const q=d.bins.return
  const grid=Object.entries(comboWindowNames).map(([key,name])=>{
    const r=d.bins[key]
    return [name,num(r.ref),num(r.first),num(r.last),num(r.matched),num(r.ordered),num(r.together),
            countpct(r.together,r.ref)]
  })
  return cards(
     stat('양 끝 확인',box(d.verified,d.all),'기록된 완료 패스 중'),
     stat('앱 패스와 연결',box(d.matches,d.verified),'출발과 도착 모두 확인'),
     stat('두 패스 일치',box(q.matched,q.ref),'원투 조건에 맞는 장면 중'),
     stat('원투 판정 대기',Number.isFinite(d.lag)?fmt(d.lag,2)+'초':'—','연결된 리턴 수신부터 확인까지 중앙값'))+
   table('패스 수에 따라 연결되는 구간',['조건','기준','처음 일치','끝 일치','전부 일치','순서 유지','같은 카드','같은 카드 비율'],grid)+
   `<p>순서 유지는 다른 사건이 끼어들지 않은 경우입니다. 전술 카드 한 장에 들어간 원투 후보 ${num(q.together)}개 중 ${num(q.together-q.leading)}개가 앞선 동작에 이어 붙었습니다. 원투라는 제목을 붙인 카드 ${num(d.labelled)}개 중 ${num(q.named)}개가 참고 장면과 연결됐습니다.</p>`
}

function comboTimeline(e,twin,hz){
  const labels=['참고',hz+'Hz',(15-hz)+'Hz']
  const rows=[
    [{start:e.start,end:e.at},{start:e.release,end:e.end}],
    [e.firstApp,e.lastApp],[twin.firstApp,twin.lastApp]
  ]
  const start=e.start-.75, span=e.end-e.start+1.5
  const at=t=>106+636*(t-start)/span
  const colour=['#055f51','#96411e']
  const axis=Array.from({length:Math.ceil(span)},(_,j)=>j)
    .filter(j=>j<=span-.75).map(j=>`<path d="M${at(e.start+j)},26v139" stroke="#e1e8e6" />
      <text x="${at(e.start+j)}" y="18" text-anchor="middle" fill="#486266">+${j}초</text>`).join('')
  const bars=rows.map((pair,k)=>{
    const y=50+k*48
    const lines=pair.map((q,j)=>{
      if(!q)return ''
      const a=at(q.start),b=at(q.end),top=y+(j?6:-6)
      return `<g stroke="${colour[j]}" fill="${colour[j]}"><title>${labels[k]} · ${j?'리턴':'첫 패스'} · ${clock(q.start,2)} ~ ${clock(q.end,2)}</title>
        <path d="M${a} ${top} H${b}" stroke-width="5" />
        <circle cx="${a}" cy="${top}" r="4.4" fill="#fff" stroke-width="2.5"/>
        <circle cx="${b}" cy="${top}" r="4.4"/></g>`
    }).join('')
    return `<text x="22" y="${y+5}" fill="#14292d">${labels[k]}</text><path d="M106 ${y}h636" stroke="#cad8d5" stroke-dasharray="3 4"/>${lines}`
  }).join('')
  return `<div class="combo-time"><svg viewBox="0 0 768 175" role="img" aria-label="원투 패스의 출발과 도착 시각을 첫 출발부터 초 단위로 비교">
     ${axis}${bars}</svg></div><small>첫 패스는 초록색 윗줄, 리턴은 갈색 아랫줄입니다. 빈 원이 출발, 채운 원이 수신입니다. 일치한 패스만 그렸습니다.</small>`
}

function bindCombos(hz){
  const source=$('#combo-source')
  function loadGroup(){
    const tag=comboTag(source.value,hz),d=F.combinations[tag]
    const other=F.combinations[comboTag(source.value,15-hz)]
    const titles=new Map(F.matches.filter(m=>m.tag===tag).map(m=>[String(m.key),m.title]))
    const entries=d.returns.map((e,i)=>({e,i,twin:other.returns[i],label:titles.get(String(e.key))||e.key}))
    const games=[...new Map(entries.map(r=>[r.e.key,r.label]))]
    const kinds=Object.entries(comboTypes).filter(([k])=>entries.some(r=>comboType(r.e)===k))
    $('#combo-stages').innerHTML=comboStages(d)
    $('#combo-filter').innerHTML=select('combo-game','경기',[['all','전체 경기'],...games],'all',true)+
      select('combo-kind','현재 처리 주기의 결과',[['all','전체 결과'],...kinds],'all')+
      select('combo-distance','위치 간격',[[2,'2m 이상'],[3,'3m 이상']],2)
    function filter(){
      const game=$('#combo-game').value,kind=$('#combo-kind').value,min=Number($('#combo-distance').value)
      const keep=entries.filter(({e})=>(game==='all'||String(e.key)===game)&&(kind==='all'||comboType(e)===kind)&&e.gap>=min)
      const n=keep.length,live=keep.filter(v=>v.e.live).length,second=keep.filter(v=>v.twin.live).length
      const shared=keep.filter(v=>v.e.live&&v.twin.live).length
      $('#combo-list').innerHTML=`<p>선택한 ${num(n)}개 중 ${hz}Hz에서만 원투 표시 ${num(live-shared)}개, ${15-hz}Hz에서만 ${num(second-shared)}개, 두 조건 모두 ${num(shared)}개, 두 조건 모두 미표시 ${num(n-live-second+shared)}개입니다.</p>`+
        (n?`<div class="line">${select('combo-scene','참고 장면',keep.map((v,i)=>[v.i,`${i+1} · ${v.label} · ${clock(v.e.start,2)} · ${comboName(v.e)}`]),keep[0].i,true)}
        <button id="combo-prev" type="button">이전</button><button id="combo-next" type="button">다음</button></div>`:note('해당하는 장면이 없습니다. 경기나 결과 조건을 바꿔 보세요.'))
      const section=$('#combo-detail')
      section.innerHTML=''
      if(!n)return
      const pick=$('#combo-scene')
      const display=()=>{
        const {e,twin,label}=entries[Number(pick.value)]
        $('#combo-prev').disabled=pick.selectedIndex<=0
        $('#combo-next').disabled=pick.selectedIndex>=n-1
        const stamp=(m)=>m?clock(m.start,2)+' → '+clock(m.end,2):'—'
        const auto=(a,h)=>[h+'Hz',stamp(a.firstApp),stamp(a.lastApp),
             a.lastApp?clock(a.lastApp.known,2):'—',esc(comboName(a))]
        section.innerHTML=`<h3>${esc(label)} · ${e.scene===1?'전반':'후반'} · ${endpointNames[e.side]} · T${e.track} → T${e.other} → T${e.track}</h3>
           <p>전체 ${fmt(e.end-e.start,2)}초 · 중간 소유 ${fmt(e.release-e.at,2)}초 · 위치 간격 ${fmt(e.gap,2)}m · 기록 ${esc(e.id)} / ${esc(e.otherID)}</p>`+
          comboTimeline(e,twin,hz)+table('같은 원투 장면의 시각과 표시',['조건','첫 패스','리턴','리턴 확인','전술 카드'],[
             ['참고',clock(e.start,2)+' → '+clock(e.at,2),clock(e.release,2)+' → '+clock(e.end,2),'—','원투 조건 충족'],auto(e,hz),auto(twin,15-hz)])
      }
      pick.onchange=display
      $('#combo-prev').onclick=()=>{if(pick.selectedIndex>0){pick.selectedIndex-=1;display()}}
      $('#combo-next').onclick=()=>{if(pick.selectedIndex<n-1){pick.selectedIndex+=1;display()}}
      display()
    }
    for(const el of $$('#combo-filter select'))el.onchange=filter
    filter()
  }
  source.onchange=loadGroup
  loadGroup()
}
