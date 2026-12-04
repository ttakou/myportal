/**
 * MyGRC reporting figures (specification §08). Pure: the loaders hand in the
 * records the user is allowed to see (row-level security has already scoped
 * them), this computes every KPI for a period and a set of filters.
 *
 * Rules from the specification:
 *  - a zero denominator reads "N/A", never 0 %;
 *  - overdue actions are measured against the current approved due date, and
 *    the original due date is shown separately;
 *  - only approved assessments count (drafts are reported as a separate number);
 *  - a figure the user's access does not cover is "not available", not zero.
 */

import { overallResult, type TestResult } from "./controls";
import { rating, type Rating } from "./scoring";

export interface Ratio {
  num: number;
  den: number;
}

/** "N/A" when nothing was due: a zero denominator is never shown as 0 %. */
export function pct(r: Ratio | null | undefined): string {
  if (!r || r.den === 0) return "N/A";
  return `${Math.round((r.num / r.den) * 100)}%`;
}

export interface ReportFilter {
  from: string;
  to: string;
  /** One department, or every department the user may see. */
  dept?: string;
  category?: string;
  severity?: Rating;
  /** Risk status for the risk figures: "active" (default), "open" (not closed or archived) or one status. */
  status?: string;
}

export interface KRisk {
  id: string;
  ref: string;
  title: string;
  department: string;
  category: string;
  status: string;
  treatment: string | null;
  next_review: string | null;
  /** Latest approved assessment's residual position. */
  residual: { l: number; i: number; score: number } | null;
  /** An assessment is waiting for approval (draft figures are never counted). */
  pendingDraft: boolean;
}

export interface KReview {
  department: string;
  category: string;
  due_date: string;
  completed_at: string;
}

export interface KEngagement {
  department: string;
  status: string;
  planned_end: string | null;
  planApproved: boolean;
  finalIssued: boolean;
}

export interface KAction {
  id: string;
  ref: string;
  title: string;
  department: string;
  owner: string;
  status: string;
  original_due: string;
  current_due: string;
  closed_at: string | null;
}

export interface KControl {
  department: string;
  status: string;
  tests: { status: string; test_date: string; design_result: TestResult; operating_result: TestResult }[];
}

export interface KFinding {
  department: string;
  rating: Rating | null;
  status: string;
  released_at: string | null;
  repeat_of: string | null;
}

export interface KpiInput {
  today: string;
  appetite: number;
  categoryAppetite: Record<string, number>;
  risks: KRisk[];
  reviews: KReview[];
  /** null: the user's access does not include this area. */
  engagements: KEngagement[] | null;
  actions: KAction[] | null;
  controls: KControl[] | null;
  findings: KFinding[] | null;
}

export interface AboveItem {
  id: string;
  ref: string;
  title: string;
  department: string;
  score: number;
  tolerance: number;
  accepted: boolean;
}

export interface OverdueItem {
  id: string;
  ref: string;
  title: string;
  department: string;
  owner: string;
  original_due: string;
  current_due: string;
  days_late: number;
}

export interface DeptActions {
  department: string;
  open: number;
  in_progress: number;
  submitted: number;
  overdue: number;
  closed_in_period: number;
}

export interface Figures {
  period: { from: string; to: string };
  as_of: string;
  heatmap: { l: number; i: number; count: number }[];
  risks_counted: number;
  pending_drafts: number;
  above_appetite: { count: number; exceptions: number; items: AboveItem[] };
  review_compliance: Ratio;
  audit_plan_completion: Ratio | null;
  overdue_actions: { count: number; items: OverdueItem[] } | null;
  on_time_closure: Ratio | null;
  control_effectiveness: (Ratio & { not_tested: number }) | null;
  repeat_findings: Ratio | null;
  /** Obligations are release 2: no figure yet. */
  compliance_timeliness: Ratio | null;
  actions_by_department: DeptActions[] | null;
}

