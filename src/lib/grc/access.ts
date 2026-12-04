import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCachedUser } from "@/lib/auth";

/**
 * Who the signed-in user is in MyGRC. Only an active grant on the MyGRC
 * access list counts: no portal role (super admin, system admin, HR…) gives
 * anything here. The database enforces the same rules on every table.
 */

export type GrcLevel = "all" | "scoped" | "own" | "none";
export type GrcCap =
  | "risks.view"
  | "risks.edit"
  | "risks.approve"
  | "risks.review"
  | "risks.accept"
  | "controls.view"
  | "controls.edit"
  | "controls.test"
  | "controls.audit"
  | "audit.view"
  | "audit.edit"
  | "audit.approve"
  | "audit.reports"
  | "findings.view"
  | "findings.respond"
  | "actions.view"
  | "actions.edit"
  | "actions.verify"
  | "actions.extend"
  | "reports.view"
  | "reports.approve"
  | "reports.export"
  | "access.manage"
  | "log.view";

export const GRC_CAPS: { cap: GrcCap; label: string }[] = [
  { cap: "risks.view", label: "See risks" },
  { cap: "risks.edit", label: "Create / edit risks" },
  { cap: "risks.approve", label: "Approve (department)" },
  { cap: "risks.review", label: "Review (risk coordinator)" },
  { cap: "risks.accept", label: "Accept above appetite" },
  { cap: "controls.view", label: "See controls" },
  { cap: "controls.edit", label: "Create / edit controls" },
  { cap: "controls.test", label: "Self-assess controls" },
  { cap: "controls.audit", label: "Audit-test controls" },
  { cap: "audit.view", label: "Audit workspace" },
  { cap: "audit.edit", label: "Perform audits" },
  { cap: "audit.approve", label: "Approve plan / review / issue" },
  { cap: "audit.reports", label: "Read final reports" },
  { cap: "findings.view", label: "See released findings" },
  { cap: "findings.respond", label: "Respond to findings" },
  { cap: "actions.view", label: "See actions" },
  { cap: "actions.edit", label: "Create / assign actions" },
  { cap: "actions.verify", label: "Verify actions" },
  { cap: "actions.extend", label: "Approve extensions" },
  { cap: "reports.view", label: "Dashboards & reports" },
  { cap: "reports.approve", label: "Approve snapshots / schedule reports" },
  { cap: "reports.export", label: "Export" },
  { cap: "access.manage", label: "Manage access" },
  { cap: "log.view", label: "Read audit trail" },
];

export interface GrcGrant {
  role: string;
  departments: string[] | null;
  permissions: Partial<Record<GrcCap, GrcLevel>>;
}

export interface GrcAccess {
  userId: string;
  member: boolean;
  roles: string[];
  grants: GrcGrant[];
}

const RANK: Record<GrcLevel, number> = { all: 3, scoped: 2, own: 1, none: 0 };

export const getGrcAccess = cache(async (): Promise<GrcAccess> => {
  const user = await getCachedUser();
  if (!user) return { userId: "", member: false, roles: [], grants: [] };
  const supabase = createClient();
  const { data } = await supabase.rpc("grc_my_access");
  const d = (data ?? {}) as { member?: boolean; roles?: string[]; grants?: GrcGrant[] };
  return { userId: user.id, member: !!d.member, roles: d.roles ?? [], grants: d.grants ?? [] };
});

/** Highest level held for a capability. */
export function level(a: GrcAccess, cap: GrcCap): GrcLevel {
  let best: GrcLevel = "none";
  for (const g of a.grants) {
    const l = (g.permissions[cap] ?? "none") as GrcLevel;
    if (RANK[l] > RANK[best]) best = l;
  }
  return best;
}

/** May the user act on a record of this department, owned by this person? Mirrors grc_can() in the database. */
export function can(a: GrcAccess, cap: GrcCap, department: string, ownerId: string | null): boolean {
  const l = level(a, cap);
  if (l === "all") return true;
  if (l === "none") return false;
  if (ownerId && ownerId === a.userId) return true;
  if (l === "own") return false;
  return a.grants.some((g) => {
    const gl = (g.permissions[cap] ?? "none") as GrcLevel;
    return (gl === "scoped" || gl === "all") && (g.departments === null || g.departments.includes(department));
  });
}

/**
 * Every MyGRC page calls this first. Anyone without an active grant gets the
 * ordinary "page not found", so the module's existence is not revealed, and
 * the attempt is written to the trail.
 */
export async function requireGrc(where: string): Promise<GrcAccess> {
  const a = await getGrcAccess();
  if (!a.member) {
    if (a.userId) {
      const supabase = createClient();
      await supabase.rpc("grc_log", { p_event: "access_denied", p_entity: "module", p_detail: where });
    }
    notFound();
  }
  return a;
}

/** A page that needs one capability at any level: otherwise "page not found" too. */
export async function requireGrcCap(where: string, cap: GrcCap): Promise<GrcAccess> {
  const a = await requireGrc(where);
  if (level(a, cap) === "none") {
    const supabase = createClient();
    await supabase.rpc("grc_log", { p_event: "access_denied", p_entity: "page", p_detail: `${where} (needs ${cap})` });
    notFound();
  }
  return a;
}

/** Write an explicit trail entry (a view, an export, a workflow step). */
export async function grcLog(event: string, entity: string, entityId?: string | null, ref?: string | null, detail?: string | null) {
  const supabase = createClient();
  await supabase.rpc("grc_log", {
    p_event: event,
    p_entity: entity,
    p_entity_id: entityId ?? null,
    p_ref: ref ?? null,
    p_detail: detail ?? null,
  });
}
