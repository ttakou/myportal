-- MyLegal (Legal Affairs & Litigation Management) — foundation (Release 1, stage 1).
--
-- Same security model as MyGRC: MyLegal has its OWN access list. No portal
-- role (super admin, system admin, HR, tenant admin) gives access: a person
-- must hold an active grant in legal_access. On top of the role, access is
-- per matter: "assigned" levels reach only matters the person is the legal
-- officer of or has been explicitly granted (legal_members), and matters
-- classified "restricted" are hidden even from "all" levels unless the role
-- also holds matters.restricted or the person is on that matter's team.
-- Privileged chronology entries (legal strategy) are visible only to those
-- who may edit the matter. Deny by default: row-level security on every table.
--
-- Every change to every MyLegal table, and every view, export, grant,
-- refusal and workflow step, is written to legal_audit_events: append-only
-- and readable by MyLegal owners only.

-- ---------------------------------------------------------------------------
-- Roles and the access list
-- ---------------------------------------------------------------------------

create table if not exists public.legal_roles (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  key         text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name        text not null,
  description text,
  -- capability -> level: "all" | "assigned" (own and granted matters) | "none"
  permissions jsonb not null default '{}'::jsonb,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, key)
);

create table if not exists public.legal_access (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  role_key    text not null,
  valid_until timestamptz,
  note        text,
  granted_by  uuid references public.profiles(id) on delete set null,
  granted_at  timestamptz not null default now(),
  revoked_by  uuid references public.profiles(id) on delete set null,
  revoked_at  timestamptz,
  foreign key (tenant_id, role_key) references public.legal_roles (tenant_id, key) on update cascade
);
create unique index if not exists legal_access_one_active on public.legal_access (tenant_id, profile_id, role_key) where revoked_at is null;
create index if not exists legal_access_profile on public.legal_access (profile_id) where revoked_at is null;

-- ---------------------------------------------------------------------------
-- Audit trail (append-only)
-- ---------------------------------------------------------------------------

create table if not exists public.legal_audit_events (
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
create index if not exists legal_audit_tenant_at on public.legal_audit_events (tenant_id, at desc);
create index if not exists legal_audit_entity on public.legal_audit_events (entity, entity_id, at desc);
create index if not exists legal_audit_actor on public.legal_audit_events (actor_id, at desc);

create or replace function public.legal_audit_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'The MyLegal audit trail cannot be changed or deleted.';
end $$;
drop trigger if exists legal_audit_no_update on public.legal_audit_events;
create trigger legal_audit_no_update before update or delete on public.legal_audit_events
  for each row execute function public.legal_audit_append_only();
drop trigger if exists legal_audit_no_truncate on public.legal_audit_events;
create trigger legal_audit_no_truncate before truncate on public.legal_audit_events
  for each statement execute function public.legal_audit_append_only();

-- ---------------------------------------------------------------------------
-- Who am I in MyLegal?
-- ---------------------------------------------------------------------------

create or replace function public.legal_my_grants()
returns table (role_key text, permissions jsonb)
language sql stable security definer set search_path = public as $$
  select a.role_key, r.permissions
  from public.legal_access a
  join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
  where a.profile_id = (select auth.uid())
    and a.tenant_id = public.current_tenant_id()
    and a.revoked_at is null
    and (a.valid_until is null or a.valid_until > now());
$$;

create or replace function public.legal_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.legal_my_grants());
$$;

-- Highest level held for a capability: all > assigned > none.
create or replace function public.legal_level(cap text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select l from (select g.permissions ->> cap as l from public.legal_my_grants() g) x
     where l in ('all', 'assigned')
     order by case l when 'all' then 1 else 2 end
     limit 1),
    'none');
$$;

create or replace function public.legal_my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'member', exists (select 1 from public.legal_my_grants()),
    'roles', coalesce((select jsonb_agg(distinct role_key) from public.legal_my_grants()), '[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('role', role_key, 'permissions', permissions)) from public.legal_my_grants()), '[]'::jsonb)
  );
$$;

create or replace function public.legal_log(p_event text, p_entity text, p_entity_id text default null, p_ref text default null, p_detail text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if p_event <> 'access_denied' and not public.legal_is_member() then
    raise exception 'Not allowed.';
  end if;
  insert into public.legal_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, detail)
  values (public.current_tenant_id(), (select auth.uid()), left(p_event, 40), left(p_entity, 60), left(p_entity_id, 80), left(p_ref, 40), left(p_detail, 2000));
