import { describe, expect, it } from "vitest";
import { reconcileAction } from "@/lib/attendance-reconcile";

const now = Date.parse("2026-11-30T15:00:00Z");
const base = { radiusM: 300, now, autoCheckedOut: false, checkInAt: "2026-11-30T07:30:00Z" };

describe("background location check", () => {
  it("checks in someone not in yet who is at the base", () => {
    expect(reconcileAction({ ...base, status: "away", distanceM: 120, checkInAt: null })).toBe("check_in");
    expect(reconcileAction({ ...base, status: "away", distanceM: 5000, checkInAt: null })).toBe("none");
  });

  it("checks out someone on site who is clearly away", () => {
    expect(reconcileAction({ ...base, status: "on_site", distanceM: 2000 })).toBe("check_out");
  });

  it("ignores GPS jitter just past the edge", () => {
    expect(reconcileAction({ ...base, status: "on_site", distanceM: 340 })).toBe("none");
  });

  it("never checks out within ten minutes of checking in", () => {
    expect(reconcileAction({ ...base, status: "on_site", distanceM: 2000, checkInAt: "2026-11-30T14:55:00Z" })).toBe("none");
  });

  it("checks back in after an automatic check-out, never after a deliberate one", () => {
    expect(reconcileAction({ ...base, status: "left", distanceM: 100, autoCheckedOut: true })).toBe("check_in");
    expect(reconcileAction({ ...base, status: "left", distanceM: 100, autoCheckedOut: false })).toBe("none");
    expect(reconcileAction({ ...base, status: "left", distanceM: 5000, autoCheckedOut: true })).toBe("none");
  });
});
