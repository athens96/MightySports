import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { readHangulName, readCompactName } from '../public/hangul-name.mjs'
import { word, wordBank } from '../public/graphics.mjs'

const fonts = GlobalFonts.families.some((f) => f.family === 'Apple SD Gothic Neo')
const people = [
  '홍창기',
  '이재원',
  '박경수',
  '박명근',
  '송영진',
  '오스틴',
  '문보경',
  '박동원',
  '문성주',
  '김현수',
  '오지환',
  '구본혁',
  '신민재',
  '김범석',
  '박해민',
  '안치홍',
  '김태균',
  '채은성',
  '노시환',
  '황영묵',
  '심우준',
  '최재훈',
  '이진영',
  '하주석',
  '이도윤',
  '강백호',
  '황재균',
  '박병호',
  '장성우',
  '심재민',
  '김선빈',
  '원태인',
  '최정',
  '한유섬',
  '장현식',
  '최형우',
  '이재현',
  '구자욱',
  '최지광',
  '김재현',
  '조영진',
  '이재훈',
  '송영인'
]
const names = wordBank(
  createCanvas,
  { batter: true },
  people.map((name, i) => ({ name, slot: 1, no: '', side: 'home' }))
).batter

function label(name, weight, height = 17) {
  const t = createCanvas(200, 60).getContext('2d')

  t.fillStyle = '#e5e1e4'
  t.fillRect(0, 0, 200, 60)
  t.font = weight + " 21px 'Apple SD Gothic Neo',sans-serif"
  t.fillStyle = '#2b2a37'
  t.fillText(name, 4, 28)
  const w = Math.ceil(t.measureText(name).width) + 8
  const n = createCanvas(Math.round(w * (height === 17 ? 0.64 : height / 26)), height).getContext('2d')
  n.drawImage(t.canvas, 0, 6, w, 26, 0, 0, n.canvas.width, height)
  const a = createCanvas(w, 26).getContext('2d')
  a.drawImage(n.canvas, 0, 0, w, 26)

  return word(a.getImageData(0, 0, w, 26))
}

test(
  'compressed Hangul captions compared with and without the printed name in a mixed lineup',
  { skip: !fonts },
  (t) => {
    let hits = 0,
      attempts = 0
    for (const name of people)
      for (const weight of [400, 500, 600, 700, 800, 900]) {
        const input = label(name, weight),
          guess = readHangulName(input, names, 'home', 1)
        attempts++
        if (guess) {
          assert.equal(guess, name)
          hits++
        }
        const rest = names.filter((r) => r.value !== name)
        assert.equal(readHangulName(input, rest, 'home', 1), null, name)
      }
    t.diagnostic(hits + ' / ' + attempts + ' names identified')
    assert.ok(hits > attempts * 0.9)
  }
)

test(
  'a second identical caption, an opposing side or a conflicting number cannot settle a fuzzy name',
  { skip: !fonts },
  () => {
    const a = label('박경수', 700),
      entry = names.find((n) => n.value === '박경수')
    assert.equal(readHangulName(a, names, 'home', 1), '박경수')
    assert.equal(readHangulName(a, names, 'away', 1), null)
    assert.equal(readHangulName(a, names, 'home', 2), null)
    assert.equal(readHangulName(a, names, null, 1), null)
    const ambiguous = [...names, { ...entry, value: '박경순', players: [{ side: 'away', slot: 2 }] }]
    assert.equal(readHangulName(a, ambiguous, 'home', 1), null)
  }
)
test('a roster slot alone cannot turn a blank frame into name evidence', () => {
  assert.equal(readHangulName(null, names, 'home', 1), null)
  assert.equal(readHangulName(label('박경수', 700), [], 'home', 1), null)
})
test(
  'tiny names need separate evidence for each differing syllable, including when the name is missing',
  { skip: !fonts },
  (t) => {
    const pool = [...people, '정해영', '김해영', '정재영', '정현영', '양의지', '공의지', '양석환', '양희지']
    const bank = wordBank(
      createCanvas,
      { pitcher: true },
      pool.map((name) => ({ name, side: 'away', slot: 'P' }))
    ).pitcher
    let hits = 0,
      total = 0
    for (const name of pool)
      for (const height of [8, 10, 12, 14, 16])
        for (const weight of [400, 500, 600, 700, 800, 900]) {
          const x = label(name, weight, height)
          const found = readCompactName(x, bank, 'away', 'P')
          if (found) {
            assert.equal(found, name)
            hits++
          }
          assert.equal(
            readCompactName(
              x,
              bank.filter((z) => z.value !== name),
              'away',
              'P'
            ),
            null,
            name + '/' + height + '/' + weight
          )
          total++
        }
    t.diagnostic(hits + ' / ' + total + ' tiny captions, remaining ones withheld')
    assert.ok(hits > total * 0.25)
  }
)
