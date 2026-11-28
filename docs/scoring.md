# MIRA — exercise check and movement-quality score per bout (AI estimate)

> Status: built behind a kiosk flag, **OFF by default** (`VITE_MIRA_BOUTS_ENABLED`).
> Scores also need `[scoring] enabled = true` in the pose service; the exercise check
> doesn't. **Not tested on the Jetson.**
> **Not clinically validated:** an AI estimate for the therapist; the patient never sees a score.

## What it does

1. **Every 5 counted repetitions of a set are one bout.** Repetitions 1–5 are bout 1,
   6–10 bout 2, and so on. The repetitions are the camera's counts or the
   **+ Repetition** taps, timed on the kiosk clock. A set starts at the start of the
   exercise screen (set 1) or at the **end of the rest** (later sets).
   **Leftover repetitions** (fewer than 5 at the end of a set) are not analysed.
2. **After each bout, in the background** (the session never waits for it):
   1. **Exercise check:** the activity model on the whole bout, resampled to 300
      frames. If another exercise has **≥ 0.9** confidence, the bout is **not scored**
      (`different_exercise`), and MIRA shows and says:
      *"That didn't look like Squat. Please follow the exercise on the screen."*
   2. **Otherwise the bout is scored** with that exercise's KIMORE scoring model:
      **PO** (0–15), **CF** (0–35), **TS** (= PO + CF, 0–50), or **"not scored"** with
      a reason.
3. The kiosk saves **one row per bout** through `kiosk-session` (`record_bout_score`).
   A correction (−1 / +1) after a bout was sent doesn't change it.
4. **The therapist app** shows each bout's PO / CF / TS, **each set's average** and the
   **exercise average** (means of the scored bouts), labelled **"AI estimate"**.
   A different-exercise bout says which exercise it looked like.
5. **The therapist's editor** shows a hint (not enforced): *"Tip: use multiples of 5.
   Every 5 repetitions are scored together; leftover repetitions aren't scored."*

**Why bouts of 5:** the models learned from **whole KIMORE recordings of about 5
repetitions**. A set of 10 stretched to 300 frames would look different to them (for
example in its velocities). Bouts replace the earlier whole-set scoring and its
>6-repetition chunking.

## Warnings: one gate, held, and the stall check

A wrong exercise usually produces **no counted repetitions**, so no bout would end.
The **stall check** covers that case.

| Rule | Value |
|---|---|
| **Stall check** | Camera counting is active, the person moves (window motion ≥ 0.15 torso lengths/s), and **no repetition was counted for 12 s** (since the set start or the last repetition). The exercise check then runs on **those 12 s**. It repeats after another 12 s if still stalled. |
| **One warning gate** for the bout check, the stall check and the optional 4 s reminder | **At most one warning per 20 s**, and **none if a warning already happened within that bout's span** (so a stall warning and the same bout's result never both warn) |
| **Held warning** | Shown and spoken at the **next counted repetition, Complete Set or rest start**, at most **8 s** later, so it doesn't talk over the start of a movement |
| **4 s window reminder** (`docs/activity-monitor.md`) | Code kept, **off by default** (`VITE_MIRA_MONITOR_ENABLED`); when on, it goes through the same gate |

A warning never changes counts, results or the session. The bout is still saved
(as `different_exercise`) even when the gate stops its warning.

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
`results/scoring_kimore.json`. A KIMORE recording is itself a bout of about 5
repetitions, so these checks apply to bouts directly:

| Check | Result |
|---|---|
| Service path vs notebook path (normalise → resample → model) | Identical within **0.12 points** (median 0.04). The service rounds to 0.1; the rest is the negligible difference in the order of normalising and resampling. |
| Exercise check on the whole recording (≥ 0.9 for another exercise means not scored) | 73 / 74 genuine recordings scored; **1 E5 recording wrongly not scored** |
| In-sample TS error against the labels | 3.2 / 50. **Not accuracy:** these subjects were in training. |

## The pose service (`pose_service/scoring.py`, `server.py`)

- **Frames:** the last 200 s of frames are kept **in memory only** (never written to
  disk) with the number of people per frame. Always on (the check needs only the
  activity model). The kiosk converts its times to service time with `frameTime`
  from `/v1/health`; `/v1/health` also says `scoring` (models loaded) and
  `exerciseCheck`.
- **Endpoints** (read-only, with the same loopback, Host, Origin and header checks as the feed):
  - `GET /v1/bout/<E1..E5>/<from>/<to>`: the check, then the score.
    Returns `check` (`result` = `match` / `different_exercise` / `uncertain` /
    `unavailable`, `detected`, `confidence`), then `scored` with PO / CF / TS and the
    model SHA-256, or `reason`.
  - `GET /v1/check/<E1..E5>/<from>/<to>`: the check only (the stall check).
  - One analysis at a time: a second request waits up to 15 s, then gets 429, and
    the kiosk retries once. The kiosk also sends its bouts one after another.
- **Steps:** fill gaps over time, the exercise check, resample to 300 frames, run
  the exercise's ensemble once (no chunks).
