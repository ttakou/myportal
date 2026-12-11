import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listClauseOptions, listLcIndicators, listMembers } from "@/lib/compliance/data";
import { LC_CATEGORY_LABEL, LC_RESULT_LABEL, LC_RESULT_TONE, LC_STATUS_LABEL, lcResult } from "@/lib/compliance/governance";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card } from "../_components/ui";
import { LcImport, LcIndicatorForm } from "../_components/governance-forms";

const fmt = (n: number) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(n);

/** Local content (CMP-LOC): validated indicators, targets per period, approved figures, target vs actual. */
export default async function LocalContent({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/local-content", "lc.view");
  const manage = level(access, "lc.manage");
  const [indicators, settings, clauses, members] = await Promise.all([
    listLcIndicators(),
    getSettings(),
    manage !== "none" ? listClauseOptions() : Promise.resolve([]),
    manage !== "none" ? listMembers() : Promise.resolve([]),
  ]);
  await cmpLog("view", "cmp_lc_indicators", null, null, "Opened local content");
  const periods = [...new Set(indicators.flatMap((i) => [...i.targets.map((t) => t.period_label), ...i.measurements.map((m) => m.period_label)]))].sort().reverse();
  const period = sp.period && periods.includes(sp.period) ? sp.period : periods[0] ?? null;
  const live = indicators.filter((i) => i.status === "validated");
  const rows = indicators.map((i) => {
    const t = period ? i.targets.find((x) => x.period_label === period) ?? null : null;
    const m = period ? i.measurements.find((x) => x.period_label === period && x.status !== "rejected") ?? null : null;
    return { i, t, m, result: lcResult(i.direction, t?.target ?? null, m) };
  });
  const met = rows.filter((r) => r.i.status === "validated" && r.result === "met").length;
  const missed = rows.filter((r) => r.i.status === "validated" && r.result === "missed").length;
  const pendingApproval = indicators.flatMap((i) => i.measurements).filter((m) => m.status === "submitted").length;
  const departments = manage === "all" ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Local content</h1>
        <p className="text-sm text-muted-foreground">Employment, procurement, training, knowledge-transfer and succession commitments. Each indicator carries its calculation and eligibility definitions and its source clause, and is validated before use; targets are set per period, never hardcoded; only approved figures count against them.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Validated indicators" value={live.length} note={`${indicators.filter((i) => i.status === "draft").length} awaiting validation`} tone="info" />
        <StatTile label={`Target met${period ? ` · ${period}` : ""}`} value={met} note={`of ${live.length}`} tone={met && met === live.length ? "good" : "info"} />
        <StatTile label="Below target" value={missed} note={period ?? "no period"} tone={alertTone(missed, "bad")} />
        <StatTile label="Figures awaiting approval" value={pendingApproval} note="approved by a validator other than the reporter" tone={alertTone(pendingApproval, "watch")} />
      </div>
      <Card
        title={`Target vs actual${period ? ` · ${period}` : ""}`}
        actions={periods.length > 0 ? <form action="/compliance/local-content" className="flex gap-2"><select name="period" defaultValue={period ?? ""} className="rounded-md border px-2 py-1 text-sm">{periods.map((p) => <option key={p}>{p}</option>)}</select><button type="submit" className="rounded-md border px-2 py-1 text-sm">Show</button></form> : undefined}
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1.5 font-medium">Indicator</th><th scope="col" className="py-1.5 font-medium">Category</th><th scope="col" className="py-1.5 font-medium">Target</th><th scope="col" className="py-1.5 font-medium">Actual</th><th scope="col" className="py-1.5 font-medium">Result</th></tr></thead>
            <tbody className="divide-y">
              {rows.map(({ i, t, m, result }) => (
                <tr key={i.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2"><Link href={`/compliance/local-content/${i.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{i.code} · {i.name}</Link><span className="block text-xs text-muted-foreground">{i.department} · {LC_STATUS_LABEL[i.status]}</span></td>
                  <td className="py-2 text-xs">{LC_CATEGORY_LABEL[i.category]}</td>
                  <td className="py-2 text-xs">{t ? `${i.direction === "at_most" ? "≤" : "≥"} ${fmt(t.target)} ${i.unit}` : "—"}</td>
                  <td className="py-2 text-xs">{m ? `${fmt(m.actual)} ${i.unit}` : "—"}</td>
                  <td className={`py-2 text-xs ${LC_RESULT_TONE[result]}`}>{i.status === "validated" ? LC_RESULT_LABEL[result] : "Not validated"}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={5} className="py-4 text-muted-foreground">No indicator defined.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {manage !== "none" && live.length > 0 && (
        <Card title="Import approved figures (HR / procurement extract)">
          <LcImport validatedCodes={live.map((i) => i.code)} />
        </Card>
      )}
      {manage !== "none" && departments.length > 0 && (
        <Card title="Define an indicator">
          <LcIndicatorForm departments={departments} clauses={clauses.map((c) => ({ id: c.id, label: c.label }))} people={members.map((m) => ({ id: m.id, name: m.name }))} />
        </Card>
      )}
    </div>
  );
}
