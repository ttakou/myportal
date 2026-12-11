-- MyCompliance stage 3: Production Sharing Contract compliance (CMP-PSC) and
-- reporting (CMP-RPT): executive indicators with denominators and freshness,
-- controlled exports, scheduled report notices.
--
-- PSC: contracts (versions are sources of type "psc" in the legal register),
-- commitments by article, contract year and category, with committed and
-- actual quantities / values, government approvals and evidence. A milestone
-- is "achieved" only after verification by someone other than its owner, with
-- its clause and its evidence on record (acceptance §03).
-- Restricted contracts (partner information) open only to psc.restricted.

update public.cmp_roles r set permissions = r.permissions || x.p
from (values
  ('owner',                  '{"psc.view":"all","psc.manage":"all","psc.restricted":"all"}'::jsonb),
  ('compliance_coordinator', '{"psc.view":"all","psc.manage":"all","psc.restricted":"all"}'::jsonb),
  ('legal_manager',          '{"psc.view":"all","psc.manage":"all","psc.restricted":"all"}'::jsonb),
  ('finance_reviewer',       '{"psc.view":"all"}'::jsonb),
  ('internal_auditor',       '{"psc.view":"all"}'::jsonb),
  ('department_manager',     '{"psc.view":"assigned"}'::jsonb),
  ('obligation_owner',       '{"psc.view":"assigned"}'::jsonb)
) as x(k, p)
where r.key = x.k;

-- ---------------------------------------------------------------------------
-- Contracts and commitments
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_contracts (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  ref             text not null,
  contract_type   text not null default 'psc' check (contract_type in ('psc','jv_agreement','concession','other')),
  name            text not null check (length(trim(name)) between 3 and 300),
  contract_number text,
  block           text,
  parties         text,
  operator        text,
  effective_date  date,
  expiry_date     date,
  source_id       uuid references public.cmp_sources(id),
  restricted      boolean not null default false,
  status          text not null default 'active' check (status in ('active','suspended','expired','terminated')),
  summary         text,
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, ref)
);

create table if not exists public.cmp_commitments (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  ref                text not null,
  contract_id        uuid not null references public.cmp_contracts(id) on delete cascade,
  clause_id          uuid references public.cmp_source_clauses(id),
  article            text,
  category           text not null check (category in ('work_program','cost_recovery','reporting','financial','training','local_content','environment','abandonment','other')),
  contract_year      integer not null check (contract_year between 1 and 99),
  calendar_year      integer check (calendar_year between 1990 and 2100),
  title              text not null check (length(trim(title)) between 3 and 300),
  description        text,
  department         text,
  owner_id           uuid references public.profiles(id),
  due_date           date,
  unit               text,
  committed_quantity numeric(18,3) check (committed_quantity >= 0),
  actual_quantity    numeric(18,3) check (actual_quantity >= 0),
  currency           text check (currency ~ '^[A-Z]{3}$'),
  committed_value    numeric(18,2) check (committed_value >= 0),
  actual_value       numeric(18,2) check (actual_value >= 0),
  approval_required  boolean not null default false,
  approval_ref       text,
  approved_on        date,
  obligation_id      uuid references public.cmp_obligations(id),
  status             text not null default 'planned' check (status in ('planned','in_progress','pending_verification','achieved','partially_achieved','not_achieved','waived')),
  claimed_status     text check (claimed_status in ('achieved','partially_achieved')),
  status_note        text,
  submitted_by       uuid references public.profiles(id),
  submitted_at       timestamptz,
  verified_by        uuid references public.profiles(id),
  verified_at        timestamptz,
  created_by         uuid references public.profiles(id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, ref),
  check ((committed_value is null and actual_value is null) or currency is not null),
  check (verified_by is null or verified_by <> submitted_by)
);
create index if not exists cmp_commitments_contract on public.cmp_commitments (contract_id, contract_year, category);

create or replace function public.cmp_contract_row_visible(c public.cmp_contracts)
returns boolean language sql stable security definer set search_path = public as $$
  select c.tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('psc.view') <> 'none'
    and (not c.restricted or public.cmp_level('psc.restricted') = 'all');
