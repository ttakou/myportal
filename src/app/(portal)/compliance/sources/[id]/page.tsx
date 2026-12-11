import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSource, listFiles } from "@/lib/compliance/data";
import { APPLICABILITY_LABEL, OBLIGATION_STATUS_LABEL, SOURCE_TYPE_LABEL } from "@/lib/compliance/rules";
import { Card, fmtDate, fmtDateTime } from "../../_components/ui";
import { ClauseForm, RepealSource, SourceForm, ValidateSource } from "../../_components/forms";

/** One source: Legal's applicability decision, its clauses and the obligations mapped to each. */
export default async function SourceWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/sources/${id}`, "sources.view");
  const s = await getSource(id);
  if (!s) {
    await cmpLog("access_denied", "cmp_sources", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/sources/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_sources", s.id, s.ref, "Opened the source");
  const files = await listFiles("source", [s.id]);
  const manage = level(access, "sources.manage") !== "none";
  const validate = level(access, "sources.validate") !== "none";
  const current = s.status === "current";
  const linked = new Set(s.clauses.flatMap((c) => c.obligations.map((o) => o.id)));
  return (
    <div className="space-y-4">
      <header className="space-y-2 rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground"><span className="font-semibold text-foreground">{s.ref}</span> · {SOURCE_TYPE_LABEL[s.source_type]} · {s.version_label}{s.status !== "current" ? ` · ${s.status.toUpperCase()}` : ""}</p>
        <h1 className="text-2xl font-semibold tracking-tight">{s.title}</h1>
        <p className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">
          <span>{s.citation ?? "No citation"}</span>
          {s.authority && <span>{s.authority}</span>}
          {s.jurisdiction && <span>{s.jurisdiction}</span>}
          {s.effective_date && <span>Effective {fmtDate(s.effective_date)}</span>}
          <span>{linked.size} obligation{linked.size === 1 ? "" : "s"} mapped</span>
        </p>
        {s.summary && <p className="whitespace-pre-wrap text-sm">{s.summary}</p>}
        {s.supersedes_id && <p className="text-sm"><Link href={`/compliance/sources/${s.supersedes_id}`} className="underline">Previous version</Link></p>}
      </header>

      <Card title="Applicability (Legal)">
        <p className={`text-sm font-semibold ${s.applicability === "pending" ? "text-amber-800" : ""}`}>{APPLICABILITY_LABEL[s.applicability]}</p>
        {s.interpretation && <p className="mt-1 whitespace-pre-wrap text-sm">{s.interpretation}</p>}
        {s.validated_at && <p className="mt-1 text-xs text-muted-foreground">Decided by {s.validated_by_name}, {fmtDateTime(s.validated_at)}</p>}
        {validate && current && <div className="mt-3"><ValidateSource id={s.id} applicability={s.applicability} interpretation={s.interpretation} /></div>}
        {!validate && s.applicability === "pending" && <p className="mt-1 text-xs text-muted-foreground">Obligations from this source can be approved once Legal records that it applies.</p>}
      </Card>

      <Card title={`Clauses · ${s.clauses.length}`}>
        <ul className="mb-3 divide-y text-sm">
          {s.clauses.map((c) => (
            <li key={c.id} className="py-2">
              <p className="font-medium">{c.clause_ref}{c.summary ? <span className="font-normal text-muted-foreground"> — {c.summary}</span> : null}</p>
              {c.text && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{c.text}</p>}
              <p className="mt-1 text-xs">
                {c.obligations.length ? c.obligations.map((o) => <Link key={o.id} href={`/compliance/obligations/${o.id}`} className="mr-3 underline">{o.ref} · {o.title} ({OBLIGATION_STATUS_LABEL[o.status]})</Link>) : <span className="text-muted-foreground">No obligation mapped yet.</span>}
              </p>
            </li>
          ))}
          {s.clauses.length === 0 && <li className="py-2 text-muted-foreground">No clause registered.</li>}
        </ul>
        {manage && current && <div className="rounded-md border p-3"><ClauseForm sourceId={s.id} /></div>}
      </Card>

      {files.length > 0 && (
        <Card title={`Documents · ${files.length}`}>
          <ul className="space-y-1 text-xs">{files.map((f) => <li key={f.id}>{f.kind === "file" ? <a href={`/compliance/files/${f.id}/download`} className="underline">{f.original_filename}</a> : f.link_url ?? f.reference}</li>)}</ul>
        </Card>
      )}

      {manage && current && (
        <Card title="Amend or update" actions={<RepealSource id={s.id} />}>
          <details>
            <summary className="cursor-pointer text-sm underline">Register an amended version (keeps this one)</summary>
            <div className="mt-3"><SourceForm canValidate={validate} supersedes={{ id: s.id, title: s.title, type: s.source_type }} /></div>
          </details>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm underline">Correct the details of this version</summary>
            <div className="mt-3">
              <SourceForm id={s.id} canValidate={false} initial={{ source_type: s.source_type, title: s.title, jurisdiction: s.jurisdiction ?? "", authority: s.authority ?? "", citation: s.citation ?? "", version_label: s.version_label, effective_date: s.effective_date ?? "", summary: s.summary ?? "" }} />
            </div>
          </details>
        </Card>
      )}
    </div>
  );
}
