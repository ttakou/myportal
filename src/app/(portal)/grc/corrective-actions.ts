"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { can, getGrcAccess, grcLog, type GrcAccess } from "@/lib/grc/access";
import { getAction } from "@/lib/grc/actions-data";
import { actionSteps, nextActionStatus, type ActionStep } from "@/lib/grc/actions";

/**
 * Corrective-action server actions (ACT-01..06). Each checks the MyGRC access
 * list and runs as the caller; the database refuses an owner verifying their
 * own action, a moved original due date, a due date changed without an
 * approved extension, and any edit of the action's history.
 */

type Row = Record<string, any>;
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const dateOrNull = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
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
function refresh(id?: string) {
  revalidatePath("/grc", "layout");
  if (id) revalidatePath(`/grc/actions/${id}`);
}

export interface ActionInput {
  title: string;
  description?: string;
  department: string;
  riskId?: string;
  findingId?: string;
  deficiencyId?: string;
  ownerId: string;
  verifierId: string;
  expectedEvidence: string;
  dueDate: string;
}

export async function createAction(v: ActionInput): Promise<ActionResult & { id?: string }> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const f = {
    title: clean(v.title, 300),
    description: clean(v.description) || null,
    department: clean(v.department, 80),
    risk_id: isUuid(v.riskId) ? v.riskId : null,
    finding_id: isUuid(v.findingId) ? v.findingId : null,
    deficiency_id: isUuid(v.deficiencyId) ? v.deficiencyId : null,
    owner_id: v.ownerId,
    verifier_id: v.verifierId,
    expected_evidence: clean(v.expectedEvidence, 2000),
    original_due: dateOrNull(v.dueDate),
  };
  if (f.title.length < 3) return { ok: false, error: "Describe the action (3 characters or more)." };
  if (!f.department) return { ok: false, error: "Choose the department." };
  if (!f.risk_id && !f.finding_id && !f.deficiency_id) return { ok: false, error: "Link the action to a risk, a finding or a deficiency." };
  if (!isUuid(f.owner_id) || !isUuid(f.verifier_id)) return { ok: false, error: "Choose the owner and the verifier." };
  if (f.owner_id === f.verifier_id) return { ok: false, error: "The verifier must be someone other than the owner." };
  if (!f.expected_evidence) return { ok: false, error: "Say what evidence will show it is done." };
  if (!f.original_due) return { ok: false, error: "Set the due date." };
  if (!can(a, "actions.edit", f.department, null)) return { ok: false, error: "You cannot create actions for this department." };
  const supabase = createClient();
  // Both people must be on the MyGRC access list, or they could never open the action.
  const [{ data: ownerLvl }, { data: verifierLvl }] = await Promise.all([
    supabase.rpc("grc_level_of", { p_profile: f.owner_id, cap: "actions.view" }),
    supabase.rpc("grc_level_of", { p_profile: f.verifier_id, cap: "actions.verify" }),
  ]);
  if (!ownerLvl || ownerLvl === "none") return { ok: false, error: "The owner has no MyGRC access to actions. Grant them a role first (Access & settings)." };
  // Audit closure stays with Internal Audit (§06): a finding's action is verified by an auditor.
  if (!f.finding_id && (!verifierLvl || verifierLvl === "none")) return { ok: false, error: "The verifier has no authority to verify actions in MyGRC." };
  if (f.finding_id) {
    const { data: lvl } = await supabase.rpc("grc_level_of", { p_profile: f.verifier_id, cap: "audit.edit" });
    if (!lvl || lvl === "none") return { ok: false, error: "An audit finding's action is verified by Internal Audit: choose an auditor as verifier." };
  }
  const { data, error } = await supabase
    .from("grc_actions")
    .insert({ ...f, current_due: f.original_due, tenant_id: await tenantId() })
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false, error: error?.message ?? "Could not create the action." };
  refresh();
  return { ok: true, id: String(data.id) };
}

