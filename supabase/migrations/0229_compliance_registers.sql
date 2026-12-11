-- MyCompliance stage 4a: domain compliance registers (P2).
--   CMP-JV  joint venture & partner compliance
--   CMP-FIN tax, customs & financial compliance (no posting, no tax calculation)
--   CMP-HSE HSE & environmental compliance (Enablon stays authoritative)
--   CMP-TPR third-party & contractor compliance (flag for review, never auto-sanction)
--   CMP-OPS operational & equipment compliance (Ultimo stays the work-order system)
--
-- One register engine, typed by domain and kind. Access is granted per domain
-- (domain.<x>: all / assigned / none), management per department
-- (registers.manage), and restricted partner items need registers.restricted.
-- Every item follows open → submitted → verified (by someone other than its
-- owner and submitter) and keeps its evidence; overdue or expired mandatory
-- items raise one non-compliance (third parties: one review flag instead).

update public.cmp_roles r set permissions = r.permissions || x.p
from (values
  ('owner',                  '{"domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.manage":"all","registers.restricted":"all"}'::jsonb),
  ('compliance_coordinator', '{"domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.manage":"all","registers.restricted":"all"}'::jsonb),
  ('legal_manager',          '{"domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.restricted":"all"}'::jsonb),
  ('department_manager',     '{"domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned","registers.manage":"assigned"}'::jsonb),
  ('obligation_owner',       '{"domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned"}'::jsonb),
  ('finance_reviewer',       '{"domain.jv":"all","domain.finance":"all"}'::jsonb),
  ('internal_auditor',       '{"domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all"}'::jsonb)
) as x(k, p)
where r.key = x.k;

create or replace function public.cmp_register_kind_ok(p_domain text, p_kind text)
returns boolean language sql immutable as $$
  select case p_domain
    when 'jv' then p_kind in ('partner_obligation','wp_budget_approval','cash_call','partner_audit','partner_report','committee_resolution')
    when 'finance' then p_kind in ('declaration','payment','tax_certificate','temporary_import','exemption','guarantee','audit_request')
    when 'hse' then p_kind in ('submission','permit_condition','monitoring','emergency_exercise','inspection')
    when 'third_party' then p_kind in ('due_diligence','prequalification','insurance','certification','sanctions_screening','hse_commitment','local_content_commitment')
    when 'equipment' then p_kind in ('inspection','certification','calibration','safety_test')
    else false end;
$$;

create table if not exists public.cmp_register_items (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  domain            text not null check (domain in ('jv','finance','hse','third_party','equipment')),
  kind              text not null,
  title             text not null check (length(trim(title)) between 3 and 300),
  description       text,
  department        text not null,
  owner_id          uuid references public.profiles(id),
  deputy_id         uuid references public.profiles(id),
  counterparty      text,            -- partner, authority, vendor
  counterparty_ref  text,            -- vendor number, partner code
  agreement         text,            -- JOA, contract, declaration form
  contract_id       uuid references public.cmp_contracts(id),
  asset             text,
  equipment_ref     text,
  period_label      text,
  due_date          date,
  expiry_date       date,
  mandatory         boolean not null default true,
  severity          text not null default 'medium' check (severity in ('low','medium','high','critical')),
  amount            numeric(18,2) check (amount >= 0),
  currency          text check (currency ~ '^[A-Z]{3}$'),
  external_system   text check (external_system in ('SUN','Enablon','Ultimo','GPP','EnergySys','HR','other')),
  external_ref      text,
  external_as_of    date,
  legal_ref         text,
  approval_required boolean not null default false,
  approval_ref      text,
  approved_on       date,
  outcome           text check (outcome in ('clear','conditional','non_compliant','pending')),
  obligation_id     uuid references public.cmp_obligations(id),
  permit_id         uuid references public.cmp_permits(id),
  restricted        boolean not null default false,
  review_flag       text check (review_flag in ('expired_evidence','conditional','non_compliant')),
  flag_note         text,
  flagged_at        timestamptz,
  status            text not null default 'open' check (status in ('open','submitted','verified','cancelled','superseded')),
  status_note       text,
  submitted_by      uuid references public.profiles(id),
  submitted_at      timestamptz,
  verified_by       uuid references public.profiles(id),
  verified_at       timestamptz,
  renewed_from_id   uuid references public.cmp_register_items(id),
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  check (public.cmp_register_kind_ok(domain, kind)),
  check (amount is null or currency is not null),
  check (owner_id is null or owner_id is distinct from deputy_id),
  check (verified_by is null or verified_by <> submitted_by)
);
create index if not exists cmp_register_items_domain on public.cmp_register_items (tenant_id, domain, status);
create index if not exists cmp_register_items_counterparty on public.cmp_register_items (tenant_id, domain, counterparty);