$$;
create or replace function public.cmp_contract_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_contract_row_visible(c) from public.cmp_contracts c where c.id = p_id), false);
$$;
create or replace function public.cmp_commitment_row_visible(m public.cmp_commitments)
returns boolean language sql stable security definer set search_path = public as $$
  select m.tenant_id = public.current_tenant_id() and public.cmp_contract_visible(m.contract_id) and (
    public.cmp_level('psc.view') = 'all'
    or m.owner_id = (select auth.uid())
    or m.department = any (public.cmp_my_departments()));
$$;
create or replace function public.cmp_commitment_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_commitment_row_visible(m) from public.cmp_commitments m where m.id = p_id), false);
$$;
-- Owners record progress and actuals; PSC managers do everything.
create or replace function public.cmp_commitment_workable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_commitments m where m.id = p_id and public.cmp_commitment_row_visible(m)
    and (public.cmp_level('psc.manage') <> 'none' or m.owner_id = (select auth.uid())));
$$;

create or replace function public.cmp_contracts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'CON');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    if new.restricted and public.cmp_level('psc.restricted') <> 'all' then raise exception 'You cannot create restricted contracts.'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Contracts are kept; mark them expired or terminated.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if new.restricted is distinct from old.restricted and public.cmp_level('psc.restricted') <> 'all' then raise exception 'Only holders of restricted-contract access change the restriction.'; end if;
  return new;
end $$;
drop trigger if exists cmp_contracts_guard on public.cmp_contracts;
create trigger cmp_contracts_guard before insert or update or delete on public.cmp_contracts for each row execute function public.cmp_contracts_guard();

create or replace function public.cmp_commitments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'PSC');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'planned'; new.claimed_status := null; new.submitted_by := null; new.submitted_at := null; new.verified_by := null; new.verified_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'planned' and public.cmp_level('psc.manage') <> 'none' then return old; end if;
    raise exception 'Commitments are kept once work has started.';
  end if;
  if new.ref <> old.ref or new.contract_id <> old.contract_id or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.claimed_status, new.submitted_by, new.submitted_at, new.verified_by, new.verified_at)
       is distinct from (old.status, old.claimed_status, old.submitted_by, old.submitted_at, old.verified_by, old.verified_at) then
      raise exception 'Move a commitment with its workflow steps.';
    end if;
    if old.status in ('achieved','partially_achieved','not_achieved','waived') then raise exception 'A verified commitment is kept as recorded.'; end if;
    if old.status = 'pending_verification' and (new.actual_quantity, new.actual_value) is distinct from (old.actual_quantity, old.actual_value) then
      raise exception 'Actuals are frozen while awaiting verification; send it back first.';
    end if;
    -- The contractual terms are set by PSC managers; an owner reports actuals and approvals only.
    if public.cmp_level('psc.manage') = 'none' and
       (new.title, new.description, new.category, new.contract_year, new.calendar_year, new.article, new.clause_id, new.department, new.owner_id, new.due_date,
        new.unit, new.committed_quantity, new.currency, new.committed_value, new.approval_required, new.obligation_id)
       is distinct from
       (old.title, old.description, old.category, old.contract_year, old.calendar_year, old.article, old.clause_id, old.department, old.owner_id, old.due_date,
        old.unit, old.committed_quantity, old.currency, old.committed_value, old.approval_required, old.obligation_id) then
      raise exception 'The commitment terms are set by PSC managers; you can report actuals and approvals.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_commitments_guard on public.cmp_commitments;
create trigger cmp_commitments_guard before insert or update or delete on public.cmp_commitments for each row execute function public.cmp_commitments_guard();

