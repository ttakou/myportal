import { describe, expect, it } from "vitest";
import { atRisk, csvCell, csvDocument, describeReportFilter, filterQuery, parseReportFilter, pct, ratio, summariseByYear } from "@/lib/compliance/psc";

const today = "2026-12-11";
const c = (o: Partial<Parameters<typeof summariseByYear>[0][number]>) => ({ status: "planned", due_date: null, contract_year: 1, category: "work_program", currency: null, committed_value: null, actual_value: null, ...o });

describe("PSC commitments", () => {
  it("flags open, unsubmitted commitments past due as at risk", () => {
    expect(atRisk({ status: "in_progress", due_date: "2026-12-01" }, today)).toBe(true);
    expect(atRisk({ status: "pending_verification", due_date: "2026-12-01" }, today)).toBe(false);
    expect(atRisk({ status: "achieved", due_date: "2026-12-01" }, today)).toBe(false);
    expect(atRisk({ status: "planned", due_date: null }, today)).toBe(false);
    expect(atRisk({ status: "planned", due_date: today }, today)).toBe(false);
  });

  it("summarises by contract year, counting delivered value only once verified and never across currencies", () => {
    const s = summariseByYear(
      [
        c({ contract_year: 2, status: "achieved", currency: "USD", committed_value: 100, actual_value: 120 }),
        c({ contract_year: 2, status: "pending_verification", currency: "USD", committed_value: 50, actual_value: 50 }),
        c({ contract_year: 2, status: "in_progress", due_date: "2026-01-01", currency: "XAF", committed_value: 1000 }),
        c({ contract_year: 1, status: "not_achieved" }),
      ],
      today,
    );
    expect(s.map((y) => y.year)).toEqual([1, 2]);
    expect(s[0]).toMatchObject({ total: 1, notAchieved: 1, open: 0, achieved: 0 });
    expect(s[1]).toMatchObject({ total: 3, achieved: 1, open: 2, atRisk: 1 });
    expect(s[1].money).toEqual([
      { currency: "USD", committed: 150, actual: 120 },
      { currency: "XAF", committed: 1000, actual: 0 },
    ]);
  });
});

describe("report indicators", () => {
  it("never shows a rate when nothing was due", () => {
    expect(ratio(0, 0)).toBeNull();
    expect(pct(ratio(0, 0))).toBe("—");
    expect(pct(ratio(19, 20))).toBe("95%");
  });

  it("parses filters safely with a year-to-date default", () => {
    expect(parseReportFilter({}, today)).toMatchObject({ from: "2026-01-01", to: today, department: null, severity: null });
    const f = parseReportFilter({ from: "2026-06-30", to: "2026-01-01", department: " Operations ", severity: "bogus", category: "" }, today);
    expect(f).toMatchObject({ from: "2026-01-01", to: "2026-06-30", department: "Operations", severity: null, category: null });
    expect(parseReportFilter({ from: "2026-13-99'; drop", severity: "critical" }, today)).toMatchObject({ from: "2026-01-01", severity: "critical" });
    expect(describeReportFilter(f)).toBe("2026-01-01 to 2026-06-30 · department Operations");
    expect(filterQuery(f)).toBe("from=2026-01-01&to=2026-06-30&department=Operations");
  });
});

describe("controlled CSV", () => {
  it("quotes every cell and neutralises formulas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("-5")).toBe(`"'-5"`);
    expect(csvCell(-5)).toBe(`"'-5"`);
    expect(csvCell(null)).toBe('""');
    expect(csvCell("a,b")).toBe('"a,b"');
  });

  it("puts the classification, exporter and filters above the rows", () => {
    const doc = csvDocument("PSC commitments", "Alex", "2026-01-01 to 2026-12-11", ["Ref"], [["PSC-0001"]]);
    const lines = doc.replace("﻿", "").split("\r\n");
    expect(lines[0]).toBe('"CONFIDENTIAL — MyCompliance — internal use only"');
    expect(lines[2]).toMatch(/by Alex"$/);
    expect(lines[3]).toBe('"Filters: 2026-01-01 to 2026-12-11"');
    expect(lines.slice(-2)).toEqual(['"Ref"', '"PSC-0001"']);
  });
});
