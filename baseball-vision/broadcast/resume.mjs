// The same motion model, file and score layout must be used on both sides
// of a restart. A checkpoint contains readings and coordinates, never frames.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { emptyVision, validateVision } from './public/observations.mjs'
import { parseArchive } from './public/analysis.mjs'

function fingerprint(file, profile, expected) {
  const { dev, ino, size, mtimeMs } = statSync(file)
  const hash = createHash('sha256')
  hash.update(JSON.stringify([1, dev, ino, size, mtimeMs, profile, expected]))
  const engine = readdirSync(new URL('./engine/', import.meta.url))
    .filter((p) => p.endsWith('.mjs') || p.endsWith('.onnx'))
    .sort()
    .map((p) => 'engine/' + p)
  for (const name of [
    'verify.mjs',
    'resume.mjs',
    'prepare-vision.mjs',
    'package-lock.json',
    'public/record.mjs',
    'public/vision.mjs',
    'public/intermission.mjs',
    'public/broadcast-mark.mjs',
    'public/auto-board.mjs',
    'public/stacked-board.mjs',
    'public/hangul-name.mjs',
    'public/strip-name.mjs',
    'public/plate-window.mjs',
    'public/return-path.mjs',
    'public/season-card.mjs',
    'public/pitch-caption.mjs',
    'public/screen-layout.mjs',
    'public/demo.mjs',
    'public/lineup.mjs',
    'public/graphics.mjs',
    'public/observations.mjs',
    'public/park-scene.mjs',
    'public/uniform-evidence.mjs',
    'public/follow.mjs',
    'public/zone-marks.mjs',
    ...engine
  ])
    hash.update(readFileSync(new URL(name, import.meta.url)))
  return hash.digest('hex')
}

export const frameDigest = (pixels) => createHash('sha256').update(pixels).digest('hex')

function restore(path, key) {
  const data = JSON.parse(gunzipSync(readFileSync(path), { maxOutputLength: 64 * 1024 * 1024 }).toString())
  if (data.key !== key) throw Error('저장 지점과 녹화 파일, 설정 또는 검출기 버전이 다릅니다.')
  const board = parseArchive(JSON.stringify(data.board))
  const state = data.motion
  if (
    (!board.events.length && !board.analysis?.boardScan) ||
    board.analysis.vision ||
    board.analysis.plays.length ||
    !board.recording?.durationMs
  )
    throw Error('저장된 자막 기록을 확인하세요.')
  if (state) {
    const { index, events, stats, nextActor, sample, digest } = state
    if (
      !Number.isSafeInteger(index) ||
      index < 1 ||
      index > Math.ceil((board.recording.durationMs * 30) / 1000) + 15 ||
      stats?.frames !== index ||
      !stats.blocked ||
      !Number.isSafeInteger(nextActor) ||
      nextActor < 1 ||
      (sample != null && (!Number.isSafeInteger(sample) || sample < 0 || sample >= index)) ||
      !Number.isSafeInteger(state.seq) ||
      state.seq < 0 ||
      !(
        state.previous === null ||
        (Number.isSafeInteger(state.previous) &&
          state.previous >= 0 &&
          state.previous < Math.round(((index - 1) * 1000) / 30))
      ) ||
      !/^[a-f0-9]{64}$/.test(digest) ||
      !validateVision({
        ...emptyVision(),
        stats: { ...stats, dropped: 0 },
        events,
        follow: state.follow,
        banners: state.banners,
        zoneMarks: state.zoneMarks
      }) ||
      events.some(
        (e) => e.review || e.hold || e.id > state.seq || e.confirmed >= Math.round((index * 1000) / 30)
      )
    )
      throw Error('저장된 동작 기록을 확인하세요.')
  }
  return { board, motion: state }
}

// The CLI always supplies a new private destination. A crash during a write
// leaves the previous complete checkpoint and the input archive untouched.
export function gameRecovery(file, profile, expected, destination, source, onSave) {
  const key = fingerprint(file, profile, expected)
  const { board, motion } = source ? restore(source, key) : {}
  return {
    board,
    motion,
    save(board, motion = null) {
      const body = gzipSync(JSON.stringify({ key, board, motion }), { level: 1 })
      const temp = destination + '.' + randomUUID() + '.part'
      writeFileSync(temp, body, { flag: 'wx', mode: 0o600 })
      renameSync(temp, destination)
      onSave?.(motion?.index ?? 0)
    }
  }
}
