import { captureButton, capturePanel, captureControls, kitChoice, kitControls } from './watch-capture.mjs'
import { followFlank, flankPicture, followOutlet, followChannel, followGroup, followPicture, pairPictures, lanePictures, directOption, mateGap, separationReading } from './watch-response.mjs'
import { repeatedPlays } from './watch-repeat.mjs'
import { nextChoice, choiceRow, choiceSummary } from './watch-choice.mjs'
import { briefMarkup, miniMarkup, liveBrief, miniControls, readingFrame, secondLine } from './watch-mini.mjs'
import { broadcastWait, lacking, plainCaption, plainPhase, pointedPlayer, rowNames, settledState, steadyRead, tacticRead, undecided, unsaid, waitingLine } from './watch-lines.mjs'
import { layoutPanel, watchLayout } from './watch-layout.mjs'
import { watchNotes } from './watch-notes.mjs'
import { voicePanel } from './watch-voice.mjs'
import { observedTactic } from './watch-plays.mjs'
import { miniClock } from './watch-motion.mjs'
import { drawWatchMap, frameGap, tweenWatchMap, soccerTactic, tacticInk, tacticArea, replayArea, watchScene, watchRadar, followPointed, labelOverlap, motionBoard, questionBoard, sameField, deskComparison, deskPlayers, comparisonArea, comparisonStart, routeOverlay } from './watch-map.mjs'

const svg = (path) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
const stand = svg('M2 13h5l3-9 4 16 3-10 2 3h3')
const expand = svg('M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5')
const collapse = svg('M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5')
const rewind = svg('M3 5v6h6M3 11a9 9 0 1 1 2 7M12 8v5l3 2')
const pitch = svg('M3 5h18v14H3zM12 5v14 M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0')
const team = '<option value="">흐름 따라</option>'
const levels = '<option value="all">옆자리 해설</option><option value="play">한 수 예상</option><option value="key">핵심만</option><option value="off">해설 끄기</option>'
const voice = {good:'잘한 점', caution:'아쉬운 점', next:'다음 수'}
const categories = {...voice, alert:'주의할 점', ball:'공 위치', result:'실제 전개'}
const toneKind = (cue,tone) => {
  if(tone==='next' && cue.reply?.result)return cue.gapped?'ball':'result'
  if(tone==='caution' && cue.screenReading?.kind==='squeeze')return 'alert'
  if(tone==='caution' && cue.reply?.topic==='패스 후보' && cue.reply.delivery?.matched)return 'alert'
  return tone
}
const toneLabel = (cue,tone) => categories[toneKind(cue,tone)]
const deskHTML = `
  <div class="sv-row sv-heading">
    <strong>${stand} 옆자리 해설</strong>
    <div class="sv-below" role="group" aria-label="영상 바로 아래에 표시">
      <button type="button" id="watchBelowDesk" aria-pressed="true">해설</button>
      <button type="button" id="watchBelowField" aria-pressed="false">전술판</button>
    </div>
    <span id="watchDeskSource"></span>
    <button type="button" class="sv-open" id="watchEnter" title="해설과 미니 경기장 · 2D, 3D, 근접">${expand} 전체창 관전</button>
  </div>
  <div class="sv-row sv-setting">
    <select id="watchDeskTeam" aria-label="해설할 팀">${team}</select>
    <select id="watchDeskLevel" aria-label="해설 빈도">${levels}</select>
    ${kitChoice('Desk')}
    <span id="watchDeskFeed" hidden></span>
    <span id="watchDeskAt"></span>
  </div>
  <div id="watchDeskChoice" class="sv-choice" role="group" aria-label="내 예상" hidden></div>
  <button id="watchDeskPickReview" type="button" hidden></button>
  <div id="watchDeskScene">
    <div id="watchDeskLock" class="sv-row" hidden>
      <strong id="watchDeskHeld"></strong>
      <span id="watchDeskNow"></span>
      <button type="button" id="watchDeskFollow">해설 따라가기</button>
    </div>
    <div class="sv-row sv-summary">
      <span id="watchDeskClub"></span><strong id="watchDeskPhase"></strong><span id="watchDeskTags"></span>
      <span id="watchDeskDirection" hidden></span>
    </div>
    <div class="sv-steps" id="watchDeskSteps" hidden></div>
    <p id="watchDeskLead" hidden></p>
    <div class="sv-duel" id="watchDeskDuel" hidden></div>
    <div class="sv-flow" id="watchDeskFlow" hidden></div>
    <div class="sv-call" id="watchDeskCall" hidden></div>
    <div id="watchDeskLines"></div>
    <div class="sv-call" id="watchDeskStakes" hidden></div>
    <div class="sv-tactics" id="watchDeskTactics" hidden></div>
    <div class="sv-row sv-proof">
      <button type="button" id="watchDeskWhy" title="이 장면의 근거를 고정해서 읽기" aria-expanded="false" aria-controls="watchDeskFacts">판독 근거</button>
      <span id="watchDeskFirst"></span>
      <button type="button" id="watchDeskAgain">${rewind} 장면 처음</button>
    </div>
    <button type="button" id="watchDeskOverlay" aria-controls="watchDeskPair" aria-pressed="false" hidden>겹쳐 보기</button>
    <button type="button" id="watchDeskZoom" aria-controls="watchDeskPair" hidden></button>
    <div id="watchDeskPair" role="group" aria-label="처음과 결과 비교" hidden></div>
    <div id="watchDeskActors" hidden></div>
    <ul id="watchDeskFacts" hidden></ul>
  </div>
  <p id="watchDeskWait" hidden><span id="watchDeskIdle"></span><small id="watchDeskReason" hidden></small></p>
  <div id="watchDeskRepeats" role="group" aria-label="다시 나온 전술" hidden></div>
  <div id="watchRecent" hidden></div>
  <div id="watchWrapup" hidden>
    <div class="sv-row">
      <strong id="watchWrapTitle"></strong>
      <button type="button" id="watchWrapToggle" aria-controls="watchWrapList">복기하기</button>
      <button type="button" id="watchWrapStart">처음으로</button>
    </div>
    <div id="watchWrapList" hidden></div>
  </div>`
const hudHTML = `
  <div id="watchFeet" hidden aria-hidden="true"><svg width="100%" height="100%" fill="none"></svg></div>
  <div id="watchBall" hidden aria-hidden="true"></div>
  <div id="watchMarks" hidden aria-hidden="true"></div>
  <div class="sv-hud-top">
    <div class="sv-score-box"><div class="sv-strip">
      <span id="watchStatus"></span><span id="watchHome"></span><b id="watchScore"></b><span id="watchAway"></span>
      <time id="watchClock"></time>
    </div>
    <div class="sv-status-line">
      ${captureButton}
      ${capturePanel}
      ${kitChoice()}
      <button type="button" id="watchNow" hidden aria-expanded="false" aria-controls="watchFacts" title="현재 장면의 전술을 고정해서 보기">장면 고정</button>
      <div id="watchPulse" hidden></div>
    </div>
    <button id="watchPickReview" type="button" aria-controls="watchFacts" hidden></button>
    <button type="button" id="watchRepeat" aria-controls="watchFacts" hidden></button>
    <button type="button" id="watchReturn" hidden>실시간 복귀</button></div>
    <div class="sv-tools">
      <button type="button" id="watchLayoutQuick" aria-expanded="false" aria-controls="watchLayoutPanel" title="해설과 미니 경기장 배치 편집">배치 편집</button>
      <button type="button" id="watchSettings" aria-label="관전 설정" aria-expanded="false" aria-controls="watchSettingsPanel" title="팀 · 해설 · 화면 배치">
        ${svg('M3 6h8m4 0h6M3 18h3m4 0h11M13 4a2 2 0 1 1 0 4 2 2 0 1 1 0-4ZM8 16a2 2 0 1 1 0 4 2 2 0 1 1 0-4Z')}
      </button>
      <div id="watchSettingsPanel" role="group" aria-label="관전 설정">
      <label for="watchTeam">팀 선택</label>
      <select id="watchTeam" aria-label="관전 해설할 팀">${team}</select>
      <label for="watchLevel">해설 빈도</label>
      <select id="watchLevel" aria-label="관전 해설 빈도">${levels}</select>
      <div id="watchReviewSettings" hidden>
        <button type="button" id="watchReviewManual" disabled>앞선 작전 다시보기</button>
        <button type="button" id="watchReviewPreference" aria-label="중단 때 작전 자동 다시보기" aria-pressed="true">자동 켬</button>
      </div>
      <button type="button" id="watchMore" aria-pressed="false" aria-controls="watchConversation watchPulse">해설 세부 정보</button>
      <button type="button" id="watchLocate" hidden aria-pressed="false" aria-controls="watchMarks watchFeet">선수 표시</button>
      <button type="button" id="watchBallToggle" hidden aria-label="공 찾기" aria-controls="watchBall" aria-pressed="false">${svg('M3 8V4a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v4m0 8v4a1 1 0 0 1-1 1h-4m-8 0H4a1 1 0 0 1-1-1v-4 M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8')}<span>공 찾기</span></button>
      <button type="button" id="watchMapToggle" aria-label="미니 전술판" title="미니 전술판" aria-pressed="true">${pitch}<span>전술판</span></button>
      <button type="button" id="watchLayout" aria-label="화면 배치" aria-expanded="false" aria-controls="watchLayoutPanel" title="해설과 미니 경기장 위치 · 크기 · 글자 크기 · 투명도">
        ${svg('M3 4h18v16H3zM3 9h18M13 9v11')}<span>화면 배치</span>
      </button>
      </div>
      <button type="button" id="watchHistory" hidden aria-expanded="false" aria-controls="watchLog" aria-label="최근 주요 장면과 해설" title="최근 주요 장면과 해설">${rewind}</button>
      <button type="button" id="watchClean" aria-pressed="false" title="중계 위 정보 숨기기">영상만</button>
      <button type="button" id="watchLeave" aria-label="기본 모드" title="기본 화면으로 돌아가기 (Esc)">${collapse}<span>기본 모드</span></button>
    </div>
    ${layoutPanel}
  </div>
  <aside id="watchFacts" hidden aria-label="선택한 해설의 근거">
    <div class="sv-proof-head">
      <strong id="watchProofLabel"></strong>
      <button type="button" id="watchRefresh" aria-controls="watchFacts" title="현재 중계 시각의 전술로 바꿔 보기">지금 보기</button>
      <button type="button" id="watchProofClose" aria-label="근거 닫기">닫기</button>
    </div>
    <div class="sv-call" id="watchCall" hidden>
      <span id="watchPrompt"></span>
      <button type="button" id="watchEarlier">여기부터 보기</button>
    </div>
    <div id="watchPair" role="group" aria-label="비교할 순간" hidden>
      <button type="button" id="watchBefore" aria-controls="watchStill" aria-pressed="false"></button>
      <button type="button" id="watchAfter" aria-controls="watchStill" aria-pressed="true"></button>
      <button type="button" id="watchOverlay" aria-controls="watchStill" aria-pressed="false" hidden>겹쳐 보기</button>
      <button type="button" id="watchZoom" aria-controls="watchStill" hidden></button>
    </div>
    <canvas id="watchStill" width="456" height="296" aria-label="해설 시점의 전술판"></canvas>
    <div id="watchMotion" hidden>
      <button type="button" id="watchMotionPlay" aria-controls="watchStill" aria-pressed="false">움직임 재생</button>
      <input id="watchMotionAt" type="range" min="0" max="0" step="1" aria-label="전술판 복기 시각" />
      <time id="watchMotionTime"></time>
    </div>
    <p id="watchStillLabel"></p>
    <div id="watchPinKey"></div>
    <div id="watchProofContent"></div>
    <button type="button" id="watchProofAgain">이 시각으로 이동</button>
  </aside>
  <div id="watchLog" hidden aria-label="주요 전개 시각"></div>
  <div class="sv-hud-bottom">
    <div id="watchConversation" hidden role="group" aria-label="경기 해설">
    <div id="watchPastLines" class="sv-chat-past" role="group" aria-label="앞선 해설"></div>
    ${briefMarkup}
    <div id="watchSpeech" hidden>
      <div class="sv-read" data-read="now">
        <span class="sv-read-name">${rowNames.now}</span>
        <div class="sv-read-body" id="watchSpeechNow">
          <div class="sv-row sv-kicker">
            <strong id="watchClub"></strong><b id="watchPhase"></b><span id="watchTags"></span>
            <span id="watchDuel" class="sv-duel" hidden></span>
          </div>
          <div id="watchSpeechSteps" class="sv-steps" hidden></div>
          <p id="watchNowLine" class="sv-read-line" hidden></p>
          <div class="sv-line">
            <span id="watchTone"></span><p id="watchComment" class="sv-latest" aria-live="polite" aria-atomic="true"></p>
          </div>
          <p class="sv-angle" id="watchAngle" hidden></p>
        </div>
      </div>
      <div class="sv-read" data-read="next" id="watchSpeechNext">
        <span class="sv-read-name">${rowNames.next}</span>
        <div class="sv-read-body"><p id="watchNextLine" class="sv-read-line" hidden></p></div>
      </div>
      <div id="watchChoice" class="sv-choice" role="group" aria-label="내 예상" hidden></div>
      <div class="sv-row sv-source">
        <span id="watchStamp"><span id="watchPast" hidden>직전 장면 · </span><span id="watchBasis"></span></span>
        <button type="button" id="watchWhy" aria-expanded="false" aria-controls="watchFacts">왜요?</button>
        <button type="button" id="watchAgain">${rewind} 장면 처음</button>
      </div>
    </div>
    </div>
    ${miniMarkup}
    <div id="watchTactic" hidden aria-live="polite" aria-atomic="true">
      <strong id="watchTacticTime"></strong>
      <b id="watchTacticName"></b> <span id="watchTacticNote"></span>
    </div>
    <button type="button" id="watchReviewSlow" hidden title="마지막 구간만 느리게 · 근접 또는 2D 확대 선택" aria-label="앞선 작전 마지막 구간 0.5배속 다시보기"><span>작전 </span>0.5배속</button>
    <div id="watchReviewTools" hidden role="group" aria-label="앞선 작전 하이라이트">
      <button type="button" id="watchReviewPlay"></button>
      <button type="button" id="watchReviewAuto" aria-label="작전 자동 다시보기"></button>
    </div>
  </div>`

const instant = t => stamp(t)+'.'+Math.floor(((t||0)%1)*10+.00001)
const stamp = t => {
  const n = Math.max(0, Math.floor(t || 0))
  return [Math.floor(n / 60), n % 60].map(v => String(v).padStart(2, '0')).join(':')
}
const label = c => c.sides?.find(s => s.id === c.side)?.name || ''
const tags = c => [c.plan, ...(c.tags || [])].filter(Boolean).join(' · ')
const cleanList = list => [...new Set((list || []).filter(Boolean))]
const palette = color => /^#[0-9a-f]{6}$/i.test(color) ? color : '#aababf'
const signature = c => [c.sport, c.period, c.scene, c.side, c.key || c.phase, c.plan].join('|')
const priority = c => c.priority ?? 1

// Speech uses the recording clock. A short loss of possession within the
// same uninterrupted shot can finish a sentence. An explicit cut cannot.
function shapeBoard(board, story) {
  if (!board) return
  // A raw camera comparison must never acquire metric coordinates just
  // because the main pitch happens to have an approximate projection.
  if (story.screen && !board.screen) {
    if (!(board.aspect > 0)) return
    const [w, h] = [16, 16 / board.aspect]
    const players = board.players
      .filter((p) => p.spot && p.spotHeight > 0)
      .map((p) => ({
        ...p,
        xy: [w * p.spot[0], h * (p.spot[1] + p.spotHeight)]
      }))
    board = { screen: true, fromProjection: true, size: [w, h], time: board.time, period: board.period, players }
  }
  if (story.motion) return { ...board, pins: [], passes: [], option: null, owner: undefined }
  const ids = story.ids || []
  const pins = ids.map((id) => ({
    id,
    title: story.threat
      ? id === story.runner
        ? story.neutral
          ? '골문 쪽 이동'
          : '침투'
        : '골키퍼'
      : id === story.guard
        ? '길목 견제'
        : '비교 선수',
    kind: 'movement'
  }))
  const points = story.links?.map((id) => board.players.find((p) => p.id === id)?.xy)
  const lines = points?.length >= 2 && points.every(Boolean) ? [points] : []
  return { ...board, pins, lines, passes: [], option: null, owner: undefined, trail: [] }
}

function shapeDetail({ frame, story }) {
  const { sport, at, t, scene, period, sides } = frame
  const comparison = story.comparison && measuredLayout(frame)
  const board = comparison?.board || shapeBoard(frame.board, story)
  const proof = story.collective
    ? '선수 번호와 관계없이 같은 구역에 양 팀이 함께 보이는지 비교했어요.'
    : story.motion
      ? '공이 이동한 방향을 비교했어요. 패스 성공과 소유 팀은 아직 몰라요.'
      : story.screen
        ? '화면에 함께 보이는 선수 기준이에요. 실제 거리와 공을 가진 팀은 짐작하지 않아요.'
        : '같은 선수들의 위치를 여러 번 비교했어요. 화면 밖 선수와 공 소유는 판단에 넣지 않았어요.'
  const ids = story.ids || []
  const actors = board?.players
    ?.filter((p) => ids.includes(p.id))
    .map((p) => p.label)
    .filter(Boolean)
  const facts = [proof]
  if (story.evidence) facts.push(story.evidence)
  if (board?.lines?.length) facts.push('선은 해설에서 비교한 선수 사이를 이어요. 실제로 패스한 경로는 아니에요.')
  if (!story.collective && actors?.length) facts.push('비교한 선수 · ' + actors.join(' · ') + ' (T는 추적 번호)')
  if (!story.screen && frame.facts) facts.push(...frame.facts)
  return {
    sport,
    at,
    t,
    scene,
    period,
    sides,
    side: story.side,
    board,
    start: story.from,
    key: 'visible/' + story.title,
    phase: story.title,
    priority: 0,
    passive: true,
    playStory: story,
    good: story.good,
    caution: story.caution,
    source: story.motion ? '공의 이동' : story.screen ? '화면 속 배치' : '선수 배치',
    facts,
    screenReading: comparison?.screenReading,
    mapLabel: story.screen ? '화면에서 본 간격' : story.motion ? '공의 이동' : '비교한 선수'
  }
}

function measuredLayout(c) {
  const v=c?.layout
  if(!v || !c.wait || !c.soft || c.obscured || c.scene!==v.scene || v.period!==c.period ||
     v.t!==c.t || !v.passive || !Number.isFinite(v.at) || v.at>c.t || c.t-v.at>.31)return
  return v
}
export function currentSelection(cue,t=cue?.t) {
  const layout=cue?.wait && measuredLayout(cue)
  const story=cue?.playStory
  const c=layout && story?.comparison ? {...layout,playStory:story,
    facts:[...layout.facts,'두 선수를 잇는 선은 실제로 패스한 경로가 아니에요.']} :
    story?.shape ? shapeDetail({frame:cue,story}) : cue?.wait ? layout : undecided(cue) ? null : cue
  if(c && !c.wait && Number.isFinite(c.at) && c.at<=t && c.t<=t && c.phase &&
    (c.board || c.guide || c.facts?.length || c.duel || c.tactics?.length || lineOptions(c).length))return c
}
function lineOptions(c) {
  return [...new Set([c.prefer,'caution','good','next'].filter(k => k && c[k]))]
}
function phrase(text) {
  return String(text).replace(/[0-9]+(\.[0-9]+)?/g, '#')
}
function readingTime(line) {
  return Math.min(6.4, Math.max(3.6, .85 + [...line.replace(/\s/g, '')].length * .092))
}
const memorySeconds = 540
export function selectComment(cue, previous, playing, level, spoken = []) {
  if (level === 'off' || (cue.wait && !cue.soft)) return null
  const age = previous && playing && !previous.cue.passive && previous.cue.scene === cue.scene ? cue.t - previous.shown : Infinity
  const same = age >= 0 && Number.isFinite(age)
  const identity = signature(cue)
  const important = priority(cue) >= 2
  const urgent = (priority(cue) >= 3 || cue.playStory?.attempt) && previous?.identity !== identity &&
    (!playing || !spoken.some(v=>v.identity===identity))
  if (same && !urgent && age < previous.hold) return previous
  if (cue.wait || undecided(cue) || cue.playStory?.shape || (cue.passive && playing) || (level === 'key' && !important)) return null
  const choices = lineOptions(cue).filter(k=>!cue.reply || !cue.prefer || k===cue.prefer)
  if (!choices.length) return null
  // Time to actually watch. A routine phase may remain in the score strip
  // for minutes without another banner repeating the same instruction.
  const replayAfter = important ? 26 : priority(cue) ? 72 : 135
  const last = spoken.at(-1)
  if (playing && !urgent) {
    if (!important && last && cue.t - last.shown < (priority(cue) ? 8 : 14)) return null
    const quietFor=cue.watchFor?.holdSetup?45:14
    if (spoken.some(v=>v.identity === identity && cue.t - v.shown < quietFor)) return null
    if (priority(cue)>=3 && spoken.some(v=>v.identity===identity)) return null
  }
  const used = v => v.phrase ?? phrase(v.cue[v.tone])
  // A change of player number or distance alone is not a new insight.
  const tone = playing && !urgent ? choices.find(k => {
    const key = phrase(cue[k])
    if(same && used(previous)===key && age<replayAfter)return false
    let mentions=0
    for(let i=spoken.length-1;i>=0;i--){
      const item=spoken[i], elapsed=cue.t-item.shown
      if(elapsed>=memorySeconds)break
      if(used(item)!==key)continue
      if(elapsed<replayAfter)return false
      // The third repeat of a stock observation needs a longer break.
      // Give outcomes of questions viewers actually saw their own turn.
      if(!cue.reply && ++mentions>=2 && (elapsed<180 || mentions>=3))return false
    }
    return true
  }) : choices[0]
  if (!tone) return null
  const key=phrase(cue[tone])
  const angle=cue.stakes
  let scoreLine
  // Metadata, resizing and pausing can redraw a single media instant. Its own
  // score-aware question must not suppress itself after a viewer has answered.
  if (!cue.reply && !cue.delayed && angle?.tone === tone && angle.line &&
      !spoken.some(v => v.scoreLine &&
        !(v.shown === cue.t && v.identity === identity && v.tone === tone && v.scoreLine === angle.line) &&
        cue.t - v.shown < (v.scoreLine === angle.line ? 300 : 90))) {
    scoreLine=angle.line
    const watchFor=cue.watchFor?.tone===tone?{...cue.watchFor,line:scoreLine}:cue.watchFor
    cue={...cue,watchFor,[tone]:scoreLine}
  }
  return { cue, identity, tone, shown:cue.t, phrase:key, hold:readingTime(cue[tone]), ...(scoreLine?{scoreLine}:{}) }
}

