import { existsSync } from 'node:fs'

// test_js.py creates this sibling of the real builder only in a temporary tree.
const fixture = new URL('../tools/watch-tour-fixture.mjs', import.meta.url)
export const { practiceReplay, watchTour } = await import(
  existsSync(fixture) ? fixture : '../tools/watch-tour.mjs'
)
