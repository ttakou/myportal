"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { cmpLog, getCmpAccess, level, type CmpAccess, type CmpCap, type CmpLevel } from "@/lib/compliance/access";

/**
 * MyCompliance actions. Screens only offer what a person may do; the database
 * decides every case (row rules, workflow functions, guards, audit trail).
 */

type V = Record<string, string | undefined>;
type Row = Record<string, unknown>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission denied/.test(e.message) ? e.message : fallback });

async function member(): Promise<CmpAccess | null> {
  const a = await getCmpAccess();
  return a.member ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
function refresh(paths: string[] = []) {
  revalidatePath("/compliance");
  for (const p of paths) revalidatePath(p);
}

// ---------------------------------------------------------------------------
// Sources and clauses
// ---------------------------------------------------------------------------
const SOURCE_TYPES = ["law", "regulation", "decree", "order", "psc", "permit", "directive", "standard", "contract", "policy", "other"];
const APPLICABILITY = ["pending", "applicable", "partially_applicable", "not_applicable"];

export async function saveSource(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a || level(a, "sources.manage") === "none") return NOT_ALLOWED;
  const type = oneOf(v.source_type, SOURCE_TYPES);
  if (!type || clean(v.title).length < 3) return { ok: false, error: "Give the type and the title of the source." };
  const row: Row = {
    source_type: type,
    title: clean(v.title, 300),
    jurisdiction: clean(v.jurisdiction, 120) || null,
    authority: clean(v.authority, 200) || null,
    citation: clean(v.citation, 300) || null,
    version_label: clean(v.version_label, 40) || "v1",
    effective_date: date(v.effective_date),
    summary: clean(v.summary, 4000) || null,
  };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_sources").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Could not save.");
    refresh([`/compliance/sources/${id}`, "/compliance/sources"]);
    return { ok: true, id };
  }
  // A Legal validator may record the applicability decision at once.
  if (level(a, "sources.validate") !== "none" && oneOf(v.applicability, APPLICABILITY)) {
    row.applicability = v.applicability;
    row.interpretation = clean(v.interpretation, 4000) || null;
  }
  if (isUuid(v.supersedes_id)) row.supersedes_id = v.supersedes_id;
  const { data, error } = await supabase.from("cmp_sources").insert({ ...row, tenant_id: await tenantId() }).select("id").single();
  if (error || !data) return fail(error, "Could not save the source.");
  refresh(["/compliance/sources", ...(isUuid(v.supersedes_id) ? [`/compliance/sources/${v.supersedes_id}`] : [])]);
  return { ok: true, id: String(data.id) };
}

export async function validateSource(id: string, applicability: string, interpretation: string): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "sources.validate") === "none" || !isUuid(id)) return NOT_ALLOWED;
  const app = oneOf(applicability, APPLICABILITY);
  if (!app || app === "pending") return { ok: false, error: "Choose the applicability decision." };
  if (!clean(interpretation)) return { ok: false, error: "Record the interpretation / basis of the decision." };
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_sources").update({ applicability: app, interpretation: clean(interpretation, 8000) }).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Could not save.");
  refresh([`/compliance/sources/${id}`, "/compliance/sources"]);
  return { ok: true };
}

export async function repealSource(id: string): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "sources.manage") === "none" || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_sources").update({ status: "repealed" }).eq("id", id).eq("status", "current").select("id");
  if (error || !data?.length) return fail(error, "Could not mark it repealed.");
  refresh([`/compliance/sources/${id}`, "/compliance/sources"]);
  return { ok: true };
}

