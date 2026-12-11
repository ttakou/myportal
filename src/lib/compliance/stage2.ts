/** MyCompliance stage 2 vocabulary and pure rules (permits, non-compliance). */

export const PERMIT_TYPE_LABEL: Record<string, string> = {
  license: "License",
  permit: "Permit",
  authorization: "Authorization",
  certificate: "Certificate",
  registration: "Registration",
  approval: "Approval",
  other: "Other",
};
export const PERMIT_STATUS_LABEL: Record<string, string> = {
  active: "Valid",
  renewal_in_progress: "Renewal in progress",
  expired: "Expired",
  superseded: "Superseded (renewed)",
  surrendered: "Surrendered",
};
export const RENEWAL_STATUS_LABEL: Record<string, string> = { open: "To apply", applied: "Applied — awaiting authority", granted: "Granted", refused: "Refused", cancelled: "Cancelled" };

export const EXCEPTION_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  remediation: "Under remediation",
  pending_closure: "Pending closure verification",
  closed: "Closed",
  cancelled: "Cancelled",
};
export const EXCEPTION_SOURCE_LABEL: Record<string, string> = {
  manual: "Reported",
  overdue: "Missed deadline (automatic)",
  permit_expiry: "Permit expired (automatic)",
  verification: "Found at verification",
};
export const ACTION_STATUS_LABEL: Record<string, string> = { open: "Open", done: "Done — to verify", verified: "Verified", cancelled: "Cancelled" };

/** Where a permit stands today (independent of its stored status). */
export type PermitFlag = "expired" | "renewal_due" | "expiring" | "valid" | "no_expiry" | "history";
export const PERMIT_FLAG_LABEL: Record<PermitFlag, string> = {
  expired: "Expired",
  renewal_due: "Renewal due",
  expiring: "Expires within 90 days",
  valid: "Valid",
  no_expiry: "No expiry",
  history: "History",
};
export const PERMIT_FLAG_TONE: Record<PermitFlag, string> = {
  expired: "font-semibold text-red-800",
  renewal_due: "font-semibold text-orange-800",
  expiring: "font-semibold text-amber-800",
  valid: "text-green-800",
  no_expiry: "text-muted-foreground",
  history: "text-muted-foreground",
};

export function permitFlag(p: { status: string; expiry_date: string | null; renewal_due: string | null }, today: string): PermitFlag {
  if (["superseded", "surrendered"].includes(p.status)) return "history";
  if (!p.expiry_date) return "no_expiry";
  if (p.expiry_date < today || p.status === "expired") return "expired";
  if (p.renewal_due && p.renewal_due <= today) return "renewal_due";
  const days = Math.round((Date.parse(`${p.expiry_date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return days <= 90 ? "expiring" : "valid";
}
