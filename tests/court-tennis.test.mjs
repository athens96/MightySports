import test from 'node:test'
import assert from 'node:assert/strict'
import { person as p, frame as f, ball, record } from './court-helpers.mjs'
import { chronicle, inspectCourt } from '../web/court-analysis.mjs'
import { tennisShape, recoveryTarget } from '../web/court-tennis.mjs'

function rally({ sameWing = false, extra = false } = {}) {
  const rows = []
  const end = extra ? 38 : 20
  for (let i = 0; i <= end; i++) {
    const t = i / 10
    const s = i < 5 ? 5 - i : i <= 15 ? i - 5 : i <= 25 ? 25 - i : i <= 35 ? i - 25 : 45 - i
    const x = 1 + s * 2.15
    const a = p('A1', 1, 2 + Math.min(3, Math.max(0, (i - 5) * 0.32)))
    const b = p('B1', 22.5, sameWing ? 2.65 : 8.4)
    const own = [5, 25].includes(i) ? a : [15, 35].includes(i) ? b : null
    const y = own?.y ?? 2 + ((b.y - 2) * s) / 10
    rows.push(f(t, [a, b], own?.id, ball(x, y)))
  }
  return record(rows, 'tennis')
}
const events = (r, k) => chronicle(r).events.filter((e) => e.kind === k)

test('a stroke needs a nearby player and a sustained reversal with causal timestamps', () => {
  const d = rally()
  const hist = chronicle(d)
  const a = inspectCourt(hist, 0.6)
  assert.equal(a.events.length, 0)
  const [hit] = inspectCourt(hist, 0.7).events
  assert.equal(hit.kind, 'stroke')
  assert.equal(hit.t, 0.5)
  assert.equal(hit.known, 0.7)
  assert.equal(hit.id, 'A1')
  assert.equal(events(d, 'stroke').length, 2)
  for (const f of d.frames) f.contact = null
  assert.equal(events(d, 'stroke').length, 0)
})

test('the exchange describes both contact zones without inferring landing, serve or score', () => {
  const d = rally()
  const c = events(d, 'cross')
  assert.equal(c.length, 1)
  assert.equal(c[0].known, 1.7)
  assert.equal(c[0].rally, 2)
  assert.equal(c[0].to, 'B1')
  assert.ok(c[0].evidence.some((a) => a.includes('타점')))
  assert.equal(events(d, 'line').length, 0)
  assert.equal(events(rally({ sameWing: true }), 'line').length, 1)
  for (const kind of ['landing', 'score', 'serve', 'return']) assert.equal(events(d, kind).length, 0)
})

test('a cut, a missing ball inside the reversal window, an outlier or a repeated side cannot make a false rally', () => {
  const d = rally()
  d.frames[10] = f(1, [], null, null, { status: 'off' })
  assert.equal(events(d, 'cross').length, 0)
  const a = rally()
  a.frames[6].ball = null
  assert.equal(events(a, 'stroke').length, 1)
  const b = rally()
  b.frames[5].ball = ball(-7, 2)
  assert.equal(events(b, 'stroke').length, 1)
  const c = rally()
  for (const frame of c.frames) frame.players[1].side = 'A'
  assert.equal(events(c, 'cross').length, 0)
})

test('serve plus one uses an explicitly marked serve and cannot infer a bounce from a projected flight', () => {
  const d = rally({ extra: true })
  assert.equal(events(d, 'plusOne').length, 0)
  d.edits.push({ type: 'stroke', t: 0.5, id: 'A1', serve: true })
  assert.equal(events(d, 'serve').length, 1)
  assert.equal(events(d, 'stroke').length, 3)
  assert.equal(events(d, 'return').length, 1)
  assert.equal(events(d, 'plusOne').length, 1)
  assert.equal(events(d, 'rally').length, 1)
  d.edits.push({ type: 'landing', t: 1.2, x: 20, y: 7 })
  const [land] = events(d, 'landing')
  assert.equal(land.known, 1.2)
  assert.equal(land.id, 'A1')
  assert.ok(Math.abs(land.depth - 3.77) < 0.001)
})

