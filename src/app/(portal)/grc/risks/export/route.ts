import type { NextRequest } from "next/server";
import { can, getGrcAccess, grcLog, level } from "@/lib/grc/access";
import { CATEGORY_LABEL, listRisks } from "@/lib/grc/data";
import { filterRisks } from "@/lib/grc/filter";
import { grcCsv, notFoundResponse } from "@/lib/grc/csv";
import { STATUS_LABEL, TREATMENT_LABEL } from "@/lib/grc/workflow";
import { ratingText } from "@/lib/grc/scoring";

export const dynamic = "force-dynamic";

/** Risk register CSV: only the rows the user may see, marked confidential, and recorded in the trail. */
export async function GET(req: NextRequest) {
  const access = await getGrcAccess();
  if (!access.member || level(access, "reports.export") === "none") {
    if (access.userId) await grcLog("access_denied", "export", null, null, "/grc/risks/export");
    return notFoundResponse();
  }
  const sp = Object.fromEntries(req.nextUrl.searchParams.entries());
  const risks = filterRisks(
    await listRisks(),
    sp,
    access.userId,
    (r) => can(access, "risks.approve", r.department, r.owner_id),
    level(access, "risks.review") === "all",
  );
  const filters = Object.entries(sp).map(([k, v]) => `${k}=${v}`).join("; ");
  await grcLog("export", "grc_risks", null, null, `Risk register CSV, ${risks.length} rows${filters ? ` (${filters})` : ""}`);
  return grcCsv(
    `mygrc-risk-register-${new Date().toISOString().slice(0, 10)}.csv`,
    "Risk register",
    filters,
    ["Ref", "Title", "Department", "Category", "Owner", "Status", "Inherent", "Residual", "Target", "Assessment", "Treatment", "Treatment due", "Next review", "Cause", "Event", "Consequence"],
    risks.map((r) => {
      const a = r.current ?? r.draft;
      return [
        r.ref, r.title, r.department, CATEGORY_LABEL[r.category] ?? r.category, r.owner_name, STATUS_LABEL[r.status],
        ratingText(a?.inherent_score), ratingText(a?.residual_score), ratingText(a?.target_score),
        a ? (r.current ? `v${a.version} approved` : `v${a.version} draft`) : "none",
        r.treatment ? TREATMENT_LABEL[r.treatment] : "", r.treatment_due ?? "", r.next_review ?? "",
        r.cause, r.event, r.consequence,
      ];
    }),
  );
}
