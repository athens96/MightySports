import test from 'node:test'
import assert from 'node:assert/strict'
import { read, foot, game } from './fixtures.mjs'
import { courtDemo } from '../web/court-demos.mjs'
import { view } from './offline-view.mjs'
import { collectBook, renderBook } from '../tools/watch-book.mjs'

const soccer = JSON.parse(read(foot, 'demo.json'))

test('복기는 실제 표시한 한마디와 시각만 모으고 질문을 해당 결과에만 잇는다', () => {
  const book = collectBook(soccer)
  const neutral = book.rows.filter(r => r.t === 35 && r.phase === '골문을 향한 공')
  assert.equal(neutral.length, 1)
  assert.equal(neutral[0].side, undefined)
  assert.doesNotMatch(neutral[0].line, /WALKER|득점|골인/)
  assert.equal(book.rows.length, 12)
  assert.equal(book.sport, 'soccer')
  const row = book.rows.find((r) => r.t === 19)
  assert.equal(row.tone, 'caution')
  assert.equal(book.rows[row.answer].t, 22.6667)
  assert.equal(book.rows[row.answer].question, book.rows.indexOf(row))
  assert.equal(book.rows[row.answer].before.t, row.t)
  assert.equal(book.rows.filter((r) => r.question != null).length, 1)
  assert.ok(book.rows.every((r) => r.at <= r.t && (!r.now || r.now.board.time <= r.t)))
  assert.ok(!JSON.stringify(book).includes('"frames":['))
  assert.throws(() => collectBook(soccer, { team: 'A-home' }))
  assert.throws(() => collectBook(soccer, { level: 'off' }))
})

test('복기에서 슈팅과 득점을 따로 고르고 그때까지 확인된 전개와 수비 과제를 읽는다', async (t) => {
  const book = collectBook(soccer)
  const { w, get } = view(t, await renderBook(book))
  const filter = (value) => {
    get('#kind').value = value
    get('#kind').dispatchEvent(new w.Event('change'))
  }
  filter('attempt')
  assert.equal(get('#index').textContent, '1 / 3')
  assert.match(get('#steps').textContent, /중앙 진입.*슈팅 후보/)
  assert.doesNotMatch(get('#steps').textContent + get('#line').textContent, /득점|KELLY/)
  get('#forward').click()
  assert.equal(get('#focus').textContent, '')
  assert.match(get('#steps').textContent, /골문.*슈팅 후보/)
  assert.doesNotMatch(get('#steps').textContent + get('#line').textContent, /WALKER/)
  filter('goal')
  assert.equal(get('#list').querySelectorAll('button').length, 4)
  get('#list').querySelector('button').click()
  assert.match(get('#steps').textContent, /중앙 진입.*슈팅 후보.*득점 확인/)
  assert.match(get('#also').textContent, /골문 양쪽.*수비 과제/)
  filter('dialogue')
  assert.equal(get('#steps').textContent, '')
  assert.equal(get('#steps').hidden, true)
  assert.doesNotMatch(get('#also').textContent, /수비 과제/)
})

test('다른 세 종목에도 같은 기록 형식을 쓰고 1분 뒤의 결과를 앞당기지 않는다', async () => {
  for (const [sport, data] of [
    ['basketball', courtDemo('basketball')],
    ['tennis', courtDemo('tennis')],
    ['baseball', await game()]
  ]) {
    const book = collectBook(data, { maxSeconds: 540 })
    assert.equal(book.sport, sport)
    assert.ok(book.rows.length >= 5 && book.rows.at(-1).t <= 540)
    for (const [i, row] of book.rows.entries()) {
      assert.ok(row.line && !row.line.includes('undefined'))
      if (row.question != null) assert.ok(row.question < i && book.rows[row.question].answer === i)
      if (row.answer != null) assert.ok(row.answer > i)
    }
    assert.ok(book.rows.some((q) => q.now?.board))
  }
})

