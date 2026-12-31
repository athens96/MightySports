export const captureButton=`
  <button type="button" id="watchShare" hidden aria-expanded="false" aria-controls="watchSharePanel"
    title="중계 창 연결과 분석 제어"></button>`
export const capturePanel=`
  <div id="watchSharePanel" hidden class="sv-share-panel" role="group" aria-label="연결 제어">
    <p id="watchShareHelp" role="status"></p>
    <button type="button" id="watchSharePause"></button>
    <button type="button" id="watchShareStop">연결 종료</button>
  </div>`

// Share lifetimes are independent of the viewport. Closing an overlay or
// leaving fullscreen must never disconnect a tab or resume the analyser.
export function captureControls({$,text,player,state,refresh,leave,beforeOpen}) {
  const toggle=$('Share'),panel=$('SharePanel')
  let openFor,locked,failed=''
  function close(focus=false) {
    openFor=null
    panel.hidden=true
    toggle.setAttribute('aria-expanded','false')
    failed=''
    if(focus && !toggle.hidden)toggle.focus({preventScroll:true})
  }
  function sync() {
    const c=state()
    const visible=!!(c && c.token!=null && c.stop)
    toggle.hidden=!visible
    if(!visible || (openFor!=null && openFor!==c.token))close()
    if(!visible)return
    toggle.dataset.paused=String(!!c.paused)
    const health=!c.paused && !c.reviewing && c.health
    toggle.dataset.warning=String(!!health?.label)
    text('Share',c.paused?'분석 멈춤':health?.label?'연결됨 · '+health.label:'연결됨')
    toggle.setAttribute('aria-label',['중계 창 연결됨',c.paused?'분석 멈춤':health?.label,'연결 제어'].filter(Boolean).join(' · '))
    const busy=locked===c.token
    $('SharePause').disabled=$('ShareStop').disabled=busy
    $('SharePause').hidden=!c.pause
    text('SharePause',c.paused?'분석 계속':'분석 멈추기')
    if(panel.hidden)return health
    const hint=c.paused?'중계 창 연결은 계속됩니다. 멈춘 구간은 기록하지 않아요.':
      c.pause?'분석을 멈춰도 중계 창 연결은 계속됩니다.':'연결을 종료하면 이 창의 영상 수신이 중단됩니다.'
    // Live delay can change every tenth of a second. Reserve announcements
    // for control state changes and errors.
    $('ShareHelp').setAttribute('aria-live',failed || busy ? 'polite' : 'off')
    text('ShareHelp',failed || (busy?'처리 중…':[health?.detail,hint].filter(Boolean).join(' ')))
    return health
  }
  async function act(name) {
    const c=state()
    if(panel.hidden || !c?.[name] || openFor!==c.token || locked===c.token)return sync()
    const token=c.token
    locked=token
    failed=''
    sync()
    try {
      await c[name]()
      const after=state()
      if(after && after.token!==token)return
      if(name==='stop'){
        if(after)throw Error()
        close()
        await leave()
      } else {
        if(after && !!after.paused===!!c.paused)throw Error()
        close(true)
        refresh()
      }
    } catch {
      if(openFor===token)failed=name==='stop'?'연결 종료에 실패했습니다. 다시 시도해 주세요.':'분석 상태를 바꾸지 못했어요. 다시 시도해 주세요.'
    } finally {
      if(locked===token)locked=null
      sync()
    }
  }
  toggle.addEventListener('click',()=>{
    if(!panel.hidden)return close(true)
    const c=state()
    if(c?.token==null)return sync()
    beforeOpen()
    openFor=c.token
    panel.hidden=false
    toggle.setAttribute('aria-expanded','true')
    sync()
  })
  $('SharePause').addEventListener('click',()=>act('pause'))
  $('ShareStop').addEventListener('click',()=>act('stop'))
  function outside(event){
    if(!panel.hidden && !panel.contains(event.target) && event.target!==toggle)close()
  }
  player.addEventListener('pointerdown',outside)
  player.addEventListener('focusin',outside)
  return {sync, close, get open(){return !panel.hidden},dispose(){
    player.removeEventListener('pointerdown',outside)
    player.removeEventListener('focusin',outside)
  }}
}

