// Reconcile game 13197 outside of the detector. Only this offline fixture
// builder sees the play feed. All source offsets are zero based.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { buildFeed, checkPlayerTotals } from './build-lmbp-reference.mjs'

const names = { away: '마리네로스 데 카라보보', home: '세나도레스 데 카라카스' }
const notes = [
  '리그 이닝 합계와 중계 종료표는 5–6입니다. 마지막 플레이의 5–7과 개인 기록의 중복 1점은 별도 표시합니다.',
  'Gabriel Rodriguez 득점과 Felipe Rivero 실점은 원자료 3·2점에서, 실제 득점 주자와 종료표에 맞춘 대조용 2·1점으로 조정했습니다.',
  'Luis Sardiñas의 3타점은 리그 합계를 따릅니다. 7회 2점과 끝내기 1점으로 나눈 값은 비교용 배분입니다.',
  'Yefri Pérez는 리그 명단에서 23번이지만 중계 자막과 유니폼에서 확인한 41번으로 대조합니다.',
  '5회초 첫 세 타석은 송출 공백 중의 리그 기록입니다. 영상에서 확인한 투구로 계산하지 않습니다.'
]
function person(club, name) {
  const result = Object.values(club.players).filter((p) => p.person.fullName === name)
  assert.equal(result.length, 1, name)
  return result[0]
}
export function marinerosBook(feed) {
  const response = structuredClone(feed.response)
  const { plays, linescore, boxscore } = response.liveData
  const a = plays.allPlays
  assert.equal(a.length, 87)
  assert.deepEqual(
    ['away', 'home'].map((s) => linescore.teams[s].runs),
    [5, 6]
  )
  const { home, away } = boxscore.teams
  // The last play lists one scorer and a batter at first. The final
  // inning totals and the two independent FINAL panels both show 5–6.
  assert.deepEqual([a[85].result.homeScore, a[86].result.homeScore], [5, 7])
  assert.equal(a[86].result.eventType, 'field_error')
  assert.deepEqual(
    a[86].runners.map((r) => [r.details.runner.fullName, r.movement.end]),
    [
      ['Gabriel Rodriguez', 'score'],
      ['Luis Sardiñas', '1B']
    ]
  )
  const bat = person(home, 'Gabriel Rodriguez').stats.batting
  const arm = person(away, 'Felipe Rivero').stats.pitching
  assert.deepEqual([bat.runs, arm.runs, arm.earnedRuns], [3, 2, 0])
  a[86].result.homeScore = 6
  bat.runs = 2
  arm.runs = 1
  a[86].reviewNote = '종료표와 주자 기록에 따라 1점 반영. 원자료에 홈 7점으로 기재.'
  const locate = (i, name, end) => {
    const r = a[i].runners.find((p) => p.details.runner.fullName === name)
    assert.equal(r?.movement.end, end, i + ' ' + name)
    return r
  }
  const move = (i, name, from, to) => {
    locate(i, name, from).movement.end = to
    a[i].reviewNote = '다음 타석 전 중계와 주자 표시 대조'
  }
  // A forced out has a separate, incomplete runner list. The run appears
  // on the first record only. Take the out count from the second one.
  a[6].runners.push(structuredClone(locate(5, 'Yoel Yanqui', 'score')))
  move(6, 'Angel Aguilar', '2B', '3B')
  a[5].reviewNote = '야수선택과 포스 아웃을 한 타석으로 연결. 득점자는 첫 행에서 확인.'
  move(7, 'Angel Aguilar', '2B', '3B')
  move(7, 'Johan Lopez', '1B', '2B')
  move(11, 'Kelvin Meleán', '2B', '3B')
  move(21, 'Yoel Yanqui', '2B', '3B')
  move(28, 'Rayder Ascanio', '2B', '3B')
  // No broadcast during the first three trips of the fifth. A preceding
  // single, a run described on the double, and the following sacrifice
  // account for two runs. E is not a base. Third is a reconstruction.
  const score = structuredClone(locate(40, 'Bryant Flete', '1B'))
  score.movement.end = 'score'
  a[41].runners.push(score)
  move(41, 'Jose Sanabria', 'E', '3B')
  a[41].reviewNote = '송출 공백. 2루타 후 실책 표기와 다음 희생플라이에 근거해 3루 대기로 추정.'
  for (const i of [40, 42]) a[i].reviewNote = '송출 공백 · 리그 기록'
  const extra = structuredClone(locate(66, 'Kelvin Meleán', '3B'))
  extra.movement.end = 'score'
  a[67].runners.push(extra)
  move(67, 'Gabriel Rodriguez', '2B', '3B')
  a[67].reviewNote = '만루에서 2점 증가. 주자 행에 빠진 3루 주자 득점은 팀 점수와 개인 득점으로 대조.'
  move(72, 'Deivi Muñoz', 'E', '2B')
  for (const i of [73, 74]) {
    a[i].runners.push(structuredClone(locate(72, 'Deivi Muñoz', '2B')))
    a[i].reviewNote = '8회초 주자 표시로 누락된 2루 주자 보완'
  }
  move(76, 'Micael Ramirez', '1B', '2B')
  assert.equal(person(away, 'Johan Lopez').stats.batting.sb, 1)
  assert.equal(person(home, 'Kelvin Meleán').stats.batting.sb, 2)
  assert.equal(person(away, 'Angel Aguilar').stats.batting.cs, 1)
  // Split steals already reflected in the subsequent base occupancy.
  // Keep the same batting slot, one completed PA, and the original outs.
  const steals = new Map([
    [7, 'Johan Lopez'],
    [10, 'Kelvin Meleán'],
    [11, 'Kelvin Meleán']
  ])
  plays.allPlays = a.flatMap((record, i) => {
    if (!steals.has(i)) return [record]
    const prior = a[i - 1]
    const runner = steals.get(i)
    const onBase = locate(i, runner, i === 11 ? '3B' : '2B')
    const stolen = {
      ...record,
      count: prior.count,
      result: { ...prior.result, eventType: i === 11 ? 'stolen_base_3b' : 'stolen_base_2b', event: 'SB' },
      runners: [
        onBase,
        ...prior.runners.filter(
          (r) => !r.movement.isOut && r.movement.end !== 'score' && r.details.runner.fullName !== runner
        )
      ],
      reviewNote:
        runner +
        ' · ' +
        (i === 11 ? '3루' : '2루') +
        ' 도루. 개인 도루와 중계 이동 대조.' +
        (i === 10 ? ' 삼진과 같은 투구에서 발생.' : '')
    }
    return [stolen, record]
  })
  const ref = buildFeed(response, {
    team: names,
    gameId: 13197,
    date: '2026-05-24',
    ids: [10037, 10032],
    notes
  })
  const yefri = ref.batters.find((b) => b.name === 'Yefri Pérez')
  assert.equal(yefri.no, '23')
  yefri.bookNo = yefri.no
  yefri.no = '41'
  checkMarinerosBook(ref)
  return ref
}

