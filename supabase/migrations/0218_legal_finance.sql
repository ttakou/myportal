-- MyLegal stage 4 — financial exposure & provisions (§07 FIN-01..04), external
-- counsel & legal expenditure (§08 COU-01..03), disputes, decisions,
-- settlement & enforcement (§09 DIS-01..05).
--
-- Money is never netted automatically and never written to the accounting
-- ledger: amounts carry their currency, and a non-base currency carries its
-- documented rate, date and source so totals can be reproduced (FIN-04).
-- Legal's exposure assessment and Finance's provision are separate records,
-- each approved by someone other than its author; only a Finance role
-- approves provisions (FIN-02). Approved assessments and reconciled costs are
-- final. A settlement cannot be approved except by a holder of the delegated
-- authority who did not propose it (DIS-02). Ledger (SUN) references are
-- unique, so the same transaction is never counted twice (FIN-03).
--
-- Who sees money: "finance.view" — "all" (Finance, Internal Audit, Legal
-- Manager) across the portfolio except restricted matters, "assigned" only
-- on matters the person may already see.

update public.legal_roles r set permissions = r.permissions || x.p
from (values
  ('owner',          '{"finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all"}'::jsonb),
  ('legal_manager',  '{"finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all"}'::jsonb),
  ('legal_officer',  '{"finance.view":"assigned"}'::jsonb),
  ('executive',      '{"finance.view":"assigned","settlement.approve":"assigned"}'::jsonb),
  ('finance',        '{"finance.view":"all","finance.approve":"all"}'::jsonb),
  ('internal_audit', '{"finance.view":"all"}'::jsonb)
) as x(k, p)
where r.key = x.k;

alter table public.legal_settings add column if not exists base_currency text not null default 'XAF' check (base_currency ~ '^[A-Z]{3}$');
alter table public.legal_proceedings add column if not exists tribunal text;
alter table public.legal_proceedings add column if not exists seat text;

