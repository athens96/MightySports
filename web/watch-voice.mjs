import { broadcastWait } from './watch-lines.mjs'
import { audioInput, audioTrack, shareSound } from './voice-input.mjs'
import {
  heardAt,
  languages,
  lineBefore,
  readVoice,
  recentActions,
  searchVoice,
  speechParts,
  subtitles,
  voiceContext,
  voiceLines,
  voiceTime
} from './voice-track.mjs'

const options = '<option value="ko">한국어</option><option value="en">영어</option>'
const instructions = '자막을 먼저 켜고 OTT나 YouTube가 재생 중인 탭 또는 창을 선택하세요. 브라우저에서 탭 오디오 공유도 선택해야 합니다.'
const noSound = '연결한 중계 창에 소리가 없습니다. 자막을 선택한 뒤 탭 오디오를 함께 공유하세요.'
const setupHelp = '이 기기에서만 처리합니다. 확정 자막은 경기 기록에 포함됩니다.'

function setup(slot, { compact = false, share = true, board } = {}) {
  slot.classList.add('sv-voice-setup')
  slot.innerHTML = `<label>중계 음성 자막
      <select aria-label="분석할 중계 음성 언어"><option value="">끄기</option>${options}</select>
    </label><small></small><small class="sv-voice-kept">${setupHelp}</small>`
  const menu = slot.querySelector('select')
  const [note, kept] = slot.querySelectorAll('small')
  let connected,
    isFile = !share,
    boardChosen = false
  const initialBoard = board?.checked
  board?.addEventListener('change', () => {
    boardChosen = true
  })
  function show() {
    note.hidden = !menu.value || (!connected && (compact || isFile))
    note.textContent = note.hidden ? '' : !connected ? instructions : audioTrack(connected) ? '탭 오디오 연결됨' : noSound
    // What is said on air is kept with the match. Say so before it starts.
    kept.hidden = !menu.value || (!!connected && !audioTrack(connected))
    menu.title = (isFile ? '' : instructions + ' ') + setupHelp
  }
  menu.onchange = () => {
    // Image + speech starts without the optional scoreboard reader.
    // Keep an explicit choice of the existing checkbox.
    if (board && !boardChosen && !board.disabled) board.checked = !menu.value && initialBoard
    show()
  }
  show()
  return {
    settings: () => ({ language: menu.value }),
    select(language) {
      if (!Object.hasOwn(languages, language)) return
      menu.value = language
      menu.onchange()
    },
    capture: () => shareSound(Boolean(menu.value)),
    file() {
      isFile = true
      connected = null
      show()
    },
    stream(value) {
      connected = value
      show()
    },
    reset() {
      menu.value = ''
      isFile = !share
      connected = null
      show()
    }
  }
}

const panel = `
  <div class="sv-voice-row">
    <b>중계 자막</b>
    <select id="voiceLanguage" aria-label="방송 자막 언어">${options}</select>
    <button type="button" id="voiceStart">음성 분석</button>
    <button type="button" id="voiceVisible" aria-pressed="true">자막 표시</button>
    <button type="button" id="voiceHistory" aria-expanded="false" aria-controls="voiceReview">자막 찾기</button>
  </div>
  <div class="sv-voice-row">
    <div id="voiceStatus" role="status"></div>
    <button type="button" id="voiceJump" hidden>다음 자막</button>
    <label id="voicePlayback" hidden><input type="checkbox" id="voiceListen">원본 소리</label>
  </div>
  <div id="voiceMatch" hidden><span></span> <button type="button" id="voiceEvidence">영상 근거 보기</button></div>
  <div id="voiceReview" hidden>
    <div class="sv-voice-row">
      <input id="voiceSearch" type="search" maxlength="80" placeholder="선수명·전술·해설 검색" aria-label="방송 자막 검색">
      <label><input id="voiceAll" type="checkbox">전체 구간</label>
      <button type="button" id="voiceSave">자막 저장</button>
    </div>
    <div id="voiceLines"></div>
    <small id="voiceReviewHint">자막을 누르면 문장이 끝나는 장면으로 이동합니다. 전체 구간과 자막 저장에는 이후 장면이 포함될 수 있습니다.</small>
    <small id="voiceOfflineHint" hidden>중계 창 연결이 끝났습니다. 자막을 따로 저장하거나 경기 JSON을 보관해 수집 재생에서 장면을 복기하세요.</small>
  </div>
  <details id="voiceOptions">
    <summary>선수명 힌트</summary>
    <input id="voiceNames" maxlength="1200" type="text" aria-label="음성 인식용 선수명" placeholder="손흥민, 이강인, 김민재">
    <small>인식할 이름을 원문 언어로 입력한 뒤 음성 분석을 시작하세요. 선수 기록은 바뀌지 않습니다.</small>
  </details>`

