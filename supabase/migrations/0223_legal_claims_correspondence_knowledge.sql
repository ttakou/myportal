-- MyLegal: completing the module list.
--   1. Pre-litigation register: complaints, demand letters, formal notices and
--      potential claims, with a negotiation log and one-step escalation to a matter.
--   2. Legal correspondence register: incoming / outgoing mail numbered IN-/OUT-,
--      reply deadlines, replies linked to the letter they answer, proof of delivery.
--   3. Contract legal review: clause comments and a formal clearance verdict
--      (cleared / cleared with conditions / not cleared) released with the opinion.
--   4. Arbitration: institution, rules, language; arbitrators (appointment,
--      challenge, conflicts); tribunal fees as cost kinds.
--   5. Judgment enforcement: recovery actions (bailiff, attachment, seizure,
--      payments) and the recovered-against-awarded position.
--   6. Knowledge: case outcome recorded at closure, lessons learned (published by
--      a knowledge manager), outcome statistics without case detail.
--
-- Same security model as the rest of MyLegal: only the MyLegal access list
-- counts, every row is checked by the database, every change goes to the
-- append-only trail, history is never deleted.

-- ---------------------------------------------------------------------------
-- New capabilities and the mail role
-- ---------------------------------------------------------------------------
update public.legal_roles r set permissions = r.permissions || x.p
from (values
  ('owner',          '{"correspondence.view":"all","correspondence.manage":"all","knowledge.view":"all","knowledge.manage":"all"}'::jsonb),
  ('legal_manager',  '{"correspondence.view":"all","correspondence.manage":"all","knowledge.view":"all","knowledge.manage":"all"}'::jsonb),
  ('legal_officer',  '{"correspondence.view":"assigned","correspondence.manage":"assigned","knowledge.view":"all"}'::jsonb),
  ('executive',      '{"knowledge.view":"all"}'::jsonb),
  ('internal_audit', '{"correspondence.view":"all","knowledge.view":"all"}'::jsonb)
) as x(k, p)
where r.key = x.k;

insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa)
select tenant_id, 'legal_assistant', 'Legal assistant (mail)',
       'Registers incoming and outgoing legal mail and follows the letters they log or handle. No case content.',
       '{"correspondence.view":"assigned","correspondence.manage":"assigned"}', true, false
from public.legal_settings
on conflict (tenant_id, key) do nothing;

alter table public.legal_settings add column if not exists claim_reminder_days integer[] not null default array[7,3,1];

-- ---------------------------------------------------------------------------
-- 1. Pre-litigation register
-- ---------------------------------------------------------------------------
create table if not exists public.legal_claims (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  ref             text not null,
  direction       text not null check (direction in ('received','sent')),
  kind            text not null check (kind in ('complaint','demand_letter','formal_notice','potential_claim','other')),
  title           text not null check (length(trim(title)) between 3 and 300),
  counterparty    text not null check (length(trim(counterparty)) between 2 and 300),
  party_id        uuid references public.legal_parties(id),
  summary         text,
  received_on     date not null default current_date,
  response_due    date,
  currency        text check (currency ~ '^[A-Z]{3}$'),
  amount_claimed  numeric(18,2) check (amount_claimed >= 0),
  department      text,
  officer_id      uuid not null references public.profiles(id),
  risk_rating     text not null default 'medium' check (risk_rating in ('low','medium','high','critical')),
  confidentiality text not null default 'confidential' check (confidentiality in ('internal','confidential','restricted')),
  status          text not null default 'open' check (status in ('open','under_review','negotiating','responded','settled','rejected','escalated','closed','withdrawn')),
  outcome         text,
  closed_on       date,
  matter_id       uuid references public.legal_matters(id),
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, ref),
  check (amount_claimed is null or currency is not null),
  check (status <> 'escalated' or matter_id is not null),
  check (status not in ('settled','rejected','closed','withdrawn') or length(trim(coalesce(outcome, ''))) > 0)
);
create index if not exists legal_claims_officer on public.legal_claims (officer_id, status);
create index if not exists legal_claims_due on public.legal_claims (tenant_id, response_due) where response_due is not null;

create table if not exists public.legal_claim_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  claim_id    uuid not null references public.legal_claims(id) on delete cascade,
  kind        text not null check (kind in ('note','response_sent','response_received','offer_made','offer_received','meeting','call','other')),
  event_date  date not null default current_date,
  body        text not null check (length(trim(body)) > 0),
  currency    text check (currency ~ '^[A-Z]{3}$'),
  amount      numeric(18,2) check (amount >= 0),
  created_by  uuid not null references public.profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  check (amount is null or currency is not null)
);
create index if not exists legal_claim_events_claim on public.legal_claim_events (claim_id, event_date desc);

