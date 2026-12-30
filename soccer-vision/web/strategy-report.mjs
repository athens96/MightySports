// A static review built from the same causal ledgers as the coaching board.
// No frame, original imagery or embedded script is needed to read the file.
import { aggregate, atPlayhead, empty, esc, planLabel, reviewTags, teamName, time } from './match.mjs'
import { tacticSequences, planAudit, teamStyleReview, tacticalStyles } from './tactics.mjs'
import { matchLedger, segmentComparison, savedDirection, csvCell } from './progression.mjs'
import { transitionLedger, transitionStats, outcome } from './transitions.mjs'
import { controlWindows, controlDecisions, controlCaption, interruptedControl } from './control-review.mjs'
import { wingIndex, runSummary, runTitles } from './runs.mjs'

const clock = (t) => time(t, true)
const valid = (n) => Number.isFinite(n)
const metres = (n) => (valid(n) ? n.toFixed(1) + 'm' : '–')
const fraction = (n, d) => (d ? n + ' / ' + d : '–')
const short = (q) => [+q[0].toFixed(2), +q[1].toFixed(2)]
function linkTable(legs) {
  const connections = new Map()
  for (const p of legs) {
    if (!p.supported) continue
    const k = [p.scene, p.from, p.to].join('/')
    const item = connections.get(k) ?? {
      scene: p.scene,
      from: p.from,
      to: p.to,
      source: p.source,
      target: p.target,
      count: 0,
      first: p.known,
      progress: 0,
      signed: 0,
      a: [0, 0],
      b: [0, 0],
      measured: 0,
      lines: 0,
      received: 0,
      gainedSpace: 0,
      arrivals: 0
    }
    item.count++
    item.source = p.source
    item.target = p.target
    for (const j of [0, 1]) {
      item.a[j] += p.a[j]
      item.b[j] += p.b[j]
    }
    if (p.breaks) {
      item.measured++
      item.lines += p.breaks.length
    }
    if (p.progress != null) {
      item.signed++
      item.progress += Math.max(0, p.progress)
    }
    if (p.reception?.pressure) {
      item.received++
      if (p.reception.pressure.gain >= 1.5) item.gainedSpace++
    }
    if (p.thirdMan) item.arrivals++
    connections.set(k, item)
  }
  const mean = (p, n) => short(p.map((x) => x / n))
  return [...connections.values()]
    .map((p) => ({ ...p, a: mean(p.a, p.count), b: mean(p.b, p.count) }))
    .sort((a, b) => b.count - a.count || b.lines - a.lines || b.progress - a.progress || a.first - b.first)
}

