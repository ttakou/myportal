import Link from "next/link";
import { Plus } from "lucide-react";
import { level, requireGrcCap } from "@/lib/grc/access";
import { listEngagements } from "@/lib/grc/audit-data";
import { listPeople } from "@/lib/grc/data";
import { ENGAGEMENT_FLOW, ENGAGEMENT_LABEL } from "@/lib/grc/audit";
import { buttonVariants } from "@/components/ui/button";
import { fmtDate } from "../_components/bits";
import { AuditTabs, RestrictedBanner } from "./_tabs";

export default async function AuditEngagements() {
  const access = await requireGrcCap("/grc/audit", "audit.view");
  const [engagements, people] = await Promise.all([listEngagements(), listPeople()]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const order = (s: string) => (s === "cancelled" ? 99 : ENGAGEMENT_FLOW.indexOf(s as never));
  const sorted = [...engagements].sort((a, b) => order(a.status) - order(b.status) || (a.planned_start ?? "").localeCompare(b.planned_start ?? ""));
  return (
    <div className="space-y-4">
      <RestrictedBanner />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Audit workspace</h1>
          <AuditTabs at="engagements" />
        </div>
        {level(access, "audit.edit") !== "none" && (
          <Link href="/grc/audit/new" className={buttonVariants({ size: "sm" })}><Plus className="h-4 w-4" /> New engagement</Link>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Ref</th>
              <th scope="col" className="px-3 py-2 font-medium">Engagement</th>
              <th scope="col" className="px-3 py-2 font-medium">Department</th>
              <th scope="col" className="px-3 py-2 font-medium">Lead · reviewer</th>
              <th scope="col" className="px-3 py-2 font-medium">Planned</th>
              <th scope="col" className="px-3 py-2 font-medium">Stage</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {sorted.map((e) => (
              <tr key={e.id} className="hover:bg-muted/30">
                <td className="px-3 py-2 font-semibold"><Link href={`/grc/audit/${e.id}`} className="hover:underline">{e.ref}</Link></td>
                <td className="px-3 py-2"><Link href={`/grc/audit/${e.id}`} className="hover:underline">{e.title}</Link></td>
                <td className="px-3 py-2">{e.department}</td>
                <td className="px-3 py-2 text-xs">{nameOf.get(e.lead_id) ?? "—"}{e.reviewer_id ? ` · ${nameOf.get(e.reviewer_id) ?? "—"}` : ""}</td>
                <td className="px-3 py-2 text-xs">{fmtDate(e.planned_start)} – {fmtDate(e.planned_end)}</td>
                <td className="px-3 py-2"><span className="rounded-full border px-2 py-0.5 text-xs">{ENGAGEMENT_LABEL[e.status]}</span></td>
              </tr>
            ))}
            {sorted.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">No engagements yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
