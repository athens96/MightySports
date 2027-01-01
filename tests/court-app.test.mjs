import { JSDOM } from 'jsdom'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mountCourt } from '../web/court-app.mjs'
import { courtDemo } from '../web/court-demos.mjs'

const tick = () => new Promise((r) => setTimeout(r, 1))
async function launch(t, sport, options = {}) {
  const doc = new JSDOM(readFileSync(new URL('../web/court.html', import.meta.url), 'utf8'), {
    url: 'http://127.0.0.1:8791/studio/court.html?sport=' + sport,
    pretendToBeVisual: true
  })
  t.after(() => doc.window.close())
  const { window: w } = doc
  const d = w.document
  w.HTMLCanvasElement.prototype.getContext = () => null
  w.HTMLMediaElement.prototype.pause = function () {}
  w.HTMLMediaElement.prototype.load = function () {}
  const app = mountCourt(d, { sport, ...options })
  await app.ready
  const $ = (s) => {
    const el = d.querySelector(s)
    assert.ok(el, s)
    return el
  }
  const click = async (s) => {
    $(s).click()
    await tick()
  }
  return { d, w, app, $, click }
}

for (const sport of ['basketball', 'tennis'])
  test(
    'a ' + sport + ' drill goes from preview to evidence, plans, players, notes and a portable snapshot',
    async (t) => {
      const { app, $, click, d } = await launch(t, sport)
      await app.open({ view: 'demo', t: 5.1 })
      assert.equal(app.active(), false)
      assert.ok($('#sourceTag').textContent.includes('가상'))
      assert.equal($('#review').hidden, false)
      assert.ok(d.querySelectorAll('#events [data-event]').length >= 3)
      await click('#events [data-event]')
      assert.ok($('#evidence').textContent.includes('수집'))
      await click('#compare')
      assert.equal($('#compare').getAttribute('aria-pressed'), 'true')
      await click('#accept')
      assert.ok($('#evidence').textContent.includes('확인'))
      await click('[data-panel="plan"]')
      assert.ok($('#insight').textContent.includes('목표'))
      assert.ok(d.querySelectorAll('[data-field]').length >= 3)
      await click('[data-panel="players"]')
      await click('#insight [data-player]')
      assert.ok($('#insight').textContent.includes('이동'))
      await click('[data-panel="review"]')
      $('#note').value = '수비가 늦게 내려옴'
      await click('#addNote')
      assert.ok($('#insight').textContent.includes('수비가 늦게 내려옴'))
      const file = app.snapshot()
      assert.equal(file.type, 'application/json')
      const reader = new d.defaultView.FileReader()
      const text = new Promise((ok, no) => {
        reader.onload = () => ok(reader.result)
        reader.onerror = no
      })
      reader.readAsText(file)
      const saved = JSON.parse(await text)
      assert.equal(saved.notes.length, 1)
      assert.equal(saved.edits.at(-1).value, 'keep')
      await app.open({ view: 'record', file: { text: async () => JSON.stringify(saved) } })
      assert.equal($('#timebar').valueAsNumber, 24)
      assert.equal($('#endReview').disabled, false)
      await click('#beginReview')
      assert.equal($('#timebar').valueAsNumber, 0)
      assert.equal(d.querySelectorAll('#events [data-event]').length, 0)
      assert.equal($('#fault').hidden, true)
    }
  )

test('record text is inert and a wrong sport cannot replace the open game', async (t) => {
  const { d, app, $, click } = await launch(t, 'tennis')
  const data = courtDemo('tennis')
  data.teams[0] = '<svg onload=boom>'
  data.notes.push({ t: 3, text: '<img src=bad>' })
  await app.open({ view: 'record', file: { text: async () => JSON.stringify(data) } })
  await click('[data-panel="review"]')
  assert.ok($('#insight').textContent.includes('<img src=bad>'))
  assert.equal(d.querySelectorAll('img[src=bad],svg[onload]').length, 0)
  await assert.rejects(() =>
    app.open({ view: 'record', file: { text: async () => JSON.stringify(courtDemo('basketball')) } })
  )
  assert.ok($('#teamA').textContent.includes('<svg'))
})

test('a screen route never starts capture before a click and the settings expose a mapping preview', async (t) => {
  const { d, $, w, app } = await launch(t, 'tennis')
  let called = 0
  Object.defineProperty(w.navigator, 'mediaDevices', {
    value: {
      getDisplayMedia: () => {
        called++
      }
    }
  })
  await app.open({ view: 'screen' })
  assert.equal(called, 0)
  assert.equal($('#configure').hidden, false)
  assert.equal($('#shareNow').disabled, false)
  assert.equal($('#shareNow').textContent, '중계 창 연결')
  assert.ok($('#configure .sv-setup-scene').contains($('#shareNow')))
  assert.ok($('#configure .sv-setup-controls').contains($('#begin')))
  assert.ok(d.querySelectorAll('#region option').length >= 7)
  assert.equal($('#begin').disabled, true)
  assert.equal(app.sharing(), false)
})

test('local clip starts automatically without corners and can opt out of mapping, keeps exact timestamps and reopens partial footage', async (t) => {
  const calls = []
  const fake = {
    type: null,
    async file(file) {
      this.type = 'file'
      return 33
    },
    async seek(t) {
      calls.push(t)
    },
    stop() {
      this.type = null
    },
    async grab(t) {
      return t
    }
  }
  const client = {
    async start(config) {
      calls.push(config)
      return 'abc'
    },
    async stop(key) {
      calls.push(key)
    },
    async frame(key, t, raw) {
      assert.equal(t, raw)
      if (t >= 1.3) throw Error('화면 해상도 확인')
      return { t, status: 'unmapped', players: [], ball: null, scene: 1 }
    }
  }
  const { app, d, $, click, w } = await launch(t, 'basketball', { reader: fake, client })
  await app.open({ view: 'new', file: { name: 'game.mp4' } })
  assert.equal($('#begin').disabled, false)
  assert.match($('#anchorStatus').textContent,/자동/)
  $('#startAt').value = 1
  $('#startAt').dispatchEvent(new w.Event('change'))
  await tick()
  assert.equal(calls.at(-1), 1)
  await click('#shortRun')
  assert.equal($('#stopAt').valueAsNumber, 31)
  await click('#screenOnly')
  assert.equal($('#begin').disabled, false)
  await click('#begin')
  await tick()
  assert.equal($('#review').hidden, false)
  assert.equal(app.active(), false)
  assert.equal(calls.find((x) => x.anchors)?.anchors.length, 0)
  assert.ok(!calls.find(x=>x.anchors).autoCourt)
  assert.ok(calls.includes('abc'))
  assert.equal($('#timebar').min, '1')
  assert.ok($('#fault').textContent.includes('해상도'))
  assert.ok(app.snapshot().size > 110)
  assert.equal($('#finish').closest('#progress').hidden, true)
})

