import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { HistoryEntry } from "./data";
import type { ActionStatus } from "./actions";

/** Corrective-action loaders; row-level security decides which actions come back. */

type Row = Record<string, any>;

export interface ActionUpdate {
  id: string;
  kind: "progress" | "submitted" | "returned" | "closed" | "reopened" | "started";
  note: string;
  evidence_note: string | null;
  progress: number | null;
  created_by: string;
  created_at: string;
}

export interface ActionExtension {
  id: string;
  from_due: string;
  requested_due: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
}

export interface CorrectiveAction {
  id: string;
  ref: string;
  title: string;
  description: string | null;
  department: string;
  risk_id: string | null;
  finding_id: string | null;
  deficiency_id: string | null;
  owner_id: string;
  verifier_id: string;
  expected_evidence: string;
  original_due: string;
  current_due: string;
  status: ActionStatus;
  progress: number;
  closed_by: string | null;
  closed_at: string | null;
  updated_at: string;
  /** "R-003 · Duplicate payment", or the finding / deficiency equivalent; null when the user may not see the source. */
  source: { kind: "risk" | "finding" | "deficiency"; ref: string; title: string; href: string } | null;
  updates: ActionUpdate[];
  extensions: ActionExtension[];
}

const COLUMNS =
  "*, risk:grc_risks(id, ref, title), finding:grc_findings(id, ref, title, engagement_id), deficiency:grc_deficiencies(id, ref, title, control_id), grc_action_updates(*), grc_action_extensions(*)";

const one = (x: unknown) => (Array.isArray(x) ? x[0] : x) as Row | null;

function toAction(r: Row): CorrectiveAction {
  const risk = one(r.risk);
  const finding = one(r.finding);
  const def = one(r.deficiency);
  const source = risk
    ? { kind: "risk" as const, ref: String(risk.ref), title: String(risk.title), href: `/grc/risks/${risk.id}` }
    : finding
      ? { kind: "finding" as const, ref: String(finding.ref), title: String(finding.title), href: `/grc/audit/${finding.engagement_id}` }
      : def
        ? { kind: "deficiency" as const, ref: String(def.ref), title: String(def.title), href: `/grc/controls/${def.control_id}` }
        : null;
  return {
    ...(r as CorrectiveAction),
    source,
    updates: ((r.grc_action_updates ?? []) as ActionUpdate[]).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    extensions: ((r.grc_action_extensions ?? []) as ActionExtension[]).sort((a, b) => b.created_at.localeCompare(a.created_at)),
  };
}

export async function listActions(filter?: { riskId?: string; findingIds?: string[]; deficiencyIds?: string[] }): Promise<CorrectiveAction[]> {
  const supabase = createClient();
  let q = supabase.from("grc_actions").select(COLUMNS).order("current_due");
  if (filter?.riskId) q = q.eq("risk_id", filter.riskId);
  if (filter?.findingIds) q = q.in("finding_id", filter.findingIds.length ? filter.findingIds : ["00000000-0000-0000-0000-000000000000"]);
  if (filter?.deficiencyIds) q = q.in("deficiency_id", filter.deficiencyIds.length ? filter.deficiencyIds : ["00000000-0000-0000-0000-000000000000"]);
  const { data } = await q;
  return ((data ?? []) as Row[]).map(toAction);
}

export async function getAction(id: string): Promise<CorrectiveAction | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("grc_actions").select(COLUMNS).eq("id", id).maybeSingle();
  return data ? toAction(data as Row) : null;
}

export async function getActionHistory(id: string): Promise<HistoryEntry[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("grc_action_history", { p_action: id });
  return (data ?? []) as HistoryEntry[];
}

/** Open actions past their current approved due date that the user may see. */
export async function countOverdueActions(today: string): Promise<number> {
  const supabase = createClient();
  const { count } = await supabase.from("grc_actions").select("id", { count: "exact", head: true }).neq("status", "closed").lt("current_due", today);
  return count ?? 0;
}
