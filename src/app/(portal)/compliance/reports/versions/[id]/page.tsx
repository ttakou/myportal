import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSnapshot } from "@/lib/compliance/data";
import { pct, ratio, type Kpis } from "@/lib/compliance/psc";
import { DOMAIN_LABEL, isDomain } from "@/lib/compliance/registers";
import type { RegisterKpi } from "@/lib/compliance/data";
import { Card, fmtDate, fmtDateTime } from "../../../_components/ui";
import { PrintButton } from "../../../_components/print-button";
import { SnapshotSteps } from "../../../_components/completion-forms";

/** A frozen report version: the figures as approved, with their definitions and scope. */
export default async function ReportVersion({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/reports/versions/${id}`, "reports.view");
  const s = await getSnapshot(id);
  if (!s) {
    await cmpLog("access_denied", "cmp_report_snapshots", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/reports/versions/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_report_snapshots", s.id, s.ref, "Opened the report version");
  const k = s.figures as unknown as Kpis;
  const regs = (s.registers ?? []) as RegisterKpi[];
  const row = (label: string, value: string, num: number | string, den: number | string, def: string) => (
    <tr key={label}><td className="py-1.5">{label}</td><td className="font-semibold">{value}</td><td>{num}</td><td>{den}</td><td className="text-xs text-muted-foreground">{def}</td></tr>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-muted-foreground">{s.ref} · {s.status === "approved" ? `approved by ${s.approved_by_name}, ${s.approved_at ? fmtDateTime(s.approved_at) : ""}` : s.status} · taken by {s.created_by_name}, {fmtDateTime(s.created_at)}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{s.title}</h1>
          <p className="text-sm text-muted-foreground">Period {fmtDate(s.filters.from)} – {fmtDate(s.filters.to)}{Object.entries(s.filters).filter(([a]) => !["from", "to"].includes(a)).map(([a, b]) => ` · ${a} ${b}`).join("")} · scope {k.scope === "all" ? "all records" : "assigned"}</p>
          {s.note && <p className="text-sm">{s.note}</p>}
        </div>
        <div className="flex items-center gap-2 print:hidden">
          <PrintButton />
          <SnapshotSteps id={s.id} status={s.status} canApprove={level(access, "reports.export") === "all" && s.created_by !== access.userId} />
        </div>
      </div>
      <p className="hidden text-xs print:block">CONFIDENTIAL — MyCompliance — internal use only · {s.ref} · {s.status}</p>
      {s.status === "withdrawn" && <p className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">This version was withdrawn and must not be relied on.</p>}
      <Card title="Indicators">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1 font-medium">Indicator</th><th scope="col" className="py-1 font-medium">Value</th><th scope="col" className="py-1 font-medium">Numerator</th><th scope="col" className="py-1 font-medium">Denominator</th><th scope="col" className="py-1 font-medium">Definition</th></tr></thead>
          <tbody className="divide-y">
            {row("On-time compliance", pct(ratio(k.on_time, k.due)), k.on_time, k.due, "Due activities verified on time ÷ due activities")}
            {row("Verified", pct(ratio(k.verified, k.due)), k.verified, k.due, "Due activities verified or remediated ÷ due activities")}
            {row("Overdue", String(k.overdue), k.overdue, "", `${k.critical_overdue} critical`)}
            {row("Evidence complete", pct(ratio(k.evidence_complete, k.verified)), k.evidence_complete, k.verified, "Verified with an approved file ÷ verified")}
            {row("Ownership", pct(ratio(k.owned_obligations, k.active_obligations)), k.owned_obligations, k.active_obligations, "Active obligations with an owner ÷ active obligations")}
            {row("Open non-compliance", String(k.exceptions.open), k.exceptions.open, "", `${k.exceptions.critical_open} critical`)}
            {row("Permits — required expired", String(k.permits.expired_required), k.permits.expired_required, "", `${k.permits.renewal_due} renewal due`)}
            {row("PSC achieved", pct(ratio(k.psc.achieved, k.psc.commitments)), k.psc.achieved, k.psc.commitments, `${k.psc.at_risk} at risk`)}
          </tbody>
        </table>
        {k.exceptions.penalties.length > 0 && <p className="mt-2 text-xs">Penalties: {k.exceptions.penalties.map((p) => `${new Intl.NumberFormat("en-GB").format(p.amount)} ${p.currency}`).join(" · ")}</p>}
      </Card>
      <Card title="By department">
        <ul className="text-sm">{k.by_department.map((d) => <li key={d.key ?? "-"}>{d.key ?? "—"}: {pct(ratio(d.on_time, d.due))} on time ({d.on_time}/{d.due}) · {d.overdue} overdue</li>)}</ul>
      </Card>
      {regs.length > 0 && (
        <Card title="Domain registers">
          <ul className="text-sm">{regs.map((d) => <li key={d.domain}>{isDomain(d.domain) ? DOMAIN_LABEL[d.domain] : d.domain}: {d.current} current · {d.overdue} overdue · {d.expired} expired · {d.flagged} flagged</li>)}</ul>
        </Card>
      )}
      <p className="text-xs text-muted-foreground print:hidden"><Link href="/compliance/reports" className="underline">Back to the live dashboard</Link></p>
    </div>
  );
}
