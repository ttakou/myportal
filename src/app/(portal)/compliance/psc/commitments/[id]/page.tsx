import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getCommitment, getContract, getSettings, listClausesOf, listContainerFiles, listMembers, listObligations } from "@/lib/compliance/data";
import { createClient } from "@/lib/supabase/server";
import { atRisk, COMMITMENT_CATEGORY_LABEL, COMMITMENT_STATUS_LABEL, COMMITMENT_STATUS_TONE } from "@/lib/compliance/psc";
import { Card, fmtDate, fmtDateTime, today as todayIn } from "../../../_components/ui";
import { CmpFileList } from "../../../_components/file-list";
import { FileAttach } from "../../../_components/stage2-forms";
import { ActualsForm, CommitmentForm, CommitmentSteps, DeleteCommitment } from "../../../_components/psc-forms";

const num = (n: number | null, suffix?: string | null) => (n == null ? "—" : `${new Intl.NumberFormat("en-GB", { maximumFractionDigits: 3 }).format(n)}${suffix ? ` ${suffix}` : ""}`);
const s = (x: number | null) => (x == null ? "" : String(x));

/** One PSC commitment: terms, actuals, evidence and the verification workflow. */
export default async function CommitmentWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/psc/commitments/${id}`, "psc.view");
  const c = await getCommitment(id);
  if (!c) {
    await cmpLog("access_denied", "cmp_commitments", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/psc/commitments/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_commitments", c.id, c.ref, "Opened the commitment");
  const canManage = level(access, "psc.manage") !== "none";
  const supabase = createClient();
  const [{ data: workable }, files, contract, settings, members, obligations] = await Promise.all([
    supabase.rpc("cmp_commitment_workable", { p_id: c.id }),
    listContainerFiles("commitment", c.id),
    getContract(c.contract_id),
    getSettings(),
    canManage ? listMembers() : Promise.resolve([]),
    canManage ? listObligations() : Promise.resolve([]),
  ]);
  const clauses = canManage ? await listClausesOf(contract?.source_id ?? null) : [];
  const today = todayIn();
  const open = ["planned", "in_progress"].includes(c.status);
  const isOwner = c.owner_id === access.userId;
  const isActor = !!workable;
  const canVerify = canManage && access.userId !== c.owner_id && access.userId !== c.submitted_by;
  const values = { title: c.title, category: c.category, contract_year: String(c.contract_year), calendar_year: s(c.calendar_year), article: c.article ?? "", clause_id: c.clause_id ?? "", department: c.department ?? "", owner_id: c.owner_id ?? "", due_date: c.due_date ?? "", unit: c.unit ?? "", committed_quantity: s(c.committed_quantity), actual_quantity: s(c.actual_quantity), currency: c.currency ?? "", committed_value: s(c.committed_value), actual_value: s(c.actual_value), approval_required: String(c.approval_required), approval_ref: c.approval_ref ?? "", approved_on: c.approved_on ?? "", obligation_id: c.obligation_id ?? "", description: c.description ?? "" };
  const missing = [!c.clause_id && "the PSC clause", files.length === 0 && "evidence", c.approval_required && !c.approval_ref && "the government approval reference"].filter(Boolean) as string[];

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{c.ref}</span> · <Link href={`/compliance/psc/${c.contract_id}`} className="underline">{c.contract_ref} · {c.contract_name}</Link></p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{c.title}</h1>
            <p className="mt-1 text-sm text-slate-300">{COMMITMENT_CATEGORY_LABEL[c.category]} · contract year {c.contract_year}{c.calendar_year ? ` (${c.calendar_year})` : ""}{c.department ? ` · ${c.department}` : ""}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className={`rounded-full border px-2 py-0.5 text-xs ${COMMITMENT_STATUS_TONE[c.status]}`}>{COMMITMENT_STATUS_LABEL[c.status]}</span>
            {atRisk(c, today) && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-900">Past due</span>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-3 lg:grid-cols-6">
          <div><dt className="text-xs text-muted-foreground">Due by</dt><dd className="font-semibold">{fmtDate(c.due_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Clause</dt><dd className="font-semibold">{c.clause_ref ?? c.article ?? <span className="text-amber-800">not linked</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Quantity</dt><dd className="font-semibold">{num(c.actual_quantity)} / {num(c.committed_quantity, c.unit)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Value</dt><dd className="font-semibold">{num(c.actual_value)} / {num(c.committed_value, c.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Owner</dt><dd className="font-semibold">{c.owner_name ?? <span className="text-red-800">none</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Government approval</dt><dd className="text-xs">{c.approval_required ? (c.approval_ref ? `${c.approval_ref}${c.approved_on ? `, ${fmtDate(c.approved_on)}` : ""}` : <span className="text-amber-800">required, not recorded</span>) : "not required"}</dd></div>
        </dl>
      </header>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Verification" actions={canManage && c.status === "planned" ? <DeleteCommitment id={c.id} contractId={c.contract_id} /> : undefined}>
            <ul className="mb-3 space-y-1 text-sm">
              {c.status_note && <li className="whitespace-pre-wrap">{c.status_note}</li>}
              {c.submitted_at && <li className="text-xs text-muted-foreground">Submitted as {c.claimed_status === "partially_achieved" ? "partially achieved" : "achieved"} by {c.submitted_by_name}, {fmtDateTime(c.submitted_at)}</li>}
              {c.verified_at && <li className="text-xs text-muted-foreground">Closed by {c.verified_by_name}, {fmtDateTime(c.verified_at)}</li>}
              {open && missing.length > 0 && <li className="text-xs text-amber-800">Before submitting, record {missing.join(", ")}.</li>}
            </ul>
            <CommitmentSteps id={c.id} status={c.status} isActor={isActor} canManage={canManage} canVerify={canVerify} />
            {c.status === "pending_verification" && !canVerify && <p className="text-xs text-muted-foreground">A PSC manager other than the owner and the submitter verifies it.</p>}
          </Card>

          {c.description && <Card title="What the clause requires"><p className="whitespace-pre-wrap text-sm">{c.description}</p></Card>}

          {open && isActor && !canManage && isOwner && (
            <Card title="Report actuals">
              <ActualsForm id={c.id} unit={c.unit} currency={c.currency} initial={{ actual_quantity: s(c.actual_quantity), actual_value: s(c.actual_value), approval_ref: c.approval_ref ?? "", approved_on: c.approved_on ?? "" }} />
            </Card>
          )}
          {canManage && ["planned", "in_progress"].includes(c.status) && (
            <Card title="Terms & actuals">
              <CommitmentForm contractId={c.contract_id} id={c.id} initial={values} clauses={clauses} obligations={obligations.filter((o) => o.status === "active" || o.id === c.obligation_id).map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` }))} departments={settings.departments} people={members.map((m) => ({ id: m.id, name: m.name }))} />
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card title={`Evidence · ${files.length}`}>
            <CmpFileList files={files} />
            {open && isActor && <div className="mt-3"><FileAttach container="commitment" id={c.id} back={`/compliance/psc/commitments/${c.id}`} text="Attach evidence" /></div>}
          </Card>
          {c.obligation_id && (
            <Card title="Recurring obligation">
              <Link href={`/compliance/obligations/${c.obligation_id}`} className="text-sm underline">{c.obligation_ref ?? "Open the obligation"}</Link>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
