/** Render the same Korean report and CSV files as the local viewer. */
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { basename, dirname, extname, resolve } from 'node:path'
import { validate, empty, aggregate, reportFile, csv, positionCSV, contactCSV } from '../web/match.mjs'

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      output: { type: 'string', short: 'o' },
      positions: { type: 'boolean' },
      contacts: { type: 'boolean' },
      strategy: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    },
    allowPositionals: true
  })
  if (values.help || positionals.length !== 1) {
    console.log('node tools/report.mjs 경기.json [-o reports/경기] [--positions] [--contacts] [--strategy]')
    return values.help ? 0 : 1
  }
  const file = resolve(positionals[0])
  const dest = resolve(values.output || 'reports/' + basename(file, extname(file)))
  const data = validate(JSON.parse(await readFile(file, 'utf8')))
  const edits = data.edits || empty()
  if (edits.teams) [data.settings.home, data.settings.away] = edits.teams
  await mkdir(dirname(dest), { recursive: true })
  await writeFile(dest + '.html', reportFile(data, edits))
  await writeFile(dest + '.csv', csv(data, edits))
  if (values.positions) await writeFile(dest + '-positions.csv', positionCSV(data, edits))
  if (values.contacts) await writeFile(dest + '-contacts.csv', contactCSV(data, edits))
  const state = aggregate(data, edits)
  console.log(data.settings.home, (state.final || state.score)?.join(' – ') || '점수 미확인', data.settings.away)
  console.log(state.winner, '· 기록', state.list.length + '건', '· 검토 대기', state.pending + '건')
  console.log(dest + '.html', dest + '.csv', values.positions ? dest + '-positions.csv' : '')
  if (values.contacts) console.log(dest + '-contacts.csv')
  if (values.strategy) {
    const { strategyReview, strategyHTML, styleCSV } = await import('../web/strategy-report.mjs')
    const { ledgerCSV } = await import('../web/progression.mjs')
    const { transitionCSV } = await import('../web/transitions.mjs')
    const { controlCSV } = await import('../web/control-review.mjs')
    const { runCSV } = await import('../web/runs.mjs')
    const { data: report, detail } = strategyReview(data, edits)
    const prefix = dest + '-strategy'
    await writeFile(prefix + '.html', strategyHTML(report))
    await writeFile(prefix + '.json', JSON.stringify(report, null, 2) + '\n')
    for (const side of ['H', 'A']) {
      const { legs, losses, runs, styles, controls } = detail[side]
      await writeFile(prefix + '-' + side + '-controls.csv', controlCSV(controls))
      await writeFile(prefix + '-' + side + '-styles.csv', styleCSV(styles))
      await writeFile(prefix + '-' + side + '-passes.csv', ledgerCSV(legs))
      await writeFile(prefix + '-' + side + '-transitions.csv', transitionCSV(losses))
      await writeFile(prefix + '-' + side + '-wings.csv', runCSV(runs))
    }
    console.log('전술 리포트 ·', prefix + '.html', prefix + '.json')
  }
  return 0
}
try {
  process.exitCode = await main()
} catch (err) {
  console.error('리포트 생성 실패 · ' + err.message)
  process.exitCode = 1
}
