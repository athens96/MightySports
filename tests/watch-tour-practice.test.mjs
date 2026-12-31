import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { sampleReplays } from '../tools/review.mjs'
import { practiceReplay as productionReplay } from '../tools/watch-tour.mjs'
import { practiceReplay, watchTour } from './tour-fixture.mjs'
import { tacticInk } from '../web/watch-map.mjs'
import { observedTactic } from '../web/watch-plays.mjs'
import { bb, foot, moduleAt } from './fixtures.mjs'
import { displayClock, view } from './offline-view.mjs'

const { createCanvas } = createRequire(foot + '/index.mjs')('@napi-rs/canvas')
const { diamondWatch } = await moduleAt(bb, 'diamond-watch.mjs')
const { watchExamples } = await moduleAt(bb, 'watch-examples.mjs')
const { watchPark } = await moduleAt(bb, 'park-renderer.mjs')
const html = await watchTour()
const tours = JSON.parse(html.match(/id="tourGames">(.*?)<\/script>/)[1])
const practice = tours.find(g => g.id === 'practice')

test('MS-73 정식 관전판은 예제와 해시가 일치해도 임시 영상을 거부한다', async t => {
  const example = watchExamples.practice
  const original = example.sha256
  t.after(() => { example.sha256 = original })
  const bytes = Buffer.from('temporary practice footage')
  example.sha256 = createHash('sha256').update(bytes).digest('hex')
  const clip = `<script type="text/plain" id="sample-practice">data:video/mp4;base64,${bytes.toString('base64')}</script>`
  await assert.rejects(productionReplay([clip]), /practice\.mp4/)
})

test('MS-53 첫발만 앱 판독본을 쓰며 영상 누락·중복·바이트 변경을 거부한다', async () => {
  const { games, media } = await sampleReplays()
  const clip = media.find(s => s.includes('id="sample-practice"'))
  assert.ok(html.includes(clip))
  const changed = clip.replace(/base64,(.)/, (_, first) => 'base64,' + (first === 'A' ? 'B' : 'A'))
  for (const tags of [[], [clip, clip], [changed]]) {
    await assert.rejects(practiceReplay(tags), /practice\.mp4/)
  }
  assert.deepEqual(tours.map(g => [g.id, g.at]), [
    ['demo', 19.8], ['kick', 2.9], ['practice', 6.35], ['firstbase', 6004.85], ['nextpitch', 484.25],
    ['streak', 4625.25], ['battle', 4667.5], ['tempo', 498.25], ['basketball', 4.95],
    ['tennis', 3.2], ['doubles', 3.2], ['closeout', 6], ['fastbreak', 6],
    ['roll', 6], ['carrypass', 6], ['openman', 6], ['cross', 15.3], ['again', 8.9]
  ])
  for (const { clip, item, data } of games) {
    const tour = tours.find(g => g.clip === clip)
    assert.deepEqual(tour.item, item)
    if (clip === 'practice') assert.equal(data.end, 15.767)
    else assert.deepEqual(tour.data, JSON.parse(JSON.stringify(data)))
  }
  assert.equal(practice.data.end, 15.967)
  assert.equal(practice.data.visual.example, true)
  assert.match(practice.item.note, /가상의 팀명과 점수판/)
})

test('MS-53 앱과 같은 선수와 작전선만 확인된 시각부터 작은 경기장에 그린다', () => {
  const { board, events, spans, example } = practice.data.visual
  const read = diamondWatch({ ...board, actions: events, spans, practice: example })
  const app = diamondWatch(watchExamples.practice)
  assert.deepEqual(read.frame(4.25, false).people.map(p => p.role).sort(), ['batter', 'catcher', 'pitcher'])
  assert.equal(observedTactic(read(6.099)), undefined)
  for (const [time, title] of [[4.25, '투구 추정'], [6.35, '타자 출발 추정']]) {
    const cue = read(time)
    const frame = read.frame(time, false)
    const play = observedTactic(cue)
    assert.deepEqual(frame, app.frame(time, false))
    assert.deepEqual(play, observedTactic(app(time)))
    assert.equal(play.title, title)
    if (time === 6.35) {
      assert.ok(frame.people.some(p => p.fromBatter))
      assert.match(cue.facts.join(' '), /배트 움직임.*타자 출발.*0\.30초/)
      assert.equal(play.moves.length, 1)
    }
    const radius = cue.board.size[0] / 2
    const ink = tacticInk(play, 1, undefined, true)
    const render = drawTactics => {
      const canvas = createCanvas(220, 150)
      watchPark(canvas, 'tilt', frame, null, { drawTactics })
      return canvas.toBuffer('image/png')
    }
    const marked = render((ctx, ground, t) => ink(ctx, (x, y) => ground(x - radius, radius - y), t))
    assert.notDeepEqual(marked, render())
  }
})

test('MS-53 단일 문서의 축소 동작에서 첫발을 복기하고 일시 정지·탐색한다', t => {
  const { w, get } = view(t, html)
  w.scrollTo = () => {}
  w.matchMedia = query => ({ matches: query.includes('reduce') })
  displayClock(w)
  get('[data-tour="practice"]').click()
  assert.match(get('#tourAbout').textContent, /坂本勇人.*CC BY 3\.0.*무음.*가상 경기 자막/)
  const video = get('video')
  Object.defineProperties(video, { duration: { value: 15.967 }, paused: { value: true, writable: true } })
  video.play = async () => {
    video.paused = false
    video.onplay()
  }
  video.pause = () => {
    video.paused = true
    video.onpause()
  }
  video.onloadedmetadata()
  get('#tourWatch').click()
  assert.equal(get('#tourNotice').textContent, '')
  assert.match(get('#watchTags').textContent, /가상/)
  assert.match(get('#watchPhase').textContent, /스윙 후 타자 출발/)
  const seek = get('.watch-seek')
  assert.equal(+seek.value, 6.35)
  get('#watchReviewManual').click()
  assert.match(get('#watchTactic').textContent, /앞선 작전.*타자 출발 추정/s)
  assert.equal(video.currentTime, 6.35)
  get('#watchReviewManual').click()
  const play = get('.continuous-play')
  play.click()
  assert.equal(play.getAttribute('aria-pressed'), 'true')
  video.currentTime = 6.4
  play.click()
  assert.equal(video.paused, true)
  assert.equal(+seek.value, 6.4)
  seek.value = '4.25'
  seek.dispatchEvent(new w.Event('input'))
  assert.equal(video.currentTime, 4.25)
  assert.match(get('#watchTactic').textContent, /투구 추정/)
  assert.doesNotMatch(get('#watchTactic').textContent, /출발|스윙/)
  get('#tourAgain').click()
  assert.equal(+get('.watch-seek').value, 6.35)
  assert.match(get('#watchDeskPhase').textContent, /타자 출발/)
})
