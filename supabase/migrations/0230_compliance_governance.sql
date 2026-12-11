-- MyCompliance stage 4b (P2):
--   CMP-COR corporate & group directives: registered once (legal register,
--           type "directive"), assigned to departments, individual and overall completion.
--   CMP-LOC local content: validated indicators (definition, eligibility, source
--           clause), targets per period (never hardcoded), approved measurements, import.
--   CMP-CHG regulatory change: applicability and impact, affected obligations
--           reviewed, implementation actions verified, closure gated.
-- Rights: directives.view/manage, lc.view/manage/validate, changes.view/manage/approve.

-- ---------------------------------------------------------------------------
-- Role defaults (one place for every system role's capabilities)
-- ---------------------------------------------------------------------------
create or replace function public.cmp_role_defaults(p_key text)
returns jsonb language sql immutable as $$
  select (case p_key
    when 'owner' then '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.manage":"all","registers.restricted":"all","directives.view":"all","directives.manage":"all","lc.view":"all","lc.manage":"all","lc.validate":"all","changes.view":"all","changes.manage":"all","changes.approve":"all","reports.view":"all","reports.export":"all","escalation.receive":"all","access.manage":"all","log.view":"all"}'
    when 'compliance_coordinator' then '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.manage":"all","registers.restricted":"all","directives.view":"all","directives.manage":"all","lc.view":"all","lc.manage":"all","lc.validate":"all","changes.view":"all","changes.manage":"all","changes.approve":"all","reports.view":"all","reports.export":"all"}'
    when 'legal_manager' then '{"obligations.view":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.restricted":"all","directives.view":"all","lc.view":"all","lc.validate":"all","changes.view":"all","changes.manage":"all","changes.approve":"all","reports.view":"all"}'
    when 'department_manager' then '{"obligations.view":"assigned","obligations.edit":"assigned","sources.view":"all","psc.view":"assigned","domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned","registers.manage":"assigned","directives.view":"assigned","directives.manage":"assigned","lc.view":"assigned","lc.manage":"assigned","changes.view":"assigned","reports.view":"assigned"}'
    when 'obligation_owner' then '{"obligations.view":"assigned","sources.view":"all","psc.view":"assigned","domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned","directives.view":"assigned","lc.view":"assigned","changes.view":"assigned"}'
    when 'compliance_reviewer' then '{"obligations.view":"assigned","sources.view":"all","evidence.verify":"assigned"}'
    when 'finance_reviewer' then '{"obligations.view":"all","sources.view":"all","psc.view":"all","domain.jv":"all","domain.finance":"all","reports.view":"all"}'
    when 'internal_auditor' then '{"obligations.view":"all","sources.view":"all","psc.view":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","directives.view":"all","lc.view":"all","changes.view":"all","reports.view":"all","reports.export":"all"}'
    when 'executive' then '{"reports.view":"all","escalation.receive":"all"}'
    when 'external_reviewer' then '{"obligations.view":"assigned","evidence.verify":"assigned"}'
    else '{}' end)::jsonb;
$$;

update public.cmp_roles r set permissions = r.permissions || (public.cmp_role_defaults(r.key) - array(select jsonb_object_keys(r.permissions)))
where r.is_system;

create or replace function public.cmp_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.cmp_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.cmp_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa)
  select p_tenant, k, n, d, public.cmp_role_defaults(k), true, m from (values
    ('owner', 'MyCompliance owner', 'Full control, including the access list, settings and the audit trail.', false),
    ('compliance_coordinator', 'Compliance coordinator', 'Approves the inventory, monitors and coordinates reviews.', false),
    ('legal_manager', 'Legal Manager', 'Validates source interpretation and applicability.', false),
    ('department_manager', 'Department manager', 'Approves ownership and monitors the departments named on the grant.', false),
    ('obligation_owner', 'Obligation owner / deputy', 'Executes assigned activities and submits evidence.', false),
    ('compliance_reviewer', 'Compliance reviewer', 'Verifies the evidence of the obligations they review; rejects with reason.', false),
    ('finance_reviewer', 'Finance reviewer', 'Validates financial exposure and penalties.', false),
    ('internal_auditor', 'Internal Auditor', 'Independent assurance: read-only, no operational ownership.', false),
    ('executive', 'Executive sponsor', 'Aggregated indicators; critical escalations.', false),
    ('external_reviewer', 'External reviewer', 'Explicit, time-limited access to the obligations they review. Always requires MFA.', true),
    ('it_admin', 'IT administrator', 'Technical configuration; no compliance content.', false)
  ) as x(k, n, d, m)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.cmp_seed_tenant(uuid) from public, anon, authenticated;

-- Scope helper: all, or assigned within the user's departments / own records.
create or replace function public.cmp_scoped(p_cap text, p_department text, p_people uuid[])
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_is_member() and (public.cmp_level(p_cap) = 'all'
    or (public.cmp_level(p_cap) = 'assigned' and ((select auth.uid()) = any (p_people) or p_department = any (public.cmp_my_departments()))));
$$;

