import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listChangeApprovers, listChanges, listMembers, listSources } from "@/lib/compliance/data";
import { CHANGE_STATUS_LABEL } from "@/lib/compliance/governance";
import { SEVERITY_LABEL } from "@/lib/compliance/rules";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, today as todayIn } from "../_components/ui";
import { ChangeForm } from "../_components/governance-forms";

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** Regulatory change (CMP-CHG): amendments, applicability and impact, implementation, readiness before closure. */
export default async function Changes({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const sp = await searchParams;
  const access = await requireCmpCap("/compliance/changes", "changes.view");
  const manage = level(access, "changes.manage");
  const [changes, settings, sources, members, approvers] = await Promise.all([
    listChanges(),
    getSettings(),
    manage !== "none" && level(access, "sources.view") !== "none" ? listSources() : Promise.resolve([]),
    manage !== "none" ? listMembers() : Promise.resolve([]),
    manage !== "none" && level(access, "changes.approve") !== "none" ? listChangeApprovers() : Promise.resolve([]),
  ]);
  await cmpLog("view", "cmp_reg_changes", null, null, "Opened regulatory change");
  const today = todayIn();
  const open = changes.filter((c) => ["assessing", "implementing"].includes(c.status));
  const view = sp.view ?? "open";
  const shown = view === "all" ? changes : open;
  const soon = open.filter((c) => c.effective_date && c.effective_date <= addDays(today, 90));
  const late = open.filter((c) => c.effective_date && c.effective_date < today);
  const departments = manage === "all" ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));
  const tab = (k: string, t: string) => <Link key={k} href={`/compliance/changes?view=${k}`} aria-current={view === k ? "page" : undefined} className={`rounded-full border px-3 py-1 text-xs ${view === k ? "border-primary bg-primary/10 font-semibold" : "text-muted-foreground"}`}>{t}</Link>;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Regulatory change</h1>
        <p className="text-sm text-muted-foreground">New laws, amendments and directives: applicability and impact, the obligations affected, implementation actions. A change closes only when every affected obligation has been reviewed (updated, retired or confirmed unchanged) and every action is verified, by an approver other than the person who registered it.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Open changes" value={open.length} note={`${open.filter((c) => c.status === "assessing").length} being assessed`} tone="info" />
        <StatTile label="Effective within 90 days" value={soon.length} note="not yet closed" tone={alertTone(soon.length, "watch")} />
        <StatTile label="In force, not ready" value={late.length} note="effective date passed" tone={alertTone(late.length, "bad")} />
        <StatTile label="High / critical impact" value={open.filter((c) => c.impact === "high" || c.impact === "critical").length} note="open" tone="info" />
      </div>
      <Card title={`${shown.length} change${shown.length === 1 ? "" : "s"}`}>
        <div className="mb-3 flex gap-2">{[tab("open", "Open"), tab("all", "All")]}</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-1.5 font-medium">Change</th><th scope="col" className="py-1.5 font-medium">Effective</th><th scope="col" className="py-1.5 font-medium">Impact</th><th scope="col" className="py-1.5 font-medium">Status</th><th scope="col" className="py-1.5 font-medium">Still to do</th></tr></thead>
            <tbody className="divide-y">
              {shown.map((c) => (
                <tr key={c.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2"><Link href={`/compliance/changes/${c.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{c.ref} · {c.title}</Link><span className="block text-xs text-muted-foreground">{c.department}{c.change_source ? ` · ${c.change_source}` : ""}</span></td>
                  <td className="py-2 text-xs">{fmtDate(c.effective_date)}{c.transition_end && <span className="block text-muted-foreground">transition to {fmtDate(c.transition_end)}</span>}{c.effective_date && c.effective_date < today && ["assessing", "implementing"].includes(c.status) && <strong className="block text-red-800">in force</strong>}</td>
                  <td className="py-2 text-xs">{c.impact ? SEVERITY_LABEL[c.impact] : "—"}</td>
                  <td className="py-2 text-xs">{CHANGE_STATUS_LABEL[c.status]}</td>
                  <td className="py-2 text-xs">{["assessing", "implementing"].includes(c.status) ? `${c.pending_impacts} obligation review${c.pending_impacts === 1 ? "" : "s"} · ${c.open_actions} action${c.open_actions === 1 ? "" : "s"}` : "—"}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={5} className="py-4 text-muted-foreground">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {manage !== "none" && departments.length > 0 && (
        <Card title="Register a change">
          <ChangeForm departments={departments} sources={sources.map((s) => ({ id: s.id, label: `${s.ref} · ${s.title} (${s.version_label})` }))} people={members.map((m) => ({ id: m.id, name: m.name }))} approvers={approvers} canNameApprover={level(access, "changes.approve") !== "none"} />
        </Card>
      )}
    </div>
  );
}