export async function addClause(sourceId: string, v: V): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "sources.manage") === "none" || !isUuid(sourceId)) return NOT_ALLOWED;
  if (!clean(v.clause_ref)) return { ok: false, error: "Give the clause reference (e.g. Art. 12 §2)." };
  const supabase = createClient();
  const { error } = await supabase.from("cmp_source_clauses").insert({
    tenant_id: await tenantId(),
    source_id: sourceId,
    clause_ref: clean(v.clause_ref, 120),
    text: clean(v.text, 8000) || null,
    summary: clean(v.summary, 2000) || null,
  });
  if (error) return error.code === "23505" ? { ok: false, error: "This clause is already registered on the source." } : fail(error, "Could not add the clause.");
  refresh([`/compliance/sources/${sourceId}`]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Obligations
// ---------------------------------------------------------------------------
const FREQUENCIES = ["once", "daily", "weekly", "monthly", "quarterly", "semiannual", "annual", "event"];
const SEVERITIES = ["low", "medium", "high", "critical"];

function obligationRow(v: V): { row?: Row; error?: string } {
  const frequency = oneOf(v.frequency, FREQUENCIES);
  const severity = oneOf(v.severity, SEVERITIES);
  if (clean(v.title).length < 3 || !clean(v.category) || !clean(v.department) || !frequency || !severity) return { error: "Give the title, category, department, frequency and severity." };
  const raw = clean(v.exposure_amount).replace(/[\s,]/g, "");
  const amount = raw ? Number(raw) : null;
  if (raw && !(amount !== null && Number.isFinite(amount) && amount >= 0)) return { error: "The financial exposure is not a number." };
  const ccy = clean(v.exposure_currency).toUpperCase();
  if (amount != null && !/^[A-Z]{3}$/.test(ccy)) return { error: "Give the currency of the exposure (e.g. XAF)." };
  const owner = isUuid(v.owner_id) ? v.owner_id : null;
  const deputy = isUuid(v.deputy_id) ? v.deputy_id : null;
  if (owner && deputy && owner === deputy) return { error: "The deputy must be someone other than the owner." };
  return {
    row: {
      title: clean(v.title, 300),
      description: clean(v.description, 8000) || null,
      category: clean(v.category, 120),
      entity: clean(v.entity, 120) || null,
      asset: clean(v.asset, 120) || null,
      department: clean(v.department, 80),
      authority: clean(v.authority, 200) || null,
      owner_id: owner,
      deputy_id: deputy,
      reviewer_id: isUuid(v.reviewer_id) ? v.reviewer_id : null,
      frequency,
      first_due: date(v.first_due),
      effective_from: date(v.effective_from),
      effective_to: date(v.effective_to),
      evidence_criteria: clean(v.evidence_criteria, 4000) || null,
      severity,
      mandatory: v.mandatory !== "false",
      exposure_amount: amount,
      exposure_currency: amount != null ? ccy : null,
    },
  };
}

export async function createObligation(v: V): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a || level(a, "obligations.edit") === "none") return NOT_ALLOWED;
  const { row, error: bad } = obligationRow(v);
  if (!row) return { ok: false, error: bad };
  if (level(a, "obligations.edit") === "assigned" && !a.departments.includes(String(row.department))) return { ok: false, error: "You can register obligations of your departments only." };
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_obligations").insert({ ...row, tenant_id: await tenantId() }).select("id").single();
  if (error || !data) return fail(error, "Could not register the obligation.");
  if (isUuid(v.clause_id)) await supabase.from("cmp_obligation_clauses").insert({ tenant_id: await tenantId(), obligation_id: data.id, clause_id: v.clause_id });
  refresh(["/compliance/obligations"]);
  return { ok: true, id: String(data.id) };
}

export async function updateObligation(id: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const { row, error: bad } = obligationRow(v);
  if (!row) return { ok: false, error: bad };
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_obligations").update(row).eq("id", id).select("id, status");
  if (error || !data?.length) return fail(error, "Not allowed on this obligation.");
  refresh([`/compliance/obligations/${id}`, "/compliance/obligations"]);
  return { ok: true };
}

