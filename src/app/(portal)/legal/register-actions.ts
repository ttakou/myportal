"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";

/**
 * Pre-litigation claims, the legal mail register, arbitrators, recovery steps
 * and lessons learned. The screens only offer what the user may do; the
 * database decides in every case (row rules, guards, append-only history).
 */

type V = Record<string, string | undefined>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const ccy = (s: unknown) => (typeof s === "string" && /^[A-Z]{3}$/.test(s.trim().toUpperCase()) ? s.trim().toUpperCase() : null);
const amount = (s: unknown) => {
  if (typeof s !== "string" || !s.trim()) return null;
  const n = Number(s.replace(/[\s,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
};
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission/.test(e.message) ? e.message : fallback });

async function tenant(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
async function member() {
  const a = await getLegalAccess();
  return a.member ? a : null;
}

// ---------------------------------------------------------------------------
// Pre-litigation claims
// ---------------------------------------------------------------------------
const CLAIM_KINDS = ["complaint", "demand_letter", "formal_notice", "potential_claim", "other"];
const RISKS = ["low", "medium", "high", "critical"];
const CONF = ["internal", "confidential", "restricted"];

export async function createClaim(v: V): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a || level(a, "matters.edit") === "none") return NOT_ALLOWED;
  const direction = oneOf(v.direction, ["received", "sent"]);
  const kind = oneOf(v.kind, CLAIM_KINDS);
  if (!direction || !kind || clean(v.title).length < 3 || clean(v.counterparty).length < 2) return { ok: false, error: "Give the direction, the kind, a title and the counterparty." };
  const amt = amount(v.amount_claimed);
  if (Number.isNaN(amt)) return { ok: false, error: "The amount is not a number." };
  if (amt != null && !ccy(v.currency)) return { ok: false, error: "Give the currency of the amount (e.g. XAF)." };
  const officer = isUuid(v.officer_id) ? v.officer_id : a.userId;
  if (level(a, "matters.edit") !== "all" && officer !== a.userId) return { ok: false, error: "You can register claims you handle yourself." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_claims")
    .insert({
      tenant_id: await tenant(),
      direction,
      kind,
      title: clean(v.title, 300),
      counterparty: clean(v.counterparty, 300),
      summary: clean(v.summary, 8000) || null,
      received_on: date(v.received_on) ?? new Date().toISOString().slice(0, 10),
      response_due: date(v.response_due),
      currency: amt != null ? ccy(v.currency) : null,
      amount_claimed: amt,
      department: clean(v.department, 80) || null,
      officer_id: officer,
      risk_rating: oneOf(v.risk_rating, RISKS) ?? "medium",
      confidentiality: oneOf(v.confidentiality, CONF) ?? "confidential",
    })
    .select("id")
    .single();
  if (error || !data) return fail(error, "Could not register the claim.");
  revalidatePath("/legal/claims");
  return { ok: true, id: String(data.id) };
}

export async function updateClaim(id: string, v: V): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id)) return NOT_ALLOWED;
  const patch: Record<string, unknown> = {};
  if (v.status !== undefined) {
    const st = oneOf(v.status, ["open", "under_review", "negotiating", "responded", "settled", "rejected", "closed", "withdrawn"]);
    if (!st) return NOT_ALLOWED;
    patch.status = st;
    if (["settled", "rejected", "closed", "withdrawn"].includes(st)) {
      if (!clean(v.outcome)) return { ok: false, error: "Say how it ended (recorded)." };
      patch.outcome = clean(v.outcome, 2000);
    }
  }
  if (v.response_due !== undefined) patch.response_due = date(v.response_due);
  if (v.risk_rating !== undefined) patch.risk_rating = oneOf(v.risk_rating, RISKS) ?? undefined;
  if (v.summary !== undefined) patch.summary = clean(v.summary, 8000) || null;
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
  if (!Object.keys(patch).length) return { ok: true };
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_claims").update(patch).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this claim.");
  revalidatePath(`/legal/claims/${id}`);
  revalidatePath("/legal/claims");
  return { ok: true };
}

const EVENT_KINDS = ["note", "response_sent", "response_received", "offer_made", "offer_received", "meeting", "call", "other"];

