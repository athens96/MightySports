import { nameField, word, readWord } from './graphics.mjs'
import { opposite, teams } from './lineup.mjs'
import { region } from './vision.mjs'

function similarity(a, b) {
  const width = Math.abs(Math.log(a.ratio / b.ratio))
  if (width > 0.2) return -1
  let dot = 0
  for (let i = 0; i < a.shape.length; i++) dot += a.shape[i] * b.shape[i]
  return dot - 0.5 * width
}

// A repeated label is a candidate for a calibration sample, never a
// recognition of the player's identity. Retain only a small crop from
// the middle of a stable run. The caller controls the lifetime of images.
export class NameGallery {
  entries = []
  recent = new Map()
  last = -1
  full = false
  // A seek can land on a transition, or in another edit of a recording.
  // Check that we still see the same label before linking a roster entry.
  matches(ctx, board, sample) {
    const field = nameField(board.boxes, sample.team, sample.role)
    const image = field && word(region(ctx, board.boxes[field]))
    return !!image && similarity(sample.shape, image) >= 0.85
  }
  recognized(board, sample) {
    const field = nameField(board.boxes, sample.team, sample.role)
    if (!field) return null
    return readWord(sample.image, board.words?.[field === sample.role ? field : field + sample.role])
  }
  interrupt() {
    this.recent.clear()
    this.last = -1
  }
  observe(ctx, board, reading, at) {
    if (!board || reading?.kind !== 'score' || reading.endCard || !Number.isSafeInteger(at) || at < 0) {
      this.interrupt()
      return
    }
    const side = reading.graphics?.side
    if (board.boxes.side && !teams.includes(side)) {
      this.interrupt()
      return
    }
    if (at <= this.last || at - this.last > 1000) this.interrupt()
    if (this.last >= 0 && at - this.last < 220) return
    this.last = at
    for (const role of ['batter', 'pitcher']) {
      const team = role === 'batter' ? side : opposite(side)
      const field = nameField(board.boxes, team, role)
      if (!field) continue
      const [, , w, h] = board.boxes[field]
      if (w * ctx.canvas.width * h * ctx.canvas.height > 40000) continue
      const image = region(ctx, board.boxes[field])
      if (image.width * image.height > 40000) continue
      const shape = word(image)
      const prev = this.recent.get(role)
      const current = { team, role, at }
      if (!shape) {
        this.recent.delete(role)
        continue
      }
      if (!prev || prev.team !== team || similarity(prev.shape, shape) < 0.86) {
        this.recent.set(role, { ...current, shape, count: 1 })
        continue
      }
      if (prev.recorded) {
        prev.recorded.longest = Math.max(prev.recorded.longest, at - prev.at)
        continue
      }
      prev.count++
      if (!prev.sample && at - prev.at >= 650) {
        prev.sample = { ...current, image, shape }
        continue
      }
      if (
        !prev.sample ||
        prev.count < 4 ||
        at - prev.at < 1800 ||
        similarity(shape, prev.sample.shape) < 0.86
      )
        continue
      const sample = prev.sample
      const match = this.entries.find(
        (e) => e.team === team && e.role === role && similarity(e.shape, sample.shape) >= 0.85
      )
      if (match) {
        match.seen++
        match.longest = Math.max(match.longest, at - prev.at)
        prev.recorded = match
      } else if (this.entries.length >= 120) this.full = true
      else {
        prev.recorded = { ...sample, seen: 1, longest: at - prev.at }
        this.entries.push(prev.recorded)
      }
    }
  }
}
