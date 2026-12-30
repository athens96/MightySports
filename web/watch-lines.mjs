// Two lines beside the mini pitch, in the same place for every sport: what is
// being played now, and where to look next. Everything comes from the current
// scene. When a scene has no readable play, the caller shows waitingLine alone.
export const waitingLine = '다음 장면 기다리는 중'
export const rowNames = { now: '지금 전술', next: '다음에 볼 곳' }

// The screen before a match has one button in every sport, and it names what
// comes next. Reading a video without watching it is still an analysis.
export const setupWords = (watching, analyse = '분석 시작') =>
  watching ? { title: '관전 준비', start: '관전 시작' } : { title: '분석 준비', start: analyse }

// Reasons a viewer can see for themselves on the broadcast. Anything else is
// the analyser waiting for players or the ball, which is not a comment.
const onAir =
  /광고|제외|이탈|카메라 전환|장면 전환|이닝 사이|휴식|신호|중단|종료|일시 ?정지|분석 정지|분석 재개|끊|리플레이|반복 화면|경기 외|경기 화면/
export const broadcastWait = (wait) => (wait && onAir.test(wait) ? wait : '')
export const publicWait = (wait) => broadcastWait(wait) || waitingLine

// The reader has a picture but has not decided what it shows. Its own notes on
// that are for the analysis screen. The answer to an earlier question is
// different: that one was confirmed.
const deciding = /확인 중|미확인|보류/
export const undecided = (cue) => !!cue && !cue.reply && (!!cue.inconclusive || deciding.test(cue.phase || ''))
// Between two pitches to the same batter nothing is missing: the last play was
// confirmed and the next one has not begun. Every other wait is lost evidence.
export const lacking = (cue) =>
  undecided(cue) || (!!cue?.wait && !(cue.soft && cue.wait === '다음 동작 대기'))
export const settledState = (state) => (deciding.test(state || '') ? '' : state)
// How a position was measured is an analysis note. That it is an estimate is not.
export const plainCaption = (value) =>
  (value || '').replace(/자동 투영|경기장 선 보정/, '위치 추정').replace('위치 추정 · 위치 추정', '위치 추정')

const searching = /확인 중|이동 확인|관측|기준점|추적|대기$|근처 움직임|화면 속 두 선수|선수의 (위치|간격)/
const renamed = {
  '공격 방향 미설정': '공격 전개',
  '수비 간격 확인': '수비 간격',
  '베이스라인 부근': '베이스라인 대기',
  '네트 근처': '네트 앞 대기',
  '전진 구간': '네트 쪽 전진',
  '후속 주루 움직임': '이어지는 주루',
  '종료 자막': '경기 종료'
}
export const plainPhase = (phase) => renamed[phase] || phase

