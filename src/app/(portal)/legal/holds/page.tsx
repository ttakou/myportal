import { level, requireLegal } from "@/lib/legal/access";
import { listHolds } from "@/lib/legal/data";
import { Card } from "../_components/ui";
import { HoldList } from "../_components/document-list";

/** DOC-04: every legal hold on the matters the user may see. */
export default async function LegalHolds() {
  const access = await requireLegal("/legal/holds");
  const holds = await listHolds();
  const active = holds.filter((h) => h.status === "active");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Legal holds</h1>
        <p className="text-sm text-muted-foreground">Documents under an active hold cannot be disposed of. A hold is placed and released by a Legal Manager on the matter page, with its reason and custodian; both steps are kept.</p>
      </div>
      <Card title={`Active · ${active.length}`}>
        <HoldList holds={active} canApprove={level(access, "matters.approve") !== "none"} showMatter />
      </Card>
      {holds.length > active.length && (
        <Card title={`Released · ${holds.length - active.length}`}>
          <HoldList holds={holds.filter((h) => h.status === "released")} canApprove={false} showMatter />
        </Card>
      )}
    </div>
  );
}
