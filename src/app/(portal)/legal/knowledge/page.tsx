import Link from "next/link";
import { legalLog, level, requireLegalCap } from "@/lib/legal/access";
import { getSettings, listLessons, listLibrary, listMatters, outcomeStats } from "@/lib/legal/data";
import { matchesQuery, OUTCOME_LABEL, winRate } from "@/lib/legal/registers";
import { MATTER_TYPE_LABEL } from "@/lib/legal/workflow";
import { StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate } from "../_components/ui";
import { LessonActions, LessonForm } from "../_components/register-forms";

const OUTCOME_TONE: Record<string, string> = {
  won: "bg-green-600",
  partial: "bg-lime-500",
  settled: "bg-sky-500",
  withdrawn: "bg-slate-400",
  dismissed: "bg-orange-500",
  lost: "bg-red-600",
  other: "bg-violet-400",
  not_recorded: "bg-slate-200",
};

/** Legal knowledge: lessons learned, case outcomes (figures only), precedents, past cases. */
export default async function Knowledge({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const sp = await searchParams;
  const access = await requireLegalCap("/legal/knowledge", "knowledge.view");
  const [lessons, stats, settings, library, matters] = await Promise.all([
    listLessons(),
    outcomeStats(),
    getSettings(),
    level(access, "library.view") !== "none" ? listLibrary() : Promise.resolve([]),
    level(access, "matters.view") !== "none" ? listMatters() : Promise.resolve([]),
  ]);
  await legalLog("view", "legal_lessons", null, null, "Opened legal knowledge");
  const q = (sp.q ?? "").trim();
  const canManage = level(access, "knowledge.manage") !== "none";
  const canWrite = canManage || level(access, "matters.edit") !== "none";
  const show = sp.status ?? "published";
  const shownLessons = lessons.filter((l) => (show === "all" ? true : l.status === show) && matchesQuery(l, q));
  const drafts = lessons.filter((l) => l.status === "draft");
  const ql = q.toLowerCase();
  const precedents = q ? library.filter((i) => i.status === "current" && ["precedent", "guidance", "template"].includes(i.kind) && `${i.title} ${i.summary ?? ""} ${i.tags.join(" ")}`.toLowerCase().includes(ql)).slice(0, 10) : [];
  const pastCases = q ? matters.filter((m) => m.stage === "closed" && `${m.ref} ${m.title} ${m.category} ${m.summary ?? ""} ${m.parties.join(" ")}`.toLowerCase().includes(ql)).slice(0, 15) : [];

  const totalClosed = stats.reduce((n, r) => n + r.matters, 0);
  const byOutcome = Object.keys(OUTCOME_LABEL).map((o) => ({ o, n: stats.filter((r) => r.outcome === o).reduce((a, r) => a + r.matters, 0) })).filter((x) => x.n > 0);
  const rate = winRate(stats);
  const durations = stats.filter((r) => r.avg_days != null);
  const avgDays = durations.length ? Math.round(durations.reduce((a, r) => a + (r.avg_days ?? 0) * r.matters, 0) / durations.reduce((a, r) => a + r.matters, 0)) : null;
  const categories = [...new Set(stats.map((r) => r.category))].sort();
  const tab = (k: string, t: string) => (
    <Link key={k} href={`/legal/knowledge?status=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`} aria-current={show === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${show === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}</Link>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Knowledge &amp; lessons learned</h1>
        <p className="text-sm text-muted-foreground">
          What past cases taught us. Lessons are written by the case team and published by a knowledge manager; outcome figures are counts only (no case name, party or strategy) and leave out restricted cases unless you may see them.
        </p>
      </div>

      <form action="/legal/knowledge" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="status" value={show} />
        <input name="q" defaultValue={q} placeholder="Search lessons, precedents and closed cases (e.g. labour dismissal, OHADA, bailiff)…" className="w-full max-w-xl rounded-md border px-3 py-2 text-sm" />
      </form>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Closed cases" value={totalClosed} note="with an outcome on record or not" tone="info" />
        <StatTile label="Success rate" value={rate == null ? "—" : `${Math.round(rate * 100)}%`} note="won (partly won counts half) of decided cases" tone={rate == null ? "info" : rate >= 0.6 ? "good" : rate >= 0.4 ? "watch" : "bad"} />
        <StatTile label="Average duration" value={avgDays == null ? "—" : `${avgDays} days`} note="intake to closure" tone="time" />
        <StatTile label="Published lessons" value={lessons.filter((l) => l.status === "published").length} note={canManage ? `${drafts.length} draft(s) to review` : "available to you"} tone={canManage && drafts.length ? "watch" : "people"} href={canManage && drafts.length ? "/legal/knowledge?status=draft" : undefined} />
      </div>

      {totalClosed > 0 && (
        <Card title="Outcomes">
          <div className="mb-3 flex h-4 w-full overflow-hidden rounded" aria-hidden="true">
            {byOutcome.map((x) => <span key={x.o} className={OUTCOME_TONE[x.o]} style={{ width: `${(x.n / totalClosed) * 100}%` }} />)}
          </div>
          <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {byOutcome.map((x) => (
              <li key={x.o} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${OUTCOME_TONE[x.o]}`} aria-hidden="true" />{OUTCOME_LABEL[x.o]} {x.n}</li>
            ))}
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1.5 font-medium">Category</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Closed</th>
                  {["won", "partial", "settled", "lost", "dismissed", "withdrawn"].map((o) => <th key={o} scope="col" className="py-1.5 text-right font-medium">{OUTCOME_LABEL[o]}</th>)}
                  <th scope="col" className="py-1.5 text-right font-medium">Avg days</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {categories.map((c) => {
                  const rows = stats.filter((r) => r.category === c);
                  const n = rows.reduce((a, r) => a + r.matters, 0);
                  const d = rows.filter((r) => r.avg_days != null);
                  return (
                    <tr key={c}>
                      <td className="py-1.5">{c}</td>
                      <td className="py-1.5 text-right tabular-nums">{n}</td>
                      {["won", "partial", "settled", "lost", "dismissed", "withdrawn"].map((o) => <td key={o} className="py-1.5 text-right tabular-nums">{rows.filter((r) => r.outcome === o).reduce((a, r) => a + r.matters, 0) || ""}</td>)}
                      <td className="py-1.5 text-right tabular-nums">{d.length ? Math.round(d.reduce((a, r) => a + (r.avg_days ?? 0) * r.matters, 0) / d.reduce((a, r) => a + r.matters, 0)) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">By kind of case: {[...new Set(stats.map((r) => r.matter_type))].map((t) => `${MATTER_TYPE_LABEL[t] ?? t} ${stats.filter((r) => r.matter_type === t).reduce((a, r) => a + r.matters, 0)}`).join(" · ")}</p>
        </Card>
      )}

      <Card title={`Lessons learned · ${shownLessons.length}`}>
        {(canManage || drafts.some((d) => d.author_id === access.userId)) && <div className="mb-3 flex flex-wrap gap-2">{[tab("published", "Published"), tab("draft", "Drafts"), tab("archived", "Archived"), tab("all", "All")]}</div>}
        <ul className="divide-y text-sm">
          {shownLessons.map((l) => (
            <li key={l.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-medium">{l.ref} · {l.title}{l.status !== "published" && <span className="ml-2 rounded bg-muted px-1.5 text-[11px] uppercase">{l.status}</span>}</p>
                <LessonActions id={l.id} status={l.status} canManage={canManage} canDelete={l.author_id === access.userId || canManage} />
              </div>
              <p className="text-xs text-muted-foreground">
                {[l.category, l.matter_type && (MATTER_TYPE_LABEL[l.matter_type] ?? l.matter_type), l.outcome && OUTCOME_LABEL[l.outcome], l.matter_ref].filter(Boolean).join(" · ")}
                {l.tags.length ? ` · ${l.tags.map((t) => `#${t}`).join(" ")}` : ""} · by {l.author_name}{l.published_at ? `, published ${fmtDate(l.published_at.slice(0, 10))}` : ""}
              </p>
              {l.context && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{l.context}</p>}
              <p className="mt-1 whitespace-pre-wrap">{l.lesson}</p>
              {l.recommendation && <p className="mt-1 whitespace-pre-wrap text-sm"><strong>Next time:</strong> {l.recommendation}</p>}
              {(l.status === "draft" && (l.author_id === access.userId || canManage)) && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs underline">Edit</summary>
                  <div className="mt-2">
                    <LessonForm id={l.id} categories={settings.categories} initial={{ title: l.title, category: l.category ?? "", matter_type: l.matter_type ?? "", outcome: l.outcome ?? "", context: l.context ?? "", lesson: l.lesson, recommendation: l.recommendation ?? "", tags: l.tags.join(", ") }} />
                  </div>
                </details>
              )}
            </li>
          ))}
          {shownLessons.length === 0 && <li className="py-2 text-muted-foreground">{q ? "No lesson matches." : "No lesson here yet."}</li>}
        </ul>
      </Card>

      {q && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`Precedents & guidance · ${precedents.length}`}>
            <ul className="divide-y text-sm">
              {precedents.map((i) => <li key={i.id} className="py-1.5"><Link href="/legal/library" className="hover:underline">{i.ref} · {i.title}</Link> <span className="text-xs text-muted-foreground">{i.kind} · {i.version_label}</span></li>)}
              {precedents.length === 0 && <li className="py-1.5 text-muted-foreground">None found{level(access, "library.view") === "none" ? " (no library access)" : ""}.</li>}
            </ul>
          </Card>
          <Card title={`Closed cases you may see · ${pastCases.length}`}>
            <ul className="divide-y text-sm">
              {pastCases.map((m) => <li key={m.id} className="py-1.5"><Link href={`/legal/matters/${m.id}`} className="hover:underline">{m.ref} · {m.title}</Link> <span className="text-xs text-muted-foreground">{m.category}{m.outcome ? ` · ${OUTCOME_LABEL[m.outcome]}` : ""}</span></li>)}
              {pastCases.length === 0 && <li className="py-1.5 text-muted-foreground">None found.</li>}
            </ul>
          </Card>
        </div>
      )}

      {canWrite && (
        <Card title="Write a lesson">
          <LessonForm categories={settings.categories} />
          <p className="mt-2 text-xs text-muted-foreground">Saved as a draft{canManage ? "; publish it from the list" : " until a knowledge manager publishes it"}. You can also write one from a closed matter or claim.</p>
        </Card>
      )}
    </div>
  );
}
