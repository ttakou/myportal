"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { cmpLog, getCmpAccess, level, type CmpAccess } from "@/lib/compliance/access";
import { checkRows, dupKey, IMPORT_COLUMNS, type CheckedRow, type ImportRow } from "@/lib/compliance/import";
import { getSettings, listMembers } from "@/lib/compliance/data";

/**
 * Permits & renewals, non-compliance & corrective actions, due-date changes,
 * and the obligation import. The database decides every case.
 */

type V = Record<string, string | undefined>;
type Row = Record<string, unknown>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission denied/.test(e.message) ? e.message : fallback });
const money = (amount: unknown, currency: unknown): { amount: number | null; currency: string | null; error?: string } => {
  const raw = clean(amount).replace(/[\s,]/g, "");
  if (!raw) return { amount: null, currency: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { amount: null, currency: null, error: "An amount is not a number." };
  const c = clean(currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) return { amount: null, currency: null, error: "Give the currency of the amount (e.g. XAF)." };
  return { amount: Math.round(n * 100) / 100, currency: c };
};

async function member(): Promise<CmpAccess | null> {
  const a = await getCmpAccess();
  return a.member ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
const refresh = (...paths: string[]) => {
  revalidatePath("/compliance");
  for (const p of paths) revalidatePath(p);
};

// ---------------------------------------------------------------------------
// Permits
// ---------------------------------------------------------------------------
const PERMIT_TYPES = ["license", "permit", "authorization", "certificate", "registration", "approval", "other"];

function permitRow(v: V): { row?: Row; error?: string } {
  if (clean(v.title).length < 3 || !clean(v.department)) return { error: "Give the title and the department." };
  const fees = money(v.fees_amount, v.fees_currency);
  if (fees.error) return { error: fees.error };
  const lead = Math.round(Number(v.renewal_lead_days ?? 90));
  if (!(lead >= 0 && lead <= 730)) return { error: "Renewal lead time: 0 to 730 days." };
  const owner = isUuid(v.owner_id) ? v.owner_id : null;
  const deputy = isUuid(v.deputy_id) ? v.deputy_id : null;
  if (owner && owner === deputy) return { error: "The deputy must be someone other than the owner." };
  return {
    row: {
      title: clean(v.title, 300),
      permit_type: oneOf(v.permit_type, PERMIT_TYPES) ?? "permit",
      authority: clean(v.authority, 200) || null,
      permit_number: clean(v.permit_number, 120) || null,
      entity: clean(v.entity, 120) || null,
      asset: clean(v.asset, 120) || null,
      department: clean(v.department, 80),
      owner_id: owner,
      deputy_id: deputy,
      required: v.required !== "false",
      issue_date: date(v.issue_date),
      expiry_date: date(v.expiry_date),
      renewal_lead_days: lead,
      fees_amount: fees.amount,
      fees_currency: fees.currency,
      conditions: clean(v.conditions, 8000) || null,
    },
  };
}

export async function savePermit(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const { row, error: bad } = permitRow(v);
  if (!row) return { ok: false, error: bad };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_permits").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this permit.");
    refresh(`/compliance/permits/${id}`, "/compliance/permits");
    return { ok: true, id };
  }
  const renewedFrom = isUuid(v.renewed_from_id) ? v.renewed_from_id : null;
  const { data, error } = await supabase.from("cmp_permits").insert({ ...row, tenant_id: await tenantId(), renewed_from_id: renewedFrom }).select("id").single();
  if (error || !data) return fail(error, "Could not register the permit.");
  refresh("/compliance/permits", ...(renewedFrom ? [`/compliance/permits/${renewedFrom}`] : []));
  return { ok: true, id: String(data.id) };
}

