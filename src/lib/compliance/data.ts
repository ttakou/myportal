import "server-only";
import { createClient } from "@/lib/supabase/server";

/**
 * MyCompliance loaders. Every read runs as the signed-in user: the database
 * returns only what the user's grants and departments allow.
 */

type Row = Record<string, any>;
const one = (x: unknown) => (Array.isArray(x) ? x[0] : x) as Row | null;
const personName = (p: unknown) => {
  const r = one(p);
  return r ? String(r.full_name || r.email || "—") : "—";
};
const num = (v: unknown) => (v == null ? null : Number(v));
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export interface CmpSettings {
  departments: string[];
  categories: string[];
  entities: string[];
  assets: string[];
  reminderDays: number[];
  dueSoonDays: number;
  horizonMonths: number;
  autoExceptionAfterDays: number;
  autoExceptionSeverities: string[];
  categoryReminders: Record<string, number[]>;
  retentionYears: number;
  ethicsReviewDays: number;
}

export async function getSettings(): Promise<CmpSettings> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_settings").select("*").maybeSingle();
  return {
    departments: (data?.departments as string[]) ?? [],
    categories: (data?.categories as string[]) ?? [],
    entities: (data?.entities as string[]) ?? [],
    assets: (data?.assets as string[]) ?? [],
    reminderDays: (data?.reminder_days as number[]) ?? [90, 60, 30, 15, 7, 3, 1],
    dueSoonDays: (data?.due_soon_days as number) ?? 30,
    horizonMonths: (data?.horizon_months as number) ?? 12,
    autoExceptionAfterDays: (data?.auto_exception_after_days as number) ?? 7,
    autoExceptionSeverities: (data?.auto_exception_severities as string[]) ?? ["high", "critical"],
    categoryReminders: (data?.category_reminders as Record<string, number[]>) ?? {},
    retentionYears: (data?.retention_years as number) ?? 10,
    ethicsReviewDays: (data?.ethics_review_days as number) ?? 14,
  };
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------
export interface Source {
  id: string; ref: string; source_type: string; title: string; jurisdiction: string | null; authority: string | null; citation: string | null;
  version_label: string; effective_date: string | null; status: string; supersedes_id: string | null; applicability: string;
  interpretation: string | null; validated_by_name: string | null; validated_at: string | null; summary: string | null; created_at: string;
}
export interface Clause { id: string; source_id: string; clause_ref: string; text: string | null; summary: string | null }

const SOURCE_COLUMNS = "*, v:profiles!cmp_sources_validated_by_fkey(full_name, email)";
const toSource = (r: Row): Source => ({ ...(r as Source), validated_by_name: r.v ? personName(r.v) : null });

export async function listSources(): Promise<Source[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_sources").select(SOURCE_COLUMNS).order("status").order("title").limit(5000);
  return ((data ?? []) as Row[]).map(toSource);
}

