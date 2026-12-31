import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { statSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createCanvas, ImageData } from '@napi-rs/canvas'
import {
  calibrateEnding,
  captureName,
  exclusion,
  makeTemplates,
  readBoard,
  InputProbe
} from './public/vision.mjs'
import { markPreviews } from './public/preview.mjs'
import { emptyVision, validateVision, contextualPitch } from './public/observations.mjs'
import { compare, parseChecks, RecordBook } from './public/record.mjs'
import { demo, answerSheet, practice } from './public/demo.mjs'
import { captionReader, nameReferences } from './public/graphics.mjs'
import { normalizeLineup } from './public/lineup.mjs'
import { withScorecard } from './public/game.mjs'
import { gameRecovery, frameDigest } from './resume.mjs'
import { FollowWindow } from './public/follow.mjs'
import { BoardFinder, restoreBoard } from './public/auto-board.mjs'
import { latest } from './public/time-index.mjs'

export const examplePath = fileURLToPath(new URL('./public/sample.mp4', import.meta.url))
export const practicePath = fileURLToPath(new URL('./public/practice.mp4', import.meta.url))
const dimensions = { width: 1280, height: 720 }

// The caller must consume each frame before advancing the shared raw buffer.
export async function* decode(
  path,
  startMs = null,
  { width, height, strict = false } = dimensions,
  fps = 4,
  frameLimit = Infinity,
  skipFrames = 0,
  seekFromKeyframe = false
) {
  const raw = Buffer.alloc(width * height * 4)
  const args = ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe']
  // A partial recording can still be reviewed, but must never replace a complete fixture.
  if (strict) args.push('-xerror')
  if (startMs != null) {
    if (!Number.isFinite(startMs) || startMs < 0) throw new Error('잘못된 기준 시각입니다.')
    args.push('-ss', String(startMs / 1000))
  }
  // For a bounded excerpt with a known zero-based timeline, retain the
  // source timestamps and trim on the output clock. Resume always decodes
  // from the beginning to preserve frame identity on arbitrary recordings.
  if (seekFromKeyframe && skipFrames) args.push('-ss', String(Math.max(0, skipFrames / fps - 2)), '-copyts')
  args.push('-i', path, '-an', '-sn', '-dn')
  if (startMs != null) args.push('-frames:v', '1')
  else if (Number.isSafeInteger(frameLimit) && frameLimit > 0) args.push('-frames:v', String(frameLimit))
  // Trim after the FPS conversion, before scaling or copying frames into JS.
  // A time-based seek can shift the next event by a frame in variable-rate video.
  if (!Number.isSafeInteger(skipFrames) || skipFrames < 0 || (skipFrames && startMs != null))
    throw Error('시작 프레임을 확인하세요.')
  // Rawvideo can otherwise fill the removed prefix with copies of the
  // first remaining frame (e.g. WebM with an initial audio offset). Frame
  // numbers in JS already carry the skipped prefix. Start this pipe at 0.
  const trim = skipFrames
    ? (seekFromKeyframe ? 'trim=start_pts=' : 'trim=start_frame=') + skipFrames + ',setpts=PTS-STARTPTS,'
    : ''
  if (skipFrames) args.push('-fps_mode', 'passthrough')
  args.push(
    '-vf',
    (startMs == null ? 'fps=' + fps + ',' : '') + trim + 'scale=' + width + ':' + height,
    '-pix_fmt',
    'rgba',
    '-f',
    'rawvideo',
    'pipe:1'
  )
  const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'inherit'] })
  // A missing executable can emit 'error' before stdout finishes. Observe
  // it immediately, including when the consumer cancels the frame stream.
  const done = once(child, 'close').then(
    ([code]) => ({ code }),
    (error) => ({ error })
  )
  let offset = 0,
    frames = 0
  try {
    for await (const chunk of child.stdout) {
      let pos = 0
      while (pos < chunk.length) {
        const copied = chunk.copy(raw, offset, pos, pos + raw.length - offset)
        offset += copied
        pos += copied
        if (offset === raw.length) {
          frames++
          yield new ImageData(new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length), width, height)
          offset = 0
        }
      }
    }
    const { code, error } = await done
    if (error) throw error
    if (code !== 0 || !frames || offset) throw new Error('녹화 파일의 영상 프레임을 읽지 못했습니다.')
  } finally {
    if (child.exitCode == null) child.kill()
  }
}