test('테니스 자동 탐색이 실패하면 같은 파일과 구간으로 돌아가 네 점을 지정할 수 있다', async (t) => {
  const seeks = []
  const reader = {
    async file() {
      this.type = 'file'
      return 15
    },
    async seek(t) { seeks.push(t) },
    stop() { this.type = null },
    async grab(t) { return t }
  }
  const client = {
    async start() { return 'court' },
    async stop() {},
    async frame(key, t) {
      return { t, scene: 1, status: 'unmapped', players: [], ball: null }
    }
  }
  const { app, $, click, w } = await launch(t, 'tennis', { reader, client })
  Object.defineProperty($('#video'), 'duration', { value: 15 })
  await app.open({ view: 'new', file: { name: 'side.mp4' } })
  $('#startAt').value = 3
  $('#startAt').dispatchEvent(new w.Event('change'))
  await tick()
  $('#stopAt').value = 5
  $('#fps').value = 5
  $('#match').value = 'doubles'
  await $('#begin').onclick()
  assert.equal($('#recheckVideo').hidden, false)
  assert.match($('#tip').textContent, /기준점/)
  await $('#recheckVideo').onclick()
  assert.equal($('#configure').hidden, false)
  assert.equal($('#setupMore').open, true)
  assert.equal($('#match').value, 'doubles')
  assert.equal($('#startAt').valueAsNumber, 3)
  assert.equal($('#stopAt').valueAsNumber, 5)
  assert.equal(seeks.at(-1), 3)
  assert.equal($('#screenOnly').checked, false)
  await click('#cancelSetup')
  assert.equal($('#review').hidden, false)
  assert.equal($('#timebar').min, '3')
  await $('#recheckVideo').onclick()
  await click('#screenOnly')
  await $('#begin').onclick()
  assert.equal($('#recheckVideo').hidden, true)
  assert.doesNotMatch($('#tip').textContent, /기준점/)
})

test('reopening a demo while collecting cannot discard a job and stopSharing ends all display tracks', async (t) => {
  let finish,
    close = 0
  const fake = {
    type: null,
    async screen(onEnd) {
      this.type = 'screen'
    },
    freeze() {},
    stop() {
      if (this.type === 'screen') close++
      this.type = null
    },
    async grab(t) {
      return t
    }
  }
  const client = {
    async start() {
      return 'abc'
    },
    async stop() {},
    async frame(key, t, raw, signal) {
      return await new Promise((resolve) => {
        finish = () => resolve({ t, status: 'unmapped', players: [], ball: null, scene: 1 })
        signal.addEventListener('abort', finish)
      })
    }
  }
  const { app, $, click, w } = await launch(t, 'basketball', { reader: fake, client })
  await app.open({ view: 'screen' })
  await click('#shareNow')
  assert.equal(app.sharing(), true)
  await click('#screenOnly')
  await click('#begin')
  assert.equal(app.active(), true)
  await assert.rejects(() => app.open({ view: 'demo' }))
  app.stopSharing()
  await tick()
  assert.equal(app.sharing(), false)
  assert.equal(app.active(), false)
  assert.equal(close, 1)
})

test('player export is scoped and clearly separates basketball and tennis stats', async () => {
  const { inspectCourt, chronicle, rosterCsv } = await import('../web/court-analysis.mjs')
  for (const sport of ['basketball', 'tennis']) {
    const game = courtDemo(sport)
    game.edits.push({ type: 'alias', id: 'A1', name: '=test()' })
    const report = inspectCourt(chronicle(game), 5)
    const data = rosterCsv(report, sport)
    assert.ok(data.includes("'=test()"))
    assert.ok(data.includes('이동'))
    assert.equal(data.includes('타구'), sport === 'tennis')
    assert.equal(data.includes('패스'), sport === 'basketball')
  }
})

test('basketball review switches between actual release and arrival without changing the evidence clock', async (t) => {
  const { app, $, click } = await launch(t, 'basketball')
  await app.open({ view: 'demo', t: 5.1 })
  await click('#events [data-event^="kickout/"]')
  const t1 = $('#timebar').valueAsNumber
  assert.match($('#evidence').textContent, /수신 간격/)
  await click('#compare')
  assert.match($('#modeFlag').textContent, /패스 출발 00:04/)
  await click('#arrival')
  assert.equal($('#compare').getAttribute('aria-pressed'), 'false')
  assert.equal($('#arrival').getAttribute('aria-pressed'), 'true')
  assert.match($('#modeFlag').textContent, /수신 00:04/)
  assert.equal($('#timebar').valueAsNumber, t1)
  await click('#compare')
  assert.equal($('#compare').getAttribute('aria-pressed'), 'true')
  await click('#compare')
  assert.equal($('#modeFlag').hidden, true)
})

test('moving back from a known event preserves forward navigation but scrubbing restores the time limit', async (t) => {
  const { d, $, click } = await launch(t, 'basketball')
  await click('#endReview')
  const count = +$('#nEvents').textContent
  const latest = $('#events [data-event]').dataset.event
  assert.ok(count > 8)
  await click('#events [data-event]')
  await click('#prevEvent')
  assert.equal($('#nextEvent').disabled, false)
  assert.equal(+$('#nEvents').textContent, count)
  assert.equal($('#unpin').hidden, false)
  await click('#nextEvent')
  assert.equal($('#events [aria-pressed=true]').dataset.event, latest)
  for (let i = 0; i < 8; i++) await click('#prevEvent')
  assert.ok(d.querySelector('#events [aria-pressed=true]'))
  assert.ok($('#eventPages').textContent.includes('2 /'))
  await click('#unpin')
  assert.ok(+$('#nEvents').textContent < count)
  await click('#beginReview')
  assert.equal(+$('#nEvents').textContent, 0)
  assert.equal($('#unpin').hidden, true)
})

for (const sport of ['basketball', 'tennis'])
  test(sport + ' team-specific targets survive saving and reopening without affecting the opponent', async (t) => {
    const { app, d, $, w, click } = await launch(t, sport)
    const initial = sport === 'basketball' ? 'spread' : 'cross'
    const custom = sport === 'basketball' ? 'corner' : 'approach'
    await click('[data-panel="plan"]')
    assert.equal($('#preset').value, initial)
    $('#preset').value = custom
    $('#preset').dispatchEvent(new w.Event('change'))
    assert.equal($('#preset').value, custom)
    await click('#teamB')
    assert.equal($('#preset').value, initial)
    const source = app.snapshot()
    const rr = new d.defaultView.FileReader()
    const txt = new Promise((ok) => {
      rr.onload = () => ok(rr.result)
    })
    rr.readAsText(source)
    const save = JSON.parse(await txt)
    assert.equal(save.plans.A.preset, custom)
    await app.open({ view: 'record', data: save })
    await click('[data-panel="plan"]')
    assert.equal($('#preset').value, custom)
    await click('#teamB')
    assert.equal($('#preset').value, initial)
  })

