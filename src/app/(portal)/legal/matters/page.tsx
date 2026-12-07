import Link from "next/link";
import { Download, Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { level, requireLegal } from "@/lib/legal/access";
import { getSettings, listMatters, listRestrictedStubs } from "@/lib/legal/data";
import { Lock } from "lucide-react";
import { filterMatters, MATTER_TYPE_LABEL, RISK_LABEL, STAGE_LABEL, STAGES } from "@/lib/legal/workflow";
import { ConfidentialityTag, fmtDate, RiskBadge, StagePill } from "../_components/ui";

type SP = Promise<Record<string, string | undefined>>;
const field = "h-9 rounded-md border bg-background px-2 text-sm";

/** Litigation register (LIT-01..03): only matters the user may see, searchable, exportable under the same rules. */
export default async function LegalRegister({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const access = await requireLegal("/legal/matters");
  const [visible, stubs, settings] = await Promise.all([listMatters(), level(access, "matters.view") === "all" ? listRestrictedStubs() : Promise.resolve([]), getSettings()]);
  // Restricted cases the user may not open still appear, masked, for whole-portfolio viewers.
  const all = [...visible, ...stubs].sort((a, b) => b.intake_date.localeCompare(a.intake_date) || b.ref.localeCompare(a.ref));
  const list = filterMatters(all, sp, access.userId);
  const canCreate = level(access, "matters.edit") !== "none";
  const canExport = level(access, "reports.export") !== "none";
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const tab = (view: string | undefined, label: string) => {
    const p = new URLSearchParams(qs);
    if (view) p.set("view", view);
    else p.delete("view");
    const on = (sp.view ?? "") === (view ?? "");
    return (
      <Link href={`/legal/matters?${p.toString()}`} aria-current={on ? "page" : undefined} className={`-mb-px border-b-2 px-3 py-2 text-sm ${on ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
        {label}
      </Link>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Litigation register</h1>
          <p className="text-sm text-muted-foreground">Only the matters your role, assignment and each matter&apos;s confidentiality allow are listed — in search and exports too.</p>
        </div>
        <div className="flex gap-2">
          {canExport && <a href={`/legal/matters/export?${qs}`} className={buttonVariants({ variant: "outline" })}><Download className="h-4 w-4" /> Export CSV</a>}
          {canCreate && <Link href="/legal/matters/new" className={buttonVariants()}><Plus className="h-4 w-4" /> New matter</Link>}
        </div>
      </div>
      <nav aria-label="Register views" className="flex gap-1 border-b">{tab(undefined, "All I may see")}{tab("mine", "Assigned to me")}</nav>
      <form method="get" className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        {sp.view && <input type="hidden" name="view" value={sp.view} />}
        <label className="flex min-w-[14rem] flex-[2] flex-col gap-1 text-xs text-muted-foreground">Search<input name="q" defaultValue={sp.q} className={field} placeholder="Ref, title, party, court, case no…" /></label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Type
          <select name="type" defaultValue={sp.type ?? ""} className={field}><option value="">All</option>{Object.entries(MATTER_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Category
          <select name="category" defaultValue={sp.category ?? ""} className={field}><option value="">All</option>{settings.categories.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Risk
          <select name="risk" defaultValue={sp.risk ?? ""} className={field}><option value="">All</option>{Object.entries(RISK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Stage
          <select name="status" defaultValue={sp.status ?? "open"} className={field}>
            <option value="open">Open (not closed)</option>
            <option value="all">All</option>
            {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Apply</button>
      </form>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Ref</th>
              <th scope="col" className="px-3 py-2 font-medium">Matter</th>
              <th scope="col" className="px-3 py-2 font-medium">Parties</th>
              <th scope="col" className="px-3 py-2 font-medium">Court · reference</th>
              <th scope="col" className="px-3 py-2 font-medium">Officer</th>
              <th scope="col" className="px-3 py-2 font-medium">Risk</th>
              <th scope="col" className="px-3 py-2 font-medium">Stage</th>
              <th scope="col" className="px-3 py-2 font-medium">Intake</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.map((m) => (
              <tr key={m.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                <td className="whitespace-nowrap px-3 py-2 font-semibold"><Link href={`/legal/matters/${m.id}`} className="hover:underline">{m.ref}</Link></td>
                <td className="px-3 py-2">
                  {m.masked ? (
                    <Link href={`/legal/matters/${m.id}`} className="inline-flex items-center gap-1.5 font-medium italic text-muted-foreground after:absolute after:inset-0 after:content-['']"><Lock className="h-3.5 w-3.5" aria-hidden="true" />Restricted case — access by permission only</Link>
                  ) : (
                    <Link href={`/legal/matters/${m.id}`} className="font-medium hover:underline after:absolute after:inset-0 after:content-['']">{m.title}</Link>
                  )}{" "}
                  <ConfidentialityTag value={m.confidentiality} />
                  <span className="block text-xs text-muted-foreground">{MATTER_TYPE_LABEL[m.matter_type]} · {m.category}</span>
                </td>
                <td className="px-3 py-2 text-xs">{m.parties.join(", ") || "—"}</td>
                <td className="px-3 py-2 text-xs">{m.court ?? "—"}{m.external_ref ? ` · ${m.external_ref}` : ""}</td>
                <td className="px-3 py-2 text-xs">{m.officer_name}</td>
                <td className="px-3 py-2"><RiskBadge risk={m.risk_rating} /></td>
                <td className="px-3 py-2"><StagePill stage={m.stage} /></td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{fmtDate(m.intake_date)}</td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">{all.length ? "Nothing matches these filters." : canCreate ? "No matters yet. Start with “New matter”." : "No matter has been shared with you."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{list.length} of {all.length} shown.</p>
    </div>
  );
}
