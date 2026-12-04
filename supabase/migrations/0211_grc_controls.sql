-- MyGRC stage 2 — internal controls (specification §04, CTRL-01..05).
--
-- A control library (process, objective, type, frequency, owner), linked
-- many-to-many to risks; control tests that keep design and operating
-- effectiveness apart and keep management self-assessment apart from
-- independent audit testing; deficiencies opened automatically by a failed
-- test. A failed test never changes a risk's approved score: the risk owner
-- is asked to reassess instead.
--
-- Same rules as stage 1: everything is locked to the MyGRC access list by
-- row-level security, and every change lands in the append-only trail.

-- New capabilities on the default roles (existing grants pick them up at once).
update public.grc_roles r set permissions = r.permissions || x.p
from (values
  ('owner',              '{"controls.view":"all","controls.edit":"all","controls.test":"all","controls.audit":"all"}'::jsonb),
  ('executive',          '{"controls.view":"all"}'::jsonb),
  ('risk_coordinator',   '{"controls.view":"all","controls.edit":"all"}'::jsonb),
  ('department_manager', '{"controls.view":"scoped","controls.edit":"scoped","controls.test":"scoped"}'::jsonb),
  ('risk_owner',         '{"controls.view":"own","controls.edit":"own","controls.test":"own"}'::jsonb),
  ('internal_auditor',   '{"controls.view":"all","controls.audit":"all"}'::jsonb),
  ('reviewer',           '{"controls.view":"scoped"}'::jsonb)
) as x(k, p)
where r.key = x.k;

-- New organisations get the control rights in their default roles.
create or replace function public.grc_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.grc_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.grc_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyGRC owner', 'Full control, including access and the audit trail.',
    '{"risks.view":"all","risks.edit":"all","risks.approve":"all","risks.review":"all","risks.accept":"all","controls.view":"all","controls.edit":"all","controls.test":"all","controls.audit":"all","reports.export":"all","access.manage":"all","log.view":"all"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved dashboards; accepts risks above appetite.',
    '{"risks.view":"all","risks.accept":"all","controls.view":"all","reports.export":"all"}', true),
   (p_tenant, 'risk_coordinator', 'Risk coordinator', 'Runs the method and reviews every register. No audit papers.',
    '{"risks.view":"all","risks.edit":"all","risks.review":"all","controls.view":"all","controls.edit":"all","reports.export":"all"}', true),
   (p_tenant, 'department_manager', 'Department manager', 'Owns and approves their departments'' risks.',
    '{"risks.view":"scoped","risks.edit":"scoped","risks.approve":"scoped","controls.view":"scoped","controls.edit":"scoped","controls.test":"scoped","reports.export":"scoped"}', true),
   (p_tenant, 'risk_owner', 'Risk / control owner', 'Creates and updates the risks and controls assigned to them.',
    '{"risks.view":"own","risks.edit":"own","controls.view":"own","controls.edit":"own","controls.test":"own"}', true),
   (p_tenant, 'internal_auditor', 'Internal auditor', 'Independent: reads every register; tests controls; audit workspace.',
    '{"risks.view":"all","controls.view":"all","controls.audit":"all","reports.export":"all"}', true),
   (p_tenant, 'action_owner', 'Action owner', 'Their assigned actions only.', '{}', true),
   (p_tenant, 'compliance_coordinator', 'Compliance coordinator', 'Obligations and their evidence (release 2).', '{}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No business content.', '{}', true),
   (p_tenant, 'reviewer', 'Read-only reviewer', 'Reads the departments on their grant. Changes nothing.',
    '{"risks.view":"scoped","controls.view":"scoped"}', true)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.grc_seed_tenant(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Control library
-- ---------------------------------------------------------------------------

create table if not exists public.grc_controls (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  ref          text not null,
  title        text not null check (length(trim(title)) between 3 and 200),
  process      text not null check (length(trim(process)) > 0),
  objective    text not null check (length(trim(objective)) > 0),
  description  text,
  department   text not null check (length(trim(department)) > 0),
  owner_id     uuid not null references public.profiles(id),
  nature       text not null check (nature in ('preventive','detective','corrective')),
  automation   text not null check (automation in ('manual','automated','it_dependent')),
  is_key       boolean not null default false,
  frequency    text not null check (frequency in ('per_transaction','daily','weekly','monthly','quarterly','semi_annual','annual','ad_hoc')),
  evidence_expected text,
  status       text not null default 'active' check (status in ('active','retired')),
  retired_reason text,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, ref),
  check (status <> 'retired' or length(trim(coalesce(retired_reason, ''))) > 0)
);
create index if not exists grc_controls_tenant on public.grc_controls (tenant_id, status);
create index if not exists grc_controls_owner on public.grc_controls (owner_id);

