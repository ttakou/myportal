import { describe, expect, it } from "vitest";
import { computeFigures, describeFilter, parseFilter, pct, quarterOf, type KpiInput, type KRisk } from "@/lib/grc/kpis";

const risk = (o: Partial<KRisk>): KRisk => ({
  id: o.ref ?? "r",
  ref: "R-001",
  title: "t",
  department: "Finance",
  category: "financial",
  status: "active",
  treatment: "reduce",
  next_review: null,
  residual: { l: 3, i: 4, score: 12 },
  pendingDraft: false,
  ...o,
});

const empty: KpiInput = { today: "2026-12-04", appetite: 12, categoryAppetite: {}, risks: [], reviews: [], engagements: [], actions: [], controls: [], findings: [] };
const Q4 = { from: "2026-10-01", to: "2026-12-31" };

describe("MyGRC KPIs", () => {
  it("shows N/A for a zero denominator, never 0 %", () => {
    expect(pct({ num: 0, den: 0 })).toBe("N/A");
    expect(pct(null)).toBe("N/A");
    expect(pct({ num: 0, den: 4 })).toBe("0%");
    expect(pct({ num: 2, den: 3 })).toBe("67%");
    const f = computeFigures(empty, Q4);
    expect(pct(f.review_compliance)).toBe("N/A");
    expect(pct(f.on_time_closure)).toBe("N/A");
  });

  it("counts only approved assessments in the heatmap, drafts separately", () => {
    const f = computeFigures(
      { ...empty, risks: [risk({ ref: "R-1" }), risk({ ref: "R-2", residual: null, pendingDraft: true }), risk({ ref: "R-3", status: "draft", pendingDraft: true })] },
      Q4,
    );
    expect(f.risks_counted).toBe(1);
    expect(f.heatmap).toEqual([{ l: 3, i: 4, count: 1 }]);
    expect(f.pending_drafts).toBe(1);
  });

  it("uses each category's appetite and lists accepted risks as exceptions", () => {
    const f = computeFigures(
      {
        ...empty,
        categoryAppetite: { hse: 8 },
        risks: [
          risk({ ref: "R-1", category: "hse", residual: { l: 3, i: 3, score: 9 } }),
          risk({ ref: "R-2", residual: { l: 3, i: 3, score: 9 } }),
          risk({ ref: "R-3", residual: { l: 4, i: 4, score: 16 }, treatment: "accept" }),
        ],
      },
      Q4,
    );
    expect(f.above_appetite.count).toBe(1);
    expect(f.above_appetite.exceptions).toBe(1);
    expect(f.above_appetite.items.map((x) => [x.ref, x.tolerance])).toEqual([["R-3", 12], ["R-1", 8]]);
  });

  it("measures review compliance against due dates, counting missed reviews", () => {
    const f = computeFigures(
      {
        ...empty,
        reviews: [
          { department: "Finance", category: "financial", due_date: "2026-10-15", completed_at: "2026-10-10T09:00:00Z" },
          { department: "Finance", category: "financial", due_date: "2026-11-01", completed_at: "2026-11-20T09:00:00Z" },
        ],
        risks: [risk({ ref: "R-9", next_review: "2026-11-15" }), risk({ ref: "R-10", next_review: "2026-12-20" })],
      },
      Q4,
    );
    // 1 on time, 1 late, 1 missed (R-9); R-10 is not due yet.
    expect(f.review_compliance).toEqual({ num: 1, den: 3 });
  });

  it("reports overdue actions against the current due date and keeps the original", () => {
    const a = { title: "x", department: "Finance", owner: "O", closed_at: null };
    const f = computeFigures(
      {
        ...empty,
        actions: [
          { ...a, id: "1", ref: "A-1", status: "open", original_due: "2026-11-01", current_due: "2026-11-30" },
          { ...a, id: "2", ref: "A-2", status: "in_progress", original_due: "2026-10-01", current_due: "2026-12-10" },
          { ...a, id: "3", ref: "A-3", status: "closed", original_due: "2026-10-01", current_due: "2026-10-31", closed_at: "2026-10-30T10:00:00Z" },
          { ...a, id: "4", ref: "A-4", status: "closed", original_due: "2026-10-01", current_due: "2026-10-31", closed_at: "2026-11-02T10:00:00Z" },
        ],
      },
      Q4,
    );
    expect(f.overdue_actions?.count).toBe(1);
    expect(f.overdue_actions?.items[0]).toMatchObject({ ref: "A-1", original_due: "2026-11-01", current_due: "2026-11-30", days_late: 4 });
    expect(f.on_time_closure).toEqual({ num: 1, den: 2 });
    expect(f.actions_by_department).toEqual([{ department: "Finance", open: 1, in_progress: 1, submitted: 0, overdue: 1, closed_in_period: 2 }]);
  });

  it("rates control effectiveness on the latest signed-off test, with untested controls apart", () => {
    const t = (date: string, op: "effective" | "ineffective", status = "final") => ({ status, test_date: date, design_result: "effective" as const, operating_result: op });
    const f = computeFigures(
      {
        ...empty,
        controls: [
          { department: "Finance", status: "active", tests: [t("2026-10-05", "ineffective"), t("2026-11-05", "effective")] },
          { department: "Finance", status: "active", tests: [t("2026-11-05", "ineffective")] },
          { department: "Finance", status: "active", tests: [t("2026-11-05", "effective", "draft")] },
          { department: "Finance", status: "retired", tests: [] },
        ],
      },
      Q4,
    );
    expect(f.control_effectiveness).toEqual({ num: 1, den: 2, not_tested: 1 });
  });

  it("measures audit plan completion and repeat findings within the period", () => {
    const f = computeFigures(
      {
        ...empty,
        engagements: [
          { department: "HR", status: "final_issued", planned_end: "2026-11-30", planApproved: true, finalIssued: true },
          { department: "HR", status: "fieldwork", planned_end: "2026-12-15", planApproved: true, finalIssued: false },
          { department: "HR", status: "planned", planned_end: "2026-12-15", planApproved: false, finalIssued: false },
          { department: "HR", status: "cancelled", planned_end: "2026-12-15", planApproved: true, finalIssued: false },
        ],
        findings: [
          { department: "HR", rating: "high", status: "released", released_at: "2026-11-01T00:00:00Z", repeat_of: "x" },
          { department: "HR", rating: "low", status: "closed", released_at: "2026-11-02T00:00:00Z", repeat_of: null },
          { department: "HR", rating: "high", status: "draft", released_at: null, repeat_of: "y" },
        ],
      },
      Q4,
    );
    expect(f.audit_plan_completion).toEqual({ num: 1, den: 2 });
    expect(f.repeat_findings).toEqual({ num: 1, den: 2 });
  });

  it("says 'not available' for areas outside the user's access, not zero", () => {
    const f = computeFigures({ ...empty, engagements: null, actions: null, controls: null, findings: null }, Q4);
    expect(f.audit_plan_completion).toBeNull();
    expect(f.overdue_actions).toBeNull();
    expect(f.control_effectiveness).toBeNull();
    expect(f.repeat_findings).toBeNull();
    expect(f.compliance_timeliness).toBeNull();
  });

  it("filters by department, category and severity", () => {
    const input = { ...empty, risks: [risk({ ref: "R-1" }), risk({ ref: "R-2", department: "HR" }), risk({ ref: "R-3", category: "hse", residual: { l: 5, i: 5, score: 25 } })] };
    expect(computeFigures(input, { ...Q4, dept: "HR" }).risks_counted).toBe(1);
    expect(computeFigures(input, { ...Q4, category: "hse" }).risks_counted).toBe(1);
    expect(computeFigures(input, { ...Q4, severity: "critical" }).risks_counted).toBe(1);
    expect(computeFigures(input, { ...Q4, status: "draft" }).risks_counted).toBe(0);
  });

  it("defaults to the current quarter and rejects malformed filters", () => {
    expect(quarterOf("2026-12-04")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(quarterOf("2027-02-10")).toEqual({ from: "2027-01-01", to: "2027-03-31" });
    const f = parseFilter({ from: "bad", to: "2026-11-30", severity: "extreme", dept: "HR" }, "2026-12-04");
    expect(f).toEqual({ from: "2026-10-01", to: "2026-11-30", dept: "HR", category: undefined, severity: undefined, status: undefined });
    expect(describeFilter(f)).toContain("department HR");
  });
});
