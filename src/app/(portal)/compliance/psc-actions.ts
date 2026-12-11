"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getCmpAccess, level, type CmpAccess } from "@/lib/compliance/access";

/**
 * PSC contracts and commitments, and report schedules. The database decides
 * every case (row security, guards, the commitment workflow); these actions
 * only shape the input and translate refusals.
 */

type V = Record<string, string | undefined>;
type Row = Record<string, unknown>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const date = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const oneOf = (v: unknown, list: readonly string[]) => (typeof v === "string" && list.includes(v) ? v : null);
const fail = (e: { message?: string } | null, fallback: string): ActionResult => ({ ok: false, error: e?.message && !/policy|violates|permission denied/.test(e.message) ? e.message : fallback });
const amount = (v: unknown, decimals: number): { n: number | null; error?: string } => {
  const raw = clean(v).replace(/[\s,]/g, "");
  if (!raw) return { n: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { n: null, error: "A quantity or value is not a positive number." };
  const f = 10 ** decimals;
  return { n: Math.round(n * f) / f };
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
  revalidatePath("/compliance/psc");
  for (const p of paths) revalidatePath(p);
};

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------
const CONTRACT_TYPES = ["psc", "jv_agreement", "concession", "other"];
const CONTRACT_STATUSES = ["active", "suspended", "expired", "terminated"];

export async function saveContract(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a || level(a, "psc.manage") === "none") return NOT_ALLOWED;
  if (clean(v.name).length < 3) return { ok: false, error: "Give the contract name." };
  const eff = date(v.effective_date);
  const exp = date(v.expiry_date);
  if (eff && exp && exp < eff) return { ok: false, error: "The expiry date is before the effective date." };
  const row: Row = {
    name: clean(v.name, 300),
    contract_type: oneOf(v.contract_type, CONTRACT_TYPES) ?? "psc",
    contract_number: clean(v.contract_number, 120) || null,
    block: clean(v.block, 120) || null,
    parties: clean(v.parties, 1000) || null,
    operator: clean(v.operator, 200) || null,
    effective_date: eff,
    expiry_date: exp,
    source_id: isUuid(v.source_id) ? v.source_id : null,
    status: oneOf(v.status, CONTRACT_STATUSES) ?? "active",
    summary: clean(v.summary, 8000) || null,
  };
  // The restriction is only sent by people who hold restricted-contract access; the database checks it again.
  if (level(a, "psc.restricted") === "all") row.restricted = v.restricted === "true";
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_contracts").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed on this contract.");
    refresh(`/compliance/psc/${id}`);
    return { ok: true, id };
  }
  const { data, error } = await supabase.from("cmp_contracts").insert({ ...row, tenant_id: await tenantId() }).select("id").single();
  if (error || !data) return fail(error, "Could not register the contract.");
  refresh();
  return { ok: true, id: String(data.id) };
}

// ---------------------------------------------------------------------------
// Commitments
// ---------------------------------------------------------------------------
const CATEGORIES = ["work_program", "cost_recovery", "reporting", "financial", "training", "local_content", "environment", "abandonment", "other"];

function commitmentRow(v: V): { row?: Row; error?: string } {
  if (clean(v.title).length < 3) return { error: "Describe the commitment." };
  const year = Math.round(Number(v.contract_year));
  if (!(year >= 1 && year <= 99)) return { error: "Contract year: 1 to 99 (year 1 = first year from the effective date)." };
  const cal = clean(v.calendar_year) ? Math.round(Number(v.calendar_year)) : null;
  if (cal != null && !(cal >= 1990 && cal <= 2100)) return { error: "Calendar year: 1990 to 2100." };
  const cq = amount(v.committed_quantity, 3);
  const aq = amount(v.actual_quantity, 3);
  const cv = amount(v.committed_value, 2);
  const av = amount(v.actual_value, 2);
  const bad = cq.error ?? aq.error ?? cv.error ?? av.error;
  if (bad) return { error: bad };
  const currency = clean(v.currency).toUpperCase() || null;
  if ((cv.n != null || av.n != null) && !(currency && /^[A-Z]{3}$/.test(currency))) return { error: "Give the currency of the values (e.g. USD)." };
  return {
    row: {
      title: clean(v.title, 300),
      description: clean(v.description, 8000) || null,
      category: oneOf(v.category, CATEGORIES) ?? "other",
      contract_year: year,
      calendar_year: cal,
      article: clean(v.article, 120) || null,
      clause_id: isUuid(v.clause_id) ? v.clause_id : null,
      department: clean(v.department, 80) || null,
      owner_id: isUuid(v.owner_id) ? v.owner_id : null,
      due_date: date(v.due_date),
      unit: clean(v.unit, 40) || null,
      committed_quantity: cq.n,
      actual_quantity: aq.n,
      currency: cv.n != null || av.n != null ? currency : null,
      committed_value: cv.n,
      actual_value: av.n,
      approval_required: v.approval_required === "true",
      approval_ref: clean(v.approval_ref, 200) || null,
      approved_on: date(v.approved_on),
      obligation_id: isUuid(v.obligation_id) ? v.obligation_id : null,
    },
  };
}

