import type { NextRequest } from "next/server";
import { getGrcAccess, grcLog, level } from "@/lib/grc/access";
import { notFoundResponse } from "@/lib/grc/csv";
import { getSnapshot } from "@/lib/grc/reports-data";
import { figuresResponse } from "@/lib/grc/report-response";

export const dynamic = "force-dynamic";

/** A snapshot's frozen figures as Excel or CSV, marked draft or approved. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await getGrcAccess();
  if (!access.member || level(access, "reports.export") === "none") {
    if (access.userId) await grcLog("access_denied", "export", id, null, `/grc/reports/snapshots/${id}/export`);
    return notFoundResponse();
  }
  const s = await getSnapshot(id);
  if (!s) return notFoundResponse();
  const format = req.nextUrl.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  await grcLog("export", "grc_report_snapshots", s.id, s.ref, `Snapshot ${format.toUpperCase()} (${s.status})`);
  return figuresResponse(format, s.figures, {
    title: `${s.ref} · ${s.label}`,
    state: s.status === "approved" ? `approved ${s.approved_at?.slice(0, 10) ?? ""}` : "DRAFT, not approved",
    filters: s.filters.text ?? "",
    file: `${s.ref}-${s.label}`,
  });
}
