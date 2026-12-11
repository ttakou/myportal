import Link from "next/link";
import { cmpLog, level, requireCmpCap } from "@/lib/compliance/access";
import { listCommitments, listContracts, listSources } from "@/lib/compliance/data";
import { atRisk, COMMITMENT_CATEGORY_LABEL, COMMITMENT_STATUS_LABEL, COMMITMENT_STATUS_TONE, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL, isOpenCommitment } from "@/lib/compliance/psc";
import { alertTone, StatTile } from "@/components/ui/stat-tile";
import { Card, fmtDate, today as todayIn } from "../_components/ui";
import { ContractForm } from "../_components/psc-forms";

/** PSC compliance (CMP-PSC): contracts and their commitments by contract year. */
export default async function PscHome() {
  const access = await requireCmpCap("/compliance/psc", "psc.view");
  const [contracts, commitments, sources] = await Promise.all([listContracts(), listCommitments(), listSources()]);
  await cmpLog("view", "cmp_contracts", null, null, "Opened PSC compliance");
  const today = todayIn();
  const canManage = level(access, "psc.manage") !== "none";
  const risky = commitments.filter((c) => atRisk(c, today));
  const toVerify = commitments.filter((c) => c.status === "pending_verification");
  const done = commitments.filter((c) => c.status === "achieved" || c.status === "partially_achieved");
  const byContract = (id: string) => commitments.filter((c) => c.contract_id === id);
  const pscSources = sources.filter((s) => s.source_type === "psc" || s.source_type === "contract").map((s) => ({ id: s.id, label: `${s.ref} · ${s.title} (${s.version_label})` }));

  const row = (c: (typeof commitments)[number]) => (
    <li key={c.id} className="relative flex flex-wrap items-center justify-between gap-2 py-2 hover:bg-muted/40">
      <Link href={`/compliance/psc/commitments/${c.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{c.ref} · {c.title}</Link>
      <span className="text-xs text-muted-foreground">{c.contract_ref} · year {c.contract_year} · due {fmtDate(c.due_date)} · {c.owner_name ?? "no owner"}</span>
    </li>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">PSC compliance</h1>
        <p className="text-sm text-muted-foreground">Production Sharing Contracts and other host-government agreements: each commitment by article, contract year and category, with committed and actual figures, government approvals and evidence. A commitment counts as achieved only once someone other than its owner has verified it against its clause and evidence.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Contracts" value={contracts.filter((c) => c.status === "active").length} note={`${contracts.length} on record`} tone="info" />
        <StatTile label="Open commitments" value={commitments.filter((c) => isOpenCommitment(c.status)).length} note={`of ${commitments.length}`} tone="info" />
        <StatTile label="At risk" value={risky.length} note="past due, not submitted" tone={alertTone(risky.length, "bad")} />
        <StatTile label="Achieved (verified)" value={done.length} note={`${toVerify.length} awaiting verification`} tone={done.length ? "good" : "info"} />
      </div>

      <Card title={`${contracts.length} contract${contracts.length === 1 ? "" : "s"}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 font-medium">Contract</th>
                <th scope="col" className="py-1.5 font-medium">Block · operator</th>
                <th scope="col" className="py-1.5 font-medium">Term</th>
                <th scope="col" className="py-1.5 font-medium">Commitments</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {contracts.map((k) => {
                const cs = byContract(k.id);
                const r = cs.filter((c) => atRisk(c, today)).length;
                return (
                  <tr key={k.id} className="relative cursor-pointer align-top hover:bg-muted/50">
                    <td className="py-2">
                      <Link href={`/compliance/psc/${k.id}`} className="font-medium after:absolute after:inset-0 after:content-['']">{k.ref} · {k.name}</Link>
                      <span className="block text-xs text-muted-foreground">{CONTRACT_TYPE_LABEL[k.contract_type]} · {CONTRACT_STATUS_LABEL[k.status]}{k.restricted ? " · restricted" : ""}</span>
                    </td>
                    <td className="py-2 text-xs">{k.block ?? "—"}{k.operator ? ` · ${k.operator}` : ""}</td>
                    <td className="py-2 text-xs">{fmtDate(k.effective_date)} – {fmtDate(k.expiry_date)}</td>
                    <td className="py-2 text-xs">{cs.length} · {cs.filter((c) => c.status === "achieved" || c.status === "partially_achieved").length} achieved{r ? <strong className="block text-red-800">{r} at risk</strong> : null}</td>
                  </tr>
                );
              })}
              {contracts.length === 0 && <tr><td colSpan={4} className="py-4 text-muted-foreground">No contract you can see.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`At risk · ${risky.length}`}>
          <ul className="divide-y text-sm">{risky.slice(0, 15).map(row)}{risky.length === 0 && <li className="py-2 text-muted-foreground">Nothing past due.</li>}</ul>
        </Card>
        <Card title={`Awaiting verification · ${toVerify.length}`}>
          <ul className="divide-y text-sm">{toVerify.slice(0, 15).map(row)}{toVerify.length === 0 && <li className="py-2 text-muted-foreground">Nothing to verify.</li>}</ul>
        </Card>
      </div>

      {commitments.length > 0 && (
        <Card title="By category">
          <ul className="grid gap-2 text-sm md:grid-cols-3">
            {Object.entries(COMMITMENT_CATEGORY_LABEL).map(([k, l]) => {
              const cs = commitments.filter((c) => c.category === k);
              if (!cs.length) return null;
              return (
                <li key={k} className="rounded-md border p-2">
                  <p className="font-medium">{l}</p>
                  <p className="text-xs text-muted-foreground">{cs.length} · {Object.entries(COMMITMENT_STATUS_LABEL).map(([s, sl]) => { const n = cs.filter((c) => c.status === s).length; return n ? <span key={s} className={`mr-1 inline-block rounded-full border px-1.5 ${COMMITMENT_STATUS_TONE[s]}`}>{n} {sl.toLowerCase()}</span> : null; })}</p>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {canManage && (
        <Card title="Register a contract">
          <ContractForm sources={pscSources} canRestrict={level(access, "psc.restricted") === "all"} />
        </Card>
      )}
    </div>
  );
}
