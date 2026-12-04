import { legalLog, level, requireLegalCap } from "@/lib/legal/access";
import { financeMatters, getMoney, getSettings } from "@/lib/legal/data";
import { CONTINGENT_LABEL, COST_KIND_LABEL, latestApproved, money, OBLIGATION_KIND_LABEL, OUTFLOW, sumBase, toBase } from "@/lib/legal/finance";
import { Card, fmtDate, RiskBadge } from "../_components/ui";
import { DecideButtons } from "../_components/finance-forms";

/**
 * Finance's view (FIN-01..04): the money of every matter the user may see —
 * approved exposure, provision, spend, outstanding obligations — with the
 * approvals and reconciliations waiting. No case file, chronology or strategy.
 */
export default async function LegalFinance() {
  const access = await requireLegalCap("/legal/finance", "finance.view");
  const [matters, m, settings] = await Promise.all([financeMatters(), getMoney(), getSettings()]);
  await legalLog("view", "finance", null, null, "Opened the financial view");
  const base = settings.baseCurrency;
  const finApprove = level(access, "finance.approve") !== "none";
  const expApprove = level(access, "exposure.approve") !== "none";
  const byMatter = (id: string) => ({
    exp: latestApproved(m.exposures.filter((x) => x.matter_id === id), (x) => x.assessed_on),
    prov: latestApproved(m.provisions.filter((x) => x.matter_id === id), (x) => x.review_date),
    spend: sumBase(m.costs.filter((c) => c.matter_id === id && OUTFLOW.has(c.kind)), (c) => c.amount, base),
    open: m.obligations.filter((o) => o.matter_id === id && !o.reconciled_at).length,
  });
  const rows = matters.filter((x) => x.stage !== "closed" || m.obligations.some((o) => o.matter_id === x.id && !o.reconciled_at)).map((x) => ({ x, ...byMatter(x.id) }));
  const conv = (v: number, r: { currency: string; fx_rate: number | null }) => toBase(v, r, base);
  const totExp = rows.reduce((s, r) => s + (r.exp ? conv(r.exp.base_amount, r.exp) ?? 0 : 0), 0);
  const totProv = rows.reduce((s, r) => s + (r.prov ? conv(r.prov.provision_amount, r.prov) ?? 0 : 0), 0);
  const refOf = new Map(matters.map((x) => [x.id, x.ref]));
  const draftsProv = m.provisions.filter((p) => p.status === "draft");
  const draftsExp = m.exposures.filter((e) => e.status === "draft");
  const toReconcile = m.costs.filter((c) => !c.reconciled_at);
  const oblToReconcile = m.obligations.filter((o) => o.status !== "open" && !o.reconciled_at);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Financial view</h1>
        <p className="text-sm text-muted-foreground">
          Latest approved figures, as of {fmtDate(new Date().toISOString().slice(0, 10))}, in {base} where converted with a documented rate. Legal exposure and Finance provisions are shown separately and never netted. The ledger (SUN) remains authoritative.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Exposure (approved, base case)", money(totExp, base)],
          ["Provisions (Finance-approved)", money(totProv, base)],
          ["To approve", String((finApprove ? draftsProv.length : 0) + (expApprove ? draftsExp.length : 0))],
          ["To reconcile", String(toReconcile.length + oblToReconcile.length)],
        ].map(([l, v]) => (
          <div key={l} className="rounded-lg border bg-card p-4"><p className="text-xs text-muted-foreground">{l}</p><p className="mt-1 text-xl font-semibold tabular-nums">{v}</p></div>
        ))}
      </div>
      <Card title={`Matters · ${rows.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Matter</th>
                <th scope="col" className="py-1.5 font-medium">Risk</th>
                <th scope="col" className="py-1.5 text-right font-medium">Exposure (base)</th>
                <th scope="col" className="py-1.5 text-right font-medium">Provision</th>
                <th scope="col" className="py-1.5 text-right font-medium">Spend to date</th>
                <th scope="col" className="py-1.5 text-right font-medium">Open obligations</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(({ x, exp, prov, spend, open }) => (
                <tr key={x.id}>
                  <td className="py-1.5"><span className="font-medium">{x.ref}</span> · {x.title}<span className="block text-xs text-muted-foreground">{x.category} · {x.officer}</span></td>
                  <td className="py-1.5"><RiskBadge risk={x.risk_rating} /></td>
                  <td className="py-1.5 text-right text-xs tabular-nums">{exp ? money(exp.base_amount, exp.currency) : "—"}</td>
                  <td className="py-1.5 text-right text-xs tabular-nums">{prov ? <>{money(prov.provision_amount, prov.currency)}<span className="block text-muted-foreground">{CONTINGENT_LABEL[prov.contingent]}</span></> : "—"}</td>
                  <td className="py-1.5 text-right text-xs tabular-nums">{money(spend.total, base)}{spend.unconverted ? " *" : ""}</td>
                  <td className={`py-1.5 text-right text-xs tabular-nums ${open ? "font-semibold" : ""}`}>{open}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="py-2 text-muted-foreground">No matter in your financial view.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">* some amounts are in another currency without a documented rate and are left out of the total.</p>
      </Card>
      {(finApprove || expApprove) && (
        <Card title="Waiting for approval">
          <ul className="divide-y text-sm">
            {finApprove && draftsProv.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>Provision · {refOf.get(p.matter_id)} · {money(p.provision_amount, p.currency)} · {CONTINGENT_LABEL[p.contingent]} <span className="text-xs text-muted-foreground">prepared by {p.prepared_by_name} — {p.rationale}</span></span>
                {p.prepared_by !== access.userId ? <DecideButtons kind="provision" id={p.id} matterId={p.matter_id} /> : <span className="text-xs text-muted-foreground">You prepared it</span>}
              </li>
            ))}
            {expApprove && draftsExp.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>Exposure · {refOf.get(e.matter_id)} · base {money(e.base_amount, e.currency)} <span className="text-xs text-muted-foreground">by {e.assessed_by_name} — {e.rationale}</span></span>
                {e.assessed_by !== access.userId ? <DecideButtons kind="exposure" id={e.id} matterId={e.matter_id} /> : <span className="text-xs text-muted-foreground">You prepared it</span>}
              </li>
            ))}
            {(finApprove ? draftsProv.length : 0) + (expApprove ? draftsExp.length : 0) === 0 && <li className="py-2 text-muted-foreground">Nothing waiting.</li>}
          </ul>
        </Card>
      )}
      <Card title={`To reconcile with the ledger · ${toReconcile.length + oblToReconcile.length}`}>
        <ul className="divide-y text-sm">
          {toReconcile.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{refOf.get(c.matter_id)} · {fmtDate(c.txn_date)} · {COST_KIND_LABEL[c.kind]} · {money(c.amount, c.currency)} · <span className="font-mono text-xs">{c.ledger_ref ?? "no ledger reference yet"}</span></span>
              {finApprove && c.ledger_ref && <DecideButtons kind="cost" id={c.id} matterId={c.matter_id} approveText="Reconcile" />}
            </li>
          ))}
          {oblToReconcile.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>{refOf.get(o.matter_id)} · {OBLIGATION_KIND_LABEL[o.kind]} {o.amount != null ? money(o.amount, o.currency) : ""} · {o.status} — {o.evidence_note}</span>
              {finApprove && <DecideButtons kind="obligation" id={o.id} matterId={o.matter_id} approveText="Reconcile" />}
            </li>
          ))}
          {toReconcile.length + oblToReconcile.length === 0 && <li className="py-2 text-muted-foreground">Nothing to reconcile.</li>}
        </ul>
      </Card>
    </div>
  );
}
