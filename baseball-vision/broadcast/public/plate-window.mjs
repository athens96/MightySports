export function afterCameraCut(e) {
  return Boolean(
    (e?.kind === 'pitch' || e?.kind === 'repeat') &&
    (e.signals?.includes('lateArrival') || e.signals?.includes('cutArrival'))
  )
}

// This rectangle is on the centre-field image, in the same coordinate
// space as the measured ball. A separate inset graphic has its own axes.
export function validWindow(e, box = e.plateWindow) {
  if (
    !box ||
    e.kind !== 'pitch' ||
    e.view !== 'plate' ||
    !e.signals.includes('zoneArc') ||
    e.shotStart == null ||
    e.ball.length < 6
  )
    return false
  const { first, at } = box
  // A cut can end the previous shot just before a delivery. In that
  // case use only a tight pair still observed during this flight.
  const timing =
    at <= e.ms
      ? e.ms - at <= 650
      : first >= e.ms - 125 &&
        at - first <= 280 &&
        at <= e.ms + 330 &&
        at <= e.ball.at(-1).ms &&
        at <= e.confirmed
  return timing && outlinePair(e, box)
}

// If the graphic was drawn after the ball disappeared, only the graphic
// may use its coordinates. It does not enter the recorded flight.
export function laterWindow(e, box) {
  return !!(
    box &&
    e &&
    e.kind === 'pitch' &&
    e.view === 'plate' &&
    e.shotStart != null &&
    !e.plateWindow &&
    e.ball.length >= 4 &&
    (e.signals.includes('zoneArc') || e.signals.includes('lateArrival')) &&
    box.at > e.ms &&
    box.at <= e.ms + 950 &&
    outlinePair(e, box)
  )
}
function outlinePair(e, { x, y, w, h, first, at }) {
  return (
    [x, y, w, h, first, at].every(Number.isSafeInteger) &&
    first >= e.shotStart &&
    at > first &&
    at - first <= 560 &&
    x - w / 2 >= 252 &&
    x + w / 2 <= 708 &&
    y - h / 2 >= 109 &&
    y + h / 2 <= 381 &&
    w >= 24 &&
    w <= 73 &&
    h >= 30 &&
    h <= 95 &&
    w / h >= 0.53 &&
    w / h <= 1.02
  )
}

// Use the last observed pixel, never extrapolate through a lost track.
// Coordinates are relative to the centre of the broadcast rectangle.
// This is not a strike call or an estimate of when the ball crossed home.
export function windowPosition(box, points) {
  if (!box || points.length < 6) return
  const end = points.at(-1)
  if (
    end.ms - points[0].ms < 140 ||
    end.ms - points[0].ms > 720 ||
    points.some((p, i) => i && p.ms - points[i - 1].ms > 120)
  )
    return
  const u = (end.x - box.x) / box.w,
    v = (end.y - box.y) / box.h
  if (!Number.isFinite(u + v) || Math.abs(u) > 1.45 || Math.abs(v) > 1.45) return
  return { u, v, ms: end.ms }
}
