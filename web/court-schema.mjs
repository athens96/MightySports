// One portable record. Keep raw samples immutable when applying coaching revisions.
import courtShapes from './court-geometry.json' with { type: 'json' }
export { courtShapes }
export const teams = ['A', 'B']
export const isCourt = (k) => k === 'basketball' || k === 'tennis'
export const isTennisDetection = (ball) => ball?.source==='tennis' || ball?.source==='racket'
export const finite = Number.isFinite
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const inRange = (x, a, b) => finite(x) && x >= a && x <= b
const list = (v, max) => Array.isArray(v) && v.length <= max
const unit = (x) => inRange(x, 0, 1)
const word = (s, n = 80) => typeof s === 'string' && s.trim().length > 0 && s.length <= n
const token = (x) => word(x, 48) && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x) && !Object.hasOwn(Object.prototype, x)
const side = (s) => s === 'A' || s === 'B' || s === '?'
const stamp = (t) => inRange(t, 0, 86400)
const xy = (p) => inRange(p.x, -65, 65) && inRange(p.y, -65, 65)
const screen = (p) => unit(p.u) && unit(p.v) && unit(p.w) && unit(p.h)
const pos = (p) =>
  object(p) &&
  (xy(p) || (p.x === null && p.y === null && screen(p))) &&
  (!['u', 'v', 'w', 'h'].some((k) => k in p) || screen(p)) &&
  unit(p.q)
const check = (ok, what) => {
  if (!ok) throw new Error('코트 기록을 확인해 주세요 · ' + what)
}
export const clock = (t, decimal = true) => {
  if (!finite(t) || t < 0) return '–'
  const n = Math.round(t * (decimal ? 10 : 1))
  const sec = decimal ? Math.floor(n / 10) : n
  const pad = (x) => String(x).padStart(2, '0')
  return (
    (sec >= 3600 ? Math.floor(sec / 3600) + ':' : '') +
    pad(Math.floor(sec / 60) % 60) +
    ':' +
    pad(sec % 60) +
    (decimal ? '.' + (n % 10) : '')
  )
}
export function currentFrame(frames, t) {
  let a = 0,
    b = frames.length
  while (a < b) {
    const m = (a + b) >>> 1
    if (frames[m].t <= t + 1e-7) a = m + 1
    else b = m
  }
  return a - 1
}

