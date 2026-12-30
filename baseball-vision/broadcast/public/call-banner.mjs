const terms = {
  BB: '볼넷',
  strike: '스트라이크',
  miss: '헛스윙',
  K: '삼진',
  swingK: '헛스윙 삼진',
  calledK: '루킹 삼진',
  totalK: '탈삼진 누계'
}

export function bannerLabel(r) {
  if (r.code === 'BB')
    return (
      '볼넷 · 편집 자막' +
      (r.batter
        ? ' · ' + (r.slot ? r.slot + '번 ' : '') + r.batter + (r.no ? ' #' + r.no : '') + ' 후보'
        : '')
    )
  return r.code === 'totalK' ? r.count + 'K · 탈삼진 누계 자막' : terms[r.code]
}

export function validBanners(vision) {
  const list = vision.banners
  if (list == null) return true
  if (!Array.isArray(list) || list.length > vision.events.length) return false
  const ids = new Map(vision.events.map((e) => [e.id, e])),
    seen = new Set()
  let prior = -1
  for (const b of list) {
    const e = ids.get(b?.pitchId)
    if (
      !e ||
      e.kind !== 'pitch' ||
      e.view !== 'plate' ||
      e.ball.length < 4 ||
      !e.platePlayers?.batter?.length ||
      !e.platePlayers?.catcher?.length ||
      e.shotStart == null ||
      seen.has(e.id) ||
      !Object.hasOwn(terms, b.code) ||
      typeof b.code !== 'string' ||
      b.outlines !== undefined ||
      (b.batter !== undefined &&
        (b.code !== 'BB' || typeof b.batter !== 'string' || !/^[가-힣]{2,4}$/.test(b.batter))) ||
      ![b.at, b.confirmed, b.readings].every(Number.isSafeInteger) ||
      b.at <= prior ||
      b.at < e.ms + 230 ||
      b.confirmed > e.ms + 2060 ||
      b.confirmed - b.at < 122 ||
      b.readings < 3 ||
      b.confirmed - b.at < (b.readings - 1) * 62 ||
      b.confirmed - b.at > (b.readings - 1) * 203 ||
      (b.code === 'totalK'
        ? !Number.isSafeInteger(b.count) || b.count < 1 || b.count > 99
        : b.count !== undefined)
    )
      return false
    prior = b.confirmed
    seen.add(e.id)
  }
  return true
}

export function attachBanners(d, idx, byId, anchors) {
  const list = []
  for (const item of d.analysis?.vision?.banners ?? []) {
    const p = byId.get(item.pitchId)
    const e = p?.actions[0]
    if (!e || e.hold || e.review === 'reject' || idx.blocked(e)) continue
    const known = Math.max(item.confirmed, e.confirmed)
    if (
      idx.stops.some((s) => s.start <= known && s.end > e.ms) ||
      anchors.some((a) => a.ms > e.ms && a.ms <= known)
    )
      continue
    const { code, count, pitchId, at, confirmed, readings } = item
    const b = { pitchId, ms: e.ms, code, ...(count != null ? { count } : {}), at, confirmed, readings, known }
    // Editorial descriptions can mention someone else, too. Display a
    // separate candidate only when compatible with the plate state and
    // exactly one roster entry. Never write this name to a matchup.
    if (item.batter) {
      const same = (d.analysis.lineup ?? []).filter((r) => r.slot !== 'P' && r.name === item.batter)
      const player = same.length === 1 && same[0],
        prior = p.prior
      if (
        player &&
        (!prior.side || prior.side === player.side) &&
        (!prior.slot || prior.slot === player.slot) &&
        (!prior.batter || prior.batter === player.name) &&
        (!prior.batterNo || prior.batterNo === player.no)
      ) {
        b.batter = player.name
        b.slot = player.slot
        b.side = player.side
        if (player.no) b.no = player.no
      }
    }
    b.text = bannerLabel(b)
    p.banner = b
    p.facts.push({
      ms: known,
      at: b.at,
      text: '판정 자막 · ' + b.text + ' · ' + readings + '회 판독 · 성적 합산 제외',
      banner: b
    })
    p.facts.sort((a, b) => a.ms - b.ms)
    list.push(b)
  }
  return list
}
