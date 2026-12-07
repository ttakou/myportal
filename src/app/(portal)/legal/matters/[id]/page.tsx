import Link from "next/link";
import { notFound } from "next/navigation";
import { legalLog, level, requireLegal } from "@/lib/legal/access";
import { getMatter, getMatterHistory, getMoney, getSettings, listArbitrators, listDeadlines, listDocuments, listFirms, listHolds, listLegalMembers, listLetters, listParties, listRecovery, type HistoryEntry } from "@/lib/legal/data";
import { money as fmtMoney } from "@/lib/legal/finance";
import { APPOINTED_BY_LABEL, ARBITRATOR_ROLE_LABEL, ARBITRATOR_STATUS_LABEL, LETTER_STATUS_LABEL, letterWaiting, OUTCOME_LABEL, recoveryPosition, RECOVERY_ACTION_LABEL, RECOVERY_STATUS_LABEL, replyState, REPLY_STATE_TONE } from "@/lib/legal/registers";
import { ArbitratorForm, ArbitratorStatus, LessonForm, LetterForm, RecoveryForm, RecoveryOutcome } from "../../_components/register-forms";
import { CounselCard, DisputeCard, ExposureCard, type MoneyFlags } from "../../_components/money-cards";
import { ConvertButton } from "../../_components/finance-forms";
import { DocumentList, HoldList } from "../../_components/document-list";
import { DocumentUpload, HoldForm } from "../../_components/document-forms";
import { DeadlineList } from "../../_components/deadline-list";
import { DeadlineForm } from "../../_components/deadline-forms";
import {
  CHRONO_KIND_LABEL,
  CLOSURE_ITEMS,
  LINK_LABEL,
  MATTER_TYPE_LABEL,
  OUR_ROLE_LABEL,
  PARTY_ROLE_LABEL,
  POSITION_LABEL,
  PROCEEDING_KIND_LABEL,
  reviewDue,
  STAGE_LABEL,
} from "@/lib/legal/workflow";
import { createClient } from "@/lib/supabase/server";
import { Card, ConfidentialityTag, fmtDate, fmtDateTime, RiskBadge, StageTrack } from "../../_components/ui";
import {
  ChronologyForm,
  CloseForm,
  LinkForm,
  MatterForm,
  MemberForm,
  PartyForm,
  ProceedingForm,
  ProceedingStatus,
  RemoveButton,
  ReopenForm,
  ReviewButton,
  RevokeMember,
  StageForm,
  TaskFinish,
  TaskForm,
} from "../../_components/matter-forms";

const ENTITY: Record<string, string> = {
  legal_matters: "Matter",
  legal_matter_parties: "Party",
  legal_proceedings: "Proceeding",
  legal_tasks: "Task",
  legal_members: "Access",
  legal_chronology: "Chronology",
  legal_closures: "Closure",
  legal_matter_links: "Link",
  legal_arbitrators: "Arbitrator",
  legal_recovery_actions: "Recovery step",
  legal_correspondence: "Letter",
  legal_lessons: "Lesson",
  legal_claims: "Claim",
};
const HIDDEN = new Set(["id", "tenant_id", "matter_id", "updated_at", "created_at"]);

function describe(h: HistoryEntry): string {
  if (h.detail) return h.detail;
  const what = ENTITY[h.entity] ?? h.entity;
  if (h.event === "create") return `${what} added${h.after?.title ? `: ${h.after.title}` : ""}`;
  if (h.event === "delete") return `${what} removed`;
  if (!h.after) return `${what} changed`;
  const keys = Object.keys(h.after).filter((k) => !HIDDEN.has(k));
  return `${what}: ${keys.slice(0, 6).map((k) => `${k.replace(/_/g, " ")} ${JSON.stringify(h.before?.[k] ?? null)} → ${JSON.stringify(h.after?.[k] ?? null)}`).join("; ")}`;
}

