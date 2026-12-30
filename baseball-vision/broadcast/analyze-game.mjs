import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyGame, practicePath, showProgress } from './verify.mjs'
import { practice } from './public/demo.mjs'
import { renderReport } from './export-report.mjs'
import { parseArchive } from './public/analysis.mjs'

try {
  const args = process.argv.slice(2)
  const from = args.indexOf('--resume')
  let source
  if (from >= 0) {
    if (!args[from + 1]) throw Error('--resume 다음에 저장 지점 파일을 지정하세요.')
    source = resolve(args[from + 1])
    args.splice(from, 2)
  }
  const [file, settings, output] = args
  const demo = file === '--practice'
  if ((!demo && (!file || !settings)) || args.length > (demo ? 2 : 3))
    throw new Error('npm run game -- 녹화파일 설정.json|--auto [저장폴더] [--resume 저장지점]')
  const profile = demo
    ? practice
    : settings === '--auto'
      ? { autoBoard: true }
      : JSON.parse(readFileSync(settings, 'utf8'))
  const folder = demo ? settings : output
  const root = folder ? resolve(folder) : fileURLToPath(new URL('../out/broadcast/', import.meta.url))
  mkdirSync(root, { recursive: true })
  const dest = mkdtempSync(join(root, demo ? 'practice-' : 'game-'))
  const destination = join(dest, 'resume.json.gz')
  const checkpoint =
    demo && !source
      ? undefined
      : {
          destination,
          source,
          onSave(frames) {
            console.error(
              '저장 지점 · ' + (frames ? Math.round(frames / 30) + '초' : '자막 완료') + ' · ' + destination
            )
          }
        }
  const data = await verifyGame(demo ? practicePath : file, profile, '', showProgress, checkpoint)
  if (demo) {
    data.sourceType = 'practice'
    data.example = true
  }
  const d = parseArchive(JSON.stringify(data))
  const json = join(dest, 'game.json'),
    html = join(dest, 'report.html')
  writeFileSync(json, JSON.stringify(d), { flag: 'wx' })
  console.log('검증기에서 열 기록 · ' + json)
  writeFileSync(html, renderReport(d), { flag: 'wx' })
  console.log('리포트와 수집 재생 · ' + html)
  const { final, description, turns, provisional } = d.scorecard
  if (final.score) {
    const [away, home] = final.score
    console.log(`${d.teams.away} ${away} 대 ${home} ${d.teams.home} · ${description}`)
  } else console.log('점수 미확인 · 동작 기록에서 투구와 선수 이동을 확인하세요.')
  console.log(`타자 자막 ${turns.length}구간 · 자막 잠정 ${provisional.pa}타석`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
