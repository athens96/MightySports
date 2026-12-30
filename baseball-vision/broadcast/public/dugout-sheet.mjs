import { formationLabel } from './defense-map.mjs'
import { stamp } from './analysis.mjs'
import { gamePlans, comparePlans } from './dugout.mjs'
import { hitCount, playerStats, outcomes } from './scoring.mjs'
import { identify, opposite } from './lineup.mjs'

export function node(tag, text, kind) {
  const el = document.createElement(tag)
  if (text != null) el.textContent = text
  if (kind) el.className = kind
  return el
}
export const teamName = (d, side) => (side === 'both' ? '전체' : (d.game ?? d.teams)[side])
export const teamTitle = (d) => teamName(d, 'away') + ' vs ' + teamName(d, 'home')
export function sourceLabel(d) {
  if (d.game) return '참고 경기 · 영상 시각 없음'
  if (!d.example) return '수집한 경기 기록'
  if (d.sourceType === 'practice') return '타석 실습 · 실제 타격 영상과 가상 선수·점수'
  if (['lmbpReviewed', 'marinerosReviewed'].includes(d.sourceType)) return '전체 경기 · 영상 대조본'
  if (['lmbpAuto', 'marinerosAuto'].includes(d.sourceType)) return '전체 경기 · 자동 분석'
  return '예시 영상 · 자동 검출 결과'
}
export const planGoal = (p) =>
  '목표 ' + p.target + '%' + (gamePlans[p.kind].timed ? ' · ' + (p.limitMs / 1000).toFixed(2) + '초 이내' : '')
export const resultText = (r) =>
  r?.n
    ? r.ok +
      ' / ' +
      r.n +
      ' · ' +
      r.rate +
      '% · ' +
      (r.candidates ? '후보 ' + r.candidates + '건 포함 · 잠정 ' : '') +
      (r.met ? '목표 충족' : '목표 미달')
    : '판단 보류 · 비교할 근거가 없습니다'
export function seekLink(ms, text, seek) {
  const button = node('button', stamp(ms) + ' · ' + text, 'small')
  button.type = 'button'
  if (seek) {
    button.dataset.seek = ms
    button.onclick = () => seek(ms)
  } else button.dataset.evidence = stamp(ms)
  return button
}

export function showGoals(parent, d, rows, seek, { edit, remove } = {}) {
  if (!rows.length) return
  parent.append(node('h3', '전술 계획과 실행'))
  for (const r of rows) {
    const p = r.plan,
      def = gamePlans[p.kind]
    const box = node('section', null, 'coachRow')
    const label = teamName(d, p.side) + ' · ' + def.name
    box.append(
      node('h4', label),
      node(
        'p',
        stamp(p.ms) + '부터' + (r.end != null ? ' ' + stamp(r.end) + ' 전까지' : '') + ' · ' + planGoal(p),
        'hint'
      ),
      node('strong', resultText(r), r.met == null ? 'pending' : r.met ? 'onTarget' : 'offTarget')
    )
    if (p.note) box.append(node('p', p.note))
    if (p.field) {
      const detail = node('details')
      detail.append(
        node('summary', '가정한 수비 배치 · 평가 제외'),
        node('p', '홈 기준 좌우 / 깊이 · ' + formationLabel(p.field))
      )
      box.append(detail)
    }
    box.append(node('p', def.method, 'hint'))
    if (r.items.length) {
      const more = node('details')
      more.open = r.items.length <= 3
      more.append(node('summary', '판정 근거 ' + r.n + '건'))
      const links = node('div', null, 'evidenceLinks')
      for (const i of r.items) {
        const text = (i.candidate ? '후보 · ' : '') + (i.ok ? '충족' : '미달') + ' · ' + i.label
        links.append(seekLink(i.ms, text, seek))
      }
      more.append(links)
      box.append(more)
    }
    if (edit || remove) {
      const tools = node('div', null, 'group')
      if (edit) {
        const b = node('button', '작전 수정', 'small')
        b.onclick = () => edit(p)
        tools.append(b)
      }
      if (remove) {
        const b = node('button', '계획 취소', 'small')
        b.onclick = () => remove(p)
        tools.append(b)
      }
      box.append(tools)
    }
    parent.append(box)
  }
}

// showReport also runs in the offline HTML exporter, where the replay
// buttons are indexed by their data-evidence stamp and contain no JS.
export function appendGoals(parent, d, select) {
  if (!d.analysis?.plans?.length) return
  const seek = select ? (ms) => select(ms, 'capture') : null
  showGoals(parent, d, comparePlans(d).rows, seek)
}

