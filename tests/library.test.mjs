import test from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { clock, rows, inspectFile, library, indexAt, replayData, findScene, timelineCSV } from '../web/library.mjs'
import { parseRoute } from '../web/desks.mjs'
import { game, foot, bb, media, parsers, dataFile, moduleAt } from './fixtures.mjs'

test('프리킥 후보와 득점 경기의 점수를 구별하고 확정 시각을 초로 표시한다', async () => {
  const kick = await inspectFile(media(foot, 'kick.json'), parsers)
  assert.equal(kick.sport, 'soccer')
  assert.match(kick.subtitle, /미확인/)
  assert.equal(kick.milestones.length, 1)
  assert.equal(kick.milestones[0].at, 3.7)
  assert.equal(kick.milestones[0].value, 'T2')
  const demo = await inspectFile(media(foot, 'demo.json'), parsers)
  assert.match(demo.title, /에버턴.*옥스퍼드/)
  assert.match(demo.subtitle, /관측 점수 4 – 0/)
  assert.equal(demo.milestones.filter((v) => v.name.startsWith('골')).length, 4)
  assert.ok(demo.milestones.every((v) => v.at >= 0 && v.at <= demo.duration))
})

test('베네수엘라 실측 경기의 원정·홈과 종료 자막 추정을 유지한다', async () => {
  for (const [key, score, plays] of [
    ['league', '2 – 5', 72],
    ['marineros', '5 – 6', 79]
  ]) {
    const d = await game(key)
    const entry = await inspectFile(dataFile(d), parsers)
    assert.equal(entry.sport, 'baseball')
    assert.equal(entry.title, d.teams.away + ' vs ' + d.teams.home)
    assert.ok(entry.subtitle.includes(score))
    assert.ok(entry.subtitle.includes('종료 자막 추정'))
    assert.ok(entry.subtitle.includes(String(plays)))
    assert.equal(entry.milestones[0].at, d.events[0].confirmed / 1000)
    assert.equal(entry.duration, d.recording.durationMs / 1000)
    assert.equal(entry.milestones.at(-1).value, score)
    assert.equal(entry.milestones.at(-1).at, d.scorecard.final.captionMs / 1000)
    if (key === 'marineros') assert.equal(entry.milestones.at(-2).value, '5 – 5')
  }
})
test('야구 타석별 참고 기록은 녹화 길이와 미관측 시각을 만들어내지 않는다', async () => {
  const { ks5 } = await moduleAt(bb, 'ks5.mjs')
  const summary = await inspectFile(dataFile(ks5), parsers)
  assert.ok(summary.title.startsWith(ks5.game.away))
  assert.equal(summary.duration, null)
  assert.equal(clock(summary.duration), '–')
  assert.match(summary.subtitle, /참고 경기표/)
})
test('종목 혼합, 미완성, 잘못된 JSON과 크기 초과 거부', async () => {
  for (const d of [
    null,
    {},
    { frames: [], settings: {} },
    { sourceMs: 5 },
    { frames: [], settings: {}, sourceMs: 0 },
    { game: {} }
  ])
    await assert.rejects(inspectFile(dataFile(d), parsers))
  await assert.rejects(inspectFile(new File(['{'], 'test.json'), parsers), /JSON/)
  await assert.rejects(inspectFile({ size: 651 * 1024 ** 2 }, parsers), /650MB/)
  await assert.rejects(inspectFile({ size: 33 * 1024 ** 2, text: async () => '{"sourceMs":1}' }, parsers), /32MB/)
})
test('보관함은 원본 JSON과 색인을 같은 트랜잭션에 저장하고 재실행해도 보존한다', async () => {
  const factory = new IDBFactory()
  const db = await library(factory)
  const f = media(foot, 'kick.json')
  const info = await inspectFile(f, parsers)
  const id = await db.save(info, f)
  assert.equal((await db.all())[0].id, id)
  db.close()
  const next = await library(factory)
  const original = await next.file(id)
  assert.equal(await original.text(), await f.text())
  assert.equal((await next.all()).length, 1)
  assert.deepEqual(await inspectFile(original, parsers), info)
  await assert.rejects(next.save(info, { bad: () => {} }))
  assert.equal((await next.all()).length, 1)
  await next.remove(id)
  assert.equal((await next.all()).length, 0)
  assert.equal(await next.file(id), undefined)
  next.close()
})
test('공통 기록실 필터 및 시간 서식과 허용된 바로가기', () => {
  const catalog = {
    review: { id: 'review', home: 'H', away: 'A', video: true },
    matches: [{ id: 'camera', home: 'X', away: 'Y', created: 1234, complete: false }]
  }
  const local = [{ id: 'id', sport: 'baseball', created: 1235000 }]
  assert.deepEqual(
    rows(catalog, local)
      .slice(0, 3)
      .map((r) => r.id),
    ['id', 'camera', 'review']
  )
  assert.equal(rows(catalog, local, 'baseball').length, 3)
  assert.ok(rows(catalog, local, 'soccer').every((o) => o.sport === 'soccer'))
  assert.equal(clock(3599.999, true), '1:00:00.0')
  assert.equal(clock(5578.633, true), '1:32:58.6')
  assert.deepEqual(parseRoute('#soccer/kick'), { sport: 'soccer', view: 'kick', t: 2.9, asOf: true })
  assert.equal(parseRoute('#soccer/review?t=982.1&asof=1').t, 982.1)
  assert.equal(parseRoute('#baseball/game?id=13197').id, '13197')
  assert.deepEqual(parseRoute('#baseball/file?file=/etc'), { sport: 'baseball' })
  assert.deepEqual(parseRoute('#toString'), { sport: 'home' })
  assert.deepEqual(parseRoute('#https://bad'), { sport: 'home' })
})

