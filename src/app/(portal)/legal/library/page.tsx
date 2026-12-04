import { legalLog, level, requireLegalCap } from "@/lib/legal/access";
import { listFiles, listLibrary } from "@/lib/legal/data";
import { Card, fmtDate } from "../_components/ui";
import { LIB_KIND_LABEL, LibraryForm, WithdrawLibrary } from "../_components/corporate-forms";
import { FileList } from "../_components/file-list";
import { FileUpload } from "../_components/file-forms";

type SP = Promise<Record<string, string | undefined>>;

/** ADV-05: the controlled reference library — current versions first; superseded ones kept for the record. */
export default async function Library({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireLegalCap("/legal/library", "library.view");
  const items = await listLibrary();
  const files = await listFiles("library", items.map((i) => i.id));
  await legalLog("view", "legal_library_items", null, null, "Opened the reference library");
  const manage = level(access, "library.manage") !== "none";
  const q = (sp.q ?? "").toLowerCase().trim();
  const showOld = sp.all === "1";
  const list = items.filter((i) => (showOld || i.status === "current") && (!q || [i.title, i.source_ref, i.jurisdiction, i.summary, ...i.tags].some((x) => x?.toLowerCase().includes(q))));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reference library</h1>
        <p className="text-sm text-muted-foreground">Laws, regulations, templates, policies and precedents approved by Legal. Use the current version; earlier versions are kept as superseded.</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-2">
        <input name="q" defaultValue={sp.q} placeholder="Search title, reference, tag…" className="h-9 min-w-[16rem] rounded-md border bg-background px-2 text-sm" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="all" value="1" defaultChecked={showOld} /> Include superseded / withdrawn</label>
        <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">Search</button>
      </form>
      <Card title={`Items · ${list.length}`}>
        <ul className="divide-y text-sm">
          {list.map((i) => (
            <li key={i.id} className="py-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{i.ref} · {i.title} <span className="text-xs text-muted-foreground">{i.version_label}</span>{i.status !== "current" && <span className="ml-2 rounded border px-1.5 text-[11px] uppercase text-muted-foreground">{i.status}</span>}</p>
                  <p className="text-xs text-muted-foreground">{LIB_KIND_LABEL[i.kind]}{i.jurisdiction ? ` · ${i.jurisdiction}` : ""}{i.source_ref ? ` · ${i.source_ref}` : ""}{i.effective_date ? ` · effective ${fmtDate(i.effective_date)}` : ""}{i.tags.length ? ` · ${i.tags.join(", ")}` : ""}</p>
                  {i.summary && <p className="text-xs">{i.summary}</p>}
                  <FileList files={files.filter((f) => f.container_id === i.id)} />
                </div>
                {manage && i.status === "current" && <WithdrawLibrary id={i.id} />}
              </div>
              {manage && i.status === "current" && (
                <div className="mt-1 flex flex-wrap items-start gap-4">
                  <FileUpload container="library" id={i.id} label="Add file" />
                  <details>
                    <summary className="cursor-pointer text-xs underline">New version</summary>
                    <div className="mt-2"><LibraryForm supersedes={{ id: i.id, title: i.title, kind: i.kind }} /></div>
                  </details>
                </div>
              )}
            </li>
          ))}
          {list.length === 0 && <li className="py-2 text-muted-foreground">Nothing found.</li>}
        </ul>
        {manage && <div className="mt-4 rounded-md border p-3"><LibraryForm /></div>}
      </Card>
    </div>
  );
}
