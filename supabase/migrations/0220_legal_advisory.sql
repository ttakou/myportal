-- MyLegal Release 2 — legal advisory requests (§10 ADV-01..03) and powers of
-- attorney (ADV-04).
--
-- Requesters are people on the MyLegal list with the "Requester" role (the
-- module stays closed to everyone else). A requester sees only their own
-- requests, the questions Legal asks them, and the APPROVED opinion — never
-- internal notes, drafts or Legal-only files (ADV-02). An opinion is released
-- only after someone other than its author approves it. Service-level targets
-- by urgency are set by Legal in the settings (they are not legal deadlines).

update public.legal_roles r set permissions = r.permissions || x.p
from (values
  ('owner',         '{"advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all"}'::jsonb),
  ('legal_manager', '{"advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all"}'::jsonb),
  ('legal_officer', '{"advice.request":"assigned","advice.handle":"assigned"}'::jsonb),
  ('executive',     '{"advice.request":"assigned"}'::jsonb),
  ('finance',       '{"advice.request":"assigned"}'::jsonb),
  ('contributor',   '{"advice.request":"assigned"}'::jsonb)
) as x(k, p)
where r.key = x.k;

insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system)
select tenant_id, 'requester', 'Requester (business)', 'Submits legal requests and sees their own requests and approved answers only.', '{"advice.request":"assigned"}', true
from public.legal_settings
on conflict (tenant_id, key) do nothing;

alter table public.legal_settings add column if not exists advice_sla_days jsonb not null default '{"urgent":2,"high":5,"normal":10,"low":20}'::jsonb;
alter table public.legal_settings add column if not exists poa_reminder_days integer[] not null default array[60,30,7];

create table if not exists public.legal_advice_requests (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  ref              text not null,
  title            text not null check (length(trim(title)) between 3 and 300),
  category         text not null check (category in ('contract_review','legal_opinion','compliance','corporate','employment','dispute','regulatory','other')),
  department       text,
  urgency          text not null default 'normal' check (urgency in ('low','normal','high','urgent')),
  requested_outcome text not null check (length(trim(requested_outcome)) > 0),
  details          text,
  contract_ref     text,
  contract_version text,
  confidentiality  text not null default 'confidential' check (confidentiality in ('internal','confidential','restricted')),
  status           text not null default 'submitted' check (status in ('submitted','in_progress','clarification','pending_approval','delivered','closed','withdrawn')),
  requester_id     uuid not null references public.profiles(id) default auth.uid(),
  assignee_id      uuid references public.profiles(id),
  acknowledged_at  timestamptz,
  target_date      date,
  delivered_at     timestamptz,
  closed_at        timestamptz,
  satisfaction     smallint check (satisfaction between 1 and 5),
  feedback         text,
  matter_id        uuid references public.legal_matters(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, ref)
);
create index if not exists legal_advice_requester on public.legal_advice_requests (requester_id, created_at desc);
create index if not exists legal_advice_assignee on public.legal_advice_requests (assignee_id, status);

-- Conversation: questions to the requester and their answers (visible), internal notes (Legal only).
create table if not exists public.legal_advice_messages (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  request_id  uuid not null references public.legal_advice_requests(id) on delete cascade,
  kind        text not null check (kind in ('question','reply','note')),
  body        text not null check (length(trim(body)) > 0),
  author_id   uuid not null references public.profiles(id) default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists legal_advice_messages_req on public.legal_advice_messages (request_id, created_at);

-- Opinions: drafts are Legal-only; an approved opinion is released to the requester and is final.
create table if not exists public.legal_advice_opinions (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  request_id   uuid not null references public.legal_advice_requests(id) on delete cascade,
  version      integer not null default 1,
  body         text not null check (length(trim(body)) > 0),
  status       text not null default 'draft' check (status in ('draft','approved')),
  prepared_by  uuid not null references public.profiles(id) default auth.uid(),
  approved_by  uuid references public.profiles(id),
  approved_at  timestamptz,
  created_at   timestamptz not null default now(),
  check (approved_by is null or approved_by <> prepared_by),
  check (status = 'draft' or approved_by is not null)
);

-- ADV-04: powers of attorney and mandates.
create table if not exists public.legal_powers (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  ref          text not null,
  holder_name  text not null check (length(trim(holder_name)) > 1),
  holder_id    uuid references public.profiles(id),
  grantor      text not null check (length(trim(grantor)) > 1),
  scope        text not null check (length(trim(scope)) > 0),
  limits       text,
  issued_on    date not null,
  expires_on   date,
  status       text not null default 'active' check (status in ('active','revoked')),
  revoked_on   date,
  revoke_reason text,
  document_ref text,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, ref),
  check (expires_on is null or expires_on >= issued_on),
  check (status = 'active' or (revoked_on is not null and length(trim(coalesce(revoke_reason, ''))) > 0))
);

