import { test } from 'node:test'
import assert from 'node:assert/strict'
import { courtDemo } from '../web/court-demos.mjs'
import { sports, inspectFile, rows } from '../web/library.mjs'
import { parseRoute } from '../web/desks.mjs'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const record = (d) => new File([JSON.stringify(d)], 'match.json', { type: 'application/json' })
test('the home route carries a football progression view and only whitelisted court views', () => {
  assert.deepEqual(parseRoute('#soccer/demo?t=19.8&lens=1&team=A'), {
    sport: 'soccer',
    view: 'demo',
    t: 19.8,
    asOf: false,
    coach: true,
    lens: true,
    team: 'A'
  })
  assert.deepEqual(parseRoute('#soccer/transition'), {
    sport: 'soccer',
    view: 'transition',
    t: 26.3,
    asOf: false,
    coach: true,
    lens: true,
    team: 'H'
  })
  assert.deepEqual(parseRoute('#basketball/demo?t=3.2'), { sport: 'basketball', view: 'demo', t: 3.2 })
  assert.deepEqual(parseRoute('#tennis/demo?match=doubles&t=5&team=B'), {
    sport: 'tennis',
    view: 'demo',
    match: 'doubles',
    team: 'B',
    t: 5
  })
  assert.deepEqual(parseRoute('#tennis/screen'), { sport: 'tennis', view: 'screen' })
  assert.deepEqual(parseRoute('#basketball/record?url=https://bad'), { sport: 'basketball' })
  assert.deepEqual(parseRoute('#tennis/demo?match=other&team=bad&t=-1'), { sport: 'tennis', view: 'demo' })
})
test('common studio includes four desks, filters, stop controls and separate tactical examples', () => {
  const w = new JSDOM(readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')).window
  try {
    const d = w.document
    for (const k of ['soccer', 'baseball', 'basketball', 'tennis']) {
      assert.ok(sports[k])
      for (const sel of [
        '#tab-' + k,
        '[data-drop=' + k + ']',
        '[data-filter=' + k + ']',
        '[data-file=' + k + ']',
        '[data-stop=' + k + ']',
        '[data-view="' + k + ':screen"]'
      ])
        assert.ok(d.querySelector(sel), sel)
    }
    assert.ok(d.querySelector('[data-lens]'))
    assert.equal(d.querySelectorAll('[data-match=doubles]').length, 1)
  } finally {
    w.close()
  }
})

test('court recordings are identified by format and report reviewed plays, observation times and gaps', async () => {
  for (const k of ['tennis', 'basketball']) {
    const d = courtDemo(k)
    const initial = await inspectFile(record(d))
    assert.equal(initial.sport, k)
    assert.match(initial.title, / vs /)
    assert.match(initial.subtitle, /가상/)
    assert.ok(initial.milestones.length && initial.milestones.length <= 8)
    assert.ok(initial.milestones[0].at > 0)
    assert.equal(initial.duration, 24)
    assert.ok(rows({ engines: { courts: true } }, [], k).filter((m) => m.view === 'demo').length >= 1)
    assert.equal(rows(null, [], k).length, 0)
    d.sport = 'football'
    await assert.rejects(() => inspectFile(record(d)))
  }
})

test('the wide-run lesson has its own integrated coaching route', () => {
  assert.deepEqual(parseRoute('#soccer/wings'), {
    sport: 'soccer',
    view: 'wings',
    t: 22,
    asOf: false,
    coach: true,
    lens: true,
    team: 'H'
  })
})
