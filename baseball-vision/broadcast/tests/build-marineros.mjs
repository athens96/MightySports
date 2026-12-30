// A second full-game sample. Only the reviewed copy sees the play notes.
// The scorebook never supplies a pitch time, batter reading, or ball point.
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArchive, compareReference } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { combinePasses } from '../verify.mjs'
import { annotations, saveMeasurement } from './build-league.mjs'
import { checkRecording, marinerosLabels, measureMarineros } from './check-marineros.mjs'
import { checkRadar, radarLabels } from './check-radar.mjs'
import { checkTally } from './check-tally.mjs'
import { checkBso } from './check-bso.mjs'
import { checkNames } from './check-automatic.mjs'
import { checkReturns } from './check-returns.mjs'

const sample = (name) =>
  readFileSync(new URL('../../docs/broadcast/marineros-' + name, import.meta.url), 'utf8')
const profile = JSON.parse(sample('profile.json'))
export const marinerosBook = () => parseArchive(sample('reference.json'))

export function reviewedRows(ref = marinerosBook()) {
  const { pitches } = marinerosLabels('whole', 'reviewed')
  const pending = new Set(ref.events)
  let last = 0
  const rows = sample('plays.csv')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [pa, inning, side, batter, code, time, knownMs, seen, note] = line.split(',')
      const ms = +time,
        known = +knownMs,
        releaseSeen = seen === '1'
      const play = ref.events.find((e) => e.pa === +pa && e.code === code)
      if (
        !play ||
        !pending.delete(play) ||
        play.inning !== +inning ||
        play.batter !== batter ||
        (play.half === '초' ? 'away' : 'home') !== side ||
        ms <= last ||
        known < ms ||
        !note ||
        !['0', '1'].includes(seen) ||
        releaseSeen !== (play.completedPA && code !== 'IBB')
      )
        throw Error('마리네로스 검토 시각과 타석이 맞지 않습니다. ' + time)
      const { pitcher, slot, scorers, rbi, team } = play
      if (
        releaseSeen &&
        !pitches.some(
          (p) =>
            p.ms === ms &&
            p.side === side &&
            p.batter === batter &&
            p.pitcher === pitcher &&
            p.inning === +inning
        )
      )
        throw Error('표시한 마지막 투구가 없습니다. ' + time)
      last = ms
      const number = (name) => ref.batters.find((p) => p.name === name && p.team === team).no
      const attempts = play.before.bases.flatMap((name, i) => {
        if (!name || !['SB', 'CS'].includes(code) || play.after.bases[i] === name) return []
        if (code === 'SB' && play.after.bases[i + 1] !== name) throw Error('도루 뒤 주자를 확인하세요.')
        return [{ runner: name + ' #' + number(name), targetBase: i + 2 }]
      })
      if (['SB', 'CS'].includes(code) && attempts.length !== 1) throw Error('도루 주자를 확인하세요.')
      const pitcherNo = ref.pitchers.find((p) => p.name === pitcher && p.team !== team).no
      return {
        ms,
        known,
        side,
        inning: +inning,
        slot,
        batter,
        no: number(batter),
        pitcher,
        pitcherNo,
        code,
        ...attempts[0],
        runners: scorers.map((n) => n + ' #' + number(n)).join(','),
        rbi,
        note,
        releaseSeen
      }
    })
  if ([...pending].map((e) => e.pa).join() !== '36,37,38')
    throw Error('5회초 송출 공백의 세 타석은 제외하세요.')
  return rows
}

export function packageMarineros(motion, board, dest) {
  checkRecording(motion)
  const raw = combinePasses(motion, board)
  if (
    !profile.lineup.every((p) =>
      raw.analysis.lineup.some(
        (q) => q.side === p.side && q.slot === p.slot && q.name === p.name && q.no === p.no
      )
    )
  )
    throw Error('중계 화면에서 읽은 명단과 등번호가 다릅니다.')
  const ref = marinerosBook()
  raw.analysis.pitchChecks = marinerosLabels('whole', 'reviewed').checks
  raw.analysis.comparison = compareReference(raw.events, ref, raw)
  const auto = parseArchive(JSON.stringify(raw)),
    game = deriveGame(auto)
  const measure = (segment, version) => {
    const { detail, ...result } = measureMarineros(auto, segment, version, game)
    return result
  }
  const statistics = {
    whole: measure('whole', 'reviewed'),
    opening: measure('opening', 'original'),
    holdout: measure('holdout', 'blind'),
    returns: checkReturns(auto, 'v2'),
    tallies: checkTally(auto, 'marineros', game),
    bso: checkBso(auto, 'marineros'),
    names: checkNames(auto, 'marineros', game),
    radar: checkRadar(auto, radarLabels('marineros'), game)
  }
  return saveMeasurement(dest, 'marineros', auto, annotations(auto, reviewedRows(ref)), statistics, game)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [actions, graphics, dest] = process.argv.slice(2)
  if (!actions || !graphics) throw Error('node tests/build-marineros.mjs motion.json board.json [out]')
  const read = (file) => parseArchive(readFileSync(file, 'utf8'))
  const { statistics, ...result } = packageMarineros(
    read(actions),
    read(graphics),
    dest ?? fileURLToPath(new URL('../../out/broadcast/', import.meta.url))
  )
  console.log(
    JSON.stringify({ ...result, original: statistics.whole.original, accepted: statistics.whole.accepted })
  )
}
