-- MyLegal stage 2 — court calendar & procedural deadlines (specification §05, CAL-01..04).
--
-- A deadline belongs to a matter (optionally one proceeding): hearing, filing,
-- appeal, court-imposed or limitation date, with its time zone and source
-- document. It is "unverified" until a second person checks it against the
-- source; the reviewer is recorded. A date never changes in place: a
-- reschedule records the previous date, the reason and the new source, and
-- the new date needs verifying again. Completing or cancelling is recorded;
-- cancelling a required deadline needs Legal Manager authority. Reminders go
-- out 30, 15, 7, 3 and 1 day before (configurable per deadline), and overdue
-- required deadlines are escalated weekly. Notices name the reference and the
-- kind of date only, never the case's content.

alter table public.legal_settings add column if not exists reminder_days integer[] not null default array[30,15,7,3,1];

create table if not exists public.legal_deadlines (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  matter_id       uuid not null references public.legal_matters(id) on delete cascade,
  proceeding_id   uuid references public.legal_proceedings(id),
  kind            text not null check (kind in ('hearing','filing','appeal','court_order','limitation','meeting','other')),
  title           text not null check (length(trim(title)) between 3 and 300),
  due_at          timestamptz not null,
  all_day         boolean not null default false,
  timezone        text not null default 'Africa/Douala',
  location        text,
  source          text not null check (length(trim(source)) > 0),
  required        boolean not null default true,
  owner_id        uuid not null references public.profiles(id),
  reminder_days   integer[] not null default array[30,15,7,3,1],
  status          text not null default 'scheduled' check (status in ('scheduled','completed','cancelled')),
  verified_by     uuid references public.profiles(id),
  verified_at     timestamptz,
  outcome_note    text,
  closed_by       uuid references public.profiles(id),
  closed_at       timestamptz,
  -- Who entered the current date (the creator, or whoever last rescheduled it).
  date_entered_by uuid not null references public.profiles(id) default auth.uid(),
  created_by      uuid not null references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- Four eyes: the person who checks the date against the source is not the one who entered it.
  check (verified_by is null or verified_by <> date_entered_by),
  check ((verified_by is null) = (verified_at is null)),
  check (status = 'scheduled' or closed_by is not null),
  check (status <> 'cancelled' or length(trim(coalesce(outcome_note, ''))) > 0)
);
create index if not exists legal_deadlines_due on public.legal_deadlines (tenant_id, status, due_at);
create index if not exists legal_deadlines_matter on public.legal_deadlines (matter_id, due_at);

-- Every reschedule (CAL-03): the old date is never lost. Append-only.
create table if not exists public.legal_deadline_changes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  deadline_id  uuid not null references public.legal_deadlines(id) on delete cascade,
  from_at      timestamptz not null,
  to_at        timestamptz not null,
  reason       text not null check (length(trim(reason)) > 0),
  new_source   text not null check (length(trim(new_source)) > 0),
  was_verified_by uuid references public.profiles(id),
  changed_by   uuid not null references public.profiles(id) default auth.uid(),
  changed_at   timestamptz not null default now()
);
create index if not exists legal_deadline_changes_deadline on public.legal_deadline_changes (deadline_id, changed_at desc);

-- The date, verification and closure change only through the functions below.
create or replace function public.legal_deadlines_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.date_entered_by := new.created_by;
    new.status := 'scheduled';
    new.verified_by := null; new.verified_at := null;
    new.closed_by := null; new.closed_at := null; new.outcome_note := null;
    return new;
  end if;
  if coalesce(current_setting('legal.deadline', true), '') <> 'on' then
    if new.due_at is distinct from old.due_at or new.all_day is distinct from old.all_day or new.timezone is distinct from old.timezone then
      raise exception 'Reschedule the date with its reason and source; it is never changed in place.';
    end if;
    if (new.verified_by, new.verified_at) is distinct from (old.verified_by, old.verified_at) then
      raise exception 'Verification is recorded by the verify step only.';
    end if;
    if (new.status, new.closed_by, new.closed_at, new.outcome_note) is distinct from (old.status, old.closed_by, old.closed_at, old.outcome_note) then
      raise exception 'Complete or cancel the deadline with its own step.';
    end if;
    if new.source is distinct from old.source then
      raise exception 'The source document changes only with a reschedule.';
    end if;
    if new.created_by <> old.created_by or new.date_entered_by <> old.date_entered_by then raise exception 'Not allowed.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists legal_deadlines_guard on public.legal_deadlines;
create trigger legal_deadlines_guard before insert or update on public.legal_deadlines for each row execute function public.legal_deadlines_guard();

