import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
export const directory = new URL('../', import.meta.url)
export const root = existsSync(new URL('soccer-vision/app.py', directory)) ? directory : new URL('../', directory)
export const bb = new URL('baseball-vision/broadcast/public/', root)
export const loaders = {
  soccer: () => import(new URL('soccer-vision/web/match.mjs', root)),
  baseball: () => import(new URL('analysis.mjs', bb)),
  capture: () => import(new URL('collection.mjs', bb))
}
export const foot = new URL('soccer-vision/web/', root)

export const visionPlugins = [
  {
    name: 'local-sport-engines',
    setup(b) {
      b.onResolve({ filter: /^\/baseball\/[a-z-]+\.mjs$/ }, ({ path }) => ({
        path: fileURLToPath(new URL(path.split('/').at(-1), bb))
      }))
      b.onResolve({ filter: /^\/[a-z-]+\.mjs$/ }, ({ path }) => ({
        path: fileURLToPath(new URL(path.slice(1), foot))
      }))
    }
  }
]
