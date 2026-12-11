import { describe, expect, it } from "vitest";
import { checkLcRows, closureBlockers, directiveProgress, lcResult, parseCsv, progressOf } from "@/lib/compliance/governance";

const today = "2026-12-11";

describe("directive completion", () => {
  it("excludes not-applicable assignments and counts only verified ones", () => {
    const rows = [
      { department: "Ops", status: "verified", due_date: null },
      { department: "Ops", status: "in_progress", due_date: "2026-12-01" },
      { department: "Finance", status: "not_applicable", due_date: null },
      { department: "Finance", status: "submitted", due_date: "2026-12-01" },
    ];
    const p = directiveProgress(rows, today);
    expect(p.overall).toMatchObject({ applicable: 3, verified: 1, open: 2, overdue: 1, notApplicable: 1 });
    expect(p.overall.rate).toBeCloseTo(1 / 3);
    expect(p.byDepartment.map((d) => [d.department, d.progress.rate])).toEqual([["Finance", 0], ["Ops", 0.5]]);
    expect(progressOf([{ department: "x", status: "not_applicable", due_date: null }], today).rate).toBeNull();
  });
});

describe("local content", () => {
  it("compares only approved figures with the target, in the indicator's direction", () => {
    expect(lcResult("at_least", 85, { actual: 82.5, status: "approved" })).toBe("missed");
    expect(lcResult("at_least", 80, { actual: 82.5, status: "approved" })).toBe("met");
    expect(lcResult("at_most", 10, { actual: 12, status: "approved" })).toBe("missed");
    expect(lcResult("at_least", 80, { actual: 90, status: "submitted" })).toBe("pending");
    expect(lcResult("at_least", null, { actual: 90, status: "approved" })).toBe("no_target");
    expect(lcResult("at_least", 80, null)).toBe("no_data");
  });

  it("reads CSV with quotes and semicolons", () => {
    expect(parseCsv('﻿Code,Period,Actual,Source ref\r\nLC-1,2026,"1,5","HR ""Dec"""\n\n')).toEqual([{ code: "LC-1", period: "2026", actual: "1,5", source_ref: 'HR "Dec"' }]);
    expect(parseCsv("code;period;actual\nA1;Q1;3")).toEqual([{ code: "A1", period: "Q1", actual: "3" }]);
  });

  it("checks import lines: validated code, period, numbers, duplicates; derives the ratio", () => {
    const res = checkLcRows(
      [
        { code: "LC-1", period: "2026", numerator: "412", denominator: "500" },
        { code: "LC-1", period: "2026", actual: "80" },
        { code: "LC-9", period: "2026", actual: "1" },
        { code: "LC-1", period: "2027", actual: "abc" },
        { code: "LC-1", period: "2028", numerator: "1", denominator: "0" },
      ],
      new Set(["LC-1"]),
    );
    expect(res[0].row).toMatchObject({ code: "LC-1", period: "2026", actual: 82.4 });
    expect(res.slice(1).map((r) => r.error)).toEqual([
      "Duplicate LC-1 2026 in the file.",
      "Unknown or not validated indicator LC-9.",
      "Actual is not a number.",
      "The denominator must be positive.",
    ]);
    expect(res.map((r) => r.line)).toEqual([2, 3, 4, 5, 6]);
  });
});

describe("regulatory change closure", () => {
  it("lists what blocks closure while implementing", () => {
    expect(closureBlockers({ status: "implementing" }, [{ review: "pending" }, { review: "updated" }], [{ status: "done" }, { status: "verified" }, { status: "cancelled" }])).toEqual(["1 affected obligation to review", "1 action not yet verified"]);
    expect(closureBlockers({ status: "implementing" }, [{ review: "no_change" }], [])).toEqual([]);
    expect(closureBlockers({ status: "assessing" }, [{ review: "pending" }], [])).toEqual([]);
  });
});
