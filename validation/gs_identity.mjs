// Exercise the application's actual review-time filter without roster links or edits.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

const {shirtSuggestions,empty,frameIndex} = await import(pathToFileURL(process.argv[2]).href)
const result=[]
for(const {frames,hints,marks} of JSON.parse(readFileSync(0,'utf8'))){
  const shirts=hints.map((hint,index)=>({...hint,index}))
  const record={frames,shirts}
  const edit=empty()
  const observations=[]
  for(const until of marks){
    const last=frameIndex(frames,until)
    const before={frames:frames.slice(0,last+1),shirts:shirts.filter(r=>r.times.at(-1)<=until)}
    const present=shirtSuggestions(before,edit)
    assert.deepEqual(present,shirtSuggestions(record,edit,until))
    assert.ok(before.frames.at(-1).t<=until && (!frames[last+1] || frames[last+1].t>until))
    const shown=present.map(r=>{
      assert.deepEqual(r.times,hints[r.index].times)
      return r.index
    })
    observations.push({last,shown})
  }
  result.push(observations)
}
process.stdout.write(JSON.stringify(result))

