"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { can, getGrcAccess, grcLog, level, type GrcAccess, type GrcCap, type GrcLevel } from "@/lib/grc/access";
import { getRisk, getSettings } from "@/lib/grc/data";
import { DIMENSIONS, isLevel, MATRIX_VERSION } from "@/lib/grc/scoring";
import { editable, nextStatus, riskActions, type RiskAction, type Treatment } from "@/lib/grc/workflow";

/**
 * MyGRC server actions. Each one: checks the caller is on the MyGRC access
 * list, runs as the caller (so row-level security applies to every write),
 * and leaves a trail entry for workflow steps and comments. Field-level
 * changes are recorded by the database's own audit triggers.
 */

type Row = Record<string, any>;

async function member(): Promise<GrcAccess | null> {
  const a = await getGrcAccess();
  return a.member ? a : null;
}

const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const dateOrNull = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

function refresh(id?: string) {
  revalidatePath("/grc", "layout");
  if (id) revalidatePath(`/grc/risks/${id}`);
}

async function tenantId(): Promise<string | null> {
  // RLS shows each user their own organisation only.
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

// ---------------------------------------------------------------------------
// Risks
// ---------------------------------------------------------------------------

export interface RiskInput {
  title: string;
  department: string;
  category: string;
  objective?: string;
  cause: string;
  event: string;
  consequence: string;
  ownerId: string;
  treatment?: Treatment | "";
  treatmentPlan?: string;
  treatmentDue?: string;
}

function riskFields(input: RiskInput): { fields?: Row; error?: string } {
  const f = {
    title: clean(input.title, 200),
    department: clean(input.department, 80),
    category: clean(input.category, 40),
    objective: clean(input.objective) || null,
    cause: clean(input.cause),
    event: clean(input.event),
    consequence: clean(input.consequence),
    owner_id: clean(input.ownerId, 40),
    treatment: (["avoid", "reduce", "transfer", "accept"] as string[]).includes(input.treatment ?? "") ? input.treatment : null,
    treatment_plan: clean(input.treatmentPlan) || null,
    treatment_due: dateOrNull(input.treatmentDue),
  };
  if (f.title.length < 3) return { error: "Give the risk a title (3 characters or more)." };
  if (!f.department) return { error: "Choose a department." };
  if (!f.category) return { error: "Choose a category." };
  if (!f.cause || !f.event || !f.consequence) return { error: "Cause, event and consequence are all required." };
  if (!/^[0-9a-f-]{36}$/i.test(f.owner_id)) return { error: "Choose the risk owner." };
  if (f.treatment && f.treatment !== "avoid" && !f.treatment_due) return { error: "The treatment needs a due date." };
  return { fields: f };
}

export async function createRisk(input: RiskInput): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const { fields, error } = riskFields(input);
  if (!fields) return { ok: false, error };
  if (!can(a, "risks.edit", fields.department, fields.owner_id)) return { ok: false, error: "You cannot create risks for this department." };
  const tenant = await tenantId();
  if (!tenant) return { ok: false, error: "No organisation in scope." };
  const supabase = createClient();
  const { data, error: e } = await supabase
    .from("grc_risks")
    .insert({ ...fields, tenant_id: tenant, status: "draft" })
    .select("id")
    .maybeSingle();
  if (e || !data) return { ok: false, error: e?.message ?? "Could not create the risk." };
  refresh();
  return { ok: true, id: String(data.id) };
}

export async function updateRisk(id: string, input: RiskInput): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const risk = await getRisk(id);
  if (!risk) return { ok: false, error: "Risk not found." };
  if (!editable(risk.status)) return { ok: false, error: "Details can change only while drafting or reassessing." };
  if (!can(a, "risks.edit", risk.department, risk.owner_id)) return NOT_ALLOWED;
  const { fields, error } = riskFields(input);
  if (!fields) return { ok: false, error };
  if (!can(a, "risks.edit", fields.department, fields.owner_id)) return { ok: false, error: "You cannot move this risk to that department or owner." };
  const supabase = createClient();
  const { error: e } = await supabase.from("grc_risks").update(fields).eq("id", id);
  if (e) return { ok: false, error: e.message };
  refresh(id);
  return { ok: true };
}

export interface AssessmentInput {
  inherent: [number, number];
  residual: [number, number];
  target: [number, number] | null;
  impacts: Record<string, number | null>;
  rationale: string;
}

