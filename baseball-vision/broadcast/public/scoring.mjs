export const outcomes = {
  '1B': '안타',
  '2B': '2루타',
  '3B': '3루타',
  HR: '홈런',
  K: '삼진',
  GO: '땅볼 아웃',
  FO: '뜬공 아웃',
  PO: '내야 뜬공 아웃',
  LO: '직선타 아웃',
  DP: '병살타',
  BB: '볼넷',
  IBB: '고의4구',
  HBP: '몸에 맞는 공',
  SF: '희생플라이',
  SH: '희생번트',
  FC: '야수선택',
  E: '실책 출루',
  OUT: '범타 · 종류 미확인',
  REACH: '1루 출루 · 단타 또는 실책',
  WP: '폭투 · 주자 기록',
  ADV: '주자 진루 · 원인 미확인',
  SB: '도루 · 주자 기록',
  CS: '도루 실패 · 주자 아웃'
}
export const stealAttempt = (code) => code === 'SB' || code === 'CS'
export const ongoing = (code) => code === 'WP' || stealAttempt(code) || code === 'ADV'
export function stealText(p) {
  if (!stealAttempt(p.code) || !(p.runner || p.targetBase)) return ''
  const base = p.targetBase === 4 ? '홈' : p.targetBase ? p.targetBase + '루' : ''
  return [p.runner || '주자 미확인', base, p.code === 'SB' ? '도루' : '도루 실패'].filter(Boolean).join(' ')
}
export const hitCount = (row) =>
  row.pendingHits ? row.knownHits + ' (판정 대기 ' + row.pendingHits + ')' : row.hits