export async function linkClause(obligationId: string, clauseId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(obligationId) || !isUuid(clauseId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.from("cmp_obligation_clauses").insert({ tenant_id: await tenantId(), obligation_id: obligationId, clause_id: clauseId });
  if (error) return error.code === "23505" ? { ok: false, error: "Already linked." } : fail(error, "Not allowed on this obligation.");
  refresh([`/compliance/obligations/${obligationId}`]);
  return { ok: true };
}

export async function unlinkClause(linkId: string, obligationId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(linkId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_obligation_clauses").delete().eq("id", linkId).select("id");
  if (error || !data?.length) return fail(error, "Only a draft or an obligation awaiting validation can lose a clause.");
  refresh([`/compliance/obligations/${obligationId}`]);
  return { ok: true };
}

export async function transition(obligationId: string, action: string, reason?: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(obligationId)) return NOT_ALLOWED;
  if (!["submit", "approve", "reject", "suspend", "reinstate", "retire", "not_applicable"].includes(action)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_transition", { p_obligation: obligationId, p_action: action, p_reason: clean(reason, 2000) || null });
  if (error) return { ok: false, error: error.message };
  refresh([`/compliance/obligations/${obligationId}`, "/compliance/obligations", "/compliance/calendar"]);
  return { ok: true };
}

export async function deleteDraft(obligationId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(obligationId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_obligations").delete().eq("id", obligationId).select("id");
  if (error || !data?.length) return fail(error, "Only a first draft can be deleted.");
  refresh(["/compliance/obligations"]);
  return { ok: true };
}

export async function addEventOccurrence(obligationId: string, due: string, note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(obligationId) || !date(due)) return { ok: false, error: "Give the due date." };
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_add_event_occurrence", { p_obligation: obligationId, p_due: due, p_note: clean(note, 1000) });
  if (error) return { ok: false, error: error.message };
  refresh([`/compliance/obligations/${obligationId}`, "/compliance/calendar"]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Activities: start, submit, withdraw, verify
// ---------------------------------------------------------------------------
export async function startOccurrence(id: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_occurrences").update({ status: "in_progress" }).eq("id", id).in("status", ["scheduled", "rejected"]).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this activity.");
  refresh([`/compliance/occurrences/${id}`]);
  return { ok: true };
}

export async function submitForVerification(occurrenceId: string, note: string): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a || !isUuid(occurrenceId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_submissions")
    .insert({ tenant_id: await tenantId(), occurrence_id: occurrenceId, note: clean(note, 4000) || null, submitted_by: a.userId })
    .select("id")
    .single();
  if (error || !data) return fail(error, "Only the owner, the deputy or a coordinator submits for this activity.");
  refresh([`/compliance/occurrences/${occurrenceId}`, "/compliance/calendar"]);
  return { ok: true, id: String(data.id) };
}

export async function addEvidenceLink(occurrenceId: string, submissionId: string, url: string, reference: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(submissionId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_add_link", { p_container: "submission", p_id: submissionId, p_url: clean(url, 1000) || null, p_reference: clean(reference, 300) || null });
  if (error) return { ok: false, error: error.message };
  refresh([`/compliance/occurrences/${occurrenceId}`]);
  return { ok: true };
}

export async function withdrawSubmission(occurrenceId: string, submissionId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(submissionId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_withdraw_submission", { p_submission: submissionId });
  if (error) return { ok: false, error: error.message };
  refresh([`/compliance/occurrences/${occurrenceId}`]);
  return { ok: true };
}

export async function verifySubmission(occurrenceId: string, submissionId: string, decision: "approve" | "reject", reason: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(submissionId) || !["approve", "reject"].includes(decision)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_verify", { p_submission: submissionId, p_decision: decision, p_reason: clean(reason, 2000) || null });
  if (error) return { ok: false, error: error.message };
  refresh([`/compliance/occurrences/${occurrenceId}`, "/compliance/calendar"]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Access list, roles, settings (MyCompliance owners)
// ---------------------------------------------------------------------------
async function manager(): Promise<CmpAccess | null> {
  const a = await member();
  return a && level(a, "access.manage") === "all" ? a : null;
}
const depts = (x: unknown) => (Array.isArray(x) ? [...new Set(x.map((d) => clean(d, 80)).filter(Boolean))].slice(0, 30) : []);

export async function grantAccess(input: { profileId: string; roleKey: string; validUntil: string | null; note?: string; departments?: string[] }): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!isUuid(input.profileId)) return { ok: false, error: "Choose a person." };
  const until = date(input.validUntil);
  const supabase = createClient();
  const { error } = await supabase.from("cmp_access").insert({
    tenant_id: await tenantId(),
    profile_id: input.profileId,
    role_key: clean(input.roleKey, 40),
    departments: depts(input.departments),
    valid_until: until ? `${until}T23:59:59Z` : null,
    note: clean(input.note, 500) || null,
    granted_by: a.userId,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "This person already holds that role." : error.message };
  refresh(["/compliance/access"]);
  return { ok: true };
}

async function lastLastingOwner(supabase: ReturnType<typeof createClient>, exceptId: string): Promise<boolean> {
  const { count } = await supabase.from("cmp_access").select("id", { count: "exact", head: true }).eq("role_key", "owner").is("revoked_at", null).is("valid_until", null).neq("id", exceptId);
  return (count ?? 0) < 1;
}

export async function revokeAccess(grantId: string, reason: string): Promise<ActionResult> {
  const a = await manager();
  if (!a || !isUuid(grantId)) return NOT_ALLOWED;
  const why = clean(reason, 500);
  if (!why) return { ok: false, error: "Give the reason for removing access." };
  const supabase = createClient();
  const { data: g } = await supabase.from("cmp_access").select("id, role_key, revoked_at").eq("id", grantId).maybeSingle();
  if (!g || g.revoked_at) return { ok: false, error: "Grant not found." };
  if (g.role_key === "owner" && (await lastLastingOwner(supabase, grantId))) return { ok: false, error: "MyCompliance must keep at least one owner without an end date." };
  const { error } = await supabase.from("cmp_access").update({ revoked_at: new Date().toISOString(), revoked_by: a.userId, note: why }).eq("id", grantId);
  if (error) return { ok: false, error: error.message };
  refresh(["/compliance/access"]);
  return { ok: true };
}

export async function updateAccess(grantId: string, input: { roleKey: string; validUntil: string | null; note?: string; departments?: string[]; reason: string }): Promise<ActionResult> {
  const a = await manager();
  if (!a || !isUuid(grantId)) return NOT_ALLOWED;
  const why = clean(input.reason, 500);
  if (!why) return { ok: false, error: "Give the reason for the change." };
  const roleKey = clean(input.roleKey, 40);
  const until = date(input.validUntil);
  if (input.validUntil && !until) return { ok: false, error: "Enter a valid end date." };
  if (until && until < new Date().toISOString().slice(0, 10)) return { ok: false, error: "The end date is in the past; use Remove to end access now." };
  const supabase = createClient();
  const { data: g } = await supabase.from("cmp_access").select("id, role_key, revoked_at").eq("id", grantId).maybeSingle();
  if (!g || g.revoked_at) return { ok: false, error: "Grant not found." };
  const { data: role } = await supabase.from("cmp_roles").select("key, name").eq("key", roleKey).maybeSingle();
  if (!role) return { ok: false, error: "Role not found." };
  if (g.role_key === "owner" && (roleKey !== "owner" || until) && (await lastLastingOwner(supabase, grantId))) {
    return { ok: false, error: "MyCompliance must keep at least one owner without an end date." };
  }
  const { data, error } = await supabase
    .from("cmp_access")
    .update({ role_key: roleKey, departments: depts(input.departments), valid_until: until ? `${until}T23:59:59Z` : null, note: clean(input.note, 500) || null })
    .eq("id", grantId)
    .select("id");
  if (error) return { ok: false, error: error.code === "23505" ? "This person already holds that role." : error.message };
  if (!data?.length) return NOT_ALLOWED;
  await cmpLog("workflow", "cmp_access", grantId, null, `Access changed to ${role.name as string}: ${why}`);
  refresh(["/compliance/access"]);
  return { ok: true };
}

const LEVELS: CmpLevel[] = ["all", "assigned", "none"];

export async function setRolePermission(roleKey: string, cap: CmpCap, value: CmpLevel): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!LEVELS.includes(value)) return { ok: false, error: "Unknown level." };
  if (roleKey === "owner" && value !== "all") return { ok: false, error: "The owner role always keeps full control." };
  const supabase = createClient();
  const { data: role } = await supabase.from("cmp_roles").select("permissions").eq("key", roleKey).maybeSingle();
  if (!role) return { ok: false, error: "Role not found." };
  const permissions = { ...(role.permissions as Row) };
  if (value === "none") delete permissions[cap];
  else permissions[cap] = value;
  const { error } = await supabase.from("cmp_roles").update({ permissions }).eq("key", roleKey);
  if (error) return { ok: false, error: error.message };
  refresh(["/compliance/access"]);
  return { ok: true };
}

export async function setRoleMfa(roleKey: string, required: boolean): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (roleKey === "external_reviewer" && !required) return { ok: false, error: "External reviewers always need a second factor." };
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_roles").update({ requires_mfa: required }).eq("key", roleKey).select("key");
  if (error || !data?.length) return { ok: false, error: "Could not change it." };
  refresh(["/compliance/access"]);
  return { ok: true };
}

export async function saveSettings(v: { departments: string[]; categories: string[]; entities: string[]; assets: string[]; reminderDays: string; dueSoonDays: number; horizonMonths: number; autoExceptionAfterDays: number; autoExceptionSeverities: string[] }): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  const list = (x: string[], max: number) => [...new Set((x ?? []).map((s) => clean(s, 120)).filter(Boolean))].slice(0, max);
  const reminder = [...new Set(String(v.reminderDays ?? "").split(/[\s,;]+/).filter(Boolean).map(Number))];
  if (!reminder.length || reminder.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) return { ok: false, error: "Reminder days: whole numbers from 0 to 365, e.g. 90, 60, 30, 15, 7, 3, 1." };
  const soon = Math.round(Number(v.dueSoonDays));
  const horizon = Math.round(Number(v.horizonMonths));
  if (!(soon >= 1 && soon <= 180) || !(horizon >= 1 && horizon <= 36)) return { ok: false, error: "Due-soon window 1–180 days; planning horizon 1–36 months." };
  const autoDays = Math.round(Number(v.autoExceptionAfterDays));
  if (!(autoDays >= 0 && autoDays <= 365)) return { ok: false, error: "Automatic non-compliance: 0 to 365 days after the due date." };
  const autoSev = (v.autoExceptionSeverities ?? []).filter((x) => ["low", "medium", "high", "critical"].includes(x));
  const departments = list(v.departments, 60);
  const categories = list(v.categories, 60);
  if (!departments.length || !categories.length) return { ok: false, error: "Keep at least one department and one category." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_settings")
    .update({ departments, categories, entities: list(v.entities, 60), assets: list(v.assets, 200), reminder_days: reminder.sort((x, y) => y - x), due_soon_days: soon, horizon_months: horizon, auto_exception_after_days: autoDays, auto_exception_severities: autoSev })
    .eq("tenant_id", await tenantId())
    .select("tenant_id");
  if (error || !data?.length) return { ok: false, error: "Could not save." };
  refresh(["/compliance/access"]);
  return { ok: true };
}
