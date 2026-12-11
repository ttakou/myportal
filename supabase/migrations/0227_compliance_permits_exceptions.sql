-- MyCompliance stage 2: licenses & permits with renewals (CMP-LIC),
-- non-compliance & corrective actions (CMP-NCR), due-date changes (BR-03).
--
--   BR-03 a due date moves only through a justified request approved by
--         someone else with approval rights; the original date never changes;
--   BR-05 late completion and the breach stay recorded after remediation;
--   BR-08 expiry of a required permit creates an exception;
--   BR-10 financial exposure is kept apart from actual penalties.

alter table public.cmp_settings add column if not exists auto_exception_after_days integer not null default 7 check (auto_exception_after_days between 0 and 365);
alter table public.cmp_settings add column if not exists auto_exception_severities text[] not null default array['high','critical'];

-- ---------------------------------------------------------------------------
-- Licenses, permits and authorizations
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_permits (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  title             text not null check (length(trim(title)) between 3 and 300),
  permit_type       text not null default 'permit' check (permit_type in ('license','permit','authorization','certificate','registration','approval','other')),
  authority         text,
  permit_number     text,
  entity            text,
  asset             text,
  department        text not null,
  owner_id          uuid references public.profiles(id),
  deputy_id         uuid references public.profiles(id),
  required          boolean not null default true,
  issue_date        date,
  expiry_date       date,
  renewal_lead_days integer not null default 90 check (renewal_lead_days between 0 and 730),
  renewal_due       date generated always as (expiry_date - renewal_lead_days) stored,
  fees_amount       numeric(18,2) check (fees_amount >= 0),
  fees_currency     text check (fees_currency ~ '^[A-Z]{3}$'),
  conditions        text,
  status            text not null default 'active' check (status in ('active','renewal_in_progress','expired','superseded','surrendered')),
  status_reason     text,
  renewed_from_id   uuid references public.cmp_permits(id),
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  check (fees_amount is null or fees_currency is not null),
  check (expiry_date is null or issue_date is null or expiry_date >= issue_date)
);
create index if not exists cmp_permits_expiry on public.cmp_permits (tenant_id, expiry_date) where status in ('active','renewal_in_progress');

create table if not exists public.cmp_permit_renewals (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  permit_id        uuid not null references public.cmp_permits(id) on delete cascade,
  opened_on        date not null default current_date,
  opened_by        uuid references public.profiles(id),
  status           text not null default 'open' check (status in ('open','applied','granted','refused','cancelled')),
  application_date date,
  application_ref  text,
  new_permit_id    uuid references public.cmp_permits(id),
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- One renewal in progress per permit (UAT-009: exactly one renewal task).
create unique index if not exists cmp_permit_renewals_one_open on public.cmp_permit_renewals (permit_id) where status in ('open','applied');

alter table public.cmp_obligations add column if not exists permit_id uuid references public.cmp_permits(id);

create or replace function public.cmp_permit_row_visible(p public.cmp_permits)
returns boolean language sql stable security definer set search_path = public as $$
  select p.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    public.cmp_level('obligations.view') = 'all'
    or (public.cmp_level('obligations.view') = 'assigned'
        and ((select auth.uid()) in (p.owner_id, p.deputy_id, p.created_by) or p.department = any (public.cmp_my_departments()))));
$$;
create or replace function public.cmp_permit_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_permit_row_visible(p) from public.cmp_permits p where p.id = p_id), false);
$$;
create or replace function public.cmp_permit_editable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_permits p where p.id = p_id and public.cmp_permit_row_visible(p)
    and (public.cmp_level('obligations.edit') = 'all' or public.cmp_level('obligations.approve') = 'all'
         or (public.cmp_level('obligations.edit') = 'assigned' and (p.department = any (public.cmp_my_departments()) or p.created_by = (select auth.uid())))
         or (select auth.uid()) in (p.owner_id, p.deputy_id)));
$$;

