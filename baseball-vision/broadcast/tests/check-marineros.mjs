// These independent annotations are consumed only after detection. In particular
// hidden rows are anchors in a broadcast gap, not observable release times.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArchive } from '../public/analysis.mjs'
import { deriveGame } from '../public/game.mjs'
import { opposite } from '../public/lineup.mjs'
import { pitchQuality, validatePitchChecks } from '../public/pitch-checks.mjs'
import { considered } from '../public/observations.mjs'
import { checkSwings } from './swing-checks.mjs'

const read = (file) =>
  readFileSync(new URL('../../docs/broadcast/marineros-' + file, import.meta.url), 'utf8')
const csv = (name) =>
  read(name + '.csv')
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((s) => s.split(','))
const profile = JSON.parse(read('profile.json'))
const split = 2080000
const full = 11901550

export function marinerosLabels(segment = 'holdout', version = 'blind') {
  if (
    !['opening', 'holdout', 'whole'].includes(segment) ||
    !['original', 'blind', 'reviewed'].includes(version)
  )
    throw Error('마리네로스 검증 구간과 기준표 버전을 확인하세요.')
  const opening = csv('opening').map(([ms, action, batter, pitcher], i) => ({
    no: i + 1,
    inning: 1,
    side: i < 26 ? 'away' : 'home',
    ms: +ms,
    action,
    batter,
    pitcher
  }))
  const holdout = csv('holdout').map(([inning, side, play, ms, action, batter, pitcher], i) => ({
    no: i + 1,
    inning: +inning,
    side,
    play: +play,
    ms: +ms,
    action,
    batter,
    pitcher
  }))
  if (version !== 'original') {
    for (const [no, ms, from, to] of csv('review')) {
      const r = opening[+no - 1]
      if (r.ms !== +ms || r.action !== from) throw Error('1회 동작 수정표를 확인하세요.')
      r.action = to
    }
    for (const [no, ms, updated, from, to, phase] of csv('holdout-review')) {
      if (phase === 'after' && version === 'blind') continue
      const r = holdout[+no - 1]
      if (!['before', 'after'].includes(phase) || r.ms !== +ms || r.action !== from)
        throw Error('2~9회 정정 이력을 확인하세요.')
      r.originalMs = r.ms
      r.ms = +updated
      r.action = to
    }
  }
  const rows = segment === 'opening' ? opening : segment === 'holdout' ? holdout : [...opening, ...holdout]
  for (const r of rows) {
    for (const [name, side, field] of [
      [r.batter, r.side, 'batterNo'],
      [r.pitcher, opposite(r.side), 'pitcherNo']
    ]) {
      const matches = profile.lineup.filter((p) => p.side === side && p.name === name)
      if (matches.length !== 1) throw Error('마리네로스 대조표의 선수명을 확인하세요. ' + name)
      r[field] = matches[0].no
    }
  }
  const hidden = rows.filter((r) => r.action === 'hidden'),
    pitches = rows.filter((r) => r.action !== 'hidden')
  // Never overwrite the original annotations. Re-read the unchanged
  // frame, including in the reviewed set, to avoid temporal matching.
  const corrections = version === 'reviewed' && segment !== 'opening' ? csv('center-review') : []
  const pending = new Map(corrections.map(([id, frame, ...values]) => [id + '/' + frame, values]))
  if (pending.size !== corrections.length) throw Error('중복된 공 위치 정정입니다.')
  const points = (list, name) =>
    csv(name).map(([no, ms, frame, x, y]) => {
      const r = list[+no - 1]
      if (!r || (r.originalMs ?? r.ms) !== +ms || !Number.isSafeInteger(+frame))
        throw Error('공 위치 대조표를 확인하세요.')
      const key = no + '/' + frame
      if (list === holdout && pending.has(key)) {
        const [cx, cy, rx, ry] = pending.get(key)
        if (cx !== x || cy !== y) throw Error('공 위치의 원래 표기를 확인하세요.')
        x = rx
        y = ry
        pending.delete(key)
      }
      return { pitchMs: r.ms, ms: Math.round((+frame * 1000) / 30), x: +x, y: +y }
    })
  const centers = [
    ...(segment === 'holdout' ? [] : points(opening, 'centers')),
    ...(segment === 'opening' ? [] : points(holdout, 'holdout-centers'))
  ]
  if (pending.size) throw Error('공 위치 정정의 프레임 번호를 확인하세요.')
  const checks = validatePitchChecks({
    fromMs: segment === 'holdout' ? split : 0,
    toMs: segment === 'opening' ? split - 1 : full,
    marks: pitches.map(({ ms, batter }) => ({ kind: 'pitch', ms, batter })),
    centers
  })
  return { pitches, hidden, checks }
}

