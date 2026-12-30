// Appended to the common motion runner up to and including advance() by clock_follow.py.
// Compare the same requested moments while varying the time at which we display them.
const waits=[0,4,8, fps===5?11:9, fps===5?13:11,16]
assert.deepEqual(waits,info.waits)
const targets=clock.length-16-25
const ncols=span*waits.length
const movies=waits.map(()=>make([]))
const sampleTicks=new Map(Array.from(selected,k=>[clock[k],k]))
const checks=new Map()
for(let i=0;i<9;i++)checks.set(25+Math.floor(((i*7)%9+.1)*targets/9),null)
const dest=openSync(destination,'wx')
let written=0
const buffer=new Float32Array(ncols*chunk)
const updates=new Int32Array(targets*waits.length)
try{
  for(let start=25;start<clock.length-16;start+=chunk){
    const total=Math.min(chunk,clock.length-16-start)
    buffer.fill(0)
    for(let i=0;i<total;i++){
      const j=start+i
      for(let k=0;k<waits.length;k++){
        const tick=j+waits[k],poll=tick-tick%8,r=movies[k]
        advance(r,clock[poll])
        const newest=sampleTicks.get(r.frames.at(-1).t),read=Math.min(j,newest)
        assert.ok(Number.isInteger(read)&&read>=0&&newest<=poll)
        updates[(j-25)*waits.length+k]=read
        smooth(buffer,i*ncols+k*span,r,clock[read])
      }
      if(checks.has(j))checks.set(j,buffer.slice(i*ncols,(i+1)*ncols))
    }
    const bin=Buffer.from(buffer.buffer,0,total*ncols*4)
    let sent=0
    while(sent<bin.length){
      const count=writeSync(dest,bin,sent,bin.length-sent)
      assert.ok(count>0)
      sent+=count
    }
    written+=total
  }
}finally{closeSync(dest)}
assert.equal(written,targets)
for(const [j, expected]of checks){
  const actual=new Float32Array(ncols)
  for(const [k,wait]of waits.entries()){
    const upto=j+wait-(j+wait)%8
    const end=frameIndex(samples,clock[upto])+1
    const copy=make(samples.slice(0,end))
    assert.ok(copy.frames.at(-1).t<=clock[upto])
    smooth(actual,k*span,copy,Math.min(clock[j],copy.frames.at(-1).t))
  }
  assert.deepEqual(actual,expected,'source state after poll')
}
assert.equal(hash(),first)
const file=openSync(path.join(dir,'used'),'wx')
try{
  const data=Buffer.from(updates.buffer)
  assert.equal(writeSync(file,data),data.length)
}finally{closeSync(file)}
console.log(JSON.stringify({targets,waits,checks:checks.size}))