for (const sport of ['basketball', 'tennis'])
  test(
    sport + ' changes instructions at a measured moment and preserves old settings after reloading',
    async (t) => {
      const { app, d, $, w, click } = await launch(t, sport)
      const initial = sport === 'basketball' ? 'spread' : 'cross'
      const custom = sport === 'basketball' ? 'corner' : 'approach'
      const jump = (v) => {
        $('#timebar').value = v
        $('#timebar').dispatchEvent(new w.Event('input'))
      }
      await click('[data-panel="plan"]')
      jump(5.13)
      await click('#planSplit')
      assert.ok($('#planSplit').disabled)
      $('#preset').value = custom
      $('#preset').dispatchEvent(new w.Event('change'))
      jump(9.95)
      assert.match($('#insight').textContent, /직전 구간/)
      assert.ok($('#savePlans'))
      assert.equal($('#preset').value, custom)
      const source = app.snapshot()
      const rr = new d.defaultView.FileReader()
      const txt = new Promise((ok) => {
        rr.onload = () => ok(rr.result)
      })
      rr.readAsText(source)
      const save = JSON.parse(await txt)
      assert.equal(save.planChanges.length, 1)
      assert.equal(save.planChanges[0].t, 5.1)
      assert.equal(save.planChanges[0].side, 'A')
      await app.open({ view: 'record', data: save })
      await click('[data-panel="plan"]')
      jump(0)
      assert.equal($('#preset').value, initial)
      assert.equal(d.querySelector('#planMerge'), null)
      jump(6)
      assert.equal($('#preset').value, custom)
      await click('#teamB')
      assert.equal($('#preset').value, initial)
      await click('#teamA')
      await click('#planMerge')
      assert.equal($('#preset').value, initial)
    }
  )

test('a tennis exchange can be replayed at both contacts, retaining the observation clock and player context', async (t) => {
  const { app, $, click, d } = await launch(t, 'tennis')
  await app.open({ view: 'demo', t: 6.4 })
  assert.ok(d.querySelectorAll('#exchangeList [data-exchange]').length >= 2)
  await click('#exchangeList [data-exchange]')
  assert.match($('#evidence').textContent, /상대 횡이동/)
  assert.match($('#evidence').textContent, /복귀 오차/)
  assert.ok($('#exchangeCsv'))
  const observed = $('#timebar').valueAsNumber
  await click('#compare')
  assert.match($('#modeFlag').textContent, /첫 타점 00:03.1/)
  await click('#arrival')
  assert.match($('#modeFlag').textContent, /상대 타점 00:04.4/)
  assert.equal($('#timebar').valueAsNumber, observed)
  await click('#beginReview')
  assert.equal(d.querySelectorAll('#exchangeList [data-exchange]').length, 0)
  await click('#teamB')
  assert.equal($('#exchangeCsv').disabled, true)
})

test('basketball gap review shows both ends, never implies throw timestamps and supports undo', async (t) => {
  const { frame, record, person } = await import('./court-helpers.mjs')
  const { app, $, d, click } = await launch(t, 'basketball')
  const data = record(
    Array.from({ length: 16 }, (_, i) => {
      const p = [person('A1', 16, 4), person('A2', 21, 12)]
      const contact = i <= 3 ? 'A1' : i >= 13 ? 'A2' : null
      const sample = frame(i / 10, p, contact)
      sample.ball =
        i >= 4 && i <= 9
          ? null
          : { u: 0.14 + 0.015 * i, v: 0.5, w: 0.01, h: 0.018, x: null, y: null, source: 'appearance', q: 0.57 }
      return sample
    })
  )
  await app.open({ view: 'record', data })
  await click('#endReview')
  await click('#events [data-event]')
  assert.match($('#accept').textContent, /패스/)
  await click('#compare')
  assert.match($('#modeFlag').textContent, /공백 전 00:00.3/)
  await click('#arrival')
  assert.match($('#modeFlag').textContent, /공백 후 00:01.0/)
  await click('#accept')
  assert.match($('#events').textContent, /직접 확인/)
  await click('#undo')
  assert.ok(!d.querySelector('#events').textContent.includes('직접 확인'))
})

for (const [sport, match, before, arrival, title, why] of [
  ['basketball', 'singles', 3.95, 4, '픽앤롤', /골대|골밑/],
  ['basketball', 'singles', 4.9, 4.95, '킥아웃', /바깥|외곽/],
  ['tennis', 'singles', 3.15, 3.2, '다운더라인', /3\.2m|직선|복귀/],
  ['tennis', 'doubles', 3.15, 3.2, '포치', /전위|가로|파트너/]
]) test(sport + ' 관전 · ' + title + ' 확인 전에는 밝히지 않고 복귀 후 기존 분석을 유지한다', async t => {
  const { app, w, $, click } = await launch(t, sport, { t: before, match })
  await click('#watchEnter')
  assert.equal($('#watchBroadcast').hidden, false)
  assert.doesNotMatch($('#watchBroadcast').textContent, new RegExp(title))
  const scrub = time => {
    $('#timebar').value = String(time)
    $('#timebar').dispatchEvent(new w.Event('input', { bubbles: true }))
  }
  scrub(arrival)
  assert.match($('#watchPhase').textContent, new RegExp(title))
  assert.match($('#watchComment').textContent, why)
  await click('#watchWhy')
  assert.ok(!$('#watchMotion').hidden)
  const position = $('#watchMotionAt')
  assert.ok(+position.max > 2)
  position.value = '0'
  position.dispatchEvent(new w.Event('input'))
  assert.equal(+$('#timebar').value, arrival)
  assert.ok($('#watchMotionTime').textContent)
  await click('#watchMotionPlay')
  scrub(before)
  assert.ok($('#watchMotion').hidden)
  assert.doesNotMatch($('#watchBroadcast').textContent, new RegExp(title))
  await app.watch(false)
  assert.ok($('#watchBroadcast').hidden)
  assert.ok(!$('#watchDesk').hidden)
  assert.equal(+$('#timebar').value, before)
})

for(const sport of ['basketball','tennis'])test(sport+' 관전석 공유 제어가 중계와 분석의 상태를 따로 바꾼다',async t=>{
  let stops=0
  const reader={
    type:null, async screen(){this.type='screen'},freeze(){},async grab(t){return t},
    stop(){if(this.type==='screen')stops++;this.type=null}
  }
  const client={
    async start(){return 'session'}, async stop(){},
    async frame(key,t,raw,signal){
      await tick()
      return {t,status:'unmapped',players:[],ball:null,scene:1}
    }
  }
  const {app,$,click}=await launch(t,sport,{reader,client})
  t.after(()=>app.stopSharing())
  await app.open({view:'screen',watchWhenReady:true})
  await click('#shareNow')
  assert.ok($('#watchAtStart').checked)
  assert.ok($('#watchBroadcast').hidden)
  await click('#screenOnly')
  await click('#begin')
  for(let i=0;i<10 && $('#watchBroadcast').hidden;i++)await tick()
  assert.equal($('#watchShare').hidden,false)
  await click('#watchShare')
  await click('#watchSharePause')
  assert.match($('#pauseJob').textContent,/계속/)
  assert.ok($('#watchMap').hidden)
  assert.equal(stops,0)
  await click('#watchShare')
  await click('#watchSharePause')
  assert.match($('#pauseJob').textContent,/일시/)
  await click('#watchShare')
  await click('#watchShareStop')
  assert.equal(stops,1)
  assert.equal(app.sharing(),false)
  assert.ok($('#watchBroadcast').hidden)
})

