import { actorPath } from './pitcher-tail.mjs'
import { upper, indexReport } from './time-index.mjs'

// Step through actual samples. Plate roles and several actors can share a
// frame. An interpolated position, a held trail or a cut is never a sample.
export function sampleMoments(events, spans = [], focus) {
  const { blocked } = indexReport({ spans })
  const ball = new Map(),
    bat = new Map(),
    player = new Map(),
    jersey = new Map()
  function collect(map, track) {
    for (const p of track ?? []) {
      if (!map.has(p.ms)) map.set(p.ms, [])
      map.get(p.ms).push(p)
    }
  }
  for (const e of events) {
    if (blocked(e)) continue
    collect(ball, e.ball)
    collect(bat, e.bat)
    const path =
      e.pitcherTail && blocked({ startMs: e.endMs, endMs: e.pitcherTail.at(-1).ms }) ? e.player : actorPath(e)
    collect(player, path)
    if (focus && (focus.role === 'field' ? focus.actionId : focus.pitchId) === e.id) {
      const track = focus.role === 'batter' ? e.platePlayers?.batter : path
      collect(
        jersey,
        focus.points.filter(
          (p) => track?.some((a) => a.ms === p.ms) && !blocked({ startMs: p.ms, endMs: p.ms })
        )
      )
    }
    for (const path of Object.values(e.platePlayers ?? {})) collect(player, path)
  }
  const list = (m) => Array.from(m, ([ms, points]) => ({ ms, points })).sort((a, b) => a.ms - b.ms)
  return { ball: list(ball), bat: list(bat), player: list(player), jersey: list(jersey) }
}

export function atSample(samples, ms, kind) {
  const i = upper(samples, 'ms', ms)
  const current = samples[i - 1]?.ms === ms ? samples[i - 1] : null
  const prev = samples[i - (current ? 2 : 1)]?.ms
  const next = samples[i]?.ms
  const role = kind === 'ball' ? '공' : kind === 'bat' ? '배트' : kind === 'jersey' ? '등번호' : '선수'
  let reading = ''
  if (current) {
    const points = current.points
    const details =
      kind === 'bat'
        ? '관측 구간 (' +
          points[0].x +
          ', ' +
          points[0].y +
          ') → (' +
          points[0].x2 +
          ', ' +
          points[0].y2 +
          ') px'
        : points.length === 1
          ? '화면 좌표 (' + points[0].x + ', ' + points[0].y + ') px'
          : points.length + '개 위치'
    reading = role + ' 측정 ' + i + ' / ' + samples.length + ' · ' + details
  } else if (samples.length) {
    reading =
      role +
      ' · 이 시각에 새 측정점 없음' +
      (next === undefined ? '' : ' · 다음 측정까지 ' + (next - ms) + 'ms')
  }
  return { prev, next, reading }
}

// The source is a local object URL owned by the main player, or a bundled
// practice video. Never accept a path from imported analysis data. Use a
// separate, muted decoder so stepping cannot change the live input clock.
export function replayMedia(redraw, failed) {
  let video = null,
    target = 0,
    playing = false,
    playToken = 0
  function close() {
    const prior = video
    video = null
    playing = false
    playToken++
    if (!prior) return
    prior.onloadeddata = prior.onseeked = prior.onerror = prior.onended = null
    prior.pause()
    prior.removeAttribute('src')
    prior.load()
  }
  function fail(v) {
    if (!v || video !== v) return
    close()
    failed()
  }
  function seek(ms) {
    target = ms
    const v = video
    if (!v || v.readyState === 0) return
    try {
      v.currentTime = ms / 1000
    } catch {
      fail(v)
    }
  }
  function open(src, ms) {
    close()
    target = ms
    const v = document.createElement('video')
    video = v
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.onloadeddata = () => {
      if (video === v) seek(target)
    }
    v.onseeked = () => {
      if (video === v && !playing) redraw()
    }
    v.onerror = () => fail(v)
    v.src = src
  }
  return {
    open,
    close,
    seek,
    get active() {
      return !!video
    },
    get ended() {
      return !!video?.ended
    },
    time() {
      if (!video || video.seeking || video.readyState < 2) return null
      return Math.round(video.currentTime * 1000)
    },
    paint(ctx, ms) {
      const t = this.time()
      if (t == null || Math.abs(t - ms) > 20) return false
      try {
        ctx.drawImage(video, 0, 0, 960, 540)
        return true
      } catch {
        fail(video)
        return false
      }
    },
    start(ms, speed) {
      target = ms
      const v = video
      if (!v) return
      if (v.ended || Math.abs(v.currentTime * 1000 - ms) > 2) seek(ms)
      if (video !== v) return
      playing = true
      const token = ++playToken
      try {
        v.playbackRate = speed
        v.play().catch(() => {
          // A pause or a rate change can abort the older play promise.
          if (playing && playToken === token) fail(v)
        })
      } catch {
        fail(v)
      }
    },
    pause() {
      playToken++
      playing = false
      video?.pause()
    }
  }
}
