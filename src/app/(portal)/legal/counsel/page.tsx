import Link from "next/link";
import { notFound } from "next/navigation";
import { legalLog, level, requireLegal } from "@/lib/legal/access";
import { financeMatters, getMoney, getSettings, listFirms } from "@/lib/legal/data";
import { CONFLICT_LABEL, engagementExpired, feeVariance, money } from "@/lib/legal/finance";
import { Card, fmtDate } from "../_components/ui";
import { FirmForm } from "../_components/finance-forms";

/** COU-01..03: the firm directory and every engagement, with expiry, conflicts and fee variance. */
export default async function LegalCounsel() {
  const access = await requireLegal("/legal/counsel");
  const sees = level(access, "matters.edit") !== "none" || level(access, "finance.view") !== "none" || level(access, "counsel.manage") !== "none";
  if (!sees) {
    await legalLog("access_denied", "page", null, null, "/legal/counsel");
    notFound();
  }
  const [firms, money_, matters, settings] = await Promise.all([listFirms(), getMoney(), financeMatters(), getSettings()]);
  const base = settings.baseCurrency;
  const today = new Date().toISOString().slice(0, 10);
  const refOf = new Map(matters.map((m) => [m.id, m]));
  const manage = level(access, "counsel.manage") !== "none";
  const flagged = money_.engagements.filter((e) => e.status === "active" && (engagementExpired(e, today) || e.conflict_status !== "cleared"));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">External counsel</h1>
        <p className="text-sm text-muted-foreground">Firms, their engagements on the matters you may see, budgets and actual cost. Variance = actual + commitments − approved budget, in {base}.</p>
      </div>
      {flagged.length > 0 && (
        <Card title={`Needs attention · ${flagged.length}`}>
          <ul className="divide-y text-sm">
            {flagged.map((e) => (
              <li key={e.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span><strong>{e.firm_name}</strong> on {refOf.get(e.matter_id)?.ref ?? "a matter"}</span>
                <span className="text-xs font-semibold text-red-800">
                  {engagementExpired(e, today) ? `Engagement expired ${fmtDate(e.end_date)}` : ""}{engagementExpired(e, today) && e.conflict_status !== "cleared" ? " · " : ""}{e.conflict_status !== "cleared" ? CONFLICT_LABEL[e.conflict_status] : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={`Engagements · ${money_.engagements.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Firm</th>
                <th scope="col" className="py-1.5 font-medium">Matter</th>
                <th scope="col" className="py-1.5 font-medium">Period</th>
                <th scope="col" className="py-1.5 text-right font-medium">Budget</th>
                <th scope="col" className="py-1.5 text-right font-medium">Actual + committed</th>
                <th scope="col" className="py-1.5 text-right font-medium">Variance</th>
                <th scope="col" className="py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {money_.engagements.map((e) => {
                const v = feeVariance(e.budget_amount, money_.costs, base, e.id);
                const m = refOf.get(e.matter_id);
                return (
                  <tr key={e.id}>
                    <td className="py-1.5">{e.firm_name}{e.rating ? <span className="block text-xs text-muted-foreground">{e.rating}/5</span> : null}</td>
                    <td className="py-1.5 text-xs">{m ? <Link href={`/legal/matters/${m.id}`} className="hover:underline">{m.ref} · {m.title}</Link> : "—"}</td>
                    <td className="py-1.5 text-xs">{fmtDate(e.start_date)} – {e.end_date ? fmtDate(e.end_date) : "open"}</td>
                    <td className="py-1.5 text-right text-xs tabular-nums">{money(e.budget_amount, e.currency)}</td>
                    <td className="py-1.5 text-right text-xs tabular-nums">{money(v.actual + v.committed, base)}{v.unconverted ? " *" : ""}</td>
                    <td className={`py-1.5 text-right text-xs font-semibold tabular-nums ${v.variance != null && v.variance > 0 ? "text-red-800" : ""}`}>{v.variance == null ? "N/A" : money(v.variance, base)}</td>
                    <td className="py-1.5 text-xs">{engagementExpired(e, today) ? (e.status === "ended" ? "Ended" : <strong className="text-red-800">Expired</strong>) : "Active"} · {CONFLICT_LABEL[e.conflict_status]}</td>
                  </tr>
                );
              })}
              {money_.engagements.length === 0 && <tr><td colSpan={7} className="py-2 text-muted-foreground">No engagement yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">* includes amounts in another currency without an exchange rate, left out of the total. N/A: no approved budget.</p>
      </Card>
      <Card title={`Firm directory · ${firms.length}`}>
        <ul className="mb-4 divide-y text-sm">
          {firms.map((f) => (
            <li key={f.id} className="py-2">
              <p className="font-medium">{f.name}{!f.active && <span className="ml-2 text-xs text-muted-foreground">(inactive)</span>}{f.conflict_declared && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs font-semibold text-red-900">Conflict declared</span>}</p>
              <p className="text-xs text-muted-foreground">{f.specializations ?? "—"}{f.contacts ? ` · ${f.contacts}` : ""}{f.conflict_note ? ` · ${f.conflict_note}` : ""}</p>
              {manage && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs underline">Edit</summary>
                  <div className="mt-2"><FirmForm id={f.id} initial={{ name: f.name, contacts: f.contacts ?? "", specializations: f.specializations ?? "", conflict_declared: String(f.conflict_declared), conflict_note: f.conflict_note ?? "", active: String(f.active) }} /></div>
                </details>
              )}
            </li>
          ))}
          {firms.length === 0 && <li className="py-1.5 text-muted-foreground">No firm yet.</li>}
        </ul>
        {manage && <FirmForm />}
      </Card>
    </div>
  );
}