export function voicePanel({ doc, desk, hud, stage, sport, seek, input = audioInput }) {
  const win = doc.defaultView
  const local = /^https?:$/.test(win.location.protocol)
  const box = doc.createElement('section')
  box.id = 'watchVoice'
  box.hidden = true
  box.setAttribute('aria-label', '방송 음성 자막')
  box.innerHTML = panel
  desk.querySelector('.sv-setting').after(box)
  const el = (id) => box.querySelector('#voice' + id)
  const overlay = doc.createElement('div')
  overlay.id = 'voiceCaption'
  overlay.hidden = true
  overlay.innerHTML = '<span></span><small class="sv-prior" hidden></small><div class="sv-caption-past" aria-label="이전 중계 자막" hidden></div><b></b>'
  const past = overlay.querySelector('.sv-caption-past')
  const older = overlay.querySelector('small')
  const conversation = hud.querySelector('#watchConversation')
  let home = stage, scene, period, ended = false
  stage.append(overlay)
  function place() {
    const parent = expanded && conversation ? conversation : home
    if (overlay.parentElement !== parent) parent.append(overlay)
  }
  function visible(show) {
    overlay.hidden = !show
    conversation?.classList.toggle('sv-captioned', expanded && show)
  }
  const toggle = doc.createElement('button')
  toggle.type = 'button'
  toggle.id = 'watchVoiceToggle'
  toggle.textContent = '중계 자막'
  toggle.hidden = true
  hud.querySelector('#watchSettingsPanel').append(toggle)

  let binding = {},
    language,
    lines = [],
    partial = [],
    enabled = true,
    transcriptOnly = false
  let channel,
    sequence = 0,
    live = false,
    status = '',
    error = false,
    lag = false
  let position = 0,
    cue,
    allowSeek = false,
    lastList,
    paused = false,
    previous,
    matchedAt,
    listening
  let actions = recentActions(),
    observations = []
  const write = (node, text) => {
    if (node.textContent !== text) node.textContent = text
  }
  const blocked = (t) => !!binding.exclude?.(t, t + 0.00001)
  const limit = () => binding.limit?.() ?? Infinity
  const visibleLines = () => {
    const end = limit()
    return lines.slice(0, lineBefore(lines, end) + 1).flatMap((line) => speechParts(line, binding.exclude, end))
  }

  // Keep confirmed captions separate from the searchable track.
  // A seek must never backfill this queue with text the viewer did not see.
  let expanded = false, clean = false, confirmed = [], currentCaption, cutoff = -Infinity
  function clearCaptions() {
    confirmed = []
    currentCaption = undefined
    past.hidden = older.hidden = true
    write(older, '')
    write(past, '')
    write(overlay.lastChild, '')
    visible(false)
  }
  function rememberCaption(line) {
    if (!line?.complete || line.partial || confirmed.at(-1)?.start === line.start) return
    confirmed = confirmed.filter(item => item.text !== line.text).slice(-1)
    confirmed.push(line)
  }
  function showCaption(caption, time) {
    if (!expanded) {
      visible(!!caption)
      return
    }
    // One video tick can cross both the final word and the next sentence.
    // Only finish a committed line whose prefix was actually on screen.
    if (currentCaption && !currentCaption.partial && !currentCaption.complete &&
        currentCaption.end <= time && currentCaption.start !== caption?.start) {
      const final = heardAt(lines, currentCaption.end, false, binding.exclude)
      if (final?.start === currentCaption.start) rememberCaption(final)
    }
    confirmed = confirmed.filter(line => line.end <= time &&
      !binding.exclude?.(line.start, time))
    const fresh = caption && (!currentCaption
      ? caption.text !== past.textContent
      : caption.start !== currentCaption.start && caption.start >= currentCaption.end && caption.text !== currentCaption.text)
    currentCaption = caption
    rememberCaption(caption)
    const previous = confirmed.findLast(line => !caption ||
      (line.end <= caption.start && line.start !== caption.start && line.text !== caption.text))
    // Crossing the hold interval only changes which node owns the last
    // confirmed sentence. Keep its predecessor in the same position.
    const prior = !caption && previous && confirmed.findLast(line => line.end <= previous.start && line !== previous)
    write(older, prior?.text || '')
    older.hidden = !prior
    const moved = previous && past.textContent !== previous.text
    write(past, previous?.text || '')
    past.hidden = !previous
    visible(!!(caption || previous))
    past.classList.toggle('sv-latest', !caption)
    past.classList.toggle('sv-prior', !!caption)
    overlay.lastChild.classList.toggle('sv-latest', !!caption)
    overlay.classList.toggle('sv-caption-gap', !caption)
    if (caption && (fresh || moved) && win.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      const frames = [{transform:'translateY(.45em)'}, {transform:'translateY(0)'}]
      if (moved) past.animate?.(frames, {duration:240, easing:'ease-out'})
      if (fresh) overlay.lastChild.animate?.([{color:'#d7ffed'}, {color:'#fff'}], {duration:160})
    }
  }
  function display() {
    const time = position
    const interrupted = paused || clean || blocked(time) ||
      (expanded && (ended || cue?.obscured || cue?.reviewPeriod || broadcastWait(cue?.wait))) ||
      /광고|경기 외|제외|분석 일시정지|분석 재개|중계 중단/.test(cue?.wait || '')
    const until = Math.min(time, limit())
    const disabled = interrupted || transcriptOnly || !enabled || time > until + 0.1
    if (disabled) clearCaptions()
    if (interrupted) cutoff = time
    const heard = disabled ? null :
      heardAt(partial, until, true, binding.exclude) || heardAt(lines, until, false, binding.exclude)
    const caption = heard && heard.start >= cutoff ? heard : null
    showCaption(caption, until)
    overlay.classList.toggle('sv-provisional', Boolean(caption?.partial))
    write(overlay.lastChild, caption?.text || '')
    let message = ''
    let label = caption?.partial ? '인식 중' : '중계'
    matchedAt = null
    if (caption?.complete && !caption.partial) {
      const { tags, phase, match, at, tentative } = voiceContext(sport, caption.text, cue, time, observations)
      if (match) {
        matchedAt = at
        label += ' · ' + match
        message = '해설과 같은 동작 · ' + match + '   /   영상 ' + voiceTime(at) + ' · ' + phase
      } else if (tags.length) {
        message =
          '해설 · ' +
          tags.slice(0, 2).join(' · ') +
          (tentative ? ' · 대조 보류' : phase ? '   /   영상 · ' + phase : ' · 영상 확인 전')
      }
    }
    write(overlay.firstChild, label)
    el('Match').hidden = !message
    el('Evidence').hidden = matchedAt == null || !allowSeek
    write(el('Match').firstChild, message)
  }

  function history(force = false) {
    if (el('Review').hidden) return
    const until = Math.min(limit(), el('All').checked ? Infinity : position)
    const i = lineBefore(lines, until)
    const key = [lines.length, i, lines[i]?.end <= until, allowSeek, cue?.revision].join(':')
    if (!force && key === lastList) return
    lastList = key
    const list = el('Lines')
    const picked = searchVoice(lines, sport, el('Search').value, until, 40, binding.exclude)
    const fragment = doc.createDocumentFragment()
    for (const item of picked) {
      const button = doc.createElement('button')
      button.type = 'button'
      const stamp = doc.createElement('time')
      stamp.textContent = voiceTime(item.end)
      const label = doc.createElement('span')
      label.textContent = item.text
      button.append(stamp, label)
      button.disabled = !allowSeek
      button.onclick = () => seek?.(item.end)
      fragment.append(button)
    }
    if (!picked.length) fragment.append('이 구간에서 찾은 확정 자막이 없습니다.')
    list.replaceChildren(fragment)
  }

  function controls() {
    const available = local && Boolean(binding.source?.())
    const hasText = Boolean(lines.length || partial.length)
    const settled = !channel && !binding.analyzing?.()
    const count = settled && lines.length ? visibleLines().length : lines.length
    const media = binding.playback?.()
    el('Playback').hidden = !media || !count
    el('Listen').checked = Boolean(media && !media.muted)
    el('Jump').hidden = !allowSeek || !count
    box.hidden = !available && !hasText && !channel && !status
    el('Start').hidden = !available && !channel
    el('Language').hidden = el('Options').hidden = !available
    el('Start').textContent = channel ? '음성 중지' : hasText ? '다시 분석' : '음성 분석'
    el('Language').disabled = el('Names').disabled = Boolean(channel)
    el('History').hidden = el('Save').disabled = !count
    el('Visible').hidden = toggle.hidden = transcriptOnly || (!hasText && !channel)
    el('ReviewHint').hidden = el('All').parentElement.hidden = transcriptOnly
    el('OfflineHint').hidden = !transcriptOnly
    for (const b of [el('Visible'), toggle]) b.setAttribute('aria-pressed', String(enabled))
    el('Visible').textContent = enabled ? '자막 숨기기' : '자막 표시'
    el('Status').classList.toggle('sv-warning', error || lag)
    const summary = !hasText
      ? setupHelp
      : !settled
        ? '선별 중 · 인식한 자막 ' + count + '개'
        : count
          ? languages[language] + ' · 확정 자막 ' + count + '개'
          : '경기 외 구간을 제외하면 남은 자막이 없습니다.'
    write(
      el('Status'),
      [status || summary, lag && '처리가 늦은 구간은 건너뛰었습니다.'].filter(Boolean).join(' · ')
    )
    display()
    history()
  }

  function stop(message, restore = false) {
    sequence++
    channel?.dispose()
    channel = null
    if (restore && previous) {
      lines = previous.lines
      language = previous.language
      message += ' 이전 자막을 유지했습니다.'
    }
    previous = null
    partial = []
    live = paused = false
    status = message || ''
    controls()
  }

  function bind(source = {}) {
    clearCaptions()
    cutoff = -Infinity
    scene = period = undefined
    ended = false
    if (transcriptOnly) desk.querySelector('.sv-setting').after(box)
    transcriptOnly = false
    if (listening) listening.muted = true
    listening = null
    binding = source
    lines = readVoice(source.track)
    language = lines.length ? source.track.language : 'ko'
    enabled = true
    error = lag = false
    position = 0
    cue = null
    actions = recentActions()
    observations = []
    lastList = undefined
    allowSeek = false
    el('Language').value = language
    el('Names').value = source.names || ''
    el('Review').hidden = true
    el('History').setAttribute('aria-expanded', 'false')
    el('Options').open = false
    el('Search').value = ''
    el('All').checked = false
    el('Lines').replaceChildren()
    stop()
  }

  function begin(settings) {
    if (!settings?.language || !local) return
    const source = binding.source?.()
    if (!source || !Object.hasOwn(languages, settings.language)) return
    if (source.stream && !audioTrack(source.stream)) {
      error = true
      stop(noSound)
      return
    }
    if (channel) stop()
    const id = ++sequence
    live = Boolean(source.stream)
    if (!live && lines.length) previous = { lines, language }
    status = '중계 음성 준비 중…'
    error = lag = false
    enabled = true
    el('Language').value = settings.language
    const request = { ...source, language: settings.language, hints: el('Names').value }
    if (live) {
      request.exclude = binding.exclude
      request.through = binding.through || binding.limit
    }
    function receive(data) {
      if (sequence !== id) return
      if (data.type === 'error') {
        error = true
        stop(data.message, true)
        return
      }
      if (data.type === 'ready') {
        clearCaptions()
        if (!live || language !== settings.language) lines = []
        language = settings.language
        partial = []
        status = live ? '연결한 탭의 해설을 듣고 있습니다.' : '녹화 영상의 해설을 분석하고 있습니다.'
      } else if (data.type === 'progress') {
        status =
          '음성 분석 · ' + voiceTime(data.at) + ' / ' + voiceTime(source.end) + ' · 확정 ' + lines.length + '개'
      } else if (data.type === 'partial') {
        partial = paused ? [] : voiceLines(data.words, data.origin, data.until)
        display()
        return
      } else if (data.type === 'commit') {
        const added = voiceLines(data.words, data.origin, data.until)
        for (const line of added) {
          if (line.start >= (lines.at(-1)?.start || 0) && lines.length < 50000) lines.push(line)
        }
        partial = []
        if (live) status = '탭 오디오 · ' + languages[language] + ' · 확정 ' + lines.length + '개'
      } else if (data.type === 'break') {
        partial = []
        clearCaptions()
        cutoff = position
      } else if (data.type === 'overrun') lag = true
      else if (data.type === 'done') {
        stop(lines.length ? '' : '인식된 해설이 없습니다. 음성 언어와 소리 유무를 확인하세요.', !lines.length)
        return
      }
      controls()
    }
    try {
      channel = input(win, request, receive)
      controls()
    } catch {
      error = true
      stop('이 브라우저에서 자막을 시작할 수 없습니다. Mighty Sports 로컬 앱에서 다시 시도하세요.', true)
    }
  }

  function pause(value) {
    if (!channel || paused === !!value) return
    paused = !!value
    if (paused) partial = []
    channel.pause(paused)
    display()
  }

  function endLive() {
    if (live && channel) channel.finish()
  }

  el('Start').onclick = () => {
    if (channel) {
      if (live) endLive()
      else stop('음성 분석을 중지했습니다.', true)
    } else begin({ language: el('Language').value })
  }
  el('Visible').onclick = toggle.onclick = () => {
    enabled = !enabled
    controls()
  }
  el('Evidence').onclick = () => {
    if (allowSeek && matchedAt != null) seek(matchedAt)
  }
  el('Jump').onclick = () => {
    if (!allowSeek) return
    const list = visibleLines()
    const line = list.find((item) => item.end > position + 0.01) || list[0]
    if (line) seek(line.end)
  }
  el('Listen').onchange = () => {
    const media = binding.playback?.()
    if (!media || media.srcObject) return
    media.muted = !el('Listen').checked
    listening = media.muted ? null : media
  }
  el('History').onclick = () => {
    el('Review').hidden = !el('Review').hidden
    el('History').setAttribute('aria-expanded', String(!el('Review').hidden))
    history(true)
    if (!el('Review').hidden) el('Search').focus()
  }
  el('Search').oninput = el('All').onchange = () => history(true)
  el('Save').onclick = () => {
    const file = new win.Blob([subtitles(visibleLines())], { type: 'text/vtt;charset=utf-8' })
    const a = doc.createElement('a')
    a.href = win.URL.createObjectURL(file)
    a.download = sport + '-' + language + '.vtt'
    a.click()
    win.setTimeout(() => win.URL.revokeObjectURL(a.href), 10000)
  }
  const release = () => {
    if (channel) stop('음성 분석 종료')
  }
  win.addEventListener('pagehide', release)

  return {
    setup,
    bind,
    begin,
    pause,
    endLive,
    presentation(active, hidden) {
      if (active === expanded && hidden === clean) return
      expanded = active
      clean = hidden
      place()
      clearCaptions()
      display()
    },
    placeCaption(container = stage) {
      home = container
      place()
    },
    releaseGap() {
      if (expanded && !overlay.hidden && !currentCaption) clearCaptions()
    },
    // The baseball monitor hides its full video desk after releasing a
    // share. Keep the searchable text accessible until another game opens.
    detachVideo(time) {
      transcriptOnly = true
      allowSeek = false
      position = time
      lastList = undefined
      desk.after(box)
      controls()
    },
    refresh: controls,
    cancelFile() {
      if (!live && channel) stop('음성 분석을 중지했습니다.', true)
    },
    resetEvidence() {
      scene = period = undefined
      clearCaptions()
      cutoff = -Infinity
      actions = recentActions()
      observations = []
      lastList = undefined
    },
    get running() {
      return Boolean(channel)
    },
    update(time, visual, opts = {}) {
      if (transcriptOnly) return
      ended = !!opts.endLabel
      if (opts.discontinuity || time < position - 0.0001 || time - position > 1.5 || cue?.revision !== visual?.revision) {
        clearCaptions()
        cutoff = -Infinity
        scene = period = undefined
        partial = []
      }
      if (expanded && ((scene != null && visual?.scene != null && scene !== visual.scene) ||
          (period != null && visual?.period != null && period !== visual.period))) {
        clearCaptions()
        cutoff = time
        partial = []
      }
      scene = visual?.scene ?? scene
      period = visual?.period ?? period
      position = time
      const canJump = Boolean(seek && opts.seekable !== false)
      const changed = canJump !== allowSeek || cue?.revision !== visual?.revision
      cue = visual
      allowSeek = canJump
      if (changed && lines.length) controls()
      if (live) {
        pause(!!binding.paused?.())
        channel?.tick?.()
      }
      if (!box.hidden && (channel || lines.length)) {
        observations = actions(blocked(time) ? null : cue, time, opts.discontinuity)
        display()
        history()
      }
    },
    snapshot() {
      const selected = previous
        ? previous.lines.flatMap((line) => speechParts(line, binding.exclude, limit()))
        : visibleLines()
      return selected.length
        ? { broadcastSpeech: { version: 1, language: previous?.language || language, lines: selected } }
        : {}
    },
    dispose() {
      if (listening) listening.muted = true
      win.removeEventListener('pagehide', release)
      sequence++
      channel?.dispose()
      overlay.remove()
      box.remove()
      toggle.remove()
    }
  }
}
