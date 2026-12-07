/**
 * MyLegal money (specification §07–09). Pure helpers: labels, currency
 * conversion with a documented rate (FIN-04), fee variance (actual plus
 * commitments less budget, COU-02), and the "latest approved" figures that
 * reports use. Nothing here nets a claim against a counterclaim.
 */

export const COST_KIND_LABEL: Record<string, string> = {
  fee_invoice: "Counsel fee invoice",
  commitment: "Commitment (engaged, not invoiced)",
  court_fee: "Court / filing fee",
  expense: "Other expense",
  award_paid: "Award paid by the company",
  award_received: "Award received",
  settlement_paid: "Settlement paid",
  settlement_received: "Settlement received",
  recovery: "Recovery",
  arbitration_advance: "Arbitration advance on costs (institution)",
  arbitrator_fee: "Arbitrator fee",
};
/** Money leaving the company. Commitments are spend-to-come, not yet paid. */
export const OUTFLOW = new Set(["fee_invoice", "court_fee", "expense", "award_paid", "settlement_paid", "arbitration_advance", "arbitrator_fee"]);
export const SPEND_KINDS = new Set(["fee_invoice", "commitment", "court_fee", "expense", "arbitration_advance", "arbitrator_fee"]);

export const CONTINGENT_LABEL: Record<string, string> = { none: "Not a contingent liability", disclosed: "Contingent liability — disclose", remote: "Remote — no disclosure" };
export const DECISION_TYPE_LABEL: Record<string, string> = { judgment: "Judgment", order: "Order", award: "Arbitral award", ruling: "Ruling", dismissal: "Dismissal", other: "Other" };
export const OUTCOME_LABEL: Record<string, string> = { favourable: "Favourable", unfavourable: "Unfavourable", partial: "Partly favourable", neutral: "Neutral / procedural" };
export const FINALITY_LABEL: Record<string, string> = { not_final: "Not final (appeal time running)", appealed: "Appealed", final: "Final" };
export const SETTLEMENT_DIRECTION_LABEL: Record<string, string> = { company_pays: "Company pays", company_receives: "Company receives", non_monetary: "Non-monetary" };
export const SETTLEMENT_STATUS_LABEL: Record<string, string> = { proposed: "Proposed — awaiting decision", approved: "Approved", rejected: "Rejected", signed: "Signed", withdrawn: "Withdrawn", expired: "Expired" };
export const OBLIGATION_KIND_LABEL: Record<string, string> = { payment_out: "Payment by the company", payment_in: "Payment to the company", enforcement: "Enforcement step", undertaking: "Undertaking", other: "Other" };
export const CONFLICT_LABEL: Record<string, string> = { pending: "Conflict check pending", cleared: "Conflict cleared", conflict: "CONFLICT declared" };

export function money(amount: number | null | undefined, currency: string | null | undefined): string {
  if (amount == null || !currency) return "—";
  return `${new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(amount)} ${currency}`;
}

export interface Fx {
  currency: string;
  fx_rate: number | null;
}

/** Amount in the base currency, or null when a foreign amount has no documented rate. */
export function toBase(amount: number, r: Fx, base: string): number | null {
  if (r.currency === base) return amount;
  return r.fx_rate ? Math.round(amount * r.fx_rate * 100) / 100 : null;
}

/** Sum in base currency; reports how many amounts could not be converted. */
export function sumBase<T extends Fx>(rows: T[], amountOf: (r: T) => number, base: string): { total: number; unconverted: number } {
  let total = 0;
  let unconverted = 0;
  for (const r of rows) {
    const v = toBase(amountOf(r), r, base);
    if (v == null) unconverted++;
    else total += v;
  }
  return { total: Math.round(total * 100) / 100, unconverted };
}

export interface CostLike extends Fx {
  kind: string;
  amount: number;
  engagement_id: string | null;
}

/** COU-02: actual + commitments − approved budget (positive = over budget). Null without a budget. */
export function feeVariance(budget: number | null, costs: CostLike[], base: string, engagementId?: string) {
  const own = costs.filter((c) => SPEND_KINDS.has(c.kind) && (!engagementId || c.engagement_id === engagementId));
  const actual = sumBase(own.filter((c) => c.kind !== "commitment"), (c) => c.amount, base);
  const committed = sumBase(own.filter((c) => c.kind === "commitment"), (c) => c.amount, base);
  return {
    actual: actual.total,
    committed: committed.total,
    variance: budget == null ? null : Math.round((actual.total + committed.total - budget) * 100) / 100,
    unconverted: actual.unconverted + committed.unconverted,
  };
}

/** The latest approved record (by its own date, then approval time). */
export function latestApproved<T extends { status: string; approved_at: string | null }>(rows: T[], dateOf: (r: T) => string): T | null {
  return (
    rows
      .filter((r) => r.status === "approved")
      .sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || (b.approved_at ?? "").localeCompare(a.approved_at ?? ""))[0] ?? null
  );
}

/** COU-01: an engagement past its end date, or ended, is flagged. */
export function engagementExpired(e: { end_date: string | null; status: string }, today: string): boolean {
  return e.status === "ended" || (!!e.end_date && e.end_date < today);
}

export const ISO_CURRENCY = /^[A-Z]{3}$/;
