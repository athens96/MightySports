import { confirmedResult, resultLabels } from './court-result.mjs'
import { designPanel } from './court-design.mjs'
import { replayMenu } from './court-desk.mjs'
import { clock, currentFrame } from './court-schema.mjs'
import { meter, percent, seconds, located, one } from './court-math.mjs'
import { courtWatch } from './court-watch.mjs'
import { eventNames, verdictNames, rallySummary, screenSummary } from './court-analysis.mjs'
import { phasesTennis } from './court-tennis.mjs'
import { optionReason } from './court-hoops.mjs'
import { planFields, planFor, presets } from './court-plan.mjs'

function kit(doc) {
  const n = (tag, text, cls = '') => {
    const a = doc.createElement(tag)
    if (text != null) a.textContent = text
    if (cls) a.className = cls
    return a
  }
  const box = (cls, ...list) => {
    const a = n('div', null, cls)
    a.append(...list)
    return a
  }
  const b = (x) => n('b', x)
  const muted = (x) => n('p', x, 'muted')
  const tag = (x, c) => n('span', x, 'tag ' + c)
  const btn = (text, cb, id = '', cls = '', pressed = null) => {
    const a = n('button', text, cls)
    if (id) a.id = id
    if (pressed != null) a.setAttribute('aria-pressed', String(pressed))
    a.onclick = cb
    return a
  }
  const select = (values, value, id = '') => {
    const a = n('select')
    if (id) a.id = id
    for (const [k, v] of values) {
      const opt = n('option', v)
      opt.value = k
      a.append(opt)
    }
    a.value = value
    return a
  }
  const input = (label, control) => {
    const a = n('label', label)
    a.append(control)
    return a
  }
  const metrics = (pairs) => box('numbers', ...pairs.map(([label, text]) => box('', n('span', label), b(text))))
  const note = (title, text) => box('info-box', b(title), n('p', text))
  return { n, box, b, muted, tag, btn, select, input, metrics, note }
}
const quick = (kind) => !['pass', 'stroke', 'change', 'landing', 'serve'].includes(kind)

export function renderEvents(doc, s, act) {
  const { n, b, box, muted, tag, btn } = kit(doc)
  const $ = (id) => doc.getElementById(id)
  const filter = $('eventFilter').value
  // Only the index is pinned to the reviewed range. The right-hand evidence
  // and all player/target statistics stay limited to the actual playhead.
  const all = s.browse
    ? s.history.events.filter((e) => e.t >= s.browse.from && e.known <= s.browse.to + 1e-7)
    : s.report.reviewed
  $('unpin').hidden = !s.browse
  if (s.browse)
    $('unpin').textContent = '목록 ' + clock(s.browse.from) + ' – ' + clock(s.browse.to) + ' · 현재까지로 변경'
  const list = all
    .filter((e) => {
      if (s.confirmed && e.verdict !== 'keep') return false
      if (filter === 'all') return true
      if (filter === 'patterns') return quick(e.kind)
      if (filter === 'side') return e.side === s.side
      return e.verdict === filter
    })
    .reverse()
  replayMenu(doc, s, act, list)
  const current = list.findIndex((e) => e.key === s.eventKey)
  const size = 8
  if (s.followCard && current >= 0) s.page = Math.floor(current / size)
  s.followCard = false
  const end = Math.max(0, Math.ceil(list.length / size) - 1)
  const page = (s.page = Math.min(s.page, end))
  $('nEvents').textContent = String(list.length)
  $('prevEvent').disabled = !list.length || current >= list.length - 1
  $('nextEvent').disabled = current <= 0
  $('prevEvent').onclick = () => act.evt(list[current + 1])
  $('nextEvent').onclick = () => act.evt(list[current - 1])
  $('events').replaceChildren(
    ...list.slice(page * size, page * size + size).map((e) => {
      const a = btn('', () => act.evt(e), '', 'event-btn', s.eventKey === e.key)
      a.dataset.event = e.key
      const v = tag(verdictNames[e.verdict], e.verdict)
      const who = s.history.rev.alias.get(e.id) || e.id
      a.append(
        box('row', n('time', clock(e.t)), v),
        b(e.title),
        n('small', e.side + ' · ' + who + (e.to ? ' → ' + (s.history.rev.alias.get(e.to) || e.to) : ''))
      )
      return a
    })
  )
  if (!list.length)
    $('events').append(
      muted(
        all.length
          ? '필터에 맞는 장면이 없습니다.'
          : '현재 시각까지 판정한 장면이 없습니다. 재생하거나 전체 결과를 확인하세요.'
      )
    )
  const pages = $('eventPages')
  pages.replaceChildren()
  if (end) {
    const back = btn('이전', () => act.page(page - 1), '', 'link')
    back.disabled = !page
    const next = btn('다음', () => act.page(page + 1), '', 'link')
    next.disabled = page === end
    pages.append(back, n('span', page + 1 + ' / ' + (end + 1)), next)
  }
  const marks = doc.createDocumentFragment(),
    duration = Math.max(0.1, s.history.record.duration - s.start)
  const seen = new Set()
  for (const q of list) {
    const at = Math.round((1000 * (q.known - s.start)) / duration)
    if (seen.has(at)) continue
    seen.add(at)
    const line = n('i')
    line.style.left = at / 10 + '%'
    marks.append(line)
  }
  $('pips').replaceChildren(marks)
}

