import Link from "next/link";
import { grcLog, requireGrcCap } from "@/lib/grc/access";
import { CATEGORY_LABEL, getSettings } from "@/lib/grc/data";
import { computeFigures, describeFilter, filterQuery, parseFilter } from "@/lib/grc/kpis";
import { loadKpiInput } from "@/lib/grc/reports-data";
import { CONFIDENTIAL } from "@/lib/grc/report-export";
import { STATUS_LABEL, type RiskStatus } from "@/lib/grc/workflow";
import { PrintButton } from "@/app/offshore-manifest/[id]/print-button";
import { fmtDateTime } from "../../_components/bits";
import { FiguresState, FiguresView } from "../../_components/figures-view";

type SP = Promise<Record<string, string | undefined>>;

/** Printable dashboard (save as PDF): confidentiality mark, time, filters and figure status on the page (REP-02). */
export default async function PrintReport({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireGrcCap("/grc/reports/print", "reports.export");
  await requireGrcCap("/grc/reports/print", "reports.view");
  const today = new Date().toISOString().slice(0, 10);
  const f = parseFilter(sp, today);
  const settings = await getSettings();
  const figures = computeFigures(await loadKpiInput(access, today, settings.appetite, settings.categoryAppetite), f);
  const filters = describeFilter(f, { category: (c) => CATEGORY_LABEL[c] ?? c, status: (s) => STATUS_LABEL[s as RiskStatus] ?? s });
  await grcLog("export", "reports", null, null, `Dashboard PDF — ${filters}`);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link href={`/grc/reports?${filterQuery(f)}`} className="text-sm text-muted-foreground hover:underline">← Reports</Link>
        <PrintButton />
      </div>
      <p className="text-xs font-semibold uppercase tracking-wide text-red-800">{CONFIDENTIAL}</p>
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">MyGRC dashboard</h1>
        <FiguresState state="live" />
        <p className="text-sm text-muted-foreground">Filters: {filters}</p>
        <p className="text-sm text-muted-foreground">Produced {fmtDateTime(new Date().toISOString())} · scoped to the access of the person printing</p>
      </header>
      <FiguresView f={figures} />
    </div>
  );
}
