import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { windows, exportReel } from '../tools/reel.mjs'
import { movieInput } from '../tools/media.mjs'
import { scene, sceneTimeline } from '../web/scene.mjs'
import { empty, validate, aggregate } from '../web/match.mjs'
import { clipPlan, reelRequest } from '../web/clips.mjs'
const folder = fileURLToPath(new URL('../web/', import.meta.url))
const read = async (f) => validate(JSON.parse(await readFile(join(folder, f + '.json'), 'utf8')))
const kick = await read('kick')
const game = await read('demo')

test('browser sends reviewed record with UTF-8 byte length, then the original only when selected', async () => {
  const file = new File(['file123'], '촬영 영상.MP4')
  const ed = empty()
  ed.lineup = [{ side: 'A', name: '검토 선수', no: '9' }]
  const ranges = [[0.4, 1.2]]
  const cfg = reelRequest(kick, ed, ranges, true, 'blob:local', file)
  const n = Number(cfg.headers['X-Record-Bytes'])
  assert.equal(await cfg.body.slice(n).text(), 'file123')
  assert.deepEqual(JSON.parse(await cfg.body.slice(0, n).text()).edits, ed)
  assert.equal(cfg.headers['X-Flat'], '1')
  assert.equal(cfg.headers['X-Source'], '.mp4')
  assert.deepEqual(JSON.parse(cfg.headers['X-Intervals']), ranges)
  for (const [movie, name] of [
    ['', 'none'],
    ['/demo.mp4', 'demo'],
    ['/api/review/video', 'review'],
    ['/kick.mp4', 'kick']
  ]) {
    const item = reelRequest(kick, ed, ranges, false, movie, file)
    assert.equal(item.headers['X-Source'], name)
    assert.equal(item.body.size, n)
  }
  assert.throws(() => reelRequest(kick, ed, ranges, false, 'file:///video.mov', null))
  assert.throws(() => reelRequest(kick, ed, ranges, false, 'blob:local', null))
})

test('browser accurately previews the trimmed duration and caps the in-memory download', () => {
  assert.equal(clipPlan(game, empty(), '', true).duration, 40)
  assert.deepEqual(clipPlan(kick, { ...empty(), skip: [[1, 2]] }, '0-4,3-5', false), {
    duration: 4,
    ranges: [
      [0, 1],
      [2, 5]
    ]
  })
  const long = { ...game, frames: [{ t: 600 }], settings: { start: 0, end: 600 } }
  assert.throws(() => clipPlan(long, empty(), '0-301', false), /5분/)
  assert.equal(clipPlan(long, empty(), '0-300', false).duration, 300)
})

test('goal clips include the right evidence and never include user-excluded spans', () => {
  const ed = empty()
  const ranges = windows(game, ed, [], true)
  assert.equal(ranges.length, 4)
  assert.deepEqual(ranges[0], [4.5, 14.5])
  ed.skip = [
    [6, 7],
    [18, 19]
  ]
  assert.deepEqual(
    windows(
      {
        ...game,
        settings: {
          ...game.settings,
          skip: [
            [2, 4],
            [6.5, 8]
          ]
        }
      },
      ed,
      ['1-9', '8-10']
    ),
    [
      [1, 2],
      [4, 6],
      [8, 10]
    ]
  )
  assert.deepEqual(windows(kick, empty(), ['0-7.2']), [[0, 7.2]])
  assert.throws(() => windows(kick, empty(), [], true), /장면이 없습니다/)
  assert.throws(() => windows({ ...kick, frames: [] }, empty(), ['0-2']), /표본/)
  assert.throws(() => windows({ ...kick, frames: kick.frames.slice(0, 15) }, empty(), ['0-7.2']), /시작과 끝/)
})

test('MP4 snapshots and full reports agree across nonsequential seeks and manual ball edits', () => {
  const record = structuredClone(game)
  const ed = empty()
  ed.skip = [[0, 0.9]]
  ed.final = [4, 0]
  const f = record.frames.find((f) => f.b.length && f.t > 4)
  ed.balls = { [f.t]: [] }
  const timeline = sceneTimeline(record, ed)
  for (const t of [0, 5, 67.3, 12.5, 13.2, 70.3, 11]) {
    const all = aggregate(record, ed, t),
      still = timeline(t)
    for (const k of ['score', 'list', 'final', 'winner']) assert.deepEqual(all[k], still[k])
    for (const k of ['play', 'ball']) assert.equal(all.totals[k], still.totals[k])
  }
  const opts = { record, edits: ed, t: 18.4, createCanvas }
  assert.ok(
    scene(opts)
      .data()
      .equals(scene({ ...opts, timeline }).data())
  )
})

test('local video export has only an H.264 track, no audio, exact frame count and keeps existing files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchlog-test-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const output = join(directory, 'clip.mp4')
  const path = join(folder, 'kick.mp4')
  const source = await movieInput(path, kick.info)
  await assert.rejects(movieInput(path, { ...kick.info, bytes: 1251 }), /크기/)
  const bounds = windows(kick, empty(), ['1.3-1.5', '2.9-3.2'])
  assert.equal(await exportReel(kick, bounds, { output, source, fps: 10 }), 5)
  const probe = (filename) =>
    JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_name,width,height,nb_frames,duration',
          '-of',
          'json',
          filename
        ],
        { encoding: 'utf8' }
      )
    ).streams
  assert.deepEqual(probe(output), [
    { codec_name: 'h264', width: 1600, height: 864, duration: '0.500000', nb_frames: '5' }
  ])
  const before = await readFile(output)
  await assert.rejects(exportReel(kick, bounds, { output, fps: 10 }), /이미/)
  assert.ok(before.equals(await readFile(output)))
  const flat = join(directory, 'map.mp4')
  assert.equal(await exportReel(kick, bounds, { output: flat, flat: true, fps: 10 }), 5)
  assert.equal(probe(flat).length, 1)
  assert.ok(!before.equals(await readFile(flat)))
})
