// A small common index. Always use the original sport's parser to validate a
// file. Milliseconds, seconds and home/away order differ between the formats.
import { scenes, recordings } from './court-scenes.mjs'
import { readVoice } from './voice-track.mjs'
export const sports = { baseball: '야구', soccer: '축구', basketball: '농구', tennis: '테니스' }

// Offline replay embeds only the validated words and timings. The source
// record might have been created outside this application.
function transcript(track) {
  const lines = readVoice(track)
  return lines.length ? { broadcastSpeech: { version: 1, language: track.language, lines } } : {}
}

export function clock(seconds, decimal = false) {
  if (!Number.isFinite(seconds) || seconds < 0) return '–'
  const ticks = Math.round(seconds * (decimal ? 10 : 1))
  const n = decimal ? Math.floor(ticks / 10) : ticks
  const pad = (v) => String(v).padStart(2, '0')
  return (
    (n >= 3600 ? Math.floor(n / 3600) + ':' : '') +
    pad(Math.floor(n / 60) % 60) +
    ':' +
    pad(n % 60) +
    (decimal ? '.' + (ticks % 10) : '')
  )
}

const row = (sport, view, title, subtitle, duration, id) => ({
  sport,
  view,
  title,
  subtitle,
  duration,
  id,
  origin: '내장 예시'
})
export function rows(catalog, local, filter = 'all') {
  const link = catalog?.review
  const saved = (catalog?.matches || []).map((m) => ({
    ...row('soccer', 'saved', m.home + ' vs ' + m.away, m.complete ? '분석 완료' : '부분 기록', m.duration, m.id),
    created: m.created * 1000,
    origin: '이 기기'
  }))
  const games = (catalog?.games || []).map((g) => ({
    ...g,
    view: 'batch',
    origin: '파일 분석',
    created: g.created * 1000
  }))
  const entries = [...saved, ...games, ...local].sort((a, b) => b.created - a.created)
  if (link)
    entries.push({
      ...row(
        'soccer',
        'review',
        link.home + ' vs ' + link.away,
        link.video ? '전체 경기 · 원본 영상 연결됨' : '검토용 기록',
        link.duration,
        link.id
      ),
      origin: '연결한 기록'
    })
  entries.push(
    row(
      'baseball',
      'game',
      '게레로스 데 라라 vs 카시케스',
      '베네수엘라 리그 · 투구별 수집 과정과 3D 재생',
      10353.867,
      '13125'
    ),
    row('soccer', 'demo', '에버턴 vs 옥스퍼드', '잉글랜드 · 하이라이트와 득점 자막 대조', 70.3),
    row(
      'soccer',
      'kick',
      '갈라타사라이 vs 아다나 데미르스포르',
      '튀르키예 · 발목과 공의 근접 관측, 등번호 확인',
      7.2
    ),
    row(
      'baseball',
      'game',
      '마리네로스 vs 세나도레스',
      '베네수엘라 리그 · 주루와 끝내기 장면 검토',
      11901.5,
      '13197'
    )
  )
  if (catalog?.engines?.courts)
    entries.push(
      row('basketball', 'demo', '시티 vs 레이크', '가상 훈련 · 픽앤롤, 킥아웃과 수비 전환', 24),
      row('tennis', 'demo', '베이스라인 랠리', '단식 가상 훈련 · 방향 변화와 복귀 위치', 24),
      { ...row('tennis', 'demo', '복식 네트 전술', '복식 가상 훈련 · 포치와 좌우 간격', 24), match: 'doubles' }
    )
  if(catalog?.engines?.courts)for(const scene of scenes)entries.push({
    ...row(scene.sport,'scene',scene.title,
      (scene.sport==='tennis'?'단식 영상 추출 좌표':'스페인 ACB 좌표')+' · '+scene.name,scene.duration,scene.id),
    t:scene.at,origin:'실경기 예시',
    blindTitle:(scene.sport==='tennis'?'단식 랠리 ':'스페인 ACB 구간 ')+
      (scenes.filter(q=>q.sport===scene.sport).indexOf(scene)+1)
  })
  if (catalog?.engines?.courts) for (const clip of Object.values(recordings)) entries.push({
    ...row(clip.sport,'video',clip.title,'영상과 함께 보는 선수·공 추적',clip.duration),
    origin:'실경기 영상',t:clip.at
  })
  return entries.filter((item) => filter === 'all' || item.sport === filter)
}

