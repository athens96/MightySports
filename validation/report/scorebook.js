const wireSources = {
  wy: 'Wyscout',
  sb: 'StatsBomb',
  mart: 'Jürisoo',
  fjel: 'Fjelstul',
  open: 'openfootball',
  fd: 'Football-Data'
}
const wireStats = {
  shot: '슈팅',
  yellow: '경고 · 원표기',
  cautions: '경고 · 리그 기준',
  red: '퇴장',
  foul: '파울',
  corner: '코너킥',
  pass: '패스',
  assist: '도움',
  offside: '오프사이드',
  penalty: '페널티킥'
}
const wireRoles = {
  goal: '일반 득점',
  own: '자책골 선수',
  yellow: '경고',
  red: '퇴장',
  sub: '교체로 나감',
  in: '교체로 들어옴',
  assist: '도움',
  kicks: '승부차기 · 성공 여부 포함',
  starters: '선발 명단',
  appearances: '출전 명단'
}
const wireStages = {
  empty: '득점만 입력',
  end: '0–0에서 시작',
  half: '전반 종료',
  reg: '90분 종료',
  pk: '승부차기 득점',
  confirm: '점수 확인 후 승패',
  resolver: '승부차기 포함 정산',
  resolverPK: '승부차기 승자'
}
const wirePair = (q) => (q ? num(q.ok) + ' / ' + num(q.n) : '—')
const wireCount = (a, b) => num(a) + ' / ' + num(b)

function matchAuditView() {
  const w = F.wire
  const opts = Object.entries(w.sets).map(([k, v]) => [
    k,
    wireSources[v.source] + ' · ' + v.label + ' (' + num(v.audit.matches) + ')'
  ])
  return (
    panel(
      '경기 기록에서 선수 성적표까지',
      `<div id="match-overview">${table(
        '입력 사건과 종료 점수 확인',
        ['입력', '경기', '원래 사건', '내보낸 행', '득점만 넣어 일치', '점수 미확인', '0–0 시작 후 일치'],
        ['wy-all', 'sb-all'].map((k) => {
          const q = w.sets[k],
            a = q.audit,
            c = q.profiles[q.source]
          return [
            wireSources[q.source],
            num(a.matches),
            num(a.raw),
            num(a.csv),
            num(c.empty.ok),
            num(c.empty.unknown),
            wirePair(c.end)
          ]
        })
      )}</div>` +
        note(
          '실제 사건을 시간순으로 넣고 경기표의 최종 점수는 대조할 때만 사용했습니다. 득점 기록이 비면 앱은 점수를 비워 둡니다. 두 번째 조건에서는 경기 시작에 0–0을 관측했다고 가정했습니다. 100경기는 두 자료에서 겹칩니다.'
        ) +
        `<div class="toolbar">${select('match-subset', '세부 대조 대상', opts, 'sb-world', true)}
      ${select(
        'match-focus',
        '확인할 내용',
        [
          ['score', '점수·승부차기'],
          ['player', '선수·등번호'],
          ['sheet', '기록지 대조'],
          ['team', '팀 통계 차이'],
          ['test', '오류 원인']
        ],
        'score'
      )}</div>` +
        sbCredit(),
      '실제 경기의 기록을 앱에 넣어 집계·리뷰·CSV 내보내기를 확인했습니다. 영상에서 사건을 알아내는 성능은 영상·전술 검증을 참고하세요.'
    ) + '<div id="match-results" class="stack" aria-live="polite"></div>'
  )
}

