-- MyGRC (Enterprise Risk & Audit Management) — foundation.
--
-- MyGRC has its OWN access list. No portal role (super admin, system admin,
-- HR, tenant admin) gives access to anything here: a person must hold an
-- active grant in grc_access, and what they may do comes from that grant's
-- MyGRC role and department scope. Every table is locked by row-level
-- security to that list, so a direct API call by anyone else returns nothing.
--
-- Every change to every MyGRC table, and every view, export, grant, refusal
-- and workflow step, is written to grc_audit_events: append-only (updates
-- and deletes are refused for everyone) and readable by MyGRC owners only.

-- ---------------------------------------------------------------------------
-- Roles and the access list
-- ---------------------------------------------------------------------------

create table if not exists public.grc_roles (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  key         text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name        text not null,
  description text,
  -- capability -> level: "all" | "scoped" (granted departments) | "own" (own records) | "none"
  permissions jsonb not null default '{}'::jsonb,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, key)
);

create table if not exists public.grc_access (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  role_key    text not null,
  -- null = every department; otherwise the departments a "scoped" level covers
  departments text[],
  valid_until timestamptz,
  note        text,
  granted_by  uuid references public.profiles(id) on delete set null,
  granted_at  timestamptz not null default now(),
  revoked_by  uuid references public.profiles(id) on delete set null,
  revoked_at  timestamptz,
  foreign key (tenant_id, role_key) references public.grc_roles (tenant_id, key) on update cascade
);
create unique index if not exists grc_access_one_active on public.grc_access (tenant_id, profile_id, role_key) where revoked_at is null;
create index if not exists grc_access_profile on public.grc_access (profile_id) where revoked_at is null;

-- ---------------------------------------------------------------------------
-- Audit trail (append-only)
-- ---------------------------------------------------------------------------

create table if not exists public.grc_audit_events (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  tenant_id  uuid,
  actor_id   uuid,
  event      text not null,
  entity     text not null,
  entity_id  text,
  ref        text,
  before     jsonb,
  after      jsonb,
  detail     text
);
create index if not exists grc_audit_tenant_at on public.grc_audit_events (tenant_id, at desc);
create index if not exists grc_audit_entity on public.grc_audit_events (entity, entity_id, at desc);
create index if not exists grc_audit_actor on public.grc_audit_events (actor_id, at desc);

create or replace function public.grc_audit_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'The MyGRC audit trail cannot be changed or deleted.';
end $$;

drop trigger if exists grc_audit_no_update on public.grc_audit_events;
create trigger grc_audit_no_update before update or delete on public.grc_audit_events
  for each row execute function public.grc_audit_append_only();
drop trigger if exists grc_audit_no_truncate on public.grc_audit_events;
create trigger grc_audit_no_truncate before truncate on public.grc_audit_events
  for each statement execute function public.grc_audit_append_only();

-- ---------------------------------------------------------------------------
-- Who am I in MyGRC?
-- ---------------------------------------------------------------------------

-- Active grants of the signed-in user in their organisation.
create or replace function public.grc_my_grants()
returns table (role_key text, departments text[], permissions jsonb)
language sql stable security definer set search_path = public as $$
  select a.role_key, a.departments, r.permissions
  from public.grc_access a
  join public.grc_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
  where a.profile_id = (select auth.uid())
    and a.tenant_id = public.current_tenant_id()
    and a.revoked_at is null
    and (a.valid_until is null or a.valid_until > now());
$$;

create or replace function public.grc_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.grc_my_grants());
$$;

-- Highest level the user holds for a capability: all > scoped > own > none.
create or replace function public.grc_level(cap text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select l from (
       select g.permissions ->> cap as l from public.grc_my_grants() g
     ) x
     where l in ('all', 'scoped', 'own')
     order by case l when 'all' then 1 when 'scoped' then 2 else 3 end
     limit 1),
    'none');
$$;

-- Is a department inside one of the user's grants that give "scoped" for cap?
create or replace function public.grc_in_scope(cap text, dept text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.grc_my_grants() g
    where g.permissions ->> cap in ('scoped', 'all')
      and (g.departments is null or dept = any (g.departments))
  );
$$;

