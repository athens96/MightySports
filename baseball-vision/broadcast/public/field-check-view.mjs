import { compareField } from './field-checks.mjs'
import { stamp } from './analysis.mjs'
import { get, put, options, element, table } from './analysis-view.mjs'
import { considered } from './observations.mjs'

const subjects = { runner: '주자', defense: '수비수', ball: '공' }
const scenes = {
  diving: '다이빙 뒤 송구 준비',
  first: '1루를 도는 장면',
  fair: '파울선 옆 땅볼',
  right: '우측 내야',
  double: '외야 펜스 앞',
  relay: '외야 수비',
  'left-base': '3루로 향하는 주자',
  'left-chase': '좌측 수비',
  'left-roll': '좌측 땅볼',
  infield: '내야 포구',
  second: '2루 송구',
  homer: '홈런 뒤 주루',
  home: '홈 쇄도',
  'home-throw': '홈으로 던지는 선수',
  'replay-side': '다른 각도에서 본 출발',
  'replay-slide': '홈 슬라이딩 재방송',
  finish: '홈을 지난 주자'
}
const time = (f) => stamp(Math.round(f / 0.03))
export function showFieldChecks(windows, events, choose) {
  const wrap = get('fieldPositionReview')
  wrap.hidden = !windows?.length
  if (wrap.hidden) return
  const { groups, rows, collisions } = compareField(windows, events)
  const totals = Object.entries(groups).map(([k, g]) => subjects[k] + ' ' + g.observed + '/' + g.count + '점')
  put(
    'fieldCheckSummary',
    totals.join(' · ') + (collisions.length ? ' · 여러 대상과 겹친 경로 확인 필요' : '')
  )
  const menu = get('fieldWindow'),
    replay = get('replayFieldWindow')
  const label = (r) => subjects[r.subject] + ' · ' + (scenes[r.scene] ?? r.scene)
  const key = (r) => r.scene + '/' + r.subject
  options(
    'fieldWindow',
    rows.map((r) => [key(r), time(r.rows[0].frame) + ' · ' + label(r) + ' · ' + r.observed + '/' + r.count]),
    menu.value
  )
  function draw() {
    const r = rows[menu.selectedIndex],
      w = windows[menu.selectedIndex]
    const ids = events
      .filter(
        (e) =>
          considered(e) &&
          ['run', 'flight', 'throw', 'stance'].includes(e.kind) &&
          e.startMs <= Math.round(w.to / 0.03) &&
          e.endMs >= Math.round(w.from / 0.03)
      )
      .map((e) => e.id)
    replay.disabled = !ids.length
    replay.onclick = () => {
      if (ids.length) choose(r.path ?? ids[0], ids)
    }
    put(
      'fieldCheckHint',
      '위치 일치 ' +
        r.observed +
        '/' +
        r.count +
        '점 · 한 경로 ' +
        r.continuous +
        '/' +
        r.count +
        '점' +
        (r.besideBall ? ' · 공 옆의 선수 위치 ' + r.besideBall + '점 별도 확인' : '') +
        (r.extras ? ' · 표시 시각의 추가 공 후보 ' + r.extras + '점' : '') +
        (r.rows.some((p) => p.actionId != null || p.context)
          ? ' · 측정 시각을 누르면 좌표를 대조할 수 있습니다.'
          : ' · 대조할 측정점이 없습니다.')
    )
    table(
      get('fieldCheckPoints'),
      ['기준 시각', '기준 좌표', '측정 시각', '측정 좌표', '거리', '대조'],
      r.rows.map((row) => {
        const p = row.context ?? row
        const link = p.actionId != null ? element('button', stamp(p.ms)) : null
        if (link) {
          link.className = 'jump'
          link.onclick = () => choose(p.actionId, p)
        }
        const result = row.context
          ? '공 옆 선수 · 별도'
          : p.matched.length
            ? p.actionId === r.path
              ? '한 경로'
              : '다른 경로'
            : p.actual
              ? '위치 차이'
              : '미검출'
        return [
          time(p.frame),
          [p.x, p.y].join(', '),
          link,
          p.actual?.join(', '),
          p.actual ? p.error.toFixed(1) + 'px' : null,
          result + (p.delta ? ' · ' + (p.delta > 0 ? '+' : '') + p.delta + '프레임' : '')
        ]
      })
    )
  }
  menu.onchange = draw
  draw()
}