const defaults = {
  baseball: () => import('/baseball/analysis.mjs'),
  soccer: () => import('/match.mjs')
}
const scoreText = (pair) => (pair ? pair.join(' – ') : '미확인')
const title = (a, b) => String(a).slice(0, 80) + ' vs ' + String(b).slice(0, 80)
function soccerSummary(data, { validate, aggregate, empty, types, coachingLog }) {
  const match = validate(data)
  const edits = match.edits || empty()
  const full = aggregate(match, edits)
  const coaching = coachingLog(match, edits)
  const recent = coaching.at(-1)
  const label = edits.final ? '검토한 종료 점수' : full.final ? '종료 자막' : '관측 점수'
  const milestones = full.list
    .filter((e) => ['score', 'goal', 'shot'].includes(e.type))
    .map((e) => ({
      at: e.known ?? e.t,
      name: types[e.type] + (e.reviewed ? ' · 확인' : ' · 후보'),
      value: e.score ? scoreText(e.score) : e.no ? '#' + e.no : Number.isInteger(e.track) ? 'T' + e.track : '–'
    }))
    .sort((a, b) => a.at - b.at)
  return {
    sport: 'soccer',
    title: title(...(edits.teams || [match.settings.home, match.settings.away])),
    duration: match.info.duration,
    subtitle:
      label + ' ' + scoreText(full.final || full.observed || full.score) + ' · 기록 ' + full.list.length + '건',
    details:
      '홈 – 원정 · 경기 화면 ' +
      full.totals.play.toLocaleString('ko-KR') +
      '장 · 미검토 ' +
      full.pending +
      '건' +
      (recent ? ' · 전술 기록 ' + coaching.length + '건' : ''),
    ...(recent ? { coaching: { at: recent.at, side: recent.side } } : {}),
    milestones
  }
}

function baseballSummary(d) {
  const plans = d.game ? [] : (d.analysis.plans ?? [])
  const lastPlan = plans.at(-1)
  const team = d.game || d.teams
  const f = d.scorecard?.final
  const last = d.events.at(-1)
  const pair = d.game?.score || f?.score || (last ? [last.away, last.home] : null)
  const strength = d.game
    ? '참고 경기표'
    : f?.status === 'confirmed'
      ? '검토한 종료 점수'
      : f?.status === 'caption'
        ? '종료 자막 추정'
        : '마지막 관측'
  const plays = d.game ? d.events.filter((e) => e.completedPA).length : d.analysis?.plays?.length
  const milestones = d.game
    ? d.events
        .filter((e) => e.before.score.join() !== e.after.score.join())
        .map((e) => ({
          at: e.mbc?.end,
          name: e.inning + '회' + e.half + ' · ' + e.batter,
          value: scoreText(e.after.score)
        }))
    : d.events.map((e) => ({
        at: e.confirmed / 1000,
        name:
          (e.inning ? e.inning + '회 · ' : '') +
          ({
            initial: '첫 관측',
            score: '점수 변동',
            inning: '이닝 시작',
            resync: '관측 재개',
            corrected: '직접 확인'
          }[e.type] || '관측'),
        value: scoreText([e.away, e.home])
      }))
  // A walk-off can end the feed before the score bug is refreshed. The
  // closing graphic is separate evidence and has its own collection time.
  if (!d.game && pair && (f?.status === 'caption' || f?.status === 'confirmed')) {
    milestones.push({
      at: f.status === 'caption' && Number.isFinite(f.captionMs) ? f.captionMs / 1000 : null,
      name: f.status === 'caption' ? '종료 자막 추정' : '종료 확인',
      value: scoreText(pair)
    })
  }
  return {
    sport: 'baseball',
    title: title(team?.away || '원정', team?.home || '홈'),
    duration: d.game ? null : (d.recording?.durationMs ?? d.sourceMs) / 1000,
    subtitle:
      strength +
      ' ' +
      scoreText(pair) +
      ' · ' +
      (plays == null ? '관측 ' + d.events.length + '건' : '타석 기록 ' + plays + '건'),
    details:
      '원정 – 홈 · ' +
      (d.game ? '경기 참고 자료' : '카운트 관측 ' + d.counts.length + '건') +
      (lastPlan ? ' · 전술 기록 ' + plans.length + '건' : ''),
    ...(lastPlan ? { coaching: { at: lastPlan.ms / 1000, side: lastPlan.side } } : {}),
    milestones
  }
}

