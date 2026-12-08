# MIRA robot app: engineering notes (kiosk, AI services, Jetson deployment)

Period covered: 2026-12-02 to 2026-12-07.
Scope: what runs on the robot's screen during a session, the AI services behind it, how it is deployed and started on the Jetson, what was tested and what is still open.
Navigation and the base are documented separately in `ROS_UGV_Backup/ugv_ws/src/mira/docs/mira_engineering.md`.

Status words used in this document:
- **robot-verified**: run on the Jetson and the result observed;
- **laptop-tested**: unit tests, type check and build pass on the laptop, not yet run on the robot;
- **not run**: written only.

---

## 1. Overview

The team dashboard (repo `LamyaFS/MIRA-Capstone`) has three apps:
- the therapist and patient **mobile app** (Expo);
- the **kiosk** (React + Vite), shown full screen on the robot's monitor;
- the **Supabase** back end (database and Edge Functions `start-session`, `kiosk-session`).

On top of the kiosk, the robot runs four local services, so that a session works without a cloud AI:

| Service | Port | What it does | Main model |
|---|---|---|---|
| kiosk (static files, `python3 -m http.server`) | 8080 | session screens in Firefox kiosk mode | – |
| pose service | 8766 (camera preview 8790) | Kinect v2 frames → YOLO keypoints → exercise check → MIRA15 score per bout | YOLO11s-pose, ST-GCN classifier, MIRA15 ensemble |
| voice service | 8767 | microphone → speech detection → text events for the kiosk | Vosk small en-us, Whisper small.en q5_1 |
| assistant service | 8768 | text + screen context → command or short spoken reply | Qwen2.5-0.5B-Instruct Q4_K_M |
| llama-server (llama.cpp b4600) | 8769 | LLM inference on the GPU | – |
| whisper-server (whisper.cpp v1.7.4) | 8770 | speech-to-text on the GPU | – |

All services listen on `127.0.0.1` only and accept requests from the kiosk origin `http://127.0.0.1:8080`.

Code location: local branch `mira-voice-scoring` of the team repo (`Capstone 2\dashboard`). It is kept on the laptop and the Jetson only, never pushed. The robot runs the build of commit **`a32173b`** plus the plan-screen patch (section 6.1).
Jetson install folder: `/home/jetson/mira_dashboard` (`pose-service/`, `voice-service/`, `assistant-service/`, `assistant/` (llama.cpp, whisper.cpp, models), `MIRA15/`, `models/`, `config/`, `kiosk_dist/`, `logs/`, `results/`, scripts).

### 1.1 Session data flow

1. The patient taps **Start on MIRA** on the phone. `start-session` creates the session for the robot linked to that patient. The kiosk picks it up through `kiosk-session`.
2. The kiosk shows the plan, then each exercise: instructions and video, a countdown, then the set.
3. During a set the pose service keeps a rolling buffer of YOLO keypoints from the Kinect.
4. Repetitions are counted by voice or touch (no camera rep counter). When the patient says "done", 5 repetitions are added and the kiosk asks the pose service to analyse that time window (`GET /v1/bout/E<n>/<from>/<to>`):
   - **exercise check:** the ST-GCN classifier looks at the window. If a *different* exercise wins with at least 90 % confidence, the bout is not scored and MIRA asks the patient to follow the exercise on screen;
   - **score:** otherwise MIRA15 scores the bout (TS, 0–50).
5. MIRA says the score with a short comment, the card shows it, and the kiosk saves it to `bout_scores` through `kiosk-session`. The pose service also appends one line per bout to `results/mira15_scores.jsonl` (time, exercise, score; no names).
6. The therapist app shows TS out of 50 per bout, set and exercise averages, and a "Low confidence" tag.

---

## 2. Camera and pose service

