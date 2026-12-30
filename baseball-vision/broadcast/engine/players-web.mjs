import { InferenceSession, Tensor } from 'onnxruntime-web/webgpu'
import { ballDetector, ballRows } from './ball-net.mjs'
import { playerDetector, side } from './players.mjs'

// Returns null when the browser has no usable GPU: on the CPU this model
// takes about half a second per frame, and the smaller one is the better choice.
export async function webPlayers(model, ballModel) {
  if (!globalThis.navigator?.gpu || !(await navigator.gpu.requestAdapter())) return null
  const session = await InferenceSession.create(model, {
    executionProviders: ['webgpu'],
    graphOptimizationLevel: 'all'
  })
  // onnxruntime-web 1.31.1 computes this network wrongly in its default NHWC
  // layout: a ball scoring 0.91 on the CPU disappears. NCHW gives equal values.
  const ball = await InferenceSession.create(ballModel, {
    executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }],
    graphOptimizationLevel: 'all'
  })
  const picture = (data) => new Tensor('float32', data, [1, 3, ballRows, 960])
  const detect = playerDetector(async (input) => {
    const out = await session.run({ input: new Tensor('float32', input, [1, 3, side, side]) })
    const [dets, keypoints] = await Promise.all([out.dets.getData(), out.keypoints.getData()])
    for (const k in out) out[k].dispose()
    return { dets, keypoints }
  })
  detect.ball = ballDetector(async (before, now, after) => {
    const { heat } = await ball.run({ before: picture(before), now: picture(now), after: picture(after) })
    const data = await heat.getData()
    heat.dispose()
    return data
  })
  return detect
}
