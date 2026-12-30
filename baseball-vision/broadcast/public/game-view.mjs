import { drawZone } from './zone-view.mjs'
import { gapDescription } from './batter-jersey.mjs'
import { zoneCaption } from './zone-call.mjs'
import { seasonText, seasonChangeText } from './season-card.mjs'
import { sequenceTitle } from './observations.mjs'
import { deriveGame, groupStatus, situationText, turnPitches } from './game.mjs'
import {
  collection,
  clipStart,
  collectionMotions,
  collectionStats,
  collectionMenu,
  collectionScopes,
  seekCollection
} from './collection.mjs'
import { createPark, motionEnabled } from './park.mjs'
import { parkForRecording } from './park-names.mjs'
import { replayScene } from './park-scene.mjs'
import { fieldText, fromPitch } from './field-plays.mjs'
import { ongoing } from './scoring.mjs'
import { outcomes, stamp } from './analysis.mjs'
import { states, parseTime } from './record.mjs'
import { opposite, playerLabels } from './lineup.mjs'
import { linkedDraft, linkLabels } from './links.mjs'
import {
  get,
  element,
  put,
  options,
  table,
  advanceTable,
  showBookReview,
  qualityText,
  countAuditText,
  countRow,
  countColumns,
  checkSummary,
  pitchColumns,
  pitchRow
} from './analysis-view.mjs'
import { parsePitchChecks, pitchQuality, markNames, matchupTiming } from './pitch-checks.mjs'

const who = (g) => g.record ?? g.draft
const inning = (p) =>
  p.inning ? p.inning + '회' + (p.side === 'away' ? '초' : p.side === 'home' ? '말' : '') : '이닝 미확인'
const hitter = (p) =>
  [p.slot && p.slot + '번', p.batter || '타자 미확인', p.no && '#' + p.no].filter(Boolean).join(' ')
const title = (g) =>
  g.record
    ? outcomes[g.record.code]
    : g.recap
      ? outcomes[g.recap.code] + ' · 이후 타석 요약'
      : g.estimate
        ? '영상 추정 · ' + g.estimate.label
        : g.last.title
const needsReview = (g) => !g.record && !g.held && !g.automatic && !g.last.continued
const missingBall = (pitch) => !pitch.actions[0].ball.length
const focusFilters = {
  noBall: missingBall,
  noNames: (p) => matchupTiming(p) === 'missing',
  linked: (p) => matchupTiming(p) === 'linked'
}
const canSimulate = (events) => events.some((a) => a.player.length || a.ball.length)
const ab = (p) => JSON.stringify(['batter', p.side, p.batter, p.no])
const arm = (p) => JSON.stringify(['pitcher', opposite(p.side), p.pitcher, p.pitcherNo ?? ''])

export function showLatest(d, game) {
  const last = game.groups.at(-1)
  put('batterNow', last ? [inning(who(last)), hitter(who(last))].join(' · ') : '타석 분석')
  if (!last) {
    put(
      'atBatNow',
      d.analysis.vision?.events.length
        ? '타석 구도에서 투구를 찾으면 이곳에 표시합니다.'
        : '투구 뒤의 동작과 점수판 변화를 연결합니다.'
    )
    return
  }
  put(
    'atBatNow',
    '최근 ' +
      stamp(last.ms).slice(0, -4) +
      ' · ' +
      title(last) +
      ' / ' +
      last.pitches.length +
      '구 감지 · 검토 ' +
      game.groups.filter(needsReview).length +
      '구간'
  )
}

