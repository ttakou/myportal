-- MyCompliance (Enterprise Compliance & Obligations Management) — stage 1:
-- secure foundation, legal & regulatory sources, obligations register,
-- generated occurrences, evidence submission and independent verification.
--
-- Same security model as MyGRC and MyLegal: MyCompliance has its OWN access
-- list (cmp_access). No portal role gives access. Each grant carries a role
-- (capability → all / assigned / none) and an optional list of departments:
-- "assigned" reaches the obligations the person owns, deputises, reviews or
-- created, plus those of the departments named on their grant. Deny by
-- default: row-level security on every table. Every change, view, export,
-- grant and refusal goes to cmp_audit_events (append-only).
--
-- Business rules implemented here (specification §11):
--   BR-01 an obligation is activated only with an owner, a schedule and at
--         least one clause of a validated source;
--   BR-02 one occurrence per obligation and period (unique key, idempotent);
--   BR-03 original due dates are immutable;
--   BR-04 nobody verifies their own submission; on critical obligations the
--         owner and deputy cannot verify;
--   BR-05 late completion stays recorded after verification;
--   BR-09 retirement keeps history and cancels only future, untouched occurrences;
--   BR-11 applicability / interpretation of a source is approved by a
--         qualified (sources.validate) holder.

-- ---------------------------------------------------------------------------
-- Roles, access list, audit trail
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_roles (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  key         text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name        text not null,
  description text,
  permissions jsonb not null default '{}'::jsonb,
  is_system   boolean not null default false,
  requires_mfa boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, key)
);

create table if not exists public.cmp_access (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  role_key    text not null,
  departments text[] not null default array[]::text[],
  valid_until timestamptz,
  note        text,
  granted_by  uuid references public.profiles(id) on delete set null,
  granted_at  timestamptz not null default now(),
  revoked_by  uuid references public.profiles(id) on delete set null,
  revoked_at  timestamptz,
  foreign key (tenant_id, role_key) references public.cmp_roles (tenant_id, key) on update cascade
);
create unique index if not exists cmp_access_one_active on public.cmp_access (tenant_id, profile_id, role_key) where revoked_at is null;
create index if not exists cmp_access_profile on public.cmp_access (profile_id) where revoked_at is null;

create table if not exists public.cmp_audit_events (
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
create index if not exists cmp_audit_tenant_at on public.cmp_audit_events (tenant_id, at desc);
create index if not exists cmp_audit_entity on public.cmp_audit_events (entity, entity_id, at desc);

create or replace function public.cmp_audit_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'The MyCompliance audit trail cannot be changed or deleted.';
end $$;
drop trigger if exists cmp_audit_no_update on public.cmp_audit_events;
create trigger cmp_audit_no_update before update or delete on public.cmp_audit_events for each row execute function public.cmp_audit_append_only();
drop trigger if exists cmp_audit_no_truncate on public.cmp_audit_events;
create trigger cmp_audit_no_truncate before truncate on public.cmp_audit_events for each statement execute function public.cmp_audit_append_only();

-- Grants count only when their role's MFA requirement is met by this session.
create or replace function public.cmp_my_grants()
returns table (role_key text, permissions jsonb, departments text[])
language sql stable security definer set search_path = public as $$
  select a.role_key, r.permissions, a.departments
  from public.cmp_access a
  join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
  where a.profile_id = (select auth.uid())
    and a.tenant_id = public.current_tenant_id()
    and a.revoked_at is null
    and (a.valid_until is null or a.valid_until > now())
    and (not r.requires_mfa or public.legal_session_aal2());
$$;

create or replace function public.cmp_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_my_grants());
$$;

create or replace function public.cmp_level(cap text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select l from (select g.permissions ->> cap as l from public.cmp_my_grants() g) x
     where l in ('all', 'assigned') order by case l when 'all' then 1 else 2 end limit 1),
    'none');
$$;

-- Departments named on the user's grants (their "assigned" scope).
create or replace function public.cmp_my_departments()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct d), array[]::text[]) from public.cmp_my_grants() g, unnest(g.departments) d;
$$;

create or replace function public.cmp_mfa_pending()
returns boolean language sql stable security definer set search_path = public as $$
  select not public.legal_session_aal2() and exists (
    select 1 from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where a.profile_id = (select auth.uid()) and a.tenant_id = public.current_tenant_id()
      and a.revoked_at is null and (a.valid_until is null or a.valid_until > now()) and r.requires_mfa);
$$;

create or replace function public.cmp_my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'member', exists (select 1 from public.cmp_my_grants()),
    'mfa_pending', public.cmp_mfa_pending(),
    'roles', coalesce((select jsonb_agg(distinct role_key) from public.cmp_my_grants()), '[]'::jsonb),
    'departments', to_jsonb(public.cmp_my_departments()),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('role', role_key, 'permissions', permissions)) from public.cmp_my_grants()), '[]'::jsonb)
  );
$$;

create or replace function public.cmp_log(p_event text, p_entity text, p_entity_id text default null, p_ref text default null, p_detail text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if (select auth.uid()) is null then return; end if;
  if p_event <> 'access_denied' and not public.cmp_is_member() then raise exception 'Not allowed.'; end if;
  insert into public.cmp_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, detail)
  values (public.current_tenant_id(), (select auth.uid()), left(p_event, 40), left(p_entity, 60), left(p_entity_id, 80), left(p_ref, 40), left(p_detail, 2000));
end $$;

create or replace function public.cmp_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare newj jsonb; oldj jsonb; b jsonb; a jsonb; tid uuid;
begin
  if tg_op <> 'DELETE' then newj := to_jsonb(new); end if;
  if tg_op <> 'INSERT' then oldj := to_jsonb(old); end if;
  begin tid := (coalesce(newj, oldj) ->> 'tenant_id')::uuid; exception when others then tid := null; end;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(key, oldj -> key), jsonb_object_agg(key, newj -> key) into b, a
    from jsonb_object_keys(newj) as k(key)
    where (oldj -> key) is distinct from (newj -> key) and key <> 'updated_at';
    if a is null then return new; end if;
  elsif tg_op = 'INSERT' then a := newj;
  else b := oldj;
  end if;
  insert into public.cmp_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, before, after)
  values (tid, (select auth.uid()), lower(case tg_op when 'INSERT' then 'create' else tg_op end), tg_table_name,
          coalesce(newj, oldj) ->> 'id', coalesce(newj, oldj) ->> 'ref', b, a);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