async function prepare(file, profile, size) {
  const path = resolve(file)
  if (!statSync(path).isFile()) throw new Error('로컬 녹화 파일을 지정하세요.')
  const templates = profile?.boxes || profile?.autoBoard ? makeTemplates(createCanvas) : null
  const ctx = createCanvas(size.width, size.height).getContext('2d')
  const probe = new InputProbe(createCanvas)
  if (
    ['skipPanels', 'skipBreaks', 'skipChannel', 'autoBoard'].some(
      (k) => profile?.[k] !== undefined && typeof profile[k] !== 'boolean'
    )
  )
    throw Error('자동 탐색과 보류 설정은 true 또는 false여야 합니다.')
  const book = new RecordBook()
  const lineup = normalizeLineup(profile?.lineup ?? [])
  const teams = {}
  for (const side of ['away', 'home']) {
    const label = profile?.teams?.[side]
    teams[side] =
      typeof label === 'string' && label.trim() && label.length <= 18
        ? label.trim()
        : side === 'away'
          ? '원정팀'
          : '홈팀'
  }
  let board = null
  if (profile?.boxes) {
    if (!Number.isFinite(profile.referenceMs)) throw new Error('점수판 기준 시각이 필요합니다.')
    for await (const frame of decode(path, profile.referenceMs, size)) ctx.putImageData(frame, 0, 0)
    board = restoreBoard(ctx, profile, templates, createCanvas, lineup)
    if (profile.ending) {
      if (!Number.isSafeInteger(profile.ending.at)) throw new Error('종료 자막 기준 시각이 필요합니다.')
      for await (const frame of decode(path, profile.ending.at, size)) ctx.putImageData(frame, 0, 0)
      board.ending = calibrateEnding(ctx, profile.ending.boxes, templates)
    }
    for (const ref of nameReferences(profile.nameSamples, lineup)) {
      for await (const frame of decode(path, ref.at, size)) ctx.putImageData(frame, 0, 0)
      try {
        captureName(ctx, board, ref, templates)
      } catch (error) {
        throw new Error(ref.name + ' (' + ref.at / 1000 + '초) ' + error.message)
      }
    }
  }
  let exclude = null
  if (profile?.exclusion) {
    const { box, at } = profile.exclusion
    if (!Number.isFinite(at)) throw new Error('광고 표식 기준 시각이 필요합니다.')
    for await (const frame of decode(path, at, size)) ctx.putImageData(frame, 0, 0)
    exclude = exclusion(ctx, box)
  }
  return { ctx, path, book, probe, board, templates, exclude, teams, lineup }
}

export async function verify(file, profile, expected = '', onProgress = null) {
  const checks = parseChecks(expected)
  const {
    ctx,
    path,
    book,
    probe,
    board: manual,
    templates,
    exclude,
    teams,
    lineup
  } = await prepare(file, profile, dimensions)
  let board = manual
  const finder = !board && profile?.autoBoard ? new BoardFinder(createCanvas, templates) : null
  if (!board && !finder) throw new Error('점수판 설정이 필요합니다.')
  let ms = 0
  for await (const frame of decode(path)) {
    ctx.putImageData(frame, 0, 0)
    let reading = probe.read(
      ctx,
      board,
      templates,
      exclude,
      ms,
      profile?.skipPanels !== false,
      profile?.skipBreaks !== false,
      profile?.skipChannel !== false
    )
    if (!board && finder) {
      board = finder.observe(ctx, ms, reading, probe, lineup)
      if (board) reading = readBoard(ctx, board, templates)
    }
    book.feed(ms, reading)
    ms += 250
    if (onProgress && ms % 60000 === 0)
      onProgress({ ms, frames: ms / 250, events: book.events.length, score: book.current })
  }
  return withScorecard({
    ...book.report(),
    recording: { durationMs: ms },
    sourceType: 'file',
    teams,
    analysis: {
      lineup,
      plays: [],
      tracks: [],
      ...(finder ? { boardScan: board ? { layout: board.layout, at: board.at } : { layout: null } } : {})
    },
    checks: compare(book, checks)
  })
}