create or replace function public.grc_controls_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ref is null or new.ref = '' then new.ref := public.grc_next_ref(new.tenant_id, 'C'); end if;
  new.created_by := coalesce(new.created_by, (select auth.uid()));
  return new;
end $$;
drop trigger if exists grc_controls_ref on public.grc_controls;
create trigger grc_controls_ref before insert on public.grc_controls for each row execute function public.grc_controls_before_insert();

-- Many-to-many: one control may mitigate several risks.
create table if not exists public.grc_risk_controls (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  risk_id    uuid not null references public.grc_risks(id) on delete cascade,
  control_id uuid not null references public.grc_controls(id) on delete cascade,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (risk_id, control_id)
);
create index if not exists grc_risk_controls_control on public.grc_risk_controls (control_id);

-- ---------------------------------------------------------------------------
-- Control tests
-- ---------------------------------------------------------------------------

create table if not exists public.grc_control_tests (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  ref              text not null,
  control_id       uuid not null references public.grc_controls(id) on delete cascade,
  -- management self-assessment vs independent audit testing (kept apart)
  source           text not null check (source in ('self_assessment','audit')),
  test_date        date not null,
  period_from      date,
  period_to        date,
  method           text not null check (method in ('inquiry','observation','inspection','reperformance','data_analysis')),
  population       integer check (population >= 0),
  sample_size      integer check (sample_size >= 0),
  exceptions       integer check (exceptions >= 0),
  design_result    text not null default 'not_tested'
                   check (design_result in ('not_tested','effective','partially_effective','ineffective','not_applicable')),
  operating_result text not null default 'not_tested'
                   check (operating_result in ('not_tested','effective','partially_effective','ineffective','not_applicable')),
  na_justification text,
  conclusion       text not null check (length(trim(conclusion)) > 0),
  evidence_note    text,
  status           text not null default 'draft' check (status in ('draft','final')),
  tested_by        uuid not null references public.profiles(id),
  reviewed_by      uuid references public.profiles(id),
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, ref),
  -- A tester never signs off their own test.
  check (reviewed_by is null or reviewed_by <> tested_by),
  check (status <> 'final' or reviewed_by is not null),
  check ((design_result <> 'not_applicable' and operating_result <> 'not_applicable') or length(trim(coalesce(na_justification, ''))) > 0),
  check (exceptions is null or sample_size is null or exceptions <= sample_size)
);
create index if not exists grc_control_tests_control on public.grc_control_tests (control_id, test_date desc);

create or replace function public.grc_tests_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ref is null or new.ref = '' then new.ref := public.grc_next_ref(new.tenant_id, 'T'); end if;
  return new;
end $$;
drop trigger if exists grc_tests_ref on public.grc_control_tests;
create trigger grc_tests_ref before insert on public.grc_control_tests for each row execute function public.grc_tests_before_insert();

-- A signed-off test is history: it can no longer change or be deleted.
create or replace function public.grc_test_immutable() returns trigger
language plpgsql as $$
begin
  if old.status = 'final' then raise exception 'A signed-off control test cannot be changed or deleted.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
drop trigger if exists grc_test_immutable on public.grc_control_tests;
create trigger grc_test_immutable before update or delete on public.grc_control_tests
  for each row execute function public.grc_test_immutable();

-- ---------------------------------------------------------------------------
-- Deficiencies
-- ---------------------------------------------------------------------------