test('한 경기 복기에서 한 수의 결과는 눌러서 열고, 필터와 화살표로 해당 해설만 읽는다', async (t) => {
  const book = collectBook(soccer)
  const q = book.rows.find((x) => x.t === 19),
    a = book.rows[q.answer]
  const { w, get } = view(t, await renderBook(book))
  const filter = (id, value) => {
    get('#' + id).value = value
    get('#' + id).dispatchEvent(new w.Event('change'))
  }
  assert.equal(get('#back').disabled, true)
  assert.equal(get('#browse').open, false)
  filter('kind', 'dialogue')
  assert.equal(get('#line').textContent, q.line)
  assert.equal(get('#answer').hidden, false)
  assert.ok(!get('#story').textContent.includes(a.line))
  get('#answer').click()
  assert.equal(get('#line').textContent, a.line)
  assert.equal(get('#pair').hidden, false)
  assert.equal(get('#forward').disabled, true)
  get('#question').click()
  assert.equal(get('#line').textContent, q.line)
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight' }))
  assert.equal(get('#line').textContent, a.line)
  filter('team', 'H')
  assert.equal(get('#story').hidden, true)
  assert.equal(get('#none').hidden, false)
  get('#reset').click()
  assert.equal(get('#story').hidden, false)
  filter('kind', 'good')
  assert.equal(get('#list').querySelectorAll('button').length, book.rows.filter((r) => r.tone === 'good').length)
  get('#back').click()
  assert.equal(get('#badge').textContent, '잘한 점')
})

test('기록 문구는 실행 코드로 들어가지 않고 원본 영상과 사용자 메모를 싣지 않는다', async (t) => {
  const book = collectBook({ ...soccer, privateNote: 'UNLISTED_TEXT' })
  const poison = '</script><img src=x onerror="alert(1)"><script>evil()'
  book.rows[0].line = poison
  const html = await renderBook(book)
  assert.ok(!html.includes(poison))
  assert.ok(!html.includes('UNLISTED_TEXT'))
  const { get } = view(t, html)
  assert.equal(get('#line').textContent, poison)
  assert.equal(get('img'), null)
  assert.equal(get('video'), null)
})

test('연속 복기는 직접 이동하거나 판독 근거를 열면 멈추고 마지막에서 되감지 않는다', async (t) => {
  const book = collectBook(soccer)
  const { w, get } = view(t, await renderBook(book))
  let next,
    clears = 0
  w.setTimeout = (fn, delay) => {
    next = { fn, delay }
    return 1
  }
  w.clearTimeout = () => {
    clears++
    next = null
  }
  get('#auto').click()
  assert.ok(next.delay >= 6000)
  next.fn()
  assert.equal(get('#line').textContent, book.rows[1].line)
  assert.equal(get('#auto').getAttribute('aria-pressed'), 'true')
  get('#extra summary').click()
  assert.equal(get('#auto').getAttribute('aria-pressed'), 'false')
  assert.ok(clears && !next)
  get('#auto').click()
  get('#forward').click()
  assert.equal(get('#auto').getAttribute('aria-pressed'), 'false')
  get('#seek').value = String(book.rows.length - 1)
  get('#seek').dispatchEvent(new w.Event('input'))
  get('#auto').click()
  next.fn()
  assert.equal(get('#line').textContent, book.rows.at(-1).line)
  assert.equal(get('#auto').disabled, true)
  assert.equal(next, null)
})

test('영상 시각으로 바로 열어 해당 예시를 보고, 다른 경기에는 예시 링크를 섞지 않는다', async (t) => {
  const book = collectBook(soccer)
  book.rows[0].t = 3499.8
  const local = view(t, await renderBook({ ...book, rows: book.rows.slice(0, 1) }))
  assert.equal(local.get('#clip').hasAttribute('href'), false)
  assert.ok(!local.get('#kind option[value=film]'))
  const { get, w } = view(
    t,
    await renderBook({
      ...book,
      credit: 'belmont',
      tour: true,
      rows: [{ ...book.rows[1], t: 12 }, book.rows[0], { ...book.rows[2], t: 4000 }]
    })
  )
  assert.equal(get('#clip').hidden, true)
  w.location.hash = '#t=3499.8'
  w.dispatchEvent(new w.HashChangeEvent('hashchange'))
  assert.equal(get('#line').textContent, book.rows[0].line)
  assert.equal(get('#clip').getAttribute('href'), 'MightySports-Watch.html#belmont')
  assert.equal(get('#clip').hidden, false)
  get('#forward').click()
  assert.equal(get('#clip').hasAttribute('href'), false)
  get('#kind').value = 'film'
  get('#kind').dispatchEvent(new w.Event('change'))
  assert.equal(get('#list').childElementCount, 1)
  assert.equal(get('#clip').hidden, false)
})

