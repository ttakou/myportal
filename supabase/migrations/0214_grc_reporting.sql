-- MyGRC stage 5 — reporting and analytics (specification §08, REP-01..04).
--
-- Dashboards are computed live from what each user may see (row-level
-- security does the scoping). This migration adds what live figures cannot
-- give on their own:
--   * a record of every completed risk review against its due date, so review
--     compliance can be measured for any past period;
--   * appetite per risk category (falls back to the general appetite);
--   * period-end snapshots: frozen figures, draft until someone else approves
--     them, final once approved (REP-03);
--   * scheduled delivery of the latest approved snapshot, recipients checked
--     again at send time (REP-04).
-- New capabilities: reports.view (dashboards) and reports.approve (approve
-- snapshots, manage scheduled delivery).

update public.grc_roles r set permissions = r.permissions || x.p
from (values
  ('owner',              '{"reports.view":"all","reports.approve":"all"}'::jsonb),
  ('executive',          '{"reports.view":"all"}'::jsonb),
  ('risk_coordinator',   '{"reports.view":"all","reports.approve":"all"}'::jsonb),
  ('internal_auditor',   '{"reports.view":"all"}'::jsonb),
  ('department_manager', '{"reports.view":"scoped"}'::jsonb),
  ('reviewer',           '{"reports.view":"scoped"}'::jsonb)
) as x(k, p)
where r.key = x.k;

-- New tenants get the complete role catalogue as it stands after stage 5.
create or replace function public.grc_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.grc_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.grc_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyGRC owner', 'Full control, including access and the audit trail.',
    '{"risks.view":"all","risks.edit":"all","risks.approve":"all","risks.review":"all","risks.accept":"all","controls.view":"all","controls.edit":"all","controls.test":"all","controls.audit":"all","audit.view":"all","audit.edit":"all","audit.approve":"all","audit.reports":"all","findings.view":"all","findings.respond":"all","actions.view":"all","actions.edit":"all","actions.verify":"all","actions.extend":"all","reports.view":"all","reports.approve":"all","reports.export":"all","access.manage":"all","log.view":"all"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved dashboards; accepts risks above appetite.',
    '{"risks.view":"all","risks.accept":"all","controls.view":"all","audit.reports":"all","findings.view":"all","actions.view":"all","reports.view":"all","reports.export":"all"}', true),
   (p_tenant, 'risk_coordinator', 'Risk coordinator', 'Runs the method and reviews every register. No audit papers.',
    '{"risks.view":"all","risks.edit":"all","risks.review":"all","controls.view":"all","controls.edit":"all","findings.view":"all","actions.view":"all","actions.edit":"all","actions.verify":"all","actions.extend":"all","reports.view":"all","reports.approve":"all","reports.export":"all"}', true),
   (p_tenant, 'department_manager', 'Department manager', 'Owns and approves their departments'' risks.',
    '{"risks.view":"scoped","risks.edit":"scoped","risks.approve":"scoped","controls.view":"scoped","controls.edit":"scoped","controls.test":"scoped","findings.view":"scoped","findings.respond":"scoped","actions.view":"scoped","actions.edit":"scoped","actions.verify":"scoped","actions.extend":"scoped","reports.view":"scoped","reports.export":"scoped"}', true),
   (p_tenant, 'risk_owner', 'Risk / control owner', 'Creates and updates the risks and controls assigned to them.',
    '{"risks.view":"own","risks.edit":"own","controls.view":"own","controls.edit":"own","controls.test":"own","actions.view":"own"}', true),
   (p_tenant, 'internal_auditor', 'Internal auditor', 'Independent: reads every register; tests controls; audit workspace.',
    '{"risks.view":"all","controls.view":"all","controls.audit":"all","audit.view":"all","audit.edit":"all","audit.reports":"all","findings.view":"all","actions.view":"all","actions.edit":"all","actions.verify":"all","reports.view":"all","reports.export":"all"}', true),
   (p_tenant, 'action_owner', 'Action owner', 'Their assigned actions only.', '{"actions.view":"own"}', true),
   (p_tenant, 'compliance_coordinator', 'Compliance coordinator', 'Obligations and their evidence (release 2).', '{}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No business content.', '{}', true),
   (p_tenant, 'reviewer', 'Read-only reviewer', 'Reads the departments on their grant. Changes nothing.',
    '{"risks.view":"scoped","controls.view":"scoped","findings.view":"scoped","actions.view":"scoped","reports.view":"scoped"}', true)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.grc_seed_tenant(uuid) from public, anon, authenticated;

-- Appetite per category: {"financial": 10, "hse": 8}. Missing → general appetite.
alter table public.grc_settings add column if not exists category_appetite jsonb not null default '{}'::jsonb;

