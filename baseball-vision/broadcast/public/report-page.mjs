import { flightGap } from './return-path.mjs'
import { drawZone } from './zone-view.mjs'
import { zoneCaption } from './zone-call.mjs'
import { referenceFlow, stamp } from './analysis.mjs'
import {
  collection,
  clipStart,
  collectionMotions,
  collectionStats,
  collectionMenu,
  collectionScopes,
  seekCollection
} from './collection.mjs'
import { base, mound, replayScene } from './park-scene.mjs'
import { camera } from './park-renderer.mjs'
import { parkTimeline } from './park-names.mjs'
import { outcomeText, finalState } from './game.mjs'
import { occupied, playerLabels } from './lineup.mjs'
import { sampleNames } from './observations.mjs'
import { states, parseTime } from './record.mjs'
import { showReport } from './analysis-view.mjs'

// A report keeps only the projection needed for its fixed camera. Neither
// the source video nor the full skeletons, crops or model travel with it.
const project = camera({ yaw: -9, tilt: 51 })
function xy(x, z, y = 0) {
  return project(x, y, z)
    .slice(0, 2)
    .map((n) => Math.round(n * 10) / 10)
}
function projectedClip(frame, motions, captions) {
  const group = motions.at(frame)
  if (!group.length) return
  const current = frame.items
    .map((i) => i.walkPitch ?? i.tailPitch ?? i.action)
    .filter((e) => group.includes(e))
  if (!current.length) return
  const tracks = (e) => [
    e.player,
    e.pitcherTail ?? [],
    e.batterWalk ?? [],
    e.ball,
    e.bat ?? [],
    ...Object.values(e.platePlayers ?? {})
  ]
  const until = Math.max(...current.flatMap(tracks).map((path) => path.at(-1)?.ms ?? 0))
  if (until > frame.known) return
  const earliest = current.reduce((first, e) => Math.min(first, e.startMs, clipStart(group, e)), until)
  const start = Math.max(until - 2200, earliest)
  const numberAt = current.find((e) => e.fieldNumber)?.fieldNumber.points.at(-1).ms
  const times = new Set()
  for (const e of group)
    for (const path of tracks(e)) for (const p of path) if (p.ms >= start && p.ms <= until) times.add(p.ms)
  if (!times.size) return
  const paths = new Map()
  const bat = []
  let close = true
  function point(key, role, p, kind) {
    const [x, y] = xy(p.x, p.z, p.y)
    if (x < 112 || x > 283 || y < 145 || y > 273) close = false
    const gap = flightGap(kind)
    const row = paths.get(key) ?? (gap ? [role, [], gap, kind === 'return' ? 83 : 400] : [role, []])
    const at = [p.ms - start, x, y]
    if (p.squad || p.number) at.push(p.squad ?? null)
    if (p.number) at.push(p.number)
    if (role === 'baseUmpire') {
      at[5] = [p.leftX, p.leftY, p.rightX, p.rightY].map((v) => Math.round(v * 100))
    }
    row[1].push(at)
    paths.set(key, row)
  }
  for (const ms of [...times].sort((a, b) => a - b)) {
    const scene = replayScene(group, ms)
    const hitter = scene.people.find((p) => p.bunt?.ms === ms)
    if (hitter) {
      const {
        x,
        z,
        bunt: { tilt }
      } = hitter
      bat.push([
        ms - start,
        ...xy(x * 0.7, z, 2.1),
        ...xy(x * 0.7 - Math.sign(x) * 4.3 * Math.cos(tilt), z + 0.5, 2.1 + 4.3 * Math.sin(tilt))
      ])
    }
    for (const p of scene.people)
      if (p.ms === ms) {
        const role = p.fromBatter ? 'runner' : p.role
        point(role + p.id + ':' + (p.layout ?? ''), role, p)
      }
    const ball = scene.ball.at(-1)
    if (ball?.ms === ms) {
      const source = group.find((e) => e.ball.some((p) => p.ms === ms))
      if (source) point('ball' + source.id + ':' + (ball.layout ?? ''), 'ball', ball, source.kind)
    }
  }
  if (paths.size)
    return {
      start,
      duration: until - start,
      ...(numberAt >= start && numberAt <= until ? { numberAt: numberAt - start } : {}),
      ...(bat.length
        ? { bat, batAt: bat.find((p) => p[0] + start === current.find((e) => e.kind === 'bunt')?.ms)?.[0] }
        : {}),
      ...(current.some((e) => ['flight', 'run', 'walk', 'throw', 'baseSignal'].includes(e.kind))
        ? { field: true }
        : {}),
      ...(current.some((e) => e.kind === 'baseSignal') ? { baseSignal: true } : {}),
      captions: captions(start, until),
      ...(current.some((e) => e.kind === 'finish') ? { finish: true } : {}),
      ...(current.some((e) => e.kind === 'return') ? { returnFlight: true } : {}),
      close,
      paths: [...paths.values()].sort(([a], [b]) => Number(a === 'ball') - Number(b === 'ball'))
    }
}