// Await each frame instead of competing with the screen refresh deadline.
export async function verifyMotion(
  file,
  profile = null,
  expected = '',
  onProgress = null,
  recovery = null,
  boardPass = null
) {
  if (profile?.autoBoard && !profile.boxes && !boardPass)
    return verifyGame(file, profile, expected, onProgress)
  const [{ PlayDetector }, { fileDetector }, { localAssets, playerWeights, ballWeights, roleWeights }] = await Promise.all([
    import('./engine/plays.mjs'),
    import('./engine/players-node.mjs'),
    import('./prepare-vision.mjs')
  ])
  const checks = parseChecks(expected)
  const size = { width: 960, height: 540 }
  const { ctx, path, book, probe, board, templates, exclude, teams, lineup } = await prepare(
    file,
    boardPass ? { ...profile, boxes: null, autoBoard: false } : profile,
    size
  )
  if (profile && !boardPass && !board && !exclude) throw new Error('점수판 또는 광고 표식 설정을 확인하세요.')
  const scoreAt = (ms) => (boardPass ? latest(boardPass.events, 'confirmed', ms) : book.current)
  const detector = new PlayDetector({ detect: await fileDetector(await playerWeights(), await localAssets(), await ballWeights(), 0, await roleWeights()) })
  const vision = emptyVision(),
    events = new Map()
  const saved = recovery?.motion
  const follow = new FollowWindow(captionReader(createCanvas, () => lineup))
  if (recovery && !boardPass) throw Error('이어받기에는 먼저 읽은 자막 기록이 필요합니다.')
  let index = saved?.index ?? 0,
    nextReading = 0
  if (saved) {
    // The detector starts clean after a blocked frame. Keep just the counters
    // that survive block(), without reconnecting a pitch across the interruption.
    detector.restoreBreak(saved)
    if (saved.follow) vision.follow = saved.follow
    if (saved.banners) vision.banners = saved.banners
    if (saved.zoneMarks) vision.zoneMarks = saved.zoneMarks
    for (const e of saved.events) events.set(e.id, e)
    vision.stats = { ...saved.stats, dropped: 0 }
    onProgress?.({
      ms: Math.round((index * 1000) / 30),
      frames: index,
      events: events.size,
      score: scoreAt(Math.round((index * 1000) / 30)),
      resumed: true
    })
  }
  let checkpointAt = index
  const skip = saved ? (saved.sample ?? index - 1) : 0
  let cursor = skip
  for await (const frame of decode(path, null, size, 30, Infinity, skip)) {
    const position = cursor++
    if (position < index) {
      // Reconstruct only the last changed thumbnail used to detect frozen
      // inputs. Neither it nor the stream's pixels are stored on disk.
      if (position === saved.sample) {
        ctx.putImageData(frame, 0, 0)
        probe.inspect(ctx, Math.round((position * 1000) / 30))
      }
      if (position === index - 1 && frameDigest(frame.data) !== saved.digest)
        throw Error('이어받을 위치의 영상 프레임이 다릅니다.')
      continue
    }
    const ms = Math.round((index++ * 1000) / 30)
    ctx.putImageData(frame, 0, 0)
    const blocked = probe.block(ctx, exclude, ms)
    if (!boardPass && ms >= nextReading) {
      const sample = blocked
        ? { kind: blocked }
        : board
          ? readBoard(ctx, board, templates)
          : { kind: 'visual' }
      const reading = probe.classify(
        ctx,
        sample,
        ms,
        profile?.skipPanels !== false,
        !!board?.boxes.rhe && profile?.skipBreaks !== false,
        profile?.skipChannel !== false ? board?.boxes : null
      )
      book.feed(ms, reading)
      nextReading += 250
    }
    // Reuse decisions made at full caption resolution. The smaller motion
    // frames can lose a thin digit and fail to recognise the same interval.
    // No future reading is used, including on a checkpoint restart.
    const status = boardPass ? latest(boardPass.spans, 'start', ms)?.kind : book.status
    const result = await detector.scan(
      ms,
      frame.data,
      blocked || (['review', 'panel', 'intermission', 'channelBreak'].includes(status) ? status : null)
    )
    for (const e of result.events) events.set(e.id, e)
    follow.observe(vision, result)
    vision.stats = { ...result.stats, dropped: 0 }
    if (recovery && result.view === 'blocked' && (!checkpointAt || index - checkpointAt >= 900)) {
      const ordered = [...events.values()].sort((a, b) => a.ms - b.ms || a.id - b.id)
      recovery.save({
        ...detector.saveBreak(),
        index,
        events: ordered,
        follow: vision.follow,
        zoneMarks: vision.zoneMarks,
        banners: vision.banners,
        sample: probe.previous ? Math.round((probe.changed * 30) / 1000) : null,
        digest: frameDigest(frame.data)
      })
      checkpointAt = index
    }
    if (onProgress && index % 1800 === 0)
      onProgress({ ms, frames: index, events: events.size, score: scoreAt(ms) })
  }
  if (cursor < index) throw Error('저장 지점까지 영상을 읽지 못했습니다.')
  vision.events = [...events.values()].sort((a, b) => a.ms - b.ms || a.id - b.id)
  if (!boardPass)
    vision.events = vision.events.map((e) => contextualPitch(e, book.spans, book.graphics.items))
  markPreviews(vision.events)
  if (!validateVision(vision)) throw new Error('자동 동작 기록의 좌표나 시각을 확인하세요.')
  const recording = { durationMs: Math.round((index * 1000) / 30) }
  const analysis = { plays: [], tracks: [], vision, lineup }
  if (boardPass)
    return combinePasses(
      { teams, recording, sourceMs: Math.round(((index - 1) * 1000) / 30), analysis },
      boardPass
    )
  return withScorecard({
    version: 1,
    teams,
    sourceType: 'file',
    recording,
    example: false,
    endConfirmedByUser: false,
    ...book.report(),
    checks: compare(book, checks),
    analysis
  })
}

