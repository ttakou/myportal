-- MyGRC stage 3 — internal audit (specification §05, AUD-01..06).
--
-- Audit universe → annual plan (versioned, locked once approved) →
-- engagements through Planned … Closed → working papers with review notes
-- (audit team only, locked once signed off) → findings (all fields required
-- to release; management sees a finding only once released, and responds) →
-- final report (an immutable snapshot, distribution recorded).
--
-- Internal Audit stays independent: department users never see working
-- papers or unreleased findings, through the screens, the API or an export.
-- Everything is locked to the MyGRC access list and lands in the append-only
-- trail, as in stages 1 and 2.

-- Capabilities: audit.view (the workspace), audit.edit (do the audit),
-- audit.approve (approve the plan, sign off, issue the report),
-- findings.view / findings.respond (released findings, for management),
-- audit.reports (final reports, for executives).
update public.grc_roles r set permissions = r.permissions || x.p
from (values
  ('owner',              '{"audit.view":"all","audit.edit":"all","audit.approve":"all","findings.view":"all","findings.respond":"all","audit.reports":"all"}'::jsonb),
  ('executive',          '{"findings.view":"all","audit.reports":"all"}'::jsonb),
  ('risk_coordinator',   '{"findings.view":"all"}'::jsonb),
  ('department_manager', '{"findings.view":"scoped","findings.respond":"scoped"}'::jsonb),
  ('internal_auditor',   '{"audit.view":"all","audit.edit":"all","findings.view":"all","audit.reports":"all"}'::jsonb),
  ('reviewer',           '{"findings.view":"scoped"}'::jsonb)
) as x(k, p)
where r.key = x.k;

-- ---------------------------------------------------------------------------
-- Audit universe (AUD-01)
-- ---------------------------------------------------------------------------

create table if not exists public.grc_audit_universe (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  ref                text not null,
  name               text not null check (length(trim(name)) between 2 and 200),
  department         text not null,
  description        text,
  -- risk factors, 1 (low) .. 5 (high)
  inherent_risk      smallint not null default 3 check (inherent_risk between 1 and 5),
  control_concern    smallint not null default 3 check (control_concern between 1 and 5),
  change_level       smallint not null default 3 check (change_level between 1 and 5),
  financial_size     smallint not null default 3 check (financial_size between 1 and 5),
  priority_score     smallint generated always as (inherent_risk + control_concern + change_level + financial_size) stored,
  last_audit_date    date,
  frequency_months   smallint not null default 24 check (frequency_months between 6 and 72),
  coverage_note      text,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, ref)
);

-- ---------------------------------------------------------------------------
-- Annual plan (AUD-02)
-- ---------------------------------------------------------------------------

create table if not exists public.grc_audit_plans (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  year         smallint not null check (year between 2020 and 2100),
  version      smallint not null default 1,
  status       text not null default 'draft' check (status in ('draft','approved','superseded')),
  notes        text,
  change_reason text,
  approved_by  uuid references public.profiles(id),
  approved_at  timestamptz,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, year, version),
  check (status = 'draft' or approved_by is not null),
  check (version = 1 or length(trim(coalesce(change_reason, ''))) > 0)
);

-- ---------------------------------------------------------------------------
-- Engagements (AUD-03; lifecycle §05)
-- ---------------------------------------------------------------------------

create table if not exists public.grc_engagements (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  ref            text not null,
  plan_id        uuid references public.grc_audit_plans(id) on delete set null,
  universe_id    uuid references public.grc_audit_universe(id) on delete set null,
  title          text not null check (length(trim(title)) between 3 and 200),
  department     text not null,
  objective      text not null check (length(trim(objective)) > 0),
  scope          text,
  lead_id        uuid not null references public.profiles(id),
  reviewer_id    uuid references public.profiles(id),
  team_ids       uuid[] not null default '{}',
  auditee_id     uuid references public.profiles(id),
  planned_start  date,
  planned_end    date,
  status         text not null default 'planned'
                 check (status in ('planned','approved','preparation','fieldwork','review','draft_report','mgmt_response','final_issued','follow_up','closed','cancelled')),
  status_note    text,
  created_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, ref),
  check (reviewer_id is null or reviewer_id <> lead_id),
  check (status <> 'cancelled' or length(trim(coalesce(status_note, ''))) > 0)
);
create index if not exists grc_engagements_tenant on public.grc_engagements (tenant_id, status);