create table if not exists public.grc_deficiencies (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  ref          text not null,
  control_id   uuid not null references public.grc_controls(id) on delete cascade,
  test_id      uuid references public.grc_control_tests(id) on delete set null,
  title        text not null check (length(trim(title)) > 0),
  description  text,
  severity     text not null default 'moderate' check (severity in ('low','moderate','high','critical')),
  status       text not null default 'open' check (status in ('open','remediating','closed')),
  owner_id     uuid not null references public.profiles(id),
  due_date     date,
  remediation  text,
  closure_note text,
  closed_by    uuid references public.profiles(id),
  closed_at    timestamptz,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, ref),
  check (status <> 'closed' or length(trim(coalesce(closure_note, ''))) > 0)
);
create index if not exists grc_deficiencies_control on public.grc_deficiencies (control_id, status);

create or replace function public.grc_deficiencies_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.ref is null or new.ref = '' then new.ref := public.grc_next_ref(new.tenant_id, 'D'); end if;
  new.created_by := coalesce(new.created_by, (select auth.uid()));
  return new;
end $$;
drop trigger if exists grc_deficiencies_ref on public.grc_deficiencies;
create trigger grc_deficiencies_ref before insert on public.grc_deficiencies for each row execute function public.grc_deficiencies_before_insert();

-- ---------------------------------------------------------------------------
-- Triggers and row-level security
-- ---------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['grc_controls','grc_risk_controls','grc_control_tests','grc_deficiencies'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_grc_audit on public.%I', t);
    execute format('create trigger zz_grc_audit after insert or update or delete on public.%I for each row execute function public.grc_audit_row()', t);
  end loop;
  foreach t in array array['grc_controls','grc_control_tests','grc_deficiencies'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- Controls
create policy grc_controls_select on public.grc_controls for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_can('controls.view', department, owner_id));
create policy grc_controls_insert on public.grc_controls for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.grc_can('controls.edit', department, owner_id));
create policy grc_controls_update on public.grc_controls for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.grc_can('controls.edit', department, owner_id))
  with check (tenant_id = public.current_tenant_id() and public.grc_can('controls.edit', department, owner_id));

-- Risk–control links: visible when both sides are; made or removed by whoever may edit either side.
create policy grc_rc_select on public.grc_risk_controls for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and exists (select 1 from public.grc_risks r where r.id = risk_id)
         and exists (select 1 from public.grc_controls c where c.id = control_id));
create policy grc_rc_insert on public.grc_risk_controls for insert to authenticated
  with check (tenant_id = public.current_tenant_id()
              and exists (select 1 from public.grc_risks r where r.id = risk_id)
              and exists (select 1 from public.grc_controls c where c.id = control_id)
              and (exists (select 1 from public.grc_risks r where r.id = risk_id and public.grc_can('risks.edit', r.department, r.owner_id))
                   or exists (select 1 from public.grc_controls c where c.id = control_id and public.grc_can('controls.edit', c.department, c.owner_id))));
create policy grc_rc_delete on public.grc_risk_controls for delete to authenticated
  using (tenant_id = public.current_tenant_id()
         and (exists (select 1 from public.grc_risks r where r.id = risk_id and public.grc_can('risks.edit', r.department, r.owner_id))
              or exists (select 1 from public.grc_controls c where c.id = control_id and public.grc_can('controls.edit', c.department, c.owner_id))));

-- Tests: auditors see every audit test; others see self-assessments of controls they may see, and audit tests once signed off.
create policy grc_tests_select on public.grc_control_tests for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and exists (select 1 from public.grc_controls c where c.id = control_id)
         and (source = 'self_assessment' or status = 'final' or public.grc_level('controls.audit') <> 'none'));
create policy grc_tests_insert on public.grc_control_tests for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and tested_by = (select auth.uid()) and status = 'draft'
              and exists (select 1 from public.grc_controls c where c.id = control_id
                          and ((source = 'self_assessment' and public.grc_can('controls.test', c.department, c.owner_id))
                               or (source = 'audit' and public.grc_level('controls.audit') <> 'none'))));
-- The tester edits their draft; a reviewer (same kind of authority, another person) signs it off.
create policy grc_tests_update on public.grc_control_tests for update to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft'
         and exists (select 1 from public.grc_controls c where c.id = control_id
                     and ((source = 'self_assessment' and (public.grc_can('controls.test', c.department, c.owner_id) or public.grc_can('controls.edit', c.department, c.owner_id)))
                          or (source = 'audit' and public.grc_level('controls.audit') <> 'none'))))
  with check (tenant_id = public.current_tenant_id());