export function profiles(d, state, filter = 'both') {
  const result = []
  for (const side of ['away', 'home']) {
    if (filter !== 'both' && side !== filter) continue
    const team = teamName(d, side)
    const stats = d.game ? d : playerStats(state.plays, side, d.analysis.lineup)
    for (const pos of ['batters', 'pitchers']) {
      const pitching = pos === 'pitchers'
      for (const row of stats[pos]) {
        if (d.game && row.team !== team) continue
        const role = pitching ? '투수' : row.slot ? row.slot + '번 타자' : '타자'
        const text = pitching
          ? [
              row.bf != null && row.bf + '타자 상대',
              row.so != null && row.so + '탈삼진',
              row.hits != null && '피안타 ' + hitCount(row),
              row.bbh != null && row.bbh + '사사구'
            ]
          : [
              row.ab != null && row.ab + '타수',
              row.hits != null && hitCount(row) + '안타',
              row.hr != null && row.hr + '홈런',
              row.rbi != null && row.rbi + '타점',
              row.so != null && row.so + '삼진'
            ]
        const links = d.game
          ? []
          : state.plays.filter((p) =>
              pitching
                ? p.side !== side && p.pitcher === row.name && (p.pitcherNo ?? '') === (row.no ?? '')
                : p.side === side && p.batter === row.name && p.no === row.no
            )
        result.push({
          team,
          role,
          name: row.name,
          no: row.no,
          summary: text.filter(Boolean).join(' · ') || '기록 미확인',
          links
        })
      }
    }
  }
  return result
}

// A role can be shown without an identity. Never infer that the same body
// persisted across two shots merely because an earlier caption had a name.
function motionProfiles(d, state, filter) {
  const found = new Map()
  for (const card of state.cards) {
    for (const e of card.events) {
      const pitch = e.kind === 'pitch'
      if (!pitch && !['swing', 'bunt'].includes(e.kind) && !e.signals.includes('batterRun')) continue
      const board = state.index.at(e.ms)
      const side = pitch ? opposite(board.side) : board.side
      if (filter !== 'both' && side !== filter) continue
      const names = identify(d.analysis.lineup ?? [], board)
      const label = pitch ? '투수' : '타자'
      const name = pitch
        ? board.pitcher && !names.pitcherAmbiguous && names.pitcher
        : board.batter && !names.ambiguous && names.batter
      const no = pitch ? names.pitcherNo : names.no
      const who = name ? name + (no ? ' #' + no : '') : '이름 미확인'
      const team = side ? teamName(d, side) : '팀 미확인'
      const key = team + ' · ' + label + ' · ' + who
      const group = found.get(key) ?? []
      group.push({
        ms: e.ms,
        label:
          (e.review === 'accept' ? '확인 · ' : '후보 · ') +
          (pitch ? '투구' : e.kind === 'swing' ? '스윙' : e.kind === 'bunt' ? '번트 자세' : '1루 출발')
      })
      found.set(key, group)
    }
  }
  return found
}

export function showProfiles(parent, d, state, side, seek) {
  parent.append(node('h3', '선수별 특징'))
  const rows = profiles(d, state, side)
  if (rows.length) {
    parent.append(node('p', d.game ? '경기 기록 기준' : '직접 기록한 타석과 주자 성적 기준', 'hint'))
    for (const row of rows) {
      const card = node('section', null, 'coachRow')
      card.append(
        node('h4', row.team + ' · ' + row.role + ' · ' + row.name + (row.no ? ' #' + row.no : '')),
        node('p', row.summary)
      )
      const links = node('div', null, 'evidenceLinks')
      for (const p of row.links) links.append(seekLink(p.ms, outcomes[p.code], seek))
      if (row.links.length) card.append(links)
      parent.append(card)
    }
  } else parent.append(node('p', '확인된 타석이 쌓이면 타자와 투수 성적을 표시합니다.', 'hint'))
  if (d.game) return
  const groups = motionProfiles(d, state, side)
  if (groups.size) {
    parent.append(
      node('h4', '영상에서 보인 동작'),
      node('p', '자막으로 확인된 이름만 연결합니다. 이름 미확인은 여러 선수일 수 있습니다.', 'hint')
    )
    for (const [key, events] of groups) {
      const box = node('details', null, 'coachRow')
      box.open = groups.size <= 3 && events.length < 5
      box.append(node('summary', key + ' · ' + events.length + '건'))
      const links = node('div', null, 'evidenceLinks')
      for (const e of events) links.append(seekLink(e.ms, e.label, seek))
      box.append(links)
      parent.append(box)
    }
  }
}

