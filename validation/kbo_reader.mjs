// Load the same converted games through the broadcast verifier's archive parser.
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
const {parseArchive} = await import(pathToFileURL(process.argv[2]))
const sum = (rows,key) => rows.reduce((n,p)=>n+p[key],0)
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  try {
    const {game,events,batters,pitchers} = parseArchive(line)
    const totals = {}
    for (const k of ['ab','hits','hr','bbh','so']) totals[k]=sum(batters,k)
    for (const k of ['pitches','outs','bf']) totals[k]=sum(pitchers,k)
    const scoring = events.filter(e=>e.scorers.length)
    const row={
      id:game.id,away:game.away,home:game.home,score:game.score,winner:game.winner,
      slots:events.length,batters:batters.length,pitchers:pitchers.length,scoring:scoring.length,
      unresolvedScorer:scoring.filter(e=>e.scorers.some(n=>n==='득점자 미확인')).length,
      unresolvedRbi:scoring.filter(e=>e.rbi==null).length,
      runnerOut:events.filter(e=>e.note?.includes('다음 투구 전 주자 아웃')).length,
      totals
    }
    process.stdout.write(JSON.stringify(row)+'\n')
  } catch(err) {
    process.stdout.write(JSON.stringify({error:String(err.message)})+'\n')
  }
}

