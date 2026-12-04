import Link from "next/link";
import { can, level, requireGrc } from "@/lib/grc/access";
import { getSettings, listRisks } from "@/lib/grc/data";
import { countOverdueActions } from "@/lib/grc/actions-data";
import { aboveAppetite } from "@/lib/grc/scoring";
import { Card, Heatmap } from "./_components/bits";

export default async function GrcOverview() {
  const access = await requireGrc("/grc");
  const today = new Date().toISOString().slice(0, 10);
  const seesActions = level(access, "actions.view") !== "none";
  const [risks, settings, overdueActions] = await Promise.all([listRisks(), getSettings(), seesActions ? countOverdueActions(today) : Promise.resolve(0)]);
  const in30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

  const active = risks.filter((r) => r.status === "active" && r.current);
  const residual = (r: (typeof risks)[number]) => r.current?.residual_score ?? null;
  const critical = active.filter((r) => (residual(r) ?? 0) >= 20).length;
  const above = active.filter((r) => aboveAppetite(residual(r), settings.appetite));
  const accepted = above.filter((r) => r.treatment === "accept").length;
  const reviewsDue = active.filter((r) => r.next_review && r.next_review <= in30);
  const overdueReviews = reviewsDue.filter((r) => r.next_review! < today).length;
  const toApprove = risks.filter(
    (r) => r.status === "submitted" && r.submitted_by !== access.userId && can(access, "risks.approve", r.department, r.owner_id),
  );
  const toReview = risks.filter((r) => r.status === "approved" && r.submitted_by !== access.userId && level(access, "risks.review") === "all");

  const byDept = new Map<string, { active: number; critical: number; above: number; drafts: number }>();
  for (const r of risks) {
    const d = byDept.get(r.department) ?? { active: 0, critical: 0, above: 0, drafts: 0 };
    if (r.status === "active") {
      d.active++;
      if ((residual(r) ?? 0) >= 20) d.critical++;
      if (aboveAppetite(residual(r), settings.appetite)) d.above++;
    }
    if (["draft", "submitted", "approved", "reassessment"].includes(r.status)) d.drafts++;
    byDept.set(r.department, d);
  }

  const tile = (label: string, value: string | number, note: string, tone = "") => (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tabular-nums ${tone}`}>{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
        <p className="text-sm text-muted-foreground">Active, approved risks you are allowed to see. Appetite: residual score {settings.appetite} or more.</p>
      </div>
      <div className={`grid grid-cols-2 gap-3 ${seesActions ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}>
        {tile("Active risks", active.length, "approved and in force")}
        {tile("Critical (20–25)", critical, "residual score", critical ? "text-red-800" : "")}
        {tile("Above appetite", above.length, `${accepted} accepted with authority`, above.length ? "text-orange-800" : "")}
        {tile("Reviews due in 30 days", reviewsDue.length, `${overdueReviews} already overdue`, overdueReviews ? "text-orange-800" : "")}
        {seesActions && (
          <Link href="/grc/actions?view=overdue" className="rounded-lg hover:ring-2 hover:ring-ring">
            {tile("Overdue actions", overdueActions, "past their approved due date", overdueActions ? "text-red-800" : "")}
          </Link>
        )}
        {tile("Waiting for you", toApprove.length + toReview.length, `${toApprove.length} to approve · ${toReview.length} to review`)}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Residual risk heatmap">
          {active.length ? (
            <Heatmap points={active.map((r) => ({ likelihood: r.current!.residual_l, impact: r.current!.residual_i }))} />
          ) : (
            <p className="text-sm text-muted-foreground">No active risks yet. Risks appear here once approved and reviewed.</p>
          )}
        </Card>
        <Card title="By department">
          {byDept.size ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1.5 font-medium">Department</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Active</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Critical</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Above appetite</th>
                    <th scope="col" className="py-1.5 text-right font-medium">In progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {[...byDept.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => (
                    <tr key={d}>
                      <td className="py-1.5">
                        <Link href={`/grc/risks?dept=${encodeURIComponent(d)}`} className="hover:underline">{d}</Link>
                      </td>
                      <td className="py-1.5 text-right tabular-nums">{v.active}</td>
                      <td className="py-1.5 text-right tabular-nums">{v.critical}</td>
                      <td className="py-1.5 text-right tabular-nums">{v.above}</td>
                      <td className="py-1.5 text-right tabular-nums">{v.drafts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No risks recorded yet.</p>
          )}
        </Card>
      </div>
      {(toApprove.length > 0 || toReview.length > 0) && (
        <Card title="Waiting for your decision">
          <ul className="divide-y text-sm">
            {[...toApprove, ...toReview].map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2">
                <Link href={`/grc/risks/${r.id}`} className="font-medium hover:underline">
                  {r.ref} · {r.title}
                </Link>
                <span className="text-muted-foreground">{r.status === "submitted" ? "to approve" : "to review"} · {r.department}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
