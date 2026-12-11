// MyCompliance domain registers (stage 4a): labels, per-domain fields and pure rules.

export const DOMAINS = ["jv", "finance", "hse", "third_party", "equipment"] as const;
export type Domain = (typeof DOMAINS)[number];
export const isDomain = (s: string): s is Domain => (DOMAINS as readonly string[]).includes(s);

export const DOMAIN_LABEL: Record<Domain, string> = {
  jv: "Partner & JV compliance",
  finance: "Tax, customs & financial compliance",
  hse: "HSE & environmental compliance",
  third_party: "Third-party & contractor compliance",
  equipment: "Operational & equipment compliance",
};

export const DOMAIN_INTRO: Record<Domain, string> = {
  jv: "Approved partner obligations, work program and budget approvals, cash-call deadlines, partner audits and committee resolutions. Restricted partner information opens only to cleared readers; reports show outstanding commitments without it.",
  finance: "Declarations, payments, tax certificates, temporary imports, exemptions, guarantees and tax audit requests. Fulfilment is tracked against the approved receipt and the SUN reference; nothing is posted or calculated here.",
  hse: "Required submissions, permit conditions, monitoring (waste, emissions, discharges), emergency exercises and inspections. Enablon remains authoritative for incidents; reference them here rather than duplicating them.",
  third_party: "Due diligence, prequalification, insurance, certifications, approved sanctions screening outcomes and contractor HSE / local content commitments. Missing or expired mandatory evidence flags the contractor for authorized review; nothing is sanctioned automatically.",
  equipment: "Required inspections, certifications, calibration and safety-critical tests by equipment. Ultimo remains the work-order system; an overdue certificate raises a compliance exception.",
};

export const KIND_LABEL: Record<Domain, Record<string, string>> = {
  jv: {
    partner_obligation: "Partner obligation",
    wp_budget_approval: "Work program & budget approval",
    cash_call: "Cash call deadline / reporting",
    partner_audit: "Partner audit commitment",
    partner_report: "Partner report",
    committee_resolution: "Committee resolution",
  },
  finance: {
    declaration: "Tax / customs declaration",
    payment: "Payment",
    tax_certificate: "Tax certificate",
    temporary_import: "Temporary import",
    exemption: "Exemption",
    guarantee: "Guarantee / bond",
    audit_request: "Tax / customs audit request",
  },
  hse: {
    submission: "Required submission",
    permit_condition: "Permit condition",
    monitoring: "Monitoring (waste, emissions, discharge)",
    emergency_exercise: "Emergency exercise",
    inspection: "Inspection (Enablon reference)",
  },
  third_party: {
    due_diligence: "Due diligence",
    prequalification: "Prequalification",
    insurance: "Insurance",
    certification: "Certification",
    sanctions_screening: "Sanctions screening",
    hse_commitment: "Contractor HSE commitment",
    local_content_commitment: "Contractor local content commitment",
  },
  equipment: {
    inspection: "Required inspection",
    certification: "Certificate",
    calibration: "Calibration",
    safety_test: "Safety-critical test",
  },
};

export const DEFAULT_SYSTEM: Record<Domain, string> = { jv: "SUN", finance: "SUN", hse: "Enablon", third_party: "GPP", equipment: "Ultimo" };

/** Words that change by domain: who the counterparty is, what the reference is. */
export const DOMAIN_WORDS: Record<Domain, { counterparty: string; counterpartyRef: string; agreement: string; externalRef: string }> = {
  jv: { counterparty: "Partner", counterpartyRef: "Partner code", agreement: "Agreement (JOA, committee)", externalRef: "Accounting reference" },
  finance: { counterparty: "Authority", counterpartyRef: "Taxpayer / customs number", agreement: "Declaration / form", externalRef: "SUN or payment reference" },
  hse: { counterparty: "Authority", counterpartyRef: "Authority reference", agreement: "Permit / plan", externalRef: "Enablon reference" },
  third_party: { counterparty: "Contractor / supplier", counterpartyRef: "Vendor number", agreement: "Contract", externalRef: "Proactis / GPP reference" },
  equipment: { counterparty: "Certifying body", counterpartyRef: "Certificate number", agreement: "Standard / regulation", externalRef: "Ultimo / integrity reference" },
};

export const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  submitted: "Awaiting verification",
  verified: "Verified",
  cancelled: "Cancelled",
  superseded: "Superseded (renewed)",
};
export const FLAG_LABEL: Record<string, string> = {
  expired_evidence: "Review: evidence missing / expired",
  conditional: "Conditional",
  non_compliant: "Non-compliant",
};
export const OUTCOME_LABEL: Record<string, string> = { pending: "Pending", clear: "Clear", conditional: "Conditional — approved with restrictions", non_compliant: "Not approved" };
export const SYSTEMS = ["SUN", "Enablon", "Ultimo", "GPP", "EnergySys", "HR", "other"];

