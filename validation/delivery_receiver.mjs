// Compare the same installed board and a single isolated route ablation in this process.
import {strict as assert} from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {registerHooks} from 'node:module'

const file=k=>pathToFileURL(path.join(process.argv[2],k+'.mjs')).href
const baseline=await import(file('tactics'))
const {empty}=await import(file('match'))
const target=file('tactics')+'?extra-crossing'
let copies=0
const hook=registerHooks({
  load(url,ctx,next){
    const result=next(url,ctx)
    if(url!==target)return result
    assert.equal(++copies,1)
    const text=fs.readFileSync(new URL(url),'utf8')
    const check='if (!e.reviewed && interruptedExchange(frames, ed, from, to, reception.t)) return null'
    assert.equal(text.split(check).length,2)
    const source=text.replace(check,check.replace('!e.reviewed',"!e.reviewed && !(e.type==='pass' && e.id.startsWith('new-'))"))
    return {...result,source}
  }
})
const test=await import(target)
hook.deregister()
assert.equal(copies,1)
const r=JSON.parse(fs.readFileSync(0,'utf8'))
const ed=empty()
const groups=items=>items.map(x=>x.id).sort()
const styles=new Set(['keeper','direct','switch','wing','escape','backThree','tiki'])
const mask=q=>q.criteria.map(s=>s.pass==null?'-':s.pass?'1':'0').join('')
const names=Object.keys(baseline.tacticalStyles)
const choices=[1,9,11]
const active=new Set(['switch','escape'])
const coverage=baseline.passCoverage

function nearest(f,flow){
  const carrier=f.p.find(p=>p[0]===flow.to)
  assert.ok(carrier&&carrier[1]===flow.team&&carrier[7]===flow.b[0]&&carrier[8]===flow.b[1])
  const others=f.p.filter(p=>p[1]!==flow.team&&['H','A'].includes(p[1])&&p[2]!=='ref'&&p.length===9)
  const measure=p=>Math.hypot(p[7]-carrier[7],p[8]-carrier[8])
  const direct=Math.min(...others.map(measure))
  assert.equal(flow.after,direct<=6?direct:undefined)
  const inside=others.filter(p=>p[7]>=0&&p[7]<=105&&p[8]>=0&&p[8]<=68)
  const gap=inside.length?Math.min(...inside.map(measure)):null
  return {n:inside.length,measured:others.length,gap,after:flow.after??null}
}

function judge(ctx,cards,event,library){
  const owner=cards.find(c=>c.flows.some(p=>p.id===event.id))
  const flow=owner?.flows.find(p=>p.id===event.id)
  const run=items=>library.tacticalComparison(ctx,items,{direction:0,includeFormation:false})
  const a=run(cards)
  const single=flow?run([{...owner,flows:[flow]}]):null
  const top=a.ranked[0]?.matched||0
  const scores=q=>Object.fromEntries((q?.profiles||[]).filter(p=>styles.has(p.id)).map(p=>[p.id,mask(p)]))
  const route=flow?{a:flow.a,b:flow.b,start:flow.start,end:flow.end,covered:!coverage(ctx.samples,flow)}:null
  const answer={direction:a.direction,ready:Boolean(a.profiles.length),top,best:groups(a.ranked.filter(p=>p.matched===top)),
    eligible:groups(a.ranked),conditions:scores(a),separate:scores(single),
    alone:single?groups(single.ranked.filter(p=>styles.has(p.id))):[]}
  return {answer,route}
}
function compact(q){
  const a=q.answer
  return {best:a.best,eligible:a.eligible.filter(k=>active.has(k)),alone:a.alone.filter(k=>active.has(k))}
}

function assess(game,e,library,buffer){
  const end=e.known
  const cards=library.tacticSequences(game,ed,end,{since:end-8.01})
  const ctx=library.observedMoment(game,ed,end,e.side,cards,buffer)
  const present=judge(ctx,cards,e,library)
  const seen=compact(present)
  const extra=new Map()
  let measured=null
  for(const c of cards){
    for(const p of c.flows){
      if(!p.pass)continue
      assert.ok(p.end<=e.known&&p.known<=e.known)
      const frame=atTime(game.frames,p.end)
      assert.equal(frame.scene,e.scene)
      const q=nearest(frame,p)
      if(p.id===e.id)measured=q
      if(q.after==null&&q.n>0&&q.n<=11&&q.measured<=11)extra.set(p.id,q)
    }
  }
  const stored=new Map()
  const attempts=choices.map(minimum=>{
    const permitted=[...extra].filter(([id,q])=>q.n>=minimum).map(([id])=>id)
    if(!permitted.length)return seen
    const key=JSON.stringify(permitted)
    if(stored.has(key))return stored.get(key)
    const display=cards.map(c=>({...c,flows:c.flows.map(p=>permitted.includes(p.id)?{...p,after:extra.get(p.id).gap}:p)}))
    const result=judge(ctx,display,e,library)
    assert.deepEqual(result.route,present.route)
    assert.deepEqual(result.answer.eligible.filter(k=>!active.has(k)),present.answer.eligible.filter(k=>!active.has(k)))
    const output=compact(result)
    stored.set(key,output)
    return output
  })
  assert.equal(Boolean(measured),Boolean(present.route))
  return {...present,measured,attempts:[seen,...attempts]}
}

function atTime(frames,t){
  let low=0,high=frames.length
  while(low<high){
    const middle=(low+high)>>1
    if(frames[middle].t<t)low=middle+1
    else high=middle
  }
  assert.equal(frames[low]?.t,t)
  return frames[low]
}
const withExtra=r.events.filter(e=>e.id.startsWith('new-'))
const affected=e=>withExtra.some(q=>q.known<=e.known)
const readers=[baseline,test].map(lib=>lib.observationBuffer(r.fps))
function compare(game,e,read){
  const a=assess(game,e,baseline,read[0])
  const b=affected(e)?assess(game,e,test,read[1]):a
  if(!e.id.startsWith('new-'))assert.deepEqual(a.route,b.route)
  return {id:e.id,route:a.route,seen:a.answer,original:a.attempts,experimental:b.attempts,
     measured:a.measured,observations:b.measured}
}
let checks=0
const results=[]
for(const e of r.events){
  if(e.type!=='pass')continue
  const outcome=compare(r,e,readers)
  if(results.length%25===0){
    const limited={...r,frames:r.frames.filter(f=>f.t<=e.known),events:r.events.filter(x=>x.known<=e.known)}
    assert.deepEqual(compare(limited,e,[baseline,test].map(lib=>lib.observationBuffer(r.fps))),outcome)
    checks++
  }
  results.push(outcome)
}
process.stdout.write(JSON.stringify({results,checks,names}))
