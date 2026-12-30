// The example provides camera geometry and a separate answer sheet, never live readings.
export const demo = {
  anchor: [38 / 960, 38 / 540, 108 / 960, 82 / 540],
  away: [162 / 960, 37 / 540, 50 / 960, 38 / 540],
  home: [162 / 960, 82 / 540, 50 / 960, 38 / 540],
  inning: [225 / 960, 55 / 540, 49 / 960, 45 / 540],
  balls: [74 / 960, 140 / 540, 72 / 960, 20 / 540],
  strikes: [74 / 960, 164 / 540, 48 / 960, 20 / 540],
  outs: [74 / 960, 188 / 540, 48 / 960, 20 / 540]
}

export const answerSheet = [
  '00:04,2,2,7,0,1,1',
  '00:08,3,2,7,0,0,1',
  '00:14,3,2,8,1,1,0',
  '00:19,3,4,8,0,0,1',
  '00:23,3,4,9,0,0,0'
].join('\n')

const region = (x, y, w, h) => [x / 960, y / 540, w / 960, h / 540]
export const practice = {
  referenceMs: 3500,
  teams: { away: '나루', home: '해솔' },
  lineup: [
    { side: 'away', slot: 'P', name: '김도윤', no: '17' },
    { side: 'home', slot: 4, name: '한이준', no: '27' },
    { side: 'home', slot: 5, name: '박민수', no: '00' }
  ],
  boxes: {
    anchor: region(697, 49, 70, 72),
    away: region(775, 50, 33, 34),
    home: region(775, 87, 33, 33),
    inning: region(818, 50, 36, 38),
    side: region(820, 91, 32, 24),
    bases: region(860, 45, 76, 41),
    balls: region(853, 103, 30, 12),
    strikes: region(889, 103, 20, 12),
    outs: region(915, 103, 20, 12),
    slot: region(697, 135, 26, 35),
    batter: region(722, 135, 80, 35),
    pitcher: region(849, 135, 80, 35),
    batterNo: region(758, 168, 34, 29),
    pitcherNo: region(885, 168, 34, 29),
    call: region(832, 213, 84, 42),
    final: region(785, 214, 144, 41)
  }
}
