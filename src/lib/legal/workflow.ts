/**
 * MyLegal vocabulary and case lifecycle (specification §03–04). Pure: the
 * database enforces the same rules (stage moves need a reason, closure needs
 * the checklist or a Legal Manager's exception, reopening needs authority).
 */

export type Stage = "intake" | "assessment" | "counsel" | "preparation" | "proceedings" | "decision" | "appeal" | "enforcement" | "closed";
export const STAGES: Stage[] = ["intake", "assessment", "counsel", "preparation", "proceedings", "decision", "appeal", "enforcement", "closed"];
export const OPEN_STAGES = STAGES.filter((s) => s !== "closed") as Exclude<Stage, "closed">[];
export const STAGE_LABEL: Record<Stage, string> = {
  intake: "Registration",
  assessment: "Legal assessment",
  counsel: "Counsel appointment",
  preparation: "Preparation",
  proceedings: "Court proceedings",
  decision: "Decision / settlement",
  appeal: "Appeal",
  enforcement: "Final resolution",
  closed: "Closed & archived",
};
/** What each stage covers (shown on the lifecycle). */
export const STAGE_HINT: Record<Stage, string> = {
  intake: "Case file created, parties identified, responsibility assigned",
  assessment: "Legal grounds, exposure and strategy",
  counsel: "Internal officer and external lawyer",
  preparation: "Documents, evidence and submissions",
  proceedings: "Hearings, adjournments and procedural deadlines",
  decision: "Judgment or settlement, money and obligations",
  appeal: "Appeal proceedings and new deadlines",
  enforcement: "Enforcement, payment, recovery",
  closed: "Archived with outcome and lessons learned",
};

/** Lifecycle per kind of case (configured in MyLegal settings). */
export interface LifecycleConfig { stages: string[]; labels: Record<string, string> }
export type Lifecycles = Record<string, LifecycleConfig>;
export const DEFAULT_LIFECYCLE: string[] = OPEN_STAGES;

/** The open stages of a kind of case, in canonical order, with their display names. */
export function lifecycleOf(cfg: Lifecycles | null | undefined, type: string): { stage: Exclude<Stage, "closed">; label: string }[] {
  const c = cfg?.[type];
  const chosen = new Set(c?.stages?.length ? c.stages : DEFAULT_LIFECYCLE);
  return OPEN_STAGES.filter((s) => chosen.has(s)).map((s) => ({ stage: s, label: c?.labels?.[s]?.trim() || STAGE_LABEL[s] }));
}

export function stageLabel(cfg: Lifecycles | null | undefined, type: string, stage: Stage): string {
  if (stage === "closed") return STAGE_LABEL.closed;
  return cfg?.[type]?.labels?.[stage]?.trim() || STAGE_LABEL[stage];
}

/** Clean a lifecycle configuration coming from the settings form. */
export function normaliseLifecycles(input: unknown, types: string[]): Lifecycles | null {
  if (!input || typeof input !== "object") return null;
  const out: Lifecycles = {};
  for (const t of types) {
    const raw = (input as Record<string, { stages?: unknown; labels?: unknown }>)[t];
    const stages = Array.isArray(raw?.stages) ? OPEN_STAGES.filter((s) => (raw!.stages as unknown[]).includes(s)) : [...OPEN_STAGES];
    if (!stages.includes("intake")) stages.unshift("intake");
    const labels: Record<string, string> = {};
    if (raw?.labels && typeof raw.labels === "object") {
      for (const [k, v] of Object.entries(raw.labels as Record<string, unknown>)) {
        if ((OPEN_STAGES as string[]).includes(k) && typeof v === "string" && v.trim() && v.trim() !== STAGE_LABEL[k as Stage]) labels[k] = v.trim().slice(0, 60);
      }
    }
    out[t] = { stages, labels };
  }
  return out;
}

export const MATTER_TYPE_LABEL: Record<string, string> = {
  pre_litigation: "Pre-litigation dispute",
  litigation: "Litigation",
  arbitration: "Arbitration",
  administrative: "Administrative / regulatory",
  other: "Other",
};

export const POSITION_LABEL: Record<string, string> = {
  claimant: "Claimant",
  defendant: "Defendant",
  third_party: "Third party",
  applicant: "Applicant",
  respondent: "Respondent",
  other: "Other",
};

export const PARTY_ROLE_LABEL: Record<string, string> = {
  claimant: "Claimant",
  defendant: "Defendant",
  third_party: "Third party",
  applicant: "Applicant",
  respondent: "Respondent",
  intervener: "Intervener",
  witness: "Witness",
  other: "Other",
};

export const PARTY_KIND_LABEL: Record<string, string> = { company: "Company", individual: "Individual", government: "Government body", union: "Union", other: "Other" };

export type Risk = "low" | "medium" | "high" | "critical";
export const RISK_LABEL: Record<Risk, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
export const RISK_TONE: Record<Risk, string> = {
  low: "bg-green-100 text-green-900",
  medium: "bg-amber-100 text-amber-900",
  high: "bg-orange-200 text-orange-950",
  critical: "bg-red-200 text-red-950",
};

