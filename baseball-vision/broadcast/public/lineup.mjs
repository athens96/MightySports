import { parseSeason } from './season-card.mjs'
import { isSpeed, pitchNames, speedText } from './pitch-caption.mjs'

export const teams = ['away', 'home']
export const opposite = (side) => (side === 'away' ? 'home' : side === 'home' ? 'away' : null)

export const captionCodes = {
  삼진: 'K',
  헛스윙삼진: 'K',
  루킹삼진: 'K',
  볼넷: 'BB',
  사구: 'HBP',
  안타: '1B',
  '1루타': '1B',
  '2루타': '2B',
  '3루타': '3B',
  홈런: 'HR',
  땅볼아웃: 'GO',
  뜬공아웃: 'FO',
  희생플라이: 'SF',
  희생번트: 'SH',
  야수선택: 'FC',
  실책출루: 'E',
  STRIKEOUT: 'K',
  WALK: 'BB',
  HOMERUN: 'HR'
}

export const validName = (name) =>
  typeof name === 'string' &&
  name.length <= 32 &&
  name === name.trim() &&
  /^[\p{L}\p{M}\p{N} .·'’-]+$/u.test(name) &&
  /\p{L}/u.test(name)
export const validSlot = (v) => Number.isInteger(v) && v >= 1 && v <= 9

export function normalizeLineup(players) {
  if (!Array.isArray(players) || players.length > 100)
    throw new Error('명단은 두 팀 합계 100명까지 입력할 수 있습니다.')
  const seen = new Set()
  return players.map((p) => {
    const { side, slot, name, no = '' } = p ?? {}
    if (
      !teams.includes(side) ||
      !(validSlot(slot) || slot === 'P') ||
      !validName(name) ||
      typeof no !== 'string' ||
      !/^\d{0,3}$/.test(no)
    )
      throw new Error('팀과 타순, 이름, 등번호를 확인하세요.')
    const id = JSON.stringify([side, slot, name, no])
    if (seen.has(id)) throw new Error('명단에 ' + name + ' 선수가 중복됩니다.')
    seen.add(id)
    return { side, slot, name, no }
  })
}

export function parseLineup(away, home) {
  const players = []
  for (const [side, text] of [
    ['away', away],
    ['home', home]
  ]) {
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      if (!line.trim()) continue
      const parts = line.includes(',') ? line.split(',').map((s) => s.trim()) : line.trim().split(/\s+/)
      const [position, name, no = ''] = parts
      if (!/^[1-9Pp투]$/.test(position) || !validName(name) || !/^\d{0,3}$/.test(no) || parts.length > 3)
        throw new Error(
          (side === 'away' ? '원정' : '홈') +
            ' 명단 ' +
            (i + 1) +
            '행을 확인하세요. 예) 4,한이준,27 또는 P,박정민,00'
        )
      players.push({ side, slot: /^[1-9]$/.test(position) ? Number(position) : 'P', name, no })
    }
  }
  return normalizeLineup(players)
}

// People who appeared in a reference game, as rows for the lineup form. A
// pinch runner without a plate appearance has no batting slot to enter. Two
// namesakes without jersey numbers share one row: captions cannot tell them apart.
export function referenceRoster({ game, batters, pitchers }) {
  const rows = new Map()
  for (const p of [...batters.filter((b) => validSlot(b.slot)), ...pitchers]) {
    const row = {
      side: p.team === game.away ? 'away' : 'home',
      slot: p.slot ?? 'P',
      name: p.name,
      no: p.no ?? ''
    }
    rows.set(JSON.stringify(row), row)
  }
  return [...rows.values()]
}

export const formatLineup = (players, side) =>
  players
    .filter((p) => p.side === side)
    .map((p) => [p.slot, p.name, p.no].filter(Boolean).join(','))
    .join('\n')

