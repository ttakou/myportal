/**
 * Pre-litigation claims, legal correspondence, arbitration, enforcement and
 * knowledge: labels and pure rules (no database access; unit-tested).
 */

export const CLAIM_DIRECTION_LABEL: Record<string, string> = { received: "Received (against the company)", sent: "Sent (by the company)" };
export const CLAIM_KIND_LABEL: Record<string, string> = {
  complaint: "Complaint",
  demand_letter: "Demand letter",
  formal_notice: "Formal notice (mise en demeure)",
  potential_claim: "Potential claim",
  other: "Other",
};
export const CLAIM_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  under_review: "Under review",
  negotiating: "Negotiating",
  responded: "Responded",
  settled: "Settled",
  rejected: "Rejected",
  escalated: "Became a case",
  closed: "Closed",
  withdrawn: "Withdrawn",
};
export const CLAIM_OPEN = ["open", "under_review", "negotiating", "responded"];
export const CLAIM_FINAL = ["settled", "rejected", "closed", "withdrawn"];
export const CLAIM_EVENT_LABEL: Record<string, string> = {
  note: "Note",
  response_sent: "Our response sent",
  response_received: "Their response received",
  offer_made: "Offer made by us",
  offer_received: "Offer received",
  meeting: "Meeting",
  call: "Call",
  other: "Other",
};

export const CHANNEL_LABEL: Record<string, string> = {
  letter: "Letter",
  registered_mail: "Registered mail",
  email: "Email",
  courier: "Courier",
  bailiff: "Bailiff (huissier)",
  hand: "By hand",
  portal: "Portal / e-filing",
  other: "Other",
};
export const LETTER_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  awaiting_reply: "Awaiting reply",
  answered: "Answered",
  no_reply_needed: "No reply needed",
  closed: "Closed",
};

export const ARBITRATOR_ROLE_LABEL: Record<string, string> = {
  sole: "Sole arbitrator",
  presiding: "Presiding arbitrator",
  co_arbitrator: "Co-arbitrator",
  emergency: "Emergency arbitrator",
  tribunal_secretary: "Tribunal secretary",
  expert: "Tribunal-appointed expert",
};
export const APPOINTED_BY_LABEL: Record<string, string> = {
  company: "the company",
  opponent: "the opponent",
  institution: "the institution",
  court: "a court",
  co_arbitrators: "the co-arbitrators",
  parties_jointly: "the parties jointly",
};
export const ARBITRATOR_STATUS_LABEL: Record<string, string> = {
  proposed: "Proposed",
  confirmed: "Confirmed",
  challenged: "Challenged",
  replaced: "Replaced",
  resigned: "Resigned",
  removed: "Removed",
};
export const INSTITUTIONS = ["CCJA (OHADA)", "ICC", "CAMC-O (Douala)", "LCIA", "PCA", "ICSID", "Ad hoc (UNCITRAL rules)", "Ad hoc"];

export const RECOVERY_ACTION_LABEL: Record<string, string> = {
  formal_notice: "Formal notice to pay",
  writ: "Enforcement order / writ",
  bailiff_service: "Service by bailiff",
  attachment: "Attachment (saisie-attribution)",
  garnishment: "Garnishment of receivables",
  seizure: "Seizure of assets",
  auction: "Judicial sale / auction",
  payment_plan: "Payment plan agreed",
  payment: "Payment received",
  write_off: "Write-off (irrecoverable)",
  other: "Other",
};
export const RECOVERY_STATUS_LABEL: Record<string, string> = { planned: "Planned", done: "Done", failed: "Failed", cancelled: "Cancelled" };

export const OUTCOME_LABEL: Record<string, string> = {
  won: "Won",
  lost: "Lost",
  partial: "Partly won",
  settled: "Settled",
  withdrawn: "Withdrawn",
  dismissed: "Dismissed / struck out",
  other: "Other",
  not_recorded: "Not recorded",
};

