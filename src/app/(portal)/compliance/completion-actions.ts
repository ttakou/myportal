"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActionResult } from "@/types/actions";
import { getCachedUser } from "@/lib/auth";
import { cmpLog, getCmpAccess, level } from "@/lib/compliance/access";
import { parseCsv } from "@/lib/compliance/governance";
import { isDomain, KIND_LABEL } from "@/lib/compliance/registers";

/**
 * Stage 5: ethics, acknowledgements, assessments, correspondence, records,
 * delegation, report versions, calendar link, register import, MyGRC links.
 * The database decides; these actions shape input and translate refusals.
 */

type V = Record<string, string | undefined>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission denied|duplicate key/.test(e.message) ? e.message : fallback });

async function member() {
  const a = await getCmpAccess();
  return a.member ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
async function rpc(fn: string, args: Record<string, unknown>, paths: string[], needMember = true): Promise<ActionResult> {
  if (needMember && !(await member())) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: error.message };
  for (const p of paths) revalidatePath(p);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Ethics — declarants need no MyCompliance access
// ---------------------------------------------------------------------------
const ETHICS_KINDS = ["conflict_of_interest", "gift_received", "gift_offered", "hospitality", "outside_activity", "related_party", "other"];

export async function submitDeclaration(v: V, id?: string): Promise<ActionResult> {
  const user = await getCachedUser();
  if (!user) return NOT_ALLOWED;
  if (clean(v.title).length < 3 || clean(v.details).length < 10) return { ok: false, error: "Give a short title and describe the situation (at least a sentence)." };
  const raw = clean(v.value_amount).replace(/[\s,]/g, "");
  const amount = raw ? Number(raw) : null;
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return { ok: false, error: "The value is not a number." };
  const currency = amount !== null ? clean(v.value_currency).toUpperCase() : null;
  if (amount !== null && !/^[A-Z]{3}$/.test(currency ?? "")) return { ok: false, error: "Give the currency of the value (e.g. XAF)." };
  const row = {
    kind: oneOf(v.kind, ETHICS_KINDS) ?? "other",
    title: clean(v.title, 200),
    details: clean(v.details, 8000),
    counterparty: clean(v.counterparty, 200) || null,
    occurred_on: date(v.occurred_on),
    period_label: clean(v.period_label, 40) || null,
    value_amount: amount,
    value_currency: currency,
  };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_ethics_declarations").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "It can only be corrected before review starts.");
  } else {
    const { error } = await supabase.from("cmp_ethics_declarations").insert({ ...row, tenant_id: await tenantId(), declarant_id: user.id });
    if (error) return fail(error, "Could not record the declaration.");
  }
  revalidatePath("/account/declarations");
  return { ok: true };
}

export async function withdrawDeclaration(id: string, note: string): Promise<ActionResult> {
  if (!isUuid(id) || !(await getCachedUser())) return NOT_ALLOWED;
  return rpc("cmp_ethics_step", { p_id: id, p_step: "withdraw", p_note: clean(note, 2000) || null }, ["/account/declarations"], false);
}

export async function ethicsStep(id: string, step: string, v: V): Promise<ActionResult> {
  if (!isUuid(id) || !["assign", "approve", "mitigate", "reject", "rereview"].includes(step)) return NOT_ALLOWED;
  return rpc(
    "cmp_ethics_step",
    { p_id: id, p_step: step, p_note: clean(v.note, 4000) || null, p_reviewer: isUuid(v.reviewer_id) ? v.reviewer_id : null, p_mitigation: clean(v.mitigation, 4000) || null, p_review_date: date(v.review_date) },
    [`/compliance/ethics/${id}`, "/compliance/ethics"],
  );
}

export async function acknowledge(id: string, trainingOn: string): Promise<ActionResult> {
  if (!isUuid(id) || !(await getCachedUser())) return NOT_ALLOWED;
  return rpc("cmp_acknowledge", { p_id: id, p_training_on: date(trainingOn) }, ["/account/declarations"], false);
}

