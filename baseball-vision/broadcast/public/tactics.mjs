// Review turns a sequence of measured actions into questions a coach can
// check. It must never edit the scoring ledger, identities or event reviews.
import { actionLabel, includedEvents, measuredPoints } from './observations.mjs'
import { hardStops, upper } from './time-index.mjs'
import { motionEnd } from './pitcher-tail.mjs'
import { timeLabel } from './record.mjs'

const signal = (e, k) => e?.signals?.includes(k)
const point = (ms, label, why) => ({ ms, label, why })
const seconds = (ms) => (ms / 1000).toFixed(2) + '초'
const stamp = (ms) =>
  timeLabel(ms) +
  '.' +
  String(ms % 1000)
    .padStart(3, '0')
    .slice(0, 2)
const measured = (e) => e.player?.length || e.ball?.length || e.bat?.length || e.platePlayers?.batter?.length

export function examplePlay(length) {
  return {
    example: true,
    start: 0,
    end: length,
    events: [],
    badge: '가상 예시',
    title: '내야 땅볼과 1루 송구',
    why: '내야수가 땅볼을 처리하는 사이 1루수가 베이스로 이동합니다. 송구와 타자 주자의 도착 순서를 비교하세요.',
    insight: '공이 1루에 먼저 닿도록 만든 예시입니다. 원본 영상이나 경기 기록과 연결되지 않습니다.',
    steps: [
      point(1080, '투구', '마운드에서 홈으로 향하는 투구입니다.'),
      point(1540, '땅볼', '타구가 내야 왼쪽으로 굴러갑니다.'),
      point(1790, '주루 시작', '타자는 1루로, 내야수들은 타구와 베이스 쪽으로 이동합니다.'),
      point(3150, '수비', '내야수가 타구를 잡고 1루수는 베이스로 접근합니다.'),
      point(3790, '1루 송구', '야수가 1루로 던질 때 주자와 수비수의 남은 거리를 비교하세요.'),
      point(5030, '공 도착', '공이 1루에 도달했습니다. 주자는 아직 주루 중입니다.'),
      point(5920, '주자 도착', '이 예시에서 주자는 공보다 0.89초 뒤에 1루에 도달합니다.')
    ]
  }
}

