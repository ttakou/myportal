import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Confidentiality, Risk, Stage } from "./workflow";

/**
 * MyLegal loaders. Every read runs as the signed-in user, so the database
 * decides what comes back: matters outside the user's role, assignment or
 * confidentiality never load, nor do privileged notes they may not read.
 */

type Row = Record<string, any>;
const one = (x: unknown) => (Array.isArray(x) ? x[0] : x) as Row | null;
const personName = (p: unknown) => {
  const r = one(p);
  return r ? String(r.full_name || r.email || "—") : "—";
};

export interface LegalSettings {
  categories: string[];
  courts: string[];
  departments: string[];
  reviewMonths: number;
  reminderDays: number[];
  baseCurrency: string;
  lifecycles: import("./workflow").Lifecycles;
  /** Days before a deadline → who is reminded besides its owner (officer, counsel, manager). */
  reminderRecipients: Record<string, string[]>;
}

export async function getSettings(): Promise<LegalSettings> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_settings").select("categories, courts, departments, review_months, reminder_days, base_currency, lifecycles, reminder_recipients").maybeSingle();
  return {
    categories: (data?.categories as string[]) ?? [],
    courts: (data?.courts as string[]) ?? [],
    departments: (data?.departments as string[]) ?? [],
    reviewMonths: (data?.review_months as number) ?? 3,
    reminderDays: (data?.reminder_days as number[]) ?? [30, 15, 7, 3, 1],
    baseCurrency: (data?.base_currency as string) ?? "XAF",
    lifecycles: (data?.lifecycles as import("./workflow").Lifecycles) ?? {},
    reminderRecipients: (data?.reminder_recipients as Record<string, string[]>) ?? {},
  };
}

export interface Matter {
  id: string;
  ref: string;
  title: string;
  matter_type: string;
  category: string;
  position: string;
  jurisdiction: string | null;
  court: string | null;
  external_ref: string | null;
  intake_date: string;
  department: string | null;
  officer_id: string;
  officer_name: string;
  risk_rating: Risk;
  confidentiality: Confidentiality;
  stage: Stage;
  summary: string | null;
  last_reviewed: string | null;
  closed_at: string | null;
  updated_at: string;
  outcome: string | null;
  created_by: string | null;
  /** A restricted case the user may not open: reference, category, stage and risk only. */
  masked?: boolean;
  parties: string[];
}

const MATTER_COLUMNS =
  "id, ref, title, matter_type, category, position, jurisdiction, court, external_ref, intake_date, department, officer_id, risk_rating, confidentiality, stage, summary, last_reviewed, closed_at, updated_at, outcome, created_by, officer:profiles!legal_matters_officer_id_fkey(full_name, email), legal_matter_parties(party:legal_parties(name))";

function toMatter(r: Row): Matter {
  return {
    ...(r as Matter),
    officer_name: personName(r.officer),
    parties: ((r.legal_matter_parties ?? []) as Row[]).map((p) => one(p.party)?.name as string).filter(Boolean),
  };
}

export async function listMatters(): Promise<Matter[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_matters").select(MATTER_COLUMNS).order("intake_date", { ascending: false }).order("ref", { ascending: false }).limit(5000);
  return ((data ?? []) as Row[]).map(toMatter);
}

/** Restricted cases the user may not open, as masked lines (whole-portfolio viewers only). */
export async function listRestrictedStubs(): Promise<Matter[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_restricted_cases");
  return ((data ?? []) as Row[]).map((r) => ({
    id: String(r.id),
    ref: String(r.ref),
    title: "Restricted case",
    matter_type: String(r.matter_type),
    category: String(r.category),
    position: "other",
    jurisdiction: null,
    court: null,
    external_ref: null,
    intake_date: String(r.intake_date),
    department: (r.department as string | null) ?? null,
    officer_id: "",
    officer_name: "—",
    risk_rating: r.risk_rating as Risk,
    confidentiality: "restricted",
    stage: r.stage as Stage,
    summary: null,
    last_reviewed: null,
    closed_at: (r.closed_at as string | null) ?? null,
    updated_at: String(r.updated_at),
    outcome: (r.outcome as string | null) ?? null,
    created_by: null,
    masked: true,
    parties: [],
  }));
}

export interface Party {
  id: string;
  name: string;
  kind: string;
  reg_no: string | null;
}

export async function listParties(): Promise<Party[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_parties").select("id, name, kind, reg_no").order("name").limit(5000);
  return (data ?? []) as Party[];
}

export interface MatterParty {
  id: string;
  party_id: string;
  name: string;
  kind: string;
  role: string;
  note: string | null;
}

export interface Proceeding {
  id: string;
  parent_id: string | null;
  kind: string;
  court: string;
  jurisdiction: string | null;
  case_number: string | null;
  filed_date: string | null;
  our_role: string | null;
  status: string;
  notes: string | null;
  tribunal: string | null;
  seat: string | null;
  institution: string | null;
  rules: string | null;
  language: string | null;
}

