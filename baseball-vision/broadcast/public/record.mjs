import { GraphicReader, parseLineScore } from './lineup.mjs'
import { latest } from './time-index.mjs'

export const states = {
  ready: '입력 대기',
  pending: '점수 확인 중',
  active: '경기 기록 중',
  visual: '점수판 미설정 · 동작 분석 중',
  advert: '광고 표식 감지 · 기록 중지',
  panel: '분할 화면 · 홍보 장면 가능성으로 기록 보류',
  channelBreak: '점수판과 방송 표식 사라짐 · 광고 가능성으로 기록 보류',
  intermission: '이닝 사이 · 경기 화면 복귀 대기',
  absent: '점수판 없음 · 점수 판독 보류',
  unreadable: '숫자 판독 보류',
  finalMismatch: '종료 자막 점수 대조 필요',
  black: '검은 화면 · 입력 확인 필요',
  frozen: '정지 화면 · 움직임 대기',
  manual: '수동 제외 중',
  gap: '입력 공백',
  review: '점수 변화 검토 필요'
}
export const eventNames = {
  initial: '첫 점수',
  score: '점수 변경',
  inning: '이닝 변경',
  resync: '공백 후 확인',
  corrected: '직접 확인'
}

function same(a, b) {
  return a && a.away === b.away && a.home === b.home && a.inning === b.inning
}

function unusual(before, after) {
  const away = after.away - before.away
  const home = after.home - before.home
  return (
    away < 0 ||
    home < 0 ||
    away + home > 4 ||
    (away > 0 && home > 0) ||
    (before.inning != null &&
      after.inning != null &&
      (after.inning < before.inning || after.inning > before.inning + 1))
  )
}

function validCounts(values) {
  return (
    Array.isArray(values) &&
    values.length === 3 &&
    values.every((v, i) => Number.isInteger(v) && v >= 0 && v <= [3, 2, 2][i])
  )
}

function sameCounts(a, b) {
  return a && b && a.every((v, i) => v === b[i])
}

// Source time and time spent with a confirmed scoreboard are separate clocks.
export class RecordBook {
  graphics = new GraphicReader()
  events = []
  counts = []
  lampCandidate = null
  spans = []
  status = 'ready'
  lastMs = -1
  activeMs = 0
  candidate = null
  interrupted = false

  get current() {
    return this.events.at(-1)
  }
  get currentCounts() {
    return this.counts[this.spans.at(-1)?.countIndex]?.values ?? null
  }

  _span(kind, at) {
    const prev = this.spans.at(-1)
    const event = kind === 'active' ? this.events.length - 1 : null
    const countIndex = kind === 'active' ? this._confirmedCounts(event) : null
    if (prev && prev.kind === kind && prev.event === event && prev.countIndex === countIndex) return
    if (prev?.start === at) this.spans.pop()
    this.spans.push({ start: at, kind, event, countIndex })
    this.status = kind
  }

  _confirmedCounts(event) {
    const candidate = this.lampCandidate
    if (!candidate || candidate.samples < 3 || this.lastMs - candidate.at < 400) return null
    const last = this.counts.at(-1)
    if (last?.event !== event || !sameCounts(last.values, candidate.values)) {
      this.counts.push({ at: candidate.at, confirmed: this.lastMs, event, values: candidate.values })
    }
    return this.counts.length - 1
  }

  _pause(kind, at, replacement) {
    // A previous-at-bats strip may replace the score bug. Keep its own
    // confirmation clock, without advancing any score or count.
    if (kind === 'finalMismatch' && this.current && replacement?.graphics?.linescore) {
      const { linescore } = replacement.graphics
      const rows = parseLineScore(linescore)
      this.graphics.read(
        at,
        rows && rows[0][9] === replacement.away && rows[1][9] === replacement.home ? { linescore } : null
      )
    } else if (
      kind === 'absent' &&
      this.current &&
      (replacement?.recap || replacement?.season || replacement?.rhe)
    )
      this.graphics.read(at, { recap: replacement.recap, season: replacement.season, rhe: replacement.rhe })
    else this.graphics.clear(at)
    this.candidate = null
    this.lampCandidate = null
    this.interrupted = true
    this._span(kind, at)
  }