// The two decoders may round the last fractional second differently. Both
// use presentation time from the start of the same local source. Keep only
// the high-resolution board history and the frame-rate motion observations.
export function combinePasses(motion, board) {
  const { vision } = motion.analysis
  if (
    !vision ||
    !motion.recording?.durationMs ||
    !board.recording?.durationMs ||
    (!board.events.length && !board.analysis.boardScan) ||
    motion.analysis.plays.length ||
    board.analysis.plays.length ||
    vision.events.some((e) => e.review || e.hold) ||
    Math.abs(motion.sourceMs - board.sourceMs) > 500 ||
    Math.abs(motion.recording.durationMs - board.recording.durationMs) > 500 ||
    ['away', 'home'].some((s) => motion.teams[s] !== board.teams[s])
  )
    throw new Error(
      '같은 녹화 파일의 원본 동작과 점수 판독이 필요합니다. 영상 길이와 점수판 설정을 확인하세요.'
    )
  return withScorecard({
    version: 1,
    sourceType: 'file',
    example: false,
    endConfirmedByUser: false,
    recording: motion.recording,
    teams: board.teams,
    sourceMs: Math.max(motion.sourceMs, board.sourceMs),
    activeMs: board.activeMs,
    spans: board.spans,
    events: board.events,
    counts: board.counts,
    ...(board.graphics ? { graphics: board.graphics } : {}),
    ...(board.checks?.length ? { checks: board.checks } : {}),
    analysis: {
      lineup: board.analysis.lineup,
      ...(board.analysis.boardScan ? { boardScan: board.analysis.boardScan } : {}),
      plays: [],
      tracks: [],
      vision: {
        ...vision,
        events: vision.events.map((e) => contextualPitch(e, board.spans, board.graphics))
      }
    }
  })
}