export async function addClaimEvent(id: string, v: V): Promise<ActionResult> {
  const a = await member();
  const kind = oneOf(v.kind, EVENT_KINDS);
  if (!a || !isUuid(id) || !kind) return NOT_ALLOWED;
  if (!clean(v.body)) return { ok: false, error: "Write what happened." };
  const amt = amount(v.amount);
  if (Number.isNaN(amt)) return { ok: false, error: "The amount is not a number." };
  if (amt != null && !ccy(v.currency)) return { ok: false, error: "Give the currency of the amount." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_claim_events").insert({
    tenant_id: await tenant(),
    claim_id: id,
    kind,
    event_date: date(v.event_date) ?? new Date().toISOString().slice(0, 10),
    body: clean(v.body, 8000),
    currency: amt != null ? ccy(v.currency) : null,
    amount: amt,
  });
  if (error) return fail(error, "Not allowed on this claim.");
  // Their response / our response move the claim along.
  if (kind === "response_sent") await supabase.from("legal_claims").update({ status: "responded" }).eq("id", id).in("status", ["open", "under_review"]);
  if (kind === "offer_made" || kind === "offer_received") await supabase.from("legal_claims").update({ status: "negotiating" }).eq("id", id).in("status", ["open", "under_review", "responded"]);
  revalidatePath(`/legal/claims/${id}`);
  return { ok: true };
}

export async function escalateClaim(id: string, v: V): Promise<ActionResult & { matterId?: string }> {
  const a = await member();
  if (!a || !isUuid(id) || level(a, "matters.edit") === "none") return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.rpc("legal_escalate_claim", {
    p_claim: id,
    p_type: clean(v.matter_type, 40),
    p_category: clean(v.category, 120),
    p_position: clean(v.position, 40),
    p_reason: clean(v.reason, 4000),
  });
  if (error || !data) return fail(error, "Could not open the case.");
  await legalLog("workflow", "legal_claims", id, null, `Escalated to matter ${String(data)}`);
  revalidatePath(`/legal/claims/${id}`);
  revalidatePath("/legal/matters");
  return { ok: true, matterId: String(data) };
}

// ---------------------------------------------------------------------------
// Legal correspondence register
// ---------------------------------------------------------------------------
const CHANNELS = ["letter", "registered_mail", "email", "courier", "bailiff", "hand", "portal", "other"];

export async function createLetter(v: V): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const direction = oneOf(v.direction, ["incoming", "outgoing"]);
  if (!direction || clean(v.correspondent).length < 2 || clean(v.subject).length < 3) return { ok: false, error: "Give the direction, the correspondent and the subject." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_correspondence")
    .insert({
      tenant_id: await tenant(),
      direction,
      channel: oneOf(v.channel, CHANNELS) ?? "letter",
      correspondent: clean(v.correspondent, 300),
      subject: clean(v.subject, 300),
      summary: clean(v.summary, 8000) || null,
      letter_date: date(v.letter_date),
      logged_on: date(v.logged_on) ?? new Date().toISOString().slice(0, 10),
      their_ref: clean(v.their_ref, 120) || null,
      response_due: date(v.response_due),
      reply_to_id: isUuid(v.reply_to_id) ? v.reply_to_id : null,
      matter_id: isUuid(v.matter_id) ? v.matter_id : null,
      claim_id: isUuid(v.claim_id) ? v.claim_id : null,
      handled_by: isUuid(v.handled_by) ? v.handled_by : null,
      proof_of_delivery: clean(v.proof_of_delivery, 300) || null,
      delivered_on: date(v.delivered_on),
      confidentiality: oneOf(v.confidentiality, CONF) ?? "confidential",
    })
    .select("id")
    .single();
  if (error || !data) return fail(error, "Could not register the letter. If it concerns a case or claim, check that you may work on it.");
  revalidatePath("/legal/correspondence");
  if (isUuid(v.reply_to_id)) revalidatePath(`/legal/correspondence/${v.reply_to_id}`);
  return { ok: true, id: String(data.id) };
}

