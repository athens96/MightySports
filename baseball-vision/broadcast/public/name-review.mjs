import { NameGallery } from './name-gallery.mjs'
import { stamp } from './analysis.mjs'

const get = (id) => document.getElementById(id)
const role = (sample) =>
  [
    sample.team === 'away' ? '원정' : sample.team === 'home' ? '홈' : '',
    sample.role === 'pitcher' ? '투수' : '타자'
  ]
    .filter(Boolean)
    .join(' ')

export function compatible(sample, player) {
  return (
    (!sample.team || player.side === sample.team) && (sample.role === 'pitcher') === (player.slot === 'P')
  )
}

// Only a local recording is seekable. The gallery is never part of an archive.
export function nameReview({ jump, roster, board, refresh }) {
  const root = get('galleryTools'),
    list = get('galleryList'),
    scope = get('galleryScope'),
    reset = get('galleryReset')
  let gallery = new NameGallery(),
    selected = null

  function render(message) {
    const current = board()
    root.hidden = !current || !gallery.entries.length
    list.replaceChildren()
    reset.disabled = !selected
    if (root.hidden) return
    const visible = gallery.entries.filter(
      (e) => scope.value === 'all' || (scope.value === 'stable' ? e.longest >= 5000 : e.role === scope.value)
    )
    get('galleryCount').textContent =
      visible.length + ' / ' + gallery.entries.length + (gallery.full ? ' · 수집 한도' : '')
    for (const sample of visible) {
      const b = document.createElement('button')
      const c = document.createElement('canvas')
      c.width = sample.image.width
      c.height = sample.image.height
      c.getContext('2d').putImageData(sample.image, 0, 0)
      const caption = document.createElement('span')
      caption.textContent = role(sample) + ' · ' + stamp(sample.at)
      const detail = document.createElement('small')
      const match = gallery.recognized(current, sample)
      detail.textContent = match
        ? '명단 후보 · ' + match
        : '연속 ' + Math.round(sample.longest / 100) / 10 + '초'
      b.type = 'button'
      b.setAttribute('aria-pressed', String(sample === selected))
      b.title = '영상의 해당 시각에서 확인'
      b.append(c, caption, detail)
      b.onclick = async () => {
        if (root.disabled) return
        const seen = gallery
        try {
          const frame = await jump(sample.at)
          if (seen !== gallery || !frame) return
          if (current !== board() || !gallery.matches(frame, current, sample))
            throw Error('자막이 달라졌습니다. 영상을 멈추고 원래 장면에서 확인하세요.')
          selected = sample
          const filtered = roster().filter((p) => compatible(sample, p))
          const candidates = filtered.filter((p) => p.name === match)
          refresh('', candidates.length === 1 ? candidates[0] : null)
          if (filtered.length) get('namePlayer').focus()
        } catch (e) {
          selected = null
          refresh(e.message)
        }
      }
      list.append(b)
    }
    const empty = selected && !roster().some((p) => compatible(selected, p))
    get('galleryHint').textContent =
      message ||
      (selected
        ? role(selected) +
          ' · ' +
          stamp(selected.at) +
          (empty ? ' · 해당 선수를 명단에 추가하고 적용하세요.' : ' · 명단과 원본 자막을 확인하세요.')
        : visible.length
          ? ''
          : '5초 이상 유지된 자막이 없습니다. 전체를 선택하면 짧은 자막도 볼 수 있습니다.')
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }
  function deselect() {
    selected = null
    refresh()
  }
  scope.onchange = deselect
  reset.onclick = deselect
  return {
    render,
    get selected() {
      return selected
    },
    clear() {
      gallery = new NameGallery()
      selected = null
      scope.value = 'stable'
      root.hidden = true
      list.replaceChildren()
      get('galleryCount').textContent = ''
      get('galleryHint').textContent = ''
    },
    leave() {
      selected = null
    },
    observe(ctx, reading, at) {
      gallery.observe(ctx, board(), reading, at)
    },
    check(ctx, ms) {
      if (selected && (Math.abs(ms - selected.at) > 120 || !gallery.matches(ctx, board(), selected)))
        throw Error('선택한 자막과 현재 화면이 다릅니다. 후보를 다시 누르거나 선택을 해제하세요.')
    }
  }
}