export async function saveCommitment(v: V, id?: string): Promise<ActionResult & { id?: string }> {
  if (!(await member())) return NOT_ALLOWED;
  const { row, error: bad } = commitmentRow(v);
  if (!row) return { ok: false, error: bad };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_commitments").update(row).eq("id", id).select("id, contract_id");
    if (error || !data?.length) return fail(error, "Not allowed on this commitment.");
    refresh(`/compliance/psc/commitments/${id}`, `/compliance/psc/${data[0].contract_id}`);
    return { ok: true, id };
  }
  if (!isUuid(v.contract_id)) return NOT_ALLOWED;
  const { data, error } = await supabase.from("cmp_commitments").insert({ ...row, contract_id: v.contract_id, tenant_id: await tenantId() }).select("id").single();
  if (error || !data) return fail(error, "Could not register the commitment.");
  refresh(`/compliance/psc/${v.contract_id}`);
  return { ok: true, id: String(data.id) };
}

/** The owner's update: actual quantity / value and the government approval on record. */
export async function reportActuals(id: string, v: V): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const aq = amount(v.actual_quantity, 3);
  const av = amount(v.actual_value, 2);
  if (aq.error || av.error) return { ok: false, error: aq.error ?? av.error };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("cmp_commitments")
    .update({ actual_quantity: aq.n, actual_value: av.n, approval_ref: clean(v.approval_ref, 200) || null, approved_on: date(v.approved_on) })
    .eq("id", id)
    .select("id, currency");
  if (error || !data?.length) return fail(error, "Not allowed on this commitment.");
  if (av.n != null && !data[0].currency) return { ok: false, error: "Saved, but this commitment has no currency: ask a PSC manager to set it." };
  refresh(`/compliance/psc/commitments/${id}`);
  return { ok: true };
}

/** Only an untouched (planned) commitment can be removed; anything else stays on record. */
export async function deleteCommitment(id: string, contractId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !isUuid(contractId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_commitments").delete().eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Only a planned commitment can be removed, by a PSC manager.");
  refresh(`/compliance/psc/${contractId}`);
  return { ok: true };
}

const STEPS = ["start", "submit_achieved", "submit_partial", "verify", "send_back", "not_achieved", "waive"];

export async function commitmentStep(id: string, step: string, note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !STEPS.includes(step)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("cmp_commitment_step", { p_id: id, p_step: step, p_note: clean(note, 2000) || null });
  if (error) return { ok: false, error: error.message };
  refresh(`/compliance/psc/commitments/${id}`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Report schedules (notices with a link; the figures are computed for each reader)
// ---------------------------------------------------------------------------
const FREQUENCIES = ["weekly", "monthly", "quarterly"];
const FILTER_KEYS = ["department", "category", "entity", "asset", "severity"];

export async function saveSchedule(v: V & { recipients?: string }, id?: string): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "reports.export") !== "all") return NOT_ALLOWED;
  if (clean(v.name).length < 3) return { ok: false, error: "Name the report." };
  const recipients = [...new Set(clean(v.recipients, 20000).split(",").filter(isUuid))].slice(0, 100);
  if (!recipients.length) return { ok: false, error: "Choose at least one recipient." };
  const filters: Record<string, string> = {};
  for (const k of FILTER_KEYS) {
    const x = clean(v[k], 120);
    if (x) filters[k] = x;
  }
  const row = { name: clean(v.name, 120), frequency: oneOf(v.frequency, FREQUENCIES) ?? "monthly", filters, recipients, active: v.active !== "false" };
  const supabase = createClient();
  if (id) {
    if (!isUuid(id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("cmp_report_schedules").update(row).eq("id", id).select("id");
    if (error || !data?.length) return fail(error, "Not allowed.");
  } else {
    const { error } = await supabase.from("cmp_report_schedules").insert({ ...row, tenant_id: await tenantId() });
    if (error) return fail(error, "Could not save the schedule.");
  }
  revalidatePath("/compliance/reports");
  return { ok: true };
}

export async function deleteSchedule(id: string): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "reports.export") !== "all" || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("cmp_report_schedules").delete().eq("id", id).select("id");
  if (error || !data?.length) return fail(error, "Not allowed.");
  revalidatePath("/compliance/reports");
  return { ok: true };
}