create or replace function public.legal_claim_row_visible(c public.legal_claims)
returns boolean language sql stable security definer set search_path = public as $$
  select c.tenant_id = public.current_tenant_id() and public.legal_is_member() and (
    (public.legal_level('matters.view') = 'all'
      and (c.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all'))
    or (public.legal_level('matters.view') <> 'none' and (c.officer_id = (select auth.uid()) or c.created_by = (select auth.uid())))
    or (c.matter_id is not null and public.legal_matter_visible(c.matter_id))
  );
$$;

create or replace function public.legal_claim_visible(p_claim uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.legal_claim_row_visible(c) from public.legal_claims c where c.id = p_claim), false);
$$;

create or replace function public.legal_claim_editable(p_claim uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_claims c
    where c.id = p_claim and public.legal_claim_row_visible(c)
      and (public.legal_level('matters.edit') = 'all'
           or (public.legal_level('matters.edit') = 'assigned' and (c.officer_id = (select auth.uid()) or c.created_by = (select auth.uid())))));
$$;

create or replace function public.legal_claims_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'CLM-' || to_char(coalesce(new.received_on, current_date), 'YYYY'));
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.status := 'open'; new.matter_id := null; new.closed_on := null; new.outcome := null;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Claims are kept; mark them withdrawn or closed instead.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by or new.direction <> old.direction then raise exception 'Not allowed.'; end if;
  if coalesce(current_setting('legal.claim', true), '') <> 'on' then
    if new.matter_id is distinct from old.matter_id or (new.status = 'escalated' and old.status <> 'escalated') then
      raise exception 'A claim becomes a matter through the escalation step.';
    end if;
    if old.status in ('escalated') then raise exception 'This claim became a matter; work on the matter.'; end if;
  end if;
  if new.status in ('settled','rejected','escalated','closed','withdrawn') and old.status not in ('settled','rejected','escalated','closed','withdrawn') then
    new.closed_on := coalesce(new.closed_on, (now() at time zone 'Africa/Douala')::date);
  elsif new.status not in ('settled','rejected','escalated','closed','withdrawn') then
    new.closed_on := null;
  end if;
  return new;
end $$;
drop trigger if exists legal_claims_guard on public.legal_claims;
create trigger legal_claims_guard before insert or update or delete on public.legal_claims for each row execute function public.legal_claims_guard();

drop trigger if exists legal_claim_events_lock on public.legal_claim_events;
create trigger legal_claim_events_lock before update or delete on public.legal_claim_events for each row execute function public.legal_history_locked();

-- Escalation: the claim becomes a matter (same officer, risk, confidentiality,
-- counterparty as a party); the claim keeps its history and points to the matter.
create or replace function public.legal_escalate_claim(p_claim uuid, p_type text, p_category text, p_position text, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare c record; mid uuid; pid uuid; prole text;
begin
  if not public.legal_claim_editable(p_claim) or public.legal_level('matters.edit') = 'none' then raise exception 'Not allowed.'; end if;
  if p_type not in ('pre_litigation','litigation','arbitration','administrative','other') then raise exception 'Choose the kind of matter.'; end if;
  if p_position not in ('claimant','defendant','third_party','applicant','respondent','other') then raise exception 'Choose the company''s position.'; end if;
  if length(trim(coalesce(p_category, ''))) = 0 then raise exception 'Choose the case category.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Say why the claim becomes a case.'; end if;
  select * into c from public.legal_claims where id = p_claim for update;
  if c.status in ('settled','rejected','escalated','closed','withdrawn') then raise exception 'This claim is already finished.'; end if;

  insert into public.legal_matters (tenant_id, title, matter_type, category, position, intake_date, department, officer_id, risk_rating, confidentiality, summary)
  values (c.tenant_id, c.title, p_type, trim(p_category), p_position, (now() at time zone 'Africa/Douala')::date, c.department, c.officer_id, c.risk_rating, c.confidentiality,
          concat_ws(E'\n\n', c.summary, 'Opened from ' || c.ref || ' (' || c.kind || ', ' || c.direction || ' ' || to_char(c.received_on, 'DD Mon YYYY') || ').'))
  returning id into mid;

  pid := c.party_id;
  if pid is null then
    select id into pid from public.legal_parties where tenant_id = c.tenant_id and lower(trim(name)) = lower(trim(c.counterparty));
    if pid is null then
      insert into public.legal_parties (tenant_id, name) values (c.tenant_id, trim(c.counterparty)) returning id into pid;
    end if;
  end if;
  prole := case when p_position in ('defendant','respondent') then 'claimant' when p_position in ('claimant','applicant') then 'defendant' else 'other' end;
  insert into public.legal_matter_parties (tenant_id, matter_id, party_id, role, note) values (c.tenant_id, mid, pid, prole, 'Counterparty in ' || c.ref);

  insert into public.legal_chronology (tenant_id, matter_id, kind, title, body, created_by)
  values (c.tenant_id, mid, 'event', 'Opened from pre-litigation claim ' || c.ref, left(trim(p_reason), 4000), (select auth.uid()));

  perform set_config('legal.claim', 'on', true);
  update public.legal_claims set matter_id = mid, status = 'escalated', outcome = left(trim(p_reason), 2000), party_id = pid where id = p_claim;
  perform set_config('legal.claim', 'off', true);
  insert into public.legal_claim_events (tenant_id, claim_id, kind, body, created_by)
  values (c.tenant_id, p_claim, 'note', 'Escalated to a ' || replace(p_type, '_', '-') || ' matter: ' || left(trim(p_reason), 2000), (select auth.uid()));
  return mid;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Legal correspondence register
-- ---------------------------------------------------------------------------
create table if not exists public.legal_correspondence (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  direction         text not null check (direction in ('incoming','outgoing')),
  channel           text not null default 'letter' check (channel in ('letter','email','courier','bailiff','hand','registered_mail','portal','other')),
  correspondent     text not null check (length(trim(correspondent)) between 2 and 300),
  subject           text not null check (length(trim(subject)) between 3 and 300),
  summary           text,
  letter_date       date,
  logged_on         date not null default current_date,
  their_ref         text,
  response_due      date,
  responded_on      date,
  reply_to_id       uuid references public.legal_correspondence(id),
  matter_id         uuid references public.legal_matters(id),
  claim_id          uuid references public.legal_claims(id),
  handled_by        uuid references public.profiles(id),
  proof_of_delivery text,
  delivered_on      date,
  confidentiality   text not null default 'confidential' check (confidentiality in ('internal','confidential','restricted')),
  status            text not null default 'open' check (status in ('open','awaiting_reply','answered','no_reply_needed','closed')),
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  check (reply_to_id is null or reply_to_id <> id)
);
create index if not exists legal_corr_matter on public.legal_correspondence (matter_id) where matter_id is not null;
create index if not exists legal_corr_claim on public.legal_correspondence (claim_id) where claim_id is not null;
create index if not exists legal_corr_due on public.legal_correspondence (tenant_id, response_due) where response_due is not null;

create or replace function public.legal_corr_row_visible(c public.legal_correspondence)
returns boolean language sql stable security definer set search_path = public as $$
  select c.tenant_id = public.current_tenant_id() and public.legal_is_member()
    and (c.matter_id is null or public.legal_matter_visible(c.matter_id))
    and (c.claim_id is null or public.legal_claim_visible(c.claim_id))
    and (
      (public.legal_level('correspondence.view') = 'all'
        and (c.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all'))
      or (public.legal_level('correspondence.view') <> 'none' and (c.handled_by = (select auth.uid()) or c.created_by = (select auth.uid())))
      or (c.matter_id is not null and public.legal_matter_editable(c.matter_id))
      or (c.claim_id is not null and public.legal_claim_editable(c.claim_id))
    );
$$;

create or replace function public.legal_corr_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.legal_corr_row_visible(c) from public.legal_correspondence c where c.id = p_id), false);
$$;

create or replace function public.legal_corr_row_editable(c public.legal_correspondence)
returns boolean language sql stable security definer set search_path = public as $$
  select public.legal_corr_row_visible(c) and (
    public.legal_level('correspondence.manage') = 'all'
    or (public.legal_level('correspondence.manage') = 'assigned' and (c.handled_by = (select auth.uid()) or c.created_by = (select auth.uid())))
    or (c.matter_id is not null and public.legal_matter_editable(c.matter_id))
    or (c.claim_id is not null and public.legal_claim_editable(c.claim_id)));
$$;

create or replace function public.legal_corr_editable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.legal_corr_row_editable(c) from public.legal_correspondence c where c.id = p_id), false);
$$;

