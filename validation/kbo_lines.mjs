// Preserve ordering and identity checks on the browser's archive parser.
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
const {parseArchive} = await import(pathToFileURL(process.argv[2]))
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const {game,batters,pitchers} = parseArchive(line)
  process.stdout.write(JSON.stringify({id:game.id,batters,pitchers})+'\n')
}
