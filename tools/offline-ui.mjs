import { createReplay } from '../web/session.mjs'
import { sports } from '../web/library.mjs'

const $ = (id) => document.getElementById(id)
const el = (tag, cls, text) => {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}
function button(text, click, cls) {
  const b = el('button', cls, text)
  b.onclick = click
  return b
}
const games = JSON.parse($('games').textContent)
const tabs = $('picks')
const body = $('body')
let current = -1,
  session
const times = new Map()
function select(index) {
  if (current === index) return
  if (session) {
    times.set(current, session.time())
    session.close()
  }
  const { item, data, clip, at, result } = games[index]
  current = index
  for (const [i, b] of [...tabs.children].entries()) b.setAttribute('aria-pressed', String(i === index))
  const source = clip ? $('sample-' + clip)?.textContent : undefined
  session = createReplay(item, data, { source, el, button, at: times.get(index) ?? at })
  body.replaceChildren(session.root)
  $('source').textContent = source
    ? '무음 예제 영상과 기록을 담았습니다.'
    : data.visual?.broadcastSpeech?.lines?.length
      ? '위치와 기록, 확정한 중계 자막을 담았습니다. 같은 녹화 영상을 연결하면 장면도 볼 수 있습니다.'
    : '위치와 기록을 담았습니다. 같은 녹화 영상을 연결하면 장면도 볼 수 있습니다.'
  $('outcome').open = false
  $('report').textContent = result
}
for (const [i, { item, tab }] of games.entries()) {
  tabs.append(button(sports[item.sport] + ' · ' + (tab || item.title), () => select(i)))
}
select(0)
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) session?.close()
})
