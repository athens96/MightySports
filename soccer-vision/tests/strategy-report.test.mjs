import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { JSDOM } from 'jsdom'
import { empty, validate } from '../web/match.mjs'
import { transitionDemo, wingDemo } from '../web/transition-demo.mjs'
import { markRun, wingIndex } from '../web/runs.mjs'
import { strategyReview, strategyHTML } from '../web/strategy-report.mjs'
const demo = () => validate(JSON.parse(readFileSync(new URL('../web/demo.json', import.meta.url))))
test('여러 카메라의 같은 T 번호를 합치지 않고 시각 경계에서 한 번만 연결을 집계한다', () => {
  const game = wingDemo()
  const ed = empty()
  const reference = structuredClone(game)
  const { data, detail } = strategyReview(game, ed, { width: 3.6 })
  const home = data.clubs.H
  assert.equal(home.passes.count, 2)
  assert.equal(home.runs.total, 3)
  assert.equal(home.runs.observedLinks, 2)
  assert.equal(home.runs.served, 1)
  assert.equal(home.connections.length, 2)
  assert.deepEqual(
    home.connections.map((x) => [x.scene, x.from, x.to, x.count]),
    [
      [1, 1, 2, 1],
      [2, 1, 3, 1]
    ]
  )
  assert.equal(home.passes.players.filter((p) => p.id === 1).length, 2)
  assert.equal(home.intervals[0].passes, 1)
  assert.equal(
    home.intervals.reduce((n, q) => n + q.passes, 0),
    2
  )
  assert.equal(
    home.intervals.reduce((n, q) => n + q.runs, 0),
    3
  )
  assert.equal(data.clubs.A.passes.count, 0)
  assert.equal(detail.H.legs.length, 2)
  assert.deepEqual(game, reference)
  const before = strategyReview(game, ed, { until: 3.59 }).data
  assert.equal(before.clubs.H.passes.count, 0)
  assert.equal(before.clubs.H.runs.observedLinks, 0)
  assert.equal(before.clubs.H.runs.total, 1)
  assert.equal(before.quality.frames, 36)
  assert.equal(JSON.stringify(before).includes('상대 소유 확인'), false)
  assert.throws(() => strategyReview(game, ed, { width: -4 }))
})
test('사후 보류와 전환 결과는 판독 시점에 맞춰 반영하고 누락을 분모에서 뺀다', () => {
  const game = transitionDemo(),
    ed = empty()
  const at = (t) => strategyReview(game, ed, { until: t }).data.clubs.H
  assert.equal(at(2.19).losses.total, 0)
  const early = at(3.5)
  assert.equal(early.losses.pending, 1)
  assert.equal(early.losses.decided, 0)
  assert.equal(early.losses.regained, 0)
  const end = at(26.3)
  assert.equal(end.losses.decided, 2)
  assert.equal(end.losses.regained, 1)
  assert.equal(end.losses.held, 1)
  assert.equal(end.losses.prior.assessed, 3)
  assert.equal(end.losses.prior.space, 3)
  assert.equal(end.losses.prior.travel, 3)
  assert.ok(end.cues.every((q) => q.at <= 26.3))
  const wings = wingDemo()
  markRun(ed, wings.settings, wingIndex(wings, ed, 'H')(3)[0], 'hold', '검토 보류')
  const p = strategyReview(wings, ed).data.clubs.H
  assert.equal(p.runs.total, 2)
  assert.equal(p.runs.held, 1)
  assert.equal(p.runs.served, 0)
})
test('리포트는 시작 이후의 저장 근거와 메모만 표시하고 스크립트나 경기 원본을 삽입하지 않는다', () => {
  const game = demo(),
    ed = empty()
  game.settings.home = '</title><img src=x>'
  ed.final = [1, 0]
  ed.reviews = [
    { side: 'A', at: 19, tag: 'good', text: '짧은 연결 <script>alert(9)</script>' },
    { side: 'A', at: 22, tag: 'watch', text: '이후 장면 메모' }
  ]
  const a = strategyReview(game, ed, { until: 19.8 }).data
  assert.equal(a.final, null)
  assert.ok(a.clubs.A.passes.count >= 2)
  assert.ok(a.clubs.A.passes.players.some((q) => q.id === 91 && q.receivingSamples >= 1))
  assert.equal(a.clubs.A.connections.filter((p) => p.from === 77 && p.to === 91).length, 1)
  assert.equal(a.clubs.A.connections.filter((p) => p.from === 91 && p.to === 77).length, 1)
  const content = strategyHTML(a)
  const doc = new JSDOM(content).window.document
  assert.equal(doc.querySelectorAll('script,img,link,iframe,video,object').length, 0)
  assert.equal(doc.querySelectorAll('[data-team]').length, 2)
  assert.match(doc.body.textContent, /짧은 연결 <script>/)
  assert.doesNotMatch(doc.body.textContent, /이후 장면 메모|NaN|undefined|Infinity/)
  assert.match(doc.body.textContent, /수비열/)
  assert.ok(doc.querySelector('svg[aria-label*=연결]'))
  const full = strategyReview(game, ed).data
  assert.deepEqual(full.final, [1, 0])
  assert.equal(full.clubs.A.notes.length, 2)
})
test('분석 명령에서 양 팀의 전술 파일과 세부 CSV를 만든다', () => {
  const out = mkdtempSync(join(tmpdir(), 'pitchlog-review-'))
  const prefix = join(out, 'review')
  const run = spawnSync(process.execPath, ['tools/report.mjs', 'web/demo.json', '--strategy', '-o', prefix], {
    encoding: 'utf8'
  })
  assert.equal(run.status, 0, run.stderr)
  const get = (ext) => readFileSync(prefix + '-strategy' + ext, 'utf8')
  assert.match(get('.html'), /경기 전술 리포트/)
  assert.equal(JSON.parse(get('.json')).clubs.A.team, 'A')
  assert.match(get('-H-wings.csv'), /추월/)
  assert.match(get('-H-controls.csv'), /최대 관측 간격/)
  assert.match(get('-A-controls.csv'), /판독 시각/)
  assert.match(get('-A-transitions.csv'), /상실 직전/)
  assert.match(get('-A-passes.csv'), /수비열/)
  assert.match(get('-A-styles.csv'), /패스 앤 무브/)
})