function wireScores(q) {
  const a = q.audit,
    d = q.profiles[q.source]
  const values = [q.source, ...Object.keys(q.profiles).filter((s) => s !== q.source)]
  const rows = values.map((k) => {
    const r = q.profiles[k]
    return [wireSources[k], ...['half', 'reg', 'end', 'pk', 'confirm', 'resolverPK'].map((n) => wirePair(r[n]))]
  })
  return (
    cards(
      stat('종료 점수', share(d.end.ok, d.end.n, 2), wirePair(d.end) + '경기 · 같은 자료 경기표'),
      stat('자책골', num(a.own) + '건', '상대 팀 득점으로 처리'),
      stat('승부차기', num(a.pk) + '경기', num(a.kicks) + '회 · 팀 득점과 분리'),
      stat('종료 자막 없이 확정', '0경기', '기록만으로 승자를 확정하지 않음')
    ) +
    panel(
      '기록별 일치 경기 / 비교 가능 경기',
      table(
        '점수 및 승패',
        ['대조표', '전반', '90분', '연장 포함 종료', '승부차기 점수', '앱 승패¹', '승부차기 승자²'],
        rows
      ) +
        note(
          '¹ 앱이 계산한 값을 사용자가 종료 후 그대로 확정한다고 가정했습니다. 승부차기 경기는 제외합니다.<br>² 검증 코드에서 승부차기 성공 기록으로 승자를 따로 정산했습니다. 앱의 승패 기능에는 승부차기 입력란이 없습니다.'
        ) +
        details(
          '구간을 자르는 기준',
          `<p>추가시간은 해당 전·후반에 둡니다. 연장이 있으면 연장 종료 점수까지 반영하며 0–0에서 시작합니다. 하프타임이 비어 있는 자료는 해당 열에서 뺐습니다. —는 유효한 비교 자료가 없다는 표시입니다.</p>
         <p>${num(a.goals)}개 득점 시각의 전후와 ${num(a.marks)}개 구간 끝에서 누계를 확인했습니다. 시각은 각 제공자의 피리어드 시계입니다. 광고 및 실제 영상의 재생 시간은 알 수 없습니다.</p>`
        ) +
        (a.reversed
          ? note(
              'Jürisoo 대진에서 홈과 원정이 반대로 적힌 ' +
                num(a.reversed) +
                '건은 날짜·팀명 기준으로 방향을 맞췄습니다.'
            )
          : '') +
        (a.dates
          ? note(
              'openfootball에서 경기 날짜가 다른 ' +
                num(a.dates) +
                '건은 한 대회의 유일한 홈·원정 대진으로 연결했습니다.',
              true
            )
          : ''),
      wireSources[q.source] +
        ' 사건과 대조합니다. 같은 출처의 집계와 독립 편집본을 분리해서 보세요. 여러 편집본이 기초 자료를 공유할 수 있습니다.'
    ) +
    (q.source === 'sb' && a.matches === wiresAll('sb') ? wireSeasonView() : '')
  )
}

const wiresAll = (source) => F.wire.sets[source + '-all'].audit.matches
function wireSeasonView() {
  return panel(
    '대회·시즌별 입력 검사',
    details(
      '전체 ' + num(F.wire.seasons.length) + '개 대회·시즌 펼치기',
      table(
        '시즌별 비교',
        ['대회·시즌', '경기', '이벤트', '검사한 CSV 행', '득점 시점', '점수 일치', '명단에서 제외'],
        F.wire.seasons.map((s) => [
          esc(s.title),
          num(s.matches),
          num(s.raw),
          num(s.csv),
          num(s.goals),
          num(s.exact),
          num(s.omitted)
        ])
      )
    ),
    '공개 경기 목록에 있는 자료만 사용했습니다. 경기표를 제공하지 않은 파일은 제외했습니다.'
  )
}