### 2.1 Pipeline
- **Camera:** Kinect v2 through libfreenect2 (`~/freenect2`, CUDA packet pipeline). The colour image is 1920×1080, with depth registered to it.
- **YOLO runs once per frame** on the full colour image (`yolo11s-pose.pt`, `imgsz 640`, person confidence 0.4). The same 17 keypoints feed both the classifier and MIRA15.
- **3D lifting:** each keypoint takes the median depth of a 5 px patch, valid range 0.5–4.5 m.
- **Classifier:** `kivo_stgcn_classifier_yolo12.pt` (5 exercises E1–E5). It runs once per bout; the 4 s live check is off, at the user's choice.
- **Scorer:** MIRA15 with run dirs `runs/all_seed145`, `146` and `147`. TS is the mean of the three, with their spread.
- **Integrity:** before loading, the service checks the SHA-256 of the YOLO model, the classifier and all 15 MIRA15 checkpoints against `config/pose.ini`. A missing, extra or changed file means the service refuses to start.

### 2.2 Fixes made on the robot
- **Mirror image.** On 2026-12-02 the left/right self-check failed with `labels_swapped`: libfreenect2 delivers the colour and depth images mirrored. New setting `[camera] unmirror = true` flips both images before YOLO and uses `cx = 1919 − cx`, the same as MIRA15's own live app. Laptop-tested. The check `"mirrorCheck":"passed"` has **not** been confirmed on the robot in the notes.
- **Partly visible body.** At first, bouts where joints were missing in more than 20 % of frames were refused ("body not fully visible"). Now they are still scored, marked **low confidence**, and spoken as "a rough estimate". The exercise check is skipped for them. Laptop-tested (109 pose tests), then deployed.
- **Diagnostics:** `logs/pose.log` records every bout and check result, missing joints, and MIRA15 refusal reasons. `logs/camera.jpg` is saved every 5 s with boxes and joints. A live **camera preview** on port 8790 can be viewed from the laptop through an SSH tunnel.

### 2.3 Measured performance (robot-verified)

| Power mode | Pose fps | YOLO per frame |
|---|---|---|
| 15 W | 9.5–11.3 | 52–64 ms |
| MAXN_SUPER | 14.6 | 38 ms |

MAXN_SUPER caused "system throttled due to over-current" on the robot's supply. The recommended mode is **25 W** (`sudo nvpmodel -m 1`); fall back to 15 W (`-m 0`) if the warning continues. `sudo jetson_clocks` must be run again after each reboot.

---

## 3. Voice service

### 3.1 Design
- Microphone: the wireless mic card (`plughw:CARD=microphone,DEV=0`), 16 kHz. The Kinect array ("Sensor") is not used.
- **Vosk** (`vosk-model-small-en-us-0.15`) detects utterances and gives a first transcript with per-word confidence.
- **Whisper** (`ggml-small.en-q5_1.bin` on whisper-server) re-transcribes every utterance (`whisper_all = true`). This gives far better free speech than Vosk.
- **Filters:**
  - utterances shorter than 400 ms or quieter than RMS 200 are dropped;
  - Vosk alone accepts a command when every word is at least 0.6 confident;
  - the kiosk ignores speech that overlaps MIRA's own speech (echo filter).
- **Fallback:** if Whisper is down, the voice service sends Vosk's own text instead, so exact commands still work.
- The kiosk polls `GET /v1/voice/after/<id>` for new "heard" events.

### 3.2 How a sentence is handled in the kiosk
1. **Exact command** for the current screen (from `phrases.json`, for example "start", "I'm ready", "done", "next exercise"): runs immediately.
2. **Otherwise**, the sentence goes to the assistant **only if it contains MIRA's name** (`kiosk/src/voice/wake.ts`): mira, meera, mirah, myra, mirra, meira, maira, amira, mera, mirror, optionally after hey/hi/ok. The name is removed before sending. Without the name the sentence is ignored, so side conversations stay silent.
3. Banners on screen: **"Heard: …"** for 3 s, **"MIRA: …"** (the reply) for 8 s.

Voice commands that end or skip something (End Session, Skip Exercise) ask "Are you sure…?" first. English only.

### 3.3 History of the voice problems (why it is built this way)
- Vosk alone with a strict grammar turned most speech into commands and barely heard the patient.
- Confidence 0.9 meant repeating commands many times; lowered to 0.6.
- Confident Vosk text never reached the LLM; now Whisper hears everything (fix5, the version the user preferred).
- Whisper crashed with GPU out-of-memory when it started after the other models; fixed by the start order and the warm-up (section 5).