create table if not exists public.grc_workpapers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  engagement_id uuid not null references public.grc_engagements(id) on delete cascade,
  ref          text not null,
  title        text not null check (length(trim(title)) > 0),
  kind         text not null check (kind in ('program','checklist','sample','working_paper','other')),
  content      text not null default '',
  evidence_note text,
  status       text not null default 'draft' check (status in ('draft','in_review','signed_off')),
  prepared_by  uuid not null references public.profiles(id),
  signed_off_by uuid references public.profiles(id),
  signed_off_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (engagement_id, ref),
  check (signed_off_by is null or signed_off_by <> prepared_by),
  check (status <> 'signed_off' or signed_off_by is not null)
);

create table if not exists public.grc_review_notes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  workpaper_id uuid not null references public.grc_workpapers(id) on delete cascade,
  note         text not null check (length(trim(note)) > 0),
  author_id    uuid not null references public.profiles(id) default auth.uid(),
  response     text,
  resolved_by  uuid references public.profiles(id),
  resolved_at  timestamptz,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Findings (AUD-04, AUD-05)
-- ---------------------------------------------------------------------------

create table if not exists public.grc_findings (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  engagement_id  uuid not null references public.grc_engagements(id) on delete cascade,
  ref            text not null,
  title          text not null check (length(trim(title)) > 0),
  department     text not null,
  criteria       text,
  condition      text,
  cause          text,
  effect         text,
  rating         text check (rating in ('low','moderate','high','critical')),
  recommendation text,
  evidence_note  text,
  risk_id        uuid references public.grc_risks(id) on delete set null,
  control_id     uuid references public.grc_controls(id) on delete set null,
  repeat_of      uuid references public.grc_findings(id) on delete set null,
  status         text not null default 'draft' check (status in ('draft','released','responded','closed')),
  released_by    uuid references public.profiles(id),
  released_at    timestamptz,
  response       text,
  response_agreement text check (response_agreement in ('agree','partially_agree','disagree')),
  response_by    uuid references public.profiles(id),
  response_at    timestamptz,
  closure_note   text,
  closed_by      uuid references public.profiles(id),
  closed_at      timestamptz,
  created_by     uuid references public.profiles(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (engagement_id, ref),
  -- Every field must be complete before management sees it (AUD-04).
  check (status = 'draft' or (length(trim(coalesce(criteria,''))) > 0 and length(trim(coalesce(condition,''))) > 0
         and length(trim(coalesce(cause,''))) > 0 and length(trim(coalesce(effect,''))) > 0 and rating is not null
         and length(trim(coalesce(recommendation,''))) > 0 and length(trim(coalesce(evidence_note,''))) > 0)),
  check (status not in ('responded','closed') or response_agreement is not null),
  check (status <> 'closed' or length(trim(coalesce(closure_note,''))) > 0)
);
create index if not exists grc_findings_engagement on public.grc_findings (engagement_id);
create index if not exists grc_findings_dept on public.grc_findings (tenant_id, department, status);

-- ---------------------------------------------------------------------------
-- Reports (AUD-05): versioned; the final one is a frozen snapshot.
-- ---------------------------------------------------------------------------

create table if not exists public.grc_audit_reports (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  engagement_id uuid not null references public.grc_engagements(id) on delete cascade,
  version       smallint not null,
  status        text not null default 'draft' check (status in ('draft','final')),
  summary       text not null default '',
  opinion       text,
  snapshot      jsonb not null default '{}'::jsonb,
  distribution  text[] not null default '{}',
  issued_by     uuid references public.profiles(id),
  issued_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (engagement_id, version),
  check (status = 'draft' or (issued_by is not null and issued_at is not null))
);

-- ---------------------------------------------------------------------------
-- Locks
-- ---------------------------------------------------------------------------

-- An approved plan is history: only its "superseded" mark may change.
create or replace function public.grc_plan_lock() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'An approved audit plan cannot be deleted.'; end if;
    return old;
  end if;
  if old.status = 'superseded' then raise exception 'A superseded plan cannot change.'; end if;
  if old.status = 'approved' and (new.status <> 'superseded' or (to_jsonb(new) - array['status','updated_at']) <> (to_jsonb(old) - array['status','updated_at'])) then
    raise exception 'An approved plan cannot change; create a new version with a reason.';
  end if;
  return new;
end $$;
drop trigger if exists grc_plan_lock on public.grc_audit_plans;
create trigger grc_plan_lock before update or delete on public.grc_audit_plans for each row execute function public.grc_plan_lock();

-- Signed-off working papers are locked.
create or replace function public.grc_workpaper_lock() returns trigger
language plpgsql as $$
begin
  if old.status = 'signed_off' then raise exception 'A signed-off working paper cannot change.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists grc_workpaper_lock on public.grc_workpapers;
create trigger grc_workpaper_lock before update or delete on public.grc_workpapers for each row execute function public.grc_workpaper_lock();

-- A final report never changes.
create or replace function public.grc_report_lock() returns trigger
language plpgsql as $$
begin
  if old.status = 'final' then raise exception 'An issued report cannot change.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists grc_report_lock on public.grc_audit_reports;
create trigger grc_report_lock before update or delete on public.grc_audit_reports for each row execute function public.grc_report_lock();

-- Released findings keep their content; only response and closure fields move.
create or replace function public.grc_finding_lock() returns trigger
language plpgsql as $$
declare keep text[] := array['status','response','response_agreement','response_by','response_at','closure_note','closed_by','closed_at','updated_at'];
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'A released finding cannot be deleted.'; end if;
    return old;
  end if;
  if old.status <> 'draft' and (to_jsonb(new) - keep) <> (to_jsonb(old) - keep) then
    raise exception 'A released finding cannot be edited.';
  end if;
  return new;
end $$;
drop trigger if exists grc_finding_lock on public.grc_findings;
create trigger grc_finding_lock before update or delete on public.grc_findings for each row execute function public.grc_finding_lock();

-- References: AU-001, AUD-2027-001, WP-1 (per engagement), F-1 (per engagement).
create or replace function public.grc_audit_refs() returns trigger
language plpgsql security definer set search_path = public as $$
declare y text;
begin
  if tg_table_name = 'grc_audit_universe' and coalesce(new.ref, '') = '' then
    new.ref := public.grc_next_ref(new.tenant_id, 'AU');
  elsif tg_table_name = 'grc_engagements' and coalesce(new.ref, '') = '' then
    y := coalesce(to_char(new.planned_start, 'YYYY'), to_char(now(), 'YYYY'));
    new.ref := public.grc_next_ref(new.tenant_id, 'AUD-' || y);
    new.created_by := coalesce(new.created_by, (select auth.uid()));
  elsif tg_table_name = 'grc_workpapers' and coalesce(new.ref, '') = '' then
    new.ref := 'WP-' || (select coalesce(max(substring(ref from 4)::int), 0) + 1 from public.grc_workpapers where engagement_id = new.engagement_id);
  elsif tg_table_name = 'grc_findings' and coalesce(new.ref, '') = '' then
    new.ref := 'F-' || (select coalesce(max(substring(ref from 3)::int), 0) + 1 from public.grc_findings where engagement_id = new.engagement_id);
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['grc_audit_universe','grc_engagements','grc_workpapers','grc_findings'] loop
    execute format('drop trigger if exists grc_audit_refs on public.%I', t);
    execute format('create trigger grc_audit_refs before insert on public.%I for each row execute function public.grc_audit_refs()', t);
  end loop;
  foreach t in array array['grc_audit_universe','grc_audit_plans','grc_engagements','grc_workpapers','grc_review_notes','grc_findings','grc_audit_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_grc_audit on public.%I', t);
    execute format('create trigger zz_grc_audit after insert or update or delete on public.%I for each row execute function public.grc_audit_row()', t);
  end loop;
  foreach t in array array['grc_audit_universe','grc_audit_plans','grc_engagements','grc_workpapers','grc_findings','grc_audit_reports'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Audit workspace (universe, plans, engagements, papers, notes, draft reports): audit staff only.
create policy grc_universe_all on public.grc_audit_universe for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('audit.view') <> 'none')
  with check (tenant_id = public.current_tenant_id() and public.grc_level('audit.edit') <> 'none');
create policy grc_plans_select on public.grc_audit_plans for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('audit.view') <> 'none');
create policy grc_plans_write on public.grc_audit_plans for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'));

