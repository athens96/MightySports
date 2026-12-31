import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { parseArchive } from '../public/analysis.mjs'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { flatPark, paintDiamond, paintDiamondPlay, watchPark } from '../public/park-renderer.mjs'
import { base, mound, previewScene } from '../public/park-scene.mjs'

const views = ['tilt', 'follow', 'real']
const pixels = (canvas) => Buffer.from(canvas.data())
const pitch = (ms) => {
  const scene = previewScene(ms)
  return { ...scene, people: scene.people.slice(-3) }
}

test('관전 2D는 기존 다이아몬드의 선수·궤적과 픽셀이 일치한다', () => {
  const scene = previewScene(4650)
  const canvas = createCanvas(240, 156)
  const reference = createCanvas(240, 156)
  const project = flatPark()
  paintDiamond(reference.getContext('2d'), project)
  paintDiamondPlay(reference.getContext('2d'), project, scene)
  watchPark(canvas, 'flat', scene, null, { drawTactics: assert.fail })
  assert.ok(pixels(canvas).equals(pixels(reference)))
})

for (const mode of views) {
  test(mode + ' · 투구·스윙·번트·포구·주루 자세는 해당 표본에만 반응한다', () => {
    const canvas = createCanvas(200, 130)
    const motions = [
      ['pitcher', { lift: 0.96, arms: 0.8 }],
      ['batter', { hand: 0.87 }],
      ['batter', { bunt: { tilt: 0.24, ms: 610 } }],
      ['catcher', { reach: 1, glove: 0.5 }],
      ['moving', { drive: 1, running: true, gait: 1.2 }],
      ['moving', { seated: 0.9 }],
      ['moving', { dive: 0.95 }],
      ['player', { receive: 1 }],
      ['player', { gather: 1 }],
      ['player', { toss: 1, release: 0.9 }]
    ]
    for (const [role, change] of motions) {
      const scene = pitch(610)
      const player = scene.people.find((p) => p.role === role)
      if (!player)
        scene.people = [
          {
            x: base - 2,
            z: base - 2,
            role,
            layout: 'diamond',
            direction: 0.8,
            squad: role === 'moving' ? 'attack' : 'defense'
          }
        ]
      const before = structuredClone(scene)
      watchPark(canvas, mode, scene)
      const idle = pixels(canvas)
      Object.assign(player ?? scene.people[0], change)
      watchPark(canvas, mode, scene)
      assert.ok(!pixels(canvas).equals(idle), JSON.stringify(change))
      watchPark(canvas, mode, before)
      assert.ok(pixels(canvas).equals(idle))
    }
  })

  test(mode + ' · 전술선은 그라운드 다음, 관측된 선수와 공 이전에만 그린다', () => {
    const canvas = createCanvas(244, 158)
    const scene = { ms: 1280, people: [{ role: 'pitcher', x: 0, z: mound }], ball: [{ x: 0, y: 0, z: 6 }] }
    let calls = 0,
      locations
    const drawTactics = (ctx, project, seconds) => {
      calls++
      assert.equal(seconds, 1.28)
      const [u, v] = project(0, mound)
      const [x, y] = project(0, 6)
      assert.ok(Math.hypot(u - x, v - y) > 40)
      assert.ok(ctx.getImageData(1, 1, 1, 1).data[3] > 0)
      ctx.fillStyle = '#ff00ff'
      ctx.fillRect(0, 0, 440, 300)
      ctx.globalAlpha = 0
      const { a, d } = ctx.getTransform()
      locations = [
        [u * a, v * d],
        [x * a, y * d]
      ]
    }
    watchPark(canvas, mode, scene, null, { drawTactics })
    const ctx = canvas.getContext('2d')
    const [[u, v], [x, y]] = locations
    assert.deepEqual([...ctx.getImageData(1, 1, 1, 1).data], [255, 0, 255, 255])
    // The space between the legs changes with the stance and viewing angle.
    const body = ctx.getImageData(u - 10, v - 26, 20, 22).data
    assert.ok(body.filter((value, i) => i % 4 === 1 && value > 0).length > 45)
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data
    assert.ok(r > 220 && g > 190 && b > 80)
    scene.people[0].layout = 'relative'
    assert.match(watchPark(canvas, mode, scene, null, { drawTactics }), /상대 위치 추정/)
    assert.equal(calls, 1)
  })

  test(mode + ' · 미래 표본·누락·장면 전환을 연결하지 않고 원본을 보존한다', () => {
    const c = createCanvas(220, 144)
    const scene = {
      ms: 600,
      people: [
        {
          role: 'moving',
          x: base,
          z: base,
          layout: 'diamond',
          squad: 'attack',
          path: [
            { x: 17, z: 17, ms: 510, layout: 'diamond' },
            { x: base, z: base, ms: 600, layout: 'diamond' }
          ]
        }
      ],
      ball: [{ x: 17, z: 19, y: 1, ms: 600, layout: 'diamond' }]
    }
    watchPark(c, mode, scene)
    const image = pixels(c)
    scene.people[0].path.push({ x: 0, z: 30, ms: 610, layout: 'diamond' })
    scene.people.push({ role: 'batter', x: -3, z: 0, ms: 620 })
    scene.ball.unshift({ x: 2, z: 20, y: 3, ms: 560, layout: 'return0' })
    scene.ball.push({ x: 14, z: 31, y: 1, ms: 615, layout: 'diamond' })
    const before = structuredClone(scene)
    watchPark(c, mode, scene)
    assert.ok(image.equals(pixels(c)))
    assert.deepEqual(scene, before)
    scene.ball.push(null)
    assert.match(watchPark(c, mode, scene), /공 미확인/)
    for (const missing of [null, {}, { ms: 120, ball: [{ x: NaN, z: 0 }] }, { ms: 3, people: [{ x: 1 }] }]) {
      assert.equal(watchPark(c, mode, missing, null, { drawTactics: assert.fail }), null)
      assert.ok(pixels(c).every((v) => v === 0))
    }
  })

  test(mode + ' · 축소 동작·일시정지·역방향 탐색·크기 변경에 이전 카메라가 남지 않는다', () => {
    const c = createCanvas(200, 130)
    const run = (ms) => ({
      ms,
      people: [
        { role: 'moving', x: 16, z: 18, layout: 'diamond', direction: 0.8, running: true, squad: 'attack' }
      ]
    })
    const reduced = { smooth: false, playing: true }
    watchPark(c, mode, run(1200), null, reduced)
    const still = pixels(c)
    watchPark(c, mode, run(1350), null, reduced)
    assert.ok(still.equals(pixels(c)))
    const play = { smooth: true, playing: true }
    for (const options of [play, { smooth: true, playing: false }]) {
      watchPark(c, mode, run(1430), null, play)
      watchPark(c, mode, pitch(1340), null, options)
      const fresh = createCanvas(c.width, c.height)
      watchPark(fresh, mode, pitch(1340), null, options)
      assert.ok(pixels(fresh).equals(pixels(c)))
    }
    c.width = 248
    c.height = 161
    watchPark(c, mode, pitch(1340))
    const fresh = createCanvas(248, 161)
    watchPark(fresh, mode, pitch(1340))
    assert.ok(pixels(fresh).equals(pixels(c)))
  })
}