end $$;

create or replace function public.legal_audit_row() returns trigger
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
  insert into public.legal_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, before, after)
  values (tid, (select auth.uid()), lower(case tg_op when 'INSERT' then 'create' else tg_op end), tg_table_name, rid, rref, b, a);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create table if not exists public.legal_counters (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prefix    text not null,
  last_no   integer not null default 0,
  primary key (tenant_id, prefix)
);

create or replace function public.legal_next_ref(p_tenant uuid, p_prefix text)
returns text language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.legal_counters (tenant_id, prefix, last_no) values (p_tenant, p_prefix, 1)
  on conflict (tenant_id, prefix) do update set last_no = public.legal_counters.last_no + 1
  returning last_no into n;
  return p_prefix || '-' || lpad(n::text, 3, '0');
end $$;

create table if not exists public.legal_settings (
  tenant_id    uuid primary key references public.tenants(id) on delete cascade,
  categories   text[] not null default array['Commercial / contract','Labour & employment','Tax','Customs','Regulatory & permits','Land & property','HSE & environment','Criminal','Insurance','Other']::text[],
  courts       text[] not null default array[]::text[],
  departments  text[] not null default array['Finance','SCM','IT/IS','Production','HSE','Maintenance','Legal','HR']::text[],
  review_months smallint not null default 3 check (review_months between 1 and 24),
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Parties, matters, proceedings
-- ---------------------------------------------------------------------------

create table if not exists public.legal_parties (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null check (length(trim(name)) between 2 and 300),
  kind        text not null default 'company' check (kind in ('company','individual','government','union','other')),
  reg_no      text,
  notes       text,
  created_by  uuid references public.profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists legal_parties_name on public.legal_parties (tenant_id, lower(trim(name)));

create table if not exists public.legal_matters (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  ref             text not null,
  title           text not null check (length(trim(title)) between 3 and 300),
  matter_type     text not null default 'litigation' check (matter_type in ('pre_litigation','litigation','arbitration','administrative','other')),
  category        text not null,
  position        text not null check (position in ('claimant','defendant','third_party','applicant','respondent','other')),
  jurisdiction    text,
  court           text,
  external_ref    text,
  intake_date     date not null default current_date,
  department      text,
  officer_id      uuid not null references public.profiles(id),
  risk_rating     text not null default 'medium' check (risk_rating in ('low','medium','high','critical')),
  confidentiality text not null default 'confidential' check (confidentiality in ('internal','confidential','restricted')),
  stage           text not null default 'intake' check (stage in ('intake','assessment','preparation','proceedings','decision','appeal','enforcement','closed')),
  summary         text,
  last_reviewed   date,
  closed_at       timestamptz,
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index if not exists legal_matters_officer on public.legal_matters (officer_id);
create index if not exists legal_matters_stage on public.legal_matters (tenant_id, stage);

-- Matter team / explicit grants (MatterGrant): view or edit, optionally time-limited.
create table if not exists public.legal_members (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  matter_id   uuid not null references public.legal_matters(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  permission  text not null default 'view' check (permission in ('view','edit')),
  valid_until timestamptz,
  reason      text not null check (length(trim(reason)) > 0),
  granted_by  uuid references public.profiles(id) default auth.uid(),
  granted_at  timestamptz not null default now(),
  revoked_by  uuid references public.profiles(id),
  revoked_at  timestamptz
);
create unique index if not exists legal_members_one_active on public.legal_members (matter_id, profile_id) where revoked_at is null;
create index if not exists legal_members_profile on public.legal_members (profile_id) where revoked_at is null;

create table if not exists public.legal_matter_parties (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  matter_id   uuid not null references public.legal_matters(id) on delete cascade,
  party_id    uuid not null references public.legal_parties(id),
  role        text not null check (role in ('claimant','defendant','third_party','applicant','respondent','intervener','witness','other')),
  note        text,
  created_at  timestamptz not null default now(),
  unique (matter_id, party_id, role)
);

-- Proceedings: first instance, appeals (parent_id), cassation, arbitration, enforcement.
create table if not exists public.legal_proceedings (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  matter_id     uuid not null references public.legal_matters(id) on delete cascade,
  parent_id     uuid references public.legal_proceedings(id),
  kind          text not null check (kind in ('first_instance','appeal','cassation','arbitration','summary','enforcement','administrative','other')),
  court         text not null check (length(trim(court)) > 0),
  jurisdiction  text,
  case_number   text,
  filed_date    date,
  our_role      text check (our_role in ('claimant','defendant','third_party','applicant','respondent','appellant','other')),
  status        text not null default 'pending' check (status in ('pending','decided','withdrawn','closed')),
  notes         text,
  created_by    uuid references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (parent_id is null or parent_id <> id)
);
-- A court reference is unique within its court (LIT-04: originals and appeals stay separate records).
create unique index if not exists legal_proceedings_court_ref on public.legal_proceedings (tenant_id, lower(trim(court)), lower(trim(case_number))) where case_number is not null;
create index if not exists legal_proceedings_matter on public.legal_proceedings (matter_id);

create table if not exists public.legal_matter_links (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  matter_id   uuid not null references public.legal_matters(id) on delete cascade,
  related_id  uuid not null references public.legal_matters(id) on delete cascade,
  relation    text not null default 'related' check (relation in ('related','converted_from','consolidated_with','counterclaim_of')),
  created_by  uuid references public.profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  check (matter_id <> related_id),
  unique (matter_id, related_id)
);

-- Dated chronology: notes, events, decisions, correspondence; stage, closure and
-- reopen entries are written by the workflow functions. Append-only.
create table if not exists public.legal_chronology (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  matter_id     uuid not null references public.legal_matters(id) on delete cascade,
  proceeding_id uuid references public.legal_proceedings(id),
  entry_date    date not null default current_date,
  kind          text not null check (kind in ('note','event','decision','correspondence','stage','closure','reopen','task')),
  title         text not null check (length(trim(title)) between 2 and 300),
  body          text,
  privileged    boolean not null default false,
  created_by    uuid not null references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now()
);
create index if not exists legal_chronology_matter on public.legal_chronology (matter_id, entry_date desc, created_at desc);

create table if not exists public.legal_tasks (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  matter_id       uuid not null references public.legal_matters(id) on delete cascade,
  title           text not null check (length(trim(title)) between 3 and 300),
  detail          text,
  assignee_id     uuid not null references public.profiles(id),
  due_date        date,
  status          text not null default 'open' check (status in ('open','done','cancelled')),
  completion_note text,
  completed_by    uuid references public.profiles(id),
  completed_at    timestamptz,
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (status = 'open' or completed_by is not null)
);
create index if not exists legal_tasks_assignee on public.legal_tasks (assignee_id, status);
create index if not exists legal_tasks_matter on public.legal_tasks (matter_id, status);

-- Closures and reopenings (CAS-03/04): the record is kept forever.
create table if not exists public.legal_closures (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  matter_id   uuid not null references public.legal_matters(id) on delete cascade,
  kind        text not null check (kind in ('close','reopen')),
  reason      text not null check (length(trim(reason)) > 0),
  checklist   jsonb not null default '{}'::jsonb,
  exception   boolean not null default false,
  actor_id    uuid not null references public.profiles(id),
  at          timestamptz not null default now()
);
create index if not exists legal_closures_matter on public.legal_closures (matter_id, at desc);

-- ---------------------------------------------------------------------------
-- Matter-level authorisation
-- ---------------------------------------------------------------------------

-- Is the signed-in user on this matter's team (active, not expired)? Returns the permission.
create or replace function public.legal_member_permission(p_matter uuid)
returns text language sql stable security definer set search_path = public as $$
  select max(m.permission) from public.legal_members m
  where m.matter_id = p_matter and m.profile_id = (select auth.uid())
    and m.revoked_at is null and (m.valid_until is null or m.valid_until > now());
$$;

-- May the signed-in user see this matter? (deny by default) The row form is
-- used by the matters policy so a new row can be read back on insert.
create or replace function public.legal_matter_row_visible(m public.legal_matters)
returns boolean language sql stable security definer set search_path = public as $$
  select m.tenant_id = public.current_tenant_id() and public.legal_is_member()
     and (
       (public.legal_level('matters.view') = 'all'
         and (m.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all'))
       or (public.legal_level('matters.view') <> 'none'
         and (m.officer_id = (select auth.uid()) or public.legal_member_permission(m.id) is not null))
     );
$$;

create or replace function public.legal_matter_visible(p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.legal_matter_row_visible(m) from public.legal_matters m where m.id = p_matter), false);
$$;

-- May the signed-in user change this matter (details, parties, proceedings, chronology, tasks)?
create or replace function public.legal_matter_editable(p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_matters m
    where m.id = p_matter and m.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and public.legal_matter_visible(m.id)
      and (
        public.legal_level('matters.edit') = 'all'
        or (public.legal_level('matters.edit') = 'assigned'
            and (m.officer_id = (select auth.uid()) or public.legal_member_permission(m.id) = 'edit'))
      ));
$$;

-- Another person's view of a matter (for task assignment: never expands access).
create or replace function public.legal_matter_visible_to(p_profile uuid, p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with g as (
    select r.permissions from public.legal_access a
    join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where a.profile_id = p_profile and a.tenant_id = public.current_tenant_id()
      and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
  )
  select public.legal_is_member() and exists (
    select 1 from public.legal_matters m
    where m.id = p_matter and m.tenant_id = public.current_tenant_id()
      and (
        (exists (select 1 from g where permissions ->> 'matters.view' = 'all')
          and (m.confidentiality <> 'restricted' or exists (select 1 from g where permissions ->> 'matters.restricted' = 'all')))
        or (exists (select 1 from g where permissions ->> 'matters.view' in ('all','assigned'))
          and (m.officer_id = p_profile or exists (
            select 1 from public.legal_members x where x.matter_id = m.id and x.profile_id = p_profile
              and x.revoked_at is null and (x.valid_until is null or x.valid_until > now()))))
      ));
$$;

-- Level of another person (members only), e.g. "can this officer edit matters?".
create or replace function public.legal_level_of(p_profile uuid, cap text)
returns text language sql stable security definer set search_path = public as $$
  select case when not public.legal_is_member() then 'none' else coalesce(
    (select l from (
       select r.permissions ->> cap as l
       from public.legal_access a join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
       where a.profile_id = p_profile and a.tenant_id = public.current_tenant_id()
         and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
     ) x where l in ('all','assigned')
     order by case l when 'all' then 1 else 2 end limit 1), 'none') end;
$$;

-- ---------------------------------------------------------------------------
-- Workflow: stage moves, closure, reopening (each with a reason, in the chronology)
-- ---------------------------------------------------------------------------

-- Stage changes happen only through the functions below (which record the reason).
create or replace function public.legal_matters_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'LEG-' || to_char(coalesce(new.intake_date, current_date), 'YYYY'));
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.stage := 'intake';
    new.closed_at := null;
    return new;
  end if;
  if new.ref <> old.ref then raise exception 'A matter reference never changes.'; end if;
  if new.stage is distinct from old.stage and coalesce(current_setting('legal.transition', true), '') <> 'on' then
    raise exception 'Move a matter between stages with its reason (use the stage step).';
  end if;
  if new.closed_at is distinct from old.closed_at and coalesce(current_setting('legal.transition', true), '') <> 'on' then
    raise exception 'Closure is recorded by the closure step only.';
  end if;
  return new;
end $$;
drop trigger if exists legal_matters_guard on public.legal_matters;
create trigger legal_matters_guard before insert or update on public.legal_matters for each row execute function public.legal_matters_guard();

create or replace function public.legal_move_stage(p_matter uuid, p_stage text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m record;
begin
  if not public.legal_matter_editable(p_matter) then raise exception 'Not allowed.'; end if;
  if p_stage not in ('intake','assessment','preparation','proceedings','decision','appeal','enforcement') then
    raise exception 'Unknown stage (closing has its own step).';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for the stage change.'; end if;
  select * into m from public.legal_matters where id = p_matter;
  if m.stage = 'closed' then raise exception 'The matter is closed; reopen it first.'; end if;
  if m.stage = p_stage then return; end if;
  perform set_config('legal.transition', 'on', true);
  update public.legal_matters set stage = p_stage where id = p_matter;
  perform set_config('legal.transition', 'off', true);
  insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, created_by)
  values (m.tenant_id, p_matter, 'stage', 'Stage: ' || m.stage || ' → ' || p_stage, left(trim(p_reason), 4000), (select auth.uid()));
end $$;

-- Close (CAS-03): every checklist item confirmed and no open task; otherwise only
-- a holder of matters.approve may close, as a recorded exception.
create or replace function public.legal_close_matter(p_matter uuid, p_checklist jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  m record; open_tasks integer; pending_proc integer; complete boolean; exc boolean;
  items text[] := array['obligations','appeal','finance','retention'];
  k text;
begin
  if not public.legal_matter_editable(p_matter) then raise exception 'Not allowed.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the closure reason.'; end if;
  select * into m from public.legal_matters where id = p_matter;
  if m.stage = 'closed' then raise exception 'Already closed.'; end if;
  select count(*) into open_tasks from public.legal_tasks where matter_id = p_matter and status = 'open';
  select count(*) into pending_proc from public.legal_proceedings where matter_id = p_matter and status = 'pending';
  complete := open_tasks = 0 and pending_proc = 0;
  foreach k in array items loop
    if coalesce((p_checklist ->> k)::boolean, false) is not true then complete := false; end if;
  end loop;
  exc := not complete;
  if exc and public.legal_level('matters.approve') = 'none' then
    raise exception 'The closure checklist is not complete (open tasks, pending proceedings or unconfirmed items). A Legal Manager can close it as an approved exception.';
  end if;
  perform set_config('legal.transition', 'on', true);
  update public.legal_matters set stage = 'closed', closed_at = now() where id = p_matter;
  perform set_config('legal.transition', 'off', true);
  insert into public.legal_closures (tenant_id, matter_id, kind, reason, checklist, exception, actor_id)
  values (m.tenant_id, p_matter, 'close', trim(p_reason),
          coalesce(p_checklist, '{}'::jsonb) || jsonb_build_object('open_tasks', open_tasks, 'pending_proceedings', pending_proc, 'from_stage', m.stage),
          exc, (select auth.uid()));
  insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, created_by)
  values (m.tenant_id, p_matter, 'closure', case when exc then 'Closed as an approved exception' else 'Closed' end, left(trim(p_reason), 4000), (select auth.uid()));
end $$;

-- Reopen (CAS-04): reason and Legal Manager authority; the closure record stays.
create or replace function public.legal_reopen_matter(p_matter uuid, p_stage text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m record;
begin
  if not public.legal_matter_visible(p_matter) or public.legal_level('matters.approve') = 'none' then
    raise exception 'Reopening needs Legal Manager approval authority.';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason for reopening.'; end if;
  if p_stage not in ('intake','assessment','preparation','proceedings','decision','appeal','enforcement') then raise exception 'Choose the stage to reopen at.'; end if;
  select * into m from public.legal_matters where id = p_matter;
  if m.stage <> 'closed' then raise exception 'The matter is not closed.'; end if;
  perform set_config('legal.transition', 'on', true);
  update public.legal_matters set stage = p_stage, closed_at = null where id = p_matter;
  perform set_config('legal.transition', 'off', true);
  insert into public.legal_closures (tenant_id, matter_id, kind, reason, checklist, actor_id)
  values (m.tenant_id, p_matter, 'reopen', trim(p_reason), jsonb_build_object('reopened_at_stage', p_stage), (select auth.uid()));
  insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, created_by)
  values (m.tenant_id, p_matter, 'reopen', 'Reopened at stage ' || p_stage, left(trim(p_reason), 4000), (select auth.uid()));
end $$;

-- Chronology and closures are history: never edited or deleted.
create or replace function public.legal_history_locked() returns trigger
language plpgsql as $$
begin
  raise exception 'MyLegal history cannot be changed or deleted; add a new entry instead.';
end $$;
drop trigger if exists legal_chronology_lock on public.legal_chronology;
create trigger legal_chronology_lock before update or delete on public.legal_chronology for each row execute function public.legal_history_locked();
drop trigger if exists legal_closures_lock on public.legal_closures;
create trigger legal_closures_lock before update or delete on public.legal_closures for each row execute function public.legal_history_locked();

-- ---------------------------------------------------------------------------
-- Triggers, row-level security
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['legal_roles','legal_access','legal_settings','legal_parties','legal_matters','legal_members','legal_matter_parties',
                           'legal_proceedings','legal_matter_links','legal_chronology','legal_tasks','legal_closures'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
  foreach t in array array['legal_roles','legal_settings','legal_parties','legal_matters','legal_proceedings','legal_tasks'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;
alter table public.legal_audit_events enable row level security;
alter table public.legal_counters enable row level security;

create policy legal_audit_select on public.legal_audit_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('log.view') = 'all');

create policy legal_roles_select on public.legal_roles for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member());
create policy legal_roles_write on public.legal_roles for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('access.manage') = 'all');

create policy legal_access_select on public.legal_access for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.legal_level('access.manage') = 'all' or (profile_id = (select auth.uid()) and public.legal_is_member())));
create policy legal_access_write on public.legal_access for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('access.manage') = 'all');

create policy legal_settings_select on public.legal_settings for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member());
create policy legal_settings_write on public.legal_settings for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('access.manage') = 'all');

