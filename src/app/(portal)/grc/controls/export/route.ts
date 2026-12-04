import { getGrcAccess, grcLog, level } from "@/lib/grc/access";
import { listControls } from "@/lib/grc/controls-data";
import { listRisks } from "@/lib/grc/data";
import { grcCsv, notFoundResponse } from "@/lib/grc/csv";
import { AUTOMATION_LABEL, FREQUENCY_LABEL, NATURE_LABEL, overallResult, RESULT_LABEL } from "@/lib/grc/controls";
import { ratingText } from "@/lib/grc/scoring";

export const dynamic = "force-dynamic";

/** Risk–control matrix (CTRL-02): one row per risk–control link, plus controls linked to nothing. */
export async function GET() {
  const access = await getGrcAccess();
  if (!access.member || level(access, "reports.export") === "none" || level(access, "controls.view") === "none") {
    if (access.userId) await grcLog("access_denied", "export", null, null, "/grc/controls/export");
    return notFoundResponse();
  }
  const [controls, risks] = await Promise.all([listControls(), listRisks()]);
  const riskById = new Map(risks.map((r) => [r.id, r]));
  const rows: (string | number | null)[][] = [];
  for (const c of controls) {
    const self = c.latest.self ? RESULT_LABEL[overallResult(c.latest.self.design_result, c.latest.self.operating_result)] : "Not tested";
    const audit = c.latest.audit ? RESULT_LABEL[overallResult(c.latest.audit.design_result, c.latest.audit.operating_result)] : "Not tested";
    const open = c.deficiencies.filter((d) => d.status !== "closed").length;
    const base = [c.ref, c.title, c.process, c.department, c.owner_name, NATURE_LABEL[c.nature], AUTOMATION_LABEL[c.automation], c.is_key ? "Key" : "Non-key", FREQUENCY_LABEL[c.frequency], self, audit, open, c.status];
    if (!c.risks.length) rows.push(["", "", "", ...base]);
    for (const link of c.risks) {
      const r = riskById.get(link.id);
      rows.push([link.ref, link.title, r ? ratingText((r.current ?? r.draft)?.residual_score) : "", ...base]);
    }
  }
  await grcLog("export", "grc_risk_controls", null, null, `Risk–control matrix CSV, ${rows.length} rows`);
  return grcCsv(
    `mygrc-risk-control-matrix-${new Date().toISOString().slice(0, 10)}.csv`,
    "Risk–control matrix",
    "",
    ["Risk ref", "Risk", "Residual", "Control ref", "Control", "Process", "Department", "Owner", "Type", "Manual / automated", "Key", "Frequency", "Latest self-assessment", "Latest audit test", "Open deficiencies", "Control status"],
    rows,
  );
}
