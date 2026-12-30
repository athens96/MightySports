import { build } from 'esbuild'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { prepareVision } from './prepare-vision.mjs'

const src = new URL('./public/', import.meta.url)
const out = new URL('../out/broadcast/', import.meta.url)

export async function makeBundle({ worker = undefined } = {}) {
  const vision = worker ?? (await prepareVision())
  const script = await build({
    entryPoints: [fileURLToPath(new URL('app.mjs', src))],
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    minify: true
  })
  const js = script.outputFiles[0].text
  const hash = createHash('sha256').update(js).digest('base64')
  const policy =
    "default-src 'none'; script-src 'sha256-" +
    hash +
    "' 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"
  const css = await readFile(new URL('style.css', src), 'utf8')
  const watchCss = await readFile(new URL('../../web/watch.css', import.meta.url), 'utf8')
  const clips = { example: 'sample', pitching: 'pitching', batting: 'batting', practice: 'practice' }
  const missing = []
  let template = await readFile(new URL('index.html', src), 'utf8')
  for (const [id, name] of Object.entries(clips)) {
    let data = ''
    try {
      data = await readFile(new URL(name + '.mp4', src), 'base64')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (!data) missing.push(id)
    const url = data ? 'data:video/mp4;base64,' + data : ''
    template = template.replace('data-' + id + '="./' + name + '.mp4"', () => 'data-' + id + '="' + url + '"')
  }
  if (missing.length) template = template.replace('<html ', '<html data-missing-clips="' + missing.join(' ') + '" ')
  const html = template
    .replace(
      '<link rel="stylesheet" href="style.css">',
      () => '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><style>' + css + '</style>'
    )
    .replace('<link rel="stylesheet" href="/sports-vision/web/watch.css">', () => '<style>' + watchCss + '</style>')
    .replace('<script type="module" src="app.mjs"></script>', '')
    .replace(
      '</body>',
      () =>
        '<script>' +
        js +
        '</script><script id="embeddedWorker" type="application/octet-stream">' +
        vision +
        '</script></body>'
    )
  if (
    html.includes('src="app.mjs"') ||
    html.includes('href="style.css"') ||
    /data-\w+="\.\/[^"]+\.mp4"/.test(html)
  ) {
    throw new Error('오프라인 패키지에 외부 파일 참조가 남았습니다.')
  }
  return html
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = await makeBundle()
  await mkdir(out, { recursive: true })
  const target = new URL('verifier.html', out)
  await writeFile(target, html)
  console.log(fileURLToPath(target))
}
