"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { cmpLog, getCmpAccess } from "@/lib/compliance/access";
import { checkLcRows, type LcImportCheck } from "@/lib/compliance/governance";

/**
 * Corporate directives, local content and regulatory change. Row security,
 * guards and workflow functions decide every case; these actions shape input
 * and translate refusals.
 */

type V = Record<string, string | undefined>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission denied|duplicate key/.test(e.message) ? e.message : fallback });
const number = (v: unknown): number | null | "bad" => {
  const raw = clean(v).replace(/[\s,]/g, "");
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : "bad";
};

async function member() {
  const a = await getCmpAccess();
  return a.member ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
async function rpc(fn: string, args: Record<string, unknown>, paths: string[]): Promise<ActionResult> {
  if (!(await member())) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: error.message };
  for (const p of paths) revalidatePath(p);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Directives
// ---------------------------------------------------------------------------
const ASSIGNMENT_CATEGORIES = ["implementation", "group_reporting", "audit_commitment", "security", "governance"];

export async function saveAssignment(sourceId: string, v: V, id?: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(sourceId)) return NOT_ALLOWED;
  if (clean(v.requirement).length < 3 || !clean(v.department)) return { ok: false, error: "Give the requirement and the department." };
  const row = {
    requirement: clean(v.requirement, 2000),
    category: oneOf(v.category, ASSIGNMENT_CATEGORIES) ?? "implementation",
    department: clean(v.department, 80),
    owner_id: isUuid(v.owner_id) ? v.owner_id : null,
    due_date: date(v.due_date),
  };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_directive_assignments").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this assignment.");
  } else {
    const { error } = await supabase.from("cmp_directive_assignments").insert({ ...row, source_id: sourceId, tenant_id: await tenantId() });
    if (error) return fail(error, "Could not assign the requirement.");
  }
  revalidatePath(`/compliance/directives/${sourceId}`);
  revalidatePath("/compliance/directives");
  return { ok: true };
}

export async function deleteAssignment(sourceId: string, id: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !isUuid(sourceId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_directive_assignments").delete().eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Only an untouched assignment can be removed, by a directive manager.");
  revalidatePath(`/compliance/directives/${sourceId}`);
  return { ok: true };
}

export async function assignmentStep(sourceId: string, id: string, step: string, note: string): Promise<ActionResult> {
  if (!isUuid(id) || !["start", "submit", "verify", "return", "not_applicable", "reopen"].includes(step)) return NOT_ALLOWED;
  return rpc("cmp_assignment_step", { p_id: id, p_step: step, p_note: clean(note, 2000) || null }, [`/compliance/directives/${sourceId}`, "/compliance/directives"]);
}

// ---------------------------------------------------------------------------
// Local content
// ---------------------------------------------------------------------------
const LC_CATEGORIES = ["employment", "procurement", "training", "knowledge_transfer", "succession", "other"];

export async function saveLcIndicator(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  const code = clean(v.code, 30);
  if (!/^[A-Za-z0-9._-]{2,30}$/.test(code)) return { ok: false, error: "Code: 2–30 letters, digits, dot, dash or underscore." };
  if (clean(v.name).length < 3 || !clean(v.unit) || !clean(v.department)) return { ok: false, error: "Give the name, unit and department." };
  if (clean(v.definition).length < 10) return { ok: false, error: "Write the calculation definition (what is counted, over what)." };
  const row = {
    code,
    name: clean(v.name, 200),
    category: oneOf(v.category, LC_CATEGORIES) ?? "other",
    unit: clean(v.unit, 40),
    direction: v.direction === "at_most" ? "at_most" : "at_least",
    definition: clean(v.definition, 4000),
    eligibility: clean(v.eligibility, 4000) || null,
    data_source: clean(v.data_source, 300) || null,
    clause_id: isUuid(v.clause_id) ? v.clause_id : null,
    department: clean(v.department, 80),
    owner_id: isUuid(v.owner_id) ? v.owner_id : null,
  };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_lc_indicators").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this indicator (or the code is already used).");
    revalidatePath(`/compliance/local-content/${id}`);
    revalidatePath("/compliance/local-content");
    return { ok: true, id };
  }
  const { data, error } = await supabase.from("cmp_lc_indicators").insert({ ...row, tenant_id: await tenantId() }).select("id").single();
  if (error || !data) return fail(error, "Could not create the indicator (is the code already used?).");
  revalidatePath("/compliance/local-content");
  return { ok: true, id: String(data.id) };
}

