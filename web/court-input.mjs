import { courtShapes, validateConfig, clock } from './court-schema.mjs'
import { alignOverlay, imageSize, relativePoint, shirtAt } from './court-capture.mjs'
import { renderGuide, renderOriginal } from './court-render.mjs'
import { clamp } from './court-math.mjs'
import { setupWords } from './watch-lines.mjs'
import { chooseRegion, fitVideo, regionPixels, shadeRegion, suggestRegion } from './court-region.mjs'

// Calibration uses original normalized image coordinates including rotated court views.
export function sourceControls({ doc, sport, reader, fail, tip, guard, start, back, save, onEnded, focus, voice }) {
  const win = doc.defaultView
  const $ = (id) => doc.getElementById(id)
  let points = [],
    colors = [],
    pick = null,
    fileName = '',
    duration = 0,
    loading = false,
    reuse = false,
    jobId = 0
  let selecting = false,
    dragging,
    ignoreClick = false,
    suggested = false
  const shape = courtShapes[sport]
  const basket = sport === 'basketball'
  const video = $('video')
  const overlay = $('overlay')
  const face = () => ($('frozen').hidden ? video : $('frozen'))
  const screen = () => reader.type === 'screen'
  const setup = () => !$('configure').hidden
  const twoD = () => $('screenOnly').checked
  const automatic = () => !twoD() && !points.length
  // Marking the court by hand belongs to the settings. While they are folded
  // away a tap on the preview must not start it.
  const marking = () => $('setupMore').open && !twoD() && points.length < 4
  const coord = (event) => relativePoint(overlay.getBoundingClientRect(), event.clientX, event.clientY)
  const values = () => ({
    sport,
    view: $('region').value,
    mode: $('mode').value,
    camera: points.length && !twoD() ? $('camera').value : 'follow',
    match: basket ? 'singles' : $('match').value,
    fps: +$('fps').value,
    attack: basket ? +$('attack').value : 0,
    anchors: twoD() ? [] : points.slice(),
    autoCourt: automatic(),
    colors: colors.slice()
  })
  const teams = () =>
    ['A', 'B'].map(
      (k) => $('name' + k).value.trim() || (basket ? '팀 ' : $('match').value === 'singles' ? '선수 ' : '조 ') + k
    )
  function ensure() {
    if (!reader.type) throw Error('경기 화면을 연결하세요.')
    if (selecting) throw Error('사용할 영상 영역을 드래그하거나 선택을 취소하세요.')
    if (!twoD() && points.length && points.length !== 4) throw Error('나머지 기준점을 찍거나 자동으로 전환하세요.')
    if (colors.length && (!colors[0] || !colors[1])) throw Error('양쪽 유니폼을 지정하거나 자동을 선택하세요.')
    if (!screen() && (!validRange() || loading)) throw Error('시작과 종료 시각을 확인하세요.')
    return validateConfig(values(), sport)
  }
  function validRange() {
    const a = $('startAt').valueAsNumber,
      b = $('stopAt').valueAsNumber
    return a >= 0 && b <= duration + 0.0001 && a < b
  }
  function adapt() {
    if (!reader.type) return
    const area = screen() && !selecting ? reader.region : null
    const [left, top, W, H] = regionPixels(video.videoWidth, video.videoHeight, area)
    const w = $('media').clientWidth,
      h = $('media').clientHeight
    if (!(W && H && w && h)) {
      if (screen()) video.style.visibility = 'hidden'
      return
    }
    const alignment = alignOverlay(w, h, W, H)
    const crop = area && [left / video.videoWidth, top / video.videoHeight, W / video.videoWidth, H / video.videoHeight]
    fitVideo(video, alignment, crop)
    video.style.visibility = screen() && setup() ? 'hidden' : ''
    const { x, y, width, height } = alignment
    const resolution = Math.min(2560, Math.max(960, Math.round(width * 2)))
    if (overlay.width !== resolution || overlay.height !== Math.round((resolution * H) / W)) {
      overlay.width = resolution
      overlay.height = Math.round((resolution * H) / W)
    }
    Object.assign(overlay.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' })
  }
  function draw(zoom) {
    renderOriginal(overlay, {
      dots: twoD() || selecting ? [] : points,
      zoom: selecting ? null : zoom,
      from: face()
    })
    if (selecting && reader.region && !dragging) shadeRegion(overlay, reader.region)
  }
  function paint() {
    if (!setup()) return
    $('emptyInput').hidden = !!reader.type
    $('sourceName').textContent = screen() ? '중계 창 · 정지한 미리보기' : fileName
    $('scrubSetup').hidden = reader.type !== 'file'
    $('freezeAgain').hidden = !screen()
    $('areaTools').hidden = !screen() || !reader.fullPreview
    $('clearArea').disabled = !reader.region && !selecting
    $('pickArea').textContent = selecting ? '선택 취소' : reader.region ? '영역 다시 선택' : '영상 영역 지정'
    $('pickArea').setAttribute('aria-pressed', String(selecting))
    overlay.style.touchAction = selecting ? 'none' : ''
    overlay.style.cursor = selecting || pick != null || marking() ? 'crosshair' : ''
    $('areaHint').textContent = selecting
      ? '영상 부분만 대각선으로 드래그하세요.'
      : reader.region
        ? (suggested ? '영상 영역을 자동으로 찾았습니다.' : '지정한 영역을 분석합니다.') +
          ' 미리보기를 확인하세요.'
        : '추천 영상이 함께 보이면 경기 부분만 선택하세요.'
    if (!basket && screen() && !selecting && reader.reference) {
      const [, , w, h] = video.videoWidth && video.videoHeight
        ? regionPixels(video.videoWidth, video.videoHeight, reader.region)
        : [0, 0, reader.reference.width, reader.reference.height]
      const [width, height] = imageSize(w, h, $('mode').value)
      if ($('setupMore').open) $('areaHint').textContent += ` 분석 영역 ${width} × ${height}.`
      if (height < 600)
        $('areaHint').textContent += ' 공이 작게 보이면 원본 영상을 크게 재생한 뒤 ‘장면 갱신’을 누르세요.'
    }
    const watching = $('watchAtStart').checked
    const words = setupWords(watching)
    $('setupTitle').textContent = words.title
    $('begin').textContent = words.start
    $('watchSetup').hidden = false
    $('backPoint').disabled = !points.length
    $('resetPoints').disabled = automatic()
    $('region').disabled = twoD()
    $('camera').disabled = twoD() || automatic()
    $('anchorStatus').textContent =
      automatic() && pick == null
        ? '코트 자동 탐색'
        : twoD()
          ? '화면 위치만 수집'
          : pick != null
            ? (pick ? 'B' : 'A') + '팀 상의 선택'
            : '기준점 ' + points.length + ' / 4'
    $('anchorHelp').textContent =
      automatic() && pick == null
        ? '바로 분석을 시작하세요. 선이 보이면 코트를 맞추고, 확대 장면에서는 화면 속 움직임을 보여 줍니다. 직접 보정하려면 영상에 네 점을 찍으세요.'
        : twoD()
          ? '선수와 공을 화면 위에서 추적합니다. 코트 거리와 전술 판정은 사용하지 않습니다.'
          : pick != null
            ? '반사광과 번호가 없는 옷 부분을 찍으세요.'
            : points.length === 4
              ? '기준점 지정 완료. 번호가 코트와 같은 순서인지 확인하세요.'
              : '안내 그림의 ' +
                (points.length + 1) +
                '번과 일치하는 선 교차점을 위 영상에서 누르세요. 카메라 각도에 따라 순서가 달라집니다.'
    let help = basket
      ? '첫 검증은 10~15표본/초를 권장합니다. 공격 방향은 안내 코트가 기준입니다.'
      : '빠른 타구는 25표본/초 이상으로 먼저 확인하세요. 단식은 한쪽 두 명을 서로 다른 팀으로 자동 분리하지 않습니다.'
    if (!reader.type)
      help = '기본은 영상만 분석합니다. 자막을 원하면 언어를 선택하고 브라우저에서 탭 오디오를 허용하세요.'
    else if (screen()) {
      help =
        $('mode').value === 'detail'
          ? '정밀 분석은 한 장을 처리하는 데 시간이 더 걸립니다. 실시간 움직임을 우선하면 ‘빠르게’를 선택하세요.'
          : '중계 중에는 처리 속도에 맞춰 현재 화면을 읽습니다. 초당 표본 수는 목표치입니다.'
      if (!basket) help += ' 전체창에서 ‘공 찾기’를 켤 수 있습니다. 점선 원은 두 관측 사이의 추정 위치입니다.'
      if (!twoD() && points.length) help += ' 화면이 바뀌었다면 장면을 갱신하세요.'
    } else if (validRange())
      help +=
        ' ' + clock($('stopAt').valueAsNumber - $('startAt').valueAsNumber) + ' 구간을 처음부터 순차 처리합니다.'
    let note = watching && reader.type === 'file' ? '영상을 먼저 읽은 뒤 처음부터 재생합니다.' : ''
    try {
      ensure()
      $('begin').disabled = false
    } catch (err) {
      $('begin').disabled = true
      if (reader.type && !loading) help = note = err.message
    }
    $('modeHelp').textContent = help
    $('beginNote').textContent = note
    $('beginNote').hidden = !note
    const shirts = doc.querySelectorAll('[data-shirt]')
    for (const a of shirts) {
      const k = +a.dataset.shirt
      a.disabled = !reader.type
      a.setAttribute('aria-pressed', String(k === pick))
      a.style.setProperty('--shirt', colors[k] || '#d8e1e4')
    }
    $('shirtNote').textContent = colors.length
      ? 'A ' + (colors[0] || '미지정') + ' · B ' + (colors[1] || '미지정')
      : basket
        ? '자동 분류는 첫 관측으로 팀 A·B를 구분합니다.'
        : '유니폼이 비슷할 때는 선수 탭에서 소속을 확인하세요.'
    renderGuide($('mini'), sport, $('region').value, twoD() || automatic() ? -1 : points.length)
    adapt()
    draw()
  }
  function onSelect(e) {
    const p = coord(e)
    if (!p || !reader.type) return
    if (!setup()) {
      focus(p)
      return
    }
    if (ignoreClick || selecting || loading) return
    if (pick != null) {
      colors[pick] = shirtAt(screen() ? reader.reference : reader.copy('detail'), p)
      pick = null
    } else if (marking()) points.push(p)
    paint()
  }
  function setStart(t) {
    $('startAt').value = $('seekSetup').value = t
  }
  async function seek(t) {
    if (reader.type !== 'file') return
    const key = ++jobId
    setStart(clamp(t, 0, Math.max(0, duration - 0.001)))
    points = []
    pick = null
    loading = true
    paint()
    try {
      await reader.seek(+$('startAt').value)
    } finally {
      if (key === jobId) {
        loading = false
        paint()
      }
    }
  }
  function range(t) {
    $('stopAt').value = t
    paint()
  }
  function preview(c) {
    const f = $('frozen')
    if (c) {
      f.width = c.width
      f.height = c.height
      f.getContext('2d').drawImage(c, 0, 0)
      f.hidden = false
    }
  }
  function finishArea(c, clearPoints = true) {
    selecting = false
    dragging = null
    preview(c)
    if (clearPoints) points = []
    pick = null
    paint()
  }
  function freeze() {
    const c = reader.freeze()
    const rect = (!reader.region || suggested) && reader.fullPreview ? suggestRegion(reader.fullPreview) : null
    // A failed refresh must never silently expand an approved crop.
    suggested = !!rect
    finishArea(rect ? reader.setRegion(rect) : c)
  }
  function reset(keepMovie = false) {
    voice?.stream(null)
    selecting = suggested = ignoreClick = false
    dragging = null
    fitVideo(video, null, null)
    jobId++
    reuse = keepMovie
    if (!keepMovie) reader.stop()
    video.style.visibility = ''
    $('frozen').hidden = true
    $('frozen').width = $('frozen').height = 0
    overlay.hidden = false
    points = []
    colors = []
    duration = 0
    fileName = ''
    pick = null
    loading = false
    $('screenOnly').checked = false
    $('camera').value = 'follow'
    $('previewHome').append($('media'))
    $('configure').hidden = false
    $('review').hidden = true
    setStart(0)
    paint()
  }
  async function preset(record) {
    if (reader.type !== 'file') throw Error('영상을 먼저 연결하세요.')
    reset(true)
    voice?.file()
    fileName = record.teams.join(' · ') + ' 실경기 영상'
    const key = jobId
    loading = true
    try {
      const start = record.frames[0]?.t ?? 0
      await reader.seek(start)
      if (key !== jobId) return
      duration = +video.duration.toFixed(4)
      for (const id of ['startAt', 'stopAt', 'seekSetup']) $(id).max = duration
      setStart(start)
      for (const [i, k] of ['A', 'B'].entries()) $('name' + k).value = record.teams[i]
      $('stopAt').value = Math.min(record.duration, duration)
      loadSettings(record.config)
    } finally {
      if (key === jobId) {
        loading = false
        paint()
      }
    }
  }
  async function file(blob) {
    reset()
    voice?.file()
    const key = jobId
    fileName = blob.name
    try {
      duration = +(await reader.file(blob)).toFixed(4)
      if (key !== jobId) return
      for (const id of ['startAt', 'stopAt', 'seekSetup']) $(id).max = duration
      range(Math.min(30, duration))
    } catch (err) {
      if (key === jobId) reset()
      throw err
    }
  }
  async function share() {
    const key = ++jobId
    $('shareNow').disabled = true
    video.style.visibility = 'hidden'
    try {
      await reader.screen(onEnded, voice?.capture())
      if (!setup() || key !== jobId || !screen()) return
      suggested = false
      voice?.stream(video.srcObject)
      freeze()
    } catch (err) {
      if (key !== jobId) return
      reset()
      if (err.name === 'NotAllowedError' || err.name === 'AbortError')
        return tip('중계 창을 연결하지 않았습니다. 다시 연결하려면 탭이나 창을 선택하고 브라우저에서 허용하세요.')
      throw err
    } finally {
      $('shareNow').disabled = false
    }
  }
  function loadSettings(c) {
    if (selecting) cancelArea()
    c = validateConfig(c, sport)
    $('region').value = c.view
    for (const k of ['camera', 'mode', 'fps', 'match']) $(k).value = c[k]
    $('attack').value = c.attack || 0
    $('screenOnly').checked = !c.anchors.length && !c.autoCourt
    colors = c.colors.slice()
    points = c.anchors.slice()
    pick = null
    paint()
  }
  $('region').replaceChildren(
    ...Object.entries(shape.regions).map(([value, [name]]) => {
      const o = doc.createElement('option')
      o.value = value
      o.textContent = name
      return o
    })
  )
  $('attackLabel').hidden = !basket
  $('matchLabel').hidden = basket
  $('fps').value = basket ? 10 : 25
  $('startAt').step = $('stopAt').step = 'any'
  for (const key of ['fps', 'stopAt', 'camera', 'attack', 'mode', 'screenOnly', 'match', 'watchAtStart']) $(key).onchange = paint
  $('setupMore').ontoggle = ({ currentTarget }) => {
    if (!currentTarget.isConnected) return
    if (!currentTarget.open) pick = null
    paint()
  }
  $('stopAt').oninput = paint
  $('region').onchange = () => {
    points = []
    paint()
  }
  $('backPoint').onclick = () => {
    points.pop()
    paint()
  }
  $('resetPoints').onclick = () => {
    $('screenOnly').checked = false
    points = []
    pick = null
    paint()
  }
  $('autoShirt').onclick = () => {
    colors = []
    pick = null
    paint()
  }
  for (const b of doc.querySelectorAll('[data-shirt]'))
    b.onclick = () => {
      pick = pick === +b.dataset.shirt ? null : +b.dataset.shirt
      paint()
    }
  function cancelArea() {
    finishArea(reader.reference, false)
  }
  $('pickArea').onclick = guard(() => {
    if (selecting) return cancelArea()
    selecting = true
    pick = null
    preview(reader.fullPreview)
    paint()
  })
  $('clearArea').onclick = guard(() => {
    suggested = false
    finishArea(reader.setRegion(null))
  })
  function dragPoint(e) {
    const rect = overlay.getBoundingClientRect()
    return [clamp((e.clientX - rect.left) / rect.width, 0, 1), clamp((e.clientY - rect.top) / rect.height, 0, 1)]
  }
  overlay.onpointerdown = (e) => {
    ignoreClick = false
    if (!selecting || dragging || e.button !== 0) return
    const start = coord(e)
    if (!start) return
    dragging = { start, pointer: e.pointerId }
    overlay.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }
  overlay.onpointerup = guard((e) => {
    if (!dragging || e.pointerId !== dragging.pointer || !selecting) return
    const { start } = dragging
    dragging = null
    ignoreClick = true
    const { width, height } = reader.fullPreview
    const area = chooseRegion(start, dragPoint(e), width, height)
    suggested = false
    finishArea(reader.setRegion(area))
  })
  overlay.onpointercancel = () => {
    if (selecting) {
      dragging = null
      draw()
    }
  }
  $('configure').addEventListener('keydown', (e) => {
    if (selecting && e.key === 'Escape') cancelArea()
  })
  overlay.onclick = guard(onSelect)
  overlay.onpointermove = (e) => {
    if (selecting) {
      if (!dragging || e.pointerId !== dragging.pointer) return
      const [x, y] = dragging.start,
        [a, b] = dragPoint(e)
      draw()
      shadeRegion(overlay, [Math.min(x, a), Math.min(y, b), Math.abs(a - x), Math.abs(b - y)])
      return
    }
    if (!loading && setup() && reader.type && (pick != null || marking())) draw(coord(e))
  }
  overlay.onpointerleave = () => {
    if (setup()) draw()
  }
  $('configRead').onclick = () => $('configFile').click()
  $('configFile').onchange = guard(async (e) => {
    const src = e.target.files[0]
    e.target.value = ''
    if (!src) return
    if (src.size > 8192) throw Error('설정 파일 크기를 확인하세요.')
    loadSettings(JSON.parse(await src.text()))
  })
  $('configSave').onclick = guard(() => save('config.json', JSON.stringify(ensure(), null, 2)))
  $('shortRun').onclick = () => range(Math.min(duration, +$('startAt').value + 30))
  $('whole').onclick = () => range(duration)
  $('seekSetup').oninput = () => {
    $('startAt').value = $('seekSetup').value
    $('begin').disabled = true
  }
  for (const id of ['startAt', 'seekSetup']) $(id).onchange = guard((e) => seek(+e.target.value))
  $('disconnect').onclick = onEnded
  $('shareNow').onclick = guard(share)
  $('freezeAgain').onclick = guard(freeze)
  $('cancelSetup').onclick = () => {
    jobId++
    voice?.stream(null)
    if (!reuse) reader.stop()
    back(reuse)
    reuse = false
  }
  $('begin').onclick = guard(() => {
    const cfg = ensure()
    const begin = screen() ? 0 : +$('startAt').value
    const end = screen() ? 0 : +$('stopAt').value
    if ((end - begin) * cfg.fps > 220000)
      throw Error('표본 22만 개까지 처리할 수 있습니다. 시간 구간을 줄여 주세요.')
    return start(cfg, teams(), begin, end)
  })
  const resize = () => {
    adapt()
    if (setup()) draw()
  }
  const observer = win.ResizeObserver && new win.ResizeObserver(resize)
  observer?.observe($('media'))
  video.addEventListener('resize', resize)
  return {
    reset,
    paint,
    file,
    preset,
    share,
    adapt,
    resize,
    dispose: () => {
      observer?.disconnect()
      $('setupMore').ontoggle = null
      video.removeEventListener('resize', resize)
      jobId++
      reader.stop()
    }
  }
}
