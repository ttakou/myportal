import { level, requireGrcCap } from "@/lib/grc/access";
import { listUniverse } from "@/lib/grc/audit-data";
import { getSettings } from "@/lib/grc/data";
import { priorityBand, universeDue } from "@/lib/grc/audit";
import { RATING_TONE } from "@/lib/grc/scoring";
import { cn } from "@/lib/utils";
import { Card, fmtDate } from "../../_components/bits";
import { UniverseForm } from "../../_components/audit-forms";
import { AuditTabs, RestrictedBanner } from "../_tabs";

export default async function AuditUniverse() {
  const access = await requireGrcCap("/grc/audit/universe", "audit.view");
  const [items, settings] = await Promise.all([listUniverse(), getSettings()]);
  const canEdit = level(access, "audit.edit") !== "none";
  const yearEnd = `${new Date().getFullYear() + 1}-12-31`;
  return (
    <div className="space-y-4">
      <RestrictedBanner />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit universe</h1>
        <AuditTabs at="universe" />
        <p className="mt-2 text-sm text-muted-foreground">Everything that can be audited, ranked by risk (four factors, 1–5 each). “Due” means not audited within its frequency by the end of next year.</p>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Ref</th>
              <th scope="col" className="px-3 py-2 font-medium">Area</th>
              <th scope="col" className="px-3 py-2 font-medium">Department</th>
              <th scope="col" className="px-3 py-2 font-medium">Priority</th>
              <th scope="col" className="px-3 py-2 font-medium">Factors (risk · control · change · size)</th>
              <th scope="col" className="px-3 py-2 font-medium">Last audit</th>
              <th scope="col" className="px-3 py-2 font-medium">Every</th>
              <th scope="col" className="px-3 py-2 font-medium">Due</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {items.map((u) => {
              const band = priorityBand(u.priority_score);
              const due = universeDue(u, yearEnd);
              return (
                <tr key={u.id} className={u.active ? "" : "opacity-60"}>
                  <td className="px-3 py-2 font-semibold">{u.ref}</td>
                  <td className="px-3 py-2">
                    {canEdit ? (
                      <details>
                        <summary className="cursor-pointer hover:underline">{u.name}</summary>
                        <div className="mt-2">
                          <UniverseForm
                            id={u.id}
                            departments={[...new Set([...settings.departments, u.department])]}
                            initial={{
                              name: u.name, department: u.department, description: u.description ?? "", inherentRisk: u.inherent_risk, controlConcern: u.control_concern,
                              changeLevel: u.change_level, financialSize: u.financial_size, lastAuditDate: u.last_audit_date ?? "", frequencyMonths: u.frequency_months,
                              coverageNote: u.coverage_note ?? "", active: u.active,
                            }}
                          />
                        </div>
                      </details>
                    ) : u.name}
                    {u.coverage_note && <span className="block text-xs text-muted-foreground">{u.coverage_note}</span>}
                  </td>
                  <td className="px-3 py-2">{u.department}</td>
                  <td className="px-3 py-2"><span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold capitalize", RATING_TONE[band])}>{band} · {u.priority_score}</span></td>
                  <td className="px-3 py-2 text-xs tabular-nums">{u.inherent_risk} · {u.control_concern} · {u.change_level} · {u.financial_size}</td>
                  <td className="px-3 py-2 text-xs">{fmtDate(u.last_audit_date)}</td>
                  <td className="px-3 py-2 text-xs">{u.frequency_months} months</td>
                  <td className="px-3 py-2 text-xs font-semibold">{due ? "Due" : "—"}</td>
                </tr>
              );
            })}
            {items.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">No auditable areas yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <Card title="Add an auditable area">
          <UniverseForm departments={settings.departments} initial={{ name: "", department: "", inherentRisk: 3, controlConcern: 3, changeLevel: 3, financialSize: 3, frequencyMonths: 24 }} />
        </Card>
      )}
    </div>
  );
}