export const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max
export const timestamp = (v) => integer(v, 0, Number.MAX_SAFE_INTEGER)
export const text = (v, max = 120) => typeof v === 'string' && v.trim() && v.length <= max
export const validInning = (n) => integer(n, 1, 30)
const optionalNo = (s) => typeof s === 'string' && /^\d{0,3}$/.test(s)
const hits = ['1B', '2B', '3B', 'HR']
const walks = ['BB', 'IBB', 'HBP']
const scorer = (label) => {
  const match = label.match(/^(.+?)\s*#(\d{1,3})$/u)
  return match ? { name: match[1].trim(), no: match[2] } : { name: label, no: '' }
}

export function manualPlay(raw, ms) {
  const { side, code } = raw
  const inning = Number(raw.inning),
    slot = raw.slot ? Number(raw.slot) : null
  const batter = raw.batter?.trim(),
    pitcher = raw.pitcher?.trim() || ''
  const no = raw.no?.trim() || '',
    note = raw.note?.trim() || ''
  const pitcherNo = raw.pitcherNo?.trim() || ''
  let runner, targetBase
  if (stealAttempt(code)) {
    if (raw.runner?.trim()) {
      const { name, no } = scorer(raw.runner.trim())
      if (!text(name, 32) || /[#,]/.test(name))
        throw Error('도루 주자는 이름 또는 이름 #등번호로 입력하세요.')
      runner = no ? name + ' #' + no : name
    }
    if (raw.targetBase != null && raw.targetBase !== '') {
      targetBase = Number(raw.targetBase)
      if (!integer(targetBase, 2, 4)) throw Error('도루 대상은 2루, 3루 또는 홈입니다.')
    }
  }
  const scorers = (raw.runners || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
    .map((label) => {
      const { name, no } = scorer(label)
      if (!text(name, 32) || name.includes('#'))
        throw new Error('득점자는 이름 또는 이름 #등번호 형식으로 입력하세요.')
      return no ? name + ' #' + no : name
    })
  const rbi = raw.rbi === '' || raw.rbi == null ? null : Number(raw.rbi)
  if (!timestamp(ms) || !validInning(inning) || !['away', 'home'].includes(side))
    throw new Error('영상 시각과 이닝, 공격 팀을 확인하세요.')
  if (
    !Object.hasOwn(outcomes, code) ||
    !text(batter, 32) ||
    (slot !== null && !integer(slot, 1, 9)) ||
    !optionalNo(no) ||
    !optionalNo(pitcherNo) ||
    (pitcherNo && !pitcher) ||
    pitcher.length > 32 ||
    note.length > 160
  )
    throw new Error('타자와 타순, 등번호, 타석 결과를 확인하세요.')
  if (
    scorers.length > 4 ||
    new Set(scorers).size !== scorers.length ||
    scorers.some(
      (a, i) => !scorer(a).no && scorers.some((b, j) => i !== j && scorer(a).name === scorer(b).name)
    )
  ) {
    throw new Error('득점자 이름은 중복 없이 쉼표로 구분해 4명까지 입력할 수 있습니다.')
  }
  if (rbi !== null && !integer(rbi, 0, 4)) throw new Error('타점은 0~4 사이로 입력하세요.')
  if (ongoing(code) && rbi > 0) throw new Error('타석 도중의 주자 진루에는 타점을 줄 수 없습니다.')
  if (runner && scorers.includes(runner) && (code === 'CS' || (targetBase && targetBase !== 4)))
    throw Error('도루한 주자와 득점자, 도루 대상을 확인하세요.')
  return {
    ms,
    inning,
    side,
    slot,
    no,
    batter,
    pitcher,
    ...(pitcherNo ? { pitcherNo } : {}),
    code,
    ...(runner ? { runner } : {}),
    ...(targetBase ? { targetBase } : {}),
    rbi: ongoing(code) ? 0 : rbi,
    scorers,
    note
  }
}

export function playerStats(plays, side, lineup = []) {
  const batters = new Map(),
    pitchers = new Map()
  const credits = new Map()
  const credit = (label, key) => {
    const row = credits.get(label) ?? {}
    row[key] = (row[key] ?? 0) + 1
    credits.set(label, row)
  }
  for (const p of plays) {
    if (p.side === side) {
      for (const name of p.scorers) credit(name, 'runs')
      if (p.runner && stealAttempt(p.code))
        credit(p.runner, p.code === 'SB' ? 'stolenBases' : 'caughtStealing')
      if (ongoing(p.code)) continue
      const key = JSON.stringify([p.batter, p.no])
      const b = batters.get(key) ?? {
        name: p.batter,
        no: p.no,
        slot: p.slot,
        pa: 0,
        ab: 0,
        hits: 0,
        singles: 0,
        doubles: 0,
        triples: 0,
        totalBases: 0,
        hr: 0,
        rbi: 0,
        bbh: 0,
        walks: 0,
        reachedOnError: 0,
        hitByPitch: 0,
        so: 0
      }
      b.pa++
      if (![...walks, 'SH', 'SF'].includes(p.code)) b.ab++
      if (hits.includes(p.code)) {
        b.hits++
        b.totalBases += hits.indexOf(p.code) + 1
      }
      if (p.code === '1B') b.singles++
      if (p.code === '2B') b.doubles++
      if (p.code === '3B') b.triples++
      if (p.code === 'HR') b.hr++
      if (walks.includes(p.code)) b.bbh++
      if (p.code === 'BB' || p.code === 'IBB') b.walks++
      if (p.code === 'HBP') b.hitByPitch++
      if (p.code === 'E') b.reachedOnError++
      if (p.code === 'REACH') b.pendingHits = (b.pendingHits ?? 0) + 1
      if (p.code === 'K') b.so++
      b.rbi = p.rbi == null || b.rbi == null ? null : b.rbi + p.rbi
      batters.set(key, b)
    } else if (p.pitcher) {
      const key = JSON.stringify([p.pitcher, p.pitcherNo ?? ''])
      const t = pitchers.get(key) ?? {
        name: p.pitcher,
        ...(p.pitcherNo ? { no: p.pitcherNo } : {}),
        bf: 0,
        hits: 0,
        so: 0,
        bbh: 0,
        wp: 0
      }
      if (!ongoing(p.code)) t.bf++
      if (hits.includes(p.code)) t.hits++
      if (p.code === 'REACH') t.pendingHits = (t.pendingHits ?? 0) + 1
      if (walks.includes(p.code)) t.bbh++
      if (p.code === 'K') t.so++
      if (p.code === 'WP') t.wp++
      pitchers.set(key, t)
    }
  }
  const rows = [...batters.values()]
  // A fair ball on which only the reach is clear still counts as an AB.
  // Defer hit-dependent rates until the single/error decision is reviewed.
  for (const p of [...rows, ...pitchers.values()]) {
    if (!p.pendingHits) continue
    p.knownHits = p.hits
    p.hits = null
    if (p.pa) p.totalBases = p.singles = p.reachedOnError = null
  }
  for (const b of rows) {
    b.avg = b.ab && !b.pendingHits ? b.hits / b.ab : null
    b.slg = b.ab && !b.pendingHits ? b.totalBases / b.ab : null
  }
  // Resolve against the full set of jersey numbers before assigning any
  // runs. A pinch runner may first be identified late in the recording.
  const byName = new Map()
  const note = ({ name, no }) => {
    if (!no) return
    if (!byName.has(name)) byName.set(name, new Set())
    byName.get(name).add(no)
  }
  for (const p of lineup) if (p.side === side && p.slot !== 'P') note(p)
  for (const b of rows) note(b)
  for (const label of credits.keys()) note(scorer(label))
  for (const [label, totals] of credits) {
    const { name, no } = scorer(label)
    const players = rows.filter((b) => b.pa && b.name === name && (!no || b.no === no))
    const ambiguous = !no && ((byName.get(name)?.size ?? 0) > 1 || players.length > 1)
    if (players.length === 1 && !ambiguous) {
      for (const [k, v] of Object.entries(totals)) players[0][k] = (players[0][k] ?? 0) + v
    } else {
      const role = totals.stolenBases || totals.caughtStealing ? '주자' : '득점자'
      rows.push({
        name,
        ...(no ? { no } : {}),
        ...totals,
        role: ambiguous ? role + ' · 동명이인 확인' : role
      })
    }
  }
  return { batters: rows, pitchers: [...pitchers.values()] }
}

// Derive a second line from named runners. It describes the reviewer's
// entries, even when the video interrupted the live scoreboard.
export function scoringPlays(plays) {
  const total = [0, 0]
  const lines = { away: {}, home: {} }
  const rows = []
  for (const p of [...plays].sort((a, b) => a.ms - b.ms)) {
    const n = p.scorers.length
    if (!n) continue
    const line = lines[p.side]
    line[p.inning] = (line[p.inning] ?? 0) + n
    total[p.side === 'away' ? 0 : 1] += n
    rows.push({
      ms: p.ms,
      inning: p.inning,
      side: p.side,
      slot: p.slot,
      batter: p.batter,
      no: p.no,
      code: p.code,
      scorers: p.scorers,
      rbi: p.rbi,
      total: [...total]
    })
  }
  return { total, lines, rows }
}

// These are totals for the recorded plays. Unknown pitchers and run
// scorers must not turn into fictitious entries to balance the two sides.
export function teamTotals(plays, side) {
  const offense = plays.filter((p) => p.side === side)
  const complete = offense.filter((p) => !ongoing(p.code))
  const batters = playerStats(offense, side).batters
  const total = (key) => batters.reduce((sum, b) => sum + (b[key] ?? 0), 0)
  const credited = complete.filter((p) => p.pitcher)
  const pendingHits = total('pendingHits')
  return {
    pa: complete.length,
    ab: total('ab'),
    ...(pendingHits
      ? { hits: null, pendingHits, knownHits: total('hits') + total('knownHits') }
      : { hits: total('hits') }),
    doubles: total('doubles'),
    triples: total('triples'),
    hr: total('hr'),
    walks: total('walks'),
    hitByPitch: total('hitByPitch'),
    so: total('so'),
    namedRuns: total('runs'),
    ...(offense.some((p) => stealAttempt(p.code))
      ? {
          stolenBases: offense.filter((p) => p.code === 'SB').length,
          caughtStealing: offense.filter((p) => p.code === 'CS').length,
          unnamedAttempts: offense.filter((p) => stealAttempt(p.code) && !p.runner).length
        }
      : {}),
    rbi: complete.every((p) => p.rbi != null) ? total('rbi') : null,
    missingPitcher: complete.length - credited.length,
    unassignedHits: complete.filter((p) => hits.includes(p.code) && !p.pitcher).length
  }
}
