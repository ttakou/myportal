import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getPermit, getSettings, listContainerFiles, listExceptions, listMembers } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { OBLIGATION_STATUS_LABEL } from "@/lib/compliance/rules";
import { EXCEPTION_STATUS_LABEL, PERMIT_FLAG_LABEL, PERMIT_FLAG_TONE, PERMIT_STATUS_LABEL, PERMIT_TYPE_LABEL, permitFlag, RENEWAL_STATUS_LABEL } from "@/lib/compliance/stage2";
import { Card, fmtDate, today as todayIn } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { FileAttach, PermitForm, RenewalActions, SurrenderPermit } from "../../_components/stage2-forms";

const money = (n: number | null, c: string | null) => (n == null || !c ? "—" : `${new Intl.NumberFormat("en-GB").format(n)} ${c}`);

/** One authorization: validity, renewal workflow, linked obligations, documents, history. */
export default async function PermitWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/permits/${id}`);
  const p = await getPermit(id);
  if (!p) {
    await cmpLog("access_denied", "cmp_permits", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/permits/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_permits", p.id, p.ref, "Opened the authorization");
  const supabase = createClient();
  const [{ data: editable }, settings, members, files, exceptions] = await Promise.all([
    supabase.rpc("cmp_permit_editable", { p_id: p.id }),
    getSettings(),
    listMembers(),
    listContainerFiles("permit", p.id),
    listExceptions({ permitId: p.id }),
  ]);
  const canEdit = !!editable;
  const today = todayIn();
  const flag = permitFlag(p, today);
  const live = !["superseded", "surrendered"].includes(p.status);
  const openRenewal = p.renewals.find((r) => ["open", "applied"].includes(r.status)) ?? null;
  const people = members.map((m) => ({ id: m.id, name: m.name }));
  const values = { title: p.title, permit_type: p.permit_type, authority: p.authority ?? "", permit_number: p.permit_number ?? "", department: p.department, entity: p.entity ?? "", asset: p.asset ?? "", owner_id: p.owner_id ?? "", deputy_id: p.deputy_id ?? "", required: String(p.required), issue_date: p.issue_date ?? "", expiry_date: p.expiry_date ?? "", renewal_lead_days: String(p.renewal_lead_days), fees_amount: p.fees_amount != null ? String(p.fees_amount) : "", fees_currency: p.fees_currency ?? "XAF", conditions: p.conditions ?? "" };

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{p.ref}</span> · {PERMIT_TYPE_LABEL[p.permit_type]} · {p.department}{p.required ? " · required to operate" : ""}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{p.title}</h1>
            <p className="mt-1 text-sm text-slate-300">{p.authority ?? "—"}{p.permit_number ? ` · No. ${p.permit_number}` : ""}{p.asset ? ` · ${p.asset}` : ""}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className={`rounded-full bg-white px-2 py-0.5 text-xs ${PERMIT_FLAG_TONE[flag]}`}>{PERMIT_FLAG_LABEL[flag]}</span>
            <span className="text-xs text-slate-300">{PERMIT_STATUS_LABEL[p.status]}</span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-3 lg:grid-cols-6">
          <div><dt className="text-xs text-muted-foreground">Issued</dt><dd className="font-semibold">{fmtDate(p.issue_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Expires</dt><dd className="font-semibold">{fmtDate(p.expiry_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Renewal starts</dt><dd className="font-semibold">{fmtDate(p.renewal_due)} ({p.renewal_lead_days} days before)</dd></div>
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="font-semibold">{p.owner_name ?? <span className="text-red-800">none</span>}{p.deputy_name && <span className="block text-xs font-normal">deputy {p.deputy_name}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Fees</dt><dd className="font-semibold">{money(p.fees_amount, p.fees_currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Status note</dt><dd className="text-xs">{p.status_reason ?? "—"}</dd></div>
        </dl>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Renewal" actions={canEdit && live && level(access, "obligations.approve") !== "none" ? <SurrenderPermit id={p.id} /> : undefined}>
            <ul className="mb-3 divide-y text-sm">
              {p.renewals.map((r) => (
                <li key={r.id} className="py-2">
                  <p className="font-medium">{RENEWAL_STATUS_LABEL[r.status]} <span className="text-xs font-normal text-muted-foreground">· opened {fmtDate(r.opened_on)}{r.opened_by_name ? ` by ${r.opened_by_name}` : " automatically"}</span></p>
                  <p className="text-xs text-muted-foreground">
                    {r.application_date ? `Applied ${fmtDate(r.application_date)}${r.application_ref ? ` (${r.application_ref})` : ""}` : ""}
                    {r.new_permit_id && <> · <Link href={`/compliance/permits/${r.new_permit_id}`} className="underline">renewed permit</Link></>}
                    {r.note ? ` · ${r.note}` : ""}
                  </p>
                </li>
              ))}
              {p.renewals.length === 0 && <li className="py-2 text-muted-foreground">No renewal yet{p.renewal_due ? `; one opens automatically on ${fmtDate(p.renewal_due)}` : ""}.</li>}
            </ul>
            {canEdit && live && <RenewalActions permitId={p.id} renewal={openRenewal} canStart={!openRenewal} />}
            {canEdit && live && (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm underline">The authority granted the renewal — register the new permit</summary>
                <div className="mt-3"><PermitForm renewedFrom={{ id: p.id, values }} departments={[p.department, ...settings.departments.filter((d) => d !== p.department)]} entities={settings.entities} assets={settings.assets} people={people} /></div>
              </details>
            )}
          </Card>

          <Card title={`Conditions & obligations · ${p.obligations.length}`}>
            {p.conditions && <p className="mb-3 whitespace-pre-wrap text-sm">{p.conditions}</p>}
            <ul className="divide-y text-sm">
              {p.obligations.map((o) => <li key={o.id} className="py-1.5"><Link href={`/compliance/obligations/${o.id}`} className="hover:underline">{o.ref} · {o.title}</Link> <span className="text-xs text-muted-foreground">{OBLIGATION_STATUS_LABEL[o.status]}</span></li>)}
              {p.obligations.length === 0 && <li className="py-1.5 text-muted-foreground">No obligation linked. Link each condition from the obligation&apos;s Details tab.</li>}
            </ul>
          </Card>

          {canEdit && live && (
            <Card title="Details">
              <PermitForm id={p.id} initial={values} departments={[p.department, ...settings.departments.filter((d) => d !== p.department)]} entities={settings.entities} assets={settings.assets} people={people} />
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title={`Documents · ${files.length}`}>
            <CmpFileList files={files} />
            {canEdit && live && <div className="mt-3"><FileAttach container="permit" id={p.id} back={`/compliance/permits/${p.id}`} text="Attach the permit / application" /></div>}
          </Card>
          <Card title={`Non-compliance · ${exceptions.length}`}>
            <ul className="space-y-1 text-sm">
              {exceptions.map((e) => <li key={e.id}><Link href={`/compliance/exceptions/${e.id}`} className="hover:underline">{e.ref} · {e.title}</Link> <span className="text-xs text-muted-foreground">{EXCEPTION_STATUS_LABEL[e.status]}</span></li>)}
              {exceptions.length === 0 && <li className="text-muted-foreground">None.</li>}
            </ul>
          </Card>
          {p.history.length > 0 && (
            <Card title="History">
              <ul className="space-y-1 text-sm">{p.history.map((h) => <li key={h.id}><Link href={`/compliance/permits/${h.id}`} className="hover:underline">{h.ref}</Link> <span className="text-xs text-muted-foreground">{fmtDate(h.issue_date)} – {fmtDate(h.expiry_date)} · {PERMIT_STATUS_LABEL[h.status]}</span></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
