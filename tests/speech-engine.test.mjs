// Optional integration check. The model files and personal speech example
// are generated locally and never included in the portable source folder.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { recognizer } from '../web/voice-engine.mjs'
import { readVoice, voiceLines } from '../web/voice-track.mjs'

const model = (name) => new URL('../models/tinyasr/' + name, import.meta.url)
const movie = new URL('../reports/speech/kick-ko.mp4', import.meta.url)
const installed = ['tinyasr.wasm', 'silero_vad.onnx.gz', 'ko.tzf.gz', 'en-ru-uk.tzf.gz'].every((name) =>
  existsSync(model(name))
)
const ready = installed && existsSync(movie) && spawnSync('ffmpeg', ['-version']).status === 0
const uncompress = (name) => gunzipSync(readFileSync(model(name)))

test(
  'TinyASR v10 · Korean clip transcribes via both the streaming and recording APIs',
  {
    skip: ready ? false : 'Run --setup-speech and tools/voice_example.py to use the optional audio fixture'
  },
  () => {
    const buf = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      fileURLToPath(movie),
      '-map',
      '0:a:0',
      '-f',
      'f32le',
      '-ar',
      '16000',
      '-ac',
      '1',
      '-'
    ])
    const samples = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
    const instance = recognizer(
      readFileSync(model('tinyasr.wasm')),
      uncompress('ko.tzf.gz'),
      uncompress('silero_vad.onnx.gz'),
      'ko'
    )
    try {
      for (const live of [false, true]) {
        instance.open(live)
        const batch = live ? 1280 : 8000
        const events = []
        for (let at = 0; at < samples.length; at += batch)
          events.push(...instance.push(samples.subarray(at, at + batch)))
        events.push(...instance.finish())
        if (live) assert(events.some((e) => e.type === 'partial'))
        const lines = events
          .filter((e) => e.type === 'commit')
          .flatMap((e) => voiceLines(e.words, 0, samples.length / 16000))
        const got = readVoice({ version: 1, language: 'ko', lines })
        const text = got
          .map((line) => line.text)
          .join('')
          .replace(/\s/g, '')
        assert.match(text, /슈팅/)
        assert(got[0].start > 1 && got.at(-1).end < 6.5)
      }
    } finally {
      instance.free()
    }
  }
)

test(
  'TinyASR v10 · English plus roster hints cannot produce words from silence',
  {
    skip: installed ? false : 'Run --setup-speech to install TinyASR'
  },
  () => {
    const instance = recognizer(
      readFileSync(model('tinyasr.wasm')),
      uncompress('en-ru-uk.tzf.gz'),
      uncompress('silero_vad.onnx.gz'),
      'en',
      'Alex, Jordan'
    )
    try {
      for (const live of [true, false]) {
        instance.open(live)
        const silence = new Float32Array(1280)
        const events = []
        for (let i = 0; i < 30; i++) events.push(...instance.push(silence))
        events.push(...instance.finish())
        assert(!events.some((e) => e.type === 'commit' && e.words.length))
      }
    } finally {
      instance.free()
    }
  }
)
