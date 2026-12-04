/**
 * MyLegal management indicators (specification §11). The database computes
 * the figures after applying access (legal_portfolio_kpis); this file holds
 * the shape, the filters and the export rows. Pure.
 */

export interface Kpis {
  as_of: string;
  scope: "all" | "assigned";
  base_currency: string;
  review_months: number;
  data_freshness: string | null;
  active_matters: number;
  high_risk: number;
  upcoming_deadlines: number;
  upcoming_unverified: number;
  overdue_deadlines: number;
  exposure: { matters: number; base_total: number; high_total: number; unconverted: number };
  provision: { matters: number; total: number; disclosed: number; unconverted: number };
  fees: { engagements: number; budget: number; actual: number; committed: number; over_budget: number; unconverted: number };
  timely_reviews: { num: number; den: number };
  open_obligations: number;
  by_stage: Record<string, number>;
  by_risk: Record<string, number>;
  by_category: { category: string; active: number; high: number; exposure: number }[];
  by_type: Record<string, number>;
  opened_in_period: number;
  closed_in_period: number;
}

export interface ReportFilter {
  from: string;
  to: string;
  category?: string;
  department?: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Default: today to 90 days ahead (deadlines look forward); intake/closure counts use the same window. */
export function parseReportFilter(sp: Record<string, string | undefined>, today: string): ReportFilter {
  const plus90 = new Date(Date.parse(`${today}T00:00:00Z`) + 90 * 864e5).toISOString().slice(0, 10);
  let from = sp.from && ISO.test(sp.from) ? sp.from : today;
  let to = sp.to && ISO.test(sp.to) ? sp.to : plus90;
  if (to < from) [from, to] = [to, from];
  return { from, to, category: sp.category || undefined, department: sp.department || undefined };
}

export function describeReportFilter(f: ReportFilter): string {
  return [`period ${f.from} to ${f.to}`, `category ${f.category ?? "all"}`, `department ${f.department ?? "all"}`].join("; ");
}

export function reportQuery(f: ReportFilter): string {
  const p = new URLSearchParams({ from: f.from, to: f.to });
  if (f.category) p.set("category", f.category);
  if (f.department) p.set("department", f.department);
  return p.toString();
}

/** "N/A" when nothing is in scope; never 0 %. */
export function pctOf(num: number, den: number): string {
  return den ? `${Math.round((num / den) * 100)}%` : "N/A";
}

export const round2 = (n: number) => Math.round(Number(n) * 100) / 100;

/** Rows for CSV / Excel (no case names, no strategy: indicators only). */
export function kpiRows(k: Kpis): (string | number)[][] {
  const c = k.base_currency;
  const variance = round2(k.fees.actual + k.fees.committed - k.fees.budget);
  return [
    ["Active matters", k.active_matters, "Distinct open matters as of the report date; closed excluded"],
    ["High-risk cases", k.high_risk, "Active matters rated high or critical"],
    ["Upcoming deadlines (verified)", k.upcoming_deadlines, "Verified dates due in the period; cancelled excluded"],
    ["Upcoming deadlines not yet verified", k.upcoming_unverified, "Shown apart: not counted above"],
    ["Overdue deadlines", k.overdue_deadlines, "Required dates past due, not completed or cancelled with approval"],
    [`Exposure — base case (${c})`, round2(k.exposure.base_total), `Latest approved Legal assessment of ${k.exposure.matters} matter(s)${k.exposure.unconverted ? `; ${k.exposure.unconverted} without exchange rate excluded` : ""}`],
    [`Exposure — high case (${c})`, round2(k.exposure.high_total), "Same matters, high estimate"],
    [`Provisions (${c})`, round2(k.provision.total), `Latest Finance-approved provision of ${k.provision.matters} matter(s); ${k.provision.disclosed} disclosed as contingent liability${k.provision.unconverted ? `; ${k.provision.unconverted} without exchange rate excluded` : ""}`],
    [`Fee budget (${c})`, round2(k.fees.budget), `${k.fees.engagements} engagement(s) with an approved budget`],
    [`Fees actual + committed (${c})`, round2(k.fees.actual + k.fees.committed), `Actual ${round2(k.fees.actual)} + committed ${round2(k.fees.committed)}`],
    [`Fee variance (${c})`, variance, `Actual + commitments − approved budget; ${k.fees.over_budget} engagement(s) over budget${k.fees.unconverted ? `; ${k.fees.unconverted} foreign item(s) excluded` : ""}`],
    ["Timely reviews", pctOf(k.timely_reviews.num, k.timely_reviews.den), `${k.timely_reviews.num} of ${k.timely_reviews.den} active matters reviewed within ${k.review_months} months`],
    ["Open obligations", k.open_obligations, "Payments / enforcement steps not yet reconciled"],
    ["Matters opened in period", k.opened_in_period, ""],
    ["Matters closed in period", k.closed_in_period, ""],
  ];
}
