import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { listSources } from "@/lib/compliance/data";
import { APPLICABILITY_LABEL, SOURCE_TYPE_LABEL } from "@/lib/compliance/rules";
import { Card, fmtDate } from "../_components/ui";
import { SourceForm } from "../_components/forms";

/** Legal & regulatory register (CMP-LAW): approved sources, versions and applicability decisions. */
export default async function Sources({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/sources", "sources.view");
  const all = await listSources();
  await cmpLog("view", "cmp_sources", null, null, "Opened the legal & regulatory register");
  const q = (sp.q ?? "").trim().toLowerCase();
  const list = all.filter((s) => (sp.show === "all" || s.status === "current") && (!q || `${s.ref} ${s.title} ${s.citation ?? ""} ${s.authority ?? ""}`.toLowerCase().includes(q)));
  const pending = all.filter((s) => s.status === "current" && s.applicability === "pending");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Legal &amp; regulatory register</h1>
        <p className="text-sm text-muted-foreground">Laws, decrees, PSC articles, permits, directives and standards, with their clauses. Legal records whether each applies and how it is read; an amendment is registered as a new version and the obligations built on the old one are flagged for review.</p>
      </div>
      {pending.length > 0 && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{pending.length} source{pending.length === 1 ? "" : "s"} awaiting Legal&apos;s applicability decision.</p>}
      <Card
        title={`${list.length} source${list.length === 1 ? "" : "s"}`}
        actions={
          <form className="flex items-center gap-2" action="/compliance/sources">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Search…" className="rounded-md border px-2 py-1 text-sm" />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="show" value="all" defaultChecked={sp.show === "all"} /> include superseded / repealed</label>
          </form>
        }
      >
        <ul className="divide-y text-sm">
          {list.map((s) => (
            <li key={s.id} className="relative flex flex-wrap items-start justify-between gap-2 py-2 hover:bg-muted/40">
              <div className="min-w-0">
                <Link href={`/compliance/sources/${s.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{s.ref} · {s.title}</Link>
                <p className="text-xs text-muted-foreground">{SOURCE_TYPE_LABEL[s.source_type]} · {s.citation ?? "—"} · {s.version_label}{s.effective_date ? ` · effective ${fmtDate(s.effective_date)}` : ""}{s.authority ? ` · ${s.authority}` : ""}</p>
              </div>
              <span className="flex flex-wrap items-center gap-2 text-xs">
                {s.status !== "current" && <span className="rounded bg-muted px-1.5 uppercase">{s.status}</span>}
                <span className={s.applicability === "pending" ? "font-semibold text-amber-800" : s.applicability === "not_applicable" ? "text-muted-foreground" : "text-green-800"}>{APPLICABILITY_LABEL[s.applicability]}</span>
              </span>
            </li>
          ))}
          {list.length === 0 && <li className="py-2 text-muted-foreground">No source yet.</li>}
        </ul>
      </Card>
      {level(access, "sources.manage") !== "none" && (
        <Card title="Register a source">
          <SourceForm canValidate={level(access, "sources.validate") !== "none"} />
        </Card>
      )}
    </div>
  );
}
