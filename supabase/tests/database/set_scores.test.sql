-- MIRA — per-set movement-quality scores (pgTAP): kiosk_record_set_score and
-- public.set_scores (therapist-only reading, immutable, robot's own session,
-- late scores up to 10 minutes after completion).
-- Synthetic data only. Runs inside a transaction and rolls back.
-- Run locally with: npx supabase test db

begin;

create extension if not exists pgtap with schema extensions;

select plan(36);

-- ---------------------------------------------------------------------------
-- Fixtures: therapist T (linked to patients 1-3) and therapist U (not linked).
-- Patient 1: E1 (2 sets), E2 -> session S1 ACTIVE on D1 (E1 active, E2 pending).
-- Patient 2: E1 -> session S2 ACTIVE on D2.
-- Patient 3: E1 -> session S3 COMPLETED on D1 (just now).
-- Kiosks: K1->D1, K2->D2, K3 (no device), K4->D4 (inactive).
-- ---------------------------------------------------------------------------
create function pg_temp.u(p_prefix text, p_n int) returns uuid language sql immutable as
  $$ select ('00000000-0000-4000-8000-000000000' || p_prefix || p_n)::uuid $$;
create function pg_temp.ex(p_code text) returns uuid language sql as
  $$ select id from public.exercises where code = p_code $$;

insert into auth.users (id, email, email_confirmed_at)
select pg_temp.u('8e', n), 'ss.therapist' || n || '@example.test', now() from generate_series(1, 2) n
union all select pg_temp.u('8b', n), 'ss.patient' || n || '@example.test', now() from generate_series(1, 3) n
union all select pg_temp.u('8f', n), 'ss.kiosk' || n || '@example.test', now() from generate_series(1, 4) n;

insert into public.profiles (id, full_name, role)
select pg_temp.u('8e', n), 'SS Therapist ' || n, 'therapist' from generate_series(1, 2) n;
insert into public.profiles (id, full_name, role, must_change_password, temporary_password_expires_at, profile_completed_at)
select pg_temp.u('8b', n), 'SS Patient ' || n, 'patient', false, null, now() from generate_series(1, 3) n;
insert into public.profiles (id, full_name, role)
select pg_temp.u('8f', n), 'SS Kiosk ' || n, 'kiosk' from generate_series(1, 4) n;

insert into public.therapists (id, profile_id)
select pg_temp.u('8c', n), pg_temp.u('8e', n) from generate_series(1, 2) n;
insert into public.patients (id, profile_id, patient_code, condition_type, created_by_therapist_id)
select pg_temp.u('8d', n), pg_temp.u('8b', n), 'P-SS000' || n, 'stroke', pg_temp.u('8c', 1) from generate_series(1, 3) n;
insert into public.therapist_patients (therapist_id, patient_id)
select pg_temp.u('8c', 1), pg_temp.u('8d', n) from generate_series(1, 3) n;

insert into public.assignments (patient_id, therapist_id, exercise_id, sets, repetitions, frequency) values
  (pg_temp.u('8d', 1), pg_temp.u('8c', 1), pg_temp.ex('E1'), 2, 5, 'Daily'),
  (pg_temp.u('8d', 1), pg_temp.u('8c', 1), pg_temp.ex('E2'), 2, 5, 'Daily'),
  (pg_temp.u('8d', 2), pg_temp.u('8c', 1), pg_temp.ex('E1'), 2, 5, 'Daily'),
  (pg_temp.u('8d', 3), pg_temp.u('8c', 1), pg_temp.ex('E1'), 2, 5, 'Daily');

insert into public.devices (id, profile_id, device_code, name, is_active)
select pg_temp.u('8a', n), pg_temp.u('8f', n), 'SS-DEV-' || n, 'SS Device ' || n, n <> 4
from generate_series(1, 4) n where n <> 3;

set local role service_role;
create temporary table setup_sessions as
select public.start_patient_session(pg_temp.u('8b', n)) as result from generate_series(1, 3) n;
reset role;

create function pg_temp.sid(p_n int) returns uuid language sql as
  $$ select id from public.rehab_sessions where patient_id = pg_temp.u('8d', p_n) order by created_at limit 1 $$;

