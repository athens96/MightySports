import { halfLabel, outcomes, playerStats, referenceTracks, stamp, videoFlow } from './analysis.mjs'
import { timeLabel } from './record.mjs'
import { appendGoals } from './dugout-sheet.mjs'
import { lossText } from './frame-intake.mjs'
import { drawZone } from './zone-view.mjs'
import { boardScanText } from './auto-board.mjs'
import { zoneCaption, zoneLabels, agreementLabels, zoneSummary } from './zone-call.mjs'
import { speedSummary } from './pitch-speeds.mjs'
import { finishText, recoveryTally } from './finish-checks.mjs'
import { tallySummary, tallyStatus, followTallyText } from './pitch-tally.mjs'
import { speedText, pitchNames } from './pitch-caption.mjs'
import { seasonText, seasonChangeText } from './season-card.mjs'
import {
  deriveGame,
  broadcastProjection,
  turnPitches,
  hitEvidenceText,
  changeText,
  groupStatus,
  isAppearance,
  outcomeText,
  finalState,
  playerFilter,
  runSummary,
  playerCheck,
  observedPlayers
} from './game.mjs'
import { opposite, occupied } from './lineup.mjs'
import { teamTotals, hitCount, scoringPlays, stealText } from './scoring.mjs'
import { fieldText } from './field-plays.mjs'
import { advanceText } from './advances.mjs'
import { gameHighlights } from './highlights.mjs'
import { hitCandidateText, rbiCandidateText } from './video-box.mjs'
import { jerseyLabel } from './jersey-check.mjs'
import { gapDescription } from './batter-jersey.mjs'
import { orderGapText } from './batting-order.mjs'
import { departureText } from './departure-checks.mjs'
import { freeBaseText } from './free-base.mjs'
import { traceCause, runnerRoute, runnerName } from './run-trace.mjs'
import { plateLog, plateResult } from './plate-log.mjs'
import { countDescription, countLabel, reversalDescription } from './pitch-counts.mjs'
import { compareBook, decisionLabels, estimateLabels } from './links.mjs'
import { pitchQuality, checkText, checkLabels, markNames } from './pitch-checks.mjs'
import {
  actionNames,
  actionSummary,
  actionTracks,
  afterPitch,
  closeSummary,
  countsFor,
  pitchSequences,
  sampleNames,
  sequenceTitle,
  statusOf
} from './observations.mjs'

export const get = (id) => document.getElementById(id)
export const put = (id, value) => {
  get(id).textContent = value
}
export function element(tag, text) {
  const el = document.createElement(tag)
  if (text != null) el.textContent = text
  return el
}

export function choose(group, key, value) {
  for (const b of get(group).querySelectorAll('button'))
    b.setAttribute('aria-pressed', String(b.dataset[key] === value))
}

export function options(id, items, keep = '') {
  const select = get(id)
  select.replaceChildren(...items.map(([value, name]) => Object.assign(element('option', name), { value })))
  if (items.some(([value]) => value === keep)) select.value = keep
}

function cells(row, kind, values) {
  for (const v of values) {
    const cell = element(kind)
    if (typeof v === 'object' && v?.nodeType === 1) cell.append(v)
    else cell.textContent = v ?? '–'
    row.append(cell)
  }
}

// Window the list so a long game remains responsive while the video is being read.
export function table(wrap, labels, rows, select, index = 0, format) {
  const head = wrap.querySelector('thead'),
    body = wrap.querySelector('tbody')
  head.replaceChildren()
  body.replaceChildren()
  cells(head.insertRow(), 'th', labels)
  const start = select ? Math.max(0, Math.min(index - 30, rows.length - 60)) : 0
  const end = select ? Math.min(rows.length, start + 60) : rows.length
  for (let n = start; n < end; n++) {
    const values = format ? format(rows[n]) : [...rows[n]]
    const row = body.insertRow()
    if (select) {
      const button = element('button', values[0])
      button.className = 'jump'
      button.onclick = () => select(n)
      values[0] = button
      row.dataset.index = n
      if (index === n) row.className = 'selected'
    }
    cells(row, 'td', values)
  }
  if (select) centerRow(wrap, body.rows[index - start])
}

function centerRow(wrap, row) {
  if (!row) return
  const y = row.getBoundingClientRect().top - wrap.getBoundingClientRect().top
  if (y < 38 || y + row.offsetHeight > wrap.clientHeight) wrap.scrollTop += y - wrap.clientHeight / 2
}

function move(wrap, index) {
  const row = wrap.querySelector('tr[data-index="' + index + '"]')
  if (!row) return false
  wrap.querySelector('.selected')?.classList.remove('selected')
  row.className = 'selected'
  centerRow(wrap, row)
  return true
}

export function setHeader(data, current) {
  const ref = data.game
  let metrics
  if (ref) {
    const pa = data.events.filter((e) => e.completedPA).length
    put(
      'analysisOrigin',
      [ref.date, ref.series, '공개 기록 기반 · 현재 영상과 별개'].filter(Boolean).join('  /  ')
    )
    put('analysisTitle', ref.away + ' ' + ref.score[0] + ' – ' + ref.score[1] + ' ' + ref.home)
    put('analysisOutcome', ref.winner ? ref.winner + ' 승리 · 참고 기록' : '참고 기록')
    metrics = [
      ['타석', pa],
      ['득점 플레이', data.events.filter((e) => e.scorers.length).length],
      ['영상 일부', data.events.filter((e) => e.mbc).length],
      ['출전 선수', data.batters.length + data.pitchers.length]
    ]
  } else {
    const final = finalState(data)
    const s = final.score
    const origin =
      sampleNames[data.sourceType] ||
      (data.example ? '합성 예시' : data.sourceType === 'screen' ? '화면 입력' : '녹화 파일')
    const visual = data.analysis.vision
    const stats = countsFor(visual?.events ?? [])
    put('analysisOrigin', (current ? '현재 영상' : '저장된 검증 결과') + '  /  ' + origin)
    put(
      'analysisTitle',
      !s && visual?.stats.frames
        ? '영상 동작 분석'
        : data.teams.away + ' ' + (s?.[0] ?? '–') + ' – ' + (s?.[1] ?? '–') + ' ' + data.teams.home
    )
    put(
      'analysisOutcome',
      !s
        ? visual?.stats.frames
          ? '동작 ' + stats.total + '건 중 직접 확인 ' + stats.checked + '건 · 점수 미확인'
          : '점수 판독 대기'
        : outcomeText(data, final)
    )
    metrics = visual?.stats.frames
      ? [
          ['투구 후보', stats.pitch],
          stats.bunt ? ['스윙 · 번트 자세', stats.swing + ' · ' + stats.bunt] : ['스윙 후보', stats.swing],
          ['공 경로', stats.ball],
          ['직접 기록', data.analysis.plays.length]
        ]
      : [
          ['점수·이닝', data.events.length],
          ['볼카운트', data.counts.length],
          ['직접 기록', data.analysis.plays.length],
          ['추적 구간', data.analysis.tracks.length]
        ]
  }
  get('analysisMetrics').replaceChildren(
    ...metrics.map(([name, value]) => {
      const div = element('div')
      div.append(element('b', value), element('span', name))
      return div
    })
  )
}

export function flowTable(list, index, reference, onSelect, redraw) {
  const wrap = get('playList')
  if (!redraw && move(wrap, index)) return
  table(wrap, [reference ? '순서' : '확정·시작', '이닝', '내용', '점수'], list, onSelect, index, (e) => [
    reference ? '#' + e.seq : stamp(e.ms),
    e.inning ? halfLabel(e) : '–',
    e.title,
    e.score?.join('–')
  ])
}

export function statTable(container, title, headers, rows) {
  if (!rows.length) return
  const wrap = element('div'),
    t = element('table')
  wrap.className = 'tableWrap'
  t.setAttribute('aria-label', title)
  t.createTHead()
  t.createTBody()
  wrap.append(t)
  table(wrap, headers, rows)
  container.append(element('h3', title), wrap)
}

function battingEvidenceTable(container, data, game, side) {
  const evidence = game.battingEvidence
  const rows = evidence?.[side] ?? []
  if (!rows.some((p) => p.recaps || p.noFurtherHit)) return
  const sum = (k) => rows.reduce((total, p) => total + p[k], 0)
  statTable(
    container,
    data.teams[side] + ' · 중계 자막으로 대조한 타자',
    [
      '타순',
      '등번호',
      '타자',
      '관찰 구간',
      '요약 결과',
      '안타',
      '2루타',
      '3루타',
      '홈런',
      '볼넷',
      '삼진',
      '표로 무안타 확인',
      '안타 미정'
    ],
    rows.map((p) => [
      p.slot,
      p.no ? '#' + p.no : null,
      p.name,
      p.turns,
      p.recaps,
      ...['hits', 'doubles', 'triples', 'hr', 'walks', 'so'].map((k) => (p.recaps ? p[k] : '–')),
      p.noFurtherHit,
      p.unknown
    ])
  )
  const note = element(
    'p',
    '타자 구간 ' +
      sum('turns') +
      '개 중 결과 자막 ' +
      sum('recaps') +
      '건 · 교대 표에서 추가 안타 없음 ' +
      sum('noFurtherHit') +
      '건 · 안타 미정 ' +
      sum('unknown') +
      '건. ' +
      '안타부터 삼진까지는 이전 타석 요약에 나온 횟수입니다. 교대 표로 무안타만 확인한 경우 타수나 아웃을 추가하지 않습니다. 직접·잠정 기록과 중복될 수 있으므로 합산하지 않습니다.'
  )
  note.className = 'hint'
  container.append(note)
}

function observationLink(h, known, select) {
  const time = stamp(known ? h.known : h.ms)
  if (!select && !known) return time
  const button = element('button', time)
  button.className = 'jump'
  button.title = known ? '판단 근거가 모인 단계로 이동' : '투구 동작과 공 경로 보기'
  if (select) button.onclick = () => (known ? select(h.known, 'capture') : select(h.ms, 'atBats'))
  else button.dataset.evidence = time
  return button
}

export function advanceTable(container, game, select, edit, replay) {
  if (!game.advances.length) return
  const moves = game.advances.some((h) => h.route)
  statTable(
    container,
    (moves ? '투구 뒤 주자 변화 · ' : '타석 도중 주자 변화 · ') + game.advances.length + '건',
    [
      '공격',
      '타석에 있던 타자',
      '투수',
      '앞선 투구',
      ...(moves ? ['주루 장면'] : []),
      '변화와 근거',
      '확인 시각',
      '직접 기록'
    ],
    game.advances.map((h) => {
      const basis = element('span', advanceText(h))
      basis.className = 'videoBasis'
      return [
        h.inning + (h.side === 'away' ? '회초' : '회말'),
        [h.slot + '번', h.batter, h.no && '#' + h.no].filter(Boolean).join(' '),
        [h.pitcher, h.pitcherNo && '#' + h.pitcherNo].filter(Boolean).join(' '),
        observationLink(h, false, select),
        ...(moves
          ? [h.route ? (replay ? replay(h) : observationLink({ known: h.route.known }, true, select)) : '–']
          : []),
        basis,
        observationLink(h, true, select),
        edit ? edit(h) : h.code ? outcomes[h.code] : '–'
      ]
    })
  )
  const note = element(
    'p',
    moves
      ? '주루 장면은 3D 추정 위치입니다. 주자 후보는 앞선 출루와 주자 표시를 연결했습니다. 도루·아웃 판정과 대주자 교체 여부는 직접 확인하세요. 타석과 주자 기록은 따로 집계합니다.'
      : '같은 타자와 투수, 한 개 바뀐 볼카운트, 선수 또는 수비 화면의 움직임을 함께 확인했습니다. 타자 이름은 주자를 가리키지 않습니다. 득점자와 진루 원인은 원본을 보고 기록하세요. 화면 공백이 길면 진루 시각을 배정하지 않습니다.'
  )
  note.className = 'hint'
  container.append(note)
}

function estimateTable(container, data, game, side, select) {
  const rows = game.estimates.filter((h) => h.side === side)
  if (!rows.length) return
  statTable(
    container,
    data.teams[side] + ' · 영상 추정 ' + rows.length + '건 · 성적 미반영',
    ['공격', '타순', '타자', '투수', '마지막 투구', '추정 결과', '근거 수집', '판단 근거'],
    rows.map((h) => {
      const basis = element('span', h.reason)
      basis.className = 'videoBasis'
      return [
        h.inning + (h.side === 'away' ? '회초' : '회말'),
        h.slot,
        [h.batter, h.no && '#' + h.no].filter(Boolean).join(' '),
        h.pitcher ? [h.pitcher, h.pitcherNo && '#' + h.pitcherNo].filter(Boolean).join(' ') : '–',
        observationLink(h, false, select),
        h.label,
        observationLink(h, true, select),
        basis
      ]
    })
  )
  const note = element(
    'p',
    '투수·타자와 공을 함께 포착한 뒤 카메라 전환과 다음 자막을 대조했습니다. 근거 수집 시각을 누르면 해당 단계가 열립니다. 출루와 안타, 아웃과 희생타를 구분하려면 원본을 확인하세요.'
  )
  note.className = 'hint'
  container.append(note)
}

function evidenceButton(label, known, revision, pitchMs, inspect, evidence) {
  if (known == null) return element('span', label)
  const b = element('button', label)
  b.title = pitchMs != null && inspect ? stamp(pitchMs) + ' 투구 구간 열기' : '확인 시각 ' + stamp(known)
  if (inspect)
    b.onclick = () =>
      pitchMs != null ? inspect(pitchMs, 'atBats') : inspect(known, 'capture', revision, evidence)
  else {
    b.dataset.evidence = stamp(known)
    if (revision != null) b.dataset.revision = revision
    if (evidence != null) b.dataset.pitch = String(evidence)
  }
  return b
}

