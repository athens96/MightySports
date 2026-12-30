import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { localAssets } from '../prepare-vision.mjs'
import { poseDetector } from '../engine/pose.mjs'

test('the embedded WASM graph reads synthetic jerseys on the supplied torso and abstains on a blank or hidden back', async () => {
  const detect = await poseDetector(...(await localAssets()))
  const canvas = createCanvas(960, 540),
    c = canvas.getContext('2d')
  function shirt(number, font) {
    c.fillStyle = '#efefef'
    c.fillRect(0, 0, 960, 540)
    c.fillStyle = '#261f25'
    c.font = font
    c.textAlign = 'center'
    c.fillText(number, 460, 220)
    return c.getImageData(0, 0, 960, 540).data
  }
  const q = [440, 180, 480, 180, ...Array(8).fill(-1), 445, 244, 475, 244, ...Array(8).fill(-1)]

  for (const no of ['42', '17', '20', '23', '00']) {
    const res = await detect.jersey(shirt(no, 'bold 32px Arial'), q)
    const printed = res?.matches.find((r) => r.no === no)
    assert.ok(printed?.weight >= 600, no)
    assert.ok(Math.hypot(printed.x - 460, printed.y - 209) < 14)
  }
  assert.equal(await detect.jersey(shirt('', 'bold 32px Arial'), q), undefined)
  assert.equal(await detect.jersey(shirt('42', 'bold 32px Arial'), Array(24).fill(-1)), undefined)
})

test('batting views recover compressed numbers on either side of the plate without reversing the digits', async () => {
  const detect = await poseDetector(...(await localAssets()))
  const c = createCanvas(960, 540).getContext('2d')
  for (const s of [-1, 1]) {
    const q = [
      460,
      186,
      444,
      186,
      ...Array(8).fill(-1),
      446 + 21 * s,
      243,
      458 + 21 * s,
      243,
      ...Array(8).fill(-1)
    ]
    for (const n of ['42', '17', '00', '23', '20', '18', '14', '']) {
      c.fillStyle = '#1e2b48'
      c.fillRect(0, 0, 960, 540)
      c.save()
      c.translate(452, 186)
      c.rotate(-s * 0.35)
      c.translate(13 * s, 0)
      c.scale(0.65, 1)
      c.fillStyle = '#fff'
      c.textAlign = 'center'
      c.font = 'bold 36px Arial'
      c.fillText(n, 0, 39)
      c.restore()
      const item = await detect.jersey(c.getImageData(0, 0, 960, 540).data, q, true)
      if (!n) assert.equal(item, undefined)
      else {
        const first = item.matches.sort((a, b) => b.weight - a.weight)[0]
        assert.equal(first.no, n)
        assert.ok(first.weight >= 1300)
      }
    }
  }
})