create table if not exists public.cmp_counters (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  prefix    text not null,
  last_no   integer not null default 0,
  primary key (tenant_id, prefix)
);
create or replace function public.cmp_next_ref(p_tenant uuid, p_prefix text)
returns text language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.cmp_counters (tenant_id, prefix, last_no) values (p_tenant, p_prefix, 1)
  on conflict (tenant_id, prefix) do update set last_no = public.cmp_counters.last_no + 1
  returning last_no into n;
  return p_prefix || '-' || lpad(n::text, 4, '0');
end $$;
revoke execute on function public.cmp_next_ref(uuid, text) from public, anon, authenticated;

create table if not exists public.cmp_settings (
  tenant_id     uuid primary key references public.tenants(id) on delete cascade,
  departments   text[] not null default array['Legal','Finance','SCM','Operations','Production','Engineering','HSE','Maintenance','HR','IT/IS','Security','Administration']::text[],
  categories    text[] not null default array['Statutory reporting','Tax & customs','PSC commitment','Permit condition','HSE & environment','Corporate / group','Local content','Employment','Data & IT governance','Other']::text[],
  entities      text[] not null default array[]::text[],
  assets        text[] not null default array[]::text[],
  reminder_days integer[] not null default array[90,60,30,15,7,3,1],
  due_soon_days integer not null default 30 check (due_soon_days between 1 and 180),
  horizon_months integer not null default 12 check (horizon_months between 1 and 36),
  updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Legal & regulatory sources and their clauses
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_sources (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  ref             text not null,
  source_type     text not null check (source_type in ('law','regulation','decree','order','psc','permit','directive','standard','contract','policy','other')),
  title           text not null check (length(trim(title)) between 3 and 300),
  jurisdiction    text,
  authority       text,
  citation        text,
  version_label   text not null default 'v1',
  effective_date  date,
  status          text not null default 'current' check (status in ('current','superseded','repealed')),
  supersedes_id   uuid references public.cmp_sources(id),
  applicability   text not null default 'pending' check (applicability in ('pending','applicable','partially_applicable','not_applicable')),
  interpretation  text,
  validated_by    uuid references public.profiles(id),
  validated_at    timestamptz,
  summary         text,
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, ref)
);

create table if not exists public.cmp_source_clauses (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  source_id  uuid not null references public.cmp_sources(id) on delete cascade,
  clause_ref text not null check (length(trim(clause_ref)) between 1 and 120),
  text       text,
  summary    text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (source_id, clause_ref)
);

-- ---------------------------------------------------------------------------
-- Obligations, their versions and source clauses
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_obligations (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  title             text not null check (length(trim(title)) between 3 and 300),
  description       text,
  category          text not null,
  entity            text,
  asset             text,
  department        text not null,
  authority         text,
  owner_id          uuid references public.profiles(id),
  deputy_id         uuid references public.profiles(id),
  reviewer_id       uuid references public.profiles(id),
  frequency         text not null default 'annual' check (frequency in ('once','daily','weekly','monthly','quarterly','semiannual','annual','event')),
  first_due         date,
  effective_from    date,
  effective_to      date,
  evidence_criteria text,
  severity          text not null default 'medium' check (severity in ('low','medium','high','critical')),
  mandatory         boolean not null default true,
  exposure_amount   numeric(18,2) check (exposure_amount >= 0),
  exposure_currency text check (exposure_currency ~ '^[A-Z]{3}$'),
  status            text not null default 'draft' check (status in ('draft','pending_validation','active','suspended','superseded','retired','not_applicable')),
  version           integer not null default 1,
  submitted_by      uuid references public.profiles(id),
  approved_by       uuid references public.profiles(id),
  approved_at       timestamptz,
  review_required   boolean not null default false,
  review_reason     text,
  status_reason     text,
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  check (exposure_amount is null or exposure_currency is not null),
  check (effective_to is null or effective_from is null or effective_to >= effective_from),
  check (deputy_id is null or deputy_id <> owner_id)
);
create index if not exists cmp_obligations_owner on public.cmp_obligations (owner_id);
create index if not exists cmp_obligations_dept on public.cmp_obligations (tenant_id, department, status);

create table if not exists public.cmp_obligation_clauses (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  obligation_id uuid not null references public.cmp_obligations(id) on delete cascade,
  clause_id     uuid not null references public.cmp_source_clauses(id),
  created_by    uuid references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (obligation_id, clause_id)
);

create table if not exists public.cmp_obligation_versions (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  obligation_id uuid not null references public.cmp_obligations(id) on delete cascade,
  version       integer not null,
  snapshot      jsonb not null,
  approved_by   uuid references public.profiles(id),
  approved_at   timestamptz not null default now(),
  unique (obligation_id, version)
);

-- ---------------------------------------------------------------------------
-- Occurrences, submissions and evidence
-- ---------------------------------------------------------------------------
create table if not exists public.cmp_occurrences (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  obligation_id  uuid not null references public.cmp_obligations(id) on delete cascade,
  version        integer not null,
  period_key     text not null,
  period_label   text not null,
  original_due   date not null,
  due_date       date not null,
  status         text not null default 'scheduled' check (status in ('scheduled','in_progress','submitted','rejected','verified','non_compliant','remediated','cancelled')),
  completed_on   date,
  completed_late boolean,
  verified_by    uuid references public.profiles(id),
  verified_at    timestamptz,
  note           text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (obligation_id, period_key)
);
create index if not exists cmp_occurrences_due on public.cmp_occurrences (tenant_id, due_date) where status in ('scheduled','in_progress','submitted','rejected');

create table if not exists public.cmp_submissions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  occurrence_id   uuid not null references public.cmp_occurrences(id) on delete cascade,
  note            text,
  status          text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_by    uuid not null references public.profiles(id) default auth.uid(),
  submitted_at    timestamptz not null default now(),
  decided_by      uuid references public.profiles(id),
  decided_at      timestamptz,
  decision_reason text,
  check (decided_by is null or decided_by <> submitted_by),
  check (status <> 'rejected' or length(trim(coalesce(decision_reason, ''))) > 0)
);
create index if not exists cmp_submissions_occ on public.cmp_submissions (occurrence_id, submitted_at desc);

