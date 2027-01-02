/** Build an offline reading of the regular spectator feed, using only observed plays. */
import { motionCredits } from '../web/sport-credits.mjs'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { auditRecord } from './watch-audit.mjs'
import { comparisonArea, comparisonStart, routeOverlay } from '../web/watch-map.mjs'
import { repeatedPlays } from '../web/watch-repeat.mjs'

const local = (file) => new URL(file, import.meta.url)
const digest = (bytes) => createHash('sha256').update(bytes)
const belmont = 'd739f4e7a9691ac9f30beed06c16f117f6316be083aa70b4f6212b946d0e49b6'

function picture(cue, limit) {
  if (!cue?.board) return
  const { board, sport, sides, mapLabel } = cue
  if (!Number.isFinite(board.time) || board.time > limit + 0.00001) return
  return { board, sport, sides, mapLabel, t: board.time }
}

// Post-match questions only. A ball which reappears in another part of
// the pitch says nothing about the receiving player's identity.
export function quizFor(c) {
  const r = c.reply,
    from = r?.before,
    a = from?.board,
    b = c.board
  if (
    !a ||
    !b ||
    from.sport !== c.sport ||
    from.scene !== c.scene ||
    from.period !== c.period ||
    from.t !== r.at ||
    !(a.time <= r.at && r.at < b.time && b.time <= c.t && r.at < c.at && c.at <= c.t)
  )
    return
  const d = r.delivery
  if (
    d &&
    d.step === 1 &&
    d.owner != null &&
    d.owner === a.owner &&
    d.side === from.side &&
    d.to != null &&
    d.to !== d.owner &&
    r.at <= d.contact &&
    d.contact < d.received &&
    d.received <= c.at
  ) {
    const id = a.pins?.find((v) => v.kind === 'option')?.id
    const candidate = a.players?.find((v) => v.id === id && v.side === d.side && !v.unstable)
    if (candidate && id !== d.owner && d.matched === (id === d.to)) {
      const title = candidate.label || '짚은 선수'
      return {
        ask: '첫 패스를 받은 동료는요?',
        options: [title, '다른 동료'],
        actual: d.matched ? 0 : 1,
        proof: '처음 표시한 패스 후보와 받은 선수를 비교했어요.'
      }
    }
  }
  if (c.sport !== 'soccer' || a.screen || b.screen || [a, b].some((v) => v.size[0] !== 105 || v.size[1] !== 68))
    return
  const p = r.release
  if (
    p &&
    p.owner != null &&
    p.owner === a.owner &&
    p.side === from.side &&
    r.at <= p.contact &&
    p.contact < p.received &&
    p.received <= c.at &&
    p.length > 0 &&
    p.length < 126 &&
    p.short < p.long &&
    (p.length <= p.short || p.length >= p.long)
  ) {
    return {
      ask: '여기서 패스를 얼마나 멀리 보냈을까요?',
      options: ['짧게', '길게'],
      actual: p.length <= p.short ? 0 : 1,
      proof: `두 선수 사이 약 ${p.length.toFixed(1)}m · ${p.short}m 이하를 짧게, ${p.long}m 이상을 길게 봅니다.`
    }
  }
  const g = c.groupMeasure
  if (
    r.result &&
    ['width', 'depth'].includes(g?.kind) &&
    g.from === a.time &&
    g.until === b.time &&
    g.teams?.length === 2 &&
    g.teams.every((ids) => ids.length === 1) &&
    Math.abs(g.after - g.before) >= 4
  ) {
    return {
      ask: '두 선수의 ' + (g.axis ? '좌우' : '앞뒤') + ' 간격은 어떻게 달라졌을까요?',
      options: ['좁아짐', '벌어짐'],
      actual: g.after < g.before ? 0 : 1,
      proof: `같은 두 선수의 간격 · ${g.before.toFixed(1)}m → ${g.after.toFixed(1)}m`
    }
  }
  if (!r.result || !/^ball(?:-zone)?\//.test(c.key) || !a.measured || !b.measured) return
  if ([a, b].some((v) => !v.ball || !(v.ball[0] >= 0 && v.ball[0] <= 105 && v.ball[1] >= 0 && v.ball[1] <= 68)))
    return
  const lateral = Math.abs(b.ball[1] - 34)
  if (Math.abs(lateral - 17) < (c.approximate ? 3 : 2)) return
  return {
    ask: '다음에 공이 확인된 곳은요?',
    options: ['중앙', '측면'],
    actual: lateral < 17 ? 0 : 1,
    hint: '경기장 폭의 가운데 절반을 중앙으로 봅니다.',
    proof: '공이 다시 보인 위치만 비교했어요. 패스 여부나 받는 사람은 알 수 없어요.'
  }
}

// Reconstruct the same disclosure order as continuous play. The line can
// appear later than the observation it describes, particularly after a pass.
export function collectBook(record, { team = '', level = 'all', maxSeconds } = {}) {
  if (!['all', 'key'].includes(level)) throw Error('해설 빈도는 all 또는 key를 사용하세요.')
  const rows = [],
    memory = repeatedPlays(),
    index = new Map()
  const labels = new Map()
  let shown
  const report = auditRecord(record, {
    team,
    level,
    maxSeconds,
    onFrame: (c) => {
      shown = c.t
    },
    onCue: ({ cue: c, tone }) => {
      const current = rows.length
      const pair = memory.record(c, shown)
      const { before, first, last } = comparisonStart(c)
      const sides = c.sides?.map(({ name, id, color }) => ({ name, id, color })) || []
      for (const s of sides) labels.set(s.id, s.name)
      const story = c.sport === 'soccer' && !c.reply && c.playStory
      const stage = story?.result ? 'goal' : story?.attempt || story?.candidate ? 'attempt' : undefined
      const details = stage ? story : c
      const angles = stage ? ['good', 'caution', 'opposition', 'next'] : ['good', 'caution', 'next']
      const row = {
        t: shown,
        at: c.at ?? c.t,
        period: c.period,
        clock: c.clock,
        score: c.score,
        phase: c.phase,
        state: c.state,
        side: c.side,
        sides,
        source: c.source,
        line: c[tone],
        tone,
        facts: c.facts,
        duel: c.duel,
        stage,
        steps: stage ? story.steps : undefined,
        also: angles.filter((k) => details[k] && details[k] !== c[tone]).map((k) => [k, details[k]]),
        now: picture(c, shown),
        before: picture(before, shown),
        first,
        last,
        overlay: picture(routeOverlay(c), shown),
        area: comparisonArea(c),
        reply: c.reply?.topic,
        screen: !!c.board?.screen
      }
      const key = (time) => JSON.stringify([c.period, c.scene, time])
      if (c.reply) {
        const j = index.get(key(c.reply.at))
        if (j != null && rows[j].answer == null && rows[j].t < shown) {
          rows[j].answer = current
          row.question = j
          rows[j].quiz = quizFor(c)
        }
      }
      if (pair) {
        const { cue, title, change } = pair
        const prior = cue.repeat.before
        const origin = rows.findLastIndex((r) => r.side === c.side && r.period === c.period && r.t === prior.t)
        if (origin !== -1) row.repeat = { origin, title, change, hint: cue.next, before: picture(prior, shown) }
      }
      index.set(key(c.t), current)
      rows.push(row)
    }
  })
  if (report.invalid || report.cues !== rows.length) throw Error('공개 순서를 확인할 수 없는 기록입니다.')
  if (!rows.length) throw Error('선택한 구간과 팀에 표시할 해설이 없습니다.')
  return {
    sport: report.sport,
    team,
    level,
    start: report.start,
    end: report.end,
    labels: Array.from(labels),
    rows
  }
}

export async function renderBook(book) {
  const [html, css, bundle] = await Promise.all([
    readFile(local('watch-book.html'), 'utf8'),
    readFile(local('watch-book.css'), 'utf8'),
    build({
      entryPoints: [fileURLToPath(local('watch-book-ui.mjs'))],
      bundle: true,
      format: 'iife',
      target: 'es2022',
      write: false,
      charset: 'utf8',
      minify: true
    })
  ])
  const js = bundle.outputFiles[0].text
  const safe = JSON.stringify(book).replaceAll('<', '\\u003c').replaceAll('&', '\\u0026')
  return html
    .replace('</footer>', () => motionCredits + '</footer>')
    .replace('STYLE_HASH', digest(css).digest('base64'))
    .replace('CODE_HASH', digest(js).digest('base64'))
    .replace('/*STYLE*/', () => css)
    .replace('/*CODE*/', () => js)
    .replace('/*BOOK*/', () => safe)
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      team: { type: 'string' },
      level: { type: 'string' },
      'with-tour': { type: 'boolean' }
    }
  })
  const [src, dest] = positionals
  if (positionals.length !== 2 || !/\.html$/i.test(dest))
    throw Error('node tools/watch-book.mjs [--team H] [--level all|key] 경기.json 복기.html')
  const bytes = await readFile(src)
  const data = src.endsWith('.gz') ? gunzipSync(bytes, { maxOutputLength: 512 * 1024 * 1024 }) : bytes
  const book = collectBook(JSON.parse(data), values)
  if (digest(data).digest('hex') === belmont) book.credit = 'belmont'
  if (values['with-tour']) {
    if (!book.credit) throw Error('영상 장면 연결은 검증한 벨몬트 관전 예시에서만 지원합니다.')
    book.tour = true
  }
  await writeFile(dest, await renderBook(book), { flag: 'wx' })
  console.log(
    `${book.rows.length}개 해설 · ${book.rows.filter((r) => r.question != null).length}개 후속 설명 · ${book.rows.filter((r) => r.repeat).length}개 반복 장면`
  )
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main().catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
