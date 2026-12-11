-- MyCompliance stage 5: the remaining requirements.
--   CMP-ETH  ethics declarations (strictly restricted) and policy acknowledgements
--   CMP-ASM  assessment templates, campaigns, self-assessment, second-line review,
--            management certification, gaps -> follow-up non-compliance, MyGRC audit link
--   CMP-LAW-005 regulatory correspondence
--   CMP-EVD-006 retention and legal hold on compliance files
--   reminders configurable by category; delegation with explicit scope and expiry;
--   MyGRC risk / action links on non-compliance; approved report versions;
--   sanitized calendar feed (Outlook).

-- ---------------------------------------------------------------------------
-- Rights
-- ---------------------------------------------------------------------------
create or replace function public.cmp_role_defaults(p_key text)
returns jsonb language sql immutable as $$
  select (case p_key
    when 'owner' then '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.manage":"all","registers.restricted":"all","directives.view":"all","directives.manage":"all","lc.view":"all","lc.manage":"all","lc.validate":"all","changes.view":"all","changes.manage":"all","changes.approve":"all","ethics.review":"all","ethics.manage":"all","asm.view":"all","asm.manage":"all","asm.review":"all","asm.certify":"all","records.hold":"all","reports.view":"all","reports.export":"all","escalation.receive":"all","access.manage":"all","log.view":"all"}'
    when 'compliance_coordinator' then '{"obligations.view":"all","obligations.edit":"all","obligations.approve":"all","sources.view":"all","sources.manage":"all","evidence.verify":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.manage":"all","registers.restricted":"all","directives.view":"all","directives.manage":"all","lc.view":"all","lc.manage":"all","lc.validate":"all","changes.view":"all","changes.manage":"all","changes.approve":"all","ethics.manage":"all","asm.view":"all","asm.manage":"all","asm.review":"all","records.hold":"all","reports.view":"all","reports.export":"all"}'
    when 'legal_manager' then '{"obligations.view":"all","sources.view":"all","sources.manage":"all","sources.validate":"all","psc.view":"all","psc.manage":"all","psc.restricted":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","registers.restricted":"all","directives.view":"all","lc.view":"all","lc.validate":"all","changes.view":"all","changes.manage":"all","changes.approve":"all","asm.view":"all","records.hold":"all","reports.view":"all"}'
    when 'department_manager' then '{"obligations.view":"assigned","obligations.edit":"assigned","sources.view":"all","psc.view":"assigned","domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned","registers.manage":"assigned","directives.view":"assigned","directives.manage":"assigned","lc.view":"assigned","lc.manage":"assigned","changes.view":"assigned","asm.view":"assigned","asm.certify":"assigned","reports.view":"assigned"}'
    when 'obligation_owner' then '{"obligations.view":"assigned","sources.view":"all","psc.view":"assigned","domain.jv":"assigned","domain.finance":"assigned","domain.hse":"assigned","domain.third_party":"assigned","domain.equipment":"assigned","directives.view":"assigned","lc.view":"assigned","changes.view":"assigned","asm.view":"assigned"}'
    when 'compliance_reviewer' then '{"obligations.view":"assigned","sources.view":"all","evidence.verify":"assigned","asm.review":"assigned"}'
    when 'finance_reviewer' then '{"obligations.view":"all","sources.view":"all","psc.view":"all","domain.jv":"all","domain.finance":"all","reports.view":"all"}'
    when 'internal_auditor' then '{"obligations.view":"all","sources.view":"all","psc.view":"all","domain.jv":"all","domain.finance":"all","domain.hse":"all","domain.third_party":"all","domain.equipment":"all","directives.view":"all","lc.view":"all","changes.view":"all","asm.view":"all","reports.view":"all","reports.export":"all"}'
    when 'executive' then '{"reports.view":"all","escalation.receive":"all"}'
    when 'external_reviewer' then '{"obligations.view":"assigned","evidence.verify":"assigned"}'
    else '{}' end)::jsonb;
$$;
update public.cmp_roles r set permissions = r.permissions || (public.cmp_role_defaults(r.key) - array(select jsonb_object_keys(r.permissions)))
where r.is_system;

-- ---------------------------------------------------------------------------
-- Settings: reminders by category, retention, ethics review target
-- ---------------------------------------------------------------------------
alter table public.cmp_settings add column if not exists category_reminders jsonb not null default '{}'::jsonb;
alter table public.cmp_settings add column if not exists retention_years integer not null default 10 check (retention_years between 1 and 50);
alter table public.cmp_settings add column if not exists ethics_review_days integer not null default 14 check (ethics_review_days between 1 and 90);

-- Reminder days for a category: the category's own list, else the default list.
create or replace function public.cmp_reminder_days(p_settings public.cmp_settings, p_category text)
returns integer[] language sql immutable as $$
  select coalesce(
    (select array_agg(x::integer order by x::integer desc) from jsonb_array_elements_text(p_settings.category_reminders -> p_category) x where x ~ '^\d{1,3}$'),
    p_settings.reminder_days);
$$;

create or replace function public.cmp_send_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; who uuid; days integer; v_ref text; wk text := to_char(p_today, 'IYYY-IW');
begin
  for r in
    select c.id, c.due_date, c.period_label, o.ref, o.title, o.owner_id, o.deputy_id, o.department, o.severity, o.tenant_id, public.cmp_reminder_days(s, o.category) as reminder_days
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

-- ===========================================================================
-- CMP-ETH: ethics declarations — the declarant and the ethics reviewers only.
-- Declarants need no MyCompliance access: anyone in the organisation declares
-- and sees only their own records.
-- ===========================================================================
create table if not exists public.cmp_ethics_declarations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  ref           text not null,
  declarant_id  uuid not null references public.profiles(id),
  kind          text not null check (kind in ('conflict_of_interest','gift_received','gift_offered','hospitality','outside_activity','related_party','other')),
  title         text not null check (length(trim(title)) between 3 and 200),
  details       text not null check (length(trim(details)) >= 10),
  counterparty  text,
  occurred_on   date,
  period_label  text,
  value_amount  numeric(18,2) check (value_amount >= 0),
  value_currency text check (value_currency ~ '^[A-Z]{3}$'),
  status        text not null default 'submitted' check (status in ('submitted','under_review','approved','mitigated','rejected','withdrawn')),
  reviewer_id   uuid references public.profiles(id),
  mitigation    text,
  review_date   date,
  decision_note text,
  decided_by    uuid references public.profiles(id),
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, ref),
  check (value_amount is null or value_currency is not null),
  check (reviewer_id is null or reviewer_id <> declarant_id),
  check (decided_by is null or decided_by <> declarant_id)
);

create or replace function public.cmp_ethics_row_visible(d public.cmp_ethics_declarations)
returns boolean language sql stable security definer set search_path = public as $$
  select d.tenant_id = public.current_tenant_id() and (
    d.declarant_id = (select auth.uid())
    or (public.cmp_is_member() and public.cmp_level('ethics.review') = 'all')
    or (public.cmp_is_member() and public.cmp_level('ethics.review') = 'assigned' and d.reviewer_id = (select auth.uid())));
$$;
create or replace function public.cmp_ethics_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_ethics_row_visible(d) from public.cmp_ethics_declarations d where d.id = p_id), false);
$$;

create or replace function public.cmp_ethics_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.declarant_id is distinct from (select auth.uid()) then raise exception 'You declare for yourself only.'; end if;
    new.ref := public.cmp_next_ref(new.tenant_id, 'ETH');
    new.status := 'submitted'; new.reviewer_id := null; new.mitigation := null; new.review_date := null;
    new.decision_note := null; new.decided_by := null; new.decided_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Declarations are kept; withdraw instead.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  -- The declarant may correct the content while nobody has started reviewing it.
  if old.declarant_id = (select auth.uid()) and old.status = 'submitted'
     and (new.ref, new.declarant_id, new.status, new.reviewer_id, new.mitigation, new.review_date, new.decision_note, new.decided_by, new.decided_at)
         is not distinct from (old.ref, old.declarant_id, old.status, old.reviewer_id, old.mitigation, old.review_date, old.decision_note, old.decided_by, old.decided_at) then
    return new;
  end if;
  raise exception 'Use the review steps.';
end $$;
drop trigger if exists cmp_ethics_guard on public.cmp_ethics_declarations;
create trigger cmp_ethics_guard before insert or update or delete on public.cmp_ethics_declarations for each row execute function public.cmp_ethics_guard();

