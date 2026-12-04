"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { can, getGrcAccess, grcLog, level, type GrcAccess } from "@/lib/grc/access";
import { getEngagement } from "@/lib/grc/audit-data";
import { engagementEditable, engagementSteps, missingFindingFields, type EngagementStatus, FINDING_FIELD_LABEL } from "@/lib/grc/audit";

/**
 * MyGRC audit actions. Each checks the MyGRC access list and runs as the
 * caller, so the database's row-level security and locks apply on top of
 * the checks here. Every change is recorded by the audit triggers; steps
 * and comments add a trail note.
 */

type Row = Record<string, any>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 8000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const dateOrNull = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const isUuid = (s: unknown) => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const lvl = (n: unknown) => Math.min(5, Math.max(1, Math.round(Number(n) || 3)));

async function auditor(): Promise<GrcAccess | null> {
  const a = await getGrcAccess();
  return a.member && level(a, "audit.edit") !== "none" ? a : null;
}
async function approver(): Promise<GrcAccess | null> {
  const a = await getGrcAccess();
  return a.member && level(a, "audit.approve") !== "none" ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}
function refresh(engagementId?: string) {
  revalidatePath("/grc", "layout");
  if (engagementId) revalidatePath(`/grc/audit/${engagementId}`);
}

// ---------------------------------------------------------------------------
// Audit universe
// ---------------------------------------------------------------------------

export interface UniverseInput {
  name: string;
  department: string;
  description?: string;
  inherentRisk: number;
  controlConcern: number;
  changeLevel: number;
  financialSize: number;
  lastAuditDate?: string;
  frequencyMonths: number;
  coverageNote?: string;
  active?: boolean;
}

