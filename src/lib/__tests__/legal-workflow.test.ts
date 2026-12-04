import { describe, expect, it } from "vitest";
import { closureCheck, filterMatters, possibleDuplicates, reviewDue, type MatterLike } from "@/lib/legal/workflow";

const m = (o: Partial<MatterLike & { id: string }>): MatterLike & { id: string } => ({
  id: o.ref ?? "x",
  ref: "LEG-2026-001",
  title: "Contractor claim",
  matter_type: "litigation",
  category: "Commercial / contract",
  stage: "proceedings",
  risk_rating: "high",
  officer_id: "me",
  officer_name: "Me",
  court: "TPI Douala",
  external_ref: "RG 123/2026",
  confidentiality: "confidential",
  department: "SCM",
  parties: ["Acme SARL"],
  ...o,
});

describe("MyLegal closure checklist (CAS-03)", () => {
  it("blocks closure while tasks, proceedings or confirmations are open", () => {
    const r = closureCheck({ checklist: { obligations: true, appeal: false }, openTasks: 2, pendingProceedings: 1 });
    expect(r.complete).toBe(false);
    expect(r.blockers[0]).toBe("2 open tasks");
    expect(r.blockers[1]).toBe("1 proceeding still pending");
    expect(r.blockers.length).toBe(5);
  });
  it("allows closure when everything is confirmed", () => {
    expect(closureCheck({ checklist: { obligations: true, appeal: true, finance: true, retention: true }, openTasks: 0, pendingProceedings: 0 }).complete).toBe(true);
  });
});

describe("MyLegal register", () => {
  const list = [m({ ref: "A" }), m({ ref: "B", stage: "closed" }), m({ ref: "C", officer_id: "other", category: "Tax", parties: ["Ministry"] })];
  it("shows open matters by default and filters by view, category and search", () => {
    expect(filterMatters(list, {}, "me").map((x) => x.ref)).toEqual(["A", "C"]);
    expect(filterMatters(list, { status: "all" }, "me")).toHaveLength(3);
    expect(filterMatters(list, { view: "mine" }, "me").map((x) => x.ref)).toEqual(["A"]);
    expect(filterMatters(list, { q: "ministry" }, "me").map((x) => x.ref)).toEqual(["C"]);
    expect(filterMatters(list, { category: "Tax" }, "me").map((x) => x.ref)).toEqual(["C"]);
  });
  it("warns of a possible duplicate by court reference or same counterparty (LIT-01)", () => {
    expect(possibleDuplicates(list, { externalRef: " rg 123/2026 " }).map((x) => x.ref)).toEqual(["A", "B", "C"]);
    expect(possibleDuplicates(list, { party: "acme sarl", category: "Commercial / contract" }).map((x) => x.ref)).toEqual(["A"]);
    expect(possibleDuplicates(list, { party: "Nobody" })).toEqual([]);
  });
  it("flags an overdue review", () => {
    expect(reviewDue(null, "2026-08-01", 3, "2026-12-04")).toBe(true);
    expect(reviewDue("2026-10-01", "2026-01-01", 3, "2026-12-04")).toBe(false);
  });
});
