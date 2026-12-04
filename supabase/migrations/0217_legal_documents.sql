-- MyLegal stage 3 — documents, evidence & legal hold (specification §06, DOC-01..05).
--
-- Files live in a PRIVATE storage bucket with no access policy at all: nobody
-- can list, read or write it directly. The app uploads through a one-time
-- signed URL issued only after the matter check, then re-reads the stored
-- bytes on the server to compute the SHA-256 and check the file type before
-- the version is recorded. Downloads go through a route that checks access,
-- logs the event in the chain of custody and hands out a 60-second link.
--
-- A new version never replaces the previous one (DOC-02): versions are
-- append-only with their hash. Privileged documents are visible only to those
-- who may work on the matter (DOC-03). A legal hold (DOC-04) — on a whole
-- matter or on chosen documents — records scope, custodian, reason, approval
-- and release, and blocks disposal of held documents. Every upload, download,
-- integrity check, hold and disposal is a custody event (DOC-05).

insert into storage.buckets (id, name, public, file_size_limit)
values ('legal-docs', 'legal-docs', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

create table if not exists public.legal_documents (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  ref             text not null,
  matter_id       uuid not null references public.legal_matters(id) on delete cascade,
  proceeding_id   uuid references public.legal_proceedings(id),
  title           text not null check (length(trim(title)) between 2 and 300),
  category        text not null check (category in ('summons','pleading','opinion','correspondence','evidence','judgment','engagement_letter','contract','court_order','other')),
  classification  text not null default 'confidential' check (classification in ('internal','confidential','privileged')),
  author          text,
  source          text,
  received_date   date,
  retention_class text not null default 'standard',
  current_version integer not null default 0,
  disposed_at     timestamptz,
  disposed_by     uuid references public.profiles(id),
  disposal_reason text,
  created_by      uuid not null references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, ref),
  check (disposed_at is null or length(trim(coalesce(disposal_reason, ''))) > 0)
);
create index if not exists legal_documents_matter on public.legal_documents (matter_id, created_at desc);

create table if not exists public.legal_document_versions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  document_id       uuid not null references public.legal_documents(id) on delete cascade,
  version           integer not null check (version >= 1),
  storage_path      text not null unique,
  original_filename text not null,
  mime_type         text not null,
  size_bytes        bigint not null check (size_bytes > 0),
  sha256            text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  scan_status       text not null default 'basic_checks_passed' check (scan_status in ('basic_checks_passed','not_scanned')),
  note              text,
  uploaded_by       uuid not null references public.profiles(id) default auth.uid(),
  uploaded_at       timestamptz not null default now(),
  unique (document_id, version)
);

create table if not exists public.legal_holds (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  ref            text not null,
  matter_id      uuid not null references public.legal_matters(id) on delete cascade,
  -- null = every document of the matter, now and future; otherwise these documents only
  document_ids   uuid[],
  reason         text not null check (length(trim(reason)) > 0),
  custodian      text not null check (length(trim(custodian)) > 0),
  status         text not null default 'active' check (status in ('active','released')),
  approved_by    uuid not null references public.profiles(id),
  approved_at    timestamptz not null default now(),
  released_by    uuid references public.profiles(id),
  released_at    timestamptz,
  release_reason text,
  created_by     uuid not null references public.profiles(id) default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (tenant_id, ref),
  check (status = 'active' or (released_by is not null and length(trim(coalesce(release_reason, ''))) > 0))
);
create index if not exists legal_holds_matter on public.legal_holds (matter_id, status);

create table if not exists public.legal_custody_events (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  document_id uuid not null references public.legal_documents(id) on delete cascade,
  version_id  uuid references public.legal_document_versions(id) on delete cascade,
  event       text not null check (event in ('upload','download','preview','export','integrity_ok','integrity_failed','hold_on','hold_off','disposed')),
  detail      text,
  actor_id    uuid references public.profiles(id),
  at          timestamptz not null default now()
);
create index if not exists legal_custody_document on public.legal_custody_events (document_id, at desc);

-- Is a document under an active hold?
create or replace function public.legal_document_held(p_document uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_holds h join public.legal_documents d on d.matter_id = h.matter_id
    where d.id = p_document and h.status = 'active' and (h.document_ids is null or p_document = any (h.document_ids)));
$$;

-- May the signed-in user see this document (matter access + privilege)?
create or replace function public.legal_document_visible(p_document uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_documents d
    where d.id = p_document and public.legal_matter_visible(d.matter_id)
      and (d.classification <> 'privileged' or public.legal_matter_editable(d.matter_id)));
$$;