-- May the user act on a record of this department, owned by this person?
create or replace function public.grc_can(cap text, dept text, owner uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.grc_level(cap)
    when 'all' then true
    when 'scoped' then public.grc_in_scope(cap, dept) or owner = (select auth.uid())
    when 'own' then owner = (select auth.uid())
    else false
  end;
$$;

-- Everything the app needs to know about the signed-in user, in one call.
create or replace function public.grc_my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'member', exists (select 1 from public.grc_my_grants()),
    'roles', coalesce((select jsonb_agg(distinct role_key) from public.grc_my_grants()), '[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('role', role_key, 'departments', departments, 'permissions', permissions)) from public.grc_my_grants()), '[]'::jsonb)
  );
$$;

-- An explicit trail entry (a view, an export, a workflow step, a refusal).
-- Members may write; anyone signed in may record their own refused attempt.
create or replace function public.grc_log(p_event text, p_entity text, p_entity_id text default null, p_ref text default null, p_detail text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if p_event <> 'access_denied' and not public.grc_is_member() then
    raise exception 'Not allowed.';
  end if;
  insert into public.grc_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, detail)
  values (public.current_tenant_id(), (select auth.uid()), left(p_event, 40), left(p_entity, 60), left(p_entity_id, 80), left(p_ref, 40), left(p_detail, 2000));
end $$;

-- Row-change trail for every MyGRC table: who, when, and what changed.
create or replace function public.grc_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  newj jsonb; oldj jsonb; b jsonb; a jsonb; tid uuid; rid text; rref text;
begin
  if tg_op <> 'DELETE' then newj := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then oldj := to_jsonb(old); end if;
  begin tid := (coalesce(newj, oldj) ->> 'tenant_id')::uuid; exception when others then tid := null; end;
  rid := coalesce(newj, oldj) ->> 'id';
  rref := coalesce(newj, oldj) ->> 'ref';
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(key, oldj -> key), jsonb_object_agg(key, newj -> key)
      into b, a
    from jsonb_object_keys(newj) as k(key)
    where (oldj -> key) is distinct from (newj -> key) and key <> 'updated_at';
    if a is null then return new; end if;
  elsif tg_op = 'INSERT' then a := newj;
  else b := oldj;
  end if;
  insert into public.grc_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, before, after)
  values (tid, (select auth.uid()), lower(case tg_op when 'INSERT' then 'create' else tg_op end), tg_table_name, rid, rref, b, a);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Risk register
-- ---------------------------------------------------------------------------

create table if not exists public.grc_counters (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prefix    text not null,
  last_no   integer not null default 0,
  primary key (tenant_id, prefix)
);

create or replace function public.grc_next_ref(p_tenant uuid, p_prefix text)
returns text language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.grc_counters (tenant_id, prefix, last_no) values (p_tenant, p_prefix, 1)
  on conflict (tenant_id, prefix) do update set last_no = public.grc_counters.last_no + 1
  returning last_no into n;
  return p_prefix || '-' || lpad(n::text, 3, '0');
end $$;

create table if not exists public.grc_risks (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  ref             text not null,
  title           text not null check (length(trim(title)) between 3 and 200),
  department      text not null check (length(trim(department)) > 0),
  category        text not null check (category in ('strategic','financial','operational','hse','legal_compliance','it_cyber','reputational','project')),
  objective       text,
  cause           text not null check (length(trim(cause)) > 0),
  event           text not null check (length(trim(event)) > 0),
  consequence     text not null check (length(trim(consequence)) > 0),
  owner_id        uuid not null references public.profiles(id),
  status          text not null default 'draft'
                  check (status in ('draft','submitted','approved','active','reassessment','closed','archived')),
  treatment       text check (treatment in ('avoid','reduce','transfer','accept')),
  treatment_plan  text,
  treatment_due   date,
  next_review     date,
  closure_reason  text,
  submitted_by    uuid references public.profiles(id),
  submitted_at    timestamptz,
  approved_by     uuid references public.profiles(id),
  approved_at     timestamptz,
  reviewed_by     uuid references public.profiles(id),
  reviewed_at     timestamptz,
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, ref),
  check (status not in ('closed','archived') or length(trim(coalesce(closure_reason, ''))) > 0),
  check (treatment is null or treatment = 'avoid' or treatment_due is not null)
);
create index if not exists grc_risks_tenant_status on public.grc_risks (tenant_id, status);
create index if not exists grc_risks_department on public.grc_risks (tenant_id, department);
create index if not exists grc_risks_owner on public.grc_risks (owner_id);