-- ---------------------------------------------------------------------------
-- Who may see / handle a request
-- ---------------------------------------------------------------------------
create or replace function public.legal_advice_handler(p_request uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_advice_requests r
    where r.id = p_request and r.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and ((public.legal_level('advice.handle') = 'all' and (r.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all'))
           or (public.legal_level('advice.handle') = 'assigned' and r.assignee_id = (select auth.uid()))));
$$;

create or replace function public.legal_advice_visible(p_request uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.legal_advice_handler(p_request) or exists (
    select 1 from public.legal_advice_requests r
    where r.id = p_request and r.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and r.requester_id = (select auth.uid()) and public.legal_level('advice.request') <> 'none');
$$;

create or replace function public.legal_advice_row_visible(r public.legal_advice_requests)
returns boolean language sql stable security definer set search_path = public as $$
  select r.tenant_id = public.current_tenant_id() and public.legal_is_member() and (
    (r.requester_id = (select auth.uid()) and public.legal_level('advice.request') <> 'none')
    or (public.legal_level('advice.handle') = 'all' and (r.confidentiality <> 'restricted' or public.legal_level('matters.restricted') = 'all'))
    or (public.legal_level('advice.handle') = 'assigned' and r.assignee_id = (select auth.uid())));
$$;

-- Guard: the requester may only withdraw, rate and close; Legal moves the workflow.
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
    select advice_sla_days into sla from public.legal_settings where tenant_id = new.tenant_id;
    new.target_date := (now() at time zone 'Africa/Douala')::date + coalesce((sla ->> new.urgency)::int, 10);
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'Requests are kept; withdraw instead.'; end if;
  if coalesce(current_setting('legal.advice', true), '') = 'on' then return new; end if;
  handler := public.legal_advice_handler(old.id);
  if not handler then
    -- Requester: withdraw before delivery, or close with a rating after delivery; nothing else.
    if (new.title, new.category, new.department, new.urgency, new.requested_outcome, new.details, new.contract_ref, new.contract_version,
        new.confidentiality, new.assignee_id, new.acknowledged_at, new.target_date, new.delivered_at, new.matter_id, new.requester_id)
       is distinct from (old.title, old.category, old.department, old.urgency, old.requested_outcome, old.details, old.contract_ref, old.contract_version,
        old.confidentiality, old.assignee_id, old.acknowledged_at, old.target_date, old.delivered_at, old.matter_id, old.requester_id) then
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
  -- Legal: delivery happens only through opinion approval.
  if new.status = 'delivered' and old.status <> 'delivered' then raise exception 'An answer is delivered by approving the opinion.'; end if;
  if new.requester_id <> old.requester_id or new.ref <> old.ref then raise exception 'Not allowed.'; end if;
  if new.assignee_id is not null and old.acknowledged_at is null then new.acknowledged_at := now(); end if;
  if new.status = 'closed' and old.status <> 'closed' then new.closed_at := now(); end if;
  return new;
end $$;
drop trigger if exists legal_advice_guard on public.legal_advice_requests;
create trigger legal_advice_guard before insert or update or delete on public.legal_advice_requests for each row execute function public.legal_advice_guard();

create or replace function public.legal_powers_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.ref := public.legal_next_ref(new.tenant_id, 'POA'); return new; end if;
  if tg_op = 'DELETE' then raise exception 'Powers of attorney are kept; revoke instead.'; end if;
  if old.status = 'revoked' then raise exception 'A revoked power is kept as a record.'; end if;
  return new;
end $$;
drop trigger if exists legal_powers_guard on public.legal_powers;
create trigger legal_powers_guard before insert or update or delete on public.legal_powers for each row execute function public.legal_powers_guard();

create or replace function public.legal_opinions_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.approved_by := null; new.approved_at := null; new.prepared_by := coalesce((select auth.uid()), new.prepared_by);
    new.version := coalesce((select max(version) + 1 from public.legal_advice_opinions where request_id = new.request_id), 1);
    return new;
  end if;
  if old.status = 'approved' then raise exception 'A released opinion is final; prepare a new version.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if coalesce(current_setting('legal.advice', true), '') <> 'on' and (new.status, new.approved_by) is distinct from (old.status, old.approved_by) then
    raise exception 'An opinion is released by its approval step.';
  end if;
  return new;
end $$;
drop trigger if exists legal_opinions_guard on public.legal_advice_opinions;
create trigger legal_opinions_guard before insert or update or delete on public.legal_advice_opinions for each row execute function public.legal_opinions_guard();

drop trigger if exists legal_advice_messages_lock on public.legal_advice_messages;
create trigger legal_advice_messages_lock before update or delete on public.legal_advice_messages for each row execute function public.legal_history_locked();

-- Release (ADV-02): approved by someone other than the author, with advice.approve; the request becomes "delivered".
create or replace function public.legal_release_opinion(p_opinion uuid)
returns void language plpgsql security definer set search_path = public as $$
declare o record; me uuid := (select auth.uid());
begin
  select * into o from public.legal_advice_opinions where id = p_opinion for update;
  if o.id is null or not public.legal_advice_handler(o.request_id) or public.legal_level('advice.approve') = 'none' then
    raise exception 'Releasing an opinion needs Legal approval authority.';
  end if;
  if o.prepared_by = me then raise exception 'You wrote this opinion; another authorised reviewer must approve it.'; end if;
  if o.status <> 'draft' then raise exception 'Already released.'; end if;
  perform set_config('legal.advice', 'on', true);
  update public.legal_advice_opinions set status = 'approved', approved_by = me, approved_at = now() where id = p_opinion;
  update public.legal_advice_requests set status = 'delivered', delivered_at = now() where id = o.request_id;
  perform set_config('legal.advice', 'off', true);
end $$;

-- Notices: new request → Legal handlers; question / delivery → requester; reply → assignee. References only.
create or replace function public.legal_advice_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare r record; who uuid;
begin
  if tg_table_name = 'legal_advice_requests' then
    if tg_op = 'INSERT' then
      for who in
        select distinct a.profile_id from public.legal_access a join public.legal_roles x on x.tenant_id = a.tenant_id and x.key = a.role_key
        where a.tenant_id = new.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
          and x.permissions ->> 'advice.handle' = 'all' and a.profile_id <> new.requester_id
      loop
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
        values (new.tenant_id, who, 'approval', 'New legal request ' || new.ref, 'Urgency: ' || new.urgency || '. To acknowledge and assign.', '/legal/advice/' || new.id, 'legal', 'legal:adv:new:' || new.id);
      end loop;
    elsif new.status = 'delivered' and old.status <> 'delivered' then
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
      values (new.tenant_id, new.requester_id, 'general', 'Legal answer ready: ' || new.ref, 'The approved answer to your request is available.', '/legal/advice/' || new.id, 'legal', 'legal:adv:done:' || new.id);
    elsif new.assignee_id is distinct from old.assignee_id and new.assignee_id is not null then
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
      values (new.tenant_id, new.assignee_id, 'approval', 'Legal request assigned to you: ' || new.ref, 'Target date ' || coalesce(new.target_date::text, '—') || '.', '/legal/advice/' || new.id, 'legal', 'legal:adv:assign:' || new.id || ':' || new.assignee_id);
    end if;
  else
    select * into r from public.legal_advice_requests where id = new.request_id;
    if new.kind = 'question' then
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
      values (r.tenant_id, r.requester_id, 'approval', 'Legal needs information: ' || r.ref, 'Please answer the question on your request.', '/legal/advice/' || r.id, 'legal', 'legal:adv:q:' || new.id);
    elsif new.kind = 'reply' and r.assignee_id is not null and r.assignee_id <> new.author_id then
      insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
      values (r.tenant_id, r.assignee_id, 'general', 'Requester replied: ' || r.ref, 'New reply on the request.', '/legal/advice/' || r.id, 'legal', 'legal:adv:r:' || new.id);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists legal_advice_notify on public.legal_advice_requests;
create trigger legal_advice_notify after insert or update on public.legal_advice_requests for each row execute function public.legal_advice_notify();
drop trigger if exists legal_advice_msg_notify on public.legal_advice_messages;
create trigger legal_advice_msg_notify after insert on public.legal_advice_messages for each row execute function public.legal_advice_notify();

do $$
declare t text;
begin
  foreach t in array array['legal_advice_requests','legal_advice_messages','legal_advice_opinions','legal_powers'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
  foreach t in array array['legal_advice_requests','legal_powers'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

create policy legal_advice_select on public.legal_advice_requests for select to authenticated
  using (public.legal_advice_row_visible(legal_advice_requests));
create policy legal_advice_insert on public.legal_advice_requests for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_is_member() and public.legal_level('advice.request') <> 'none');
create policy legal_advice_update on public.legal_advice_requests for update to authenticated
  using (public.legal_advice_row_visible(legal_advice_requests))
  with check (tenant_id = public.current_tenant_id());

create policy legal_advice_messages_select on public.legal_advice_messages for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_advice_visible(request_id)
         and (kind <> 'note' or public.legal_advice_handler(request_id)));
create policy legal_advice_messages_insert on public.legal_advice_messages for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and author_id = (select auth.uid())
              and ((kind in ('question','note') and public.legal_advice_handler(request_id))
                   or (kind = 'reply' and public.legal_advice_visible(request_id))));

create policy legal_opinions_select on public.legal_advice_opinions for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (public.legal_advice_handler(request_id) or (status = 'approved' and public.legal_advice_visible(request_id))));
create policy legal_opinions_write on public.legal_advice_opinions for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_advice_handler(request_id))
  with check (tenant_id = public.current_tenant_id() and public.legal_advice_handler(request_id));