/** The case workspace (CAS-01..04, LIT-02/04): every section shows only what the reader may see. */
export default async function MatterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireLegal(`/legal/matters/${id}`);
  const m = await getMatter(id);
  if (!m) {
    // Not visible to this user (or no such matter): same answer either way, and recorded.
    await legalLog("access_denied", "legal_matters", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/legal/matters/${id}`);
    notFound();
  }
  await legalLog("view", "legal_matters", m.id, m.ref, "Opened the matter");
  const supabase = createClient();
  const [{ data: editable }, { data: finVisible }, settings, members, parties, history, deadlines, documents, holds, money, firms, arbitrators, recovery, letters] = await Promise.all([
    supabase.rpc("legal_matter_editable", { p_matter: m.id }),
    supabase.rpc("legal_finance_visible", { p_matter: m.id }),
    getSettings(),
    listLegalMembers(),
    listParties(),
    getMatterHistory(m.id),
    listDeadlines({ matterId: m.id }),
    listDocuments(m.id),
    listHolds(m.id),
    getMoney(m.id),
    listFirms(),
    listArbitrators(m.id),
    listRecovery(m.id),
    listLetters({ matterId: m.id }),
  ]);
  const canEdit = !!editable;
  const moneyFlags: MoneyFlags = {
    userId: access.userId,
    canEdit,
    financeVisible: !!finVisible,
    exposureApprove: level(access, "exposure.approve") !== "none",
    financeApprove: level(access, "finance.approve") !== "none",
    settlementApprove: level(access, "settlement.approve") !== "none",
  };
  const open = m.stage !== "closed";
  const canGrant = level(access, "matters.grant") === "all";
  const canApprove = level(access, "matters.approve") !== "none";
  const today = new Date().toISOString().slice(0, 10);
  const due = open && reviewDue(m.last_reviewed, m.intake_date, settings.reviewMonths, today);
  const openTasks = m.tasks.filter((t) => t.status === "open");
  const pendingProc = m.proceedings.filter((p) => p.status === "pending").length;
  const procLabel = (p: (typeof m.proceedings)[number]) => `${PROCEEDING_KIND_LABEL[p.kind]} · ${p.court}${p.case_number ? ` · ${p.case_number}` : ""}`;
  const procById = new Map(m.proceedings.map((p) => [p.id, p]));
  // Task assignees: the officer plus the matter team (people without access are refused anyway).
  const teamIds = new Set([m.officer_id, ...m.members.map((x) => x.profile_id)]);
  const assignable = members.filter((p) => teamIds.has(p.id) || level(access, "matters.view") === "all");
  const isArbitration = m.matter_type === "arbitration" || m.proceedings.some((p) => p.kind === "arbitration") || arbitrators.length > 0;
  const arbProcs = m.proceedings.filter((p) => p.kind === "arbitration");
  const awarded = money.decisions.filter((d) => d.award_direction === "in_favour");
  const showRecovery = (canEdit || !!finVisible) && (["decision", "appeal", "enforcement"].includes(m.stage) || recovery.length > 0 || awarded.length > 0);
  const position = recoveryPosition(money.decisions, money.settlements, recovery);
  const canLesson = !open && (level(access, "matters.edit") !== "none" || level(access, "knowledge.manage") !== "none");

  return (
    <div className="space-y-4">
      <Link href="/legal/matters" className="text-sm text-muted-foreground hover:underline">← Register</Link>
      <header className="space-y-3 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{m.ref}</span> · {MATTER_TYPE_LABEL[m.matter_type]} · {m.category} <ConfidentialityTag value={m.confidentiality} />
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{m.title}</h1>
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span>Legal officer: <strong className="text-foreground">{m.officer_name}</strong></span>
              <span>Company is {POSITION_LABEL[m.position]?.toLowerCase()}</span>
              {m.court && <span>{m.court}{m.external_ref ? ` · ${m.external_ref}` : ""}</span>}
              <span>Intake {fmtDate(m.intake_date)}</span>
              <span>Last update {fmtDateTime(m.updated_at)}</span>
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <RiskBadge risk={m.risk_rating} />
            <span className={`text-xs ${due ? "font-semibold text-red-800" : "text-muted-foreground"}`}>
              Assessment reviewed {fmtDate(m.last_reviewed)}{due ? " — review overdue" : ""}
            </span>
            {canEdit && open && <ReviewButton matterId={m.id} />}
          </div>
        </div>
        <StageTrack stage={m.stage} />
        {!canEdit && <p className="text-xs text-muted-foreground">Read-only for you{m.stage === "closed" ? " · closed matter" : ""}.</p>}
      </header>

      {canEdit && open && (
        <Card title="Stage" actions={m.matter_type === "pre_litigation" ? <ConvertButton matterId={m.id} /> : undefined}>
          <StageForm matterId={m.id} stage={m.stage} />
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Parties · ${m.partiesFull.length}`}>
          <ul className="mb-3 divide-y text-sm">
            {m.partiesFull.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span><strong>{p.name}</strong> <span className="text-xs text-muted-foreground">· {PARTY_ROLE_LABEL[p.role]}{p.note ? ` · ${p.note}` : ""}</span></span>
                {canEdit && <RemoveButton table="legal_matter_parties" id={p.id} matterId={m.id} what={p.name} />}
              </li>
            ))}
            {m.partiesFull.length === 0 && <li className="py-1.5 text-muted-foreground">No party recorded.</li>}
          </ul>
          {canEdit && <PartyForm matterId={m.id} known={parties.map((p) => p.name)} />}
        </Card>

        <Card title={`Related matters · ${m.links.length}`}>
          <ul className="mb-3 divide-y text-sm">
            {m.links.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  {LINK_LABEL[l.relation]}{" "}
                  {l.visible ? <Link href={`/legal/matters/${l.related_id}`} className="font-medium hover:underline">{l.related_ref} · {l.related_title}</Link> : <em className="text-muted-foreground">a matter you may not see</em>}
                </span>
                {canEdit && <RemoveButton table="legal_matter_links" id={l.id} matterId={m.id} what="this link" />}
              </li>
            ))}
            {m.links.length === 0 && <li className="py-1.5 text-muted-foreground">None.</li>}
          </ul>
          {canEdit && <LinkForm matterId={m.id} />}
        </Card>
      </div>

      <Card title={`Proceedings · ${m.proceedings.length}`}>
        <div className="mb-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Proceeding</th>
                <th scope="col" className="py-1.5 font-medium">Court · case number</th>
                <th scope="col" className="py-1.5 font-medium">Our role</th>
                <th scope="col" className="py-1.5 font-medium">Filed</th>
                <th scope="col" className="py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {m.proceedings.map((p) => (
                <tr key={p.id} className="align-top">
                  <td className="py-2">
                    {PROCEEDING_KIND_LABEL[p.kind]}
                    {p.parent_id && procById.get(p.parent_id) && <span className="block text-xs text-muted-foreground">↳ follows {procLabel(procById.get(p.parent_id)!)}</span>}
                    {p.notes && <span className="block text-xs text-muted-foreground">{p.notes}</span>}
                    {(p.tribunal || p.seat) && <span className="block text-xs text-muted-foreground">Tribunal: {p.tribunal ?? "—"} · seat {p.seat ?? "—"}</span>}
                    {(p.institution || p.rules || p.language) && <span className="block text-xs text-muted-foreground">{[p.institution, p.rules, p.language && `language ${p.language}`].filter(Boolean).join(" · ")}</span>}
                  </td>
                  <td className="py-2">{p.court}{p.case_number ? ` · ${p.case_number}` : ""}{p.jurisdiction ? <span className="block text-xs text-muted-foreground">{p.jurisdiction}</span> : null}</td>
                  <td className="py-2 text-xs">{p.our_role ? OUR_ROLE_LABEL[p.our_role] : "—"}</td>
                  <td className="py-2 text-xs">{fmtDate(p.filed_date)}</td>
                  <td className="py-2"><ProceedingStatus id={p.id} matterId={m.id} status={p.status} disabled={!canEdit} /></td>
                </tr>
              ))}
              {m.proceedings.length === 0 && <tr><td colSpan={5} className="py-2 text-muted-foreground">No proceeding yet (pre-litigation or not yet filed).</td></tr>}
            </tbody>
          </table>
        </div>
        {canEdit && <ProceedingForm matterId={m.id} parents={m.proceedings.map((p) => ({ id: p.id, label: procLabel(p) }))} courts={settings.courts} />}
        <p className="mt-2 text-xs text-muted-foreground">An appeal is its own record, linked to the original: the original court reference never changes and both stay searchable.</p>
      </Card>

      {isArbitration && (
        <Card title={`Arbitral tribunal · ${arbitrators.filter((a) => ["proposed", "confirmed", "challenged"].includes(a.status)).length} sitting`}>
          <ul className="mb-3 divide-y text-sm">
            {arbitrators.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className={["replaced", "resigned", "removed"].includes(a.status) ? "text-muted-foreground line-through" : "font-medium"}>
                    {a.name} <span className="text-xs font-normal text-muted-foreground">· {ARBITRATOR_ROLE_LABEL[a.role]} · nominated by {APPOINTED_BY_LABEL[a.appointed_by]}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <span className={a.status === "challenged" ? "font-semibold text-orange-800" : a.status === "confirmed" ? "text-green-800" : ""}>{ARBITRATOR_STATUS_LABEL[a.status]}</span>
                    {a.confirmed_on ? ` ${fmtDate(a.confirmed_on)}` : a.nominated_on ? ` · nominated ${fmtDate(a.nominated_on)}` : ""}
                    {" · "}{a.conflict_checked ? "conflict check done" : <strong className="text-amber-800">conflict check pending</strong>}
                    {a.nationality ? ` · ${a.nationality}` : ""}{a.fee_arrangement ? ` · fees: ${a.fee_arrangement}` : ""}
                  </p>
                  {a.challenge_note && <p className="text-xs">Challenge: {a.challenge_note}</p>}
                  {a.conflict_note && <p className="text-xs">Disclosures: {a.conflict_note}</p>}
                </div>
                {canEdit && <ArbitratorStatus id={a.id} matterId={m.id} status={a.status} conflictChecked={a.conflict_checked} />}
              </li>
            ))}
            {arbitrators.length === 0 && <li className="py-1.5 text-muted-foreground">No arbitrator recorded yet.</li>}
          </ul>
          {canEdit && open && <div className="rounded-md border p-3"><ArbitratorForm matterId={m.id} proceedings={arbProcs.map((p) => ({ id: p.id, label: procLabel(p) }))} /></div>}
          <p className="mt-2 text-xs text-muted-foreground">Record the institution, rules, seat and language on the arbitration proceeding; advances on costs and arbitrator fees go in the cost ledger.</p>
        </Card>
      )}

      <Card title={`Court calendar · ${deadlines.filter((d) => d.status === "scheduled").length} upcoming`}>
        <DeadlineList items={deadlines} today={today} userId={access.userId} editable={canEdit ? new Set([m.id]) : new Set()} canApprove={canApprove} showMatter={false} />
        {canEdit && open && (
          <div className="mt-4 rounded-md border p-3">
            <DeadlineForm
              matterId={m.id}
              people={assignable}
              proceedings={m.proceedings.map((p) => ({ id: p.id, label: procLabel(p) }))}
              defaultOwner={m.officer_id}
              defaultReminders={settings.reminderDays}
            />
          </div>
        )}
      </Card>

      <Card
        title={`Documents & evidence · ${documents.filter((d) => !d.disposed_at).length}`}
        actions={level(access, "reports.export") !== "none" && documents.length > 0 ? <a href={`/legal/matters/${m.id}/manifest`} className="text-xs font-medium underline">Evidence manifest (CSV)</a> : undefined}
      >
        <DocumentList docs={documents} matterId={m.id} canWork={canEdit} canApprove={canApprove} />
        {canEdit && (
          <div className="mt-4 rounded-md border p-3">
            <DocumentUpload matterId={m.id} proceedings={m.proceedings.map((p) => ({ id: p.id, label: procLabel(p) }))} />
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Each version keeps its original file and SHA-256 fingerprint; a new version never replaces an earlier one. Privileged documents are hidden from read-only roles. Every view and download is logged in the chain of custody.
        </p>
      </Card>

      <Card title={`Legal holds · ${holds.filter((h) => h.status === "active").length} active`}>
        <HoldList holds={holds} docs={documents} matterId={m.id} canApprove={canApprove} />
        {canApprove && (
          <div className="mt-4 rounded-md border p-3">
            <HoldForm matterId={m.id} documents={documents.filter((d) => !d.disposed_at).map((d) => ({ id: d.id, label: `${d.ref} · ${d.title}` }))} />
          </div>
        )}
      </Card>

      {finVisible ? <ExposureCard m={money} matterId={m.id} f={moneyFlags} base={settings.baseCurrency} /> : null}
      {finVisible ? <CounselCard m={money} matterId={m.id} f={moneyFlags} base={settings.baseCurrency} firms={firms} /> : null}
      <DisputeCard m={money} matterId={m.id} f={moneyFlags} base={settings.baseCurrency} proceedings={m.proceedings.map((p) => ({ id: p.id, label: procLabel(p) }))} documents={documents} />

      {showRecovery && (
        <Card title="Enforcement & recovery" actions={<Link href="/legal/enforcement" className="text-xs underline">All matters</Link>}>
          {position.length > 0 ? (
            <ul className="mb-3 grid gap-2 text-sm md:grid-cols-2">
              {position.map((p) => (
                <li key={p.currency} className="rounded-md border p-2">
                  <p className="text-xs text-muted-foreground">{p.currency}</p>
                  <p>Due {fmtMoney(p.due, p.currency)} · recovered <strong>{fmtMoney(p.recovered, p.currency)}</strong>{p.rate != null ? ` (${Math.round(p.rate * 100)}%)` : ""}</p>
                  <p className={p.outstanding > 0 ? "text-xs font-semibold text-orange-800" : "text-xs text-green-800"}>Outstanding {fmtMoney(p.outstanding, p.currency)} · costs {fmtMoney(p.costs, p.currency)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-muted-foreground">No award in the company&apos;s favour recorded yet (record decisions under Disputes).</p>
          )}
          <ol className="mb-3 space-y-2 text-sm">
            {recovery.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 border-l-2 border-muted pl-3">
                <div>
                  <p className="text-xs text-muted-foreground">{fmtDate(r.action_date)} · {RECOVERY_STATUS_LABEL[r.status]} · {r.created_by_name}{r.agent ? ` · ${r.agent}` : ""}</p>
                  <p className="font-medium">{RECOVERY_ACTION_LABEL[r.action]}{r.amount_recovered ? ` — ${fmtMoney(r.amount_recovered, r.currency)} recovered` : ""}{r.cost_amount ? ` · cost ${fmtMoney(r.cost_amount, r.currency)}` : ""}</p>
                  {r.note && <p className="text-xs">{r.note}</p>}
                </div>
                {canEdit && r.status === "planned" && <RecoveryOutcome id={r.id} matterId={m.id} currency={r.currency ?? settings.baseCurrency} />}
              </li>
            ))}
            {recovery.length === 0 && <li className="text-muted-foreground">No recovery step yet.</li>}
          </ol>
          {canEdit && (
            <div className="rounded-md border p-3">
              <RecoveryForm matterId={m.id} currency={awarded[0]?.currency ?? settings.baseCurrency} decisions={awarded.map((d) => ({ id: d.id, label: `${fmtDate(d.decided_on)} · ${fmtMoney((d.amount_awarded ?? 0) + (d.costs_awarded ?? 0), d.currency)}` }))} />
            </div>
          )}
        </Card>
      )}

      <Card title={`Correspondence · ${letters.length}`} actions={<Link href="/legal/correspondence" className="text-xs underline">Mail register</Link>}>
        <ul className="mb-3 divide-y text-sm">
          {letters.map((l) => {
            const rs = replyState(l.response_due, letterWaiting(l.status), today);
            return (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <Link href={`/legal/correspondence/${l.id}`} className="hover:underline">{l.ref} · {l.direction === "incoming" ? "from" : "to"} {l.correspondent} — {l.subject}</Link>
                <span className={`text-xs ${REPLY_STATE_TONE[rs]}`}>{fmtDate(l.logged_on)} · {LETTER_STATUS_LABEL[l.status]}{l.response_due && letterWaiting(l.status) ? ` · reply by ${fmtDate(l.response_due)}` : ""}</span>
              </li>
            );
          })}
          {letters.length === 0 && <li className="py-1.5 text-muted-foreground">No letter registered on this matter.</li>}
        </ul>
        {canEdit && (
          <details>
            <summary className="cursor-pointer text-sm underline">Register a letter on this matter</summary>
            <div className="mt-3"><LetterForm people={members.map((x) => ({ id: x.id, name: x.name }))} me={access.userId} link={{ matterId: m.id, label: m.ref }} /></div>
          </details>
        )}
      </Card>

      <Card title={`Tasks · ${openTasks.length} open`}>
        <ul className="mb-3 divide-y text-sm">
          {m.tasks.map((t) => (
            <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className={t.status === "open" ? "font-medium" : "text-muted-foreground line-through"}>{t.title}</p>
                <p className="text-xs text-muted-foreground">
                  {t.assignee_name} · due <span className={t.status === "open" && t.due_date && t.due_date < today ? "font-semibold text-red-800" : ""}>{fmtDate(t.due_date)}</span>
                  {t.status !== "open" && ` · ${t.status === "done" ? "done" : "cancelled"} ${fmtDate(t.completed_at)}${t.completion_note ? ` — ${t.completion_note}` : ""}`}
                </p>
                {t.detail && <p className="text-xs">{t.detail}</p>}
              </div>
              {t.status === "open" && (canEdit || t.assignee_id === access.userId) && <TaskFinish id={t.id} matterId={m.id} canCancel={canEdit} />}
            </li>
          ))}
          {m.tasks.length === 0 && <li className="py-1.5 text-muted-foreground">No task.</li>}
        </ul>
        {canEdit && open && <TaskForm matterId={m.id} people={assignable} />}
      </Card>

      <Card title="Chronology">
        {canEdit && open && <div className="mb-4 rounded-md border p-3"><ChronologyForm matterId={m.id} proceedings={m.proceedings.map((p) => ({ id: p.id, label: procLabel(p) }))} /></div>}
        <ol className="space-y-3 text-sm">
          {m.chronology.map((c) => (
            <li key={c.id} className={`border-l-2 pl-3 ${c.privileged ? "border-red-400" : ["stage", "closure", "reopen"].includes(c.kind) ? "border-primary" : "border-muted"}`}>
              <p className="text-xs text-muted-foreground">
                {fmtDate(c.entry_date)} · {CHRONO_KIND_LABEL[c.kind] ?? c.kind}
                {c.proceeding_id && procById.get(c.proceeding_id) ? ` · ${procLabel(procById.get(c.proceeding_id)!)}` : ""} · {c.created_by_name}
                {c.privileged && <strong className="ml-1 text-red-800">PRIVILEGED</strong>}
              </p>
              <p className="font-medium">{c.title}</p>
              {c.body && <p className="whitespace-pre-wrap text-sm">{c.body}</p>}
            </li>
          ))}
          {m.chronology.length === 0 && <li className="text-muted-foreground">Nothing recorded yet.</li>}
        </ol>
      </Card>

      {open ? (
        canEdit && (
          <Card title="Close the matter">
            <CloseForm matterId={m.id} openTasks={openTasks.length} pendingProceedings={pendingProc} canException={canApprove} />
          </Card>
        )
      ) : (
        <Card title="Closed">
          {m.closures[0] && (
            <p className="mb-3 text-sm">
              Closed {fmtDateTime(m.closures[0].at)} by {m.closures[0].actor_name}{m.closures[0].exception ? " as an approved exception" : ""} — {m.closures[0].reason}
            </p>
          )}
          <p className="mb-3 text-sm">Outcome: <strong>{OUTCOME_LABEL[m.outcome ?? "not_recorded"]}</strong></p>
          {canApprove ? <ReopenForm matterId={m.id} /> : <p className="text-xs text-muted-foreground">Reopening needs a Legal Manager&apos;s approval.</p>}
        </Card>
      )}

      {canLesson && (
        <Card title="Lesson learned">
          <LessonForm
            categories={settings.categories}
            from={{ matterId: m.id, label: m.ref }}
            initial={{ title: m.title, category: m.category, matter_type: m.matter_type, outcome: m.outcome ?? "" }}
          />
          <p className="mt-2 text-xs text-muted-foreground">Saved as a draft; a knowledge manager publishes it in <Link href="/legal/knowledge" className="underline">Knowledge</Link>.</p>
        </Card>
      )}

      {m.closures.length > 0 && (
        <Card title="Closure and reopening record">
          <ul className="divide-y text-sm">
            {m.closures.map((c) => (
              <li key={c.id} className="py-2">
                <p className="font-medium">{c.kind === "close" ? (c.exception ? "Closed — approved exception" : "Closed") : "Reopened"} · {fmtDateTime(c.at)} · {c.actor_name}</p>
                <p className="text-xs">{c.reason}</p>
                {c.kind === "close" && (
                  <p className="text-xs text-muted-foreground">
                    {CLOSURE_ITEMS.map((i) => `${c.checklist[i.key] ? "✓" : "✗"} ${i.key}`).join(" · ")} · open tasks {String(c.checklist.open_tasks ?? 0)} · pending proceedings {String(c.checklist.pending_proceedings ?? 0)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(canGrant || m.members.length > 0) && (
        <Card title={`Who else may see this matter · ${m.members.length}`}>
          <p className="mb-2 text-xs text-muted-foreground">
            Besides the legal officer{m.confidentiality === "restricted" ? " and those holding restricted-matter access" : " and roles that see the whole portfolio"}, only the people listed here.
          </p>
          <ul className="mb-3 divide-y text-sm">
            {m.members.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span><strong>{x.name}</strong> <span className="text-xs text-muted-foreground">· {x.permission === "edit" ? "works on it" : "reads"} · until {x.valid_until ? fmtDate(x.valid_until.slice(0, 10)) : "no end date"} · {x.reason}</span></span>
                {canGrant && <RevokeMember id={x.id} matterId={m.id} name={x.name} />}
              </li>
            ))}
            {m.members.length === 0 && <li className="py-1.5 text-muted-foreground">Nobody else.</li>}
          </ul>
          {canGrant && <MemberForm matterId={m.id} people={members.filter((p) => p.id !== m.officer_id && !m.members.some((x) => x.profile_id === p.id))} />}
        </Card>
      )}

      <Card title="Details">
        <MatterForm
          matterId={m.id}
          disabled={!canEdit}
          canReassign={canGrant}
          officers={members}
          categories={settings.categories}
          departments={settings.departments}
          courts={settings.courts}
          initial={{
            title: m.title,
            matterType: m.matter_type,
            category: m.category,
            position: m.position,
            jurisdiction: m.jurisdiction ?? "",
            court: m.court ?? "",
            externalRef: m.external_ref ?? "",
            intakeDate: m.intake_date,
            department: m.department ?? "",
            officerId: m.officer_id,
            riskRating: m.risk_rating,
            confidentiality: m.confidentiality,
            summary: m.summary ?? "",
          }}
        />
      </Card>

      <Card title="History">
        <ol className="space-y-1.5 text-xs">
          {history.map((h, i) => (
            <li key={i} className="flex flex-wrap gap-x-3 border-b pb-1.5 last:border-0">
              <span className="w-36 shrink-0 text-muted-foreground">{fmtDateTime(h.at)}</span>
              <span className="w-36 shrink-0 font-medium">{h.actor}</span>
              <span className="min-w-0 flex-1 break-words text-muted-foreground">{h.event === "view" ? h.detail : describe(h)}</span>
            </li>
          ))}
          {history.length === 0 && <li className="text-muted-foreground">No history yet.</li>}
        </ol>
        <p className="mt-2 text-xs text-muted-foreground">Stage: {STAGE_LABEL[m.stage]}. Privileged entries are hidden here from anyone who may not read them.</p>
      </Card>
    </div>
  );
}
