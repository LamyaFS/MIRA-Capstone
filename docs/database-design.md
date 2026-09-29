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
- Tables with `updated_at`: `profiles`, `patients`, `therapist_patients`, `assignments`, `devices`, `rehab_sessions`, `session_exercises`, `therapist_notes`.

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

| Account type  | How it is created in the MVP |
|---------------|------------------------------|
| **Patients**  | Created by an **authenticated therapist** through a **trusted Edge Function** (see [Patient Onboarding](#patient-onboarding)). |
| **Therapists**| Created through **controlled developer/admin provisioning**. |
| **Kiosks**    | Created through **controlled developer/admin provisioning**. |
| **Public signup** | **Disabled.** |

- There is **no unrestricted public patient signup**.
- All data used during development remains **synthetic/demo data only**.
- Future administrator/staff onboarding (and any production self-registration or invitation flow) remains **out of scope**.

**Therapist and kiosk provisioning defaults**

Therapist and kiosk profiles created by trusted/admin provisioning are initialized with:

| Field                           | Value |
|---------------------------------|-------|
| `must_change_password`          | `false` |
| `temporary_password_expires_at` | `NULL` |

- They are **not** subject to the patient first-login temporary-password workflow.
- Their profile initialization is considered **complete during trusted provisioning**.
- Their production onboarding is **not designed yet**.

Both the **local Supabase config** (`supabase/config.toml` — e.g. `auth.enable_signup`, `auth.email.enable_signup`) and the **hosted Supabase Auth settings** must eventually be configured so that public signup is disabled. Therapist-led patient creation does not require public signup, because the trusted backend creates Auth users with privileged server-side credentials. Neither setting has been changed yet.

---

## Patient Onboarding

MIRA does **not** have unrestricted public patient signup. Instead, an **authenticated therapist** creates the patient's initial account through the therapist application.

### Therapist-supplied input

The therapist must provide — and the form collects **only**:

| Input            | Stored in |
|------------------|-----------|
| `full_name`      | `profiles.full_name` |
| email / login identifier | Supabase Auth (`auth.users`) — not duplicated in `profiles` |
| `condition_type` | `patients.condition_type` — one of `lower_back_pain`, `stroke`, `parkinsons` |

- The therapist does **NOT** provide `patient_code`; the backend generates it (see [Patient code generation](#patient-code-generation)).
- The therapist does **NOT** provide the patient's final password.
- The patient-creation form must **not** collect address, phone number, medications, detailed medical history, insurance information, or any other unnecessary identifiers.

### Trusted account-creation flow

```
Therapist App
      |
      v
Authenticated Supabase Edge Function
      |
      |- verify caller is authenticated
      |- verify caller role = therapist
      |- check rate limit and idempotency/request identifier
      |- validate full_name
      |- validate email
      |- validate condition_type
      |- generate opaque unique patient_code
      |- generate secure temporary password
      |- create Supabase Auth user
      |- create profile with role = patient,
      |    must_change_password = true,
      |    temporary_password_expires_at = now + ~24 hours
      |- create patients row
      |    (created_by_therapist_id = calling therapist)
      |- create active therapist_patients relationship
      v
Temporary login credentials (returned once)
      |
      v
Therapist securely gives them to patient
```

- The therapist client must **never** directly use Supabase Auth Admin APIs.
- The privileged account-creation operation exists **only** in a trusted backend/Edge Function.
- The backend **never trusts a client-supplied role**. It always creates the new profile with `role = 'patient'`, regardless of request input or `user_metadata`.
- The active `therapist_patients` relationship is created between **the creating therapist** (derived from the authenticated caller, not from request input) and the new patient.
- `patients.created_by_therapist_id` records **which therapist created the patient account**, also derived from the authenticated caller.
- This flow creates **patient accounts only**. It cannot create therapist or kiosk accounts.

### Creating therapist and credential management

- **Only the creating therapist** (`patients.created_by_therapist_id`) may perform **onboarding credential reset** or **pre-onboarding email correction**, and only while onboarding is incomplete.
- **Ordinary therapist-patient assignment does NOT grant credential-management permission.** Other actively assigned therapists have clinical access only.
- Seed/admin-created test patients may require an explicit provisioning strategy for `created_by_therapist_id` during implementation. That strategy is **not designed here**.

### Patient code generation

The backend generates `patient_code`. It must:

- be **unique**
- be **opaque**
- contain **no** initials, date of birth, birth year, phone digits, or other personal information

Example display format: `P-7K4Q2M`. Sequential identifiers are **not** required.

### Patient name

- `profiles.full_name` remains **required** (not nullable).
- The therapist **must** supply the patient's full name during patient creation, so the patient starts with a valid name already stored.
- The patient may later correct/update their own `full_name` from their profile.

### Temporary credentials

The initial password must:

- be generated using a **cryptographically secure random** method
- be **temporary**, expiring approximately **24 hours** after issuance (`profiles.temporary_password_expires_at`; the exact duration may become configurable later)
- **never** be stored in plaintext in MIRA database tables
- **never** be written to application logs
- **never** be committed to Git
- only be displayed/transmitted where required for initial account access

The therapist may know the temporary password **only** because it must be given to the patient. The therapist must **NOT** know the patient's final password.

**Expiration**

- Onboarding access using an **expired** temporary credential is **rejected** by MIRA's trusted flows.
- Once onboarding is complete, `temporary_password_expires_at` may become `NULL`.

**Expiry enforcement limitation (accepted for the MVP)**

- `temporary_password_expires_at` is enforced by **MIRA application/backend authorization**, not by Supabase Auth.
- Supabase Auth may still **successfully authenticate** the temporary credentials after MIRA's expiry time.
- If that happens, MIRA must still **deny** normal onboarding and clinical operations, because the temporary credential is considered expired. The patient needs a replacement credential from the creating therapist.

**Temporary credential reset (onboarding only)**

- Reset is allowed **ONLY while patient onboarding is incomplete**.
- **Only the creating therapist** (`created_by_therapist_id`) may request it, through a trusted **reset Edge Function**, which must verify:
  - the authenticated therapist
  - the caller is the patient's `created_by_therapist_id`
  - onboarding is incomplete
- Reset generates a new temporary password, keeps `must_change_password = true`, updates `temporary_password_expires_at`, and **revokes existing patient sessions** (see [Session revocation](#session-revocation)).
- **Once onboarding is complete, therapists cannot reset or learn a new patient password.**
- After onboarding, forgotten-password recovery is **patient-controlled**, using the supported secure Supabase Auth recovery flow.

**Delivery to the therapist application**

The generated temporary password may be **returned once** to the therapist application, because the therapist must give it to the patient. It must:

- **never** be persisted in MIRA database tables
- **never** be put in application logs
- **never** be sent to analytics
- **never** be included in crash reporting
- **never** be cached in persistent client storage
- be held **only in ephemeral UI state**
- be displayed **only** on the immediate credential-creation/reset result screen
- be **removed** when the therapist leaves that screen

**Future production note:** a patient-controlled activation/invite flow (e.g. an emailed single-use link) should replace shared temporary passwords, so staff never know a usable patient password.

### Session revocation

- A **successful first-login password replacement** must invalidate/revoke the patient's **other existing sessions**, using the supported Supabase Auth session-management mechanism.
- **Issuance of a replacement temporary credential** must also invalidate the patient's **existing sessions**.
- **Purpose:** anyone who previously knew a temporary credential must not remain authenticated after the patient secures the account.
- Exact implementation APIs are **not specified yet**.

### Pre-onboarding email correction

**Before onboarding is complete**, the creating therapist may request correction of a mistyped patient email through a trusted Edge Function. The operation must:

- verify the authenticated therapist
- verify the caller is the patient's `created_by_therapist_id`
- verify onboarding is incomplete
- validate the new email
- update the Auth identity safely
- require verification of the corrected email
- invalidate or refresh relevant onboarding state as appropriate
- eventually generate an audit event

**After patient onboarding is complete**, therapists may **not** change the patient's login email. Future email changes are **patient-controlled account-security operations**.

### Onboarding state

Planned `profiles` fields track onboarding state:

| Field                           | Initial patient value      | Meaning |
|---------------------------------|----------------------------|---------|
| `must_change_password`          | `true`                     | The patient must replace the temporary password through MIRA's trusted flow before normal access. |
| `temporary_password_expires_at` | ~24 hours after issuance   | After this time the temporary credential is rejected by MIRA's trusted flows. May become `NULL` once onboarding is complete. |
| `profile_completed_at`          | `NULL`                     | The patient has not yet reviewed/confirmed their profile. |

Email verification state comes from **Supabase Auth** (e.g. the user's email confirmation status) and is not duplicated in `profiles`. The exact verification mechanism is **not designed yet**.

### First-login flow

Because email is the patient's login and recovery identity, **email verification is required before normal patient application access** (consistent with [security.md](security.md) §2).

```
Patient logs in using temporary credentials
      |
      v
App sees must_change_password = true
      |
      v
Mandatory Set New Password screen
      |
      v
Trusted MIRA password-change flow completes
      |
      v
must_change_password becomes false
      |
      v
Email verification (if not already verified)
      |
      v
Complete / Confirm Profile screen
      |
      v
profile_completed_at is set
      |
      v
Patient Home (normal clinical access)
```

### Normal patient access requirements

Normal patient clinical/application access requires **ALL** of:

1. `must_change_password = false`
2. required email verification is complete
3. `profile_completed_at IS NOT NULL`

If **any** requirement is missing, the patient remains restricted to the minimal onboarding/account-security experience. "Onboarding complete" throughout this document means all three requirements are met.

### Server-side onboarding restriction

`must_change_password` is **NOT merely a UI flag**. Until **all** [normal patient access requirements](#normal-patient-access-requirements) are met, a patient must **NOT** have normal clinical/application access.

They may access **only** the minimum functionality required for onboarding:

- own minimal profile/onboarding state
- the password replacement flow
- the email verification flow, where required
- profile confirmation/completion

They must **NOT** be allowed to:

- read assignments
- read rehab sessions
- read scores
- read AI feedback
- pair with a kiosk
- create/start rehabilitation sessions
- access therapist notes
- perform other clinical actions

**Future RLS policies and Edge Functions must enforce this server-side.** Hiding screens in the app is not sufficient.

**Planned RLS onboarding check**

Use a narrow database authorization helper, such as:

```
is_patient_fully_onboarded()
```

- It evaluates the **currently authenticated user** and checks:
  - the patient profile
  - `must_change_password`
  - `profile_completed_at`
  - the required Supabase Auth email-verification state
- This approach is **preferred over custom JWT claims**, because claims may remain stale until the token is refreshed.
- If `SECURITY DEFINER` is required, the helper must:
  - set a fixed `search_path`
  - use minimal privileges
  - accept no user-controlled object names
  - return a narrowly scoped result
  - be thoroughly tested
- It is **not implemented yet**.

### Password change security

The exact implementation will be finalized later. **A direct Supabase Auth password change must NOT automatically unlock MIRA.** If the user changes the Auth password outside the intended trusted MIRA password-change flow, `must_change_password` **remains `true`** and normal clinical access **remains blocked**.

The planned MIRA password-change operation:

1. verifies the authenticated patient
2. verifies `must_change_password = true` when this is first-login onboarding (and that the temporary credential has not expired)
3. updates the Supabase Auth password using the trusted operation
4. **never** logs or stores the new password
5. **only after** a successful Auth password update, sets `must_change_password = false`
6. revokes the patient's other existing sessions (see [Session revocation](#session-revocation))

`must_change_password` and `temporary_password_expires_at` must **NOT** be editable by the patient through ordinary profile update permissions.

This is **not implemented yet**.

### Patient profile completion

Profile completion (`profile_completed_at`) means the patient has **reviewed/confirmed their account and profile information** and completed any **optional, non-sensitive** profile setup.

The therapist has already provided `full_name`, email, and `condition_type`, and the backend has generated `patient_code`. The patient may currently manage only permitted profile data:

- `full_name` correction
- `avatar_url`

**Data minimization remains the priority.** Unnecessary personal or medical fields must **not** be added merely to make the onboarding form longer.

The patient may **NOT** change:

- `role`
- `patient_code`
- `condition_type`
- `must_change_password` / `temporary_password_expires_at`
- therapist-patient relationships
- exercise assignments
- scores
- AI feedback
- therapist notes
- device relationships

### Condition type changes

Patients **cannot** update `condition_type`. An **actively assigned therapist** may request a `condition_type` update through a **trusted clinical operation**, which must:

- verify the authenticated therapist
- verify an **active** `therapist_patients` relationship to the patient
- validate the new value is one of `lower_back_pain`, `stroke`, `parkinsons`
- update `condition_type`
- eventually generate an audit event

Direct, unrestricted client-table updates of `condition_type` are **not** permitted. Changing `condition_type` still does **not** automatically change exercise assignments.

### Error handling

The trusted patient-creation, credential-reset, and email-correction Edge Functions must **avoid revealing information about unrelated patients**. For conflicts such as:

- email already in use
- generated identifier conflict
- duplicate/retry conditions

they return **appropriately generic errors** to the therapist client. They must never expose another patient's identity or clinical information.

The client may receive **safe error categories**, such as:

- "Could not create patient. Check the details or try again."
- "Unable to complete the account operation."

A **correlation/request identifier** may be returned for troubleshooting.

Detailed internal errors:

- remain **server-side**
- must **not** reveal unrelated patient information
- must **never** contain plaintext passwords

Perfect timing-attack mitigation (e.g. uniform response times for "email already in use") is **not** attempted in the capstone MVP; it is a **future hardening concern**.

### Rate limiting

Patient account creation, temporary-credential reset, and pre-onboarding email correction must eventually be **rate-limited**, to reduce abuse, accidental loops, and automated account creation. The exact numeric limits are an **implementation decision**.

### Idempotency and failure handling

Patient creation touches several resources:

- `auth.users`
- `profiles`
- `patients`
- `therapist_patients`

- Patient creation and temporary-credential reset must **tolerate retries**. The future implementation should use an **idempotency/request identifier** (or equivalent mechanism) so that network retries do not create duplicate Auth users, profiles, patients, or therapist relationships.
- The implementation must handle **partial failures** carefully. For example, if Auth user creation succeeds but database record creation fails, the trusted backend should clean up or otherwise avoid leaving an **unusable orphan account**.
- Compensation/cleanup must **never** log the temporary password.

The idempotency and compensation logic is **not implemented yet**.

**Storage:** idempotency and rate limiting are **backend/Edge Function infrastructure concerns**. **No idempotency or rate-limit table is added to the clinical MVP schema in Phase 1B.** If persistent infrastructure storage is required during implementation, it will be designed separately.

### Accepted MVP security limitation: therapist knows the temporary password

Because the therapist temporarily receives the initial password, the therapist could **theoretically impersonate the patient** before the patient replaces it.

MIRA mitigates this in the MVP by:

- using a random temporary password
- short expiration
- blocking normal clinical access while `must_change_password = true`
- requiring password replacement
- revoking other sessions when the patient replaces the password or a replacement credential is issued
- limiting reset and email correction to the creating therapist, and only before onboarding is complete
- auditing issuance/reset in the future

This remains an **accepted prototype limitation**. A production system should prefer **patient-controlled activation/invite credentials** so staff never know a usable patient password.

---

## Tables

### 1. `profiles`

**Purpose:** Basic profile for every authenticated user.

| Field        | Type        | Notes |
|--------------|-------------|-------|
| `id`         | UUID        | Primary key. References `auth.users.id`. |
| `full_name`  | text        | Required for all roles (not nullable). For patients, supplied by the therapist at creation. |
| `role`       | enum/text   | Required. Allowed values: `patient`, `therapist`, `kiosk`. Canonical role source. |
| `avatar_url` | text        | Nullable. |
| `must_change_password` | boolean | Initial patient value: `true`. Set to `false` only by the trusted MIRA password-change flow. Enforced server-side. Therapist/kiosk provisioning default: `false`. |
| `temporary_password_expires_at` | timestamptz | Nullable. Initial patient value: ~24 hours after issuance. Updated by the trusted credential-reset flow; may become `NULL` once onboarding is complete. Enforced by MIRA, not by Supabase Auth. Therapist/kiosk provisioning default: `NULL`. |
| `profile_completed_at` | timestamptz | Nullable. Initial patient value: `NULL`. Set when the patient has reviewed/confirmed their profile. |
| `created_at` | timestamptz | `default now()`. |
| `updated_at` | timestamptz | `default now()`, automatically maintained. |

**Security notes**

- Users must **never** be able to promote or change their own role from the client. Patient roles are assigned only by the trusted patient-creation Edge Function; therapist and kiosk roles only by controlled developer/admin provisioning.
- Patients may update only permitted non-clinical fields of their own profile (`full_name`, `avatar_url`, future non-sensitive preferences). They may **not** directly modify `role`, `must_change_password`, `temporary_password_expires_at`, or `profile_completed_at` outside the onboarding flow.
- Onboarding fields are enforced **server-side** (see [Server-side onboarding restriction](#server-side-onboarding-restriction)).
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
| `patient_code`   | text        | Required. Unique. **Generated by the backend**; opaque, no personal information. Example: `P-7K4Q2M`. |
| `condition_type` | enum/text   | Required. Allowed values: `lower_back_pain`, `stroke`, `parkinsons`. |
| `created_by_therapist_id` | UUID | Foreign key → `therapists.id`. Required for therapist-created patients. Records which therapist created the patient account. |
| `created_at`     | timestamptz | `default now()`. |
| `updated_at`     | timestamptz | `default now()`, automatically maintained. |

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
- `condition_type` is supplied by the therapist during [Patient Onboarding](#patient-onboarding); `patient_code` is generated by the backend (see [Patient code generation](#patient-code-generation)). The patient may **not** change either field.
- `condition_type` remains controlled by the authorized clinical side: an actively assigned therapist may change it only through a trusted clinical operation (see [Condition type changes](#condition-type-changes)).
- `created_by_therapist_id` identifies the **creating therapist**, the only therapist permitted to perform onboarding credential reset or pre-onboarding email correction (see [Creating therapist and credential management](#creating-therapist-and-credential-management)). It does **not** by itself grant clinical access; clinical access always comes from an active `therapist_patients` relationship.
- `updated_at` is needed because `condition_type` and other authorized patient-record changes can occur after creation. Detailed old/new change history remains part of [future auditing](#future-audit-requirements).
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
- When a therapist creates a patient, the trusted patient-creation Edge Function creates the initial active relationship between **that therapist** and the new patient. Clients never insert rows into this table directly.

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

Other planned trusted Edge Functions (not kiosk-facing) include **patient creation** by an authenticated therapist, **onboarding temporary-credential reset** and **pre-onboarding email correction** by the creating therapist only, the **patient password change** flow, and therapist **`condition_type` changes** (see [Patient Onboarding](#patient-onboarding)). They follow the same trusted backend security rules below, adapted to the caller's role, and must be rate-limited, retry-safe, and return generic errors where they could otherwise reveal unrelated patients.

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
- **`therapists` → `patients`** (one-to-many, via `created_by_therapist_id`): records which therapist created each patient account. It governs onboarding credential management only, not clinical access.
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

**Patient access below applies only after onboarding is complete** — all of `must_change_password = false`, required email verification complete, and `profile_completed_at IS NOT NULL` (checked server-side, e.g. via `is_patient_fully_onboarded()`). Until then a patient may access only their own minimal profile/onboarding state and the onboarding flows (see [Server-side onboarding restriction](#server-side-onboarding-restriction)).

| Table | Patient | Therapist | Kiosk | Anonymous |
|---|---|---|---|---|
| `profiles` | R own; U own permitted non-clinical fields (`full_name`, `avatar_url`) — **not** `role`, `must_change_password`, or `temporary_password_expires_at` | R own; R names of actively linked patients; C patient profiles **EF only**; onboarding credential reset / email correction **EF only, creating therapist only, onboarding incomplete only** | R own | — |
| `patients` | R own (cannot change `patient_code` or `condition_type`) | R actively linked patients only; C **EF only** (patient-creation flow); U `condition_type` **EF only** while actively assigned | — (restricted function only) | — |
| `therapists` | — (restricted function for own therapist's name) | R own | — | — |
| `therapist_patients` | — (restricted function) | R own relationships; initial link to a newly created patient **EF only** | — | — |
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

**During onboarding (any normal-access requirement missing):** only own minimal profile/onboarding state · the password replacement flow · email verification where required · profile confirmation/completion. **No** assignments, rehab sessions, scores, AI feedback, kiosk pairing, session creation, therapist notes, or other clinical actions.

**Can (after onboarding):** update permitted non-clinical fields of their own profile (e.g. correct `full_name`, `avatar_url`) · recover a forgotten password through the supported secure Supabase Auth recovery flow (patient-controlled) · change their login email as a future patient-controlled account-security operation

**May eventually:** create a rehab session for themselves where allowed (without setting `device_id`) · confirm kiosk pairing from mobile

**Cannot:** view another patient · read therapist notes · read `therapists`, other profiles, or `therapist_patients` directly · directly modify `must_change_password`, `temporary_password_expires_at`, `role`, `patient_code`, or `condition_type` · unlock MIRA by changing the Auth password outside the trusted MIRA flow · change therapist relationships · modify clinical prescriptions (assignments) · create `session_exercises` · create or edit AI scores or AI feedback · modify therapist notes, device relationships, or other clinical records · browse devices · bind a rehab session to a device · delete clinical records

### Therapist

**Can read:** own profile · only patients with an active `therapist_patients` relationship · those patients' assignments, rehab sessions, session exercises, scores, and AI feedback · private therapist notes for those patients (including historical notes) **only while actively assigned** · exercise library

**Can:** request creation of a new patient through the trusted patient-creation Edge Function, providing the patient's `full_name`, email, and `condition_type` (the backend generates `patient_code` and creates the active `therapist_patients` link between the creating therapist and the new patient) · **as the creating therapist only, and only while the patient's onboarding is incomplete:** request a replacement temporary credential or a correction of a mistyped patient email through trusted Edge Functions · request a `condition_type` change for an actively linked patient through the trusted clinical operation · create assignments only for actively linked patients · deactivate and replace assignments when prescriptions change · create therapist notes while actively assigned · update their own therapist notes while still actively assigned

**Cannot:** choose the patient's permanent password · read the patient's final password · reset credentials or change the login email of a patient they did not create (ordinary assignment grants no credential-management permission) · reset or learn a patient password, or change a patient's login email, after onboarding is complete · choose `patient_code` · directly update `patients` rows · persist, log, or cache a temporary password · set arbitrary roles · create therapist or kiosk accounts through the patient-creation flow · directly create Auth users from the client or use Auth Admin APIs · access unassigned or formerly assigned patients · read notes (even their own) after the relationship becomes inactive · create or modify AI-generated scores · change user roles · otherwise change therapist-patient relationships · browse unrelated devices · delete clinical records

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
- For therapist-created patients, `patients.created_by_therapist_id` equals the authenticated therapist who called the patient-creation function, and that therapist receives the initial active `therapist_patients` relationship.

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
- patient account creation
- temporary credential issuance
- temporary credential reset
- first-login password completion
- patient email verification/onboarding completion
- `condition_type` changes
- pre-onboarding email correction
- failed and successful onboarding credential reset
- session revocation related to credential changes

Audit records should identify who did what and when, without copying health data contents into the audit log (see [security.md](security.md) §11). **Audit entries must never contain plaintext passwords** (temporary or permanent).

---

## Design Principles

1. **Least privilege** — every role, device, and key receives only the access it needs.
2. **Data minimization** — collect and store only what rehabilitation functionality requires.
3. **Patient isolation** — a patient can only ever access their own data.
4. **Explicit therapist-patient authorization** — therapist access comes only from active `therapist_patients` relationships, never from role alone.
5. **Separate AI output from clinician input** — `scores`/`feedback` (AI) and private `therapist_notes` (clinician) are distinct tables.
6. **Device isolation** — a kiosk accesses only its own device record, the rehab sessions bound to it, and minimum display data via a restricted path; all its clinical writes go through trusted Edge Functions.
7. **No client-controlled role assignment** — patient accounts may be created only through the trusted therapist-led onboarding flow, which always assigns `role = 'patient'`; therapist and kiosk accounts remain privileged, admin-provisioned accounts. Public clients never control role assignment, and privileged roles never come from `user_metadata` or arbitrary request input.
8. **AI scores must only be written through a validated trusted scoring path, never directly by an ordinary client.**
9. **No real patient data during development** — synthetic/demo data only.
10. **Therapist-controlled exercise prescriptions** — condition type never automatically prescribes exercises.