export function visibleFlow(cue, pulse, level) {
  if (level !== 'all' || cue.wait || !pulse?.flow || pulse.side !== cue.side || pulse.scene !== cue.scene) return
  return pulse.flow
}

// One bounded, media-time state machine for the live viewer and the CLI.
// The score strip follows the action. The desk can refresh measured details
// without interrupting the sentence that is still on the television.
// A simultaneous outlet for the *next* pass is useful on the live map.
// It should never be drawn as the option this reply is comparing against.
function resolvedScene(cue){
  const proposal=cue.proposal
  if(!proposal)return cue
  return {...cue,
    next:cue.next===proposal.line?'':cue.next,
    facts:cue.facts.filter(f=>!proposal.basis.includes(f)),
    mapLabel:proposal.mapLabel,
    proposal:undefined,watchFor:undefined,
    board:{...cue.board,option:null,pins:cue.board.pins.filter(p=>p.kind!=='option')}
  }
}
// Surface a persistent flank pattern during an ordinary pass. A warning,
// a save, or an answer to an earlier question keeps its turn. The live
// desk retains the immediate passing lane while this sentence is shown.
function flankQuestion(c,spoken) {
  const p=c.flank,f=c.flow
  if(!p || c.wait || c.approximate || c.reply || c.channel || c.observation?.tone || c.stakes ||
      c.caution || c.plan || priority(c)>=3 || !['패스 연결','연속 패스','원투패스'].includes(c.phase) ||
      f?.title!==p.name+' 집중' || f.ids.at(-1)!==p.id || !(f.space?.covered>=3) ||
      c.t-p.known>1.2 || c.t-f.start>35 || p.known>c.t ||
      (c.watchFor && !c.watchFor.flank && !c.watchFor.key.startsWith('lane/')))return
  const closed=f.space.next && (f.space.kind==='closed' || f.space.kind==='tight')
  if(!closed && !(f.ids.length>=4 && f.matches.every(Boolean)))return
  if(spoken.some(s=>s.cue.watchFor?.flank && s.tone==='next' && c.t-s.shown<(closed?35:95)))return
  const lead=c.phase==='원투패스'?'원투패스도 ':'이번에도 '
  const gap=p.gap.toFixed(1)+'m'
  const streak=lead+p.name+'이네요. 최근 확인한 '+f.ids.length+'개가 다 그쪽인데'
  let line
  if(closed)line=f.space.next
  else if(p.gap<=2.5)line=streak+' 수비와 겨우 '+gap+' 차이예요. 반대편을 볼까요?'
  else if(p.gap>=8)line='최근 확인한 패스 '+f.ids.length+'개가 모두 '+p.name+'! 가장 가까운 수비가 '+gap+'나 떨어져 있죠. 반대편도 그럴까요?'
  else if(p.gap>=4)line=streak+'도 수비와 '+gap+' 간격이 났어요. 반대편은요?'
  else line=lead+p.name+'이네요. 최근 확인한 패스 '+f.ids.length+'개가 다 그쪽인데, 반대편은 어떨까요?'
  return {...resolvedScene(c),next:line,good:'',prefer:'next',
    watchFor:{key:'flank/'+p.id,topic:'반대편 전개',tone:'next',line,flank:true}}
}

export function commentaryClock() {
  let view, spoken=[], recent=[], pulse, candidate, pending, detail
  let prior=-Infinity, setting, question, answer, plate, period, revision
  let rolling=false, pausedAt
  return function advance(cue,playing=true,level='all',visible=true,pausedHere=false) {
    const t=cue.t
    // An explicit media pause can land a few frames after the last analysis
    // tick. A seek of the same size must instead describe the chosen instant.
    const holding=!playing && (t===pausedAt || (rolling && (t===prior || (pausedHere && t>=prior && t-prior<=.25))))
    rolling=playing
    pausedAt=holding?t:undefined
    const following=playing || holding
    if (level!==setting || cue.revision!==revision || t<prior-.0001 || t-prior>1.5) {
      revision=cue.revision
      spoken=[]
      recent=[]
      pending=view=detail=candidate=pulse=question=answer=null
    }
    if(period!=null && cue.period!=null && period!==cue.period) {
      pending=view=detail=candidate=pulse=question=answer=null
      plate=null
    }
    if(cue.period!=null)period=cue.period
    if(cue.plate && ((plate && cue.plate!==plate) || (!plate && cue.wait))) {
      pending=detail=candidate=pulse=question=answer=null
      if(!view || priority(view.cue)<3)view=null
    }
    if(cue.plate || cue.wait && !cue.soft)plate=cue.plate
    setting=level
    if(!visible)view=pending=null
    if(cue.obscured)pending=null
    const block=cue.obscured && !(cue.idle && question?.holdSetup)
    if(!visible || !following || block || (cue.wait&&!cue.soft) || level==='off')question=answer=null
    if(question?.holdSetup && cue.watchFor?.key===question.key && t-question.at<=45)question.lastSeen=t
    if(question && (question.scene!==cue.scene || (t-(question.lastSeen??question.at)>(question.flank?10:5.5) && !(t<=question.continueUntil))))question=null
    if(answer && (answer.identity!==signature(cue) || answer.known>t || t>answer.expires))answer=null
    if(question && !cue.wait && (question.side===cue.side || question.replySide===cue.side)) {
      const timely=at=>Number.isFinite(at) && at>question.at && at<=t
      const requested=a=>a.key===question.key || (question.alternate && a.key===question.alternate &&
        a.delivery?.side===question.replySide && a.delivery.to!==question.recipient) ||
        (a.delivery?.side===question.side && question.alternatives?.some(q=>
          q.key===a.key && a.delivery.to!==q.recipient))
      const eligible=a=>timely(cue.at) && (a.start==null || a.start>=question.at-.0001) &&
        (a.contactAt==null || a.contactAt>question.at) &&
        (a.since==null || a.since<=question.at+.0001)
      // Only a confirmed first leg to the proposed middle player buys
      // time for the return or second pass. Repeated reports cannot renew it.
      const first=question.alternatives?.[0]
      if(first && question.continueUntil==null && question.side===cue.side){
        const d=cue.answers?.find(a=>a.key===first.key && a.delivery?.side===question.side &&
          a.delivery.step===1 && a.delivery.to===first.recipient && eligible(a))?.delivery
        if(d && timely(d.received))question.continueUntil=Math.min(question.at+8.5,d.received+4.5)
      }
      const response=cue.answers?.find(a=>requested(a) && eligible(a)) ??
        (question.observation && cue.changes?.find(a=>a.key===question.observation.key && timely(a.at??cue.at)))
      if(response) {
        answer={identity:signature(cue),known:response.at??cue.at,response:directOption(question,response),question}
        question=null
      }
    }
    if(question?.trailKey && cue.reports && cue.soft && !cue.obscured){
      const response=cue.reports.find(a=>a.key===question.trailKey && a.at>question.at && a.at<=t &&
        a.evidence?.side===question.side && a.evidence.scene===question.scene && sameField(question.before,a.evidence))
      if(response){
        answer={identity:signature(cue),known:response.at,question,response,evidence:response.evidence,expires:t+1.5}
        question=null
      }
    }
    if(question?.follow) {
      const response=question.follow(cue,t-question.at>=Math.max(3.6,question.readUntil-question.at))
      if(response && sameField(question.before,response.evidence)){
        if(response.before) {
          question.before.board={...question.before.board,pins:response.evidence.board.pins,measure:response.before}
          question.before.mapLabel='하늘색 · '+(response.before.axis?'좌우':'앞뒤')+' 간격'
        }
        answer={identity:signature(cue),known:response.at,question,response,evidence:response.evidence,expires:t+1}
        question=null
      }
    }
    if(answer){
      const {response,question:q}=answer
      // A movement can resolve after the last logged pass. Keep its first
      // observed time and board together even while that pass stays current.
      if(response.at!=null || cue.proposal || answer.evidence || sameField(q.before,cue)){
        answer.evidence??=resolvedScene(cue)
        cue={...answer.evidence,t,captured:answer.evidence.t,at:answer.known}
      }
      const motion=q.observation?.key===response.key && response.phase
      const topic=response.topic || (motion ? q.observation.topic : q.topic)
      const tracked=response.tracked||[]
      const before=tracked.length && q.before ? {...q.before,board:{...q.before.board,
        pins:[...tracked,...(q.before.board.pins||[])].slice(0,3)}} : q.before
      const update=motion ? {
        phase:response.phase,key:response.key,
        board:{...cue.board,option:null,...(response.moves?{moves:response.moves}:{}),
          pins:[...tracked,...(cue.board?.pins||[]).filter(p=>response.tracked?p.kind!=='option':p.kind==='owner'),
            ...(response.reference?[response.reference]:[])].slice(0,3)}
      } : {}
      if(response.carry)update.board={...cue.board,moves:[response.carry,...(cue.board.moves||[])]}
      cue={...cue,...update,stakes:undefined,passive:false,priority:Math.max(2,priority(cue)),prefer:response.tone,reply:{at:q.at,topic,line:q.line,
        ...(response.delivery?{delivery:response.delivery}:{}),
        ...(response.release?{release:response.release}:{}),
        ...(sameField(before,cue)?{before}:{}),...(response.result?{result:true}:{})},
        start:Math.min(cue.start ?? q.at,q.at),
        [response.tone]:response.line,
        facts:[topic+' · '+instant(q.at)+'부터 '+(cue.at-q.at).toFixed(1)+'초 뒤 확인',...(response.fact?[response.fact]:[]),
          ...(response.release?[`전달 지점 간 약 ${response.release.length.toFixed(1)}m · ${response.release.short}m 이하는 짧게, ${response.release.long}m 이상은 길게 구분했어요.`]:[]),
          ...(cue.facts||[])]}
    }
    prior=t
    const major = priority(cue)>=2
    const tell = level !== 'off' && (level!=='key'||major)
    const unsure = undecided(cue)
    if (cue.wait || unsure || !tell) {
      candidate=null
      if (!cue.soft || unsure || !pulse || pulse.scene!==cue.scene || t-pulse.t>.7) pulse=null
    } else {
      if (!candidate || candidate.phase!==cue.phase || candidate?.side!==cue.side || candidate?.scene!==cue.scene) candidate=cue
      if (!playing || major || t-candidate.t>=.32) pulse=cue
      else if (!pulse || pulse.scene!==cue.scene || t-pulse.t>.65) pulse=null
    }
    if (!tell || cue.wait || unsure || !lineOptions(cue).length) {
      if (!tell || !cue.soft || unsure || !detail || detail.scene!==cue.scene || t-detail.t>.55) detail=null
    } else if (!playing || !detail || detail.scene!==cue.scene || t-detail.t>=.75 ||
        (major && signature(detail)!==signature(cue)) || (pulse===cue && detail.phase!==cue.phase)) {
      detail=cue
    }
    // An earlier highlight may be explained after the current sentence ends,
    // but an earlier instruction to make a move is never given retroactively.
    if (pending && (!following || cue.wait && !cue.soft || cue.scene!==pending.scene ||
        (!cue.wait && cue.side!==pending.side && !pending.reply) || t-pending.at>4.1)) pending=null
    if (major && tell && !cue.wait && cue.phase && Number.isFinite(cue.at)) {
      const identity=signature(cue)
      if (!recent.some(q=>q.identity===identity && (priority(cue)>=3 || t-q.shown<8))) {
        recent=[{cue,shown:t,identity},...recent.slice(0,7)]
      }
      if (!pending?.reply || cue.reply || priority(cue)>=3) {
        if (following && view && identity!==view.identity) pending=cue.good||cue.caution||cue.reply?.result ? cue : null
        else pending=null
      }
    }
    if(!visible)return {cue,view:null,pulse,recent,detail}
    spoken=spoken.filter(v=>t-v.shown<memorySeconds && v.shown<=t)
    let next
    // Losing sight of the ball after a confirmed answer should not
    // erase it. Keep its board and timestamp, never its live suggestions.
    const justAnswered=cue.sport==='soccer' && cue.wait && cue.soft && !cue.obscured &&
      (cue.key==='loose' || cue.board?.screen && cue.wait==='경기장 기준점 부족') &&
      pending?.reply?.before && sameField(pending,cue)
    if (pending && !cue.playStory?.attempt && (!major || (pending.reply && priority(cue)<3 && !cue.reply)) &&
        ((!cue.wait && (!unsure || pending.reply)) || justAnswered) && !spoken.some(v=>v.identity===signature(pending))) {
      const past=pending.watchFor?.past && !pending.reply ?
        {[pending.watchFor.tone]:pending.watchFor.past,watchFor:undefined} : {}
      next=selectComment({...pending,...past,t,captured:pending.captured??pending.t,delayed:true,next:pending.reply?.result?pending.next:''},view,following,level,spoken)
      if (next && next!==view) pending=null
    }
    // A corner can spend a second or two on its way across the box.
    // Keep routine tips from erasing that question just before its answer.
    const inFlight=question?.holdSetup && playing && t-(question.lastSeen??question.at)<=3.2 && !major
    if(!next && !question && level==='all' && playing && cue.flank) {
      const alternative=flankQuestion(cue,spoken)
      if(alternative)next=selectComment(alternative,view,true,level,spoken)
    }
    next ||= selectComment(inFlight?{...cue,passive:true}:cue,view,following && (playing || !!view),level,spoken)
    if (next && next!==view) {
      // Keep ordinary detail refreshes quiet, but a new question on this
      // frame must be readable on the desk before the answer can appear.
      if(!next.cue.delayed){
        if(next.cue===cue || next.scoreLine)detail=next.cue
        // A second, longer-term question can coexist with the immediate
        // passing option on the desk. Keep the latter on its own board.
        else if(next.cue.watchFor?.flank && cue.flow)
          detail={...cue,flow:{...cue.flow,watch:next.cue[next.tone]}}
      }
      spoken=spoken.filter(v=>v.shown<t)
      spoken.push(next)
      const watch=[next.cue.watchFor,next.cue.reaction].find(w=>w?.tone===next.tone &&
        (!w.line || w.line===next.cue[next.tone]))
      const trace=next.cue.observation
      const observation=!trace?.tone || trace.tone===next.tone?trace:null
      const follow=watch?.flank ? followFlank(next.cue) : next.cue.group ? followGroup(next.cue) : next.cue.channel ?
        watch && followChannel(next.cue) : watch?.key?.startsWith('lane/') ? followOutlet(next.cue,watch) :
          (watch || next.cue.screenReading) && followPicture(next.cue)
      if(!next.cue.delayed && !next.cue.reply && (watch || observation || follow)){
        question={...watch,observation,follow,readUntil:t+next.hold,trailKey:next.cue.trailKey,before:questionBoard(watch?.flank ? flankPicture(next.cue) : next.cue),line:next.cue[next.tone],at:t,side:next.cue.side,scene:next.cue.scene}
      }
      if (next.identity===signature(cue) || next.cue.delayed) pending=null
    }
    view=next
    return { cue, view, pulse, recent, detail, asking:question?.at }
  }
}

const gapPair=cue=>cue?.board?.screen && separationReading(cue.screenReading?.kind)

const laneTrio=cue=>cue?.board?.screen && ['towardEdge','towardMiddle','bothWider','bothCloser','angle','squeeze'].includes(cue.screenReading?.kind)

function ongoingLane(origin,current) {
  const key=origin?.watchFor?.key
  if(!key?.startsWith('lane/'))return true
  return !current?.wait && !current?.obscured && current?.scene===origin.scene &&
    current.period===origin.period && origin.side===current.side &&
    current.board?.owner===origin.board?.owner && current.watchFor?.key===key &&
    !!current.board?.option && (!origin.supportMove || origin.supportMove.kind===current.supportMove?.kind)
}

// A label always belongs to the person indicated when this sentence appeared.
// A changed owner, vanished lane or reused track cannot acquire that label.
export function playerPointers(origin,current,prior) {
  const board=current?.board, previous=origin?.board
  if(!board || !previous?.pins?.length || origin.delayed || current.obscured ||
    current.period!==origin.period || current.scene!==origin.scene ||
    board.segment!==previous.segment || current.t<origin.t-.0001 ||
    current.t-origin.t>5 || current.t-board.time>.31 || board.time>current.t+.0001)return []
  const verify=gapPair(origin)?pairPictures:laneTrio(origin)?lanePictures:null
  if(current.wait && !(verify && current.soft && current.wait==='경기장 기준점 부족'))return []
  if(verify && !verify(origin,current,prior?.time??previous.time))return []
  const out=[]
  for(const note of previous.pins){
    if(note.id==null || out.some(p=>p.note.id===note.id))continue
    const who=board.players.find(p=>p.id===note.id)
    const then=previous.players.find(p=>p.id===note.id)
    if(!who || !then || who.unstable || then.unstable || !who.side || who.side==='?' || then.side!==who.side)continue
    if(then.label!==who.label || origin.sport==='soccer' && (labelOverlap(board,who,prior) || labelOverlap(previous,then)))continue
    if(note.kind==='owner' && note.id!==board.owner)continue
    if(note.kind==='option' && (!ongoingLane(origin,current) || !board.option || !board.pins?.some(p=>p.kind==='option'&&p.id===note.id)))continue
    out.push({who,note})
  }
  return out
}


// Keep the tips above the two players even if their short labels would
// collide. When a shift would put a tip outside its label, keep just one.
function separateRoles(first,second,box) {
  const [a,b]=first.x<second.x?[first,second]:[second,first]
  const gap=78
  if(b.x-a.x<44 || box.width<gap+88)return false
  const left=Math.max(44,Math.min(box.width-44-gap,Math.round((a.x+b.x-gap)/2)))
  if(Math.max(Math.abs(a.x-left),Math.abs(b.x-left-gap))>18)return false
  a.left=left
  b.left=left+gap
  return true
}

function duelPair(cue) {
  const pair=cue?.screenReading
  if(cue?.board?.screen) {
    if(!separationReading(pair?.kind) && !['duel','pair'].includes(pair?.kind))return
    return [pair.a,pair.b]
  }
  return cue?.board?.duel
}

// A connector is a current on-screen separation, never a recorded pass
// or an option. Both the sentence and this exact frame must name the pair.
function focusLine(origin,current,dots) {
  const pair=duelPair(origin)
  // In this case playerPointers has already verified the entire interval.
  const now=gapPair(origin)?pair:duelPair(current)
  if(!pair || !now || pair[0]!==now[0] || pair[1]!==now[1])return
  const [a,b]=pair.map(id=>dots.find(d=>d.note.id===id))
  if(!a || !b || (a.who.side===b.who.side)!==mateGap(origin.screenReading?.kind) ||
     current.board.pins?.some(p=>p.kind==='option' && pair.includes(p.id)))return
  return betweenFeet(a,b)
}

