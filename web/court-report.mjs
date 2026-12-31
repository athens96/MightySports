import { clock, courtShapes } from './court-schema.mjs'
import { meter, percent, seconds } from './court-math.mjs'
import { eventCsv, eventNames, inspectCourt, planCsv, rosterCsv, screenSummary } from './court-analysis.mjs'
import { buildSummary } from './court-summary.mjs'
import { closeDialog, designResult, openDialog } from './court-design.mjs'
import { presets } from './court-plan.mjs'

// The same print layout is used by the viewer and the script-free export.
const sheet = `
.reportContent{padding:18px;display:grid;gap:16px;min-width:0;font-size:14px;line-height:1.55;overflow-wrap:anywhere;color:#162f2a;font-variant-numeric:tabular-nums;}
.reportContent *{box-sizing:border-box;min-width:0}
.reportContent section,.reportContent article{display:grid;align-content:start;gap:10px}
.reportContent h2,.reportContent h3,.reportContent h4,.reportContent p{margin:0;line-height:1.48}
.reportContent h2{font-size:20px;letter-spacing:-.03em}
.reportContent h3{font-size:17px;font-weight:750}
.reportContent h4{font-size:14px}
.reportContent .rrMeta{font-size:13px;color:#4a665e}
.reportContent .rrOverview{border-radius:14px;background:#103b34;color:#fff;padding:16px 18px}
.reportContent .rrOverview p{font-size:13px;color:#d6f3e8}
.reportContent .rrIndicators,.reportContent .rrPair{display:grid;gap:12px;grid-template-columns:repeat(2,minmax(0,1fr))}
.reportContent .rrIndicators{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.reportContent .rrIndicators span{font-size:12px}
.reportContent .rrIndicators strong{font-size:22px;display:block;color:#c4f8cd}
.reportContent .rrTeam{padding:16px;border:1px solid #cdded6;border-top:4px solid #00727c;border-radius:12px}
.reportContent .rrTeam[data-club=B]{border-top-color:#b74618}
.reportContent .rrLine{display:flex;gap:6px 12px;align-items:center;flex-wrap:wrap;justify-content:space-between}
.reportContent .rrList{border-top:1px solid #dbe6df;padding-top:10px}
.reportContent .rrResult,.reportContent .rrResult *{color:#0b644b}
.reportContent .rrWarn,.reportContent .rrWarn *{color:#963c17}
.reportContent .rrCallout{padding:11px;background:#f2f7f3;border-radius:8px;font-size:13px;display:grid;gap:5px}
.reportContent .rrCallout p{white-space:pre-line}
.reportContent .rrSpot{display:inline-block;min-height:28px;font-size:12px;font-weight:700;vertical-align:middle;white-space:normal;text-align:left;color:#0b6148;border:1px solid #c2dad0;background:#f0f8f4;padding:4px 8px;border-radius:7px}
.reportContent .rrPlan{display:grid;gap:7px;padding-top:8px;border-top:1px solid #dbe6df}
.reportContent .rrMetric{background:#f7f9f6;border-radius:8px;padding:8px 10px;font-size:13px}
.reportContent .rrMetric p{font-size:12px;color:#48665a;margin:3px 0}
.reportContent .rrTable{overflow:auto;border:1px solid #d6e2dc;border-radius:10px}
.reportContent table{width:100%;font-size:13px;border-collapse:collapse;text-align:right}
.reportContent th,.reportContent td{padding:8px;white-space:nowrap;border-bottom:1px solid #e3ebe5}
.reportContent th{color:#3c6154;background:#eef4ef}
.reportContent tr>*:first-child{text-align:left;max-width:220px;white-space:normal}
.reportContent summary{cursor:pointer;color:#066446;font-weight:700;font-size:13px;margin-bottom:6px}
.reportContent .rrScenes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:10px;}
.reportContent .rrScenes article{padding:12px;border:1px solid #d6e1da;border-radius:10px;gap:6px}
.reportContent .rrScenes p{font-size:13px}
.reportContent .rrScenes h4{font-size:15px}
@media(max-width:760px){
 .reportContent{padding:12px;gap:12px}
 .reportContent .rrTeam{padding:12px}
 .reportContent .rrPair{grid-template-columns:minmax(0,1fr)}
 .reportContent .rrIndicators{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media screen and (max-width:620px){
 .reportContent .rrTable{border:none;overflow:visible}
 .reportContent .rrTable thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 .reportContent .rrTable :is(table,tbody){display:grid;gap:9px}
 .reportContent .rrTable tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:10px;border:1px solid #d6e2dc;border-radius:10px}
 .reportContent .rrTable td{display:grid;justify-items:start;align-content:start;gap:3px;text-align:left;white-space:normal;overflow-wrap:anywhere;border:none;padding:0;font-weight:630}
 .reportContent .rrTable td::before{content:attr(data-label);font-weight:500;font-size:12px;color:#50695f}
 .reportContent .rrTable td:first-child{grid-column:1/-1;max-width:none;border-bottom:1px solid #d6e2dc;padding-bottom:7px;font-size:15px}
 .reportContent .rrTable .rrSpot{min-height:33px}
}
@media print{
 .reportContent .rrPair{grid-template-columns:minmax(0,1fr)}
 .reportContent .rrOverview,.reportContent .rrOverview *{color:#103b34!important}
 .reportContent article,.reportContent .rrMetric,.reportContent tr{break-inside:avoid}
 .reportContent td,.reportContent th{white-space:normal}
 .reportContent .rrTable{overflow:visible}
}
`
export function snapshotReport(history, until, confirmed = false, collecting = false) {
  const stats = inspectCourt(history, until, { confirmed })
  const summary = buildSummary(history.record, history, stats, { until, confirmed, collecting })
  return { history, stats, summary, confirmed }
}
function reportBody(doc, snapshot, jump) {
  const { history: h, stats: r, summary: q, confirmed } = snapshot
  const sport = q.sport,
    hoops = sport === 'basketball'
  const el = (tag, cls, ...parts) => {
    const node = doc.createElement(tag)
    if (cls) node.className = cls
    for (const part of parts) if (part != null) node.append(part)
    return node
  }
  const body = el('div', 'reportContent')
  const row = (...parts) => el('div', 'rrLine', ...parts)
  const info = (text) => el('p', 'rrMeta', text)
  const name = (id) => h.rev.alias.get(id) || id || '미확인'
  const spot = (label, at, extra = {}) => {
    const button = el(jump ? 'button' : 'span', 'rrSpot', label)
    if (jump) {
      button.disabled = jump.busy
      button.onclick = () => jump.go({ at, ...extra })
    }
    return button
  }
  const origin = {
    demo: '가상 훈련',
    coordinates: '경기 좌표',
    file: '녹화 영상',
    screen: '중계 창 연결',
    manual: '수동 기록'
  }[q.source]
  const indicators = el('div', 'rrIndicators')
  const quality = q.coverage
  for (const [title, n] of [
    ['표본', q.samples + '장'],
    ['코트 보정', percent(quality.mapRate)],
    [quality.screen.samples ? '보정 구간 공 관측' : '공 관측', percent(quality.ballRate)],
    ['직접 확인', q.kept + '건']
  ]) {
    indicators.append(el('span', '', title, el('strong', '', n)))
  }
  body.append(
    el(
      'section',
      'rrOverview sv-overview',
      el('h2', '', courtShapes[sport].label + ' · ' + q.teams.map((p) => p.name).join(' vs ')),
      el(
        'p',
        '',
        [origin, clock(q.from) + ' – ' + clock(q.until), confirmed ? '확인한 전술만' : '확인 및 자동 후보'].join(
          ' · '
        )
      ),
      indicators,
      ...(quality.screen.samples ? [el('p', '', screenSummary(quality.screen) +
        '. 화면 추적 구간은 이동 거리와 전술 집계에서 제외했습니다.')] : []),
      el(
        'p',
        '',
        `미검토 ${q.pending}건 · 제외 ${q.excluded}건 · 메모 ${q.notes}개 · 소속 미확인 ${q.unassigned.length}명`
      )
    )
  )
  body.append(
    info(
      '자동 분류와 이동 거리는 추정치입니다. 추적 번호는 같은 선수를 여러 번 셀 수 있습니다. 이 기록만으로 공식 점수나 승패를 판정할 수 없습니다.'
    )
  )
  const teams = el('div', 'rrPair')
  for (const club of q.teams) {
    const card = el('article', 'rrTeam')
    card.dataset.club = club.id
    teams.append(card)
    card.append(
      row(el('h3', '', club.id + ' · ' + club.name), info('확인 ' + club.kept + ' · 후보 ' + club.pending))
    )
    const patterns = Object.entries(club.kinds).sort((a, b) => b[1] - a[1])
    const summary = hoops
      ? ['패스 ' + (club.kinds.pass || 0), '돌파 ' + (club.kinds.drive || 0), '스크린 ' + (club.kinds.screen || 0)]
      : ['서브 ' + club.rally.serves, '리턴 ' + club.rally.returns, '코스 판독 ' + club.rally.choices]
    card.append(el('b', '', summary.join(' · ')))
    if (!hoops)
      card.append(
        info(
          '상대 평균 횡이동 ' + meter(club.rally.receiverMean) + ' · 타점 사이 판독 보류 ' + club.rally.held + '회'
        )
      )
    card.append(
      info(
        patterns.map(([k, n]) => (eventNames[k] || k) + ' ' + n + '회').join(' · ') || '집계할 전술이 없습니다.'
      )
    )
    card.append(el('h4', 'rrList', '계획 이행'))
    for (const phase of club.phases) {
      const block = el('div', 'rrPlan')
      const jumpPlan = (label, at) => spot(label, at, { side: club.id, panel: 'plan' })
      block.append(
        row(
          el('b', '', presets[sport][phase.config.preset].name),
          jumpPlan(clock(phase.since) + ' – ' + clock(phase.until), phase.since)
        )
      )
      for (const target of phase.rows) {
        const label = target.met == null ? '표본 부족' : target.met ? '달성' : '미달'
        const outcome = el(
          'b',
          target.met == null ? '' : target.met ? 'rrResult' : 'rrWarn',
          percent(target.ratio) + ' · ' + label
        )
        const metric = el('div', 'rrMetric', row(el('b', '', target.title), outcome))
        const amount = (n) => (target.unit === '초' ? n.toFixed(1) : String(n))
        metric.append(
          el(
            'p',
            '',
            target.label +
              ' · 목표 ' +
              percent(target.target) +
              ' · ' +
              amount(target.ok) +
              ' / ' +
              amount(target.total) +
              target.unit
          )
        )
        const refs = row()
        if (target.firstHit != null) refs.append(jumpPlan('충족 ' + clock(target.firstHit), target.firstHit))
        if (target.firstMiss != null) refs.append(jumpPlan('미충족 ' + clock(target.firstMiss), target.firstMiss))
        if (refs.childElementCount) metric.append(refs)
        block.append(metric)
      }
      card.append(block)
    }
    if (club.designs.length) card.append(el('h4', 'rrList', '선수 배치 비교'))
    for (const d of club.designs) {
      const item = el(
        'div',
        'rrCallout',
        row(
          spot('설계 ' + clock(d.t), d.t, { side: club.id, panel: 'plan' }),
          d.status === 'ready'
            ? spot(designResult(d), d.end, { side: club.id, panel: 'plan' })
            : info(designResult(d))
        )
      )
      if (d.note) item.append(el('p', '', d.note))
      item.append(
        info(
          d.seconds +
            '초 뒤 · 허용 ' +
            meter(d.radius) +
            ' · ' +
            d.rows.map((p) => name(p.id) + ' ' + (p.distance == null ? '미확인' : meter(p.distance))).join(' · ')
        )
      )
      card.append(item)
    }
  }
  body.append(teams)

  const players = el('section', '', el('h3', '', '선수별 특징'))
  const table = el('table')
  const headers = [
    '선수 · 추적 ID',
    '팀',
    '이동 추정',
    ...(hoops ? ['보냄', '받음', '점유 추정'] : ['타구', '네트 부근', '복귀 오차']),
    '첫 관측'
  ]
  table.append(el('thead', '', el('tr', '', ...headers.map((label) => el('th', '', label)))))
  const rows = el('tbody')
  const misses = new Map()
  if (!hoops)
    for (const flight of r.exchanges) {
      if (!flight.usable || flight.phase === 'serve' || !Number.isFinite(flight.miss)) continue
      const item = misses.get(flight.from) || { count: 0, sum: 0 }
      item.sum += flight.miss
      item.count++
      misses.set(flight.from, item)
    }
  const roster = [...q.teams.flatMap((team) => team.players), ...q.unassigned].sort(
    (a, b) => b.seconds - a.seconds || b.count - a.count
  )
  const display = jump ? roster.slice(0, 120) : roster
  for (const player of display) {
    const miss = misses.get(player.id)
    const at = spot(clock(player.first), player.first, { id: player.id, side: player.side, panel: 'players' })
    const cells = [
      player.name === player.id ? player.id : player.name + ' · ' + player.id,
      player.side,
      player.seconds ? meter(player.travel) : '–',
      ...(hoops
        ? [player.sent, player.received, player.seconds ? seconds(player.controls) : '–']
        : [
            player.strokes,
            player.seconds ? seconds(player.netSeconds) : '–',
            miss ? meter(miss.sum / miss.count) : '–'
          ]),
      at
    ]
    rows.append(el('tr', '', ...cells.map((value, i) => {
      const cell = el('td', '', value)
      cell.dataset.label = headers[i]
      return cell
    })))
  }
  table.append(rows)
  if (roster.length) players.append(el('div', 'rrTable', table))
  else players.append(info('이 범위에 관측된 선수가 없습니다.'))
  if (display.length < roster.length)
    players.append(info('관측 시간이 긴 120명입니다. 전체 명단은 HTML 또는 선수 CSV에 담깁니다.'))
  players.append(
    info(
      hoops
        ? '점유 시간은 공 근접과 연속 관측으로 추정했습니다.'
        : '타구·이동은 추적한 구간 기준입니다. 복귀 오차는 단식에서 상대의 다음 타점에 맞춘 평균값입니다.'
    )
  )
  body.append(players)
  const evidence = el('section', '', el('h3', '', '주요 장면과 근거'))
  const sceneList = el('div', 'rrScenes')
  const clips = r.events.filter((e) => e.title).reverse()
  // Give both teams and less common patterns space before repeat events.
  const patterns = new Set(),
    pick = [],
    rest = []
  for (const e of clips) {
    const key = e.side + '/' + e.kind
    if (patterns.has(key)) rest.push(e)
    else {
      pick.push(e)
      patterns.add(key)
    }
  }
  const highlights = pick
    .concat(rest)
    .sort((a, b) => Number(b.verdict === 'keep') - Number(a.verdict === 'keep'))
    .slice(0, 12)
  if (!clips.length) evidence.append(info('이 범위에 조건을 만족한 장면이 없습니다.'))
  else
    evidence.append(
      info(
        `${clips.length}개 중 ${highlights.length}개` +
          (jump && !jump.busy ? ' · 시각을 누르면 판단 근거가 수집된 장면으로 이동합니다.' : '')
      )
    )
  for (const e of highlights) {
    const when = spot(clock(e.t) + ' · ' + e.title, e.known, { side: e.side, event: e })
    if (jump) {
      when.dataset.known = String(e.known)
      when.dataset.actionName = e.title
    }
    const item = el(
      'article',
      '',
      row(when, info(e.verdict === 'keep' ? '확인' : '후보')),
      el('h4', '', e.side + ' · ' + name(e.id) + (e.to ? ' → ' + name(e.to) : ''))
    )
    if (e.evidence.length) item.append(el('p', '', e.evidence.join(' · ')))
    if (e.advice) item.append(info(e.advice))
    sceneList.append(item)
  }
  evidence.append(sceneList)
  body.append(evidence)
  if (r.notes.length) {
    const notes = el('section', '', el('h3', '', '장면 메모'))
    for (const entry of r.notes.slice().sort((a, b) => a.t - b.t)) {
      const at = spot(
        [clock(entry.t), entry.side, entry.id && name(entry.id)].filter(Boolean).join(' · '),
        entry.t,
        { side: entry.side, id: entry.id, panel: 'review' }
      )
      notes.append(el('div', 'rrCallout', row(at), el('p', '', entry.text)))
    }
    body.append(notes)
  }
  return body
}