export const CLEARANCE_LABEL: Record<string, string> = {
  cleared: "Cleared for signature",
  cleared_with_conditions: "Cleared with conditions",
  not_cleared: "Not cleared",
};
export const CLEARANCE_TONE: Record<string, string> = {
  cleared: "border-green-300 bg-green-50 text-green-900",
  cleared_with_conditions: "border-amber-300 bg-amber-50 text-amber-900",
  not_cleared: "border-red-300 bg-red-50 text-red-900",
};
export const SEVERITY_LABEL: Record<string, string> = { must_change: "Must change", should_change: "Should change", suggestion: "Suggestion" };
export const COMMENT_STATUS_LABEL: Record<string, string> = { open: "Open", accepted: "Accepted by the other side", rejected: "Rejected by the other side", resolved: "Resolved" };

/** Where a reply deadline stands (for claims and letters still waiting). */
export type ReplyState = "none" | "overdue" | "due_soon" | "pending" | "done";
export function replyState(due: string | null, waiting: boolean, today: string, soonDays = 7): ReplyState {
  if (!waiting) return "done";
  if (!due) return "none";
  if (due < today) return "overdue";
  const days = Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return days <= soonDays ? "due_soon" : "pending";
}
export const REPLY_STATE_TONE: Record<ReplyState, string> = {
  none: "text-muted-foreground",
  overdue: "font-semibold text-red-800",
  due_soon: "font-semibold text-amber-800",
  pending: "text-muted-foreground",
  done: "text-green-800",
};

/** Is a claim / letter still waiting for an answer? */
export const claimWaiting = (status: string) => ["open", "under_review", "negotiating"].includes(status);
export const letterWaiting = (status: string) => ["open", "awaiting_reply"].includes(status);

export interface RecoveryLine {
  currency: string;
  /** Awarded to the company (decisions in its favour) plus approved settlements it receives. */
  due: number;
  recovered: number;
  costs: number;
  outstanding: number;
  rate: number | null;
}

/** Recovered against awarded, per currency (amounts are never mixed across currencies). */
export function recoveryPosition(
  decisions: { award_direction: string | null; currency: string | null; amount_awarded: number | null; costs_awarded: number | null }[],
  settlements: { direction: string; status: string; currency: string | null; amount: number | null }[],
  actions: { status: string; currency: string | null; amount_recovered: number | null; cost_amount: number | null }[],
): RecoveryLine[] {
  const by = new Map<string, RecoveryLine>();
  const line = (c: string) => {
    if (!by.has(c)) by.set(c, { currency: c, due: 0, recovered: 0, costs: 0, outstanding: 0, rate: null });
    return by.get(c)!;
  };
  for (const d of decisions) if (d.award_direction === "in_favour" && d.currency) line(d.currency).due += (d.amount_awarded ?? 0) + (d.costs_awarded ?? 0);
  for (const s of settlements) if (s.direction === "company_receives" && ["approved", "signed"].includes(s.status) && s.currency) line(s.currency).due += s.amount ?? 0;
  for (const a of actions) {
    if (!a.currency) continue;
    if (a.status === "done") line(a.currency).recovered += a.amount_recovered ?? 0;
    if (a.status !== "cancelled") line(a.currency).costs += a.cost_amount ?? 0;
  }
  return [...by.values()]
    .map((l) => {
      const due = Math.round(l.due * 100) / 100;
      const recovered = Math.round(l.recovered * 100) / 100;
      return { ...l, due, recovered, costs: Math.round(l.costs * 100) / 100, outstanding: Math.max(0, Math.round((due - recovered) * 100) / 100), rate: due > 0 ? Math.min(1, recovered / due) : null };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Win rate on decided cases (won + partly won as half) — null when nothing decided. */
export function winRate(rows: { outcome: string; matters: number }[]): number | null {
  let won = 0;
  let decided = 0;
  for (const r of rows) {
    if (r.outcome === "won") { won += r.matters; decided += r.matters; }
    else if (r.outcome === "partial") { won += r.matters / 2; decided += r.matters; }
    else if (r.outcome === "lost" || r.outcome === "dismissed") decided += r.matters;
  }
  return decided ? won / decided : null;
}

/** Simple full-text match on lessons (title, lesson, context, recommendation, tags). */
export function matchesQuery(l: { title: string; lesson: string; context: string | null; recommendation: string | null; tags: string[]; category: string | null }, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [l.title, l.lesson, l.context ?? "", l.recommendation ?? "", l.category ?? "", ...l.tags].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}