// A batting slot can also belong to a substitute. Resolve a jersey only for a unique match.
export function identify(lineup, { side, slot, batter, batterNo, pitcher, pitcherNo }) {
  const hitting = lineup.filter(
    (p) =>
      p.slot !== 'P' &&
      (!side || p.side === side) &&
      (!slot || p.slot === slot) &&
      (!batterNo || p.no === batterNo) &&
      (!batter || p.name === batter)
  )
  const match = hitting.length === 1 && (batter || (side && (slot || batterNo))) ? hitting[0] : null
  const team = side || match?.side
  const throwing = lineup.filter(
    (p) =>
      p.slot === 'P' &&
      (!team || p.side === opposite(team)) &&
      (!pitcherNo || p.no === pitcherNo) &&
      (!pitcher || p.name === pitcher)
  )
  const arm = throwing.length === 1 && (pitcher || (team && pitcherNo)) ? throwing[0] : null
  return {
    side: team ?? null,
    slot: slot ?? match?.slot ?? null,
    batter: batter || match?.name || '',
    no: match?.no || '',
    pitcher: pitcher || arm?.name || '',
    pitcherNo: arm?.no || '',
    pitcherAmbiguous: Boolean((pitcher || pitcherNo) && !arm),
    fromSlot: Boolean(match && !batter && !batterNo),
    fromNumber: Boolean(match && !batter && batterNo),
    pitcherFromNumber: Boolean(arm && !pitcher && pitcherNo),
    ambiguous: Boolean((batter || batterNo) && !match)
  }
}

// A recap is a list for this batter's PREVIOUS appearances. Reject
// inconsistent AB and hit totals before connecting it to any player.
export function recapCodes(value) {
  if (typeof value !== 'string' || !/^\d-\d\|[A-Z0-9]{1,3}(?:,[A-Z0-9]{1,3}){0,4}$/.test(value)) return null
  const codes = value.slice(4).split(',')
  if (codes.some((c) => !['K', 'BB', 'HR', '1B', '2B', '3B', 'FO', 'GO', 'DP', 'FC', 'SF', 'PO'].includes(c)))
    return null
  if (
    codes.filter((c) => c !== 'BB' && c !== 'SF').length !== Number(value[0]) ||
    codes.filter((c) => ['1B', '2B', '3B', 'HR'].includes(c)).length !== Number(value[2])
  )
    return null
  return codes
}

export function parseTotals(value) {
  if (typeof value !== 'string' || !/^\d{1,2}\/\d{1,2}\/\d{1,2},\d{1,2}\/\d{1,2}\/\d{1,2}$/.test(value))
    return null
  return value.split(',').map((row) => row.split('/').map(Number))
}

// Nine completed innings followed by R/H/E for each team. Never interpret an
// empty cell (including an unplayed home ninth) as a zero.
export function parseLineScore(value) {
  if (typeof value !== 'string' || value.length > 71) return null
  const rows = value.split(',')
  if (rows.length !== 2 || !rows.every((row) => /^(?:\d{1,2}\/){11}\d{1,2}$/.test(row))) return null
  const lines = rows.map((row) => row.split('/').map(Number))
  if (lines.some((row) => row.slice(0, 9).reduce((sum, n) => sum + n, 0) !== row[9])) return null
  return lines
}