function betweenFeet(a,b) {
  const dx=b.x-a.x,dy=b.foot.y-a.foot.y,span=Math.hypot(dx,dy)
  const lo=a.foot.rx+3,hi=b.foot.rx+3
  if(span<lo+hi+12)return
  return {x1:a.x+dx*lo/span,y1:a.foot.y+dy*lo/span,x2:b.x-dx*hi/span,y2:b.foot.y-dy*hi/span}
}

export function playerFeet(origin,current,anchors) {
  const board=current?.board
  if(origin?.sport!=='soccer' || !(board?.aspect>0) || !(current.t>=board.time && current.t-board.time<=.18))return []
  return anchors.filter(p=>p.foot && p.note.kind!=='option')
}

function playerFocus(root) {
  const svg=root.firstElementChild
  const make=tag=>root.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag)
  const attrs=(node,values)=>{
    for(const [name,value] of Object.entries(values))node.setAttribute(name,Math.round(value*10)/10)
  }
  const rings=new Map()
  const lines=[make('line'),make('line')]
  return (origin,current,anchors)=>{
    const dots=playerFeet(origin,current,anchors)
    root.hidden=!dots.length
    for(const [id,el] of rings)if(!dots.some(p=>p.note.id===id)){
      rings.delete(id)
      el.remove()
    }
    for(const {note,who,x,foot:{y,rx,ry}} of dots) {
      let ring=rings.get(note.id)
      if(!ring){
        ring=make('ellipse')
        rings.set(note.id,ring)
        svg.append(ring)
      }
      attrs(ring,{cx:x,cy:y,rx,ry})
      ring.style.setProperty('--team',palette(current.sides.find(s=>s.id===who.side)?.color))
    }
    const triangle=origin?.screenReading?.kind==='angle'
    // Leave the edge with the opposing shirt on it clear.
    let edges=[]
    if(triangle && dots.length===3){
      const {a,b,mate}=origin.screenReading
      const apex=dots.find(p=>p.note.id===mate)
      const ends=[a,b].map(id=>dots.find(p=>p.note.id===id))
      if(apex && ends.every(p=>p?.who.side===apex.who.side)){
        const pair=ends.map(p=>betweenFeet(apex,p))
        if(pair.every(Boolean))edges=pair
      }
    }else if(dots.length>=2) edges=[focusLine(origin,current,dots)]
    for(const [index,line] of lines.entries()) {
      if(!edges[index])line.remove()
      else {
        if(!line.parentNode)svg.prepend(line)
        attrs(line,edges[index])
      }
    }
  }
}

// Shared by the viewer and the offline presentation audit. Both get the same
// geometry and track continuity checks. No extrapolation through missing images.
export function playerLabels() {
  let line, prior, seen=new Map(), open=new Set()
  return function place(entry,current,{box,media,brief=true,requested=false,playing=true}={}) {
    if(!entry || entry!==line) {
      seen.clear()
      open.clear()
      prior=null
      line=entry
    }
    if(!entry)return []
    // Eligibility starts with the sentence, including when labels are
    // hidden. A later button click cannot join two unrelated sightings.
    const drawing=box?.width && box.height && media
    const placed=[],next=new Map(),trio=laneTrio(entry.cue)
    for(const {note,who} of playerPointers(entry.cue,current,prior)) {
      const last=seen.get(note.id)
      if(!last && current.t>entry.shown+.0001)continue
      const target=drawing && media(who)
      const [u,v]=target?.point??who.spot??[]
      if(last && (current.t-last.t>(trio || gapPair(entry.cue) ? .86 : .36) || Math.hypot(u-last.u,v-last.v)>.16))continue
      const height=who.spotHeight
      if(last?.height>0 && height>0 && Math.min(last.height,height)<.72*Math.max(last.height,height))continue
      next.set(note.id,{u,v,height,t:current.t})
      if(!drawing)continue
      const point=target && projectPoint(target.picture,target.aspect,target.point)
      if(!point)continue
      const x=Math.round(point[0]-box.left),y=Math.round(point[1]-box.top)
      if(x<16||x>box.width-16||y<36||y>box.height-8)continue
      const settled=!brief || requested || !playing || current.t-entry.shown>=.14 || open.has(note.id)
      if(!settled || placed.length>=(brief && !trio?2:3))continue
      const anchor={note,who,x,y}
      if(current.sport==='soccer' && height>0 && height<.5 && v+height<.997) {
        const h=height*point[2]
        const floor=Math.round(point[1]+h-box.top)
        if(h>=16 && floor<=box.height-5){
          const rx=Math.round(Math.min(29,Math.max(8,h*.235)))
          anchor.foot={y:floor,rx,ry:Math.max(3,Math.round(rx*.29))}
        }
      }
      // Three full labels would obscure the lane. Call out the middle
      // shirt and put rings alone under the two outside players.
      if(trio && brief) {
        if(!anchor.foot)continue
        const read=entry.cue.screenReading
        anchor.ringOnly=note.id!==(read.kind==='squeeze'?read.a:read.mate??read.rival)
        placed.push(anchor)
        continue
      }
      const clash=placed.find(p=>Math.abs(p.x-x)<(brief?78:112) && Math.abs(p.y-y)<39)
      if(clash && !(brief && clash.foot && anchor.foot && separateRoles(clash,anchor,box)))continue
      placed.push(anchor)
    }
    prior=current.board
    seen=next
    if(trio && brief && (placed.length!==3 || placed.some((p,i)=>placed.some((q,j)=>
      j>i && Math.abs(q.x-p.x)<p.foot.rx+q.foot.rx+2 && Math.abs(q.foot.y-p.foot.y)<p.foot.ry+q.foot.ry+2
    ))))placed.length=0
    open=new Set(placed.map(p=>p.note.id))
    return placed
  }
}

export function markable(cue) {
  return !!cue && !cue.obscured && (!cue.wait || !!cue.soft)
}

function projectPoint(picture,aspect,point) {
  if(!picture?.width||!picture.height||!point||point.length!==2||
      !point.every(n=>Number.isFinite(n)&&n>=0&&n<=1))return
  const ratio = aspect > 0 ? aspect : picture.width / picture.height
  const w = Math.min(picture.width, picture.height * ratio)
  const h = Math.min(picture.height, picture.width / ratio)
  const x = picture.left + (picture.width - w) / 2 + point[0]*w
  const y = picture.top + (picture.height - h) / 2 + point[1]*h
  return [x,y,h]
}

// For a card set to avoid the ball, keep its edge until the ball enters
// that card. A missing dot cannot make it bounce.
// Coordinates are relative to the visible picture, including contain-fit bars.
export function watchDock({picture,aspect,first,last,height,cards},point,high) {
  const mapped=projectPoint(picture,aspect,point)
  if (!mapped || !height) return high
  const dy = last - first - height
  if (dy < 44) return false
  const [x,y,h]=mapped
  const pad = Math.min(28, Math.max(10, h * .038))
  const near = raised => cards.some(box => {
    const top = box.top - (raised ? dy : 0)
    return box.width > 0 && box.height > 0 && x >= box.left - pad && x <= box.left + box.width + pad &&
      y >= top - pad && y <= top + box.height + pad
  })
  return near(high) && !near(!high) ? !high : high
}

// On phones the example and archive actions share one disclosure. They
// remain the original buttons so disabled states and file pickers stay native.
function sourceMenu(player) {
  const bar = player.closest('.sv-studio')?.querySelector('#sources')
  const toggle = bar?.querySelector('#moreSources')
  if (!toggle) return
  const choices = bar.querySelector('#sourceChoices')
  const expanded = () => toggle.getAttribute('aria-expanded') === 'true'
  const set = open => toggle.setAttribute('aria-expanded', String(open))
  function click(e) {
    if (toggle.contains(e.target)) set(!expanded())
    else if (e.target.closest('button') && expanded()) {
      set(false)
      if (choices.contains(player.ownerDocument.activeElement)) toggle.focus({preventScroll:true})
    }
  }
  function key(e) {
    if (e.key === 'Escape' && expanded()) {
      set(false)
      toggle.focus({preventScroll:true})
    }
  }
  bar.addEventListener('click', click)
  bar.addEventListener('keydown', key)
  return () => {
    bar.removeEventListener('click', click)
    bar.removeEventListener('keydown', key)
  }
}

// The pitch renderer uses metres from home plate. The radar and all stored
// evidence use board coordinates. Transform only at the 3D projection edge.
export function parkInk(draw, board) {
  if (!draw) return
  const r = board.size[0] / 2
  return (ctx, ground, time) => draw(ctx, (x,y) => ground(x-r,r-y), time, { park:true })
}

function observedClip(cue, play, motion) {
  const {sport, scene, sides, revision, period, plate, board, t} = cue
  const {size, time, players, ball, diamond, foul, segment, limit, owner} = board
  const still = {sport, scene, sides, revision, period, plate, t, tacticArea:{review:true}, board:{
    size, time, players, ball, diamond, foul, segment, limit, owner
  }}
  const clip = {still, play}
  const baseball = sport === 'baseball'
  // A single still is useful even when this player has no history provider.
  if (!motion) return clip
  const frames = baseball ? motion(cue,{smooth:true}) : motion(cue)
  if (!Array.isArray(frames) || !frames.length || frames.length > 240) return
  const rows = []
  for (const f of frames) {
    const b = f?.board
    if (!b || (f.scene != null && f.scene !== scene) || f.gapped || f.obscured || f.verdict === 'reject' ||
        !(f.t >= 0 && f.t <= time && time-f.t <= 6.4) || b?.time !== f.t ||
        b.segment !== segment || b.screen || b.relative || b.obscured || b.gapped ||
        b.size?.[0] !== size[0] || b.size[1] !== size[1] || !b.players?.length ||
        b.ballEstimated || b.ballCorrected || b.preview || b.players.some(p=>!p || p.obscured) ||
        (sport === 'basketball' && !b.ball && f.t >= cue.start)) return
    const row = {...still,t:f.t,board:b}
    if (rows.length && !frameGap(rows.at(-1),row,.26)) return
    rows.push(row)
  }
  const end = rows.at(-1).t
  if (time-end > .34 || (!baseball && end !== time)) return
  if (rows.length < 3 || end-rows[0].t < .1 ||
      play.passTimes?.some(([a,b])=>a < rows[0].t || b > end)) return clip
  // A long possession can start well before the delivery. Leave enough
  // lead-in to see the passer, then keep the entire confirmed exchange.
  const release = play.passTimes?.[0][0]
  const action = release ?? (baseball ? rows[0].t : cue.start ?? rows[0].t)
  const from = action - (baseball ? .95 : .24)
  // A manual review can start well after confirmation. Finish on the
  // recorded action, not on the later camera position at button time.
  const finish = baseball ? end : rows.find(row=>row.t>=play.at)?.t ?? end
  clip.rows = rows.filter(row=>row.t>=from && row.t<=finish)
  if (clip.rows.length < 2) return {still,play}
  if (!baseball) clip.still = clip.rows.at(-1)
  return clip
}

function previousPitch(cue) {
  const p = cue.priorPlay, pitch = cue.currentPitch
  if (!p || pitch?.id == null || cue.reviewBreak !== 'pitch/'+pitch.id ||
      cue.board || cue.wait || !cue.plate || cue.plate !== p.plate || p.scene !== cue.scene ||
      p.sport !== 'baseball' || p.revision !== cue.revision || p.t !== p.at ||
      !(pitch.at <= p.t && p.t < pitch.known && pitch.known <= cue.t) ||
      !p.tracked?.includes(pitch.id) || !['pitch','swing'].includes(p.playEvidence?.kind)) return
  return p
}

// Keep just the last verified action in this continuous source interval.
// A count change can independently attest to a previous pitch on first entry.
function observedReviews(motion) {
  const pitchDelay = 1.1
  let saved, last, lastStop, since, armed, pitchSince, ink, signature
  const consumed = new Set()
  function reset(newSource = false) {
    saved = last = lastStop = armed = pitchSince = ink = signature = null
    if (newSource) consumed.clear()
  }
  function present(cue, enabled, playing, reduced, recorded, auto, replay) {
    const baseball = cue.sport === 'baseball'
    const b = cue.board
    const safe = enabled && cue.scene != null && !cue.gapped && !cue.delayed && !cue.leadIn &&
      !cue.obscured && !cue.inconclusive && !cue.preview && !cue.reviewPeriod &&
      !cue.approximate && cue.verdict !== 'reject' && (cue.known == null || cue.known <= cue.t)
    const pitch = safe && recorded && baseball && previousPitch(cue)
    // Training readers may certify a rest and its onset. Neither a camera
    // cut, lost ball nor the basketball "break" event is a rest.
    const rest = safe && recorded && !baseball && /^rest\/.+/.test(cue.reviewBreak) &&
      cue.wait && !b && Number.isFinite(cue.reviewAt) && cue.reviewAt <= cue.t
    const stop = pitch || rest ? cue.reviewBreak : null
    const source = pitch || cue
    const play = safe && (source.known == null || source.known <= source.t) && observedTactic(source)
    const field = safe && !cue.wait && b?.players?.some(p=>!p.estimated && !p.obscured) &&
      !b.screen && !b.relative && !b.gapped && !b.obscured && !b.ballEstimated &&
      b.time <= cue.t && cue.t-b.time <= .34 && (baseball || b.ball || play)
    const gapLimit = stop && stop === lastStop && pitchSince == null ? 1.5 : .45
    const cut = last && (cue.scene !== last.scene || cue.period !== last.period ||
      cue.revision !== last.revision || cue.plate !== last.plate || cue.t < last.t ||
      (stop && stop === lastStop && (cue.reviewAt !== last.reviewAt ||
        cue.currentPitch?.known !== last.currentPitch?.known)) ||
      cue.t-last.t > gapLimit || (b && last.board && b.segment !== last.board.segment))
    const withdrawn = !stop && last?.playEvidence && !play && cue.t === last.t
    if ((!stop && !field) || ((pitch || cue.playEvidence) && !play) || withdrawn) {
      if (lastStop) consumed.add(lastStop)
      reset()
      return {}
    }
    if (cut || (lastStop && lastStop !== stop)) reset()
    // Keep the same callback across a pause only for identical dated paths.
    // Changing a verdict or replacing the evidence invalidates the pixels.
    const id = play && JSON.stringify([source.key,source.known,source.board.segment,recorded,stop,play])
    // A later call can coexist with the selected action. Replacing the
    // evidence at the same instant, or scrubbing while paused, cannot.
    const replaced = last && cue.t === last.t && id !== signature
    const scrubbed = last && !playing && cue.t !== last.t
    if (id !== signature) {
      pitchSince = null
      signature = id
      since = cue.t
      ink = play && tacticInk(play,1,undefined,true)
      if (ink) {
        ink.known = Math.max(play.at,source.known ?? 0)
        if (baseball) ink.park = parkInk(ink,source.board)
        saved = recorded && observedClip(source,play,motion)
      }
    }
    if (!recorded || (saved && cue.t-saved.still.t > 12) ||
        (baseball && !play && cue.key !== last?.key)) saved = null
    if (rest && lastStop !== stop) {
      const timely = !consumed.has(stop) && !reduced && cue.t-cue.reviewAt <= .35
      armed = timely && auto && !saved?.shown
      // Carry only the very same verified clip into training rest. Keep its
      // clock and lens intact. An automatic slot can hold the final frame
      // without stretching the run or reopening a dismissed review.
      if (timely && playing && replay && !replay.paused && replay.clip === saved) {
        replay.stop = stop
        if (auto) replay.holdUntil = cue.reviewAt + 4
      }
    }
    last = cue
    lastStop = stop
    // Leave the final 600 ms still. A shorter basketball run reaches the
    // finish before a possession change can invalidate the source picture.
    const duration = baseball || stop ? 4 : cue.sport === 'basketball' ? 2.2 : 2.4
    const available = saved && {clip:saved,t:cue.t,scene:cue.scene,stop,paused:!playing,reduced,duration}
    if (replay && (!available || cut || replaced || scrubbed || replay.stop !== stop ||
        (replay.holdUntil != null ? cue.t >= replay.holdUntil : cue.t-replay.t >= replay.duration) ||
        cue.t < replay.t || reduced !== replay.reduced ||
        stop && replay.clip !== saved)) replay = null
    // paused marks a summary opened on a stopped source. A running clip
    // keeps its start and deadline through any number of pauses.
    if (replay?.paused && playing) replay = stop ? null : {...available,clip:replay.clip,area:replay.area}
    // Consume the first playing sample even while waiting. A seek, pause,
    // manual replay or change of evidence cannot re-arm this same pitch.
    const eligible = stop && auto && playing && !reduced && available && !replay
    if (!pitch || !eligible) pitchSince = null
    else if (!consumed.has(stop) && cue.t-cue.currentPitch.known <= .35) pitchSince = cue.t
    const start = eligible && (pitch ? pitchSince != null && cue.t >= pitchSince + pitchDelay : armed)
    if (start && pitch) {
      // Keep the full route and final hold inside the original four seconds.
      available.duration -= cue.t - pitchSince
      pitchSince = null
    }
    if (stop && (playing || reduced || !auto)) {
      consumed.add(stop)
      armed = false
    }
    // Keep one-sample pitches for review without flashing a sentence.
    const card = !pitch && play && (!baseball || !playing || cue.t-since >= .5)
    return {available, replay, start, stop, live:card && play, drawTactics:!pitch && ink}
  }
  return {present,reset}
}

// Snapshot only the short measured window available at confirmation. A
// discontinuity or missing pass evidence falls back to the route diagram.
function tacticClip(cue, play, motion) {
  const {board, sides, scene, period, revision, sport, t} = cue
  const still = {sport, scene, period, revision, t, sides, tacticArea:tacticArea(play), board:{
    size:board.size, time:board.time, ball:board.ball, players:board.players
  }}
  const clip = {still, play}
  if (!motion || play.wall || cue.preview || cue.verdict === 'reject') return clip
  const frames = motion(cue)
  if (!frames || frames.length < 4 || frames.length > 180 || frames.at(-1).t !== board.time ||
      board.time-frames[0].t < .5 || board.time-frames[0].t > 6) return clip
  if (play.passes.length && (play.passTimes?.length !== play.passes.length ||
      play.passTimes.some(([start,end],i) => !(frames[0].t <= start && start < end && end <= board.time &&
        (!i || start >= play.passTimes[i-1][1]))))) return clip
  const rows = []
  for (const f of frames) {
    const b = f.board
    if (f.gapped || f.obscured || f.verdict === 'reject' || b?.preview || b?.gapped || b?.obscured ||
        f.scene !== scene || b?.time !== f.t || b.period !== period || b.registration !== board.registration ||
        !b.players?.length || b.screen || b.relative || b.size?.[0] !== 105 || b.size[1] !== 68 ||
        b.ballEstimated || b.ballCorrected || b.aerial || (play.passes.length && !b.measured)) return clip
    const row = {...still,t:f.t,board:b}
    const prior = rows.at(-1)
    if (prior && !frameGap(prior,row,.34)) return clip
    rows.push(row)
  }
  clip.rows = rows
  return clip
}

function replayFrame(clip, progress) {
  const {play, still, rows} = clip
  if (still.sport !== 'soccer') {
    if (!rows || progress >= 1) return {still,drawTactics:tacticInk(play,1,undefined,true)}
    const target = rows[0].t + (rows.at(-1).t-rows[0].t)*progress
    // The diamond reader uses integer milliseconds. A fractional millisecond
    // must not put the route ahead of the reconstructed frame.
    const time = still.sport === 'baseball' ? Math.floor(target*1000+1e-5)/1000 : target
    const i = rows.findLastIndex(f=>f.t<=time)
    const row = rows[i], next = rows[i+1]
    let board = row.board
    if (next && time>row.t && !!board.ball===!!next.board.ball &&
        board.players.length===next.board.players.length &&
        board.players.every((p,j)=>p.id===next.board.players[j].id)) {
      board = tweenWatchMap(row,next,(time-row.t)/(next.t-row.t),.26)
    }
    return {still:{...row,t:time,board},drawTactics:tacticInk(play,progress,time,true)}
  }
  if (!rows) return {still,drawTactics:tacticInk(play,progress)}
  const time = Math.min(rows.at(-1).t,rows[0].t + (rows.at(-1).t-rows[0].t)*progress)
  const index = rows.findLastIndex(f=>f.t<=time)
  const a = rows[index], b = rows[index+1]
  const board = !b || time===a.t ? a.board : tweenWatchMap(a,b,(time-a.t)/(b.t-a.t),.34)
  return {still:{...still,t:time,board}, drawTactics:tacticInk(play,progress,time)}
}

