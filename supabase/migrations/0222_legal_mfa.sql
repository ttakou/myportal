-- MyLegal: multi-factor authentication for privileged and external accounts
-- (§12 "MFA for privileged/external accounts") and the external counsel role
-- (§08 COU-04: explicit matter grants, time-limited, no portfolio search).
--
-- A role can require MFA. Until the person's session is verified with a
-- second factor (Supabase "aal2"), the database simply ignores that role's
-- grant: nothing it would open is visible, whatever the app does.

alter table public.legal_roles add column if not exists requires_mfa boolean not null default false;

insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa)
select tenant_id, 'external_counsel', 'External counsel', 'Outside lawyers: only the matters explicitly granted to them, for a limited time; documents and chronology of those matters only. Always requires MFA.',
       '{"matters.view":"assigned","matters.edit":"assigned"}', true, true
from public.legal_settings
on conflict (tenant_id, key) do update set requires_mfa = true;

create or replace function public.legal_session_aal2()
returns boolean language sql stable as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2';
$$;

-- Grants count only when their role's MFA requirement is met by this session.
create or replace function public.legal_my_grants()
returns table (role_key text, permissions jsonb)
language sql stable security definer set search_path = public as $$
  select a.role_key, r.permissions
  from public.legal_access a
  join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
  where a.profile_id = (select auth.uid())
    and a.tenant_id = public.current_tenant_id()
    and a.revoked_at is null
    and (a.valid_until is null or a.valid_until > now())
    and (not r.requires_mfa or public.legal_session_aal2());
$$;

-- Is the user on the list but held back only by a missing second factor?
create or replace function public.legal_mfa_pending()
returns boolean language sql stable security definer set search_path = public as $$
  select not public.legal_session_aal2() and exists (
    select 1 from public.legal_access a join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where a.profile_id = (select auth.uid()) and a.tenant_id = public.current_tenant_id()
      and a.revoked_at is null and (a.valid_until is null or a.valid_until > now()) and r.requires_mfa);
$$;

create or replace function public.legal_my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'member', exists (select 1 from public.legal_my_grants()),
    'mfa_pending', public.legal_mfa_pending(),
    'roles', coalesce((select jsonb_agg(distinct role_key) from public.legal_my_grants()), '[]'::jsonb),
    'grants', coalesce((select jsonb_agg(jsonb_build_object('role', role_key, 'permissions', permissions)) from public.legal_my_grants()), '[]'::jsonb)
  );
$$;

-- External counsel: a matter grant must end (at most one year ahead).
create or replace function public.legal_members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare only_external boolean;
begin
  select bool_and(a.role_key = 'external_counsel') into only_external
  from public.legal_access a
  where a.profile_id = new.profile_id and a.tenant_id = new.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now());
  if coalesce(only_external, false) and new.revoked_at is null then
    if new.valid_until is null then raise exception 'Access for external counsel must have an end date.'; end if;
    if new.valid_until > now() + interval '366 days' then raise exception 'Access for external counsel is limited to one year at a time.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists legal_members_guard on public.legal_members;
create trigger legal_members_guard before insert or update on public.legal_members for each row execute function public.legal_members_guard();

-- New organisations: role catalogue including external counsel (MFA).
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system, requires_mfa) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all","reports.view":"all","finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all","corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all"}', true, false),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","reports.view":"all","finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all","advice.request":"all","advice.handle":"all","advice.approve":"all","poa.manage":"all","corporate.view":"all","corporate.restricted":"all","corporate.manage":"all","library.view":"all","library.manage":"all"}', true, false),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned","reports.view":"assigned","finance.view":"assigned","advice.request":"assigned","advice.handle":"assigned","corporate.view":"all","library.view":"all"}', true, false),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned","finance.view":"assigned","settlement.approve":"assigned","reports.view":"all","advice.request":"assigned","corporate.view":"all","library.view":"all"}', true, false),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.',
    '{"matters.view":"assigned","finance.view":"all","finance.approve":"all","advice.request":"assigned"}', true, false),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all","finance.view":"all","reports.view":"all","corporate.view":"all","library.view":"all"}', true, false),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned","advice.request":"assigned"}', true, false),
   (p_tenant, 'requester', 'Requester (business)', 'Submits legal requests and sees their own requests and approved answers only.',
    '{"advice.request":"assigned"}', true, false),
   (p_tenant, 'external_counsel', 'External counsel', 'Outside lawyers: only the matters explicitly granted to them, for a limited time; documents and chronology of those matters only. Always requires MFA.',
    '{"matters.view":"assigned","matters.edit":"assigned"}', true, true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true, false)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;
