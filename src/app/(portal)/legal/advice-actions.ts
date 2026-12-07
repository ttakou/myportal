"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getLegalAccess, level } from "@/lib/legal/access";

/**
 * Advisory requests and powers of attorney (§10). The database decides what
 * a requester may change (withdraw, close with feedback, reply) and what only
 * Legal may do; an opinion reaches the requester only through release by a
 * second, authorised reviewer.
 */

const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const CATEGORIES = ["contract_review", "legal_opinion", "compliance", "corporate", "employment", "dispute", "regulatory", "other"];
const URGENCY = ["low", "normal", "high", "urgent"];

async function tenant(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
function refresh(id?: string) {
  revalidatePath("/legal/advice");
  if (id) revalidatePath(`/legal/advice/${id}`);
}
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates/.test(e.message) ? e.message : fallback });

export async function submitRequest(v: Record<string, string>): Promise<ActionResult & { id?: string }> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "advice.request") === "none") return NOT_ALLOWED;
  const category = oneOf(v.category, CATEGORIES);
  const urgency = oneOf(v.urgency, URGENCY) ?? "normal";
  if (clean(v.title).length < 3 || !category || !clean(v.requested_outcome)) return { ok: false, error: "Give a title, the category and what you need from Legal." };
  const rawValue = clean(v.contract_value).replace(/[\s,]/g, "");
  const contractValue = rawValue && Number.isFinite(Number(rawValue)) && Number(rawValue) >= 0 ? Math.round(Number(rawValue) * 100) / 100 : null;
  if (rawValue && contractValue == null) return { ok: false, error: "The contract value is not a number." };
  if (contractValue != null && !/^[A-Z]{3}$/.test(clean(v.contract_currency).toUpperCase())) return { ok: false, error: "Give the currency of the contract value (e.g. XAF)." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_advice_requests")
    .insert({
      tenant_id: await tenant(),
      title: clean(v.title, 300),
      category,
      urgency,
      department: clean(v.department, 80) || null,
      requested_outcome: clean(v.requested_outcome, 2000),
      details: clean(v.details, 8000) || null,
      contract_ref: clean(v.contract_ref, 120) || null,
      contract_version: clean(v.contract_version, 60) || null,
      counterparty: clean(v.counterparty, 300) || null,
      contract_type: clean(v.contract_type, 120) || null,
      contract_value: contractValue,
      contract_currency: contractValue != null && /^[A-Z]{3}$/.test(clean(v.contract_currency).toUpperCase()) ? clean(v.contract_currency).toUpperCase() : null,
    })
    .select("id")
    .single();
  if (error || !data) return fail(error, "Could not submit the request.");
  refresh();
  return { ok: true, id: String(data.id) };
}

/** Legal: acknowledge / assign / reclassify / move the request on (never "delivered" by hand). */
export async function triage(id: string, v: { assigneeId?: string; status?: string; confidentiality?: string; urgency?: string; targetDate?: string }): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "advice.handle") === "none" || !isUuid(id)) return NOT_ALLOWED;
  const patch: Record<string, unknown> = {};
  if (v.assigneeId !== undefined) {
    if (!isUuid(v.assigneeId)) return { ok: false, error: "Choose who handles it." };
    const supabase = createClient();
    const { data: lvl } = await supabase.rpc("legal_level_of", { p_profile: v.assigneeId, cap: "advice.handle" });
    if (lvl !== "all" && lvl !== "assigned") return { ok: false, error: "That person cannot handle legal requests." };
    patch.assignee_id = v.assigneeId;
  }
  if (v.status) {
    const s = oneOf(v.status, ["in_progress", "clarification", "pending_approval", "closed"]);
    if (!s) return NOT_ALLOWED;
    patch.status = s;
  }
  if (v.confidentiality) patch.confidentiality = oneOf(v.confidentiality, ["internal", "confidential", "restricted"]) ?? undefined;
  if (v.urgency) patch.urgency = oneOf(v.urgency, URGENCY) ?? undefined;
  if (v.targetDate) patch.target_date = date(v.targetDate) ?? undefined;
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
  if (!Object.keys(patch).length) return { ok: true };
  if (patch.assignee_id && !patch.status) patch.status = "in_progress";
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_advice_requests").update(patch).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this request.");
  refresh(id);
  return { ok: true };
}

export async function addMessage(id: string, kind: "question" | "reply" | "note", body: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(id) || !["question", "reply", "note"].includes(kind)) return NOT_ALLOWED;
  if (!clean(body)) return { ok: false, error: "Write the message." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_advice_messages").insert({ tenant_id: await tenant(), request_id: id, kind, body: clean(body, 8000) });
  if (error) return fail(error, "Not allowed on this request.");
  // A question to the requester puts the request in "waiting for your information".
  if (kind === "question") await supabase.from("legal_advice_requests").update({ status: "clarification" }).eq("id", id).in("status", ["submitted", "in_progress"]);
  refresh(id);
  return { ok: true };
}