export function showScenes(parent, state, side, seek, pager) {
  const cards = state.cards.filter(
    (card) => side === 'both' || card.events.some((e) => state.index.at(e.ms).side === side)
  )
  const plays = state.plays.filter((p) => side === 'both' || p.side === side)
  const items = [...cards.map((card) => ({ ms: card.start, card })), ...plays.map((p) => ({ ms: p.ms, p }))].sort(
    (a, b) => b.ms - a.ms
  )
  parent.append(node('h3', '장면 리뷰 · ' + items.length + '건'))
  if (side !== 'both') parent.append(node('p', '선택한 팀의 공격 시점 기준', 'hint'))
  if (!items.length)
    parent.append(node('p', '현재 시각까지 확인된 장면이 없습니다. 다음 장면으로 이동해 보세요.', 'hint'))
  let visible = items
  // Keep exports complete. Only the interactive list is paged.
  if (pager && items.length > 12) {
    const pages = Math.ceil(items.length / 12)
    const n = Math.max(0, Math.min(pages - 1, pager.index))
    const newer = node('button', '최근 장면', 'small'),
      older = node('button', '이전 장면', 'small')
    newer.dataset.page = 'newer'
    older.dataset.page = 'older'
    newer.disabled = n === 0
    older.disabled = n === pages - 1
    newer.onclick = () => pager.turn(n - 1)
    older.onclick = () => pager.turn(n + 1)
    const controls = node('div', null, 'group')
    controls.append(newer, node('span', n + 1 + ' / ' + pages), older)
    parent.append(controls)
    visible = items.slice(n * 12, n * 12 + 12)
  }
  for (const { card, p, ms } of visible) {
    const box = node('section', null, 'coachRow')
    if (card) {
      box.append(seekLink(ms, card.title, seek), node('p', card.why))
      const steps = node('div', null, 'evidenceLinks')
      for (const step of card.steps) steps.append(seekLink(step.ms, step.label, seek))
      box.append(steps, node('small', [card.badge, card.insight].filter(Boolean).join(' · ')))
    } else {
      box.append(
        seekLink(
          ms,
          p.inning + '회' + (p.side === 'away' ? '초' : '말') + ' · ' + p.batter + ' · ' + outcomes[p.code],
          seek
        )
      )
      if (p.note) box.append(node('p', p.note))
    }
    parent.append(box)
  }
}

const csvCell = (v) => {
  const raw = String(v ?? '')
  const safe = /^[\s\u0000-\u001f]*[=+@\-]/.test(raw) ? "'" + raw : raw
  return '"' + safe.replaceAll('"', '""') + '"'
}
export function exportSheet(kind, d, state) {
  let records
  if (kind === 'plans')
    records = [
      [
        '적용 시각',
        '종료 시각',
        '팀',
        '작전',
        '목표(%)',
        '허용 시간(초)',
        '충족',
        '근거',
        '후보',
        '비율(%)',
        '코치 메모',
        '가정한 수비 배치(좌우 / 깊이)'
      ],
      ...state.rows.map(({ plan: p, end, ok, n, candidates, rate }) => [
        stamp(p.ms),
        end == null ? '' : stamp(end),
        teamName(d, p.side),
        gamePlans[p.kind].name,
        p.target,
        gamePlans[p.kind].timed ? p.limitMs / 1000 : '',
        ok,
        n,
        candidates,
        rate,
        p.note,
        formationLabel(p.field)
      ])
    ]
  else if (kind === 'players')
    records = [
      ['팀', '역할', '선수', '등번호', '특징'],
      ...profiles(d, state).map((r) => [r.team, r.role, r.name, r.no, r.summary])
    ]
  else if (d.game)
    records = [
      ['회', '공격', '타자', '투수', '결과'],
      ...d.events.map((e) => [e.inning + e.half, e.team, e.batter, e.pitcher, e.outcome])
    ]
  else
    records = [
      ['시각', '분류', '내용', '근거'],
      ...[
        ...state.cards.map((c) => [c.start, c.badge, c.title, c.why]),
        ...state.plays.map((p) => [p.ms, '직접 기록', p.batter + ' · ' + outcomes[p.code], p.note])
      ]
        .sort((a, b) => a[0] - b[0])
        .map(([ms, ...cells]) => [stamp(ms), ...cells])
    ]
  return '\ufeff' + records.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
