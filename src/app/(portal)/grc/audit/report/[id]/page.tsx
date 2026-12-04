import { notFound } from "next/navigation";
import { grcLog, requireGrc } from "@/lib/grc/access";
import { getReport } from "@/lib/grc/audit-data";
import { listPeople } from "@/lib/grc/data";
import { AGREEMENT_LABEL, FINDING_RATING_LABEL, type FindingRating } from "@/lib/grc/audit";
import { fmtDate, fmtDateTime } from "../../../_components/bits";
import { PrintButton } from "@/app/offshore-manifest/[id]/print-button";

type Snap = {
  engagement?: { ref: string; title: string; department: string; objective: string; scope: string | null; planned_start: string | null; planned_end: string | null };
  findings?: { ref: string; title: string; rating: FindingRating | null; criteria: string | null; condition: string | null; cause: string | null; effect: string | null; recommendation: string | null; response_agreement: string | null; response: string | null; response_at: string | null }[];
};

/** The issued report exactly as frozen at issue (AUD-05); the database decides who may open it, and each opening is recorded. */
export default async function AuditReportView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireGrc(`/grc/audit/report/${id}`);
  const r = await getReport(id);
  if (!r) notFound();
  const snap = r.snapshot as Snap;
  await grcLog("view", "grc_audit_reports", r.id, snap.engagement?.ref ?? null, `Opened ${r.status === "final" ? "final" : "draft"} report v${r.version}`);
  const people = await listPeople();
  const issuer = people.find((p) => p.id === r.issued_by)?.name ?? "—";
  const e = snap.engagement ?? r.engagement;
  return (
    <div className="mx-auto max-w-4xl space-y-5 bg-white p-6 text-slate-900 print:p-0">
      <div className="flex items-center justify-between print:hidden">
        <p className="text-xs text-muted-foreground">Opening and printing this report is recorded in the MyGRC audit trail.</p>
        <PrintButton />
      </div>
      <p className="text-xs font-semibold uppercase tracking-widest text-red-800">Confidential — Internal Audit report</p>
      <header className="border-b pb-3">
        <h1 className="text-2xl font-bold">{e?.ref} · {e?.title}</h1>
        <p className="text-sm text-slate-600">
          {e?.department} · fieldwork {fmtDate(e?.planned_start ?? null)} – {fmtDate(e?.planned_end ?? null)} · version {r.version} ·{" "}
          {r.status === "final" ? `issued ${fmtDateTime(r.issued_at!)} by ${issuer}` : "DRAFT — not issued"}
        </p>
      </header>
      <section>
        <h2 className="text-lg font-semibold">Objective and scope</h2>
        <p className="text-sm">{e?.objective}</p>
        {e?.scope && <p className="mt-1 whitespace-pre-wrap text-sm">{e.scope}</p>}
      </section>
      <section>
        <h2 className="text-lg font-semibold">Executive summary</h2>
        <p className="whitespace-pre-wrap text-sm">{r.summary}</p>
        {r.opinion && <p className="mt-2 text-sm"><strong>Overall opinion:</strong> {r.opinion}</p>}
      </section>
      <section>
        <h2 className="text-lg font-semibold">Findings ({snap.findings?.length ?? 0})</h2>
        {(snap.findings ?? []).map((f) => (
          <article key={f.ref} className="mt-3 break-inside-avoid rounded border p-3 text-sm">
            <h3 className="font-semibold">{f.ref} · {f.title} <span className="font-normal text-slate-600">— {f.rating ? FINDING_RATING_LABEL[f.rating] : "Not rated"}</span></h3>
            <dl className="mt-2 grid gap-x-4 gap-y-1 md:grid-cols-[9rem_1fr]">
              <dt className="text-slate-600">Criteria</dt><dd>{f.criteria}</dd>
              <dt className="text-slate-600">Condition</dt><dd>{f.condition}</dd>
              <dt className="text-slate-600">Cause</dt><dd>{f.cause}</dd>
              <dt className="text-slate-600">Effect</dt><dd>{f.effect}</dd>
              <dt className="text-slate-600">Recommendation</dt><dd>{f.recommendation}</dd>
              <dt className="text-slate-600">Management</dt>
              <dd><strong>{f.response_agreement ? AGREEMENT_LABEL[f.response_agreement] : "—"}</strong>{f.response ? ` — ${f.response}` : ""}</dd>
            </dl>
          </article>
        ))}
        {r.status === "draft" && <p className="mt-2 text-sm text-slate-600">Findings are frozen into the report when it is issued.</p>}
      </section>
      <section className="text-sm">
        <h2 className="text-lg font-semibold">Distribution</h2>
        <p>{r.distribution.length ? r.distribution.join(", ") : "—"}</p>
      </section>
    </div>
  );
}
