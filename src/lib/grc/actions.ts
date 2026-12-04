/**
 * MyGRC corrective actions (specification §06): states, who may move them,
 * and the derived overdue flag. Pure: no data access.
 *
 * Open → In progress (owner) → Submitted for verification (owner) → Closed or
 * Returned (verifier, never the owner); Returned → In progress (owner);
 * Closed → Reopened (verifier or editor, with a reason). Overdue is derived:
 * past the current approved due date and not closed.
 */

export type ActionStatus = "open" | "in_progress" | "submitted" | "returned" | "closed";

export const ACTION_STATUS_LABEL: Record<ActionStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  submitted: "Submitted for verification",
  returned: "Returned for rework",
  closed: "Closed",
};

export type ActionStep = "start" | "submit" | "verify" | "return" | "reopen";

export const ACTION_STEP_LABEL: Record<ActionStep, string> = {
  start: "Start",
  submit: "Submit evidence for verification",
  verify: "Verify and close",
  return: "Return for rework",
  reopen: "Reopen",
};

export interface ActionContext {
  status: ActionStatus;
  actorId: string;
  ownerId: string;
  verifierId: string;
  canEdit: boolean;
}

export interface ActionStepCheck {
  step: ActionStep;
  allowed: boolean;
  reason?: string;
  /** A note is required with this step (evidence, reason). */
  needsNote: boolean;
}

export function isOverdue(a: { status: ActionStatus; current_due: string }, today: string): boolean {
  return a.status !== "closed" && a.current_due < today;
}

export function daysLate(a: { status: ActionStatus; current_due: string }, today: string): number {
  if (!isOverdue(a, today)) return 0;
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${a.current_due}T00:00:00Z`)) / 864e5);
}

export function actionSteps(c: ActionContext): ActionStepCheck[] {
  const owner = c.actorId === c.ownerId;
  const verifier = c.actorId === c.verifierId;
  const out: ActionStepCheck[] = [];
  const add = (step: ActionStep, ok: boolean, why: string, needsNote = false) =>
    out.push({ step, allowed: ok, reason: ok ? undefined : why, needsNote });
  if (c.status === "open") add("start", owner, "Only the action's owner starts it.");
  if (c.status === "in_progress" || c.status === "returned" || c.status === "open")
    add("submit", owner, "Only the action's owner submits evidence.", true);
  if (c.status === "submitted") {
    add("verify", verifier && !owner, owner ? "You own this action; the verifier closes it." : "Only the named verifier closes it.");
    add("return", verifier && !owner, "Only the named verifier returns it.", true);
  }
  if (c.status === "closed") add("reopen", (verifier || c.canEdit) && !owner, "Only the verifier or an action manager reopens it.", true);
  return out;
}

export function nextActionStatus(step: ActionStep): ActionStatus {
  switch (step) {
    case "start":
      return "in_progress";
    case "submit":
      return "submitted";
    case "verify":
      return "closed";
    case "return":
      return "returned";
    case "reopen":
      return "in_progress";
  }
}
