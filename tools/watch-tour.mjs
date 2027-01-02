/** One local file. Only explicitly bundled, credited examples are included. */
import { motionCredits } from '../web/sport-credits.mjs'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { gunzipSync } from 'node:zlib'
import { parseArgs } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { bb, loaders, visionPlugins } from './sources.mjs'
import { credits, sampleReplays } from './review.mjs'
import { scenes } from '../web/court-scenes.mjs'
import { replayData, rows } from '../web/library.mjs'

const read = name=>readFile(new URL('../web/'+name,import.meta.url),'utf8')
async function bundle() {
  const result=await build({
    entryPoints:[fileURLToPath(new URL('./watch-tour-ui.mjs',import.meta.url))],
    write:false,bundle:true,minify:true,platform:'browser',target:'es2022',
    format:'iife',plugins:visionPlugins,legalComments:'none'
  })
  return result.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
}

export function soccerWindow(data,start,end,excerpt=false) {
  const within=t=>t>=start && t<end
  const {visual}=data
  const frames=visual.frames.filter(f=>within(f.t))
  if(!frames.length || start<data.start || end>data.end)throw Error('관전 구간에 필요한 위치 정보가 없습니다.')
  const prior=data.frames.findLast(f=>f.time<start)
  return {
    start,end,excerpt,
    before:prior?{stats:prior.stats,score:prior.score}:undefined,
    frames:data.frames.filter(f=>within(f.time)),
    labels:data.labels,order:data.order,reviews:[],
    visual:{
      ...visual,
      frames,settings:{...visual.settings,start,end},
      events:visual.events.filter(e=>e.t<end && (e.known??e.t)<end &&
        (e.score || within(e.t)))
    }
  }
}
async function match() {
  const item=rows(null,[]).find(r=>r.id==='13125')
  const data=await replayData(item,null,{
    ...loaders,
    clips:()=>import(new URL('recorded-clips.mjs',bb)),
    capture:()=>import(new URL('collection.mjs',bb))
  })
  return {item:{...item,note:'베네수엘라 리그 실측 · 당시 동작과 자막을 기록한 좌표 재생입니다.'},data}
}

export async function practiceReplay(media) {
  const [{watchExamples},{exampleRecord}]=await Promise.all([
    import(new URL('watch-examples.mjs',bb)),
    import(new URL('dugout.mjs',bb))
  ])
  const example=watchExamples.practice
  // Check the embedded bytes, so replacing the file during a build cannot change the binding.
  const clips=media.filter(tag=>tag.includes('id="sample-practice"'))
  const video=clips.length===1 && clips[0].match(/^<script type="text\/plain" id="sample-practice">data:video\/mp4;base64,([A-Za-z0-9+/]+={0,2})<\/script>$/)
  if(!video || example?.practice!==true ||
    example.sha256!=='e98071359ecc05a22819cf0b1bd3e3630392bdaf87fa693ea625f499b2fd2edd' ||
    createHash('sha256').update(video[1],'base64').digest('hex')!==example.sha256) {
    throw Error('타석 실습 영상(practice.mp4)이 없거나 앱 예제의 원본과 다릅니다.')
  }
  const record=exampleRecord(example,'practice')
  return replayData({sport:'baseball'},{text:async()=>JSON.stringify(record)},loaders)
}

