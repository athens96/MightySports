// A portable review file embeds only already rendered, silent clips and the report.
import { displayPlayer, esc, events, reportStyle, resultHTML, teamName, time, types } from './match.mjs'
import { frameCount } from './clips.mjs'
import { goalReviews } from './commentary.mjs'

export function chapters(record, edits, ranges, fps = 25) {
  if (!Number.isInteger(fps) || fps < 1 || fps > 60 || !ranges.length)
    throw Error('내보낼 영상의 구간과 프레임률을 확인하세요.')
  const list = events(record, edits)
  let frames = 0,
    prev = record.settings.start
  return ranges.map(([from, to]) => {
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < prev || from >= to || to > record.settings.end)
      throw Error('녹화 시간 순서와 구간을 확인하세요.')
    const start = frames / fps
    const n = frameCount(from, to, fps)
    if (n < 1) throw Error('영상 한 장보다 짧은 구간입니다.')
    frames += n
    prev = to
    const segment = list.filter((e) => e.t >= from && e.t < to && (e.known ?? e.t) < to)
    const goal = segment.find((e) => e.type === 'goal')
    const e =
      goal || segment.find((e) => e.type === 'shot') || segment.find((e) => !['score', 'check'].includes(e.type))
    const who = e ? displayPlayer(e.player, e.no) || (e.side === '?' ? '' : teamName(record, e.side)) : ''
    const what = e ? types[e.type] + (e.source === 'motion' && !e.reviewed ? ' 후보' : '') : '경기 장면'
    const label = [what, who].filter(Boolean).join(' · ')
    return { start, end: frames / fps, from, to, label }
  })
}

const styles = `
*{box-sizing:border-box}
html{color-scheme:light;background:#f2f5f2;color:#162521;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",system-ui,sans-serif;letter-spacing:-.015em;font-variant-numeric:tabular-nums}
body{max-width:1216px;margin:auto;padding:0 24px 54px}
[hidden]{display:none!important}
header,nav,.status,.rail h2,.brand{display:flex;align-items:center;gap:10px}
header{justify-content:space-between;padding:24px 0 20px}
.brand{font-size:23px;letter-spacing:-.045em;color:#0a251f;font-weight:800}
.brand i{display:block;width:14px;height:23px;background:#207b55;transform:skew(-18deg);border-radius:2px;box-shadow:7px 0 #b0e851;margin:0 8px 0 4px}
header small{color:#4d635a;font-weight:600}
button{font:inherit;cursor:pointer;text-align:left;border:none}
button:focus-visible,video:focus-visible,a:focus-visible{outline:3px solid #288eec;outline-offset:4px}
nav{gap:8px;flex-wrap:wrap;margin:0 0 15px}
nav button{padding:10px 15px;color:#3b5148;background:#fff;border:1px solid #dae3dd;border-radius:11px;font-weight:680;font-size:14px}
nav button[aria-pressed=true]{background:#17372d;border-color:#17372d;color:#fff}
nav button[aria-pressed=true] span{color:#cef864}
nav span{color:#557268;margin-right:8px;font-size:12px;font-weight:500}
.viewer{display:grid;grid-template-columns:minmax(0,1fr) minmax(230px,26%);border-radius:18px;background:#101618;box-shadow:0 6px 22px #233d3020;overflow:hidden}
.screen{min-width:0;display:flex;flex-direction:column;justify-content:center}
video{width:100%;display:block;aspect-ratio:1600/864;background:#101618}
.status{justify-content:space-between;color:#bed1c9;font-size:12px;padding:12px 20px;background:#192427}
.status output{font-weight:650;color:#d1fa77}
.rail{padding:20px;background:#182225;border-left:1px solid #273437;color:#eaf0ef;min-width:0}
.rail h2{font-size:16px;margin:0 0 14px;justify-content:space-between}
.rail h2 small{font-size:12px;color:#b7c4c6;font-weight:500}
.segments{display:grid;gap:7px;max-height:400px;overflow:auto;padding:5px;margin:-5px}
.segments button{padding:12px 14px;background:#223033;color:inherit;border-radius:10px;overflow-wrap:anywhere;font-size:14px;font-weight:650}
.segments button:hover{background:#334649}
.segments time{color:#b5c7c6;font-size:12px;display:block;margin-bottom:4px;font-weight:500}
.segments button[aria-current=true]{background:#d2f981;color:#12271b}
.segments button[aria-current=true] time{color:#335133}
.rail p{margin:15px 0 0;color:#b9c6c6;font-size:12px}
.result{margin:20px 0 0;padding:28px;border:1px solid #dae3dd;background:#fff;border-radius:18px}
.result h2{line-height:1.3}
.result th{background:#eef5ee}
.result p{overflow-wrap:anywhere}
@media(max-width:830px){body{padding:0 12px 32px}header{padding:16px 0}header small{font-size:11px}
.viewer{display:block}.rail{padding:16px}.rail h2{margin:0 0 10px}.rail p{margin:10px 0 0}
.segments{display:flex;overflow:auto}.segments button{flex:1 0 max-content;max-width:85vw;padding:8px 12px}
nav{flex-wrap:nowrap;overflow:auto;padding:5px;margin:-5px -5px 8px}nav button{flex:none}
.result{padding:16px}.result h2{font-size:20px}.result .resultScore{font-size:28px}.status{padding:10px 12px;font-size:11px}}
@media print{.viewer,nav,header small{display:none}body{padding:0}.result{padding:0;margin:0;border:none}}
`