function wirePeople(q) {
  const a = q.audit,
    w = F.wire.diag
  let body = panel(
    '선수 합계 검사',
    table(
      '이름과 번호 적용',
      ['CSV 행', '개인에게 귀속', '이름 없음', '자책골', '이름 그룹 충돌', '이름으로 찾은 번호 / 유효한 기록'],
      [
        [
          num(a.events),
          num(a.people),
          num(a.unnamed),
          num(a.own),
          num(a.merged),
          a.shirts ? wireCount(a.assigned, a.shirts) : '—'
        ]
      ]
    ) +
      (a.lineup
        ? note(
            '명단 ' +
              num(a.lineup) +
              '행 중 번호가 범위를 벗어나거나 중복되는 등 연결이 어려운 ' +
              num(a.omitted) +
              '행을 제외했습니다. 같은 자료 안에서 이름으로 찾은 번호와 원래 선수 ID로 찾은 번호를 비교했습니다.'
          )
        : ''),
    '자책골은 상대 팀의 득점으로만 보내고 원래 선수와의 연결은 별도 항목에서 확인합니다.'
  )
  if (Object.keys(q.people).length) {
    return (
      body +
      panel(
        'Wyscout 경기표의 선수별 양수 기록',
        table(
          '선수 항목별 대조',
          ['항목', '수량 일치', '사건 집계', '기록지', '비교 대상 행', '숫자 불명 등 제외 행', '범위 밖 사건'],
          Object.entries(q.people).map(([key, r]) => [
            wireRoles[key],
            num(r.tp),
            num(r.pred),
            num(r.ref),
            num(r.players),
            num(r.unknown),
            num(r.outside)
          ])
        ) +
          note(
            '득점·도움은 같은 팀과 선수 ID에 적힌 수량의 교집합을 사용합니다. 카드의 양수는 해당 선수에게 기록이 있었다는 의미입니다. 출전 명단의 0건 행을 일치 수에 더하지 않았습니다.'
          ) +
          details(
            '빈 항목과 특이 코드',
            `<p>득점 열이 비어 있거나 자책골 칸의 값이 2인 행은 보류했습니다. 도움 열은 두 국제 대회에만 있습니다. 자책골 판정은 사건의 실제 선수 ID를 씁니다.</p>`
          )
      )
    )
  }
  if (!Object.keys(q.shirt).length)
    return body + note('이 선택에는 월드컵 등번호 기준이 없습니다. StatsBomb의 월드컵 대진을 선택하세요.')
  const row = (k) => q.shirt[k]
  const list = Object.keys(wireRoles).filter((k) => row(k))
  const timed = (r) => (r.exact === undefined ? ['—', '—'] : [num(r.exact), num(r.near)])
  return (
    body +
    panel(
      '월드컵 · 다른 출처의 등번호와 비교',
      table(
        '월드컵 선수별 대응',
        ['항목', '팀·번호 일치', '출력', '기준', '분까지 일치', '±1분 이내'],
        list.map((k) => [wireRoles[k], num(row(k).tp), num(row(k).pred), num(row(k).ref), ...timed(row(k))])
      ) +
        note(
          '같은 팀·번호·종류 안에서 사건을 한 번만 대응합니다. 시각은 피리어드도 같아야 합니다. 모든 출전 기록, 교체 및 카드는 원자료 제공 범위에 따라 1970년부터 비교합니다.'
        ) +
        details(
          '비교 방식과 기간',
          `<p>일반 골·카드·교체로 나간 선수는 앱이 명단에서 연결한 등번호입니다. 자책 선수·새로 들어온 선수·승부차기·선발·출전은 두 원자료를 직접 대조했습니다. 선발 및 출전은 명단 인원입니다.</p>
       <p>Fjelstul과 날짜 및 두 팀이 일치한 198경기를 대상으로 합니다. 1970년 브라질–루마니아전은 날짜가 하루 달라 제외했습니다. 출전 기록 비교에 쓴 ${num(w.appear.used)}경기 중 한 경기에서 교체 기록에만 등장하는 등번호가 있었습니다. 두 표의 합집합과의 대조는 ${wireCount(w.appear.overlap, w.appear.union)}입니다.</p>`
        ),
      'StatsBomb과 The Fjelstul World Cup Database v.1.2.0 · © 2023 Joshua C. Fjelstul, Ph.D. · CC BY-SA 4.0'
    )
  )
}

function wireSheets(q) {
  const groups = Object.keys(q.sheets)
  if (!groups.length)
    return note(
      '득점자 이름의 기준은 국가대표 대회에서 확보했습니다. 유로 또는 월드컵이 포함된 표본을 선택하세요.'
    )
  return panel(
    '앱이 경기표를 읽었을 때',
    table(
      '득점자 일치',
      ['대조표', '기준 골', '이름과 분', '분만 일치', '이름만 일치', '미연결', '남은 출력', '전부 일치한 경기'],
      groups.map((k) => {
        const r = q.sheets[k]
        return [
          wireSources[k],
          num(r.n),
          num(r.exact),
          num(r.minute),
          num(r.name),
          num(r.miss),
          num(r.extra),
          wireCount(r.full, r.matches)
        ]
      })
    ) +
      note(
        '같은 팀의 이름과 분을 함께 찾고, 남은 사건을 분 또는 이름으로 연결합니다. 성·이니셜, 전체 이름, 별명, 90+1과 91처럼 표기가 달라질 수 있습니다. 자책 선수의 이름을 득점 팀의 선수로 대체하지 않습니다.'
      ) +
      table(
        '경기표 점수 비교',
        ['대조표', '점수 일치', '점수 미확인', '다른 점수'],
        groups.map((k) => {
          const r = q.sheets[k]
          return [wireSources[k], num(r.correct), num(r.unknown), num(r.matches - r.correct - r.unknown)]
        })
      ),
    '앱의 원래 경기표 대조 방식에 득점 사건만 넣었습니다. 시작 점수와 결과를 따로 제공하지 않습니다.'
  )
}

