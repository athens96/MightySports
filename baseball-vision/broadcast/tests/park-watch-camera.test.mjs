import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { watchPark } from '../public/park-renderer.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { LiveScene, replayScene } from '../public/park-scene.mjs'

function clip(index) {
  const record = recordedClips[index]
  return diamondWatch({ ...record, actions: record.analysis.vision.events })
}
const read = clip(1)
const pixels = (c) => Buffer.from(c.data())
const fresh = (mode, frame, options) => {
  const c = createCanvas(228, 148)
  watchPark(c, mode, frame, null, options)
  return pixels(c)
}

function changed(a, b) {
  let count = 0
  for (let i = 0; i < b.length; i += 4) {
    if (Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k]))) >= 20) count++
  }
  return count * 4 / b.length
}

for (const mode of ['tilt', 'follow', 'real']) {
  test(mode + ' · 42초 타석에서 상대 관측만 드나들고 실제 컷은 즉시 전환한다', () => {
    for (const smooth of [true, false]) {
      const c = createCanvas(228, 148)
      let previous
      for (const t of [41.98, 42, 42.1, 42.22, 42.3, 42.34, 42.36, 42.39]) {
        const frame = read.frame(t, smooth)
        const options = { smooth, playing: true }
        const caption = watchPark(c, mode, frame, null, options)
        const now = pixels(c)
        if (t === 42) assert.match(caption, /상대 위치 추정 3명 · 공 표시/)
        if (t === 42.34) assert.match(caption, /공 미확인/)
        if (previous && t < 42.39) assert.ok(changed(previous, now) < 0.2, String(t))
        assert.ok(now.equals(fresh(mode, frame, options)), '탐색 ' + t)
        watchPark(c, mode, frame, null, { smooth, playing: false })
        assert.ok(now.equals(pixels(c)), '정지 ' + t)
        watchPark(c, mode, frame, null, options)
        assert.ok(now.equals(pixels(c)), '재생 ' + t)
        previous = now
      }
    }
  })

  test(mode + ' · 상대 선수와 공은 별도로 움직이고 구장 표본과 전술 투영은 유지한다', () => {
    const c = createCanvas(228, 148)
    const frame = read.frame(42, true)
    const original = structuredClone(frame)
    const people = frame.people.filter((p) => p.layout !== 'relative')
    const local = frame.people.find((p) => p.layout === 'relative')
    const actions = recordedClips[1].analysis.vision.events.filter((e) => e.id !== local.id)
    const field = replayScene(actions, frame.ms, { smooth: true })
    assert.deepEqual(field.people, people)
    const options = { smooth: false, drawTactics: assert.fail }
    const known = fresh(mode, field, { smooth: false })
    watchPark(c, mode, frame, null, options)
    const mixed = pixels(c)
    const area = changed(known, mixed)
    assert.ok(area > 0.005 && area < 0.04)
    const moved = read.frame(42, true)
    moved.people.find((p) => p.id === local.id).x++
    watchPark(c, mode, moved, null, options)
    assert.ok(!pixels(c).equals(mixed))
    const ball = { ...local, role: undefined, y: 1 }
    const onlyBall = { ...field, ball: [ball] }
    watchPark(c, mode, onlyBall, null, options)
    const withBall = pixels(c)
    watchPark(c, mode, { ...onlyBall, ball: [{ ...ball, x: ball.x + 1 }] }, null, options)
    assert.ok(!pixels(c).equals(withBall))
    let called = 0
    watchPark(c, mode, field, null, { drawTactics() { called++ } })
    assert.equal(called, 1)
    assert.ok(pixels(c).equals(known))
    assert.deepEqual(frame, original)
  })

  test(mode + ' · 같은 시각과 shot 번호를 쓰는 다른 기록 및 관측 공백은 시야를 공유하지 않는다', () => {
    const c = createCanvas(228, 148)
    const actions = recordedClips[1].analysis.vision.events
    const pitch = actions.find((e) => e.id === 26)
    const other = structuredClone(pitch)
    delete other.platePlayers.batter
    const first = replayScene([pitch], 41980, { smooth: true })
    const second = replayScene([other], 42000, { smooth: true })
    assert.ok(first.people.some((p) => p.role === 'batter' && p.x > 0))
    assert.ok(second.people.length && second.people.every((p) => p.role !== 'batter'))
    for (const gap of [false, true]) {
      watchPark(c, mode, first)
      if (gap) assert.equal(watchPark(c, mode, null), null)
      watchPark(c, mode, second)
      assert.ok(pixels(c).equals(fresh(mode, second)))
    }
  })
}

