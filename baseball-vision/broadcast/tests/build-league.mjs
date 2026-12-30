// Combine two clocks for ONE recording. The slow pass finds motion, the
// higher-resolution pass reads small captions. No video or audio is embedded.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArchive, manualPlay, compareReference } from '../public/analysis.mjs'
import { parsePitchChecks, pitchQuality } from '../public/pitch-checks.mjs'
import { deriveGame } from '../public/game.mjs'
import { ongoing } from '../public/scoring.mjs'
import { opposite } from '../public/lineup.mjs'
import { indexReport } from '../public/time-index.mjs'
import { considered } from '../public/observations.mjs'
import { combinePasses } from '../verify.mjs'
import { checkRoles } from './role-checks.mjs'
import { checkSwings } from './swing-checks.mjs'
import { checkPitchers } from './check-jersey.mjs'
import { checkCalls } from './check-calls.mjs'
import { checkExits } from './check-exits.mjs'
import { checkReturns } from './check-returns.mjs'
import { checkArchive, summarize as summarizeField } from './check-field.mjs'
import { checkUniforms } from './check-uniforms.mjs'
import { checkTally } from './check-tally.mjs'
import { checkBso } from './check-bso.mjs'
import { checkNames } from './check-automatic.mjs'
import { checkRadar, radarLabels } from './check-radar.mjs'

const sample = (name) => readFileSync(new URL('../../docs/broadcast/lmbp-' + name, import.meta.url), 'utf8')
export const opening = parsePitchChecks(sample('opening.csv'), '215', '1259')
export const ninth = parsePitchChecks(sample('ninth.csv'), '9506', '10128')
export const whole = parsePitchChecks(sample('pitches.csv'), '215', '10128', sample('ball.csv'))
// Preserve the old benchmark next to the frame-reviewed annotation. Used
// exclusively by the offline evaluation, never by motion or scoring.
export const originalMarks = {
  fromMs: whole.fromMs,
  toMs: whole.toMs,
  marks: whole.marks.map((m) => (m.ms === 3489867 && m.batter === 'Kevin Maitán' ? { ...m, ms: 3488350 } : m))
}

// Identity crosswalk for this recording only. Keep the spelling and
// jersey number printed in the scorebook alongside the TV labels.
export function broadcastBook() {
  const ref = parseArchive(sample('reference.json'))
  const names = new Map([
    ['Luis Perez', 'L. Pérez'],
    ['Maxwel Hernández', 'M. Hernández'],
    ['Francisco Carrillo', 'F. Carrillo'],
    ['Miguel Hernandez', 'Miguel Hernández'],
    ['Emilker Guzman', 'Emilker Guzmán']
  ])
  const tv = (name) => names.get(name) ?? name
  for (const p of [...ref.pitchers, ...ref.batters]) {
    if (names.has(p.name)) {
      p.bookName = p.name
      p.name = tv(p.name)
    }
    if (p.name === 'Edgar Duran' && p.no === '0') {
      p.bookNo = p.no
      p.no = '9'
    }
  }
  for (const e of ref.events) {
    e.pitcher = tv(e.pitcher)
    e.batter = tv(e.batter)
    e.scorers = e.scorers.map(tv)
    e.before.bases = e.before.bases.map(tv)
    e.after.bases = e.after.bases.map(tv)
  }
  return ref
}

export function combine(motion, board) {
  const { vision } = motion.analysis
  const profile = JSON.parse(sample('profile.json'))
  if (
    !vision?.events?.length ||
    vision.events.some((e) => e.review || e.hold) ||
    motion.analysis.plays.length ||
    board.analysis.plays.length ||
    Math.abs(motion.sourceMs - board.sourceMs) > 1000 ||
    Math.abs(motion.recording.durationMs - 10353908) > 1000 ||
    [motion, board].some((d) => d.teams.away !== profile.teams.away || d.teams.home !== profile.teams.home) ||
    !profile.lineup.every((p) =>
      board.analysis.lineup.some(
        (b) => b.side === p.side && b.slot === p.slot && b.name === p.name && b.no === p.no
      )
    )
  )
    throw new Error('같은 VTV 원본의 동작 분석과 자막 분석 파일을 확인하세요.')
  const raw = combinePasses(motion, board)
  raw.analysis.pitchChecks = whole
  raw.analysis.comparison = compareReference(raw.events, broadcastBook(), raw)
  return parseArchive(JSON.stringify(raw))
}

// Reference annotations are applied only to the second copy. A play is
// aligned to its delivery if one was seen within the independent ±0.5 s
// check window. A graphic cut does not manufacture a missing pitch.
export function annotations(auto, annotations = JSON.parse(sample('review.json'))) {
  const idx = indexReport(auto)
  const deliveries = auto.analysis.vision.events.filter(
    (e) => e.kind === 'pitch' && considered(e) && !idx.blocked(e)
  )
  const assigned = new Set()
  const revisions = annotations.map((row) => {
    const found = (side, slot, name, no) =>
      auto.analysis.lineup.some((p) => p.side === side && p.slot === slot && p.name === name && p.no === no)
    if (
      !found(row.side, row.slot, row.batter, row.no) ||
      !found(opposite(row.side), 'P', row.pitcher, row.pitcherNo) ||
      row.known < row.ms ||
      row.known > auto.sourceMs
    )
      throw new Error('검토 시각 또는 출전 명단이 맞지 않습니다. ' + row.ms)
    const near = deliveries
      .filter((e) => Math.abs(e.ms - row.ms) <= 500)
      .sort((a, b) => Math.abs(a.ms - row.ms) - Math.abs(b.ms - row.ms))
    const pitch =
      row.releaseSeen === false
        ? null
        : near.find((e) => {
            const at = idx.at(e.ms)
            return (
              !assigned.has(e.id) &&
              (!at.batter || at.batter === row.batter) &&
              (!at.side || at.side === row.side) &&
              (!at.inning || at.inning === row.inning)
            )
          })
    if (pitch) assigned.add(pitch.id)
    const play = manualPlay(row, pitch?.ms ?? row.ms)
    return { known: row.known, previous: null, play }
  })
  return revisions.sort((a, b) => a.known - b.known)
}