// The same ledger works in the application and in the independent report.
// A delivery opens the clip in the app. The portable copy instead seeks
// to the step when the delivery became available.
function plateLedger(container, data, game, side, inspect, compact = false, ledger = plateLog(data, game)) {
  const byBatter = new Map()
  for (const row of ledger) {
    if (row.side !== side) continue
    const key = playerFilter(side, { name: row.batter, no: row.no })
    if (!byBatter.has(key)) byBatter.set(key, [])
    byBatter.get(key).push(row)
  }
  if (!byBatter.size) return
  const root = element(compact ? 'details' : 'div')
  root.className = 'plateLedger'
  root.append(element(compact ? 'summary' : 'h3', data.teams[side] + ' · 타자별 투구와 결과'))
  const prompt = element(
    'p',
    (inspect ? '투구 시각을 누르면 해당 구간이 열립니다. ' : '') +
      '볼–스트라이크는 투구 전 수치입니다. 화살표 뒤는 확인한 다음 수치입니다. 스윙·타구 후보·카운트·결과를 누르면 근거가 모인 시점으로 이동합니다. 타구 후보는 타석에서 멀어지는 공의 경로입니다. 파울 후보는 같은 타석의 다음 투구까지 확인한 추정입니다. 영상 추정과 요약만 확인한 결과는 성적에서 제외됩니다.'
  )
  prompt.className = 'hint'
  root.append(prompt)
  const link = (label, known, revision, pitchMs) => evidenceButton(label, known, revision, pitchMs, inspect)
  const bag = (i) => ['홈', '1루', '2루', '3루'][i]
  for (const rows of [...byBatter.values()].sort((a, b) => (a[0].slot ?? 10) - (b[0].slot ?? 10))) {
    const t = rows[0],
      total = rows.filter((row) => row.outcome.basis !== 'candidate').flatMap((row) => row.pitches),
      pending = rows.filter((row) => row.outcome.basis === 'candidate').flatMap((row) => row.pitches)
    const body = element('details')
    const player = [t.slot && t.slot + '번', t.batter, t.no && '#' + t.no].filter(Boolean).join(' ')
    const summary = element(
      'summary',
      player +
        ' · 투구 ' +
        total.length +
        ' · 스윙 ' +
        total.filter((p) => p.swing).length +
        (total.some((p) => p.bunt) ? ' · 번트 자세 ' + total.filter((p) => p.bunt).length : '')
    )
    const results = rows.map((r) =>
      ['review', 'caption', 'recap'].includes(r.outcome.basis) ? outcomes[r.outcome.code] : '?'
    )
    summary.append(element('small', '  ' + results.join(' / ')))
    if (pending.length) summary.append(element('small', ' · 등번호 후보 ' + pending.length + '구 별도'))
    body.append(summary)
    for (const row of rows) {
      const part = element('div')
      const outcome = row.outcome
      const arms = [
        ...new Set([
          ...row.pitchers,
          ...row.pitches
            .filter((p) => p.pitcher)
            .map((p) => [p.pitcher, p.pitcherNo && '#' + p.pitcherNo].filter(Boolean).join(' '))
        ])
      ]
      const name = arms.join(' → ') || '투수 미확인'
      const result = evidenceButton(
        plateResult(outcome),
        outcome.known,
        outcome.revision,
        null,
        inspect,
        row.pitches.at(-1)?.pitchId
      )
      result.dataset.basis = outcome.basis
      const label = element('p')
      label.append(
        element('b', row.inning + (side === 'away' ? '회초' : '회말') + ' · ' + name + ' '),
        result
      )
      if (row.jerseyEvidence) {
        const v = row.jerseyEvidence
        label.append(
          evidenceButton('앞선 이름 ' + stamp(v.earlier), v.earlier, null, null, inspect),
          evidenceButton('등번호 #' + row.no + ' 확인', v.known, null, null, inspect, v.pitchId)
        )
        if (inspect && outcome.basis === 'candidate')
          label.append(evidenceButton('타석 검토', v.known, null, outcome.ms, inspect))
      }
      if (row.beforeRelief) {
        const r = row.beforeRelief
        label.append(evidenceButton('교체 전 ' + r.from + ' · 투구 미관측', r.known, null, null, inspect))
      }
      part.append(label)
      if (!row.pitches.length) part.append(element('small', '이름과 연결된 투구 미확인'))
      for (const p of row.pitches) {
        const pitch = element('span')
        const count = p.counts
          ? p.counts.slice(0, 2).join('–')
          : p.countEvidence?.startCount
            ? p.countEvidence.before.slice(0, 2).join('–') + ' (재확인)'
            : '카운트 미확인'
        const length = p.samples ? '공 ' + p.samples + '점' : '공 미확인'
        const arm = arms.length > 1 ? (p.pitcher || '투수 미확인') + ' · ' : ''
        pitch.append(link(stamp(p.ms), p.known, null, p.ms), element('small', arm + count + ' · ' + length))
        if (p.swing) {
          const b = link('스윙', p.swing.known)
          b.className = 'swingStep'
          pitch.append(b)
        }
        if (p.bunt) {
          const b = link('번트 자세 · ' + p.bunt.samples + '프레임', p.bunt.known)
          b.className = 'swingStep'
          b.title =
            '배트 관측 ' +
            stamp(p.bunt.ms) +
            ' · 자세 확인 ' +
            stamp(p.bunt.known) +
            ' · 희생번트 여부 미확인'
          pitch.append(b)
        }
        if (p.banner) {
          const b = link('자막 · ' + p.banner.text, p.banner.known, null, p.banner.at)
          b.title = '첫 관측 ' + stamp(p.banner.at) + ' · ' + p.banner.readings + '회 확인 · 성적 합산 제외'
          b.className = 'swingStep'
          pitch.append(b)
        }
        if (p.exit) {
          const b = link('타구 후보 · ' + p.exit.samples + '점', p.exit.known)
          b.className = 'exitStep'
          b.title = '공이 타석에서 멀어짐 ' + stamp(p.exit.ms) + ' · 경로 확인 ' + stamp(p.exit.known)
          pitch.append(b)
        }
        if (p.baseCall) {
          const r = p.baseCall
          const b = evidenceButton(r.label, r.known, null, null, inspect, r.id)
          b.className = 'exitStep'
          b.title = stamp(r.ms) + ' · 판정 미확정 · 성적 합산 제외'
          pitch.append(b)
        }
        if (p.returnFlight) {
          const r = p.returnFlight
          const b = evidenceButton('홈 송구 후보 · ' + r.samples + '점', r.known, null, null, inspect, r.id)
          b.className = 'exitStep'
          b.title = stamp(r.ms) + ' · 투구 뒤 포수 쪽에서 나온 공' + (r.gap ? ' · 화면 밖 구간 미표시' : '')
          pitch.append(b)
        }
        if (p.countEvidence) {
          const r = p.countEvidence
          if (r.original) {
            const initial = evidenceButton(
              '처음 ' + r.original.after.slice(0, 2).join('–'),
              r.original.known,
              null,
              null,
              inspect,
              p.pitchId
            )
            initial.dataset.basis = 'estimate'
            pitch.append(initial)
          }
          const label =
            '→ ' +
            r.after.slice(0, 2).join('–') +
            ' · ' +
            (r.foul ? '파울 후보' : countLabel(r)) +
            (r.original ? ' · 정정' : r.later ? ' · 재확인' : '')
          const b = evidenceButton(label, r.known, null, null, inspect, p.pitchId)
          b.title = countDescription(r) + ' · ' + stamp(r.known)
          b.className = 'countLink'
          pitch.append(b)
          if (r.reverted) {
            const b = evidenceButton(reversalDescription(r), r.reverted.known, null, null, inspect, p.pitchId)
            b.dataset.basis = 'estimate'
            pitch.append(b)
          }
        }
        if (p.linked != null) pitch.append(link('자막 연결', p.linked))
        if (p.conflict) pitch.append(element('small', '판독 충돌'))
        for (const f of p.field ?? []) {
          const cues = [
            ...f.runners.map((n) => bag(n) + ' 접근 추정'),
            ...(f.firstExit ? ['1루 옆에서 계속 달림'] : []),
            ...(f.nearby ? ['다른 선수도 포착'] : []),
            ...f.throws.map((n) => bag(n) + ' 방향 공'),
            ...(f.attack || f.defense
              ? [[f.attack && '공격', f.defense && '수비'].filter(Boolean).join('·') + ' 유니폼 추정']
              : []),
            ...(f.pan ? ['화면 이동 중 공'] : [])
          ]
          if (cues.length) pitch.append(link([...new Set(cues)].join(' · '), f.known))
        }
        part.append(pitch)
      }
      body.append(part)
    }
    root.append(body)
  }
  container.append(root)
}

function movementTable(container, data, game, side, follow, select) {
  battingEvidenceTable(container, data, game, side)
  estimateTable(container, data, game, side, select)
  const rows = observedPlayers(game, side)
  if (!rows.length) return
  statTable(
    container,
    data.teams[side] + ' · 이름이 보인 투구',
    [
      '역할',
      '이름',
      '등번호',
      '포착 투구',
      '그중 자막 재연결',
      '공 추적',
      '스윙',
      '번트 자세',
      '타구 후보',
      '타자 주루 추정'
    ],
    rows.map((p) => {
      const name = follow ? element('button', p.name) : p.name
      if (follow) {
        name.className = 'jump'
        name.title = (p.role === 'pitcher' ? '등판' : '타석') + ' 관련 수집 단계 재생'
        name.onclick = () => follow(playerFilter(side, p, p.role === 'pitcher'))
      }
      return [
        p.role === 'pitcher' ? '투수' : p.slot ? p.slot + '번 타자' : '타자',
        name,
        p.no ? '#' + p.no : null,
        p.pitches,
        p.linked ?? 0,
        p.balls,
        p.swings,
        p.bunts,
        p.contact,
        p.departures
      ]
    })
  )
  const note = element(
    'p',
    '재연결은 늦게 나온 자막이나 앞뒤 이름, 연속 카운트와 후속 요약을 대조한 경우입니다. 투수 행의 타격 동작은 상대 타자의 기록입니다. 번트 자세와 타자 주루만으로 희생번트나 출루를 판정하지 않습니다.'
  )
  note.className = 'hint'
  container.append(note)
}