insert into storage.buckets (id, name, public, file_size_limit)
values ('compliance-docs', 'compliance-docs', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- Evidence and source documents: a file (hashed on the server) or a reference link.
create table if not exists public.cmp_files (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  container         text not null check (container in ('submission','source')),
  container_id      uuid not null,
  kind              text not null default 'file' check (kind in ('file','link')),
  storage_path      text unique,
  original_filename text,
  mime_type         text,
  size_bytes        bigint check (size_bytes > 0),
  sha256            text check (sha256 ~ '^[0-9a-f]{64}$'),
  link_url          text,
  reference         text,
  uploaded_by       uuid not null references public.profiles(id) default auth.uid(),
  uploaded_at       timestamptz not null default now(),
  check ((kind = 'file' and storage_path is not null and sha256 is not null) or (kind = 'link' and (link_url is not null or reference is not null)))
);
create index if not exists cmp_files_container on public.cmp_files (container, container_id, uploaded_at);

create table if not exists public.cmp_file_events (
  id        bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  file_id   uuid not null references public.cmp_files(id) on delete cascade,
  event     text not null check (event in ('upload','download','preview')),
  detail    text,
  actor_id  uuid references public.profiles(id),
  at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Who may see / work on what
-- ---------------------------------------------------------------------------
create or replace function public.cmp_obligation_row_visible(o public.cmp_obligations)
returns boolean language sql stable security definer set search_path = public as $$
  select o.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    public.cmp_level('obligations.view') = 'all'
    or (public.cmp_level('obligations.view') = 'assigned'
        and ((select auth.uid()) in (o.owner_id, o.deputy_id, o.reviewer_id, o.created_by)
             or o.department = any (public.cmp_my_departments())))
  );
$$;

create or replace function public.cmp_obligation_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_obligation_row_visible(o) from public.cmp_obligations o where o.id = p_id), false);
$$;

create or replace function public.cmp_obligation_editable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.cmp_obligations o
    where o.id = p_id and public.cmp_obligation_row_visible(o)
      and (public.cmp_level('obligations.edit') = 'all'
           or (public.cmp_level('obligations.edit') = 'assigned'
               and (o.department = any (public.cmp_my_departments()) or o.created_by = (select auth.uid())))));
$$;

-- The owner or deputy of the obligation (or a coordinator) works on its occurrences.
create or replace function public.cmp_occurrence_actor(p_occurrence uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.cmp_occurrences c join public.cmp_obligations o on o.id = c.obligation_id
    where c.id = p_occurrence and public.cmp_obligation_row_visible(o)
      and ((select auth.uid()) in (o.owner_id, o.deputy_id) or public.cmp_level('obligations.approve') = 'all'));
$$;

create or replace function public.cmp_occurrence_visible(p_occurrence uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_occurrences c where c.id = p_occurrence and public.cmp_obligation_visible(c.obligation_id));
$$;

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------
create or replace function public.cmp_sources_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'SRC');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'current';
    new.validated_by := null; new.validated_at := null;
    if public.cmp_level('sources.validate') = 'none' then new.applicability := 'pending'; new.interpretation := null; end if;
    if public.cmp_level('sources.validate') <> 'none' and new.applicability <> 'pending' then
      new.validated_by := (select auth.uid()); new.validated_at := now();
    end if;
    if new.supersedes_id is not null then
      update public.cmp_sources set status = 'superseded' where id = new.supersedes_id and tenant_id = new.tenant_id;
      -- Every obligation built on the earlier version is flagged for review.
      update public.cmp_obligations o set review_required = true, review_reason = 'Source amended: ' || new.title || ' (' || new.version_label || ')'
      where o.id in (select oc.obligation_id from public.cmp_obligation_clauses oc join public.cmp_source_clauses sc on sc.id = oc.clause_id where sc.source_id = new.supersedes_id)
        and o.status in ('draft','pending_validation','active','suspended');
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Sources are kept; mark them repealed or supersede them.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  -- BR-11: applicability and interpretation are decided by qualified approvers only.
  if (new.applicability, new.interpretation) is distinct from (old.applicability, old.interpretation) then
    if public.cmp_level('sources.validate') = 'none' then raise exception 'Applicability and interpretation are approved by Legal (source validation right).'; end if;
    new.validated_by := (select auth.uid()); new.validated_at := now();
  elsif (new.validated_by, new.validated_at) is distinct from (old.validated_by, old.validated_at) then
    raise exception 'Not allowed.';
  end if;
  return new;
end $$;
drop trigger if exists cmp_sources_guard on public.cmp_sources;
create trigger cmp_sources_guard before insert or update or delete on public.cmp_sources for each row execute function public.cmp_sources_guard();

create or replace function public.cmp_obligations_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare material boolean;
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'OBL');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'draft'; new.version := 1; new.approved_by := null; new.approved_at := null; new.submitted_by := null;
    new.review_required := false; new.review_reason := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'draft' and old.version = 1 and not exists (select 1 from public.cmp_occurrences where obligation_id = old.id) then return old; end if;
    raise exception 'Obligations are kept; retire them instead.';
  end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  if (new.status, new.version, new.approved_by, new.approved_at, new.submitted_by) is distinct from (old.status, old.version, old.approved_by, old.approved_at, old.submitted_by) then
    raise exception 'Change the status of an obligation with its workflow step.';
  end if;
  -- A material change to an approved obligation goes back for validation (new version).
  material := (new.title, new.frequency, new.first_due, new.effective_from, new.effective_to, new.owner_id, new.deputy_id, new.reviewer_id, new.severity, new.mandatory, new.evidence_criteria, new.department, new.category)
              is distinct from (old.title, old.frequency, old.first_due, old.effective_from, old.effective_to, old.owner_id, old.deputy_id, old.reviewer_id, old.severity, old.mandatory, old.evidence_criteria, old.department, old.category);
  if material and old.status in ('active','suspended') then
    new.status := 'pending_validation';
    new.submitted_by := (select auth.uid());
    new.status_reason := 'Changed after approval: awaiting validation of version ' || (old.version + 1);
  elsif material and old.status not in ('draft','pending_validation') then
    raise exception 'This obligation can no longer be changed.';
  end if;
  return new;
end $$;
drop trigger if exists cmp_obligations_guard on public.cmp_obligations;
create trigger cmp_obligations_guard before insert or update or delete on public.cmp_obligations for each row execute function public.cmp_obligations_guard();

create or replace function public.cmp_occurrences_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Occurrences are kept.'; end if;
  if new.original_due <> old.original_due or new.obligation_id <> old.obligation_id then
    raise exception 'The original deadline of an occurrence never changes.';
  end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  if new.period_key <> old.period_key then raise exception 'Not allowed.'; end if;
  -- Without the workflow, only "started" may be recorded, and only by its owner, deputy or a coordinator.
  if new.status <> old.status and not (old.status in ('scheduled','rejected') and new.status = 'in_progress') then
    raise exception 'Submit evidence or have it verified to move this activity on.';
  end if;
  if (new.due_date, new.completed_on, new.completed_late, new.verified_by, new.verified_at, new.version)
     is distinct from (old.due_date, old.completed_on, old.completed_late, old.verified_by, old.verified_at, old.version) then
    raise exception 'Not allowed.';
  end if;
  return new;