export async function lcIndicatorStep(id: string, step: "validate" | "retire", note: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_lc_indicator_step", { p_id: id, p_step: step, p_note: clean(note, 2000) || null }, [`/compliance/local-content/${id}`, "/compliance/local-content"]);
}

export async function saveLcTarget(indicatorId: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(indicatorId)) return NOT_ALLOWED;
  const target = number(v.target);
  const period = clean(v.period_label, 40);
  if (period.length < 2) return { ok: false, error: "Name the period (e.g. 2026, Q1-2027)." };
  if (target === null || target === "bad") return { ok: false, error: "The target is not a number." };
  const supabase = createClient();
  const { error } = await supabase
    .from("cmp_lc_targets")
    .upsert({ tenant_id: await tenantId(), indicator_id: indicatorId, period_label: period, target, period_start: date(v.period_start), period_end: date(v.period_end), note: clean(v.note, 500) || null }, { onConflict: "indicator_id,period_label" });
  if (error) return fail(error, "Not allowed on this indicator's targets.");
  revalidatePath(`/compliance/local-content/${indicatorId}`);
  return { ok: true };
}

export async function deleteLcTarget(indicatorId: string, targetId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(targetId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_lc_targets").delete().eq("id", targetId).select("id");
  if (error || !data?.length) return fail(error, "Not allowed.");
  revalidatePath(`/compliance/local-content/${indicatorId}`);
  return { ok: true };
}

export async function addLcMeasurement(indicatorId: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(indicatorId)) return NOT_ALLOWED;
  const numerator = number(v.numerator);
  const denominator = number(v.denominator);
  let actual = number(v.actual);
  if (numerator === "bad" || denominator === "bad" || actual === "bad") return { ok: false, error: "A figure is not a number." };
  if (actual === null && numerator !== null && denominator !== null && denominator > 0) actual = Math.round((numerator / denominator) * 1_000_000) / 10_000;
  if (actual === null) return { ok: false, error: "Give the actual (or numerator and denominator)." };
  const period = clean(v.period_label, 40);
  if (period.length < 2) return { ok: false, error: "Name the period." };
  const supabase = createClient();
  const { error } = await supabase.from("cmp_lc_measurements").insert({ tenant_id: await tenantId(), indicator_id: indicatorId, period_label: period, actual, numerator, denominator, source_ref: clean(v.source_ref, 200) || null });
  if (error) return fail(error, /duplicate/.test(error.message) ? "A figure for this period is already recorded (reject it first to replace it)." : "Not allowed on this indicator.");
  revalidatePath(`/compliance/local-content/${indicatorId}`);
  revalidatePath("/compliance/local-content");
  return { ok: true };
}

export async function withdrawLcMeasurement(indicatorId: string, id: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_lc_measurements").delete().eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Only a figure awaiting approval can be withdrawn.");
  revalidatePath(`/compliance/local-content/${indicatorId}`);
  return { ok: true };
}

export async function reviewLcMeasurement(indicatorId: string, id: string, approve: boolean, note: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_lc_review", { p_id: id, p_approve: approve, p_note: clean(note, 2000) || null }, [`/compliance/local-content/${indicatorId}`, "/compliance/local-content"]);
}

/** Import approved HR / procurement figures (CMP-LOC-002): checked again here; every line valid or nothing is created. */
export async function importLcMeasurements(rows: unknown, fileName: string): Promise<{ ok: boolean; error?: string; report?: LcImportCheck[]; created?: number }> {
  if (!(await member())) return { ok: false, error: "Not allowed." };
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 2000) return { ok: false, error: "The file must have 1 to 2000 rows." };
  const supabase = createClient();
  const { data: ind } = await supabase.from("cmp_lc_indicators").select("id, code, status").eq("status", "validated");
  const byCode = new Map(((ind ?? []) as { id: string; code: string }[]).map((i) => [i.code, i.id]));
  const report = checkLcRows(rows.filter((r) => r && typeof r === "object") as Record<string, string>[], new Set(byCode.keys()));
  if (report.some((r) => r.error)) return { ok: false, error: "Fix the lines in error, then import again.", report };
  const tenant = await tenantId();
  const insert = report.map((r) => ({ tenant_id: tenant, indicator_id: byCode.get(r.row!.code), period_label: r.row!.period, actual: r.row!.actual, numerator: r.row!.numerator, denominator: r.row!.denominator, source_ref: r.row!.source_ref, imported: true }));
  const { error } = await supabase.from("cmp_lc_measurements").insert(insert);
  if (error) return { ok: false, error: /duplicate/.test(error.message) ? "Some periods already have a figure; reject those first. Nothing was imported." : fail(error, "Not allowed to report some of these indicators. Nothing was imported.").error, report };
  await cmpLog("create", "cmp_lc_measurements", null, null, `Imported ${insert.length} figure(s) from ${clean(fileName, 200)}`);
  revalidatePath("/compliance/local-content");
  return { ok: true, created: insert.length, report };
}