export async function updateLetter(id: string, v: V): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id)) return NOT_ALLOWED;
  const patch: Record<string, unknown> = {};
  if (v.status !== undefined) patch.status = oneOf(v.status, ["open", "awaiting_reply", "answered", "no_reply_needed", "closed"]) ?? undefined;
  if (v.response_due !== undefined) patch.response_due = date(v.response_due);
  if (v.handled_by !== undefined) patch.handled_by = isUuid(v.handled_by) ? v.handled_by : null;
  if (v.matter_id !== undefined) patch.matter_id = isUuid(v.matter_id) ? v.matter_id : null;
  if (v.claim_id !== undefined) patch.claim_id = isUuid(v.claim_id) ? v.claim_id : null;
  if (v.proof_of_delivery !== undefined) patch.proof_of_delivery = clean(v.proof_of_delivery, 300) || null;
  if (v.delivered_on !== undefined) patch.delivered_on = date(v.delivered_on);
  if (v.summary !== undefined) patch.summary = clean(v.summary, 8000) || null;
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
  if (!Object.keys(patch).length) return { ok: true };
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_correspondence").update(patch).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this letter (or the case / claim is not one you may see).");
  revalidatePath(`/legal/correspondence/${id}`);
  revalidatePath("/legal/correspondence");
  return { ok: true };
}

/** Find a case or claim by its reference, among those the user may see. */
export async function findRef(ref: string): Promise<{ ok: boolean; kind?: "matter" | "claim"; id?: string; error?: string }> {
  if (!(await member())) return { ok: false, error: "Not allowed." };
  const r = clean(ref, 40).toUpperCase();
  if (!r) return { ok: false, error: "Give a reference." };
  const supabase = createClient();
  if (r.startsWith("CLM")) {
    const { data } = await supabase.from("legal_claims").select("id").ilike("ref", r).maybeSingle();
    return data ? { ok: true, kind: "claim", id: String(data.id) } : { ok: false, error: "No claim with that reference that you may see." };
  }
  const { data } = await supabase.from("legal_matters").select("id").ilike("ref", r).maybeSingle();
  return data ? { ok: true, kind: "matter", id: String(data.id) } : { ok: false, error: "No matter with that reference that you may see." };
}

// ---------------------------------------------------------------------------
// Arbitrators
// ---------------------------------------------------------------------------
const ARB_ROLES = ["sole", "presiding", "co_arbitrator", "emergency", "tribunal_secretary", "expert"];
const APPOINTERS = ["company", "opponent", "institution", "court", "co_arbitrators", "parties_jointly"];

export async function addArbitrator(matterId: string, v: V): Promise<ActionResult> {
  const a = await member();
  const role = oneOf(v.role, ARB_ROLES);
  const by = oneOf(v.appointed_by, APPOINTERS);
  if (!a || !isUuid(matterId)) return NOT_ALLOWED;
  if (clean(v.name).length < 2 || !role || !by) return { ok: false, error: "Give the name, the role and who appointed them." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_arbitrators").insert({
    tenant_id: await tenant(),
    matter_id: matterId,
    proceeding_id: isUuid(v.proceeding_id) ? v.proceeding_id : null,
    name: clean(v.name, 200),
    role,
    appointed_by: by,
    nominated_on: date(v.nominated_on),
    nationality: clean(v.nationality, 80) || null,
    contact: clean(v.contact, 300) || null,
    conflict_checked: v.conflict_checked === "true",
    conflict_note: clean(v.conflict_note, 2000) || null,
    fee_arrangement: clean(v.fee_arrangement, 500) || null,
    notes: clean(v.notes, 2000) || null,
  });
  if (error) return fail(error, "Not allowed on this matter.");
  revalidatePath(`/legal/matters/${matterId}`);
  return { ok: true };
}

