import Link from "next/link";
import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { legalLog, requireLegalCap } from "@/lib/legal/access";
import { getTrail, type TrailEntry } from "@/lib/legal/data";
import { fmtDateTime } from "../_components/ui";

type SP = Promise<Record<string, string | undefined>>;

const EVENTS = ["create", "update", "delete", "view", "export", "workflow", "deliver", "access_denied"];
const ENTITIES: Record<string, string> = {
  legal_matters: "Matter",
  legal_matter_parties: "Matter party",
  legal_parties: "Party",
  legal_proceedings: "Proceeding",
  legal_matter_links: "Matter link",
  legal_chronology: "Chronology",
  legal_tasks: "Task",
  legal_members: "Matter access",
  legal_closures: "Closure / reopening",
  legal_deadlines: "Deadline / hearing",
  legal_deadline_changes: "Reschedule",
  legal_documents: "Document",
  legal_document_versions: "Document version",
  legal_holds: "Legal hold",
  legal_exposures: "Exposure assessment",
  legal_provisions: "Provision",
  legal_firms: "Firm",
  legal_engagements: "Engagement",
  legal_costs: "Cost / payment",
  legal_decisions: "Decision",
  legal_settlements: "Settlement",
  legal_obligations: "Obligation",
  finance: "Financial view",
  reports: "Dashboard",
  legal_advice_requests: "Legal request",
  legal_advice_messages: "Request message",
  legal_advice_opinions: "Opinion",
  legal_powers: "Power of attorney",
  legal_entities: "Company entity",
  legal_corporate_records: "Corporate record",
  legal_library_items: "Library item",
  legal_files: "File",
  legal_access: "Access grant",
  legal_roles: "Role",
  legal_settings: "Settings",
  module: "MyLegal",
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

export default async function LegalTrail({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  await requireLegalCap("/legal/trail", "log.view", "all");
  const page = Math.max(0, Number(sp.page) || 0);
  const { rows, more } = await getTrail({ event: sp.event, entity: sp.entity, q: sp.q, from: sp.from, to: sp.to, page });
  await legalLog("view", "audit_trail", null, null, `Read the audit trail (page ${page + 1})`);
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][]);
  const pageLink = (p: number) => {
    const x = new URLSearchParams(qs);
    if (p) x.set("page", String(p));
    return `/legal/trail?${x.toString()}`;
  };
  const field = "h-9 rounded-md border bg-background px-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audit trail</h1>
          <p className="text-sm text-muted-foreground">Every action in MyLegal, newest first. Nobody can edit or delete it, including administrators. Reading it is recorded too.</p>
        </div>
        <a href={`/legal/trail/export?${qs.toString()}`} className={buttonVariants({ variant: "outline", size: "sm" })}><Download className="h-4 w-4" /> Export CSV</a>
      </div>
      <form action="/legal/trail" className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        <label className="flex min-w-[12rem] flex-[2] flex-col gap-1 text-xs text-muted-foreground">Search ref or detail<input name="q" defaultValue={sp.q} className={field} placeholder="LEG-2026-001, closed…" /></label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Event
          <select name="event" defaultValue={sp.event ?? ""} className={field}><option value="">All</option>{EVENTS.map((e) => <option key={e} value={e}>{e.replace("_", " ")}</option>)}</select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Record type
          <select name="entity" defaultValue={sp.entity ?? ""} className={field}><option value="">All</option>{Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">From<input type="date" name="from" defaultValue={sp.from} className={field} /></label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">To<input type="date" name="to" defaultValue={sp.to} className={field} /></label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Apply</button>
        {qs.toString() && <Link href="/legal/trail" className="text-sm text-muted-foreground hover:underline">Clear</Link>}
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
