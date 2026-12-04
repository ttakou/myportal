"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { can, getGrcAccess, grcLog, level, type GrcAccess } from "@/lib/grc/access";
import { getSettings, CATEGORY_LABEL } from "@/lib/grc/data";
import { computeFigures, describeFilter, filterQuery, parseFilter } from "@/lib/grc/kpis";
import { loadKpiInput } from "@/lib/grc/reports-data";
import { STATUS_LABEL, type RiskStatus } from "@/lib/grc/workflow";

/**
 * Reporting server actions (REP-03, REP-04). Snapshots are computed here from
 * what the caller may see, never sent from the browser; the database checks
 * the scope again, keeps approved snapshots final and refuses self-approval.
 */

const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 200) => (typeof s === "string" ? s.trim().slice(0, max) : "");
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
function refresh() {
  revalidatePath("/grc", "layout");
}

/** The departments a report covers: the one chosen, or everything the user may see (null = the whole organisation). */
function scopeOf(a: GrcAccess, dept: string | undefined, departments: string[]): string[] | null | "denied" {
  if (dept) return can(a, "reports.view", dept, null) ? [dept] : "denied";
  if (level(a, "reports.view") === "all") return null;
  const mine = departments.filter((d) => can(a, "reports.view", d, null));
  return mine.length ? mine : "denied";
}

export async function takeSnapshot(label: string, query: Record<string, string>): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a || level(a, "reports.view") === "none") return NOT_ALLOWED;
  const name = clean(label);
  if (name.length < 3) return { ok: false, error: "Give the snapshot a name (3 characters or more)." };
  const today = new Date().toISOString().slice(0, 10);
  const f = parseFilter(query, today);
  const settings = await getSettings();
  const scope = scopeOf(a, f.dept, settings.departments);
  if (scope === "denied") return NOT_ALLOWED;
  const figures = computeFigures(await loadKpiInput(a, today, settings.appetite, settings.categoryAppetite), f);
  const tenant = await tenantId();
  if (!tenant) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("grc_report_snapshots")
    .insert({
      tenant_id: tenant,
      label: name,
      period_from: f.from,
      period_to: f.to,
      departments: scope,
      filters: {
        text: describeFilter(f, { category: (c) => CATEGORY_LABEL[c] ?? c, status: (s) => STATUS_LABEL[s as RiskStatus] ?? s }),
        query: filterQuery(f),
      },
      figures,
    })
    .select("id, ref")
    .single();
  if (error || !data) return { ok: false, error: "Could not take the snapshot." };
  refresh();
  return { ok: true, id: data.id as string };
}

export async function approveSnapshot(id: string, note: string): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id) || level(a, "reports.approve") === "none") return NOT_ALLOWED;
  const supabase = createClient();
  const { data: s } = await supabase.from("grc_report_snapshots").select("id, ref, created_by, status").eq("id", id).maybeSingle();
  if (!s || s.status !== "draft") return NOT_ALLOWED;
  if (s.created_by === a.userId) return { ok: false, error: "You took this snapshot; someone else must approve it." };
  const { data, error } = await supabase
    .from("grc_report_snapshots")
    .update({ status: "approved", approval_note: clean(note, 1000) || null })
    .eq("id", id)
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Could not approve: your reporting scope may not cover this snapshot." };
  await grcLog("workflow", "grc_report_snapshots", id, s.ref as string, "Approved the period-end figures");
  refresh();
  return { ok: true };
}

export async function deleteSnapshot(id: string): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("grc_report_snapshots").delete().eq("id", id).eq("status", "draft").eq("created_by", a.userId).select("id");
  if (error || !data?.length) return { ok: false, error: "Only your own draft snapshots can be deleted." };
  refresh();
  return { ok: true };
}

export interface ScheduleInput {
  id?: string;
  name: string;
  frequency: "weekly" | "monthly";
  dept: string;
  recipients: string[];
  active: boolean;
}

export async function saveSchedule(v: ScheduleInput): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "reports.approve") === "none") return NOT_ALLOWED;
  const name = clean(v.name, 120);
  if (name.length < 3) return { ok: false, error: "Name the schedule." };
  if (!["weekly", "monthly"].includes(v.frequency)) return { ok: false, error: "Choose weekly or monthly." };
  const recipients = [...new Set((v.recipients ?? []).filter(isUuid))].slice(0, 200);
  if (!recipients.length) return { ok: false, error: "Add at least one recipient." };
  const departments = v.dept ? [clean(v.dept, 80)] : null;
  if (departments ? !can(a, "reports.approve", departments[0], null) : level(a, "reports.approve") !== "all") return NOT_ALLOWED;
  const supabase = createClient();
  const row = { name, frequency: v.frequency, departments, recipients, active: !!v.active };
  if (v.id) {
    if (!isUuid(v.id)) return NOT_ALLOWED;
    const { data, error } = await supabase.from("grc_report_schedules").update(row).eq("id", v.id).select("id");
    if (error || !data?.length) return { ok: false, error: "Could not save the schedule." };
  } else {
    const tenant = await tenantId();
    if (!tenant) return NOT_ALLOWED;
    const { error } = await supabase.from("grc_report_schedules").insert({ ...row, tenant_id: tenant });
    if (error) return { ok: false, error: "Could not save the schedule." };
  }
  refresh();
  return { ok: true };
}

export async function deleteSchedule(id: string): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id) || level(a, "reports.approve") === "none") return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("grc_report_schedules").delete().eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "Could not remove the schedule." };
  refresh();
  return { ok: true };
}

/** Appetite per category (access managers only, like the other settings). */
export async function saveCategoryAppetite(values: Record<string, string>): Promise<ActionResult> {
  const a = await member();
  if (!a || level(a, "access.manage") !== "all") return NOT_ALLOWED;
  const out: Record<string, number> = {};
  for (const [k, raw] of Object.entries(values ?? {})) {
    if (!(k in CATEGORY_LABEL) || raw === "" || raw == null) continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 25) return { ok: false, error: `${CATEGORY_LABEL[k]}: enter a score from 1 to 25, or leave it empty.` };
    out[k] = n;
  }
  const supabase = createClient();
  const tenant = await tenantId();
  if (!tenant) return NOT_ALLOWED;
  const { data, error } = await supabase.from("grc_settings").update({ category_appetite: out }).eq("tenant_id", tenant).select("tenant_id");
  if (error || !data?.length) return { ok: false, error: "Could not save." };
  refresh();
  return { ok: true };
}
