import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const { sports } = JSON.parse(readFileSync(new URL('courts/action-choice.json', root)))
const wrong = (s) => ({ shown: s.shown - s.matched, missed: s.actions - s.matched })

test('네 종목 모두 같은 영상에서 잰 비교 기록이 있다', () => {
  assert.deepEqual(Object.keys(sports).sort(), ['baseball', 'basketball', 'soccer', 'tennis'])
  for (const [sport, { measured, video, action }] of Object.entries(sports)) {
    assert.ok(measured.current && video && action, sport)
    for (const s of Object.values(measured)) assert.equal(s.actions, measured.current.actions, sport)
  }
})

test('기본 분석에 쓰는 새 모델은 잘못 표시한 동작과 놓친 동작이 모두 줄어든 것뿐이다', () => {
  for (const [sport, { measured, models = {} }] of Object.entries(sports)) {
    const now = wrong(measured.current)
    const improved = Object.keys(measured).filter((name) => {
      const next = wrong(measured[name])
      return next.shown < now.shown && next.missed < now.missed
    })
    // One file for the best improvement, none where nothing improved.
    const [name, ...rest] = Object.keys(models)
    assert.equal(rest.length, 0, sport)
    assert.equal(Boolean(name), improved.length > 0, sport)
    if (name) assert.ok(improved.includes(name), sport)
  }
})

test('기록한 모델 파일이 그대로 들어 있고 쓰지 않는 모델은 넣지 않는다', () => {
  const used = Object.values(sports).flatMap((s) => Object.values(s.models ?? {}))
  for (const { file, sha256 } of used)
    assert.equal(createHash('sha256').update(readFileSync(new URL(file, root))).digest('hex'), sha256)
  const present = readdirSync(new URL('courts/', root)).filter((f) => /^action-.*\.onnx$/.test(f))
  assert.deepEqual(present.sort(), used.map((m) => m.file.replace('courts/', '')).sort())
})
