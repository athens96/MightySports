import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { JSDOM, VirtualConsole } from 'jsdom'

const here = path.dirname(fileURLToPath(import.meta.url))
const preview = process.env.SV_PREVIEW === '1'
const root=preview ? path.join(process.env.LAB,'preview') : path.resolve(here,'../reports/real-validation')
const expectedDownloads={focused:220,full:406}
const focused=process.env.SV_COORDINATES==='1'
const file = focused ? path.resolve(here,'../reports/MightySports-Football-Audit.html') : path.join(root,'index.html')
const html = readFileSync(file,'utf8')
const summary = JSON.parse(readFileSync(path.join(root,'summary.json'),'utf8'))
const scripts = ['core','scenes','players','activity','football','role_audit','retained','moments','offball','cup','blocks','virtual_field','graph','pieces','restarts','delivery','footpass','features','posture','cover','clasico','pressure','evidence','scorebook','pass_sources','pass_clocks','retime','phases','counter','routes','ussf','alerts','ends','external','actions','combos','alignment','aerial','camera_lab','camera_tracks','camera_ball','camera_space','stadium','spacing','response','subjects','link_review','tac','camera','projection','mark_review','mark_video','contacts','overlap','codec','tracknet','majors','courses','rallies','rate_review','match_review','pass_trace','trial','camera_shift','acb','possessions','assists','arcs','angles','court_images','baseball_lab','book','mound','league','sports','navigation']
const app = scripts.map(k=>readFileSync(path.join(here,'report',k+'.js'),'utf8')).join('\n')
const hash = createHash('sha256').update(app).digest('base64')
const sig = "script-src 'sha256-"+hash+"'"
assert.ok(html.includes(sig),'CSP must cover the script bytes')
assert.ok(html.includes('<script>'+app+'</script>'),'build must match the local source')
assert.equal((html.match(/<script(?: |>)/gu)||[]).length,2,'only the data block and local JS are embedded')
const errors=[]
const vconsole = new VirtualConsole()
vconsole.on('jsdomError',e=>errors.push(e))
const dom = new JSDOM(html,{url:pathToFileURL(file).href,runScripts:'dangerously',
                         virtualConsole:vconsole,pretendToBeVisual:true})
const w=dom.window
const $=s=>w.document.querySelector(s)
const $$=s=>[...w.document.querySelectorAll(s)]
const main=()=>$('#page').textContent
const check=()=>{
  assert.equal(errors.length,0,errors[0]?.message)
  assert.ok(!$('#status').textContent)
  assert.ok($('#content h1').textContent.trim())
  assert.equal($$('nav a[aria-current]').length,1)
  assert.doesNotMatch(main(),/NaN|undefined|null|Infinity|\$\{/)
  const ids=$$('[id]').map(el=>el.id)
  assert.equal(new Set(ids).size,ids.length)
  for(const e of $$('input,select'))assert.ok(e.labels?.length||e.getAttribute('aria-label'))
  for(const a of $$('table'))assert.ok(a.caption?.textContent)
}
async function flip(hash) {
  if(w.location.hash==='#'+hash)return
  const ready=new Promise(resolve=>w.addEventListener('hashchange',resolve,{once:true}))
  w.location.hash=hash
  await ready
  check()
}
function change(selector,value,event='change'){
  const field=$(selector)
  field.value=String(value)
  field.dispatchEvent(new w.Event(event,{bubbles:true}))
  check()
}

test('report is offline, navigable and uses only a complete run',async()=>{
  assert.equal(summary.preview,preview)
  if(!preview)assert.deepEqual(summary.missing,[])
  const embedded=JSON.parse($('#payload').textContent)
  for(const key of ['cases','football','choices','snapshots','plans','players','shape']){
    assert.deepEqual(embedded[key],summary[key])
  }
  if(focused){
    assert.equal(embedded.focus,'coordinates')
    assert.equal(embedded.preview,false)
    assert.deepEqual(embedded.missing,[])
    assert.ok(!embedded.nba && !embedded.film)
    assert.equal(embedded.sources.length,16)
  }
  assert.equal($('#warning').hidden,focused||!preview)
  assert.equal($$('nav a').length,focused?6:(summary.ground&&summary.panorama?12:11))
  assert.ok(html.includes("connect-src 'none'"))
  assert.equal($$('iframe,object,embed,script[src],video,audio,form').length,0)
  assert.doesNotMatch(html,/\/Users\/|\/var\/folders|localhost|127\.0\.0\.1/)
  for(const item of $$('nav a')){
    await flip(item.hash.slice(1))
    assert.equal($('nav [aria-current]').hash,item.hash)
    if(!preview||focused)assert.doesNotMatch(main(),/진행 중인 실험|검사 중입니다/)
    for(const a of $$('#page a[href^="#"]')){
      assert.ok($$('nav a').some(n=>n.hash===a.hash.split('?')[0]),a.href)
    }
  }
})
test('replay toggles geometry, marks uncertainty and keeps references at the selected sample only',async()=>{
  for(let i=0;i<summary.cases.length;i++){
    await flip('scenes?case='+i)
    const row=summary.cases[i]
    const visible=row.frames[row.index].filter(p=>p[0]&&p[3]).length
    const all=row.frames[row.index].filter(p=>p[0]).length
    assert.equal($$('#diagram .swatch').length,visible)
    assert.equal($$('#diagram .swatch.ghost').length,0)
    assert.equal($('#stamp').value,'30')
    assert.equal($('#time').value,$('#stamp').getAttribute('aria-valuetext'))
    if(row.plan)assert.ok($('#now').textContent.includes(row.plan.detectedSpan.toFixed(2)))
    $('#plus').click()
    assert.equal($$('#diagram .swatch').length,all)
    assert.equal($$('#diagram .swatch.ghost').length,all-visible)
    if(row.plan)assert.ok($('#now').textContent.includes(row.plan.allSpan.toFixed(2)))
    if(row.lane){
      assert.ok($('#diagram').innerHTML.includes('#ffda74'))
      assert.ok($('#explanation').textContent.includes(row.lane.outcome==='successful'?'성공':'실패'))
    }
    if(row.press){
      assert.ok($('#now').textContent.includes('접근 대상'))
      assert.equal($$('#diagram [data-approach]').length,2)
      assert.ok($('#explanation').textContent.includes('공개 자료'))
      if(!row.press.actions[1].tag)assert.match($('#facts').textContent,/표시 없음/)
    }
    $('#shirts').click()
    assert.equal($$('#diagram g>text:not(.hint)').length,0)
    change('#stamp',0,'input')
    assert.ok($('#back').disabled)
    assert.ok(!$('#diagram').innerHTML.includes('#ffda74'))
    $('#next').click()
    assert.equal($('#stamp').value,'1')
    change('#stamp',60,'input')
    assert.ok($('#next').disabled)
    $('#center').click()
    assert.equal($('#stamp').value,'30')
    $('#seen').click()
    check()
  }
  $('#run').click()
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.ok(Number($('#stamp').value)>30)
  $('#run').click()
  assert.equal($('#run').textContent,'재생')
  await flip('scenes?case=999')
  assert.equal($('[data-case][aria-pressed=true]').dataset.case,'0')
})
test('football checks cover both rates, all analytical tabs and small denominators',async()=>{
  await flip('football')
  for(const hz of ['10','5']){
    change('#rate',hz)
    for(const el of $$('[data-analysis]')){
      el.click()
      check()
      const key=el.dataset.analysis
      assert.ok($$('#breakdown table').length)
      assert.equal(el.getAttribute('aria-pressed'),'true')
      if(key==='event'){
        const label=summary.football.groups['skill-'+hz+'-observed'].line.tp.toLocaleString('ko-KR')
        assert.ok(main().includes(label))
      }
      if(key==='layout'){
        const q=summary.football.layouts
        assert.ok($('#speed').hidden)
        assert.equal(q.skill.labelled,9383)
        for(const mode of ['observed','full']){
          change('#formation-data',mode)
          for(const limit of [1,4,8]){
            change('#formation-distance',limit,'input')
            const r=q.groups[mode].limits[String(limit)]
            assert.equal($('#formation-radius').value,limit+'m')
            assert.ok($('#formation-summary p').textContent.includes(r.all.toLocaleString('ko-KR')+' / '))
            assert.equal(r.met+r.wrongOnly,r.any)
            assert.equal(r.n-r.missed,r.met)
          }
        }
        change('#formation-distance','3','input')
        $('#formation-default').click()
        assert.equal($('#formation-distance').value,'8')
        for (const mode of Object.keys(q.groups)){
          change('#formation-set',mode)
          const names=Object.keys(q.groups[mode].labels)
          assert.equal($$('#formation-name option').length,names.length)
          const label=names.find(x=>!q.choices.includes(x))
          change('#formation-name',label)
          assert.ok($('#formation-confusion .caution'))
          change('#formation-name','4-4-2')
          assert.ok(!$('#formation-confusion .caution'))
          assert.equal($$('#formation-confusion .bar').length,Object.keys(q.groups[mode].labels['4-4-2'].calls).length)
        }
      }
      if(key==='styles'){
        const d=summary.football.styles
        assert.equal($$('#profiles tbody tr').length,18)
        assert.equal($('#speed').hidden,true)
        assert.ok(main().includes(d.total.seenOnlyLead.toLocaleString('ko-KR')))
        assert.equal(d.games.length,20)
        const p=d.total
        assert.equal(p.kept+p.other+p.coLead+p.tieLost+p.noLead,p.seenOnlyLead)
        assert.equal(p.seconds,d.games.reduce((v,r)=>v+r.seconds,0))
        assert.ok(p.persists<=p.adjacent&&p.adjacent<=p.seenOnlyLead)
        assert.equal(d.history.seen.checked,d.history.all.checked)
        assert.equal(d.history.seen.any+d.history.all.any,0)
      }
      if(key==='defence'){
        const d=summary.football.defence.groups['skill-'+hz+'-observed']
        assert.ok(main().includes(d.newPlayer.ref.toLocaleString('ko-KR')))
        assert.equal($$('#breakdown a[href*="case="]').length,3)
      }
      if(key==='press'){
        assert.match(main(),/322,028/)
        assert.ok($('.brand-source').src.startsWith('data:image/png;base64,'))
      }
    }
  }
})
test('match filters and player totals reconcile in every football variant',async()=>{
  await flip('players')
  for(const [tag,group] of Object.entries(summary.football.groups)){
    change('#inputSet',tag)
    const games=$$('[data-game]')
    assert.equal(games.length,group.games)
    const el=games.at(-1)
    el.click()
    const match=summary.football.matches.find(m=>m.key===el.dataset.game&&m.tag===tag)
    assert.equal($('#club').textContent,match.title)
    for(const role of ['received','sent']){
      change('#role',role)
      const all=$$('#playerRows tbody tr')
      assert.equal(all.length,summary.players.filter(r=>r.tag===tag&&r.key===match.key).length)
      const tot=i=>all.reduce((n,r)=>n+Number(r.cells[i].textContent.replaceAll(',','')),0)
      assert.deepEqual([tot(2),tot(3),tot(4)],[match.primary.tp,match.primary.pred,match.primary.ref])
    }
    for(const name of ['high','low','volume','time'])change('#rankGames',name)
  }
  change('#inputSet','skill-10-observed')
  change('#role','sent')
  for(const eps of ['0.3','1.0','3.0','0.6']){
    change('#tolerance',eps)
    assert.equal($('#scope dd')?.textContent,'20')
  }
  change('#team','H')
  assert.ok($$('#playerRows tbody tr').every(el=>el.cells[0].textContent.includes('홈')))
  const name=$('#playerRows tbody tr').cells[1].textContent
  change('#trackSearch',name,'input')
  assert.equal($$('#playerRows tbody tr').length,1)
  change('#trackSearch','<img src=x>','input')
  assert.ok($('#playerRows .empty'))
  assert.ok(!$('#playerRows img'))
})
test('each offline download is byte-for-byte equal to the table in the folder',async()=>{
  await flip('methods')
  const links=$$('a[download]')
  assert.equal(links.length,focused?expectedDownloads.focused:Object.keys(summary.files).length)
  if(!preview&&!focused)assert.equal(links.length,expectedDownloads.full)
  for(const a of links){
    assert.match(a.download,/^[a-z-]+\.csv$/)
    const target=a.getAttribute('href')
    assert.ok(target.startsWith('data:text/csv;charset=utf-8;base64,'))
    if(a.download==='football.csv')assert.equal(a.href,target)
    const bytes=Buffer.from(target.split(',')[1],'base64')
    assert.deepEqual(bytes,readFileSync(path.join(root,'csv',a.download)))
    assert.equal(bytes.toString('utf8').trim().split(/\r?\n/).length-1,summary.files[a.download])
  }
  assert.ok($$('.source-list a').length>=(focused?8:18))
  for(const a of $$('.source-list a')){
    assert.ok(a.href.startsWith('https://'))
    assert.match(a.rel,/noreferrer/)
  }
  check()
})
test('season-level validation retains exclusions and separates sensitivity results',{skip:focused},async()=>{
  await flip('baseball')
  const p = summary.baseball.players
  const yearLines = $$('#yearbook table')
  assert.equal(yearLines.length,3)
  assert.equal(yearLines[1].querySelectorAll('tbody tr').length,8)
  assert.equal(yearLines[2].querySelectorAll('tbody tr').length,13)
  const count = p.batters.rules.accepted+p.pitchers.rules.accepted
  assert.equal($$('#substitution details tbody tr').length,count)
  for(const d of [p.batters,p.pitchers]){
    assert.equal(d.held+d.eligible,d.active)
    assert.equal(d.rules.before,d.exact)
    assert.equal(d.rules.after,d.exact+d.rules.gained-d.rules.lost)
    assert.ok(d.rules.after<=d.complete)
  }
  assert.ok($('#yearbook').textContent.includes('타점'))
  $('.skip').click()
  assert.equal(w.document.activeElement,$('#content'))
  assert.equal(w.location.hash,'#baseball')
  assert.equal(w.eval('clock(59.8)'),'01:00')
  assert.equal(w.eval('clock(59.8,1)'),'00:59.8')
  check()
})
test('calibration cutoffs and paired camera sequences',{skip:focused||preview&&!summary.registration},async()=>{
  await flip('projection')
  const d=summary.registration
  const sn=d.sn
  for(const size of ['1','2','5']){
    change('#bound',size)
    const expected=sn.below[size].toLocaleString('ko-KR')
    assert.ok($$('#projected dd')[3].parentElement.querySelector('small').textContent.startsWith(expected+' / '))
  }
  assert.equal($$('#trace option').length,d.traces.length)
  if(!preview || d.placed){
    assert.equal(d.placed.points,85)
    assert.equal($$('#placement .table table').length,3)
    assert.equal($$('#trace-setup option').length,2)
    assert.equal($('#trace-setup').value,'2')
  }
  for(let i=0;i<d.traces.length;i++){
    change('#trace',i)
    const samples=d.traces[i].samples
    assert.equal($('#travel').value,'0')
    assert.equal($('#travel').max,String(samples.length-1))
    assert.equal($$('#travel-pair svg').length,2)
    for(const index of [0,Math.floor(samples.length/2),samples.length-1]){
      change('#travel',index,'input')
      const s=samples[index]
      assert.equal($$('#travel-pair circle.ref-dot').length,2*s.expected.length)
      for(const mode of (d.placed?[1,2]:[1])){
        if(d.placed)change('#trace-setup',mode)
        const cmp=s.measures[mode]
        assert.equal($('#travel').value,String(index))
        assert.equal($$('#travel-pair line').length,s.measures[0].estimated.length+cmp.estimated.length)
        assert.equal($$('#travel-history .track-strip i').length,samples.length)
        assert.equal($$('#travel-history .now').length,1)
        assert.ok($('#travel-history .now').classList.contains(cmp.marked?'hand':cmp.estimated.length?'auto':'hold'))
        assert.ok($$('#travel-pair h3')[1].textContent.includes(mode===1?'이상적':'직접 지정'))
      }
      assert.ok($('#travel-label').textContent.includes(String(s.frame)+'번째'))
    }
    assert.ok($('#travel-next').disabled)
    $('#travel-back').click()
    assert.equal($('#travel').value,String(samples.length-2))
  }
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'true')
  await flip('camera')
  assert.equal(w.eval('playTimer'),0)
})
test('image and ball stages use the available comparisons',{skip:focused},async()=>{
  await flip('camera?view=ball')
  assert.equal($('#study-ball').hidden,false)
  if(summary.specialist){
    assert.equal($$('#specialist details tbody tr').length,4)
    assert.ok($('#specialist').textContent.includes(String(summary.specialist.total.hidden)))
  }
  if(!preview){
    assert.ok($('#specialist'))
    assert.ok(main().includes('Infactory'))
    await flip('basketball')
    assert.ok(main().includes('DeepSport'))
    await flip('tennis')
    assert.ok(main().includes('OpenSportsLab'))
  }
})
test('pass review preserves independent IDs, dates and counts',{skip:focused||preview&&!summary.broadcast},async()=>{
  await flip('camera?view=passes')
  assert.equal($('#study-passes').hidden,false)
  assert.equal($$('#review-clip option').length,16)
  for(const mode of ['standard','detail']){
    const g=summary.broadcast[mode]
    change('#review-mode',mode)
    change('#review-clip','all')
    change('#review-grade','all')
    change('#review-link','all')
    assert.equal($$('#review-list tbody tr').length,g.counts.labels)
    for(const [filter,field] of [['hit','linked'],['miss','labels'],['extra','unlinked']]){
      change('#review-link',filter)
      const n=g.counts[field]-(filter==='miss'?g.counts.linked:0)
      assert.equal($$('#review-list tbody tr').length,n)
      assert.equal($('#review-grade').disabled,filter==='extra')
    }
    change('#review-link','hit')
    change('#review-grade','H')
    assert.equal($$('#review-list tbody tr').length,g.counts.highHits)
    change('#review-link','all')
    change('#review-grade','all')
    for(const clip of g.clips){
      change('#review-clip',clip.clip)
      assert.equal($$('#review-list tbody tr').length,clip.counts.labels)
      assert.ok($('#review-list').textContent.includes(clip.seq))
    }
  }
})
test('display all six grids and their actual control decisions',{skip:focused||preview&&!summary.trace},async()=>{
  await flip('camera?view=passes')
  assert.equal($('#study-passes').hidden,false)
  const {controls,trace}=summary
  assert.equal(controls.order.length,6)
  assert.equal(controls.frames,9058)
  assert.equal($$('#transfer-ref option').length,78)
  assert.equal($$('#transfer-top option').length,6)
  for (const v of controls.order){
    const q=trace.cells[v]
    const group=controls.cells[v]
    assert.equal(q.summary.linked,group.counts.linked)
    assert.equal(q.examined.linked,group.counts.predicted)
    assert.equal(Object.values(q.summary).reduce((n,r)=>n+r,0),78)
    assert.equal(Object.values(q.controls).reduce((n,r)=>n+r,0),q.summary.noCandidate)
    assert.equal(group.common.samples,369)
    assert.equal(group.common.player.ref,4763)
    change('#transfer-top',v)
    change('#transfer-bottom',v)
    assert.ok($('#transfer-diff').disabled)
  }
  change('#transfer-top','standard')
  change('#transfer-bottom','standard-10')
  assert.ok(!$('#transfer-diff').disabled)
  const previous=$('#transfer-ref').value
  $('#transfer-diff').click()
  assert.notEqual($('#transfer-ref').value,previous)
  for(const cell of ['standard','standard-10','detail','standard-25']){
    change('#transfer-bottom',cell)
    for(const sample of [0,14,35,77]){
      const ref=$$('#transfer-ref option')[sample].value
      change('#transfer-ref',ref)
      const [clip,tick]=ref.split('-').map(Number)
      const v=trace.cells[cell].clips[clip].rows.find(r=>r.start===tick)
      assert.equal($$('#transfer-state svg').length,2)
      const s=$$('#transfer-state svg')[1]
      assert.equal(s.querySelectorAll('rect').length,v.strip.length)
      assert.equal(s.querySelectorAll('circle').length,[...v.strip].filter(x=>/[A-Z]/.test(x)).length)
    }
  }
})
test('the registration test keeps the experimental and product counts separate',{skip:focused||preview&&!summary.aligned},async()=>{
  await flip('projection')
  const {remap,aligned}=summary
  let n=0
  for(const [k,r] of Object.entries(remap)){
    n+=r.cases.length
    assert.equal(r.updated.n+r.carried.n+r.reset.n,r.usable.n)
    assert.equal(r.pairs,r.samples-15)
    assert.equal(aligned[k].original.linked,aligned[k].shared+aligned[k].loss)
    assert.equal(aligned[k].alternative.linked,aligned[k].shared+aligned[k].gain)
    assert.equal(aligned[k].other.clips,10)
    if(summary.controls)assert.equal(summary.controls.cells[k].counts.linked,aligned[k].original.linked)
  }
  assert.equal($$('#shift-case option').length,n)
  assert.ok($('#camera-experiment'))
  for(let i=0;i<n;i++){
    change('#shift-case',i)
    assert.ok($('#shift-data .bar'))
    assert.ok($('#shift-data p').textContent.includes('원본'))
  }
})
test('the same swings can be followed by clip, side and outcome',{skip:focused||preview&&!summary.rallies},async()=>{
  await flip('tennis?view=rallies')
  assert.equal($('#study-rallies').hidden,false)
  const r=summary.rallies
  const f=r.groups.native_full, small=r.groups.small_full
  assert.equal($$('#rally-clip option').length,16)
  const entries=()=>$$('#rally-list tbody tr').length
  assert.equal(entries(),r.n)
  for(const key of Object.keys(r.notes)){
    change('#rally-clip',key)
    assert.equal(entries(),r.rows.filter(v=>String(v.clip)===key).length)
  }
  change('#rally-clip','all')
  for(const [id,total] of [
    ['all',r.n],['paired',r.paired],['new',r.rows.filter(v=>v.native_full.linked&&!v.small_full.linked).length],
    ['miss',r.n-f.linked],['extra',f.frames.calls+small.frames.calls-f.linked-small.linked]
  ]){
    change('#rally-check',id)
    assert.equal(entries(),total)
    change('#rally-side','near')
    const near=entries()
    change('#rally-side','far')
    assert.equal(near+entries(),total)
    change('#rally-side','all')
  }
  for(const g of Object.values(r.groups)){
    const values=Object.values(g.paired)
    assert.ok(values.every(n=>n>=0&&n<=r.paired))
    assert.ok(g.paired.linked<=g.paired.around)
  }
})
test('tennis timing and racket cues agree with all 22 test clips',{skip:focused||preview&&!summary.tennisContext},async()=>{
  await flip('tennis?view=continuity')
  assert.equal($('#study-continuity').hidden,false)
  const d=summary.tennisContext
  assert.equal(d.traces.length,22)
  let signals=0,visible=0,hidden=0
  const frame=()=>Number($('#tennis-frame').value)
  for(const [i,t] of d.traces.entries()){
    change('#tennis-clip',i)
    const marked=[...t.cues].flatMap((v,k)=>'+-'.includes(v)?[]:[k])
    assert.equal(frame(),marked[0])
    assert.equal(Number($('#tennis-frame').max),t.cues.length-1)
    assert.equal($$('#tennis-map rect').length,1+marked.length+t.cues.length)
    assert.ok($('#tennis-prev').disabled)
    for(const k of marked.slice(1)){
      $('#tennis-next').click()
      assert.equal(frame(),k)
      assert.match($('#tennis-inspect').textContent,/^(일치|12px 초과|미검출|가림 중)/)
    }
    assert.ok($('#tennis-next').disabled)
    if(marked.length>1){
      $('#tennis-prev').click()
      assert.equal(frame(),marked.at(-2))
    }
    const gap=[...t.cues].findIndex(v=>'+-'.includes(v))
    if(gap!==-1){
      change('#tennis-frame',gap,'input')
      assert.equal(frame(),gap)
      assert.ok($('#tennis-inspect').textContent.includes('시점 사이'))
    }
    signals+=marked.length
    visible += [...t.cues].filter(v=>'MEN'.includes(v)).length
    hidden += [...t.cues].filter(v=>'HU'.includes(v)).length
  }
  assert.equal(signals,d.test.labels)
  assert.equal(visible,summary.tennis.split.test.ref)
  assert.equal(hidden,summary.tennis.split.test.hidden)
  for(const partition of ['test','val','train','all']){
    change('#racket-group',partition)
    const details=$$('#racket-detail table')
    assert.equal(details.length,3)
    const [fields,offsets,motion]=details.map(t=>[...t.tBodies[0].rows])
    assert.deepEqual([fields.length,offsets.length,motion.length],[5,5,3])
    const integer=cell=>Number(cell.textContent.replaceAll(',',''))
    for(const [i,row] of offsets.entries()){
      const r=d[partition].clock[String(i-2)]
      assert.deepEqual([...row.cells].slice(1,5).map(integer),[r.labels,r.tp,r.pred,r.ref])
    }
    for(const [i,k] of ['inside','near','middle','far','unmarked'].entries()){
      const r=d[partition].bins[k]
      assert.deepEqual([...fields[i].cells].slice(1,5).map(integer),[r.clips,r.ref,r.pred,r.tp])
    }
    assert.equal(fields.reduce((n,r)=>n+Number(r.cells[2].textContent.replaceAll(',','')),0),d[partition].bins.close.ref+d[partition].bins.away.ref+d[partition].bins.unmarked.ref)
  }
})
test('return windows use the same provider records and their own matched touches at both rates',async()=>{
  await flip('football?tab=sequences')
  const studies=summary.football.combinations
  assert.equal(Object.keys(studies).length,6)
  let n=0
  for(const [key,d] of Object.entries(studies)){
    const [data,hz,kind]=key.split('-')
    const twin=studies[[data,15-Number(hz),kind].join('-')]
    const q=d.bins.return
    n+=q.ref
    assert.equal(q.ref,d.returns.length)
    assert.equal(q.ref,data==='skill'?919:70)
    assert.equal(d.returns.filter(r=>r.gap>=3).length,d.bins.clear.ref)
    for(const stage of Object.keys(q))assert.equal(q[stage],d.returns.filter(r=>r[stage]).length)
    for(const [i,r] of d.returns.entries()){
      const b=twin.returns[i]
      for(const label of ['id','otherID','key','scene','side','track','other','start','end','at','release','gap']){
        assert.equal(r[label],b[label])
      }
      assert.ok(r.start<r.at&&r.at<=r.release&&r.release<r.end&&r.end-r.start<=5.00001)
      assert.ok(r.gap>=2&&r.release-r.at<=1.80001)
      for(const [e,s,t] of [[r.firstApp,r.start,r.at],[r.lastApp,r.release,r.end]]){
        if(e)assert.ok(Math.abs(e.start-s)<=.600001&&Math.abs(e.end-t)<=.600001&&e.known>=e.end)
      }
      if(r.live){
        assert.ok(r.named&&r.leading&&r.together&&r.matched)
        assert.equal(r.firstApp.card,r.lastApp.card)
        assert.equal(r.firstApp.order,0)
        assert.equal(r.lastApp.order,1)
      }
    }
    change('#rate',hz)
    change('#combo-source',data+'-'+kind)
    assert.ok($('#combo-hz').textContent.includes(hz))
    assert.equal($('#combo-scene').options.length,d.returns.length)
    assert.equal($('#combo-game').options.length,d.games+1)
    change('#combo-distance',3)
    assert.equal($('#combo-scene').options.length,d.bins.clear.ref)
    change('#combo-distance',2)
    change('#combo-kind','live')
    assert.equal($('#combo-scene').options.length,q.live)
    assert.ok($('#combo-prev').disabled)
    $('#combo-next').click()
    assert.equal($('#combo-scene').selectedIndex,1)
    const idx=Number($('#combo-scene').value),a=d.returns[idx]
    assert.equal($('#combo-detail tbody').rows.length,3)
    assert.ok($('#combo-detail').textContent.includes(String(a.otherID)))
    assert.equal($$('#combo-detail svg circle').length,8+2*Number(twin.returns[idx].first)+2*Number(twin.returns[idx].last))
    change('#combo-game',a.key)
    assert.equal($('#combo-scene').options.length,d.returns.filter(r=>r.key===a.key&&r.live).length)
    change('#combo-kind','none')
    check()
  }
  assert.equal(summary.files['returns.csv'],n)
  assert.equal(summary.files['combinations.csv'],410)
})
test('the second broadcast sample keeps all sources, independent runs and alternative calls separate',
  {skip:focused||preview&&!summary.trial},async()=>{
  await flip('camera?view=trial')
  assert.equal($('#study-trial').hidden,false)
  const {trial:t,controls}=summary
  assert.equal(t.n,82)
  assert.equal(t.frames,11113)
  assert.equal(t.annotations,145228)
  assert.equal(t.independent,t.cells.standard.counts.samples+t.cells.detail.counts.samples)
  assert.equal(t.ids.length,4)
  assert.equal(t.ids.some(id=>controls.ids.includes(id)),false)
  assert.equal(summary.files['trial-clips.csv'],90)
  let rows=0
  for(const key of t.order){
    const d=t.cells[key],v=d.delta
    assert.equal(v.original.linked,v.shared+v.loss)
    assert.equal(v.alternative.linked,v.shared+v.gain)
    assert.equal(v.labels,v.neither+v.shared+v.gain+v.loss)
    assert.equal(v.labels,82)
    assert.equal(d.counts.high,69)
    assert.equal(v.clips,15)
    const extra=v.original.unlinked+v.alternative.unlinked
    rows+=2*t.n+extra
    change('#trial-setting',key)
    change('#trial-movie','all')
    for(const [filter,n] of Object.entries({all:t.n,gain:v.gain,loss:v.loss,none:v.neither,both:v.shared,extra})){
      change('#trial-filter',filter)
      assert.equal($$('#trial-inspector tbody tr').length,n)
    }
    change('#trial-filter','all')
    change('#trial-movie',d.clips.at(-1).clip)
    assert.ok($('#trial-inspector').textContent.includes(d.clips.at(-1).note))
  }
  assert.equal(summary.files['trial-passes.csv'],rows)
})
test('leave one broadcast out and pair the same observations across cells',
  {skip:focused||preview&&!summary.joint},async()=>{
  await flip('camera?view=trial')
  const j=summary.joint
  assert.equal(j.total,9**9)
  assert.equal(j.sets,24310)
  assert.equal(j.rows.length,9)
  assert.equal(summary.files['broadcast-pair.csv'],54)
  assert.deepEqual([j.pairs[0].shared,j.pairs[0].first,j.pairs[0].second],[29,10,17])
  for (const [i,p] of j.pairs.entries()){
    change('#joint-pair',i)
    assert.equal(p.shared+p.first+p.second+p.neither,160)
    assert.equal(p.more+p.fewer+p.tied,9)
    assert.ok(p.interval[0]<=p.effect&&p.effect<=p.interval[1])
    for (const [k,r] of j.rows.entries()){
      change('#joint-drop',r.id)
      const expected=j.rows.filter(q=>q.id!==r.id).reduce((v,x)=>v+x.cells[p.right].linked-x.cells[p.left].linked,0)/(160-r.cells[p.left].labels)
      assert.equal(p.removed[k],expected)
      const out=$$('#joint-out dd')[2].textContent
      assert.equal(parseFloat(out),Number((expected*100).toLocaleString('ko-KR',{maximumFractionDigits:2})))
      assert.equal($$('#joint-out tbody tr').length,9)
    }
  }
})
test.after(()=>dom.window.close())

test('basketball screens use matching actors, quarter, visible assignments and actual confirmation time',
  {skip:focused||preview&&!summary.acb},async()=>{
  await flip('basketball')
  const a=summary.acb
  assert.equal(a.games.length,10)
  assert.equal(a.scores,20)
  assert.equal(a.stats.detectedBall,0)
  assert.ok(main().includes('829,704'))
  assert.equal($$('#acb-scene option').length,a.examples.length)
  assert.equal(a.examples.length,7)
  for(const [i,c] of a.examples.entries()){
    change('#acb-scene',i)
    assert.equal(Number($('#acb-index').value),c.index)
    assert.equal($$('#acb-svg [data-acb-player]').length,10)
    assert.equal(c.frame0+c.index,c.anchor)
    assert.ok($('#acb-tick').textContent.includes(c.anchor.toLocaleString('ko-KR')))
    assert.equal($$('#acb-svg polyline').length,4)
    $('#acb-mark').click()
    assert.equal($$('#acb-svg line').length,0)
    $('#acb-mark').click()
    assert.equal($$('#acb-svg line').length,c.frames[c.index].guards.filter(Number.isInteger).length)
    $('#acb-path').click()
    assert.equal($$('#acb-svg polyline').length,0)
    change('#acb-index',0,'input')
    assert.ok($('#acb-back').disabled)
    $('#acb-next').click()
    assert.equal($('#acb-index').value,'1')
    for(const btn of $$('[data-acb-go]')){
      btn.click()
      assert.equal($('#acb-index').value,btn.dataset.acbGo)
      check()
    }
    if(c.choice.switch){
      change('#acb-index',c.choice.switch-c.frame0-1,'input')
      assert.ok(!$('#acb-status').textContent.includes('교환 표시'))
      $('#acb-next').click()
      assert.ok($('#acb-status').textContent.includes('교환 표시'))
    }
    change('#acb-index',c.frames.length-1,'input')
    assert.ok($('#acb-next').disabled)
    assert.doesNotMatch($('#acb-svg').outerHTML,/NaN|undefined/)
  }
  for(const [key,row]of Object.entries(a.cells)){
    change('#acb-cell',key)
    for(const [margin,m]of Object.entries(row.totals)){
      change('#acb-margin',margin)
      const tab=$$('#acb-tables table:first-of-type')[0]
      const matrix=[...tab.tBodies[0].rows].map(r=>[...r.cells].slice(1,4).map(td=>Number(td.textContent.replaceAll(',',''))))
      assert.deepEqual(matrix,['pass','screen','switch','drive'].map(k=>[m[k].tp,m[k].pred,m[k].ref]))
    }
  }
  change('#acb-speed',1)
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'true')
  await flip('football')
  assert.equal(w.eval('playTimer'),0)
})

test('extra European league match retains missing intervals and separate keeper assumptions',async()=>{
  const q=summary.football.groningen
  assert.equal(q.quality.eligible,26)
  assert.deepEqual(q.quality.coordinatesOnly,[[895106,2]])
  assert.deepEqual(q.quality.physicalOnly,[[893106,2]])
  await flip('football?tab=turn')
  for(const hz of ['10','5']){
    change('#rate',hz)
    const z=q.conditions[hz].changes
    for(const k of ['normal','keeper']){
      change('#recovery-role',k)
      change('#recovery-team','all')
      change('#recovery-filter','all')
      const r=z.scores[k]
      assert.equal($$('#recoveries tbody tr').length,r.base.ref+r.base.fp)
      change('#recovery-filter','missing')
      assert.equal($$('#recoveries tbody tr').length,r.base.fn)
      change('#recovery-filter','agree')
      assert.equal($$('#recoveries tbody tr').length,r.right-z.rows.filter(x=>x[k+'Class']==='lateOrEarly').length)
      change('#recovery-team','A')
      assert.ok($$('#recoveries tr').length>0)
    }
  }
  await flip('football?tab=activity')
  for(const hz of ['10','5']){
    change('#rate',hz)
    for(const scope of ['gross','net']){
      change('#activity-scope',scope)
      const p=q.conditions[hz][scope]
      assert.equal($$('[data-person-m]').length,p.overall.n)
      assert.equal(p.windows.n,415)
      assert.equal(p.omitted,10)
      change('#activity-player',95573)
      assert.ok(main().includes('열 제목 확인 필요'))
      assert.equal($$('button[data-person-m="95573"][aria-pressed="true"]').length,1)
      $('button[data-person-m="888778"]').click()
      assert.equal($('#activity-player').value,'888778')
      assert.equal($$('#activity-details table')[1].tBodies[0].rows.length,20)
      assert.ok(!main().includes('열 제목 확인 필요'))
      check()
    }
  }
})

test('basketball close-ups separate measured settings and post-hoc changes',
  {skip:focused||preview&&!summary.basketSize},async()=>{
    await flip('basketball?view=stills')
    assert.equal($('#study-stills').hidden,false)
    const all=summary.basketSize
    const rows=$$('#close-balls table tbody tr')
    assert.equal(rows.length,5)
    for(const [i,r] of [all.near,...['small','large','visible','occluded'].map(k=>all.near.subsets[k])].entries()){
      assert.equal(Number(rows[i].cells[1].textContent),r.modes.auto.ref)
      assert.equal(Number(rows[i].cells[5].textContent),r.stages.base.any)
      assert.equal(Number(rows[i].cells[6].textContent),r.stages.extended.any)
    }
    assert.equal(summary.files['basket-size.csv'],434)
    assert.deepEqual([all.near.gain,all.near.loss,all.remote.gain,all.remote.loss],[0,0,0,0])
})