function wireTeam(q) {
  function part(obj, title, desc) {
    return panel(
      title,
      table(
        title,
        ['항목', '같은 팀 수치', '대조 팀 기록', '일치율', '평균 절대 차이', '더 큼', '더 작음'],
        Object.entries(obj).map(([key, r]) => [
          wireStats[key],
          num(r.correct),
          num(r.n),
          share(r.correct, r.n, 2),
          fmt(ratio(r.abs, r.n), 2),
          num(r.over),
          num(r.under)
        ])
      ),
      desc
    )
  }
  const rows = []
  if (Object.keys(q.team).length)
    rows.push(
      part(
        q.team,
        'Football-Data · 같은 대회, 같은 팀',
        '경기당 두 팀을 각각 셉니다. 잉글랜드 리그 기준에서는 경고 누적 퇴장 선수의 첫 경고도 뺍니다. 뺀 수는 ' +
          num(q.team.cautions.removed) +
          '건입니다. 슈팅은 전체 시도입니다.'
      )
    )
  if (q.paired.n)
    rows.push(
      part(
        q.paired.teams,
        'Wyscout과 직접 비교',
        '공통 ' +
          num(q.paired.n) +
          '경기의 양 팀입니다. 종료 점수가 일치한 경기는 ' +
          num(q.paired.same) +
          '개입니다. 두 제공자가 패스와 파울, 코너킥을 세는 기준이 다를 수 있습니다.'
      )
    )
  return rows.length
    ? rows.join('') +
        note(
          '팀별 수량 대조는 선수와 시각에 차이가 있어도 일치할 수 있습니다. 더 큼과 더 작음은 선택한 자료의 수가 대조표보다 많은 경우와 적은 경우입니다.'
        )
    : note('해당 대회의 팀 통계는 없습니다. 5대 리그 또는 스페인 공통 경기를 선택하세요.')
}

function wireErrors() {
  const d = F.wire.diag,
    b = d.booking
  return (
    panel(
      '골키퍼 실점 단서로 누락을 채우면',
      table(
        '실점 기록의 자동 반영',
        ['같은 구간 연결', '검토 대상 경기', '추가한 골', '새로 일치', '새로 불일치', '최종 일치'],
        Object.entries(d.limits).map(([k, r]) => [
          k === 'None' ? '피리어드 전체' : '±' + k + '초',
          num(r.flagged),
          num(r.add),
          num(r.recover),
          num(r.breaks),
          wireCount(r.new, r.games)
        ])
      ) +
        note(
          '2017년 첼시–맨시티전은 공격 측 득점이 빠져 있고 골키퍼 기록에 단서가 남아 있습니다. 가장 넓은 조건에서도 다른 3경기가 틀립니다. 이런 신호는 자동 가점보다 재검토에 적합합니다.',
          true
        ) +
        `<p>${labelSource('https://www.premierleague.com/en/match/918955/chelsea-vs-manchester-city', '프리미어리그 경기 기록')} · Wyscout 경기표 안에서도 승자와 점수가 모순된 경기가 ${num(d.meta.contradiction)}건 있었습니다.</p>`,
      '전체 1,941경기에서 불일치를 확인한 뒤의 별도 실험입니다. 주 검증 결과에는 합치지 않았습니다.'
    ) +
    panel(
      '선수 기록이 달라지는 이유',
      `<p><strong>2022 월드컵 코스타리카–독일전</strong>에서 70분 골이 한 출처에서는 자책골, 다른 출처에서는 일반 득점입니다. ${labelSource('https://www.repretel.com/noticia/fifa-rectifica-y-da-el-segundo-gol-vs-alemania-a-juan-pablo-vargas/', '정정 경위 보도')}를 함께 확인했습니다. 기존 자료의 표기를 유지했습니다.</p>` +
        table(
          '퇴장 시각 대조',
          ['사유', '기준', '팀·등번호 일치', '첫 경고 ±1분', '퇴장 ±1분'],
          [
            ['경고 누적', num(b.second), num(b.secondIdentity), num(b.secondFirst), num(b.secondSend)],
            ['직접 퇴장 등', num(b.direct), num(b.directIdentity), num(b.directFirst), num(b.directSend)]
          ]
        ) +
        note(
          '경고 누적 퇴장의 경우 일부 표에 적힌 시각이 다른 자료의 첫 경고 시각에 가깝습니다. 퇴장 시간 자체를 맞힌 것으로 세지 않았습니다.'
        ),
      'StatsBomb과 Fjelstul의 월드컵 기록 전체에서 비교했습니다. 이 화면은 선택한 대회와 관계없이 같은 범위를 표시합니다.'
    )
  )
}

function bindMatchAudit() {
  function paint() {
    const key = $('#match-focus').value
    const q = F.wire.sets[$('#match-subset').value]
    $('#match-subset').disabled = key === 'test'
    $('#match-results').innerHTML = {
      score: wireScores,
      player: wirePeople,
      sheet: wireSheets,
      team: wireTeam,
      test: wireErrors
    }[key](q)
  }
  $('#match-focus').onchange = paint
  $('#match-subset').onchange = paint
  paint()
}