export async function actionStep(id: string, step: ActionStep, note?: string, evidenceNote?: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const x = await getAction(id);
  if (!x) return { ok: false, error: "Action not found." };
  const check = actionSteps({ status: x.status, actorId: a.userId, ownerId: x.owner_id, verifierId: x.verifier_id, canEdit: can(a, "actions.edit", x.department, null) }).find(
    (c) => c.step === step,
  );
  if (!check) return { ok: false, error: "That step is not possible from here." };
  if (!check.allowed) return { ok: false, error: check.reason ?? "Not allowed." };
  const text = clean(note);
  if (check.needsNote && !text) return { ok: false, error: step === "submit" ? "Describe what was done and where the evidence is." : "Give the reason." };
  const supabase = createClient();
  const patch: Row = { status: nextActionStatus(step) };
  if (step === "verify") Object.assign(patch, { closed_by: a.userId, closed_at: new Date().toISOString(), progress: 100 });
  if (step === "submit") patch.progress = 100;
  if (step === "reopen") Object.assign(patch, { closed_by: null, closed_at: null });
  const { error } = await supabase.from("grc_actions").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };
  const kind = step === "start" ? "started" : step === "submit" ? "submitted" : step === "verify" ? "closed" : step === "return" ? "returned" : "reopened";
  const { error: e2 } = await supabase.from("grc_action_updates").insert({
    tenant_id: await tenantId(),
    action_id: id,
    kind,
    note: text || (step === "start" ? "Work started." : "Verified and closed."),
    evidence_note: step === "submit" ? clean(evidenceNote, 2000) || null : null,
  });
  if (e2) return { ok: false, error: e2.message };
  refresh(id);
  return { ok: true };
}

export async function addProgress(id: string, note: string, progress: number): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const x = await getAction(id);
  if (!x) return { ok: false, error: "Action not found." };
  if (x.owner_id !== a.userId) return { ok: false, error: "Only the action's owner records progress." };
  if (x.status === "closed" || x.status === "submitted") return { ok: false, error: "Not while it is submitted or closed." };
  const text = clean(note);
  if (!text) return { ok: false, error: "Write a progress note." };
  const pct = Math.min(99, Math.max(0, Math.round(Number(progress) || 0)));
  const supabase = createClient();
  const { error } = await supabase.from("grc_action_updates").insert({ tenant_id: await tenantId(), action_id: id, kind: "progress", note: text, progress: pct });
  if (error) return { ok: false, error: error.message };
  const patch: Row = { progress: pct };
  if (x.status === "open") patch.status = "in_progress";
  await supabase.from("grc_actions").update(patch).eq("id", id);
  refresh(id);
  return { ok: true };
}

export async function requestExtension(id: string, newDue: string, reason: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const x = await getAction(id);
  if (!x) return { ok: false, error: "Action not found." };
  if (x.owner_id !== a.userId) return { ok: false, error: "Only the action's owner requests an extension." };
  if (x.status === "closed") return { ok: false, error: "The action is closed." };
  const due = dateOrNull(newDue);
  if (!due || due <= x.current_due) return { ok: false, error: "Choose a date after the current due date." };
  const why = clean(reason, 2000);
  if (!why) return { ok: false, error: "Give the reason." };
  if (x.extensions.some((e) => e.status === "pending")) return { ok: false, error: "An extension request is already waiting." };
  const supabase = createClient();
  const { error } = await supabase.from("grc_action_extensions").insert({ tenant_id: await tenantId(), action_id: id, from_due: x.current_due, requested_due: due, reason: why });
  if (error) return { ok: false, error: error.message };
  refresh(id);
  return { ok: true };
}

/** Approve or reject an extension (someone other than the requester); approval moves the current due date only. */
export async function decideExtension(actionId: string, extensionId: string, approve: boolean, note: string): Promise<ActionResult> {
  const a = await member();
  if (!a) return NOT_ALLOWED;
  const x = await getAction(actionId);
  const ext = x?.extensions.find((e) => e.id === extensionId);
  if (!x || !ext) return { ok: false, error: "Request not found." };
  if (ext.status !== "pending") return { ok: false, error: "Already decided." };
  if (!can(a, "actions.extend", x.department, null)) return { ok: false, error: "Needs authority to approve extensions for this department." };
  if (ext.requested_by === a.userId) return { ok: false, error: "You asked for this extension; someone else decides it." };
  const why = clean(note, 2000);
  if (!approve && !why) return { ok: false, error: "Say why it is rejected." };
  const supabase = createClient();
  const { error } = await supabase
    .from("grc_action_extensions")
    .update({ status: approve ? "approved" : "rejected", decided_by: a.userId, decided_at: new Date().toISOString(), decision_note: why || null })
    .eq("id", extensionId);
  if (error) return { ok: false, error: error.message };
  if (approve) {
    const { error: e2 } = await supabase.from("grc_actions").update({ current_due: ext.requested_due }).eq("id", actionId);
    if (e2) return { ok: false, error: e2.message };
  }
  await grcLog("workflow", "grc_actions", actionId, x.ref, `Extension ${approve ? "approved" : "rejected"}: ${ext.from_due} → ${ext.requested_due}${why ? ` (${why})` : ""}`);
  refresh(actionId);
  return { ok: true };
}
