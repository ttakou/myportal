import Link from "next/link";
import { Download } from "lucide-react";
import { grcLog, requireGrcCap } from "@/lib/grc/access";
import { getTrail, type TrailEntry } from "@/lib/grc/data";
import { buttonVariants } from "@/components/ui/button";
import { fmtDateTime } from "../_components/bits";

type SP = Promise<Record<string, string | undefined>>;

const EVENTS = ["create", "update", "delete", "workflow", "view", "export", "access_denied"];
const ENTITIES: Record<string, string> = {
  grc_risks: "Risk",
  grc_risk_assessments: "Assessment",
  grc_controls: "Control",
  grc_risk_controls: "Risk–control link",
  grc_control_tests: "Control test",
  grc_deficiencies: "Deficiency",
  grc_audit_universe: "Audit universe",
  grc_audit_plans: "Audit plan",
  grc_engagements: "Engagement",
  grc_workpapers: "Working paper",
  grc_review_notes: "Review note",
  grc_findings: "Finding",
  grc_audit_reports: "Audit report",
  grc_actions: "Action",
  grc_action_updates: "Action update",
  grc_action_extensions: "Extension",
  grc_risk_reviews: "Risk review",
  grc_report_snapshots: "Report snapshot",
  grc_report_schedules: "Report schedule",
  reports: "Dashboard",
  grc_access: "Access grant",
  grc_roles: "Role",
  grc_settings: "Settings",
  module: "MyGRC",
  page: "Page",
  export: "Export",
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

export default async function GrcTrail({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  await requireGrcCap("/grc/trail", "log.view");
  const page = Math.max(0, Number(sp.page) || 0);
  const { rows, more } = await getTrail({ event: sp.event, entity: sp.entity, q: sp.q, from: sp.from, to: sp.to, page });
  await grcLog("view", "audit_trail", null, null, `Read the audit trail (page ${page + 1})`);
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][]);
  const pageLink = (p: number) => {
    const x = new URLSearchParams(qs);
    if (p) x.set("page", String(p));
    return `/grc/trail?${x.toString()}`;
  };
  const field = "h-9 rounded-md border bg-background px-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audit trail</h1>
          <p className="text-sm text-muted-foreground">Every action in MyGRC, newest first. Nobody can edit or delete it, including administrators. Reading it is recorded too.</p>
        </div>
        <a href={`/grc/trail/export?${qs.toString()}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Download className="h-4 w-4" /> Export CSV
        </a>
      </div>
      <form action="/grc/trail" className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        <label className="flex min-w-[12rem] flex-[2] flex-col gap-1 text-xs text-muted-foreground">
          Search ref or detail
          <input name="q" defaultValue={sp.q} className={field} placeholder="R-001, approve…" />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Event
          <select name="event" defaultValue={sp.event ?? ""} className={field}>
            <option value="">All</option>
            {EVENTS.map((e) => <option key={e} value={e}>{e.replace("_", " ")}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Record type
          <select name="entity" defaultValue={sp.entity ?? ""} className={field}>
            <option value="">All</option>
            {Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          From
          <input type="date" name="from" defaultValue={sp.from} className={field} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          To
          <input type="date" name="to" defaultValue={sp.to} className={field} />
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Apply</button>
        {qs.toString() && <Link href="/grc/trail" className="text-sm text-muted-foreground hover:underline">Clear</Link>}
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
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">Nothing matches.</td></tr>
            )}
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
