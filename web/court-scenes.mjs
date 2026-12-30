// Descriptors remain small enough for the home screen. Coordinates are
// loaded once, on demand, with fresh editable copies for each viewer.
export const scenes = [
  { id:'closeout', sport:'basketball', name:'사이드라인의 틈', title:'그란카나리아 vs 바스코니아',
    at:6, duration:15, hint:'사이드라인 쪽 동료를 보세요. 공을 받을 때도 수비와 떨어져 있을까요?' },
  { id:'fastbreak', sport:'basketball', name:'속공의 다음 수', title:'바스코니아의 속공',
    at:6, duration:15, hint:'공이 수비보다 먼저 넘어왔어요. 골밑으로 갈까요, 바깥을 볼까요?' },
  { id:'roll', sport:'basketball', name:'픽앤롤', title:'스크린에서 골밑까지',
    at:6, duration:15, hint:'‘장면 처음’을 눌러 길을 막아 준 선수부터 따라가 보세요. 공을 가진 동료와 어디서 갈라질까요?' },
  { id:'carrypass', sport:'basketball', name:'이동 뒤 선택', title:'공을 몰고 전진한 뒤의 패스',
    at:6, duration:15, hint:'B3와 수비 사이를 보세요. 첫 제안과 실제 패스를 겹쳐 보면 공을 몰고 간 구간이 초록색으로 보입니다.' },
  { id:'openman', sport:'basketball', name:'달라진 빈자리', title:'수비가 붙기 전과 후',
    at:6, duration:15, hint:'점선 끝의 B1에게 줄까요? 받을 선수를 고르고 패스 전후의 수비 간격을 비교해 보세요.' },
  { id:'cross', sport:'tennis', name:'직선 다음은?', title:'직선 타구에 대한 응수',
    at:15.3, duration:21.4667, hint:'다음 타점이 직선일지 대각선일지 골라 보세요. 두 선수가 옆으로 몇 걸음씩 움직였나요?' },
  { id:'again', sport:'tennis', name:'복귀 거리', title:'베이스라인 복귀와 다음 수',
    at:8.9, duration:30, hint:'직선 다음에 또 직선일까요? 다음 공을 칠 때 상대의 복귀 위치를 비교해 보세요.' }
]

export function findScene(sport,id) {
  return scenes.find(s=>s.sport===sport && s.id===id)
}

export async function openScene(sport,id){
  const scene=findScene(sport,id)
  if(!scene)throw Error('이 종목에 없는 관전 장면입니다.')
  const data=(await import('./court-traces.json',{with:{type:'json'}})).default
  const trace=data.scenes[id]
  const basket=sport==='basketball',fps=basket?25:30
  const frames=JSON.parse(JSON.stringify(trace.frames))
  return {
    format:'sports-vision.court',version:1,sport,source:basket?'coordinates':'file',
    teams:basket?['그란카나리아','바스코니아']:['선수 A','선수 B'],
    config:{sport,match:'singles',view:'full',camera:'fixed',fps,
      mode:basket?'auto':'detail',attack:trace.attack??0,anchors:[],colors:[]},
    fps,frames,duration:scene.duration,edits:[],notes:[]
  }
}

export const recordings = {
  basketball: {
    sport:'basketball', id:'teamtrack', angle:'side', at:0, duration:30.03,
    title:'실외 코트 5 대 5', label:'농구 실경기',
    hint:'같은 장면을 위에서도 보세요. 카메라별로 선수를 따로 추적해 번호가 다를 수 있어요.',
    credit:'TeamTrack · Q4_side_480-510 · Anonymous · CC BY 4.0 · 크기 조정 및 무음 변환',
    source:'https://zenodo.org/records/8303931',
    license:'https://creativecommons.org/licenses/by/4.0/'
  },
  tennis: {
    sport:'tennis', id:'davis', at:0, duration:17,
    title:'데이비스컵 복식', label:'테니스 실경기',
    hint:'네트 앞 선수가 상대의 준비 동작에 맞춰 어디로 이동하는지 보세요. 재생 중 빈 원은 화면을 벗어났다가 돌아온 선수의 추정 위치입니다.',
    credit:'2018 Davis Cup · Uruguay vs Mexico 07 · NaBUru38 · CC BY-SA 4.0 · 구간 발췌 및 무음 변환 · 동일 조건 적용',
    source:'https://commons.wikimedia.org/wiki/File:2018_Davis_Cup_Americas_Zone_-_Uruguay_vs_Mexico_-_07.webm',
    license:'https://creativecommons.org/licenses/by-sa/4.0/'
  }
}

const overview={
  ...recordings.basketball,id:'overview',angle:'top',duration:29.9299,
  hint:'측면과 같은 공격 방향으로 맞췄어요. 카메라별로 선수를 따로 추적해 번호가 다를 수 있어요.',
  credit:'TeamTrack · Q4_top_480-510 · Anonymous · CC BY 4.0 · 시작 3프레임 정렬, 180° 회전, 크기 조정 및 무음 변환'
}

export function recordingFor(sport,angle){
  if(sport==='basketball')return angle==='top'?overview:recordings.basketball
  if(sport==='tennis')return recordings.tennis
  throw Error('영상 종목을 확인하세요.')
}
