// A watch button only explains itself when something is missing. Unknown is
// not missing: before the first answer from the server nothing is blocked.
const wayBack = '앱을 실행한 터미널을 확인하고, 꺼져 있으면 python3 start.py 로 다시 여세요.'

export function watchBlock(sport, way, { asked, engines, browser }) {
  if (asked && !engines) return { reason: '앱 서버와 연결이 끊겼어요', fix: wayBack }
  if (way === 'live' && !canShare(browser))
    return {
      reason: '이 브라우저에서는 중계 창을 연결할 수 없어요',
      fix: 'Chrome이나 Edge에서 같은 주소를 여세요. 녹화 파일은 이 브라우저에서도 볼 수 있어요.'
    }
  if (engines?.[sport] && !engines[sport].ready)
    return {
      reason: '해설 준비 파일이 아직 없어요',
      fix: '프로젝트 폴더에서 python3 start.py --setup 을 한 번 실행한 뒤 다시 누르세요.'
    }
  return null
}

// The share step refuses without getDisplayMedia, so its absence is a reason
// here too. Only a page that cannot even say whether it is secure is unknown.
function canShare(browser) {
  const secure = browser?.isSecureContext
  const devices = browser?.navigator?.mediaDevices
  if (typeof devices?.getDisplayMedia === 'function') return secure !== false
  return secure === undefined && !devices
}