end $$;
drop trigger if exists cmp_occurrences_guard on public.cmp_occurrences;
create trigger cmp_occurrences_guard before update or delete on public.cmp_occurrences for each row execute function public.cmp_occurrences_guard();

create or replace function public.cmp_history_locked() returns trigger
language plpgsql as $$
begin
  raise exception 'MyCompliance history cannot be changed or deleted.';
end $$;

-- ---------------------------------------------------------------------------
-- Occurrence generation (idempotent: one per obligation and period)
-- ---------------------------------------------------------------------------
create or replace function public.cmp_period(p_frequency text, p_due date, p_n integer)
returns table (period_key text, period_label text) language sql immutable as $$
  select case p_frequency
           when 'once' then 'ONCE'
           when 'daily' then to_char(p_due, 'YYYY-MM-DD')
           when 'weekly' then to_char(p_due, 'IYYY-"W"IW')
           when 'monthly' then to_char(p_due, 'YYYY-MM')
           when 'quarterly' then to_char(p_due, 'YYYY-"Q"Q')
           when 'semiannual' then to_char(p_due, 'YYYY') || '-H' || case when extract(month from p_due) <= 6 then '1' else '2' end
           when 'annual' then to_char(p_due, 'YYYY')
           else 'EV-' || to_char(p_due, 'YYYY-MM-DD') || '-' || p_n end,
         case p_frequency
           when 'once' then 'One-off'
           when 'daily' then to_char(p_due, 'DD Mon YYYY')
           when 'weekly' then 'Week ' || to_char(p_due, 'IW IYYY')
           when 'monthly' then to_char(p_due, 'FMMonth YYYY')
           when 'quarterly' then 'Q' || to_char(p_due, 'Q YYYY')
           when 'semiannual' then 'H' || case when extract(month from p_due) <= 6 then '1' else '2' end || ' ' || to_char(p_due, 'YYYY')
           when 'annual' then to_char(p_due, 'YYYY')
           else 'Event of ' || to_char(p_due, 'DD Mon YYYY') end;
$$;

create or replace function public.cmp_generate_occurrences(p_obligation uuid, p_until date)
returns integer language plpgsql security definer set search_path = public as $$
declare o record; d date; i integer := 0; n integer := 0; step interval; added integer; k record; lim date;
begin
  select * into o from public.cmp_obligations where id = p_obligation;
  if o.id is null or o.status <> 'active' or o.first_due is null or o.frequency = 'event' then return 0; end if;
  lim := least(p_until, coalesce(o.effective_to, p_until));
  step := case o.frequency when 'daily' then interval '1 day' when 'weekly' then interval '7 days' when 'monthly' then interval '1 month'
                           when 'quarterly' then interval '3 months' when 'semiannual' then interval '6 months' when 'annual' then interval '1 year' else null end;
  loop
    d := case when step is null then o.first_due else (o.first_due + step * i)::date end;
    exit when d > lim or i > 1000;
    if o.effective_from is null or d >= o.effective_from then
      select * into k from public.cmp_period(o.frequency, d, i);
      insert into public.cmp_occurrences (tenant_id, obligation_id, version, period_key, period_label, original_due, due_date)
      values (o.tenant_id, o.id, o.version, k.period_key, k.period_label, d, d)
      on conflict (obligation_id, period_key) do nothing;
      get diagnostics added = row_count;
      n := n + added;
    end if;
    exit when step is null;
    i := i + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_generate_occurrences(uuid, date) from public, anon, authenticated;