  // A paused decoder can show the same frame repeatedly. Only distinct times count.
  feed(at, reading) {
    if (!Number.isSafeInteger(at) || at <= this.lastMs) return
    const last = this.lastMs
    if (last >= 0 && at - last > 1500) this._pause('gap', last + 1)
    this.lastMs = at
    if (reading.kind !== 'score') {
      this._pause(reading.kind, at, reading)
      return
    }
    const { away, home } = reading
    // Do not alter live scores with a separate FINAL card. A divergent line
    // score must be checked against the last play after motion is available.
    if (reading.endCard && (!this.current || away !== this.current.away || home !== this.current.home)) {
      this._pause('finalMismatch', at, reading)
      return
    }
    const inning = reading.endCard ? this.current.inning : (reading.inning ?? null)
    if (
      ![away, home].every((n) => Number.isInteger(n) && n >= 0 && n <= 99) ||
      (inning != null && (!Number.isInteger(inning) || inning < 1 || inning > 30))
    ) {
      this._pause('unreadable', at)
      return
    }
    if (!same(this.candidate, { away, home, inning })) {
      this.candidate = { away, home, inning, at, count: 0 }
      this.lampCandidate = null
    }
    if (!validCounts(reading.counts)) this.lampCandidate = null
    else if (sameCounts(this.lampCandidate?.values, reading.counts)) this.lampCandidate.samples++
    else {
      this.lampCandidate = { at, values: [...reading.counts], samples: 1 }
    }
    const c = this.candidate
    c.count++
    const suspicious = this.current && unusual(this.current, c)
    this.graphics.read(at, suspicious ? null : reading.graphics)
    if (c.count < 3 || at - c.at < 400) {
      this._span('pending', at)
      return
    }
    if (suspicious) {
      this.interrupted = true
      this._span('review', at)
      return
    }
    if (!same(this.current, c)) {
      const type = !this.current
        ? 'initial'
        : this.current.away === away && this.current.home === home
          ? 'inning'
          : this.interrupted
            ? 'resync'
            : 'score'
      this._commit(type)
    } else {
      if (this.status === 'active') this.activeMs += at - last
      this._span('active', at)
      this.interrupted = false
    }
  }

  _commit(type) {
    const { at, away, home, inning } = this.candidate
    this.events.push({ at, confirmed: this.lastMs, activeMs: this.activeMs, type, away, home, inning })
    this.interrupted = false
    this._span('active', this.lastMs)
  }

  acceptReview() {
    if (this.status === 'review') this._commit('corrected')
  }

  at(ms) {
    if (ms < 0 || ms > this.lastMs) return null
    const span = latest(this.spans, 'start', ms)
    return span?.kind === 'active'
      ? { ...this.events[span.event], counts: this.counts[span.countIndex]?.values ?? null }
      : null
  }

  report() {
    const spans = this.spans.map((s, i) => ({
      ...s,
      end: this.spans[i + 1]?.start ?? this.lastMs
    }))
    return {
      sourceMs: Math.max(0, this.lastMs),
      activeMs: this.activeMs,
      events: this.events,
      counts: this.counts,
      ...(this.graphics.items.length ? { graphics: this.graphics.report(this.lastMs) } : {}),
      spans
    }
  }
}

export function timeLabel(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const pad = (n) => String(n).padStart(2, '0')
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(':')
}

export function parseTime(stamp) {
  if (!/^\d+(?::[0-5]\d){0,2}(?:\.\d{1,3})?$/.test(stamp)) return null
  const ms = Math.round(stamp.split(':').reduce((s, v) => s * 60 + Number(v), 0) * 1000)
  return Number.isSafeInteger(ms) ? ms : null
}

export function parseChecks(text) {
  const rows = []
  for (const [n, raw] of text.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue
    const parts = raw.split(',').map((s) => s.trim())
    const [stamp, away, home, inning] = parts
    const invalid = () =>
      new Error(
        n + 1 + '행을 확인하세요. 시각,원정,홈 뒤에는 회 또는 회,볼,스트라이크,아웃을 넣을 수 있습니다.'
      )
    if (
      ![3, 4, 7].includes(parts.length) ||
      ![away, home].every((v) => /^\d{1,2}$/.test(v)) ||
      (inning != null && (!/^\d{1,2}$/.test(inning) || Number(inning) < 1 || Number(inning) > 30))
    )
      throw invalid()
    const counts = parts.length === 7 ? parts.slice(4).map(Number) : null
    if (counts && (!parts.slice(4).every((n) => /^\d$/.test(n)) || !validCounts(counts))) throw invalid()
    const ms = parseTime(stamp)
    if (ms == null) throw invalid()
    rows.push({
      ms,
      away: Number(away),
      home: Number(home),
      inning: inning == null ? null : Number(inning),
      counts
    })
  }
  return rows
}

export function compare(book, checks) {
  return checks.map((expected) => {
    const actual = book.at(expected.ms)
    const known =
      actual &&
      (expected.inning == null || actual.inning != null) &&
      (expected.counts == null || actual.counts != null)
    const match =
      known &&
      actual.away === expected.away &&
      actual.home === expected.home &&
      (expected.inning == null || actual.inning === expected.inning) &&
      (expected.counts == null || sameCounts(expected.counts, actual.counts))
    return { expected, actual, result: !known ? 'unknown' : match ? 'match' : 'mismatch' }
  })
}