export async function inspectFile(file, loaders = defaults) {
  if (!file?.size || file.size > 650 * 1024 ** 2) throw Error('650MB 이내의 분석 JSON을 선택하세요.')
  const raw = await file.text()
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw Error('올바른 JSON이 아닙니다. 영상은 종목별 영상 열기로 선택하세요.')
  }
  if (data?.format === 'sports-vision.court' && !data.game && !data.settings && data.sourceMs == null) {
    if (file.size > 360 * 1024 ** 2) throw Error('코트 기록은 360MB 이하만 열 수 있습니다.')
    const { chronicle, inspectCourt } = await import('./court-analysis.mjs')
    const h = chronicle(data)
    const r = inspectCourt(h)
    const kept = r.events.filter((e) => e.verdict === 'keep').length
    const plans = [
      ...Object.keys(data.plans ?? {}).map((side) => ({ side, t: h.frames[0].t })),
      ...(data.planChanges ?? []),
      ...(data.designs ?? [])
    ].sort((a, b) => a.t - b.t)
    const recent = plans.at(-1)
    return {
      sport: data.sport,
      title: data.teams.join(' vs '),
      duration: data.duration - h.frames[0].t,
      subtitle:
        (data.source === 'demo' ? '가상 훈련' : data.source === 'screen' ? '중계 창 연결' : '경기 기록') +
        ' · 후보 ' +
        (r.events.length - kept) +
        '건 · 확인 ' +
        kept +
        '건',
      details:
        '표본 ' +
        h.frames.length +
        '개 · 공 관측 ' +
        r.coverage.ball +
        '개 · 정정 ' +
        data.edits.length +
        '건 · 메모 ' +
        data.notes.length +
        '개' +
        (recent ? ' · 전술 기록 ' + plans.length + '건' : ''),
      ...(recent ? { coaching: { at: recent.t, side: recent.side } } : {}),
      milestones: r.events
        .slice(0, 8)
        .map((e) => ({ at: e.known, name: e.title, value: e.side + ' · ' + (h.rev.alias.get(e.id) || e.id) }))
    }
  }
  if (Array.isArray(data?.frames) && data.settings && !data.game && data.sourceMs == null) {
    return soccerSummary(data, await loaders.soccer())
  }
  if (data && !data.frames && (data.game || Number.isFinite(data.sourceMs))) {
    if (file.size > 32 * 1024 ** 2) throw Error('야구 기록은 32MB 이하만 열 수 있습니다.')
    data = null
    const { parseArchive } = await loaders.baseball()
    return baseballSummary(parseArchive(raw))
  }
  throw Error('경기 분석 화면에서 내보낸 야구·축구·농구·테니스 기록 JSON을 선택하세요.')
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// Store original JSONs separately so listing the library never decodes a
// full match. Metadata and the corresponding File are committed together.
export async function library(indexedDB) {
  if (!indexedDB) throw Error('브라우저에서 보관함을 열 수 없습니다.')
  const request = indexedDB.open('sports-vision', 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('matches', { keyPath: 'id' })
    request.result.createObjectStore('files')
  }
  const db = await result(request)
  db.onversionchange = () => db.close()
  const read = (name) => db.transaction(name).objectStore(name)
  const change = (id, entry, file) =>
    new Promise((resolve, reject) => {
      const tx = db.transaction(['matches', 'files'], 'readwrite')
      tx.oncomplete = () => resolve(id)
      tx.onabort = () => reject(tx.error || Error('보관함을 변경할 수 없습니다.'))
      try {
        if (file) {
          tx.objectStore('matches').put(entry)
          tx.objectStore('files').put(file, id)
        } else {
          tx.objectStore('matches').delete(id)
          tx.objectStore('files').delete(id)
        }
      } catch (e) {
        tx.abort()
        reject(e)
      }
    })
  return {
    all: () => result(read('matches').getAll()),
    file: (id) => result(read('files').get(id)),
    remove: (id) => change(id),
    save(info, file) {
      const id = crypto.randomUUID()
      return change(id, { ...info, id, view: 'archive', created: Date.now(), origin: '브라우저 보관함' }, file)
    },
    close: () => db.close()
  }
}

