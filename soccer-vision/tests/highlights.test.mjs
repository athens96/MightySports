import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { chapters, highlightReport } from '../web/highlights.mjs'
import { empty, validate } from '../web/match.mjs'
import { windows } from '../web/clips.mjs'

const read = (name) => validate(JSON.parse(readFileSync(new URL('../web/' + name + '.json', import.meta.url))))
const game = read('demo'),
  kick = read('kick')
const item = { record: game, edits: empty(), ranges: windows(game, empty(), [], true), video: 'YWJj' }
const second = { record: kick, edits: empty(), ranges: [[0, 7.2]], video: 'QUJD', poster: 'YQ==' }

test('chapters use encoded frame counts rather than the sum of rounded media seconds', () => {
  const segments = chapters(
    game,
    empty(),
    [
      [0.2, 0.229],
      [1, 1.051],
      [7, 10]
    ],
    25
  )
  assert.deepEqual(
    segments.map((e) => e.start),
    [0, 0.04, 0.12]
  )
  assert.match(segments[2].label, /슈팅 후보/)
  assert.throws(() =>
    chapters(
      game,
      empty(),
      [
        [1, 2],
        [1, 5]
      ],
      25
    )
  )
  assert.throws(() => chapters(game, empty(), [[1, 79]], 25))
  const goals = chapters(game, empty(), item.ranges)
  assert.equal(goals.length, 4)
  assert.equal(goals.at(-1).end, 40)
  assert.match(goals[1].label, /CLAUDIA WALKER/)
  assert.match(chapters(game, empty(), [[12, 13]])[0].label, /경기 장면/)
})

test('embedded video controls pause other games and report the original file time', () => {
  const html = highlightReport([item, second])
  const dom = new JSDOM(html, { url: 'file:///Review.html#2', runScripts: 'outside-only' })
  const w = dom.window,
    d = w.document
  let paused = 0,
    played = 0
  w.HTMLMediaElement.prototype.pause = () => {
    paused++
  }
  w.HTMLMediaElement.prototype.play = async () => {
    played++
  }
  w.eval(d.querySelector('script').textContent)
  const [first, last] = d.querySelectorAll('[data-game]')
  const [left, right] = d.querySelectorAll('[data-tab]')
  assert.ok(first.hidden && !last.hidden)
  left.click()
  assert.ok(!first.hidden && last.hidden)
  assert.equal(left.getAttribute('aria-pressed'), 'true')
  assert.equal(first.querySelector('video').src, 'data:video/mp4;base64,YWJj')
  assert.equal(last.querySelector('video').getAttribute('poster'), 'data:image/png;base64,YQ==')
  const buttons = first.querySelectorAll('button[data-offset]')
  assert.equal(buttons.length, 4)
  buttons[1].click()
  const video = first.querySelector('video')
  assert.equal(played, 1)
  assert.equal(video.currentTime, 10)
  assert.match(first.querySelector('output').textContent, /00:29.5/)
  video.currentTime = 20.4
  video.dispatchEvent(new w.Event('timeupdate'))
  assert.equal(buttons[2].getAttribute('aria-current'), 'true')
  assert.match(first.querySelector('output').textContent, /00:47.0/)
  const calls = paused
  right.click()
  assert.equal(paused, calls + 1)
  assert.equal(d.querySelectorAll('script').length, 1)
  assert.equal(d.querySelectorAll('script[src],iframe,link[rel=stylesheet]').length, 0)
  dom.window.close()
})

test('input names and decoration cannot inject markup into a portable report', () => {
  const data = structuredClone(item)
  data.record.settings.home = '</title><img onerror=alert(1)>'
  const dom = new JSDOM(highlightReport([data, second]))
  assert.equal(dom.window.document.querySelectorAll('img,script[src]').length, 0)
  assert.match(dom.window.document.querySelector('nav').textContent, /img onerror/)
  dom.window.close()
  assert.throws(() => highlightReport([{ ...item, poster: '" onerror="' }]))
  assert.throws(() => highlightReport([{ ...item, video: '<svg>' }]))
})
