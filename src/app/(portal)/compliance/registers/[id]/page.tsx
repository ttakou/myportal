import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getRegisterItem, getSettings, listContainerFiles, listContracts, listExceptions, listMembers, listObligations, listPermits } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { DOMAIN_LABEL, DOMAIN_WORDS, FLAG_LABEL, freshnessDays, isDomain, ITEM_FLAG_LABEL, ITEM_FLAG_TONE, itemFlag, KIND_LABEL, OUTCOME_LABEL, STATUS_LABEL } from "@/lib/compliance/registers";
import { EXCEPTION_STATUS_LABEL } from "@/lib/compliance/stage2";
import { Card, fmtDate, fmtDateTime, SeverityBadge, today as todayIn } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { ExceptionForm, FileAttach } from "../../_components/stage2-forms";
import { FiguresForm, RegisterItemForm, RegisterSteps } from "../../_components/register-forms";

const s = (x: string | number | null | undefined) => (x == null ? "" : String(x));
const money = (n: number | null, c: string | null) => (n == null || !c ? "—" : `${new Intl.NumberFormat("en-GB").format(n)} ${c}`);

/** One register item: terms, references and freshness, evidence, verification, non-compliance, history. */
export default async function RegisterWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/registers/${id}`);
  const r = await getRegisterItem(id);
  if (!r || !isDomain(r.domain)) {
    await cmpLog("access_denied", "cmp_register_items", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/registers/${id}`);
    notFound();
  }
  const domain = r.domain;
  await cmpLog("view", "cmp_register_items", r.id, r.ref, "Opened the register item");
  const supabase = createClient();
  const [{ data: editable }, { data: workable }, files, exceptions, settings] = await Promise.all([
    supabase.rpc("cmp_register_editable", { p_id: r.id }),
    supabase.rpc("cmp_register_workable", { p_id: r.id }),
    listContainerFiles("register", r.id),
    listExceptions({ registerItemId: r.id }),
    getSettings(),
  ]);
  const canManage = !!editable;
  const isActor = !!workable;
  const [members, contracts, obligations, permits] = await Promise.all([
    canManage || isActor ? listMembers() : Promise.resolve([]),
    canManage && domain === "jv" && level(access, "psc.view") !== "none" ? listContracts() : Promise.resolve([]),
    canManage && level(access, "obligations.view") !== "none" ? listObligations() : Promise.resolve([]),
    canManage && domain === "hse" && level(access, "obligations.view") !== "none" ? listPermits() : Promise.resolve([]),
  ]);
  const today = todayIn();
  const flag = itemFlag(r, today, settings.dueSoonDays);
  const w = DOMAIN_WORDS[domain];
  const open = r.status === "open";
  const live = !["cancelled", "superseded"].includes(r.status);
  const canVerify = canManage && access.userId !== r.owner_id && access.userId !== r.submitted_by;
  const fresh = freshnessDays(r.external_as_of, today);
  const people = members.map((m) => ({ id: m.id, name: m.name }));
  const values: Record<string, string> = {
    title: r.title, kind: r.kind, department: r.department, severity: r.severity, mandatory: String(r.mandatory), period_label: s(r.period_label), due_date: s(r.due_date), expiry_date: s(r.expiry_date),
    counterparty: s(r.counterparty), counterparty_ref: s(r.counterparty_ref), agreement: s(r.agreement), contract_id: s(r.contract_id), amount: s(r.amount), currency: r.currency ?? "XAF",
    external_system: s(r.external_system), external_ref: s(r.external_ref), external_as_of: s(r.external_as_of), legal_ref: s(r.legal_ref), approval_required: String(r.approval_required),
    approval_ref: s(r.approval_ref), approved_on: s(r.approved_on), outcome: s(r.outcome), asset: s(r.asset), equipment_ref: s(r.equipment_ref), permit_id: s(r.permit_id),
    obligation_id: s(r.obligation_id), restricted: String(r.restricted), description: s(r.description), owner_id: s(r.owner_id), deputy_id: s(r.deputy_id),
  };
  const formProps = {
    domain,
    departments: [r.department, ...settings.departments.filter((d) => d !== r.department)],
    assets: settings.assets,
    contracts: contracts.map((c) => ({ id: c.id, label: `${c.ref} · ${c.name}` })),
    obligations: obligations.filter((o) => o.status === "active" || o.id === r.obligation_id).map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` })),
    permits: permits.filter((p) => !["superseded", "surrendered"].includes(p.status) || p.id === r.permit_id).map((p) => ({ id: p.id, label: `${p.ref} · ${p.title}` })),
    people,
    canRestrict: level(access, "registers.restricted") === "all",
  };
  const missing = [
    files.length === 0 && "evidence",
    domain === "finance" && ["declaration", "payment"].includes(r.kind) && !r.external_ref && "the SUN / payment reference",
    r.kind === "sanctions_screening" && (!r.outcome || r.outcome === "pending") && "the approved screening outcome (manager)",
    r.approval_required && !r.approval_ref && "the approval reference",
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-4">
      <nav className="text-xs text-muted-foreground print:hidden"><Link href={`/compliance/domains/${domain}`} className="underline">{DOMAIN_LABEL[domain]}</Link></nav>
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{r.ref}</span> · {KIND_LABEL[domain][r.kind] ?? r.kind} · {r.department}{r.mandatory ? " · mandatory" : ""}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{r.title}</h1>
            <p className="mt-1 text-sm text-slate-300">{[r.counterparty, r.counterparty_ref, r.agreement, r.equipment_ref, r.asset, r.period_label].filter(Boolean).join(" · ") || "—"}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className={`rounded-full bg-white px-2 py-0.5 text-xs ${ITEM_FLAG_TONE[flag]}`}>{ITEM_FLAG_LABEL[flag]}</span>
            <span className="text-xs text-slate-300">{STATUS_LABEL[r.status]}</span>
            {r.restricted && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs text-amber-950">Restricted</span>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-3 lg:grid-cols-6">
          <div><dt className="text-xs text-muted-foreground">Due by</dt><dd className="font-semibold">{fmtDate(r.due_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Valid until</dt><dd className="font-semibold">{fmtDate(r.expiry_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="font-semibold">{r.owner_name ?? <span className="text-red-800">none</span>}{r.deputy_name && <span className="block text-xs font-normal">deputy {r.deputy_name}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{w.externalRef}</dt><dd className="font-semibold">{r.external_ref ?? "—"}{r.external_system && <span className="block text-xs font-normal">{r.external_system}{fresh != null ? ` · as of ${fmtDate(r.external_as_of)} (${fresh} day${fresh === 1 ? "" : "s"} old)` : " · no status date"}</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Amount</dt><dd className="font-semibold">{money(r.amount, r.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Severity</dt><dd><SeverityBadge s={r.severity} /></dd></div>
          {r.approval_required && <div><dt className="text-xs text-muted-foreground">Approval</dt><dd className="text-xs">{r.approval_ref ? `${r.approval_ref}${r.approved_on ? `, ${fmtDate(r.approved_on)}` : ""}` : <span className="text-amber-800">required, not recorded</span>}</dd></div>}
          {r.outcome && <div><dt className="text-xs text-muted-foreground">Screening / review outcome</dt><dd className="text-xs font-semibold">{OUTCOME_LABEL[r.outcome]}</dd></div>}
          {r.legal_ref && <div><dt className="text-xs text-muted-foreground">MyLegal</dt><dd className="text-xs">{r.legal_ref}</dd></div>}
          {r.contract_ref && <div><dt className="text-xs text-muted-foreground">Contract</dt><dd className="text-xs"><Link href={`/compliance/psc/${r.contract_id}`} className="underline">{r.contract_ref}</Link></dd></div>}
          {r.obligation_ref && <div><dt className="text-xs text-muted-foreground">Obligation</dt><dd className="text-xs"><Link href={`/compliance/obligations/${r.obligation_id}`} className="underline">{r.obligation_ref}</Link></dd></div>}
          {r.permit_ref && <div><dt className="text-xs text-muted-foreground">Permit</dt><dd className="text-xs"><Link href={`/compliance/permits/${r.permit_id}`} className="underline">{r.permit_ref}</Link></dd></div>}
        </dl>
      </header>

      {r.review_flag && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="font-semibold">{FLAG_LABEL[r.review_flag]}{r.flagged_at ? ` · ${fmtDateTime(r.flagged_at)}` : ""}</p>
          {r.flag_note && <p className="mt-1">{r.flag_note}</p>}
          <p className="mt-1 text-xs">A status for authorized review only; no sanction is applied automatically.</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Verification">
            <ul className="mb-3 space-y-1 text-sm">
              {r.status_note && <li className="whitespace-pre-wrap">{r.status_note}</li>}
              {r.submitted_at && <li className="text-xs text-muted-foreground">Submitted by {r.submitted_by_name}, {fmtDateTime(r.submitted_at)}</li>}
              {r.verified_at && <li className="text-xs text-muted-foreground">Verified by {r.verified_by_name}, {fmtDateTime(r.verified_at)}</li>}
              {open && missing.length > 0 && <li className="text-xs text-amber-800">Before submitting, record {missing.join(", ")}.</li>}
            </ul>
            <RegisterSteps id={r.id} status={r.status} domain={domain} isActor={isActor} canManage={canManage} canVerify={canVerify} flagged={!!r.review_flag} />
            {r.status === "submitted" && !canVerify && <p className="text-xs text-muted-foreground">A register manager other than the owner and the submitter verifies it.</p>}
          </Card>

          {r.description && <Card title="Requirement"><p className="whitespace-pre-wrap text-sm">{r.description}</p></Card>}

          {open && isActor && !canManage && (
            <Card title="References & figures">
              <FiguresForm id={r.id} words={w} initial={{ external_ref: s(r.external_ref), external_as_of: s(r.external_as_of), amount: s(r.amount), currency: r.currency ?? "XAF", approval_ref: s(r.approval_ref), approved_on: s(r.approved_on), legal_ref: s(r.legal_ref) }} />
            </Card>
          )}
          {canManage && ["open", "submitted"].includes(r.status) && (
            <Card title="Details">
              <RegisterItemForm id={r.id} initial={values} {...formProps} />
            </Card>
          )}
          {canManage && ["verified", "open", "submitted"].includes(r.status) && (r.expiry_date || r.due_date) && (
            <Card title="Renewal / next period">
              <details>
                <summary className="cursor-pointer text-sm underline">Register the renewed item (the current one is kept as history)</summary>
                <div className="mt-3"><RegisterItemForm renewFrom={{ id: r.id, values }} {...formProps} /></div>
              </details>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title={`Evidence · ${files.length}`}>
            <CmpFileList files={files} />
            {open && isActor && <div className="mt-3"><FileAttach container="register" id={r.id} back={`/compliance/registers/${r.id}`} text="Attach evidence" /></div>}
          </Card>
          <Card title={`Non-compliance · ${exceptions.length}`}>
            <ul className="mb-3 space-y-1 text-sm">
              {exceptions.map((e) => <li key={e.id}><Link href={`/compliance/exceptions/${e.id}`} className="hover:underline">{e.ref} · {e.title}</Link> <span className="text-xs text-muted-foreground">{EXCEPTION_STATUS_LABEL[e.status]}</span></li>)}
              {exceptions.length === 0 && <li className="text-muted-foreground">None.</li>}
            </ul>
            {live && isActor && (
              <details>
                <summary className="cursor-pointer text-sm underline">Record a non-compliance</summary>
                <div className="mt-3"><ExceptionForm context={{ registerItemId: r.id, label: `${r.ref} · ${r.title}`, department: r.department, severity: r.severity }} people={people} departments={settings.departments} /></div>
              </details>
            )}
          </Card>
          {r.history.length > 0 && (
            <Card title="History">
              <ul className="space-y-1 text-sm">{r.history.map((h) => <li key={h.id}><Link href={`/compliance/registers/${h.id}`} className="hover:underline">{h.ref}</Link> <span className="text-xs text-muted-foreground">{fmtDate(h.due_date ?? h.expiry_date)} · {STATUS_LABEL[h.status]}</span></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
