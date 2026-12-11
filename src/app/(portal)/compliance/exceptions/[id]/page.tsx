import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmp } from "@/lib/compliance/access";
import { getException, listContainerFiles, listGrcRisksAndActions, listMembers } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { ACTION_STATUS_LABEL, EXCEPTION_SOURCE_LABEL, EXCEPTION_STATUS_LABEL } from "@/lib/compliance/stage2";
import { Card, fmtDate, fmtDateTime, SeverityBadge, today as todayIn } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { ActionForm, ActionSteps, ExceptionAnalysis, ExceptionSteps, FileAttach } from "../../_components/stage2-forms";
import { GrcLinker } from "../../_components/completion-forms";

const money = (n: number | null, c: string | null) => (n == null || !c ? "—" : `${new Intl.NumberFormat("en-GB").format(n)} ${c}`);

/** One non-compliance: analysis, corrective actions, closure verification. */
export default async function ExceptionWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmp(`/compliance/exceptions/${id}`);
  const e = await getException(id);
  if (!e) {
    await cmpLog("access_denied", "cmp_exceptions", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/exceptions/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_exceptions", e.id, e.ref, "Opened the non-compliance");
  const supabase = createClient();
  const [{ data: editable }, members, files] = await Promise.all([supabase.rpc("cmp_exception_editable", { p_id: e.id }), listMembers(), listContainerFiles("exception", e.id)]);
  const canEdit = !!editable;
  const closed = ["closed", "cancelled"].includes(e.status);
  const canClose = level(access, "obligations.approve") !== "none";
  const canVerifyAction = canClose || level(access, "evidence.verify") === "all";
  const today = todayIn();
  const people = members.map((m) => ({ id: m.id, name: m.name }));
  const grc = canEdit && !closed ? await listGrcRisksAndActions() : { risks: [], actions: [] };
  const openActions = e.actions.filter((a) => !["verified", "cancelled"].includes(a.status)).length;

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className={`flex flex-wrap items-start justify-between gap-3 p-4 text-white ${e.severity === "critical" && !closed ? "bg-red-900" : "bg-slate-900"}`}>
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{e.ref}</span> · {EXCEPTION_SOURCE_LABEL[e.source]} · detected {fmtDate(e.detected_on)} · {e.department ?? "—"}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{e.title}</h1>
            <p className="mt-1 text-sm text-slate-300">
              {e.obligation_id && <Link href={`/compliance/obligations/${e.obligation_id}`} className="underline">{e.obligation_ref}</Link>}
              {e.occurrence_id && <> · <Link href={`/compliance/occurrences/${e.occurrence_id}`} className="underline">the activity</Link></>}
              {e.permit_id && <Link href={`/compliance/permits/${e.permit_id}`} className="underline">{e.permit_ref}</Link>}
              {e.escalated_at ? ` · escalated ${fmtDateTime(e.escalated_at)}` : ""}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2"><SeverityBadge s={e.severity} /><span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-900">{EXCEPTION_STATUS_LABEL[e.status]}</span></div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-3 lg:grid-cols-6">
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="font-semibold">{e.owner_name ?? "—"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Remediation due</dt><dd className={`font-semibold ${e.due_date && e.due_date < today && !closed ? "text-red-800" : ""}`}>{fmtDate(e.due_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Potential exposure</dt><dd className="font-semibold">{money(e.exposure_amount, e.exposure_currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Actual penalty</dt><dd className="font-semibold">{money(e.penalty_amount, e.penalty_currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">MyGRC risk</dt><dd className="font-semibold">{e.grc_risk_label ? <Link href={`/grc/risks/${e.grc_risk_id}`} className="underline">{e.grc_risk_label}</Link> : (e.grc_ref ?? "—")}{e.grc_action_label && <span className="block text-xs font-normal">shared action <Link href={`/grc/actions/${e.grc_action_id}`} className="underline">{e.grc_action_label}</Link></span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">MyLegal referral</dt><dd className="font-semibold">{e.legal_ref ?? "—"}{e.legal_referred_at && <span className="block text-xs font-normal">{fmtDate(e.legal_referred_at)}</span>}</dd></div>
        </dl>
        <div className="space-y-2 border-t p-4">
          {e.description && <p className="whitespace-pre-wrap text-sm">{e.description}</p>}
          {e.closure_note && <p className="whitespace-pre-wrap text-sm"><span className="text-muted-foreground">Closure:</span> {e.closure_note}</p>}
          {e.closed_at && <p className="text-xs text-muted-foreground">{e.status === "closed" ? "Closed" : "Cancelled"} {fmtDateTime(e.closed_at)} by {e.closed_by_name}</p>}
          {!closed && (canEdit || canClose) && <ExceptionSteps id={e.id} status={e.status} canClose={canClose} isOwner={e.owner_id === access.userId} />}
          {!closed && openActions > 0 && <p className="text-xs text-muted-foreground">{openActions} corrective action(s) still to complete and verify before closure.</p>}
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={`Corrective actions · ${e.actions.length}`}>
            <ul className="mb-3 divide-y text-sm">
              {e.actions.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className={a.status === "cancelled" ? "text-muted-foreground line-through" : "font-medium"}>{a.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {a.owner_name} · due <span className={a.status === "open" && a.due_date < today ? "font-semibold text-red-800" : ""}>{fmtDate(a.due_date)}</span> · {ACTION_STATUS_LABEL[a.status]}
                      {a.completed_at ? ` · done ${fmtDate(a.completed_at)} by ${a.completed_by_name}` : ""}
                      {a.verified_at ? ` · verified ${fmtDate(a.verified_at)} by ${a.verified_by_name}` : ""}
                    </p>
                    {a.detail && <p className="text-xs">{a.detail}</p>}
                    {a.completion_note && <p className="text-xs"><span className="text-muted-foreground">Done:</span> {a.completion_note}</p>}
                    {a.verification_note && <p className="text-xs"><span className="text-muted-foreground">Note:</span> {a.verification_note}</p>}
                  </div>
                  {!closed && (
                    <ActionSteps
                      exceptionId={e.id}
                      actionId={a.id}
                      status={a.status}
                      canDo={a.owner_id === access.userId || canEdit}
                      canVerify={canVerifyAction && a.completed_by !== access.userId}
                      canManage={canEdit}
                    />
                  )}
                </li>
              ))}
              {e.actions.length === 0 && <li className="py-2 text-muted-foreground">No corrective action yet.</li>}
            </ul>
            {canEdit && !closed && <div className="rounded-md border p-3"><ActionForm exceptionId={e.id} people={people} /></div>}
          </Card>
          <Card title="Analysis">
            <ExceptionAnalysis
              id={e.id}
              locked={!canEdit || closed}
              people={people}
              initial={{
                severity: e.severity,
                due_date: e.due_date ?? "",
                grc_ref: e.grc_ref ?? "",
                legal_ref: e.legal_ref ?? "",
                exposure_amount: e.exposure_amount != null ? String(e.exposure_amount) : "",
                exposure_currency: e.exposure_currency ?? "XAF",
                penalty_amount: e.penalty_amount != null ? String(e.penalty_amount) : "",
                penalty_currency: e.penalty_currency ?? "XAF",
                root_cause: e.root_cause ?? "",
                actual_impact: e.actual_impact ?? "",
                potential_impact: e.potential_impact ?? "",
                containment: e.containment ?? "",
                owner_id: e.owner_id ?? "",
              }}
            />
          </Card>
        </div>
        {(grc.risks.length > 0 || grc.actions.length > 0) && (
          <Card title="MyGRC links">
            <GrcLinker exceptionId={e.id} risk={e.grc_risk_id} action={e.grc_action_id} risks={grc.risks} actions={grc.actions} />
            <p className="mt-2 text-xs text-muted-foreground">Only MyGRC records you can see are offered; MyGRC keeps its own access rules.</p>
          </Card>
        )}
        <Card title={`Closure evidence · ${files.length}`}>
          <CmpFileList files={files} />
          {!closed && <div className="mt-3"><FileAttach container="exception" id={e.id} back={`/compliance/exceptions/${e.id}`} text="Attach evidence" /></div>}
        </Card>
      </div>
    </div>
  );
}
