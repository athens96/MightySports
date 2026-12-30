// Binary ORT heat maps go through the production JavaScript postprocessor.
import {pathToFileURL} from 'node:url'
const {peaks,ballRows} = await import(pathToFileURL(process.argv[2]))
const count = ballRows/2*480
let slab = new Float32Array(count)
let bytes = Buffer.from(slab.buffer)
let cursor=0
for await (const part of process.stdin) {
  for (let i=0;i<part.length;) {
    const size = Math.min(part.length-i,bytes.length-cursor)
    part.copy(bytes,cursor,i,i+size)
    i+=size
    cursor+=size
    if (cursor===bytes.length) {
      process.stdout.write(JSON.stringify(peaks(slab))+'\n')
      cursor=0
    }
  }
}
if (cursor) throw Error('incomplete heat map')