export type ItemFlag = "overdue" | "expired" | "due_soon" | "expiring" | "awaiting" | "ok" | "closed";
export const ITEM_FLAG_LABEL: Record<ItemFlag, string> = {
  overdue: "Overdue",
  expired: "Expired",
  due_soon: "Due soon",
  expiring: "Expiring soon",
  awaiting: "Awaiting verification",
  ok: "In order",
  closed: "Closed",
};
export const ITEM_FLAG_TONE: Record<ItemFlag, string> = {
  overdue: "font-semibold text-red-800",
  expired: "font-semibold text-red-800",
  due_soon: "text-amber-800",
  expiring: "text-amber-800",
  awaiting: "text-blue-800",
  ok: "text-green-800",
  closed: "text-muted-foreground",
};

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export interface ItemLike {
  status: string;
  due_date: string | null;
  expiry_date: string | null;
}

/** Where an item stands today: open items by their due date, verified ones by their validity. */
export function itemFlag(r: ItemLike, today: string, soonDays = 30): ItemFlag {
  if (r.status === "cancelled" || r.status === "superseded") return "closed";
  if (r.expiry_date && r.expiry_date < today) return "expired";
  if (r.status === "open" && r.due_date && r.due_date < today) return "overdue";
  if (r.status === "submitted") return "awaiting";
  if (r.status === "open" && r.due_date && r.due_date <= addDays(today, soonDays)) return "due_soon";
  if (r.expiry_date && r.expiry_date <= addDays(today, soonDays)) return "expiring";
  return "ok";
}

export type Standing = "non_compliant" | "review" | "conditional" | "incomplete" | "compliant";
export const STANDING_LABEL: Record<Standing, string> = {
  non_compliant: "Non-compliant",
  review: "For review",
  conditional: "Conditional",
  incomplete: "Evidence pending",
  compliant: "Compliant",
};
export const STANDING_TONE: Record<Standing, string> = {
  non_compliant: "border-red-300 bg-red-50 text-red-900",
  review: "border-amber-300 bg-amber-50 text-amber-900",
  conditional: "border-yellow-300 bg-yellow-50 text-yellow-900",
  incomplete: "border-blue-300 bg-blue-50 text-blue-900",
  compliant: "border-green-300 bg-green-50 text-green-900",
};

export interface StandingItem extends ItemLike {
  counterparty: string | null;
  mandatory: boolean;
  review_flag: string | null;
  outcome: string | null;
}

/**
 * A contractor's overall standing (CMP-TPR-005), worst first: a manager's
 * non-compliant flag or a failed screening; evidence flagged for review; a
 * conditional decision; mandatory evidence not yet verified; otherwise compliant.
 * It is a status for review, never a sanction.
 */
export function standingOf(items: StandingItem[], today: string): Standing {
  const live = items.filter((i) => i.status !== "cancelled" && i.status !== "superseded");
  if (live.some((i) => i.review_flag === "non_compliant" || i.outcome === "non_compliant")) return "non_compliant";
  if (live.some((i) => i.review_flag === "expired_evidence" || (i.mandatory && !!i.expiry_date && i.expiry_date < today))) return "review";
  if (live.some((i) => i.review_flag === "conditional" || i.outcome === "conditional")) return "conditional";
  if (live.some((i) => i.mandatory && i.status !== "verified")) return "incomplete";
  return "compliant";
}

/** Group items by counterparty with their standing; items without one are left out. */
export function standingByCounterparty<T extends StandingItem>(items: T[], today: string): { name: string; standing: Standing; items: T[] }[] {
  const by = new Map<string, T[]>();
  for (const i of items) {
    const k = (i.counterparty ?? "").trim();
    if (!k) continue;
    by.set(k, [...(by.get(k) ?? []), i]);
  }
  const order: Standing[] = ["non_compliant", "review", "conditional", "incomplete", "compliant"];
  return [...by.entries()]
    .map(([name, list]) => ({ name, standing: standingOf(list, today), items: list }))
    .sort((a, b) => order.indexOf(a.standing) - order.indexOf(b.standing) || a.name.localeCompare(b.name));
}

/** How old the external status is (CMP-OPS-005): null when never imported. */
export function freshnessDays(asOf: string | null, today: string): number | null {
  if (!asOf) return null;
  return Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${asOf}T12:00:00Z`)) / 86_400_000);
}