export async function arbitratorStatus(id: string, matterId: string, status: string, v: V): Promise<ActionResult> {
  const st = oneOf(status, ["proposed", "confirmed", "challenged", "replaced", "resigned", "removed"]);
  if (!(await member()) || !isUuid(id) || !st) return NOT_ALLOWED;
  const patch: Record<string, unknown> = { status: st };
  if (st === "confirmed") patch.confirmed_on = date(v.confirmed_on) ?? new Date().toISOString().slice(0, 10);
  if (st === "challenged") {
    if (!clean(v.note)) return { ok: false, error: "Give the grounds of the challenge." };
    patch.challenge_note = clean(v.note, 2000);
  }
  if (v.conflict_checked === "true") patch.conflict_checked = true;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_arbitrators").update(patch).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this matter.");
  revalidatePath(`/legal/matters/${matterId}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Recovery (judgment enforcement)
// ---------------------------------------------------------------------------
const RECOVERY_ACTIONS = ["formal_notice", "writ", "bailiff_service", "attachment", "garnishment", "seizure", "auction", "payment_plan", "payment", "write_off", "other"];

export async function addRecovery(matterId: string, v: V): Promise<ActionResult> {
  const a = await member();
  const action = oneOf(v.action, RECOVERY_ACTIONS);
  const status = oneOf(v.status, ["planned", "done", "failed"]) ?? "done";
  if (!a || !isUuid(matterId) || !action) return NOT_ALLOWED;
  if (!date(v.action_date)) return { ok: false, error: "Give the date of the step." };
  const rec = amount(v.amount_recovered);
  const cost = amount(v.cost_amount);
  if (Number.isNaN(rec) || Number.isNaN(cost)) return { ok: false, error: "An amount is not a number." };
  if ((rec != null || cost != null) && !ccy(v.currency)) return { ok: false, error: "Give the currency." };
  if (rec && status !== "done") return { ok: false, error: "Only a step that is done can record money recovered." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_recovery_actions").insert({
    tenant_id: await tenant(),
    matter_id: matterId,
    decision_id: isUuid(v.decision_id) ? v.decision_id : null,
    obligation_id: isUuid(v.obligation_id) ? v.obligation_id : null,
    action,
    action_date: date(v.action_date),
    agent: clean(v.agent, 200) || null,
    status,
    currency: rec != null || cost != null ? ccy(v.currency) : null,
    amount_recovered: rec,
    cost_amount: cost,
    note: clean(v.note, 2000) || null,
    created_by: a.userId,
  });
  if (error) return fail(error, "Not allowed on this matter.");
  revalidatePath(`/legal/matters/${matterId}`);
  revalidatePath("/legal/enforcement");
  return { ok: true };
}

export async function recoveryStatus(id: string, matterId: string, status: "done" | "failed" | "cancelled", v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !["done", "failed", "cancelled"].includes(status)) return NOT_ALLOWED;
  const patch: Record<string, unknown> = { status };
  const rec = amount(v.amount_recovered);
  if (Number.isNaN(rec)) return { ok: false, error: "The amount is not a number." };
  if (status === "done" && rec != null) {
    if (!ccy(v.currency)) return { ok: false, error: "Give the currency." };
    patch.amount_recovered = rec;
    patch.currency = ccy(v.currency);
  }
  if (clean(v.note)) patch.note = clean(v.note, 2000);
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_recovery_actions").update(patch).eq("id", id).eq("status", "planned").select("id");
  if (error || !data?.length) return fail(error, "Only a planned step can be updated.");
  revalidatePath(`/legal/matters/${matterId}`);
  revalidatePath("/legal/enforcement");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Lessons learned
// ---------------------------------------------------------------------------
const OUTCOMES = ["won", "lost", "partial", "settled", "withdrawn", "dismissed", "other"];

export async function saveLesson(v: V, id?: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  if (clean(v.title).length < 3 || !clean(v.lesson)) return { ok: false, error: "Give a title and the lesson." };
  const row: Record<string, unknown> = {
    title: clean(v.title, 300),
    category: clean(v.category, 120) || null,
    matter_type: clean(v.matter_type, 40) || null,
    outcome: oneOf(v.outcome, OUTCOMES),
    context: clean(v.context, 8000) || null,
    lesson: clean(v.lesson, 8000),
    recommendation: clean(v.recommendation, 4000) || null,
    tags: clean(v.tags, 300).split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
  };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("legal_lessons").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this lesson.");
  } else {
    const { error } = await supabase.from("legal_lessons").insert({
      ...row,
      tenant_id: await tenant(),
      matter_id: isUuid(v.matter_id) ? v.matter_id : null,
      claim_id: isUuid(v.claim_id) ? v.claim_id : null,
      author_id: a.userId,
    });
    if (error) return fail(error, "Could not save the lesson.");
  }
  revalidatePath("/legal/knowledge");
  if (isUuid(v.matter_id)) revalidatePath(`/legal/matters/${v.matter_id}`);
  return { ok: true };
}

export async function lessonStatus(id: string, status: "published" | "archived" | "draft"): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id) || level(a, "knowledge.manage") === "none" || !["published", "archived", "draft"].includes(status)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_lessons").update({ status }).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Could not change it.");
  revalidatePath("/legal/knowledge");
  return { ok: true };
}

export async function deleteLesson(id: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_lessons").delete().eq("id", id).eq("status", "draft").select("id");
  if (error || !data?.length) return fail(error, "Only a draft can be deleted.");
  revalidatePath("/legal/knowledge");
  return { ok: true };
}