test('independent E-BARD scores keep player, image and multi-ball denominators distinct',
  {skip:focused||preview&&!summary.basketResolution},async()=>{
    await flip('basketball?view=highlights')
    assert.equal($('#study-highlights').hidden,false)
    const r=summary.basketResolution
    const read=(el,k)=>Number(el.cells[k].textContent.replaceAll(',',''))
    assert.equal(summary.files['basket-resolution.csv'],2234)
    assert.equal(r.test.cells.auto.object.ref,152)
    assert.equal(r.test.cells.auto.ref,149)
    assert.equal(r.test.multi,3)
    const sources=['test','valid','train'].map(k=>r[k])
    assert.equal(sources.reduce((s,x)=>s+x.players.auto.ref,0),15295)
    for(const k of ['test','valid','train']){
      change('#broadcast-hoop',k)
      const tables=$$('#court-result table')
      assert.equal(tables.length,2)
      for(const [i,mode]of ['auto','detail'].entries()){
        const q=r[k].cells[mode],p=r[k].players[mode]
        assert.deepEqual([1,2,3,6,8].map(j=>read(tables[0].tBodies[0].rows[i],j)),[q.tp,q.pred,q.ref,q.unlabelled,p.official])
        assert.deepEqual([1,2,3].map(j=>read(tables[1].tBodies[0].rows[i],j)),[p.tp,p.pred,p.ref])
        assert.equal(q.tp,q.sameHit+q.gain)
        assert.equal(q.sameHit+q.loss,r[k].cells.auto.tp)
      }
    }
    for(const opt of $$('#basket-size-choice option')){
      change('#basket-size-choice',opt.value)
      const q=r[opt.value]||r.near.size[opt.value]
      const rows=$$('#basket-size-result tbody tr')
      for(const [i,mode]of ['auto','expanded','shrunk','joined','limited'].entries()){
        const z=q.cells[mode]
        assert.deepEqual([1,2,3,4,5,8,9].map(j=>read(rows[i],j)),[z.candidate,z.sized,z.tp,z.pred,z.ref,z.gain,z.loss])
      }
    }
  })


test('first tactical displays remain separate from external intervals and comparison clocks',async()=>{
  await flip('football?tab=phases')
  assert.ok($('#speed').hidden)
  const d=summary.football.phases
  assert.equal(d.n,8834)
  assert.equal(summary.files['phases.csv'],6672)
  assert.equal(summary.files['phase-matrix.csv'],720)
  for(const arm of ['seen','all']){
    change('#phase-track',arm)
    const group=d.cells[arm]
    let count=0
    for(const [k,r]of Object.entries(group.results)){
      change('#phase-filter',k)
      count+=r.stats.inside.ref
      assert.equal($('#phase-name').value,k)
      assert.equal($('#phase-conditions table tbody').rows.length,7)
      assert.equal($$('#phase-conditions table')[1].tBodies[0].rows.length,20)
      assert.equal($('#phase-main table tbody').rows.length,5)
      assert.ok($('#phase-main').textContent.includes(r.stats.inside.tp.toLocaleString('ko-KR')+'회'))
      assert.equal(r.stats.inside.pred,Object.values(group.matrix[k]).reduce((a,b)=>a+b,0))
    }
    assert.equal(count,6672)
    for(const name of Object.keys(group.matrix)){
      change('#phase-name',name)
      const n=Object.values(group.matrix[name]).reduce((a,b)=>a+b,0)
      assert.ok($('#phase-distribution').textContent.includes(n.toLocaleString('ko-KR')+'회'))
    }
  }
})

test('tactical evidence replay preserves the same pass, time and correct input rate',async()=>{
  await flip('football?tab=actions')
  assert.equal(summary.files['actions.csv'],320)
  assert.equal(summary.files['action-passes.csv'],1220)
  const d=summary.football.actionReview
  let clips=0
  for(const [kind,cases] of Object.entries(d.cases)){
    change('#action-kind',kind)
    assert.equal($('#action-clip').options.length,Object.keys(cases).length)
    for(const [id,c]of Object.entries(cases)){
      change('#action-clip',id)
      assert.equal($$('#action-scene table').at(-1).tBodies[0].rows.length,c.paths.length)
      assert.equal(Number($('#action-clock').value),c.index)
      assert.equal(Number($('#action-clock').max),c.frames.length-1)
      assert.equal($('#action-live table tbody').rows.length,4)
      $('#action-begin').click()
      assert.equal(Number($('#action-clock').value),Math.round((c.paths[0].start-c.start)*10))
      $('#action-end').click()
      assert.equal(Number($('#action-clock').value),c.index)
      for(const arm of ['observed','all']){
        change('#action-mode',arm)
        for(const hz of [5,10]){
          const before=$('#action-clock').value
          change('#rate',hz)
          assert.equal($('#action-clock').value,before)
          assert.equal($('#action-clip').value,id)
          assert.equal($('#action-kind').value,kind)
          assert.equal($('#action-mode').value,arm)
          const app=c.apps['skill-'+hz+'-'+arm]
          const k=$('[data-jump-action="'+hz+'"]')
          assert.equal(k.disabled,app.peak===null)
          if(app.peak!==null){
            k.click()
            assert.equal(Number($('#action-clock').value),Math.round((app.peak-c.start)*10))
            const value=$('[data-rate-status="'+hz+'"] b').textContent
            assert.equal(value,['조건 미달','조건 충족','공동 1순위','단독 1순위'][app.level])
            const tests=app.at[app.peak].test
            const labels=$$('#action-live tbody tr').map(tr=>tr.cells[hz===10?1:2].textContent)
            assert.deepEqual(labels,[...tests].map(key=>({'0':'미달','1':'충족','?':'보류'})[key]))
          }
          change('#action-clock',1,'input')
          const row=c.frames[hz===10?1:0]
          assert.equal($$('#action-pitch .swatch').length,row.filter(v=>v[0]&&(v[3]||arm==='all')).length)
          assert.equal($$('#action-pitch .ball').length,Number(row.some(v=>!v[0]&&(v[3]||arm==='all'))))
        }
      }
      clips++
    }
  }
  assert.equal(clips,19)
  change('#action-clock',0,'input')
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'true')
  await new Promise(done=>w.setTimeout(done,180))
  assert.ok(Number($('#action-clock').value)>0)
  $('[data-analysis="phases"]').click()
  assert.equal($('#run'),null)
  check()
})


test('trajectory experiment keeps motion, contact and human annotations separate',
  {skip:focused||preview&&!summary.contact},async()=>{
    await flip('tennis?view=contact')
    const d=summary.contact
    assert.equal(summary.files['tennis-contacts.csv'],40)
    assert.equal(summary.files['tennis-events.csv'],1186)
    assert.equal(summary.files['tennis-points.csv'],313)
    assert.ok(!$('#study-contact').hidden)
    assert.equal($$('[data-study-content]:not([hidden])').length,1)
    const sampleRows=()=>$$('#ct-axis tbody tr')
    for(const [split,z] of Object.entries(d.external)){
      change('#ct-split',split)
      assert.equal($('#ct-clip').options.length,z.clips)
      for(const [i,a] of z.records.entries()){
        change('#ct-clip',i)
        for(const [mode,calls] of Object.entries(a.calls)){
          change('#ct-mode',mode)
          assert.equal($$('[data-ct-symbol]').length,calls.length+a.events)
          assert.equal($$('#ct-axis svg line').length,calls.filter(p=>p.link!==null).length)
          for(const view of ['raw','rally']){
            change('#ct-view',view)
            for(const kind of ['B','H']){
              change('#ct-kind',kind)
              const s=a.scores[mode][view][kind]
              assert.equal(sampleRows().filter(r=>r.cells[7].textContent==='일치').length,s.tp)
              assert.equal(sampleRows().filter(r=>r.cells[7].textContent!=='제외').length,s.tp+s.fp+s.fn)
              const rows=$$('#ct-incoming tbody tr')
              assert.equal(rows.length,5)
              for(const [i,key]of ['full','fifteen','ten','five','low'].entries()){
                const stage=z.app[key][view][kind]
                assert.equal(rows[i].cells[6].textContent,String(stage.after))
                if(key==='five')assert.equal(stage.after,0)
              }
            }
          }
        }
      }
    }
    $('[data-study-view="paris"]').click()
    check()
    assert.equal($('#study-contact').hidden,true)
    assert.equal($('#study-paris').hidden,false)
    assert.equal($$('#study-paris table').length,4)
    assert.ok($('#study-paris').textContent.includes(d.paris.all.n.toLocaleString('ko-KR')))
    $('[data-study-view="contact"]').click()
    assert.ok(!$('#study-contact').hidden)
    assert.equal($('#ct-kind').value,'H')
    assert.equal($('#ct-view').value,'rally')
  })

test('external clock cross-check keeps the same calls and distinguishes the six UTC joins',async()=>{
  await flip('football?tab=retime')
  const d=summary.football.retime
  assert.equal(summary.files['pass-time.csv'],42)
  assert.equal(d.all.shift.n,4693)
  assert.equal(d.direct.shift.n,3978)
  assert.equal(d.all.byRate['10'].all.aligned.tp,3313)
  assert.equal(d.all.byRate['10'].all.utc.tp,906)
  assert.equal(d.all.byRate['10'].all.aligned.pred,3822)
  assert.equal(d.all.byRate['10'].all.neither,1348)
  assert.equal(d.all.byRate['10'].later.aligned.tp,2916)
  assert.equal(d.all.distance[0].n,4684)
  for(const g of [d.all,d.direct,...d.games]){
    change('#dfl-group',g.key)
    for(const hz of [10,5,25]){
      change('#dfl-hz',hz)
      const r=g.byRate[hz].all
      assert.equal($('#dfl-out table:last-of-type')!==null,true)
      assert.equal($$('#dfl-out table').at(-1).tBodies[0].rows.length,g.games)
      assert.ok($('#dfl-out').textContent.includes(r.aligned.tp.toLocaleString('ko-KR')))
      assert.equal(r.utc.pred,r.aligned.pred)
      assert.equal(r.utc.tp,r.both+r.utcOnly)
      assert.equal(r.aligned.tp,r.both+r.alignedOnly)
      assert.equal(r.aligned.ref,g.original-g.missing)
      assert.equal($('#dfl-out').textContent.includes('순번'),!g.direct)
    }
  }
})


test('cap comparisons use matching annotated strokes and common original frames',{skip:focused||preview&&!summary.rallyRates},async()=>{
  await flip('tennis?view=rates')
  assert.equal($('#study-rates').hidden,false)
  const d=summary.rallyRates
  assert.equal(d.clips.length,15)
  assert.equal(d.items[5].score.tp,0)
  assert.equal(d.items[10].score.tp,17)
  assert.equal(d.items[15].score.tp,29)
  assert.equal(d.items[60].samePrior,15)
  assert.equal(d.items[60].samePriorActions,15)
  assert.equal(d.items[60].score.tp,47)
  assert.equal(d.items[60].exchange.adjacent,24)
  assert.equal(summary.files['rally-rates.csv'],90)
  assert.equal(summary.files['swing-rates.csv'],642)
  const counts={}
  let commonTotal=0,events=0
  for(const c of d.clips){
    change('#cap-clip',c.clip)
    const rows=$$('#cap-data table tbody tr')
    assert.equal(rows.length,c.rates['15'].outcomes.length)
    commonTotal+=c.common
    events+=rows.length
    for(const [i,k] of [5,10,15,20,30,60].entries()){
      assert.equal(rows.map(r=>r.cells[i+3].textContent==='일치'?'T':'_').join(''),c.rates[k].outcomes.replace(/[^T]/gu,'_'))
      assert.equal(c.rates[k].outcomes.length,rows.length)
      counts[k]=(counts[k]||0)+c.rates[k].linked
    }
  }
  assert.equal(events,107)
  assert.equal(commonTotal,d.common)
  for(const [k,q] of Object.entries(d.items)){
    assert.equal(q.linked,counts[k])
    assert.equal(q.paired.both+q.paired.second,q.linked)
    assert.equal(q.paired.both+q.paired.first,29)
    assert.equal(q.common.ref,d.items[15].common.ref)
    assert.ok(q.endpoints>=q.exchange.adjacent)
  }
})


test('the 6.5 minute sensor comparison isolates timing from the team distance estimates',
  {skip:focused||preview&&!summary.satellite},async()=>{
    await flip('camera?view=satellite')
    assert.equal($('#study-satellite').hidden,false)
    const views=summary.satellite
    assert.equal(summary.files['field-sensors.csv'],20)
    assert.equal(summary.files['field-intervals.csv'],130)
    for(const key of ['top_view','wide_view']){
      const s=views[key]
      change('#sensor-view',key)
      assert.equal(s.sensor.unique,8903)
      assert.equal(s.calibration.replaced.order,22)
      assert.deepEqual([s.fitEnd,s.start,s.end],[180,510,900])
      for(const mode of ['full','common']){
        change('#sensor-source',mode)
        const tables=$$('#sensor-check table')
        assert.equal(tables.length,3)
        for(const [i,v] of Object.values(s[mode]).entries()){
          const cells=tables[0].tBodies[0].rows[i].cells
          assert.equal(Number(cells[1].textContent.replaceAll(',','')),v.distance.n)
          assert.equal(cells[2].textContent,v.distance.median.toFixed(2)+'m')
        }
      }
      for(const [k,pieces] of Object.entries(s.timeline)){
        change('#sensor-plan',k)
        assert.equal($$('#sensor-intervals tbody tr').length,13)
        assert.equal(pieces.reduce((n,v)=>n+v.center.n,0),s.full[k].center.n)
        assert.equal(pieces.reduce((n,v)=>n+v.pairs.tp,0),s.full[k].pairs.tp)
      }
      assert.equal(new Set(Object.values(s.common).map(z=>z.distance.n)).size,1)
      assert.equal(new Set(Object.values(s.common).map(z=>z.pairs.ref)).size,1)
    }
  })

test('the aerial clips are deduplicated, inspectable and filtered by split and annotation length',
  {skip:focused||preview&&!summary.aerial},async()=>{
    await flip('camera?view=aerial')
    const r=summary.aerial
    assert.equal($('#study-aerial').hidden,false)
    assert.equal(summary.files['football-wide.csv'],126)
    assert.equal(r.annotations.n,103500)
    assert.equal(r.annotations.converted,2378365)
    assert.equal(r.cases.test.player.tp,99)
    assert.equal(r.cases.test.samples,3420)
    assert.equal(r.cases.extra.samples+r.cases.test.samples,r.cases.all.samples)
    for(const [k,v] of Object.entries(r.cases)){
      change('#aerial-set',k)
      const ids=$$('#aerial-id option').filter(e=>!e.disabled)
      assert.equal(ids.length,v.clips)
      assert.ok(!$('#aerial-id option:checked').disabled)
      assert.equal(ids.reduce((n,e)=>n+r.clips[Number(e.value)].ball.tp,0),v.ball.tp)
      assert.equal(ids.reduce((n,e)=>n+r.clips[Number(e.value)].player.ref,0),v.player.ref)
      for(const el of [ids[0],ids.at(-1)]){
        change('#aerial-id',el.value)
        const c=r.clips[Number(el.value)]
        const time=$$('#aerial-clip tbody tr')
        assert.ok($('#aerial-clip').textContent.includes(c.key))
        assert.equal(time.reduce((n,u)=>n+Number(u.cells[1].textContent),0),c.samples)
        assert.equal(time.reduce((n,u)=>n+Number(u.cells[2].textContent),0),c.play)
        assert.equal(time.reduce((n,u)=>n+Number(u.cells[6].textContent.split('/')[0]),0),c.ball.tp)
      }
    }
  })


test('each camera has a separate trajectory test and all synchronized masks stay aligned',
  {skip:focused||preview&&!summary.angles},async()=>{
    await flip('basketball?view=cameras')
    assert.equal($('#study-cameras').hidden,false)
    const d=summary.angles
    assert.equal(summary.files['camera-angles.csv'],35)
    assert.equal(summary.files['camera-times.csv'],1498)
    assert.equal(summary.files['camera-sets.csv'],7)
    assert.equal(summary.files['camera-shots.csv'],35)
    const n=x=>Number(x.textContent.replaceAll(',',''))
    for(const [k,a] of Object.entries(d.groups.all.scores)){
      change('#ap-mode',k)
      const [balls,players]=$$('#angle-table table')
      assert.equal(balls.tBodies[0].rows.length,10)
      assert.equal(n(balls.tBodies[0].rows[9].cells[5]),a.ball.tp)
      assert.equal(n(players.tBodies[0].rows[9].cells[1]),a.player.ref)
      assert.equal(n(players.tBodies[0].rows[9].cells[3]),a.player.tp)
      assert.equal(n(balls.tBodies[0].rows[9].cells[1]),a.ball.n)
    }
    for(const [k,r]of Object.entries({...d.groups,...d.cameras})){
      change('#ap-view',k)
      const rows=$$('#angle-time table')[1].tBodies[0].rows
      assert.equal(rows.length,6)
      assert.equal(n(rows[4].cells[2]),r.windows['5'].eligible)
      assert.equal(n(rows[5].cells[4]),r.windows['5'].ten.kept)
      assert.equal(r.pair.nativeOnly+r.pair.both,r.scores.common.ball.tp)
      assert.equal(r.pair.tenOnly+r.pair.both,r.scores.ten.ball.tp)
    }
    assert.equal(d.groups.all.scores.native.ball.ref,12900)
    assert.equal(d.groups.all.scores.sync.ball.n,10498)
    assert.equal(d.groups.all.scores.strict.ball.n,4899)
    assert.equal(d.groups.all.scores.native.player.ref,64191)
    assert.equal(d.groups.all.scores.sync.player.ref,76920)
    await flip('basketball?view=together')
    assert.equal($('#study-together').hidden,false)
    assert.equal(d.choice.length,7)
    for(const q of d.choice){
      change('#ap-budget',q.cameras.length)
      assert.equal($$('#array-info .badge').length,q.cameras.length)
      assert.equal(q.selection.n,749)
      assert.equal(q.compare.n,748)
      const times=d.grid.filter(r=>r.split==='compare')
      const count=times.filter(t=>q.cameras.some(c=>t.native[c-1]==='T')).length
      assert.equal(q.compare.hit,count)
    }
    for(const key of ['all','distinct','checked','precise']){
      change('#ap-strict',key)
      const stream=d.grid.filter(r=>key==='all'||r[key])
      assert.equal(stream.length,Number($('#array-seek').max)+1)
      for(const v of ['native','proxy']){
        change('#ap-track',v)
        change('#array-seek',stream.length-1,'input')
        assert.equal(d.compare[key][v].hit,stream.filter(r=>r[v].includes('T')).length)
        assert.equal($('#array-forward').disabled,true)
        $('#array-back').click()
        assert.equal(Number($('#array-seek').value),stream.length-2)
        const q=stream[stream.length-2]
        const rows=$$('#array-info tbody tr')
        assert.equal(rows.length,7)
        for(const [i,e] of rows.entries()){
          assert.equal(e.cells[2].textContent==='12px 이내',q.native[i]==='T')
          assert.equal(e.cells[3].textContent==='12px 이내',q.proxy[i]==='T')
          assert.equal(e.cells[4].textContent,q.delta[i]+'ms')
          assert.equal(e.cells[5].textContent==='확인',Boolean(q.accepted&(1<<i)))
        }
        change('#array-seek',0,'input')
        assert.equal($('#array-back').disabled,true)
        assert.equal($$('#array-plot rect').length,1+7*Math.min(stream.length,50))
      }
    }
  })

test('3D reconstructions expose failures as well as sub-metre matches over the whole court timeline',
  {skip:focused||preview&&!summary.depth},async()=>{
    await flip('basketball?view=depth')
    const q=summary.depth
    assert.equal($('#study-depth').hidden,false)
    assert.equal(summary.files['depth.csv'],21)
    assert.equal(summary.files['depth-seconds.csv'],1260)
    assert.equal(summary.files['depth-plays.csv'],56)
    assert.equal(q.inputs.manual.past.total.hit,4161)
    assert.equal(q.inputs.manual.closest.total.calls,4201)
    assert.equal(q.inputs.manual.bracket.total.calls,4024)
    for(const [k,s] of Object.entries(q.inputs)){
      change('#depth-input',k)
      assert.equal($('#depth-method [value="offset"]').disabled,k==='manual')
      for(const [name,z] of Object.entries(s)){
        change('#depth-method',name)
        assert.equal(z.states.length,4500)
        assert.equal(z.states.replace(/[^A]/gu,'').length,z.total.hit)
        assert.equal(z.states.replace(/[^AB]/gu,'').length,z.total.calls)
        assert.equal(Object.values(z.speeds).reduce((n,v)=>n+v.n,0),4500)
        assert.equal($$('#depth-plot rect').length,226)
        for(const i of [0,10,2249,4499]){
          change('#depth-seek',i,'input')
          const state={A:'0.5m 이내',B:'0.5m 초과',C:'복원 실패',D:'입력 부족'}[z.states[i]]
          assert.equal($('#depth-point .badge').textContent,state)
          assert.equal($('#depth-forward').disabled,i===4499)
          assert.equal($('#depth-back').disabled,i===0)
        }
        change('#depth-shot',4)
        assert.equal(Number($('#depth-seek').value),Math.round(172450/40))
        $('#depth-forward').click()
        assert.equal($('#depth-shot').value,'-')
        assert.equal(Number($('#depth-seek').value),Math.round(172450/40)+25)
      }
    }
  })


test('paired wide-angle 1 Hz diagnostics reconcile all appearances without reusing the training prefix',
  {skip:focused||preview&&!summary.cells},async()=>{
    await flip('camera?view=cells')
    const d=summary.cells
    assert.equal($('#study-cells').hidden,false)
    assert.equal(d.clips.length,38)
    assert.equal(summary.files['camera-cells.csv'],228)
    assert.equal(summary.files['camera-frames.csv'],1140)
    const done=new Set()
    for(const [split,cameras] of Object.entries(d.groups)){
      change('#cells-split',split)
      for(const [cam,q] of Object.entries(cameras)){
        change('#cells-camera',cam)
        const clips=d.clips.filter(v=>v.split===split&&v.camera===cam)
        assert.equal(q.clips,clips.length)
        assert.equal(q.scores.app.samples,q.clips*30)
        assert.equal($$('#cells-out .table').at(-1).querySelectorAll('tbody tr').length,q.clips)
        for(const item of clips)done.add(item.key)
        for(const [k,s]of Object.entries(q.scores)){
          for(const head of ['player','half','ball']){
            for(const key of ['tp','pred','ref']){
              assert.equal(s[head][key],clips.reduce((v,i)=>v+i.scores[k][head][key],0))
            }
          }
        }
        for(const p of q.pairs){
          assert.equal(p.more+p.fewer+p.tied,q.clips)
          for(const head of ['player','half','ball']){
            assert.equal(p[head].both+p[head].first,q.scores[p.first][head].tp)
            assert.equal(p[head].both+p[head].second,q.scores[p.second][head].tp)
          }
        }
        check()
      }
    }
    assert.equal(done.size,38)
  })

test('team width measurements keep uncertain intervals open and separate prior errors',
  {skip:focused||preview&&!summary.width},async()=>{
    await flip('camera?view=width')
    const d=summary.width
    assert.equal($('#study-width').hidden,false)
    assert.equal(summary.files['team-width.csv'],16)
    assert.equal(summary.files['team-width-time.csv'],4560)
    for(const [split,cams] of Object.entries(d.groups)){
      change('#width-split',split)
      for(const [cam,v]of Object.entries(cams)){
        change('#width-camera',cam)
        const clips=d.clips.filter(c=>c.split===split&&c.camera===cam)
        assert.equal($('#width-clip').options.length,38)
        assert.equal($$('#width-clip option').filter(i=>!i.disabled).length,clips.length)
        for(const [key,r]of Object.entries(v.scores)){
          change('#width-mode',key)
          const frames=clips.flatMap(c=>c.curves[key])
          const eligible=frames.flatMap(q=>q.slice(0,2)).filter(Boolean).length
          const used=frames.flatMap(q=>q.slice(0,2).map((x,i)=>!!(x&&q[i+2]))).filter(Boolean).length
          assert.equal(r.frames,frames.length)
          assert.equal(r.eligible,eligible)
          assert.equal(used,r.measured)
          assert.ok(r.changes.hit<=r.changes.usable&&r.changes.usable<=r.changes.n)
          assert.equal(r.errors.actual.width.n,r.measured)
          assert.equal(r.errors.prior.length.n,r.measured)
          assert.equal(r.errors.actual.center.n,r.measured)
          assert.ok(r.joint.tp<=r.location.tp)
          assert.ok(r.link.labelled<=r.link.placedTagged)
          check()
        }
        for(const [i,c]of clips.entries()){
          change('#width-clip',c.key)
          const side=i%2
          change('#width-side',side)
          change('#width-axis',side+1)
          const moments=c.curves[$('#width-mode').value]
          const dots=moments.flatMap(r=>[r[side],r[side+2]]).filter(Boolean).length
          const lines=moments.slice(1).reduce((n,x,j)=>n+[side,side+2].filter(k=>x[k]&&moments[j][k]).length,0)
          assert.equal($$('#width-plot circle').length,dots)
          assert.equal($$('#width-plot line').length,lines+3)
          assert.equal($$('#width-plot tbody tr').length,30)
          assert.ok($('#width-plot').textContent.includes(c.key))
        }
      }
    }
  })


test('6 Hz movement replays preserve IDs, flag inferred points and stop on a panel switch',
  {skip:focused||preview&&!summary.athletes},async()=>{
  await flip('camera?view=tracks')
  const d=summary.athletes
  assert.equal($('#study-tracks').hidden,false)
  assert.equal(summary.files['athlete-link.csv'],152)
  assert.equal(summary.files['athlete-lag.csv'],684)
  for(const [split,views]of Object.entries(d.groups)){
    change('#athlete-split',split)
    for(const [cam,v]of Object.entries(views)){
      change('#athlete-camera',cam)
      assert.equal(v.sample.pts.length,180)
      for(const [k,r]of Object.entries(v.scores)){
        change('#athlete-mode',k)
        assert.equal(v.clips*180,r.n)
        assert.equal(r.common,v.scores.stable.common)
        assert.ok(r.common<=r.available&&r.available<=r.eligible)
        assert.equal(r.identity.ref,r.point.ref)
        assert.equal(r.identity.pred,r.point.pred)
        assert.ok(r.identity.tp<=r.point.tp)
        for(const [h,q]of Object.entries(r.intervals)){
          assert.ok(q.full<=q.same&&q.same<=q.ends&&q.ends<=q.eligible)
          assert.equal(q.eligible,v.scores.motion.intervals[h].eligible)
        }
        for(const index of [0,72,179]){
          const field=$('#athlete-index')
          field.value=index
          field.dispatchEvent(new w.Event('input',{bubbles:true}))
          const samples=v.sample.modes[k][index].people
          assert.equal($$('#athlete-field [data-athlete]').length,samples.length)
          assert.equal($$('#athlete-field [stroke-dasharray]').filter(a=>a.tagName==='circle').length,
            samples.filter(p=>p[4]).length)
          assert.ok($('#athlete-frame').textContent.includes(v.sample.key))
          assert.doesNotMatch($('#athlete-field').innerHTML,/NaN|undefined|Infinity/)
        }
      }
      for(const [i,h]of ['1','2','5'].entries()){
        change('#athlete-seconds',h)
        assert.equal($$('#athlete-summary dd').length,4)
        assert.equal($$('#athlete-summary table').length,3)
      }
      $('#athlete-before').click()
      assert.equal($('#athlete-index').value,'178')
      $('#athlete-after').click()
      assert.equal($('#athlete-index').value,'179')
      $('#athlete-fail').click()
      if(v.sample.modes.forecast.some(z=>z.people.some(p=>!p[5]))){
        assert.ok(v.sample.modes.forecast[Number($('#athlete-index').value)].people.some(p=>!p[5]))
      }
      $('#athlete-path').click()
      if(!$('#athlete-path').checked)assert.equal($$('#athlete-field [data-trail]').length,0)
      check()
    }
  }
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'true')
  $('[data-study-view="tracking"]').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'false')
  assert.equal($('#study-tracks').hidden,true)
  check()
})


test('MLB single image checks separate three-role accuracy, positional matches and missing labels',
  {skip:focused||preview&&!summary.battery},async()=>{
    await flip('baseball?view=battery')
    const d=summary.battery
    assert.equal($('#study-battery').hidden,false)
    assert.equal(summary.files['battery.csv'],4090)
    assert.equal(d.images,d.pixels)
    assert.equal(d.images,d.files)
    assert.equal(d.groups.test.total.learned.allNamed,396)
    assert.equal(d.groups.test.total.rules.allNamed,362)
    for(const [split,x] of Object.entries(d.groups)){
      change('#battery-split',split)
      for(const k of ['learned','rules']){
        change('#battery-arm',k)
        for(const f of ['total','unique']){
          change('#battery-dedup',f)
          const q=x[f]
          assert.equal(q.checked,3)
          assert.equal(q.trios,q.both+q.neither+q.learnedOnly+q.ruleOnly)
          assert.equal(q[k].total.ref,Object.values(q[k].roles).reduce((n,c)=>n+c.ref,0))
          assert.ok(q[k].allNamed<=q[k].allLocated)
          assert.equal($$('#battery-metrics tbody tr').length,5)
        }
      }
      change('#battery-dedup','total')
      for(const [f,n]of Object.entries({yes:x.total.learnedOnly,no:x.total.ruleOnly,both:x.total.neither,other:x.total.n-x.total.trios,all:x.misses.length})){
        change('#battery-filter',f)
        assert.equal($$('#battery-cases tbody tr').filter(r=>!r.querySelector('.empty')).length,n)
      }
    }
    await flip('baseball?view=pitch')
    assert.equal($('#study-pitch').hidden,false)
    assert.equal($('#study-battery').hidden,true)
    check()
  })


test('BaseballCV joint detections keep the ball denominator separate from photos and complete trios',
  {skip:focused||preview&&!summary.diamond},async()=>{
    await flip('baseball?view=diamond')
    const d=summary.diamond
    assert.equal($('#study-diamond').hidden,false)
    assert.equal(summary.files['diamond.csv'],1919)
    assert.equal(summary.files['diamond-comparison.csv'],108)
    assert.deepEqual([d.images,d.train,d.tune],[5539,3620,772])
    for(const [split,groups] of Object.entries(d.groups)){
      change('#diamond-split',split)
      const g=groups.all
      assert.equal(g.n,groups.different.n+groups.similar.n)
      assert.equal(g.refs,groups.one.refs+groups.multiple.refs)
      assert.equal(g.triples,groups.triple.n)
      assert.equal(g.n,split==='test'?1147:772)
      assert.equal(groups.official.n,split==='test'?409:339)
      for(const [k,m] of Object.entries(groups)){
        change('#diamond-set',k)
        assert.equal($$('#diamond-results tbody tr').length,12)
        assert.equal($$('#diamond-results dl')[0].querySelector('dd').textContent,m.n.toLocaleString('ko-KR'))
        assert.equal(m.pair.reduce((a,b)=>a+b),m.n)
        assert.equal(m.pair[1]+m.pair[0],m.arms.patch.tp)
        assert.equal(m.pair[2]+m.pair[0],m.arms.position.tp)
        for(const [arm,a] of Object.entries(m.arms)){
          const [both,r,b,neither]=a.joint
          assert.equal(both+r,m.roles)
          assert.equal(both+r+b+neither,m.triples)
          assert.ok(both+b<=a.tp&&a.tp<=a.pred&&a.pred<=m.n&&m.n<=m.refs)
          if(a.any5!==undefined){
            assert.ok(a.tp<=a.any5 && a.any5<=m.possible)
            assert.ok(m.arms[arm+'T'].tp<=a.tp)
          }
        }
      }
    }
    assert.equal(d.groups.test.different.n,32)
    await flip('baseball?view=season')
    assert.equal($('#study-diamond').hidden,true)
    check()
  })


test('remote ball study pairs six-Hz samples, separates unmarked frames and excludes windows between clips',
  {skip:focused||preview&&!summary.orb},async()=>{
    await flip('camera?view=orb')
    const d=summary.orb
    assert.equal($('#study-orb').hidden,false)
    assert.equal(summary.files['aerial-ball.csv'],44*7)
    assert.equal(summary.files['aerial-ball-time.csv'],44*180)
    assert.equal(d.clips.length,44)
    const count=(codes,regex)=>codes.reduce((n,s)=>n+(s.match(regex)||[]).length,0)
    const statuses={T:'일치',F:'위치 불일치',M:'미출력',D:'표지 없음 · 출력',N:'표지 없음 · 미출력'}
    for(const [cam,g] of Object.entries(d.groups)){
      change('#orb-camera',cam)
      for(const [part,p] of Object.entries(g.parts)){
        change('#orb-part',part)
        const clips=d.clips.filter(c=>c.part===part&&c.camera===cam)
        assert.equal(clips.length,p.n)
        assert.equal($$('#orb-clip option').length,p.n)
        assert.equal($$('#orb-metrics tbody tr').length,21)
        for(const [k,r]of Object.entries(p.scores)){
          const c=clips.map(z=>z.codes[k])
          assert.equal(r.ref,count(c,/[TFM]/gu))
          assert.equal(r.tp,count(c,/T/gu))
          assert.equal(r.pred,count(c,/[TF]/gu))
          assert.equal(r.outside,count(c,/D/gu))
          assert.equal(r.unknown,count(c,/[ND]/gu))
          assert.equal(r.n,p.n*180)
          for(const [n,v] of Object.entries(r.windows)){
            assert.equal(v[0],count(c,new RegExp('(?=T{'+n+'})','gu')))
            assert.equal(v[1],count(c,new RegExp('(?=[TFM]{'+n+'})','gu')))
          }
          if(k.endsWith('T')){
            assert.ok(r.tp<=p.scores[k.slice(0,-1)].tp)
            if(part==='tune')assert.equal(r.f1,g.chosen[k.slice(0,-1)].f1)
          }
        }
        for(const [i,z]of clips.entries()){
          change('#orb-clip',z.key)
          const index=i===0?0:i===clips.length-1?179:i*17
          change('#orb-time',index,'input')
          assert.equal($$('#orb-list tbody tr').length,7)
          assert.equal($$('#orb-list svg').length,7)
          const actual=$$('#orb-list tbody tr').map(r=>r.cells[1].textContent)
          assert.deepEqual(actual,Object.values(z.codes).map(chars=>statuses[chars[index]]))
        }
      }
    }
  })


test('projected tactics are camera-specific, hide unobserved balls and stop playback on a view change',
  {skip:focused||preview&&!summary.area},async()=>{
    await flip('camera?view=area')
    const g=summary.area.groups
    const sizes=Object.values(g).flatMap(q=>Object.values(q.parts)).map(t=>t.n)
    const n=sizes.reduce((a,b)=>a+b)
    if(!preview)assert.equal(n,114)
    assert.equal(summary.files['remote-geometry.csv'],n*4)
    assert.equal(summary.files['remote-time.csv'],n*180)
    assert.equal($('#study-area').hidden,false)
    const node=$('#area-index')
    function jump(i){
      node.value=String(i)
      node.dispatchEvent(new w.Event('input',{bubbles:true}))
    }
    for(const [k,r]of Object.entries(g)){
      change('#area-view',k)
      for(const [name,t]of Object.entries(r.parts)){
        change('#area-part',name)
        assert.equal(t.count,t.n*180)
        assert.ok(t.count>=t.ref&&t.ref>=t.inside&&t.inside>=t.full)
        assert.equal(t.example.clock.length,180)
        assert.ok($('#area-clip').textContent.includes(t.example.key))
        const q=t.example
        for(const [method,result]of Object.entries(t.results)){
          change('#area-method',method)
          assert.equal(result.box.ref,t.ref)
          assert.equal(result.point.ref,t.inside)
          assert.equal(result.zone.ref,t.inside)
          assert.ok(result.top>=result.box.tp)
          assert.equal(result.delayMax>0,method==='review')
          assert.ok(result.delayMax<=.521)
          assert.equal(result.sides.players.near.tp,t.results.peak.sides.players.near.tp)
          assert.ok(result.sides.both.near.tp>=result.sides.both.pressure.tp)
          const positions=q.methods[method]
          for(const i of new Set([0,179,positions.ball.findIndex(b=>b!==null),positions.ball.indexOf(null)])){
            if(i<0)continue
            jump(i)
            const ball=positions.ball[i]
            assert.equal($$('#area-field [data-ball]').length,Number(!!ball))
            assert.equal($$('#area-field [data-player]').length,q.people[i].length)
            assert.equal($$('#area-states tbody tr').length,5)
            if(ball){
              assert.equal($('#area-field [data-ball]').getAttribute('transform'),'translate('+ball[0]+' '+ball[1]+')')
              assert.ok(ball[0]>=0&&ball[0]<=105&&ball[1]>=0&&ball[1]<=68)
            }
            assert.equal(positions.delay[i],q.clock[Math.min(179,i+(method==='review'?3:0))]-q.clock[i])
          }
          $('#area-fail').click()
          if([...positions.codes.near].some(v=>'MDF'.includes(v)))assert.ok('MDF'.includes(positions.codes.near[Number(node.value)]))
          $('#area-change').click()
          if(q.methods.peak.codes.near!==q.methods.joint.codes.near){
            const i=Number(node.value)
            assert.notEqual(q.methods.peak.codes.near[i],q.methods.joint.codes.near[i])
          }
          check()
        }
      }
    }
    jump(50)
    $('#area-run').click()
    check()
    assert.equal($('#area-run').getAttribute('aria-pressed'),'true')
    await new Promise(resolve=>setTimeout(resolve,350))
    assert.ok(Number(node.value)>50)
    $('[data-study-view="orb"]').click()
    assert.equal($('#study-area').hidden,true)
    assert.equal($('#area-run').getAttribute('aria-pressed'),'false')
    const old=node.value
    await new Promise(resolve=>setTimeout(resolve,210))
    assert.equal(node.value,old)
    $('[data-study-view="area"]').click()
    assert.equal($('#study-area').hidden,false)
    assert.equal($('#area-index'),node)
    assert.equal(node.value,old)
    assert.equal($('#area-method').value,'review')
    assert.equal($('#area-view').value,'wide_view')
    assert.equal($('#area-run').getAttribute('aria-pressed'),'false')
    check()
  })


