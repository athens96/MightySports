import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { createWatch } from '../web/watch.mjs'
import { voicePanel } from '../web/watch-voice.mjs'
import { voiceLines } from '../web/voice-track.mjs'

const words = [
  {text:'왼쪽입니다.', start:0, end:.5},
  {text:'빠른', start:.6, end:1},
  {text:'패스입니다.', start:1.1, end:1.5},
  {text:'마지막입니다.', start:7, end:7.5}
]
const track = {version:1, language:'ko', lines:voiceLines(words, 0, 8)}

function room(t) {
  const { window } = new JSDOM('<article><section></section></article>', {
    url:'http://localhost/', pretendToBeVisual:true
  })
  const doc = window.document
  const player = doc.querySelector('article')
  const stage = doc.querySelector('section')
  const $ = id => doc.getElementById(id)
  const animated = []
  window.Element.prototype.animate = function () { animated.push(this) }
  window.matchMedia = q => ({matches:q.includes('no-preference')})
  t.after(() => window.close())
  return {doc, player, stage, $, window, animated}
}

for (const native of [false, true]) {
  test('중계 자막은 확정된 문장만 이어서 보이고 시점과 소스를 넘지 않는다 · ' + (native?'전체화면':'전체창'), async t => {
    const {doc, player, stage, $, window, animated} = room(t)
    if (native) {
      player.requestFullscreen = async () => {
        doc.fullscreenElement = player
        doc.dispatchEvent(new window.Event('fullscreenchange'))
      }
      doc.exitFullscreen = async () => { doc.fullscreenElement = null }
    }
    const watch = createWatch({doc,player,stage,sport:'soccer'})
    const caption = $('voiceCaption')
    const current = caption.lastChild
    const past = caption.querySelector('.sv-caption-past')
    const tick = (time, wait, opts) => watch.update(time, t => ({t, sport:'soccer', scene:1, wait}), {playing:true, ...opts})
    watch.audio.bind({track})
    tick(.5)
    await watch.enter(native)
    assert.equal(current.textContent, '왼쪽입니다.')
    tick(1)
    assert.equal(current.textContent, '빠른')
    assert.equal(past.textContent, '왼쪽입니다.')
    assert.doesNotMatch(caption.textContent, /패스|마지막/)
    const count = animated.filter(el => caption.contains(el)).length
    tick(1.5)
    assert.equal(current.textContent, '빠른 패스입니다.')
    assert.equal(animated.filter(el => caption.contains(el)).length, count)
    assert.ok(count > 0)
    assert.deepEqual(watch.audio.snapshot().broadcastSpeech, track)
    for (const time of [2.5,3.5,4.5]) tick(time)
    assert.equal(current.textContent, '')
    assert.equal(past.textContent, '빠른 패스입니다.')
    assert.equal(caption.hidden, false)
    tick(1.1)
    assert.equal(past.textContent, '')
    assert.equal(current.textContent, '빠른')
    tick(1.5, '광고')
    assert.ok(caption.hidden)
    assert.doesNotMatch(caption.textContent,/왼쪽|패스/)
    tick(1.6)
    assert.ok(caption.hidden)
    tick(.5)
    tick(1.1)
    $('watchClean').click()
    assert.ok(caption.hidden)
    assert.equal(past.textContent, '')
    $('watchClean').click()
    tick(.5)
    tick(1)
    $('watchVoiceToggle').click()
    assert.ok(caption.hidden)
    assert.equal(past.textContent, '')
    $('watchVoiceToggle').click()
    assert.equal(current.textContent, '빠른')
    assert.equal(past.textContent, '')
    tick(.5)
    tick(1)
    tick(1.2, null, {discontinuity:true})
    assert.equal(past.textContent, '')
    watch.audio.bind()
    assert.equal(current.textContent, '')
    assert.equal(past.textContent, '')
    assert.ok(caption.hidden)
    await watch.leave()
    watch.dispose()
  })
}

test('잠정 자막은 제자리에서 고치며 확정·제외·일시중단·동작 줄이기를 따른다', t => {
  const {doc,player,stage,$,animated,window} = room(t)
  window.matchMedia = () => ({matches:false})
  player.insertAdjacentHTML('beforeend','<div id="desk"><div class="sv-setting"></div></div><div id="hud"><div id="watchSettingsPanel"></div></div>')
  let receive, paused = false, excluded = false
  const panel = voicePanel({doc,desk:$('desk'),hud:$('hud'),stage,sport:'soccer',
    input(win, request, callback) {
      receive = callback
      return {pause(){},dispose(){}}
    }
  })
  const stream = {getAudioTracks:()=>[{readyState:'live'}]}
  panel.bind({source:()=>({stream}), paused:()=>paused, exclude:(a,b)=>excluded && a<.6 && b>.51})
  panel.begin({language:'ko'})
  panel.presentation(true,false)
  receive({type:'ready'})
  const tick = t => panel.update(t,{t,scene:1})
  const send = (type, words) => receive({type,words,origin:0,until:8})
  const caption = $('voiceCaption')
  const past = caption.querySelector('.sv-caption-past')
  tick(.5)
  send('commit',words.slice(0,1))
  tick(1)
  send('partial',[{...words[1],text:'느린'}])
  assert.equal(past.textContent,'왼쪽입니다.')
  send('partial',words.slice(1,2))
  assert.equal(caption.lastChild.textContent,'빠른')
  assert.doesNotMatch(caption.textContent,/느린|패스/)
  tick(1.5)
  send('commit',words.slice(1,3))
  assert.equal(past.textContent,'왼쪽입니다.')
  assert.equal(caption.lastChild.textContent,'빠른 패스입니다.')
  excluded = true
  tick(1.6)
  assert.equal(past.textContent,'')
  paused = true
  tick(1.7)
  assert.ok(caption.hidden)
  assert.doesNotMatch(caption.textContent,/왼쪽|패스/)
  assert.equal(animated.length,0)
  panel.dispose()
})

test('한 프레임에 문장이 바뀌면 앞 문장을 완성하고 반복되는 자막은 한 번만 표시한다', async t => {
  const {doc, player, stage, $} = room(t)
  const watch = createWatch({doc,player,stage,sport:'soccer'})
  const lines = voiceLines([
    ...words.slice(1,3),
    {text:'좋아요.', start:1.5, end:1.55},
    {text:'좋아요.', start:1.6, end:1.9}
  ],0,2)
  watch.audio.bind({track:{...track,lines}})
  const tick = time => watch.update(time, t => ({t, sport:'soccer', scene:1}), {playing:true})
  tick(1.45)
  await watch.enter(false)
  const caption = $('voiceCaption')
  const past = caption.querySelector('.sv-caption-past')
  assert.equal(caption.lastChild.textContent, '빠른')
  tick(1.56)
  assert.equal(past.textContent, '빠른 패스입니다.')
  assert.equal(caption.lastChild.textContent, '좋아요.')
  tick(1.9)
  assert.equal(caption.textContent.match(/좋아요/g).length,1)
  await watch.leave()
  assert.equal(past.textContent, '')
  assert.equal(caption.lastChild.textContent, '좋아요.')
  watch.dispose()
})