drop trigger if exists legal_deadline_changes_lock on public.legal_deadline_changes;
create trigger legal_deadline_changes_lock before update or delete on public.legal_deadline_changes for each row execute function public.legal_history_locked();

-- Verify against the source (not the person who entered it).
create or replace function public.legal_verify_deadline(p_deadline uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select * into d from public.legal_deadlines where id = p_deadline;
  if d.id is null or not public.legal_matter_editable(d.matter_id) then raise exception 'Not allowed.'; end if;
  if d.status <> 'scheduled' then raise exception 'Only a scheduled deadline can be verified.'; end if;
  if d.date_entered_by = (select auth.uid()) then raise exception 'You entered this date; someone else must verify it against the source.'; end if;
  if d.verified_by is not null then return; end if;
  perform set_config('legal.deadline', 'on', true);
  update public.legal_deadlines set verified_by = (select auth.uid()), verified_at = now() where id = p_deadline;
  perform set_config('legal.deadline', 'off', true);
end $$;

-- Reschedule (CAL-03): keeps the old date, needs a reason and the new source; the new date must be verified again.
create or replace function public.legal_reschedule_deadline(p_deadline uuid, p_due timestamptz, p_all_day boolean, p_reason text, p_source text)
returns void language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select * into d from public.legal_deadlines where id = p_deadline;
  if d.id is null or not public.legal_matter_editable(d.matter_id) then raise exception 'Not allowed.'; end if;
  if d.status <> 'scheduled' then raise exception 'Only a scheduled deadline can be rescheduled.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for the new date.'; end if;
  if length(trim(coalesce(p_source, ''))) = 0 then raise exception 'Give the source of the new date (order, notice, letter…).'; end if;
  if p_due is null or p_due = d.due_at then raise exception 'Choose a different date.'; end if;
  insert into public.legal_deadline_changes (tenant_id, deadline_id, from_at, to_at, reason, new_source, was_verified_by, changed_by)
  values (d.tenant_id, p_deadline, d.due_at, p_due, trim(p_reason), trim(p_source), d.verified_by, (select auth.uid()));
  perform set_config('legal.deadline', 'on', true);
  update public.legal_deadlines
     set due_at = p_due, all_day = coalesce(p_all_day, d.all_day), source = trim(p_source),
         verified_by = null, verified_at = null, date_entered_by = (select auth.uid())
   where id = p_deadline;
  perform set_config('legal.deadline', 'off', true);
  insert into public.legal_chronology (tenant_id, matter_id, proceeding_id, kind, title, body, created_by)
  values (d.tenant_id, d.matter_id, d.proceeding_id, 'event', 'Rescheduled: ' || d.title,
          'From ' || to_char(d.due_at at time zone d.timezone, 'DD Mon YYYY HH24:MI') || ' to ' || to_char(p_due at time zone d.timezone, 'DD Mon YYYY HH24:MI')
          || ' — ' || trim(p_reason) || ' (source: ' || trim(p_source) || ')', (select auth.uid()));
end $$;

-- Complete, or cancel with a reason (a required deadline needs Legal Manager authority).
create or replace function public.legal_close_deadline(p_deadline uuid, p_outcome text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select * into d from public.legal_deadlines where id = p_deadline;
  if d.id is null or not public.legal_matter_editable(d.matter_id) then raise exception 'Not allowed.'; end if;
  if d.status <> 'scheduled' then raise exception 'This deadline is already closed.'; end if;
  if p_outcome not in ('completed','cancelled') then raise exception 'Unknown outcome.'; end if;
  if p_outcome = 'cancelled' then
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason for cancelling.'; end if;
    if d.required and public.legal_level('matters.approve') = 'none' then
      raise exception 'Cancelling a required deadline needs a Legal Manager''s approval.';
    end if;
  end if;
  perform set_config('legal.deadline', 'on', true);
  update public.legal_deadlines
     set status = p_outcome, outcome_note = nullif(trim(coalesce(p_note, '')), ''), closed_by = (select auth.uid()), closed_at = now()
   where id = p_deadline;
  perform set_config('legal.deadline', 'off', true);
  insert into public.legal_chronology (tenant_id, matter_id, proceeding_id, kind, title, body, created_by)
  values (d.tenant_id, d.matter_id, d.proceeding_id, 'event',
          case when p_outcome = 'completed' then 'Done: ' else 'Cancelled: ' end || d.title,
          nullif(trim(coalesce(p_note, '')), ''), (select auth.uid()));
end $$;

do $$
declare t text;
begin
  foreach t in array array['legal_deadlines','legal_deadline_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
end $$;
drop trigger if exists trg_legal_deadlines_updated_at on public.legal_deadlines;
create trigger trg_legal_deadlines_updated_at before update on public.legal_deadlines for each row execute function public.set_updated_at();

create policy legal_deadlines_select on public.legal_deadlines for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id));
create policy legal_deadlines_insert on public.legal_deadlines for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id)
              and public.legal_matter_visible_to(owner_id, matter_id));