-- Does the signed-in user's scope for a capability cover these departments?
-- null departments means "the whole organisation", which needs the "all" level.
create or replace function public.grc_scope_covers(cap text, depts text[])
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.grc_level(cap) = 'all' then true
    when depts is null or cardinality(depts) = 0 then false
    else not exists (select 1 from unnest(depts) d where not public.grc_in_scope(cap, d))
  end;
$$;

-- The same for someone else (used when delivering scheduled reports; not callable by users).
create or replace function public.grc_scope_covers_of(p_tenant uuid, p_profile uuid, cap text, depts text[])
returns boolean language sql stable security definer set search_path = public as $$
  with g as (
    select a.departments, r.permissions ->> cap as l
    from public.grc_access a
    join public.grc_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    join public.profiles p on p.id = a.profile_id and coalesce(p.is_active, true)
    where a.profile_id = p_profile and a.tenant_id = p_tenant
      and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
  )
  select case
    when exists (select 1 from g where l = 'all') then true
    when depts is null or cardinality(depts) = 0 then false
    else not exists (
      select 1 from unnest(depts) d
      where not exists (select 1 from g where g.l = 'scoped' and (g.departments is null or d = any (g.departments))))
  end;
$$;
revoke execute on function public.grc_scope_covers_of(uuid, uuid, text, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Completed risk reviews (for "review compliance")
-- ---------------------------------------------------------------------------
create table if not exists public.grc_risk_reviews (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  risk_id      uuid not null references public.grc_risks(id) on delete cascade,
  department   text not null,
  due_date     date not null,
  completed_at timestamptz not null,
  completed_by uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index if not exists grc_risk_reviews_tenant on public.grc_risk_reviews (tenant_id, due_date);

-- A review is complete when a reassessed risk is reviewed again: the due date it answered is the one it replaces.
create or replace function public.grc_record_review() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reviewed_at is not null and new.reviewed_at is distinct from old.reviewed_at and old.next_review is not null then
    insert into public.grc_risk_reviews (tenant_id, risk_id, department, due_date, completed_at, completed_by)
    values (new.tenant_id, new.id, new.department, old.next_review, new.reviewed_at, new.reviewed_by);
  end if;
  return new;
end $$;
drop trigger if exists grc_risks_record_review on public.grc_risks;
create trigger grc_risks_record_review after update on public.grc_risks for each row execute function public.grc_record_review();

create or replace function public.grc_record_locked() returns trigger
language plpgsql as $$
begin
  raise exception 'This record is final and cannot be changed or deleted.';
end $$;
drop trigger if exists grc_risk_reviews_lock on public.grc_risk_reviews;
create trigger grc_risk_reviews_lock before update or delete on public.grc_risk_reviews for each row execute function public.grc_record_locked();

-- ---------------------------------------------------------------------------
-- Period-end snapshots
-- ---------------------------------------------------------------------------
create table if not exists public.grc_report_snapshots (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  ref           text not null,
  label         text not null check (length(trim(label)) between 3 and 200),
  period_from   date not null,
  period_to     date not null,
  departments   text[],
  filters       jsonb not null default '{}'::jsonb,
  figures       jsonb not null,
  status        text not null default 'draft' check (status in ('draft','approved')),
  created_by    uuid not null references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  approved_by   uuid references public.profiles(id),
  approved_at   timestamptz,
  approval_note text,
  unique (tenant_id, ref),
  check (period_to >= period_from),
  -- Figures are approved by someone other than the person who took them.
  check (approved_by is null or approved_by <> created_by),
  check (status = 'draft' or approved_by is not null)
);
create index if not exists grc_report_snapshots_tenant on public.grc_report_snapshots (tenant_id, period_to desc);

create or replace function public.grc_snapshot_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.grc_next_ref(new.tenant_id, 'RPT');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'draft';
    new.approved_by := null; new.approved_at := null; new.approval_note := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'approved' then raise exception 'An approved snapshot is final and cannot be deleted.'; end if;
    return old;
  end if;
  if old.status = 'approved' then raise exception 'An approved snapshot is final and cannot be changed.'; end if;
  if new.status <> 'approved' then raise exception 'A draft snapshot is not edited: delete it and take a new one.'; end if;
  if (new.tenant_id, new.ref, new.label, new.period_from, new.period_to, new.departments, new.filters, new.figures, new.created_by, new.created_at)
     is distinct from (old.tenant_id, old.ref, old.label, old.period_from, old.period_to, old.departments, old.filters, old.figures, old.created_by, old.created_at) then
    raise exception 'Approving a snapshot cannot change its figures.';
  end if;
  new.approved_by := coalesce((select auth.uid()), new.approved_by);
  new.approved_at := now();
  return new;
end $$;
drop trigger if exists grc_snapshot_guard on public.grc_report_snapshots;
create trigger grc_snapshot_guard before insert or update or delete on public.grc_report_snapshots for each row execute function public.grc_snapshot_guard();

-- ---------------------------------------------------------------------------
-- Scheduled delivery
-- ---------------------------------------------------------------------------
create table if not exists public.grc_report_schedules (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  name         text not null check (length(trim(name)) between 3 and 120),
  frequency    text not null check (frequency in ('weekly','monthly')),
  departments  text[],
  recipients   uuid[] not null check (cardinality(recipients) between 1 and 200),
  active       boolean not null default true,
  last_sent_on date,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
drop trigger if exists trg_grc_report_schedules_updated_at on public.grc_report_schedules;
create trigger trg_grc_report_schedules_updated_at before update on public.grc_report_schedules for each row execute function public.set_updated_at();

do $$
declare t text;
begin
  foreach t in array array['grc_risk_reviews','grc_report_snapshots','grc_report_schedules'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_grc_audit on public.%I', t);
    execute format('create trigger zz_grc_audit after insert or update or delete on public.%I for each row execute function public.grc_audit_row()', t);
  end loop;
end $$;

-- Reviews: visible with the risk they belong to; written only by the trigger.
create policy grc_risk_reviews_select on public.grc_risk_reviews for select to authenticated
  using (tenant_id = public.current_tenant_id() and exists (select 1 from public.grc_risks r where r.id = risk_id));

-- Snapshots: an approved one is visible to whoever's reporting scope covers it;
-- a draft only to its author and to those who may approve it.
create policy grc_snapshots_select on public.grc_report_snapshots for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_is_member()
         and (created_by = (select auth.uid())
              or (status = 'approved' and public.grc_scope_covers('reports.view', departments))
              or (status = 'draft' and public.grc_scope_covers('reports.approve', departments))));
create policy grc_snapshots_insert on public.grc_report_snapshots for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.grc_scope_covers('reports.view', departments));
create policy grc_snapshots_approve on public.grc_report_snapshots for update to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft' and created_by <> (select auth.uid())
         and public.grc_scope_covers('reports.approve', departments))
  with check (tenant_id = public.current_tenant_id());
create policy grc_snapshots_delete on public.grc_report_snapshots for delete to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft' and created_by = (select auth.uid()));

-- Schedules: managed by those who approve reports for the same scope.
create policy grc_schedules_all on public.grc_report_schedules for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_scope_covers('reports.approve', departments))
  with check (tenant_id = public.current_tenant_id() and public.grc_scope_covers('reports.approve', departments));

