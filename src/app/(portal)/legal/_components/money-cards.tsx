import type { Firm, LegalDocument, MatterMoney } from "@/lib/legal/data";
import {
  CONFLICT_LABEL,
  CONTINGENT_LABEL,
  COST_KIND_LABEL,
  DECISION_TYPE_LABEL,
  engagementExpired,
  feeVariance,
  FINALITY_LABEL,
  latestApproved,
  money,
  OBLIGATION_KIND_LABEL,
  OUTCOME_LABEL,
  SETTLEMENT_DIRECTION_LABEL,
  SETTLEMENT_STATUS_LABEL,
} from "@/lib/legal/finance";
import { Card, fmtDate, fmtDateTime } from "./ui";
import { DecideButtons, DecisionFinality, EngagementEdit, Expand, ObligationDone, RecordForm, RemoveDraft, SettlementActions } from "./finance-forms";

export interface MoneyFlags {
  userId: string;
  canEdit: boolean;
  financeVisible: boolean;
  exposureApprove: boolean;
  financeApprove: boolean;
  settlementApprove: boolean;
}

const pill = (text: string, tone: string) => <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>;
const DRAFT = "border border-amber-400 bg-amber-50 text-amber-900";
const OK = "bg-green-100 text-green-900";

/** FIN-01/02/04: Legal's exposure and Finance's provision, side by side, never netted. */
export function ExposureCard({ m, matterId, f, base }: { m: MatterMoney; matterId: string; f: MoneyFlags; base: string }) {
  const exp = latestApproved(m.exposures, (e) => e.assessed_on);
  const prov = latestApproved(m.provisions, (p) => p.review_date);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Card title="Financial exposure & provisions">
      <div className="mb-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">Latest approved Legal exposure</p>
          {exp ? (
            <>
              <p className="mt-1 text-lg font-semibold">{money(exp.base_amount, exp.currency)} <span className="text-xs font-normal text-muted-foreground">base</span></p>
              <p className="text-xs">Range {money(exp.low_amount, exp.currency)} – {money(exp.high_amount, exp.currency)}{exp.probability_pct != null ? ` · probability ${exp.probability_pct}% (analysis only)` : ""}</p>
              <p className="text-xs text-muted-foreground">Claim {money(exp.claim_amount, exp.currency)} · counterclaim {money(exp.counterclaim_amount, exp.currency)} (not netted) · assessed {fmtDate(exp.assessed_on)}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">None approved yet.</p>
          )}
        </div>
        <div className="rounded-md border p-3">
          <p className="text-xs text-muted-foreground">Latest Finance-approved provision</p>
          {prov ? (
            <>
              <p className="mt-1 text-lg font-semibold">{money(prov.provision_amount, prov.currency)}</p>
              <p className="text-xs">{CONTINGENT_LABEL[prov.contingent]}{prov.accounting_ref ? ` · ref ${prov.accounting_ref}` : ""} · reviewed {fmtDate(prov.review_date)}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">None approved yet.</p>
          )}
        </div>
      </div>
      <details className="text-sm" open={m.exposures.some((e) => e.status === "draft") || m.provisions.some((p) => p.status === "draft")}>
        <summary className="cursor-pointer text-xs text-muted-foreground">All assessments and reviews · {m.exposures.length + m.provisions.length}</summary>
        <ul className="mt-2 divide-y">
          {m.exposures.map((e) => (
            <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0 text-xs">
                <p className="text-sm font-medium">Exposure {fmtDate(e.assessed_on)} · {money(e.low_amount, e.currency)} / {money(e.base_amount, e.currency)} / {money(e.high_amount, e.currency)}</p>
                <p className="text-muted-foreground">Claim {money(e.claim_amount, e.currency)} · counterclaim {money(e.counterclaim_amount, e.currency)}{e.fx_rate ? ` · rate ${e.fx_rate} (${fmtDate(e.fx_date)}, ${e.fx_source})` : ""}</p>
                <p>{e.rationale}</p>
                <p className="text-muted-foreground">By {e.assessed_by_name}{e.approved_by_name ? ` · approved by ${e.approved_by_name} ${fmtDateTime(e.approved_at!)}` : ""}</p>
              </div>
              <span className="flex flex-wrap items-center gap-2">
                {e.status === "approved" ? pill("Approved", OK) : pill("Draft", DRAFT)}
                {e.status === "draft" && f.exposureApprove && e.assessed_by !== f.userId && <DecideButtons kind="exposure" id={e.id} matterId={matterId} />}
                {e.status === "draft" && e.assessed_by === f.userId && <RemoveDraft kind="exposure" id={e.id} matterId={matterId} />}
              </span>
            </li>
          ))}
          {m.provisions.map((p) => (
            <li key={p.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0 text-xs">
                <p className="text-sm font-medium">Provision {fmtDate(p.review_date)} · {money(p.provision_amount, p.currency)} · {CONTINGENT_LABEL[p.contingent]}</p>
                <p>{p.rationale}</p>
                <p className="text-muted-foreground">Prepared by {p.prepared_by_name}{p.approved_by_name ? ` · approved by ${p.approved_by_name} ${fmtDateTime(p.approved_at!)}` : ""}</p>
              </div>
              <span className="flex flex-wrap items-center gap-2">
                {p.status === "approved" ? pill("Finance-approved", OK) : pill("Draft", DRAFT)}
                {p.status === "draft" && f.financeApprove && p.prepared_by !== f.userId && <DecideButtons kind="provision" id={p.id} matterId={matterId} />}
                {p.status === "draft" && p.prepared_by === f.userId && <RemoveDraft kind="provision" id={p.id} matterId={matterId} />}
              </span>
            </li>
          ))}
        </ul>
      </details>
      {f.canEdit && (
        <Expand label="+ New exposure assessment (Legal)">
          <RecordForm
            kind="exposure"
            matterId={matterId}
            baseCurrency={base}
            submit="Save draft assessment"
            initial={{ assessed_on: today, currency: base, claim_amount: "", counterclaim_amount: "", low_amount: "", base_amount: "", high_amount: "", probability_pct: "", rationale: "" }}
            fields={[
              { name: "assessed_on", label: "Assessment date", type: "date" },
              { name: "currency", label: "Currency (ISO)" },
              { name: "claim_amount", label: "Claim amount", type: "number" },
              { name: "counterclaim_amount", label: "Counterclaim amount", type: "number" },
              { name: "low_amount", label: "Exposure — low", type: "number" },
              { name: "base_amount", label: "Exposure — base", type: "number" },
              { name: "high_amount", label: "Exposure — high", type: "number" },
              { name: "probability_pct", label: "Probability % (optional analysis)", type: "number" },
              { name: "rationale", label: "Rationale", type: "textarea" },
            ]}
          />
          <p className="mt-1 text-xs text-muted-foreground">Approved by someone other than you with Legal approval authority. A probability-weighted figure is analysis, not an accounting provision.</p>
        </Expand>
      )}
      {(f.canEdit || f.financeApprove) && (
        <Expand label="+ New provision review (for Finance approval)">
          <RecordForm
            kind="provision"
            matterId={matterId}
            baseCurrency={base}
            submit="Save draft provision"
            initial={{ review_date: today, currency: base, provision_amount: "", contingent: "none", accounting_ref: "", rationale: "" }}
            fields={[
              { name: "review_date", label: "Review date", type: "date" },
              { name: "currency", label: "Currency (ISO)" },
              { name: "provision_amount", label: "Provision amount", type: "number" },
              { name: "contingent", label: "Contingent liability", type: "select", options: CONTINGENT_LABEL },
              { name: "accounting_ref", label: "Accounting assessment reference" },
              { name: "rationale", label: "Accounting assessment", type: "textarea" },
            ]}
          />
          <p className="mt-1 text-xs text-muted-foreground">Only a Finance approver other than the preparer can approve accounting values.</p>
        </Expand>
      )}
    </Card>
  );
}

