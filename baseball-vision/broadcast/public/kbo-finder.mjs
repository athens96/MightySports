const command = 'uv run --script scripts/kbo_games.py fetch 2026'

const read = async (path) => {
  const response = await fetch(path)
  if (!response.ok) throw Object.assign(Error('HTTP ' + response.status), { status: response.status })
  return response
}

export function gameLabel({ date, away, home, score, id }) {
  // The digit after the two team codes is 1 or 2 only for a doubleheader.
  const header = id.match(/^\d{8}[A-Z]{4}([12])/)?.[1]
  return (
    date.slice(5).replace('-', '.') +
    ' ' +
    away +
    ' ' +
    score.join('–') +
    ' ' +
    home +
    (header ? ' · DH' + header : '')
  )
}

// Lists the games that kbo_games.py collected. The standalone HTML cannot read
// neighbouring files, so there the panel explains how to open one directly.
export function createKboFinder({ open, load = read, served = location.protocol.startsWith('http') }) {
  const get = (id) => document.getElementById(id)
  const box = get('kboFinder'),
    season = get('kboSeason'),
    team = get('kboTeam'),
    list = get('kboGame'),
    button = get('kboOpen')
  let games = [],
    request = 0
  const say = (text) => (get('kboHint').textContent = text)
  function fill(select, rows) {
    const old = select.value
    select.replaceChildren(
      ...rows.map(([value, label]) => {
        const option = document.createElement('option')
        option.value = value
        option.textContent = label
        return option
      })
    )
    if (rows.some(([value]) => value === old)) select.value = old
  }
  const ofSeason = () => games.filter((g) => g.date.startsWith(season.value))
  function showGames() {
    const rows = ofSeason()
      .filter((g) => !team.value || g.away === team.value || g.home === team.value)
      .sort((a, b) => b.date.localeCompare(a.date))
    fill(
      list,
      rows.map((g) => [g.id, gameLabel(g)])
    )
    button.disabled = !rows.length
    get('kboCount').textContent = rows.length + '경기'
  }
  function showSeason() {
    const teams = [...new Set(ofSeason().flatMap((g) => [g.away, g.home]))].sort()
    fill(team, [['', '모든 팀'], ...teams.map((name) => [name, name])])
    showGames()
  }
  season.onchange = showSeason
  team.onchange = showGames
  for (const el of [season, team, list]) el.disabled = true

  async function refresh() {
    if (!served) {
      say(
        '이 파일에서는 목록을 읽을 수 없습니다. 로컬 서버로 열거나, 기록 열기에서 out/kbo/games의 경기 JSON을 선택하세요.'
      )
      return
    }
    const current = ++request
    say('수집한 경기를 확인하고 있습니다.')
    try {
      const found = (await (await load('/kbo/index.json')).json()).games
      if (current !== request) return
      games = found
      const years = [...new Set(games.map((g) => g.date.slice(0, 4)))].sort().reverse()
      fill(
        season,
        years.map((y) => [y, y + ' 시즌'])
      )
      for (const el of [season, team, list]) el.disabled = !games.length
      showSeason()
      say(
        '경기를 열면 타석 순서, 선수 기록과 이닝별 득점을 볼 수 있습니다. 비공식 자료이며 없는 항목은 –로 표시합니다.'
      )
    } catch (error) {
      if (current !== request) return
      say(
        error.status === 404
          ? '아직 수집한 경기가 없습니다. 터미널의 baseball-vision 폴더에서 ' +
              command +
              ' 명령을 실행한 뒤 다시 펼치세요.'
          : '경기 목록을 읽지 못했습니다. 서버가 켜져 있는지 확인하고 다시 펼치세요.'
      )
    }
  }
  box.addEventListener('toggle', () => {
    if (box.open) return refresh()
  })
  button.onclick = async () => {
    const id = list.value,
      current = ++request
    if (!id) return
    button.disabled = true
    try {
      const json = await (await load('/kbo/games/' + id + '.json')).text()
      if (current !== request) return
      open(json)
      say(list.selectedOptions[0].textContent + ' 기록을 열었습니다.')
    } catch (error) {
      if (current === request)
        say('경기를 열지 못했습니다. ' + (error.status ? '파일을 다시 수집하세요.' : error.message))
    } finally {
      button.disabled = !list.options.length
    }
  }
  return { refresh }
}
