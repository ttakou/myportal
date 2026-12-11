import { NextResponse, type NextRequest } from "next/server";
import { cmpLog, getCmpAccess, level } from "@/lib/compliance/access";
import { getKpis, listCommitments, listExceptions, listObligations, listOccurrences, listRegisterItems } from "@/lib/compliance/data";
import { DOMAIN_LABEL, FLAG_LABEL, isDomain, itemFlag, ITEM_FLAG_LABEL, KIND_LABEL, OUTCOME_LABEL, STATUS_LABEL as ITEM_STATUS_LABEL } from "@/lib/compliance/registers";
import { createClient } from "@/lib/supabase/server";
import { buildXlsx, type CellValue } from "@/lib/xlsx";
import { COMMITMENT_CATEGORY_LABEL, COMMITMENT_STATUS_LABEL, csvDocument, describeReportFilter, parseReportFilter, pct, ratio, type Cell, type ReportFilter } from "@/lib/compliance/psc";
import { FREQUENCY_LABEL, OBLIGATION_STATUS_LABEL, OCCURRENCE_STATUS_LABEL, SEVERITY_LABEL } from "@/lib/compliance/rules";
import { EXCEPTION_STATUS_LABEL } from "@/lib/compliance/stage2";

export const dynamic = "force-dynamic";

const TYPES = ["indicators", "activities", "obligations", "exceptions", "commitments", "register"] as const;
type ExportType = (typeof TYPES)[number];
const notFound = () => new NextResponse("Not found", { status: 404 });

const match = (f: ReportFilter, r: { department?: string | null; category?: string | null; severity?: string | null; entity?: string | null; asset?: string | null }) =>
  (!f.department || r.department === f.department) &&
  (!f.category || r.category === undefined || r.category === f.category) &&
  (!f.severity || r.severity === undefined || r.severity === f.severity) &&
  (!f.entity || r.entity === undefined || r.entity === f.entity) &&
  (!f.asset || r.asset === undefined || r.asset === f.asset);

/**
 * Controlled exports (CMP-RPT-004): only for holders of reports.export, rows
 * limited by the reader's own record access, classified and recorded.
 */
