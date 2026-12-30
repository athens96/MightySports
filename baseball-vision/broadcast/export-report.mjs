import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { parseArchive } from './public/analysis.mjs'
import { reportPage } from './public/report-page.mjs'

export function renderReport(d) {
  const previous = globalThis.document
  const env = new JSDOM('<!doctype html>')
  try {
    globalThis.document = env.window.document
    return reportPage(d)
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
    env.window.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) throw new Error('node export-report.mjs 기록.json > report.html')
    const d = parseArchive(readFileSync(process.argv[2], 'utf8'))
    process.stdout.write(renderReport(d))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
