"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { can, getGrcAccess, grcLog, level, type GrcAccess } from "@/lib/grc/access";
import { getControl } from "@/lib/grc/controls-data";
import { getRisk } from "@/lib/grc/data";

/**
 * MyGRC control actions. Each checks the MyGRC access list, runs as the
 * caller (row-level security applies), and the database's audit triggers
 * record every change. Sign-offs and closures add a trail note.
 */

type Row = Record<string, any>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const dateOrNull = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const intOrNull = (n: unknown) => (n === "" || n == null || !Number.isFinite(Number(n)) ? null : Math.max(0, Math.round(Number(n))));
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);

async function member(): Promise<GrcAccess | null> {
  const a = await getGrcAccess();
  return a.member ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}
function refresh(controlId?: string, riskId?: string) {
  revalidatePath("/grc", "layout");
  if (controlId) revalidatePath(`/grc/controls/${controlId}`);
  if (riskId) revalidatePath(`/grc/risks/${riskId}`);
}

// ---------------------------------------------------------------------------
// Control library
// ---------------------------------------------------------------------------

export interface ControlInput {
  title: string;
  process: string;
  objective: string;
  description?: string;
  department: string;
  ownerId: string;
  nature: string;
  automation: string;
  isKey: boolean;
  frequency: string;
  evidenceExpected?: string;
}

function controlFields(v: ControlInput): { fields?: Row; error?: string } {
  const f = {
    title: clean(v.title, 200),
    process: clean(v.process, 200),
    objective: clean(v.objective, 1000),
    description: clean(v.description) || null,
    department: clean(v.department, 80),
    owner_id: clean(v.ownerId, 40),
    nature: clean(v.nature, 20),
    automation: clean(v.automation, 20),
    is_key: !!v.isKey,
    frequency: clean(v.frequency, 20),
    evidence_expected: clean(v.evidenceExpected, 1000) || null,
  };
  if (f.title.length < 3) return { error: "Give the control a title (3 characters or more)." };
  if (!f.process || !f.objective) return { error: "Process and control objective are required." };
  if (!f.department) return { error: "Choose a department." };
  if (!isUuid(f.owner_id)) return { error: "Choose the control owner." };
  if (!["preventive", "detective", "corrective"].includes(f.nature)) return { error: "Choose preventive, detective or corrective." };
  if (!["manual", "automated", "it_dependent"].includes(f.automation)) return { error: "Choose manual or automated." };
  if (!f.frequency) return { error: "Choose how often the control runs." };
  return { fields: f };
}

export async function createControl(v: ControlInput): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const { fields, error } = controlFields(v);
  if (!fields) return { ok: false, error };
  if (!can(a, "controls.edit", fields.department, fields.owner_id)) return { ok: false, error: "You cannot create controls for this department." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { data, error: e } = await supabase.from("grc_controls").insert({ ...fields, tenant_id: tenant }).select("id").maybeSingle();
  if (e || !data) return { ok: false, error: e?.message ?? "Could not create the control." };
  refresh();
  return { ok: true, id: String(data.id) };
}

export async function updateControl(id: string, v: ControlInput): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const c = await getControl(id);
  if (!c) return { ok: false, error: "Control not found." };
  if (c.status !== "active") return { ok: false, error: "A retired control cannot change." };
  if (!can(a, "controls.edit", c.department, c.owner_id)) return NOT_ALLOWED;
  const { fields, error } = controlFields(v);
  if (!fields) return { ok: false, error };
  if (!can(a, "controls.edit", fields.department, fields.owner_id)) return { ok: false, error: "You cannot move this control to that department or owner." };
  const supabase = createClient();
  const { error: e } = await supabase.from("grc_controls").update(fields).eq("id", id);
  if (e) return { ok: false, error: e.message };
  refresh(id);
  return { ok: true };
}