-- Weekly schedules go out on Mondays, monthly ones on the 1st. Each sends the
-- latest approved snapshot of the same scope; each recipient is checked again
-- at send time and skipped if their access no longer covers that scope.
create or replace function public.grc_send_report_digests(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  s record; snap record; who uuid; v_ref text;
  sent integer; skipped integer; total integer := 0;
begin
  for s in
    select * from public.grc_report_schedules
    where active and last_sent_on is distinct from p_today
      and ((frequency = 'weekly' and extract(isodow from p_today) = 1)
        or (frequency = 'monthly' and extract(day from p_today) = 1))
  loop
    select * into snap from public.grc_report_snapshots x
    where x.tenant_id = s.tenant_id and x.status = 'approved' and x.departments is not distinct from s.departments
    order by x.period_to desc, x.approved_at desc limit 1;
    if snap.id is null then
      insert into public.grc_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, detail)
      values (s.tenant_id, null, 'deliver', 'grc_report_schedules', s.id::text, null,
              'Scheduled report "' || s.name || '" not sent: no approved snapshot for its scope yet.');
      update public.grc_report_schedules set last_sent_on = p_today where id = s.id;
      continue;
    end if;
    sent := 0; skipped := 0;
    v_ref := 'grc:digest:' || s.id || ':' || p_today;
    foreach who in array s.recipients loop
      if public.grc_scope_covers_of(s.tenant_id, who, 'reports.view', s.departments) then
        if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
          values (s.tenant_id, who, 'general', 'MyGRC report: ' || s.name,
                  'Approved figures ' || snap.ref || ' (' || to_char(snap.period_from, 'DD Mon YYYY') || ' – ' || to_char(snap.period_to, 'DD Mon YYYY') || ') are ready.',
                  '/grc/reports/snapshots/' || snap.id, 'grc', v_ref);
          sent := sent + 1;
        end if;
      else
        skipped := skipped + 1;
      end if;
    end loop;
    insert into public.grc_audit_events (tenant_id, actor_id, event, entity, entity_id, ref, detail)
    values (s.tenant_id, null, 'deliver', 'grc_report_schedules', s.id::text, snap.ref,
            'Scheduled report "' || s.name || '" sent to ' || sent || ' recipient(s)'
            || case when skipped > 0 then '; ' || skipped || ' skipped (access no longer covers this report)' else '' end || '.');
    update public.grc_report_schedules set last_sent_on = p_today where id = s.id;
    total := total + sent;
  end loop;
  return total;
end $$;
revoke execute on function public.grc_send_report_digests(date) from public, anon, authenticated;
