import { get, put, showReport } from './analysis-view.mjs'
import { stamp } from './analysis.mjs'
import { comparePlans, reviewEnd } from './dugout.mjs'
import { exportSheet, node, showGoals, showProfiles, showScenes, sourceLabel, teamTitle } from './dugout-sheet.mjs'
import { saveFile } from './report.mjs'
import { reportPage } from './report-page.mjs'
import { parkReading } from './park-names.mjs'

function partial(parent, d, ms, state, jump) {
  const board = parkReading(d.analysis.lineup, state.index.at(ms))
  const overview = node('div', null, 'sv-overview')
  parent.replaceChildren(overview)
  overview.append(
    node('h3', teamTitle(d)),
    node(
      'p',
      [
        board?.text || '현재 점수 미확인',
        '동작 장면 ' + state.cards.length + '개',
        '직접 기록 ' + state.plays.length + '건'
      ].join(' · '),
      'scoreline'
    ),
    node(
      'p',
      '이 시점까지 확인한 동작과 직접 기록을 집계합니다. 경기 결과와 전체 표는 전체 기록에서 확인하세요.',
      'hint'
    )
  )
  showGoals(parent, d, state.rows, jump)
  showProfiles(parent, d, state, 'both', jump)
  showScenes(parent, state, 'both', jump)
}

function partialPage(content, label) {
  const doc = document.implementation.createHTMLDocument('야구 경기 리포트')
  const meta = doc.createElement('meta')
  meta.charset = 'utf-8'
  const vp = doc.createElement('meta')
  vp.name = 'viewport'
  vp.content = 'width=device-width,initial-scale=1'
  const style = node(
    'style',
    `
 body{color:#163731;background:#f4f7f6;margin:0 auto;padding:24px;max-width:940px;font:16px/1.5 system-ui;overflow-wrap:anywhere}
 h1,h3{letter-spacing:-.04em}h4,p{margin:.4rem 0}
 section,details{border:1px solid #dae4df;background:white;border-radius:12px;margin-top:12px;padding:12px;break-inside:avoid}
 .scoreline,.onTarget{color:#076244;font-weight:bold}.offTarget{color:#9c4607}.hint,small{color:#4d645d}
 .evidenceLinks{display:flex;flex-wrap:wrap;gap:8px;font-size:.9rem}
 `
  )
  doc.head.prepend(meta, vp, style)
  const copy = content.cloneNode(true)
  for (const button of copy.querySelectorAll('button')) button.replaceWith(node('strong', button.textContent))
  for (const details of copy.querySelectorAll('details')) details.open = true
  doc.body.append(node('h1', '야구 경기 리포트'), node('p', label), copy)
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}

export function baseballReport({ source, ms, jump, select, fromDesk = false }) {
  const d = source
  const dialog = get('matchReport'),
    root = get('reportContent')
  const end = reviewEnd(d)
  let all = !!d.game || ms >= end
  let state, caption
  const dispose = () => {
    for (const id of [
      'reportHtml',
      'reportPlans',
      'reportPlayers',
      'reportEvents',
      'reportNow',
      'reportAll',
      'reportClose'
    ])
      get(id).onclick = null
    dialog.onclose = null
    root.replaceChildren()
  }
  function close() {
    if (dialog.close) dialog.close()
    else dialog.removeAttribute('open')
    dispose()
  }
  const go = (time) => {
    close()
    jump(time)
  }
  function draw() {
    const until = all ? Infinity : ms
    state = d.game ? null : comparePlans(d, until)
    caption = [sourceLabel(d), all ? '전체 기록' : '현재 시각까지', d.game ? null : stamp(all ? end : ms)]
      .filter(Boolean)
      .join(' · ')
    put('reportRange', caption)
    get('reportNow').hidden = get('reportAll').hidden = !!d.game
    get('reportNow').setAttribute('aria-pressed', String(!all))
    get('reportAll').setAttribute('aria-pressed', String(all))
    get('reportPlans').disabled = !state?.rows.length
    if (all) {
      showReport(
        d,
        (time, key, revision, evidence) => {
          close()
          if (fromDesk || d.example) jump(time)
          else select(time, key, revision, evidence)
        },
        root
      )
      const overview = node('div', null, 'sv-overview')
      overview.append(node('h3', teamTitle(d)))
      const summary = root.querySelector(':scope > .scoreline, :scope > .hint')
      if (summary) overview.append(summary)
      root.prepend(overview)
    } else partial(root, d, ms, state, go)
    root.scrollTop = 0
  }
  get('reportNow').onclick = () => {
    all = false
    draw()
  }
  get('reportAll').onclick = () => {
    all = true
    draw()
  }
  get('reportClose').onclick = close
  dialog.onclose = dispose
  get('reportHtml').onclick = () =>
    saveFile('baseball-report.html', all ? reportPage(d) : partialPage(root, caption), 'text/html;charset=utf-8')
  for (const [id, kind] of [
    ['reportPlans', 'plans'],
    ['reportEvents', 'events'],
    ['reportPlayers', 'players']
  ])
    get(id).onclick = () =>
      saveFile('baseball-' + kind + '.csv', exportSheet(kind, d, state), 'text/csv;charset=utf-8')
  draw()
  if (!dialog.open) {
    if (dialog.showModal) dialog.showModal()
    else dialog.setAttribute('open', '')
  }
  return close
}
