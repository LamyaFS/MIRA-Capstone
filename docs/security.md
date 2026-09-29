# MIRA — Security Guidelines

MIRA processes rehabilitation and health-related information. These guidelines define the security baseline that all future work in this repository must follow. They apply to the mobile app, the kiosk, the Supabase backend, and any future AI/robot components.

> These guidelines describe engineering intent for a university prototype. They do not constitute a certification or a claim of regulatory compliance.

---

## 1. Least Privilege

Every user, component, and key receives only the minimum access required for its task.

- Clients (mobile, kiosk) use only the Supabase **publishable** key plus the signed-in user's session.
- Database roles and RLS policies grant the narrowest possible read/write access per table and per operation (`SELECT`, `INSERT`, `UPDATE`, `DELETE` are granted separately, never blanket-allowed).
- The kiosk is granted only what it needs to display and record an exercise session — not general database access.
- Privileged operations (e.g. assigning a therapist to a patient) are performed through controlled server-side paths, not directly from clients.

## 2. Authentication

- Authentication is handled by **Supabase Auth**. MIRA never implements its own password storage.
- Passwords are **never stored manually** in any table, file, or log.
- Password strength and rate limits will use Supabase Auth settings.
- Email verification will be required before accessing patient data.
- Multi-factor authentication should be considered for therapist accounts in a later phase.

## 3. Authorization

Authentication proves *who* a user is; authorization decides *what* they may access.

- Each user has exactly one role (e.g. `patient`, `therapist`), stored in a table that users **cannot modify themselves**.
- Roles must not be derived from client-editable data (such as `user_metadata`).
- Authorization is enforced **in the database via RLS**, not only in client UI. Hiding a button is not a security control.

## 4. Supabase Row Level Security (RLS)

- RLS **must be enabled on every table** in exposed schemas that contains user, patient, or clinical data.
- A table with RLS enabled and no policy denies all access — this is the safe default.
- Policies use `auth.uid()` to identify the requesting user.
- Every RLS policy must have automated tests in `supabase/tests/` covering both allowed **and denied** access.
- Functions declared `SECURITY DEFINER` must be avoided where possible; if used, they must set a fixed `search_path` and perform their own authorization checks.

## 5. Patient Isolation

- A patient may read and modify **only their own** records.
- A patient must never be able to see another patient's existence, profile, sessions, or metrics.
- Tests must verify that patient A cannot read, update, or delete patient B's data.

## 6. Therapist-to-Patient Authorization

- A therapist may access **only patients explicitly assigned to them** through an assignment relationship (e.g. a `therapist_patient_assignments` table).
- Being a therapist does **not** grant access to all patients.
- Assignments cannot be created by the therapist or patient alone from the client; they must go through a controlled, authorized path.
- Removing an assignment must immediately revoke access.
- Tests must verify that a therapist cannot access unassigned patients.

## 7. Secrets Management

- **No real credentials are ever committed to Git.**
- Local secrets live in `.env` files, which are git-ignored. Only `.env.example` (placeholders) is committed.
- Server-side secrets are stored in the appropriate secret store (e.g. Supabase Edge Function secrets, CI secrets).
- If a secret is ever committed, it must be treated as compromised and **rotated immediately** — deleting it from Git history is not sufficient.

## 8. Supabase API Keys and Secret Key Restrictions

MIRA uses Supabase's current API key model:

| Key | Format | Where it may be used |
|---|---|---|
| **Publishable key** | `sb_publishable_...` | Client-safe. Mobile app and kiosk. |
| **Secret key** | `sb_secret_...` | **Trusted backend only** (e.g. Edge Functions). Never in any client. |

- The **publishable key** is a public identifier, not a secret. Holding it grants only the permissions of the `anon` / `authenticated` database roles, so data security depends on **Supabase Auth + database grants + RLS**.
- A **secret key bypasses all Row Level Security** and has full access to the database.
- **Legacy `anon` and `service_role` JWT keys must not be used in new MIRA code.** Use the publishable and secret keys instead. The legacy `service_role` key has the same power as a secret key and follows every restriction below.