export async function startRenewal(permitId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(permitId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_start_renewal", { p_permit: permitId });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/permits/${permitId}`, "/compliance/permits");
  return { ok: true };
}

export async function renewalStep(permitId: string, renewalId: string, step: "applied" | "refused" | "cancelled", v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(renewalId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_renewal_step", { p_renewal: renewalId, p_step: step, p_date: date(v.date), p_ref: clean(v.ref, 120) || null, p_note: clean(v.note, 2000) || null });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/permits/${permitId}`, "/compliance/permits");
  return { ok: true };
}

export async function surrenderPermit(permitId: string, reason: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(permitId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_surrender_permit", { p_permit: permitId, p_reason: clean(reason, 2000) });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/permits/${permitId}`, "/compliance/permits");
  return { ok: true };
}

/** Link a permit condition to an obligation (CMP-LIC-006). */
export async function linkPermit(obligationId: string, permitId: string | null): Promise<ActionResult> {
  if (!(await member()) || !isUuid(obligationId) || (permitId !== null && !isUuid(permitId))) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_obligations").update({ permit_id: permitId }).eq("id", obligationId).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this obligation.");
  refresh(`/compliance/obligations/${obligationId}`, ...(permitId ? [`/compliance/permits/${permitId}`] : []));
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Non-compliance and corrective actions
// ---------------------------------------------------------------------------
const SEVERITIES = ["low", "medium", "high", "critical"];

export async function createException(v: V): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  if (clean(v.title).length < 3) return { ok: false, error: "Describe the non-compliance in a few words." };
  const exposure = money(v.exposure_amount, v.exposure_currency);
  const penalty = money(v.penalty_amount, v.penalty_currency);
  if (exposure.error || penalty.error) return { ok: false, error: exposure.error ?? penalty.error };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_exceptions")
    .insert({
      tenant_id: await tenantId(),
      title: clean(v.title, 300),
      description: clean(v.description, 8000) || null,
      source: v.source === "verification" ? "verification" : "manual",
      occurrence_id: isUuid(v.occurrence_id) ? v.occurrence_id : null,
      obligation_id: isUuid(v.obligation_id) ? v.obligation_id : null,
      permit_id: isUuid(v.permit_id) ? v.permit_id : null,
      register_item_id: isUuid(v.register_item_id) ? v.register_item_id : null,
      department: clean(v.department, 80) || null,
      detected_on: date(v.detected_on) ?? new Date().toISOString().slice(0, 10),
      severity: oneOf(v.severity, SEVERITIES) ?? "medium",
      root_cause: clean(v.root_cause, 4000) || null,
      actual_impact: clean(v.actual_impact, 4000) || null,
      potential_impact: clean(v.potential_impact, 4000) || null,
      containment: clean(v.containment, 4000) || null,
      exposure_amount: exposure.amount,
      exposure_currency: exposure.currency,
      penalty_amount: penalty.amount,
      penalty_currency: penalty.currency,
      owner_id: isUuid(v.owner_id) ? v.owner_id : null,
      due_date: date(v.due_date),
    })
    .select("id")
    .single();
  if (error || !data) return fail(error, "Could not record the non-compliance.");
  refresh("/compliance/exceptions", ...(isUuid(v.occurrence_id) ? [`/compliance/occurrences/${v.occurrence_id}`] : []), ...(isUuid(v.register_item_id) ? [`/compliance/registers/${v.register_item_id}`] : []));
  return { ok: true, id: String(data.id) };
}

export async function updateException(id: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const exposure = money(v.exposure_amount, v.exposure_currency);
  const penalty = money(v.penalty_amount, v.penalty_currency);
  if (exposure.error || penalty.error) return { ok: false, error: exposure.error ?? penalty.error };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_exceptions")
    .update({
      root_cause: clean(v.root_cause, 4000) || null,
      actual_impact: clean(v.actual_impact, 4000) || null,
      potential_impact: clean(v.potential_impact, 4000) || null,
      containment: clean(v.containment, 4000) || null,
      severity: oneOf(v.severity, SEVERITIES) ?? undefined,
      exposure_amount: exposure.amount,
      exposure_currency: exposure.currency,
      penalty_amount: penalty.amount,
      penalty_currency: penalty.currency,
      owner_id: isUuid(v.owner_id) ? v.owner_id : undefined,
      due_date: date(v.due_date),
      grc_ref: clean(v.grc_ref, 60) || null,
      legal_ref: clean(v.legal_ref, 60) || null,
    })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this record.");
  refresh(`/compliance/exceptions/${id}`);
  return { ok: true };
}

export async function exceptionStep(id: string, step: string, note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !["start", "request_closure", "close", "reopen", "cancel"].includes(step)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_exception_step", { p_exception: id, p_step: step, p_note: clean(note, 4000) || null });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/exceptions/${id}`, "/compliance/exceptions", "/compliance/calendar");
  return { ok: true };
}

export async function addCorrectiveAction(exceptionId: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(exceptionId)) return NOT_ALLOWED;
  if (clean(v.title).length < 3 || !isUuid(v.owner_id) || !date(v.due_date)) return { ok: false, error: "Give the action, its owner and its due date." };
  const supabase = createClient();
  const { error } = await supabase.from("cmp_actions").insert({ tenant_id: await tenantId(), exception_id: exceptionId, title: clean(v.title, 300), detail: clean(v.detail, 4000) || null, owner_id: v.owner_id, due_date: date(v.due_date) });
  if (error) return fail(error, "Not allowed on this record.");
  refresh(`/compliance/exceptions/${exceptionId}`);
  return { ok: true };
}

export async function actionStep(exceptionId: string, actionId: string, step: string, note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(actionId) || !["done", "verify", "reopen", "cancel"].includes(step)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_action_step", { p_action: actionId, p_step: step, p_note: clean(note, 2000) || null });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/exceptions/${exceptionId}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Due-date changes
// ---------------------------------------------------------------------------
export async function requestDueChange(occurrenceId: string, toDate: string, reason: string): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(occurrenceId)) return NOT_ALLOWED;
  if (!date(toDate) || !clean(reason)) return { ok: false, error: "Give the new date and the justification." };
  const supabase = createClient();
  const { error } = await supabase.from("cmp_due_changes").insert({ tenant_id: await tenantId(), occurrence_id: occurrenceId, from_date: toDate, to_date: toDate, reason: clean(reason, 2000), requested_by: a.userId });
  if (error) return error.code === "23505" ? { ok: false, error: "A request is already waiting for approval." } : fail(error, "Only the owner, the deputy or a coordinator asks for a new date.");
  refresh(`/compliance/occurrences/${occurrenceId}`);
  return { ok: true };
}

