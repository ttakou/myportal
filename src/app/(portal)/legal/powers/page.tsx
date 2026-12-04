import { notFound } from "next/navigation";
import { legalLog, level, requireLegal } from "@/lib/legal/access";
import { listPeople, listPowers } from "@/lib/legal/data";
import { poaState } from "@/lib/legal/advice";
import { Card, fmtDate } from "../_components/ui";
import { PowerForm, RevokePower } from "../_components/advice-forms";

/** ADV-04: powers of attorney and mandates, with expiry flags and renewal reminders. */
export default async function Powers() {
  const access = await requireLegal("/legal/powers");
  const manage = level(access, "poa.manage") !== "none";
  if (!manage && level(access, "matters.edit") === "none") {
    await legalLog("access_denied", "page", null, null, "/legal/powers");
    notFound();
  }
  const [powers, people] = await Promise.all([listPowers(), manage ? listPeople() : Promise.resolve([])]);
  const today = new Date().toISOString().slice(0, 10);
  const tone = { active: "bg-green-100 text-green-900", expiring: "bg-amber-100 text-amber-900", expired: "bg-red-200 text-red-950", revoked: "border" } as const;
  const label = { active: "Active", expiring: "Expiring soon", expired: "EXPIRED", revoked: "Revoked" } as const;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Powers of attorney</h1>
        <p className="text-sm text-muted-foreground">Who may act or sign for the company, within what limits, until when. Reminders go to the holder and the Legal Managers 60, 30 and 7 days before expiry, then weekly once expired.</p>
      </div>
      <Card title={`Register · ${powers.length}`}>
        <ul className="divide-y text-sm">
          {powers.map((p) => {
            const s = poaState(p, today);
            return (
              <li key={p.id} className="py-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{p.ref} · {p.holder_name}</p>
                    <p className="text-xs text-muted-foreground">Granted by {p.grantor} · issued {fmtDate(p.issued_on)} · {p.expires_on ? `expires ${fmtDate(p.expires_on)}` : "no expiry date"}{p.document_ref ? ` · ${p.document_ref}` : ""}</p>
                    <p className="text-xs">{p.scope}{p.limits ? ` — limits: ${p.limits}` : ""}</p>
                    {p.status === "revoked" && <p className="text-xs text-muted-foreground">Revoked {fmtDate(p.revoked_on)} — {p.revoke_reason}</p>}
                  </div>
                  <span className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone[s]}`}>{label[s]}</span>
                    {manage && p.status === "active" && <RevokePower id={p.id} />}
                  </span>
                </div>
                {manage && p.status === "active" && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs underline">Edit / renew</summary>
                    <div className="mt-2">
                      <PowerForm
                        id={p.id}
                        people={people}
                        initial={{ holder_name: p.holder_name, holder_id: p.holder_id ?? "", grantor: p.grantor, scope: p.scope, limits: p.limits ?? "", issued_on: p.issued_on, expires_on: p.expires_on ?? "", document_ref: p.document_ref ?? "" }}
                      />
                    </div>
                  </details>
                )}
              </li>
            );
          })}
          {powers.length === 0 && <li className="py-2 text-muted-foreground">None recorded.</li>}
        </ul>
        {manage && <div className="mt-4 rounded-md border p-3"><PowerForm people={people} /></div>}
      </Card>
    </div>
  );
}