// The first matching row wins, so specific plays come before broad ones.
const plays = {
  soccer: [
    [/득점|실점/, '골로 이어진 장면이에요.', '다시 시작할 때 어느 팀이 먼저 압박하는지 보세요.'],
    [/슈팅|골문/, '골문을 향한 마무리예요.', '튀어나온 공에 누가 먼저 붙는지 보세요.'],
    [/원투/, '짧게 주고 앞으로 뛰어 다시 받는 움직임이에요.', '공을 준 선수가 수비 뒤로 빠지는 길을 보세요.'],
    [/세트피스|수비벽|프리킥|정지된 공/, '공을 세워 두고 자리를 잡는 장면이에요.', '벽 옆과 먼 쪽 골대로 뛰는 선수를 보세요.'],
    [/수비 전환.*회수/, '잃은 공을 곧바로 되찾았어요.', '상대가 돌아서기 전에 열리는 앞쪽 패스 길을 보세요.'],
    [/수비 전환.*전진|전진 허용/, '상대가 첫 압박을 넘어 앞으로 나와요.', '뒤로 물러나는 수비 사이의 패스 길을 보세요.'],
    [/수비 전환/, '공을 잃자마자 압박할지 물러날지 갈리는 순간이에요.', '첫 압박 뒤로 빠지는 패스 길을 보세요.'],
    [/침투|라인 돌파|라인 우회|추월|래핑/, '수비 뒤로 뛰어드는 움직임이에요.', '따라가는 수비와 그 옆으로 넣을 패스 길을 보세요.'],
    [/폭 축소/, '좌우를 좁혀 가운데 패스 길을 막아요.', '비어 있는 반대편 측면으로 가는 패스를 보세요.'],
    [/간격 축소/, '앞뒤 간격을 좁혀 사이 공간을 막아요.', '압박하러 올라온 수비 뒤로 넘기는 패스를 보세요.'],
    [/확대|넓/, '서로 벌려 서서 패스 길을 넓혀요.', '벌어진 선수 사이로 들어가는 패스를 보세요.'],
    [/동반 이동/, '팀 전체가 한쪽으로 움직여 공간을 좁혀요.', '반대편에 남은 선수에게 가는 패스 길을 보세요.'],
    [/압박|견제|경합|좁/, '수비가 공 쪽으로 붙어 패스 길을 좁혀요.', '압박하러 나온 수비 뒤로 비는 길을 보세요.', true],
    [/전환|반대편/, '몰린 수비를 피해 반대편으로 옮기는 공격이에요.', '공이 넘어간 쪽에 수비가 얼마나 빨리 붙는지 보세요.'],
    [/역습|전진|진입|돌파/, '수비가 돌아오기 전에 앞으로 나가는 공격이에요.', '돌아오는 수비보다 먼저 열리는 패스 길을 보세요.'],
    [/지원|짧은|삼각|선택지|패스|연결/, '가까운 동료들이 짧은 패스 길을 만들어요.', '수비가 어느 길을 먼저 막는지 보세요.', true],
    [/./, '공을 돌리며 수비가 비운 자리를 찾아요.', '공에 붙는 첫 수비와 그 옆 패스 길을 보세요.', true]
  ],
  basketball: [
    [/소유권 전환/, '공격권이 넘어갔어요.', '골밑으로 먼저 돌아가는 수비와 앞서 뛰는 동료를 보세요.'],
    [/픽앤롤/, '스크린을 건 선수가 골밑으로 빠져요.', '수비 둘이 공에 붙으면 비는 골밑과 반대편 코너를 보세요.'],
    [/픽앤팝/, '스크린을 건 선수가 바깥으로 빠져요.', '수비가 따라 나올 때 비는 골밑을 보세요.'],
    [/스크린|스위치/, '동료가 몸으로 길을 막아 수비를 떼어 내요.', '수비 둘이 공에 몰릴 때 비는 동료를 보세요.'],
    [/기브앤고/, '공을 주고 곧바로 골밑으로 뛰어요.', '도와주러 온 수비가 비운 자리를 보세요.'],
    [/킥아웃|바깥으로/, '안쪽에 몰린 수비 밖으로 공을 뺐어요.', '수비가 뛰어나올 때 옆 동료가 비는지 보세요.'],
    [/속공/, '수비가 자리 잡기 전에 빠르게 공격해요.', '골밑을 먼저 막는 수비와 빈 옆자리를 보세요.'],
    [/백코트/, '뒤에서 공을 몰아 공격을 시작해요.', '하프라인을 넘을 때 수비가 어디서 기다리는지 보세요.'],
    [/슛/, '슛을 노리는 움직임이에요.', '반대편에서 리바운드하러 들어오는 선수를 보세요.'],
    [/페인트존|림|골밑/, '골밑으로 파고들어 수비를 안으로 모아요.', '안으로 몰린 수비 뒤, 바깥의 빈자리를 보세요.'],
    [/간격 확대/, '서로 벌려 서서 수비를 넓게 끌어내요.', '벌어진 수비 사이로 파고들 자리를 보세요.'],
    [/간격 축소/, '좁게 모여 가운데에서 길을 찾아요.', '비어 있는 바깥 코너를 보세요.'],
    [/압박/, '공 앞에 수비가 바짝 붙었어요.', '도와주러 온 수비가 비운 자리를 보세요.', true],
    [/반대편|추가 패스|패스|수신/, '공을 돌려 수비를 움직이게 해요.', '공 반대편에서 수비가 늦는 자리를 보세요.', true],
    [/수비/, '수비가 골밑과 공 사이를 지켜요.', '공 쪽으로 도우러 갈 때 비는 반대편을 보세요.', true],
    [/./, '수비를 움직여 빈자리를 찾는 공격이에요.', '공 쪽으로 수비가 쏠릴 때 비는 반대편을 보세요.', true]
  ],
  tennis: [
    [/서브와 리턴/, '서브가 돌아와 첫 공격이 시작돼요.', '서브한 선수가 어디서 다음 공을 치는지 보세요.'],
    [/리턴/, '서브를 받아 랠리를 시작해요.', '리턴한 선수가 가운데로 돌아오는지 보세요.'],
    [/서브/, '서브로 상대를 한쪽으로 끌어내요.', '서브 뒤 첫발이 어느 쪽으로 가는지 보세요.'],
    [/포치/, '앞에 선 선수가 가운데로 나와 공을 끊어요.', '비워 둔 옆자리로 공이 오는지 보세요.'],
    [/네트 접근|네트 쪽/, '네트로 다가가 상대의 시간을 줄여요.', '빈 옆줄과 머리 위로 오는 공을 보세요.'],
    [/두 명 네트|네트 앞/, '네트 앞을 지키며 각도를 좁혀요.', '머리 위로 넘기는 공과 뒤로 돌아가는 발을 보세요.'],
    [/전위/, '한 명은 네트, 한 명은 뒤를 맡았어요.', '앞에 선 선수가 가운데로 움직이는 순간을 보세요.'],
    [/두 명 후위/, '두 선수가 뒤에서 넓게 받아요.', '두 선수 사이로 오는 공을 누가 맡는지 보세요.'],
    [/다운더라인|직선/, '옆줄을 따라 곧게 보낸 타구예요.', '치고 난 선수가 가운데로 돌아오는지 보세요.', true],
    [/크로스/, '대각선으로 보내 상대를 바깥으로 끌어내요.', '치고 난 선수가 가운데로 돌아오는지 보세요.', true],
    [/복귀/, '바깥에서 가운데로 돌아왔어요.', '상대가 비어 보이는 쪽으로 방향을 바꾸는지 보세요.'],
    [/바깥쪽 이동/, '한쪽으로 크게 움직여 공을 따라가요.', '치고 나서 가운데로 돌아오는지 보세요.'],
    [/바깥으로/, '가운데에서 바깥쪽으로 각도를 만들어요.', '끌려 나간 상대가 가운데로 돌아오는지 보세요.', true],
    [/중앙|가운데/, '가운데로 보내 상대의 각도를 줄여요.', '누가 먼저 옆으로 방향을 바꾸는지 보세요.', true],
    [/./, '뒤쪽에서 다음 타구를 기다려요.', '상대가 치는 순간 첫발이 어느 쪽으로 가는지 보세요.']
  ],
  baseball: [
    [/종료/, '경기가 끝났어요.', ''],
    [/동점|역전|리드|추가/, '주자가 들어와 점수가 바뀌었어요.', '다음 타자가 이어서 출루하는지 보세요.'],
    [/두 아웃/, '두 아웃이라 주자는 타구를 보자마자 뛸 수 있어요.', '주자의 첫발과 외야에서 홈으로 오는 송구를 보세요.'],
    [/병살/, '땅볼 하나로 두 명이 잡힐 수 있어요.', '공을 잡은 수비가 2루로 먼저 던지는지 보세요.'],
    [/땅볼/, '내야로 굴러간 공을 1루로 던지는 장면이에요.', '타자의 발과 1루 송구 중 어느 쪽이 빠른지 보세요.'],
    [/번트/, '배트를 눕혀 수비를 앞으로 끌어내요.', '공을 잡은 수비가 1루와 2루 중 어디로 던지는지 보세요.'],
    [/2루 접근$/, '주자가 2루로 뛰고 있어요.', '베이스에 들어간 수비와 송구가 만나는 순간을 보세요.'],
    [/2루/, '주자가 2루로 향하고 수비가 베이스를 맡아요.', '베이스에 들어간 수비와 송구가 만나는 순간을 보세요.'],
    [/슬라이딩/, '주자가 베이스로 몸을 던졌어요.', '수비의 글러브와 주자의 발 중 무엇이 먼저인지 보세요.'],
    [/타자 출발|타자 주루/, '타자가 1루로 뛰기 시작했어요.', '공을 잡은 수비가 어느 베이스로 던지는지 보세요.'],
    [/1루 쪽 주루/, '주자가 1루 쪽으로 뛰고 있어요.', '송구가 도착할 때 주자의 발이 어디인지 보세요.'],
    [/1루/, '1루에서 주자와 송구가 겨루는 장면이에요.', '송구가 도착할 때 주자의 발이 어디인지 보세요.'],
    [/송구/, '수비가 공을 던졌어요.', '공이 향하는 베이스와 그쪽으로 뛰는 선수를 함께 보세요.'],
    [/타석에서 나간|타구/, '배트에 맞은 공이 필드로 나갔어요.', '타자의 첫발과 공을 잡으러 가는 수비를 보세요.'],
    [/주루|주자 움직임/, '주자가 다음 베이스로 뛰고 있어요.', '공을 잡은 수비가 던지는 베이스를 보세요.'],
    [/스윙/, '타자가 배트를 휘둘렀어요.', '맞았다면 타자의 첫발과 내야수의 송구를 보세요.'],
    [/투구/, '투수가 공을 던지는 순간이에요.', '타자가 치면 1루로 떼는 첫발을 보세요.'],
    [/풀카운트/, '다음 공 하나로 타석이 끝날 수 있어요.', '투구와 함께 출발하는 주자와 포수의 송구를 보세요.'],
    [/스트라이크/, '투수가 유리한 카운트예요.', '맞힌 공이 어느 내야수에게 가고 1루로 던지는지 보세요.'],
    [/볼/, '타자가 노릴 공을 고르기 좋은 카운트예요.', '치고 나서 1루로 떼는 첫발을 보세요.'],
    [/./, '투수와 타자가 다음 공을 준비해요.', '타구가 나오면 타자의 첫발과 1루 송구를 보세요.']
  ]
}