-- Patient 3's session ran on D1 first and was completed just now (one open session per robot).
update public.rehab_sessions set device_id = pg_temp.u('8a', 1) where id = pg_temp.sid(3);
update public.rehab_sessions set status = 'active', started_at = now() where id = pg_temp.sid(3);
update public.session_exercises set status = 'skipped' where rehab_session_id = pg_temp.sid(3);
update public.rehab_sessions set status = 'completed', completed_at = now() where id = pg_temp.sid(3);
update public.rehab_sessions set device_id = pg_temp.u('8a', 1) where id = pg_temp.sid(1);
update public.rehab_sessions set status = 'active', started_at = now() where id = pg_temp.sid(1);
update public.session_exercises set status = 'active', started_at = now()
  where rehab_session_id = pg_temp.sid(1) and sequence_number = 1;
update public.rehab_sessions set device_id = pg_temp.u('8a', 2) where id = pg_temp.sid(2);
update public.rehab_sessions set status = 'active', started_at = now() where id = pg_temp.sid(2);

create function pg_temp.sha() returns text language sql immutable as $$ select repeat('ab', 32) $$;
-- Scored set.
create function pg_temp.ok(p_kiosk int, p_session uuid, p_seq int, p_set int, p_po numeric, p_cf numeric,
                           p_chunks int default 1, p_long boolean default false, p_sha text default null) returns jsonb
language sql as $$
  select public.kiosk_record_set_score(pg_temp.u('8f', p_kiosk), p_session, p_seq, p_set, true, p_po, p_cf,
                                       p_chunks, p_long, coalesce(p_sha, pg_temp.sha()), null)
$$;
-- Not scored.
create function pg_temp.no(p_kiosk int, p_session uuid, p_seq int, p_set int, p_reason text) returns jsonb language sql as $$
  select public.kiosk_record_set_score(pg_temp.u('8f', p_kiosk), p_session, p_seq, p_set, false, null, null, null, false, null, p_reason)
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
set local role authenticated;
select throws_ok($$select pg_temp.ok(1, pg_temp.sid(1), 1, 1, 10, 20)$$, '42501', null,
  '1. clients cannot call kiosk_record_set_score');
select throws_ok($$insert into public.set_scores (session_exercise_id, set_number, scored, not_scored_reason)
  values (gen_random_uuid(), 1, false, 'too_short')$$, '42501', null, '2. clients cannot insert set scores');
reset role;
select ok(not has_column_privilege('authenticated', 'public.set_scores', 'po_score', 'UPDATE'), '3. no client updates');

-- ---------------------------------------------------------------------------
-- Recording
-- ---------------------------------------------------------------------------
select is(pg_temp.ok(1, pg_temp.sid(1), 1, 1, 12.34, 27.01, 2, true), '{"ok": true, "already": false}'::jsonb,
  '4. robot records a scored set for its own active session');
select is((select row(po_score, cf_score, total_score, chunks_scored, long_set)::text from public.set_scores
           where set_number = 1 and session_exercise_id = (select id from public.session_exercises
             where rehab_session_id = pg_temp.sid(1) and sequence_number = 1)),
  row(12.3, 27.0, 39.3, 2, true)::text, '5. rounded to 0.1; TS = PO + CF computed by the database');
select is(pg_temp.ok(1, pg_temp.sid(1), 1, 1, 5, 5), '{"ok": true, "already": true}'::jsonb, '6. a retry keeps the first result');
select is((select count(*)::int from public.set_scores where set_number = 1), 1, '7. still one row for set 1');
select is(pg_temp.no(1, pg_temp.sid(1), 1, 2, 'different_exercise'), '{"ok": true, "already": false}'::jsonb,
  '8. a not-scored set with its reason');
select is((select row(scored, po_score, total_score, not_scored_reason)::text from public.set_scores where set_number = 2),
  row(false, null::numeric, null::numeric, 'different_exercise')::text, '9. not scored: no values, the reason kept');