function intervals(start, end, width, { legs, runs, losses }) {
  const count = Math.max(1, Math.ceil((end - start) / width - 1e-8))
  const periods = Array.from({ length: count }, (_, i) => ({
    start: start + i * width,
    end: Math.min(end, start + (i + 1) * width),
    passes: 0,
    held: 0,
    lines: 0,
    measured: 0,
    progress: 0,
    signed: 0,
    runs: 0,
    decided: 0,
    regained: 0,
    pending: 0
  }))
  // A confirmation exactly on the boundary belongs to the earlier period.
  const part = (t) => periods[Math.max(0, Math.min(count - 1, Math.ceil((t - start) / width - 1e-8) - 1))]
  for (const q of legs) {
    const block = part(q.known)
    if (!q.supported) {
      block.held++
      continue
    }
    block.passes++
    if (q.breaks) {
      block.lines += q.breaks.length
      block.measured++
    }
    if (q.progress != null) {
      block.signed++
      block.progress += Math.max(0, q.progress)
    }
  }
  for (const q of runs) if (q.review !== 'hold') part(q.known).runs++
  for (const q of losses) {
    const block = part(q.known)
    if (q.status === 'regained' || q.status === 'retained') {
      block.decided++
      if (q.regain) block.regained++
    } else block.pending++
  }
  return periods
}
function summarizeLoss(rows) {
  const { rows: _, ...stats } = transitionStats(rows)
  const valid = rows.filter((q) => q.prior?.space != null)
  stats.total = rows.length
  stats.prior = {
    observed: rows.filter((q) => q.prior).length,
    assessed: valid.length,
    space: valid.filter((q) => q.prior.space > 0).length,
    travel: rows.filter((q) => q.prior?.passage?.mode === 'travel').length,
    close: rows.filter((q) => q.prior?.passage?.mode === 'close').length,
    pressure: valid.filter((q) => q.prior.within > 0).length
  }
  return stats
}
function evidence({ legs, runs, losses }) {
  const rows = []
  for (const q of legs) {
    if (!q.supported) continue
    const facts = []
    if (q.progress > 0) facts.push(metres(q.progress) + ' 전진')
    if (q.enteredThird) facts.push('공격 지역 진입')
    if (q.breaks?.length) facts.push('수비열 ' + q.breaks.length + '개 통과')
    if (q.reception?.pressure?.gain >= 1.5)
      facts.push('제자리 대비 ' + metres(q.reception.pressure.gain) + ' 여유')
    if (q.thirdMan) facts.push('3인 연계')
    if (!facts.length && !q.note) continue
    rows.push({
      at: q.known,
      scene: q.scene,
      type: '패스',
      title: q.source + ' → ' + q.target,
      detail: facts.concat(q.note || []).join(' · '),
      rank:
        (q.thirdMan ? 4 : 0) +
        (q.breaks?.length ?? 0) * 2 +
        (q.enteredThird ? 2 : 0) +
        (q.note ? 5 : 0) +
        (q.reception?.pressure?.gain >= 1.5 ? 1 : 0)
    })
  }
  for (const q of runs.filter((p) => p.review !== 'hold')) {
    const leg = q.link?.kind === 'served' ? '침투자에게 연결' : q.link ? '다른 동료에게 연결' : '연결 미확인'
    rows.push({
      at: q.known,
      scene: q.scene,
      type: runTitles[q.kind],
      title: q.runner.label + ' · ' + (q.flank === 'left' ? '왼쪽' : '오른쪽'),
      detail:
        metres(q.advance) +
        ' 전진 · ' +
        leg +
        (q.link ? ' ' + clock(q.link.known) : '') +
        (q.note ? ' · ' + q.note : ''),
      rank: 3 + (q.link ? 1 : 0) + (q.note ? 5 : 0)
    })
  }
  for (const q of losses) {
    const p = q.prior
    const facts = []
    if (q.regain) facts.push(q.regain.label + ' ' + q.regain.seconds.toFixed(1) + '초 안에 회수')
    if (q.breach) facts.push(metres(q.breach.metres) + ' 전진 허용')
    if (q.first) facts.push(q.first.label + ' 첫 접근 ' + q.first.seconds.toFixed(1) + '초')
    if (p?.space > 0) facts.push('상실 직전 여유 경로 ' + p.space + '개')
    if (q.reason) facts.push(q.reason)
    rows.push({
      at: q.known,
      scene: q.scene,
      type: '전환 · ' + outcome[q.status],
      title: q.label + ' → ' + q.opponent,
      detail: facts.join(' · '),
      rank: q.breach || q.regain ? 4 : p?.space ? 3 : 1
    })
  }
  return rows
    .sort((a, b) => b.rank - a.rank || a.at - b.at)
    .slice(0, 24)
    .sort((a, b) => a.at - b.at)
}

export function summarizeStyles(rows) {
  const profiles = new Map()
  let tied = 0
  for (const q of rows) {
    const shared = q.choices.length > 1
    if (shared) tied++
    for (const { id, criteria } of q.choices) {
      const { era, title } = tacticalStyles[id]
      const p = profiles.get(id) ?? { id, era, title, solo: 0, shared: 0, full: 0, example: null }
      if (shared) p.shared++
      else p.solo++
      if (q.score === 4) p.full++
      const best = p.example
      if (!best || q.score > best.score || (q.score === best.score && best.shared && !shared))
        p.example = { at: q.known, scene: q.scene, criteria, score: q.score, shared }
      profiles.set(id, p)
    }
  }
  const sorted = [...profiles.values()].sort(
    (a, b) => b.solo - a.solo || b.full - a.full || b.shared - a.shared || a.example.at - b.example.at
  )
  return { plays: rows.length, tied, profiles: sorted }
}

