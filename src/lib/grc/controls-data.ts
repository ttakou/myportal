import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { HistoryEntry } from "./data";
import { latestResults, type Automation, type Frequency, type Nature, type Severity, type TestMethod, type TestResult, type TestSource } from "./controls";

/** Control loaders: every read runs as the signed-in user, so row-level security decides what returns. */

type Row = Record<string, any>;

export interface ControlTest {
  id: string;
  ref: string;
  control_id: string;
  source: TestSource;
  test_date: string;
  period_from: string | null;
  period_to: string | null;
  method: TestMethod;
  population: number | null;
  sample_size: number | null;
  exceptions: number | null;
  design_result: TestResult;
  operating_result: TestResult;
  na_justification: string | null;
  conclusion: string;
  evidence_note: string | null;
  status: "draft" | "final";
  tested_by: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

export interface Deficiency {
  id: string;
  ref: string;
  control_id: string;
  test_id: string | null;
  title: string;
  description: string | null;
  severity: Severity;
  status: "open" | "remediating" | "closed";
  owner_id: string;
  due_date: string | null;
  remediation: string | null;
  closure_note: string | null;
  closed_at: string | null;
  created_at: string;
}

export interface Control {
  id: string;
  ref: string;
  title: string;
  process: string;
  objective: string;
  description: string | null;
  department: string;
  owner_id: string;
  owner_name: string;
  nature: Nature;
  automation: Automation;
  is_key: boolean;
  frequency: Frequency;
  evidence_expected: string | null;
  status: "active" | "retired";
  retired_reason: string | null;
  updated_at: string;
  tests: ControlTest[];
  deficiencies: Deficiency[];
  risks: { link_id: string; id: string; ref: string; title: string; status: string }[];
  latest: ReturnType<typeof latestResults<ControlTest>>;
}

const COLUMNS =
  "id, ref, title, process, objective, description, department, owner_id, nature, automation, is_key, frequency, evidence_expected, status, retired_reason, updated_at, owner:profiles!grc_controls_owner_id_fkey(full_name, email), grc_control_tests(*), grc_deficiencies(*), grc_risk_controls(id, risk:grc_risks(id, ref, title, status))";

function toControl(r: Row): Control {
  const owner = Array.isArray(r.owner) ? r.owner[0] : r.owner;
  const tests = ((r.grc_control_tests ?? []) as ControlTest[]).sort((a, b) => b.test_date.localeCompare(a.test_date) || b.ref.localeCompare(a.ref));
  const links = (r.grc_risk_controls ?? []) as Row[];
  return {
    ...(r as Control),
    owner_name: (owner?.full_name as string) || (owner?.email as string) || "—",
    tests,
    deficiencies: ((r.grc_deficiencies ?? []) as Deficiency[]).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    // A link to a risk the user may not see comes back without its risk: leave it out.
    risks: links
      .map((l) => ({ l, k: (Array.isArray(l.risk) ? l.risk[0] : l.risk) as Row | null }))
      .filter((x) => x.k)
      .map(({ l, k }) => ({ link_id: String(l.id), id: String(k!.id), ref: String(k!.ref), title: String(k!.title), status: String(k!.status) })),
    latest: latestResults(tests),
  };
}

export async function listControls(): Promise<Control[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_controls").select(COLUMNS).order("ref");
  return ((data ?? []) as Row[]).map(toControl);
}

export async function getControl(id: string): Promise<Control | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("grc_controls").select(COLUMNS).eq("id", id).maybeSingle();
  return data ? toControl(data as Row) : null;
}

export async function getControlHistory(id: string): Promise<HistoryEntry[]> {
  const supabase = createClient();
  const { data } = await supabase.rpc("grc_control_history", { p_control: id });
  return (data ?? []) as HistoryEntry[];
}

/** Controls linked to one risk, with their latest result and open deficiencies. */
export async function controlsOfRisk(riskId: string): Promise<(Control & { link_id: string })[]> {
  const supabase = createClient();
  const { data: links } = await supabase.from("grc_risk_controls").select("id, control_id").eq("risk_id", riskId);
  const ids = ((links ?? []) as Row[]).map((l) => String(l.control_id));
  if (!ids.length) return [];
  const { data } = await supabase.from("grc_controls").select(COLUMNS).in("id", ids).order("ref");
  const linkOf = new Map(((links ?? []) as Row[]).map((l) => [String(l.control_id), String(l.id)]));
  return ((data ?? []) as Row[]).map((r) => ({ ...toControl(r), link_id: linkOf.get(String(r.id)) ?? "" }));
}