function parkDiagram(parent, append) {
  const doc = parent.ownerDocument
  const box = append(parent, 'section', null, { id: 'park' })
  const bar = append(box, 'div', null, { class: 'top' })
  append(bar, 'b', '3D 추정 경로')
  append(bar, 'time', null, { id: 'clipTime' })
  append(box, 'select', null, { id: 'clipSource', 'aria-label': '이 단계에서 확인한 근거 장면', hidden: '' })
  function add(root, name, props) {
    const el = doc.createElementNS('http://www.w3.org/2000/svg', name)
    for (const [k, v] of Object.entries(props)) el.setAttribute(k, v)
    root.append(el)
    return el
  }
  const svg = add(box, 'svg', {
    id: 'ground',
    viewBox: '0 0 440 300',
    role: 'img',
    'aria-label': '선수와 공의 추정 경로'
  })
  function field(length, fill, stroke) {
    const fence = Array.from({ length: 49 }, (_, i) => {
      const t = i / 24 - 1,
        angle = (t * Math.PI) / 4,
        r = length * (1 - 0.16 * t * t)
      return xy(Math.sin(angle) * r, Math.cos(angle) * r)
    })
    add(svg, 'polygon', { points: [xy(0, 0), ...fence].join(' '), fill, stroke, 'stroke-width': 1.25 })
  }
  field(117, '#255c49', '#749780')
  for (let r = 111; r >= 57; r -= 9) field(r, r % 2 ? '#347b57' : '#347352', 'none')
  field(47, '#ba865b', 'none')
  const bags = [xy(0, 0), xy(base, base), xy(0, 2 * base), xy(-base, base)]
  add(svg, 'polygon', { points: bags.join(' '), fill: '#448857', stroke: '#f8e6c2', 'stroke-width': 1.3 })
  for (const [x, y] of bags)
    add(svg, 'rect', {
      x: x - 2,
      y: y - 2,
      width: 4,
      height: 4,
      fill: '#fff6da',
      transform: 'rotate(45 ' + x + ' ' + y + ')'
    })
  for (let i = 1; i <= 3; i++) {
    const [cx, cy] = bags[i]
    add(svg, 'ellipse', {
      id: 'runnerLight' + i,
      cx,
      cy,
      rx: 8,
      ry: 6,
      display: 'none',
      fill: 'none',
      stroke: '#ffdf76',
      'stroke-width': 2.4
    })
  }
  const [x, y] = xy(0, mound)
  add(svg, 'ellipse', { cx: x, cy: y, rx: 7, ry: 5, fill: '#b37a52' })
  add(svg, 'g', { id: 'markers' })
  append(box, 'div', null, { id: 'clipBoard', hidden: '' })
  const foot = append(box, 'div', null, { class: 'top' })
  append(
    foot,
    'span',
    '노랑 공 · 민트 투수·수비 추정 · 하늘색 타자·이동 · 보라 포수 · 흰색 심판 후보 · 주황 주루·공격 추정',
    {
      id: 'legend'
    }
  )
  append(foot, 'button', '장면 재생', { id: 'replayClip' })
}

function steps(d, menu) {
  if (d.game)
    return referenceFlow(d).map((row, i) => ({
      time: '순서 ' + row.seq,
      board: row.score.join(' – '),
      inning: row.inning + '회' + row.half,
      bases: d.events[i].after.bases.reduce((n, p, j) => (p ? n | (1 << j) : n), 0),
      title: row.title,
      note: row.detail,
      seen: row.label
    }))
  const frames = collection(d)
  const tags = new Map()
  const { stops, labels } = collectionMenu(d, frames)
  for (const [key, list] of Object.entries(stops)) {
    if (!list.length) continue
    const player = !Object.hasOwn(collectionScopes, key)
    const tag = player ? 'member' + menu.length : key
    menu.push({ tag, name: labels[key], count: list.length, player })
    if (key === 'all') continue
    for (const n of list) {
      if (!tags.has(n)) tags.set(n, [])
      tags.get(n).push(tag)
    }
  }
  const motions = collectionMotions(d, frames)
  const captions = parkTimeline(d)
  const stats = collectionStats(d, frames)
  const indexOf = new Map(frames.map((frame, i) => [frame, i]))
  let version = -1
  return frames.map((frame, index) => {
    const { known, kind, board, counts, items } = frame
    const source = motions.source(frame)
    const choices = motions.choices(frame)
    const zone = items.find((i) => i.zoneMark)?.zoneMark ?? items.find((i) => i.lastBall)?.lastBall ?? items.find((i) => i.zoneCall)?.zoneCall.zone
    let lines, corrected
    if (items.some((i) => i.automatic || i.revision)) {
      version = index
      lines = stats.at(index)
      if (stats.canCorrect) {
        const latest = stats.at(index, true)
        if (latest.amendedAt != null) corrected = { ...latest, changed: stamp(latest.amendedAt) }
      }
    }
    const half = board.side === 'away' ? '초' : board.side === 'home' ? '말' : ''
    return {
      time: stamp(known),
      known,
      revision: items[0].revisionIndex,
      tags: tags.get(index),
      ...(zone ? { zone, zoneLabel: zoneCaption(zone) } : {}),
      bannerPitch: items.find((i) => i.banner)?.evidenceId,
      previewPitch: items.find((i) => i.preview)?.evidenceId,
      drivePitch: items.find((i) => i.rbiCandidate)?.evidenceId,
      hitPitch: items.find((i) => i.hitCandidate)?.evidenceId,
      gapPitch: items.find((i) => i.gapTurn)?.evidenceId,
      departure: items.find((i) => i.departure)?.evidenceId,
      baseMove: items.find((i) => i.baseMove)?.baseMove.route.replayId,
      baseSignal: items.find((i) => i.action?.kind === 'baseSignal')?.action.id,
      freeBase: items.find((i) => i.freeBase)?.evidenceId,
      turnReview: items.find((i) => i.turnReview)?.evidenceId,
      finishId: items.find((i) => i.finishId)?.finishId,
      batterNumberPitch: items.find((i) => i.jersey?.role === 'batter')?.evidenceId,
      ...(items.some((i) => i.countEvidence)
        ? {
            countPitch:
              items.find((i) => i.countEvidence?.foul)?.evidenceId ??
              items.find((i) => i.countEvidence)?.evidenceId
          }
        : {}),
      ...(source !== frame
        ? { evidence: indexOf.get(source) }
        : { clip: projectedClip(frame, motions, captions) }),
      ...(choices.length > 1
        ? { choices: choices.map((c) => [c.id, indexOf.get(c.source), stamp(c.ms) + ' · ' + c.label]) }
        : {}),
      version,
      lines,
      corrected,
      board: board.score?.join(' – ') ?? '–  –  –',
      inning: board.inning ? board.inning + '회' + half : (states[kind] ?? '점수 미확인'),
      bases: board.bases,
      title: items.map((e) => e.text).join(' · '),
      note: [
        board.counts && 'B·S·O ' + board.counts.join(' · '),
        ...playerLabels(board),
        occupied(board.bases)
      ]
        .filter(Boolean)
        .join('  /  '),
      seen:
        '투구 ' +
        counts.pitches +
        ' · 스윙 ' +
        counts.swings +
        (counts.bunts ? ' · 번트 자세 ' + counts.bunts : '') +
        ' · 공 경로 ' +
        counts.ball +
        '  /  직접 기록 ' +
        counts.checked +
        ' · 잠정 ' +
        counts.auto
    }
  })
}