-- New declaration: ethics reviewers are told that one exists — never its content.
create or replace function public.cmp_ethics_created() returns trigger
language plpgsql security definer set search_path = public as $$
declare who uuid;
begin
  for who in
    select a.profile_id from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where a.tenant_id = new.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
      and r.permissions ->> 'ethics.review' = 'all' and a.profile_id <> new.declarant_id
  loop
    insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
    values (new.tenant_id, who, 'approval', 'New ethics declaration ' || new.ref, 'A declaration awaits assignment and review.', '/compliance/ethics/' || new.id, 'compliance', 'cmp:eth:' || new.id);
  end loop;
  return null;
end $$;
drop trigger if exists cmp_ethics_created on public.cmp_ethics_declarations;
create trigger cmp_ethics_created after insert on public.cmp_ethics_declarations for each row execute function public.cmp_ethics_created();

create or replace function public.cmp_ethics_step(p_id uuid, p_step text, p_note text, p_reviewer uuid default null, p_mitigation text default null, p_review_date date default null)
returns void language plpgsql security definer set search_path = public as $$
declare d public.cmp_ethics_declarations; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), '');
        lead boolean := public.cmp_is_member() and public.cmp_level('ethics.review') = 'all';
begin
  select * into d from public.cmp_ethics_declarations where id = p_id for update;
  if d.id is null or not public.cmp_ethics_row_visible(d) then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'withdraw' then
    if d.declarant_id <> me then raise exception 'Only the declarant withdraws.'; end if;
    if d.status <> 'submitted' then raise exception 'Under review; ask the reviewer.'; end if;
    update public.cmp_ethics_declarations set status = 'withdrawn', decision_note = note where id = d.id;
  elsif p_step = 'assign' then
    if not lead then raise exception 'Assigning needs ethics review rights for all declarations.'; end if;
    if d.status not in ('submitted','under_review') then raise exception 'Already decided.'; end if;
    if p_reviewer is null or p_reviewer = d.declarant_id then raise exception 'Choose a reviewer other than the declarant.'; end if;
    if public.cmp_level_of(p_reviewer, 'ethics.review') = 'none' then raise exception 'The reviewer must hold ethics review rights.'; end if;
    update public.cmp_ethics_declarations set reviewer_id = p_reviewer, status = 'under_review' where id = d.id;
  elsif p_step in ('approve','mitigate','reject') then
    if not (lead or d.reviewer_id = me) or me = d.declarant_id then raise exception 'Only the assigned reviewer or the ethics lead decides.'; end if;
    if d.status not in ('submitted','under_review') then raise exception 'Already decided.'; end if;
    if p_step = 'mitigate' then
      if nullif(trim(coalesce(p_mitigation, '')), '') is null or p_review_date is null then raise exception 'Give the mitigation and its review date.'; end if;
      update public.cmp_ethics_declarations set status = 'mitigated', mitigation = trim(p_mitigation), review_date = p_review_date, decision_note = note, decided_by = me, decided_at = now(),
             reviewer_id = coalesce(reviewer_id, me) where id = d.id;
    elsif p_step = 'reject' then
      if note is null then raise exception 'Give the reason (what the declarant must do).'; end if;
      update public.cmp_ethics_declarations set status = 'rejected', decision_note = note, decided_by = me, decided_at = now(), reviewer_id = coalesce(reviewer_id, me) where id = d.id;
    else
      update public.cmp_ethics_declarations set status = 'approved', decision_note = note, decided_by = me, decided_at = now(), reviewer_id = coalesce(reviewer_id, me) where id = d.id;
    end if;
  elsif p_step = 'rereview' then
    if not (lead or d.reviewer_id = me) or me = d.declarant_id then raise exception 'Only the reviewer records the periodic review.'; end if;
    if d.status <> 'mitigated' then raise exception 'Only mitigated declarations are reviewed periodically.'; end if;
    if note is null then raise exception 'Record the outcome of the review.'; end if;
    update public.cmp_ethics_declarations set review_date = p_review_date, mitigation = coalesce(nullif(trim(coalesce(p_mitigation, '')), ''), mitigation),
           decision_note = note || ' (reviewed ' || to_char(current_date, 'DD Mon YYYY') || ')', status = case when p_review_date is null then 'approved' else 'mitigated' end where id = d.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_ethics_declarations', d.id::text, d.ref, p_step);  -- the note stays out of the trail
end $$;

-- Policy acknowledgement and training campaigns (code of conduct, policies).
create table if not exists public.cmp_ack_campaigns (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  ref          text not null,
  title        text not null check (length(trim(title)) between 3 and 200),
  kind         text not null default 'code_of_conduct' check (kind in ('code_of_conduct','policy','training')),
  source_id    uuid references public.cmp_sources(id),
  statement    text not null check (length(trim(statement)) >= 10),
  departments  text[] not null default array[]::text[],
  due_date     date,
  status       text not null default 'draft' check (status in ('draft','open','closed')),
  launched_at  timestamptz,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, ref)
);
create table if not exists public.cmp_acknowledgements (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  campaign_id     uuid not null references public.cmp_ack_campaigns(id) on delete cascade,
  profile_id      uuid not null references public.profiles(id),
  acknowledged_at timestamptz,
  training_on     date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (campaign_id, profile_id)
);

create or replace function public.cmp_ack_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'ACK'); new.status := 'draft'; new.launched_at := null;
    new.created_by := coalesce((select auth.uid()), new.created_by);
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'draft' then return old; end if;
    raise exception 'A launched campaign is kept.';
  end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.launched_at) is distinct from (old.status, old.launched_at) then raise exception 'Launch or close with the campaign steps.'; end if;
    if old.status <> 'draft' and (new.statement, new.departments, new.kind, new.source_id) is distinct from (old.statement, old.departments, old.kind, old.source_id) then
      raise exception 'The statement and audience are fixed once launched.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_ack_guard on public.cmp_ack_campaigns;
create trigger cmp_ack_guard before insert or update or delete on public.cmp_ack_campaigns for each row execute function public.cmp_ack_guard();

create or replace function public.cmp_ack_campaign_step(p_id uuid, p_step text)
returns integer language plpgsql security definer set search_path = public as $$
declare c public.cmp_ack_campaigns; n integer := 0;
begin
  select * into c from public.cmp_ack_campaigns where id = p_id for update;
  if c.id is null or c.tenant_id <> public.current_tenant_id() or not public.cmp_is_member() or public.cmp_level('ethics.manage') = 'none' then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'launch' then
    if c.status <> 'draft' then raise exception 'Already launched.'; end if;
    insert into public.cmp_acknowledgements (tenant_id, campaign_id, profile_id)
    select c.tenant_id, c.id, p.id from public.profiles p
    where p.tenant_id = c.tenant_id and p.is_active and (cardinality(c.departments) = 0 or p.department = any (c.departments))
    on conflict do nothing;
    get diagnostics n = row_count;
    insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
    select c.tenant_id, a.profile_id, 'general', 'Please acknowledge: ' || c.title, left(c.statement, 200), '/account/declarations', 'compliance', 'cmp:ack:' || a.id, c.due_date
    from public.cmp_acknowledgements a where a.campaign_id = c.id;
    update public.cmp_ack_campaigns set status = 'open', launched_at = now() where id = c.id;
  elsif p_step = 'close' then
    if c.status <> 'open' then raise exception 'Not open.'; end if;
    update public.cmp_ack_campaigns set status = 'closed' where id = c.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_ack_campaigns', c.id::text, c.ref, p_step || case when n > 0 then ' (' || n || ' people)' else '' end);
  return n;
end $$;

create or replace function public.cmp_acknowledge(p_id uuid, p_training_on date default null)
returns void language plpgsql security definer set search_path = public as $$
declare a public.cmp_acknowledgements; st text; k text;
begin
  select * into a from public.cmp_acknowledgements where id = p_id for update;
  if a.id is null or a.profile_id <> (select auth.uid()) then raise exception 'Not allowed.'; end if;
  select status, kind into st, k from public.cmp_ack_campaigns where id = a.campaign_id;
  if st <> 'open' then raise exception 'This campaign is closed.'; end if;
  if a.acknowledged_at is not null then raise exception 'Already acknowledged.'; end if;
  if k = 'training' and p_training_on is null then raise exception 'Give the date you completed the training.'; end if;
  if p_training_on is not null and p_training_on > current_date then raise exception 'The training date is in the future.'; end if;
  update public.cmp_acknowledgements set acknowledged_at = now(), training_on = p_training_on where id = a.id;
