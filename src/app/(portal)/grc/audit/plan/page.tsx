import Link from "next/link";
import { level, requireGrcCap } from "@/lib/grc/access";
import { listEngagements, listPlans } from "@/lib/grc/audit-data";
import { listPeople } from "@/lib/grc/data";
import { ENGAGEMENT_LABEL } from "@/lib/grc/audit";
import { Card, fmtDate } from "../../_components/bits";
import { NewPlanForm, PlanActions } from "../../_components/audit-forms";
import { AuditTabs, RestrictedBanner } from "../_tabs";

export default async function AuditPlanPage() {
  const access = await requireGrcCap("/grc/audit/plan", "audit.view");
  const [plans, engagements, people] = await Promise.all([listPlans(), listEngagements(), listPeople()]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const canEdit = level(access, "audit.edit") !== "none" || level(access, "audit.approve") !== "none";
  const canApprove = level(access, "audit.approve") !== "none";
  const years = [...new Set(plans.map((p) => p.year))].sort((a, b) => b - a);
  const approvedYears = [...new Set(plans.filter((p) => p.status !== "draft").map((p) => p.year))];

  return (
    <div className="space-y-4">
      <RestrictedBanner />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Annual audit plan</h1>
        <AuditTabs at="plan" />
        <p className="mt-2 text-sm text-muted-foreground">An approved plan is locked. Changing it creates a new version with a reason; earlier versions are kept.</p>
      </div>
      {years.map((y) => {
        const versions = plans.filter((p) => p.year === y);
        const current = versions.find((p) => p.status === "draft") ?? versions.find((p) => p.status === "approved") ?? versions[0];
        const linked = engagements.filter((e) => versions.some((v) => v.id === e.plan_id));
        return (
          <Card key={y} title={`${y} plan`}>
            <div className="space-y-1 text-sm">
              {versions.map((p) => (
                <p key={p.id} className={p.id === current.id ? "font-medium" : "text-muted-foreground"}>
                  Version {p.version} · {p.status === "approved" ? `approved ${fmtDate(p.approved_at)} by ${nameOf.get(p.approved_by ?? "") ?? "—"}` : p.status === "superseded" ? `superseded (approved ${fmtDate(p.approved_at)})` : "draft"}
                  {p.change_reason ? ` · change: ${p.change_reason}` : ""}
                  {p.notes ? ` · ${p.notes}` : ""}
                </p>
              ))}
            </div>
            {canEdit && <PlanActions planId={current.id} draft={current.status === "draft"} notes={current.notes ?? ""} canApprove={canApprove} />}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th scope="col" className="py-1 font-medium">Engagement</th><th scope="col" className="py-1 font-medium">Department</th><th scope="col" className="py-1 font-medium">Planned</th><th scope="col" className="py-1 font-medium">Lead</th><th scope="col" className="py-1 font-medium">Stage</th></tr>
                </thead>
                <tbody className="divide-y">
                  {linked.map((e) => (
                    <tr key={e.id}>
                      <td className="py-1.5"><Link href={`/grc/audit/${e.id}`} className="hover:underline">{e.ref} · {e.title}</Link></td>
                      <td className="py-1.5">{e.department}</td>
                      <td className="py-1.5 text-xs">{fmtDate(e.planned_start)} – {fmtDate(e.planned_end)}</td>
                      <td className="py-1.5 text-xs">{nameOf.get(e.lead_id) ?? "—"}</td>
                      <td className="py-1.5 text-xs">{ENGAGEMENT_LABEL[e.status]}</td>
                    </tr>
                  ))}
                  {linked.length === 0 && <tr><td colSpan={5} className="py-2 text-muted-foreground">No engagements in this plan yet. Create one and choose this plan.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
      {years.length === 0 && <p className="text-sm text-muted-foreground">No plan yet.</p>}
      {canEdit && <NewPlanForm defaultYear={new Date().getFullYear() + 1} approvedYears={approvedYears} />}
    </div>
  );
}