create or replace function public.grc_risks_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ref is null or new.ref = '' then new.ref := public.grc_next_ref(new.tenant_id, 'R'); end if;
  new.created_by := coalesce(new.created_by, (select auth.uid()));
  return new;
end $$;
drop trigger if exists grc_risks_ref on public.grc_risks;
create trigger grc_risks_ref before insert on public.grc_risks for each row execute function public.grc_risks_before_insert();

create table if not exists public.grc_risk_assessments (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  risk_id        uuid not null references public.grc_risks(id) on delete cascade,
  version        integer not null,
  matrix_version integer not null default 1,
  inherent_l     smallint not null check (inherent_l between 1 and 5),
  inherent_i     smallint not null check (inherent_i between 1 and 5),
  residual_l     smallint not null check (residual_l between 1 and 5),
  residual_i     smallint not null check (residual_i between 1 and 5),
  target_l       smallint check (target_l between 1 and 5),
  target_i       smallint check (target_i between 1 and 5),
  inherent_score smallint generated always as (inherent_l * inherent_i) stored,
  residual_score smallint generated always as (residual_l * residual_i) stored,
  target_score   smallint generated always as (target_l * target_i) stored,
  -- impact per dimension (financial, safety, environmental, operational, legal, reputational): 1..5 or absent
  impacts        jsonb not null default '{}'::jsonb,
  rationale      text not null check (length(trim(rationale)) > 0),
  status         text not null default 'draft' check (status in ('draft','approved','superseded')),
  assessed_by    uuid not null references public.profiles(id),
  assessed_at    timestamptz not null default now(),
  approved_by    uuid references public.profiles(id),
  approved_at    timestamptz,
  unique (risk_id, version),
  -- Nobody approves an assessment they wrote.
  check (approved_by is null or approved_by <> assessed_by),
  check ((target_l is null) = (target_i is null))
);
create index if not exists grc_assessments_risk on public.grc_risk_assessments (risk_id, version desc);

-- An approved assessment is history: only its "superseded" mark may change, and it is never deleted.
create or replace function public.grc_assessment_immutable() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'An approved assessment cannot be deleted.'; end if;
    return old;
  end if;
  if old.status = 'superseded' then raise exception 'A superseded assessment cannot be changed.'; end if;
  if old.status = 'approved' then
    -- Generated score columns are not computed yet in a BEFORE trigger: leave them out of the comparison.
    if new.status <> 'superseded'
       or (to_jsonb(new) - array['status','inherent_score','residual_score','target_score'])
          <> (to_jsonb(old) - array['status','inherent_score','residual_score','target_score']) then
      raise exception 'An approved assessment cannot be changed; reassess the risk instead.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists grc_assessment_immutable on public.grc_risk_assessments;
create trigger grc_assessment_immutable before update or delete on public.grc_risk_assessments
  for each row execute function public.grc_assessment_immutable();

-- ---------------------------------------------------------------------------
-- Settings (risk appetite, review cycle, departments list)
-- ---------------------------------------------------------------------------

create table if not exists public.grc_settings (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  -- residual score at or above which a risk is above appetite
  appetite_score    smallint not null default 12 check (appetite_score between 1 and 25),
  review_months     smallint not null default 6 check (review_months between 1 and 24),
  departments       text[] not null default array['Finance','SCM','IT/IS','Production','HSE','Maintenance','Legal','HR']::text[],
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at, audit triggers, row-level security
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['grc_roles','grc_access','grc_risks','grc_risk_assessments','grc_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_grc_audit on public.%I', t);
    execute format('create trigger zz_grc_audit after insert or update or delete on public.%I for each row execute function public.grc_audit_row()', t);
  end loop;
  foreach t in array array['grc_roles','grc_risks','grc_settings'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;
alter table public.grc_audit_events enable row level security;
alter table public.grc_counters enable row level security;

-- Audit trail: owners read; nobody writes directly (triggers and grc_log only).
create policy grc_audit_select on public.grc_audit_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('log.view') = 'all');

-- Roles: members read; access managers write.
create policy grc_roles_select on public.grc_roles for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_is_member());
create policy grc_roles_write on public.grc_roles for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.grc_level('access.manage') = 'all');

-- Access list: access managers see and change all of it; a member sees their own grants.
create policy grc_access_select on public.grc_access for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.grc_level('access.manage') = 'all' or (profile_id = (select auth.uid()) and public.grc_is_member())));
create policy grc_access_write on public.grc_access for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.grc_level('access.manage') = 'all');

