import Link from "next/link";
import { level, legalLog, requireLegalCap } from "@/lib/legal/access";
import { getKpis, getSettings } from "@/lib/legal/data";
import { describeReportFilter, parseReportFilter, reportQuery } from "@/lib/legal/reports";
import { Card } from "../_components/ui";
import { KpiView } from "../_components/kpi-view";

type SP = Promise<Record<string, string | undefined>>;
const field = "rounded-md border bg-background px-3 py-2 text-sm";
const label = "flex flex-col gap-1 text-xs font-medium text-muted-foreground";

/** §11 management indicators. Access is applied in the database before anything is added up. */
export default async function LegalReports({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireLegalCap("/legal/reports", "reports.view");
  const today = new Date().toISOString().slice(0, 10);
  const f = parseReportFilter(sp, today);
  const [k, settings] = await Promise.all([getKpis(f), getSettings()]);
  await legalLog("view", "reports", null, null, `Dashboard — ${describeReportFilter(f)}`);
  const q = reportQuery(f);
  const canExport = level(access, "reports.export") !== "none" || level(access, "reports.view") === "all";
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard &amp; reports</h1>
        <p className="text-sm text-muted-foreground">Indicators only — no case names, parties or legal strategy. Opening and exporting is recorded.</p>
      </div>
      <Card title="Filters">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className={label}>Period from<input type="date" name="from" defaultValue={f.from} className={field} /></label>
          <label className={label}>to<input type="date" name="to" defaultValue={f.to} className={field} /></label>
          <label className={label}>
            Category
            <select name="category" defaultValue={f.category ?? ""} className={field}><option value="">All</option>{settings.categories.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          </label>
          <label className={label}>
            Department
            <select name="department" defaultValue={f.department ?? ""} className={field}><option value="">All</option>{settings.departments.map((d) => <option key={d} value={d}>{d}</option>)}</select>
          </label>
          <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Apply</button>
          <Link href="/legal/reports" className="py-2 text-sm text-muted-foreground hover:underline">Reset</Link>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">The period applies to upcoming deadlines and to matters opened or closed; other figures are as of today.</p>
      </Card>
      {canExport && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">Export:</span>
          <a href={`/legal/reports/export?format=xlsx&${q}`} className="font-medium underline">Excel</a>
          <a href={`/legal/reports/export?format=csv&${q}`} className="font-medium underline">CSV</a>
          <Link href={`/legal/reports/print?${q}`} className="font-medium underline">PDF (print)</Link>
        </div>
      )}
      {k ? <KpiView k={k} /> : <p className="text-sm text-muted-foreground">The figures could not be computed.</p>}
    </div>
  );
}
