import test from 'node:test'
import assert from 'node:assert/strict'
import { pictureRegion, regionPixels, chooseRegion } from '../web/court-region.mjs'
import { Reader } from '../web/court-capture.mjs'

function page(bg, areas) {
  const width = 400,
    height = 240
  const data = new Uint8ClampedArray(width * height * 4).fill(bg)
  for (const [u, v, w, h] of areas)
    for (let x = u; x < u + w; x++)
      for (let y = v; y < v + h; y++) data.set([125 + (x % 80), 72 + (y % 65), 47, 255], (y * width + x) * 4)
  return { width, height, data }
}

test('밝은 탭과 어두운 탭에서 추천 썸네일과 제목을 제외하고 주 영상만 찾는다', () => {
  for (const bg of [15, 248]) {
    const picture = page(bg, [
      [8, 22, 272, 153],
      [292, 22, 88, 48],
      [292, 78, 88, 48],
      [292, 154, 88, 48],
      [8, 190, 262, 8]
    ])
    const crop = pictureRegion(picture)
    assert.deepEqual(regionPixels(1600, 960, crop), [32, 88, 1088, 612])
  }
})
test('전체 영상, 빈 화면, 두 영상이 비슷한 분할 화면은 그대로 둔다', () => {
  for (const img of [
    page(0, []),
    page(15, [[0, 0, 400, 240]]),
    page(246, [
      [4, 50, 192, 112],
      [204, 50, 192, 112]
    ])
  ])
    assert.equal(pictureRegion(img), null)
})
test('드래그 방향을 바꿔도 같은 사각형을 얻고 너무 작은 영역은 거절한다', () => {
  const crop = chooseRegion([0.8, 0.9], [0.1, 0.2], 1000, 800)
  assert.deepEqual(regionPixels(1000, 800, crop), [100, 160, 700, 560])
  assert.throws(() => chooseRegion([0.3, 0.6], [0.31, 0.64], 1000, 800), /작/)
})
test('자동 선택과 수동 보정에 같은 영역을 적용하고 전송 전 한 번만 자른다', async () => {
  const draws = []
  function canvas() {
    return {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: (...args) => draws.push(args) }),
      toBlob(cb) {
        cb([this.width, this.height])
      }
    }
  }
  const video = {
    videoWidth: 1600,
    videoHeight: 960,
    ownerDocument: { createElement: canvas },
    pause() {},
    removeAttribute() {},
    load() {}
  }
  const reader = new Reader(video, canvas())
  reader.type = 'screen'
  reader.freeze()
  const q = chooseRegion([0.1, 0.1], [0.8, 0.85], 1600, 960)
  reader.setRegion(q)
  assert.deepEqual([reader.reference.width, reader.reference.height], [1120, 720])
  assert.deepEqual(await reader.encode(reader.reference, 'auto'), [1120, 720])
  assert.deepEqual(await reader.grab(0, 'auto'), [1120, 720])
  assert.deepEqual(draws.at(-1).slice(1), [160, 96, 1120, 720, 0, 0, 1120, 720])
  reader.setRegion(null)
  assert.deepEqual(await reader.grab(1, 'auto'), [1600, 960])
  reader.setRegion(q)
  reader.stop()
  assert.equal(reader.region, null)
  assert.equal(reader.fullPreview, null)
})