// For the shared simulator retain the two clocks for every observation. A
// point of action is often earlier than the first frame supporting a decision.
export function indexAt(frames, seconds) {
  let left = 0,
    right = frames.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (frames[middle].time <= seconds + 0.00001) left = middle + 1
    else right = middle
  }
  return left - 1
}
function soccerLog(data, api) {
  const r = api.validate(data)
  const originals = new Map(r.events.map((e) => [e.id, e]))
  const reviews = []
  // Coach plans and notes are separate from the automatic event feed.
  // Their timestamps mark the referenced play, not the time of detection.
  for (const row of api.coachingLog(r, r.edits || api.empty())) {
    reviews.push({
      at: row.at,
      known: row.at,
      title: (row.tag ? '전술 리뷰' : '작전 계획') + ' · ' + row.team + ' · ' + row.title,
      note: row.detail,
      club: row.side
    })
  }
  const describe = (e) => [api.types[e.type], e.no ? '#' + e.no : '', e.player || ''].filter(Boolean).join(' · ')
  // An editor can change the action, its timing and its subject. The two
  // streams remain separate. Never change an old counter with later evidence.
  for (const change of r.edits?.patches || []) {
    if (!change.reviewed || r.edits.hidden.includes(change.id)) continue
    const original = originals.get(change.id)
    const at = change.t
    const known = Math.max(
      at,
      change.known ?? at,
      original?.known ?? original?.t ?? at,
      change.numberAt ?? 0,
      change.namedAt ?? 0
    )
    if (known > r.settings.end || r.edits.skip.some(([a, b]) => a <= at && at < b)) continue
    const after = describe(change)
    const before = original ? describe(original) : ''
    const title =
      before && before !== after ? before + ' → ' + after : (before ? '확인 · ' : '직접 기록 · ') + after
    reviews.push({ at, known, title, note: change.note || '', original: original?.known ?? original?.t })
  }
  reviews.sort((a, b) => a.known - b.known)
  const actions = []
  const note = (time, at, label, description, extra = {}) => {
    if (Number.isFinite(time) && time >= r.settings.start && time <= r.settings.end + 0.01) {
      actions.push({ time, at, label, description, ...extra })
    }
  }
  for (const f of r.frames) {
    const c = f.contact
    if (c && (c.state === 'touch' || c.state === 'duel' || c.second)) {
      const action = c.state === 'touch' ? '발·공 접촉 후보' : c.state === 'duel' ? '경합 보류' : '두 모델 대조'
      const detail =
        c.state === 'duel'
          ? 'T' + c.track + ' · T' + c.rival
          : 'T' + c.track + ' · ' + (c.foot === 'R' ? '오른발' : '왼발') + ' 근접'
      note(f.t, c.prior ?? f.t, action, detail, {
        motion: true,
        touch: c.state === 'touch',
        tag: c.state === 'duel' ? 'duel' : c.state === 'touch' ? 'touch' : 'second',
        second: !!c.second
      })
    }
  }
  // Show the machine feed independent of edits made after the game. A name
  // read later gets its own step instead of leaking into the earlier score.
  for (const e of r.events) {
    const known = e.known ?? e.t
    const player = e.player && !(e.namedAt > known) ? e.player : null
    const actor = player || (Number.isInteger(e.track) ? 'T' + e.track : '')
    const team = e.side === 'H' ? '홈' : e.side === 'A' ? '원정' : ''
    const score = e.type !== 'check' ? e.score : null
    const value = [team, actor, score ? scoreText(score) : ''].filter(Boolean).join(' · ')
    note(known, e.t, api.types[e.type] + (e.source === 'motion' ? ' 후보' : ''), value || api.sources[e.source], {
      tag: e.type,
      score,
      goal: e.type === 'goal',
      motion: e.source === 'motion',
      shot: e.type === 'shot'
    })
    if (e.namedAt > known && e.player) note(e.namedAt, e.t, '선수 자막', e.player)
    if (e.numberAt > known && e.no) note(e.numberAt, e.t, '등번호', '#' + e.no, { tag: 'number' })
  }
  for (const shirt of r.shirts || [])
    if (shirt.times.length) {
      note(shirt.times.at(-1), shirt.times[0], '등번호 후보', 'T' + shirt.track + ' · #' + shirt.no, {
        tag: 'number'
      })
    }
  if (r.finish) note(r.finish.t, r.finish.t, '종료 자막', scoreText(r.finish.score), { score: r.finish.score })
  const frames = []
  let score = null,
    shots = 0,
    touches = 0,
    goals = 0
  for (const a of actions.sort((a, b) => a.time - b.time)) {
    if (a.score) score = a.score
    if (a.touch) touches++
    if (a.shot) shots++
    if (a.goal) goals++
    const last = frames.at(-1)
    const frame = last?.time === a.time ? last : { time: a.time, items: [], tags: [] }
    frame.items.push(a)
    if (a.tag && !frame.tags.includes(a.tag)) frame.tags.push(a.tag)
    if (a.second && !frame.tags.includes('second')) frame.tags.push('second')
    frame.score = score
    frame.stats = [touches, shots, goals]
    frame.important ||= Boolean(a.goal || a.shot || a.touch)
    if (frame !== last) frames.push(frame)
  }
  return {
    frames,
    labels: ['접촉 후보 표본', '슈팅 후보', '득점 관측'],
    reviews,
    visual: {
      info: r.info,
      ...transcript(r.broadcastSpeech),
      fps: r.fps,
      ...(typeof r.projection?.method === 'string' && { projection: { method: r.projection.method } }),
      colors: r.colors,
      settings: r.settings,
      frames: r.frames,
      // The collection clock uses only the machine evidence available at
      // the time. Keep names, notes and post-match edits out of the board.
      events: r.events.map(
        ({ id, t, known, type, scene, from, track, other, side, contactAt, score, source }) => ({
          id,
          t,
          known,
          type,
          scene,
          from,
          track,
          other,
          side,
          contactAt,
          score,
          source
        })
      ),
      models: r.models,
      credit: r.credit
    },
    start: r.settings.start,
    end: r.settings.end,
    order: '홈 – 원정'
  }
}

