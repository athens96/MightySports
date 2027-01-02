/** Single-file offline simulator. Only the three explicitly bundled sample clips
 * can be embedded. User recordings are chosen locally at playback. */
import { motionCredits } from '../web/sport-credits.mjs'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { bb, foot, directory, root, loaders, visionPlugins } from './sources.mjs'
import { replayData, inspectFile } from '../web/library.mjs'

const { build } = createRequire(new URL('../package.json', foot))('esbuild')
const read = (path) => readFile(path, 'utf8')
const safe = (data) => JSON.stringify(data).replace(/</g, '\\u003c')
const samples = {
  kick: {
    sport: 'soccer',
    tab: '프리킥',
    at: 2.9,
    source: new URL('kick.json', foot),
    video: new URL('kick.mp4', foot),
    note: '튀르키예 리그 · 흰 원은 공, 노란 원은 발목입니다. 접촉 후보는 반복 관측을 뜻합니다.'
  },
  practice: {
    sport: 'baseball',
    tab: '타석 실습',
    at: 4.2,
    source: new URL('baseball-vision/docs/broadcast/practice.json', root),
    video: new URL('practice.mp4', bb),
    note: '타격 영상 위에 가상의 팀명과 점수판을 얹은 실습입니다. 야구장 위치와 높이는 추정값입니다.'
  },
  demo: {
    sport: 'soccer',
    tab: '컵 경기',
    at: 7,
    source: new URL('demo.json', foot),
    video: new URL('demo.mp4', foot),
    note: '잉글랜드 WSL 컵 하이라이트 · 촬영 방향이 바뀌면 한 선수도 여러 추적 번호를 받을 수 있습니다.'
  }
}
export async function runtime() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./offline-ui.mjs', import.meta.url))],
    write: false,
    bundle: true,
    minify: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    plugins: visionPlugins
  })
  return result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
}
async function load(file, clip) {
  const source = file || samples[clip].source
  const size = (await stat(source)).size
  let raw
  const input = { size, text: async () => (raw ??= await read(source)) }
  const info = await inspectFile(input, loaders)
  const item = { sport: info.sport, title: info.title }
  const data = await replayData(item, input, loaders)
  if (!data.frames.length) throw Error('수집 시간표에 표시할 관측이 없습니다.')
  const report = { item, data, result: info.subtitle + ' · ' + info.details }
  if (clip) {
    const { sport, tab, at, note } = samples[clip]
    if (sport !== info.sport || (clip === 'practice' && !data.visual.example))
      throw Error('예제와 다른 기록입니다.')
    Object.assign(report, { clip, tab, at })
    item.note = note
    item.sample = clip
    if (clip === 'practice') report.result = '타석 실습 · 가상 자막 · ' + report.result
  }
  return report
}
const styles = `
.sheet{width:min(1240px,97vw);margin:26px auto;padding:24px;background:white;border-radius:19px;box-shadow:0 4px 22px #293e4f0b}
.topline{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:18px;margin-bottom:18px}
.topline h1{font-size:24px;margin:0;letter-spacing:-.05em}
.topline span{font:700 11px ui-monospace,monospace;letter-spacing:.11em;color:#077358}
#picks{display:flex;gap:6px;flex-wrap:wrap;max-width:100%}
#picks button{padding:12px 16px;border-radius:10px;background:#f0f4f6;max-width:100%;overflow-wrap:anywhere;white-space:normal}
#picks button[aria-pressed=true]{background:#123a36;color:#e1fdb0}
.sheet details{font-size:14px;font-weight:600;padding:14px 0;border-top:1px solid #e5ebed;margin-top:12px}
.sheet summary{cursor:pointer;color:#1a3939}
.sheet details p,.sheet #source{font-size:13px;font-weight:400;color:#4e6368;line-height:1.65;margin:6px 0}
.sheet details a{text-decoration:underline}
@media (max-width:700px){.sheet{padding:12px;margin:5px auto}.topline{gap:8px}#picks button{font-size:13px;padding:8px}}
`
export async function credits() {
  const html = await read(new URL('index.html', bb))
  const practice = html.match(/<p>타격 예시 · [^\n]+?<\/p>/)?.[0]
  if (!practice || !practice.includes('CC BY 3.0')) throw Error('야구 영상 출처를 확인하세요.')
  const rows = [practice]
  for (const key of ['kick', 'demo']) {
    const c = JSON.parse(await read(samples[key].source)).credit
    if (!/^https:\/\/commons\.wikimedia\.org\/wiki\/File:[\w%:()._-]+$/.test(c.url))
      throw Error('영상 출처 주소를 확인하세요.')
    const esc = (x) => x.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    rows.push(
      `<p><a href="${c.url}" target="_blank" rel="noreferrer">${esc(c.name)}</a> · ${esc(c.author)} · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a> · ${esc(c.changes)}</p>`
    )
  }
  return '<details><summary>예제 영상 출처와 편집 내역</summary>' + rows.join('') + '</details>'
}
export async function sampleReplays(practice) {
  const games = [], media = []
  for (const [key, definition] of Object.entries(samples)) {
    games.push(await load(key === 'practice' ? practice : null, key))
    const video = await readFile(definition.video, 'base64').catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!video) continue
    media.push(`<script type="text/plain" id="sample-${key}">data:video/mp4;base64,${video}</script>`)
  }
  return { games, media }
}
export async function review({ examples = false, files = [], practice }) {
  const code = await runtime()
  const {games,media} = examples ? await sampleReplays(practice) : {games:[],media:[]}
  for (const path of files) games.push(await load(path))
  if (!games.length) throw Error('경기 기록 JSON을 고르거나 --examples 를 사용하세요.')
  const css = (await Promise.all(['style.css','watch.css'].map(f=>read(new URL('web/'+f,directory))))).join('\n')
  const digest = createHash('sha256').update(code).digest('base64')
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; media-src data: blob:; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>수집 재생 · Mighty Sports</title><style>${css}\n${styles}</style></head>
<body><div class="sheet">
<div class="topline"><div><span>MIGHTY SPORTS · REPLAY</span><h1>경기 복기</h1></div><div id="picks" role="group" aria-label="경기 선택"></div></div>
<div id="body"></div>
<details id="outcome"><summary>기록 요약 보기</summary><p id="report"></p></details>
<p id="source"></p>${motionCredits}${examples ? await credits() : ''}
</div>
<script type="application/json" id="games">${safe(games)}</script>
${media.join('\n')}
<script>${code}</script></body></html>`
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string', short: 'o' }, practice: { type: 'string' }, examples: { type: 'boolean' } }
  })
  if (!values.out || extname(values.out) !== '.html' || (values.practice && !values.examples))
    throw Error('node tools/review.mjs [--examples] [경기1.json 경기2.json ...] -o 검토.html')
  const out = resolve(values.out)
  const html = await review({ examples: values.examples, files: positionals, practice: values.practice })
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, html, { flag: 'wx' })
  console.log('오프라인 수집 재생 · ' + out)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch((err) => {
    console.error(err?.code === 'EEXIST' ? '같은 이름의 파일이 이미 있습니다.' : err.message)
    process.exitCode = 1
  })
