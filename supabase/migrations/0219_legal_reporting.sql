-- MyLegal stage 5 — reporting & management indicators (specification §11).
--
-- "Dashboards must apply authorization before aggregation." The figures are
-- computed in one database function that first decides the population:
--   reports.view = "all"      → every matter of the organisation, as totals
--                               only (no row ever leaves the function), so an
--                               Executive sees the approved summary without
--                               seeing any case;
--   reports.view = "assigned" → only the matters the user may already see.
-- No strategy, chronology or settlement term is ever part of the result.

update public.legal_roles r set permissions = r.permissions || x.p
from (values
  ('owner',          '{"reports.view":"all"}'::jsonb),
  ('legal_manager',  '{"reports.view":"all"}'::jsonb),
  ('executive',      '{"reports.view":"all"}'::jsonb),
  ('internal_audit', '{"reports.view":"all"}'::jsonb),
  ('legal_officer',  '{"reports.view":"assigned"}'::jsonb)
) as x(k, p)
where r.key = x.k;

create or replace function public.legal_portfolio_kpis(p_from date, p_to date, p_category text default null, p_department text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  lvl text := public.legal_level('reports.view');
  t uuid := public.current_tenant_id();
  base text;
  months int;
  today date := (now() at time zone 'Africa/Douala')::date;
  res jsonb;
begin
  if not public.legal_is_member() or lvl = 'none' then raise exception 'Not allowed.'; end if;
  select base_currency, review_months into base, months from public.legal_settings where tenant_id = t;

  with pop as (
    select m.* from public.legal_matters m
    where m.tenant_id = t
      and (lvl = 'all' or public.legal_matter_row_visible(m))
      and (p_category is null or m.category = p_category)
      and (p_department is null or m.department = p_department)
  ),
  active as (select * from pop where stage <> 'closed'),
  dl as (
    select d.*, (d.due_at at time zone d.timezone)::date as due_day
    from public.legal_deadlines d join active a on a.id = d.matter_id
    where d.status = 'scheduled'
  ),
  exp as (
    select distinct on (e.matter_id) e.*
    from public.legal_exposures e join active a on a.id = e.matter_id
    where e.status = 'approved'
    order by e.matter_id, e.assessed_on desc, e.approved_at desc
  ),
  prov as (
    select distinct on (p.matter_id) p.*
    from public.legal_provisions p join active a on a.id = p.matter_id
    where p.status = 'approved'
    order by p.matter_id, p.review_date desc, p.approved_at desc
  ),
  eng as (
    select g.* from public.legal_engagements g join pop a on a.id = g.matter_id where g.budget_amount is not null
  ),
  spend as (
    select c.engagement_id,
           sum(case when c.kind <> 'commitment' then case when c.currency = base then c.amount else c.amount * c.fx_rate end end) as actual,
           sum(case when c.kind = 'commitment' then case when c.currency = base then c.amount else c.amount * c.fx_rate end end) as committed,
           count(*) filter (where c.currency <> base and c.fx_rate is null) as unconverted
    from public.legal_costs c join pop a on a.id = c.matter_id
    where c.kind in ('fee_invoice','commitment','court_fee','expense') and c.engagement_id is not null
    group by c.engagement_id
  )
  select jsonb_build_object(
    'as_of', now(),
    'scope', lvl,
    'base_currency', base,
    'review_months', months,
    'data_freshness', (select max(updated_at) from pop),
    'active_matters', (select count(*) from active),
    'high_risk', (select count(*) from active where risk_rating in ('high','critical')),
    'upcoming_deadlines', (select count(*) from dl where due_day between greatest(p_from, today) and p_to and verified_by is not null),
    'upcoming_unverified', (select count(*) from dl where due_day between greatest(p_from, today) and p_to and verified_by is null),
    'overdue_deadlines', (select count(*) from dl where required and due_day < today),
    'exposure', jsonb_build_object(
      'matters', (select count(*) from exp),
      'base_total', (select coalesce(sum(case when currency = base then base_amount else base_amount * fx_rate end), 0) from exp where currency = base or fx_rate is not null),
      'high_total', (select coalesce(sum(case when currency = base then high_amount else high_amount * fx_rate end), 0) from exp where currency = base or fx_rate is not null),
      'unconverted', (select count(*) from exp where currency <> base and fx_rate is null)),
    'provision', jsonb_build_object(
      'matters', (select count(*) from prov),
      'total', (select coalesce(sum(case when currency = base then provision_amount else provision_amount * fx_rate end), 0) from prov where currency = base or fx_rate is not null),
      'disclosed', (select count(*) from prov where contingent = 'disclosed'),
      'unconverted', (select count(*) from prov where currency <> base and fx_rate is null)),
    'fees', jsonb_build_object(
      'engagements', (select count(*) from eng),
      'budget', (select coalesce(sum(budget_amount), 0) from eng where currency = base),
      'actual', (select coalesce(sum(s.actual), 0) from spend s join eng g on g.id = s.engagement_id where g.currency = base),
      'committed', (select coalesce(sum(s.committed), 0) from spend s join eng g on g.id = s.engagement_id where g.currency = base),
      'over_budget', (select count(*) from eng g left join spend s on s.engagement_id = g.id where g.currency = base and coalesce(s.actual, 0) + coalesce(s.committed, 0) > g.budget_amount),
      'unconverted', (select coalesce(sum(s.unconverted), 0) from spend s) + (select count(*) from eng where currency <> base)),
    'timely_reviews', jsonb_build_object(
      'num', (select count(*) from active where coalesce(last_reviewed, intake_date) >= (today - make_interval(months => months))::date),
      'den', (select count(*) from active)),
    'open_obligations', (select count(*) from public.legal_obligations o join pop a on a.id = o.matter_id where o.reconciled_at is null),
    'by_stage', coalesce((select jsonb_object_agg(stage, n) from (select stage, count(*) n from pop group by stage) x), '{}'::jsonb),
    'by_risk', coalesce((select jsonb_object_agg(risk_rating, n) from (select risk_rating, count(*) n from active group by risk_rating) x), '{}'::jsonb),
    'by_category', coalesce((
      select jsonb_agg(jsonb_build_object('category', c.category, 'active', c.n, 'high', c.h,
             'exposure', (select coalesce(sum(case when e.currency = base then e.base_amount else e.base_amount * e.fx_rate end), 0)
                          from exp e join active a on a.id = e.matter_id where a.category = c.category and (e.currency = base or e.fx_rate is not null)))
             order by c.n desc)
      from (select category, count(*) n, count(*) filter (where risk_rating in ('high','critical')) h from active group by category) c), '[]'::jsonb),
    'by_type', coalesce((select jsonb_object_agg(matter_type, n) from (select matter_type, count(*) n from active group by matter_type) x), '{}'::jsonb),
    'opened_in_period', (select count(*) from pop where intake_date between p_from and p_to),
    'closed_in_period', (select count(*) from pop where closed_at is not null and (closed_at at time zone 'Africa/Douala')::date between p_from and p_to)
  ) into res;
  return res;
end $$;

-- Reporting views (screen, print, export) are recorded by the app through legal_log.

-- New organisations: role catalogue including reports.view.
create or replace function public.legal_seed_tenant(p_tenant uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.legal_settings (tenant_id) values (p_tenant) on conflict do nothing;
  insert into public.legal_roles (tenant_id, key, name, description, permissions, is_system) values
   (p_tenant, 'owner', 'MyLegal owner', 'Full control, including the access list and the audit trail.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","access.manage":"all","log.view":"all","reports.view":"all","finance.view":"all","finance.approve":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all"}', true),
   (p_tenant, 'legal_manager', 'Legal Manager', 'The authorised portfolio, matter grants, closures and reopening, approved reporting. No Finance provision approval.',
    '{"matters.view":"all","matters.edit":"all","matters.approve":"all","matters.restricted":"all","matters.grant":"all","reports.export":"all","reports.view":"all","finance.view":"all","exposure.approve":"all","counsel.manage":"all","settlement.approve":"all"}', true),
   (p_tenant, 'legal_officer', 'Legal officer', 'Their assigned matters; no unilateral access expansion.',
    '{"matters.view":"assigned","matters.edit":"assigned","reports.export":"assigned","reports.view":"assigned","finance.view":"assigned"}', true),
   (p_tenant, 'executive', 'Executive', 'Approved summaries; a matter''s detail only with an explicit grant.',
    '{"matters.view":"assigned","finance.view":"assigned","settlement.approve":"assigned","reports.view":"all"}', true),
   (p_tenant, 'finance', 'Finance', 'Approved financial fields across the portfolio; approves provisions and reconciles; no strategy.',
    '{"matters.view":"assigned","finance.view":"all","finance.approve":"all"}', true),
   (p_tenant, 'internal_audit', 'Internal Audit', 'Read-only assurance access, excluding restricted matters and privileged notes.',
    '{"matters.view":"all","finance.view":"all","reports.view":"all"}', true),
   (p_tenant, 'contributor', 'Business contributor', 'Matters they are granted on, and their assigned tasks.',
    '{"matters.view":"assigned"}', true),
   (p_tenant, 'it_admin', 'IT administrator', 'Technical support. No legal content.', '{}', true)
  on conflict (tenant_id, key) do nothing;
end $$;
revoke execute on function public.legal_seed_tenant(uuid) from public, anon, authenticated;
