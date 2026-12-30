import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { MonoPCM, packetRange } from '../web/voice-pcm.mjs'
import { audioInput, shareSound } from '../web/voice-input.mjs'
import {
  heardAt,
  lineBefore,
  mentions,
  readVoice,
  recentActions,
  searchVoice,
  speechParts,
  subtitles,
  voiceContext,
  voiceLines,
  voiceTime
} from '../web/voice-track.mjs'
import { voicePanel } from '../web/watch-voice.mjs'

const word = (text, start, end, join = false) => ({ text, start, end, join })
const words = [
  word('공을', 0, 0.28),
  word('잡', 0.35, 0.52),
  word('습니다.', 0.52, 0.87, true),
  word('빠른', 1, 1.36),
  word('패스입니다.', 1.42, 1.98)
]
const lines = voiceLines(words, 1, 3)
const track = { version: 1, language: 'ko', lines }
const blocked = (a, b) => a < 1.7 && b > 1.56
const play = (at, phase, scene = 2) => ({ at, phase, scene, period: 1 })

test('Korean joins, silence, sentence ends and media clock retain a prefix without spoilers', () => {
  assert.deepEqual(
    lines.map((l) => [l.start, l.end, l.text]),
    [
      [1, 1.87, '공을 잡습니다.'],
      [2, 2.98, '빠른 패스입니다.']
    ]
  )
  assert.equal(lineBefore(lines, 0.8), -1)
  assert.equal(lineBefore(lines, 2), 1)
  assert.equal(heardAt(lines, 1), null)
  assert.equal(heardAt(lines, 1.52).text, '공을 잡')
  assert.equal(heardAt(lines, 1.52).complete, false)
  assert.equal(heardAt(lines, 1.88).complete, true)
  assert.equal(heardAt(lines, 2.37).text, '빠른')
  assert.equal(heardAt(lines, 2.98).text, '빠른 패스입니다.')
  assert.equal(heardAt(lines, 4.8, true), null)
  assert.equal(heardAt(lines, 5.51), null)
  assert.deepEqual(readVoice(track), lines)
  const cut = voiceLines([word('Wide', 0, 1), word('open', 2, 3.4), word('later', 4, 6)], 9, 12.2)
  assert.deepEqual(
    cut.map((l) => [l.start, l.end, l.text]),
    [
      [9, 10, 'Wide'],
      [11, 12.2, 'open']
    ]
  )
  assert.equal(voiceTime(3664.2), '01:01:04')
})

test('a missing camera sample or ad removes a whole affected word and marks both cut edges', () => {
  const [l] = voiceLines(
    [word('공을', 0, 0.4), word('광', 0.5, 0.65), word('고', 0.65, 0.85, true), word('패스', 1, 1.3)],
    1,
    3
  )
  const parts = speechParts(l, blocked)
  assert.deepEqual(
    parts.map((p) => [p.start, p.end, p.text]),
    [
      [1, 1.4, '공을…'],
      [2, 2.3, '…패스']
    ]
  )
  assert.deepEqual(readVoice({ ...track, lines: parts }), parts)
  assert.equal(heardAt([l], 1.61, false, blocked), null)
  assert.equal(heardAt([l], 1.96, false, blocked), null)
  assert.equal(heardAt([l], 2.31, false, blocked).text, '…패스')
  assert.equal(speechParts(l, () => true).length, 0)
  assert.deepEqual(
    speechParts(l, null, 1.45).map((p) => p.text),
    ['공을…']
  )
  assert.deepEqual(searchVoice([l], 'soccer', '광고', Infinity, 40, blocked), [])
  assert.equal(searchVoice([l], 'soccer', '패스', Infinity, 40, blocked)[0].start, 2)
  assert.deepEqual(mentions('soccer', '오프사이드로 득점이…'), ['오프사이드'])
})

