// MyCompliance stage 5: ethics, acknowledgements, assessments, correspondence,
// records, delegation, report versions and the calendar feed. Labels and pure helpers.

export const ETHICS_KIND_LABEL: Record<string, string> = {
  conflict_of_interest: "Conflict of interest",
  gift_received: "Gift received",
  gift_offered: "Gift offered",
  hospitality: "Hospitality / entertainment",
  outside_activity: "Outside activity or directorship",
  related_party: "Related party",
  other: "Other",
};
export const ETHICS_STATUS_LABEL: Record<string, string> = {
  submitted: "Submitted",
  under_review: "Under review",
  approved: "Approved",
  mitigated: "Approved with mitigation",
  rejected: "Not accepted — action required",
  withdrawn: "Withdrawn",
};
export const ETHICS_STATUS_TONE: Record<string, string> = {
  submitted: "border-blue-300 bg-blue-50 text-blue-900",
  under_review: "border-amber-300 bg-amber-50 text-amber-900",
  approved: "border-green-300 bg-green-50 text-green-900",
  mitigated: "border-lime-300 bg-lime-50 text-lime-900",
  rejected: "border-red-300 bg-red-50 text-red-900",
  withdrawn: "border-slate-300 bg-slate-100 text-slate-600",
};
export const ACK_KIND_LABEL: Record<string, string> = { code_of_conduct: "Code of conduct", policy: "Policy acknowledgement", training: "Training completion" };
export const CAMPAIGN_STATUS_LABEL: Record<string, string> = { draft: "Draft", planned: "Planned", open: "Open", closed: "Closed" };

export const RATING_LABEL: Record<string, string> = { compliant: "Compliant", partial: "Partially compliant", non_compliant: "Not compliant", not_applicable: "Not applicable" };
export const RATING_TONE: Record<string, string> = { compliant: "text-green-800", partial: "text-amber-800", non_compliant: "font-semibold text-red-800", not_applicable: "text-muted-foreground" };
export const ANSWER_REVIEW_LABEL: Record<string, string> = { pending: "To review", confirmed: "Confirmed", gap: "Gap" };
export const RESPONSE_STATUS_LABEL: Record<string, string> = {
  open: "To fill in",
  returned: "Returned for completion",
  submitted: "Self-assessed — awaiting review",
  reviewed: "Reviewed (second line)",
  certified: "Certified by management",
};
export const RESPONSE_STATUS_TONE: Record<string, string> = {
  open: "border-slate-300 bg-slate-50 text-slate-800",
  returned: "border-red-300 bg-red-50 text-red-900",
  submitted: "border-blue-300 bg-blue-50 text-blue-900",
  reviewed: "border-amber-300 bg-amber-50 text-amber-900",
  certified: "border-green-300 bg-green-50 text-green-900",
};

export const CORR_STATUS_LABEL: Record<string, string> = { open: "Open", answered: "Answered", closed: "Closed" };

/** Self-assessment completion is distinct from verification (CMP-ASM acceptance). */
export function campaignProgress(responses: { status: string }[]): { total: number; selfAssessed: number; reviewed: number; certified: number } {
  const n = (s: string[]) => responses.filter((r) => s.includes(r.status)).length;
  return { total: responses.length, selfAssessed: n(["submitted", "reviewed", "certified"]), reviewed: n(["reviewed", "certified"]), certified: n(["certified"]) };
}

/** Whether a reply to a regulator is late, due soon, or fine. */
export function replyFlag(k: { status: string; response_required: boolean; response_due: string | null }, today: string, soonDays = 7): "late" | "soon" | "ok" | "none" {
  if (!k.response_required || !k.response_due || k.status !== "open") return "none";
  if (k.response_due < today) return "late";
  const soon = new Date(`${today}T12:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + soonDays);
  return k.response_due <= soon.toISOString().slice(0, 10) ? "soon" : "ok";
}

// ---------------------------------------------------------------------------
// Calendar feed (RFC 5545): all-day events, references only.
// ---------------------------------------------------------------------------
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Fold content lines at 75 octets (approximated by characters for ASCII content). */
export function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(` ${line.slice(i, i + 74)}`);
  return parts.join("\r\n");
}
const ymd = (d: string) => d.replace(/-/g, "");
const nextDay = (d: string) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
};

export function buildIcs(events: { uid: string; due: string; summary: string; url: string }[], baseUrl: string, stamp: Date = new Date()): string {
  const dt = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MyPortal//MyCompliance//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:MyCompliance deadlines"];
  for (const e of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.due)) continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${icsText(e.uid)}@mycompliance`,
      `DTSTAMP:${dt}`,
      `DTSTART;VALUE=DATE:${ymd(e.due)}`,
      `DTEND;VALUE=DATE:${ymd(nextDay(e.due))}`,
      `SUMMARY:${icsText(e.summary)}`,
      `URL:${icsText(baseUrl + e.url)}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
