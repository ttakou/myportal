import "server-only";
import { createClient } from "@/lib/supabase/server";
import { level, type GrcAccess } from "./access";
import { listRisks } from "./data";
import type { Figures, KAction, KControl, KEngagement, KFinding, KpiInput, KReview } from "./kpis";

type Row = Record<string, any>;
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

/**
 * Everything the dashboard counts, read as the signed-in user: row-level
 * security limits each list to their level and departments, and an area they
 * have no access to at all comes back as null ("not available"), not empty.
 */
export async function loadKpiInput(access: GrcAccess, today: string, appetite: number, categoryAppetite: Record<string, number>): Promise<KpiInput> {
  const supabase = createClient();
  const has = (cap: Parameters<typeof level>[1]) => level(access, cap) !== "none";
  const [risks, reviews, engagements, actions, controls, findings] = await Promise.all([
    listRisks(),
    supabase.from("grc_risk_reviews").select("department, due_date, completed_at, risk:grc_risks(category)").limit(20000),
    has("audit.view")
      ? supabase.from("grc_engagements").select("department, status, planned_end, plan:grc_audit_plans(status), grc_audit_reports(status)").limit(5000)
      : null,
    has("actions.view")
      ? supabase.from("grc_actions").select("id, ref, title, department, status, original_due, current_due, closed_at, owner:profiles!grc_actions_owner_id_fkey(full_name, email)").limit(20000)
      : null,
    has("controls.view")
      ? supabase.from("grc_controls").select("department, status, grc_control_tests(status, test_date, design_result, operating_result)").limit(10000)
      : null,
    has("findings.view") || has("audit.view")
      ? supabase.from("grc_findings").select("department, rating, status, released_at, repeat_of").neq("status", "draft").limit(20000)
      : null,
  ]);
  return {
    today,
    appetite,
    categoryAppetite,
    risks: risks.map((r) => ({
      id: r.id,
      ref: r.ref,
      title: r.title,
      department: r.department,
      category: r.category,
      status: r.status,
      treatment: r.treatment,
      next_review: r.next_review,
      residual: r.current ? { l: r.current.residual_l, i: r.current.residual_i, score: r.current.residual_score } : null,
      pendingDraft: !!r.draft,
    })),
    reviews: ((reviews.data ?? []) as Row[]).map(
      (v): KReview => ({ department: v.department, category: (one(v.risk) as Row | null)?.category ?? "", due_date: v.due_date, completed_at: v.completed_at }),
    ),
    engagements: engagements
      ? ((engagements.data ?? []) as Row[]).map(
          (e): KEngagement => ({
            department: e.department,
            status: e.status,
            planned_end: e.planned_end,
            planApproved: ["approved", "superseded"].includes((one(e.plan) as Row | null)?.status ?? ""),
            finalIssued: ((e.grc_audit_reports ?? []) as Row[]).some((r) => r.status === "final"),
          }),
        )
      : null,
    actions: actions
      ? ((actions.data ?? []) as Row[]).map((a): KAction => {
          const o = one(a.owner) as Row | null;
          return { ...(a as KAction), owner: o?.full_name || o?.email || "—" };
        })
      : null,
    controls: controls ? ((controls.data ?? []) as Row[]).map((c): KControl => ({ department: c.department, status: c.status, tests: c.grc_control_tests ?? [] })) : null,
    findings: findings ? ((findings.data ?? []) as KFinding[]) : null,
  };
}

export interface Snapshot {
  id: string;
  ref: string;
  label: string;
  period_from: string;
  period_to: string;
  departments: string[] | null;
  filters: { text?: string; query?: string };
  figures: Figures;
  status: "draft" | "approved";
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  approval_note: string | null;
}

export async function listSnapshots(): Promise<Snapshot[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_report_snapshots").select("*").order("period_to", { ascending: false }).order("created_at", { ascending: false }).limit(200);
  return (data ?? []) as Snapshot[];
}

export async function getSnapshot(id: string): Promise<Snapshot | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = createClient();
  const { data } = await supabase.from("grc_report_snapshots").select("*").eq("id", id).maybeSingle();
  return (data as Snapshot | null) ?? null;
}

export interface Schedule {
  id: string;
  name: string;
  frequency: "weekly" | "monthly";
  departments: string[] | null;
  recipients: string[];
  active: boolean;
  last_sent_on: string | null;
}

export async function listSchedules(): Promise<Schedule[]> {
  const supabase = createClient();
  const { data } = await supabase.from("grc_report_schedules").select("id, name, frequency, departments, recipients, active, last_sent_on").order("name");
  return (data ?? []) as Schedule[];
}