end $$;

-- ===========================================================================
-- CMP-ASM: assessments
-- ===========================================================================
create table if not exists public.cmp_asm_templates (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  ref         text not null,
  title       text not null check (length(trim(title)) between 3 and 200),
  description text,
  status      text not null default 'draft' check (status in ('draft','active','retired')),
  created_by  uuid references public.profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, ref)
);
create table if not exists public.cmp_asm_questions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  template_id       uuid not null references public.cmp_asm_templates(id) on delete cascade,
  ordinal           integer not null default 1,
  question          text not null check (length(trim(question)) between 5 and 1000),
  guidance          text,
  evidence_required boolean not null default false,
  control_ref       text,
  obligation_id     uuid references public.cmp_obligations(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create table if not exists public.cmp_asm_campaigns (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants(id) on delete cascade,
  ref                text not null,
  template_id        uuid not null references public.cmp_asm_templates(id),
  title              text not null check (length(trim(title)) between 3 and 200),
  period_label       text not null,
  departments        text[] not null check (cardinality(departments) > 0),
  opens_on           date,
  due_date           date,
  reviewer_id        uuid references public.profiles(id),
  grc_engagement_id  uuid references public.grc_engagements(id),
  status             text not null default 'planned' check (status in ('planned','open','closed')),
  launched_at        timestamptz,
  closed_at          timestamptz,
  created_by         uuid references public.profiles(id) default auth.uid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (tenant_id, ref)
);
create table if not exists public.cmp_asm_responses (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants(id) on delete cascade,
  campaign_id           uuid not null references public.cmp_asm_campaigns(id) on delete cascade,
  department            text not null,
  respondent_id         uuid references public.profiles(id),
  status                text not null default 'open' check (status in ('open','submitted','returned','reviewed','certified')),
  submitted_by          uuid references public.profiles(id),
  submitted_at          timestamptz,
  reviewed_by           uuid references public.profiles(id),
  reviewed_at           timestamptz,
  review_note           text,
  certified_by          uuid references public.profiles(id),
  certified_at          timestamptz,
  certification         text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (campaign_id, department),
  check (reviewed_by is null or reviewed_by is distinct from submitted_by)
);
create table if not exists public.cmp_asm_answers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  response_id  uuid not null references public.cmp_asm_responses(id) on delete cascade,
  question_id  uuid not null references public.cmp_asm_questions(id),
  rating       text check (rating in ('compliant','partial','non_compliant','not_applicable')),
  comment      text,
  review       text not null default 'pending' check (review in ('pending','confirmed','gap')),
  review_note  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (response_id, question_id)
);

create or replace function public.cmp_asm_response_row_visible(r public.cmp_asm_responses)
returns boolean language sql stable security definer set search_path = public as $$
  select r.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    public.cmp_level('asm.view') = 'all' or public.cmp_level('asm.manage') = 'all' or public.cmp_level('asm.review') = 'all'
    or (select auth.uid()) = r.respondent_id
    or ((public.cmp_level('asm.view') = 'assigned' or public.cmp_level('asm.certify') = 'assigned') and r.department = any (public.cmp_my_departments()))
    or exists (select 1 from public.cmp_asm_campaigns c where c.id = r.campaign_id and c.reviewer_id = (select auth.uid())));
$$;
create or replace function public.cmp_asm_response_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_asm_response_row_visible(r) from public.cmp_asm_responses r where r.id = p_id), false);
$$;
-- Who fills in a department's self-assessment: its named respondent or someone scoped to that department.
create or replace function public.cmp_asm_respondent(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_asm_responses r where r.id = p_id and public.cmp_asm_response_row_visible(r)
    and ((select auth.uid()) = r.respondent_id or (public.cmp_level('asm.view') <> 'none' and r.department = any (public.cmp_my_departments()))));
$$;
create or replace function public.cmp_asm_reviewer(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_asm_responses r join public.cmp_asm_campaigns c on c.id = r.campaign_id
    where r.id = p_id and public.cmp_asm_response_row_visible(r)
      and (public.cmp_level('asm.review') = 'all' or c.reviewer_id = (select auth.uid()) or (public.cmp_level('asm.review') = 'assigned' and r.department = any (public.cmp_my_departments()))));
$$;

create or replace function public.cmp_asm_templates_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'AST'); new.status := 'draft'; new.created_by := coalesce((select auth.uid()), new.created_by);
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Templates are kept; retire them.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' and new.status is distinct from old.status then raise exception 'Activate or retire with the template steps.'; end if;
  return new;
end $$;
drop trigger if exists cmp_asm_templates_guard on public.cmp_asm_templates;
create trigger cmp_asm_templates_guard before insert or update or delete on public.cmp_asm_templates for each row execute function public.cmp_asm_templates_guard();

create or replace function public.cmp_asm_questions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  select status into st from public.cmp_asm_templates where id = coalesce(new.template_id, old.template_id);
  if st <> 'draft' then raise exception 'Questions are fixed once the template is active; copy it to a new template to change them.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cmp_asm_questions_guard on public.cmp_asm_questions;
create trigger cmp_asm_questions_guard before insert or update or delete on public.cmp_asm_questions for each row execute function public.cmp_asm_questions_guard();

create or replace function public.cmp_asm_template_step(p_id uuid, p_step text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.cmp_asm_templates;
begin
  select * into t from public.cmp_asm_templates where id = p_id for update;
  if t.id is null or t.tenant_id <> public.current_tenant_id() or not public.cmp_is_member() or public.cmp_level('asm.manage') = 'none' then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'activate' then
    if t.status <> 'draft' then raise exception 'Only a draft is activated.'; end if;
    if not exists (select 1 from public.cmp_asm_questions where template_id = t.id) then raise exception 'Add the questions first.'; end if;
    update public.cmp_asm_templates set status = 'active' where id = t.id;
  elsif p_step = 'retire' then
    update public.cmp_asm_templates set status = 'retired' where id = t.id;
  else raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_asm_templates', t.id::text, t.ref, p_step);
end $$;

create or replace function public.cmp_asm_campaigns_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if (select status from public.cmp_asm_templates where id = new.template_id) is distinct from 'active' then raise exception 'Use an active template.'; end if;
    new.ref := public.cmp_next_ref(new.tenant_id, 'ASC'); new.status := 'planned'; new.launched_at := null; new.closed_at := null;
    new.created_by := coalesce((select auth.uid()), new.created_by);
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'planned' then return old; end if;
    raise exception 'A launched campaign is kept.';
  end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.launched_at, new.closed_at) is distinct from (old.status, old.launched_at, old.closed_at) then raise exception 'Launch or close with the campaign steps.'; end if;
    if old.status <> 'planned' and (new.template_id, new.departments) is distinct from (old.template_id, old.departments) then raise exception 'Template and scope are fixed once launched.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_asm_campaigns_guard on public.cmp_asm_campaigns;
create trigger cmp_asm_campaigns_guard before insert or update or delete on public.cmp_asm_campaigns for each row execute function public.cmp_asm_campaigns_guard();

create or replace function public.cmp_asm_campaign_step(p_id uuid, p_step text)
returns integer language plpgsql security definer set search_path = public as $$
declare c public.cmp_asm_campaigns; n integer := 0; d text; rid uuid; who uuid;
begin
  select * into c from public.cmp_asm_campaigns where id = p_id for update;
  if c.id is null or c.tenant_id <> public.current_tenant_id() or not public.cmp_is_member() or public.cmp_level('asm.manage') = 'none' then raise exception 'Not allowed.'; end if;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'launch' then
    if c.status <> 'planned' then raise exception 'Already launched.'; end if;
    foreach d in array c.departments loop
      insert into public.cmp_asm_responses (tenant_id, campaign_id, department) values (c.tenant_id, c.id, d) returning id into rid;
      insert into public.cmp_asm_answers (tenant_id, response_id, question_id) select c.tenant_id, rid, q.id from public.cmp_asm_questions q where q.template_id = c.template_id;
      -- Department managers of that department are told.
      for who in
        select a.profile_id from public.cmp_access a join public.cmp_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
        where a.tenant_id = c.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
          and r.permissions ->> 'asm.certify' in ('all','assigned') and d = any (a.departments)
      loop
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (c.tenant_id, who, 'approval', 'Compliance self-assessment: ' || c.title, d || ' · ' || c.period_label, '/compliance/assessments/responses/' || rid, 'compliance', 'cmp:asm:' || rid || ':' || who, c.due_date);
      end loop;
      n := n + 1;
    end loop;
    update public.cmp_asm_campaigns set status = 'open', launched_at = now() where id = c.id;
  elsif p_step = 'close' then
    if c.status <> 'open' then raise exception 'Not open.'; end if;
    update public.cmp_asm_campaigns set status = 'closed', closed_at = now() where id = c.id;
  else raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_asm_campaigns', c.id::text, c.ref, p_step);
  return n;