export async function saveAckCampaign(v: V & { departments?: string }): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "ethics.manage") === "none") return NOT_ALLOWED;
  if (clean(v.title).length < 3 || clean(v.statement).length < 10) return { ok: false, error: "Give the title and the statement people acknowledge." };
  const supabase = createClient();
  const { error } = await supabase.from("cmp_ack_campaigns").insert({
    tenant_id: await tenantId(),
    title: clean(v.title, 200),
    kind: oneOf(v.kind, ["code_of_conduct", "policy", "training"]) ?? "code_of_conduct",
    statement: clean(v.statement, 4000),
    source_id: isUuid(v.source_id) ? v.source_id : null,
    departments: clean(v.departments, 4000).split("\n").map((d) => d.trim()).filter(Boolean),
    due_date: date(v.due_date),
  });
  if (error) return fail(error, "Could not create the campaign.");
  revalidatePath("/compliance/ethics");
  return { ok: true };
}

export async function ackCampaignStep(id: string, step: "launch" | "close"): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_ack_campaign_step", { p_id: id, p_step: step }, ["/compliance/ethics"]);
}

// ---------------------------------------------------------------------------
// Assessments
// ---------------------------------------------------------------------------
export async function saveAsmTemplate(v: V): Promise<ActionResult & { id?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  if (clean(v.title).length < 3) return { ok: false, error: "Name the template." };
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_asm_templates").insert({ tenant_id: await tenantId(), title: clean(v.title, 200), description: clean(v.description, 4000) || null }).select("id").single();
  if (error || !data) return fail(error, "Not allowed.");
  revalidatePath("/compliance/assessments");
  return { ok: true, id: String(data.id) };
}

export async function saveAsmQuestion(templateId: string, v: V, id?: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(templateId)) return NOT_ALLOWED;
  if (clean(v.question).length < 5) return { ok: false, error: "Write the question." };
  const row = {
    question: clean(v.question, 1000),
    guidance: clean(v.guidance, 2000) || null,
    ordinal: Math.max(1, Math.min(999, Math.round(Number(v.ordinal) || 1))),
    evidence_required: v.evidence_required === "true",
    control_ref: clean(v.control_ref, 120) || null,
    obligation_id: isUuid(v.obligation_id) ? v.obligation_id : null,
  };
  const supabase = createClient();
  const { error } = id && isUuid(id)
    ? await supabase.from("cmp_asm_questions").update(row).eq("id", id)
    : await supabase.from("cmp_asm_questions").insert({ ...row, tenant_id: await tenantId(), template_id: templateId });
  if (error) return fail(error, "Not allowed.");
  revalidatePath(`/compliance/assessments/templates/${templateId}`);
  return { ok: true };
}

export async function deleteAsmQuestion(templateId: string, id: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_asm_questions").delete().eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Questions are fixed once the template is active.");
  revalidatePath(`/compliance/assessments/templates/${templateId}`);
  return { ok: true };
}

export async function asmTemplateStep(id: string, step: "activate" | "retire"): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_asm_template_step", { p_id: id, p_step: step }, [`/compliance/assessments/templates/${id}`, "/compliance/assessments"]);
}

export async function saveAsmCampaign(v: V & { departments?: string }): Promise<ActionResult & { id?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  const departments = (v.departments ?? "").split("\n").map((d) => d.trim()).filter(Boolean);
  if (!isUuid(v.template_id) || clean(v.title).length < 3 || !clean(v.period_label) || !departments.length) return { ok: false, error: "Choose the template, title, period and at least one department." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_asm_campaigns")
    .insert({
      tenant_id: await tenantId(),
      template_id: v.template_id,
      title: clean(v.title, 200),
      period_label: clean(v.period_label, 40),
      departments,
      opens_on: date(v.opens_on),
      due_date: date(v.due_date),
      reviewer_id: isUuid(v.reviewer_id) ? v.reviewer_id : null,
      grc_engagement_id: isUuid(v.grc_engagement_id) ? v.grc_engagement_id : null,
    })
    .select("id")
    .single();
  if (error || !data) return fail(error, "Not allowed.");
  revalidatePath("/compliance/assessments");
  return { ok: true, id: String(data.id) };
}

export async function asmCampaignStep(id: string, step: "launch" | "close"): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_asm_campaign_step", { p_id: id, p_step: step }, [`/compliance/assessments/campaigns/${id}`, "/compliance/assessments"]);
}