export async function getSource(id: string): Promise<(Source & { clauses: (Clause & { obligations: { id: string; ref: string; title: string; status: string }[] })[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_sources").select(SOURCE_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: cl } = await supabase
    .from("cmp_source_clauses")
    .select("id, source_id, clause_ref, text, summary, links:cmp_obligation_clauses(obligation:cmp_obligations(id, ref, title, status))")
    .eq("source_id", id)
    .order("clause_ref");
  return {
    ...toSource(data as Row),
    clauses: ((cl ?? []) as Row[]).map((c) => ({
      ...(c as Clause),
      obligations: ((c.links ?? []) as Row[]).map((l) => one(l.obligation)).filter(Boolean) as { id: string; ref: string; title: string; status: string }[],
    })),
  };
}

/** Clauses of current sources, for linking to an obligation. */
export async function listClauseOptions(): Promise<{ id: string; label: string; validated: boolean }[]> {
  const supabase = createClient();
  const { data } = await supabase
    .from("cmp_source_clauses")
    .select("id, clause_ref, source:cmp_sources(ref, title, status, applicability, validated_at)")
    .order("clause_ref")
    .limit(5000);
  return ((data ?? []) as Row[])
    .map((c) => ({ c, s: one(c.source) }))
    .filter(({ s }) => s && s.status === "current")
    .map(({ c, s }) => ({
      id: String(c.id),
      label: `${s!.ref} · ${s!.title} — ${c.clause_ref}`,
      validated: !!s!.validated_at && ["applicable", "partially_applicable"].includes(String(s!.applicability)),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------------------
// Obligations
// ---------------------------------------------------------------------------
export interface Obligation {
  id: string; ref: string; title: string; description: string | null; category: string; entity: string | null; asset: string | null;
  department: string; authority: string | null; owner_id: string | null; deputy_id: string | null; reviewer_id: string | null;
  owner_name: string | null; deputy_name: string | null; reviewer_name: string | null;
  frequency: string; first_due: string | null; effective_from: string | null; effective_to: string | null; evidence_criteria: string | null;
  severity: string; mandatory: boolean; exposure_amount: number | null; exposure_currency: string | null; status: string; version: number; permit_id: string | null;
  approved_by_name: string | null; approved_at: string | null; review_required: boolean; review_reason: string | null; status_reason: string | null;
  created_by: string | null; created_at: string; updated_at: string;
}

const OBL_COLUMNS =
  "*, o:profiles!cmp_obligations_owner_id_fkey(full_name, email), d:profiles!cmp_obligations_deputy_id_fkey(full_name, email), r:profiles!cmp_obligations_reviewer_id_fkey(full_name, email), a:profiles!cmp_obligations_approved_by_fkey(full_name, email)";
const toObligation = (x: Row): Obligation => ({
  ...(x as Obligation),
  exposure_amount: num(x.exposure_amount),
  owner_name: x.o ? personName(x.o) : null,
  deputy_name: x.d ? personName(x.d) : null,
  reviewer_name: x.r ? personName(x.r) : null,
  approved_by_name: x.a ? personName(x.a) : null,
});

export async function listObligations(): Promise<Obligation[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_obligations").select(OBL_COLUMNS).order("ref", { ascending: false }).limit(5000);
  return ((data ?? []) as Row[]).map(toObligation);
}

export interface Occurrence {
  id: string; obligation_id: string; version: number; period_key: string; period_label: string; original_due: string; due_date: string;
  status: string; completed_on: string | null; completed_late: boolean | null; verified_by_name: string | null; verified_at: string | null; note: string | null;
}

export interface ObligationDetail extends Obligation {
  clauses: { link_id: string; clause_id: string; clause_ref: string; text: string | null; source_id: string; source_ref: string; source_title: string; source_status: string; validated: boolean }[];
  versions: { version: number; approved_at: string; approved_by_name: string | null }[];
  occurrences: Occurrence[];
}

export async function getObligation(id: string): Promise<ObligationDetail | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_obligations").select(OBL_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [cl, ve, oc] = await Promise.all([
    supabase.from("cmp_obligation_clauses").select("id, clause:cmp_source_clauses(id, clause_ref, text, source:cmp_sources(id, ref, title, status, applicability, validated_at))").eq("obligation_id", id),
    supabase.from("cmp_obligation_versions").select("version, approved_at, a:profiles!cmp_obligation_versions_approved_by_fkey(full_name, email)").eq("obligation_id", id).order("version", { ascending: false }),
    supabase.from("cmp_occurrences").select("*, v:profiles!cmp_occurrences_verified_by_fkey(full_name, email)").eq("obligation_id", id).order("original_due"),
  ]);
  return {
    ...toObligation(data as Row),
    clauses: ((cl.data ?? []) as Row[]).map((l) => {
      const c = one(l.clause) ?? {};
      const s = one(c.source) ?? {};
      return {
        link_id: String(l.id),
        clause_id: String(c.id),
        clause_ref: String(c.clause_ref ?? ""),
        text: (c.text as string) ?? null,
        source_id: String(s.id ?? ""),
        source_ref: String(s.ref ?? ""),
        source_title: String(s.title ?? ""),
        source_status: String(s.status ?? ""),
        validated: !!s.validated_at && ["applicable", "partially_applicable"].includes(String(s.applicability)),
      };
    }),
    versions: ((ve.data ?? []) as Row[]).map((v) => ({ version: Number(v.version), approved_at: String(v.approved_at), approved_by_name: v.a ? personName(v.a) : null })),
    occurrences: ((oc.data ?? []) as Row[]).map((o) => ({ ...(o as Occurrence), verified_by_name: o.v ? personName(o.v) : null })),
  };
}

// ---------------------------------------------------------------------------
// Occurrences (calendar, workspace)
// ---------------------------------------------------------------------------
export interface OccurrenceRow extends Occurrence {
  obligation_ref: string; obligation_title: string; department: string; severity: string; category: string;
  owner_id: string | null; deputy_id: string | null; reviewer_id: string | null; owner_name: string | null;
}

export async function listOccurrences(f: { from?: string; to?: string } = {}): Promise<OccurrenceRow[]> {
  const supabase = createClient();
  let q = supabase
    .from("cmp_occurrences")
    .select("*, v:profiles!cmp_occurrences_verified_by_fkey(full_name, email), ob:cmp_obligations!cmp_occurrences_obligation_id_fkey!inner(ref, title, department, severity, category, owner_id, deputy_id, reviewer_id, status, o:profiles!cmp_obligations_owner_id_fkey(full_name, email))")
    .order("due_date")
    .limit(10000);
  if (f.from) q = q.gte("due_date", f.from);
  if (f.to) q = q.lte("due_date", f.to);
  const { data } = await q;
  return ((data ?? []) as Row[]).map((o) => {
    const ob = one(o.ob) ?? {};
    return {
      ...(o as Occurrence),
      verified_by_name: o.v ? personName(o.v) : null,
      obligation_ref: String(ob.ref ?? ""),
      obligation_title: String(ob.title ?? ""),
      department: String(ob.department ?? ""),
      severity: String(ob.severity ?? "medium"),
      category: String(ob.category ?? ""),
      owner_id: (ob.owner_id as string) ?? null,
      deputy_id: (ob.deputy_id as string) ?? null,
      reviewer_id: (ob.reviewer_id as string) ?? null,
      owner_name: ob.o ? personName(ob.o) : null,
    };
  });
}

export interface CmpFile { id: string; kind: "file" | "link"; original_filename: string | null; size_bytes: number | null; sha256: string | null; link_url: string | null; reference: string | null; uploaded_by_name: string; uploaded_at: string }
export interface Submission {
  id: string; note: string | null; status: string; submitted_by: string; submitted_by_name: string; submitted_at: string;
  decided_by_name: string | null; decided_at: string | null; decision_reason: string | null; files: CmpFile[];
}

export async function getOccurrence(id: string): Promise<(OccurrenceRow & { obligation: Obligation; submissions: Submission[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_occurrences").select("*, v:profiles!cmp_occurrences_verified_by_fkey(full_name, email)").eq("id", id).maybeSingle();
  if (!data) return null;
  const [{ data: ob }, { data: subs }] = await Promise.all([
    supabase.from("cmp_obligations").select(OBL_COLUMNS).eq("id", data.obligation_id).maybeSingle(),
    supabase
      .from("cmp_submissions")
      .select("*, s:profiles!cmp_submissions_submitted_by_fkey(full_name, email), d:profiles!cmp_submissions_decided_by_fkey(full_name, email)")
      .eq("occurrence_id", id)
      .order("submitted_at", { ascending: false }),
  ]);
  if (!ob) return null;
  const subIds = ((subs ?? []) as Row[]).map((s) => String(s.id));
  const files = subIds.length ? await listFiles("submission", subIds) : [];
  const o = toObligation(ob as Row);
  return {
    ...(data as Occurrence),
    verified_by_name: data.v ? personName(data.v) : null,
    obligation_ref: o.ref,
    obligation_title: o.title,
    department: o.department,
    severity: o.severity,
    category: o.category,
    owner_id: o.owner_id,
    deputy_id: o.deputy_id,
    reviewer_id: o.reviewer_id,
    owner_name: o.owner_name,
    obligation: o,
    submissions: ((subs ?? []) as Row[]).map((s) => ({
      ...(s as Submission),
      submitted_by_name: personName(s.s),
      decided_by_name: s.d ? personName(s.d) : null,
      files: files.filter((f) => f.container_id === s.id),
    })),
  };
}

export async function listFiles(container: "submission" | "source" | "assignment", ids: string[]): Promise<(CmpFile & { container_id: string })[]> {
  if (!ids.length) return [];
  const supabase = createClient();
  const { data } = await supabase
    .from("cmp_files")
    .select("id, container_id, kind, original_filename, size_bytes, sha256, link_url, reference, uploaded_at, u:profiles!cmp_files_uploaded_by_fkey(full_name, email)")
    .eq("container", container)
    .in("container_id", ids)
    .order("uploaded_at");
  return ((data ?? []) as Row[]).map((f) => ({ ...(f as CmpFile & { container_id: string }), size_bytes: num(f.size_bytes), uploaded_by_name: personName(f.u) }));
}

// ---------------------------------------------------------------------------
// People, access list, trail
// ---------------------------------------------------------------------------
export interface Member { id: string; name: string; roles: string[]; departments: string[] }

export async function listMembers(): Promise<Member[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("cmp_list_members");
  return ((data ?? []) as Row[]).map((r) => ({ id: String(r.profile_id), name: String(r.name), roles: (r.roles as string[]) ?? [], departments: (r.departments as string[]) ?? [] }));
}

export async function listPeople(): Promise<{ id: string; name: string; department: string | null }[]> {
  const supabase = createClient();
  const { data } = await supabase.from("profiles").select("id, full_name, email, department").eq("is_active", true).order("full_name").limit(5000);
  return ((data ?? []) as Row[]).map((p) => ({ id: String(p.id), name: String(p.full_name || p.email || "—"), department: (p.department as string | null) ?? null }));
}

export interface CmpRole { key: string; name: string; description: string | null; permissions: Record<string, string>; is_system: boolean; requires_mfa: boolean }
export interface CmpGrantRow { id: string; profile_id: string; name: string; role_key: string; departments: string[]; valid_until: string | null; note: string | null; granted_at: string; granted_by_name: string | null; revoked_at: string | null }

export async function getAccessAdmin(): Promise<{ roles: CmpRole[]; grants: CmpGrantRow[] }> {
  const supabase = createClient();
  const [r, g] = await Promise.all([
    supabase.from("cmp_roles").select("key, name, description, permissions, is_system, requires_mfa").order("is_system", { ascending: false }).order("name"),
    supabase
      .from("cmp_access")
      .select("id, profile_id, role_key, departments, valid_until, note, granted_at, revoked_at, p:profiles!cmp_access_profile_id_fkey(full_name, email), g:profiles!cmp_access_granted_by_fkey(full_name, email)")
      .order("granted_at", { ascending: false }),
  ]);
  return {
    roles: (r.data ?? []) as CmpRole[],
    grants: ((g.data ?? []) as Row[]).map((x) => ({ ...(x as CmpGrantRow), name: personName(x.p), granted_by_name: x.g ? personName(x.g) : null })),
  };
}

export interface TrailEntry { id: number; at: string; actor: string; event: string; entity: string; entity_id: string | null; ref: string | null; detail: string | null; before: Row | null; after: Row | null }
export const TRAIL_PAGE = 100;

export async function getTrail(f: { event?: string; entity?: string; q?: string; page?: number }): Promise<{ rows: TrailEntry[]; more: boolean }> {
  const supabase = createClient();
  const page = Math.max(0, f.page ?? 0);
  let q = supabase
    .from("cmp_audit_events")
    .select("id, at, actor_id, event, entity, entity_id, ref, detail, before, after")
    .order("at", { ascending: false })
    .order("id", { ascending: false })
    .range(page * TRAIL_PAGE, page * TRAIL_PAGE + TRAIL_PAGE);
  if (f.event) q = q.eq("event", f.event);
  if (f.entity) q = q.eq("entity", f.entity);
  if (f.q) q = q.or(`ref.ilike.%${f.q.replace(/[%,()]/g, "")}%,detail.ilike.%${f.q.replace(/[%,()]/g, "")}%`);
  const { data } = await q;
  const ids = [...new Set(((data ?? []) as Row[]).map((r) => r.actor_id).filter(Boolean) as string[])];
  const { data: people } = ids.length ? await supabase.from("profiles").select("id, full_name, email").in("id", ids) : { data: [] as Row[] };
  const nameOf = new Map(((people ?? []) as Row[]).map((p) => [String(p.id), String(p.full_name || p.email || "—")]));
  const rows = ((data ?? []) as Row[]).map((r) => ({ ...(r as TrailEntry), actor: r.actor_id ? nameOf.get(String(r.actor_id)) ?? "Unknown user" : "System" }));
  return { rows: rows.slice(0, TRAIL_PAGE), more: rows.length > TRAIL_PAGE };
}

// ---------------------------------------------------------------------------
// Licenses & permits (stage 2)
// ---------------------------------------------------------------------------
export interface Permit {
  id: string; ref: string; title: string; permit_type: string; authority: string | null; permit_number: string | null; entity: string | null; asset: string | null;
  department: string; owner_id: string | null; deputy_id: string | null; owner_name: string | null; deputy_name: string | null; required: boolean;
  issue_date: string | null; expiry_date: string | null; renewal_lead_days: number; renewal_due: string | null; fees_amount: number | null; fees_currency: string | null;
  conditions: string | null; status: string; status_reason: string | null; renewed_from_id: string | null; created_at: string;
}
export interface Renewal { id: string; opened_on: string; status: string; application_date: string | null; application_ref: string | null; new_permit_id: string | null; note: string | null; opened_by_name: string | null }

const PERMIT_COLUMNS = "*, o:profiles!cmp_permits_owner_id_fkey(full_name, email), d:profiles!cmp_permits_deputy_id_fkey(full_name, email)";
const toPermit = (x: Row): Permit => ({ ...(x as Permit), fees_amount: num(x.fees_amount), owner_name: x.o ? personName(x.o) : null, deputy_name: x.d ? personName(x.d) : null });

export async function listPermits(): Promise<Permit[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_permits").select(PERMIT_COLUMNS).order("expiry_date", { ascending: true, nullsFirst: false }).limit(5000);
  return ((data ?? []) as Row[]).map(toPermit);
}

export async function getPermit(id: string): Promise<(Permit & { renewals: Renewal[]; obligations: { id: string; ref: string; title: string; status: string }[]; history: Permit[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_permits").select(PERMIT_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [rn, ob, prev, next] = await Promise.all([
    supabase.from("cmp_permit_renewals").select("*, b:profiles!cmp_permit_renewals_opened_by_fkey(full_name, email)").eq("permit_id", id).order("created_at", { ascending: false }),
    supabase.from("cmp_obligations").select("id, ref, title, status").eq("permit_id", id).order("ref"),
    data.renewed_from_id ? supabase.from("cmp_permits").select(PERMIT_COLUMNS).eq("id", data.renewed_from_id) : Promise.resolve({ data: [] as Row[] }),
    supabase.from("cmp_permits").select(PERMIT_COLUMNS).eq("renewed_from_id", id),
  ]);
  return {
    ...toPermit(data as Row),
    renewals: ((rn.data ?? []) as Row[]).map((r) => ({ ...(r as Renewal), opened_by_name: r.b ? personName(r.b) : null })),
    obligations: (ob.data ?? []) as { id: string; ref: string; title: string; status: string }[],
    history: [...((prev.data ?? []) as Row[]), ...((next.data ?? []) as Row[])].map(toPermit),
  };
}

// ---------------------------------------------------------------------------
// Non-compliance and corrective actions (stage 2)
// ---------------------------------------------------------------------------
export interface Exception {
  id: string; ref: string; title: string; description: string | null; source: string; occurrence_id: string | null; obligation_id: string | null; permit_id: string | null;
  obligation_ref: string | null; permit_ref: string | null; department: string | null; detected_on: string; severity: string; root_cause: string | null;
  actual_impact: string | null; potential_impact: string | null; containment: string | null; exposure_amount: number | null; exposure_currency: string | null;
  penalty_amount: number | null; penalty_currency: string | null; owner_id: string | null; owner_name: string | null; due_date: string | null; status: string;
  grc_ref: string | null; legal_ref: string | null; legal_referred_at: string | null; escalated_at: string | null; closure_note: string | null;
  closed_by_name: string | null; closed_at: string | null; created_at: string;
  register_item_id: string | null; asm_answer_id: string | null; grc_risk_id: string | null; grc_action_id: string | null; grc_risk_label: string | null; grc_action_label: string | null;
}
export interface CorrectiveAction {
  id: string; exception_id: string; title: string; detail: string | null; owner_id: string; owner_name: string; due_date: string; status: string;
  completion_note: string | null; completed_by: string | null; completed_by_name: string | null; completed_at: string | null;
  verified_by_name: string | null; verified_at: string | null; verification_note: string | null;
}

const EXC_COLUMNS =
  "*, o:profiles!cmp_exceptions_owner_id_fkey(full_name, email), c:profiles!cmp_exceptions_closed_by_fkey(full_name, email), ob:cmp_obligations(ref), pm:cmp_permits(ref), gr:grc_risks!cmp_exceptions_grc_risk_id_fkey(ref, title), ga:grc_actions!cmp_exceptions_grc_action_id_fkey(ref, title)";
const toException = (x: Row): Exception => ({
  ...(x as Exception),
  exposure_amount: num(x.exposure_amount),
  penalty_amount: num(x.penalty_amount),
  owner_name: x.o ? personName(x.o) : null,
  closed_by_name: x.c ? personName(x.c) : null,
  obligation_ref: (one(x.ob)?.ref as string) ?? null,
  permit_ref: (one(x.pm)?.ref as string) ?? null,
  grc_risk_label: one(x.gr) ? `${one(x.gr)?.ref} · ${one(x.gr)?.title}` : null,
  grc_action_label: one(x.ga) ? `${one(x.ga)?.ref} · ${one(x.ga)?.title}` : null,
});

export async function listExceptions(f: { occurrenceId?: string; obligationId?: string; permitId?: string; registerItemId?: string } = {}): Promise<Exception[]> {
  const supabase = createClient();
  let q = supabase.from("cmp_exceptions").select(EXC_COLUMNS).order("detected_on", { ascending: false }).order("ref", { ascending: false }).limit(5000);
  if (f.occurrenceId) q = q.eq("occurrence_id", f.occurrenceId);
  if (f.obligationId) q = q.eq("obligation_id", f.obligationId);
  if (f.permitId) q = q.eq("permit_id", f.permitId);
  if (f.registerItemId) q = q.eq("register_item_id", f.registerItemId);
  const { data } = await q;
  return ((data ?? []) as Row[]).map(toException);
}

export async function getException(id: string): Promise<(Exception & { actions: CorrectiveAction[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_exceptions").select(EXC_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: acts } = await supabase
    .from("cmp_actions")
    .select("*, o:profiles!cmp_actions_owner_id_fkey(full_name, email), c:profiles!cmp_actions_completed_by_fkey(full_name, email), v:profiles!cmp_actions_verified_by_fkey(full_name, email)")
    .eq("exception_id", id)
    .order("due_date");
  return {
    ...toException(data as Row),
    actions: ((acts ?? []) as Row[]).map((a) => ({ ...(a as CorrectiveAction), owner_name: personName(a.o), completed_by_name: a.c ? personName(a.c) : null, verified_by_name: a.v ? personName(a.v) : null })),
  };
}

export async function listMyActions(userId: string): Promise<(CorrectiveAction & { exception_ref: string })[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_actions").select("*, e:cmp_exceptions(ref)").eq("owner_id", userId).in("status", ["open", "done"]).order("due_date");
  return ((data ?? []) as Row[]).map((a) => ({ ...(a as CorrectiveAction), owner_name: "", completed_by_name: null, verified_by_name: null, exception_ref: (one(a.e)?.ref as string) ?? "" }));
}

// ---------------------------------------------------------------------------
// Due-date changes (stage 2)
// ---------------------------------------------------------------------------
export interface DueChange { id: string; occurrence_id: string; from_date: string; to_date: string; reason: string; requested_by: string; requested_by_name: string; requested_at: string; status: string; decided_by_name: string | null; decided_at: string | null; decision_note: string | null }

export async function listDueChanges(f: { occurrenceId?: string; pendingOnly?: boolean } = {}): Promise<(DueChange & { obligation_ref: string; period_label: string })[]> {
  const supabase = createClient();
  let q = supabase
    .from("cmp_due_changes")
    .select("*, r:profiles!cmp_due_changes_requested_by_fkey(full_name, email), d:profiles!cmp_due_changes_decided_by_fkey(full_name, email), oc:cmp_occurrences(period_label, ob:cmp_obligations(ref))")
    .order("requested_at", { ascending: false });
  if (f.occurrenceId) q = q.eq("occurrence_id", f.occurrenceId);
  if (f.pendingOnly) q = q.eq("status", "pending");
  const { data } = await q;
  return ((data ?? []) as Row[]).map((d) => {
    const oc = one(d.oc) ?? {};
    return { ...(d as DueChange), requested_by_name: personName(d.r), decided_by_name: d.d ? personName(d.d) : null, period_label: String(oc.period_label ?? ""), obligation_ref: String(one(oc.ob)?.ref ?? "") };
  });
}

/** Files on a permit, a non-compliance record, a PSC commitment or a contract. */
export async function listContainerFiles(container: "permit" | "exception" | "commitment" | "contract" | "register" | "assignment" | "lc_indicator" | "change" | "correspondence" | "asm_response", id: string) {
  if (!isUuid(id)) return [];
  const supabase = createClient();
  const { data } = await supabase
    .from("cmp_files")
    .select("id, container_id, kind, original_filename, size_bytes, sha256, link_url, reference, uploaded_at, u:profiles!cmp_files_uploaded_by_fkey(full_name, email)")
    .eq("container", container)
    .eq("container_id", id)
    .order("uploaded_at");
  return ((data ?? []) as Row[]).map((f) => ({ ...(f as CmpFile & { container_id: string }), size_bytes: num(f.size_bytes), uploaded_by_name: personName(f.u) }));
}

// ---------------------------------------------------------------------------
// PSC contracts and commitments (stage 3)
// ---------------------------------------------------------------------------
export interface Contract {
  id: string; ref: string; contract_type: string; name: string; contract_number: string | null; block: string | null; parties: string | null; operator: string | null;
  effective_date: string | null; expiry_date: string | null; source_id: string | null; source_ref: string | null; restricted: boolean; status: string; summary: string | null; created_at: string;
}
export interface Commitment {
  id: string; ref: string; contract_id: string; contract_ref: string; contract_name: string; clause_id: string | null; clause_ref: string | null; article: string | null;
  category: string; contract_year: number; calendar_year: number | null; title: string; description: string | null; department: string | null;
  owner_id: string | null; owner_name: string | null; due_date: string | null; unit: string | null; committed_quantity: number | null; actual_quantity: number | null;
  currency: string | null; committed_value: number | null; actual_value: number | null; approval_required: boolean; approval_ref: string | null; approved_on: string | null;
  obligation_id: string | null; obligation_ref: string | null; status: string; claimed_status: string | null; status_note: string | null;
  submitted_by: string | null; submitted_by_name: string | null; submitted_at: string | null; verified_by_name: string | null; verified_at: string | null; created_at: string;
}

const CONTRACT_COLUMNS = "*, s:cmp_sources!cmp_contracts_source_id_fkey(ref)";
const toContract = (x: Row): Contract => ({ ...(x as Contract), source_ref: one(x.s)?.ref ?? null });
const COMMITMENT_COLUMNS =
  "*, k:cmp_contracts!cmp_commitments_contract_id_fkey(ref, name), cl:cmp_source_clauses!cmp_commitments_clause_id_fkey(clause_ref), ob:cmp_obligations!cmp_commitments_obligation_id_fkey(ref), " +
  "o:profiles!cmp_commitments_owner_id_fkey(full_name, email), sb:profiles!cmp_commitments_submitted_by_fkey(full_name, email), vb:profiles!cmp_commitments_verified_by_fkey(full_name, email)";
const toCommitment = (x: Row): Commitment => ({
  ...(x as Commitment),
  contract_ref: String(one(x.k)?.ref ?? ""),
  contract_name: String(one(x.k)?.name ?? ""),
  clause_ref: one(x.cl)?.clause_ref ?? null,
  obligation_ref: one(x.ob)?.ref ?? null,
  committed_quantity: num(x.committed_quantity),
  actual_quantity: num(x.actual_quantity),
  committed_value: num(x.committed_value),
  actual_value: num(x.actual_value),
  owner_name: x.o ? personName(x.o) : null,
  submitted_by_name: x.sb ? personName(x.sb) : null,
  verified_by_name: x.vb ? personName(x.vb) : null,
});

export async function listContracts(): Promise<Contract[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_contracts").select(CONTRACT_COLUMNS).order("ref").limit(2000);
  return ((data ?? []) as Row[]).map(toContract);
}

export async function getContract(id: string): Promise<Contract | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_contracts").select(CONTRACT_COLUMNS).eq("id", id).maybeSingle();
  return data ? toContract(data as Row) : null;
}

export async function listCommitments(f: { contractId?: string } = {}): Promise<Commitment[]> {
  const supabase = createClient();
  let q = supabase.from("cmp_commitments").select(COMMITMENT_COLUMNS).order("contract_year").order("due_date", { ascending: true, nullsFirst: false }).order("ref").limit(5000);
  if (f.contractId) {
    if (!isUuid(f.contractId)) return [];
    q = q.eq("contract_id", f.contractId);
  }
  const { data } = await q;
  return ((data ?? []) as Row[]).map(toCommitment);
}

export async function getCommitment(id: string): Promise<Commitment | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_commitments").select(COMMITMENT_COLUMNS).eq("id", id).maybeSingle();
  return data ? toCommitment(data as Row) : null;
}

/** Clauses of one source (the contract's PSC text) for traceability. */
export async function listClausesOf(sourceId: string | null): Promise<{ id: string; label: string }[]> {
  if (!sourceId || !isUuid(sourceId)) return [];
  const supabase = createClient();
  const { data } = await supabase.from("cmp_source_clauses").select("id, clause_ref, summary").eq("source_id", sourceId).order("clause_ref");
  return ((data ?? []) as Row[]).map((c) => ({ id: String(c.id), label: `${c.clause_ref}${c.summary ? ` — ${String(c.summary).slice(0, 80)}` : ""}` }));
}

// ---------------------------------------------------------------------------
// Report schedules (stage 3)
// ---------------------------------------------------------------------------
export interface ReportSchedule { id: string; name: string; frequency: string; filters: Record<string, string>; recipients: string[]; active: boolean; last_sent_on: string | null; created_at: string }

export async function listReportSchedules(): Promise<ReportSchedule[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_report_schedules").select("id, name, frequency, filters, recipients, active, last_sent_on, created_at").order("created_at");
  return (data ?? []) as ReportSchedule[];
}

/** Indicators computed by the database for the reader's scope (cmp_kpis). */
export async function getKpis(f: { from: string; to: string; department: string | null; category: string | null; entity: string | null; asset: string | null; severity: string | null }) {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("cmp_kpis", { p_from: f.from, p_to: f.to, p_department: f.department, p_category: f.category, p_entity: f.entity, p_asset: f.asset, p_severity: f.severity });
  if (error || !data) return null;
  return data as import("./psc").Kpis;
}

// ---------------------------------------------------------------------------
// Domain registers (stage 4a)
// ---------------------------------------------------------------------------
export interface RegisterItem {
  id: string; ref: string; domain: string; kind: string; title: string; description: string | null; department: string;
  owner_id: string | null; owner_name: string | null; deputy_id: string | null; deputy_name: string | null;
  counterparty: string | null; counterparty_ref: string | null; agreement: string | null; contract_id: string | null; contract_ref: string | null;
  asset: string | null; equipment_ref: string | null; period_label: string | null; due_date: string | null; expiry_date: string | null;
  mandatory: boolean; severity: string; amount: number | null; currency: string | null; external_system: string | null; external_ref: string | null;
  external_as_of: string | null; legal_ref: string | null; approval_required: boolean; approval_ref: string | null; approved_on: string | null;
  outcome: string | null; obligation_id: string | null; obligation_ref: string | null; permit_id: string | null; permit_ref: string | null; restricted: boolean;
  review_flag: string | null; flag_note: string | null; flagged_at: string | null; status: string; status_note: string | null;
  submitted_by: string | null; submitted_by_name: string | null; submitted_at: string | null; verified_by_name: string | null; verified_at: string | null;
  renewed_from_id: string | null; created_at: string;
}
const REGISTER_COLUMNS =
  "*, o:profiles!cmp_register_items_owner_id_fkey(full_name, email), d:profiles!cmp_register_items_deputy_id_fkey(full_name, email), " +
  "sb:profiles!cmp_register_items_submitted_by_fkey(full_name, email), vb:profiles!cmp_register_items_verified_by_fkey(full_name, email), " +
  "k:cmp_contracts!cmp_register_items_contract_id_fkey(ref), ob:cmp_obligations!cmp_register_items_obligation_id_fkey(ref), pm:cmp_permits!cmp_register_items_permit_id_fkey(ref)";
const toRegisterItem = (x: Row): RegisterItem => ({
  ...(x as RegisterItem),
  amount: num(x.amount),
  owner_name: x.o ? personName(x.o) : null,
  deputy_name: x.d ? personName(x.d) : null,
  submitted_by_name: x.sb ? personName(x.sb) : null,
  verified_by_name: x.vb ? personName(x.vb) : null,
  contract_ref: one(x.k)?.ref ?? null,
  obligation_ref: one(x.ob)?.ref ?? null,
  permit_ref: one(x.pm)?.ref ?? null,
});

export async function listRegisterItems(domain: string): Promise<RegisterItem[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_register_items").select(REGISTER_COLUMNS).eq("domain", domain).order("ref", { ascending: false }).limit(5000);
  return ((data ?? []) as Row[]).map(toRegisterItem);
}

export async function getRegisterItem(id: string): Promise<(RegisterItem & { history: RegisterItem[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_register_items").select(REGISTER_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const row = data as Row;
  const [prev, next] = await Promise.all([
    row.renewed_from_id ? supabase.from("cmp_register_items").select(REGISTER_COLUMNS).eq("id", row.renewed_from_id) : Promise.resolve({ data: [] as Row[] }),
    supabase.from("cmp_register_items").select(REGISTER_COLUMNS).eq("renewed_from_id", id),
  ]);
  return { ...toRegisterItem(row), history: [...((prev.data ?? []) as Row[]), ...((next.data ?? []) as Row[])].map(toRegisterItem) };
}

export interface RegisterKpi { domain: string; current: number; open: number; overdue: number; expired: number; expiring_60: number; flagged: number; awaiting_verification: number }
export async function getRegisterKpis(department: string | null): Promise<RegisterKpi[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("cmp_register_kpis", { p_department: department });
  return (data ?? []) as RegisterKpi[];
}

// ---------------------------------------------------------------------------
// Corporate directives (stage 4b)
// ---------------------------------------------------------------------------
export interface Assignment {
  id: string; ref: string; source_id: string; source_ref: string; source_title: string; category: string; requirement: string; department: string;
  owner_id: string | null; owner_name: string | null; due_date: string | null; status: string; status_note: string | null;
  submitted_by: string | null; submitted_by_name: string | null; submitted_at: string | null; verified_by_name: string | null; verified_at: string | null; created_at: string;
}
const ASSIGNMENT_COLUMNS =
  "*, s:cmp_sources!cmp_directive_assignments_source_id_fkey(ref, title), o:profiles!cmp_directive_assignments_owner_id_fkey(full_name, email), " +
  "sb:profiles!cmp_directive_assignments_submitted_by_fkey(full_name, email), vb:profiles!cmp_directive_assignments_verified_by_fkey(full_name, email)";
const toAssignment = (x: Row): Assignment => ({
  ...(x as Assignment),
  source_ref: String(one(x.s)?.ref ?? ""),
  source_title: String(one(x.s)?.title ?? ""),
  owner_name: x.o ? personName(x.o) : null,
  submitted_by_name: x.sb ? personName(x.sb) : null,
  verified_by_name: x.vb ? personName(x.vb) : null,
});

export async function listAssignments(f: { sourceId?: string } = {}): Promise<Assignment[]> {
  const supabase = createClient();
  let q = supabase.from("cmp_directive_assignments").select(ASSIGNMENT_COLUMNS).order("department").order("ref").limit(5000);
  if (f.sourceId) {
    if (!isUuid(f.sourceId)) return [];
    q = q.eq("source_id", f.sourceId);
  }
  const { data } = await q;
  return ((data ?? []) as Row[]).map(toAssignment);
}

// ---------------------------------------------------------------------------
// Local content (stage 4b)
// ---------------------------------------------------------------------------
export interface LcIndicator {
  id: string; ref: string; code: string; name: string; category: string; unit: string; direction: string; definition: string; eligibility: string | null;
  data_source: string | null; clause_id: string | null; clause_ref: string | null; department: string; owner_id: string | null; owner_name: string | null;
  status: string; validated_by_name: string | null; validated_at: string | null; created_by: string | null; created_at: string;
}
export interface LcTarget { id: string; indicator_id: string; period_label: string; period_start: string | null; period_end: string | null; target: number; note: string | null }
export interface LcMeasurement {
  id: string; indicator_id: string; period_label: string; actual: number; numerator: number | null; denominator: number | null; source_ref: string | null; imported: boolean;
  status: string; submitted_by: string | null; submitted_by_name: string | null; submitted_at: string; reviewed_by_name: string | null; reviewed_at: string | null; review_note: string | null;
}
const LC_COLUMNS = "*, cl:cmp_source_clauses!cmp_lc_indicators_clause_id_fkey(clause_ref), o:profiles!cmp_lc_indicators_owner_id_fkey(full_name, email), v:profiles!cmp_lc_indicators_validated_by_fkey(full_name, email)";
const toLc = (x: Row): LcIndicator => ({ ...(x as LcIndicator), clause_ref: one(x.cl)?.clause_ref ?? null, owner_name: x.o ? personName(x.o) : null, validated_by_name: x.v ? personName(x.v) : null });
const toTarget = (x: Row): LcTarget => ({ ...(x as LcTarget), target: Number(x.target) });
const toMeasurement = (x: Row): LcMeasurement => ({
  ...(x as LcMeasurement),
  actual: Number(x.actual),
  numerator: num(x.numerator),
  denominator: num(x.denominator),
  submitted_by_name: x.sb ? personName(x.sb) : null,
  reviewed_by_name: x.rb ? personName(x.rb) : null,
});
const MEASUREMENT_COLUMNS = "*, sb:profiles!cmp_lc_measurements_submitted_by_fkey(full_name, email), rb:profiles!cmp_lc_measurements_reviewed_by_fkey(full_name, email)";

export async function listLcIndicators(): Promise<(LcIndicator & { targets: LcTarget[]; measurements: LcMeasurement[] })[]> {
  const supabase = createClient();
  const [{ data: ind }, { data: tg }, { data: ms }] = await Promise.all([
    supabase.from("cmp_lc_indicators").select(LC_COLUMNS).order("code").limit(1000),
    supabase.from("cmp_lc_targets").select("*").order("period_label").limit(10000),
    supabase.from("cmp_lc_measurements").select(MEASUREMENT_COLUMNS).order("submitted_at", { ascending: false }).limit(20000),
  ]);
  const targets = ((tg ?? []) as Row[]).map(toTarget);
  const measurements = ((ms ?? []) as Row[]).map(toMeasurement);
  return ((ind ?? []) as Row[]).map((x) => {
    const i = toLc(x);
    return { ...i, targets: targets.filter((t) => t.indicator_id === i.id), measurements: measurements.filter((m) => m.indicator_id === i.id) };
  });
}

export async function getLcIndicator(id: string): Promise<(LcIndicator & { targets: LcTarget[]; measurements: LcMeasurement[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_lc_indicators").select(LC_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [{ data: tg }, { data: ms }] = await Promise.all([
    supabase.from("cmp_lc_targets").select("*").eq("indicator_id", id).order("period_label"),
    supabase.from("cmp_lc_measurements").select(MEASUREMENT_COLUMNS).eq("indicator_id", id).order("submitted_at", { ascending: false }),
  ]);
  return { ...toLc(data as Row), targets: ((tg ?? []) as Row[]).map(toTarget), measurements: ((ms ?? []) as Row[]).map(toMeasurement) };
}

// ---------------------------------------------------------------------------
// Regulatory change (stage 4b)
// ---------------------------------------------------------------------------
export interface RegChange {
  id: string; ref: string; title: string; change_source: string | null; source_id: string | null; source_ref: string | null; previous_source_id: string | null; previous_source_ref: string | null;
  published_on: string | null; effective_date: string | null; transition_end: string | null; summary: string | null; applicability: string; impact: string | null; gap: string | null;
  department: string; owner_id: string | null; owner_name: string | null; approver_id: string | null; approver_name: string | null; status: string;
  closed_by_name: string | null; closed_at: string | null; closure_note: string | null; created_by: string | null; created_at: string;
}
export interface ChangeImpact { id: string; obligation_id: string; obligation_ref: string; obligation_title: string; obligation_version: number; obligation_status: string; version_at_link: number; review: string; note: string | null; reviewed_by_name: string | null; reviewed_at: string | null }
export interface ChangeAction { id: string; title: string; owner_id: string | null; owner_name: string | null; due_date: string | null; status: string; done_note: string | null; done_at: string | null; verified_by_name: string | null; verified_at: string | null }

const CHANGE_COLUMNS =
  "*, s:cmp_sources!cmp_reg_changes_source_id_fkey(ref), ps:cmp_sources!cmp_reg_changes_previous_source_id_fkey(ref), o:profiles!cmp_reg_changes_owner_id_fkey(full_name, email), " +
  "a:profiles!cmp_reg_changes_approver_id_fkey(full_name, email), cb:profiles!cmp_reg_changes_closed_by_fkey(full_name, email)";
const toChange = (x: Row): RegChange => ({
  ...(x as RegChange),
  source_ref: one(x.s)?.ref ?? null,
  previous_source_ref: one(x.ps)?.ref ?? null,
  owner_name: x.o ? personName(x.o) : null,
  approver_name: x.a ? personName(x.a) : null,
  closed_by_name: x.cb ? personName(x.cb) : null,
});

export async function listChanges(): Promise<(RegChange & { pending_impacts: number; open_actions: number })[]> {
  const supabase = createClient();
  const [{ data }, { data: im }, { data: ac }] = await Promise.all([
    supabase.from("cmp_reg_changes").select(CHANGE_COLUMNS).order("ref", { ascending: false }).limit(2000),
    supabase.from("cmp_change_impacts").select("change_id, review").limit(20000),
    supabase.from("cmp_change_actions").select("change_id, status").limit(20000),
  ]);
  const imps = (im ?? []) as Row[];
  const acts = (ac ?? []) as Row[];
  return ((data ?? []) as Row[]).map((x) => {
    const c = toChange(x);
    return { ...c, pending_impacts: imps.filter((i) => i.change_id === c.id && i.review === "pending").length, open_actions: acts.filter((a) => a.change_id === c.id && !["verified", "cancelled"].includes(String(a.status))).length };
  });
}

export async function getChange(id: string): Promise<(RegChange & { impacts: ChangeImpact[]; actions: ChangeAction[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_reg_changes").select(CHANGE_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [{ data: im }, { data: ac }] = await Promise.all([
    supabase.from("cmp_change_impacts").select("*, ob:cmp_obligations!cmp_change_impacts_obligation_id_fkey(ref, title, version, status), rb:profiles!cmp_change_impacts_reviewed_by_fkey(full_name, email)").eq("change_id", id).order("created_at"),
    supabase.from("cmp_change_actions").select("*, o:profiles!cmp_change_actions_owner_id_fkey(full_name, email), vb:profiles!cmp_change_actions_verified_by_fkey(full_name, email)").eq("change_id", id).order("created_at"),
  ]);
  return {
    ...toChange(data as Row),
    impacts: ((im ?? []) as Row[]).map((i) => {
      const ob = one(i.ob) ?? {};
      return { ...(i as ChangeImpact), obligation_ref: String(ob.ref ?? "(restricted)"), obligation_title: String(ob.title ?? ""), obligation_version: Number(ob.version ?? 0), obligation_status: String(ob.status ?? ""), reviewed_by_name: i.rb ? personName(i.rb) : null };
    }),
    actions: ((ac ?? []) as Row[]).map((a) => ({ ...(a as ChangeAction), owner_name: a.o ? personName(a.o) : null, verified_by_name: a.vb ? personName(a.vb) : null })),
  };
}

export async function listChangeApprovers(): Promise<{ id: string; name: string }[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("cmp_change_approvers");
  return ((data ?? []) as Row[]).map((r) => ({ id: String(r.profile_id), name: String(r.name) }));
}

// ---------------------------------------------------------------------------
// Ethics declarations and acknowledgements (stage 5)
// ---------------------------------------------------------------------------
export interface Declaration {
  id: string; ref: string; declarant_id: string; declarant_name: string; kind: string; title: string; details: string; counterparty: string | null; occurred_on: string | null;
  period_label: string | null; value_amount: number | null; value_currency: string | null; status: string; reviewer_id: string | null; reviewer_name: string | null;
  mitigation: string | null; review_date: string | null; decision_note: string | null; decided_by_name: string | null; decided_at: string | null; created_at: string;
}
const DECL_COLUMNS = "*, dp:profiles!cmp_ethics_declarations_declarant_id_fkey(full_name, email), rv:profiles!cmp_ethics_declarations_reviewer_id_fkey(full_name, email), db:profiles!cmp_ethics_declarations_decided_by_fkey(full_name, email)";
const toDecl = (x: Row): Declaration => ({ ...(x as Declaration), value_amount: num(x.value_amount), declarant_name: personName(x.dp), reviewer_name: x.rv ? personName(x.rv) : null, decided_by_name: x.db ? personName(x.db) : null });

/** Row security returns the reader's own declarations, plus those they review. */
export async function listDeclarations(f: { mineOnly?: string } = {}): Promise<Declaration[]> {
  const supabase = createClient();
  let q = supabase.from("cmp_ethics_declarations").select(DECL_COLUMNS).order("created_at", { ascending: false }).limit(5000);
  if (f.mineOnly) q = q.eq("declarant_id", f.mineOnly);
  const { data } = await q;
  return ((data ?? []) as Row[]).map(toDecl);
}
export async function getDeclaration(id: string): Promise<Declaration | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_ethics_declarations").select(DECL_COLUMNS).eq("id", id).maybeSingle();
  return data ? toDecl(data as Row) : null;
}

export interface AckCampaign { id: string; ref: string; title: string; kind: string; statement: string; departments: string[]; due_date: string | null; status: string; launched_at: string | null; created_at: string; total: number; done: number }
export async function listAckCampaigns(): Promise<AckCampaign[]> {
  const supabase = createClient();
  const [{ data: cs }, { data: acks }] = await Promise.all([
    supabase.from("cmp_ack_campaigns").select("*").order("created_at", { ascending: false }).limit(500),
    supabase.from("cmp_acknowledgements").select("campaign_id, acknowledged_at").limit(100000),
  ]);
  const a = (acks ?? []) as Row[];
  return ((cs ?? []) as Row[]).map((c) => ({ ...(c as AckCampaign), total: a.filter((x) => x.campaign_id === c.id).length, done: a.filter((x) => x.campaign_id === c.id && x.acknowledged_at).length }));
}
export async function listMyAcknowledgements(userId: string): Promise<{ id: string; acknowledged_at: string | null; training_on: string | null; campaign: { ref: string; title: string; kind: string; statement: string; due_date: string | null; status: string } }[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_acknowledgements").select("id, acknowledged_at, training_on, c:cmp_ack_campaigns!cmp_acknowledgements_campaign_id_fkey(ref, title, kind, statement, due_date, status)").eq("profile_id", userId).order("created_at", { ascending: false });
  return ((data ?? []) as Row[]).map((r) => ({ id: String(r.id), acknowledged_at: r.acknowledged_at ?? null, training_on: r.training_on ?? null, campaign: one(r.c) as never }));
}
export async function listAckPending(campaignId: string): Promise<{ name: string; department: string | null }[]> {
  if (!isUuid(campaignId)) return [];
  const supabase = createClient();
  const { data } = await supabase.from("cmp_acknowledgements").select("p:profiles!cmp_acknowledgements_profile_id_fkey(full_name, email, department)").eq("campaign_id", campaignId).is("acknowledged_at", null).limit(5000);
  return ((data ?? []) as Row[]).map((r) => ({ name: personName(r.p), department: (one(r.p)?.department as string | null) ?? null })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Assessments (stage 5)
// ---------------------------------------------------------------------------
export interface AsmTemplate { id: string; ref: string; title: string; description: string | null; status: string; created_at: string }
export interface AsmQuestion { id: string; template_id: string; ordinal: number; question: string; guidance: string | null; evidence_required: boolean; control_ref: string | null; obligation_id: string | null }
export interface AsmCampaign { id: string; ref: string; template_id: string; title: string; period_label: string; departments: string[]; opens_on: string | null; due_date: string | null; reviewer_id: string | null; reviewer_name: string | null; grc_engagement_id: string | null; grc_ref: string | null; status: string; launched_at: string | null; closed_at: string | null }
export interface AsmResponse { id: string; campaign_id: string; department: string; respondent_id: string | null; respondent_name: string | null; status: string; submitted_by: string | null; submitted_by_name: string | null; submitted_at: string | null; reviewed_by: string | null; reviewed_by_name: string | null; reviewed_at: string | null; review_note: string | null; certified_by_name: string | null; certified_at: string | null; certification: string | null }
export interface AsmAnswer { id: string; question_id: string; rating: string | null; comment: string | null; review: string; review_note: string | null }

export async function listAsmTemplates(): Promise<(AsmTemplate & { questions: number })[]> {
  const supabase = createClient();
  const [{ data }, { data: q }] = await Promise.all([supabase.from("cmp_asm_templates").select("*").order("created_at", { ascending: false }), supabase.from("cmp_asm_questions").select("template_id").limit(10000)]);
  const qs = (q ?? []) as Row[];
  return ((data ?? []) as Row[]).map((t) => ({ ...(t as AsmTemplate), questions: qs.filter((x) => x.template_id === t.id).length }));
}
export async function getAsmTemplate(id: string): Promise<(AsmTemplate & { questions: AsmQuestion[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_asm_templates").select("*").eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: q } = await supabase.from("cmp_asm_questions").select("*").eq("template_id", id).order("ordinal").order("created_at");
  return { ...(data as AsmTemplate), questions: (q ?? []) as AsmQuestion[] };
}
const CAMPAIGN_COLUMNS = "*, rv:profiles!cmp_asm_campaigns_reviewer_id_fkey(full_name, email), g:grc_engagements!cmp_asm_campaigns_grc_engagement_id_fkey(ref)";
const toCampaign = (x: Row): AsmCampaign => ({ ...(x as AsmCampaign), reviewer_name: x.rv ? personName(x.rv) : null, grc_ref: one(x.g)?.ref ?? null });
const RESPONSE_COLUMNS =
  "*, rp:profiles!cmp_asm_responses_respondent_id_fkey(full_name, email), sb:profiles!cmp_asm_responses_submitted_by_fkey(full_name, email), " +
  "rb:profiles!cmp_asm_responses_reviewed_by_fkey(full_name, email), cb:profiles!cmp_asm_responses_certified_by_fkey(full_name, email)";
const toResponse = (x: Row): AsmResponse => ({
  ...(x as AsmResponse),
  respondent_name: x.rp ? personName(x.rp) : null,
  submitted_by_name: x.sb ? personName(x.sb) : null,
  reviewed_by_name: x.rb ? personName(x.rb) : null,
  certified_by_name: x.cb ? personName(x.cb) : null,
});
export async function listAsmCampaigns(): Promise<(AsmCampaign & { responses: { id: string; department: string; status: string }[] })[]> {
  const supabase = createClient();
  const [{ data }, { data: rs }] = await Promise.all([supabase.from("cmp_asm_campaigns").select(CAMPAIGN_COLUMNS).order("created_at", { ascending: false }), supabase.from("cmp_asm_responses").select("id, campaign_id, department, status").limit(10000)]);
  const r = (rs ?? []) as Row[];
  return ((data ?? []) as Row[]).map((c) => ({ ...toCampaign(c), responses: r.filter((x) => x.campaign_id === c.id).map((x) => ({ id: String(x.id), department: String(x.department), status: String(x.status) })) }));
}
export async function getAsmCampaign(id: string): Promise<(AsmCampaign & { template: AsmTemplate | null; responses: AsmResponse[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_asm_campaigns").select(CAMPAIGN_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const [{ data: t }, { data: rs }] = await Promise.all([
    supabase.from("cmp_asm_templates").select("*").eq("id", data.template_id).maybeSingle(),
    supabase.from("cmp_asm_responses").select(RESPONSE_COLUMNS).eq("campaign_id", id).order("department"),
  ]);
  return { ...toCampaign(data as Row), template: (t as AsmTemplate) ?? null, responses: ((rs ?? []) as Row[]).map(toResponse) };
}
export async function getAsmResponse(id: string): Promise<(AsmResponse & { campaign: AsmCampaign; questions: AsmQuestion[]; answers: AsmAnswer[]; gaps: { id: string; ref: string; status: string; asm_answer_id: string }[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_asm_responses").select(RESPONSE_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const { data: c } = await supabase.from("cmp_asm_campaigns").select(CAMPAIGN_COLUMNS).eq("id", String((data as Row).campaign_id)).maybeSingle();
  if (!c) return null;
  const [{ data: q }, { data: a }] = await Promise.all([
    supabase.from("cmp_asm_questions").select("*").eq("template_id", c.template_id).order("ordinal").order("created_at"),
    supabase.from("cmp_asm_answers").select("id, question_id, rating, comment, review, review_note").eq("response_id", id),
  ]);
  const answerIds = ((a ?? []) as Row[]).map((x) => String(x.id));
  const { data: g } = answerIds.length ? await supabase.from("cmp_exceptions").select("id, ref, status, asm_answer_id").in("asm_answer_id", answerIds) : { data: [] as Row[] };
  return { ...toResponse(data as Row), campaign: toCampaign(c as Row), questions: (q ?? []) as AsmQuestion[], answers: (a ?? []) as AsmAnswer[], gaps: (g ?? []) as { id: string; ref: string; status: string; asm_answer_id: string }[] };
}
export async function listGrcEngagements(): Promise<{ id: string; label: string }[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_engagements").select("id, ref, title").order("ref", { ascending: false }).limit(500);
  return ((data ?? []) as Row[]).map((e) => ({ id: String(e.id), label: `${e.ref} · ${e.title}` }));
}
export async function listGrcRisksAndActions(): Promise<{ risks: { id: string; label: string }[]; actions: { id: string; label: string }[] }> {
  const supabase = createClient();
  const [{ data: r }, { data: a }] = await Promise.all([
    supabase.from("grc_risks").select("id, ref, title").order("ref", { ascending: false }).limit(1000),
    supabase.from("grc_actions").select("id, ref, title").order("ref", { ascending: false }).limit(1000),
  ]);
  return { risks: ((r ?? []) as Row[]).map((x) => ({ id: String(x.id), label: `${x.ref} · ${x.title}` })), actions: ((a ?? []) as Row[]).map((x) => ({ id: String(x.id), label: `${x.ref} · ${x.title}` })) };
}

// ---------------------------------------------------------------------------
// Regulatory correspondence (stage 5)
// ---------------------------------------------------------------------------
export interface Correspondence {
  id: string; ref: string; direction: string; authority: string; subject: string; summary: string | null; letter_ref: string | null; letter_date: string | null; logged_on: string;
  department: string; owner_id: string | null; owner_name: string | null; source_id: string | null; source_ref: string | null; obligation_id: string | null; obligation_ref: string | null;
  permit_id: string | null; permit_ref: string | null; reply_to_id: string | null; response_required: boolean; response_due: string | null; responded_on: string | null; status: string; restricted: boolean; created_at: string;
}
const CORR_COLUMNS =
  "*, o:profiles!cmp_correspondence_owner_id_fkey(full_name, email), s:cmp_sources!cmp_correspondence_source_id_fkey(ref), ob:cmp_obligations!cmp_correspondence_obligation_id_fkey(ref), pm:cmp_permits!cmp_correspondence_permit_id_fkey(ref)";
const toCorr = (x: Row): Correspondence => ({ ...(x as Correspondence), owner_name: x.o ? personName(x.o) : null, source_ref: one(x.s)?.ref ?? null, obligation_ref: one(x.ob)?.ref ?? null, permit_ref: one(x.pm)?.ref ?? null });
export async function listCorrespondence(): Promise<Correspondence[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_correspondence").select(CORR_COLUMNS).order("logged_on", { ascending: false }).order("ref", { ascending: false }).limit(5000);
  return ((data ?? []) as Row[]).map(toCorr);
}
export async function getCorrespondence(id: string): Promise<(Correspondence & { thread: Correspondence[] }) | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_correspondence").select(CORR_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  const row = data as Row;
  const [{ data: replies }, { data: parent }] = await Promise.all([
    supabase.from("cmp_correspondence").select(CORR_COLUMNS).eq("reply_to_id", id).order("logged_on"),
    row.reply_to_id ? supabase.from("cmp_correspondence").select(CORR_COLUMNS).eq("id", row.reply_to_id) : Promise.resolve({ data: [] as Row[] }),
  ]);
  return { ...toCorr(row), thread: [...((parent ?? []) as Row[]), ...((replies ?? []) as Row[])].map(toCorr) };
}

// ---------------------------------------------------------------------------
// Records, delegations, report versions (stage 5)
// ---------------------------------------------------------------------------
export interface RecordFile { id: string; container: string; container_id: string; kind: string; original_filename: string | null; reference: string | null; uploaded_at: string; retention_until: string | null; legal_hold: boolean; hold_reason: string | null; hold_at: string | null; disposed_at: string | null }
export async function listRecordFiles(f: { held?: boolean; disposable?: string; q?: string }): Promise<RecordFile[]> {
  const supabase = createClient();
  let q = supabase.from("cmp_files").select("id, container, container_id, kind, original_filename, reference, uploaded_at, retention_until, legal_hold, hold_reason, hold_at, disposed_at").order("uploaded_at", { ascending: false }).limit(500);
  if (f.held) q = q.eq("legal_hold", true);
  if (f.disposable) q = q.eq("legal_hold", false).is("disposed_at", null).lte("retention_until", f.disposable);
  if (f.q) q = q.or(`original_filename.ilike.%${f.q.replace(/[%,()]/g, "")}%,reference.ilike.%${f.q.replace(/[%,()]/g, "")}%`);
  const { data } = await q;
  return (data ?? []) as RecordFile[];
}
export async function listMyDelegations(): Promise<{ id: string; direction: string; person: string; role_key: string; departments: string[]; valid_until: string | null; note: string | null; granted_at: string }[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("cmp_my_delegations");
  return (data ?? []) as never;
}
export interface Snapshot { id: string; ref: string; title: string; filters: Record<string, string>; figures: Record<string, unknown>; registers: unknown[]; status: string; note: string | null; created_by: string | null; created_by_name: string | null; created_at: string; approved_by_name: string | null; approved_at: string | null }
const SNAP_COLUMNS = "*, cb:profiles!cmp_report_snapshots_created_by_fkey(full_name, email), ab:profiles!cmp_report_snapshots_approved_by_fkey(full_name, email)";
const toSnap = (x: Row): Snapshot => ({ ...(x as Snapshot), created_by_name: x.cb ? personName(x.cb) : null, approved_by_name: x.ab ? personName(x.ab) : null });
export async function listSnapshots(): Promise<Snapshot[]> {
  const supabase = createClient();
  const { data } = await supabase.from("cmp_report_snapshots").select(SNAP_COLUMNS).order("created_at", { ascending: false }).limit(200);
  return ((data ?? []) as Row[]).map(toSnap);
}
export async function getSnapshot(id: string): Promise<Snapshot | null> {
  if (!isUuid(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("cmp_report_snapshots").select(SNAP_COLUMNS).eq("id", id).maybeSingle();
  return data ? toSnap(data as Row) : null;
}