export async function retireControl(id: string, reason: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const c = await getControl(id);
  if (!c) return { ok: false, error: "Control not found." };
  if (!can(a, "controls.edit", c.department, c.owner_id)) return NOT_ALLOWED;
  const why = clean(reason, 1000);
  if (!why) return { ok: false, error: "Give the reason for retiring the control." };
  const supabase = createClient();
  const { error } = await supabase.from("grc_controls").update({ status: "retired", retired_reason: why }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh(id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Risk–control matrix links
// ---------------------------------------------------------------------------

export async function linkRiskControl(riskId: string, controlId: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const [r, c] = await Promise.all([getRisk(riskId), getControl(controlId)]);
  if (!r || !c) return { ok: false, error: "Risk or control not found." };
  if (c.status !== "active") return { ok: false, error: "That control is retired." };
  if (!can(a, "risks.edit", r.department, r.owner_id) && !can(a, "controls.edit", c.department, c.owner_id)) return NOT_ALLOWED;
  const tenant = await tenantId();
  const supabase = createClient();
  const { error } = await supabase.from("grc_risk_controls").insert({ tenant_id: tenant, risk_id: riskId, control_id: controlId });
  if (error) return { ok: false, error: error.code === "23505" ? "Already linked." : error.message };
  refresh(controlId, riskId);
  return { ok: true };
}

export async function unlinkRiskControl(linkId: string, riskId: string, controlId: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("grc_risk_controls").delete().eq("id", linkId).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return NOT_ALLOWED;
  refresh(controlId, riskId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Control tests
// ---------------------------------------------------------------------------

export interface TestInput {
  source: "self_assessment" | "audit";
  testDate: string;
  periodFrom?: string;
  periodTo?: string;
  method: string;
  population?: number | string;
  sampleSize?: number | string;
  exceptions?: number | string;
  designResult: string;
  operatingResult: string;
  naJustification?: string;
  conclusion: string;
  evidenceNote?: string;
}

const RESULTS = ["not_tested", "effective", "partially_effective", "ineffective", "not_applicable"];

function testFields(v: TestInput): { fields?: Row; error?: string } {
  const f = {
    source: v.source,
    test_date: dateOrNull(v.testDate),
    period_from: dateOrNull(v.periodFrom),
    period_to: dateOrNull(v.periodTo),
    method: clean(v.method, 20),
    population: intOrNull(v.population),
    sample_size: intOrNull(v.sampleSize),
    exceptions: intOrNull(v.exceptions),
    design_result: clean(v.designResult, 30),
    operating_result: clean(v.operatingResult, 30),
    na_justification: clean(v.naJustification, 1000) || null,
    conclusion: clean(v.conclusion),
    evidence_note: clean(v.evidenceNote, 2000) || null,
  };
  if (!["self_assessment", "audit"].includes(f.source)) return { error: "Choose the kind of test." };
  if (!f.test_date) return { error: "Give the test date." };
  if (!["inquiry", "observation", "inspection", "reperformance", "data_analysis"].includes(f.method)) return { error: "Choose the test method." };
  if (!RESULTS.includes(f.design_result) || !RESULTS.includes(f.operating_result)) return { error: "Choose the design and operating results." };
  if ((f.design_result === "not_applicable" || f.operating_result === "not_applicable") && !f.na_justification)
    return { error: "“Not applicable” needs a justification." };
  if (f.sample_size != null && f.exceptions != null && f.exceptions > f.sample_size) return { error: "Exceptions cannot exceed the sample size." };
  if (!f.conclusion) return { error: "Write the conclusion." };
  return { fields: f };
}

/** Save a test as a draft (new, or the caller's own draft). */
export async function saveTest(controlId: string, v: TestInput, testId?: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const c = await getControl(controlId);
  if (!c) return { ok: false, error: "Control not found." };
  const { fields, error } = testFields(v);
  if (!fields) return { ok: false, error };
  const allowed = fields.source === "audit" ? level(a, "controls.audit") !== "none" : can(a, "controls.test", c.department, c.owner_id);
  if (!allowed) return { ok: false, error: fields.source === "audit" ? "Only Internal Audit records audit tests." : "You cannot self-assess this control." };
  const supabase = createClient();
  if (testId) {
    const t = c.tests.find((x) => x.id === testId);
    if (!t || t.status !== "draft") return { ok: false, error: "Only a draft test can change." };
    if (t.tested_by !== a.userId) return { ok: false, error: "Only the tester edits their draft." };
    const { error: e } = await supabase.from("grc_control_tests").update(fields).eq("id", testId);
    if (e) return { ok: false, error: e.message };
  } else {
    const tenant = await tenantId();
    const { error: e } = await supabase
      .from("grc_control_tests")
      .insert({ ...fields, tenant_id: tenant, control_id: controlId, tested_by: a.userId, status: "draft" });
    if (e) return { ok: false, error: e.message };
  }
  refresh(controlId);
  return { ok: true };
}

/** A second person signs the test off. A failed result then opens a deficiency and asks the linked risks' owners to reassess (in the database). */
export async function signOffTest(controlId: string, testId: string): Promise<ActionResult & { deficiency?: boolean }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const c = await getControl(controlId);
  const t = c?.tests.find((x) => x.id === testId);
  if (!c || !t) return { ok: false, error: "Test not found." };
  if (t.status !== "draft") return { ok: false, error: "Already signed off." };
  if (t.tested_by === a.userId) return { ok: false, error: "You performed this test; someone else must sign it off." };
  const allowed = t.source === "audit" ? level(a, "controls.audit") !== "none" : can(a, "controls.edit", c.department, c.owner_id) || can(a, "controls.test", c.department, c.owner_id);
  if (!allowed) return { ok: false, error: t.source === "audit" ? "Only Internal Audit signs off audit tests." : "You cannot sign off tests on this control." };
  const supabase = createClient();
  const { error } = await supabase.from("grc_control_tests").update({ status: "final", reviewed_by: a.userId, reviewed_at: new Date().toISOString() }).eq("id", testId);
  if (error) return { ok: false, error: error.message };
  await grcLog("workflow", "grc_control_tests", testId, t.ref, `Signed off ${t.ref} on ${c.ref}`);
  refresh(controlId);
  for (const r of c.risks) revalidatePath(`/grc/risks/${r.id}`);
  const failed = ["ineffective", "partially_effective"];
  return { ok: true, deficiency: failed.includes(t.design_result) || failed.includes(t.operating_result) };
}

export async function deleteDraftTest(controlId: string, testId: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("grc_control_tests").delete().eq("id", testId).eq("status", "draft").eq("tested_by", a.userId).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Only your own draft can be deleted." };
  refresh(controlId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Deficiencies
// ---------------------------------------------------------------------------

export async function addDeficiency(controlId: string, v: { title: string; description?: string; severity: string; ownerId: string; dueDate?: string }): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const c = await getControl(controlId);
  if (!c) return { ok: false, error: "Control not found." };
  const title = clean(v.title, 300);
  if (!title) return { ok: false, error: "Describe the deficiency." };
  if (!["low", "moderate", "high", "critical"].includes(v.severity)) return { ok: false, error: "Choose a severity." };
  if (!isUuid(v.ownerId)) return { ok: false, error: "Choose who remediates it." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { error } = await supabase.from("grc_deficiencies").insert({
    tenant_id: tenant,
    control_id: controlId,
    title,
    description: clean(v.description) || null,
    severity: v.severity,
    owner_id: v.ownerId,
    due_date: dateOrNull(v.dueDate),
  });
  if (error) return { ok: false, error: error.message };
  refresh(controlId);
  return { ok: true };
}

export async function updateDeficiency(
  controlId: string,
  id: string,
  v: { status: "open" | "remediating" | "closed"; remediation?: string; dueDate?: string; closureNote?: string },
): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const c = await getControl(controlId);
  const d = c?.deficiencies.find((x) => x.id === id);
  if (!c || !d) return { ok: false, error: "Deficiency not found." };
  if (d.status === "closed") return { ok: false, error: "This deficiency is closed." };
  const patch: Row = { status: v.status, remediation: clean(v.remediation) || d.remediation, due_date: dateOrNull(v.dueDate) ?? d.due_date };
  if (v.status === "closed") {
    // Closing needs control authority, and never by the person who remediated it alone.
    if (!can(a, "controls.edit", c.department, c.owner_id) && level(a, "controls.audit") === "none")
      return { ok: false, error: "Closing needs control or audit authority." };
    if (d.owner_id === a.userId) return { ok: false, error: "You own the remediation; someone else must close it." };
    const note = clean(v.closureNote, 2000);
    if (!note) return { ok: false, error: "Say how it was resolved." };
    Object.assign(patch, { closure_note: note, closed_by: a.userId, closed_at: new Date().toISOString() });
  }
  const supabase = createClient();
  const { data, error } = await supabase.from("grc_deficiencies").update(patch).eq("id", id).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return NOT_ALLOWED;
  refresh(controlId);
  return { ok: true };
}
