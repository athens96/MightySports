import { sports } from './library.mjs'
import { findScene } from './court-scenes.mjs'

export function parseRoute(hash) {
  const [path, qs] = hash.slice(1).split('?')
  const [sport, view] = path.split('/')
  const params = new URLSearchParams(qs)
  if (!Object.hasOwn(sports, sport)) return { sport: 'home' }
  if (!view) return { sport }
  if (sport === 'soccer' && view === 'voice') return { sport, view }
  const watch = params.get('watch') === '1' && !['new', 'screen'].includes(view) ? { watch: true } : {}
  if (sport === 'soccer' && ['kick', 'demo', 'review', 'new', 'screen', 'transition', 'wings'].includes(view)) {
    const exercise = ['transition', 'wings'].includes(view)
    const camera = params.get('camera')
    const t = params.get('t')
    const at =
      t && Number.isFinite(+t) && +t >= 0
        ? +t
        : view === 'kick'
          ? 2.9
          : view === 'transition'
            ? 26.3
            : view === 'wings'
              ? 22
              : undefined
    const compare = params.get('compare') === '1'
    const lens = params.get('lens') === '1' || exercise
    const planning = params.get('coach') === '1' || compare || lens
    return {
      sport,
      view,
      ...watch,
      t: at,
      ...(!['new', 'screen'].includes(view) && ['flat', 'tilt', 'follow'].includes(camera) ? { camera } : {}),
      asOf: params.has('asof') ? params.get('asof') === '1' : view === 'kick',
      ...(compare ? { compare: true } : {}),
      ...(lens ? { lens: true } : {}),
      ...(planning ? { coach: true, team: params.get('team') ?? (exercise ? 'H' : null) } : {})
    }
  }
  const camera = params.get('camera'),
    tab = params.get('tab')
  const planning = ['now', 'edit', 'players', 'review'].includes(tab)
  const board =
    ['new', 'screen'].includes(view) || watch.watch
      ? {}
      : {
          ...(['flat', 'tilt', 'follow'].includes(camera) ? { camera } : {}),
          ...(params.get('coach') === '1' || planning ? { coach: true } : {}),
          ...(planning ? { tab } : {}),
          ...(sport === 'baseball' && ['both', 'home', 'away'].includes(params.get('team'))
            ? { team: params.get('team') }
            : {})
        }
  if(view==='scene'){
    const id=params.get('id'),scene=findScene(sport,id)
    if(!scene)return {sport}
    const t=params.get('t'),team=params.get('team')
    return {
      sport,
      view,
      id,
      ...watch,
      ...board,
      t: t && Number.isFinite(+t) && +t >= 0 ? Math.min(+t, scene.duration) : scene.at,
      ...(team === 'A' || team === 'B' ? { team } : {})
    }
  }
  if (['basketball', 'tennis'].includes(sport) && ['video', 'demo', 'new', 'screen'].includes(view)) {
    const t = params.get('t'),
      team = params.get('team')
    return {
      sport,
      view,
      ...watch,
      ...board,
      ...(t && Number.isFinite(+t) && +t >= 0 ? { t: +t } : {}),
      ...(view === 'demo' && watch.watch && params.get('training') === '1' ? { miniGame: true } : {}),
      ...(sport === 'basketball' && view==='video' && params.get('angle')==='top' ? {angle:'top'} : {}),
      ...(sport === 'tennis' && params.get('match') === 'doubles' ? { match: 'doubles' } : {}),
      ...(team === 'A' || team === 'B' ? { team } : {})
    }
  }
  if (sport === 'baseball' && view === 'game') {
    const t = params.get('t')
    return {
      sport,
      view,
      ...watch,
      ...board,
      id: params.get('id') === '13197' ? '13197' : '13125',
      ...(t && Number.isFinite(+t) && +t >= 0 ? { t: +t } : {})
    }
  }
  if (sport === 'baseball' && ['practice', 'pitching', 'screen'].includes(view)) {
    const t = params.get('t')
    return {
      sport,
      view,
      ...watch,
      ...board,
      ...(view !== 'screen' && t && Number.isFinite(+t) && +t >= 0 ? { t: +t } : {})
    }
  }
  return { sport }
}

