import { describe, expect, it } from "vitest";
import { kpiRows, parseReportFilter, pctOf, type Kpis } from "@/lib/legal/reports";

const k: Kpis = {
  as_of: "2026-12-04T10:00:00Z", scope: "all", base_currency: "XAF", review_months: 3, data_freshness: null,
  active_matters: 2, high_risk: 1, upcoming_deadlines: 3, upcoming_unverified: 1, overdue_deadlines: 0,
  exposure: { matters: 2, base_total: 6659.57, high_total: 13319.14, unconverted: 0 },
  provision: { matters: 0, total: 0, disclosed: 0, unconverted: 0 },
  fees: { engagements: 1, budget: 800, actual: 600, committed: 300, over_budget: 1, unconverted: 0 },
  timely_reviews: { num: 0, den: 0 }, open_obligations: 0, by_stage: {}, by_risk: {}, by_category: [], by_type: {}, opened_in_period: 2, closed_in_period: 0,
};

describe("MyLegal indicators", () => {
  it("reads filters with a 90-day forward default", () => {
    expect(parseReportFilter({}, "2026-12-04")).toEqual({ from: "2026-12-04", to: "2027-03-04", category: undefined, department: undefined });
    expect(parseReportFilter({ from: "2026-12-31", to: "2026-12-01", category: "Tax" }, "2026-12-04")).toMatchObject({ from: "2026-12-01", to: "2026-12-31", category: "Tax" });
  });
  it("shows N/A for an empty denominator and computes fee variance", () => {
    expect(pctOf(0, 0)).toBe("N/A");
    expect(pctOf(1, 3)).toBe("33%");
    const rows = kpiRows(k);
    expect(rows.find((r) => r[0] === "Fee variance (XAF)")?.[1]).toBe(100);
    expect(rows.find((r) => r[0] === "Timely reviews")?.[1]).toBe("N/A");
  });
});
