// MyCompliance stage 3: Production Sharing Contract commitments and reporting.
// Pure helpers (labels, summaries, indicator ratios, CSV) shared by pages and tests.

export const CONTRACT_TYPE_LABEL: Record<string, string> = {
  psc: "Production Sharing Contract",
  jv_agreement: "Joint operating / JV agreement",
  concession: "Concession",
  other: "Other contract",
};
export const CONTRACT_STATUS_LABEL: Record<string, string> = { active: "Active", suspended: "Suspended", expired: "Expired", terminated: "Terminated" };

export const COMMITMENT_CATEGORY_LABEL: Record<string, string> = {
  work_program: "Minimum work program",
  cost_recovery: "Cost recovery",
  reporting: "Reporting to the State",
  financial: "Bonuses, fees & financial",
  training: "Training & capacity building",
  local_content: "Local content",
  environment: "Environment & HSE",
  abandonment: "Abandonment / decommissioning",
  other: "Other",
};
export const COMMITMENT_STATUS_LABEL: Record<string, string> = {
  planned: "Planned",
  in_progress: "In progress",
  pending_verification: "Awaiting verification",
  achieved: "Achieved (verified)",
  partially_achieved: "Partially achieved (verified)",
  not_achieved: "Not achieved",
  waived: "Waived by the State",
};
export const COMMITMENT_STATUS_TONE: Record<string, string> = {
  planned: "border-slate-300 bg-slate-50 text-slate-800",
  in_progress: "border-blue-300 bg-blue-50 text-blue-900",
  pending_verification: "border-amber-300 bg-amber-50 text-amber-900",
  achieved: "border-green-300 bg-green-50 text-green-900",
  partially_achieved: "border-lime-300 bg-lime-50 text-lime-900",
  not_achieved: "border-red-300 bg-red-50 text-red-900",
  waived: "border-slate-300 bg-slate-100 text-slate-700",
};

export const FINISHED = ["achieved", "partially_achieved", "not_achieved", "waived"];
export const isOpenCommitment = (s: string) => !FINISHED.includes(s);

export interface CommitmentLike {
  status: string;
  due_date: string | null;
  contract_year: number;
  category: string;
  currency: string | null;
  committed_value: number | null;
  actual_value: number | null;
}

/** Open and past its due date: the commitment is at risk of a contractual breach. */
export const atRisk = (c: Pick<CommitmentLike, "status" | "due_date">, today: string) => isOpenCommitment(c.status) && c.status !== "pending_verification" && !!c.due_date && c.due_date < today;

export interface YearSummary {
  year: number;
  total: number;
  achieved: number;
  open: number;
  atRisk: number;
  notAchieved: number;
  /** Committed vs actual value per currency (amounts are never added across currencies). */
  money: { currency: string; committed: number; actual: number }[];
}

/** Contract-year report (CMP-PSC): commitments, verified achievement and value by currency. */
export function summariseByYear(rows: CommitmentLike[], today: string): YearSummary[] {
  const by = new Map<number, YearSummary>();
  for (const r of rows) {
    const y = by.get(r.contract_year) ?? { year: r.contract_year, total: 0, achieved: 0, open: 0, atRisk: 0, notAchieved: 0, money: [] };
    y.total++;
    if (r.status === "achieved" || r.status === "partially_achieved") y.achieved++;
    if (r.status === "not_achieved") y.notAchieved++;
    if (isOpenCommitment(r.status)) y.open++;
    if (atRisk(r, today)) y.atRisk++;
    if (r.currency && (r.committed_value != null || r.actual_value != null)) {
      let m = y.money.find((x) => x.currency === r.currency);
      if (!m) y.money.push((m = { currency: r.currency, committed: 0, actual: 0 }));
      m.committed += r.committed_value ?? 0;
      // Only verified figures count as delivered.
      if (r.status === "achieved" || r.status === "partially_achieved") m.actual += r.actual_value ?? 0;
    }
    by.set(r.contract_year, y);
  }
  return [...by.values()].sort((a, b) => a.year - b.year).map((y) => ({ ...y, money: y.money.sort((a, b) => a.currency.localeCompare(b.currency)) }));
}

// ---------------------------------------------------------------------------
// Indicators (from cmp_kpis)
// ---------------------------------------------------------------------------
export interface Kpis {
  scope: "all" | "assigned";
  as_of: string;
  freshness: string | null;
  period: { from: string; to: string };
  due: number;
  on_time: number;
  verified: number;
  completed_late: number;
  overdue: number;
  critical_overdue: number;
  upcoming: number;
  pending_verification: number;
  active_obligations: number;
  owned_obligations: number;
  evidence_complete: number;
  by_department: { key: string | null; due: number; on_time: number; verified: number; overdue: number }[];
  by_category: { key: string | null; due: number; on_time: number; verified: number }[];
  permits: { current: number; expired_required: number; renewal_due: number; expiring_90: number };
  exceptions: { open: number; critical_open: number; raised_in_period: number; closed_in_period: number; penalties: { currency: string; amount: number }[] };
  psc: { commitments: number; achieved: number; pending_verification: number; at_risk: number; not_achieved: number };
}

/** A ratio with its numerator and denominator; null when nothing was due (never "100%" of nothing). */
export const ratio = (num: number, den: number): number | null => (den > 0 ? num / den : null);
export const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);

export interface ReportFilter {
  from: string;
  to: string;
  department: string | null;
  category: string | null;
  entity: string | null;
  asset: string | null;
  severity: string | null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const SEVERITIES = ["low", "medium", "high", "critical"];

/** Read report filters from the query string; the period defaults to the calendar year to date. */
export function parseReportFilter(sp: Record<string, string | undefined>, today: string): ReportFilter {
  const yearStart = `${today.slice(0, 4)}-01-01`;
  let from = sp.from && ISO.test(sp.from) ? sp.from : yearStart;
  let to = sp.to && ISO.test(sp.to) ? sp.to : today;
  if (from > to) [from, to] = [to, from];
  const txt = (v: string | undefined) => (v && v.trim() ? v.trim().slice(0, 120) : null);
  return {
    from,
    to,
    department: txt(sp.department),
    category: txt(sp.category),
    entity: txt(sp.entity),
    asset: txt(sp.asset),
    severity: sp.severity && SEVERITIES.includes(sp.severity) ? sp.severity : null,
  };
}

export function describeReportFilter(f: ReportFilter): string {
  const parts = [`${f.from} to ${f.to}`];
  if (f.department) parts.push(`department ${f.department}`);
  if (f.category) parts.push(`category ${f.category}`);
  if (f.entity) parts.push(`entity ${f.entity}`);
  if (f.asset) parts.push(`asset ${f.asset}`);
  if (f.severity) parts.push(`severity ${f.severity}`);
  return parts.join(" · ");
}

export function filterQuery(f: ReportFilter): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
  return q.toString();
}

// ---------------------------------------------------------------------------
// CSV (controlled exports)
// ---------------------------------------------------------------------------
export type Cell = string | number | null | undefined;

/** Quote every cell and neutralise spreadsheet formulas (=, +, -, @, tab, CR). */
export function csvCell(v: Cell): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** A classified CSV: banner, export time, who, filters, then the rows. */
export function csvDocument(title: string, by: string, filters: string, header: string[], rows: Cell[][]): string {
  const lines: Cell[][] = [
    ["CONFIDENTIAL — MyCompliance — internal use only"],
    [title],
    [`Exported ${new Date().toISOString()} (UTC) by ${by}`],
    [`Filters: ${filters || "none"}`],
    [],
    header,
    ...rows,
  ];
  return "﻿" + lines.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