create or replace function public.legal_corr_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, case new.direction when 'incoming' then 'IN-' else 'OUT-' end || to_char(coalesce(new.logged_on, current_date), 'YYYY'));
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.responded_on := null;
    -- A reply is expected when a reply date is set (either way: we wait for their answer too).
    new.status := case when new.response_due is not null then 'awaiting_reply'
                       when new.direction = 'incoming' then 'open' else 'closed' end;
    if new.reply_to_id is not null and not public.legal_corr_editable(new.reply_to_id) then
      raise exception 'You cannot answer a letter you may not work on.';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Correspondence is kept in the register.'; end if;
  if new.ref <> old.ref or new.direction <> old.direction or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if new.reply_to_id is distinct from old.reply_to_id and coalesce(current_setting('legal.corr', true), '') <> 'on' then
    raise exception 'Link a reply when you register it.';
  end if;
  if new.status = 'answered' and old.status <> 'answered' and new.responded_on is null then
    new.responded_on := (now() at time zone 'Africa/Douala')::date;
  end if;
  return new;
end $$;
drop trigger if exists legal_corr_guard on public.legal_correspondence;
create trigger legal_corr_guard before insert or update or delete on public.legal_correspondence for each row execute function public.legal_corr_guard();

-- A reply (ours or theirs) marks the letter it answers as answered.
create or replace function public.legal_corr_reply() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reply_to_id is not null then
    perform set_config('legal.corr', 'on', true);
    update public.legal_correspondence set status = 'answered', responded_on = new.logged_on
    where id = new.reply_to_id and status in ('open','awaiting_reply');
    perform set_config('legal.corr', 'off', true);
  end if;
  return null;
end $$;
drop trigger if exists legal_corr_reply on public.legal_correspondence;
create trigger legal_corr_reply after insert on public.legal_correspondence for each row execute function public.legal_corr_reply();

