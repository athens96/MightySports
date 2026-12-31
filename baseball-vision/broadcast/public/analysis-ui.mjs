import { ks5 } from './ks5.mjs'
import { ongoing, stealAttempt } from './scoring.mjs'
import { showFieldChecks } from './field-check-view.mjs'
import { recordedClips, league, marineros } from './recorded-clips.mjs'
import { createSimulation } from './live.mjs'
import {
  actionLabel,
  actionTracks,
  considered,
  contextHeld,
  isDemo,
  pitchSequences,
  fieldSequence
} from './observations.mjs'
import {
  alignScores,
  compareReference,
  blockedAt,
  halfLabel,
  manualPlay,
  revisePlay,
  outcomes,
  parseArchive,
  readMeasurement,
  referenceFlow,
  stamp,
  videoFlow
} from './analysis.mjs'
import { buildReport, saveJSON, saveFile } from './report.mjs'
import { showGameEnd } from './game-end.mjs'
import { reportPage } from './report-page.mjs'
import { deriveGame, latestPlates, boardSnapshot, finalState, outcomeText, withScorecard } from './game.mjs'
import {
  createAtBats,
  createCollection,
  createPitchReview,
  showLatest,
  showPlateMatches
} from './game-view.mjs'
import { identify, opposite } from './lineup.mjs'
import {
  choose,
  element,
  flowTable,
  get,
  motionFrame,
  motionList,
  options,
  put,
  setHeader,
  showMatches,
  showPlayers,
  showReport
} from './analysis-view.mjs'

const show = (id) => get(id).scrollIntoView?.({ block: 'nearest' })
const blank = () => ({ plays: [], tracks: [] })