-- Visibility: the domain grant, then the restriction.
create or replace function public.cmp_register_row_visible(r public.cmp_register_items)
returns boolean language sql stable security definer set search_path = public as $$
  select r.tenant_id = public.current_tenant_id() and public.cmp_is_member()
    and (not r.restricted or public.cmp_level('registers.restricted') = 'all')
    and (public.cmp_level('domain.' || r.domain) = 'all'
         or (public.cmp_level('domain.' || r.domain) = 'assigned'
             and ((select auth.uid()) in (r.owner_id, r.deputy_id, r.created_by) or r.department = any (public.cmp_my_departments()))));
$$;
create or replace function public.cmp_register_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_register_row_visible(r) from public.cmp_register_items r where r.id = p_id), false);
$$;
-- Managers set the terms, verify, cancel and flag.
create or replace function public.cmp_register_row_editable(r public.cmp_register_items)
returns boolean language sql stable security definer set search_path = public as $$
  select public.cmp_register_row_visible(r) and (public.cmp_level('registers.manage') = 'all'
    or (public.cmp_level('registers.manage') = 'assigned' and r.department = any (public.cmp_my_departments())));
$$;
create or replace function public.cmp_register_editable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_register_row_editable(r) from public.cmp_register_items r where r.id = p_id), false);
$$;
-- Owners and deputies work the item (evidence, references, submission).
create or replace function public.cmp_register_workable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_register_row_editable(r) or (public.cmp_register_row_visible(r) and (select auth.uid()) in (r.owner_id, r.deputy_id))
                   from public.cmp_register_items r where r.id = p_id), false);
$$;

create or replace function public.cmp_register_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare prev public.cmp_register_items;
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, case new.domain when 'jv' then 'JV' when 'finance' then 'FIN' when 'hse' then 'HSE' when 'third_party' then 'TPR' else 'OPS' end);
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'open'; new.submitted_by := null; new.submitted_at := null; new.verified_by := null; new.verified_at := null;
    new.review_flag := null; new.flag_note := null; new.flagged_at := null;
    if new.restricted and public.cmp_level('registers.restricted') <> 'all' then raise exception 'You cannot create restricted items.'; end if;
    if new.renewed_from_id is not null then
      select * into prev from public.cmp_register_items where id = new.renewed_from_id;
      if prev.id is null or prev.domain <> new.domain or not public.cmp_register_row_editable(prev) then raise exception 'You cannot renew that item.'; end if;
      if prev.status in ('cancelled','superseded') then raise exception 'That item is no longer current.'; end if;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Register items are kept; cancel them with a reason instead.'; end if;
  if new.ref <> old.ref or new.domain <> old.domain or new.created_by is distinct from old.created_by or new.renewed_from_id is distinct from old.renewed_from_id then
    raise exception 'Not allowed.';
  end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.submitted_by, new.submitted_at, new.verified_by, new.verified_at, new.review_flag, new.flag_note, new.flagged_at)
       is distinct from (old.status, old.submitted_by, old.submitted_at, old.verified_by, old.verified_at, old.review_flag, old.flag_note, old.flagged_at) then
      raise exception 'Move an item with its workflow steps.';
    end if;
    if old.status in ('verified','cancelled','superseded') then raise exception 'This item is closed; register a renewal instead.'; end if;
    if old.status = 'submitted' and (new.amount, new.currency, new.external_ref, new.approval_ref) is distinct from (old.amount, old.currency, old.external_ref, old.approval_ref) then
      raise exception 'Figures and references are frozen while awaiting verification; have it returned first.';
    end if;
    if new.restricted is distinct from old.restricted and public.cmp_level('registers.restricted') <> 'all' then raise exception 'Only holders of restricted access change the restriction.'; end if;
    -- Owners and deputies report figures, references and approvals; managers set everything else.
    if not public.cmp_register_row_editable(old) and
       (new.kind, new.title, new.description, new.department, new.owner_id, new.deputy_id, new.counterparty, new.counterparty_ref, new.agreement, new.contract_id,
        new.asset, new.equipment_ref, new.period_label, new.due_date, new.expiry_date, new.mandatory, new.severity, new.external_system, new.approval_required,
        new.outcome, new.obligation_id, new.permit_id, new.restricted)
       is distinct from
       (old.kind, old.title, old.description, old.department, old.owner_id, old.deputy_id, old.counterparty, old.counterparty_ref, old.agreement, old.contract_id,
        old.asset, old.equipment_ref, old.period_label, old.due_date, old.expiry_date, old.mandatory, old.severity, old.external_system, old.approval_required,
        old.outcome, old.obligation_id, old.permit_id, old.restricted) then
      raise exception 'The item terms are set by its managers; you can record figures, references and approvals.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_register_guard on public.cmp_register_items;