-- ---------------------------------------------------------------------------
-- 3. Contract legal review: clearance verdict and clause comments
-- ---------------------------------------------------------------------------
alter table public.legal_advice_requests add column if not exists counterparty text;
alter table public.legal_advice_requests add column if not exists contract_type text;
alter table public.legal_advice_requests add column if not exists contract_value numeric(18,2) check (contract_value >= 0);
alter table public.legal_advice_requests add column if not exists contract_currency text check (contract_currency ~ '^[A-Z]{3}$');
alter table public.legal_advice_requests add column if not exists clearance text check (clearance in ('cleared','cleared_with_conditions','not_cleared'));
alter table public.legal_advice_requests add column if not exists clearance_conditions text;
alter table public.legal_advice_requests add column if not exists cleared_at timestamptz;
alter table public.legal_advice_opinions add column if not exists clearance text check (clearance in ('cleared','cleared_with_conditions','not_cleared'));
alter table public.legal_advice_opinions add column if not exists conditions text;

create table if not exists public.legal_contract_comments (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  request_id      uuid not null references public.legal_advice_requests(id) on delete cascade,
  clause_ref      text not null check (length(trim(clause_ref)) between 1 and 120),
  original_text   text,
  comment         text not null check (length(trim(comment)) > 0),
  proposed_text   text,
  severity        text not null default 'should_change' check (severity in ('must_change','should_change','suggestion')),
  status          text not null default 'open' check (status in ('open','accepted','rejected','resolved')),
  resolution_note text,
  author_id       uuid not null references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists legal_contract_comments_req on public.legal_contract_comments (request_id, created_at);

-- Requester: unchanged rights; clearance fields and contract details are Legal's.
create or replace function public.legal_advice_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare me uuid := (select auth.uid()); handler boolean; sla jsonb;
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'ADV');
    new.requester_id := coalesce(me, new.requester_id);
    new.status := 'submitted';
    new.assignee_id := null; new.acknowledged_at := null; new.delivered_at := null; new.closed_at := null;
    new.satisfaction := null; new.feedback := null; new.matter_id := null;
    new.clearance := null; new.clearance_conditions := null; new.cleared_at := null;
    select advice_sla_days into sla from public.legal_settings where tenant_id = new.tenant_id;
    new.target_date := (now() at time zone 'Africa/Douala')::date + coalesce((sla ->> new.urgency)::int, 10);
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Requests are kept; withdraw instead.'; end if;
  if coalesce(current_setting('legal.advice', true), '') = 'on' then return new; end if;
  if (new.clearance, new.clearance_conditions, new.cleared_at) is distinct from (old.clearance, old.clearance_conditions, old.cleared_at) then
    raise exception 'The clearance verdict is set by releasing the opinion.';
  end if;
  handler := public.legal_advice_handler(old.id);
  if not handler then
    if (new.title, new.category, new.department, new.urgency, new.requested_outcome, new.details, new.contract_ref, new.contract_version,
        new.confidentiality, new.assignee_id, new.acknowledged_at, new.target_date, new.delivered_at, new.matter_id, new.requester_id,
        new.counterparty, new.contract_type, new.contract_value, new.contract_currency)
       is distinct from (old.title, old.category, old.department, old.urgency, old.requested_outcome, old.details, old.contract_ref, old.contract_version,
        old.confidentiality, old.assignee_id, old.acknowledged_at, old.target_date, old.delivered_at, old.matter_id, old.requester_id,
        old.counterparty, old.contract_type, old.contract_value, old.contract_currency) then
      raise exception 'Only Legal can change the request once submitted.';
    end if;
    if new.status <> old.status then
      if not ((new.status = 'withdrawn' and old.status in ('submitted','in_progress','clarification'))
              or (new.status = 'closed' and old.status = 'delivered')) then
        raise exception 'Not allowed.';
      end if;
      if new.status = 'closed' then new.closed_at := now(); end if;
    end if;
    if (new.satisfaction, new.feedback) is distinct from (old.satisfaction, old.feedback) and old.status not in ('delivered','closed') then
      raise exception 'Feedback is given once the answer is delivered.';
    end if;
    return new;
  end if;
  if new.status = 'delivered' and old.status <> 'delivered' then raise exception 'An answer is delivered by approving the opinion.'; end if;
  if new.requester_id <> old.requester_id or new.ref <> old.ref then raise exception 'Not allowed.'; end if;
  if new.assignee_id is not null and old.acknowledged_at is null then new.acknowledged_at := now(); end if;
  if new.status = 'closed' and old.status <> 'closed' then new.closed_at := now(); end if;
  return new;
end $$;

