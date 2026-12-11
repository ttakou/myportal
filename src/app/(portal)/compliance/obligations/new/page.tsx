import { requireCmpCap } from "@/lib/compliance/access";
import { getSettings, listClauseOptions, listMembers } from "@/lib/compliance/data";
import { Card } from "../../_components/ui";
import { ObligationForm } from "../../_components/forms";

export default async function NewObligation() {
  const access = await requireCmpCap("/compliance/obligations/new", "obligations.edit");
  const [settings, members, clauses] = await Promise.all([getSettings(), listMembers(), listClauseOptions()]);
  // Department managers register obligations of their own departments only.
  const all = access.grants.some((g) => g.permissions["obligations.edit"] === "all");
  const departments = all ? settings.departments : settings.departments.filter((d) => access.departments.includes(d));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New obligation</h1>
        <p className="text-sm text-muted-foreground">Saved as a draft. Submit it for validation: a coordinator approves it once it has an owner, a schedule and a clause of a source Legal has validated; its activities are then generated.</p>
      </div>
      <Card>
        {departments.length ? (
          <ObligationForm departments={departments} categories={settings.categories} entities={settings.entities} assets={settings.assets} people={members.map((m) => ({ id: m.id, name: m.name }))} clauses={clauses} />
        ) : (
          <p className="text-sm text-muted-foreground">No department is named on your access; ask a MyCompliance owner.</p>
        )}
      </Card>
    </div>
  );
}