create trigger cmp_register_guard before insert or update or delete on public.cmp_register_items for each row execute function public.cmp_register_guard();

-- A renewal supersedes the item it renews (history kept).
create or replace function public.cmp_register_renewed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.renewed_from_id is not null then
    perform set_config('cmp.transition', 'on', true);
    update public.cmp_register_items set status = 'superseded', status_note = 'Renewed by ' || new.ref where id = new.renewed_from_id and status in ('open','submitted','verified');
    perform set_config('cmp.transition', 'off', true);
  end if;
  return null;
end $$;
drop trigger if exists cmp_register_renewed on public.cmp_register_items;
create trigger cmp_register_renewed after insert on public.cmp_register_items for each row execute function public.cmp_register_renewed();

-- Workflow: submit, verify / return, cancel, review flags (third parties).
create or replace function public.cmp_register_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.cmp_register_items; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into r from public.cmp_register_items where id = p_id for update;
  if r.id is null or not public.cmp_register_workable(r.id) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'submit' then
    if r.status <> 'open' then raise exception 'Only an open item is submitted.'; end if;
    if not exists (select 1 from public.cmp_files f where f.container = 'register' and f.container_id = r.id) then raise exception 'Attach the evidence first.'; end if;
    if r.domain = 'finance' and r.kind in ('declaration','payment') and r.external_ref is null then raise exception 'Record the accounting (SUN) or payment reference first.'; end if;
    if r.kind = 'sanctions_screening' and (r.outcome is null or r.outcome = 'pending') then raise exception 'A manager records the approved screening outcome first.'; end if;
    if r.approval_required and r.approval_ref is null then raise exception 'Record the approval reference first.'; end if;
    update public.cmp_register_items set status = 'submitted', submitted_by = me, submitted_at = now(), status_note = note where id = r.id;
  elsif p_step in ('verify','return') then
    if not public.cmp_register_row_editable(r) then raise exception 'Verifying needs register management rights.'; end if;
    if r.status <> 'submitted' then raise exception 'Nothing to verify.'; end if;
    if me in (r.owner_id, r.submitted_by) then raise exception 'You own or submitted this item; someone else verifies it.'; end if;
    if p_step = 'verify' then
      update public.cmp_register_items set status = 'verified', verified_by = me, verified_at = now(), status_note = coalesce(note, status_note),
             review_flag = case when review_flag = 'expired_evidence' then null else review_flag end where id = r.id;
    else
      if note is null then raise exception 'Say what is missing.'; end if;
      update public.cmp_register_items set status = 'open', submitted_by = null, submitted_at = null, status_note = 'Returned: ' || note where id = r.id;
    end if;
  elsif p_step = 'cancel' then
    if not public.cmp_register_row_editable(r) then raise exception 'Needs register management rights.'; end if;
    if r.status in ('cancelled','superseded') then raise exception 'Already closed.'; end if;
    if note is null then raise exception 'Give the reason.'; end if;
    update public.cmp_register_items set status = 'cancelled', status_note = note where id = r.id;
  elsif p_step in ('flag_conditional','flag_non_compliant','clear_flag') then
    if not public.cmp_register_row_editable(r) then raise exception 'Needs register management rights.'; end if;
    if note is null then raise exception 'Record the basis of the decision.'; end if;
    update public.cmp_register_items
       set review_flag = case p_step when 'flag_conditional' then 'conditional' when 'flag_non_compliant' then 'non_compliant' else null end,
           flag_note = note, flagged_at = case when p_step = 'clear_flag' then null else now() end
     where id = r.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_register_items', r.id::text, r.ref, p_step || coalesce(': ' || note, ''));
end $$;