const replayLoaders = {
  ...parsers,
  capture: () => moduleAt(bb, 'collection.mjs'),
  clips: () => moduleAt(bb, 'recorded-clips.mjs')
}
test('공통 시뮬레이터에서 슈팅을 이후 시점의 근거로 미리 표시하지 않는다', async () => {
  const { frames } = await replayData({ sport: 'soccer' }, media(foot, 'kick.json'), replayLoaders)
  const seek = (t) => frames[indexAt(frames, t)]
  assert.equal(seek(1), undefined)
  assert.equal(seek(2.8).stats[0], 0)
  assert.deepEqual(seek(2.9).stats, [1, 0, 0])
  assert.equal(seek(3.699).stats[1], 0)
  assert.equal(seek(3.7).stats[1], 1)
  const shot = seek(3.7).items.find((x) => x.shot)
  assert.equal(shot.at, 2.8)
  assert.equal(shot.time, 3.7)
  assert.equal(seek(7).score, null)
  const demo = (await replayData({ sport: 'soccer' }, media(foot, 'demo.json'), replayLoaders)).frames
  assert.equal(demo[indexAt(demo, 12.5)].score, null)
  assert.deepEqual(demo[indexAt(demo, 13.167)].score, [1, 0])
  assert.deepEqual(demo.at(-1).score, [4, 0])
})
test('야구 관측은 동시에 확인된 정보를 묶고 끝내기 자막 전에는 5–5를 유지한다', async () => {
  const item = { sport: 'baseball', view: 'game', id: '13197' }
  const { frames } = await replayData(item, null, replayLoaders)
  assert.ok(frames.every((f, i) => i === 0 || f.time > frames[i - 1].time))
  assert.ok(frames.every((f) => f.items.every((e) => e.time === f.time)))
  assert.deepEqual(frames[indexAt(frames, 11720.749)].score, [5, 5])
  assert.deepEqual(frames[indexAt(frames, 11720.75)].score, [5, 6])
  assert.ok(frames.at(-1).stats[0] > 250)
  assert.equal(frames[0].stats[0], 0)
})