// A manual replay belongs to the current shot. An automatic replay also
// requires the same confirmed stoppage on every tick of the source clock.
function tacticView($, text, motion, refresh, sport) {
  const observed = sport === 'soccer' ? null : observedReviews(motion)
  let clips = [], available, replay, session, waitingInk, lastReview = -Infinity, auto = true
  const tactic = $('Tactic'), tools = $('ReviewTools')
  const slow = $('ReviewSlow')
  const panel = tactic.ownerDocument.createElement('div')
  panel.className = 'sv-play-panel'
  if (observed) {
    panel.append(slow, tools, tactic)
    $('Mini').append(panel)
  } else {
    $('Mini').append(slow, tools)
    $('Map').prepend(tactic)
  }
  // On a short pitch use the same side column as the other sports.
  // Move the original controls only on transitions, preserving keyboard focus.
  function reviewPanel(hud) {
    if (observed) return panel
    const short = hud.clientHeight > 0 && hud.clientHeight <= 300 && hud.clientWidth < 640 &&
      hud.clientWidth > hud.clientHeight && (!slow.hidden || !tools.hidden)
    if (short !== !!panel.parentNode) {
      const focused = hud.ownerDocument.activeElement
      const restore = focused === slow || tools.contains(focused)
      if (short) {
        $('Mini').append(panel)
        panel.append(slow, tools, tactic)
      } else {
        $('Mini').append(slow, tools)
        $('Map').prepend(tactic)
        panel.remove()
      }
      if (restore) focused.focus({preventScroll:true})
    }
    return short ? panel : null
  }
  function showSlow(show) {
    if (slow.hidden === !show) return
    if (!show && slow.ownerDocument.activeElement === slow) {
      const target = tools.hidden || !panel.parentNode ? $('Views').querySelector('[aria-pressed=true]') : $('ReviewPlay')
      target?.focus({preventScroll:true})
    }
    slow.hidden = !show
  }
  function showTools(show) {
    if (tools.hidden === !show) return
    if (!show && tools.contains(tools.ownerDocument.activeElement)) {
      $('Views').querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
    }
    tools.hidden = !show
  }
  function describe(play) {
    if (!play && !tactic.hidden) tactic.hidden = true
    text('TacticTime', play && replay ? '앞선 작전 · '+instant(play.at)+(replay.slow ? ' · 0.5배속' : '') : '')
    text('TacticName', play?.title)
    text('TacticNote', play?.note)
    if (!play) return
    const kind = play.wall ? 'wall' : play.passes.length ? 'pass' : 'run'
    if (tactic.dataset.kind !== kind) tactic.dataset.kind = kind
    if (tactic.hidden) tactic.hidden = false
  }
  $('ReviewSettings').hidden = false
  function start(halfSpeed = false) {
    if (!available) return
    // A newer call may already be available. Slow the selected play.
    const clip = replay?.clip ?? available.clip
    replay = {...available,clip,slow:halfSpeed}
    if (clip.rows) replay.area = replayArea(clip)
    replay.clip.shown = true
    lastReview = replay.t
  }
  slow.onclick = () => {
    if (slow.hidden || !available) return
    start(true)
    refresh(true)
    // The button can be reached by scrolling down a short soccer pitch.
    // Bring the camera row and moving picture back into view.
    if (replay?.slow) (panel.parentNode ? panel : $('Mini')).scrollTop = 0
  }
  $('ReviewPlay').onclick = $('ReviewManual').onclick = () => {
    if (replay) replay = null
    else start()
    refresh(true)
  }
  $('ReviewAuto').onclick = $('ReviewPreference').onclick = () => {
    auto = !auto
    if (!auto) replay = null
    refresh(false)
  }
  function clear(newSource) {
    observed?.reset(newSource)
    clips = []
    available = replay = session = waitingInk = null
    lastReview = -Infinity
    describe(null)
    showTools(false)
    showSlow(false)
    $('ReviewManual').disabled = true
  }
  function soccer(cue, enabled, playing) {
    const safe = enabled && !cue.gapped && !cue.delayed && !cue.leadIn && cue.scene != null
    const stop = safe && cue.wait && !cue.board && (!cue.obscured || cue.idle==='outside') && cue.reviewBreak
    const field = safe && !cue.wait && !cue.obscured && !cue.inconclusive && cue.board?.players?.length &&
      !cue.board.screen && !cue.board.relative && cue.board.time<=cue.t && cue.t-cue.board.time<=.34
    const live = field && soccerTactic(cue)
    if (!replay && live && !cue.group && (cue.runner || cue.channel || cue.priority >= 2)) {
      const id = JSON.stringify([cue.scene,cue.side,cue.passIds || cue.key])
      if (!clips.some(clip => clip.id === id)) {
        clips.unshift({id,...tacticClip(cue,live,motion)})
        clips.length = Math.min(3,clips.length)
      }
    }
    const prior = (stop || field) && clips.find(({still}) => still.t < cue.t &&
      still.period === (cue.reviewPeriod || cue.period))
    available = prior && {clip:prior,t:cue.t,stop,scene:cue.scene,paused:!playing}
    if (replay && (!available || replay.scene!==cue.scene || replay.stop!==stop ||
        cue.t-replay.t>=4 || cue.t<replay.t)) replay = null
    if (stop && session!==stop && prior && auto && playing && !prior.shown &&
        (stop!=='outside' || cue.t-lastReview>=20)) start()
    session = stop
    return {live,stop,drawTactics:tacticInk(live)}
  }
  function present(cue, enabled, playing, reduced, recorded) {
    const state = observed ? observed.present(cue,enabled,playing,reduced,recorded,auto,replay)
      : soccer(cue,enabled,playing)
    const {live,stop,drawTactics} = state
    if (observed) {
      available = state.available
      replay = state.replay
      if (state.start) start()
    }
    if (replay?.slow && (reduced || !recorded)) replay = null
    showTools(!!(available && (stop || observed && !playing) || replay))
    text('ReviewManual', replay ? '다시보기 닫기' : '앞선 작전 다시보기')
    text('ReviewPlay', replay ? '닫기' : '다시보기')
    text('ReviewAuto', auto ? '자동 켬' : '자동 끔')
    text('ReviewPreference', auto ? '자동 켬' : '자동 끔')
    for (const id of ['ReviewAuto','ReviewPreference']) {
      if ($(id).getAttribute('aria-pressed') !== String(auto)) $(id).setAttribute('aria-pressed', String(auto))
    }
    const play = replay ? replay.clip.play : live
    // A delayed camera can still be painting the observation before the
    // pass. Reveal its sentence only when that same camera accepts the ink.
    const pending = observed && !replay && live && playing && !drawTactics.shown
    const offerSlow = playing && !reduced && recorded && !replay?.slow && !!(replay || available)?.clip?.rows
    showSlow(offerSlow && !pending)
    waitingInk = pending ? drawTactics : null
    $('ReviewManual').disabled = !available || !!pending
    if (!pending) describe(play)
    else {
      drawTactics.presented = () => {
        if (waitingInk !== drawTactics) return
        drawTactics.shown = true
        drawTactics.presented = waitingInk = null
        $('ReviewManual').disabled = !available
        showSlow(offerSlow)
        describe(play)
      }
    }
    if (!play) return {drawTactics, prior:observed && stop && available?.clip.play}
    return replay ? {replay} : {drawTactics}
  }
  // A synchronous paint (e.g. resuming the same play from pause) can
  // accept the ink immediately. Only clear the live region if the camera
  // still owes a frame, before returning control to the browser.
  function finishFrame() {
    if (waitingInk) describe(null)
  }
  return {panel, reviewPanel, present, clear, finishFrame, get reviewing() {return !!replay}}
}

const courtSport = sport => sport === 'basketball' || sport === 'tennis'

// Image tracks can support a separate video call, but cannot place a player
// on the court. Keep the raw observation for the desk and the status switch.
export function watchPresentation(cue, status = false) {
  if (status || !courtSport(cue.sport) || !cue.board?.screen) return cue
  const { board, point, mapLabel, ...call } = cue
  return call
}