create policy legal_powers_select on public.legal_powers for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member()
         and (public.legal_level('poa.manage') <> 'none' or public.legal_level('matters.edit') <> 'none' or holder_id = (select auth.uid())));
create policy legal_powers_write on public.legal_powers for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('poa.manage') <> 'none')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('poa.manage') <> 'none');

-- Daily: requests past their service target (to the assignee, or the Legal handlers if unassigned),
-- powers of attorney approaching expiry (60/30/7 days by default) and expired ones (weekly).
create or replace function public.legal_send_advice_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; who uuid; v_ref text; wk text := to_char(p_today, 'IYYY-IW'); days int;
begin
  for r in select * from public.legal_advice_requests where status in ('submitted','in_progress','clarification','pending_approval') and target_date < p_today loop
    for who in
      select r.assignee_id where r.assignee_id is not null
      union
      select a.profile_id from public.legal_access a join public.legal_roles x on x.tenant_id = a.tenant_id and x.key = a.role_key
      where r.assignee_id is null and a.tenant_id = r.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
        and x.permissions ->> 'advice.handle' = 'all'
    loop
      v_ref := 'legal:adv:late:' || r.id || ':' || wk;
      if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
        insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
        values (r.tenant_id, who, 'approval', 'Legal request past its target: ' || r.ref, 'Target was ' || r.target_date || '.', '/legal/advice/' || r.id, 'legal', v_ref);
        n := n + 1;
      end if;
    end loop;
  end loop;

  for r in select p.*, s.poa_reminder_days from public.legal_powers p join public.legal_settings s on s.tenant_id = p.tenant_id where p.status = 'active' and p.expires_on is not null loop
    days := r.expires_on - p_today;
    if (days >= 0 and days = any (r.poa_reminder_days)) or days < 0 then
      for who in
        select distinct w from (
          select r.holder_id as w
          union
          select a.profile_id from public.legal_access a join public.legal_roles x on x.tenant_id = a.tenant_id and x.key = a.role_key
          where a.tenant_id = r.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now()) and x.permissions ->> 'poa.manage' = 'all'
        ) s where w is not null
      loop
        v_ref := 'legal:poa:' || r.id || ':' || case when days < 0 then 'x' || wk else days::text end;
        if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref)
          values (r.tenant_id, who, 'approval',
                  case when days < 0 then 'EXPIRED power of attorney ' || r.ref else 'Power of attorney ' || r.ref || ' expires in ' || days || ' days' end,
                  'Renew or record its end.', '/legal/powers', 'legal', v_ref);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.legal_send_advice_reminders(date) from public, anon, authenticated;