export const graphicFields = {
  side: '초·말',
  slot: '타순',
  bases: '주자',
  batter: '타자',
  batterNo: '타자 등번호',
  pitcher: '투수',
  pitcherNo: '투수 등번호',
  call: '결과 자막',
  recap: '이전 타석 요약',
  season: '시즌 누적 성적',
  mph: '구속 (mph)',
  pitchTally: '투수 누적 투구 수',
  kmh: '구속 (km/h)',
  pitchType: '중계 구종',
  rhe: '득점·안타·실책',
  linescore: '종료 이닝표',
  final: '종료 자막'
}
const validGraphic = {
  side: (v) => teams.includes(v),
  slot: validSlot,
  bases: (v) => Number.isInteger(v) && v >= 0 && v < 8,
  batter: validName,
  batterNo: (v) => typeof v === 'string' && /^\d{1,3}$/.test(v),
  pitcher: validName,
  pitcherNo: (v) => typeof v === 'string' && /^\d{1,3}$/.test(v),
  call: (v) => typeof v === 'string' && Object.values(captionCodes).includes(v),
  recap: (v) => !!recapCodes(v),
  season: (v) => !!parseSeason(v),
  mph: (v) => isSpeed(v, 'mph'),
  pitchTally: (v) => Number.isInteger(v) && v >= 0 && v <= 199,
  kmh: (v) => isSpeed(v, 'kmh'),
  pitchType: (v) => typeof v === 'string' && Object.hasOwn(pitchNames, v),
  rhe: (v) => !!parseTotals(v),
  linescore: (v) => !!parseLineScore(v),
  final: (v) => v === true
}

export function validGraphics(items, limit) {
  const ends = new Map()
  let previous = -1
  if (!Array.isArray(items)) return false
  for (const g of items) {
    if (
      !g ||
      typeof g.field !== 'string' ||
      !Object.hasOwn(validGraphic, g.field) ||
      !validGraphic[g.field](g.value) ||
      ![g.at, g.confirmed, g.end].every(Number.isSafeInteger) ||
      g.at < (ends.get(g.field) ?? 0) ||
      g.confirmed < previous ||
      g.confirmed - g.at < 400 ||
      g.end <= g.confirmed ||
      g.end > limit + 1
    )
      return false
    previous = g.confirmed
    ends.set(g.field, g.end)
  }
  return true
}

// Each field expires on its first bad sample, independently of the other fields.
// Times are half-open. A repeated label after an interruption needs fresh evidence.
export class GraphicReader {
  items = []
  samples = new Map()
  revision = 0
  clear(ms) {
    for (const entry of this.samples.values()) this.close(entry, ms)
    this.samples.clear()
  }
  close(entry, ms) {
    if (!entry?.item) return
    entry.item.end = ms
    this.revision++
  }
  read(ms, values) {
    if (!values) return this.clear(ms)
    for (const field of Object.keys(graphicFields)) {
      const value = values[field]
      let entry = this.samples.get(field)
      if (!entry || entry.value !== value) {
        this.close(entry, ms)
        if (value == null || !validGraphic[field](value)) {
          this.samples.delete(field)
          continue
        }
        entry = { value, at: ms, n: 0 }
        this.samples.set(field, entry)
      }
      if (++entry.n >= 3 && ms - entry.at >= 400 && !entry.item) {
        entry.item = { field, value, at: entry.at, confirmed: ms }
        this.items.push(entry.item)
        this.revision++
      }
    }
  }
  at(ms) {
    const result = {}
    for (const g of this.items) {
      if (g.confirmed > ms) break
      if (g.end == null || ms < g.end) result[g.field] = g.value
    }
    return result
  }
  report(lastMs) {
    return this.items.map((g) => ({ ...g, end: g.end ?? lastMs + 1 }))
  }
}

export function playerLabels({
  slot,
  batter,
  batterNo,
  pitcher,
  pitcherNo,
  mph,
  kmh,
  pitchType,
  pitchTally
}) {
  return [
    slot && slot + '번',
    [batter || (batterNo ? '타자' : ''), batterNo && '#' + batterNo].filter(Boolean).join(' '),
    (pitcher || pitcherNo) && ['투수', pitcher, pitcherNo && '#' + pitcherNo].filter(Boolean).join(' '),
    pitchTally != null && '자막 ' + pitchTally + '구',
    mph && speedText({ unit: 'mph', value: mph }),
    kmh && speedText({ unit: 'kmh', value: kmh }),
    pitchNames[pitchType]
  ].filter(Boolean)
}

export function occupied(bases) {
  if (bases == null) return '주자 미확인'
  if (!bases) return '주자 없음'
  return [1, 2, 3].filter((n) => bases & (1 << (n - 1))).join('·') + '루 주자'
}
