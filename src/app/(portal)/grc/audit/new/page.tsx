import Link from "next/link";
import { requireGrcCap } from "@/lib/grc/access";
import { listPlans, listUniverse } from "@/lib/grc/audit-data";
import { getSettings, listPeople } from "@/lib/grc/data";
import { Card } from "../../_components/bits";
import { EngagementForm } from "../../_components/audit-forms";
import { RestrictedBanner } from "../_tabs";

export default async function NewEngagement() {
  const access = await requireGrcCap("/grc/audit/new", "audit.edit");
  const [people, settings, plans, universe] = await Promise.all([listPeople(), getSettings(), listPlans(), listUniverse()]);
  return (
    <div className="space-y-4">
      <RestrictedBanner />
      <Link href="/grc/audit" className="text-sm text-muted-foreground hover:underline">← Audit workspace</Link>
      <h1 className="text-2xl font-semibold tracking-tight">New engagement</h1>
      <Card>
        <EngagementForm
          people={people}
          departments={settings.departments}
          plans={plans.filter((p) => p.status !== "superseded").map((p) => ({ id: p.id, label: `${p.year} v${p.version} (${p.status})` }))}
          universe={universe.filter((u) => u.active).map((u) => ({ id: u.id, label: `${u.ref} · ${u.name}` }))}
          initial={{ title: "", department: "", objective: "", scope: "", leadId: access.userId, reviewerId: "", teamIds: [], auditeeId: "", plannedStart: "", plannedEnd: "", planId: "", universeId: "" }}
        />
      </Card>
    </div>
  );
}
