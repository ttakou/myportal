import { NextResponse, type NextRequest } from "next/server";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";
import { getKpis } from "@/lib/legal/data";
import { legalCsv, notFoundResponse } from "@/lib/legal/csv";
import { describeReportFilter, kpiRows, parseReportFilter } from "@/lib/legal/reports";
import { buildXlsx } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

/** Indicators as Excel or CSV: confidential mark, as-of date, filters, currency basis, data freshness. No strategy. */
export async function GET(req: NextRequest) {
  const access = await getLegalAccess();
  if (!access.member || level(access, "reports.view") === "none" || (level(access, "reports.export") === "none" && level(access, "reports.view") !== "all")) {
    if (access.userId) await legalLog("access_denied", "export", null, null, "/legal/reports/export");
    return notFoundResponse();
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const f = parseReportFilter(sp, new Date().toISOString().slice(0, 10));
  const k = await getKpis(f);
  if (!k) return notFoundResponse();
  const filters = describeReportFilter(f);
  const format = sp.format === "csv" ? "csv" : "xlsx";
  await legalLog("export", "reports", null, null, `Indicators ${format.toUpperCase()} — ${filters}`);
  const rows = kpiRows(k);
  const meta = `${k.scope === "all" ? "Whole organisation" : "Assigned matters"} · as of ${k.as_of} · currency basis ${k.base_currency} · data last changed ${k.data_freshness ?? "—"}`;
  if (format === "csv") return legalCsv(`mylegal-indicators-${f.from}-${f.to}.csv`, `MyLegal indicators — ${meta}`, filters, ["Indicator", "Value", "Definition / note"], rows);
  const book = buildXlsx([
    {
      name: "Indicators",
      rows: [
        ["CONFIDENTIAL — MyLegal — legally privileged, internal use only"],
        ["MyLegal management indicators"],
        [meta],
        [`Filters: ${filters}`],
        [`Exported ${new Date().toISOString()} (UTC)`],
        [],
        ["Indicator", "Value", "Definition / note"],
        ...rows,
      ],
    },
    { name: "By category", rows: [["Category", "Active", "High risk", `Approved exposure (${k.base_currency})`], ...k.by_category.map((c) => [c.category, c.active, c.high, Math.round(c.exposure * 100) / 100])] },
    { name: "By stage", rows: [["Stage", "Matters"], ...Object.entries(k.by_stage)] },
  ]);
  return new NextResponse(new Blob([new Uint8Array(book)]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="mylegal-indicators-${f.from}-${f.to}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