-- ===========================================================================
-- CMP-COR: directive assignments
-- ===========================================================================
create table if not exists public.cmp_directive_assignments (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  ref           text not null,
  source_id     uuid not null references public.cmp_sources(id),
  category      text not null default 'implementation' check (category in ('implementation','group_reporting','audit_commitment','security','governance')),
  requirement   text not null check (length(trim(requirement)) between 3 and 2000),
  department    text not null,
  owner_id      uuid references public.profiles(id),
  due_date      date,
  status        text not null default 'assigned' check (status in ('assigned','in_progress','submitted','verified','not_applicable')),
  status_note   text,
  submitted_by  uuid references public.profiles(id),
  submitted_at  timestamptz,
  verified_by   uuid references public.profiles(id),
  verified_at   timestamptz,
  created_by    uuid references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, ref),
  check (verified_by is null or verified_by <> submitted_by)
);
create index if not exists cmp_directive_assignments_source on public.cmp_directive_assignments (source_id);

create or replace function public.cmp_assignment_row_visible(a public.cmp_directive_assignments)
returns boolean language sql stable security definer set search_path = public as $$
  select a.tenant_id = public.current_tenant_id() and public.cmp_scoped('directives.view', a.department, array[a.owner_id, a.created_by]);
$$;
create or replace function public.cmp_assignment_row_editable(a public.cmp_directive_assignments)
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_assignment_row_visible(a) and (public.cmp_level('directives.manage') = 'all'
    or (public.cmp_level('directives.manage') = 'assigned' and a.department = any (public.cmp_my_departments())));
$$;
create or replace function public.cmp_assignment_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_assignment_row_visible(a) from public.cmp_directive_assignments a where a.id = p_id), false);
$$;
create or replace function public.cmp_assignment_workable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_assignment_row_editable(a) or (public.cmp_assignment_row_visible(a) and a.owner_id = (select auth.uid()))
                   from public.cmp_directive_assignments a where a.id = p_id), false);
$$;

create or replace function public.cmp_assignments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if tg_op = 'INSERT' then
    select source_type into st from public.cmp_sources where id = new.source_id;
    if st is distinct from 'directive' then raise exception 'Assign requirements from a directive registered in the legal register.'; end if;
    new.ref := public.cmp_next_ref(new.tenant_id, 'DIR');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'assigned'; new.submitted_by := null; new.submitted_at := null; new.verified_by := null; new.verified_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'assigned' and public.cmp_assignment_row_editable(old) then return old; end if;
    raise exception 'Assignments are kept once work has started.';
  end if;
  if new.ref <> old.ref or new.source_id <> old.source_id or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.submitted_by, new.submitted_at, new.verified_by, new.verified_at) is distinct from (old.status, old.submitted_by, old.submitted_at, old.verified_by, old.verified_at) then
      raise exception 'Move an assignment with its workflow steps.';
    end if;
    if old.status in ('verified','not_applicable') then raise exception 'This assignment is closed.'; end if;
    if not public.cmp_assignment_row_editable(old) then raise exception 'The assignment is set by directive managers.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_assignments_guard on public.cmp_directive_assignments;
create trigger cmp_assignments_guard before insert or update or delete on public.cmp_directive_assignments for each row execute function public.cmp_assignments_guard();

create or replace function public.cmp_assignment_created() returns trigger
language plpgsql security definer set search_path = public as $$
declare s record;
begin
  if new.owner_id is not null then
    select ref, title into s from public.cmp_sources where id = new.source_id;
    insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
    values (new.tenant_id, new.owner_id, 'approval', 'Directive requirement assigned: ' || new.ref,
            left(s.ref || ' · ' || s.title || ': ' || new.requirement, 300), '/compliance/directives/' || new.source_id, 'compliance', 'cmp:dir:' || new.id, new.due_date);
  end if;
  return null;
end $$;
drop trigger if exists cmp_assignment_created on public.cmp_directive_assignments;
create trigger cmp_assignment_created after insert on public.cmp_directive_assignments for each row execute function public.cmp_assignment_created();

