import Link from "next/link";
import { level, requireLegalCap } from "@/lib/legal/access";
import { getSettings, listLegalMembers } from "@/lib/legal/data";
import { Card } from "../../_components/ui";
import { MatterForm } from "../../_components/matter-forms";

export default async function NewMatter() {
  const access = await requireLegalCap("/legal/matters/new", "matters.edit");
  const [settings, members] = await Promise.all([getSettings(), listLegalMembers()]);
  const allLevel = level(access, "matters.edit") === "all";
  const officers = allLevel ? members : members.filter((m) => m.id === access.userId);
  return (
    <div className="space-y-4">
      <Link href="/legal/matters" className="text-sm text-muted-foreground hover:underline">← Register</Link>
      <h1 className="text-2xl font-semibold tracking-tight">New matter</h1>
      <Card>
        <MatterForm
          officers={officers}
          categories={settings.categories}
          departments={settings.departments}
          courts={settings.courts}
          canReassign={allLevel}
          initial={{
            title: "",
            matterType: "litigation",
            category: "",
            position: "defendant",
            jurisdiction: "",
            court: "",
            externalRef: "",
            intakeDate: new Date().toISOString().slice(0, 10),
            department: "",
            officerId: allLevel ? "" : access.userId,
            riskRating: "medium",
            confidentiality: "confidential",
            summary: "",
            partyName: "",
            partyRole: "claimant",
          }}
        />
      </Card>
      <p className="text-xs text-muted-foreground">A reference (LEG-year-number) is given on saving. A possible duplicate — the same court reference, or the same counterparty in the same category — is shown before saving.</p>
    </div>
  );
}
