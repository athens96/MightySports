// The runner receives only the public clock, the 5/10 Hz grid and its sampled observations.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, openSync, closeSync, writeSync } from 'node:fs'
import { endianness } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [base,dir,destination] = process.argv.slice(2)
assert.equal(endianness(),'LE')
const moduleFile=n=>pathToFileURL(path.join(base,n+'.mjs')).href
const {fieldMotion}=await import(moduleFile('motion'))
const {interpolate}=await import(moduleFile('pitch'))
const {frameIndex}=await import(moduleFile('match'))
const info=JSON.parse(readFileSync(path.join(dir,'meta.json'),'utf8'))
const {fps,slots,half}=info
const bytes=(n,A)=>{
  const data=readFileSync(path.join(dir,n))
  assert.equal(data.byteLength%A.BYTES_PER_ELEMENT,0)
  return new A(data.buffer,data.byteOffset,data.byteLength/A.BYTES_PER_ELEMENT)
}
const clock=bytes('clock',Float64Array),selected=bytes('selected',Int32Array),xy=bytes('input',Float64Array)
assert.ok(fps===5||fps===10)
assert.ok(half===1||half===2)
assert.ok(clock.length>1 && selected[0]===0)
assert.equal(xy.length,selected.length*slots.length*2)
const settings={start:clock[0],end:clock.at(-1),skip:[]}
const make=frames=>({settings,fps,info:{sampleWidth:1050,sampleHeight:680},frames})
const edits={skip:[]}
const samples=Array.from(selected,(n,i)=>{
  assert.ok(n<clock.length&&(i===0||n>selected[i-1]))
  const t=clock[n],p=[]
  let b=[]
  for(let j=0;j<slots.length;j++){
    const k=(i*slots.length+j)*2,x=xy[k],y=xy[k+1]
    if(!Number.isFinite(x)){
      assert.ok(Number.isNaN(x)&&Number.isNaN(y))
      continue
    }
    assert.ok(Number.isFinite(y))
    if(!j){b=[x*10,y*10,1,'coordinates',x,y];continue}
    const [team,role]=slots[j]
    p.push([j,team,role,Math.round(10*x)-4,Math.round(10*y)-13,Math.round(10*x)+4,Math.round(10*y),x,y])
  }
  return {t,p,b,scene:half,period:half===1?'전반':'후반',state:'play',map:true,owner:null}
})
const hash=()=>{
  const h=createHash('sha256')
  for(const f of samples)h.update(JSON.stringify(f)+'\n')
  return h.digest('hex')
}
const first=hash()
const source=make(samples),now=make([]),buffered=make([])
const fields=4,span=fields*slots.length,chunk=1024,arms=['linear','edge','buffer','review']
const width=span*arms.length
const rows=new Float32Array(chunk*width)
function writeAt(output,offset,id,point,alpha,notes){
  if(!(id>=0&&id<slots.length&&Number.isFinite(point[0]+point[1])&&alpha>0&&alpha<=1))
    throw new Error('Invalid motion output')
  const base=offset+id*fields
  if(output[base+2]!==0)throw new Error('Duplicate identity')
  output[base]=point[0]
  output[base+1]=point[1]
  output[base+2]=alpha
  output[base+3]=notes
}
function plain(output,offset,record,t){
  const f=interpolate(record,edits,t)
  if(!f||f.state!=='play'||!f.map||f.scene!==half)throw new Error('Missing input at '+t)
  if(f.b.length===6)writeAt(output,offset,0,f.b.slice(4),1,0)
  for(const p of f.p)writeAt(output,offset,p[0],p.slice(7),1,0)
}
const mark=v=>(v.held?1:0)+(v.bridged?2:0)
function smooth(output,offset,record,t){
  const result=fieldMotion(record,edits,t)
  if(!result||result.scene!==half)throw new Error('Empty motion view at '+t)
  const {bodies,ball}=result
  if(ball)writeAt(output,offset,0,ball.point,ball.alpha,mark(ball))
  for(const [id,b]of bodies){
    if(b.brief)continue
    writeAt(output,offset,id,[b.point[7],b.point[8]],b.alpha,mark(b))
  }
}
function advance(record,time){
  let n=record.frames.length
  while(n<samples.length && samples[n].t<=time+1e-8)record.frames.push(samples[n++])
  if(n===0||record.frames.at(-1).t>time+1e-8||n<samples.length&&samples[n].t<=time+1e-8)
    throw Error('Prefix violates the clock')
}
const probes=new Map()
function choose(n){
  if(n>=0 && n<clock.length)probes.set(n,null)
}
for(const n of [1,9,0,26,16,3,6,clock.length-1,clock.length-3])choose(n)
for(let j=0;j<24;j++)choose(Math.floor(((j*19)%24+.35)*clock.length/24))
const fd=openSync(destination,'wx')
let frames=0
try{
  for(let start=0;start<clock.length;start+=chunk){
    rows.fill(0)
    const count=Math.min(chunk,clock.length-start)
    for(let i=0;i<count;i++){
      const j=i+start,t=clock[j],offset=width*i
      advance(now,t)
      advance(buffered,t+.2)
      plain(rows,offset,source,t)
      smooth(rows,offset+span,now,t)
      smooth(rows,offset+span*2,buffered,t)
      smooth(rows,offset+span*3,source,t)
      if(probes.has(j))probes.set(j,rows.slice(offset,offset+width))
    }
    const bytes=Buffer.from(rows.buffer,0,count*width*4)
    let sent=0
    while(sent<bytes.length){
      const n=writeSync(fd,bytes,sent,bytes.length-sent)
      assert.ok(n>0)
      sent+=n
    }
    frames+=count
  }
}finally{closeSync(fd)}
// Non-monotone seeks on complete and physically sliced recordings must agree.
for(const [j,expected]of probes){
  const t=clock[j],actual=new Float32Array(width)
  plain(actual,0,source,t)
  for(const [i,wait]of [0,.2].entries()){
    const end=frameIndex(samples,t+wait)+1
    const local=make(samples.slice(0,end))
    assert.ok(local.frames.at(-1).t<=t+wait+1e-8)
    smooth(actual,(i+1)*span,local,t)
  }
  smooth(actual,span*3,source,t)
  assert.deepEqual(actual,expected,'Mismatched seek at '+t)
}
assert.equal(first,hash())
console.log(JSON.stringify({frames,observed:samples.length,bodies:slots.length-1,probes:probes.size,arms,fields,half,fps}))