test('장면 이동은 이전·다음 시점과 시점 사이를 구분하며 집계를 그대로 둔다', async () => {
  const { frames } = await replayData({ sport: 'soccer' }, media(foot, 'kick.json'), replayLoaders)
  const t = findScene(frames, 0, 'touch')
  const s = findScene(frames, 0, 'shot')
  assert.equal(frames[t].time, 2.9)
  assert.equal(frames[s].time, 3.7)
  assert.deepEqual(frames[s].stats, [1, 1, 0])
  assert.equal(findScene(frames, 3.7, 'touch', -1), t)
  assert.equal(findScene(frames, 2.901, 'touch', -1), t)
  assert.equal(findScene(frames, 2.9, 'touch', -1), -1)
  assert.equal(findScene(frames, 2.9, 'touch'), -1)
  assert.equal(findScene(frames, 10, 'goal', -1), -1)
  assert.equal(findScene(frames, 0, 'shot', -1), -1)
  assert.equal(findScene([], 0, 'goal'), -1)
  const log = timelineCSV('soccer', { frames }, 3.69)
  assert.doesNotMatch(log, /슈팅/)
  assert.match(log, /접촉 후보/)
  assert.match(timelineCSV('soccer', { frames }), /,2.8,3.7,0.9,,,"슈팅 후보"/)
})
test('동일한 CSV 열에서 두 종목의 점수 방향·영상 시각·수식처럼 보이는 이름을 구별한다', async () => {
  const trace = await replayData({ sport: 'baseball', view: 'game', id: '13197' }, null, replayLoaders)
  const { frames } = trace
  const pitch = findScene(frames, 0, 'pitches')
  assert.ok(pitch > 0)
  assert.equal(frames[pitch].stats[0], 1)
  assert.ok(findScene(frames, frames[pitch].time, 'swings') > 0)
  const csv = timelineCSV('baseball', trace)
  assert.match(csv, /,11720\.75,[^,]*,6,5,/)
  assert.doesNotMatch(timelineCSV('baseball', trace, 11720.749), /,11720\.75,/)
  const example = {
    frames: [
      {
        time: 11720.75,
        score: [5, 6],
        items: [{ at: 11720, time: 11720.75, label: '득점', description: ' =SUM(7,1)\n"이름"' }],
        tags: []
      }
    ]
  }
  assert.match(timelineCSV('soccer', example), /,0.75,5,6,"득점","' =SUM\(7,1\) ""이름"""/)
  assert.equal(timelineCSV('soccer', example).trim().split('\n').length, 2)
})

test('계획·리뷰는 자동 판독과 통계를 바꾸지 않고 수집 재생의 검토 항목으로만 남는다', async () => {
  const file = media(foot, 'demo.json')
  const raw = JSON.parse(await file.text())
  raw.edits = {
    ...(await parsers.soccer()).empty(),
    plans: [{ at: 17.5, side: 'A', kind: 'oneTwo', limit: 3, radius: 4, note: '패스 뒤 침투', targets: [] }],
    reviews: [{ at: 19.8, side: 'A', scene: 2, track: 91, tag: 'good', text: '리턴 때 움직임' }]
  }
  const annotated = dataFile(raw)
  const meta = await inspectFile(annotated, parsers)
  assert.deepEqual(meta.coaching, { at: 19.8, side: 'A' })
  const before = await replayData({ sport: 'soccer' }, file, replayLoaders)
  const after = await replayData({ sport: 'soccer' }, annotated, replayLoaders)
  assert.deepEqual(after.frames, before.frames)
  assert.deepEqual(
    after.reviews.map((n) => n.known),
    [17.5, 19.8]
  )
  assert.match(after.reviews[0].title, /작전 계획.*원투패스/)
  assert.match(after.reviews[1].title, /전술 리뷰.*T91/)
  assert.equal(after.reviews[1].note, '리턴 때 움직임')
  assert.deepEqual(parseRoute('#soccer/demo?t=19.8&coach=1&team=A'), {
    sport: 'soccer',
    view: 'demo',
    asOf: false,
    coach: true,
    t: 19.8,
    team: 'A'
  })
})

test('좌표 재생은 거리 판단에 필요한 투영 방식만 살리고 보정 원본은 포함하지 않는다', async () => {
  const input = JSON.parse(await media(foot, 'demo.json').text())
  input.projection = { method: 'coordinates', private: '보정 파일' }
  const { visual } = await replayData({ sport: 'soccer' }, dataFile(input), replayLoaders)
  assert.deepEqual(visual.projection, { method: 'coordinates' })
})