test('readVoice refuses malformed clocks, future lengths, reordered timestamps and unsupported formats', () => {
  for (const change of [
    { version: 2 },
    { language: '__proto__' },
    { language: 'fr' },
    { lines: null },
    { lines: [null] },
    { lines: lines.slice().reverse() },
    ...[
      { start: -2 },
      { start: Infinity },
      { end: 800 },
      { text: 42 },
      { text: '   ' },
      { text: 'a'.repeat(401) },
      { marks: [] },
      { marks: [1000, 1870, 2] },
      { marks: [1000, 1870, 4, 1600, 1870, 7] },
      { marks: [1000, 1300, 4, 1600, 1870, 3] },
      { marks: ['a', 1300, 1] },
      { marks: [1000, 1300] }
    ].map((f) => ({ lines: [{ ...lines[0], ...f }] }))
  ])
    assert.deepEqual(readVoice({ ...track, ...change }), [])
  const output = readVoice({ ...track, lines: [{ ...lines[0], audio: 'never export' }] })
  assert.equal('audio' in output[0], false)
  output[0].marks[0] = 0
  assert.equal(lines[0].marks[0], 1000)
})

test('WebVTT is plain, escaped, independent of scoring and uses the original media timestamps', () => {
  const vtt = subtitles([{ start: 3599.74, end: 3600.081, text: '<cue> & shot\n\n--> now' }])
  assert.equal(vtt, 'WEBVTT\n\n00:59:59.740 --> 01:00:00.081\n&lt;cue&gt; &amp; shot --&gt; now\n')
  assert.deepEqual(searchVoice(lines, 'soccer', '패스', 2.5), [])
  assert.equal(searchVoice(lines, 'soccer', '빠른패스', 3)[0].end, 2.98)
  assert.equal(searchVoice(lines, 'soccer', '', 100, 1).length, 1)
  assert.equal(searchVoice([{ ...lines[0], text: 'A perfect through ball' }], 'soccer', '패스', 4).length, 1)
})

test('four sport vocabularies compare against a current observation with no score inference', () => {
  const rows = [
    ['soccer', 'A shot on target!', '골문을 향한 공', '슈팅'],
    ['baseball', 'Here comes the fastball', '투구 시작', '투구'],
    ['basketball', 'They set a screen.', '스크린 전개', '스크린'],
    ['tennis', 'An ace down the middle.', '서브와 리턴', '서브']
  ]
  for (const [sport, speech, phase, expected] of rows) {
    const cue = play(4, phase)
    assert.equal(voiceContext(sport, speech, cue, 4).match, expected)
    for (const extra of [
      { wait: '광고' },
      { source: '중계 자막' },
      { inconclusive: true },
      { obscured: true },
      { at: 5 },
      { at: -1 },
      { passive: true }
    ])
      assert.equal(voiceContext(sport, speech, { ...cue, ...extra }, 4).match, null)
    assert.equal(voiceContext(sport, speech, cue, 8.1).match, null)
  }
  assert.equal(voiceContext('soccer', '골입니다.', play(3, '득점 장면'), 3.1).match, null)
  assert.deepEqual(mentions('soccer', '오프사이드로 득점이 취소됐습니다.'), ['득점 취소 언급'])
  assert.deepEqual(mentions('tennis', 'open space'), [])
  for (const text of [
    '패스할까요?',
    '패스하지 않았습니다.',
    '패스가 아닙니다.',
    'Could he pass?',
    'No pass yet.',
    '패스…'
  ])
    assert.equal(voiceContext('soccer', text, play(3, '전진 패스'), 3.2).match, null)
  assert.equal(voiceContext('soccer', '패스', play(3, '삼각 패스 선택지'), 3).match, null)
})