-- Parties: the legal team sees the directory; others only parties of matters they may see.
create policy legal_parties_select on public.legal_parties for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member()
         and (public.legal_level('matters.edit') <> 'none'
              or exists (select 1 from public.legal_matter_parties mp where mp.party_id = legal_parties.id)));
create policy legal_parties_insert on public.legal_parties for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_level('matters.edit') <> 'none');
create policy legal_parties_update on public.legal_parties for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('matters.edit') <> 'none')
  with check (tenant_id = public.current_tenant_id());

create policy legal_matters_select on public.legal_matters for select to authenticated
  using (public.legal_matter_row_visible(legal_matters));
create policy legal_matters_insert on public.legal_matters for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_is_member()
              and (public.legal_level('matters.edit') = 'all'
                   or (public.legal_level('matters.edit') = 'assigned' and officer_id = (select auth.uid()))));
create policy legal_matters_update on public.legal_matters for update to authenticated
  using (public.legal_matter_editable(id))
  with check (tenant_id = public.current_tenant_id());

-- Matter team: managed by holders of matters.grant (all); visible to the matter's editors and to the member themself.
create policy legal_members_select on public.legal_members for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (profile_id = (select auth.uid()) or public.legal_matter_editable(matter_id)
              or (public.legal_level('matters.grant') = 'all' and public.legal_matter_visible(matter_id))));
