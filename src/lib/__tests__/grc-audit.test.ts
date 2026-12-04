import { describe, expect, it } from "vitest";
import { engagementEditable, engagementSteps, missingFindingFields, priorityBand, universeDue, type EngagementContext } from "@/lib/grc/audit";

const base: EngagementContext = {
  status: "review",
  actorId: "reviewer",
  leadId: "lead",
  can: { edit: true, approve: true },
  papersOpen: 0,
  notesOpen: 0,
  findingsDraft: 0,
  findingsAwaitingResponse: 0,
  findingsOpen: 0,
  hasFinalReport: false,
};
const first = (c: EngagementContext) => engagementSteps(c)[0];

describe("engagement lifecycle", () => {
  it("completes review only by someone other than the lead, with papers signed off and notes resolved", () => {
    expect(first(base).allowed).toBe(true);
    expect(first({ ...base, actorId: "lead" }).reason).toMatch(/lead auditor/);
    expect(first({ ...base, papersOpen: 2 }).reason).toMatch(/2 working paper/);
    expect(first({ ...base, notesOpen: 1 }).reason).toMatch(/review note/);
  });

  it("sends findings to management only once all are released, and issues only after responses", () => {
    expect(first({ ...base, status: "draft_report", findingsDraft: 1 }).allowed).toBe(false);
    expect(first({ ...base, status: "draft_report" }).allowed).toBe(true);
    expect(first({ ...base, status: "mgmt_response", findingsAwaitingResponse: 2 }).reason).toMatch(/await management/);
  });

  it("closes only with every finding closed, and cancels only before the final report", () => {
    expect(first({ ...base, status: "follow_up", findingsOpen: 1 }).allowed).toBe(false);
    expect(first({ ...base, status: "follow_up" }).allowed).toBe(true);
    expect(engagementSteps({ ...base, status: "fieldwork" }).some((s) => s.to === "cancelled")).toBe(true);
    expect(engagementSteps({ ...base, status: "final_issued" }).some((s) => s.to === "cancelled")).toBe(false);
    expect(engagementEditable("draft_report")).toBe(true);
    expect(engagementEditable("final_issued")).toBe(false);
  });
});

describe("findings and the audit universe", () => {
  it("lists what a finding still needs before release (AUD-04)", () => {
    expect(missingFindingFields({ criteria: "x", condition: "y", cause: "", effect: "z", rating: "high", recommendation: "r", evidence_note: null })).toEqual(["cause", "evidence_note"]);
  });

  it("flags an audit as due from the last audit and frequency", () => {
    expect(universeDue({ last_audit_date: null, frequency_months: 24 }, "2027-12-31")).toBe(true);
    expect(universeDue({ last_audit_date: "2025-06-30", frequency_months: 24 }, "2027-12-31")).toBe(true);
    expect(universeDue({ last_audit_date: "2026-06-30", frequency_months: 24 }, "2027-12-31")).toBe(false);
    expect([8, 9, 13, 17].map(priorityBand)).toEqual(["low", "moderate", "high", "critical"]);
  });
});