function videoBoxView(container, data, { box, reviews }, inspect, side, expand = false) {
  if (!box) return
  const evidenceByStart = new Map(reviews.filter((r) => r.side === side).map((r) => [r.start, r]))
  const { batters, pitchers } = box[side]
  if (!batters.length && !pitchers.length) return
  const n = batters.reduce((s, p) => s + p.turns.length, 0)
  const count = (k) => batters.reduce((s, p) => s + p[k], 0)
  const root = element('details')
  root.className = 'videoBox'
  root.open = expand
  const title = element('summary', data.teams[side] + ' · 영상으로 추정한 선수 성적')
  if (n)
    title.append(
      element(
        'small',
        '이름 확인 ' +
          n +
          '타석 · 자막 ' +
          count('captions') +
          ' · 동작과 전후 변화 ' +
          count('estimates') +
          ' · 미확인 ' +
          count('unknown')
      )
    )
  const note = element(
    'p',
    '직접 기록이나 참고 기록을 더하지 않은 중계 판독값입니다. 굵은 테두리는 결과 자막과 이전 타석 요약, 점선은 영상 추정입니다. 안타 수에 홈런을 포함합니다. 안타·득점·타점 후보는 별도로 셉니다. 0은 해당 근거를 찾지 못했다는 뜻입니다.'
  )
  note.className = 'hint'
  if (evidenceByStart.size)
    note.append(
      ' 미확인 타석 중 ' +
        evidenceByStart.size +
        '건은 버튼을 눌러 관찰한 동작을 볼 수 있습니다. 성적에는 반영하지 않습니다.'
    )
  root.append(title, note)
  const name = (p) => p.name + (p.no ? ' #' + p.no : '')
  function badge(r) {
    const text = r.code
      ? r.code === 'REACH'
        ? '출루'
        : r.code === 'OUT'
          ? '아웃'
          : outcomes[r.code]
      : r.basis === 'unknown'
        ? '미확인'
        : r.state?.outs
          ? r.state.runs
            ? '아웃·득점'
            : '주자 이동'
          : r.state?.to === 2
            ? '2루 도달'
            : r.state?.to === 4
              ? '3루 도달'
              : '확인 필요'
    const review = r.basis === 'unknown' && evidenceByStart.get(r.start)
    const b = evidenceButton(
      r.inning + '회 ' + text + (review ? ' · ' + review.label : ''),
      r.known ?? review?.known,
      null,
      null,
      inspect,
      r.pitchId ?? review?.actionId
    )
    b.dataset.source = r.basis
    b.title = [
      r.batter,
      r.pitcher,
      r.basis === 'motion'
        ? r.reason
        : r.basis === 'recap'
          ? '이후 자막만 확인'
          : r.basis === 'caption'
            ? '투구와 자막 일치'
            : '결과 미확인',
      r.known != null && stamp(r.known),
      review && review.detail,
      review && '관찰 ' + stamp(review.at) + ' · 확인 ' + stamp(review.known)
    ]
      .filter(Boolean)
      .join(' · ')
    return b
  }
  const evidence = (p) => {
    const boxList = element('div')
    boxList.className = 'videoOutcomes'
    for (const i of p.turns) boxList.append(badge(box.rows[i]))
    return boxList
  }
  const candidates = (p) => {
    if (!p.hitCandidates) return '–'
    const links = element('div')
    for (const i of p.turns) {
      const r = box.rows[i].hitCheck
      if (!r) continue
      const b = evidenceButton(
        r.inning + '회 · ' + r.base + '루 도달',
        r.known,
        null,
        null,
        inspect,
        r.pitchId
      )
      b.dataset.source = 'check'
      b.title = hitCandidateText(r) + ' · ' + stamp(r.known)
      links.append(b)
    }
    return links
  }
  const runs = (p) => {
    if (!p.scoring) return '–'
    const links = element('div')
    for (const r of p.scoring) {
      const b = evidenceButton(r.inning + '회', r.known, null, null, inspect, r.pitchId)
      b.dataset.source = 'run'
      b.title = '득점 후보 · ' + stamp(r.at) + ' · 근거 수집 ' + stamp(r.known)
      links.append(b)
    }
    return links
  }
  const drives = (p) => {
    if (!p.rbiCandidates) return '–'
    const links = element('div')
    for (const index of p.turns) {
      const r = box.rows[index].rbiCheck
      if (!r) continue
      const b = evidenceButton(r.inning + '회 ' + r.runs + '점', r.known, null, null, inspect, r.pitchId)
      b.dataset.source = 'drive'
      b.title = rbiCandidateText(r) + ' · ' + stamp(r.known)
      links.append(b)
    }
    if (links.children.length > 1) links.prepend(element('strong', '합계 ' + p.rbiCandidates + '점 '))
    return links
  }
  statTable(
    root,
    '타자 · 타석별 근거',
    [
      '타순',
      '선수',
      '포착 타석',
      '안타',
      '홈런',
      '볼넷',
      '삼진',
      '안타 후보',
      '득점 후보',
      '타점 후보',
      '결과와 근거 시각'
    ],
    batters.map((p) => [
      p.slot,
      name(p),
      p.turns.length,
      p.hits,
      p.hr,
      p.walks,
      p.so,
      candidates(p),
      runs(p),
      drives(p),
      evidence(p)
    ])
  )
  if (batters.some((p) => p.rbiCandidates)) {
    const info = element(
      'p',
      '타점 후보는 아웃이 늘지 않은 득점 장면에서 홈런, 밀어내기, 안타 자막이나 안타 후보와 연결한 점수입니다. 실책이나 추가 진루로 달라질 수 있어 성적에 합산하지 않습니다.'
    )
    info.className = 'hint'
    root.append(info)
  }
  if (count('hitCandidates')) {
    const caution = element(
      'p',
      '안타 후보는 교대 표의 남은 안타 수가 아웃 없이 출루한 타자 수와 같고 수비 실책이 없을 때 표시합니다. 추가 진루나 다른 주자의 아웃으로 달라질 수 있습니다. 2루 도달만으로 2루타를 판정하지 않습니다.'
    )
    caution.className = 'hint'
    root.append(caution)
  }
  if (pitchers.length) {
    const info = element(
      'p',
      '이름과 타석 결과가 연결된 마지막 투구 기준입니다. 타석 도중 교체가 있으면 공식 기록에서 투수 책임이 달라질 수 있습니다.'
    )
    info.className = 'hint'
    root.append(info)
    statTable(
      root,
      '투수 · 마지막 투구가 보인 타석',
      ['투수', '연결 타석', '피안타', '피홈런', '볼넷', '탈삼진', '피안타 후보', '결과와 근거 시각'],
      pitchers.map((p) => [name(p), p.turns.length, p.hits, p.hr, p.walks, p.so, candidates(p), evidence(p)])
    )
  }
  container.append(root)
}

function scoringEvidence(container, game, inspect, side) {
  const rows = game.runPaths.filter((r) => !side || r.side === side)
  if (!rows.length) return
  const wrap = element('section')
  wrap.className = 'plateLedger runPaths'
  const list = rows.flatMap((r) =>
    r.scored.map((s) => {
      const source = evidenceButton(stamp(r.known), r.known, null, null, inspect, r.pitchId)
      const origin =
        s?.pitchId && s.pitchId !== r.pitchId
          ? evidenceButton('출루 장면', r.known, null, null, inspect, s.pitchId)
          : null
      if (origin) origin.title = runnerName(s) + ' 출루 추정 · ' + stamp(s.origin)
      const person = element('div', runnerName(s))
      if (origin) person.append(' ', origin)
      if (r.jersey) {
        const mark = evidenceButton(
          '등번호 ' + stamp(r.jersey.best),
          r.jersey.known,
          null,
          null,
          inspect,
          r.jersey.actionId
        )
        mark.title = '이동 선수 #' + r.jersey.no + ' · ' + r.jersey.frames + '프레임 · 재방송 가능'
        person.append(' ', mark)
      }
      return [
        r.inning + (r.side === 'away' ? '회초' : '회말'),
        r.score.join('–'),
        person,
        runnerRoute(s) + (r.jersey ? ' 추정' : ''),
        r.batter,
        traceCause(r),
        evidenceButton(stamp(r.at), r.at, null, null, inspect),
        source
      ]
    })
  )
  statTable(
    wrap,
    '영상에서 찾은 득점자 후보',
    ['공격', '점수', '주자 후보', '베이스 표시 순서', '타석', '득점 상황', '점수 확인', '근거 수집'],
    list
  )
  const help = element(
    'p',
    '출루 순서와 베이스 표시로 추정했습니다. 화면 전환 사이의 이동과 대주자 교체는 확인할 수 없어 득점·타점으로 집계하지 않습니다. 근거 수집을 누르면 해당 장면을 확인할 수 있습니다.' +
      (rows.some((r) => r.jersey)
        ? ' 끝내기 전 등번호는 재방송에 나온 직전 타자일 수 있습니다. 홈 도착은 종료표로 추정했습니다.'
        : '')
  )
  help.className = 'hint'
  wrap.append(help)
  container.append(wrap)
}

function lossEvidence(container, vision, losses, inspect) {
  if (!losses) return
  const panel = element('details')
  panel.className = 'plateLedger'
  panel.append(
    element('summary', '프레임 누락 ' + losses.intervals + '구간 · 투구 근처 ' + losses.affected + '구')
  )
  const note = element(
    'p',
    '영상 전달 중 ' +
      losses.delivery +
      '장, 분석 대기 초과 ' +
      losses.queue +
      '장입니다. 투구 전 0.25초부터 투구 후 0.5초까지 겹친 구간에 투구 링크를 표시합니다. 프레임 누락만으로 투구를 놓쳤다고 판단할 수는 없습니다.'
  )
  note.className = 'hint'
  panel.append(note)
  const matches = new Map()
  for (const row of losses.nearby) {
    if (!matches.has(row.index)) matches.set(row.index, [])
    matches.get(row.index).push(row)
  }
  for (const [i, r] of vision.losses.entries()) {
    const row = element('p')
    const when = stamp(r.start) + (r.start === r.ms ? '' : ' ~ ' + stamp(r.ms))
    row.append(evidenceButton(when, r.ms, null, null, inspect), element('span', lossText(r)))
    for (const p of matches.get(i) ?? [])
      row.append(evidenceButton('투구 ' + stamp(p.pitchMs), p.known, null, null, inspect, p.pitchId))
    panel.append(row)
  }
  container.append(panel)
}

function tallyEvidence(container, data, game, inspect, side) {
  const rows = game.tallies.filter((r) => !side || side === r.side)
  if (!rows.length) return
  const list = tallySummary(rows)
  const panel = element('details')
  panel.className = 'plateLedger'
  const sum = (k) => list.reduce((total, s) => total + s[k], 0)
  panel.append(
    element(
      'summary',
      '투구 수 대조 · ' +
        list.length +
        '명 · 증가량 일치 ' +
        sum('matched') +
        '구간 · 검토 ' +
        sum('checks') +
        '구간'
    )
  )
  const hint = element(
    'p',
    '마지막으로 읽은 투구 수는 교체 직전이나 마지막 투구를 반영하지 못할 수 있습니다. 같은 이닝과 투수의 자막 증가량을 영상에서 확인한 투구 수와 대조합니다. 자막이 늦게 바뀌거나 공백이 있을 수 있어 투구를 자동으로 추가하지 않습니다.'
  )
  hint.className = 'hint'
  panel.append(hint)
  for (const entry of list) {
    const group = element('details')
    const label = [!side && data.teams[entry.side], entry.pitcher, entry.pitcherNo && '#' + entry.pitcherNo]
      .filter(Boolean)
      .join(' ')
    group.append(
      element(
        'summary',
        label +
          ' · 마지막 자막 ' +
          entry.latest +
          '구 · 일치 구간에서 ' +
          entry.agreed +
          '구 확인 · 검토 ' +
          entry.checks +
          '구간'
      )
    )
    for (const r of entry.intervals) {
      const when = stamp(r.known) + ' · ' + r.inning + (r.side === 'home' ? '회초' : '회말')
      const value = (r.from == null ? '' : r.from + ' → ') + r.value + '구'
      const count = r.pitchIds
        ? '영상 ' + r.pitchIds.length + '구' + (r.unattributed ? ' · 신원 확인 ' + r.unattributed + '구' : '')
        : ''
      const row = element('p')
      const evidence = r.pitchIds?.length === 1 ? r.pitchIds[0] : undefined
      row.append(
        element('span', when),
        evidenceButton(value, r.known, null, null, inspect, evidence),
        element('span', [count, tallyStatus[r.status]].filter(Boolean).join(' · '))
      )
      group.append(row)
    }
    panel.append(group)
  }
  container.append(panel)
}

function zoneEvidence(container, game, inspect, track = false) {
  const marks = track ? game.lastBalls : game.zoneMarks
  if (!marks.length) return
  const panel = element('details')
  panel.className = 'plateLedger zoneEvidence'
  panel.append(
    element('summary', (track ? '화면 속 존과 마지막 공 위치 ' : '중계 투구 위치 ') + marks.length + '구')
  )
  const chart = element('div')
  chart.className = 'pitchZone'
  drawZone(chart, marks, '영상에서 확인한 ' + marks.length + '구')
  panel.append(chart)
  const help = element(
    'p',
    track
      ? '투구 전이나 공이 날아가는 동안 같은 화면에서 두 번 이상 확인한 존에 공이 마지막으로 보인 지점을 표시합니다. 홈플레이트 통과 위치와 다를 수 있습니다.'
      : marks.some((r) => r.source === 'plate')
        ? '같은 투구의 중계 표식을 여러 장면에서 대조했습니다. 위치를 누르면 중계 표시와 마지막으로 보인 공의 위치를 함께 볼 수 있습니다.'
        : '화면 오른쪽 아래 격자에 두 번 이상 보인 새 표식입니다. 위치를 누르면 당시 격자와 투구 궤적을 볼 수 있습니다.'
  )
  help.className = 'hint'
  panel.append(help)
  statTable(
    panel,
    track ? '투구별 마지막 공 위치' : '투구별 표식',
    ['투구', track ? '마지막 관측' : '표식 관측', '수집 시각', '화면 기준 위치'],
    marks.map((r) => [
      stamp(r.ms),
      stamp(r.at),
      stamp(r.known),
      evidenceButton(zoneCaption(r), r.known, null, null, inspect, r.pitchId)
    ])
  )
  container.append(panel)
}

function zoneCallEvidence(container, data, game, inspect) {
  const list = game.zoneCalls
  if (!list.length) return
  const pitches = new Map(game.groups.flatMap((g) => g.pitches.map((p) => [p.id, p])))
  const pitcherOf = (r) => {
    const p = pitches.get(r.pitchId)
    const id = p?.linked ?? p?.identity
    return { side: id?.side && opposite(id.side), pitcher: id?.pitcher, pitcherNo: id?.pitcherNo }
  }
  const panel = element('details')
  panel.className = 'plateLedger zoneCalls'
  const compared = list.filter((r) => ['same', 'differs'].includes(r.agreement))
  panel.append(
    element(
      'summary',
      '스트라이크 존 ' +
        list.length +
        '구' +
        Object.entries(zoneLabels)
          .map(([k, label]) => ' · ' + label + ' ' + list.filter((r) => r.verdict === k).length)
          .join('') +
        (compared.length
          ? ' · 카운트와 일치 ' +
            compared.filter((r) => r.agreement === 'same').length +
            '/' +
            compared.length
          : '')
    )
  )
  const help = element(
    'p',
    '중계가 화면에 그린 존을 기준으로 공이 조금이라도 걸치면 존 안으로 봅니다. 측정 오차 안이면 경계로 남깁니다. 카운트 대조는 타자가 지켜본 공만 비교합니다. 이 위치로 볼카운트나 성적을 바꾸지 않습니다.'
  )
  help.className = 'hint'
  panel.append(help)
  statTable(
    panel,
    '투수별 존 분포',
    ['투수 팀', '투수', '존 안', '경계', '존 밖', '카운트 일치', '불일치'],
    zoneSummary(list, pitcherOf).map((t) => [
      t.side ? data.teams[t.side] : '미확인',
      [t.pitcher || '미확인', t.pitcherNo && '#' + t.pitcherNo].filter(Boolean).join(' '),
      t.in,
      t.edge,
      t.out,
      t.same,
      t.differs
    ])
  )
  const differs = list.filter((r) => r.agreement === 'differs')
  if (differs.length)
    statTable(
      panel,
      '화면 위치와 카운트가 다른 공',
      ['투구', '투수', '화면 위치', '카운트', '근거'],
      differs.map((r) => {
        const { pitcher } = pitcherOf(r)
        return [
          stamp(r.ms),
          pitcher || '미확인',
          zoneLabels[r.verdict],
          r.call === 'ball' ? '볼' : '스트라이크',
          evidenceButton(agreementLabels[r.agreement], r.callKnown, null, null, inspect, r.pitchId)
        ]
      })
    )
  container.append(panel)
}

