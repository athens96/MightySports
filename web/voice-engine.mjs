// TinyASR C API v10. The model and VAD are the only long-lived WASM objects.
// Temporary pointers expire at the end of each call, including error paths.
const models = { ko: 'ko.tzf.gz', en: 'en-ru-uk.tzf.gz' }
const encoder = new TextEncoder()
const decoder = new TextDecoder()

async function asset(name, compressed = false) {
  const response = await fetch('/speech/' + name)
  if (!response.ok) throw Error('자막 모델이 없습니다. python3 start.py --setup-speech 로 준비해 주세요.')
  const source = compressed ? new Response(response.body.pipeThrough(new DecompressionStream('gzip'))) : response
  return new Uint8Array(await source.arrayBuffer())
}

export async function loadEngine(language, hints) {
  if (!Object.hasOwn(models, language)) throw Error('자막 언어를 선택하세요.')
  const fast = await asset('tinyasr-relaxed.wasm')
  const bytes = WebAssembly.validate(fast) ? fast : await asset('tinyasr.wasm')
  const [model, vad] = await Promise.all([asset(models[language], true), asset('silero_vad.onnx.gz', true)])
  return recognizer(bytes, model, vad, language, hints)
}

export function recognizer(bytes, model, vad, language, hints = '') {
  const module = new WebAssembly.Module(bytes)
  const x = new WebAssembly.Instance(module, { env: { now: () => performance.now() / 1000 } }).exports
  if (x.tinyasr_version() !== 10) throw Error('중계 자막 모델 버전을 확인하세요.')
  const mem = () => new Uint8Array(x.memory.buffer)
  const read = (p) => {
    const m = mem()
    return decoder.decode(m.subarray(p, m.indexOf(0, p)))
  }
  function use(data, fn) {
    const p = x.tinyasr_alloc(data.byteLength)
    try {
      mem().set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), p)
      return fn(p)
    } finally {
      x.tinyasr_dealloc(p, data.byteLength)
    }
  }
  function create(fn) {
    return use(new Uint8Array(512), (error) => {
      const ptr = fn(error, 512)
      if (!ptr) throw Error('음성 모델을 열 수 없습니다. ' + read(error))
      return ptr
    })
  }
  const m = use(model, (a) =>
    use(vad, (b) => create((e, n) => x.tinyasr_load(a, model.length, b, vad.length, e, n)))
  )
  let ptr = 0
  let live = false
  const lang = encoder.encode(language + '\0')
  const bias = hints.trim().slice(0, 1200)

  function open(isLive) {
    live = isLive
    ptr = use(lang, (l) =>
      create((e, n) =>
        live
          ? x.tinyasr_session_new(m, l, x.tinyasr_clock(), bias ? 4 : 1, 1, e, n)
          : x.tinyasr_file_new(m, l, 4, e, n)
      )
    )
    if (bias)
      use(encoder.encode(bias + '\0'), (p) => {
        if (live) x.tinyasr_session_set_context(ptr, p, 0, 0, 0)
        else x.tinyasr_file_set_context(ptr, p, 0, 0, 0)
      })
  }

  function drain() {
    const events = []
    for (let p; (p = x.tinyasr_file_next(ptr));) {
      const words = JSON.parse(read(p))
      if (words.length) events.push({ type: 'commit', words })
    }
    return events
  }

  function push(pcm) {
    return use(pcm, (p) => {
      if (live) return JSON.parse(read(x.tinyasr_session_push(ptr, p, pcm.length)))
      x.tinyasr_file_push(ptr, p, pcm.length)
      return drain()
    })
  }

  function finish() {
    if (!ptr) return []
    try {
      if (live) return JSON.parse(read(x.tinyasr_session_finish(ptr)))
      x.tinyasr_file_finish(ptr)
      return drain()
    } finally {
      if (live) x.tinyasr_session_free(ptr)
      else x.tinyasr_file_free(ptr)
      ptr = 0
    }
  }

  return { open, push, finish, free: () => x.tinyasr_free(m) }
}