---

## 4. Assistant (on-robot LLM)

### 4.1 Request and response
`POST /v1/assistant/turn` with:
- the patient's sentence;
- the screen context: screen name, on-screen status, exercise, set, repetitions, last score;
- the list of commands available on that screen, each with a description.

The LLM is constrained by a JSON schema to return `{command, reply}`, where `command` is `none` or one of the screen's command ids, and `reply` is at most 240 characters. Answers are capped at 60 tokens. The fixed part of the prompt is cached between turns.

### 4.2 Prompt (`assistant-service/mira_assistant/llm.py`)
MIRA is a friendly physiotherapy robot.
- She picks a command only when the patient clearly asks for that action; otherwise `none` and one warm sentence.
- She never says she is doing something unless she chose its command.
- She never repeats the patient's words.
- She gives no medical or medication advice and never invents scores.

Three worked examples are included. They help the 0.5B model a lot.

### 4.3 Safety rules (before and after the LLM, `safety.py`, `logic.py`)
- **Red flags** are caught by regular expressions *before* the LLM is asked: chest, breathing, dizziness, pain, nausea, fall, numbness. They get a fixed reply ("Please stop now and sit down…") and the exercise pauses. Chest and breathing get the urgent version ("…call for help right away").
- **Fatigue or thirst** ("tired", "need water", "too hard") gets a fixed rest reply with no LLM call.
- **Blocked replies:** any reply mentioning medication, doses, diagnosis, ice and similar is replaced.
- **False promises** (fix7): if no command is available and the reply promises an action ("I'll start…"), it is replaced with what the screen actually offers.
- **Echo replies**, which just repeat the patient's words, are replaced with "Sorry, I didn't quite catch that…".
- **Command guard** (`jetson_deploy/assistant_command_guard_patch.py`): if the LLM picks a command but the sentence has none of that command's cue words, the choice is logged and the LLM is asked again with no commands. Example: "MIRA, how are you" was turned into a command. Laptop-tested on versions 3679275, 609155a and a32173b. **Not installed on the robot yet.**

### 4.4 Model choice

| Model | Result on the Jetson |
|---|---|
| Qwen2.5-1.5B Q4_K_M | only 14 layers fit on the GPU next to pose and Whisper; 4–9 s per reply, too slow |
| Llama-3.2-1B Q4_K_M | did not fit next to pose and Whisper; removed |
| **Qwen2.5-0.5B Q4_K_M** (468 MB) | fully on the GPU; deployed |
| any model on the CPU | far too slow; the user forbids it |

---

## 5. Running it on the Jetson

### 5.1 GPU memory and the start order (robot-verified 2026-12-07)
The Orin Nano shares 8 GB between CPU and GPU. With PyTorch (pose) loaded first, llama.cpp crashes on the GPU (`cublasCreate` failed, `mul_mat_q` CUDA error), and Whisper can run out of memory on its first transcription. The working order, now built into `start.sh` by `jetson_deploy/mira_start_order_patch.py`:

1. **whisper-server**, then one warm-up transcription (`jfk.wav`), so it takes its buffers while memory is free;
2. **llama-server on the GPU**:
   - `GGML_CUDA_ENABLE_UNIFIED_MEMORY=1`;
   - `-ngl 99 -c 1024 --parallel 1`;
   - `LLM_EXTRA="-b 256 -ub 128"` (smaller batches, so less scratch memory);
   - wait for `/health`, then a 1-token warm-up; if it does not answer, `start.sh` prints `llm did not start - see logs/llama.log`;
3. assistant service;
4. **pose service** (PyTorch: YOLO, classifier, MIRA15); wait until it reports fps;
5. voice service, kiosk HTTP server, audio sink, Firefox.

Rules learned the hard way:
- Never start the pose service before the LLM.
- After many restarts GPU memory gets fragmented. **Reboot** rather than restarting services again and again.
- `config/assistant.env` must keep `LLM_GPU_LAYERS=99` and must not contain `--device none`.