create or replace function public.cmp_assignment_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.cmp_directive_assignments; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into a from public.cmp_directive_assignments where id = p_id for update;
  if a.id is null or not public.cmp_assignment_workable(a.id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'start' then
    if a.status <> 'assigned' then raise exception 'Already started.'; end if;
    update public.cmp_directive_assignments set status = 'in_progress' where id = a.id;
  elsif p_step = 'submit' then
    if a.status not in ('assigned','in_progress') then raise exception 'Not open.'; end if;
    if not exists (select 1 from public.cmp_files f where f.container = 'assignment' and f.container_id = a.id) then raise exception 'Attach the implementation evidence first.'; end if;
    update public.cmp_directive_assignments set status = 'submitted', submitted_by = me, submitted_at = now(), status_note = note where id = a.id;
  elsif p_step in ('verify','return') then
    if not public.cmp_assignment_row_editable(a) then raise exception 'Verifying needs directive management rights.'; end if;
    if a.status <> 'submitted' then raise exception 'Nothing to verify.'; end if;
    if me in (a.owner_id, a.submitted_by) then raise exception 'You own or submitted this assignment; someone else verifies it.'; end if;
    if p_step = 'verify' then
      update public.cmp_directive_assignments set status = 'verified', verified_by = me, verified_at = now(), status_note = coalesce(note, status_note) where id = a.id;
    else
      if note is null then raise exception 'Say what is missing.'; end if;
      update public.cmp_directive_assignments set status = 'in_progress', submitted_by = null, submitted_at = null, status_note = 'Returned: ' || note where id = a.id;
    end if;
  elsif p_step = 'not_applicable' then
    if not public.cmp_assignment_row_editable(a) then raise exception 'Needs directive management rights.'; end if;
    if a.status in ('verified','not_applicable') then raise exception 'Already closed.'; end if;
    if note is null then raise exception 'Justify why it does not apply.'; end if;
    update public.cmp_directive_assignments set status = 'not_applicable', status_note = note, verified_by = case when me = a.submitted_by then null else me end, verified_at = now() where id = a.id;
  elsif p_step = 'reopen' then
    if not public.cmp_assignment_row_editable(a) then raise exception 'Needs directive management rights.'; end if;
    if a.status <> 'not_applicable' then raise exception 'Only a not-applicable assignment is reopened.'; end if;
    if note is null then raise exception 'Give the reason.'; end if;
    update public.cmp_directive_assignments set status = 'assigned', verified_by = null, verified_at = null, status_note = 'Reopened: ' || note where id = a.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_directive_assignments', a.id::text, a.ref, p_step || coalesce(': ' || note, ''));
end $$;

-- ===========================================================================
-- CMP-LOC: local content indicators, targets, measurements
-- ===========================================================================
create table if not exists public.cmp_lc_indicators (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  ref           text not null,
  code          text not null check (code ~ '^[A-Za-z0-9._-]{2,30}$'),
  name          text not null check (length(trim(name)) between 3 and 200),
  category      text not null check (category in ('employment','procurement','training','knowledge_transfer','succession','other')),
  unit          text not null,
  direction     text not null default 'at_least' check (direction in ('at_least','at_most')),
  definition    text not null check (length(trim(definition)) >= 10),
  eligibility   text,
  data_source   text,
  clause_id     uuid references public.cmp_source_clauses(id),
  department    text not null,
  owner_id      uuid references public.profiles(id),
  status        text not null default 'draft' check (status in ('draft','validated','retired')),
  validated_by  uuid references public.profiles(id),
  validated_at  timestamptz,
  created_by    uuid references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, ref),
  unique (tenant_id, code)
);
create table if not exists public.cmp_lc_targets (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  indicator_id  uuid not null references public.cmp_lc_indicators(id) on delete cascade,
  period_label  text not null check (length(trim(period_label)) between 2 and 40),
  period_start  date,
  period_end    date,
  target        numeric(18,4) not null,
  note          text,
  created_by    uuid references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (indicator_id, period_label),
  check (period_end is null or period_start is null or period_end >= period_start)
);
create table if not exists public.cmp_lc_measurements (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  indicator_id  uuid not null references public.cmp_lc_indicators(id) on delete cascade,
  period_label  text not null check (length(trim(period_label)) between 2 and 40),
  actual        numeric(18,4) not null,
  numerator     numeric(18,4),
  denominator   numeric(18,4) check (denominator is null or denominator > 0),
  source_ref    text,
  imported      boolean not null default false,
  status        text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  submitted_by  uuid references public.profiles(id) default auth.uid(),
  submitted_at  timestamptz not null default now(),
  reviewed_by   uuid references public.profiles(id),
  reviewed_at   timestamptz,
  review_note   text,
  updated_at    timestamptz not null default now(),
  check (reviewed_by is null or status = 'submitted' or reviewed_by <> submitted_by)
);
create unique index if not exists cmp_lc_measurements_one on public.cmp_lc_measurements (indicator_id, period_label) where status <> 'rejected';

create or replace function public.cmp_lc_row_visible(i public.cmp_lc_indicators)
returns boolean language sql stable security definer set search_path = public as $$
  select i.tenant_id = public.current_tenant_id() and public.cmp_scoped('lc.view', i.department, array[i.owner_id, i.created_by]);
$$;
create or replace function public.cmp_lc_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_lc_row_visible(i) from public.cmp_lc_indicators i where i.id = p_id), false);
$$;
create or replace function public.cmp_lc_manageable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_lc_row_visible(i) and (public.cmp_level('lc.manage') = 'all'
                   or (public.cmp_level('lc.manage') = 'assigned' and i.department = any (public.cmp_my_departments())))
                   from public.cmp_lc_indicators i where i.id = p_id), false);
$$;
-- Who may report a measurement: managers and the indicator owner.
create or replace function public.cmp_lc_reporter(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_lc_manageable(p_id) or exists (select 1 from public.cmp_lc_indicators i where i.id = p_id and i.owner_id = (select auth.uid()) and public.cmp_lc_row_visible(i));
$$;

create or replace function public.cmp_lc_indicators_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'LCI');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'draft'; new.validated_by := null; new.validated_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Indicators are kept; retire them instead.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.validated_by, new.validated_at) is distinct from (old.status, old.validated_by, old.validated_at) then raise exception 'Validate or retire with the workflow steps.'; end if;
    if old.status = 'retired' then raise exception 'A retired indicator is kept as it is.'; end if;
    -- A change to what is measured sends the indicator back for validation.
    if old.status = 'validated' and (new.code, new.unit, new.direction, new.definition, new.eligibility, new.data_source, new.clause_id, new.category)
       is distinct from (old.code, old.unit, old.direction, old.definition, old.eligibility, old.data_source, old.clause_id, old.category) then
      new.status := 'draft'; new.validated_by := null; new.validated_at := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_lc_indicators_guard on public.cmp_lc_indicators;