export const KPI_DEFINITION: Record<string, string> = {
  heatmap: "Active risks by latest approved residual likelihood and impact.",
  above_appetite: "Risks at or above their category's appetite; accepted exceptions shown separately.",
  review_compliance: "Reviews completed by their due date ÷ reviews due in the period (up to today).",
  audit_plan_completion: "Final reports issued ÷ engagements of an approved plan due to finish in the period.",
  overdue_actions: "Open actions past their current approved due date (original due date shown separately).",
  on_time_closure: "Actions closed on or before their approved due date ÷ actions closed in the period.",
  control_effectiveness: "Controls whose latest signed-off test in the period is effective ÷ controls tested in the period.",
  repeat_findings: "Findings linked to an earlier equivalent finding ÷ findings released in the period.",
  compliance_timeliness: "Obligations submitted on time ÷ obligations due (compliance module not live yet).",
};

const inPeriod = (d: string | null | undefined, f: ReportFilter) => !!d && d.slice(0, 10) >= f.from && d.slice(0, 10) <= f.to;
const day = (d: string) => d.slice(0, 10);

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}

function statusMatch(status: string, wanted: string | undefined): boolean {
  const w = wanted || "active";
  if (w === "open") return !["closed", "archived"].includes(status);
  if (w === "all") return true;
  return status === w;
}

export function toleranceFor(category: string, input: Pick<KpiInput, "appetite" | "categoryAppetite">): number {
  const v = input.categoryAppetite[category];
  return typeof v === "number" && v >= 1 && v <= 25 ? v : input.appetite;
}

export function computeFigures(input: KpiInput, f: ReportFilter): Figures {
  const deptOk = (d: string) => !f.dept || d === f.dept;
  const catOk = (c: string) => !f.category || c === f.category;

  // Risks: department, category, status, severity (on the approved residual score).
  const risks = input.risks.filter(
    (r) => deptOk(r.department) && catOk(r.category) && statusMatch(r.status, f.status) && (!f.severity || (r.residual && rating(r.residual.score) === f.severity)),
  );
  const rated = risks.filter((r) => r.residual);
  const cells = new Map<string, number>();
  for (const r of rated) cells.set(`${r.residual!.l}-${r.residual!.i}`, (cells.get(`${r.residual!.l}-${r.residual!.i}`) ?? 0) + 1);
  const heatmap = [...cells.entries()].map(([k, count]) => {
    const [l, i] = k.split("-").map(Number);
    return { l, i, count };
  });

  const aboveItems: AboveItem[] = rated
    .map((r) => ({ r, tol: toleranceFor(r.category, input) }))
    .filter(({ r, tol }) => r.residual!.score >= tol)
    .map(({ r, tol }) => ({ id: r.id, ref: r.ref, title: r.title, department: r.department, score: r.residual!.score, tolerance: tol, accepted: r.treatment === "accept" }))
    .sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));

  // Review compliance: completed reviews due in the period, plus reviews due in
  // the period (before today) that are still not done.
  const cutoff = f.to < input.today ? f.to : input.today;
  const reviews = input.reviews.filter((v) => deptOk(v.department) && catOk(v.category) && inPeriod(v.due_date, f));
  let revNum = reviews.filter((v) => day(v.completed_at) <= v.due_date).length;
  let revDen = reviews.length;
  for (const r of input.risks) {
    if (!deptOk(r.department) || !catOk(r.category)) continue;
    if (!["active", "reassessment"].includes(r.status) || !r.next_review) continue;
    if (r.next_review >= f.from && r.next_review < cutoff) revDen++;
  }
  revNum = Math.min(revNum, revDen);

  const engagements = input.engagements?.filter((e) => deptOk(e.department) && e.planApproved && e.status !== "cancelled" && inPeriod(e.planned_end, f));
  const actions = input.actions?.filter((a) => deptOk(a.department)) ?? null;
  const open = actions?.filter((a) => a.status !== "closed") ?? [];
  const overdue: OverdueItem[] = open
    .filter((a) => a.current_due < input.today)
    .map((a) => ({ id: a.id, ref: a.ref, title: a.title, department: a.department, owner: a.owner, original_due: a.original_due, current_due: a.current_due, days_late: daysBetween(a.current_due, input.today) }))
    .sort((a, b) => b.days_late - a.days_late);
  const closed = actions?.filter((a) => a.status === "closed" && inPeriod(a.closed_at, f)) ?? [];

  let control_effectiveness: Figures["control_effectiveness"] = null;
  if (input.controls) {
    const controls = input.controls.filter((c) => c.status === "active" && deptOk(c.department));
    let tested = 0;
    let effective = 0;
    for (const c of controls) {
      const t = c.tests.filter((x) => x.status === "final" && inPeriod(x.test_date, f)).sort((a, b) => b.test_date.localeCompare(a.test_date))[0];
      if (!t) continue;
      tested++;
      if (overallResult(t.design_result, t.operating_result) === "effective") effective++;
    }
    control_effectiveness = { num: effective, den: tested, not_tested: controls.length - tested };
  }

  const findings = input.findings?.filter(
    (x) => x.status !== "draft" && deptOk(x.department) && inPeriod(x.released_at, f) && (!f.severity || x.rating === f.severity),
  );

  let actions_by_department: DeptActions[] | null = null;
  if (actions) {
    const by = new Map<string, DeptActions>();
    const row = (d: string) => by.get(d) ?? by.set(d, { department: d, open: 0, in_progress: 0, submitted: 0, overdue: 0, closed_in_period: 0 }).get(d)!;
    for (const a of actions) {
      if (a.status === "closed") {
        if (inPeriod(a.closed_at, f)) row(a.department).closed_in_period++;
        continue;
      }
      const d = row(a.department);
      if (a.status === "submitted") d.submitted++;
      else if (a.status === "in_progress") d.in_progress++;
      else d.open++;
      if (a.current_due < input.today) d.overdue++;
    }
    actions_by_department = [...by.values()].sort((a, b) => a.department.localeCompare(b.department));
  }

  return {
    period: { from: f.from, to: f.to },
    as_of: input.today,
    heatmap,
    risks_counted: rated.length,
    pending_drafts: risks.filter((r) => r.pendingDraft).length,
    above_appetite: { count: aboveItems.filter((x) => !x.accepted).length, exceptions: aboveItems.filter((x) => x.accepted).length, items: aboveItems },
    review_compliance: { num: revNum, den: revDen },
    audit_plan_completion: engagements ? { num: engagements.filter((e) => e.finalIssued).length, den: engagements.length } : null,
    overdue_actions: actions ? { count: overdue.length, items: overdue } : null,
    on_time_closure: actions ? { num: closed.filter((a) => day(a.closed_at!) <= a.current_due).length, den: closed.length } : null,
    control_effectiveness,
    repeat_findings: findings ? { num: findings.filter((x) => x.repeat_of).length, den: findings.length } : null,
    compliance_timeliness: null,
    actions_by_department,
  };
}

