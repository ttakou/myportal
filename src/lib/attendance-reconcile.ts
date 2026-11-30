/**
 * What the background location check does with the signed-in user's
 * attendance, from where they are and what is recorded for today.
 *
 * - Not in yet and inside the base area → check in.
 * - On site and clearly outside (beyond 1.2× the radius, so GPS jitter at
 *   the edge doesn't count), at least ten minutes after checking in →
 *   check out, marked as automatic.
 * - Checked out automatically and back inside → check in again. A check-out
 *   by the person themselves or at the gate stays for the day.
 *
 * Pure: inputs in, decision out.
 */

export type ReconcileAction = "check_in" | "check_out" | "none";

/** Written as the check-out note, so security and the person can see it was automatic. */
export const AUTO_CHECKOUT_NOTE = "Checked out automatically: left the base area.";

/** Outside this multiple of the radius counts as having left. */
export const LEAVE_MARGIN = 1.2;
/** No automatic check-out sooner than this after checking in. */
export const MIN_STAY_MS = 10 * 60 * 1000;

export function reconcileAction(input: {
  status: "away" | "on_site" | "left";
  distanceM: number;
  radiusM: number;
  checkInAt: string | null;
  /** True when today's check-out was the automatic one. */
  autoCheckedOut: boolean;
  now: number;
}): ReconcileAction {
  const inside = input.distanceM <= input.radiusM;
  if (input.status === "away") return inside ? "check_in" : "none";
  if (input.status === "left") return inside && input.autoCheckedOut ? "check_in" : "none";
  // On site.
  if (input.distanceM <= input.radiusM * LEAVE_MARGIN) return "none";
  const since = input.checkInAt ? input.now - Date.parse(input.checkInAt) : Infinity;
  return since >= MIN_STAY_MS ? "check_out" : "none";
}
