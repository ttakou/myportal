import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/auth";

/**
 * Who the signed-in user is in MyLegal. Only an active grant on the MyLegal
 * access list counts: no portal role (super admin, system admin, HR…) gives
 * anything here. On top of the role, every matter is checked on its own
 * (officer, matter team, confidentiality) — by the database on every read.
 */

export type LegalLevel = "all" | "assigned" | "none";
export type LegalCap =
  | "matters.view"
  | "matters.edit"
  | "matters.approve"
  | "matters.restricted"
  | "matters.grant"
  | "restricted.cases"
  | "finance.view"
  | "finance.approve"
  | "exposure.approve"
  | "counsel.manage"
  | "settlement.approve"
  | "advice.request"
  | "advice.handle"
  | "advice.approve"
  | "poa.manage"
  | "corporate.view"
  | "corporate.restricted"
  | "corporate.manage"
  | "library.view"
  | "library.manage"
  | "correspondence.view"
  | "correspondence.manage"
  | "knowledge.view"
  | "knowledge.manage"
  | "reports.view"
  | "reports.export"
  | "access.manage"
  | "log.view";

export const LEGAL_CAPS: { cap: LegalCap; label: string }[] = [
  { cap: "matters.view", label: "See matters" },
  { cap: "matters.edit", label: "Register / work on matters" },
  { cap: "matters.approve", label: "Approve closure exceptions / reopen" },
  { cap: "matters.restricted", label: "See restricted claims, letters & requests" },
  { cap: "restricted.cases", label: "Open every restricted case (oversight)" },
  { cap: "matters.grant", label: "Grant access to a matter" },
  { cap: "finance.view", label: "See exposure, costs & settlements" },
  { cap: "exposure.approve", label: "Approve exposure assessments (Legal)" },
  { cap: "finance.approve", label: "Approve provisions / reconcile (Finance)" },
  { cap: "settlement.approve", label: "Approve settlements (delegated authority)" },
  { cap: "counsel.manage", label: "Manage external firms" },
  { cap: "advice.request", label: "Submit legal requests (Assigned = own)" },
  { cap: "advice.handle", label: "Handle legal requests" },
  { cap: "advice.approve", label: "Approve & release opinions" },
  { cap: "poa.manage", label: "Manage powers of attorney" },
  { cap: "corporate.view", label: "See corporate secretariat" },
  { cap: "corporate.restricted", label: "See board-restricted records" },
  { cap: "corporate.manage", label: "Manage corporate records" },
  { cap: "library.view", label: "See reference library" },
  { cap: "library.manage", label: "Manage reference library" },
  { cap: "correspondence.view", label: "See legal mail register (Assigned = own / handled)" },
  { cap: "correspondence.manage", label: "Register and update legal mail" },
  { cap: "knowledge.view", label: "See lessons learned & outcome statistics" },
  { cap: "knowledge.manage", label: "Publish / archive lessons learned" },
  { cap: "reports.view", label: "Dashboards (All = organisation totals)" },
  { cap: "reports.export", label: "Export" },
  { cap: "access.manage", label: "Manage access list" },
  { cap: "log.view", label: "Read audit trail" },
];

export interface LegalGrant {
  role: string;
  permissions: Partial<Record<LegalCap, LegalLevel>>;
}

export interface LegalAccess {
  userId: string;
  member: boolean;
  /** On the list, but a role requires a second factor this session has not passed. */
  mfaPending?: boolean;
  roles: string[];
  grants: LegalGrant[];
}

const RANK: Record<LegalLevel, number> = { all: 2, assigned: 1, none: 0 };

export const getLegalAccess = cache(async (): Promise<LegalAccess> => {
  const user = await getCachedUser();
  if (!user) return { userId: "", member: false, roles: [], grants: [] };
  const supabase = createClient();
  const { data } = await supabase.rpc("legal_my_access");
  const d = (data ?? {}) as { member?: boolean; mfa_pending?: boolean; roles?: string[]; grants?: LegalGrant[] };
  return { userId: user.id, member: !!d.member, mfaPending: !!d.mfa_pending, roles: d.roles ?? [], grants: d.grants ?? [] };
});

/** Highest level held for a capability. */
export function level(a: LegalAccess, cap: LegalCap): LegalLevel {
  let best: LegalLevel = "none";
  for (const g of a.grants) {
    const l = (g.permissions[cap] ?? "none") as LegalLevel;
    if (RANK[l] > RANK[best]) best = l;
  }
  return best;
}

/**
 * Every MyLegal page calls this first. Anyone without an active grant gets
 * the ordinary "page not found", so the module's existence is not revealed,
 * and the attempt is written to the MyLegal trail.
 */
export async function requireLegal(where: string): Promise<LegalAccess> {
  const a = await getLegalAccess();
  // Roles that require MFA count only once this session has a second factor.
  if (!a.member && a.mfaPending) redirect(`/account/mfa?next=${encodeURIComponent(where)}`);
  if (!a.member) {
    if (a.userId) {
      const supabase = createClient();
      await supabase.rpc("legal_log", { p_event: "access_denied", p_entity: "module", p_detail: where });
    }
    notFound();
  }
  return a;
}

export async function requireLegalCap(where: string, cap: LegalCap, min: LegalLevel = "assigned"): Promise<LegalAccess> {
  const a = await requireLegal(where);
  if (RANK[level(a, cap)] < RANK[min]) {
    const supabase = createClient();
    await supabase.rpc("legal_log", { p_event: "access_denied", p_entity: "page", p_detail: `${where} (needs ${cap})` });
    notFound();
  }
  return a;
}

export async function legalLog(event: string, entity: string, entityId?: string | null, ref?: string | null, detail?: string | null) {
  const supabase = createClient();
  await supabase.rpc("legal_log", {
    p_event: event,
    p_entity: entity,
    p_entity_id: entityId ?? null,
    p_ref: ref ?? null,
    p_detail: detail ?? null,
  });
}
