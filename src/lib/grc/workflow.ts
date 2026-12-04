/**
 * MyGRC risk lifecycle (specification §03):
 * Draft → Submitted → Approved (department) → Active (risk coordinator review)
 * → Reassessment → … ; Active → Closed → Archived.
 *
 * Who may do what, including segregation of duties: nobody approves or
 * reviews what they submitted or assessed themselves, and accepting a risk
 * above appetite needs the "accept" authority. Pure: the database enforces
 * the same limits independently.
 */

export type RiskStatus = "draft" | "submitted" | "approved" | "active" | "reassessment" | "closed" | "archived";
export type RiskAction = "submit" | "approve" | "review" | "return" | "reassess" | "close" | "archive";

export const STATUS_LABEL: Record<RiskStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  active: "Active",
  reassessment: "Reassessment",
  closed: "Closed",
  archived: "Archived",
};

export const LIFECYCLE: RiskStatus[] = ["draft", "submitted", "approved", "active", "reassessment", "closed", "archived"];

export const ACTION_LABEL: Record<RiskAction, string> = {
  submit: "Submit for department approval",
  approve: "Approve (department)",
  review: "Review and activate",
  return: "Return for changes",
  reassess: "Start reassessment",
  close: "Close risk",
  archive: "Archive",
};

export type Treatment = "avoid" | "reduce" | "transfer" | "accept";
export const TREATMENT_LABEL: Record<Treatment, string> = {
  avoid: "Avoid",
  reduce: "Reduce",
  transfer: "Transfer / share",
  accept: "Accept",
};

export interface WorkflowContext {
  status: RiskStatus;
  actorId: string;
  submittedBy: string | null;
  approvedBy: string | null;
  /** Author of the assessment awaiting approval (the draft one). */
  draftAssessedBy: string | null;
  hasDraftAssessment: boolean;
  treatment: Treatment | null;
  treatmentDue: string | null;
  residualScore: number | null;
  appetite: number;
  can: { edit: boolean; approve: boolean; review: boolean; accept: boolean };
}

export interface ActionCheck {
  action: RiskAction;
  allowed: boolean;
  /** Why it is not allowed, in plain words. */
  reason?: string;
}

const ok = (action: RiskAction): ActionCheck => ({ action, allowed: true });
const no = (action: RiskAction, reason: string): ActionCheck => ({ action, allowed: false, reason });

/** The steps that make sense from the current status, each allowed or not, with the reason. */
export function riskActions(c: WorkflowContext): ActionCheck[] {
  const out: ActionCheck[] = [];
  const aboveAppetite = c.residualScore != null && c.residualScore >= c.appetite;

  if (c.status === "draft" || c.status === "reassessment") {
    if (!c.can.edit) out.push(no("submit", "You cannot edit this risk."));
    else if (!c.hasDraftAssessment) out.push(no("submit", "Save an assessment first."));
    else if (!c.treatment) out.push(no("submit", "Choose a treatment first."));
    else if (c.treatment !== "avoid" && !c.treatmentDue) out.push(no("submit", "The treatment needs a due date."));
    else out.push(ok("submit"));
  }

  if (c.status === "submitted") {
    if (!c.can.approve) out.push(no("approve", "Needs department approval authority."));
    else if (c.submittedBy === c.actorId) out.push(no("approve", "You submitted this risk; someone else must approve it."));
    else if (c.draftAssessedBy === c.actorId) out.push(no("approve", "You wrote this assessment; someone else must approve it."));
    else if (c.treatment === "accept" && aboveAppetite && !c.can.accept)
      out.push(no("approve", "Accepting a risk above appetite needs delegated authority."));
    else out.push(ok("approve"));
    out.push(c.can.approve || c.can.review ? ok("return") : no("return", "Needs approval or review authority."));
  }

  if (c.status === "approved") {
    if (!c.can.review) out.push(no("review", "Needs the risk coordinator's review authority."));
    else if (c.submittedBy === c.actorId) out.push(no("review", "You submitted this risk; someone else must review it."));
    else out.push(ok("review"));
    out.push(c.can.review ? ok("return") : no("return", "Needs review authority."));
  }

  if (c.status === "active") {
    out.push(c.can.edit ? ok("reassess") : no("reassess", "You cannot edit this risk."));
    out.push(c.can.approve || c.can.review ? ok("close") : no("close", "Needs approval or review authority."));
  }

  if (c.status === "closed") {
    out.push(c.can.review ? ok("archive") : no("archive", "Needs review authority."));
  }

  return out;
}

/** Where each step leads. "return" goes back to drafting (or reassessment when an approved version exists). */
export function nextStatus(action: RiskAction, from: RiskStatus, hasApprovedAssessment: boolean): RiskStatus {
  switch (action) {
    case "submit":
      return "submitted";
    case "approve":
      return "approved";
    case "review":
      return "active";
    case "return":
      return hasApprovedAssessment ? "reassessment" : "draft";
    case "reassess":
      return "reassessment";
    case "close":
      return "closed";
    case "archive":
      return "archived";
  }
  return from;
}

/** Details may be edited only while drafting or reassessing. */
export function editable(status: RiskStatus): boolean {
  return status === "draft" || status === "reassessment";
}