-- ---------------------------------------------------------------------------
-- Non-compliance from register items
-- ---------------------------------------------------------------------------
alter table public.cmp_exceptions add column if not exists register_item_id uuid references public.cmp_register_items(id);
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_exceptions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%permit_expiry%' loop
    execute format('alter table public.cmp_exceptions drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_exceptions add constraint cmp_exceptions_source_check check (source in ('manual','overdue','permit_expiry','verification','register_overdue','register_expiry'));
create unique index if not exists cmp_exceptions_one_register on public.cmp_exceptions (register_item_id, source) where source in ('register_overdue','register_expiry');

create or replace function public.cmp_exception_row_visible(e public.cmp_exceptions)
returns boolean language sql stable security definer set search_path = public as $$
  select e.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    public.cmp_level('obligations.view') = 'all'
    or (select auth.uid()) in (e.owner_id, e.created_by)
    or (e.obligation_id is not null and public.cmp_obligation_visible(e.obligation_id))
    or (e.permit_id is not null and public.cmp_permit_visible(e.permit_id))
    or (e.register_item_id is not null and public.cmp_register_visible(e.register_item_id))
    or (public.cmp_level('obligations.view') = 'assigned' and e.department = any (public.cmp_my_departments()))
    or exists (select 1 from public.cmp_actions a where a.exception_id = e.id and a.owner_id = (select auth.uid())));
$$;

