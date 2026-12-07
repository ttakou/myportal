"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/actions";
import { getLegalAccess, legalLog, level, type LegalAccess, type LegalCap, type LegalLevel } from "@/lib/legal/access";
import { possibleDuplicates, CLOSURE_ITEMS, MANUAL_CHRONO_KINDS, MATTER_TYPE_LABEL, normaliseLifecycles, OPEN_STAGES } from "@/lib/legal/workflow";
import { listMatters } from "@/lib/legal/data";
import { DEFAULT_TZ, parseReminderDays, toInstant } from "@/lib/legal/calendar";

/**
 * MyLegal server actions. Each checks the MyLegal access list first and runs
 * as the caller, so the database's matter-level rules apply on top: a write
 * the user's role, assignment or the matter's confidentiality does not allow
 * changes nothing.
 */

type Row = Record<string, any>;
type Result = ActionResult & { id?: string; duplicates?: { id: string; ref: string; title: string }[] };
const NOT_ALLOWED: ActionResult = { ok: false, error: "Not allowed." };
const clean = (s: unknown, max = 4000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const dateOrNull = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);

async function member(): Promise<LegalAccess | null> {
  const a = await getLegalAccess();
  return a.member ? a : null;
}
async function tenantId(): Promise<string | null> {
  const supabase = createClient();
  const { data } = await supabase.from("tenants").select("id").limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}
function refresh(matterId?: string) {
  revalidatePath("/legal", "layout");
  if (matterId) revalidatePath(`/legal/matters/${matterId}`);
}
const dbError = (e: { message?: string; code?: string } | null, fallback: string): ActionResult => ({
  ok: false,
  error: e?.code === "42501" ? "Not allowed on this matter." : e?.message && !/violates|policy/.test(e.message) ? e.message : fallback,
});

// ---------------------------------------------------------------------------
// Matters
// ---------------------------------------------------------------------------

const TYPES = ["pre_litigation", "litigation", "arbitration", "administrative", "other"] as const;
const POSITIONS = ["claimant", "defendant", "third_party", "applicant", "respondent", "other"] as const;
const RISKS = ["low", "medium", "high", "critical"] as const;
const CONF = ["internal", "confidential", "restricted"] as const;
const PARTY_ROLES = ["claimant", "defendant", "third_party", "applicant", "respondent", "intervener", "witness", "other"] as const;
const PARTY_KINDS = ["company", "individual", "government", "union", "other"] as const;

export interface MatterInput {
  title: string;
  matterType: string;
  category: string;
  position: string;
  jurisdiction?: string;
  court?: string;
  externalRef?: string;
  intakeDate?: string;
  department?: string;
  officerId: string;
  riskRating: string;
  confidentiality: string;
  summary?: string;
  partyName?: string;
  partyRole?: string;
}

function matterFields(v: MatterInput) {
  return {
    title: clean(v.title, 300),
    matter_type: oneOf(v.matterType, TYPES),
    category: clean(v.category, 120),
    position: oneOf(v.position, POSITIONS),
    jurisdiction: clean(v.jurisdiction, 120) || null,
    court: clean(v.court, 200) || null,
    external_ref: clean(v.externalRef, 120) || null,
    department: clean(v.department, 80) || null,
    officer_id: v.officerId,
    risk_rating: oneOf(v.riskRating, RISKS),
    confidentiality: oneOf(v.confidentiality, CONF),
    summary: clean(v.summary, 8000) || null,
  };
}

async function officerOk(officerId: string): Promise<boolean> {
  if (!isUuid(officerId)) return false;
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_level_of", { p_profile: officerId, cap: "matters.edit" });
  return data === "all" || data === "assigned";
}

async function findOrCreateParty(tenant: string, name: string, kind: string): Promise<string | null> {
  const supabase = createClient();
  const n = clean(name, 300);
  if (n.length < 2) return null;
  const { data: found } = await supabase.from("legal_parties").select("id, name").ilike("name", n.replace(/[%_]/g, (m) => `\\${m}`)).limit(1);
  if (found?.length) return found[0].id as string;
  const { data, error } = await supabase.from("legal_parties").insert({ tenant_id: tenant, name: n, kind: oneOf(kind, PARTY_KINDS) ?? "company" }).select("id").single();
  if (error || !data) return null;
  return data.id as string;
}

