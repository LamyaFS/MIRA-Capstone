# MIRA — Database Design

> **Status: Phase 1B — design only.**
> This document describes the planned MVP database schema. No SQL migrations have been written and no Supabase database state has been changed. Types, constraints, and policies described here are intentions for **migration review**, not implemented behaviour.

MIRA is a physiotherapy monitoring system made up of:

- a **patient mobile app**
- a **therapist mobile app**
- a **robot/kiosk interface** (kiosk screen + Jetson AI device)
- **one shared Supabase backend** (Auth, Postgres, Realtime, Edge Functions)

See also: [architecture.md](architecture.md), [security.md](security.md), [privacy.md](privacy.md).

---

## MVP Scope

### Patient Condition Categories

The MVP supports exactly three patient rehabilitation groups:

| Stored value      | UI label            |
|-------------------|---------------------|
| `lower_back_pain` | Lower Back Pain     |
| `stroke`          | Stroke              |
| `parkinsons`      | Parkinson's Disease |

**Healthy participants in the KIMORE dataset are control subjects for the dataset and are NOT a patient category in the MIRA application.** They exist only as training/reference data for the AI model.

### Exercises

The MVP uses five rehabilitation exercises:

| Code | Name               |
|------|--------------------|
| E1   | Arm Lift           |
| E2   | Lateral Trunk Tilt |
| E3   | Trunk Rotation     |
| E4   | Pelvic Rotation    |
| E5   | Squat              |

> **A patient's condition must NOT automatically prescribe exercises.**
> Therapists decide which exercises are appropriate for each patient, because patients with the same condition may require different rehabilitation plans.

---

## General Conventions

### Timestamps

- All timestamps are planned as **`timestamptz`**.
- `created_at`: `default now()`.
- `updated_at`: `default now()`, automatically maintained (e.g. by an update trigger).
- Tables with `updated_at`: `profiles`, `therapist_patients`, `assignments`, `devices`, `rehab_sessions`, `session_exercises`, `therapist_notes`.

### Identifiers

- All primary keys are **UUIDs**.
- `profiles.id` is the same value as `auth.users.id`, so every table that references `profiles.id` is indirectly tied to the user's Auth identity.

### Deletion

- MVP client applications (mobile and kiosk) have **no delete permissions** on clinical records.
- **Cascading deletion must not be used casually.** Deactivation via `is_active` / `status` fields is preferred where appropriate.
- The exact `ON DELETE` behaviour of every foreign key is marked for **migration review**.
- A formal **retention and deletion policy** must be designed before any real-patient use.

---

## Roles and Onboarding

### Canonical role source

`profiles.role` is the **canonical source** of a user's role. Allowed values:

| Role        | Linked row      |
|-------------|-----------------|
| `patient`   | `patients`      |
| `therapist` | `therapists`    |
| `kiosk`     | `devices`       |

- A `patients` row must correspond to a profile with `role = 'patient'`.
- A `therapists` row must correspond to a profile with `role = 'therapist'`.
- A `devices` row must correspond to a profile with `role = 'kiosk'`.
- This consistency will be **enforced in the migration/database layer** (e.g. constraints or triggers), not by client code.
- **Clients may not change roles**, including their own.
- **Privileged roles are never derived from user-supplied signup metadata** (e.g. `raw_user_meta_data` / `user_metadata`), which the user controls.

### MVP onboarding

**Unrestricted public signup is disabled for the MVP.** All accounts are created by developers using **controlled seed/admin tooling**, with synthetic/demo data only:

- **Demo patient accounts** are provisioned through controlled seed/admin tooling.
- **Therapist accounts** are provisioned through controlled seed/admin tooling.
- **Kiosk/device accounts** are provisioned through controlled seed/admin tooling.
- **Production onboarding** (self-registration, invitations, administrator flows) is **future work**.

Both the **local Supabase config** (`supabase/config.toml` — e.g. `auth.enable_signup`, `auth.email.enable_signup`) and the **hosted Supabase Auth settings** must eventually be configured to reflect this. Neither has been changed yet.

---

## Tables

### 1. `profiles`

**Purpose:** Basic profile for every authenticated user.