const seen = (p) =>
  p && !p.estimated && !p.outside && Array.isArray(p.xy) && p.xy.length === 2 && p.xy.every(Number.isFinite)
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const inside = (xy, size) =>
  Array.isArray(xy) && Array.isArray(size) && xy.every((v, i) => Number.isFinite(v) && v >= 0 && v <= size[i])

// Distances only exist on a calibrated pitch, never on a raw camera picture.
function positions(cue) {
  const board = cue.board
  if (!board || board.screen || !Array.isArray(board.size)) return
  const players = (board.players || []).filter(seen)
  return { ...board, players, holder: players.find((p) => p.id === board.owner) }
}

function pressure(cue) {
  const { holder, players } = positions(cue) || {}
  if (!holder) return
  const rivals = players.filter((p) => p.side && p.side !== holder.side && p.side !== '?')
  if (rivals.length < 3) return
  const nearest = Math.min(...rivals.map((p) => gap(p.xy, holder.xy)))
  if (nearest <= 2.2) return { now: '공을 가진 선수에게 수비가 바로 붙었어요.' }
  if (nearest >= 6) return { now: '공을 가진 선수 앞에 붙은 수비가 없어요.', next: '수비가 나오기 전에 앞쪽 패스 길을 고르는지 보세요.' }
}

