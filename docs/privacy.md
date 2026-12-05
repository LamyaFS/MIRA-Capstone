# MIRA — Privacy Principles

## Project Context

MIRA is currently a **university research/capstone prototype**. It is not a commercial product, not a certified medical device, and is not deployed with real patients.

**This project does not claim compliance with HIPAA, GDPR, the UAE Personal Data Protection Law (PDPL), or any other legal or regulatory framework.** If MIRA were ever deployed with real patients, the applicable legal, regulatory, and institutional requirements would need a formal review before any real data is collected.

## Synthetic Data During Development

- Only **synthetic/demo data** may be used during development and testing.
- Synthetic records must be clearly fictional (e.g. "Demo Patient 01") and must not be derived from real individuals.
- **Real patient or participant information must never be committed to Git**, placed in seed files, screenshots, test fixtures, issue trackers, or documentation.

## Sensitivity of Medical and Rehabilitation Data

Medical, physiotherapy, and rehabilitation information — including diagnoses, injuries, exercise performance, mobility measurements, and progress notes — is **sensitive personal data**. Exposure could cause harm, embarrassment, or discrimination. MIRA treats all such data as sensitive by default, and it is protected as described in [security.md](security.md).

## Collect Only What Is Necessary

MIRA follows the principle of **data minimization**:

- Each data field must have a clear purpose tied to a project function.
- Optional or "nice-to-have" health details are not collected.
- Derived measurements (e.g. repetition counts, range-of-motion angles) are preferred over raw data.
- Data that is no longer needed should be deleted.

## Camera and Video

- The MIRA robot may use a camera to analyze exercise movement in a later phase.
- **Raw camera/video recordings are NOT stored by default.** Video should be processed in real time on the device, keeping only the derived metrics needed for monitoring.
- Any future feature that stores images or video would require explicit justification, explicit user consent, strict access controls, and a defined retention period.
- The pose service keeps the last 200 s of **derived** pose frames (joint positions, no images) in memory only, for scoring. The optional camera preview is served on the robot's loopback only (reached through an SSH tunnel during testing).

## Robot: Microphone, Spoken Scores and Local Files

**Microphone (voice commands).**
- Speech recognition (Vosk) runs **on the robot, offline**. Audio is processed in memory; it is **never written to disk** and never leaves the robot.
- Only phrases from a fixed command list (`kiosk/src/voice/phrases.json`) trigger anything.
- While serving, the voice log records **how many words** were heard and the confidence, **never what was said**. The latest recognised phrases are kept in memory and readable only on the robot's loopback (the kiosk). The manual microphone test (`python -m mira_voice test`) prints what it heard to the terminal, by design.
- Whisper (a second, local recogniser for unclear speech) starts only together with the assistant.

**Assistant: off for the presentation** (`ASSISTANT_ENABLED` not set; `VITE_MIRA_ASSISTANT_ENABLED` empty). When on, it runs locally (Whisper and a local language model on the robot). Its own log has only the length and category of each turn; it writes no reports file and never says it has "noted" anything for the physiotherapist. *Unverified:* whether the Whisper and llama servers' own logs (`logs/whisper.log`, `logs/llama.log`) contain transcripts or prompts; check before enabling the assistant with participants.

**Spoken scores.** After each bout of 5 repetitions MIRA says the AI estimate out loud (for example *"You scored 37 out of 50…"*, or *"About 21 out of 50. That's a rough estimate…"*). **Anyone in the room can hear it.** Test participants should know this before a session. The numbers are not shown on the patient's screen.

**Files on the robot** (not in the database, not in git):

| File | Contents | Note |
|---|---|---|
| `mira15_scores.jsonl` (`[mira15] results_file`) | One line per scored bout: time, exercise, score, spread, validity, frame count | No names or ids, but the times can be matched to a session. Delete it after each test day. |
| `logs/*.log` (kiosk stack) | Service status and errors; word counts for voice | No audio and no images. See the unverified note above for the assistant's servers. |

**In the database**, bout scores (TS, low-confidence flag, model kind and hash) are readable only by the patient's actively linked therapists; patients and robots can't read them.

## Future Collection of Real Participant Data

Before any real participant data is collected, the project would require at minimum:

- **Informed consent** from each participant, explaining what is collected and why.
- **Institutional and/or ethical approval** (e.g. a university research ethics board) where applicable.
- A defined **data retention policy** specifying how long data is kept and how it is deleted.
- A review of applicable legal and regulatory requirements.
- A process for participants to withdraw and have their data removed where applicable.

## Transparency

Users should eventually be able to understand:

- **What** data MIRA collects about them
- **Why** each type of data is collected
- **Who** can access it (e.g. only their assigned therapist)
- **How long** it is kept
- **How** to request access to or deletion of their data

A user-facing privacy notice is planned for a later phase, before any real users are involved.
