import { sports, clock, indexAt, sceneTags, findScene, timelineCSV } from './library.mjs'
import { replayStage } from './stage.mjs'

export function createReplay(item, data, { source, button, el, enter: open, at }) {
  const { frames, labels, start, end, order } = data
  const root = el('div', 'paired')
  const panel = el('section', 'simulation')
  const top = el('div', 'replay-heading')
  const score = el('b')
  const title = el('div')
  title.append(el('strong', 'name', item.title), el('small', 'meta', order + ' · 마지막으로 관측한 점수'))
  top.append(title, score)
  const bar = el('input')
  bar.type = 'range'
  bar.min = String(start)
  bar.max = String(end)
  bar.step = 'any'
  bar.setAttribute('aria-label', '수집 시각')
  const label = el('div', 'replay-stamp')
  const counters = el('div', 'replay-numbers')
  const feed = el('ol', 'replay-feed')
  const buttons = el('div', 'replay-controls')
  const search = el('div', 'scene-search')
  const select = el('select')
  select.setAttribute('aria-label', '이동할 장면')
  const tags = Object.entries(sceneTags[item.sport])
  const defaults = item.sport === 'soccer' ? '주요 동작' : '점수 관측'
  for (const [key, name] of [['', defaults], ...tags]) {
    const option = el('option', '', name)
    option.value = key
    select.append(option)
  }
  function destination(direction) {
    return findScene(frames, +bar.value, select.value, direction)
  }
  function travel(direction) {
    const index = destination(direction)
    if (index >= 0) step(index)
  }
  const back = button('이전 장면', () => travel(-1))
  const seek = button('다음 장면', () => travel(1))
  search.append(select, back, seek)
  select.onchange = () => {
    pause()
    draw(+bar.value)
  }
  const archive = el('div', 'save-trace')
  function download(until) {
    const url = URL.createObjectURL(
      new Blob([timelineCSV(item.sport, { frames }, until)], { type: 'text/csv;charset=utf-8' })
    )
    const link = el('a')
    link.href = url
    link.download =
      sports[item.sport] +
      '-수집기록-' +
      (Number.isFinite(until) ? Math.round(until * 1000) + 'ms' : '전체') +
      '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  archive.append(
    button('이 시각까지 CSV', () => download(+bar.value)),
    button('전체 CSV', () => download(Infinity))
  )
  const prev = button('이전', () => step(position - 1))
  const next = button('다음', () => step(position + 1))
  let ticker,
    position = -1
  function pause() {
    clearInterval(ticker)
    ticker = null
    play.textContent = '순서대로 재생'
  }
  const play = button(
    '순서대로 재생',
    () => {
      if (ticker) return pause()
      stage.pause()
      if (position >= frames.length - 1) draw(start)
      ticker = setInterval(() => {
        if (!panel.isConnected) return pause()
        const target = frames[position + 1]
        if (target) draw(target.time)
        if (position >= frames.length - 1) pause()
      }, 940)
      play.textContent = '일시 정지'
    },
    'main-action'
  )
  const enter = button(
    '이 시각을 분석 화면에서 열기',
    () => {
      pause()
      const t = item.sport === 'baseball' ? frames[position]?.time : Number(bar.value)
      return open(t)
    },
    'go-to'
  )
  function step(index) {
    pause()
    draw(frames[index]?.time ?? start)
  }
  const stage = replayStage(item, data, source, {
    onPlay: pause,
    onPhase: (t) => move(t),
    onSeek: (t) => {
      pause()
      draw(t, true)
    }
  })
  const changes = el('details', 'decisions')
  const plan = button(
    '이 시각을 전술 계획판에서 열기',
    () => {
      pause()
      const t = Number(bar.value)
      const team = reviews.findLast((q) => q.club && q.known <= t)?.club
      return open(t, { coach: true, team })
    },
    'open-strategy'
  )
  plan.hidden = !open || !['soccer', 'baseball'].includes(item.sport)
  const changesHeading = el('summary')
  const notes = el('div', 'decision-card')
  const reviews = data.reviews || []
  let shown = -2,
    changePos = -1,
    priorChange = -1
  const move = (t) => {
    pause()
    draw(Math.max(start, Math.min(end, t)))
  }
  const previousEdit = button('이전 검토', () => move(reviews[priorChange].known))
  const nextEdit = button('다음 검토', () => move(reviews[changePos + 1].known))
  const changeButtons = el('div', 'scene-search')
  changeButtons.append(previousEdit, nextEdit)
  changes.append(changesHeading, notes, changeButtons)
  changes.hidden = reviews.length === 0
  function showDecision(time) {
    if (!reviews.length) return
    let n = changePos
    while (n >= 0 && reviews[n].known > time + 0.00001) n--
    while (n + 1 < reviews.length && reviews[n + 1].known <= time + 0.00001) n++
    changePos = n
    if (shown === n) return
    shown = n
    priorChange = n - 1
    while (priorChange >= 0 && reviews[priorChange].known === reviews[n].known) priorChange--
    previousEdit.disabled = priorChange < 0
    nextEdit.disabled = n >= reviews.length - 1
    changesHeading.textContent = '검토 근거 비교 · 현재까지 ' + (n + 1) + '건'
    notes.replaceChildren()
    if (n < 0)
      notes.append(
        el('p', 'muted', '아직 표시할 검토 근거가 없습니다. 다음 검토를 누르면 해당 시각으로 이동합니다.')
      )
    for (let j = n; j >= 0 && reviews[j].known === reviews[n].known; j--) {
      const value = reviews[j]
      notes.append(el('b', '', clock(value.known, true) + ' · ' + value.title), el('p', '', value.note))
      const links = el('div', 'decision-times')
      links.append(button('원 장면 ' + clock(value.at, true), () => move(value.at)))
      if (Number.isFinite(value.original) && value.original !== value.at)
        links.append(button('자동 판독 ' + clock(value.original, true), () => move(value.original)))
      notes.append(links)
    }
  }
  function draw(t, fromMedia = false) {
    stage.show(t, fromMedia)
    showDecision(t)
    const old = position
    position = indexAt(frames, t)
    const current = frames[position]
    const totals = current ?? data.before
    score.textContent = totals?.score?.join(' – ') || '–'
    bar.value = String(t)
    bar.setAttribute('aria-valuetext', clock(t, true))
    label.textContent =
      clock(t, true) + ' / ' + clock(end, true) + '  ·  ' + (position + 1).toLocaleString('ko-KR') + '번째 관측'
    if (!current) label.textContent = clock(t, true) + (totals ? ' · 구간 시작 전까지 누적' : ' · 첫 관측 전')
    if (fromMedia && old === position) return
    counters.replaceChildren(
      ...labels.map((name, i) => {
        const metric = el('div')
        metric.append(el('small', '', name), el('strong', '', String(totals?.stats[i] ?? 0)))
        return metric
      })
    )
    feed.replaceChildren()
    for (let i = position; i >= 0 && feed.childElementCount < 6; i--) {
      for (const event of frames[i].items) {
        const li = el('li')
        const detail = el('div')
        detail.append(el('b', '', event.label), el('div', '', event.description || ''))
        if (Number.isFinite(event.at) && event.at + 0.049 < event.time) {
          detail.append(el('small', 'meta', '최초 장면 ' + clock(event.at, true)))
        }
        const stamp = el('time', '', clock(event.time, true))
        if (Number.isFinite(event.at) && event.at >= start && event.at + 0.049 < event.time) {
          const early = button(
            '장면 보기',
            () => {
              pause()
              draw(event.at)
            },
            'at-action'
          )
          early.setAttribute('aria-label', clock(event.at, true) + ' 장면 보기')
          stamp.append(early)
        }
        li.append(stamp, detail)
        feed.append(li)
      }
    }
    if (!current) feed.append(el('li', '', totals ? '이 구간의 첫 기록을 기다리고 있어요.' : '아직 관측된 기록이 없습니다.'))
    feed.scrollTop = 0
    prev.disabled = position < 0 || (position === 0 && frames[0].time === start)
    next.disabled = position >= frames.length - 1
    seek.disabled = destination(1) < 0
    back.disabled = destination(-1) < 0
    enter.disabled = plan.disabled = item.sport === 'baseball' && !current
  }
  bar.oninput = () => {
    pause()
    draw(+bar.value)
  }
  buttons.append(prev, play, next)
  if (!open) enter.hidden = true
  panel.append(
    top,
    counters,
    bar,
    label,
    buttons,
    search,
    changes,
    feed,
    enter,
    plan,
    archive,
    el(
      'p',
      'muted',
      (item.sport === 'soccer'
        ? '수집 재생과 CSV에는 자동 판독 원본을 표시합니다. 검토 결과는 따로 비교할 수 있습니다. '
        : '같은 시각의 관측과 정정은 순서대로 묶습니다. ') + 'CSV의 장면과 수집 시각은 초 단위입니다.'
    )
  )
  root.append(stage.root, panel)
  // The opening commentary may precede the first recognized action.
  const initial = data.visual?.broadcastSpeech?.lines?.length ? start : frames[0]?.time ?? start
  draw(Number.isFinite(at) ? Math.max(start, Math.min(at, end)) : initial)
  return {
    root,
    watch: stage.watch,
    play: stage.play,
    close() {
      pause()
      stage.close()
    },
    time: () => +bar.value
  }
}