test('포수가 뒤늦게 잡힌 축소 동작에서 현재 선수 좌표는 바뀌어도 투구 시야는 돌아가지 않는다', () => {
  const record = clip(2)
  const before = record.frame(51.7, false)
  const after = record.frame(51.75, false)
  const hitter = (f) => f.people.find((p) => p.role === 'batter')
  assert.ok(hitter(before).x * hitter(after).x < 0)
  for (const mode of ['tilt', 'follow', 'real']) {
    const observe = (frame) => {
      let width
      const image = fresh(mode, frame, {
        smooth: false,
        drawTactics(ctx, ground) {
          width = ground(0, 18)[0] - ground(0, 0)[0]
        }
      })
      assert.ok(Math.abs(width) > 40)
      return { image, side: Math.sign(width) }
    }
    const a = observe(before)
    const b = observe(after)
    assert.equal(a.side, b.side)
    assert.notEqual(a.side, observe(read.frame(41.9, false)).side)
    assert.ok(!a.image.equals(b.image))
  }
})

test('앞으로 나타날 타자 정보로 시야를 미리 회전하지 않는다', () => {
  const pitch = recordedClips[1].analysis.vision.events.find((e) => e.id === 26)
  const delayed = structuredClone(pitch)
  const ms = pitch.startMs + 120
  delayed.platePlayers.batter = delayed.platePlayers.batter.filter((p) => p.ms > ms)
  assert.ok(delayed.platePlayers.batter.length)
  const before = replayScene([delayed], ms, { smooth: true })
  delete delayed.platePlayers.batter
  const unknown = replayScene([delayed], ms, { smooth: true })
  assert.ok(before.people.length && !before.people.some((p) => p.role === 'batter'))
  for (const mode of ['tilt', 'follow', 'real']) {
    assert.ok(fresh(mode, before).equals(fresh(mode, unknown)))
  }
})

test('실시간 표본에서 직전 타석 방향만 쓰고 관측자와 버퍼 초기화를 구분한다', () => {
  for (const smooth of [false, true]) {
    const feed = new LiveScene({ smooth })
    const mound = { id: 5, role: 'mound', x: 424, y: 300, w: 60, h: 155 }
    const batter = { id: 14, role: 'batter', x: 302, y: 260, w: 42, h: 120 }
    const add = (ms, p) => feed.update({
      ms, view: 'plate', camera: { start: 0 }, people: p ? [{ ...mound }, p] : [{ ...mound }], ball: []
    })
    add(100, batter)
    add(300)
    add(500, { ...batter, id: 19, x: 554 })
    const earlier = feed.at(100)
    const gap = feed.at(300)
    assert.deepEqual(gap.people.map((p) => p.id), [5])
    feed.reset()
    add(300)
    const reset = feed.at(300)
    for (const mode of ['tilt', 'follow', 'real']) {
      const width = (scene) => {
        let side
        fresh(mode, scene, { smooth, drawTactics(ctx, ground) {
          side = Math.sign(ground(0, 18)[0] - ground(0, 0)[0])
        } })
        return side
      }
      assert.equal(width(earlier), width(gap))
      assert.notEqual(width(gap), width(reset))
    }
  }
})

test('작은 화면의 단독 선수·공과 여러 상대 표본은 나타난 동안에만 좁은 영역에 그린다', () => {
  const runners = clip(7), play = clip(10)
  for (const width of [108, 180, 228]) {
    const c = createCanvas(width, Math.round(width * 444 / 684))
    const options = { smooth: true, playing: false }
    for (const mode of ['tilt', 'follow', 'real']) {
      for (const [record, t, limit] of [
        [read, 30.15, 0.03],
        [read, 42, 0.04],
        [read, 42.334, 0.04],
        [runners, 54.345, 0.085],
        [play, 117.7, 0.085],
        [play, 117.75, 0.085]
      ]) {
        const field = record.frame(t, true)
        field.people = field.people.filter((p) => p.layout !== 'relative')
        field.ball = field.ball.filter((p) => p.layout !== 'relative')
        watchPark(c, mode, field, null, options)
        const initial = pixels(c)
        const sample = record.frame(t, true)
        const caption = watchPark(c, mode, sample, null, options)
        assert.match(caption, /상대 위치 추정/)
        if (t === 30.15 || t === 117.7) assert.match(caption, /공 표시/)
        const area = changed(initial, pixels(c))
        assert.ok(area > 0.004 && area < limit, mode + ' ' + width + 'px ' + t + 's ' + area)
        watchPark(c, mode, field, null, options)
        assert.ok(initial.equals(pixels(c)))
        watchPark(c, mode, sample, null, options)
        watchPark(c, mode, null)
        assert.ok(pixels(c).every((v) => v === 0))
      }
    }
  }
})