create or replace function public.cmp_permits_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'PRM');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'active'; new.status_reason := null;
    if new.renewed_from_id is not null then
      -- A renewal granted: the previous permit is kept as history.
      perform set_config('cmp.transition', 'on', true);
      update public.cmp_permits set status = 'superseded', status_reason = 'Renewed' where id = new.renewed_from_id and tenant_id = new.tenant_id;
      perform set_config('cmp.transition', 'off', true);
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Permits are kept; surrender them instead.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by or new.renewed_from_id is distinct from old.renewed_from_id then raise exception 'Not allowed.'; end if;
  if new.status <> old.status and coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    raise exception 'The status of a permit follows its renewal and expiry.';
  end if;
  if old.status in ('superseded','surrendered') and coalesce(current_setting('cmp.transition', true), '') <> 'on' then raise exception 'This permit is history.'; end if;
  return new;
end $$;
drop trigger if exists cmp_permits_guard on public.cmp_permits;
create trigger cmp_permits_guard before insert or update or delete on public.cmp_permits for each row execute function public.cmp_permits_guard();

-- After the new permit is stored, close its renewal.
create or replace function public.cmp_permit_renewed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.renewed_from_id is not null then
    update public.cmp_permit_renewals set status = 'granted', new_permit_id = new.id
    where permit_id = new.renewed_from_id and status in ('open','applied');
    if not found then
      insert into public.cmp_permit_renewals (tenant_id, permit_id, opened_by, status, new_permit_id, note)
      values (new.tenant_id, new.renewed_from_id, (select auth.uid()), 'granted', new.id, 'Renewal recorded directly');
    end if;
  end if;
  return null;
end $$;
drop trigger if exists cmp_permit_renewed on public.cmp_permits;
create trigger cmp_permit_renewed after insert on public.cmp_permits for each row execute function public.cmp_permit_renewed();