// Self-contained code for the downloaded document. This function has no
// external bindings. All user text remains in inert DOM text nodes.
function playReport(seek, parse, chart) {
  const byId = (id) => document.getElementById(id)
  const all = JSON.parse(byId('steps').content.textContent)
  for (const f of all)
    if (f.evidence != null && all[f.evidence]?.clip) f.clip = { ...all[f.evidence].clip, replay: true }
  let frames = all
  if (!frames.length) return
  const cursor = byId('cursor')
  const play = byId('play')
  let index = 0,
    interval,
    animation
  const park = byId('ground')
  function players() {
    const list = byId('players')
    if (!list) return
    const frame = all[frames[index].version]
    const corrected = byId('corrected')?.checked && frame?.corrected
    const stats = corrected || frame?.lines
    list.replaceChildren()
    byId('roster').hidden = !stats
    if (!stats) return
    byId('basis').textContent =
      (corrected ? '후속 기록 반영 · ' + stats.changed : '당시 확인 기준') +
      ' · 직접 ' +
      stats.checked +
      '타석 · 자막 잠정 ' +
      stats.auto +
      '타석'
    for (const row of stats.rows) {
      const tr = list.insertRow()
      for (const value of row) tr.insertCell().textContent = value
    }
  }
  function cancelClip() {
    if (animation != null) cancelAnimationFrame(animation)
    animation = null
    if (park) byId('replayClip').textContent = '장면 재생'
  }
  function position(clip, t) {
    const reading = clip?.captions?.findLast((row) => row[0] <= t)
    const text = reading?.[1] ? '영상 전광판 · ' + reading[1] : ''
    const board = byId('clipBoard')
    if (board.textContent !== text) {
      board.textContent = text
      board.hidden = !text
      for (let i = 1; i <= 3; i++)
        byId('runnerLight' + i).setAttribute('display', reading?.[2] & (1 << (i - 1)) ? 'inline' : 'none')
    }
    const layer = byId('markers')
    layer.replaceChildren()
    if (!clip) {
      byId('clipTime').textContent = '새로 확인한 경로 없음'
      return
    }
    const ms = clip.start + Math.round(t)
    byId('clipTime').textContent =
      (clip.baseSignal
        ? '1루심 후보 · 위치 고정 · '
        : clip.finish
          ? '마무리 자세 · '
          : clip.returnFlight
            ? '홈 송구 후보 · '
            : clip.replay
              ? clip.field
                ? '근거 장면 · '
                : '근거 투구 · '
              : '') +
      [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
        .map((n) => String(n).padStart(2, '0'))
        .join(':') +
      '.' +
      String(ms % 1000).padStart(3, '0')
    function shape(tag, attrs) {
      const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
      layer.append(el)
      return el
    }
    const scale = clip.close ? 0.6 : 1
    const segment = clip.bat?.findLast((q) => q[0] <= t)
    if (segment && t - segment[0] < 34) {
      const [, x1, y1, x2, y2] = segment
      shape('line', {
        x1,
        y1,
        x2,
        y2,
        stroke: '#ffac72',
        'stroke-width': 3.4 * scale,
        'stroke-linecap': 'round',
        'data-role': 'bat'
      })
    }
    for (const [role, path, gap, hold] of clip.paths) {
      const ball = role === 'ball'
      const end = path.findLastIndex((p) => p[0] <= t)
      if (end < 0 || t - path[end][0] >= (hold ?? (ball ? 400 : 450))) continue
      const side = path[end][0] === t || path[end][3] === path[end + 1]?.[3] ? path[end][3] : null
      const tint =
        side === 'attack'
          ? '#ffa085'
          : side === 'defense'
            ? '#69ffcf'
            : ball
              ? '#ffe75c'
              : role === 'runner'
                ? '#ffa085'
                : role === 'umpire' || role === 'baseUmpire'
                  ? '#f1f5ff'
                  : role === 'catcher'
                    ? '#d3abff'
                    : role === 'moving' || role === 'batter'
                      ? '#88daff'
                      : '#9cf5d5'
      let first = end
      const gapLimit = gap || 200
      while (first > 0 && path[first][0] - path[first - 1][0] <= gapLimit && t - path[first - 1][0] <= 850)
        first--
      const tail = path.slice(first, end + 1).map((p) => p.slice(1, 3))
      const a = path[end],
        b = path[end + 1]
      if (gap && b && b[0] - a[0] > gapLimit && t - a[0] >= 33) continue
      if (b && b[0] - a[0] <= gapLimit && t > a[0]) {
        const k = (t - a[0]) / (b[0] - a[0])
        tail.push([a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k])
      }
      const [cx, cy] = tail.at(-1)
      if (role === 'baseUmpire' && a[5]) {
        for (const i of [0, 2]) {
          const x = a[5][i],
            y = a[5][i + 1]
          shape('line', {
            x1: cx,
            y1: cy,
            x2: cx + (i ? 1 : -1) * (3 + 0.27 * x) * scale,
            y2: cy + (6 - y * 0.31) * scale,
            stroke: tint,
            'stroke-width': 3.5 * scale,
            'stroke-linecap': 'round',
            'data-role': 'arm'
          })
        }
      }
      if (tail.length > 1)
        shape('polyline', { points: tail.join(' '), fill: 'none', stroke: tint, 'stroke-width': 2.8 * scale })
      shape('circle', {
        cx,
        cy,
        r: (ball ? 4.7 : 5.5) * scale,
        fill: tint,
        stroke: '#10302b',
        'stroke-width': 1.4 * scale,
        'data-role': role,
        ...(side ? { 'data-side': side } : {})
      })
      if (a[4] && (t === a[0] || (b?.[4] === a[4] && t - a[0] <= 130)))
        shape('text', {
          x: cx,
          y: cy - 9 * scale,
          fill: '#ffffff',
          'text-anchor': 'middle',
          'font-size': 13 * scale,
          'font-weight': 700,
          'paint-order': 'stroke',
          stroke: '#09332d',
          'stroke-width': 3 * scale
        }).textContent = '#' + a[4]
    }
  }
  function showClip(clip, playNow = false) {
    if (!park) return
    cancelClip()
    park.setAttribute('viewBox', clip?.close ? '88 135 220 150' : '0 0 440 300')
    const button = byId('replayClip')
    button.disabled = !clip?.duration
    if (!playNow || !clip?.duration || !window.requestAnimationFrame)
      return position(clip, clip?.batAt ?? clip?.numberAt ?? clip?.duration)
    const began = performance.now()
    const duration = Math.min(
      interval ? Number(byId('speed').value) * 0.87 : 4000,
      Math.max(600, clip.duration * 1.4)
    )
    function animate() {
      const phase = Math.min(1, (performance.now() - began) / duration)
      position(clip, phase * clip.duration)
      if (phase < 1) animation = requestAnimationFrame(animate)
      else cancelClip()
    }
    button.textContent = '장면 정지'
    animate()
  }
  function pause() {
    clearInterval(interval)
    interval = null
    cancelClip()
    play.textContent = '순서대로 재생'
  }
  let selectedClip
  function draw(n, pitch) {
    if (byId('seekStatus')) byId('seekStatus').textContent = ''
    index = Math.min(frames.length - 1, Math.max(n, 0))
    const frame = frames[index]
    players()
    selectedClip = frame.clip
    if (byId('currentZone')) chart(byId('currentZone'), frame.zone && [frame.zone], frame.zoneLabel)
    const source = byId('clipSource')
    if (source) {
      const choices = (frame.choices ?? []).filter((c) => all[c[1]]?.clip)
      source.hidden = choices.length < 2
      source.replaceChildren()
      for (const [id, , text] of choices) {
        const option = document.createElement('option')
        option.value = String(id)
        option.textContent = text
        source.append(option)
      }
      if (choices.length) {
        if (pitch == null && ['zones', 'lastBalls'].includes(scope?.value)) pitch = frame.zone?.pitchId
        if (pitch == null && scope?.value === 'banners') pitch = frame.bannerPitch
        if (pitch == null && scope?.value === 'previews') pitch = frame.previewPitch
        if (pitch == null && scope?.value === 'drives') pitch = frame.drivePitch
        if (pitch == null && scope?.value === 'hits') pitch = frame.hitPitch
        if (pitch == null && scope?.value === 'gapTurns') pitch = frame.gapPitch
        if (pitch == null && scope?.value === 'departures') pitch = frame.departure
        if (pitch == null && scope?.value === 'baseMoves') pitch = frame.baseMove
        if (pitch == null && scope?.value === 'baseSignals') pitch = frame.baseSignal
        if (pitch == null && scope?.value === 'freeBases') pitch = frame.freeBase
        if (pitch == null && scope?.value === 'turnReviews') pitch = frame.turnReview
        if (pitch == null && scope?.value === 'finishes') pitch = frame.finishId
        if (pitch == null && scope?.value === 'batterJerseys') pitch = frame.batterNumberPitch
        if (pitch == null && (scope?.value === 'fouls' || scope?.value === 'countLinks'))
          pitch = frame.countPitch
        const chosen = choices.find((c) => c[0] === pitch) ?? choices[0]
        source.value = String(chosen[0])
        const target = all[chosen[1]]
        selectedClip = target === frame ? frame.clip : { ...target.clip, replay: true }
      }
      source.onchange = () => {
        pause()
        draw(index, Number(source.value))
      }
    }
    showClip(
      selectedClip,
      Boolean(
        interval &&
        index < frames.length - 1 &&
        !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      )
    )
    cursor.value = index
    cursor.setAttribute('aria-valuetext', frame.time + ' ' + frame.title)
    byId('position').textContent = index + 1 + ' / ' + frames.length
    for (const id of ['time', 'board', 'inning', 'title', 'note', 'seen']) byId(id).textContent = frame[id]
    byId('first').disabled = byId('prev').disabled = !index
    byId('next').disabled = index === frames.length - 1
    byId('bags').hidden = frame.bases == null
    for (const [i, el] of [...byId('bags').children].entries())
      el.classList.toggle('on', Boolean(frame.bases & (1 << i)))
    const list = byId('trail')
    list.replaceChildren()
    for (let i = Math.max(0, index - 4); i <= index; i++) {
      const button = document.createElement('button')
      const time = document.createElement('time')
      time.textContent = frames[i].time
      button.append(time, frames[i].title)
      button.setAttribute('aria-current', String(i === index))
      button.onclick = () => move(i)
      list.append(button)
    }
  }
  function move(n, pitch) {
    pause()
    draw(n, pitch)
  }
  function start() {
    if (interval) return pause()
    if (index === frames.length - 1) draw(0)
    play.textContent = '재생 정지'
    interval = setInterval(
      () => {
        draw(index + 1)
        if (index === frames.length - 1) pause()
      },
      Number(byId('speed').value)
    )
  }
  const scope = byId('scope'),
    halves = byId('half')
  const newMovement = (frame) => frame.clip && !frame.clip.replay
  function filter() {
    pause()
    const current = all.indexOf(frames[index])
    const key = scope?.value ?? 'all'
    let target = 0
    frames =
      key === 'all'
        ? all
        : all.filter((f, i) => {
            if (!f.tags?.includes(key)) return false
            if (i < current) target++
            return true
          })
    if (!frames.length) frames = all
    if (scope) byId('backAll').hidden = key === 'all'
    cursor.max = frames.length - 1
    cursor.disabled = play.disabled = frames.length < 2
    if (park) byId('nextClip').disabled = !frames.some(newMovement)
    halves.length = 1
    const added = new Set()
    for (const [i, f] of frames.entries()) {
      if (!/^\d+회[초말]$/.test(f.inning) || added.has(f.inning)) continue
      added.add(f.inning)
      const option = document.createElement('option')
      option.value = i
      option.textContent = f.inning + ' · ' + f.time
      halves.append(option)
    }
    halves.hidden = !added.size
    draw(
      key === 'all'
        ? current
        : scope?.selectedOptions[0]?.hasAttribute('data-player')
          ? 0
          : Math.min(target, frames.length - 1)
    )
  }
  halves.onchange = () => {
    if (halves.value !== '') move(Number(halves.value))
    halves.value = ''
  }
  if (scope) {
    const at = byId('at')
    const go = () => {
      pause()
      const error = seek(at.value, frames, Number(at.dataset.end), parse, (i) => {
        if (byId('corrected')) byId('corrected').checked = false
        draw(i)
      })
      byId('seekStatus').textContent = error
        ? error + ' 이동하지 않았습니다.'
        : '요청한 시각까지의 마지막 단계 · ' + frames[index].time
    }
    byId('go').onclick = go
    at.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault()
        go()
      }
    }
    scope.onchange = filter
    document.addEventListener('click', (event) => {
      const target = event.target.closest?.('button[data-evidence]')?.dataset
      const time = target?.evidence
      if (!time) return
      const selected =
        target.revision == null && target.pitch != null
          ? all.findIndex((f) => f.time === time && f.turnReview === Number(target.pitch))
          : -1
      const at =
        selected >= 0
          ? selected
          : all.findIndex(
              (f) => f.time === time && (target.revision == null || f.revision === Number(target.revision))
            )
      if (at < 0) return
      scope.value = 'all'
      filter()
      move(at, Number(target.pitch))
      byId('simulator').scrollIntoView?.({ block: 'start' })
      cursor.focus()
    })
    byId('backAll').onclick = () => {
      scope.value = 'all'
      filter()
    }
  }
  cursor.oninput = () => move(Number(cursor.value))
  byId('prev').onclick = () => move(index - 1)
  byId('next').onclick = () => move(index + 1)
  byId('first').onclick = () => move(0)
  if (byId('corrected')) byId('corrected').onchange = players
  if (park) {
    byId('replayClip').onclick = () => {
      const playing = animation != null
      pause()
      if (!playing) showClip(selectedClip, true)
    }
    const jump = byId('nextClip')
    jump.onclick = () => {
      const at = frames.findIndex((f, i) => i > index && newMovement(f))
      move(at < 0 ? frames.findIndex(newMovement) : at)
      showClip(selectedClip, true)
    }
  }
  byId('speed').onchange = () => {
    if (interval) {
      pause()
      start()
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
  })
  play.onclick = start
  filter()
}

