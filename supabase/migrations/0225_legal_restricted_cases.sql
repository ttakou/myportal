-- MyLegal: restricted cases on a need-to-know basis.
--
-- A case marked "restricted" can be opened only by:
--   * the person who created it and its legal officer,
--   * the MyLegal users named on it (view or edit, reason, optional end date),
--   * holders of the new "restricted.cases" capability (MyLegal owners: oversight).
-- Other roles — Legal Managers included — no longer see inside a restricted
-- case unless they are named on it.
--
-- Only the creator or an owner may mark a case restricted (or lift it), and on
-- a restricted case the creator or an owner decides who is named on it.
-- Restricted cases still count in the portfolio indicators, and people who see
-- the whole portfolio see them in the register as a masked line (reference,
-- category, stage, risk — no title, parties or content).

update public.legal_roles set permissions = permissions || '{"restricted.cases":"all"}'::jsonb where key = 'owner';

-- Visibility of a case.
create or replace function public.legal_matter_row_visible(m public.legal_matters)
returns boolean language sql stable security definer set search_path = public as $$
  select m.tenant_id = public.current_tenant_id() and public.legal_is_member()
     and public.legal_level('matters.view') <> 'none'
     and case when m.confidentiality = 'restricted' then
           m.officer_id = (select auth.uid()) or m.created_by = (select auth.uid())
           or public.legal_member_permission(m.id) is not null
           or public.legal_level('restricted.cases') = 'all'
         else
           public.legal_level('matters.view') = 'all'
           or m.officer_id = (select auth.uid()) or m.created_by = (select auth.uid())
           or public.legal_member_permission(m.id) is not null
         end;
$$;

-- Editing: as before, plus the creator of the case.
create or replace function public.legal_matter_editable(p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_matters m
    where m.id = p_matter and m.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and public.legal_matter_visible(m.id)
      and (
        public.legal_level('matters.edit') = 'all'
        or (public.legal_level('matters.edit') = 'assigned'
            and (m.officer_id = (select auth.uid()) or m.created_by = (select auth.uid()) or public.legal_member_permission(m.id) = 'edit'))
      ));
$$;