-- May the signed-in user see the money of this matter?
create or replace function public.legal_finance_visible(p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_matters m
    where m.id = p_matter and m.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and (
        (public.legal_level('finance.view') = 'all'
          and (m.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all' or public.legal_member_permission(m.id) is not null))
        or (public.legal_level('finance.view') = 'assigned' and public.legal_matter_visible(m.id))
      ));
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- FIN-01: Legal's exposure assessment (claim and counterclaim kept apart).
create table if not exists public.legal_exposures (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  matter_id      uuid not null references public.legal_matters(id) on delete cascade,
  assessed_on    date not null default current_date,
  currency       text not null check (currency ~ '^[A-Z]{3}$'),
  claim_amount   numeric(18,2) not null default 0 check (claim_amount >= 0),
  counterclaim_amount numeric(18,2) not null default 0 check (counterclaim_amount >= 0),
  low_amount     numeric(18,2) not null check (low_amount >= 0),
  base_amount    numeric(18,2) not null check (base_amount >= low_amount),
  high_amount    numeric(18,2) not null check (high_amount >= base_amount),
  probability_pct smallint check (probability_pct between 0 and 100),
  rationale      text not null check (length(trim(rationale)) > 0),
  fx_rate        numeric(18,8) check (fx_rate > 0),
  fx_date        date,
  fx_source      text,
  status         text not null default 'draft' check (status in ('draft','approved')),
  assessed_by    uuid not null references public.profiles(id) default auth.uid(),
  approved_by    uuid references public.profiles(id),
  approved_at    timestamptz,
  created_at     timestamptz not null default now(),
  check (approved_by is null or approved_by <> assessed_by),
  check (status = 'draft' or approved_by is not null),
  check (fx_rate is null or (fx_date is not null and length(trim(coalesce(fx_source, ''))) > 0))
);

-- FIN-02: Finance's provision / contingent liability review.
create table if not exists public.legal_provisions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  matter_id       uuid not null references public.legal_matters(id) on delete cascade,
  review_date     date not null default current_date,
  currency        text not null check (currency ~ '^[A-Z]{3}$'),
  provision_amount numeric(18,2) not null check (provision_amount >= 0),
  contingent      text not null default 'none' check (contingent in ('none','disclosed','remote')),
  accounting_ref  text,
  rationale       text not null check (length(trim(rationale)) > 0),
  fx_rate         numeric(18,8) check (fx_rate > 0),
  fx_date         date,
  fx_source       text,
  status          text not null default 'draft' check (status in ('draft','approved')),
  prepared_by     uuid not null references public.profiles(id) default auth.uid(),
  approved_by     uuid references public.profiles(id),
  approved_at     timestamptz,
  created_at      timestamptz not null default now(),
  check (approved_by is null or approved_by <> prepared_by),
  check (status = 'draft' or approved_by is not null),
  check (fx_rate is null or (fx_date is not null and length(trim(coalesce(fx_source, ''))) > 0))
);

-- COU-01: external firms and their engagement on matters.
create table if not exists public.legal_firms (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  name            text not null check (length(trim(name)) between 2 and 200),
  contacts        text,
  specializations text,
  conflict_declared boolean not null default false,
  conflict_note   text,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists legal_firms_name on public.legal_firms (tenant_id, lower(trim(name)));

create table if not exists public.legal_engagements (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  matter_id      uuid not null references public.legal_matters(id) on delete cascade,
  firm_id        uuid not null references public.legal_firms(id),
  lead_counsel   text,
  terms          text,
  start_date     date not null,
  end_date       date,
  currency       text not null check (currency ~ '^[A-Z]{3}$'),
  budget_amount  numeric(18,2) check (budget_amount >= 0),
  fee_cap        numeric(18,2) check (fee_cap >= 0),
  conflict_status text not null default 'pending' check (conflict_status in ('pending','cleared','conflict')),
  status         text not null default 'active' check (status in ('active','ended')),
  rating         smallint check (rating between 1 and 5),
  evaluation     text,
  created_by     uuid references public.profiles(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);

-- FIN-03 / COU-02: fees, commitments, awards, settlements, recoveries — with the ledger reference.
create table if not exists public.legal_costs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  matter_id     uuid not null references public.legal_matters(id) on delete cascade,
  engagement_id uuid references public.legal_engagements(id),
  kind          text not null check (kind in ('fee_invoice','commitment','court_fee','expense','award_paid','award_received','settlement_paid','settlement_received','recovery')),
  txn_date      date not null,
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  amount        numeric(18,2) not null check (amount > 0),
  fx_rate       numeric(18,8) check (fx_rate > 0),
  fx_date       date,
  fx_source     text,
  ledger_ref    text,
  description   text,
  reconciled_by uuid references public.profiles(id),
  reconciled_at timestamptz,
  created_by    uuid not null references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  check (fx_rate is null or (fx_date is not null and length(trim(coalesce(fx_source, ''))) > 0)),
  check ((reconciled_by is null) = (reconciled_at is null)),
  check (reconciled_by is null or ledger_ref is not null)
);
create unique index if not exists legal_costs_ledger_ref on public.legal_costs (tenant_id, lower(trim(ledger_ref))) where ledger_ref is not null;

-- DIS-03: court decisions, orders and awards.
create table if not exists public.legal_decisions (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  matter_id       uuid not null references public.legal_matters(id) on delete cascade,
  proceeding_id   uuid references public.legal_proceedings(id),
  document_id     uuid references public.legal_documents(id),
  decided_on      date not null,
  decision_type   text not null check (decision_type in ('judgment','order','award','ruling','dismissal','other')),
  outcome         text not null check (outcome in ('favourable','unfavourable','partial','neutral')),
  summary         text not null check (length(trim(summary)) > 0),
  currency        text check (currency ~ '^[A-Z]{3}$'),
  amount_awarded  numeric(18,2) check (amount_awarded >= 0),
  costs_awarded   numeric(18,2) check (costs_awarded >= 0),
  award_direction text check (award_direction in ('against_company','in_favour')),
  served_on       date,
  finality        text not null default 'not_final' check (finality in ('not_final','appealed','final')),
  appeal_assessment text,
  created_by      uuid not null references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (amount_awarded is null or currency is not null)
);

-- DIS-01/02: negotiations and settlements — never "approved" without an authorised approver.
create table if not exists public.legal_settlements (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  matter_id     uuid not null references public.legal_matters(id) on delete cascade,
  proposed_on   date not null default current_date,
  direction     text not null check (direction in ('company_pays','company_receives','non_monetary')),
  currency      text check (currency ~ '^[A-Z]{3}$'),
  amount        numeric(18,2) check (amount >= 0),
  terms         text not null check (length(trim(terms)) > 0),
  authority     text not null check (length(trim(authority)) > 0),
  expires_on    date,
  status        text not null default 'proposed' check (status in ('proposed','approved','rejected','signed','withdrawn','expired')),
  proposed_by   uuid not null references public.profiles(id) default auth.uid(),
  approved_by   uuid references public.profiles(id),
  approved_at   timestamptz,
  decision_note text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (approved_by is null or approved_by <> proposed_by),
  check (status not in ('approved','signed') or approved_by is not null),
  check (direction = 'non_monetary' or (amount is not null and currency is not null))
);

-- DIS-04: what must still happen — payments, recoveries, enforcement steps — until reconciled.
create table if not exists public.legal_obligations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  matter_id     uuid not null references public.legal_matters(id) on delete cascade,
  decision_id   uuid references public.legal_decisions(id),
  settlement_id uuid references public.legal_settlements(id),
  kind          text not null check (kind in ('payment_out','payment_in','enforcement','undertaking','other')),
  description   text not null check (length(trim(description)) > 0),
  currency      text check (currency ~ '^[A-Z]{3}$'),
  amount        numeric(18,2) check (amount >= 0),
  due_date      date,
  status        text not null default 'open' check (status in ('open','completed','waived')),
  evidence_note text,
  completed_by  uuid references public.profiles(id),
  completed_at  timestamptz,
  reconciled_by uuid references public.profiles(id),
  reconciled_at timestamptz,
  created_by    uuid not null references public.profiles(id) default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (status = 'open' or (completed_by is not null and length(trim(coalesce(evidence_note, ''))) > 0)),
  check (reconciled_by is null or status <> 'open')
);

-- ---------------------------------------------------------------------------
-- Guards: approvals and reconciliations only through their steps; final is final
-- ---------------------------------------------------------------------------
create or replace function public.legal_finance_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare step boolean := coalesce(current_setting('legal.finance', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if tg_table_name in ('legal_exposures','legal_provisions') then
      new.status := 'draft'; new.approved_by := null; new.approved_at := null;
    elsif tg_table_name = 'legal_settlements' then
      new.status := 'proposed'; new.approved_by := null; new.approved_at := null; new.proposed_by := coalesce((select auth.uid()), new.proposed_by);
    elsif tg_table_name = 'legal_costs' then
      new.reconciled_by := null; new.reconciled_at := null; new.created_by := coalesce((select auth.uid()), new.created_by);
    elsif tg_table_name = 'legal_obligations' then
      new.status := 'open'; new.completed_by := null; new.completed_at := null; new.reconciled_by := null; new.reconciled_at := null;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if tg_table_name in ('legal_exposures','legal_provisions') and old.status = 'draft' and not step then return old; end if;
    if tg_table_name = 'legal_costs' and old.reconciled_by is null then return old; end if;
    raise exception 'This financial record is kept: it cannot be deleted.';
  end if;
  if step then return new; end if;
  if tg_table_name in ('legal_exposures','legal_provisions') then
    if old.status = 'approved' then raise exception 'An approved assessment is final; record a new one.'; end if;
    if new.status <> old.status or new.approved_by is distinct from old.approved_by then raise exception 'Approval is recorded by the approval step only.'; end if;
  elsif tg_table_name = 'legal_costs' then
    if old.reconciled_by is not null then raise exception 'A reconciled transaction is final.'; end if;
    if new.reconciled_by is distinct from old.reconciled_by then raise exception 'Reconciliation is recorded by Finance only.'; end if;
  elsif tg_table_name = 'legal_settlements' then
    if new.approved_by is distinct from old.approved_by or (new.status in ('approved','rejected') and new.status <> old.status) then
      raise exception 'Approval is recorded by the approval step only.';
    end if;
    if old.status in ('approved','signed') and (new.amount, new.currency, new.terms, new.direction) is distinct from (old.amount, old.currency, old.terms, old.direction) then
      raise exception 'Approved terms cannot change; propose a new settlement.';
    end if;
  elsif tg_table_name = 'legal_obligations' then
    if new.reconciled_by is distinct from old.reconciled_by then raise exception 'Reconciliation is recorded by Finance only.'; end if;
    if old.reconciled_by is not null then raise exception 'A reconciled obligation is final.'; end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['legal_exposures','legal_provisions','legal_costs','legal_settlements','legal_obligations'] loop
    execute format('drop trigger if exists legal_finance_guard on public.%I', t);
    execute format('create trigger legal_finance_guard before insert or update or delete on public.%I for each row execute function public.legal_finance_guard()', t);
  end loop;
  foreach t in array array['legal_exposures','legal_provisions','legal_firms','legal_engagements','legal_costs','legal_decisions','legal_settlements','legal_obligations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
  foreach t in array array['legal_firms','legal_engagements','legal_decisions','legal_settlements','legal_obligations'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- Approval steps.
create or replace function public.legal_approve(p_kind text, p_id uuid, p_decision text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r record; me uuid := (select auth.uid());
begin
  if p_kind = 'exposure' then
    select * into r from public.legal_exposures where id = p_id for update;
    if r.id is null or not public.legal_finance_visible(r.matter_id) or public.legal_level('exposure.approve') = 'none' or not public.legal_matter_visible(r.matter_id) then
      raise exception 'Approving an exposure assessment needs Legal approval authority.';
    end if;
    if r.assessed_by = me then raise exception 'You prepared this assessment; someone else must approve it.'; end if;
    if r.status <> 'draft' then raise exception 'Already approved.'; end if;
    perform set_config('legal.finance', 'on', true);
    update public.legal_exposures set status = 'approved', approved_by = me, approved_at = now() where id = p_id;
  elsif p_kind = 'provision' then
    select * into r from public.legal_provisions where id = p_id for update;
    if r.id is null or not public.legal_finance_visible(r.matter_id) or public.legal_level('finance.approve') = 'none' then
      raise exception 'Only Finance approves provisions and accounting values.';
    end if;
    if r.prepared_by = me then raise exception 'You prepared this provision; someone else in Finance must approve it.'; end if;
    if r.status <> 'draft' then raise exception 'Already approved.'; end if;
    perform set_config('legal.finance', 'on', true);
    update public.legal_provisions set status = 'approved', approved_by = me, approved_at = now() where id = p_id;
  elsif p_kind = 'settlement' then
    select * into r from public.legal_settlements where id = p_id for update;
    if r.id is null or not public.legal_matter_visible(r.matter_id) or public.legal_level('settlement.approve') = 'none' then
      raise exception 'Approving a settlement needs delegated settlement authority.';
    end if;
    if r.proposed_by = me then raise exception 'You proposed this settlement; someone else with authority must decide.'; end if;
    if r.status <> 'proposed' then raise exception 'This settlement is not awaiting a decision.'; end if;
    if p_decision not in ('approved','rejected') then raise exception 'Approve or reject.'; end if;
    if p_decision = 'rejected' and length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Give the reason for rejecting.'; end if;
    perform set_config('legal.finance', 'on', true);
    update public.legal_settlements set status = p_decision, approved_by = case when p_decision = 'approved' then me else null end,
           approved_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = p_id;
    insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, privileged, created_by)
    values (r.tenant_id, r.matter_id, 'decision', 'Settlement ' || p_decision, nullif(trim(coalesce(p_note, '')), ''), true, me);
  elsif p_kind in ('cost','obligation') then
    if public.legal_level('finance.approve') = 'none' then raise exception 'Reconciliation is done by Finance.'; end if;
    perform set_config('legal.finance', 'on', true);
    if p_kind = 'cost' then
      select * into r from public.legal_costs where id = p_id for update;
      if r.id is null or not public.legal_finance_visible(r.matter_id) then raise exception 'Not allowed.'; end if;
      if r.ledger_ref is null then raise exception 'Add the ledger (SUN) reference before reconciling.'; end if;
      update public.legal_costs set reconciled_by = me, reconciled_at = now() where id = p_id and reconciled_by is null;
    else
      select * into r from public.legal_obligations where id = p_id for update;
      if r.id is null or not public.legal_finance_visible(r.matter_id) then raise exception 'Not allowed.'; end if;
      if r.status = 'open' then raise exception 'The obligation must be completed (with evidence) first.'; end if;
      update public.legal_obligations set reconciled_by = me, reconciled_at = now() where id = p_id and reconciled_by is null;
    end if;
  else
    raise exception 'Unknown record.';
  end if;
  perform set_config('legal.finance', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  -- Financial records: read with finance visibility; written by people who work on the matter
  -- (provisions and costs also by Finance).
  foreach t in array array['legal_exposures','legal_provisions','legal_costs','legal_settlements','legal_obligations','legal_decisions','legal_engagements'] loop
    execute format('create policy %I on public.%I for select to authenticated using (tenant_id = public.current_tenant_id() and (public.legal_finance_visible(matter_id) or (%L = ''legal_decisions'' and public.legal_matter_visible(matter_id))))', t || '_select', t, t);
  end loop;
  foreach t in array array['legal_exposures','legal_settlements','legal_obligations','legal_decisions','legal_engagements'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id)) with check (tenant_id = public.current_tenant_id())', t || '_update', t);
  end loop;
  foreach t in array array['legal_provisions','legal_costs'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check (tenant_id = public.current_tenant_id() and (public.legal_matter_editable(matter_id) or (public.legal_level(''finance.approve'') <> ''none'' and public.legal_finance_visible(matter_id))))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (tenant_id = public.current_tenant_id() and (public.legal_matter_editable(matter_id) or (public.legal_level(''finance.approve'') <> ''none'' and public.legal_finance_visible(matter_id)))) with check (tenant_id = public.current_tenant_id())', t || '_update', t);
  end loop;
end $$;
create policy legal_exposures_delete on public.legal_exposures for delete to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft' and assessed_by = (select auth.uid()));
create policy legal_provisions_delete on public.legal_provisions for delete to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft' and prepared_by = (select auth.uid()));
create policy legal_costs_delete on public.legal_costs for delete to authenticated
  using (tenant_id = public.current_tenant_id() and reconciled_by is null and created_by = (select auth.uid()));

-- Firm directory: the legal team and Finance read it; counsel.manage maintains it.
create policy legal_firms_select on public.legal_firms for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member()
         and (public.legal_level('matters.edit') <> 'none' or public.legal_level('finance.view') <> 'none' or public.legal_level('counsel.manage') <> 'none'));
create policy legal_firms_write on public.legal_firms for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('counsel.manage') <> 'none')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('counsel.manage') <> 'none');

-- ---------------------------------------------------------------------------
-- History of a matter: any record carrying its matter_id, plus versions and reschedules
-- ---------------------------------------------------------------------------
create or replace function public.legal_matter_history(p_matter uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  with hidden as (
    select not public.legal_matter_editable(p_matter) as ro, not public.legal_finance_visible(p_matter) as nofin
  )
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity,
         case when (h.ro and e.entity in ('legal_chronology','legal_documents','legal_settlements')
                    and (coalesce((e.after ->> 'privileged')::boolean, false) or coalesce(e.after ->> 'classification', e.before ->> 'classification', '') = 'privileged' or e.entity = 'legal_settlements'))
                   or (h.nofin and e.entity in ('legal_exposures','legal_provisions','legal_costs','legal_settlements','legal_obligations','legal_engagements'))
              then null else e.before end,
         case when (h.ro and e.entity in ('legal_chronology','legal_documents','legal_settlements')
                    and (coalesce((e.after ->> 'privileged')::boolean, false) or coalesce(e.after ->> 'classification', e.before ->> 'classification', '') = 'privileged' or e.entity = 'legal_settlements'))
                   or (h.nofin and e.entity in ('legal_exposures','legal_provisions','legal_costs','legal_settlements','legal_obligations','legal_engagements'))
              then null else e.after end,
         e.detail
  from public.legal_audit_events e
  cross join hidden h
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and public.legal_matter_visible(p_matter)
    and (e.entity_id = p_matter::text
         or coalesce(e.after ->> 'matter_id', e.before ->> 'matter_id') = p_matter::text
         or e.entity_id in (select c.id::text from public.legal_deadline_changes c join public.legal_deadlines x on x.id = c.deadline_id where x.matter_id = p_matter)
         or e.entity_id in (select v.id::text from public.legal_document_versions v join public.legal_documents x on x.id = v.document_id where x.matter_id = p_matter))
  order by e.at desc, e.id desc
  limit 500;
$$;

-- Finance's portfolio view (no strategy): reference, title, stage and risk of the matters whose money they may see.
create or replace function public.legal_finance_matters()
returns table (id uuid, ref text, title text, stage text, risk_rating text, category text, officer text)
language sql stable security definer set search_path = public as $$
  select m.id, m.ref, m.title, m.stage, m.risk_rating, m.category, coalesce(p.full_name, p.email, '—')
  from public.legal_matters m left join public.profiles p on p.id = m.officer_id
  where m.tenant_id = public.current_tenant_id() and public.legal_finance_visible(m.id)
  order by m.ref;
$$;

-- New organisations get the complete role catalogue as it stands after stage 4.
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all","finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all"}', true),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all"}', true),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned","finance.view":"assigned"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned","finance.view":"assigned","settlement.approve":"assigned"}', true),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.',
    '{"matters.view":"assigned","finance.view":"all","finance.approve":"all"}', true),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all","finance.view":"all"}', true),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned"}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;

update public.legal_roles set description = 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.' where key = 'finance';