-- Daily run: keep every active obligation scheduled over the horizon.
create or replace function public.cmp_generate_all(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; o record;
begin
  for o in select x.id, s.horizon_months from public.cmp_obligations x join public.cmp_settings s on s.tenant_id = x.tenant_id where x.status = 'active' loop
    n := n + public.cmp_generate_occurrences(o.id, (p_today + make_interval(months => o.horizon_months))::date);
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_generate_all(date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Obligation workflow
-- ---------------------------------------------------------------------------
create or replace function public.cmp_transition(p_obligation uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.cmp_obligations; me uuid := (select auth.uid()); horizon integer;
begin
  select * into o from public.cmp_obligations where id = p_obligation for update;
  if o.id is null or not public.cmp_obligation_row_visible(o) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_action = 'submit' then
    if not public.cmp_obligation_editable(o.id) then raise exception 'Not allowed.'; end if;
    if o.status <> 'draft' then raise exception 'Only a draft is submitted for validation.'; end if;
    update public.cmp_obligations set status = 'pending_validation', submitted_by = me, status_reason = null where id = o.id;
  elsif p_action in ('approve','reject') then
    if public.cmp_level('obligations.approve') = 'none' then raise exception 'Validating obligations needs approval rights.'; end if;
    if o.status <> 'pending_validation' then raise exception 'Nothing to validate.'; end if;
    if p_action = 'reject' then
      if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason.'; end if;
      -- Back to the editor; activities already generated stay as they are.
      update public.cmp_obligations set status = 'draft', status_reason = 'Returned: ' || trim(p_reason) where id = o.id;
    else
      -- BR-01: owner, schedule and at least one clause of a validated, current source.
      if o.owner_id is null then raise exception 'Assign the owner before approval.'; end if;
      if o.frequency <> 'event' and o.first_due is null then raise exception 'Set the first due date before approval.'; end if;
      if not exists (select 1 from public.cmp_obligation_clauses oc join public.cmp_source_clauses sc on sc.id = oc.clause_id join public.cmp_sources s on s.id = sc.source_id
                     where oc.obligation_id = o.id and s.validated_at is not null and s.applicability in ('applicable','partially_applicable')) then
        raise exception 'Link at least one clause of a source that Legal has validated as applicable.';
      end if;
      update public.cmp_obligations
         set status = 'active', version = case when o.approved_at is null then o.version else o.version + 1 end,
             approved_by = me, approved_at = now(), review_required = false, review_reason = null, status_reason = null
       where id = o.id;
      insert into public.cmp_obligation_versions (tenant_id, obligation_id, version, snapshot, approved_by)
      select o.tenant_id, o.id, x.version, to_jsonb(x) - 'updated_at', me from public.cmp_obligations x where x.id = o.id;
      -- A new version replaces future activities that have not started; history stays.
      if o.approved_at is not null then
        update public.cmp_occurrences set status = 'cancelled', note = 'Replaced by version ' || (o.version + 1)
        where obligation_id = o.id and status = 'scheduled' and due_date >= (now() at time zone 'Africa/Douala')::date
          and not exists (select 1 from public.cmp_submissions s where s.occurrence_id = cmp_occurrences.id);
      end if;
      select horizon_months into horizon from public.cmp_settings where tenant_id = o.tenant_id;
      perform public.cmp_generate_occurrences_versioned(o.id, ((now() at time zone 'Africa/Douala')::date + make_interval(months => coalesce(horizon, 12)))::date);
    end if;
  elsif p_action in ('suspend','reinstate') then
    if public.cmp_level('obligations.approve') = 'none' then raise exception 'Needs approval rights.'; end if;
    if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason.'; end if;
    if p_action = 'suspend' and o.status <> 'active' then raise exception 'Only an active obligation is suspended.'; end if;
    if p_action = 'reinstate' and o.status <> 'suspended' then raise exception 'Not suspended.'; end if;
    update public.cmp_obligations set status = case p_action when 'suspend' then 'suspended' else 'active' end, status_reason = trim(p_reason) where id = o.id;
  elsif p_action = 'retire' then
    if public.cmp_level('obligations.approve') = 'none' then raise exception 'Retiring needs approval rights.'; end if;
    if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the reason.'; end if;
    if o.status in ('retired','superseded','not_applicable') then raise exception 'Already closed.'; end if;
    update public.cmp_obligations set status = 'retired', status_reason = trim(p_reason) where id = o.id;
    -- BR-09: future activities not yet started are cancelled; history stays.
    update public.cmp_occurrences set status = 'cancelled', note = 'Obligation retired'
    where obligation_id = o.id and status = 'scheduled' and due_date >= (now() at time zone 'Africa/Douala')::date
      and not exists (select 1 from public.cmp_submissions s where s.occurrence_id = cmp_occurrences.id);
  elsif p_action = 'not_applicable' then
    -- BR-11: a non-applicability decision needs qualified (Legal) approval.
    if public.cmp_level('sources.validate') = 'none' then raise exception 'A not-applicable decision is approved by Legal.'; end if;
    if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the legal basis.'; end if;
    if o.status in ('retired','superseded','not_applicable') then raise exception 'Already closed.'; end if;
    update public.cmp_obligations set status = 'not_applicable', status_reason = trim(p_reason) where id = o.id;
    update public.cmp_occurrences set status = 'cancelled', note = 'Not applicable'
    where obligation_id = o.id and status = 'scheduled' and due_date >= (now() at time zone 'Africa/Douala')::date
      and not exists (select 1 from public.cmp_submissions s where s.occurrence_id = cmp_occurrences.id);
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_obligations', o.id::text, o.ref, p_action || coalesce(': ' || nullif(trim(coalesce(p_reason, '')), ''), ''));
end $$;

-- Generation after a new version: a period already done or under way keeps its
-- occurrence; a period whose old occurrence was cancelled gets the new version's.
create or replace function public.cmp_generate_occurrences_versioned(p_obligation uuid, p_until date)
returns integer language plpgsql security definer set search_path = public as $$
declare o record; d date; i integer := 0; n integer := 0; step interval; k record; lim date; added integer;
begin
  select * into o from public.cmp_obligations where id = p_obligation;
  if o.id is null or o.status <> 'active' or o.first_due is null or o.frequency = 'event' then return 0; end if;
  lim := least(p_until, coalesce(o.effective_to, p_until));
  step := case o.frequency when 'daily' then interval '1 day' when 'weekly' then interval '7 days' when 'monthly' then interval '1 month'
                           when 'quarterly' then interval '3 months' when 'semiannual' then interval '6 months' when 'annual' then interval '1 year' else null end;
  loop
    d := case when step is null then o.first_due else (o.first_due + step * i)::date end;
    exit when d > lim or i > 1000;
    if o.effective_from is null or d >= o.effective_from then
      select * into k from public.cmp_period(o.frequency, d, i);
      -- A cancelled earlier-version occurrence of the same period is superseded by the new one.
      update public.cmp_occurrences set period_key = period_key || '~v' || version
      where obligation_id = o.id and period_key = k.period_key and status = 'cancelled' and version < o.version;
      insert into public.cmp_occurrences (tenant_id, obligation_id, version, period_key, period_label, original_due, due_date)
      values (o.tenant_id, o.id, o.version, k.period_key, k.period_label, d, d)
      on conflict (obligation_id, period_key) do nothing;
      get diagnostics added = row_count;
      n := n + added;
    end if;
    exit when step is null;
    i := i + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_generate_occurrences_versioned(uuid, date) from public, anon, authenticated;

-- Event-triggered obligations: an activity is created when the event happens.
create or replace function public.cmp_add_event_occurrence(p_obligation uuid, p_due date, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare o public.cmp_obligations; k record; n integer; oid uuid;
begin
  select * into o from public.cmp_obligations where id = p_obligation;
  if o.id is null or not public.cmp_obligation_row_visible(o) then raise exception 'Not allowed.'; end if;
  if o.status <> 'active' then raise exception 'The obligation is not active.'; end if;
  if not ((select auth.uid()) in (o.owner_id, o.deputy_id) or public.cmp_level('obligations.approve') = 'all' or public.cmp_obligation_editable(o.id)) then raise exception 'Not allowed.'; end if;
  if p_due is null then raise exception 'Give the due date.'; end if;
  select count(*) into n from public.cmp_occurrences where obligation_id = o.id;
  select * into k from public.cmp_period('event', p_due, n + 1);
  insert into public.cmp_occurrences (tenant_id, obligation_id, version, period_key, period_label, original_due, due_date, note)
  values (o.tenant_id, o.id, o.version, k.period_key, k.period_label, p_due, p_due, nullif(trim(coalesce(p_note, '')), ''))
  returning id into oid;
  return oid;
end $$;

-- ---------------------------------------------------------------------------
-- Submissions and verification
-- ---------------------------------------------------------------------------
create or replace function public.cmp_submissions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if tg_op = 'INSERT' then
    select * into c from public.cmp_occurrences where id = new.occurrence_id for update;
    if not public.cmp_occurrence_actor(new.occurrence_id) then raise exception 'Only the owner, the deputy or a coordinator submits for this activity.'; end if;
    if c.status not in ('scheduled','in_progress','rejected') then raise exception 'This activity is not open for submission.'; end if;
    if exists (select 1 from public.cmp_submissions where occurrence_id = new.occurrence_id and status = 'pending') then raise exception 'A submission is already awaiting verification.'; end if;
    new.submitted_by := coalesce((select auth.uid()), new.submitted_by);
    new.submitted_at := now(); new.status := 'pending'; new.decided_by := null; new.decided_at := null; new.decision_reason := null;
    perform set_config('cmp.transition', 'on', true);
    update public.cmp_occurrences set status = 'submitted' where id = new.occurrence_id;
    perform set_config('cmp.transition', 'off', true);
    return new;
  end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  raise exception 'Submissions are decided through verification and are otherwise kept as submitted.';
end $$;
drop trigger if exists cmp_submissions_guard on public.cmp_submissions;
create trigger cmp_submissions_guard before insert or update or delete on public.cmp_submissions for each row execute function public.cmp_submissions_guard();

-- Withdraw a pending submission to add evidence (the submitter or deputy/owner).
create or replace function public.cmp_withdraw_submission(p_submission uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select * into s from public.cmp_submissions where id = p_submission;
  if s.id is null or s.status <> 'pending' or not public.cmp_occurrence_actor(s.occurrence_id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_submissions set status = 'rejected', decided_by = null, decided_at = now(), decision_reason = 'Withdrawn by ' || coalesce((select full_name from public.profiles where id = (select auth.uid())), 'the submitter') where id = s.id;
  update public.cmp_occurrences set status = 'in_progress' where id = s.occurrence_id;
  perform set_config('cmp.transition', 'off', true);
end $$;

-- Independent verification (BR-04): not the submitter; on critical obligations not the owner or deputy.
create or replace function public.cmp_verify(p_submission uuid, p_decision text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s record; c record; o public.cmp_obligations; me uuid := (select auth.uid()); lvl text := public.cmp_level('evidence.verify'); done date;
begin
  select * into s from public.cmp_submissions where id = p_submission for update;
  if s.id is null then raise exception 'Not allowed.'; end if;
  select * into c from public.cmp_occurrences where id = s.occurrence_id for update;
  select * into o from public.cmp_obligations where id = c.obligation_id;
  if not public.cmp_obligation_row_visible(o) or not (lvl = 'all' or (lvl = 'assigned' and o.reviewer_id = me)) then
    raise exception 'Verifying needs the reviewer role for this obligation.';
  end if;
  if s.status <> 'pending' then raise exception 'Already decided.'; end if;
  if s.submitted_by = me then raise exception 'You submitted this evidence; another reviewer verifies it.'; end if;
  if o.severity = 'critical' and me in (o.owner_id, o.deputy_id) then raise exception 'On a critical obligation the owner and deputy cannot verify.'; end if;
  if p_decision not in ('approve','reject') then raise exception 'Unknown decision.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_decision = 'reject' then
    if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Say what is missing or wrong.'; end if;
    update public.cmp_submissions set status = 'rejected', decided_by = me, decided_at = now(), decision_reason = trim(p_reason) where id = s.id;
    update public.cmp_occurrences set status = 'rejected' where id = c.id;
  else
    if not exists (select 1 from public.cmp_files f where f.container = 'submission' and f.container_id = s.id) then
      raise exception 'There is no evidence on this submission.';
    end if;
    done := (s.submitted_at at time zone 'Africa/Douala')::date;
    update public.cmp_submissions set status = 'approved', decided_by = me, decided_at = now(), decision_reason = nullif(trim(coalesce(p_reason, '')), '') where id = s.id;
    -- BR-05: lateness is measured against the ORIGINAL approved deadline and stays recorded.
    update public.cmp_occurrences set status = 'verified', completed_on = done, completed_late = done > c.original_due, verified_by = me, verified_at = now() where id = c.id;
  end if;
  perform set_config('cmp.transition', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- Files (evidence and source texts)
-- ---------------------------------------------------------------------------
create or replace function public.cmp_file_visible(f public.cmp_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.cmp_is_member() and case f.container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = f.container_id and public.cmp_occurrence_visible(s.occurrence_id))
    when 'source' then public.cmp_level('sources.view') <> 'none'
    else false end;
$$;

create or replace function public.cmp_file_can_add(p_container text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_is_member() and case p_container
    when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = p_id and s.status = 'pending' and public.cmp_occurrence_actor(s.occurrence_id))
    when 'source' then public.cmp_level('sources.manage') <> 'none'
    else false end;
$$;

create or replace function public.cmp_add_file(p_container text, p_id uuid, p_path text, p_filename text, p_mime text, p_size bigint, p_sha256 text)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.current_tenant_id(); fid uuid;
begin
  if not public.cmp_file_can_add(p_container, p_id) then raise exception 'Not allowed.'; end if;
  if p_path not like t || '/' || p_container || '/' || p_id || '/%' then raise exception 'Unexpected storage location.'; end if;
  insert into public.cmp_files (tenant_id, container, container_id, kind, storage_path, original_filename, mime_type, size_bytes, sha256)
  values (t, p_container, p_id, 'file', p_path, left(p_filename, 300), left(p_mime, 120), p_size, lower(p_sha256)) returning id into fid;
  insert into public.cmp_file_events (tenant_id, file_id, event, detail, actor_id) values (t, fid, 'upload', p_filename || ' · sha256 ' || lower(p_sha256), (select auth.uid()));
  return fid;
end $$;

create or replace function public.cmp_add_link(p_container text, p_id uuid, p_url text, p_reference text)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.current_tenant_id(); fid uuid;
begin
  if not public.cmp_file_can_add(p_container, p_id) then raise exception 'Not allowed.'; end if;
  if nullif(trim(coalesce(p_url, '')), '') is null and nullif(trim(coalesce(p_reference, '')), '') is null then raise exception 'Give the link or the document reference.'; end if;
  if p_url is not null and trim(p_url) <> '' and trim(p_url) !~* '^https://' then raise exception 'Links must start with https://'; end if;
  insert into public.cmp_files (tenant_id, container, container_id, kind, link_url, reference)
  values (t, p_container, p_id, 'link', nullif(trim(coalesce(p_url, '')), ''), nullif(trim(coalesce(p_reference, '')), '')) returning id into fid;
  return fid;
end $$;

create or replace function public.cmp_file_event(p_file uuid, p_event text)
returns void language plpgsql security definer set search_path = public as $$
declare f public.cmp_files;
begin
  select * into f from public.cmp_files where id = p_file;
  if f.id is null or not public.cmp_file_visible(f) or p_event not in ('download','preview') then raise exception 'Not allowed.'; end if;
  insert into public.cmp_file_events (tenant_id, file_id, event, detail, actor_id) values (f.tenant_id, f.id, p_event, f.original_filename, (select auth.uid()));
end $$;

drop trigger if exists cmp_files_lock on public.cmp_files;
create trigger cmp_files_lock before update or delete on public.cmp_files for each row execute function public.cmp_history_locked();
drop trigger if exists cmp_file_events_lock on public.cmp_file_events;
create trigger cmp_file_events_lock before update or delete on public.cmp_file_events for each row execute function public.cmp_history_locked();
drop trigger if exists cmp_versions_lock on public.cmp_obligation_versions;
create trigger cmp_versions_lock before update or delete on public.cmp_obligation_versions for each row execute function public.cmp_history_locked();

-- ---------------------------------------------------------------------------
-- Notifications: new submission → reviewer; decision → owner and deputy
-- ---------------------------------------------------------------------------
create or replace function public.cmp_submission_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare o record; c record; who uuid;
begin
  select * into c from public.cmp_occurrences where id = new.occurrence_id;
  select * into o from public.cmp_obligations where id = c.obligation_id;
  if tg_op = 'INSERT' then
    for who in
      select o.reviewer_id where o.reviewer_id is not null
      union
      select a.profile_id from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
      where o.reviewer_id is null and a.tenant_id = o.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
        and r.permissions ->> 'evidence.verify' = 'all'
    loop
      if who <> new.submitted_by then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
        values (o.tenant_id, who, 'approval', 'Evidence to verify: ' || o.ref || ' · ' || c.period_label, 'Open MyCompliance to verify or reject it.', '/compliance/occurrences/' || c.id, 'compliance', 'cmp:verify:' || new.id);
      end if;
    end loop;
  elsif new.status <> old.status and new.decided_by is not null then
    for who in select x from unnest(array[o.owner_id, o.deputy_id]) x where x is not null loop
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
      values (o.tenant_id, who, 'approval',
              case new.status when 'approved' then 'Evidence verified: ' else 'Evidence REJECTED: ' end || o.ref || ' · ' || c.period_label,
              case new.status when 'approved' then 'The activity is complete.' else 'Reason: ' || left(coalesce(new.decision_reason, ''), 200) end,
              '/compliance/occurrences/' || c.id, 'compliance', 'cmp:decision:' || new.id);
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists cmp_submission_notify on public.cmp_submissions;
create trigger cmp_submission_notify after insert or update on public.cmp_submissions for each row execute function public.cmp_submission_notify();

-- ---------------------------------------------------------------------------
-- Daily reminders: owner and deputy before the due date; overdue to the
-- department's managers and Compliance; critical overdue to executives.
-- ---------------------------------------------------------------------------
create or replace function public.cmp_send_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; who uuid; days integer; v_ref text; wk text := to_char(p_today, 'IYYY-IW');
begin
  for r in
    select c.id, c.due_date, c.period_label, o.ref, o.title, o.owner_id, o.deputy_id, o.department, o.severity, o.tenant_id, s.reminder_days
    from public.cmp_occurrences c join public.cmp_obligations o on o.id = c.obligation_id join public.cmp_settings s on s.tenant_id = o.tenant_id
    where c.status in ('scheduled','in_progress','rejected') and o.status = 'active'
  loop
    days := r.due_date - p_today;
    if days >= 0 and (days = any (r.reminder_days) or days = 0) then
      for who in select x from unnest(array[r.owner_id, r.deputy_id]) x where x is not null loop
        v_ref := 'cmp:due:' || r.id || ':' || r.due_date || ':' || days;
        if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (r.tenant_id, who, 'approval', r.ref || ' · ' || r.period_label || case when days = 0 then ' is due today' else ' due in ' || days || ' day' || case when days = 1 then '' else 's' end end,
                  'Submit the evidence in MyCompliance.', '/compliance/occurrences/' || r.id, 'compliance', v_ref, r.due_date);
          n := n + 1;
        end if;
      end loop;
    elsif days < 0 then
      for who in
        select x from unnest(array[r.owner_id, r.deputy_id]) x where x is not null
        union
        select a.profile_id from public.cmp_access a join public.cmp_roles ro on ro.tenant_id = a.tenant_id and ro.key = a.role_key
        where a.tenant_id = r.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
          and (ro.permissions ->> 'obligations.approve' = 'all'
               or (ro.key = 'department_manager' and r.department = any (a.departments))
               or (r.severity = 'critical' and ro.permissions ->> 'escalation.receive' = 'all'))
      loop
        v_ref := 'cmp:overdue:' || r.id || ':' || wk;
        if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (r.tenant_id, who, 'approval', case when r.severity = 'critical' then 'CRITICAL OVERDUE: ' else 'OVERDUE: ' end || r.ref || ' · ' || r.period_label,
                  'Past due by ' || (-days) || ' day' || case when days = -1 then '' else 's' end || '.', '/compliance/occurrences/' || r.id, 'compliance', v_ref, r.due_date);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_send_reminders(date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS, audit, timestamps
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['cmp_roles','cmp_access','cmp_settings','cmp_sources','cmp_source_clauses','cmp_obligations','cmp_obligation_clauses','cmp_obligation_versions','cmp_occurrences','cmp_submissions','cmp_files','cmp_file_events','cmp_counters'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array array['cmp_roles','cmp_access','cmp_settings','cmp_sources','cmp_source_clauses','cmp_obligations','cmp_obligation_clauses','cmp_occurrences','cmp_submissions','cmp_files'] loop
    execute format('drop trigger if exists zz_cmp_audit on public.%I', t);
    execute format('create trigger zz_cmp_audit after insert or update or delete on public.%I for each row execute function public.cmp_audit_row()', t);
  end loop;
  foreach t in array array['cmp_roles','cmp_settings','cmp_sources','cmp_obligations','cmp_occurrences'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

create policy cmp_audit_select on public.cmp_audit_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('log.view') = 'all');
alter table public.cmp_audit_events enable row level security;

create policy cmp_roles_select on public.cmp_roles for select to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member());
create policy cmp_roles_write on public.cmp_roles for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('access.manage') = 'all');
create policy cmp_access_select on public.cmp_access for select to authenticated
  using (tenant_id = public.current_tenant_id() and (profile_id = (select auth.uid()) or public.cmp_level('access.manage') = 'all'));
create policy cmp_access_write on public.cmp_access for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('access.manage') = 'all');
create policy cmp_settings_select on public.cmp_settings for select to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member());
create policy cmp_settings_write on public.cmp_settings for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('access.manage') = 'all')
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('access.manage') = 'all');

create policy cmp_sources_select on public.cmp_sources for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('sources.view') <> 'none');
create policy cmp_sources_insert on public.cmp_sources for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('sources.manage') <> 'none');
create policy cmp_sources_update on public.cmp_sources for update to authenticated
  using (tenant_id = public.current_tenant_id() and (public.cmp_level('sources.manage') <> 'none' or public.cmp_level('sources.validate') <> 'none'))
  with check (tenant_id = public.current_tenant_id());
create policy cmp_clauses_select on public.cmp_source_clauses for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('sources.view') <> 'none');
create policy cmp_clauses_write on public.cmp_source_clauses for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_level('sources.manage') <> 'none');
create policy cmp_clauses_update on public.cmp_source_clauses for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_level('sources.manage') <> 'none') with check (tenant_id = public.current_tenant_id());