end $$;

create or replace function public.cmp_asm_responses_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Responses are kept.'; end if;
  if tg_op = 'INSERT' then
    if coalesce(current_setting('cmp.transition', true), '') <> 'on' then raise exception 'Responses are created by launching the campaign.'; end if;
    return new;
  end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on' then
    if (new.status, new.submitted_by, new.submitted_at, new.reviewed_by, new.reviewed_at, new.review_note, new.certified_by, new.certified_at, new.certification, new.campaign_id, new.department)
       is distinct from (old.status, old.submitted_by, old.submitted_at, old.reviewed_by, old.reviewed_at, old.review_note, old.certified_by, old.certified_at, old.certification, old.campaign_id, old.department) then
      raise exception 'Move a self-assessment with its steps.';
    end if;
    if new.respondent_id is distinct from old.respondent_id and public.cmp_level('asm.manage') = 'none' and public.cmp_level('asm.certify') = 'none' then raise exception 'Not allowed.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cmp_asm_responses_guard on public.cmp_asm_responses;
create trigger cmp_asm_responses_guard before insert or update or delete on public.cmp_asm_responses for each row execute function public.cmp_asm_responses_guard();

create or replace function public.cmp_asm_answers_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  if tg_op = 'DELETE' then raise exception 'Answers are kept.'; end if;
  if tg_op = 'INSERT' then
    if coalesce(current_setting('cmp.transition', true), '') <> 'on' then raise exception 'Answers are created by launching the campaign.'; end if;
    return new;
  end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on' then return new; end if;
  select status into st from public.cmp_asm_responses where id = old.response_id;
  if st not in ('open','returned') then raise exception 'The self-assessment has been submitted.'; end if;
  if (new.review, new.review_note, new.response_id, new.question_id) is distinct from (old.review, old.review_note, old.response_id, old.question_id) then raise exception 'Not allowed.'; end if;
  return new;
end $$;
drop trigger if exists cmp_asm_answers_guard on public.cmp_asm_answers;
create trigger cmp_asm_answers_guard before insert or update or delete on public.cmp_asm_answers for each row execute function public.cmp_asm_answers_guard();

-- Non-compliance links: assessment gaps, MyGRC risks and shared actions.
alter table public.cmp_exceptions add column if not exists asm_answer_id uuid references public.cmp_asm_answers(id);
alter table public.cmp_exceptions add column if not exists grc_risk_id uuid references public.grc_risks(id);
alter table public.cmp_exceptions add column if not exists grc_action_id uuid references public.grc_actions(id);
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_exceptions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%permit_expiry%' loop
    execute format('alter table public.cmp_exceptions drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_exceptions add constraint cmp_exceptions_source_check check (source in ('manual','overdue','permit_expiry','verification','register_overdue','register_expiry','assessment'));
create unique index if not exists cmp_exceptions_one_gap on public.cmp_exceptions (asm_answer_id) where source = 'assessment';

-- Self-assessment workflow: submit (all rated, evidence where required) ->
-- second-line review (each answer confirmed or a gap; gaps raise follow-up
-- non-compliance) or return -> management certification.
create or replace function public.cmp_asm_response_step(p_id uuid, p_step text, p_note text)
returns integer language plpgsql security definer set search_path = public as $$
declare r public.cmp_asm_responses; c public.cmp_asm_campaigns; me uuid := (select auth.uid()); note text := nullif(trim(coalesce(p_note, '')), ''); n integer := 0; a record;
begin
  select * into r from public.cmp_asm_responses where id = p_id for update;
  if r.id is null or not public.cmp_asm_response_row_visible(r) then raise exception 'Not allowed.'; end if;
  select * into c from public.cmp_asm_campaigns where id = r.campaign_id;
  perform set_config('cmp.transition', 'on', true);
  if p_step = 'submit' then
    if not public.cmp_asm_respondent(r.id) then raise exception 'Only the department fills in its self-assessment.'; end if;
    if c.status <> 'open' then raise exception 'The campaign is not open.'; end if;
    if r.status not in ('open','returned') then raise exception 'Already submitted.'; end if;
    select count(*) into n from public.cmp_asm_answers where response_id = r.id and rating is null;
    if n > 0 then raise exception '% question(s) not answered.', n; end if;
    if exists (select 1 from public.cmp_asm_answers x join public.cmp_asm_questions q on q.id = x.question_id
               where x.response_id = r.id and q.evidence_required and x.rating <> 'not_applicable')
       and not exists (select 1 from public.cmp_files f where f.container = 'asm_response' and f.container_id = r.id) then
      raise exception 'Some questions require evidence: attach it first.';
    end if;
    update public.cmp_asm_responses set status = 'submitted', submitted_by = me, submitted_at = now() where id = r.id;
    n := 0;
  elsif p_step in ('complete_review','return') then
    if not public.cmp_asm_reviewer(r.id) then raise exception 'Second-line review needs assessment review rights.'; end if;
    if r.status <> 'submitted' then raise exception 'Nothing to review.'; end if;
    if me in (r.submitted_by, r.respondent_id) then raise exception 'You filled in this self-assessment; someone else reviews it.'; end if;
    if p_step = 'return' then
      if note is null then raise exception 'Say what is missing.'; end if;
      update public.cmp_asm_responses set status = 'returned', review_note = note, submitted_by = null, submitted_at = null where id = r.id;
    else
      select count(*) into n from public.cmp_asm_answers where response_id = r.id and review = 'pending';
      if n > 0 then raise exception '% answer(s) not reviewed.', n; end if;
      n := 0;
      for a in
        select x.id, q.question, x.rating, x.review_note, q.obligation_id from public.cmp_asm_answers x join public.cmp_asm_questions q on q.id = x.question_id
        where x.response_id = r.id and x.review = 'gap'
      loop
        insert into public.cmp_exceptions (tenant_id, title, description, source, asm_answer_id, obligation_id, department, owner_id, detected_on, severity)
        values (r.tenant_id, 'Assessment gap: ' || left(a.question, 250), coalesce(a.review_note, 'Gap identified in ' || c.ref || ' (' || c.period_label || ').'),
                'assessment', a.id, a.obligation_id, r.department, coalesce(r.respondent_id, r.submitted_by), current_date, case when a.rating = 'non_compliant' then 'high' else 'medium' end)
        on conflict (asm_answer_id) where source = 'assessment' do nothing;
        n := n + 1;
      end loop;
      update public.cmp_asm_responses set status = 'reviewed', reviewed_by = me, reviewed_at = now(), review_note = note where id = r.id;
    end if;
  elsif p_step = 'certify' then
    if r.status <> 'reviewed' then raise exception 'Certify after the second-line review.'; end if;
    if not (public.cmp_level('asm.certify') = 'all' or (public.cmp_level('asm.certify') = 'assigned' and r.department = any (public.cmp_my_departments()))) then
      raise exception 'Certification is signed by the department''s management.';
    end if;
    if me = r.reviewed_by then raise exception 'The reviewer does not certify.'; end if;
    update public.cmp_asm_responses set status = 'certified', certified_by = me, certified_at = now(),
           certification = 'I certify that, to the best of my knowledge, the ' || r.department || ' self-assessment for ' || c.title || ' (' || c.period_label || ') is complete and accurate, '
                           || 'and that the follow-up actions for the gaps identified are owned and will be completed.' || coalesce(' ' || note, '')
     where id = r.id;
  else
    raise exception 'Unknown step.';
  end if;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_asm_responses', r.id::text, c.ref, p_step || ' ' || r.department || coalesce(': ' || note, ''));
  return n;
end $$;

create or replace function public.cmp_asm_review_answer(p_id uuid, p_review text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.cmp_asm_answers; st text; sub uuid; resp uuid;
begin
  select * into a from public.cmp_asm_answers where id = p_id for update;
  if a.id is null or not public.cmp_asm_reviewer(a.response_id) then raise exception 'Not allowed.'; end if;
  select status, submitted_by, respondent_id into st, sub, resp from public.cmp_asm_responses where id = a.response_id;
  if st <> 'submitted' then raise exception 'Review only a submitted self-assessment.'; end if;
  if (select auth.uid()) in (sub, resp) then raise exception 'You filled in this self-assessment.'; end if;
  if p_review not in ('pending','confirmed','gap') then raise exception 'Unknown review.'; end if;
  if p_review = 'gap' and nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Describe the gap.'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_asm_answers set review = p_review, review_note = nullif(trim(coalesce(p_note, '')), '') where id = a.id;
  perform set_config('cmp.transition', 'off', true);
end $$;

-- ===========================================================================
-- CMP-LAW-005: regulatory correspondence
-- ===========================================================================
create table if not exists public.cmp_correspondence (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  ref               text not null,
  direction         text not null check (direction in ('incoming','outgoing')),
  authority         text not null check (length(trim(authority)) >= 2),
  subject           text not null check (length(trim(subject)) between 3 and 300),
  summary           text,
  letter_ref        text,
  letter_date       date,
  logged_on         date not null default current_date,
  department        text not null,
  owner_id          uuid references public.profiles(id),
  source_id         uuid references public.cmp_sources(id),
  obligation_id     uuid references public.cmp_obligations(id),
  permit_id         uuid references public.cmp_permits(id),
  reply_to_id       uuid references public.cmp_correspondence(id),
  response_required boolean not null default false,
  response_due      date,
  responded_on      date,
  status            text not null default 'open' check (status in ('open','answered','closed')),
  restricted        boolean not null default false,
  created_by        uuid references public.profiles(id) default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, ref),
  check (not response_required or response_due is not null)
);

create or replace function public.cmp_corr_row_visible(k public.cmp_correspondence)
returns boolean language sql stable security definer set search_path = public as $$
  select k.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    (select auth.uid()) in (k.owner_id, k.created_by)
    or (not k.restricted and (public.cmp_level('obligations.view') = 'all' or public.cmp_level('sources.view') = 'all'
        or (public.cmp_level('obligations.view') = 'assigned' and k.department = any (public.cmp_my_departments()))))
    or (k.restricted and (public.cmp_level('sources.validate') = 'all' or public.cmp_level('obligations.approve') = 'all')));