export function createAnalysis({
  inspect,
  speech,
  start,
  jump,
  track,
  pauseVideo,
  markBlock,
  replay,
  replaySource,
  reviewFile,
  locate,
  updated,
  save = saveJSON
}) {
  let evidence = blank(),
    imported,
    source = 'current',
    view = 'timeline',
    side = 'away'
  let groups = new Map()
  let actions = []
  let list = [],
    all = [],
    index = 0,
    timer,
    playEdit,
    selectedTrack = '',
    tracks = [],
    lastKey
  const panel = get('analysisPanel')
  const simulation = createSimulation(() => (canJump() ? replaySource?.() : null))
  const form = get('playForm')
  const filter = get('playFilter')
  const current = () => source === 'current'
  const measured = () => source === 'measured'
  const records = []
  const clips = get('measuredClip')
  let clip = 0,
    opening = 0
  const gamePayload = (option) => (option.dataset.game === '13197' ? marineros : league)
  const firstGame = [...clips.options].find((o) => o.hasAttribute('data-reviewed') && gamePayload(o))
  get('openGame').hidden = !firstGame
  const news = (index) => Number(clips.options[index]?.dataset.news) || 0
  for (const option of clips.options)
    option.hidden = option.dataset.news
      ? !recordedClips[Number(option.dataset.news) - 1]
      : !gamePayload(option)
  function recording() {
    if (!measured()) return imported
    return (records[clip] ??= parseArchive(JSON.stringify(recordedClips[news(clip) - 1])))
  }
  async function openMeasured(index, nextView = news(index) ? 'match' : 'report', selection) {
    if (!clips.options[index] || clips.options[index].hidden) return
    const token = ++opening
    if (!news(index) && !records[index]) {
      clips.selectedIndex = clip
      try {
        const option = clips.options[index]
        const next = await readMeasurement(gamePayload(option), option.hasAttribute('data-reviewed'))
        if (token !== opening) return
        records[index] = next
      } catch (error) {
        if (token === opening) {
          if (panel.hidden) put('tip', error.message)
          else warn(error.message)
        }
        return
      }
    }
    if (clip !== index) get('sameRecording').checked = false
    clip = clips.selectedIndex = index
    selectedTrack = ''
    if (nextView === 'running') {
      open('measured', 'timeline')
      replayRun()
      return
    }
    open('measured', nextView, selection)
    panel.scrollIntoView?.({ block: 'start' })
  }
  const reference = () => (get('compareGame').value === 'import' ? imported : ks5)
  function comparison() {
    const { book, vision } = inspect()
    return alignScores(book.events, reference(), { ...book.report(), analysis: { vision } })
  }
  const isLinked = () => get('linkGame').checked && !isDemo(inspect().source)
  const collected = () => {
    const { vision, lineup, boardScan } = inspect()
    return {
      ...evidence,
      ...(vision ? { vision } : {}),
      ...(lineup?.length ? { lineup } : {}),
      ...(boardScan ? { boardScan } : {})
    }
  }
  function analysis() {
    if (!isLinked()) return collected()
    const data = collected(),
      book = inspect().book
    return {
      ...data,
      comparison: compareReference(book.events, reference(), { ...book.report(), analysis: data })
    }
  }
  const captureReport = () => {
    const s = inspect()
    const report = buildReport(s.book, s.source || 'screen', analysis())
    if (s.recording) report.recording = s.recording
    if (speech) Object.assign(report, speech())
    return report
  }
  const data = () => {
    if (!current()) return source === 'ks5' ? ks5 : recording()
    const { book, teams, source: input, official } = inspect()
    return {
      ...book.report(),
      teams,
      analysis: ['match', 'atBats', 'report'].includes(view) ? analysis() : collected(),
      endConfirmedByUser: official,
      example: isDemo(input),
      sourceType: input || 'screen'
    }
  }
  const linkedFile = () =>
    (source === 'import' || measured()) && get('sameRecording').checked && !get('recordingConsent').hidden
  const canJump = () => ((current() || linkedFile()) && inspect().canSeek ? jump : null)
  function syncFile() {
    const s = inspect()
    const item = measured() ? recording() : imported
    const show =
      (measured() && s.source === 'file') ||
      (source === 'import' &&
        imported?.sourceType === 'file' &&
        !imported.game &&
        !imported.example &&
        !imported.analysis?.vision?.screen)
    const a = item?.recording,
      b = s.recording
    get('recordingLink').hidden = !show
    const fits =
      show &&
      s.source === 'file' &&
      b &&
      item.sourceMs <= b.durationMs + 250 &&
      (!measured() || Math.abs(item.sourceMs - b.durationMs) <= 1000) &&
      (!a ||
        (Math.abs(a.durationMs - b.durationMs) <= 1000 &&
          (!a.width || (a.width === b.width && a.height === b.height))))
    get('recordingConsent').hidden = !fits
    if (!fits || s.running) {
      if (get('sameRecording').checked) simulation.close()
      get('sameRecording').checked = false
    }
    get('sameRecording').disabled = s.running || s.busy || s.editing
    const linked = linkedFile()
    reviewFile?.(linked ? item : null)
    if (!show) return
    put(
      'recordingInfo',
      !b
        ? '원본 장면을 보려면 녹화 파일을 연 뒤 이 기록을 다시 선택하세요.'
        : s.running
          ? '현재 파일을 분석 중입니다. 종료 후 원본을 연결할 수 있습니다.'
          : !fits
            ? '영상 길이나 크기가 기록과 맞지 않아 원본 재생을 연결하지 않았습니다.'
            : linked
              ? '원본 연결됨 · 영상 시각과 3D 경로를 함께 봅니다. 수정 사항은 선택한 기록에만 반영됩니다.'
              : '파일 ' +
                stamp(b.durationMs) +
                ' · 기록 ' +
                stamp(item.sourceMs) +
                '까지. 편집 및 광고 구간도 같아야 합니다.'
    )
  }
  get('sameRecording').onchange = () => {
    simulation.close()
    draw()
  }
  const chooseAction = (id, simulate = false) => {
    open(source, 'timeline')
    filter.value = 'action'
    draw()
    move(id == null ? 0 : list.findIndex((e) => e.action?.id === id))
    if (simulate?.collected?.length) {
      simulation.open(simulate.collected, data())
    } else if (Array.isArray(simulate)) {
      const items = actions.filter((e) => simulate.includes(e.id))
      if (items.length) simulation.open(items, data())
    } else if ((simulate?.actionId ?? simulate?.pitchId) === id && id != null) {
      const event = actions.find((e) => e.id === id)
      if (event) simulation.open([event], data(), simulate)
    } else if (simulate) get('simulateAction').click()
    else show('playCard')
  }
  const playback = createCollection({ jump: canJump, inspectAction: chooseAction })
  const showPitchReview = createPitchReview({
    target: () => (current() ? evidence : recording().analysis),
    source: data,
    inspect,
    jump: canJump,
    action: chooseAction,
    collected: (known) => open(source, 'capture', { known }),
    isCurrent: current
  })
  // A measured delivery can fall entirely outside the score graphic.
  // Only relax the no-board state for its verified, editable turn. Recheck
  // the current analysis at save time, including any new exclusions.
  function canReviewGap(d, group, ms, recheck = false) {
    const gap = group?.gapTurn
    if (!gap || gap.ms !== ms || group.last?.id !== gap.pitchId) return false
    const span = d.spans.findLast((s) => s.start <= ms)
    if (span?.kind !== 'absent' || span.end < ms) return false
    return (
      !recheck ||
      deriveGame(d).gapTurns.some(
        (g) =>
          g.pitchId === gap.pitchId &&
          g.ms === ms &&
          g.side === gap.side &&
          g.no === gap.no &&
          g.batter === gap.batter
      )
    )
  }
  const canEditGroup = (group, snapshot) => {
    const status = inspect()
    if (status.busy || status.editing || !form.hidden || (!current() && recording()?.game)) return false
    if (group.record) return true
    const d = snapshot ?? data()
    return !blockedAt(d.spans, group.ms) || canReviewGap(d, group, group.ms)
  }
  const atBats = createAtBats({
    jump: canJump,
    inspectAction: chooseAction,
    canEdit: canEditGroup,
    mark: (group) => editPlay(group.record, group),
    remove: (group) => undo(group.record),
    hold: (group) => {
      if (!canEditGroup(group) || group.record) return
      const pitch = group.last.actions[0]
      if (pitch.hold) delete pitch.hold
      else pitch.hold = true
      refresh(true)
    },
    collected: (known, evidence) => open(source, 'capture', { known, evidence })
  })
  get('openAtBats').onclick = () => {
    open('current', 'atBats', { last: true })
    show('analysisPanel')
  }

  function warn(message = '') {
    put('analysisError', message)
    get('analysisError').hidden = !message
  }
  function stop() {
    playback.stop()
    simulation.close()
    clearInterval(timer)
    timer = null
    put('playToggle', '흐름 재생')
  }
  function sequenceFor(event) {
    if (!event || !considered(event)) return []
    return groups.get(event.kind === 'pitch' ? event.id : event.related) ?? fieldSequence(event, actions)
  }
  function showSequence(event) {
    const sequence = sequenceFor(event)
    get('sequence').hidden = sequence.length < 2
    get('replaySequence').hidden = sequence.length < 2 || !canJump()
    const links = get('sequenceList')
    links.replaceChildren()
    if (sequence.length < 2) return
    const pitch = sequence[0].kind === 'pitch'
    put('sequenceTitle', pitch ? '이 투구에 이어진 동작' : '같은 화면에서 함께 측정한 동작')
    put('replaySequence', pitch ? '한 투구 이어보기' : '한 장면 이어보기')
    for (const item of sequence) {
      const link = element('button', actionLabel(item) + ' ' + stamp(item.ms).slice(0, -2))
      link.setAttribute('aria-pressed', String(item === event))
      link.className = 'small'
      link.onclick = () => {
        if (!list.some((e) => e.action === item)) {
          filter.value = 'action'
          draw()
        }
        move(list.findIndex((e) => e.action === item))
      }
      links.append(link)
    }
  }
  function displayPlay(redraw = false) {
    const e = list[index],
      status = inspect(),
      ref = !!e?.seq
    const play = e?.play && !status.busy && !status.editing && form.hidden
    put('playProgress', list.length ? index + 1 + ' / ' + list.length : '0건')
    get('playCursor').max = Math.max(0, list.length - 1)
    get('playCursor').value = index
    get('playCursor').disabled = get('playToggle').disabled = list.length < 2
    get('playFirst').disabled = get('playPrev').disabled = index === 0
    get('playNext').disabled = index + 1 >= list.length
    get('editPlay').hidden = get('undoPlay').hidden = !play
    get('seekPlay').hidden = !e || !canJump() || e.ms == null
    get('startAnalysis').hidden =
      !!status.book.events.length ||
      !!status.vision?.stats.frames ||
      !current() ||
      !status.ready ||
      status.running ||
      status.editing ||
      status.busy
    const event = e?.action
    showSequence(event)
    const canReview = event && !status.busy && !status.editing
    get('confirmAction').hidden = !canReview || event.kind === 'repeat' || event.review === 'accept'
    get('excludeAction').hidden = !canReview || event.review === 'reject'
    get('resetAction').hidden = !canReview || !event.review
    get('replayAction').hidden = !event || !canJump()
    get('simulateAction').hidden =
      !event || (!event.ball.length && !event.player.length && sequenceFor(event).length < 2)
    get('recordAction').hidden = !current() || !event || !considered(event) || !canJump() || !form.hidden
    get('showTrack').hidden =
      e?.trackIndex == null &&
      !(event && considered(event) && (event.ball.length > 1 || event.player.length > 1))
    get('playList').hidden = !e
    if (!e) {
      put('playLabel', '경기 흐름')
      put(
        'playTitle',
        all.length
          ? '해당 항목이 없습니다'
          : status.running && current()
            ? '첫 판독을 기다립니다'
            : '기록을 준비하세요'
      )
      put('playScore', '')
      put(
        'playDetail',
        all.length
          ? '다른 필터로 확인하세요.'
          : current()
            ? '위에서 영상을 불러와 검증을 시작하거나 타석을 기록하세요.'
            : '이 자료에 시간순 기록이 없습니다.'
      )
      put('playNote', current() ? '영상 없이 둘러보려면 ‘KT–삼성 5차전’을 선택하세요.' : '')
      return
    }
    const time = ref ? '순서 ' + e.seq : stamp(e.ms)
    put('playLabel', [time, e.inning && halfLabel(e), e.label].filter(Boolean).join('  ·  '))
    put('playTitle', e.title)
    put('playScore', e.score ? '원정 ' + e.score[0] + '  –  ' + e.score[1] + ' 홈' : '')
    put('playDetail', e.detail ?? '')
    const clip = e.mbc
      ? 'MBC ' +
        stamp(Math.round(1000 * e.mbc.start)) +
        ' ~ ' +
        stamp(Math.round(1000 * e.mbc.end)) +
        '\n' +
        e.mbc.observed +
        ' ' +
        e.mbc.matched
      : ''
    put('playNote', [e.note, clip].filter(Boolean).join('\n'))
    get('playCursor').setAttribute('aria-valuetext', time + ' ' + e.title)
    flowTable(list, index, ref, move, redraw)
  }

  function move(i) {
    stop()
    index = Math.max(0, Math.min(i, list.length - 1))
    displayPlay()
  }

  function makeList(d, reset) {
    const old = list[index],
      follow = !old || (index === list.length - 1 && current() && !timer)
    const ref = !!d.game
    groups = pitchSequences(d.analysis?.vision)
    actions = d.analysis?.vision?.events ?? []
    all = ref ? referenceFlow(d) : videoFlow(d)
    const optionsByType = ref
      ? [
          ['scored', '득점', (e) => e.scored],
          ['clip', 'MBC 장면', (e) => e.mbc]
        ]
      : [
          ['action', '자동 동작', (e) => e.kind === 'action'],
          ['pitch', '투구별 흐름', (e) => e.action?.kind === 'pitch' && considered(e.action)],
          ['heldPitch', '투구 집계 보류', (e) => contextHeld(e.action)],
          ['change', '점수 변화', (e) => e.kind === 'change'],
          ['manual', '직접 기록', (e) => e.kind === 'manual'],
          ['motion', '움직임', (e) => e.kind === 'motion'],
          ['count', '볼카운트', (e) => e.kind === 'count'],
          ['gap', '제외 구간', (e) => e.kind === 'gap']
        ]
    const mode = reset ? '' : filter.value
    options(
      'playFilter',
      [
        ['', '전체 ' + all.length + '건'],
        ...optionsByType.map(([k, title, test]) => [k, title + ' ' + all.filter(test).length + '건'])
      ],
      mode
    )
    const test = optionsByType.find(([id]) => id === filter.value)?.[2]
    list = test ? all.filter(test) : all
    if (timer && list.length < 2) stop()
    const innings = [...new Set(all.filter((e) => e.inning).map(halfLabel))]
    options('jumpInning', [['', '이닝으로 이동'], ...innings.map((k) => [k, k])])
    get('jumpInning').disabled = !innings.length
    get('markKey').hidden = source !== 'ks5'
    const previous = old
      ? list.findIndex((e) =>
          ref
            ? e.seq === old.seq
            : e.kind === old.kind &&
              e.ms === old.ms &&
              e.trackIndex === old.trackIndex &&
              e.play === old.play &&
              e.action?.id === old.action?.id
        )
      : -1
    index = reset ? 0 : follow ? Math.max(0, list.length - 1) : Math.max(0, previous)
    put(
      'flowHint',
      (ref
        ? '타석과 타석 중의 플레이를 순서대로 재생합니다.' +
          (all.some((e) => e.mbc) ? ' MBC 시각은 보도 영상 기준이며 전체 다시보기와 다릅니다.' : '')
        : '동작은 영상 시각, 점수는 판독이 확정된 시각 순으로 표시합니다. 투구별 흐름에서 연결된 동작을 확인하세요.') +
        (list.length > 60 ? ' 표에는 선택 지점 주변 60건이 표시됩니다.' : '')
    )
    displayPlay(true)
  }

  function drawMotion(index, redraw = false) {
    const t = tracks[Number(get('trackList').value)]
    if (!t) return
    const last = t.points.length - 1
    motionFrame(t, Math.min(index ?? last, last), canJump(), drawMotion, redraw)
  }

  function drawMatch() {
    const marks = measured() && news(clip) && recordedClips[news(clip) - 1]?.fieldMarks
    showFieldChecks(marks, marks ? recording().analysis.vision.events : [], chooseAction)
    showPitchReview()
    showPlateMatches(data(), (ms) => open(source, 'atBats', { ms }))
    get('matchControls').hidden = !current()
    if (!current()) {
      const stored = recording().analysis.comparison
      get('matchList').hidden = !stored?.targets
      if (stored?.targets) showMatches(stored.rows, { events: stored.targets }, canJump())
      else
        put(
          'matchHint',
          measured()
            ? !news(clip)
              ? '원본에서 눈으로 확인한 투구 시각 기준입니다. 타석이 중계 도중 잘리거나 카메라가 다른 곳을 비춘 경우 공식 투구 수와 다를 수 있습니다.'
              : marks
                ? '선수와 공의 이동을 대조하는 편집 영상입니다. 경기 점수나 타석별 결과는 집계하지 않습니다.'
                : '이 보도에서는 점수판을 지정하지 않았습니다. 위 표의 검출 시각을 누르면 해당 투구의 동작을 볼 수 있습니다.'
            : '이 자료에는 저장된 점수 대조 내역이 없습니다.'
        )
      return
    }
    const { source: input, book } = inspect()
    const disabled = isDemo(input) || (!input && !book.events.length)
    get('linkGame').disabled = disabled
    get('matchList').hidden = disabled || !isLinked()
    if (disabled)
      put(
        'matchHint',
        '예시 영상과 실제 경기 기록은 비교하지 않습니다. 대조할 녹화 파일이나 허용된 화면을 선택하세요.'
      )
    else if (!isLinked())
      put(
        'matchHint',
        '같은 경기인지 원정·홈 순서까지 확인하세요. 투구 전후 상황과 득점 순서를 따로 대조합니다. 일치한 참고 기록은 직접 확인한 뒤 반영할 수 있습니다.'
      )
    else showMatches(comparison(), reference(), canJump())
  }

  function showArchivedTeams(d) {
    const editable = source === 'import' && !d.game
    get('archiveReview').hidden = !editable
    if (!editable) return
    const last = finalState(d).score
    if (document.activeElement !== get('archiveAway')) get('archiveAway').value = d.teams.away
    if (document.activeElement !== get('archiveHome')) get('archiveHome').value = d.teams.home
    get('archiveOfficial').disabled = !last
    get('archiveOfficial').checked = !!last && d.endConfirmedByUser === true
    put(
      'archiveFinal',
      last ? '경기 종료와 최종 점수 직접 확인 · ' + last.join(' 대 ') : '확인할 점수가 없습니다.'
    )
  }
  function editArchivedTeams(event) {
    if (source !== 'import' || imported.game || view !== 'report') return
    const check = get('archiveOfficial')
    const teams = {
      away: get('archiveAway').value.trim() || '원정팀',
      home: get('archiveHome').value.trim() || '홈팀'
    }
    if (event.target !== check && (teams.away !== imported.teams.away || teams.home !== imported.teams.home))
      check.checked = false
    imported.teams = teams
    imported.endConfirmedByUser = !!imported.events.length && check.checked
    imported.outcome = outcomeText(imported)
    draw()
  }
  for (const name of ['archiveAway', 'archiveHome', 'archiveOfficial']) get(name).onchange = editArchivedTeams

  function draw(reset = false, selection) {
    if (panel.hidden) return
    syncFile()
    get('measuredInfo').hidden = !measured()
    const d = data(),
      ref = d.game
    setHeader(d, current())
    choose('analysisSources', 'source', source)
    choose('analysisTabs', 'view', view)
    for (const id of ['timeline', 'atBats', 'capture', 'players', 'motion', 'match', 'report'])
      get(id + 'View').hidden = id !== view
    for (const id of ['atBats', 'capture'])
      get('analysisTabs').querySelector('[data-view="' + id + '"]').hidden = !!ref
    if (view === 'atBats') atBats.draw(d, reset, selection)
    if (view === 'capture') playback.draw(d, reset, selection)
    if (view === 'timeline') makeList(d, reset)
    if (view === 'players') {
      choose('teamChoice', 'team', side)
      for (const b of get('teamChoice').children) b.textContent = (ref ?? d.teams)[b.dataset.team]
      showPlayers(
        d,
        side,
        (player) => open(source, 'atBats', { player }),
        (scope) => open(source, 'capture', { scope }),
        (ms, view, revision, evidence) =>
          open(source, view, view === 'capture' ? { known: ms, revision, evidence } : { ms })
      )
    }
    if (view === 'motion') {
      tracks = motionList(d, current(), selectedTrack)
      get('startTrack').disabled = !current() || !inspect().canTrack || !form.hidden
      if (tracks.length) drawMotion(reset ? null : Number(get('trackFrame').value), true)
    }
    if (view === 'match') drawMatch()
    if (view === 'report') {
      showArchivedTeams(d)
      showReport(d, (ms, view, revision, evidence) => {
        if (view === 'capture') return open(source, 'capture', { known: ms, revision, evidence })
        open(source, 'atBats', { ms })
        show('atBatsView')
      })
    }
    const foot = get('analysisFoot')
    foot.replaceChildren()
    if (source === 'ks5') {
      foot.append('KT–삼성 참고 자료 · 티빙 재생 시각과 광고 구간 미확인 · ')
      for (const [key, label] of [
        ['play', '타석 기록'],
        ['box', '박스스코어'],
        ['mbc', 'MBC 보도']
      ]) {
        const a = element('a', label)
        a.href = ks5.sources[key]
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        foot.append(a, ' ')
      }
    } else if (measured()) {
      get('measuredTime').hidden = !recording().analysis.vision.events.some((e) =>
        e.signals.includes('timeSignal')
      )
      put(
        'measuredAbout',
        clips.options[clip].hasAttribute('data-reviewed')
          ? '자동 분석에 타석·득점자를 영상으로 대조해 추가했습니다. 직접 기록 시각은 중계에서 결과를 확인한 순서를 재현한 값입니다. 공식 기록지와 다를 수 있습니다.'
          : !news(clip)
            ? '팀과 선수 명단을 지정하고 중계에서 점수판을 자동으로 찾았습니다. 투구와 장면은 자동 검출값입니다. 타석 결과를 대조하려면 영상 대조본을 선택하세요.'
            : news(clip) === 14
              ? '주심으로 보이는 인물이 양팔을 든 뒤에도 공이 날아갑니다. 타임 신호 3D 재생에서 자세와 궤적을 확인하세요. 신호가 확인된 동작은 검토 전까지 투구 수에서 빠집니다.'
              : news(clip) >= 12
                ? '엠빅뉴스에서 직접 표시한 주자·수비수와 공의 위치를 대조합니다. 카메라가 바뀌거나 같은 플레이를 다시 보여 주는 구간은 따로 봅니다.'
                : news(clip) >= 10
                  ? '엠빅뉴스 전체 영상에서 공과 선수의 움직임을 대조합니다. 10번은 2초 안팎으로 이어 붙인 투구, 11번은 예고와 본편에 반복되는 번트가 있습니다. 편집 영상으로 한 경기를 집계할 수는 없습니다.'
                  : news(clip) >= 7
                    ? '10월 보도에서 직접 표시한 투구와 공 중심을 대조합니다. 7번은 25초, 8번은 22초, 9번은 12초부터입니다. 수집 단계의 번트 자세에서 배트 관측 구간을 확인할 수 있습니다.'
                    : news(clip) >= 5
                      ? '먼저 표시한 투구·스윙·공 중심과 영상 관측을 대조합니다. 5번은 25초부터, 6번은 27초부터이며 같은 영상으로 검출기를 개선했습니다. 반복 화면은 새 투구로 세지 않습니다.'
                      : news(clip) >= 3
                        ? '보도 전체에서 측정한 동작입니다. 타석과 공 중심을 먼저 표시한 뒤 같은 화면으로 검출기를 개선했습니다. 공이 가려져 확인할 수 없었던 위치는 기준점에서 뺐습니다.'
                        : '공개 보도에서 측정한 좌표와 시각입니다. 대조 구간은 편집된 보도의 일부입니다.'
      )
      const link = element('a', !news(clip) ? 'VTV 중계 원본' : 'MBC 보도 원문')
      link.href = !news(clip)
        ? clips.options[clip].dataset.game === '13197'
          ? 'https://commons.wikimedia.org/wiki/File%3ALiga_Mayor_de_B%C3%A9isbol_Profesional_-_Marineros_de_Carabobo_Vs._Senadores_de_Caracas.webm'
          : 'https://commons.wikimedia.org/wiki/File:Liga_Mayor_de_B%C3%A9isbol_Profesional_-_Guerreros_de_Lara_vs_Caciques_de_Distrito_Capital.webm'
        : [
            'https://imnews.imbc.com/replay/2026/nwtoday/article/6864134_37013.html',
            'https://imnews.imbc.com/replay/2026/nwtoday/article/6862390_37013.html',
            'https://imnews.imbc.com/replay/2026/nwtoday/article/6863039_37013.html',
            'https://imnews.imbc.com/replay/2026/nwdesk/article/6863944_37005.html',
            'https://imnews.imbc.com/replay/2026/nwdesk/article/6819603_37005.html',
            'https://imnews.imbc.com/replay/2026/nwdesk/article/6819468_37004.html',
            'https://imnews.imbc.com/replay/2026/nwdesk/article/6857386_37005.html',
            'https://imnews.imbc.com/replay/2026/nwdesk/article/6859436_37005.html',
            'https://imnews.imbc.com/replay/2026/nwtoday/article/6858054_37013.html',
            'https://imnews.imbc.com/original/mbig/6759433_29041.html',
            'https://imnews.imbc.com/original/mbig/6719291_29041.html',
            'https://imnews.imbc.com/original/mbig/6816889_31131.html',
            'https://imnews.imbc.com/original/mbig/6752511_29041.html',
            'https://imnews.imbc.com/original/mbig/6703606_29041.html'
          ][news(clip) - 1]
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      foot.append('30fps 분석 · 영상과 음성은 포함하지 않습니다. 수정 후 분석 저장으로 보관하세요. ', link)
    } else if (source === 'import') {
      foot.textContent =
        '불러온 JSON은 현재 영상과 독립된 자료입니다. 변경 사항은 분석 저장으로 따로 보관하세요.'
      if (imported.source) {
        const { title, url, license, licenseUrl, changes } = imported.source
        foot.append(' 출처 ')
        for (const [label, href] of [
          [title, url],
          [license, licenseUrl]
        ]) {
          const a = element('a', label)
          a.href = href
          a.target = '_blank'
          a.rel = 'noopener noreferrer'
          foot.append(a, ' · ')
        }
        foot.append(changes)
      }
    }
  }

  function open(nextSource = source, nextView = view, selection) {
    opening++
    stop()
    warn()
    if (nextSource !== source) {
      get('sameRecording').checked = false
      side = 'away'
      selectedTrack = ''
    }
    if (nextView === 'match' && (nextSource === 'ks5' || (nextSource === 'import' && imported.game))) {
      if (nextSource !== 'current') {
        const id = nextSource === 'import' && imported?.game ? 'import' : 'ks5'
        if (get('compareGame').value !== id) get('linkGame').checked = false
        get('compareGame').value = id
      }
      nextSource = 'current'
    }
    source = nextSource
    view = nextView
    panel.hidden = false
    get('analysisToggle').setAttribute('aria-expanded', 'true')
    draw(true, selection)
    refreshDownload()
  }

  function close() {
    opening++
    stop()
    get('sameRecording').checked = false
    reviewFile?.(null)
    panel.hidden = true
    get('analysisToggle').setAttribute('aria-expanded', 'false')
    refreshDownload()
  }
  get('analysisToggle').onclick = () => {
    if (panel.hidden) {
      open()
      show('analysisPanel')
    } else close()
  }
  get('closeAnalysis').onclick = close
  get('printReport').onclick = () => window.print()
  get('saveReport').onclick = () => {
    try {
      saveFile('baseball-report.html', reportPage(data()), 'text/html;charset=utf-8')
      warn()
    } catch (error) {
      warn(error.message)
    }
  }
  get('startAnalysis').onclick = () => {
    stop()
    start()
    show('stage')
  }
  get('startTrack').onclick = () => {
    stop()
    track()
    show('tracker')
  }
  for (const b of get('analysisSources').children)
    b.onclick = () =>
      b.dataset.source === 'measured' ? openMeasured(clip) : open(b.dataset.source, 'timeline')
  clips.onchange = () => openMeasured(clips.selectedIndex)
  get('openGame').onclick = () => openMeasured(firstGame?.index)
  get('measuredCollection').onclick = () => open('measured', 'capture', { scope: 'pitches' })
  function replayRun() {
    const scenes = deriveGame(recording()).field.filter((s) => s.people)
    const chosen =
      scenes.find((s) => s.routes.some((r) => s.arrivals.some((a) => a.to === r.to))) ??
      scenes.find((s) => s.routes.length && s.trackingPan) ??
      scenes.find((s) => s.routes.length) ??
      scenes.find((s) => s.batterRun) ??
      scenes.find((s) => s.balls) ??
      scenes[0]
    if (chosen) chooseAction(chosen.actions[0], chosen.actions)
    else warn('현재 검토 상태에서 재생할 선수 이동이 없습니다.')
  }
  get('measuredTime').onclick = () => {
    const e = recording().analysis.vision.events.find((e) => e.signals.includes('timeSignal'))
    if (e) chooseAction(e.id, true)
  }
  get('measuredRunning').onclick = replayRun
  get('measuredReplay').onclick = () => {
    const d = recording()
    const events = d.analysis.vision.events.filter((e) => e.kind === 'pitch' && considered(e))
    const chosen =
      (news(clip) >= 3
        ? events.find(
            (e) =>
              e.signals.includes('platePixels') &&
              e.signals.includes('followThrough') &&
              e.ball.length >= 6 &&
              e.platePlayers?.batter &&
              e.platePlayers.catcher
          )
        : !news(clip)
          ? events.find((e) => e.view === 'plate' && e.ball.length >= 4 && e.player.length)
          : events.find((e) => e.signals.includes('plateReturn'))) ??
      events.find((e) => e.ms >= (d.analysis.pitchChecks?.fromMs ?? 0)) ??
      events[0]
    if (chosen) chooseAction(chosen.id, true)
    else warn('현재 검토 상태에서 재생할 투구가 없습니다.')
  }
  for (const b of get('analysisTabs').children) b.onclick = () => open(source, b.dataset.view)
  for (const b of get('teamChoice').children)
    b.onclick = () => {
      side = b.dataset.team
      draw()
    }
  get('linkGame').onchange = drawMatch
  get('compareGame').onchange = () => {
    get('linkGame').checked = false
    drawMatch()
  }
  get('trackList').onchange = () => {
    selectedTrack = get('trackList').value
    drawMotion(null, true)
  }
  get('trackFrame').oninput = () => drawMotion(Number(get('trackFrame').value))
  get('playCursor').oninput = () => move(Number(get('playCursor').value))
  get('playFirst').onclick = () => move(0)
  get('playPrev').onclick = () => move(index - 1)
  get('playNext').onclick = () => move(index + 1)
  get('seekPlay').onclick = () => {
    stop()
    canJump()?.(list[index].ms)
  }
  get('showTrack').onclick = () => {
    const item = list[index]
    if (item.action) {
      const { vision, tracks } = data().analysis
      selectedTrack = String(
        tracks.length + actionTracks(vision).findIndex((t) => t.actionId === item.action.id)
      )
    } else selectedTrack = String(item.trackIndex)
    open(source, 'motion')
    show('motionView')
  }
  get('replayAction').onclick = () => {
    if (!list[index]?.action || !canJump()) return
    stop()
    replay?.(list[index].action)
  }
  get('simulateAction').onclick = () => {
    const event = list[index]?.action
    if (!event) return
    stop()
    const sequence = sequenceFor(event)
    simulation.open(sequence.length ? sequence : [event], data())
  }
  get('replaySequence').onclick = () => {
    const sequence = sequenceFor(list[index]?.action)
    if (sequence.length < 2 || !canJump()) return
    stop()
    replay?.(sequence)
  }
  get('recordAction').onclick = async () => {
    const event = list[index]?.action
    if (!current() || !event || !considered(event) || !canJump()) return
    stop()
    try {
      if (await locate(event.ms)) editPlay(null)
    } catch (error) {
      warn(error.message)
    }
  }
  function decide(value) {
    const e = list[index]?.action
    if (!e || inspect().busy || inspect().editing) return
    stop()
    const before = data()
    const verified = before.endConfirmedByUser && finalState(before).score
    if (value) e.review = value
    else delete e.review
    if (verified && verified.join() !== finalState(data()).score?.join()) {
      if (current()) get('official').checked = false
      else if (source === 'import') imported.endConfirmedByUser = false
    }
    if (current()) updated?.()
    else if (linkedFile()) reviewFile?.(recording(), true)
    const pos = index
    draw()
    move(pos)
  }
  get('confirmAction').onclick = () => decide('accept')
  get('excludeAction').onclick = () => decide('reject')
  get('resetAction').onclick = () => decide()
  get('playToggle').onclick = () => {
    if (timer) return stop()
    simulation.close()
    if (index >= list.length - 1) move(0)
    put('playToggle', '흐름 정지')
    timer = setInterval(() => {
      if (index < list.length - 1) index++
      displayPlay()
      if (index >= list.length - 1) stop()
    }, 2500)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })
  filter.onchange = () => {
    stop()
    draw()
    move(0)
  }
  function findPlay(predicate) {
    stop()
    filter.value = ''
    draw()
    move(list.findIndex(predicate))
  }
  get('jumpInning').onchange = () => {
    const inning = get('jumpInning').value
    if (inning) findPlay((e) => halfLabel(e) === inning)
  }
  get('markKey').onclick = () => findPlay((e) => e.seq === 48)

  function openArchive(json, selection = null) {
    const next = parseArchive(json)
    if (get('compareGame').value === 'import') get('linkGame').checked = false
    get('sameRecording').checked = false
    imported = next
    get('analysisSources').querySelector('[data-source="import"]').hidden = false
    const choices = [['ks5', 'KT–삼성 5차전']]
    if (imported.game)
      choices.push(['import', imported.game.away + '–' + imported.game.home + ' · 불러온 기록'])
    options('compareGame', choices)
    if ((selection?.known != null || selection?.at != null) && !next.game) open('import', 'capture', selection)
    else open('import', 'timeline')
    updated?.()
  }
  get('openAnalysis').onclick = () => get('analysisFile').click()
  get('analysisFile').onchange = async (event) => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    try {
      if (file.size > 32 * 1024 * 1024) throw new Error('32MB 이내의 JSON 파일을 선택하세요.')
      openArchive(await file.text())
    } catch (error) {
      warn(
        error instanceof SyntaxError || error instanceof TypeError
          ? 'JSON 내용을 확인하세요. 검증 결과와 타석별 분석 자료를 열 수 있습니다.'
          : error.message
      )
    }
  }
  const selectedReport = () => (current() ? captureReport() : withScorecard(data()))
  get('saveAnalysis').onclick = () => {
    try {
      const report = selectedReport()
      save(report.game ? 'game-reference.json' : 'baseball-analysis.json', report)
      warn()
    } catch (error) {
      warn(error.message)
    }
  }

  const field = (name) => form.elements.namedItem(name)
  function suggestPlayers(changed) {
    if (!playEdit) return
    const lineup = (playEdit.archive ? playEdit.archive.analysis.lineup : inspect().lineup) ?? []
    const side = field('side').value,
      slot = Number(field('slot').value)
    const hitters = lineup.filter((p) => p.slot !== 'P' && (!side || p.side === side))
    const pitchers = lineup.filter((p) => p.slot === 'P' && (!side || p.side === opposite(side)))
    for (const [id, players] of [
      ['batterNames', hitters],
      ['runnerNames', hitters],
      ['pitcherNames', pitchers]
    ]) {
      get(id).replaceChildren(
        ...players.map((p) =>
          Object.assign(element('option'), {
            value: id === 'runnerNames' && p.no ? p.name + ' #' + p.no : p.name,
            label: [p.slot === 'P' ? '투수' : p.slot + '번', p.no && '#' + p.no].filter(Boolean).join(' ')
          })
        )
      )
    }
    if (!changed || !lineup.length) return
    const name = field('batter').value.trim()
    if (changed === 'side' || changed === 'slot') {
      const candidates = hitters.filter((p) => side && slot === p.slot)
      // Retain a manually chosen substitute in this slot. Never keep a
      // known player from the previous team or from another batting slot.
      const old = lineup.some((p) => p.slot !== 'P' && p.name === name)
      if (!name || (old && !hitters.some((p) => p.name === name && (!slot || slot === p.slot)))) {
        field('batter').value = candidates.length === 1 ? candidates[0].name : ''
        field('no').value = candidates.length === 1 ? candidates[0].no : ''
      } else if (old) {
        field('no').value = identify(lineup, { side, batter: name, slot }).no
      }
    }
    if (changed === 'batter') {
      const matching = hitters.filter((p) => p.name === name)
      const selected = matching.length === 1 ? matching : matching.filter((p) => slot === p.slot)
      field('no').value = selected.length === 1 ? selected[0].no : ''
      if (selected.length === 1) field('slot').value = selected[0].slot
    }
    if (changed === 'pitcher' || changed === 'side') {
      const pitcher = field('pitcher').value.trim()
      const matching = pitchers.filter((p) => p.name === pitcher)
      if (changed === 'side' && !matching.length && lineup.some((p) => p.slot === 'P' && p.name === pitcher))
        field('pitcher').value = ''
      field('pitcherNo').value = matching.length === 1 ? matching[0].no : ''
    }
  }
  for (const name of ['side', 'slot', 'batter', 'pitcher']) field(name).onchange = () => suggestPlayers(name)
  optionsForResult()
  function showSteal() {
    const active = stealAttempt(field('code').value)
    for (const key of ['runner', 'targetBase']) field(key).closest('label').hidden = !active
  }
  field('code').onchange = showSteal
  function optionsForResult() {
    for (const [code, title] of [['', '결과 선택'], ...Object.entries(outcomes)]) {
      field('code').append(Object.assign(element('option', title), { value: code }))
    }
  }
  function cancelPlay() {
    playEdit = null
    form.hidden = true
    form.reset()
  }
  function editPlay(play, group = null) {
    const s = inspect()
    if (!form.hidden || s.busy || s.editing || (group ? !canEditGroup(group) : !play && !s.canMark)) return
    const ms = play?.ms ?? group?.ms ?? s.ms
    stop()
    const archive = (group || play) && !current() ? recording() : null
    if (!s.running && (!archive || linkedFile())) pauseVideo()
    if (!play && !group) {
      try {
        const reason = markBlock?.()
        if (reason) {
          put('tip', reason + ' · 타석을 기록할 수 없습니다. 경기 화면에서 다시 선택하세요.')
          return
        }
      } catch (error) {
        put('tip', error.message)
        return
      }
    }
    form.reset()
    playEdit = { ms, play, group, archive, origin: source }
    const observed = boardSnapshot(
      archive ?? s.book.report(),
      s.running && ms > s.book.lastMs && ms - s.book.lastMs <= 1500 ? s.book.lastMs : ms
    )
    const values = play
      ? { ...play, runners: play.scorers.join(', ') }
      : (group?.draft ?? { inning: observed.inning, ...identify(s.lineup ?? [], observed) })
    for (const key of [
      'inning',
      'side',
      'slot',
      'no',
      'batter',
      'pitcher',
      'pitcherNo',
      'code',
      'runner',
      'targetBase',
      'runners',
      'note',
      'rbi'
    ]) {
      field(key).value = values[key] ?? ''
    }
    showSteal()
    suggestPlayers()
    put(
      'playAt',
      (archive ? (measured() ? '중계 실측 · ' : '불러온 기록 · ') : '') +
        stamp(ms) +
        ' · ' +
        (play ? '타석 수정' : '타석 기록')
    )
    put(
      'playHint',
      group?.advance?.joint
        ? '타석 결과와 같은 투구의 주자 변화입니다. 도루나 다른 진루 원인을 확인했을 때만 주자 기록을 따로 남기세요. 타자 성적은 타석에서 기록합니다.'
        : group?.advance?.runnerOut
          ? '타자와 볼카운트가 이어졌습니다. 주자가 사라지고 아웃이 늘었습니다. 도루 실패인지 견제사인지 원본에서 확인한 뒤 기록하세요.'
          : group?.advance
            ? '타석 도중 주자 이동 · 타자는 타석을 계속합니다. 폭투나 도루가 명확하지 않으면 주자 진루로 남기세요. 득점자는 직접 확인하세요.'
            : group?.gapTurn && !play
              ? '등번호와 앞선 타순에서 찾은 타자 후보입니다. 마지막 투구에 저장합니다. 원본에서 타자와 투수, 결과를 각각 확인하세요.'
              : group?.estimate && !play && !group.draft.note
                ? '영상 추정 · ' +
                  group.estimate.label +
                  ' · ' +
                  group.estimate.reason +
                  '. 원본에서 확인한 결과만 기록하세요.'
                : group?.transition && !play
                  ? group.transition.title +
                    ' · ' +
                    group.transition.reason +
                    '. 원본에서 결과를 확인한 뒤 기록하세요.'
                  : group?.captionOnly
                    ? '투구와 연결되지 않은 타자 자막입니다. 표시된 자막 관찰 시각에 저장합니다. 실제 타석과 결과를 확인한 경우에만 기록하세요.'
                    : group?.draft.note
                      ? '참고 기록에 있는 값을 채웠습니다. 영상과 대조한 뒤 반영하세요.'
                      : group
                        ? '마지막 투구 시각으로 고정했습니다. 타자, 투수와 결과를 확인하고 확인된 타점·득점자만 입력하세요.'
                        : observed.score
                          ? '입력 시각이 고정됐습니다. 타점과 주자는 직접 확인하세요.'
                          : '점수판 미확인 · 경기 화면임을 직접 확인한 경우만 입력하세요.'
    )
    form.hidden = false
    refresh(true)
    show('playForm')
  }
  get('addPlay').onclick = () => editPlay(null)
  get('cancelPlay').onclick = () => {
    cancelPlay()
    refresh(true)
  }
  get('editPlay').onclick = () => editPlay(list[index]?.play)
  function undo(p) {
    if (!p || (!current() && (!recording() || recording().game))) return
    const target = current() ? evidence : recording().analysis
    revisePlay(target, p, null, current() ? inspect().book.lastMs : recording().sourceMs)
    if (playEdit?.play === p) cancelPlay()
    refresh(true)
  }
  get('undoPlay').onclick = () => undo(list[index]?.play)
  form.onsubmit = (event) => {
    event.preventDefault()
    if (!playEdit) return
    try {
      const { ms, play, group, archive } = playEdit
      const { book } = inspect()
      if (archive && (source !== playEdit.origin || archive !== recording()))
        throw new Error('다른 자료가 열렸습니다. 취소 후 다시 선택하세요.')
      if (
        !play &&
        ms <= (archive?.sourceMs ?? book.lastMs) &&
        blockedAt(archive?.spans ?? book.spans, ms) &&
        !canReviewGap(archive ?? data(), group, ms, true)
      ) {
        throw new Error('판독 제외 구간입니다. 경기 화면에서 다시 선택하세요.')
      }
      const raw = Object.fromEntries(
        [...form.elements].filter((el) => el.name).map((el) => [el.name, el.value])
      )
      const entry = manualPlay(raw, ms)
      if (group?.advance && !ongoing(entry.code))
        throw new Error('주자 진루, 폭투, 도루 또는 도루 실패를 선택하세요. 타석 결과는 따로 기록합니다.')
      revisePlay(archive?.analysis ?? evidence, play, entry, archive?.sourceMs ?? book.lastMs)
      cancelPlay()
      if (group) {
        open(archive ? source : 'current', 'atBats', { ms: group.ms })
        refresh(true)
        show('atBatsView')
        return
      }
      open(archive ? source : 'current', 'timeline')
      move(list.findIndex((e) => e.play === entry))
      refresh(true)
      show('playCard')
    } catch (error) {
      put('playHint', error.message)
    }
  }
  function refreshDownload() {
    const s = inspect()
    const selected = !panel.hidden && !current()
    get('download').disabled =
      !!s.busy ||
      (!selected &&
        s.book.lastMs < 0 &&
        !evidence.plays.length &&
        !evidence.tracks.length &&
        !evidence.plans?.length &&
        !s.vision?.events.length)
    get('download').title = selected
      ? '선택한 분석 자료와 전술 계획 저장'
      : '현재 영상의 경기 기록과 전술 계획 저장'
    get('saveAnalysis').disabled = !!s.busy && current()
  }
  let lastObservation
  function refresh(force = false) {
    const s = inspect(),
      b = s.book
    const blocked = s.canMark && s.ms <= b.lastMs ? blockedAt(b.spans, s.ms) : null
    get('addPlay').disabled = !s.canMark || !!blocked || !form.hidden
    get('addPlay').title = blocked ? '기록 대기 · ' + blocked : '현재 장면의 타자와 결과를 기록합니다.'
    get('trackOpen').disabled = !s.canTrack || !form.hidden
    refreshDownload()
    const observationKey = [
      s.revision,
      s.vision?.events.length,
      b.events.length,
      b.spans.length,
      b.counts.length,
      b.graphics.revision,
      evidence.plays.length
    ].join('|')
    if (force || observationKey !== lastObservation) {
      lastObservation = observationKey
      const observed = { ...b.report(), analysis: collected() }
      showLatest(observed, latestPlates(observed))
    }
    if (panel.hidden) return
    const gapSecond = !['active', 'pending'].includes(b.status) ? Math.floor(b.lastMs / 1000) : 0
    const key = [
      b.events.length,
      b.spans.length,
      b.counts.length,
      b.graphics.revision,
      gapSecond,
      form.hidden,
      s.source,
      s.revision,
      s.running,
      s.busy,
      s.editing,
      s.ready,
      s.canSeek,
      s.canTrack,
      s.official,
      s.teams.away,
      s.teams.home,
      evidence.plays.length,
      evidence.tracks.length
    ].join('|')
    if (force || key !== lastKey) {
      lastKey = key
      if (current() || force || source === 'import') draw()
    }
  }
  function resetSource() {
    opening++
    stop()
    cancelPlay()
    evidence = blank()
    get('sameRecording').checked = false
    reviewFile?.(null)
    get('linkGame').checked = false
    selectedTrack = ''
    lastKey = null
    lastObservation = null
    if (!panel.hidden) open('current', 'timeline')
  }
  // Keep a separate plan history for each record. The selected archive can
  // drive the tactical desk without being linked to the file in the player.
  function deskSource() {
    const s = inspect()
    const live = panel.hidden || current()
    const origin = live ? 'current' : source
    const d = live
      ? {
          ...s.book.report(),
          teams: s.teams,
          analysis: collected(),
          endConfirmedByUser: s.official,
          sourceType: s.source || 'screen',
          example: isDemo(s.source),
          recording: s.running ? null : s.recording
        }
      : data()
    const reading =
      view === 'capture'
        ? playback.time()
        : view === 'atBats'
          ? atBats.time()
          : view === 'timeline'
            ? list[index]?.ms
            : undefined
    return {
      live,
      source: d,
      holder: live ? evidence : d.analysis,
      ms: live ? s.ms : (reading ?? d.sourceMs),
      canSeek: (live || linkedFile()) && s.canSeek,
      stop: () => {
        stop()
        if (!s.running && !s.busy && !s.editing) pauseVideo?.()
      },
      save: live ? captureReport : () => withScorecard(d),
      changed() {
        refreshDownload()
        if (!panel.hidden && view === 'report') draw()
      },
      video(ms) {
        if (s.canSeek && (live || linkedFile())) jump(ms)
      },
      go(ms, key, revision, evidenceId) {
        open(
          origin,
          key === 'atBats' ? 'atBats' : 'capture',
          key === 'atBats' ? { ms } : { known: ms, revision, evidence: evidenceId }
        )
        show(key === 'atBats' ? 'atBatsView' : 'captureView')
      }
    }
  }
  return {
    refresh,
    deskSource,
    showMeasurements: openMeasured,
    openArchive,
    importedGame: () => (imported?.game ? imported : null),
    openActions(id) {
      open('current', 'timeline')
      filter.value = 'action'
      draw()
      move(id == null ? 0 : list.findIndex((e) => e.action?.id === id))
      show('analysisPanel')
    },
    resetSource,
    captureReport,
    selectedReport,
    showEnd(root) {
      const { book, teams, source: input, official } = inspect()
      const d = {
        ...book.report(),
        teams,
        analysis: collected(),
        endConfirmedByUser: official,
        example: isDemo(input),
        sourceType: input || 'screen'
      }
      showGameEnd(root, d, (nextView, selection) => {
        if (selection?.team) side = selection.team
        open('current', nextView, selection)
        show('analysisPanel')
      })
    },
    cancelPlay,
    keepTrack(path) {
      evidence.tracks.push(path)
      open('current', 'motion')
      selectedTrack = String(evidence.tracks.length - 1)
      draw(true)
      refreshDownload()
      show('motionView')
    }
  }
}