| Field        | Type        | Notes |
|--------------|-------------|-------|
| `id`         | UUID        | Primary key. References `auth.users.id`. |
| `full_name`  | text        | Required for all roles. |
| `role`       | enum/text   | Required. Allowed values: `patient`, `therapist`, `kiosk`. Canonical role source. |
| `avatar_url` | text        | Nullable. |
| `created_at` | timestamptz | `default now()`. |
| `updated_at` | timestamptz | `default now()`, automatically maintained. |

**Security notes**

- Users must **never** be able to promote or change their own role from the client. Role assignment happens only through controlled seed/admin tooling.
- Authentication passwords are **not** duplicated here — Supabase Auth manages credentials.
- Email is **not** stored in this table unless it is later determined to be necessary; Supabase Auth already stores the login email.

**Kiosk profile naming**

- `full_name` remains required for all roles in the MVP. For a kiosk profile it holds a display value such as `MIRA Robot 01`.
- `devices.name` may contain the same display value. This minor duplication is **acknowledged**; normalization is left for later.

---

### 2. `patients`

**Purpose:** Minimal patient-specific rehabilitation information.

| Field            | Type        | Notes |
|------------------|-------------|-------|
| `id`             | UUID        | Primary key. |
| `profile_id`     | UUID        | Required. Unique. Foreign key → `profiles.id` (profile must have `role = 'patient'`). |
| `patient_code`   | text        | Required. Unique. Example: `P104`. |
| `condition_type` | enum/text   | Required. Allowed values: `lower_back_pain`, `stroke`, `parkinsons`. |
| `created_at`     | timestamptz | `default now()`. |

**`condition_type` UI labels**

| Value             | UI label            |
|-------------------|---------------------|
| `lower_back_pain` | Lower Back Pain     |
| `stroke`          | Stroke              |
| `parkinsons`      | Parkinson's Disease |

**Migration review:** `condition_type` should be constrained to exactly these three values (e.g. via an enum type or `CHECK` constraint).

**Privacy rules — NOT included in the MVP**

- full date of birth
- home address
- phone number
- detailed medical history / diagnosis history
- medications
- disease severity
- insurance information
- any other unnecessary identifiers or medical information

**Notes**

