import { describe, expect, it } from "vitest";
import { poaState, slaState } from "@/lib/legal/advice";

describe("MyLegal advisory", () => {
  it("tracks the service target of open requests only", () => {
    const today = "2026-12-04";
    expect(slaState({ status: "in_progress", target_date: "2026-12-03" }, today)).toBe("late");
    expect(slaState({ status: "submitted", target_date: "2026-12-06" }, today)).toBe("due_soon");
    expect(slaState({ status: "clarification", target_date: "2026-12-20" }, today)).toBe("on_track");
    expect(slaState({ status: "delivered", target_date: "2026-11-01" }, today)).toBe("done");
  });

  it("flags expiring and expired powers of attorney", () => {
    const today = "2026-12-04";
    expect(poaState({ status: "active", expires_on: null }, today)).toBe("active");
    expect(poaState({ status: "active", expires_on: "2027-01-10" }, today)).toBe("expiring");
    expect(poaState({ status: "active", expires_on: "2027-06-10" }, today)).toBe("active");
    expect(poaState({ status: "active", expires_on: "2026-12-01" }, today)).toBe("expired");
    expect(poaState({ status: "revoked", expires_on: "2026-12-01" }, today)).toBe("revoked");
  });
});