test('replay filters keep the later season, subgroups, app history and other broadcast panels distinct',
 {skip:focused||preview&&!summary.gate},async()=>{
   await flip('camera?view=replays')
   assert.equal($('#study-replays').hidden,false)
   const d=summary.gate
   assert.deepEqual(d.scope,{fit:{games:50,clips:69},tune:{games:20,clips:23},test:{games:176,clips:333}})
   const conditions=Object.keys(d.data.test)
   assert.equal(summary.files['replay-filter.csv'],196*2*6*2*conditions.length)
   if(!preview)assert.equal(conditions.length,2)
   const count=(node,k)=>Number($$(node+' .metric dd')[k].textContent.replace(/[,장]/gu,''))
   for(const part of ['test','tune']){
     change('#gate-part',part)
     for(const kind of conditions){
       change('#gate-condition',kind)
       const v=d.data[part][kind]
       for(const cut of ['preserve','half']){
         change('#gate-rule',cut)
         for(const name of Object.keys(d.settings.selection)){
           change('#gate-method',name)
           for(const [i,key]of ['live','replay'].entries()){
             const row=v[key].all[cut][name]
             const s=k=>v[key][k][cut][name]
             assert.equal(row.samples,s('complete').samples+s('partial').samples)
             assert.ok(s('mixed').labels<=s('complete').labels)
             assert.equal(row.samples,row.pass.base)
             assert.equal(row.kept,row.pass.total)
             assert.equal(row.base,row.kept+row.removed)
             assert.equal(count('#gate-result',i+2),row.removed)
             assert.ok(row.afterHalf<=row.afterAny&&row.afterAny<=row.eligible)
             if(part==='test')assert.equal(row.pass.repetitions,10000)
             if(kind==='solo')assert.equal(row.samples,row.base)
             if(kind==='joint')assert.ok(row.kept<=d.data[part].solo[key].all[cut][name].kept)
             if(part==='tune'&&kind==='solo'&&cut==='preserve'){
               assert.equal(row.kept,d.settings.selection[name][i?'passReplay':'passLive'])
             }
           }
         }
       }
     }
   }
   const checkLater=key=>d.data.test.solo[key].all.preserve.combined3
   assert.deepEqual(['live','replay'].map(k=>[checkLater(k).samples,checkLater(k).kept]),[[1540,1475],[4202,337]])
   if(summary.transfer||!preview){
     const t=summary.transfer
     assert.equal(summary.files['replay-passes.csv'],360)
     assert.equal(t.sources.length,9)
     change('#gate-rule','preserve')
     change('#gate-method','combined3')
     assert.match($('#transfer-table').textContent,/39건 중 37건/u)
     for(const [rule,models]of Object.entries(t.groups.all.results)){
       change('#gate-rule',rule)
       for(const [name,x]of Object.entries(models)){
         change('#gate-method',name)
         assert.equal(x.labels,160)
         assert.equal(x.kept+x.lost,39)
         assert.equal(x.kept+x.gained,x.linked)
         assert.ok(x.between<=x.both)
         assert.equal(x.samples,4851)
         for(const [key,value]of Object.entries(x)){
           assert.equal(value,t.sources.reduce((v,q)=>v+q.results[rule][name][key],0))
           assert.equal(value,t.groups.val.results[rule][name][key]+t.groups.train.results[rule][name][key])
         }
       }
     }
     change('#gate-rule','preserve')
     change('#gate-method','middle3')
     assert.match($('#transfer-table').textContent,/39건 중 39건/u)
   }
   assert.ok($('#study-replays a[href="https://doi.org/10.1145/3625468.3652166"]'))
   check()
 })

test('all processing modes agree on the same source frames and preserve the unsampled labels',
 {skip:focused||preview&&!summary.tac},async()=>{
   await flip('camera?view=replays')
   const t=summary.tac
   const modes=Object.keys(t.years['2022'].modes)
   assert.equal(summary.files['tackles.csv'],246*2*modes.length*4)
   if(!preview)assert.equal(modes.length,2)
   if(modes.length===2)assert.equal(summary.files['same-frames.csv'],246*2)
   assert.equal(t.pixels['2021'].frames+t.pixels['2022'].frames,271902)
   for(const [y,q]of Object.entries(t.years)){
     change('#tac-year',y)
     for(const [k,m] of Object.entries(q.modes)){
       change('#tac-mode',k)
       assert.equal(m.samples.n,t.pixels[y]['checked'+(k==='standard'?6:10)])
       for(const metric of Object.keys(m.samples)){
         assert.equal(m.samples[metric],m.unlabelled[metric]+m.byKind.live.all[metric]+m.byKind.replay.all[metric])
       }
       for(const subset of ['all','complete','partial']){
         change('#tac-kind',subset)
         for(const [i,label]of ['live','replay'].entries()){
           const r=m.byKind[label][subset]
           assert.equal(r.play+r.close+r.repeat+r.off+r.black+r.frozen,r.n)
           assert.ok(r.half<=r.playAny&&r.playAny<=r.active&&r.active<=r.sections)
           const cells=$$('#tac-scores .metric small')
           assert.equal(cells[i].textContent.replaceAll(',',''),r.play+' / '+r.n+'장')
           if(q.paired){
             const a=q.paired[label]
             assert.equal(a.both+a.first+a.second+a.neither,a.n)
             assert.equal(a.both+(k==='standard'?a.first:a.second),m.clocks[label].shared.play)
           }
           if(k==='standard'&&y==='2022'&&summary.gate?.data.test.joint){
             const g=summary.gate.data.test.joint[label][subset].preserve.combined3
             assert.deepEqual([g.samples,g.base,g.baseHalf],[r.n,r.play,r.half])
           }
         }
       }
     }
   }
   check()
 })


test('sample timing and ball contact distance change independently and use the same paired matches',async()=>{
  await flip('football?tab=clocks')
  assert.equal($('#speed').hidden,true)
  const f=summary.football
  assert.equal(summary.files['clock-diagnostics.csv'],950)
  assert.equal(summary.files['clock-matches.csv'],1235)
  assert.equal(summary.files['speed-diagnostics.csv'],570)
  assert.equal(summary.files['speed-cases.csv'],326)
  assert.equal(Object.keys(f.clocks.groups).length,7)
  for(const [key,g]of Object.entries(f.clocks.groups)){
    change('#clock-origin',key)
    assert.equal(g.pairs.length,13)
    assert.equal(g.matches.length,key==='metrica'?1:((key==='utc'||key==='aligned')?7:20))
    assert.equal($('#clock-reason').textContent.length>0,g.ends)
    assert.equal($$('#clock-detail table')[0].tBodies[0].rows.length,10)
    for(const [method,r]of Object.entries(g.methods)){
      for(const name of ['tp','ref','pred'])assert.equal(g.matches.reduce((n,v)=>n+v.scores[method][name],0),r.score[name])
      if(r.contacts){
        const y=r.contacts.both
        assert.ok(r.score.tp<=y.contact&&y.contact<=y.owner&&y.owner<=y.radius&&y.radius<=y.ball&&y.ball<=y.player&&y.player<=r.score.ref)
      }
      if(g.ends){
        for(const s of Object.values(r.sequences))assert.ok(s.n>=s.all&&s.all>=s.chain)
      }
      assert.ok(r.delay.p90>=r.delay.median&&r.tight<=r.score.tp&&r.score.tp<=r.loose)
    }
    const indices=key==='seenEnds'?[...g.pairs.keys()]:[0,4,8,12]
    for(const i of indices){
      change('#clock-compare',i)
      const p=g.pairs[i]
      assert.equal(p.more+p.fewer+p.same,g.matches.length)
      assert.equal(p.leftOnly+p.both,g.methods[p.left].score.tp)
      assert.equal(p.rightOnly+p.both,g.methods[p.right].score.tp)
      assert.equal(p.both+p.leftOnly+p.rightOnly+p.neither,g.methods[p.left].score.ref)
      assert.deepEqual($$('#clock-overview .metric dd').map(n=>Number(n.textContent.replaceAll(',',''))),
                       [p.both,p.leftOnly,p.rightOnly,p.neither])
      assert.equal(p.differences.f1.ci===null,key==='metrica')
      if(p.lost)assert.equal(p.lost.reduce((n,v)=>n+v,0),p.leftOnly)
      if(p.gained)assert.equal(p.gained.reduce((n,v)=>n+v,0),p.rightOnly)
    }
    const motions=f.motion[key]
    assert.deepEqual(motions.methods.wide.score,g.methods.wide.score)
    assert.equal(motions.gates.first.n,g.pairs[4].rightOnly)
    assert.equal($$('#clock-motion table')[0].tBodies[0].rows.length,g.ends?4:3)
    for(const r of Object.values(motions.gates)){
      assert.equal(r.n,r.accepted+r.releaseOnly+r.arrivalOnly+r.neither)
      assert.equal(r.n,r.accepted+r.onlySmooth+r.otherReason)
    }
  }
  const app=f.clocks.groups.seenEnds
  assert.equal(app.methods.first.sequences.return.n,919)
  assert.equal(app.pairs[4].rightOnly,1298)
  assert.equal(f.motion.seenEnds.gates.held.n,1291)
  assert.equal(f.motion.seenEnds.gates.held.onlySmooth,1291)
  assert.equal(f.motion.seenEnds.methods.wide.delay.median,100)
  assert.equal(f.motion.seenEnds.methods.long.delay.median,200)
  assert.equal(f.motion.seenEnds.methods.long.score.tp,6928)
  assert.equal(f.motion.seenEnds.methods.wide.score.tp,5557)
  check()
})


test('score reporting keeps source agreements, missing observations and player numbers separate',async()=>{
  await flip('football?tab=scorebook')
  assert.equal($('#speed').hidden,true)
  const f=summary.football.wire
  assert.equal(Object.keys(f.sets).length,18)
  assert.equal(f.seasons.length,80)
  assert.equal($$('#match-overview tbody tr').length,2)
  assert.equal($$('#match-subset option').length,18)
  const score=(id,key)=>f.sets[id].profiles[key]
  assert.deepEqual(score('sb-all','sb').empty,{ok:3720,miss:0,n:3961,unknown:241})
  assert.deepEqual(score('wy-all','wy').end,{ok:1940,miss:1,n:1941,unknown:0})
  assert.equal(f.sets['sb-all'].audit.events,4275062)
  assert.equal(f.sets['wy-all'].audit.csv,1863029)
  assert.equal(f.sets['sb-world'].shirt.goal.tp,524)
  assert.equal(f.sets['sb-world'].shirt.goal.ref,525)
  assert.equal(f.sets['sb-world'].shirt.sub.tp,1312)
  assert.equal(f.sets['sb-world'].shirt.starters.ref,4290)
  assert.equal(f.sets['sb-all'].paired.same,100)
  assert.equal(f.sets['wy-leagues'].team.shot.correct,1493)
  assert.equal(f.sets['wy-leagues'].team.corner.correct,3589)
  assert.equal(f.sets['wy-en'].team.cautions.correct,748)
  assert.equal(f.sets['sb-world'].sheets.fjel.exact,252)
  assert.equal(f.diag.limits.None.breaks,3)
  assert.equal(f.diag.limits.None.recover,1)
  assert.equal(f.diag.booking.secondFirst,7)
  assert.equal(f.diag.meta.contradiction,7)
  assert.equal(f.diag.appear.early,3)
  assert.equal(f.diag.appear.union,5602)
  assert.equal(f.seasons.reduce((a,s)=>a+s.matches,0),3961)
  for(const tab of ['player','team','score','sheet']){
    change('#match-focus',tab)
    for(const [k,q] of Object.entries(f.sets)){
      change('#match-subset',k)
      assert.ok($('#match-results').textContent.trim())
      assert.doesNotMatch($('#match-results').textContent,/undefined|NaN|null|Infinity/)
      if(tab==='score'){
        const rows=$$('#match-results tbody tr')
        assert.ok(rows.length>=Object.keys(q.profiles).length)
        const ref=q.profiles[q.source].end
        assert.equal(rows[0].cells[3].textContent,`${ref.ok.toLocaleString('ko-KR')} / ${ref.n.toLocaleString('ko-KR')}`)
      }
      if(tab==='sheet'&&k==='wy-all')assert.match(main(),/277/)
      if(tab==='player'&&k==='sb-world')assert.match(main(),/1,312/)
      if(tab==='team'&&k==='wy-leagues')assert.match(main(),/1,493/)
    }
    check()
  }
  change('#match-focus','test')
  assert.equal($('#match-subset').disabled,true)
  assert.equal($$('#match-results table')[0].tBodies[0].rows.length,6)
  assert.match(main(),/첼시/)
  change('#match-focus','score')
  assert.equal($('#match-subset').disabled,false)
  change('#match-subset','sb-all')
  assert.equal($$('#match-results details table tbody tr').length,80)
  check()
})


test('pass correspondence distinguishes counter labels from ordinary pass agreement',async()=>{
  await flip('football?tab=agreement')
  assert.equal($('#speed').hidden,true)
  const data=summary.football.passRef
  assert.equal(summary.files['pass-sources.csv'],48)
  assert.equal(summary.files['pass-identity.csv'],30)
  assert.equal(data.all.arms.main.paired,31060)
  assert.equal(data.all.arms.main.counter.total,31058)
  assert.equal(data.all.arms.main.counter.both,56)
  assert.equal(data.all.arms.main.counter.union,668)
  assert.equal(data.all.arms.wrongTeam.paired,32)
  assert.equal(data.all.arms.wrongClock.paired,380)
  assert.equal(data.all.arms.after.paired,26966)
  assert.equal(data.all.arms.prefix.paired,43789)
  assert.equal(data.all.actors.prefix.tests.names.total,41549)
  assert.equal(data.all.actors.prefix.tests.end.both,29)
  assert.equal(data.all.actors.prefix.tests.end.union,400)
  for(const [k,q]of Object.entries(data)){
    change('#pair-scope',k)
    for(const arm of ['main','prefix']){
      change('#pair-clock',arm)
      check()
      const main=q.arms[arm]
      const c=main.counter
      assert.equal(c.both+c.wy+c.sb,c.union)
      assert.equal(c.union+c.neither+main.unscored,main.paired)
      assert.equal(c.totalWy,c.outsideWy+c.both+c.wy)
      assert.equal(c.totalSb,c.outsideSb+c.both+c.sb)
      const view=$('#pair-results')
      assert.equal(view.querySelectorAll('table').length,5)
      assert.equal(view.querySelector('tbody tr').cells[1].textContent,c.both.toLocaleString('ko-KR'))
      assert.ok(view.textContent.includes(main.paired.toLocaleString('ko-KR')))
      assert.ok(view.textContent.includes(q.actors[arm].tests.names.total.toLocaleString('ko-KR')))
      assert.ok(view.textContent.includes(q.actors[arm].tests.end.total.toLocaleString('ko-KR')))
    }
  }
})


test('tactical evidence requires simultaneous gates and separates ranking from sampling',async()=>{
  await flip('football?tab=phases')
  const d=summary.football.conditions
  assert.equal(summary.files['style-gates.csv'],1700)
  assert.equal(d.verified,473020)
  assert.equal(d.checks,47316)
  assert.equal(d.keys.length,20)
  const native=d.arms.native.cells
  assert.deepEqual(d.gates.map(k=>native['10'].detail.counter.gates[k]),[296,296,52,52,46,6,5,5,5,5])
  assert.equal(native['1'].detail.counter.ranks.only.inside.tp,4)
  assert.equal(d.arms.first.cells['5'].detail.counter.ranks.only.inside.tp,19)
  for(const position of ['seen','all']){
    change('#phase-track',position)
    const choices=Array.from($('#gate-arm').options,q=>q.value)
    assert.deepEqual(choices,position==='seen'?['native','first','wide','long']:['complete','completeLong'])
    for(const name of choices){
      change('#gate-arm',name)
      const versions=d.arms[name].cells
      assert.deepEqual(Array.from($('#gate-rate').options,q=>q.value),Object.keys(versions))
      for(const [rate,record]of Object.entries(versions)){
        change('#gate-rate',rate)
        const limit=record.detail
        for(const [kind,row]of Object.entries(limit)){
          change('#phase-filter',kind)
          const q=row.ranks.only.inside
          const counts=d.gates.map(k=>row.gates[k])
          assert.deepEqual(counts,[...counts].sort((a,b)=>b-a))
          assert.equal(q.tp,counts.at(-1))
          assert.equal(q.tp,row.compare.both+row.compare.new)
          assert.equal(native['1'].detail[kind].ranks.only.inside.tp,row.compare.both+row.compare.old)
          assert.equal(row.games.length,20)
          assert.equal(row.games.reduce((s,x)=>s+x[2],0),q.ref)
          const text=$('#gate-result').textContent
          assert.doesNotMatch(text,/NaN|undefined|[Nn]ull|Infinity/)
          assert.equal($$('#gate-result .bar').length,10)
          const tables=$$('#gate-result table')
          assert.deepEqual(tables.map(t=>t.tBodies[0].rows.length),[3,position==='seen'?11:6,1,20])
          assert.equal(tables[0].tBodies[0].rows[2].cells[1].textContent,q.tp.toLocaleString('ko-KR'))
        }
      }
    }
  }
})


test('selected counterattack clips keep the score study, onset and anomaly denominators separate',async()=>{
  await flip('football?tab=usa')
  const group=summary.football.ussf
  assert.ok($('#speed').hidden)
  assert.equal(summary.files['ussf-replay.csv'],480)
  assert.equal(summary.files['ussf-outcomes.csv'],48)
  assert.equal(summary.files['ussf-samples.csv'],6)
  for(const [key,d] of Object.entries(group)){
    change('#usa-team',key)
    assert.equal(d.quality.segments,key==='men'?991:985)
    assert.equal(d.quality.success,key==='men'?49:50)
    assert.equal(d.arms.native.cells.all.views.shape['999'].only,key==='men'?2:0)
    assert.equal(d.arms.first.cells.all.views.shape['999'].only,key==='men'?10:9)
    for(const [arm,q]of Object.entries(d.arms)){
      change('#usa-arm',arm)
      for(const [scope,p]of Object.entries(q.cells)){
        change('#usa-slice',scope)
        for(const [side,views]of Object.entries(p.views)){
          change('#usa-view',side)
          const tick=['20','40','80','999'][Object.keys(p.views).indexOf(side)]
          change('#usa-cut',tick)
          const r=views[tick]
          const numbers=$$('#usa-coverage dd').map(k=>Number(k.textContent.replace(/[^0-9]/g,'')))
          assert.deepEqual(numbers,[p.n,r.regain,r.only,r.directOnly])
          assert.equal($$('#usa-coverage .bar').length,7)
          assert.equal($$('#usa-coverage table')[1].tBodies[0].rows.length,4)
        }
      }
    }
    for(const [when,row]of Object.entries(d.outcomes)){
      change('#usa-early',when)
      for(const chosen of ['continues','all']){
        change('#usa-tail',chosen)
        const expected=row.models.shape[chosen]
        assert.equal($('#usa-risk table tbody').rows.length,4)
        assert.equal($('#usa-risk table tbody').rows[2].cells[1].textContent,expected.auc.toFixed(3))
        assert.ok($('#usa-risk').textContent.includes(expected.n.toLocaleString('ko-KR')+'장면'))
      }
    }
  }
})


test('held-out alerts use both clubs, real vote times and separate estimate layers',async()=>{
  await flip('football?tab=alerts')
  const d=summary.football.alerts
  assert.equal(summary.files['attack-matches.csv'],240)
  assert.equal(summary.files['attack-pairs.csv'],20)
  assert.ok($('#speed').hidden)
  assert.deepEqual([d.clock,d.folds,d.models,d.columns,d.probes],[591139,18,108,144,5360])
  for(const [task,v]of Object.entries(d.tasks)){
    change('#forecast-task',task)
    const r=v.arms.context.results.balanced
    assert.deepEqual([r.tp,r.pred,r.ref],task==='direct'?[466,746,677]:[137,423,296])
    for(const [rule,q]of Object.entries(v.arms.context.results)){
      change('#forecast-rule',rule)
      assert.equal(q.games.length,20)
      assert.equal($$('#forecast-score table tbody tr').length,6)
      assert.ok($('#forecast-score').textContent.includes(q.tp.toLocaleString('ko-KR')))
      for(const [other,p] of Object.entries(v.paired[rule])){
        assert.equal(p.same+p.gained,q.tp)
        assert.equal(p.same+p.gained+p.lost+p.neither,q.ref)
        assert.equal(p.same+p.lost,(v.app[other]||v.arms[other].results[rule]).tp)
      }
      for(const [reason,c] of Object.entries(summary.football.alertScenes[task][rule])){
        change('#forecast-scene',reason)
        assert.equal($('#forecast-time').value,'60')
        assert.equal(c.frames.length,91)
        assert.equal(c.index,60)
        assert.equal(c.streams.context.marks.length,46)
        const observed=c.streams.context.marks[30][2]
        if(reason!=='miss')assert.equal(observed,c.side)
        else assert.notEqual(observed,c.side)
        assert.equal($$('#forecast-live tbody tr').length,3)
        assert.equal($$('#forecast-pitch [data-pitch-id]').length,c.frames[60].filter(z=>z[3]).length)
        $('#forecast-ghost').click()
        const live=$('#forecast-live').textContent
        assert.equal($$('#forecast-pitch [data-pitch-id]').length,c.frames[60].length)
        $('#forecast-ghost').click()
        assert.equal($('#forecast-live').textContent,live)
        $('#forecast-back').click()
        assert.equal($('#forecast-time').value,'58')
        $('#forecast-next').click()
        $('#forecast-zero').click()
        assert.ok($('#forecast-back').disabled)
        change('#forecast-time',90,'input')
        assert.ok($('#forecast-next').disabled)
        $('#forecast-focus').click()
        assert.equal($('#forecast-time').value,'60')
        assert.equal($('#forecast-live').textContent,live)
        check()
      }
    }
  }
  $('#forecast-zero').click()
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'true')
  await new Promise(resolve=>setTimeout(resolve,250))
  assert.ok(Number($('#forecast-time').value)>0)
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'false')
  $('#run').click()
  await flip('football?tab=phases')
  assert.equal($('#forecast-review'),null)
  assert.equal(w.eval('playTimer'),0)
  check()
})


test('two annotated clocks, a fixed radius grid and the four other games have separate populations',async()=>{
  await flip('football?tab=ends')
  const d=summary.football.ends
  assert.ok($('#speed').hidden)
  for(const [name,n]of Object.entries({'ends':30,'stamps':45,'radius':72,'extra':24})){
    assert.equal(summary.files['pass-'+name+'.csv'],n)
  }
  const b=d.sets.reread.methods.native
  assert.deepEqual([b.tp,b.pred,b.ref,b.clock.n],[1399,1669,2031,1957])
  assert.deepEqual(Object.values(b.clock.summary).map(r=>r.count),[530,1408,1411])
  assert.equal(d.sets.sample.quality.passes,2884)
  assert.equal(d.sets.sample.methods.native.tp,2240)
  assert.equal(d.sets.sample.methods.native.clock,null)
  assert.deepEqual(d.sets.reread.matrix['25'].items.map(r=>r.tp),[711,1551,1639,1637])
  assert.equal(d.transfer.all.methods[d.plan].tp,2192)
  assert.equal(d.transfer.all.methods[d.baseline].tp,808)
  assert.deepEqual(new Set([...d.sets.reread.keys,...d.sets.sample.keys,...d.transfer.all.keys]),new Set(Object.keys(d.names)))
  for(const [k,df]of Object.entries(d.sets)){
    change('#ends-group',k)
    for(const [mode,q]of Object.entries(df.methods)){
      change('#ends-arm',mode)
      assert.equal(q.ref,df.quality.passes)
      assert.equal(q.tp,q.timing.t.n)
      assert.equal(q.tp,q.sensitivity.both[1])
      assert.equal(q.pred,Object.values(q.errors).reduce((a,b)=>a+b))
      assert.equal(!!q.clock,df.source==='reread')
      assert.equal($('#ends-score').textContent.includes('시계만 바꾸면'),!!q.clock)
      assert.ok($('#ends-score dd').textContent.includes(q.tp.toLocaleString('ko-KR')))
    }
    for(const [rate,q]of Object.entries(df.matrix)){
      change('#ends-rate',rate)
      for(const [i,row]of q.items.entries()){
        change('#ends-distance',i)
        assert.equal($$('#ends-range table')[1].tBodies[0].rows[4].cells[3].textContent,row.tp.toLocaleString('ko-KR'))
        assert.equal(row.vsRate.same+row.vsRate.lost,q.items[q.native].tp)
        assert.equal(row.vsRate.same+row.vsRate.gained,row.tp)
      }
    }
  }
  for(const [key,g]of Object.entries(d.transfer)){
    change('#ends-follow',key)
    assert.equal($('#ends-extra table tbody').rows.length,g.keys.length)
    assert.ok($('#ends-extra dd').textContent.includes(g.methods[d.baseline].tp.toLocaleString('ko-KR')))
  }
})


test('external alarms distinguish volume, supported pass windows and selected positive clips',async()=>{
  await flip('football?tab=external')
  const d=summary.football.external,h=summary.football.history
  for(const [key,value]of Object.entries({'outside-matches':60,'outside-passes':126,'outside-scenes':144,'history-matches':200,'history-intervals':24,'history-scenes':120})){
     assert.equal(summary.files[key+'.csv'],value)
  }
  assert.ok($('#speed').hidden)
  assert.deepEqual([d.training.length,d.calibration.length,new Set([...d.training,...d.calibration]).size,d.full.all.frames],[17,3,20,573035])
  assert.equal(d.full.all.arms.context.counter.alerts,1)
  assert.equal(d.full.all.arms.filled.counter.alerts,203)
  assert.equal(d.full.all.arms.filled.direct.alerts,295)
  for(const arm of Object.keys(d.controls)){
    change('#ext-model',arm)
    for(const k of ['all','sample','league']){
      change('#ext-games',k)
      assert.equal($$('#ext-count table')[1].tBodies[0].rows.length,d.full[k].keys.length)
    }
    for(const [id,g]of Object.entries(d.windows)){
      change('#ext-window',id)
      const q=g.arms[arm].scores.inside
      assert.equal($('#ext-pairs dd').textContent,q.tp+' / '+q.ref)
    }
  }
  const clips=Object.values(h.abroad)
  for(const scope of ['all','clean','warnings']){
    change('#ext-scope',scope)
    for(const side of ['flag','reverse','opponent','shape']){
      change('#ext-side',side)
      const rows=$$('#ext-first table')[1].tBodies[0].rows
      assert.equal(rows.length,5)
      for(const [i,k]of ['clipped','tuned','mixed','bridge','patient'].entries()){
        const hits=clips.reduce((x,c)=>x+c[scope].views[side][k].times['80'],0)
        assert.ok(rows[i].cells[4].textContent.includes(hits.toLocaleString('ko-KR')+' / '))
      }
    }
  }
  for(const [name,values]of Object.entries({clipped:[0,414],bridge:[334,592],patient:[281,555]})){
    assert.deepEqual(['80','999'].map(t=>clips.reduce((x,c)=>x+c.all.views.shape[name].times[t],0)),values)
  }
  for(const [name,r]of Object.entries(h.methods)){
    change('#reset-view',name)
    assert.equal($('#reset-study dd').textContent,r.tp+' / '+r.ref)
    assert.equal(r.paired.gained+r.paired.same,r.tp)
    assert.equal(r.paired.lost+r.paired.same,h.methods[r.base].tp)
    assert.equal($$('#reset-study table').at(-1).tBodies[0].rows.length,20)
    if(r.stages)assert.equal(Object.values(r.stages).reduce((a,v)=>a+v.steps,0),591139)
  }
  assert.equal(h.probes.afterEight,0)
  assert.deepEqual(['normal','boundary','clipped','bridge','halves'].map(k=>[h.methods[k].tp,h.methods[k].pred]),[[143,418],[143,469],[67,174],[137,442],[143,419]])
})


test('actual tennis score reconstruction keeps matching keys and conflicting tiebreak references visible',{skip:focused||preview&&!summary.majors},async()=>{
 await flip('tennis?view=majors')
 assert.equal($('#study-majors').hidden,false)
 const data=summary.majors
 assert.deepEqual(['major-game','major-player','major-pair'].map(k=>summary.files[k+'.csv']),[2223,972,1112])
 const all=data.tables.all
 assert.deepEqual([all.matches,all.status.regular,all.status.retired,all.status.walkover],[1270,1241,21,8])
 assert.equal(data.official.cases.length,7)
 assert.deepEqual([data.official.total,data.official.checked,data.official.equal],[125,112,112])
 for(const r of data.official.cases){
   assert.equal(r.official,r.summary)
   assert.notEqual(r.file,r.summary)
   assert.equal(r.observed,true)
 }
 assert.deepEqual([data.service.all.n,data.service.all.total,data.service.all.both],[1203,1203,965])
 assert.deepEqual(Object.values(all.streams).map(t=>[t.points,t.rows.verified.n,t.rows.verified.games,t.rows.verified.exact]),[[229713,1203,1203,1196],[141439,662,662,661],[30809,160,160,160]])
 for(const [k,g]of Object.entries(data.tables)){
   change('#major-group',k)
   assert.equal($$('#major-totals tbody tr').length,Object.values(g.streams).filter(Boolean).length)
   for(const [key,entry]of Object.entries(g.streams)){
     if(!entry)continue
     assert.ok(entry.rows.verified.n<=entry.rows.eligible.n&&entry.rows.eligible.n<=entry.rows.all.n)
     assert.ok(entry.matches<=entry.listed)
   }
 }
 change('#major-group','all')
 for(const [key,entry]of Object.entries(all.streams)){
   change('#major-source',key)
   for(const [criterion,group]of Object.entries(entry.rows)){
      change('#major-check',criterion)
      assert.equal($('#major-details dd').textContent,group.n.toLocaleString('ko-KR')+'경기')
      assert.equal($$('#major-details tbody')[0].rows.length,9)
   }
 }
 assert.equal(all.links.chart_hawk.clean.n,136)
 assert.equal(all.links.chart_hawk.clean.keys,25400)
 assert.equal(all.links.chart_hawk.clean.attempt,25268)
 assert.equal(all.attempts.rows-all.attempts.invalid-all.attempts.firstFault,all.streams.hawk.points)
 assert.ok($('#study-majors').textContent.includes('CC BY-NC-SA'))
})
test('course controls distinguish predicted, rated and all linked observations on the same shots',{skip:focused||preview&&!summary.placements},async()=>{
 await flip('tennis?view=courses')
 const f=summary.placements
 assert.deepEqual(['court-population','court-geometry','court-match','court-repeat'].map(k=>summary.files[k+'.csv']),[792,623,7007,540])
 assert.equal($('#study-courses').hidden,false)
 assert.deepEqual([f.files.files,f.files.positions,f.files.missingColumns,f.files.empty,f.blocks.all.games,f.files.paired,f.checks,f.tests],[805,3275391,39,14,792,136,776651,7541])
 assert.equal(f.blocks.all.annotations.saved,14923)
 assert.equal(f.blocks.all.annotations.parsed,24308)
 assert.equal(f.blocks.all.annotations.targets,65926)
 assert.deepEqual(f.calibration.support,[13838,41773])
 assert.deepEqual(f.calibration.serve,[1,2.75])
 assert.equal(f.calibration.center,2.1)
 for(const [tag,scope]of Object.entries(f.blocks)){
   change('#course-year',tag)
   assert.equal($('#course-main dd').textContent,scope.tasks.target.all.n.toLocaleString('ko-KR'))
   for(const [task,segments]of Object.entries(scope.tasks)){
     for(const [kind,items]of Object.entries(segments)){
       const ref=items.methods[items.base]
       for(const m of Object.values(items.methods)){
          assert.equal(m.matrix.flat().reduce((a,x)=>a+x,0),items.n)
          assert.equal(m.n,m.rated+m.matrix.reduce((a,row)=>a+row[0],0))
          assert.equal(m.hits,m.matrix.reduce((a,row,i)=>a+row[i+1],0))
          assert.equal(m.hits,m.gain+m.same)
          assert.equal(ref.hits,m.loss+m.same)
          assert.equal(m.better+m.worse+m.equal,m.games)
          if(tag==='late'&&kind==='all'&&m.hits!==ref.hits) assert.ok(m.interval)
       }
     }
   }
 }
 change('#course-year','late')
 const late=f.blocks.late.tasks
 for(const [key,group]of Object.entries(late)){
   change('#course-key',key)
   for(const [condition,block]of Object.entries(group)){
      change('#course-view',condition)
      assert.equal($('#course-main dd').textContent,block.n.toLocaleString('ko-KR'))
      assert.equal($$('#course-main tbody tr').length,Object.keys(block.methods).length)
   }
   change('#course-view','all')
   for(const [method,r]of Object.entries(group.all.methods)){
      change('#course-method',method)
      assert.equal($$('#course-classes tbody tr').length,r.matrix.length)
      assert.equal($('#course-classes tbody').rows[0].cells[1].textContent,r.matrix[0][1].toLocaleString('ko-KR'))
   }
 }
 assert.deepEqual([late.target.all.n,late.target.all.methods.bounce.hits,late.target.all.methods.adjusted.hits],[24153,20599,22093])
 assert.deepEqual([late.depth.all.n,late.depth.all.methods.next.hits,late.depth.all.methods.bounce.hits],[5023,1567,4350])
 assert.deepEqual([late.change.all.n,late.change.all.methods.app.rated,late.change.all.methods.app.hits],[4202,3914,3901])
 for(const [code,total]of Object.entries({target:22043,service:7958})){
    change('#repeat-key',code)
    assert.equal(f.repeat.scores[code].neither.hits,total)
    assert.ok($('#course-repeat tbody').textContent.includes(total.toLocaleString('ko-KR')))
 }
 assert.equal(f.repeat.new,4)
 assert.equal(f.repeat.writer,38)
})


test('evidence follows the exact route, pressure target and paired match under every arm',async()=>{
  await flip('football?tab=evidence')
  const data=summary.football.routes
  assert.equal(summary.files['route-evidence.csv'],20*9*2*3*6)
  assert.equal(data.totals.arrivals,12450)
  assert.equal(data.totals.attempts,703)
  assert.equal(data.totals.completed,146)
  assert.equal(data.totals.unknownPressure,1042)
  const base=data.arms.native.stats.eligible
  assert.equal(base.primary.counterpress.tp,12)
  assert.equal(base.alternate.counterpress.tp,48)
  assert.equal(base.primary.counterpress.pred,57)
  assert.equal(base.primary.giveGo.tp,0)
  assert.equal(data.arms.first.stats.eligible.primary.giveGo.tp,9)
  assert.equal($('#speed').hidden,true)
  assert.equal($('#cause-signal').value,'counterpress')
  assert.match($('#cause-result').textContent,/12건 일치/)
  const total=(rows,i)=>rows.reduce((a,r)=>a+r[i],0)
  for(const [a,z] of Object.entries(data.arms)){
    change('#cause-arm',a)
    for(const [rank,trials]of Object.entries(z.stats)){
      change('#cause-rank',rank)
      for(const [definition,kinds] of Object.entries(trials)){
        change('#cause-def',definition)
        for(const [k,q]of Object.entries(kinds)){
          const same=data.arms.native.stats[rank][definition][k]
          assert.equal(q.pred,trials.primary[k].pred)
          assert.equal(q.ref,same.ref)
          assert.equal(q.tp,q.shared+q.added)
          assert.equal(same.tp,q.shared+q.lost)
          assert.equal(q.ref,q.tp+q.lost+q.neither)
          assert.equal(q.rows.length,20)
          for(const [i,field] of data.columns.entries()){
            if(field in q)assert.equal(total(q.rows,i),q[field])
            else assert.ok(q.rows.every(r=>r[i]===null))
          }
          if('two'in q){
            assert.ok(q.two<=q.double&&q.double<=q.ref&&q.two<=q.tp&&q.tp<=q.nearby)
          }else{
            assert.ok(q.tp<=q.evidence&&q.evidence<=q.ref&&q.tp+q.missing<=q.linked&&q.linked<=q.pred)
          }
          assert.equal(q.bandPN===0,q.bandP===null)
          assert.equal(q.rangeRN===0,q.rangeR===null)
        }
      }
    }
  }
  change('#cause-rank','eligible')
  change('#cause-arm','native')
  change('#cause-def','primary')
  for(const [k,q]of Object.entries(base.primary)){
    change('#cause-signal',k)
    check()
    assert.equal($$('#cause-result table').length,5)
    assert.equal($$('#cause-result table').at(-1).querySelectorAll('tbody tr').length,20)
    assert.ok($('#cause-result').textContent.includes(q.tp.toLocaleString('ko-KR')+'건 일치'))
    change('#cause-def','alternate')
    assert.ok($('#cause-result').textContent.includes(base.alternate[k].tp.toLocaleString('ko-KR')+'건 일치'))
    change('#cause-def','primary')
  }
  change('#cause-signal','giveGo')
  change('#cause-arm','first')
  assert.match($('#cause-result').textContent,/9건 일치/)
  assert.match($('#cause-result').textContent,/703건/)
  assert.match($('#cause-result').textContent,/146건/)
})


