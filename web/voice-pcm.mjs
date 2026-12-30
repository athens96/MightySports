// Both WebCodecs and the live AudioWorklet use this clock. Preserve fractional
// input samples between packets, including 44.1 kHz and 48 kHz stereo sources.
export const RATE = 16000

export class MonoPCM {
  constructor(rate, emit, size = 1280) {
    if (!Number.isFinite(rate) || rate < 8000 || rate > 384000)
      throw Error('지원하지 않는 오디오 표본 속도입니다.')
    this.rate = rate
    this.emit = emit
    this.buffer = new Float32Array(size)
    this.used = this.sum = this.weight = this.frames = 0
  }

  add(channels, from = 0, until = channels[0].length) {
    for (let i = from; i < until; i++) {
      let mono = 0
      for (let c = 0; c < channels.length; c++) mono += channels[c][i]
      mono /= channels.length
      let available = RATE
      while (available > 0) {
        const weight = Math.min(this.rate - this.weight, available)
        this.sum += mono * weight
        available -= weight
        this.weight += weight
        if (this.weight === this.rate) {
          this.buffer[this.used++] = Math.max(-1, Math.min(1, this.sum / this.rate))
          this.weight = this.sum = 0
          if (this.used === this.buffer.length) this.flush()
        }
      }
    }
  }

  flush() {
    if (!this.used) return
    const out = this.buffer.slice(0, this.used)
    this.emit(out, this.frames / RATE)
    this.frames += this.used
    this.used = 0
  }
}

// Clip a decoded packet on the media time axis. A decoder may return the
// packet straddling the requested start or a negative pre-roll timestamp.
export function packetRange(chunk, start, end) {
  const rate = chunk.sampleRate
  const first = Math.max(0, Math.ceil((start - chunk.timestamp) * rate - 1e-5))
  const last = Math.min(chunk.numberOfFrames, Math.ceil((end - chunk.timestamp) * rate - 1e-5))
  if (first >= last) return null
  return { first, last, time: chunk.timestamp + first / rate, end: chunk.timestamp + last / rate }
}
