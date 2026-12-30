import { compare, eventNames, parseChecks, states, timeLabel } from './record.mjs'
import { isDemo } from './observations.mjs'
import { withScorecard, finalState, outcomeText } from './game.mjs'
import { occupied, playerLabels } from './lineup.mjs'

const get = (id) => document.getElementById(id)
const put = (id, text) => {
  get(id).textContent = text
}
const score = (s) =>
  s.away +
  ' 대 ' +
  s.home +
  (s.inning ? ' · ' + s.inning + '회' : '') +
  (s.counts ? ' · B/S/O ' + s.counts.join('/') : '')
const stamp = (ms) =>
  timeLabel(ms) +
  '.' +
  String(ms % 1000)
    .padStart(3, '0')
    .slice(0, 1)

function closingResult(book, vision) {
  if (!book.current || !book.graphics.items.some((g) => g.field === 'linescore')) return
  const d = { ...book.report(), analysis: { vision }, endConfirmedByUser: get('official').checked }
  const final = finalState(d)
  if (final.walkOff) return final
}

export function titleFor(book, vision, closing = closingResult(book, vision)) {
  if (!book.current) return '확인한 점수가 없습니다'
  if (closing) return outcomeText({ teams: { home: get('homeName').textContent } }, closing)
  if (!get('official').checked) {
    if (book.graphics.items.some((g) => g.field === 'final' && g.at >= book.current.at)) {
      const d = {
        ...book.report(),
        analysis: { vision },
        teams: { away: get('awayName').textContent, home: get('homeName').textContent }
      }
      const final = finalState(d)
      if (final.status === 'caption') return outcomeText(d, final)
    }
    return '마지막으로 확인한 점수'
  }
  const { away, home } = book.current
  if (away === home) return '동점 종료 · 직접 확인'
  return get(away > home ? 'awayName' : 'homeName').textContent + ' 승리 · 직접 확인'
}

export function results(book) {
  return compare(book, parseChecks(get('checks').value))
}

export function buildReport(book, source, analysis) {
  return withScorecard({
    version: 1,
    example: isDemo(source),
    sourceType: source,
    teams: { away: get('awayName').textContent, home: get('homeName').textContent },
    endConfirmedByUser: get('official').checked,
    outcome: titleFor(book, analysis?.vision),
    ...book.report(),
    checks: results(book),
    ...(analysis ? { analysis } : {})
  })
}

export function showChecks(book) {
  const list = get('differences')
  list.replaceChildren()
  try {
    const checks = results(book)
    if (!checks.length) {
      put('checkSummary', '기준 시각과 점수를 입력하면 자동 대조합니다.')
      return
    }
    const counts = { unknown: 0, match: 0, mismatch: 0 }
    for (const { result, actual, expected } of checks) {
      counts[result]++
      if (result === 'match') continue
      const li = document.createElement('li')
      li.textContent =
        stamp(expected.ms) +
        ' · ' +
        (result === 'unknown'
          ? expected.ms > book.lastMs
            ? '아직 미수집'
            : '해당 시각 미확인'
          : '기준 ' + score(expected) + ' / 확인 ' + score(actual))
      list.append(li)
    }
    put(
      'checkSummary',
      '일치 ' + counts.match + ' · 불일치 ' + counts.mismatch + ' · 미확인 ' + counts.unknown
    )
  } catch (err) {
    put('checkSummary', err.message)
  }
}

function row(parent, columns, heading = false, jump = null) {
  const tr = document.createElement('tr')
  for (const [i, text] of columns.entries()) {
    const td = document.createElement(heading ? 'th' : 'td')
    if (jump && i === 0) {
      const go = document.createElement('button')
      go.className = 'jump'
      go.textContent = text
      go.onclick = jump
      td.append(go)
    } else td.textContent = text
    tr.append(td)
  }
  parent.append(tr)
}

export function table(book, tab, jump) {
  const showGaps = tab === 'gaps',
    showCounts = tab === 'counts'
  const head = get('head')
  const body = get('history')
  head.replaceChildren()
  body.replaceChildren()
  for (const id of ['events', 'counts', 'gaps']) get(id).setAttribute('aria-pressed', String(tab === id))
  const labels = showGaps
    ? ['시작', '종료', '사유']
    : showCounts
      ? ['첫 관찰', '반영', '회', '볼', '스트라이크', '아웃']
      : ['첫 관찰', '반영', '회', '원정', '홈', '구분']
  row(head, labels, true)
  const rows = showGaps
    ? book.report().spans.filter((s) => !['active', 'pending', 'visual'].includes(s.kind))
    : showCounts
      ? book.counts
      : book.events
  put('count', rows.length)
  for (const r of rows.slice(-120).reverse()) {
    const pos = showGaps ? r.start : r.at
    row(
      body,
      showGaps
        ? [stamp(pos), stamp(r.end), states[r.kind]]
        : showCounts
          ? [stamp(pos), stamp(r.confirmed), book.events[r.event].inning ?? '–', ...r.values]
          : [stamp(pos), stamp(r.confirmed), r.inning ?? '–', r.away, r.home, eventNames[r.type]],
      false,
      jump ? () => jump(pos) : null
    )
  }
  if (!rows.length) {
    const cell = body.insertRow().insertCell()
    cell.className = 'empty'
    cell.colSpan = labels.length
    cell.textContent = showGaps
      ? '제외한 구간이 없습니다.'
      : showCounts
        ? '점수판 설정에서 B·S·O를 지정하면 확인된 변화가 표시됩니다.'
        : '확인한 점수와 이닝이 시간순으로 쌓입니다.'
  }
  put(
    'tableHint',
    (showGaps
      ? '팀명이 사라진 구간에는 경기 클로즈업도 포함될 수 있습니다.'
      : showCounts
        ? '표시등 변화만 표시합니다. 투구 동작과 카운트가 그대로인 장면은 타석 분석에서 확인하세요.'
        : '3회 연속으로 같은 값을 확인한 뒤 반영합니다.') +
      (jump ? ' 시각을 누르면 해당 장면으로 이동합니다.' : '') +
      (rows.length > 120 ? ' 최근 120건만 표시하며 전체 내역은 결과 저장에 포함됩니다.' : '')
  )
}