test('recording limits use each game once and full-half events keep team direction',{skip:focused},async()=>{
  await flip('stadium?view=limits')
  const d=summary.ground,p=summary.panorama
  assert.equal(d.clips.length,164)
  assert.equal(d.overlap.unique,122963)
  assert.equal(d.overlap.sharedBetweenSets,0)
  assert.equal(d.groups.all.native.athletes,1758746)
  assert.equal(d.groups.all.pair.sideResidual,11)
  assert.equal(d.differ.length,1)
  assert.equal(d.differ[0].width,0)
  assert.equal($('#st-source-group').value,'test')
  for(const [name,g] of Object.entries(d.groups)){
    change('#st-source-group',name)
    assert.equal(d.clips.filter(x=>g.games.includes(x.game)).length,g.clips)
    for(const m of ['standard','detail']){
      change('#st-source-mode',m)
      const strip=$('#st-source-table')
      assert.ok(strip.textContent.includes(g.native.native.toLocaleString('ko-KR')))
      const a=g.control[m].through['2']
      assert.ok(strip.textContent.includes(a.jointRef.toLocaleString('ko-KR')))
      assert.ok(a.jointRef<=a.fiveRef&&a.jointRef<=a.ballRef)
    }
  }
  change('#st-source-group','test')
  assert.equal(d.groups.test.control.standard.through['2'].jointRef,2991)
  assert.equal(d.groups.test.control.standard.through['2'].frames,8232)
  $('[data-study-view=actions]').click()
  check()
  assert.equal(p.actions.tags.used,11326)
  assert.equal(p.actions.tags.person,11279)
  assert.equal(p.actions.tags.rows,21428)
  assert.equal(p.actions.noSwap.changedOutcome,8)
  for(const r of p.clips){
    change('#wide-match',r.meta.seq)
    for(const how of ['main','first','noSwap','unique']){
      change('#wide-method',how)
      const q=r.actions[how]
      assert.ok($('#wide-board').textContent.includes(q.score.join(' – ')))
      assert.equal($$('#wide-board tbody tr').length,2)
      assert.equal($('#wide-board').textContent.includes('승무패 변경'),q.winner!==r.actions.main.winner)
    }
  }
  $('[data-study-view=time]').click()
  check()
  assert.equal(p.clock.n,59842)
  assert.equal(p.clock.standard.naive+p.clock.detail.naive,22924)
  assert.equal($$('#study-time tbody tr').length,10)
  assert.ok($('#study-time').textContent.includes('22,924'))
})


test('broadcast shirt, movement and ground counts survive group changes',{skip:focused||!summary.ground?.modes.length},async()=>{
  const d=summary.ground
  await flip('stadium?view=ground')
  for(const key of ['ground','motion','shots',...(d.numbers.length?['jersey']:[]),...(d.paired?['pair']:[])]){
    $('[data-study-view="'+key+'"]').click()
    check()
    for(const s of ['test','valid','train','all',...d.groups.all.games.map(k=>'g'+k)]){
      change('#st-'+key+'-group',s)
      for(const mode of key==='jersey'?d.numbers:d.modes){
        if(key!=='pair')change('#st-'+key+'-mode',mode)
        const g=d.groups[s],a=g.modes[mode],c=a.counts,z=g.control[mode]
        assert.equal(c.pitch,z.pitch)
        assert.equal(c.samples,z.samples)
        assert.equal(c.ball,z.ball)
        assert.equal(c.withBallRef,z.withBall)
        assert.ok(c.withBall<=c.both5&&c.side2<=c.within2&&c.within2<=c.xy)
        if(a.shirts){
          assert.equal(a.shirts.numbers,g.native.jerseyTracks)
          const h=a.shirts.hint
          assert.equal(h.total,h.unlinked+h.mixed+h.unlabeled+h.wrong+h.right)
          assert.ok(h.rightTracks<=h.right)
        }
        const u=a.motion['2']
        assert.ok(u.stable<=u.mapped&&u.five<=u.fiveRef&&u.joint<=u.five)
        assert.equal(u.jointRef,z.through['2'].jointRef)
        if(d.paired){
          assert.equal(g.common[mode].counts.samples,g.clips*90)
          const x=g.pairs.linked
          assert.equal(x.both+(mode==='standard'?x.first:x.second),g.common[mode].counts.linked)
        }
      }
    }
  }
  for(const mode of d.modes){
    const shoots=d.groups.all.modes[mode].shots
    assert.equal(shoots.both.n,32)
    assert.equal(shoots.both.naive,32)
    assert.equal(shoots.line.n,15)
    assert.ok(shoots.both.windows['1']<=shoots.both.linked&&shoots.both.known<=shoots.both.linked)
  }
})

test('jersey proposals retain application time, same track and shared failures separately',
     {skip:focused||preview&&!summary.ground?.groups?.test?.modes?.standard?.shirts?.clock},async()=>{
  const ground=summary.ground
  await flip('stadium?view=jersey&group=test&mode=detail')
  const cutoffs=()=>$$('#st-confirm .bar small').map(e=>e.textContent)
  const matrix=()=>$$('#st-confirm tbody tr').map(tr=>[...tr.cells].slice(1).map(x=>+x.textContent.replaceAll(',','')))
  assert.deepEqual(cutoffs(),['218 / 537','136 / 537','69 / 537','40 / 537'])
  assert.deepEqual(matrix(),[[26,52,105,200,254,774],[39,69,129,234,301,774],
                            [774,231,23,70,450],[537,29,9,11,488]])
  change('#st-jersey-mode','standard')
  assert.deepEqual(cutoffs(),['187 / 537','122 / 537','61 / 537','38 / 537'])
  for(const [id,g] of Object.entries(ground.groups)){
    change('#st-jersey-group',id)
    for(const mode of ground.numbers){
       change('#st-jersey-mode',mode)
       const {clock, hint}=g.modes[mode].shirts
       assert.deepEqual(cutoffs().map(s=>Number(s.split(' / ')[0].replaceAll(',',''))),
                        [clock.retrospective,clock.timely,clock.attached,clock.stable])
       assert.equal(clock.first+clock.recovered,hint.rightTracks)
       assert.equal(clock.sec30,hint.rightTracks)
       for(const [n,both,u,v,w] of matrix().slice(-2)){
           assert.equal(n,both+u+v+w)
           assert.ok(Math.min(u,v,w)>=0)
       }
    }
  }
})

test('broadcast seconds and action filter use the same clock in either mode',{skip:focused||!summary.ground?.modes.length},async()=>{
  const d=summary.ground
  await flip('stadium?view=strip&clip=SNGS-116&second=0')
  assert.equal($('#st-clip').value,'SNGS-116')
  assert.equal($('#st-range').value,'0')
  assert.ok($('#st-before').disabled)
  assert.equal($$('#st-map .picked').length,4)
  assert.equal($$('#st-map .event').length,4)
  $('#st-after').click()
  assert.equal($('#st-range').value,'1')
  change('#st-subset','all')
  for (const [k,n]of [['attempt',32],['line',15],['other',117],['all',164]]){
    change('#st-kind',k)
    assert.equal($('#st-clip').options.length,n)
    check()
  }
  for (const row of d.clips){
    for (const m of d.modes){
      const r=row.modes[m]
      for(const [i,k]of d.fields.entries()){
        assert.equal(r.bins.reduce((sum,v)=>sum+v[i],0),r.counts[k])
      }
    }
  }
  for (const row of d.clips.filter((q,i)=>i%9===0)){
    change('#st-clip',row.key)
    for(const m of d.modes){
      change('#st-pace',m)
      change('#st-range',29,'input')
      assert.ok($('#st-after').disabled)
      assert.equal($$('#st-list tbody tr').length,30)
      assert.ok($('#st-current a').hash.endsWith('clip='+row.key+'&mode='+m+'&second=29'))
      const n=row.modes[m].bins[29][d.fields.indexOf('actors')]
      assert.ok($('#st-current').textContent.includes(n.toLocaleString('ko-KR')))
    }
  }
})

test('both panoramic modes use the corresponding source indices',{skip:focused||!summary.panorama?.groups.all},async()=>{
  await flip('stadium?view=wide')
  const p=summary.panorama
  assert.equal(p.groups.test.clips,2)
  assert.equal(p.groups.all.modes.standard.all.player.ref,22*14361)
  assert.equal(p.groups.all.modes.detail.all.player.ref,22*23935)
  for(const k of [...$('#st-wide-case').options].map(o=>o.value)){
    change('#st-wide-case',k)
    for(const m of ['standard','detail']){
      change('#st-wide-mode',m)
      const x=p.groups[k]||p.clips.find(c=>c.meta.seq===k).video
      const v=x.modes[m]
      assert.equal(v.common.player.tp,x.joint.both+x.joint[m])
      assert.equal(v.all.samples*22,v.all.player.ref)
      assert.ok($('#st-wide-main').textContent.includes(v.all.player.tp.toLocaleString('ko-KR')))
    }
  }
})

test('wide image experiment retains exact boxes when IDs change',{skip:focused||!summary.panorama?.lab},async()=>{
  await flip('stadium?view=tiles')
  const p=summary.panorama.lab
  assert.deepEqual(Object.keys(p.validation).sort(),['117093','132877'])
  assert.equal(p.groups.all.variants.app.player.ref,314908)
  assert.equal($('#wide-set').value,'test')
  for(const [key,q]of Object.entries(p.groups)){
    change('#wide-set',key)
    assert.deepEqual(q.variants.tiles.player,q.variants.linked.player)
    for(const span of ['0.5','1','2','5'])change('#wide-span',span)
    for(const pair of Object.keys(q.paired)){
      change('#wide-contrast',pair)
      assert.ok($('#wide-result').textContent.includes(q.paired[pair].screen.second.toLocaleString('ko-KR')))
    }
  }
})


test('formation gating by pitch width stays distinct from actual vision output',{skip:focused},async()=>{
 await flip('stadium?view=shapes')
 const d=summary.ground
 assert.equal(d.board.groups.test.standard.R.counts.samples,17640)
 assert.equal(d.board.groups.test.standard.R.counts.ranked,1125)
 assert.equal(d.board.groups.test.standard.R.counts.clear,229)
 assert.equal(d.board.groups.test.standard.R.counts.solved,15)
 assert.equal(d.board.groups.test.standard.R.noRank,20)
 assert.equal(d.board.groups.test.standard.R.noClear,38)
 for(const [k,group] of Object.entries(d.board.groups)){
   change('#st-shapes-group',k)
   for(const [mode,v] of Object.entries(group)){
     change('#st-shapes-mode',mode)
     const r=v.R.counts
     assert.equal(r.samples,2*d.groups[k].control[mode].samples)
     assert.equal(r.ten,r.narrow+r.ranked)
     assert.equal(r.ranked,r.several+r.single+r.weak)
     assert.equal(r.ranked,Object.values(v.R.ranks).reduce((n,x)=>n+x,0))
     assert.ok($('#st-shapes-table').textContent.includes(r.ranked.toLocaleString('ko-KR')))
     if(v.V){
       for (const id of d.board.arms){
         const a=v[id]
         assert.equal(r.ranked,a.agreement.both+a.agreement.missing)
         assert.equal(a.counts.ranked,a.agreement.both+a.agreement.extra)
         assert.ok(a.agreement.best<=a.agreement.top3&&a.agreement.top3<=a.agreement.both)
         assert.ok(a.agreement.clearExact<=a.agreement.sameBest)
         for(const metric of ['width','depth']){
           const q=a.ranges[metric]
           assert.equal(q.both,q.n)
           assert.equal(q.ref,r[metric])
           assert.equal(q.agreed+q.miss+q.extra,q.both)
         }
       }
     }
   }
 }
})


test('coaches, in-game minutes and offline role estimates use separate populations', async()=>{
  if(!summary.football.roleAudit)return
  const {sensor:a,summary:b}=summary.football.roleAudit
  assert.deepEqual([a.known.n,a.known.ranked,a.known.top,a.known.multiple,a.known.only],[56400,49600,6038,41180,48])
  assert.deepEqual([b.groups.all.n,b.groups.all.roles.published.hit,b.groups.all.arms.published.correct],[2680,23051,1941])
  for(const [k,n] of [['trace',94],['clubs',18],['forms',7],['roles',72]])
    assert.equal(summary.files['board-'+k+'.csv'],n)
  for(const [key,r] of Object.entries(a.minutes)){
    const valid=a.trail.filter(q=>q.estimates[key])
    assert.equal(r.called,valid.length)
    assert.equal(r.correct,valid.filter(q=>q.estimates[key]===q.formation).length)
    assert.ok(r.ref===2&&r.namedNear<=r.whenNear)
    assert.ok(r.namedExact<=r.whenExact&&r.whenExact<=r.whenNear)
  }
  await flip('football?tab=roles&minute=20&arm=peer3')
  assert.ok($('#speed').hidden)
  assert.equal($('#role-minute').value,'19')
  assert.equal($('#role-arm').value,'peer3')
  assert.match($('#role-now').textContent,/전반 20분/)
  assert.equal($$('[data-slice]').length,94)
  assert.deepEqual($$('[data-role-jump]').map(btn=>Number(btn.dataset.roleJump)),[19,59])
  for(const k of Object.keys(a.minutes)){
    change('#role-arm',k)
    assert.equal($$('[data-slice].hit').length,a.minutes[k].correct)
    assert.equal($$('[data-slice].gap').length,a.minutes[k].called-a.minutes[k].correct)
    for(const i of [0,18,19,45,46,59,86,93]){
      change('#role-minute',i,'input')
      const r=a.trail[i]
      assert.equal($('#role-prev').disabled,i===0)
      assert.equal($('#role-next').disabled,i===93)
      assert.equal($('#role-state').textContent,!r.estimates[k]?'보류':r.estimates[k]===r.formation?'일치':'차이')
      assert.equal($('#role-focus dd').textContent,r.formation.split('').join('-'))
      assert.equal($('#role-now').textContent.split(' · ')[0],(r.half===1?'전반 ':'후반 ')+r.minute+'분')
      assert.equal(Number($('[data-slice].here').dataset.slice),i)
    }
  }
  $('[data-slice="45"]').click()
  $('#role-next').click()
  assert.match($('#role-now').textContent,/후반 1분/)
  $('#role-prev').click()
  assert.match($('#role-now').textContent,/전반 46분/)
  $('[data-role-jump="59"]').click()
  assert.match($('#role-now').textContent,/후반 14분/)
  $('#run').click()
  assert.equal($('#run').getAttribute('aria-pressed'),'true')
  await new Promise(resolve=>setTimeout(resolve,1010))
  assert.ok(Number($('#role-minute').value)>59)
  $('[data-role-page="plan"]').click()
  check()
  assert.match($('#role-contents').textContent,/56,400/)
  assert.ok(!$('#role-minute'))
  $('[data-role-page="teams"]').click()
  for(const [k,g] of Object.entries(b.groups)){
    change('#role-team-group',k)
    const rows=$$('#role-group-result tbody tr')
    assert.equal(rows.length,4)
    assert.equal(rows[0].cells[3].textContent,g.arms.app.correct.toLocaleString('ko-KR'))
    assert.equal(rows[1].cells[3].textContent,g.arms.peer.correct.toLocaleString('ko-KR'))
  }
  $('[data-role-page="positions"]').click()
  check()
  assert.match($('#role-contents').textContent,/26,753/)
  await flip('football?tab=roles&view=teams')
  assert.ok($('#role-team-group'))
  await flip('football?tab=roles&view=%3Cimg%3E&arm=__proto__&minute=-200')
  assert.equal($('#role-minute').value,'0')
  assert.equal($('#role-arm').value,'vote')
  assert.ok(!$('#role-contents img'))
})


test('held positions, ages and abstention can be followed in 120 distinct examples',async()=>{
  const d=summary.football.retained
  if(!d)return
  assert.equal(d.examples.length,120)
  assert.deepEqual([d.n,d.known,d.positive,d.none],[16072,15161,9383,911])
  assert.deepEqual([d.gains.top.new,d.gains.top.newTrue,d.gains.top.newFalse,d.gains.top.addedNegative],[2070,467,1603,881])
  assert.equal(d.metrics.sec3.careful.exact.tp,891)
  assert.equal(d.metrics.sec3.careful.exact.pred,1291)
  assert.equal(d.classes['442'].arms.sec3.careful.hits,812)
  for(const [k,n]of [['pass',400],['rules',72],['coverage',80],['types',360]])assert.equal(summary.files['held-'+k+'.csv'],n)
  assert.equal(new Set(d.examples.map(e=>e.key+'#'+e.kind)).size,120)
  await flip('football?tab=held&kind=stale')
  assert.equal($('#held-kind').value,'stale')
  assert.equal($('#held-mode').value,'sec3')
  assert.equal($('#held-time').value,'30')
  assert.match($('#held-clock').textContent,/패스 순간/)
  for(const s of d.examples){
    assert.equal(s.frames.length,31)
    for(const frame of s.frames){
      for(const [id,sight,extra]of frame){
        assert.ok(Number.isInteger(id))
        assert.ok(sight || extra)
        if(sight)assert.ok(sight[2]>=0&&sight[2]<=30)
        if(sight?.[2]===0)assert.deepEqual(extra,sight.slice(0,2))
      }
    }
    for(const [a,q]of Object.entries(s.views)){
      const last=s.frames.at(-1)
      const n=last.filter(([,p,f])=>a==='provider'?f:p&&p[2]<=({now:0,sec1:10,sec3:30})[a]).length
      assert.equal(q.n,n)
      if(q.careful)assert.ok(q.votes>=q.rule&&q.guess===q.careful)
      if(q.top)assert.equal(q.n,10)
    }
  }
  for(const r of d.examples.filter(x=>x.key===d.examples[0].key)){
    change('#held-kind',r.kind)
    for(const arm of ['now','sec1','sec3','provider']){
      change('#held-mode',arm)
      assert.equal($$('[data-held-player]').length,r.views[arm].n)
      assert.ok($('#held-verdict').textContent.includes(r.event))
      change('#held-time',8,'input')
      assert.equal($('#held-verdict').textContent,'')
      assert.doesNotMatch($('#held-decision').textContent,/공급사 기준/)
      $('#held-forward').click()
      assert.equal($('#held-time').value,'9')
      $('#held-back').click()
      assert.equal($('#held-time').value,'8')
      $('#held-final').click()
      assert.equal($('#held-time').value,'30')
    }
  }
  change('#held-mode','sec3')
  for(const g of d.games){
    change('#held-game',g.key)
    assert.ok($('#held-verdict').textContent.includes(g.key))
  }
  $('#held-compare').click()
  $('#run').click()
  await new Promise(resolve=>setTimeout(resolve,230))
  assert.ok(Number($('#held-time').value)>0&&Number($('#held-time').value)<30)
  $('#run').click()
  $('[data-held-view="scores"]').click()
  for(const k of Object.keys(d.metrics.now)){
    change('#held-method',k)
    for(const target of ['exact','presence','back']){
      change('#held-target',target)
      const row=$$('#held-score-table tbody tr')[2],q=d.metrics.sec3[k][target]
      assert.equal(row.cells[1].textContent,q.tp.toLocaleString('ko-KR'))
    }
  }
  $('[data-held-view="classes"]').click()
  for(const arm of Object.keys(d.metrics))change('#held-class-mode',arm)
  await flip('football?tab=held&view=rules')
  for(const arm of Object.keys(d.metrics)){
    change('#held-rule-mode',arm)
    assert.equal($$('#held-rule-table tbody tr').length,20)
  }
  await flip('football?tab=held&view=__proto__&mode=toString&game=null&kind=%3Cimg%3E')
  assert.equal($('#held-kind').value,'gain')
  assert.equal($('#held-mode').value,'sec3')
})


test('registered shifts show prior votes, missed observations and one-to-one alerts',async()=>{
  const d=summary.football.moments,a=d.groups.all
  for(const [k,n]of Object.entries({games:850,changes:448,thresholds:66,archive:7,alerts:3518,quality:287})){
    assert.equal(summary.files['moment-'+k+'.csv'],n)
  }
  assert.equal(d.changes.length,448)
  assert.equal(d.games.length,425)
  assert.equal(d.changes.filter(v=>v.app.views===0).length,18)
  assert.equal(new Set(d.quality.map(v=>v.key)).size,112)
  assert.equal(d.quality.filter(v=>v.keeper).length,3)
  assert.equal(d.archive.added.views,3162)
  assert.equal(d.archive.missing,23840)
  assert.deepEqual([a.lab.alarms.pred,a.lab.alarms.time,a.lab.alarms.target,a.lab.alarms.both],[3260,39,14,2])
  assert.deepEqual([a.app.alarms.pred,a.app.alarms.time,a.app.alarms.target,a.app.alarms.both],[258,3,0,0])
  for(const arm of ['app','lab']){
    const s=a[arm].scopes
    assert.deepEqual([s.all.n,s.ten.n,s.partial.n,s.under5.n,s.excess.n],[644068,136113,463030,44638,287])
    for(const key of Object.keys(s.all)){
      assert.equal(s.ten[key]+s.partial[key]+s.under5[key]+s.excess[key],s.all[key])
      assert.equal(s.opening[key]+s.different[key],s.all[key])
    }
    const c=d.alerts.filter(v=>v.arm===arm)
    assert.equal(c.length,a[arm].alarms.pred)
    for(const k of ['time','target','both']){
      const x=c.filter(q=>q[k+'_ref']!==null)
      assert.equal(x.length,a[arm].alarms[k])
      assert.equal(new Set(x.map(q=>q.key+'-'+q[k+'_ref'])).size,x.length)
      for(const r of x){
        const ref=d.changes.find(v=>v.key===r.key&&v.id===r[k+'_ref'])
        assert.ok(ref&&ref.team===r.team&&ref.period===r.period&&ref.id<r.id)
        assert.ok(r.ms>=ref.ms&&r.ms-ref.ms<=120000)
        if(k!=='time')assert.equal(ref.after,r.after)
        if(k==='both')assert.equal(ref.before,r.before)
      }
    }
  }
  for(const q of d.changes){
    let prev=-1
    for(const row of q.trace){
      assert.ok(row[0]>prev&&row[0]!==q.id)
      assert.ok(-60000<=row[1]&&row[1]<=120000)
      assert.equal(row.length,7)
      prev=row[0]
      for(const j of [5,6]){
        assert.ok(row[j][4]<=24)
        if(row[j][7])assert.equal(row[j][1],row[j][2])
        if(row[j][8])assert.ok(row[0]>q.id&&row[1]>=0&&row[j][7])
        if(row[3]>10||row[3]<5)assert.equal(row[j][3],0)
      }
    }
    assert.equal(q.trace.filter(r=>r[0]>q.id).length,q.lab.views)
  }
  await flip('football?tab=moments')
  assert.equal($('#moment-filter').value,'both')
  assert.equal($('#moment-choice').options.length,2)
  assert.ok($('#speed').hidden)
  for(const opt of [...$('#moment-filter').options]){
    change('#moment-filter',opt.value)
    assert.ok($('#moment-choice').options.length>0)
    assert.match($('#moment-readout').textContent,/등록 변경/)
    if(opt.value==='all')assert.equal($('#moment-choice').options.length,448)
    if(opt.value==='blind'){
      assert.ok($('#moment-next').disabled)
      assert.match($('#moment-readout').textContent,/없습니다/)
    }
    const c=d.changes[Number($('#moment-choice').value)]
    for(const i of new Set([0,c.trace.length])){
      change('#moment-step',i,'input')
      assert.ok($('#moment-chart svg'))
    }
    $('#moment-zero').click()
    check()
  }
  await flip('football?tab=moments&kind=both&key=3857288-1591')
  assert.match($('#moment-facts').textContent,/3857288/)
  $('#moment-next').click()
  assert.ok($('#moment-readout table'))
  $('#moment-prev').click()
  $('#moment-call').click()
  check()
  assert.match($('#moment-readout').textContent,/전후 일치/)
  assert.match($('#moment-readout').textContent,/15\.677/)
  $('[data-moment-view="audit"]').click()
  check()
  assert.equal($$('#moment-body tbody tr').length,12)
  $('[data-moment-view="counts"]').click()
  for(const k of Object.keys(d.groups)){
    change('#moment-sector',k)
    for(const scope of Object.keys(a.app.scopes)){
      change('#moment-scope',scope)
      const t=$$('#moment-results tbody tr')
      assert.equal(t.length,7)
      assert.equal(t[0].cells[2].textContent,d.groups[k].app.scopes[scope].n.toLocaleString('ko-KR'))
    }
  }
  $('[data-moment-view="test"]').click()
  for(const k of Object.keys(d.policies)){
    change('#moment-test',k)
    for(const arm of ['app','lab']){
      change('#moment-method',arm)
      assert.equal($$('#moment-tuning tbody tr').length,11)
      assert.equal($$('#moment-tuning .badge').length,1)
    }
  }
  $('[data-moment-view="edition"]').click()
  check()
  assert.equal($$('#moment-body table').length,4)
  await flip('football?tab=moments&view=toString&kind=__proto__&key=%3Cimg%3E')
  assert.equal($('#moment-filter').value,'all')
  assert.equal($$('#moment-body img').length,0)
})


test('event gate timeline follows the available votes and compares the entire recorded chronology',
 {skip:focused||preview&&!summary.eventGates},async()=>{
  const gates=summary.eventGates
  if(!preview)assert.deepEqual(Object.keys(gates),['standard','detail'])
  assert.equal(summary.files['event-gates.csv'],Object.keys(gates).length*176*5)
  assert.equal(summary.files['event-times.csv'],Object.values(gates).reduce((n,q)=>n+q.events.length,0))
  await flip('camera?view=replays')
  change('#exposure-mode','standard')
  change('#exposure-when','t')
  change('#exposure-clock','paper')
  change('#exposure-scene','replay')
  assert.equal($('#exposure-case').options.length,3)
  for(const e of gates.standard.events){
    if(e.rules.includes('base')&&e.timing.paper.t==='replay'){
      assert.equal(e.wait,1)
      assert.equal(e.series.length,13)
      assert.ok(e.low>=39)
      assert.ok(e.path)
      assert.deepEqual(e.rules,['base','model','strict','hold'])
      assert.ok(['zero','paper','trim'].every(c=>e.timing[c].known==='replay'&&e.timing[c].t==='replay'))
      change('#exposure-case',gates.standard.events.indexOf(e))
      assert.ok($('#exposure-detail').textContent.includes(e.game))
      assert.equal($$('#exposure-detail details tbody tr').length,13)
      assert.equal($$('#exposure-detail svg g').length,13)
      assert.match($('#exposure-detail').textContent,/0\.167초/)
    }
  }
  const t=$$('#exposure-total table')[0].tBodies[0]
  assert.deepEqual([...t.rows].map(r=>[...r.cells].slice(1,5).map(c=>Number(c.textContent))),
    [[103,12,3,88],[103,12,3,88],[97,11,3,83],[100,11,3,86],[99,12,0,87]])
  for(const [mode,q] of Object.entries(gates)){
    change('#exposure-mode',mode)
    assert.equal(q.clips,333)
    assert.equal(q.rows.length,176)
    for(const e of q.events){
      assert.ok(e.series.length<=1+q.hz*2)
      const center=e.series.find(row=>row[0]===0)
      assert.equal(center[5],e.threshold)
      assert.equal(center[5]>=39,e.shown)
      if(e.rules.includes('oracle')){
        assert.notEqual(e.timing.paper.t,'replay')
        assert.notEqual(e.timing.paper.known,'replay')
      }
    }
    for(const clock of ['paper','zero','trim']){
      change('#exposure-clock',clock)
      for(const w of ['known','from','t']){
        change('#exposure-when',w)
        const groups=q.events.filter(v=>v.rules.includes('base')&&v.timing[clock][w])
        const rows=['base','model','strict','hold','oracle']
        for(const [i,k]of rows.entries()){
          const n=q.events.filter(v=>v.rules.includes(k)&&v.timing[clock][w]).length
          assert.equal(Number($$('#exposure-total tbody')[0].rows[i].cells[1].textContent),n)
        }
        for(const kind of ['live','replay','unmarked']){
          change('#exposure-scene',kind)
          const n=groups.filter(v=>v.timing[clock][w]===kind).length
          assert.equal($('#exposure-case').options.length,n)
          assert.equal($('#exposure-case').disabled,n===0)
          assert.equal(!!$('#exposure-detail svg'),n>0)
        }
      }
    }
  }
})


test('NBA regular season, full pass denominators, repeated clocks and player slices',
  {skip:focused||preview&&!summary.assists},async()=>{
    await flip('basketball?view=assists&hz=10&clock=before2')
    const d=summary.assists,a=d.season.all,t=d.season.overlap
    assert.ok(!$('#study-assists').hidden)
    assert.equal($('#nba-assist-rate').value,'10')
    assert.equal($('#nba-anchor').value,'before2')
    assert.deepEqual([d.season.games,a.all,a.fga,a.fgm,a.assisted,a.equal,a.closed],
      [1230,568333,208049,94065,54831,5009,5009])
    assert.deepEqual([a.finalCheck,a.finalRebuilt,a.chartMissing,a.extra,a.lastByIdMismatch,a.unknownFT,a.extraStarts],
      [1230,1230,156,58,6,7,1])
    assert.deepEqual([d.season.tracked,t.all,t.fga,t.fgm,t.assisted],[631,291999,106245,47599,27619])
    assert.deepEqual([d.parity.frames,d.parity.events],[67200,805])
    const v=d.coverage.counts,x=d.coverage.details
    assert.equal(v.raw,v.distinct+v.duplicates)
    assert.equal(v.distinct,x.usable+x.missing)
    assert.ok(v.conflicted>0&&v.conflicted<=x.missing)
    assert.equal(d.modes[25].counts.frames,x.usable)
    assert.ok(d.modes[10].counts.frames<x.usable)
    assert.equal(summary.files['nba-season.csv'],1230)
    assert.equal(summary.files['nba-helpers.csv'],1262)
    for(const hz of ['25','10']){
      const m=d.modes[hz],base=m.rules.base.named
      change('#nba-assist-rate',hz)
      for(const [clock,q]of Object.entries(m.rules)){
        change('#nba-anchor',clock)
        const a=q.named,b=q.solo
        assert.equal(a.goals,t.assisted)
        assert.equal(b.goals,t.fgm-t.assisted)
        const names=Object.keys(a).filter(k=>k.startsWith('reason_'))
        for(const value of [a,b]){
          assert.equal(names.reduce((s,k)=>s+value[k],0),value.goals)
          assert.ok(value.pair<=value.target&&value.target<=value.linked&&value.linked<=value.timed)
          assert.ok(value.decision_first<=value.decision_two&&value.decision_two<=value.decision)
        }
        assert.equal(b.pair,0)
        const cards=$$('#nba-assist-result .metric small')
        assert.ok(cards[0].textContent.includes(a.pair.toLocaleString('ko-KR')+' / 27,619'))
        assert.ok(cards[3].textContent.includes(b.linked.toLocaleString('ko-KR')+' / 19,980'))
      }
      assert.equal(m.uncertain.pair.samples,2000)
      assert.equal(m.uncertain.pair.hit,base.pair)
      assert.equal(m.groups.common.games,345)
      assert.equal(m.groups.more.games,286)
      for(const g of ['location','quarter','points','side','packet']){
        assert.equal(Object.values(m.parts[g]).reduce((s,v)=>s+v.goals,0),t.assisted)
      }
      for(const g of ['mark','range'])assert.equal(Object.values(m.parts[g]).reduce((s,v)=>s+v.goals,0),base.pair)
      for(const role of ['helper','actor']){
        const people=m.players.filter(r=>r.role===role)
        assert.equal(new Set(people.map(z=>z.tag)).size,people.length)
        for(const k of ['goals','timed','linked','target','pair','decision','decision_first','decision_two']){
          assert.equal(people.reduce((s,z)=>s+z[k],0),base[k])
        }
      }
    }
    await flip('basketball?view=ranking&role=actor&when=early')
    assert.equal($('#nba-role').value,'actor')
    assert.equal($('#nba-rank-time').value,'early')
    assert.ok(!$('#study-ranking').hidden)
    for(const hz of ['10','25']){
      change('#nba-rank-rate',hz)
      for(const moment of ['early','decision']){
        change('#nba-rank-time',moment)
        const p=d.modes[hz].rules.base.named
        assert.ok($('#nba-rank').textContent.includes(p[moment+'_first'].toLocaleString('ko-KR')))
      }
      for(const role of ['helper','actor']){
        change('#nba-role',role)
        change('#nba-limit',1)
        change('#nba-sort','low')
        const n=$$('#nba-person tr td:first-child').map(r=>r.textContent)
        assert.equal(n.length,12)
        $('#nba-next').click()
        assert.ok(!n.includes($('#nba-person tbody tr td').textContent))
        $('#nba-back').click()
        assert.equal($('#nba-person tbody tr td').textContent,n[0])
        change('#nba-limit',100)
        change('#nba-sort','high')
        const group=$$('#nba-person tbody tr')
        assert.ok(group.every(r=>Number(r.cells[2].textContent)>=100))
        check()
      }
    }
  })

test('NBA unseen-game rim checks keep misses, free throws, false alarms and denominators',
  {skip:focused||preview&&!summary.arcs},async()=>{
    await flip('basketball?view=arcs&model=plane&window=narrow')
    assert.ok(!$('#study-arcs').hidden)
    assert.equal($('#nba-model').value,'plane')
    assert.equal($('#nba-window').value,'narrow')
    const d=summary.arcs
    assert.deepEqual([d.setup.learn,d.setup.tune,d.holdout,d.counts.fga],[100,100,431,72428])
    assert.deepEqual(d.setup.training,[12423,8288,6639])
    assert.deepEqual([d.setup.selection.xyz.attempt,d.setup.selection.xyz.make],[55,50])
    assert.equal(summary.files['nba-arcs.csv'],431*3)
    assert.equal(summary.files['nba-chain.csv'],431*3*2)
    for(const [method,m]of Object.entries(d.models)){
      change('#nba-model',method)
      const b=m.rules.main
      for(const [name,q]of Object.entries(m.rules)){
        change('#nba-window',name)
        assert.equal(q.shots.ref,72428)
        assert.equal(q.scored.ref,d.counts.fgm)
        assert.equal(q.scored.pred,b.scored.pred)
        assert.equal(q.shots.pred,b.shots.pred)
        assert.equal(q.stats.made,q.scored.tp)
        assert.equal(q.scored.fp,q.stats.missMade+q.stats.unpairedMade)
        assert.ok(q.stats.nearFree<=q.shots.fp)
        assert.ok(q.stats.cleanActor<=q.stats.actor&&q.stats.actor<=q.stats.hasActor)
        assert.ok(q.stats.exact<=q.shots.tp&&q.stats.madeActor<=q.scored.tp)
        assert.equal($('#nba-shot-score .metric dd').textContent,q.shots.tp.toLocaleString('ko-KR')+' / 72,428')
      }
      assert.equal(b.intervals.shots.samples,2000)
      for(const [k,total]of Object.entries({ref:b.shots.ref,linked:b.shots.tp,positive:b.scored.tp,actor:b.stats.actor})){
        assert.equal(Object.values(b.groups).reduce((s,a)=>s+a[k],0),total)
      }
    }
    await flip('basketball?view=chain&model=radius&hz=10')
    assert.equal($('#nba-bridge-model').value,'radius')
    assert.equal($('#nba-bridge-rate').value,'10')
    assert.ok(!$('#study-chain').hidden)
    for(const [method,m]of Object.entries(d.models)){
      change('#nba-bridge-model',method)
      for(const [hz,q]of Object.entries(m.chain)){
        change('#nba-bridge-rate',hz)
        assert.equal(q.totals.named,d.counts.assisted)
        assert.equal(q.totals.solo,d.counts.fgm-d.counts.assisted)
        assert.equal(q.cross.both+q.cross.new,q.totals.namedRight)
        assert.equal(q.cross.both+q.cross.lost,q.regular.named.pair)
        assert.equal(Object.values(q.cross).reduce((s,n)=>s+n,0),q.totals.named)
        for(const v of [q.anyPass,q.verified]){
          assert.equal(v.rates.tp,v.reasons.hit)
          assert.equal(v.rates.pred,Object.values(v.reasons).reduce((s,n)=>s+n,0))
          assert.equal(v.rates.ref,d.counts.assisted)
          assert.ok(v.rates.pred<=m.rules.main.scored.pred)
        }
        assert.ok(q.verified.rates.pred<=q.anyPass.rates.pred)
        assert.ok(q.verified.rates.tp<=q.anyPass.rates.tp)
        assert.ok($('#nba-chain').textContent.includes(q.verified.rates.tp.toLocaleString('ko-KR')))
      }
    }
  })