test('a delayed mention stays inside the observed scene and clears on a cut, break, jump or rewind', () => {
  const capture = recentActions()
  const match = (t, phase, scene = 2, opts = {}) => {
    const cue = { ...play(t, phase, scene), ...opts }
    return voiceContext('soccer', '패스', cue, t, capture(cue, t, opts.jump)).match
  }
  assert.equal(match(1, '짧은 패스'), '패스')
  assert.equal(match(1.8, '압박'), '패스')
  assert.equal(match(2.1, '공 회수', 3), null)
  match(2.4, '전진 패스')
  assert.equal(match(2.5, '공 회수', 2, { wait: '광고' }), null)
  assert.equal(match(2.6, '공 회수'), null)
  match(2.7, '전진 패스')
  assert.equal(match(2.6, '공 회수'), null)
  match(2.8, '전진 패스')
  assert.equal(match(3, '공 회수', 2, { jump: true }), null)
  match(3.2, '패스')
  assert.equal(match(3.3, '공 회수', 2, { period: 2 }), null)
})

for (const rate of [8000, 16000, 44100, 48000, 96000])
  test('resample in uneven packets · ' + rate, () => {
    const output = []
    const pcm = new MonoPCM(rate, (data, t) => output.push([data, t]), 777)
    const left = new Float32Array(rate).fill(0.9),
      right = new Float32Array(rate).fill(-0.3)
    for (let i = 0; i < rate; i += 127) pcm.add([left, right], i, Math.min(rate, i + 127))
    pcm.flush()
    let length = 0
    for (const [samples, t] of output) {
      assert.equal(t, length / 16000)
      assert(samples.every((v) => Math.abs(v - 0.3) < 1e-6))
      length += samples.length
    }
    assert.equal(length, 16000)
  })

test('recording packet clips negative pre-roll and selected start/end without repeating a sample', () => {
  const c = { timestamp: -0.01, sampleRate: 48000, numberOfFrames: 960 }
  assert.deepEqual(packetRange(c, 0, 0.005), { first: 480, last: 720, time: 0, end: 0.004999999999999999 })
  assert.equal(packetRange(c, 0.01, 4), null)
  assert.equal(packetRange(c, -0.02, -0.01), null)
  assert.throws(() => new MonoPCM(NaN, () => {}))
})

function mount(t, sport = 'soccer') {
  const dom = new JSDOM(
    '<section id="desk"><div class="sv-setting"></div></section><div id="hud"><div id="watchSettingsPanel"></div></div><div id="stage"></div><div id="setup"></div><input type="checkbox" id="ocr" checked>',
    { url: 'http://127.0.0.1:8790/' }
  )
  const doc = dom.window.document
  const $ = (id) => doc.getElementById(id)
  const requests = [],
    seeks = []
  const input = (win, source, receive) => {
    const events = []
    requests.push({ source, receive, events })
    return {
      pause: (v) => events.push(['pause', v]),
      finish: () => events.push(['finish']),
      dispose: () => events.push(['dispose'])
    }
  }
  const panel = voicePanel({
    doc,
    desk: $('desk'),
    hud: $('hud'),
    stage: $('stage'),
    sport,
    input,
    seek: (t) => seeks.push(t)
  })
  t.after(() => {
    panel.dispose()
    dom.window.close()
  })
  return { panel, $, requests, seeks, win: dom.window }
}

test('selecting captions opts into tab sound, respects explicit board settings and reports missing audio', (t) => {
  const { panel, $, requests, win } = mount(t)
  const voice = panel.setup($('setup'), { board: $('ocr') })
  assert.deepEqual(voice.capture(), { audio: false })
  assert.equal($('ocr').checked, true)
  voice.select('ko')
  assert.equal($('ocr').checked, false)
  assert.deepEqual(voice.capture(), { audio: true, systemAudio: 'exclude', windowAudio: 'exclude' })
  $('ocr').checked = true
  $('ocr').dispatchEvent(new win.Event('change'))
  voice.select('en')
  assert.equal($('ocr').checked, true)
  const empty = { getAudioTracks: () => [] }
  voice.stream(empty)
  assert.match($('setup').querySelector('small').textContent, /소리가 없습니다/)
  panel.bind({ source: () => ({ stream: empty }) })
  panel.begin(voice.settings())
  assert.equal(requests.length, 0)
  assert.match($('voiceStatus').textContent, /탭 오디오/)
  voice.file()
  assert.doesNotMatch($('setup').querySelector('small').textContent, /공유/)
  voice.reset()
  assert.deepEqual(voice.capture(), { audio: false })
})

