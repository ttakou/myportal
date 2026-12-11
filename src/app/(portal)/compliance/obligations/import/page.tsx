import { requireCmpCap } from "@/lib/compliance/access";
import { IMPORT_COLUMNS } from "@/lib/compliance/import";
import { Card } from "../../_components/ui";
import { ImportWizard } from "../../_components/stage2-forms";

/** Excel / CSV import of obligations (CMP-REG-003): checked on the server, created as drafts. */
export default async function ImportObligations() {
  await requireCmpCap("/compliance/obligations/import", "obligations.edit");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import obligations</h1>
        <p className="text-sm text-muted-foreground">
          Load an Excel (.xlsx) or CSV file: the first sheet, one obligation per row, a header line with the column names below. Every row is checked on the server; invalid rows and duplicates (same title and department, in the register or twice in the file) are reported and skipped. Valid rows become drafts to review and submit for validation.
        </p>
      </div>
      <Card title="1 · Choose the file"><ImportWizard /></Card>
      <Card title="Columns">
        <p className="text-sm"><code className="text-xs">{IMPORT_COLUMNS.join(", ")}</code></p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Required: title, category and department (as in the settings), frequency (once, daily, weekly, monthly, quarterly, semiannual, annual, event), first_due (except event).</li>
          <li>Dates: YYYY-MM-DD or DD/MM/YYYY, or Excel date cells. Severity: low, medium, high or critical (default medium).</li>
          <li>owner, deputy, reviewer: the e-mail or full name of a person on the MyCompliance access list.</li>
          <li>source_ref and clause_ref (optional): an existing source (e.g. SRC-0001) and one of its clauses; otherwise link the clause later.</li>
        </ul>
      </Card>
    </div>
  );
}
