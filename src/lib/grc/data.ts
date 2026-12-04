import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { RiskStatus, Treatment } from "./workflow";

/**
 * MyGRC loaders. Every read runs as the signed-in user, so the database's
 * row-level security decides what comes back: rows outside the user's
 * level and departments never load.
 */

type Row = Record<string, any>;

export const CATEGORIES = [
  ["strategic", "Strategic"],
  ["financial", "Financial"],
  ["operational", "Operational"],
  ["hse", "HSE"],
  ["legal_compliance", "Legal & compliance"],
  ["it_cyber", "IT & cyber"],
  ["reputational", "Reputational"],
  ["project", "Project"],
] as const;
export const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(CATEGORIES);

export interface GrcSettings {
  appetite: number;
  reviewMonths: number;
  departments: string[];
  /** Appetite per risk category; a category not listed uses the general appetite. */
  categoryAppetite: Record<string, number>;
}

export interface Assessment {
  id: string;
  version: number;
  matrix_version: number;
  status: "draft" | "approved" | "superseded";
  inherent_l: number;
  inherent_i: number;
  residual_l: number;
  residual_i: number;
  target_l: number | null;
  target_i: number | null;
  inherent_score: number;
  residual_score: number;
  target_score: number | null;
  impacts: Record<string, number>;
  rationale: string;
  assessed_by: string;
  assessed_at: string;
  approved_by: string | null;
  approved_at: string | null;
}

export interface Risk {
  id: string;
  ref: string;
  title: string;
  department: string;
  category: string;
  objective: string | null;
  cause: string;
  event: string;
  consequence: string;
  owner_id: string;
  owner_name: string;
  status: RiskStatus;
  treatment: Treatment | null;
  treatment_plan: string | null;
  treatment_due: string | null;
  next_review: string | null;
  closure_reason: string | null;
  submitted_by: string | null;
  approved_by: string | null;
  reviewed_by: string | null;
  updated_at: string;
  /** The latest approved assessment (what the register reports). */
  current: Assessment | null;
  /** The assessment being drafted or awaiting approval. */
  draft: Assessment | null;
  assessments: Assessment[];
}

export async function getSettings(): Promise<GrcSettings> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_settings").select("appetite_score, review_months, departments, category_appetite").maybeSingle();
  return {
    appetite: (data?.appetite_score as number) ?? 12,
    reviewMonths: (data?.review_months as number) ?? 6,
    departments: (data?.departments as string[]) ?? [],
    categoryAppetite: (data?.category_appetite as Record<string, number>) ?? {},
  };
}

const RISK_COLUMNS =
  "id, ref, title, department, category, objective, cause, event, consequence, owner_id, status, treatment, treatment_plan, treatment_due, next_review, closure_reason, submitted_by, approved_by, reviewed_by, updated_at, owner:profiles!grc_risks_owner_id_fkey(full_name, email), grc_risk_assessments(*)";

function toRisk(r: Row): Risk {
  const owner = Array.isArray(r.owner) ? r.owner[0] : r.owner;
  const assessments = ((r.grc_risk_assessments ?? []) as Assessment[]).sort((a, b) => b.version - a.version);
  return {
    ...(r as Risk),
    owner_name: (owner?.full_name as string) || (owner?.email as string) || "—",
    assessments,
    current: assessments.find((a) => a.status === "approved") ?? null,
    draft: assessments.find((a) => a.status === "draft") ?? null,
  };
}

export async function listRisks(): Promise<Risk[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_risks").select(RISK_COLUMNS).order("ref");
  return ((data ?? []) as Row[]).map(toRisk);
}

export async function getRisk(id: string): Promise<Risk | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("grc_risks").select(RISK_COLUMNS).eq("id", id).maybeSingle();
  return data ? toRisk(data as Row) : null;
}

export interface HistoryEntry {
  at: string;
  actor: string;
  event: string;
  entity: string;
  before: Row | null;
  after: Row | null;
  detail: string | null;
}

export async function getRiskHistory(id: string): Promise<HistoryEntry[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("grc_risk_history", { p_risk: id });
  return (data ?? []) as HistoryEntry[];
}

export interface Person {
  id: string;
  name: string;
  department: string | null;
}