create policy legal_deadlines_update on public.legal_deadlines for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id))
  with check (tenant_id = public.current_tenant_id() and public.legal_matter_visible_to(owner_id, matter_id));
create policy legal_deadline_changes_select on public.legal_deadline_changes for select to authenticated
  using (tenant_id = public.current_tenant_id() and exists (select 1 from public.legal_deadlines d where d.id = deadline_id));

-- History of a matter now includes its deadlines and their reschedules.
create or replace function public.legal_matter_history(p_matter uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity,
         case when e.entity = 'legal_chronology' and coalesce((e.after ->> 'privileged')::boolean, false) and not public.legal_matter_editable(p_matter) then null else e.before end,
         case when e.entity = 'legal_chronology' and coalesce((e.after ->> 'privileged')::boolean, false) and not public.legal_matter_editable(p_matter) then null else e.after end,
         e.detail
  from public.legal_audit_events e
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and public.legal_matter_visible(p_matter)
    and (e.entity_id = p_matter::text
         or e.entity_id in (select x.id::text from public.legal_proceedings x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_matter_parties x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_tasks x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_members x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_chronology x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_closures x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_matter_links x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_deadlines x where x.matter_id = p_matter)
         or e.entity_id in (select c.id::text from public.legal_deadline_changes c join public.legal_deadlines x on x.id = c.deadline_id where x.matter_id = p_matter))
  order by e.at desc, e.id desc
  limit 500;
$$;

-- ---------------------------------------------------------------------------
-- Daily reminders and escalation (CAL-02)
-- ---------------------------------------------------------------------------
-- Once per deadline, date and rule: N days before (per the deadline's
-- reminder days) to the owner and the matter's legal officer; weekly once a
-- required deadline is past due and still open, to them and to every Legal
-- Manager who may see the matter. Overdue tasks are escalated the same way to
-- the assignee and the officer. Notices carry the reference and the kind of
-- date only. Each run is written to the MyLegal trail with its counts.
create or replace function public.legal_send_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer := 0; d record; t record; who uuid; v_ref text; left_days integer; due_day date;
  wk text := to_char(p_today, 'IYYY-IW');
  kinds jsonb := '{"hearing":"Hearing","filing":"Filing deadline","appeal":"Appeal deadline","court_order":"Court-imposed deadline","limitation":"Limitation date","meeting":"Meeting","other":"Deadline"}';
  per_tenant record;
begin
  for d in
    select x.*, m.ref as matter_ref, m.officer_id, m.tenant_id as t_id
    from public.legal_deadlines x join public.legal_matters m on m.id = x.matter_id
    where x.status = 'scheduled' and m.stage <> 'closed'
  loop
    due_day := (d.due_at at time zone d.timezone)::date;
    left_days := due_day - p_today;
    if left_days >= 0 and left_days = any (d.reminder_days) then
      foreach who in array array[d.owner_id, d.officer_id] loop
        v_ref := 'legal:remind:' || d.id || ':' || due_day || ':' || left_days;
        if who is not null and not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (d.t_id, who, 'approval',
                  (kinds ->> d.kind) || ' for ' || d.matter_ref || case when left_days = 0 then ' is today' else ' in ' || left_days || ' day' || case when left_days = 1 then '' else 's' end end,
                  case when d.verified_by is null then 'The date is NOT yet verified against its source. ' else '' end || 'Open MyLegal for the details.',
                  '/legal/matters/' || d.matter_id, 'legal', v_ref, d.due_at);
          n := n + 1;
        end if;
      end loop;
    elsif left_days < 0 and d.required then
      for who in
        select distinct w from (
          select d.owner_id as w union select d.officer_id
          union
          select a.profile_id from public.legal_access a join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
          where a.tenant_id = d.t_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
            and r.permissions ->> 'matters.approve' = 'all'
        ) s where w is not null
      loop
        v_ref := 'legal:overdue:' || d.id || ':' || due_day || ':' || wk;
        if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (d.t_id, who, 'approval', 'OVERDUE: ' || (kinds ->> d.kind) || ' for ' || d.matter_ref,
                  'Past due by ' || (-left_days) || ' day' || case when left_days = -1 then '' else 's' end || ' and not marked done or cancelled.',
                  '/legal/matters/' || d.matter_id, 'legal', v_ref, d.due_at);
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
        values (t.tenant_id, who, 'approval', 'Overdue task on ' || t.matter_ref, 'A task on this matter is past its due date.', '/legal/matters/' || t.matter_id, 'legal', v_ref, t.due_date);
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