export function toCsv(rows) {
  const encode = (value) => {
    let s = String(value ?? '')
    if (typeof value === 'string' && /^[\s\u0000-\u001f]*[=@+\-]/.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + rows.map((r) => r.map(encode).join(',')).join('\r\n') + '\r\n'
}

export function validateConfig(c, sport) {
  check(isCourt(sport) && object(c) && c.sport === sport, '종목')
  check(
    Object.hasOwn(courtShapes[sport].regions, c.view) &&
      ['follow', 'fixed', 'pan'].includes(c.camera) &&
      ['auto', 'fast', 'detail'].includes(c.mode) &&
      inRange(c.fps, 2, 60),
    '코트 설정'
  )
  check(
    ['singles', 'doubles'].includes(c.match) && (c.attack == null || [0, 1, -1].includes(c.attack)),
    '경기 방식'
  )
  check(
    list(c.colors, 2) &&
      (!c.colors.length ||
        (c.colors.length === 2 &&
          c.colors.every((v) => typeof v === 'string' && /^#[a-f\d]{6}$/i.test(v)) &&
          c.colors[0].toLowerCase() !== c.colors[1].toLowerCase())),
    '두 유니폼 색'
  )
  check(
    list(c.anchors, 4) &&
      (!c.anchors.length ||
        (c.anchors.length === 4 && c.anchors.every((p) => list(p, 2) && p.length === 2 && p.every(unit)))),
    '기준점 네 개'
  )
  check(
    c.autoCourt === undefined ||
      (typeof c.autoCourt === 'boolean' && !(c.autoCourt && (c.anchors.length || c.camera === 'pan'))),
    '코트 자동 탐색'
  )
  if (c.anchors.length) {
    const a = c.anchors
    let area = 0,
      sign = 0
    for (let i = 0; i < 4; i++) {
      const [x, y] = a[i],
        [u, v] = a[(i + 1) % 4],
        [s, t] = a[(i + 2) % 4]
      const cross = (u - x) * (t - y) - (v - y) * (s - x)
      check(
        Math.hypot(u - x, v - y) > 0.022 && Math.abs(cross) > 1e-6 && (!sign || Math.sign(cross) === sign),
        '네 모서리의 순서와 간격'
      )
      sign = Math.sign(cross)
      area += x * v - y * u
    }
    check(Math.abs(area) > 0.012, '기준 영역이 너무 작습니다')
  }
  return c
}

export function validateFrame(f, prev = -1) {
  check(object(f) && stamp(f.t) && f.t > prev && Number.isSafeInteger(f.scene) && f.scene >= 0, '시각 순서')
  check(
    ['play', 'off', 'cut', 'unmapped'].includes(f.status) && list(f.players, 32) && list(f.rims ?? [], 4),
    '장면'
  )
  if (f.align !== undefined) check(unit(f.align), '보정 근거')
  if (f.reason !== undefined) check(typeof f.reason === 'string' && f.reason.length <= 80, '장면 설명')
  const ids = new Set()
  for (const p of f.players) {
    check(
      pos(p) &&
        token(p.id) &&
        side(p.side) &&
        !ids.has(p.id) &&
        (p.teamQ === undefined || unit(p.teamQ)) &&
        (p.action === undefined || word(p.action, 20)),
      '선수 위치와 번호'
    )
    if (f.status === 'unmapped') check(p.x === null, '보정 전 선수 좌표')
    ids.add(p.id)
  }
  if (f.ball != null) {
    check(pos(f.ball) && word(f.ball.source, 24), '공 위치')
    const ray=f.ball.ray
    if(ray!==undefined)check(list(ray,6) && ray.length===6 && ray.every(finite) &&
      ray.slice(0,3).every(n=>Math.abs(n)<=300) && ray[2]>.4 &&
      Math.abs(Math.hypot(...ray.slice(3))-1)<.00001 && f.status==='play','카메라 방향')
    if (f.status === 'unmapped') check(f.ball.x === null, '보정 전 공 좌표')
  }
  if (f.contact != null)
    check(
      object(f.contact) &&
        f.ball &&
        ids.has(f.contact.id) &&
        unit(f.contact.q) &&
        ['torso', 'wrist', 'action', 'reach', 'manual', 'proximity'].includes(f.contact.evidence),
      '접촉 후보와 공'
    )
  if (f.swing != null)
    check(
      object(f.swing) &&
        f.status === 'play' &&
        stamp(f.swing.t) &&
        f.swing.t <= f.t &&
        unit(f.swing.left) &&
        unit(f.swing.right) &&
        unit(f.swing.bounce),
      '스윙 관측'
    )
  if (f.release != null)
    check(
      object(f.release) &&
        f.status === 'play' &&
        stamp(f.release.t) &&
        f.release.t <= f.t &&
        unit(f.release.q),
      '공을 놓는 동작 관측'
    )
  for (const rim of f.rims ?? []) check(screen(rim) && unit(rim.q), '림 위치')
  if (f.status === 'cut' || f.status === 'off')
    check(!f.players.length && !f.ball && !f.contact && !f.rims?.length, '장면 전환')
  return f
}

export function validateEdit(e) {
  check(object(e), '검토 내역')
  if (e.type === 'verdict') check(word(e.key, 144) && ['keep', 'reject', 'pending'].includes(e.value), '판정')
  else if (e.type === 'team') check(token(e.id) && side(e.side), '팀 정정')
  else if (e.type === 'alias') check(token(e.id) && word(e.name, 36), '선수 명칭')
  else if (e.type === 'direction') check(stamp(e.t) && [1, -1, 0].includes(e.sign), '공격 방향')
  else if (e.type === 'ignore') check(stamp(e.t) && stamp(e.end) && e.end >= e.t, '제외 시간')
  else if (e.type === 'position') check(token(e.id) && stamp(e.t) && xy(e), '선수 보정')
  else if (e.type === 'control' || e.type === 'stroke')
    check(
      stamp(e.t) && (e.id === null || token(e.id)) && (e.serve === undefined || typeof e.serve === 'boolean'),
      '접촉 보정'
    )
  else if (e.type === 'landing') check(stamp(e.t) && xy(e), '공 착지')
  else check(false, '알 수 없는 정정')
  return e
}

export function targetBounds(sport) {
  const [w, h] = courtShapes[sport].size
  return sport === 'tennis' ? [-5.5, -2.7, w + 5.5, h + 2.7] : [0, 0, w, h]
}

export function validateDesigns(d, designs) {
  check(list(designs, 360), '선수 배치 수')
  const [left, top, right, bottom] = targetBounds(d.sport)
  const last = { A: -1, B: -1 }
  for (const design of designs) {
    check(
      object(design) &&
        teams.includes(design.side) &&
        stamp(design.t) &&
        design.t > last[design.side] &&
        d.frames[currentFrame(d.frames, design.t)]?.t === design.t &&
        inRange(design.seconds, 0.5, 12) &&
        inRange(design.radius, 0.25, 5) &&
        typeof design.note === 'string' &&
        design.note.length <= 240 &&
        list(design.targets, d.sport === 'basketball' ? 5 : d.config.match === 'doubles' ? 2 : 1) &&
        design.targets.length,
      '선수 배치'
    )
    last[design.side] = design.t
    const ids = new Set()
    for (const p of design.targets) {
      check(
        object(p) && token(p.id) && !ids.has(p.id) && inRange(p.x, left, right) && inRange(p.y, top, bottom),
        '배치 위치'
      )
      ids.add(p.id)
    }
  }
}

export function readCourt(data) {
  const d = typeof data === 'string' ? JSON.parse(data) : data
  check(object(d) && d.format === 'sports-vision.court' && d.version === 1 && isCourt(d.sport), '형식 또는 버전')
  validateConfig(d.config, d.sport)
  check(list(d.teams, 2) && d.teams.length === 2 && d.teams.every((s) => word(s)), '팀명')
  check(['file', 'screen', 'demo', 'manual', 'coordinates'].includes(d.source), '출처')
  check(list(d.frames, 220000) && d.frames.length && stamp(d.duration), '기록 길이')
  let prev = -1
  for (const item of d.frames) {
    validateFrame(item, prev)
    prev = item.t
  }
  check(d.duration >= prev && list(d.edits, 20000) && list(d.notes, 10000), '종료 시각과 검토 내역')
  for (const item of d.edits) validateEdit(item)
  for (const note of d.notes)
    check(
      object(note) &&
        stamp(note.t) &&
        word(note.text, 1200) &&
        (note.id == null || token(note.id)) &&
        (note.side == null || side(note.side)) &&
        (note.tag == null || word(note.tag, 30)) &&
        (note.end == null || (stamp(note.end) && note.end >= note.t)),
      '장면 메모'
    )
  if (d.designs != null) validateDesigns(d, d.designs)
  const validPlan = (p) =>
    object(p) &&
    Object.keys(p).length <= 24 &&
    Object.entries(p).every(([k, v]) => token(k) && (inRange(v, 0, 200) || token(v)))
  if (d.plan != null) check(validPlan(d.plan), '계획')
  if (d.plans != null)
    check(
      object(d.plans) && Object.entries(d.plans).every(([k, p]) => teams.includes(k) && validPlan(p)),
      '팀별 계획'
    )
  if (d.planChanges != null) {
    check(list(d.planChanges, 240), '계획 변경 횟수')
    const last = { A: d.frames[0].t, B: d.frames[0].t }
    for (const row of d.planChanges) {
      check(
        object(row) &&
          teams.includes(row.side) &&
          stamp(row.t) &&
          row.t > last[row.side] &&
          d.frames[currentFrame(d.frames, row.t)]?.t === row.t &&
          validPlan(row.plan),
        '팀별 계획 변경 시점'
      )
      last[row.side] = row.t
    }
  }
  return d
}

export function revisions(edits = []) {
  const team = new Map(),
    alias = new Map(),
    verdict = new Map(),
    byTime = new Map(),
    ignored = [],
    direction = []
  for (const e of edits) {
    if (e.type === 'team') team.set(e.id, e.side)
    else if (e.type === 'alias') alias.set(e.id, e.name)
    else if (e.type === 'verdict') verdict.set(e.key, e.value)
    else if (e.type === 'direction') direction.push(e)
    else if (e.type === 'ignore') ignored.push(e)
    else {
      if (!byTime.has(e.t)) byTime.set(e.t, [])
      byTime.get(e.t).push(e)
    }
  }
  ignored.sort((a, b) => a.t - b.t)
  const ranges = []
  for (const r of ignored) {
    const last = ranges.at(-1)
    if (last && last.end >= r.t) last.end = Math.max(last.end, r.end)
    else ranges.push({ ...r })
  }
  direction.sort((a, b) => a.t - b.t)
  return { team, alias, verdict, byTime, ignored: ranges, direction }
}

export function correctFrame(f, rev, sign = 0) {
  const skip = rev.ignored[currentFrame(rev.ignored, f.t)]
  const attack = rev.direction[currentFrame(rev.direction, f.t)]?.sign ?? sign
  if (skip && skip.end >= f.t)
    return { ...f, status: 'ignored', players: [], rims: [], ball: null, contact: null, attack }
  let people = f.players,
    contact = f.contact,
    landing = null,
    stroke = false,
    serve = false,
    untouched = false
  const edits = rev.byTime.get(f.t) || []
  if (rev.team.size || edits.length)
    people = f.players.map((p) => (rev.team.has(p.id) ? { ...p, side: rev.team.get(p.id), corrected: true } : p))
  for (const e of edits) {
    if (e.type === 'position')
      people = people.map((p) => (p.id === e.id ? { ...p, x: e.x, y: e.y, corrected: true } : p))
    if (e.type === 'control' || e.type === 'stroke') {
      contact =
        e.id && people.some((p) => p.id === e.id) ? { id: e.id, q: 1, margin: 1, evidence: 'manual' } : null
      stroke = e.type === 'stroke' && Boolean(contact)
      untouched = !contact
      serve = stroke && e.serve === true
    }
    if (e.type === 'landing') landing = { x: e.x, y: e.y }
  }
  return { ...f, players: people, contact, landing, stroke, serve, untouched, attack }
}
export function correctedFrames(d) {
  const rev = revisions(d.edits)
  return d.frames.map((f) => correctFrame(f, rev, d.config.attack || 0))
}