- Healthy KIMORE participants are training/control subjects only and are **not** a MIRA patient type.
- `condition_type` must **not** automatically determine exercise assignment. Exercise assignments are made by the therapist (see [`assignments`](#6-assignments)).
- The kiosk does **not** receive ordinary read access to this table (see [Kiosk Data Access](#kiosk-data-access)).

---

### 3. `therapists`

**Purpose:** Marks a profile as a therapist.

| Field        | Type        | Notes |
|--------------|-------------|-------|
| `id`         | UUID        | Primary key. |
| `profile_id` | UUID        | Required. Unique. Foreign key → `profiles.id` (profile must have `role = 'therapist'`). |
| `created_at` | timestamptz | `default now()`. |

License numbers, specialty, phone numbers, and similar details are **not** stored unless later required.

Patients do **not** read this table directly (see [Patient-Visible Therapist Identity](#patient-visible-therapist-identity)).

---

### 4. `therapist_patients`

**Purpose:** Defines exactly which therapist may access which patient, and retains the history of those relationships.

| Field           | Type        | Notes |
|-----------------|-------------|-------|
| `id`            | UUID        | Primary key. |
| `therapist_id`  | UUID        | Foreign key → `therapists.id`. |
| `patient_id`    | UUID        | Foreign key → `patients.id`. |
| `assigned_at`   | timestamptz | `default now()`. |
| `unassigned_at` | timestamptz | Nullable. Set when the relationship is ended. |
| `is_active`     | boolean     | Only active relationships grant access. |
| `updated_at`    | timestamptz | `default now()`, automatically maintained. |

- **This table is the authorization source of truth for therapist access.**
- A therapist must **NOT** gain access to every patient simply because their role is `therapist`.
- **All access checks must require `is_active = true`.**
- `(therapist_id, patient_id)` is **not** globally unique forever. Historical inactive relationships are **retained**, so the same pair may appear more than once over time.
- **Migration review:** enforce that there is **only one active relationship** for the same therapist/patient pair (e.g. a partial unique index on `(therapist_id, patient_id)` where `is_active = true`).
- Ending a relationship sets `is_active = false` and `unassigned_at`; re-assigning creates a new row rather than reactivating the old one.

---

### 5. `exercises`

**Purpose:** Shared rehabilitation exercise library.

| Field                 | Type        | Notes |
|-----------------------|-------------|-------|
| `id`                  | UUID        | Primary key. |
| `code`                | text        | Unique. |
| `name`                | text        | |
| `description`         | text        | |
| `instructions`        | text        | |
| `category`            | text        | |
| `default_sets`        | integer     | Planned constraint: `> 0`. |
| `default_repetitions` | integer     | Planned constraint: `> 0`. |
| `is_active`           | boolean     | |
| `created_at`          | timestamptz | `default now()`. |

**Initial records**

| `code` | `name`             |
|--------|--------------------|
| E1     | Arm Lift           |
| E2     | Lateral Trunk Tilt |
| E3     | Trunk Rotation     |
| E4     | Pelvic Rotation    |
| E5     | Squat              |

These exercises may be available to all three patient groups, but **assignment must remain therapist-controlled**.

---

### 6. `assignments`

**Purpose:** Exercises prescribed by a therapist to a patient.

| Field          | Type        | Notes |
|----------------|-------------|-------|
| `id`           | UUID        | Primary key. |
| `patient_id`   | UUID        | Foreign key → `patients.id`. |
| `therapist_id` | UUID        | Foreign key → `therapists.id`. |
| `exercise_id`  | UUID        | Foreign key → `exercises.id`. |
| `sets`         | integer     | Planned constraint: `> 0`. |
| `repetitions`  | integer     | Planned constraint: `> 0`. |
| `frequency`    | text        | |
| `instructions` | text        | Nullable. |
| `is_active`    | boolean     | |
| `assigned_at`  | timestamptz | `default now()`. |
| `updated_at`   | timestamptz | `default now()`, automatically maintained. |

**Security**

- Only a therapist with an **active** `therapist_patients` relationship to the patient may create or update assignments for that patient.
- Patients may **read** their own assignments but **cannot** prescribe exercises.

**Prescription history**

- An existing prescription is **not overwritten** when its sets, repetitions, or instructions meaningfully change.
- Preferred MVP behaviour:
  1. **deactivate** the previous assignment (`is_active = false`)
  2. **create a new** assignment row with the new prescription
- This preserves basic prescription history even before the audit system exists.
- Completed rehab sessions are also protected by the prescription snapshot stored in `session_exercises` (see below).

---

### 7. `devices`

**Purpose:** Registered MIRA robot/kiosk devices.

| Field          | Type        | Notes |
|----------------|-------------|-------|
| `id`           | UUID        | Primary key. |
| `profile_id`   | UUID        | Required. Unique. Foreign key → `profiles.id` (profile must have `role = 'kiosk'`). |
| `device_code`  | text        | Unique. Example: `MIRA-001`. |
| `name`         | text        | Example: `MIRA Robot 01`. |
| `is_active`    | boolean     | |
| `last_seen_at` | timestamptz | Nullable. |
| `created_at`   | timestamptz | `default now()`. |
| `updated_at`   | timestamptz | `default now()`, automatically maintained. |

- `profiles.id` already maps to `auth.users.id`, so `profile_id` ties the device to its own Auth identity.
- A kiosk/device **authenticates separately** with its own account.
- It is **not** a normal patient or therapist account.

---

### 8. `rehab_sessions`

**Purpose:** One rehabilitation session performed by a patient.

| Field          | Type        | Notes |
|----------------|-------------|-------|
| `id`           | UUID        | Primary key. |
| `patient_id`   | UUID        | Foreign key → `patients.id`. |
| `device_id`    | UUID        | Nullable. Foreign key → `devices.id`. Set **only** by the trusted pairing flow. |
| `status`       | enum/text   | Allowed values: `pending`, `active`, `completed`, `cancelled`. |
| `started_at`   | timestamptz | Nullable. |
| `completed_at` | timestamptz | Nullable. Planned constraint: not before `started_at`. |
| `created_at`   | timestamptz | `default now()`. |
| `updated_at`   | timestamptz | `default now()`, automatically maintained. |

- A patient/client may **NOT** directly set `rehab_sessions.device_id`.
- Rehab sessions begin **unbound** (`device_id` is null) with status `pending`, and are later bound to a kiosk through the trusted pairing flow (see [Device Pairing](#device-pairing)).
- The kiosk does **not** write to this table directly. Status changes on a kiosk go through trusted Edge Functions (see [Trusted Backend](#trusted-backend-edge-functions)).

---

### 9. `session_exercises`

**Purpose:** Individual exercises performed within one rehab session.

| Field                     | Type        | Notes |
|---------------------------|-------------|-------|
| `id`                      | UUID        | Primary key. |
| `rehab_session_id`        | UUID        | Foreign key → `rehab_sessions.id`. |
| `exercise_id`             | UUID        | Foreign key → `exercises.id`. |
| `assignment_id`           | UUID        | Nullable. Foreign key → `assignments.id`. |
| `sequence_number`         | integer     | Order within the rehab session. Planned constraints: `> 0`, unique within a rehab session. |
| `prescribed_sets`         | integer     | Required. Snapshot. Planned constraint: `> 0`. |
| `prescribed_repetitions`  | integer     | Required. Snapshot. Planned constraint: `> 0`. |
| `prescribed_instructions` | text        | Nullable. Snapshot. |
| `sets_completed`          | integer     | Planned constraint: `>= 0`. |
| `repetitions_completed`   | integer     | Planned constraint: `>= 0`. |
| `status`                  | enum/text   | Allowed values: `pending`, `active`, `completed`, `skipped`. |
| `started_at`              | timestamptz | Nullable. |
| `completed_at`            | timestamptz | Nullable. |
| `updated_at`              | timestamptz | `default now()`, automatically maintained. |

**Creation**

- `session_exercises` are **NOT** created directly by patients or kiosks.
- A **trusted backend operation** creates them when a rehab session begins, based on the patient's **active assignments**.

**Prescription snapshot**

- `prescribed_sets`, `prescribed_repetitions`, and `prescribed_instructions` **snapshot the prescription at the time of the session**.
- Later changes to `assignments` therefore **do not alter historical rehab session records**.

---

### 10. `scores`

**Purpose:** AI-generated rehabilitation quality score for one performed exercise.

| Field                 | Type        | Notes |
|-----------------------|-------------|-------|
| `id`                  | UUID        | Primary key. |
| `session_exercise_id` | UUID        | Unique. Foreign key → `session_exercises.id`. |
| `primary_outcome`     | numeric     | |
| `control_factor`      | numeric     | |
| `total_score`         | numeric     | |
| `model_version`       | text        | Identifies the AI model that produced the score. |
| `created_at`          | timestamptz | `default now()`. |

**Intended KIMORE-based ranges**

| Score                    | Intended range |
|--------------------------|----------------|
| `primary_outcome` (PO)   | 3–15           |
| `control_factor` (CF)    | 7–35           |
| `total_score`            | 10–50          |

- `numeric` is used rather than `integer` because future ML models may output decimal predictions.
- **Migration review:** range constraints are planned but not yet written.
- Scores are written **only through the trusted scoring path** (see [Trusted Backend](#trusted-backend-edge-functions)). Patients, therapists, and the kiosk cannot directly insert or edit scores.

---

### 11. `feedback`

**Purpose:** AI-generated movement observations for one performed exercise.

| Field                 | Type        | Notes |
|-----------------------|-------------|-------|
| `id`                  | UUID        | Primary key. |
| `session_exercise_id` | UUID        | Foreign key → `session_exercises.id`. |
| `source`              | text        | Initial value: `ai`. Planned constraint: limited to allowed sources. |
| `severity`            | enum/text   | Allowed values: `positive`, `info`, `warning`. |
| `message`             | text        | |
| `created_at`          | timestamptz | `default now()`. |

**Example messages**

- Good knee flexion
- Excessive forward trunk lean
- Left/right asymmetry detected

> **AI feedback is NOT a clinician statement.** It is an automated movement observation and must never be presented as a diagnosis or a therapist's clinical judgement.

- `severity` describes the tone of an observation only. It is unrelated to disease severity, which is not stored in the MVP.
- Feedback is written **only through the trusted scoring path**, never directly by an ordinary client.

---

### 12. `therapist_notes`

**Purpose:** **Private** clinician comments, stored separately from AI observations.

| Field                 | Type        | Notes |
|-----------------------|-------------|-------|
| `id`                  | UUID        | Primary key. |
| `session_exercise_id` | UUID        | Foreign key → `session_exercises.id`. |
| `therapist_id`        | UUID        | Foreign key → `therapists.id`. The note's author. |
| `note`                | text        | |
| `created_at`          | timestamptz | `default now()`. |
| `updated_at`          | timestamptz | `default now()`, automatically maintained. |

- Therapist notes are **private clinician notes** in the MVP.
- **Patients cannot read `therapist_notes`.**
- A therapist may read therapist notes **only while they have an active `therapist_patients` relationship** to the rehab session's patient.
- If that relationship becomes inactive, the therapist **loses access — even to notes they previously authored**.
- Historical notes **remain stored**. Therapists **currently** authorized for that patient may read relevant historical notes, including notes written by previously assigned therapists.
- A therapist may create notes only while actively assigned, and only the author may update a note, and only while still actively assigned.
- If patient-visible therapist guidance is needed later, it will be a **separate patient-facing feature**, not a reuse of private `therapist_notes`.
- **AI feedback and therapist notes must remain separate.** Therapist notes are never stored in `feedback`, and AI output is never stored in `therapist_notes`.

---

## Trusted Backend (Edge Functions)

### Kiosk write model

The kiosk must **NOT** directly insert or update:

- `rehab_sessions`
- `session_exercises`
- `scores`
- `feedback`

The kiosk has **no generic table-write permission** to these clinical tables. All device-sensitive writes go through **trusted Supabase Edge Functions**:

```
Jetson / Kiosk
    |
    | authenticated request with kiosk Supabase session
    v
Supabase Edge Function
    |
    | verify caller identity
    | verify profiles.role = kiosk
    | verify matching devices.profile_id
    | verify device is active
    | verify rehab session is assigned to device
    | validate requested state transition / score payload
    v
Database write using trusted server credentials
```

Planned operations (names illustrative, not final) include: start a rehab session, update session exercise state, complete/cancel a rehab session, and submit scores + AI feedback.

### Trusted scoring path

Scoring follows the same model:

```
Kiosk
  -> authenticated trusted backend / Supabase Edge Function
  -> validate kiosk identity
  -> verify rehab session belongs to that device
  -> validate exercise/session relationship
  -> validate score input
  -> write scores + AI feedback
```

Score input validation covers the documented ranges, the presence of `model_version`, and allowed feedback `source`/`severity` values.

### Trusted backend security

- Edge Functions may use a Supabase **secret key server-side only**.
- Because that trusted key **bypasses RLS**, every sensitive Edge Function must **explicitly validate**:
  - the authenticated caller
  - the caller's role
  - the device identity
  - the device's active state
  - rehab session ownership (bound to that device / belonging to the right patient)
  - the exercise/session relationship
  - the requested operation (including allowed state transitions)
  - score ranges, where applicable
- Functions must be **narrow and operation-specific**, never a generic database proxy.
- The secret key must **never** be exposed to Expo, Vite, the kiosk browser bundle, or Git.

### Prototype limitation: compromised kiosk

Authentication can prove **which registered kiosk** submitted data, but it **cannot by itself prove that the physical movement or AI result was genuine**. A compromised authorized device could submit plausible but false values.

For the capstone MVP this is an **accepted limitation**. Future production systems could consider:

- device attestation
- signed telemetry
- stronger hardware/device identity
- server-side anomaly detection

None of these are implemented now.

---

## Device Pairing

A patient/client may **NOT** directly set `rehab_sessions.device_id`. Rehab sessions begin unbound/pending and are later paired with a kiosk through a **short-lived pairing flow**.

Planned conceptual flow:

```
Kiosk creates/displays temporary pairing code
  -> Patient confirms pairing from mobile
  -> Trusted backend validates pairing
  -> Backend binds rehab_session.device_id
```

**Requirements** for the future implementation:

- short-lived pairing code
- one-time use
- cryptographically random / high entropy
- expires after a few minutes
- failed attempts are rate-limited
- the patient sees the device/robot name before confirming
- a successful pairing immediately invalidates the code
- a client cannot directly set `rehab_sessions.device_id`

The pairing data model (e.g. a pairing-code table) is **not designed yet** and remains a **future implementation decision**.

---

## Restricted Data Access

### Kiosk data access

The kiosk does **not** receive ordinary read access to the full `patients` table (or to other patients' profiles).

Its session UI should eventually use a **restricted backend function, view, or Edge Function** that returns only the minimum data needed for the active rehab session, such as:

- patient display name
- patient code, if needed
- the active rehab session
- exercise name and instructions
- sets/repetitions

Medical history and unrestricted patient records are **never** exposed to the kiosk. The exact mechanism is a **migration review** decision.

### Patient-visible therapist identity

Patients should be able to see **minimal information about their currently assigned therapist**, such as a display name.

Patients do **not** get unrestricted read access to `therapists`, `profiles`, or `therapist_patients`. Instead, a **restricted view/function/API** will later return only:

- therapist display name
- possibly the therapist ID, if required internally

Only **currently active** therapist relationships are returned.

---

## Relationships

### Identity and authorization

```
                 auth.users
                     |
                  profiles            (profiles.role is canonical)
                 /    |    \
          patient  therapist  kiosk
             |        |         |
         patients  therapists  devices
              \       /
          therapist_patients
                  |
             assignments
                  |
              exercises
```

### Rehab sessions and results

```
          patients
             |
        rehab_sessions -------- devices      (bound only via trusted pairing)
             |
      session_exercises ------- exercises
             |                  assignments (optional; prescription snapshotted)
     /       |          \
 scores   feedback   therapist_notes
 (trusted scoring path)   (private)
```

### Relationships in prose

- **`auth.users` → `profiles`** (one-to-one): every authenticated user has exactly one profile, whose `id` equals the `auth.users.id`. The profile's `role` is the canonical role: patient, therapist, or kiosk.
- **`profiles` → `patients`** (one-to-one): a profile with role `patient` has one `patients` row, linked by the unique `profile_id`.
- **`profiles` → `therapists`** (one-to-one): a profile with role `therapist` has one `therapists` row, linked by the unique `profile_id`.
- **`profiles` → `devices`** (one-to-one): a profile with role `kiosk` has one `devices` row, linked by the unique `profile_id`.
- **`therapists` ↔ `patients`** (many-to-many via `therapist_patients`): a therapist may be linked to many patients and a patient to many therapists. Only **active** relationships grant access; ended relationships are kept as history. This table is the single source of truth for therapist access.
- **`assignments`**: each assignment connects one patient, one prescribing therapist, and one exercise from the `exercises` library. A therapist may create assignments only for patients they are actively linked to. Meaningful prescription changes create a new row and deactivate the old one.
- **`patients` → `rehab_sessions`** (one-to-many): a patient performs many rehab sessions over time.
- **`devices` → `rehab_sessions`** (one-to-many, optional): a rehab session may be bound to one kiosk via `device_id`, set only by the trusted pairing flow.
- **`rehab_sessions` → `session_exercises`** (one-to-many): created by the trusted backend when a rehab session begins, from the patient's active assignments. Each entry is ordered (`sequence_number`), references an `exercises` row and optionally the `assignments` row it fulfils, and snapshots the prescription.
- **`session_exercises` → `scores`** (one-to-one): at most one AI score per performed exercise (unique `session_exercise_id`), written only via the trusted scoring path.
- **`session_exercises` → `feedback`** (one-to-many): an exercise may have several AI observations, written only via the trusted scoring path.
- **`session_exercises` → `therapist_notes`** (one-to-many): actively assigned therapists may add private notes to a performed exercise; each note records its author.

---

## Authorization Matrix

Intended access for the MVP. All rules are to be enforced by Supabase Auth, explicit database grants, Row Level Security, and narrow trusted Edge Functions — never by client UI alone.

Legend: **R** = read · **C** = create · **U** = update · **—** = no access · **EF** = only via a trusted Edge Function. **No client role has delete permission on clinical records.**

| Table | Patient | Therapist | Kiosk | Anonymous |
|---|---|---|---|---|
| `profiles` | R own | R own; R names of actively linked patients | R own | — |
| `patients` | R own | R actively linked patients only | — (restricted function only) | — |
| `therapists` | — (restricted function for own therapist's name) | R own | — | — |
| `therapist_patients` | — (restricted function) | R own relationships | — | — |
| `exercises` | R | R | R exercises for its active rehab session | — (auth required) |
| `assignments` | R own | R/C/U for actively linked patients only (prescription changes = deactivate + new row) | — (restricted function only) | — |
| `devices` | — | — | R own | — |
| `rehab_sessions` | R own; C own *(future, where allowed; cannot set `device_id`)* | R actively linked patients' | R sessions bound to its device; writes **EF only** | — |
| `session_exercises` | R own; **cannot create** | R actively linked patients' | R for sessions bound to its device; writes **EF only** | — |
| `scores` | R own | R actively linked patients' | writes **EF only** | — |
| `feedback` | R own | R actively linked patients' | writes **EF only** | — |
| `therapist_notes` | **—** | R/C only while actively assigned to the patient; U own only while actively assigned | — | — |

### Patient

**Can read:** own profile · own patient record · own assignments · own rehab sessions · own session exercises · own scores · own AI feedback · exercise library · currently assigned therapist's display name (via restricted function)

**May eventually:** create a rehab session for themselves where allowed (without setting `device_id`) · confirm kiosk pairing from mobile

**Cannot:** view another patient · read therapist notes · read `therapists`, other profiles, or `therapist_patients` directly · create `session_exercises` · create or edit AI scores · create exercise prescriptions · change therapist relationships · modify their role · browse devices · bind a rehab session to a device · delete clinical records

### Therapist

**Can read:** own profile · only patients with an active `therapist_patients` relationship · those patients' assignments, rehab sessions, session exercises, scores, and AI feedback · private therapist notes for those patients (including historical notes) **only while actively assigned** · exercise library

**Can:** create assignments only for actively linked patients · deactivate and replace assignments when prescriptions change · create therapist notes while actively assigned · update their own therapist notes while still actively assigned

**Cannot:** access unassigned or formerly assigned patients · read notes (even their own) after the relationship becomes inactive · create or modify AI-generated scores · change user roles · change therapist-patient relationships · browse unrelated devices · delete clinical records

### Kiosk

**Direct table writes to clinical tables: NONE.**

**Can read:** own profile and device record · only rehab sessions bound to its device · session exercises for those sessions · exercises required for the active rehab session · minimum patient display data **via a restricted function/view/Edge Function only**

**Can (via trusted Edge Functions only):** update rehab session state for sessions bound to itself · update session exercise state · submit AI scores and feedback · create/display a pairing code

**Cannot:** directly insert/update `rehab_sessions`, `session_exercises`, `scores`, or `feedback` · read the `patients` table directly · browse all patients or therapists · browse unrestricted historical health information · read or modify therapist notes · modify roles · modify therapist-patient relationships · bind itself to a rehab session without the trusted pairing flow · delete clinical records

### Anonymous (not signed in)

**No access to:** profiles · patients · therapists · therapist_patients · assignments · devices · rehab sessions · session exercises · scores · feedback · therapist notes

For the MVP, **authentication is required even to read the exercise library**.

---

## Planned Constraints (Migration Review)

These constraints are planned and **not yet implemented**.

### Sanity constraints

| Table | Planned constraint |
|---|---|
| `patients` | `condition_type` ∈ {`lower_back_pain`, `stroke`, `parkinsons`} |
| `profiles` | `role` ∈ {`patient`, `therapist`, `kiosk`} |
| `therapist_patients` | only one active relationship per `(therapist_id, patient_id)` |
| `exercises` | `default_sets > 0`, `default_repetitions > 0` |
| `assignments` | `sets > 0`, `repetitions > 0` |
| `rehab_sessions` | `completed_at` is not before `started_at` |
| `session_exercises` | `prescribed_sets > 0`, `prescribed_repetitions > 0`, `sets_completed >= 0`, `repetitions_completed >= 0`, `sequence_number > 0`, `sequence_number` unique within a rehab session |
| `scores` | `primary_outcome` 3–15, `control_factor` 7–35, `total_score` 10–50 |
| `feedback` | `source` limited to allowed sources (initially `ai`); `severity` ∈ {`positive`, `info`, `warning`} |

### Status transitions

Status transitions should eventually be validated (in the database and in the trusted Edge Functions).

**`rehab_sessions`**

```
pending -> active
pending -> cancelled
active  -> completed
active  -> cancelled
```

- Terminal: `completed`, `cancelled`. Completed or cancelled rehab sessions must **not** return to `active`.

**`session_exercises`**

```
pending -> active
pending -> skipped
active  -> completed
active  -> skipped
```

- Terminal: `completed`, `skipped`. There is **no transition out of** `completed` or `skipped`.

### Cross-table integrity

**Foreign keys alone are insufficient.** The migration/RLS design must also enforce:

- An `assignments` row's therapist has an **active** `therapist_patients` relationship to that patient.
- `session_exercises.assignment_id` corresponds to the same patient (via the rehab session) and the same `exercise_id`.
- A `therapist_notes` author is **currently authorized** (active relationship) for that rehab session's patient.
- `scores` / `feedback` creation belongs to the correct rehab session and device, via the trusted scoring path.
- `patients`, `therapists`, and `devices` rows correspond to profiles with the matching `role`.

---

## RLS and API Exposure

### RLS helper functions

Reusable authorization helper functions (e.g. "is the current user an actively linked therapist for this patient?") may be needed to keep policies consistent and avoid recursive policy lookups.

If `SECURITY DEFINER` functions are used, they must:

- use the **minimum privilege** necessary
- set a **fixed `search_path`**
- **avoid accepting user-controllable object names** (no dynamic table/column names)
- be kept **narrowly scoped** to a single authorization question

Foreign-key columns used by RLS/access checks (e.g. `profile_id`, `patient_id`, `therapist_id`, `device_id`, `rehab_session_id`, `session_exercise_id`) should be **indexed**.

### API exposure

MIRA does **not** rely on automatic API table exposure behaviour for security. The migrations must explicitly control:

- table privileges/grants
- authentication requirements
- Row Level Security
- policies

**RLS remains mandatory for all sensitive tables exposed through the Data API.**

---

## Privacy and Data Minimization

- **No raw RGB video** is stored by default.
- **No depth recordings** are stored by default.
- **No Kinect recordings** are stored by default.
- **No detailed medical history** is stored in the MVP.
- **No unnecessary contact details** are stored.
- **UUIDs** are used internally as identifiers.
- **Synthetic/demo users only** during development — no real patient data.
- Only information **required for rehabilitation functionality** is stored.
- **AI observations must not be represented as clinician conclusions.**
- The kiosk receives only the **minimum data** needed for the active rehab session.
- Patients see only minimal information about their currently assigned therapist.
- Real-patient deployment would require a **separate ethical, privacy, and legal review**.
- A **retention and deletion policy** must be defined before any real-patient deployment.

---

## Future Audit Requirements

The audit system is **not** being built yet. A later phase should record important actions, including:

- role changes
- therapist-patient relationship changes
- exercise assignment creation/update/deactivation
- rehab session status changes
- device pairing
- score creation
- therapist note creation/update
- device activity

Audit records should identify who did what and when, without copying health data contents into the audit log (see [security.md](security.md) §11).

---

## Design Principles

1. **Least privilege** — every role, device, and key receives only the access it needs.
2. **Data minimization** — collect and store only what rehabilitation functionality requires.
3. **Patient isolation** — a patient can only ever access their own data.
4. **Explicit therapist-patient authorization** — therapist access comes only from active `therapist_patients` relationships, never from role alone.
5. **Separate AI output from clinician input** — `scores`/`feedback` (AI) and private `therapist_notes` (clinician) are distinct tables.
6. **Device isolation** — a kiosk accesses only its own device record, the rehab sessions bound to it, and minimum display data via a restricted path; all its clinical writes go through trusted Edge Functions.
7. **No client-controlled role changes** — `profiles.role` is set only by controlled seed/admin tooling, never from signup metadata.
8. **AI scores must only be written through a validated trusted scoring path, never directly by an ordinary client.**
9. **No real patient data during development** — synthetic/demo data only.
10. **Therapist-controlled exercise prescriptions** — condition type never automatically prescribes exercises.