-- New organisations: role catalogue including advisory and powers of attorney.
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all","reports.view":"all","finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all"}', true),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","reports.view":"all","finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all"}', true),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned","reports.view":"assigned","finance.view":"assigned","advice.request":"assigned","advice.handle":"assigned"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned","finance.view":"assigned","settlement.approve":"assigned","reports.view":"all","advice.request":"assigned"}', true),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.',
    '{"matters.view":"assigned","finance.view":"all","finance.approve":"all","advice.request":"assigned"}', true),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all","finance.view":"all","reports.view":"all"}', true),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned","advice.request":"assigned"}', true),
   (p_tenant, 'requester', 'Requester (business)', 'Submits legal requests and sees their own requests and approved answers only.',
    '{"advice.request":"assigned"}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;

-- A requester's reply puts a request waiting for information back "in progress".
create or replace function public.legal_advice_reply_resume() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'reply' then
    perform set_config('legal.advice', 'on', true);
    update public.legal_advice_requests set status = 'in_progress' where id = new.request_id and status = 'clarification';
    perform set_config('legal.advice', 'off', true);
  end if;
  return new;
end $$;
drop trigger if exists legal_advice_reply_resume on public.legal_advice_messages;
create trigger legal_advice_reply_resume after insert on public.legal_advice_messages for each row execute function public.legal_advice_reply_resume();