async function exampleFile(path, expected) {
  const payload=await readFile(resolve(path))
  const raw=(payload[0]===0x1f && payload[1]===0x8b ? gunzipSync(payload) : payload).toString('utf8')
  const record=JSON.parse(raw)
  if(!expected(record) || record.edits)throw Error('예제 분석 원본과 다른 기록입니다.')
  return replayData({sport:'soccer'},{text:()=>raw},loaders)
}
async function checkVideo(video) {
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(resolve(video))) hash.update(chunk)
  if (hash.digest('hex')!=='9eb697b94413cefc4624bf82c1ce7f93b192729a8432aa2f1f4e8850e5064dbe') {
    throw Error('벨몬트 경기 영상의 검증값이 다릅니다. 예제와 같은 무음 원본인지 확인하세요.')
  }
}
async function silentClip(video,id,start,end) {
  const dir=await mkdtemp(resolve(tmpdir(),'watch-clip-'))
  const name=resolve(dir,'excerpt.mp4')
  try {
    execFileSync('ffmpeg',['-nostdin','-v','error','-threads','2','-ss',String(start),'-i',resolve(video),'-t',String(end-start),
    '-map','0:v:0','-map_metadata','-1','-an','-c:v','libx264','-threads','2','-crf','17','-g','30','-pix_fmt','yuv420p',
    '-movflags','+faststart',name])
    const bytes=await readFile(name)
    return `<script type="text/plain" id="sample-${id}">data:video/mp4;base64,${bytes.toString('base64')}</script>`
  } finally {
    await rm(dir,{recursive:true,force:true})
  }
}
async function fieldExamples({metrica,belmont,video,screen},media) {
  const extras=[],credits=[]
  if(screen && !belmont)throw Error('화면 관측 예시에는 벨몬트 영상과 분석 기록이 필요합니다.')
  if (Boolean(video)!==Boolean(belmont))throw Error('벨몬트 분석 기록과 무음 원본을 함께 지정하세요.')
  if(belmont) {
    await checkVideo(video)
    const r=await exampleFile(belmont,d=>d.info?.duration===5578.633 && d.settings?.home==='벨몬트' &&
      d.projection?.method==='tripod' && d.frames?.length===55786)
    const sections=[
      ['belmont',3490,3512,3499.8,'연속 압박','한 명을 벗어나도 또 한 명이 기다리네요. 짧게 줄지 길게 보낼지 먼저 고르고 재생해 보세요.'],
      ['inside',4618,4638,4627.8,'안쪽 지원','동료를 먼저 짚어 드려요. 공이 다시 보이는 순간까지 따라가고, ‘왜요?’에서 두 위치를 비교해 보세요.'],
      ['compare',651,687,658.9,'두 장면 비교','전체창에서 약 21초 동안 이어 보세요. 같은 팀이 또 압박을 받으면 비교 버튼으로 지난번과 이번 배치를 열어 보세요.'],
      ['contest',1078,1093,1084.2,'발밑 경합','상대가 바짝 붙는 순간이에요. ‘왜요?’에서 직전과 경합을 번갈아 보면 두 선수의 간격이 달라져요.'],
      ['keeper',974,996,988.7,'골문 앞','골키퍼와 공격수가 마주쳤어요. 해설 근거를 열어 두 선수 사이가 얼마나 좁아졌는지 보세요.'],
      ['width',4904,4930,4922.3,'반대편','공이 측면에 있을 때 반대편에도 동료가 있었어요. 골 직전부터 다시 볼까요?']
    ]
    if(screen){
      const source=await exampleFile(screen,d=>d.complete && d.info?.source==='screen' &&
        d.settings?.home==='BELMONT' && d.settings.away==='WAKEFIELD' && d.fps===6 &&
        d.info.sampleWidth===854 && d.info.sampleHeight===480 && d.frames?.length===33472 &&
        d.frames.some(f=>f.t===5170.5 && !f.map && f.p?.some(p=>p[0]===33129)))
      sections.push(['squeeze',1158,1172,1163.7,'양옆의 견제',
        '공 양옆에 상대가 있죠. 전체창에서 ‘선수 표시’를 켠 뒤 팀을 바꿔 두 팀의 다음 선택을 비교해 보세요.',source])
      sections.push(['angle',3955,3969,3961.5,'세 동료의 각도',
        '전체창 관전에서 ‘선수 표시’를 켜 보세요. 같은 팀 세 명이 어떻게 자리를 잡았는지, 그 사이에 누가 있는지 볼 수 있어요.',source])
      sections.push(['spacing',5165,5179,5170.5,'두 선수의 틈',
        '공을 놓친 사이 두 선수가 가까워질까요? 직접 예상을 고르고 ‘선수 표시’를 켜 보세요.',source])
    }
    for(const [id,start,end,at,name,hint,source=r] of sections) {
      const from=Math.floor(start/60)+':'+String(start%60).padStart(2,'0')
      media.push(await silentClip(video,id,start,end))
      extras.push({
        id,clip:id,sport:'soccer',name,at,hint:'실제 중계 · '+hint,
        item:{sport:'soccer',title:'벨몬트 vs 웨이크필드',
          note:`2024. 9. 9. · 중계 ${from}부터 ${end-start}초 · 영상에서 판독한 선수와 공의 위치는 추정치입니다.`},
        data:soccerWindow(source,start,end,true)
      })
    }
    credits.push('<a href="https://archive.org/details/snafuinfinitysoccer-boys_090924-vs-wakefield">Belmont Media Center · Belmont vs Wakefield</a> · 2024. 9. 9. · <a href="https://archive.org/metadata/snafuinfinitysoccer-boys_090924-vs-wakefield">CC0</a> · 무음 발췌 및 전술 분석')
  }
  if(metrica) {
    const r=await exampleFile(metrica,d=>d.projection?.method==='coordinates' && d.evidence?.key==='M2' &&
      d.evidence?.group==='metrica' && d.frames?.length===56463)
    extras.push({
      id:'flank',sport:'soccer',name:'측면 전개',at:144.2,
      hint:'실제 경기의 좌표 재생 · 공이 측면으로 갔을 때 상대 수비가 몇 명 따라오는지 짚어보세요.',
      item:{sport:'soccer',title:'홈 vs 원정 · Metrica Sports',note:'Sample Game 2 · 전반 2:12부터 26초 · 실제 경기의 익명 추적 좌표에서 패스를 추정했습니다.'},
      data:soccerWindow(r,132,158)
    },{
      id:'triangle',sport:'soccer',name:'삼각 패스',at:560.12,
      hint:'하늘색 점선을 따라 수비를 돌아갈까요? 잠시 뒤 노란 선으로 실제 선택을 확인해 보세요.',
      item:{sport:'soccer',title:'홈 vs 원정 · Metrica Sports',note:'Sample Game 2 · 전반 9:08부터 27초 · 실제 경기의 익명 추적 좌표에서 패스를 추정했습니다.'},
      data:soccerWindow(r,548,575)
    },{
      id:'carry',sport:'soccer',name:'드리블 후 패스',at:3160.8,
      hint:'동료를 한 번 거칠까요? 답이 뜨면 ‘왜요?’에서 ‘겹쳐 보기’로 공을 몰고 간 길과 실제 패스를 확인하세요.',
      item:{sport:'soccer',title:'홈 vs 원정 · Metrica Sports',note:'Sample Game 2 · 영상 시각 52:30부터 24초 · 실제 경기의 익명 추적 좌표에서 패스를 추정했습니다.'},
      data:soccerWindow(r,3150,3174)
    },{
      id:'choice',sport:'soccer',name:'중앙으로?',at:596.12,
      hint:'중앙의 동료가 보이네요. 실제로 누구에게 줄까요? 답이 나오면 ‘왜요?’에서 두 경로를 겹쳐 보세요.',
      item:{sport:'soccer',title:'홈 vs 원정 · Metrica Sports',note:'Sample Game 2 · 전반 9:46부터 21초 · 익명 좌표에서 패스와 수신 시점의 수비 간격을 추정했습니다.'},
      data:soccerWindow(r,586,607)
    },{
      id:'repeat',sport:'soccer',name:'측면 압박',at:694.92,
      hint:'왼쪽에 수비가 붙었어요. 반대편은 어떨까요? 8초 뒤 ‘왜요?’를 열어 두 장면의 수비 간격을 비교하세요.',
      item:{sport:'soccer',title:'홈 vs 원정 · Metrica Sports',note:'Sample Game 2 · 전반 11:20부터 37초 · 추적 좌표에서 패스를 받은 선수와 가장 가까운 상대의 간격을 추정했습니다.'},
      data:soccerWindow(r,680,717)
    })
    credits.push('<a href="https://github.com/metrica-sports/sample-data/tree/master/data/Sample_Game_2">Metrica Sports · Sample Game 2</a> · 익명 좌표 일부로 경기장과 패스 재구성')
  }
  return {extras, attribution:credits.map(line=>'<p>'+line+'</p>').join('')}
}
export async function watchTour(options={}) {
  const [{games,media},league,court,skin,reviewSkin,watchSkin,script,sources]=await Promise.all([
    sampleReplays(),match(),read('court.html'),read('court.css'),read('style.css'),read('watch.css'),bundle(),credits()
  ])
  const pitch=court.match(/<body>([\s\S]+?)<\/body>/)?.[1]
  if (!pitch || /<script\b/i.test(pitch)) throw Error('코트 전술판의 문서 구조를 확인하세요.')
  const clips=Object.fromEntries(games.map(({clip,item,data})=>[clip,{clip,item,data}]))
  clips.practice.data=await practiceReplay(media)
  const {extras,attribution}=await fieldExamples(options,media)
  const tours=[
    ...extras,
    {...clips.demo, id:'demo', name:'원투패스', sport:'soccer', at:19.8,
      hint:'실제 영상 · 첫 패스를 보내고 다시 받는 선수의 움직임을 보세요.'},
    {...clips.kick, id:'kick', name:'프리킥', sport:'soccer', at:2.9,
      hint:'실제 영상 · 슈팅 직전 공과 발목, 수비벽까지의 거리를 확인하세요.'},
    {...clips.practice, id:'practice', name:'첫발', sport:'baseball', at:6.35,
      hint:'타격 영상에 가상 자막을 입힌 실습 · 스윙부터 타자의 첫발까지 얼마나 걸렸을까요?'},
    {id:'firstbase', name:'1루 경합', sport:'baseball', record:'battle', at:6004.85,
      hint:'실제 경기의 좌표 재생 · 6회초 1볼 2스트라이크. 1루 근처에서 주자와 수비의 움직임을 따라가 보세요.'},
    {id:'nextpitch', name:'다음 한 구', sport:'baseball', record:'battle', at:484.25,
      hint:'실제 경기의 좌표 재생 · 1회초 두 아웃. 2볼 2스트라이크에서 다시 포심으로 갈까요? 구종을 골라 두고 14초만 보세요.'},
    {id:'streak', name:'만루의 선택', sport:'baseball', record:'battle', at:4625.25,
      hint:'실제 경기의 좌표 재생 · 4회말 만루. 커터를 두 번 던진 투수라면 이번엔 어떨까요? 선택하고 25초 정도 지켜보세요.'},
    {...league, id:'battle', name:'만루 승부', sport:'baseball', at:4667.5,
      hint:'실제 경기의 좌표 재생 · 4회말 만루, 같은 공을 몇 번이나 던졌을까요? ‘왜요?’를 누르면 다섯 공을 하나씩 다시 볼 수 있어요.'},
    {id:'tempo', name:'완급 변화', sport:'baseball', record:'battle', at:498.25,
      hint:'실제 경기의 좌표 재생 · 1회초 두 아웃, 두 공의 구속과 볼 카운트를 비교해 보세요. 직접 예상하려면 ‘다음 한 구’부터 열어 보세요.'},
    {id:'basketball',name:'킥아웃',sport:'basketball',at:4.95,
      hint:'가상 훈련 · 골밑으로 수비가 모인 뒤 외곽으로 빠지는 공을 따라가 보세요.'},
    {id:'tennis',name:'다운더라인',sport:'tennis',at:3.2,
      hint:'단식 가상 훈련 · 직선으로 친 뒤 상대가 얼마나 움직였는지 보세요.'},
    {id:'doubles',name:'포치',sport:'tennis',match:'doubles',at:3.2,
      hint:'복식 가상 훈련 · 네트 앞 선수가 가로챌 때 파트너의 위치도 함께 보세요.'},
    ...scenes.map(s=>({...s,scene:s.id}))
  ]
  const digest=createHash('sha256').update(script).digest('base64')
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<title>옆자리 해설 · Mighty Sports</title>
<style id="tourReviewSkin">${reviewSkin}</style>
<style id="tourCourtSkin" media="not all">${skin}</style>
<style>${watchSkin}
${await readFile(new URL('./watch-tour.css',import.meta.url),'utf8')}</style></head>
<body>
<div id="tourHeading">
  <div class="tour-title">
    <span>MIGHTY SPORTS</span><strong>옆자리 해설</strong>
    <div id="tourSports" role="group" aria-label="종목 선택"></div>
    <div class="tour-actions"><button type="button" id="tourAgain">첫 장면으로</button>
    <button type="button" id="tourWatch">전체창 관전
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/></svg></button></div>
  </div>
  <div id="tourPicks" role="group" aria-label="관전할 장면"></div>
  <div class="tour-caption"><span id="tourType"></span><span id="tourHint"></span></div>
</div>
<div role="status" id="tourNotice"></div>
<div id="tourView"></div>
<div id="tourAbout">
  <p>관측한 위치와 자막을 바탕으로 풀이한 장면입니다. 선수 번호와 경기장 위치는 추정일 수 있습니다. 영상 분석과 실시간 관전은 Mighty Sports 로컬 앱에서 이용할 수 있습니다.</p>
  ${motionCredits}
  ${sources}
  ${attribution}
  <p><a href="https://github.com/SkillCorner/opendata-basketball/tree/4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66">SkillCorner</a> · ACB 114086의 일부 추적 좌표입니다. 번호는 장면 안에서만 쓰며 작전은 앱에서 판독합니다.</p>
  <p><a href="https://www.kaggle.com/datasets/sofuskonglevoll/tracknet-tennis/versions/2">TrackNet</a> · 02-08과 07-04 단식 영상을 분석해 얻은 좌표입니다. <a href="https://huggingface.co/datasets/XSpaceCoderX/ACE-Rallies/tree/6d44f4ea65415990429092b81e5fc0be201d65f9">ACE-Rallies</a>의 카메라 보정 정보를 사용했습니다. 공의 바닥 투영은 착지점과 다를 수 있습니다.</p>
</div>
<template id="tourCourt">${pitch}</template>
<script type="application/json" id="tourGames">${JSON.stringify(tours).replaceAll('<','\\u003c')}</script>
${media.join('\n')}
<script>${script}</script></body></html>`
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    metrica:{type:'string'},belmont:{type:'string'},video:{type:'string'},screen:{type:'string'}
  }})
  if(positionals.length!==1)throw Error('저장할 HTML 파일을 한 개 지정하세요.')
  await writeFile(resolve(positionals[0]),await watchTour(values),{flag:'wx'})
}
