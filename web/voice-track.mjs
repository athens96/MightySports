// The broadcast transcript is separate from all sport-specific decisions.
// Each mark holds a token's start/end in media ms and the UTF-16 length
// heard so far. A Korean word can contain multiple joined tokens.
const round = (t) => Math.round(t * 1000) / 1000
const endOfSentence = /[.?!。！？…][”"’']?$/
const fold = (s) => s.toLowerCase().replace(/\s+/g, '')
const validTime = (t) => Number.isFinite(t) && t >= 0 && t <= 86400
export const languages = { ko: '한국어', en: '영어' }
export const voiceTime = (t) => {
  const seconds = Math.max(0, Math.floor(t))
  const pad = (n) => String(n).padStart(2, '0')
  return (
    (seconds >= 3600 ? pad(Math.floor(seconds / 3600)) + ':' : '') +
    pad(Math.floor(seconds / 60) % 60) +
    ':' +
    pad(seconds % 60)
  )
}

export function voiceLines(words, origin, until) {
  const lines = []
  let line
  for (const [index, word] of words.entries()) {
    if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || typeof word.text !== 'string') continue
    const text = word.text.trim().slice(0, 120)
    if (!text) continue
    const start = round(Math.max(origin, origin + word.start, lines.at(-1)?.end ?? 0))
    const end = round(Math.min(until, Math.max(start + 0.001, origin + word.end)))
    if (end <= start) continue
    const tooLong =
      line &&
      line.text.length + text.length > 54 &&
      (index < words.length - 1 || line.text.length + text.length > 68)
    if (
      !line ||
      start - line.end > 0.78 ||
      line.text.length + text.length >= 400 ||
      (!word.join && (end - line.start > 6 || tooLong || endOfSentence.test(line.text)))
    ) {
      line = { start, end, text: '', marks: [] }
      lines.push(line)
    }
    if (line.text && !word.join) line.text += ' '
    line.text += text
    line.end = end
    line.marks.push(Math.round(start * 1000), Math.round(end * 1000), line.text.length)
  }
  return lines
}

export function readVoice(track) {
  if (
    !track ||
    track.version !== 1 ||
    !Object.hasOwn(languages, track.language) ||
    !Array.isArray(track.lines) ||
    track.lines.length > 50000
  )
    return []
  const lines = []
  for (const line of track.lines) {
    if (
      !line ||
      !validTime(line.start) ||
      !validTime(line.end) ||
      line.start < (lines.at(-1)?.start || 0) ||
      line.end <= line.start ||
      line.end - line.start > 30 ||
      typeof line.text !== 'string' ||
      !line.text.trim() ||
      line.text.length > 400 ||
      !Array.isArray(line.marks) ||
      !line.marks.length ||
      line.marks.length % 3 ||
      line.marks.length > 1200
    )
      return []
    let time = Math.round(line.start * 1000),
      count = 0
    for (let i = 0; i < line.marks.length; i += 3) {
      const [from, at, n] = [line.marks[i], line.marks[i + 1], line.marks[i + 2]]
      if (
        !Number.isInteger(from) ||
        from < time ||
        (!i && from !== time) ||
        !Number.isInteger(at) ||
        at <= from ||
        !Number.isInteger(n) ||
        n <= count
      )
        return []
      time = at
      count = n
    }
    if (time !== Math.round(line.end * 1000) || count !== line.text.length) return []
    lines.push({ start: line.start, end: line.end, text: line.text, marks: line.marks.slice() })
  }
  return lines
}

export function lineBefore(lines, time) {
  let lo = 0,
    hi = lines.length
  while (lo < hi) {
    const i = (lo + hi) >>> 1
    if (lines[i].start <= time) lo = i + 1
    else hi = i
  }
  return lo - 1
}