Secret key (and legacy `service_role`) restrictions:

- It must **never** be included in the mobile app, the kiosk, or any code shipped to a client device.
- It must **never** be shipped in an Expo or Vite bundle, and must **never** be placed in `EXPO_PUBLIC_*`, `VITE_*`, or any other client-exposed variable.
- It must **never** be stored in this repository, including `.env.example`, `supabase/config.toml`, docs, or tests.
- It may be used only in trusted server-side environments (e.g. Edge Function secrets), and only when unavoidable.
- If a secret key is ever exposed, revoke and replace it in the Supabase dashboard immediately.

## 9. Secure Environment Variables

- `EXPO_PUBLIC_*` values are **shipped in the Expo mobile app** and `VITE_*` values are **shipped in the Vite kiosk app**. Both are publicly readable by anyone with the bundle.
- Only the **Supabase Project URL** and **publishable key** may use these prefixes:
  - Mobile: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
  - Kiosk: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
- The publishable key is safe to expose **only because Auth, grants, and RLS protect the data**.
- Real values belong only in git-ignored local `.env` files, never in `.env.example`.
- Separate Supabase projects/keys should be used for development and any future real deployment.

## 10. Input Validation

- All user input is validated on the client for usability **and** enforced on the server for security.
- Database constraints (`NOT NULL`, `CHECK`, foreign keys, enums) enforce data integrity.
- Shared validation schemas in `shared/` will keep mobile and kiosk rules consistent.
- Queries use the Supabase client or parameterized SQL — never string-concatenated SQL.
- Free-text fields have length limits; uploaded files (if ever allowed) are type- and size-restricted.

## 11. Audit Logging (Planned)

Audit logging is planned for a later phase. The intended design:

- Record security-relevant events (sign-in, assignment changes, access to patient records, data exports).
- Audit records store identifiers and event types — **not** health data contents.
- Audit logs are append-only for normal users and readable only by authorized roles.

## 12. Dependency Security

- Add dependencies deliberately; prefer well-maintained, widely used packages.
- Commit lockfiles so installs are reproducible.
- Run `npm audit` (or equivalent) regularly and address high/critical issues.
- Enable automated dependency alerts (e.g. GitHub Dependabot) on the repository.
- Review new packages for typosquatting and unnecessary permissions.

## 13. Secure Session Handling

- Sessions are managed by Supabase Auth (short-lived access tokens + refresh tokens).
- On mobile, session tokens are stored using secure device storage (e.g. `expo-secure-store`), not plain `AsyncStorage`, where practical.
- The kiosk is a **shared device**: sessions must be short, automatically expire after inactivity, and be fully cleared at the end of each patient session.
- Sign-out must clear all locally cached user data.

## 14. No Sensitive Information in Logs

Application logs (client or server) must **never** contain:

- Passwords, tokens, API keys, or session data
- Patient names, contact details, or other identifying information
- Health, diagnosis, or exercise-performance details tied to an individual

Use opaque identifiers when logging is necessary, and disable verbose debug logging in non-development builds.

## 15. Secure Error Handling

- Errors shown to users are generic and helpful (e.g. "Something went wrong, please try again") — they do not reveal stack traces, SQL, table names, or whether a specific account exists.
- Detailed error information is logged only in a sanitized form (see §14).
- Failures default to **denying** access, never granting it.

## 16. Data Minimization

- Collect only the data required for a defined project purpose.
- Prefer derived metrics (e.g. joint angles, repetition counts) over raw data.
- **Raw camera/video recordings are not stored by default.**
- Remove fields and data that are no longer needed.
- See [privacy.md](privacy.md) for the full privacy principles.

---

## Security Checklist for New Features

- [ ] No secrets or real patient data added to the repository
- [ ] RLS enabled on any new table containing user/patient data
- [ ] RLS policies tested for both allowed and denied access
- [ ] No secret key (or legacy `service_role` key) in client code or Expo/Vite bundles
- [ ] Clients use only the publishable key, not legacy `anon` keys
- [ ] Inputs validated and constrained at the database level
- [ ] No sensitive data written to logs or error messages
- [ ] Only necessary data collected