const verdict = (c) => (c.pass == null ? '관측 부족' : c.pass ? '일치' : '불일치')
export function styleCSV(rows) {
  const lines = [
    [
      '팀',
      '장면',
      '재생 시작(초)',
      '대표 판독(초)',
      '끝(초)',
      '시대',
      '전술',
      '단독·공동',
      '일치 조건',
      '방향 직접 지정',
      ...[1, 2, 3, 4].flatMap((i) => ['조건 ' + i, '판정 ' + i, '근거 ' + i])
    ]
  ]
  for (const p of rows) {
    for (const choice of p.choices) {
      const style = tacticalStyles[choice.id]
      lines.push([
        p.team,
        p.scene,
        p.start,
        p.known,
        p.end,
        style.era,
        style.title,
        p.choices.length > 1 ? '공동' : '단독',
        p.score,
        p.manual ? '예' : '아니요',
        ...choice.criteria.flatMap((c) => [c.label, verdict(c), c.fact])
      ])
    }
  }
  return '\ufeff' + lines.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function strategyReview(record, ed = record.edits ?? empty(), { until = Infinity, width } = {}) {
  const r = ed.teams
    ? { ...record, settings: { ...record.settings, home: ed.teams[0], away: ed.teams[1] } }
    : record
  const start = r.settings.start
  const end = Math.min(r.settings.end, until, r.complete === false ? (r.frames.at(-1)?.t ?? start) : Infinity)
  width ??= end - start <= 120 ? 10 : end - start <= 1200 ? 120 : 900
  if (!valid(start) || !valid(end) || end < start || !valid(width) || width < 0.5 || (end - start) / width > 1000)
    throw RangeError('분석 구간과 집계 간격을 확인하세요.')
  const edits = atPlayhead(ed, end)
  const full = aggregate(r, edits, end)
  const total = full.totals
  const data = {
    format: 'pitchlog.strategy',
    version: 1,
    start,
    end,
    width,
    final: full.final ?? null,
    observed: full.observed ?? null,
    winner: full.winner,
    training: r.exercise || null,
    coordinates: r.projection?.method === 'coordinates',
    quality: { frames: total.seen, play: total.play, mapped: total.map, ball: total.ball, ignored: total.ignored },
    clubs: {}
  }
  const cards = tacticSequences(r, edits, end, { includeHeld: true })
  const active = edits.tacticalReviews?.some((q) => q.review === 'hold') ? tacticSequences(r, edits, end) : cards
  const brackets = controlWindows(r, edits)(end)
  data.directions = [
    ...(edits.periodDirections || []).map((q) => ({
      at: q.at,
      period: q.period,
      home: q.direction,
      away: q.direction ? -q.direction : 0
    })),
    ...(edits.directions || []).map((q) => ({
      at: q.at,
      period: q.period,
      scene: q.scene,
      home: q.side === 'H' ? q.direction : null,
      away: q.side === 'A' ? q.direction : null
    }))
  ]
    .filter((q) => q.at <= end)
    .sort((a, b) => a.at - b.at)
  const detail = {}
  for (const team of ['H', 'A']) {
    const getDirection = (f) => savedDirection(edits, team, f)
    const legs = matchLedger(r, edits, team, getDirection)(end, cards)
    const losses = transitionLedger(r, edits, team, getDirection)(end, active, brackets)
    const wing = wingIndex(r, edits, team, getDirection)
    const runs = wing(end, legs)
    const styles = teamStyleReview(r, edits, team, getDirection)(end)
    detail[team] = { legs, losses, runs, styles }
    const { rows: _, ...passes } = segmentComparison(legs, start, end, Infinity).now
    const plans = (edits.plans ?? [])
      .filter((p) => p.side === team && p.at <= end && p.kind !== 'stop')
      .map((p) => {
        const { end: to, summary, unit, met, adjust, pending } = planAudit(r, edits, p, end)
        return { at: p.at, to, title: planLabel(p), note: p.note || '', summary, unit, met, adjust, pending }
      })
    const notes = (edits.reviews ?? [])
      .filter((n) => n.side === team && n.at <= end)
      .map((n) => ({ at: n.at, label: reviewTags[n.tag], track: n.track, text: n.text }))
    const controls = brackets.filter((q) => q.team !== team)
    detail[team].controls = controls
    data.clubs[team] = {
      team,
      name: teamName(r, team),
      passes,
      connections: linkTable(legs),
      styles: summarizeStyles(styles),
      losses: summarizeLoss(losses),
      runs: runSummary(runs),
      coverage: wing.coverage(end, start),
      controls: {
        interrupted: controls.filter(interruptedControl).length,
        windows: controls.map(({ start, end, known, from, to, decision, evidence }) => ({
          start,
          end,
          known,
          from,
          to,
          decision,
          evidence
        })),
        open: controls.filter((q) => q.decision === 'auto').length,
        included: controls.filter((q) => q.decision === 'include').length
      },
      intervals: intervals(start, end, width, detail[team]),
      plans,
      notes,
      cues: evidence(detail[team])
    }
  }
  return { data, detail }
}

const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–')
const score = (x, d = 0) => (x == null ? '–' : Number.isFinite(x) ? x.toFixed(d) : String(x))
const cell = (x) => '<td>' + esc(x ?? '–') + '</td>'
function table(cols, rows, caption = '') {
  if (!rows.length) return '<p class="empty">이 시점까지 집계할 수 있는 장면이 없습니다.</p>'
  return `<div class="table" role="region" tabindex="0" aria-label="${esc(caption || cols.join(' '))}"><table><thead><tr>${cols.map((s) => '<th scope="col">' + esc(s) + '</th>').join('')}</tr></thead><tbody>${rows.map((row) => '<tr>' + row.map(cell).join('') + '</tr>').join('')}</tbody></table></div>`
}
const stat = (name, n, basis) =>
  `<section class="figure"><small>${esc(name)}</small><strong>${esc(n)}</strong><p>${esc(basis)}</p></section>`

function network(club) {
  const edges = club.connections
  if (!edges.length) return ''
  // Use one camera scene. A mean start or end is meaningful only for the
  // same sender/receiver in the same projection.
  const counts = new Map()
  for (const q of edges) counts.set(q.scene, (counts.get(q.scene) || 0) + q.count)
  const [scene, count] = [...counts].sort((a, b) => b[1] - a[1])[0]
  const top = edges.filter((q) => q.scene === scene).slice(0, 6)
  const grid = top
    .map(({ a: [x, y], b: [u, v], count }, i) => {
      const n = Math.hypot(u - x, v - y)
      const dal = Math.min(2.6, n / 3)
      const angle = Math.atan2(v - y, u - x)
      const px = Math.cos(angle),
        py = Math.sin(angle)
      const dx = (u + x) / 2 - py * dal,
        dy = (y + v) / 2 + px * dal
      const shade = i === 0 ? '#e5ff8a' : '#b2f2ed'
      const width = Math.min(1.15, 0.44 + count * 0.1)
      return `<path d="M${x} ${y} Q${dx} ${dy} ${u} ${v}" stroke="${shade}" fill="none" stroke-width="${width}"/>
     <path d="M${u} ${v}l${-2 * px + 1.25 * py} ${-2 * py - 1.25 * px}l${-2.5 * py} ${2.5 * px}Z" fill="${shade}"/>
     <circle cx="${x}" cy="${y}" r=".95" fill="${shade}"/>`
    })
    .join('')
  return `<div class="pitch"><div>
 <svg role="img" aria-label="장면 ${scene}의 패스 연결 지도" viewBox="-3 -3 111 74">
  <rect x="-3" y="-3" width="111" height="74" fill="#074c42"/>
  <path d="M35 0h35v68H35Z" fill="#ffffff08"/>
  <g fill="none" stroke="#9fcbc0" stroke-width=".31" opacity=".8">
   <path d="M0 0H105V68H0Z M52.5 0V68 M0 13.84H16.5V54.16H0 M105 13.84H88.5V54.16H105 M0 24.84H5.5V43.16H0 M105 24.84H99.5V43.16H105"/>
   <circle cx="52.5" cy="34" r="9.15"/><path d="M35 0V68 M70 0V68" stroke-dasharray="1 1.5"/>
  </g>${grid}</svg></div>
  <div><h4>장면 ${scene} · ${count}회 연결</h4>
   <p>패스를 가장 많이 관측한 장면입니다. 원은 보낸 위치, 화살표는 받은 위치의 평균입니다. 가장 자주 나온 연결 한 쌍은 연두색입니다.</p>
   <ol>${top.map((q) => `<li>${esc(q.source)} → ${esc(q.target)}<b>${q.count}회</b></li>`).join('')}</ol></div>
 </div>`
}

function intervalTable(club) {
  return table(
    [
      '판독 구간',
      '패스',
      '패스 보류',
      '전진 합계',
      '방향 확인',
      '통과한 열',
      '열 판독 패스',
      '침투',
      '시간 내 회수',
      '전환 미결'
    ],
    club.intervals.map((q) => [
      clock(q.start) + ' – ' + clock(q.end),
      q.passes,
      q.held,
      q.signed ? metres(q.progress) : '–',
      q.signed,
      q.measured ? q.lines : '–',
      q.measured,
      q.runs,
      fraction(q.regained, q.decided),
      q.pending
    ])
  )
}
function styleSection({ styles }) {
  const strongest = styles.profiles.map(({ title, era, solo, shared, full, example: p }) => [
    era,
    title,
    solo,
    shared,
    full,
    clock(p.at),
    p.scene,
    p.score + '/4 · ' + (p.shared ? '공동' : '단독')
  ])
  const checks = styles.profiles.flatMap(({ title, example: p }) =>
    p.criteria.map((c, i) => [title, clock(p.at), i < 2 ? '핵심' : '보조', c.label, verdict(c), c.fact])
  )
  return `<h3>전술 유형별 근거</h3>
  <p>고전·현대·최근 전술 ${Object.keys(tacticalStyles).length}가지를 비교했습니다. 조건이 맞은 장면 ${styles.plays}개 중 ${styles.tied}개에서 후보가 동률이었습니다. 같은 전개에서 이어진 판독은 묶었습니다.</p>
  ${table(['시대', '전술 후보', '단독 1순위', '공동 1순위', '4개 일치', '대표 시각', '장면', '근거'], strongest)}
  ${checks.length ? '<details><summary>대표 장면의 네 가지 관측 조건</summary>' + table(['전술', '판독 시각', '구분', '조건', '판정', '관측'], checks) + '</details>' : ''}
  <p>핵심 두 조건과 보조 조건 한 가지 이상을 충족한 후보입니다. 공동 1순위는 각 후보에 한 번씩 표시합니다. 관측 빈도만으로 팀의 주전술이나 코치의 의도를 단정하기 어렵습니다.</p>`
}
function clubSection(c) {
  const p = c.passes,
    l = c.losses,
    b = l.prior,
    w = c.runs
  const focus = c.connections
    .slice(0, 12)
    .map((q) => [
      q.source + ' → ' + q.target,
      q.scene,
      q.count,
      clock(q.first),
      q.signed ? metres(q.progress) : '–',
      q.measured ? q.lines : '–',
      fraction(q.gainedSpace, q.received)
    ])
  const players = p.players.map((q) => [
    q.label,
    q.scene,
    q.passes,
    q.received,
    q.measured ? metres(q.progress) : '–',
    q.arrivals,
    q.receivingSamples ? metres(q.receivingDistance / q.receivingSamples) : '–',
    fraction(q.gainedSpace, q.pressureSamples)
  ])
  const defense = l.players.map((q) => [
    q.label,
    q.scene,
    q.first,
    q.first ? (q.seconds / q.first).toFixed(2) + '초' : '–',
    q.support,
    q.regained
  ])
  const plans = c.plans.map((q) => [clock(q.at) + ' – ' + clock(q.to), q.title, q.unit, q.summary, q.note])
  const notes = c.notes.map((q) => [clock(q.at), q.track ? 'T' + q.track : '팀', q.label, q.text])
  const cues = c.cues.map((q) => [clock(q.at), q.scene, q.type, q.title, q.detail])
  return `<article id="${c.team}" data-team="${c.team}">
   <header><small>${c.team === 'H' ? '홈' : '원정'} · 팀 전술</small><h2>${esc(c.name)}</h2></header>
   <div class="figures">
   ${stat('관측 패스', p.count + '회', '보류 ' + p.held + '회')}
   ${stat('공격 지역 진입', p.entries == null ? '–' : p.entries + '회', '방향 확인 ' + p.signed + '회')}
   ${stat('수비열 통과', p.lineBreaks == null ? '–' : p.lineBreaks + '개', '판독한 패스 ' + p.measured + '회')}
   ${stat('3인 연계', p.thirdMan == null ? '–' : p.thirdMan + '회', '두 패스와 마지막 침투')}
   </div>
   ${styleSection(c)}
   <h3>구간별 변화</h3>
   ${intervalTable(c)}
   <p>판독 시각 기준입니다. 한 구간 안에서 시작한 수비 전환의 최종 결과는 이 리포트의 종료 시점까지 확인했습니다. 관측 시간이 다른 구간은 건수만으로 평가하기 어렵습니다.</p>
   <h3>패스 연결</h3>${network(c)}
   ${table(['보냄 → 받음', '장면', '횟수', '첫 판독', '전진 합계', '통과한 열', '받을 때 여유 증가'], focus)}
   <p>빈도가 높은 12쌍까지 표시합니다. 양방향 패스는 따로 셉니다. 추적 번호는 장면마다 구분했습니다.</p>
   <h3>측면 침투</h3>
   <div class="figures">
   ${stat('바깥 침투', w.overlaps + '회', '오버래핑')}
   ${stat('안쪽 침투', w.underlaps + '회', '언더래핑')}
   ${stat('침투자에게 연결', fraction(w.served, w.observedLinks), '다음 패스 확인 기준')}
   ${stat('방향 확인', fraction(c.coverage.directed, c.coverage.wide), '측면 소유 프레임')}
   </div>
   <p>가까운 동료와 함께 0.6초 이상 관측한 프레임 ${c.coverage.paired}장 · 침투 판독 ${w.total}회 · 보류 ${w.held}회 · 다음 연결 미확인 ${w.total - w.observedLinks}회</p>
   <h3>공을 잃을 때와 수비 전환</h3>
   <div class="figures">
   ${stat('직전 여유 경로 있음', fraction(b.space, b.assessed), '직전 소유 관측 ' + b.observed + '회')}
   ${stat('시간 내 첫 접근', fraction(l.first.met, l.first.eligible), '3.5m 이내 접근')}
   ${stat('시간 내 지원', fraction(l.support.met, l.support.eligible), '두 수비수가 가까이 접근')}
   ${stat('시간 내 회수', fraction(l.regained, l.decided), '목표별 판정 기준')}
   </div>
   <p>상실 ${l.total}회 · 보류 ${l.held}회 · 관측 중 ${l.pending}회 · 전진 억제 ${fraction(l.depth.met, l.depth.eligible)} · 직접 확인한 전환 ${c.controls.included}회 · 별도 검토 대기 ${c.controls.open}회</p>
   ${
     c.controls.windows?.length
       ? `<details><summary>소유 전환 추가 검토 · ${c.controls.windows.length}건 · 미관측·급변 ${c.controls.interrupted}건</summary>
   <p>직전 소유와 상대 소유가 확인된 구간입니다. 두 시점 사이에 실제로 공을 빼앗긴 순간은 확인이 필요합니다.</p>
   ${table(
     ['직전 소유', '상대 소유', '판독 시각', '추적 번호', '관측 근거', '검토 상태'],
     c.controls.windows.map((q) => [
       clock(q.start),
       clock(q.end),
       clock(q.known),
       'T' + q.from + ' → T' + q.to,
       controlCaption(q),
       controlDecisions[q.decision]
     ])
   )}</details>`
       : ''
   }
   <p>상실 직전 선택지를 평가할 수 있던 ${b.assessed}회 중 ${b.pressure}회는 보유자 2.5m 안에 상대가 보였습니다. 여유 경로는 당시 관측한 위치로 비교한 정지 화면 기준입니다.</p>
   ${table(
     ['공을 잃은 지역', '판정', '시간 내 회수', '전진 허용'],
     l.zones.map((z) => [z.zone, z.decided, z.regained, fraction(z.breached, z.classified)])
   )}
   <h3>선수별 관여</h3>
   <details open><summary>패스와 받기 · ${players.length}명</summary>${table(['선수', '장면', '보냄', '받음', '전진 합계', '3인 연계 도착', '받기 전 평균 이동', '여유 증가'], players)}
   <p>여유 증가는 수신 시점의 상대 위치를 고정했을 때, 원래 위치에 머문 경우보다 가장 가까운 상대와의 간격이 1.5m 이상 늘어난 횟수입니다. 분모는 비교 가능한 수신 횟수입니다.</p></details>
   <details open><summary>전환 대응 · ${defense.length}명</summary>${table(['선수', '장면', '첫 접근', '평균 소요', '협력 지원', '회수'], defense)}</details>
   ${plans.length ? '<h3>작전별 이행</h3>' + table(['적용 구간', '작전', '판정 시점', '이행 결과', '설계 메모'], plans) : ''}
   ${notes.length ? '<h3>코치 메모</h3>' + table(['시각', '대상', '분류', '메모'], notes) : ''}
   <h3>다시 볼 장면</h3>
   <p>메모, 수비열 통과, 지역 진입, 협력 전개, 회수나 전진 허용이 드러난 후보를 우선해 24건까지 골랐습니다.</p>
   ${table(['판독 시각', '장면', '항목', '대상', '근거'], cues)}
 </article>`
}

const sheet = `
*{box-sizing:border-box}body{margin:0;background:#f0f5f4;color:#132a30;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo',sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:1160px;margin:auto;padding:28px}header,article,.cover,.card{border-radius:20px}article,.card{background:#fff;border:1px solid #d9e4df;margin:20px 0;padding:26px}
.cover{background:#063830;color:white;padding:30px}.cover p{color:#d3f0e3}.cover small{color:#9ad3c3}.cover h1{font-size:31px;line-height:1.4;margin:8px 0}
nav{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}a{border-radius:15px;background:#e0f6e6;color:#104538;padding:7px 14px;font-size:14px;font-weight:650;text-decoration:none}
h2,h3,h4{margin:0}h2{font-size:27px}h3{font-size:21px;margin:30px 0 13px}h4{font-size:17px}p,small{color:#52645e}p{margin:9px 0;font-size:14px}small{font-size:13px;font-weight:650}
.figures{display:grid;gap:10px;grid-template-columns:repeat(4,minmax(0,1fr));margin-top:18px}.figure{background:#eef6f2;padding:16px;border-radius:13px}.figure strong{display:block;font-size:24px;color:#085543;line-height:1.7}.figure p{font-size:13px;margin:0}
.table{overflow:auto;border:1px solid #e0e9e4;border-radius:12px;margin:10px 0 15px}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;text-align:left}
th,td{white-space:nowrap;padding:10px 14px;font-size:14px}th{background:#f0f6f3;color:#41594f;font-size:13px}
tr+tr{border-top:1px solid #e9f0ec}td:last-child{white-space:normal;min-width:95px}td:first-child{font-weight:650;color:#164938}tr:hover td{background:#f9fbef}
details{padding:12px 0;border-top:1px solid #dee9e3}summary{cursor:pointer;font-size:16px;font-weight:700}
.pitch{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);align-items:center;gap:26px;margin-bottom:18px}
svg{display:block;width:100%;border-radius:13px}ol{margin:8px 0;padding-left:24px}li{font-size:14px;padding:4px}
li b{float:right;margin-left:8px}li::marker{color:#769088}
@media(max-width:780px){main{padding:10px}article,.card,.cover{padding:16px}.cover h1{font-size:22px}h2{font-size:21px}h3{font-size:18px}.figures{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.figure{padding:11px}.figure strong{font-size:21px}.pitch{grid-template-columns:1fr;gap:14px}td,th{padding:8px 10px;font-size:13px}}
@media print{body,main{background:white;padding:0}nav{display:none}.pitch,header,.figures,h3,tr{break-inside:avoid}h3{break-after:avoid}body{print-color-adjust:exact}article{border:none;break-before:page}td,th{font-size:10px;padding:5px;white-space:normal}.table{overflow:visible}.figures{grid-template-columns:repeat(4,1fr)}.pitch{grid-template-columns:1fr 1fr}}
`

export function strategyHTML(data) {
  const { H, A } = data.clubs
  const q = data.quality
  const sign = (v) => (v == null ? '–' : v === 1 ? '오른쪽 →' : v === -1 ? '← 왼쪽' : '자동')
  const directions = data.directions.map((v) => [
    clock(v.at),
    v.period || '미확인',
    v.scene == null ? '이 시각부터' : '장면 ' + v.scene,
    sign(v.home),
    sign(v.away)
  ])
  const result = data.final
    ? '종료 확인 ' + data.final.join(' – ') + ' · ' + data.winner
    : data.observed
      ? '화면에서 확인한 점수 ' + data.observed.join(' – ') + ' · 종료 미확인'
      : '종료 점수 미확인'
  const source = data.training ? '모의 훈련' : data.coordinates ? '좌표 분석' : '영상 분석'
  const summary = [
    ['연결 패스', (c) => c.passes.count + '회 · 판독 대상 ' + (c.passes.count + c.passes.held) + '회'],
    ['전진 거리 합계', (c) => metres(c.passes.progress) + ' · 방향 확인 ' + c.passes.signed + '회'],
    ['공격 지역 진입', (c) => score(c.passes.entries)],
    ['측면 침투 후 직접 연결', (c) => fraction(c.runs.served, c.runs.observedLinks)],
    ['수비 전환 후 시간 내 회수', (c) => fraction(c.losses.regained, c.losses.decided)],
    ['수비 전환 보류', (c) => c.losses.held + '회']
  ]
  return `<!doctype html>
 <html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <title>경기 전술 리포트 · ${esc(H.name)} – ${esc(A.name)} · Mighty Sports</title><style>${sheet}</style></head>
 <body><main id="top"><div class="cover">
 <small>Mighty Sports · 경기 전술 리포트 · ${source}</small><h1>${esc(H.name)} · ${esc(A.name)}</h1>
 <p>${clock(data.start)} – ${clock(data.end)} · ${esc(result)}</p>
 <nav><a href="#H">${esc(H.name)}</a><a href="#A">${esc(A.name)}</a><a href="#limits">집계 기준</a></nav></div>
 <section class="card"><h2>두 팀 비교</h2>
 ${table(
   ['항목', H.name, A.name],
   summary.map(([label, fn]) => [label, fn(H), fn(A)])
 )}
 <p>분수는 해당 조건을 충족한 횟수와 평가할 수 있던 횟수입니다. – 표시는 비교 근거가 부족한 항목입니다.</p>
 <div class="figures">
 ${stat('전체 표본', q.frames + '장', '제외 ' + q.ignored + '장')}
 ${stat('플레이', pct(q.play, q.frames), q.play + '장')}
 ${stat('경기장 좌표', pct(q.mapped, q.play), q.mapped + '장 / 플레이')}
 ${stat('공 위치', pct(q.ball, q.play), q.ball + '장 / 플레이')}
 </div>
 <p>공 위치에는 짧은 추적 구간과 직접 검토한 위치도 포함됩니다. 검출 정확도 또는 공식 경기 기록과 구분해서 읽어 주세요.</p>
 ${directions.length ? '<h3>방향 지정 내역</h3>' + table(['설정 시각', '피리어드', '범위', H.name, A.name], directions) : ''}
 ${[H, A].some((c) => c.coverage.wide > c.coverage.directed || c.passes.count > c.passes.signed) ? '<p><b>공격 방향 미확인 구간이 있습니다.</b> 전개 분석에서 팀별 공격 방향을 정하고 장면에 저장한 후 다시 내보내세요.</p>' : ''}</section>
 ${clubSection(H)}${clubSection(A)}
 <section class="card" id="limits"><h2>집계 기준</h2>
 <p>위치는 105 × 68m 기준입니다. 공이 관측된 연결 중 근거가 충분한 것만 집계합니다. 카메라 전환, 가려짐, 추적 번호 교체에 따라 패스와 선수 관여 집계가 실제보다 적을 수 있습니다. 건수는 성공률을 뜻하지 않습니다.</p>
 <p>전진은 공격 방향으로 늘어난 거리만 합칩니다. 수비열은 출발 당시 비슷한 깊이에 위치한 상대 두 명 이상을 공이 통과한 후보입니다. 한 패스가 두 열을 지날 수 있습니다.</p>
 <p>측면 침투는 측면 보유자를 안이나 밖으로 추월하고 5m 이상 전진한 움직임입니다. 직접 연결 여부는 뒤이어 받은 동료가 확인됐을 때만 판단합니다.</p>
 <p>전환은 상대 소유를 확인한 시점부터 당시 저장한 목표에 따라 봅니다. 기본 목표는 2초 안에 첫 접근, 5초 안에 회수, 상대 전진 10m 미만입니다. 회수 전에 관측이 끊기면 보류합니다.</p>
 <p>현재 저장한 공격 방향과 메모, 보류 선택을 반영했습니다. 수신자의 여유와 상실 직전 다른 선택지는 관측한 선수 위치를 고정한 기하학적 비교입니다. 오프사이드와 선수 의도는 판정하지 않습니다.</p>
 <a href="#top">비교표로</a></section></main></body></html>`
}