// Split on excluded *words*, not whole sentences. Never stitch together
// two sides of an ad break or preserve the tail of a cut-off word.
export function speechParts(line, excluded, until = Infinity) {
  if (!excluded && line.end <= until) return [line]
  const { marks, text } = line
  const parts = []
  let begin = -1
  function close(i) {
    if (begin < 0) return
    if (!begin && i === marks.length) parts.push(line)
    else {
      const offset = begin ? marks[begin - 1] + 1 : 0
      const subset = marks.slice(begin, i)
      const head = begin ? '…' : ''
      const tail = i < marks.length ? '…' : ''
      for (let k = 2; k < subset.length; k += 3) subset[k] += head.length - offset
      subset[subset.length - 1] += tail.length
      parts.push({
        start: subset[0] / 1000,
        end: subset.at(-2) / 1000,
        text: head + text.slice(offset, marks[i - 1]) + tail,
        marks: subset
      })
    }
    begin = -1
  }
  let i = 0
  while (i < marks.length) {
    let j = i + 3
    while (j < marks.length && text[marks[j - 1]] !== ' ') j += 3
    const start = marks[i] / 1000,
      end = marks[j - 2] / 1000
    if (end > until + 0.00001) break
    if (begin >= 0 && start > marks[i - 2] / 1000 && excluded?.(marks[i - 2] / 1000, start)) close(i)
    if (excluded?.(start, end)) close(i)
    else if (begin < 0) begin = i
    i = j
  }
  close(i)
  return parts
}

export function heardAt(lines, time, partial = false, excluded) {
  const hold = partial ? 1.4 : 2.5
  for (let i = lineBefore(lines, time); i >= 0; i--) {
    if (time - lines[i].end > hold) break
    for (const line of speechParts(lines[i], excluded).slice().reverse()) {
      if (time - line.end > hold || (line.end < time && excluded?.(line.end, time))) break
      let n = 0
      for (let j = 0; j < line.marks.length && line.marks[j + 1] <= time * 1000 + 0.001; j += 3)
        n = line.marks[j + 2]
      if (n) return { ...line, text: line.text.slice(0, n), complete: n === line.text.length, partial }
    }
  }
  return null
}

const patterns = {
  soccer: [
    ['프리킥', /프리\s*킥|free[ -]?kick/i],
    ['코너킥', /코너\s*킥|\bcorner(?: kick)?\b/i],
    ['오프사이드', /오프\s*사이드|offside/i],
    ['역습', /역습|카운터\s*어택|counter[ -]?attack/i],
    ['압박', /압박|프레싱|\bpress(?:ing|ure)?\b/i],
    ['크로스', /크로스|\bcross(?:es)?\b/i],
    ['침투', /침투|오버래핑|추월|overlap|run in behind/i],
    ['돌파', /돌파|breaks through/i],
    ['공 회수', /공 회수|탈취|가로채|뺏어|wins? (?:the )?ball|intercept/i],
    ['슈팅', /슈팅|슛|헤더|골문을 향한 공|\b(?:shot|shoots|strike|header)\b/i],
    ['패스', /패스|이대일|공을.{0,12}연결|\bpass(?:ed|es|ing)?\b|through ball/i],
    ['득점', /득점|골입니다|골망|\bgoal\b|\bscores\b/i]
  ],
  baseball: [
    ['도루', /도루|\bsteals?\b|stolen base/i],
    ['주루', /주루|주자|진루|\brunners?\b/i],
    ['삼진', /삼진|strike[ -]?out|strikes out/i],
    ['스윙', /스윙|휘두|swing/i],
    ['타격', /타격|타구|받아[쳤치]|안타(?!깝|까)|홈런|\bhits?\b|home run/i],
    [
      '투구',
      /투구|초구|직구|변화구|속구|슬라이더|포크볼|체인지업|투수.{0,16}던[져집지]|\bpitch(?:es|ed|ing)?\b|fastball|curveball|slider|changeup/i
    ]
  ],
  basketball: [
    ['스크린', /스크린|픽\s*앤|\bscreen(?:s|ing)?\b|pick[ -]and[ -]roll/i],
    ['리바운드', /리바운드|rebound/i],
    ['속공', /속공|fast break/i],
    ['돌파', /돌파|드라이브|\bdrives?\b/i],
    ['패스', /패스|공을.{0,12}연결|\bpass(?:es|ing|ed)?\b/i],
    ['슈팅', /슛|슈팅|[3삼]점\s*(?:외곽|시도)|\bshots?\b|three[ -]pointer|for three/i],
    ['림 쪽 이동', /림 쪽|골밑 침투|cuts? to the (?:basket|rim)/i]
  ],
  tennis: [
    ['리턴', /리턴|리시브|return/i],
    ['서브', /서브|서비스|\bserve|\bace\b/i],
    ['발리', /발리|volley/i],
    ['백핸드', /백핸드|backhand/i],
    ['포핸드', /포핸드|forehand/i],
    ['랠리', /랠리|타구|rally/i],
    ['네트 접근', /네트\s*(전진|접근)|approach/i],
    ['좌우 이동', /좌우 이동|바깥쪽 이동|side to side/i]
  ]
}