function finishEvidence(container, game, inspect, side) {
  const list = game.finishes.filter((r) => !side || r.side === side)
  if (!list.length) return
  const panel = element('section')
  panel.className = 'plateLedger finishEvidence'
  panel.append(
    element('h4', '전환 뒤 마무리 자세와 구속 자막 · ' + list.length + '건'),
    element(
      'p',
      '화면이 돌아왔을 때 투수와 타자, 포수의 자세만 확인했습니다. 아래 시각은 첫 관찰 시점입니다. 공의 궤적과 투구 시각이 없어 투구 수와 선수 성적에 더하지 않습니다.'
    )
  )
  for (const r of list) {
    const line = element('p')
    line.append(
      evidenceButton('자세 ' + stamp(r.ms), r.confirmed, null, null, inspect, r.id),
      element('span', finishText(r)),
      evidenceButton('구속 ' + stamp(r.known), r.known, null, null, inspect, r.id)
    )
    if (r.tally) line.append(evidenceButton(recoveryTally(r.tally), r.tally.known, null, null, inspect, r.id))
    panel.append(line)
  }
  container.append(panel)
}
function speedEvidence(container, data, game, inspect, side) {
  const list = game.speeds.filter((r) => !side || r.side === side)
  if (!list.length) return
  const panel = element('details')
  panel.className = 'plateLedger speedEvidence'
  panel.append(
    element(
      'summary',
      '투구와 연결한 구속 ' + list.length + '구 · 구종 ' + list.filter((r) => r.pitchType).length + '구'
    )
  )
  const help = element(
    'p',
    '중계가 표시한 값입니다. 추적한 투구와 자막이 연결된 공만 평균과 최고 구속에 포함합니다. 각 구속을 누르면 판독한 시점과 투구 궤적을 볼 수 있습니다.'
  )
  help.className = 'hint'
  panel.append(help)
  for (const entry of speedSummary(list)) {
    const section = element('details')
    const label = [!side && data.teams[entry.side], entry.name || '투수 미확인', entry.no && '#' + entry.no]
      .filter(Boolean)
      .join(' ')
    section.append(
      element(
        'summary',
        label +
          ' · ' +
          entry.pitches.length +
          '구' +
          (entry.name ? ' · 평균 ' + entry.average.toFixed(1) + ' / 최고 ' + entry.max + ' km/h' : '')
      )
    )
    const types = Object.entries(entry.types)
      .map(([key, count]) => pitchNames[key] + ' ' + count + '구')
      .join(' · ')
    if (types) section.append(element('p', types))
    for (const item of entry.pitches) {
      const row = element('p')
      const title = stamp(item.ms) + ' · ' + item.inning + (item.side === 'home' ? '회초' : '회말')
      const link = evidenceButton(speedText(item), item.known, null, null, inspect, item.pitchId)
      link.title = '투구 ' + stamp(item.ms) + ' · 자막 ' + stamp(item.at) + ' · 수집 ' + stamp(item.known)
      row.append(
        element('span', title),
        link,
        element(
          'span',
          [pitchNames[item.pitchType], item.batter && '상대 ' + item.batter].filter(Boolean).join(' · ')
        )
      )
      section.append(row)
    }
    panel.append(section)
  }
  container.append(panel)
}

function jerseyEvidence(container, data, game, inspect, side) {
  const freeBases = game.freeBases.filter((r) => !side || r.side === side)
  if (freeBases.length) {
    const panel = element('section')
    panel.className = 'plateLedger freeBaseEvidence'
    panel.append(element('h4', '투구 미관측 · 1루 점유 추가 ' + freeBases.length + '건'))
    panel.append(
      element(
        'p',
        '주자 표시가 바뀔 때 움직인 선수가 보입니다. 고의사구 등 출루 사유와 주자는 확인 전까지 성적에 반영하지 않습니다.'
      )
    )
    for (const r of freeBases) {
      const line = element('p')
      line.append(
        element('span', (side ? '' : data.teams[r.side] + ' · ') + freeBaseText(r)),
        evidenceButton('선수 이동 ' + stamp(r.ms), r.known, null, null, inspect, r.runId),
        evidenceButton('1루 점유 ' + stamp(r.at), r.at, null, null, inspect),
        evidenceButton('다음 타자 ' + stamp(r.known), r.known, null, null, inspect)
      )
      panel.append(line)
    }
    container.append(panel)
  }
  const departures = game.departures.filter((r) => !side || r.side === side)
  if (departures.length) {
    const panel = element('section')
    panel.className = 'plateLedger departureEvidence'
    panel.append(element('h4', '중계 복귀 뒤 바뀐 타자 · ' + departures.length + '건'))
    panel.append(
      element(
        'p',
        '타순과 등번호, 다음 투구에서 타자와 투수가 입은 유니폼을 대조했습니다. 영상에 없는 타석 결과는 성적에 더하지 않습니다.'
      )
    )
    for (const r of departures) {
      const line = element('p')
      line.append(
        element('span', (side ? '' : data.teams[r.side] + ' · ') + departureText(r)),
        evidenceButton('등번호 #' + r.no, r.known, null, null, inspect, r.jersey.actionId),
        evidenceButton('아웃 증가 ' + stamp(r.outAt), r.outAt, null, null, inspect),
        evidenceButton('다음 이름 ' + stamp(r.at), r.at, null, null, inspect),
        evidenceButton('유니폼 대조 ' + stamp(r.ms), r.known, null, null, inspect, r.pitchId)
      )
      panel.append(line)
    }
    container.append(panel)
  }
  const gaps = game.gapTurns.filter((g) => !side || g.side === side)
  if (gaps.length) {
    const panel = element('section')
    panel.className = 'plateLedger gapEvidence'
    panel.append(element('h4', '이름 자막이 없는 타석 후보 · ' + gaps.length + '건'))
    panel.append(
      element(
        'p',
        '이전 타석의 이름과 등번호, 다음 타순, 타격 뒤 공수 교대를 대조했습니다. 타자와 결과를 확인하기 전에는 성적에 더하지 않습니다.'
      )
    )
    for (const g of gaps) {
      const line = element('p')
      line.append(
        element('span', (side ? '' : data.teams[g.side] + ' · ') + gapDescription(g)),
        evidenceButton('앞선 이름 ' + stamp(g.earlier), g.earlier, null, null, inspect),
        evidenceButton('등번호 #' + g.no, g.known, null, null, inspect, g.numberId),
        evidenceButton('마지막 투구 ' + stamp(g.ms), g.known, null, null, inspect, g.pitchId),
        evidenceButton('공수 교대 ' + stamp(g.known), g.known, null, null, inspect)
      )
      for (const arm of g.pitcherNumbers ?? [])
        line.append(
          evidenceButton(
            '투수 #' + arm.no + ' · ' + arm.frames + '프레임',
            arm.known,
            null,
            null,
            inspect,
            arm.pitchId
          )
        )
      const before = g.previousReturn
      if (before) {
        line.append(
          evidenceButton('직전 타자 투구 ' + stamp(g.previous), g.known, null, null, inspect, before.pitchId),
          evidenceButton('홈 송구 후보 · ' + before.samples + '점', g.known, null, null, inspect, before.id)
        )
        if (inspect)
          line.append(evidenceButton(g.previousBatter + ' 타석 검토', g.known, null, g.previous, inspect))
      }
      if (inspect) line.append(evidenceButton('타석 검토', g.known, null, g.ms, inspect))
      panel.append(line)
    }
    container.append(panel)
  }
  for (const records of [game.jerseys, game.batterJerseys]) {
    const items = records.filter((r) => !side || r.side === side)
    if (items.length) showJerseyGroup(container, data, items, inspect, side)
  }
}

function battingInterruptions(container, data, game, inspect, side) {
  for (const r of game.orderGaps) {
    if (side && side !== r.side) continue
    const box = element('section')
    box.className = 'closingEvidence orderGap'
    box.append(
      element('b', data.teams[r.side] + ' · 타순 공백'),
      element('p', orderGapText(r)),
      element(
        'p',
        '공백 전후로 읽은 타순과 점수입니다. 화면에 없던 타석 수와 득점 경위는 확정할 수 없어 선수 성적에 더하지 않았습니다.'
      )
    )
    const links = element('div')
    links.append(
      evidenceButton(
        '앞선 ' + r.before.slot + '번' + (r.before.jersey ? ' 후보' : ''),
        r.before.known ?? r.before.at,
        null,
        null,
        inspect,
        r.before.jersey ? r.before.pitchId : undefined
      ),
      evidenceButton('공백 시작 ' + stamp(r.at), r.at, null, null, inspect),
      evidenceButton('점수 재확인 ' + stamp(r.readAt), r.readAt, null, null, inspect),
      evidenceButton('타순 확인 ' + stamp(r.known), r.known, null, null, inspect)
    )
    box.append(links)
    container.append(box)
  }
}

function showJerseyGroup(container, data, items, inspect, side) {
  const batter = items[0]?.role === 'batter'
  const role = batter ? '타자' : '투수'
  if (!items.length) return
  const counts = { agree: 0, conflict: 0, candidate: 0 }
  const groups = new Map()
  for (const r of items) {
    counts[r.status]++
    const key = [r.side, r.no, r.status, r.caption, r.captionNo].join('|')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  }
  const panel = element('details')
  panel.className = 'plateLedger jerseyEvidence'
  panel.dataset.role = batter ? 'batter' : 'pitcher'
  const title =
    (side ? data.teams[side] + ' · ' : '') +
    role +
    ' 등번호 대조 · 자막 일치 ' +
    counts.agree +
    '구 · 후보 ' +
    counts.candidate +
    '구 · 불일치 ' +
    counts.conflict +
    '구'
  panel.append(element('summary', title))
  const help = element(
    'p',
    role +
      '의 등에서 두 자리 번호가 여러 프레임에 보인 경우입니다. 주름이나 가림 때문에 숫자를 잘못 읽을 수 있습니다. 이름과 성적은 바뀌지 않습니다. 시각을 누르면 해당 번호를 확인한 수집 단계로 이동합니다.'
  )
  help.className = 'hint'
  panel.append(help)
  for (const rows of [...groups.values()].sort(
    (a, b) => Number(b[0].status === 'conflict') - Number(a[0].status === 'conflict')
  )) {
    const r = rows[0]
    const line = element('p')
    const detail =
      r.status === 'agree'
        ? '이름 자막과 일치'
        : r.status === 'conflict'
          ? '불일치 · 자막 ' + r.caption + (r.captionNo ? ' #' + r.captionNo : '')
          : batter
            ? '앞선 타순과 맞는 후보 · 이름 자막 없음'
            : '명단 후보 · 이름 미확인'
    line.append(
      element(
        'b',
        (side ? '' : data.teams[r.side] + ' · ') +
          (batter && r.status === 'conflict' ? '판독' : r.name) +
          ' #' +
          r.no
      ),
      element('span', detail + ' · ' + rows.length + '구')
    )
    for (const item of rows) {
      const link = evidenceButton(stamp(item.best), item.known, null, null, inspect, item.pitchId)
      link.title = jerseyLabel(item) + ' · 관찰 ' + stamp(item.best) + ' · 확인 ' + stamp(item.known)
      line.append(link)
    }
    panel.append(line)
  }
  container.append(panel)
}

// Public pitch data lacks columns that a full scorebook has.
const missingValues = ({ batters, pitchers }) =>
  batters.some((p) => !p.no || p.rbi == null || p.runs == null) ||
  pitchers.some((p) => !p.no || p.runs == null || p.er == null)
const dashNote =
  '–는 원자료에 없거나 하나로 정할 수 없는 값입니다. 등번호, 투수의 결과·실점·자책과 일부 타점·득점이 해당합니다.'

export function showPlayers(data, side, select, follow, inspect) {
  const ref = data.game,
    team = (ref ?? data.teams)[side]
  const game = ref ? null : deriveGame(data)
  put(
    'playersHint',
    ref
      ? missingValues(data)
        ? dashNote + ' 교체 선수도 포함합니다.'
        : '타순과 등번호는 경기 기록을 따릅니다. 교체 선수도 포함합니다.'
      : (game.auto.length ? '결과 자막에서 연결한 잠정 성적을 별도로 표시합니다. ' : '') +
          '이름을 누르면 연결된 투구가 열립니다. 미확인 타점·득점과 판정 대기 중인 타율은 비워 둡니다. 주자 진루는 타석 수에 더하지 않습니다.'
  )
  get('playerTables').replaceChildren()
  if (game) {
    battingInterruptions(get('playerTables'), data, game, inspect, side)
    videoBoxView(
      get('playerTables'),
      data,
      broadcastProjection(data, game),
      inspect,
      side,
      !game.plays.length
    )
  }
  if (
    !teamTables(get('playerTables'), data, side, true, game, select) &&
    !game?.auto.length &&
    !game?.turns.length
  ) {
    put(
      'playersHint',
      team + '의 선수 기록이 없습니다. 현재 영상의 ‘타석 기록’에서 타자와 결과를 입력하면 이곳에 집계됩니다.'
    )
  }
  if (game?.auto.length) teamTables(get('playerTables'), data, side, false, game, select, true)
  if (game) {
    plateLedger(get('playerTables'), data, game, side, inspect)
    jerseyEvidence(get('playerTables'), data, game, inspect, side)
    speedEvidence(get('playerTables'), data, game, inspect, side)
    finishEvidence(get('playerTables'), game, inspect, side)
    tallyEvidence(get('playerTables'), data, game, inspect, side)
    scoringEvidence(get('playerTables'), game, inspect, side)
    playerCheckTables(get('playerTables'), data, game, side)
    movementTable(get('playerTables'), data, game, side, follow, inspect)
    personnelTable(
      get('playerTables'),
      data,
      game.personnel.filter((p) => p.side === side)
    )
  }
}

