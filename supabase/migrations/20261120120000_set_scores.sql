-- MIRA — movement-quality score per SET (AI estimate), from the KIMORE scoring
-- models on the robot (docs/scoring.md).
--
-- * public.set_scores: one row per (session exercise, set): PO 0-15, CF 0-35,
--   TS = PO + CF (computed here, never sent), how many ~5-repetition chunks were
--   scored, a "long set" flag, the model's SHA-256; or "not scored" + reason.
-- * Written ONLY by the robot through kiosk-session (record_set_score) ->
--   public.kiosk_record_set_score, for a session bound to ITS OWN device: while
--   the session is active, or up to 10 minutes after it completed (the last
--   set's score arrives after Finish). One row per set; immutable.
-- * Read ONLY by the patient's actively linked therapists (RLS). Patients and
--   robots cannot read it. The existing public.scores table is untouched.
-- =============================================================================

create table public.set_scores (
  id                  uuid        primary key default gen_random_uuid(),
  session_exercise_id uuid        not null references public.session_exercises (id) on delete restrict,
  set_number          smallint    not null,
  scored              boolean     not null,
  po_score            numeric(4, 1),
  cf_score            numeric(4, 1),
  total_score         numeric(4, 1) generated always as (po_score + cf_score) stored,
  chunks_scored       smallint,
  long_set            boolean     not null default false,
  model_sha256        text,
  not_scored_reason   text,
  created_at          timestamptz not null default now(),

  constraint set_scores_one_per_set unique (session_exercise_id, set_number),
  constraint set_scores_set_number_range check (set_number between 1 and 20),
  constraint set_scores_scored_or_reason check (
    (scored
      and po_score between 0 and 15
      and cf_score between 0 and 35
      and chunks_scored between 1 and 10
      and model_sha256 ~ '^[0-9a-f]{64}$'
      and not_scored_reason is null)
    or
    (not scored
      and po_score is null and cf_score is null and chunks_scored is null and model_sha256 is null
      and not long_set
      and not_scored_reason in ('too_short', 'too_long', 'not_visible', 'two_people', 'different_exercise', 'unavailable'))
  )
);

comment on table public.set_scores is
  'AI movement-quality estimate per set (KIMORE scoring models): PO/CF/TS or not-scored reason. '
  'Written only by the robot for its own session; read only by linked therapists. Immutable.';

create index set_scores_session_exercise_idx on public.set_scores (session_exercise_id);

-- Immutable like the other AI outputs.
create trigger set_scores_immutable
  before update or delete on public.set_scores
  for each row
  execute function private.reject_ai_output_change();

alter table public.set_scores enable row level security;

revoke all on table public.set_scores from public, anon, authenticated, service_role;
grant select (
  id, session_exercise_id, set_number, scored, po_score, cf_score, total_score,
  chunks_scored, long_set, model_sha256, not_scored_reason, created_at
) on table public.set_scores to authenticated;
grant select, insert on table public.set_scores to service_role;

-- Therapists of the patient (active relationship) only. No patient policy.
create policy set_scores_select_linked_therapist
  on public.set_scores
  for select
  to authenticated
  using (private.is_linked_therapist_for_session_exercise(session_exercise_id));

-- =============================================================================
-- kiosk_record_set_score (service_role only; called by kiosk-session)
-- =============================================================================

create function public.kiosk_record_set_score(
  p_caller_profile_id uuid,
  p_session_id        uuid,
  p_sequence_number   integer,
  p_set_number        integer,
  p_scored            boolean,
  p_po                numeric,
  p_cf                numeric,
  p_chunks            integer,
  p_long_set          boolean,
  p_model_sha256      text,
  p_reason            text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role      text;
  v_device    uuid;
  v_active    boolean;
  v_status    text;
  v_completed timestamptz;
  v_se        uuid;
  v_se_status text;
  v_sets      integer;
  v_id        uuid;
begin
  select p.role into v_role from public.profiles p where p.id = p_caller_profile_id;
  if v_role is distinct from 'kiosk' then
    return jsonb_build_object('ok', false, 'code', 'not_kiosk');
  end if;
  select d.id, d.is_active into v_device, v_active from public.devices d where d.profile_id = p_caller_profile_id;
  if v_device is null then
    return jsonb_build_object('ok', false, 'code', 'no_device');
  end if;
  if not v_active then
    return jsonb_build_object('ok', false, 'code', 'device_inactive');
  end if;

  -- The robot's OWN session: active, or completed within the last 10 minutes.
  select rs.status, rs.completed_at into v_status, v_completed
  from public.rehab_sessions rs
  where rs.id = p_session_id and rs.device_id = v_device;
  if v_status is null then
    return jsonb_build_object('ok', false, 'code', 'session_not_available');
  end if;
  if not (v_status = 'active' or (v_status = 'completed' and v_completed >= now() - interval '10 minutes')) then
    return jsonb_build_object('ok', false, 'code', 'session_not_active');
  end if;

  select se.id, se.status, se.prescribed_sets into v_se, v_se_status, v_sets
  from public.session_exercises se
  where se.rehab_session_id = p_session_id and se.sequence_number = p_sequence_number;
  if v_se is null then
    return jsonb_build_object('ok', false, 'code', 'exercise_not_found');
  end if;
  if v_se_status = 'pending' or p_set_number is null or p_set_number < 1 or p_set_number > v_sets then
    return jsonb_build_object('ok', false, 'code', 'invalid_score');
  end if;

  if p_scored then
    if p_po is null or p_po < 0 or p_po > 15 or p_cf is null or p_cf < 0 or p_cf > 35
       or p_chunks is null or p_chunks < 1 or p_chunks > 10
       or p_model_sha256 is null or p_model_sha256 !~ '^[0-9a-f]{64}$' or p_reason is not null then
      return jsonb_build_object('ok', false, 'code', 'invalid_score');
    end if;
  elsif p_reason is null
     or p_reason not in ('too_short', 'too_long', 'not_visible', 'two_people', 'different_exercise', 'unavailable')
     or p_po is not null or p_cf is not null or p_chunks is not null or p_model_sha256 is not null
     or coalesce(p_long_set, false) then
    return jsonb_build_object('ok', false, 'code', 'invalid_score');
  end if;

  insert into public.set_scores
    (session_exercise_id, set_number, scored, po_score, cf_score, chunks_scored, long_set, model_sha256, not_scored_reason)
  values
    (v_se, p_set_number, p_scored,
     case when p_scored then round(p_po, 1) end, case when p_scored then round(p_cf, 1) end,
     case when p_scored then p_chunks end, coalesce(p_long_set, false) and p_scored,
     case when p_scored then p_model_sha256 end, case when not p_scored then p_reason end)
  on conflict (session_exercise_id, set_number) do nothing
  returning id into v_id;

  -- Retries are safe: the first result for a set is kept.
  return jsonb_build_object('ok', true, 'already', v_id is null);
end;
$$;

revoke all on function public.kiosk_record_set_score(uuid, uuid, integer, integer, boolean, numeric, numeric, integer, boolean, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.kiosk_record_set_score(uuid, uuid, integer, integer, boolean, numeric, numeric, integer, boolean, text, text)
  to service_role;