function describe(group) {
  const events = group.slice().sort((a, b) => a.ms - b.ms)
  const kind = (k) => events.find((e) => e.kind === k)
  const has = (k) => events.find((e) => signal(e, k))
  const pitch = kind('pitch'),
    swing = kind('swing'),
    bat = kind('bunt'),
    contact = kind('contact')
  const runner = has('batterRun'),
    first = has('firstLane'),
    second = has('towardSecond'),
    cover = has('coverSecond')
  const thrown = kind('throw'),
    returning = kind('return'),
    slide = has('headSlide')
  const move = runner || first || second || kind('run')
  const defence = kind('stance'),
    umpire = kind('baseSignal')
  const firstPlay = first || has('besideThrow') || has('basePose') || umpire
  let title,
    why,
    insight = ''
  if (bat) {
    title = '번트 자세' + (runner && runner.ms >= bat.ms ? ' 후 타자 출발' : '')
    why =
      '홈 쪽으로 배트를 내민 자세가 이어졌습니다. 배트와 공의 접촉, 기존 주자의 출발 순서를 원본에서 확인하세요.'
    insight = '희생번트나 스퀴즈 성공 여부는 이 동작만으로 판단할 수 없습니다.'
  } else if (second && cover) {
    title = '2루 접근과 커버 움직임'
    why =
      '1루 방향에서 2루로 이동하는 선수와 2루 주변의 다른 선수가 보입니다. 베이스 주변에 누가 먼저 자리 잡았는지 확인하세요.'
    insight = '소속과 태그가 모두 보이지 않으면 도루나 아웃으로 기록하지 않습니다.'
  } else if (firstPlay && thrown) {
    title = '1루 주변 움직임과 송구'
    why = '1루 주변에서 선수 이동과 송구가 관측됐습니다. 1루를 지키는 선수의 포구와 주자의 발을 비교하세요.'
    insight = '공의 도착과 주자의 베이스 접촉은 원본에서 확인해야 합니다.'
  } else if (runner && (swing || contact) && runner.ms >= (contact || swing).ms) {
    title = contact ? '타구 후보와 타자 주루' : '스윙 후 타자 출발'
    why = '타석에서 1루 쪽으로 출발하는 움직임입니다. 수비 화면에서 공의 위치와 내야수의 대응을 비교하세요.'
    if (!contact) insight = '스윙과 이동을 관측했습니다. 타구 접촉과 안타 여부는 확인되지 않았습니다.'
  } else if (firstPlay || second || slide) {
    title = second ? '2루 접근' : firstPlay ? '1루 주변 플레이' : '슬라이딩 후보'
    why = slide
      ? '몸이 낮아지는 시점과 베이스 주변의 수비 동작을 확인하세요.'
      : '베이스와 선수 사이의 간격을 비교하세요. 송구나 세이프·아웃은 별도 확인이 필요합니다.'
  } else if (returning) {
    title = '홈에서 시작한 송구 후보'
    why =
      '투구 뒤 포수 쪽에서 공이 나오는 장면입니다. 마운드로 돌려준 공인지 주자를 견제한 것인지 대조하세요.'
  } else if (thrown && move) {
    title = '송구와 선수 이동'
    why = '공을 던지는 지점과 이동하는 선수를 비교해 수비가 어느 쪽으로 모였는지 확인하세요.'
  } else if (swing || contact) {
    title = contact ? '타석에서 나간 공' : pitch ? '투구와 스윙' : '스윙 동작'
    why = contact
      ? '홈에서 멀어지는 공과 타자의 움직임을 대조하세요.'
      : '공이 타석에 도착하는 시점과 배트가 나오는 시점을 비교하세요. 스윙만으로 헛스윙이나 타격을 판정할 수 없습니다.'
  } else if (pitch) {
    title = '투구 동작'
    why = '투수의 준비 자세와 공을 놓는 시점을 확인하세요. 구종과 스트라이크 여부는 추가 확인이 필요합니다.'
  } else if (move || defence) {
    title = '주루·수비 이동'
    why =
      '추적한 선수들의 이동 방향을 비교하세요. 유니폼이나 주루선이 보이지 않으면 공격과 수비를 구분하지 않습니다.'
  } else {
    title = actionLabel(events[0])
    why = '공이나 선수의 위치가 확인된 구간입니다. 이동 방향은 원본 영상과 함께 판단하세요.'
  }
  const steps = []
  const add = (e, label, why) => {
    const support = measuredPoints(e)
    const previous = steps.at(-1)
    if (previous?.label === label && e.ms - previous.ms < 400) return
    steps.push(point(e.ms, label, why + (support ? ' · ' + support : '')))
  }
  if (pitch && pitch.ms - pitch.startMs >= 360)
    steps.push(point(pitch.startMs, '준비', '투구 전 움직임을 확인하세요.'))
  let ordinaryRun = false
  for (const e of events) {
    switch (e.kind) {
      case 'pitch':
        add(
          e,
          '투구',
          e.ball.length
            ? '투구 동작과 공의 경로를 관측했습니다.'
            : '투수의 움직임을 관측했습니다. 공의 정확한 출발 지점은 미확인입니다.'
        )
        break
      case 'bunt':
        add(e, '번트 자세', '홈 앞으로 배트를 내민 동작입니다.')
        break
      case 'swing':
        add(e, '스윙', '타자의 상체 회전과 배트 움직임을 확인하세요.')
        break
      case 'contact':
        add(e, '타구 후보', '타석에서 멀어지는 공의 경로가 보입니다.')
        break
      case 'inplay':
        add(
          e,
          '수비 화면',
          '카메라가 내·외야를 비춥니다. 화면이 바뀐 구간에서 같은 선수를 임의로 잇지 않습니다.'
        )
        break
      case 'run':
        if (e === runner) {
          const hit = contact || swing || bat
          add(
            e,
            '타자 출발',
            hit && e.ms >= hit.ms
              ? `${contact ? '타구 후보' : swing ? '스윙' : '번트 자세'} 관측 약 ${seconds(e.ms - hit.ms)} 뒤 타자의 이동이 시작됐습니다.`
              : '타석에서 이동하는 선수를 관측했습니다.'
          )
        } else if (signal(e, 'towardSecond')) add(e, '2루 접근', '1루 쪽에서 2루로 향하는 움직임입니다.')
        else if (signal(e, 'coverSecond'))
          add(e, '2루 주변', '2루에 가까운 별도 선수의 움직임입니다. 소속은 미확인입니다.')
        else if (signal(e, 'headSlide')) add(e, '슬라이딩', '상체가 낮아지며 이동하는 모습입니다.')
        else if (signal(e, 'firstLane')) add(e, '1루 접근', '1루와 주루선 주변의 선수 이동입니다.')
        else if (!ordinaryRun) {
          ordinaryRun = true
          add(e, '선수 이동', '배경과 다른 방향으로 움직이는 선수입니다.')
        }
        break
      case 'throw':
        add(e, '송구', '선수에게서 멀어지는 공이 보입니다. 포구 여부는 별도 확인이 필요합니다.')
        break
      case 'flight':
        add(e, '공 이동', '카메라 이동과 구분한 공 후보입니다.')
        break
      case 'return':
        add(e, '홈 송구', '포수 쪽에서 다시 올라가는 공을 확인하세요.')
        break
      case 'stance':
        add(e, '수비 자세', '베이스 주변 선수의 발과 글러브 위치를 확인하세요.')
        break
      case 'baseSignal':
        add(e, '심판 동작', actionLabel(e) + ' · 판정은 원본 확인이 필요합니다.')
        break
      default:
        add(e, actionLabel(e), '선수 움직임을 관측했습니다.')
    }
  }
  return {
    title,
    why,
    insight,
    events,
    steps,
    start: Math.min(...events.map((e) => e.startMs)),
    end: Math.max(...events.map(motionEnd)),
    badge: events.every((e) => e.review === 'accept') ? '검토한 동작' : '동작 후보'
  }
}