-- Validation (nothing written).
select is(pg_temp.ok(1, pg_temp.sid(1), 1, 3, 10, 20) ->> 'code', 'invalid_score', '10. set beyond the prescription (2 sets)');
select is(pg_temp.ok(1, pg_temp.sid(2), 1, 0, 10, 20) ->> 'code', 'session_not_available', '11. K1 cannot score S2 (another robot)');
select is(pg_temp.ok(2, pg_temp.sid(2), 1, 1, 15.1, 20) ->> 'code', 'invalid_score', '12. PO above 15');
select is(pg_temp.ok(2, pg_temp.sid(2), 1, 1, 10, 35.5) ->> 'code', 'invalid_score', '13. CF above 35');
select is(pg_temp.ok(2, pg_temp.sid(2), 1, 1, -0.1, 20) ->> 'code', 'invalid_score', '14. negative PO');
select is(pg_temp.ok(2, pg_temp.sid(2), 1, 1, 10, 20, 0) ->> 'code', 'invalid_score', '15. zero chunks');
select is(pg_temp.ok(2, pg_temp.sid(2), 1, 1, 10, 20, 1, false, 'abc') ->> 'code', 'invalid_score', '16. bad model hash');
select is(pg_temp.no(2, pg_temp.sid(2), 1, 1, 'tired') ->> 'code', 'invalid_score', '17. unknown reason');
select is(public.kiosk_record_set_score(pg_temp.u('8f', 2), pg_temp.sid(2), 1, 1, false, 3, null, null, false, null, 'too_short') ->> 'code',
  'invalid_score', '18. not scored with a value');
select is(public.kiosk_record_set_score(pg_temp.u('8f', 2), pg_temp.sid(2), 1, 1, true, 10, 20, 1, false, pg_temp.sha(), 'too_short') ->> 'code',
  'invalid_score', '19. scored with a reason');
select is(pg_temp.ok(1, pg_temp.sid(1), 2, 1, 10, 20) ->> 'code', 'invalid_score', '20. an exercise not started yet (pending)');
select is(pg_temp.ok(1, pg_temp.sid(1), 9, 1, 10, 20) ->> 'code', 'exercise_not_found', '21. unknown exercise');
select is((select count(*)::int from public.set_scores
           where session_exercise_id in (select id from public.session_exercises where rehab_session_id = pg_temp.sid(2))), 0,
  '22. rejected requests wrote nothing');

-- Callers.
select is(public.kiosk_record_set_score(pg_temp.u('8e', 1), pg_temp.sid(1), 1, 1, false, null, null, null, false, null, 'too_short') ->> 'code',
  'not_kiosk', '23. a therapist cannot record');
select is(pg_temp.no(3, pg_temp.sid(1), 1, 1, 'too_short') ->> 'code', 'no_device', '24. a kiosk without a device');
select is(pg_temp.no(4, pg_temp.sid(1), 1, 1, 'too_short') ->> 'code', 'device_inactive', '25. an inactive device');

-- Late scores: completed within 10 minutes is accepted; older or cancelled is not.
select is(pg_temp.ok(1, pg_temp.sid(3), 1, 1, 9, 19), '{"ok": true, "already": false}'::jsonb,
  '26. the last set''s score arrives just after completion');
set local session_replication_role = replica;  -- test only: move the completion back in time
update public.rehab_sessions set started_at = now() - interval '20 minutes', completed_at = now() - interval '11 minutes' where id = pg_temp.sid(3);
set local session_replication_role = origin;
select is(pg_temp.ok(1, pg_temp.sid(3), 1, 2, 9, 19) ->> 'code', 'session_not_active', '27. more than 10 minutes later: refused');
update public.rehab_sessions set status = 'cancelled' where id = pg_temp.sid(2);
select is(pg_temp.no(2, pg_temp.sid(2), 1, 1, 'too_short') ->> 'code', 'session_not_active', '28. a cancelled session: refused');

-- ---------------------------------------------------------------------------
-- Immutable
-- ---------------------------------------------------------------------------
select throws_ok($$update public.set_scores set po_score = 1 where set_number = 1$$, null, null, '29. scores cannot be changed');
select throws_ok($$delete from public.set_scores where set_number = 1$$, null, null, '30. scores cannot be deleted');

-- ---------------------------------------------------------------------------
-- Reading (RLS): the patient's linked therapist only
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('8e', 1), 'role', 'authenticated')::text, true);
select is((select count(*)::int from public.set_scores), 3, '31. the linked therapist sees all three set scores');
select is((select total_score from public.set_scores where set_number = 1 and po_score = 12.3), 39.3, '32. with PO, CF and TS');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('8e', 2), 'role', 'authenticated')::text, true);
select is((select count(*)::int from public.set_scores), 0, '33. another therapist sees none');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('8b', 1), 'role', 'authenticated')::text, true);
select is((select count(*)::int from public.set_scores), 0, '34. the patient sees none (no score shown to patients)');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('8f', 1), 'role', 'authenticated')::text, true);
select is((select count(*)::int from public.set_scores), 0, '35. the robot cannot read scores');
reset role;
select is((select count(*)::int from public.scores), 0, '36. the existing scores table is untouched');

select * from finish();
rollback;
