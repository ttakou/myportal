import Link from "next/link";
import { can, level, requireGrcCap } from "@/lib/grc/access";
import { listFinalReports, listReleasedFindings } from "@/lib/grc/audit-data";
import { listPeople } from "@/lib/grc/data";
import { AGREEMENT_LABEL, FINDING_RATING_LABEL, FINDING_STATUS_LABEL } from "@/lib/grc/audit";
import { Card, fmtDate } from "../_components/bits";
import { RespondForm } from "../_components/audit-forms";

/**
 * Management's view of internal audit: released findings for the departments
 * the user may see, the response form where they may answer, and the final
 * reports they may read. Draft findings and working papers never appear here.
 */
export default async function ManagementFindings() {
  const access = await requireGrcCap("/grc/findings", "findings.view");
  const [findings, reports, people] = await Promise.all([listReleasedFindings(), listFinalReports(), listPeople()]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const waiting = findings.filter((f) => f.status === "released");
  const rest = findings.filter((f) => f.status !== "released");
  const row = (f: (typeof findings)[number]) => (
    <li key={f.id} className="rounded-md border p-3">
      <p className="font-medium">{f.engagement_ref} {f.ref} · {f.title}</p>
      <p className="text-xs text-muted-foreground">{f.rating ? FINDING_RATING_LABEL[f.rating] : "—"} · {f.department} · {FINDING_STATUS_LABEL[f.status]} · released {fmtDate(f.released_at)}</p>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm md:grid-cols-[9rem_1fr]">
        <dt className="text-muted-foreground">Condition</dt><dd>{f.condition}</dd>
        <dt className="text-muted-foreground">Cause</dt><dd>{f.cause}</dd>
        <dt className="text-muted-foreground">Effect</dt><dd>{f.effect}</dd>
        <dt className="text-muted-foreground">Recommendation</dt><dd>{f.recommendation}</dd>
        {f.response_agreement && (
          <><dt className="text-muted-foreground">Response</dt><dd><strong>{AGREEMENT_LABEL[f.response_agreement]}</strong> — {f.response} <span className="text-xs text-muted-foreground">({nameOf.get(f.response_by ?? "") ?? "—"}, {fmtDate(f.response_at)})</span></dd></>
        )}
      </dl>
      {f.status === "released" && can(access, "findings.respond", f.department, null) && <RespondForm findingId={f.id} />}
      {f.status === "responded" && level(access, "actions.edit") !== "none" && (
        <Link href={`/grc/actions/new?finding=${f.id}`} className="mt-2 inline-block text-sm font-medium underline">+ Action to address this finding</Link>
      )}
    </li>
  );
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit findings</h1>
        <p className="text-sm text-muted-foreground">Findings Internal Audit has released for your departments. Your response is recorded and goes into the final report.</p>
      </div>
      <Card title={`Waiting for a response · ${waiting.length}`}>
        <ul className="space-y-3">{waiting.map(row)}{waiting.length === 0 && <li className="text-sm text-muted-foreground">Nothing waiting.</li>}</ul>
      </Card>
      {rest.length > 0 && (
        <Card title="Answered or closed">
          <ul className="space-y-3">{rest.map(row)}</ul>
        </Card>
      )}
      <Card title="Final reports">
        <ul className="divide-y text-sm">
          {reports.map((r) => (
            <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2">
              <Link href={`/grc/audit/report/${r.id}`} className="font-medium hover:underline">{r.engagement_ref} · {r.engagement_title}</Link>
              <span className="text-muted-foreground">v{r.version} · issued {fmtDate(r.issued_at)}</span>
            </li>
          ))}
          {reports.length === 0 && <li className="py-2 text-muted-foreground">No final report you may read yet.</li>}
        </ul>
      </Card>
    </div>
  );
}