export function renderPanel(doc, s, act) {
  const { n, box, b, muted, tag, btn, select, input, metrics, note } = kit(doc)
  const $ = (id) => doc.getElementById(id)
  const { history: h, report: r, side, panel } = s
  const { record: d, rev } = h
  const { sport } = d
  const basket = sport === 'basketball'
  const node = $('insight')
  const bottom = $('panelBottom')
  const g = r.context
  const name = (id) => rev.alias.get(id) || id || '미확인'
  const club = (code) => (code === 'A' ? d.teams[0] : code === 'B' ? d.teams[1] : '팀 미확인')
  const currentPlayer = one(r.now, s.player)
  const members = r.players.filter((p) => p.side === s.side)
  const event = s.eventKey ? r.reviewed.find((e) => e.key === s.eventKey) : r.events.at(-1)
  const selectPlayer = () => {
    const choices = select(
      [['', '선수 선택'], ...r.now.players.map((p) => [p.id, club(p.side) + ' · ' + name(p.id)])],
      currentPlayer?.id || '',
      'actor'
    )
    choices.onchange = () => act.focus(choices.value, 'review')
    return choices
  }
  node.replaceChildren()
  bottom.replaceChildren()
  for (const button of doc.querySelectorAll('[data-panel]'))
    button.setAttribute('aria-pressed', String(button.dataset.panel === panel))
  const actions = (...children) => box('actions' + (children.length === 3 ? ' three' : ''), ...children)
  const editButton = (text, handler, id, cls, pressed) => {
    const el = btn(text, handler, id, cls, pressed)
    el.disabled = !!s.job
    return el
  }
  const move = (t) => () => act.goto(t)
  if (panel === 'tactics' && r.now.status === 'unmapped' && !s.eventKey) {
    const cue = courtWatch(h, r.now.t, '', s.confirmed)
    const ball = r.now.ball
    const zone = !ball ? '탐색 중' : ball.u < 1 / 3 ? '왼쪽' : ball.u > 2 / 3 ? '오른쪽' : '가운데'
    node.append(
      n('h2', '화면 위치 추적'),
      metrics([
        ['현재 선수', r.now.players.length + '명'],
        ['화면 속 공', zone]
      ]),
      muted(screenSummary(r.coverage.screen))
    )
    if (cue.phase) node.append(note(cue.phase, cue.next))
    if (!r.now.players.length && !ball) node.append(muted('영상에서 코트와 선수가 크게 보이도록 재생해 보세요.'))
    node.append(
      note(
        d.config.autoCourt ? '코트 선을 찾고 있습니다' : '화면 좌표 모드',
        d.config.autoCourt
          ? '코트 선이 확인되면 거리와 전술 분석을 자동으로 시작합니다.'
          : '거리와 전술을 보려면 설정에서 코트 자동 탐색을 켜세요.'
      )
    )
  } else if (panel === 'tactics') {
    if (event) {
      const e = event
      const evidence = n('section')
      evidence.id = 'evidence'
      evidence.append(
        box('row', n('h2', e.title), tag(verdictNames[e.verdict], e.verdict)),
        box(
          'status-line',
          n('span', club(e.side), 'flag'),
          b(name(e.id) + (e.to ? ' → ' + name(e.to) : '')),
          ...(e.rally ? [tag('랠리 ' + e.rally + '구', 'ok')] : [])
        ),
        box('when', box('', n('small', '장면'), b(clock(e.t))), box('', n('small', '수집'), b(clock(e.known)))),
        actions(
          btn('구간 재생', () => act.clip(e), 'replaySegment', 'primary'),
          btn(
            e.pass
              ? '패스 출발 ' + clock(e.pass.release)
              : e.exchange
                ? '첫 타점 ' + clock(e.exchange.sent)
                : e.gap
                  ? '공백 전 ' + clock(e.gap.before)
                  : '출발 위치 비교',
            () => act.compare(e),
            'compare',
            '',
            s.compare === true && s.eventKey === e.key
          )
        )
      )
      if (e.gap) {
        evidence.lastChild.append(
          btn(
            '공백 후 ' + clock(e.gap.after),
            () => act.compare(e, null, 'arrival'),
            'arrival',
            '',
            s.compare === 'arrival' && s.eventKey === e.key
          )
        )
        evidence.lastChild.classList.add('pass-actions')
        evidence.append(
          muted(
            e.verdict === 'keep'
              ? '수동 패스로 1회 반영했습니다. 수신 공간과 파생 전술은 집계하지 않습니다.'
              : '검토 전까지 패스 및 전술 지표에서 제외합니다.'
          )
        )
      }
      if (e.exchange) {
        const q = e.exchange
        const arrival = btn(
          '상대 타점 ' + clock(q.received),
          () => act.compare(e, null, 'arrival'),
          'arrival',
          '',
          s.compare === 'arrival' && s.eventKey === e.key
        )
        evidence.lastChild.append(arrival)
        evidence.lastChild.classList.add('pass-actions')
        const phase = phasesTennis[q.phase]
        const kind = q.usable ? eventNames[q.kind] : '코스 보류'
        evidence.append(
          box(
            'row',
            b(phase + ' · ' + (q.previous ? eventNames[q.previous] + ' → ' : '') + kind),
            n('small', seconds(q.seconds))
          ),
          metrics([
            ['상대 횡이동', meter(q.receiverMove)],
            ...(d.config.match === 'singles' ? [['복귀 오차', meter(q.miss)]] : []),
            ['공 표본 비율', percent(q.coverage)],
            ['최대 관측 공백', seconds(q.gap)]
          ]),
          muted(
            q.bothMarked
              ? '직접 지정한 두 타점을 사용했습니다.'
              : '두 타점의 선수 위치를 연결합니다. 복귀 오차는 상대 타점 당시 각도 기준선과의 좌우 거리입니다.'
          )
        )
        if (s.compare === 'arrival' && s.eventKey === e.key && q.usable)
          evidence.append(
            muted('하늘색 점선은 상대의 위치 변화입니다. 연두색 십자는 단식에서 계산한 복귀 기준점입니다.')
          )
      }
      if (e.pass) {
        const p = e.pass
        const landing = btn(
          '수신 ' + clock(p.received),
          () => act.compare(e, null, 'arrival'),
          'arrival',
          '',
          s.compare === 'arrival' && s.eventKey === e.key
        )
        evidence.lastChild.append(landing)
        evidence.lastChild.classList.add('pass-actions')
        const change =
          p.closing == null
            ? ''
            : Math.abs(p.closing) < 0.05
              ? ' · 간격 유지'
              : ' · ' + meter(Math.abs(p.closing)) + (p.closing > 0 ? ' 좁아짐' : ' 넓어짐')
        evidence.append(
          box('row', b(name(p.from) + ' → ' + name(p.to)), n('small', '수신자 이동 ' + meter(p.moved) + change)),
          metrics([
            ['출발 간격 · ' + name(p.initialMark), meter(p.initialSpace)],
            ['수신 간격 · ' + name(p.finalMark), meter(p.arrivalSpace)]
          ]),
          muted(
            p.arrivalSpace == null
              ? '수비 3명 미만으로 수신 간격을 보류했습니다.'
              : '패스를 받는 선수와 각 시각에 가장 가까운 수비 사이의 거리입니다.'
          )
        )
      }
      const proof = n('ul', null, 'proof')
      proof.append(...e.evidence.map((q) => n('li', q)))
      evidence.append(proof, note('다시 볼 선택', e.advice))
      if (e.options?.length) {
        const list = box('list')
        const options = e.options
        const actual = e.pass?.to ?? e.to
        const picks = options.filter((o, i) => i < 2 || o.id === actual)
        for (const o of picks) {
          const label = (o.id === actual ? '관측된 수신자' : '다른 선택') + ' · ' + name(o.id)
          const a = btn('', () => act.compare(e, o.id), '', 'row-button', s.choice === o.id && s.compare)
          a.append(b(label), n('small', optionReason(o)))
          list.append(a)
        }
        evidence.append(list, muted('경로 여유는 출발 시점에 보인 수비와 직선 경로 사이의 최소 거리입니다.'))
      }
      const verdict = (value) => () => act.add({ type: 'verdict', key: e.key, value }, e.key)
      evidence.append(
        actions(
          editButton(e.gap ? '패스로 확인' : '확인', verdict('keep'), 'accept', '', e.verdict === 'keep'),
          editButton('제외', verdict('reject'), 'reject', 'danger', e.verdict === 'reject'),
          editButton('후보로', verdict('pending'), 'pending', '', e.verdict === 'pending')
        )
      )
      node.append(evidence)
    } else {
      node.append(n('h2', g.label), n('p', g.why))
      if (r.now.status !== 'play') node.append(muted('코트 좌표를 확인한 구간에서만 전술을 제안합니다.'))
      else if (!r.events.length)
        node.append(
          muted('현재 구간에 조건이 충족된 전술이 없습니다. 정정 탭에서 관측한 장면을 메모할 수 있습니다.')
        )
    }
    if (basket && g.shape)
      node.append(
        metrics([
          ['공격 폭', meter(g.shape.width)],
          ['동료 최소 간격', meter(g.shape.minSpace)],
          ['전방 인원', g.shape.front == null ? '–' : g.shape.front + '명'],
          ['볼 수비 거리', meter(g.pressure)]
        ])
      )
    if (!basket)
      node.append(
        metrics([
          ['네트까지', meter(g.shape.distance)],
          [
            d.config.match === 'doubles' ? '파트너 좌우 간격' : '중앙에서',
            meter(g.shape.spread ?? g.shape.center)
          ],
          ['관측 타구', r.events.filter((e) => ['stroke', 'serve'].includes(e.kind)).length + '회'],
          ['최장 연결', r.events.reduce((n, e) => Math.max(n, e.rally || 0), 0) + '구']
        ])
      )
    if (!basket) {
      const list = box('list')
      list.id = 'exchangeList'
      const stats = rallySummary(r.exchanges, side)
      const recent = r.events
        .filter((q) => q.exchange && q.side === side)
        .slice(-6)
        .reverse()
      for (const e of recent) {
        const q = e.exchange
        const link = btn('', () => act.evt(e), '', 'row-button', s.eventKey === e.key)
        link.dataset.exchange = e.key
        link.disabled = !!s.job
        link.append(
          b(clock(q.sent) + ' · ' + e.title),
          n('small', phasesTennis[q.phase] + ' · 상대 횡이동 ' + meter(q.receiverMove))
        )
        list.append(link)
      }
      const download = btn('양 팀 타구 CSV', act.exchangeCsv, 'exchangeCsv')
      download.disabled = !r.exchanges.length
      node.append(
        box('row', n('h2', club(side) + ' 타구 비교'), download),
        metrics([
          ['대각선 / 직선 / 그 외', [stats.cross, stats.line, stats.middle].join(' / ')],
          ['코스 전환', stats.changed + ' / ' + stats.compared],
          ['평균 상대 횡이동', meter(stats.receiverMean) + ' · ' + stats.movements + '회'],
          ['보류', stats.held + '회']
        ]),
        muted('서브를 제외한 코스입니다. 직선과 대각선 사이의 전환을 셉니다. 아래는 최근 교환 최대 6개입니다.'),
        list
      )
    }
    if (g.options?.length && !event?.options?.length)
      node.append(note('현재 패스 선택지', name(g.options[0].id) + ' · ' + optionReason(g.options[0])))
  }

  if (panel === 'plan') {
    const { config, since, previous } = r.plan
    const pair = d.config.match === 'doubles'
    const menu = select(
      Object.entries(presets[sport])
        .filter(([k]) => k !== 'pair' || pair)
        .map(([k, p]) => [k, p.name]),
      config.preset,
      'preset'
    )
    menu.onchange = () => act.plan(planFor(sport, menu.value))
    const settings = box('twocol')
    for (const [key, [text, min, max, step, unit]] of Object.entries(planFields[sport])) {
      if (!basket && key === (pair ? 'offset' : 'spread')) continue
      const a = n('input')
      a.type = 'number'
      a.min = min
      a.max = max
      a.step = step
      a.value = config[key]
      a.dataset.field = key
      a.onchange = () => {
        if (a.reportValidity() && a.value !== '') act.plan({ ...config, [key]: Number(a.value) })
      }
      settings.append(input(text + ' (' + unit + ')', a))
    }
    const split = btn('여기서 새 계획', () => act.plan(config, true), 'planSplit', 'primary')
    split.disabled = r.now.t <= since
    const begin = btn(clock(since) + '부터', move(since), 'planBegin', 'link')
    begin.disabled = !!s.job
    const period = box('row', begin, split)
    node.append(
      box(
        'row',
        n('h2', '계획 이행'),
        tag(
          r.plan.ready ? Math.round(r.plan.score * r.plan.ready) + ' / ' + r.plan.ready + ' 달성' : '표본 대기',
          'ok'
        )
      ),
      designPanel(doc, s, act, { box, n, b, btn, muted }),
      period,
      muted('목표 수정은 현재 구간에 적용됩니다. 작전을 바꿀 때 먼저 구간을 나누세요.'),
      input(club(side) + ' · 훈련 목표', menu),
      settings
    )
    if (previous) {
      const reach = btn('직전 구간 ' + clock(previous.since), move(previous.since), 'planPrevious', 'link')
      reach.disabled = !!s.job
      node.append(reach, muted('직전 구간을 현재 목표로 다시 계산했습니다. 비교는 관측한 비율의 차이입니다.'))
    }
    const fmt = (v, unit) => (unit === '초' ? v.toFixed(1) : v) + unit
    for (const [i, x] of r.plan.rows.entries()) {
      const progress = n('progress')
      progress.max = 1
      progress.value = x.ratio || 0
      progress.className = x.met === false ? 'low' : ''
      progress.setAttribute('aria-label', x.title)
      const row = box(
        'progress-row',
        box(
          'row',
          b(x.title + ' · ' + percent(x.ratio)),
          tag(x.ready ? (x.met ? '달성' : '미달') : '표본 부족', x.ready ? (x.met ? 'ok' : 'warn') : 'pending')
        ),
        progress,
        n('small', x.label + ' · 목표 ' + percent(x.target)),
        n(
          'small',
          fmt(x.ok, x.unit) + ' / ' + fmt(x.total, x.unit) + (x.skip ? ' · 보류 ' + fmt(x.skip, x.unit) : '')
        ),
        muted(x.guide)
      )
      const earlier = previous?.rows[i]
      if (earlier) {
        const change =
          x.delta == null ? '비교 표본 부족' : (x.delta > 0 ? '+' : '') + (100 * x.delta).toFixed(1) + '%p'
        row.append(
          n(
            'small',
            '직전 구간 ' + percent(earlier.ratio) + ' · ' + fmt(earlier.total, earlier.unit) + ' 관측 · ' + change
          )
        )
      }
      const controls = box('toolbar')
      if (x.firstMiss != null) controls.append(btn('첫 미달 ' + clock(x.firstMiss), move(x.firstMiss), '', 'link'))
      if (x.firstHit != null) controls.append(btn('첫 달성 ' + clock(x.firstHit), move(x.firstHit), '', 'link'))
      row.append(controls)
      node.append(row)
    }
    node.append(
      muted(
        '시간은 1초 이상, 장면은 3회 이상 관측하면 목표 달성 여부를 표시합니다. 확인 필터는 장면 단위 지표에 적용됩니다.'
      )
    )
    const footer = box('toolbar', btn('현재까지 양 팀 계획 CSV', act.plansCsv, 'savePlans'))
    if (since > d.frames[0]?.t) footer.append(btn('이 구간을 직전 계획에 합치기', act.merge, 'planMerge', 'link'))
    node.append(footer)
  }
  if (panel === 'players') {
    const chosen = r.players.find((p) => p.id === s.player)
    const make = (p) => {
      const button = btn(name(p.id), () => act.focus(p.id, 'players'), '', 'side-' + p.side, p.id === s.player)
      button.dataset.player = p.id
      button.title = p.side + ' · ' + p.id + ' · ' + seconds(p.seconds)
      return button
    }
    const visible = new Set(r.now.players.map((p) => p.id))
    const sorter = (a, b) => Number(visible.has(b.id)) - Number(visible.has(a.id))
    const own = members.sort(sorter),
      unknown = r.players.filter((p) => p.side === '?').sort(sorter)
    node.append(box('row', n('h2', '선수별 관측'), tag(members.length + '개 추적 ID', '')))
    if (!r.players.length) node.append(muted('현재 구간에서 선수가 검출되지 않았습니다.'))
    else {
      const ids = [...own, ...unknown]
      node.append(box('labels', ...ids.slice(0, 12).map(make)))
      if (ids.length > 12 || !ids.length || chosen?.side !== side) {
        const menu = select(
          [
            ['', '추적 ID 찾기'],
            ...r.players.map((p) => [p.id, p.side + ' · ' + name(p.id) + ' / ' + clock(p.first)])
          ],
          chosen?.id || '',
          'findPlayer'
        )
        menu.onchange = () => act.focus(menu.value, 'players')
        node.append(menu)
      }
    }
    if (chosen) {
      const p = chosen
      const observed = basket
        ? [
            ['제어 관측', seconds(p.controls)],
            ['패스 송신 / 수신', p.sent + ' / ' + p.received],
            ['수비 1.5m 이내', p.pressured + ' / ' + p.pressureChecks],
            ['위치 표본', p.observed + '개']
          ]
        : [
            ['타구 수', p.strokes + '회'],
            ['네트 근처', seconds(p.netSeconds)],
            ['바깥쪽 위치', percent(p.observed ? p.flanks / p.observed : null)],
            ['위치 표본', p.observed + '개']
          ]
      const alias = n('input')
      alias.id = 'alias'
      alias.value = rev.alias.get(p.id) || p.id
      alias.maxLength = 36
      const team = select(
        [
          ['A', club('A')],
          ['B', club('B')],
          ['?', '팀 미확인']
        ],
        p.side,
        'assignTeam'
      )
      const changes = () => {
        const edits = []
        if (alias.value.trim() && alias.value.trim() !== name(p.id))
          edits.push({ type: 'alias', name: alias.value.trim(), id: p.id })
        if (team.value !== p.side) edits.push({ type: 'team', side: team.value, id: p.id })
        if (edits.length) act.add(edits)
      }
      node.append(
        box('row', b(name(p.id)), tag(club(p.side), '')),
        metrics([
          ...(p.observed
            ? [['관측 시간', seconds(p.seconds)], ['이동 추정', meter(p.travel)], ...observed]
            : [['화면 관측', p.count + '장'], ['코트 위치', '미확인']])
        ]),
        actions(btn('첫 관측', move(p.first)), btn('최근 위치', move(p.lastAt))),
        box('twocol', input('선수 이름 또는 번호', alias), input('소속팀', team)),
        editButton('이 추적 ID 정정', changes, 'savePlayer')
      )
      const details = box('list')
      if (!basket) {
        const q = rallySummary(r.exchanges, p.side, p.id)
        node.append(
          metrics([
            ['서브 이후 응답 확인', q.serves + '회'],
            ['코스 전환', q.changed + ' / ' + q.compared],
            ['평균 상대 횡이동', meter(q.receiverMean) + ' · ' + q.movements + '회'],
            ...(d.config.match === 'singles'
              ? [['평균 복귀 오차', meter(q.errorMean) + ' · ' + q.recoveries + '회']]
              : [])
          ])
        )
      }
      for (const [kind, count] of Object.entries(p.actions)) {
        const last = r.events.findLast((e) => e.kind === kind && e.id === p.id)
        details.append(
          btn(eventNames[kind] + ' ' + count + '회 · ' + clock(last.t), () => act.evt(last), '', 'row-button')
        )
      }
      if (details.childNodes.length) node.append(details)
    }
    node.append(
      muted(
        '같은 선수가 가림이나 화면 전환 뒤 다른 ID로 잡힐 수 있습니다. 이동은 관측된 위치만 연결한 근사값입니다.'
      )
    )
  }
  if (panel === 'review') {
    const f = r.now
    const can = f.status === 'play'
    const by =
      (type, id, more = {}) =>
      () =>
        act.add({ type, id, t: f.t, ...more })
    const choose = selectPlayer()
    choose.disabled = !!s.job
    node.append(box('row', n('h2', '표본 정정'), tag(clock(f.t), '')), choose)
    if (can) {
      if (currentPlayer) {
        const id = currentPlayer.id
        const mark = editButton(basket ? '공 제어' : '타구', by(basket ? 'control' : 'stroke', id), 'markControl')
        const opt = editButton(
          '위치 찍기',
          () => act.pick('position', id),
          'setPosition',
          '',
          s.pick?.type === 'position'
        )
        if (basket) node.append(actions(mark, opt))
        else node.append(actions(mark, editButton('서브', by('stroke', id, { serve: true }), 'markServe'), opt))
      }
      const clear = editButton('접촉 지우기', by(basket ? 'control' : 'stroke', null), 'clearContact')
      if (basket) {
        const direction = select(
          [
            [0, '방향 미정'],
            [1, 'A팀 → 오른쪽'],
            [-1, 'A팀 ← 왼쪽']
          ],
          f.attack,
          'dir'
        )
        direction.disabled = !!s.job
        direction.onchange = () => act.add({ type: 'direction', sign: +direction.value, t: f.t })
        node.append(clear, input('이 시각부터 공격 방향', direction))
      } else
        node.append(
          actions(
            clear,
            editButton('착지 찍기', () => act.pick('landing'), 'setLanding', '', s.pick?.type === 'landing')
          )
        )
    } else node.append(muted('코트 보정이 된 유효 표본에서만 위치·접촉을 정정할 수 있습니다.'))
    if (s.pick)
      node.append(
        n(
          'p',
          '코트에서 ' +
            (s.pick.type === 'landing' ? '공의 착지점' : '선수의 발 위치') +
            '을 누르세요. 다시 누르면 취소됩니다.',
          'command'
        )
      )
    if (can && !s.job && !s.playing && !s.compare) {
      const result = d.notes.find(q => q.t === f.t && confirmedResult(sport, q))
      const choices = Object.entries(resultLabels[sport]).map(([key, label]) =>
        btn(label, () => act.result(key), 'result-' + key, '', result?.side === side && result.text === label))
      if (result) choices.push(btn('표시 취소', () => act.result(), 'clearResult'))
      node.append(n('h3', club(side) + ' · 결과 확인'), muted('직접 확인한 결과만 이 시각의 메모로 저장하세요.'), actions(...choices))
    }
    const ignore = n('input')
    ignore.type = 'number'
    ignore.id = 'skipTo'
    ignore.min = f.t
    ignore.step = 'any'
    ignore.max = d.duration
    ignore.value = Math.min(d.duration, Number((f.t + 1).toFixed(4)))
    const skip = editButton(
      '구간 제외',
      () => {
        if (ignore.reportValidity() && ignore.value !== '') act.add({ type: 'ignore', t: f.t, end: +ignore.value })
      },
      'ignore',
      'danger'
    )
    node.append(
      box('twocol', input('제외 종료 (초)', ignore), skip),
      muted('제외한 구간을 가로지르는 전술은 연결하지 않습니다. 정정은 한 건씩 되돌릴 수 있습니다.')
    )
    const text = n('textarea')
    text.id = 'note'
    text.placeholder = '예상한 움직임과 달랐던 이유를 적어 두세요.'
    text.maxLength = 1200
    text.rows = 3
    text.value = s.draft || ''
    text.oninput = () => {
      s.draft = text.value
    }
    node.append(
      n('hr'),
      input('코치 메모 · ' + clock(s.time), text),
      btn('이 시각에 메모', () => act.note(s.time, text.value.trim()), 'addNote', 'primary')
    )
    const notes = box('list')
    for (const q of [...r.notes].reverse().slice(0, 50)) {
      const a = btn('', move(q.t), '', 'row-button')
      a.append(n('small', clock(q.t) + ' · ' + (q.id ? name(q.id) : club(q.side))), b(q.text))
      notes.append(a)
    }
    node.append(notes)
  }
  if (panel === 'quality') {
    const c = r.coverage
    node.append(
      n('h2', '관측 범위'),
      ...(c.screen.samples ? [n('p', screenSummary(c.screen))] : []),
      metrics([
        ['코트 보정', percent(c.mapRate)],
        [c.screen.samples ? '보정 구간 공 관측' : '공 관측', percent(c.ballRate)],
        ['팀 분류', percent(c.teamRate)],
        ['접촉 근거', percent(c.controlRate)],
        ['유효 연결', seconds(c.observed)],
        ['표본 / 초', c.hz?.toFixed(1) || '–']
      ]),
      muted(
        '전체 ' +
          c.samples +
          '개 중 코트 좌표 ' +
          c.mapped +
          '개, 보정된 장면에서 공 ' +
          c.ball +
          '개를 관측했습니다. 이 비율은 탐지 정확도와 다릅니다.'
      ),
      note(
        '공백 ' + c.gaps + '회 · 공 미관측 최장 ' + seconds(c.longest),
        '장면 전환과 표본 누락이 길면 추적을 끊습니다. 원본에서 공을 확인하고 정정 탭에서 접촉 시각을 보완하세요.'
      )
    )
    if (c.missing.length)
      node.append(
        b('공이 가려진 구간'),
        box(
          'list',
          ...c.missing.map((g) =>
            btn(clock(g.t) + ' – ' + clock(g.end) + ' · ' + seconds(g.length), move(g.t), '', 'row-button')
          )
        )
      )
    node.append(
      muted(
        basket
          ? '높이 뜬 공은 바닥 투영 오차가 커집니다. 슛 접근은 득점이나 슛 성공을 확정하지 않습니다.'
          : '상대 타점까지의 방향과 사람이 확인한 착지를 구분합니다. 득점과 인·아웃은 원본과 함께 확인하세요.'
      )
    )
  }
  const kept = r.reviewed.filter((e) => e.verdict === 'keep').length
  const skipped = r.reviewed.filter((e) => e.verdict === 'reject').length
  bottom.append(
    box('row', n('span', clock(r.from) + ' – ' + clock(s.time)), b('확인 ' + kept + ' · 제외 ' + skipped))
  )
}