test('audio review follows video time, shows current evidence, searches only heard lines and restores from JSON', (t) => {
  const { panel, $, seeks } = mount(t)
  panel.bind({ track, limit: () => 3 })
  panel.update(1.55, play(1.3, '공 운반'))
  assert.equal($('voiceCaption').lastChild.textContent, '공을 잡')
  $('voiceHistory').click()
  assert.equal($('voiceLines').querySelectorAll('button').length, 0)
  panel.update(1.9, play(1.4, '침투'))
  assert.equal($('voiceLines').querySelectorAll('button').length, 1)
  $('voiceSearch').value = '패스'
  $('voiceSearch').oninput()
  assert.equal($('voiceLines').querySelectorAll('button').length, 0)
  $('voiceAll').click()
  assert.equal($('voiceLines').querySelectorAll('button').length, 1)
  $('voiceLines').firstChild.click()
  assert.deepEqual(seeks, [2.98])
  panel.update(2.5, play(2.25, '빠른 패스'))
  assert.equal($('voiceMatch').hidden, true)
  panel.update(3, play(2.98, '압박'))
  assert.match($('voiceMatch').textContent, /같은 동작 · 패스/)
  $('voiceEvidence').click()
  assert.deepEqual(seeks, [2.98, 2.25])
  $('watchVoiceToggle').click()
  assert.equal($('voiceCaption').hidden, true)
  $('voiceVisible').click()
  assert.equal($('voiceCaption').hidden, false)
  assert.deepEqual(panel.snapshot(), { broadcastSpeech: track })
  panel.bind({ track: JSON.parse(JSON.stringify(panel.snapshot().broadcastSpeech)) })
  panel.update(1.35, play(1, '압박'))
  assert.equal($('voiceCaption').lastChild.textContent, '공을')
  assert.equal($('voiceMatch').hidden, true)
  assert.equal($('voiceAll').checked, false)
  panel.bind()
  assert.equal($('watchVoice').hidden, true)
  assert.equal($('voiceCaption').hidden, true)
})

test('canceled or failed re-analysis preserves the previous captions and ignores stale worker events', (t) => {
  const { panel, $, requests } = mount(t)
  panel.bind({ track, source: () => ({ file: { name: 'example.mp4' }, start: 1, end: 3 }) })
  $('voiceNames').value = '김연습, 이연습'
  $('voiceLanguage').value = 'en'
  $('voiceStart').click()
  const { source, receive, events } = requests[0]
  assert.equal(source.hints, '김연습, 이연습')
  assert.equal(source.language, 'en')
  receive({ type: 'ready' })
  receive({ type: 'commit', words: [word('Shot.', 1.2, 1.8)], origin: 1, until: 3 })
  assert.deepEqual(panel.snapshot(), { broadcastSpeech: track })
  panel.cancelFile()
  assert.deepEqual(events, [['dispose']])
  assert.deepEqual(panel.snapshot(), { broadcastSpeech: track })
  $('voiceStart').click()
  requests[1].receive({ type: 'ready' })
  requests[1].receive({ type: 'error', message: '음성 읽기 실패' })
  assert.match($('voiceStatus').textContent, /이전 자막/)
  assert.deepEqual(panel.snapshot(), { broadcastSpeech: track })
  panel.bind({ source: () => ({ file: { name: 'other.mp4' } }) })
  receive({ type: 'commit', words, origin: 1, until: 3 })
  receive({ type: 'done' })
  assert.deepEqual(panel.snapshot(), {})
  assert.equal($('voiceCaption').hidden, true)
})