test('농구와 테니스 실경기 예시는 기본 모드에서 좌표의 출처를 보여주고 연습 장면으로 바꾸면 지운다',async t=>{
  for(const [sport,id,pattern,t0] of [['basketball','closeout',/SkillCorner.*화면 밖/,6],
    ['tennis','again',/TrackNet.*착지/,8.9]]){
    const {app,$}=await launch(t,sport,{offline:true})
    await app.open({view:'scene',id})
    assert.equal(+$('#timebar').value,t0)
    assert.equal($('#courtSample').hidden,false)
    assert.match($('#sceneOrigin').textContent,pattern)
    await app.watch(true,false)
    assert.equal($('#watchSpeech').hidden,false)
    await app.watch(false)
    assert.equal(+$('#timebar').value,t0)
    await app.open({view:'demo'})
    assert.equal($('#courtSample').hidden,true)
    assert.equal($('#sceneOrigin').textContent,'')
  }
})

for (const sport of ['basketball','tennis']) test(sport+' 재생 시 움직임 보정을 끄더라도 기록은 그대로다',async t=>{
  const {app,click,$}=await launch(t,sport)
  const snap=async()=>new Promise(resolve=>{
    const r=new ($('body').ownerDocument.defaultView.FileReader)()
    r.onload=()=>resolve(r.result)
    r.readAsText(app.snapshot())
  })
  const saved=await snap()
  const control='[data-layer="smooth"]'
  assert.equal($(control).getAttribute('aria-pressed'),'true')
  await click(control)
  assert.equal($(control).getAttribute('aria-pressed'),'false')
  await click('#next')
  assert.equal(await snap(),saved)
  await click(control)
  assert.equal($(control).getAttribute('aria-pressed'),'true')
})

