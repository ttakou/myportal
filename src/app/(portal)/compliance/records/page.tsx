import { cmpLog, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listRecordFiles } from "@/lib/compliance/data";
import { Card, fmtDate, today as todayIn } from "../_components/ui";
import { HoldControls } from "../_components/completion-forms";

const CONTAINER: Record<string, string> = {
  submission: "Evidence", source: "Legal source", permit: "Permit", exception: "Non-compliance", commitment: "PSC commitment", contract: "Contract",
  register: "Register item", assignment: "Directive assignment", lc_indicator: "Local content", change: "Regulatory change", correspondence: "Correspondence", asm_response: "Self-assessment",
};

/** Records (CMP-EVD-006): retention, legal hold and disposal of compliance files. */
export default async function Records({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const sp = await searchParams;
  await requireCmpCap("/compliance/records", "records.hold", "all");
  const today = todayIn();
  const [held, disposable, found, settings] = await Promise.all([
    listRecordFiles({ held: true }),
    listRecordFiles({ disposable: today }),
    sp.q ? listRecordFiles({ q: sp.q.slice(0, 80) }) : Promise.resolve([]),
    getSettings(),
  ]);
  await cmpLog("view", "cmp_files", null, null, "Opened records & legal hold");
  const row = (f: (typeof held)[number]) => (
    <li key={f.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
      <span>
        <span className="font-medium">{f.original_filename ?? f.reference ?? "—"}</span>
        <span className="block text-xs text-muted-foreground">{CONTAINER[f.container] ?? f.container} · added {fmtDate(f.uploaded_at)} · keep until {fmtDate(f.retention_until)}{f.legal_hold ? ` · ON HOLD: ${f.hold_reason ?? ""}` : ""}{f.disposed_at ? ` · disposed ${fmtDate(f.disposed_at)}` : ""}</span>
      </span>
      {!f.disposed_at && <HoldControls id={f.id} held={f.legal_hold} disposable={!!f.retention_until && f.retention_until <= today} />}
    </li>
  );
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Records &amp; legal hold</h1>
        <p className="text-sm text-muted-foreground">Compliance files are kept {settings.retentionYears} years from upload (set in Access &amp; settings). A file on legal hold cannot be disposed of; disposal is possible only after retention, removes the stored file and keeps its record and history.</p>
      </div>
      <Card title="Find a file" actions={<form action="/compliance/records" className="flex gap-2"><input name="q" defaultValue={sp.q ?? ""} placeholder="File name or reference…" className="rounded-md border px-2 py-1 text-sm" /></form>}>
        <ul className="divide-y text-sm">{found.map(row)}{sp.q && found.length === 0 && <li className="py-2 text-muted-foreground">No file found.</li>}{!sp.q && <li className="py-2 text-muted-foreground">Search to place a file on hold.</li>}</ul>
      </Card>
      <Card title={`On legal hold · ${held.length}`}><ul className="divide-y text-sm">{held.map(row)}{held.length === 0 && <li className="py-2 text-muted-foreground">None.</li>}</ul></Card>
      <Card title={`Retention ended — may be disposed of · ${disposable.length}`}><ul className="divide-y text-sm">{disposable.map(row)}{disposable.length === 0 && <li className="py-2 text-muted-foreground">None.</li>}</ul></Card>
    </div>
  );
}