-- Renewal steps by the permit's owner or editors; a refusal or cancellation needs a reason.
create or replace function public.cmp_renewal_step(p_renewal uuid, p_step text, p_date date, p_ref text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  select * into r from public.cmp_permit_renewals where id = p_renewal for update;
  if r.id is null or not public.cmp_permit_editable(r.permit_id) then raise exception 'Not allowed.'; end if;
  if p_step = 'open' then
    raise exception 'Unknown step.';
  elsif p_step = 'applied' then
    if r.status <> 'open' then raise exception 'Only an open renewal is marked applied.'; end if;
    if p_date is null then raise exception 'Give the application date.'; end if;
    update public.cmp_permit_renewals set status = 'applied', application_date = p_date, application_ref = nullif(trim(coalesce(p_ref, '')), ''), note = coalesce(nullif(trim(coalesce(p_note, '')), ''), note) where id = r.id;
  elsif p_step in ('refused','cancelled') then
    if r.status not in ('open','applied') then raise exception 'This renewal is finished.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason.'; end if;
    update public.cmp_permit_renewals set status = p_step, note = trim(p_note) where id = r.id;
    perform set_config('cmp.transition', 'on', true);
    update public.cmp_permits set status = 'active' where id = r.permit_id and status = 'renewal_in_progress';
    perform set_config('cmp.transition', 'off', true);
  else
    raise exception 'Unknown step.';
  end if;
end $$;

create or replace function public.cmp_start_renewal(p_permit uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare p record; rid uuid;
begin
  select * into p from public.cmp_permits where id = p_permit;
  if p.id is null or not public.cmp_permit_editable(p.id) then raise exception 'Not allowed.'; end if;
  if p.status not in ('active','renewal_in_progress','expired') then raise exception 'This permit is history.'; end if;
  insert into public.cmp_permit_renewals (tenant_id, permit_id, opened_by) values (p.tenant_id, p.id, (select auth.uid())) returning id into rid;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_permits set status = 'renewal_in_progress' where id = p.id and status = 'active';
  perform set_config('cmp.transition', 'off', true);
  return rid;
exception when unique_violation then
  raise exception 'A renewal is already in progress.';
end $$;

create or replace function public.cmp_surrender_permit(p_permit uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.cmp_level('obligations.approve') = 'none' or not public.cmp_permit_visible(p_permit) then raise exception 'Surrendering needs approval rights.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason.'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_permits set status = 'surrendered', status_reason = trim(p_reason) where id = p_permit and status in ('active','renewal_in_progress','expired');
  update public.cmp_permit_renewals set status = 'cancelled', note = 'Permit surrendered' where permit_id = p_permit and status in ('open','applied');
  perform set_config('cmp.transition', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- Non-compliance (exceptions) and corrective actions
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_exceptions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  title             text not null check (length(trim(title)) between 3 and 300),
  description       text,
  source            text not null default 'manual' check (source in ('manual','overdue','permit_expiry','verification')),
  occurrence_id     uuid references public.cmp_occurrences(id),
  obligation_id     uuid references public.cmp_obligations(id),
  permit_id         uuid references public.cmp_permits(id),
  department        text,
  detected_on       date not null default current_date,
  severity          text not null default 'medium' check (severity in ('low','medium','high','critical')),
  root_cause        text,
  actual_impact     text,
  potential_impact  text,
  containment       text,
  exposure_amount   numeric(18,2) check (exposure_amount >= 0),
  exposure_currency text check (exposure_currency ~ '^[A-Z]{3}$'),
  penalty_amount    numeric(18,2) check (penalty_amount >= 0),
  penalty_currency  text check (penalty_currency ~ '^[A-Z]{3}$'),
  owner_id          uuid references public.profiles(id),
  due_date          date,
  status            text not null default 'open' check (status in ('open','remediation','pending_closure','closed','cancelled')),
  grc_ref           text,
  legal_ref         text,
  legal_referred_at timestamptz,
  escalated_at      timestamptz,
  closure_note      text,
  closed_by         uuid references public.profiles(id),
  closed_at         timestamptz,
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  check (exposure_amount is null or exposure_currency is not null),
  check (penalty_amount is null or penalty_currency is not null)
);
create unique index if not exists cmp_exceptions_one_overdue on public.cmp_exceptions (occurrence_id) where source = 'overdue';
create unique index if not exists cmp_exceptions_one_expiry on public.cmp_exceptions (permit_id) where source = 'permit_expiry';

create table if not exists public.cmp_actions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  exception_id      uuid not null references public.cmp_exceptions(id) on delete cascade,
  title             text not null check (length(trim(title)) between 3 and 300),
  detail            text,
  owner_id          uuid not null references public.profiles(id),
  due_date          date not null,
  status            text not null default 'open' check (status in ('open','done','verified','cancelled')),
  completion_note   text,
  completed_by      uuid references public.profiles(id),
  completed_at      timestamptz,
  verified_by       uuid references public.profiles(id),
  verified_at       timestamptz,
  verification_note text,
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (verified_by is null or verified_by <> completed_by)
);
create index if not exists cmp_actions_exception on public.cmp_actions (exception_id);
create index if not exists cmp_actions_owner on public.cmp_actions (owner_id, status);

create or replace function public.cmp_exception_row_visible(e public.cmp_exceptions)
returns boolean language sql stable security definer set search_path = public as $$
  select e.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    public.cmp_level('obligations.view') = 'all'
    or (select auth.uid()) in (e.owner_id, e.created_by)
    or (e.obligation_id is not null and public.cmp_obligation_visible(e.obligation_id))
    or (e.permit_id is not null and public.cmp_permit_visible(e.permit_id))
    or (public.cmp_level('obligations.view') = 'assigned' and e.department = any (public.cmp_my_departments()))
    or exists (select 1 from public.cmp_actions a where a.exception_id = e.id and a.owner_id = (select auth.uid())));
$$;
create or replace function public.cmp_exception_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_exception_row_visible(e) from public.cmp_exceptions e where e.id = p_id), false);
$$;
create or replace function public.cmp_exception_editable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_exceptions e where e.id = p_id and public.cmp_exception_row_visible(e)
    and (e.owner_id = (select auth.uid()) or public.cmp_level('obligations.approve') <> 'none'
         or public.cmp_level('obligations.edit') = 'all'
         or (public.cmp_level('obligations.edit') = 'assigned' and e.department = any (public.cmp_my_departments()))));
$$;