export function createAtBats({ jump, inspectAction, mark, remove, collected, canEdit, hold }) {
  let d,
    game,
    visible = [],
    index = 0,
    pitchIndex = 0
  function draw(data, reset, selection) {
    const old = visible[index],
      oldPitch = old?.pitches[pitchIndex]?.ms
    const follow = !old || (index === visible.length - 1 && pitchIndex === old.pitches.length - 1)
    d = data
    game = deriveGame(d)
    drawTurns(reset)
    drawField(reset)
    const filters = [
      ['', '전체 구간', () => true],
      ['review', '검토 필요', needsReview],
      ['noBall', '공 미확인', (g) => g.pitches.some(missingBall)],
      ['conflict', '충돌', (g) => !g.record && g.last.conflicts.length],
      ['auto', '자막 잠정', (g) => g.automatic],
      ['estimate', '영상 추정', (g) => !!g.estimate],
      ['linked', '나중에 자막 연결', (g) => g.pitches.some(focusFilters.linked)],
      ['gapTurns', '타자 등번호로 찾은 타석 후보', (g) => !!g.gapTurn],
      ['noNames', '타자·투수 이름 미확인', (g) => g.pitches.some(focusFilters.noNames)],
      ['held', '집계 보류', (g) => g.held],
      ['checked', '직접 기록', (g) => g.record],
      ['ongoing', '타석 계속', (g) => g.last.continued && !g.record]
    ]
    options(
      'paFilter',
      filters.map(([id, label, test]) => [id, label + ' ' + game.groups.filter(test).length]),
      reset ? '' : get('paFilter').value
    )
    const players = new Map()
    for (const g of game.groups) {
      const p = who(g)
      if (p.batter) players.set(ab(p), '타자 · ' + (d.teams[p.side] ?? '') + ' ' + hitter(p))
      if (p.pitcher)
        players.set(
          arm(p),
          '투수 · ' +
            (d.teams[opposite(p.side)] ?? '') +
            ' ' +
            p.pitcher +
            (p.pitcherNo ? ' #' + p.pitcherNo : '')
        )
    }
    options(
      'paPlayer',
      [['', '모든 선수'], ...players.entries()],
      selection?.player ?? (reset ? '' : get('paPlayer').value)
    )
    const pick = get('paPlayer').value
    const filter = filters.find(([id]) => id === get('paFilter').value)[2]
    visible = game.groups.filter((g) => filter(g) && (!pick || [ab(who(g)), arm(who(g))].includes(pick)))
    put(
      'paHint',
      game.groups.length
        ? '투구가 보인 ' +
            game.groups.length +
            '구간 중 자막 잠정 ' +
            game.auto.length +
            '건 · 영상 추정 ' +
            game.estimates.length +
            '건 · 검토 필요 ' +
            game.groups.filter(needsReview).length +
            '건. 한 타석이 여러 구간으로 나뉠 수 있습니다.'
        : game.field.length
          ? '투구가 보이지 않은 주루·수비 장면입니다. 관찰한 이동을 별도로 표시합니다.'
          : '감지된 투구가 없습니다. 투구가 보이는 영상에서 동작 분석을 시작하세요. 선수명을 읽으려면 명단과 자막 영역을 지정하세요.'
    )
    get('paDetail').hidden = !visible.length
    get('paReview').disabled = !visible.some(needsReview)
    let pos = reset ? 0 : follow ? visible.length - 1 : visible.findIndex((g) => g.start === old?.start)
    if (selection?.ms != null) pos = visible.findIndex((g) => g.pitches.some((p) => p.ms === selection.ms))
    if (selection?.last) pos = visible.length - 1
    move(pos, selection?.ms ?? (!reset && !follow ? oldPitch : null))
  }

  function move(pos, pitchMs) {
    index = Math.max(0, Math.min(pos, visible.length - 1))
    const g = visible[index]
    put('paProgress', g ? index + 1 + ' / ' + visible.length : '0건')
    get('paPrev').disabled = !index
    get('paNext').disabled = index >= visible.length - 1
    if (!g) return
    const p = who(g)
    const at = g.pitches.findIndex((pitch) => pitch.ms === pitchMs)
    const focus = focusFilters[get('paFilter').value]
    const chosen = focus ? g.pitches.findIndex(focus) : -1
    pitchIndex = at >= 0 ? at : chosen >= 0 ? chosen : g.pitches.length - 1
    put('paStamp', inning(p) + ' · ' + stamp(g.start))
    put('paState', groupStatus(g))
    put(
      'paTitle',
      g.gapTurn && !g.record
        ? d.teams[g.gapTurn.side] + ' ' + hitter(g.gapTurn) + ' 후보'
        : [d.teams[p.side] ?? '', hitter(p)].filter(Boolean).join(' ')
    )
    put(
      'paPitcher',
      [
        p.pitcher ? '투수 ' + p.pitcher + (p.pitcherNo ? ' #' + p.pitcherNo : '') : '투수 미확인',
        g.last.linked && !g.record ? stamp(g.last.linked.known) + '에 자막 연결' : '',
        g.last.identity.fromSlot && !g.record ? '타순과 명단으로 타자 추정' : '',
        g.last.identity.fromNumber && !g.record ? '등번호와 명단으로 타자 추정' : '',
        g.last.identity.pitcherFromNumber && !g.record ? '등번호와 명단으로 투수 추정' : ''
      ]
        .filter(Boolean)
        .join(' · ')
    )
    put('paOutcome', title(g))
    put(
      'paWarning',
      g.record
        ? '직접 확인한 결과를 성적에 반영했습니다.'
        : g.gapTurn
          ? gapDescription(g.gapTurn) + ' · 타자와 결과를 원본에서 확인하세요. 자동 성적에 포함되지 않습니다.'
          : g.held
            ? '결과 집계를 보류했습니다. 투구와 동작은 그대로 남습니다.'
            : g.last.conflicts.join(' ') ||
              (g.recap
                ? stamp(g.recap.known) +
                  '에 다음 타석의 요약 자막을 확인했습니다. 원본에서 마지막 투구와 결과를 함께 검토하세요.'
                : g.automatic
                  ? '동작과 결과 자막이 일치해 잠정 집계했습니다.'
                  : g.estimate
                    ? g.estimate.reason + '. 성적에 반영하려면 영상을 확인한 뒤 기록하세요.'
                    : '영상에서 결과를 확인한 뒤 성적에 반영하세요.')
    )
    get('paMark').hidden = !canEdit(g)
    put('paMark', g.record ? '기록 수정' : g.estimate || g.draft.code ? '결과 확인·수정' : '타석 기록')
    get('paRemove').hidden = !g.record || !canEdit(g)
    get('paHold').hidden = !!g.record || !canEdit(g)
    put('paHold', g.held ? '보류 해제' : '집계 보류')
    get('paHold').onclick = () => hold(g)
    get('paReference').hidden = !g.link
    if (g.link) {
      const e = g.link.expectedPlay
      put(
        'paLinkText',
        '참고 기록 · ' +
          linkLabels[g.link.result] +
          (e ? ' · #' + e.seq + ' ' + e.batter + ' ' + e.outcome : '')
      )
      get('paFromLink').hidden = g.link.result !== 'match' || !canEdit(g) || !!g.record
      get('paFromLink').onclick = () => {
        if (g.link.result === 'match') mark({ ...g, draft: { ...g.draft, ...linkedDraft(e) } })
      }
    }
    get('paSeek').hidden = !jump()
    table(
      get('paList'),
      ['첫 투구', '이닝', '타자', '감지', '상태'],
      visible.map((item) => [
        stamp(item.start).slice(0, -4),
        inning(who(item)),
        hitter(who(item)),
        item.pitches.length + '구',
        groupStatus(item)
      ]),
      (n) => move(n),
      index
    )
    detail()
  }

  function drawField(reset = false) {
    const panel = get('advanceReview')
    panel.replaceChildren()
    panel.hidden = !game.advances.length
    advanceTable(
      panel,
      game,
      (ms, view) => (view === 'capture' ? collected(ms) : draw(d, true, { ms })),
      (h) => {
        const record = game.plays.find(
          (p) => p.ms === h.recordMs && ongoing(p.code) && p.batter === h.batter && p.side === h.side
        )
        if (h.delayed && !record) return '진루 시각 확인 필요'
        const group = {
          ms: h.ms,
          record,
          advance: h,
          draft: { ...h, code: h.runnerOut || h.joint ? '' : 'ADV', targetBase: h.route?.to }
        }
        const button = element(
          'button',
          record ? outcomes[record.code] : h.runnerOut || h.joint ? '주자 기록' : '진루 기록'
        )
        button.className = 'small'
        button.disabled = !canEdit(group, d)
        button.onclick = () => mark(group)
        return button
      },
      (h) => {
        const scene = game.field.find((s) => s.parent === h.pitchId && s.actions.includes(h.route.movementId))
        if (!scene) return '–'
        const button = element('button', stamp(h.route.ms))
        button.className = 'jump'
        button.title = '주루 장면 3D 재생'
        button.onclick = () => inspectAction(h.route.movementId, scene.actions)
        return button
      }
    )
    const scenes = game.field
    get('fieldReview').hidden = !scenes.length
    if (!scenes.length) return
    const filter = get('fieldFilter')
    const choices = [
      ['all', '전체 장면', () => true],
      ['base', '베이스 방향 확인', (s) => s.routes.length || s.arrivals.length],
      ['slides', '슬라이딩 추정', (s) => s.feet || s.slide],
      ['second', '2루 접근 추정', (s) => s.routes.some((r) => r.to === 2)],
      ['third', '3루 접근 추정', (s) => s.routes.some((r) => r.to === 3)],
      ['first', '1루 근처 주루 추정', (s) => s.routes.some((r) => r.to === 1)],
      ['two', '1루 근처의 두 선수', (s) => s.routes.some((r) => r.nearby)],
      ['teams', '공격·수비 모두 추정', (s) => s.attack && s.defense],
      ['uniform', '유니폼 대조', (s) => s.attack || s.defense],
      ['pan', '화면 이동 중 공', (s) => s.trackingPan],
      ['paired', '선수와 공', (s) => s.people && s.balls],
      ['runner', '선수 이동', (s) => s.people > (s.stances ?? 0)],
      ['stance', '1루 주변 자세', (s) => s.stances || s.besideFirst],
      ['batter', '타자 주루 추정', (s) => s.batterRun],
      ['changes', '이후 점수판 변화', (s) => s.changes.length]
    ]
    options(
      'fieldFilter',
      choices.map(([key, name, test]) => [key, name + ' ' + scenes.filter(test).length]),
      reset ? 'all' : filter.value
    )
    const test = choices.find(([key]) => key === filter.value)?.[2] ?? choices[0][2]
    const selected = scenes.filter(test)
    put('fieldCount', selected.length + ' / ' + scenes.length + '장면')
    const pitches = new Map(game.groups.flatMap((g) => g.pitches.map((p) => [p.id, p])))
    table(
      get('fieldList'),
      [
        '3D 재생',
        '연속 재생',
        '투구 때 타자',
        '선수 경로',
        '공 경로',
        '이동 단서',
        '이후 점수판',
        '수집 시각'
      ],
      selected.map((s) => {
        const when = element('button', stamp(s.ms))
        when.className = 'jump'
        when.onclick = () => inspectAction(s.actions[0], s.actions)
        const pitch = pitches.get(s.parent)
        const ids = fromPitch(s, pitch)
        const replay = ids.length ? element('button', '투구부터') : '–'
        if (ids.length) {
          replay.className = 'jump'
          replay.title = stamp(pitch.ms) + ' 투구부터 이 장면까지 재생'
          replay.onclick = () => inspectAction(pitch.id, ids)
        }
        const label = pitch?.linked ?? pitch?.identity
        const seen = element('button', stamp(s.known))
        seen.className = 'jump'
        seen.onclick = () => collected(s.known)
        return [
          when,
          replay,
          label?.batter && !label.ambiguous && !label.fromSlot
            ? hitter(label) + (pitch.linked ? ' · 재연결' : '')
            : pitch
              ? '이름 미확인'
              : '투구 미확인',
          s.people,
          s.balls,
          fieldText(s),
          s.changes.map((c) => c.text).join(' · ') || '미확인',
          seen
        ]
      })
    )
  }
  get('fieldFilter').onchange = () => drawField()

  function drawTurns(reset = false) {
    const all = game.turns
    const pending = new Map(game.estimates.map((h) => [h.pitchId, h]))
    const estimate = (t) => pending.get(t.estimate?.pitchId)
    get('turnReview').hidden = !all.length
    if (!all.length) return
    const missing = (t) => !turnPitches(t).total
    put(
      'turnSummary',
      all.length +
        '구간 · 투구 미확인 ' +
        all.filter(missing).length +
        ' · 전후 비교 ' +
        all.filter((t) => t.transition).length +
        ' · 영상 추정 ' +
        game.estimates.length +
        ' · 이후 요약 ' +
        all.filter((t) => t.recap).length +
        ' · 자막 재연결 ' +
        all.reduce((n, t) => n + (t.links?.length ?? 0), 0) +
        '구'
    )
    if (!get('turnReview').open) {
      if (reset) get('turnFilter').value = 'all'
      return
    }
    const bare = (t) => t.ballTracks < t.pitchIds.length
    const filters = [
      ['all', '전체', () => true],
      ['empty', '투구 미확인', missing],
      ['ball', '공 일부 미확인', bare],
      ['pitcher', '투수명 변경', (t) => t.pitchers.length > 1 || !!t.beforeRelief],
      ['transition', '전후 비교', (t) => !!t.transition],
      ['estimate', '영상 추정', estimate],
      ['linked', '자막 재연결', (t) => t.links?.length],
      ['recap', '이후 요약 자막', (t) => !!t.recap],
      ['season', '시즌 누적 자막', (t) => t.season || t.seasonMismatch],
      ['seasonChange', '한 타순 전후 변화', (t) => !!t.seasonChange],
      ['replaced', '투구 전 이름 변경', (t) => !!t.replaced],
      ['hits', '교대 표와 대조', (t) => !!t.hitCheck],
      ['pending', '직접 기록 전', (t) => t.recordMs == null]
    ]
    const pick = get('turnFilter')
    options(
      'turnFilter',
      filters.map(([v, label, test]) => [v, label + ' ' + all.filter(test).length]),
      reset ? 'all' : pick.value
    )
    const test = filters.find(([v]) => v === pick.value)?.[2] ?? filters[0][2]
    const list = all.filter(test)
    put('turnCount', list.length + ' / ' + all.length + '구간')
    const byPitch = new Map()
    for (const g of game.groups) for (const p of g.pitches) byPitch.set(p.id, g)
    const byTime = new Map(game.plays.map((p) => [p.ms, p]))
    const seek = jump()
    const showSeason = all.some((t) => t.season || t.seasonMismatch)
    table(
      get('turnList'),
      [
        '관찰 시각',
        '공격',
        '타자',
        '관찰 투수',
        '투구 / 공 추적',
        '직접 기록',
        '영상 추정 · 미반영',
        '다음 타석과 비교',
        '이후 요약 자막',
        ...(showSeason ? ['시즌 누적 · 합산 제외'] : []),
        '팀 안타 대조',
        '원본'
      ],
      list.map((t) => {
        const when = element('button', stamp(t.start))
        when.className = 'jump'
        when.title = '수집 당시 보기'
        when.onclick = () => collected(t.start)
        const pitches = turnPitches(t)
        const view = byPitch.get(pitches.lastId)
        const button = element(
          'button',
          view
            ? pitches.total + '구 / ' + pitches.balls + '구' + (t.links ? ' · 재연결 ' + t.links.length : '')
            : '투구 미확인'
        )
        button.className = 'jump'
        button.disabled = !view
        button.title = view ? '이 구간의 마지막 투구 보기' : '타자 자막과 함께 읽힌 투구 없음'
        button.onclick = () => draw(d, true, { ms: view.ms })
        const record = byTime.get(t.recordMs) ?? view?.record
        const hint = t.transition
        const evidence = estimate(t)
        const group = {
          ms: record?.ms ?? pitches.lastMs ?? t.seen,
          record,
          namedTurn: true,
          captionOnly: !view,
          transition: hint,
          estimate: evidence,
          draft: {
            ...view?.draft,
            inning: t.inning,
            side: t.side,
            slot: t.slot,
            batter: t.batter,
            no: t.no,
            code:
              t.recap && !t.recap.conflict
                ? t.recap.code
                : evidence
                  ? evidence.code
                  : hint
                    ? hint.code
                    : view?.draft?.code
          }
        }
        const edit = element('button', record ? outcomes[record.code] : '기록')
        if (t.recordAfterCaption)
          edit.title = '자막이 사라진 뒤 같은 팀·타순·이름·등번호로 직접 기록한 타석입니다.'
        edit.disabled = !canEdit(group, d)
        edit.className = 'small'
        edit.onclick = () => mark(group)
        const video = element('button', '이동')
        video.className = 'small'
        video.disabled = !seek
        video.onclick = () => seek(Math.max(0, group.ms - 1500))
        const compare = hint ? element('button', hint.title) : '–'
        const videoHint = evidence ? element('button', evidence.label) : '–'
        if (evidence) {
          videoHint.className = 'jump'
          videoHint.title = stamp(evidence.known) + ' · ' + evidence.reason
          videoHint.onclick = () => collected(evidence.known)
        }
        if (hint) {
          compare.title = hint.reason
          compare.className = 'jump'
          compare.onclick = () => collected(hint.known)
        }
        const h = t.hitCheck
        const hit = h
          ? element('button', h.hit === 0 ? '추가 안타 없음' : '팀 안타 미배정 ' + h.remaining + '개')
          : '–'
        if (h) {
          hit.title = stamp(h.known) + ' 교대 표와 요약 자막을 대조한 시각'
          hit.className = 'jump'
          hit.onclick = () => collected(h.known)
        }
        const recap = t.recap
        const link = recap ? element('button', recap.conflict ? '판정 불일치' : outcomes[recap.code]) : '–'
        if (recap) {
          const known = (recap.conflict ?? recap).known
          link.className = 'jump'
          link.title = stamp(known) + '에 확인한 요약 보기'
          link.onclick = () => collected(known)
        }
        const s = t.seasonMismatch ?? t.season?.conflict ?? t.season
        const season = s
          ? element(
              'button',
              t.seasonMismatch
                ? '명단과 등번호 불일치'
                : t.season?.conflict
                  ? '시즌 자막 불일치'
                  : t.seasonChange
                    ? seasonChangeText(t.seasonChange)
                    : seasonText(s)
            )
          : '–'
        if (s) {
          const time = t.seasonChange?.known ?? s.known
          season.className = 'jump'
          season.title = stamp(time) + ' · ' + seasonText(s) + ' · 당일 합산 제외'
          season.onclick = () => collected(time)
        }
        return [
          when,
          inning(t),
          hitter(t) + (t.replaced ? ' · ' + t.replaced.batter + '에서 변경' : ''),
          (t.beforeRelief ? t.beforeRelief.from + ' (투구 미관측) → ' : '') +
            (t.pitchers.join(' → ') || '미확인'),
          button,
          edit,
          videoHint,
          compare,
          link,
          ...(showSeason ? [season] : []),
          hit,
          video
        ]
      })
    )
  }
  get('turnFilter').onchange = () => drawTurns()
  get('turnReview').ontoggle = () => {
    if (game && get('turnReview').open) drawTurns()
  }
  function detail() {
    const g = visible[index]
    const pitch = g.pitches[pitchIndex]
    get('paPitches').replaceChildren(
      ...g.pitches.map((p, n) => {
        const button = element(
          'button',
          n + 1 + '구 · ' + stamp(p.ms).slice(0, -4) + (missingBall(p) ? ' · 공 미확인' : '')
        )
        button.className = 'small'
        button.setAttribute('aria-pressed', String(n === pitchIndex))
        button.onclick = () => {
          pitchIndex = n
          detail()
        }
        return button
      })
    )
    put(
      'paSituation',
      '투구 전  ' +
        situationText(pitch.prior) +
        '\n' +
        sequenceTitle(pitch.actions) +
        (missingBall(pitch) ? '\n투구 동작만 감지했습니다. 공이 손을 떠난 장면을 원본에서 확인하세요.' : '')
    )
    const zone = pitch.zoneMark ?? pitch.lastBall
    drawZone(get('paZone'), zone && [zone], zone && zoneCaption(zone))
    get('paEvidence').replaceChildren(
      ...pitch.facts.map((f) => {
        const row = element('li')
        const time = element('time', stamp(f.ms))
        time.title = f.at != null ? '첫 관찰 ' + stamp(f.at) : '판독 중단'
        row.append(time, element('span', f.text))
        if (f.banner || f.countEvidence || f.speed || f.tally || f.zoneMark || f.lastBall) {
          const button = element('button', '수집 당시 보기')
          button.className = 'small'
          button.onclick = () => collected(f.ms, pitch.id)
          row.append(button)
        }
        if ((f.banner || f.speed || f.zoneMark || f.lastBall) && jump()) {
          const button = element(
            'button',
            f.banner
              ? '판정 자막 보기'
              : f.lastBall
                ? '마지막 공 위치 보기'
                : f.zoneMark
                  ? '투구 위치 표식 보기'
                  : '구속 자막 보기'
          )
          button.className = 'small'
          button.onclick = () => jump()?.(f.at)
          row.append(button)
        }
        if (f.jersey) {
          const jump = element('button', '등번호 프레임')
          jump.className = 'small'
          jump.title = '가장 뚜렷하게 읽힌 위치 · ' + stamp(f.at)
          jump.onclick = () => inspectAction(pitch.id, { pitchId: pitch.id, ms: f.at, jersey: f.jersey })
          row.append(jump)
        }
        return row
      })
    )
    get('pa3D').hidden = !canSimulate(pitch.actions)
    get('pa3D').onclick = () => inspectAction(pitch.id, true)
    get('paAction').onclick = () => inspectAction(pitch.id)
    get('paSeek').onclick = () => jump()?.(pitch.ms)
    get('paCollected').onclick = () => collected(pitch.actions[0].confirmed)
    get('paMark').onclick = () => {
      if (g.gapTurn && !g.record) {
        const { side, inning, slot, no, batter } = g.gapTurn
        return mark({ ...g, draft: { side, inning, slot, no, batter } })
      }
      mark(g.estimate ? { ...g, draft: { ...g.draft, code: g.estimate.code } } : g)
    }
    get('paRemove').onclick = () => remove(g)
  }
  get('paPlayer').onchange = get('paFilter').onchange = () => {
    draw(d, false)
    move(0)
  }
  get('paPrev').onclick = () => move(index - 1)
  get('paNext').onclick = () => move(index + 1)
  get('paReview').onclick = () => {
    for (let n = 1; n <= visible.length; n++) {
      const i = (n + index) % visible.length
      if (needsReview(visible[i])) return move(i)
    }
  }
  return { draw, time: () => visible[index]?.pitches[pitchIndex]?.ms ?? visible[index]?.start }
}