test('복기 예상은 공 위치와 패스 결과를 분리하고 경계 구간과 다른 화면은 건너뛴다', async () => {
  const { quizFor } = await import('../tools/watch-book.mjs')
  const turf = { size: [105, 68], measured: true }
  const before = {
    t: 2,
    scene: 1,
    sport: 'soccer',
    side: 'H',
    board: { ...turf, time: 2, owner: 1, ball: [30, 59] }
  }
  const result = {
    t: 5,
    at: 4,
    sport: 'soccer',
    scene: 1,
    key: 'ball/H/1/2',
    side: 'H',
    reply: { at: 2, before, result: true },
    board: { ...turf, time: 4, ball: [50, 38] }
  }
  const q = quizFor(result)
  assert.deepEqual(q.options, ['중앙', '측면'])
  assert.equal(q.actual, 0)
  result.board.ball = [50, 52]
  assert.equal(quizFor(result), undefined)
  result.board.ball = [50, 60]
  assert.equal(quizFor(result).actual, 1)
  assert.equal(quizFor({ ...result, scene: 2 }), undefined)
  assert.equal(quizFor({ ...result, board: { ...result.board, measured: false } }), undefined)
  assert.equal(quizFor({ ...result, board: { ...result.board, time: 6 } }), undefined)
  result.key = 'p/pass/3'
  result.reply.release = { owner: 1, side: 'H', contact: 2.1, received: 3, length: 25, short: 14, long: 20 }
  assert.deepEqual(quizFor(result).options, ['짧게', '길게'])
  assert.equal(quizFor(result).actual, 1)
  result.reply.release.length = 17
  assert.equal(quizFor(result), undefined)
  result.reply.release.length = 30
  result.reply.release.contact = 1
  assert.equal(quizFor(result), undefined)
})

test('복기 예상에서 먼저 고른 뒤 연결된 근거만 열고 선택을 바꿀 수 없다', async (t) => {
  const book = collectBook(courtDemo('basketball'))
  const question = book.rows.find((r) => r.quiz)
  assert.equal(question.quiz.options[0], 'A3')
  const answer = book.rows[question.answer]
  const { w, get } = view(t, await renderBook(book))
  get('#kind').value = 'quiz'
  get('#kind').dispatchEvent(new w.Event('change'))
  assert.equal(get('#prompt').hidden, false)
  assert.ok(!get('#story').textContent.includes(answer.line))
  assert.ok(!get('#story').textContent.includes('관측 결과'))
  const other = get('#pick1')
  const original = get('#pick0')
  other.click()
  assert.equal(get('#line').textContent, answer.line)
  assert.match(get('#verdict').textContent, /내 예상 · 다른 동료/)
  assert.match(get('#verdict').textContent, /관측 결과 · A3/)
  get('#question').click()
  assert.equal(get('#pick0').disabled, true)
  original.click()
  assert.equal(get('#line').textContent, question.line)
  get('#answer').click()
  assert.match(get('#verdict').textContent, /내 예상 · 다른 동료/)
})

test('답을 먼저 본 뒤 질문으로 돌아왔다면 이전 결과를 내 예상으로 기록할 수 없다', async (t) => {
  const book = collectBook(courtDemo('basketball'))
  const { get } = view(t, await renderBook(book))
  get('#answer').click()
  assert.match(get('#verdict').textContent, /관측 결과/)
  assert.doesNotMatch(get('#verdict').textContent, /내 예상/)
  get('#question').click()
  assert.ok(get('#pick1').disabled)
  assert.match(get('#context').textContent, /이미 결과를 본/)
})
