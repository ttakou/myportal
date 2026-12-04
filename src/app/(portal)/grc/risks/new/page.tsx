import Link from "next/link";
import { requireGrcCap } from "@/lib/grc/access";
import { CATEGORIES, getSettings, listPeople } from "@/lib/grc/data";
import { RiskForm } from "../../_components/risk-form";
import { Card } from "../../_components/bits";

export default async function NewRisk() {
  const access = await requireGrcCap("/grc/risks/new", "risks.edit");
  const [people, settings] = await Promise.all([listPeople(), getSettings()]);
  return (
    <div className="space-y-4">
      <Link href="/grc/risks" className="text-sm text-muted-foreground hover:underline">← Risk register</Link>
      <h1 className="text-2xl font-semibold tracking-tight">New risk</h1>
      <p className="text-sm text-muted-foreground">It starts as a draft. Add the assessment on the next screen, then submit it for department approval.</p>
      <Card>
        <RiskForm
          initial={{ title: "", department: "", category: "", objective: "", cause: "", event: "", consequence: "", ownerId: access.userId, treatment: "", treatmentPlan: "", treatmentDue: "" }}
          people={people}
          departments={settings.departments}
          categories={CATEGORIES}
        />
      </Card>
    </div>
  );
}