test('시대별 전술 후보의 대표 장면과 4개 단서를 남기고 판독 전에는 노출하지 않는다', async () => {
  const { styleCSV } = await import('../web/strategy-report.mjs')
  const r = demo(),
    ed = empty()
  const partial = strategyReview(r, ed, { until: 19.5 })
  assert.equal(
    partial.data.clubs.A.styles.profiles.some((q) => q.id === 'giveGo'),
    false
  )
  const { data, detail } = strategyReview(r, ed, { until: 19.8 })
  const q = data.clubs.A.styles.profiles.find((v) => v.id === 'giveGo')
  assert.equal(q.solo, 1)
  assert.equal(q.shared, 0)
  assert.equal(q.era, '고전')
  assert.equal(q.example.at, 19.6667)
  assert.equal(q.example.criteria.length, 4)
  assert.equal(q.example.criteria.filter((c) => c.pass).length, 4)
  assert.match(q.example.criteria[0].fact, /T91 → T77 → T91/)
  assert.equal(detail.A.styles.length, 1)
  assert.match(styleCSV(detail.A.styles), /이동/)
  assert.match(strategyHTML(data), /전술 유형별 근거/)
  assert.match(strategyHTML(data), /패스 앤 무브/)
  assert.equal(strategyReview(r, ed).data.clubs.A.styles.profiles.find((q) => q.id === 'giveGo').solo, 1)
})

test('공동 1순위를 단독으로 뽑지 않고, 각 유형에서 가장 강한 시점의 단서를 표시한다', async () => {
  const { summarizeStyles } = await import('../web/strategy-report.mjs')
  const evidence = (id, n) => ({
    id,
    criteria: Array.from({ length: 4 }, (_, i) => ({ pass: i < n, label: '요건', fact: '단서 ' + id }))
  })
  const rows = [
    [1, ['giveGo', 'wing'], 3],
    [2, ['wing'], 4],
    [4, ['giveGo'], 3]
  ].map(([known, ids, score]) => ({
    scene: 2,
    team: 'H',
    known,
    score,
    choices: ids.map((id) => evidence(id, score))
  }))
  const q = summarizeStyles(rows)
  assert.equal(q.plays, 3)
  assert.equal(q.tied, 1)
  for (const v of q.profiles) {
    assert.equal(v.solo, 1)
    assert.equal(v.shared, 1)
  }
  assert.equal(q.profiles.find((v) => v.id === 'wing').example.at, 2)
  assert.equal(q.profiles.find((v) => v.id === 'giveGo').example.at, 4)
})

test('현재까지 적용한 공격 방향과 해제를 리포트에서 팀별로 구별한다', () => {
  const d = demo(),
    ed = empty()
  ed.periodDirections = [
    { at: 10, period: '전반', side: 'H', direction: -1 },
    { at: 21, period: '전반', side: 'H', direction: 0 }
  ]
  const data = strategyReview(d, ed, { until: 19.8 }).data
  assert.equal(data.directions.length, 1)
  assert.equal(data.directions[0].home, -1)
  assert.equal(data.directions[0].away, 1)
  assert.match(strategyHTML(data), /방향 지정 내역/)
  assert.equal(strategyReview(d, ed).data.directions[1].home, 0)
})

test('추가 검토 화면과 전술 리포트는 소유 근거와 누락 원인을 판독 뒤에만 공개한다', () => {
  const r = transitionDemo()
  r.events.shift()
  r.frames[18].b = []
  const early = strategyReview(r, empty(), { until: 1.99 })
  assert.deepEqual(early.data.clubs.H.controls.windows, [])
  const final = strategyReview(r, empty(), { until: 6 })
  const [p] = final.data.clubs.H.controls.windows
  assert.equal(p.evidence.reason, 'missing')
  assert.equal(p.evidence.missing, 1)
  assert.deepEqual([p.from, p.to], [1, 51])
  assert.equal(final.data.clubs.H.controls.open, 1)
  assert.equal(final.data.clubs.H.controls.interrupted, 1)
  assert.match(strategyHTML(final.data), /미관측·급변 1건/)
  assert.equal(final.data.clubs.H.losses.total, 0)
  assert.equal(final.data.clubs.A.controls.open, 0)
  assert.match(strategyHTML(final.data), /공 미관측 1장/)
  assert.doesNotMatch(strategyHTML(early.data), /공 미관측 1장/)
})