create policy cmp_obligations_select on public.cmp_obligations for select to authenticated using (public.cmp_obligation_row_visible(cmp_obligations));
create policy cmp_obligations_insert on public.cmp_obligations for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_is_member()
              and (public.cmp_level('obligations.edit') = 'all'
                   or (public.cmp_level('obligations.edit') = 'assigned' and department = any (public.cmp_my_departments()))));
create policy cmp_obligations_update on public.cmp_obligations for update to authenticated
  using (public.cmp_obligation_editable(id)) with check (tenant_id = public.current_tenant_id());
create policy cmp_obligations_delete on public.cmp_obligations for delete to authenticated
  using (public.cmp_obligation_editable(id) and status = 'draft');

create policy cmp_obl_clauses_select on public.cmp_obligation_clauses for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_obligation_visible(obligation_id));
create policy cmp_obl_clauses_insert on public.cmp_obligation_clauses for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_obligation_editable(obligation_id));
create policy cmp_obl_clauses_delete on public.cmp_obligation_clauses for delete to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_obligation_editable(obligation_id)
         and exists (select 1 from public.cmp_obligations o where o.id = obligation_id and o.status in ('draft','pending_validation')));
create policy cmp_versions_select on public.cmp_obligation_versions for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_obligation_visible(obligation_id));