test('실습 기록의 투구와 주루를 소형 화면에서 반복 재생하고 같은 시각에 멈춘다', () => {
  const record = parseArchive(
    readFileSync(new URL('../../docs/broadcast/practice.json', import.meta.url), 'utf8')
  )
  const read = diamondWatch({ ...record, actions: record.analysis.vision.events })
  const c = createCanvas(214, 139)
  const options = { smooth: true, playing: true }
  for (const mode of views) {
    let previous,
      changed = 0
    for (let i = 0; i < 120; i++) {
      const frame = read.frame(3 + i / 30, true)
      watchPark(c, mode, frame, null, options)
      const next = pixels(c)
      if (previous && !previous.equals(next)) changed++
      previous = next
      watchPark(c, mode, frame, null, options)
      assert.ok(next.equals(pixels(c)))
    }
    assert.ok(changed > 104, mode + ' ' + changed)
  }
})

test('좌우 타석의 기본 3D에 홈과 세 베이스가 함께 보이고 리얼은 마운드 쪽에서 본다', () => {
  const c = createCanvas(222, 144)
  for (const side of [-1, 1]) {
    const scene = pitch(1080)
    scene.people.at(-1).x = side * 3.2
    scene.people.at(-1).direction = -side * 1.3
    const views = {}
    for (const mode of ['tilt', 'follow', 'real']) {
      watchPark(c, mode, scene, null, {
        drawTactics(ctx, project) {
          const [homeX, homeY] = project(0, 0)
          const [pitchX, pitchY] = project(0, mound)
          assert.equal(project(0, NaN), null)
          views[mode] = { height: homeY - pitchY, width: Math.abs(homeX - pitchX) }
          if (mode === 'tilt') {
            for (const bag of [
              [0, 0],
              [base, base],
              [0, 2 * base],
              [-base, base]
            ]) {
              const [u, v] = project(...bag)
              assert.ok(u > 10 && u < 430 && v > 10 && v < 290)
            }
          }
        }
      })
    }
    assert.ok(views.tilt.height > 0 && views.follow.height > 0 && views.real.height < 0)
    assert.ok(views.follow.width > 2 * views.tilt.width)
  }
})

test('같은 타석에서 복수의 후보나 추정 위치에는 지목 표시를 추가하지 않는다', () => {
  const c = createCanvas(220, 144)
  const scene = pitch(1000)
  const changed = () => {
    watchPark(c, 'follow', scene)
    const normal = pixels(c)
    watchPark(c, 'follow', scene, { role: 'pitcher' })
    return !normal.equals(pixels(c))
  }
  assert.ok(changed())
  const pitcher = scene.people.find((p) => p.role === 'pitcher')
  pitcher.estimated = true
  assert.ok(!changed())
  pitcher.estimated = false
  scene.people.push({ ...pitcher, x: 2 })
  assert.ok(!changed())
})

test('컷 직후 현재 공은 유지하고 이전 카메라의 경로와 선수는 지운다', () => {
  const c = createCanvas(240, 156)
  const ball = { x: 1, y: 2, z: 8, ms: 700 }
  const current = { ms: 700, ball: [ball] }
  watchPark(c, 'real', current)
  const single = pixels(c)
  const previous = { x: -3, y: 2, z: 0, ms: 650 }
  const shot = { ...current, shot: 680, people: [{ ...previous, role: 'batter' }], ball: [previous, ball] }
  watchPark(c, 'real', shot)
  assert.ok(single.equals(pixels(c)))
  watchPark(c, 'real', { ...current, ball: [previous, { ...ball, cut: true }] })
  assert.ok(single.equals(pixels(c)))
})