test('축구 전술판 시점 링크는 알려진 세 시점만 적용한다', () => {
  for (const camera of ['flat', 'tilt', 'follow']) {
    for (const view of ['demo', 'review', 'kick'])
      assert.equal(parseRoute('#soccer/' + view + '?t=7&camera=' + camera).camera, camera)
  }
  for (const route of [
    '#soccer/demo?camera=other',
    '#soccer/new?camera=follow',
    '#soccer/screen?camera=follow',
    '#tennis/video?camera=unavailable',
    '#basketball/video?camera=unavailable',
    '#tennis/new?camera=follow',
    '#basketball/screen?camera=follow'
  ])
    assert.ok(!Object.hasOwn(parseRoute(route), 'camera'))
})

test('다른 세 종목도 영상, 훈련, 기록에서 탭과 카메라를 안전하게 선택한다', () => {
  for (const view of [
    'tennis/video',
    'basketball/video',
    'basketball/demo',
    'tennis/demo',
    'baseball/practice',
    'baseball/game'
  ]) {
    for (const camera of ['tilt', 'flat', 'follow']) {
      assert.equal(parseRoute('#' + view + '?camera=' + camera).camera, camera)
      const route = parseRoute('#' + view + '?coach=1&tab=edit&camera=' + camera)
      assert.equal(route.coach, true, view)
      assert.equal(route.tab, 'edit')
      assert.equal(route.camera, camera)
    }
    for (const tab of ['now', 'players', 'review']) {
      const r = parseRoute('#' + view + '?tab=' + tab)
      assert.equal(r.coach, true)
      assert.equal(r.tab, tab)
    }
    const watch = parseRoute('#' + view + '?watch=1&coach=1&tab=review')
    assert.equal(watch.watch, true)
    assert.ok(!watch.coach && !watch.tab)
    const plain = parseRoute('#' + view + '?tab=__proto__&camera=file')
    assert.ok(!plain.coach && !plain.tab && !plain.camera)
  }
  for (const k of ['baseball/screen', 'tennis/screen', 'basketball/new']) {
    const r = parseRoute('#' + k + '?coach=1&tab=edit&camera=follow')
    assert.ok(!r.coach && !r.tab && !r.camera)
  }
})

test('보관함의 야구 계획은 가장 최근 팀과 적용 시각을 기록한다', async () => {
  const d = await game('league')
  d.analysis.plans = [{ side: 'home', ms: 19000, kind: 'reach', target: 35, limitMs: 500, note: '메모' }]
  const entry = await inspectFile(dataFile(d), parsers)
  assert.deepEqual(entry.coaching, { at: 19, side: 'home' })
  assert.match(entry.details, /전술 기록 1건/)
})

test('코트 기록에서 최근 계획 팀과 적용 시각은 배치나 계획 변경을 따라간다', async () => {
  const { courtDemo } = await import('../web/court-demos.mjs')
  const { setTeamPlan } = await import('../web/court-plan.mjs')
  for (const sport of ['basketball', 'tennis']) {
    const d = courtDemo(sport)
    setTeamPlan(d, 'B', 3, {}, true)
    const entry = await inspectFile(dataFile(d), parsers)
    assert.deepEqual(entry.coaching, { at: 3, side: 'B' })
    assert.match(entry.details, /전술 기록/)
  }
})

test('보관함에서 중계 창을 연결한 코트 기록과 녹화·훈련 기록을 구별한다', async () => {
  const { courtDemo } = await import('../web/court-demos.mjs')
  for (const sport of ['basketball', 'tennis']) {
    const record = courtDemo(sport)
    for (const [source, label] of [['screen', '중계 창 연결'], ['file', '경기 기록'], ['demo', '가상 훈련']]) {
      const entry = await inspectFile(dataFile({ ...record, source }), parsers)
      assert.equal(entry.subtitle.split(' · ')[0], label)
    }
  }
})
