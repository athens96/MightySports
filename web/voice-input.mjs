import { RATE } from './voice-pcm.mjs'

// A capture has a single owner. No permission prompts, recording, model
// downloads or connections to speakers are made by this module on page load.
export const audioTrack = (stream) => stream?.getAudioTracks?.().find((track) => track.readyState !== 'ended')

// User opts in before the display picker. Exclude system audio even when the
// user chooses an entire monitor instead of the requested browser tab.
export function shareSound(enabled) {
  return enabled ? { audio: true, systemAudio: 'exclude', windowAudio: 'exclude' } : { audio: false }
}

export function audioInput(win, source, receive) {
  const live = Boolean(source.stream)
  const worker = new win.Worker('/speech/voice-worker.mjs', { type: 'module', name: 'Mighty Sports · 방송 자막' })
  let disposed = false,
    loaded = false,
    connected = !live,
    ready = false,
    paused = false,
    stopping = false
  let tap, context, input, track, anchor, timer
  let latest = -Infinity,
    after = 0,
    awaiting = 0,
    skipped = false,
    pending = [],
    inGap = true
  const post = (data, transfer = []) => worker.postMessage(data, transfer)

  function disconnect() {
    track?.removeEventListener('ended', finish)
    track?.removeEventListener('mute', boundary)
    track?.removeEventListener('unmute', reanchor)
    if (tap) {
      tap.port.onmessage = null
      tap.port.close()
      tap.disconnect()
    }
    input?.disconnect()
    if (context) context.close().catch(() => {})
    tap = input = context = null
  }

  function dispose() {
    if (disposed) return
    disposed = true
    win.clearTimeout(timer)
    disconnect()
    worker.terminate()
    pending = []
  }

  function fail(message) {
    if (disposed) return
    dispose()
    receive({ type: 'error', message })
  }

  function pump() {
    if (!ready || disposed) return
    // Video may arrive several hundred ms behind the audio thread. Apply the
    // scene mask at the sound packet's time instead of at the UI playhead.
    const edge = source.through?.() ?? Infinity
    while (pending.length && awaiting < 6) {
      const { samples, time } = pending[0]
      const end = samples && time + samples.length / RATE
      if (samples && end > edge && !stopping && !paused) break
      pending.shift()
      if (!samples || source.exclude?.(time, end)) {
        if (!inGap) post({ type: 'break' })
        inGap = true
        continue
      }
      inGap = false
      post({ type: 'pcm', samples, time }, [samples.buffer])
      awaiting++
    }
    if (stopping && pending.length === 0) {
      ready = false
      post({ type: 'end' })
    }
  }

  function notifyReady() {
    if (disposed || ready || !loaded || (!connected && !stopping)) return
    if (!stopping) win.clearTimeout(timer)
    ready = true
    receive({ type: 'ready' })
    pump()
  }

  function boundary() {
    if (disposed || stopping) return
    if (!pending.length || pending.at(-1).samples) pending.push({ type: 'break' })
    pump()
  }

  function reanchor() {
    if (!context) return
    after = context.currentTime
    anchor = win.performance.now() / 1000 - source.origin - after
  }

  // Don't accumulate hours of unprocessed speech on a slow device.
  function chunk({ data }) {
    if (disposed || stopping || paused || track.muted || data.time < after) return
    const time = Math.max(0, data.time + anchor)
    if (time < latest) return
    latest = time
    pending.push({ samples: data.samples, time })
    if (pending.length > 50) {
      pending.shift()
      if (!skipped) receive({ type: 'overrun' })
      skipped = true
    } else if (pending.length < 10) skipped = false
    pump()
  }

  function finish() {
    if (disposed || stopping || !live) return
    stopping = true
    paused = false
    disconnect()
    win.clearTimeout(timer)
    timer = win.setTimeout(() => fail('자막 처리가 지연되어 확정된 문장까지만 보관했습니다.'), 15000)
    if (!ready) notifyReady()
    else pump()
  }

  function pause(value) {
    if (disposed || stopping || paused === value) return
    paused = value
    if (!live) return post({ type: 'pause', value })
    if (paused) boundary()
    else reanchor()
  }

  async function attach() {
    track = audioTrack(source.stream)
    if (!track)
      return fail('연결한 중계 창에 소리가 없습니다. 소리가 있는 탭을 다시 선택하고 브라우저에서 ‘탭 오디오 공유’를 켜세요.')
    track.addEventListener('ended', finish, { once: true })
    track.addEventListener('mute', boundary)
    track.addEventListener('unmute', reanchor)
    context = new win.AudioContext({ latencyHint: 'playback' })
    const ctx = context
    await Promise.all([ctx.resume(), ctx.audioWorklet.addModule('/speech/voice-tap.mjs')])
    if (disposed || stopping) return
    input = ctx.createMediaStreamSource(new win.MediaStream([track]))
    tap = new win.AudioWorkletNode(ctx, 'sports-commentary', { numberOfInputs: 1, numberOfOutputs: 0 })
    reanchor()
    tap.port.onmessage = chunk
    tap.onprocessorerror = () => fail('탭 소리 처리가 중단됐습니다. 중계 자막을 다시 시작하세요.')
    input.connect(tap)
    connected = true
    notifyReady()
  }

  worker.onerror = (e) => {
    e.preventDefault?.()
    fail('자막 모듈을 시작하지 못했습니다. Mighty Sports 서버와 자막 모델을 확인하세요.')
  }
  worker.onmessage = ({ data }) => {
    if (disposed) return
    if (data.type === 'error') return fail(data.message)
    if (data.type === 'ready') {
      loaded = true
      return notifyReady()
    }
    if (data.type === 'ack') {
      awaiting--
      pump()
      return
    }
    if (data.type === 'done') dispose()
    receive(data)
  }
  timer = win.setTimeout(() => fail('음성을 준비하지 못했습니다. 영상과 자막 모델을 확인하세요.'), 45000)
  try {
    const { language, hints = '', start, end, file, url } = source
    post({ type: live ? 'live' : 'file', language, hints, start, end, file, url })
    if (live)
      attach().catch(() => {
        if (!stopping) fail('탭 소리를 연결하지 못했습니다. ‘탭 오디오 공유’를 켠 탭에서 다시 시작하세요.')
      })
  } catch {
    dispose()
    throw Error('이 영상을 자막 분석에 연결할 수 없습니다.')
  }
  return { dispose, pause, finish, tick: pump }
}
