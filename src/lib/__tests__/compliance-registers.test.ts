import { describe, expect, it } from "vitest";
import { DOMAINS, freshnessDays, isDomain, itemFlag, KIND_LABEL, standingByCounterparty, standingOf } from "@/lib/compliance/registers";

const today = "2026-12-11";
const item = (o: Partial<Parameters<typeof standingOf>[0][number]> = {}) => ({ status: "open", due_date: null, expiry_date: null, counterparty: "Vendor X", mandatory: true, review_flag: null, outcome: null, ...o });

describe("register item flag", () => {
  it("reads open items by their due date and verified ones by their validity", () => {
    expect(itemFlag({ status: "open", due_date: "2026-12-10", expiry_date: null }, today)).toBe("overdue");
    expect(itemFlag({ status: "open", due_date: "2026-12-20", expiry_date: null }, today)).toBe("due_soon");
    expect(itemFlag({ status: "open", due_date: "2027-06-01", expiry_date: null }, today)).toBe("ok");
    expect(itemFlag({ status: "submitted", due_date: "2026-12-10", expiry_date: null }, today)).toBe("awaiting");
    expect(itemFlag({ status: "verified", due_date: "2026-01-01", expiry_date: "2026-12-01" }, today)).toBe("expired");
    expect(itemFlag({ status: "verified", due_date: null, expiry_date: "2027-01-05" }, today)).toBe("expiring");
    expect(itemFlag({ status: "verified", due_date: null, expiry_date: "2027-06-05" }, today)).toBe("ok");
    expect(itemFlag({ status: "superseded", due_date: null, expiry_date: "2020-01-01" }, today)).toBe("closed");
  });
});

describe("contractor standing", () => {
  it("ranks worst first and never treats a flag as a sanction", () => {
    expect(standingOf([item({ status: "verified" })], today)).toBe("compliant");
    expect(standingOf([item({ status: "open" })], today)).toBe("incomplete");
    expect(standingOf([item({ status: "verified", outcome: "conditional" })], today)).toBe("conditional");
    expect(standingOf([item({ status: "verified", expiry_date: "2026-12-01" })], today)).toBe("review");
    expect(standingOf([item({ review_flag: "expired_evidence" }), item({ outcome: "non_compliant", status: "verified" })], today)).toBe("non_compliant");
    expect(standingOf([item({ status: "superseded", review_flag: "non_compliant" }), item({ status: "verified" })], today)).toBe("compliant");
    expect(standingOf([item({ status: "open", mandatory: false })], today)).toBe("compliant");
  });

  it("groups by counterparty, worst first", () => {
    const g = standingByCounterparty([item({ counterparty: "B", status: "verified" }), item({ counterparty: "A", review_flag: "non_compliant" }), item({ counterparty: null })], today);
    expect(g.map((x) => [x.name, x.standing])).toEqual([["A", "non_compliant"], ["B", "compliant"]]);
  });
});

describe("domains", () => {
  it("knows each domain and its item types", () => {
    expect(DOMAINS.every((d) => Object.keys(KIND_LABEL[d]).length > 0)).toBe(true);
    expect(isDomain("finance")).toBe(true);
    expect(isDomain("ethics")).toBe(false);
  });
  it("measures the age of imported status", () => {
    expect(freshnessDays(null, today)).toBeNull();
    expect(freshnessDays("2026-12-01", today)).toBe(10);
  });
});