export async function saveAnswer(responseId: string, answerId: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(answerId)) return NOT_ALLOWED;
  const rating = oneOf(v.rating, ["compliant", "partial", "non_compliant", "not_applicable"]);
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_asm_answers").update({ rating, comment: clean(v.comment, 4000) || null }).eq("id", answerId).select("id");
  if (error || !data?.length) return fail(error, "Only the department fills in its open self-assessment.");
  revalidatePath(`/compliance/assessments/responses/${responseId}`);
  return { ok: true };
}

export async function reviewAnswer(responseId: string, answerId: string, review: string, note: string): Promise<ActionResult> {
  if (!isUuid(answerId)) return NOT_ALLOWED;
  return rpc("cmp_asm_review_answer", { p_id: answerId, p_review: review, p_note: clean(note, 2000) || null }, [`/compliance/assessments/responses/${responseId}`]);
}

export async function responseStep(id: string, step: "submit" | "complete_review" | "return" | "certify", note: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_asm_response_step", { p_id: id, p_step: step, p_note: clean(note, 2000) || null }, [`/compliance/assessments/responses/${id}`, "/compliance/assessments", "/compliance/exceptions"]);
}

export async function setRespondent(responseId: string, profileId: string | null): Promise<ActionResult> {
  if (!(await member()) || !isUuid(responseId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_asm_responses").update({ respondent_id: isUuid(profileId) ? profileId : null }).eq("id", responseId).select("id");
  if (error || !data?.length) return fail(error, "Not allowed.");
  revalidatePath(`/compliance/assessments/responses/${responseId}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Correspondence
// ---------------------------------------------------------------------------
export async function saveCorrespondence(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  if (clean(v.authority).length < 2 || clean(v.subject).length < 3 || !clean(v.department)) return { ok: false, error: "Give the authority, subject and department." };
  const responseRequired = v.response_required === "true";
  if (responseRequired && !date(v.response_due)) return { ok: false, error: "Give the reply due date." };
  const row: Record<string, unknown> = {
    direction: v.direction === "outgoing" ? "outgoing" : "incoming",
    authority: clean(v.authority, 200),
    subject: clean(v.subject, 300),
    summary: clean(v.summary, 8000) || null,
    letter_ref: clean(v.letter_ref, 120) || null,
    letter_date: date(v.letter_date),
    department: clean(v.department, 80),
    owner_id: isUuid(v.owner_id) ? v.owner_id : null,
    source_id: isUuid(v.source_id) ? v.source_id : null,
    obligation_id: isUuid(v.obligation_id) ? v.obligation_id : null,
    permit_id: isUuid(v.permit_id) ? v.permit_id : null,
    response_required: responseRequired,
    response_due: responseRequired ? date(v.response_due) : null,
    responded_on: date(v.responded_on),
    status: oneOf(v.status, ["open", "answered", "closed"]) ?? "open",
  };
  if (level(a, "sources.validate") === "all" || level(a, "obligations.approve") === "all") row.restricted = v.restricted === "true";
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_correspondence").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this letter.");
    revalidatePath(`/compliance/correspondence/${id}`);
    return { ok: true, id };
  }
  const { data, error } = await supabase.from("cmp_correspondence").insert({ ...row, tenant_id: await tenantId(), reply_to_id: isUuid(v.reply_to_id) ? v.reply_to_id : null, logged_on: date(v.logged_on) ?? undefined }).select("id").single();
  if (error || !data) return fail(error, "Could not log the letter.");
  revalidatePath("/compliance/correspondence");
  if (isUuid(v.reply_to_id)) revalidatePath(`/compliance/correspondence/${v.reply_to_id}`);
  return { ok: true, id: String(data.id) };
}

// ---------------------------------------------------------------------------
// Records: legal hold and disposal
// ---------------------------------------------------------------------------
export async function holdFile(id: string, hold: boolean, reason: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_file_hold", { p_id: id, p_hold: hold, p_reason: clean(reason, 500) || null }, ["/compliance/records"]);
}

export async function disposeFile(id: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data: path, error } = await supabase.rpc("cmp_file_dispose", { p_id: id });
  if (error) return { ok: false, error: error.message };
  if (typeof path === "string" && path) {
    const admin = createAdminClient();
    if (admin) await admin.storage.from("compliance-docs").remove([path]);
  }
  revalidatePath("/compliance/records");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Delegation
// ---------------------------------------------------------------------------
export async function delegate(v: V & { departments?: string }): Promise<ActionResult> {
  if (!isUuid(v.profile_id)) return { ok: false, error: "Choose the delegate." };
  const departments = (v.departments ?? "").split(",").map((d) => d.trim()).filter(Boolean);
  return rpc("cmp_delegate", { p_to: v.profile_id, p_role: clean(v.role_key, 60), p_departments: departments, p_until: date(v.until), p_note: clean(v.note, 500) }, ["/compliance/delegations"]);
}
export async function revokeDelegation(id: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_revoke_delegation", { p_id: id }, ["/compliance/delegations", "/compliance/access"]);
}

// ---------------------------------------------------------------------------
// Report versions and calendar link
// ---------------------------------------------------------------------------
export async function takeSnapshot(v: V): Promise<ActionResult & { id?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.rpc("cmp_snapshot_create", {
    p_title: clean(v.title, 200),
    p_from: date(v.from),
    p_to: date(v.to),
    p_department: clean(v.department, 120) || null,
    p_category: clean(v.category, 120) || null,
    p_entity: clean(v.entity, 120) || null,
    p_asset: clean(v.asset, 120) || null,
    p_severity: oneOf(v.severity, ["low", "medium", "high", "critical"]),
  });
  if (error || !data) return { ok: false, error: error?.message ?? "Could not take the report version." };
  revalidatePath("/compliance/reports");
  return { ok: true, id: String(data) };
}
export async function snapshotStep(id: string, step: "approve" | "withdraw", note: string): Promise<ActionResult> {
  if (!isUuid(id)) return NOT_ALLOWED;
  return rpc("cmp_snapshot_step", { p_id: id, p_step: step, p_note: clean(note, 1000) || null }, [`/compliance/reports/versions/${id}`, "/compliance/reports"]);
}

export async function issueCalendarLink(): Promise<ActionResult & { token?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.rpc("cmp_calendar_token_rotate");
  if (error || !data) return { ok: false, error: error?.message ?? "Could not issue the link." };
  revalidatePath("/compliance/calendar");
  return { ok: true, token: String(data) };
}
export async function revokeCalendarLink(): Promise<ActionResult> {
  return rpc("cmp_calendar_token_revoke", {}, ["/compliance/calendar"]);
}

// ---------------------------------------------------------------------------
// Settings for stage 5
// ---------------------------------------------------------------------------
export async function saveAdvancedSettings(v: { categoryReminders: string; retentionYears: number; ethicsReviewDays: number }): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "access.manage") !== "all") return NOT_ALLOWED;
  const map: Record<string, number[]> = {};
  for (const line of v.categoryReminders.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [cat, days] = line.split(":");
    const list = [...new Set((days ?? "").split(/[\s,;]+/).filter(Boolean).map(Number))];
    if (!cat?.trim() || !list.length || list.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) return { ok: false, error: `Reminder line "${line}": write "Category: 30, 7, 1".` };
    map[cat.trim()] = list.sort((x, y) => y - x);
  }
  const years = Math.round(Number(v.retentionYears));
  const ethics = Math.round(Number(v.ethicsReviewDays));
  if (!(years >= 1 && years <= 50) || !(ethics >= 1 && ethics <= 90)) return { ok: false, error: "Retention 1–50 years; ethics review target 1–90 days." };
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_settings").update({ category_reminders: map, retention_years: years, ethics_review_days: ethics }).eq("tenant_id", await tenantId()).select("tenant_id");
  if (error || !data?.length) return { ok: false, error: "Could not save." };
  revalidatePath("/compliance/access");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// MyGRC links on a non-compliance (references the reader can see in MyGRC)
// ---------------------------------------------------------------------------
export async function linkGrc(exceptionId: string, riskId: string | null, actionId: string | null): Promise<ActionResult> {
  if (!(await member()) || !isUuid(exceptionId)) return NOT_ALLOWED;
  const supabase = createClient();
  if (riskId) {
    const { data } = await supabase.from("grc_risks").select("id").eq("id", riskId).maybeSingle();
    if (!data) return { ok: false, error: "That MyGRC risk is not visible to you." };
  }
  if (actionId) {
    const { data } = await supabase.from("grc_actions").select("id").eq("id", actionId).maybeSingle();
    if (!data) return { ok: false, error: "That MyGRC action is not visible to you." };
  }
  const { data, error } = await supabase.from("cmp_exceptions").update({ grc_risk_id: isUuid(riskId) ? riskId : null, grc_action_id: isUuid(actionId) ? actionId : null }).eq("id", exceptionId).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this record.");
  revalidatePath(`/compliance/exceptions/${exceptionId}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Register import (CMP-OPS-002 / TPR): new items, or status updates by reference
// ---------------------------------------------------------------------------
export interface RegisterImportLine { line: number; action?: "create" | "update"; ref?: string; error?: string }

export async function importRegister(domain: string, csv: string, fileName: string): Promise<{ ok: boolean; error?: string; report?: RegisterImportLine[]; created?: number; updated?: number }> {
  const a = await member();
  if (!a || !isDomain(domain) || level(a, "registers.manage") === "none") return { ok: false, error: "Not allowed." };
  const rows = parseCsv(String(csv ?? "").slice(0, 2_000_000));
  if (!rows.length || rows.length > 2000) return { ok: false, error: "The file must have a header row and 1 to 2000 lines." };
  const kinds = KIND_LABEL[domain];
  const report: RegisterImportLine[] = [];
  const creates: Record<string, unknown>[] = [];
  const updates: { ref: string; row: Record<string, unknown> }[] = [];
  const tenant = await tenantId();
  rows.forEach((r, i) => {
    const line = i + 2;
    const exp = r.expiry_date || r.valid_until ? date(r.expiry_date || r.valid_until) : null;
    const due = r.due_date ? date(r.due_date) : null;
    const asOf = r.external_as_of || r.status_as_of ? date(r.external_as_of || r.status_as_of) : null;
    if ((r.expiry_date && !exp) || (r.due_date && !due) || ((r.external_as_of || r.status_as_of) && !asOf)) return report.push({ line, error: "Dates must be YYYY-MM-DD." });
    if (r.ref) {
      const row: Record<string, unknown> = {};
      if (exp) row.expiry_date = exp;
      if (due) row.due_date = due;
      if (r.external_ref) row.external_ref = clean(r.external_ref, 200);
      if (asOf) row.external_as_of = asOf;
      if (!Object.keys(row).length) return report.push({ line, error: "Nothing to update." });
      updates.push({ ref: clean(r.ref, 40), row });
      return report.push({ line, action: "update", ref: r.ref });
    }
    const kind = (r.kind ?? "").trim();
    if (!kinds[kind]) return report.push({ line, error: `Unknown type "${kind}" (${Object.keys(kinds).join(", ")}).` });
    if (clean(r.title).length < 3 || !clean(r.department)) return report.push({ line, error: "Give the title and the department." });
    creates.push({
      tenant_id: tenant, domain, kind, title: clean(r.title, 300), department: clean(r.department, 80),
      counterparty: clean(r.counterparty, 200) || null, counterparty_ref: clean(r.counterparty_ref, 120) || null,
      equipment_ref: clean(r.equipment_ref, 120) || null, asset: clean(r.asset, 120) || null,
      due_date: due, expiry_date: exp, external_ref: clean(r.external_ref, 200) || null, external_as_of: asOf,
      mandatory: !/^(no|false|0)$/i.test(r.mandatory ?? ""),
    });
    return report.push({ line, action: "create" });
  });
  if (report.some((x) => x.error)) return { ok: false, error: "Fix the lines in error; nothing was imported.", report };
  const supabase = createClient();
  // Updates first, each checked: an unknown or forbidden reference stops the import.
  for (const u of updates) {
    const { data, error } = await supabase.from("cmp_register_items").update(u.row).eq("ref", u.ref).eq("domain", domain).select("id");
    if (error || !data?.length) return { ok: false, error: `${u.ref}: ${fail(error, "unknown, closed or not yours to update").error} (earlier lines were applied).`, report };
  }
  if (creates.length) {
    const { error } = await supabase.from("cmp_register_items").insert(creates);
    if (error) return { ok: false, error: fail(error, "Not allowed to create some of these items (department?).").error, report };
  }
  await cmpLog("create", "cmp_register_items", null, null, `Imported ${creates.length} new / ${updates.length} updated ${domain} item(s) from ${clean(fileName, 200)}`);
  revalidatePath(`/compliance/domains/${domain}`);
  return { ok: true, report, created: creates.length, updated: updates.length };
}