export async function saveOpinion(id: string, body: string, opinionId?: string, verdict?: { clearance?: string; conditions?: string }): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "advice.handle") === "none" || !isUuid(id)) return NOT_ALLOWED;
  if (clean(body).length < 10) return { ok: false, error: "Write the opinion." };
  const clearance = oneOf(verdict?.clearance, ["cleared", "cleared_with_conditions", "not_cleared"]);
  const extra = { clearance, conditions: clearance === "cleared_with_conditions" ? clean(verdict?.conditions, 4000) || null : null };
  const supabase = createClient();
  if (opinionId) {
    if (!isUuid(opinionId)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("legal_advice_opinions").update({ body: clean(body, 20000), ...extra }).eq("id", opinionId).eq("status", "draft").select("id");
    if (error || !data?.length) return fail(error, "Only a draft can be edited.");
  } else {
    const { error } = await supabase.from("legal_advice_opinions").insert({ tenant_id: await tenant(), request_id: id, body: clean(body, 20000), ...extra });
    if (error) return fail(error, "Not allowed on this request.");
    await supabase.from("legal_advice_requests").update({ status: "pending_approval" }).eq("id", id).in("status", ["submitted", "in_progress", "clarification"]);
  }
  refresh(id);
  return { ok: true };
}

export async function releaseOpinion(id: string, opinionId: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(opinionId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_release_opinion", { p_opinion: opinionId });
  if (error) return { ok: false, error: error.message };
  refresh(id);
  return { ok: true };
}

/** Requester: withdraw before the answer, or close with a rating after it. */
export async function requesterStep(id: string, step: "withdraw" | "close", v: { satisfaction?: string; feedback?: string }): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const patch =
    step === "withdraw"
      ? { status: "withdrawn" }
      : { status: "closed", satisfaction: v.satisfaction ? Math.min(5, Math.max(1, Math.round(Number(v.satisfaction)))) : null, feedback: clean(v.feedback, 2000) || null };
  const { data, error } = await supabase.from("legal_advice_requests").update(patch).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed.");
  refresh(id);
  return { ok: true };
}

/** Escalate to a matter: link an existing matter by reference. */
export async function linkMatter(id: string, matterRef: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "advice.handle") === "none" || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data: m } = await supabase.from("legal_matters").select("id").ilike("ref", clean(matterRef, 40)).maybeSingle();
  if (!m) return { ok: false, error: "No matter with that reference that you may see." };
  const { data, error } = await supabase.from("legal_advice_requests").update({ matter_id: m.id }).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed.");
  refresh(id);
  return { ok: true };
}

export async function savePower(v: Record<string, string>, id?: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "poa.manage") === "none") return NOT_ALLOWED;
  if (clean(v.holder_name).length < 2 || clean(v.grantor).length < 2 || !clean(v.scope) || !date(v.issued_on)) {
    return { ok: false, error: "Give the holder, the grantor, the scope and the date issued." };
  }
  const row = {
    holder_name: clean(v.holder_name, 200),
    holder_id: isUuid(v.holder_id) ? v.holder_id : null,
    grantor: clean(v.grantor, 200),
    scope: clean(v.scope, 2000),
    limits: clean(v.limits, 1000) || null,
    issued_on: date(v.issued_on),
    expires_on: date(v.expires_on),
    document_ref: clean(v.document_ref, 200) || null,
  };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("legal_powers").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Could not save.");
  } else {
    const { error } = await supabase.from("legal_powers").insert({ ...row, tenant_id: await tenant() });
    if (error) return fail(error, "Could not save.");
  }
  revalidatePath("/legal/powers");
  return { ok: true };
}

export async function revokePower(id: string, reason: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "poa.manage") === "none" || !isUuid(id)) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Give the reason." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_powers")
    .update({ status: "revoked", revoked_on: new Date().toISOString().slice(0, 10), revoke_reason: clean(reason, 1000) })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) return fail(error, "Could not revoke.");
  revalidatePath("/legal/powers");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Contract review: clause comments
// ---------------------------------------------------------------------------
const SEVERITIES = ["must_change", "should_change", "suggestion"];

export async function addContractComment(id: string, v: Record<string, string>): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "advice.handle") === "none" || !isUuid(id)) return NOT_ALLOWED;
  if (!clean(v.clause_ref) || !clean(v.comment)) return { ok: false, error: "Give the clause and the comment." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_contract_comments").insert({
    tenant_id: await tenant(),
    request_id: id,
    clause_ref: clean(v.clause_ref, 120),
    original_text: clean(v.original_text, 4000) || null,
    comment: clean(v.comment, 4000),
    proposed_text: clean(v.proposed_text, 4000) || null,
    severity: oneOf(v.severity, SEVERITIES) ?? "should_change",
    author_id: a.userId,
  });
  if (error) return fail(error, "Not allowed on this request.");
  refresh(id);
  return { ok: true };
}

/** Follow-up of a comment (Legal, or the requester once the review is delivered). */
export async function commentStatus(id: string, commentId: string, status: string, note: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  const st = oneOf(status, ["open", "accepted", "rejected", "resolved"]);
  if (!a.member || !isUuid(id) || !isUuid(commentId) || !st) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_contract_comments").update({ status: st, resolution_note: clean(note, 2000) || null }).eq("id", commentId).select("id");
  if (error || !data?.length) return fail(error, "Not allowed.");
  refresh(id);
  return { ok: true };
}

export async function deleteContractComment(id: string, commentId: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(id) || !isUuid(commentId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_contract_comments").delete().eq("id", commentId).select("id");
  if (error || !data?.length) return fail(error, "Comments on a delivered review are kept.");
  refresh(id);
  return { ok: true };
}
