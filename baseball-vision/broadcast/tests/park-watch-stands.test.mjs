import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { diamondWatch } from '../public/diamond-watch.mjs'
import { watchPark } from '../public/park-renderer.mjs'
import { recordedClips } from '../public/recorded-clips.mjs'
import { watchExamples } from '../public/watch-examples.mjs'

function clip(index) {
  const record = recordedClips[index]
  return diamondWatch({ ...record, actions: record.analysis.vision.events })
}

// Normalized crops stay outside the players, chalk and foul poles. Sample
// the rendered background before tactics or actors can hide an empty bay.
const scenes = [
  ['타석 뒤 첫 줄', diamondWatch(watchExamples.practice), 3.5, 'real', [0, 0, 1, 0.05]],
  ['내야 관중석', clip(12), 68, 'real', [0.12, 0.02, 0.88, 0.18]],
  ['덕아웃 지붕', clip(1), 43.3, 'real', [0.02, 0.26, 0.44, 0.31]],
  ['외야 모서리', clip(10), 68.6, 'follow', [0.88, 0.42, 0.99, 0.74]]
]

for (const [name, read, time, mode, [left, top, right, bottom]] of scenes) {
  test(name + ' · 작은 관전 화면의 빈틈과 공처럼 밝은 배경 점을 방지한다', () => {
    for (const width of [108, 245]) {
      const height = Math.round(width * 444 / 684)
      const canvas = createCanvas(width, height)
      const frame = read.frame(time, false)
      let sampled = false
      watchPark(canvas, mode, frame, null, {
        smooth: false,
        drawTactics(ctx) {
          sampled = true
          const { data } = ctx.getImageData(
            Math.round(width * left), Math.round(height * top),
            Math.floor(width * (right - left)), Math.floor(height * (bottom - top))
          )
          let dark = 0
          for (let i = 0; i < data.length; i += 4) {
            const light = (data[i] + 2 * data[i + 1] + data[i + 2]) / 4
            if (light < 48) dark++
            assert.ok(light < 210, '밝은 점 ' + width)
          }
          assert.ok(dark < data.length / 4 * 0.05, '빈 배경 ' + width)
        }
      })
      assert.ok(sampled)
      const first = Buffer.from(canvas.data())
      watchPark(canvas, 'tilt', frame)
      watchPark(canvas, mode, frame, null, { smooth: false })
      assert.ok(first.equals(canvas.data()), '시점 복귀 ' + width)
    }
  })
}