// This script is static. Team names, captions and labels stay in escaped HTML.
const player = `
const games=Array.from(document.querySelectorAll('section[data-game]'))
const tabs=Array.from(document.querySelectorAll('[data-tab]'))
function select(index){
  games.forEach((section,i)=>{
    if(i!==index&&!section.hidden)section.querySelector('video').pause()
    section.hidden=index!==i
  })
  tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===index)))
}
tabs.forEach((tab,i)=>tab.onclick=()=>select(i))
for (const section of games){
 const video=section.querySelector('video')
 const steps=Array.from(section.querySelectorAll('button[data-offset]'))
 const status=section.querySelector('output')
 const left=n=>String(n).padStart(2,'0')
 function show(){
   const t=video.currentTime
   let step=steps[0]
   for(const b of steps)if(t+1e-6>=Number(b.dataset.offset))step=b
   for(const b of steps)b.setAttribute('aria-current',String(b===step))
   const sec=Math.min(Number(step.dataset.to),Number(step.dataset.from)+Math.max(0,t-Number(step.dataset.offset)))
   const value=Math.floor(sec*10+1e-5)
   status.textContent='원본 '+(value>=36000?Math.floor(value/36000)+':':'')+left(Math.floor(value/600)%60)+':'+left(Math.floor(value/10)%60)+'.'+value%10
 }
 for(const b of steps)b.onclick=()=>{
   video.currentTime=Number(b.dataset.offset)
   show()
   video.play().catch(()=>{status.textContent='영상의 재생 버튼을 누르세요.'})
 }
 for(const ev of ['timeupdate','seeked','loadedmetadata'])video.addEventListener(ev,show)
 video.addEventListener('error',()=>{status.textContent='H.264 재생을 지원하는 브라우저에서 여세요.'})
 show()
}
if(/^#\\d+$/.test(location.hash)){
 const index=Number(location.hash.slice(1))-1
 if(index>=0&&index<games.length)select(index)
}
`

function base64(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(text))
    throw Error('영상 데이터 형식을 확인하세요.')
  return text
}

export function highlightReport(items) {
  if (!items.length) throw Error('선택된 경기가 없습니다.')
  const title = (r) => esc(r.settings.home) + ' vs ' + esc(r.settings.away)
  const menu =
    items.length > 1
      ? `<nav aria-label="경기 선택">${items.map(({ record }, i) => `<button data-tab="${i}" aria-pressed="${!i}"><span>${String(i + 1).padStart(2, '0')}</span>${title(record)}</button>`).join('')}</nav>`
      : ''
  const pages = items
    .map(({ record, edits, ranges, video, poster, fps = 25 }, i) => {
      const parts = chapters(record, edits, ranges, fps)
      const marks = parts
        .map(
          ({ start, from, to, label }, j) =>
            `<button data-offset="${start}" data-from="${from}" data-to="${to}" aria-current="${!j}"><time>${time(from, true)} – ${time(to, true)}</time>${esc(label)}</button>`
        )
        .join('')
      return `<section data-game="${i}" aria-label="${title(record)}" ${i ? 'hidden' : ''}>
    <div class="viewer"><div class="screen"><video muted playsinline controls preload="metadata" aria-label="${title(record)} 경기 분석" ${poster ? 'poster="data:image/png;base64,' + base64(poster) + '"' : ''} src="data:video/mp4;base64,${base64(video)}"></video>
    <div class="status"><output></output><span>영상 속 기록은 재생 시점 기준</span></div></div>
    <div class="rail"><h2>장면 바로가기 <small>${parts.length}구간 · ${time(parts.at(-1).end, true)}</small></h2>
    <div class="segments">${marks}</div>
    <p>표시된 시각은 원본 녹화 시간입니다. 아래 리포트는 분석한 전체 구간을 집계합니다.</p></div></div>
    ${resultHTML(record, edits, {goalReads:goalReviews(record, edits)})}</section>`
    })
    .join('')
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
  <title>${items.length > 1 ? '해외 축구' : title(items[0].record)} · Mighty Sports 경기 리포트</title>
  <style>${reportStyle}${styles}</style></head>
  <body><header><div class="brand"><i></i>Mighty Sports</div><small>경기 영상 리포트  ·  무음</small></header>
  <main>${menu}${pages}</main><script>${player}</script></body></html>`
}

export async function readVideo(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(Error('영상 리포트를 만들 메모리가 부족합니다. 구간을 줄여 보세요.'))
    reader.readAsDataURL(blob)
  })
}
