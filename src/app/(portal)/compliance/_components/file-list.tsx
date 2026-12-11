import { formatBytes } from "@/lib/legal/documents";
import type { CmpFile } from "@/lib/compliance/data";
import { fmtDateTime } from "./ui";

/** Files and references on a MyCompliance record; downloads go through the logged route. */
export function CmpFileList({ files }: { files: CmpFile[] }) {
  if (!files.length) return <p className="text-sm text-muted-foreground">No document.</p>;
  return (
    <ul className="space-y-1 text-xs">
      {files.map((f) => (
        <li key={f.id} className="flex flex-wrap gap-x-3">
          {f.kind === "file" ? (
            <>
              <a href={`/compliance/files/${f.id}/download`} className="font-medium underline">{f.original_filename}</a>
              <a href={`/compliance/files/${f.id}/download?inline=1`} target="_blank" rel="noreferrer" className="underline">view</a>
              <span className="text-muted-foreground">{f.size_bytes ? formatBytes(f.size_bytes) : ""} · <span className="font-mono" title={f.sha256 ?? ""}>SHA-256 {f.sha256?.slice(0, 12)}…</span></span>
            </>
          ) : (
            <span>{f.link_url ? <a href={f.link_url} target="_blank" rel="noreferrer noopener" className="font-medium underline">{f.link_url}</a> : null}{f.reference ? ` ${f.reference}` : ""}</span>
          )}
          <span className="text-muted-foreground">{f.uploaded_by_name}, {fmtDateTime(f.uploaded_at)}</span>
        </li>
      ))}
    </ul>
  );
}
