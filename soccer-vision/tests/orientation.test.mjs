import test from 'node:test'
import assert from 'node:assert/strict'
import { checkCoaching, empty } from '../web/match.mjs'
import { setDirection, savedDirection } from '../web/progression.mjs'
import { setPeriodDirection, restartGuide, periodDirection } from '../web/orientation.mjs'

const settings = { start: 0, end: 9, skip: [] }
const point = (id, team, x, y, role = 'player') => [id, team, role, 0, 0, 1, 1, x, y]
function samples() {
  const frames = []
  for (let i = 0; i <= 90; i++) {
    const t = i / 10
    const p = []
    for (let j = 0; j < 6; j++) {
      p.push(point(1 + j, 'H', j === 0 ? 52 : 16 + j * 5, j === 0 ? 34 : 8 + j * 8))
      p.push(point(13 + j, 'A', 62 + j * 4, 8 + j * 9))
    }
    if (t >= 4.5) for (const player of p) player[7] = 105 - player[7]
    frames.push({
      scene: t < 3 ? 1 : 2,
      period: t < 4.5 ? '전반' : '후반',
      map: true,
      state: 'play',
      p,
      t,
      b: [9, 9, 0.75, 'expert', 52.5, 34]
    })
  }
  return { frames, fps: 10, settings, projection: { method: 'tripod' } }
}

test('both teams change ends only from a confirmed sample in the same named period', () => {
  const ed = empty(),
    r = samples()
  setPeriodDirection(ed, settings, r.frames[12], 'A', -1)
  assert.equal(periodDirection(ed, 'H', r.frames[11]), 0)
  assert.equal(savedDirection(ed, 'H', r.frames[12]), 1)
  assert.equal(savedDirection(ed, 'A', r.frames[36]), -1)
  assert.equal(savedDirection(ed, 'A', r.frames[50]), 0)
  assert.equal(savedDirection(ed, 'H', { ...r.frames[36], period: '' }), 0)
  setDirection(ed, settings, r.frames[36], 'A', 1)
  assert.equal(savedDirection(ed, 'A', r.frames[36]), 1)
  assert.equal(savedDirection(ed, 'H', r.frames[36]), 1)
  setDirection(ed, settings, r.frames[36], 'A', 0)
  assert.equal(savedDirection(ed, 'A', r.frames[36]), -1)
  setPeriodDirection(ed, settings, r.frames[38], 'H', 0)
  assert.equal(savedDirection(ed, 'A', r.frames[36]), -1)
  assert.equal(savedDirection(ed, 'A', r.frames[40]), 0)
  assert.equal(savedDirection(ed, 'A', r.frames[20]), -1)
  setPeriodDirection(ed, settings, r.frames[50], 'H', -1)
  assert.equal(savedDirection(ed, 'A', r.frames.at(-1)), 1)
  setPeriodDirection(ed, settings, r.frames[50], 'A', -1)
  assert.equal(savedDirection(ed, 'A', r.frames.at(-1)), -1)
  assert.throws(() => setPeriodDirection(ed, settings, r.frames[12], '?', 1))
  assert.throws(() => setPeriodDirection(ed, settings, { ...r.frames[50], period: undefined }, 'A', -1))
  assert.throws(() => setPeriodDirection(ed, settings, r.frames[12], 'H', 2))
  assert.throws(() =>
    checkCoaching({ ...ed, periodDirections: [...ed.periodDirections, ed.periodDirections[0]] }, settings)
  )
  assert.doesNotThrow(() => checkCoaching(ed, settings))
})

test('a centre setup is only suggested with repeated positions and never changes the record automatically', () => {
  const r = samples(),
    ed = empty()
  const inspect = restartGuide(r, ed)
  assert.equal(inspect(0.4).length, 0)
  const early = inspect(2.2)
  assert.equal(early.length, 1)
  assert.equal(early[0].direction, 1)
  assert.equal(early[0].period, '전반')
  assert.ok(early[0].known >= 0.5 && early[0].known <= 2.2)
  assert.equal(early[0].ball, true)
  assert.equal(inspect(7).at(-1).direction, -1)
  assert.deepEqual(inspect(2.2), early)
  assert.deepEqual(ed, empty())
  const stream = { ...r, frames: [] }
  const incremental = restartGuide(stream, ed)
  for (const f of r.frames) {
    stream.frames.push(f)
    assert.deepEqual(incremental(f.t), inspect(f.t))
  }
})

