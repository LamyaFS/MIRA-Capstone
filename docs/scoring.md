# MIRA — movement-quality score per set (AI estimate)

> Status: built behind a kiosk flag, **OFF by default** (`VITE_MIRA_SCORING_ENABLED`)
> and `[scoring] enabled = false` in the pose service. **Not tested on the Jetson.**
> **Not clinically validated:** an AI estimate for the therapist, never shown to the patient.

## What it does

1. After each **Complete Set**, the kiosk asks the pose service to score that set.
   This runs in the background during the rest, so the session never waits for it
   or fails because of it.
2. The pose service scores the set's frames with the KIMORE scoring model for that
   exercise. It returns **PO** (0–15), **CF** (0–35) and **TS** (= PO + CF, 0–50), or
   **"not scored"** with a reason.
3. The kiosk saves the result for that set through `kiosk-session`
   (`record_set_score`).
4. **The therapist app** shows each set's PO / CF / TS and the **exercise average**
   (the mean of its scored sets), labelled **"AI estimate"**.
   **The patient sees nothing.**

## Models

| Item | Value |
|---|---|
| Files (never in git) | `jetson_5fold_Es1.pt` … `Es5.pt` in `C:\Projects\MIRA-models\scoring\` (laptop) or `/opt/mira/models/scoring/` (Jetson) |
| SHA-256 (the service refuses anything else) | Pinned in `pose_service/scoring.py` and `config.example.ini` |
| Format | TorchScript `EndToEnd5FoldEnsemble`: 5 folds averaged, CPU |
| Input | `raw_xyz (N, 300, 12, 3)`: COCO joints 5–16 (same as the activity model), KIMORE camera frame, Y up, the person's right at +X |
| Inside the model (checked in the TorchScript code) | Hip-centring, rotation by the median hip line, ÷ median torso length; velocities, accelerations, bone directions, 11 angles and range of motion; each fold's own feature statistics |
| Output | `[PO, CF, TS]` with PO ≤ 15 and CF ≤ 35, clamped; TS = PO + CF |
| Training notebook | `Scoring_Final-Copy1.ipynb`; it has no export cell, so the export was checked in the TorchScript files themselves |

**Accuracy** (5-fold cross-validation, subject-independent; KIMORE TRAINING +
TESTING, 77 subjects): the only numbers to quote.

| Exercise | MAE (TS, 0–50) | R² |
|---|---|---|
| E1 Arm Lift | 4.81 | 0.43 |
| E2 Lateral Trunk Tilt | 5.52 | 0.62 |
| E3 Trunk Rotation | 4.26 | 0.63 |
| E4 Pelvic Rotation | 4.43 | 0.65 |
| E5 Squat | 4.80 | 0.64 |

The notebook's deployment list (`DEPLOY_EXERCISES`) leaves out Es3. Its 90/10
split R² was 0.27, though the 5-fold R² is 0.63. MIRA scores all five exercises as
decided; E3 carries the same "AI estimate" label.

## Pipeline proof (KIMORE Testing, 74 recordings)

`MIRA-backups/activity-eval-2026-11-15/scripts/scoring_kimore.py`, with results in
`results/scoring_kimore.json`:

| Check | Result |
|---|---|
| Service path vs notebook path (normalise → resample → model) | Identical within **0.12 points** (median 0.04). The service rounds to 0.1; the rest is the negligible difference in the order of normalising and resampling. |
| Activity check on the whole set (≥ 0.9 for another exercise means not scored) | 73 / 74 genuine recordings scored; **1 E5 recording wrongly not scored** |
| In-sample TS error against the labels | 3.2 / 50. **Not accuracy:** these subjects were in training. |

## Scoring one set (`pose_service/scoring.py`)

- **Frames:** the last 200 s of frames are kept **in memory only** (never written to
  disk) with the number of people per frame. The kiosk converts its set start and
  end to service time with `frameTime` from `/v1/health`.
- **Endpoint:** `GET /v1/score/<E1..E5>/<from>/<to>`.
  - Read-only, with the same loopback, Host, Origin and header checks as the feed.
  - One set at a time; a second request gets 429 and the kiosk retries once.
- **Steps:** fill gaps over time, resample to 300 frames, run the exercise's ensemble.
- **Not scored, with a reason:**

  | Reason | When |
  |---|---|
  | `too_short` | Under 3 s or under 60 frames |
  | `too_long` | Over 180 s |
  | `not_visible` | A joint seen in under 80% of frames |
  | `two_people` | More than one person in over 5% of frames |
  | `different_exercise` | The activity model on the whole set says another exercise with ≥ 0.9 confidence |
  | `unavailable` | Scoring off, or the set is outside the buffer |

### Long sets: split into ~5-repetition chunks

The models learned from **whole KIMORE recordings of about 5 repetitions**. A set
of 10 stretched to 300 frames would look different to them, for example in its
velocities.

- **More than 6 repetitions counted:** the set is split **at repetition boundaries**
  into chunks of about 5 (`round(n / 5)`, at least 2). Each chunk is scored, and
  the set score is **their mean**, together with how many chunks were scored.
- **No repetition times** (the counter saw none): the whole set is scored. If it's
  longer than KIMORE's bouts for that exercise (90th percentile: E1 36 s, E2 44 s,
  E3 43 s, E4 44 s, E5 25 s), it's flagged **"long set"**.

**Recommendation for the demo: sets of 5 repetitions.** These are closest to what
the models learned, and are scored without chunking.

## Storage and access (`supabase/migrations/20261120120000_set_scores.sql`)

- **`public.set_scores`:** one row per (session exercise, set). Either PO / CF
  (TS computed by the database), chunks, the long-set flag and the model's SHA-256;
  or not scored with its reason.
- **Immutable.**
- **Writing:** only `kiosk_record_set_score`, called by `kiosk-session`, for a
  session bound to the **calling robot's own device**:
  - while the session is active, or **up to 10 minutes after it completed**;
  - the set number must fit the prescription;
  - a retry keeps the first result.
- **Reading:** only the patient's **actively linked therapists** (RLS). Patients and
  robots can't read it. The older `public.scores` table is unchanged.

## Kiosk and therapist app

| Setting / place | What happens |
|---|---|
| `VITE_MIRA_SCORING_ENABLED=true` | After each accepted Complete Set, the session runner scores and saves the set in a detached task. Failures are ignored; it never uses the busy state or on-screen errors. |
| Debug overlay (`VITE_MIRA_MONITOR_DEBUG`, testing only) | The last set's PO / CF / TS, or the reason it wasn't scored |
| Therapist app, session detail | Per exercise: "Set 1 · PO 12.3 · CF 27.0 · TS 39.3", "Set 2 · Not scored: …", and "Average of N scored sets · …", labelled **AI estimate**, with a note on the typical error |
| Patient app | Nothing (a test checks that no patient screen uses the set scores) |

## Limits and risks

1. **YOLO + depth vs Kinect.** The models learned from Kinect skeletons; the robot
   gives YOLO keypoints lifted with depth. Scores may shift. This is untested.
2. **Sets vs recordings.** Chunking reduces the mismatch for long sets but doesn't
   remove it. Use 5-repetition sets.
3. **Accuracy:** about ±5 points out of 50 on new people (5-fold). It's an estimate
   to support the therapist, not a clinical score.
4. **E1 is the weakest** (R² 0.43).
5. **Consistency** (the same set twice) and **sensitivity** (good vs poor) are
   checked live in the Jetson kit's `STEPS.md`.
6. **The "different exercise" check only blocks confident cases** (≥ 0.9). A
   different or messy movement can still get a score. In a smoke test, arm lifts
   scored as E5 got PO 6.2. The score always assumes the movement **is** the
   prescribed exercise.

## Tests

| Area | What's tested |
|---|---|
| `pose-service/tests/test_scoring.py` | Buffer; every not-scored reason; chunking (5 → whole, 6 → whole, 10 → 2 chunks with the mean, 15 → 3); the long-set flag; the model input is 300 frames in the KIMORE frame; endpoint paths, security and busy; config; the loader refuses missing or different files. Real-model test (with `MIRA_SCORING_MODEL_DIR`): the same set scores the same twice, and 10 squats give 2 chunks. |
| `supabase/tests/database/set_scores.test.sql` | 36 checks: privileges, ranges, TS computed, retries, the robot's own session only, the late window, immutability, who can read |
| `supabase/tests/functions/set_scores.integration.test.mjs` | The Edge Function end to end, and reading through REST |
| `kiosk/src/monitoring/setScoring.test.ts` | Strict parsing, time conversion, retry when busy, never throws, background-only wiring |
| `mobile/src/lib/setScores.test.ts` | Per-set lines, the average of scored sets only, no patient screen uses scores |
