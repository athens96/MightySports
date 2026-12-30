// The conversation can pause between observations. The compact broadcast view
// stays mounted and describes only the current picture, never the last verdict.
const names = { flat: '2D', tilt: '3D', follow: '근접' }
const sports = { soccer: '축구', baseball: '야구', basketball: '농구', tennis: '테니스' }
const outlines = {
  soccer:
    '<rect x="9" y="6" width="142" height="88"/><path d="M80 6v88M9 24h22v52H9m142-52h-22v52h22"/><circle cx="80" cy="50" r="13"/>',
  basketball:
    '<rect x="5" y="10" width="150" height="80"/><path d="M80 10v80M5 38h32v24H5m150-24h-32v24h32M5 15h9a35 35 0 0 1 0 70H5m150 0h-9a35 35 0 0 1 0-70h9"/><circle cx="80" cy="50" r="9"/>',
  tennis:
    '<rect x="9" y="17" width="142" height="66"/><path d="M9 25h142M9 75h142M80 13v74M42 25v50M118 25v50M42 50h76"/>',
  baseball: '<path d="M80 93 9 35 Q80 -19 151 35ZM80 93 49 62 80 31 111 62Z"/><circle cx="80" cy="62" r="5"/>'
}

export const briefMarkup = `
  <div id="watchBrief" hidden role="group" aria-label="현재 경기 설명">
    <div class="sv-row sv-kicker"><strong id="watchBriefTitle"></strong><span id="watchBriefDetail"></span></div>
    <p id="watchBriefLine"></p>
    <p id="watchBriefAngle" class="sv-angle" hidden></p>
  </div>`

export const miniMarkup = `
  <div id="watchMini" role="group" aria-label="미니 경기장" hidden>
    <div id="watchViews" role="group" aria-label="미니 경기장 시점">
      <button type="button" data-watch-view="flat" aria-pressed="true" title="선수 배치와 간격">2D</button>
      <button type="button" data-watch-view="tilt" aria-pressed="false" title="입체 경기장">3D</button>
      <button type="button" data-watch-view="follow" aria-pressed="false" title="공과 주변 선수 따라가기">근접</button>
    </div>
    <div id="watchMap" hidden>
      <div id="watchMapDirection" hidden></div>
      <canvas id="watchCanvas" width="456" height="296" aria-label="현재 선수 위치와 최근 공 이동"></canvas>
      <canvas id="watchScene" width="684" height="444" aria-label="입체 경기장" hidden></canvas>
      <div id="watchMapCaption"></div>
    </div>
    <div id="watchMiniWait" hidden>
      <svg id="watchEmpty" viewBox="0 0 160 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"></svg>
      <span id="watchMiniState"></span>
    </div>
  </div>`

function inBounds(point, size) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    point.every((v, i) => Number.isFinite(v) && v >= 0 && v <= size?.[i])
  )
}

function reading(cue, sport, level, end) {
  const name = cue.sides?.find((s) => s.id === cue.side)?.name
  const summary = cue.situation || cue.state
  const team = [name, cue.phase].filter(Boolean).join(' · ')
  if (end) return [end, summary, '앞선 장면으로 이동하면 그 시점의 전술과 선수 위치를 다시 볼 수 있어요.']
  if (cue.wait && !cue.soft) {
    const prompt = /광고|제외|중계 이탈|신호|중단|이닝 사이|휴식/.test(cue.wait)
      ? '경기 화면이 돌아오면 선수와 공의 움직임을 다시 분석합니다.'
      : /일시정지|일시 정지|분석 정지/.test(cue.wait)
        ? '분석을 재개하면 새로 확인한 위치부터 표시합니다.'
        : '새 장면에서 선수와 공의 위치를 확인하고 있어요.'
    return [cue.wait, '', cue.waitDetail || prompt]
  }
  if (level === 'key') return ['핵심만', summary, '주요 장면을 기다리고 있어요.']
  const story = sport === 'soccer' && cue.playStory
  if (story?.lead) {
    const side = cue.sides?.find((s) => s.id === story.side)?.name
    const label = [side, story.title].filter(Boolean).join(' · ')
    const detail = story.steps?.join(' → ') || (story.style ? story.style + ' 유사' :
      story.motion ? '공의 이동' : story.screen ? '화면에 보이는 배치' : story.shape ? '선수 배치' : cue.state)
    const point = [story.good, story.caution].find((line) => line && line !== story.lead)
    const main = point && story.lead.length + point.length <= 80 ? story.lead + ' ' + point : story.lead
    const angle = secondLine(story, main)
    return [label, [story.previous && ('직전 장면 ' + (cue.readAt || '')), detail].filter(Boolean).join(' · '), main, angle]
  }
  const board = cue.board
  const players = board?.players?.filter((p) => !p.estimated && !p.outside).length || 0
  // An airborne ball can have a valid image detection but a ground
  // projection far beyond the court. Never call that a confirmed position.
  const onField = !board?.screen && inBounds(board?.ball, board?.size)
  const inPicture = inBounds(cue.point, [1, 1]) || (board?.screen && inBounds(board.ball, board.size))
  const ball = onField ? '공 위치 추정' : inPicture && !board?.ballEstimated ? '영상 속 공 후보' : ''
  const where = [players && '선수 ' + players + '명', ball].filter(Boolean).join(' · ')
  // A loose ball has no confirmed attacking side. Avoid attributing it to the
  // default focus team or repeating the player count as the commentary.
  if (sport === 'basketball' && cue.soft && cue.wait && /공을 잡은 선수/.test(cue.wait)) {
    return ['공 소유 확인 중', where, '공 쪽으로 수비가 몰리면 반대편에 패스 길이 열리는지 보세요.']
  }
  const fact = cue.facts?.find(
    (value) =>
      typeof value === 'string' && value && value !== summary && value !== team && !/^관측 선수 \d+명$/.test(value)
  )
  const explanation = cue.waitDetail || (!cue.wait && (cue.guide || fact))
  const detail = [summary && summary !== team && summary, where].filter(Boolean).join(' · ')
  return [
    team || cue.wait || (sports[sport] || '경기') + ' · 장면 분석',
    detail,
    explanation ||
      (cue.wait && team ? cue.wait : '') ||
      (where
        ? '선수 간격과 공의 이동을 보고 다음 전개를 확인하고 있어요.'
        : '현재 장면에서 움직임을 확인하고 있어요.')
  ]
}

