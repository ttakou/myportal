import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cmpLog, requireCmpCap } from "@/lib/compliance/access";
import { getTrail, type TrailEntry } from "@/lib/compliance/data";
import { fmtDateTime } from "../_components/ui";

type SP = Promise<Record<string, string | undefined>>;

const EVENTS = ["create", "update", "delete", "view", "workflow", "export", "access_denied"];
const ENTITIES: Record<string, string> = {
  cmp_obligations: "Obligation",
  cmp_obligation_clauses: "Obligation ↔ clause",
  cmp_occurrences: "Activity",
  cmp_submissions: "Submission",
  cmp_files: "Evidence / document",
  cmp_sources: "Source",
  cmp_source_clauses: "Clause",
  cmp_permits: "Permit",
  cmp_permit_renewals: "Permit renewal",
  cmp_exceptions: "Non-compliance",
  cmp_actions: "Corrective action",
  cmp_due_changes: "Due-date change",
  cmp_contracts: "PSC / contract",
  cmp_commitments: "PSC commitment",
  cmp_report_schedules: "Report schedule",
  cmp_register_items: "Register item",
  cmp_directive_assignments: "Directive assignment",
  cmp_lc_indicators: "Local content indicator",
  cmp_lc_targets: "Local content target",
  cmp_lc_measurements: "Local content figure",
  cmp_reg_changes: "Regulatory change",
  cmp_change_impacts: "Change impact",
  cmp_change_actions: "Change action",
  cmp_ethics_declarations: "Ethics declaration (decisions only)",
  cmp_ack_campaigns: "Acknowledgement campaign",
  cmp_acknowledgements: "Acknowledgement",
  cmp_asm_templates: "Assessment template",
  cmp_asm_questions: "Assessment question",
  cmp_asm_campaigns: "Assessment campaign",
  cmp_asm_responses: "Self-assessment",
  cmp_asm_answers: "Self-assessment answer",
  cmp_correspondence: "Regulatory correspondence",
  cmp_report_snapshots: "Report version",
  calendar_feed: "Calendar link",
  reports: "Reports & exports",
  cmp_access: "Access grant",
  cmp_roles: "Role",
  cmp_settings: "Settings",
  dashboard: "Dashboard",
  module: "MyCompliance",
  page: "Page",
  audit_trail: "Audit trail",
};

function summary(e: TrailEntry): string {
  if (e.detail) return e.detail;
  const keys = Object.keys(e.after ?? e.before ?? {}).filter((k) => !["updated_at", "tenant_id"].includes(k));
  if (e.event === "update") return `Changed: ${keys.join(", ")}`;
  if (e.event === "create") return "New record";
  if (e.event === "delete") return "Record deleted";
  return "";
}

export default async function ComplianceTrail({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  await requireCmpCap("/compliance/trail", "log.view", "all");
  const page = Math.max(0, Number(sp.page) || 0);
  const { rows, more } = await getTrail({ event: sp.event, entity: sp.entity, q: sp.q, page });
  await cmpLog("view", "audit_trail", null, null, `Read the audit trail (page ${page + 1})`);
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][]);
  const pageLink = (p: number) => {
    const x = new URLSearchParams(qs);
    if (p) x.set("page", String(p));
    return `/compliance/trail?${x.toString()}`;
  };
  const field = "h-9 rounded-md border bg-background px-2 text-sm";
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit trail</h1>
        <p className="text-sm text-muted-foreground">Every action in MyCompliance, newest first. Nobody can edit or delete it, including administrators. Reading it is recorded too.</p>
      </div>
      <form action="/compliance/trail" className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        <label className="flex min-w-[12rem] flex-[2] flex-col gap-1 text-xs text-muted-foreground">Search ref or detail<input name="q" defaultValue={sp.q} className={field} placeholder="OBL-0001, approve…" /></label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">Event<select name="event" defaultValue={sp.event ?? ""} className={field}><option value="">All</option>{EVENTS.map((e) => <option key={e} value={e}>{e.replace("_", " ")}</option>)}</select></label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">Record type<select name="entity" defaultValue={sp.entity ?? ""} className={field}><option value="">All</option>{Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Apply</button>
        {qs.toString() && <Link href="/compliance/trail" className="text-sm text-muted-foreground hover:underline">Clear</Link>}
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">When</th>
              <th scope="col" className="px-3 py-2 font-medium">Who</th>
              <th scope="col" className="px-3 py-2 font-medium">Event</th>
              <th scope="col" className="px-3 py-2 font-medium">Record</th>
              <th scope="col" className="px-3 py-2 font-medium">What</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((e) => (
              <tr key={e.id} className={e.event === "access_denied" ? "bg-red-50" : ""}>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{fmtDateTime(e.at)}</td>
                <td className="px-3 py-2">{e.actor}</td>
                <td className="px-3 py-2">{e.event === "access_denied" ? <strong className="text-red-900">access refused</strong> : e.event}</td>
                <td className="px-3 py-2">{ENTITIES[e.entity] ?? e.entity}{e.ref ? ` · ${e.ref}` : ""}</td>
                <td className="px-3 py-2">
                  <span className="break-words">{summary(e)}</span>
                  {(e.before || e.after) && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-muted-foreground">Before / after</summary>
                      <div className="mt-1 grid gap-2 md:grid-cols-2">
                        <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-[11px]">{JSON.stringify(e.before, null, 1) ?? "—"}</pre>
                        <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-[11px]">{JSON.stringify(e.after, null, 1) ?? "—"}</pre>
                      </div>
                    </details>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">Nothing matches.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-sm">
        {page > 0 ? <Link href={pageLink(page - 1)} className="hover:underline">← Newer</Link> : <span />}
        <span className="text-muted-foreground">Page {page + 1}</span>
        {more ? <Link href={pageLink(page + 1)} className="hover:underline">Older →</Link> : <span />}
      </div>
    </div>
  );
}
