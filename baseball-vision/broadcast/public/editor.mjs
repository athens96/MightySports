import { calibrate, calibrateEnding, exclusion, readBoard } from './vision.mjs'
import { graphicFields, occupied } from './lineup.mjs'
import { outcomes } from './analysis.mjs'
import { teamNameBoxes } from './graphics.mjs'

const names = {
  ...graphicFields,
  ...teamNameBoxes,
  anchor: '고정 팀명',
  away: '원정 점수',
  home: '홈 점수',
  inning: '이닝',
  ad: '광고 표식',
  balls: '볼',
  countDigits: '숫자 볼카운트',
  strikes: '스트라이크',
  outs: '아웃',
  video: '영상 영역'
}
const colors = {
  side: '#ffd461',
  slot: '#9fdfff',
  bases: '#f1ef60',
  batter: '#7bfbc2',
  batterNo: '#64ffda',
  pitcher: '#b6a6ff',
  pitcherNo: '#d9acff',
  awayPlayer: '#93e8ff',
  homePlayer: '#ffc57d',
  call: '#ffbe81',
  recap: '#efa7fd',
  season: '#80ccff',
  mph: '#f6cf6a',
  kmh: '#f6cf6a',
  pitchTally: '#90d9fc',
  rhe: '#c0ff93',
  linescore: '#ffc57d',
  final: '#fff',
  anchor: '#ffda78',
  away: '#8bd5ff',
  home: '#8bf5bb',
  inning: '#ffacf2',
  ad: '#ffb791',
  balls: '#68fc92',
  countDigits: '#f8ed96',
  strikes: '#ffde39',
  outs: '#ff8969',
  video: '#62ffcc'
}
const get = (id) => document.getElementById(id)