test('stream review does not pause live collection when the viewer visits an earlier ad', (t) => {
  const { panel, $, requests } = mount(t)
  const stream = { getAudioTracks: () => [{ readyState: 'live' }] }
  let at = 3,
    paused = false
  panel.bind({ source: () => ({ stream, origin: 0 }), limit: () => at, exclude: blocked, paused: () => paused })
  panel.begin({ language: 'ko' })
  const { events, receive } = requests[0]
  receive({ type: 'ready' })
  panel.update(1.6, play(1.4, '압박'), { seekable: false })
  assert.deepEqual(events, [])
  panel.update(2.98, play(2.1, '전진 패스'), { seekable: false })
  receive({ type: 'partial', words, origin: 1, until: 3 })
  assert.match($('voiceCaption').textContent, /인식 중/)
  assert.equal($('voiceMatch').hidden, true)
  assert.deepEqual(panel.snapshot(), {})
  at = 1.65
  paused = true
  panel.update(1.64, null)
  assert.deepEqual(events, [['pause', true]])
  assert.equal($('voiceCaption').hidden, true)
  at = 3
  paused = false
  panel.update(2.98, play(2.12, '전진 패스'), { seekable: false })
  receive({ type: 'commit', words, origin: 1, until: 3 })
  assert.deepEqual(
    panel.snapshot().broadcastSpeech.lines.map((l) => l.text),
    ['공을…', '빠른 패스입니다.']
  )
  assert.equal($('voiceEvidence').hidden, true)
  $('voiceHistory').click()
  assert.equal($('voiceLines').firstChild.disabled, true)
  panel.endLive()
  receive({ type: 'done' })
  assert.deepEqual(events, [['pause', true], ['pause', false], ['finish'], ['dispose']])
})

test('a late result is bounded by the current video end, subtitle text never enters HTML', (t) => {
  const { panel, $, requests } = mount(t)
  let tmax = 1.5
  panel.bind({ source: () => ({ file: { name: 'file.mp4' }, start: 0, end: 30 }), limit: () => tmax })
  panel.begin({ language: 'en' })
  const { receive } = requests[0]
  receive({ type: 'ready' })
  receive({
    type: 'commit',
    words: [word('<img onerror=x>', 0, 0.5), word('future', 2, 2.3)],
    origin: 0,
    until: 3
  })
  receive({ type: 'done' })
  panel.update(1, play(0.8, '공 회수'))
  assert.equal($('voiceCaption').querySelector('img'), null)
  assert.equal($('voiceCaption').lastChild.textContent, '<img onerror=x>')
  assert.equal(panel.snapshot().broadcastSpeech.lines.length, 1)
  tmax = 3
  assert.equal(panel.snapshot().broadcastSpeech.lines.length, 2)
  $('voiceHistory').click()
  assert.equal($('voiceLines').querySelector('img'), null)
  assert.equal($('voiceLines').children.length, 1)
})

function inputMocks(t) {
  const posts = [],
    notices = [],
    handles = new Set()
  let worker,
    tap,
    closed = 0,
    terminated = 0,
    seconds = 0
  const track = Object.assign(new EventTarget(), { muted: false, readyState: 'live' })
  const stream = { getAudioTracks: () => [track] }
  const win = {
    Worker: class {
      constructor(url, opts) {
        assert.equal(url, '/speech/voice-worker.mjs')
        assert.equal(opts.type, 'module')
        worker = this
      }
      postMessage(msg) {
        posts.push(msg)
      }
      terminate() {
        terminated++
      }
    },
    MediaStream: class {
      constructor(tracks) {
        assert.deepEqual(tracks, [track])
      }
    },
    AudioContext: class {
      get currentTime() {
        return seconds
      }
      audioWorklet = { addModule: async (path) => assert.equal(path, '/speech/voice-tap.mjs') }
      async resume() {}
      createMediaStreamSource() {
        return {
          connect(node) {
            assert.equal(node, tap)
          },
          disconnect() {}
        }
      }
      async close() {
        closed++
      }
    },
    AudioWorkletNode: class {
      constructor(ctx, name, opts) {
        assert.equal(name, 'sports-commentary')
        assert.equal(opts.numberOfOutputs, 0)
        tap = this
      }
      port = { close() {} }
      disconnect() {}
    },
    performance: { now: () => 10000 + seconds * 1000 },
    setTimeout(fn) {
      handles.add(fn)
      return fn
    },
    clearTimeout(key) {
      handles.delete(key)
    }
  }
  const receive = (data) => notices.push(data)
  const emit = (type, extra = {}) => worker.onmessage({ data: { type, ...extra } })
  const frame = (at) => {
    seconds = at
    tap.port.onmessage({ data: { samples: new Float32Array(1280), time: at } })
  }
  t.after(() => assert.equal(handles.size, 0))
  return { win, stream, track, posts, emit, frame, notices, receive, handles, counts: () => [closed, terminated] }
}