function bookLabel(comparison) {
  const { series, date } = comparison.game
  return [
    typeof series === 'string' ? series.slice(0, 35) : '',
    typeof date === 'string' ? date.slice(0, 16) : '',
    '참고 기록'
  ]
    .filter(Boolean)
    .join(' · ')
}

function playerCheckTables(container, data, game, side) {
  const rows = playerCheck(data, game, side)
  if (!rows) return
  const comparison = data.analysis.comparison
  const team = comparison.game[side]
  const title = team + ' · ' + bookLabel(comparison)
  const hasTallies = rows.pitchers.some((r) => r.lastTally != null)
  const name = ({ book }) => book.bookName ?? book.name
  const no = ({ book }) => '#' + (book.bookNo ?? book.no)
  const pair = (row, key) => {
    const count = row.recorded?.[key]
    const left = count == null ? (key === 'hits' && row.recorded?.pendingHits ? '보류' : '–') : count
    return left + ' / ' + row.book[key]
  }
  const note = element(
    'p',
    '왼쪽은 영상에서 기록한 수치' +
      (game.auto.length ? '와 자막 잠정치의 합' : '') +
      ', 오른쪽은 ' +
      bookLabel(comparison) +
      '입니다. 영상에서 확인하지 못한 수치는 –로 남깁니다. 포착 투구는 투수 이름을 연결한 후보 수입니다.' +
      (hasTallies
        ? ' 마지막 자막은 투구 전 누계일 수 있어 기록지의 최종 투구 수와 차이가 날 수 있습니다.'
        : '')
  )
  note.className = 'hint'
  container.append(note)
  statTable(
    container,
    title + ' · 타자',
    ['타순', '등번호', '이름', '타수', '안타', '홈런', '타점', '4사구', '삼진', '기록지 득점'],
    rows.batters.map((r) => [
      r.book.slot,
      no(r),
      name(r),
      ...['ab', 'hits', 'hr', 'rbi', 'bbh', 'so'].map((k) => pair(r, k)),
      r.book.runs
    ])
  )
  statTable(
    container,
    title + ' · 투수',
    [
      '등번호',
      '이름',
      '기록지 승패',
      '포착 / 투구',
      ...(hasTallies ? ['마지막 자막'] : []),
      '상대 타자',
      '피안타',
      '4사구',
      '탈삼진',
      '기록지 이닝',
      '실점',
      '자책'
    ],
    rows.pitchers.map((r) => [
      no(r),
      name(r),
      r.book.result,
      r.observed + ' / ' + r.book.pitches,
      ...(hasTallies ? [r.lastTally != null ? r.lastTally + '구' : null] : []),
      ...['bf', 'hits', 'bbh', 'so'].map((k) => pair(r, k)),
      Math.floor(r.book.outs / 3) + '.' + (r.book.outs % 3),
      r.book.runs,
      r.book.er
    ])
  )
  const aliases = [...rows.batters, ...rows.pitchers].filter((r) => r.book.bookNo || r.book.bookName)
  if (aliases.length) {
    const line = element(
      'p',
      '영상 표기 → 기록지 표기 · ' +
        aliases.map((r) => r.book.name + ' #' + r.book.no + ' → ' + name(r) + ' ' + no(r)).join(' · ')
    )
    line.className = 'hint'
    container.append(line)
  }
}

function bookNotes(container, game) {
  if (!Array.isArray(game?.notes)) return
  for (const note of game.notes) {
    if (typeof note !== 'string') continue
    const p = element('p', note)
    p.className = 'hint'
    container.append(p)
  }
}

export function showBookReview(container, d, game, select) {
  const comparison = d.analysis?.comparison
  const check = compareBook(comparison, game)
  if (!check) return
  const label = bookLabel(comparison)
  const summary = element(
    'p',
    label + ' · ' + comparison.game.away + ' ' + comparison.game.score.join('–') + ' ' + comparison.game.home
  )
  summary.className = 'scoreline'
  container.append(summary)
  bookNotes(container, comparison.game)
  const counts = Object.keys(decisionLabels)
    .filter((k) => check.totals[k])
    .map((k) => decisionLabels[k] + ' ' + check.totals[k] + '타석')
  const same = check.totals.same ?? 0
  const line = element(
    'p',
    check.expected +
      '타석 중 ' +
      check.compared +
      '타석 대조 · 직접 기록 ' +
      check.reviewed +
      ' · 자막 잠정 ' +
      (check.compared - check.reviewed) +
      ' · ' +
      counts.join(' · ')
  )
  container.append(line)
  if (check.hints) {
    const sums = Object.entries(check.hints)
    const n = sums.reduce((a, [, count]) => a + count, 0)
    container.append(
      element(
        'p',
        '미기록 타석 중 영상 추정 ' +
          n +
          '건 · ' +
          sums.map(([key, count]) => estimateLabels[key] + ' ' + count + '건').join(' · ') +
          '. 성적과 대조 타석 합계에서 제외했습니다.'
      )
    )
  }
  const box = comparison.box
  if (box) {
    const number = (team, key) => box.batters.filter((p) => p.team === team).reduce((n, p) => n + p[key], 0)
    const hits = [comparison.game.away, comparison.game.home].map((team) => number(team, 'hits'))
    const total = box.pitchers.reduce((n, p) => n + p.pitches, 0)
    const checked = d.analysis.pitchChecks?.marks?.filter((m) => m.kind === 'pitch').length
    const pitchers = box.pitchers
      .filter((p) => p.result)
      .map((p) => p.result + ' ' + (p.bookName ?? p.name) + ' #' + (p.bookNo ?? p.no))
    const text = element(
      'p',
      [
        '기록지 안타 ' + hits.join('–'),
        ...pitchers,
        '기록지 투구 ' + total + '구',
        checked ? '영상 기준표 ' + checked + '구' : ''
      ]
        .filter(Boolean)
        .join(' · ')
    )
    container.append(text)
  }
  const hint = element(
    'p',
    '타석 결과는 이닝·공격 팀·타순·타자명이 하나로 맞는 경우에 대조합니다. 참고 기록은 영상 성적에 자동 반영되지 않습니다.' +
      (check.other ? ' 타석 도중 주자 플레이 ' + check.other + '건은 별도입니다.' : '') +
      (check.extra.length ? ' 짝이 없는 영상 기록 ' + check.extra.length + '건입니다.' : '') +
      (d.analysis.pitchChecks?.marks?.length && box
        ? ' 화면에 없는 투구가 있어 기록지와 영상의 투구 수 차이를 검출 누락으로 계산하지 않습니다.'
        : '')
  )
  hint.className = 'hint'
  container.append(hint)
  const groups = game.groups
  const byId = new Map(groups.flatMap((g) => g.pitches.map((p) => [p.id, p.ms])))
  const times = new Set(byId.values())
  const byTime = new Map(groups.filter((g) => g.record).map((g) => [g.record.ms, g.last.ms]))
  const byTurn = new Map(game.turns.map((t) => [t.start, byId.get(turnPitches(t).lastId)]))
  function timing(r) {
    const at = r.ms ?? r.estimate?.ms ?? r.turnStart
    const ms = byTime.get(r.ms) ?? r.estimate?.ms ?? (r.turnStart != null ? byTurn.get(r.turnStart) : r.ms)
    const where = r.ms != null ? '기록' : r.estimate ? '투구' : '자막'
    if (!select || !times.has(ms)) return at != null ? where + ' ' + stamp(at) : '–'
    const b = element('button', stamp(ms))
    b.className = 'jump'
    b.title = r.turnStart != null ? '이 타자의 마지막 투구 후보 보기' : '연결한 투구 보기'
    b.onclick = () => select(ms)
    return b
  }
  const list = element('div')
  const render = (onlyDifferences) => {
    list.replaceChildren()
    const rows = check.rows.filter((r) => !onlyDifferences || r.result !== 'same' || r.rbi != null)
    statTable(
      list,
      '타석별 결과 대조',
      ['타석', '이닝', '타순', '타자', '투구·시각', '영상 결과', '근거', '참고 결과', '대조'],
      rows.map((r) => {
        const t = comparison.plateTargets[r.seq - 1]
        return [
          r.complete ? r.pa : r.pa + ' 진행 중',
          halfLabel(t),
          t.slot,
          t.batter,
          timing(r),
          outcomes[r.code] ?? r.estimate?.label,
          r.source === 'caption'
            ? '자막 잠정'
            : r.source === 'review'
              ? '직접 기록'
              : r.estimate
                ? '영상 추정 · 미반영'
                : null,
          t.outcome,
          r.estimate
            ? estimateLabels[r.estimate.result]
            : decisionLabels[r.result] + (r.rbi != null ? ' · 타점 ' + r.rbi + ' / ' + t.rbi : '')
        ]
      })
    )
  }
  if (select && same && check.rows.some((r) => r.result !== 'same' || r.rbi != null)) {
    const button = element('button', '전체 보기')
    button.className = 'small'
    let filtered = true
    button.onclick = () => {
      filtered = !filtered
      button.textContent = filtered ? '전체 보기' : '차이만 보기'
      render(filtered)
    }
    container.append(button)
    render(true)
  } else render(false)
  container.append(list)
}

function personnelTable(container, data, changes) {
  if (!changes.length) return
  statTable(
    container,
    '타자·투수 변경 관찰',
    ['새 선수 관찰', '팀', '변경 내용', '근거'],
    changes.map((p) => [
      stamp(p.ms),
      data.teams[p.side],
      changeText(p),
      p.source === 'record' ? '직접 기록' : '투구 때 자막'
    ])
  )
  const note = element(
    'p',
    '같은 타순 또는 수비 팀의 투수가 달라진 첫 관찰입니다. 교체 사유와 정확한 교체 시각은 확인이 필요합니다.'
  )
  note.className = 'hint'
  container.append(note)
}

function teamSummary(container, data, game) {
  const add = (plays, title) => {
    if (!plays.some(isAppearance)) return
    const rows = ['away', 'home']
      .filter((side) => plays.some((p) => p.side === side && isAppearance(p)))
      .map((side) => {
        const b = teamTotals(plays, side)
        return [
          data.teams[side],
          b.pa,
          b.ab,
          hitCount(b),
          b.doubles,
          b.triples,
          b.hr,
          b.walks,
          b.hitByPitch,
          b.so,
          b.namedRuns,
          b.rbi,
          b.missingPitcher,
          b.unassignedHits
        ]
      })
    statTable(
      container,
      title,
      [
        '팀',
        '타석',
        '타수',
        '안타',
        '2루타',
        '3루타',
        '홈런',
        '볼넷',
        '사구',
        '삼진',
        '득점자 기록',
        '타점',
        '상대 투수 미상',
        '미배정 안타'
      ],
      rows
    )
  }
  add(game.plays, '팀별 공격 · 직접 기록')
  if (game.auto.length) add(game.combined, '팀별 공격 · 자막 포함 잠정')
  if (game.combined.some(isAppearance)) {
    const note = element(
      'p',
      '기록한 타석만 합산합니다. 볼넷에는 고의4구를 포함합니다. 상대 투수가 확인되지 않은 타석과 그중 피안타를 배정할 수 없는 건수를 마지막 두 열에 표시합니다.'
    )
    note.className = 'hint'
    container.append(note)
  }
}