create trigger cmp_lc_indicators_guard before insert or update or delete on public.cmp_lc_indicators for each row execute function public.cmp_lc_indicators_guard();

create or replace function public.cmp_lc_indicator_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare i public.cmp_lc_indicators; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into i from public.cmp_lc_indicators where id = p_id for update;
  if i.id is null or not public.cmp_lc_row_visible(i) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'validate' then
    if public.cmp_level('lc.validate') = 'none' then raise exception 'Validating needs local content validation rights.'; end if;
    if i.status <> 'draft' then raise exception 'Only a draft is validated.'; end if;
    if me = i.created_by then raise exception 'You defined this indicator; someone else validates it.'; end if;
    update public.cmp_lc_indicators set status = 'validated', validated_by = me, validated_at = now() where id = i.id;
  elsif p_step = 'retire' then
    if not public.cmp_lc_manageable(i.id) and public.cmp_level('lc.validate') = 'none' then raise exception 'Not allowed.'; end if;
    if i.status = 'retired' then raise exception 'Already retired.'; end if;
    if note is null then raise exception 'Give the reason.'; end if;
    update public.cmp_lc_indicators set status = 'retired' where id = i.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_lc_indicators', i.id::text, i.ref, p_step || coalesce(': ' || note, ''));
end $$;

create or replace function public.cmp_lc_targets_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare ind uuid := coalesce(new.indicator_id, old.indicator_id); per text := coalesce(old.period_label, new.period_label);
begin
  if exists (select 1 from public.cmp_lc_measurements m where m.indicator_id = ind and m.period_label = per and m.status = 'approved') then
    raise exception 'An approved measurement exists for this period; its target is kept as it was.';
  end if;
  if tg_op = 'INSERT' then new.created_by := coalesce((select auth.uid()), new.created_by); end if;
  if tg_op = 'UPDATE' and (new.indicator_id <> old.indicator_id or new.period_label <> old.period_label) then raise exception 'Not allowed.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cmp_lc_targets_guard on public.cmp_lc_targets;
create trigger cmp_lc_targets_guard before insert or update or delete on public.cmp_lc_targets for each row execute function public.cmp_lc_targets_guard();

create or replace function public.cmp_lc_measurements_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if tg_op = 'INSERT' then
    select status into st from public.cmp_lc_indicators where id = new.indicator_id;
    if st is distinct from 'validated' then raise exception 'Measure only validated indicators.'; end if;
    new.submitted_by := coalesce((select auth.uid()), new.submitted_by); new.submitted_at := now();
    new.status := 'submitted'; new.reviewed_by := null; new.reviewed_at := null; new.review_note := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'submitted' and (old.submitted_by = (select auth.uid()) or public.cmp_lc_manageable(old.indicator_id)) then return old; end if;
    raise exception 'Reviewed measurements are kept.';
  end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then raise exception 'Measurements are reviewed with the workflow steps; record a new one instead of editing.'; end if;
  return new;
end $$;
drop trigger if exists cmp_lc_measurements_guard on public.cmp_lc_measurements;
create trigger cmp_lc_measurements_guard before insert or update or delete on public.cmp_lc_measurements for each row execute function public.cmp_lc_measurements_guard();

create or replace function public.cmp_lc_review(p_id uuid, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare m public.cmp_lc_measurements; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), ''); r text;
begin
  select * into m from public.cmp_lc_measurements where id = p_id for update;
  if m.id is null or not public.cmp_lc_visible(m.indicator_id) then raise exception 'Not allowed.'; end if;
  if public.cmp_level('lc.validate') = 'none' then raise exception 'Approving needs local content validation rights.'; end if;
  if m.status <> 'submitted' then raise exception 'Already reviewed.'; end if;
  if me = m.submitted_by then raise exception 'You reported this figure; someone else approves it.'; end if;
  if not p_approve and note is null then raise exception 'Say why it is rejected.'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_lc_measurements set status = case when p_approve then 'approved' else 'rejected' end, reviewed_by = me, reviewed_at = now(), review_note = note where id = m.id;
  perform set_config('cmp.transition', 'off', true);
  select ref into r from public.cmp_lc_indicators where id = m.indicator_id;
  perform public.cmp_log('workflow', 'cmp_lc_measurements', m.id::text, r, case when p_approve then 'approve ' else 'reject ' end || m.period_label || coalesce(': ' || note, ''));
end $$;