test('audio transport only forwards the selected track, flushes a pause before resume, and releases resources once', async (t) => {
  const { win, stream, track, posts, notices, emit, frame, receive, counts } = inputMocks(t)
  const ctrl = audioInput(win, { language: 'ko', origin: 9, stream }, receive)
  assert.equal(posts[0].type, 'live')
  assert.equal('stream' in posts[0], false)
  emit('ready')
  assert.deepEqual(notices, [])
  await new Promise((r) => setImmediate(r))
  assert.equal(notices[0].type, 'ready')
  frame(0)
  assert.equal(posts.at(-1).time, 1)
  emit('ack')
  ctrl.pause(true)
  frame(0.08)
  ctrl.pause(false)
  frame(0.16)
  emit('ack')
  assert.deepEqual(
    posts.map((p) => p.type),
    ['live', 'pcm', 'break', 'pcm']
  )
  track.muted = true
  track.dispatchEvent(new Event('mute'))
  frame(0.24)
  track.muted = false
  track.dispatchEvent(new Event('unmute'))
  frame(0.32)
  track.dispatchEvent(new Event('ended'))
  ctrl.finish()
  assert.deepEqual(
    posts.slice(-3).map((p) => p.type),
    ['break', 'pcm', 'end']
  )
  emit('ack')
  emit('done')
  ctrl.dispose()
  assert.deepEqual(counts(), [1, 1])
  assert.deepEqual(
    notices.map((n) => n.type),
    ['ready', 'done']
  )
})

test('startup queue is bounded, reports missing audio time and handles an end before model readiness', async (t) => {
  const { win, stream, posts, notices, emit, frame, receive, counts, handles } = inputMocks(t)
  const ctrl = audioInput(win, { language: 'ko', origin: 10, stream }, receive)
  await new Promise((r) => setImmediate(r))
  for (let i = 0; i < 90; i++) frame(i * 0.08)
  assert.deepEqual(notices, [{ type: 'overrun' }])
  assert.equal(posts.length, 1)
  ctrl.finish()
  emit('ready')
  assert.equal(handles.size, 1)
  assert.equal(posts.length, 7)
  assert.equal(posts[1].time, 3.2)
  for (let i = 0; i < 50; i++) emit('ack')
  assert.equal(posts.filter((p) => p.type === 'pcm').length, 50)
  assert.equal(posts.at(-1).type, 'end')
  emit('done')
  assert.deepEqual(counts(), [1, 1])
})

test('a late visual classification drops the ad by media timestamp, retaining the first audio after the cut', async (t) => {
  const { win, stream, posts, emit, frame, receive } = inputMocks(t)
  let edge = 0
  const ctrl = audioInput(
    win,
    {
      language: 'ko',
      origin: 10,
      stream,
      through: () => edge,
      exclude: (start, end) => start < 0.24 && end > 0.08
    },
    receive
  )
  await new Promise((r) => setImmediate(r))
  emit('ready')
  for (const t of [0, 0.08, 0.16, 0.24, 0.32]) frame(t)
  assert.equal(posts.length, 1)
  edge = 0.5
  ctrl.tick()
  assert.deepEqual(
    posts.map((p) => p.type),
    ['live', 'pcm', 'break', 'pcm', 'pcm']
  )
  assert.deepEqual(
    posts.filter((p) => p.type === 'pcm').map((p) => p.time),
    [0, 0.24, 0.32]
  )
  ctrl.dispose()
})

