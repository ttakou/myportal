import type { NextRequest } from "next/server";
import { getLegalAccess, legalLog, level } from "@/lib/legal/access";
import { listMatters } from "@/lib/legal/data";
import { legalCsv, notFoundResponse } from "@/lib/legal/csv";
import { CONFIDENTIALITY_LABEL, filterMatters, MATTER_TYPE_LABEL, POSITION_LABEL, RISK_LABEL, STAGE_LABEL } from "@/lib/legal/workflow";

export const dynamic = "force-dynamic";

/** Register CSV (LIT-03): same record-level permissions as the screen, approved columns only (no summary or strategy). */
export async function GET(req: NextRequest) {
  const access = await getLegalAccess();
  if (!access.member || level(access, "reports.export") === "none") {
    if (access.userId) await legalLog("access_denied", "export", null, null, "/legal/matters/export");
    return notFoundResponse();
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const rows = filterMatters(await listMatters(), sp, access.userId);
  const filters = Object.entries(sp).map(([k, v]) => `${k}=${v}`).join("; ");
  await legalLog("export", "legal_matters", null, null, `Litigation register CSV, ${rows.length} rows${filters ? ` (${filters})` : ""}`);
  return legalCsv(
    `mylegal-register-${new Date().toISOString().slice(0, 10)}.csv`,
    "Litigation register",
    filters,
    ["Ref", "Title", "Type", "Category", "Position", "Parties", "Court", "Court reference", "Jurisdiction", "Department", "Legal officer", "Risk", "Confidentiality", "Stage", "Intake date", "Last reviewed"],
    rows.map((m) => [
      m.ref, m.title, MATTER_TYPE_LABEL[m.matter_type] ?? m.matter_type, m.category, POSITION_LABEL[m.position] ?? m.position, m.parties.join("; "),
      m.court, m.external_ref, m.jurisdiction, m.department, m.officer_name, RISK_LABEL[m.risk_rating], CONFIDENTIALITY_LABEL[m.confidentiality],
      STAGE_LABEL[m.stage], m.intake_date, m.last_reviewed,
    ]),
  );
}
