// Produce local training glyphs for the jersey reader. There are no
// player photographs, team palettes or roster values in this generator.
import { createCanvas } from '@napi-rs/canvas'
const fonts = [
  'Arial',
  'Arial Narrow',
  'Verdana',
  'Helvetica Neue',
  'Trebuchet MS',
  'Rockwell',
  'DIN Alternate',
  'Impact',
  'Avenir Next Condensed',
  'PT Sans Narrow',
  'Tahoma',
  'Futura',
  'Heiti SC',
  'Gill Sans',
  'Georgia'
]
const page = createCanvas(112, 112)
const ctx = page.getContext('2d')
const chars = '0123456789ABCDEFGHJKLMNPRTUVWX'
const shapes = []
for (const face of fonts)
  for (const weight of [600, 800]) {
    ctx.font = weight + ' 88px "' + face + '", sans-serif'
    for (const [i, label] of [...chars].entries()) {
      ctx.fillStyle = 'black'
      ctx.fillRect(0, 0, 112, 112)
      ctx.fillStyle = 'white'
      ctx.fillText(label, 4, 94)
      const pixels = ctx.getImageData(0, 0, 112, 112).data
      const buf = Buffer.alloc(1 + 112 * 112)
      buf[0] = Math.min(i, 10)
      for (let j = 0; j < pixels.length; j += 4) buf[1 + (j >> 2)] = pixels[j]
      shapes.push(buf)
    }
  }
process.stdout.write(Buffer.concat(shapes))
