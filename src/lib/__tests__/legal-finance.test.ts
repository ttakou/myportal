import { describe, expect, it } from "vitest";
import { engagementExpired, feeVariance, latestApproved, money, sumBase, toBase } from "@/lib/legal/finance";

describe("MyLegal money", () => {
  it("converts only with a documented rate and reports what it could not convert", () => {
    expect(toBase(100, { currency: "XAF", fx_rate: null }, "XAF")).toBe(100);
    expect(toBase(100, { currency: "EUR", fx_rate: 655.957 }, "XAF")).toBe(65595.7);
    expect(toBase(100, { currency: "USD", fx_rate: null }, "XAF")).toBeNull();
    const s = sumBase(
      [
        { currency: "XAF", fx_rate: null, a: 1000 },
        { currency: "EUR", fx_rate: 655.957, a: 10 },
        { currency: "USD", fx_rate: null, a: 5 },
      ],
      (r) => r.a,
      "XAF",
    );
    expect(s).toEqual({ total: 7559.57, unconverted: 1 });
  });

  it("computes fee variance as actual plus commitments less budget", () => {
    const costs = [
      { kind: "fee_invoice", amount: 600, currency: "XAF", fx_rate: null, engagement_id: "e1" },
      { kind: "commitment", amount: 300, currency: "XAF", fx_rate: null, engagement_id: "e1" },
      { kind: "settlement_paid", amount: 9999, currency: "XAF", fx_rate: null, engagement_id: null },
      { kind: "fee_invoice", amount: 50, currency: "XAF", fx_rate: null, engagement_id: "e2" },
    ];
    expect(feeVariance(800, costs, "XAF", "e1")).toEqual({ actual: 600, committed: 300, variance: 100, unconverted: 0 });
    expect(feeVariance(null, costs, "XAF").variance).toBeNull();
    expect(feeVariance(1000, costs, "XAF").actual).toBe(650);
  });

  it("picks the latest approved figure and flags expired engagements", () => {
    const rows = [
      { id: "a", status: "approved", approved_at: "2026-10-02T00:00:00Z", d: "2026-10-01" },
      { id: "b", status: "approved", approved_at: "2026-11-02T00:00:00Z", d: "2026-11-01" },
      { id: "c", status: "draft", approved_at: null, d: "2026-12-01" },
    ];
    expect(latestApproved(rows, (r) => r.d)?.id).toBe("b");
    expect(engagementExpired({ end_date: "2026-11-30", status: "active" }, "2026-12-04")).toBe(true);
    expect(engagementExpired({ end_date: null, status: "active" }, "2026-12-04")).toBe(false);
    expect(money(1234567.5, "XAF")).toBe("1,234,567.5 XAF");
  });
});
