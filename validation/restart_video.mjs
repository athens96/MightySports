import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
const use=k=>import(pathToFileURL(path.join(process.argv[2],k+'.mjs')))
const {empty}=await use('match')
const {wallAt}=await use('tactics')
const ed=empty()
function run(q) {
  const {key,fps}=q
  const r={settings:{home:'H',away:'A',skip:[],start:0,end:0},events:[],frames:[],fps}
  const answers=q.rows.map(([frame,near])=>{
    if(!Number.isFinite(frame.t)||frame.t<r.settings.end)throw new Error('sample clock')
    r.frames.push(frame)
    r.settings.end=frame.t
    return [frame.owner,near].map(actor=>{
      const wall=wallAt(r,ed,frame.t,actor)
      return wall?.members??[]
    })
  })
  return {key,answers}
}
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  process.stdout.write(JSON.stringify(run(JSON.parse(line)))+'\n')
}