export interface ChronoEntry {
  id: string;
  proceeding_id: string | null;
  entry_date: string;
  kind: string;
  title: string;
  body: string | null;
  privileged: boolean;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

export interface Task {
  id: string;
  matter_id: string;
  title: string;
  detail: string | null;
  assignee_id: string;
  assignee_name: string;
  due_date: string | null;
  status: "open" | "done" | "cancelled";
  completion_note: string | null;
  completed_at: string | null;
}

export interface Member {
  id: string;
  profile_id: string;
  name: string;
  permission: "view" | "edit";
  valid_until: string | null;
  reason: string;
  granted_at: string;
}

export interface Closure {
  id: string;
  kind: "close" | "reopen";
  reason: string;
  checklist: Record<string, unknown>;
  exception: boolean;
  actor_name: string;
  at: string;
}

export interface MatterLink {
  id: string;
  related_id: string;
  relation: string;
  related_ref: string | null;
  related_title: string | null;
  /** The other side may be hidden from this user. */
  visible: boolean;
}

export interface DeadlineChange {
  id: string;
  from_at: string;
  to_at: string;
  reason: string;
  new_source: string;
  changed_by_name: string;
  changed_at: string;
}

export interface Deadline {
  id: string;
  matter_id: string;
  proceeding_id: string | null;
  kind: string;
  title: string;
  due_at: string;
  all_day: boolean;
  timezone: string;
  location: string | null;
  source: string;
  required: boolean;
  owner_id: string;
  owner_name: string;
  reminder_days: number[];
  status: "scheduled" | "completed" | "cancelled";
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  date_entered_by: string;
  outcome_note: string | null;
  closed_at: string | null;
  changes: DeadlineChange[];
  matter_ref: string;
  matter_title: string;
  matter_stage: Stage;
  confidentiality: Confidentiality;
}

const DEADLINE_COLUMNS =
  "id, matter_id, proceeding_id, kind, title, due_at, all_day, timezone, location, source, required, owner_id, reminder_days, status, verified_by, verified_at, date_entered_by, outcome_note, closed_at, owner:profiles!legal_deadlines_owner_id_fkey(full_name, email), verifier:profiles!legal_deadlines_verified_by_fkey(full_name, email), matter:legal_matters(ref, title, stage, confidentiality), legal_deadline_changes(id, from_at, to_at, reason, new_source, changed_at, changer:profiles!legal_deadline_changes_changed_by_fkey(full_name, email))";

function toDeadline(r: Row): Deadline {
  const m = one(r.matter);
  return {
    ...(r as Deadline),
    owner_name: personName(r.owner),
    verified_by_name: r.verifier ? personName(r.verifier) : null,
    matter_ref: (m?.ref as string) ?? "",
    matter_title: (m?.title as string) ?? "",
    matter_stage: (m?.stage as Stage) ?? "intake",
    confidentiality: (m?.confidentiality as Confidentiality) ?? "confidential",
    changes: ((r.legal_deadline_changes ?? []) as Row[])
      .map((c) => ({ ...(c as DeadlineChange), changed_by_name: personName(c.changer) }))
      .sort((a, b) => b.changed_at.localeCompare(a.changed_at)),
  };
}

/** Deadlines of every matter the user may see, optionally within a period (by instant). */
export async function listDeadlines(f: { fromIso?: string; toIso?: string; matterId?: string } = {}): Promise<Deadline[]> {
  const supabase = createClient();
  let q = supabase.from("legal_deadlines").select(DEADLINE_COLUMNS).order("due_at").limit(5000);
  if (f.fromIso) q = q.gte("due_at", f.fromIso);
  if (f.toIso) q = q.lte("due_at", f.toIso);
  if (f.matterId) q = q.eq("matter_id", f.matterId);
  const { data } = await q;
  return ((data ?? []) as Row[]).map(toDeadline);
}

export interface MatterDetail extends Matter {
  partiesFull: MatterParty[];
  proceedings: Proceeding[];
  chronology: ChronoEntry[];
  tasks: Task[];
  members: Member[];
  closures: Closure[];
  links: MatterLink[];
}

export async function getMatter(id: string): Promise<MatterDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("legal_matters").select(MATTER_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [parties, proceedings, chronology, tasks, members, closures, links] = await Promise.all([
    supabase.from("legal_matter_parties").select("id, party_id, role, note, party:legal_parties(name, kind)").eq("matter_id", id),
    supabase.from("legal_proceedings").select("id, parent_id, kind, court, jurisdiction, case_number, filed_date, our_role, status, notes, tribunal, seat, institution, rules, language").eq("matter_id", id).order("filed_date", { ascending: true, nullsFirst: false }),
    supabase
      .from("legal_chronology")
      .select("id, proceeding_id, entry_date, kind, title, body, privileged, created_by, created_at, author:profiles!legal_chronology_created_by_fkey(full_name, email)")
      .eq("matter_id", id)
      .order("entry_date", { ascending: false })
      .order("created_at", { ascending: false }),
    supabase
      .from("legal_tasks")
      .select("id, matter_id, title, detail, assignee_id, due_date, status, completion_note, completed_at, assignee:profiles!legal_tasks_assignee_id_fkey(full_name, email)")
      .eq("matter_id", id)
      .order("status")
      .order("due_date", { ascending: true, nullsFirst: false }),
    supabase
      .from("legal_members")
      .select("id, profile_id, permission, valid_until, reason, granted_at, person:profiles!legal_members_profile_id_fkey(full_name, email)")
      .eq("matter_id", id)
      .is("revoked_at", null),
    supabase.from("legal_closures").select("id, kind, reason, checklist, exception, at, actor:profiles!legal_closures_actor_id_fkey(full_name, email)").eq("matter_id", id).order("at", { ascending: false }),
    supabase.from("legal_matter_links").select("id, related_id, relation, related:legal_matters!legal_matter_links_related_id_fkey(ref, title)").eq("matter_id", id),
  ]);
  return {
    ...toMatter(data as Row),
    partiesFull: ((parties.data ?? []) as Row[]).map((p) => ({ ...(p as MatterParty), name: (one(p.party)?.name as string) ?? "—", kind: (one(p.party)?.kind as string) ?? "" })),
    proceedings: (proceedings.data ?? []) as Proceeding[],
    chronology: ((chronology.data ?? []) as Row[]).map((c) => ({ ...(c as ChronoEntry), created_by_name: personName(c.author) })),
    tasks: ((tasks.data ?? []) as Row[]).map((t) => ({ ...(t as Task), assignee_name: personName(t.assignee) })),
    members: ((members.data ?? []) as Row[]).map((m) => ({ ...(m as Member), name: personName(m.person) })),
    closures: ((closures.data ?? []) as Row[]).map((c) => ({ ...(c as Closure), actor_name: personName(c.actor) })),
    links: ((links.data ?? []) as Row[]).map((l) => {
      const r = one(l.related);
      return { id: l.id, related_id: l.related_id, relation: l.relation, related_ref: (r?.ref as string) ?? null, related_title: (r?.title as string) ?? null, visible: !!r };
    }),
  };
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

export async function getMatterHistory(id: string): Promise<HistoryEntry[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_matter_history", { p_matter: id });
  return (data ?? []) as HistoryEntry[];
}

/** Open tasks assigned to the signed-in user, on matters they may see. */
export async function listMyTasks(userId: string): Promise<(Task & { matter_ref: string; matter_title: string })[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("legal_tasks")
    .select("id, matter_id, title, detail, assignee_id, due_date, status, completion_note, completed_at, matter:legal_matters(ref, title)")
    .eq("assignee_id", userId)
    .eq("status", "open")
    .order("due_date", { ascending: true, nullsFirst: false });
  return ((data ?? []) as Row[]).map((t) => ({ ...(t as Task), assignee_name: "", matter_ref: (one(t.matter)?.ref as string) ?? "", matter_title: (one(t.matter)?.title as string) ?? "" }));
}

export interface Person {
  id: string;
  name: string;
  department: string | null;
}

export async function listPeople(): Promise<Person[]> {
  const supabase = createClient();
  const { data } = await supabase.from("profiles").select("id, full_name, email, department").eq("is_active", true).order("full_name").limit(5000);
  return ((data ?? []) as Row[]).map((p) => ({ id: String(p.id), name: String(p.full_name || p.email || "—"), department: (p.department as string | null) ?? null }));
}

/** People on the MyLegal access list (active grants), for officer / task / team pickers. */
export async function listLegalMembers(): Promise<{ id: string; name: string; roles: string[] }[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_list_members");
  return ((data ?? []) as Row[]).map((r) => ({ id: String(r.profile_id), name: String(r.name), roles: (r.roles as string[]) ?? [] }));
}

export interface LegalRole {
  key: string;
  name: string;
  description: string | null;
  permissions: Record<string, string>;
  is_system: boolean;
  requires_mfa: boolean;
}

export interface LegalGrantRow {
  id: string;
  profile_id: string;
  name: string;
  role_key: string;
  valid_until: string | null;
  note: string | null;
  granted_by_name: string | null;
  granted_at: string;
  revoked_at: string | null;
}

export async function getAccessAdmin(): Promise<{ roles: LegalRole[]; grants: LegalGrantRow[] }> {
  const supabase = createClient();
  const [{ data: roles }, { data: grants }] = await Promise.all([
    supabase.from("legal_roles").select("key, name, description, permissions, is_system, requires_mfa").order("is_system", { ascending: false }).order("name"),
    supabase
      .from("legal_access")
      .select("id, profile_id, role_key, valid_until, note, granted_at, revoked_at, person:profiles!legal_access_profile_id_fkey(full_name, email), granter:profiles!legal_access_granted_by_fkey(full_name, email)")
      .order("revoked_at", { ascending: true, nullsFirst: true })
      .order("granted_at", { ascending: false }),
  ]);
  return {
    roles: (roles ?? []) as LegalRole[],
    grants: ((grants ?? []) as Row[]).map((g) => ({
      id: String(g.id),
      profile_id: String(g.profile_id),
      name: personName(g.person),
      role_key: String(g.role_key),
      valid_until: (g.valid_until as string | null) ?? null,
      note: (g.note as string | null) ?? null,
      granted_by_name: g.granter ? personName(g.granter) : null,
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

export const TRAIL_PAGE = 100;

/** The audit trail (owners only: the database returns nothing to anyone else). */
export async function getTrail(f: { event?: string; entity?: string; q?: string; from?: string; to?: string; page?: number }): Promise<{ rows: TrailEntry[]; more: boolean }> {
  const supabase = createClient();
  const page = Math.max(0, f.page ?? 0);
  let q = supabase
    .from("legal_audit_events")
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
  const { data: people } = ids.length ? await supabase.from("profiles").select("id, full_name, email").in("id", ids) : { data: [] as Row[] };
  const nameOf = new Map(((people ?? []) as Row[]).map((p) => [String(p.id), String(p.full_name || p.email || "—")]));
  const rows = ((data ?? []) as Row[]).map((r) => ({ ...(r as TrailEntry), actor: r.actor_id ? nameOf.get(String(r.actor_id)) ?? "Unknown user" : "System" }));
  return { rows: rows.slice(0, TRAIL_PAGE), more: rows.length > TRAIL_PAGE };
}

/** Matters the signed-in user may work on (for showing actions): all, or own and "edit" grants. */
export async function editableMatterIds(userId: string, editLevel: "all" | "assigned" | "none", visibleIds: string[]): Promise<Set<string>> {
  if (editLevel === "none") return new Set();
  if (editLevel === "all") return new Set(visibleIds);
  const supabase = createClient();
  const [{ data: own }, { data: granted }] = await Promise.all([
    supabase.from("legal_matters").select("id").eq("officer_id", userId),
    supabase.from("legal_members").select("matter_id, valid_until").eq("profile_id", userId).eq("permission", "edit").is("revoked_at", null),
  ]);
  const now = new Date().toISOString();
  return new Set([
    ...((own ?? []) as Row[]).map((r) => String(r.id)),
    ...((granted ?? []) as Row[]).filter((r) => !r.valid_until || r.valid_until > now).map((r) => String(r.matter_id)),
  ]);
}

export interface DocVersion {
  id: string;
  version: number;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  scan_status: string;
  note: string | null;
  uploaded_by_name: string;
  uploaded_at: string;
}

export interface CustodyEvent {
  id: number;
  version_id: string | null;
  event: string;
  detail: string | null;
  actor_name: string;
  at: string;
}

export interface LegalDocument {
  id: string;
  ref: string;
  matter_id: string;
  proceeding_id: string | null;
  title: string;
  category: string;
  classification: "internal" | "confidential" | "privileged";
  author: string | null;
  source: string | null;
  received_date: string | null;
  retention_class: string;
  current_version: number;
  disposed_at: string | null;
  disposal_reason: string | null;
  created_at: string;
  versions: DocVersion[];
  custody: CustodyEvent[];
  held: boolean;
}

export interface LegalHold {
  id: string;
  ref: string;
  matter_id: string;
  matter_ref: string;
  matter_title: string;
  document_ids: string[] | null;
  reason: string;
  custodian: string;
  status: "active" | "released";
  approved_by_name: string;
  approved_at: string;
  released_by_name: string | null;
  released_at: string | null;
  release_reason: string | null;
}

export async function listHolds(matterId?: string): Promise<LegalHold[]> {
  const supabase = createClient();
  let q = supabase
    .from("legal_holds")
    .select("id, ref, matter_id, document_ids, reason, custodian, status, approved_at, released_at, release_reason, matter:legal_matters(ref, title), approver:profiles!legal_holds_approved_by_fkey(full_name, email), releaser:profiles!legal_holds_released_by_fkey(full_name, email)")
    .order("status")
    .order("approved_at", { ascending: false });
  if (matterId) q = q.eq("matter_id", matterId);
  const { data } = await q;
  return ((data ?? []) as Row[]).map((h) => ({
    ...(h as LegalHold),
    matter_ref: (one(h.matter)?.ref as string) ?? "",
    matter_title: (one(h.matter)?.title as string) ?? "",
    approved_by_name: personName(h.approver),
    released_by_name: h.releaser ? personName(h.releaser) : null,
  }));
}

/** Documents of a matter (privileged ones only for those who may work on it), with versions, custody and hold state. */
export async function listDocuments(matterId: string): Promise<LegalDocument[]> {
  const supabase = createClient();
  const [{ data }, holds] = await Promise.all([
    supabase
      .from("legal_documents")
      .select(
        "id, ref, matter_id, proceeding_id, title, category, classification, author, source, received_date, retention_class, current_version, disposed_at, disposal_reason, created_at, legal_document_versions(id, version, original_filename, mime_type, size_bytes, sha256, scan_status, note, uploaded_at, uploader:profiles!legal_document_versions_uploaded_by_fkey(full_name, email)), legal_custody_events(id, version_id, event, detail, at, actor:profiles!legal_custody_events_actor_id_fkey(full_name, email))",
      )
      .eq("matter_id", matterId)
      .order("created_at", { ascending: false }),
    listHolds(matterId),
  ]);
  const active = holds.filter((h) => h.status === "active");
  return ((data ?? []) as Row[]).map((d) => ({
    ...(d as LegalDocument),
    versions: ((d.legal_document_versions ?? []) as Row[])
      .map((v) => ({ ...(v as DocVersion), uploaded_by_name: personName(v.uploader) }))
      .sort((a, b) => b.version - a.version),
    custody: ((d.legal_custody_events ?? []) as Row[])
      .map((c) => ({ ...(c as CustodyEvent), actor_name: c.actor ? personName(c.actor) : "System" }))
      .sort((a, b) => b.at.localeCompare(a.at)),
    held: active.some((h) => !h.document_ids || h.document_ids.includes(String(d.id))),
  }));
}

// ---------------------------------------------------------------------------
// Money, counsel, decisions, settlements (stage 4)
// ---------------------------------------------------------------------------

const num = (v: unknown) => (v == null ? null : Number(v));

export interface Exposure {
  id: string; matter_id: string; assessed_on: string; currency: string;
  claim_amount: number; counterclaim_amount: number; low_amount: number; base_amount: number; high_amount: number;
  probability_pct: number | null; rationale: string; fx_rate: number | null; fx_date: string | null; fx_source: string | null;
  status: "draft" | "approved"; assessed_by: string; assessed_by_name: string; approved_by_name: string | null; approved_at: string | null;
}
export interface Provision {
  id: string; matter_id: string; review_date: string; currency: string; provision_amount: number; contingent: string;
  accounting_ref: string | null; rationale: string; fx_rate: number | null; fx_date: string | null; fx_source: string | null;
  status: "draft" | "approved"; prepared_by: string; prepared_by_name: string; approved_by_name: string | null; approved_at: string | null;
}
export interface Firm { id: string; name: string; contacts: string | null; specializations: string | null; conflict_declared: boolean; conflict_note: string | null; active: boolean }
export interface Engagement {
  id: string; matter_id: string; firm_id: string; firm_name: string; lead_counsel: string | null; terms: string | null;
  start_date: string; end_date: string | null; currency: string; budget_amount: number | null; fee_cap: number | null;
  conflict_status: string; status: "active" | "ended"; rating: number | null; evaluation: string | null;
}
export interface Cost {
  id: string; matter_id: string; engagement_id: string | null; kind: string; txn_date: string; currency: string; amount: number;
  fx_rate: number | null; fx_date: string | null; fx_source: string | null; ledger_ref: string | null; description: string | null;
  reconciled_by_name: string | null; reconciled_at: string | null; created_by: string;
}
export interface Decision {
  id: string; matter_id: string; proceeding_id: string | null; document_id: string | null; decided_on: string; decision_type: string; outcome: string;
  summary: string; currency: string | null; amount_awarded: number | null; costs_awarded: number | null; award_direction: string | null;
  served_on: string | null; finality: string; appeal_assessment: string | null;
}
export interface Settlement {
  id: string; matter_id: string; proposed_on: string; direction: string; currency: string | null; amount: number | null; terms: string;
  authority: string; expires_on: string | null; status: string; proposed_by: string; proposed_by_name: string;
  approved_by_name: string | null; approved_at: string | null; decision_note: string | null;
}
export interface Obligation {
  id: string; matter_id: string; decision_id: string | null; settlement_id: string | null; kind: string; description: string;
  currency: string | null; amount: number | null; due_date: string | null; status: string; evidence_note: string | null;
  completed_at: string | null; reconciled_by_name: string | null; reconciled_at: string | null;
}

export interface MatterMoney {
  exposures: Exposure[]; provisions: Provision[]; engagements: Engagement[]; costs: Cost[];
  decisions: Decision[]; settlements: Settlement[]; obligations: Obligation[];
}

const NUMS = ["claim_amount", "counterclaim_amount", "low_amount", "base_amount", "high_amount", "provision_amount", "amount", "budget_amount", "fee_cap", "amount_awarded", "costs_awarded", "fx_rate"];
const fixNums = <T,>(r: Row): T => {
  const o: Row = { ...r };
  for (const k of NUMS) if (k in o) o[k] = num(o[k]);
  return o as T;
};

/** Everything financial on matters (one matter, or all the user's finance view covers). */
export async function getMoney(matterId?: string): Promise<MatterMoney> {
  const supabase = createClient();
  const f = (q: any) => (matterId ? q.eq("matter_id", matterId) : q);
  const [ex, pr, en, co, de, se, ob] = await Promise.all([
    f(supabase.from("legal_exposures").select("*, a:profiles!legal_exposures_assessed_by_fkey(full_name, email), b:profiles!legal_exposures_approved_by_fkey(full_name, email)")).order("assessed_on", { ascending: false }),
    f(supabase.from("legal_provisions").select("*, a:profiles!legal_provisions_prepared_by_fkey(full_name, email), b:profiles!legal_provisions_approved_by_fkey(full_name, email)")).order("review_date", { ascending: false }),
    f(supabase.from("legal_engagements").select("*, firm:legal_firms(name)")).order("start_date", { ascending: false }),
    f(supabase.from("legal_costs").select("*, r:profiles!legal_costs_reconciled_by_fkey(full_name, email)")).order("txn_date", { ascending: false }),
    f(supabase.from("legal_decisions").select("*")).order("decided_on", { ascending: false }),
    f(supabase.from("legal_settlements").select("*, a:profiles!legal_settlements_proposed_by_fkey(full_name, email), b:profiles!legal_settlements_approved_by_fkey(full_name, email)")).order("proposed_on", { ascending: false }),
    f(supabase.from("legal_obligations").select("*, r:profiles!legal_obligations_reconciled_by_fkey(full_name, email)")).order("due_date", { ascending: true, nullsFirst: false }),
  ]);
  const rows = (x: { data: unknown }) => (x.data ?? []) as Row[];
  return {
    exposures: rows(ex).map((r) => ({ ...fixNums<Exposure>(r), assessed_by_name: personName(r.a), approved_by_name: r.b ? personName(r.b) : null })),
    provisions: rows(pr).map((r) => ({ ...fixNums<Provision>(r), prepared_by_name: personName(r.a), approved_by_name: r.b ? personName(r.b) : null })),
    engagements: rows(en).map((r) => ({ ...fixNums<Engagement>(r), firm_name: (one(r.firm)?.name as string) ?? "—" })),
    costs: rows(co).map((r) => ({ ...fixNums<Cost>(r), reconciled_by_name: r.r ? personName(r.r) : null })),
    decisions: rows(de).map((r) => fixNums<Decision>(r)),
    settlements: rows(se).map((r) => ({ ...fixNums<Settlement>(r), proposed_by_name: personName(r.a), approved_by_name: r.b ? personName(r.b) : null })),
    obligations: rows(ob).map((r) => ({ ...fixNums<Obligation>(r), reconciled_by_name: r.r ? personName(r.r) : null })),
  };
}

export async function listFirms(): Promise<Firm[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_firms").select("id, name, contacts, specializations, conflict_declared, conflict_note, active").order("name");
  return (data ?? []) as Firm[];
}

/** Matters whose money the user may see (reference and title only — no strategy). */
export async function financeMatters(): Promise<{ id: string; ref: string; title: string; stage: Stage; risk_rating: Risk; category: string; officer: string }[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_finance_matters");
  return (data ?? []) as { id: string; ref: string; title: string; stage: Stage; risk_rating: Risk; category: string; officer: string }[];
}

/** Management indicators computed by the database after applying access (null when not allowed). */
export async function getKpis(f: { from: string; to: string; category?: string; department?: string }): Promise<import("./reports").Kpis | null> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("legal_portfolio_kpis", { p_from: f.from, p_to: f.to, p_category: f.category ?? null, p_department: f.department ?? null });
  if (error || !data) return null;
  return data as import("./reports").Kpis;
}

// ---------------------------------------------------------------------------
// Advisory requests and powers of attorney (Release 2)
// ---------------------------------------------------------------------------

export interface AdviceRequest {
  id: string; ref: string; title: string; category: string; department: string | null; urgency: string;
  requested_outcome: string; details: string | null; contract_ref: string | null; contract_version: string | null;
  confidentiality: Confidentiality; status: string; requester_id: string; requester_name: string;
  assignee_id: string | null; assignee_name: string | null; acknowledged_at: string | null; target_date: string | null;
  delivered_at: string | null; closed_at: string | null; satisfaction: number | null; feedback: string | null;
  matter_id: string | null; created_at: string; updated_at: string;
  counterparty: string | null; contract_type: string | null; contract_value: number | null; contract_currency: string | null;
  clearance: string | null; clearance_conditions: string | null; cleared_at: string | null;
}
export interface AdviceMessage { id: string; kind: "question" | "reply" | "note"; body: string; author_id: string; author_name: string; created_at: string }
export interface AdviceOpinion { id: string; version: number; body: string; status: "draft" | "approved"; clearance: string | null; conditions: string | null; prepared_by: string; prepared_by_name: string; approved_by_name: string | null; approved_at: string | null; created_at: string }

const ADVICE_COLUMNS = "*, requester:profiles!legal_advice_requests_requester_id_fkey(full_name, email), assignee:profiles!legal_advice_requests_assignee_id_fkey(full_name, email)";
const toAdvice = (r: Row): AdviceRequest => ({ ...(r as AdviceRequest), requester_name: personName(r.requester), assignee_name: r.assignee ? personName(r.assignee) : null });

export async function listAdvice(): Promise<AdviceRequest[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_advice_requests").select(ADVICE_COLUMNS).order("created_at", { ascending: false }).limit(2000);
  return ((data ?? []) as Row[]).map(toAdvice);
}

export async function getAdvice(id: string): Promise<(AdviceRequest & { messages: AdviceMessage[]; opinions: AdviceOpinion[] }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("legal_advice_requests").select(ADVICE_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [m, o] = await Promise.all([
    supabase.from("legal_advice_messages").select("id, kind, body, author_id, created_at, author:profiles!legal_advice_messages_author_id_fkey(full_name, email)").eq("request_id", id).order("created_at"),
    supabase
      .from("legal_advice_opinions")
      .select("id, version, body, status, clearance, conditions, prepared_by, approved_at, created_at, p:profiles!legal_advice_opinions_prepared_by_fkey(full_name, email), a:profiles!legal_advice_opinions_approved_by_fkey(full_name, email)")
      .eq("request_id", id)
      .order("version", { ascending: false }),
  ]);
  return {
    ...toAdvice(data as Row),
    messages: ((m.data ?? []) as Row[]).map((x) => ({ ...(x as AdviceMessage), author_name: personName(x.author) })),
    opinions: ((o.data ?? []) as Row[]).map((x) => ({ ...(x as AdviceOpinion), prepared_by_name: personName(x.p), approved_by_name: x.a ? personName(x.a) : null })),
  };
}

export interface PowerOfAttorney {
  id: string; ref: string; holder_name: string; holder_id: string | null; grantor: string; scope: string; limits: string | null;
  issued_on: string; expires_on: string | null; status: "active" | "revoked"; revoked_on: string | null; revoke_reason: string | null; document_ref: string | null;
}

export async function listPowers(): Promise<PowerOfAttorney[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_powers").select("id, ref, holder_name, holder_id, grantor, scope, limits, issued_on, expires_on, status, revoked_on, revoke_reason, document_ref").order("status").order("expires_on", { ascending: true, nullsFirst: false });
  return (data ?? []) as PowerOfAttorney[];
}

// ---------------------------------------------------------------------------
// Files outside matters, corporate secretariat, reference library
// ---------------------------------------------------------------------------

export interface LegalFile { id: string; container: string; container_id: string; original_filename: string; size_bytes: number; sha256: string; shared: boolean; note: string | null; uploaded_by_name: string; uploaded_at: string }

export async function listFiles(container: "advice" | "corporate" | "library" | "claim" | "correspondence", ids?: string[]): Promise<LegalFile[]> {
  const supabase = createClient();
  let q = supabase
    .from("legal_files")
    .select("id, container, container_id, original_filename, size_bytes, sha256, shared, note, uploaded_at, u:profiles!legal_files_uploaded_by_fkey(full_name, email)")
    .eq("container", container)
    .order("uploaded_at", { ascending: false });
  if (ids) q = ids.length ? q.in("container_id", ids) : q.eq("container_id", "00000000-0000-0000-0000-000000000000");
  const { data } = await q;
  return ((data ?? []) as Row[]).map((f) => ({ ...(f as LegalFile), uploaded_by_name: personName(f.u) }));
}

export interface LegalEntity { id: string; name: string; registration_no: string | null; jurisdiction: string | null; incorporated_on: string | null; registered_office: string | null; share_capital: string | null; notes: string | null; active: boolean }
export interface CorporateRecord { id: string; ref: string; entity_id: string; kind: string; title: string; record_date: string | null; status: string; restricted: boolean; summary: string | null; filing_due: string | null; filed_on: string | null; filing_ref: string | null }

export async function listEntities(): Promise<LegalEntity[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_entities").select("*").order("name");
  return (data ?? []) as LegalEntity[];
}

export async function listCorporate(): Promise<CorporateRecord[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_corporate_records").select("id, ref, entity_id, kind, title, record_date, status, restricted, summary, filing_due, filed_on, filing_ref").order("record_date", { ascending: false, nullsFirst: true });
  return (data ?? []) as CorporateRecord[];
}

export interface LibraryItem { id: string; ref: string; kind: string; title: string; jurisdiction: string | null; source_ref: string | null; version_label: string; effective_date: string | null; status: string; supersedes_id: string | null; summary: string | null; tags: string[]; created_at: string }

export async function listLibrary(): Promise<LibraryItem[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_library_items").select("id, ref, kind, title, jurisdiction, source_ref, version_label, effective_date, status, supersedes_id, summary, tags, created_at").order("title").order("created_at", { ascending: false });
  return (data ?? []) as LibraryItem[];
}

// ---------------------------------------------------------------------------
// Pre-litigation claims, correspondence, contract comments, arbitration,
// recovery, knowledge
// ---------------------------------------------------------------------------

export interface Claim {
  id: string; ref: string; direction: string; kind: string; title: string; counterparty: string; party_id: string | null; summary: string | null;
  received_on: string; response_due: string | null; currency: string | null; amount_claimed: number | null; department: string | null;
  officer_id: string; officer_name: string; risk_rating: Risk; confidentiality: Confidentiality; status: string; outcome: string | null;
  closed_on: string | null; matter_id: string | null; matter_ref: string | null; created_by: string | null; created_at: string; updated_at: string;
}
export interface ClaimEvent { id: string; kind: string; event_date: string; body: string; currency: string | null; amount: number | null; created_by_name: string; created_at: string }

const CLAIM_COLUMNS = "*, officer:profiles!legal_claims_officer_id_fkey(full_name, email), matter:legal_matters(ref)";
const toClaim = (r: Row): Claim => ({ ...(r as Claim), amount_claimed: num(r.amount_claimed), officer_name: personName(r.officer), matter_ref: (one(r.matter)?.ref as string) ?? null });

export async function listClaims(): Promise<Claim[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_claims").select(CLAIM_COLUMNS).order("received_on", { ascending: false }).order("ref", { ascending: false }).limit(5000);
  return ((data ?? []) as Row[]).map(toClaim);
}

export async function getClaim(id: string): Promise<(Claim & { events: ClaimEvent[] }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("legal_claims").select(CLAIM_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: ev } = await supabase
    .from("legal_claim_events")
    .select("id, kind, event_date, body, currency, amount, created_at, author:profiles!legal_claim_events_created_by_fkey(full_name, email)")
    .eq("claim_id", id)
    .order("event_date", { ascending: false })
    .order("created_at", { ascending: false });
  return { ...toClaim(data as Row), events: ((ev ?? []) as Row[]).map((e) => ({ ...(e as ClaimEvent), amount: num(e.amount), created_by_name: personName(e.author) })) };
}

export interface Letter {
  id: string; ref: string; direction: "incoming" | "outgoing"; channel: string; correspondent: string; subject: string; summary: string | null;
  letter_date: string | null; logged_on: string; their_ref: string | null; response_due: string | null; responded_on: string | null;
  reply_to_id: string | null; reply_to_ref: string | null; matter_id: string | null; matter_ref: string | null; claim_id: string | null; claim_ref: string | null;
  handled_by: string | null; handled_by_name: string | null; proof_of_delivery: string | null; delivered_on: string | null;
  confidentiality: Confidentiality; status: string; created_by: string | null; created_by_name: string; created_at: string;
}

const LETTER_COLUMNS =
  "*, h:profiles!legal_correspondence_handled_by_fkey(full_name, email), c:profiles!legal_correspondence_created_by_fkey(full_name, email), matter:legal_matters(ref), claim:legal_claims(ref)";
const toLetter = (r: Row): Letter => ({
  ...(r as Letter),
  handled_by_name: r.h ? personName(r.h) : null,
  created_by_name: personName(r.c),
  matter_ref: (one(r.matter)?.ref as string) ?? null,
  claim_ref: (one(r.claim)?.ref as string) ?? null,
  reply_to_ref: null,
});

/** The reference of the letters these ones answer (only those the user may see). */
async function withReplyRefs(rows: Letter[]): Promise<Letter[]> {
  const ids = [...new Set(rows.map((r) => r.reply_to_id).filter(Boolean))] as string[];
  if (!ids.length) return rows;
  const supabase = createClient();
  const { data } = await supabase.from("legal_correspondence").select("id, ref").in("id", ids);
  const refs = new Map(((data ?? []) as Row[]).map((d) => [String(d.id), String(d.ref)]));
  return rows.map((r) => ({ ...r, reply_to_ref: r.reply_to_id ? refs.get(r.reply_to_id) ?? null : null }));
}

export async function listLetters(f: { matterId?: string; claimId?: string } = {}): Promise<Letter[]> {
  const supabase = createClient();
  let q = supabase.from("legal_correspondence").select(LETTER_COLUMNS).order("logged_on", { ascending: false }).order("ref", { ascending: false }).limit(5000);
  if (f.matterId) q = q.eq("matter_id", f.matterId);
  if (f.claimId) q = q.eq("claim_id", f.claimId);
  const { data } = await q;
  return withReplyRefs(((data ?? []) as Row[]).map(toLetter));
}

export async function getLetter(id: string): Promise<(Letter & { replies: Letter[] }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("legal_correspondence").select(LETTER_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: rep } = await supabase.from("legal_correspondence").select(LETTER_COLUMNS).eq("reply_to_id", id).order("logged_on");
  const [main] = await withReplyRefs([toLetter(data as Row)]);
  return { ...main, replies: ((rep ?? []) as Row[]).map(toLetter) };
}

export interface ContractComment {
  id: string; clause_ref: string; original_text: string | null; comment: string; proposed_text: string | null; severity: string;
  status: string; resolution_note: string | null; author_name: string; created_at: string;
}

export async function listContractComments(requestId: string): Promise<ContractComment[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("legal_contract_comments")
    .select("id, clause_ref, original_text, comment, proposed_text, severity, status, resolution_note, created_at, a:profiles!legal_contract_comments_author_id_fkey(full_name, email)")
    .eq("request_id", requestId)
    .order("created_at");
  return ((data ?? []) as Row[]).map((c) => ({ ...(c as ContractComment), author_name: personName(c.a) }));
}

export interface Arbitrator {
  id: string; proceeding_id: string | null; name: string; role: string; appointed_by: string; nominated_on: string | null; confirmed_on: string | null;
  nationality: string | null; contact: string | null; status: string; challenge_note: string | null; conflict_checked: boolean; conflict_note: string | null;
  fee_arrangement: string | null; notes: string | null;
}

export async function listArbitrators(matterId: string): Promise<Arbitrator[]> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_arbitrators").select("*").eq("matter_id", matterId).order("created_at");
  return (data ?? []) as Arbitrator[];
}

export interface RecoveryAction {
  id: string; matter_id: string; decision_id: string | null; obligation_id: string | null; action: string; action_date: string; agent: string | null;
  status: string; currency: string | null; amount_recovered: number | null; cost_amount: number | null; note: string | null; created_by_name: string;
}

export async function listRecovery(matterId?: string): Promise<RecoveryAction[]> {
  const supabase = createClient();
  let q = supabase.from("legal_recovery_actions").select("*, a:profiles!legal_recovery_actions_created_by_fkey(full_name, email)").order("action_date", { ascending: false });
  if (matterId) q = q.eq("matter_id", matterId);
  const { data } = await q;
  return ((data ?? []) as Row[]).map((r) => ({ ...(r as RecoveryAction), amount_recovered: num(r.amount_recovered), cost_amount: num(r.cost_amount), created_by_name: personName(r.a) }));
}

export interface Lesson {
  id: string; ref: string; matter_id: string | null; matter_ref: string | null; claim_id: string | null; title: string; category: string | null; matter_type: string | null;
  outcome: string | null; context: string | null; lesson: string; recommendation: string | null; tags: string[]; status: string;
  author_id: string; author_name: string; published_by_name: string | null; published_at: string | null; created_at: string;
}

export async function listLessons(): Promise<Lesson[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("legal_lessons")
    .select("*, a:profiles!legal_lessons_author_id_fkey(full_name, email), p:profiles!legal_lessons_published_by_fkey(full_name, email), matter:legal_matters(ref)")
    .order("created_at", { ascending: false })
    .limit(2000);
  return ((data ?? []) as Row[]).map((l) => ({ ...(l as Lesson), author_name: personName(l.a), published_by_name: l.p ? personName(l.p) : null, matter_ref: (one(l.matter)?.ref as string) ?? null }));
}

export interface OutcomeStat { category: string; matter_type: string; outcome: string; matters: number; avg_days: number | null }

export async function outcomeStats(): Promise<OutcomeStat[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_outcome_stats");
  return ((data ?? []) as Row[]).map((r) => ({ category: String(r.category), matter_type: String(r.matter_type), outcome: String(r.outcome), matters: Number(r.matters), avg_days: num(r.avg_days) }));
}