export async function saveUniverse(v: UniverseInput, id?: string): Promise<ActionResult> {
  if (!(await auditor())) return NOT_ALLOWED;
  const fields = {
    name: clean(v.name, 200),
    department: clean(v.department, 80),
    description: clean(v.description) || null,
    inherent_risk: lvl(v.inherentRisk),
    control_concern: lvl(v.controlConcern),
    change_level: lvl(v.changeLevel),
    financial_size: lvl(v.financialSize),
    last_audit_date: dateOrNull(v.lastAuditDate),
    frequency_months: Math.min(72, Math.max(6, Math.round(Number(v.frequencyMonths) || 24))),
    coverage_note: clean(v.coverageNote, 1000) || null,
    active: v.active ?? true,
  };
  if (fields.name.length < 2) return { ok: false, error: "Name the auditable area." };
  if (!fields.department) return { ok: false, error: "Choose a department." };
  const supabase = createClient();
  const { error } = id
    ? await supabase.from("grc_audit_universe").update(fields).eq("id", id)
    : await supabase.from("grc_audit_universe").insert({ ...fields, tenant_id: await tenantId() });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Annual plan
// ---------------------------------------------------------------------------

export async function createPlan(year: number, notes: string, reason?: string): Promise<ActionResult> {
  if (!(await auditor()) && !(await approver())) return NOT_ALLOWED;
  const y = Math.round(Number(year));
  if (!(y >= 2020 && y <= 2100)) return { ok: false, error: "Give the plan year." };
  const supabase = createClient();
  const { data: existing } = await supabase.from("grc_audit_plans").select("id, version, status").eq("year", y).order("version", { ascending: false });
  const rows = (existing ?? []) as Row[];
  if (rows.some((p) => p.status === "draft")) return { ok: false, error: `A draft ${y} plan already exists.` };
  const version = (rows[0]?.version ?? 0) + 1;
  if (version > 1 && !clean(reason)) return { ok: false, error: "Say why the approved plan changes." };
  const { error } = await supabase.from("grc_audit_plans").insert({
    tenant_id: await tenantId(),
    year: y,
    version,
    notes: clean(notes) || null,
    change_reason: version > 1 ? clean(reason, 2000) : null,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function updatePlanNotes(planId: string, notes: string): Promise<ActionResult> {
  if (!(await auditor()) && !(await approver())) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.from("grc_audit_plans").update({ notes: clean(notes) || null }).eq("id", planId).eq("status", "draft");
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** Approve a draft plan; the previously approved version of that year is kept, marked superseded. */
export async function approvePlan(planId: string): Promise<ActionResult> {
  const a = await approver();
  if (!a) return { ok: false, error: "Needs audit approval authority." };
  const supabase = createClient();
  const { data: plan } = await supabase.from("grc_audit_plans").select("id, year, version, status").eq("id", planId).maybeSingle();
  if (!plan || plan.status !== "draft") return { ok: false, error: "Only a draft plan can be approved." };
  const { error: e1 } = await supabase.from("grc_audit_plans").update({ status: "superseded" }).eq("year", plan.year).eq("status", "approved");
  if (e1) return { ok: false, error: e1.message };
  const { error } = await supabase.from("grc_audit_plans").update({ status: "approved", approved_by: a.userId, approved_at: new Date().toISOString() }).eq("id", planId);
  if (error) return { ok: false, error: error.message };
  await grcLog("workflow", "grc_audit_plans", planId, `${plan.year} v${plan.version}`, `Approved the ${plan.year} audit plan, version ${plan.version}`);
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Engagements
// ---------------------------------------------------------------------------

export interface EngagementInput {
  title: string;
  department: string;
  objective: string;
  scope?: string;
  leadId: string;
  reviewerId?: string;
  teamIds: string[];
  auditeeId?: string;
  plannedStart?: string;
  plannedEnd?: string;
  planId?: string;
  universeId?: string;
}

function engagementFields(v: EngagementInput): { fields?: Row; error?: string } {
  const f = {
    title: clean(v.title, 200),
    department: clean(v.department, 80),
    objective: clean(v.objective),
    scope: clean(v.scope) || null,
    lead_id: v.leadId,
    reviewer_id: isUuid(v.reviewerId) ? v.reviewerId : null,
    team_ids: (v.teamIds ?? []).filter(isUuid),
    auditee_id: isUuid(v.auditeeId) ? v.auditeeId : null,
    planned_start: dateOrNull(v.plannedStart),
    planned_end: dateOrNull(v.plannedEnd),
    plan_id: isUuid(v.planId) ? v.planId : null,
    universe_id: isUuid(v.universeId) ? v.universeId : null,
  };
  if (f.title.length < 3) return { error: "Give the engagement a title." };
  if (!f.department) return { error: "Choose the audited department." };
  if (!f.objective) return { error: "State the objective." };
  if (!isUuid(f.lead_id)) return { error: "Choose the lead auditor." };
  if (f.reviewer_id && f.reviewer_id === f.lead_id) return { error: "The reviewer must be someone other than the lead." };
  if (f.planned_start && f.planned_end && f.planned_end < f.planned_start) return { error: "The end date is before the start." };
  return { fields: f };
}

export async function createEngagement(v: EngagementInput): Promise<ActionResult & { id?: string }> {
  if (!(await auditor())) return NOT_ALLOWED;
  const { fields, error } = engagementFields(v);
  if (!fields) return { ok: false, error };
  const supabase = createClient();
  const { data, error: e } = await supabase.from("grc_engagements").insert({ ...fields, tenant_id: await tenantId() }).select("id").maybeSingle();
  if (e || !data) return { ok: false, error: e?.message ?? "Could not create the engagement." };
  refresh();
  return { ok: true, id: String(data.id) };
}

export async function updateEngagement(id: string, v: EngagementInput, reason?: string): Promise<ActionResult> {
  if (!(await auditor())) return NOT_ALLOWED;
  const x = await getEngagement(id);
  if (!x) return { ok: false, error: "Engagement not found." };
  if (!engagementEditable(x.engagement.status)) return { ok: false, error: "The engagement can no longer change after the final report." };
  const { fields, error } = engagementFields(v);
  if (!fields) return { ok: false, error };
  // A scope change once approved needs a recorded reason (§05).
  const scopeChanged = (fields.scope ?? "") !== (x.engagement.scope ?? "") || fields.objective !== x.engagement.objective;
  if (scopeChanged && x.engagement.status !== "planned" && !clean(reason)) return { ok: false, error: "Say why the objective or scope changes." };
  const supabase = createClient();
  const { error: e } = await supabase.from("grc_engagements").update(fields).eq("id", id);
  if (e) return { ok: false, error: e.message };
  if (scopeChanged && x.engagement.status !== "planned") await grcLog("workflow", "grc_engagements", id, x.engagement.ref, `Scope changed: ${clean(reason, 2000)}`);
  refresh(id);
  return { ok: true };
}

export async function engagementStep(id: string, to: EngagementStatus, note?: string): Promise<ActionResult> {
  const a = await getGrcAccess();
  if (!a.member) return NOT_ALLOWED;
  const x = await getEngagement(id);
  if (!x) return { ok: false, error: "Engagement not found." };
  const { engagement: e, papers, findings, reports } = x;
  const check = engagementSteps({
    status: e.status,
    actorId: a.userId,
    leadId: e.lead_id,
    can: { edit: level(a, "audit.edit") !== "none", approve: level(a, "audit.approve") !== "none" },
    papersOpen: papers.filter((p) => p.status !== "signed_off").length,
    notesOpen: papers.reduce((n, p) => n + p.notes.filter((r) => !r.resolved_at).length, 0),
    findingsDraft: findings.filter((f) => f.status === "draft").length,
    findingsAwaitingResponse: findings.filter((f) => f.status === "released").length,
    findingsOpen: findings.filter((f) => f.status !== "closed").length,
    hasFinalReport: reports.some((r) => r.status === "final"),
  }).find((s) => s.to === to);
  if (!check) return { ok: false, error: "That step is not possible from here." };
  if (!check.allowed) return { ok: false, error: check.reason ?? "Not allowed." };
  if (to === "final_issued") return { ok: false, error: "Issue the final report from the Report section." };
  const why = clean(note, 2000);
  if (to === "cancelled" && !why) return { ok: false, error: "Give the reason for cancelling." };
  const supabase = createClient();
  const patch: Row = { status: to };
  if (why) patch.status_note = why;
  const { error } = await supabase.from("grc_engagements").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  await grcLog("workflow", "grc_engagements", id, e.ref, `${check.label}${why ? `: ${why}` : ""}`);
  // Closing records the audit date on the universe entry.
  if (to === "closed" && e.universe_id) {
    await supabase.from("grc_audit_universe").update({ last_audit_date: new Date().toISOString().slice(0, 10) }).eq("id", e.universe_id);
  }
  refresh(id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Working papers and review notes
// ---------------------------------------------------------------------------

export async function saveWorkpaper(engagementId: string, v: { title: string; kind: string; content: string; evidenceNote?: string }, id?: string): Promise<ActionResult> {
  const a = await auditor();
  if (!a) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  if (!x) return { ok: false, error: "Engagement not found." };
  if (!engagementEditable(x.engagement.status)) return { ok: false, error: "Working papers are closed after the final report." };
  const fields = { title: clean(v.title, 200), kind: clean(v.kind, 20), content: clean(v.content, 50000), evidence_note: clean(v.evidenceNote, 2000) || null };
  if (!fields.title) return { ok: false, error: "Give the paper a title." };
  if (!["program", "checklist", "sample", "working_paper", "other"].includes(fields.kind)) return { ok: false, error: "Choose the kind of paper." };
  const supabase = createClient();
  if (id) {
    const p = x.papers.find((w) => w.id === id);
    if (!p || p.status === "signed_off") return { ok: false, error: "A signed-off paper cannot change." };
    const { error } = await supabase.from("grc_workpapers").update({ ...fields, status: "draft" }).eq("id", id);
    if (error) return { ok: false, error: error.message };
  } else {
    const { error } = await supabase.from("grc_workpapers").insert({ ...fields, tenant_id: await tenantId(), engagement_id: engagementId, prepared_by: a.userId });
    if (error) return { ok: false, error: error.message };
  }
  refresh(engagementId);
  return { ok: true };
}

export async function workpaperStep(engagementId: string, id: string, to: "in_review" | "signed_off"): Promise<ActionResult> {
  const a = await getGrcAccess();
  if (!a.member) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  const p = x?.papers.find((w) => w.id === id);
  if (!x || !p) return { ok: false, error: "Paper not found." };
  if (p.status === "signed_off") return { ok: false, error: "Already signed off." };
  const supabase = createClient();
  if (to === "in_review") {
    if (level(a, "audit.edit") === "none") return NOT_ALLOWED;
    const { error } = await supabase.from("grc_workpapers").update({ status: "in_review" }).eq("id", id);
    if (error) return { ok: false, error: error.message };
  } else {
    if (level(a, "audit.approve") === "none" && level(a, "audit.edit") === "none") return NOT_ALLOWED;
    if (p.prepared_by === a.userId) return { ok: false, error: "You prepared this paper; someone else signs it off." };
    if (p.notes.some((n) => !n.resolved_at)) return { ok: false, error: "Resolve its review notes first." };
    const { error } = await supabase.from("grc_workpapers").update({ status: "signed_off", signed_off_by: a.userId, signed_off_at: new Date().toISOString() }).eq("id", id);
    if (error) return { ok: false, error: error.message };
    await grcLog("workflow", "grc_workpapers", id, `${x.engagement.ref} ${p.ref}`, `Signed off ${p.ref}`);
  }
  refresh(engagementId);
  return { ok: true };
}

export async function addReviewNote(engagementId: string, workpaperId: string, note: string): Promise<ActionResult> {
  if (!(await auditor()) && !(await approver())) return NOT_ALLOWED;
  const text = clean(note, 4000);
  if (!text) return { ok: false, error: "Write the note." };
  const supabase = createClient();
  const { error } = await supabase.from("grc_review_notes").insert({ tenant_id: await tenantId(), workpaper_id: workpaperId, note: text });
  if (error) return { ok: false, error: error.message };
  refresh(engagementId);
  return { ok: true };
}

/** The preparer answers a note; its author (or another approver) resolves it. */
export async function answerReviewNote(engagementId: string, noteId: string, v: { response?: string; resolve?: boolean }): Promise<ActionResult> {
  const a = await getGrcAccess();
  if (!a.member || (level(a, "audit.edit") === "none" && level(a, "audit.approve") === "none")) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  const n = x?.papers.flatMap((p) => p.notes).find((r) => r.id === noteId);
  if (!n) return { ok: false, error: "Note not found." };
  const patch: Row = {};
  if (clean(v.response)) patch.response = clean(v.response, 4000);
  if (v.resolve) {
    if (n.author_id !== a.userId && level(a, "audit.approve") === "none") return { ok: false, error: "The note's author resolves it." };
    Object.assign(patch, { resolved_by: a.userId, resolved_at: new Date().toISOString() });
  }
  if (!Object.keys(patch).length) return { ok: false, error: "Nothing to save." };
  const supabase = createClient();
  const { error } = await supabase.from("grc_review_notes").update(patch).eq("id", noteId);
  if (error) return { ok: false, error: error.message };
  refresh(engagementId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

export interface FindingInput {
  title: string;
  department: string;
  criteria?: string;
  condition?: string;
  cause?: string;
  effect?: string;
  rating?: string;
  recommendation?: string;
  evidenceNote?: string;
  riskId?: string;
  controlId?: string;
  repeatOf?: string;
}

export async function saveFinding(engagementId: string, v: FindingInput, id?: string): Promise<ActionResult> {
  if (!(await auditor())) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  if (!x) return { ok: false, error: "Engagement not found." };
  if (!engagementEditable(x.engagement.status)) return { ok: false, error: "Findings are closed after the final report." };
  const fields = {
    title: clean(v.title, 300),
    department: clean(v.department, 80) || x.engagement.department,
    criteria: clean(v.criteria) || null,
    condition: clean(v.condition) || null,
    cause: clean(v.cause) || null,
    effect: clean(v.effect) || null,
    rating: ["low", "moderate", "high", "critical"].includes(v.rating ?? "") ? v.rating : null,
    recommendation: clean(v.recommendation) || null,
    evidence_note: clean(v.evidenceNote, 2000) || null,
    risk_id: isUuid(v.riskId) ? v.riskId : null,
    control_id: isUuid(v.controlId) ? v.controlId : null,
    repeat_of: isUuid(v.repeatOf) ? v.repeatOf : null,
  };
  if (!fields.title) return { ok: false, error: "Give the finding a title." };
  const supabase = createClient();
  if (id) {
    const f = x.findings.find((r) => r.id === id);
    if (!f || f.status !== "draft") return { ok: false, error: "A released finding cannot be edited." };
    const { error } = await supabase.from("grc_findings").update(fields).eq("id", id);
    if (error) return { ok: false, error: error.message };
  } else {
    const { error } = await supabase.from("grc_findings").insert({ ...fields, tenant_id: await tenantId(), engagement_id: engagementId });
    if (error) return { ok: false, error: error.message };
  }
  refresh(engagementId);
  return { ok: true };
}

/** Release a complete finding to management (AUD-04): every field must be filled in. */
export async function releaseFinding(engagementId: string, id: string): Promise<ActionResult> {
  const a = await auditor();
  if (!a) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  const f = x?.findings.find((r) => r.id === id);
  if (!x || !f) return { ok: false, error: "Finding not found." };
  if (f.status !== "draft") return { ok: false, error: "Already released." };
  if (!["draft_report", "mgmt_response"].includes(x.engagement.status)) return { ok: false, error: "Findings are released once the review is complete (Draft report stage)." };
  const missing = missingFindingFields(f);
  if (missing.length) return { ok: false, error: `Complete first: ${missing.map((m) => FINDING_FIELD_LABEL[m]).join(", ")}.` };
  const supabase = createClient();
  const { error } = await supabase.from("grc_findings").update({ status: "released", released_by: a.userId, released_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  await grcLog("workflow", "grc_findings", id, `${x.engagement.ref} ${f.ref}`, `Released ${f.ref} to management`);
  refresh(engagementId);
  return { ok: true };
}

/** Management's response to a released finding of its departments (AUD-05). */
export async function respondFinding(findingId: string, v: { agreement: string; response: string }): Promise<ActionResult> {
  const a = await getGrcAccess();
  if (!a.member) return NOT_ALLOWED;
  const supabase = createClient();
  const { data: f } = await supabase.from("grc_findings").select("id, ref, status, department, engagement_id").eq("id", findingId).maybeSingle();
  if (!f) return { ok: false, error: "Finding not found." };
  if (f.status !== "released") return { ok: false, error: "This finding is not waiting for a response." };
  if (!can(a, "findings.respond", String(f.department), null)) return { ok: false, error: "You cannot respond for this department." };
  if (!["agree", "partially_agree", "disagree"].includes(v.agreement)) return { ok: false, error: "Say whether you agree." };
  const text = clean(v.response, 8000);
  if (!text) return { ok: false, error: "Write the response (and, if you disagree, why)." };
  const { data, error } = await supabase
    .from("grc_findings")
    .update({ status: "responded", response: text, response_agreement: v.agreement, response_by: a.userId, response_at: new Date().toISOString() })
    .eq("id", findingId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return NOT_ALLOWED;
  refresh(String(f.engagement_id));
  revalidatePath("/grc/findings");
  return { ok: true };
}

/** Internal Audit closes a finding once its follow-up is verified (AUD-06). */
export async function closeFinding(engagementId: string, id: string, note: string): Promise<ActionResult> {
  const a = await auditor();
  if (!a) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  const f = x?.findings.find((r) => r.id === id);
  if (!x || !f) return { ok: false, error: "Finding not found." };
  if (f.status !== "responded") return { ok: false, error: "Only a finding with management's response can be closed." };
  if (f.response_by === a.userId) return { ok: false, error: "You responded to this finding; someone else must close it." };
  const why = clean(note, 4000);
  if (!why) return { ok: false, error: "Say how the follow-up was verified." };
  const supabase = createClient();
  const { error } = await supabase.from("grc_findings").update({ status: "closed", closure_note: why, closed_by: a.userId, closed_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh(engagementId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export async function saveReportDraft(engagementId: string, v: { summary: string; opinion?: string; distribution: string }): Promise<ActionResult> {
  if (!(await auditor())) return NOT_ALLOWED;
  const x = await getEngagement(engagementId);
  if (!x) return { ok: false, error: "Engagement not found." };
  if (x.reports.some((r) => r.status === "final")) return { ok: false, error: "The final report is issued." };
  const fields = {
    summary: clean(v.summary, 20000),
    opinion: clean(v.opinion, 4000) || null,
    distribution: v.distribution.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean).slice(0, 50),
  };
  const supabase = createClient();
  const draft = x.reports.find((r) => r.status === "draft");
  const { error } = draft
    ? await supabase.from("grc_audit_reports").update(fields).eq("id", draft.id)
    : await supabase.from("grc_audit_reports").insert({ ...fields, tenant_id: await tenantId(), engagement_id: engagementId, version: (x.reports[0]?.version ?? 0) + 1 });
  if (error) return { ok: false, error: error.message };
  refresh(engagementId);
  return { ok: true };
}

/** Issue the final report: findings and responses frozen into it; the engagement moves to Final issued. */
export async function issueReport(engagementId: string): Promise<ActionResult> {
  const a = await approver();
  if (!a) return { ok: false, error: "Needs audit approval authority." };
  const x = await getEngagement(engagementId);
  if (!x) return { ok: false, error: "Engagement not found." };
  const { engagement: e, findings, reports } = x;
  if (e.status !== "mgmt_response") return { ok: false, error: "The report is issued at the Management response stage." };
  if (e.lead_id === a.userId) return { ok: false, error: "The lead auditor cannot issue their own report; another approver must." };
  if (findings.some((f) => f.status === "draft" || f.status === "released")) return { ok: false, error: "Every finding needs to be released and answered by management first." };
  const draft = reports.find((r) => r.status === "draft");
  if (!draft || !draft.summary.trim()) return { ok: false, error: "Write and save the report summary first." };
  const snapshot = {
    engagement: { ref: e.ref, title: e.title, department: e.department, objective: e.objective, scope: e.scope, planned_start: e.planned_start, planned_end: e.planned_end },
    findings: findings.map((f) => ({
      ref: f.ref, title: f.title, rating: f.rating, criteria: f.criteria, condition: f.condition, cause: f.cause, effect: f.effect,
      recommendation: f.recommendation, response_agreement: f.response_agreement, response: f.response, response_at: f.response_at,
    })),
    issued_at: new Date().toISOString(),
  };
  const supabase = createClient();
  const now = new Date().toISOString();
  const { error } = await supabase.from("grc_audit_reports").update({ status: "final", snapshot, issued_by: a.userId, issued_at: now }).eq("id", draft.id);
  if (error) return { ok: false, error: error.message };
  const { error: e2 } = await supabase.from("grc_engagements").update({ status: "final_issued" }).eq("id", engagementId);
  if (e2) return { ok: false, error: e2.message };
  await grcLog("workflow", "grc_audit_reports", draft.id, e.ref, `Issued final report v${draft.version}; distribution: ${draft.distribution.join(", ") || "none listed"}`);
  refresh(engagementId);
  return { ok: true };
}