export function checkMarinerosBook(ref) {
  const { events, batters, pitchers, game } = ref
  checkPlayerTotals(ref)
  assert.equal(events.filter((e) => e.completedPA).length, 78)
  assert.equal(events.filter((e) => e.code === 'CS').length, 1)
  assert.equal(events.filter((e) => e.code === 'SB').length, 3)
  for (const side of ['away', 'home']) {
    const bats = batters.filter((b) => b.team === game[side]),
      arms = pitchers.filter((p) => p.team === game[side])
    const sum = (rows, key) => rows.reduce((s, b) => s + b[key], 0)
    assert.equal(sum(bats, 'hits'), 10)
    assert.equal(sum(bats, 'runs'), game.score[side === 'away' ? 0 : 1])
    assert.equal(sum(arms, 'runs'), game.score[side === 'away' ? 1 : 0])
    assert.equal(sum(arms, 'pitches'), side === 'away' ? 164 : 137)
    assert.equal(sum(arms, 'outs'), side === 'away' ? 24 : 27)
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , input, out] = process.argv
  if (!input || !out) throw Error('node tests/build-marineros-reference.mjs 공개경기.json 대조표.json')
  const ref = marinerosBook(JSON.parse(readFileSync(input)))
  writeFileSync(out, JSON.stringify(ref, null, 2) + '\n')
  console.log(ref.game.date, ref.game.score, ref.batters.length, ref.pitchers.length, ref.events.length)
}