// The side of the court with the ball, and whoever that leaves alone.
function shiftedCourt(cue) {
  const court = positions(cue)
  const { holder, players, size } = court || {}
  if (!holder) return
  const middle = size[1] / 2
  const ball = inside(court.ball, size) ? court.ball : holder.xy
  const toward = ball[1] - middle
  if (Math.abs(toward) < 1.5) return
  const near = (p) => (p.xy[1] - middle) * Math.sign(toward) > -0.6
  const defenders = players.filter((p) => p.side && p.side !== holder.side && p.side !== '?')
  if (defenders.length < 4) return
  const shifted = defenders.filter(near).length / defenders.length >= 0.75
  const open = players.filter(
    (p) => p.side === holder.side && p !== holder && !near(p) && defenders.every((d) => gap(d.xy, p.xy) >= 3)
  )
  return { shifted, open }
}
export function defenceShift(cue) {
  const read = shiftedCourt(cue)
  return read && { shifted: read.shifted, open: read.open[0]?.id }
}

function weakSide(cue) {
  const read = defenceShift(cue)
  if (!read?.shifted) return
  return {
    now: '수비가 공 쪽으로 쏠렸어요.',
    next: read.open != null ? '공 반대편에 혼자 남은 동료를 보세요.' : '공 반대편 코너가 비는지 보세요.',
    force: read.open != null
  }
}