const styles = `
:root{color:#18352d;background:#f5f6ef;font:15px/1.6 system-ui,"Apple SD Gothic Neo",sans-serif;font-variant-numeric:tabular-nums}
*{box-sizing:border-box}[hidden]{display:none!important}body{max-width:1070px;margin:auto;padding:30px 20px 70px;word-break:keep-all;overflow-wrap:anywhere}
header,article,#trail,.tableWrap{border:1px solid #d4dfd5;border-radius:14px;background:#fff}
header{padding:24px;border-top:5px solid #0d7959}
.closingEvidence { margin:12px 0;padding:12px 14px;border-radius:12px;background:#eff9f4;color:#113f34;border:1px solid #bdd9ce }
.closingEvidence p { font-size:14px;margin:6px 0 10px;line-height:1.6 }
.closingEvidence div { display:flex;gap:5px;flex-wrap:wrap }
.closingEvidence button { font-size:13px;background:white;border:1px solid #85b4a4;border-radius:7px;color:#114a39;cursor:pointer;padding:7px }
.closingEvidence button:hover,.closingEvidence button:focus-visible { color:#fff;background:#144f40 }
.closingEvidence.orderGap { background:#fffaee; border-color:#dbc899; color:#664417 }
h1,h2,h3,p{margin:0}h1{line-height:1.25;letter-spacing:-.035em;font-size:clamp(22px,4vw,38px);margin:10px 0}
h2,h3{margin:25px 0 8px;font-size:18px}h2{font-size:22px}small,.hint{color:#4e695e;font-size:13px}.hint{margin:10px 0}
header b,.scoreline{color:#07654a;font-weight:700}.scoreline{margin-top:22px}
.pitchZone:not([hidden]){display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-block:12px;font-size:14px}.pitchZone small{color:#486a62;font-size:12px}
#screen{display:grid;grid-template-columns:1fr 1fr;gap:12px}article,#trail{min-width:0;padding:17px}
#park{border-radius:14px;background:#082d2d;color:white;padding:13px 16px;min-width:0}
#park .top{display:flex;align-items:center;justify-content:space-between;color:#b9e9d9;font-size:13px;gap:8px;flex-wrap:wrap}
#clipSource{width:100%;max-width:100%;margin-top:7px;color:#07322a;font-size:13px}
#park button{background:#c6f4df;color:#09362e;padding:4px 10px}
#park+#trail{grid-column:1/-1}
#clipBoard{background:#103e3e;text-align:center;padding:6px;color:#ddfff5;font-size:13px;font-weight:650;font-variant-numeric:tabular-nums}
#park svg{display:block;width:100%;max-height:280px;margin:auto}
#legend{font-size:12px}
#roster{margin-top:12px}#basis{color:#136549;font-size:14px;margin:7px 0}
#roster label{margin-left:18px;font-size:14px}#roster td:last-child{white-space:normal;min-width:175px}
article{background:#0a3832;color:#fff;border:0}article .top{display:flex;justify-content:space-between;color:#9ae6c5;gap:10px;flex-wrap:wrap}
#situation{display:grid;align-items:center;gap:8px;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);text-align:center;font-size:17px;font-weight:700;margin:15px 0}
#board{font-size:28px;color:#ffdc7b}#bags{display:flex;gap:7px;justify-content:center;padding:8px}
#bags i{width:12px;height:12px;transform:rotate(45deg);background:#60877a}#bags i:first-child{order:3}#bags i:nth-child(2){order:2;translate:0 -11px}#bags .on{background:#ffde68}
#note,#seen{color:#c0e4d6;font-size:13px;white-space:pre-line}#title{font-size:17px;font-weight:700;margin:10px 0}
#trail{display:grid;align-content:end;gap:4px}#trail button{display:flex;gap:12px;font-weight:500;text-align:left;background:transparent;border:0;font-size:13px}
#trail button[aria-current=true]{background:#e6f5ea;color:#065041;font-weight:700}time{white-space:nowrap}
#navigation{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 16px}#controls{display:flex;align-items:center;gap:7px;flex-wrap:wrap}button,select{font:inherit;font-weight:600;color:inherit;background:white;border:1px solid #cbdbd3;padding:7px 12px;border-radius:8px;font-size:14px;cursor:pointer}
button:disabled{opacity:.44;cursor:default}button:not(:disabled):hover{filter:brightness(.94)}
#at {width:10em;font:inherit;font-size:14px;font-variant-numeric:tabular-nums;border:1px solid #cbdbd3;padding:7px 10px;border-radius:8px}
#play{background:#086749;color:white}#cursor{margin:15px 0;accent-color:#07654a;width:100%}#position{margin-left:auto}
.tableWrap{overflow:auto;max-height:420px}table{border-collapse:collapse;text-align:right;white-space:nowrap;width:100%;font-size:14px}
.highlightCards { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 286px),1fr)); gap: 12px; margin: 10px 0 22px }
.highlightCards section { border-radius: 12px; background: #f3f8f4; border: 1px solid #d6e1da; overflow-wrap: anywhere }
.highlightCards h4 { font-size: 15px; margin: 0; padding: 10px 14px; color: #0b6449 }
.highlightCards section > div { border-top: 1px solid #d6e1da; padding: 10px 14px; color: #344c44; font-size: 14px; line-height: 1.65 }
.highlightCards strong { color: #132f27; font-size: 15px }
.highlightCards small { margin-left: 8px; color: #84561a; font-weight: 500 }
.highlightCards span { display: inline-flex; flex-wrap: wrap; gap: 3px; margin: 4px 9px 0 0 }
.highlightCards button { padding: 4px 6px; color: #0b6449; font-size: 13px; white-space: normal; background: #fff; border: 1px solid #ccdcd0; border-radius: 6px; cursor: pointer }
.highlightCards button + button { font-variant-numeric: tabular-nums; font-size: 12px; color: #435951 }
.highlightCards button:hover { background: #ddf1e3 }
.videoBox { margin: 12px 0; padding: 10px 12px; border: 1px solid #c6ded6; background: #f6fbf8; border-radius: 12px }
.videoBox summary { color: #144f40; cursor: pointer; font-weight: 700 }
.videoBox summary small { display: block; color: #46645a; line-height: 1.65; font-weight: 500; margin: 4px 0 0 17px }
.videoBox .tableWrap { background: white }
.videoBox button { color: #0c503d; font-size: 12px; padding: 4px 7px; margin: 1px; background: #fff; border: 2px solid #81bba7; border-radius: 7px; white-space: normal }
.videoBox [data-source=motion], .videoBox [data-source=check], .videoBox [data-source=run], .videoBox [data-source=drive] { background:#fff7e7; color:#734501; border: 1.5px dashed #a5751b }
.videoBox [data-source=unknown] { color: #65736e; font-size: 12px }
.videoBox button[data-source=unknown] { color: #354964; background: #eff4fc; border: 1px solid #99b1d1 }
.videoBox button:hover, .videoBox button:focus-visible { color: #fff; background: #144f40; border-color: #144f40 }
.videoOutcomes { display: flex; align-items: center; flex-wrap: wrap; min-width: 190px; max-width: 360px; gap: 3px }

.plateLedger { margin: 13px 0; font-size: 14px; overflow-wrap: anywhere }
.plateLedger summary { padding: 9px; font-weight: 650; color: #0b6449; cursor: pointer }
.plateLedger small { font-size: 13px; color: #516b63; font-weight: 500 }
.plateLedger details { border-bottom: 1px solid #d6e1da }
.plateLedger details[open] { background: #f3f8f4; border-radius: 10px }
.plateLedger details > div { border-top: 1px solid #d6e1da; padding: 9px 12px }
.plateLedger details > div > span, .plateLedger p { display: flex; align-items: center; flex-wrap: wrap; gap: 5px 9px; padding: 3px 0 }
.plateLedger button { color: #0b6449; padding: 3px 6px; font-size: 13px; white-space: normal }
.plateLedger .swingStep { background: #ffeaae; color: #543708; border-color: #dfc994 }
.plateLedger .exitStep { background: #ffe9df; color: #8a3212; border-color: #e9b099 }
.plateLedger .countLink { background: #e4effc; color: #184a72; border-color: #b2d0eb }
.plateLedger [data-basis=estimate], .plateLedger [data-basis=summary] { color: #84561a }
.videoBasis{display:block;width:24em;text-align:left;white-space:normal;line-height:1.45}
th,td{padding:8px 12px;border-bottom:1px solid #e5ece6}th{position:sticky;top:0;color:#315c4d;background:#edf3ee}tr>:first-child{text-align:left}
@media(max-width:760px){body{padding:12px}#screen{grid-template-columns:minmax(0,1fr)}#trail{padding:8px}button,select{font-size:13px;padding:6px 8px}}
@media print{#simulator{display:none}body{max-width:none;padding:0;background:white}header,.tableWrap{border:0;max-height:none;overflow:visible}h3{break-after:avoid}tr{break-inside:avoid}th,td{white-space:normal;font-size:10px;padding:3px}th{position:static}}
`

