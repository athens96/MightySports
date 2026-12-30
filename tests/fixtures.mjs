import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
export const root = fileURLToPath(new URL('../', import.meta.url))
const project = existsSync(resolve(root, 'soccer-vision/app.py')) ? root : resolve(root, '..')
export const bb = resolve(project, 'baseball-vision/broadcast/public')
export const foot = resolve(project, 'soccer-vision/web')
export const web = resolve(root, 'web')
export const read = (dir, file) => readFileSync(resolve(dir, file), 'utf8')
export const moduleAt = (dir, file) => import(pathToFileURL(resolve(dir, file)))
export const parsers = {
  baseball: () => moduleAt(bb, 'analysis.mjs'),
  soccer: () => moduleAt(foot, 'match.mjs')
}
export async function game(key = 'league') {
  const { readMeasurement } = await parsers.baseball()
  const payload = await moduleAt(bb, 'recorded-clips.mjs')
  return readMeasurement(payload[key], true)
}
export const media = (dir, file) => new File([read(dir, file)], file, { type: 'application/json' })
export const dataFile = (object) => new File([JSON.stringify(object)], 'record.json', { type: 'application/json' })
export const snapshot = {
  engines: {
    pose: ['rtmo', 'movenet'],
    shared: ['rtmo', 'movenet'],
    baseball: { ready: true, worker: true, models: ['role', 'jersey', 'ball'] },
    soccer: { ready: true, people: ['players', 'football'], ball: ['ball11'], field: true, contact: true }
  },
  matches: [],
  review: null,
  active: null
}
