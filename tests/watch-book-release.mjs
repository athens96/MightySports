// This opt-in check rebuilds the page locally. It never executes a supplied HTML file.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { foot } from '../tools/sources.mjs'
import { collectBook, renderBook } from '../tools/watch-book.mjs'
import { auditRecord } from '../tools/watch-audit.mjs'
import { liveBrief, readingFrame } from '../web/watch-mini.mjs'
import { view } from './offline-view.mjs'

const { soccerReader } = await import(new URL('commentary.mjs', foot))
const { empty } = await import(new URL('match.mjs', foot))
const { createCanvas } = createRequire(new URL('../package.json', foot))('@napi-rs/canvas')
const read = (name) => readFileSync(new URL('../reports/' + name, import.meta.url), 'utf8')
const football = new URL('../reports/Football-Tactics/Watch-Replay.html', import.meta.url)
const release = process.env.VERIFY_WATCH_BOOK
  ? pathToFileURL(process.env.VERIFY_WATCH_BOOK)
  : existsSync(football) ? football : new URL('../reports/Watch-Replay.html', import.meta.url)
const hash = (s, format) => createHash('sha256').update(s).digest(format)

test('벨몬트 관전 해설과 무음 영상의 시각을 맞추고 모든 전술판의 그리기를 확인한다', async (t) => {
  const text = read('Belmont-Watch.json')
  assert.equal(hash(text, 'hex'), 'd739f4e7a9691ac9f30beed06c16f117f6316be083aa70b4f6212b946d0e49b6')
  const book = collectBook(JSON.parse(text))
  const html = await renderBook({ ...book, credit: 'belmont', tour: true })
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.ok(html.includes("style-src 'sha256-" + hash(css, 'base64') + "'"))
  assert.equal(hash(html, 'hex'), hash(readFileSync(release), 'hex'))
  assert.doesNotMatch(html, /\/Users\/|\/var\/|127\.0\.0\.1|data:video/)
  const linked = new URL('MightySports-Watch.html', release)
  const tour = existsSync(linked) ? readFileSync(linked, 'utf8') : read('MightySports-Watch.html')
  const games = JSON.parse(tour.match(/id="tourGames">([\s\S]*?)<\/script>/)[1])
  const { get, w } = view(t, html)
  const { rows } = book
  const { prototype } = w.HTMLCanvasElement
  prototype.getContext = function () {
    this.real ??= createCanvas(this.width, this.height)
    return this.real.getContext('2d')
  }
  const choose = (i) => {
    get('#seek').value = String(i + 1)
    get('#seek').dispatchEvent(new w.Event('input'))
  }
  const pixels = (id) => {
    const surface = get(id).real
    const data = surface.getContext('2d').getImageData(0, 0, surface.width, surface.height).data
    assert.ok(data.some((x) => x !== 0))
    return hash(data, 'hex')
  }
  assert.equal(rows.length, 198)
  const attempts = rows.filter((r) => r.stage === 'attempt')
  assert.equal(attempts.length, 10)
  assert.ok(attempts.every(r => !r.steps.includes('득점 확인')))
  assert.deepEqual(
    attempts.filter(r => r.steps.length > 1).map(r => [r.t, r.steps[0]]),
    [[667.4, '탈취 직후 전환'], [807.4, '탈취 직후 전환'], [982.2, '중앙 진입'],
     [2542.6, '연속 패스'], [4912.1, '측면과 반대편 지원']]
  )
  assert.deepEqual(rows.filter(r => r.stage === 'goal').map(r => [r.t, r.steps]), [
    [988.7, ['중앙 진입', '슈팅 후보', '득점 확인']],
    [4922.3, ['측면과 반대편 지원', '슈팅 후보', '득점 확인']]
  ])
  let videos = 0,
    pairs = 0,
    answers = 0,
    drawn = 0,
    zoom = 0
  for (const [i, r] of rows.entries()) {
    choose(i)
    assert.equal(get('#line').textContent, r.line)
    assert.equal(get('#steps').textContent, r.steps?.join(' → ') || '')
    if (r.stage === 'goal') assert.match(get('#also').textContent, /수비 과제/)
    assert.equal(get('#story').hidden, false)
    assert.equal(get('#picture').hidden, !r.now)
    if (r.now) {
      const p = pixels('#right')
      drawn++
      if (!get('#pair').hidden) {
        pairs++
        assert.notEqual(p, pixels('#left'), String(r.t))
      }
      if (!get('#area').hidden) {
        get('#area').click()
        assert.notEqual(p, pixels('#right'), String(r.t))
        get('#area').click()
        assert.equal(p, pixels('#right'))
        zoom++
      }
    }
    if (!get('#clip').hidden) {
      const id = get('#clip').getAttribute('href').split('#')[1]
      const game = games.find((g) => g.id === id)
      assert.equal(game.at, r.t)
      assert.equal(game.clip, id)
      videos++
    }
    if (r.answer != null) {
      if (r.quiz) {
        assert.equal(get('#prompt').hidden, false)
        assert.equal(get('#decision').hidden, true)
        assert.ok(!get('#story').textContent.includes(rows[r.answer].line))
        assert.equal(get('#pick0').disabled, false)
        get('#pick' + r.quiz.actual).click()
        assert.equal(
          get('#verdict').textContent,
          `내 예상 · ${r.quiz.options[r.quiz.actual]}  /  관측 결과 · ${r.quiz.options[r.quiz.actual]}`
        )
      } else get('#answer').click()
      assert.equal(get('#line').textContent, rows[r.answer].line)
      assert.equal(get('#pair').hidden, false)
      get('#question').click()
      assert.equal(get('#line').textContent, r.line)
      answers++
    }
    if (r.repeat) {
      get('#earlier').click()
      assert.equal(get('#line').textContent, rows[r.repeat.origin].line)
      assert.equal(r.side, rows[r.repeat.origin].side)
    }
  }
  t.diagnostic(JSON.stringify({ videos, pairs, answers, drawn, zoom }))
  assert.deepEqual([videos, answers, drawn], [6, 10, 196])
  assert.equal(rows.filter((r) => r.repeat).length, 13)
  assert.deepEqual(
    rows.filter((r) => r.quiz).map((r) => [r.t, r.quiz.options[r.quiz.actual]]),
    [
      [679.6, '중앙'],
      [1158.5, '측면'],
      [2653, '측면'],
      [3413.7, '측면'],
      [3499.8, '길게'],
      [3696.7, '측면'],
      [4486.5, '좁아짐'],
      [4627.8, '중앙']
    ]
  )
  get('#kind').value = 'quiz'
  get('#kind').dispatchEvent(new w.Event('change'))
  assert.equal(get('#list').childElementCount, 16)
})