create policy cmp_occurrences_select on public.cmp_occurrences for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_obligation_visible(obligation_id));
create policy cmp_occurrences_update on public.cmp_occurrences for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_occurrence_actor(id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_submissions_select on public.cmp_submissions for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_occurrence_visible(occurrence_id));
create policy cmp_submissions_insert on public.cmp_submissions for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and submitted_by = (select auth.uid()) and public.cmp_occurrence_actor(occurrence_id));

create policy cmp_files_select on public.cmp_files for select to authenticated using (public.cmp_file_visible(cmp_files));
create policy cmp_file_events_select on public.cmp_file_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and exists (select 1 from public.cmp_files f where f.id = file_id));

-- People on the MyCompliance list, for owner / deputy / reviewer pickers.
create or replace function public.cmp_list_members()
returns table (profile_id uuid, name text, roles text[], departments text[])
language sql stable security definer set search_path = public as $$
  select a.profile_id, coalesce(p.full_name, p.email, '—'), array_agg(distinct a.role_key order by a.role_key),
         coalesce(array_agg(distinct d) filter (where d is not null), array[]::text[])
  from public.cmp_access a
  join public.profiles p on p.id = a.profile_id
  left join lateral unnest(a.departments) d on true
  where a.tenant_id = public.current_tenant_id()
    and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
    and public.cmp_is_member()
  group by a.profile_id, p.full_name, p.email
  order by 2;