function baseballLog(d, { collection, collectionStops }) {
  if (d.game) throw Error('영상 수집 시각이 없는 참고 경기표입니다.')
  let score = null
  const full = collection(d).filter((row) => row.known >= 0 && row.known <= d.sourceMs)
  const tags = full.map(() => [])
  const stops = collectionStops(full)
  const reviews = []
  for (const row of full)
    for (const item of row.items) {
      if (!item.revision) continue
      const edit = item.revision.play || item.revision.previous
      reviews.push({
        at: item.at / 1000,
        known: row.known / 1000,
        title: item.kind + ' · ' + item.text,
        note: edit?.note || ''
      })
    }
  for (const tag of Object.keys(sceneTags.baseball)) {
    for (const index of stops[tag] || []) tags[index].push(tag)
  }
  const reports = full.map((row, index) => {
    const next = row.board.score
    const changed = next && next.join() !== score?.join()
    if (next) score = next
    return {
      time: row.known / 1000,
      tags: tags[index],
      score,
      stats: [row.counts.pitches, row.counts.swings, row.counts.checked],
      important: Boolean(changed || row.items.some((item) => item.finalScore)),
      items: row.items.map((item) => ({
        time: row.known / 1000,
        at: item.at / 1000,
        label: item.kind,
        description: item.text
      }))
    }
  })
  // The detailed editor steps through individual manual revisions. On a
  // shared time slider they belong to the same tick as the underlying frame.
  const frames = []
  for (const row of reports) {
    const previous = frames.at(-1)
    if (previous?.time !== row.time) frames.push(row)
    else {
      previous.items.push(...row.items)
      previous.tags = [...new Set([...previous.tags, ...row.tags])]
      previous.important ||= row.important
      previous.score = row.score
      previous.stats = row.stats
    }
  }
  return {
    frames,
    labels: ['투구', '스윙', '검토 타석'],
    reviews,
    start: 0,
    end: d.sourceMs / 1000,
    order: '원정 – 홈',
    visual: {
      events: d.analysis?.vision?.events || [],
      ...transcript(d.broadcastSpeech),
      spans: (d.spans || []).map(({ start, end, kind, event, countIndex }) => ({ start, end, kind, event, countIndex })),
      // Only the original board readings. User edits and post-game totals
      // belong to the separate review timeline.
      board: {
        teams: d.teams,
        events: (d.events || []).map(({at,type,confirmed, away, home, inning}) => ({at,type,confirmed,away,home,inning})),
        counts: (d.counts || []).map(({event, at, confirmed, values}) => ({event,at,confirmed,values})),
        graphics: (d.graphics || []).filter(g=>['side','bases','batter','final','pitcher','pitchTally','pitchType','kmh','mph'].includes(g.field))
      },
      example: d.sourceType === 'practice' && d.example === true,
      duration: (d.recording?.durationMs ?? d.sourceMs) / 1000
    }
  }
}
const replayTools = {
  ...defaults,
  clips: () => import('/baseball/recorded-clips.mjs'),
  capture: () => import('/baseball/collection.mjs')
}
export async function replayData(item, file = null, loaders = replayTools, request = fetch) {
  if (item.sport === 'baseball') {
    const { parseArchive, readMeasurement } = await loaders.baseball()
    const api = await loaders.capture()
    if (file) return baseballLog(parseArchive(await file.text()), api)
    const clips = await loaders.clips()
    const key = item.id === '13197' ? 'marineros' : 'league'
    return baseballLog(await readMeasurement(clips[key], true), api)
  }
  const api = await loaders.soccer()
  if (file) return soccerLog(JSON.parse(await file.text()), api)
  let url
  if (item.view === 'kick' || item.view === 'demo') url = '/' + item.view + '.json'
  else if (item.view === 'review') url = '/api/review/record.json'
  else if (item.view === 'saved' && /^[0-9a-f]{20}$/.test(item.id)) url = '/api/records/' + item.id
  else throw Error('경기 원본을 찾을 수 없습니다.')
  const response = await request(url)
  if (!response.ok) throw Error('경기 기록을 열 수 없습니다.')
  return soccerLog(await response.json(), api)
}