-- Another person's view of a case (task assignment, reminders): same rules.
create or replace function public.legal_matter_visible_to(p_profile uuid, p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  with g as (
    select r.permissions from public.legal_access a
    join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where a.profile_id = p_profile and a.tenant_id = public.current_tenant_id()
      and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
  ), named as (
    select exists (select 1 from public.legal_members x where x.matter_id = p_matter and x.profile_id = p_profile
                   and x.revoked_at is null and (x.valid_until is null or x.valid_until > now())) as yes
  )
  select public.legal_is_member() and exists (
    select 1 from public.legal_matters m, named
    where m.id = p_matter and m.tenant_id = public.current_tenant_id()
      and exists (select 1 from g where permissions ->> 'matters.view' in ('all','assigned'))
      and case when m.confidentiality = 'restricted' then
            m.officer_id = p_profile or m.created_by = p_profile or named.yes
            or exists (select 1 from g where permissions ->> 'restricted.cases' = 'all')
          else
            exists (select 1 from g where permissions ->> 'matters.view' = 'all')
            or m.officer_id = p_profile or m.created_by = p_profile or named.yes
          end);
$$;

-- Money of a restricted case: only for those who may open it.
create or replace function public.legal_finance_visible(p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_matters m
    where m.id = p_matter and m.tenant_id = public.current_tenant_id() and public.legal_is_member()
      and (
        (public.legal_level('finance.view') = 'all'
          and (m.confidentiality <> 'restricted' or public.legal_matter_row_visible(m)))
        or (public.legal_level('finance.view') = 'assigned' and public.legal_matter_row_visible(m))
      ));
$$;

-- Who may name people on a case: Legal Managers (matters.grant) on ordinary cases;
-- on a restricted case, its creator or an owner.
create or replace function public.legal_can_grant(p_matter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.legal_matters m
    where m.id = p_matter and public.legal_matter_row_visible(m)
      and case when m.confidentiality = 'restricted' then
            m.created_by = (select auth.uid()) or public.legal_level('restricted.cases') = 'all'
          else public.legal_level('matters.grant') = 'all' end);
$$;

drop policy if exists legal_members_select on public.legal_members;
drop policy if exists legal_members_write on public.legal_members;
create policy legal_members_select on public.legal_members for select to authenticated
  using (tenant_id = public.current_tenant_id()
         and (profile_id = (select auth.uid()) or public.legal_matter_editable(matter_id) or public.legal_can_grant(matter_id)));
create policy legal_members_write on public.legal_members for all to authenticated
  using (tenant_id = public.current_tenant_id() and public.legal_can_grant(matter_id))
  with check (tenant_id = public.current_tenant_id() and public.legal_can_grant(matter_id));

-- Only the creator or an owner marks a case restricted, or lifts it.
create or replace function public.legal_matters_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.ref := public.legal_next_ref(new.tenant_id, 'LEG-' || to_char(coalesce(new.intake_date, current_date), 'YYYY'));
    new.created_by := coalesce((select auth.uid()), new.created_by);
    new.stage := 'intake';
    new.closed_at := null;
    return new;
  end if;
  if new.ref <> old.ref then raise exception 'A matter reference never changes.'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Not allowed.'; end if;
  if new.stage is distinct from old.stage and coalesce(current_setting('legal.transition', true), '') <> 'on' then
    raise exception 'Move a matter between stages with its reason (use the stage step).';
  end if;
  if new.closed_at is distinct from old.closed_at and coalesce(current_setting('legal.transition', true), '') <> 'on' then
    raise exception 'Closure is recorded by the closure step only.';
  end if;
  if (new.confidentiality = 'restricted') is distinct from (old.confidentiality = 'restricted')
     and (select auth.uid()) is not null
     and old.created_by is distinct from (select auth.uid())
     and public.legal_level('restricted.cases') <> 'all' then
    raise exception 'Only the person who created this case or a MyLegal owner can make it restricted or lift the restriction.';
  end if;
  return new;
end $$;

-- Masked lines for restricted cases the user may not open, for those who see
-- the whole portfolio: no title, parties, officer or content.
create or replace function public.legal_restricted_cases()
returns table (id uuid, ref text, matter_type text, category text, stage text, risk_rating text, intake_date date, department text, closed_at timestamptz, outcome text, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.ref, m.matter_type, m.category, m.stage, m.risk_rating, m.intake_date, m.department, m.closed_at, m.outcome, m.updated_at
  from public.legal_matters m
  where m.tenant_id = public.current_tenant_id() and public.legal_is_member()
    and public.legal_level('matters.view') = 'all'
    and m.confidentiality = 'restricted'
    and not public.legal_matter_row_visible(m)
  order by m.intake_date desc, m.ref desc;
$$;

-- Reminders: on a restricted case, the "Legal Managers" step reaches owners only.
create or replace function public.legal_deadline_recipients(p_deadline uuid, p_days integer)
returns setof uuid language sql stable security definer set search_path = public as $$
  with d as (
    select x.owner_id, x.matter_id, m.officer_id, m.tenant_id, m.confidentiality, s.reminder_recipients rr
    from public.legal_deadlines x
    join public.legal_matters m on m.id = x.matter_id
    left join public.legal_settings s on s.tenant_id = m.tenant_id
    where x.id = p_deadline
  ), who as (
    select case when p_days < 0 then array['officer','manager','counsel']
                else coalesce((select array_agg(v) from jsonb_array_elements_text(d.rr -> p_days::text) v), array['officer']) end as roles
    from d
  )
  select distinct p from (
    select d.owner_id as p from d
    union all select d.officer_id from d, who where 'officer' = any (who.roles)
    union all
    select a.profile_id from d, who, public.legal_access a join public.legal_roles r on r.tenant_id = a.tenant_id and r.key = a.role_key
    where 'manager' = any (who.roles) and a.tenant_id = d.tenant_id and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
      and r.permissions ->> 'matters.approve' = 'all'
      and (d.confidentiality <> 'restricted' or r.permissions ->> 'restricted.cases' = 'all')
    union all
    select x.profile_id from d, who, public.legal_members x
    join public.legal_access a on a.profile_id = x.profile_id and a.tenant_id = x.tenant_id
    where 'counsel' = any (who.roles) and x.matter_id = d.matter_id and x.revoked_at is null and (x.valid_until is null or x.valid_until > now())
      and a.role_key = 'external_counsel' and a.revoked_at is null and (a.valid_until is null or a.valid_until > now())
  ) s where p is not null;
$$;
revoke execute on function public.legal_deadline_recipients(uuid, integer) from public, anon, authenticated;

-- Outcome statistics count restricted cases too (figures only).
create or replace function public.legal_outcome_stats()
returns table (category text, matter_type text, outcome text, matters bigint, avg_days numeric)
language sql stable security definer set search_path = public as $$
  select m.category, m.matter_type, coalesce(m.outcome, 'not_recorded'), count(*),
         round(avg(extract(epoch from (m.closed_at - m.intake_date::timestamptz)) / 86400)::numeric, 0)
  from public.legal_matters m
  where m.tenant_id = public.current_tenant_id() and public.legal_is_member()
    and public.legal_level('knowledge.view') <> 'none'
    and m.stage = 'closed'
  group by 1, 2, 3
  order by 1, 2, 3;
$$;

-- New organisations: owners hold the oversight capability.
do $$
declare src text;
begin
  select pg_get_functiondef('public.legal_seed_tenant(uuid)'::regprocedure) into src;
  if position('restricted.cases' in src) = 0 then
    src := replace(src, '"knowledge.view":"all","knowledge.manage":"all"}'', true, false),
   (p_tenant, ''legal_manager''', '"knowledge.view":"all","knowledge.manage":"all","restricted.cases":"all"}'', true, false),
   (p_tenant, ''legal_manager''');
    execute src;
  end if;
end $$;