create or replace function public.cmp_exceptions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record; o record; pd text; po uuid;
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'NC');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'open'; new.closed_by := null; new.closed_at := null; new.closure_note := null;
    if new.occurrence_id is not null then
      select * into c from public.cmp_occurrences where id = new.occurrence_id;
      new.obligation_id := c.obligation_id;
    end if;
    if new.obligation_id is not null then
      select * into o from public.cmp_obligations where id = new.obligation_id;
      new.department := coalesce(new.department, o.department);
      new.owner_id := coalesce(new.owner_id, o.owner_id);
    end if;
    if new.permit_id is not null then
      select department, owner_id into pd, po from public.cmp_permits where id = new.permit_id;
      new.department := coalesce(new.department, pd);
      new.owner_id := coalesce(new.owner_id, po);
    end if;
    if new.severity = 'critical' then new.escalated_at := now(); end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'A non-compliance record is kept; cancel it with a reason instead.'; end if;
  if new.ref <> old.ref or new.source <> old.source or new.occurrence_id is distinct from old.occurrence_id or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.closed_by, new.closed_at) is distinct from (old.status, old.closed_by, old.closed_at) then
      raise exception 'Move a non-compliance through its workflow steps.';
    end if;
    if old.status in ('closed','cancelled') then raise exception 'A closed record is kept as it is.'; end if;
  end if;
  if new.legal_ref is distinct from old.legal_ref and new.legal_ref is not null and old.legal_referred_at is null then new.legal_referred_at := now(); end if;
  return new;
end $$;
drop trigger if exists cmp_exceptions_guard on public.cmp_exceptions;
create trigger cmp_exceptions_guard before insert or update or delete on public.cmp_exceptions for each row execute function public.cmp_exceptions_guard();

-- On a new non-compliance: the activity is flagged; critical ones are escalated.
create or replace function public.cmp_exception_created() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid;
begin
  if new.occurrence_id is not null then
    perform set_config('cmp.transition', 'on', true);
    update public.cmp_occurrences set status = 'non_compliant' where id = new.occurrence_id and status in ('scheduled','in_progress','rejected','submitted');
    perform set_config('cmp.transition', 'off', true);
  end if;
  for who in
    select new.owner_id where new.owner_id is not null
    union
    select a.profile_id from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where a.tenant_id = new.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
      and (r.permissions ->> 'obligations.approve' = 'all' or (new.severity = 'critical' and r.permissions ->> 'escalation.receive' = 'all'))
  loop
    insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
    values (new.tenant_id, who, 'approval',
            case when new.severity = 'critical' then 'CRITICAL non-compliance ' else 'Non-compliance ' end || new.ref || ': ' || left(new.title, 120),
            'Open MyCompliance for the remediation plan.', '/compliance/exceptions/' || new.id, 'compliance', 'cmp:nc:' || new.id);
  end loop;
  return null;
end $$;
drop trigger if exists cmp_exception_created on public.cmp_exceptions;
create trigger cmp_exception_created after insert on public.cmp_exceptions for each row execute function public.cmp_exception_created();