test('pitch images preserve model provenance, matched points, abstentions and exposure groups',
 {skip:focused||preview&&!summary.markStudy},async()=>{
  const d=summary.markStudy
  await flip('projection?view=marks&split=test&photos=all')
  assert.ok(!$('#study-marks').hidden)
  assert.equal($('#mark-group').value,'test')
  assert.equal($('#mark-slice').value,'all')
  assert.equal(d.info.unique,22804)
  assert.deepEqual([d.info.baseline.inputs,d.info.baseline.exact,d.info.baseline.matrices],[48,48,34])
  assert.equal(d.info.trees,96)
  assert.equal(d.info.repetitions,2000)
  assert.equal(d.tuning.study.length,21)
  assert.ok(d.tuning.study.find(q=>q.cut===d.tuning.cut))
  if(!preview)assert.deepEqual(d.kinds,['train','valid','test','wc','ts'])
  const test=d.photos.test.categories.all
  assert.deepEqual([test.population.images,test.population.refs,test.methods.app.hit,test.methods.app.measured],
    [3141,8512,693,6815])
  assert.equal(summary.files['pitch-settings.csv'],21)
  assert.equal(summary.files['pitch-resize.csv'],1578)
  assert.equal(summary.files['pitch-buckets.csv'],d.kinds.length*6)
  for(const kind of d.kinds){
   const doc=d.photos[kind],full=doc.categories.all
   change('#mark-group',kind)
   assert.equal($('#mark-slice option')!=null,true)
   assert.equal($$('#mark-slice option').length,Object.keys(doc.categories).length)
   assert.equal(doc.confidence.reduce((s,r)=>s+r.images,0),full.population.images)
   assert.equal(doc.confidence.reduce((s,r)=>s+r.ref,0),full.population.refs)
   assert.equal(doc.confidence.reduce((s,r)=>s+r.hit,0),full.methods.any.hit)
   assert.equal(doc.confidence.reduce((s,r)=>s+r.correct,0),full.methods.gate.hit)
   for(const [name,c]of Object.entries(doc.categories)){
     change('#mark-slice',name)
     const cards=$$('#mark-values .metric')
     assert.equal(cards.length,4)
     for(const [i,m]of [[1,'app'],[2,'gate']]){
       const pair=[c.methods[m].hit,c.population.refs].map(n=>n.toLocaleString('ko-KR')).join(' / ')
       assert.ok(cards[i].textContent.includes(pair))
     }
     for(const z of Object.values(c.methods)){
       assert.equal(z.both+z.gain,z.hit)
       assert.equal(z.both+z.lost,c.methods.app.hit)
       assert.ok(z.hit+z.large<=z.measured&&z.measured<=c.population.refs)
       assert.ok(z.near<=z.hit&&z.far<=z.large&&z.scored<=z.mapped)
     }
   }
   if(doc.draws){
    assert.equal(doc.draws.gate.score.hit,full.methods.gate.hit)
    assert.equal(doc.draws.gate.score.total,full.population.refs)
    assert.equal(doc.events.app.events,d.info.counts[kind].paired)
    assert.equal(doc.events.app.within.n,doc.events.gate.within.n)
   }
  }
  await flip('projection?view=exposure')
  for(const kind of d.kinds.filter(k=>d.photos[k].events)){
    change('#mark-exposure',kind)
    assert.equal($$('#mark-exposure-table .metric').length,4)
  }
  await flip('projection?view=risk')
  for(const kind of d.kinds){
   change('#mark-risk',kind)
   assert.equal($$('#mark-risk-table tbody')[0].rows.length,6)
   assert.equal($$('#mark-risk-table tbody')[1].rows.length,21)
  }
  await flip('projection?view=resize')
  for(const [k,v]of Object.entries(d.resize)){
   change('#aspect-data',k)
   for(const [role,r]of Object.entries(v.views)){
     change('#aspect-role',role)
     const a=r.data.original,b=r.data.square
     assert.equal(a.ref,b.ref)
     for(const x of [a,b]){
       assert.ok(x.five<=x.ten&&x.ten<=x.twenty&&x.twenty<=x.given&&x.given<=x.ref)
       assert.ok(x.hit+x.large<=x.located)
     }
     assert.equal($$('#aspect-table .metric').length,4)
   }
  }
})

test('pitch video keeps identical boxes and comparable formation populations through second-by-second replay',
 {skip:focused||preview&&!summary.markVideo},async()=>{
  const d=summary.markVideo
  assert.equal(d.clips.length,164)
  assert.equal(d.groups.all.games.length,9)
  assert.equal(summary.files['pitch-timeline.csv'],164*30)
  const detail=d.modes.includes('detail')
  if(!preview)assert.ok(detail)
  const parts=detail?3:2
  assert.equal(summary.files['pitch-formations.csv'],164*4*parts)
  assert.equal(summary.files['pitch-controls.csv'],164*2*parts)
  assert.equal(summary.files['pitch-video.csv'],164*4*parts)
  assert.equal(summary.files['pitch-motion.csv'],164*4*2)
  await flip('projection?view=effect&group=test&pace=common6&new=fallback')
  assert.equal($('#cp-view').value,'common6')
  assert.equal($('#cp-group').value,'test')
  assert.equal($('#cp-method').value,'fallback')
  for(const [name,g] of Object.entries(d.groups)){
    change('#cp-group',name)
    for(const [scope,s]of Object.entries(g.parts)){
      change('#cp-view',scope)
      const a=s.methods.app
      assert.equal(a.counts.samples,(scope==='full'?180:90)*g.clips)
      for(const [arm,q]of Object.entries(s.methods)){
        for(const key of ['linked','team','ballHit','ident','pitch','found','samples']){
          assert.equal(q.counts[key],a.counts[key])
        }
        for(const [k,v]of Object.entries(q.pairs)){
          assert.equal(v.new+v.lost+v.both+v.neither,v.ref)
          assert.equal(v.new+v.both,q.counts[k]??q.team.agreement[k])
          assert.equal(v.lost+v.both,a.counts[k]??a.team.agreement[k])
        }
        assert.equal(!!q.motion,scope==='full')
        if(q.control)assert.equal(q.control.counts.strict2,q.counts.within2)
      }
      if(name==='test')for(const method of ['any','gate','fallback']){
        change('#cp-method',method)
        assert.equal($$('#cp-summary .metric').length,4)
        const c=s.methods[method].counts
        assert.ok($$('#cp-summary .metric')[1].textContent.includes(c.within2.toLocaleString('ko-KR')+' / '+c.pitch.toLocaleString('ko-KR')))
      }
    }
  }
  for(const c of d.clips){
    for(const [k,rows]of Object.entries(c.strip)){
      assert.equal(rows.length,30)
      for(const [i,field]of d.fields.entries()){
        assert.equal(rows.reduce((sum,x)=>sum+x[i],0),c.summaries.full.arms[k][field])
      }
    }
  }
  await flip('projection?view=seconds&clip=SNGS-116&t=23&new=fallback')
  assert.ok(!$('#study-seconds').hidden)
  assert.equal($('#me-index').value,'23')
  assert.equal($('#me-clip').value,'SNGS-116')
  assert.equal($('#me-method').value,'fallback')
  assert.equal($$('#me-chart i').length,240)
  assert.equal($$('#me-chart i.here').length,8)
  for(const group of ['test','all','valid','train']){
    change('#me-subset',group)
    const clips=d.clips.filter(c=>group==='all'||c.split===group)
    assert.equal($$('#me-clip option').length,clips.length)
    change('#me-clip',clips.at(-1).clip)
    $('#me-anchor').click()
    assert.equal(+$('#me-index').value,Math.min(29,Math.floor(clips.at(-1).anchor)))
    for(const opt of ['any','gate','fallback']){
     change('#me-method',opt)
     change('#me-index',0,'input')
     assert.ok($('#me-prev').disabled)
     $('#me-next').click()
     assert.equal($('#me-index').value,'1')
     $('#me-chart i[data-t="29"]').click()
     assert.equal($('#me-index').value,'29')
     assert.ok($('#me-next').disabled)
     assert.equal($$('#me-now tbody tr').length,2)
     check()
    }
  }
  $('#me-play').click()
  assert.equal($('#me-play').getAttribute('aria-pressed'),'true')
  $('[data-study-view="plain"]').click()
  assert.equal($('#me-play').getAttribute('aria-pressed'),'false')
  assert.equal($('#study-plain').hidden,false)
  check()
})


test('off-ball checks keep a single pass population, subjects and sequence evidence',async()=>{
 const d=summary.football.offball
 assert.equal(d.games.length,20)
 assert.deepEqual([d.scope.movements,d.scope.named,d.scope.unique,d.scope.unknown,d.scope.complete],[9898,16069,2566,3,12450])
 assert.equal(Object.keys(d.kinds).length,10)
 assert.equal(d.sources.reduce((n,v)=>n+v.available,0),24894)
 for(const [arm,q]of Object.entries(d.arms)){
  for(const h of ['0','4','8']){
   const z=q.choices[h].run
   for(const v of ['n','first','available','three','moving','nearest','shown','both','kept']){
    assert.equal(z[v],Object.keys(d.kinds).reduce((a,k)=>a+q.choices[h][k][v],0))
    assert.equal(z[v],q.games.reduce((a,k)=>a+k.picks.find(x=>String(x.lead)===h)[v],0))
   }
   assert.equal(z.n,2566)
   assert.equal(z.kept+z.onlyAtRelease,z.nowFirst)
   assert.equal(z.kept+z.onlyEarly,z.thenFirst)
   assert.equal(z.first,z.top.hit)
  }
  const all=q.motion.all,c=all.count
  assert.equal(c.n,d.scope.complete)
  assert.equal(c.measured,all.metrics.displacement.n)
  assert.equal(c.comparable,all.metrics.space.n)
  assert.equal(q.motion.observed.count.n,q.motion.usual.count.n)
  assert.equal(q.motion.common.count.n,q.motion.previous.count.n)
  assert.equal(c.positives,3161)
  assert.ok(c.bothHigh<=c.calledHigh && c.bothHigh<=c.referenceHigh)
  const z=q.third
  assert.deepEqual([z.fast.ref,z.label.ref,z.geometry.ref,z.overlap.ref],[4697,650,482,214])
  assert.equal(z.fast.pred,q.total.turns)
  assert.ok(z.overlap.hit<=Math.min(z.label.hit,z.geometry.hit))
  assert.equal(z.fast.hit<=z.fast.pred,true)
  if(arm==='skill-10-observed'){
   assert.deepEqual([c.link,c.measured,c.bothHigh,c.calledHigh,c.referenceHigh],[2068,1753,336,399,363])
   assert.deepEqual([z.label.paired,z.label.shared,z.label.hit,z.label.pred],[26,17,1,18])
   assert.deepEqual(['8','4','0'].map(k=>q.choices[k].run.first),[229,275,332])
  }
 }
 assert.deepEqual(d.arms.wide.choices,d.arms.long.choices)
 assert.deepEqual([d.arms.long.motion.all.count.link,d.arms.long.motion.all.count.measured],[6928,5535])
 assert.equal(summary.files['run-third.csv'],560)
 assert.equal(summary.files['run-errors.csv'],8820)
 assert.equal(summary.files['run-types.csv'],200)
})
test('off-ball UI changes clock, recipient class and experimental inputs without changing totals',async()=>{
 await flip('football?tab=offball')
 assert.equal($('#run-input').value,'skill-10-observed')
 assert.equal($('#run-lead').value,'4')
 const data=summary.football.offball
 const metric=(i)=>$$('#run-body .metric dd')[i].textContent
 const formatted=x=>x.toLocaleString('ko-KR')
 assert.equal(metric(0),'2,566건')
 for(const k of ['8','0','4']){
  change('#run-lead',k)
  for(const t of ['other','behind','overlap','underlap','run']){
   change('#run-kind',t)
   const r=data.arms['skill-10-observed'].choices[k][t]
   assert.equal(metric(0),formatted(r.n)+'건')
   assert.match($('#run-body').textContent,new RegExp(formatted(r.first)+' / '+formatted(r.n)))
  }
 }
 const switchTo=name=>{$('[data-run-view="'+name+'"]').click();check();assert.equal($('[data-run-view="'+name+'"]').getAttribute('aria-pressed'),'true')}
 switchTo('motion')
 assert.equal($('#run-kind'),null)
 for(const [arm,v]of Object.entries(data.arms)){
  change('#run-input',arm)
  assert.equal(metric(0),formatted(v.motion.all.count.measured)+' / 12,450')
  assert.equal(metric(1),v.motion.all.metrics.displacement.mae.toFixed(2)+'m')
 }
 switchTo('third')
 change('#run-input','long')
 assert.equal(metric(2),'92건')
 assert.ok($('#run-body').textContent.includes('16 / 650'))
 switchTo('source')
 assert.equal($$('#run-body table')[1].tBodies[0].rows.length,20)
 assert.equal($$('#run-body table')[2].tBodies[0].rows.length,20)
 switchTo('choices')
 assert.equal($('#run-input').value,'long')
 await flip('football?tab=offball&view=choices&input=wide&kind=behind&lead=8')
 assert.equal($('#run-input').value,'wide')
 assert.equal($('#run-kind').value,'behind')
 assert.equal($('#run-lead').value,'8')
 await flip('football?tab=offball&view=constructor&input=toString&lead=%3Cdiv%3E&kind=__proto__')
 assert.equal($('#run-input').value,'skill-10-observed')
 assert.equal($('#run-kind').value,'run')
 assert.equal($('#run-lead').value,'4')
})


test('panorama links distinguish source coverage, temporal hold-outs and actor support',{skip:focused||!summary.panorama?.links},async()=>{
 const d=summary.panorama.links
 await flip('stadium?view=link&key=118576&mode=time')
 const m=d.games.find(q=>q.key==='118576')
 assert.equal($('#link-input').value,m.key)
 assert.equal(d.games.length,10)
 assert.deepEqual(d.games.map(q=>q.key),summary.panorama.clips.map(q=>q.meta.seq))
 assert.equal(d.eligible,d.games.filter(r=>r.actions&&r.markers).length)
 assert.ok(d.eligible>=1)
 assert.equal(m.pilot,true)
 assert.equal(m.receivers.paired,883)
 assert.equal(m.halves['1'].linked,1078)
 assert.equal(m.halves['2'].linked,954)
 assert.equal(m.alignment.best.half,2)
 assert.equal(m.alignment.best.second,360)
 assert.equal(m.alignment.checked.withinThree,39)
 assert.equal(m.alignment.passes.both,29)
 assert.ok($('#link-result').textContent.includes('후반 06:00'))
 const switchTo=k=>{
   $('[data-link-mode="'+k+'"]').click()
   check()
   assert.equal($('[data-link-mode="'+k+'"]').getAttribute('aria-pressed'),'true')
 }
 switchTo('pitch')
 const figures=()=>$$('#link-diagram figure')
 assert.equal(figures().length,2)
 assert.equal($('#link-model').value,'cylinder')
 assert.equal(figures()[0].querySelectorAll('[data-link-error]').length,49)
 assert.equal(figures()[1].querySelectorAll('[data-link-error]').length,49)
 assert.ok(figures()[1].textContent.includes('0.62m'))
 for(const [k,v]of Object.entries(m.projection.results)){
   change('#link-model',k)
   assert.equal(figures()[1].querySelectorAll('[data-link-error]').length,v.answered)
   assert.ok(v.withinOne<=v.withinThree&&v.withinThree<=v.answered&&v.n===49)
 }
 switchTo('person')
 const a=m.actors
 assert.deepEqual([a.n,a.rows.known,a.rows.near,a.rows.closest],[57,36,24,23])
 assert.deepEqual([a.passes,a.pairs.any,a.pairs.known,a.pairs.near],[29,16,10,6])
 assert.ok($('#link-result').textContent.includes('6 / 29'))
 for(const r of d.games){
  change('#link-input',r.key)
  for(const kind of ['time','pitch','person'])switchTo(kind)
  if(!r.actors)continue
  assert.equal(Boolean(r.video),d.ready)
  if(!d.ready)continue
  assert.equal(Object.keys(r.video).length,4)
  for(const q of Object.values(r.video)){
    assert.deepEqual([q.n,q.passes],[r.actors.n,r.actors.passes])
    for(const z of [q.rows,q.pairs]){
      assert.ok(z.consistent<=z.player&&z.player<=z.box&&z.box<=z.assigned&&z.assigned<=z.time)
      assert.ok(z.consistent<=z.anchored&&z.player<=z.any)
    }
  }
 }
 switchTo('table')
 assert.ok($('#link-controls').hidden)
 assert.equal($$('#link-result table tbody tr').length,10)
 assert.equal(summary.files['link-media.csv'],10)
 assert.equal(summary.files['link-halves.csv'],d.eventTables*2)
 assert.equal(summary.files['link-field.csv'],d.landmarks*7)
 assert.equal(summary.files['link-actors.csv'],d.clear*3)
 if(d.ready)assert.equal(summary.files['link-video.csv'],d.clear*4)
 await flip('stadium?view=link&mode=pitch&key=constructor&model=__proto__')
 assert.equal($('#link-input').value,m.key)
 assert.equal($('#link-model').value,'cylinder')
})

test('public input totals, overlap groups, and downloadable table search stay separate',async()=>{
  await flip('methods?find=football.csv')
  const visible=()=>$$('.dl a').filter(a=>!a.hidden).map(a=>a.download)
  assert.deepEqual(visible(),['football.csv'])
  change('#download-filter','  EVIDENCE-FOOTBALL.CSV  ','input')
  assert.deepEqual(visible(),['evidence-football.csv'])
  change('#download-filter','  축구   패스  ','input')
  assert.ok(visible().length>=2)
  change('#download-filter','<script>orphan','input')
  assert.equal(visible().length,0)
  $('#download-all').click()
  assert.equal(visible().length,focused?expectedDownloads.focused:Object.keys(summary.files).length)
  if(focused){
    assert.equal($('#source-clear'),null)
    return
  }
  const inv=summary.inventory
  const all=inv.rows
  assert.equal(summary.files['sources.csv'],all.length)
  assert.equal(summary.files['source-overlap.csv'],inv.pairs.length)
  assert.equal(inv.paths,all.reduce((s,r)=>s+r.paths,0))
  assert.equal(inv.payload,all.reduce((s,r)=>s+r.payload,0))
  assert.ok(inv.paths>inv.distinct && inv.distinct>15000)
  assert.ok(inv.payload>inv.uniqueBytes && inv.uniqueBytes>1.3e11)
  assert.ok(inv.pairs.some(r=>r.a==='calmarks'&&r.b==='fieldmarks'&&r.common===1))
  assert.ok(inv.pairs.some(r=>r.a==='soccertrack'&&r.b==='teambench'&&r.common===19))
  assert.ok(inv.pairs.some(r=>r.a==='soccertrack'&&r.b==='teamcsv'&&r.common===19))
  for(const family of new Set(all.map(r=>r.family))){
    change('#source-sport',family)
    assert.equal($$('#source-result tbody tr').length,all.filter(r=>r.family===family).length)
  }
  $('#source-clear').click()
  change('#source-search','  gsr  중계  ','input')
  assert.equal($$('#source-result tbody tr').length,1)
  assert.equal($('#source-result tbody tr td:nth-child(2)').textContent,'gamestate')
  change('#source-search','<img onerror=console.log()>','input')
  assert.ok($('#source-result .empty'))
  assert.equal($('#source-result img'),null)
  $('#source-clear').click()
  assert.equal($$('#source-result tbody tr').length,all.length)
  check()
})