create or replace function public.legal_documents_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'DOC');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.current_version := 0;
    new.disposed_at := null; new.disposed_by := null; new.disposal_reason := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Documents are never deleted; a disposal is recorded instead.';
  end if;
  if new.ref <> old.ref or new.matter_id <> old.matter_id or new.created_by <> old.created_by then raise exception 'Not allowed.'; end if;
  if old.disposed_at is not null then raise exception 'This document has been disposed of.'; end if;
  if (new.current_version, new.disposed_at, new.disposed_by, new.disposal_reason) is distinct from (old.current_version, old.disposed_at, old.disposed_by, old.disposal_reason)
     and coalesce(current_setting('legal.document', true), '') <> 'on' then
    raise exception 'Versions and disposal are recorded by their own steps.';
  end if;
  return new;
end $$;
drop trigger if exists legal_documents_guard on public.legal_documents;
create trigger legal_documents_guard before insert or update or delete on public.legal_documents for each row execute function public.legal_documents_guard();

create or replace function public.legal_holds_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'HOLD');
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.approved_by := coalesce((select auth.uid()), new.approved_by);
    new.approved_at := now();
    new.status := 'active';
    new.released_by := null; new.released_at := null; new.release_reason := null;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'A legal hold is never deleted; release it instead.'; end if;
  if old.status = 'released' then raise exception 'This hold has been released and is kept as a record.'; end if;
  if (new.matter_id, new.document_ids, new.reason, new.custodian, new.approved_by, new.approved_at, new.created_by, new.ref)
     is distinct from (old.matter_id, old.document_ids, old.reason, old.custodian, old.approved_by, old.approved_at, old.created_by, old.ref) then
    raise exception 'A hold''s scope and reason cannot change; release it and place a new one.';
  end if;
  if new.status = 'released' then
    new.released_by := coalesce((select auth.uid()), new.released_by);
    new.released_at := now();
  end if;
  return new;
end $$;
drop trigger if exists legal_holds_guard on public.legal_holds;
create trigger legal_holds_guard before insert or update or delete on public.legal_holds for each row execute function public.legal_holds_guard();

drop trigger if exists legal_document_versions_lock on public.legal_document_versions;
create trigger legal_document_versions_lock before update or delete on public.legal_document_versions for each row execute function public.legal_history_locked();
drop trigger if exists legal_custody_lock on public.legal_custody_events;
create trigger legal_custody_lock before update or delete on public.legal_custody_events for each row execute function public.legal_history_locked();

-- Record a new version (called by the server after it has hashed the stored bytes).
create or replace function public.legal_add_version(p_document uuid, p_path text, p_filename text, p_mime text, p_size bigint, p_sha256 text, p_note text)
returns integer language plpgsql security definer set search_path = public as $$
declare d record; v integer;
begin
  select * into d from public.legal_documents where id = p_document for update;
  if d.id is null or not public.legal_matter_editable(d.matter_id) then raise exception 'Not allowed.'; end if;
  if d.disposed_at is not null then raise exception 'This document has been disposed of.'; end if;
  if p_path not like d.tenant_id || '/' || d.matter_id || '/%' then raise exception 'Unexpected storage location.'; end if;
  v := d.current_version + 1;
  insert into public.legal_document_versions (tenant_id, document_id, version, storage_path, original_filename, mime_type, size_bytes, sha256, note, uploaded_by)
  values (d.tenant_id, p_document, v, p_path, left(p_filename, 300), left(p_mime, 120), p_size, lower(p_sha256), nullif(trim(coalesce(p_note, '')), ''), (select auth.uid()));
  perform set_config('legal.document', 'on', true);
  update public.legal_documents set current_version = v where id = p_document;
  perform set_config('legal.document', 'off', true);
  insert into public.legal_custody_events (tenant_id, document_id, version_id, event, detail, actor_id)
  select d.tenant_id, p_document, x.id, 'upload', 'v' || v || ' · ' || p_filename || ' · sha256 ' || lower(p_sha256), (select auth.uid())
  from public.legal_document_versions x where x.document_id = p_document and x.version = v;
  return v;
end $$;

