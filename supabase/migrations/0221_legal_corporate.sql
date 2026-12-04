-- MyLegal Release 2 — corporate secretariat and controlled legal reference
-- library (§10 ADV-05), and file attachments on legal requests (ADV-01).
--
-- Files that do not belong to a matter (request attachments, board papers,
-- library texts) live in the same private bucket and follow the same rules as
-- case documents: uploaded through a one-time URL after the access check,
-- hashed on the server, append-only versions, downloads logged.
--
-- Board and sensitive corporate records have their own restriction:
-- corporate.view gives the secretariat register, and records flagged
-- "board-restricted" additionally need corporate.restricted.

update public.legal_roles r set permissions = r.permissions || x.p
from (values
  ('owner',          '{"corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all"}'::jsonb),
  ('legal_manager',  '{"corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all"}'::jsonb),
  ('legal_officer',  '{"corporate.view":"all","library.view":"all"}'::jsonb),
  ('executive',      '{"corporate.view":"all","library.view":"all"}'::jsonb),
  ('internal_audit', '{"corporate.view":"all","library.view":"all"}'::jsonb)
) as x(k, p)
where r.key = x.k;

alter table public.legal_settings add column if not exists corporate_reminder_days integer[] not null default array[30,7,1];

-- ---------------------------------------------------------------------------
-- Corporate secretariat
-- ---------------------------------------------------------------------------
create table if not exists public.legal_entities (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  name            text not null check (length(trim(name)) between 2 and 200),
  registration_no text,
  jurisdiction    text,
  incorporated_on date,
  registered_office text,
  share_capital   text,
  notes           text,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists legal_entities_name on public.legal_entities (tenant_id, lower(trim(name)));

create table if not exists public.legal_corporate_records (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  ref          text not null,
  entity_id    uuid not null references public.legal_entities(id),
  kind         text not null check (kind in ('board_meeting','general_meeting','resolution','statutory_filing','register_update','statutes','other')),
  title        text not null check (length(trim(title)) between 3 and 300),
  record_date  date,
  status       text not null default 'draft' check (status in ('draft','approved','filed','cancelled')),
  restricted   boolean not null default false,
  summary      text,
  filing_due   date,
  filed_on     date,
  filing_ref   text,
  created_by   uuid references public.profiles(id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, ref),
  check (status <> 'filed' or filed_on is not null)
);
create index if not exists legal_corporate_records_entity on public.legal_corporate_records (entity_id, record_date desc);

-- ---------------------------------------------------------------------------
-- Controlled reference library: a new version supersedes, never overwrites
-- ---------------------------------------------------------------------------
create table if not exists public.legal_library_items (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  ref            text not null,
  kind           text not null check (kind in ('law','regulation','template','policy','guidance','precedent','other')),
  title          text not null check (length(trim(title)) between 3 and 300),
  jurisdiction   text,
  source_ref     text,
  version_label  text not null default 'v1',
  effective_date date,
  status         text not null default 'current' check (status in ('current','superseded','withdrawn')),
  supersedes_id  uuid references public.legal_library_items(id),
  summary        text,
  tags           text[] not null default array[]::text[],
  approved_by    uuid references public.profiles(id),
  created_by     uuid references public.profiles(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (tenant_id, ref)
);

-- ---------------------------------------------------------------------------
-- Files outside matters (requests, corporate records, library items)
-- ---------------------------------------------------------------------------
create table if not exists public.legal_files (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  container         text not null check (container in ('advice','corporate','library')),
  container_id      uuid not null,
  storage_path      text not null unique,
  original_filename text not null,
  mime_type         text not null,
  size_bytes        bigint not null check (size_bytes > 0),
  sha256            text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- advice only: shown to the requester (their own uploads, or released by Legal)
  shared            boolean not null default true,
  note              text,
  uploaded_by       uuid not null references public.profiles(id) default auth.uid(),
  uploaded_at       timestamptz not null default now()
);
create index if not exists legal_files_container on public.legal_files (container, container_id, uploaded_at desc);

create table if not exists public.legal_file_events (
  id        bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  file_id   uuid not null references public.legal_files(id) on delete cascade,
  event     text not null check (event in ('upload','download','preview','integrity_ok','integrity_failed')),
  detail    text,
  actor_id  uuid references public.profiles(id),
  at        timestamptz not null default now()
);

-- Who may see / add to each container.
create or replace function public.legal_corporate_visible(p_record uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.legal_corporate_records r
    where r.id = p_record and r.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and public.legal_level('corporate.view') <> 'none'
      and (not r.restricted or public.legal_level('corporate.restricted') <> 'none'));
$$;

create or replace function public.legal_file_visible(f public.legal_files)
returns boolean language sql stable security definer set search_path = public as $$
  select f.tenant_id = public.current_tenant_id() and public.legal_is_member() and case f.container
    when 'advice' then public.legal_advice_handler(f.container_id)
                       or (f.shared and public.legal_advice_visible(f.container_id))
    when 'corporate' then public.legal_corporate_visible(f.container_id)
    when 'library' then public.legal_level('library.view') <> 'none'
    else false end;
$$;

create or replace function public.legal_file_can_add(p_container text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.legal_is_member() and case p_container
    when 'advice' then public.legal_advice_visible(p_id)
    when 'corporate' then public.legal_level('corporate.manage') <> 'none' and public.legal_corporate_visible(p_id)
    when 'library' then public.legal_level('library.manage') <> 'none'
    else false end;
$$;

-- Record an uploaded file (called by the server after hashing the stored bytes).
create or replace function public.legal_add_file(p_container text, p_id uuid, p_path text, p_filename text, p_mime text, p_size bigint, p_sha256 text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := public.current_tenant_id(); fid uuid; handler boolean;
begin
  if not public.legal_file_can_add(p_container, p_id) then raise exception 'Not allowed.'; end if;
  if p_path not like t || '/' || p_container || '/' || p_id || '/%' then raise exception 'Unexpected storage location.'; end if;
  handler := p_container = 'advice' and public.legal_advice_handler(p_id);
  insert into public.legal_files (tenant_id, container, container_id, storage_path, original_filename, mime_type, size_bytes, sha256, shared, note, uploaded_by)
  values (t, p_container, p_id, p_path, left(p_filename, 300), left(p_mime, 120), p_size, lower(p_sha256),
          -- Legal's own files on a request stay internal until shared; the requester's are always visible to both.
          not handler, nullif(trim(coalesce(p_note, '')), ''), (select auth.uid()))
  returning id into fid;
  insert into public.legal_file_events (tenant_id, file_id, event, detail, actor_id) values (t, fid, 'upload', p_filename || ' · sha256 ' || lower(p_sha256), (select auth.uid()));
  return fid;
end $$;

create or replace function public.legal_file_event(p_file uuid, p_event text, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
declare f public.legal_files;
begin
  select * into f from public.legal_files where id = p_file;
  if f.id is null or not public.legal_file_visible(f) then raise exception 'Not allowed.'; end if;
  if p_event not in ('download','preview','integrity_ok','integrity_failed') then raise exception 'Unknown event.'; end if;
  insert into public.legal_file_events (tenant_id, file_id, event, detail, actor_id) values (f.tenant_id, p_file, p_event, left(p_detail, 1000), (select auth.uid()));
end $$;

-- Legal shares one of its files on a request with the requester (never un-shares: they may have read it).
create or replace function public.legal_share_file(p_file uuid)
returns void language plpgsql security definer set search_path = public as $$
declare f public.legal_files;
begin
  select * into f from public.legal_files where id = p_file;
  if f.id is null or f.container <> 'advice' or not public.legal_advice_handler(f.container_id) then raise exception 'Not allowed.'; end if;
  update public.legal_files set shared = true where id = p_file;
end $$;

create or replace function public.legal_container_ref() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, case tg_table_name when 'legal_corporate_records' then 'CORP' else 'LIB' end);
    if tg_table_name = 'legal_library_items' then
      new.status := 'current';
      if new.supersedes_id is not null then
        update public.legal_library_items set status = 'superseded' where id = new.supersedes_id and tenant_id = new.tenant_id;
      end if;
    end if;
    return new;
  end if;
  if new.ref <> old.ref then raise exception 'Not allowed.'; end if;
  return new;
end $$;
drop trigger if exists legal_corporate_ref on public.legal_corporate_records;
create trigger legal_corporate_ref before insert or update on public.legal_corporate_records for each row execute function public.legal_container_ref();
drop trigger if exists legal_library_ref on public.legal_library_items;
create trigger legal_library_ref before insert or update on public.legal_library_items for each row execute function public.legal_container_ref();

create or replace function public.legal_files_locked() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'legal_files' and tg_op = 'UPDATE' and new.shared and not old.shared
     and (new.storage_path, new.sha256, new.size_bytes, new.container_id) = (old.storage_path, old.sha256, old.size_bytes, old.container_id) then
    return new;
  end if;
  raise exception 'Files and their history cannot be changed or deleted.';
end $$;
drop trigger if exists legal_files_lock on public.legal_files;
create trigger legal_files_lock before update or delete on public.legal_files for each row execute function public.legal_files_locked();
drop trigger if exists legal_file_events_lock on public.legal_file_events;
create trigger legal_file_events_lock before update or delete on public.legal_file_events for each row execute function public.legal_files_locked();

do $$
declare t text;
begin
  foreach t in array array['legal_entities','legal_corporate_records','legal_library_items','legal_files','legal_file_events'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array array['legal_entities','legal_corporate_records','legal_library_items','legal_files'] loop
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
  foreach t in array array['legal_entities','legal_corporate_records','legal_library_items'] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;

create policy legal_entities_select on public.legal_entities for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member() and public.legal_level('corporate.view') <> 'none');
create policy legal_entities_write on public.legal_entities for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('corporate.manage') <> 'none')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('corporate.manage') <> 'none');

create policy legal_corporate_select on public.legal_corporate_records for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member() and public.legal_level('corporate.view') <> 'none'
         and (not restricted or public.legal_level('corporate.restricted') <> 'none'));
create policy legal_corporate_insert on public.legal_corporate_records for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_level('corporate.manage') <> 'none'
              and (not restricted or public.legal_level('corporate.restricted') <> 'none'));