export function makeDesk(doc, sport) {
  if (!Object.hasOwn(sports, sport)) throw Error('종목을 확인하세요.')
  const frame = doc.createElement('iframe')
  frame.title = sports[sport] + ' 경기 관전 및 분석'
  frame.allow = "fullscreen 'self'; display-capture 'self'"
  const court = ['basketball', 'tennis'].includes(sport)
  frame.src = court
    ? '/studio/court.html?sport=' + sport
    : sport === 'soccer'
      ? '/soccer/?studio=1'
      : '/baseball/?studio=1&input=screen'
  const item = { frame, sport, app: null }
  item.ready = new Promise((resolve, reject) => {
    frame.addEventListener(
      'load',
      async () => {
        try {
          item.app = frame.contentWindow[court ? 'courtDesk' : sport === 'soccer' ? 'pitchlog' : 'diamond']
          if (!item.app) throw Error('분석 화면이 준비되지 않았습니다. 서버를 확인한 뒤 다시 열어 주세요.')
          await item.app.ready
          resolve(item.app)
        } catch (err) {
          reject(err)
        }
      },
      { once: true }
    )
    frame.addEventListener('error', () => reject(Error('분석 화면을 열 수 없습니다.')), { once: true })
  })
  doc.getElementById('desks').append(frame)
  return item
}

export function workspaces(doc, factory = makeDesk) {
  const active = new Map()
  let current = 'home'
  const busy = new Set()
  const isBusy = (sport) => Boolean(busy.has(sport) || active.get(sport)?.app?.active())
  function show(sport) {
    if (current !== sport) {
      const previous = active.get(current)?.app
      previous?.watch?.(false)
      previous?.pause()
    }
    current = sport
    const home = sport === 'home'
    doc.body.classList.toggle('inside', !home)
    doc.getElementById('home').hidden = !home
    doc.getElementById('desks').hidden = home
    doc.getElementById('keep').hidden = home
    doc.title = (home ? '' : sports[sport] + ' · ') + 'Mighty Sports'
    for (const tab of doc.querySelectorAll('nav a')) {
      if (tab.id === 'tab-' + sport) tab.setAttribute('aria-current', 'page')
      else tab.removeAttribute('aria-current')
    }
    for (const [key, item] of active) {
      item.frame.hidden = key !== sport
      if (key === sport && item.app) {
        const win = item.frame.contentWindow
        win.dispatchEvent(new win.Event('resize'))
      }
    }
    doc.defaultView.scrollTo(0, 0)
  }
  async function select(target) {
    const { sport, view } = target
    if (sport === 'home') {
      show(sport)
      return
    }
    if (!Object.hasOwn(sports, sport)) throw Error('종목을 확인하세요.')
    const created = !active.has(sport)
    if (created) active.set(sport, factory(doc, sport))
    show(sport)
    const item = active.get(sport)
    if (busy.has(sport)) {
      if (view) throw Error('이전 기록을 여는 중입니다. 잠시 후 다시 선택하세요.')
      return
    }
    busy.add(sport)
    if(target.watch)item.frame.setAttribute('data-preparing-watch','')
    try {
      const api = await item.ready
      if (!view && !created) return
      if (api.active()) {
        if (view)
          throw Error('진행 중인 ' + sports[sport] + ' 작업이 있습니다. 분석을 마친 뒤 새 경기로 전환하세요.')
        return
      }
      const court = sport === 'tennis' || sport === 'basketball'
      if (!view && !court && sport !== 'baseball') return
      await api.watch?.(false)
      await api.open({
        ...target,
        view: view || (court ? 'video' : 'pitching'),
        t: target.t ?? (view === 'kick' ? 2.9 : undefined),
        asOf: target.asOf ?? view === 'kick'
      })
      if (target.watch && current === sport) await api.watch?.(true)
      if (target.play && current === sport) await api.play?.(target.key)
    } catch (err) {
      if(target.watch && current===sport && item.app && !item.app.active()) show('home')
      if (!item.app) {
        active.delete(sport)
        item.frame.remove()
        if (current === sport) show('home')
      }
      throw err
    } finally {
      if(target.watch)item.frame.removeAttribute('data-preparing-watch')
      busy.delete(sport)
    }
  }
  return {
    active,
    select,
    isBusy,
    current: () => current,
    snapshot: () => {
      const app = active.get(current)?.app
      if (!app || busy.has(current)) throw Error('화면을 준비한 뒤 다시 사용하세요.')
      return app.snapshot()
    }
  }
}
