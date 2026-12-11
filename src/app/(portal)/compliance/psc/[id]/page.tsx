import Link from "next/link";
import { notFound } from "next/navigation";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { getContract, getSettings, listClausesOf, listCommitments, listContainerFiles, listMembers, listObligations, listSources } from "@/lib/compliance/data";
import { atRisk, COMMITMENT_CATEGORY_LABEL, COMMITMENT_STATUS_LABEL, COMMITMENT_STATUS_TONE, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL, summariseByYear } from "@/lib/compliance/psc";
import { Card, fmtDate, today as todayIn } from "../../_components/ui";
import { CmpFileList } from "../../_components/file-list";
import { FileAttach } from "../../_components/stage2-forms";
import { CommitmentForm, ContractForm } from "../../_components/psc-forms";

const fmt = (n: number) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(n);

/** One contract: commitments by contract year, the contract-year report, documents and terms. */
export default async function ContractWorkspace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireCmpCap(`/compliance/psc/${id}`, "psc.view");
  const k = await getContract(id);
  if (!k) {
    await cmpLog("access_denied", "cmp_contracts", /^[0-9a-f-]{36}$/i.test(id) ? id : null, null, `/compliance/psc/${id}`);
    notFound();
  }
  await cmpLog("view", "cmp_contracts", k.id, k.ref, "Opened the contract");
  const canManage = level(access, "psc.manage") !== "none";
  const [commitments, files, clauses, settings, members, obligations, sources] = await Promise.all([
    listCommitments({ contractId: k.id }),
    listContainerFiles("contract", k.id),
    listClausesOf(k.source_id),
    getSettings(),
    canManage ? listMembers() : Promise.resolve([]),
    canManage ? listObligations() : Promise.resolve([]),
    canManage ? listSources() : Promise.resolve([]),
  ]);
  const today = todayIn();
  const years = summariseByYear(commitments, today);
  const values = { name: k.name, contract_type: k.contract_type, contract_number: k.contract_number ?? "", block: k.block ?? "", operator: k.operator ?? "", parties: k.parties ?? "", effective_date: k.effective_date ?? "", expiry_date: k.expiry_date ?? "", source_id: k.source_id ?? "", status: k.status, restricted: String(k.restricted), summary: k.summary ?? "" };
  const pscSources = sources.filter((s) => s.source_type === "psc" || s.source_type === "contract").map((s) => ({ id: s.id, label: `${s.ref} · ${s.title} (${s.version_label})` }));

  return (
    <div className="space-y-4">
      <header className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-3 bg-slate-900 p-4 text-white">
          <div>
            <p className="text-xs text-slate-300"><span className="font-semibold text-white">{k.ref}</span> · {CONTRACT_TYPE_LABEL[k.contract_type]}{k.contract_number ? ` · No. ${k.contract_number}` : ""}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">{k.name}</h1>
            <p className="mt-1 text-sm text-slate-300">{k.block ?? "—"}{k.operator ? ` · operator ${k.operator}` : ""}</p>
          </div>
          <div className="flex flex-col items-end gap-1 text-sm">
            <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-900">{CONTRACT_STATUS_LABEL[k.status]}</span>
            {k.restricted && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs text-amber-950">Restricted</span>}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Effective</dt><dd className="font-semibold">{fmtDate(k.effective_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Expires</dt><dd className="font-semibold">{fmtDate(k.expiry_date)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Contract text</dt><dd className="font-semibold">{k.source_id ? <Link href={`/compliance/sources/${k.source_id}`} className="underline">{k.source_ref}</Link> : <span className="text-amber-800">not linked — clauses cannot be traced</span>}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Parties</dt><dd className="whitespace-pre-wrap text-xs">{k.parties ?? "—"}</dd></div>
        </dl>
      </header>

      <Card title="Contract-year report">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Contract year</th>
                <th scope="col" className="py-1.5 font-medium">Commitments</th>
                <th scope="col" className="py-1.5 font-medium">Achieved (verified)</th>
                <th scope="col" className="py-1.5 font-medium">Open · at risk</th>
                <th scope="col" className="py-1.5 font-medium">Not achieved</th>
                <th scope="col" className="py-1.5 font-medium">Committed → delivered (verified)</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {years.map((y) => (
                <tr key={y.year}>
                  <td className="py-2 font-medium">Year {y.year}</td>
                  <td className="py-2">{y.total}</td>
                  <td className="py-2">{y.achieved} of {y.total}</td>
                  <td className="py-2">{y.open}{y.atRisk ? <strong className="text-red-800"> · {y.atRisk} at risk</strong> : null}</td>
                  <td className="py-2">{y.notAchieved}</td>
                  <td className="py-2 text-xs">{y.money.map((m) => <span key={m.currency} className="block">{fmt(m.committed)} → {fmt(m.actual)} {m.currency}</span>)}{!y.money.length && "—"}</td>
                </tr>
              ))}
              {years.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">No commitment registered.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Amounts are never added across currencies. Delivered values count only verified commitments.</p>
      </Card>

      <Card title={`Commitments · ${commitments.length}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Commitment</th>
                <th scope="col" className="py-1.5 font-medium">Year · article</th>
                <th scope="col" className="py-1.5 font-medium">Due</th>
                <th scope="col" className="py-1.5 font-medium">Status</th>
                <th scope="col" className="py-1.5 font-medium">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {commitments.map((c) => (
                <tr key={c.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                  <td className="py-2">
                    <Link href={`/compliance/psc/commitments/${c.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{c.ref} · {c.title}</Link>
                    <span className="block text-xs text-muted-foreground">{COMMITMENT_CATEGORY_LABEL[c.category]}{c.department ? ` · ${c.department}` : ""}</span>
                  </td>
                  <td className="py-2 text-xs">Year {c.contract_year}{c.calendar_year ? ` (${c.calendar_year})` : ""}{c.article || c.clause_ref ? ` · ${c.clause_ref ?? c.article}` : ""}</td>
                  <td className="py-2 text-xs">{fmtDate(c.due_date)}{atRisk(c, today) && <strong className="block text-red-800">at risk</strong>}</td>
                  <td className="py-2 text-xs"><span className={`rounded-full border px-2 py-0.5 ${COMMITMENT_STATUS_TONE[c.status]}`}>{COMMITMENT_STATUS_LABEL[c.status]}</span></td>
                  <td className="py-2 text-xs">{c.owner_name ?? <strong className="text-red-800">no owner</strong>}</td>
                </tr>
              ))}
              {commitments.length === 0 && <tr><td colSpan={5} className="py-3 text-muted-foreground">None yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {canManage && (
            <Card title="Add a commitment">
              <CommitmentForm contractId={k.id} clauses={clauses} obligations={obligations.filter((o) => o.status === "active").map((o) => ({ id: o.id, label: `${o.ref} · ${o.title}` }))} departments={settings.departments} people={members.map((m) => ({ id: m.id, name: m.name }))} />
            </Card>
          )}
          {canManage && (
            <Card title="Contract terms">
              <ContractForm id={k.id} initial={values} sources={pscSources} canRestrict={level(access, "psc.restricted") === "all"} />
            </Card>
          )}
          {!canManage && k.summary && <Card title="Key terms"><p className="whitespace-pre-wrap text-sm">{k.summary}</p></Card>}
        </div>
        <Card title={`Documents · ${files.length}`}>
          <CmpFileList files={files} />
          {canManage && <div className="mt-3"><FileAttach container="contract" id={k.id} back={`/compliance/psc/${k.id}`} text="Attach the contract, amendment or side letter" /></div>}
        </Card>
      </div>
    </div>
  );
}