export async function decideDueChange(occurrenceId: string, changeId: string, approve: boolean, note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(changeId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_decide_due_change", { p_change: changeId, p_approve: approve, p_note: clean(note, 2000) || null });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/occurrences/${occurrenceId}`, "/compliance/calendar");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Obligation import (CMP-REG-003)
// ---------------------------------------------------------------------------
async function importContext() {
  const supabase = createClient();
  const [settings, members, obligations, clauses] = await Promise.all([
    getSettings(),
    listMembers(),
    supabase.from("cmp_obligations").select("title, department").limit(10000),
    supabase.from("cmp_source_clauses").select("id, clause_ref, source:cmp_sources(ref, status)").limit(10000),
  ]);
  const ids = members.map((m) => m.id);
  const { data: emails } = ids.length ? await supabase.from("profiles").select("id, email").in("id", ids) : { data: [] as Row[] };
  const emailOf = new Map(((emails ?? []) as Row[]).map((p) => [String(p.id), (p.email as string | null) ?? null]));
  const clauseMap = new Map<string, string>();
  for (const c of (clauses.data ?? []) as Row[]) {
    const s = (Array.isArray(c.source) ? c.source[0] : c.source) as Row | null;
    if (s && s.status === "current") clauseMap.set(`${String(s.ref).toLowerCase()}|${String(c.clause_ref).trim().toLowerCase()}`, String(c.id));
  }
  return {
    departments: settings.departments,
    categories: settings.categories,
    people: members.map((m) => ({ id: m.id, name: m.name, email: emailOf.get(m.id) ?? null })),
    existing: new Set(((obligations.data ?? []) as Row[]).map((o) => dupKey(String(o.title), String(o.department)))),
    clauses: clauseMap,
  };
}

const sanitize = (rows: unknown): ImportRow[] =>
  Array.isArray(rows)
    ? rows.slice(0, 2000).map((r) => Object.fromEntries(IMPORT_COLUMNS.map((k) => [k, typeof (r as Row)?.[k] === "string" ? clean((r as Row)[k], 8000) : ""])) as ImportRow)
    : [];

/** Check the rows on the server (the browser only reads the file). */
export async function checkImport(rows: unknown): Promise<{ ok: boolean; error?: string; report?: CheckedRow[] }> {
  const a = await member();
  if (!a || level(a, "obligations.edit") === "none") return NOT_ALLOWED;
  const list = sanitize(rows);
  if (!list.length) return { ok: false, error: "The file has no rows under the header line." };
  const ctx = await importContext();
  // Department managers import only their departments.
  if (level(a, "obligations.edit") === "assigned") ctx.departments = ctx.departments.filter((d) => a.departments.includes(d));
  return { ok: true, report: checkRows(list, ctx) };
}

/** Create the valid rows as drafts (checked again here); duplicates and invalid rows are skipped. */
export async function runImport(rows: unknown, fileName: string): Promise<{ ok: boolean; error?: string; created?: number; skipped?: number }> {
  const checked = await checkImport(rows);
  if (!checked.ok || !checked.report) return { ok: false, error: checked.error ?? "Not allowed." };
  const tenant = await tenantId();
  const supabase = createClient();
  let created = 0;
  for (const r of checked.report.filter((x) => x.status === "valid")) {
    const d = r.data!;
    const { data, error } = await supabase
      .from("cmp_obligations")
      .insert({
        tenant_id: tenant,
        title: d.title,
        category: d.category,
        department: d.department,
        frequency: d.frequency,
        severity: d.severity,
        first_due: d.first_due ?? null,
        effective_from: d.effective_from ?? null,
        effective_to: d.effective_to ?? null,
        owner_id: d.owner_id ?? null,
        deputy_id: d.deputy_id ?? null,
        reviewer_id: d.reviewer_id ?? null,
        authority: d.authority || null,
        description: d.description || null,
        evidence_criteria: d.evidence_criteria || null,
        mandatory: d.mandatory !== "false",
      })
      .select("id")
      .single();
    if (error || !data) continue;
    created++;
    if (d.clause_id) await supabase.from("cmp_obligation_clauses").insert({ tenant_id: tenant, obligation_id: data.id, clause_id: d.clause_id });
  }
  await cmpLog("workflow", "cmp_obligations", null, null, `Imported ${created} draft obligation(s) from ${clean(fileName, 200) || "a file"}; ${checked.report.length - created} row(s) skipped`);
  refresh("/compliance/obligations");
  return { ok: true, created, skipped: checked.report.length - created };
}