### 5.2 Scripts and configuration
- `start.sh`: stops any old instance, then starts in the order above; ends with `status.sh`.
- `stop.sh`: stops everything.
- `status.sh`: health of each port, the active audio sink, and the kiosk HTTP code.
- `listen.sh`: microphone test.
- `setup.sh`, `setup_assistant.sh`: one-time installs. The llama.cpp and whisper.cpp builds use `JOBS=2` and `setsid nohup`, because SSH drops killed earlier builds.
- `config/pose.ini`, `voice.ini`, `assistant.ini`: ports, models, thresholds, hashes.
- `config/assistant.env` (not in git): `ASSISTANT_ENABLED`, `LLM_MODEL`, `LLM_GPU_LAYERS`, `WHISPER_MODEL`, `LLM_EXTRA`.
- Files copied from Windows must have LF line endings; CRLF broke `start.sh` once.

### 5.3 Display, audio and power settings
- Monitor (T090A) over DisplayPort; Firefox kiosk profile `/home/jetson/mira_kiosk_profile`. The X display is usually `:1`; when the monitor was off at boot Firefox failed with "cannot open display", so start the stack only after the monitor is on, and pass the display found in `/tmp/.X11-unix` as `KIOSK_DISPLAY`.
- **Audio** goes through **PulseAudio**:
  - kiosk speech uses the Piper voice via speech-dispatcher; the speaker is on the monitor's AUX output;
  - after a reboot the default sink returns to the USB card, so `start.sh` selects `KIOSK_SINK` (the HDA/DisplayPort sink), unmutes it and restarts speech-dispatcher.
  - **Never restart or remove PulseAudio while the stack runs.** This was done once and left Firefox and speech-dispatcher without sound until a reboot.
- Screen sleep: the monitor must stay on during a session (asked 2026-12-05); the autostart script disables blanking with `xset`.

### 5.4 Boot autostart (`jetson_deploy/mira_autostart_setup.sh`, not run)
- GDM auto-login for `jetson`; the password is kept.
- `~/.config/autostart/mira-kiosk.desktop` runs `~/mira_dashboard/autostart.sh`: wait 20 s, disable screen blanking, then `KIOSK_DISPLAY=$DISPLAY start.sh`.
- It skips the Whisper warm-up and `LLM_EXTRA` steps if the start-order patch already added them.

### 5.5 Updating the robot
Updates are tar files built on the laptop (`Capstone 2\jetson_deploy`):
1. copy with `scp`;
2. `stop.sh`;
3. `tar -xf … -C ~/mira_dashboard`;
4. `start.sh`.

A full copy of our stack before Lamya's install is kept in `~/sara-stack-2026-12-05`. Main packages:

| Package | Content |
|---|---|
| `mira_dashboard.tar` | first full install |
| `mira_update_mirror_audio.tar` | Kinect un-mirroring, audio sink at start |
| `mira_update_scorecard.tar` | "Recognised: …" line, diagnostics for unscored bouts |
| `mira_assistant_setup.tar`, `mira_update_assistant.tar` | llama.cpp / whisper.cpp build, assistant service |
| `mira_update_start.tar` | start order v1, `ask` test command |
| `fix1`–`fix3` | partial-body scoring, camera snapshots and preview, command threshold 0.6, unmatched text to the LLM |
| `fix4` | Qwen 0.5B, Whisper small.en q5_1, fixed fatigue reply |
| `fix5` | Whisper hears everything, prompt update, larger text (preferred voice setup) |
| `fix6` | screen context and examples in the prompt, echo-reply filter |
| `fix7` | no false promises |
| `fix8` | kiosk only: MIRA answers only when called by name |
| `fix9` | Whisper/LLM warm-up, clear start warnings, Vosk fallback |
| `mira_rollback_fix5_fix8.tar` | back to fix5 + fix8 after the 2026-12-05 merge broke voice |
| `mira_update_planfit.tar` | plan-screen redesign (section 6.1) |
| `mira_start_order_patch.py` | final GPU start order (section 5.1) |

---

