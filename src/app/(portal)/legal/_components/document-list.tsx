import type { LegalDocument, LegalHold } from "@/lib/legal/data";
import { CUSTODY_LABEL, DOC_CATEGORY_LABEL, formatBytes } from "@/lib/legal/documents";
import { fmtDate, fmtDateTime } from "./ui";
import { DisposeButton, NewVersion, ReleaseHold, VerifyIntegrity } from "./document-forms";

export function DocumentList({ docs, matterId, canWork, canApprove }: { docs: LegalDocument[]; matterId: string; canWork: boolean; canApprove: boolean }) {
  if (!docs.length) return <p className="text-sm text-muted-foreground">No document yet.</p>;
  return (
    <ul className="divide-y rounded-md border">
      {docs.map((d) => {
        const latest = d.versions[0];
        return (
          <li key={d.id} className="space-y-1.5 p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">
                  <span className="text-muted-foreground">{d.ref}</span> · {d.title}
                  {d.classification === "privileged" && <span className="ml-2 rounded border border-red-300 bg-red-50 px-1.5 text-[11px] font-semibold uppercase text-red-900">Privileged</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {DOC_CATEGORY_LABEL[d.category] ?? d.category}
                  {d.author ? ` · by ${d.author}` : ""}
                  {d.source ? ` · from ${d.source}` : ""}
                  {d.received_date ? ` · received ${fmtDate(d.received_date)}` : ""}
                  {` · ${d.current_version} version${d.current_version === 1 ? "" : "s"}`}
                </p>
              </div>
              <span className="flex flex-wrap items-center gap-2">
                {d.held && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-950">ON LEGAL HOLD</span>}
                {d.disposed_at ? (
                  <span className="rounded-full border px-2 py-0.5 text-xs">Disposed {fmtDate(d.disposed_at)} — {d.disposal_reason}</span>
                ) : (
                  latest && (
                    <>
                      <a href={`/legal/documents/${latest.id}/download?inline=1`} target="_blank" rel="noreferrer" className="text-xs font-medium underline">View</a>
                      <a href={`/legal/documents/${latest.id}/download`} className="text-xs font-medium underline">Download</a>
                    </>
                  )
                )}
              </span>
            </div>
            {!d.disposed_at && (
              <div className="flex flex-wrap items-center gap-3">
                {canWork && <NewVersion matterId={matterId} documentId={d.id} />}
                {canApprove && !d.held && <DisposeButton documentId={d.id} matterId={matterId} />}
              </div>
            )}
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">Versions and chain of custody</summary>
              <ul className="mt-1 space-y-1">
                {d.versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <strong>v{v.version}</strong>
                    <span>{v.original_filename} · {formatBytes(v.size_bytes)}</span>
                    <span className="font-mono text-[11px] text-muted-foreground" title={v.sha256}>SHA-256 {v.sha256.slice(0, 16)}…</span>
                    <span className="text-muted-foreground">{v.uploaded_by_name}, {fmtDateTime(v.uploaded_at)}</span>
                    {v.note && <span className="text-muted-foreground">— {v.note}</span>}
                    {!d.disposed_at && (
                      <>
                        <a href={`/legal/documents/${v.id}/download`} className="underline">Download v{v.version}</a>
                        <VerifyIntegrity versionId={v.id} matterId={matterId} />
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <ol className="mt-2 space-y-0.5 border-l pl-2">
                {d.custody.map((c) => (
                  <li key={c.id} className={c.event === "integrity_failed" ? "font-semibold text-red-800" : "text-muted-foreground"}>
                    {fmtDateTime(c.at)} · {c.actor_name} · {CUSTODY_LABEL[c.event] ?? c.event}{c.detail ? ` — ${c.detail}` : ""}
                  </li>
                ))}
              </ol>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export function HoldList({ holds, docs, matterId, canApprove, showMatter = false }: { holds: LegalHold[]; docs?: LegalDocument[]; matterId?: string; canApprove: boolean; showMatter?: boolean }) {
  if (!holds.length) return <p className="text-sm text-muted-foreground">No legal hold.</p>;
  const titleOf = new Map((docs ?? []).map((d) => [d.id, `${d.ref} · ${d.title}`]));
  return (
    <ul className="divide-y text-sm">
      {holds.map((h) => (
        <li key={h.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
          <div className="min-w-0">
            <p className="font-medium">
              {h.ref} · {h.status === "active" ? <span className="text-amber-900">ACTIVE</span> : "Released"}
              {showMatter && <> · <a href={`/legal/matters/${h.matter_id}`} className="underline">{h.matter_ref} · {h.matter_title}</a></>}
            </p>
            <p className="text-xs text-muted-foreground">
              Scope: {h.document_ids ? h.document_ids.map((i) => titleOf.get(i) ?? "a document").join("; ") : "every document of the matter"} · custodian {h.custodian} · reason: {h.reason}
            </p>
            <p className="text-xs text-muted-foreground">
              Approved by {h.approved_by_name}, {fmtDateTime(h.approved_at)}
              {h.status === "released" && ` · released by ${h.released_by_name}, ${fmtDateTime(h.released_at!)} — ${h.release_reason}`}
            </p>
          </div>
          {h.status === "active" && canApprove && <ReleaseHold holdId={h.id} matterId={matterId ?? h.matter_id} />}
        </li>
      ))}
    </ul>
  );
}