-- Exception workflow: open → remediation → pending closure → closed (verified
-- by someone with approval rights other than its owner); cancel with reason.
create or replace function public.cmp_exception_step(p_exception uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare e record; me uuid := (select auth.uid()); open_actions integer;
begin
  select * into e from public.cmp_exceptions where id = p_exception for update;
  if e.id is null or not public.cmp_exception_editable(e.id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'start' then
    if e.status <> 'open' then raise exception 'Already under remediation.'; end if;
    update public.cmp_exceptions set status = 'remediation' where id = e.id;
  elsif p_step = 'request_closure' then
    if e.status not in ('open','remediation') then raise exception 'Not open.'; end if;
    select count(*) into open_actions from public.cmp_actions where exception_id = e.id and status not in ('verified','cancelled');
    if open_actions > 0 then raise exception 'Every corrective action must be verified (or cancelled) first.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Summarise how it was remediated.'; end if;
    update public.cmp_exceptions set status = 'pending_closure', closure_note = trim(p_note) where id = e.id;
  elsif p_step = 'close' then
    if public.cmp_level('obligations.approve') = 'none' then raise exception 'Closing needs approval rights.'; end if;
    if e.status <> 'pending_closure' then raise exception 'Request closure first.'; end if;
    if e.owner_id = me then raise exception 'You own this non-compliance; someone else verifies its closure.'; end if;
    update public.cmp_exceptions set status = 'closed', closed_by = me, closed_at = now(),
           closure_note = coalesce(closure_note, '') || case when length(trim(coalesce(p_note, ''))) > 0 then E'\nVerified: ' || trim(p_note) else '' end
     where id = e.id;
    -- BR-05: the activity becomes "remediated"; its late / breach history stays.
    update public.cmp_occurrences set status = 'remediated' where id = e.occurrence_id and status = 'non_compliant';
  elsif p_step = 'reopen' then
    if e.status <> 'pending_closure' then raise exception 'Nothing to send back.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason.'; end if;
    update public.cmp_exceptions set status = 'remediation', closure_note = 'Returned: ' || trim(p_note) where id = e.id;
  elsif p_step = 'cancel' then
    if public.cmp_level('obligations.approve') = 'none' then raise exception 'Cancelling needs approval rights.'; end if;
    if e.status in ('closed','cancelled') then raise exception 'Already finished.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason (recorded).'; end if;
    update public.cmp_exceptions set status = 'cancelled', closure_note = 'Cancelled: ' || trim(p_note), closed_by = me, closed_at = now() where id = e.id;
    update public.cmp_occurrences set status = case when exists (select 1 from public.cmp_submissions s where s.occurrence_id = cmp_occurrences.id and s.status = 'pending') then 'submitted' else 'in_progress' end
    where id = e.occurrence_id and status = 'non_compliant';
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_exceptions', e.id::text, e.ref, p_step || coalesce(': ' || nullif(trim(coalesce(p_note, '')), ''), ''));
end $$;

create or replace function public.cmp_actions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'open'; new.completed_by := null; new.completed_at := null; new.verified_by := null; new.verified_at := null;
    if exists (select 1 from public.cmp_exceptions where id = new.exception_id and status in ('closed','cancelled')) then raise exception 'This non-compliance is closed.'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Corrective actions are kept; cancel them instead.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on'
     and (new.status, new.completed_by, new.completed_at, new.verified_by, new.verified_at) is distinct from (old.status, old.completed_by, old.completed_at, old.verified_by, old.verified_at) then
    raise exception 'Move a corrective action with its steps.';
  end if;
  if old.status in ('verified','cancelled') and coalesce(current_setting('cmp.transition', true), '') <> 'on' then raise exception 'This action is finished.'; end if;
  return new;
end $$;
drop trigger if exists cmp_actions_guard on public.cmp_actions;
create trigger cmp_actions_guard before insert or update or delete on public.cmp_actions for each row execute function public.cmp_actions_guard();

-- Action steps: done (its owner or the exception's editors, with a note);
-- verified (approval or verification rights, not the person who completed it);
-- reopen / cancel (the exception's editors, with a reason).
create or replace function public.cmp_action_step(p_action uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a record; me uuid := (select auth.uid());
begin
  select * into a from public.cmp_actions where id = p_action for update;
  if a.id is null or not public.cmp_exception_visible(a.exception_id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'done' then
    if not (a.owner_id = me or public.cmp_exception_editable(a.exception_id)) then raise exception 'Not allowed.'; end if;
    if a.status <> 'open' then raise exception 'Not open.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Say what was done.'; end if;
    update public.cmp_actions set status = 'done', completion_note = trim(p_note), completed_by = me, completed_at = now() where id = a.id;
  elsif p_step = 'verify' then
    if public.cmp_level('obligations.approve') = 'none' and public.cmp_level('evidence.verify') <> 'all' then raise exception 'Verifying needs approval or verification rights.'; end if;
    if a.status <> 'done' then raise exception 'The action is not done yet.'; end if;
    if a.completed_by = me then raise exception 'You completed this action; someone else verifies it.'; end if;
    update public.cmp_actions set status = 'verified', verified_by = me, verified_at = now(), verification_note = nullif(trim(coalesce(p_note, '')), '') where id = a.id;
  elsif p_step = 'reopen' then
    if not public.cmp_exception_editable(a.exception_id) then raise exception 'Not allowed.'; end if;
    if a.status <> 'done' then raise exception 'Only a done action is sent back.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason.'; end if;
    update public.cmp_actions set status = 'open', verification_note = 'Returned: ' || trim(p_note), completed_by = null, completed_at = null where id = a.id;
  elsif p_step = 'cancel' then
    if not public.cmp_exception_editable(a.exception_id) then raise exception 'Not allowed.'; end if;
    if a.status in ('verified','cancelled') then raise exception 'Already finished.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason.'; end if;
    update public.cmp_actions set status = 'cancelled', verification_note = 'Cancelled: ' || trim(p_note) where id = a.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- Due-date changes (BR-03)
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_due_changes (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  occurrence_id uuid not null references public.cmp_occurrences(id) on delete cascade,
  from_date     date not null,
  to_date       date not null,
  reason        text not null check (length(trim(reason)) > 0),
  requested_by  uuid not null references public.profiles(id) default auth.uid(),
  requested_at  timestamptz not null default now(),
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by    uuid references public.profiles(id),
  decided_at    timestamptz,
  decision_note text,
  check (decided_by is null or decided_by <> requested_by)
);
create unique index if not exists cmp_due_changes_one_pending on public.cmp_due_changes (occurrence_id) where status = 'pending';

create or replace function public.cmp_due_changes_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if tg_op = 'INSERT' then
    select * into c from public.cmp_occurrences where id = new.occurrence_id;
    if not public.cmp_occurrence_actor(new.occurrence_id) then raise exception 'Only the owner, the deputy or a coordinator asks for a new date.'; end if;
    if c.status not in ('scheduled','in_progress','rejected','non_compliant') then raise exception 'This activity is finished.'; end if;
    if new.to_date = c.due_date then raise exception 'That is already the due date.'; end if;
    new.from_date := c.due_date; new.requested_by := coalesce((select auth.uid()), new.requested_by); new.requested_at := now();
    new.status := 'pending'; new.decided_by := null; new.decided_at := null; new.decision_note := null;
    return new;
  end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  raise exception 'A due-date request is decided through its approval step and otherwise kept.';
end $$;
drop trigger if exists cmp_due_changes_guard on public.cmp_due_changes;
create trigger cmp_due_changes_guard before insert or update or delete on public.cmp_due_changes for each row execute function public.cmp_due_changes_guard();

create or replace function public.cmp_decide_due_change(p_change uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare d record; me uuid := (select auth.uid());
begin
  select * into d from public.cmp_due_changes where id = p_change for update;
  if d.id is null or not public.cmp_occurrence_visible(d.occurrence_id) or public.cmp_level('obligations.approve') = 'none' then raise exception 'Deciding needs approval rights.'; end if;
  if d.status <> 'pending' then raise exception 'Already decided.'; end if;
  if d.requested_by = me then raise exception 'You asked for this change; someone else approves it.'; end if;
  if not p_approve and length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason for refusing.'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_due_changes set status = case when p_approve then 'approved' else 'rejected' end, decided_by = me, decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = d.id;
  if p_approve then
    -- The ORIGINAL deadline stays as it is; lateness is still measured against it.
    update public.cmp_occurrences set due_date = d.to_date where id = d.occurrence_id;
  end if;
  perform set_config('cmp.transition', 'off', true);
end $$;

-- An activity flagged non-compliant can still receive its (late) evidence.
create or replace function public.cmp_submissions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if tg_op = 'INSERT' then
    select * into c from public.cmp_occurrences where id = new.occurrence_id for update;
    if not public.cmp_occurrence_actor(new.occurrence_id) then raise exception 'Only the owner, the deputy or a coordinator submits for this activity.'; end if;
    if c.status not in ('scheduled','in_progress','rejected','non_compliant') then raise exception 'This activity is not open for submission.'; end if;
    if exists (select 1 from public.cmp_submissions where occurrence_id = new.occurrence_id and status = 'pending') then raise exception 'A submission is already awaiting verification.'; end if;
    new.submitted_by := coalesce((select auth.uid()), new.submitted_by);
    new.submitted_at := now(); new.status := 'pending'; new.decided_by := null; new.decided_at := null; new.decision_reason := null;
    if c.status <> 'non_compliant' then
      perform set_config('cmp.transition', 'on', true);
      update public.cmp_occurrences set status = 'submitted' where id = new.occurrence_id;
      perform set_config('cmp.transition', 'off', true);
    end if;
    return new;
  end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  raise exception 'Submissions are decided through verification and are otherwise kept as submitted.';
end $$;

-- ---------------------------------------------------------------------------
-- Files on permits and non-compliance records
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_files'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%submission%' loop
    execute format('alter table public.cmp_files drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_files add constraint cmp_files_container_check check (container in ('submission','source','permit','exception'));

create or replace function public.cmp_file_visible(f public.cmp_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.cmp_is_member() and case f.container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = f.container_id and public.cmp_occurrence_visible(s.occurrence_id))
    when 'source' then public.cmp_level('sources.view') <> 'none'
    when 'permit' then public.cmp_permit_visible(f.container_id)
    when 'exception' then public.cmp_exception_visible(f.container_id)
    else false end;
$$;

create or replace function public.cmp_file_can_add(p_container text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_is_member() and case p_container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = p_id and s.status = 'pending' and public.cmp_occurrence_actor(s.occurrence_id))
    when 'source' then public.cmp_level('sources.manage') <> 'none'
    when 'permit' then public.cmp_permit_editable(p_id)
    when 'exception' then public.cmp_exception_editable(p_id) or exists (select 1 from public.cmp_actions a where a.exception_id = p_id and a.owner_id = (select auth.uid()))
    else false end;
$$;

-- ---------------------------------------------------------------------------
-- Daily: renewals, permit reminders and expiry, overdue exceptions
-- ---------------------------------------------------------------------------
create or replace function public.cmp_permit_cycle(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; p record; who uuid; days integer; v_ref text; rid uuid;
begin
  for p in
    select x.*, s.reminder_days from public.cmp_permits x join public.cmp_settings s on s.tenant_id = x.tenant_id
    where x.status in ('active','renewal_in_progress') and x.expiry_date is not null
  loop
    -- Expiry (BR-08): the permit is marked expired; a required one becomes a non-compliance.
    if p.expiry_date < p_today then
      perform set_config('cmp.transition', 'on', true);
      update public.cmp_permits set status = 'expired', status_reason = 'Expired on ' || to_char(p.expiry_date, 'DD Mon YYYY') where id = p.id;
      perform set_config('cmp.transition', 'off', true);
      if p.required then
        insert into public.cmp_exceptions (tenant_id, title, description, source, permit_id, department, owner_id, detected_on, severity)
        values (p.tenant_id, 'Required permit expired: ' || p.title, coalesce(p.permit_number, '') || ' issued by ' || coalesce(p.authority, '—') || ' expired on ' || to_char(p.expiry_date, 'DD Mon YYYY') || '.',
                'permit_expiry', p.id, p.department, p.owner_id, p_today, 'high')
        on conflict (permit_id) where source = 'permit_expiry' do nothing;
      end if;
      n := n + 1;
      continue;
    end if;
    -- Renewal threshold (CMP-LIC-002): exactly one renewal is opened.
    rid := null;
    if p.renewal_due <= p_today and not exists (select 1 from public.cmp_permit_renewals r where r.permit_id = p.id and r.status <> 'cancelled') then
      insert into public.cmp_permit_renewals (tenant_id, permit_id, opened_on, note) values (p.tenant_id, p.id, p_today, 'Opened automatically at the renewal threshold')
      on conflict do nothing returning id into rid;
      if rid is not null then
        perform set_config('cmp.transition', 'on', true);
        update public.cmp_permits set status = 'renewal_in_progress' where id = p.id and status = 'active';
        perform set_config('cmp.transition', 'off', true);
        for who in select x from unnest(array[p.owner_id, p.deputy_id]) x where x is not null loop
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (p.tenant_id, who, 'approval', 'Start the renewal of ' || p.ref || ': ' || left(p.title, 100), 'It expires on ' || to_char(p.expiry_date, 'DD Mon YYYY') || '.', '/compliance/permits/' || p.id, 'compliance', 'cmp:renew:' || rid, p.expiry_date);
        end loop;
        n := n + 1;
      end if;
    end if;
    -- Reminders before expiry.
    days := p.expiry_date - p_today;
    if days = any (p.reminder_days) then
      for who in select x from unnest(array[p.owner_id, p.deputy_id]) x where x is not null loop
        v_ref := 'cmp:permit:' || p.id || ':' || p.expiry_date || ':' || days;
        if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (p.tenant_id, who, 'approval', p.ref || ' expires in ' || days || ' day' || case when days = 1 then '' else 's' end, left(p.title, 150), '/compliance/permits/' || p.id, 'compliance', v_ref, p.expiry_date);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_permit_cycle(date) from public, anon, authenticated;

-- Overdue activities of the configured severities become non-compliances (once each).
create or replace function public.cmp_auto_exceptions(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; c record; added integer;
begin
  for c in
    select x.id, x.period_label, x.due_date, o.id as obligation_id, o.ref, o.title, o.severity, o.department, o.owner_id, o.tenant_id, o.exposure_amount, o.exposure_currency
    from public.cmp_occurrences x
    join public.cmp_obligations o on o.id = x.obligation_id
    join public.cmp_settings s on s.tenant_id = o.tenant_id
    where x.status in ('scheduled','in_progress','rejected') and o.status = 'active'
      and x.due_date < p_today - s.auto_exception_after_days
      and o.severity = any (s.auto_exception_severities)
  loop
    insert into public.cmp_exceptions (tenant_id, title, description, source, occurrence_id, obligation_id, department, owner_id, detected_on, severity, exposure_amount, exposure_currency)
    values (c.tenant_id, 'Missed: ' || c.ref || ' · ' || c.period_label, c.title || ' was due on ' || to_char(c.due_date, 'DD Mon YYYY') || ' and is still open.',
            'overdue', c.id, c.obligation_id, c.department, c.owner_id, p_today, c.severity, c.exposure_amount, c.exposure_currency)
    on conflict (occurrence_id) where source = 'overdue' do nothing;
    get diagnostics added = row_count;
    n := n + added;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_auto_exceptions(date) from public, anon, authenticated;

-- Corrective actions overdue: their owner and the exception owner, weekly.
create or replace function public.cmp_action_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; a record; who uuid; v_ref text; wk text := to_char(p_today, 'IYYY-IW');
begin
  for a in
    select x.*, e.ref, e.owner_id as e_owner from public.cmp_actions x join public.cmp_exceptions e on e.id = x.exception_id
    where x.status = 'open' and x.due_date < p_today and e.status in ('open','remediation')
  loop
    for who in select y from unnest(array[a.owner_id, a.e_owner]) y where y is not null loop
      v_ref := 'cmp:action:' || a.id || ':' || wk;
      if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (a.tenant_id, who, 'approval', 'Overdue corrective action on ' || a.ref, left(a.title, 150), '/compliance/exceptions/' || a.exception_id, 'compliance', v_ref, a.due_date);
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_action_reminders(date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS, audit, timestamps
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['cmp_permits','cmp_permit_renewals','cmp_exceptions','cmp_actions','cmp_due_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_cmp_audit on public.%I', t);
    execute format('create trigger zz_cmp_audit after insert or update or delete on public.%I for each row execute function public.cmp_audit_row()', t);
  end loop;
  foreach t in array array['cmp_permits','cmp_permit_renewals','cmp_exceptions','cmp_actions'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

create policy cmp_permits_select on public.cmp_permits for select to authenticated using (public.cmp_permit_row_visible(cmp_permits));
create policy cmp_permits_insert on public.cmp_permits for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_is_member()
              and (public.cmp_level('obligations.edit') = 'all' or public.cmp_level('obligations.approve') = 'all'
                   or (public.cmp_level('obligations.edit') = 'assigned' and department = any (public.cmp_my_departments()))
                   or (renewed_from_id is not null and public.cmp_permit_editable(renewed_from_id))));
create policy cmp_permits_update on public.cmp_permits for update to authenticated
  using (public.cmp_permit_editable(id)) with check (tenant_id = public.current_tenant_id());
create policy cmp_renewals_select on public.cmp_permit_renewals for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_permit_visible(permit_id));

create policy cmp_exceptions_select on public.cmp_exceptions for select to authenticated using (public.cmp_exception_row_visible(cmp_exceptions));
create policy cmp_exceptions_insert on public.cmp_exceptions for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_is_member()
              and (public.cmp_level('obligations.edit') <> 'none' or public.cmp_level('obligations.approve') <> 'none'
                   or (occurrence_id is not null and public.cmp_occurrence_actor(occurrence_id))
                   or (permit_id is not null and public.cmp_permit_editable(permit_id))));
create policy cmp_exceptions_update on public.cmp_exceptions for update to authenticated
  using (public.cmp_exception_editable(id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_actions_select on public.cmp_actions for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_exception_visible(exception_id));
create policy cmp_actions_insert on public.cmp_actions for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_exception_editable(exception_id));
create policy cmp_actions_update on public.cmp_actions for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_exception_editable(exception_id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_due_changes_select on public.cmp_due_changes for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_occurrence_visible(occurrence_id));
create policy cmp_due_changes_insert on public.cmp_due_changes for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and requested_by = (select auth.uid()) and public.cmp_occurrence_actor(occurrence_id));