function recovery(cue) {
  const hit = cue.board?.contact
  if (!hit || cue.side !== hit.side) return
  const court = positions(cue)
  const hitters = court?.players.filter((p) => p.side === hit.side) || []
  if (hitters.length !== 1) return
  const off = Math.abs(hitters[0].xy[1] - court.size[1] / 2)
  if (off >= 2.2) return { next: '친 선수가 아직 옆줄 쪽이에요. 가운데로 돌아오는지 보세요.', force: true }
  if (off <= 1.2) return { next: '친 선수는 가운데로 돌아왔어요. 상대가 어느 쪽을 노리는지 보세요.', force: true }
}

// With nobody on, or when the bases could not be read, no runner is promised.
function onBase(cue) {
  const bases = cue.diamondState?.bases
  if (bases && /동점|역전|리드|추가/.test(cue.phase)) return { next: '다음 타자와 남은 주자의 출발 자리를 보세요.', force: true }
  const full = /풀카운트/.test(cue.phase)
  if (full ? bases : bases !== 0 || !/두 아웃/.test(cue.phase)) return
  return {
    now: full ? '' : '두 아웃에 주자가 없어 타자부터 살아 나가야 해요.',
    next: '치고 나서 1루로 떼는 첫발과 내야 송구를 보세요.',
    whole: true
  }
}

const measured = { soccer: pressure, basketball: weakSide, tennis: recovery, baseball: onBase }

function looseBall(cue) {
  // Nobody is known to have the ball. Say only what the players' places show,
  // and only when most of both teams are in the picture.
  const { players = [], size } = positions(cue) || {}
  if (!cue.soft || !/공을 잡은 선수/.test(cue.wait || '') || players.length < 8) return null
  const high = players.filter((p) => p.xy[1] > size[1] / 2).length
  if (Math.max(high, players.length - high) / players.length < 0.75) return null
  return {
    side: '',
    title: '한쪽 밀집',
    now: '선수들이 코트 한쪽에 몰려 반대편 패스 길이 넓어요.',
    next: '공이 반대편으로 넘어갈 때 누가 먼저 움직이는지 보세요.'
  }
}