export function createWatch({
  doc = document,
  player,
  stage,
  sport,
  seek,
  follow,
  capture,
  layout,
  beforeEnter,
  onDetectionChange,
  changed,
  image,
  motion,
  miniature
}) {
  const win = doc.defaultView
  function mount(id, title, html, parent) {
    const el = doc.createElement('section')
    el.id = id
    el.className = 'sv-watch'
    el.setAttribute('aria-label', title)
    el.innerHTML = html
    parent.append(el)
    return el
  }
  const desk = mount('watchDesk', '옆자리 해설과 판독 근거', deskHTML, player)
  const hud = mount('watchBroadcast', '관전 모드', hudHTML, stage)
  const audio = voicePanel({doc, desk, hud, stage, sport, seek})
  // A replay can be built off-DOM while a previous game is closing.
  const elements = new Map([desk,hud].flatMap(block=>[block,...block.querySelectorAll('[id]')]).map(el=>[el.id,el]))
  const $ = id => elements.get('watch' + id)
  const text = (id, value) => {
    const el = $(id)
    const s = value == null ? '' : String(value)
    if (el.textContent !== s) el.textContent = s
  }
  // How many players were found is detection, not commentary, so the count is
  // only shown to the viewer who asks for it in the layout settings. That a
  // position is an estimate, or a place on the picture rather than the court,
  // always stays, because it changes what a dot means.
  const mapCaption = (value) => {
    const el = $('MapCaption')
    if (!placement.status) value = plainCaption(value)
    const count = placement.status ? -1 : (value || '').search(/\s*(·\s*)?(선수\s*)?\d+명|\s*·?\s*공 미확인|\s*·\s*공$/)
    const shown = count < 0 ? value || '' : value.slice(0, count)
    el.hidden = count >= 0 && !/추정|화면 위치/.test(shown)
    if (el.textContent === (value || '') && el.firstChild?.textContent === shown) return
    el.textContent = shown
    if (count >= 0) {
      const rest = doc.createElement('span')
      rest.hidden = true
      rest.textContent = value.slice(count)
      el.append(rest)
    }
  }
  const put = (tag, value, cls = '') => {
    const el = doc.createElement(tag)
    el.textContent = value
    if (cls) el.className = cls
    return el
  }
  const on = (id, fn, action = 'click') => $(id).addEventListener(action, fn)
  let source, logOpen = false, entries, current, active = false, recent = [], view, lastTime = -Infinity
  let advance = commentaryClock(), pulse, detail, liveDetail, spacing, suspended, context, held, quietUntil = null
  let dropped = null, resting = false
  let focus = '', level = 'all', showMap = true, bare = false, teamKey, prior, inert = []
  let returnFocus, proof, native = false, transition = 0, recentKey, whyOpen = false, deskOpen = false
  player.dataset.watchSport = sport
  const kits=kitControls({$,text,player,beforeOpen(){
    placement.close()
    shared.close()
    if(whyOpen)toggleDetails(false,false)
    if(logOpen)showHistory(false)
  }})
  const shared=captureControls({
    $,text,player,leave,state:()=>active && source && capture?.() || null,
    beforeOpen(){
      placement.close()
      kits.close()
      if(whyOpen)toggleDetails(false,false)
      if(logOpen)showHistory(false)
    },
    refresh:()=>{if(source)sample()}
  })
  // Keep the controls out of the picture. Standalone evidence replays
  // have no caption and still need their on-picture shortcut.
  const releaseMenu = sourceMenu(player)
  const caption = player.querySelector(':scope > .caption')
  const tools = player.querySelector('#videoTools')
  const options = player.querySelector('#videoOptions')
  // Share the inline glyph with the HUD, including in self-contained files
  // whose security policy disallows external and data URL images.
  const optionIcon = options && $('Settings').querySelector('svg').cloneNode(true)
  if (optionIcon) options.prepend(optionIcon)
  function showTools(open) {
    if (!tools || !options) return
    tools.hidden = !open
    options.setAttribute('aria-expanded', String(open))
  }
  const toggleTools = () => showTools(tools.hidden)
  options?.addEventListener('click', toggleTools)
  const expandButton = player.querySelector('#full') ? null : put('button', '')
  if (expandButton) {
    expandButton.type = 'button'
    expandButton.id = 'watchExpand'
    expandButton.setAttribute('aria-label', '화면 확대')
    expandButton.title = '해설과 미니 경기장을 함께 전체 화면으로 보기'
    expandButton.innerHTML = expand
    expandButton.hidden = true
    expandButton.onclick = () => enter()
    const host = caption || stage
    host.append(expandButton)
  }
  stage.classList.add('sv-watch-stage')
  hud.hidden = true
  $('Enter').disabled = true
  $('DeskScene').hidden = true
  const upper = hud.querySelector('.sv-hud-top')
  const lower = hud.querySelector('.sv-hud-bottom')
  const pins = new Map()
  const marks = $('Marks')
  const focusPlayers = playerFocus($('Feet'))
  let pointed = null
  const pointing = () => (pointed?.shown ? pointed : null)
  const radar = watchRadar(win, $('Canvas'), () => mini.camera === 'follow', pointing, () => mini.automatic)
  const sceneView = watchScene(win, $('Scene'), miniature, pointing)
  const replayClock = miniClock(win,$('Mini'))
  let replayTick
  function stopReplay() {
    if (replayTick?.replay.slow) mini.slowView(false)
    if (replayTick) replayClock.reset()
    replayTick = null
  }
  const court3D = miniature && (sport === 'basketball' || sport === 'tennis') &&
    !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const mini = miniControls($, text, sport, () => {
    radar(null, false)
    updateMap()
    dock()
  }, sport === 'baseball' && miniature ? 'follow' : court3D ? 'tilt' : 'flat')
  const tactics = tacticView($,text,motion,close => {
    if (close) closeSettings(true)
    updateMap()
    dock()
  }, sport)
  const liveMapTitle = $('Canvas').getAttribute('aria-label')
  let lastMap,
    comparing = false
  const picks = new WeakMap()
  const diagram = motionBoard(win, $, instant, spotPlayers, picks)
  const locate = $('Locate')
  const place = playerLabels()
  let locating = false,
    tracking
  function setTracking(value) {
    locating=value
    locate.setAttribute('aria-pressed',String(value))
    if (sport === 'baseball') {
      text('Locate', '인식 표시')
      locate.title = value ? '선수와 공 인식 표시 끄기' : '선수와 공 인식 표시 켜기'
    } else locate.title=value?'선수 표시 끄기':'해설에 나온 선수를 짚어요. 점선은 화면 속 두 선수 사이예요.'
  }
  on('Locate',()=>{
    setTracking(!locating)
    spotPlayers(true)
    updateMap()
  })
  setTracking(false)
  function spotPlayers(requested=false) {
    showBall()
    const entry=whyOpen?proof:view
    const brief=!whyOpen
    if(entry!==tracking) {
      tracking=entry
      // A track number reused after a cut must never animate across the picture.
      for(const el of pins.values())el.remove()
      pins.clear()
    }
    const c=entry?.cue
    const annotate=!!(active && !bare && !logOpen && image && c && !entry.archive && !c.delayed &&
      !comparing && (!whyOpen || !diagram.reviewing) && (whyOpen || !$('Speech').hidden))
    locate.hidden=!(active && (onDetectionChange || (image && sport!=='baseball')))
    const draw=detectionRequested && annotate && !suspended && source?.options.pictureReady!==false &&
      markable(current) && (!brief || locating)
    const box=draw && hud.getBoundingClientRect()
    const anchors=place(c && image && !entry.archive && !c.delayed ? entry : null,current,{
      box,brief,requested:requested===true,playing:!!source?.options.playing,
      media(who){
        const m=image(current,who)
        if(!m?.node)return
        return {picture:m.node.getBoundingClientRect(),aspect:m.aspect||m.node.videoWidth/m.node.videoHeight,point:m.point}
      }
    })
    const used=new Set()
    focusPlayers(c,current,anchors)
    for(const {who,note,x,y,left:adjusted,ringOnly} of anchors) {
      if(ringOnly)continue
      const name=who.label || who.id
      let el=pins.get(note.id)
      if(!el) {
        el=put('span','','sv-pin')
        pins.set(note.id,el)
        marks.append(el)
      }
      const message=brief?note.title:note.title+' · '+name
      if(el.textContent!==message)el.textContent=message
      el.dataset.kind=note.kind||'track'
      el.classList.toggle('sv-role',brief)
      const pad=Math.min(box.width/2,brief?44:76)
      const left=adjusted??Math.max(pad,Math.min(box.width-pad,x))
      el.style.left=left+'px'
      el.style.setProperty('--tip-offset',(x-left)+'px')
      el.style.top=y+'px'
      el.style.setProperty('--team',palette(current.sides.find(s=>s.id===who.side)?.color))
      used.add(note.id)
    }
    for(const [id,el]of pins) if(!used.has(id)){
      el.remove()
      pins.delete(id)
    }
    marks.hidden=!used.size
  }
  const ballButton=$('BallToggle'), halo=$('Ball')
  let finding=false, detectionRequested=false
  // The direct video path may not supply pins or a ball sampler until requested.
  function syncDetection() {
    const enabled=Boolean(active && source && (image || onDetectionChange) && !bare && !logOpen && !doc.hidden &&
      !suspended && !source.options.endLabel && (whyOpen
        ? proof?.cue.board?.pins?.length && !proof.archive && !proof.cue.delayed && !comparing && !diagram.reviewing
        : locating || (finding && !ballButton.hidden)))
    if(enabled===detectionRequested)return
    detectionRequested=enabled
    onDetectionChange?.(enabled)
  }
  function resetDetection() {
    setTracking(false)
    finding=false
    ballButton.setAttribute('aria-pressed','false')
  }
  function showBall(){
    ballButton.hidden=!(active && sport!=='baseball' && (image || onDetectionChange) && (source?.options.ballLight || source?.options.liveBall))
    syncDetection()
    const light=source?.options.ballLight
    const live = !!source?.options.liveBall
    // A player may be untracked while the camera still sees the ball.
    // The live source checks the timestamp, shot and ball independently.
    const visible = live ? current && !current.obscured : markable(current)
    const show=detectionRequested && !whyOpen && finding && image && light && source.options.pictureReady!==false && visible
    const spot=show && light(source.t,!!source.options.playing)
    const target=spot && image(current)
    const picture=target?.node?.getBoundingClientRect()
    const aspect=target && (target.aspect||target.node?.videoWidth/target.node?.videoHeight)
    const point=picture && projectPoint(picture,aspect,spot.point)
    const rect=point && hud.getBoundingClientRect()
    const available=!!(rect?.width && rect.height && spot.time<=source.t && source.t-spot.time<=.20)
    if(available){
      const width=Math.min(picture.width,picture.height*(aspect>0?aspect:picture.width/picture.height))
      const size=Math.max(20,Math.round(width*2*spot.radius)+4)
      halo.style.left=Math.round(point[0]-rect.left)+'px'
      halo.style.top=Math.round(point[1]-rect.top)+'px'
      halo.style.width=size+'px'
      halo.style.height=size+'px'
    }
    halo.classList.toggle('sv-live-ball', live)
    halo.classList.toggle('sv-estimated', !!spot?.estimated)
    halo.hidden=!available
    const title=!finding?'공 찾기 · 위치가 선명할 때만 표시':available?'공 위치 표시 끄기':'공 찾기 켜짐 · 확실한 위치를 기다리는 중'
    if(ballButton.title!==title)ballButton.title=title
  }
  on('BallToggle',()=>{
    finding=!finding
    ballButton.setAttribute('aria-pressed',String(finding))
    showBall()
  })
  const placement=watchLayout({
    $,hud,upper,lower,reviewPanel:tactics.reviewPanel,dock:placeCards,
    beforeOpen(){
      closeSettings()
      kits.close()
      shared.close()
      if(whyOpen)toggleDetails(false,false)
      if(logOpen)showHistory(false)
      wakeControls()
    },
    returnFocus(){
      const trigger=$('Settings').getClientRects().length ? $('Settings') : $('Layout')
      trigger.focus({preventScroll:true})
    },
    onStatus(){ drawn=undefined; if(source)paint() }
  })
  function dock() {
    spotPlayers()
    placeCards()
    if (settingsOpen()) fitSettings()
  }
  function fitSettings() {
    const panel = settingsPanel.getBoundingClientRect()
    const bottom = ($('Wrapup').hidden ? $('Conversation') : $('Wrapup')).getBoundingClientRect()
    const space = bottom.top - panel.top - 6
    settingsPanel.style.maxHeight = bottom.right>panel.left && space>48 ? space+'px' : ''
  }
  function placeCards() {
    const available=active && !bare && !whyOpen && !logOpen
    let target
    placement.arrange(available, (card, high) => {
      if (!image || !current || placement.open || lower.contains(doc.activeElement) ||
          lower.querySelector('button:hover')) return high
      target ??= image(current)
      if (!target?.node || !target.point) return high
      const box = lower.getBoundingClientRect()
      const picture = target.node.getBoundingClientRect()
      const aspect = target.aspect || target.node.videoWidth / target.node.videoHeight
      const cards = [{left:box.left+card.x, top:box.top+card.y, width:card.w, height:card.h}]
      return watchDock({picture, aspect, first:box.top, last:box.top+box.height, height:card.h, cards}, target.point, high)
    })
  }
  // Docking changes the observed cards' size. Coalesce notifications and
  // write the new constraints outside the observer's delivery cycle.
  let dockFrame
  const measured = win.ResizeObserver && new win.ResizeObserver(() => {
    if (disposed || dockFrame != null) return
    dockFrame = win.requestAnimationFrame(() => {
      dockFrame = null
      if (!disposed) dock()
    })
  })
  measured?.observe(tactics.panel)
  for (const el of [hud, upper, lower, $('Conversation'), $('Mini'), $('Wrapup')]) measured?.observe(el)
  const cross = () => {
    try { return win.frameElement } catch { return null }
  }
  function focusSurrounding() {
    for (let el = player; el && el !== doc.body; el = el.parentElement) {
      for (const other of el.parentElement?.children || []) {
        if (other !== el && !other.hasAttribute('inert') && !/^(SCRIPT|STYLE|LINK)$/.test(other.tagName)) {
          other.setAttribute('inert', '')
          inert.push(other)
        }
      }
    }
  }
  let lastIntent=0, fadeTools=false
  function wakeControls() {
    if(!active)return
    lastIntent=win.performance.now()
    if(hud.classList.contains('sv-quiet-tools'))hud.classList.remove('sv-quiet-tools')
  }
  const settings=$('Settings'), settingsPanel=$('SettingsPanel')
  const settingsOpen=()=>settings.getAttribute('aria-expanded')==='true'
  function closeSettings(returnFocus=false) {
    if(!settingsOpen())return
    settings.setAttribute('aria-expanded','false')
    if(returnFocus)settings.focus({preventScroll:true})
  }
  on('Settings',()=>{
    if(settingsOpen()){closeSettings(true);return}
    placement.close()
    kits.close()
    shared.close()
    if(whyOpen)toggleDetails(false,false)
    if(logOpen)showHistory(false)
    settings.setAttribute('aria-expanded','true')
    fitSettings()
    wakeControls()
  })
  function outsideSettings(e){
    if(settingsOpen() && !settings.contains(e.target) && !settingsPanel.contains(e.target))closeSettings()
  }
  player.addEventListener('pointerdown',outsideSettings)
  player.addEventListener('focusin',outsideSettings)
  const gestures=['pointermove','pointerdown','focusin','keydown']
  for(const type of gestures)player.addEventListener(type,wakeControls,{passive:true})
  function presentation(value) {
    if (active === value) return
    placement.close()
    if(value)placement.load()
    closeSettings()
    kits.close()
    // Only an intentionally opened explanation follows the viewer across modes.
    // It stays frozen while the broadcast and the current status keep moving.
    const held=value ? deskOpen && detail : whyOpen && proof?.cue
    const host=value?$('DeskTactics'):$('ProofContent').querySelector('.sv-tactics')
    const choice=held && host?.dataset.tactic
    active = value
    syncCaptions()
    if (!active) resetDetection()
    fadeTools=!!(value && win.matchMedia?.('(hover: hover) and (pointer: fine)').matches)
    wakeControls()
    hud.hidden = !active
    desk.hidden = active
    if (active) lower.prepend($('Wrapup'))
    else desk.append($('Wrapup'))
    player.classList.toggle('sv-watching', active)
    doc.documentElement.classList.toggle('sv-in-watch', active)
    const frame = cross()
    if (frame) frame.toggleAttribute('data-watching', active)
    if (active) {
      if(deskOpen)toggleDetails(true,false)
      returnFocus = doc.activeElement
      if (expandButton) expandButton.hidden = true
      focusSurrounding()
      prior = player.getAttribute('tabindex')
      player.setAttribute('tabindex', '-1')
      player.focus({ preventScroll: true })
      if(held)toggleDetails(false,true,{cue:held,archive:true,choice})
    } else {
      if (expandButton) expandButton.hidden = !source
      setBare(false)
      placement.resetDock()
      showHistory(false)
      toggleDetails(false,false)
      if(held) {
        detail=held
        toggleDetails(true,true)
      }
      for (const other of inert) other.removeAttribute('inert')
      inert = []
      if (prior === null) player.removeAttribute('tabindex')
      else player.setAttribute('tabindex', prior)
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    }
    changed?.(active)
    layout?.()
    paint()
    if(held && deskOpen && !active) {
      expandDeskTactics(true,choice)
      $('DeskFollow').focus({preventScroll:true})
    } else if(held && whyOpen && active)$('ProofClose').focus({preventScroll:true})
  }
  async function enter(useDisplay = true) {
    if (active || !source || cross()?.hidden || beforeEnter?.() === false) return false
    const id = ++transition
    presentation(true)
    if (useDisplay && player.requestFullscreen && !doc.fullscreenElement) {
      try {
        await player.requestFullscreen()
        if (id !== transition && !active && doc.fullscreenElement === player) await doc.exitFullscreen()
        else if (active) native = doc.fullscreenElement === player
      } catch {
        // Embedded and mobile browsers may only support the viewport layout.
      }
    }
    return active
  }
  async function leave() {
    if (!active) return
    ++transition
    native = false
    presentation(false)
    if (doc.fullscreenElement === player) {
      try { await doc.exitFullscreen() } catch { /* user agent owns the fullscreen gesture */ }
    }
  }
  function onDisplay() {
    if (doc.fullscreenElement === player) native = active
    else if (active && native) leave()
    layout?.()
  }
  function onKey(e) {
    if (!active || e.defaultPrevented) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (placement.open)placement.close(true)
      else if (settingsOpen())closeSettings(true)
      else if (kits.visible)kits.close(true)
      else if (shared.open)shared.close(true)
      else if (logOpen) {
        showHistory(false)
        $('History').focus({ preventScroll:true })
      }
      else if (whyOpen) dismissProof()
      else leave()
    }
  }
  function syncCaptions() {
    audio.presentation(active, bare || doc.hidden || (active && level === 'off'))
  }
  // Background tabs can stop delivering media ticks altogether.
  function visibilityChanged() {
    syncCaptions()
    if(source)sample()
  }
  function videoDoubleClick(event) {
    // Keep the regular camera controls and any editable canvases independent.
    if (event.defaultPrevented || event.target.tagName !== 'VIDEO' || !source) return
    event.preventDefault()
    if (active) leave()
    else enter()
  }
  stage.addEventListener('dblclick', videoDoubleClick)
  doc.addEventListener('visibilitychange', visibilityChanged)
  doc.addEventListener('fullscreenchange', onDisplay)
  doc.addEventListener('keydown', onKey)
  function dispose() {
    disposed=true
    mini.resetPark()
    stopReplay()
    tactics.clear()
    audio.dispose()
    shared.dispose()
    kits.dispose()
    releaseMenu?.()
    options?.removeEventListener('click', toggleTools)
    optionIcon?.remove()
    expandButton?.remove()
    stage.removeEventListener('dblclick', videoDoubleClick)
    player.removeEventListener('pointerdown',outsideSettings)
    player.removeEventListener('focusin',outsideSettings)
    sceneView.reset()
    radar(null,false)
    for(const type of gestures)player.removeEventListener(type,wakeControls)
    measured?.disconnect()
    if (dockFrame != null) win.cancelAnimationFrame(dockFrame)
    leave()
    placement.dispose()
    doc.removeEventListener('visibilitychange', visibilityChanged)
    doc.removeEventListener('fullscreenchange', onDisplay)
    doc.removeEventListener('keydown', onKey)
  }
  on('Enter', () => enter())
  // Collapse only the commentary body. The original field stays mounted,
  // so camera, drawing and playback state survive changes in viewport.
  function belowVideo(field) {
    if (field && deskOpen) toggleDetails(true, false)
    $('BelowDesk').setAttribute('aria-pressed', String(!field))
    $('BelowField').setAttribute('aria-pressed', String(field))
  }
  on('BelowDesk', () => belowVideo(false))
  on('BelowField', () => belowVideo(true))
  on('Leave', leave)
  on('Return', () => follow?.())
  function displayDuel(host,c,compact=false) {
    const rows=c?.duel
    const valid=rows?.length===2 && rows[0].side!==rows[1].side &&
      rows.every(r=>r.title && r.why && c.sides?.some(s=>s.id===r.side))
    host.hidden=!valid
    if(!valid) {
      if(host.childElementCount)host.replaceChildren()
      return
    }
    const labels=[]
    const parts=rows.map(r=>{
      const side=c.sides.find(s=>s.id===r.side)
      labels.push(side.name+' '+r.title)
      const block=put('span','','sv-duel-side')
      block.style.setProperty('--team',palette(side.color))
      const title=put('b',r.title)
      if(compact) {
        block.title=side.name+' · '+r.why
        block.append(title)
      } else {
        const name=put('span',side.name,'sv-duel-team')
        name.title=side.name
        block.append(name,title,put('span',r.why,'sv-duel-why'))
      }
      return block
    })
    if(compact)parts.splice(1,0,put('span','vs','sv-duel-vs'))
    host.setAttribute('aria-label','맞대결 · '+labels.join(' 대 '))
    host.replaceChildren(...parts)
  }
  function flowItem(step,label) {
    const review=step && seek && source?.options.seekable!==false && step.at<=source.t
    const item=put(review?'button':'span',label)
    if(review) {
      item.type='button'
      item.onclick=()=>{
        if(!source || source.options.seekable===false || step.at>source.t)return
        if(whyOpen)dismissProof()
        seek(step.at)
      }
    }
    return item
  }
  function displayPitches(parent,flow) {
    const list=put('div','','sv-pitch-list')
    list.setAttribute('role','group')
    list.setAttribute('aria-label','같은 타석의 투구 시각, 구종, 구속, 볼과 스트라이크 변화')
    for(const pitch of flow.samples){
      const item=flowItem(pitch,'')
      const type=pitch.type || '구종 미확인'
      const speed=pitch.speed+' km/h'
      const change=pitch.before+' → '+pitch.after
      const label=pitch.unit==='mph' ? speed+' ('+pitch.value+' mph)' : speed
      item.title=[instant(pitch.at),type,label,'볼-스트라이크 '+change,
        item.type==='button' && '투구 시각으로 이동'].filter(Boolean).join(' · ')
      item.setAttribute('aria-label',item.title)
      item.append(put('time',stamp(pitch.at)),put('span',type),put('b',speed),put('span',change))
      list.append(item)
    }
    parent.replaceChildren(put('b',flow.title),put('span',flow.caption),list,
      put('small','중계 자막 · 볼-스트라이크 · 같은 타석에서 확인한 최근 투구'))
  }
  function displayFlow(parent,flow) {
    parent.hidden=!flow?.matches?.length
    if (parent.hidden) {
      parent.replaceChildren()
      return
    }
    if(flow.kind==='pitches')return displayPitches(parent,flow)
    const bars=put('span','','sv-flow-bars')
    const title=put('b',flow.title)
    flow.matches.forEach((hit,i)=>{
      const step=flow.samples?.[i]
      const bar=flowItem(step,String(i+1))
      const review=bar.type==='button'
      bar.dataset.hit=hit?'yes':'no'
      let margin
      if (flow.space && hit) {
        const r=step?.receipt
        const known=Number.isFinite(r?.gap) && r.gap>=0 && r.at<=step.at
        const width=known ? r.gap.toFixed(1)+'m' : '—'
        margin=known ? `${instant(r.at)} 수신 시 상대 ${r.label}와 ${width} · 상대 ${r.seen}명 관측` : '수비 간격 미확인'
        bar.append(put('small',width))
      }
      bar.title=[i+1+'번째',hit ? flow.title : '다른 전개',step&&instant(step.at),
        step&&[step.from,step.to].join(' → '),margin,review&&'이때로 이동'].filter(Boolean).join(' · ')
      bar.setAttribute('aria-label',bar.title)
      bars.append(bar)
    })
    parent.replaceChildren(title,bars,put('span',flow.caption))
    if(flow.space)parent.append(put('span',flow.space.explanation,'sv-flow-margin'))
    if(flow.watch)parent.append(put('strong',flow.watch,'sv-flow-margin'))
  }
  // The same moment can fit several readings. Keep their evidence separate
  // and show negative and unobserved checks alongside the supporting ones.
  // Counts are matched conditions, never an estimated probability.
  let expandDeskTactics=()=>{}
  function tacticsPanel(root,c,isDesk=false,preferred){
    const readings=(c?.tactics||[]).filter(t=>t.title && t.criteria?.length).slice(0,3)
    const rival=c?.opposing
    const other=rival && c.sides?.find(q=>q.id===rival.side && q.id!==c.side)
    if(other && rival.criteria?.length)readings.push({...rival,id:'vs/'+rival.id,title:other.name+' · '+rival.title,other})
    root.replaceChildren()
    delete root.dataset.tactic
    root.hidden=!readings.length
    if(!readings.length)return ()=>{}
    const choices=put('div','','sv-row sv-tactic-list')
    choices.append(put('span',readings.every(r=>r.scope==='pass')?'패스 단서':'닮은 전술'))
    const body=put('div','','sv-tactic-measures')
    body.id=isDesk?'watchDeskMeasures':'watchMeasures'
    const buttons=[]
    let selected=-1
    function select(index) {
      if(index===selected && body.hidden===(index===-1))return
      selected=index
      const reading=readings[index]
      root.dataset.tactic=reading?.id||''
      buttons.forEach((b,i)=>b.setAttribute('aria-expanded',String(i===index)))
      body.replaceChildren()
      body.hidden=!reading
      if(!reading)return
      if(reading.description)body.append(put('p',reading.description,'sv-tactic-intro'))
      const list=put('ul','')
      for(const q of reading.criteria) {
        const row=put('li','')
        const status=q.pass===true?'맞음':q.pass===false?'다름':'미확인'
        row.dataset.outcome=q.pass===true?'yes':q.pass===false?'no':'unknown'
        row.append(put('b',status),put('span',q.label),put('span',q.fact,'sv-tactic-result'))
        list.append(row)
      }
      if(reading.approach)body.append(put('p',reading.approach,'sv-tactic-response'))
      else if(reading.takeaway)body.append(put('p',reading.takeaway,'sv-tactic-caveat'))
      const source=c.approximate?'영상에서 추정한 위치예요. ':''
      const at=instant(c.board?.time??c.captured??c.t)
      body.append(list,put('small',at+' 기준 · '+source+'분수는 이 장면에서 맞은 조건 수예요.'))
    }
    readings.forEach((reading,i)=>{
      const {title,criteria}=reading
      const hits=criteria.filter(q=>q.pass===true).length
      const button=put('button',title)
      if(reading.other){
        button.classList.add('sv-tactic-other')
        button.style.setProperty('--team',palette(reading.other.color))
      }
      button.type='button'
      button.append(put('span',hits+'/'+criteria.length))
      button.setAttribute('aria-controls',body.id)
      button.setAttribute('aria-label',title+' · 조건 '+criteria.length+'개 중 '+hits+'개 일치')
      button.addEventListener('click',()=>{
        const close=i===selected
        if(isDesk && (close || !deskOpen))toggleDetails(true,!close)
        select(close?-1:i)
        if(isDesk)paint()
      })
      choices.append(button)
      buttons.push(button)
    })
    root.append(choices,body)
    const expand=(open,id)=>{
      const index=id?readings.findIndex(q=>q.id===id):selected
      select(open?Math.max(0,index):-1)
    }
    expand(!isDesk||deskOpen,preferred)
    return expand
  }
  function prompt(c) {
    if(c?.repeat)return instant(c.repeat.before.t)+' → '+instant(c.t)+' · 같은 팀의 해설 비교'
    return c?.reply && instant(c.reply.at)+' · '+c.reply.line
  }
  let magnify=true, overlayCue=null
  function compareRegion(button,cue){
    const area=comparisonArea(cue)
    button.hidden=!area
    button.setAttribute('aria-pressed',String(Boolean(area && magnify)))
    button.textContent=!area?'':magnify?'전체 보기':'근접 '+area.scale+'배'
    button.title=area?(cue.goalLine!=null?'골문 앞 전술판 ':'두 시점의 전술판을 함께 ')+(magnify?'축소':'확대'):''
    return magnify ? area : null
  }
  function drawDeskPair() {
    const c=deskOpen?proofMoment(detail):null
    const area=compareRegion($('DeskZoom'),c)
    const caption=c && c!==detail ? instant(c.t)+' · '+c.mapLabel:''
    $('DeskZoom').setAttribute('aria-controls',caption&&!c.approach?'watchDeskActors':'watchDeskPair')
    deskPlayers($('DeskActors'),c,c?.repeat ? null:motion,picks,caption,caption?area:null)
    const layer=routeOverlay(c), combined=!!layer && overlayCue===c
    $('DeskOverlay').hidden=!layer
    $('DeskOverlay').setAttribute('aria-pressed',String(combined))
    text('DeskOverlay',combined?'나란히 보기':'겹쳐 보기')
    $('DeskPair').classList.toggle('sv-combined',combined)
    deskComparison($('DeskPair'),c,instant,area,combined?layer:null)
  }
  on('DeskOverlay',()=>{
    const cue=proofMoment(detail)
    overlayCue=cue===overlayCue?null:cue
    drawDeskPair()
  })
  on('DeskZoom',()=>{
    magnify=!magnify
    drawDeskPair()
  })
  on('Zoom',()=>{
    magnify=!magnify
    diagram.zoom(compareRegion($('Zoom'),proofMoment(proof?.cue)))
  })
  function proofMoment(c) {
    const past=c?.leadIn
    return past && past.t<=c.at && past.board?.time===past.t && past.scene===c.scene ? past:c
  }
  function showMoment(before,overlay=false) {
    const c=proofMoment(proof?.cue)
    const {before:start,first,last}=comparisonStart(c)
    const layer=routeOverlay(c)
    const combined=Boolean(overlay && layer)
    if(c)overlayCue=combined?c:null
    comparing=!!((before || combined) && start)
    const area=compareRegion($('Zoom'),c)
    $('Pair').hidden=!start && $('Zoom').hidden
    $('Before').hidden=$('After').hidden=!start
    $('Overlay').hidden=!layer
    $('Overlay').setAttribute('aria-pressed',String(combined))
    $('Before').setAttribute('aria-pressed',String(comparing && !combined))
    $('After').setAttribute('aria-pressed',String(!comparing))
    text('Before',start && first+' '+instant(start.board.time))
    text('After',start && last+' '+instant(c.board.time))
    if(combined)diagram.show(layer,[],area)
    else if (comparing)diagram.show(start,[],area)
    else diagram.show(c,c&&!c.repeat?motion?.(c):undefined,area)
  }
  on('Overlay',()=>showMoment(false,!comparing || overlayCue!==proofMoment(proof?.cue)))
  on('Before',()=>showMoment(true))
  on('After',()=>showMoment(false))
  function toggleDetails(isDesk,open,selection=view) {
    if (isDesk) {
      deskOpen=Boolean(open && detail)
      if(!deskOpen)detail=liveDetail
      $('DeskLock').hidden=!deskOpen
      $('DeskWhy').setAttribute('aria-expanded',String(deskOpen))
      $('DeskWhy').title=deskOpen ? '근거를 닫고 지금 장면으로 돌아가기' : '이 장면의 근거를 고정해서 읽기'
      text('DeskWhy',deskOpen ? '근거 닫기' : '판독 근거')
      $('DeskFacts').hidden=!deskOpen
      drawDeskPair()
      expandDeskTactics(deskOpen)
      return
    }
    if(open && !selection)return
    if(open)placement.close()
    if(open && logOpen)showHistory(false)
    whyOpen=open
    displayChoice(source?.options||{})
    proof=open ? selection : null
    const c=proof?.cue
    $('Why').setAttribute('aria-expanded',String(open && proof===view))
    $('Facts').hidden=!open
    text('Prompt',prompt(c))
    $('Call').hidden=!c?.reply && !c?.repeat
    text('Earlier',c?.repeat?'지난번 보기':'여기부터 보기')
    $('Earlier').hidden=$('Call').hidden || !seek || source?.options.seekable===false
    text('ProofLabel',c&&[proof.archive && '장면 고정', proof.instant ? instant(c.at) : stamp(c.at),label(c),c.phase].filter(Boolean).join(' · '))
    const parts=[]
    showMoment(false,overlayCue===proofMoment(c))
    if(c) {
      const pick=proof.pick||choiceFor(c)
      if(pick)parts.push(put('p',pick,'sv-note-choice'))
      if (c.guide) parts.push(put('p', c.guide, 'sv-explain'))
      if(c.duel) {
        const duel=put('div','','sv-duel')
        displayDuel(duel,c)
        if(!duel.hidden)parts.push(duel)
      }
      if(c.tactics?.length || c.opposing) {
        const panel=put('div','','sv-tactics')
        tacticsPanel(panel,c,false,proof.choice)
        parts.push(panel)
      }
      if(c.flow){
        const sequence=put('div','','sv-flow')
        displayFlow(sequence,c.flow)
        parts.push(sequence)
        if(c.flow.next && c.flow.next!==c.next && c.flow.next!==c.flow.watch)parts.push(put('p',c.flow.next))
      }
      const story=c.playStory
      if(story?.steps?.length>1)parts.push(put('strong',story.steps.join(' → ')))
      if(story?.shape || story?.result || story?.attempt)parts.push(put('p',story.lead))
      parts.push(...playLines(c))
      if(c.stakes)parts.push(put('strong',c.stakes.label),put('p',c.stakes.detail))
      if(c.facts?.length)parts.push(put('strong','장면 근거'))
      for(const f of cleanList(c.facts))parts.push(put('p',f))
      $('Facts').scrollTop=0
    }
    $('ProofContent').replaceChildren(...parts)
    updateNow()
    text('ProofAgain',c?.leadIn?'골 직전부터 보기':'이 시각으로 이동')
    $('ProofAgain').hidden=!c || !seek || source?.options.seekable===false || !Number.isFinite(c.at)
    updateMap()
    dock()
  }
  // Read the last measured play, even when a prior sentence is being held
  // for readability. Opening it must never trigger a call or count as a seek.
  function availableNow() {
    if(active && !bare && level!=='off' && source && !source.options.endLabel)return currentSelection(current,source.t)
  }
  function updateNow() {
    const available=!!availableNow()
    // Preserve the button position through brief losses of the ball.
    $('Now').hidden=!active || bare || level==='off' || !!source?.options.endLabel || !current ||
      Boolean(current.wait && !current.soft)
    $('Now').disabled=!available && !proof?.instant
    const hint=available?'현재 장면의 전술을 고정해서 보기':current?.wait || '위치 확인 중'
    if($('Now').title!==hint)$('Now').title=hint
    $('Now').setAttribute('aria-expanded',String(!!proof?.instant))
    $('Refresh').disabled=!available || proof?.cue===current || proof?.origin===current
    $('Refresh').hidden=!!source?.options.endLabel
  }
  function inspectNow() {
    const c=availableNow()
    if(!c)return
    const measured=c.board?.time
    const at=Number.isFinite(measured) && measured<=source.t && measured>=c.at?measured:c.at
    toggleDetails(false,true,{cue:{...c,at},origin:current,archive:true,instant:true})
    $('ProofClose').focus({preventScroll:true})
  }
  on('Now',()=>proof?.instant ? dismissProof() : inspectNow())
  on('Refresh',inspectNow)
  function dismissProof() {
    const fromNow=proof?.instant
    toggleDetails(false,false)
    if(fromNow && !$('Now').hidden)$('Now').focus({preventScroll:true})
    else if(view)$('Why').focus({preventScroll:true})
    else player.focus({preventScroll:true})
  }
  on('ProofClose',dismissProof)
  on('Earlier',()=>{
    const t=proof?.cue.reply?.at ?? proof?.cue.repeat?.before.t
    if (seek && source?.options.seekable!==false && Number.isFinite(t) && t<=source.t) {
      dismissProof()
      seek(t)
    }
  })
  on('ProofAgain',()=>{
    const c=proof?.cue
    const t=c?.leadIn ? c.start:c?.at
    dismissProof()
    if (seek && source?.options.seekable!==false && Number.isFinite(t) && t<=source.t)seek(t)
  })
  on('Why', () => {
    if(whyOpen&&proof===view)dismissProof()
    else {
      toggleDetails(false,true)
      $('ProofClose').focus({preventScroll:true})
    }
  })
  on('DeskWhy', () => {
    toggleDetails(true,!deskOpen)
    paint()
  })
  on('DeskFollow', () => {
    toggleDetails(true,false)
    paint()
    const target=detail && !$('DeskWhy').hidden ? $('DeskWhy') : $('Enter')
    target.focus({preventScroll:true})
  })
  for (const prefix of ['', 'Desk']) {
    on(prefix + 'Team', e => {
      if(e.target.value==='kits'){
        e.target.value=focus
        kits.open(prefix)
        return
      }
      focus = e.target.value
      $('Team').value = $('DeskTeam').value = focus
      clear()
      sample()
    }, 'change')
    on(prefix + 'Level', e => {
      const mode=e.target.value
      if(!mode || mode==='freeze' && !canFreeze)return
      const old=level
      level = mode==='play'||mode==='freeze'?'all':mode
      $('Level').value = $('DeskLevel').value = mode
      if(old!==level){
        clear()
        syncCaptions()
        sample()
      }
      else {
        if(mode==='freeze')closeSettings()
        paint()
      }
    }, 'change')
    on(prefix + 'Again', () => {
      const start = (prefix ? detail : view?.cue)?.start
      if(prefix && deskOpen)toggleDetails(true,false)
      if (seek && source?.options.seekable!==false && Number.isFinite(start) && start <= source.t) seek(start)
    })
  }
  on('More', () => {
    const expanded = hud.classList.toggle('sv-more-commentary')
    $('More').setAttribute('aria-pressed', String(expanded))
    paint()
  })
  on('MapToggle', () => {
    showMap = !showMap
    $('MapToggle').setAttribute('aria-pressed', String(showMap))
    paint()
  })
  function setBare(value) {
    placement.close()
    closeSettings()
    bare = value
    syncCaptions()
    text('Clean', bare ? '정보 보기' : '영상만')
    $('Clean').setAttribute('aria-pressed', String(bare))
    player.classList.toggle('sv-unmarked', bare)
    $('Clean').title = bare ? '중계 위 정보 다시 보기' : '중계 위 정보 숨기기'
  }
  on('Clean', () => {
    setBare(!bare)
    sample()
  })

  function updateTeams(sides,allowKits) {
    for(const [i,id] of ['Home','Away'].entries()) {
      const color=palette(sides[i]?.color)
      if($(id).style.getPropertyValue('--team')!==color)$(id).style.setProperty('--team',color)
    }
    const names = JSON.stringify([allowKits,...sides.map(s=>[s.id,s.name])])
    if (teamKey === names) return
    teamKey = names
    if (sides.length && !sides.some(s => s.id === focus)) focus = ''
    for (const select of [$('Team'), $('DeskTeam')]) {
      select.innerHTML = team
      for (const side of sides) {
        const o = put('option', side.name)
        o.value = side.id
        select.append(o)
      }
      if(allowKits){
        const opt=put('option','유니폼 맞추기…')
        opt.value='kits'
        select.append(opt)
      }
      select.value = focus
      select.hidden = sides.length < 2
    }
    for (const [i, id] of ['Home', 'Away'].entries()) {
      text(id, sides[i]?.name)

    }
  }
  // Keep only a few sentences from this viewer's continuous run. Seeking,
  // changing the team or revising a record clears them, just like the HUD.
  const memories=new Map()
  function openProof(entry) {
    if (!current || (current.wait && !current.soft) || entry.cue.at>source.t)return
    if(active){
      showHistory(false)
      toggleDetails(false,true,{...entry,archive:true})
      $('ProofClose').focus({preventScroll:true})
    }else {
      detail=entry.pick ? {...entry.cue,viewerPick:entry.pick} : entry.cue
      toggleDetails(true,true)
      paint()
      $('DeskFollow').focus()
    }
  }
  // Only a local replay may opt in to pausing. The transport retains
  // control of its clock, video and any in-progress review clip.
  let canFreeze=false,disposed=false
  const stoppedAt=new WeakSet()
  function enableFreeze(allowed) {
    if(canFreeze===allowed)return
    canFreeze=allowed
    for(const menu of [$('Level'),$('DeskLevel')]) {
      if(!allowed) {
        if(menu.value==='freeze')menu.value='all'
        menu.querySelector('[value=freeze]')?.remove()
        continue
      }
      const option=put('option','예상마다 멈춤')
      option.value='freeze'
      option.title='다음 선택이 보일 때 멈춰요. 고르거나 건너뛴 뒤 재생하세요.'
      menu.querySelector('[value=play]').after(option)
    }
  }
  const choices=nextChoice()
  function canStop(row) {
    return !disposed && canFreeze && $('Level').value==='freeze' && row===choices.display() &&
      !bare && !doc.hidden && !kits.visible && !settingsOpen() && !shared.open &&
      !(active ? whyOpen || logOpen : deskOpen || notes.open)
  }
  function pauseOnce(row,opts) {
    if(!canFreeze || !row || row.picked!=null || stoppedAt.has(row))return
    if(!opts.playing) {
      stoppedAt.add(row)
      return
    }
    if(!canStop(row))return
    stoppedAt.add(row)
    const playing=source
    // Pausing may immediately repaint. Finish the current frame first.
    queueMicrotask(()=>{
      if(source===playing && canStop(row))opts.pauseForChoice()
    })
  }
  function choose(row,index) {
    if(!source || doc.hidden || bare || row!==choices.display())return
    if(choices.choose(index,source.t))paint()
  }
  const fullChoice=choiceRow($('Choice'),put,choose)
  const deskChoice=choiceRow($('DeskChoice'),put,choose)
  function independentPass(opts){
    const p=choices.history()[0]
    if(p?.separate && current && !bare && !opts.endLabel && !doc.hidden && !current.obscured &&
       !current.wait && current.period===p.period && current.scene===p.scene && level==='all' &&
       p.shown<=current.t && current.t-p.shown<=6 && !(active ? whyOpen || logOpen : deskOpen))return p
  }
  for(const id of ['PickReview','DeskPickReview'])on(id,()=>{
    const p=source && independentPass(source.options)
    if(p && !$(id).hidden)openProof({...p.separate,pick:choiceSummary(p)})
  })
  function displayChoice(opts) {
    const now=choices.display()
    pauseOnce(now,opts)
    const available=now && !bare && !opts.endLabel && level==='all' &&
      (now.picked!=null || !opts.playing || $('Level').value==='play')
    fullChoice(available && active && !whyOpen && !logOpen ? now : null)
    deskChoice(available && !active && !deskOpen ? now : null)
    const hold=!available && independentPass(opts)
    $('PickReview').hidden=!hold || !active
    $('DeskPickReview').hidden=!hold || active
    if(hold) {
      text('PickReview','예상 보류 · 이후 패스 보기')
      text('DeskPickReview','예상 보류 · '+hold.reason+' 보기')
      $('PickReview').title=hold.reason+' · 나중에 나타난 패스만 열기'
    }
  }
  function choiceFor(cue) {
    // The desk can log a confirmed play before its spoken reply is due.
    // Link it when the viewer opens the log, without changing the play.
    if(!cue || (!cue.reply && !cue.currentPitch))return ''
    const known=choices.history().find(p=>{
      if(!p.evidence || p.scene!==cue.scene || p.period!==cue.period || p.shown>source?.t)return false
      if(p.kind==='pitch')return cue.plate===p.plate &&
        p.evidence.cue.currentPitch.id===cue.currentPitch?.id && p.evidence.cue.currentPitch.known===cue.currentPitch.known
      return cue.reply && p.asked===cue.reply.at && p.question===cue.reply.line
    })
    return choiceSummary(known)
  }
  const predictions=()=>choices.history().map(p=>({...p,description:choiceSummary(p)}))
  const notes=watchNotes({put,instant,label,toneLabel,toneKind,signature,phrase,openProof,choiceFor,predictions})
  const comparisons=repeatedPlays()
  let latestPair,deskPairs=[]
  function compareButton(pair,full){
    const {cue,title,count,change}=pair
    const item=put('button','', 'sv-repeat')
    item.type='button'
    item.dataset.repeat=String(pair.at)
    item.append(put('strong',label(cue)+' · '+title+' '+count+'회 비교'))
    const times=instant(cue.repeat.before.t)+' → '+instant(pair.at)
    item.append(put('span',full?times:change||times))
    item.title=times+' · 두 장면의 전술판 열기'
    item.addEventListener('click',()=>{
      if(current?.period===cue.period && !current.obscured)openProof(pair)
    })
    return item
  }
  function showComparisons(enabled) {
    const pairs=enabled && current?.period && !current.obscured && !current.wait ?
      comparisons.recent(current.t,current.period) : []
    const deskList=active ? [] : pairs
    if(deskPairs.length!==deskList.length || deskList.some((p,i)=>p!==deskPairs[i])){
      deskPairs=deskList
      $('DeskRepeats').hidden=!deskList.length
      $('DeskRepeats').replaceChildren(...deskList.map(p=>compareButton(p,false)))
    }
    const p=pairs[0]
    const eligible=active && !logOpen && !whyOpen && !source?.options.endLabel &&
      p && current.t-p.at<=12
    const latest=eligible ? p : null
    if(latest!==latestPair){
      latestPair=latest
      const button=$('Repeat')
      button.hidden=!latest
      text('Repeat',latest ? p.title+' · '+p.count+'회 비교' : '')
      button.title=latest ? label(p.cue)+' · '+(p.change||'지난번과 이번 두 장면 보기') : ''
    }
    return pairs
  }
  on('Repeat',()=>{if(latestPair)openProof(latestPair)})
  let wrapKey='',wrapOpen=false
  function remember(options) {
    if(!options.playing || options.endLabel || bare || doc.hidden || level==='off')return
    const cue=active ? view?.cue : !deskOpen && detail
    if(!cue || cue.wait || cue.passive || cue.inconclusive || (active && (logOpen || whyOpen)))return
    const tones=active ? [view.tone] : lineOptions(cue).slice(0,1)
    for(const tone of tones){
      if(!cue[tone])continue
      notes.record(cue,tone,current.t)
      comparisons.record(cue,current.t)
      const previous=memories.get(tone)
      if(previous && (priority(previous)>priority(cue) || previous===cue))continue
      memories.set(tone,cue)
    }
  }
  function recallMoment(cue,review=false) {
    if(!source || source.t<cue.at)return
    if(!review && seek && source.options.seekable!==false) {
      seek(cue.reply?.at ?? cue.start ?? cue.at)
    } else if(active){
      toggleDetails(false,true,{cue,archive:true})
      $('ProofClose').focus({preventScroll:true})
      paint()
    } else {
      detail=cue
      toggleDetails(true,true)
      paint()
      $('DeskFollow').focus()
    }
  }
  function wrapUp(options) {
    const node=$('Wrapup')
    // Open a mid-game recap in place. A look back at an earlier play must
    // not move a viewer away from a possible restart.
    const review=!options.endLabel && current?.reviewPeriod
    const heading=review ? review+' 돌아보기' : !options.playing && options.endLabel
    const end=heading && !bare && level!=='off' && memories.size
    node.hidden=!end || (active && (logOpen || whyOpen))
    hud.classList.toggle('sv-finished',active && !node.hidden)
    const key=end ? [active,heading,options.seekable,memories.size].join('|') : ''
    if(wrapKey===key)return
    wrapKey=key
    const list=$('WrapList')
    list.replaceChildren()
    if(!end)return
    wrapOpen=!active
    text('WrapTitle',heading+' · 내가 본 해설')
    $('WrapStart').hidden=!!review || !seek || !Number.isFinite(options.startTime) || options.seekable===false
    $('WrapToggle').hidden=!active
    showSummary()
    for(const tone of Object.keys(voice)){
      const cue=memories.get(tone)
      if(!cue)continue
      const item=put('button','','sv-wrap-item')
      item.type='button'
      item.dataset.tone=tone
      const body=put('span','')
      body.append(put('b', [instant(cue.at),label(cue),cue.phase].filter(Boolean).join(' · ')),
        put('span',cue[tone]))
      const jump=!review && seek && options.seekable!==false
      item.title=jump?'장면 시작으로 이동':'판독 근거 보기'
      item.append(put('strong',toneLabel(cue,tone)), body, put('small',jump?'다시 보기':'근거'))
      item.addEventListener('click',()=>recallMoment(cue,review))
      list.append(item)
    }
  }
  function showSummary(){
    $('WrapToggle').setAttribute('aria-expanded',String(wrapOpen))
    $('WrapList').hidden=!wrapOpen
    text('WrapToggle',wrapOpen?'접기':'복기하기')
  }
  on('WrapToggle',()=>{wrapOpen=!wrapOpen;showSummary()})
  on('WrapStart',()=>{
    if(Number.isFinite(source?.options.startTime) && source.options.seekable!==false)seek?.(source.options.startTime)
  })
  function clear(newSource = false) {
    mini.resetPark()
    stopReplay()
    tactics.clear(newSource)
    clearConversation()
    audio.resetEvidence()
    kits.close()
    notes.clear()
    comparisons.clear()
    choices.clear()
    memories.clear()
    overlayCue = null
    lastMap = null
    sceneView.reset()
    radar(null, false)
    wrapKey = ''
    $('WrapList').replaceChildren()
    placement.resetDock()
    recent = []
    view = dropped = null
    resting = false
    logOpen = false
    entries=null
    $('History').setAttribute('aria-expanded','false')
    advance=commentaryClock()
    pulse = detail = liveDetail = spacing = context = held = pointed = null
    toggleDetails(true,false)
    lastTime = -Infinity
    current = null
    toggleDetails(false, false)
  }
  function reset(newSource = false) {
    placement.close()
    closeSettings()
    suspended=null
    quietUntil=null
    clear(newSource)
    source = null
    if (newSource) {
      enableFreeze(false)
      resetDetection()
      magnify=true
      focus = ''
      teamKey = null
    }
    $('Enter').disabled = true
    if (expandButton) expandButton.hidden = true
    paint()
  }
  function showHistory(open) {
    if(open)placement.close()
    if(open && whyOpen)toggleDetails(false,false)
    entries=open ? recent : null
    logOpen = open
    displayChoice(source?.options||{})
    $('History').setAttribute('aria-expanded',String(open))
    history()
    if (sport !== 'soccer' && active) updateMap()
    if (logOpen) $('Log').querySelector('button[data-repeat],.sv-last-heard,button[data-note],.sv-history-row button,summary')?.focus({preventScroll:true})
    dock()
  }
  on('History', () => showHistory(!logOpen))
  function history() {
    const blocked = current?.wait && !current.soft
    const recordable = !blocked && !bare && level !== 'off'
    const pairs=showComparisons(recordable)
    const enabled = (!!recent.length || notes.available || !!pairs.length) && recordable
    const canJump = !!seek && source?.options.seekable !== false
    const log = $('Log')
    $('History').hidden = !enabled
    if (!enabled) {
      logOpen = false
      entries=null
      $('History').setAttribute('aria-expanded','false')
    }
    log.hidden = !enabled || !active || !logOpen
    // Keep buttons stable while the viewer chooses a play. A newly detected
    // highlight must not slide a different target under the pointer.
    const list = !log.hidden && entries || recent
    const key = [canJump,log.hidden,...list.map(r => r.shown + r.identity),...pairs.map(p=>'r'+p.at)].join(';')
    const showNotes = () => notes.place(!recordable ? null : !active ? desk : log.hidden ? null : log,
       !list.length && active, active ? null : $('DeskScene'))
    if (recentKey === key) return showNotes()
    recentKey = key
    const node = $('Recent')
    node.hidden = !recent.length || level === 'off'
    node.replaceChildren()
    log.replaceChildren()
    if(!log.hidden && pairs.length)log.append(put('strong','다시 나온 전술'),...pairs.map(p=>compareButton(p,true)))
    if (node.hidden) return showNotes()
    node.append(put('span', '최근 주요 장면'))
    function marker(entry, full) {
      const {cue}=entry
      const name = [instant(cue.at),full ? label(cue) : '',cue.phase].filter(Boolean).join('  ')
      const item = put('button', name)
      if (canJump) {
        item.type = 'button'
        item.title = [label(cue), cue.good || cue.caution || cue.next].filter(Boolean).join(' · ')
        item.addEventListener('click', () => {
          showHistory(false)
          seek(cue.at)
        })
      } else {
        item.type = 'button'
        item.title = '이때의 장면 근거 보기'
        item.addEventListener('click',()=>openProof(entry))
      }
      return item
    }
    for (const entry of list.slice(0,3)) node.append(marker(entry,false))
    if (!log.hidden) {
      // If a cut interrupted the sentence, keep it within reach above
      // the highlights. With no highlights the notes already open first.
      const missed=!view && notes.lastLine(source.t)
      if(missed)log.append(missed)
      log.append(put('strong',canJump ? '확인된 시각으로 이동' : '중계를 보며 복기하기'))
      for (const entry of list) {
        const row=put('div','','sv-history-row')
        row.append(marker(entry,true))
        if (canJump && (entry.cue.board || entry.cue.leadIn || entry.cue.tracked || entry.cue.reply)) {
          const again=put('button','복기')
          again.type='button'
          again.setAttribute('aria-label',instant(entry.cue.at)+' '+entry.cue.phase+' 복기')
          again.addEventListener('click',()=>openProof(entry))
          row.append(again)
        }
        log.append(row)
      }
    }
    showNotes()
  }
  let drawn, detailed, flowSeekable, flowShown
  function insightRow(c,k) {
    const row = put('div', '', 'sv-line')
    row.dataset.tone = k
    row.append(put('span', toneLabel(c,k)), put('p', c[k]))
    return row
  }
  function displayDirection(id,cue,side,withClub=false) {
    const info=cue?.direction
    const club=info && cue.sides?.find(s=>s.id===side)
    const node=$(id)
    const valid=club && (side==='H'||side==='A') && (info.home===1 || info.home===-1)
    const key=valid?[side,club.name,info.home,info.source,info.detail].join('|'):''
    if(node.dataset.key===key)return
    node.dataset.key=key
    node.hidden=!valid
    node.title=valid ? info.detail : ''
    node.removeAttribute('aria-label')
    node.replaceChildren()
    if(!valid)return
    if(withClub)node.append(put('span',club.name))
    const arrow=(side==='H'?1:-1)*info.home>0?'→':'←'
    node.append(put('b','공격 '+arrow),put('small',info.source))
    node.setAttribute('aria-label',info.detail)
  }
  function playLines(c) {
    const story = c?.playStory
    const sequence = story?.attempt || story?.result
    const lines = sequence
      ? story
      : story && !c.reply
        ? { ...c, good: c.good || story.good, caution: c.caution || story.caution }
        : c
    const lead = sequence || story?.shape ? story.lead : ''
    const useful = Object.keys(voice).filter((k) => lines?.[k] && lines[k] !== lead)
    const rows = useful.map((k) => {
      const row = insightRow(lines, k)
      if ((sequence || story?.shape || (story && !c.caution)) && k === 'caution')
        row.firstChild.textContent = '주의할 점'
      if (story?.shape && k === 'good') row.firstChild.textContent = '이점'
      return row
    })
    if (sequence && story.opposition) {
      const other = insightRow({ next: story.opposition }, 'next')
      other.firstChild.textContent = '수비 과제'
      rows.push(other)
    }
    return rows
  }
  function steps(id, story) {
    const host = $(id)
    const items = story?.steps || []
    host.hidden = items.length < 2
    host.replaceChildren(...(host.hidden ? [] : items.map((s) => put('span', s))))
  }

  // The spoken line sits in the row it answers. The other row is filled from
  // the same moment, so both questions have an answer in one glance.
  function placeRows(c,tone,angle) {
    const read=c && tacticRead({...c,wait:null},sport)
    const asking=!!c && toneKind(c,tone)==='next'
    const spoken=$('Comment').parentElement
    const row=asking ? $('NextLine').parentElement : $('SpeechNow')
    if(spoken.parentElement!==row)row.insertBefore(spoken,asking ? $('NextLine') : $('Angle'))
    const shown=[c?.[tone],angle].join(' ')
    const now=asking ? unsaid(read?.now,shown) : ''
    const next=asking || !c ? '' :
      [!c.playStory?.result && c.next,read?.next].map(line=>unsaid(line,shown)).find(Boolean) || ''
    text('NowLine',now)
    $('NowLine').hidden=!now
    text('NextLine',next)
    $('NextLine').hidden=!next
    $('SpeechNext').hidden=!asking && !next
    $('Tone').hidden=asking
  }

  // Keep only rendered words, never a second set of actionable cues or player anchors.
  const pastLines = $('PastLines')
  const conversationCard = $('Conversation')
  let conversation = [], waiting = false, candidate
  function voiceOnTop() {
    return conversationCard.classList.contains('sv-captioned') && !hud.classList.contains('sv-more-commentary')
  }
  function clearConversation() {
    if (conversation.length) pastLines.replaceChildren()
    conversation = []
    waiting = false
    candidate = null
    conversationCard.classList.remove('sv-has-lines')
    $('Brief').classList.remove('sv-fallback')
  }
  function revises(last, words, key) {
    return last && words && (words === last.words ||
      (!/[.!?]$/.test(last.words) && words.startsWith(last.words)) ||
      (key && last.key === key && (last.words.startsWith(words) || phrase(words) === phrase(last.words))))
  }

  // The shape and possession readers can alternate on consecutive frames.
  // Confirm only their low-priority replacements in the default live view.
  // Keep a timestamp, never a queue or a set of stale player references.
  function briefReading(cue, opts) {
    const read = held?.read
    const last = conversation.at(-1)
    const story = held?.cue.playStory
    if (sport !== 'soccer' || !active || view || !last || !opts.playing ||
        opts.discontinuity || hud.classList.contains('sv-more-commentary') ||
        (cue.scene != null && cue.scene !== last.scene) || (cue.period != null && cue.period !== last.period) ||
        priority(cue) >= 2 || (held && priority(held.cue) >= 2) || story?.attempt || story?.result ||
        story?.threat || story?.motion) {
      candidate = null
      return read
    }
    // Count observations even while the other reader holds its previous
    // shape or rests. A held frame alone cannot confirm a new candidate.
    const observed = tacticRead(cue, sport)
    // The follow-up question may change while the same movement continues.
    const lead = observed?.now.split(/[.!?]/, 1)[0]
    if (!observed) candidate = null
    else if (candidate?.lead !== lead || candidate.side !== observed.side || candidate.title !== observed.title)
      candidate = { lead, side: observed.side, title: observed.title, since: cue.t }
    if (!read || revises(last, read.now.trim().replace(/\s+/g, ' '), held.cue.key)) return read
    // At six observations per second this takes three samples for a shape
    // and two for a play. Leave at least a second between ordinary changes.
    const confirm = priority(cue) === 0 ? .25 : .15
    if (!candidate || observed.now !== read.now || observed.side !== read.side ||
        cue.t - candidate.since < confirm || cue.t - last.shown < 1) return null
    return read
  }

  function chat(cue, opts) {
    conversationCard.hidden = !active || bare || level === 'off' || doc.hidden || !!suspended ||
      !!opts.endLabel || !!cue.obscured || !!cue.reviewPeriod || !current
    if (conversationCard.hidden || broadcastWait(cue.wait) || (courtSport(sport) && cue.wait && !cue.soft)) {
      clearConversation()
      return
    }

    const speech = !$('Speech').hidden
    const target = speech ? $('Comment') : $('BriefLine')
    const reading = !$('Brief').hidden && !$('BriefNowName').hidden
    // Only an identified cut ends the reading. Detector gaps can outlast
    // the commentary clock, and often carry no scene or period at all.
    let last = conversation.at(-1)
    if (last) {
      last.scene ??= cue.scene
      last.period ??= cue.period
      if ((cue.scene != null && last.scene !== cue.scene) || (cue.period != null && last.period !== cue.period)) {
        clearConversation()
        last = null
      }
    }
    // The clock can retire a spoken sentence and expose the generic
    // reading already available at that same instant. It isn't news.
    const fallback = reading && last?.fallback === target.textContent && last.event === signature(held.cue)
    $('Brief').classList.toggle('sv-fallback', !!fallback)
    const line = speech || (reading && !fallback) ? target.textContent.trim() : ''
    const words = line.replace(/\s+/g, ' ')
    const key = speech ? view.cue.key : held?.cue.key
    const correction = revises(last, words, key)
    const fresh = line && !correction
    if (fresh) audio.releaseGap()
    const captioned = voiceOnTop()
    if (line && last?.line !== line) {
      if (correction) conversation.pop()
      // Never backfill the reading history with lines covered by a voice caption.
      conversation = conversation.filter(item => !item.covered && item.words !== words).slice(-2)
      conversation.push({
        line, words, key, covered: captioned, scene: cue.scene ?? last?.scene, period: cue.period ?? last?.period,
        shown: correction ? last.shown : cue.t, event: speech && view.identity, fallback: speech && held?.read?.now
      })
    }
    if (conversation.length && !captioned) conversation.at(-1).covered = false
    if (!conversation.length || (!fresh && waiting === !line)) return
    waiting = !line
    conversationCard.classList.add('sv-has-lines')
    // A retained line has no live evidence or controls. Give it the same
    // typography and bottom edge as the live sentence it replaces.
    const previous = waiting ? conversation : conversation.slice(0, -1)
    pastLines.replaceChildren(...previous.map((item, index) =>
      put('p', item.line, waiting && index === previous.length - 1 ? 'sv-latest' : 'sv-prior')))
    if (fresh && !captioned && win.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) {
      pastLines.animate?.([{transform:'translateY(.45em)'}, {transform:'none'}], {duration:160, easing:'ease-out'})
      target.animate?.([{color:'#d7ffed'}, {color:'#fff'}], {duration:160})
    }
  }
  function narrate() {
    history()
    if (flowShown !== detail?.flow || flowSeekable !== source?.options.seekable) {
      flowShown=detail?.flow
      flowSeekable=source?.options.seekable
      displayFlow($('DeskFlow'),flowShown)
    }
    if (detail !== detailed) {
      detailed=detail
      const c=detail
      const story=c?.playStory
      const sequence=story?.attempt || story?.result
      steps('DeskSteps',story)
      const lead=sequence || story?.shape ? story.lead : ''
      text('DeskLead',lead)
      $('DeskLead').hidden=!lead
      text('DeskClub',c && label(c))
      displayDirection('DeskDirection',c,c?.side)
      text('DeskPhase',plainPhase(c?.phase))
      text('DeskTags',c?.tactics?.length ? c.plan : c && tags(c))
      expandDeskTactics=tacticsPanel($('DeskTactics'),c,true)
      text('DeskAt',c && (c.clock ? c.clock+' · 영상 ' : '') + stamp(c.at) + ' 기준')
      text('DeskSource',story?.previous?'직전 장면':c?.source)
      $('DeskSource').classList.toggle('sv-past-reading',!!story?.previous)
      displayDuel($('DeskDuel'),c)
      const facts=cleanList(c?.facts)
      text('DeskFirst',story?.motion ? '공이 지나간 통로' : story?.shape ? '선수 간격과 패스 길' :
        story ? facts.find(f=>!/추정|보정|기준점|추적 번호|오차|관측|화면에 잡힌/.test(f)) : facts[0])
      const list=facts.map(f=>put('li',f))
      if (c?.guide) list.unshift(put('li',c.guide,'sv-explain'))
      const pick=c?.viewerPick||choiceFor(c)
      if(pick)list.unshift(put('li',pick,'sv-note-choice'))
      $('DeskFacts').replaceChildren(...list)
      $('DeskWhy').hidden=!list.length && !c?.tactics?.length && !c?.opposing
      text('DeskCall',prompt(c))
      $('DeskCall').hidden=!c?.reply
      $('DeskLines').replaceChildren(...playLines(c))
      const stakes=$('DeskStakes')
      stakes.hidden=!c?.stakes
      stakes.replaceChildren(...(c?.stakes?[put('strong',c.stakes.label),put('span',c.stakes.detail)]:[]))
    }
    // A dropped sentence is hidden at once. Its text leaves with the clock's hold.
    if (drawn === view || (!view && dropped)) return
    drawn = view
    const c = view?.cue
    text('Club', c && label(c))
    text('Phase', plainPhase(c?.phase))
    text('Tags', c && tags(c))
    displayDuel($('Duel'),c,true)
    text('Tone', view && toneLabel(c,view.tone))
    text('Comment', c && c[view.tone])
    steps('SpeechSteps',c?.playStory)
    const angle=c && !c.reply && !c.delayed && secondLine(c.playStory,c[view.tone])
    text('Angle',angle || '')
    $('Angle').hidden=!angle
    placeRows(c,view?.tone,angle||'')
    text('Basis', c && [c.delayed && '방금', c.reply ? instant(c.reply.at)+' → '+instant(c.at) : stamp(c.at),placement.status ? c.state : settledState(c.state),
      placement.status && c.source,c.plan].filter(Boolean).join(' · '))
    const facts = cleanList(c?.facts)
    const others = Object.keys(voice).filter(k=>c?.[k] && k!==view.tone)
    $('Speech').dataset.tone = view?.tone || ''
    $('Why').setAttribute('aria-expanded',String(Boolean(whyOpen&&proof===view)))
    $('Why').hidden = !facts.length && !others.length && !c?.guide && !c?.board && !c?.tactics?.length && !c?.opposing
  }
  let pulseText,visualState,previousLane
  function showStatus(state,diamond) {
    const host=$('Pulse')
    if(pulseText===state && visualState===!!diamond)return
    pulseText=state
    visualState=!!diamond
    host.hidden=!state
    if(!diamond || !state) {
      host.removeAttribute('title')
      host.textContent=state
      return
    }
    const row=put('span','','sv-diamond-state')
    row.setAttribute('aria-hidden','true')
    row.append(put('b',diamond.inning))
    if (diamond.bases!=null) {
      const bases=put('span','','sv-diamond-bases')
      for(let i=1;i<=3;i++) {
        const base=put('i','')
        base.dataset.base=String(i)
        base.dataset.lit=diamond.bases & (1<<(i-1))?'yes':'no'
        bases.append(base)
      }
      row.append(bases)
    }
    if(diamond.counts) {
      for(const [i,label] of ['B','S','O'].entries()){
        const group=put('span',label)
        group.dataset.count=label
        for(let n=0;n<(i?2:3);n++){
          const light=put('i','')
          light.dataset.lit=n<diamond.counts[i]?'yes':'no'
          group.append(light)
        }
        row.append(group)
      }
    }
    host.replaceChildren(put('span',state,'sv-spoken-status'),row)
    host.title=state
  }
  const withStory = cue => !context ? cue : {...cue,readAt:stamp(context.frame.at),
    ...(context.lapsed ? {lapsed:true} : {playStory:context.story})}
  function paint() {
    const deskCapture=!active && source && capture?.()
    const health=shared.sync() || (deskCapture && !deskCapture.paused && !deskCapture.reviewing && deskCapture.health)
    const cue = watchPresentation(current || {}, !active || placement.status)
    const opts = source?.options || {}
    const waiting = level === 'off' ? '해설 꺼짐' :
      broadcastWait(cue.wait) || (!cue.wait && !undecided(cue) && level !== 'key' && cue.phase ?
        [label(cue),plainPhase(cue.phase)].filter(Boolean).join(' · ') : waitingLine)
    const reason = waiting === waitingLine && cue.wait ? cue.waitDetail || cue.wait : ''
    if (whyOpen && (bare || level==='off' || !current || (cue.wait&&!cue.soft && !(proof.archive&&(opts.endLabel||cue.reviewPeriod))) || (!proof.archive && proof.cue.scene!==cue.scene))) toggleDetails(false,false)
    narrate()
    displayChoice(opts)
    $('DeskScene').hidden = !detail
    $('DeskWait').hidden = !!detail
    text('DeskHeld',deskOpen && detail ? '장면 고정 · '+instant(detail.at) : '')
    const status=pulse?.phase || (placement.status ? cue.wait || cue.phase : cue.wait ? broadcastWait(cue.wait) : undecided(cue) ? '' : cue.phase)
    text('DeskNow',deskOpen ? ['지금',stamp(cue.t),status].filter(Boolean).join(' · ') : '')
    text('DeskIdle', detail ? '' : waiting)
    text('DeskReason', detail ? '' : reason)
    $('DeskReason').hidden = !reason || !placement.status
    const sides = cue.sides || []
    updateTeams(sides,kits.sync(!bare&&opts.kits,sides))
    const liveFeed=health ? [health.source,health.label].filter(Boolean).join(' · ') : opts.live && opts.source
    $('DeskFeed').title=health?.detail || ''
    text('DeskFeed',liveFeed || '')
    $('DeskFeed').hidden=!liveFeed
    const interrupted = (!context || context.lapsed) && (placement.status || broadcastWait(cue.wait)) && cue.wait &&
      (!cue.soft || (!pulse && !cue.situation))
    text('Status', interrupted ? cue.wait : opts.source || (opts.live ? '실시간' : '다시보기'))
    const nowLabel = pulse && pulse.phase && (!view || view.cue.phase !== pulse.phase || view.cue.side !== pulse.side)
    const showPulse = nowLabel && level !== 'off' && (level !== 'key' || priority(pulse) >= 2)
    const flow = visibleFlow(cue,pulse,level)
    const trend = flow?.matches?.length ? `${flow.title} ${flow.matches.filter(Boolean).length}/${flow.matches.length}` : ''
    const statusStory = context?.lapsed || resting ? null : context?.live || context?.story
    const state = statusStory ? [statusStory.previous?'직전':'지금',label({...cue,side:statusStory.side}),statusStory.title].filter(Boolean).join(' · ') :
      cue.situation || (showPulse || trend ?
      [showPulse ? '지금':'최근',showPulse ? label(pulse) : flow?.scope || label(pulse),showPulse && plainPhase(pulse.phase),trend,trend && flow?.space?.short].filter(Boolean).join(' · ') : '')
    showStatus(state,cue.diamondState)
    hud.classList.toggle('sv-show-status', !!placement.status)
    updateNow()
    const time=stamp(cue.t)
    const clock=$('Clock')
    const description=cue.clock?'중계 시계 '+cue.clock+' · 영상 '+time:'영상 '+time
    if(clock.title!==description) {
      clock.title=description
      clock.setAttribute('aria-label',description)
      clock.dataset.source=cue.clock?'match':'video'
    }
    text('Clock',cue.clock || time)
    text('Score', Array.isArray(cue.score) ? cue.score.join(' : ') : cue.score || (sides.length > 1 ? 'vs' : ''))
    wrapUp(opts)
    $('Speech').hidden = !view || bare || (active && !$('Wrapup').hidden)
    const reading = briefReading(cue, opts)
    if (!reading && $('BriefLine').getAttribute('aria-live') !== 'off')
      $('BriefLine').setAttribute('aria-live', 'off')
    const hideBrief = courtSport(sport) && !placement.status && !cue.reviewBreak &&
      !opts.endLabel && (current?.board?.screen || (cue.wait && !cue.soft && !cue.courtMapped))
    liveBrief(
      $,
      text,
      active && !bare && level !== 'off' && !view && !hideBrief && $('Wrapup').hidden,
      withStory(cue),
      sport,
      level,
      opts.endLabel,
      { read: reading || null, status: placement.status }
    )
    const idleBrief = !$('Brief').hidden && $('BriefNowName').hidden
    $('Brief').classList.toggle('sv-idle', idleBrief)
    if (idleBrief && hud.classList.contains('sv-more-commentary') && broadcastWait(cue.wait))
      text('BriefTitle', cue.wait)
    conversationCard.classList.toggle('sv-has-status', idleBrief &&
      (!!$('BriefTitle').textContent || (placement.status && !$('BriefDetail').hidden)))
    chat(cue, opts)
    if (previousLane !== view) previousLane = null
    if (view && !view.cue.delayed && !view.cue.reply && !ongoingLane(view.cue, cue)) previousLane = view
    const previous = !!(view && !view.cue.delayed && ((cue.wait && cue.soft) || previousLane))
    $('Speech').classList.toggle('sv-previous', previous)
    $('Past').hidden = !previous
    const live = conversationCard.hidden || voiceOnTop() ? 'off' : 'polite'
    for (const id of ['Comment', 'BriefLine']) {
      const mode = id === 'BriefLine' && (!reading || $('BriefNowName').hidden || $('Brief').classList.contains('sv-fallback')) ? 'off' : live
      if ($(id).getAttribute('aria-live') !== mode) $(id).setAttribute('aria-live',mode)
    }
    const canJump = c => seek && Number.isFinite(c?.start) && c.start<source?.t && opts.seekable!==false
    $('Again').hidden = !canJump(view?.cue)
    $('DeskAgain').hidden = !canJump(detail)
    $('Return').hidden = bare || !follow || !opts.canReturn
    const idle=fadeTools && opts.playing && !whyOpen && !logOpen && !kits.visible && !settingsOpen() && !placement.open && win.performance.now()-lastIntent>=4200
    hud.classList.toggle('sv-quiet-tools', Boolean(idle))
    point(cue, reading)
    updateMap()
    dock()
  }
  // Read who the words on screen are about from the picture they belong to. The
  // row about where to look next comes first in both kinds of card.
  function point(cue, reading) {
    if (conversationCard.hidden || voiceOnTop()) { pointed = null; return }
    const words=(...ids)=>ids.filter(id=>!$(id).hidden).map(id=>$(id).textContent)
    let from,lines
    if(active && !bare && !$('Speech').hidden && !view.cue.delayed && !view.archive) {
      from=view.cue
      lines=words('NextLine','Comment',...(hud.classList.contains('sv-more-commentary') ? ['Angle'] : []),'NowLine')
    } else if(active && !$('Brief').hidden && reading && !$('Brief').classList.contains('sv-fallback')) {
      from=held.read.timed && context ? context.frame : held.cue
      lines=words('BriefAngle','BriefLine')
    }
    const story=from && from!==view?.cue && held.read.timed && context?.story
    const named=from && pointedPlayer(lines,story ? {...from,playStory:story} : from,sport)
    pointed=followPointed(named,from,cue,pointed)
  }
  // Drive both cameras from one received interval. Only the mini pitch
  // is redrawn between source ticks, never commentary or the media clock.
  function showReplay(replay, time, playing, reduced) {
    const {clip,t,paused} = replay
    const runTime = (replay.duration ?? 4) - .6
    const previous = replayTick
    if (previous?.replay !== replay) {
      mini.resetPark()
      stopReplay()
      lastMap = null
      sceneView.reset()
      radar(null,false)
      $('Map').classList.remove('sv-current-map','sv-image-view','sv-recent-map','sv-cue-map')
      displayDirection('MapDirection',null)
      $('Canvas').setAttribute('aria-label','앞선 작전 · '+instant(clip.play.at))
    }
    const mode = mini.slowView(!!replay.slow)
    const same = previous?.replay === replay && previous.mode === mode && previous.reduced === reduced
    // The interpolation clock may still owe part of the last interval.
    // Freeze the actual paint and its lens, even across a paused view switch.
    const frozen = !playing && !paused && previous?.replay === replay
    if (frozen) {
      replayClock.reset()
      if (same) return
    }
    const moving = (playing || frozen) && !paused && !reduced && (sport === 'soccer' || !!clip.rows)
    if (same && previous.moving === moving && (previous.time === time || previous.reviewCamera?.settled)) return
    const delta = same && moving && previous.moving ? time-previous.time : 0
    // Each uninterrupted replay view owns its lens. No camera state can
    // cross a view change, a restart or the return to the source picture.
    const court = sport === 'basketball' || sport === 'tennis'
    const reviewCamera = court && moving && (same && previous.moving ? previous.reviewCamera : {})
    replayTick = {replay,time,mode,moving,reduced,reviewCamera}
    replayClock.present(time, delta, fraction => {
      if (reviewCamera?.settled) return
      replayTick.painted = frozen ? previous.painted : time - delta*(1-fraction)
      const elapsed = replayTick.painted - t
      // Fit the tail into the existing review slot, never speed up a long
      // route or change the media clock. Short actions hold their last frame.
      const span = replay.slow ? clip.rows.at(-1).t-clip.rows[0].t : 0
      const position = span ? (Math.max(0,span-runTime/2)+elapsed/2)/span : elapsed/runTime
      const progress = reduced || paused ? 1 : Math.min(1,Math.max(0,position))
      const {still,drawTactics} = reduced || paused
        ? {still:clip.still, drawTactics:tacticInk(clip.play,1,undefined,sport !== 'soccer')}
        : replayFrame(clip,progress)
      const caption = mode !== 'flat' && miniature && sceneView.show(mode, {
        t:still.t, cue:still, playing:moving, smooth:moving && !!clip.rows, focus, reviewCamera,
        review:sport === 'baseball' ? replay : undefined, reduced,
        drawTactics:sport === 'baseball' ? parkInk(drawTactics,still.board) : drawTactics, replay:true
      })
      if (reviewCamera && progress===1) {
        reviewCamera.settled = true
        replayClock.reset()
      }
      mini.display(true,true,'',caption ? mode : '')
      const area = replay.area ?? still.tacticArea
      if (!caption) drawWatchMap($('Canvas'),{...still,drawTactics},{area})
      const zoom = area?.scale && (!caption || replay.slow)
      mapCaption(zoom ? '위치 추정 · '+(caption ? '2D로 확대' : area.scale+'배 확대') : '앞선 위치 추정')
    })
  }
  function updateMap() {
    renderMap()
    tactics.finishFrame()
  }
  function renderMap() {
    const cue = watchPresentation(current || {}, placement.status)
    const playing = Boolean(source?.options.playing && !source.options.endLabel && !doc.hidden && !suspended)
    const enabled = active && showMap && !bare
    const fieldOnly = sport === 'soccer' && !placement.status
    const soccerField = source?.options.soccerField
    const teamCheck = cue.soft && cue.wait === '팀 구분 확인 중'
    const court = courtSport(sport)
    // A mapped frame can still show a player when the commentator cannot
    // identify the team. Let the camera verify that frame without a 2D board.
    const mappedScene = court && cue.courtMapped && !cue.board && mini.camera !== 'flat'
    const hasCourt = !cue.obscured && !cue.gapped &&
      (mappedScene || (cue.board && (!cue.wait || cue.soft || cue.board.screen)))
    const canHold = cue.soft && !current?.board && !lastMap?.board?.screen
    const visible = enabled && (!court || !current || hasCourt || canHold || cue.reviewBreak) && (!fieldOnly || (
      soccerField !== false && !cue.board?.screen && !cue.obscured && !cue.gapped &&
      (soccerField === true || !!cue.board || teamCheck || cue.leadIn)
    ))
    // When explaining raw image positions, the annotated frame stays
    // labelled with its own time. Never attach these marks to a later picture.
    const anchor =
      visible &&
      mini.camera === 'flat' &&
      locating &&
      !suspended &&
      !logOpen &&
      !$('Speech').hidden &&
      !view?.cue.delayed &&
      !view?.archive &&
      view?.cue.board?.screen &&
      cue.board?.screen &&
      view.cue.board.pins?.length &&
      view.cue.scene === cue.scene &&
      view.cue.period === cue.period &&
      view.cue.board.time <= cue.t &&
      cue.t - view.cue.board.time <= 5 &&
      markable(cue)
        ? view.cue
        : null
    // Team counts can fail for one detector sample on a calibrated pitch.
    // Age the last real observation, never the last animation or held draw.
    const field = lastMap?.board
    const observedAt = field?.time ?? lastMap?.t
    const teamWait = mini.automatic && cue.sport === 'soccer' && teamCheck
    const hold =
      visible &&
      playing &&
      cue.soft && (!fieldOnly || teamCheck) &&
      !cue.gapped && !lastMap?.gapped && cue.revision === lastMap?.revision &&
      !cue.leadIn && !cue.delayed && !lastMap?.obscured && !lastMap?.leadIn && !lastMap?.delayed &&
      !cue.obscured &&
      !cue.board &&
      lastMap?.board.players?.length &&
      cue.scene === lastMap.scene &&
      cue.period === lastMap.period &&
      cue.t >= lastMap.t &&
      (teamWait
        ? cue.scene != null &&
          !field.screen && !field.relative && !field.fromProjection &&
          field.size[0] === 105 && field.size[1] === 68 &&
          field.time <= cue.t && source.t >= cue.t && source.t - field.time <= .34 &&
          field.players.some(p => !p.estimated && !p.outside)
        : source.t >= observedAt && source.t - observedAt <= .26)
    const keepPitch = hold && teamWait
    const map = $('Map')
    // A mini camera reads the same media clock, independently of the speech
    // queue. A pitch or a run can be visible before a call is confirmed.
    const mode = mini.camera
    const samples = playing && source?.options.miniSamples
    const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // A confirmed break can offer a previous play on its own measured pitch.
    // Keep its controls in settings even while the current picture is hidden.
    const canReview = visible || (enabled && cue.reviewBreak)
    const {replay,drawTactics,prior} = tactics.present(cue,
      canReview && source && !suspended && !anchor && !hold && !doc.hidden && !source.options.endLabel &&
      !logOpen && !whyOpen && level !== 'off' && cue.t <= source.t, playing, reduced || source?.options.smooth === false,
      !source?.options.live && source?.options.seekable !== false)
    if (replay) return showReplay(replay,cue.t,playing,reduced || !!replay.reduced)
    stopReplay()
    let parkSample
    // Only a tracked play can start the brief wait. Commentary may change
    // while the position feed is empty, but an explicit break always wins.
    const ordinaryPlay = sport === 'baseball' && mode !== 'flat' && playing && !reduced &&
      !source.options.live && source.options.seekable !== false && source.options.smooth !== false &&
      !prior && !logOpen && !whyOpen && cue.scene != null && !cue.wait && !cue.obscured &&
      !cue.preview && !cue.approximate && cue.verdict !== 'reject' &&
      (cue.known == null || cue.known <= cue.t) &&
      !cue.gapped && !cue.delayed && !cue.leadIn && !cue.reviewBreak && !cue.reviewPeriod &&
      !cue.currentPitch && !cue.priorPlay && !['pitch', 'swing'].includes(cue.playEvidence?.kind)
    let sceneCaption =
      visible &&
      !suspended &&
      (!court || (hasCourt && (!cue.board?.screen || mode === 'follow'))) &&
      !anchor &&
      !keepPitch &&
      miniature &&
      source &&
      (mode !== 'flat' || !cue.board || sport === 'baseball') &&
      sceneView.show(mode, {
        t: source.t,
        samples,
        cue,
        onParkSample: ordinaryPlay ? sample => { parkSample = sample } : undefined,
        drawTactics:drawTactics?.park || drawTactics,
        playing,
        focus,
        reduced: reduced || source.options.smooth === false,
        smooth: playing && source.options.smooth !== false && !reduced
      }, source.options.courtFrame)
    // Avoid a brief change of field scale for a one-sample delivery.
    if (sport === 'baseball' && mode === 'flat' && drawTactics && sceneCaption && !playing) sceneCaption = null
    if (sceneCaption && drawTactics?.park) drawTactics.presented?.()
    if (!sceneCaption) sceneView.reset()
    // An explicit empty frame from the baseball player supersedes a
    // commentary board which can still belong to the preceding shot.
    const emptyFrame = sport === 'baseball' && miniature && sceneCaption === false
    if (emptyFrame && cue.board) tactics.clear()
    const shownBoard = emptyFrame || (fieldOnly && !visible) ? null : hold ? lastMap.board : cue.board
    const cropped = !sceneCaption && mode === 'follow' && !!shownBoard?.screen
    const fallback = !sceneCaption && !cropped && mode !== 'flat'
    const showing = !!(sceneCaption || shownBoard)
    mini.display(visible && (!(fieldOnly || mappedScene) || showing), showing, cue.wait, sceneCaption ? mode : '', cropped, placement.status,
      (emptyFrame || cue.tracked?.length) && parkSample)
    if (prior && !$('MiniWait').hidden) {
      const training = (sport === 'basketball' || sport === 'tennis') && cue.wait === '훈련 휴식' && cue.reviewBreak?.startsWith('rest/')
      text('MiniState', (training ? cue.wait + ' · ' : '') + '앞선 작전 · ' + instant(prior.at) + ' · ' + prior.title)
    }
    const reviewingGoal = !!(sceneCaption && cue.leadIn)
    map.classList.toggle('sv-current-map', reviewingGoal)
    map.classList.toggle('sv-image-view', cropped || fallback || keepPitch)
    map.classList.toggle('sv-recent-map', !sceneCaption && hold && !keepPitch)
    map.classList.toggle('sv-cue-map', !!anchor)
    const title = keepPitch ? '직전 선수 위치' : anchor
      ? '해설 시점 · ' + instant(anchor.board.time)
      : cropped
        ? '화면 기준 근접'
        : fallback
          ? sport === 'baseball' ? (shownBoard?.relative ? '상대 위치 추정 · 2D' : '야구장 · 2D') : '좌표 확인 중 · 2D'
          : liveMapTitle
    if ($('Canvas').getAttribute('aria-label') !== title) $('Canvas').setAttribute('aria-label', title)
    displayDirection('MapDirection', !map.hidden && !hold ? cue : null, focus || 'H', true)
    if (sceneCaption) {
      // Keep the original field available for a short drop during a view
      // switch. Neither the perspective frame nor its display time is evidence.
      lastMap = cue.board && sport !== 'baseball' ? cue : null
      radar(null, false)
      mapCaption(reviewingGoal ? '현재 영상 · ' + stamp(source.t) : sceneCaption)
      return
    }
    if (map.hidden) {
      mapCaption('')
      lastMap = null
      radar(null, false)
      return
    }
    if (anchor) {
      radar(anchor,false,true)
      lastMap=anchor
      mapCaption(title)
      return
    }
    if (hold) {
      const { players, size, screen, diamond, foul } = field
      const still = keepPitch
        ? {size: field.size, players: field.players.filter(p => !p.estimated && !p.outside)}
        : {players, size, screen, diamond, foul}
      radar({ ...lastMap, board: still }, false, false, true)
      mapCaption(fallback ? '직전 위치 · 2D' : '직전 선수 위치')
    } else {
      const board = playing && source?.options.liveMap?.(cue)
      lastMap = board?.observedBoard ? { ...cue, board: board.observedBoard } : cue
      const smooth = playing && source?.options.smooth !== false && (!board || !!board.observedBoard)
      const diagram = drawTactics && sport !== 'soccer'
      const shown = diagram ? {...(board || cue.board),option:null,rally:null,sight:null} : board || cue.board
      const display = board || drawTactics ? { ...cue, board:shown, drawTactics } : cue
      if (diagram) display.courtSample = source.options.courtSample
      radar(display, smooth, false, false, samples, focus)
      mapCaption(
        cropped || fallback
          ? title
          : board?.players?.some((p) => p.outside)
            ? '빈 원 · 화면 밖 이동 추정'
            : board?.aerial
              ? '점선 · 공 비행 추정'
              : diagram ? '관측 경로 · 2D' : cue.mapLabel || (cue.board.option ? '점선 · 제안 경로' : board ? '점선 · 추정 위치' : '관측 위치')
      )
    }
  }
  function sample() {
    if (!source) return
    const { t, read, options } = source
    const input=capture?.()
    if(suspended && (!input || input.token!==suspended.token || t>suspended.t))suspended=null
    if(input?.paused && !input.reviewing)suspended={token:input.token,t}
    // Resuming the capture is not a new observation. A replay selected
    // explicitly during that pause still has its own measurable instant.
    const cue = suspended && !input.reviewing ?
      {t,sport,wait:input.paused?'분석 일시정지':'분석 재개 중'} : read(t, focus)
    if(current && current.revision!==cue.revision)clear()
    if (current?.matchToken !== cue.matchToken) {
      mini.resetPark()
      tactics.clear()
    }
    if(current?.reviewPeriod && !cue.reviewPeriod){
      if(deskOpen)toggleDetails(true,false)
      if(whyOpen)toggleDetails(false,false)
    }
    current = cue
    audio.update(t, cue, options)
    // Keep the score, map and highlights current even where the live line
    // is covered. A question the viewer could not read gets no answer.
    const width=active && (whyOpen || logOpen) ? hud.clientWidth : 0
    const readable=!bare && !doc.hidden && (active ? !(width>0 && width<=740) : !deskOpen)
    if(quietUntil!=null && t>=quietUntil)quietUntil=null
    const next=advance(cue,Boolean(options.playing),quietUntil==null?level:'off',readable,source.pausedHere)
    // The clock spaces the sentences and may still be holding one. The viewer
    // sees it only while the play can be read. Two sentences stand on evidence
    // of their own: the confirmed answer to an earlier question, and the one
    // whose players the viewer has asked to keep marked on the picture.
    const lost=lacking(cue)
    const marked=locating && cue.soft && cue.wait==='경기장 기준점 부족' && cue.board?.screen && next.view?.cue.board?.screen
    if(!next.view)dropped=null
    else if(lost && !next.view.cue.reply && !marked)dropped=next.view
    view=next.view===dropped ? null : next.view
    const lastPick=choices.history()[0]
    choices.update(cue,next,readable && level==='all' && !options.endLabel)
    if(lastPick!==choices.history()[0])notes.newChoice()
    pulse=lost ? null : next.pulse
    const told=lost ? null : next.detail
    recent=next.recent
    // This optional view does not advance the clock or open a dialogue.
    context=options.endLabel ? null : readingFrame(cue,context,options.playing,level)
    held=options.endLabel ? null : steadyRead(withStory(cue),sport,held,options.playing)
    // While the card says it is waiting, the status line does not name a play.
    resting=!view && !!held && !held.read
    if(resting)pulse=null
    const quiet=context && !context.lapsed && (!told || told.passive)
    const layout=quiet ? shapeDetail(context) :
      level==='all' && !told && !options.endLabel && measuredLayout(cue)
    if(!layout || !options.playing || !spacing || spacing.scene!==cue.scene ||
       spacing.period!==cue.period || spacing.playStory!==layout.playStory || t-spacing.t>=1)spacing=layout||null
    liveDetail=quiet ? spacing : told || spacing
    if (deskOpen && !cue.reviewPeriod && (level==='off'||(cue.wait && !cue.soft)||
        (cue.period!=null && detail?.period!=null && cue.period!==detail.period)))toggleDetails(true,false)
    if (!deskOpen)detail=liveDetail
    remember(options)
    lastTime = t
    paint()
  }
  function update(t, read, options = {}) {
    if (!Number.isFinite(t)) return
    const jump = source && (t < source.t - 0.0001 || t - source.t > 1.5)
    if (jump || options.discontinuity) { quietUntil = null; clear() }
    const wasPlaying = source?.options.playing
    const court = options.courtFrame, prior = source?.options.courtFrame
    const cut = court && (court.status !== prior?.status || court.scene !== prior?.scene || court.attack !== prior?.attack)
    // Even at the same timestamp the reader can withdraw a recorded play.
    const checkReview = (sport !== 'soccer' && tactics.reviewing) ||
      source?.options.live !== options.live || source?.options.seekable !== options.seekable
    const renderingChanged=source?.options.pictureReady!==options.pictureReady ||
      source?.options.liveBall!==options.liveBall ||source?.options.smooth!==options.smooth ||
      cut ||
      source?.options.soccerField !== options.soccerField ||
      source?.options.soccerScene !== options.soccerScene ||
      (active && showMap && options.liveMap && source?.options.sampleAt!==options.sampleAt) ||
      Boolean(source?.options.ballLight)!==Boolean(options.ballLight)
    enableFreeze(!!options.pauseForChoice && options.seekable!==false && !options.live)
    const endChanged=source?.options.endLabel!==options.endLabel
    const pausedHere=options.pausedHere || (wasPlaying && !options.playing && t===source.t)
    source = { t, read, options, pausedHere }
    $('Enter').disabled = false
    if (expandButton && !active && expandButton.hidden) expandButton.hidden = false
    // A 25 fps source sampled at 10 Hz alternates 80 and 120 ms intervals.
    // Keep both, without running the analysis at the display refresh rate.
    if (
      !options.force && !checkReview &&
      (t === lastTime || (!current?.reviewBreak && !tactics.reviewing) ||
        (sport === 'soccer' && options.liveMap && Number.isFinite(options.sampleAt))) &&
      !endChanged &&
      !renderingChanged &&
      wasPlaying === options.playing &&
      t >= lastTime &&
      (t === lastTime || (options.playing && t - lastTime < 0.075))
    ) {
      if (active && finding) showBall()
      if (
        active &&
        showMap &&
        (options.liveMap || (t !== lastTime && miniature && (mini.camera !== 'flat' || sport === 'baseball')))
      )
        updateMap()
      return
    }
    sample()
  }
  return {
    get detectionRequested() { return detectionRequested },
    get active() { return active },
    get focus() { return focus },
    get reviewingMini() { return !!current?.reviewBreak || tactics.reviewing },
    resetMiniReview() {
      if (sport === 'soccer') return
      mini.resetPark()
      if (replayTick) mini.display(false,false)
      stopReplay()
      tactics.clear()
      lastTime = -Infinity
    },
    // The live ball tracker can advance between commentary samples.
    refreshMini() {
      if (active && showMap && !bare && !disposed) updateMap()
    },
    // An example opens just before a named play. Until then only the two
    // lines are up, so the first spoken comment is the play itself.
    leadIn(until) {
      if (!Number.isFinite(until) || !source || source.t >= until) return
      quietUntil = until
      clear()
      sample()
    },
    enter, leave, reset, update, showTools, dispose, audio
  }
}
