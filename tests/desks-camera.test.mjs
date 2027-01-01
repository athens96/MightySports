import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRoute } from '../web/desks.mjs'

for (const [sport, paths] of Object.entries({
  soccer: ['kick', 'demo', 'review', 'transition', 'wings'],
  basketball: ['video', 'demo', 'scene?id=fastbreak'],
  tennis: ['video', 'demo?match=doubles', 'scene?id=cross'],
  baseball: ['game?id=13197', 'practice', 'pitching']
})) {
  test(sport + ' · 일반 시점만 지정하고 시간과 장면, 전체창 진입 규칙은 유지한다', () => {
    for (const path of paths) {
      const hash = '#' + sport + '/' + path
      const prefix = hash + (path.includes('?') ? '&' : '?')
      const initial = parseRoute(hash)
      assert.ok(initial.view)
      for (const camera of ['flat', 'tilt', 'follow', 'real']) {
        assert.deepEqual(parseRoute(prefix + 't=-1&camera=' + camera), { ...initial, camera })
        const watch = parseRoute(prefix + 'watch=1&camera=' + camera)
        assert.equal(watch.watch, true)
        assert.equal(watch.camera, sport === 'soccer' ? camera : undefined)
      }
      for (const invalid of ['-1', 'REAL', 'orbit', '__proto__']) {
        assert.deepEqual(parseRoute(prefix + 'camera=' + invalid), initial)
      }
    }
    for (const view of ['screen', 'new', 'scene?id=missing']) {
      const hash = '#' + sport + '/' + view
      assert.deepEqual(parseRoute(hash + (view.includes('?') ? '&' : '?') + 'camera=real&watch=1'), parseRoute(hash))
    }
  })
}
