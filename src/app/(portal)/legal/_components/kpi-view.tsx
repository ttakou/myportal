import { pctOf, round2, type Kpis } from "@/lib/legal/reports";
import { money } from "@/lib/legal/finance";
import { MATTER_TYPE_LABEL, RISK_LABEL, RISK_TONE, STAGE_LABEL, STAGES, type Risk, type Stage } from "@/lib/legal/workflow";
import { Card, fmtDateTime } from "./ui";
import { alertTone, STAGE_BAR, StatTile, type TileTone } from "@/components/ui/stat-tile";

const Tile = (p: { label: string; value: string | number; note: string; tone?: TileTone }) => <StatTile {...p} size="md" />;

/** The §11 indicators. Figures only — no case name, party or strategy. */
export function KpiView({ k }: { k: Kpis }) {
  const c = k.base_currency;
  const variance = round2(k.fees.actual + k.fees.committed - k.fees.budget);
  const maxStage = Math.max(1, ...Object.values(k.by_stage));
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {k.scope === "all" ? "Whole organisation (totals only)." : "Matters assigned to you or shared with you."} As of {fmtDateTime(k.as_of)} · currency basis {c} (other currencies converted at their recorded rate; amounts without a rate are left out and counted) · data last changed {k.data_freshness ? fmtDateTime(k.data_freshness) : "—"}.
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Active matters" value={k.active_matters} note={`${k.opened_in_period} opened · ${k.closed_in_period} closed in the period`} tone="info" />
        <Tile label="High-risk cases" value={k.high_risk} note="rated high or critical" tone={alertTone(k.high_risk, "warn")} />
        <Tile label="Upcoming deadlines" value={k.upcoming_deadlines} note={`verified, in the period · ${k.upcoming_unverified} not yet verified`} tone={k.upcoming_unverified ? "watch" : "time"} />
        <Tile label="Overdue deadlines" value={k.overdue_deadlines} note="required, past due, still open" tone={alertTone(k.overdue_deadlines, "bad")} />
        <Tile label="Exposure (approved, base case)" value={money(round2(k.exposure.base_total), c)} note={`high case ${money(round2(k.exposure.high_total), c)} · ${k.exposure.matters} matter(s)${k.exposure.unconverted ? ` · ${k.exposure.unconverted} not converted` : ""}`} tone="money" />
        <Tile label="Provisions (Finance-approved)" value={money(round2(k.provision.total), c)} note={`${k.provision.matters} matter(s) · ${k.provision.disclosed} disclosed as contingent${k.provision.unconverted ? ` · ${k.provision.unconverted} not converted` : ""}`} tone="money" />
        <Tile label="Fee variance" value={k.fees.engagements ? money(variance, c) : "N/A"} note={`actual + committed ${money(round2(k.fees.actual + k.fees.committed), c)} vs budget ${money(round2(k.fees.budget), c)} · ${k.fees.over_budget} over budget`} tone={!k.fees.engagements ? "money" : variance > 0 ? "bad" : "good"} />
        <Tile label="Timely reviews" value={pctOf(k.timely_reviews.num, k.timely_reviews.den)} note={`${k.timely_reviews.num} of ${k.timely_reviews.den} reviewed within ${k.review_months} months`} tone={!k.timely_reviews.den ? "info" : k.timely_reviews.num / k.timely_reviews.den >= 0.9 ? "good" : k.timely_reviews.num / k.timely_reviews.den >= 0.7 ? "watch" : "bad"} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Matters by stage" className="print:break-inside-avoid">
          <ul className="space-y-1.5 text-sm">
            {STAGES.map((s) => (
              <li key={s} className="flex items-center gap-3">
                <span className="w-28 shrink-0">{STAGE_LABEL[s as Stage]}</span>
                <span className={`h-2 rounded ${STAGE_BAR[s]}`} style={{ width: `${((k.by_stage[s] ?? 0) / maxStage) * 70}%` }} aria-hidden="true" />
                <span className="tabular-nums text-muted-foreground">{k.by_stage[s] ?? 0}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Active matters by risk and type" className="print:break-inside-avoid">
          <ul className="grid grid-cols-2 gap-2 text-sm">
            {(Object.keys(RISK_LABEL) as Risk[]).map((r) => <li key={r} className={`flex justify-between rounded px-2 py-1 font-medium ${RISK_TONE[r]}`}><span>{RISK_LABEL[r]}</span><span className="tabular-nums">{k.by_risk[r] ?? 0}</span></li>)}
            {Object.entries(k.by_type).map(([t, n]) => <li key={t} className="flex justify-between rounded border px-2 py-1"><span>{MATTER_TYPE_LABEL[t] ?? t}</span><span className="tabular-nums">{n}</span></li>)}
          </ul>
        </Card>
      </div>
      <Card title="By category" className="print:break-inside-avoid">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-1.5 font-medium">Category</th>
              <th scope="col" className="py-1.5 text-right font-medium">Active</th>
              <th scope="col" className="py-1.5 text-right font-medium">High risk</th>
              <th scope="col" className="py-1.5 text-right font-medium">Approved exposure ({c})</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {k.by_category.map((r) => (
              <tr key={r.category}>
                <td className="py-1.5">{r.category}</td>
                <td className="py-1.5 text-right tabular-nums">{r.active}</td>
                <td className="py-1.5 text-right tabular-nums">{r.high}</td>
                <td className="py-1.5 text-right tabular-nums">{money(round2(r.exposure), c)}</td>
              </tr>
            ))}
            {k.by_category.length === 0 && <tr><td colSpan={4} className="py-2 text-muted-foreground">No active matter.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
