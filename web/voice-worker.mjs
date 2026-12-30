// File decoding, resampling and ASR never block a video frame or its vision worker.
import { loadEngine } from './voice-engine.mjs'
import { MonoPCM, packetRange, RATE } from './voice-pcm.mjs'

let engine,
  origin,
  cursor,
  paused = false,
  closed = false
const send = (data) => self.postMessage(data)
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function report(events) {
  for (const event of events) {
    const partial = event.type === 'partial'
    if (!partial && event.type !== 'commit') continue
    const words = partial ? [...event.open, ...event.tail] : event.words
    send({ type: event.type, words, origin, until: cursor })
  }
}

function finishSegment() {
  if (origin == null) return
  report(engine.finish())
  origin = cursor = null
}

function feed(samples, t, live) {
  if (origin == null || Math.abs(cursor - t) > 0.1) {
    finishSegment()
    engine.open(live)
    origin = cursor = t
  }
  cursor += samples.length / RATE
  report(engine.push(samples))
}

function finish() {
  if (closed) return
  closed = true
  finishSegment()
  engine?.free()
  send({ type: 'done' })
  self.close()
}

async function recording({ file, url, start, end, language, hints }) {
  const lib = await import('./mediabunny.mjs')
  let source
  if (file instanceof Blob) source = new lib.BlobSource(file)
  else {
    const movie = new URL(url, self.location.origin)
    if (
      movie.origin !== self.location.origin ||
      !(movie.pathname.endsWith('.mp4') || movie.pathname === '/api/review/video')
    )
      throw Error('이 기기의 녹화 영상 파일을 연결해 주세요.')
    source = new lib.UrlSource(movie, { maxCacheSize: 8 * 1024 ** 2, getRetryDelay: () => null })
  }
  const input = new lib.Input({
    source,
    formats: [lib.MP4, lib.QTFF, lib.WEBM, lib.MATROSKA, lib.MPEG_TS, lib.WAVE, lib.OGG]
  })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw Error('이 영상에는 소리가 없습니다. 해설이 포함된 녹화 파일을 선택하세요.')
    if (!(await track.canDecode()))
      throw Error('이 브라우저에서 해설 음성을 읽을 수 없습니다. AAC 또는 Opus 오디오를 사용해 주세요.')
    send({ type: 'loading' })
    engine = await loadEngine(language, hints)
    send({ type: 'ready' })
    const sink = new lib.AudioSampleSink(track)
    let pcm,
      expected = start,
      lastProgress = -Infinity
    for await (const chunk of sink.samples(start, end)) {
      try {
        const range = packetRange(chunk, Math.max(start, expected - 0.00001), end)
        if (!range) continue
        if (!pcm || pcm.rate !== chunk.sampleRate || Math.abs(range.time - expected) > 0.002) {
          pcm?.flush()
          const at = range.time
          pcm = new MonoPCM(chunk.sampleRate, (data, offset) => feed(data, at + offset, false), 8000)
        }
        const channels = []
        for (let i = 0; i < chunk.numberOfChannels; i++) {
          const data = new Float32Array(chunk.numberOfFrames)
          chunk.copyTo(data, { planeIndex: i, format: 'f32-planar' })
          channels.push(data)
        }
        pcm.add(channels, range.first, range.last)
        expected = range.end
      } finally {
        chunk.close()
      }
      if (expected - lastProgress >= 0.5) {
        send({ type: 'progress', at: expected })
        lastProgress = expected
        // Yield even when the demuxer has the whole file in its cache.
        await wait(0)
      }
      while (paused) await wait(80)
    }
    if (!pcm) throw Error('선택한 분석 구간에 오디오 표본이 없습니다.')
    pcm.flush()
    finish()
  } finally {
    input.dispose()
  }
}

self.onmessage = async ({ data }) => {
  if (closed) return
  try {
    if (data.type === 'file') await recording(data)
    else if (data.type === 'live') {
      engine = await loadEngine(data.language, data.hints)
      send({ type: 'ready' })
    } else if (data.type === 'pcm') {
      feed(data.samples, data.time, true)
      send({ type: 'ack' })
    } else if (data.type === 'break') {
      finishSegment()
      send({ type: 'break' })
    } else if (data.type === 'pause') paused = data.value
    else if (data.type === 'end') finish()
  } catch (error) {
    if (!closed)
      send({
        type: 'error',
        message: /[가-힣]/.test(error.message)
          ? error.message
          : '음성을 처리하지 못했습니다. 자막 모델 설치와 영상의 오디오 형식을 확인하세요.'
      })
    closed = true
    self.close()
  }
}
