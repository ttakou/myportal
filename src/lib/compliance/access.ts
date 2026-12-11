import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/auth";

/**
 * Who the signed-in user is in MyCompliance. Only an active grant on the
 * MyCompliance access list counts: no portal role gives anything here. Each
 * grant has a role (capability → all / assigned / none) and the departments it
 * covers; the database checks every row on every read.
 */

export type CmpLevel = "all" | "assigned" | "none";
export type CmpCap =
  | "obligations.view"
  | "obligations.edit"
  | "obligations.approve"
  | "sources.view"
  | "sources.manage"
  | "sources.validate"
  | "evidence.verify"
  | "psc.view"
  | "psc.manage"
  | "psc.restricted"
  | "domain.jv"
  | "domain.finance"
  | "domain.hse"
  | "domain.third_party"
  | "domain.equipment"
  | "registers.manage"
  | "registers.restricted"
  | "directives.view"
  | "directives.manage"
  | "lc.view"
  | "lc.manage"
  | "lc.validate"
  | "changes.view"
  | "changes.manage"
  | "changes.approve"
  | "ethics.review"
  | "ethics.manage"
  | "asm.view"
  | "asm.manage"
  | "asm.review"
  | "asm.certify"
  | "records.hold"
  | "reports.view"
  | "reports.export"
  | "escalation.receive"
  | "access.manage"
  | "log.view";

export const CMP_CAPS: { cap: CmpCap; label: string }[] = [
  { cap: "obligations.view", label: "See obligations (Assigned = own + grant departments)" },
  { cap: "obligations.edit", label: "Register / edit obligations (Assigned = grant departments)" },
  { cap: "obligations.approve", label: "Validate, suspend, retire obligations" },
  { cap: "sources.view", label: "See legal & regulatory sources" },
  { cap: "sources.manage", label: "Register sources and clauses" },
  { cap: "sources.validate", label: "Approve applicability / interpretation (Legal)" },
  { cap: "evidence.verify", label: "Verify evidence (Assigned = where named reviewer)" },
  { cap: "psc.view", label: "See PSC contracts & commitments (Assigned = own + grant departments)" },
  { cap: "psc.manage", label: "Register PSC commitments; verify, waive, mark not achieved" },
  { cap: "psc.restricted", label: "Open restricted contracts (partner information)" },
  { cap: "domain.jv", label: "Partner & JV register (Assigned = own + grant departments)" },
  { cap: "domain.finance", label: "Tax, customs & financial register" },
  { cap: "domain.hse", label: "HSE & environmental register" },
  { cap: "domain.third_party", label: "Third-party & contractor register" },
  { cap: "domain.equipment", label: "Equipment & inspection register" },
  { cap: "registers.manage", label: "Manage register items: terms, verify, flag, cancel (Assigned = grant departments)" },
  { cap: "registers.restricted", label: "Open restricted register items (partner information)" },
  { cap: "directives.view", label: "Corporate directives (Assigned = own + grant departments)" },
  { cap: "directives.manage", label: "Assign and verify directive requirements (Assigned = grant departments)" },
  { cap: "lc.view", label: "Local content indicators" },
  { cap: "lc.manage", label: "Define indicators, targets; report figures (Assigned = grant departments)" },
  { cap: "lc.validate", label: "Validate indicators and approve figures" },
  { cap: "changes.view", label: "Regulatory change" },
  { cap: "changes.manage", label: "Assess changes, link obligations, assign and verify actions" },
  { cap: "changes.approve", label: "Approve closure / non-applicability of a change" },
  { cap: "ethics.review", label: "Review ethics declarations (Assigned = those assigned to me) — strictly confidential" },
  { cap: "ethics.manage", label: "Policy acknowledgement & training campaigns" },
  { cap: "asm.view", label: "Assessments (Assigned = own departments: fill in self-assessments)" },
  { cap: "asm.manage", label: "Assessment templates and campaigns" },
  { cap: "asm.review", label: "Second-line review of self-assessments" },
  { cap: "asm.certify", label: "Management certification (Assigned = own departments)" },
  { cap: "records.hold", label: "Legal hold and disposal of compliance records" },
  { cap: "reports.view", label: "Dashboards (Assigned = own + grant departments)" },
  { cap: "reports.export", label: "Export & report schedules (schedules need All)" },
  { cap: "escalation.receive", label: "Receive critical escalations" },
  { cap: "access.manage", label: "Manage access list & settings" },
  { cap: "log.view", label: "Read audit trail" },
];

export interface CmpGrant {
  role: string;
  permissions: Partial<Record<CmpCap, CmpLevel>>;
}

export interface CmpAccess {
  userId: string;
  member: boolean;
  mfaPending?: boolean;
  roles: string[];
  departments: string[];
  grants: CmpGrant[];
}

const RANK: Record<CmpLevel, number> = { all: 2, assigned: 1, none: 0 };

export const getCmpAccess = cache(async (): Promise<CmpAccess> => {
  const user = await getCachedUser();
  if (!user) return { userId: "", member: false, roles: [], departments: [], grants: [] };
  const supabase = createClient();
  const { data } = await supabase.rpc("cmp_my_access");
  const d = (data ?? {}) as { member?: boolean; mfa_pending?: boolean; roles?: string[]; departments?: string[]; grants?: CmpGrant[] };
  return { userId: user.id, member: !!d.member, mfaPending: !!d.mfa_pending, roles: d.roles ?? [], departments: d.departments ?? [], grants: d.grants ?? [] };
});

export function level(a: CmpAccess, cap: CmpCap): CmpLevel {
  let best: CmpLevel = "none";
  for (const g of a.grants) {
    const l = (g.permissions[cap] ?? "none") as CmpLevel;
    if (RANK[l] > RANK[best]) best = l;
  }
  return best;
}

/** Every MyCompliance page calls this first: no grant → "page not found", and the attempt is recorded. */
export async function requireCmp(where: string): Promise<CmpAccess> {
  const a = await getCmpAccess();
  if (!a.member && a.mfaPending) redirect(`/account/mfa?next=${encodeURIComponent(where)}`);
  if (!a.member) {
    if (a.userId) {
      const supabase = createClient();
      await supabase.rpc("cmp_log", { p_event: "access_denied", p_entity: "module", p_detail: where });
    }
    notFound();
  }
  return a;
}

export async function requireCmpCap(where: string, cap: CmpCap, min: CmpLevel = "assigned"): Promise<CmpAccess> {
  const a = await requireCmp(where);
  if (RANK[level(a, cap)] < RANK[min]) {
    const supabase = createClient();
    await supabase.rpc("cmp_log", { p_event: "access_denied", p_entity: "page", p_detail: `${where} (needs ${cap})` });
    notFound();
  }
  return a;
}

export async function cmpLog(event: string, entity: string, entityId?: string | null, ref?: string | null, detail?: string | null) {
  const supabase = createClient();
  await supabase.rpc("cmp_log", { p_event: event, p_entity: entity, p_entity_id: entityId ?? null, p_ref: ref ?? null, p_detail: detail ?? null });
}
