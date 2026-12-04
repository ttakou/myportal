/**
 * MyGRC internal audit (specification §05): engagement lifecycle, the
 * conditions for each step, and the audit-universe priority. Pure.
 *
 * Planned → Approved → Preparation → Fieldwork → Review → Draft report →
 * Management response → Final issued → Follow-up → Closed; cancellation at
 * any open stage with a reason.
 */

export type EngagementStatus =
  | "planned"
  | "approved"
  | "preparation"
  | "fieldwork"
  | "review"
  | "draft_report"
  | "mgmt_response"
  | "final_issued"
  | "follow_up"
  | "closed"
  | "cancelled";

export const ENGAGEMENT_FLOW: EngagementStatus[] = [
  "planned",
  "approved",
  "preparation",
  "fieldwork",
  "review",
  "draft_report",
  "mgmt_response",
  "final_issued",
  "follow_up",
  "closed",
];

export const ENGAGEMENT_LABEL: Record<EngagementStatus, string> = {
  planned: "Planned",
  approved: "Approved",
  preparation: "Preparation",
  fieldwork: "Fieldwork",
  review: "Review",
  draft_report: "Draft report",
  mgmt_response: "Management response",
  final_issued: "Final issued",
  follow_up: "Follow-up",
  closed: "Closed",
  cancelled: "Cancelled",
};

export type FindingRating = "low" | "moderate" | "high" | "critical";
export const FINDING_RATING_LABEL: Record<FindingRating, string> = { low: "Low", moderate: "Moderate", high: "High", critical: "Critical" };
export const FINDING_STATUS_LABEL: Record<string, string> = { draft: "Draft (audit only)", released: "Released — awaiting response", responded: "Responded", closed: "Closed" };
export const AGREEMENT_LABEL: Record<string, string> = { agree: "Agree", partially_agree: "Partly agree", disagree: "Disagree" };
export const WORKPAPER_KIND_LABEL: Record<string, string> = { program: "Audit program", checklist: "Checklist", sample: "Sample", working_paper: "Working paper", other: "Other" };
export const WORKPAPER_STATUS_LABEL: Record<string, string> = { draft: "Draft", in_review: "In review", signed_off: "Signed off" };

/** The fields a finding needs before management may see it (AUD-04). */
export const FINDING_REQUIRED = ["criteria", "condition", "cause", "effect", "rating", "recommendation", "evidence_note"] as const;
export type FindingRequired = (typeof FINDING_REQUIRED)[number];
export const FINDING_FIELD_LABEL: Record<FindingRequired, string> = {
  criteria: "Criteria",
  condition: "Condition",
  cause: "Cause",
  effect: "Effect",
  rating: "Rating",
  recommendation: "Recommendation",
  evidence_note: "Evidence",
};

export function missingFindingFields(f: Partial<Record<FindingRequired, string | null>>): FindingRequired[] {
  return FINDING_REQUIRED.filter((k) => !(f[k] ?? "").toString().trim());
}

export interface EngagementContext {
  status: EngagementStatus;
  actorId: string;
  leadId: string;
  can: { edit: boolean; approve: boolean };
  papersOpen: number; // working papers not signed off
  notesOpen: number; // unresolved review notes
  findingsDraft: number;
  findingsAwaitingResponse: number; // released, not yet responded
  findingsOpen: number; // not closed
  hasFinalReport: boolean;
}

export interface StepCheck {
  to: EngagementStatus;
  label: string;
  allowed: boolean;
  reason?: string;
}

const step = (to: EngagementStatus, label: string, reason?: string): StepCheck => ({ to, label, allowed: !reason, reason });

/** The next step forward (and cancellation), with who may take it and what blocks it. */
export function engagementSteps(c: EngagementContext): StepCheck[] {
  const out: StepCheck[] = [];
  const need = (ok: boolean, why: string) => (ok ? undefined : why);
  switch (c.status) {
    case "planned":
      out.push(step("approved", "Approve engagement", need(c.can.approve, "Needs audit approval authority.")));
      break;
    case "approved":
      out.push(step("preparation", "Start preparation", need(c.can.edit, "Needs audit authority.")));
      break;
    case "preparation":
      out.push(step("fieldwork", "Start fieldwork", need(c.can.edit, "Needs audit authority.")));
      break;
    case "fieldwork":
      out.push(step("review", "Send to review", need(c.can.edit, "Needs audit authority.")));
      break;
    case "review":
      out.push(
        step(
          "draft_report",
          "Review complete — draft the report",
          !c.can.approve
            ? "Needs audit approval authority."
            : c.actorId === c.leadId
              ? "The lead auditor cannot complete their own review."
              : c.papersOpen
                ? `${c.papersOpen} working paper(s) not signed off.`
                : c.notesOpen
                  ? `${c.notesOpen} review note(s) unresolved.`
                  : undefined,
        ),
      );
      break;
    case "draft_report":
      out.push(
        step(
          "mgmt_response",
          "Send findings to management",
          !c.can.edit ? "Needs audit authority." : c.findingsDraft ? `${c.findingsDraft} finding(s) not released yet.` : undefined,
        ),
      );
      break;
    case "mgmt_response":
      // Final issue happens by issuing the report.
      out.push(
        step(
          "final_issued",
          "Issue the final report (in the Report section)",
          c.findingsAwaitingResponse ? `${c.findingsAwaitingResponse} finding(s) await management's response.` : c.hasFinalReport ? undefined : "Issue the report from the Report section.",
        ),
      );
      break;
    case "final_issued":
      out.push(step("follow_up", "Start follow-up", need(c.can.edit, "Needs audit authority.")));
      break;
    case "follow_up":
      out.push(
        step(
          "closed",
          "Close engagement",
          !c.can.approve ? "Needs audit approval authority." : c.findingsOpen ? `${c.findingsOpen} finding(s) still open.` : undefined,
        ),
      );
      break;
  }
  if (!["closed", "cancelled", "final_issued", "follow_up"].includes(c.status)) {
    out.push(step("cancelled", "Cancel engagement", need(c.can.approve, "Needs audit approval authority.")));
  }
  return out;
}

/** Content (scope, papers, findings) can change only before the final report. */
export function engagementEditable(s: EngagementStatus): boolean {
  return ["planned", "approved", "preparation", "fieldwork", "review", "draft_report"].includes(s);
}

/** Audit-universe priority: the four factors summed (4..20), and whether an audit is due by the given date. */
export function universeDue(u: { last_audit_date: string | null; frequency_months: number }, by: string): boolean {
  if (!u.last_audit_date) return true;
  const d = new Date(`${u.last_audit_date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + u.frequency_months);
  return d.toISOString().slice(0, 10) <= by;
}

export function priorityBand(score: number): "low" | "moderate" | "high" | "critical" {
  if (score >= 17) return "critical";
  if (score >= 13) return "high";
  if (score >= 9) return "moderate";
  return "low";
}