function reportHTML(doc, snapshot) {
  const body = reportBody(doc, snapshot)
  const title = courtShapes[snapshot.summary.sport].label + ' 경기 리포트'
  return (
    '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
    '<title>' +
    title +
    '</title><style>body{max-width:1140px;margin:auto;font-family:system-ui,sans-serif}h1{font-size:24px;margin:18px 18px 0}' +
    sheet +
    '</style></head><body><h1>' +
    title +
    '</h1>' +
    body.outerHTML +
    '</body></html>'
  )
}

export function matchReport(doc, s, save, returnToPlay) {
  const $ = (id) => doc.getElementById(id)
  const dialog = $('matchReport')
  const style = doc.createElement('style')
  style.textContent = sheet
  dialog.prepend(style)
  const clear = () => {
    for (const id of ['reportNow', 'reportAll', 'reportHtml', 'reportEvents', 'reportPlayers', 'reportPlans'])
      $(id).onclick = null
    $('reportContent').replaceChildren()
    $('reportRange').textContent = ''
  }
  const close = () => {
    if (dialog.open) closeDialog(dialog)
    clear()
  }
  dialog.onclose = () => {
    if (!dialog.open) clear()
  }
  $('closeReport').onclick = close
  return {
    close,
    open(at) {
      const history = s.history
      const current = s.job ? Math.min(at, history.frames.at(-1).t) : at
      const end = history.record.duration
      const confirmed = s.confirmed
      const busy = !!s.job
      let snapshot
      function show(full) {
        const t = full ? end : current
        $('reportNow').setAttribute('aria-pressed', String(!full))
        $('reportAll').setAttribute('aria-pressed', String(full))
        $('reportAll').disabled = busy
        snapshot = snapshotReport(history, t, confirmed, busy)
        const { from, until } = snapshot.summary
        $('reportRange').textContent = [
          busy ? '수집 중 · 열었을 때 기준' : full ? '전체 기록' : '현재 시각까지',
          clock(from) + ' – ' + clock(until)
        ].join(' · ')
        const content = reportBody(doc, snapshot, {
          busy,
          go(target) {
            if (s.job || history !== s.history) return
            close()
            returnToPlay(target, from, until)
          }
        })
        $('reportContent').replaceChildren(...content.childNodes)
        dialog.scrollTop = 0
      }
      $('reportNow').onclick = () => show(false)
      $('reportAll').onclick = () => show(true)
      $('reportHtml').onclick = () => save('report.html', reportHTML(doc, snapshot), 'text/html;charset=utf-8')
      const csv = (name, value) => save(name + '.csv', value, 'text/csv;charset=utf-8')
      $('reportEvents').onclick = () =>
        csv(
          'events',
          eventCsv(
            confirmed
              ? { ...snapshot.stats, reviewed: snapshot.stats.reviewed.filter((e) => e.verdict === 'keep') }
              : snapshot.stats
          )
        )
      $('reportPlayers').onclick = () => csv('players', rosterCsv(snapshot.stats, snapshot.summary.sport))
      $('reportPlans').onclick = () =>
        csv('plans', planCsv(history, { until: snapshot.summary.until, confirmed, collecting: busy }))
      show(!busy && current >= end - 0.001)
      openDialog(dialog)
    }
  }
}
