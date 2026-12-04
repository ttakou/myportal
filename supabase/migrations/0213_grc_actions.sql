-- MyGRC stage 4 — findings and corrective actions (specification §06, ACT-01..06).
--
-- An action comes from a risk, an audit finding or a control deficiency; it
-- has an owner, a verifier (never the owner), an expected evidence and a due
-- date. Open → In progress → Submitted → Closed or Returned; a closed action
-- can be reopened with a reason. "Overdue" is derived, never a status. An
-- extension needs someone else's approval and the original due date never
-- changes. Every progress note, submission, decision and extension is kept.
-- A daily job reminds owners before the deadline and escalates overdue items
-- to their manager and the verifier (references only, no detail).

update public.grc_roles r set permissions = r.permissions || x.p
from (values
  ('owner',              '{"actions.view":"all","actions.edit":"all","actions.verify":"all","actions.extend":"all"}'::jsonb),
  ('executive',          '{"actions.view":"all"}'::jsonb),
  ('risk_coordinator',   '{"actions.view":"all","actions.edit":"all","actions.verify":"all","actions.extend":"all"}'::jsonb),
  ('department_manager', '{"actions.view":"scoped","actions.edit":"scoped","actions.verify":"scoped","actions.extend":"scoped"}'::jsonb),
  ('risk_owner',         '{"actions.view":"own"}'::jsonb),
  ('internal_auditor',   '{"actions.view":"all","actions.edit":"all","actions.verify":"all"}'::jsonb),
  ('action_owner',       '{"actions.view":"own"}'::jsonb),
  ('reviewer',           '{"actions.view":"scoped"}'::jsonb)
) as x(k, p)
where r.key = x.k;

create table if not exists public.grc_actions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  title             text not null check (length(trim(title)) between 3 and 300),
  description       text,
  department        text not null,
  risk_id           uuid references public.grc_risks(id) on delete set null,
  finding_id        uuid references public.grc_findings(id) on delete set null,
  deficiency_id     uuid references public.grc_deficiencies(id) on delete set null,
  owner_id          uuid not null references public.profiles(id),
  verifier_id       uuid not null references public.profiles(id),
  expected_evidence text not null check (length(trim(expected_evidence)) > 0),
  original_due      date not null,
  current_due       date not null,
  status            text not null default 'open' check (status in ('open','in_progress','submitted','returned','closed')),
  progress          smallint not null default 0 check (progress between 0 and 100),
  closed_by         uuid references public.profiles(id),
  closed_at         timestamptz,
  created_by        uuid references public.profiles(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  -- The person doing the action never verifies it (ACT-05).
  check (verifier_id <> owner_id),
  check (closed_by is null or closed_by <> owner_id),
  check (status <> 'closed' or closed_by is not null),
  check (risk_id is not null or finding_id is not null or deficiency_id is not null)
);
create index if not exists grc_actions_tenant on public.grc_actions (tenant_id, status, current_due);
create index if not exists grc_actions_owner on public.grc_actions (owner_id);
create index if not exists grc_actions_verifier on public.grc_actions (verifier_id);

