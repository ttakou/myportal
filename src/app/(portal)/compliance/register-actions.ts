"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getCmpAccess, level } from "@/lib/compliance/access";
import { isDomain, KIND_LABEL, SYSTEMS, type Domain } from "@/lib/compliance/registers";

/**
 * Domain register items (JV, finance, HSE, third parties, equipment). Row
 * security, the guard and the workflow function decide every case; these
 * actions shape the input and translate refusals.
 */

type V = Record<string, string | undefined>;
type Row = Record<string, unknown>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission denied/.test(e.message) ? e.message : fallback });
const SEVERITIES = ["low", "medium", "high", "critical"];
const OUTCOMES = ["pending", "clear", "conditional", "non_compliant"];

function money(amount: unknown, currency: unknown): { amount: number | null; currency: string | null; error?: string } {
  const raw = clean(amount).replace(/[\s,]/g, "");
  if (!raw) return { amount: null, currency: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { amount: null, currency: null, error: "The amount is not a number." };
  const c = clean(currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) return { amount: null, currency: null, error: "Give the currency of the amount (e.g. XAF)." };
  return { amount: Math.round(n * 100) / 100, currency: c };
}

async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string) ?? null;
}
const refresh = (domain: string, id?: string) => {
  revalidatePath(`/compliance/domains/${domain}`);
  if (id) revalidatePath(`/compliance/registers/${id}`);
};

function itemRow(domain: Domain, v: V): { row?: Row; error?: string } {
  if (clean(v.title).length < 3 || !clean(v.department)) return { error: "Give the title and the department." };
  const kind = oneOf(v.kind, Object.keys(KIND_LABEL[domain]));
  if (!kind) return { error: "Choose the type." };
  const m = money(v.amount, v.currency);
  if (m.error) return { error: m.error };
  const owner = isUuid(v.owner_id) ? v.owner_id : null;
  const deputy = isUuid(v.deputy_id) ? v.deputy_id : null;
  if (owner && owner === deputy) return { error: "The deputy must be someone other than the owner." };
  return {
    row: {
      kind,
      title: clean(v.title, 300),
      description: clean(v.description, 8000) || null,
      department: clean(v.department, 80),
      owner_id: owner,
      deputy_id: deputy,
      counterparty: clean(v.counterparty, 200) || null,
      counterparty_ref: clean(v.counterparty_ref, 120) || null,
      agreement: clean(v.agreement, 200) || null,
      contract_id: isUuid(v.contract_id) ? v.contract_id : null,
      asset: clean(v.asset, 120) || null,
      equipment_ref: clean(v.equipment_ref, 120) || null,
      period_label: clean(v.period_label, 60) || null,
      due_date: date(v.due_date),
      expiry_date: date(v.expiry_date),
      mandatory: v.mandatory !== "false",
      severity: oneOf(v.severity, SEVERITIES) ?? "medium",
      amount: m.amount,
      currency: m.currency,
      external_system: oneOf(v.external_system, SYSTEMS),
      external_ref: clean(v.external_ref, 200) || null,
      external_as_of: date(v.external_as_of),
      legal_ref: clean(v.legal_ref, 120) || null,
      approval_required: v.approval_required === "true",
      approval_ref: clean(v.approval_ref, 200) || null,
      approved_on: date(v.approved_on),
      outcome: oneOf(v.outcome, OUTCOMES),
      obligation_id: isUuid(v.obligation_id) ? v.obligation_id : null,
      permit_id: isUuid(v.permit_id) ? v.permit_id : null,
    },
  };
}

export async function saveRegisterItem(domain: string, v: V, id?: string): Promise<ActionResult & { id?: string }> {
  const a = await getCmpAccess();
  if (!a.member || !isDomain(domain)) return NOT_ALLOWED;
  const { row, error: bad } = itemRow(domain, v);
  if (!row) return { ok: false, error: bad };
  if (level(a, "registers.restricted") === "all") row.restricted = v.restricted === "true";
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_register_items").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this item.");
    refresh(domain, id);
    return { ok: true, id };
  }
  const renewed = isUuid(v.renewed_from_id) ? v.renewed_from_id : null;
  const { data, error } = await supabase.from("cmp_register_items").insert({ ...row, domain, tenant_id: await tenantId(), renewed_from_id: renewed }).select("id").single();
  if (error || !data) return fail(error, "Could not register the item.");
  refresh(domain, renewed ?? undefined);
  return { ok: true, id: String(data.id) };
}

/** The owner's update: figures, external references and approvals. */
export async function reportRegisterFigures(id: string, v: V): Promise<ActionResult> {
  const a = await getCmpAccess();
  if (!a.member || !isUuid(id)) return NOT_ALLOWED;
  const m = money(v.amount, v.currency);
  if (m.error) return { ok: false, error: m.error };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_register_items")
    .update({ amount: m.amount, currency: m.currency, external_ref: clean(v.external_ref, 200) || null, external_as_of: date(v.external_as_of), legal_ref: clean(v.legal_ref, 120) || null, approval_ref: clean(v.approval_ref, 200) || null, approved_on: date(v.approved_on) })
    .eq("id", id)
    .select("id, domain");
  if (error || !data?.length) return fail(error, "Not allowed on this item.");
  refresh(String(data[0].domain), id);
  return { ok: true };
}

const STEPS = ["submit", "verify", "return", "cancel", "flag_conditional", "flag_non_compliant", "clear_flag"];

export async function registerStep(id: string, step: string, note: string): Promise<ActionResult> {
  const a = await getCmpAccess();
  if (!a.member || !isUuid(id) || !STEPS.includes(step)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_register_step", { p_id: id, p_step: step, p_note: clean(note, 2000) || null });
  if (error) return { ok: false, error: error.message };
  const { data } = await supabase.from("cmp_register_items").select("domain").eq("id", id).maybeSingle();
  refresh(String(data?.domain ?? ""), id);
  return { ok: true };
}