// A B/S change has no visible release timestamp. Count only the review
// windows with exactly one independent mark. This is coverage, not a
// second detector and never a way of turning a count into a pitch.
export function increaseCoverage(steps, comparison, check = whole) {
  const releases = comparison.rows.filter((r) => r.kind === 'pitch')
  const linked = new Set()
  const result = {
    marks: releases.length,
    empty: 0,
    multiple: 0,
    both: 0,
    motionOnly: 0,
    increaseOnly: 0,
    neither: 0
  }
  for (const c of steps) {
    if (c.from < check.fromMs || c.at > check.toMs) continue
    const r = releases.filter((r) => r.ms >= c.from && r.ms <= c.at)
    if (!r.length) result.empty++
    else if (r.length > 1) result.multiple++
    else linked.add(r[0])
  }
  for (const r of releases)
    result[
      r.status === 'found'
        ? linked.has(r)
          ? 'both'
          : 'motionOnly'
        : linked.has(r)
          ? 'increaseOnly'
          : 'neither'
    ]++
  return result
}

export function packageLeague(motion, board, dest) {
  const auto = combine(motion, board)
  const game = deriveGame(auto)
  const compare = (pitchChecks) =>
    pitchQuality({ ...auto, analysis: { ...auto.analysis, pitchChecks } }, game).comparison
  const closing = JSON.parse(sample('review.json')).filter((p) => !ongoing(p.code) && p.releaseSeen !== false)
  const finalDeliveries = {
    fromMs: null,
    toMs: null,
    marks: closing.map((p) => ({ ms: p.ms, kind: 'pitch', batter: p.batter }))
  }
  const comparisons = {
    whole: compare(whole),
    originalMarks: compare(originalMarks),
    opening: compare(opening),
    ninth: compare(ninth),
    lastPitch: compare(finalDeliveries)
  }
  const counts = (key) =>
    Object.fromEntries(Object.entries(comparisons).map(([part, c]) => [part, c[key] ?? c.reviewed]))
  const { rows: centerRows, ...centerStats } = comparisons.whole.centers
  const { rows: uniformRows, ...uniforms } = checkUniforms(auto)
  const statistics = {
    ...counts('original'),
    retained: counts('reviewed'),
    withLinks: counts('withLinks'),
    roles: checkRoles('VTV', auto.analysis.vision.events, comparisons.whole),
    pitchers: checkPitchers(game, comparisons.whole),
    calls: checkCalls(game, comparisons.whole),
    contact: checkExits(auto.analysis.vision.events, comparisons.whole),
    returns: checkReturns(auto, 'v1'),
    first: summarizeField(checkArchive(auto)),
    uniforms,
    swings: checkSwings(auto.analysis.vision.events, comparisons.whole),
    ninthSwings: checkSwings(auto.analysis.vision.events, comparisons.ninth),
    centers: {
      ...centerStats,
      pitches: new Set(centerRows.map((x) => x.pitchMs)).size,
      noPitch: centerRows.filter((x) => x.status === 'noPitch').length,
      missing: centerRows.filter((x) => x.status === 'missing').length
    },
    countCoverage: increaseCoverage(game.countSteps, comparisons.whole),
    ...(game.tallies.length ? { tallies: checkTally(auto, 'lmbp', game) } : {}),
    bso: checkBso(auto, 'lmbp'),
    names: checkNames(auto, 'lmbp', game),
    ...(game.speeds.length
      ? {
          radar: checkRadar(auto, radarLabels('lmbp'), game),
          radarReviewed: checkRadar(auto, radarLabels('lmbp', true), game)
        }
      : {})
  }
  return saveMeasurement(dest, 'lmbp', auto, annotations(auto), statistics, game)
}

export function saveMeasurement(dest, stem, auto, revisions, statistics, game) {
  const { scorecard, ...raw } = auto
  const reviewed = parseArchive(
    JSON.stringify({
      ...raw,
      analysis: {
        ...raw.analysis,
        revisions,
        plays: revisions.map((x) => x.play).sort((a, b) => a.ms - b.ms)
      }
    })
  )
  mkdirSync(dest, { recursive: true })
  for (const [name, d] of [
    ['auto', auto],
    ['reviewed', reviewed],
    ['checks', statistics]
  ]) {
    writeFileSync(join(dest, stem + '-' + name + '.json'), JSON.stringify(d))
  }
  const packed = gzipSync(JSON.stringify({ stem, raw, revisions }), { level: 9 }).toString('base64')
  writeFileSync(join(dest, stem + '-sample.txt'), packed)
  return {
    statistics,
    reviewed: reviewed.scorecard.confirmed.teams,
    final: scorecard.final,
    groups: game.turns.length
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [actions, graphics, dest] = process.argv.slice(2)
  if (!actions || !graphics) throw new Error('node tests/build-league.mjs motion.json board.json [out]')
  const read = (file) => parseArchive(readFileSync(file, 'utf8'))
  console.log(
    JSON.stringify(
      packageLeague(
        read(actions),
        read(graphics),
        dest ?? fileURLToPath(new URL('../../out/broadcast/', import.meta.url))
      )
    )
  )
}
