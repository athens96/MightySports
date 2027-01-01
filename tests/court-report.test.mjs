import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { portableCourt, buildSummary } from '../tools/court-report.mjs'
import { courtDemo } from '../web/court-demos.mjs'

test('a standalone report opens its intended match without a server and treats text as data', async (t) => {
  const d = courtDemo('tennis', 'doubles')
  d.teams[0] = '</script><img src=x onerror=alert(1)>'
  d.notes.push({ t: 6, text: '$& </script> 위험한 텍스트' })
  const html = await portableCourt(d)
  assert.doesNotMatch(html, /(?:href|src)="(?:https?:|\.\/)/)
  assert.ok(!html.includes(d.teams[0]))
  const dom = new JSDOM(html, {
    url: 'file:///review.html',
    runScripts: 'dangerously',
    beforeParse(w) {
      w.HTMLCanvasElement.prototype.getContext = () => null
      w.HTMLMediaElement.prototype.pause = w.HTMLMediaElement.prototype.load = () => {}
    }
  })
  t.after(() => dom.window.close())
  const doc = dom.window.document
  await dom.window.courtDesk.ready
  assert.equal(doc.getElementById('teamA').textContent, 'A · ' + d.teams[0])
  assert.ok(doc.getElementById('load').hidden)
  assert.equal(doc.querySelectorAll('img').length, 0)
  assert.match(doc.getElementById('sourceTag').textContent, /복식/)
  doc.querySelector('[data-panel="review"]').click()
  assert.ok(doc.getElementById('insight').textContent.includes('$& </script>'))
})

test('summary includes both sides and separates personal annotations from automatic candidates', () => {
  const d = courtDemo('basketball')
  const initial = buildSummary(d)
  assert.equal(initial.sport, 'basketball')
  assert.equal(initial.samples, 480)
  assert.equal(initial.teams.length, 2)
  assert.ok(initial.teams[0].kinds.kickout >= 1)
  assert.equal(initial.kept, 0)
  assert.equal(initial.teams[0].players.length, 5)
  assert.equal(initial.teams[0].phases.length, 1)
  assert.equal(initial.teams[0].phases[0].until, d.frames.at(-1).t)
  assert.ok(initial.teams[0].plan.rows.every((r) => r.ratio == null || r.ratio <= 1))
})

test('tennis report counts only observed exchanges and separates replies from serve directions', () => {
  const summary = buildSummary(courtDemo('tennis'))
  const a = summary.teams[0].rally
  assert.equal(a.total, 8)
  assert.equal(a.serves, 1)
  assert.equal(a.choices, 7)
  assert.ok(a.recoveries > 0)
  assert.ok(a.cross + a.line + a.middle === a.choices)
  assert.ok(a.changed <= a.compared)
  assert.equal(buildSummary(courtDemo('tennis', 'doubles')).teams[1].rally.recoveries, 0)
})

for (const sport of ['basketball', 'tennis'])
  test(
    sport + ' · the match report and command line use the same data, with an as-of cutoff for all tables',
    async () => {
      const { chronicle } = await import('../web/court-analysis.mjs')
      const data = courtDemo(sport)
      data.notes.push({ t: 17, text: '나중 메모' })
      const h = chronicle(data)
      const early = buildSummary(data, h, undefined, { until: 4 })
      assert.equal(early.until, 4)
      assert.equal(early.notes, 0)
      assert.equal(early.teams.length, 2)
      assert.ok(early.teams.every((p) => p.phases.every((q) => q.until <= 4)))
      assert.ok(early.teams.every((p) => p.players.every((q) => q.lastAt <= 4)))
      assert.equal(early.pending, h.events.filter((e) => e.known <= 4).length)
      assert.ok(early.samples < buildSummary(data).samples)
    }
  )

test('a cached full summary cannot expose later notes or players in a partial or reviewed-only report', async () => {
  const { chronicle, inspectCourt } = await import('../web/court-analysis.mjs')
  const data = courtDemo('basketball')
  data.notes.push({ t: 10, text: '후반 지시' })
  const h = chronicle(data)
  const cached = inspectCourt(h)
  const early = buildSummary(data, h, cached, { until: 3 })
  assert.equal(early.notes, 0)
  assert.equal(early.samples, inspectCourt(h, 3).coverage.samples)
  assert.deepEqual(early, buildSummary(data, h, undefined, { until: 3 }))
  assert.deepEqual(
    buildSummary(data, h, cached, { confirmed: true }),
    buildSummary(data, h, undefined, { confirmed: true })
  )
})

for (const sport of ['basketball', 'tennis'])
  test(
    sport + ' · only the public example bundles its muted video, offline camera switch and planning desk',
    async (t) => {
      const { portableExample } = await import('../tools/court-report.mjs')
      const { readFile } = await import('node:fs/promises')
      const { createHash } = await import('node:crypto')
      assert.equal(typeof portableExample, 'function')
      const hash = (b) => createHash('sha256').update(b).digest('hex')
      const files = sport === 'basketball' ? ['teamtrack', 'overview'] : ['davis']
      let html = await portableExample(sport, { t: 5.1 })
      // Verify every MP4 byte; feed the DOM short distinct stand-ins instead
      // of allocating a parse5 node per base64 character.
      const pattern = /<script type="application\/octet-stream" id="clip-([a-z]+)">([A-Za-z0-9+/=]+)<\/script>/g
      const seen = []
      const durations = []
      for (const match of html.matchAll(pattern)) {
        const id = match[1]
        const video = await readFile(new URL('../web/court-' + id + '.mp4', import.meta.url))
        assert.equal(hash(Buffer.from(match[2], 'base64')), hash(video))
        durations.push(
          JSON.parse(await readFile(new URL('../web/court-' + id + '.json', import.meta.url))).duration
        )
        seen.push(id)
      }
      assert.deepEqual(seen, files)
      html = html.replace(
        pattern,
        (_, name) =>
          '<script type="application/octet-stream" id="clip-' +
          name +
          '">' +
          Buffer.from(name).toString('base64') +
          '</script>'
      )
      const load = [],
        removed = []
      const dom = new JSDOM(html, {
        url: 'file:///경기.html',
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        beforeParse(w) {
          w.fetch = () => {
            throw Error('offline example must not fetch')
          }
          w.URL.createObjectURL = (b) => {
            load.push(b)
            return 'blob:movie' + load.length
          }
          w.URL.revokeObjectURL = (key) => removed.push(key)
          w.HTMLCanvasElement.prototype.getContext = () => null
          const media = w.HTMLMediaElement.prototype
          media.pause = () => {}
          media.load = function () {
            if (this.hasAttribute('src')) queueMicrotask(() => this.dispatchEvent(new w.Event('loadeddata')))
          }
          Object.defineProperties(media, {
            currentTime: {
              get() {
                return this.time || 0
              },
              set(n) {
                this.time = n
                queueMicrotask(() => this.dispatchEvent(new w.Event('seeked')))
              }
            },
            duration: { get: () => durations[load.length - 1] },
            readyState: { get: () => 4 },
            videoWidth: { get: () => 1280 },
            videoHeight: { get: () => 720 }
          })
        }
      })
      t.after(() => dom.window.close())
      const doc = dom.window.document,
        $ = (id) => doc.getElementById(id)
      const app = dom.window.courtDesk
      await app.ready
      assert.equal($('video').src, 'blob:movie1')
      assert.equal(load[0].size, files[0].length)
      assert.equal($('video').muted, true)
      assert.equal($('video').currentTime, 5.1)
      assert.equal($('videoCredit').hidden, false)
      assert.equal($('movieExample').hidden, false)
      assert.equal($('load').hidden, true)
      assert.equal($('screen').hidden, true)
      assert.equal($('recheckVideo').hidden, true)
      if (files.length === 2) {
        await $('angleTop').onclick()
        assert.equal($('video').src, 'blob:movie2')
        assert.equal($('video').currentTime, 5.1)
        assert.equal(load[1].size, files[1].length)
        assert.deepEqual(removed, ['blob:movie1'])
      }
      for (const id of ['flat', 'tilt', 'follow', 'real']) $(id).click()
      $('coachToggle').click()
      doc.querySelector('[data-coach="edit"]').click()
      assert.ok($('placeTeam'))
      $('report').click()
      $('reportAll').click()
      assert.match($('reportContent').textContent, /계획 이행/)
      $('closeReport').click()
      await app.open({ view: 'demo' })
      assert.equal(removed.length, files.length)
      const privatePage = await portableCourt(courtDemo(sport))
      assert.ok(!privatePage.includes('id="clip-'))
    }
  )