export async function GET(req: NextRequest) {
  const access = await getCmpAccess();
  const type = req.nextUrl.searchParams.get("type") as ExportType;
  if (!access.member || level(access, "reports.export") === "none" || !TYPES.includes(type)) {
    if (access.userId && access.member) await cmpLog("access_denied", "reports", null, null, `/compliance/reports/export?type=${type ?? ""}`);
    return notFound();
  }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Douala" });
  const f = parseReportFilter(Object.fromEntries(req.nextUrl.searchParams.entries()), today);
  const filters = describeReportFilter(f);
  const { data: prof } = await createClient().from("profiles").select("full_name, email").eq("id", access.userId).maybeSingle();
  const me = String(prof?.full_name || prof?.email || access.userId);

  let title = "";
  let header: string[] = [];
  let rows: Cell[][] = [];

  if (type === "indicators") {
    const k = await getKpis(f);
    if (!k) return notFound();
    title = "Compliance indicators";
    header = ["Indicator", "Value", "Numerator", "Denominator", "Definition"];
    rows = [
      ["Scope", k.scope === "all" ? "All records" : "Own departments and assignments", "", "", ""],
      ["On-time compliance", pct(ratio(k.on_time, k.due)), k.on_time, k.due, "Due activities verified on time ÷ due activities"],
      ["Verified", pct(ratio(k.verified, k.due)), k.verified, k.due, "Due activities verified or remediated ÷ due activities"],
      ["Completed late", k.completed_late, "", "", "Verified with evidence after the due date"],
      ["Overdue", k.overdue, "", "", "Open after the current due date"],
      ["Critical overdue", k.critical_overdue, "", "", ""],
      ["Awaiting verification", k.pending_verification, "", "", ""],
      ["Evidence complete", pct(ratio(k.evidence_complete, k.verified)), k.evidence_complete, k.verified, "Verified with an approved file ÷ verified"],
      ["Ownership", pct(ratio(k.owned_obligations, k.active_obligations)), k.owned_obligations, k.active_obligations, "Active obligations with an owner ÷ active obligations"],
      ["Open non-compliance", k.exceptions.open, "", "", `${k.exceptions.critical_open} critical`],
      ["Permits expired (required)", k.permits.expired_required, "", "", ""],
      ["Permits renewal due", k.permits.renewal_due, "", "", ""],
      ["PSC achieved", pct(ratio(k.psc.achieved, k.psc.commitments)), k.psc.achieved, k.psc.commitments, "Verified achieved or partially achieved ÷ commitments"],
      ["PSC at risk", k.psc.at_risk, "", "", "Open, not submitted, past due"],
      ...k.exceptions.penalties.map((p) => [`Penalties (${p.currency})`, p.amount, "", "", "Recorded in the period"] as Cell[]),
      ...k.by_department.map((d) => [`Department: ${d.key ?? "—"}`, pct(ratio(d.on_time, d.due)), d.on_time, d.due, `${d.overdue} overdue`] as Cell[]),
    ];
  } else if (type === "activities") {
    const list = (await listOccurrences()).filter((o) => o.original_due >= f.from && o.original_due <= f.to && o.status !== "cancelled" && match(f, o));
    title = "Compliance activities";
    header = ["Obligation", "Title", "Period", "Department", "Category", "Severity", "Original due", "Current due", "Status", "Completed on", "Late", "Owner"];
    rows = list.map((o) => [o.obligation_ref, o.obligation_title, o.period_label, o.department, o.category, SEVERITY_LABEL[o.severity] ?? o.severity, o.original_due, o.due_date, OCCURRENCE_STATUS_LABEL[o.status] ?? o.status, o.completed_on, o.completed_late ? "yes" : "", o.owner_name]);
  } else if (type === "obligations") {
    const list = (await listObligations()).filter((o) => match(f, o));
    title = "Obligations register";
    header = ["Ref", "Title", "Department", "Category", "Entity", "Asset", "Authority", "Frequency", "Severity", "Status", "Owner", "Deputy", "Reviewer", "Version"];
    rows = list.map((o) => [o.ref, o.title, o.department, o.category, o.entity, o.asset, o.authority, FREQUENCY_LABEL[o.frequency] ?? o.frequency, SEVERITY_LABEL[o.severity] ?? o.severity, OBLIGATION_STATUS_LABEL[o.status] ?? o.status, o.owner_name, o.deputy_name, o.reviewer_name, o.version]);
  } else if (type === "exceptions") {
    const list = (await listExceptions()).filter((e) => e.detected_on >= f.from && e.detected_on <= f.to && match(f, { department: e.department, severity: e.severity }));
    title = "Non-compliance register";
    header = ["Ref", "Title", "Detected", "Department", "Severity", "Status", "Obligation", "Permit", "Owner", "Remediation due", "Penalty", "Penalty currency", "Closed"];
    rows = list.map((e) => [e.ref, e.title, e.detected_on, e.department, SEVERITY_LABEL[e.severity] ?? e.severity, EXCEPTION_STATUS_LABEL[e.status] ?? e.status, e.obligation_ref, e.permit_ref, e.owner_name, e.due_date, e.penalty_amount, e.penalty_currency, e.closed_at]);
  } else if (type === "register") {
    const domain = req.nextUrl.searchParams.get("domain") ?? "";
    if (!isDomain(domain) || level(access, `domain.${domain}`) === "none") return notFound();
    const who = (req.nextUrl.searchParams.get("counterparty") ?? "").trim();
    // Restricted items are already withheld by row security from readers not cleared for them.
    const list = (await listRegisterItems(domain)).filter((i) => !["cancelled", "superseded"].includes(i.status) && (!who || i.counterparty === who) && (!f.department || i.department === f.department) && (!f.severity || i.severity === f.severity));
    title = `${DOMAIN_LABEL[domain]}${who ? ` — ${who}` : ""}`;
    header = ["Ref", "Type", "Item", "Department", "Counterparty", "Counterparty ref", "Agreement", "Equipment", "Asset", "Period", "Due", "Valid until", "State", "Status", "Review flag", "Outcome", "Amount", "Currency", "Source system", "External ref", "Source as of", "Approval ref", "Owner", "Verified by", "Verified at"];
    rows = list.map((i) => [i.ref, KIND_LABEL[domain][i.kind] ?? i.kind, i.title, i.department, i.counterparty, i.counterparty_ref, i.agreement, i.equipment_ref, i.asset, i.period_label, i.due_date, i.expiry_date, ITEM_FLAG_LABEL[itemFlag(i, today)], ITEM_STATUS_LABEL[i.status] ?? i.status, i.review_flag ? FLAG_LABEL[i.review_flag] : "", i.outcome ? OUTCOME_LABEL[i.outcome] : "", i.amount, i.currency, i.external_system, i.external_ref, i.external_as_of, i.approval_ref, i.owner_name, i.verified_by_name, i.verified_at]);
  } else {
    if (level(access, "psc.view") === "none") return notFound();
    const list = (await listCommitments()).filter((c) => !f.department || c.department === f.department);
    title = "PSC commitments";
    header = ["Ref", "Contract", "Contract year", "Calendar year", "Category", "Commitment", "Clause", "Department", "Due", "Unit", "Committed qty", "Actual qty", "Currency", "Committed value", "Actual value", "Approval ref", "Status", "Owner", "Verified by", "Verified at"];
    rows = list.map((c) => [c.ref, `${c.contract_ref} ${c.contract_name}`, c.contract_year, c.calendar_year, COMMITMENT_CATEGORY_LABEL[c.category] ?? c.category, c.title, c.clause_ref ?? c.article, c.department, c.due_date, c.unit, c.committed_quantity, c.actual_quantity, c.currency, c.committed_value, c.actual_value, c.approval_ref, COMMITMENT_STATUS_LABEL[c.status] ?? c.status, c.owner_name, c.verified_by_name, c.verified_at]);
  }

  const xlsx = req.nextUrl.searchParams.get("format") === "xlsx";
  await cmpLog("export", "reports", null, null, `${title} ${xlsx ? "Excel" : "CSV"} (${rows.length} rows) — ${filters}`);
  if (xlsx) {
    const book = buildXlsx([
      { name: "Data", rows: [header, ...(rows as CellValue[][])] },
      { name: "About", rows: [["CONFIDENTIAL — MyCompliance — internal use only"], [title], [`Exported ${new Date().toISOString()} (UTC) by ${me}`], [`Filters: ${filters || "none"}`], ["Only the records the exporter may see are included."]] },
    ]);
    return new NextResponse(new Blob([new Uint8Array(book)]), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="mycompliance-${type}-${today}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }
  const body = csvDocument(title, me, filters, header, rows);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mycompliance-${type}-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