/** Active people in the organisation, for owner and access pickers. */
export async function listPeople(): Promise<Person[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, email, department")
    .eq("is_active", true)
    .order("full_name")
    .limit(5000);
  return ((data ?? []) as Row[]).map((p) => ({ id: String(p.id), name: String(p.full_name || p.email || "—"), department: (p.department as string | null) ?? null }));
}

export interface GrcRole {
  key: string;
  name: string;
  description: string | null;
  permissions: Record<string, string>;
  is_system: boolean;
}

export interface GrcGrantRow {
  id: string;
  profile_id: string;
  name: string;
  role_key: string;
  departments: string[] | null;
  valid_until: string | null;
  note: string | null;
  granted_by_name: string | null;
  granted_at: string;
  revoked_at: string | null;
}

export async function getAccessAdmin(): Promise<{ roles: GrcRole[]; grants: GrcGrantRow[] }> {
  const supabase = createClient();
  const [{ data: roles }, { data: grants }] = await Promise.all([
    supabase.from("grc_roles").select("key, name, description, permissions, is_system").order("is_system", { ascending: false }).order("name"),
    supabase
      .from("grc_access")
      .select("id, profile_id, role_key, departments, valid_until, note, granted_at, revoked_at, person:profiles!grc_access_profile_id_fkey(full_name, email), granter:profiles!grc_access_granted_by_fkey(full_name, email)")
      .order("revoked_at", { ascending: true, nullsFirst: true })
      .order("granted_at", { ascending: false }),
  ]);
  const name = (p: unknown) => {
    const r = (Array.isArray(p) ? p[0] : p) as { full_name?: string; email?: string } | null;
    return r ? r.full_name || r.email || "—" : null;
  };
  return {
    roles: (roles ?? []) as GrcRole[],
    grants: ((grants ?? []) as Row[]).map((g) => ({
      id: String(g.id),
      profile_id: String(g.profile_id),
      name: name(g.person) ?? "—",
      role_key: String(g.role_key),
      departments: (g.departments as string[] | null) ?? null,
      valid_until: (g.valid_until as string | null) ?? null,
      note: (g.note as string | null) ?? null,
      granted_by_name: name(g.granter),
      granted_at: String(g.granted_at),
      revoked_at: (g.revoked_at as string | null) ?? null,
    })),
  };
}

export interface TrailEntry {
  id: number;
  at: string;
  actor: string;
  event: string;
  entity: string;
  entity_id: string | null;
  ref: string | null;
  before: Row | null;
  after: Row | null;
  detail: string | null;
}

export interface TrailFilter {
  event?: string;
  entity?: string;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
}

export const TRAIL_PAGE = 100;

/** The audit trail (owners only: the database returns nothing to anyone else). */
export async function getTrail(f: TrailFilter): Promise<{ rows: TrailEntry[]; more: boolean }> {
  const supabase = createClient();
  const page = Math.max(0, f.page ?? 0);
  let q = supabase
    .from("grc_audit_events")
    .select("id, at, actor_id, event, entity, entity_id, ref, before, after, detail")
    .order("at", { ascending: false })
    .order("id", { ascending: false })
    .range(page * TRAIL_PAGE, page * TRAIL_PAGE + TRAIL_PAGE);
  if (f.event) q = q.eq("event", f.event);
  if (f.entity) q = q.eq("entity", f.entity);
  if (f.from) q = q.gte("at", f.from);
  if (f.to) q = q.lte("at", `${f.to}T23:59:59.999Z`);
  if (f.q) q = q.or(`ref.ilike.%${f.q.replace(/[%,()]/g, "")}%,detail.ilike.%${f.q.replace(/[%,()]/g, "")}%`);
  const { data } = await q;
  const ids = [...new Set(((data ?? []) as Row[]).map((r) => r.actor_id).filter(Boolean) as string[])];
  const { data: people } = ids.length
    ? await supabase.from("profiles").select("id, full_name, email").in("id", ids)
    : { data: [] as Row[] };
  const nameOf = new Map(((people ?? []) as Row[]).map((p) => [String(p.id), String(p.full_name || p.email || "—")]));
  const rows = ((data ?? []) as Row[]).map((r) => ({
    ...(r as TrailEntry),
    actor: r.actor_id ? nameOf.get(String(r.actor_id)) ?? "Unknown user" : "System",
  }));
  return { rows: rows.slice(0, TRAIL_PAGE), more: rows.length > TRAIL_PAGE };
}
