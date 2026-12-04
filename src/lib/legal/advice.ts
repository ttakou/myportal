/**
 * MyLegal advisory requests (specification §10). Pure: labels, the service
 * target state (an internal service level, not a legal deadline) and power of
 * attorney expiry state.
 */

export const ADVICE_CATEGORY_LABEL: Record<string, string> = {
  contract_review: "Contract review",
  legal_opinion: "Legal opinion",
  compliance: "Compliance question",
  corporate: "Corporate / governance",
  employment: "Employment",
  dispute: "Dispute / claim",
  regulatory: "Regulatory / permits",
  other: "Other",
};

export const URGENCY_LABEL: Record<string, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };

export const ADVICE_STATUS_LABEL: Record<string, string> = {
  submitted: "Submitted — awaiting acknowledgement",
  in_progress: "In progress",
  clarification: "Waiting for your information",
  pending_approval: "Answer under review",
  delivered: "Answer delivered",
  closed: "Closed",
  withdrawn: "Withdrawn",
};

/** What Legal may set by hand (delivery happens only by releasing an approved opinion). */
export const HANDLER_STATUSES = ["in_progress", "clarification", "pending_approval", "closed"] as const;

export const OPEN_ADVICE = new Set(["submitted", "in_progress", "clarification", "pending_approval"]);

export type SlaState = "late" | "due_soon" | "on_track" | "done";

/** Service target state: late after the target, "due soon" within 2 days. */
export function slaState(r: { status: string; target_date: string | null }, today: string): SlaState {
  if (!OPEN_ADVICE.has(r.status)) return "done";
  if (!r.target_date) return "on_track";
  if (r.target_date < today) return "late";
  const days = Math.round((Date.parse(`${r.target_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return days <= 2 ? "due_soon" : "on_track";
}

export type PoaState = "active" | "expiring" | "expired" | "revoked";

/** A power of attorney is "expiring" within the first reminder window (60 days by default). */
export function poaState(p: { status: string; expires_on: string | null }, today: string, windowDays = 60): PoaState {
  if (p.status === "revoked") return "revoked";
  if (!p.expires_on) return "active";
  if (p.expires_on < today) return "expired";
  const days = Math.round((Date.parse(`${p.expires_on}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return days <= windowDays ? "expiring" : "active";
}