create or replace function public.cmp_exceptions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record; o record; pd text; po uuid;
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'NC');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'open'; new.closed_by := null; new.closed_at := null; new.closure_note := null;
    if new.occurrence_id is not null then
      select * into c from public.cmp_occurrences where id = new.occurrence_id;
      new.obligation_id := c.obligation_id;
    end if;
    if new.obligation_id is not null then
      select * into o from public.cmp_obligations where id = new.obligation_id;
      new.department := coalesce(new.department, o.department);
      new.owner_id := coalesce(new.owner_id, o.owner_id);
    end if;
    if new.permit_id is not null then
      select department, owner_id into pd, po from public.cmp_permits where id = new.permit_id;
      new.department := coalesce(new.department, pd);
      new.owner_id := coalesce(new.owner_id, po);
    end if;
    if new.register_item_id is not null then
      if (select auth.uid()) is not null and not public.cmp_register_visible(new.register_item_id) then raise exception 'Not allowed.'; end if;
      select department, owner_id into pd, po from public.cmp_register_items where id = new.register_item_id;
      new.department := coalesce(new.department, pd);
      new.owner_id := coalesce(new.owner_id, po);
    end if;
    if new.severity = 'critical' then new.escalated_at := now(); end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'A non-compliance record is kept; cancel it with a reason instead.'; end if;
  if new.ref <> old.ref or new.source <> old.source or new.occurrence_id is distinct from old.occurrence_id or new.created_by is distinct from old.created_by
     or new.register_item_id is distinct from old.register_item_id then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.closed_by, new.closed_at) is distinct from (old.status, old.closed_by, old.closed_at) then
      raise exception 'Move a non-compliance through its workflow steps.';
    end if;
    if old.status in ('closed','cancelled') then raise exception 'A closed record is kept as it is.'; end if;
  end if;
  if new.legal_ref is distinct from old.legal_ref and new.legal_ref is not null and old.legal_referred_at is null then new.legal_referred_at := now(); end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Files
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_files'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%submission%' loop
    execute format('alter table public.cmp_files drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_files add constraint cmp_files_container_check check (container in ('submission','source','permit','exception','commitment','contract','register'));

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
    else false end;
$$;

-- ---------------------------------------------------------------------------
-- Daily cycle: reminders, overdue / expired mandatory items.
-- Third parties get a review flag for authorized review, never an automatic
-- sanction; other domains raise one non-compliance per item and cause.
-- Restricted items never put partner details into a non-compliance title.
-- ---------------------------------------------------------------------------
create or replace function public.cmp_register_cycle(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; who uuid; days integer; v_ref text; label text; cause text; d date;
begin
  for r in
    select x.*, s.reminder_days from public.cmp_register_items x join public.cmp_settings s on s.tenant_id = x.tenant_id
    where x.status in ('open','submitted','verified')
  loop
    -- Which date matters: an open item's due date; a verified item's validity.
    if r.status in ('open','submitted') and r.due_date is not null then d := r.due_date; cause := 'register_overdue';
    elsif r.status = 'verified' and r.expiry_date is not null then d := r.expiry_date; cause := 'register_expiry';
    elsif r.status = 'open' and r.expiry_date is not null then d := r.expiry_date; cause := 'register_expiry';
    else continue;
    end if;
    label := case when r.restricted then 'restricted item ' || r.ref else r.ref || ': ' || left(r.title, 120) end;
    days := d - p_today;
    -- Reminders (submitted items are with the verifier: no reminder to the owner).
    if days >= 0 and days = any (r.reminder_days) and r.status <> 'submitted' then
      for who in select x from unnest(array[r.owner_id, r.deputy_id]) x where x is not null loop
        v_ref := 'cmp:reg:' || r.id || ':' || d || ':' || days;
        if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (r.tenant_id, who, 'approval',
                  case when cause = 'register_expiry' then label || ' expires in ' else label || ' is due in ' end || days || ' day' || case when days = 1 then '' else 's' end,
                  case when cause = 'register_expiry' then 'Register the renewal with its evidence.' else 'Attach the evidence and submit it for verification.' end,
                  '/compliance/registers/' || r.id, 'compliance', v_ref, d);
          n := n + 1;
        end if;
      end loop;
    end if;
    -- Past the date: overdue (open only) or expired.
    if days < 0 and r.mandatory and (cause = 'register_expiry' or r.status = 'open') then
      if r.domain = 'third_party' then
        if r.review_flag is null then
          perform set_config('cmp.transition', 'on', true);
          update public.cmp_register_items set review_flag = 'expired_evidence', flagged_at = now(),
                 flag_note = case when cause = 'register_expiry' then 'Mandatory evidence expired on ' else 'Mandatory evidence overdue since ' end || to_char(d, 'DD Mon YYYY') || '; for authorized review.'
           where id = r.id;
          perform set_config('cmp.transition', 'off', true);
          for who in
            select a.profile_id from public.cmp_access a join public.cmp_roles ro on ro.tenant_id = a.tenant_id and ro.key = a.role_key
            where a.tenant_id = r.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
              and (ro.permissions ->> 'registers.manage' = 'all' or (ro.permissions ->> 'registers.manage' = 'assigned' and r.department = any (a.departments)))
              and ro.permissions ->> 'domain.third_party' in ('all','assigned')
              and (not r.restricted or ro.permissions ->> 'registers.restricted' = 'all')
            union select r.owner_id where r.owner_id is not null
          loop
            insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
            values (r.tenant_id, who, 'approval', 'Contractor evidence for review: ' || label, 'Mandatory evidence is missing or expired. Review the contractor''s status; nothing is sanctioned automatically.',
                    '/compliance/registers/' || r.id, 'compliance', 'cmp:reg:flag:' || r.id || ':' || d);
          end loop;
          n := n + 1;
        end if;
      else
        insert into public.cmp_exceptions (tenant_id, title, description, source, register_item_id, department, owner_id, detected_on, severity)
        values (r.tenant_id,
                case when cause = 'register_expiry' then 'Expired: ' else 'Overdue: ' end || label,
                case when cause = 'register_expiry' then 'Validity ended on ' else 'Due on ' end || to_char(d, 'DD Mon YYYY') || ' and not verified.',
                cause, r.id, r.department, r.owner_id, p_today, case when r.severity in ('high','critical') then r.severity else 'medium' end)
        on conflict (register_item_id, source) where source in ('register_overdue','register_expiry') do nothing;
        if found then n := n + 1; end if;
      end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_register_cycle(date) from public, anon, authenticated;

-- Domain figures for the dashboard (reader's scope; restricted items excluded unless cleared).
create or replace function public.cmp_register_kpis(p_department text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with r as (
    select x.* from public.cmp_register_items x
    where public.cmp_register_row_visible(x) and x.status in ('open','submitted','verified')
      and (p_department is null or x.department = p_department)
  ), today as (select (now() at time zone 'Africa/Douala')::date as d)
  select coalesce(jsonb_agg(jsonb_build_object(
    'domain', domain, 'current', n, 'open', open, 'overdue', overdue, 'expired', expired, 'expiring_60', expiring, 'flagged', flagged, 'awaiting_verification', submitted) order by domain), '[]'::jsonb)
  from (
    select domain, count(*) n,
      count(*) filter (where status = 'open') open,
      count(*) filter (where status = 'open' and due_date < (select d from today)) overdue,
      count(*) filter (where expiry_date < (select d from today)) expired,
      count(*) filter (where expiry_date between (select d from today) and (select d from today) + 60) expiring,
      count(*) filter (where review_flag is not null) flagged,
      count(*) filter (where status = 'submitted') submitted
    from r group by domain
  ) z;
$$;

-- ---------------------------------------------------------------------------
-- RLS, audit, timestamps
-- ---------------------------------------------------------------------------
alter table public.cmp_register_items enable row level security;
drop trigger if exists zz_cmp_audit on public.cmp_register_items;
create trigger zz_cmp_audit after insert or update or delete on public.cmp_register_items for each row execute function public.cmp_audit_row();
drop trigger if exists trg_cmp_register_items_updated_at on public.cmp_register_items;
create trigger trg_cmp_register_items_updated_at before update on public.cmp_register_items for each row execute function public.set_updated_at();

create policy cmp_register_select on public.cmp_register_items for select to authenticated using (public.cmp_register_row_visible(cmp_register_items));
create policy cmp_register_insert on public.cmp_register_items for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_is_member()
              and public.cmp_level('domain.' || domain) <> 'none'
              and (public.cmp_level('registers.manage') = 'all' or (public.cmp_level('registers.manage') = 'assigned' and department = any (public.cmp_my_departments()))));
create policy cmp_register_update on public.cmp_register_items for update to authenticated
  using (public.cmp_register_workable(id)) with check (tenant_id = public.current_tenant_id());

-- New organisations get the domain rights in their roles.
create or replace function public.cmp_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d text := '"domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all"';
        da text := '"domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned"';
begin
  insert into public.cmp_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.cmp_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa) values
   (p_tenant, 'owner', 'MyCompliance owner', 'Full control, including the access list, settings and the audit trail.',
    ('{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all",' || d || ',"registers.manage":"all","registers.restricted":"all","reports.view":"all","reports.export":"all","escalation.receive":"all","access.manage":"all","log.view":"all"}')::jsonb, true, false),
   (p_tenant, 'compliance_coordinator', 'Compliance coordinator', 'Approves the inventory, monitors and coordinates reviews.',
    ('{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all",' || d || ',"registers.manage":"all","registers.restricted":"all","reports.view":"all","reports.export":"all"}')::jsonb, true, false),
   (p_tenant, 'legal_manager', 'Legal Manager', 'Validates source interpretation and applicability.',
    ('{"obligations.view":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all",' || d || ',"registers.restricted":"all","reports.view":"all"}')::jsonb, true, false),
   (p_tenant, 'department_manager', 'Department manager', 'Approves ownership and monitors the departments named on the grant.',
    ('{"obligations.view":"assigned","obligations.edit":"assigned","sources.view":"all","psc.view":"assigned",' || da || ',"registers.manage":"assigned","reports.view":"assigned"}')::jsonb, true, false),
   (p_tenant, 'obligation_owner', 'Obligation owner / deputy', 'Executes assigned activities and submits evidence.',
    ('{"obligations.view":"assigned","sources.view":"all","psc.view":"assigned",' || da || '}')::jsonb, true, false),
   (p_tenant, 'compliance_reviewer', 'Compliance reviewer', 'Verifies the evidence of the obligations they review; rejects with reason.',
    '{"obligations.view":"assigned","sources.view":"all","evidence.verify":"assigned"}'::jsonb, true, false),
   (p_tenant, 'finance_reviewer', 'Finance reviewer', 'Validates financial exposure and penalties.',
    '{"obligations.view":"all","sources.view":"all","psc.view":"all","domain.jv":"all","domain.finance":"all","reports.view":"all"}'::jsonb, true, false),
   (p_tenant, 'internal_auditor', 'Internal Auditor', 'Independent assurance: read-only, no operational ownership.',
    ('{"obligations.view":"all","sources.view":"all","psc.view":"all",' || d || ',"reports.view":"all","reports.export":"all"}')::jsonb, true, false),
   (p_tenant, 'executive', 'Executive sponsor', 'Aggregated indicators; critical escalations.',
    '{"reports.view":"all","escalation.receive":"all"}'::jsonb, true, false),
   (p_tenant, 'external_reviewer', 'External reviewer', 'Explicit, time-limited access to the obligations they review. Always requires MFA.',
    '{"obligations.view":"assigned","evidence.verify":"assigned"}'::jsonb, true, true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical configuration; no compliance content.', '{}'::jsonb, true, false)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.cmp_seed_tenant(uuid) from public, anon, authenticated;