-- Progress, evidence, submissions, decisions: the action's history (ACT-02).
create table if not exists public.grc_action_updates (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  action_id    uuid not null references public.grc_actions(id) on delete cascade,
  kind         text not null check (kind in ('progress','submitted','returned','closed','reopened','started')),
  note         text not null check (length(trim(note)) > 0),
  evidence_note text,
  progress     smallint check (progress between 0 and 100),
  created_by   uuid not null references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists grc_action_updates_action on public.grc_action_updates (action_id, created_at);

-- Extension requests (ACT-04): approved by someone else; the original date stays.
create table if not exists public.grc_action_extensions (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  action_id     uuid not null references public.grc_actions(id) on delete cascade,
  from_due      date not null,
  requested_due date not null,
  reason        text not null check (length(trim(reason)) > 0),
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by  uuid not null references public.profiles(id) default auth.uid(),
  decided_by    uuid references public.profiles(id),
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now(),
  check (requested_due > from_due),
  check (decided_by is null or decided_by <> requested_by),
  check (status = 'pending' or decided_by is not null)
);
create unique index if not exists grc_action_ext_one_pending on public.grc_action_extensions (action_id) where status = 'pending';

-- References, created_by, and the rules the database itself enforces.
create or replace function public.grc_actions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.ref, '') = '' then new.ref := public.grc_next_ref(new.tenant_id, 'A'); end if;
    new.created_by := coalesce(new.created_by, (select auth.uid()));
    new.current_due := coalesce(new.current_due, new.original_due);
    return new;
  end if;
  if new.original_due <> old.original_due then
    raise exception 'The original due date never changes; request an extension instead.';
  end if;
  if new.current_due <> old.current_due
     and not exists (select 1 from public.grc_action_extensions x
                     where x.action_id = new.id and x.status = 'approved' and x.requested_due = new.current_due) then
    raise exception 'The due date changes only through an approved extension.';
  end if;
  return new;
end $$;
drop trigger if exists grc_actions_guard on public.grc_actions;
create trigger grc_actions_guard before insert or update on public.grc_actions for each row execute function public.grc_actions_guard();

-- Updates and decided extensions are history: never edited or deleted.
create or replace function public.grc_history_append_only() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'grc_action_extensions' and tg_op = 'UPDATE' and old.status = 'pending' then return new; end if;
  raise exception 'Action history cannot be changed or deleted.';
end $$;
drop trigger if exists grc_action_updates_lock on public.grc_action_updates;
create trigger grc_action_updates_lock before update or delete on public.grc_action_updates for each row execute function public.grc_history_append_only();
drop trigger if exists grc_action_ext_lock on public.grc_action_extensions;
create trigger grc_action_ext_lock before update or delete on public.grc_action_extensions for each row execute function public.grc_history_append_only();

do $$
declare t text;
begin
  foreach t in array array['grc_actions','grc_action_updates','grc_action_extensions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_grc_audit on public.%I', t);
    execute format('create trigger zz_grc_audit after insert or update or delete on public.%I for each row execute function public.grc_audit_row()', t);
  end loop;
end $$;
drop trigger if exists trg_grc_actions_updated_at on public.grc_actions;
create trigger trg_grc_actions_updated_at before update on public.grc_actions for each row execute function public.set_updated_at();

-- Who may see an action: by level and department, plus its owner and its verifier.
create or replace function public.grc_action_visible(a public.grc_actions)
returns boolean language sql stable security definer set search_path = public as $$
  select a.tenant_id = public.current_tenant_id()
     and public.grc_is_member()
     and (public.grc_can('actions.view', a.department, a.owner_id) or a.verifier_id = (select auth.uid()));
$$;

create policy grc_actions_select on public.grc_actions for select to authenticated
  using (public.grc_action_visible(grc_actions));
create policy grc_actions_insert on public.grc_actions for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.grc_can('actions.edit', department, null));
create policy grc_actions_update on public.grc_actions for update to authenticated
  using (public.grc_action_visible(grc_actions)
         and (owner_id = (select auth.uid()) or verifier_id = (select auth.uid())
              or public.grc_can('actions.edit', department, null) or public.grc_can('actions.extend', department, null)))
  with check (tenant_id = public.current_tenant_id());

create policy grc_action_updates_select on public.grc_action_updates for select to authenticated
  using (tenant_id = public.current_tenant_id() and exists (select 1 from public.grc_actions a where a.id = action_id));
create policy grc_action_updates_insert on public.grc_action_updates for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and created_by = (select auth.uid())
              and exists (select 1 from public.grc_actions a where a.id = action_id));

create policy grc_action_ext_select on public.grc_action_extensions for select to authenticated
  using (tenant_id = public.current_tenant_id() and exists (select 1 from public.grc_actions a where a.id = action_id));
create policy grc_action_ext_insert on public.grc_action_extensions for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and requested_by = (select auth.uid())
              and exists (select 1 from public.grc_actions a where a.id = action_id and a.owner_id = (select auth.uid())));
