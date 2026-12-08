# Camera visibility indicator and end-of-set exercise verification

Two kiosk features. Each has its own flag and is off by default. Neither one retrains or replaces a model.

| Flag (kiosk `.env`) | Default | Needs |
|---|---|---|
| `VITE_MIRA_JOINT_VISIBILITY_ENABLED` | off | pose service `[service] joint_visibility = true` (the default) |
| `VITE_MIRA_SET_VERIFICATION_ENABLED` | off | `VITE_MIRA_BOUTS_ENABLED=true` |

## Verified model facts (read from the repository, not assumed)

**Classification (exercise check)**

- File: `MIRA15/models/kivo_stgcn_classifier_yolo12.pt`.
- Model: `STGCNClassifier` with 10 ST-GCN blocks (3→16…64 channels) and a `Linear(64, 5)` head. Input is N×3×300×12.
- Joints: 12, COCO 5–16, in this order: L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_WRIST, R_WRIST, L_HIP, R_HIP, L_KNEE, R_KNEE, L_ANKLE, R_ANKLE. The graph uses Kinect-style edges with self/inward/outward adjacency, row-normalised.
- Coordinates:
  - Camera metres, Y flipped to point up, `flip_x = true`.
  - Missing joints are interpolated linearly over time. A joint never seen raises an error, so the bout is "unavailable".
  - Coordinates are hip-centred and divided by the mean torso length, then resampled to 300 frames.
- Classes:

  | Code | Exercise | KIMORE |
  |---|---|---|
  | E1 | Arm lift | Es1 |
  | E2 | Lateral trunk tilt | Es2 |
  | E3 | Trunk rotation | Es3 |
  | E4 | Pelvic rotation | Es4 |
  | E5 | Squat | Es5 |

- Confidence: softmax over the 5 logits, applied once in `LoadedModel.probabilities`. It is **not calibrated**.
- Validation available (KIMORE Kinect joints only, not YOLO joints on this robot):
  - whole recordings: 97.3 %;
  - 4 s windows: 78.2 %;
  - bout check: 73 of 74 genuine recordings passed.

  No validation on YOLO joints from this camera exists yet.
- Trained on whole recordings of about 5 repetitions. That is why the check runs on bouts of 5 repetitions.

**Scoring (production)**

- Model: MIRA15, which is **not** the 12-joint model. It takes 15 joints (nose, the 12 body joints, mid-shoulder and mid-hip) with input [B,100,15,4].
- Output: TS 0–50 only; no PO or CF.
- The old 12-joint `jetson_5fold_Es*.pt` scorers are disabled.
- Updating the classifier does not change the scorer.

## Feature 1: visibility indicator

**Pose service**

- `pose_service/visibility.py` reuses the existing per-frame result for the tracked person. A joint is "visible" when it passed the existing keypoint-confidence and depth checks.
- Each joint and the person count only change after the raw value has held for **0.5 s** (`HOLD_SECONDS`).
- The feed gains `jointVisibility: {joints: {left_shoulder: true|false|null, …}, personsInView, updatedMs}`. These are booleans and a count only: no coordinates, depth or images.
- The field is absent when the tracker is off, so older kiosks are unaffected.

**Kiosk**

- `jointVisibility.ts` holds the pure logic: parsing, freshness, issue priority and the hint timing.
- `useJointVisibility.ts` polls every 300 ms.
- `VisibilityFigure.tsx` draws the figure:
  - green tick = visible;
  - red X = not visible;
  - gray dashed = unknown.
- Where the figure appears:
  - **Large:** on the preparation screen, during the rest between sets, and in the "Get ready" step. "Get ready" appears after a repeated set, and when rest = 0 while this feature is on.
  - **Small, top-right:** during a set. A hint appears only after 3 s of a persistent problem.
  - **Paused:** during verification, the demonstration, and after the last set.
  - **Hidden:** when the feed is stale (older than `VITE_MIRA_MONITOR_STALE_SECONDS`, default 3 s) or unavailable.
- It never blocks Start.

**Hints.** Only one hint shows at a time. A new hint replaces the current one only after it has held for 1 s (preparation) or 3 s (live). The priorities:

1. 2 or more people → "Only one person in front of MIRA, please."
2. Nobody → "Stand in front of MIRA so I can see you."
3. Any joint unknown → no hint.
4. 6 or more joints missing → "Make sure your whole body is in view."
5. 3 or more missing, with ≥ 80 % on one side → "Move into the middle…"
6. A knee or ankle → "Step back a little so I can see your legs."
7. A wrist → "Keep your hands in view."
8. A shoulder or elbow → "Make sure your upper body is in view."
9. Otherwise (hips only) → "Make sure your whole body is in view."

"Ready! We can see you." appears after all 12 joints have been visible, with exactly one person, for 2 s. It is not shown during a set.

