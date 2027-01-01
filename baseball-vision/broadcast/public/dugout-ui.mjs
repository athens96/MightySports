import { alignmentEditor } from './defense-editor.mjs'
import { get, put } from './analysis-view.mjs'
import { stamp } from './analysis.mjs'
import { withScorecard } from './game.mjs'
import { exampleRecord, gamePlans, planAt, setPlan, comparePlans, reviewEnd, planSides } from './dugout.mjs'
import {
  node,
  planGoal,
  resultText,
  seekLink,
  showGoals,
  showProfiles,
  showScenes,
  sourceLabel,
  teamName,
  teamTitle
} from './dugout-sheet.mjs'
import { baseballReport } from './dugout-report.mjs'
import { createPark, motionEnabled } from './park.mjs'
import { parkReading } from './park-names.mjs'
import { replayScene } from './park-scene.mjs'
import { includedEvents, visibleEvents } from './observations.mjs'
import { hardStops, upper } from './time-index.mjs'
import { motionEnd } from './pitcher-tail.mjs'
import { states } from './record.mjs'
import { outcomes } from './scoring.mjs'

const press = (b, on) => b.setAttribute('aria-pressed', String(on))
const selected = (id) => get(id).getAttribute('aria-pressed') === 'true'
const tabs = { now: 'coachNow', edit: 'coachEdit', players: 'coachPlayers', review: 'coachReview' }
const time = (ms, max) => Math.min(Math.max(0, Math.round(ms) || 0), max)
const currentHoldMs = 2200
const available = (e) => Math.max(e.ms, e.confirmed ?? 0, motionEnd(e))