// Filter only where the player stops. All observations, even on a skipped
// tick, continue to contribute to the scoreboard and the running counters.
export const sceneTags = {
  soccer: {
    goal: '득점',
    shot: '슈팅 후보',
    pass: '패스 후보',
    touch: '발·공 접촉 후보',
    duel: '경합 보류',
    second: '두 모델 대조',
    number: '등번호'
  },
  baseball: {
    scores: '점수 변동',
    pitches: '투구',
    swings: '스윙',
    contacts: '타구',
    turns: '타석',
    steals: '도루',
    jerseys: '등번호'
  }
}
export function findScene(frames, time, tag, direction = 1) {
  const i = indexAt(frames, time)
  const previous = direction < 0
  let j = previous ? i - (frames[i]?.time >= time - 0.00001 ? 1 : 0) : i + 1
  for (; j >= 0 && j < frames.length; j += previous ? -1 : 1) {
    if (tag ? frames[j].tags.includes(tag) : frames[j].important) return j
  }
  return -1
}

function textCell(value) {
  if (value == null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const clean = String(value).replace(/[\r\n\t\x00]+/g, ' ')
  const prefix = /^\s*[+=@-]/.test(clean) ? "'" : ''
  return '"' + prefix + clean.replaceAll('"', '""') + '"'
}
// Both formats leave this function in seconds with home and away separated.
export function timelineCSV(sport, { frames }, until = Infinity) {
  if (!Object.hasOwn(sports, sport)) throw Error('종목을 확인하세요.')
  const lines = []
  const write = (row) => lines.push(row.map(textCell).join(','))
  const seconds = (t) => (Number.isFinite(t) ? Math.round(t * 1000) / 1000 : null)
  write([
    '종목',
    '순서',
    '장면(초)',
    '수집(초)',
    '시차(초)',
    '홈 점수',
    '원정 점수',
    '관측 항목',
    '내용',
    '같은 시각의 장면 분류'
  ])
  let seq = 0
  for (const frame of frames) {
    if (frame.time > until + 0.00001) break
    const score = frame.score || []
    const [home, away] = sport === 'soccer' ? score : [score[1], score[0]]
    const tags = frame.tags
      .map((tag) => sceneTags[sport][tag] || '')
      .filter(Boolean)
      .join(' · ')
    for (const row of frame.items) {
      write([
        sports[sport],
        ++seq,
        seconds(row.at),
        seconds(row.time),
        Number.isFinite(row.at) ? seconds(row.time - row.at) : null,
        home,
        away,
        row.label,
        row.description,
        tags
      ])
    }
  }
  return '\ufeff' + lines.join('\r\n') + '\r\n'
}