The constants are in `jointVisibility.ts`: `SEVERAL_MISSING`, `ONE_SIDE_*`, `READY_MS`, `PREPARE_HINT_MS` and `LIVE_HINT_MS`.

## Feature 2: end-of-set verification

**During a set.** Nothing changes: every 5 counted repetitions form a bout, which is checked and scored in the background. With verification on, each bout result is **held** under the current attempt ID instead of being saved straight away. Leftover repetitions (fewer than 5) are not analysed.

**At Complete Set** (button, voice or "done five"), the steps are:

1. "Checking your exercise…" is shown.
2. The kiosk waits for the queued bouts, up to `VERIFY_TIMEOUT_SECONDS`.
3. It runs `verifySet` (`monitoring/setVerification.ts`).

**Bout verdict.** Margin = top probability − second probability, as returned by the pose service.

- **verified:** the detected exercise is the expected one, confidence ≥ ACCEPT (0.70), and margin ≥ MARGIN (0.15).
- **mismatch:** the detected exercise is another one, confidence ≥ HIGH (0.90), and margin ≥ MARGIN.
- **no_evidence:** the check was unavailable.
- **uncertain:** anything else, including a missing margin.

**Set outcome** (the first matching rule wins):

| Condition | Outcome |
|---|---|
| no full bout | `manual_unverified` (manual counting) / `insufficient_tracking` |
| no bout with evidence | same as above (reason `timeout` or `no_evidence`) |
| mismatch and verified bouts | `mixed_exercise` |
| mismatches ≥ uncertain bouts | `wrong_exercise` |
| some mismatch, more uncertain | `uncertain` (`conflicting_bouts`) |
| any uncertain bout | `uncertain` (`low_confidence`) |
| evidence for fewer than half the bouts | `insufficient_tracking` |
| otherwise | `verified` |

`cancelled` is recorded when the patient leaves the screen while a decision is open.

**What happens next**

- **verified:** the accepted bouts are saved. MIRA says "Great job! You've completed this set.", and the normal rest or next set follows.
- **Any other outcome:** the decision dialog opens. Its voice commands are exclusive: "repeat set", "watch demonstration", "continue without score".
  - **Repeat Set:** offered while `attemptNumber ≤ VERIFY_EXTRA_ATTEMPTS` (1). It does the following:
    - creates a new attempt ID;
    - resets the set counter and removes those repetitions from the total;
    - drops every held result of the rejected attempt;
    - shows the large figure in "Get ready", and waits for Start or "ready".
  - **Watch Demonstration:** plays the video in a dialog. "Back" returns to the decision.
  - **Continue Without Score:** saves only the not-scored rows. A `mixed_exercise` set also keeps its verified bouts.

**Score integrity**

- Results of a rejected or closed attempt are never saved.
- Late results are dropped by attempt ID.
- An unavailable score is never written as zero.
- No bout is saved twice.

The patient never sees confidences, margins or model outputs. The one exception is the existing spoken score, which is only spoken for verified bouts (see Open questions).

**Thresholds and where to change them**

- Kiosk `.env`:
  - `VITE_MIRA_VERIFY_ACCEPT_CONFIDENCE` (0.7)
  - `VITE_MIRA_VERIFY_HIGH_CONFIDENCE` (0.9; the existing bout check also uses 0.9)
  - `VITE_MIRA_VERIFY_MIN_MARGIN` (0.15)
  - `VITE_MIRA_VERIFY_EXTRA_ATTEMPTS` (1)
  - `VITE_MIRA_VERIFY_TIMEOUT_SECONDS` (20)
- These values are design choices from the specification. They have **not** been validated on robot data.

## Backend (phase 2, not done)

The current `bout_scores` table and the `kiosk-session` function require `po` and `cf` for scored rows. MIRA15 returns TS only (`po`/`cf` = null), so **MIRA15 scores are currently rejected and have never reached the therapist**. Verification records are kept in memory in `SessionRunner` only.

Phase 2 is prepared locally and never applied to hosted Supabase without approval. It covers:

- a migration for set attempts and verification records, and for TS-only scores;
- Edge Function validation;
- the therapist display.

## Tests

- Pose service: `tests/test_visibility.py` and the updated `tests/test_scoring.py`.
- Kiosk: `jointVisibility.test.ts`, `setVerification.test.ts` and `exerciseProgress.test.ts`. The wiring guard tests were updated for the verification timeout, the two new spoken lines and the monitor pause.

## Still to validate on the robot

- The figure matches what the camera sees, at 2–3 m.
- Hint timing and no flicker.
- The verification outcome for each of the 5 exercises performed correctly, and for deliberate wrong exercises.
- The false-reject rate at 0.70 / 0.90 / 0.15.
- Behaviour when the pose service is stopped mid-set (timeout → `insufficient_tracking`).
