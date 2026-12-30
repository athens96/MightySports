/** Verify the evidence and event stream in the untouched analysis, before review. */
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { empty, validate, frameIndex, clockReadings, goalTrace, time } from '../web/match.mjs'

function requireThat(ok, message) {
  if (!ok) throw Error(message)
}
function add(map, key) {
  map[key] = (map[key] || 0) + 1
}

function checkFeed(r, feed) {
  let at = r.settings.start
  const changes = new Map()
  const hints = { finish: null, endHint: null }
  for (const line of feed.split(/\r?\n/)) {
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    requireThat(
      Number.isFinite(msg.at) && msg.at >= at && msg.at <= r.settings.end + 0.001,
      '실시간 수집 순서를 확인하세요.'
    )
    at = msg.at
    if (Object.hasOwn(hints, msg.op)) {
      hints[msg.op] = msg.value
      continue
    }
    const row = msg.event
    requireThat(
      row && msg.op === (changes.has(row.id) ? 'update' : 'add'),
      '이벤트 추가 또는 수정 순서가 맞지 않습니다.'
    )
    requireThat(at + 0.001 >= (row.known ?? row.t), '판독 시각보다 먼저 내보낸 이벤트가 있습니다.')
    changes.set(row.id, row)
  }
  requireThat(
    changes.size === r.events.length && r.events.every((e) => isDeepStrictEqual(changes.get(e.id), e)),
    '실시간으로 내보낸 이벤트와 최종 기록이 다릅니다.'
  )
  for (const [key, v] of Object.entries(hints))
    requireThat(isDeepStrictEqual(r[key] ?? null, v), '종료 판독 스트림이 최종 기록과 다릅니다.')
}

function poseAudit(r) {
  if (!r.models?.pose) return null
  const samples = new Map()
  const counts = { matched: 0, double: 0, contacts: 0, duels: 0, resolved: 0, withheld: 0 }
  let prev = null
  for (const f of r.frames) {
    if (f.state !== 'play' || f.b[3] === 'air' || prev?.scene !== f.scene) prev = null
    if (!f.pose) continue
    counts.matched++
    const c = f.contact
    if (!c) continue
    if (c.second) counts.double++
    if (c.state === 'duel') {
      counts.duels++
      prev = null
    }
    if (c.state === 'touch') {
      requireThat(
        prev && prev.t === c.prior && prev.contact.track === c.track,
        time(f.t, true) + ' 접촉 근거가 같은 장면의 이전 관측과 다릅니다.'
      )
      samples.set(f.t, f)
      counts.contacts++
    }
    if (c.state === 'touch' || c.state === 'single') prev = f
    if (Object.hasOwn(c, 'before')) {
      if (f.owner == null) counts.withheld++
      else counts.resolved++
    }
  }
  for (const [k, n] of Object.entries(counts)) requireThat(r.models.pose[k] === n, '자세 관측 합계 오류 · ' + k)
  for (const e of r.events) {
    if (e.contactAt == null) continue
    const start = e.type === 'pass' ? (e.from ?? e.t) : e.t
    const witness = samples.get(e.contactAt)
    requireThat(
      witness &&
        witness.contact.track === e.track &&
        witness.scene === e.scene &&
        witness.t <= e.known &&
        start - 0.6 <= witness.t &&
        witness.t <= start + 0.25,
      e.id + ' 사건과 접촉 근거가 다릅니다.'
    )
  }
  return { ...counts, linked: r.events.filter((e) => e.contactAt != null).length }
}