/** Default period: the current calendar quarter. */
export function quarterOf(today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4));
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const from = `${y}-${String(q * 3 + 1).padStart(2, "0")}-01`;
  const end = new Date(Date.UTC(y, q * 3 + 3, 0)).toISOString().slice(0, 10);
  return { from, to: end };
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const RATINGS: Rating[] = ["low", "moderate", "high", "critical"];

/** Read filters from the query string; anything malformed falls back to the default. */
export function parseFilter(sp: Record<string, string | undefined>, today: string): ReportFilter {
  const q = quarterOf(today);
  let from = sp.from && ISO.test(sp.from) ? sp.from : q.from;
  let to = sp.to && ISO.test(sp.to) ? sp.to : q.to;
  if (to < from) [from, to] = [to, from];
  return {
    from,
    to,
    dept: sp.dept || undefined,
    category: sp.category || undefined,
    severity: RATINGS.includes(sp.severity as Rating) ? (sp.severity as Rating) : undefined,
    status: sp.status || undefined,
  };
}

/** The filters in words, printed on every export. */
export function describeFilter(f: ReportFilter, labels: { category?: (c: string) => string; status?: (s: string) => string } = {}): string {
  const parts = [`period ${f.from} to ${f.to}`, `department ${f.dept ?? "all permitted"}`];
  if (f.category) parts.push(`category ${labels.category ? labels.category(f.category) : f.category}`);
  if (f.severity) parts.push(`severity ${f.severity}`);
  parts.push(`risk status ${labels.status ? labels.status(f.status || "active") : f.status || "active"}`);
  return parts.join("; ");
}

/** Query string for links that keep the current filters. */
export function filterQuery(f: ReportFilter): string {
  const p = new URLSearchParams({ from: f.from, to: f.to });
  if (f.dept) p.set("dept", f.dept);
  if (f.category) p.set("category", f.category);
  if (f.severity) p.set("severity", f.severity);
  if (f.status) p.set("status", f.status);
  return p.toString();
}