test('an opponent at the spot, weak geometry, a break or duplicate tracks cannot imply a direction', () => {
  for (const alter of [
    (f) => {
      f.p[1][7] = 52.5
      f.p[1][8] = 34
    },
    (f) => {
      f.p = f.p.slice(0, 6)
    },
    (f) => {
      f.p.forEach((p) => {
        p[0] = p[1] === 'H' ? 1 : 2
      })
    },
    (f) => {
      f.p[3][7] = 53
      f.p[3][8] = 34
    },
    (f) => {
      f.p[0][7] = 22
      f.b[3] = 'flow'
    },
    (f) => {
      f.scene = Math.floor((f.t + 0.0001) * 3)
    },
    (f) => {
      f.period = ''
    },
    (f) => {
      f.map = false
    },
    (f) => {
      f.state = 'ad'
    },
    (f) => {
      f.p.push(point(85, 'H', 103, 34, 'keeper'))
    }
  ]) {
    const r = samples()
    r.frames = r.frames.slice(0, 25)
    r.frames.forEach(alter)
    assert.deepEqual(restartGuide(r, empty())(3), [], String(alter))
  }
})
test('centre setup guidance follows swaps, missing ball observations and review exclusions', () => {
  const ed = empty(),
    r = samples()
  r.frames.forEach((f) => {
    f.b = []
  })
  const guide = restartGuide(r, ed)
  assert.equal(guide(2)[0].ball, false)
  ed.swap = true
  assert.equal(guide(2)[0].direction, -1)
  ed.skip = [[0, 2.5]]
  assert.deepEqual(guide(2), [])
  assert.equal(guide(4.4)[0].scene, 2)
})

function fieldRun() {
  const frames = []
  for (let i = 0; i < 1680; i++) {
    const t = i / 10
    const period = t < 68 ? '전반' : '후반'
    const move = 9 * Math.sin(0.18 * t)
    const p = []
    for (const [side, off] of [
      ['H', 0],
      ['A', 10]
    ]) {
      for (let k = 0; k < 6; k++) {
        const x = 30 + k * 5 + off + move
        p.push(point(off + k + 1, side, period === '전반' ? x : 105 - x, 10 + k * 7))
      }
    }
    p.push(point(39, '?', 8, 36, 'keeper'), point(40, '?', 97, 32, 'keeper'))
    frames.push({ scene: period === '전반' ? 3 : 7, period, map: true, state: 'play', p, t, b: [] })
  }
  return { frames, fps: 10, settings: { ...settings, end: 168 }, projection: { method: 'tripod' } }
}

test('공격 방향 추정은 완료된 구간의 필드 선수만 사용하고 새 전반이나 후반에는 다시 기다린다', async () => {
  const { fieldOrder } = await import('../web/orientation.mjs')
  const r = fieldRun(),
    ed = empty()
  const before = JSON.stringify(ed)
  const infer = fieldOrder(r)
  assert.equal(infer(r.frames[199], ed), null)
  const forward = infer(r.frames[200], ed)
  assert.equal(forward.home, 1)
  assert.equal(forward.agree, 5)
  assert.ok(forward.last < 20)
  assert.equal(infer(r.frames[687], ed), null)
  // At 91 s the second half has five sections, but the field sample
  // hasn't moved the required 10 m yet.
  assert.equal(infer(r.frames[910], ed), null)
  assert.equal(infer(r.frames[930], ed).home, -1)
  assert.deepEqual(infer(r.frames[200], ed), forward)
  const partial = { ...r, frames: r.frames.slice(0, 201) }
  assert.deepEqual(fieldOrder(partial)(r.frames[200], ed), forward)
  assert.equal(JSON.stringify(ed), before)
  const swapped = { ...ed, swap: true }
  assert.equal(infer(r.frames[200], swapped).home, -1)
})

test('공격 방향을 보류할 상황은 정지 대형, 한쪽 화면, 서로 반대한 신호, 보이지 않는 전후반, 제외 구간이다', async () => {
  const { fieldOrder } = await import('../web/orientation.mjs')
  for (const change of ['still', 'tight', 'flips', 'hidden', 'skip', 'camera', 'stale', 'cameraMove', 'stopped']) {
    const r = fieldRun(),
      ed = empty()
    if (change === 'skip') ed.skip = [[0.4, 42]]
    if (change === 'camera') r.projection.method = 'auto'
    for (const f of r.frames) {
      if (change === 'stopped' && f.t > 12) f.state = 'close'
      if (change === 'hidden') delete f.period
      if (change === 'still') f.p = r.frames[0].p
      if (change === 'tight') f.p = f.p.filter((p) => p[0] > 3)
      if (change === 'stale' && f.t >= 15 && f.t < 61) f.p = []
      if (change === 'cameraMove' && f.t >= 55) f.map = false
      if (change === 'flips' && Math.floor(f.t / 4) % 2 === 0) for (const p of f.p) p[7] = 105 - p[7]
    }
    const time = change === 'stale' ? 62 : 56
    assert.equal(fieldOrder(r)(r.frames[time * 10], ed), null, change)
  }
})

test('한 경기를 나눠서 받거나 틱을 건너뛰어도 현재까지 관측한 동일한 방향을 이용한다', async () => {
  const { fieldOrder } = await import('../web/orientation.mjs')
  const r = fieldRun(),
    ed = empty(),
    online = { ...r, frames: [] }
  const live = fieldOrder(online),
    staticRead = fieldOrder(r)
  for (const [i, f] of r.frames.entries()) {
    online.frames.push(f)
    if (i % 13 !== 0) continue
    assert.deepEqual(live(f, ed), staticRead(f, ed))
  }
})