-- A custody event by the signed-in user on a document they may see.
create or replace function public.legal_custody(p_document uuid, p_version uuid, p_event text, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
declare d record;
begin
  if p_event not in ('download','preview','export','integrity_ok','integrity_failed') then raise exception 'Unknown event.'; end if;
  if not public.legal_document_visible(p_document) then raise exception 'Not allowed.'; end if;
  select * into d from public.legal_documents where id = p_document;
  insert into public.legal_custody_events (tenant_id, document_id, version_id, event, detail, actor_id)
  values (d.tenant_id, p_document, p_version, p_event, left(p_detail, 1000), (select auth.uid()));
end $$;

-- Disposal (retention): Legal Manager only, never while held; the record and hashes stay.
create or replace function public.legal_dispose_document(p_document uuid, p_reason text)
returns setof text language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select * into d from public.legal_documents where id = p_document for update;
  if d.id is null or not public.legal_document_visible(p_document) or public.legal_level('matters.approve') = 'none' then
    raise exception 'Disposal needs Legal Manager authority.';
  end if;
  if d.disposed_at is not null then raise exception 'Already disposed of.'; end if;
  if public.legal_document_held(p_document) then raise exception 'This document is under a legal hold and cannot be disposed of.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give the disposal reason (retention rule).'; end if;
  perform set_config('legal.document', 'on', true);
  update public.legal_documents set disposed_at = now(), disposed_by = (select auth.uid()), disposal_reason = trim(p_reason) where id = p_document;
  perform set_config('legal.document', 'off', true);
  insert into public.legal_custody_events (tenant_id, document_id, event, detail, actor_id)
  values (d.tenant_id, p_document, 'disposed', trim(p_reason), (select auth.uid()));
  return query select storage_path from public.legal_document_versions where document_id = p_document;
end $$;

-- Holds write a custody event on every document they cover.
create or replace function public.legal_holds_custody() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.status = 'released' and old.status = 'active') then
    insert into public.legal_custody_events (tenant_id, document_id, event, detail, actor_id)
    select new.tenant_id, d.id, case when tg_op = 'INSERT' then 'hold_on' else 'hold_off' end,
           new.ref || ' · ' || case when tg_op = 'INSERT' then new.reason else new.release_reason end, (select auth.uid())
    from public.legal_documents d
    where d.matter_id = new.matter_id and (new.document_ids is null or d.id = any (new.document_ids));
  end if;
  return new;
end $$;
drop trigger if exists legal_holds_custody on public.legal_holds;
create trigger legal_holds_custody after insert or update on public.legal_holds for each row execute function public.legal_holds_custody();

do $$
declare t text;
begin
  foreach t in array array['legal_documents','legal_document_versions','legal_holds','legal_custody_events'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array array['legal_documents','legal_document_versions','legal_holds'] loop
    execute format('drop trigger if exists zz_legal_audit on public.%I', t);
    execute format('create trigger zz_legal_audit after insert or update or delete on public.%I for each row execute function public.legal_audit_row()', t);
  end loop;
end $$;
drop trigger if exists trg_legal_documents_updated_at on public.legal_documents;
create trigger trg_legal_documents_updated_at before update on public.legal_documents for each row execute function public.set_updated_at();

create policy legal_documents_select on public.legal_documents for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id)
         and (classification <> 'privileged' or public.legal_matter_editable(matter_id)));
create policy legal_documents_insert on public.legal_documents for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id));
create policy legal_documents_update on public.legal_documents for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_editable(matter_id))
  with check (tenant_id = public.current_tenant_id());

create policy legal_document_versions_select on public.legal_document_versions for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_document_visible(document_id));
create policy legal_custody_select on public.legal_custody_events for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_document_visible(document_id));

create policy legal_holds_select on public.legal_holds for select to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_matter_visible(matter_id));
create policy legal_holds_insert on public.legal_holds for insert to authenticated
  with check (tenant_id = public.current_tenant_id() and public.legal_level('matters.approve') <> 'none' and public.legal_matter_visible(matter_id));
create policy legal_holds_update on public.legal_holds for update to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_level('matters.approve') <> 'none' and public.legal_matter_visible(matter_id))
  with check (tenant_id = public.current_tenant_id());

-- Closure checklist now knows about holds, and the matter history about documents.
create or replace function public.legal_matter_history(p_matter uuid)
returns table (at timestamptz, actor text, event text, entity text, before jsonb, after jsonb, detail text)
language sql stable security definer set search_path = public as $$
  select e.at, coalesce(p.full_name, p.email, 'System'), e.event, e.entity,
         case when e.entity in ('legal_chronology','legal_documents') and (coalesce((e.after ->> 'privileged')::boolean, false) or coalesce(e.after ->> 'classification', e.before ->> 'classification', '') = 'privileged') and not public.legal_matter_editable(p_matter) then null else e.before end,
         case when e.entity in ('legal_chronology','legal_documents') and (coalesce((e.after ->> 'privileged')::boolean, false) or coalesce(e.after ->> 'classification', e.before ->> 'classification', '') = 'privileged') and not public.legal_matter_editable(p_matter) then null else e.after end,
         e.detail
  from public.legal_audit_events e
  left join public.profiles p on p.id = e.actor_id
  where e.tenant_id = public.current_tenant_id()
    and public.legal_matter_visible(p_matter)
    and (e.entity_id = p_matter::text
         or e.entity_id in (select x.id::text from public.legal_proceedings x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_matter_parties x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_tasks x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_members x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_chronology x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_closures x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_matter_links x where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_deadlines x where x.matter_id = p_matter)
         or e.entity_id in (select c.id::text from public.legal_deadline_changes c join public.legal_deadlines x on x.id = c.deadline_id where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_documents x where x.matter_id = p_matter)
         or e.entity_id in (select v.id::text from public.legal_document_versions v join public.legal_documents x on x.id = v.document_id where x.matter_id = p_matter)
         or e.entity_id in (select x.id::text from public.legal_holds x where x.matter_id = p_matter))
  order by e.at desc, e.id desc
  limit 500;
$$;