export type Confidentiality = "internal" | "confidential" | "restricted";
export const CONFIDENTIALITY_LABEL: Record<Confidentiality, string> = {
  internal: "Internal",
  confidential: "Confidential",
  restricted: "Restricted (named people only)",
};

export const PROCEEDING_KIND_LABEL: Record<string, string> = {
  first_instance: "First instance",
  appeal: "Appeal",
  cassation: "Supreme Court / cassation",
  arbitration: "Arbitration",
  summary: "Summary / urgent (référé)",
  enforcement: "Enforcement",
  administrative: "Administrative",
  other: "Other",
};
export const PROCEEDING_STATUS_LABEL: Record<string, string> = { pending: "Pending", decided: "Decided", withdrawn: "Withdrawn", closed: "Closed" };
export const OUR_ROLE_LABEL: Record<string, string> = { ...POSITION_LABEL, appellant: "Appellant" };

export const CHRONO_KIND_LABEL: Record<string, string> = {
  note: "Note",
  event: "Event",
  decision: "Decision",
  correspondence: "Correspondence",
  stage: "Stage change",
  closure: "Closure",
  reopen: "Reopened",
  task: "Task",
};
export const MANUAL_CHRONO_KINDS = ["note", "event", "decision", "correspondence"] as const;

export const LINK_LABEL: Record<string, string> = {
  related: "Related to",
  converted_from: "Converted from (pre-litigation)",
  consolidated_with: "Consolidated with",
  counterclaim_of: "Counterclaim of",
};

/** CAS-03: what Legal confirms before closing. Open tasks and pending proceedings are counted automatically. */
export const CLOSURE_ITEMS = [
  { key: "obligations", label: "No open obligations remain (payments, undertakings, enforcement)" },
  { key: "appeal", label: "Appeal status confirmed: no appeal pending or time limit expired" },
  { key: "finance", label: "Finance reconciliation done (fees, awards, settlements)" },
  { key: "retention", label: "Retention and legal hold reviewed for the file" },
] as const;
export type ClosureKey = (typeof CLOSURE_ITEMS)[number]["key"];

export interface ClosureCheck {
  complete: boolean;
  /** Plain-language blockers. */
  blockers: string[];
}

export function closureCheck(c: { checklist: Partial<Record<ClosureKey, boolean>>; openTasks: number; pendingProceedings: number }): ClosureCheck {
  const blockers: string[] = [];
  if (c.openTasks > 0) blockers.push(`${c.openTasks} open task${c.openTasks === 1 ? "" : "s"}`);
  if (c.pendingProceedings > 0) blockers.push(`${c.pendingProceedings} proceeding${c.pendingProceedings === 1 ? "" : "s"} still pending`);
  for (const i of CLOSURE_ITEMS) if (!c.checklist[i.key]) blockers.push(`not confirmed: ${i.label.toLowerCase()}`);
  return { complete: blockers.length === 0, blockers };
}

/** Is a matter's review overdue (Timely reviews indicator)? */
export function reviewDue(lastReviewed: string | null, intake: string, months: number, today: string): boolean {
  const base = lastReviewed ?? intake;
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10) < today;
}

export interface MatterLike {
  ref: string;
  title: string;
  matter_type: string;
  category: string;
  stage: Stage;
  risk_rating: Risk;
  officer_id: string;
  officer_name: string;
  court: string | null;
  external_ref: string | null;
  confidentiality: Confidentiality;
  department: string | null;
  parties?: string[];
}

/** Register filters, shared by the page and its export. Pure. */
export function filterMatters<T extends MatterLike>(list: T[], sp: Record<string, string | undefined>, me: string): T[] {
  const q = (sp.q ?? "").trim().toLowerCase();
  const status = sp.status ?? "open";
  return list.filter((m) => {
    if (sp.view === "mine" && m.officer_id !== me) return false;
    if (status === "open" ? m.stage === "closed" : status !== "all" && m.stage !== status) return false;
    if (sp.type && m.matter_type !== sp.type) return false;
    if (sp.category && m.category !== sp.category) return false;
    if (sp.risk && m.risk_rating !== sp.risk) return false;
    if (sp.dept && m.department !== sp.dept) return false;
    if (q && ![m.ref, m.title, m.court, m.external_ref, m.officer_name, ...(m.parties ?? [])].some((v) => v?.toLowerCase().includes(q))) return false;
    return true;
  });
}

/** LIT-01: a possible duplicate — same court reference, or same counterparty and category among open matters. */
export function possibleDuplicates<T extends MatterLike & { id: string }>(list: T[], draft: { externalRef?: string; category?: string; party?: string }): T[] {
  const ref = draft.externalRef?.trim().toLowerCase();
  const party = draft.party?.trim().toLowerCase();
  return list.filter(
    (m) =>
      (!!ref && m.external_ref?.trim().toLowerCase() === ref) ||
      (!!party && m.stage !== "closed" && m.category === draft.category && (m.parties ?? []).some((p) => p.toLowerCase() === party)),
  );
}
