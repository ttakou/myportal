import Link from "next/link";
import { notFound } from "next/navigation";
import { legalLog, level, requireLegal } from "@/lib/legal/access";
import { financeMatters, getMoney, getSettings, listMatters, listRecovery } from "@/lib/legal/data";
import { money } from "@/lib/legal/finance";
import { recoveryPosition, RECOVERY_ACTION_LABEL } from "@/lib/legal/registers";
import { STAGE_LABEL } from "@/lib/legal/workflow";
import { StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate } from "../_components/ui";

/** Judgment enforcement: what was awarded to the company, what has been recovered, and the latest steps. */
export default async function Enforcement() {
  const access = await requireLegal("/legal/enforcement");
  if (level(access, "finance.view") === "none" && level(access, "matters.edit") === "none") {
    await legalLog("access_denied", "page", null, null, "/legal/enforcement (needs finance.view or matters.edit)");
    notFound();
  }
  const [m, actions, settings, fin, visible] = await Promise.all([getMoney(), listRecovery(), getSettings(), financeMatters(), listMatters()]);
  await legalLog("view", "legal_recovery_actions", null, null, "Opened the enforcement position");
  const info = new Map<string, { ref: string; title: string; stage: string }>();
  for (const x of fin) info.set(x.id, { ref: x.ref, title: x.title, stage: x.stage });
  for (const x of visible) info.set(x.id, { ref: x.ref, title: x.title, stage: x.stage });
  const ids = new Set<string>([
    ...m.decisions.filter((d) => d.award_direction === "in_favour" && d.amount_awarded).map((d) => d.matter_id),
    ...m.settlements.filter((s) => s.direction === "company_receives" && ["approved", "signed"].includes(s.status)).map((s) => s.matter_id),
    ...actions.map((a) => a.matter_id),
    ...visible.filter((x) => x.stage === "enforcement").map((x) => x.id),
  ]);
  const rows = [...ids]
    .filter((id) => info.has(id))
    .map((id) => ({
      id,
      ...info.get(id)!,
      lines: recoveryPosition(m.decisions.filter((d) => d.matter_id === id), m.settlements.filter((s) => s.matter_id === id), actions.filter((a) => a.matter_id === id)),
      last: actions.find((a) => a.matter_id === id),
    }))
    .sort((a, b) => a.ref.localeCompare(b.ref));
  const total = recoveryPosition(m.decisions, m.settlements, actions);
  const base = total.find((t) => t.currency === settings.baseCurrency) ?? total[0];
  const pct = (r: number | null) => (r == null ? "—" : `${Math.round(r * 100)}%`);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Judgment enforcement</h1>
        <p className="text-sm text-muted-foreground">
          Amounts awarded to the company (decisions in its favour, plus approved settlements it receives) against what the recovery steps have brought in. Amounts are shown per currency and never mixed. Record steps on each matter.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Matters being enforced" value={rows.length} note="awarded or with recovery steps" tone="info" />
        <StatTile label={`Due to the company${base ? ` (${base.currency})` : ""}`} value={base ? money(base.due, base.currency) : "—"} note="awards and settlements" tone="money" size="md" />
        <StatTile label="Recovered" value={base ? money(base.recovered, base.currency) : "—"} note={`recovery rate ${pct(base?.rate ?? null)}`} tone={base?.rate == null ? "info" : base.rate >= 0.8 ? "good" : base.rate >= 0.4 ? "watch" : "bad"} size="md" />
        <StatTile label="Still outstanding" value={base ? money(base.outstanding, base.currency) : "—"} note={`enforcement costs ${base ? money(base.costs, base.currency) : "—"}`} tone={base && base.outstanding > 0 ? "warn" : "good"} size="md" />
      </div>
      {total.length > 1 && <p className="text-xs text-muted-foreground">Other currencies: {total.filter((t) => t !== base).map((t) => `${money(t.recovered, t.currency)} recovered of ${money(t.due, t.currency)}`).join(" · ")}</p>}
      <Card title={`By matter · ${rows.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Matter</th>
                <th scope="col" className="py-1.5 text-right font-medium">Due</th>
                <th scope="col" className="py-1.5 text-right font-medium">Recovered</th>
                <th scope="col" className="py-1.5 text-right font-medium">Outstanding</th>
                <th scope="col" className="py-1.5 font-medium">Rate</th>
                <th scope="col" className="py-1.5 font-medium">Last step</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) =>
                (r.lines.length ? r.lines : [null]).map((l, i) => (
                  <tr key={`${r.id}-${i}`} className="align-top">
                    <td className="py-2">{i === 0 && <><Link href={`/legal/matters/${r.id}`} className="font-medium hover:underline">{r.ref} · {r.title}</Link><span className="block text-xs text-muted-foreground">{STAGE_LABEL[r.stage as keyof typeof STAGE_LABEL] ?? r.stage}</span></>}</td>
                    <td className="py-2 text-right tabular-nums">{l ? money(l.due, l.currency) : "—"}</td>
                    <td className="py-2 text-right tabular-nums">{l ? money(l.recovered, l.currency) : "—"}</td>
                    <td className={`py-2 text-right tabular-nums ${l && l.outstanding > 0 ? "font-semibold text-orange-800" : ""}`}>{l ? money(l.outstanding, l.currency) : "—"}</td>
                    <td className="py-2">
                      {l?.rate != null && (
                        <span className="flex items-center gap-2">
                          <span className="h-2 w-20 rounded bg-muted" aria-hidden="true"><span className={`block h-2 rounded ${l.rate >= 0.8 ? "bg-green-600" : l.rate >= 0.4 ? "bg-amber-500" : "bg-red-600"}`} style={{ width: `${Math.round(l.rate * 100)}%` }} /></span>
                          <span className="text-xs tabular-nums">{pct(l.rate)}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-xs">{i === 0 && r.last ? `${RECOVERY_ACTION_LABEL[r.last.action]} · ${fmtDate(r.last.action_date)} · ${r.last.status}` : ""}</td>
                  </tr>
                )),
              )}
              {rows.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">No award to enforce among the matters you may see.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