create policy legal_members_write on public.legal_members for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('matters.grant') = 'all' and public.legal_matter_visible(matter_id))
  with check (tenant_id = public.current_tenant_id() and public.legal_level('matters.grant') = 'all' and public.legal_matter_visible(matter_id));

do $$
declare t text;
begin
  foreach t in array array['legal_matter_parties','legal_proceedings','legal_matter_links'] loop
    execute format('create policy %I on public.%I for select to authenticated using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id)) with check (tenant_id = public.current_tenant_id())', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id))', t || '_delete', t);
  end loop;
end $$;

-- Chronology: privileged entries only for those who may edit the matter; manual kinds only.
create policy legal_chronology_select on public.legal_chronology for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id)
         and (not privileged or public.legal_matter_editable(matter_id)));
create policy legal_chronology_insert on public.legal_chronology for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and created_by = (select auth.uid())
              and kind in ('note','event','decision','correspondence') and public.legal_matter_editable(matter_id));

-- Tasks: editors manage them; the assignee sees and completes their own.
create policy legal_tasks_select on public.legal_tasks for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id));
create policy legal_tasks_insert on public.legal_tasks for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id)
              and public.legal_matter_visible_to(assignee_id, matter_id));
create policy legal_tasks_update on public.legal_tasks for update to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.legal_matter_editable(matter_id) or (assignee_id = (select auth.uid()) and public.legal_matter_visible(matter_id))))
  with check (tenant_id = public.current_tenant_id());