export async function saveAssessment(riskId: string, input: AssessmentInput): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const risk = await getRisk(riskId);
  if (!risk) return { ok: false, error: "Risk not found." };
  if (!editable(risk.status)) return { ok: false, error: "The assessment can change only while drafting or reassessing." };
  if (!can(a, "risks.edit", risk.department, risk.owner_id)) return NOT_ALLOWED;
  const pairs = [input.inherent, input.residual, ...(input.target ? [input.target] : [])];
  if (!pairs.every(([l, i]) => isLevel(l) && isLevel(i))) return { ok: false, error: "Likelihood and impact run from 1 to 5." };
  const rationale = clean(input.rationale);
  if (!rationale) return { ok: false, error: "Explain the assessment (rationale is required)." };
  const impacts: Record<string, number> = {};
  for (const d of DIMENSIONS) if (isLevel(input.impacts[d])) impacts[d] = input.impacts[d] as number;

  const fields = {
    matrix_version: MATRIX_VERSION,
    inherent_l: input.inherent[0],
    inherent_i: input.inherent[1],
    residual_l: input.residual[0],
    residual_i: input.residual[1],
    target_l: input.target?.[0] ?? null,
    target_i: input.target?.[1] ?? null,
    impacts,
    rationale,
    assessed_by: a.userId,
    assessed_at: new Date().toISOString(),
  };
  const supabase = createClient();
  if (risk.draft) {
    const { error } = await supabase.from("grc_risk_assessments").update(fields).eq("id", risk.draft.id).eq("status", "draft");
    if (error) return { ok: false, error: error.message };
  } else {
    const tenant = await tenantId();
    const version = (risk.assessments[0]?.version ?? 0) + 1;
    const { error } = await supabase.from("grc_risk_assessments").insert({ ...fields, tenant_id: tenant, risk_id: riskId, version, status: "draft" });
    if (error) return { ok: false, error: error.message };
  }
  refresh(riskId);
  return { ok: true };
}

/** Move a risk through its lifecycle; the same rules as the buttons, checked again here. */
export async function riskStep(riskId: string, action: RiskAction, comment?: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const risk = await getRisk(riskId);
  if (!risk) return { ok: false, error: "Risk not found." };
  const settings = await getSettings();
  const note = clean(comment, 2000);
  const check = riskActions({
    status: risk.status,
    actorId: a.userId,
    submittedBy: risk.submitted_by,
    approvedBy: risk.approved_by,
    draftAssessedBy: risk.draft?.assessed_by ?? null,
    hasDraftAssessment: !!risk.draft,
    treatment: risk.treatment,
    treatmentDue: risk.treatment_due,
    residualScore: (risk.draft ?? risk.current)?.residual_score ?? null,
    appetite: settings.appetite,
    can: {
      edit: can(a, "risks.edit", risk.department, risk.owner_id),
      approve: can(a, "risks.approve", risk.department, risk.owner_id),
      review: level(a, "risks.review") === "all",
      accept: level(a, "risks.accept") !== "none",
    },
  }).find((c) => c.action === action);
  if (!check) return { ok: false, error: "That step is not possible from here." };
  if (!check.allowed) return { ok: false, error: check.reason ?? "Not allowed." };
  if (action === "return" && !note) return { ok: false, error: "Say what needs changing." };
  if (action === "close" && !note) return { ok: false, error: "Give the reason for closing." };

  const supabase = createClient();
  const now = new Date().toISOString();
  const to = nextStatus(action, risk.status, !!risk.current);
  const patch: Row = { status: to };
  if (action === "submit") Object.assign(patch, { submitted_by: a.userId, submitted_at: now });
  if (action === "approve") {
    Object.assign(patch, { approved_by: a.userId, approved_at: now });
    // The new assessment becomes the approved one; the previous one is kept as history.
    if (risk.current) {
      const { error } = await supabase.from("grc_risk_assessments").update({ status: "superseded" }).eq("id", risk.current.id);
      if (error) return { ok: false, error: error.message };
    }
    if (risk.draft) {
      const { error } = await supabase
        .from("grc_risk_assessments")
        .update({ status: "approved", approved_by: a.userId, approved_at: now })
        .eq("id", risk.draft.id);
      if (error) return { ok: false, error: error.message };
    }
  }
  if (action === "review") {
    const next = new Date();
    next.setMonth(next.getMonth() + settings.reviewMonths);
    Object.assign(patch, { reviewed_by: a.userId, reviewed_at: now, next_review: next.toISOString().slice(0, 10) });
  }
  if (action === "close") patch.closure_reason = note;

  const { error } = await supabase.from("grc_risks").update(patch).eq("id", riskId);
  if (error) return { ok: false, error: error.message };
  await grcLog("workflow", "grc_risks", riskId, risk.ref, `${action}${note ? `: ${note}` : ""}`);
  refresh(riskId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Access list, roles and settings (MyGRC owners)
// ---------------------------------------------------------------------------

async function manager(): Promise<GrcAccess | null> {
  const a = await member();
  return a && level(a, "access.manage") === "all" ? a : null;
}

export async function grantAccess(input: {
  profileId: string;
  roleKey: string;
  departments: string[] | null;
  validUntil: string | null;
  note?: string;
}): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!/^[0-9a-f-]{36}$/i.test(input.profileId)) return { ok: false, error: "Choose a person." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { error } = await supabase.from("grc_access").insert({
    tenant_id: tenant,
    profile_id: input.profileId,
    role_key: clean(input.roleKey, 40),
    departments: input.departments && input.departments.length ? input.departments.map((d) => clean(d, 80)) : null,
    valid_until: dateOrNull(input.validUntil) ? `${input.validUntil}T23:59:59Z` : null,
    note: clean(input.note, 500) || null,
    granted_by: a.userId,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "This person already holds that role." : error.message };
  refresh();
  return { ok: true };
}

export async function revokeAccess(grantId: string, reason: string): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  const why = clean(reason, 500);
  if (!why) return { ok: false, error: "Give the reason for removing access." };
  const supabase = createClient();
  const { data: g } = await supabase.from("grc_access").select("id, role_key, revoked_at").eq("id", grantId).maybeSingle();
  if (!g || g.revoked_at) return { ok: false, error: "Grant not found." };
  if (g.role_key === "owner") {
    const { count } = await supabase
      .from("grc_access")
      .select("id", { count: "exact", head: true })
      .eq("role_key", "owner")
      .is("revoked_at", null);
    if ((count ?? 0) <= 1) return { ok: false, error: "MyGRC must keep at least one owner." };
  }
  const { error } = await supabase
    .from("grc_access")
    .update({ revoked_at: new Date().toISOString(), revoked_by: a.userId, note: why })
    .eq("id", grantId);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/**
 * Change an active grant's role, departments, end date or note. The reason is
 * required and recorded with the before/after values in the audit trail.
 * MyGRC must keep at least one owner whose access does not lapse.
 */
export async function updateAccess(
  grantId: string,
  input: { roleKey: string; departments: string[] | null; validUntil: string | null; note?: string; reason: string },
): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!/^[0-9a-f-]{36}$/i.test(grantId)) return NOT_ALLOWED;
  const why = clean(input.reason, 500);
  if (!why) return { ok: false, error: "Give the reason for the change." };
  const roleKey = clean(input.roleKey, 40);
  if (!roleKey) return { ok: false, error: "Choose a role." };
  const until = dateOrNull(input.validUntil);
  if (input.validUntil && !until) return { ok: false, error: "Enter a valid end date." };
  if (until && until < new Date().toISOString().slice(0, 10)) return { ok: false, error: "The end date is in the past; use Remove to end access now." };

  const supabase = createClient();
  const { data: g } = await supabase.from("grc_access").select("id, profile_id, role_key, revoked_at").eq("id", grantId).maybeSingle();
  if (!g || g.revoked_at) return { ok: false, error: "Grant not found." };
  const { data: role } = await supabase.from("grc_roles").select("key, name").eq("key", roleKey).maybeSingle();
  if (!role) return { ok: false, error: "Role not found." };

  // Taking away owner rights, or putting an end date on them, must leave another lasting owner.
  if (g.role_key === "owner" && (roleKey !== "owner" || until)) {
    const { count } = await supabase
      .from("grc_access")
      .select("id", { count: "exact", head: true })
      .eq("role_key", "owner")
      .is("revoked_at", null)
      .is("valid_until", null)
      .neq("id", grantId);
    if ((count ?? 0) < 1) return { ok: false, error: "MyGRC must keep at least one owner without an end date." };
  }

  const { data, error } = await supabase
    .from("grc_access")
    .update({
      role_key: roleKey,
      departments: input.departments && input.departments.length ? input.departments.map((d) => clean(d, 80)) : null,
      valid_until: until ? `${until}T23:59:59Z` : null,
      note: clean(input.note, 500) || null,
    })
    .eq("id", grantId)
    .select("id");
  if (error) return { ok: false, error: error.code === "23505" ? "This person already holds that role." : error.message };
  if (!data?.length) return NOT_ALLOWED;
  await grcLog("workflow", "grc_access", grantId, null, `Access changed to ${role.name as string}: ${why}`);
  refresh();
  return { ok: true };
}