test('file transport has no audio context, bounds start and end, and shows a model error just once', (t) => {
  const { win, receive, posts, notices, emit, counts } = inputMocks(t)
  assert.deepEqual(shareSound(false), { audio: false })
  const file = { name: 'voice.mp4' }
  const ctrl = audioInput(win, { file, language: 'en', start: 60, end: 70 }, receive)
  assert.equal(posts[0].file, file)
  assert.deepEqual([posts[0].start, posts[0].end], [60, 70])
  ctrl.pause(true)
  ctrl.pause(false)
  assert.deepEqual(posts.slice(1), [
    { type: 'pause', value: true },
    { type: 'pause', value: false }
  ])
  emit('error', { message: 'no audio' })
  emit('done')
  ctrl.dispose()
  assert.deepEqual(counts(), [0, 1])
  assert.deepEqual(notices, [{ type: 'error', message: 'no audio' }])
})

test('next caption skips off-play segments and playback audio is always reset on the next source', (t) => {
  const { panel, $, seeks } = mount(t)
  const movie = { muted: true }
  panel.bind({ track, playback: () => movie, exclude: (a, b) => a < 2 && b > 0 })
  panel.update(0.5, play(0.5, '공 운반'))
  assert.match($('voiceStatus').textContent, /자막 1개/)
  assert.equal($('voiceJump').hidden, false)
  $('voiceJump').click()
  assert.deepEqual(seeks, [2.98])
  $('voiceListen').click()
  assert.equal(movie.muted, false)
  panel.bind({ track })
  assert.equal(movie.muted, true)
  assert.equal($('voicePlayback').hidden, true)
})

// Stadium PA on the local c6 clip uses "throw" about fan gifts at 55–81s.
test('a fan giveaway, pregame ceremony or a general announcement is not a baseball pitch', () => {
  for (const text of [
    '사인볼을 던져요',
    '저쪽에 던져 드립니다',
    '투수의 시구입니다',
    '안타깝네요',
    'The ceremonial pitch',
    'the pitcher waves'
  ]) {
    assert.deepEqual(mentions('baseball', text), [])
    assert.equal(voiceContext('baseball', text, play(2, '투구 시작'), 3).match, null)
  }
  for (const text of [
    '초구는 직구입니다.',
    '투수가 슬라이더를 던집니다.',
    'Here comes the pitch.',
    'A curveball.'
  ]) {
    assert.deepEqual(mentions('baseball', text), ['투구'])
  }
  assert.deepEqual(mentions('basketball', '두 팀의 점수 차는 3점입니다.'), [])
  assert.deepEqual(mentions('soccer', '중계 화면이 다시 연결됩니다.'), [])
  assert.deepEqual(mentions('constructor', 'whatever'), [])
})

test('ending baseball sharing keeps search and VTT export even after the video monitor is hidden', (t) => {
  const { panel, $ } = mount(t, 'baseball')
  panel.bind({ track })
  panel.update(2.98, play(2.8, '투구'))
  panel.detachVideo(3)
  $('desk').hidden = true
  assert.equal($('watchVoice').closest('[hidden]'), null)
  assert.equal($('voiceCaption').hidden, true)
  assert.equal($('voiceVisible').hidden, true)
  $('voiceHistory').click()
  assert.equal($('voiceLines').children.length, 2)
  assert.equal($('voiceLines').firstChild.disabled, true)
  assert.equal($('voiceSave').disabled, false)
  panel.bind()
  assert($('desk').contains($('watchVoice')))
  assert.equal($('watchVoice').hidden, true)
})