export async function createMatter(v: MatterInput, confirmDuplicate = false): Promise<Result> {
  const a = await member();
  if (!a || level(a, "matters.edit") === "none") return NOT_ALLOWED;
  const f = matterFields(v);
  if (f.title.length < 3) return { ok: false, error: "Give the matter a title." };
  if (!f.matter_type || !f.position || !f.risk_rating || !f.confidentiality || !f.category) return { ok: false, error: "Fill in the type, category, position, risk and confidentiality." };
  if (level(a, "matters.edit") === "assigned" && f.officer_id !== a.userId) return { ok: false, error: "You can register matters assigned to yourself only." };
  if (!(await officerOk(f.officer_id))) return { ok: false, error: "The legal officer must be on the MyLegal list with the right to work on matters." };

  if (!confirmDuplicate) {
    const dups = possibleDuplicates(await listMatters(), { externalRef: f.external_ref ?? undefined, category: f.category, party: v.partyName });
    if (dups.length) return { ok: false, error: "Possible duplicate.", duplicates: dups.slice(0, 5).map((d) => ({ id: d.id, ref: d.ref, title: d.title })) };
  }
  const tenant = await tenantId();
  if (!tenant) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_matters")
    .insert({ ...f, tenant_id: tenant, intake_date: dateOrNull(v.intakeDate) ?? new Date().toISOString().slice(0, 10) })
    .select("id, ref")
    .single();
  if (error || !data) return dbError(error, "Could not register the matter.");
  if (v.partyName && clean(v.partyName).length >= 2) {
    const pid = await findOrCreateParty(tenant, v.partyName, "company");
    const role = oneOf(v.partyRole, PARTY_ROLES);
    if (pid && role) await supabase.from("legal_matter_parties").insert({ tenant_id: tenant, matter_id: data.id, party_id: pid, role });
  }
  refresh();
  return { ok: true, id: data.id as string };
}

export async function updateMatter(id: string, v: MatterInput): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id)) return NOT_ALLOWED;
  const f = matterFields(v);
  if (f.title.length < 3 || !f.matter_type || !f.position || !f.risk_rating || !f.confidentiality || !f.category) return { ok: false, error: "Fill in every required field." };
  const supabase = createClient();
  const { data: cur } = await supabase.from("legal_matters").select("officer_id").eq("id", id).maybeSingle();
  if (!cur) return NOT_ALLOWED;
  if (cur.officer_id !== f.officer_id) {
    // Re-assigning a matter is a Legal Manager decision (no unilateral access expansion).
    if (level(a, "matters.grant") !== "all") return { ok: false, error: "Only a Legal Manager can re-assign the legal officer." };
    if (!(await officerOk(f.officer_id))) return { ok: false, error: "The legal officer must be on the MyLegal list with the right to work on matters." };
  }
  const { data, error } = await supabase.from("legal_matters").update(f).eq("id", id).select("id");
  if (error || !data?.length) return dbError(error, "Could not save (you may only work on matters assigned to you).");
  refresh(id);
  return { ok: true };
}

export async function moveStage(id: string, stage: string, reason: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !oneOf(stage, OPEN_STAGES)) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Give the reason for the stage change." };
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_move_stage", { p_matter: id, p_stage: stage, p_reason: clean(reason) });
  if (error) return { ok: false, error: error.message };
  refresh(id);
  return { ok: true };
}

export async function closeMatter(id: string, checklist: Record<string, boolean>, reason: string, outcome: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Give the closure reason." };
  if (!oneOf(outcome, ["won", "lost", "partial", "settled", "withdrawn", "dismissed", "other"])) return { ok: false, error: "Record the outcome of the case." };
  const list = Object.fromEntries(CLOSURE_ITEMS.map((i) => [i.key, checklist?.[i.key] === true]));
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_close_matter", { p_matter: id, p_checklist: list, p_reason: clean(reason), p_outcome: outcome });
  if (error) return { ok: false, error: error.message };
  refresh(id);
  return { ok: true };
}

