// Process a half in the running app. Reference and season data never enter this process.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const moduleAt=name=>import(pathToFileURL(path.join(process.argv[2],name+'.mjs')))
const { empty }=await moduleAt('match')
const { playerFeatures,trackIndex,tacticSequences }=await moduleAt('tactics')
const r=JSON.parse(fs.readFileSync(0,'utf8'))
const ed=empty(), start=r.frames[0].t, t=r.frames.at(-1).t, scene=r.frames[0].scene
const ix=trackIndex(), cards=tacticSequences(r,ed,t)
const cuts=Math.ceil((t-start+1/r.fps-1e-8)/300)
const distance=(p,q)=>Math.hypot(p[7]-q[7],p[8]-q[8])
function raw(){
 return {points:0,visible:0,tracked:0,under:0,metres:0,connections:0,zones:[0,0,0]}
}
function review(id,ticks){
 const windows=Array.from({length:cuts},raw), tally=raw()
 let prev,anchor,local
 for(const i of ticks){
   const f=r.frames[i],p=f.p.find(a=>a[0]===id)
   const slot=Math.floor((f.t-start+1e-7)/300), win=windows[slot]
   const current={i,t:f.t,p,slot}
   tally.points++;win.points++
   if(p[7]<0||p[7]>105||p[8]<0||p[8]>68)continue
   if(f.scene!==scene||p.length!==9)throw Error('invalid frame')
   const lane=p[8]<68/3?0:p[8]>136/3?2:1
   for(const row of [tally,win]){
     row.visible++
     row.zones[lane]++
   }
   const dt=f.t-(prev?.t??0)
   if(!prev||prev.i+1!==i||dt>1.55/r.fps||distance(prev.p,p)>1.25+12*dt){
     anchor=current
     local=current
   }
   if(local.slot!==slot)local=current
   function step(x,tot){
     const span=f.t-x.t
     if(span<.45)return x
     const moved=distance(p,x.p)
     if(moved<=span*12+1){
       tot.tracked+=span
       if(moved>=.65)tot.metres+=moved
       else tot.under+=moved
       tot.connections++
     }
     return current
   }
   anchor=step(anchor,tally)
   local=step(local,win)
   prev=current
 }
 return {windows,tally}
}
const players=[]
for(const [id,ticks]of ix(r,t)){
 const team=r.frames[ticks[0]].p.find(q=>q[0]===id)[1]
 const obj=playerFeatures({r,ed,t,team,samples:[],last:null},id,cards,ix,scene)
 const {windows,tally}=review(id,ticks)
 if(!obj){
  if(tally.visible)throw Error('missing feature '+id)
  continue
 }
 const {visible,zones,flank,tracked,distance,held,marked,passes,received,short,shots,recoveries,losses}=obj
 if(visible!==tally.visible || String(zones)!==String(tally.zones) || Math.abs(tally.tracked-tracked)>1e-6 ||
    (tracked>=1)!==(distance!=null) || (distance!=null&&Math.abs(distance-tally.metres)>1e-6))
   throw Error('different activity total '+id)
 players.push({id,team,visible,zones,flank,tracked,distance,held,marked,passes,received,short,shots,recoveries,losses,
    under:tally.under,points:tally.points,connections:tally.connections,windows})
}
process.stdout.write(JSON.stringify({scene,start,end:t,ticks:r.frames.length,cuts,players}))