$$;
create or replace function public.cmp_corr_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_corr_row_visible(k) from public.cmp_correspondence k where k.id = p_id), false);
$$;
create or replace function public.cmp_corr_editable(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.cmp_corr_row_visible(k) and ((select auth.uid()) in (k.owner_id, k.created_by)
                   or public.cmp_level('obligations.edit') = 'all' or public.cmp_level('sources.manage') = 'all'
                   or (public.cmp_level('obligations.edit') = 'assigned' and k.department = any (public.cmp_my_departments())))
                   from public.cmp_correspondence k where k.id = p_id), false);
$$;

create or replace function public.cmp_corr_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.cmp_next_ref(new.tenant_id, 'COR'); new.created_by := coalesce((select auth.uid()), new.created_by);
    if new.restricted and public.cmp_level('sources.validate') <> 'all' and public.cmp_level('obligations.approve') <> 'all' then raise exception 'Only Legal or compliance approvers mark correspondence restricted.'; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Correspondence is kept.'; end if;
  if new.ref <> old.ref or new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if new.restricted is distinct from old.restricted and public.cmp_level('sources.validate') <> 'all' and public.cmp_level('obligations.approve') <> 'all' then raise exception 'Only Legal or compliance approvers change the restriction.'; end if;
  if new.responded_on is not null and old.responded_on is null and new.status = 'open' then new.status := 'answered'; end if;
  return new;
end $$;
drop trigger if exists cmp_corr_guard on public.cmp_correspondence;
create trigger cmp_corr_guard before insert or update or delete on public.cmp_correspondence for each row execute function public.cmp_corr_guard();

-- An outgoing reply answers the letter it replies to.
create or replace function public.cmp_corr_replied() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reply_to_id is not null and new.direction = 'outgoing' then
    update public.cmp_correspondence set responded_on = coalesce(responded_on, coalesce(new.letter_date, new.logged_on)), status = case when status = 'open' then 'answered' else status end
    where id = new.reply_to_id;
  end if;
  return null;
end $$;
drop trigger if exists cmp_corr_replied on public.cmp_correspondence;
create trigger cmp_corr_replied after insert on public.cmp_correspondence for each row execute function public.cmp_corr_replied();

-- ===========================================================================
-- CMP-EVD-006: retention and legal hold on compliance files
-- ===========================================================================
alter table public.cmp_files add column if not exists retention_until date;
alter table public.cmp_files add column if not exists legal_hold boolean not null default false;
alter table public.cmp_files add column if not exists hold_reason text;
alter table public.cmp_files add column if not exists hold_by uuid references public.profiles(id);
alter table public.cmp_files add column if not exists hold_at timestamptz;
alter table public.cmp_files add column if not exists disposed_at timestamptz;
alter table public.cmp_files add column if not exists disposed_by uuid references public.profiles(id);

update public.cmp_files f set retention_until = (f.uploaded_at at time zone 'Africa/Douala')::date + make_interval(years => coalesce(s.retention_years, 10))
from public.cmp_settings s where s.tenant_id = f.tenant_id and f.retention_until is null;

create or replace function public.cmp_files_retention() returns trigger
language plpgsql security definer set search_path = public as $$
declare y integer;
begin
  if tg_op = 'INSERT' then
    select retention_years into y from public.cmp_settings where tenant_id = new.tenant_id;
    new.retention_until := (now() at time zone 'Africa/Douala')::date + make_interval(years => coalesce(y, 10));
    new.legal_hold := false; new.hold_reason := null; new.hold_by := null; new.hold_at := null; new.disposed_at := null; new.disposed_by := null;
    return new;
  end if;
  if coalesce(current_setting('cmp.transition', true), '') <> 'on'
     and (new.retention_until, new.legal_hold, new.hold_reason, new.hold_by, new.hold_at, new.disposed_at, new.disposed_by)
         is distinct from (old.retention_until, old.legal_hold, old.hold_reason, old.hold_by, old.hold_at, old.disposed_at, old.disposed_by) then
    raise exception 'Retention and holds change through the records steps.';
  end if;
  return new;
end $$;
drop trigger if exists cmp_files_retention on public.cmp_files;
create trigger cmp_files_retention before insert or update on public.cmp_files for each row execute function public.cmp_files_retention();