// A detector's explicit pitch link permits following a play across a cut.
// Unlinked field actions must overlap in one shot. Interruptions always split
// a sequence, even if a stale parent ID has survived on the far side.
export function baseballTactics(events, spans = [], until = Infinity) {
  const stops = (spans || []).filter((s) => hardStops.has(s.kind)).sort((a, b) => a.start - b.start)
  const parents = new Set(events.filter((e) => e.kind === 'pitch').map((e) => e.id))
  const rows = includedEvents(events).filter(
    (e) => (e.confirmed ?? e.endMs) <= until && e.ms <= until && motionEnd(e) <= until
  )
  const pitches = new Set(rows.filter((e) => e.kind === 'pitch').map((e) => e.id))
  const groups = [],
    byLink = new Map()
  for (const e of rows.slice().sort((a, b) => a.startMs - b.startMs || a.ms - b.ms)) {
    if (!measured(e) && e.kind !== 'inplay') continue
    const index = upper(stops, 'start', motionEnd(e))
    if (index && stops[index - 1].end > e.startMs) continue
    const linked = e.kind === 'pitch' ? e.id : pitches.has(e.related) ? e.related : null
    if (e.related != null && linked == null && !e.review && parents.has(e.related)) continue
    const key =
      linked != null
        ? 'pitch-' + linked
        : e.shotStart != null
          ? 'field-' + e.shotStart + '-' + (e.related ?? '')
          : 'only-' + e.id
    let group = byLink.get(key)
    if (
      !group ||
      group.index !== index ||
      e.startMs > group.end + (linked == null ? 0 : 2400) ||
      e.startMs - group.start > 19000
    ) {
      group = { index, start: e.startMs, end: motionEnd(e), events: [] }
      groups.push(group)
      byLink.set(key, group)
    }
    group.events.push(e)
    group.end = Math.max(group.end, motionEnd(e))
  }
  return groups.filter((g) => g.events.some(measured)).map((g) => describe(g.events))
}