test('공유 중에만 현재 처리 속도를 보여주고 관전석의 공유 도움말에서도 확인할 수 있다', async (t) => {
  const reader = {
    type: null,
    async screen() {
      this.type = 'screen'
    },
    freeze() {},
    async grab(t) {
      return t
    },
    stop() {
      this.type = null
    }
  }
  const client = {
    async start() {
      return 'share'
    },
    async stop() {},
    async frame(key, t) {
      return { t, status: 'unmapped', players: [], ball: null, scene: 1 }
    }
  }
  const { app, $, click, w } = await launch(t, 'tennis', { reader, client })
  t.after(() => app.stopSharing())
  await app.open({ view: 'screen', watchWhenReady: true })
  await click('#shareNow')
  await click('#screenOnly')
  $('#mode').value = 'detail'
  $('#mode').dispatchEvent(new w.Event('change'))
  assert.match($('#modeHelp').textContent, /정밀/)
  assert.match($('#modeHelp').textContent, /빠르게/)
  await click('#begin')
  for (let i = 0; i < 16 && $('#watchBroadcast').hidden; i++) await tick()
  assert.ok($('#progressBar').hidden)
  assert.match($('#progressText').textContent, /목표 25장/)
  assert.match($('#progressText').textContent, /공 0\//)
  await click('#watchShare')
  assert.match($('#watchShareHelp').textContent, /목표 25장/)
  await click('#watchSharePause')
  assert.doesNotMatch($('#progressText').textContent, /장\/초/)
  await click('#watchShare')
  await click('#watchShareStop')
  assert.ok($('#progress').hidden)
})

for (const sport of ['basketball', 'tennis'])
  test(
    sport + ' · design from a real observation with the keyboard, compare the next position and reopen the plan',
    async (t) => {
      const { app, $, w, d, click } = await launch(t, sport)
      await app.open({ view: 'demo', t: 3 })
      await click('#coachToggle')
      await click('[data-coach="edit"]')
      await click('#placeTeam')
      const dialog = $('#planDialog')
      assert.ok(dialog.hasAttribute('open'))
      const read = () =>
        new Promise((resolve) => {
          const reader = new w.FileReader()
          reader.onload = () => resolve(JSON.parse(reader.result))
          reader.readAsText(app.snapshot())
        })
      const original = await read()
      const id = $('#targetPlayer').value
      $('#coachMap').dispatchEvent(
        new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
      )
      $('#planNote').value = '오른쪽으로 공간 만들기 <b>'
      await click('#planSave')
      assert.equal(dialog.hasAttribute('open'), false)
      assert.ok($('#insight').textContent.includes('오른쪽으로 공간 만들기 <b>'))
      assert.equal(d.querySelectorAll('#designList b b').length, 0)
      const saved = await read()
      assert.deepEqual(saved.frames, original.frames)
      const design = saved.designs[0]
      assert.equal(design.side, 'A')
      assert.equal(design.targets[0].id, id)
      assert.equal(design.targets.length, 1)
      assert.ok(
        design.targets[0].x > saved.frames.find((f) => f.t === design.t).players.find((p) => p.id === id).x
      )
      assert.equal($('#timebar').valueAsNumber, 3)
      await click('#endReview')
      const after = await read()
      await app.open({ view: 'record', data: after })
      await click('[data-panel="plan"]')
      assert.match($('#designList').textContent, /오른쪽으로 공간/)
      await click('#designList [data-review-target]')
      assert.ok(Math.abs($('#timebar').valueAsNumber - design.t - design.seconds) < 0.01)
      await click('#teamB')
      assert.doesNotMatch($('#insight').textContent, /오른쪽으로 공간/)
      await click('#teamA')
      await click('#beginReview')
      assert.doesNotMatch($('#insight').textContent, /오른쪽으로 공간/)
    }
  )

for (const sport of ['basketball', 'tennis'])
  test(
    sport +
      ' · the match report separates candidates and verified records, opens the evidence and downloads standalone HTML',
    async (t) => {
      const data = courtDemo(sport)
      data.teams[0] = '공격 <img src=x onerror="1">'
      data.notes.push({ t: 18, text: '아직 보이면 안 되는 메모 </style><script>' })
      const { app, $, d, w, click } = await launch(t, sport, { data, t: 5.2 })
      let blob, downloaded
      w.URL.createObjectURL = (file) => {
        blob = file
        return 'blob:export'
      }
      w.HTMLAnchorElement.prototype.click = function () {
        downloaded = this.download
      }
      const read = () =>
        new Promise((resolve) => {
          const reader = new w.FileReader()
          reader.onload = () => resolve(reader.result)
          reader.readAsText(blob)
        })
      await click('#report')
      const dlg = $('#matchReport')
      assert.ok(dlg.hasAttribute('open'))
      assert.ok(dlg.textContent.includes(data.teams[0]))
      assert.doesNotMatch(dlg.textContent, /아직 보이면/)
      assert.equal(dlg.querySelectorAll('[data-club]').length, 2)
      assert.equal(dlg.querySelectorAll('img,script').length, 0)
      assert.match(dlg.textContent, /선수별/)
      assert.match(dlg.textContent, /계획 이행/)
      assert.match(dlg.textContent, /후보/)
      await click('#reportHtml')
      const html = await read()
      assert.equal(downloaded, sport + '-report.html')
      assert.doesNotMatch(html, /아직 보이면|<script|<img|<button|blob:|https?:\/\//)
      assert.ok(html.includes('공격 &lt;img'))
      await click('#reportAll')
      assert.match(dlg.textContent, /아직 보이면/)
      await click('#reportHtml')
      const saved = await read()
      assert.doesNotMatch(saved, /<script|<img|<button/)
      assert.ok(saved.includes('아직 보이면'))
      const event = $('#matchReport [data-known]')
      const at = +event.dataset.known
      event.click()
      assert.equal(dlg.hasAttribute('open'), false)
      assert.ok(Math.abs($('#timebar').valueAsNumber - at) < 0.01)
      assert.equal(d.querySelector('#evidence h2').textContent, event.dataset.actionName)
      await click('#accept')
      await click('#checked')
      await click('#report')
      assert.match(dlg.textContent, /확인한 전술만/)
      assert.equal(dlg.querySelectorAll('[data-known]').length, 1)
      await click('#closeReport')
      assert.equal(dlg.hasAttribute('open'), false)
      await app.open({ view: 'demo', t: 0 })
      await click('#report')
      assert.ok(!dlg.textContent.includes(data.teams[0]))
    }
  )

test('opening another match or setup releases the last report, placement and input handlers', async (t) => {
  const { app, $, d, click } = await launch(t, 'basketball')
  await click('#coachToggle')
  await click('[data-coach="edit"]')
  await click('#placeTeam')
  $('#planNote').value = '다른 경기에 남지 않는 작전'
  assert.equal($('#planDialog').open, true)
  await app.open({ view: 'demo', t: 4 })
  assert.equal($('#planDialog').open, false)
  assert.equal($('#planNote').value, '')
  assert.equal($('#targetPlayer').options.length, 0)
  assert.equal($('#coachMap').onkeydown, null)
  assert.equal($('#planSave').onclick, null)
  await click('#report')
  assert.ok($('#matchReport').open)
  await app.open({ view: 'new' })
  assert.equal($('#matchReport').open, false)
  assert.equal($('#reportHtml').onclick, null)
  assert.equal($('#reportContent').childElementCount, 0)
  assert.ok(!d.querySelector('main').classList.contains('coaching'))
})

test('a report link brings its supporting play into view and clears stale labels on close', async (t) => {
  const { click, $, w } = await launch(t, 'tennis')
  const visited = []
  w.HTMLElement.prototype.scrollIntoView = function () {
    visited.push(this.id)
  }
  await click('#report')
  await click('#reportAll')
  await click('#matchReport [data-known]')
  assert.ok(visited.includes('evidence'))
  assert.equal($('#reportContent').textContent, '')
  assert.equal($('#reportPlans').onclick, null)
})

test('a narrow live pane has a smaller backing store, a wide pane regains detail without moving the playhead', async (t) => {
  const { w, $, click } = await launch(t, 'basketball')
  const field = $('#court'),
    tick = $('#timebar').valueAsNumber
  let width = 368
  Object.defineProperty(field, 'clientWidth', { get: () => width })
  Object.defineProperty(field, 'clientHeight', { get: () => (width * 815) / 1450 })
  Object.defineProperty(w, 'devicePixelRatio', { value: 2 })
  w.dispatchEvent(new w.Event('resize'))
  assert.ok(field.width >= 736 && field.width <= 960)
  assert.equal(field.width * 815, field.height * 1450)
  await click('#follow')
  width = 910
  w.dispatchEvent(new w.Event('resize'))
  assert.equal(field.width, 1450)
  assert.equal(field.height, 815)
  assert.equal($('#timebar').valueAsNumber, tick)
  assert.equal($('#follow').getAttribute('aria-pressed'), 'true')
})

for (const sport of ['basketball', 'tennis'])
  test(sport + ' · cancelling a placement is reversible for this side and match only', async (t) => {
    const { app, $, d, click } = await launch(t, sport)
    await app.open({ view: 'demo', t: 3, coach: true, tab: 'edit' })
    await click('#placeTeam')
    await click('#holdPlayer')
    $('#planNote').value = '자리 유지'
    await click('#planSave')
    assert.match($('#designList').textContent, /자리 유지/)
    await click('#designList [data-cancel-design]')
    assert.equal(d.querySelector('#designList'), null)
    await click('#report')
    await click('#reportAll')
    assert.doesNotMatch($('#reportContent').textContent, /자리 유지/)
    await click('#closeReport')
    await click('#teamB')
    assert.equal(d.querySelector('#undoDesign'), null)
    await click('#teamA')
    await click('#undoDesign')
    assert.match($('#designList').textContent, /자리 유지/)
    assert.equal(d.querySelector('#undoDesign'), null)
    await click('#designList [data-cancel-design]')
    await click('#beginReview')
    assert.equal(d.querySelector('#undoDesign'), null)
    await click('#endReview')
    assert.ok($('#undoDesign'))
    await app.open({ view: 'demo', t: 5, coach: true, tab: 'edit' })
    assert.equal(d.querySelector('#undoDesign'), null)
  })

test('a focused scene menu tracks the latest playhead on blur without jumping while browsing', async (t) => {
  const { app, $, click, w } = await launch(t, 'basketball')
  await app.open({ view: 'demo' })
  await click('#endReview')
  const select = $('#tacticSelect')
  const last = select.value
  assert.ok(select.options.length >= 3)
  select.focus()
  const seek = $('#timebar')
  seek.valueAsNumber = 5.1
  seek.dispatchEvent(new w.Event('input'))
  assert.equal(select.value, last)
  select.blur()
  assert.ok(select.value)
  assert.notEqual(select.value, last)
  assert.equal(seek.valueAsNumber, 5.1)
})

for (const sport of ['basketball', 'tennis']) {
  test(
    sport + ' · 화면 공유는 코트 자동 탐색으로 바로 시작하고 보정 전 화면 좌표는 인식 상태를 켠 경우에만 표시한다',
    async (t) => {
      let config
      const fake = {
        async screen() {
          this.type = 'screen'
        },
        freeze() {},
        stop() {
          this.type = null
        },
        async grab(t) {
          return t
        }
      }
      const client = {
        async start(cfg) {
          config = cfg
          return 'first'
        },
        async stop() {},
        async frame(k, t) {
          return {
            t,
            scene: 2,
            status: 'unmapped',
            reason: 'anchors',
            players: [{ id: 'P01', side: '?', x: null, y: null, u: 0.31, v: 0.6, w: 0.06, h: 0.16, q: 0.9 }],
            ball: { x: null, y: null, u: 0.61, v: 0.47, w: 0.02, h: 0.02, source: 'yolox', q: 0.87 }
          }
        }
      }
      const { app, $, click } = await launch(t, sport, { reader: fake, client })
      t.after(() => app.stopSharing())
      await app.open({ view: 'screen' })
      await click('#shareNow')
      assert.equal($('#begin').disabled, false)
      assert.equal($('#screenOnly').checked, false)
      assert.match($('#anchorStatus').textContent, /자동/)
      assert.ok($('#watchAtStart').checked)
      await click('#begin')
      assert.equal(config.autoCourt, true)
      assert.deepEqual(config.anchors, [])
      for (let i = 0; i < 60 && !/1명/.test($('#watchDeskReason').textContent); i++) await new Promise((resolve) => setTimeout(resolve, 10))
      assert.equal($('#watchBroadcast').hidden, false)
      assert.ok($('#watchMini').hidden && $('#watchBrief').hidden)
      await click('#watchLayoutStatus')
      assert.equal($('#watchMap').hidden, false)
      assert.equal($('#watchMiniWait').hidden, true)
      assert.match($('#fieldTitle').textContent, /화면/)
      assert.match($('#phaseCaption').textContent, /1명/)
      assert.equal($('#watchBallToggle').hidden, sport !== 'tennis')
      if (sport === 'tennis') {
        assert.equal($('#watchBallToggle').getAttribute('aria-pressed'), 'false')
        await click('#watchBallToggle')
        await click('[data-watch-view="flat"]')
        assert.equal($('#watchBallToggle').getAttribute('aria-pressed'), 'true')
      }
      assert.equal($('#adjustView').disabled, true)
      await click('[data-watch-view="follow"]')
      assert.equal($('#watchMini').dataset.rendering, 'follow')
      await click('[data-watch-view="tilt"]')
      assert.equal($('#watchMini').dataset.rendering, 'flat')
      await click('[data-watch-view="real"]')
      assert.equal($('#watchMini').dataset.camera, 'real')
      assert.equal($('#watchMini').dataset.rendering, 'flat')
      assert.ok($('#watchScene').hidden)
      assert.match($('#watchMapCaption').textContent, /2D/)
      assert.ok(!$('#watchMap').hidden)
      assert.equal($('#fault').textContent, '')
      app.stopSharing()
      await tick()
      await click('[data-panel="tactics"]')
      assert.match($('#insight').textContent, /화면 위치 추적/)
      assert.match($('#insight').textContent, /선수.*1명/)
      await click('[data-panel="quality"]')
      assert.match($('#insight').textContent, /화면 추적.*선수.*공/)
      await click('#report')
      assert.match($('#reportContent').textContent, /화면 추적.*선수.*공/)
    }
  )
}

test('추천 영상 옆의 경기만 선택하고 수동 영역을 바꾸거나 취소해도 보정점이 생기지 않는다', async (t) => {
  const reference = {
    width: 1600,
    height: 900,
    ownerDocument: {
      createElement: () => ({
        getContext: () => ({
          drawImage() {},
          getImageData(_x, _y, width, height) {
            const data = new Uint8ClampedArray(width * height * 4).fill(19)
            for (let x = 24; x < 408; x++)
              for (let y = 31; y < 247; y++) data.set([186, 142, 66, 255], (y * width + x) * 4)
            return { width, height, data }
          }
        })
      })
    }
  }
  const reader = {
    async screen() {
      this.type = 'screen'
    },
    freeze() {
      this.fullPreview = reference
      return (this.reference = reference)
    },
    setRegion(region) {
      this.region = region
      if (!region) return (this.reference = reference)
      return (this.reference = { width: Math.round(region[2] * 1600), height: Math.round(region[3] * 900) })
    },
    stop() {
      this.type = this.region = this.fullPreview = null
    }
  }
  const { app, w, $, click } = await launch(t, 'basketball', { reader })
  const overlay = $('#overlay'),
    video = $('#video')
  for (const [key, val] of Object.entries({ videoWidth: 1600, videoHeight: 900 }))
    Object.defineProperty(video, key, { value: val })
  for (const [key, val] of Object.entries({ clientWidth: 800, clientHeight: 450 }))
    Object.defineProperty($('#media'), key, { value: val })
  $('#frozen').getContext = () => ({ drawImage() {} })
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 450 })
  await app.open({ view: 'screen' })
  await click('#shareNow')
  assert.equal($('#areaTools').hidden, false)
  assert.match($('#areaHint').textContent, /자동/)
  assert.match(video.style.clipPath, /inset/)
  const auto = reader.region
  await click('#pickArea')
  assert.equal($('#begin').disabled, true)
  assert.equal($('#frozen').width, 1600)
  await click('#pickArea')
  assert.equal(reader.region, auto)
  assert.equal($('#begin').disabled, false)
  await click('#pickArea')
  const move = (type, x, y) => {
    const evt = new w.MouseEvent(type, { clientX: x, clientY: y, button: 0, cancelable: true })
    Object.defineProperty(evt, 'pointerId', { value: 1 })
    overlay['on' + type](evt)
  }
  move('pointerdown', 610, 411)
  move('pointermove', 400, 300)
  move('pointerup', 50, 51)
  await click('#overlay')
  assert.equal($('#frozen').width, 1120)
  assert.equal($('#frozen').height, 720)
  assert.equal($('#backPoint').disabled, true)
  assert.equal($('#begin').disabled, false)
  await click('#clearArea')
  assert.equal(video.style.clipPath, '')
  assert.equal($('#frozen').width, 1600)
  assert.equal($('#fault').textContent, '')
  app.stopSharing()
})

