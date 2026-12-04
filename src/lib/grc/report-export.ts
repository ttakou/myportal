import { KPI_DEFINITION, pct, type Figures, type Ratio } from "./kpis";
import type { CellValue, Sheet } from "@/lib/xlsx";

/**
 * Turns a set of figures (live or a snapshot) into export tables. Pure.
 * Every export carries the confidentiality mark, the time it was produced,
 * the filters and whether the figures are live, draft or approved (REP-02/03).
 */

export const CONFIDENTIAL = "CONFIDENTIAL — MyGRC — internal use only";

const ratioRow = (name: string, key: string, r: Ratio | null, extra = ""): CellValue[] =>
  r ? [name, pct(r), r.num, r.den, extra, KPI_DEFINITION[key]] : [name, "Not available", null, null, "Outside your access", KPI_DEFINITION[key]];

export function kpiRows(f: Figures): CellValue[][] {
  return [
    ["Above appetite", f.above_appetite.count, null, null, `${f.above_appetite.exceptions} accepted exception(s)`, KPI_DEFINITION.above_appetite],
    ["Risks on the heatmap", f.risks_counted, null, null, `${f.pending_drafts} assessment(s) awaiting approval, not counted`, KPI_DEFINITION.heatmap],
    ratioRow("Risk review compliance", "review_compliance", f.review_compliance),
    ratioRow("Audit plan completion", "audit_plan_completion", f.audit_plan_completion),
    f.overdue_actions
      ? ["Overdue actions", f.overdue_actions.count, null, null, "", KPI_DEFINITION.overdue_actions]
      : ["Overdue actions", "Not available", null, null, "Outside your access", KPI_DEFINITION.overdue_actions],
    ratioRow("On-time closure", "on_time_closure", f.on_time_closure),
    ratioRow("Control effectiveness", "control_effectiveness", f.control_effectiveness, f.control_effectiveness ? `${f.control_effectiveness.not_tested} control(s) not tested in the period` : ""),
    ratioRow("Repeat findings", "repeat_findings", f.repeat_findings),
    ["Compliance timeliness", "N/A", null, null, "Compliance module not live yet", KPI_DEFINITION.compliance_timeliness],
  ];
}

export const KPI_HEADER = ["Indicator", "Value", "Numerator", "Denominator", "Note", "Definition"];

export function exportSheets(f: Figures, meta: { title: string; state: string; filters: string; at: string }): Sheet[] {
  const head: CellValue[][] = [
    [CONFIDENTIAL],
    [meta.title],
    [`Figures: ${meta.state}`],
    [`Period ${f.period.from} to ${f.period.to}; as of ${f.as_of}`],
    [`Filters: ${meta.filters}`],
    [`Exported ${meta.at} (UTC)`],
    [],
    KPI_HEADER,
  ];
  return [
    { name: "Summary", rows: [...head, ...kpiRows(f)] },
    {
      name: "Heatmap",
      rows: [["Residual likelihood", "Residual impact", "Score", "Risks"], ...[...f.heatmap].sort((a, b) => b.l * b.i - a.l * a.i).map((c) => [c.l, c.i, c.l * c.i, c.count])],
    },
    {
      name: "Above appetite",
      rows: [["Risk", "Title", "Department", "Residual score", "Appetite", "Accepted exception"], ...f.above_appetite.items.map((x) => [x.ref, x.title, x.department, x.score, x.tolerance, x.accepted ? "Yes" : "No"])],
    },
    {
      name: "Overdue actions",
      rows: [
        ["Action", "Title", "Department", "Owner", "Original due", "Current approved due", "Days late"],
        ...(f.overdue_actions?.items ?? []).map((x) => [x.ref, x.title, x.department, x.owner, x.original_due, x.current_due, x.days_late]),
      ],
    },
    {
      name: "Actions by department",
      rows: [
        ["Department", "Open", "In progress", "Awaiting verification", "Overdue", "Closed in period"],
        ...(f.actions_by_department ?? []).map((d) => [d.department, d.open, d.in_progress, d.submitted, d.overdue, d.closed_in_period]),
      ],
    },
  ];
}

/** One flat table for CSV: the sections one after the other. */
export function csvRows(sheets: Sheet[]): { header: string[]; rows: CellValue[][] } {
  const [summary, ...rest] = sheets;
  const kpiStart = summary.rows.findIndex((r) => r[0] === KPI_HEADER[0]);
  const rows: CellValue[][] = [...summary.rows.slice(kpiStart + 1)];
  for (const s of rest) rows.push([], [`— ${s.name} —`], ...s.rows);
  return { header: KPI_HEADER, rows };
}