function teamTables(container, data, side, includeInnings, game, select, provisional = false) {
  const ref = data.game,
    team = (ref ?? data.teams)[side]
  const heading = team + (provisional ? ' · 자막 포함 잠정' : '')
  function playerCell(player, pitcher = false) {
    if (ref || !select) return player.name
    const found = game.groups.some((g) => {
      const p = g.record ?? g.automatic
      if (!p) return false
      return pitcher
        ? p.pitcher === player.name && p.side === opposite(side) && p.pitcherNo === player.no
        : p.side === side && p.batter === player.name && p.no === player.no
    })
    if (!found) return player.name
    const button = element('button', player.name)
    button.className = 'jump'
    button.title = '연결된 타석 보기'
    button.onclick = () => select(playerFilter(side, player, pitcher))
    return button
  }
  const stats = ref
    ? {
        batters: data.batters.filter((b) => b.team === team),
        pitchers: data.pitchers.filter((p) => p.team === team)
      }
    : playerStats(provisional ? game.combined : data.analysis.plays, side, data.analysis.lineup)
  if (includeInnings && ref && Array.isArray(ref.innings) && ref.innings.every(Array.isArray)) {
    const scores = ref.innings
    const columns = Math.max(...scores.map((s) => s.length))
    statTable(
      container,
      '이닝별 득점',
      ['팀', ...Array.from({ length: columns }, (_, i) => i + 1), '득점'],
      scores.map((line, i) => [i ? ref.home : ref.away, ...line.map((n) => n ?? 'X'), ref.score[i]])
    )
  }
  if (!stats.batters.length && !stats.pitchers.length) return false
  const attempted = stats.batters.filter((b) => b.stolenBases || b.caughtStealing)
  statTable(
    container,
    heading + ' 타자',
    ['타순', '등번호', '이름', '출전', '타석', '타수', '안타', '홈런', '득점', '타점', '4사구', '삼진'],
    stats.batters.map((b) => [
      b.slot,
      b.no ? '#' + b.no : null,
      playerCell(b),
      b.role ??
        (provisional && game.auto.some((p) => p.side === side && p.batter === b.name && p.no === b.no)
          ? '잠정 포함'
          : '직접 기록'),
      ref
        ? data.events.filter(
            (e) => e.team === team && e.batter === b.name && e.slot === b.slot && e.completedPA
          ).length
        : b.pa,
      b.ab,
      hitCount(b),
      b.hr,
      b.runs,
      b.rbi,
      b.bbh,
      b.so
    ])
  )
  if (attempted.length)
    statTable(
      container,
      heading + ' 주루',
      ['타순', '등번호', '주자', '도루', '도루 실패'],
      attempted.map((b) => [
        b.slot,
        b.no ? '#' + b.no : null,
        b.name,
        b.stolenBases ?? 0,
        b.caughtStealing ?? 0
      ])
    )
  if (!ref) {
    const rate = (v) => (v == null ? null : v.toFixed(3))
    statTable(
      container,
      heading + ' 타격 상세',
      ['타순', '등번호', '타자', '단타', '2루타', '3루타', '홈런', '루타', '타율', '장타율', '볼넷', '사구'],
      stats.batters
        .filter((b) => b.pa)
        .map((b) => [
          b.slot,
          b.no ? '#' + b.no : null,
          b.name,
          b.singles,
          b.doubles,
          b.triples,
          b.hr,
          b.totalBases,
          rate(b.avg),
          rate(b.slg),
          b.walks,
          b.hitByPitch
        ])
    )
  }
  if (ref) {
    statTable(
      container,
      team + ' 투수',
      ['이름', '등번호', '결과', '이닝', '투구 수', '타자', '피안타', '실점', '자책', '4사구', '삼진'],
      stats.pitchers.map((p) => [
        p.name,
        p.no ? '#' + p.no : null,
        p.result,
        p.ip,
        p.pitches,
        p.bf,
        p.hits,
        p.runs,
        p.er,
        p.bbh,
        p.so
      ])
    )
  } else {
    statTable(
      container,
      heading + ' 투수',
      ['이름', '등번호', '포착 투구', '상대 타자', '피안타', '4사구', '삼진', '폭투'],
      stats.pitchers.map((p) => {
        const observed = game.groups
          .flatMap((g) => g.pitches)
          .filter(
            (a) =>
              a.prior.pitcher === p.name &&
              a.prior.side === opposite(side) &&
              !a.identity.pitcherAmbiguous &&
              a.identity.pitcherNo === (p.no ?? '')
          )
        return [
          playerCell(p, true),
          p.no ? '#' + p.no : null,
          observed.length || null,
          p.bf,
          hitCount(p),
          p.bbh,
          p.so,
          p.wp
        ]
      })
    )
  }
  return true
}

function reportHighlights(container, data, game, inspect, ledger) {
  const rows = gameHighlights(data, game, ledger)
  if (!rows.length) return
  const cards = element('div')
  cards.className = 'highlightCards'
  const intro = element(
    'p',
    '현재 집계한 타석에서 팀별 누적 루타와 탈삼진이 가장 많은 선수를 한 명씩 표시합니다. 동률이면 먼저 기록한 선수를 보여줍니다. 판정 대기 안타는 제외됩니다.'
  )
  intro.className = 'hint'
  container.append(element('h3', '주요 선수와 근거 장면'), intro, cards)
  for (const side of ['away', 'home']) {
    const team = rows.filter((r) => r.side === side)
    if (!team.length) continue
    const card = element('section')
    card.append(element('h4', data.teams[side]))
    cards.append(card)
    for (const { player: p, pitcher, links, provisional } of team) {
      const row = element('div')
      const label = [pitcher ? '투수' : p.slot ? p.slot + '번 타자' : '타자', p.name, p.no && '#' + p.no]
        .filter(Boolean)
        .join(' ')
      const title = element('strong', label)
      if (provisional) title.append(element('small', '잠정 포함'))
      const line = pitcher
        ? [p.bf + '타자 상대', p.so + '탈삼진', '피안타 ' + hitCount(p), '4사구 ' + p.bbh]
        : [p.ab + '타수', '안타 ' + hitCount(p), p.hr && p.hr + '홈런', p.rbi != null && p.rbi + '타점']
      row.append(title, element('div', line.filter(Boolean).join(' · ')))
      const actions = element('div')
      for (const r of links) {
        const item = element('span')
        const play = r.inning + (r.side === 'away' ? '회초 ' : '회말 ') + outcomes[r.code]
        const b = evidenceButton(play, r.known, r.revision, null, inspect, r.pitch?.pitchId)
        b.title = plateResult(r) + ' · 확인 ' + stamp(r.known)
        item.append(b)
        if (r.pitch) {
          const time = evidenceButton('투구 ' + stamp(r.pitch.ms), r.pitch.known, null, r.pitch.ms, inspect)
          time.setAttribute('aria-label', label + ' · ' + play + ' · ' + time.textContent)
          item.append(time)
        }
        actions.append(item)
      }
      row.append(actions)
      card.append(row)
    }
  }
}