export function tacticRead(cue, sport) {
  if (!cue || (cue.wait && !cue.soft)) return null
  const story = sport === 'soccer' && cue.playStory
  const table = plays[sport] || plays.soccer
  if (story?.lead) {
    const row = table.find(([pattern]) => pattern.test(story.title || ' '))
    // The number of players in view changes from frame to frame. The movement
    // is the point, not the count.
    const lead = story.lead.replace(/^(\d+명 중 )?\d+명이 /, '여러 선수가 ')
    const point = [story.good, story.caution].find((line) => line && line !== story.lead)
    const now = point && lead.length + point.length <= 80 ? lead + ' ' + point : lead
    const other = [story.good, story.caution].find((line) => line && !now.includes(line))
    const next = other && now.length + other.length <= 115 ? other : row[2]
    return { side: story.side, title: story.title, now, next, timed: !!story.shape }
  }
  if (cue.wait) return sport === 'basketball' ? looseBall(cue) : null
  if (!cue.phase || undecided(cue) || searching.test(cue.phase)) return null
  const title = plainPhase(cue.phase)
  const received = sport === 'tennis' && / 대응$/.test(title)
  const row = table.find(([pattern]) => pattern.test(title))
  const [, now, next, open] = row
  if (received)
    return {
      side: cue.side,
      title,
      now: /다운더라인/.test(title) ? '옆줄로 곧게 온 공을 받아요.' : /크로스/.test(title) ? '대각선으로 온 공을 받아요.' : '상대가 보낸 공을 받아요.',
      next: '받은 선수가 어느 쪽으로 되받는지 보세요.'
    }
  const live = measured[sport]?.(cue)
  return {
    side: cue.side,
    title,
    now: ((open || live?.whole) && live?.now) || now,
    next: ((open || live?.whole || live?.force) && live?.next) || next
  }
}

// Who a sentence is about. Only wording that belongs to one person is listed,
// with the place where the reader keeps that person. An answer of undefined
// means the words name somebody who cannot be told apart in this scene.
const pin = (title) => (cue) => {
  const ids = new Set((cue.board?.pins || []).filter((p) => p.title === title && p.id != null).map((p) => p.id))
  return ids.size === 1 ? [...ids][0] : undefined
}
const holder = (cue) => cue.board?.owner
const alone = (cue) => {
  const open = shiftedCourt(cue)?.open
  return open?.length === 1 ? open[0].id : undefined
}
const atNet = (cue) => {
  const court = positions(cue)
  const pair = court?.players.filter((p) => p.side === cue.side) || []
  const [front, back] = pair
    .map((p) => ({ id: p.id, off: Math.abs(p.xy[0] - court.size[0] / 2) }))
    .sort((a, b) => a.off - b.off)
  return pair.length === 2 && back.off - front.off >= 3 ? front.id : undefined
}
const people = {
  soccer: [
    [/공을 (가진|잡은) (선수|상대)/, holder],
    [/반대편.{0,14}동료/, pin('반대편 동료')],
    [/쪽은 어때요|에게 내줄까요|쪽으로 줄 수 있을까요/, pin('패스 후보')],
    [/쪽을 거쳐/, pin('거칠 동료')],
    [/옆 동료와의 사이|동료가 보여도 길목/, pin('받을 동료')],
    // The one who gave the ball away and ran is also the one who got it back.
    [/공을 준 선수|처음 패스한 선수|주고 (다시 |나서 바로 )?뛰었죠|주고 뛰니까/, (cue) => (/^원투패스/.test(cue.phase || '') ? pin('받은 선수')(cue) : undefined)],
    [/(공을|패스를) 보낸 선수/, pin('보낸 선수')],
    [/^받은 선수/, pin('받은 선수')],
    [/뛰어간 동료|안쪽으로 뛰는 선수|안으로 뛴 선수|바깥(으로|을) 돌아/, pin('침투')],
    [/동료가 (올라왔|앞서 나왔)/, pin('앞선 선수')],
    [/^(한 선수가|상대 한 명이)/, (cue) => cue.playStory?.runner]
  ],
  basketball: [
    [/혼자 남은 동료/, alone],
    [/막아 준 선수|스크린을 건 선수|동료가 몸[을으]/, pin('스크리너')],
    [/공을 (가진|잡은) (선수|상대)/, holder],
    [/패스한 선수/, pin('보낸 선수')],
    [/여유 있는 동료를 잘 찾았/, pin('받은 선수')],
    [/(쪽|동료)[은는] 어때요/, pin('패스 후보')],
    [/^한 선수가 림 쪽으로/, holder]
  ],
  tennis: [
    [/(^|먼저 )친 선수|치고 난 선수|서브(한| 넣은) 선수/, (cue) => cue.board?.contact?.from],
    [/(받은|받는|리턴한) 선수|끌려 나간 상대/, (cue) => cue.board?.contact?.to],
    [/앞에 선 선수|^전위가/, atNet],
    [/^바깥에서 .{0,8}돌아왔/, pin('복귀')],
    [/^한쪽으로 크게 움직/, pin('바깥쪽')]
  ],
  // The mini park keeps no numbers between shots, but it knows every role.
  baseball: [
    [/다음 타자/, () => undefined],
    [/(?<!다음 )타자/, () => 'batter'],
    [/투수/, () => 'pitcher'],
    [/(?<!타자 )주자(?!가 없)/, () => 'runner']
  ]
}
const someone = /선수|동료|야수|타자|주자|상대 한 명/

