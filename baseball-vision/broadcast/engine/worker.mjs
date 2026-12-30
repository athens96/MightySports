import { poseDetector } from './pose.mjs'
import { webPlayers } from './players-web.mjs'
import { PlayDetector } from './plays.mjs'
import { roleNet } from './role-net.mjs'
import { width, height } from './field.mjs'
import weights from 'asset:weights'
import ball from 'asset:ball'
import roles from 'asset:roles'
import players from 'asset:players'
import wasm from 'asset:wasm'
import jersey from 'asset:jersey'

// One serial consumer. The sender caps outstanding buffers and discards stale
// responses when changing inputs. No network request is made by this worker.
let game,
  epoch = -1
const send = (data) => globalThis.postMessage(data)
const fail = (err) => send({ type: 'error', message: String(err.message ?? err).slice(0, 240), epoch })
let chain = poseDetector(weights, wasm, jersey)
  .then(async (basic) => {
    const strong = await webPlayers(players, ball).catch(() => null)
    const detect = strong ?? basic
    detect.jersey = basic.jersey
    // It learned from the poses of the stronger model only.
    if (strong) detect.roles = roleNet(roles)
    // Pay the first WASM inference cost before accepting live frames.
    // No warm-up input reaches the game, its counters or the event stream.
    await detect(new Uint8ClampedArray(width * height * 4))
    game = new PlayDetector({ detect })
    send({ type: 'ready', players: strong ? 'gpu' : 'basic' })
  })
  .catch(fail)

async function receive({ type, epoch: run, ms, pixels, blocked, poseInterval, pending }) {
  if (!game) return
  if (type === 'reset') {
    epoch = run
    game.reset()
    game.poseInterval = poseInterval || 94
    return
  }
  if (run !== epoch) return
  if (type === 'stop') {
    send({ type: 'done', epoch })
    return
  }
  if (type === 'break') {
    game.block(ms, blocked, false)
    return
  }
  if (type !== 'frame') return
  const result = await game.scan(ms, pixels, blocked, pending)
  send({ type: 'observed', epoch, result })
}

globalThis.onmessage = ({ data }) => {
  chain = chain.then(() => receive(data)).catch(fail)
}