test('작은 공유 영상에는 테니스 공이 잘 보이도록 영역 크기와 장면 갱신 방법을 안내한다', async (t) => {
  const reader = {
    width: 880,
    async screen() {
      this.type = 'screen'
    },
    freeze() {
      const shot = {
        width: this.width,
        height: Math.round((this.width * 9) / 16),
        ownerDocument: { createElement: () => ({ getContext: () => null }) }
      }
      this.reference = this.fullPreview = shot
      return shot
    },
    stop() {
      this.type = null
    }
  }
  const { app, $, click } = await launch(t, 'tennis', { reader })
  $('#frozen').getContext = () => ({ drawImage() {} })
  await app.open({ view: 'screen' })
  await click('#shareNow')
  assert.equal($('#fault').textContent, '')
  $('#setupMore').open = true
  await tick()
  assert.match($('#areaHint').textContent, /880 × 495/)
  assert.match($('#areaHint').textContent, /크게.*장면 갱신/)
  reader.width = 1600
  await click('#freezeAgain')
  assert.match($('#areaHint').textContent, /1600 × 900/)
  assert.doesNotMatch($('#areaHint').textContent, /크게/)
  $('#mode').value = 'fast'
  $('#mode').onchange()
  assert.match($('#areaHint').textContent, /1280 × 720/)
  assert.equal($('#begin').disabled, false)
  app.stopSharing()
})