export function secondLine(story, main) {
  if (!story || !main) return ''
  for (const [key, label] of [
    ['good', '좋은 점'],
    ['caution', '주의할 점']
  ]) {
    const line = story[key]
    if (line && !main.includes(line) && main.length + line.length <= 115) return label + ' · ' + line
  }
  return ''
}

// Keep a short, explicitly dated reading across detector flicker. The source
// cue, its event clock and the live mini-pitch are never advanced by a still.
export function readingFrame(cue, previous, playing, level) {
  if (
    cue.sport !== 'soccer' ||
    !['all', 'play'].includes(level) ||
    cue.obscured ||
    (cue.wait && !cue.soft) ||
    cue.reviewPeriod ||
    cue.scene == null
  )
    return
  const fresh = cue.playStory?.shape
  if (!fresh && !cue.wait && !cue.inconclusive) return
  const prior = previous?.frame
  const age = cue.t - prior?.t
  const same =
    playing &&
    prior &&
    age >= 0 &&
    prior.scene === cue.scene &&
    prior.period === cue.period &&
    prior.revision === cue.revision
  const urgent =
    fresh && (cue.playStory.threat || cue.playStory.motion) && previous?.story.title !== cue.playStory.title
  if (same && !urgent && age < (fresh ? 3.8 : 4.4)) {
    // If the chosen pair changes, finish the sentence against its original
    // still. The HUD and desk both distinguish that still from the live feed.
    const now = cue.playStory
    const then = prior.playStory
    const sameReading =
      fresh &&
      now.side === then.side &&
      now.screen === then.screen &&
      now.title === then.title &&
      now.lead === then.lead &&
      now.good === then.good &&
      now.caution === then.caution
    const stillHere =
      sameReading &&
      ((now.collective && then.collective) ||
        (now.ids?.length === then.ids?.length && then.ids?.every((id) => now.ids.includes(id))))
    if (stillHere) return previous.story.previous ? { frame: cue, story: now } : previous

    // Confirm a new shape across successive observations before changing the
    // live label. Let the earlier sentence finish against its original still.
    const story = previous.story.previous ? previous.story : { ...then, previous: true }
    if (!fresh) return { frame: prior, story }
    const at = cue.at ?? cue.t
    const last = previous.candidate
    const continuing =
      last &&
      at >= last.at &&
      at - last.at <= 0.4 &&
      now.title === last.title &&
      now.side === last.side &&
      now.screen === last.screen &&
      now.lead === last.lead
    const since = continuing ? last.since : at
    const candidate = { at, since, title: now.title, side: now.side, screen: now.screen, lead: now.lead }
    const current = at - since >= 0.48
    if (current && (sameReading || age >= 2.6)) return { frame: cue, story: now }
    return { frame: prior, story, candidate, live: current ? now : undefined }
  }
  if (fresh) return { frame: cue, story: cue.playStory }
}

export function liveBrief($, text, visible, cue, sport, level, end) {
  const el = $('Brief')
  el.hidden = !visible
  $('BriefDetail').classList?.toggle('sv-past-reading', visible && !!cue.playStory?.previous)
  if (!visible) {
    for (const id of ['BriefTitle', 'BriefDetail', 'BriefLine', 'BriefAngle']) text(id, '')
    $('BriefAngle').hidden = true
    return
  }
  const [title, detail, line, angle] = reading(cue, sport, level, end)
  text('BriefTitle', title)
  text('BriefDetail', detail)
  text('BriefLine', line)
  text('BriefAngle', angle || '')
  $('BriefAngle').hidden = !angle
}

export function miniControls($, text, sport, refresh) {
  const frame = $('Mini'),
    views = $('Views'),
    map = $('Map')
  const buttons = [...views.querySelectorAll('button')]
  let camera = 'flat'
  $('Empty').innerHTML = outlines[sport] || ''
  frame.dataset.camera = camera
  for (const button of buttons)
    button.onclick = () => {
      const mode = button.dataset.watchView
      if (mode === camera) return
      camera = mode
      frame.dataset.camera = mode
      for (const b of buttons) b.setAttribute('aria-pressed', String(b === button))
      refresh()
    }
  return {
    get camera() {
      return camera
    },
    display(visible, showing, status, native = '', cropped = false) {
      const set = (node, hidden) => {
        if (node.hidden !== hidden) node.hidden = hidden
      }
      set(frame, !visible)
      set(map, !visible || !showing)
      const empty = $('MiniWait')
      set(empty, !visible || showing)
      text('MiniState', empty.hidden ? '' : status || '위치 확인 중')
      const mode = showing ? native || (cropped ? 'follow' : 'flat') : 'waiting'
      if (frame.dataset.rendering !== mode) frame.dataset.rendering = mode
      const canvas = $('Scene')
      if (native) {
        const label = sports[sport] + ' · ' + names[mode] + ' 경기장'
        if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label)
      }
      set($('Canvas'), !!native)
      set(canvas, !native)
    }
  }
}
