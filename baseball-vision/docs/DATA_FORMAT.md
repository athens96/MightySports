# Data format

All modules exchange files in one run directory. Generated data lives under `data/` and reports under `out/` (both git-ignored; recreate them with `scripts/`).

## Coordinate system

Field frame from [`docs/vision/00` §2](../../docs/vision/00-pipeline-and-roadmap.md) (PITCHf/x · Statcast convention):

- origin: catcher-side point of home plate
- +x: first-base side (catcher's right) · +y: toward the pitcher · +z: up
- units: meters, seconds, radians (spin in rad/s; reports convert to rpm)
- pitching rubber front edge at y = 18.44 m, height z = 0.254 m

Camera: OpenCV pinhole. `X_cam = R @ X_field + t`; pixel `(u, v) = (fx·x/z + cx, fy·y/z + cy)`. Pixel centers are at `+0.5` (the pixel at column 0 covers u ∈ [0, 1)). The Blender camera is derived from the same numbers (`Camera.blender_params`), and `scripts/verify_projection.py` checks that both agree.

## Run directory

```
data/runs/<run>/
├── scene.json              # everything needed to render and to evaluate
├── gt/ball.csv             # ground-truth ball per frame (same data as scene.json → ball)
├── render/<camera>/NNNN.png  # rendered frames, NNNN = frame index from 0
├── verify/<camera>/NNNN.png  # ball-only masks (white on black, no blur) for projection checks
└── result/
    ├── metrics.json        # evaluation vs ground truth
    ├── fit.json            # fitted physics state (t_ref, pos, vel, spin, rms_px)
    ├── track.json          # per-frame triangulated points + the 2D views used
    └── overlay.mp4         # 2x2 camera grid, ground truth green, reconstruction red
```

### scene.json (schema_version 1)

| key | meaning |
|---|---|
| `fps`, `frames`, `t_start` | frame `i` is at time `t_start + i / fps`; t = 0 is ball release |
| `pitch` | catalog spec (`code`, `speed_kmh`, `spin_rpm`, `efficiency`, `break_dir_deg`, `target`), `release` [m], `vel0` [m/s], `spin` [rad/s], `t_catch` [s], `summary` (speed, flight time, plate x/z, HB/IVB in inches) |
| `cameras[]` | `name`, `width`, `height`, `fx`, `fy`, `cx`, `cy`, `R` (3x3), `t` (3) |
| `ball` | per frame: `t`, `pos` [x, y, z], `released` (ball is visible), `in_flight` (between release and catch) |

### gt/ball.csv

`frame, t, x, y, z, released, in_flight` — one row per frame.

### metrics.json

Errors are `estimate − ground truth`, both evaluated at the fit's reference time (first tracked frame).

| key | meaning |
|---|---|
| `pos_rmse_cm`, `pos_max_cm` | 3D position error over all in-flight frames |
| `reproj_rms_px` | fit residual in the images |
| `err_speed_kmh`, `err_spin_t_rpm` | speed and transverse (Magnus-producing) spin |
| `err_hb_in`, `err_ivb_in` | induced horizontal / vertical break at the front of the plate |
| `err_plate_x_cm`, `err_plate_z_cm` | location where the ball crosses the front of the plate |
| `detection_recall` | share of (frame, camera) pairs where a candidate lies within 3 px of the true ball |
| `frames_tracked`, `frames_in_flight_gt` | frames that produced a 3D point vs. frames the ball was in flight |
