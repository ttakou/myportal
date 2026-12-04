import Link from "next/link";
import { legalLog, requireLegalCap } from "@/lib/legal/access";
import { getKpis } from "@/lib/legal/data";
import { describeReportFilter, parseReportFilter, reportQuery } from "@/lib/legal/reports";
import { PrintButton } from "@/app/offshore-manifest/[id]/print-button";
import { fmtDateTime } from "../../_components/ui";
import { KpiView } from "../../_components/kpi-view";

type SP = Promise<Record<string, string | undefined>>;

/** Printable indicators (save as PDF): confidentiality mark, as-of, filters, currency basis. */
export default async function PrintIndicators({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  await requireLegalCap("/legal/reports/print", "reports.view");
  const f = parseReportFilter(sp, new Date().toISOString().slice(0, 10));
  const k = await getKpis(f);
  await legalLog("export", "reports", null, null, `Indicators PDF — ${describeReportFilter(f)}`);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link href={`/legal/reports?${reportQuery(f)}`} className="text-sm text-muted-foreground hover:underline">← Dashboard</Link>
        <PrintButton />
      </div>
      <p className="text-xs font-semibold uppercase tracking-wide text-red-800">Confidential — MyLegal — legally privileged, internal use only</p>
      <h1 className="text-2xl font-semibold tracking-tight">MyLegal management indicators</h1>
      <p className="text-sm text-muted-foreground">Filters: {describeReportFilter(f)} · printed {fmtDateTime(new Date().toISOString())}</p>
      {k && <KpiView k={k} />}
    </div>
  );
}
