// Produce the small, portable trace set from the audited local inputs.
// Includes only tracked positions and frame-local reach estimates, no play labels.
import {readFileSync,writeFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const [basket,license,tracknet,out]=process.argv.slice(2)
function verified(path,sha){
  const raw=readFileSync(path)
  const data=path.endsWith('.gz')?gunzipSync(raw):raw
  assert.equal(createHash('sha256').update(data).digest('hex'),sha,path)
  return data.toString('utf8')
}
const notice=verified(license,'61487d7c808239847755401b75efbfba1ed0568bf5e409b96e6273a1a8866824')
const games=JSON.parse(verified(basket,'27f4a945c287e9090115b8f198748ddb77c523fd004cd79afe172e124ae3c367'))
function sequence(t){
  const clip=games.find(r=>r.frames[0].t<=t&&r.frames.at(-1).t>=t)
  const fps=25, start=Math.round((t-6)*fps)
  const selected=clip.frames.filter(f=>Math.round(f.t*fps)>=start && Math.round(f.t*fps)<=start+375)
  const ids=new Map(),n={A:0,B:0}
  assert.equal(selected.length,376)
  const frames=selected.map((f,i)=>{
    assert.equal(f.t,(start+i)/fps)
    assert.ok(f.status==='play' && f.players.length===10 && f.ball)
    const players=f.players.map(({id,side,x,y,q})=>{
      if(!ids.has(id))ids.set(id,side+(++n[side]))
      assert.ok(ids.get(id).startsWith(side))
      return {id:ids.get(id),side,x,y,q}
    })
    // Verify proximity using raw xy metres and height in feet before removing
    // the supplier's track numbers. This is not an official possession label.
    const ball=f.ball
    assert.equal(ball.source,'coordinates')
    const nearest=players.map(p=>({id:p.id,d:Math.hypot(p.x-ball.x,p.y-ball.y)})).sort((a,b)=>a.d-b.d)
    const touch=ball.z>=0 && ball.z<=8 && nearest[0].d<=1.15 && nearest[1].d>=nearest[0].d+.25
    const contact=touch?{id:nearest[0].id,q:.9,evidence:'reach'}:null
    assert.deepEqual(contact,f.contact && {...f.contact,id:ids.get(f.contact.id)})
    return {t:i/fps,scene:1,status:'play',players,ball,contact,rims:[]}
  })
  assert.deepEqual(n,{A:5,B:5})
  return {match:114086,start,attack:clip.config.attack,frames}
}
function singles(key,digest){
  const doc=JSON.parse(verified(join(tracknet,key,'detail.json'),digest))
  assert.equal(doc.key,key)
  assert.equal(doc.mode,'detail')
  return {match:key,frames:doc.frames.map(({t,scene,status,reason,align,players,ball,contact,rims})=>
    ({t,scene,status,reason,align,players,ball,contact,rims}))}
}
const scenes={
  closeout:sequence(728.4),fastbreak:sequence(1072.4),roll:sequence(4934.92),
  carrypass:sequence(807.36),openman:sequence(4660.76),
  cross:singles('02-08','8ce6c0b10affaa91fde513e226a0d5ffdbb67ea44a948685ef3af839a4d77025'),
  again:singles('07-04','6b5d1ef369db6a7ac1a5f57ce873d637ba3372a748f9a039662e8b7603844296')
}
const text=JSON.stringify({skillCornerLicense:notice,scenes}).replaceAll('},{"t":','},\n{"t":')
writeFileSync(out,text+'\n',{flag:'wx'})