export function createEditor(templates, onClose, getWords = () => ({})) {
  const canvas = get('crop')
  const pen = canvas.getContext('2d')
  const fields = [...get('fields').querySelectorAll('button')]
  let frame, start, boxes, key, candidate, ending

  function draw() {
    pen.drawImage(frame.canvas, 0, 0)
    const size = Math.max(14, Math.round(canvas.width / 54))
    pen.font = 'bold ' + size + 'px sans-serif'
    for (const [field, box] of Object.entries(boxes)) {
      const [x, y, w, h] = box.map((v, i) => Math.round(v * (i % 2 ? canvas.height : canvas.width)))
      pen.strokeStyle = pen.fillStyle = colors[field]
      pen.lineWidth = key === field ? 4 : 2
      pen.strokeRect(x, y, w, h)
      const badge =
        {
          anchor: '1',
          away: '2',
          home: '3',
          inning: '4',
          ad: 'AD',
          balls: 'B',
          countDigits: 'B-S',
          strikes: 'S',
          outs: 'O',
          video: '경기 영상'
        }[field] ?? names[field]
      const top = y < size + 6 ? y + h : y - size - 5
      const labelWidth = pen.measureText(badge).width + 10
      pen.fillRect(x, top, labelWidth, size + 4)
      pen.fillStyle = '#112d29'
      pen.fillText(badge, x + 5, top + size)
    }
  }

  function select(field) {
    key = field
    fields.forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.field === key)))
    const hints = {
      anchor: '점수판 안에서 변하지 않는 팀 이름 한 곳을 드래그하세요. 방송사 로고나 점수는 빼 주세요.',
      away: '원정팀의 점수만 드래그하세요. 숫자를 자르지 말고 배경을 조금 남겨 주세요.',
      home: '홈팀의 점수만 드래그하세요. 숫자가 두 자리까지 들어갈 공간을 남겨 주세요.',
      inning: '회 숫자만 선택하거나 바로 설정을 적용하세요. 초·말 표시와 화살표는 빼세요.',
      balls: '선택 사항입니다. B 글자를 제외하고 초록색 표시등 3칸을 꺼진 칸까지 가로로 지정하세요.',
      countDigits:
        '숫자 중계는 3-2처럼 볼·가로선·스트라이크를 함께 감싸세요. 숫자가 넓어져도 들어갈 여백을 두세요. B·S 표시등 설정은 지워집니다.',
      strikes: 'S 글자를 제외하고 노란색 표시등 2칸을 꺼진 칸까지 가로로 지정하세요.',
      outs: 'O 글자를 제외하고 빨간색 표시등 2칸을 꺼진 칸까지 가로로 지정하세요.',
      side: '한 번에 하나씩 표시되는 ▲(초) 또는 ▼(말) 삼각형만 여백과 함께 지정하세요.',
      bases:
        '1루가 오른쪽, 2루가 위, 3루가 왼쪽인 마름모 세 개를 한 번에 감싸세요. 노란색 점유와 회색·어두운 청록색 빈 루를 지원합니다.',
      slot: '타순 숫자 1~9만 지정하세요. 등번호와 타순은 구분합니다.',
      batter: '고정된 타자명 영역에 이름만 들어가게 지정하세요. 등번호와 타순을 빼고 명단을 먼저 적용하세요.',
      batterNo: '고정된 타자 등번호 자막에서 숫자만 선택하세요. 타순, # 기호와 이름은 빼세요.',
      pitcher: '고정된 투수명 영역만 지정하세요. 투구 수와 등번호를 빼고 명단을 먼저 적용하세요.',
      pitcherNo: '고정된 투수 등번호 자막에서 숫자만 선택하세요. 투구 수와 구속은 빼세요.',
      awayPlayer:
        '공수에 따라 타자와 투수가 바뀌는 원정팀 이름 칸만 감싸세요. 초·말도 지정하세요. 기존 고정 타자명과 투수명은 지워집니다.',
      homePlayer:
        '공수에 따라 타자와 투수가 바뀌는 홈팀 이름 칸만 감싸세요. 초·말도 지정하세요. 기존 고정 타자명과 투수명은 지워집니다.',
      call: '투구 직후 결과가 뜨는 고정 영역만 지정하세요. 시즌 기록이나 이전 타석 요약은 빼세요. 예) 삼진, 안타, 홈런',
      recap:
        'VTV 방식의 HOY 자막만 지원합니다. HOY부터 오른쪽 끝까지 짙은 배경 한 줄을 가로로 지정하세요. 이 중계의 영상 설정 파일에도 포함됩니다.',
      season:
        'VTV의 TEMPORADA 자막에서 왼쪽 등번호부터 오른쪽 타율까지 제목과 두 줄을 함께 지정하세요. 시즌 수치는 당일 성적과 분리됩니다.',
      mph: 'VTV에서 선수명, 투구 수와 구속이 교대로 나오는 한 줄 전체를 지정하세요. 초·말 표시도 필요합니다.',
      pitchTally:
        '투수의 누적 투구 수만 표시되는 고정 칸을 지정하세요. 글자와 다른 숫자는 빼세요. VTV 구속 영역은 투구 수도 함께 읽습니다.',
      kmh: '구속 전용 칸의 숫자만 지정하세요. km/h 글자와 투구 수, 볼 카운트 등 다른 숫자는 빼세요.',
      rhe: '공수 교대 때 나오는 팀 합계의 숫자 6칸만 한 번에 감싸세요. 위는 원정, 아래는 홈, 열 순서는 득점·안타·실책입니다.',
      linescore:
        '원정·홈 각 12칸의 숫자만 감싸세요. 1~9회, 득점, 안타, 실책 순서로 두 줄입니다. 빈칸이나 X가 있으면 생략하세요.',
      final: '경기 종료 또는 FINAL 글자만 표시되는 고정 영역을 지정하세요.',
      ad: '광고 중에만 보이는 고정 글자나 아이콘을 드래그하세요. 변하는 숫자는 빼 주세요. 선택하는 동안 새 동작과 점수를 기록하지 않습니다.',
      video:
        '경기 영상의 왼쪽 위에서 오른쪽 아래까지 드래그하세요. 투수와 타석을 모두 포함하고 페이지 여백과 채팅창은 빼세요.'
    }
    get('prompt').textContent =
      ending && field === 'anchor'
        ? '별도 종료 화면에서 FINAL 또는 경기 종료 글자만 지정하고 양 팀의 점수도 따로 감싸세요.'
        : hints[key]
    get('clearBox').textContent = (ending && key === 'anchor' ? '종료 글자' : names[key]) + ' 지우기'
    get('clearBox').disabled = !boxes[key]
    draw()
  }

  function check() {
    candidate = null
    get('clearLamps').hidden = !(boxes.balls || boxes.strikes || boxes.outs || boxes.countDigits)
    try {
      if (ending) {
        if (!boxes.anchor || !boxes.away || !boxes.home)
          throw new Error('종료 글자 → 원정 점수 → 홈 점수 순서로 세 곳을 지정하세요.')
        candidate = calibrateEnding(frame, boxes, templates)
        const r = readBoard(frame, candidate, templates)
        get('trial').textContent =
          '종료 화면 · 원정 ' +
          r.away +
          '점 / 홈 ' +
          r.home +
          (r.graphics?.linescore
            ? '점 · 이닝별 득점 합계 일치. 끝내기 점수는 마지막 투구와 반복된 종료 표로 대조합니다.'
            : '점 · 경기 중 읽은 마지막 점수와 일치할 때만 승패를 추정합니다.')
      } else if (key === 'video') {
        if (!boxes.video) throw new Error('경기 영상 전체를 지정하세요.')
        const w = Math.round(boxes.video[2] * canvas.width),
          h = Math.round(boxes.video[3] * canvas.height)
        if (w < 240 || h < 135 || w / h < 1.2 || w / h > 2.4)
          throw new Error('영상의 사방 끝이 들어가도록 가로로 넓게 지정하세요.')
        candidate = boxes.video.slice()
        get('trial').textContent =
          '선수와 공 분석 영역 · ' + w + ' × ' + h + ' px. 점수판과 광고 표식 설정은 유지합니다.'
      } else if (key === 'ad') {
        if (!boxes.ad) throw new Error('광고 표식을 지정해 주세요.')
        const area = boxes.ad[2] * boxes.ad[3]
        if (area > 0.12 || area < 0.00002) throw new Error('작은 고정 표식만 선택해 주세요.')
        candidate = exclusion(frame, boxes.ad)
        get('trial').textContent = '이 표식이 보이는 동안은 점수판이 있어도 제외합니다.'
      } else {
        candidate = calibrate(frame, boxes, templates, getWords(boxes))
        const r = readBoard(frame, candidate, templates)
        const details = Object.keys(graphicFields)
          .filter((key) => boxes[key] || r.graphics?.[key] != null)
          .map((key) => {
            const value = r.graphics?.[key]
            if (value == null) return names[key] + ' 미확인'
            if (key === 'bases') return occupied(value)
            if (key === 'side') return value === 'away' ? '초' : '말'
            if (key === 'call') return outcomes[value]
            if (key === 'final') return '종료 자막'
            return names[key] + ' ' + value
          })
        get('trial').textContent =
          '미리 읽은 값  ·  원정 ' +
          r.away +
          '점  /  홈 ' +
          r.home +
          '점' +
          (r.inning ? '  /  ' + r.inning + '회' : '') +
          (r.counts ? '  /  B·S·O ' + r.counts.join('·') : '') +
          (details.length ? '  /  ' + details.join(' · ') : '') +
          '  ·  화면과 같은지 확인하세요.'
      }
    } catch (err) {
      candidate = null
      get('trial').textContent = err.message
    }
    get('apply').disabled = !candidate
  }

  function point(e) {
    const bounds = canvas.getBoundingClientRect()
    const clamp = (n) => Math.min(1, Math.max(0, n))
    return [clamp((e.clientX - bounds.left) / bounds.width), clamp((e.clientY - bounds.top) / bounds.height)]
  }
  function update(e) {
    const [x, y] = point(e)
    if (key === 'countDigits') {
      delete boxes.balls
      delete boxes.strikes
    }
    if (key === 'balls' || key === 'strikes') delete boxes.countDigits
    if (key === 'mph') delete boxes.kmh
    if (key === 'kmh') delete boxes.mph
    if (teamNameBoxes[key]) {
      delete boxes.batter
      delete boxes.pitcher
    }
    if (key === 'batter' || key === 'pitcher') {
      delete boxes.awayPlayer
      delete boxes.homePlayer
    }
    boxes[key] = [
      Math.min(x, start[0]),
      Math.min(y, start[1]),
      Math.abs(x - start[0]),
      Math.abs(y - start[1])
    ]
    draw()
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    start = point(e)
    get('apply').disabled = true
  })
  canvas.addEventListener('pointermove', (e) => {
    if (e.isPrimary && start) update(e)
  })
  canvas.addEventListener('pointerup', (e) => {
    if (!e.isPrimary || !start) return
    update(e)
    start = null
    const next = {
      anchor: 'away',
      away: 'home',
      home: 'inning',
      balls: 'strikes',
      strikes: 'outs',
      countDigits: 'outs'
    }[key]
    select(next && !boxes[next] && !(ending && next === 'inning') ? next : key)
    check()
  })
  canvas.addEventListener('pointercancel', () => {
    start = null
    check()
  })
  fields.forEach((button) => button.addEventListener('click', () => select(button.dataset.field)))
  get('clearBox').onclick = () => {
    delete boxes[key]
    select(key)
    check()
  }
  get('clearLamps').onclick = () => {
    for (const field of ['balls', 'strikes', 'outs', 'countDigits']) delete boxes[field]
    select('balls')
    check()
  }

  function close(save) {
    if (!frame) return
    const result = save ? candidate : null
    get('editor').hidden = canvas.hidden = true
    get('controls').hidden = get('video').hidden = false
    canvas.width = canvas.height = 1
    frame = start = candidate = null
    onClose(ending ? 'ending' : key === 'video' ? 'video' : key === 'ad', result)
  }
  get('apply').onclick = () => close(true)
  get('cancel').onclick = () => close(false)

  return {
    open(source, existing, ad) {
      frame = source
      ending = ad === 'ending'
      boxes = ending
        ? structuredClone(existing ?? {})
        : ad === 'video' && existing
          ? { video: existing.slice() }
          : ad
            ? {}
            : structuredClone(existing ?? {})
      canvas.width = source.canvas.width
      canvas.height = source.canvas.height
      get('video').hidden = get('controls').hidden = true
      canvas.hidden = get('editor').hidden = false
      get('fields').hidden = !!ad && !ending
      for (const b of fields) {
        b.hidden = ending
          ? !['anchor', 'away', 'home', 'linescore'].includes(b.dataset.field)
          : b.dataset.field === 'linescore'
        if (b.dataset.field === 'anchor') b.textContent = ending ? '① 종료 글자' : '① 고정 팀명'
      }
      select(ending ? 'anchor' : ad === 'video' ? 'video' : ad ? 'ad' : 'anchor')
      check()
    },
    cancel() {
      close(false)
    },
    refresh() {
      if (frame) check()
    }
  }
}