for (const sport of ['basketball', 'tennis'])
  test(sport + ' · 연결 취소와 미리보기 실패 뒤 재시도하고 선택한 범위만 세로·가로로 관전한다', async (t) => {
    const requests = []
    let stops = 0, samples = 0, ended
    const reader = {
      async screen(onEnd, options) {
        requests.push(options)
        if (requests.length === 1) throw new DOMException('cancel', 'NotAllowedError')
        this.type = 'screen'
        ended = onEnd
      },
      freeze() {
        if (requests.length === 2) throw Error('미리보기 실패')
        this.region = [0.25, 0, 0.5, 1]
        return this.reference = { width: 960, height: 1080 }
      },
      async grab(t) { return t },
      stop() {
        if (this.type) stops++
        this.type = null
      }
    }
    const client = {
      async start() { return sport },
      async stop() {},
      async frame(key, t) {
        samples++
        return { t, status: 'unmapped', players: [], ball: null, scene: 1 }
      }
    }
    const { app, $, w, click } = await launch(t, sport, { reader, client })
    let width = 320, height = 640
    const video = $('#video')
    Object.defineProperties(video, { videoWidth: { value: 1920 }, videoHeight: { value: 1080 } })
    Object.defineProperties($('#media'), { clientWidth: { get: () => width }, clientHeight: { get: () => height } })
    $('#frozen').getContext = () => ({ drawImage() {} })
    await app.open({ view: 'screen' })
    assert.match($('#emptyInput').textContent, /OTT나 YouTube가 재생 중인 탭 또는 창을 선택/)
    assert.equal($('#setupMore').open, false)
    assert.equal($('#begin').textContent, '관전 시작')
    await click('#shareNow')
    assert.match($('#tip').textContent, /다시 연결/)
    await click('#shareNow')
    assert.match($('#fault').textContent, /미리보기 실패/)
    assert.equal(stops, 1)
    await click('#shareNow')
    assert.equal(video.style.visibility, 'hidden')
    await click('#disconnect')
    assert.equal(stops, 2)
    assert.equal($('#begin').disabled, true)
    await click('#shareNow')
    assert.ok(requests.every((q) => q.audio === false))
    await click('#begin')
    assert.ok(samples > 0)
    assert.equal(video.style.visibility, '')
    assert.equal(video.style.width, '640px')
    assert.equal(video.style.left, '-160px')
    assert.equal(video.style.clipPath, 'inset(0% 25% 0% 25%)')
    assert.ok($('#frozen').hidden && $('#overlay').hidden)
    width = 960
    height = 540
    w.dispatchEvent(new w.Event('resize'))
    assert.equal(video.style.width, '960px')
    assert.equal($('#overlay').style.left, '240px')
    assert.equal($('#overlay').style.width, '480px')
    await app.watch(false)
    await click('#overlayButton')
    assert.ok($('#frozen').hidden && $('#overlay').hidden)
    await app.watch(true)
    assert.match($('#progressText').textContent, /원본 실시간/)
    ended()
    await tick()
    assert.equal(stops, 3)
    assert.equal(app.active(), false)
  })

