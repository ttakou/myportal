import { legalLog, level, requireLegalCap } from "@/lib/legal/access";
import { listCorporate, listEntities, listFiles } from "@/lib/legal/data";
import { Card, fmtDate } from "../_components/ui";
import { CORP_KIND_LABEL, CorporateRecordForm, CorporateStatus, EntityForm } from "../_components/corporate-forms";
import { FileList } from "../_components/file-list";
import { FileUpload } from "../_components/file-forms";

/** ADV-05: corporate secretariat — entities, meetings, resolutions, filings; board-restricted records apart. */
export default async function Corporate() {
  const access = await requireLegalCap("/legal/corporate", "corporate.view");
  const [entities, records] = await Promise.all([listEntities(), listCorporate()]);
  const files = await listFiles("corporate", records.map((r) => r.id));
  await legalLog("view", "legal_corporate_records", null, null, "Opened the corporate secretariat");
  const manage = level(access, "corporate.manage") !== "none";
  const today = new Date().toISOString().slice(0, 10);
  const due = records.filter((r) => r.filing_due && !["filed", "cancelled"].includes(r.status)).sort((a, b) => a.filing_due!.localeCompare(b.filing_due!));
  const entityName = new Map(entities.map((e) => [e.id, e.name]));
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Corporate secretariat</h1>
        <p className="text-sm text-muted-foreground">Board and general meetings, resolutions, statutory filings and registers. Board-restricted records are visible only to people allowed to see them. Filing reminders go to corporate managers 30, 7 and 1 day before, then weekly once overdue.</p>
      </div>
      {due.length > 0 && (
        <Card title={`Filings due · ${due.length}`}>
          <ul className="divide-y text-sm">
            {due.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>{r.ref} · {r.title} <span className="text-xs text-muted-foreground">({entityName.get(r.entity_id)})</span></span>
                <span className={r.filing_due! < today ? "font-semibold text-red-800" : "text-muted-foreground"}>{r.filing_due! < today ? "OVERDUE — " : "due "}{fmtDate(r.filing_due)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title={`Records · ${records.length}`}>
        <ul className="divide-y text-sm">
          {records.map((r) => (
            <li key={r.id} className="py-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{r.ref} · {r.title}{r.restricted && <span className="ml-2 rounded border border-red-300 bg-red-50 px-1.5 text-[11px] font-semibold uppercase text-red-900">Board-restricted</span>}</p>
                  <p className="text-xs text-muted-foreground">
                    {CORP_KIND_LABEL[r.kind]} · {entityName.get(r.entity_id)} · {fmtDate(r.record_date)} · {r.status}
                    {r.filed_on ? ` · filed ${fmtDate(r.filed_on)}${r.filing_ref ? ` (${r.filing_ref})` : ""}` : r.filing_due ? ` · filing due ${fmtDate(r.filing_due)}` : ""}
                  </p>
                  {r.summary && <p className="text-xs">{r.summary}</p>}
                  <FileList files={files.filter((f) => f.container_id === r.id)} />
                </div>
                {manage && <CorporateStatus id={r.id} status={r.status} />}
              </div>
              {manage && r.status !== "cancelled" && <div className="mt-1"><FileUpload container="corporate" id={r.id} label="Add minutes / papers" /></div>}
            </li>
          ))}
          {records.length === 0 && <li className="py-2 text-muted-foreground">No record yet.</li>}
        </ul>
        {manage && entities.length > 0 && <div className="mt-4 rounded-md border p-3"><CorporateRecordForm entities={entities} canRestricted={level(access, "corporate.restricted") !== "none"} /></div>}
      </Card>
      <Card title={`Entities · ${entities.length}`}>
        <ul className="mb-3 divide-y text-sm">
          {entities.map((e) => (
            <li key={e.id} className="py-2">
              <p className="font-medium">{e.name}</p>
              <p className="text-xs text-muted-foreground">{[e.registration_no && `RCCM ${e.registration_no}`, e.jurisdiction, e.incorporated_on && `incorporated ${fmtDate(e.incorporated_on)}`, e.registered_office, e.share_capital && `capital ${e.share_capital}`].filter(Boolean).join(" · ") || "—"}</p>
              {manage && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs underline">Edit</summary>
                  <div className="mt-2"><EntityForm id={e.id} initial={{ name: e.name, registration_no: e.registration_no ?? "", jurisdiction: e.jurisdiction ?? "", incorporated_on: e.incorporated_on ?? "", registered_office: e.registered_office ?? "", share_capital: e.share_capital ?? "", notes: e.notes ?? "" }} /></div>
                </details>
              )}
            </li>
          ))}
          {entities.length === 0 && <li className="py-2 text-muted-foreground">No entity yet{manage ? " — add the company first." : "."}</li>}
        </ul>
        {manage && <EntityForm />}
      </Card>
    </div>
  );
}
