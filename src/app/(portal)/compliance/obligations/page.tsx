import Link from "next/link";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listObligations } from "@/lib/compliance/data";
import { FREQUENCY_LABEL, OBLIGATION_STATUS_LABEL, SEVERITY_LABEL } from "@/lib/compliance/rules";
import { Card, SeverityBadge, StatusBadge } from "../_components/ui";

type SP = Promise<Record<string, string | undefined>>;
const field = "h-9 rounded-md border bg-background px-2 text-sm";

/** Enterprise obligations register (CMP-REG): only the obligations the user may see. */
export default async function ObligationsRegister({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/obligations", "obligations.view");
  const [all, settings] = await Promise.all([listObligations(), getSettings()]);
  await cmpLog("view", "cmp_obligations", null, null, "Opened the obligations register");
  const status = sp.status ?? "live";
  const q = (sp.q ?? "").trim().toLowerCase();
  const list = all.filter((o) => {
    if (status === "live" ? ["retired", "superseded", "not_applicable"].includes(o.status) : status !== "all" && o.status !== status) return false;
    if (sp.dept && o.department !== sp.dept) return false;
    if (sp.severity && o.severity !== sp.severity) return false;
    if (sp.category && o.category !== sp.category) return false;
    if (sp.mine === "1" && ![o.owner_id, o.deputy_id, o.reviewer_id].includes(access.userId)) return false;
    if (q && ![o.ref, o.title, o.authority, o.owner_name, o.description].some((x) => x?.toLowerCase().includes(q))) return false;
    return true;
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Obligations register</h1>
          <p className="text-sm text-muted-foreground">One approved inventory: each obligation comes from a source clause, has an owner, a reviewer and a schedule that generates its activities.</p>
        </div>
        {level(access, "obligations.edit") !== "none" && (
          <span className="flex gap-2">
            <Link href="/compliance/obligations/import" className={buttonVariants({ variant: "outline" })}>Import from Excel</Link>
            <Link href="/compliance/obligations/new" className={buttonVariants()}><Plus className="h-4 w-4" /> New obligation</Link>
          </span>
        )}
      </div>
      <form className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3" action="/compliance/obligations">
        <input name="q" defaultValue={sp.q ?? ""} placeholder="Search reference, title, owner…" className={`${field} min-w-[14rem] flex-1`} />
        <select name="status" defaultValue={status} className={field}>
          <option value="live">Live (not retired)</option>
          <option value="all">All statuses</option>
          {Object.entries(OBLIGATION_STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select name="dept" defaultValue={sp.dept ?? ""} className={field}><option value="">All departments</option>{settings.departments.map((d) => <option key={d}>{d}</option>)}</select>
        <select name="category" defaultValue={sp.category ?? ""} className={field}><option value="">All categories</option>{settings.categories.map((d) => <option key={d}>{d}</option>)}</select>
        <select name="severity" defaultValue={sp.severity ?? ""} className={field}><option value="">Any severity</option>{Object.entries(SEVERITY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="mine" value="1" defaultChecked={sp.mine === "1"} /> Mine</label>
        <button className={buttonVariants({ variant: "outline", size: "sm" })}>Filter</button>
      </form>
      <Card title={`${list.length} obligation${list.length === 1 ? "" : "s"}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Obligation</th>
                <th scope="col" className="py-1.5 font-medium">Department</th>
                <th scope="col" className="py-1.5 font-medium">Owner · reviewer</th>
                <th scope="col" className="py-1.5 font-medium">Frequency</th>
                <th scope="col" className="py-1.5 font-medium">Severity</th>
                <th scope="col" className="py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map((o) => (
                <tr key={o.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2">
                    <Link href={`/compliance/obligations/${o.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{o.ref} · {o.title}</Link>
                    <span className="block text-xs text-muted-foreground">{o.category}{o.authority ? ` · ${o.authority}` : ""} · v{o.version}{o.review_required ? " · review required" : ""}</span>
                  </td>
                  <td className="py-2 text-xs">{o.department}</td>
                  <td className="py-2 text-xs">{o.owner_name ?? <strong className="text-red-800">no owner</strong>}{o.deputy_name ? ` (dep. ${o.deputy_name})` : ""}<span className="block text-muted-foreground">{o.reviewer_name ?? "no reviewer"}</span></td>
                  <td className="py-2 text-xs">{FREQUENCY_LABEL[o.frequency]}</td>
                  <td className="py-2"><SeverityBadge s={o.severity} /></td>
                  <td className="py-2"><StatusBadge s={o.status} /></td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">{all.length ? "Nothing matches these filters." : "No obligation yet."}</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
