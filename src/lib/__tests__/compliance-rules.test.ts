import { describe, expect, it } from "vitest";
import { computeKpis, deadlineFlag } from "@/lib/compliance/rules";
import { permitFlag } from "@/lib/compliance/stage2";

describe("MyCompliance deadline flags", () => {
  const today = "2026-12-11";
  const occ = (x: Partial<{ status: string; due_date: string; original_due: string; completed_on: string | null; completed_late: boolean | null }>) => ({
    status: "scheduled",
    due_date: "2026-12-20",
    original_due: "2026-12-20",
    completed_on: null,
    completed_late: null,
    ...x,
  });

  it("flags open activities against the due date", () => {
    expect(deadlineFlag(occ({ due_date: "2027-03-01" }), today)).toBe("not_due");
    expect(deadlineFlag(occ({}), today)).toBe("due_soon");
    expect(deadlineFlag(occ({ due_date: "2026-12-01" }), today)).toBe("overdue");
    expect(deadlineFlag(occ({ status: "submitted", due_date: "2026-12-01" }), today)).toBe("overdue");
  });

  it("keeps lateness visible after completion (BR-05)", () => {
    expect(deadlineFlag(occ({ status: "verified", completed_late: false }), today)).toBe("on_time");
    expect(deadlineFlag(occ({ status: "verified", completed_late: true, due_date: "2026-11-01" }), today)).toBe("late");
    expect(deadlineFlag(occ({ status: "remediated", completed_late: true }), today)).toBe("late");
    expect(deadlineFlag(occ({ status: "cancelled", due_date: "2026-11-01" }), today)).toBe("cancelled");
  });
});

describe("MyCompliance indicators", () => {
  it("computes on-time, verified, ownership, critical overdue and evidence completeness", () => {
    const k = computeKpis(
      {
        occurrences: [
          { status: "verified", original_due: "2026-11-30", due_date: "2026-11-30", completed_on: "2026-11-28", completed_late: false, severity: "medium" },
          { status: "verified", original_due: "2026-10-31", due_date: "2026-10-31", completed_on: "2026-11-05", completed_late: true, severity: "medium", hasEvidence: false },
          { status: "scheduled", original_due: "2026-12-01", due_date: "2026-12-01", completed_on: null, completed_late: null, severity: "critical" },
          { status: "submitted", original_due: "2026-12-05", due_date: "2026-12-05", completed_on: null, completed_late: null, severity: "high" },
          { status: "cancelled", original_due: "2026-12-02", due_date: "2026-12-02", completed_on: null, completed_late: null, severity: "critical" },
          { status: "scheduled", original_due: "2027-01-31", due_date: "2027-01-31", completed_on: null, completed_late: null, severity: "critical" },
        ],
        obligations: [{ status: "active", owner_id: "a" }, { status: "active", owner_id: null }, { status: "draft", owner_id: null }],
      },
      "2026-12-11",
    );
    expect(k.due).toBe(4);
    expect(k.onTime).toBe(0.25);
    expect(k.verified).toBe(0.5);
    expect(k.ownership).toBe(0.5);
    expect(k.criticalOverdue).toBe(1);
    expect(k.overdue).toBe(2);
    expect(k.completedLate).toBe(1);
    expect(k.evidenceCompleteness).toBe(0.5);
  });

  it("reports no ratio when there is no denominator", () => {
    const k = computeKpis({ occurrences: [], obligations: [] }, "2026-12-11");
    expect(k.onTime).toBeNull();
    expect(k.ownership).toBeNull();
  });
});


describe("MyCompliance permit status", () => {
  const today = "2026-12-11";
  it("flags expiry, renewal threshold and history", () => {
    expect(permitFlag({ status: "active", expiry_date: "2026-12-01", renewal_due: "2026-09-02" }, today)).toBe("expired");
    expect(permitFlag({ status: "renewal_in_progress", expiry_date: "2027-02-01", renewal_due: "2026-11-03" }, today)).toBe("renewal_due");
    expect(permitFlag({ status: "active", expiry_date: "2027-02-01", renewal_due: "2027-01-31" }, today)).toBe("expiring");
    expect(permitFlag({ status: "active", expiry_date: "2028-01-01", renewal_due: "2027-10-03" }, today)).toBe("valid");
    expect(permitFlag({ status: "active", expiry_date: null, renewal_due: null }, today)).toBe("no_expiry");
    expect(permitFlag({ status: "superseded", expiry_date: "2026-01-01", renewal_due: null }, today)).toBe("history");
  });
});
