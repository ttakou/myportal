import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { can, level, requireGrc } from "@/lib/grc/access";
import { CATEGORY_LABEL, getSettings, listRisks } from "@/lib/grc/data";
import { filterRisks } from "@/lib/grc/filter";
import { RATING_LABEL, type Rating } from "@/lib/grc/scoring";
import { STATUS_LABEL, TREATMENT_LABEL, type RiskStatus } from "@/lib/grc/workflow";
import { fmtDate, RatingBadge, StatusPill } from "../_components/bits";
import { buttonVariants } from "@/components/ui/button";

type SP = Promise<Record<string, string | undefined>>;

export default async function RiskRegister({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireGrc("/grc/risks");
  const [risks, settings] = await Promise.all([listRisks(), getSettings()]);
  const reviewer = level(access, "risks.review") === "all";
  const shown = filterRisks(risks, sp, access.userId, (r) => can(access, "risks.approve", r.department, r.owner_id), reviewer);
  const canCreate = level(access, "risks.edit") !== "none";
  const canExport = level(access, "reports.export") !== "none";
  const departments = [...new Set([...settings.departments, ...risks.map((r) => r.department)])].sort();
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const view = sp.view ?? "all";
  const tab = (key: string, label: string) => {
    const p = new URLSearchParams(qs);
    if (key === "all") p.delete("view");
    else p.set("view", key);
    return (
      <Link
        href={`/grc/risks?${p.toString()}`}
        aria-current={view === key ? "page" : undefined}
        className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === key ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}
      >
        {label}
      </Link>
    );
  };
  const field = "h-9 rounded-md border bg-background px-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Risk register</h1>
          <p className="text-sm text-muted-foreground">Scored on matrix v1 (5 × 5). Only the departments and records your access allows are listed.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canExport && (
            <a href={`/grc/risks/export?${qs}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <Download className="h-4 w-4" /> Export CSV
            </a>
          )}
          {canCreate && (
            <Link href="/grc/risks/new" className={buttonVariants({ size: "sm" })}>
              <Plus className="h-4 w-4" /> New risk
            </Link>
          )}
        </div>
      </div>
      <nav aria-label="Register views" className="flex flex-wrap gap-1 border-b">
        {tab("all", "All I may see")}
        {tab("mine", "Owned by me")}
        {tab("decide", "Waiting for my decision")}
      </nav>
      <form className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3" action="/grc/risks">
        {sp.view && <input type="hidden" name="view" value={sp.view} />}
        <label className="flex min-w-[14rem] flex-[2] flex-col gap-1 text-xs text-muted-foreground">
          Search
          <input name="q" defaultValue={sp.q} placeholder="Ref, title, cause, owner…" className={field} />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Department
          <select name="dept" defaultValue={sp.dept ?? ""} className={field}>
            <option value="">All</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Category
          <select name="category" defaultValue={sp.category ?? ""} className={field}>
            <option value="">All</option>
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Residual rating
          <select name="rating" defaultValue={sp.rating ?? ""} className={field}>
            <option value="">All</option>
            {(Object.keys(RATING_LABEL) as Rating[]).map((k) => <option key={k} value={k}>{RATING_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Status
          <select name="status" defaultValue={sp.status ?? "open"} className={field}>
            <option value="open">Open (not closed)</option>
            <option value="all">Any</option>
            {(Object.keys(STATUS_LABEL) as RiskStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
          </select>
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Apply</button>
        {qs && <Link href="/grc/risks" className="text-sm text-muted-foreground hover:underline">Clear</Link>}
      </form>
      {sp.l && sp.i && (
        <p className="text-sm">Heatmap cell: likelihood {sp.l} × impact {sp.i}. <Link href="/grc/risks" className="underline">Show all</Link></p>
      )}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Ref</th>
              <th scope="col" className="px-3 py-2 font-medium">Risk</th>
              <th scope="col" className="px-3 py-2 font-medium">Department · owner</th>
              <th scope="col" className="px-3 py-2 font-medium">Inherent</th>
              <th scope="col" className="px-3 py-2 font-medium">Residual</th>
              <th scope="col" className="px-3 py-2 font-medium">Treatment</th>
              <th scope="col" className="px-3 py-2 font-medium">Next review</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((r) => {
              const a = r.current ?? r.draft;
              return (
                <tr key={r.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2 font-semibold"><Link href={`/grc/risks/${r.id}`} className="hover:underline">{r.ref}</Link></td>
                  <td className="px-3 py-2">
                    <Link href={`/grc/risks/${r.id}`} className="hover:underline">{r.title}</Link>
                    <span className="block text-xs text-muted-foreground">{CATEGORY_LABEL[r.category] ?? r.category}</span>
                  </td>
                  <td className="px-3 py-2">{r.department}<span className="block text-xs text-muted-foreground">{r.owner_name}</span></td>
                  <td className="px-3 py-2"><RatingBadge score={a?.inherent_score} /></td>
                  <td className="px-3 py-2">
                    <RatingBadge score={a?.residual_score} />
                    {a && !r.current && <span className="block text-[11px] text-muted-foreground">draft, not approved</span>}
                  </td>
                  <td className="px-3 py-2">{r.treatment ? TREATMENT_LABEL[r.treatment] : "—"}</td>
                  <td className="px-3 py-2">{fmtDate(r.next_review)}</td>
                  <td className="px-3 py-2"><StatusPill status={r.status} /></td>
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                  {risks.length ? "No risk matches these filters." : canCreate ? "No risks yet. Start with “New risk”." : "No risks you may see yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{shown.length} of {risks.length} shown.</p>
    </div>
  );
}
