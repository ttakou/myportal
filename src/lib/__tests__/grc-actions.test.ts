import { describe, expect, it } from "vitest";
import { actionSteps, daysLate, isOverdue, nextActionStatus, type ActionContext } from "@/lib/grc/actions";

const base: ActionContext = { status: "submitted", actorId: "ver", ownerId: "own", verifierId: "ver", canEdit: false };
const find = (c: ActionContext, s: string) => actionSteps(c).find((x) => x.step === s);

describe("corrective actions", () => {
  it("lets only the verifier close or return a submission, never the owner (ACT-05)", () => {
    expect(find(base, "verify")?.allowed).toBe(true);
    expect(find({ ...base, actorId: "own" }, "verify")?.allowed).toBe(false);
    expect(find({ ...base, actorId: "someone" }, "verify")?.allowed).toBe(false);
    expect(find(base, "return")?.needsNote).toBe(true);
  });

  it("has the owner start and submit, with evidence", () => {
    const own = { ...base, actorId: "own" };
    expect(find({ ...own, status: "open" }, "start")?.allowed).toBe(true);
    expect(find({ ...own, status: "returned" }, "submit")).toMatchObject({ allowed: true, needsNote: true });
    expect(find({ ...base, status: "in_progress" }, "submit")?.allowed).toBe(false);
  });

  it("reopens a closed action with a reason, by the verifier or an action manager (ACT-06)", () => {
    expect(find({ ...base, status: "closed" }, "reopen")).toMatchObject({ allowed: true, needsNote: true });
    expect(find({ ...base, status: "closed", actorId: "mgr", canEdit: true }, "reopen")?.allowed).toBe(true);
    expect(find({ ...base, status: "closed", actorId: "own", canEdit: true }, "reopen")?.allowed).toBe(false);
    expect(nextActionStatus("reopen")).toBe("in_progress");
  });

  it("derives overdue from the current approved due date, never for closed actions", () => {
    expect(isOverdue({ status: "in_progress", current_due: "2026-12-01" }, "2026-12-04")).toBe(true);
    expect(isOverdue({ status: "closed", current_due: "2026-12-01" }, "2026-12-04")).toBe(false);
    expect(isOverdue({ status: "open", current_due: "2026-12-04" }, "2026-12-04")).toBe(false);
    expect(daysLate({ status: "open", current_due: "2026-12-01" }, "2026-12-04")).toBe(3);
  });
});