-- ===========================================================================
-- CMP-CHG: regulatory change
-- ===========================================================================
create table if not exists public.cmp_reg_changes (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  ref                text not null,
  title              text not null check (length(trim(title)) between 3 and 300),
  change_source      text,
  source_id          uuid references public.cmp_sources(id),
  previous_source_id uuid references public.cmp_sources(id),
  published_on       date,
  effective_date     date,
  transition_end     date,
  summary            text,
  applicability      text not null default 'pending' check (applicability in ('pending','applicable','not_applicable')),
  impact             text check (impact in ('low','medium','high','critical')),
  gap                text,
  department         text not null,
  owner_id           uuid references public.profiles(id),
  approver_id        uuid references public.profiles(id),
  status             text not null default 'assessing' check (status in ('assessing','implementing','closed','not_applicable')),
  closed_by          uuid references public.profiles(id),
  closed_at          timestamptz,
  closure_note       text,
  created_by         uuid references public.profiles(id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, ref),
  check (transition_end is null or effective_date is null or transition_end >= effective_date)
);
create table if not exists public.cmp_change_impacts (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  change_id       uuid not null references public.cmp_reg_changes(id) on delete cascade,
  obligation_id   uuid not null references public.cmp_obligations(id),
  version_at_link integer not null default 1,
  review          text not null default 'pending' check (review in ('pending','updated','no_change','retired')),
  note            text,
  reviewed_by     uuid references public.profiles(id),
  reviewed_at     timestamptz,
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (change_id, obligation_id)
);
create table if not exists public.cmp_change_actions (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  change_id    uuid not null references public.cmp_reg_changes(id) on delete cascade,
  title        text not null check (length(trim(title)) between 3 and 300),
  owner_id     uuid references public.profiles(id),
  due_date     date,
  status       text not null default 'open' check (status in ('open','done','verified','cancelled')),
  done_note    text,
  done_at      timestamptz,
  verified_by  uuid references public.profiles(id),
  verified_at  timestamptz,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (verified_by is null or verified_by is distinct from owner_id)
);

create or replace function public.cmp_change_row_visible(c public.cmp_reg_changes)
returns boolean language sql stable security definer set search_path = public as $$
  select c.tenant_id = public.current_tenant_id() and (
    public.cmp_scoped('changes.view', c.department, array[c.owner_id, c.approver_id, c.created_by])
    or (public.cmp_is_member() and exists (select 1 from public.cmp_change_actions a where a.change_id = c.id and a.owner_id = (select auth.uid()))));
$$;
create or replace function public.cmp_change_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_change_row_visible(c) from public.cmp_reg_changes c where c.id = p_id), false);
$$;
create or replace function public.cmp_change_manageable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_change_row_visible(c) and (public.cmp_level('changes.manage') = 'all'
                   or (public.cmp_level('changes.manage') = 'assigned' and c.department = any (public.cmp_my_departments()))
                   or c.owner_id = (select auth.uid()))
                   from public.cmp_reg_changes c where c.id = p_id), false);
$$;

create or replace function public.cmp_changes_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'CHG');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'assessing'; new.closed_by := null; new.closed_at := null; new.closure_note := null;
    if new.approver_id is not null and (public.cmp_level('changes.approve') = 'none' or public.cmp_level_of(new.approver_id, 'changes.approve') = 'none') then
      raise exception 'The approver must hold change approval rights, and only approvers name one.';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Changes are kept.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.closed_by, new.closed_at, new.closure_note) is distinct from (old.status, old.closed_by, old.closed_at, old.closure_note) then
      raise exception 'Move a change with its workflow steps.';
    end if;
    if old.status in ('closed','not_applicable') then raise exception 'A closed change is kept as it is.'; end if;
    if new.approver_id is distinct from old.approver_id and public.cmp_level('changes.approve') = 'none' then raise exception 'Only approvers name the approver.'; end if;
  end if;
  if new.approver_id is not null and new.approver_id is distinct from old.approver_id and public.cmp_level_of(new.approver_id, 'changes.approve') = 'none' then
    raise exception 'The approver must hold change approval rights in MyCompliance.';
  end if;
  return new;
end $$;
drop trigger if exists cmp_changes_guard on public.cmp_reg_changes;
create trigger cmp_changes_guard before insert or update or delete on public.cmp_reg_changes for each row execute function public.cmp_changes_guard();

create or replace function public.cmp_change_children_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text; ob public.cmp_obligations;
begin
  select status into st from public.cmp_reg_changes where id = coalesce(new.change_id, old.change_id);
  if st in ('closed','not_applicable') then raise exception 'The change is closed.'; end if;
  if tg_table_name = 'cmp_change_impacts' then
    if tg_op = 'INSERT' then
      select * into ob from public.cmp_obligations where id = new.obligation_id;
      new.version_at_link := ob.version; new.review := 'pending'; new.reviewed_by := null; new.reviewed_at := null;
      new.created_by := coalesce((select auth.uid()), new.created_by);
    elsif tg_op = 'DELETE' then
      if old.review <> 'pending' then raise exception 'A reviewed impact is kept.'; end if;
    elsif coalesce(current_setting('cmp.transition', true), '') <> 'on' then
      raise exception 'Record the review with its step.';
    end if;
  else
    if tg_op = 'INSERT' then
      new.status := 'open'; new.done_at := null; new.verified_by := null; new.verified_at := null;
      new.created_by := coalesce((select auth.uid()), new.created_by);
    elsif tg_op = 'DELETE' then
      raise exception 'Actions are kept; cancel them instead.';
    elsif coalesce(current_setting('cmp.transition', true), '') <> 'on' then
      if (new.status, new.done_at, new.done_note, new.verified_by, new.verified_at) is distinct from (old.status, old.done_at, old.done_note, old.verified_by, old.verified_at) then
        raise exception 'Move an action with its workflow steps.';
      end if;
      if old.status in ('verified','cancelled') then raise exception 'This action is closed.'; end if;
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cmp_change_impacts_guard on public.cmp_change_impacts;
create trigger cmp_change_impacts_guard before insert or update or delete on public.cmp_change_impacts for each row execute function public.cmp_change_children_guard();
drop trigger if exists cmp_change_actions_guard on public.cmp_change_actions;
create trigger cmp_change_actions_guard before insert or update or delete on public.cmp_change_actions for each row execute function public.cmp_change_children_guard();