-- Release: a contract review needs its verdict (and the conditions when conditional).
create or replace function public.legal_release_opinion(p_opinion uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o record; r record; me uuid := (select auth.uid());
begin
  select * into o from public.legal_advice_opinions where id = p_opinion for update;
  if o.id is null or not public.legal_advice_handler(o.request_id) or public.legal_level('advice.approve') = 'none' then
    raise exception 'Releasing an opinion needs Legal approval authority.';
  end if;
  if o.prepared_by = me then raise exception 'You wrote this opinion; another authorised reviewer must approve it.'; end if;
  if o.status <> 'draft' then raise exception 'Already released.'; end if;
  select * into r from public.legal_advice_requests where id = o.request_id;
  if r.category = 'contract_review' and o.clearance is null then
    raise exception 'Give the clearance verdict (cleared, cleared with conditions, not cleared) before releasing a contract review.';
  end if;
  if o.clearance = 'cleared_with_conditions' and length(trim(coalesce(o.conditions, ''))) = 0 then
    raise exception 'State the conditions of the clearance.';
  end if;
  perform set_config('legal.advice', 'on', true);
  update public.legal_advice_opinions set status = 'approved', approved_by = me, approved_at = now() where id = p_opinion;
  update public.legal_advice_requests
     set status = 'delivered', delivered_at = now(),
         clearance = coalesce(o.clearance, clearance),
         clearance_conditions = case when o.clearance is null then clearance_conditions else nullif(trim(coalesce(o.conditions, '')), '') end,
         cleared_at = case when o.clearance is null then cleared_at else now() end
   where id = o.request_id;
  perform set_config('legal.advice', 'off', true);
end $$;

-- Clause comments: Legal writes them; the requester reads them once the answer is
-- delivered and may then only record what happened to each (accepted / resolved…).
create or replace function public.legal_contract_comments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare handler boolean; st text;
begin
  if tg_op = 'INSERT' then new.author_id := coalesce((select auth.uid()), new.author_id); new.status := 'open'; return new; end if;
  handler := public.legal_advice_handler(old.request_id);
  select status into st from public.legal_advice_requests where id = old.request_id;
  if tg_op = 'DELETE' then
    if handler and st not in ('delivered','closed') then return old; end if;
    raise exception 'Comments on a delivered review are kept.';
  end if;
  if new.request_id <> old.request_id or new.author_id <> old.author_id then raise exception 'Not allowed.'; end if;
  if (not handler or st in ('delivered','closed'))
     and (new.clause_ref, new.original_text, new.comment, new.proposed_text, new.severity)
         is distinct from (old.clause_ref, old.original_text, old.comment, old.proposed_text, old.severity) then
    raise exception 'Only the follow-up of a delivered comment can change.';
  end if;
  return new;
end $$;
drop trigger if exists legal_contract_comments_guard on public.legal_contract_comments;
create trigger legal_contract_comments_guard before insert or update or delete on public.legal_contract_comments for each row execute function public.legal_contract_comments_guard();

-- ---------------------------------------------------------------------------
-- 4. Arbitration
-- ---------------------------------------------------------------------------
alter table public.legal_proceedings add column if not exists institution text;
alter table public.legal_proceedings add column if not exists rules text;
alter table public.legal_proceedings add column if not exists language text;

create table if not exists public.legal_arbitrators (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  matter_id        uuid not null references public.legal_matters(id) on delete cascade,
  proceeding_id    uuid references public.legal_proceedings(id),
  name             text not null check (length(trim(name)) between 2 and 200),
  role             text not null check (role in ('sole','presiding','co_arbitrator','emergency','tribunal_secretary','expert')),
  appointed_by     text not null check (appointed_by in ('company','opponent','institution','court','co_arbitrators','parties_jointly')),
  nominated_on     date,
  confirmed_on     date,
  nationality      text,
  contact          text,
  status           text not null default 'proposed' check (status in ('proposed','confirmed','challenged','replaced','resigned','removed')),
  challenge_note   text,
  conflict_checked boolean not null default false,
  conflict_note    text,
  fee_arrangement  text,
  notes            text,
  created_by       uuid references public.profiles(id) default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (status <> 'challenged' or length(trim(coalesce(challenge_note, ''))) > 0),
  check (status <> 'confirmed' or confirmed_on is not null)
);
create index if not exists legal_arbitrators_matter on public.legal_arbitrators (matter_id);

create or replace function public.legal_keep_row() returns trigger
language plpgsql as $$
begin
  raise exception 'This record is kept; change its status instead.';
end $$;
drop trigger if exists legal_arbitrators_keep on public.legal_arbitrators;
create trigger legal_arbitrators_keep before delete on public.legal_arbitrators for each row execute function public.legal_keep_row();

-- Tribunal costs in the ledger.
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.legal_costs'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%fee_invoice%' loop
    execute format('alter table public.legal_costs drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.legal_costs add constraint legal_costs_kind_check check (kind in (
  'fee_invoice','commitment','court_fee','expense','award_paid','award_received','settlement_paid','settlement_received','recovery',
  'arbitration_advance','arbitrator_fee'));

-- ---------------------------------------------------------------------------
-- 5. Judgment enforcement: recovery actions
-- ---------------------------------------------------------------------------
create table if not exists public.legal_recovery_actions (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  matter_id        uuid not null references public.legal_matters(id) on delete cascade,
  decision_id      uuid references public.legal_decisions(id),
  obligation_id    uuid references public.legal_obligations(id),
  action           text not null check (action in ('formal_notice','writ','bailiff_service','attachment','garnishment','seizure','auction','payment_plan','payment','write_off','other')),
  action_date      date not null,
  agent            text,
  status           text not null default 'done' check (status in ('planned','done','failed','cancelled')),
  currency         text check (currency ~ '^[A-Z]{3}$'),
  amount_recovered numeric(18,2) check (amount_recovered >= 0),
  cost_amount      numeric(18,2) check (cost_amount >= 0),
  note             text,
  created_by       uuid not null references public.profiles(id) default auth.uid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check ((amount_recovered is null and cost_amount is null) or currency is not null),
  check (amount_recovered is null or status = 'done' or amount_recovered = 0)
);
create index if not exists legal_recovery_matter on public.legal_recovery_actions (matter_id, action_date desc);

