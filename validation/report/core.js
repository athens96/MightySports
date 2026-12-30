'use strict'
const D=JSON.parse(document.querySelector('#payload').textContent)
const $=sel=>document.querySelector(sel)
const $$=sel=>Array.from(document.querySelectorAll(sel))
const page=$('#page')
const F=D.football,groups=F.groups,SK='skill-10-observed',DF='dfl-10-all',MG='metrica-10-all'
const seasons={metrica:'Metrica',dfl:'분데스리가',skill:'호주 A리그'}
const fromCode=k=>k?.split('-')[0]
const league=k=>seasons[fromCode(k)]
const tagFor=(league,hz,mode)=>league+'-'+hz+'-'+(league==='skill'?mode:'all')
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const fmt=(v,d=0)=>Number.isFinite(v)?v.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—'
const pct=(v,d=1)=>Number.isFinite(v)?fmt(v*100,d)+'%':'—'
const ratio=(a,b)=>Number.isFinite(a)&&b>0?a/b:null
const share=(a,b,d=1)=>pct(ratio(a,b),d)
const range=(a,d=1)=>a?`${fmt(100*a[0],d)}–${fmt(100*a[1],d)}%`:'—'
const clock=(s,digits=0)=>{
  const scale=10**digits,tick=Math.round(s*scale),mins=Math.floor(tick/(60*scale)),rest=(tick-mins*60*scale)/scale
  return String(mins).padStart(2,'0')+':'+rest.toFixed(digits).padStart(digits?3+digits:2,'0')
}
const yn=(v,yes='일치',no='차이')=>v?yes:no
const num=v=>fmt(v)
const sum=(rows,k)=>rows.reduce((a,r)=>a+r[k],0)
const badge=(s,style='')=>`<span class="badge ${style}">${esc(s)}</span>`
const labelSource=(s,text)=>`<a href="${esc(s)}" target="_blank" rel="noreferrer noopener">${esc(text)}</a>`
const heading=(pre,title,copy,actions='')=>`<div class="title"><div><div class="eyebrow">${pre}</div><h1>${title}</h1><p>${copy}</p></div>${actions}</div>`
const stat=(name,value,desc,style='')=>`<dl class="metric ${style}"><dt>${name}</dt><dd>${value}</dd><small>${desc}</small></dl>`
const cards=(...items)=>`<div class="grid four">${items.join('')}</div>`
const panel=(title,content,desc='',id='')=>`<section class="panel"${id?' id="'+id+'"':''}><h2>${title}</h2>${desc?'<p class="sub">'+desc+'</p>':''}${content}</section>`
const note=(text,warn=false)=>`<div class="note${warn?' caution':''}">${text}</div>`
const details=(title,body,open=false)=>`<details ${open?'open':''}><summary>${title}</summary>${body}</details>`
const select=(id,caption,options,value,expand=false)=>`<label class="field${expand?' grow':''}" for="${id}">${caption}<select id="${id}">${options.map(([k,v])=>`<option value="${esc(k)}"${String(value)===String(k)?' selected':''}>${esc(v)}</option>`).join('')}</select></label>`
const field=(name,id,type,value)=>`<label class="field" for="${id}">${name}<input id="${id}" type="${type}" value="${esc(value)}"></label>`
const go=(path,text)=>`<a class="action" href="#${path}">${text} ↗</a>`
const bars=rows=>`<div class="bars">${rows.map(([label,v,meta,style='',digits=1])=>`<div class="bar"><span>${label}</span><b>${pct(v,digits)}</b><div class="rail" aria-hidden="true"><span class="${style}" style="width:${Number.isFinite(v)?Math.min(100,Math.max(0,v*100)):0}%"></span></div>${meta?'<small>'+meta+'</small>':''}</div>`).join('')}</div>`
function table(title,labels,rows,classes='freeze') {
  if(rows.some(r=>r.length!==labels.length))throw Error('표 열 개수 오류 '+title)
  return `<div class="table ${classes}" role="region" aria-label="${esc(title)}" tabindex="0"><table><caption class="sr-only">${esc(title)}</caption><thead><tr>${labels.map(l=>`<th scope="col">${l}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(r=>`<tr>${r.map(x=>`<td>${x??'—'}</td>`).join('')}</tr>`).join(''):`<tr><td class="empty" colspan="${labels.length}">조건에 맞는 기록이 없습니다.</td></tr>`}</tbody></table></div>`
}
const performance=(title,rows,d=1)=>table(title,['조건','일치','출력','기준','정밀도','재현율','F1'],rows.filter(r=>r[1]).map(([name,q])=>[name,num(q.tp),num(q.pred),num(q.ref),pct(q.precision,d),pct(q.recall,d),pct(q.f1,d)]))
const scope='정밀도는 프로그램 출력 중 맞은 비율, 재현율은 기준 기록 중 찾은 비율입니다. F1은 두 값의 조화평균입니다. 분모가 0이면 —로 표시합니다.'
const sourceFoot=(text)=>`<p class="small">${text} · <a href="#methods">출처 및 평가 기준</a></p>`
const sbCredit=()=>`<div class="line"><img class="brand-source" src="${D.logo}" alt="StatsBomb"><small>자료 제공 © StatsBomb · 비상업적 연구</small></div>`
const available=(value,fn)=>value?fn(value):note('진행 중인 실험입니다. 집계가 끝난 뒤 표시합니다.')
const tagLabel=(tag,rate=true)=>`${league(tag)}${rate?' '+tag.split('-')[1]+'Hz':''}${fromCode(tag)==='skill'?(tag.endsWith('observed')?' · 감지':' · 추정 포함'):''}`
const matchTitle=r=>esc(r.title)
const imgKeyNames={standard:'기본',detail:'정밀'}
const filmKeyNames={auto:'자동','auto-anchors':'자동 + 기준점',detail:'정밀','detail-anchors':'정밀 + 기준점'}
const modes=[['observed','감지 좌표만'],['all','공급사 추정 포함']]
const baseTags=[SK,DF,MG]
const endpointNames={H:'홈',A:'원정'}
const box=(a,b)=>`${num(a)} / ${num(b)}`
const countpct=(a,b)=>`${share(a,b)} <small>${box(a,b)}</small>`