create or replace function public.cmp_change_action_created() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if new.owner_id is not null then
    select ref, title into c from public.cmp_reg_changes where id = new.change_id;
    insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
    values (new.tenant_id, new.owner_id, 'approval', 'Regulatory change action: ' || left(new.title, 120), c.ref || ' · ' || left(c.title, 200),
            '/compliance/changes/' || new.change_id, 'compliance', 'cmp:chga:' || new.id, new.due_date);
  end if;
  return null;
end $$;
drop trigger if exists cmp_change_action_created on public.cmp_change_actions;
create trigger cmp_change_action_created after insert on public.cmp_change_actions for each row execute function public.cmp_change_action_created();

-- Review of an affected obligation: "updated" only once the obligation has a newer
-- approved version (or is retired); "no change" needs the reason.
create or replace function public.cmp_change_impact_review(p_id uuid, p_review text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare i public.cmp_change_impacts; ob public.cmp_obligations; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into i from public.cmp_change_impacts where id = p_id for update;
  if i.id is null or not public.cmp_change_manageable(i.change_id) then raise exception 'Not allowed.'; end if;
  select * into ob from public.cmp_obligations where id = i.obligation_id;
  if p_review = 'updated' then
    if not (ob.version > i.version_at_link and ob.status in ('active','pending_validation')) then raise exception 'Update the obligation first: it is still at version % (linked at %).', ob.version, i.version_at_link; end if;
    if ob.status <> 'active' then raise exception 'The new obligation version is not yet validated.'; end if;
  elsif p_review = 'retired' then
    if ob.status <> 'retired' then raise exception 'Retire the obligation first.'; end if;
  elsif p_review = 'no_change' then
    if v_note is null then raise exception 'Say why no change is needed.'; end if;
  elsif p_review = 'pending' then
    null;
  else
    raise exception 'Unknown review.';
  end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_change_impacts set review = p_review, note = v_note,
         reviewed_by = case when p_review = 'pending' then null else (select auth.uid()) end,
         reviewed_at = case when p_review = 'pending' then null else now() end where id = i.id;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_change_impacts', i.id::text, ob.ref, p_review || coalesce(': ' || v_note, ''));
end $$;

create or replace function public.cmp_change_action_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.cmp_change_actions; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into a from public.cmp_change_actions where id = p_id for update;
  if a.id is null or not public.cmp_change_visible(a.change_id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'done' then
    if a.status <> 'open' then raise exception 'Not open.'; end if;
    if me is distinct from a.owner_id and not public.cmp_change_manageable(a.change_id) then raise exception 'Only the owner reports it done.'; end if;
    if note is null then raise exception 'Say what was done.'; end if;
    update public.cmp_change_actions set status = 'done', done_note = note, done_at = now() where id = a.id;
  elsif p_step in ('verify','reopen') then
    if not public.cmp_change_manageable(a.change_id) then raise exception 'Needs change management rights.'; end if;
    if a.status <> 'done' then raise exception 'Nothing to verify.'; end if;
    if me = a.owner_id then raise exception 'You own this action; someone else verifies it.'; end if;
    if p_step = 'verify' then
      update public.cmp_change_actions set status = 'verified', verified_by = me, verified_at = now() where id = a.id;
    else
      if note is null then raise exception 'Say what is missing.'; end if;
      update public.cmp_change_actions set status = 'open', done_note = 'Reopened: ' || note, done_at = null where id = a.id;
    end if;
  elsif p_step = 'cancel' then
    if not public.cmp_change_manageable(a.change_id) then raise exception 'Needs change management rights.'; end if;
    if a.status in ('verified','cancelled') then raise exception 'Already closed.'; end if;
    if note is null then raise exception 'Give the reason.'; end if;
    update public.cmp_change_actions set status = 'cancelled', done_note = note where id = a.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_change_actions', a.id::text, null, p_step || coalesce(': ' || note, ''));
end $$;

-- Change workflow: applicable (impact and gap recorded) -> implementing;
-- not applicable (approver, reason); close (approver: impacts reviewed, actions verified).
create or replace function public.cmp_change_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare c public.cmp_reg_changes; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), ''); n integer;
begin
  select * into c from public.cmp_reg_changes where id = p_id for update;
  if c.id is null or not public.cmp_change_row_visible(c) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'applicable' then
    if not public.cmp_change_manageable(c.id) then raise exception 'Needs change management rights.'; end if;
    if c.status <> 'assessing' then raise exception 'Already assessed.'; end if;
    if c.impact is null or c.gap is null then raise exception 'Record the impact rating and the gap first.'; end if;
    update public.cmp_reg_changes set applicability = 'applicable', status = 'implementing' where id = c.id;
  elsif p_step in ('not_applicable','close') then
    if public.cmp_level('changes.approve') = 'none' then raise exception 'Needs change approval rights.'; end if;
    if c.approver_id is not null and c.approver_id <> me then raise exception 'The named approver decides this change.'; end if;
    if me = c.created_by and c.approver_id is null then raise exception 'You registered this change; another approver decides it.'; end if;
    if note is null then raise exception 'Record the basis of the decision.'; end if;
    if p_step = 'not_applicable' then
      if c.status <> 'assessing' then raise exception 'Only a change under assessment is declared not applicable.'; end if;
      update public.cmp_reg_changes set applicability = 'not_applicable', status = 'not_applicable', closed_by = me, closed_at = now(), closure_note = note where id = c.id;
    else
      if c.status <> 'implementing' then raise exception 'Only a change being implemented is closed.'; end if;
      select count(*) into n from public.cmp_change_impacts where change_id = c.id and review = 'pending';
      if n > 0 then raise exception '% affected obligation(s) still to review.', n; end if;
      select count(*) into n from public.cmp_change_actions where change_id = c.id and status not in ('verified','cancelled');
      if n > 0 then raise exception '% action(s) not yet verified.', n; end if;
      update public.cmp_reg_changes set status = 'closed', closed_by = me, closed_at = now(), closure_note = note where id = c.id;
    end if;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_reg_changes', c.id::text, c.ref, p_step || coalesce(': ' || note, ''));