export function audit(record, feed = null) {
  const r = validate(record)
  const { frames, events, fps, settings, info } = r
  const states = Object.create(null),
    methods = Object.create(null),
    actions = Object.create(null)
  const counts = { frames: frames.length, play: 0, players: 0, map: 0, ball: 0 }
  const owner = { H: 0, A: 0 }
  if (r.complete)
    requireThat(
      Math.abs((settings.end - settings.start) * fps - frames.length) < 1.05,
      '완료 구간과 표본 수가 다릅니다.'
    )
  for (const [i, f] of frames.entries()) {
    const at = time(f.t, true)
    requireThat(Math.abs(f.t - settings.start - i / fps) < 0.001, at + ' 표본 시각 누락 또는 중복')
    add(states, f.state)
    if (f.state !== 'play') {
      requireThat(
        !f.p.length && !f.b.length && !f.map && f.owner == null,
        at + ' 경기 외 구간에 추적값이 있습니다.'
      )
      continue
    }
    counts.play++
    counts.players += f.p.length
    if (f.map) counts.map++
    requireThat(new Set(f.p.map((p) => p[0])).size === f.p.length, at + ' 한 표본에서 추적 번호가 중복됩니다.')
    if (f.b.length) {
      const [x, y, confidence, kind] = f.b
      requireThat(
        x >= 0 && y >= 0 && x <= info.sampleWidth && y <= info.sampleHeight && confidence >= 0 && confidence <= 1,
        at + ' 공 좌표 또는 점수 범위 오류'
      )
      requireThat(f.b.length === 4 || (f.map && kind !== 'air'), at + ' 근거 없는 공의 경기장 좌표')
      add(methods, kind)
      counts.ball++
    }
    if (f.owner != null) {
      const person = f.p.find((p) => p[0] === f.owner)
      requireThat(
        person?.[2] === 'player' &&
          ['H', 'A'].includes(person[1]) &&
          f.b.length &&
          !['flow', 'air'].includes(f.b[3]),
        at + ' 소유 선수 확인 불가'
      )
      owner[person[1]]++
    }
  }
  requireThat(new Set(events.map((e) => e.id)).size === events.length, '사건 번호 중복')
  for (const e of events) {
    add(actions, e.type)
    const last = e.known ?? e.t
    requireThat(last + 0.001 >= e.t, e.id + ' 사건보다 앞선 수집 시각')
    if (e.source !== 'motion') continue
    const first = frameIndex(frames, (e.from ?? e.t) + 0.001)
    const end = frameIndex(frames, last + 0.001)
    const window = frames.slice(first, end + 1)
    requireThat(
      first >= 0 && window.every((f) => f.state === 'play' && f.scene === e.scene),
      e.id + ' 동작이 경기 중단이나 화면 전환을 가로지릅니다.'
    )
    requireThat(window.filter((f) => f.b.length).length >= 3, e.id + ' 동작을 뒷받침할 공 관측 부족')
  }
  for (const [k, n] of Object.entries(counts))
    requireThat(r.summary?.[k] === n, '합계가 실제 표본과 다릅니다 · ' + k)
  for (const s of ['H', 'A'])
    requireThat(
      Math.abs(r.summary.possessionSeconds?.[s] - owner[s] / fps) <= 0.0051,
      '팀 소유 시간 합계 차이 · ' + s
    )
  if (feed !== null) checkFeed(r, feed)
  const raw = { ...r, edits: undefined }
  const goals = goalTrace(raw, empty()).map(({ shot, goal }) => ({
    shot: shot?.t ?? null,
    shotTeam: shot?.side ?? null,
    goalTeam: goal.side,
    first: goal.t,
    known: goal.known,
    score: goal.score
  }))
  return {
    complete: r.complete,
    streamChecked: feed !== null,
    counts,
    states,
    methods,
    ...(r.models?.pose ? { pose: poseAudit(r) } : {}),
    actions,
    goals,
    clocks: clockReadings(raw, empty()).length,
    jerseyHints: r.shirts?.length ?? 0,
    elapsed: r.elapsed
  }
}
async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { events: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
  })
  if (values.help || positionals.length !== 1) {
    console.log('node tools/audit.mjs 기록.json [--events 시간표.jsonl]')
    process.exitCode = values.help ? 0 : 1
    return
  }
  const record = JSON.parse(await readFile(positionals[0], 'utf8'))
  const feed = values.events ? await readFile(values.events, 'utf8') : null
  console.log(JSON.stringify(audit(record, feed), null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('기록 검증 실패 · ' + e.message)
    process.exitCode = 1
  })
}
