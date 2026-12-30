// An entered lineup is independent of any result, goal or finishing time.
const normalize = (text) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase()

// Two roster entries for the optional example. These carry no tracks, score or event data.
export const kickRoster = {
  id: 'tff-223279',
  url: 'https://www.tff.org/Default.aspx?macId=223279&pageID=528',
  rows: parseLineup('', '9 Mario Balotelli\n77 Matías Vargas')
}
export function usesKickRoster(ed) {
  return (
    ed.lineupSource === kickRoster.id &&
    ed.lineup?.length === kickRoster.rows.length &&
    kickRoster.rows.every((p) => ed.lineup.some((q) => p.side === q.side && p.no === q.no && p.name === q.name))
  )
}
export const lineupName = (ed) => (usesKickRoster(ed) ? 'TFF 출전 명단' : '입력 명단')

export function checkLineup(entries) {
  if (!Array.isArray(entries) || entries.length > 200) throw Error('명단은 두 팀 합계 200명까지 입력하세요.')
  const seen = new Set()
  for (const row of entries) {
    if (
      !row ||
      !['H', 'A'].includes(row.side) ||
      typeof row.no !== 'string' ||
      !/^\d{1,3}$/.test(row.no) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 80 ||
      /[\r\n]/.test(row.name)
    )
      throw Error('선수마다 등번호와 이름이 필요합니다.')
    const key = row.side + row.no
    if (seen.has(key)) throw Error(`같은 팀에서 ${row.no}번이 중복됩니다.`)
    seen.add(key)
  }
  return entries
}

export function parseLineup(left, right) {
  const entries = []
  for (const [side, text] of [
    ['H', left],
    ['A', right]
  ]) {
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      if (!line.trim()) continue
      const match = /^#?(\d{1,3})(?:\s*[,|]\s*|\s+)(.+)$/.exec(line.trim())
      if (!match || !match[2].trim() || match[2].length > 80)
        throw Error(
          `${side === 'H' ? '왼쪽' : '오른쪽'} 팀 ${i + 1}번째 줄을 확인하세요. 등번호 다음에 이름을 입력합니다.`
        )
      entries.push({ side, no: match[1], name: match[2].trim() })
    }
  }
  return checkLineup(entries)
}

export function lineupText(entries, side) {
  return (entries || [])
    .filter((row) => row.side === side)
    .map((row) => row.no + ' ' + row.name)
    .join('\n')
}

export function directory(entries, sheet) {
  const byNumber = new Map(),
    byName = new Map()
  function add(index, key, row) {
    const old = index.get(key)
    // Preserve ambiguity across namesakes and disagreements between sources.
    if (old === null || (old && (old.no !== row.no || normalize(old.name) !== normalize(row.name)))) {
      index.set(key, null)
    } else if (!old) index.set(key, row)
  }
  for (const [source, list] of [
    ['lineup', entries],
    ['reference', sheet?.players]
  ]) {
    for (const p of list || []) {
      const row = { ...p, source }
      add(byNumber, p.side + p.no, row)
      add(byName, p.side + normalize(p.name), row)
    }
  }
  return (side, name, no) => {
    if (!['H', 'A'].includes(side) || (!name && !no)) return null
    const person = no ? byNumber.get(side + no) : byName.get(side + normalize(name))
    if (!person || (name && normalize(person.name) !== normalize(name))) return null
    if (byNumber.get(side + person.no) === null) return null
    return person
  }
}
