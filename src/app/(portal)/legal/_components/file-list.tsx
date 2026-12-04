import type { LegalFile } from "@/lib/legal/data";
import { formatBytes } from "@/lib/legal/documents";
import { fmtDateTime } from "./ui";
import { ShareFile } from "./file-forms";

export function FileList({ files, shareFor }: { files: LegalFile[]; /** On a request, Legal may share its internal files with the requester. */ shareFor?: string }) {
  if (!files.length) return null;
  return (
    <ul className="mt-1 space-y-1 text-xs">
      {files.map((f) => (
        <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <a href={`/legal/files/${f.id}/download`} className="font-medium underline">{f.original_filename}</a>
          <a href={`/legal/files/${f.id}/download?inline=1`} target="_blank" rel="noreferrer" className="underline">view</a>
          <span className="text-muted-foreground">{formatBytes(f.size_bytes)} · {f.uploaded_by_name}, {fmtDateTime(f.uploaded_at)} · <span className="font-mono" title={f.sha256}>SHA-256 {f.sha256.slice(0, 12)}…</span></span>
          {shareFor && !f.shared && <><span className="rounded bg-muted px-1.5">Legal only</span><ShareFile fileId={f.id} requestId={shareFor} /></>}
        </li>
      ))}
    </ul>
  );
}
