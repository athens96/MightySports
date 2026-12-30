import { InferenceSession, Tensor } from 'onnxruntime-node'
import { poseDetector } from './pose.mjs'
import { ballDetector, ballRows } from './ball-net.mjs'
import { playerDetector, side } from './players.mjs'
import { roleNet } from './role-net.mjs'

// File analysis runs the same model natively; browsers use WebGPU.
export async function nativePlayers(model, threads = 0) {
  const session = await InferenceSession.create(model, {
    executionProviders: ['cpu'],
    intraOpNumThreads: threads,
    graphOptimizationLevel: 'all'
  })
  return playerDetector(async (input) => {
    const out = await session.run({ input: new Tensor('float32', input, [1, 3, side, side]) })
    return { dets: out.dets.data, keypoints: out.keypoints.data }
  })
}

// A plain convolution network: Core ML runs it about ten times faster.
export async function nativeBall(model, threads = 0) {
  const start = (executionProviders) =>
    InferenceSession.create(model, {
      executionProviders,
      intraOpNumThreads: threads,
      graphOptimizationLevel: 'all'
    })
  const apple = { name: 'coreml', modelFormat: 'MLProgram', mlComputeUnits: 'CPUAndGPU' }
  const session =
    process.platform === 'darwin'
      ? await start([apple, 'cpu']).catch(() => start(['cpu']))
      : await start(['cpu'])
  const picture = (data) => new Tensor('float32', data, [1, 3, ballRows, 960])
  return ballDetector(async (before, now, after) => {
    const { heat } = await session.run({
      before: picture(before),
      now: picture(now),
      after: picture(after)
    })
    return heat.data
  })
}

// The jersey reader stays on the small runtime that already carries it.
export async function fileDetector(players, assets, ball, threads, roles) {
  const detect = await nativePlayers(players, threads)
  if (ball) detect.ball = await nativeBall(ball, threads)
  if (roles) detect.roles = roleNet(roles)
  detect.jersey = (await poseDetector(...assets)).jersey
  return detect
}