export function showReport(data, select, container = get('reportSheets')) {
  container.replaceChildren()
  const game = data.game ? null : deriveGame(data)
  function note(text) {
    const p = element('p', text)
    p.className = 'hint'
    container.append(p)
  }
  if (data.game) {
    note(
      missingValues(data)
        ? '참고 경기의 타석 기록으로 집계했습니다. ' + dashNote
        : '참고 경기의 타석 기록과 박스스코어로 집계했습니다. 득점 인원과 타자에게 부여된 타점을 따로 표시합니다.'
    )
    bookNotes(container, data.game)
    statTable(
      container,
      '득점 플레이',
      ['이닝', '타순', '타자', '결과', '득점자', '타점', '점수'],
      data.events
        .filter((e) => e.scorers.length)
        .map((e) => [
          halfLabel(e),
          e.slot,
          e.batter,
          e.outcome,
          e.scorers.join(' · '),
          e.rbi,
          e.after.score.join('–')
        ])
    )
  } else {
    const { plays, tracks, vision } = data.analysis
    const direct = plays.filter(isAppearance).length
    const unresolved = game.groups.filter(
      (g) => !g.record && !g.held && !g.automatic && !g.last.continued
    ).length
    const final = finalState(data)
    const last = final.score && { away: final.score[0], home: final.score[1] }
    const summary = element(
      'p',
      outcomeText(data, final) +
        ' · 직접 기록 ' +
        direct +
        '타석 · 자막 잠정 ' +
        game.auto.length +
        '타석 · 확인할 구간 ' +
        unresolved +
        '개'
    )
    summary.className = 'scoreline'
    container.append(summary)
    appendGoals(container, data, select)
    const scan = data.analysis.boardScan
    if (scan) {
      note(boardScanText(scan))
      if (scan.layout === 'strip' && !data.analysis.lineup?.length)
        note(
          '명단 없이 읽은 선수명은 중계에 보인 약자입니다. 이니셜과 성이 같으면 서로 다른 선수가 한 명으로 집계될 수 있습니다.'
        )
    }
    if (final.captionMs != null && !final.walkOff) {
      const links = element('div')
      links.className = 'evidenceLinks'
      links.append(evidenceButton('종료 자막 ' + stamp(final.captionMs), final.captionMs, null, null, select))
      container.append(links)
    }
    if (last) {
      const raw = runSummary(data, game.tables)
      const { scores, remaining } = raw.reconciled ?? raw
      const { gaps } = raw
      const top = Math.max(...data.events.map((e) => e.inning ?? 0), 0)
      const columns = Array.from({ length: top }, (_, i) => i + 1)
      statTable(
        container,
        '이닝별 득점 관찰',
        ['팀', ...columns, '이닝 미배정', '마지막 점수'],
        ['away', 'home'].map((side) => [
          data.teams[side],
          ...columns.map((i) => scores[side][i] ?? '–'),
          remaining[side],
          last[side]
        ])
      )
      if (final.walkOff) {
        const { play, known, rows, first, second } = final.walkOff
        const panel = element('div')
        panel.className = 'closingEvidence'
        const tied = data.events.at(-1).away
        panel.append(
          element(
            'b',
            '9회말 ' + tied + '–' + tied + ' → ' + final.score.join('–') + ' · ' + occupied(play.bases)
          ),
          element(
            'p',
            '투수 ' +
              (play.pitcher || '미확인') +
              ' · 타자 ' +
              (play.batter || '미확인') +
              (play.radar
                ? ' · 투구 수 표시가 구속·구종으로 바뀐 시각과 공·선수 이동을 대조했습니다. '
                : ' 자막. ') +
              '이닝별 득점 합과 두 번 나온 종료 표가 일치합니다.'
          )
        )
        const links = element('div')
        links.append(
          evidenceButton('공 이동 ' + stamp(play.ballMs), known, null, null, select, play.ball),
          evidenceButton('선수 이동 ' + stamp(play.runMs), known, null, null, select, play.run)
        )
        for (const at of [first, second]) {
          const g = data.graphics.find((item) => item.field === 'linescore' && item.at === at)
          links.append(evidenceButton('종료 표 ' + stamp(at), g?.confirmed, null, null, select))
        }
        panel.append(links)
        container.append(panel)
        statTable(
          container,
          '종료 표 합계',
          ['팀', '득점', '안타', '실책'],
          ['away', 'home'].map((side, i) => [data.teams[side], ...rows[i].slice(9)])
        )
        note(
          (!play.pitch ? '투구 동작은 확인되지 않아 투구 수에 추가하지 않았습니다. ' : '') +
            '끝내기 장면의 선수 이동만으로 득점자나 타점, 안타 여부를 정하지 않습니다.'
        )
      } else if (raw.reconciled) {
        const count = raw.reconciled.recovered.reduce((sum, x) => sum + x.runs, 0)
        note(
          '공수 교대 표와 앞뒤 점수를 대조해 ' +
            count +
            '점을 이닝에 추가 반영했습니다. 0은 무득점이 확인된 이닝이고 –는 미확인입니다. 득점자나 타점은 이 표로 배정하지 않습니다.'
        )
      } else
        note(
          '같은 이닝에서 연속으로 확인한 증가분만 표시합니다. –는 관찰한 득점이 없다는 뜻입니다. 첫 점수와 공백 중 증가분은 이닝에 배정하지 않습니다.' +
            (gaps.length ? ' 공백 등으로 배정하지 않은 변화 ' + gaps.length + '건.' : '')
        )
    }
    const ledger = plateLog(data, game)
    reportHighlights(container, data, game, select, ledger)
    battingInterruptions(container, data, game, select)
    const projection = broadcastProjection(data, game)
    for (const side of ['away', 'home']) videoBoxView(container, data, projection, select, side)
    jerseyEvidence(container, data, game, select)
    zoneCallEvidence(container, data, game, select)
    zoneEvidence(container, game, select)
    zoneEvidence(container, game, select, true)
    speedEvidence(container, data, game, select)
    finishEvidence(container, game, select)
    tallyEvidence(container, data, game, select)
    teamSummary(container, data, game)
    scoringEvidence(container, game, select)
    if (data.analysis.comparison?.box) {
      showBookReview(container, data, game)
      for (const side of ['away', 'home']) playerCheckTables(container, data, game, side)
    }
    const scoring = scoringPlays(plays)
    if (scoring.rows.length) {
      statTable(
        container,
        '직접 기록한 득점 순서',
        ['영상 시각', '공격', '타순', '타자', '플레이', '득점자', '타점', '득점자 누계'],
        scoring.rows.map((p) => [
          stamp(p.ms),
          p.inning + (p.side === 'away' ? '회초' : '회말'),
          p.slot,
          [p.batter, p.no && '#' + p.no].filter(Boolean).join(' '),
          outcomes[p.code],
          p.scorers.join(' · '),
          p.rbi,
          p.total.join('–')
        ])
      )
      note('득점자 누계에는 이름을 확인한 주자만 더합니다. 영상에서 판독한 점수는 별도로 표시합니다.')
    }
    for (const side of ['away', 'home']) teamTables(container, data, side, false, game)
    if (game.auto.length) {
      note(
        '아래 잠정 성적은 직접 확인한 기록과 자동 연결한 자막을 합한 값입니다. 포착 투구는 투수명이 함께 읽힌 영상의 감지 수입니다.'
      )
      for (const side of ['away', 'home']) teamTables(container, data, side, false, game, null, true)
    }
    for (const side of ['away', 'home']) movementTable(container, data, game, side, null, select)
    for (const side of ['away', 'home']) plateLedger(container, data, game, side, select, true, ledger)
    const quality = pitchQuality(data, game)
    if (quality.elapsed) {
      const describe = (label, item) =>
        item &&
        label +
          ' ' +
          item.n +
          '건 중앙값 ' +
          item.p50 +
          'ms / 95백분위 ' +
          item.p95 +
          'ms / 목표 ' +
          item.targetMs / 1000 +
          '초 초과 ' +
          item.over +
          '건'
      note(
        '프레임 입력부터 판독 결과 수신까지 · ' +
          [
            describe('첫 투구 감지', quality.elapsed.initial),
            describe('투구 최종 갱신', quality.elapsed.pitch),
            describe('점수판', quality.elapsed.score)
          ]
            .filter(Boolean)
            .join(' · ') +
          (data.sourceType === 'screen'
            ? '. 중계 송출과 중계 창 연결 전 지연은 포함하지 않습니다.'
            : '. 파일 재생 속도와 기기 성능에 따라 달라집니다.')
      )
    }
    if (vision?.stats.frames) {
      note(qualityText(quality))
      const initial = quality.initialDelay,
        delay = quality.pitchDelay,
        scoreDelay = quality.scoreDelay
      if (delay || scoreDelay)
        note(
          '영상 시각 기준 관찰부터 확인까지 · ' +
            [
              initial &&
                '투구 첫 감지 ' +
                  initial.n +
                  '건 중앙값 ' +
                  initial.p50 +
                  'ms / 95백분위 ' +
                  initial.p95 +
                  'ms',
              delay &&
                '투구 최종 갱신 ' + delay.n + '건 중앙값 ' + delay.p50 + 'ms / 95백분위 ' + delay.p95 + 'ms',
              scoreDelay &&
                '점수판 ' +
                  scoreDelay.n +
                  '건 중앙값 ' +
                  scoreDelay.p50 +
                  'ms / 95백분위 ' +
                  scoreDelay.p95 +
                  'ms'
            ]
              .filter(Boolean)
              .join(' · ') +
            '. 실제 시청 지연과 다를 수 있습니다.'
        )
    }
    if (quality.countAudit) {
      const a = quality.countAudit
      note(countAuditText(a))
      if (a.unmatched.length)
        statTable(
          container,
          '대응 투구를 확인할 카운트 변화',
          countColumns,
          a.unmatched.map((c) => countRow(c, null, select ? (ms) => select(ms, 'capture') : null))
        )
    }
    if (quality.comparison) {
      for (const line of checkSummary(data.analysis.pitchChecks, quality.comparison).split('\n')) note(line)
      statTable(
        container,
        '투구 시각 대조',
        pitchColumns,
        quality.comparison.rows.map((r) => pitchRow(r))
      )
    }
    if (last) {
      if (game.tables.length) {
        statTable(
          container,
          '공수 교대 표 · 득점 / 안타 / 실책',
          [
            '표시 시각',
            '종료 구간',
            data.teams.away,
            data.teams.home,
            '타석에 연결한 안타 (원정 / 홈)',
            '안타 대조'
          ],
          game.tables.map((row) => {
            const diff = row.totals.map((t, j) => t[1] - row.attributed[j])
            const issue = row.conflict
              ? '표끼리 불일치'
              : row.pending.some(Boolean)
                ? '판정 대기'
                : diff.some(Boolean)
                  ? '표와 차이 ' + diff.join(' / ')
                  : '일치'
            return [
              stamp(row.at),
              row.inning + (row.side === 'away' ? '회초' : '회말'),
              ...row.totals.map((t) => t.join(' / ')),
              row.attributed.join(' / '),
              issue
            ]
          })
        )
        note(
          '확인한 누적 안타를 현재의 직접·잠정 기록과 비교합니다. 표가 없는 구간에 새 기록을 추가하지 않습니다.'
        )
        const evidence = game.battingEvidence.intervals
        if (evidence.length) {
          const gaps = evidence.filter((row) => row.remaining)
          note(
            '중계에서 확인한 ' +
              evidence.length +
              '개 공수 구간의 안타를 요약 자막과 비교했습니다. 타구 뒤 출루한 선수는 검토 대상입니다. 미배정 안타는 팀 기록에만 남습니다.'
          )
          if (gaps.length)
            statTable(
              container,
              '요약 자막에 연결되지 않은 안타',
              ['대조 시각', '공격 팀', '교대 표와 요약 자막 비교'],
              gaps.map((row) => {
                const time = select ? element('button', stamp(row.known)) : stamp(row.known)
                if (select) {
                  time.className = 'jump'
                  time.onclick = () => select(row.known, 'capture')
                }
                return [time, data.teams[row.side], hitEvidenceText(row)]
              })
            )
        }
      }
      for (const side of ['away', 'home']) {
        const entered = plays.filter((p) => p.side === side)
        const runs = entered.reduce((s, p) => s + p.scorers.length, 0)
        if (runs !== last[side])
          note(
            data.teams[side] +
              ' · 득점자 기록 ' +
              runs +
              '명 / 마지막 점수 ' +
              last[side] +
              '점. 득점자와 점수의 차이를 확인하세요.'
          )
      }
    }
    personnelTable(container, data, game.personnel)
    if (game.turns.length) {
      const missing = game.turns.filter((t) => !turnPitches(t).total)
      const changed = game.turns.filter((t) => t.pitchers.length > 1)
      note(
        '타자 자막 ' +
          game.turns.length +
          '구간 중 투구 미확인 ' +
          missing.length +
          '구간 · 투수명 변경 ' +
          changed.length +
          '구간. 이름 자막만 보인 경우는 타석 수에 더하지 않습니다.'
      )
      const review = game.turns.filter((t) => !turnPitches(t).total || t.pitchers.length > 1)
      const recap = game.turns.filter((t) => t.recap)
      if (recap.length) {
        note(
          '이 선수가 다시 등장했을 때 앞선 타석의 결과를 읽었습니다. 투구와 공 경로가 연결된 항목만 잠정 성적에 포함하며 직접 확인한 기록을 우선합니다.'
        )
        statTable(
          container,
          '이후 요약 자막과 대조 · ' + recap.length + '타석',
          ['공격', '타자', '관찰한 마지막 투구', '요약 확인', '자막 결과', '반영 상태'],
          recap.map((t) => {
            const r = t.recap
            const state = t.code
              ? '직접 기록 · ' + outcomes[t.code]
              : r.conflict
                ? '다른 자막과 충돌'
                : r.pitchId
                  ? '자막 잠정'
                  : '대조만'
            return [
              t.inning + (t.side === 'away' ? '회초' : '회말'),
              [t.slot + '번', t.batter, t.no && '#' + t.no].filter(Boolean).join(' '),
              turnPitches(t).lastMs == null ? '미확인' : stamp(turnPitches(t).lastMs),
              stamp(r.known),
              outcomes[r.code] + (r.conflict ? ' / ' + outcomes[r.conflict.code] : ''),
              state
            ]
          })
        )
      }
      const seasons = game.turns.filter((t) => t.season || t.seasonMismatch)
      if (seasons.length) {
        note(
          '시즌 누적 성적은 당일 성적에 더하지 않습니다. 같은 타자가 한 타순 뒤에 다시 나오면 투구와 공을 추적한 구간에 한해 변화를 대조합니다. 누계가 그대로면 결과를 추측하지 않습니다.'
        )
        const jump = (at) => {
          if (!select) return stamp(at)
          const button = element('button', stamp(at))
          button.className = 'jump'
          button.onclick = () => select(at)
          return button
        }
        statTable(
          container,
          '시즌 자막과 대조 · ' + seasons.length + '구간',
          ['공격', '타자', '자막 시각', '시즌 누적', '다음 등장까지 변화', '확인 시각'],
          seasons.map((t) => {
            const s = t.seasonMismatch ?? t.season?.conflict ?? t.season
            const x = t.seasonChange
            return [
              t.inning + (t.side === 'away' ? '회초' : '회말'),
              t.slot + '번 ' + t.batter + ' #' + t.no,
              jump(s.at),
              t.seasonMismatch
                ? '등번호 불일치 · 화면 #' + s.no
                : t.season?.conflict
                  ? '자막 불일치'
                  : seasonText(s),
              x ? seasonChangeText(x) : '–',
              jump(x?.known ?? s.known)
            ]
          })
        )
      }
      const changes = game.turns.filter((t) => t.transition)
      if (changes.length) {
        note(
          '투구 동작과 다음 타자의 첫 카운트를 비교했습니다. 타구 뒤 출루에는 실책도 포함될 수 있습니다. 아래 후보는 성적 합계에서 제외합니다.'
        )
        statTable(
          container,
          '다음 타석과 비교 · ' + changes.length + '건',
          ['투구 시각', '공격', '타자', '영상 단서', '아웃 증가', '득점 증가', '결과 후보', '직접 기록'],
          changes.map((t) => {
            const h = t.transition
            const time = select ? element('button', stamp(h.ms)) : stamp(h.ms)
            if (select) {
              time.className = 'jump'
              time.title = h.reason
              time.onclick = () => select(h.ms)
            }
            return [
              time,
              t.inning + (t.side === 'away' ? '회초' : '회말'),
              [t.slot + '번', t.batter, t.no && '#' + t.no].filter(Boolean).join(' '),
              h.motion,
              h.outs,
              h.runs,
              h.title,
              t.code ? outcomes[t.code] : '–'
            ]
          })
        )
      }
      if (review.length)
        statTable(
          container,
          '타자 자막 대조가 필요한 구간',
          ['관찰 시각', '공격', '타자', '투수 자막', '투구 / 공 추적', '직접 기록'],
          review.map((t) => [
            stamp(t.start),
            t.inning + (t.side === 'away' ? '회초' : '회말'),
            [t.slot + '번', t.batter, t.no && '#' + t.no].filter(Boolean).join(' '),
            (t.beforeRelief ? t.beforeRelief.from + ' (투구 미관측) → ' : '') +
              (t.pitchers.join(' → ') || '미확인'),
            turnPitches(t).total + ' / ' + turnPitches(t).balls,
            t.code ? outcomes[t.code] : '–'
          ])
        )
    }
    if (game.groups.length) {
      note(
        '검출한 투구 구간은 실제 타석 수와 다를 수 있습니다. 결과 자막과 동작·명단·점수판이 맞는 경우만 잠정 집계합니다.'
      )
      statTable(
        container,
        '타석별 영상 근거',
        ['첫 투구', '이닝', '타자', '투수', '감지', '결과 또는 단서', '상태'],
        game.groups.map((g) => {
          const p = g.record ?? g.draft
          const time = select ? element('button', stamp(g.start)) : stamp(g.start)
          if (select) {
            time.className = 'jump'
            time.onclick = () => select(g.ms)
          }
          return [
            time,
            p.inning ? p.inning + (p.side === 'away' ? '회초' : p.side === 'home' ? '회말' : '회') : '–',
            [p.slot && p.slot + '번', p.batter || '미확인', p.no && '#' + p.no].filter(Boolean).join(' '),
            p.pitcher ? p.pitcher + (p.pitcherNo ? ' #' + p.pitcherNo : '') : '–',
            g.pitches.length + '구',
            g.record ? outcomes[p.code] : g.last.title,
            groupStatus(g)
          ]
        })
      )
    }
    advanceTable(container, game, select)
    if (game.field.length) {
      statTable(
        container,
        '주루·수비 장면',
        ['관찰', '인식', '선수 경로', '공 경로', '이동 단서', '이후 점수판'],
        game.field.map((s) => [
          stamp(s.ms),
          observationLink(s, true, select),
          s.people,
          s.balls,
          fieldText(s),
          s.changes.map((c) => stamp(c.known) + ' ' + c.text).join(' · ') || '미확인'
        ])
      )
      note(
        '한 사람이 가림이나 장면 전환으로 여러 경로에 나타날 수 있습니다. 공격·수비는 연결된 투구의 타자·투수 유니폼과 대조한 추정입니다. 선수 이름과 득점·아웃은 따로 확인합니다.'
      )
    }
    if (data.analysis.revisions?.some((r) => r.previous)) {
      statTable(
        container,
        '기록 정정 이력',
        ['반영 시각', '원본 시각', '이전', '변경'],
        data.analysis.revisions
          .filter((r) => r.previous)
          .map((r) => [
            stamp(r.known),
            stamp(r.previous.ms),
            r.previous.batter + ' ' + outcomes[r.previous.code],
            r.play ? r.play.batter + ' ' + outcomes[r.play.code] : '취소'
          ])
      )
    }
    if (vision?.stats.frames) {
      const s = vision.stats
      const v = countsFor(vision.events)
      note(
        '영상 ' +
          s.frames +
          '프레임 처리 · 자세 추정 ' +
          s.poseFrames +
          '회 · 장면 전환 ' +
          s.cuts +
          '회 · 전달 또는 처리 중 누락 ' +
          s.dropped +
          '프레임'
      )
      lossEvidence(container, vision, quality.losses, select)
      if (s.closeFrames) note(closeSummary(s) + ' · 확대 장면만으로 투구나 스윙을 집계하지 않습니다.')
      if (s.runningFrames)
        note(
          '주루·수비 추적 ' +
            s.runningFrames +
            '장 · 이동 선수 후보에는 주자와 야수가 함께 포함될 수 있습니다. 진루와 아웃 여부는 직접 확인하세요.'
        )
      if (vision.screen) {
        const { width, height, fps } = vision.screen
        note(
          '마지막 분석 영역 ' +
            width +
            ' × ' +
            height +
            ' px · ' +
            (fps ? '최근 초당 ' + fps + '장' : '속도 미확인') +
            ' · 경기장 ' +
            s.fieldFrames +
            '장 · 타석 구도 ' +
            (s.plateFrames ?? 0) +
            '장 · 변화가 작은 경기 화면 ' +
            (s.stillFrames ?? 0) +
            '장'
        )
      }
      note(
        '투구 ' +
          v.pitch +
          '건 · 스윙 ' +
          v.swing +
          '건 · 번트 자세 ' +
          v.bunt +
          '건 · 공 경로 ' +
          v.ball +
          '건 · 수비·주루 ' +
          v.field +
          '건. 반복 의심과 오탐 제외 항목은 합계에서 뺐습니다. 자동 후보에는 사람의 검토가 필요합니다.'
      )
      const groups = [...pitchSequences(vision).values()]
      if (groups.length)
        statTable(
          container,
          '투구별 흐름',
          ['투구 시각', '이어진 동작 후보', '점수판 대조'],
          groups.map((seq) => [stamp(seq[0].ms), sequenceTitle(seq), afterPitch(seq[0], data) || '미확인'])
        )
      statTable(
        container,
        '영상 동작과 근거',
        ['동작 시각', '인식 시각', '동작', '상태', '화면 근거', '공 위치 수'],
        vision.events.map((e) => [
          stamp(e.ms),
          stamp(e.confirmed),
          actionNames[e.kind],
          statusOf(e),
          actionSummary(e),
          e.ball.length
        ])
      )
    }
    const flow = videoFlow(data)
    const gaps = flow.filter((e) => e.kind === 'gap')
    note(
      '영상 경과 ' +
        timeLabel(data.sourceMs) +
        ' · 판독 유지 ' +
        timeLabel(data.activeMs) +
        ' · 제외 구간 ' +
        gaps.length +
        '건. 점수판 공백 중의 득점 과정은 미확인입니다.'
    )
    if (data.events.length) {
      statTable(
        container,
        '점수판 판독',
        ['확정 시각', '이닝', '구분', '점수', '변화'],
        flow
          .filter((e) => e.kind === 'board' || e.kind === 'change')
          .map((e) => [stamp(e.ms), halfLabel(e), e.title, e.score.join('–'), e.detail || '–'])
      )
    } else note('점수판 기록이 없습니다. 영상에서 판독된 점수만 경기 결과에 사용합니다.')
    if (plays.length) {
      note('직접 확인한 기록을 우선 반영합니다. 입력되지 않은 값은 미확인입니다.')
      statTable(
        container,
        '직접 기록',
        ['영상 시각', '이닝', '타순', '타자', '투수', '결과', '득점자', '타점'],
        plays.map((p) => [
          stamp(p.ms),
          p.inning + (p.side === 'away' ? '회초' : '회말'),
          p.slot,
          p.batter,
          p.pitcher ? p.pitcher + (p.pitcherNo ? ' #' + p.pitcherNo : '') : '–',
          stealText(p) || outcomes[p.code],
          p.scorers.join(' · ') || '–',
          p.rbi
        ])
      )
    } else
      note(
        game.auto.length
          ? '아직 직접 확인한 타석이 없습니다. 자막 집계는 잠정 성적입니다.'
          : '직접 기록한 타석이 없어 선수별 성적은 미확인입니다.'
      )
    statTable(
      container,
      '움직임 기록',
      ['대상', '이름', '시작', '끝', '위치 수', '중단 사유'],
      tracks.map((t) => [
        t.kind === 'ball' ? '공' : '선수',
        t.label || '–',
        stamp(t.points[0].ms),
        stamp(t.points.at(-1).ms),
        t.points.length,
        t.stopReason || '–'
      ])
    )
  }
  if (data.game) {
    teamTables(container, data, 'away', true, game)
    teamTables(container, data, 'home', false, game)
  }
}