export async function verifyGame(file, profile, expected = '', progress, checkpoint) {
  const path = resolve(file)
  const original = statSync(path)
  const checkFile = () => {
    const current = statSync(path)
    if (['dev', 'ino', 'size', 'mtimeMs'].some((k) => current[k] !== original[k]))
      throw new Error('분석 도중 녹화 파일이 바뀌어 두 결과를 결합하지 않았습니다.')
  }
  const phase = (part) => (progress ? (update) => progress({ ...update, part }) : null)
  const recovery =
    checkpoint &&
    gameRecovery(path, profile, expected, checkpoint.destination, checkpoint.source, checkpoint.onSave)
  const board = recovery?.board ?? (await verify(path, profile, expected, phase('자막')))
  checkFile()
  if (!board.events.length && !board.analysis.boardScan)
    throw new Error('영상에서 점수를 읽지 못했습니다. 같은 영상의 점수판 설정을 확인하세요.')
  recovery?.save(board, recovery.motion)
  const motion = await verifyMotion(
    path,
    profile,
    '',
    phase('동작'),
    recovery && {
      motion: recovery.motion,
      save(state) {
        checkFile()
        recovery.save(board, state)
      }
    },
    board
  )
  checkFile()
  return motion
}

export function showProgress({ ms, frames, events, score, part = '동작', resumed }) {
  console.error(
    (resumed ? '이어받음 · ' : '') +
      part +
      ' · ' +
      Math.round(ms / 60000) +
      '분 · ' +
      frames +
      '프레임 · ' +
      events +
      '건' +
      (score ? ' · ' + score.away + ' 대 ' + score.home : '')
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const motion = process.argv[2] === '--motion' || process.argv[2] === '--practice'
  const full = process.argv[2] === '--game'
  const [file, settings, sheet] = process.argv.slice(process.argv[2] === '--motion' || full ? 3 : 2)
  const example = file === '--example'
  const exercise = file === '--practice'
  try {
    if (full && !(file && settings)) throw new Error('node verify.mjs --game 녹화파일 설정.json [정답표.csv]')
    if (!example && !(file && (motion || settings)))
      throw new Error('node verify.mjs --motion 영상.mp4 [설정.json] [정답표.csv]')
    const profile = exercise
      ? practice
      : example
        ? { boxes: demo, referenceMs: 3500 }
        : settings
          ? settings === '--auto'
            ? { autoBoard: true }
            : JSON.parse(readFileSync(settings, 'utf8'))
          : null
    const rows = example ? answerSheet : sheet ? readFileSync(sheet, 'utf8') : ''
    const check = full ? verifyGame : motion ? verifyMotion : verify
    const progress = process.env.BBVISION_PROGRESS === '1' ? showProgress : null
    const report = await check(
      exercise ? practicePath : example ? examplePath : file,
      profile,
      rows,
      progress
    )
    if (example || exercise) {
      report.example = true
      report.sourceType = exercise ? 'practice' : 'example'
    }
    console.log(JSON.stringify(report, null, motion || full ? 0 : 2))
    if (
      (!report.events.length && !report.analysis?.vision?.events.length) ||
      report.checks?.some((c) => c.result !== 'match')
    )
      process.exitCode = 1
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
