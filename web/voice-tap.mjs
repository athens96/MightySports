import { MonoPCM } from './voice-pcm.mjs'

// No microphone or sound output. Timestamp at the audio thread, not when
// the main thread eventually processes the message after drawing a frame.
class CommentaryTap extends AudioWorkletProcessor {
  process([channels]) {
    const n = channels?.[0]?.length
    if (!n) {
      this.pcm = null
      return true
    }
    if (!this.pcm) {
      const start = currentTime
      this.pcm = new MonoPCM(sampleRate, (samples, offset) => {
        this.port.postMessage({ samples, time: start + offset }, [samples.buffer])
      })
    }
    this.pcm.add(channels)
    return true
  }
}
registerProcessor('sports-commentary', CommentaryTap)
