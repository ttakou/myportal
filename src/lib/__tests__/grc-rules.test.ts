import { describe, expect, it } from "vitest";
import { aboveAppetite, heatmap, overallImpact, rating, ratingText, score } from "@/lib/grc/scoring";
import { nextStatus, riskActions, type WorkflowContext } from "@/lib/grc/workflow";

describe("risk scoring (matrix v1)", () => {
  it("scores likelihood × impact into the four bands (UAT-01: 4 × 5 = 20, Critical)", () => {
    expect(score(4, 5)).toBe(20);
    expect(ratingText(20)).toBe("Critical · 20");
    expect([1, 4, 5, 11, 12, 19, 20, 25].map(rating)).toEqual(["low", "low", "moderate", "moderate", "high", "high", "critical", "critical"]);
    expect(() => score(0, 3)).toThrow();
    expect(ratingText(null)).toBe("Not assessed");
  });

  it("takes the highest applicable dimension as the impact", () => {
    expect(overallImpact({ financial: 4, safety: null, legal: 3 })).toBe(4);
    expect(overallImpact({})).toBeNull();
  });

  it("flags risks at or above appetite and counts the heatmap", () => {
    expect(aboveAppetite(12, 12)).toBe(true);
    expect(aboveAppetite(11, 12)).toBe(false);
    expect(aboveAppetite(null, 12)).toBe(false);
    const cells = heatmap([{ likelihood: 4, impact: 5 }, { likelihood: 4, impact: 5 }, { likelihood: 1, impact: 1 }]);
    expect(cells).toHaveLength(25);
    expect(cells[0]).toMatchObject({ likelihood: 5, impact: 1 });
    expect(cells.find((c) => c.likelihood === 4 && c.impact === 5)?.count).toBe(2);
  });
});

const base: WorkflowContext = {
  status: "draft",
  actorId: "me",
  submittedBy: null,
  approvedBy: null,
  draftAssessedBy: "me",
  hasDraftAssessment: true,
  treatment: "reduce",
  treatmentDue: "2027-03-31",
  residualScore: 8,
  appetite: 12,
  can: { edit: true, approve: true, review: true, accept: false },
};
const find = (c: WorkflowContext, a: string) => riskActions(c).find((x) => x.action === a);

describe("risk workflow", () => {
  it("submits only with an assessment and a treatment with a due date", () => {
    expect(find(base, "submit")?.allowed).toBe(true);
    expect(find({ ...base, hasDraftAssessment: false }, "submit")?.allowed).toBe(false);
    expect(find({ ...base, treatment: null }, "submit")?.reason).toMatch(/treatment/);
    expect(find({ ...base, treatmentDue: null }, "submit")?.reason).toMatch(/due date/);
    expect(find({ ...base, treatment: "avoid", treatmentDue: null }, "submit")?.allowed).toBe(true);
  });

  it("never lets the submitter or the assessor approve (segregation of duties)", () => {
    const submitted = { ...base, status: "submitted" as const, submittedBy: "me", draftAssessedBy: "other" };
    expect(find(submitted, "approve")?.allowed).toBe(false);
    expect(find({ ...submitted, submittedBy: "other", draftAssessedBy: "me" }, "approve")?.allowed).toBe(false);
    expect(find({ ...submitted, submittedBy: "other", draftAssessedBy: "other" }, "approve")?.allowed).toBe(true);
  });

  it("routes acceptance above appetite to delegated authority (UAT-02)", () => {
    const c = { ...base, status: "submitted" as const, submittedBy: "x", draftAssessedBy: "y", treatment: "accept" as const, residualScore: 16 };
    expect(find(c, "approve")?.reason).toMatch(/above appetite/);
    expect(find({ ...c, can: { ...c.can, accept: true } }, "approve")?.allowed).toBe(true);
    expect(find({ ...c, residualScore: 8 }, "approve")?.allowed).toBe(true);
  });

  it("has the risk coordinator activate, and returns to drafting or reassessment", () => {
    const approved = { ...base, status: "approved" as const, submittedBy: "x" };
    expect(find(approved, "review")?.allowed).toBe(true);
    expect(find({ ...approved, submittedBy: "me" }, "review")?.allowed).toBe(false);
    expect(nextStatus("review", "approved", false)).toBe("active");
    expect(nextStatus("return", "submitted", false)).toBe("draft");
    expect(nextStatus("return", "submitted", true)).toBe("reassessment");
  });
});
