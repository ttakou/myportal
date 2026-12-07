/**
 * MyLegal court calendar (specification §05). Pure helpers: local dates in the
 * deadline's time zone (Cameroon: Africa/Douala, UTC+1 all year), buckets for
 * the agenda, and a redacted iCalendar export (CAL-04: only approved metadata —
 * the matter reference and the kind of date — leaves MyLegal).
 */

export const DEADLINE_KIND_LABEL: Record<string, string> = {
  hearing: "Hearing",
  filing: "Filing deadline",
  appeal: "Appeal deadline",
  court_order: "Court-imposed deadline",
  limitation: "Limitation date",
  meeting: "Meeting with lawyers",
  evidence: "Evidence submission",
  expert: "Expert examination",
  negotiation: "Settlement negotiation",
  enforcement: "Enforcement deadline",
  other: "Other deadline",
};

export const DEFAULT_TZ = "Africa/Douala";
/** Africa/Douala has no daylight saving: UTC+01:00 all year. */
const OFFSET: Record<string, string> = { "Africa/Douala": "+01:00", UTC: "+00:00" };

/** A local date (and time) in the deadline's zone → an ISO instant. All-day dates fall at 23:59 local. */
export function toInstant(date: string, time: string | null, allDay: boolean, tz = DEFAULT_TZ): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = allDay ? "23:59" : time && /^\d{2}:\d{2}$/.test(time) ? time : null;
  if (!t) return null;
  const off = OFFSET[tz] ?? "+01:00";
  const d = new Date(`${date}T${t}:00${off}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The calendar day of an instant in a zone (YYYY-MM-DD). */
export function localDay(iso: string, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

export function localTime(iso: string, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 864e5);
}

export interface DeadlineLike {
  due_at: string;
  timezone: string;
  status: "scheduled" | "completed" | "cancelled";
  required: boolean;
  verified_by: string | null;
}

export type Bucket = "overdue" | "today" | "week" | "month" | "later" | "closed";
export const BUCKET_LABEL: Record<Bucket, string> = {
  overdue: "Overdue",
  today: "Today",
  week: "Next 7 days",
  month: "Next 30 days",
  later: "Later",
  closed: "Done or cancelled",
};

export function bucketOf(d: DeadlineLike, today: string): Bucket {
  if (d.status !== "scheduled") return "closed";
  const left = daysBetween(today, localDay(d.due_at, d.timezone));
  if (left < 0) return "overdue";
  if (left === 0) return "today";
  if (left <= 7) return "week";
  if (left <= 30) return "month";
  return "later";
}

/** Overdue per the indicator: a required, still-open deadline past its day. */
export function isOverdue(d: DeadlineLike, today: string): boolean {
  return d.status === "scheduled" && d.required && daysBetween(today, localDay(d.due_at, d.timezone)) < 0;
}

/** Reminder days typed as "30, 15, 7, 3, 1" → a clean, descending list (0–365). */
export function parseReminderDays(s: string): number[] | null {
  const parts = s.split(/[,\s;]+/).filter(Boolean);
  if (!parts.length) return [];
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 365)) return null;
  return [...new Set(nums)].sort((a, b) => b - a);
}

// ---------------------------------------------------------------------------
// iCalendar (redacted)
// ---------------------------------------------------------------------------

const icsEsc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsStamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export interface IcsItem {
  id: string;
  matterRef: string;
  kind: string;
  due_at: string;
  all_day: boolean;
  timezone: string;
  verified: boolean;
}

/** Only the reference, the kind of date and whether it is verified: no case title, party or court. */
export function buildIcs(items: IcsItem[], nowIso: string, portalUrl: string): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MyEnterprisePortal//MyLegal//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:MyLegal deadlines"];
  for (const i of items) {
    const summary = `${DEADLINE_KIND_LABEL[i.kind] ?? "Deadline"} — ${i.matterRef}${i.verified ? "" : " (unverified)"}`;
    lines.push("BEGIN:VEVENT", `UID:${i.id}@mylegal`, `DTSTAMP:${icsStamp(nowIso)}`);
    if (i.all_day) {
      const day = localDay(i.due_at, i.timezone).replace(/-/g, "");
      lines.push(`DTSTART;VALUE=DATE:${day}`);
    } else {
      lines.push(`DTSTART:${icsStamp(i.due_at)}`, `DTEND:${icsStamp(new Date(Date.parse(i.due_at) + 3600e3).toISOString())}`);
    }
    lines.push(`SUMMARY:${icsEsc(summary)}`, `DESCRIPTION:${icsEsc(`Confidential. Details in MyLegal: ${portalUrl}`)}`, "CLASS:CONFIDENTIAL", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