test('같은 전후반에 강했던 이전 방향과 좁은 화면이 충돌할 때는 새 공격 방향을 보류한다', async () => {
  const { fieldOrder } = await import('../web/orientation.mjs')
  const r = fieldRun(),
    ed = empty()
  const all = []
  for (let i = 0; i <= 2100; i++) {
    const src = r.frames[i % 620]
    const p = src.p.map((row) => [...row])
    if (i >= 1690) for (const actor of p) actor[7] = 105 - actor[7]
    all.push({ ...src, t: i / 10, p: i > 820 && i < 1690 ? [] : p })
  }
  r.frames = all
  const read = fieldOrder(r)
  assert.equal(read(all[780], ed).home, 1)
  assert.equal(read(all[2100], ed), null)
  assert.equal(fieldOrder(r)(all[2100], ed), null)
  const excerpt = { ...r, frames: all.slice(960) }
  assert.equal(fieldOrder(excerpt)(all[2100], ed).home, -1)
})

test('관전 미니맵의 방향은 대형, 골키퍼, 사용자의 전후반 지정 순으로 근거를 구분한다',async()=>{
 const {soccerReader}=await import('../web/commentary.mjs')
 const r=fieldRun()
 r.events=[]
 r.info={sampleWidth:1050,sampleHeight:680,duration:168}
 r.settings.home='동백'
 r.settings.away='소나무'
 for(const f of r.frames) {
   f.owner=2
   f.b=[120,100,.8,'expert',...f.p[1].slice(7)]
 }
 const ed=empty(),read=soccerReader()
 assert.ok(!read(r,ed,15,'H').direction)
 const first=read(r,ed,22,'H')
 assert.equal(first.direction.home,1)
 assert.equal(first.direction.source,'대형 추정')
 assert.match(first.direction.detail,/동백.*오른쪽.*소나무.*왼쪽/)
 assert.ok(first.facts.includes(first.direction.detail))
 assert.equal(read(r,ed,25,'A').direction.home,1)
 assert.ok(!read(r,ed,69,'H').direction)
 assert.equal(read(r,ed,100,'A').direction.home,-1)
 assert.ok(!ed.periodDirections?.length && !ed.directions?.length)
 const assigned=empty()
 setPeriodDirection(assigned,r.settings,r.frames[220],'H',-1)
 const pinned=read(r,assigned,22,'H')
 assert.equal(pinned.direction.home,-1)
 assert.equal(pinned.direction.source,'직접 지정')
 assert.equal(read(r,assigned,21,'H').direction.home,1)
 for(const f of r.frames)f.p.find(p=>p[0]===39)[1]='H'
 const keeper=soccerReader()(r,empty(),2,'H')
 assert.equal(keeper.direction.home,1)
 assert.equal(keeper.direction.source,'골키퍼 추정')
})

test('골키퍼가 한쪽 선까지 자리를 비우거나 반대 골문에 나타난 경우 하나의 위치로 방향을 뒤집지 않는다',async()=>{
 const {soccerReader}=await import('../web/commentary.mjs')
 const r=fieldRun()
 r.events=[]
 const ed=empty(),read=soccerReader()
 for (const f of r.frames) {
   const keeper=f.p.find(p=>p[0]===39)
   keeper[1]='H'
   if(f.t>=7)keeper[7]=98
   if(f.t>=7&&f.t<23)keeper[8]=14
 }
 assert.equal(read(r,ed,5,'H').direction.home,1)
 assert.ok(!read(r,ed,16,'H').direction)
 assert.equal(read(r,ed,22,'H').direction.home,1)
 assert.ok(!read(r,ed,25,'H').direction)
 assert.equal(read(r,ed,22,'H').direction.home,1)
})
test('골키퍼가 왼쪽 한계선에 있어도 오른쪽 골문으로 간주하지 않는다',async()=>{
 const {soccerReader}=await import('../web/commentary.mjs')
 const r=fieldRun()
 r.events=[]
 for(const f of r.frames){
   const p=f.p.find(p=>p[0]===39)
   p[7]=24
   p[1]='H'
 }
 assert.equal(soccerReader()(r,empty(),5,'H').direction?.home,1)
})
test('앞선 방향 판단을 명시적으로 보류하면 패스나 전술을 설명할 때 다시 추측하지 않는다',async()=>{
 const {coachingMoment,tacticalComparison}=await import('../web/tactics.mjs')
 const {gameLens}=await import('../web/progression.mjs')
 const r=fieldRun()
 r.events=[]
 for (const f of r.frames)f.p.find(p=>p[0]===39)[1]='H'
 const m=coachingMoment(r,empty(),2,'H',[])
 assert.equal(tacticalComparison(m,[]).direction,1)
 assert.equal(tacticalComparison(m,[],{direction:null}).direction,0)
 assert.equal(gameLens(m,[]).direction,1)
 assert.equal(gameLens(m,[],null).direction,0)
})