export function createPitchReview({ target, source, inspect, jump, action, collected, isCurrent }) {
  let owner,
    issuesOnly = false
  const markers = get('pitchMarkers')
  const centers = get('pitchCenters')
  const from = get('pitchFrom'),
    to = get('pitchTo')
  function message(text = '', error = false) {
    put('pitchCheckMessage', text)
    get('pitchCheckMessage').dataset.error = String(error)
  }
  function draw() {
    const current = target(),
      d = source(),
      s = inspect()
    const canMark = (jump() || (s.running && isCurrent())) && s.ms >= 0 && !s.busy && !s.editing
    get('appendPitch').disabled = !canMark
    put(
      'pitchMarkHint',
      canMark
        ? '원하는 장면에서 시각을 넣고 대조 적용을 누르세요.'
        : '원본 연결 또는 분석 중에 시각을 넣을 수 있습니다.'
    )
    const check = current.pitchChecks
    if (current !== owner) {
      owner = current
      issuesOnly = false
      markers.value = (check?.marks ?? [])
        .map((m) => [stamp(m.ms), markNames[m.kind], m.batter].filter(Boolean).join(','))
        .join('\n')
      centers.value = (check?.centers ?? [])
        .map((p) => [stamp(p.pitchMs), stamp(p.ms), p.x, p.y].join(','))
        .join('\n')
      from.value = check?.fromMs != null ? stamp(check.fromMs) : ''
      to.value = check?.toMs != null ? stamp(check.toMs) : ''
      get('pitchSheet').open = false
      get('ballCheck').open = false
      message()
    }
    const q = pitchQuality(d, deriveGame(d))
    put('pitchMetrics', qualityText(q))
    const a = q.countAudit
    get('countAudit').hidden = !a
    if (a) {
      put('countSummary', '볼·스트라이크 증가 대조 · 대응 투구 미확인 ' + a.unmatched.length + '건')
      put('countNote', countAuditText(a) + ' 판독 시각을 누르면 수집 재생으로 이동합니다.')
      get('countList').hidden = !a.unmatched.length
      table(
        get('countList'),
        countColumns,
        a.unmatched.map((c) => countRow(c, jump(), collected))
      )
    } else {
      get('countAudit').open = false
      table(get('countList'), countColumns, [])
    }
    drawCenters(q.comparison?.centers)
    get('pitchCheckSummary').hidden = get('checkAction').hidden = get('pitchCheckList').hidden = !check
    if (!check) return
    const rows = q.comparison.rows.filter(
      (r) =>
        !issuesOnly ||
        !['found', 'clear'].includes(r.status) ||
        (r.batter && r.batter !== r.observedBatter) ||
        (r.status === 'found' && !r.ballPoints)
    )
    put('checkAction', issuesOnly ? '전체 보기' : '차이만 보기')
    put(
      'pitchCheckSummary',
      checkSummary(check, q.comparison) + (rows.length ? '' : '\n표시할 차이가 없습니다.')
    )
    get('pitchCheckList').hidden = !rows.length
    table(
      get('pitchCheckList'),
      pitchColumns,
      rows.map((row) => pitchRow(row, jump(), action))
    )
  }
  get('appendPitch').onclick = () => {
    const ms = inspect().ms
    if (ms < 0) return
    markers.value = [markers.value.trim(), stamp(ms) + ',' + get('pitchKind').value]
      .filter(Boolean)
      .join('\n')
    markers.scrollTop = markers.scrollHeight
    message(stamp(ms) + ' 추가 · 대조 적용을 누르면 저장할 기록에 포함됩니다.')
  }
  get('checkAction').onclick = () => {
    issuesOnly = !issuesOnly
    draw()
  }
  get('applyPitchChecks').onclick = () => {
    try {
      const next = parsePitchChecks(markers.value, from.value, to.value, centers.value)
      target().pitchChecks = next
      message(next.marks.length + '개 기준 시각을 적용했습니다. 분석 저장으로 결과를 보관하세요.')
      issuesOnly = false
      draw()
    } catch (error) {
      message(error.message, true)
    }
  }
  get('clearPitchChecks').onclick = () => {
    delete target().pitchChecks
    message('대조를 해제했습니다. 입력한 시각은 다시 적용할 수 있습니다.')
    draw()
  }
  function drawCenters(check) {
    const section = get('ballCheck')
    section.hidden = !check
    if (!check) return
    const { rows, limit, expected, measured, aligned, mean, max } = check
    put(
      'ballSummary',
      '공 위치 대조 · ' +
        limit +
        'px 이내 ' +
        aligned +
        '/' +
        expected +
        '점 · 미검출 ' +
        (expected - measured) +
        '점'
    )
    const text = measured
      ? '측정한 ' + measured + '점의 평균 오차 ' + mean.toFixed(1) + 'px · 최대 ' + max.toFixed(1) + 'px. '
      : ''
    put(
      'ballCheckDetail',
      text +
        '같은 투구의 같은 시각에 측정한 위치만 대조합니다. 프레임 시각을 누르면 분홍색 기준점과 노란색 측정점을 함께 볼 수 있습니다.'
    )
    const status = {
      missing: '공 미검출',
      noPitch: '투구 미검출',
      pending: '미수집',
      aligned: '일치',
      offset: '위치 차이'
    }
    const shown = issuesOnly ? rows.filter((p) => p.status !== 'aligned') : rows
    table(
      get('ballCheckList'),
      ['투구 시각', '프레임 시각', '기준 좌표', '측정 좌표', '오차', '대조'],
      shown.map((p) => {
        const time = p.pitchId ? element('button', stamp(p.ms)) : stamp(p.ms)
        if (p.pitchId) {
          time.className = 'jump'
          time.onclick = () => action(p.pitchId, p)
        }
        return [
          stamp(p.pitchMs),
          time,
          p.x + ', ' + p.y,
          p.actual?.join(', '),
          p.error == null ? null : p.error.toFixed(1) + 'px',
          status[p.status]
        ]
      })
    )
  }
  return draw
}

