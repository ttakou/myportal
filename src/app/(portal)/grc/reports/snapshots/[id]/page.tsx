import Link from "next/link";
import { notFound } from "next/navigation";
import { grcLog, level, requireGrcCap } from "@/lib/grc/access";
import { listPeople } from "@/lib/grc/data";
import { getSnapshot } from "@/lib/grc/reports-data";
import { PrintButton } from "@/app/offshore-manifest/[id]/print-button";
import { CONFIDENTIAL } from "@/lib/grc/report-export";
import { fmtDate, fmtDateTime } from "../../../_components/bits";
import { FiguresState, FiguresView } from "../../../_components/figures-view";
import { SnapshotDecision } from "../../../_components/report-forms";

/** A period-end snapshot: frozen figures, draft until someone else approves them (REP-03). */
export default async function SnapshotPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireGrcCap(`/grc/reports/snapshots/${id}`, "reports.view");
  const s = await getSnapshot(id);
  if (!s) notFound();
  await grcLog("view", "grc_report_snapshots", s.id, s.ref, `Opened snapshot (${s.status})`);
  const people = await listPeople();
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const mine = s.created_by === access.userId;
  const canApprove = s.status === "draft" && !mine && level(access, "reports.approve") !== "none";
  const canExport = level(access, "reports.export") !== "none";

  return (
    <div className="space-y-4">
      <Link href="/grc/reports" className="text-sm text-muted-foreground hover:underline print:hidden">← Reports</Link>
      <p className="text-xs font-semibold uppercase tracking-wide text-red-800">{CONFIDENTIAL}</p>
      <header className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4">
        <div>
          <p className="text-xs text-muted-foreground">{s.ref} · {s.departments ? s.departments.join(", ") : "Whole organisation"}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{s.label}</h1>
          <p className="mt-2 text-sm text-muted-foreground">Period {fmtDate(s.period_from)} – {fmtDate(s.period_to)} · figures as of {fmtDate(s.figures.as_of)}</p>
          <p className="text-sm text-muted-foreground">Filters: {s.filters.text ?? "—"}</p>
          <p className="text-sm text-muted-foreground">Taken by {nameOf.get(s.created_by) ?? "—"} on {fmtDateTime(s.created_at)}</p>
          {s.status === "approved" && (
            <p className="text-sm">Approved by <strong>{nameOf.get(s.approved_by ?? "") ?? "—"}</strong> on {fmtDateTime(s.approved_at!)}{s.approval_note ? ` — ${s.approval_note}` : ""}</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">Printed {fmtDateTime(new Date().toISOString())}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <FiguresState state={s.status} />
          {canExport && (
            <div className="flex flex-wrap items-center gap-3 text-sm print:hidden">
              <a href={`/grc/reports/snapshots/${s.id}/export?format=xlsx`} className="font-medium underline">Excel</a>
              <a href={`/grc/reports/snapshots/${s.id}/export?format=csv`} className="font-medium underline">CSV</a>
              <PrintButton />
            </div>
          )}
        </div>
      </header>
      {s.status === "draft" && (
        <SnapshotDecision
          id={s.id}
          canApprove={canApprove}
          canDelete={mine}
          approveReason={mine ? "You took this snapshot; someone else with approval authority must approve it." : "Approval needs the report approval authority."}
        />
      )}
      <FiguresView f={s.figures} />
    </div>
  );
}