test('recovery target depends on opponent position, and the net approach uses measured progress', () => {
  const d = rally()
  const near = recoveryTarget(p('B1', 22, 2), p('A1', 1, 7))
  const far = recoveryTarget(p('B1', 22, 9), p('A1', 1, 7))
  assert.notEqual(near.y, far.y)
  assert.equal(near.x, 1)
  assert.equal(events(d, 'recovery').length, 1)
  for (const [i, f] of d.frames.entries()) f.players[0].x = 1 + Math.max(0, i - 5) * 0.52
  assert.equal(events(d, 'approach').length, 1)
  assert.equal(events(d, 'approach')[0].id, 'A1')
})

test('doubles shape distinguishes two up, split and baseline, and incomplete pairs abstain', () => {
  const a = p('A1', 9, 2),
    b = p('A2', 9.8, 7)
  assert.equal(tennisShape([a, b], 'A', 'doubles').label, '두 명 네트')
  assert.equal(tennisShape([a, p('A2', 1, 8)], 'A', 'doubles').label, '전위·후위')
  assert.equal(tennisShape([p('A1', 2, 2), p('A2', 1, 8)], 'A', 'doubles').label, '두 명 후위')
  assert.equal(tennisShape([a], 'A', 'doubles').label, '파트너 확인 중')
})

function cameraFlight(xs, far = true) {
  const rows = xs.map((x, i) => {
    const v = far ? 0.27 : 0.76
    const h = far ? 0.09 : 0.18
    const a = { ...p(far ? 'B1' : 'A1', far ? 25 : 0, 5), u: 0.48, v, w: h * 0.35, h }
    const obj =
      x == null
        ? null
        : { ...ball(x, 5, 'tennis'), u: 0.5 + i * 0.0004, v: v - (far ? 0.61 : 0.47) * h, w: 0.004, h: 0.007 }
    return f(i / 25, [a], obj ? a.id : null, obj)
  })
  return record(rows, 'tennis')
}

test('a high ball behind the far baseline is a credible return only with measured screen proximity and outgoing flight', () => {
  const d = cameraFlight([21, 24, 27, 29, 31, 33, 34.4, 34.4, 34.2, 33.7, 33.3, 32.7, 31.6, 30, 28])
  const hits = events(d, 'stroke')
  assert.equal(hits.length, 1)
  assert.ok(hits[0].t >= 0.2 && hits[0].t <= 0.32)
  assert.ok(hits[0].known > hits[0].t)
  for (const frame of d.frames) frame.ball.u = 0.08
  assert.equal(events(d, 'stroke').length, 0)
})

test('a bounce plateau near the receiver is not a second shot and one missing 25fps sample may be bridged', () => {
  const d = cameraFlight([14, 11, 8.8, 6, 3.1, 3.0, 3.2, 3.25, 3.22, 3.15, 3.45, null, 7.9, 10.3, 13.7], false)
  const hits = events(d, 'stroke')
  assert.equal(hits.length, 1)
  assert.ok(hits[0].t >= 0.28 && hits[0].t <= 0.44)
  const still = cameraFlight([7.8, 5.2, 3.8, 3.2, 3.1, 3.3, 3.6, 3.55, 3.4, 3.2, 3, 2.8, 2.9, 3.1], false)
  assert.equal(events(still, 'stroke').length, 0)
})

test('a weak detached point cannot hide a repeatable outgoing trajectory', () => {
  const d = cameraFlight([21, 24, 27, 29, 31, 33, 34.2, 34.1, 33.7, 33.3, 36.3, 32.1, 31.1])
  d.frames[10].ball.q = 0.05
  assert.equal(events(d, 'stroke').length, 1)
})

test('a serve is separate from a discretionary cross, and the first reply is timed at the return', () => {
  const d = rally({ extra: true })
  d.edits.push({ type: 'stroke', t: 0.5, id: 'A1', serve: true })
  const h = chronicle(d)
  const early = inspectCourt(h, 1.6)
  assert.equal(early.exchanges.length, 0)
  const ready = inspectCourt(h, 1.7)
  assert.equal(ready.exchanges.length, 1)
  assert.equal(ready.exchanges[0].phase, 'serve')
  assert.equal(ready.plan.rows.find((x) => x.key === 'cross').total, 0)
  const reply = ready.events.find((e) => e.kind === 'return')
  assert.equal(reply.t, 1.5)
  assert.equal(reply.known, 1.7)
  const full = inspectCourt(h, 3.8)
  assert.deepEqual(
    full.exchanges.map((q) => q.phase),
    ['serve', 'return', 'plusOne']
  )
  assert.equal(full.plan.rows.find((x) => x.key === 'cross').total, 1)
  assert.equal(full.exchanges[1].sent, 1.5)
  assert.equal(full.exchanges[1].received, 2.5)
  assert.equal(full.exchanges[1].seconds, 1)
  assert.ok(full.exchanges[1].receiverMove >= 0)
  assert.ok(full.exchanges[0].miss < full.exchanges[0].initialMiss)
  assert.equal(full.exchanges[0].coverage, 1)
  assert.equal(full.exchanges[0].usable, true)
  assert.equal(inspectCourt(h, 3.8, { confirmed: true }).exchanges.length, 0)
})