// The colour clusters in an uncalibrated feed have no inherent home/away
// order. Keep both choices explicit, with cancellation as the default.
export function kitChoice(prefix=''){
  const key='watch'+prefix+'Kit'
  return `<button type="button" id="${key}s" hidden aria-expanded="false" aria-controls="${key}Panel">팀 색 확인</button>
    <div class="sv-kits" id="${key}Panel" hidden role="group" aria-label="유니폼 색 확인">
      <strong>점수판 순서와 유니폼 색이 맞나요?</strong>
      <div class="sv-kit-pair"><span id="${key}Left"></span><span id="${key}Right"></span></div>
      <p>왼쪽과 오른쪽 점수는 그대로 두고 추적한 선수의 팀만 연결해요.</p>
      <div><button id="${key}Keep" type="button">이대로 맞아요</button>
      <button id="${key}Reverse" type="button">맞바꾸기</button>
      <button id="${key}Cancel" type="button">취소</button></div>
    </div>`
}

export function kitControls({$,text,player,beforeOpen}){
  let prefix=null,action,names
  const el=suffix=>$(prefix+'Kit'+suffix)
  function close(focus=false){
    if(prefix==null)return
    el('Panel').hidden=true
    el('s').setAttribute('aria-expanded','false')
    const trigger=el('s').hidden?$(prefix+'Team'):el('s')
    prefix=null
    if(focus)trigger.focus({preventScroll:true})
  }
  function open(mode){
    if(!action || prefix===mode){close();return}
    close()
    beforeOpen()
    prefix=mode
    el('s').setAttribute('aria-expanded','true')
    el('Panel').hidden=false
    el('Cancel').focus({preventScroll:true})
  }
  for(const view of ['','Desk']){
    const id=view+'Kit'
    $(id+'s').addEventListener('click',()=>open(view))
    $(id+'Cancel').addEventListener('click',()=>close(true))
    $(id+'Panel').addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();close(true)}
    })
    for(const swap of [false,true])$(id+(swap?'Reverse':'Keep')).addEventListener('click',()=>{
      if(view!==prefix || !action)return
      const apply=action
      close(true)
      apply(swap)
    })
  }
  function sync(config,sides){
    const ok=typeof config?.confirm==='function' && sides?.length===2 &&
      sides.every(s=>/^#[\da-f]{6}$/i.test(s.color)) && sides[0].color!==sides[1].color
    const key=ok && JSON.stringify([config.confirmed,...sides.map(s=>[s.id,s.name])])
    if(!ok || names!==key)close()
    names=key
    action=ok?config.confirm:null
    for(const view of ['','Desk']){
      const id=view+'Kit'
      $(id+'s').hidden=!ok || (!view && config.confirmed)
      if(!ok)continue
      text(id+'s',config.confirmed?'팀 색 변경':'팀 색 확인')
      for(const [index,end] of ['Left','Right'].entries()){
        const side=sides[index]
        text(id+end,side.name)
        if($(id+end).dataset.shirt!==side.color){
          $(id+end).dataset.shirt=side.color
          $(id+end).style.setProperty('--shirt',side.color)
        }
      }
    }
    return ok
  }
  function outside(e){
    if(prefix!=null && !el('Panel').contains(e.target) && el('s')!==e.target)close()
  }
  player.addEventListener('pointerdown',outside)
  player.addEventListener('focusin',outside)
  return {sync,open,close,get visible(){return prefix!=null},dispose(){
    player.removeEventListener('pointerdown',outside)
    player.removeEventListener('focusin',outside)
  }}
}