export function reportPage(d) {
  const doc = document.implementation.createHTMLDocument('야구 경기 리포트 · Mighty Sports')
  doc.documentElement.lang = 'ko'
  function append(parent, tag, text, attrs = {}) {
    const el = doc.createElement(tag)
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
    if (text != null) el.textContent = text
    parent.append(el)
    return el
  }
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
  doc.head.prepend(append(doc.head, 'meta', null, { charset: 'utf-8' }))
  append(doc.head, 'meta', null, { name: 'viewport', content: 'width=device-width,initial-scale=1' })
  append(doc.head, 'meta', null, {
    'http-equiv': 'Content-Security-Policy',
    content:
      "default-src 'none'; style-src 'nonce-" +
      nonce +
      "'; script-src 'nonce-" +
      nonce +
      "'; base-uri 'none'; form-action 'none'"
  })
  append(doc.head, 'style', styles, { nonce })
  const ref = d.game,
    teams = ref ?? d.teams
  const score = ref?.score ?? finalState(d).score ?? ['–', '–']
  const header = append(doc.body, 'header')
  const origin = ref
    ? '참고 경기 · ' + [ref.date, ref.series].filter(Boolean).join(' · ')
    : (sampleNames[d.sourceType] ??
      (d.example ? '연습 자료' : d.sourceType === 'screen' ? '화면 입력' : '녹화 파일'))
  append(header, 'small', 'Mighty Sports   /   경기 리포트   /   ' + origin)
  append(header, 'h1', teams.away + '  ' + score.join(' – ') + '  ' + teams.home)
  append(header, 'b', ref ? (ref.winner ? ref.winner + ' 승리 · 참고 기록' : '참고 기록') : outcomeText(d))
  if (!ref)
    append(header, 'p', '동작과 결과 자막에서 추정한 값은 잠정 기록입니다. 미확인 항목은 –로 표시합니다.', {
      class: 'hint'
    })
  const menu = []
  const all = steps(d, menu)
  if (all.length) {
    const sim = append(doc.body, 'section', null, { id: 'simulator' })
    append(sim, 'h2', ref ? '타석 순서 재생' : '수집 시점 재생')
    append(
      sim,
      'p',
      ref
        ? '참고 기록의 플레이 순서입니다. 영상 시각은 포함하지 않습니다.'
        : '단계별로 이때까지 확인된 근거를 봅니다. 현재의 오탐·보류 설정을 적용합니다. 영상과 음성은 포함되지 않습니다.',
      { class: 'hint' }
    )
    const navigation = append(sim, 'div', null, { id: 'navigation' })
    if (!ref) {
      const choice = append(navigation, 'select', null, { id: 'scope', 'aria-label': '재생할 장면' })
      for (const { tag, name, count, player } of menu) {
        append(choice, 'option', name + ' ' + count, { value: tag, ...(player ? { 'data-player': '' } : {}) })
      }
      append(navigation, 'button', '전체에서 보기', { id: 'backAll', hidden: '' })
    }
    const halves = append(navigation, 'select', null, { id: 'half', 'aria-label': '이닝 이동' })
    append(halves, 'option', '이닝 이동', { value: '' })
    if (!ref) {
      append(navigation, 'input', null, {
        id: 'at',
        type: 'text',
        placeholder: '시:분:초 또는 초',
        maxlength: '20',
        'aria-label': '수집 시각',
        'aria-describedby': 'seekStatus',
        'data-end': Math.max(d.sourceMs ?? 0, all.at(-1).known)
      })
      append(navigation, 'button', '시각 이동', {
        id: 'go',
        title: '입력한 시각까지 확인한 마지막 단계로 이동'
      })
      append(sim, 'span', null, { id: 'seekStatus', role: 'status', class: 'hint' })
    }
    const grid = append(sim, 'div', null, { id: 'screen' })
    const card = append(grid, 'article')
    const top = append(card, 'div', null, { class: 'top' })
    append(top, 'time', null, { id: 'time' })
    append(top, 'b', null, { id: 'inning' })
    const current = append(card, 'div', null, { id: 'situation' })
    append(current, 'span', teams.away)
    append(current, 'b', null, { id: 'board' })
    append(current, 'span', teams.home)
    const bags = append(card, 'div', null, { id: 'bags', 'aria-hidden': 'true' })
    for (let i = 0; i < 3; i++) append(bags, 'i')
    for (const id of ['note', 'title', 'seen']) append(card, 'p', null, { id })
    if (all.some((f) => f.zone))
      append(card, 'div', null, { id: 'currentZone', class: 'pitchZone', hidden: '' })
    const projected = all.some((frame) => frame.clip)
    if (projected) parkDiagram(grid, append)
    append(grid, 'div', null, { id: 'trail' })
    append(sim, 'input', null, {
      id: 'cursor',
      type: 'range',
      min: '0',
      value: '0',
      'aria-label': '기록 순서'
    })
    const controls = append(sim, 'div', null, { id: 'controls' })
    for (const [id, text] of [
      ['first', '처음'],
      ['prev', '이전'],
      ['play', '순서대로 재생'],
      ['next', '다음']
    ])
      append(controls, 'button', text, { id })
    if (projected) append(controls, 'button', '다음 동작', { id: 'nextClip' })
    const speed = append(controls, 'select', null, { id: 'speed', 'aria-label': '재생 간격' })
    for (const n of [1800, 800, 350]) append(speed, 'option', n / 1000 + '초씩', { value: n })
    append(controls, 'small', null, { id: 'position' })
    if (all.some((f) => f.lines)) {
      const roster = append(sim, 'section', null, { id: 'roster', hidden: '' })
      append(roster, 'b', '이 시점의 선수 성적')
      if (all.some((f) => f.corrected)) {
        const label = append(roster, 'label')
        append(label, 'input', null, { id: 'corrected', type: 'checkbox' })
        append(label, 'span', '이때까지 확인한 타석에 정정 반영')
      }
      append(roster, 'p', null, { id: 'basis' })
      const wrap = append(roster, 'div', null, { class: 'tableWrap' })
      const table = append(wrap, 'table', null, { 'aria-label': '이 시점의 선수 성적' })
      const row = table.createTHead().insertRow()
      for (const h of ['팀', '역할', '선수', '누적 기록']) append(row, 'th', h)
      const body = table.createTBody()
      body.id = 'players'
    }
    const source = append(doc.body, 'template', null, { id: 'steps' })
    source.content.append(doc.createTextNode(JSON.stringify(all)))
    append(
      doc.body,
      'script',
      '(' +
        playReport.toString() +
        ')(' +
        seekCollection.toString() +
        ',' +
        parseTime.toString() +
        ',' +
        drawZone.toString() +
        ')',
      { nonce }
    )
  }
  const sheet = append(doc.body, 'main')
  showReport(d, null, sheet)
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}