-- Engagements: audit staff; management of the audited department sees the engagement header once fieldwork is over.
create policy grc_engagements_select on public.grc_engagements for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.grc_level('audit.view') <> 'none'
              or (status in ('mgmt_response','final_issued','follow_up','closed') and public.grc_can('findings.view', department, auditee_id))));
create policy grc_engagements_write on public.grc_engagements for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'));

create policy grc_workpapers_select on public.grc_workpapers for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('audit.view') <> 'none');
create policy grc_workpapers_write on public.grc_workpapers for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'));

create policy grc_review_notes_select on public.grc_review_notes for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_level('audit.view') <> 'none');
create policy grc_review_notes_write on public.grc_review_notes for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'));

-- Findings: audit staff see all; management sees a finding only once released, for its departments.
create policy grc_findings_select on public.grc_findings for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.grc_level('audit.view') <> 'none'
              or (status <> 'draft' and public.grc_can('findings.view', department, null))));
create policy grc_findings_audit_write on public.grc_findings for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'));
-- Management responds to a released finding of its departments (the lock trigger keeps the finding itself unchanged).
create policy grc_findings_respond on public.grc_findings for update to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'released' and public.grc_can('findings.respond', department, null))
  with check (tenant_id = public.current_tenant_id() and status in ('released','responded') and public.grc_can('findings.respond', department, null));