export async function reopenMatter(id: string, stage: string, reason: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !oneOf(stage, OPEN_STAGES)) return NOT_ALLOWED;
  if (!clean(reason)) return { ok: false, error: "Give the reason for reopening." };
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_reopen_matter", { p_matter: id, p_stage: stage, p_reason: clean(reason) });
  if (error) return { ok: false, error: error.message };
  refresh(id);
  return { ok: true };
}

/** Record that the assessment was reviewed today (Timely reviews indicator). */
export async function markReviewed(id: string, note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase.from("legal_matters").update({ last_reviewed: today }).eq("id", id).select("id, tenant_id");
  if (error || !data?.length) return dbError(error, "Not allowed on this matter.");
  await supabase.from("legal_chronology").insert({ tenant_id: data[0].tenant_id, matter_id: id, kind: "note", title: "Assessment reviewed", body: clean(note) || null });
  refresh(id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Parties, proceedings, links
// ---------------------------------------------------------------------------

export async function addParty(matterId: string, v: { name: string; kind: string; role: string; note?: string }): Promise<ActionResult> {
  if (!(await member()) || !isUuid(matterId)) return NOT_ALLOWED;
  const role = oneOf(v.role, PARTY_ROLES);
  if (!role || clean(v.name).length < 2) return { ok: false, error: "Give the party's name and role." };
  const tenant = await tenantId();
  if (!tenant) return NOT_ALLOWED;
  const pid = await findOrCreateParty(tenant, v.name, v.kind);
  if (!pid) return { ok: false, error: "Could not record the party." };
  const supabase = createClient();
  const { error } = await supabase.from("legal_matter_parties").insert({ tenant_id: tenant, matter_id: matterId, party_id: pid, role, note: clean(v.note, 500) || null });
  if (error) return error.code === "23505" ? { ok: false, error: "That party already has this role on the matter." } : dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function removeRow(table: "legal_matter_parties" | "legal_matter_links", id: string, matterId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !["legal_matter_parties", "legal_matter_links"].includes(table)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");
  if (error || !data?.length) return dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

const PROC_KINDS = ["first_instance", "appeal", "cassation", "arbitration", "summary", "enforcement", "administrative", "other"] as const;
const OUR_ROLES = ["claimant", "defendant", "third_party", "applicant", "respondent", "appellant", "other"] as const;
const PROC_STATUS = ["pending", "decided", "withdrawn", "closed"] as const;

export interface ProceedingInput {
  parentId?: string;
  kind: string;
  court: string;
  jurisdiction?: string;
  caseNumber?: string;
  filedDate?: string;
  ourRole?: string;
  notes?: string;
  tribunal?: string;
  seat?: string;
  institution?: string;
  rules?: string;
  language?: string;
}

export async function addProceeding(matterId: string, v: ProceedingInput): Promise<ActionResult> {
  if (!(await member()) || !isUuid(matterId)) return NOT_ALLOWED;
  const kind = oneOf(v.kind, PROC_KINDS);
  if (!kind || !clean(v.court)) return { ok: false, error: "Give the kind of proceeding and the court." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { error } = await supabase.from("legal_proceedings").insert({
    tenant_id: tenant,
    matter_id: matterId,
    parent_id: isUuid(v.parentId) ? v.parentId : null,
    kind,
    court: clean(v.court, 200),
    jurisdiction: clean(v.jurisdiction, 120) || null,
    case_number: clean(v.caseNumber, 120) || null,
    filed_date: dateOrNull(v.filedDate),
    our_role: oneOf(v.ourRole, OUR_ROLES),
    notes: clean(v.notes, 2000) || null,
    tribunal: clean(v.tribunal, 300) || null,
    seat: clean(v.seat, 120) || null,
    institution: kind === "arbitration" ? clean(v.institution, 200) || null : null,
    rules: kind === "arbitration" ? clean(v.rules, 200) || null : null,
    language: kind === "arbitration" ? clean(v.language, 60) || null : null,
  });
  if (error) return error.code === "23505" ? { ok: false, error: "This court reference is already registered for that court." } : dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function setProceedingStatus(id: string, matterId: string, status: string): Promise<ActionResult> {
  const s = oneOf(status, PROC_STATUS);
  if (!(await member()) || !isUuid(id) || !s) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_proceedings").update({ status: s }).eq("id", id).select("id");
  if (error || !data?.length) return dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function addLink(matterId: string, relatedRef: string, relation: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(matterId)) return NOT_ALLOWED;
  const rel = oneOf(relation, ["related", "converted_from", "consolidated_with", "counterclaim_of"] as const);
  if (!rel) return NOT_ALLOWED;
  const supabase = createClient();
  const { data: other } = await supabase.from("legal_matters").select("id, tenant_id").ilike("ref", clean(relatedRef, 40)).maybeSingle();
  if (!other) return { ok: false, error: "No matter with that reference that you may see." };
  if (other.id === matterId) return { ok: false, error: "A matter cannot be linked to itself." };
  const { error } = await supabase.from("legal_matter_links").insert({ tenant_id: other.tenant_id, matter_id: matterId, related_id: other.id, relation: rel });
  if (error) return error.code === "23505" ? { ok: false, error: "Already linked." } : dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Chronology and tasks
// ---------------------------------------------------------------------------

export async function addChronology(
  matterId: string,
  v: { entryDate: string; kind: string; title: string; body?: string; privileged: boolean; proceedingId?: string },
): Promise<ActionResult> {
  if (!(await member()) || !isUuid(matterId)) return NOT_ALLOWED;
  const kind = oneOf(v.kind, MANUAL_CHRONO_KINDS);
  if (!kind || clean(v.title).length < 2) return { ok: false, error: "Give the entry a title." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { error } = await supabase.from("legal_chronology").insert({
    tenant_id: tenant,
    matter_id: matterId,
    proceeding_id: isUuid(v.proceedingId) ? v.proceedingId : null,
    entry_date: dateOrNull(v.entryDate) ?? new Date().toISOString().slice(0, 10),
    kind,
    title: clean(v.title, 300),
    body: clean(v.body, 8000) || null,
    privileged: !!v.privileged,
  });
  if (error) return dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function addTask(matterId: string, v: { title: string; detail?: string; assigneeId: string; dueDate?: string }): Promise<ActionResult> {
  if (!(await member()) || !isUuid(matterId) || !isUuid(v.assigneeId)) return { ok: false, error: "Choose who does it." };
  if (clean(v.title).length < 3) return { ok: false, error: "Describe the task." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { data: sees } = await supabase.rpc("legal_matter_visible_to", { p_profile: v.assigneeId, p_matter: matterId });
  if (!sees) return { ok: false, error: "That person has no access to this matter. A Legal Manager must grant it first." };
  const { error } = await supabase.from("legal_tasks").insert({
    tenant_id: tenant,
    matter_id: matterId,
    title: clean(v.title, 300),
    detail: clean(v.detail, 4000) || null,
    assignee_id: v.assigneeId,
    due_date: dateOrNull(v.dueDate),
  });
  if (error) return dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  return { ok: true };
}

export async function finishTask(id: string, matterId: string, outcome: "done" | "cancelled", note: string): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(id) || !["done", "cancelled"].includes(outcome)) return NOT_ALLOWED;
  if (outcome === "cancelled" && !clean(note)) return { ok: false, error: "Say why the task is cancelled." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_tasks")
    .update({ status: outcome, completion_note: clean(note, 2000) || null, completed_by: a.userId, completed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "open")
    .select("id");
  if (error || !data?.length) return dbError(error, "Not allowed.");
  refresh(matterId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Matter team (explicit grants) — Legal Manager only
// ---------------------------------------------------------------------------

export async function grantMatter(matterId: string, v: { profileId: string; permission: string; validUntil?: string; reason: string }): Promise<ActionResult> {
  const a = await member();
  // Who may name people is decided by the database (Legal Managers; creator or owner on a restricted case).
  if (!a || !isUuid(matterId) || !isUuid(v.profileId)) return NOT_ALLOWED;
  const permission = oneOf(v.permission, ["view", "edit"] as const);
  if (!permission) return NOT_ALLOWED;
  if (!clean(v.reason)) return { ok: false, error: "Give the reason for this access." };
  const supabase = createClient();
  const { data: lvl } = await supabase.rpc("legal_level_of", { p_profile: v.profileId, cap: "matters.view" });
  if (lvl !== "all" && lvl !== "assigned") return { ok: false, error: "That person is not on the MyLegal access list." };
  const tenant = await tenantId();
  const until = dateOrNull(v.validUntil);
  const { error } = await supabase.from("legal_members").insert({
    tenant_id: tenant,
    matter_id: matterId,
    profile_id: v.profileId,
    permission,
    valid_until: until ? `${until}T23:59:59Z` : null,
    reason: clean(v.reason, 500),
  });
  if (error) return error.code === "23505" ? { ok: false, error: "This person already has access to the matter." } : dbError(error, "Not allowed.");
  refresh(matterId);
  return { ok: true };
}

export async function revokeMatter(memberId: string, matterId: string): Promise<ActionResult> {
  const a = await member();
  if (!a || !isUuid(memberId)) return NOT_ALLOWED;
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_members").update({ revoked_at: new Date().toISOString(), revoked_by: a.userId }).eq("id", memberId).select("id");
  if (error || !data?.length) return dbError(error, "Not allowed.");
  refresh(matterId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Access list, roles, settings — MyLegal owners
// ---------------------------------------------------------------------------

async function manager(): Promise<LegalAccess | null> {
  const a = await member();
  return a && level(a, "access.manage") === "all" ? a : null;
}

export async function grantAccess(input: { profileId: string; roleKey: string; validUntil: string | null; note?: string }): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!isUuid(input.profileId)) return { ok: false, error: "Choose a person." };
  const tenant = await tenantId();
  const supabase = createClient();
  const until = dateOrNull(input.validUntil);
  const { error } = await supabase.from("legal_access").insert({
    tenant_id: tenant,
    profile_id: input.profileId,
    role_key: clean(input.roleKey, 40),
    valid_until: until ? `${until}T23:59:59Z` : null,
    note: clean(input.note, 500) || null,
    granted_by: a.userId,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "This person already holds that role." : error.message };
  refresh();
  return { ok: true };
}

async function lastLastingOwner(supabase: ReturnType<typeof createClient>, exceptId: string): Promise<boolean> {
  const { count } = await supabase
    .from("legal_access")
    .select("id", { count: "exact", head: true })
    .eq("role_key", "owner")
    .is("revoked_at", null)
    .is("valid_until", null)
    .neq("id", exceptId);
  return (count ?? 0) < 1;
}

export async function revokeAccess(grantId: string, reason: string): Promise<ActionResult> {
  const a = await manager();
  if (!a || !isUuid(grantId)) return NOT_ALLOWED;
  const why = clean(reason, 500);
  if (!why) return { ok: false, error: "Give the reason for removing access." };
  const supabase = createClient();
  const { data: g } = await supabase.from("legal_access").select("id, role_key, revoked_at").eq("id", grantId).maybeSingle();
  if (!g || g.revoked_at) return { ok: false, error: "Grant not found." };
  if (g.role_key === "owner" && (await lastLastingOwner(supabase, grantId))) return { ok: false, error: "MyLegal must keep at least one owner without an end date." };
  const { error } = await supabase.from("legal_access").update({ revoked_at: new Date().toISOString(), revoked_by: a.userId, note: why }).eq("id", grantId);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function updateAccess(grantId: string, input: { roleKey: string; validUntil: string | null; note?: string; reason: string }): Promise<ActionResult> {
  const a = await manager();
  if (!a || !isUuid(grantId)) return NOT_ALLOWED;
  const why = clean(input.reason, 500);
  if (!why) return { ok: false, error: "Give the reason for the change." };
  const roleKey = clean(input.roleKey, 40);
  const until = dateOrNull(input.validUntil);
  if (input.validUntil && !until) return { ok: false, error: "Enter a valid end date." };
  if (until && until < new Date().toISOString().slice(0, 10)) return { ok: false, error: "The end date is in the past; use Remove to end access now." };
  const supabase = createClient();
  const { data: g } = await supabase.from("legal_access").select("id, role_key, revoked_at").eq("id", grantId).maybeSingle();
  if (!g || g.revoked_at) return { ok: false, error: "Grant not found." };
  const { data: role } = await supabase.from("legal_roles").select("key, name").eq("key", roleKey).maybeSingle();
  if (!role) return { ok: false, error: "Role not found." };
  if (g.role_key === "owner" && (roleKey !== "owner" || until) && (await lastLastingOwner(supabase, grantId))) {
    return { ok: false, error: "MyLegal must keep at least one owner without an end date." };
  }
  const { data, error } = await supabase
    .from("legal_access")
    .update({ role_key: roleKey, valid_until: until ? `${until}T23:59:59Z` : null, note: clean(input.note, 500) || null })
    .eq("id", grantId)
    .select("id");
  if (error) return { ok: false, error: error.code === "23505" ? "This person already holds that role." : error.message };
  if (!data?.length) return NOT_ALLOWED;
  await legalLog("workflow", "legal_access", grantId, null, `Access changed to ${role.name as string}: ${why}`);
  refresh();
  return { ok: true };
}

const LEVELS: LegalLevel[] = ["all", "assigned", "none"];

export async function setRolePermission(roleKey: string, cap: LegalCap, value: LegalLevel): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (!LEVELS.includes(value)) return { ok: false, error: "Unknown level." };
  if (roleKey === "owner" && value !== "all") return { ok: false, error: "The owner role always keeps full control." };
  const supabase = createClient();
  const { data: role } = await supabase.from("legal_roles").select("permissions").eq("key", roleKey).maybeSingle();
  if (!role) return { ok: false, error: "Role not found." };
  const permissions = { ...(role.permissions as Row) };
  if (value === "none") delete permissions[cap];
  else permissions[cap] = value;
  const { error } = await supabase.from("legal_roles").update({ permissions }).eq("key", roleKey);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function saveSettings(v: { categories: string[]; courts: string[]; departments: string[]; reviewMonths: number; reminderDays: string }): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  const list = (x: string[], max: number) => [...new Set((x ?? []).map((s) => clean(s, 120)).filter(Boolean))].slice(0, max);
  const months = Math.round(Number(v.reviewMonths));
  if (!(months >= 1 && months <= 24)) return { ok: false, error: "Review cycle: 1 to 24 months." };
  const categories = list(v.categories, 60);
  if (!categories.length) return { ok: false, error: "Keep at least one category." };
  const reminderDays = parseReminderDays(v.reminderDays ?? "");
  if (!reminderDays) return { ok: false, error: "Default reminder days: whole numbers from 0 to 365, e.g. 30, 15, 7, 3, 1." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { data, error } = await supabase
    .from("legal_settings")
    .update({ categories, courts: list(v.courts, 200), departments: list(v.departments, 60), review_months: months, reminder_days: reminderDays })
    .eq("tenant_id", tenant)
    .select("tenant_id");
  if (error || !data?.length) return { ok: false, error: "Could not save." };
  refresh();
  return { ok: true };
}

/** Which stages each kind of case goes through, and what they are called. */
export async function saveLifecycles(input: unknown): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  const cfg = normaliseLifecycles(input, Object.keys(MATTER_TYPE_LABEL));
  if (!cfg) return { ok: false, error: "Nothing to save." };
  const tenant = await tenantId();
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_settings").update({ lifecycles: cfg }).eq("tenant_id", tenant).select("tenant_id");
  if (error || !data?.length) return { ok: false, error: "Could not save." };
  refresh();
  return { ok: true };
}

const RECIPIENT_KINDS = ["officer", "counsel", "manager"];

/** Who is reminded N days before a deadline (the deadline's owner always is). */
export async function saveReminderRecipients(input: Record<string, string[]>): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    const d = Number(k);
    if (!Number.isInteger(d) || d < 0 || d > 365) continue;
    out[String(d)] = RECIPIENT_KINDS.filter((r) => Array.isArray(v) && v.includes(r));
  }
  const tenant = await tenantId();
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_settings").update({ reminder_recipients: out }).eq("tenant_id", tenant).select("tenant_id");
  if (error || !data?.length) return { ok: false, error: "Could not save." };
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Court calendar (CAL-01..03)
// ---------------------------------------------------------------------------

const DEADLINE_KINDS = ["hearing", "filing", "appeal", "court_order", "limitation", "meeting", "evidence", "expert", "negotiation", "enforcement", "other"] as const;

export interface DeadlineInput {
  kind: string;
  title: string;
  date: string;
  time?: string;
  allDay: boolean;
  location?: string;
  source: string;
  required: boolean;
  ownerId: string;
  proceedingId?: string;
  reminderDays: string;
}

export async function addDeadline(matterId: string, v: DeadlineInput): Promise<ActionResult> {
  if (!(await member()) || !isUuid(matterId)) return NOT_ALLOWED;
  const kind = oneOf(v.kind, DEADLINE_KINDS);
  if (!kind || clean(v.title).length < 3) return { ok: false, error: "Give the kind of date and a short description." };
  const due = toInstant(v.date, v.time ?? null, !!v.allDay);
  if (!due) return { ok: false, error: v.allDay ? "Enter the date." : "Enter the date and the time (or tick “all day”)." };
  if (!clean(v.source)) return { ok: false, error: "Give the source of the date (summons, court order, notice…)." };
  if (!isUuid(v.ownerId)) return { ok: false, error: "Choose who is responsible." };
  const days = parseReminderDays(v.reminderDays ?? "");
  if (!days) return { ok: false, error: "Reminder days: whole numbers from 0 to 365, e.g. 30, 15, 7, 3, 1." };
  const supabase = createClient();
  const { data: sees } = await supabase.rpc("legal_matter_visible_to", { p_profile: v.ownerId, p_matter: matterId });
  if (!sees) return { ok: false, error: "The person responsible must have access to this matter." };
  const tenant = await tenantId();
  const { error } = await supabase.from("legal_deadlines").insert({
    tenant_id: tenant,
    matter_id: matterId,
    proceeding_id: isUuid(v.proceedingId) ? v.proceedingId : null,
    kind,
    title: clean(v.title, 300),
    due_at: due,
    all_day: !!v.allDay,
    timezone: DEFAULT_TZ,
    location: clean(v.location, 300) || null,
    source: clean(v.source, 500),
    required: !!v.required,
    owner_id: v.ownerId,
    reminder_days: days,
  });
  if (error) return dbError(error, "Not allowed on this matter.");
  refresh(matterId);
  revalidatePath("/legal/calendar");
  return { ok: true };
}

export async function verifyDeadline(id: string, matterId: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_verify_deadline", { p_deadline: id });
  if (error) return { ok: false, error: error.message };
  refresh(matterId);
  revalidatePath("/legal/calendar");
  return { ok: true };
}

export async function rescheduleDeadline(id: string, matterId: string, v: { date: string; time?: string; allDay: boolean; reason: string; source: string }): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id)) return NOT_ALLOWED;
  const due = toInstant(v.date, v.time ?? null, !!v.allDay);
  if (!due) return { ok: false, error: "Enter the new date (and time)." };
  if (!clean(v.reason) || !clean(v.source)) return { ok: false, error: "Give the reason and the source of the new date." };
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_reschedule_deadline", { p_deadline: id, p_due: due, p_all_day: !!v.allDay, p_reason: clean(v.reason, 1000), p_source: clean(v.source, 500) });
  if (error) return { ok: false, error: error.message };
  refresh(matterId);
  revalidatePath("/legal/calendar");
  return { ok: true };
}

export async function closeDeadline(id: string, matterId: string, outcome: "completed" | "cancelled", note: string): Promise<ActionResult> {
  if (!(await member()) || !isUuid(id) || !["completed", "cancelled"].includes(outcome)) return NOT_ALLOWED;
  const supabase = createClient();
  const { error } = await supabase.rpc("legal_close_deadline", { p_deadline: id, p_outcome: outcome, p_note: clean(note, 2000) });
  if (error) return { ok: false, error: error.message };
  refresh(matterId);
  revalidatePath("/legal/calendar");
  return { ok: true };
}

/** Owners decide which roles require a second factor (MFA) before their access counts. */
export async function setRoleMfa(roleKey: string, required: boolean): Promise<ActionResult> {
  const a = await manager();
  if (!a) return NOT_ALLOWED;
  if (roleKey === "external_counsel" && !required) return { ok: false, error: "External counsel always requires MFA." };
  const supabase = createClient();
  const { data, error } = await supabase.from("legal_roles").update({ requires_mfa: !!required }).eq("key", clean(roleKey, 40)).select("key");
  if (error || !data?.length) return { ok: false, error: "Could not change it." };
  await legalLog("workflow", "legal_roles", null, roleKey, `MFA ${required ? "required" : "no longer required"} for role ${roleKey}`);
  refresh();
  return { ok: true };
}
