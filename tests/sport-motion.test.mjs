import test from 'node:test'
import assert from 'node:assert/strict'
import { motionInfo, sampleMotion, joint, joints } from '../web/sport-motion.mjs'
import { motionCredits } from '../web/sport-credits.mjs'

const contacts = {
  torschuss: 0.895,
  bg_pass: 1.317,
  la_lauf: null,
  la_traben: null,
  tw_bereit: null,
  kopfball: 1.233,
  la_dribbeln: 0.633,
  baseball: 1.55,
  basketball: 0.75,
  korbleger: 1.233,
  tennis: 1.367,
  te_return: 0.983,
  te_volley: 0.8
}

function midpoint(actual, a, b) {
  actual.forEach((value, i) => assert.ok(Math.abs(value - (a[i] + b[i]) / 2) < 1e-6))
}

test('all selected poses retain height and remove horizontal travel', () => {
  assert.equal(joints.length, 22)
  assert.equal(joint.Hips, 0)
  for (const [key, contact] of Object.entries(contacts)) {
    const info = motionInfo(key)
    assert.equal(info.contact, contact)
    assert.equal(info.loop, contact === null || key === 'la_dribbeln')
    for (let f = 0; f < info.frames; f++) {
      const pose = sampleMotion(key, f / 60)
      assert.equal(pose.length, 66)
      assert.ok(pose.every(Number.isFinite))
      assert.ok(pose[0] === 0 && pose[2] === 0 && pose[1] > 0)
    }
    const start = sampleMotion(key, 0)
    const end = sampleMotion(key, (info.frames - 1) / 60)
    midpoint(sampleMotion(key, 1 / 120), start, sampleMotion(key, 1 / 60))
    if (info.loop) {
      assert.equal(info.period, info.frames / 60)
      midpoint(sampleMotion(key, -1 / 120), end, start)
      midpoint(sampleMotion(key, info.period - 1 / 120), end, start)
      assert.deepEqual(sampleMotion(key, info.period), start)
    } else {
      assert.deepEqual(sampleMotion(key, -1), start)
      assert.deepEqual(sampleMotion(key, 99), end)
    }
  }
  assert.equal(sampleMotion('tw_bereit', 0)[1], Math.fround(0.791))
})

test('mirror swaps sides, transition writes only to caller buffer', () => {
  const pose = sampleMotion('baseball', 1.55)
  const mirrored = sampleMotion('baseball', 1.55, { mirror: true })
  const i = joint.LeftHand * 3,
    j = joint.RightHand * 3
  assert.deepEqual([...mirrored.slice(i, i + 3)], [-pose[j], pose[j + 1], pose[j + 2]])
  const out = pose.slice()
  assert.equal(sampleMotion('baseball', 1.55, { mirror: true, out, weight: 0.5 }), out)
  midpoint(out, pose, mirrored)
  out.fill(NaN)
  assert.equal(sampleMotion('baseball', 1.55, { weight: 0.2, out }), null)
  assert.deepEqual(sampleMotion('baseball', 1.55, { out }), pose)
  pose.fill(0)
  assert.deepEqual(sampleMotion('baseball', 1.55), out)
  assert.throws(() => (motionInfo('baseball').contact = 0))
  assert.throws(() => joints.reverse())
})

test('invalid inputs and excluded clips fail safely', () => {
  for (const key of ['__proto__', 'constructor', 'swing', null, {}]) assert.equal(sampleMotion(key, 0), null)
  for (const t of [NaN, Infinity, -Infinity, null, undefined, '1']) assert.equal(sampleMotion('tennis', t), null)
  for (const options of [{ weight: NaN }, { weight: -1 }, { out: [] }, { out: new Float32Array(65) }])
    assert.equal(sampleMotion('tennis', 0, options), null)
})

test('local attribution includes source, licence and third-party notices', () => {
  for (const part of [
    'Booca, Inc.',
    'creativecommons.org/licenses/by/4.0/',
    'THIRD_PARTY.md',
    'NSF EIA-0196217',
    'B. Hahne',
    '22개 관절'
  ])
    assert.ok(motionCredits.includes(part))
})