create or replace function public.legal_recovery_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'Recovery steps are kept; cancel a planned step instead.'; end if;
  if tg_op = 'UPDATE' and old.status <> 'planned' then
    raise exception 'A completed, failed or cancelled step is kept as recorded; add a new entry to correct it.';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists legal_recovery_guard on public.legal_recovery_actions;
create trigger legal_recovery_guard before update or delete on public.legal_recovery_actions for each row execute function public.legal_recovery_guard();

-- ---------------------------------------------------------------------------
-- 6. Knowledge: outcomes and lessons learned
-- ---------------------------------------------------------------------------
alter table public.legal_matters add column if not exists outcome text check (outcome in ('won','lost','partial','settled','withdrawn','dismissed','other'));

create table if not exists public.legal_lessons (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  ref            text not null,
  matter_id      uuid references public.legal_matters(id),
  claim_id       uuid references public.legal_claims(id),
  title          text not null check (length(trim(title)) between 3 and 300),
  category       text,
  matter_type    text,
  outcome        text check (outcome in ('won','lost','partial','settled','withdrawn','dismissed','other')),
  context        text,
  lesson         text not null check (length(trim(lesson)) > 0),
  recommendation text,
  tags           text[] not null default array[]::text[],
  status         text not null default 'draft' check (status in ('draft','published','archived')),
  author_id      uuid not null references public.profiles(id) default auth.uid(),
  published_by   uuid references public.profiles(id),
  published_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, ref),
  check (status = 'draft' or published_by is not null)
);

create or replace function public.legal_lessons_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare mgr boolean := public.legal_level('knowledge.manage') <> 'none';
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'LL');
    new.author_id := coalesce((select auth.uid()), new.author_id);
    new.status := 'draft'; new.published_by := null; new.published_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'draft' and (old.author_id = (select auth.uid()) or mgr) then return old; end if;
    raise exception 'A published lesson is kept; archive it instead.';
  end if;
  if new.ref <> old.ref or new.author_id <> old.author_id then raise exception 'Not allowed.'; end if;
  if new.status <> old.status then
    if not mgr then raise exception 'Publishing and archiving need knowledge-manager rights.'; end if;
    if new.status = 'published' or new.published_by is null then new.published_by := (select auth.uid()); new.published_at := now(); end if;
  end if;
  if old.status <> 'draft' and not mgr then raise exception 'Only a knowledge manager can change a published lesson.'; end if;
  return new;
end $$;
drop trigger if exists legal_lessons_guard on public.legal_lessons;
create trigger legal_lessons_guard before insert or update or delete on public.legal_lessons for each row execute function public.legal_lessons_guard();