test('a long blind flight is shown as unverified and cannot raise a course target', () => {
  const d = rally()
  for (const f of d.frames) if (f.t >= 0.8 && f.t <= 1.2) f.ball = null
  const report = inspectCourt(chronicle(d))
  assert.equal(report.exchanges.length, 1)
  assert.equal(report.exchanges[0].usable, false)
  assert.ok(report.exchanges[0].gap > 0.5)
  assert.equal(report.plan.rows.find((x) => x.key === 'cross').total, 0)
  assert.equal(report.plan.rows.find((x) => x.key === 'cross').skip, 1)
  assert.equal(
    report.events.some((e) => e.kind === 'recovery'),
    false
  )
})

test('player swaps cannot create a recovery gain or a net rush over a missing track', () => {
  const d = rally()
  for (const [i, t] of d.frames.entries()) {
    if (t.t >= 0.7 && t.t <= 1.3) t.players = t.players.filter((p) => p.id !== 'A1')
    else t.players[0].x = 1 + Math.max(0, i - 5) * 0.52
  }
  const result = inspectCourt(chronicle(d))
  assert.equal(result.exchanges[0].miss, null)
  assert.equal(
    result.events.find((q) => q.kind === 'approach' || q.kind === 'recovery'),
    undefined
  )
})
test('individual exchanges expose the choice to change from a diagonal to the line', async () => {
  const d = rally({ extra: true })
  for (const q of d.frames) if (q.t >= 1.6) q.players[0].y = 8.4
  const s = inspectCourt(chronicle(d))
  assert.equal(s.exchanges[1].kind, 'line')
  assert.equal(s.exchanges[1].previous, 'cross')
  assert.equal(s.exchanges[1].changed, true)
  assert.equal(s.exchanges[2].changed, false)
  const { exchangeCSV } = await import('../web/court-analysis.mjs')
  assert.match(exchangeCSV(s), /상대 횡이동/)
  assert.match(exchangeCSV(s), /다운더라인/)
})

import { courtWatch } from '../web/court-watch.mjs'
import { commentaryClock } from '../web/watch.mjs'

test('여러 프레임에 걸쳐 반대편까지 간 공은 단일 검출 점수가 낮아도 두 타점을 확인한 뒤에만 설명한다', () => {
  const d=rally()
  for(const f of d.frames)f.ball.q=.24
  const history=chronicle(d)
  const e=history.events.find(e=>e.exchange)
  assert.ok(e.exchange.usable&&e.q<.35)
  const talk=commentaryClock()
  for(const f of history.frames){
    const c=courtWatch(history,f.t)
    const {view}=talk(c)
    if(f.t<e.known)assert.notEqual(c.key,e.key)
    else if(f.t===e.known){
      assert.equal(c.key,e.key)
      assert.equal(view.cue.key,e.key)
      assert.ok(c.facts.some(s=>/네트 양쪽/.test(s)))
    }
  }
  assert.notEqual(courtWatch(history,e.known,'',true).key,e.key)
  d.edits.push({type:'verdict',key:e.key,value:'reject'})
  assert.notEqual(courtWatch(chronicle(d),e.known).key,e.key)
})

test('반복 왕복하거나 화면 중앙을 건너는 근거가 없는 공에는 코스를 붙이지 않는다', () => {
  for(const edit of [
    h=>{for(const f of h.frames)f.ball.x=5},
    h=>{for(const [i,f]of h.frames.entries())f.ball.x=i%2?2:22},
    h=>{for(const f of h.frames)if(f.t>.7&&f.t<1.3)f.ball=null},
    h=>{for(const f of h.frames)f.ball.source='motion'},
    h=>{h.frames[9].scene=5}
  ]){
    const h=chronicle(rally())
    const e=h.events.find(e=>e.exchange)
    edit(h)
    assert.notEqual(courtWatch(h,e.known).key,e.key)
  }
})
