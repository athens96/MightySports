import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm'
import { width, height } from './field.mjs'
import { jerseySize, makeJerseyReader } from './jersey.mjs'

// MoveNet MultiPose Lightning, RGB int32 input; COCO keypoints in y,x,score order.
const w = 320,
  h = 192
const clamp = (v) => Math.min(1, Math.max(0, v))
export function unpack(rows) {
  const persons = []
  for (let i = 0; i < rows.length; i += 56) {
    const score = rows[i + 55]
    if (score < 0.105) continue
    const top = clamp(rows[i + 51]) * height,
      left = clamp(rows[i + 52]) * width
    const right = clamp(rows[i + 54]) * width,
      bottom = clamp(rows[i + 53]) * height
    const span = bottom - top,
      across = right - left
    if (span < 39 || across < 13 || bottom < height * 0.29) continue
    const joints = Array.from({ length: 17 }, (_, j) => {
      const index = i + j * 3
      return {
        x: Math.min(width - 1, Math.round(clamp(rows[index + 1]) * width)),
        y: Math.min(height - 1, Math.round(clamp(rows[index]) * height)),
        c:
          rows[index] < 0 || rows[index] >= 1 || rows[index + 1] < 0 || rows[index + 1] >= 1
            ? 0
            : Math.round(100 * rows[index + 2]) / 100
      }
    })
    // In a tight shot the face and shoulders may be the only visible
    // landmarks. Keep the stricter whole-body gates for smaller detections.
    const visible = (p) => p.c >= 0.16
    const faceCount = joints.slice(0, 5).filter(visible).length
    // With a lowered head the cap can obscure one shoulder. Only accept
    // weaker shoulders on a very large box with strong upper-body evidence.
    const large = across >= width * 0.4 && span >= height * 0.72
    const strongFace = large && faceCount >= 4
    const shoulders = joints.slice(5, 7).every((j) => j.c >= (strongFace ? 0.11 : 0.16))
    const croppedTop =
      large &&
      top < height * 0.05 &&
      score >= 0.2 &&
      joints.slice(5, 7).every((j) => j.c >= 0.32) &&
      joints.slice(5, 11).filter(visible).length >= 5
    const portrait =
      across >= width * 0.22 &&
      span >= height * 0.51 &&
      (bottom >= height * 0.86 || top < height * 0.05) &&
      (faceCount >= 2 || croppedTop) &&
      shoulders &&
      Math.abs(joints[5].x - joints[6].x) >= Math.max(10, across * 0.035)
    if (portrait) {
      if (!strongFace && joints.slice(0, 11).filter((j) => j.c >= (large ? 0.14 : 0.16)).length < 5) continue
    } else if (
      score < 0.135 ||
      across > width * 0.56 ||
      span < across * 0.48 ||
      joints.filter(visible).length < 6
    )
      continue
    persons.push({
      x: Math.round(left),
      y: Math.round(top),
      w: Math.min(width - Math.round(left), Math.round(across)),
      h: Math.min(height - Math.round(top), Math.round(span)),
      score: Math.round(score * 100) / 100,
      joints
    })
  }
  return persons
}

export async function poseDetector(model, wasm, jerseyModel) {
  env.wasm.numThreads = 1
  env.wasm.wasmBinary = wasm
  const session = await InferenceSession.create(model, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all'
  })
  const input = new Int32Array(w * h * 3)
  const tensor = new Tensor('int32', input, [1, h, w, 3])
  async function run() {
    const result = await session.run({ input: tensor })
    const boxes = unpack(result.output_0.data)
    result.output_0.dispose()
    return boxes
  }
  const detect = async (pixels) => {
    // Bilinear downsampling without a DOM or a second full-frame copy.
    let pos = 0
    for (let y = 0; y < h; y++) {
      const v = ((y + 0.5) * height) / h - 0.5
      const y0 = Math.floor(v),
        alpha = v - y0
      for (let x = 0; x < w; x++) {
        const k = (y0 * width + x * 3 + 1) * 4
        for (let c = 0; c < 3; c++)
          input[pos++] = Math.round(pixels[k + c] * (1 - alpha) + pixels[k + width * 4 + c] * alpha)
      }
    }
    return run()
  }
  // Read a 16:9 crop directly from the original frame. The plate view
  // uses the default crop. A measured first-base lane can move the crop.
  detect.detail = async (pixels, { scale = 0.6, left = 192, top = 144 } = {}) => {
    let pos = 0
    for (let y = 0; y < h; y++) {
      const v = top + ((y + 0.5) * height * scale) / h - 0.5
      const y0 = Math.floor(v),
        a = v - y0
      for (let x = 0; x < w; x++) {
        const u = left + ((x + 0.5) * width * scale) / w - 0.5
        const x0 = Math.floor(u),
          b = u - x0
        const k = (y0 * width + x0) * 4
        for (let c = 0; c < 3; c++) {
          const s = k + c,
            t = k + 4 * width + c
          const row = pixels[s] * (1 - b) + pixels[s + 4] * b
          const next = pixels[t] * (1 - b) + pixels[t + 4] * b
          input[pos++] = Math.round(row * (1 - a) + next * a)
        }
      }
    }
    const boxes = await run()
    for (const p of boxes) {
      for (const point of [p, ...p.joints]) {
        point.x = Math.round(left + point.x * scale)
        point.y = Math.round(top + point.y * scale)
      }
      p.w = Math.round(p.w * scale)
      p.h = Math.round(p.h * scale)
    }
    return boxes
  }
  if (jerseyModel) {
    const reader = await InferenceSession.create(jerseyModel, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    })
    let patch
    detect.jersey = makeJerseyReader(
      async (values) => {
        patch ??= new Tensor('float32', values, jerseySize)
        const output = await reader.run({ image: patch })
        return output.logits
      },
      width,
      height
    )
  }
  return detect
}
