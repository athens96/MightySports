/** Compare an untouched automatic log with an independently collected reference. */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { validate, empty, checkReference, compareReference, attachReference } from '../web/match.mjs'

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string', short: 'o' },
      confirm: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help || positionals.length !== 2) {
    console.log('node tools/verify.mjs 분석.json 경기표.json [-o 대조본.json] [--confirm]')
    return values.help ? 0 : 1
  }
  const files = positionals.map((f) => resolve(f))
  const [record, sheet] = await Promise.all(files.map(async (f) => JSON.parse(await readFile(f, 'utf8'))))
  validate(record)
  checkReference(sheet)
  if (values.confirm && !values.output) throw Error('--confirm을 쓰려면 -o로 새 JSON 경로를 지정하세요.')
  const edits = record.edits || empty()
  const game = { ...record, settings: { ...record.settings } }
  if (edits.teams) [game.settings.home, game.settings.away] = edits.teams
  const result = compareReference(game, sheet)
  const score = result.predicted?.join(' – ') || '미확인'
  console.log(game.settings.home, 'vs', game.settings.away, '·', sheet.title)
  console.log('영상', score, '· 경기표', sheet.score.join(' – '), result.sameScore ? '· 점수 일치' : '· 확인 필요')
  if (sheet.goals) {
    console.log(
      '팀·선수·시각 일치',
      result.exact + '/' + result.matches.length,
      '· 추가 관측',
      result.extra.length
    )
    for (const { actual, expected, status } of result.matches)
      console.log(
        expected.minute + '′',
        expected.player,
        '·',
        status,
        '·',
        actual?.minute || '–',
        actual?.player || '–'
      )
  }
  if (values.output) {
    const dest = resolve(values.output)
    if (files.includes(dest) || extname(dest).toLowerCase() !== '.json')
      throw Error('별도 JSON 경로를 지정하세요.')
    const reviewed = attachReference(game, edits, sheet, { confirm: values.confirm })
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, JSON.stringify(validate({ ...record, edits: reviewed })))
    console.log(values.confirm ? '경기표로 종료 확인' : '경기표 연결', dest)
  }
  return result.sameScore && result.exact === result.matches.length && !result.extra.length ? 0 : 2
}
try {
  process.exitCode = await main()
} catch (e) {
  console.error('대조 실패 · ' + e.message)
  process.exitCode = 1
}