export function display(
  book,
  { running, paused, complete, reading, live, ready, hasLamps, hasBoard = true, startLabel, vision }
) {
  const { current, status, candidate } = book
  put('awayName', get('awayInput').value.trim() || '원정팀')
  put('homeName', get('homeInput').value.trim() || '홈팀')
  const closing = closingResult(book, vision)
  put('awayScore', closing?.score[0] ?? current?.away ?? '–')
  put('homeScore', closing?.score[1] ?? current?.home ?? '–')
  put('inning', current?.inning ? current.inning + '회' : '회 미확인')
  get('lamps').hidden = !(hasLamps || book.counts.length)
  for (const [i, id] of ['balls', 'strikes', 'outs'].entries()) {
    const count = book.currentCounts?.[i]
    put(id, ['볼', '스트라이크', '아웃'][i] + ' ' + (count ?? '–'))
    get(id).classList.toggle('on', count > 0)
  }
  put('elapsed', timeLabel(book.lastMs))
  put('active', timeLabel(book.activeMs))
  get('status').dataset.state = status
  put(
    'status',
    paused
      ? '일시정지'
      : complete
        ? '검증 종료'
        : running
          ? states[status]
          : hasBoard
            ? '점수판 판독 준비'
            : '점수판 선택 사항'
  )
  get('official').disabled = !complete || !current
  const graphics = status === 'active' ? book.graphics.at(book.lastMs) : {}
  const summary = [
    graphics.side && (graphics.side === 'away' ? '초' : '말'),
    ...playerLabels(graphics),
    graphics.bases != null && occupied(graphics.bases)
  ].filter(Boolean)
  get('onBases').hidden = !summary.length
  put('onBases', summary.join(' · '))
  put('result', titleFor(book, vision, closing ?? null))
  put(
    'similarity',
    reading?.similarity != null && running
      ? '팀명 유사도 ' + Math.max(0, Math.round(100 * reading.similarity)) + '%'
      : ''
  )
  const review = status === 'review' && running && !paused
  get('review').hidden = !review
  if (review)
    put(
      'reviewText',
      '현재 화면 ' +
        score(candidate) +
        '. 과거 점수나 큰 변화입니다. 리플레이가 끝나면 자동으로 재확인합니다.'
    )
  get('download').disabled = book.lastMs < 0
  get('start').disabled = !ready
  put(
    'start',
    paused
      ? '계속'
      : running
        ? '일시정지'
        : complete && !startLabel
          ? '다시 검증'
          : startLabel || (hasBoard ? '검증 시작' : '동작 분석 시작')
  )
  get('finish').hidden = get('skip').hidden = !running
  get('skip').disabled = paused
  get('setup').hidden = running
  get('layoutActions').hidden = running || !get('video').videoWidth
  get('saveProfile').textContent = live ? '화면용 설정 저장' : '파일용 설정 저장'
  get('saveProfile').disabled = !ready
}

const strips = new WeakMap()

export function drawStrip(book) {
  const strip = get('strip')
  // Completed intervals never change. Refresh only the open interval and
  // any new ones, retaining older DOM nodes during multi-hour captures.
  const sameBook = strips.get(strip) === book && strip.childElementCount <= book.spans.length
  const start = sameBook ? Math.max(0, strip.childElementCount - 1) : 0
  if (!sameBook) strip.replaceChildren()
  const pieces = document.createDocumentFragment()
  for (let i = start; i < book.spans.length; i++) {
    const span = book.spans[i]
    const end = book.spans[i + 1]?.start ?? book.lastMs
    const part = strip.children[i] ?? document.createElement('i')
    part.className = span.kind
    part.style.flexGrow = String(end - span.start)
    part.title = states[span.kind] + ' · ' + stamp(span.start) + ' ~ ' + stamp(end)
    if (!part.parentNode) pieces.append(part)
  }
  strip.append(pieces)
  strips.set(strip, book)
}

export function saveJSON(name, value) {
  saveFile(
    name,
    JSON.stringify(value, null, value.analysis?.vision || value.nameSamples ? 0 : 2),
    'application/json'
  )
}
export function saveFile(name, contents, type) {
  const link = document.createElement('a')
  const blob = new Blob([contents], { type })
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
