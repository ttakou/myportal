import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { level, requireGrcCap } from "@/lib/grc/access";
import { listControls } from "@/lib/grc/controls-data";
import { getSettings } from "@/lib/grc/data";
import { AUTOMATION_LABEL, FREQUENCY_LABEL, NATURE_LABEL, overallResult, RESULT_LABEL, type TestResult } from "@/lib/grc/controls";
import { buttonVariants } from "@/components/ui/button";
import { ResultBadge } from "../_components/bits";

type SP = Promise<Record<string, string | undefined>>;

export default async function ControlLibrary({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireGrcCap("/grc/controls", "controls.view");
  const [controls, settings] = await Promise.all([listControls(), getSettings()]);
  const q = (sp.q ?? "").trim().toLowerCase();
  const shown = controls.filter((c) => {
    const last = c.latest.overall ? overallResult(c.latest.overall.design_result, c.latest.overall.operating_result) : "not_tested";
    if ((sp.status ?? "active") !== "all" && c.status !== (sp.status ?? "active")) return false;
    if (sp.dept && c.department !== sp.dept) return false;
    if (sp.nature && c.nature !== sp.nature) return false;
    if (sp.key === "1" && !c.is_key) return false;
    if (sp.result && last !== sp.result) return false;
    if (sp.open === "1" && !c.deficiencies.some((d) => d.status !== "closed")) return false;
    if (q && ![c.ref, c.title, c.process, c.objective, c.owner_name].some((v) => v?.toLowerCase().includes(q))) return false;
    return true;
  });
  const canCreate = level(access, "controls.edit") !== "none";
  const canExport = level(access, "reports.export") !== "none";
  const departments = [...new Set([...settings.departments, ...controls.map((c) => c.department)])].sort();
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const field = "h-9 rounded-md border bg-background px-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Controls</h1>
          <p className="text-sm text-muted-foreground">The control library and its test results. Self-assessment and independent audit results are shown apart.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canExport && (
            <a href={`/grc/controls/export?${qs}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <Download className="h-4 w-4" /> Risk–control matrix (CSV)
            </a>
          )}
          {canCreate && (
            <Link href="/grc/controls/new" className={buttonVariants({ size: "sm" })}>
              <Plus className="h-4 w-4" /> New control
            </Link>
          )}
        </div>
      </div>
      <form action="/grc/controls" className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        <label className="flex min-w-[14rem] flex-[2] flex-col gap-1 text-xs text-muted-foreground">
          Search
          <input name="q" defaultValue={sp.q} placeholder="Ref, title, process, owner…" className={field} />
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Department
          <select name="dept" defaultValue={sp.dept ?? ""} className={field}>
            <option value="">All</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Type
          <select name="nature" defaultValue={sp.nature ?? ""} className={field}>
            <option value="">All</option>
            {Object.entries(NATURE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Latest result
          <select name="result" defaultValue={sp.result ?? ""} className={field}>
            <option value="">All</option>
            {(Object.keys(RESULT_LABEL) as TestResult[]).map((k) => <option key={k} value={k}>{RESULT_LABEL[k]}</option>)}
          </select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Status
          <select name="status" defaultValue={sp.status ?? "active"} className={field}>
            <option value="active">Active</option>
            <option value="retired">Retired</option>
            <option value="all">Any</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" name="key" value="1" defaultChecked={sp.key === "1"} /> Key only</label>
        <label className="flex items-center gap-1.5 pb-2 text-sm"><input type="checkbox" name="open" value="1" defaultChecked={sp.open === "1"} /> Open deficiency</label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Apply</button>
        {qs && <Link href="/grc/controls" className="text-sm text-muted-foreground hover:underline">Clear</Link>}
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[1040px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Ref</th>
              <th scope="col" className="px-3 py-2 font-medium">Control</th>
              <th scope="col" className="px-3 py-2 font-medium">Department · owner</th>
              <th scope="col" className="px-3 py-2 font-medium">Type</th>
              <th scope="col" className="px-3 py-2 font-medium">Frequency</th>
              <th scope="col" className="px-3 py-2 font-medium">Self-assessment</th>
              <th scope="col" className="px-3 py-2 font-medium">Audit test</th>
              <th scope="col" className="px-3 py-2 font-medium">Risks</th>
              <th scope="col" className="px-3 py-2 font-medium">Open deficiencies</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((c) => {
              const open = c.deficiencies.filter((d) => d.status !== "closed").length;
              const r = (t: typeof c.latest.self) => (t ? overallResult(t.design_result, t.operating_result) : null);
              return (
                <tr key={c.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2 font-semibold"><Link href={`/grc/controls/${c.id}`} className="hover:underline">{c.ref}</Link></td>
                  <td className="px-3 py-2">
                    <Link href={`/grc/controls/${c.id}`} className="hover:underline">{c.title}</Link>
                    {c.is_key && <span className="ml-1.5 rounded border px-1 text-[10px] font-semibold">KEY</span>}
                    {c.status === "retired" && <span className="ml-1.5 rounded bg-muted px-1 text-[10px]">retired</span>}
                    <span className="block text-xs text-muted-foreground">{c.process}</span>
                  </td>
                  <td className="px-3 py-2">{c.department}<span className="block text-xs text-muted-foreground">{c.owner_name}</span></td>
                  <td className="px-3 py-2 text-xs">{NATURE_LABEL[c.nature]}<span className="block text-muted-foreground">{AUTOMATION_LABEL[c.automation]}</span></td>
                  <td className="px-3 py-2 text-xs">{FREQUENCY_LABEL[c.frequency]}</td>
                  <td className="px-3 py-2"><ResultBadge result={r(c.latest.self)} />{c.latest.self && <span className="block text-[11px] text-muted-foreground">{c.latest.self.test_date}</span>}</td>
                  <td className="px-3 py-2"><ResultBadge result={r(c.latest.audit)} />{c.latest.audit && <span className="block text-[11px] text-muted-foreground">{c.latest.audit.test_date}</span>}</td>
                  <td className="px-3 py-2 tabular-nums">{c.risks.length}</td>
                  <td className={`px-3 py-2 tabular-nums ${open ? "font-semibold text-red-900" : ""}`}>{open}</td>
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr><td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">{controls.length ? "No control matches these filters." : "No controls yet."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{shown.length} of {controls.length} shown. Results count only signed-off tests.</p>
    </div>
  );
}
