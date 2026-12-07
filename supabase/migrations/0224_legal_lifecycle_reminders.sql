-- MyLegal: configurable case lifecycles and escalating deadline reminders.
--
-- 1. A "counsel appointment" stage between assessment and preparation, so the
--    case path reads: registration → assessment → counsel → preparation →
--    court proceedings → decision / settlement → appeal → final resolution → closed.
-- 2. Lifecycles per kind of case (settings.lifecycles): which stages apply and
--    what they are called. A matter can only be moved to a stage of its lifecycle.
-- 3. Who is reminded how long before a deadline (settings.reminder_recipients):
--    by default 30 days the officer, 15 days officer + assigned external counsel,
--    7 and 3 days officer + Legal Managers, 1 day and the day itself everyone.
--    The person responsible for the deadline is always included.
-- 4. More kinds of deadline: evidence submission, expert examination,
--    settlement negotiation, enforcement deadline.

do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.legal_matters'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%preparation%' loop
    execute format('alter table public.legal_matters drop constraint %I', c.conname);
  end loop;
  for c in select conname from pg_constraint where conrelid = 'public.legal_deadlines'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%court_order%' loop
    execute format('alter table public.legal_deadlines drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.legal_matters add constraint legal_matters_stage_check
  check (stage in ('intake','assessment','counsel','preparation','proceedings','decision','appeal','enforcement','closed'));
alter table public.legal_deadlines add constraint legal_deadlines_kind_check
  check (kind in ('hearing','filing','appeal','court_order','limitation','meeting','evidence','expert','negotiation','enforcement','other'));

alter table public.legal_settings add column if not exists lifecycles jsonb not null default '{
  "pre_litigation": {"stages": ["intake","assessment","counsel","decision","enforcement"], "labels": {"decision": "Settlement / outcome"}},
  "litigation":     {"stages": ["intake","assessment","counsel","preparation","proceedings","decision","appeal","enforcement"], "labels": {}},
  "arbitration":    {"stages": ["intake","assessment","counsel","preparation","proceedings","decision","enforcement"], "labels": {"proceedings": "Arbitral proceedings", "decision": "Award / settlement"}},
  "administrative": {"stages": ["intake","assessment","preparation","proceedings","decision","appeal"], "labels": {"proceedings": "Administrative procedure"}},
  "other":          {"stages": ["intake","assessment","counsel","preparation","proceedings","decision","appeal","enforcement"], "labels": {}}
}'::jsonb;

alter table public.legal_settings add column if not exists reminder_recipients jsonb not null default '{
  "30": ["officer"],
  "15": ["officer","counsel"],
  "7":  ["officer","manager"],
  "3":  ["officer","manager"],
  "1":  ["officer","manager","counsel"],
  "0":  ["officer","manager","counsel"]
}'::jsonb;

-- The stages a kind of case goes through (all open stages when not configured).
create or replace function public.legal_lifecycle(p_tenant uuid, p_type text)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(
    (select array_agg(s order by array_position(array['intake','assessment','counsel','preparation','proceedings','decision','appeal','enforcement'], s))
     from public.legal_settings x, jsonb_array_elements_text(x.lifecycles -> p_type -> 'stages') s
     where x.tenant_id = p_tenant),
    array['intake','assessment','counsel','preparation','proceedings','decision','appeal','enforcement']);
$$;

create or replace function public.legal_move_stage(p_matter uuid, p_stage text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m record;
begin
  if not public.legal_matter_editable(p_matter) then raise exception 'Not allowed.'; end if;
  if p_stage not in ('intake','assessment','counsel','preparation','proceedings','decision','appeal','enforcement') then
    raise exception 'Unknown stage (closing has its own step).';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for the stage change.'; end if;
  select * into m from public.legal_matters where id = p_matter;
  if m.stage = 'closed' then raise exception 'The matter is closed; reopen it first.'; end if;
  if m.stage = p_stage then return; end if;
  if not (p_stage = any (public.legal_lifecycle(m.tenant_id, m.matter_type))) then
    raise exception 'This stage is not part of the lifecycle for this kind of case.';
  end if;
  perform set_config('legal.transition', 'on', true);
  update public.legal_matters set stage = p_stage where id = p_matter;
  perform set_config('legal.transition', 'off', true);
  insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, created_by)
  values (m.tenant_id, p_matter, 'stage', 'Stage: ' || m.stage || ' → ' || p_stage, left(trim(p_reason), 4000), (select auth.uid()));
end $$;

create or replace function public.legal_reopen_matter(p_matter uuid, p_stage text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m record;
begin
  if not public.legal_matter_visible(p_matter) or public.legal_level('matters.approve') = 'none' then
    raise exception 'Reopening needs Legal Manager approval authority.';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for reopening.'; end if;
  if p_stage not in ('intake','assessment','counsel','preparation','proceedings','decision','appeal','enforcement') then raise exception 'Choose the stage to reopen at.'; end if;
  select * into m from public.legal_matters where id = p_matter;
  if m.stage <> 'closed' then raise exception 'The matter is not closed.'; end if;
  if not (p_stage = any (public.legal_lifecycle(m.tenant_id, m.matter_type))) then
    raise exception 'This stage is not part of the lifecycle for this kind of case.';
  end if;
  perform set_config('legal.transition', 'on', true);
  update public.legal_matters set stage = p_stage, closed_at = null where id = p_matter;
  perform set_config('legal.transition', 'off', true);
  insert into public.legal_closures (tenant_id, matter_id, kind, reason, checklist, actor_id)
  values (m.tenant_id, p_matter, 'reopen', trim(p_reason), jsonb_build_object('reopened_at_stage', p_stage), (select auth.uid()));
  insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, created_by)
  values (m.tenant_id, p_matter, 'reopen', 'Reopened at stage ' || p_stage, left(trim(p_reason), 4000), (select auth.uid()));
