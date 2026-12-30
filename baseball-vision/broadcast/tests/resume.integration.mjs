import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { decode, practicePath, verifyGame } from '../verify.mjs'
import { frameDigest } from '../resume.mjs'
import { practice } from '../public/demo.mjs'

test('decode after a skip returns the exact suffix on a recording with an audio track', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bb-skip-'))
  const path = join(dir, 'av.mkv')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-nostdin',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=duration=4:size=128x72:rate=30',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=mono',
    '-shortest',
    '-c:a',
    'pcm_s16le',
    '-c:v',
    'ffv1',
    path
  ])
  async function hashes(skip, seek = false) {
    const result = []
    for await (const frame of decode(path, null, { width: 128, height: 72 }, 30, Infinity, skip, seek))
      result.push(frameDigest(frame.data))
    return result
  }
  const full = await hashes(0)
  assert.equal(full.length, 120)
  assert.notEqual(full[77], full[78])
  assert.deepEqual(await hashes(77), full.slice(77))
  assert.deepEqual(await hashes(77, true), full.slice(77))
})

test(
  'restoring a real break keeps the original event IDs and collection clock without buffering image data',
  { timeout: 125000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bb-resume-'))
    const path = join(dir, 'cut.mp4')
    const destination = join(dir, 'resume.json.gz')
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-nostdin',
      '-i',
      practicePath,
      '-vf',
      "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='between(n,247,251)'",
      '-c:v',
      'libx264',
      '-crf',
      '16',
      '-an',
      path
    ])
    const expected = await verifyGame(path, practice, '', null, { destination })
    const point = JSON.parse(gunzipSync(readFileSync(destination)).toString())
    assert.equal(point.motion.index, 248)
    assert.equal(point.motion.sample, null)
    assert.ok(point.motion.events.some((e) => e.kind === 'pitch'))
    assert.ok(!JSON.stringify(point).includes(dir))
    const source = destination,
      next = { source, destination: join(dir, 'next.json.gz') }
    const updates = []
    const restored = await verifyGame(path, practice, '', (p) => updates.push(p), next)
    assert.equal(updates[0].frames, 248)
    assert.ok(updates[0].resumed)
    assert.deepEqual(JSON.parse(JSON.stringify(restored)), JSON.parse(JSON.stringify(expected)))
    await assert.rejects(verifyGame(path, { ...practice, referenceMs: 1510 }, '', null, next), /저장 지점/)
  }
)