// The first sentence that mentions a person decides. A later one must not
// lend its player to it, or the viewer would follow the wrong shirt.
export function pointedPlayer(lines, cue, sport) {
  for (const line of lines)
    for (const sentence of (line || '').split(/(?<=[.?!])\s+/).reverse()) {
      const named = (people[sport] || []).filter(([words]) => words.test(sentence))
      if (!named.length && !someone.test(sentence)) continue
      const ids = new Set(named.map(([, find]) => find(cue)))
      const [id] = ids
      if (ids.size !== 1 || id == null) return null
      if (sport === 'baseball') return { role: id }
      return { id, holding: named.some(([, find]) => find === holder) }
    }
  return null
}

// What is left to say once some sentences are already on the card.
export const unsaid = (line, shown) =>
  (line || '').split(/(?<=[.?!])\s+/).filter((sentence) => sentence && !shown.includes(sentence)).join(' ')

const shortest = 2.4
const rest = 0.8

// A reading stays up long enough to finish the sentence, but only while the
// scene can still be read. The waiting line then rests briefly, because a
// tracker drops the ball for a frame or two all the time and the card would
// flicker. A new major play does not wait.
export function steadyRead(cue, sport, previous, playing) {
  const read = tacticRead(cue, sport)
  const same =
    playing &&
    previous &&
    cue.t >= previous.seen &&
    cue.scene === previous.scene &&
    cue.period === previous.period &&
    cue.revision === previous.revision
  // `cue` is the picture the words were read from.
  const fresh = { read, cue, scene: cue.scene, period: cue.period, revision: cue.revision, since: cue.t, seen: cue.t }
  if (!read) return same && !broadcastWait(cue.wait) ? { ...fresh, last: previous.read?.title ?? previous.last } : null
  if (same && !previous.read) {
    const news = (cue.priority ?? 1) >= 2 && read.title !== previous.last
    return !news && cue.t - previous.since < rest ? previous : fresh
  }
  // readingFrame already times the sentences about a team shape.
  if (!same || read.timed || previous.read.timed) return fresh
  const urgent = (cue.priority ?? 1) >= 2 && read.title !== previous.read.title
  const unchanged = ['side', 'title', 'now', 'next'].every((key) => read[key] === previous.read[key])
  if (unchanged) return { ...previous, cue, seen: cue.t }
  if (!urgent && cue.t - previous.since < shortest) return { ...previous, seen: cue.t }
  return fresh
}