create policy legal_closures_select on public.legal_closures for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id));

-- ---------------------------------------------------------------------------
-- History of one matter, for anyone allowed to see it
-- ---------------------------------------------------------------------------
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
         or e.entity_id in (select x.id::text from public.legal_matter_links x where x.matter_id = p_matter))
  order by e.at desc, e.id desc
  limit 500;
$$;

-- ---------------------------------------------------------------------------
-- Default roles (run once per organisation)
-- ---------------------------------------------------------------------------
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all"}', true),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all"}', true),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned"}', true),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields of granted matters; no strategy.',
    '{"matters.view":"assigned"}', true),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all"}', true),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned"}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true)
  on conflict (tenant_id, key) do nothing;
end $$;

revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;
revoke execute on function public.legal_next_ref(uuid, text) from public, anon, authenticated;

-- People on the MyLegal access list, for the legal team's pickers (officer, task assignee, matter team).
create or replace function public.legal_list_members()
returns table (profile_id uuid, name text, roles text[])
language sql stable security definer set search_path = public as $$
  select a.profile_id, coalesce(p.full_name, p.email, '—'), array_agg(distinct a.role_key order by a.role_key)
  from public.legal_access a
  join public.profiles p on p.id = a.profile_id
  where a.tenant_id = public.current_tenant_id()
    and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
    and (public.legal_level('matters.edit') <> 'none' or public.legal_level('matters.grant') <> 'none' or public.legal_level('access.manage') = 'all')
  group by a.profile_id, p.full_name, p.email
  order by 2;
$$;
