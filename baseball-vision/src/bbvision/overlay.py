"""Composite video: rendered frames with ground truth (green) and reconstruction (red) projected on top."""

from pathlib import Path

import cv2
import numpy as np

GREEN, RED, WHITE, YELLOW = (60, 220, 60), (40, 40, 240), (255, 255, 255), (0, 220, 255)


def draw_track(img, pts, color, upto, scale):
    pts = (np.asarray(pts[:upto + 1]) * scale).astype(np.int32)
    if len(pts) > 1:
        cv2.polylines(img, [pts.reshape(-1, 1, 2)], False, color, 1, cv2.LINE_AA)


def make_video(run, s, cams, est_positions, out_path, fps_out=30, tile=(960, 540), labels=None, zoom=None):
    """est_positions: (frames, 3) reconstructed ball per frame (NaN where not estimated)."""
    gt = np.array(s['ball']['pos'])
    released = np.array(s['ball']['released'])
    n = s['frames']
    cols = 2
    rows = int(np.ceil(len(cams) / cols))
    writer = cv2.VideoWriter(str(out_path), cv2.VideoWriter_fourcc(*'mp4v'), fps_out, (tile[0] * cols, tile[1] * rows))
    gt_uv = [c.project(gt)[0] for c in cams]
    est_uv = [c.project(np.nan_to_num(est_positions))[0] for c in cams]
    valid = ~np.isnan(est_positions).any(1)
    first_rel = int(np.argmax(released))
    for i in range(n):
        grid = np.zeros((tile[1] * rows, tile[0] * cols, 3), np.uint8)
        for k, cam in enumerate(cams):
            img = cv2.imread(str(Path(run) / 'render' / cam.name / f'{i:04d}.png'))
            scale = tile[0] / cam.width
            img = cv2.resize(img, tile, interpolation=cv2.INTER_AREA)
            if released[i]:
                draw_track(img, gt_uv[k][first_rel:], GREEN, i - first_rel, scale)
                g = (gt_uv[k][i] * scale).astype(int)
                cv2.circle(img, tuple(g), 7, GREEN, 1, cv2.LINE_AA)
            if valid[i]:
                vi = np.nonzero(valid[:i + 1])[0]
                draw_track(img, est_uv[k][vi], RED, len(vi) - 1, scale)
                e = (est_uv[k][i] * scale).astype(int)
                cv2.drawMarker(img, tuple(e), RED, cv2.MARKER_CROSS, 12, 1, cv2.LINE_AA)
            if zoom is not None and released[i]:
                c = gt_uv[k][i] * scale
                x0, y0 = int(np.clip(c[0] - 40, 0, tile[0] - 80)), int(np.clip(c[1] - 40, 0, tile[1] - 80))
                crop = cv2.resize(img[y0:y0 + 80, x0:x0 + 80], (200, 200), interpolation=cv2.INTER_NEAREST)
                img[tile[1] - 205:tile[1] - 5, tile[0] - 205:tile[0] - 5] = crop
                cv2.rectangle(img, (tile[0] - 206, tile[1] - 206), (tile[0] - 4, tile[1] - 4), WHITE, 1)
            cv2.putText(img, cam.name, (10, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.7, WHITE, 2, cv2.LINE_AA)
            r, cidx = divmod(k, cols)
            grid[r * tile[1]:(r + 1) * tile[1], cidx * tile[0]:(cidx + 1) * tile[0]] = img
        t = s['ball']['t'][i]
        cv2.putText(grid, f'frame {i:4d}  t={t * 1000:+7.1f} ms   green=ground truth  red=AI reconstruction',
                    (10, grid.shape[0] - 15), cv2.FONT_HERSHEY_SIMPLEX, 0.7, YELLOW, 2, cv2.LINE_AA)
        for j, text in enumerate(labels or []):
            cv2.putText(grid, text, (tile[0] - 300, 30 + 28 * j), cv2.FONT_HERSHEY_SIMPLEX, 0.7, YELLOW, 2, cv2.LINE_AA)
        writer.write(grid)
    writer.release()
    return out_path
