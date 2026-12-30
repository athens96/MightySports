/** A single offline HTML viewer. Custom records embed measured data only. */
import { build } from 'esbuild'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { basename, dirname, extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { validate, esc } from '../web/match.mjs'
import { transitionDemo, wingDemo } from '../web/transition-demo.mjs'

const { values } = parseArgs({
  options: {
    record: { type: 'string' },
    coach: { type: 'boolean' },
    compare: { type: 'boolean' },
    lens: { type: 'boolean' },
    transition: { type: 'boolean' },
    wings: { type: 'boolean' },
    out: { type: 'string', short: 'o' }
  }
})
const web = new URL('../web/', import.meta.url)
const source = values.record
if ([values.transition, values.wings, source].filter(Boolean).length > 1)
  throw Error('훈련 예시와 실측 기록은 따로 생성하세요.')
const withoutClips = source || values.transition || values.wings
const label =
  (source ? basename(source, extname(source)) + '-replay' : 'MightySports-Soccer') +
  (values.wings
    ? '-Wide-Runs'
    : values.transition
      ? '-Transitions'
      : values.lens
        ? '-Progression'
        : values.compare
          ? '-Tactics'
          : values.coach
            ? '-Strategy'
            : '')
const dest = resolve(
  values.out ?? fileURLToPath(new URL('../reports/' + encodeURIComponent(label) + '.html', import.meta.url))
)
if (extname(dest).toLowerCase() !== '.html' || (source && dest === resolve(source)))
  throw Error('출력할 HTML 경로를 확인하세요.')
const get = (name, format = 'utf8') => readFile(new URL(name, web), format)
const sampleVideo = (name) => get(name, 'base64').catch((error) => {
  if (error.code === 'ENOENT') return ''
  throw error
})
const [template, style, watchStyle, sample, video, kick, kickVideo, built] = await Promise.all([
  get('index.html'),
  get('style.css'),
  get('../../web/watch.css'),
  source
    ? readFile(source, 'utf8')
    : values.wings
      ? JSON.stringify(wingDemo())
      : values.transition
        ? JSON.stringify(transitionDemo())
        : get('demo.json'),
  withoutClips ? '' : sampleVideo('demo.mp4'),
  withoutClips ? '' : get('kick.json'),
  withoutClips ? '' : sampleVideo('kick.mp4'),
  build({
    entryPoints: [fileURLToPath(new URL('app.mjs', web))],
    format: 'iife',
    platform: 'browser',
    bundle: true,
    minify: true,
    target: 'es2022',
    write: false
  })
])
const data = validate(JSON.parse(sample))
const action = kick ? validate(JSON.parse(kick)) : null
const reference = withoutClips
  ? null
  : JSON.parse(await readFile(new URL('../examples/everton-reference.json', import.meta.url), 'utf8'))
const key = source ? createHash('sha256').update(sample).digest('hex').slice(0, 20) : ''
const json = JSON.stringify(data).replaceAll('<', '\\u003c')
const script = `window.recordSample=JSON.parse(document.getElementById('sampleData').textContent);
window.referenceSample=${JSON.stringify(reference).replaceAll('<', '\\u003c')};
window.kickSample=${JSON.stringify(action).replaceAll('<', '\\u003c')};
window.matchVideo='${video ? 'data:video/mp4;base64,' + video : ''}';
window.kickVideo='${kickVideo ? 'data:video/mp4;base64,' + kickVideo : ''}';
window.strategyExample=${!!(values.coach || values.compare || values.lens)};
window.lensExample=${!!values.lens};
window.transitionExample=${!!values.transition};
window.wingExample=${!!values.wings};
window.compareExample=${!!values.compare};
window.reviewId='${key}';\n${built.outputFiles[0].text}`
const html = template
  .replace(/<link[^>]+href="\/style\.css"[^>]*>/, () => '<style>' + style + '</style>')
  .replace(/<link[^>]+href="[^"]*\/watch\.css"[^>]*>/, () => '<style>' + watchStyle + '</style>')
  .replace(
    /<script[^>]*src="\/app\.mjs"[^>]*><\/script>/,
    () =>
      '<script type="application/json" id="sampleData">' +
      json +
      '</script><script>' +
      script.replace(/<\/script/gi, '<\\/script') +
      '</script>'
  )
  .replace('href="/"', 'href="#"')
  .replace(
    '<title>축구 · Mighty Sports</title>',
    () => `<title>${esc(data.settings.home)} vs ${esc(data.settings.away)} · Mighty Sports</title>`
  )
  .replace('영상 분석은 이 기기에서 실행됩니다.', '오프라인 검토본 · 새 영상 분석은 로컬 앱에서 가능합니다.')
if (!html.includes('window.recordSample=') || html.includes('src="/app.mjs"'))
  throw Error('HTML template mismatch')
await mkdir(dirname(dest), { recursive: true })
await writeFile(dest, html)
console.log(dest)