-- Reports: audit staff see drafts; final reports go to audit, executives (audit.reports) and the audited department's management.
create policy grc_reports_select on public.grc_audit_reports for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.grc_level('audit.view') <> 'none'
              or (status = 'final' and (public.grc_level('audit.reports') <> 'none'
                   or exists (select 1 from public.grc_engagements e where e.id = engagement_id
                              and public.grc_can('findings.view', e.department, e.auditee_id))))));
create policy grc_reports_write on public.grc_audit_reports for all to authenticated
  using (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (public.grc_level('audit.edit') <> 'none' or public.grc_level('audit.approve') <> 'none'));

-- An engagement's history (header, papers, notes, findings, reports), for audit staff only.
create or replace function public.grc_engagement_history(p_engagement uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity, e.before, e.after, e.detail
  from public.grc_audit_events e
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and public.grc_level('audit.view') <> 'none'
    and (e.entity_id = p_engagement::text
         or e.entity_id in (select w.id::text from public.grc_workpapers w where w.engagement_id = p_engagement)
         or e.entity_id in (select n.id::text from public.grc_review_notes n join public.grc_workpapers w on w.id = n.workpaper_id where w.engagement_id = p_engagement)
         or e.entity_id in (select f.id::text from public.grc_findings f where f.engagement_id = p_engagement)
         or e.entity_id in (select r.id::text from public.grc_audit_reports r where r.engagement_id = p_engagement))
  order by e.at desc, e.id desc
  limit 500;
$$;