export function showPlateMatches(d, select) {
  const visible = Boolean(d?.analysis?.comparison?.plateTargets)
  get('plateComparison').hidden = !visible
  const review = get('bookReview')
  review.replaceChildren()
  review.hidden = !visible
  if (!visible) return
  const game = deriveGame(d)
  const { groups, matches } = game
  showBookReview(review, d, game, select)
  put(
    'paMatchHint',
    '전후 상태 일치 ' +
      matches.filter((m) => m.result === 'match').length +
      ' / ' +
      matches.length +
      '구간. 이닝·공격 팀·타순 또는 이름·아웃·점수와 투구 이후 변화를 확인합니다. 일치한 행도 타석에서 직접 확인해야 성적에 반영됩니다.'
  )
  get('paMatchList').hidden = !groups.length
  table(
    get('paMatchList'),
    ['마지막 투구', '영상 단서', '참고 순서', '참고 타석', '대조'],
    groups.map((g) => {
      const button = element('button', stamp(g.ms))
      button.className = 'jump'
      button.onclick = () => select(g.ms)
      const e = g.link.expectedPlay
      return [button, g.last.title, e?.seq, e ? e.batter + ' ' + e.outcome : '–', linkLabels[g.link.result]]
    })
  )
}

export function createCollection({ jump, inspectAction }) {
  let parkAt
  const park = createPark(get('collectPark'), (ms) => parkAt?.(ms))
  const scope = get('collectScope')
  const at = get('collectAt')
  let data,
    motion,
    scores,
    sourceFrames = [],
    subsets,
    steps = [],
    corrected = false,
    request,
    frames = [],
    index = 0,
    timer
  function stop() {
    clearInterval(timer)
    if (request != null) cancelAnimationFrame(request)
    request = null
    timer = null
    put('collectPlay', '수집 재생')
  }
  function draw(d, reset, selection) {
    const last = frames[index]?.known
    data = d
    sourceFrames = collection(d)
    parkAt = parkForRecording(d)
    motion = collectionMotions(d, sourceFrames)
    scores = collectionStats(d, sourceFrames)
    const { labels: scopes, stops } = collectionMenu(d, sourceFrames)
    subsets = stops
    const active = Object.keys(scopes).filter((k) => k === 'all' || subsets[k].length)
    options(
      'collectScope',
      active.map((k) => [k, scopes[k] + ' ' + subsets[k].length]),
      selection?.scope ?? (reset ? 'all' : scope.value)
    )
    scope.disabled = active.length < 2
    if (reset || !scores.canCorrect) corrected = false
    get('collectStats').hidden = !scores.available
    get('collectMode').hidden = !scores.canCorrect
    get('collectPark').hidden = !motion.available
    const target = selection?.known ?? (reset ? null : last)
    const review =
      selection?.evidence != null && selection?.revision == null
        ? sourceFrames.findIndex(
            (f) => f.known === target && f.items.some((i) => i.turnReview?.actionId === selection.evidence)
          )
        : -1
    const n =
      review >= 0
        ? review
        : selection?.revision != null
          ? sourceFrames.findIndex((f) => f.items.some((i) => i.revisionIndex === selection.revision))
          : target != null
            ? sourceFrames.findIndex((f) => f.known >= target)
            : 0
    const missing = selection?.scope && !active.includes(selection.scope)
    if (reset) at.value = ''
    showSubset(n < 0 ? sourceFrames.length - 1 : n, selection?.evidence)
    if (selection?.at != null) {
      at.value = selection.at
      goToTime()
    }
    if (missing)
      put(
        'collectSeekStatus',
        '선택한 조건에 해당하는 단계가 없어 전체 흐름을 표시합니다. ' + get('collectSeekStatus').textContent
      )
  }
  function goToTime() {
    stop()
    const end = Math.max(data.sourceMs ?? 0, sourceFrames.at(-1)?.known ?? 0)
    const error = seekCollection(at.value, frames, end, parseTime, (i) => {
      corrected = false
      render(i)
    })
    put(
      'collectSeekStatus',
      error
        ? error + ' 이동하지 않았습니다.'
        : '요청한 시각까지의 마지막 단계 · ' + stamp(frames[index].known)
    )
  }
  get('collectGo').onclick = goToTime
  at.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      goToTime()
    }
  }
  function showSubset(target, evidence) {
    steps = subsets[scope.value] ?? subsets.all
    frames = steps.map((i) => sourceFrames[i])
    get('collectAll').hidden = scope.value === 'all'
    const half = new Set()
    const innings = [['', '이닝 이동']]
    for (const [i, frame] of frames.entries()) {
      if (!frame.board.inning || !frame.board.side) continue
      const label = inning(frame.board)
      if (half.has(label)) continue
      innings.push([String(i), label + ' · ' + stamp(frame.known)])
      half.add(label)
    }
    options('collectInning', innings)
    get('collectInning').hidden = innings.length < 2
    get('collectDetail').hidden = !frames.length
    get('collectGo').disabled = at.disabled = !frames.length
    get('collectCursor').max = Math.max(0, frames.length - 1)
    get('collectPlay').disabled = get('collectCursor').disabled = frames.length < 2
    put(
      'collectHint',
      frames.length
        ? '확인된 순서로 재생합니다. 장면이나 선수를 골라도 누적 기록은 전체 단계 기준입니다. 선수 필터는 타석·등판과 연결된 단계만 보여 줍니다. 동작은 현재 검토 상태를 따르고 정정은 반영한 시점에 보여 줍니다.'
        : '수집한 근거가 없습니다. 영상에서 동작 분석을 시작하세요.'
    )
    const pos = steps.findIndex((n) => n >= target)
    render(pos < 0 ? frames.length - 1 : pos, evidence)
  }
  scope.onchange = () => {
    stop()
    showSubset(Object.hasOwn(collectionScopes, scope.value) ? (steps[index] ?? 0) : 0)
  }
  get('collectAll').onclick = () => {
    scope.value = 'all'
    scope.onchange()
  }
  get('collectInning').onchange = ({ target }) => {
    if (target.value !== '') move(Number(target.value))
    target.value = ''
  }
  function render(i, evidence) {
    put('collectSeekStatus', '')
    index = Math.max(0, Math.min(i, frames.length - 1))
    get('collectPrev').disabled = get('collectFirst').disabled = index === 0
    get('collectNext').disabled = index >= frames.length - 1
    const frame = frames[index]
    put('collectProgress', frame ? index + 1 + ' / ' + frames.length + '단계' : '0건')
    if (!frame) return
    const { counts, board, known, items } = frame
    if (scores.available) showStats()
    const time = stamp(known)
    const action = items.findLast((item) => item.action)?.action
    const names = playerLabels(board)
    get('collectCursor').value = index
    get('collectCursor').setAttribute('aria-valuetext', time)
    put('collectTime', '확인 시각 ' + time)
    put(
      'collectScore',
      board.score
        ? data.teams.away + ' ' + board.score[0] + ' – ' + board.score[1] + ' ' + data.teams.home
        : '점수 미확인'
    )
    put(
      'collectSituation',
      board.score
        ? inning(board) + ' · ' + situationText({ ...board, score: null })
        : (states[frame.kind] ?? '판독 대기')
    )
    put('collectIdentity', names.join(' · '))
    put(
      'collectEvent',
      items.map((e) => e.text + (e.at !== known ? '  (관찰 ' + stamp(e.at) + ')' : '')).join('\n')
    )
    put(
      'collectTotals',
      '누적 투구 ' +
        counts.pitches +
        ' · 스윙 ' +
        counts.swings +
        (counts.bunts ? ' · 번트 자세 ' + counts.bunts : '') +
        ' · 공 경로 ' +
        counts.ball +
        '\n직접 기록 ' +
        counts.checked +
        '타석 · 자막 잠정 ' +
        counts.auto +
        '타석'
    )
    const terminal = items.find((i) => i.lastBall)?.lastBall
    const zone =
      scope.value === 'lastBalls' ? terminal : (items.find((i) => i.zoneMark)?.zoneMark ?? terminal ?? items.find((i) => i.zoneCall)?.zoneCall.zone)
    drawZone(get('collectZone'), zone && [zone], zone && zoneCaption(zone))
    if (evidence == null && zone && ['zones', 'lastBalls'].includes(scope.value)) evidence = zone.pitchId
    const choices = motion.choices(frame)
    if (evidence == null && scope.value === 'baseSignals')
      evidence = items.find((i) => i.action?.kind === 'baseSignal')?.action.id
    if (evidence == null && scope.value === 'baseMoves')
      evidence = items.find((i) => i.baseMove)?.baseMove.route.replayId
    if (evidence == null && scope.value === 'banners') evidence = items.find((i) => i.banner)?.evidenceId
    if (evidence == null && scope.value === 'previews') evidence = items.find((i) => i.preview)?.evidenceId
    if (evidence == null && scope.value === 'drives') evidence = items.find((i) => i.rbiCandidate)?.evidenceId
    if (evidence == null && scope.value === 'hits') evidence = items.find((i) => i.hitCandidate)?.evidenceId
    if (evidence == null && scope.value === 'gapTurns') evidence = items.find((i) => i.gapTurn)?.evidenceId
    if (evidence == null && scope.value === 'finishes') evidence = items.find((i) => i.finishId)?.finishId
    if (evidence == null && scope.value === 'batterJerseys')
      evidence = items.find((i) => i.jersey?.role === 'batter')?.evidenceId
    if (evidence == null && scope.value === 'fieldJerseys')
      evidence = items.find((i) => i.jersey?.role === 'field')?.evidenceId
    if (evidence == null && scope.value === 'departures')
      evidence = items.find((i) => i.departure)?.evidenceId
    if (evidence == null && scope.value === 'freeBases') evidence = items.find((i) => i.freeBase)?.evidenceId
    if (evidence == null && scope.value === 'turnReviews')
      evidence = items.find((i) => i.turnReview)?.evidenceId
    if (evidence == null && ['countLinks', 'fouls'].includes(scope.value))
      evidence = items.find(
        (i) => i.countEvidence && (scope.value !== 'fouls' || i.countEvidence.foul)
      )?.evidenceId
    get('collectSourceLabel').hidden = choices.length < 2
    options(
      'collectSource',
      choices.map((c) => [String(c.id), stamp(c.ms) + ' · ' + c.label]),
      String(evidence)
    )
    get('collectSource').onchange = () => {
      stop()
      render(index, Number(get('collectSource').value))
    }
    const source = motion.source(frame, evidence)
    const replay = source !== frame
    const group = motion.at(source)
    const selected =
      source.items.find((item) => group.includes(item.walkPitch))?.walkPitch ??
      source.items.findLast((item) => group.includes(item.tailPitch))?.tailPitch ??
      source.items.find((item) => item.action?.id === evidence && group.includes(item.action))?.action ??
      source.items.findLast((item) => group.includes(item.action))?.action
    get('collectSeek').hidden = !jump()
    const readings = items.map((i) => i.jersey).filter((j) => j && j.pitchId && j.pitchId === selected?.id)
    const numberButton = (id, jersey) => {
      get(id).hidden = !jersey
      get(id).onclick = () => {
        stop()
        if (jersey) {
          const actionId = jersey.actionId ?? jersey.pitchId
          inspectAction(actionId, { actionId, ms: jersey.best, jersey })
        }
      }
    }
    const arm = readings.find((j) => j.role !== 'batter')
    const bat = readings.find((j) => j.role === 'batter')
    const field =
      items.find((i) => i.jersey?.role === 'field' && (!evidence || i.evidenceId === evidence))?.jersey ??
      items.find((i) => i.departure?.jersey.actionId === selected?.id)?.departure?.jersey
    numberButton('collectJersey', arm)
    numberButton('collectBatterJersey', bat)
    numberButton('collectFieldJersey', field)
    const jersey =
      scope.value === 'batterJerseys' ? bat : scope.value === 'fieldJerseys' ? field : (arm ?? bat ?? field)
    get('collectSeek').onclick = () => {
      stop()
      jump()?.(
        (zone?.pitchId === selected?.id && zone?.at) ||
          (jersey?.best ?? selected?.ms ?? action?.ms ?? items[0].at)
      )
    }
    if (motion.available) showPark(group, selected, source.known, replay)
    get('collect3D').hidden = !selected
    put(
      'collect3D',
      selected?.kind === 'finish'
        ? '마무리 자세 3D 재생'
        : replay
          ? selected.kind === 'pitch'
            ? '근거 투구 3D 재생'
            : '근거 장면 3D 재생'
          : '3D 동작 재생'
    )
    get('collect3D').onclick = () => {
      stop()
      if (selected) inspectAction(selected.id, { collected: group })
    }
    const start = Math.max(0, index - 29)
    const entries = frames
      .slice(start, index + 1)
      .map((f) => [stamp(f.known), f.items.map((e) => e.text).join(' · ')])
    table(
      get('collectList'),
      ['확인 시각', '수집한 내용'],
      entries,
      (n) => move(start + n),
      entries.length - 1
    )
  }
  function showStats() {
    const current = scores.at(steps[index], corrected)
    get('collectThen').setAttribute('aria-pressed', String(!corrected))
    get('collectLatest').setAttribute('aria-pressed', String(corrected))
    get('collectPlayers').hidden = !current.rows.length
    table(get('collectPlayers'), ['팀', '역할', '선수', '누적 기록'], current.rows)
    const label =
      current.amendedAt != null
        ? '후속 기록 반영 · ' + stamp(current.amendedAt)
        : corrected
          ? '이때까지의 타석에 추가 정정 없음'
          : '당시 확인 기준'
    put('collectVersion', label + ' · 직접 ' + current.checked + '타석 · 자막 잠정 ' + current.auto + '타석')
  }
  get('collectThen').onclick = () => {
    corrected = false
    showStats()
  }
  get('collectLatest').onclick = () => {
    corrected = true
    showStats()
  }
  function showPark(group, selected, known, replay) {
    if (request != null) cancelAnimationFrame(request)
    request = null
    if (!selected) {
      park.render({ ms: known, people: [], ball: [] })
      put('collectParkTime', '이 단계에 새로 확인한 위치가 없습니다.')
      return
    }
    const points =
      selected.batterWalk ??
      selected.pitcherTail ??
      selected.bat ??
      (selected.ball.length ? selected.ball : selected.player)
    const end = Math.min(points.at(-1).ms, known)
    const start = Math.max(clipStart(group, selected), end - 1800)
    const paint = (ms,moving=false) => {
      park.render(replayScene(group, ms, {smooth:moving && motionEnabled()}))
      const label = selected.batterWalk
        ? '타석 이동 · '
        : selected.kind === 'finish'
          ? '마무리 자세 · '
          : replay
            ? selected.kind === 'pitch'
              ? '근거 투구 · '
              : '근거 장면 · '
            : '영상 '
      put('collectParkTime', label + stamp(ms) + ' · 위치와 높이 추정')
    }
    if (
      !timer ||
      index === frames.length - 1 ||
      end <= start ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return paint(selected.kind === 'bunt' ? selected.ms : (selected.fieldNumber?.points.at(-1).ms ?? end))
    const duration = Math.min(
      1450,
      Number(get('collectSpeed').value) * 0.85,
      Math.max(500, (end - start) * 1.5)
    )
    const began = performance.now()
    function tick() {
      const progress = Math.min(1, (performance.now() - began) / duration)
      paint(Math.round(start + (end - start) * progress), progress < 1)
      request = progress === 1 ? null : requestAnimationFrame(tick)
    }
    tick()
  }
  function move(n) {
    stop()
    render(n)
  }
  function run() {
    if (timer) return stop()
    if (index >= frames.length - 1) render(0)
    put('collectPlay', '재생 정지')
    timer = setInterval(
      () => {
        render(index + 1)
        if (index >= frames.length - 1) stop()
      },
      Number(get('collectSpeed').value)
    )
  }
  get('collectCursor').oninput = () => move(Number(get('collectCursor').value))
  get('collectPlay').onclick = run
  get('collectFirst').onclick = () => move(0)
  get('collectPrev').onclick = () => move(index - 1)
  get('collectNext').onclick = () => move(index + 1)
  get('collectSpeed').onchange = () => {
    if (timer) {
      stop()
      run()
    }
  }
  return { draw, stop, time: () => frames[index]?.known }
}