end $$;

-- ===========================================================================
-- Files
-- ===========================================================================
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_files'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%submission%' loop
    execute format('alter table public.cmp_files drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_files add constraint cmp_files_container_check check (container in ('submission','source','permit','exception','commitment','contract','register','assignment','lc_indicator','change'));

create or replace function public.cmp_file_visible(f public.cmp_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.cmp_is_member() and case f.container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = f.container_id and public.cmp_occurrence_visible(s.occurrence_id))
    when 'source' then public.cmp_level('sources.view') <> 'none'
    when 'permit' then public.cmp_permit_visible(f.container_id)
    when 'exception' then public.cmp_exception_visible(f.container_id)
    when 'commitment' then public.cmp_commitment_visible(f.container_id)
    when 'contract' then public.cmp_contract_visible(f.container_id)
    when 'register' then public.cmp_register_visible(f.container_id)
    when 'assignment' then public.cmp_assignment_visible(f.container_id)
    when 'lc_indicator' then public.cmp_lc_visible(f.container_id)
    when 'change' then public.cmp_change_visible(f.container_id)
    else false end;
$$;

create or replace function public.cmp_file_can_add(p_container text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_is_member() and case p_container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = p_id and s.status = 'pending' and public.cmp_occurrence_actor(s.occurrence_id))
    when 'source' then public.cmp_level('sources.manage') <> 'none'
    when 'permit' then public.cmp_permit_editable(p_id)
    when 'exception' then public.cmp_exception_editable(p_id) or exists (select 1 from public.cmp_actions a where a.exception_id = p_id and a.owner_id = (select auth.uid()))
    when 'commitment' then public.cmp_commitment_workable(p_id) and exists (select 1 from public.cmp_commitments m where m.id = p_id and m.status in ('planned','in_progress'))
    when 'contract' then public.cmp_level('psc.manage') <> 'none' and public.cmp_contract_visible(p_id)
    when 'register' then public.cmp_register_workable(p_id) and exists (select 1 from public.cmp_register_items r where r.id = p_id and r.status = 'open')
    when 'assignment' then public.cmp_assignment_workable(p_id) and exists (select 1 from public.cmp_directive_assignments a where a.id = p_id and a.status in ('assigned','in_progress'))
    when 'lc_indicator' then public.cmp_lc_reporter(p_id)
    when 'change' then (public.cmp_change_manageable(p_id) or exists (select 1 from public.cmp_change_actions a where a.change_id = p_id and a.owner_id = (select auth.uid()) and a.status = 'open'))
                       and exists (select 1 from public.cmp_reg_changes c where c.id = p_id and c.status in ('assessing','implementing'))
    else false end;
$$;

-- ===========================================================================
-- Daily reminders: assignments and change actions coming due / overdue (weekly),
-- changes whose effective date approaches while not closed.
-- ===========================================================================
create or replace function public.cmp_governance_cycle(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; days integer; v_ref text; who uuid;
begin
  for r in
    select a.id, a.tenant_id, a.ref, a.requirement as title, a.owner_id, a.due_date, a.source_id, s.reminder_days, '/compliance/directives/' || a.source_id as url
    from public.cmp_directive_assignments a join public.cmp_settings s on s.tenant_id = a.tenant_id
    where a.status in ('assigned','in_progress') and a.due_date is not null and a.owner_id is not null
    union all
    select x.id, x.tenant_id, c.ref, x.title, x.owner_id, x.due_date, c.id, s.reminder_days, '/compliance/changes/' || c.id
    from public.cmp_change_actions x join public.cmp_reg_changes c on c.id = x.change_id join public.cmp_settings s on s.tenant_id = x.tenant_id
    where x.status = 'open' and x.due_date is not null and x.owner_id is not null
  loop
    days := r.due_date - p_today;
    if (days >= 0 and days = any (r.reminder_days)) or (days < 0 and (-days) % 7 = 1) then
      v_ref := 'cmp:gov:' || r.id || ':' || r.due_date || ':' || days;
      if not exists (select 1 from public.notifications where ref = v_ref and profile_id = r.owner_id) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (r.tenant_id, r.owner_id, 'approval',
                case when days < 0 then 'OVERDUE: ' else '' end || r.ref || case when days < 0 then ' was due ' || to_char(r.due_date, 'DD Mon YYYY') else ' due in ' || days || ' day' || case when days = 1 then '' else 's' end end,
                left(r.title, 200), r.url, 'compliance', v_ref, r.due_date);
        n := n + 1;
      end if;
    end if;
  end loop;
  for r in
    select c.*, s.reminder_days from public.cmp_reg_changes c join public.cmp_settings s on s.tenant_id = c.tenant_id
    where c.status in ('assessing','implementing') and c.effective_date is not null
  loop
    days := r.effective_date - p_today;
    if days in (90, 30, 7, 1) then
      for who in select x from unnest(array[r.owner_id, r.approver_id]) x where x is not null loop
        v_ref := 'cmp:chg:' || r.id || ':' || r.effective_date || ':' || days;
        if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (r.tenant_id, who, 'approval', r.ref || ' takes effect in ' || days || ' day' || case when days = 1 then '' else 's' end || ' and is not closed',
                  left(r.title, 200), '/compliance/changes/' || r.id, 'compliance', v_ref, r.effective_date);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_governance_cycle(date) from public, anon, authenticated;

-- ===========================================================================
-- RLS, audit, timestamps
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array['cmp_directive_assignments','cmp_lc_indicators','cmp_lc_targets','cmp_lc_measurements','cmp_reg_changes','cmp_change_impacts','cmp_change_actions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_cmp_audit on public.%I', t);
    execute format('create trigger zz_cmp_audit after insert or update or delete on public.%I for each row execute function public.cmp_audit_row()', t);
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

create policy cmp_assignments_select on public.cmp_directive_assignments for select to authenticated using (public.cmp_assignment_row_visible(cmp_directive_assignments));
create policy cmp_assignments_insert on public.cmp_directive_assignments for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('sources.view') <> 'none'
              and (public.cmp_level('directives.manage') = 'all' or (public.cmp_level('directives.manage') = 'assigned' and department = any (public.cmp_my_departments()))));
create policy cmp_assignments_update on public.cmp_directive_assignments for update to authenticated using (public.cmp_assignment_workable(id)) with check (tenant_id = public.current_tenant_id());
create policy cmp_assignments_delete on public.cmp_directive_assignments for delete to authenticated using (public.cmp_assignment_row_editable(cmp_directive_assignments));

create policy cmp_lc_select on public.cmp_lc_indicators for select to authenticated using (public.cmp_lc_row_visible(cmp_lc_indicators));
create policy cmp_lc_insert on public.cmp_lc_indicators for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and (public.cmp_level('lc.manage') = 'all' or (public.cmp_level('lc.manage') = 'assigned' and department = any (public.cmp_my_departments()))));
create policy cmp_lc_update on public.cmp_lc_indicators for update to authenticated using (public.cmp_lc_manageable(id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_lct_select on public.cmp_lc_targets for select to authenticated using (public.cmp_lc_visible(indicator_id));
create policy cmp_lct_write on public.cmp_lc_targets for all to authenticated using (public.cmp_lc_manageable(indicator_id)) with check (tenant_id = public.current_tenant_id() and public.cmp_lc_manageable(indicator_id));

create policy cmp_lcm_select on public.cmp_lc_measurements for select to authenticated using (public.cmp_lc_visible(indicator_id));
create policy cmp_lcm_insert on public.cmp_lc_measurements for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.cmp_lc_reporter(indicator_id));
create policy cmp_lcm_delete on public.cmp_lc_measurements for delete to authenticated using (public.cmp_lc_reporter(indicator_id));

create policy cmp_chg_select on public.cmp_reg_changes for select to authenticated using (public.cmp_change_row_visible(cmp_reg_changes));
create policy cmp_chg_insert on public.cmp_reg_changes for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and (public.cmp_level('changes.manage') = 'all' or (public.cmp_level('changes.manage') = 'assigned' and department = any (public.cmp_my_departments()))));
create policy cmp_chg_update on public.cmp_reg_changes for update to authenticated using (public.cmp_change_manageable(id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_chi_select on public.cmp_change_impacts for select to authenticated using (public.cmp_change_visible(change_id));
create policy cmp_chi_insert on public.cmp_change_impacts for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_change_manageable(change_id) and public.cmp_obligation_visible(obligation_id));
create policy cmp_chi_delete on public.cmp_change_impacts for delete to authenticated using (public.cmp_change_manageable(change_id));

create policy cmp_cha_select on public.cmp_change_actions for select to authenticated using (public.cmp_change_visible(change_id));
create policy cmp_cha_insert on public.cmp_change_actions for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.cmp_change_manageable(change_id));
create policy cmp_cha_update on public.cmp_change_actions for update to authenticated using (public.cmp_change_manageable(change_id)) with check (tenant_id = public.current_tenant_id());

-- People who may be named approver of a change.
create or replace function public.cmp_change_approvers()
returns table (profile_id uuid, name text) language sql stable security definer set search_path = public as $$
  select m.profile_id, m.name from public.cmp_list_members() m where public.cmp_level_of(m.profile_id, 'changes.approve') <> 'none' order by 2;
$$;
