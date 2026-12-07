"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";
import { getSettings } from "@/lib/legal/data";

/**
 * Exposure, provisions, counsel, costs, decisions, settlements and
 * obligations (FIN, COU, DIS). Input is validated here; who may write,
 * approve or reconcile is enforced again by the database.
 */

type V = Record<string, string | undefined>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const cur = (s: unknown) => (typeof s === "string" && /^[A-Za-z]{3}$/.test(s.trim()) ? s.trim().toUpperCase() : null);
function amount(s: unknown): number | null {
  if (typeof s !== "string" || !s.trim()) return null;
  const n = Number(s.replace(/[\s,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}
const oneOf = (v: unknown, list: string[]) => (typeof v === "string" && list.includes(v) ? v : null);

async function tenantOf(matterId: string): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("legal_matters").select("tenant_id").eq("id", matterId).maybeSingle();
  if (data) return String(data.tenant_id);
  const { data: fm } = await supabase.rpc("legal_finance_matters");
  if (((fm ?? []) as { id: string }[]).some((m) => m.id === matterId)) {
    const { data: t } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
    return (t?.id as string) ?? null;
  }
  return null;
}
function refresh(matterId?: string) {
  if (matterId) revalidatePath(`/legal/matters/${matterId}`);
  revalidatePath("/legal/finance");
  revalidatePath("/legal/counsel");
}
const fail = (e: { message?: string; code?: string } | null, fallback: string): ActionResult => ({
  ok: false,
  error: e?.code === "23505" ? "This ledger reference is already recorded — the same transaction cannot be counted twice." : e?.code === "42501" ? "Not allowed on this matter." : e?.message && !/policy/.test(e.message) ? e.message : fallback,
});

/** FIN-04: a foreign-currency amount needs its rate, date and source. */
async function fx(v: V, currency: string): Promise<{ fx_rate: number | null; fx_date: string | null; fx_source: string | null } | string> {
  const { baseCurrency } = await getSettings();
  if (currency === baseCurrency) return { fx_rate: null, fx_date: null, fx_source: null };
  const rate = amount(v.fx_rate);
  if (!rate || Number.isNaN(rate)) return `${currency} is not the base currency (${baseCurrency}): give the exchange rate, its date and its source.`;
  if (!date(v.fx_date) || !clean(v.fx_source)) return "Give the date and the source of the exchange rate.";
  return { fx_rate: rate, fx_date: date(v.fx_date), fx_source: clean(v.fx_source, 200) };
}

export type RecordKind = "exposure" | "provision" | "engagement" | "cost" | "decision" | "settlement" | "obligation";

export async function saveRecord(kind: RecordKind, matterId: string, v: V): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(matterId)) return NOT_ALLOWED;
  const tenant = await tenantOf(matterId);
  if (!tenant) return NOT_ALLOWED;
  const base = { tenant_id: tenant, matter_id: matterId };
  const c = cur(v.currency);
  let row: Record<string, unknown>;
  let table: string;

  if (kind === "exposure") {
    const [claim, counter, low, mid, high] = [v.claim_amount, v.counterclaim_amount, v.low_amount, v.base_amount, v.high_amount].map(amount);
    if (!c) return { ok: false, error: "Give the currency (ISO code, e.g. XAF)." };
    if ([low, mid, high].some((x) => x == null || Number.isNaN(x)) || [claim, counter].some((x) => Number.isNaN(x))) return { ok: false, error: "Give the low, base and high exposure as amounts." };
    if (!(low! <= mid! && mid! <= high!)) return { ok: false, error: "Low ≤ base ≤ high." };
    if (!clean(v.rationale)) return { ok: false, error: "Explain the assessment (rationale)." };
    const prob = v.probability_pct ? Number(v.probability_pct) : null;
    if (prob != null && !(prob >= 0 && prob <= 100)) return { ok: false, error: "Probability: 0 to 100." };
    const rate = await fx(v, c);
    if (typeof rate === "string") return { ok: false, error: rate };
    table = "legal_exposures";
    row = { ...base, ...rate, assessed_on: date(v.assessed_on) ?? undefined, currency: c, claim_amount: claim ?? 0, counterclaim_amount: counter ?? 0, low_amount: low, base_amount: mid, high_amount: high, probability_pct: prob, rationale: clean(v.rationale) };
  } else if (kind === "provision") {
    const p = amount(v.provision_amount);
    if (!c || p == null || Number.isNaN(p)) return { ok: false, error: "Give the provision amount and currency." };
    if (!clean(v.rationale)) return { ok: false, error: "Explain the provision (accounting assessment)." };
    const rate = await fx(v, c);
    if (typeof rate === "string") return { ok: false, error: rate };
    table = "legal_provisions";
    row = { ...base, ...rate, review_date: date(v.review_date) ?? undefined, currency: c, provision_amount: p, contingent: oneOf(v.contingent, ["none", "disclosed", "remote"]) ?? "none", accounting_ref: clean(v.accounting_ref, 120) || null, rationale: clean(v.rationale) };
  } else if (kind === "engagement") {
    if (!isUuid(v.firm_id) || !date(v.start_date) || !c) return { ok: false, error: "Choose the firm, the start date and the currency." };
    const [budget, cap] = [amount(v.budget_amount), amount(v.fee_cap)];
    if (Number.isNaN(budget) || Number.isNaN(cap)) return { ok: false, error: "Budget and fee cap must be amounts." };
    table = "legal_engagements";
    row = { ...base, firm_id: v.firm_id, lead_counsel: clean(v.lead_counsel, 200) || null, terms: clean(v.terms, 2000) || null, start_date: date(v.start_date), end_date: date(v.end_date), currency: c, budget_amount: budget, fee_cap: cap, conflict_status: oneOf(v.conflict_status, ["pending", "cleared", "conflict"]) ?? "pending" };
  } else if (kind === "cost") {
    const amt = amount(v.amount);
    if (!oneOf(v.kind, ["fee_invoice", "commitment", "court_fee", "expense", "award_paid", "award_received", "settlement_paid", "settlement_received", "recovery", "arbitration_advance", "arbitrator_fee"]) || !date(v.txn_date) || !c || !amt || Number.isNaN(amt)) {
      return { ok: false, error: "Give the type, date, amount and currency." };
    }
    const rate = await fx(v, c);
    if (typeof rate === "string") return { ok: false, error: rate };
    table = "legal_costs";
    row = { ...base, ...rate, engagement_id: isUuid(v.engagement_id) ? v.engagement_id : null, kind: v.kind, txn_date: date(v.txn_date), currency: c, amount: amt, ledger_ref: clean(v.ledger_ref, 120) || null, description: clean(v.description, 1000) || null };
  } else if (kind === "decision") {
    if (!date(v.decided_on) || !oneOf(v.decision_type, ["judgment", "order", "award", "ruling", "dismissal", "other"]) || !oneOf(v.outcome, ["favourable", "unfavourable", "partial", "neutral"]) || !clean(v.summary)) {
      return { ok: false, error: "Give the date, type, outcome and a summary of the decision." };
    }
    const [aw, co] = [amount(v.amount_awarded), amount(v.costs_awarded)];
    if (Number.isNaN(aw) || Number.isNaN(co)) return { ok: false, error: "Amounts must be numbers." };
    if ((aw != null || co != null) && !c) return { ok: false, error: "Give the currency of the amounts." };
    table = "legal_decisions";
    row = {
      ...base, proceeding_id: isUuid(v.proceeding_id) ? v.proceeding_id : null, document_id: isUuid(v.document_id) ? v.document_id : null,
      decided_on: date(v.decided_on), decision_type: v.decision_type, outcome: v.outcome, summary: clean(v.summary), currency: c,
      amount_awarded: aw, costs_awarded: co, award_direction: oneOf(v.award_direction, ["against_company", "in_favour"]), served_on: date(v.served_on),
      finality: oneOf(v.finality, ["not_final", "appealed", "final"]) ?? "not_final", appeal_assessment: clean(v.appeal_assessment, 2000) || null,
    };
  } else if (kind === "settlement") {
    const dir = oneOf(v.direction, ["company_pays", "company_receives", "non_monetary"]);
    const amt = amount(v.amount);
    if (!dir || !clean(v.terms) || !clean(v.authority)) return { ok: false, error: "Give the direction, the terms and the approval authority required." };
    if (dir !== "non_monetary" && (!c || amt == null || Number.isNaN(amt))) return { ok: false, error: "Give the amount and currency." };
    table = "legal_settlements";
    row = { ...base, proposed_on: date(v.proposed_on) ?? undefined, direction: dir, currency: dir === "non_monetary" ? null : c, amount: dir === "non_monetary" ? null : amt, terms: clean(v.terms), authority: clean(v.authority, 300), expires_on: date(v.expires_on) };
  } else if (kind === "obligation") {
    const k = oneOf(v.kind, ["payment_out", "payment_in", "enforcement", "undertaking", "other"]);
    const amt = amount(v.amount);
    if (!k || !clean(v.description)) return { ok: false, error: "Give the kind and a description." };
    if (Number.isNaN(amt) || (amt != null && !c)) return { ok: false, error: "Give a valid amount and its currency." };
    table = "legal_obligations";
    row = { ...base, kind: k, description: clean(v.description, 1000), currency: c, amount: amt, due_date: date(v.due_date), decision_id: isUuid(v.decision_id) ? v.decision_id : null, settlement_id: isUuid(v.settlement_id) ? v.settlement_id : null };
  } else return NOT_ALLOWED;

  for (const k of Object.keys(row)) if (row[k] === undefined) delete row[k];
  const supabase = createClient();
  const { error } = await supabase.from(table).insert(row);
  if (error) return fail(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function deleteDraft(kind: "exposure" | "provision" | "cost", id: string, matterId: string): Promise<ActionResult> {
  if (!(await getLegalAccess()).member || !isUuid(id)) return NOT_ALLOWED;
  const table = { exposure: "legal_exposures", provision: "legal_provisions", cost: "legal_costs" }[kind];
  const supabase = createClient();
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Only your own draft or unreconciled entry can be removed.");
  refresh(matterId);
  return { ok: true };
}

/** Approvals (exposure: Legal; provision: Finance; settlement: delegated authority) and reconciliation (Finance). */
export async function decide(kind: "exposure" | "provision" | "settlement" | "cost" | "obligation", id: string, matterId: string, decision: string, note: string): Promise<ActionResult> {
  if (!(await getLegalAccess()).member || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_approve", { p_kind: kind, p_id: id, p_decision: decision || null, p_note: clean(note, 1000) || null });
  if (error) return { ok: false, error: error.message };
  refresh(matterId);
  return { ok: true };
}

export async function settlementStatus(id: string, matterId: string, status: "signed" | "withdrawn" | "expired", note: string): Promise<ActionResult> {
  if (!(await getLegalAccess()).member || !isUuid(id) || !["signed", "withdrawn", "expired"].includes(status)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data: s } = await supabase.from("legal_settlements").select("status").eq("id", id).maybeSingle();
  if (!s) return NOT_ALLOWED;
  if (status === "signed" && s.status !== "approved") return { ok: false, error: "Only an approved settlement can be signed." };
  const { data, error } = await supabase.from("legal_settlements").update({ status, decision_note: clean(note, 1000) || undefined }).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function completeObligation(id: string, matterId: string, outcome: "completed" | "waived", evidence: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || !isUuid(id) || !["completed", "waived"].includes(outcome)) return NOT_ALLOWED;
  if (!clean(evidence)) return { ok: false, error: "Describe the evidence of completion (or why it is waived)." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_obligations")
    .update({ status: outcome, evidence_note: clean(evidence, 1000), completed_by: a.userId, completed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "open")
    .select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function updateDecision(id: string, matterId: string, v: { finality: string; appeal_assessment: string }): Promise<ActionResult> {
  if (!(await getLegalAccess()).member || !isUuid(id)) return NOT_ALLOWED;
  const finality = oneOf(v.finality, ["not_final", "appealed", "final"]);
  if (!finality) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_decisions").update({ finality, appeal_assessment: clean(v.appeal_assessment, 2000) || null }).eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function updateEngagement(id: string, matterId: string, v: V): Promise<ActionResult> {
  if (!(await getLegalAccess()).member || !isUuid(id)) return NOT_ALLOWED;
  const rating = v.rating ? Number(v.rating) : null;
  if (rating != null && !(rating >= 1 && rating <= 5)) return { ok: false, error: "Rating: 1 to 5." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_engagements")
    .update({
      status: oneOf(v.status, ["active", "ended"]) ?? "active",
      end_date: date(v.end_date),
      conflict_status: oneOf(v.conflict_status, ["pending", "cleared", "conflict"]) ?? "pending",
      rating,
      evaluation: clean(v.evaluation, 2000) || null,
    })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) return fail(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function saveFirm(v: V, id?: string): Promise<ActionResult> {
  const a = await getLegalAccess();
  if (!a.member || level(a, "counsel.manage") === "none") return NOT_ALLOWED;
  if (clean(v.name).length < 2) return { ok: false, error: "Give the firm's name." };
  const supabase = createClient();
  const row = {
    name: clean(v.name, 200),
    contacts: clean(v.contacts, 1000) || null,
    specializations: clean(v.specializations, 500) || null,
    conflict_declared: v.conflict_declared === "true",
    conflict_note: clean(v.conflict_note, 1000) || null,
    active: v.active !== "false",
  };
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("legal_firms").update(row).eq("id", id).select("id");
    if (error || !data?.length) return { ok: false, error: error?.code === "23505" ? "A firm with this name already exists." : "Could not save." };
  } else {
    const { data: t } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
    const { error } = await supabase.from("legal_firms").insert({ ...row, tenant_id: t?.id });
    if (error) return { ok: false, error: error.code === "23505" ? "A firm with this name already exists." : "Could not save." };
  }
  refresh();
  return { ok: true };
}

/** DIS-01: a pre-litigation dispute becomes litigation without losing its history. */
export async function convertToLitigation(matterId: string, reason: string): Promise<ActionResult> {
  if (!(await getLegalAccess()).member || !isUuid(matterId)) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Say what triggered the litigation (e.g. summons served)." };
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_matters").update({ matter_type: "litigation" }).eq("id", matterId).eq("matter_type", "pre_litigation").select("id, tenant_id, ref");
  if (error || !data?.length) return fail(error, "Not allowed on this matter.");
  await supabase.from("legal_chronology").insert({ tenant_id: data[0].tenant_id, matter_id: matterId, kind: "event", title: "Converted from pre-litigation to litigation", body: clean(reason, 2000) });
  await legalLog("workflow", "legal_matters", matterId, data[0].ref as string, "Converted from pre-litigation to litigation");
  refresh(matterId);
  return { ok: true };
}
