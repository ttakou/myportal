/**
 * MyCompliance vocabulary and pure rules (specification §11, §16). No database
 * access; unit-tested. The database enforces the same rules.
 */

export const OBLIGATION_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_validation: "Pending validation",
  active: "Active",
  suspended: "Suspended",
  superseded: "Superseded",
  retired: "Retired",
  not_applicable: "Not applicable",
};
export const OBLIGATION_STATUS_TONE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-800",
  pending_validation: "bg-amber-100 text-amber-900",
  active: "bg-green-100 text-green-900",
  suspended: "bg-orange-100 text-orange-900",
  superseded: "bg-slate-100 text-slate-600",
  retired: "bg-slate-100 text-slate-600",
  not_applicable: "bg-slate-100 text-slate-600",
};

export const OCCURRENCE_STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
  submitted: "Pending verification",
  rejected: "Rejected — back to owner",
  verified: "Verified",
  non_compliant: "Non-compliant",
  remediated: "Remediated",
  cancelled: "Cancelled",
};

export const FREQUENCY_LABEL: Record<string, string> = {
  once: "One-off",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  semiannual: "Half-yearly",
  annual: "Annual",
  event: "Event-triggered",
};

export const SEVERITY_LABEL: Record<string, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
export const SEVERITY_TONE: Record<string, string> = {
  low: "bg-green-100 text-green-900",
  medium: "bg-amber-100 text-amber-900",
  high: "bg-orange-200 text-orange-950",
  critical: "bg-red-200 text-red-950",
};

export const SOURCE_TYPE_LABEL: Record<string, string> = {
  law: "Law",
  regulation: "Regulation",
  decree: "Decree",
  order: "Order (arrêté)",
  psc: "Production Sharing Contract",
  permit: "Permit / authorization",
  directive: "Group / HQ directive",
  standard: "Standard",
  contract: "Contract",
  policy: "Internal policy",
  other: "Other",
};
export const APPLICABILITY_LABEL: Record<string, string> = {
  pending: "Applicability pending (Legal)",
  applicable: "Applicable",
  partially_applicable: "Partially applicable",
  not_applicable: "Not applicable",
};

/** The deadline flag, independent of the workflow status (§11). */
export type DeadlineFlag = "not_due" | "due_soon" | "overdue" | "on_time" | "late" | "cancelled";
export const FLAG_LABEL: Record<DeadlineFlag, string> = {
  not_due: "Not yet due",
  due_soon: "Due soon",
  overdue: "Overdue",
  on_time: "Completed on time",
  late: "Completed late",
  cancelled: "Cancelled",
};
export const FLAG_TONE: Record<DeadlineFlag, string> = {
  not_due: "text-muted-foreground",
  due_soon: "font-semibold text-amber-800",
  overdue: "font-semibold text-red-800",
  on_time: "text-green-800",
  late: "font-semibold text-orange-800",
  cancelled: "text-muted-foreground line-through",
};

const DONE = new Set(["verified", "remediated"]);

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}

export function deadlineFlag(o: { status: string; due_date: string; original_due: string; completed_on: string | null; completed_late: boolean | null }, today: string, soonDays = 30): DeadlineFlag {
  if (o.status === "cancelled") return "cancelled";
  if (DONE.has(o.status)) return o.completed_late ? "late" : "on_time";
  // Submitted on time but awaiting verification still counts against the original deadline.
  if (o.due_date < today) return "overdue";
  return daysBetween(today, o.due_date) <= soonDays ? "due_soon" : "not_due";
}

/** Is an activity still open (owner has something to do or it awaits verification)? */
export const openStatus = (s: string) => ["scheduled", "in_progress", "submitted", "rejected"].includes(s);

export interface KpiInput {
  occurrences: { status: string; original_due: string; due_date: string; completed_on: string | null; completed_late: boolean | null; severity: string; hasEvidence?: boolean }[];
  obligations: { status: string; owner_id: string | null }[];
}

export interface Kpis {
  due: number;
  onTime: number | null;
  verified: number | null;
  ownership: number | null;
  criticalOverdue: number;
  evidenceCompleteness: number | null;
  overdue: number;
  completedLate: number;
}

/**
 * The §16 indicators over activities due on or before `today` (cancelled ones
 * excluded). Denominators are disclosed with the figures by the caller.
 */
export function computeKpis(i: KpiInput, today: string): Kpis {
  const due = i.occurrences.filter((o) => o.status !== "cancelled" && o.original_due <= today);
  const completed = due.filter((o) => DONE.has(o.status));
  const onTime = completed.filter((o) => !o.completed_late).length;
  const active = i.obligations.filter((o) => o.status === "active");
  const pct = (n: number, d: number) => (d ? n / d : null);
  return {
    due: due.length,
    onTime: pct(onTime, due.length),
    verified: pct(completed.length, due.length),
    ownership: pct(active.filter((o) => !!o.owner_id).length, active.length),
    criticalOverdue: i.occurrences.filter((o) => o.severity === "critical" && openStatus(o.status) && o.due_date < today).length,
    evidenceCompleteness: pct(completed.filter((o) => o.hasEvidence !== false).length, completed.length),
    overdue: i.occurrences.filter((o) => openStatus(o.status) && o.due_date < today).length,
    completedLate: completed.filter((o) => o.completed_late).length,
  };
}