-- Commitment workflow:
--   start (planned → in progress), submit achieved / partially achieved (owner or
--   manager, with the clause and at least one evidence file), verify / send back
--   (a PSC manager other than the submitter and the owner), not achieved (manager,
--   reason), waive (manager, government approval reference required).
create or replace function public.cmp_commitment_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare m record; me uuid := (select auth.uid());
begin
  select * into m from public.cmp_commitments where id = p_id for update;
  if m.id is null or not public.cmp_commitment_workable(m.id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'start' then
    if m.status <> 'planned' then raise exception 'Already started.'; end if;
    update public.cmp_commitments set status = 'in_progress' where id = m.id;
  elsif p_step in ('submit_achieved','submit_partial') then
    if m.status not in ('planned','in_progress') then raise exception 'Not open.'; end if;
    if m.clause_id is null then raise exception 'Link the PSC clause first (traceability).'; end if;
    if not exists (select 1 from public.cmp_files f where f.container = 'commitment' and f.container_id = m.id) then raise exception 'Attach the evidence first.'; end if;
    if m.approval_required and m.approval_ref is null then raise exception 'Record the government approval reference first.'; end if;
    update public.cmp_commitments set status = 'pending_verification', claimed_status = case p_step when 'submit_achieved' then 'achieved' else 'partially_achieved' end,
           submitted_by = me, submitted_at = now(), status_note = nullif(trim(coalesce(p_note, '')), '') where id = m.id;
  elsif p_step in ('verify','send_back') then
    if public.cmp_level('psc.manage') = 'none' then raise exception 'Verifying needs PSC management rights.'; end if;
    if m.status <> 'pending_verification' then raise exception 'Nothing to verify.'; end if;
    if me in (m.submitted_by, m.owner_id) then raise exception 'You submitted or own this commitment; someone else verifies it.'; end if;
    if p_step = 'verify' then
      update public.cmp_commitments set status = m.claimed_status, verified_by = me, verified_at = now(), status_note = coalesce(nullif(trim(coalesce(p_note, '')), ''), status_note) where id = m.id;
    else
      if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Say what is missing.'; end if;
      update public.cmp_commitments set status = 'in_progress', claimed_status = null, submitted_by = null, submitted_at = null, status_note = 'Returned: ' || trim(p_note) where id = m.id;
    end if;
  elsif p_step = 'not_achieved' then
    if public.cmp_level('psc.manage') = 'none' then raise exception 'Needs PSC management rights.'; end if;
    if m.status in ('achieved','partially_achieved','not_achieved','waived') then raise exception 'Already finished.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason.'; end if;
    update public.cmp_commitments set status = 'not_achieved', status_note = trim(p_note), verified_by = me, verified_at = now() where id = m.id;
  elsif p_step = 'waive' then
    if public.cmp_level('psc.manage') = 'none' then raise exception 'Needs PSC management rights.'; end if;
    if m.status in ('achieved','partially_achieved','not_achieved','waived') then raise exception 'Already finished.'; end if;
    if m.approval_ref is null then raise exception 'A waiver needs the government approval reference.'; end if;
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the basis of the waiver.'; end if;
    update public.cmp_commitments set status = 'waived', status_note = trim(p_note), verified_by = me, verified_at = now() where id = m.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_commitments', m.id::text, m.ref, p_step || coalesce(': ' || nullif(trim(coalesce(p_note, '')), ''), ''));
end $$;

-- Files: evidence on commitments; contract documents.
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_files'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%submission%' loop
    execute format('alter table public.cmp_files drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_files add constraint cmp_files_container_check check (container in ('submission','source','permit','exception','commitment','contract'));

create or replace function public.cmp_file_visible(f public.cmp_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.cmp_is_member() and case f.container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = f.container_id and public.cmp_occurrence_visible(s.occurrence_id))
    when 'source' then public.cmp_level('sources.view') <> 'none'
    when 'permit' then public.cmp_permit_visible(f.container_id)
    when 'exception' then public.cmp_exception_visible(f.container_id)
    when 'commitment' then public.cmp_commitment_visible(f.container_id)
    when 'contract' then public.cmp_contract_visible(f.container_id)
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
    else false end;
$$;

-- ---------------------------------------------------------------------------
-- Indicators (§16): figures only, scope by the reporter's rights
-- ---------------------------------------------------------------------------
create or replace function public.cmp_kpis(p_from date, p_to date, p_department text default null, p_category text default null,
                                           p_entity text default null, p_asset text default null, p_severity text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  lvl text := public.cmp_level('reports.view');
  t uuid := public.current_tenant_id();
  today date := (now() at time zone 'Africa/Douala')::date;
  res jsonb;
begin
  if not public.cmp_is_member() or lvl = 'none' then raise exception 'Not allowed.'; end if;
  with ob as (
    select o.* from public.cmp_obligations o
    where o.tenant_id = t
      and (lvl = 'all' or public.cmp_obligation_row_visible(o))
      and (p_department is null or o.department = p_department)
      and (p_category is null or o.category = p_category)
      and (p_entity is null or o.entity = p_entity)
      and (p_asset is null or o.asset = p_asset)
      and (p_severity is null or o.severity = p_severity)
  ),
  oc as (
    select c.*, ob.department, ob.category, ob.severity
    from public.cmp_occurrences c join ob on ob.id = c.obligation_id
    where c.status <> 'cancelled' and c.original_due between p_from and p_to
  ),
  due as (select * from oc where original_due <= least(p_to, today)),
  done as (select * from due where status in ('verified','remediated')),
  openx as (select * from oc where status in ('scheduled','in_progress','submitted','rejected','non_compliant') and due_date < today),
  agg as (
    select d, count(*) filter (where true) as n_due,
           count(*) filter (where status in ('verified','remediated') and not coalesce(completed_late, false)) as n_on_time,
           count(*) filter (where status in ('verified','remediated')) as n_verified
    from (select department as d, * from due) x group by d
  ),
  agg_cat as (
    select category as k, count(*) as n_due,
           count(*) filter (where status in ('verified','remediated') and not coalesce(completed_late, false)) as n_on_time,
           count(*) filter (where status in ('verified','remediated')) as n_verified
    from due group by category
  ),
  over_dept as (select department as d, count(*) as n from openx group by department),
  pm as (
    select p.* from public.cmp_permits p
    where p.tenant_id = t and p.status in ('active','renewal_in_progress','expired')
      and (lvl = 'all' or public.cmp_permit_row_visible(p))
      and (p_department is null or p.department = p_department)
      and (p_entity is null or p.entity = p_entity)
      and (p_asset is null or p.asset = p_asset)
  ),
  ex as (
    select e.* from public.cmp_exceptions e
    where e.tenant_id = t and (lvl = 'all' or public.cmp_exception_row_visible(e))
      and (p_department is null or e.department = p_department)
      and (p_severity is null or e.severity = p_severity)
  ),
  cm as (
    select m.* from public.cmp_commitments m join public.cmp_contracts k on k.id = m.contract_id
    where m.tenant_id = t and (lvl = 'all' or public.cmp_commitment_row_visible(m))
      and (not k.restricted or public.cmp_level('psc.restricted') = 'all')
      and (p_department is null or m.department = p_department)
  )
  select jsonb_build_object(
    'scope', lvl,
    'as_of', now(),
    'freshness', (select max(updated_at) from public.cmp_occurrences where tenant_id = t),
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'due', (select count(*) from due),
    'on_time', (select count(*) from done where not coalesce(completed_late, false)),
    'verified', (select count(*) from done),
    'completed_late', (select count(*) from done where completed_late),
    'overdue', (select count(*) from openx),
    'critical_overdue', (select count(*) from openx where severity = 'critical'),
    'upcoming', (select count(*) from oc where status in ('scheduled','in_progress','submitted','rejected') and due_date >= today),
    'pending_verification', (select count(*) from oc where status = 'submitted'),
    'active_obligations', (select count(*) from ob where status = 'active'),
    'owned_obligations', (select count(*) from ob where status = 'active' and owner_id is not null),
    'evidence_complete', (select count(*) from done d where exists (select 1 from public.cmp_submissions s join public.cmp_files f on f.container = 'submission' and f.container_id = s.id where s.occurrence_id = d.id and s.status = 'approved')),
    'by_department', coalesce((select jsonb_agg(jsonb_build_object('key', a.d, 'due', a.n_due, 'on_time', a.n_on_time, 'verified', a.n_verified, 'overdue', coalesce(o.n, 0)) order by a.d) from agg a left join over_dept o on o.d = a.d), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('key', k, 'due', n_due, 'on_time', n_on_time, 'verified', n_verified) order by k) from agg_cat), '[]'::jsonb),
    'permits', jsonb_build_object(
      'current', (select count(*) from pm where status <> 'expired'),
      'expired_required', (select count(*) from pm where (status = 'expired' or expiry_date < today) and required),
      'renewal_due', (select count(*) from pm where status <> 'expired' and expiry_date >= today and renewal_due <= today),
      'expiring_90', (select count(*) from pm where status <> 'expired' and expiry_date between today and today + 90)),
    'exceptions', jsonb_build_object(
      'open', (select count(*) from ex where status not in ('closed','cancelled')),
      'critical_open', (select count(*) from ex where status not in ('closed','cancelled') and severity = 'critical'),
      'raised_in_period', (select count(*) from ex where detected_on between p_from and p_to),
      'closed_in_period', (select count(*) from ex where status = 'closed' and (closed_at at time zone 'Africa/Douala')::date between p_from and p_to),
      'penalties', coalesce((select jsonb_agg(jsonb_build_object('currency', penalty_currency, 'amount', s)) from (select penalty_currency, sum(penalty_amount) s from ex where penalty_amount is not null and detected_on between p_from and p_to group by 1) z), '[]'::jsonb)),
    'psc', jsonb_build_object(
      'commitments', (select count(*) from cm),
      'achieved', (select count(*) from cm where status in ('achieved','partially_achieved')),
      'pending_verification', (select count(*) from cm where status = 'pending_verification'),
      'at_risk', (select count(*) from cm where status in ('planned','in_progress') and due_date < today),
      'not_achieved', (select count(*) from cm where status = 'not_achieved'))
  ) into res;
  return res;
end $$;

-- ---------------------------------------------------------------------------
-- Scheduled report notices (CMP-RPT-005): a link to the filtered dashboard,
-- never figures; recipients re-checked at send time.
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_report_schedules (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null check (length(trim(name)) between 3 and 120),
  frequency    text not null check (frequency in ('weekly','monthly','quarterly')),
  filters      jsonb not null default '{}'::jsonb,
  recipients   uuid[] not null default array[]::uuid[],
  active       boolean not null default true,
  last_sent_on date,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create or replace function public.cmp_send_report_digests(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; s record; who uuid; qs text; v_ref text;
begin
  for s in select * from public.cmp_report_schedules where active loop
    if not ((s.frequency = 'weekly' and extract(isodow from p_today) = 1)
            or (s.frequency = 'monthly' and extract(day from p_today) = 1)
            or (s.frequency = 'quarterly' and extract(day from p_today) = 1 and extract(month from p_today) in (1,4,7,10))) then
      continue;
    end if;
    if s.last_sent_on = p_today then continue; end if;
    select string_agg(key || '=' || replace(value, ' ', '+'), '&') into qs from jsonb_each_text(s.filters) where value <> '';
    foreach who in array s.recipients loop
      -- Only people who still hold dashboard access receive it.
      if exists (select 1 from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
                 where a.profile_id = who and a.tenant_id = s.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
                   and r.permissions ->> 'reports.view' in ('all','assigned')) then
        v_ref := 'cmp:report:' || s.id || ':' || p_today;
        if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
          values (s.tenant_id, who, 'general', 'Compliance report: ' || s.name, 'The ' || s.frequency || ' report is ready in MyCompliance (figures shown according to your access).',
                  '/compliance/reports' || coalesce('?' || qs, ''), 'compliance', v_ref);
          n := n + 1;
        end if;
      end if;
    end loop;
    update public.cmp_report_schedules set last_sent_on = p_today where id = s.id;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_send_report_digests(date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS, audit, timestamps
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['cmp_contracts','cmp_commitments','cmp_report_schedules'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_cmp_audit on public.%I', t);
    execute format('create trigger zz_cmp_audit after insert or update or delete on public.%I for each row execute function public.cmp_audit_row()', t);
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

create policy cmp_contracts_select on public.cmp_contracts for select to authenticated using (public.cmp_contract_row_visible(cmp_contracts));
create policy cmp_contracts_write on public.cmp_contracts for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('psc.manage') <> 'none');
create policy cmp_contracts_update on public.cmp_contracts for update to authenticated
  using (public.cmp_contract_row_visible(cmp_contracts) and public.cmp_level('psc.manage') <> 'none') with check (tenant_id = public.current_tenant_id());

create policy cmp_commitments_select on public.cmp_commitments for select to authenticated using (public.cmp_commitment_row_visible(cmp_commitments));
create policy cmp_commitments_insert on public.cmp_commitments for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('psc.manage') <> 'none' and public.cmp_contract_visible(contract_id));
create policy cmp_commitments_update on public.cmp_commitments for update to authenticated
  using (public.cmp_commitment_workable(id)) with check (tenant_id = public.current_tenant_id());
create policy cmp_commitments_delete on public.cmp_commitments for delete to authenticated
  using (public.cmp_level('psc.manage') <> 'none' and public.cmp_commitment_visible(id) and status = 'planned');

create policy cmp_schedules_select on public.cmp_report_schedules for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('reports.export') <> 'none');
create policy cmp_schedules_write on public.cmp_report_schedules for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('reports.export') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('reports.export') = 'all');

-- New organisations get the PSC capabilities in their roles.
create or replace function public.cmp_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.cmp_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.cmp_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa) values
   (p_tenant, 'owner', 'MyCompliance owner', 'Full control, including the access list, settings and the audit trail.',
    '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","reports.view":"all","reports.export":"all","escalation.receive":"all","access.manage":"all","log.view":"all"}', true, false),
   (p_tenant, 'compliance_coordinator', 'Compliance coordinator', 'Approves the inventory, monitors and coordinates reviews.',
    '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","reports.view":"all","reports.export":"all"}', true, false),
   (p_tenant, 'legal_manager', 'Legal Manager', 'Validates source interpretation and applicability.',
    '{"obligations.view":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","reports.view":"all"}', true, false),
   (p_tenant, 'department_manager', 'Department manager', 'Approves ownership and monitors the departments named on the grant.',
    '{"obligations.view":"assigned","obligations.edit":"assigned","sources.view":"all","psc.view":"assigned","reports.view":"assigned"}', true, false),
   (p_tenant, 'obligation_owner', 'Obligation owner / deputy', 'Executes assigned activities and submits evidence.',
    '{"obligations.view":"assigned","sources.view":"all","psc.view":"assigned"}', true, false),
   (p_tenant, 'compliance_reviewer', 'Compliance reviewer', 'Verifies the evidence of the obligations they review; rejects with reason.',
    '{"obligations.view":"assigned","sources.view":"all","evidence.verify":"assigned"}', true, false),
   (p_tenant, 'finance_reviewer', 'Finance reviewer', 'Validates financial exposure and penalties.',
    '{"obligations.view":"all","sources.view":"all","psc.view":"all","reports.view":"all"}', true, false),
   (p_tenant, 'internal_auditor', 'Internal Auditor', 'Independent assurance: read-only, no operational ownership.',
    '{"obligations.view":"all","sources.view":"all","psc.view":"all","reports.view":"all","reports.export":"all"}', true, false),
   (p_tenant, 'executive', 'Executive sponsor', 'Aggregated indicators; critical escalations.',
    '{"reports.view":"all","escalation.receive":"all"}', true, false),
   (p_tenant, 'external_reviewer', 'External reviewer', 'Explicit, time-limited access to the obligations they review. Always requires MFA.',
    '{"obligations.view":"assigned","evidence.verify":"assigned"}', true, true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical configuration; no compliance content.', '{}', true, false)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.cmp_seed_tenant(uuid) from public, anon, authenticated;