- **"Uncertain"** (another exercise on top, but under 0.9) is still scored.
- **Not scored, with a reason:**

  | Reason | When |
  |---|---|
  | `too_short` | Under 3 s or under 60 frames |
  | `too_long` | Over 180 s |
  | `not_visible` | A joint seen in under 80% of frames |
  | `two_people` | More than one person in over 5% of frames |
  | `different_exercise` | The activity model on the whole bout says another exercise with ≥ 0.9 confidence |
  | `unavailable` | The scoring models are off, or the bout is outside the buffer |

## Storage and access (`supabase/migrations/20261120120000_bout_scores.sql`)

This migration replaced the earlier `set_scores` one **in place**: it was never on
the hosted database.

- **`public.bout_scores`:** one row per (session exercise, set, bout). Either PO / CF
  (TS computed by the database) and the model's SHA-256; or not scored with its
  reason. **`detected_exercise`** (E1–E5) is set **only** for `different_exercise`
  rows, and can't be the assigned exercise.
- **Immutable.**
- **Writing:** only `kiosk_record_bout_score`, called by `kiosk-session`
  (`record_bout_score`), for a session bound to the **calling robot's own device**:
  - while the session is active, or **up to 10 minutes after it completed**;
  - the set must fit the prescription, and the bout number must be at most
    **prescribed repetitions ÷ 5** (rounded down);
  - a retry keeps the first result.
- **Reading:** only the patient's **actively linked therapists** (RLS). Patients and
  robots can't read it. The older `public.scores` table is unchanged.

## Kiosk and therapist app

| Setting / place | What happens |
|---|---|
| `VITE_MIRA_BOUTS_ENABLED=true` | The live screen tracks bouts, analyses each one in the background (one at a time), runs the stall check and the warnings; the session runner saves each result in a detached task. Failures are ignored; it never uses the busy state or on-screen errors. Replaces `VITE_MIRA_SCORING_ENABLED`. |
| Debug overlay (`VITE_MIRA_MONITOR_DEBUG`, testing only) | The last bout (set, bout, PO / CF / TS or the reason, the check with its confidence, its length) and the last stall check |
| Therapist app, session detail | Per exercise and set: "Bout 1 (reps 1–5) · PO 12.3 · CF 27.0 · TS 39.3", "Bout 2 (reps 6–10) · Not scored: looked like Lateral Trunk Tilt", "Set average (N scored bouts) · …", and "Exercise average (N scored bouts) · …", labelled **AI estimate**, with a note on the typical error |
| Patient | Never a score. Only the wrong-exercise warning (banner and voice) on the robot. |

## Limits and risks

1. **YOLO + depth vs Kinect.** The models learned from Kinect skeletons; the robot
   gives YOLO keypoints lifted with depth. Scores may shift. This is untested.
2. **Bout boundaries come from the counted repetitions.** A late or missed count
   moves a boundary. Taps by a helper are timed when tapped.
3. **Accuracy:** about ±5 points out of 50 on new people (5-fold). It's an estimate
   to support the therapist, not a clinical score.
4. **E1 is the weakest** (R² 0.43).
5. **Consistency** (the same bout twice) and **sensitivity** (good vs poor) are
   checked live in the Jetson kit's `STEPS.md`.
6. **The exercise check only blocks confident cases** (≥ 0.9). A different or messy
   movement can still get a score. In a smoke test, arm lifts scored as E5 got
   PO 6.2. The score always assumes the movement **is** the prescribed exercise.
7. **The stall check needs camera counting and movement.** Counting by hand, or
   standing still, never triggers it.

## Tests

| Area | What's tested |
|---|---|
| `pose-service/tests/test_scoring.py` | Buffer; every not-scored reason; a matching bout is checked then scored once (no chunks); another exercise is not scored and named; "uncertain" is still scored; the check runs with scoring off; the model input is 300 frames in the KIMORE frame; `/v1/bout` and `/v1/check` paths, security, the old route gone, busy; config; the loader refuses missing or different files. Real-model test (with `MIRA_SCORING_MODEL_DIR`): the same bout scores the same twice. |
| `supabase/tests/database/bout_scores.test.sql` | 46 checks: privileges, the per-set objects gone, ranges, TS computed, retries, bout ≤ reps ÷ 5, the detected exercise rules, the robot's own session only, the late window, immutability, who can read |
| `supabase/tests/functions/bout_scores.integration.test.mjs` | The Edge Function end to end (incl. a bout beyond the dose, the assigned exercise as "detected", the old action), and reading through REST |
| `supabase/functions/kiosk-session/validate.test.ts` | `record_bout_score` fields, ranges and the detected exercise |
| `kiosk/src/monitoring/bouts.test.ts` | Bouts of 5, leftovers, corrections never resend a bout, the warning gate, the 8 s hold, the stall check, and the squat demo (2 sets × 10: one warning only) |
| `kiosk/src/monitoring/boutAnalysis.test.ts` | Strict parsing, time conversion, retry when busy, never throws, background-only wiring, the flag |
| `mobile/src/lib/boutScores.test.ts` | Bout lines, set and exercise averages of scored bouts only, the detected exercise name, the editor hint, no patient screen uses scores |