-- Settings: members read; access managers write.
create policy grc_settings_select on public.grc_settings for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_is_member());
create policy grc_settings_write on public.grc_settings for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.grc_level('access.manage') = 'all');

-- Risks: read and change within the user's level and departments; never deleted (closed or archived instead).
create policy grc_risks_select on public.grc_risks for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_can('risks.view', department, owner_id));
create policy grc_risks_insert on public.grc_risks for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.grc_can('risks.edit', department, owner_id));
create policy grc_risks_update on public.grc_risks for update to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.grc_can('risks.edit', department, owner_id) or public.grc_can('risks.approve', department, owner_id) or public.grc_level('risks.review') = 'all'))
  with check (tenant_id = public.current_tenant_id());

-- Assessments follow their risk.
create policy grc_assessments_select on public.grc_risk_assessments for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and exists (select 1 from public.grc_risks r where r.id = risk_id));
create policy grc_assessments_insert on public.grc_risk_assessments for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and assessed_by = (select auth.uid())
              and exists (select 1 from public.grc_risks r where r.id = risk_id and public.grc_can('risks.edit', r.department, r.owner_id)));
create policy grc_assessments_update on public.grc_risk_assessments for update to authenticated
  using (tenant_id = public.current_tenant_id()
         and exists (select 1 from public.grc_risks r where r.id = risk_id
                     and (public.grc_can('risks.edit', r.department, r.owner_id) or public.grc_can('risks.approve', r.department, r.owner_id))))
  with check (tenant_id = public.current_tenant_id());
create policy grc_assessments_delete on public.grc_risk_assessments for delete to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft' and assessed_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Default roles for an organisation (run once per tenant).
-- ---------------------------------------------------------------------------

create or replace function public.grc_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.grc_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.grc_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyGRC owner', 'Full control, including access and the audit trail.',
    '{"risks.view":"all","risks.edit":"all","risks.approve":"all","risks.review":"all","risks.accept":"all","reports.export":"all","access.manage":"all","log.view":"all"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved dashboards; accepts risks above appetite.',
    '{"risks.view":"all","risks.accept":"all","reports.export":"all"}', true),
   (p_tenant, 'risk_coordinator', 'Risk coordinator', 'Runs the method and reviews every register. No audit papers.',
    '{"risks.view":"all","risks.edit":"all","risks.review":"all","reports.export":"all"}', true),
   (p_tenant, 'department_manager', 'Department manager', 'Owns and approves their departments'' risks.',
    '{"risks.view":"scoped","risks.edit":"scoped","risks.approve":"scoped","reports.export":"scoped"}', true),
   (p_tenant, 'risk_owner', 'Risk / control owner', 'Creates and updates the risks assigned to them.',
    '{"risks.view":"own","risks.edit":"own"}', true),
   (p_tenant, 'internal_auditor', 'Internal auditor', 'Independent: reads every register; audit workspace.',
    '{"risks.view":"all","reports.export":"all"}', true),
   (p_tenant, 'action_owner', 'Action owner', 'Their assigned actions only.', '{}', true),
   (p_tenant, 'compliance_coordinator', 'Compliance coordinator', 'Obligations and their evidence (release 2).', '{}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No business content.', '{}', true),
   (p_tenant, 'reviewer', 'Read-only reviewer', 'Reads the departments on their grant. Changes nothing.',
    '{"risks.view":"scoped"}', true)
  on conflict (tenant_id, key) do nothing;
end $$;

revoke execute on function public.grc_seed_tenant(uuid) from public, anon, authenticated;
revoke execute on function public.grc_next_ref(uuid, text) from public, anon, authenticated;

-- A risk's own history (its changes, its assessments' changes, its workflow
-- steps), for anyone allowed to see that risk. The whole trail stays owners-only.
create or replace function public.grc_risk_history(p_risk uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity, e.before, e.after, e.detail
  from public.grc_audit_events e
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and exists (select 1 from public.grc_risks r
                where r.id = p_risk and r.tenant_id = public.current_tenant_id()
                  and public.grc_can('risks.view', r.department, r.owner_id))
    and (e.entity_id = p_risk::text
         or e.entity_id in (select a.id::text from public.grc_risk_assessments a where a.risk_id = p_risk))
  order by e.at desc, e.id desc
  limit 500;
$$;
