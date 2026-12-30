/** Produce local review artifacts with no remote dependencies or source images. */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { build } from 'esbuild'
import { chronicle, inspectCourt, eventCsv, rosterCsv, planCsv, exchangeCSV } from '../web/court-analysis.mjs'
import { readCourt, isCourt, toCsv } from '../web/court-schema.mjs'
import { buildSummary } from '../web/court-summary.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { recordingFor } from '../web/court-scenes.mjs'

const web = new URL('../web/', import.meta.url)
const read = async (key) => readFile(new URL(key, web), 'utf8')
const escape = (value) => JSON.stringify(value).replaceAll('<', '\\u003c')

export async function portableCourt(data, { t } = {}) {
  return isolatedReview({ data: readCourt(data), t })
}

// Public bundled samples only. Normal review exports never read a movie.
export async function portableExample(sport, { t } = {}) {
  if (!isCourt(sport)) throw Error('농구 또는 테니스 예시를 선택하세요.')
  const clips = {}
  let media = ''
  for (const angle of sport === 'basketball' ? ['side', 'top'] : ['side']) {
    const { id } = recordingFor(sport, angle)
    clips[id] = readCourt(await read('court-' + id + '.json'))
    const bytes = await readFile(new URL('court-' + id + '.mp4', web)).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!bytes?.length) continue
    media +=
      '<script type="application/octet-stream" id="clip-' + id + '">' + bytes.toString('base64') + '</script>'
  }
  return isolatedReview(
    { clips, sport, t: t ?? (sport === 'basketball' ? 15.6 : 11.3), team: sport === 'basketball' ? 'B' : 'A' },
    media
  )
}

async function isolatedReview(options, media = '') {
  const [source, css, watchCss, bundle] = await Promise.all([
    read('court.html'),
    read('court.css'),
    read('watch.css'),
    build({
      entryPoints: [fileURLToPath(new URL('court-app.mjs', web))],
      platform: 'browser',
      format: 'iife',
      bundle: true,
      minify: true,
      write: false,
      target: 'es2022',
      legalComments: 'none'
    })
  ])
  const runtime = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const start = escape({ ...options, offline: true })
  const isolate =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; media-src blob:; img-src data: blob:; base-uri 'none'; form-action 'none'\">"
  const raw = source
    .replace(/<link [^>]*court\.css[^>]*>/, () => isolate + '<style>' + css + '</style>')
    .replace(/<link [^>]*watch\.css[^>]*>/, () => '<style>' + watchCss + '</style>')
    .replace(/<script [^>]*court-app\.mjs[^>]*><\/script>/, '')
  return raw.replace(
    '</body>',
    () =>
      media +
      '<script type="application/json" id="courtData">' +
      start +
      '</script><script>window.courtReport=JSON.parse(document.getElementById("courtData").textContent);document.getElementById("courtData").remove();' +
      runtime +
      '</script></body>'
  )
}
export { buildSummary }
export function collectionCsv(h) {
  const names = { play: '코트', off: '대기', cut: '전환', unmapped: '화면만', ignored: '제외' }
  const grouped = new Map()
  for (const e of h.events) {
    const key = e.known.toFixed(4)
    const list = grouped.get(key) || []
    list.push(e.title + ' ' + e.side + ' ' + e.id + ' ' + e.verdict)
    grouped.set(key, list)
  }
  return toCsv([
    [
      '수집(초)',
      '장면',
      '상태',
      'A팀',
      'B팀',
      '팀 미정',
      '공 관측',
      '화면 u',
      '화면 v',
      '투영 x(m)',
      '투영 y(m)',
      '접촉',
      '제어',
      '수집한 전술'
    ],
    ...h.frames.map((f) => [
      f.t,
      f.scene,
      names[f.status],
      ...['A', 'B', '?'].map((k) => f.players.filter((a) => a.side === k).length),
      f.ball?.source,
      f.ball?.u,
      f.ball?.v,
      f.ball?.x,
      f.ball?.y,
      f.contact?.id,
      f.control,
      grouped.get(f.t.toFixed(4))?.join(' / ')
    ])
  ])
}
export async function saveCourt(data, folder, { html = true, writeRecord = false } = {}) {
  const h = chronicle(data)
  const report = inspectCourt(h)
  const summary = buildSummary(data, h, report)
  await mkdir(folder, { recursive: true })
  const output = (key, content) => writeFile(join(folder, key), content)
  if (writeRecord) await output('record.json', JSON.stringify(data))
  await output('summary.json', JSON.stringify(summary, null, 2) + '\n')
  await output('events.csv', eventCsv(report))
  await output('players.csv', rosterCsv(report, data.sport))
  await output('plans.csv', planCsv(h))
  if (data.sport === 'tennis') await output('exchanges.csv', exchangeCSV(report))
  await output('timeline.csv', collectionCsv(h))
  if (html) await output('review.html', await portableCourt(data))
  return summary
}
async function main() {
  const {
    values: v,
    positionals: [path]
  } = parseArgs({
    options: {
      out: { type: 'string', short: 'o' },
      demo: { type: 'string' },
      example: { type: 'string' },
      doubles: { type: 'boolean' },
      html: { type: 'string' },
      'skip-html': { type: 'boolean' },
      time: { type: 'string' }
    },
    allowPositionals: true
  })
  if (v.time != null && (!Number.isFinite(+v.time) || +v.time < 0))
    throw Error('시작 시각을 초 단위로 지정하세요.')
  if (v.example != null) {
    if (path || !v.html || v.demo || v.doubles || v.out || v['skip-html'] || !isCourt(v.example))
      throw Error('node tools/court-report.mjs --example basketball|tennis --html 파일 [--time 초]')
    const page = await portableExample(v.example, { t: v.time == null ? undefined : +v.time })
    await mkdir(dirname(resolve(v.html)), { recursive: true })
    await writeFile(resolve(v.html), page)
    return
  }
  if ((!v.out && !v.html) || !(path || isCourt(v.demo)) || (path && v.demo))
    throw Error(
      'node tools/court-report.mjs [기록.json | --demo basketball|tennis] [--doubles] [-o 폴더] [--html 파일]'
    )
  const data = path
    ? readCourt(await readFile(path, 'utf8'))
    : courtDemo(v.demo, v.doubles ? 'doubles' : 'singles')
  const t = v.time != null ? Number(v.time) : v.demo ? (data.sport === 'tennis' ? 6.4 : 5.1) : undefined
  if (v.out) {
    const s = await saveCourt(data, resolve(v.out), { html: !v['skip-html'], writeRecord: !!v.demo })
    console.log(data.sport, s.samples + '개 표본 · 미검토 ' + s.pending + '개 · 확인 ' + s.kept + '개')
  }
  if (v.html) {
    await mkdir(dirname(resolve(v.html)), { recursive: true })
    await writeFile(resolve(v.html), await portableCourt(data, { t }))
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
}