export function mentions(sport, text) {
  // A stadium announcer can also talk about throwing souvenirs.
  if (sport === 'baseball' && /사인\s*볼|싸인\s*볼|던져\s*드|시구|autograph|ceremonial pitch/i.test(text))
    return []
  if (!Object.hasOwn(patterns, sport)) return []
  if (
    sport !== 'tennis' &&
    /득점.{0,9}(취소|인정되지)|골.{0,10}취소|노\s*골|ruled out|disallowed|no goal/i.test(text)
  )
    return ['득점 취소 언급']
  return patterns[sport]
    .filter(([label, pattern]) => pattern.test(text) && (label !== '득점' || !text.includes('…')))
    .map(([label]) => label)
}

const isEvidence = (cue, time) =>
  cue?.phase &&
  !cue.wait &&
  !cue.inconclusive &&
  !cue.obscured &&
  !cue.passive &&
  !cue.delayed &&
  !cue.reviewPeriod &&
  Number.isFinite(cue.at) &&
  cue.at <= time + 0.001 &&
  time - cue.at <= 4 &&
  !/점수|득점 장면|실점 장면|종료 자막|중계 자막|선택지|확인 중|대기|주목|가능 상황|가정|권장|예상|판단 보류|길목 견제|제안/.test(
    cue.phase + (cue.source || '')
  )

const sameScene = (a, b) => a?.scene === b?.scene && a?.period === b?.period && a?.revision === b?.revision

// Keep small summaries only. A commentator often names the move after
// the image has already advanced to the next action in the same shot.
export function recentActions() {
  let recent = [],
    last
  return (cue, time, jump = false) => {
    if (
      !cue ||
      jump ||
      cue.wait ||
      cue.obscured ||
      cue.scene == null ||
      time < last ||
      time - last > 1 ||
      !sameScene(cue, recent[0])
    )
      recent = []
    last = time
    recent = recent.filter((item) => time - item.at <= 4)
    if (isEvidence(cue, time)) {
      const { at, phase, scene, period, revision } = cue
      if (phase !== recent[0]?.phase) recent.unshift({ at, phase, scene, period, revision })
      else recent[0].at = at
      recent.length = Math.min(12, recent.length)
    }
    return recent
  }
}

// A shared topic is evidence for review, never a sport-specific decision.
export function voiceContext(sport, text, cue, time, recent = []) {
  const tags = mentions(sport, text)
  const phase = isEvidence(cue, time) ? cue.phase : ''
  const tentative =
    /[?？…]|아니|아닙|못[하했한합]|취소|않[았습는]|시도할|할까요|예상|필요|했어야|했으면|없[었습는]|안 [해하했]|(?:n't|n’t)\b|\b(?:no|not|never|could|should|might|would|if|will|maybe|disallowed|without)\b/i.test(
      text
    )
  if (phase && !tentative) {
    for (const item of [cue, ...recent]) {
      if (!sameScene(cue, item) || !isEvidence(item, time)) continue
      const visual = mentions(sport, item.phase)
      const match = tags.find(
        (tag) => visual.includes(tag) && !['득점', '득점 취소 언급', '오프사이드', '삼진'].includes(tag)
      )
      if (match) return { tags, phase: item.phase, match, at: item.at }
    }
  }
  return { tags, phase, match: null, tentative }
}

export function searchVoice(lines, sport, query, limit, max = 40, excluded) {
  const hits = []
  const target = fold(query)
  for (let i = lineBefore(lines, limit); i >= 0 && hits.length < max; i--) {
    for (const line of speechParts(lines[i], excluded).slice().reverse()) {
      if (
        line.end <= limit &&
        (!target || fold(line.text + ' ' + mentions(sport, line.text).join(' ')).includes(target))
      )
        hits.push(line)
      if (hits.length >= max) break
    }
  }
  return hits
}

export function subtitles(lines) {
  function stamp(seconds) {
    const ms = Math.round(seconds * 1000)
    return (ms < 3600000 ? '00:' : '') + voiceTime(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0')
  }
  return (
    'WEBVTT\n\n' +
    lines
      .map(
        ({ start, end, text }) =>
          stamp(start) +
          ' --> ' +
          stamp(end) +
          '\n' +
          text.replace(/\s+/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') +
          '\n'
      )
      .join('\n')
  )
}