// The collection player reveals a candidate after its evidence has arrived.
// Last confirmed snapshots are short-lived and reset on any break or seek.
export function baseballTimeline(events, spans = []) {
  const ready = (e) => Math.max(e.ms, e.confirmed ?? 0, motionEnd(e))
  const ordered = events.map((e) => ({ time: ready(e), e })).sort((a, b) => a.time - b.time)
  const stops = spans.filter((s) => hardStops.has(s.kind))
  let index = -1,
    last = null
  return (ms) => {
    const count = upper(ordered, 'time', ms)
    if (!count || ms - ordered[count - 1].time > 2400) return null
    const stop = stops[upper(stops, 'start', ms) - 1]
    if (stop && (ms < stop.end || stop.end > ordered[count - 1].time)) return null
    if (count !== index) {
      index = count
      const head = upper(ordered, 'time', ms - 25000)
      const recent = ordered.slice(head, count).map((x) => x.e)
      const cards = baseballTactics(recent, stops, ms)
      last = cards.findLast((c) => c.events.some((e) => ready(e) === ordered[count - 1].time)) || null
    }
    return last
  }
}

export function baseballPatterns(cards) {
  const groups = new Map()
  for (const c of cards) {
    if (c.example || !c.steps.length) continue
    if (!groups.has(c.title)) groups.set(c.title, [])
    groups.get(c.title).push(c)
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length)
}

const delta = (from, ms) => (ms < from ? '−' : '+') + seconds(Math.abs(ms - from))
const origin = (card) => (card.steps.find((s) => s.label !== '준비') || card.steps[0]).ms
export function baseballNotes(cards) {
  const summary = baseballPatterns(cards).map(([name, list]) => name + ' ' + list.length + '회')
  const details = cards
    .map((c) =>
      [
        stamp(c.start) + ' · ' + c.title + ' · ' + c.badge,
        c.why,
        c.insight,
        ...c.steps.map(
          (s) => stamp(s.ms) + ' ' + s.label + ' · ' + s.why + ' (' + delta(origin(c), s.ms) + ')'
        )
      ]
        .filter(Boolean)
        .join('\n')
    )
    .join('\n\n')
  return summary.length
    ? '동작별 전개 · 첫 동작 기준 경과 시간\n' + summary.join(' / ') + '\n\n' + details
    : details
}