## 6. Kiosk and mobile app changes

### 6.1 Plan screen without scrolling (robot-verified 2026-12-07)
Problem: on the robot monitor the plan screen overlapped and needed scrolling. The "Before you start" panel forced a small font.

Changes, on top of `a32173b` (patch `jetson_deploy/kiosk_plan_fit_on_a32173b.patch`):
- "Before you start" and the lead line were removed.
- A large **info strip** shows the welcome with the patient's name, the date and the number of exercises.
- The exercise list uses **two columns when there are more than 3 exercises**. Row height is limited, and a CSS container query switches narrow rows to a compact layout: smaller picture, short dose ("2×10"), status in place of the dose, no chevron.
- The voice badge moved to the top centre.
- **Fit-to-screen bug fixed:** `useFitToScreen` computed its list of scrolling elements only once, so later content was never shrunk. It now re-reads them on every pass.

Checked on 1024×600, 800×480, 1280×800 and 1920×1080 screenshots. 172 kiosk tests, type check, build and lint pass.

### 6.2 Other kiosk behaviour
- Spoken score after each bout of 5: "You scored N out of 50." plus a band comment. The bands are ≥ 40 "Great control", ≥ 30 "Good work…", otherwise "Let's slow down…". The 40 and 30 thresholds are **placeholders** awaiting the therapist.
- Spoken reasons for unscored bouts: not visible, two people, too short.
- Larger text and a rest panel between sets.
- "Counted by voice or touch" label, which replaced "development mode".

### 6.3 Patient app: start a session from home (laptop-tested)
`mobile/app/patient/(tabs)/home.tsx` has a primary button: **Start on MIRA** when the patient is linked to a robot, otherwise **Start Session** (hook `useStartSession`). "View Exercise" becomes the secondary button. Type check and the 36 related tests pass; not yet tried on a phone.

---

## 7. Database (Supabase)
- Table `bout_scores` (migrations `20261120120000_bout_scores.sql`, `20261205…_total_only.sql`), with `po_score`, `cf_score`, `total_score`, `model_kind` (`mira15` or `kimore`) and `low_confidence`.
- Edge Function `kiosk-session` v6 saves MIRA15 bouts (TS only) and KIMORE bouts (PO + CF). The hosted migration `20261205120000` and v6 were applied by Lamya on 2026-12-05; we do not apply migrations to hosted Supabase.
- The kiosk retries network and 5xx errors and shows "score not saved" when saving fails.

---

## 8. Test summary

| Area | Result |
|---|---|
| Pose service | 109–110 tests pass (laptop); fps and YOLO timing measured on the robot |
| Voice service | 34 tests pass (laptop); Whisper + Vosk working on the robot |
| Assistant | 16–18 tests pass (laptop); replies on the robot with the GPU start order (2026-12-07) |
| Command guard | unittest OK on three versions (laptop); not installed |
| Kiosk | 172 tests, `tsc`, build, oxlint (laptop); plan screen checked on the robot |
| Mobile home button | `tsc` + 36 tests (laptop); not on a phone |
| Autostart | not run |

---

## 9. Open issues and next steps
1. Install the command guard on the robot. Optionally strengthen "Amira" recognition: it is in the name list, but Whisper often writes it differently.
2. Run `mira_autostart_setup.sh` and test a cold boot.
3. Confirm `"mirrorCheck":"passed"` on the robot.
4. Therapist to confirm the spoken score bands (40 / 30).
5. **Scoring model update:** the new MIRA15 8-checkpoint PO/CF/TS ensemble.
   - TS is the main score; PO and CF are indicative sub-scores; PO is hidden for the squat.
   - "Model disagreement" hint.
   - A migration for the user to apply, and a local queue for unsynced scores.
6. **Robot mission:**
   - the patient's button starts the robot stack (bringup, camera, Nav2, UWB);
   - the robot finds and drives to the patient and stops 3 m away;
   - the kiosk session runs, with the AI services paused while driving;
   - the robot returns to its saved start pose;
   - the charging dock comes later.
7. Wi-Fi power saving on the Jetson (listed as open on 2026-12-05).