create policy legal_corporate_update on public.legal_corporate_records for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('corporate.manage') <> 'none'
         and (not restricted or public.legal_level('corporate.restricted') <> 'none'))
  with check (tenant_id = public.current_tenant_id() and (not restricted or public.legal_level('corporate.restricted') <> 'none'));

create policy legal_library_select on public.legal_library_items for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_is_member() and public.legal_level('library.view') <> 'none');
create policy legal_library_write on public.legal_library_items for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('library.manage') <> 'none')
  with check (tenant_id = public.current_tenant_id() and public.legal_level('library.manage') <> 'none');

create policy legal_files_select on public.legal_files for select to authenticated using (public.legal_file_visible(legal_files));
create policy legal_file_events_select on public.legal_file_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and exists (select 1 from public.legal_files f where f.id = file_id));

-- Statutory filings due: reminders N days before, weekly once overdue, to corporate managers.
create or replace function public.legal_send_corporate_reminders(p_today date default current_date)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer := 0; r record; who uuid; v_ref text; days int; wk text := to_char(p_today, 'IYYY-IW');
begin
  for r in
    select c.*, s.corporate_reminder_days from public.legal_corporate_records c join public.legal_settings s on s.tenant_id = c.tenant_id
    where c.filing_due is not null and c.status not in ('filed','cancelled')
  loop
    days := r.filing_due - p_today;
    if (days >= 0 and days = any (r.corporate_reminder_days)) or days < 0 then
      for who in
        select distinct a.profile_id from public.legal_access a join public.legal_roles x on x.tenant_id = a.tenant_id and x.key = a.role_key
        where a.tenant_id = r.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
          and x.permissions ->> 'corporate.manage' = 'all'
      loop
        v_ref := 'legal:corp:' || r.id || ':' || case when days < 0 then 'x' || wk else days::text end;
        if not exists (select 1 from public.notifications where notifications.ref = v_ref and profile_id = who) then
          insert into public.notifications (tenant_id, profile_id, category, title, body, url, module, ref, due_at)
          values (r.tenant_id, who, 'approval',
                  case when days < 0 then 'OVERDUE corporate filing ' || r.ref else 'Corporate filing ' || r.ref || ' due in ' || days || ' day' || case when days = 1 then '' else 's' end end,
                  'Record the filing in MyLegal once done.', '/legal/corporate', 'legal', v_ref, r.filing_due);
          n := n + 1;
        end if;
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.legal_send_corporate_reminders(date) from public, anon, authenticated;

-- New organisations: role catalogue including the secretariat and library.
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all","reports.view":"all","finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all","corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all"}', true),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","reports.view":"all","finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all","corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all"}', true),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned","reports.view":"assigned","finance.view":"assigned","advice.request":"assigned","advice.handle":"assigned","corporate.view":"all","library.view":"all"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned","finance.view":"assigned","settlement.approve":"assigned","reports.view":"all","advice.request":"assigned","corporate.view":"all","library.view":"all"}', true),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.',
    '{"matters.view":"assigned","finance.view":"all","finance.approve":"all","advice.request":"assigned"}', true),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all","finance.view":"all","reports.view":"all","corporate.view":"all","library.view":"all"}', true),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned","advice.request":"assigned"}', true),
   (p_tenant, 'requester', 'Requester (business)', 'Submits legal requests and sees their own requests and approved answers only.',
    '{"advice.request":"assigned"}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;
