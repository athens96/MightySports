// Measure how long a two-way question survives, and whether a selection
// is ever resolved. These simulated clicks do not measure viewer skill.
import {nextChoice} from '../web/watch-choice.mjs'

function compare(delay,byKind) {
  const left=nextChoice(),right=nextChoice()
  let opening,wall0,done
  return (cue,frame,wall)=>{
    if(!frame.view && !opening && !left.history().length)return
    left.update(cue,frame)
    right.update(cue,frame)
    const item=left.display(),alt=right.display()
    if(item?.asked!==alt?.asked || item?.kind!==alt?.kind)
      throw Error('Choice changed what was offered')
    if(item && item.picked==null) {
      if(opening!==item){opening=item;wall0=wall}
      if(wall-wall0>=delay-.000001) {
        if(item.asked>cue.t || item.actual!=null || item.shown!=null || !item.question ||
           !left.choose(0,cue.t) || !right.choose(1,cue.t))throw Error('Invalid choice at '+cue.t)
        const k=byKind[item.kind]??={picked:0,decided:0,first:0,second:0,held:0,pending:0,reasons:{}}
        k.picked++
        k.pending++
      }
    }
    const row=left.history()[0]
    if(!row || row===done)return
    const b=right.history()[0]
    if(!b || row.actual!==b.actual || row.reason!==b.reason || row.receiver!==b.receiver ||
       row.shown!==b.shown || row.asked!==b.asked || row.pickedAt!==b.pickedAt ||
       !(row.asked<=row.pickedAt && row.pickedAt<=row.shown && row.shown<=cue.t))
      throw Error('Selections yielded different evidence or impossible timing')
    const k=byKind[row.kind]
    if(--k.pending<0)throw Error('A selection was counted twice')
    if(row.actual==null) {
      if(!row.reason || row.agrees!=null || b.agrees!=null)throw Error('Unconfirmed result was scored')
      k.held++
      k.reasons[row.reason]=(k.reasons[row.reason]??0)+1
    }else{
      if(!row.evidence || row.evidence.shown!==row.shown || row.evidence.cue.at>row.shown ||
         row.agrees!==(row.actual===0) || b.agrees!==(row.actual===1) || row.agrees===b.agrees)
        throw Error('Incorrectly classified selection')
      k.decided++
      k[row.agrees?'first':'second']++
    }
    done=row
  }
}

export function choiceAudit() {
  const counts={instant:{},after400ms:{}}
  let instant,thought,at,time
  function reset() {
    instant=compare(0,counts.instant)
    thought=compare(.4,counts.after400ms)
    time=at=-Infinity
  }
  reset()
  function update(cue,tick,wall=cue.t) {
    if(!Number.isFinite(wall) || !Number.isFinite(cue.t) || wall<time || cue.t<at)
      throw Error('Non-monotonic choice clock')
    time=wall
    at=cue.t
    instant(cue,tick,wall)
    thought(cue,tick,wall)
  }
  return {update,reset,result:()=>counts}
}