create policy grc_action_ext_decide on public.grc_action_extensions for update to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'pending'
         and exists (select 1 from public.grc_actions a where a.id = action_id and public.grc_can('actions.extend', a.department, null)))
  with check (tenant_id = public.current_tenant_id());

-- An action's history (its changes, updates and extensions), for anyone who may see it.
create or replace function public.grc_action_history(p_action uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity, e.before, e.after, e.detail
  from public.grc_audit_events e
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and exists (select 1 from public.grc_actions a where a.id = p_action and public.grc_action_visible(a))
    and (e.entity_id = p_action::text
         or e.entity_id in (select u.id::text from public.grc_action_updates u where u.action_id = p_action)
         or e.entity_id in (select x.id::text from public.grc_action_extensions x where x.action_id = p_action))
  order by e.at desc, e.id desc
  limit 500;
$$;

-- ---------------------------------------------------------------------------
-- Daily reminders and escalation (ACT-03, RISK-05)
-- ---------------------------------------------------------------------------
-- Once per item and interval: 7 days before the due date, on the day it
-- becomes overdue, then weekly while overdue (owner, their line manager, the
-- verifier); risk reviews 14 days ahead and weekly once overdue (owner).
-- Notices carry references only.

create or replace function public.grc_send_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer := 0;
  a record;
  r record;
  wk text := to_char(p_today, 'IYYY-IW');
  v_ref text;
  who uuid;
begin
  for a in
    select x.*, p.manager_id from public.grc_actions x left join public.profiles p on p.id = x.owner_id
    where x.status <> 'closed'
  loop
    if a.current_due = p_today + 7 then
      v_ref := 'grc:remind:' || a.id || ':' || a.current_due;
      if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = a.owner_id) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (a.tenant_id, a.owner_id, 'approval', 'Action ' || a.ref || ' is due in 7 days', 'Submit your evidence before the due date.', '/grc/actions/' || a.id, 'grc', v_ref, a.current_due);
        n := n + 1;
      end if;
    elsif a.current_due < p_today and a.status <> 'submitted' then
      v_ref := 'grc:overdue:' || a.id || ':' || wk;
      foreach who in array array[a.owner_id, a.manager_id, a.verifier_id] loop
        if who is not null and not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
          values (a.tenant_id, who, 'approval', 'Overdue: action ' || a.ref || ' (due ' || to_char(a.current_due, 'DD Mon YYYY') || ')',
                  case when who = a.owner_id then 'Submit the evidence or request an extension.' else 'An action you oversee is overdue.' end,
                  '/grc/actions/' || a.id, 'grc', v_ref);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;
  for r in select * from public.grc_risks where status = 'active' and next_review is not null loop
    if r.next_review = p_today + 14 or (r.next_review < p_today) then
      v_ref := 'grc:review:' || r.id || ':' || case when r.next_review < p_today then wk else r.next_review::text end;
      if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = r.owner_id) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
        values (r.tenant_id, r.owner_id, 'approval',
                case when r.next_review < p_today then 'Overdue review: risk ' || r.ref else 'Risk ' || r.ref || ' is due for review in 14 days' end,
                'Start the reassessment from the risk record.', '/grc/risks/' || r.id, 'grc', v_ref);
        n := n + 1;
      end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.grc_send_reminders(date) from public, anon, authenticated;

-- Another person's level for a capability (members only): used to check
-- that an audit finding's action is verified by Internal Audit.
create or replace function public.grc_level_of(p_profile uuid, cap text)
returns text language sql stable security definer set search_path = public as $$
  select case when not public.grc_is_member() then 'none' else coalesce(
    (select l from (
       select r.permissions ->> cap as l
       from public.grc_access a join public.grc_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
       where a.profile_id = p_profile and a.tenant_id = public.current_tenant_id()
         and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
     ) x where l in ('all','scoped','own')
     order by case l when 'all' then 1 when 'scoped' then 2 else 3 end limit 1), 'none') end;
$$;
