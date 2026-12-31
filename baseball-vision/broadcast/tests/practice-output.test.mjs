import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Run the real command with isolated input and output, even when the checkout has both videos.
function fixture(t, env = process.env) {
  const root = mkdtempSync(join(tmpdir(), 'practice-output-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const tests = join(root, 'tests')
  const clips = join(root, 'public')
  mkdirSync(tests)
  mkdirSync(clips)
  copyFileSync(new URL('./make-practice.mjs', import.meta.url), join(tests, 'make-practice.mjs'))
  symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)), join(root, 'node_modules'), 'junction')
  writeFileSync(
    join(root, 'verify.mjs'),
    'export { decode } from ' + JSON.stringify(new URL('../verify.mjs', import.meta.url).href)
  )
  const source = join(clips, 'batting.mp4')
  const target = join(clips, 'practice.mp4')
  function run(...args) {
    const p = spawnSync(process.execPath, ['tests/make-practice.mjs', ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 15000
    })
    assert.ifError(p.error)
    return p
  }
  return { clips, source, target, run }
}

function video(path) {
  execFileSync('ffmpeg', [
    '-nostdin',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=30:d=0.5',
    '-c:v',
    'libx264',
    '-movflags',
    '+faststart',
    path
  ])
  return readFileSync(path)
}

test('실습 원본이 없으면 기존 영상이 보존되고 새 영상도 생기지 않는다', (t) => {
  const { clips, target, run } = fixture(t)
  assert.notEqual(run().status, 0)
  assert.equal(existsSync(target), false)
  const original = video(target)
  assert.notEqual(run().status, 0)
  assert.ok(original.equals(readFileSync(target)))
  assert.deepEqual(readdirSync(clips), ['practice.mp4'])
})

test('인코더 실행 파일이 없어도 기존 영상만 남기고 임시 폴더를 정리한다', (t) => {
  const { clips, source, target, run } = fixture(t, { ...process.env, PATH: '' })
  const original = video(target)
  copyFileSync(target, source)
  const p = run()
  assert.notEqual(p.status, 0)
  assert.match(p.stderr, /ffmpeg/)
  assert.ok(original.equals(readFileSync(target)))
  assert.deepEqual(readdirSync(clips).sort(), ['batting.mp4', 'practice.mp4'])
})

test('일부만 읽히는 손상 영상은 교체하지 않고 정상 입력은 끝까지 저장한다', (t) => {
  const { clips, source, target, run } = fixture(t)
  const original = video(target)
  const complete = video(source)
  writeFileSync(source, complete.subarray(0, Math.floor(complete.length * 0.7)))
  assert.notEqual(run().status, 0)
  assert.ok(original.equals(readFileSync(target)))
  writeFileSync(source, complete)
  const unsupported = join(clips, 'target.invalid')
  assert.notEqual(run(unsupported).status, 0)
  assert.equal(existsSync(unsupported), false)
  assert.ok(original.equals(readFileSync(target)))
  const p = run()
  assert.equal(p.status, 0, p.stderr)
  const stream = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,nb_frames',
      '-of',
      'csv=p=0',
      target
    ],
    { encoding: 'utf8' }
  )
  assert.equal(stream.trim(), '960,540,15')
  assert.deepEqual(readdirSync(clips).sort(), ['batting.mp4', 'practice.mp4'])
})