export const countColumns = [
  '구간 시작',
  '변화 시각',
  '판독 시각',
  '타자 자막',
  '볼–스트라이크',
  '누적 투구 수 대조',
  '대조 시각'
]
export function countAuditText(a) {
  return (
    '연속 판독 구간에서 볼이나 스트라이크가 하나 늘어난 ' +
    a.total +
    '건 중 ' +
    a.matched +
    '건을 앞선 투구와 연결했습니다. 대응 투구 미확인 ' +
    a.unmatched.length +
    '건 · 이 변화와 별개로 관찰한 투구 ' +
    a.other +
    '구. 판독 지연과 투구 생략도 있어 카운트만으로 투구를 추가하지 않습니다.'
  )
}
export function countRow(c, seek, collected) {
  const time = (ms, fn) => {
    if (!fn) return stamp(ms)
    const b = element('button', stamp(ms))
    b.className = 'jump'
    b.onclick = () => fn(ms)
    return b
  }
  const label = (v) => v[0] + '–' + v[1]
  return [
    time(c.from, seek),
    stamp(c.at),
    time(c.known, collected),
    c.batter,
    label(c.before) + ' → ' + label(c.after),
    c.followTally ? followTallyText(c.followTally) : '—',
    c.followTally ? time(c.followTally.known, collected) : '—'
  ]
}

export function qualityText(q) {
  const m = q.matchups
  const elapsed = (v) =>
    v >= 60000
      ? Math.floor(v / 60000) + '분 ' + Math.floor((v % 60000) / 1000) + '초'
      : (v / 1000).toFixed(1) + '초'
  const names =
    m && q.retained
      ? ' 타자·투수 이름 자막 모두 확인 · 투구 시점 ' +
        m.direct +
        '구 · 이후 연결 ' +
        m.linked +
        '구 · 한쪽 이상 미확인 ' +
        m.missing +
        '구.' +
        (m.delay
          ? ' 이후 연결까지 영상 시간 기준 중앙값 ' +
            elapsed(m.delay.p50) +
            ', 최장 ' +
            elapsed(m.delay.max) +
            '.'
          : '')
      : ''
  return (
    '검토 반영 투구 ' +
    q.retained +
    '구 중 공 경로 ' +
    q.withBall +
    '구 · 공 미확인 ' +
    (q.retained - q.withBall) +
    (q.withPlatePlayers ? '구 · 공과 세 선수 좌표 ' + q.withPlatePlayers : '') +
    '구.' +
    names +
    ' 공식 투구 수와 다를 수 있습니다.'
  )
}
export function checkSummary(check, comparison) {
  const c = comparison.reviewed
  const lines = [
    comparison.completeWindow
      ? stamp(check.fromMs) + ' ~ ' + stamp(check.toMs) + ' 전체 대조'
      : '표시한 시각만 대조 · 표시하지 않은 구간의 오탐은 세지 않습니다.',
    '최초 검출 · ' + checkText(comparison.original),
    '검토 반영 · ' + checkText(c)
  ]
  if (c.batterMatch + c.batterWrong + c.batterUnknown)
    lines.push(
      '일치 투구의 타자명 · 일치 ' +
        c.batterMatch +
        ' / 다름 ' +
        c.batterWrong +
        ' / 미확인 ' +
        c.batterUnknown
    )
  const resolved = comparison.withLinks
  if (resolved && resolved.batterUnknown < c.batterUnknown)
    lines.push(
      '이후 타자명 연결 포함 · 일치 ' +
        resolved.batterMatch +
        ' / 다름 ' +
        resolved.batterWrong +
        ' / 미확인 ' +
        resolved.batterUnknown
    )
  return lines.join('\n')
}
export const pitchColumns = [
  '기준 시각',
  '구분',
  '검출 시각',
  '시각 차',
  '공 경로',
  '기준 타자',
  '읽은 타자',
  '대조'
]
export function pitchRow(r, jump, action) {
  function link(ms, select) {
    if (ms == null) return null
    if (!select) return stamp(ms)
    const button = element('button', stamp(ms))
    button.className = 'jump'
    button.onclick = select
    return button
  }
  return [
    link(r.ms, jump && (() => jump(r.ms))),
    markNames[r.kind] ?? '구간 내',
    link(r.observed, action && (() => action(r.pitchId))),
    r.offsetMs == null ? null : (r.offsetMs > 0 ? '+' : '') + r.offsetMs + ' ms',
    r.ballPoints == null ? null : r.ballPoints ? r.ballPoints + '점' : '미확인',
    r.batter || null,
    r.observedBatter || null,
    checkLabels[r.status] +
      (r.batter && r.observedBatter && r.batter !== r.observedBatter ? ' · 이름 다름' : '')
  ]
}
export function showMatches(rows, reference, jump) {
  const events = new Map(reference.events.map((e) => [e.seq, e]))
  const names = {
    gap: '공백·점수만 확인',
    scoreOnly: '이닝 미확인',
    match: '점수·회 일치',
    mismatch: '이닝 불일치',
    unmatched: '대응 점수 없음',
    missing: '미확인'
  }
  const count = rows.filter((r) => r.result === 'match').length
  const total = rows.filter((r) => r.expected != null).length
  put(
    'matchHint',
    '점수·회 일치 ' +
      count +
      ' / ' +
      total +
      '건 · 나머지 득점 미확인 또는 검토 ' +
      (total - count) +
      '건 · 대응 점수 없음 ' +
      rows.filter((r) => r.result === 'unmatched').length +
      '건. 판독 시각은 점수가 확인된 시점입니다. 선수와 득점 과정은 참고 기록입니다.'
  )
  table(
    get('matchList'),
    ['영상 판독', '참고 이닝', '참고 플레이', '기준 점수', '판독 점수', '대조'],
    rows.map((r) => {
      const e = events.get(r.expected)
      let when = r.time == null ? '–' : stamp(r.time)
      if (jump && r.time != null) {
        when = element('button', when)
        when.className = 'jump'
        when.onclick = () => jump(r.time)
      }
      return [
        when,
        e && halfLabel(e),
        e && e.batter + ' · ' + e.outcome,
        e?.after.score.join('–'),
        r.steps?.map((s) => s.score.join('–') + ' (' + stamp(s.time) + ')').join(' → ') ?? r.score?.join('–'),
        names[r.result] + (r.steps ? ' · 한 타석에서 ' + r.steps.length + '회 갱신' : '')
      ]
    })
  )
}

const types = { fielding: '5회말 송구와 주자', pitch: '9회초 마지막 투구', ball: '공', player: '선수' }

export function motionList(data, current, selected) {
  const tracks = data.game
    ? referenceTracks(data)
    : [...data.analysis.tracks, ...actionTracks(data.analysis.vision)]
  get('motionPlot').hidden = !tracks.length
  get('trackList').hidden = !tracks.length
  get('startTrack').hidden = !current
  options(
    'trackList',
    tracks.map((t, i) => [
      String(i),
      [types[t.kind], t.label, stamp(t.points[0].ms), t.points.length + '점'].filter(Boolean).join(' · ')
    ]),
    selected
  )
  if (!tracks.length)
    put(
      'motionHint',
      '동작 분석을 시작하면 자동으로 찾은 공과 선수 경로가 여기에 표시됩니다. 녹화 파일은 ‘수동 정밀 추적’으로 원하는 구간을 다시 확인할 수 있습니다.'
    )
  return tracks
}

function plotPath(track, index) {
  const svg = get('trace')
  const points = track.points,
    pair = points[0].hx != null
  const xs = points.flatMap((p) => (pair ? [p.x, p.hx] : [p.x]))
  const ys = points.flatMap((p) => (pair ? [p.y, p.hy] : [p.y]))
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    y0 = Math.min(...ys),
    y1 = Math.max(...ys)
  const scale = Math.min(530 / Math.max(x1 - x0, 32), 204 / Math.max(y1 - y0, 16))
  const x = (v) => 300 + (v - (x0 + x1) / 2) * scale
  const y = (v) => 159 + (v - (y0 + y1) / 2) * scale
  const make = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    svg.append(el)
    return el
  }
  svg.replaceChildren()
  for (let i = 1; i <= 11; i++)
    make('path', { d: 'M' + i * 50 + ' 0v300 M0 ' + i * 50 + 'h600', stroke: '#24524a', fill: 'none' })
  const layer = (a, b, color) => {
    const path = points.slice(0, index + 1)
    make('polyline', {
      points: path.map((p) => [x(p[a]), y(p[b])].join(',')).join(' '),
      stroke: color,
      'stroke-width': 2,
      opacity: 0.6,
      fill: 'none'
    })
    path.forEach((p, i) => make('circle', { cx: x(p[a]), cy: y(p[b]), r: i === index ? 7 : 3, fill: color }))
  }
  layer('x', 'y', '#ffda78')
  if (pair) layer('hx', 'hy', '#86edcf')
  make('text', { x: 16, y: 28, fill: '#ffda78', 'font-size': 18 }).textContent =
    track.kind === 'player' ? '● 선수' : '● 공'
  if (pair) make('text', { x: 454, y: 28, fill: '#86edcf', 'font-size': 18 }).textContent = '● 주자 헬멧'
}

export function motionFrame(track, index, jump, onSelect, redraw) {
  const plot = get('pointList'),
    p = track.points[index]
  put(
    'motionHint',
    (track.reference
      ? 'MBC 보도 영상의 관측값'
      : track.auto
        ? '자동 검출 · ' + (track.kind === 'player' ? '선수 인식 영역의 중심' : '공 후보의 중심')
        : '선택한 녹화 파일의 추적 후보') +
      ' · ' +
      track.width +
      ' × ' +
      track.height +
      ' px · 왼쪽 위가 원점입니다. 카메라 이동이 포함되며 실제 구속과 거리를 나타내지 않습니다.'
  )
  put(
    'coordinates',
    stamp(p.ms) + ' · ' + (index + 1) + '/' + track.points.length + ' · (' + p.x + ', ' + p.y + ') px'
  )
  get('seekPoint').hidden = !jump || track.reference
  get('seekPoint').onclick = jump && !track.reference ? () => jump(p.ms) : null
  get('trackFrame').max = track.points.length - 1
  get('trackFrame').value = index
  plotPath(track, index)
  if (!redraw && move(plot, index)) return
  const hasRunner = track.points[0].hx != null
  table(
    plot,
    ['시각', 'x', 'y', ...(hasRunner ? ['헬멧 x', '헬멧 y'] : [])],
    track.points.map((p) => [stamp(p.ms), p.x, p.y, ...(hasRunner ? [p.hx, p.hy] : [])]),
    onSelect,
    index
  )
}
