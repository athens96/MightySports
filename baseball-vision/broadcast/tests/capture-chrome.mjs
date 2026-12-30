// Share a real browser tab with the verifier and compare the result with
// the same recording read from a file. The player page imitates a streaming
// site: a header, side margins and a video that does not fill the tab.
//   node tests/capture-chrome.mjs [video.mp4] [--size=1280x720] [--headed]
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const option = (name) => args.find((a) => a.startsWith('--' + name + '='))?.split('=')[1]
const file = resolve(args.find((a) => !a.startsWith('--')) ?? new URL('../public/practice.mp4', import.meta.url).pathname)
const [w, h] = (option('size') ?? '1280x720').split('x').map(Number)
const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
const { chromium } = createRequire(root + '/@playwright/cli/package.json')('playwright')

const page = `<!doctype html><title>PLAYER TAB</title>
<style>body{margin:0;background:#0b0b0d;color:#ddd;font:16px sans-serif}header{height:64px;padding:20px}
video{display:block;margin:0 auto;width:${w}px;height:${h}px}</style>
<header>LIVE</header><video src="/video.mp4" muted playsinline preload="auto"></video>`
const assets = new URL('../public/', import.meta.url).pathname
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.css': 'text/css', '.mp4': 'video/mp4' }
const server = createServer((req, res) => {
  const route = new URL(req.url, 'http://x').pathname
  if (route === '/player') return res.writeHead(200, { 'content-type': 'text/html' }).end(page)
  const path =
    route === '/video.mp4'
      ? file
      : route === '/vision-worker.mjs'
        ? new URL('../../out/broadcast/vision-worker.mjs', import.meta.url).pathname
        : assets + (route === '/' ? 'index.html' : route.slice(1))
  if (path.includes('..') || !existsSync(path)) return res.writeHead(404).end()
  const body = readFileSync(path)
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
  const type = types[extname(path)] ?? 'application/octet-stream'
  if (!range) return res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes' }).end(body)
  const start = +range[1],
    end = range[2] ? +range[2] : body.length - 1
  res
    .writeHead(206, { 'content-type': type, 'content-range': `bytes ${start}-${end}/${body.length}` })
    .end(body.subarray(start, end + 1))
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const origin = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({
  channel: 'chrome',
  headless: !args.includes('--headed'),
  args: ['--auto-select-tab-capture-source-by-title=PLAYER TAB', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling']
})
try {
  // Separate windows keep both pages visible, as the usage notes require.
  const player = await (await browser.newContext({ viewport: { width: Math.max(1440, w), height: h + 120 } })).newPage()
  const tool = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
  const problems = []
  tool.on('pageerror', (e) => problems.push(e.message))
  await player.goto(origin + '/player')
  await tool.goto(origin + '/?input=screen')
  await tool.waitForFunction(() => /준비됨/.test(document.getElementById('modelStatus')?.textContent ?? ''), null, { timeout: 60000 })
  await tool.click('#screenStart')
  await tool.waitForFunction(() => document.getElementById('video').srcObject && !document.getElementById('start').disabled, null, { timeout: 15000 })
  await delay(1500)
  await tool.click('#start')
  await delay(700)
  await player.evaluate(() => document.querySelector('video').play())
  await player.waitForFunction(() => document.querySelector('video').ended, null, { timeout: 180000 })
  await delay(1200)
  await tool.click('#finish')
  await tool.waitForFunction(() => !document.getElementById('gameEnd').hidden || document.getElementById('start').disabled === false, null, { timeout: 20000 })
  const [download] = await Promise.all([tool.waitForEvent('download'), tool.click('#download')])
  const d = JSON.parse(readFileSync(await download.path(), 'utf8'))
  if (option('shot')) await tool.screenshot({ path: option('shot'), fullPage: true })
  const v = d.analysis.vision
  console.log(
    JSON.stringify(
      {
        screen: v.screen,
        stats: v.stats,
        losses: (v.losses ?? []).slice(0, 8),
        events: v.events.map((e) => [e.kind, e.ms, 'ball ' + (e.ball?.length ?? 0)]),
        board: d.analysis.boardScan ?? null,
        score: d.scorecard.final,
        ended: await tool.textContent('#gameEnd'),
        problems
      },
      null,
      1
    )
  )
} finally {
  await browser.close()
  server.close()
}