// ---------------------------------------------------------------------------
// Regulatory change
// ---------------------------------------------------------------------------
const IMPACTS = ["low", "medium", "high", "critical"];

export async function saveChange(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  if (clean(v.title).length < 3 || !clean(v.department)) return { ok: false, error: "Give the title and the lead department." };
  const eff = date(v.effective_date);
  const tr = date(v.transition_end);
  if (eff && tr && tr < eff) return { ok: false, error: "The transition ends before the effective date." };
  const row: Record<string, unknown> = {
    title: clean(v.title, 300),
    change_source: clean(v.change_source, 300) || null,
    source_id: isUuid(v.source_id) ? v.source_id : null,
    previous_source_id: isUuid(v.previous_source_id) ? v.previous_source_id : null,
    published_on: date(v.published_on),
    effective_date: eff,
    transition_end: tr,
    summary: clean(v.summary, 8000) || null,
    impact: oneOf(v.impact, IMPACTS),
    gap: clean(v.gap, 8000) || null,
    department: clean(v.department, 80),
    owner_id: isUuid(v.owner_id) ? v.owner_id : null,
  };
  if (v.approver_id !== undefined) row.approver_id = isUuid(v.approver_id) ? v.approver_id : null;
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_reg_changes").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this change.");
    revalidatePath(`/compliance/changes/${id}`);
    return { ok: true, id };
  }
  const { data, error } = await supabase.from("cmp_reg_changes").insert({ ...row, tenant_id: await tenantId() }).select("id").single();
  if (error || !data) return fail(error, "Could not register the change.");
  revalidatePath("/compliance/changes");
  return { ok: true, id: String(data.id) };
}

export async function changeStep(id: string, step: "applicable" | "not_applicable" | "close", note: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_change_step", { p_id: id, p_step: step, p_note: clean(note, 4000) || null }, [`/compliance/changes/${id}`, "/compliance/changes"]);
}

export async function addImpact(changeId: string, obligationId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(changeId) || !isUuid(obligationId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.from("cmp_change_impacts").insert({ tenant_id: await tenantId(), change_id: changeId, obligation_id: obligationId });
  if (error) return fail(error, /duplicate/.test(error.message) ? "That obligation is already linked." : "Not allowed.");
  revalidatePath(`/compliance/changes/${changeId}`);
  return { ok: true };
}

export async function removeImpact(changeId: string, impactId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(impactId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_change_impacts").delete().eq("id", impactId).select("id");
  if (error || !data?.length) return fail(error, "Only an unreviewed link can be removed.");
  revalidatePath(`/compliance/changes/${changeId}`);
  return { ok: true };
}

export async function reviewImpact(changeId: string, impactId: string, review: string, note: string): Promise<ActionResult> {
  if (!isUuid(impactId) || !["pending", "updated", "no_change", "retired"].includes(review)) return NOT_ALLOWED;
  return rpc("cmp_change_impact_review", { p_id: impactId, p_review: review, p_note: clean(note, 2000) || null }, [`/compliance/changes/${changeId}`]);
}

export async function addChangeAction(changeId: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(changeId)) return NOT_ALLOWED;
  if (clean(v.title).length < 3) return { ok: false, error: "Describe the action." };
  const supabase = createClient();
  const { error } = await supabase.from("cmp_change_actions").insert({ tenant_id: await tenantId(), change_id: changeId, title: clean(v.title, 300), owner_id: isUuid(v.owner_id) ? v.owner_id : null, due_date: date(v.due_date) });
  if (error) return fail(error, "Not allowed.");
  revalidatePath(`/compliance/changes/${changeId}`);
  return { ok: true };
}

export async function changeActionStep(changeId: string, actionId: string, step: string, note: string): Promise<ActionResult> {
  if (!isUuid(actionId) || !["done", "verify", "reopen", "cancel"].includes(step)) return NOT_ALLOWED;
  return rpc("cmp_change_action_step", { p_id: actionId, p_step: step, p_note: clean(note, 2000) || null }, [`/compliance/changes/${changeId}`]);
}