export function createBaseballBoard({ jump, play, redraw, compare }) {
  const get = (id) => document.getElementById(id)
  const set = (id, s) => {
    if (get(id).textContent !== s) get(id).textContent = s
  }
  const select = get('tacticSelect'),
    steps = get('tacticSteps'),
    range = get('tacticTime')
  const compact = (ms) => stamp(ms).replace(/^00:/, '')
  let cards = [],
    current = null,
    index = -1
  function update(card) {
    if (current === card && steps.childElementCount) return
    current = card
    index = cards.indexOf(current)
    select.value = String(index)
    get('tacticPrev').disabled = index < 1
    get('tacticNext').disabled = index >= cards.length - 1
    set('tacticName', current?.title || '전개 대기')
    set('tacticWhy', current?.why || '동작 분석을 마치면 투구와 연결된 플레이를 단계별로 볼 수 있습니다.')
    set('tacticBadge', current?.badge || '관측 중')
    set('tacticInsight', current?.insight || '')
    get('tacticInsight').hidden = !current?.insight
    steps.replaceChildren()
    steps.hidden = !current
    get('tacticControls').hidden = !current
    if (!current) return
    range.min = String(current.start)
    range.max = String(current.end)
    range.disabled = !(current.end > current.start)
    get('playTactic').disabled = range.disabled
    get('compareTactic').disabled = current.steps.length < 2
    for (const s of current.steps) {
      const button = document.createElement('button'),
        label = document.createElement('small')
      button.type = 'button'
      label.textContent = compact(s.ms)
      button.append(s.label, label)
      button.title = s.why
      button.onclick = () => jump(card, s.ms)
      steps.append(button)
    }
  }
  function paint(ms, follow = false) {
    if (follow && (!current || ms < current.start || ms > current.end))
      update(cards.findLast((c) => ms >= c.start && ms <= c.end) || null)
    if (!current) {
      get('tacticDetail').hidden = true
      set('tacticDetail', '')
      return
    }
    const idx = current.steps.findLastIndex((s) => s.ms <= ms)
    Array.from(steps.children).forEach((button, k) => {
      const v = idx === k ? 'step' : 'false'
      if (button.getAttribute('aria-current') !== v) button.setAttribute('aria-current', v)
      button.classList.toggle('past', k < idx)
    })
    const message = current.steps[idx]?.why
    set('tacticDetail', message || '')
    get('tacticDetail').hidden = !message
    range.value = String(ms)
    const when = compact(ms)
    range.setAttribute('aria-valuetext', when)
    set('tacticElapsed', when)
  }
  function load(list, card = list.at(-1)) {
    if (dialog?.open) close()
    cards = list
    select.replaceChildren()
    const option = (id, value) => {
      const opt = document.createElement('option')
      opt.textContent = value
      opt.value = String(id)
      opt.disabled = id < 0
      select.append(opt)
    }
    option(-1, list.length ? '전술 장면 선택 · ' + list.length + '개' : '판독된 장면 없음')
    list.forEach((c, i) => option(i, (c.example ? '가상 예시' : compact(c.start)) + ' · ' + c.title))
    select.disabled = !list.length
    get('tacticPatterns').disabled = !list.length
    get('tacticNotes').disabled = !list.length || !!list[0].example
    update(card || null)
    paint(card?.start ?? 0)
  }
  function choose(i) {
    const c = cards[i]
    if (!c) return
    update(c)
    jump(c, c.start)
  }
  get('tacticPrev').onclick = () => choose(index - 1)
  get('tacticNext').onclick = () => choose(index + 1)
  select.onchange = () => choose(Number(select.value))
  range.oninput = () => {
    if (current) jump(current, Number(range.value))
  }
  get('playTactic').onclick = () => {
    if (current) play(current)
  }
  const dialog = get('tacticCompare')
  const pattern = get('patternReview')
  const clear = () => {
    get('phaseGallery').replaceChildren()
    pattern.replaceChildren()
  }
  dialog.addEventListener('close', () => {
    if (!dialog.open) clear()
  })
  const close = () => {
    if (dialog.close) dialog.close()
    else dialog.removeAttribute('open')
    clear()
  }
  const openReview = (flow) => {
    pattern.hidden = !flow
    get('phaseHelp').hidden = flow
    get('phaseGallery').hidden = flow
    if (dialog.showModal) dialog.showModal()
    else dialog.setAttribute('open', '')
  }
  get('closeTacticCompare').onclick = close
  get('tacticPatterns').onclick = () => {
    if (!cards.length) return
    let selected = current || cards[0]
    const groups = [['전체', cards], ...baseballPatterns(cards)]
    set('compareTitle', '동작별 전개')
    set(
      'compareWhy',
      selected.example
        ? selected.insight
        : '관측한 ' +
            cards.length +
            '개 장면입니다. 같은 동작을 골라 첫 동작 이후의 주루·수비 시점을 비교하세요.'
    )
    pattern.innerHTML = `
      <div class="patternFilters" id="patternKinds" role="group" aria-label="동작 유형"></div>
      <div class="patternGrid">
        <div>
          <canvas id="patternMap" width="880" height="600" aria-label="선택한 동작의 야구장"></canvas>
          <h3 id="patternTitle"></h3>
          <p id="patternDescription"></p>
          <div class="patternFilters" id="patternSteps" role="group" aria-label="첫 동작 기준 경과 시간"></div>
          <p id="patternDetail"></p>
          <button type="button" class="solid" id="patternJump">이 장면 열기</button>
        </div>
        <div id="patternRows" role="group" aria-label="시간순 장면 선택"></div>
      </div>
      <p class="patternCaveat">준비를 제외한 첫 동작이 0초입니다. 중계 장면의 시각 차이로, 실제 공의 비행시간이나 선수 반응속도를 측정한 값과는 차이가 있습니다. 위치가 확인되지 않은 단계는 구장만 보일 수 있습니다.</p>`
    const item = (target, title, action) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = title
      b.onclick = action
      get(target).append(b)
      return b
    }
    const activate = (buttons, index) =>
      buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(index === k)))
    const tabs = groups.map(([name, list], i) =>
      item('patternKinds', name + ' ' + list.length, () => show(i))
    )
    function show(i) {
      const list = groups[i][1]
      activate(tabs, i)
      const rows = get('patternRows')
      rows.replaceChildren()
      const choices = list.map((card, j) => {
        const b = item(
          'patternRows',
          (card.example ? '가상 예시' : compact(card.start)) + ' · ' + card.title,
          () => selectCard(j)
        )
        const labels = document.createElement('small')
        labels.textContent = card.steps.map((s) => s.label).join(' → ')
        b.append(labels)
        return b
      })
      function selectCard(j) {
        activate(choices, j)
        const card = list[j]
        selected = card
        const draw = compare(card)
        set('patternDescription', card.why)
        get('patternSteps').replaceChildren()
        const controls = card.steps.map((s, k) =>
          item('patternSteps', s.label + ' ' + delta(origin(card), s.ms), () => phase(k))
        )
        function phase(k) {
          activate(controls, k)
          const s = card.steps[k]
          draw(get('patternMap'), s.ms)
          set('patternTitle', compact(s.ms) + ' · ' + s.label)
          set('patternDetail', s.why)
          get('patternJump').onclick = () => {
            close()
            jump(card, s.ms)
          }
        }
        phase(card.steps.findIndex((s) => s.ms === origin(card)))
      }
      selectCard(Math.max(0, list.indexOf(selected)))
      rows.scrollTop = choices[list.indexOf(selected)].offsetTop
    }
    openReview(true)
    show(0)
  }
  get('compareTactic').onclick = () => {
    if (!current) return
    const c = current
    set('compareTitle', c.title + ' · ' + c.badge)
    set('compareWhy', c.why)
    const gallery = get('phaseGallery')
    gallery.replaceChildren()
    const draw = compare(c)
    for (const step of c.steps) {
      const button = document.createElement('button')
      const label = document.createElement('b')
      const canvas = document.createElement('canvas')
      const text = document.createElement('span')
      button.type = 'button'
      label.textContent = compact(step.ms) + ' · ' + step.label
      canvas.width = 880
      canvas.height = 600
      canvas.setAttribute('aria-hidden', 'true')
      text.textContent = step.why
      button.append(label, canvas, text)
      gallery.append(button)
      draw(canvas, step.ms)
      button.onclick = () => {
        close()
        jump(c, step.ms)
      }
    }
    openReview(false)
  }
  get('tacticNotes').onclick = () => {
    if (!cards.length || cards[0].example) return
    const blob = new Blob(
      ['야구 전술 리플레이 · 경기 판정은 원본과 별도 대조가 필요합니다.\n\n', baseballNotes(cards)],
      { type: 'text/plain;charset=utf-8' }
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = '야구-전술분석.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 15000)
  }
  get('tacticLines').onclick = () => {
    const show = get('tacticLines').getAttribute('aria-pressed') !== 'true'
    get('tacticLines').setAttribute('aria-pressed', String(show))
    get('fieldGuide').hidden = !show
    redraw(show)
  }
  get('enlargeField').onclick = () => {
    const on = get('reviewColumns').classList.toggle('fieldLarge')
    get('enlargeField').setAttribute('aria-pressed', String(on))
    set('enlargeField', on ? '원래 크기' : '크게 보기')
  }
  function observe(scene, blocked) {
    const bunt = scene.people.some((p) => p.bunt)
    const run = scene.people.find((p) => p.fromBatter || p.role === 'moving')
    const flight = scene.ball.length
    const title = blocked
      ? '분석 보류'
      : bunt
        ? '번트 자세'
        : run?.fromBatter
          ? '타자 주루 후보'
          : run
            ? '선수 이동'
            : flight
              ? '공 추적'
              : '전개 대기'
    set('tacticName', title)
    set('tacticBadge', blocked ? '대기' : '실시간 후보')
    set(
      'tacticWhy',
      blocked
        ? '경기 화면을 기다리고 있습니다.'
        : run || flight || bunt
          ? '보이는 선수 ' +
            scene.people.length +
            '명 · 공 경로 ' +
            flight +
            '점. 장면이 끝나면 연결된 동작을 비교할 수 있습니다.'
          : '선수와 공의 연속된 움직임을 찾고 있습니다.'
    )
  }
  return { load, paint, observe, update }
}