export function createDugout({ analysis, inspect, example }) {
  const workspace = get('coachWorkspace'),
    main = workspace.closest('main')
  const buttons = workspace.querySelectorAll('[data-coach]')
  const teams = get('coachSides').querySelectorAll('[data-side]')
  const canvas = get('coachPark')
  const seek = get('coachSeek')
  let opened = null,
    d,
    ms = 0,
    end = 0,
    tab = 'now',
    side = 'both',
    state,
    entries = [],
    ages = [],
    events = [],
    lastKey
  let follow = false,
    playing = false,
    frameId,
    liveTimer,
    wall,
    origin
  let returnTo = null
  let review = null,
    liveFrame = null
  let park,
    defense = null
  const editor = alignmentEditor(get, (field) => {
    defense = field
    method()
    put('planNotice', '배치를 넣었습니다. 이 작전 적용을 눌러 계획을 저장하세요.')
  })
  const read = () => {
    const entry = analysis.deskSource()
    const sample = entry.live && example()
    const s = inspect()
    if (sample) {
      const demo = exampleRecord(sample, s.source)
      demo.analysis = { ...demo.analysis, ...entry.holder, lineup: s.lineup }
      entry.source = demo
      entry.save = () => withScorecard(demo)
    }
    entry.running = entry.live && s.running
    return entry
  }

  function adopt(entry) {
    opened = entry
    d = entry.source
    end = reviewEnd(d)
    const actions = d.analysis?.vision?.events ?? []
    events = includedEvents(actions)
    // Label transitions should never introduce extra seek destinations.
    ages = events.map((e) => ({ ms: motionEnd(e) + currentHoldMs + 1 })).sort((a, b) => a.ms - b.ms)
    const marks = new Set(actions.map(available))
    for (const p of d.analysis?.revisions ?? d.analysis?.plays ?? []) marks.add(p.known ?? p.ms)
    for (const p of d.analysis?.plans ?? []) marks.add(p.ms)
    entries = [...marks]
      .filter((t) => t > 0 && t <= end)
      .sort((a, b) => a - b)
      .map((ms) => ({ ms }))
    seek.max = end
    seek.disabled = !end
    get('coachPlay').disabled = get('coachSpeed').disabled = !end
    get('coachVideo').hidden = !entry.canSeek || !!d.game
    get('coachLive').hidden = !entry.running
    get('coachControls').hidden = !!d.game
    for (const b of teams) b.textContent = teamName(d, b.dataset.side)
    put('coachSource', sourceLabel(d) + (entry.running ? ' · 분석 중' : ''))
    put('coachTitle', teamTitle(d))
    lastKey = null
  }

  function chosenRows() {
    return state.rows.filter((r) => r.plan.side === side)
  }
  function currentPlan() {
    return d.analysis && planAt(d.analysis, side, ms)
  }
  function updateHead() {
    const p = currentPlan()
    const row = p && chosenRows().find((r) => r.ms === p.ms)
    put(
      'coachPlanName',
      p ? gamePlans[p.kind].name + ' · ' + planGoal(p) : d.game ? '기록으로 보는 경기' : '적용 중인 작전 없음'
    )
    put('coachVerdict', p ? resultText(row) : d.game ? d.game.score.join(' – ') : '작전 설계에서 목표를 정하세요')
  }
  function updateGuide() {
    const flat = canvas.dataset.camera === 'flat'
    const route = selected('coachArrows') && (tab === 'edit' ? get('planKind').value : currentPlan()?.kind)
    const zoomed = ['follow', 'pitch', 'real'].includes(canvas.dataset.camera)
    const ready = !zoomed && route && route !== 'stop'
    park?.scheme(ready ? route : null, ready ? (tab === 'edit' ? defense : currentPlan()?.field) : null)
    put(
      'coachGuide',
      [
        flat ? '위에서 본 바닥 위치' : '드래그·방향키로 회전 · Home으로 초기화',
        route && route !== 'stop' ? (zoomed ? '작전은 전체 시점에서 표시' : '보라색 점선은 작전 예시') : '',
        '점선 원은 추정 위치'
      ]
        .filter(Boolean)
        .join(' · ')
    )
    press(get('coachMapMode'), flat)
    press(get('coach3dMode'), !flat)
  }
  function camera(key) {
    const value = key === 'tilt' ? 'all' : ['follow', 'real'].includes(key) ? key : 'flat'
    canvas.querySelector('[data-viewpoint="' + value + '"]').click()
  }
  function pitchFrame() {
    if (d.game) return
    const span = state.index.spanAt(ms)
    const paused = hardStops.has(span?.kind)
    const scene = paused
      ? { ms, people: [], ball: [] }
      : follow && liveFrame
        ? liveFrame
        : replayScene(visibleEvents(events, d.spans, ms), ms, { smooth: playing && motionEnabled() })
    park.render(scene)
    const measured = !!(scene.people.length || scene.ball.length)
    put(
      'coachStatus',
      paused
        ? (states[span.kind] || '중단') + ' · 분석 제외'
        : measured
          ? '선수·공 위치는 추정값'
          : !end
            ? '영상을 분석하면 실제 관측 장면이 연결됩니다.'
            : '이 시각에는 확인된 위치가 없습니다.'
    )
  }

  function nowPanel(root) {
    if (d.game) {
      root.append(
        node('h2', teamTitle(d)),
        node('p', d.game.score.join(' – ') + ' · ' + d.game.date),
        node('p', '영상 시각이 없는 타석 기록입니다. 선수별 특징과 장면 리뷰에서 경기 흐름을 확인하세요.')
      )
      return
    }
    const p = currentPlan()
    const active = state.index.spanAt(ms)
    const muted = hardStops.has(active?.kind)
    const lastStop = state.index.stops.findLast((s) => s.end <= ms)
    const card =
      !muted &&
      state.cards.findLast(
        (c) =>
          c.end >= (lastStop?.end ?? 0) &&
          (side === 'both' ||
            c.events.some(
              (e) =>
                state.index.at(e.ms).side ===
                (p && gamePlans[p.kind].defense ? (side === 'away' ? 'home' : 'away') : side)
            ))
      )
    const live = card && ms <= card.end + currentHoldMs
    root.append(
      node('p', muted ? '분석 제외' : live ? '현재 전술' : card ? '직전 관측 장면' : '플레이 대기', 'coachKicker')
    )
    if (card) {
      root.append(
        node('h2', card.title),
        node('p', card.why),
        node('small', [card.badge, card.insight].filter(Boolean).join(' · '))
      )
      const jumps = node('div', null, 'evidenceLinks')
      for (const step of card.steps) jumps.append(seekLink(step.ms, step.label, move))
      root.append(jumps)
    } else
      root.append(
        node('h2', muted ? states[active.kind] || '중단 구간' : '확인된 움직임을 기다립니다'),
        node(
          'p',
          muted
            ? '이전 장면의 위치와 작전을 이어 붙이지 않습니다.'
            : end
              ? '다음 장면을 누르면 동작을 확인한 시각으로 이동합니다.'
              : '작전을 정하고 분석 화면에서 영상을 수집해 보세요.'
        )
      )
    const play = state.plays.findLast((a) => side === 'both' || a.side === side)
    if (play)
      root.append(
        node('h3', '최근 타석·주자 기록'),
        seekLink(play.ms, play.batter + ' · ' + outcomes[play.code], move)
      )
    if (p) {
      const row = chosenRows().find((r) => r.ms === p.ms)
      root.append(node('h3', '다시 볼 지점'), node('p', gamePlans[p.kind].hint))
      if (p.note) root.append(node('p', p.note, 'coachNote'))
      if (row?.items.length) {
        const item = row.items.at(-1)
        root.append(seekLink(item.ms, (item.candidate ? '후보 · ' : '') + item.label, move))
      }
    }
    const edit = node('button', p ? '작전과 근거 확인' : '작전 설계 열기', 'small')
    edit.onclick = () => choose('edit')
    root.append(edit)
  }

  function method() {
    const def = gamePlans[get('planKind').value],
      stop = get('planKind').value === 'stop'
    const timed = get('planLimit'),
      target = get('planTarget')
    timed.disabled = timed.parentElement.hidden = !def.timed
    target.disabled = target.parentElement.hidden = stop
    get('defenseTools').hidden = stop
    get('clearDefense').hidden = !defense
    put(
      'fieldState',
      defense ? '7명 수비 배치 · 작전 적용 시 저장' : '내·외야 포지션 7개를 직접 옮길 수 있습니다.'
    )
    put('planMethod', def.method + (side !== 'both' && !stop ? ' 팀을 확인할 수 없는 동작은 제외합니다.' : ''))
    put('applyPlan', stop ? '이 시점에 계획 종료' : '이 작전 적용')
    if (opened) updateGuide()
  }
  function edit(p) {
    if (p) {
      move(p.ms)
      get('planFrom').value = 'here'
    }
    const plan = p ?? currentPlan()
    get('planKind').value = plan?.kind ?? 'start'
    get('planLimit').value = ((plan?.limitMs ?? 500) / 1000).toFixed(2)
    get('planTarget').value = plan?.target ?? 80
    get('planNote').value = plan?.note ?? ''
    defense = plan?.field ?? null
    if (!p) get('planFrom').value = 'here'
    put('planNotice', '')
    method()
    if (p) get('planKind').focus()
  }
  function changed(message) {
    d.analysis.plans = opened.holder.plans
    opened.changed()
    adopt(opened)
    put('planNotice', message)
    render(true)
  }
  function remove(p) {
    const prev = opened.holder.plans
    opened.holder.plans = prev.filter((r) => r.ms !== p.ms || r.side !== p.side)
    changed('계획에서 제외했습니다.')
    const undo = node('button', '되돌리기', 'small')
    undo.onclick = () => {
      opened.holder.plans = prev
      changed('이전 계획으로 돌아왔습니다.')
    }
    get('planNotice').append(undo)
  }
  function planList() {
    const box = get('coachPlans')
    box.replaceChildren()
    const rows = chosenRows()
    const all = d.analysis.plans?.filter((p) => p.side === side) ?? []
    if (!all.length)
      box.append(
        node(
          'p',
          '적용할 팀을 위에서 선택하세요. 같은 팀과 같은 시각에 다시 적용하면 이전 계획이 바뀝니다.',
          'hint'
        )
      )
    showGoals(box, d, rows, move, { edit, remove })
    for (const p of all.filter((p) => p.kind === 'stop' || p.ms > ms)) {
      const group = node('div', null, 'group coachRow')
      const b = node('button', '계획 취소', 'small')
      b.onclick = () => remove(p)
      group.append(seekLink(p.ms, (p.ms > ms ? '예정 · ' : '') + gamePlans[p.kind].name, move), b)
      box.append(group)
    }
  }
  // Pin the browse list only. The park, plan evaluation and report are
  // always recomputed at the playhead, even when reviewing an older play.
  function reviewPanel(root) {
    function pin() {
      return (review ??= { ms, state, index: 0 })
    }
    if (review) {
      const release = node('button', '목록 ' + stamp(review.ms) + '까지 · 현재까지로 변경', 'small')
      release.dataset.unpin = ''
      release.onclick = () => move(ms)
      root.append(release)
    }
    showScenes(
      root,
      review?.state ?? state,
      side,
      (t) => {
        pin()
        move(t, true)
      },
      {
        index: review?.index ?? 0,
        turn(index) {
          pause()
          pin().index = index
          render(true)
        }
      }
    )
  }
  function render(force = false) {
    if (!opened) return
    seek.value = ms
    get('coachPlayed').style.width = (end ? (ms / end) * 100 : 0) + '%'
    put('coachTime', stamp(ms).replace(/^00:/, '') + ' / ' + stamp(end).replace(/^00:/, ''))
    const i = upper(entries, 'ms', ms)
    get('coachBack').disabled = !ms
    get('coachForward').disabled = ms >= end
    get('coachLive').disabled = follow
    const status = d.game ? null : d.spans[upper(d.spans, 'start', ms) - 1]
    const age = tab === 'now' ? upper(ages, 'ms', ms) : 0
    const key = [i, tab, side, age, status?.start, status?.end < ms].join('/')
    if (force || lastKey !== key) {
      lastKey = key
      state = d.game ? null : comparePlans(d, ms)
      updateHead()
      const root = get(tabs[tab])
      if (tab !== 'edit') root.replaceChildren()
      if (tab === 'now') nowPanel(root)
      if (tab === 'edit') planList()
      if (tab === 'players') showProfiles(root, d, state, side, move)
      if (tab === 'review') {
        if (d.game) {
          root.append(node('h3', '득점 타석 · 영상 시각 없음'))
          for (const e of d.events.filter(
            (e) => e.scorers.length && (side === 'both' || e.team === teamName(d, side))
          ))
            root.append(
              node(
                'p',
                [e.inning + '회' + e.half, e.batter, e.outcome, e.after.score.join(' – ')].join(' · '),
                'coachRow'
              )
            )
        } else {
          reviewPanel(root)
          if (entries[i]) root.append(seekLink(entries[i].ms, '다음 확인 시각', move))
        }
      }
      updateGuide()
    }
    pitchFrame()
  }
  function choose(key) {
    review = null
    if (!Object.hasOwn(tabs, key) || (d.game && key === 'edit')) key = 'now'
    tab = key
    for (const b of buttons) {
      const k = b.dataset.coach
      b.disabled = !!d.game && k === 'edit'
      press(b, k === tab)
      get(tabs[k]).hidden = k !== tab
    }
    for (const b of teams) press(b, b.dataset.side === side)
    if (tab === 'edit') edit()
    render(true)
  }
  function pause() {
    if (frameId != null) cancelAnimationFrame(frameId)
    clearInterval(liveTimer)
    playing = follow = false
    frameId = liveTimer = null
    get('coachPlay').setAttribute('aria-label', '재생')
    put('coachPlay', '재생')
  }
  function move(next, fromList = false) {
    pause()
    const rebuild = !!review || fromList
    if (!fromList) review = null
    ms = time(next, end)
    render(rebuild)
  }
  // The same display-only frame as the main field. Observation, score
  // history and plan grading still use only the capture ledger.
  function present(frame) {
    liveFrame = frame
    if (!follow || !opened) return
    if (!frame) {
      park.render({ ms, people: [], ball: [] })
      put('coachStatus', '분석 대기')
      return
    }
    ms = Math.max(0, Math.round(frame.ms))
    if (ms > end) seek.max = end = ms
    render()
  }
  function watchLive() {
    pause()
    review = null
    function sample() {
      const entry = read()
      if (entry.holder !== opened.holder) return close()
      adopt(entry)
      follow = entry.running
      if (follow && liveFrame) {
        ms = Math.max(0, Math.round(liveFrame.ms))
        if (ms > end) seek.max = end = ms
      } else ms = end
      render(true)
      if (!follow) pause()
    }
    sample()
    if (follow) liveTimer = setInterval(sample, 400)
  }

  function play() {
    if (playing) {
      move(ms)
      return
    }
    pause()
    if (ms >= end) ms = 0
    playing = true
    get('coachPlay').setAttribute('aria-label', '일시 정지')
    put('coachPlay', '일시 정지')
    origin = ms
    wall = performance.now()
    const rate = Number(get('coachSpeed').value)
    function tick(t) {
      if (!playing) return
      ms = time(origin + (t - wall) * rate, end)
      render()
      if (ms >= end) pause()
      else frameId = requestAnimationFrame(tick)
    }
    frameId = requestAnimationFrame(tick)
  }

  function open({ tab = 'now', camera: mode = 'flat', at, entry = read(), trigger, team } = {}) {
    pause()
    entry.stop()
    adopt(entry)
    ms = time(at ?? entry.ms, end)
    const latest =
      d.analysis &&
      planSides
        .map((k) => planAt(d.analysis, k, ms))
        .filter(Boolean)
        .sort((a, b) => b.ms - a.ms)[0]
    side = planSides.includes(team) ? team : (latest?.side ?? 'both')
    returnTo = trigger ?? get('coachToggle')
    main.classList.add('coaching')
    main.querySelector('.top h1').textContent = '야구 전술 계획판'
    workspace.hidden = false
    get('coachToggle').setAttribute('aria-expanded', 'true')
    put('coachLabel', '분석 화면')
    if (!park) park = createPark(canvas, (t) => state && parkReading(d.analysis.lineup, state.index.at(t)))
    state = null
    camera(mode)
    choose(tab)
    if (entry.running && at == null) watchLive()
    main.scrollIntoView?.({ block: 'start' })
  }
  function close(back = true) {
    pause()
    if (!opened) return
    editor.close()
    defense = null
    opened = state = d = review = null
    entries = ages = events = []
    workspace.hidden = true
    main.classList.remove('coaching')
    main.querySelector('.top h1').textContent = '야구 중계 동작 분석'
    get('coachToggle').setAttribute('aria-expanded', 'false')
    put('coachLabel', '전술 계획판')
    for (const id of ['coachNow', 'coachPlans', 'coachPlayers', 'coachReview', 'planNotice'])
      get(id).replaceChildren()
    if (back) returnTo?.focus()
  }
  function report() {
    const fromDesk = !!opened
    const entry = opened ?? read()
    const at = opened ? ms : entry.ms
    if (opened) pause()
    else entry.stop()
    baseballReport({
      source: entry.source,
      fromDesk,
      ms: time(at, reviewEnd(entry.source)),
      jump: (t) => (opened ? move(t) : open({ entry, at: t })),
      select: entry.go
    })
  }

  for (const [kind, def] of Object.entries(gamePlans)) {
    const option = node('option', def.name)
    option.value = kind
    get('planKind').append(option)
  }
  canvas.addEventListener('click', (event) => {
    if (event.target.closest('[data-viewpoint]')) updateGuide()
  })
  for (const b of buttons) b.onclick = () => choose(b.dataset.coach)
  for (const b of teams)
    b.onclick = () => {
      side = b.dataset.side
      choose(tab)
    }
  get('coachToggle').onclick = () => (opened ? close() : open())
  get('analysisCoach').onclick = (e) => open({ trigger: e.currentTarget })
  get('report').onclick = get('analysisReport').onclick = report
  get('coachMapMode').onclick = () => camera('flat')
  get('coach3dMode').onclick = () => camera('tilt')
  get('coachVideo').onclick = () => {
    const { video } = opened
    close(false)
    video(ms)
  }
  get('coachArrows').onclick = (e) => {
    press(e.currentTarget, !selected('coachArrows'))
    updateGuide()
  }
  get('coachLines').onclick = (e) => {
    press(e.currentTarget, !selected('coachLines'))
    park.lines(selected('coachLines'))
  }
  get('coachPlay').onclick = play
  get('coachLive').onclick = watchLive
  get('coachSpeed').onchange = () => {
    if (playing) {
      pause()
      play()
    }
  }
  get('coachBack').onclick = () => move(entries[upper(entries, 'ms', ms - 1) - 1]?.ms ?? 0)
  get('coachForward').onclick = () => move(entries[upper(entries, 'ms', ms)]?.ms ?? end)
  seek.oninput = () => move(Number(seek.value))
  get('placeTeam').onclick = () => {
    if (playing || follow) move(ms)
    const title =
      teamName(d, side) +
      ' · ' +
      gamePlans[get('planKind').value].name +
      ' · ' +
      stamp(get('planFrom').value === 'start' ? 0 : ms)
    editor.open(defense, get('planKind').value, title)
  }
  get('clearDefense').onclick = () => {
    defense = null
    method()
    put('planNotice', '배치를 해제했습니다. 이 작전 적용을 눌러 변경을 저장하세요.')
  }
  get('planKind').onchange = method
  get('planForm').onsubmit = (e) => {
    e.preventDefault()
    const plan = {
      ms: get('planFrom').value === 'start' ? 0 : ms,
      side,
      kind: get('planKind').value,
      target: get('planTarget').disabled ? 80 : Number(get('planTarget').value),
      limitMs: get('planLimit').disabled ? 500 : Math.round(Number(get('planLimit').value) * 1000),
      note: get('planNote').value.trim(),
      ...(defense ? { field: defense } : {})
    }
    try {
      setPlan(opened.holder, plan)
      changed(
        teamName(d, side) +
          ' · ' +
          stamp(plan.ms) +
          '부터 ' +
          gamePlans[plan.kind].name +
          ' · 결과 저장에 포함됩니다.'
      )
    } catch (error) {
      put('planNotice', error.message)
    }
  }
  return {
    open,
    close,
    report,
    pause,
    present,
    get active() {
      return !!opened
    },
    snapshot() {
      const ctx = opened ?? read()
      return ctx.save()
    }
  }
}
