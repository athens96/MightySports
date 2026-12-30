/** Prepare real multi-part ACB tracking or consecutive independent tennis clips
 * for watch_duration. Never interpolate or add observations during breaks.
 * A combined tennis file is a playlist, not a match or rally reference.
 */
import {readFileSync, readdirSync,writeFileSync} from 'node:fs'
import {gunzipSync,gzipSync} from 'node:zlib'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

// Derive the intended UI state from match time. Advancing directly across a
// break should skip unobserved actions, never leave "mute" selected forever.
export function sessionAt(seconds) {
  const t = seconds % 600
  return {
    cinema: t < 510,
    team: t < 95 || t >= 285 ? 0 : t < 205 ? 1 : 2,
    level: t < 330 || t >= 450 ? 'all' : t < 430 ? 'key' : 'off',
    clean: t >= 390 && t < 410,
    map: t < 460 || t >= 482,
    explain: t >= 536 && t < 552
  }
}

export function stitch(rows, rate) {
 const tennis=rate!==undefined
 const fps=tennis?rate:rows[0]?.config?.fps
 if(!Number.isFinite(fps)||fps<=0||!rows.length)throw Error('missing input or fps')
 const sport=tennis?'tennis':'basketball'
 const config=tennis?{sport,fps,attack:0,match:'singles'}:rows[0].config
 const frames=[],edits=[]
 let attack=config.attack,scene=0
 for(const item of rows) {
   if(!item.frames?.length) throw Error('empty source')
   if(!tennis) {
     if(item.sport!==sport||fps!==item.config.fps||item.edits?.length)throw Error('incompatible track')
     if(attack!==item.config.attack) {
       attack=item.config.attack
       edits.push({type:'direction',sign:attack,t:item.frames[0].t})
     }
   }
   const shift=tennis? (frames.length?frames.at(-1).t+1/fps:0)-item.frames[0].t : 0
   let previous
   for(const frame of item.frames){
     const t=frame.t+shift
     if(!Number.isFinite(t)||t<0||frames.at(-1)?.t>=t)throw Error('invalid or overlapping times')
     if(!previous||previous.scene!==frame.scene)scene++
     frames.push({...frame,t,scene})
     previous=frame
   }
 }
 return {sport,config,teams:['A','B'],source:'file',fps,frames,edits,duration:frames.at(-1).t,parts:rows.length}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [input,output,mode,rate]=process.argv.slice(2)
 if(!input||!output||!output.endsWith('.json.gz'))throw Error('node watch_timeline.mjs <acb.json.gz|tracknet-replay> out.json.gz [auto 30]')
 const rows=mode?readdirSync(input).filter(k=>/^\d+(-\d+)?$/u.test(k)).sort()
  .map(k=>JSON.parse(readFileSync(join(input,k,mode+'.json')))):JSON.parse(gunzipSync(readFileSync(input)))
 const data=stitch(rows,mode?Number(rate):undefined)
 writeFileSync(output,gzipSync(JSON.stringify(data)),{flag:'wx'})
 console.log(data.sport,rows.length,'parts',data.frames.length,'samples',data.duration,'seconds')
}
