// Export the same collection clock used by the browser. No media is decoded.
import { readFile, writeFile, stat } from 'node:fs/promises'
import { loaders } from './sources.mjs'
import { extname } from 'node:path'
import { replayData, timelineCSV, sports } from '../web/library.mjs'

async function main([sport, src, dest, value, ...extra]) {
  if (
    !Object.hasOwn(sports, sport) ||
    !src ||
    !dest ||
    extname(dest).toLowerCase() !== '.csv' ||
    extra.length ||
    (value != null && (!Number.isFinite(+value) || +value < 0))
  ) {
    throw Error('node tools/timeline.mjs baseball|soccer 기록.json 시간표.csv [수집 종료 시각(초)]')
  }
  const size = (await stat(src)).size
  if (!size || size > 650 * 1024 * 1024) throw Error('650MB 이내의 분석 JSON이 필요합니다.')
  const input = { text: () => readFile(src, 'utf8') }
  const data = await replayData({ sport }, input, loaders)
  const csv = timelineCSV(sport, data, value == null ? Infinity : +value)
  await writeFile(dest, csv, { flag: 'wx' })
  console.log(sports[sport] + ' 수집 시간표 · ' + (csv.split('\n').length - 2) + '건 · ' + dest)
}
main(process.argv.slice(2)).catch((err) => {
  console.error(err?.code === 'EEXIST' ? '같은 이름의 파일이 이미 있습니다.' : err.message)
  process.exitCode = 1
})
