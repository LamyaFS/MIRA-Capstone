# MIRA — Wrong-exercise reminder (activity monitor)

> Status: built behind a kiosk feature flag, **OFF by default**. Not clinically
> validated. Live sliding windows are **untested** (see Open risks).

```
camera frame -> YOLO11-pose (17 keypoints) + depth -> 3D (12 joints)      [pose-service, later: camera adapter]
            -> visibility gate (one person, key joints)                    [pose-service]
            -> rolling window -> ST-GCN activity model -> probabilities    [pose-service]
            -> GET /v1/prediction on 127.0.0.1:8766                        [prediction feed]
            -> monitoring engine: confidence, ~5 s of mismatches, cooldown [kiosk]
            -> banner + spoken reminder "Please follow the exercise on the screen: <name>"
```

The assigned exercise from the session plan is authoritative. The monitor never
changes the plan, the counts, the results or the session. It only shows a notice
and speaks a reminder. Wrong-exercise detection only: no posture or form scoring.

## Prediction feed contract v1

Served by `pose-service` on **127.0.0.1:8766 only**. The kiosk polls about every
500 ms. Requests must carry `X-MIRA-Agent: 1`; a browser `Origin` must be the
configured kiosk origin; the `Host` must be the loopback address. Read-only.

`GET /v1/health`

```json
{ "ok": true, "modelSha256": "c74227d2…", "source": "none" }
```

`GET /v1/prediction` — the latest window, or `204 No Content` when there is none yet.

```json
{
  "v": 1,
  "seq": 418,
  "modelSha256": "c74227d2fe43d4abaf439c8fa845d1366bfb559907cc50770b66536aec1a9833",
  "windowSeconds": 3,
  "framesInWindow": 74,
  "windowEndMs": 1731673200123,
  "labels": ["E1", "E2", "E3", "E4", "E5"],
  "probs": [0.02, 0.01, 0.91, 0.04, 0.02],
  "visibility": {
    "persons": 1,
    "jointFractions": { "L_SHOULDER": 1.0, "R_SHOULDER": 1.0, "...": 0.92 },
    "visible": true
  },
  "motion": 0.34
}
```

| Field | Meaning |
|---|---|
| `seq` | Increases with every new window (the kiosk ignores repeats). |
| `labels` | KIMORE `Es1`–`Es5` mapped to MIRA exercise codes `E1`–`E5`. |
| `probs` | Softmax of the model's logits. **Not calibrated.** `null` when the window is not visible (no prediction is made). |
| `visibility.persons` | Most people seen in any frame of the window. |
| `visibility.jointFractions` | Share of frames in which each of the 12 joints was detected. |
| `visibility.visible` | The service's own gate: exactly one person and every joint seen often enough. |
| `motion` | Mean joint speed in torso lengths per second (how much the person moves). |

**Never sent:** coordinates, images, video or any identity. Nothing is stored by default.

## Model

- File: configured path (not in git), e.g. `C:\Users\lamya\Downloads\kivo_stgcn_classifier_yolo12.pt`.
- SHA-256 must equal `c74227d2fe43d4abaf439c8fa845d1366bfb559907cc50770b66536aec1a9833`, or the service refuses to start.
- ST-GCN, 12 joints (YOLO COCO keypoints 5–16), 3 channels, 300 frames, classes `Es1`–`Es5`.
- Preprocessing (training order): Y flipped to "Y up", gaps filled over time,
  centred on the hip midpoint, divided by the mean torso length, then resampled
  to 300 frames.

## Kiosk configuration (`kiosk/.env`)

| Variable | Default | Meaning |
|---|---|---|
| `VITE_MIRA_MONITOR_ENABLED` | `false` | Feature flag. Off: no polling, no notice, no speech. |
| `VITE_MIRA_MONITOR_URL` | `http://127.0.0.1:8766` | Feed address; loopback only. |
| `VITE_MIRA_MONITOR_SIMULATED` | `false` | Development builds only: simulated feed and scenario panel. |
| `VITE_MIRA_MONITOR_MIN_CONFIDENCE` | `0.8` | Top probability needed for a window to count. |
| `VITE_MIRA_MONITOR_MISMATCH_SECONDS` | `5` | Consecutive mismatch time before a reminder. |
| `VITE_MIRA_MONITOR_MIN_MISMATCH_WINDOWS` | `3` | And at least this many mismatching windows. |
| `VITE_MIRA_MONITOR_COOLDOWN_SECONDS` | `20` | Silence after a reminder. |
| `VITE_MIRA_MONITOR_NOTICE_SECONDS` | `10` | Banner hides after this long, or as soon as the right exercise is seen. |
| `VITE_MIRA_MONITOR_MIN_JOINT_FRACTION` | `0.8` | Every joint must be seen in this share of a window's frames. |
| `VITE_MIRA_MONITOR_STALE_SECONDS` | `3` | No new window for this long: monitoring pauses. |

Window length and stride are set in `pose-service` (`window_seconds`, `stride_seconds`).
All defaults are **uncalibrated placeholders**.

## Open risks

1. **Live sliding windows are untested.** The model was trained and tested
   (97.3 %, 15 held-out subjects) on WHOLE recordings resampled to 300 frames.
   The Jetson dashboard only predicted once per whole exercise. A KIMORE
   window evaluation (2/3/4/6 s windows) is prepared but postponed.
2. No rest/other class: a standing patient is still classified as one of E1–E5.
   The confidence and visibility gates reduce, but do not remove, false reminders.
3. YOLO + depth gives surface points, not Kinect joint centres.
4. Mirroring: raising the RIGHT arm must move `R_WRIST` (index 5). Check before trusting live output.
5. Probabilities are uncalibrated; thresholds need validation data.
