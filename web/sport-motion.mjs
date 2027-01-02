import soccer, { joints } from './sport-soccer.mjs'
import baseball from './sport-baseball.mjs'
import basketball from './sport-basketball.mjs'
import tennis from './sport-tennis.mjs'

export { joints }
// The vision worker imports field geometry through the scene module.
// These lookups only build local tables and can be dropped with the renderer.
export const joint = /* @__PURE__ */ createJointIndex()
const opposite = /* @__PURE__ */ mirrorIndices()
const clips = /* @__PURE__ */ createClips()

function createJointIndex() {
  return Object.freeze(Object.fromEntries(joints.map((name, i) => [name, i])))
}

function mirrorIndices() {
  return joints.map(
    (name) => joint[name.replace(/^(Left|Right)/, (side) => (side === 'Left' ? 'Right' : 'Left'))]
  )
}

function createClips() {
  const clips = new Map()
  for (const [sport, group] of Object.entries({ soccer, baseball, basketball, tennis })) {
    for (const [key, [frames, contact, loop, data]] of Object.entries(group)) {
      const period = loop ? frames / 60 : null
      const duration = period ?? (frames - 1) / 60
      const info = Object.freeze({ key, sport, frames, fps: 60, contact, loop, period, duration })
      clips.set(key, { info, data })
    }
  }
  return clips
}

export function motionInfo(key) {
  return clips.get(key)?.info ?? null
}

// Expand only on first use. Rows hold an original frame number and 22 xyz triples in mm.
function decode({ info, data }) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i)
  const view = new DataView(bytes.buffer)
  const poses = new Float32Array(info.frames * 66)
  let prev = -1
  for (let offset = 0; offset < bytes.length; offset += 134) {
    const frame = view.getInt16(offset, true)
    if (frame <= prev || frame >= info.frames || (prev < 0 && frame !== 0)) return null
    for (let j = 0; j < 66; ++j) {
      const value = view.getInt16(offset + 2 + j * 2, true) / 1000
      if (Math.abs(value) > 4) return null
      poses[frame * 66 + j] = value
      if (prev >= 0 && frame > prev + 1) {
        const start = poses[prev * 66 + j]
        for (let i = prev + 1; i < frame; ++i)
          poses[i * 66 + j] = start + ((value - start) * (i - prev)) / (frame - prev)
      }
    }
    prev = frame
  }
  return prev === info.frames - 1 ? poses : null
}

// Metres, +x left, +y up, +z forward. A caller-owned buffer can be blended in place.
export function sampleMotion(key, seconds, options) {
  const clip = clips.get(key)
  if (!clip || !Number.isFinite(seconds)) return null
  const out = options?.out ?? new Float32Array(66)
  const weight = options?.weight ?? 1
  if (!(out instanceof Float32Array) || out.length !== 66 || !Number.isFinite(weight) || weight < 0 || weight > 1)
    return null
  if (weight < 1) {
    if (!options?.out) return null
    for (let i = 0; i < 66; i++) if (!Number.isFinite(out[i])) return null
  }
  if (clip.poses === undefined) {
    try {
      clip.poses = decode(clip)
    } catch {
      clip.poses = null
    }
  }
  const { info, poses } = clip
  if (!poses) return null
  const time = info.loop ? seconds % info.period : Math.min(info.duration, Math.max(0, seconds))
  const frame = Math.min(info.frames, (time < 0 ? time + info.period : time) * 60)
  const index = Math.floor(frame)
  const a = (index % info.frames) * 66
  const b = info.loop ? ((index + 1) % info.frames) * 66 : Math.min(index + 1, info.frames - 1) * 66
  const t = frame - index
  const mirror = options?.mirror === true
  for (let i = 0; i < 22; ++i) {
    const base = (mirror ? opposite[i] : i) * 3
    for (let axis = 0; axis < 3; ++axis) {
      const j = base + axis
      const k = i * 3 + axis
      let v = poses[a + j] + (poses[b + j] - poses[a + j]) * t
      if (mirror && !axis && v) v = -v
      out[k] = weight === 1 ? v : out[k] * (1 - weight) + v * weight
    }
  }
  return out
}