/** COU-01/02/03 + FIN-03: engaged firms, budgets and every cost with its ledger reference. */
export function CounselCard({ m, matterId, f, base, firms }: { m: MatterMoney; matterId: string; f: MoneyFlags; base: string; firms: Firm[] }) {
  const today = new Date().toISOString().slice(0, 10);
  const totalVar = feeVariance(m.engagements.reduce((s, e) => s + (e.currency === base ? e.budget_amount ?? 0 : 0), 0) || null, m.costs, base);
  return (
    <Card title={`External counsel & costs · spend ${money(totalVar.actual, base)} + committed ${money(totalVar.committed, base)}`}>
      <ul className="mb-3 divide-y text-sm">
        {m.engagements.map((e) => {
          const v = feeVariance(e.budget_amount, m.costs, base, e.id);
          const expired = engagementExpired(e, today);
          return (
            <li key={e.id} className="py-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{e.firm_name}{e.lead_counsel ? ` · ${e.lead_counsel}` : ""}</p>
                  <p className="text-xs text-muted-foreground">
                    {fmtDate(e.start_date)} – {e.end_date ? fmtDate(e.end_date) : "open-ended"} · budget {money(e.budget_amount, e.currency)}{e.fee_cap ? ` · cap ${money(e.fee_cap, e.currency)}` : ""}
                    {" · "}actual {money(v.actual, base)} + committed {money(v.committed, base)}
                    {v.variance != null && <strong className={v.variance > 0 ? " text-red-800" : " text-green-800"}> · variance {v.variance > 0 ? "+" : ""}{money(v.variance, base)}</strong>}
                    {v.unconverted ? ` · ${v.unconverted} amount(s) without exchange rate` : ""}
                  </p>
                  {e.terms && <p className="text-xs">{e.terms}</p>}
                  {e.evaluation && <p className="text-xs">Evaluation{e.rating ? ` ${e.rating}/5` : ""}: {e.evaluation}</p>}
                </div>
                <span className="flex flex-wrap gap-1.5">
                  {expired && pill(e.status === "ended" ? "Ended" : "EXPIRED engagement", e.status === "ended" ? "border" : "bg-red-200 text-red-950")}
                  {pill(CONFLICT_LABEL[e.conflict_status], e.conflict_status === "cleared" ? OK : e.conflict_status === "conflict" ? "bg-red-200 text-red-950" : DRAFT)}
                </span>
              </div>
              {f.canEdit && <EngagementEdit e={e} matterId={matterId} />}
            </li>
          );
        })}
        {m.engagements.length === 0 && <li className="py-1.5 text-muted-foreground">No external firm engaged.</li>}
      </ul>
      {f.canEdit && (
        <Expand label="+ Engage a firm">
          {firms.length ? (
            <RecordForm
              kind="engagement"
              matterId={matterId}
              baseCurrency={base}
              fxFields={false}
              submit="Record engagement"
              initial={{ firm_id: firms[0]?.id ?? "", lead_counsel: "", start_date: today, end_date: "", currency: base, budget_amount: "", fee_cap: "", conflict_status: "pending", terms: "" }}
              fields={[
                { name: "firm_id", label: "Firm", type: "select", options: Object.fromEntries(firms.filter((x) => x.active).map((x) => [x.id, x.name + (x.conflict_declared ? " (conflict declared)" : "")])) },
                { name: "lead_counsel", label: "Lead counsel" },
                { name: "start_date", label: "Start", type: "date" },
                { name: "end_date", label: "End (validity)", type: "date" },
                { name: "currency", label: "Currency (ISO)" },
                { name: "budget_amount", label: "Approved budget", type: "number" },
                { name: "fee_cap", label: "Fee cap", type: "number" },
                { name: "conflict_status", label: "Conflict check", type: "select", options: CONFLICT_LABEL },
                { name: "terms", label: "Engagement terms", type: "textarea" },
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Add the firm in External counsel first.</p>
          )}
        </Expand>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-1.5 font-medium">Date</th>
              <th scope="col" className="py-1.5 font-medium">Type</th>
              <th scope="col" className="py-1.5 text-right font-medium">Amount</th>
              <th scope="col" className="py-1.5 font-medium">Ledger (SUN) ref</th>
              <th scope="col" className="py-1.5 font-medium">Reconciliation</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {m.costs.map((c) => (
              <tr key={c.id} className="align-top">
                <td className="py-1.5 text-xs">{fmtDate(c.txn_date)}</td>
                <td className="py-1.5 text-xs">{COST_KIND_LABEL[c.kind]}{c.description ? <span className="block text-muted-foreground">{c.description}</span> : null}</td>
                <td className="py-1.5 text-right text-xs tabular-nums">{money(c.amount, c.currency)}{c.fx_rate ? <span className="block text-muted-foreground">@ {c.fx_rate} ({fmtDate(c.fx_date)})</span> : null}</td>
                <td className="py-1.5 font-mono text-xs">{c.ledger_ref ?? "—"}</td>
                <td className="py-1.5 text-xs">
                  {c.reconciled_at ? (
                    pill(`Reconciled · ${c.reconciled_by_name}`, OK)
                  ) : (
                    <span className="flex flex-wrap items-center gap-2">
                      {pill("Not reconciled", DRAFT)}
                      {f.financeApprove && c.ledger_ref && <DecideButtons kind="cost" id={c.id} matterId={matterId} approveText="Reconcile" />}
                      {c.created_by === f.userId && <RemoveDraft kind="cost" id={c.id} matterId={matterId} />}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {m.costs.length === 0 && <tr><td colSpan={5} className="py-2 text-muted-foreground">No cost recorded.</td></tr>}
          </tbody>
        </table>
      </div>
      {(f.canEdit || f.financeApprove) && (
        <Expand label="+ Record a cost, award, settlement payment or recovery">
          <RecordForm
            kind="cost"
            matterId={matterId}
            baseCurrency={base}
            submit="Record"
            initial={{ kind: "fee_invoice", engagement_id: "", txn_date: today, currency: base, amount: "", ledger_ref: "", description: "" }}
            fields={[
              { name: "kind", label: "Type", type: "select", options: COST_KIND_LABEL },
              { name: "engagement_id", label: "Firm engagement", type: "select", options: { "": "—", ...Object.fromEntries(m.engagements.map((e) => [e.id, e.firm_name])) } },
              { name: "txn_date", label: "Date", type: "date" },
              { name: "currency", label: "Currency (ISO)" },
              { name: "amount", label: "Amount", type: "number" },
              { name: "ledger_ref", label: "Ledger (SUN) reference" },
              { name: "description", label: "Description", wide: true },
            ]}
          />
          <p className="mt-1 text-xs text-muted-foreground">MyLegal never writes to the ledger. A ledger reference can be recorded only once, so the same transaction is never counted twice; Finance reconciles.</p>
        </Expand>
      )}
    </Card>
  );
}

/** DIS-01..05: decisions, settlements and what must still happen until reconciled. */
export function DisputeCard({ m, matterId, f, base, proceedings, documents }: { m: MatterMoney; matterId: string; f: MoneyFlags; base: string; proceedings: { id: string; label: string }[]; documents: LegalDocument[] }) {
  const today = new Date().toISOString().slice(0, 10);
  const open = m.obligations.filter((o) => !o.reconciled_at);
  const docLabel = new Map(documents.map((d) => [d.id, `${d.ref} · ${d.title}`]));
  return (
    <Card title={`Decisions, settlement & enforcement · ${open.length} obligation${open.length === 1 ? "" : "s"} outstanding`}>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Decisions</h3>
      <ul className="mb-3 divide-y text-sm">
        {m.decisions.map((d) => (
          <li key={d.id} className="py-2">
            <p className="font-medium">{fmtDate(d.decided_on)} · {DECISION_TYPE_LABEL[d.decision_type]} · {OUTCOME_LABEL[d.outcome]} · {FINALITY_LABEL[d.finality]}</p>
            <p className="text-xs">{d.summary}</p>
            <p className="text-xs text-muted-foreground">
              {d.amount_awarded != null ? `Awarded ${money(d.amount_awarded, d.currency)} ${d.award_direction === "against_company" ? "against the company" : "in the company's favour"}` : "No amount"}
              {d.costs_awarded != null ? ` · costs ${money(d.costs_awarded, d.currency)}` : ""}
              {d.served_on ? ` · served ${fmtDate(d.served_on)}` : ""}
              {d.document_id ? ` · source: ${docLabel.get(d.document_id) ?? "document"}` : " · no source judgment linked"}
            </p>
            {d.appeal_assessment && <p className="text-xs">Appeal assessment: {d.appeal_assessment}</p>}
            {f.canEdit && <DecisionFinality id={d.id} matterId={matterId} finality={d.finality} appeal={d.appeal_assessment} />}
          </li>
        ))}
        {m.decisions.length === 0 && <li className="py-1.5 text-muted-foreground">No decision recorded.</li>}
      </ul>
      {f.canEdit && (
        <Expand label="+ Record a decision, order or award">
          <RecordForm
            kind="decision"
            matterId={matterId}
            baseCurrency={base}
            fxFields={false}
            submit="Record decision"
            initial={{ decided_on: today, decision_type: "judgment", outcome: "favourable", proceeding_id: "", document_id: "", summary: "", currency: base, amount_awarded: "", costs_awarded: "", award_direction: "against_company", served_on: "", finality: "not_final", appeal_assessment: "" }}
            fields={[
              { name: "decided_on", label: "Decided on", type: "date" },
              { name: "decision_type", label: "Type", type: "select", options: DECISION_TYPE_LABEL },
              { name: "outcome", label: "Outcome", type: "select", options: OUTCOME_LABEL },
              { name: "served_on", label: "Served on", type: "date" },
              { name: "proceeding_id", label: "Proceeding", type: "select", options: { "": "—", ...Object.fromEntries(proceedings.map((p) => [p.id, p.label])) } },
              { name: "document_id", label: "Source judgment (document)", type: "select", options: { "": "—", ...Object.fromEntries(documents.filter((d) => !d.disposed_at).map((d) => [d.id, `${d.ref} · ${d.title}`])) } },
              { name: "finality", label: "Finality", type: "select", options: FINALITY_LABEL },
              { name: "currency", label: "Currency (ISO)" },
              { name: "amount_awarded", label: "Amount awarded", type: "number" },
              { name: "award_direction", label: "Awarded", type: "select", options: { against_company: "Against the company", in_favour: "In the company's favour" } },
              { name: "costs_awarded", label: "Costs awarded", type: "number" },
              { name: "summary", label: "Summary of the decision", type: "textarea" },
              { name: "appeal_assessment", label: "Appeal assessment", type: "textarea" },
            ]}
          />
          <p className="mt-1 text-xs text-muted-foreground">A decision is not necessarily final: confirm appeal status, and add the appeal deadline to the court calendar with its source.</p>
        </Expand>
      )}

      {f.financeVisible && (
        <>
          <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Settlement</h3>
          <ul className="mb-3 divide-y text-sm">
            {m.settlements.map((s) => (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0 text-xs">
                  <p className="text-sm font-medium">{fmtDate(s.proposed_on)} · {SETTLEMENT_DIRECTION_LABEL[s.direction]} {s.amount != null ? money(s.amount, s.currency) : ""}</p>
                  <p>{s.terms}</p>
                  <p className="text-muted-foreground">
                    Authority required: {s.authority}{s.expires_on ? ` · offer expires ${fmtDate(s.expires_on)}` : ""} · proposed by {s.proposed_by_name}
                    {s.approved_by_name ? ` · approved by ${s.approved_by_name} ${fmtDateTime(s.approved_at!)}` : ""}{s.decision_note ? ` — ${s.decision_note}` : ""}
                  </p>
                </div>
                <span className="flex flex-wrap items-center gap-2">
                  {pill(SETTLEMENT_STATUS_LABEL[s.status], ["approved", "signed"].includes(s.status) ? OK : s.status === "proposed" ? DRAFT : "border")}
                  {s.status === "proposed" && f.settlementApprove && s.proposed_by !== f.userId && <DecideButtons kind="settlement" id={s.id} matterId={matterId} reject noteRequiredToApprove />}
                  {f.canEdit && <SettlementActions id={s.id} matterId={matterId} status={s.status} />}
                </span>
              </li>
            ))}
            {m.settlements.length === 0 && <li className="py-1.5 text-muted-foreground">No settlement proposed.</li>}
          </ul>
          {f.canEdit && (
            <Expand label="+ Propose a settlement">
              <RecordForm
                kind="settlement"
                matterId={matterId}
                baseCurrency={base}
                fxFields={false}
                submit="Propose for approval"
                initial={{ proposed_on: today, direction: "company_pays", currency: base, amount: "", authority: "", expires_on: "", terms: "" }}
                fields={[
                  { name: "proposed_on", label: "Proposed on", type: "date" },
                  { name: "direction", label: "Direction", type: "select", options: SETTLEMENT_DIRECTION_LABEL },
                  { name: "currency", label: "Currency (ISO)", when: { field: "direction", in: ["company_pays", "company_receives"] } },
                  { name: "amount", label: "Amount", type: "number", when: { field: "direction", in: ["company_pays", "company_receives"] } },
                  { name: "authority", label: "Approval authority required", placeholder: "e.g. General Manager up to 50M XAF" },
                  { name: "expires_on", label: "Offer expires", type: "date" },
                  { name: "terms", label: "Terms (confidential)", type: "textarea" },
                ]}
              />
              <p className="mt-1 text-xs text-muted-foreground">It cannot be marked approved until someone with delegated settlement authority, other than you, approves it.</p>
            </Expand>
          )}

          <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Obligations & enforcement</h3>
          <ul className="mb-3 divide-y text-sm">
            {m.obligations.map((o) => (
              <li key={o.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0 text-xs">
                  <p className="text-sm font-medium">{OBLIGATION_KIND_LABEL[o.kind]}{o.amount != null ? ` · ${money(o.amount, o.currency)}` : ""}{o.due_date ? ` · due ${fmtDate(o.due_date)}` : ""}</p>
                  <p>{o.description}</p>
                  {o.evidence_note && <p className="text-muted-foreground">Evidence: {o.evidence_note}</p>}
                </div>
                <span className="flex flex-wrap items-center gap-2">
                  {o.reconciled_at
                    ? pill(`Reconciled · ${o.reconciled_by_name}`, OK)
                    : o.status === "open"
                      ? pill(o.due_date && o.due_date < today ? "OVERDUE" : "Open", o.due_date && o.due_date < today ? "bg-red-200 text-red-950" : DRAFT)
                      : pill(`${o.status === "completed" ? "Completed" : "Waived"} — awaiting reconciliation`, DRAFT)}
                  {o.status === "open" && f.canEdit && <ObligationDone id={o.id} matterId={matterId} />}
                  {o.status !== "open" && !o.reconciled_at && f.financeApprove && <DecideButtons kind="obligation" id={o.id} matterId={matterId} approveText="Reconcile" />}
                </span>
              </li>
            ))}
            {m.obligations.length === 0 && <li className="py-1.5 text-muted-foreground">None.</li>}
          </ul>
          {f.canEdit && (
            <Expand label="+ Add an obligation or enforcement step">
              <RecordForm
                kind="obligation"
                matterId={matterId}
                baseCurrency={base}
                fxFields={false}
                submit="Add"
                initial={{ kind: "payment_out", description: "", currency: base, amount: "", due_date: "", decision_id: "", settlement_id: "" }}
                fields={[
                  { name: "kind", label: "Kind", type: "select", options: OBLIGATION_KIND_LABEL },
                  { name: "due_date", label: "Due", type: "date" },
                  { name: "currency", label: "Currency (ISO)" },
                  { name: "amount", label: "Amount", type: "number" },
                  { name: "decision_id", label: "From decision", type: "select", options: { "": "—", ...Object.fromEntries(m.decisions.map((d) => [d.id, `${fmtDate(d.decided_on)} ${DECISION_TYPE_LABEL[d.decision_type]}`])) } },
                  { name: "settlement_id", label: "From settlement", type: "select", options: { "": "—", ...Object.fromEntries(m.settlements.map((s) => [s.id, `${fmtDate(s.proposed_on)} ${SETTLEMENT_DIRECTION_LABEL[s.direction]}`])) } },
                  { name: "description", label: "Description", wide: true },
                ]}
              />
              <p className="mt-1 text-xs text-muted-foreground">Stays visible until it is completed with evidence and reconciled by Finance.</p>
            </Expand>
          )}
        </>
      )}
    </Card>
  );
}
