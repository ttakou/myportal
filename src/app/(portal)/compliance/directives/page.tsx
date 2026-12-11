import Link from "next/link";
import { cmpLog, requireCmpCap } from "@/lib/compliance/access";
import { listAssignments, listSources } from "@/lib/compliance/data";
import { directiveProgress, progressOf } from "@/lib/compliance/governance";
import { pct } from "@/lib/compliance/psc";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, today as todayIn } from "../_components/ui";

/** Corporate & group directives (CMP-COR): each directive once, its departmental assignments and completion. */
export default async function Directives() {
  const access = await requireCmpCap("/compliance/directives", "directives.view");
  const [sources, assignments] = await Promise.all([listSources(), listAssignments()]);
  await cmpLog("view", "cmp_directive_assignments", null, null, "Opened corporate directives");
  const today = todayIn();
  const directives = sources.filter((s) => s.source_type === "directive");
  const overall = progressOf(assignments, today);
  const mine = assignments.filter((a) => a.owner_id === access.userId && ["assigned", "in_progress"].includes(a.status));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Corporate &amp; group directives</h1>
        <p className="text-sm text-muted-foreground">HQ, group and governance directives are registered once in the legal &amp; regulatory register (type “directive”), then broken into departmental requirements. Each requirement is implemented with evidence and verified by someone other than its owner; the directive shows each department’s and the overall completion.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Directives" value={directives.length} note={`${assignments.length} departmental requirements`} tone="info" />
        <StatTile label="Overall completion" value={pct(overall.rate)} note={`${overall.verified} of ${overall.applicable} applicable verified`} tone={overall.rate == null ? "info" : overall.rate >= 0.9 ? "good" : overall.rate >= 0.6 ? "watch" : "bad"} />
        <StatTile label="Overdue" value={overall.overdue} note="past due, not submitted" tone={alertTone(overall.overdue, "bad")} />
        <StatTile label="Assigned to me" value={mine.length} note="open requirements" tone={alertTone(mine.length, "watch")} />
      </div>
      <Card title={`${directives.length} directive${directives.length === 1 ? "" : "s"}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th scope="col" className="py-1.5 font-medium">Directive</th><th scope="col" className="py-1.5 font-medium">Issuer · effective</th><th scope="col" className="py-1.5 font-medium">Departments</th><th scope="col" className="py-1.5 font-medium">Completion</th></tr>
            </thead>
            <tbody className="divide-y">
              {directives.map((d) => {
                const p = directiveProgress(assignments.filter((a) => a.source_id === d.id), today);
                return (
                  <tr key={d.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                    <td className="py-2"><Link href={`/compliance/directives/${d.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{d.ref} · {d.title}</Link><span className="block text-xs text-muted-foreground">{d.version_label} · {d.status}</span></td>
                    <td className="py-2 text-xs">{d.authority ?? "—"} · {fmtDate(d.effective_date)}</td>
                    <td className="py-2 text-xs">{p.byDepartment.map((x) => `${x.department} ${pct(x.progress.rate)}`).join(" · ") || <span className="text-amber-800">not yet assigned</span>}</td>
                    <td className="py-2 text-xs"><span className="font-semibold">{pct(p.overall.rate)}</span> ({p.overall.verified}/{p.overall.applicable}){p.overall.overdue ? <strong className="block text-red-800">{p.overall.overdue} overdue</strong> : null}</td>
                  </tr>
                );
              })}
              {directives.length === 0 && <tr><td colSpan={4} className="py-4 text-muted-foreground">No directive you can see. Register directives in the <Link href="/compliance/sources" className="underline">legal &amp; regulatory register</Link> with the type “Group / HQ directive”.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
