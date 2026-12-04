import type { NextRequest } from "next/server";
import { getGrcAccess, grcLog, level } from "@/lib/grc/access";
import { notFoundResponse } from "@/lib/grc/csv";
import { CATEGORY_LABEL, getSettings } from "@/lib/grc/data";
import { computeFigures, describeFilter, parseFilter } from "@/lib/grc/kpis";
import { loadKpiInput } from "@/lib/grc/reports-data";
import { figuresResponse } from "@/lib/grc/report-response";
import { STATUS_LABEL, type RiskStatus } from "@/lib/grc/workflow";

export const dynamic = "force-dynamic";

/** Live dashboard figures as Excel or CSV: scoped to the reader, marked confidential, recorded in the trail. */
export async function GET(req: NextRequest) {
  const access = await getGrcAccess();
  if (!access.member || level(access, "reports.view") === "none" || level(access, "reports.export") === "none") {
    if (access.userId) await grcLog("access_denied", "export", null, null, "/grc/reports/export");
    return notFoundResponse();
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const format = sp.format === "csv" ? "csv" : "xlsx";
  const today = new Date().toISOString().slice(0, 10);
  const f = parseFilter(sp, today);
  const settings = await getSettings();
  const figures = computeFigures(await loadKpiInput(access, today, settings.appetite, settings.categoryAppetite), f);
  const filters = describeFilter(f, { category: (c) => CATEGORY_LABEL[c] ?? c, status: (s) => STATUS_LABEL[s as RiskStatus] ?? s });
  await grcLog("export", "reports", null, null, `Dashboard ${format.toUpperCase()} — ${filters}`);
  return figuresResponse(format, figures, { title: "MyGRC dashboard", state: "live, not approved", filters, file: "dashboard" });
}