-- Close with the outcome (the 3-argument version stays for compatibility).
create or replace function public.legal_close_matter(p_matter uuid, p_checklist jsonb, p_reason text, p_outcome text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_outcome not in ('won','lost','partial','settled','withdrawn','dismissed','other') then raise exception 'Record the outcome of the case.'; end if;
  perform public.legal_close_matter(p_matter, p_checklist, p_reason);
  update public.legal_matters set outcome = p_outcome where id = p_matter;
end $$;

-- Outcome statistics: counts and durations only — no case name, party or strategy.
create or replace function public.legal_outcome_stats()
returns table (category text, matter_type text, outcome text, matters bigint, avg_days numeric)
language sql stable security definer set search_path = public as $$
  select m.category, m.matter_type, coalesce(m.outcome, 'not_recorded'), count(*),
         round(avg(extract(epoch from (m.closed_at - m.intake_date::timestamptz)) / 86400)::numeric, 0)
  from public.legal_matters m
  where m.tenant_id = public.current_tenant_id() and public.legal_is_member()
    and public.legal_level('knowledge.view') <> 'none'
    and m.stage = 'closed'
    and (m.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all')
  group by 1, 2, 3
  order by 1, 2, 3;
$$;

-- ---------------------------------------------------------------------------
-- Files on claims and correspondence (same private bucket and rules)
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.legal_files'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%corporate%' loop
    execute format('alter table public.legal_files drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.legal_files add constraint legal_files_container_check check (container in ('advice','corporate','library','claim','correspondence'));

create or replace function public.legal_file_visible(f public.legal_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.legal_is_member() and case f.container
    when 'advice' then public.legal_advice_handler(f.container_id)
                       or (f.shared and public.legal_advice_visible(f.container_id))
    when 'corporate' then public.legal_corporate_visible(f.container_id)
    when 'library' then public.legal_level('library.view') <> 'none'
    when 'claim' then public.legal_claim_visible(f.container_id)
    when 'correspondence' then public.legal_corr_visible(f.container_id)
    else false end;
$$;

create or replace function public.legal_file_can_add(p_container text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.legal_is_member() and case p_container
    when 'advice' then public.legal_advice_visible(p_id)
    when 'corporate' then public.legal_level('corporate.manage') <> 'none' and public.legal_corporate_visible(p_id)
    when 'library' then public.legal_level('library.manage') <> 'none'
    when 'claim' then public.legal_claim_editable(p_id)
    when 'correspondence' then public.legal_corr_editable(p_id)
    else false end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security, audit, timestamps
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['legal_claims','legal_claim_events','legal_correspondence','legal_contract_comments','legal_arbitrators','legal_recovery_actions','legal_lessons'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
  foreach t in array array['legal_claims','legal_correspondence','legal_contract_comments','legal_arbitrators','legal_recovery_actions','legal_lessons'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

-- Claims
create policy legal_claims_select on public.legal_claims for select to authenticated using (public.legal_claim_row_visible(legal_claims));
create policy legal_claims_insert on public.legal_claims for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_is_member()
              and (public.legal_level('matters.edit') = 'all'
                   or (public.legal_level('matters.edit') = 'assigned' and officer_id = (select auth.uid())))
              and (confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all' or officer_id = (select auth.uid())));
create policy legal_claims_update on public.legal_claims for update to authenticated
  using (public.legal_claim_editable(id)) with check (tenant_id = public.current_tenant_id());
create policy legal_claim_events_select on public.legal_claim_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_claim_visible(claim_id));
create policy legal_claim_events_insert on public.legal_claim_events for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and created_by = (select auth.uid()) and public.legal_claim_editable(claim_id));

-- Correspondence
create policy legal_corr_select on public.legal_correspondence for select to authenticated using (public.legal_corr_row_visible(legal_correspondence));
create policy legal_corr_insert on public.legal_correspondence for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_is_member()
              and (matter_id is null or public.legal_matter_visible(matter_id))
              and (claim_id is null or public.legal_claim_visible(claim_id))
              and (public.legal_level('correspondence.manage') <> 'none'
                   or (matter_id is not null and public.legal_matter_editable(matter_id))
                   or (claim_id is not null and public.legal_claim_editable(claim_id)))
              and (confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all' or matter_id is not null or claim_id is not null));
create policy legal_corr_update on public.legal_correspondence for update to authenticated
  using (public.legal_corr_row_editable(legal_correspondence))
  with check (tenant_id = public.current_tenant_id()
              and (matter_id is null or public.legal_matter_visible(matter_id))
              and (claim_id is null or public.legal_claim_visible(claim_id)));

-- Contract comments
create policy legal_cc_select on public.legal_contract_comments for select to authenticated
  using (tenant_id = public.current_tenant_id() and (public.legal_advice_handler(request_id)
         or (public.legal_advice_visible(request_id)
             and exists (select 1 from public.legal_advice_requests r where r.id = request_id and r.status in ('delivered','closed')))));
create policy legal_cc_insert on public.legal_contract_comments for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and author_id = (select auth.uid()) and public.legal_advice_handler(request_id));
create policy legal_cc_update on public.legal_contract_comments for update to authenticated
  using (tenant_id = public.current_tenant_id() and (public.legal_advice_handler(request_id)
         or (public.legal_advice_visible(request_id)
             and exists (select 1 from public.legal_advice_requests r where r.id = request_id and r.status in ('delivered','closed')))))
  with check (tenant_id = public.current_tenant_id());
create policy legal_cc_delete on public.legal_contract_comments for delete to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_advice_handler(request_id));

-- Arbitrators: like proceedings
create policy legal_arbitrators_select on public.legal_arbitrators for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id));
create policy legal_arbitrators_insert on public.legal_arbitrators for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id));
create policy legal_arbitrators_update on public.legal_arbitrators for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id)) with check (tenant_id = public.current_tenant_id());

-- Recovery: amounts are financial — finance visibility or the case team
create policy legal_recovery_select on public.legal_recovery_actions for select to authenticated
  using (tenant_id = public.current_tenant_id() and (public.legal_finance_visible(matter_id) or public.legal_matter_editable(matter_id)));
create policy legal_recovery_insert on public.legal_recovery_actions for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and created_by = (select auth.uid()) and public.legal_matter_editable(matter_id));
create policy legal_recovery_update on public.legal_recovery_actions for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id)) with check (tenant_id = public.current_tenant_id());

-- Lessons: published ones to everyone with knowledge access; drafts to their author and knowledge managers
create policy legal_lessons_select on public.legal_lessons for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member()
         and ((status = 'published' and public.legal_level('knowledge.view') <> 'none')
              or author_id = (select auth.uid())
              or public.legal_level('knowledge.manage') <> 'none'));
create policy legal_lessons_insert on public.legal_lessons for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_is_member() and author_id = (select auth.uid())
              and (public.legal_level('matters.edit') <> 'none' or public.legal_level('knowledge.manage') <> 'none')
              and (matter_id is null or public.legal_matter_visible(matter_id))
              and (claim_id is null or public.legal_claim_visible(claim_id)));
create policy legal_lessons_update on public.legal_lessons for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member()
         and ((author_id = (select auth.uid()) and status = 'draft') or public.legal_level('knowledge.manage') <> 'none'))
  with check (tenant_id = public.current_tenant_id());
create policy legal_lessons_delete on public.legal_lessons for delete to authenticated
  using (tenant_id = public.current_tenant_id() and status = 'draft'
         and (author_id = (select auth.uid()) or public.legal_level('knowledge.manage') <> 'none'));

