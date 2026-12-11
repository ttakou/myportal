// MyCompliance stage 4b: corporate directives, local content, regulatory change.
// Labels and pure rules shared by pages, actions and tests.

export const ASSIGNMENT_CATEGORY_LABEL: Record<string, string> = {
  implementation: "Implementation requirement",
  group_reporting: "Group reporting",
  audit_commitment: "Audit commitment",
  security: "Security requirement",
  governance: "Governance requirement",
};
export const ASSIGNMENT_STATUS_LABEL: Record<string, string> = {
  assigned: "Assigned",
  in_progress: "In progress",
  submitted: "Awaiting verification",
  verified: "Implemented (verified)",
  not_applicable: "Not applicable",
};
export const ASSIGNMENT_STATUS_TONE: Record<string, string> = {
  assigned: "border-slate-300 bg-slate-50 text-slate-800",
  in_progress: "border-blue-300 bg-blue-50 text-blue-900",
  submitted: "border-amber-300 bg-amber-50 text-amber-900",
  verified: "border-green-300 bg-green-50 text-green-900",
  not_applicable: "border-slate-300 bg-slate-100 text-slate-600",
};

export interface AssignmentLike { department: string; status: string; due_date: string | null }
export interface Progress { applicable: number; verified: number; open: number; overdue: number; notApplicable: number; rate: number | null }

/** Completion of a set of assignments: verified ÷ applicable (not-applicable ones excluded). */
export function progressOf(rows: AssignmentLike[], today: string): Progress {
  const na = rows.filter((r) => r.status === "not_applicable").length;
  const applicable = rows.length - na;
  const verified = rows.filter((r) => r.status === "verified").length;
  const open = rows.filter((r) => ["assigned", "in_progress", "submitted"].includes(r.status));
  return {
    applicable,
    verified,
    open: open.length,
    overdue: open.filter((r) => r.status !== "submitted" && !!r.due_date && r.due_date < today).length,
    notApplicable: na,
    rate: applicable > 0 ? verified / applicable : null,
  };
}

/** Individual (per department) and overall completion of one directive (CMP-COR-005). */
export function directiveProgress(rows: AssignmentLike[], today: string): { overall: Progress; byDepartment: { department: string; progress: Progress }[] } {
  const deps = [...new Set(rows.map((r) => r.department))].sort();
  return { overall: progressOf(rows, today), byDepartment: deps.map((d) => ({ department: d, progress: progressOf(rows.filter((r) => r.department === d), today) })) };
}

// ---------------------------------------------------------------------------
// Local content
// ---------------------------------------------------------------------------
export const LC_CATEGORY_LABEL: Record<string, string> = {
  employment: "Employment",
  procurement: "Local procurement",
  training: "Training",
  knowledge_transfer: "Knowledge transfer",
  succession: "Succession",
  other: "Other",
};
export const LC_STATUS_LABEL: Record<string, string> = { draft: "Draft — to validate", validated: "Validated", retired: "Retired" };
export const MEASUREMENT_STATUS_LABEL: Record<string, string> = { submitted: "Awaiting approval", approved: "Approved", rejected: "Rejected" };

export type LcResult = "met" | "missed" | "no_target" | "no_data" | "pending";
export const LC_RESULT_LABEL: Record<LcResult, string> = { met: "Target met", missed: "Below target", no_target: "No target set", no_data: "No approved figure", pending: "Figure awaiting approval" };
export const LC_RESULT_TONE: Record<LcResult, string> = { met: "text-green-800", missed: "font-semibold text-red-800", no_target: "text-muted-foreground", no_data: "text-amber-800", pending: "text-blue-800" };

/** Target vs approved actual (CMP-LOC-003). Only approved figures count. */
export function lcResult(direction: string, target: number | null, m: { actual: number; status: string } | null): LcResult {
  if (target == null) return "no_target";
  if (!m) return "no_data";
  if (m.status !== "approved") return "pending";
  return (direction === "at_most" ? m.actual <= target : m.actual >= target) ? "met" : "missed";
}

/** Small CSV reader for imports: header row → objects with lower-case, trimmed keys. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === ";") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const body = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (body.length < 2) return [];
  const head = body[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  return body.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export interface LcImportRow { code: string; period: string; actual: number; numerator: number | null; denominator: number | null; source_ref: string | null }
export interface LcImportCheck { line: number; row?: LcImportRow; error?: string }
const numOrNull = (s: string | undefined) => {
  if (!s) return null;
  const n = Number(s.replace(/[\s,]/g, ""));
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Check rows of an approved HR / procurement extract (CMP-LOC-002): known,
 * validated indicator code; period; numeric actual (or numerator ÷
 * denominator). Nothing is created for a row with an error.
 */
export function checkLcRows(rows: Record<string, string>[], validatedCodes: Set<string>): LcImportCheck[] {
  const seen = new Set<string>();
  return rows.map((r, i) => {
    const line = i + 2;
    const code = (r.code ?? r.indicator ?? "").trim();
    const period = (r.period ?? r.period_label ?? "").trim();
    if (!code || !validatedCodes.has(code)) return { line, error: code ? `Unknown or not validated indicator ${code}.` : "No indicator code." };
    if (period.length < 2) return { line, error: "No period." };
    const numerator = numOrNull(r.numerator);
    const denominator = numOrNull(r.denominator);
    if (Number.isNaN(numerator) || Number.isNaN(denominator)) return { line, error: "Numerator / denominator is not a number." };
    if (denominator != null && denominator <= 0) return { line, error: "The denominator must be positive." };
    let actual = numOrNull(r.actual);
    if (Number.isNaN(actual)) return { line, error: "Actual is not a number." };
    if (actual == null && numerator != null && denominator != null) actual = Math.round((numerator / denominator) * 1_000_000) / 10_000;
    if (actual == null) return { line, error: "Give the actual (or numerator and denominator)." };
    const key = `${code}|${period}`;
    if (seen.has(key)) return { line, error: `Duplicate ${code} ${period} in the file.` };
    seen.add(key);
    return { line, row: { code, period, actual, numerator, denominator, source_ref: (r.source_ref ?? r.source ?? "").trim() || null } };
  });
}

export const LC_TEMPLATE = "code,period,actual,numerator,denominator,source_ref\r\nLC-EMP-01,2026,,412,500,HR extract 2026-12-31\r\n";

// ---------------------------------------------------------------------------
// Regulatory change
// ---------------------------------------------------------------------------
export const CHANGE_STATUS_LABEL: Record<string, string> = { assessing: "Assessing applicability", implementing: "Implementing", closed: "Closed (ready)", not_applicable: "Not applicable" };
export const IMPACT_REVIEW_LABEL: Record<string, string> = { pending: "To review", updated: "Obligation updated", no_change: "No change needed", retired: "Obligation retired" };
export const CHANGE_ACTION_STATUS_LABEL: Record<string, string> = { open: "Open", done: "Done — to verify", verified: "Verified", cancelled: "Cancelled" };

/** What still blocks closure (CMP-CHG-005). */
export function closureBlockers(c: { status: string }, impacts: { review: string }[], actions: { status: string }[]): string[] {
  if (c.status !== "implementing") return [];
  const out: string[] = [];
  const pending = impacts.filter((i) => i.review === "pending").length;
  const open = actions.filter((a) => !["verified", "cancelled"].includes(a.status)).length;
  if (pending) out.push(`${pending} affected obligation${pending === 1 ? "" : "s"} to review`);
  if (open) out.push(`${open} action${open === 1 ? "" : "s"} not yet verified`);
  return out;
}