for (const sport of ['basketball', 'tennis'])
  test(sport + ' · 관전 설정에서 선수와 공 표시를 요청한 동안만 선택 영역을 지연 재생한다', async (t) => {
    const tennis = sport === 'tennis'
    const game = courtDemo(sport)
    let now = 0, respond, samples = 0, stops = 0, copies = 0, ballVisible = false
    const reader = {
      async screen() { this.type = 'screen' },
      freeze() { this.region = [0.25, 0, 0.5, 1] },
      async grab(t) { return t },
      stop() {
        if (this.type) stops++
        this.type = null
      }
    }
    const client = {
      async start() { return sport },
      async stop() {},
      frame(key, time, data, signal) {
        const frame = structuredClone(game.frames[Math.round(time * 20)])
        frame.t = time
        frame.players.forEach((p, i) => Object.assign(p, { u: 0.2 + 0.06 * i, v: 0.6, w: 0.05, h: 0.15 }))
        if (tennis) frame.contact = null
        if (tennis) frame.ball = ballVisible
          ? { u: 0.4, v: 0.45, w: 0.02, h: 0.02, source: 'tennis', q: 0.95, x: null, y: null }
          : null
        return new Promise((resolve) => {
          const finish = () => resolve(frame)
          signal.addEventListener('abort', finish, { once: true })
          respond = () => {
            signal.removeEventListener('abort', finish)
            samples++
            finish()
          }
        })
      }
    }
    const { w, $, click, app } = await launch(t, sport, { reader, client })
    const video = reader.video = $('#video')
    const frozen = $('#frozen')
    const rect = { left: 0, top: 0, width: 960, height: 540 }
    for (const id of ['#media', '#watchBroadcast']) $(id).getBoundingClientRect = () => rect
    Object.defineProperties($('#media'), { clientWidth: { value: 960 }, clientHeight: { value: 540 } })
    Object.defineProperties(video, {
      readyState: { value: 3 }, videoWidth: { value: 1920 }, videoHeight: { value: 1080 },
      currentTime: { get: () => now / 1000 }
    })
    // Drive the real stream and watch controls with a deterministic 20 Hz source.
    w.performance.now = () => now
    const pending = new Map()
    let serial = 0
    w.requestAnimationFrame = (callback) => { pending.set(++serial, callback); return serial }
    w.cancelAnimationFrame = (id) => pending.delete(id)
    const present = (milliseconds) => {
      now += milliseconds
      const callbacks = [...pending.values()]
      pending.clear()
      for (const callback of callbacks) callback(now)
    }
    const advance = async (count) => {
      for (let i = 0; i < count; i++) {
        present(50)
        const release = respond
        respond = null
        assert.ok(release, $('#fault').textContent || '다음 분석 표본 대기')
        release()
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    const original = () => {
      assert.equal(video.style.visibility, '')
      assert.equal(video.style.clipPath, 'inset(0% 25% 0% 25%)')
      assert.equal(frozen.hidden, true)
      assert.equal(frozen.width, 0)
      for (const id of ['#overlay', '#watchMarks', '#watchBall']) assert.ok($(id).hidden, id)
    }
    await app.open({ view: 'screen' })
    await click('#shareNow')
    $('#fps').value = 20
    const create = w.document.createElement.bind(w.document)
    w.document.createElement = (tag, ...options) => {
      const el = create(tag, ...options)
      if (tag === 'canvas') el.getContext = () => ({
        drawImage(source, ...args) {
          if (source !== video) return
          assert.deepEqual(args.slice(0, 4), [480, 0, 960, 1080])
          copies++
          el.when = now
        }
      })
      return el
    }
    frozen.getContext = () => ({ drawImage(source) { frozen.when = source.when } })
    try {
      await click('#begin')
      await advance(3)
      original()
      await click('#watchShare')
      assert.match($('#watchShareHelp').textContent, /원본 실시간/)
      await click('#watchShare')
      await click('#watchSettings')
      assert.equal($('#watchSettings').getAttribute('aria-expanded'), 'true')
      await click('#watchMapToggle')
      await click('#watchMapToggle')
      await advance(3)
      original()
      assert.equal(samples, 6)
      assert.equal(copies, 0)
      assert.equal($('#watchLocate').getAttribute('aria-pressed'), 'false')
      assert.equal($('#watchBallToggle').hidden, !tennis)
      assert.equal($('#watchBallToggle').getAttribute('aria-pressed'), 'false')
      await click('#watchLocate')
      original()
      let marked = false
      for (let i = 0; i < 110 && !marked; i++) {
        await advance(1)
        marked = !$('#watchMarks').hidden
      }
      assert.ok(marked, $('#watchSpeech').textContent)
      assert.ok(!frozen.hidden && frozen.when < now && copies > 0)
      assert.ok($('#overlay').hidden)
      // The video clock keeps moving while the analyzer stops responding.
      present(1200)
      original()
      await advance(10)
      assert.ok(!frozen.hidden && frozen.when < now)
      await click('#watchLocate')
      original()
      const previous = copies
      await advance(3)
      assert.equal(copies, previous)
      ballVisible = true
      await click(tennis ? '#watchBallToggle' : '#watchLocate')
      original()
      await advance(10)
      assert.ok(!frozen.hidden && frozen.when < now)
      if (tennis) assert.equal($('#watchBall').hidden, false)
      await click('#watchClean')
      original()
      await click('#watchClean')
      await advance(10)
      assert.equal(frozen.hidden, false)
      await click('#watchLeave')
      assert.ok($('#watchBroadcast').hidden)
      await advance(4)
      assert.ok(!frozen.hidden && !$('#overlay').hidden)
      await click('#overlayButton')
      original()
      await click('#watchEnter')
      assert.equal($('#watchLocate').getAttribute('aria-pressed'), 'false')
      await click('#watchSettings')
      await click('#watchLocate')
      await advance(10)
      assert.ok(!frozen.hidden)
      await click('#watchShare')
      await click('#watchSharePause')
      original()
      assert.equal(stops, 0)
      await click('#watchShare')
      await click('#watchShareStop')
      assert.equal(stops, 1)
      assert.equal(app.sharing(), false)
      assert.equal(app.active(), false)
      assert.ok(frozen.hidden && $('#videoHome').hidden)
    } finally {
      app.stopSharing()
      await tick()
    }
  })

for (const [sport, scene, at, bearing, altitude, yes, no] of [
  ['basketball', 'fastbreak', 9.6, -13, 27, 'made', 'missed'],
  ['tennis', 'cross', 15.3, 90, 20, 'point', 'error']
]) test('MS-82 · ' + sport + ' 직접 열기, 독립 시점, 결과 확인과 저장 복원', async t => {
  const { app, $, click, w, d } = await launch(t, sport, { scene, t: at, camera: 'real' })
  const selected = () => assert.equal($('#real').getAttribute('aria-pressed'), 'true')
  selected()
  assert.match($('#fieldHint').textContent, /방송 시점/)
  assert.equal(+$('#bearing').value, bearing)
  assert.equal(+$('#altitude').value, altitude)
  $('#bearing').value = 19
  await click('#tilt')
  assert.equal(+$('#bearing').value, 0)
  $('#bearing').value = 34
  await click('#real')
  assert.equal(+$('#bearing').value, 19)
  await click('#resetAngle')
  assert.equal(+$('#bearing').value, bearing)
  await click('#follow')
  assert.equal(+$('#bearing').value, 34)
  await click('#real')
  await click('#coachToggle')
  await click('#coachToggle')
  selected()
  assert.equal(+$('#timebar').value, at)
  await click('[data-panel="review"]')
  await click('#result-' + yes)
  await click('#result-' + no)
  const reader = new w.FileReader()
  const text = new Promise(resolve => { reader.onload = () => resolve(reader.result) })
  reader.readAsText(app.snapshot())
  const data = JSON.parse(await text)
  assert.equal(data.notes.length, 1)
  assert.equal(data.notes[0].tag, 'court:' + no)
  assert.equal(data.notes[0].t, at)
  await app.open({ view: 'record', data, camera: 'real', t: at })
  selected()
  await click('[data-panel="review"]')
  assert.equal($('#result-' + no).getAttribute('aria-pressed'), 'true')
  await click('#clearResult')
  assert.equal(d.querySelector('#clearResult'), null)
  await app.watch(true)
  await app.watch(false)
  selected()
})

for (const [sport, scene, at, yes, no, corrected] of [
  ['basketball', 'fastbreak', 9.6, 'made', 'missed', '슛 실패'],
  ['tennis', 'cross', 15.3, 'point', 'error', '실점']
]) test('MS-102 · ' + sport + ' 전체창 주 판정은 미니맵과 독립적으로 표시한다', async t => {
  const { createRequire } = await import('node:module')
  const { foot } = await import('../tools/sources.mjs')
  const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
  const { app, $, click, w } = await launch(t, sport, { scene, t: at, camera: 'real' })
  const labels = []
  for (const id of ['court', 'watchScene']) {
    const canvas = $('#' + id)
    // Use the renderer's native canvas path without a DOM floor cache.
    Object.defineProperty(canvas, 'ownerDocument', { value: null })
    const ctx = createCanvas(canvas.width, canvas.height).getContext('2d')
    const text = ctx.fillText.bind(ctx)
    ctx.fillText = (label, ...args) => {
      labels.push(label)
      text(label, ...args)
    }
    canvas.getContext = () => ctx
  }
  const row = $('#courtWatchResult')
  await app.watch(true)
  await click('[data-watch-view="real"]')
  if (sport === 'basketball') {
    assert.equal(row.hidden, false)
    assert.equal(row.textContent, '림 접근 · 결과 미확인')
    assert.ok(!labels.includes(row.textContent))
  } else assert.ok(row.hidden)
  await app.watch(false)
  await click('[data-panel="review"]')
  await click('#result-' + yes)
  await click('#result-' + no)
  assert.ok(row.hidden)
  assert.ok(labels.some(label => label.endsWith(corrected)))
  labels.length = 0
  await app.watch(true)
  assert.ok(row.closest('.sv-hud-top'))
  assert.ok(row.textContent.endsWith(corrected))
  assert.ok(!labels.includes(row.textContent))
  await click('[data-watch-view="flat"]')
  await click('#watchMapToggle')
  assert.equal(row.hidden, false)
  await click('#watchClean')
  assert.ok(row.closest('.sv-unmarked'))
  await click('#watchClean')
  assert.ok(!row.closest('.sv-unmarked'))
  const bar = $('#timebar')
  for (const [time, visible] of [[at - 0.1, false], [at, true], [at + 1.5, false]]) {
    bar.value = time
    bar.dispatchEvent(new w.Event('input'))
    assert.equal(!row.hidden && row.textContent.endsWith(corrected), visible, String(time))
  }
  await app.watch(false)
  bar.value = at
  bar.dispatchEvent(new w.Event('input'))
  // Simulate the split layout set by mediaLayout when the original is shown.
  $('#videoHome').hidden = false
  $('#theatre').classList.add('split')
  await app.watch(true)
  assert.ok(row.hidden)
  labels.length = 0
  await click('#watchMapToggle')
  await click('[data-watch-view="real"]')
  assert.ok(labels.some(label => label.endsWith(corrected)))
})