test('World Cup split reproduces each distance from the match lists, holds out tournaments and preserves missing rows',()=>{
  const totals={'cup-source':256,'cup-areas':4608,'cup-sizes':576,'cup-changes':576,
                'cup-players':30,'cup-ranks':3840,'cup-press':82}
  for(const [k,n]of Object.entries(totals))assert.equal(summary.files[k+'.csv'],n)
  const cup=summary.football.cup,a=cup[2022],b=cup[2023]
  assert.deepEqual(a.train,b.train)
  assert.equal(a.train.year,2022)
  const ids=new Set(),urls=new Set()
  let seen=0,pass=0,goals=0,players=0
  for(const d of [a,b]){
    assert.equal(d.fixtures.length,64)
    assert.equal(d.audit.countries.length,17)
    for(const [i,g] of d.fixtures.entries()){
      assert.equal(g.game,i+1)
      assert.equal(g.teams.length,2)
      assert.match(g.url,/^https:\/\/www\.fifatrainingcentre\.com\/media\/native\/[^<>?#]+\.pdf$/i)
      assert.match(g.id,/^\d+$/)
      ids.add(g.id);urls.add(g.url)
      const s=g.sample
      pass+=s.assessed
      assert.equal(s.assessed+s.missingFrame+(s.multiple||0),s.plain)
      seen+=s.plain
      assert.equal(s.plain+s.otherTypes,s.passes)
      assert.equal(g.teams.reduce((n,q)=>n+q.block.seen,0),s.assessed)
      for(const t of g.teams){
        players+=t.shared
        goals+=t.scoring.length
        assert.equal(t.ranks.picture.n,t.shared)
        assert.equal(t.scoring.reduce((n,z)=>n+z.official-z.observed,0),t.own-t.officialOwn)
        assert.equal(t.entered-t.shared,t.roster.filter(r=>r.side==='onlyOfficial').length)
      }
    }
    for(const side of ['attack','defence'])for(const axis of ['length','width','height']){
      const diffs=[],old=[],median=[]
      let refs=0
      for(const {teams}of d.fixtures)for(const team of teams)for(const q of team.zones[side]){
        if(!q.gaps)continue
        refs++
        const p=q.gaps[axis]
        assert.equal(p.main==null,q.n.main<5)
        assert.equal(q.n.main,q.n.full+q.n.nine+q.n.eight)
        assert.equal(p.adjusted==null,q.n.main<5)
        if(p.adjusted==null)continue
        const error=k=>Math.abs(p[k]-p.reference)
        diffs.push(error('adjusted'))
        old.push(error('main'))
        median.push(error('median'))
      }
      const z=d.geometry[side][axis].all,p=z.pairs['adjusted-median']
      const mean=q=>q.reduce((n,x)=>n+x,0)/q.length
      assert.equal(z.ref,refs)
      assert.equal(z.values.adjusted.n,diffs.length)
      assert.equal(z.values.adjusted.hit,diffs.filter(n=>n<=3).length)
      assert.ok(Math.abs(mean(diffs)-z.values.adjusted.mae)<1e-6)
      assert.ok(Math.abs(mean(old)-z.values.main.mae)<1e-6)
      assert.ok(Math.abs(mean(median)-p.oldMAE)<1e-6)
      assert.equal(p.loss,diffs.filter((n,i)=>n>median[i]).length)
    }
    for(const group of Object.values(d.phases.views))for(const p of Object.values(group)){
      const q=p.order
      assert.equal(q.same+q.lost+q.tie,q.n)
      assert.equal(q.officialTie+q.missing+q.unpaired+q.n,64)
    }
  }
  assert.deepEqual([ids.size,urls.size,seen,pass,players,goals],[128,128,102002,90645,3893,1])
  assert.deepEqual(a.fixtures[43].teams[0].scoring,[{shirt:3,official:1,observed:0}])
  assert.equal(b.geometry.defence.length.all.pairs['adjusted-median'].loss,119)
  assert.deepEqual(['low','mid','high'].map(k=>b.phases.views[k][k+'Joint'].order.same),[51,29,38])
  assert.equal(b.players.line.methods.picture.people,1898)
  assert.ok(b.players.line.methods.events.three.mean>b.players.line.methods.picture.three.mean)
})
test('World Cup views expose paired errors, alternate strategies, source corrections and all score sheets',async()=>{
  await flip('football?tab=cup')
  assert.equal($('#cup-year').value,'2023')
  assert.equal($('#cup-side').value,'defence')
  assert.ok($('#speed').hidden)
  assert.match($('#cup-body').textContent,/119 \/ 320/)
  assert.equal($$('#cup-body .metric dd')[2].textContent,'2.11m')
  const deep=$('#cup-body a.action').hash.slice(1)
  const section=k=>{$('[data-cup="'+k+'"]').click();check()}
  for(const side of ['attack','defence']){
    change('#cup-side',side)
    for(const axis of ['length','width','height']){
      change('#cup-axis',axis)
      for(const c of ['0','1','2','new','same','all']){
        change('#cup-scope',c)
        const x=summary.football.cup[2023].geometry[side][axis][c].pairs['adjusted-median']
        assert.ok($('#cup-body h2:last-of-type'))
        assert.equal($$('#cup-body table')[2].tBodies[0].rows.length,Math.max(1,Math.min(x.loss,12)))
      }
    }
  }
  section('people')
  for(const [k,g] of Object.entries(summary.football.cup[2023].players)){
    change('#cup-player',k)
    assert.equal($$('#cup-body table')[0].tBodies[0].rows.length,Object.keys(g.methods).length)
  }
  section('press')
  for(const k of Object.keys(summary.football.cup[2023].phases.views)){
    change('#cup-phase',k)
    assert.match($('#cup-body').textContent,/29 \/ 62/)
    assert.ok($('#cup-body .caution'))
  }
  await flip(deep)
  assert.equal($('#cup-match').value,new URLSearchParams(deep.split('?')[1]).get('match'))
  for(const year of ['2023','2022']){
    change('#cup-year',year)
    for(const [i,q]of summary.football.cup[year].fixtures.entries()){
      change('#cup-match',q.game)
      assert.equal($('#cup-body a').getAttribute('href'),q.url)
      assert.equal($$('#cup-body .cup-chart svg g').length,6)
      assert.equal($$('#cup-body table')[2].tBodies[0].rows.length,14)
      assert.equal($('#cup-prev').disabled,i===0)
      assert.equal($('#cup-next').disabled,i===63)
    }
  }
  await flip('football?tab=cup&view=sheets&year=2022&match=44')
  assert.match($('#cup-body').textContent,/바르가스/)
  assert.match($('#cup-body a').href,/133034v2\.pdf$/)
  assert.match($$('#cup-body a')[1].href,/4b73468fc5b0f1950f9f66fada70ad3a4f9327cb\/data\/events\/3857292\.json$/)
  $('#cup-next').click()
  assert.equal($('#cup-match').value,'45')
  $('#cup-prev').click()
  assert.equal($('#cup-match').value,'44')
  await flip('football?tab=cup&view=__proto__&side=constructor&axis=toString&year=%3Cscript%3E&match=-1')
  assert.equal($('#cup-side').value,'defence')
  assert.equal($('#cup-year').value,'2023')
  section('sheets')
  assert.equal($('#cup-match').value,'1')
  assert.equal($$('#cup-body script').length,0)
})



test('all defensive clocks, team exclusions and 5-minute block windows reconcile',()=>{
  const b=summary.football.blocks
  const p=b.population
  assert.equal(p.live,630230)
  assert.equal(p.expected-p.live,p.wrong+p.missing)
  assert.equal(p.gaps,16)
  assert.deepEqual([p.total,p.used,p.other,p.inactive,p.time],[16072,15893,156,23,0])
  assert.equal(b.games.length,20)
  assert.equal(new Set(b.games.map(g=>g.sides.join('-'))).size,18)
  const files={'block-clock':400,'block-gaps':16,'block-selection':30,'block-field':80,
    'block-tendencies':168,'block-live':48,'block-world':48,'block-limits':26,'block-centres':2,'block-games':1400}
  for(const [k,n] of Object.entries(files)) assert.equal(summary.files[k+'.csv'],n)
  for(const g of b.games){
    assert.ok(g.fit.length>=10&&g.fit.length<=17)
    assert.equal(g.train.length,8)
    assert.deepEqual(g.teams.map(q=>q.team),['H','A'])
    for(const other of b.games)assert.equal(g.fit.includes(other.key),!other.sides.some(x=>g.sides.includes(x)))
    assert.deepEqual(g.teams.map(q=>Number(q.club)).sort((a,z)=>a-z),g.sides)
    for(const q of g.teams)assert.deepEqual(q.total,q.sample.time.source)
  }
  let lines=0
  for(const [arm,z] of Object.entries(b.live)){
    const spans=b.games.flatMap(g=>g.windows[arm])
    assert.equal(spans.reduce((s,w)=>s+w.count,0),z.seconds)
    assert.equal(z.seconds,p.seconds)
    for(const [level,y] of Object.entries(z.kinds)){
      assert.ok(y.phases>=y.sampled&&y.sampled>=y.observed)
      const models=level==='high'?['path','players']:['desk','path','players']
      assert.deepEqual(Object.keys(y.methods),models)
      for(const [i,key] of models.entries()){
        const method=y.methods[key]
        assert.equal(method.offset.pred,method.now.pred)
        assert.equal(method.now.retained,method.hold.pred)
        assert.ok(method.hold.tp<=method.now.tp)
        for(const [delay,m] of ['now','hold'].entries()){
          const a=method[m]
          let tp=0,calls=0,truth=0,known=0
          for(const w of spans){
            for(const row of w[level]){
              const pos=2+4*i+2*delay
              assert.ok(row[1]<=row[0]&&row[0]<=w.count&&w.count<=300)
              assert.ok(row[pos+1]<=row[0]&&row[pos+1]<=row[pos]&&row[pos]<=w.count)
              tp+=row[pos+1];calls+=row[pos];truth+=row[0];known+=row[1]
              if(!delay)lines++
            }
          }
          assert.deepEqual([a.tp,a.pred,a.ref],[tp,calls,truth])
          if(key!=='desk')assert.equal(known,a.ready)
          assert.ok(a.byOne<=a.byThree&&a.byThree<=a.episodes&&a.episodes<=y.sampled)
        }
      }
    }
  }
  assert.equal(summary.files['block-windows.csv'],lines)
  const mid=b.live.seen.kinds.mid
  assert.deepEqual([p.seconds,b.live.seen.ready],[118255,68644])
  assert.deepEqual([mid.methods.desk.now.tp,mid.methods.desk.now.pred,mid.methods.desk.now.ref],[902,1103,24846])
  assert.deepEqual([mid.methods.players.now.tp,mid.methods.players.now.pred,mid.methods.players.now.ref],[18585,23350,24846])
  assert.deepEqual([mid.methods.players.hold.tp,mid.methods.players.hold.pred],[16053,19074])
  for(const [scope,s]of Object.entries(b.choices)){
    for(const [condition,y] of Object.entries(s)){
      const rows=b.games.flatMap(g=>g.teams.map(t=>t.sample[scope][condition]))
      const counts=rows.reduce((a,r)=>a.map((x,i)=>x+r[i]),[0,0,0,0])
      assert.deepEqual(y.counts,counts)
      assert.equal(counts.reduce((s,n)=>s+n),y.n)
    }
    for(const [arm,r] of Object.entries(b.tests[scope])){
      for(const trial of Object.values(r.points)){
        assert.equal(s.source.n,trial.n+trial.held)
        assert.equal(s[arm+'Ready'].n,trial.n)
        const levels=['other','low','mid','high']
        for(const [i,kind] of levels.entries()){
          const cls=trial.results[kind]
          assert.equal(trial.matrix[i][i],cls.all.tp)
          assert.equal(trial.matrix[i].reduce((x,y)=>x+y),cls.comparable.ref)
          assert.equal(trial.matrix.reduce((x,y)=>x+y[i],0),cls.all.pred)
          assert.equal(cls.all.ref,cls.comparable.ref+cls.held)
          assert.equal(cls.all.ref,s.source.counts[i])
        }
      }
    }
  }
})

test('missing players, known passers and World Cup comparisons keep distinct populations',()=>{
  const b=summary.football.blocks
  const a=b.limits.league.rows
  assert.equal(a.length,6)
  assert.deepEqual(a.filter(q=>q.scope==='pass').map(q=>[q.players,q.n,q.n-q.sameClass]),
     [[8,2319,642],[9,2652,378],[10,2912,0]])
  for(const [k,z] of Object.entries(b.limits)){
    for(const r of z.rows){
      assert.equal(r.n,r.points*(r.choice==='every'?(r.players===8?45:10):1))
      assert.equal(r.n-r.sameClass,r.appears+r.lost+r.changes)
      assert.equal(r.positive+r.appears-r.lost,r.reducedPositive)
      assert.ok(r.fixedZone<=r.sameZone&&r.fixedOther<=r.sameClass&&r.stableZoneChanges<=r.n-r.sameClass)
      assert.equal(r.draws,2000)
      assert.ok(r.low<=r.high&&r.low>=0&&r.high<=1)
    }
    if(k==='league')continue
    assert.equal(z.rows.length,10)
    assert.ok(z.rows.every(r=>r.points===z.eligible[2]))
    const w=b.world[k]
    assert.equal(w.block,z.eligible.reduce((a,n)=>a+n))
    assert.equal(w.different,z.changes.length)
    for(const r of z.changes){
      assert.ok(r.actor<r.sixth&&r.sixth<=r.ball&&r.span<=32)
      assert.deepEqual([r.carrierCount,r.ballCount],[5,6])
    }
    for(const [name,row]of Object.entries(w.summary)){
      const original=summary.football.cup[k].phases.views[name]
      assert.deepEqual(row.tightCarrier.order,original[name+'Joint'].order)
      assert.deepEqual(row.position.order,original[name+'Shape'].order)
      for(const q of Object.values(row)){
        const r=q.order
        assert.equal(r.same+r.lost+r.tie,r.n)
        assert.equal(r.n+r.officialTie+r.missing+r.unpaired,64)
      }
    }
  }
  const mid=b.world[2023].summary.mid
  assert.deepEqual([mid.shape.order.same,mid.tightCarrier.order.same,mid.shape.order.n],[23,29,62])
})



test('defensive block review switches clocks, adverse conditions, match windows and external validation',async()=>{
  await flip('football?tab=blocks')
  const area=()=>$('#blocks-body')
  const page=name=>{$('[data-blocks="'+name+'"]').click();check()}
  const control=(key,value)=>change('#blocks-'+key,value)
  assert.equal($('#blocks-method').value,'desk')
  assert.equal($('#blocks-level').value,'mid')
  assert.ok($('#speed').hidden)
  assert.match(area().textContent,/902 \/ 24,846/)
  control('method','players')
  assert.match(area().textContent,/18,585 \/ 23,350/)
  control('delay','hold')
  assert.match(area().textContent,/16,053 \/ 19,074/)
  control('method','desk')
  control('level','high')
  assert.equal($('#blocks-method').value,'players')
  assert.equal($$('#blocks-method option').length,2)
  assert.match(area().textContent,/전방 압박/)
  const chart=summary.football.blocks
  for(const s of ['all','seen']){
    control('source',s)
    for(const h of ['low','high','mid']){
      control('level',h)
      assert.equal($$('#blocks-body table')[0].tBodies[0].rows.length,h==='high'?6:9)
    }
  }
  page('windows')
  for(const g of chart.games){
    control('game',g.key)
    for(const team of ['H','A']){
      control('team',team)
      const view=g.windows.seen
      assert.equal($$('.blocks-plot g').length,view.length)
      assert.equal($$('.blocks-plot rect').length,3*view.length)
      const amount=view.reduce((n,w)=>n+w.mid[team==='H'?0:1][13],0)
      assert.equal($$('#blocks-body .metric dd')[0].textContent,amount.toLocaleString('ko-KR'))
      assert.equal($$('#blocks-body table')[0].tBodies[0].rows.length,view.length)
    }
  }
  page('bias')
  const anchor=$('#blocks-body a.action').hash.slice(1)
  await flip(anchor)
  const game=new URLSearchParams(anchor.split('?')[1]).get('game')
  assert.equal($('#blocks-game').value,game)
  page('limits')
  assert.equal($('#blocks-study').value,'league')
  assert.match(area().textContent,/642 \/ 2,319/)
  control('clock','time')
  assert.match(area().textContent,/19,655 \/ 90,617/)
  control('count','9')
  assert.match(area().textContent,/13,014 \/ 98,543/)
  control('study','2022')
  assert.equal($('#blocks-clock'),null)
  assert.match(area().textContent,/8,354 \/ 114,780/)
  control('study','2023')
  control('count','8')
  assert.match(area().textContent,/34,316 \/ 214,875/)
  assert.equal($$('#blocks-body table')[0].tBodies[0].rows.length,5)
  assert.equal($$('#blocks-body a').length,2)
  for(const [k,v] of [['shape',5],['profiles',7],['world',8]]){
    page(k)
    for(const level of ['low','mid','high']){
      control('level',level)
      assert.equal($$('#blocks-body table')[0].tBodies[0].rows.length,v)
    }
    if(k==='profiles'){
      for(const opt of $$('#blocks-profile option'))control('profile',opt.value)
      control('ref','sample')
      assert.equal($$('#blocks-body table')[1].tBodies[0].rows.length,40)
    }
  }
  await flip('football?tab=blocks&view=world&level=mid&year=2023')
  assert.match(area().textContent,/23 \/ 62/)
  assert.match(area().textContent,/29 \/ 62/)
  control('year','2022')
  assert.match(area().textContent,/28,218/)
  await flip('football?tab=blocks&game=__proto__&level=constructor&method=__proto__&view=windows&team=toString&delay=x')
  assert.equal($('#blocks-game').value,chart.games[0].key)
  assert.equal($('#blocks-level').value,'mid')
  assert.equal($('#blocks-delay').value,'now')
  assert.equal($('#blocks-team').value,'H')
  assert.equal($('#blocks-method').value,'desk')
  await flip('football?tab=blocks&view=%3Cscript%3E&source=1')
  assert.equal($('[data-blocks][aria-pressed="true"]').dataset.blocks,'live')
  assert.equal($('#blocks-source').value,'seen')
  assert.equal($('#blocks-body script'),null)
})


test('release without opponent identities and later test points remains outside pitch scores',{skip:focused},async()=>{
  const d=summary.structure
  assert.ok(d)
  assert.equal(summary.files['structure.csv'],3)
  assert.equal(d.Train.files,10756)
  assert.equal(d.Validation.files,2304)
  assert.equal(d.Test.files,2304)
  for(const [k,o] of Object.entries(d)){
    assert.equal(o.ticks,o.files*(k==='Test'?1:100))
    assert.equal(o.steps,o.ticks-o.files)
    assert.equal(o.points,o.ticks*12)
    assert.equal(o.playerOutside+o.ballOutside,o.outside)
    assert.ok(o.starts<=o.patterns&&o.patterns<=o.files)
    assert.equal(o.columns,k==='Test'?24:35)
    assert.equal(o.sharedStarts,k==='Train'?0:1)
  }
  assert.equal(d.Test.steps,0)
  await flip('methods?find=structure')
  assert.match(main(),/검증에서 제외한 좌표 자료/)
  assert.equal($$('div[aria-label="TacSIm 공개 파일 구성"] tbody tr').length,3)
})


test('virtual field clocks and every suppressed sample partition reconcile',()=>{
  const d=summary.football.replay
  assert.ok(d)
  const files={'playback-clock':40,'playback-positions':1680,'playback-steps':280,'playback-pairs':800,
    'playback-proximity':420,'playback-example':800,'follow-clocks':120,'follow-targets':240,'playback-changes':32,
    'playback-source-flags':692,'playback-outliers':2240,'playback-states':1400,'playback-heights':700,'playback-tail':599}
  for(const [tag,n] of Object.entries(files))assert.equal(summary.files[tag+'.csv'],n)
  assert.equal(Object.keys(d.teams).length,8)
  assert.equal(Object.keys(d.series).length,10)
  assert.equal(d.followChecks,288)
  assert.equal(d.cases.length,16)
  assert.equal(d.tails.length,599)
  assert.deepEqual([d.status.n,d.status.active,d.status.unknown,d.status.high],[1002644,553105,0,91283])
  for(const [key,r] of Object.entries(d.series)){
    assert.equal(r['5'].clock.common,r['10'].clock.between)
    assert.equal(r['10'].clock.common,r['10'].clock.between)
    assert.equal(r['5'].clock.missed,0)
    for(const [hz,q] of Object.entries(r)){
      assert.equal(q.clock.frames,q.clock.input+q.clock.between)
      assert.equal(q.clock.rejected*2,q.clock.missed)
      assert.equal(q.clock.probes,q.periods*33)
      for(const kind of ['ball','person']){
        const report=q.placement[kind].common
        assert.equal(report.review.reference,r['5'].placement[kind].common.review.reference)
        if(hz==='5')assert.deepEqual(report.linear,report.fixed)
        assert.equal(q.shifts[kind].shifts,['stop','start','end','live','unknown'].reduce((t,k)=>t+q.shifts[kind][k],0))
        for(const method of d.arms){
          const a=report[method]
          const steps=q.activity[kind][method]
          const zones=Object.values(q.outer[kind].common[method])
          const states=Object.values(q.states[kind][method])
          assert.equal(a.covered,a.at200+a.beyond)
          assert.equal(a.shown,a.covered+a.untracked+a.outsideInput)
          assert.ok(steps.frozen<=steps.movingBoth && steps.movingBoth<=steps.moving)
          for(const k of ['reference','covered','sumMM','at25','at100']){
            assert.ok(Math.abs(zones[0][k]+zones[1][k]-a[k])<.001)
            assert.ok(Math.abs(states.reduce((t,z)=>t+z[k],0)-a[k])<.001)
          }
          assert.equal(zones[0].over10+zones[1].over10,states.reduce((t,z)=>t+z.over10,0))
          for(const z of states)assert.equal(z.over10,z.around+z.boundary+z.missing+z.other)
          if(key==='M3')assert.equal(q.states[kind][method].unknown.reference,a.reference)
          if(key==='dfl')assert.equal(q.states[kind][method].unknown.reference,0)
        }
      }
      for(const k of d.arms){
        const g=q.nearby.common[k]
        const heights=Object.values(q.height[k])
        for(const f of ['tp','ref','pred','other','n'])assert.equal(g[f],heights.reduce((t,z)=>t+z[f],0))
        assert.equal(g.n,q.clock.common)
        assert.equal(g.pred,g.tp+g.extra+g.other)
        assert.equal(g.ref,g.tp+g.held+g.other)
      }
      const bound=hz==='5'?440:360
      assert.deepEqual(Object.values(q.follow).map(r=>r.clock.waitMS),[0,160,320,bound,bound+80,640])
      for(const g of Object.values(q.follow)){
        assert.equal(g.clock.ticks,q.clock.frames-41*q.periods)
        assert.equal(g.clock.intervals,g.clock.ticks-q.periods)
        assert.equal(g.clock.short,g.clock.phases[0])
        if(g.clock.waitMS>=bound)assert.ok(g.clock.phases.every(v=>v===0))
        for(const x of [g.ball,g.person]){
          assert.ok(x.shared<=Math.min(x.present,x.observed))
          if(g.clock.waitMS===0)assert.equal(x.matchedTarget,x.matchedWall)
        }
      }
    }
  }
  const a=d.series.all['10'],b=d.series.all['5']
  assert.deepEqual([a.clock.frames,a.clock.input,b.clock.input,a.clock.border,a.clock.rejected,a.verified],[1146405,458570,229292,229273,83573,1371])
  assert.deepEqual([a.shifts.person.shifts,a.shifts.person.close,a.shifts.ball.shifts,a.shifts.ball.start],[504,190,188,150])
  assert.deepEqual([a.height.review.high.original,a.height.review.high.correct,a.height.review.low.original,a.height.review.low.correct],[13983,7032,153315,145042])
  assert.deepEqual([a.outer.ball.common.review.around.over10,a.outer.ball.common.review.other.over10,a.states.ball.review.restart.over10],[57,71,123])
  const h=d.tails.filter(x=>x.hz==='10'&&x.kind==='ball')
  assert.equal(h.length,128)
  assert.equal(h.filter(x=>x.state==='restart'&&x.setting==='boundary').length,71)
  assert.ok(a.follow.latest.ball.freezeRate>.87 && a.follow.bound.ball.freezeRate<.001)
  assert.ok(a.follow.bound.ball.matchedTarget<.02 && a.follow.bound.ball.matchedWall>2)
  for(const g of d.cases){
    for(const hz of ['5','10']){
      const win=g.windows[hz]
      assert.equal(win.length,25)
      assert.equal(win[12].observed,false)
      for(const [i,t] of win.entries()){
        assert.equal(t.tick,i-12)
        assert.equal(t.errors.length,7)
        if(!t.inside)assert.ok(t.errors.every(v=>v===null))
      }
    }
  }
})


test('virtual field playback exposes all time controls, original evidence and missing states',async()=>{
  await flip('football?tab=playback')
  const tab=k=>{$('[data-virtual="'+k+'"]').click();check()}
  const choose=(name,n)=>change('#virtual-'+name,n)
  const text=()=>$('#virtual-body').textContent
  const metrics=()=>$$('#virtual-body .metric dd').map(z=>z.textContent)
  assert.equal($$('[data-virtual]').length,9)
  assert.ok($('#speed').hidden)
  assert.equal(metrics()[0],'3.09cm')
  for(const game of Object.keys(summary.football.replay.series)){
    choose('game',game)
    for(const hz of ['5','10']){
      choose('hz',hz)
      for(const kind of ['person','ball']){
        choose('kind',kind)
        assert.equal($$('#virtual-body table')[0].tBodies[0].rows.length,7)
        assert.equal(metrics().length,4)
      }
    }
  }
  choose('game','all')
  for(const key of ['input','fast','turn','quiet','between','common'])choose('scope',key)
  tab('activity')
  for(const k of summary.football.replay.arms)choose('method',k)
  tab('clock')
  assert.deepEqual(metrics().slice(0,3),['229,273','83,573','98,294'])
  assert.match(text(),/95,031/)
  choose('hz','5')
  assert.deepEqual(metrics(),['1','0','0','0'])
  assert.equal(summary.football.replay.series.M3['5'].clock.border,1)
  tab('follow')
  assert.equal(metrics()[0],'440ms')
  choose('hz','10')
  assert.equal(metrics()[0],'360ms')
  assert.match(text(),/2\.071m|207\.07cm/)
  choose('wait','latest')
  assert.equal(metrics()[1],metrics()[2])
  choose('wait','extra')
  assert.equal(metrics()[0],'440ms')
  tab('proximity')
  choose('method','review')
  assert.equal($$('#virtual-scope option').length,3)
  tab('height')
  assert.equal(metrics()[2],'50.29%')
  choose('level','low')
  assert.equal(metrics()[2],'94.60%')
  choose('game','M3')
  assert.equal(metrics()[2],'—')
  choose('game','all')
  tab('source')
  assert.deepEqual(metrics(),['188','52.29m','150','1,371'])
  choose('kind','person')
  assert.deepEqual(metrics(),['504','45.75m','190','1,371'])
  choose('scope','turn')
  assert.equal($$('#virtual-scope option').length,4)
  tab('status')
  choose('kind','ball')
  assert.equal(metrics()[0],'128')
  choose('state','restart')
  assert.deepEqual(metrics(),['123','2.026m','52','71'])
  choose('game','M3')
  assert.equal(metrics()[0],'0')
  assert.match(text(),/조건에 맞는 기록이 없습니다/)
  await flip('football?tab=playback&view=example&game=J03WR9&half=2&tick=9')
  assert.equal($('#virtual-tick').value,'9')
  assert.equal($$('[data-virtual-index]').length,25)
  for(let i=-12;i<=12;i++){
    change('#virtual-tick',i,'input')
    assert.equal($('#virtual-prev').disabled,i===-12)
    assert.equal($('#virtual-next').disabled,i===12)
    assert.equal(Number($('#virtual-marker').getAttribute('x')),308+23*i)
  }
  $('#virtual-prev').click()
  assert.equal($('#virtual-tick').value,'11')
  $('#virtual-center').click()
  assert.deepEqual(metrics().slice(0,3),['0ms','제외','있음'])
  for(const w of summary.football.replay.cases){
    choose('game',w.key)
    choose('half',w.half)
    for(const hz of ['5','10']){
      choose('hz',hz)
      const truth=w.windows[hz][12].errors[summary.football.replay.arms.indexOf('review')]
      assert.equal(metrics()[3],(Math.hypot(...truth)/10).toLocaleString('ko-KR',{maximumFractionDigits:2,minimumFractionDigits:2})+'cm')
    }
  }
  await flip('football?tab=playback&view=proximity&scope=turn')
  assert.equal($('#virtual-scope').value,'common')
  await flip('football?tab=playback&view=example&game=all&tick=400&half=9')
  assert.equal($('#virtual-half').value,'1')
  assert.equal($('#virtual-tick').value,'0')
  await flip('football?tab=playback&method=toString&game=__proto__&hz=constructor&kind=%3Cscript%3E&view=constructor')
  assert.equal($('#virtual-body script'),null)
  assert.equal($('#virtual-game').value,'all')
  assert.equal($('#virtual-method').value,'review')
  assert.equal($('#virtual-kind').value,'ball')
})


test('recorded responses preserve period and multi-label denominators and all four policies',()=>{
  const d=summary.football.graph
  const all=d.parts.all
  assert.deepEqual([d.fixtures.length,all.time.raw,all.time.included,all.time.windows,all.time.events],[64,4249,4138,4070,3840])
  assert.deepEqual([all.shootout.kicks,all.shootout.joint,all.shootout.converted],[41,41,26])
  assert.equal(d.wrong.length,1)
  assert.deepEqual(d.wrong[0].teams,['Canada','Morocco'])
  assert.deepEqual(Object.values(d.parts).map(q=>q.games),[64,51,6,7])
  assert.equal(all.pairs.pos_retrieved_success.selfPair,28)
  assert.equal(all.pairs.pos_retrieved_success.source,392)
  for(const [key,group] of Object.entries(d.parts)){
    const t=group.time
    assert.equal(t.samples-t.multiple-t.conflicts,t.remaining)
    const f=d.fixtures.filter(q=>key==='all'||key===q.split)
    for(const k of ['raw','samples','conflicts','events','windows','insideNow'])assert.equal(f.reduce((a,z)=>a+z[k],0),t[k])
    for(const scope of ['regular','throughExtra'])for(const q of Object.values(group[scope])){
      for(const a of Object.values(q.tests)){
        assert.equal(a.source,a.matched+a.ambiguous+a.unanswered+a.excluded)
        assert.equal(a.reference,a.matched+a.absent+a.multiple)
      }
      assert.equal(q.n,q.counts.alignedWindow)
      assert.ok(q.n<=q.tests.main.matched)
      assert.ok(q.picture.teams<=q.picture.any)
      for(const c of [q.contact,q.space]){
        for(const v of Object.values(c.joint))assert.equal(v.n,c.joint['0'].n)
        for(const v of Object.values(c.all))assert.ok(v.n<=q.n)
      }
      assert.equal(q.space.all['0'].n,q.contact.all['0'].n)
      for(const [k,row] of Object.entries(q.board)){
        const u=q.choices[k]
        assert.equal(u.ready+u.other+u.ambiguous+u.ball,q.n)
        for(const h of Object.values(row))for(const m of Object.values(h)){
          assert.equal(m.both+m.refOnly+m.otherOnly+m.neither,q.n)
          assert.equal(m.both,m.bothAdjust+m.bothMet+m.refMet+m.otherMet)
          assert.equal(m.same,m.bothMet+m.bothAdjust)
          assert.equal(m.both,m.alwaysAdjust+m.alwaysMet)
        }
      }
      for(const m of Object.values(q.direction)){
        assert.equal(m.n,m.better+m.worse+m.unchanged)
        assert.equal(m.n,q.space.all['0'].n)
        assert.equal(m.selectionChange+m.pressChange+m.supportChange,0)
      }
    }
  }
  const corner=all.regular.corner,shot=all.regular.shot,press=shot.board.strict.ref.press
  assert.deepEqual([corner.n,corner.space.joint['0'].n,corner.contact.joint['0'].near],[529,301,221])
  assert.deepEqual([press.total,press.both,press.same,press.bothMet],[510,464,335,156])
  assert.deepEqual([shot.direction.original.far,shot.direction.first.far,shot.direction.first.ref],[84,0,4779])
  assert.equal(all.throughExtra.shot.direction.first.far,10)
  assert.deepEqual([all.directions.games,all.directions.reversed,all.directions.short],[12,24,1])
  const e=d.extra.extra.actions.shot
  assert.deepEqual([e.n,e.same.checks.ownNear,e.same.checks.closestNumber,e.same.options.base.responded,e.swap.options.base.responded],[13,10,12,58,97])
  const x=d.axis.groups.external
  assert.deepEqual([x.matches,x.linked,x.totals.actor,x.totals.raw2,x.totals.trained2],[297,290,954146,900839,914313])
  for(const entry of Object.values(d.axis.groups)){
    for(const tag of ['actor','events','rival','nonposs2','trained1','raw5','won2','turn2']){
      assert.equal(entry.variants.reduce((a,b)=>a+b[tag],0),entry.totals[tag])
    }
  }
  for(const [name,n] of Object.entries({'graph-clocks':4,'graph-pairs':12,'graph-agreement':240,'graph-teams':40,'graph-facing':160,
   'graph-sides':30,'graph-orientations':150,'axis-groups':32,'graph-fixtures':64,'graph-time':640,'graph-plans':640,
   'graph-choices':160,'graph-centres':50,'graph-overlap':400}))assert.equal(summary.files[name+'.csv'],n)
})

test('recorded responses show decisions, event timing and post-hoc coordinate checks separately',async()=>{
  await flip('football?tab=graph')
  const body=()=>$('#graph-body').textContent
  const set=(name,v)=>change('#graph-'+name,v)
  const view=k=>{$('[data-graph="'+k+'"]').click();check()}
  assert.equal($$('[data-graph]').length,8)
  assert.ok($('#speed').hidden)
  assert.match(body(),/335 \/ 464/)
  set('kind','foul_explicit')
  assert.match(body(),/4 \/ 7/)
  set('angle','rotated')
  assert.match(body(),/183 \/ 273/)
  for(const v of ['team','recorded','loose','strict'])set('mode',v)
  set('rule','support')
  set('split','val')
  set('scope','throughExtra')
  set('kind','penalty')
  view('position')
  assert.match(body(),/2m/)
  await flip('football?tab=graph&view=ball&kind=corner')
  assert.match(body(),/7\.52m/)
  assert.equal($$('#graph-body svg').length,1)
  for(let n=0;n<7;n++){
    $('[data-graph-tick="'+n+'"]').click()
    check()
    assert.equal($$('[data-graph-tick][aria-pressed="true"]').length,1)
  }
  $('[data-graph-tick="1"]').click()
  assert.equal($$('#graph-body dd')[2].textContent,'2.26m')
  set('pool','all')
  view('events')
  assert.ok($('#graph-body a[href*="theguardian.com"]'))
  view('facing')
  set('kind','shot')
  assert.match(body(),/84 → 0/)
  set('scope','throughExtra')
  assert.match(body(),/84 → 10/)
  view('extra')
  assert.match(body(),/58 → 97/)
  for(const v of ['sameGames','regular','extra'])set('period',v)
  view('games')
  assert.equal($$('#graph-body table')[2].tBodies[0].rows.length,64)
  set('split','test')
  assert.equal($$('#graph-body table')[2].tBodies[0].rows.length,7)
  view('axes')
  assert.match(body(),/914,313 \/ 954,146/)
  set('radius','5')
  for(const setKey of ['all','cup22','cup23','external'])set('set',setKey)
  await flip('football?tab=graph&view=constructor&kind=toString&mode=__proto__&angle=%3Cscript%3E&rule=none')
  assert.equal($('#graph-kind').value,'shot')
  assert.equal($('#graph-mode').value,'strict')
  assert.equal($('#graph-angle').value,'ref')
  assert.equal($('#graph-body script'),null)
})

test('set pieces preserve location controls, denominator gaps and time partitions',()=>{
  const {corners,wall}=summary.football.pieces
  for(const [year,q] of Object.entries(corners)){
    const d=q.spatial.end.side
    assert.deepEqual([q.counts.total.same,q.fixtures.length],[127,128])
    assert.deepEqual([q.first.total,q.first.located,q.first.contact,d.same.hits,d.later.hits],
       year==='2022'?[572,540,543,282,57]:[602,527,530,290,63])
    for(const arm of ['end','next'])for(const type of ['side','team'])for(const condition of ['same','opposite','later']){
      const stats=q.spatial[arm][type][condition]
      assert.equal(stats.more+stats.same+stats.less,64)
      for(const k of ['total','target','available','located','supplied','hits','hit1','hit2','hit5','hit10']){
        assert.equal(stats[k],q.fixtures.reduce((v,e)=>v+e.test[arm+'_'+type+'_'+condition][k],0))
      }
      assert.ok(stats.hit1<=stats.hit2&&stats.hit2<=stats.hit5&&stats.hit5<=stats.hit10)
      assert.ok(stats.hits<=q.spatial[arm].side[condition].hits)
    }
    for(const e of q.fixtures){
      assert.notEqual(e.game,e.nextGame)
      assert.ok(q.fixtures.find(x=>x.game===e.nextGame&&x.code===e.code))
    }
  }
  const direct=wall.windows.filter(x=>x.kind==='direct'&&!x.offset)
  assert.deepEqual(direct.map(x=>[x.yes,x.shown,x.n]),[[3,3,45],[3,15,45],[7,28,45],[28,32,45]])
  assert.deepEqual(wall.windows.filter(x=>x.kind==='open'&&!x.offset).map(x=>x.shown),[6,6,6,41])
  for(const z of wall.windows){
    assert.equal(z.shown,z.yes+z.inherited)
    for(const k of ['views','shot'])for(const suffix of ['','Shown'])
      assert.equal(['Many','Few','Unknown'].reduce((a,b)=>a+z[k+b+suffix],0),suffix?z.shown:z.n)
  }
  assert.deepEqual(wall.spans.filter(x=>x.status==='all').map(x=>[x.ticks,x.shown,x.near,x.shifted]),
                   [[401061,311,0,36],[401061,634,0,53],[401061,1252,55,77]])
  assert.equal(wall.checks.alternate,0)
  assert.equal(wall.checks.changed,1)
  for(const [name,n]of Object.entries({'corner-counts':34,'corner-matches':256,'corner-checks':3072,'corner-locations':24,
    'wall-cup':80,'wall-clock':12,'wall-moments':165,'wall-games':21,'wall-checks':1}))
    assert.equal(summary.files[name+'.csv'],n)
})

test('set pieces show both official references, distance choices and live persistence',async()=>{
  await flip('football?tab=pieces')
  const body=()=>$('#piece-body').textContent
  const metrics=()=>$$('#piece-body dd').map(x=>x.textContent)
  const set=(k,v)=>change('#piece-'+k,v)
  const view=v=>{$('[data-pieces="'+v+'"]').click();check()}
  assert.equal($$('[data-pieces]').length,6)
  assert.ok($('#speed').hidden)
  assert.deepEqual(metrics(),['530 / 602','602 / 603','290','63'])
  set('range','1')
  assert.equal(metrics()[2],'132')
  set('requirement','team')
  set('pos','next')
  set('year','2022')
  view('records')
  assert.deepEqual(metrics().slice(0,3),['572','571','127 / 128'])
  set('metric','short')
  assert.equal(metrics()[0],'106')
  view('match')
  assert.match(body(),/세네갈/)
  assert.ok($('#piece-body a[href*="lequipe.fr"]'))
  for(const year of [2023,2022]){
    set('year',year)
    if(year===2023){
      assert.match(body(),/콜롬비아/)
      assert.ok($('#piece-body a[href*="thefishy.co.uk"]'))
    }
    for(const m of summary.football.cup[year].fixtures){
      set('match',m.game)
      const expected=summary.football.pieces.corners[year].fixtures.filter(x=>x.game===m.game)
      const links=$$('#piece-body table a[href*="#page="]')
      assert.deepEqual(links.map(x=>x.href),expected.map(x=>m.url+'#page='+x.number))
    }
  }
  view('wall')
  assert.deepEqual(metrics(),['28 / 45','7','21','27 / 38'])
  for(const n of [4,0,2,1,3]){
    $('[data-p-time="'+n+'"]').click()
    check()
    assert.equal($$('[data-p-time][aria-pressed="true"]').length,1)
  }
  set('method','placed')
  set('kind','open')
  assert.equal(metrics()[0],'41 / 448')
  assert.match(body(),/공을 고정/)
  set('method','strict')
  view('duration')
  assert.equal($('#piece-mode').value,'strict')
  set('mode','wide')
  assert.equal(metrics()[0],'125.2초')
  set('status','active')
  assert.equal(metrics()[0],'19.6초')
  view('league')
  assert.deepEqual(metrics(),['1 / 4','1 / 4','1 / 164','1 / 155'])
  await flip('football?tab=pieces&view=match&match=65&year=__proto__')
  assert.equal($('#piece-match').value,'56')
  await flip('football?tab=pieces&view=toString&range=%3Cscript%3E&pos=constructor')
  assert.equal($('#piece-range').value,'2')
  assert.equal($('#piece-pos').value,'end')
})


test('corner anticipation keeps match partitions separate while changing probabilities and alerts',async()=>{
 const d=summary.football.restarts.corners
 assert.deepEqual(d.offsets,[-2000,-1000,-500,0,500,1000,2000])
 for(const [subset,groups]of Object.entries(d.estimates))for(const [kind,timeline]of Object.entries(groups)){
   const counts=Object.values(timeline)
   assert.equal(counts.length,7)
   assert.equal(new Set(counts.map(r=>r.positives)).size,1)
   for(const r of counts){
     if(subset==='teams')assert.equal(r.common,0)
     for(const [name,t]of Object.entries(r.comparisons)){
       const parts=[t.bands,t.context]
       for(const g of parts){
          for(const [k,n]of Object.entries({n:t.n,truth:r.positives,tp:t.alerts.tp,calls:t.alerts.pred}))
             assert.equal(g.reduce((v,b)=>v+b[k],0),n)
          assert.ok(Math.abs(g.reduce((v,b)=>v+(b.loss||0)*b.n,0)/r.n-t.loss)<1.1e-7)
       }
       assert.equal(t.more+t.equal+t.less,r.games)
       assert.ok(Math.abs(t.loss+t.gain-r.comparisons.constant.loss)<1.1e-7)
       if(name==='constant'&&t.pairs)assert.equal(t.local,0.5)
       if(kind==='short'&&subset==='teams')assert.equal(r.positives,65)
     }
   }
 }
 await flip('football?tab=restart')
 const cards=()=>$$('#rs-result dd').map(r=>r.textContent)
 const choose=(k,v)=>change('#rs-'+k,v)
 const view=k=>{$('[data-rs="'+k+'"]').click();check()}
 assert.ok($('#speed').hidden)
 assert.equal($$('[data-rs]').length,focused?6:7)
 assert.deepEqual(cards(),['54 / 107','54 / 65','0.0684','0.901'])
 choose('level','half')
 assert.deepEqual(cards().slice(0,2),['30 / 44','30 / 65'])
 choose('level','alerts')
 choose('goal','shot')
 assert.deepEqual(cards().slice(0,2),['33 / 102','33 / 152'])
 choose('cup','dfl')
 assert.equal(cards()[0],'5 / 10')
 for(const k of ['forecast','confidence']){
   view(k)
   for(const ms of d.offsets){
     $('[data-rs-time="'+ms+'"]').click()
     assert.equal($$('[data-rs-time][aria-pressed="true"]').length,1)
     for(const arm of ['constant','placement','movement','full'])choose('inputs',arm)
   }
   for(const item of Object.keys(d.estimates)){
     choose('cup',item)
     choose('goal','short')
     choose('goal','shot')
   }
 }
})

test('unprompted resumes reconcile the same calls and both physical and shifted clocks',async()=>{
 const d=summary.football.restarts
 assert.equal(d.windows.length,450)
 const priority=d.windows.filter(a=>a.label==='all')
 assert.equal(priority.length,60)
 for(const q of priority){
   const which=r=>['source','hz','mode','clock','window'].every(k=>q[k]===r[k])
   const g=d.games.filter(which)
   assert.equal(g.length,q.source==='dfl'?7:3)
   for(const layer of [g,d.windows.filter(r=>which(r)&&r!==q)]){
     for(const k of ['time','ref','team','actor','kind','both','calls','named','available','missing','held','absError','signedError']){
       assert.equal(q[k],layer.reduce((v,r)=>v+r[k],0))
     }
   }
   assert.equal(q.ref,q.source==='dfl'?659:247)
   assert.equal(q.available,q.clock==='linked'?655:q.ref)
   assert.ok(q.time>=q.actor&&q.time>=q.kind&&q.actor>=q.both&&q.kind>=q.both)
 }
 for(const e of d.events){
   assert.equal(e.gain-e.loss,e.new-e.old)
   assert.equal(e.new,e.positions.find(x=>x.label==='onset').hit5)
 }
 for(const e of d.taker){
   assert.equal(e.n,e.emitted+e.none)
   assert.equal(e.right,e.steady+e.gain)
   assert.equal(e.right+e.own+e.other,e.emitted)
 }
 for(const [name,count]of Object.entries({
   'restart-gaps':6,'restart-motion':10,'restart-shifts':40,'restart-observations':30,'restart-timebands':18,
   'restart-takers':858,'restart-volume':6,'restart-scan':450,'restart-games':324,
   'corner-probabilities':336,'corner-features':84,'corner-reliability':384}))
   assert.equal(summary.files[name+'.csv'],count)
 const cards=()=>$$('#rs-result dd').map(r=>r.textContent)
 const choose=(k,v)=>change('#rs-'+k,v)
 const view=k=>{$('[data-rs="'+k+'"]').click();check()}
 await flip('football?tab=restart&view=scan')
 assert.deepEqual(cards().slice(0,2),['461 / 659','346 / 700'])
 choose('comparison','linked')
 assert.deepEqual(cards().slice(0,2),['655 / 659','464 / 700'])
 choose('source','metrica')
 assert.equal($('#rs-comparison').value,'raw')
 assert.equal(cards()[1],'213 / 312')
 choose('comparison','earlier')
 assert.equal(cards()[0],'12 / 247')
 for(const m of ['named','all']){
   choose('signals',m)
   for(const rate of [25,10]){
     choose('hz',rate)
     for(const b of [5000,500,2000])choose('window',b)
   }
 }
 view('taker')
 assert.equal(cards()[0],'237 / 241')
 choose('source','dfl')
 assert.equal(cards()[0],'290 / 375')
 for(const k of d.delays){
    choose('delay',k)
    for(const a of ['base','wide','edge'])choose('arm',a)
 }
 choose('action','corner')
 view('timing')
 assert.deepEqual(cards(),['57 / 57','1.575초','6 / 57','55 / 57'])
 for(const e of d.events)choose('action',e.kind)
 view('taker')
 assert.equal($('#rs-action').value,'all')
 view('gaps')
 for(const c of d.coverage){
   choose('feed',c.mode)
   assert.equal(cards()[3],c.jump.toLocaleString('ko-KR')+'회')
 }
 await flip('football?tab=restart&view=scan&source=__proto__&signals=toString&window=0&hz=48')
 assert.equal($('#rs-source').value,'dfl')
 assert.equal($('#rs-signals').value,'all')
 assert.equal($('#rs-window').value,'2000')
 await flip('football?tab=restart&view=constructor&inputs=%3Cscript%3E&goal=unknown')
 assert.equal($('#rs-inputs').value,'movement')
 assert.equal($('#rs-result script'),null)
})

test('selected restart footage stays separate from full game clocks',{skip:focused},async()=>{
 const d=summary.restartVideo
 assert.equal(d.length,summary.files['restart-clips.csv'])
 const cases=[...new Set(d.map(r=>r.method))]
 if(!preview)assert.ok(cases.includes('detail'))
 for(const a of d.filter(x=>x.group==='all')){
   const g=d.filter(r=>r.method===a.method&&r.group!=='all'&&r.gate===a.gate&&r.label===a.label&&r.window===a.window)
   for(const k of ['n','time','kind','hit','joint','clock','signals','returned','wall','sham']){
     assert.equal(a[k],g.reduce((v,r)=>v+r[k],0))
   }
   if(a.label==='total')assert.deepEqual([a.n,a.sham],[49,48])
   if(a.label==='clear')assert.deepEqual([a.n,a.sham],[18,18])
 }
 await flip('football?tab=restart&view=film&movie=standard')
 const cards=()=>$$('#rs-result dd').map(r=>r.textContent)
 assert.deepEqual(cards(),['19 / 49','6 / 49','4 / 49','48 / 49'])
 change('#rs-movie','fallback')
 assert.deepEqual(cards(),['20 / 49','11 / 49','8 / 49','48 / 49'])
 for(const mode of cases){
   change('#rs-movie',mode)
   for(const part of ['train','valid','test','all']){
     change('#rs-subset',part)
     for(const k of ['scene','unbroken']){
       change('#rs-gate',k)
       for(const window of [500,2000,5000]){
         change('#rs-window',window)
         const q=d.find(e=>e.label==='total'&&e.group===part&&e.method===mode&&e.gate===k&&e.window===window)
         assert.equal(cards()[2],q.joint+' / '+q.n)
       }
     }
   }
 }
})


test('subject image identity and time controls', {skip:focused},async ()=>{
  const d=summary.subjects
  assert.deepEqual(['n','games','marked','walls','players','balls'].map(k=>d.counts[k]),[22816,399,253,265,266183,17819])
  assert.equal(summary.files['photo-mapping.csv'],d.links.length)
  assert.equal(summary.files['photo-film-clocks.csv'],36)
  assert.deepEqual(d.shifts.map(v=>[v.n,v.matched,v.best]),[[164,0,0],[164,14,1],[164,53,2],[164,113,2]])
  for (const [k,q]of Object.entries(d.scope)){
    const selected=d.links.filter(v=>v.part===k)
    assert.equal(q.same,selected.find(v=>v.origin===k).n)
    assert.equal(q.excluded,selected.filter(v=>v.origin!==k).reduce((a,r)=>a+r.n,0))
  }
  await flip('stadium?view=subjects&topic=sources')
  assert.equal($('#photo-topic').value,'sources')
  assert.deepEqual($$('#photo-result dd').map(x=>x.textContent),['22,816장','266,183','17,819','253장'])
  assert.match($('#photo-result').textContent,/5,143장/)
  assert.match($('#photo-result').textContent,/33,986장/)
  assert.equal($('#photo-settings').hidden,true)
  if(!preview)assert.ok(d.measurements.length)
})

test('single-photo actors, groups and transferred set-piece windows',{skip:focused||!summary.subjects?.measurements},async()=>{
 const d=summary.subjects
 const cards=()=>$$('#photo-result dd').map(x=>x.textContent)
 const go=(name,v)=>{change('#photo-'+name,v);check();assert.equal($('#photo-'+name).value,v)}
 for(const [file,rows]of Object.entries({'photo-detection':d.rows,'photo-per-game':d.byGame,
     'photo-people-ball':d.measurements,'photo-selection':d.training,'photo-paired':d.bounds,
     'photo-transfer-games':d.videoGames,'photo-transfer':d.video})){
   assert.equal(summary.files[file+'.csv'],rows.length)
 }
 for(const z of d.rows){
    assert.ok(z.tp<=z.first && z.first<=z.reachable && z.reachable<=z.photos && z.photos<=z.ref)
    assert.ok(z.tp<=z.noticed&&z.noticed<=z.pred&&z.tp<=z.low && z.high<=z.tp)
 }
 await flip('stadium?view=subjects&topic=people&part=test')
 assert.equal(cards()[0],'3,141')
 go('topic','ball')
 go('sample','wall/yes')
 go('topic','support')
 assert.equal(cards()[0],'31')
 for(const part of ['valid','train','test']){
   go('part',part)
   go('sample','source/actions')
   go('topic','people')
   const row=d.measurements.find(z=>z.dimension==='source'&&z.part===part&&z.group==='actions')
   assert.equal(cards()[0],row.images.toLocaleString('ko-KR'))
   go('sample','source/replays')
   go('topic','ball')
   go('sample','total/all')
 }
 for(const topic of ['wall','direct','corner']){
   go('topic',topic)
   assert.equal($('#photo-phase').value,topic==='wall'?'all':'actions')
   assert.equal(cards()[0],topic==='wall'?'3,141':'1,656')
   for(const p of ['valid','test']){
     go('part',p)
     for(const q of ['all','actions','replays']){
       go('phase',q)
       const expected=d.rows.find(r=>r.model==='pitch'&&r.part===p&&r.source===q&&r.kind===topic)
       assert.equal(cards()[1],expected.photos.toLocaleString('ko-KR'))
     }
   }
 }
 await flip('stadium?view=subjects&topic=transfer&task=wall&stage=raw&radius=0')
 assert.match($('#photo-result').textContent,/수비벽 위치 정답이 없습니다/)
 for(const task of ['wall','direct','corner']){
   go('task',task)
   for(const stage of ['stable','raw']){
     go('stage',stage)
     for(const win of [0,500,2000,5000]){
       go('radius',String(win))
       const group=task==='wall'?'direct':task
       const expected=d.video.find(r=>r.model==='pitch'&&r.stage===stage&&r.kind===task&&r.group===group&&r.window===win)
       assert.equal(cards()[2],expected.hit+' / '+expected.n)
       assert.equal(cards()[3],expected.late+' / '+expected.lateRef)
     }
   }
 }
 await flip('stadium?view=subjects&topic=constructor&sample=%3Cscript%3E&part=toString')
 assert.equal($('#photo-topic').value,'people')
 assert.equal($('#photo-sample').value,'total/all')
 assert.equal($('#photo-result script'),null)
})


test('delivery decisions keep every game separate across sampling, ranking and external labels',async()=>{
 const d=summary.football.delivery
 const fields=['ref','passHit','card','covered','single','tp','best','sole']
 assert.equal(d.games.length,26)
 assert.equal(d.games.reduce((a,r)=>a+r.passCount,0),17365)
 assert.equal(d.inputs.length,184)
 assert.equal(new Set(d.inputs.map(r=>[r.game,r.method,r.seen].join('/'))).size,184)
 assert.equal(d.inputs.reduce((a,r)=>a+r.prefix,0),d.checks.reduce((a,r)=>a+r.prefix,0))
 assert.equal(d.metrics.length,640)
 for(const r of d.metrics){
   for(let i=1;i<fields.length;i++)assert.ok(r[fields[i-1]]>=r[fields[i]])
   assert.equal(r.tp+r.wrongType+r.unknown+r.missing,r.qualified)
   assert.equal(r.qualified+r.context,r.eligible)
 }
 for(const r of d.labels){
   assert.equal(r.sole+r.shared,r.first)
   assert.equal(r.three+r.four,r.first)
 }
 for(const r of d.agreement){
   assert.equal(r.n,12450)
   assert.equal(r.common,r.both+r.provider+r.position+r.negative)
   assert.ok(r.both+r.position<=r.true&&r.both+r.provider<=r.ref)
 }
 for(const r of d.external){
   assert.equal(r.tp,r.both+r.provider+r.geoUnknown)
   if(r.history!=null)assert.ok(r.overlap<=Math.min(r.history,r.tp))
 }
 for(const r of d.changes.concat(d.alternative)){
   assert.ok(r.loss+r.gain+r.same<=r.ref)
   if(r.games===3)assert.equal(r.low,null)
   if(r.low!=null)assert.ok(r.low<=r.high&&r.valid<=10000)
 }
 for(const [k,v]of Object.entries(d)){
    if(k!=='cups')assert.equal(summary.files['delivery-'+k+'.csv'],v.length,k)
 }
 assert.equal(Object.keys(summary.files).filter(k=>k.startsWith('delivery-')).length,26)
 await flip('football?tab=delivery')
 const stats=()=>$$('#dl-result dd').map(x=>x.textContent)
 const pick=(k,v)=>change('#dl-'+k,v)
 const view=n=>{$('[data-dl="'+n+'"]').click();check()}
 assert.equal($$('[data-dl]').length,11)
 assert.ok($('#speed').hidden)
 assert.deepEqual(stats(),['159','9','8','8'])
 pick('kind','keeper')
 assert.deepEqual(stats(),['503','48','47','44'])
 for(const method of ['long','wide','first','native'])pick('method',method)
 for(const k of ['known','seen'])pick('direction',k)
 for(const k of ['later','1000','200','600'])pick('gate',k)
 view('tune')
 assert.deepEqual(stats(),['47','195','149','1'])
 for(const source of ['metrica','elastic','skill','seen'])pick('source',source)
 view('provider')
 pick('kind','escape')
 assert.deepEqual(stats().slice(0,3),['2,242','270','216'])
 pick('feed','skill')
 for (const level of ['top','only','eligible'])pick('level',level)
 pick('variant','alternate')
 for(const method of ['first','wide','long','native'])pick('method',method)
 for(const x of ['games','rank','points']){
   view(x)
   for(const source of ['elastic','metrica','skill'])pick('source',source)
   assert.equal(stats().length,4)
 }
})

test('delivery distance limitations keep measured passes, card gates and receiver trials independent',async()=>{
 const d=summary.football.delivery
 const observed=r=>r.sport==='skill'&&r.seen&&r.method==='long'
 const set=d.loss.find(r=>observed(r)&&r.basis==='primary'&&r.kind==='switch')
 assert.deepEqual([set.ref,set.points,set.owner,set.contact,set.motion,set.tp,set.far,set.slow,set.both],[20,19,12,5,5,0,1,0,5])
 const extra=d.path.find(r=>observed(r)&&r.choice==='cross'&&r.gate==='600')
 assert.deepEqual([extra.extra,extra.matchedExtra,extra.actorNew,extra.primaryNew],[30,14,13,5])
 const row=d.display.find(r=>observed(r)&&r.group==='primary')
 assert.deepEqual([row.n,row.interruption,row.unknown,row.far,row.overlap,row.accepted],[5,4,1,1,1,0])
 for(const g of d.display){
   assert.equal(g.n,['interruption','invalid','distance','hold','ball','stopped','position','support','unknown','context','accepted'].reduce((a,k)=>a+g[k],0))
 }
 for(const g of d.receiver){
   assert.equal(g.cards,g.unresolved+g.known)
   assert.equal(g.unresolved,g.noOpponent+g.outOfRange+g.outside)
   assert.ok(g.reversed<=g.nearer&&g.nearer<=g.filled&&g.filled<=g.outOfRange)
   if(!g.seen)assert.equal(g.reversed,0)
 }
 for(const t of d.observed){
   assert.equal(t.tp,t.prior+t.gain-t.loss)
   assert.equal(t.pred,t.old+t.new-t.removed)
   assert.ok(t.newLongMatches<=t.newMatches&&t.newMatches<=t.new)
   if(!t.minimum&&t.middle==='original')assert.equal(t.gain+t.loss+t.new+t.removed,0)
 }
 await flip('football?tab=delivery&view=miss&basis=primary')
 const stats=()=>$$('#dl-result dd').map(x=>x.textContent)
 const pick=(k,v)=>change('#dl-'+k,v)
 assert.deepEqual(stats(),['20','5','0','5'])
 $('[data-dl="curve"]').click()
 assert.deepEqual(stats(),['30','13','3','0 → 0'])
 for(const gate of ['200','later','1000','600'])pick('gate',gate)
 for(const b of ['actor','alternate','primary'])pick('basis',b)
 $('[data-dl="receiver"]').click();check()
 for(const item of ['1','11','0','9'])pick('minimum',item)
 for(const source of ['elastic','metrica','skill','seen']){
   pick('source',source)
   assert.equal(Boolean($('#dl-basis')),source==='skill'||source==='seen')
   for(const mode of ['native','long'])pick('motion',mode)
   for(const state of ['experimental','original'])pick('middle',state)
   for(const q of ['escape','switch'])pick('cue',q)
 }
 await flip('football?tab=delivery&view=__proto__&source=constructor&kind=%3Cscript%3E')
 assert.deepEqual(stats(),['159','9','8','8'])
})

test('delivery cup charts preserve two-ended controls, unpaired totals and both page references',async()=>{
 const cups=summary.football.delivery.cups
 assert.equal(cups.length,2)
 for(const a of cups){
   const x=a.source
   assert.equal(a.fixtures.length,128)
   assert.equal(x.charts,x.feet+x.hand+x.throw)
   assert.equal(x.records,x.feetS+x.handS+x.throwS+x.otherS)
   assert.equal(x.sameLines,128)
   assert.equal(a.checks.length,20)
   const p=a.checks.find(r=>r.mode==='paired'&&r.gate===5)
   assert.deepEqual([p.n,p.m,p.pairs,p.unique],a.year===2023?[3629,3609,2188,1229]:[4221,4181,2938,1890])
   for(const o of a.outcomes){
     assert.equal(o.n,o.strict?p.unique:p.pairs)
     assert.ok(o.both<=o.f&&o.both<=o.s&&o.f<=o.allF&&o.s<=o.allS)
     assert.ok(o.conservative<=o.matched)
   }
   for(const test of a.checks){
      assert.equal(test.n,x.charts)
      assert.equal(test.m,x.records)
      assert.ok(test.low<=test.high&&test.pairs>=test.unique)
   }
   for(let i=0;i<128;i+=2){
     const [left,right]=a.fixtures.slice(i,i+2)
     assert.equal(left.match,right.match)
     assert.equal(left.match,1+i/2)
     assert.equal(left.rival,right.team)
     assert.equal(left.team,right.rival)
     assert.equal(left.page+1,right.page)
   }
 }
 await flip('football?tab=delivery&view=cup&year=2023')
 const stats=()=>$$('#dl-result dd').map(n=>n.textContent)
 assert.deepEqual(stats(),['3,629','3,609','2,188','900'])
 change('#dl-year','2022')
 assert.deepEqual(stats(),['4,221','4,181','2,938','1,440'])
 for(const s of [1,0]){
   change('#dl-strict',s)
   for(const q of ['ok','throw','hand','direct','short','build'])change('#dl-metric',q)
 }
 await flip('football?tab=delivery&view=match&year=2023&match=64')
 assert.equal($('#dl-match').value,'64')
 for(const year of ['2022','2023']){
   change('#dl-year',year)
   for(const n of [1,22,44,64]){
     change('#dl-match',n)
     const a=summary.football.cup[year].fixtures.find(m=>m.game===n)
     const refs=cups.find(c=>String(c.year)===year).fixtures.filter(q=>q.match===n)
     assert.deepEqual($$('#dl-result a[href*="#page="]').map(x=>x.getAttribute('href')),refs.map(q=>a.url+'#page='+q.page))
   }
 }
 await flip('football?tab=delivery&view=match&year=constructor&match=0')
 assert.equal($('#dl-match').value,'1')
 assert.equal($('#dl-year').value,'2023')
})

test('TrackNet broadcast reconciles the two service clocks and the incomplete rallies',{skip:focused||preview&&!summary.broadcastTennis},async()=>{
 const d=summary.broadcastTennis,g=d.groups.all
 assert.equal(summary.files['tracknet-inputs.csv'],95)
 assert.equal(summary.files['tracknet-links.csv'],93)
 assert.equal(summary.files['tracknet-arcs.csv'],d.complete?1520:380)
 assert.deepEqual([g.refs.frames,g.refs.hitFrames,g.refs.hit,g.refs.bounceFrames,g.refs.bounce],[19835,548,520,535,527])
 assert.equal(g.refs.visible+g.refs.hidden+g.refs.outside,19835)
 assert.equal(g.ace.rallies.missing,274)
 assert.equal(g.ace.rallies.visible,17817)
 assert.equal(g.ace.rallies.visibleSame,17817)
 assert.equal(g.ace.shots.traces,517)
 const a=g.ace.align
 assert.deepEqual([a.shotClips,a.hitsMatched,a.matchedPose,a.matchedSpin],[92,513,470,504])
 assert.deepEqual([a.serveShortExact,a.serveFullExact,a.tossMatched,a.serveMarks],[7,95,5,100])
 assert.equal(a.otherMarks,a.otherFullExact)
 assert.equal(g.arcs.reference.scores['uniform-H'].tp,341)
 assert.equal(g.arcs.reference.scores['uniform-B'].tp,399)
 await flip('tennis?view=broadcast&topic=timing&game=10')
 assert.equal($('#study-broadcast').hidden,false)
 assert.equal($('#tn-game').value,'10')
 assert.equal($('#tn-topic').value,'timing')
 assert.equal($$('#tn-result tbody tr').length,4)
 change('#tn-game','all')
 change('#tn-topic','source')
 assert.ok($('#tn-result').textContent.includes('19,835'))
 change('#tn-topic','arcs')
 assert.equal($$('#tn-result table').length,3)
 change('#tn-topic','groups')
 assert.equal($$('#tn-result table')[1].tBodies[0].rows.length,95)
 for(const game of Object.keys(d.groups).filter(k=>k!=='all')){
   $('[data-tn-game="'+game+'"]').click()
   assert.equal($('#tn-game').value,game)
   assert.equal($$('#tn-result table')[1].tBodies[0].rows.length,d.groups[game].clips)
   assert.ok($('#tn-link').getAttribute('href').includes('game='+game))
   check()
 }
 await flip('tennis?view=broadcast&topic=constructor&game=__proto__&setup=toString')
 assert.equal($('#tn-game').value,'all')
 assert.equal($('#tn-topic').value,d.complete?'summary':'source')
 if(!d.complete){
   assert.ok(preview)
   assert.equal($('#tn-mode'),null)
   assert.equal($('#tn-topic option[value="route"]'),null)
 }
})

test('TrackNet video uses paired source clocks with separate input and trajectory denominators',{skip:focused||preview&&!summary.broadcastTennis?.complete},async()=>{
 const d=summary.broadcastTennis
 assert.ok(d.complete)
 for(const [name,n] of [['pixels',475],['hits',475],['links-play',475],['stages',605],['paired',44],['changes',20]]){
   assert.equal(summary.files['tracknet-'+name+'.csv'],n)
 }
 assert.equal(d.intervals.length,20)
 for(const r of d.intervals){
   assert.equal(r.win+r.tie+r.lose,10)
   assert.ok(Math.abs(r.other-r.base-r.diff)<2e-7)
   assert.ok(r.low<=r.high)
 }
 for(const [key,g] of Object.entries(d.groups)){
   const clips=d.clips.filter(r=>key==='all'||String(r.game)===key)
   for(const [k,r] of Object.entries(g.modes)){
     const b=r.ball,a=r.hit,t=r.routes
     const step=k==='default'?2:k==='sparse'?6:1
     assert.equal(b.sampled,clips.reduce((s,x)=>s+Math.ceil(x.marks.frames/step),0))
     assert.equal(b.px8,b.tp)
     assert.ok(b.px4<=b.tp&&b.tp<=b.px16)
     assert.equal(b.proposal-b.lost+b.gained,b.tp)
     assert.equal(b.hidden+b.outside+b.ref,b.sampled)
     assert.equal(b.calls-b.hiddenCalls,b.pred)
     assert.equal(a.ref,g.refs.hit)
     assert.equal(a.tp,clips.reduce((s,x)=>s+x.modes[k].tp,0))
     assert.equal(t.ref,clips.reduce((s,x)=>s+Math.max(0,x.marks.hit-1),0))
     assert.ok(t.kept<=t.adjacent&&t.adjacent<=t.endpoints&&t.endpoints<=t.ref)
     assert.ok(t.dirAgree<=t.dirShown&&t.dirShown<=t.dirRef)
     if(k==='sparse'||k==='bare')assert.equal(a.pred,0)
     if(k!=='auto'){
       const p=g.paired[k]
       assert.equal(p.gained+p.shared,a.tp)
       assert.equal(p.lost+p.shared,g.modes.auto.hit.tp)
       assert.equal(p.lost+p.neither+a.tp,a.ref)
     }
   }
 }
 await flip('tennis?view=broadcast&topic=route&game=3&setup=detail')
 assert.equal($('#tn-mode').value,'detail')
 for(const k of Object.keys(d.groups.all.modes)){
   change('#tn-mode',k)
   for(const name of ['summary','position','hit','route','groups','arcs','spread']){
     change('#tn-topic',name)
     assert.equal($('#tn-mode').closest('label').hidden,['arcs','spread'].includes(name))
     assert.ok($$('#tn-result table').length>0)
   }
 }
})

test('PL-NBA scoring, chronology and both directions of mandatory shot alignment',
 {skip:focused||preview&&!summary.possessions},async()=>{
 const d=summary.possessions,g=d.groups.all
 assert.deepEqual([d.games.length,summary.files['possessions-people.csv'],summary.files['possessions-order.csv']],[32,646,432])
 const {totals:t,counts:c,league:l,links:b}=g
 assert.deepEqual([c.clips,c.events,c.passSuccess,c.direct,c.suffix,c.unknown],[6408,31964,10799,31068,363,533])
 assert.deepEqual([l.ticks,l.quarterPlayers,l.attempts,l.inArchive,l.thirdAgrees,l.numberDrift],[14642,2390,7023,6795,6795,418])
 assert.deepEqual([t.attempts,t.made,t.assisted,t.total,t.visible,t.unassigned,t.winners,t.exact],[5555,2585,1593,7140,5846,112,23,0])
 assert.deepEqual([b.actor.clips,b.actor.optimal,b.actor.links,b.actor.known,b.actor.result,b.actor.all],[5461,4769,4536,4373,4326,4295])
 assert.deepEqual([b.result.links,b.result.actor,b.both.links],[3986,3839,3712])
 assert.deepEqual([g.order.actor.half.original,g.order.actor.reverse.original,g.order.actor.average.fixed,g.order.actor.average.original],[1901,13,832.04,87.64])
 for(const q of d.games){
  for(const k of ['pts','pointSum','ast','fga','fgm','fixed','credit']){
   const total=q.players.reduce((n,v)=>n+v[k],0)
   assert.equal(total,({pts:q.totals.total,pointSum:q.totals.visible,ast:q.totals.assisted,fga:q.totals.attempts,fgm:q.totals.made,fixed:q.links.actor.links,credit:q.help.actor.cuts['5'].exact})[k])
  }
  for(const k of ['actor','result']){
   const o=q.order[k]
   assert.equal(o.actual.fixed,q.links[k].links)
   for(const row of [o.actual,o.reverse,o.half]){
    assert.equal(row.original+row.changed,row.fixed)
    assert.equal(row.originalAgree+row.changedAgree,row.agree)
   }
  }
 }
 await flip('basketball?view=possessions&topic=ledger&game=2025')
 assert.equal($('#study-possessions').hidden,false)
 assert.equal($$('[data-pb-game]').length,13)
 change('#pb-game','all')
 for(const row of d.games){
   $('[data-pb-game="'+row.game+'"]').click()
   assert.equal($('#pb-game').value,row.game)
   assert.equal($('#pb-topic').value,'actors')
   assert.equal($$('#pb-result tbody tr').length,row.players.length)
   assert.ok($('#pb-result').textContent.includes(row.players[0].name))
   assert.equal($('#pb-result a[target="_blank"]').href,row.url)
   assert.ok($('#pb-link').getAttribute('href').includes('game='+row.game))
   change('#pb-topic','ledger')
   change('#pb-game','all')
 }
 for(const topic of ['score','link','sources','order']){
  change('#pb-topic',topic)
  assert.ok($$('#pb-result table').length)
  check()
 }
 change('#pb-key','result')
 assert.ok($('#pb-link').getAttribute('href').includes('key=result'))
 await flip('basketball?view=possessions&topic=constructor&game=__proto__&basis=toString')
 assert.equal($('#pb-game').value,'all')
 assert.equal($('#pb-topic').value,'credit')
 check()
})

test('PL-NBA last-pass precision and missing-credit denominator',
 {skip:focused||preview&&!summary.possessions},async()=>{
 const d=summary.possessions,g=d.groups.all
 assert.deepEqual(['2','5','8'].map(k=>{
  const t=g.help.actor.cuts[k]
  return [t.goals,t.assisted,t.exact,t.wrong,t.uncredited,t.shown]
 }),[[2117,1334,1191,11,23,1225],[2117,1334,1263,12,215,1490],[2117,1334,1263,12,291,1566]])
 await flip('basketball?view=possessions&topic=time&basis=both&move=dribble')
 assert.equal($('#pb-game').value,'all')
 assert.equal($('#pb-move').value,'dribble')
 assert.equal($('#pb-linkage').value,'both')
 for(const basis of ['actor','both']){
  change('#pb-linkage',basis)
  for(const [year,row] of Object.entries(d.groups)){
   change('#pb-game',year)
   const v=row.help[basis]
   assert.equal(Object.values(v.gate).reduce((a,b)=>a+b,0),row.links[basis].made)
   for(const k of ['goals','exact','shown','wrong','uncredited','assisted']){
    for(const id of ['1','2','5','8','later']){
     assert.equal(v.times.direct[id][k]+v.times.dribble[id][k],v.times.all[id][k])
    }
   }
   change('#pb-topic','credit')
   assert.equal($$('#pb-result .metric dd')[2].textContent,
      (100*v.cuts['5'].exact/v.cuts['5'].shown).toFixed(1)+'%')
   change('#pb-topic','time')
   for(const k of ['all','dribble','direct']){
    change('#pb-move',k)
    assert.equal($$('#pb-result tbody tr').length,8)
    assert.equal($$('#pb-result tbody tr')[0].cells[3].textContent,v.times[k]['1'].exact.toLocaleString('ko-KR'))
    assert.ok($('#pb-link').getAttribute('href').includes('move='+k))
    check()
   }
  }
 }
})

test('FOOTPASS counts identical actors, missing boxes and constrained sequence evidence',
 {skip:preview&&!summary.football.footpass},async()=>{
 const d=summary.football.footpass,c=d.clocks.all,g=d.groups.all
 assert.deepEqual([c.games,c.reference.total,c.reference.box,c.reference.without,c.reference.blank],[51,97397,79385,8830,9182])
 assert.deepEqual([c.players.shared,c.players.rawMerged,c.players.flipJoined,c.players.flipMerged],[1079,472,1079,0])
 assert.deepEqual([summary.files['footpass-clock.csv'],summary.files['footpass-shirts.csv'],summary.files['footpass-players.csv']],[114,51,1741])
 for(const q of d.files){
  assert.ok(q.first<q.mid&&q.mid<q.next&&q.next<q.last&&q.last<q.frames)
  assert.equal(q.players.shared,q.players.otherSide)
  assert.equal(q.players.shared,q.players.sameNumber)
  assert.equal(q.players.players,q.players.flipSlots)
 }
 for(const [model,tp,pred,tracks,connections,gain,loss] of [['DST',4267,5806,2273,1367,3,42],['TAAD',3822,12576,1982,482,314,59]]){
  const q=g.models[model],ref=q.thresholds.actor
  assert.deepEqual([ref.tp,ref.pred,ref.ref,q.events.pass.tp,q.events.pass.ref],[tp,pred,6070,tracks,3059])
  assert.deepEqual([q.chains.carry.ref,q.chains.carry.tp,q.hold.hold.delta.new,q.hold.hold.delta.lost],[2025,connections,gain,loss])
  for(const r of Object.values(d.groups)){
    const x=r.models[model]
    for(const c of Object.values(x.events)){
     assert.equal(c.box+c.blank+c.without,c.ref)
     assert.equal(c.tp,c.boxHits+c.blankHits+c.withoutHits)
     assert.ok(c.tp<=c.max&&c.max<=c.pred&&c.max<=c.ref)
    }
    for(const a of Object.values(x.hold)){
      const k=a.counts.carry
      assert.equal(a.delta.new+a.delta.kept,k.tp)
      assert.equal(a.delta.lost+a.delta.kept,x.chains.carry.tp)
      assert.equal(Object.values(a.barrier).reduce((p,i)=>p+i,0),k.interrupted)
      assert.equal(k.missing+k.interrupted+k.tp,k.ref)
      assert.equal(Object.values(a.clocks).reduce((p,i)=>p+i,0),a.counts.events.pred)
    }
  }
 }
 assert.deepEqual(g.paired.carry,{both:436,first:931,second:46,neither:612})
 await flip('football?tab=footpass&view=sequence&model=TAAD&case=third')
 assert.equal($('#fp-case').value,'third')
 assert.ok($('#speed').hidden)
 assert.equal($$('#fp-result .metric dd')[2].textContent,'41')
 for(const target of ['clock','events','sensitivity','buffer']){
  change('#fp-view',target)
  assert.ok($$('#fp-result table').length>=2)
 }
 change('#fp-move','events')
 assert.equal($$('#fp-result tbody tr')[0].cells[3].textContent,'3,822')
 change('#fp-model','DST')
 assert.equal($$('#fp-result tbody tr')[0].cells[3].textContent,'4,267')
 await flip('football?tab=footpass&view=__proto__&model=constructor&case=toString&game=0')
 assert.equal($('#fp-view').value,'sequence')
 assert.equal($('#fp-case').value,'carry')
 assert.equal($('#fp-model').value,'DST')
 assert.equal($('#fp-game').value,'all')
})

test('FOOTPASS matrix follows shirt, direction and source with no invented pairs',
 {skip:preview&&!summary.football.footpass},async()=>{
 const d=summary.football.footpass
 await flip('football?tab=footpass&view=net&game=24&team=1&model=TAAD&pair=constructor')
 for(const game of Object.keys(d.players)){
  change('#fp-game',game)
  for(const model of ['DST','TAAD']){
   change('#fp-model',model)
   const players=d.players[game][model],totals=d.groups[game].models[model].players
   for(const [k,data] of Object.entries(players)){
    for(const term of ['ref','pred','tp','shared','absError']){
     assert.equal(data.reduce((s,v)=>s+v[term],0),totals[k][term])
    }
   }
   for(const t of [0,1]){
    change('#fp-team',t)
    const rows=players.links.filter(q=>q.team===t)
    assert.equal($$('[data-fp-pair]').length,rows.length)
    const k=rows[Math.floor(rows.length/2)]
    const id=k.shirt+'-'+k.other
    const b=$('[data-fp-pair="'+id+'"]')
    b.click()
    assert.equal(b.getAttribute('aria-pressed'),'true')
    assert.equal($$('[data-fp-pair][aria-pressed="true"]').length,1)
    assert.equal($$('#fp-active dd')[2].textContent,k.tp.toLocaleString('ko-KR'))
    assert.ok($('#fp-link').getAttribute('href').includes('pair='+id))
   }
  }
 }
 const anchor=$('#fp-link').getAttribute('href')
 await flip(anchor.slice(1))
 assert.equal($('#fp-link').getAttribute('href'),anchor)
 change('#fp-view','member')
 change('#fp-who','takes')
 assert.equal($$('#fp-result table')[1].tBodies[0].rows.length,
   d.players[$('#fp-game').value].TAAD.takes.filter(q=>q.team===1).length)
})

test('FOOTPASS receiver checks stay on StatsBomb clocks with action gap counterfactuals',
 {skip:preview&&!summary.football.footpass},async()=>{
 const r=summary.football.footpass.receivers,c=r.checks
 assert.deepEqual([c.proposals,c.recipient,c.clock,c.carryStart,c.allFields],[2281527,2281527,2281527,2281527,2281467])
 assert.deepEqual(r.reordered.map(q=>[q.game,q.firstIndex,q.carry_equal,q.fewCarry_equal]),[[3825848,2590,0,1]])
 assert.equal(summary.files['footpass-receiver-games.csv'],3961*4)
 for(const [method,few]of [['carry','fewCarry'],['touch','fewTouch']]){
  const [a,b]=[method,few].map(mode=>r.grid.find(q=>q.ms===3000&&q.cut==='main'&&q.mode===mode))
  assert.equal(a.count,3560494)
  assert.equal(a.completedKnown,2796032)
  for(const field of ['proposed','equal','wrong','failedPick','unknownPick']){
   assert.equal(r.stops[method].reduce((s,q)=>s+q[field],a[field]),b[field])
  }
 }
 await flip('football?tab=footpass&view=receiver&rule=fewCarry')
 assert.ok($('#fp-result').textContent.includes('16,498'))
 assert.ok($('#fp-game').closest('label').hidden)
 for(const key of ['all','cross','throw','main']){
   change('#fp-scope',key)
   const item=r.grid.find(q=>q.ms===3000&&q.cut===key&&q.mode==='fewCarry')
   assert.equal($$('#fp-result .metric dd')[0].textContent,item.count.toLocaleString('ko-KR'))
 }
 change('#fp-view','origin')
 assert.equal($$('#fp-result table').length,5)
 assert.ok($('#fp-result').textContent.includes('2,281,467'))
 check()
})

test('Retrosheet season holdout preserves declines, runner identity and post-hoc diagnosis',
 {skip:focused||preview&&!summary.retro},async()=>{
  const r=summary.retro
  await flip('baseball?view=book&topic=credit&sample=other')
  assert.equal($('#study-book').hidden,false)
  assert.ok($('#study-book').textContent.includes(r.notice))
  assert.equal(summary.files['mlb-games.csv'],23177)
  assert.equal(summary.files['mlb-force.csv'],40)
  assert.equal(summary.files['mlb-hold.csv'],85)
  const d=r.seasons.find(s=>s.label==='other')
  assert.deepEqual([d.accepted,d.games,d.results.turn.wrong,d.results.partial.wrong,d.results.partial.held],[18181,18241,333,1,5038])
  assert.equal($$('#bb-body table')[1].querySelectorAll('tbody tr').length,8)
  for(const key of ['credit','hold','scores','players','original','pair','force'])change('#bb-topic',key)
  assert.match($('#bb-body').textContent,/2,731/)
  await flip('baseball?view=book&topic=runners&case=1&step=1')
  assert.match($('#bb-body').textContent,/2루 1번 → 3번/)
  assert.equal($$('#bb-body svg').length,2)
  $('[data-bb-step="-1"]').click()
  assert.equal($('[data-bb-step="-1"]').disabled,true)
  assert.equal(summary.files['mlb-runners.csv'],200)
  assert.equal(r.cases.length,90)
  change('#bb-case',90)
  $('[data-bb-at="2"]').click()
  assert.match($('#bb-link').hash,/case=90&step=2/)
  check()
})
test('MLB sparse analysis uses the same source and fixed denominators',
 {skip:focused||preview&&!summary.league},async()=>{
  await flip('baseball?view=league&topic=rate')
  const d=summary.league
  assert.equal(summary.files['mlb-clips.csv'],448)
  assert.deepEqual(d.performance.map(v=>v.path),[14,14,26,0,60,60,68,28,28])
  for(const key of ['buffer','identity','activity','counts','leaks','clip'])change('#lg-topic',key)
  assert.equal($$('#lg-body table')[0].querySelectorAll('tbody tr').length,28)
  change('#lg-clip','neg2')
  assert.equal($('#lg-body h2').textContent.includes('비교'),true)
  assert.equal(d.alignment[1].same,5782)
  for(const v of d.cases){
   if(v.trigger!=null&&v.first!=null&&!v.mode.startsWith('wait'))assert.ok(v.first>=v.trigger)
   assert.ok(v.path<=v.pitch)
   assert.equal(v.input,v.initial+v.replayed)
  }
})
test('MLB measured motion distinguishes sampling, movement and held-out locations',
 {skip:focused||preview&&!summary.mound},async()=>{
  await flip('baseball?view=mound&topic=history&stage=late')
  assert.match($('#mh-body').textContent,/6,027/)
  assert.match($('#mh-body').textContent,/5\.09/)
  change('#mh-code','other')
  assert.match($('#mh-body').textContent,/비교 가능한 투구가 없/)
  change('#mh-topic','windows')
  assert.equal($$('#mh-body tbody tr').length,6)
  change('#mh-topic','body')
  change('#mh-quality','combined')
  change('#mh-topic','order')
  assert.equal($('#mh-quality').value,'clean')
  change('#mh-topic','source')
  assert.equal($$('#mh-body table').length,2)
})


test('player features follow the same profile, period windows and genuinely earlier dates',
 {skip:preview&&!summary.football.features},async()=>{
  const d=summary.football.features
  assert.deepEqual([d.games.length,d.people,Object.keys(d.cards).length,Object.values(d.cards).flat().length],[20,271,318,623])
  assert.equal(summary.files['athlete-windows.csv'],18692)
  const pred=d.outcomes.filter(q=>q.hz==='10'&&q.metric==='passes')
  assert.equal(pred.length,163)
  for(const q of d.outcomes){
   assert.ok(q.date>q.until&&q.previous>0&&q.peers>=5)
   const choices=d.cards[q.unit]
   assert.ok(choices.some(p=>p.match===q.prior&&p.role===q.role&&p.date===q.until))
   assert.ok(choices.some(p=>p.match===q.key&&p.role===q.role&&p.date===q.date))
  }
  await flip('football?tab=features&view=card&unit=33')
  assert.equal($('#af-unit').value,'33')
  const series=d.cards[33]
  assert.equal(series.length,7)
  assert.equal($('#af-game').value,series.at(-1).match)
  $('#af-result [data-af-date]').click()
  check()
  assert.equal($('#af-game').value,series[0].match)
  for(const hz of [5,10]){
   change('#af-hz',hz)
   assert.equal($$('#af-result .table')[2].querySelectorAll('tbody tr').length,series[0].series[hz].windows.length)
  }
  change('#af-view','profile')
  assert.match($('#af-result').textContent,/367 \/ 377/)
  change('#af-view','interval')
  assert.match($('#af-result').textContent,/5,849 \/ 6,402/)
  change('#af-role','keeper')
  change('#af-view','pace')
  assert.equal($('#af-role').value,'field')
  assert.match($('#af-result').textContent,/2,976,632/)
  change('#af-view','season')
  assert.match($('#af-result').textContent,/0.829/)
  change('#af-view','future')
  assert.match($('#af-result').textContent,/27.11/)
  change('#af-metric','runs')
  change('#af-view','adjust')
  assert.equal($('#af-metric').value,'passes')
  assert.match($('#af-result').textContent,/8.65/)
  change('#af-mode','whole')
  assert.match($('#af-anchor').getAttribute('href'),/mode=whole/)
})

test('posture scores keep the same known clock, candidates, abstentions and two matches',
 {skip:preview&&!summary.football.posture},async()=>{
 const d=summary.football.posture
 assert.equal(summary.files['posture-ranks.csv'],9504)
 assert.equal(summary.files['posture-clips.csv'],499)
 assert.equal(summary.files['posture-stream.csv'],528)
 const q=d.scores.both.success
 assert.equal(q.n,1133)
 const top=v=>v[6]+v[7]
 for(const [key,a,b] of [['before',650,595],['exit',715,812]]){
  const row=q.scores[key].all
  assert.deepEqual([top(row.methods.near),top(row.methods.body)],[a,b])
 }
 const real=q.scores['10-seen-2']
 assert.deepEqual([real.all.n,real.withOptions.n,real.four.n],[1133,524,488])
 assert.deepEqual(real.all.methods.body.slice(-4),[295,105,23,710])
 assert.deepEqual(real.withOptions.methods.body.slice(-4),[295,105,21,103])
 assert.deepEqual(d.paired.both.all.refresh,[385,185,7,179])
 await flip('football?tab=posture&view=proposal&cut=withOptions&game=both')
 assert.match($('#po-output').textContent,/524/)
 change('#po-group','miss')
 change('#po-view','angles')
 assert.equal($('#po-group').value,'success')
 change('#po-when','exit')
 change('#po-errors','all')
 assert.equal($$('#po-output .table')[0].querySelectorAll('tbody tr').length,6)
 change('#po-view','ban')
 assert.match($('#po-output').textContent,/756/)
 change('#po-set','changed')
 change('#po-view','source')
 assert.equal($('#po-game').value,'1996435')
 assert.match($('#po-output').textContent,/144,052/)
 change('#po-view','feed')
 assert.match($('#po-output').textContent,/120,754/)
 assert.match($('#po-output').textContent,/3,789/)
 change('#po-series','both')
 assert.match($('#po-output').textContent,/547/)
 change('#po-mode','5-seen')
 assert.match($('#po-output').textContent,/771/)
 change('#po-policy','steady')
 change('#po-series','rest')
 assert.equal($$('#po-output .table')[0].querySelectorAll('tbody tr').length,2)
})

test('posture examples keep the target hidden until revealed, with exact deep links and motion',
 {skip:preview&&!summary.football.posture},async()=>{
 const d=summary.football.posture
 await flip('football?tab=posture&view=story&game=1996435&case=26&t=0')
 const clip=d.stories[1996435].cases.find(c=>c.case===26)
 assert.equal($('#po-progress').value,'0')
 assert.equal($('#po-diagram [data-po-target]'),null)
 assert.equal($('#po-end strong'),null)
 for(const b of $$('[data-po-at]')){
  b.click()
  const frame=clip.frames.find(f=>String(f.at)===b.dataset.poAt)
  assert.equal(Number($('#po-progress').value),frame.at)
  assert.equal($$('#po-diagram [data-po-id]').length,frame.p.length)
  assert.equal(Boolean($('#po-diagram [data-po-ball]')),Boolean(frame.ball))
 }
 change('#po-progress',clip.duration-2,'input')
 change('#po-draw','app')
 $('#po-reveal').click()
 check()
 assert.ok($('#po-end strong').textContent.includes(String(clip.target)+'번'))
 assert.equal(Number($('#po-diagram [data-po-target]').dataset.poId),clip.target)
 assert.match($('#po-anchor').getAttribute('href'),/show=1/)
 $('#po-run').click()
 assert.equal($('#po-run').getAttribute('aria-pressed'),'true')
 $('#po-run').click()
 assert.equal($('#po-run').getAttribute('aria-pressed'),'false')
 change('#po-game','1925299')
 assert.equal($('#po-end strong'),null)
 assert.equal($$('#po-case option').length,9)
 change('#po-case','456')
 change('#po-progress',3,'input')
 assert.match($('#po-tips').textContent,/같은 후보/)
 change('#po-view','times')
 change('#po-game','both')
 assert.match($('#po-output').textContent,/650/)
 assert.match($('#po-output').textContent,/595/)
})


test('offline report modules cannot replace a previously registered top-level function',()=>{
 const names=new Map()
 for(const file of scripts){
  const src=readFileSync(path.join(here,'report',file+'.js'),'utf8')
  for(const [,name] of src.matchAll(/^(?:async\s+)?function\s+([A-Za-z_]\w*)\s*\(/gm)){
   assert.equal(names.has(name),false,name+' in '+file+' collides with '+names.get(name))
   names.set(name,file)
  }
 }
})


test('evidence recomputes complete distribution bins, preserves abstentions and opens the exact game',async()=>{
 const records={...summary.evidence.football,...(focused?{}:summary.evidence.other)}
 assert.equal(summary.files['evidence-football.csv'],Object.values(summary.evidence.football).reduce((a,b)=>a+b.units,0))
 assert.equal(summary.files['evidence-other.csv'],Object.values(summary.evidence.other).reduce((a,b)=>a+b.units,0))
 for(const [name,g]of Object.entries(records)){
   await flip('evidence?key='+name)
   assert.equal($('#ev-key').value,name)
   assert.equal($('#ev-sport').value,g.sport)
   const nums=$$('.ev-freq').map(q=>Number(q.textContent.replaceAll(',','')))
   assert.equal(nums.length,10)
   assert.equal(nums.reduce((a,b)=>a+b),g.valid)
   assert.equal(g.valid,g.values.filter(q=>q.target).length)
   for(const k of ['hit','reported','target'])assert.equal(g[k],g.values.reduce((a,q)=>a+q[k],0))
   const pick=nums.findIndex(n=>n>0)
   const button=$('[data-ev-bin="'+pick+'"]')
   button.click()
   check()
   assert.equal($$('#ev-table tbody tr').length,Math.min(20,nums[pick]))
   assert.ok($('#ev-link').getAttribute('href').includes('bin='+pick))
   $('[data-ev-bin="-1"]').click()
   change('#ev-sort','volume')
   assert.equal($('#ev-table tbody tr td:nth-child(4)').textContent,
     Math.max(...g.values.map(q=>q.target)).toLocaleString('ko-KR'))
   if(g.units>20){
    $('#ev-next').click()
    assert.match($('#ev-index').textContent,/^2 \//)
   }
 }
 await flip('evidence?key=pass5&sort=name')
 assert.match($('#ev-table a').getAttribute('href'),/^#players\?match=1874553&tag=skill-5-observed$/)
 const link=$('#ev-table a').hash
 await flip(link.slice(1))
 assert.equal($('#inputSet').value,'skill-5-observed')
 await flip('evidence?key=compact&page=-400&bin=abc')
 assert.match($('#ev-index').textContent,/1 \/ 1/)
 assert.match(main(),/6,613/)
 if(focused){
   assert.equal($$('#ev-sport option').length,1)
   assert.equal($('#ev-key option[value="distBall"]'),null)
 }else{
   change('#ev-sport','baseball')
   change('#ev-key','mlbplay')
   assert.ok(main().includes(summary.retro.notice))
   change('#ev-sport','tennis')
   change('#ev-key','rally5')
   assert.match(main(),/0 \/ 107/)
   assert.ok($('#ev-results').textContent.includes('AI 표식'))
 }
})

test('defence visibility removes both clubs from training and never imputes unseen European players',
 {skip:preview&&!summary.football.cover},async()=>{
 const study=summary.football.cover
 for(const [name,expected] of Object.entries({clubs:40,conditions:680,calibration:1200,europe:36,visibility:306})){
  assert.equal(summary.files['cover-'+name+'.csv'],expected)
 }
 const count=(xs,f)=>xs.reduce((a,x)=>a+f(x),0)
 for(const [rate,tr,fp,tp,fp90,retain,wrong] of [[10,6227,3416,3431,59,5239,6],[5,12298,6765,6955,118,10868,12]]){
  const {A,EU}=study[rate]
  assert.deepEqual([A.length,EU.length],[20,9])
  for(const g of A){
   assert.deepEqual(g.train,A.filter(r=>!r.clubs.some(c=>g.clubs.includes(c))).map(r=>r.game).sort())
   const c=g.counts
   assert.equal(c.answered,c.tp+c.fp+c.correctAdjust+c.wrongAdjust)
   assert.equal(g.rules.native.met,c.tp+c.fp)
   for(const r of Object.values(g.rules)){
    assert.equal(r.tp+r.heldCorrect,c.tp)
    assert.equal(r.fp+r.heldFalse,c.fp)
    assert.equal(r.answered,r.equal+r.fp+c.wrongAdjust)
    assert.equal(r.future,r.rightFuture+r.wrongFuture)
    assert.ok(r.fullWindow<=r.future&&r.future<=r.met&&r.met<=r.retained)
   }
   for(const model of ['constant','memory','current']){
    const bins=g.calibration.filter(r=>r.model===model)
    assert.equal(count(bins,r=>r.n),g.rules.native.met)
    assert.equal(count(bins,r=>r.met),g.rules.native.tp)
    if(model!=='constant'){
     const r=bins.find(q=>q.bin===9)
     assert.deepEqual([r.n,r.met],[g.rules[model+'90'].met,g.rules[model+'90'].tp])
    }
   }
  }
  assert.deepEqual([count(A,g=>g.counts.tp),count(A,g=>g.counts.fp),count(A,g=>g.rules.memory90.tp),count(A,g=>g.rules.memory90.fp)],[tr,fp,tp,fp90])
  const halves=EU.flatMap(g=>g.halves)
  assert.equal(count(halves,h=>h.ticks),51118)
  assert.equal(count(halves,h=>h.quality.frames),511102)
  assert.equal(count(halves,h=>h.quality.anonymous),118951)
  assert.equal(count(halves,h=>h.id.met),retain)
  assert.equal(count(halves,h=>h.toAdjust),wrong)
  for(const h of halves){
   for(const mode of ['id','team']){
    assert.equal(h[mode].issued,h.shared+(mode==='id'?h.onlyId:h.onlyTeam))
    assert.ok(h[mode].issued<=h.ball)
    for(const key of ['side','owner']){
     const q=h[mode][key]
     assert.deepEqual([q.target,q.issued],[q.sourceOnly+q.overlap,q.appOnly+q.overlap])
     assert.ok(q.overlap>=q.hit)
    }
   }
   assert.equal(h.changed,h.toAdjust+h.toMet)
  }
 }
 await flip('football?tab=cover&view=decision&rule=memory90&hz=10')
 const output=()=>$('#cv-result').textContent
 assert.match(output(),/3,431\s*\/\s*3,490/)
 assert.equal($$('[data-cv-rule]').length,17)
 $('[data-cv-rule="n10"]').click()
 assert.equal($('#cv-rule').value,'n10')
 assert.match(output(),/1,982\s*\/\s*1,982/)
 change('#cv-rule','memory90')
 change('#cv-hz','5')
 assert.match(output(),/6,955\s*\/\s*7,073/)
 change('#cv-view','clubs')
 assert.equal($$('[data-cv-game]').length,20)
 $('[data-cv-game="1874553"]').click()
 assert.equal($('#cv-game').value,'1874553')
 assert.equal($('#cv-view').value,'decision')
 change('#cv-game','all')
 change('#cv-hz','10')
 change('#cv-view','calibration')
 assert.match(output(),/0\.1140/)
 change('#cv-model','constant')
 assert.ok($('#cv-rule').closest('label').hidden)
 change('#cv-view','owner')
 assert.match(output(),/4,287\s*\/\s*4,303/)
 change('#cv-half','2')
 assert.equal($$('[data-cv-game]').length,9)
 change('#cv-game','3442')
 assert.equal($$('[data-cv-game]').length,1)
 assert.match(output(),/Real Madrid/)
 change('#cv-view','euro')
 assert.equal($('#cv-game').value,'3442')
 assert.ok(!$('#cv-link').hash.includes('half='))
 change('#cv-game','all')
 $('[data-cv-rule="native"]').click()
 assert.match(output(),/5,239/)
 assert.match(output(),/화면 밖 선수 좌표가 없습니다/)
 await flip('football?tab=cover&view=decision&game=3442&rule=__proto__&hz=-4')
 assert.equal($('#cv-game').value,'all')
 assert.equal($('#cv-rule').value,'memory90')
 assert.equal($('#cv-hz').value,'10')
 check()
})
test('Clásico keeps source time, earlier non-pass cues and review separate through every endpoint',
 {skip:preview&&!summary.football.clasico},async()=>{
 const rows=summary.football.clasico
 assert.equal(rows.length,4)
 for(const [name,n]of Object.entries({halves:4,control:24,bands:240,plans:3028,votes:18168,passes:96,signals:1056,series:480,losses:3456})){
  assert.equal(summary.files['clasico-'+name+'.csv'],n)
 }
 const count=(obj,f)=>obj.reduce((s,r)=>s+f(r),0)
 const sum=f=>count(rows,f)
 assert.deepEqual([sum(r=>r.attempts),sum(r=>r.completed),sum(r=>r.backwards),sum(r=>r.receipt100)],[2405,2088,1,8])
 assert.deepEqual(rows.map(p=>p.score),[[0,0],[0,0],[2,0],[2,0]])
 assert.deepEqual(rows.map(p=>p.participants),[26,26,28,28])
 assert.deepEqual(rows.map(p=>p.early),[86,77,86,57])
 assert.equal(sum(r=>Object.values(r.cues).reduce((a,b)=>a+b,0)),1627)
 for(const p of rows){
  assert.ok(!Object.keys(p.cues).some(k=>['Carry','Pass','Ball Receipt*'].includes(k)))
  assert.ok(p.plans.previous.slice(0,3).every(q=>q.offset===0&&q.anchors===0))
  for(const [m,values]of Object.entries(p.methods))for(const [mode,result]of Object.entries(values)){
   const counts=result.counts
   assert.equal(result.clock.length,p.plans[mode].length)
   assert.equal(counts.calls,p.native[m].counts.calls)
   assert.equal(counts.target,p.completed)
   assert.equal(counts.hit,counts.shared+counts.gain)
   assert.equal(counts.shared+counts.loss,values.raw.counts.hit)
   assert.equal(counts.calls,count(result.clock,q=>q.calls))
   assert.equal(counts.hit,count(result.clock,q=>q.hit))
   assert.equal(counts.target,count(result.clock,q=>q.target)+result.tail.target)
   assert.equal(counts.hit,count(result.clock,q=>q.recovered)+result.tail.recovered)
   assert.equal(counts.hit,result.cards.matches)
   for(const [cat,steps]of Object.entries(p.visibility[m][mode])){
    const keys=['ref','time','player','ball','within','nearest','contact','hit']
    for(const line of Object.values(steps))for(let j=1;j<keys.length;j++)assert.ok(line[keys[j]]<=line[keys[j-1]])
    for(const field of keys)assert.ok(steps.both[field]<=Math.min(steps.from[field],steps.to[field]))
    const q=cat==='all'?counts:result.categories[cat]
    assert.deepEqual([steps.both.ref,steps.both.hit],[q.target,q.hit])
   }
  }
 }
 for(const [method,numbers]of [['ten',[106,291,245,330]],['five',[226,676,619,762]],['long',[239,716,646,811]]]){
   assert.deepEqual(['raw','previous','fixed','review'].map(k=>sum(p=>p.methods[method][k].counts.hit)),numbers)
 }
 await flip('football?tab=clasico&view=game&method=five&mode=previous')
 const results=()=>$('#elc-result').textContent
 assert.match(results(),/676\s*\/\s*2,088/)
 $('[data-elc-mode="review"]').click()
 assert.match(results(),/762\s*\/\s*2,088/)
 $('[data-elc-method="long"]').click()
 assert.match(results(),/811\s*\/\s*2,088/)
 $('[data-elc-period="2841-1"]').click()
 assert.equal($('#elc-view').value,'trace')
 assert.equal($('#elc-game').value,'2841')
 assert.equal($('#elc-half').value,'1')
 change('#elc-mode','previous')
 change('#elc-tick','70')
 assert.match(results(),/5\.5초/)
 assert.match(results(),/15초 전 값 유지/)
 $('#elc-back').click()
 assert.equal($('#elc-tick').value,'69')
 $('#elc-next').click()
 assert.equal($('#elc-tick').value,'70')
 assert.ok($('#elc-link').hash.endsWith('tick=70'))
 change('#elc-game','3442')
 change('#elc-half','2')
 assert.equal($$('#elc-result svg path[stroke-width]').length,5)
 change('#elc-view','gate')
 change('#elc-game','all')
 change('#elc-half','all')
 change('#elc-method','five')
 $('[data-elc-kind="high"]').click()
 assert.match(results(),/11\s*\/\s*150/)
 change('#elc-kind','restart')
 assert.match(results(),/4\s*\/\s*137/)
 change('#elc-view','chains')
 assert.match(results(),/15\s*\/\s*158/)
 change('#elc-view','basis')
 assert.match(results(),/437건/)
 assert.doesNotMatch($('#elc-link').hash,/mode=|tick=|kind=/)
 await flip('football?tab=clasico&view=trace&tick=99999&half=__proto__&game=all&method=x')
 assert.equal($('#elc-tick').value,$('#elc-tick').max)
 assert.ok($('#elc-next').disabled)
 assert.equal($('#elc-method').value,'five')
 assert.equal($('#elc-game').value,'2841')
 check()
})

test('evidence routes retain the same clock, club, experimental task and two-sided denominator',async()=>{
 const rows=summary.evidence.football
 const count=k=>[rows[k].hit,rows[k].reported,rows[k].target]
 assert.deepEqual(count('ends10'),[2068,3670,12450])
 assert.deepEqual(count('ends5'),[6546,9310,12450])
 assert.deepEqual(count('endsLong'),[6928,9931,12450])
 assert.deepEqual(count('cover90'),[3817,3876,29299])
 assert.deepEqual(count('alertCounter'),[137,423,296])
 assert.deepEqual(count('alertDirect'),[466,746,677])
 assert.deepEqual(count('euro10'),[4287,4303,11777])
 assert.deepEqual(count('euro5'),[8607,8667,11777])
 assert.deepEqual(count('elcRaw'),[226,1195,2088])
 assert.deepEqual(count('elcPrior'),[676,1195,2088])
 assert.deepEqual(count('elcReview'),[762,1195,2088])
 assert.deepEqual(count('elcReturn'),[15,33,158])
 for(const [key,prefix,kind,id]of [['cover90','cv','decision','1874553'],['euro5','cv','owner','2068'],
         ['elcReturn','elc','chains','2841'],['elcPrior','elc','game','2841']]){
    await flip('evidence?key='+key+'&sort=name')
    const route=$('#ev-table a').hash
    await flip(route.slice(1))
    assert.equal($('#'+prefix+'-view').value,kind)
    assert.equal($('#'+prefix+'-game').value,id)
    if(prefix==='elc')assert.equal($('#elc-mode').value,'previous')
    if(key==='euro5')assert.equal($('#cv-hz').value,'5')
 }
 for(const [key,selector,value]of [['wide10','#clock-origin','seen'],['ends5','#clock-compare','2'],
        ['alertDirect','#forecast-task','direct']]){
   await flip('evidence?key='+key)
   const link=$$('#ev-results a').find(q=>q.textContent.includes('원래 시험'))
   await flip(link.hash.slice(1))
   assert.equal($(selector).value,value)
 }
 await flip('football?tab=alerts&task=toString')
 assert.equal($('#forecast-task').value,'counter')
 await flip('football?tab=clocks&origin=nope&compare=-1')
 assert.equal($('#clock-origin').value,'seenEnds')
 assert.equal($('#clock-compare').value,'4')
})


test('pressure windows keep event counts, overlap weights, omitted passes and later shots separate',async()=>{
 const p=summary.football.afterPass,h=p.groups.all,a=h.results.all.close
 assert.deepEqual([h.input.assessed,h.input.eligible,h.seen,h.eligible],[322028,138618,425,417])
 assert.deepEqual(a.kept,[10373,10864])
 assert.deepEqual(a.raw.map(q=>q.slice(0,5)),[[27660,2606,2357,1179,107],[32071,3969,3510,2624,128]])
 assert.equal(p.checks.counts.takeEvents,7821)
 assert.equal(p.checks.counts.takeOpportunities,11771)
 assert.equal(p.checks.counts.timestampPool,0)
 assert.equal(p.checks.reversedGames,37)
 const total=xs=>xs.reduce((a,b)=>a+b,0)
 assert.equal(total(p.games.map(r=>r.input.eligible)),h.input.eligible)
 for(const [group,v]of Object.entries(p.groups)){
   for(const k of ['press','support','close']){
     const full=v.results.all[k],parts=Object.values(p.sectors.groups[group]).map(q=>q[k])
     assert.equal(parts.length,18)
     assert.ok(Math.abs(total(parts.map(q=>q.weight))-full.weight)<.000001)
     for(const side of [0,1]){
       assert.equal(total(parts.map(q=>q.kept[side])),full.kept[side])
       for(const j of full.raw[side].keys())
         assert.ok(Math.abs(total(parts.map(q=>q.raw[side][j]))-full.raw[side][j])<.000001)
       for(const j of full.adj[side].keys())if(full.weight){
         const mean=total(parts.map(q=>q.weight*(q.adj[side][j]||0)))/full.weight
         assert.ok(Math.abs(mean-full.adj[side][j])<.000001)
       }else assert.equal(full.adj[side][j],null)
     }
   }
   for(const r of Object.values(v.table)){
     for(const [metric,seconds]of Object.entries(r.bins)){
       assert.equal(seconds.length,['take','active'].includes(metric)?5:10)
       assert.equal(total(seconds),r.raw[1+p.labels.indexOf(metric)])
     }
   }
 }
 assert.equal(summary.files['pressure-scope.csv'],425)
 assert.equal(summary.files['pressure-zones.csv'],13*3*7*18)
 assert.equal(summary.files['pressure-timing.csv'],13*4*7)
 assert.equal(summary.files['pressure-effects.csv'],(13*6+4)*3*7)
 assert.equal(summary.files['pressure-clock.csv'],425)
 assert.equal(summary.files['pressure-games.csv'],425*3)
 await flip('football?tab=after')
 assert.equal($('#pw-kind').value,'close')
 assert.match(main(),/21,237/)
 assert.match(main(),/8\.62%/)
 assert.match(main(),/10\.74%/)
 assert.match(main(),/\+2\.12%p/)
 $('[data-pw-metric="against"]').click()
 check()
 assert.equal($('#pw-metric').value,'against')
 change('#pw-sample','first')
 assert.match(main(),/1,222/)
 change('#pw-kind','support')
 change('#pw-sample','all')
 change('#pw-metric','failed')
 assert.match(main(),/-1\.94%p/)
 change('#pw-view','bins')
 assert.equal($('#pw-metric').value,'take')
 assert.equal($$('#pw-content table')[1].tBodies[0].rows.length,5)
 change('#pw-metric','for')
 assert.equal($$('#pw-content table')[1].tBodies[0].rows.length,10)
 change('#pw-view','replication')
 assert.match(main(),/7,821/)
 assert.match(main(),/11,771/)
 assert.equal($$('#pw-content table')[0].tBodies[0].rows.length,10)
 change('#pw-view','matches')
 assert.equal($$('#pw-game option').length,425)
 change('#pw-game','3837706')
 assert.match(main(),/차이 판단을 보류/)
 change('#pw-group','African Cup of Nations 2023')
 assert.match(main(),/비교 조건을 모두 갖춘 패스가 없습니다/)
 change('#pw-view','leagues')
 assert.equal($$('[data-pw-group]').length,13)
 $('[data-pw-group="FIFA World Cup 2022"]').click()
 check()
 assert.equal($('#pw-view').value,'sectors')
 assert.equal($('#pw-group').value,'FIFA World Cup 2022')
 assert.equal($$('[data-pw-cell]').length,18)
 $('[data-pw-cell="01"]').click()
 check()
 const state=$('#pw-link').hash
 assert.ok(state.includes('cell=01')&&state.includes('group=FIFA+World+Cup+2022'))
 await flip(state.slice(1))
 assert.equal($('[data-pw-cell="01"]').getAttribute('aria-pressed'),'true')
 assert.equal($('#pw-metric').value,'for')
 assert.equal($('#pw-kind').value,'support')
 await flip('football?tab=after&view=sectors&cell=toString&metric=constructor&sample=none')
 assert.equal($$('[data-pw-cell][aria-pressed=true]').length,1)
 assert.equal($('#pw-metric').value,'take')
})


test('tennis footage compares both clip directions and keeps uncertain matches separate',{skip:focused||!summary.tennisOverlap},async()=>{
 const d=summary.tennisOverlap
 const n=d.clips.length
 assert.deepEqual([n,d.groups.length],[526,15])
 assert.equal(d.clips.reduce((a,c)=>a+c.n,0),170234)
 assert.equal(d.groups.reduce((a,g)=>a+g.pairs,0),n*(n-1)/2)
 const modes=['prior','test','val','train','tracknet']
 assert.deepEqual(modes.map(k=>d.clips.filter(c=>c.mode===k).length),[30,22,29,350,95])
 assert.equal(d.clips.filter(c=>c.mode==='prior'&&c.split==='test').length,21)
 assert.equal(d.clips.filter(c=>c.mode!=='prior'&&c.mode!=='tracknet').reduce((a,c)=>a+c.n,0),139014)
 assert.deepEqual(d.clips.filter(x=>!x.windows).map(x=>x.key),['T03-02'])
 assert.equal(d.checks.filter(r=>r.task==='jpeg').length,n-1)
 for(const [k,len] of [['racket-sequences',n],['racket-windows',15],['racket-controls',d.checks.length]]){
   assert.equal(summary.files[k+'.csv'],len)
 }
 const linked=new Set(d.flags.flatMap(q=>[q.a,q.b]))
 assert.equal(summary.files['racket-candidates.csv'],n-linked.size+2*d.flags.length)
 await flip('tennis?view=overlap&first=test&second=prior')
 const cards=()=>$$('#rv-result dd').map(el=>el.textContent)
 assert.equal(cards()[0],'52개')
 assert.equal(cards()[1],'660')
 assert.equal($('#rv-source').value,'test')
 assert.equal($('#rv-target').value,'prior')
 const all=['all',...modes]
 for(const left of all){
   change('#rv-source',left)
   for(const right of all){
     change('#rv-target',right)
     check()
     const include=(x,y)=>(left==='all'||left===x)&&(right==='all'||right===y)
     const pairs=d.groups.filter(x=>include(x.a,x.b)||include(x.b,x.a))
     const size=k=>pairs.reduce((s,r)=>s+r[k],0).toLocaleString('ko-KR')
     assert.deepEqual(cards().slice(1),[size('pairs'),size('exact')+'쌍',size('similar')+'쌍'])
     assert.equal($('#rv-anchor').getAttribute('href'),'#tennis?view=overlap&first='+left+'&second='+right)
     assert.ok($('#rv-result').textContent.includes('재압축'))
   }
 }
 await flip('tennis?view=overlap&first=constructor&second=__proto__')
 assert.equal(cards()[0],'526개')
 assert.equal(cards()[1],'138,075')
})


test('broadcast stills keep source and recording group separate',{skip:focused||!summary.subjects?.reuse},async()=>{
 const t=summary.subjects.reuse
 for(const [table,rows]of [['reuse-conditions',t.sets],['reuse-clips',t.rows],['reuse-controls',t.controls]]){
   assert.equal(summary.files[table+'.csv'],rows.length)
 }
 assert.deepEqual([t.sets.length,t.rows.length,t.controls.length],[12,656,334])
 assert.equal(t.rows.reduce((a,q)=>a+q.comparisons,0),2806368000)
 for(const k of ['exact','weak','flag'])assert.equal(t.all[k],t.rows.reduce((a,q)=>a+q[k],0))
 const controls=t.controls.filter(q=>q.method==='jpeg')
 assert.equal(controls.reduce((a,q)=>a+q.n,0),914)
 await flip('stadium?view=subjects&topic=reuse')
 assert.equal($('#photo-topic').value,'reuse')
 if(t.audit){
    assert.equal(t.audit.minima.length,164)
    assert.match($('#photo-result').textContent,/2,421/)
    assert.ok(t.audit.minima.every(q=>q.ratio>1&&q.full>=q.coarse))
 }
 assert.equal($('#photo-settings').hidden,true)
 assert.match($('#photo-result').textContent,/2,806,368,000/)
 assert.match($('#photo-result').textContent,/재압축/)
 change('#photo-topic','sources')
 assert.equal($('#photo-topic').value,'sources')
 change('#photo-topic','reuse')
 assert.match($('#photo-result').textContent,/123,000/)
})


test('two-team spacing decisions preserve thresholds, sources, time and pauses',{skip:focused||!summary.spacing},async()=>{
 const d=summary.spacing
 for(const [name,n]of Object.entries({'matches':d.groups.length,'checks':d.contacts.length,'links':328,'clips':5248,'windows':5248})){
   assert.equal(summary.files['spacing-'+name+'.csv'],n)
 }
 assert.equal(d.charts.length,328)
 assert.ok(!d.details&&!d.linkage)
 await flip('stadium?view=warnings')
 assert.equal($('#study-warnings').hidden,false)
 const counts=()=>$$('#sp-report .metric dd').slice(0,3).map(e=>e.textContent)
 assert.equal($('#sp-step').value,'34')
 assert.equal($$('.sp-cell').length,300)
 for(const n of ['19.65m','33.69m','19.49m'])assert.ok($('#sp-live').textContent.includes(n))
 assert.deepEqual(counts(),['38 / 41','21 / 41','277회'])
 $('[data-sp-set="fallback/hold"]').click()
 check()
 assert.deepEqual(counts(),['36 / 41','34 / 41','30회'])
 assert.equal($('#sp-arm').value,'fallback')
 assert.equal($('#sp-gate').value,'hold')
 for(const mode of ['detail','standard']){
    change('#sp-mode',mode)
    for(const metric of ['width','depth']){
       change('#sp-metric',metric)
       for(const link of ['audit','early']){
         change('#sp-link',link)
         for(const scope of ['valid','train','test','all','g7','g8','g11']){
            change('#sp-scope',scope)
            const q=d.groups.find(s=>s.scope===scope&&s.mode===mode&&s.metric===metric&&s.link===link&&s.arm==='fallback'&&s.gate==='hold')
            assert.deepEqual(counts(),[q.found+' / '+q.episodes,q.initiated+' / '+q.episodes,q.falseStart.toLocaleString('ko-KR')+'회'])
            assert.equal($$('#sp-clip option').length,q.clips)
         }
       }
    }
 }
 change('#sp-scope','test')
 change('#sp-clip','SNGS-120')
 for(const i of [59,1,0,39,26]){
   $('[data-sp-pos="'+i+'"]').click()
   assert.equal($('#sp-step').value,String(i))
 }
 change('#sp-side','0')
 $('#sp-play').click()
 assert.equal($('#sp-play').getAttribute('aria-pressed'),'true')
 change('#sp-side','1')
 assert.equal($('#sp-play').getAttribute('aria-pressed'),'false')
 change('#sp-step','8','input')
 const href=$('#sp-url').hash.slice(1)
 $('#sp-play').click()
 $('[data-study-view="subjects"]').click()
 check()
 assert.equal($('#sp-play').getAttribute('aria-pressed'),'false')
 await flip(href)
 assert.equal($('#sp-step').value,'8')
 assert.equal($('#sp-clip').value,'SNGS-120')
 assert.equal($('#sp-side').value,'1')
 assert.equal($('#sp-arm').value,'fallback')
 await flip('stadium?view=warnings&scope=constructor&metric=toString&clip=__proto__&step=60&link=__proto__&side=-1')
 assert.equal($('#sp-step').value,'34')
 assert.equal($('#sp-link').value,'early')
 assert.deepEqual(counts(),['38 / 41','21 / 41','277회'])
 for(const key of ['warnDepthAppNow','warnDepthFallbackHold','warnWidthFallbackNow']){
    await flip('evidence?key='+key)
    assert.equal($('#ev-key').value,key)
    assert.ok($$('#ev-results a').some(q=>q.hash.includes('stadium?view=warnings')))
 }
})


test('RacketVision compares inputs without conflating quality, clips or matching methods',{skip:focused||!summary.codec},async()=>{
 const data=summary.codec
 for(const [name,size]of Object.entries({condition:72,pairs:48,offsets:6,change:2})){
    assert.equal(summary.files['codec-'+name+'.csv'],size)
 }
 assert.equal(data.scores.filter(r=>r.scope==='test').length,66)
 for(const q of data.modes){
    assert.deepEqual([q.frames,q.clips],[6705,22])
    const pair=data.pairs.find(r=>r.quality===q.quality)
    if(pair){
       assert.equal(pair.first+pair.joint,data.modes[0].tp)
       assert.equal(pair.second+pair.joint,q.tp)
    }
 }
 for(const r of data.cross.filter(q=>!q.quality)){
    assert.deepEqual([r.joint,r.first,r.second,r.neither],[26,12,1,11])
    assert.deepEqual([r.secondOffer,r.firstOffer],[12,1])
 }
 await flip('tennis?view=codec&clip=241&quality=0')
 assert.equal($('#study-codec').hidden,false)
 const metrics=()=>$$('#codec-report .metric dd').map(e=>e.textContent)
 const n=v=>v.toLocaleString('ko-KR')
 assert.deepEqual(metrics().slice(1,4),['38 / 50','6회','6회'])
 assert.equal(metrics()[6],'13 / 13')
 assert.equal($$('#codec-subject option').length,25)
 for(const choice of $$('#codec-subject option')){
   const key=choice.value
   change('#codec-subject',key)
   for(const v of [0,91,95]){
     change('#codec-quality',v)
     assert.equal($('#codec-route').getAttribute('href'),'#tennis?view=codec&quality='+v+'&clip='+key)
     const x=(key==='all'?data.modes:data.scores.filter(r=>r.clip===+key)).find(r=>r.quality===v)
     assert.deepEqual(metrics().slice(1,4),[n(x.tp)+' / '+n(x.ref),n(x.offered-x.tp)+'회',n(x.ref-x.offered)+'회'])
     assert.equal($('#codec-report').textContent.includes('재표집 95%'),key==='all')
   }
 }
 for(const [key,v]of [['codecFile',0],['codecQ91',91],['codecQ95',95]]){
    await flip('evidence?key='+key)
    assert.equal($('#ev-key').value,key)
    assert.ok($('#ev-results').textContent.includes('같은 자동 모드'))
    const link=$$('#ev-results a').find(q=>q.textContent.includes('원래 시험'))
    await flip(link.hash.slice(1))
    assert.equal($('#codec-quality').value,String(v))
    assert.equal($('#codec-subject').value,'all')
 }
 await flip('tennis?view=codec&clip=constructor&quality=toString')
 assert.equal($('#codec-quality').value,'91')
 assert.equal($('#codec-subject').value,'all')
})


test('diagnostics reconstruct the smaller count without treating pauses as corrections',{skip:focused||!summary.spacing?.explain},async()=>{
 const d=summary.spacing
 assert.deepEqual(['distances','stages','responses'].map(n=>summary.files['spacing-'+n+'.csv']),[39360,1312,512])
 for(const s of d.explain.rows){
    const state=d.groups.find(g=>['mode','metric','scope','link','arm','gate'].every(k=>g[k]===s[k]))
    assert.equal(s.falseShared+s.falseExtra,state.falseStart)
    assert.equal(s.falseNormal+s.falseHeld+s.falseShared+s.falseContinued,s.falseBase)
    assert.equal(s.foundBoth+s.foundOnlyNext,state.found)
    assert.equal(s.startedBoth+s.startedOnlyNext,state.initiated)
    for(const q of ['B','S','X','SX']){
       assert.equal(s[q+'Alert']+s[q+'Normal']+s[q+'Held'],s.falseBase)
    }
 }
 await flip('stadium?view=warnings&clip=SNGS-120&arm=fallback&gate=hold')
 const current=()=>d.charts.find(v=>v.key===$('#sp-clip').value&&v.mode===$('#sp-mode').value)
 assert.deepEqual($$('[data-sp-probe]').map(e=>e.textContent),['이탈','이탈','충족','충족'])
 assert.equal($$('.sp-curve').length,3)
 assert.equal($$('.sp-graph [data-sp-goto]').length,60)
 assert.deepEqual($$('[data-sp-seek]').map(e=>e.textContent),['오경보 시작 · 30','놓친 지속 이탈 · 5','기본만 포착 · 3','추가 포착 · 1','기준 없는 시작 · 24'])
 $('#sp-play').click()
 $('.sp-graph [data-sp-goto="27"]').dispatchEvent(new w.MouseEvent('click',{bubbles:true}))
 assert.equal($('#sp-step').value,'27')
 assert.equal($('#sp-marker').getAttribute('transform'),'translate(372 0)')
 assert.equal($('#sp-play').getAttribute('aria-pressed'),'false')
 for(const category of ['fp','omitted','extra','gain','noRef']){
   $('[data-sp-seek="'+category+'"]').click()
   check()
   const c=current(),at=+$('#sp-step').value,i=+$('#sp-side').value
   const [truth,,filtered]=c.paths['depth/fallback/early'][i]
   const source=c.paths['depth/app/early'][i][1]
   if(['fp','noRef'].includes(category)){
     assert.equal(truth[at],category==='fp'?'N':'U')
     assert.equal(filtered[at],'Y')
     assert.ok(!at||filtered[at-1]!=='Y'||c.scenes[at-1]!==c.scenes[at])
   }else{
     const episode=truth.substring(at).match(/^Y{3,}/)[0]
     const reported=s=>s.slice(at,at+episode.length).includes('Y')
     assert.equal(reported(filtered),category==='gain')
     if(category==='extra')assert.ok(reported(source))
     if(category==='gain')assert.equal(reported(source),false)
   }
 }
 for(const scope of ['g7','test','valid','train','all']){
   change('#sp-scope',scope)
   for(const mode of ['detail','standard']){
     change('#sp-mode',mode)
     for(const metric of ['depth','width']){
       change('#sp-metric',metric)
       for(const link of ['early','audit']){
         change('#sp-link',link)
         const isCurrent=q=>q.mode===mode&&q.metric===metric&&q.scope===scope&&q.link===link&&q.arm==='fallback'&&q.gate==='hold'
         const g=d.groups.find(isCurrent),r=d.explain.rows.find(isCurrent)
         for(const [k,n]of Object.entries({fp:g.falseStart,noRef:g.openStart,omitted:g.episodes-g.found,extra:r.foundOnlyBase,gain:r.foundOnlyNext})){
            const el=$('[data-sp-seek="'+k+'"]')
            assert.equal(el.disabled,!n)
            assert.ok(el.textContent.endsWith(' · '+n.toLocaleString('ko-KR')))
         }
       }
     }
   }
 }
})


test('camera readiness uses a shared reference and all recording rows drill into the matching condition',
     {skip:focused||!summary.evidence.other.syncFullApp},async()=>{
 const ev=summary.evidence.other
 const totals=k=>[ev[k].hit,ev[k].reported,ev[k].target]
 assert.deepEqual(totals('syncFullApp'),[205,5042,8820])
 assert.deepEqual(totals('syncFullFallback'),[1778,5042,8820])
 assert.deepEqual(totals('syncCommon6Fallback'),[886,2533,4410])
 const base=Object.fromEntries(ev.syncFullApp.values.map(q=>[q.unit,q.hit]))
 assert.deepEqual(base,{7:1,8:0,11:204})
 const routes=async k=>{
    await flip('evidence?key='+k+'&sort=name')
    return $$('#ev-table a').map(a=>[a.textContent,a.hash.slice(1)])
 }
 for(const name of Object.keys(ev).filter(q=>q.startsWith('sync'))){
    const links=await routes(name)
    assert.equal(links.length,3)
    assert.equal(ev[name].kind,'readiness')
    assert.match($('#ev-results').textContent,/동시 포착/)
    assert.match($('#ev-table').textContent,/전체 시점/)
    for(const [id,href]of links){
        await flip(href)
        assert.equal($('#study-effect').hidden,false)
        assert.equal($('#cp-group').value,'game-'+id)
        assert.equal($('#cp-view').value,name.includes('Common10')?'common10':name.includes('Common6')?'common6':'full')
        assert.equal($('#cp-method').value,'fallback')
    }
 }
 for(const [key,field,prefix]of [['standardplayer','st-ground-group','g'],['warnDepthFallbackHold','sp-scope','g'],
           ['tnHitDetail','tn-game',''],['tnRouteAuto','tn-game',''],['codecQ91','codec-subject',''],['detailid','st-ground-group','g']]){
    if(!ev[key])continue
    const links=await routes(key)
    assert.ok(links.length>0)
    const [name,target]=links.at(-1)
    await flip(target)
    assert.equal($('#'+field).value,prefix+name)
    if(key==='detailid')assert.equal($('#st-ground-mode').value,'detail')
    if(key==='tnHitDetail')assert.equal($('#tn-mode').value,'detail')
    if(key==='warnDepthFallbackHold')assert.equal($('#sp-gate').value,'hold')
 }
 await flip('stadium?view=ground&group=toString&mode=__proto__')
 assert.equal($('#st-ground-group').value,'test')
 assert.equal($('#st-ground-mode').value,'standard')
})


test('guides lead to the selected sport, study, and condition in both portable reports',async()=>{
 const wanted=focused?'MightySports-Football-Audit.html':'real-validation/index.html'
 const anchors=new Set()
 for(const name of ['README.md','REAL_RESULTS.md']){
    const text=readFileSync(path.join(here,name),'utf8')
    const rx=/\]\(\.\.\/reports\/([A-Za-z0-9./_-]+\.html)#([^)]+)\)/g
    for(const [,file,key]of text.matchAll(rx)){
       if(wanted===file)anchors.add(key)
    }
 }
 assert.ok(anchors.size>25)
 const failures=[]
 for(const value of anchors){
   const [name,query]=value.split('?'),params=new URLSearchParams(query)
   if(preview&&!summary.codec&&['codec','codecFile','codecQ91','codecQ95'].includes(params.get('view')||params.get('key')))continue
   if(preview&&!summary.markVideo?.groups.test.parts.common10&&params.get('pace')==='common10')continue
   if(preview&&params.get('view')==='jersey'&&!summary.ground?.numbers?.includes(params.get('mode')))continue
   if(preview&&params.get('view')==='film'&&!summary.restartVideo?.some(r=>r.method===params.get('movie')))continue
   await flip(value)
   const ok=(element,actual,expected)=>{if(actual!==expected)failures.push([value,element,actual,expected])}
   ok('page',$('nav [aria-current]').hash,'#'+name)
   if(params.has('tab'))ok('tab',$('[data-analysis][aria-pressed="true"]')?.dataset.analysis,params.get('tab'))
   if(params.has('view')&&name!=='football')ok('study',$('[data-study-view][aria-pressed="true"]')?.dataset.studyView,params.get('view'))
   if(name==='evidence'&&params.has('key'))ok('metric',$('#ev-key').value,params.get('key'))
   if(name==='stadium'&&params.get('view')==='warnings')for(const [k,v]of params){
      if(k!=='view')ok(k,$('#sp-'+k)?.value,v)
   }
   if(name==='tennis'&&params.get('view')==='broadcast')for(const [k,field]of [['setup','mode'],['topic','topic']]){
       if(params.has(k))ok(k,$('#tn-'+field)?.value,params.get(k))
   }
   if(name==='stadium'&&params.get('view')==='subjects'&&params.has('topic')){
      ok('topic',$('#photo-topic')?.value,params.get('topic'))
   }
   if(name==='tennis'&&params.get('view')==='codec')for(const [k,field]of [['clip','subject'],['quality','quality']]){
       if(params.has(k))ok(k,$('#codec-'+field)?.value,params.get(k))
   }
   if(name==='stadium'&&['jersey','ground','shapes'].includes(params.get('view')))for(const k of ['group','mode']){
       if(params.has(k))ok(k,$('#st-'+params.get('view')+'-'+k)?.value,params.get(k))
   }
   if(name==='football'&&params.get('tab')==='restart'&&params.get('view')==='film'){
       ok('movie tab',$('[data-rs][aria-pressed="true"]')?.dataset.rs,'film')
       for(const k of ['movie','subset','gate','window'])if(params.has(k))ok(k,$('#rs-'+k)?.value,params.get(k))
   }
   if(name==='projection'&&params.get('view')==='effect')for(const [k,field]of [['new','method'],['pace','view'],['group','group']]){
      if(params.has(k))ok(k,$('#cp-'+field)?.value,params.get(k))
   }
 }
 assert.deepEqual(failures,[])
})