-- ---------------------------------------------------------------------------
-- Reminders: claim responses and letters awaiting a reply
-- ---------------------------------------------------------------------------
create or replace function public.legal_send_register_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; days int; v_ref text; wk text := to_char(p_today, 'IYYY-IW');
begin
  for r in
    select 'claim' as what, c.id, c.tenant_id, c.ref, c.title as label, c.response_due as due, c.officer_id as who, s.claim_reminder_days as steps, '/legal/claims/' || c.id as url
    from public.legal_claims c join public.legal_settings s on s.tenant_id = c.tenant_id
    where c.response_due is not null and c.status in ('open','under_review','negotiating')
    union all
    select 'letter', k.id, k.tenant_id, k.ref, k.subject, k.response_due, coalesce(k.handled_by, k.created_by), s.claim_reminder_days, '/legal/correspondence/' || k.id
    from public.legal_correspondence k join public.legal_settings s on s.tenant_id = k.tenant_id
    where k.response_due is not null and k.status in ('open','awaiting_reply')
  loop
    if r.who is null then continue; end if;
    days := r.due - p_today;
    if (days >= 0 and days = any (r.steps)) or days < 0 then
      v_ref := 'legal:' || r.what || ':' || r.id || ':' || case when days < 0 then 'x' || wk else days::text end;
      if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = r.who) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (r.tenant_id, r.who, 'approval',
                case when days < 0 then 'OVERDUE reply: ' || r.ref
                     else 'Reply due on ' || r.ref || ' in ' || days || ' day' || case when days = 1 then '' else 's' end end,
                'Open MyLegal for the details.', r.url, 'legal', v_ref, r.due);
        n := n + 1;
      end if;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.legal_send_register_reminders(date) from public, anon, authenticated;

-- Matter history: recovery amounts follow finance visibility; letters and lessons
-- linked to a matter show their content only to those who work on it.
create or replace function public.legal_matter_history(p_matter uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  with hidden as (
    select not public.legal_matter_editable(p_matter) as ro, not public.legal_finance_visible(p_matter) as nofin
  )
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity,
         case when (h.ro and e.entity in ('legal_chronology','legal_documents','legal_settlements')
                    and (coalesce((e.after ->> 'privileged')::boolean, false) or coalesce(e.after ->> 'classification', e.before ->> 'classification', '') = 'privileged' or e.entity = 'legal_settlements'))
                   or (h.ro and e.entity in ('legal_correspondence','legal_lessons'))
                   or (h.nofin and e.entity in ('legal_exposures','legal_provisions','legal_costs','legal_settlements','legal_obligations','legal_engagements','legal_recovery_actions'))
              then null else e.before end,
         case when (h.ro and e.entity in ('legal_chronology','legal_documents','legal_settlements')
                    and (coalesce((e.after ->> 'privileged')::boolean, false) or coalesce(e.after ->> 'classification', e.before ->> 'classification', '') = 'privileged' or e.entity = 'legal_settlements'))
                   or (h.ro and e.entity in ('legal_correspondence','legal_lessons'))
                   or (h.nofin and e.entity in ('legal_exposures','legal_provisions','legal_costs','legal_settlements','legal_obligations','legal_engagements','legal_recovery_actions'))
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

-- New organisations: role catalogue with the new capabilities.
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all","reports.view":"all","finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all","corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all","correspondence.view":"all","correspondence.manage":"all","knowledge.view":"all","knowledge.manage":"all"}', true, false),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","reports.view":"all","finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all","corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all","correspondence.view":"all","correspondence.manage":"all","knowledge.view":"all","knowledge.manage":"all"}', true, false),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned","reports.view":"assigned","finance.view":"assigned","advice.request":"assigned","advice.handle":"assigned","corporate.view":"all","library.view":"all","correspondence.view":"assigned","correspondence.manage":"assigned","knowledge.view":"all"}', true, false),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned","finance.view":"assigned","settlement.approve":"assigned","reports.view":"all","advice.request":"assigned","corporate.view":"all","library.view":"all","knowledge.view":"all"}', true, false),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.',
    '{"matters.view":"assigned","finance.view":"all","finance.approve":"all","advice.request":"assigned"}', true, false),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all","finance.view":"all","reports.view":"all","corporate.view":"all","library.view":"all","correspondence.view":"all","knowledge.view":"all"}', true, false),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned","advice.request":"assigned"}', true, false),
   (p_tenant, 'requester', 'Requester (business)', 'Submits legal requests and sees their own requests and approved answers only.',
    '{"advice.request":"assigned"}', true, false),
   (p_tenant, 'legal_assistant', 'Legal assistant (mail)', 'Registers incoming and outgoing legal mail and follows the letters they log or handle. No case content.',
    '{"correspondence.view":"assigned","correspondence.manage":"assigned"}', true, false),
   (p_tenant, 'external_counsel', 'External counsel', 'Outside lawyers: only the matters explicitly granted to them, for a limited time; documents and chronology of those matters only. Always requires MFA.',
    '{"matters.view":"assigned","matters.edit":"assigned"}', true, true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true, false)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;