// Count what leads the HUD, including its quiet fallback when the event
// clock has no highlighted play. This is coverage, not tactical accuracy.
test('한 경기의 같은 재생 시점에서 기술 안내가 전술 해설을 밀어내는지 검사한다', (t) => {
  const record = JSON.parse(read('Belmont-Watch.json'))
  const live = soccerReader()
  const edits = empty()
  const stream = { ...record, frames: [], events: [], complete: false, finish: null, endHint: null }
  let prior, index = 0, active = 0, held = 0, waiting = 0
  const report = auditRecord(record, {
    onFrame(cue, view) {
      const frame = record.frames[index++]
      // The stream never has access to future player positions, ball tracks or goals.
      stream.frames.push(frame)
      stream.events = record.events.filter(e => e.t <= frame.t && (e.known ?? e.t) <= frame.t)
      if (record.endHint?.t <= frame.t) stream.endHint = record.endHint
      if (record.finish?.t <= frame.t) stream.finish = record.finish
      if (index === record.frames.length) stream.complete = record.complete
      const now = live(stream, edits, frame.t)
      assert.deepEqual(now.playStory, cue.playStory, '전개 불일치 · ' + frame.t)
      assert.deepEqual(now.score, cue.score, '점수 불일치 · ' + frame.t)
      if (now.playStory?.result) assert.ok(stream.events.some(e => 'goal/' + e.id === now.key))
      prior = readingFrame(cue, prior, true, 'all')
      if (frame.state !== 'play' || cue.obscured || (cue.wait && !cue.soft)) return
      active++
      if (view) return
      if (prior?.story.previous) held++
      const current = prior ? { ...cue, playStory: prior.story } : cue
      const text = {}
      liveBrief(() => ({}), (id, line) => { text[id] = line }, true, current, 'soccer', 'all', '')
      if (/^(대형 관측 중$|경기장 기준점 부족$|지금은 화면 속 위치만 보여요)/.test(text.BriefLine)) waiting++
    }
  })
  t.diagnostic(JSON.stringify({ active, held, waiting, invalid: report.invalid }))
  assert.equal(report.invalid, 0)
  assert.equal(index, 55_786)
  assert.equal(active, 42_288)
  assert.ok(waiting <= 7_085, '이전 버전에서 같은 세 가지 안내가 첫 문장이었던 시점은 30,917개입니다.')
})