const LEVELS: GrcLevel[] = ["all", "scoped", "own", "none"];

export async function setRolePermission(roleKey: string, cap: GrcCap, value: GrcLevel): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!LEVELS.includes(value)) return { ok: false, error: "Unknown level." };
  if (roleKey === "owner" && value !== "all") return { ok: false, error: "The owner role always keeps full control." };
  const supabase = createClient();
  const { data: role } = await supabase.from("grc_roles").select("permissions").eq("key", roleKey).maybeSingle();
  if (!role) return { ok: false, error: "Role not found." };
  const permissions = { ...(role.permissions as Row) };
  if (value === "none") delete permissions[cap];
  else permissions[cap] = value;
  const { error } = await supabase.from("grc_roles").update({ permissions }).eq("key", roleKey);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function saveSettings(input: { appetite: number; reviewMonths: number; departments: string[] }): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  const appetite = Math.round(Number(input.appetite));
  const months = Math.round(Number(input.reviewMonths));
  if (!(appetite >= 1 && appetite <= 25)) return { ok: false, error: "Appetite is a score from 1 to 25." };
  if (!(months >= 1 && months <= 24)) return { ok: false, error: "Review cycle is 1 to 24 months." };
  const departments = [...new Set(input.departments.map((d) => clean(d, 80)).filter(Boolean))];
  if (!departments.length) return { ok: false, error: "Keep at least one department." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { error } = await supabase
    .from("grc_settings")
    .upsert({ tenant_id: tenant, appetite_score: appetite, review_months: months, departments }, { onConflict: "tenant_id" });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}