create or replace function public.cmp_file_hold(p_id uuid, p_hold boolean, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare f public.cmp_files;
begin
  select * into f from public.cmp_files where id = p_id for update;
  if f.id is null or not public.cmp_file_visible(f) or public.cmp_level('records.hold') <> 'all' then raise exception 'Not allowed.'; end if;
  if f.disposed_at is not null then raise exception 'The file was disposed of.'; end if;
  if p_hold and nullif(trim(coalesce(p_reason, '')), '') is null then raise exception 'Give the reason for the hold (matter, request).'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_files set legal_hold = p_hold, hold_reason = case when p_hold then trim(p_reason) else hold_reason end,
         hold_by = (select auth.uid()), hold_at = now() where id = f.id;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_files', f.id::text, null, case when p_hold then 'legal hold: ' || trim(p_reason) else 'hold released' || coalesce(': ' || nullif(trim(coalesce(p_reason, '')), ''), '') end);
end $$;

-- Disposal: only after retention, never on hold; the row stays as a tombstone.
create or replace function public.cmp_file_dispose(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare f public.cmp_files;
begin
  select * into f from public.cmp_files where id = p_id for update;
  if f.id is null or f.tenant_id <> public.current_tenant_id() or public.cmp_level('records.hold') <> 'all' then raise exception 'Not allowed.'; end if;
  if f.legal_hold then raise exception 'The file is on legal hold.'; end if;
  if f.disposed_at is not null then raise exception 'Already disposed of.'; end if;
  if f.retention_until is null or f.retention_until > current_date then raise exception 'The retention period has not ended.'; end if;
  perform set_config('cmp.transition', 'on', true);
  update public.cmp_files set disposed_at = now(), disposed_by = (select auth.uid()) where id = f.id;
  perform set_config('cmp.transition', 'off', true);
  perform public.cmp_log('workflow', 'cmp_files', f.id::text, null, 'disposed after retention: ' || coalesce(f.original_filename, f.reference, ''));
  return f.storage_path;
end $$;

-- ===========================================================================
-- Delegation: a member hands part of their own grant to someone else, for a
-- limited time. Never access management, never onward delegation.
-- ===========================================================================
alter table public.cmp_access add column if not exists delegated_by uuid references public.profiles(id);

create or replace function public.cmp_delegate(p_to uuid, p_role text, p_departments text[], p_until date, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := (select auth.uid()); g public.cmp_access; perms jsonb; nid uuid; t uuid := public.current_tenant_id();
begin
  if p_to is null or p_to = me then raise exception 'Choose someone else.'; end if;
  if not exists (select 1 from public.profiles where id = p_to and tenant_id = t and is_active) then raise exception 'Unknown or inactive person.'; end if;
  select * into g from public.cmp_access where tenant_id = t and profile_id = me and role_key = p_role and revoked_at is null and (valid_until is null or valid_until > now());
  if g.id is null then raise exception 'You can delegate only a role you hold.'; end if;
  if g.delegated_by is not null then raise exception 'Delegated access cannot be delegated again.'; end if;
  select permissions into perms from public.cmp_roles where tenant_id = t and key = p_role;
  if perms ->> 'access.manage' is not null and perms ->> 'access.manage' <> 'none' then raise exception 'Access management cannot be delegated.'; end if;
  if not (coalesce(p_departments, array[]::text[]) <@ g.departments) then raise exception 'Delegate only departments on your own grant.'; end if;
  if p_until is null or p_until <= current_date then raise exception 'Give an end date in the future.'; end if;
  if p_until > current_date + 90 then raise exception 'A delegation lasts 90 days at most.'; end if;
  if g.valid_until is not null and p_until > (g.valid_until at time zone 'Africa/Douala')::date then raise exception 'A delegation cannot outlast your own access.'; end if;
  if nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Say why (absence, project).'; end if;
  insert into public.cmp_access (tenant_id, profile_id, role_key, departments, valid_until, note, granted_by, delegated_by)
  values (t, p_to, p_role, coalesce(p_departments, array[]::text[]), (p_until::timestamp + interval '1 day') at time zone 'Africa/Douala', 'Delegated: ' || trim(p_note), me, me)
  returning id into nid;
  insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
  values (t, p_to, 'general', 'MyCompliance access delegated to you', 'Role ' || p_role || ' until ' || to_char(p_until, 'DD Mon YYYY') || '.', '/compliance', 'compliance', 'cmp:deleg:' || nid);
  perform public.cmp_log('workflow', 'cmp_access', nid::text, null, 'delegated ' || p_role || ' to ' || p_to || ' until ' || p_until);
  return nid;
exception when unique_violation then
  raise exception 'That person already holds this role.';
end $$;

create or replace function public.cmp_revoke_delegation(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g public.cmp_access;
begin
  select * into g from public.cmp_access where id = p_id for update;
  if g.id is null or g.tenant_id <> public.current_tenant_id() or g.delegated_by is null then raise exception 'Not allowed.'; end if;
  if g.delegated_by <> (select auth.uid()) and public.cmp_level('access.manage') <> 'all' then raise exception 'Only the delegator or an access manager revokes it.'; end if;
  update public.cmp_access set revoked_at = now(), revoked_by = (select auth.uid()) where id = g.id and revoked_at is null;
  perform public.cmp_log('workflow', 'cmp_access', g.id::text, null, 'delegation revoked');
end $$;

create or replace function public.cmp_my_delegations()
returns table (id uuid, direction text, person text, role_key text, departments text[], valid_until timestamptz, note text, granted_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, case when a.delegated_by = (select auth.uid()) then 'given' else 'received' end,
         coalesce(p.full_name, p.email, '—'), a.role_key, a.departments, a.valid_until, a.note, a.granted_at
  from public.cmp_access a join public.profiles p on p.id = case when a.delegated_by = (select auth.uid()) then a.profile_id else a.delegated_by end
  where a.tenant_id = public.current_tenant_id() and a.delegated_by is not null and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
    and (select auth.uid()) in (a.delegated_by, a.profile_id)
  order by a.granted_at desc;
$$;

-- ===========================================================================
-- Approved report versions (snapshots)
-- ===========================================================================
create table if not exists public.cmp_report_snapshots (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  ref          text not null,
  title        text not null check (length(trim(title)) between 3 and 200),
  filters      jsonb not null default '{}'::jsonb,
  figures      jsonb not null,
  registers    jsonb not null default '[]'::jsonb,
  status       text not null default 'draft' check (status in ('draft','approved','withdrawn')),
  note         text,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  approved_by  uuid references public.profiles(id),
  approved_at  timestamptz,
  updated_at   timestamptz not null default now(),
  unique (tenant_id, ref),
  check (approved_by is null or approved_by <> created_by)
);

create or replace function public.cmp_snapshot_create(p_title text, p_from date, p_to date, p_department text, p_category text, p_entity text, p_asset text, p_severity text)
returns uuid language plpgsql security definer set search_path = public as $$
declare k jsonb; nid uuid;
begin
  if not public.cmp_is_member() or public.cmp_level('reports.export') <> 'all' or public.cmp_level('reports.view') <> 'all' then
    raise exception 'Report versions are taken by holders of organisation-wide reporting and export rights.';
  end if;
  k := public.cmp_kpis(p_from, p_to, p_department, p_category, p_entity, p_asset, p_severity);
  insert into public.cmp_report_snapshots (tenant_id, ref, title, filters, figures, registers)
  values (public.current_tenant_id(), public.cmp_next_ref(public.current_tenant_id(), 'RPT'), trim(p_title),
          jsonb_strip_nulls(jsonb_build_object('from', p_from, 'to', p_to, 'department', p_department, 'category', p_category, 'entity', p_entity, 'asset', p_asset, 'severity', p_severity)),
          k, public.cmp_register_kpis(p_department))
  returning id into nid;
  perform public.cmp_log('workflow', 'cmp_report_snapshots', nid::text, null, 'report version taken');
  return nid;
end $$;

create or replace function public.cmp_snapshot_step(p_id uuid, p_step text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.cmp_report_snapshots; me uuid := (select auth.uid());
begin
  select * into s from public.cmp_report_snapshots where id = p_id for update;
  if s.id is null or s.tenant_id <> public.current_tenant_id() or public.cmp_level('reports.export') <> 'all' then raise exception 'Not allowed.'; end if;
  if p_step = 'approve' then
    if s.status <> 'draft' then raise exception 'Only a draft is approved.'; end if;
    if me = s.created_by then raise exception 'Someone other than the author approves the report.'; end if;
    update public.cmp_report_snapshots set status = 'approved', approved_by = me, approved_at = now(), note = coalesce(nullif(trim(coalesce(p_note, '')), ''), note) where id = s.id;
  elsif p_step = 'withdraw' then
    if nullif(trim(coalesce(p_note, '')), '') is null then raise exception 'Give the reason.'; end if;
    update public.cmp_report_snapshots set status = 'withdrawn', note = trim(p_note) where id = s.id;
  else raise exception 'Unknown step.';
  end if;
  perform public.cmp_log('workflow', 'cmp_report_snapshots', s.id::text, s.ref, p_step);
end $$;

create or replace function public.cmp_snapshots_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'Report versions are kept.'; end if;
  if tg_op = 'UPDATE' and (new.figures, new.registers, new.filters, new.created_by, new.created_at, new.ref) is distinct from (old.figures, old.registers, old.filters, old.created_by, old.created_at, old.ref) then
    raise exception 'A report version is immutable.';
  end if;
  return new;
end $$;
drop trigger if exists cmp_snapshots_guard on public.cmp_report_snapshots;
create trigger cmp_snapshots_guard before update or delete on public.cmp_report_snapshots for each row execute function public.cmp_snapshots_guard();

-- ===========================================================================
-- Sanitized calendar feed (Outlook): a personal secret link; events carry a
-- reference and a generic label only, never the content.
-- ===========================================================================
create table if not exists public.cmp_calendar_tokens (
  profile_id  uuid primary key references public.profiles(id) on delete cascade,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  token_hash  text not null unique,
  created_at  timestamptz not null default now()
);
alter table public.cmp_calendar_tokens enable row level security;

create or replace function public.cmp_calendar_token_rotate()
returns text language plpgsql security definer set search_path = public, extensions as $$
declare raw text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.cmp_is_member() then raise exception 'Not allowed.'; end if;
  insert into public.cmp_calendar_tokens (profile_id, tenant_id, token_hash) values ((select auth.uid()), public.current_tenant_id(), encode(extensions.digest(raw, 'sha256'), 'hex'))
  on conflict (profile_id) do update set token_hash = excluded.token_hash, created_at = now();
  perform public.cmp_log('workflow', 'calendar_feed', null, null, 'calendar link issued');
  return raw;
end $$;

create or replace function public.cmp_calendar_token_revoke()
returns void language sql security definer set search_path = public as $$
  delete from public.cmp_calendar_tokens where profile_id = (select auth.uid());
$$;

create or replace function public.cmp_calendar_has_token()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.cmp_calendar_tokens where profile_id = (select auth.uid()));
$$;

-- Called by the feed route with the service key: the holder's own open items, if still a member.
create or replace function public.cmp_calendar_feed(p_token_hash text)
returns table (uid text, due date, summary text, url text) language plpgsql stable security definer set search_path = public as $$
declare who uuid; t uuid;
begin
  select profile_id, tenant_id into who, t from public.cmp_calendar_tokens where token_hash = p_token_hash;
  if who is null then return; end if;
  if not exists (select 1 from public.cmp_access a where a.profile_id = who and a.tenant_id = t and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())) then return; end if;
  return query
    select 'occ-' || c.id, c.due_date, 'Compliance activity due · ' || o.ref || ' · ' || c.period_label, '/compliance/occurrences/' || c.id
    from public.cmp_occurrences c join public.cmp_obligations o on o.id = c.obligation_id
    where o.tenant_id = t and who in (o.owner_id, o.deputy_id) and c.status in ('scheduled','in_progress','rejected') and o.status = 'active'
    union all
    select 'reg-' || r.id, coalesce(r.due_date, r.expiry_date), 'Compliance item due · ' || r.ref, '/compliance/registers/' || r.id
    from public.cmp_register_items r where r.tenant_id = t and who in (r.owner_id, r.deputy_id) and r.status = 'open' and coalesce(r.due_date, r.expiry_date) is not null
    union all
    select 'dir-' || a.id, a.due_date, 'Directive requirement due · ' || a.ref, '/compliance/directives/' || a.source_id
    from public.cmp_directive_assignments a where a.tenant_id = t and a.owner_id = who and a.status in ('assigned','in_progress') and a.due_date is not null
    union all
    select 'chg-' || x.id, x.due_date, 'Regulatory change action due', '/compliance/changes/' || x.change_id
    from public.cmp_change_actions x where x.tenant_id = t and x.owner_id = who and x.status = 'open' and x.due_date is not null
    union all
    select 'psc-' || m.id, m.due_date, 'PSC commitment due · ' || m.ref, '/compliance/psc/commitments/' || m.id
    from public.cmp_commitments m where m.tenant_id = t and m.owner_id = who and m.status in ('planned','in_progress') and m.due_date is not null
    union all
    select 'cor-' || k.id, k.response_due, 'Reply due to regulator · ' || k.ref, '/compliance/correspondence/' || k.id
    from public.cmp_correspondence k where k.tenant_id = t and k.owner_id = who and k.status = 'open' and k.response_required and k.response_due is not null;
end $$;
revoke execute on function public.cmp_calendar_feed(text) from public, anon, authenticated;

-- ===========================================================================
-- Files: new containers
-- ===========================================================================
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cmp_files'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%submission%' loop
    execute format('alter table public.cmp_files drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.cmp_files add constraint cmp_files_container_check check (container in ('submission','source','permit','exception','commitment','contract','register','assignment','lc_indicator','change','correspondence','asm_response'));

create or replace function public.cmp_file_visible(f public.cmp_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (case f.container
      when 'submission' then exists (select 1 from public.cmp_submissions s where s.id = f.container_id and public.cmp_occurrence_visible(s.occurrence_id))
      when 'source' then public.cmp_level('sources.view') <> 'none'
      when 'permit' then public.cmp_permit_visible(f.container_id)
      when 'exception' then public.cmp_exception_visible(f.container_id)
      when 'commitment' then public.cmp_commitment_visible(f.container_id)
      when 'contract' then public.cmp_contract_visible(f.container_id)
      when 'register' then public.cmp_register_visible(f.container_id)
      when 'assignment' then public.cmp_assignment_visible(f.container_id)
      when 'lc_indicator' then public.cmp_lc_visible(f.container_id)
      when 'change' then public.cmp_change_visible(f.container_id)
      when 'correspondence' then public.cmp_corr_visible(f.container_id)
      when 'asm_response' then public.cmp_asm_response_visible(f.container_id)
      else false end);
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
      when 'assignment' then public.cmp_assignment_workable(p_id) and exists (select 1 from public.cmp_directive_assignments a where a.id = p_id and a.status in ('assigned','in_progress'))
      when 'lc_indicator' then public.cmp_lc_reporter(p_id)
      when 'change' then (public.cmp_change_manageable(p_id) or exists (select 1 from public.cmp_change_actions a where a.change_id = p_id and a.owner_id = (select auth.uid()) and a.status = 'open'))
                         and exists (select 1 from public.cmp_reg_changes c where c.id = p_id and c.status in ('assessing','implementing'))
      when 'correspondence' then public.cmp_corr_editable(p_id)
      when 'asm_response' then public.cmp_asm_respondent(p_id) and exists (select 1 from public.cmp_asm_responses r where r.id = p_id and r.status in ('open','returned'))
      else false end;
$$;

-- Exceptions: visibility through assessment answers, and defaults from the response.
create or replace function public.cmp_exception_row_visible(e public.cmp_exceptions)
returns boolean language sql stable security definer set search_path = public as $$
  select e.tenant_id = public.current_tenant_id() and public.cmp_is_member() and (
    public.cmp_level('obligations.view') = 'all'
    or (select auth.uid()) in (e.owner_id, e.created_by)
    or (e.obligation_id is not null and public.cmp_obligation_visible(e.obligation_id))
    or (e.permit_id is not null and public.cmp_permit_visible(e.permit_id))
    or (e.register_item_id is not null and public.cmp_register_visible(e.register_item_id))
    or (e.asm_answer_id is not null and exists (select 1 from public.cmp_asm_answers a where a.id = e.asm_answer_id and public.cmp_asm_response_visible(a.response_id)))
    or (public.cmp_level('obligations.view') = 'assigned' and e.department = any (public.cmp_my_departments()))
    or exists (select 1 from public.cmp_actions a where a.exception_id = e.id and a.owner_id = (select auth.uid())));
$$;

-- ===========================================================================
-- Daily cycle: correspondence replies, ethics reviews, acknowledgements, assessments.
-- ===========================================================================
create or replace function public.cmp_completion_cycle(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; days integer; v_ref text; who uuid;
begin
  -- Replies due to regulators.
  for r in select k.*, s.reminder_days from public.cmp_correspondence k join public.cmp_settings s on s.tenant_id = k.tenant_id
           where k.status = 'open' and k.response_required and k.response_due is not null and k.owner_id is not null loop
    days := r.response_due - p_today;
    if (days >= 0 and days = any (r.reminder_days)) or (days < 0 and (-days) % 7 = 1) then
      v_ref := 'cmp:cor:' || r.id || ':' || days;
      if not exists (select 1 from public.notifications where ref = v_ref and profile_id = r.owner_id) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
        values (r.tenant_id, r.owner_id, 'approval', case when days < 0 then 'OVERDUE reply: ' else 'Reply due: ' end || r.ref || ' to ' || left(r.authority, 80),
                case when r.restricted then 'Restricted correspondence.' else left(r.subject, 200) end, '/compliance/correspondence/' || r.id, 'compliance', v_ref, r.response_due);
        n := n + 1;
      end if;
    end if;
  end loop;
  -- Ethics: declarations waiting beyond the target go to the ethics leads; periodic reviews to the reviewer.
  for r in select d.*, s.ethics_review_days from public.cmp_ethics_declarations d join public.cmp_settings s on s.tenant_id = d.tenant_id
           where d.status in ('submitted','under_review') and (d.created_at at time zone 'Africa/Douala')::date + s.ethics_review_days <= p_today loop
    for who in
      select a.profile_id from public.cmp_access a join public.cmp_roles ro on ro.tenant_id = a.tenant_id and ro.key = a.role_key
      where a.tenant_id = r.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now()) and ro.permissions ->> 'ethics.review' = 'all' and a.profile_id <> r.declarant_id
    loop
      v_ref := 'cmp:eth:late:' || r.id || ':' || to_char(p_today, 'IYYY-IW');
      if not exists (select 1 from public.notifications where ref = v_ref and profile_id = who) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
        values (r.tenant_id, who, 'approval', 'Ethics declaration awaiting decision: ' || r.ref, 'Past the review target.', '/compliance/ethics/' || r.id, 'compliance', v_ref);
        n := n + 1;
      end if;
    end loop;
  end loop;
  for r in select * from public.cmp_ethics_declarations where status = 'mitigated' and review_date is not null and review_date <= p_today and reviewer_id is not null loop
    v_ref := 'cmp:eth:review:' || r.id || ':' || r.review_date;
    if not exists (select 1 from public.notifications where ref = v_ref and profile_id = r.reviewer_id) then
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
      values (r.tenant_id, r.reviewer_id, 'approval', 'Ethics mitigation review due: ' || r.ref, 'Record the periodic review.', '/compliance/ethics/' || r.id, 'compliance', v_ref, r.review_date);
      n := n + 1;
    end if;
  end loop;
  -- Acknowledgements still outstanding a week before and on the due date.
  for r in select a.id, a.tenant_id, a.profile_id, c.title, c.due_date from public.cmp_acknowledgements a join public.cmp_ack_campaigns c on c.id = a.campaign_id
           where c.status = 'open' and a.acknowledged_at is null and c.due_date is not null and c.due_date - p_today in (7, 0, -7) loop
    v_ref := 'cmp:ack:' || r.id || ':' || (r.due_date - p_today);
    if not exists (select 1 from public.notifications where ref = v_ref and profile_id = r.profile_id) then
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
      values (r.tenant_id, r.profile_id, 'general', 'Reminder — please acknowledge: ' || r.title, 'Due ' || to_char(r.due_date, 'DD Mon YYYY') || '.', '/account/declarations', 'compliance', v_ref, r.due_date);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.cmp_completion_cycle(date) from public, anon, authenticated;

-- ===========================================================================
-- RLS, audit, timestamps
-- ===========================================================================
do $$
declare t text;
begin
  foreach t in array array['cmp_ethics_declarations','cmp_ack_campaigns','cmp_acknowledgements','cmp_asm_templates','cmp_asm_questions','cmp_asm_campaigns','cmp_asm_responses','cmp_asm_answers','cmp_correspondence','cmp_report_snapshots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
    -- Ethics content never enters the general audit trail (only workflow events by reference).
    if t <> 'cmp_ethics_declarations' then
      execute format('drop trigger if exists zz_cmp_audit on public.%I', t);
      execute format('create trigger zz_cmp_audit after insert or update or delete on public.%I for each row execute function public.cmp_audit_row()', t);
    end if;
  end loop;
end $$;

create policy cmp_eth_select on public.cmp_ethics_declarations for select to authenticated using (public.cmp_ethics_row_visible(cmp_ethics_declarations));
create policy cmp_eth_insert on public.cmp_ethics_declarations for insert to authenticated with check (tenant_id = public.current_tenant_id() and declarant_id = (select auth.uid()));
create policy cmp_eth_update on public.cmp_ethics_declarations for update to authenticated using (declarant_id = (select auth.uid()) and status = 'submitted') with check (declarant_id = (select auth.uid()));

create policy cmp_ackc_select on public.cmp_ack_campaigns for select to authenticated
  using (tenant_id = public.current_tenant_id() and ((public.cmp_is_member() and public.cmp_level('ethics.manage') <> 'none')
         or exists (select 1 from public.cmp_acknowledgements a where a.campaign_id = cmp_ack_campaigns.id and a.profile_id = (select auth.uid()))));
create policy cmp_ackc_write on public.cmp_ack_campaigns for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('ethics.manage') <> 'none')
  with check (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('ethics.manage') <> 'none');
create policy cmp_ack_select on public.cmp_acknowledgements for select to authenticated
  using (tenant_id = public.current_tenant_id() and (profile_id = (select auth.uid()) or (public.cmp_is_member() and public.cmp_level('ethics.manage') <> 'none')));

create policy cmp_astt_select on public.cmp_asm_templates for select to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and (public.cmp_level('asm.view') <> 'none' or public.cmp_level('asm.manage') <> 'none' or public.cmp_level('asm.review') <> 'none' or public.cmp_level('asm.certify') <> 'none'));
create policy cmp_astt_write on public.cmp_asm_templates for all to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('asm.manage') <> 'none') with check (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('asm.manage') <> 'none');
create policy cmp_astq_select on public.cmp_asm_questions for select to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and (public.cmp_level('asm.view') <> 'none' or public.cmp_level('asm.manage') <> 'none' or public.cmp_level('asm.review') <> 'none' or public.cmp_level('asm.certify') <> 'none'));
create policy cmp_astq_write on public.cmp_asm_questions for all to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('asm.manage') <> 'none') with check (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('asm.manage') <> 'none');
create policy cmp_asc_select on public.cmp_asm_campaigns for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and (public.cmp_level('asm.manage') <> 'none' or public.cmp_level('asm.review') <> 'none' or public.cmp_level('asm.view') = 'all' or reviewer_id = (select auth.uid())
         or exists (select 1 from public.cmp_asm_responses r where r.campaign_id = cmp_asm_campaigns.id and public.cmp_asm_response_row_visible(r))));
create policy cmp_asc_write on public.cmp_asm_campaigns for all to authenticated using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('asm.manage') <> 'none') with check (tenant_id = public.current_tenant_id() and public.cmp_is_member() and public.cmp_level('asm.manage') <> 'none');
create policy cmp_asr_select on public.cmp_asm_responses for select to authenticated using (public.cmp_asm_response_row_visible(cmp_asm_responses));
create policy cmp_asr_update on public.cmp_asm_responses for update to authenticated using (public.cmp_asm_response_row_visible(cmp_asm_responses) and (public.cmp_level('asm.manage') <> 'none' or public.cmp_level('asm.certify') <> 'none')) with check (tenant_id = public.current_tenant_id());
create policy cmp_asa_select on public.cmp_asm_answers for select to authenticated using (public.cmp_asm_response_visible(response_id));
create policy cmp_asa_update on public.cmp_asm_answers for update to authenticated using (public.cmp_asm_respondent(response_id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_cor_select on public.cmp_correspondence for select to authenticated using (public.cmp_corr_row_visible(cmp_correspondence));
create policy cmp_cor_insert on public.cmp_correspondence for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.cmp_is_member()
              and (public.cmp_level('obligations.edit') = 'all' or public.cmp_level('sources.manage') = 'all'
                   or (public.cmp_level('obligations.edit') = 'assigned' and department = any (public.cmp_my_departments()))));
create policy cmp_cor_update on public.cmp_correspondence for update to authenticated using (public.cmp_corr_editable(id)) with check (tenant_id = public.current_tenant_id());

create policy cmp_rps_select on public.cmp_report_snapshots for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.cmp_is_member() and (public.cmp_level('reports.view') = 'all' or created_by = (select auth.uid())));

-- Files stay immutable except the records fields (hold, disposal), changed only
-- through cmp_file_hold / cmp_file_dispose; rows are never deleted.
create or replace function public.cmp_files_locked() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'MyCompliance history cannot be changed or deleted.'; end if;
  if coalesce(current_setting('cmp.transition', true), '') = 'on'
     and (new.id, new.tenant_id, new.container, new.container_id, new.kind, new.storage_path, new.original_filename, new.mime_type, new.size_bytes, new.sha256, new.link_url, new.reference, new.uploaded_by, new.uploaded_at, new.retention_until)
         is not distinct from (old.id, old.tenant_id, old.container, old.container_id, old.kind, old.storage_path, old.original_filename, old.mime_type, old.size_bytes, old.sha256, old.link_url, old.reference, old.uploaded_by, old.uploaded_at, old.retention_until) then
    return new;
  end if;
  raise exception 'MyCompliance history cannot be changed or deleted.';
end $$;
drop trigger if exists cmp_files_lock on public.cmp_files;
create trigger cmp_files_lock before update or delete on public.cmp_files for each row execute function public.cmp_files_locked();