$$;

-- Level of another member (e.g. "can this person verify?").
create or replace function public.cmp_level_of(p_profile uuid, cap text)
returns text language sql stable security definer set search_path = public as $$
  select case when not public.cmp_is_member() then 'none' else coalesce(
    (select l from (
       select r.permissions ->> cap as l
       from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
       where a.profile_id = p_profile and a.tenant_id = public.current_tenant_id()
         and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
     ) x where l in ('all','assigned') order by case l when 'all' then 1 else 2 end limit 1), 'none') end;
$$;

-- ---------------------------------------------------------------------------
-- Roles catalogue and seeding
-- ---------------------------------------------------------------------------
create or replace function public.cmp_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.cmp_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.cmp_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa) values
   (p_tenant, 'owner', 'MyCompliance owner', 'Full control, including the access list, settings and the audit trail.',
    '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","evidence.verify":"all","reports.view":"all","reports.export":"all","escalation.receive":"all","access.manage":"all","log.view":"all"}', true, false),
   (p_tenant, 'compliance_coordinator', 'Compliance coordinator', 'Approves the inventory, monitors and coordinates reviews.',
    '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","evidence.verify":"all","reports.view":"all","reports.export":"all"}', true, false),
   (p_tenant, 'legal_manager', 'Legal Manager', 'Validates source interpretation and applicability.',
    '{"obligations.view":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","reports.view":"all"}', true, false),
   (p_tenant, 'department_manager', 'Department manager', 'Approves ownership and monitors the departments named on the grant.',
    '{"obligations.view":"assigned","obligations.edit":"assigned","sources.view":"all","reports.view":"assigned"}', true, false),
   (p_tenant, 'obligation_owner', 'Obligation owner / deputy', 'Executes assigned activities and submits evidence.',
    '{"obligations.view":"assigned","sources.view":"all"}', true, false),
   (p_tenant, 'compliance_reviewer', 'Compliance reviewer', 'Verifies the evidence of the obligations they review; rejects with reason.',
    '{"obligations.view":"assigned","sources.view":"all","evidence.verify":"assigned"}', true, false),
   (p_tenant, 'finance_reviewer', 'Finance reviewer', 'Validates financial exposure and penalties.',
    '{"obligations.view":"all","sources.view":"all","reports.view":"all"}', true, false),
   (p_tenant, 'internal_auditor', 'Internal Auditor', 'Independent assurance: read-only, no operational ownership.',
    '{"obligations.view":"all","sources.view":"all","reports.view":"all","reports.export":"all"}', true, false),
   (p_tenant, 'executive', 'Executive sponsor', 'Aggregated indicators; critical escalations.',
    '{"reports.view":"all","escalation.receive":"all"}', true, false),
   (p_tenant, 'external_reviewer', 'External reviewer', 'Explicit, time-limited access to the obligations they review. Always requires MFA.',
    '{"obligations.view":"assigned","evidence.verify":"assigned"}', true, true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical configuration; no compliance content.', '{}', true, false)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.cmp_seed_tenant(uuid) from public, anon, authenticated;

-- External reviewers: grants end within a year.
create or replace function public.cmp_access_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role_key = 'external_reviewer' and new.revoked_at is null then
    if new.valid_until is null then raise exception 'External reviewer access must have an end date.'; end if;
    if new.valid_until > now() + interval '366 days' then raise exception 'External reviewer access is limited to one year at a time.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_access_guard on public.cmp_access;
create trigger cmp_access_guard before insert or update on public.cmp_access for each row execute function public.cmp_access_guard();

do $$
declare t record;
begin
  for t in select id from public.tenants loop
    perform public.cmp_seed_tenant(t.id);
  end loop;
end $$;