create policy grc_tests_delete on public.grc_control_tests for delete to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft' and tested_by = (select auth.uid()));

-- Deficiencies follow their control.
create policy grc_deficiencies_select on public.grc_deficiencies for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (owner_id = (select auth.uid()) or exists (select 1 from public.grc_controls c where c.id = control_id)));
create policy grc_deficiencies_insert on public.grc_deficiencies for insert to authenticated
  with check (tenant_id = public.current_tenant_id()
              and exists (select 1 from public.grc_controls c where c.id = control_id
                          and (public.grc_can('controls.edit', c.department, c.owner_id) or public.grc_can('controls.test', c.department, c.owner_id)
                               or public.grc_level('controls.audit') <> 'none')));
create policy grc_deficiencies_update on public.grc_deficiencies for update to authenticated
  using (tenant_id = public.current_tenant_id()
         and (owner_id = (select auth.uid())
              or exists (select 1 from public.grc_controls c where c.id = control_id
                         and (public.grc_can('controls.edit', c.department, c.owner_id) or public.grc_level('controls.audit') <> 'none'))))
  with check (tenant_id = public.current_tenant_id());

-- A control's history (and its tests' and deficiencies'), for anyone allowed to see the control.
create or replace function public.grc_control_history(p_control uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity, e.before, e.after, e.detail
  from public.grc_audit_events e
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and exists (select 1 from public.grc_controls c
                where c.id = p_control and c.tenant_id = public.current_tenant_id()
                  and public.grc_can('controls.view', c.department, c.owner_id))
    and (e.entity_id = p_control::text
         or e.entity_id in (select t.id::text from public.grc_control_tests t where t.control_id = p_control
                            and (t.source = 'self_assessment' or t.status = 'final' or public.grc_level('controls.audit') <> 'none'))
         or e.entity_id in (select d.id::text from public.grc_deficiencies d where d.control_id = p_control)
         or e.entity_id in (select rc.id::text from public.grc_risk_controls rc where rc.control_id = p_control))
  order by e.at desc, e.id desc
  limit 500;
$$;

-- A failed test, once signed off, opens a deficiency on its own and asks the
-- owners of the linked risks to reassess (CTRL-03, CTRL-04). The risks'
-- approved scores are left exactly as they are. The notice names the
-- references only; the details stay inside MyGRC.
create or replace function public.grc_test_signed_off() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  failed boolean;
  sev text;
  c record;
  r record;
begin
  if not (old.status = 'draft' and new.status = 'final') then return new; end if;
  failed := new.design_result in ('ineffective','partially_effective') or new.operating_result in ('ineffective','partially_effective');
  if not failed then return new; end if;
  select id, ref, title, owner_id into c from public.grc_controls where id = new.control_id;
  sev := case when 'ineffective' in (new.design_result, new.operating_result) then 'high' else 'moderate' end;
  insert into public.grc_deficiencies (tenant_id, control_id, test_id, title, description, severity, owner_id, due_date, created_by)
  values (new.tenant_id, new.control_id, new.id,
          'Test ' || new.ref || ' found ' || c.ref || ' ' || replace(case when 'ineffective' in (new.design_result, new.operating_result) then 'ineffective' else 'partially_effective' end, '_', ' '),
          new.conclusion, sev, c.owner_id, current_date + 30, (select auth.uid()));
  for r in
    select distinct k.id, k.ref, k.owner_id
    from public.grc_risk_controls rc join public.grc_risks k on k.id = rc.risk_id
    where rc.control_id = new.control_id and k.status not in ('closed','archived')
  loop
    insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
    values (new.tenant_id, r.owner_id, 'approval',
            'Reassess ' || r.ref || ': control ' || c.ref || ' failed testing',
            'A signed-off test found a control on this risk not fully effective. Its approved score is unchanged until you reassess.',
            '/grc/risks/' || r.id, 'grc', 'grc:reassess:' || r.id);
  end loop;
  return new;
end $$;
drop trigger if exists grc_test_signed_off on public.grc_control_tests;
create trigger grc_test_signed_off after update on public.grc_control_tests
  for each row execute function public.grc_test_signed_off();