end $$;

-- Who is reminded about one deadline N days ahead (or overdue: n < 0).
create or replace function public.legal_deadline_recipients(p_deadline uuid, p_days integer)
returns setof uuid language sql stable security definer set search_path = public as $$
  with d as (
    select x.owner_id, x.matter_id, m.officer_id, m.tenant_id, m.confidentiality, s.reminder_recipients rr
    from public.legal_deadlines x
    join public.legal_matters m on m.id = x.matter_id
    left join public.legal_settings s on s.tenant_id = m.tenant_id
    where x.id = p_deadline
  ), who as (
    select case when p_days < 0 then array['officer','manager','counsel']
                else coalesce((select array_agg(v) from jsonb_array_elements_text(d.rr -> p_days::text) v), array['officer']) end as roles
    from d
  )
  select distinct p from (
    select d.owner_id as p from d
    union all select d.officer_id from d, who where 'officer' = any (who.roles)
    union all
    select a.profile_id from d, who, public.legal_access a join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where 'manager' = any (who.roles) and a.tenant_id = d.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
      and r.permissions ->> 'matters.approve' = 'all'
      and (d.confidentiality <> 'restricted' or r.permissions ->> 'matters.restricted' = 'all')
    union all
    select x.profile_id from d, who, public.legal_members x
    join public.legal_access a on a.profile_id = x.profile_id and a.tenant_id = x.tenant_id
    where 'counsel' = any (who.roles) and x.matter_id = d.matter_id and x.revoked_at is null and (x.valid_until is null or x.valid_until > now())
      and a.role_key = 'external_counsel' and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
  ) s where p is not null;
$$;
revoke execute on function public.legal_deadline_recipients(uuid, integer) from public, anon, authenticated;

create or replace function public.legal_send_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer := 0; d record; t record; who uuid; v_ref text; left_days integer; due_day date;
  wk text := to_char(p_today, 'IYYY-IW');
  kinds jsonb := '{"hearing":"Hearing","filing":"Filing deadline","appeal":"Appeal deadline","court_order":"Court-imposed deadline","limitation":"Limitation date","meeting":"Meeting","evidence":"Evidence submission","expert":"Expert examination","negotiation":"Settlement negotiation","enforcement":"Enforcement deadline","other":"Deadline"}';
  per_tenant record;
begin
  for d in
    select x.*, m.ref as matter_ref, m.officer_id, m.tenant_id as t_id
    from public.legal_deadlines x join public.legal_matters m on m.id = x.matter_id
    where x.status = 'scheduled' and m.stage <> 'closed'
  loop
    due_day := (d.due_at at time zone d.timezone)::date;
    left_days := due_day - p_today;
    if left_days >= 0 and (left_days = any (d.reminder_days) or left_days = 0) then
      for who in select * from public.legal_deadline_recipients(d.id, left_days) loop
        v_ref := 'legal:remind:' || d.id || ':' || due_day || ':' || left_days;
        if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (d.t_id, who, 'approval',
                  coalesce(kinds ->> d.kind, 'Deadline') || ' for ' || d.matter_ref || case when left_days = 0 then ' is today' else ' in ' || left_days || ' day' || case when left_days = 1 then '' else 's' end end,
                  case when d.verified_by is null then 'The date is NOT yet verified against its source. ' else '' end || 'Open MyLegal for the details.',
                  '/legal/matters/' || d.matter_id || '?tab=hearings', 'legal', v_ref, d.due_at);
          n := n + 1;
        end if;
      end loop;
    elsif left_days < 0 and d.required then
      for who in select * from public.legal_deadline_recipients(d.id, -1) loop
        v_ref := 'legal:overdue:' || d.id || ':' || due_day || ':' || wk;
        if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (d.t_id, who, 'approval', 'OVERDUE: ' || coalesce(kinds ->> d.kind, 'Deadline') || ' for ' || d.matter_ref,
                  'Past due by ' || (-left_days) || ' day' || case when left_days = -1 then '' else 's' end || ' and not marked done or cancelled.',
                  '/legal/matters/' || d.matter_id || '?tab=hearings', 'legal', v_ref, d.due_at);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;

  for t in
    select x.*, m.ref as matter_ref, m.officer_id from public.legal_tasks x join public.legal_matters m on m.id = x.matter_id
    where x.status = 'open' and x.due_date is not null and m.stage <> 'closed' and x.due_date < p_today
  loop
    foreach who in array array[t.assignee_id, t.officer_id] loop
      v_ref := 'legal:task:' || t.id || ':' || wk;
      if who is not null and not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (t.tenant_id, who, 'approval', 'Overdue task on ' || t.matter_ref, 'A task on this matter is past its due date.', '/legal/matters/' || t.matter_id || '?tab=actions', 'legal', v_ref, t.due_date);
        n := n + 1;
      end if;
    end loop;
  end loop;

  for per_tenant in select distinct tenant_id from public.legal_settings loop
    insert into public.legal_audit_events (tenant_id, actor_id, event, entity, detail)
    values (per_tenant.tenant_id, null, 'deliver', 'legal_deadlines', 'Reminder run for ' || p_today || ': ' || n || ' notice(s) sent.');
  end loop;
  return n;
end $$;
revoke execute on function public.legal_send_reminders(date) from public, anon, authenticated;