// The game object is derived before attaching any reference labels. A roster
// inference alone isn't a name reading. Score linked captions in their own bin.
export function measureMarineros(d, segment = 'holdout', version = 'blind', game = deriveGame(d)) {
  const { pitches, hidden, checks } = marinerosLabels(segment, version)
  const { events } = d.analysis.vision
  const quality = pitchQuality({ ...d, analysis: { ...d.analysis, pitchChecks: checks } }, game)
  const q = quality.comparison
  const rows = q.rows.filter((r) => r.kind === 'pitch' && r.status !== 'duplicate')
  const swings = checkSwings(events, { rows }, pitches)
  const byId = new Map(game.groups.flatMap((g) => g.pitches).map((p) => [p.id, p]))
  const swung = new Set(events.filter((e) => e.kind === 'swing' && considered(e)).map((e) => e.related))
  const direct = { batter: 0, pitcher: 0, both: 0 },
    linked = { batter: 0, pitcher: 0, both: 0 },
    wrong = []
  let triplets = 0
  const detail = rows.map((row, i) => {
    const expected = pitches[i]
    if (row.ms !== expected?.ms) throw Error('중복 투구를 분리하지 못했습니다.')
    const p = byId.get(row.pitchId)
    if (!p) return { ...expected, status: row.status }
    const actor = p.linked ?? p.identity
    const a = p.actions[0],
      three = !!(a.player.length && a.platePlayers?.batter?.length && a.platePlayers?.catcher?.length)
    if (three) triplets++
    const names = {}
    for (const role of ['batter', 'pitcher']) {
      const isBatter = role === 'batter'
      const omitted = isBatter
        ? actor.ambiguous || actor.fromSlot || actor.fromNumber
        : actor.pitcherAmbiguous || actor.pitcherFromNumber
      if (!actor[role] || omitted) continue
      const no = isBatter ? actor.no : actor.pitcherNo
      if (actor[role] !== expected[role] || no !== expected[role + 'No'] || actor.side !== expected.side) {
        wrong.push({
          ms: row.ms,
          role,
          observed: actor[role],
          no,
          expected: expected[role],
          expectedNo: expected[role + 'No']
        })
        names[role] = 'wrong'
        continue
      }
      const late = p.linked?.missing.includes(role)
      names[role] = late ? 'linked' : 'direct'
      if (late) linked[role]++
      else direct[role]++
    }
    if (['batter', 'pitcher'].every((k) => names[k] && names[k] !== 'wrong')) {
      if (names.batter === 'linked' || names.pitcher === 'linked') linked.both++
      else direct.both++
    }
    return {
      ...expected,
      status: row.status,
      id: p.id,
      offsetMs: row.offsetMs,
      points: row.ballPoints,
      three,
      swing: swung.has(p.id),
      names
    }
  })
  const { rows: positions, ...centers } = q.centers
  const off = positions.filter((p) => p.status !== 'aligned')
  const extra = q.rows.filter((r) => ['extra', 'duplicate'].includes(r.status))
  return {
    segment,
    version,
    hidden,
    original: q.original,
    accepted: q.reviewed,
    triplets,
    direct,
    linked,
    wrong,
    swings,
    centers,
    off,
    extra,
    detail
  }
}

export function checkRecording(d) {
  if (
    !d.analysis?.vision ||
    Math.abs((d.recording?.durationMs ?? 0) - full) > 100 ||
    Math.abs((d.analysis.vision.stats?.frames ?? 0) - Math.round(full * 0.03)) > 3 ||
    d.analysis.plays.length ||
    d.analysis.vision.events.some((e) => e.review || e.hold) ||
    ['away', 'home'].some((side) => d.teams?.[side] !== profile.teams[side])
  )
    throw Error('마리네로스 대 세나도레스 전체 녹화 원본의 검토 전 분석이 필요합니다.')
  return d
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2])
    throw Error('node tests/check-marineros.mjs game.json [opening|holdout|whole] [original|blind|reviewed]')
  const d = checkRecording(parseArchive(readFileSync(process.argv[2], 'utf8')))
  console.log(JSON.stringify(measureMarineros(d, process.argv[3], process.argv[4]), null, 2))
}
