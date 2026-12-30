import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM, VirtualConsole } from 'jsdom'
import { loadTool } from './dom-fixture.mjs'
import { reportPage } from '../public/report-page.mjs'
import { gameData, estimateData } from './game-fixture.mjs'
import { ks5 } from '../public/ks5.mjs'
import { manualPlay, revisePlay } from '../public/analysis.mjs'

function open(t, html) {
  const errors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (err) => errors.push(err.message))
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'file:///baseball-report.html',
    virtualConsole
  })
  t.after(() => {
    dom.window.close()
    assert.deepEqual(errors, [])
  })
  const doc = dom.window.document
  const scripts = [...doc.querySelectorAll('script')]
  assert.equal(scripts.length, 1)
  assert.equal(doc.querySelectorAll('iframe,embed,video,audio,img,object,script[src],link,form').length, 0)
  const policy = doc.querySelector('meta[http-equiv]').content
  assert.match(policy, /default-src 'none'/)
  for (const el of [...scripts, doc.querySelector('style')]) {
    assert.ok(el.nonce && policy.includes("'nonce-" + el.nonce + "'"))
  }
  return (id) => doc.getElementById(id)
}

test('file exported from the actual offline application replays the score and preserves no media', async (t) => {
  const { get, click, downloaded } = await loadTool(t)
  await click('analysisToggle')
  const file = new Blob([readFileSync(new URL('../../docs/broadcast/practice.json', import.meta.url))])
  await get('analysisFile').onchange({ target: { files: [file] } })
  get('analysisTabs').querySelector('[data-view=report]').click()
  await click('saveReport')
  const html = await downloaded()
  assert.ok(html.length < 50000)
  assert.match(html, /한이준/)
  assert.doesNotMatch(html, /base64|embeddedWorker|data:video|\.mp4/)
  const ui = open(t, html)
  assert.match(ui('board').textContent, /2 – 2/)
  assert.ok(ui('roster').hidden)
  assert.doesNotMatch(ui('trail').textContent, /홈런/)
  assert.doesNotMatch(html, /"joints"|"diamond"|"pan"/)
  assert.equal(ui('replayClip').disabled, true)
  ui('nextClip').click()
  assert.match(ui('title').textContent, /공 4점/)
  assert.doesNotMatch(ui('trail').textContent, /스윙|홈런|주루/)
  assert.ok(ui('markers').querySelector('[data-role=ball]'))
  assert.match(ui('clipTime').textContent, /04\.133/)
  assert.match(ui('clipBoard').textContent, /9회말.*B1 S2 O2.*2루 주자/)
  for (const i of [1, 2, 3])
    assert.equal(ui('runnerLight' + i).getAttribute('display'), i === 2 ? 'inline' : 'none')
  ui('nextClip').click()
  assert.match(ui('title').textContent, /스윙/)
  assert.equal(ui('markers').querySelector('[data-role=runner]'), null)
  ui('nextClip').click()
  assert.ok(ui('markers').querySelector('[data-role=runner]'))
  assert.match(ui('board').textContent, /2 – 2/)
  const slider = ui('cursor')
  slider.value = slider.max
  slider.oninput()
  assert.equal(ui('board').textContent, '2 – 4')
  assert.match(ui('seen').textContent, /직접 기록 0 · 잠정 1/)
  assert.match(ui('players').textContent, /한이준 #27/)
  assert.match(ui('players').textContent, /김도윤 #17/)
  assert.match(ui('players').textContent, /홈런 1/)
  ui('first').click()
  assert.equal(slider.value, '0')
  assert.equal(ui('markers').childElementCount, 0)
  ui('next').click()
  assert.equal(slider.value, '1')
  ui('prev').click()
  assert.equal(slider.value, '0')
  ui('at').value = '00:05.100'
  ui('go').click()
  assert.match(ui('board').textContent, /2 – 2/)
  assert.match(ui('seekStatus').textContent, /마지막 단계/)
  const previous = slider.value
  assert.ok(Number(previous) > 0)
  ui('at').value = '00:70'
  ui('go').click()
  assert.match(ui('seekStatus').textContent, /형식/)
  assert.equal(slider.value, previous)
  ui('first').click()
  for (const part of ['pitches', 'paths', 'scores', 'plays']) {
    ui('scope').value = part
    ui('scope').onchange()
    assert.equal(ui('backAll').hidden, false)
    assert.equal(ui('scope').value, part)
    if (part === 'paths') {
      assert.match(ui('title').textContent, /공 4점/)
      assert.doesNotMatch(ui('players').textContent, /홈런/)
      assert.equal(ui('half').options.length, 2)
    }
    if (part === 'scores') {
      assert.match(ui('board').textContent, /2 – 4/)
      assert.ok(ui('nextClip').disabled)
      assert.match(ui('clipTime').textContent, /근거 투구/)
      assert.equal(ui('replayClip').disabled, false)
    }
    if (part === 'plays') {
      assert.match(ui('players').textContent, /홈런 1/)
      assert.match(ui('title').textContent, /홈런/)
    }
  }
  const position = ui('time').textContent
  ui('backAll').click()
  assert.equal(ui('time').textContent, position)
  assert.equal(ui('scope').value, 'all')
  assert.ok(!ui('nextClip').disabled)
  ui('half').selectedIndex = 1
  ui('half').onchange()
  assert.equal(ui('inning').textContent, '9회말')
  assert.doesNotMatch(ui('players').textContent, /홈런/)
  const playerChoices = [...ui('scope').querySelectorAll('[data-player]')]
  assert.ok(playerChoices.some((b) => /등판.*김도윤.*#17/.test(b.textContent)))
  ui('scope').value = playerChoices.find((b) => b.textContent.includes('한이준')).value
  ui('scope').onchange()
  assert.equal(slider.value, '0')
  assert.doesNotMatch(ui('players').textContent, /홈런/)
  slider.value = slider.max
  slider.oninput()
  assert.match(ui('players').textContent, /홈런 1/)
  const end = ui('time').textContent
  ui('backAll').click()
  assert.equal(ui('time').textContent, end)
  const field = [...ui('scope').ownerDocument.querySelectorAll('button[data-evidence]')].find((b) =>
    b.textContent.endsWith('06.100')
  )
  assert.ok(field)
  field.click()
  assert.match(ui('time').textContent, /06\.100/)
  assert.ok(ui('markers').querySelector('[data-role=runner]'))
  assert.doesNotMatch(ui('players').textContent, /홈런/)
})

test('saved video suggestions open the second observation from a restricted replay without counting a plate appearance', (t) => {
  const env = new JSDOM('<!doctype html>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const ui = open(t, reportPage(estimateData()))
  ui('scope').value = 'pitches'
  ui('scope').onchange()
  const doc = ui('scope').ownerDocument
  const btn = doc.querySelector('table[aria-label*="영상 추정"] button.jump[data-evidence]')
  assert.match(btn.textContent, /06.500/)
  btn.click()
  assert.equal(ui('scope').value, 'all')
  assert.match(ui('time').textContent, /06.500/)
  assert.match(ui('title').textContent, /삼진 가능/)
  assert.match(ui('clipTime').textContent, /근거 투구 · .*02\.100/)
  assert.match(ui('clipBoard').textContent, /B1 S2 O0/)
  assert.match(ui('note').textContent, /B·S·O 0 · 0 · 1/)
  assert.ok(ui('markers').querySelector('[data-role=ball]'))
  assert.match(ui('seen').textContent, /직접 기록 0 · 잠정 0/)
  const chip = doc.querySelector('.videoBox button[data-source=motion]')
  assert.match(chip.textContent, /9회 삼진/)
  chip.click()
  assert.match(ui('time').textContent, /06.500/)
  assert.match(ui('seen').textContent, /직접 기록 0 · 잠정 0/)
})

test('the independent highlight links keep the delivery and its later outcome separate', (t) => {
  const env = new JSDOM('<!doctype html>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const ui = open(t, reportPage(gameData()))
  const doc = ui('time').ownerDocument
  const [result, pitch] = doc.querySelectorAll('.highlightCards section:last-child button')
  result.click()
  assert.match(ui('time').textContent, /09\.500/)
  assert.match(ui('title').textContent, /홈런/)
  pitch.click()
  assert.match(ui('time').textContent, /06\.950/)
  assert.doesNotMatch(ui('players').textContent, /홈런/)
  assert.ok(ui('markers').querySelector('[data-role=ball]'))
})

test('a saved pitch replays all three measured roles at the plate without sharing joint data', (t) => {
  const env = new JSDOM('<!doctype html>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const d = gameData()
  const e = d.analysis.vision.events[0]
  const path = (x) => e.ball.map(({ ms }) => ({ ms, x, y: 245, joints: Array(24).fill(-1) }))
  e.player = path(365)
  e.platePlayers = { batter: path(505), catcher: path(570) }
  const html = reportPage(d)
  assert.doesNotMatch(html, /"joints"|"platePlayers"/)
  const ui = open(t, html)
  ui('nextClip').click()
  const roles = [...ui('markers').querySelectorAll('[data-role]')].map((e) => e.dataset.role).sort()
  assert.deepEqual(roles, ['ball', 'batter', 'catcher', 'pitcher'])
  ui('first').click()
  assert.equal(ui('markers').childElementCount, 0)
})

test('downloaded report limits later scoring corrections to appearances already seen at the cursor', (t) => {
  const env = new JSDOM('<!doctype html>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const d = gameData()
  const direct = manualPlay(
    {
      side: 'home',
      inning: 9,
      slot: 5,
      batter: '박건우',
      no: '7',
      pitcher: '김도윤',
      pitcherNo: '17',
      code: 'E',
      rbi: 0
    },
    6750
  )
  revisePlay(d.analysis, null, direct, 11100)
  const ui = open(t, reportPage(d))
  const frames = JSON.parse(ui('steps').content.textContent)
  const i = frames.findIndex((f) => f.time.endsWith('09.500'))
  ui('cursor').value = i
  ui('cursor').oninput()
  assert.match(ui('players').textContent, /홈런 1/)
  ui('corrected').click()
  assert.doesNotMatch(ui('players').textContent, /홈런/)
  assert.match(ui('players').textContent, /실책 출루 1/)
  assert.match(ui('basis').textContent, /11\.100/)
  ui('at').value = '9.501'
  ui('go').click()
  assert.equal(ui('corrected').checked, false)
  assert.match(ui('time').textContent, /09\.500/)
  assert.match(ui('players').textContent, /홈런 1/)
  ui('at').value = '11.1'
  ui('go').click()
  assert.match(ui('players').textContent, /실책 출루 1/)
  ui('at').value = '9.5'
  ui('go').click()
  ui('prev').click()
  assert.doesNotMatch(ui('players').textContent, /박건우|실책 출루/)
})

test('offline batter details seek the exact swing and the last decision among simultaneous edits', (t) => {
  const env = new JSDOM('<!doctype html>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const d = gameData()
  const p = manualPlay({ inning: 9, side: 'home', slot: 4, code: 'K', no: '00', batter: '한이준' }, 4000)
  revisePlay(d.analysis, null, p, 11750)
  revisePlay(d.analysis, p, { ...p, code: 'FO' }, 11750)
  revisePlay(d.analysis, null, { ...p, ms: 1000, code: 'ADV' }, 11750)
  const ui = open(t, reportPage(d))
  const log = ui('time').ownerDocument.querySelector('.plateLedger')
  assert.match(log.textContent, /4번 한이준 #00/)
  ui('scope').value = 'swings'
  ui('scope').onchange()
  assert.equal(ui('cursor').max, '1')
  log.querySelector('[data-basis=review]').click()
  assert.equal(ui('scope').value, 'all')
  assert.match(ui('title').textContent, /삼진 → 한이준 뜬공 아웃/)
  ui('next').click()
  assert.match(ui('title').textContent, /주자 진루/)
  log.querySelector('.swingStep').click()
  assert.match(ui('time').textContent, /04\.500/)
  assert.match(ui('title').textContent, /스윙/)
  assert.doesNotMatch(ui('title').textContent, /뜬공/)
  log.querySelector('div > span button').click()
  assert.match(ui('time').textContent, /01\.200/)
  assert.ok(ui('markers').querySelector('[data-role=ball]'))
})

test('exported tables and replay retain hostile-looking names as text', (t) => {
  const env = new JSDOM('<!doctype html>')
  globalThis.document = env.window.document
  t.after(() => {
    env.window.close()
    delete globalThis.document
  })
  const d = gameData()
  const name = '</template><img src=x>'
  d.teams.home = '</h1><script>throw Error(1)</script>'
  d.analysis.plays = [
    manualPlay(
      { inning: 9, side: 'home', code: '2B', batter: name, note: '</main><iframe src="never"></iframe>' },
      6750
    )
  ]
  const page = reportPage(d)
  const ui = open(t, page)
  ui('cursor').value = ui('cursor').max
  ui('cursor').oninput()
  assert.ok(ui('title').textContent.includes(name))
  assert.equal(ui('seen').textContent.includes('직접 기록 1'), true)
  const ref = open(t, reportPage(ks5))
  assert.equal(ref('cursor').max, '76')
  assert.equal(ref('nextClip'), null)
  ref('cursor').value = '47'
  ref('cursor').oninput()
  assert.match(ref('title').textContent, /강민호/)
  assert.match(ref('time').textContent, /순서 48/)
})
