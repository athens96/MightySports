import { RecordBook } from '../public/record.mjs'
import { emptyVision } from '../public/observations.mjs'
import { parseLineup } from '../public/lineup.mjs'

export const lineup = parseLineup('P,김도윤,17\n1,이정수,0', '4,한이준,00\n5,박건우,7')
export const board = {
  kind: 'score',
  away: 2,
  home: 2,
  inning: 9,
  counts: [1, 1, 1],
  graphics: { side: 'home', slot: 4, batter: '한이준', pitcher: '김도윤', bases: 2 }
}
export function feed(book, start, end, patch = {}) {
  const { graphics, ...data } = patch
  for (let ms = start; ms < end; ms += 250)
    book.feed(ms, { ...board, ...data, graphics: { ...board.graphics, ...graphics } })
}
export function action(id, ms, kind = 'pitch', related) {
  const signals = {
    pitch: 'plateFlight',
    swing: 'wristTurn',
    inplay: 'cutToField',
    run: 'bodyTravel',
    throw: 'awayFromPlayer',
    repeat: 'repeated',
    contact: 'outgoing'
  }
  return {
    id,
    ms,
    kind,
    related,
    view: 'plate',
    startMs: ms - 100,
    endMs: ms + 100,
    confirmed: ms + 200,
    signals: [signals[kind]],
    ball:
      kind === 'pitch'
        ? [
            { ms: ms - 100, x: 430, y: 227 },
            { ms, x: 462, y: 229 },
            { ms: ms + 100, x: 498, y: 240 }
          ]
        : [],
    player: []
  }
}

export function gameBook() {
  const book = new RecordBook()
  feed(book, 0, 1750)
  feed(book, 1750, 4750, { counts: [1, 2, 1] })
  feed(book, 4750, 6000, { counts: [0, 0, 2], graphics: { call: 'K', slot: 5, batter: '박건우' } })
  feed(book, 6000, 9000, { counts: [0, 0, 2], graphics: { slot: 5, batter: '박건우' } })
  feed(book, 9000, 11000, {
    home: 4,
    counts: [0, 0, 2],
    graphics: { slot: 5, batter: '박건우', call: 'HR', bases: 0 }
  })
  feed(book, 11000, 13000, {
    home: 4,
    counts: [0, 0, 2],
    graphics: { slot: 5, batter: '박건우', final: true, bases: 0 }
  })
  const vision = emptyVision()
  vision.stats.frames = 375
  vision.events = [
    action(1, 1000),
    action(2, 4000),
    action(3, 4300, 'swing', 2),
    action(4, 6750),
    action(5, 7000, 'swing', 4),
    action(6, 7500, 'inplay', 4),
    action(7, 8000, 'run', 4)
  ]
  return { book, vision }
}
export function dataFor(book, vision, players = lineup) {
  return {
    ...book.report(),
    teams: { away: '나루', home: '해솔' },
    analysis: { tracks: [], plays: [], vision, lineup: structuredClone(players) }
  }
}
export function gameData() {
  const { book, vision } = gameBook()
  return dataFor(book, vision)
}

export function estimateData({
  balls = 1,
  strikes = 2,
  outs = 1,
  from = 0,
  to = 0,
  runs = 0,
  field = false,
  breakAt,
  repeat,
  newCount = 0
} = {}) {
  const book = new RecordBook()
  feed(book, 0, 6000, { counts: [balls, strikes, 0], graphics: { bases: from } })
  if (breakAt) book.feed(6000, { kind: breakAt })
  feed(book, breakAt ? 6250 : 6000, 10000, {
    counts: [newCount, 0, outs],
    home: 2 + runs,
    graphics: { batter: '박건우', slot: 5, bases: to }
  })
  const p = action(1, 2000)
  p.ball.splice(1, 0, { ms: 1950, x: 446, y: 229 })
  const path = (x) => p.ball.map(({ ms }) => ({ ms, x, y: 245, joints: Array(24).fill(-1) }))
  p.player = path(378)
  p.platePlayers = { batter: path(509), catcher: path(570) }
  const events = [p]
  if (repeat) events.push(action(2, 4400, repeat))
  const follow = [
    {
      pitchId: 1,
      ms: 2000,
      known: 5267,
      cut: field ? 2900 : null,
      plateMs: field ? 183 : 2400,
      fieldMs: field ? 1720 : 0,
      samples: 79
    }
  ]
  const vision = emptyVision()
  vision.stats.frames = 300
  return dataFor(book, { ...vision, events, follow })
}
